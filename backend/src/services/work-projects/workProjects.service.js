import { db } from "../../config/database.js";
import { hasPermission } from "../../utils/helper.js";
import { computeDeadlineStatusAndOverdue } from "../contract-renewals/contract-renewals-evidence.service.js";

const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

const normalizeText = (v) => String(v ?? "").trim();

const parsePositiveInt = (v, fallback = null) => {
  if (v === undefined || v === null || v === "") return fallback;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

const parseIsoDate = (v, fieldLabel, required = false) => {
  const s = normalizeText(v).slice(0, 10);
  if (!s) {
    if (required) throw fail(`Vui lòng nhập ${fieldLabel}.`);
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw fail(`${fieldLabel} phải theo định dạng YYYY-MM-DD.`);
  }
  return s;
};

const HR_MANAGER_ROLES = new Set([
  "SUPER_ADMIN",
  "HR_ADMIN",
  "CB_PAYROLL",
  "DIRECTOR",
  "MANAGER",
]);

export const assertCanManageWorkProjects = (user) => {
  const roleId = normalizeText(user?.role_id).toUpperCase();
  if (
    HR_MANAGER_ROLES.has(roleId) ||
    hasPermission(user?.permissions, "HR.CONTRACT_MANAGE") ||
    hasPermission(user?.permissions, "contract_renewal.evaluate")
  ) {
    return;
  }
  throw fail("Bạn không có quyền quản lý quá trình làm việc và dự án.", 403);
};

const ALLOWED_EVENT_TYPES = new Set([
  "JOINED",
  "CONTRACT_SIGNED",
  "TRANSFER",
  "PROMOTION",
  "REWARD",
  "DISCIPLINE",
]);

const ALLOWED_PROJECT_STATUSES = new Set([
  "PLANNING",
  "ACTIVE",
  "IN_PROGRESS",
  "ON_HOLD",
  "COMPLETED",
  "OVERDUE",
  "CANCELLED",
]);

const ALLOWED_ROLE_CODES = new Set([
  "PROJECT_LEAD",
  "MAIN_OWNER",
  "MEMBER",
  "SUPPORT",
]);

// ============================================================================
// 1. WORK HISTORIES CRUD
// ============================================================================
export const listWorkHistories = async (user, query = {}) => {
  assertCanManageWorkProjects(user);
  const employeeId = parsePositiveInt(query.employee_id, null);
  const where = [];
  const params = [];
  if (employeeId) {
    where.push("wh.employee_id = ?");
    params.push(employeeId);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows] = await db.query(
    `SELECT wh.id,
            wh.decision_code,
            wh.employee_id,
            e.employee_code,
            e.full_name AS employee_name,
            COALESCE(wh.event_type, wh.action_type) AS event_type,
            DATE_FORMAT(COALESCE(wh.start_date, wh.effective_date), '%Y-%m-%d') AS start_date,
            DATE_FORMAT(wh.end_date, '%Y-%m-%d') AS end_date,
            COALESCE(wh.department_name, td.name, fd.name) AS department_name,
            COALESCE(wh.position_title, tp.title, fp.title) AS position_title,
            wh.note,
            DATE_FORMAT(wh.created_at, '%Y-%m-%d %H:%i') AS created_at
       FROM work_histories wh
       INNER JOIN employees e ON e.id = wh.employee_id
       LEFT JOIN departments td ON td.id = wh.to_department_id
       LEFT JOIN departments fd ON fd.id = wh.from_department_id
       LEFT JOIN positions tp ON tp.id = wh.to_position_id
       LEFT JOIN positions fp ON fp.id = wh.from_position_id
      ${whereSql}
      ORDER BY COALESCE(wh.start_date, wh.effective_date) DESC, wh.id DESC
      LIMIT 200`,
    params,
  );
  return rows;
};

export const createWorkHistory = async (user, payload = {}) => {
  assertCanManageWorkProjects(user);
  const employeeId = parsePositiveInt(payload.employee_id, null);
  if (!employeeId) throw fail("Vui lòng chọn nhân viên hợp lệ.");
  const eventType = normalizeText(payload.event_type).toUpperCase();
  if (!ALLOWED_EVENT_TYPES.has(eventType)) {
    throw fail(
      "Loại sự kiện không hợp lệ (JOINED, CONTRACT_SIGNED, TRANSFER, PROMOTION, REWARD, DISCIPLINE).",
    );
  }
  const startDate = parseIsoDate(payload.start_date, "Ngày bắt đầu", true);
  const endDate = parseIsoDate(payload.end_date, "Ngày kết thúc", false);
  const departmentName = normalizeText(payload.department_name).slice(0, 150) || null;
  const positionTitle = normalizeText(payload.position_title).slice(0, 150) || null;
  const note = normalizeText(payload.note).slice(0, 2000) || null;
  const decisionCode =
    normalizeText(payload.decision_code).slice(0, 30) ||
    `WH-${employeeId}-${Date.now().toString().slice(-6)}`;

  const [empRows] = await db.query("SELECT id FROM employees WHERE id = ? LIMIT 1", [
    employeeId,
  ]);
  if (!empRows.length) throw fail("Không tìm thấy nhân viên.", 404);

  const [result] = await db.query(
    `INSERT INTO work_histories
       (decision_code, employee_id, action_type, event_type, department_name,
        position_title, effective_date, start_date, end_date, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      decisionCode,
      employeeId,
      eventType,
      eventType,
      departmentName,
      positionTitle,
      startDate,
      startDate,
      endDate,
      note,
    ],
  );
  return {
    id: result.insertId,
    decision_code: decisionCode,
    employee_id: employeeId,
    event_type: eventType,
    start_date: startDate,
    end_date: endDate,
    department_name: departmentName,
    position_title: positionTitle,
    note,
  };
};

export const updateWorkHistory = async (user, idParam, payload = {}) => {
  assertCanManageWorkProjects(user);
  const id = parsePositiveInt(idParam, null);
  if (!id) throw fail("ID lịch sử công tác không hợp lệ.");

  const [existing] = await db.query("SELECT * FROM work_histories WHERE id = ? LIMIT 1", [
    id,
  ]);
  if (!existing.length) throw fail("Không tìm thấy bản ghi lịch sử công tác.", 404);
  const curr = existing[0];

  const eventType = payload.event_type
    ? normalizeText(payload.event_type).toUpperCase()
    : curr.event_type || curr.action_type;
  if (eventType && !ALLOWED_EVENT_TYPES.has(eventType)) {
    throw fail("Loại sự kiện không hợp lệ.");
  }
  const startDate =
    payload.start_date !== undefined
      ? parseIsoDate(payload.start_date, "Ngày bắt đầu", true)
      : curr.start_date || curr.effective_date;
  const endDate =
    payload.end_date !== undefined
      ? parseIsoDate(payload.end_date, "Ngày kết thúc", false)
      : curr.end_date;
  const departmentName =
    payload.department_name !== undefined
      ? normalizeText(payload.department_name).slice(0, 150) || null
      : curr.department_name;
  const positionTitle =
    payload.position_title !== undefined
      ? normalizeText(payload.position_title).slice(0, 150) || null
      : curr.position_title;
  const note =
    payload.note !== undefined
      ? normalizeText(payload.note).slice(0, 2000) || null
      : curr.note;

  await db.query(
    `UPDATE work_histories
        SET action_type = ?, event_type = ?, department_name = ?,
            position_title = ?, effective_date = ?, start_date = ?,
            end_date = ?, note = ?
      WHERE id = ?`,
    [
      eventType,
      eventType,
      departmentName,
      positionTitle,
      startDate,
      startDate,
      endDate,
      note,
      id,
    ],
  );
  return {
    id,
    employee_id: curr.employee_id,
    event_type: eventType,
    start_date: startDate,
    end_date: endDate,
    department_name: departmentName,
    position_title: positionTitle,
    note,
  };
};

// ============================================================================
// 2. PROJECTS CRUD
// ============================================================================
export const listProjects = async (user, query = {}) => {
  assertCanManageWorkProjects(user);
  const keyword = normalizeText(query.keyword);
  const where = [];
  const params = [];
  if (keyword) {
    const like = `%${keyword}%`;
    where.push("(p.project_code LIKE ? OR p.name LIKE ? OR p.department_name LIKE ?)");
    params.push(like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows] = await db.query(
    `SELECT p.id,
            p.project_code,
            p.name AS project_name,
            COALESCE(p.department_name, d.name) AS department_name,
            p.department_id,
            DATE_FORMAT(p.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(COALESCE(p.deadline_date, p.end_date), '%Y-%m-%d') AS deadline_date,
            DATE_FORMAT(p.actual_end_date, '%Y-%m-%d') AS actual_end_date,
            p.status,
            p.description,
            (SELECT COUNT(*) FROM project_members pm WHERE pm.project_id = p.id) AS member_count,
            DATE_FORMAT(p.created_at, '%Y-%m-%d %H:%i') AS created_at
       FROM projects p
       LEFT JOIN departments d ON d.id = p.department_id
      ${whereSql}
      ORDER BY p.id DESC
      LIMIT 200`,
    params,
  );
  return rows;
};

export const createProject = async (user, payload = {}) => {
  assertCanManageWorkProjects(user);
  const projectCode = normalizeText(payload.project_code).toUpperCase().slice(0, 40);
  const projectName = normalizeText(payload.project_name || payload.name).slice(0, 180);
  if (!projectCode) throw fail("Vui lòng nhập mã dự án.");
  if (!projectName) throw fail("Vui lòng nhập tên dự án.");

  const departmentName = normalizeText(payload.department_name).slice(0, 150) || null;
  const departmentId = parsePositiveInt(payload.department_id, null);
  const startDate = parseIsoDate(payload.start_date, "Ngày bắt đầu dự án", false);
  const deadlineDate = parseIsoDate(
    payload.deadline_date || payload.end_date,
    "Hạn chót dự án",
    true,
  );
  const actualEndDate = parseIsoDate(
    payload.actual_end_date,
    "Ngày kết thúc thực tế",
    false,
  );
  const status = normalizeText(payload.status || "IN_PROGRESS").toUpperCase();
  if (!ALLOWED_PROJECT_STATUSES.has(status)) {
    throw fail("Trạng thái dự án không hợp lệ.");
  }
  const description = normalizeText(payload.description).slice(0, 3000) || null;

  try {
    const [result] = await db.query(
      `INSERT INTO projects
         (project_code, name, department_id, department_name, start_date,
          deadline_date, end_date, actual_end_date, status, description)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        projectCode,
        projectName,
        departmentId,
        departmentName,
        startDate,
        deadlineDate,
        deadlineDate,
        actualEndDate,
        status,
        description,
      ],
    );
    return {
      id: result.insertId,
      project_code: projectCode,
      project_name: projectName,
      department_name: departmentName,
      start_date: startDate,
      deadline_date: deadlineDate,
      actual_end_date: actualEndDate,
      status,
      description,
    };
  } catch (error) {
    if (error?.code === "ER_DUP_ENTRY") {
      throw fail(`Mã dự án "${projectCode}" đã tồn tại.`, 409);
    }
    throw error;
  }
};

export const updateProject = async (user, idParam, payload = {}) => {
  assertCanManageWorkProjects(user);
  const id = parsePositiveInt(idParam, null);
  if (!id) throw fail("ID dự án không hợp lệ.");

  const [existing] = await db.query("SELECT * FROM projects WHERE id = ? LIMIT 1", [id]);
  if (!existing.length) throw fail("Không tìm thấy dự án.", 404);
  const curr = existing[0];

  const projectName =
    payload.project_name !== undefined || payload.name !== undefined
      ? normalizeText(payload.project_name || payload.name).slice(0, 180)
      : curr.name;
  if (!projectName) throw fail("Tên dự án không được để trống.");

  const departmentName =
    payload.department_name !== undefined
      ? normalizeText(payload.department_name).slice(0, 150) || null
      : curr.department_name;
  const startDate =
    payload.start_date !== undefined
      ? parseIsoDate(payload.start_date, "Ngày bắt đầu", false)
      : curr.start_date;
  const deadlineDate =
    payload.deadline_date !== undefined || payload.end_date !== undefined
      ? parseIsoDate(payload.deadline_date || payload.end_date, "Hạn chót", true)
      : curr.deadline_date || curr.end_date;
  const actualEndDate =
    payload.actual_end_date !== undefined
      ? parseIsoDate(payload.actual_end_date, "Ngày hoàn thành thực tế", false)
      : curr.actual_end_date;
  const status = payload.status
    ? normalizeText(payload.status).toUpperCase()
    : curr.status;
  if (!ALLOWED_PROJECT_STATUSES.has(status)) {
    throw fail("Trạng thái dự án không hợp lệ.");
  }
  const description =
    payload.description !== undefined
      ? normalizeText(payload.description).slice(0, 3000) || null
      : curr.description;

  await db.query(
    `UPDATE projects
        SET name = ?, department_name = ?, start_date = ?, deadline_date = ?,
            end_date = ?, actual_end_date = ?, status = ?, description = ?
      WHERE id = ?`,
    [
      projectName,
      departmentName,
      startDate,
      deadlineDate,
      deadlineDate,
      actualEndDate,
      status,
      description,
      id,
    ],
  );
  return {
    id,
    project_code: curr.project_code,
    project_name: projectName,
    department_name: departmentName,
    start_date: startDate,
    deadline_date: deadlineDate,
    actual_end_date: actualEndDate,
    status,
    description,
  };
};

// ============================================================================
// 3. PROJECT MEMBERS CRUD (Vai trò chi tiết, Quá trình & Độ hoàn thành Deadline)
// ============================================================================
export const listProjectMembers = async (user, query = {}) => {
  assertCanManageWorkProjects(user);
  const employeeId = parsePositiveInt(query.employee_id, null);
  const projectId = parsePositiveInt(query.project_id, null);
  const where = [];
  const params = [];
  if (employeeId) {
    where.push("pm.employee_id = ?");
    params.push(employeeId);
  }
  if (projectId) {
    where.push("pm.project_id = ?");
    params.push(projectId);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows] = await db.query(
    `SELECT pm.id,
            pm.project_id,
            pm.employee_id,
            p.project_code,
            p.name AS project_name,
            e.employee_code,
            e.full_name AS employee_name,
            pm.role_code,
            pm.detailed_role,
            pm.responsibilities,
            DATE_FORMAT(pm.joined_at, '%Y-%m-%d') AS joined_at,
            DATE_FORMAT(pm.deadline_date, '%Y-%m-%d') AS deadline_date,
            DATE_FORMAT(pm.actual_completed_date, '%Y-%m-%d') AS actual_completed_date,
            pm.progress_percent,
            pm.deadline_status,
            pm.overdue_days,
            pm.process_notes,
            pm.deliverables,
            pm.evidence_url,
            pm.manager_rating,
            pm.manager_note
       FROM project_members pm
       INNER JOIN projects p ON p.id = pm.project_id
       INNER JOIN employees e ON e.id = pm.employee_id
      ${whereSql}
      ORDER BY pm.deadline_date DESC, pm.id DESC
      LIMIT 200`,
    params,
  );
  return rows;
};

export const createProjectMember = async (user, payload = {}) => {
  assertCanManageWorkProjects(user);
  const projectId = parsePositiveInt(payload.project_id, null);
  const employeeId = parsePositiveInt(payload.employee_id, null);
  if (!projectId) throw fail("Vui lòng chọn dự án.");
  if (!employeeId) throw fail("Vui lòng chọn nhân viên.");

  const roleCode = normalizeText(payload.role_code || "MEMBER").toUpperCase();
  if (!ALLOWED_ROLE_CODES.has(roleCode)) {
    throw fail("Mã vai trò không hợp lệ (PROJECT_LEAD, MAIN_OWNER, MEMBER, SUPPORT).");
  }
  const detailedRole = normalizeText(payload.detailed_role).slice(0, 255);
  if (!detailedRole) throw fail("Vui lòng nhập vai trò chi tiết trong dự án.");

  const responsibilities = normalizeText(payload.responsibilities).slice(0, 3000) || null;
  const joinedAt = parseIsoDate(payload.joined_at, "Ngày tham gia", false);
  const deadlineDate = parseIsoDate(payload.deadline_date, "Hạn chót (deadline)", true);
  const actualCompletedDate = parseIsoDate(
    payload.actual_completed_date,
    "Ngày hoàn thành thực tế",
    false,
  );
  const progressPercent = Math.max(
    0,
    Math.min(100, Math.round(Number(payload.progress_percent ?? 0))),
  );
  const processNotes = normalizeText(payload.process_notes).slice(0, 4000) || null;
  const deliverables = normalizeText(payload.deliverables).slice(0, 3000) || null;
  const evidenceUrl = normalizeText(payload.evidence_url).slice(0, 500) || null;

  const { deadline_status, overdue_days } = computeDeadlineStatusAndOverdue({
    deadlineDate,
    actualCompletedDate,
    progressPercent,
  });

  try {
    const [result] = await db.query(
      `INSERT INTO project_members
         (project_id, employee_id, role_code, detailed_role, responsibilities,
          joined_at, deadline_date, actual_completed_date, progress_percent,
          deadline_status, overdue_days, process_notes, deliverables, evidence_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        projectId,
        employeeId,
        roleCode,
        detailedRole,
        responsibilities,
        joinedAt,
        deadlineDate,
        actualCompletedDate,
        progressPercent,
        deadline_status,
        overdue_days,
        processNotes,
        deliverables,
        evidenceUrl,
      ],
    );
    return {
      id: result.insertId,
      project_id: projectId,
      employee_id: employeeId,
      role_code: roleCode,
      detailed_role: detailedRole,
      responsibilities,
      joined_at: joinedAt,
      deadline_date: deadlineDate,
      actual_completed_date: actualCompletedDate,
      progress_percent: progressPercent,
      deadline_status,
      overdue_days,
      process_notes: processNotes,
      deliverables,
      evidence_url: evidenceUrl,
    };
  } catch (error) {
    if (error?.code === "ER_DUP_ENTRY") {
      throw fail("Nhân viên này đã được phân công trong dự án này.", 409);
    }
    throw error;
  }
};

export const updateProjectMember = async (user, idParam, payload = {}) => {
  assertCanManageWorkProjects(user);
  const id = parsePositiveInt(idParam, null);
  if (!id) throw fail("ID phân công dự án không hợp lệ.");

  const [existing] = await db.query(
    "SELECT * FROM project_members WHERE id = ? LIMIT 1",
    [id],
  );
  if (!existing.length) throw fail("Không tìm thấy phân công dự án.", 404);
  const curr = existing[0];

  const roleCode = payload.role_code
    ? normalizeText(payload.role_code).toUpperCase()
    : curr.role_code;
  if (!ALLOWED_ROLE_CODES.has(roleCode)) {
    throw fail("Mã vai trò không hợp lệ.");
  }
  const detailedRole =
    payload.detailed_role !== undefined
      ? normalizeText(payload.detailed_role).slice(0, 255)
      : curr.detailed_role;
  if (!detailedRole) throw fail("Vai trò chi tiết không được để trống.");

  const responsibilities =
    payload.responsibilities !== undefined
      ? normalizeText(payload.responsibilities).slice(0, 3000) || null
      : curr.responsibilities;
  const joinedAt =
    payload.joined_at !== undefined
      ? parseIsoDate(payload.joined_at, "Ngày tham gia", false)
      : curr.joined_at;
  const deadlineDate =
    payload.deadline_date !== undefined
      ? parseIsoDate(payload.deadline_date, "Hạn chót", true)
      : curr.deadline_date;
  const actualCompletedDate =
    payload.actual_completed_date !== undefined
      ? parseIsoDate(payload.actual_completed_date, "Ngày hoàn thành thực tế", false)
      : curr.actual_completed_date;
  const progressPercent =
    payload.progress_percent !== undefined
      ? Math.max(0, Math.min(100, Math.round(Number(payload.progress_percent))))
      : Number(curr.progress_percent || 0);
  const processNotes =
    payload.process_notes !== undefined
      ? normalizeText(payload.process_notes).slice(0, 4000) || null
      : curr.process_notes;
  const deliverables =
    payload.deliverables !== undefined
      ? normalizeText(payload.deliverables).slice(0, 3000) || null
      : curr.deliverables;
  const evidenceUrl =
    payload.evidence_url !== undefined
      ? normalizeText(payload.evidence_url).slice(0, 500) || null
      : curr.evidence_url;

  const { deadline_status, overdue_days } = computeDeadlineStatusAndOverdue({
    deadlineDate,
    actualCompletedDate,
    progressPercent,
  });

  await db.query(
    `UPDATE project_members
        SET role_code = ?, detailed_role = ?, responsibilities = ?,
            joined_at = ?, deadline_date = ?, actual_completed_date = ?,
            progress_percent = ?, deadline_status = ?, overdue_days = ?,
            process_notes = ?, deliverables = ?, evidence_url = ?
      WHERE id = ?`,
    [
      roleCode,
      detailedRole,
      responsibilities,
      joinedAt,
      deadlineDate,
      actualCompletedDate,
      progressPercent,
      deadline_status,
      overdue_days,
      processNotes,
      deliverables,
      evidenceUrl,
      id,
    ],
  );

  return {
    id,
    project_id: curr.project_id,
    employee_id: curr.employee_id,
    role_code: roleCode,
    detailed_role: detailedRole,
    responsibilities,
    joined_at: joinedAt,
    deadline_date: deadlineDate,
    actual_completed_date: actualCompletedDate,
    progress_percent: progressPercent,
    deadline_status,
    overdue_days,
    process_notes: processNotes,
    deliverables,
    evidence_url: evidenceUrl,
  };
};
