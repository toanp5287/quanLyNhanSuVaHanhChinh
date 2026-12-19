import crypto from "node:crypto";
import { db } from "../../config/database.js";
import { hasAnyPermission } from "../../utils/helper.js";
import {
  createNotification,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import { ensureOffboardingHandoverSchema } from "./offboardingSchema.js";
import {
  buildWorkHandoverHtml,
  generateAndStoreHandoverPdf,
  resolveStoredContractFile,
} from "./handoverPdf.helper.js";

const VALID_STATUSES = [
  "SCHEDULED",
  "SENT",
  "SUBMITTED",
  "REVISION_REQUIRED",
  "APPROVED",
  "CANCELLED",
];

const ACTIVE_STATUSES = ["SCHEDULED", "SENT", "SUBMITTED", "REVISION_REQUIRED"];
const VALID_COMPLETION = ["DONE", "IN_PROGRESS", "PENDING"];

const fail = (message, status = 400, extra = {}) =>
  Object.assign(new Error(message), { status, ...extra });

const normalizeText = (value) => String(value ?? "").trim();

const parsePositiveInt = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

const getTodayVietnam = () => {
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
};

const generateWorkHandoverCode = () => {
  const ymd = getTodayVietnam().replace(/-/g, "").slice(2);
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `BGCV-${ymd}-${rand}`;
};

const parseScheduledDateTime = (raw) => {
  const str = normalizeText(raw);
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return `${str} 08:00:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/.test(str)) {
    const clean = str.replace("T", " ");
    return clean.length === 16 ? `${clean}:00` : clean.slice(0, 19);
  }
  throw fail("Thời điểm hẹn gửi không hợp lệ (YYYY-MM-DD hoặc YYYY-MM-DD HH:mm:ss)");
};

const isHrOrAdmin = (user) => {
  const role = String(user?.role_id || "").toUpperCase();
  return (
    ["SUPER_ADMIN", "HR_ADMIN", "DIRECTOR"].includes(role) ||
    hasAnyPermission(user, ["HR.CONTRACT_MANAGE", "ADMIN.FULL"])
  );
};

const resolveActorEmployeeId = async (connection, user) => {
  let empId = parsePositiveInt(user?.employee_id);
  if (!empId && user?.user_id) {
    const [rows] = await connection
      .query("SELECT employee_id FROM users WHERE id = ? LIMIT 1", [Number(user.user_id)])
      .catch(() => [[]]);
    empId = parsePositiveInt(rows[0]?.employee_id);
  }
  return empId;
};

const withTransaction = async (fn) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const res = await fn(connection);
    await connection.commit();
    return res;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
};

const publishMany = (notifications = []) => {
  for (const n of notifications) {
    if (!n) continue;
    try {
      publishNotificationRow(n);
    } catch {
      // ignore socket push errors
    }
  }
};

const notifyEmployeeUser = async (connection, employeeId, notifPayload) => {
  if (!employeeId) return null;
  const [rows] = await connection
    .query(
      `SELECT id AS user_id, employee_id
         FROM users
        WHERE employee_id = ? AND is_active = 1
        ORDER BY id ASC LIMIT 1`,
      [Number(employeeId)],
    )
    .catch(() => [[]]);
  if (!rows[0]?.user_id) return null;
  return createNotification(connection, {
    recipient_user_id: Number(rows[0].user_id),
    recipient_employee_id: Number(employeeId),
    audience_scope: "INDIVIDUAL",
    ...notifPayload,
  }).catch(() => null);
};

const notifyHrManagers = async (connection, notifPayload, excludeUserId = null) => {
  const [rows] = await connection
    .query(
      `SELECT DISTINCT u.id AS user_id, u.employee_id
         FROM users u
         LEFT JOIN role_permissions rp ON rp.role_id = u.role_id
         LEFT JOIN permissions p ON p.id = rp.permission_id
        WHERE u.is_active = 1
          AND (UPPER(u.role_id) IN ('HR_ADMIN', 'SUPER_ADMIN') OR p.permission_code = 'HR.CONTRACT_MANAGE')
        LIMIT 8`,
    )
    .catch(() => [[]]);
  const created = [];
  for (const r of rows) {
    if (excludeUserId && Number(r.user_id) === Number(excludeUserId)) continue;
    const n = await createNotification(connection, {
      recipient_user_id: Number(r.user_id),
      recipient_employee_id: parsePositiveInt(r.employee_id),
      audience_scope: "INDIVIDUAL",
      ...notifPayload,
      dedupe_key: notifPayload.dedupe_key
        ? `${notifPayload.dedupe_key}:${r.user_id}`
        : undefined,
    }).catch(() => null);
    if (n) created.push(n);
  }
  return created;
};

const SELECT_WORK_HANDOVER_BASE = `
  SELECT wh.id, wh.handover_code, wh.contract_id, wh.employee_id,
         wh.manager_employee_id, wh.renewal_case_id, wh.termination_id,
         wh.status,
         DATE_FORMAT(wh.scheduled_send_at, '%Y-%m-%d %H:%i:%s') AS scheduled_send_at,
         DATE_FORMAT(wh.sent_at, '%Y-%m-%d %H:%i:%s') AS sent_at,
         DATE_FORMAT(wh.submitted_at, '%Y-%m-%d %H:%i:%s') AS submitted_at,
         DATE_FORMAT(wh.reviewed_at, '%Y-%m-%d %H:%i:%s') AS reviewed_at,
         DATE_FORMAT(wh.approved_at, '%Y-%m-%d %H:%i:%s') AS approved_at,
         wh.reviewed_by_user_id, wh.employee_note, wh.manager_comment,
         wh.pdf_file_id, wh.created_by,
         DATE_FORMAT(wh.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
         DATE_FORMAT(wh.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
         c.contract_code, c.status AS contract_status,
         DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date,
         e.employee_code, e.full_name AS employee_name, e.department_id,
         COALESCE(d.name, '') AS department_name,
         COALESCE(p.title, '') AS position_name,
         m.full_name AS manager_name, m.employee_code AS manager_code,
         COALESCE(er.full_name, ur.username) AS reviewer_name,
         pf.file_name AS pdf_file_name,
         (SELECT COUNT(*) FROM work_handover_items whi WHERE whi.work_handover_id = wh.id) AS item_count
    FROM work_handovers wh
    INNER JOIN contracts c ON c.id = wh.contract_id
    INNER JOIN employees e ON e.id = wh.employee_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN positions p ON p.id = e.position_id
    LEFT JOIN employees m ON m.id = wh.manager_employee_id
    LEFT JOIN users ur ON ur.id = wh.reviewed_by_user_id
    LEFT JOIN employees er ON er.id = ur.employee_id
    LEFT JOIN contract_files pf ON pf.id = wh.pdf_file_id
`;

const syncTerminationWorkChecklist = async (connection, terminationId, pdfFileId) => {
  if (!terminationId) return;
  const [[term]] = await connection.query(
    `SELECT id, handover_checklist FROM contract_terminations WHERE id = ? FOR UPDATE`,
    [Number(terminationId)],
  );
  if (!term) return;

  let list = [];
  try {
    list =
      typeof term.handover_checklist === "object" && Array.isArray(term.handover_checklist)
        ? term.handover_checklist
        : JSON.parse(term.handover_checklist || "[]");
  } catch {
    list = [];
  }
  const updatedList = list.map((entry) => {
    if (/công việc|tài liệu/i.test(String(entry?.item || ""))) {
      return {
        ...entry,
        done: true,
        note: entry.note || "Đã duyệt phiếu bàn giao công việc",
      };
    }
    return entry;
  });

  await connection.query(
    `UPDATE contract_terminations
        SET work_handover_file_id = COALESCE(?, work_handover_file_id),
            handover_checklist = ?
      WHERE id = ?`,
    [pdfFileId || null, JSON.stringify(updatedList), Number(terminationId)],
  );
};

/**
 * Tạo phiếu bàn giao công việc trong transaction (dùng cho confirm-expiry hoặc tạo trực tiếp).
 * Trả về { handover, notifications }.
 */
export const createWorkHandoverInTx = async (
  connection,
  {
    contractId,
    employeeId,
    managerEmployeeId = null,
    renewalCaseId = null,
    terminationId = null,
    scheduledSendAt = null,
    createdByUserId = null,
    contractCode = "",
  },
) => {
  const placeholders = ACTIVE_STATUSES.map(() => "?").join(", ");
  const [existing] = await connection.query(
    `SELECT id, handover_code, status, scheduled_send_at
       FROM work_handovers
      WHERE contract_id = ? AND status IN (${placeholders})
      ORDER BY id DESC LIMIT 1`,
    [Number(contractId), ...ACTIVE_STATUSES],
  );
  if (existing.length) {
    if (terminationId) {
      await connection.query(
        `UPDATE work_handovers SET termination_id = COALESCE(termination_id, ?) WHERE id = ?`,
        [Number(terminationId), Number(existing[0].id)],
      );
    }
    return {
      handover: {
        id: Number(existing[0].id),
        handover_code: existing[0].handover_code,
        status: existing[0].status,
        reused: true,
      },
      notifications: [],
    };
  }

  let resolvedManagerId = parsePositiveInt(managerEmployeeId);
  if (!resolvedManagerId) {
    const [[emp]] = await connection.query(
      "SELECT manager_id FROM employees WHERE id = ? LIMIT 1",
      [Number(employeeId)],
    );
    resolvedManagerId = parsePositiveInt(emp?.manager_id);
  }

  const parsedSchedule = scheduledSendAt ? parseScheduledDateTime(scheduledSendAt) : null;
  const isScheduled = Boolean(parsedSchedule);
  const status = isScheduled ? "SCHEDULED" : "SENT";
  const code = generateWorkHandoverCode();

  const [ins] = await connection.query(
    `INSERT INTO work_handovers
       (handover_code, contract_id, employee_id, manager_employee_id,
        renewal_case_id, termination_id, status, scheduled_send_at, sent_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      code,
      Number(contractId),
      Number(employeeId),
      resolvedManagerId,
      parsePositiveInt(renewalCaseId),
      parsePositiveInt(terminationId),
      status,
      parsedSchedule,
      isScheduled ? null : new Date(),
      parsePositiveInt(createdByUserId),
    ],
  );

  const handoverId = Number(ins.insertId);
  const notifications = [];
  if (!isScheduled) {
    const n = await notifyEmployeeUser(connection, employeeId, {
      type: "WORK_HANDOVER_SENT",
      title: `Yêu cầu bàn giao công việc (${code})`,
      message: `Phòng Nhân sự đã gửi phiếu bàn giao công việc ${code} cho hợp đồng ${contractCode || `#${contractId}`}. Vui lòng điền danh mục công việc, tài liệu và gửi Quản lý trực tiếp duyệt.`,
      priority: "HIGH",
      display_mode: "BANNER",
      require_action: 1,
      action_label: "Điền phiếu bàn giao",
      action_url: `#/ho-so-ca-nhan?tab=handover&workHandoverId=${handoverId}`,
      target_type: "WORK_HANDOVER",
      target_id: handoverId,
      dedupe_key: `WORK_HANDOVER_SENT:${handoverId}`,
      event_key: `WORK_HANDOVER_SENT:${handoverId}`,
      payload: { work_handover_id: handoverId, handover_code: code, contract_id: Number(contractId) },
    });
    if (n) notifications.push(n);
  }

  return {
    handover: {
      id: handoverId,
      handover_code: code,
      status,
      scheduled_send_at: parsedSchedule,
      reused: false,
    },
    notifications,
  };
};

export const listWorkHandovers = async (user, filters = {}) => {
  await ensureOffboardingHandoverSchema();
  const actorEmpId = await resolveActorEmployeeId(db, user);
  const hrAdmin = isHrOrAdmin(user);
  const role = String(user?.role_id || "").toUpperCase();
  const scope = String(user?.data_scope || "SELF").toUpperCase();

  const conditions = [];
  const params = [];

  if (hrAdmin || scope === "ALL") {
    conditions.push("1 = 1");
  } else if (role === "MANAGER" || scope === "DEPARTMENT") {
    const deptId = parsePositiveInt(user?.department_id);
    if (actorEmpId && deptId) {
      conditions.push(
        "(wh.employee_id = ? OR wh.manager_employee_id = ? OR e.department_id = ?)",
      );
      params.push(actorEmpId, actorEmpId, deptId);
    } else if (actorEmpId) {
      conditions.push("(wh.employee_id = ? OR wh.manager_employee_id = ?)");
      params.push(actorEmpId, actorEmpId);
    } else {
      conditions.push("1 = 0");
    }
  } else if (actorEmpId) {
    conditions.push("(wh.employee_id = ? OR wh.manager_employee_id = ?)");
    params.push(actorEmpId, actorEmpId);
    // Nhân viên không thấy phiếu còn SCHEDULED của chính mình (chưa đến ngày gửi)
    conditions.push("(wh.employee_id <> ? OR wh.status <> 'SCHEDULED')");
    params.push(actorEmpId);
  } else {
    conditions.push("1 = 0");
  }

  const status = normalizeText(filters.status).toUpperCase();
  if (status && status !== "ALL") {
    if (!VALID_STATUSES.includes(status)) throw fail("Trạng thái bàn giao không hợp lệ");
    conditions.push("wh.status = ?");
    params.push(status);
  }
  const contractId = parsePositiveInt(filters.contract_id);
  if (contractId) {
    conditions.push("wh.contract_id = ?");
    params.push(contractId);
  }
  const employeeId = parsePositiveInt(filters.employee_id);
  if (employeeId) {
    conditions.push("wh.employee_id = ?");
    params.push(employeeId);
  }
  const keyword = normalizeText(filters.keyword || filters.q);
  if (keyword) {
    const like = `%${keyword}%`;
    conditions.push(
      "(wh.handover_code LIKE ? OR c.contract_code LIKE ? OR e.full_name LIKE ? OR e.employee_code LIKE ?)",
    );
    params.push(like, like, like, like);
  }

  const [rows] = await db.query(
    `${SELECT_WORK_HANDOVER_BASE}
      WHERE ${conditions.join(" AND ")}
      ORDER BY FIELD(wh.status, 'SUBMITTED', 'REVISION_REQUIRED', 'SENT', 'SCHEDULED', 'APPROVED', 'CANCELLED'), wh.created_at DESC`,
    params,
  );

  return {
    items: rows.map((r) => ({
      ...r,
      id: Number(r.id),
      contract_id: Number(r.contract_id),
      employee_id: Number(r.employee_id),
      manager_employee_id: parsePositiveInt(r.manager_employee_id),
      item_count: Number(r.item_count || 0),
    })),
  };
};

const assertCanAccessWorkHandover = async (user, row) => {
  if (isHrOrAdmin(user)) return { canEdit: false, canReview: true, isOwner: false };
  const actorEmpId = await resolveActorEmployeeId(db, user);
  const isOwner = Boolean(actorEmpId && Number(row.employee_id) === Number(actorEmpId));
  const isManager = Boolean(
    actorEmpId &&
      row.manager_employee_id &&
      Number(row.manager_employee_id) === Number(actorEmpId),
  );
  const isDeptManager =
    String(user?.role_id || "").toUpperCase() === "MANAGER" &&
    parsePositiveInt(user?.department_id) &&
    Number(user.department_id) === Number(row.department_id);

  if (isOwner && row.status === "SCHEDULED") {
    throw fail("Phiếu bàn giao này chưa đến ngày gửi.", 403);
  }
  if (!isOwner && !isManager && !isDeptManager) {
    throw fail("Bạn không có quyền truy cập phiếu bàn giao công việc này.", 403);
  }
  return {
    isOwner,
    canEdit: isOwner && ["SENT", "REVISION_REQUIRED"].includes(row.status),
    canReview: (isManager || isDeptManager) && !isOwner,
  };
};

export const getWorkHandoverDetail = async (user, idParam) => {
  await ensureOffboardingHandoverSchema();
  const id = parsePositiveInt(idParam);
  if (!id) throw fail("Mã phiếu bàn giao không hợp lệ");

  const [rows] = await db.query(`${SELECT_WORK_HANDOVER_BASE} WHERE wh.id = ? LIMIT 1`, [id]);
  if (!rows.length) throw fail("Không tìm thấy phiếu bàn giao công việc", 404);

  const row = rows[0];
  const access = await assertCanAccessWorkHandover(user, row);

  const [items] = await db.query(
    `SELECT whi.id, whi.work_handover_id, whi.task_title, whi.task_description,
            whi.document_links, whi.receiver_employee_id, whi.receiver_name,
            whi.completion_status, whi.sort_order,
            COALESCE(re.full_name, whi.receiver_name) AS receiver_display_name,
            re.employee_code AS receiver_employee_code
       FROM work_handover_items whi
       LEFT JOIN employees re ON re.id = whi.receiver_employee_id
      WHERE whi.work_handover_id = ?
      ORDER BY whi.sort_order ASC, whi.id ASC`,
    [id],
  );

  return {
    ...row,
    id: Number(row.id),
    contract_id: Number(row.contract_id),
    employee_id: Number(row.employee_id),
    manager_employee_id: parsePositiveInt(row.manager_employee_id),
    items: items.map((it) => ({
      ...it,
      id: Number(it.id),
      receiver_employee_id: parsePositiveInt(it.receiver_employee_id),
    })),
    permissions: access,
  };
};

const normalizeWorkItemsInput = (rawItems) => {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .map((item, idx) => {
      if (!item || typeof item !== "object") return null;
      const taskTitle = normalizeText(item.task_title || item.title).slice(0, 255);
      if (!taskTitle) return null;
      const completionRaw = normalizeText(item.completion_status || "IN_PROGRESS").toUpperCase();
      return {
        task_title: taskTitle,
        task_description: normalizeText(item.task_description || item.description).slice(0, 3000) || null,
        document_links: normalizeText(item.document_links || item.links).slice(0, 2000) || null,
        receiver_employee_id: parsePositiveInt(item.receiver_employee_id),
        receiver_name: normalizeText(item.receiver_name).slice(0, 255) || null,
        completion_status: VALID_COMPLETION.includes(completionRaw) ? completionRaw : "IN_PROGRESS",
        sort_order: Number.isFinite(Number(item.sort_order)) ? Number(item.sort_order) : idx + 1,
      };
    })
    .filter(Boolean);
};

const replaceWorkHandoverItems = async (connection, handoverId, items) => {
  await connection.query("DELETE FROM work_handover_items WHERE work_handover_id = ?", [
    Number(handoverId),
  ]);
  for (const item of items) {
    let receiverName = item.receiver_name;
    if (item.receiver_employee_id && !receiverName) {
      const [[emp]] = await connection.query(
        "SELECT full_name FROM employees WHERE id = ? LIMIT 1",
        [item.receiver_employee_id],
      );
      receiverName = emp?.full_name || null;
    }
    await connection.query(
      `INSERT INTO work_handover_items
         (work_handover_id, task_title, task_description, document_links,
          receiver_employee_id, receiver_name, completion_status, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        Number(handoverId),
        item.task_title,
        item.task_description,
        item.document_links,
        item.receiver_employee_id,
        receiverName,
        item.completion_status,
        item.sort_order,
      ],
    );
  }
};

export const saveWorkHandoverDraft = async (user, idParam, payload = {}) => {
  await ensureOffboardingHandoverSchema();
  const id = parsePositiveInt(idParam);
  if (!id) throw fail("Mã phiếu bàn giao không hợp lệ");

  const items = normalizeWorkItemsInput(payload.items);
  const employeeNote = normalizeText(payload.employee_note).slice(0, 3000) || null;

  await withTransaction(async (connection) => {
    const actorEmpId = await resolveActorEmployeeId(connection, user);
    const [[current]] = await connection.query(
      "SELECT * FROM work_handovers WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu bàn giao công việc", 404);
    if (!actorEmpId || Number(current.employee_id) !== Number(actorEmpId)) {
      throw fail("Chỉ nhân viên sở hữu phiếu mới được cập nhật nội dung bàn giao.", 403);
    }
    if (!["SENT", "REVISION_REQUIRED"].includes(current.status)) {
      throw fail("Phiếu bàn giao không ở trạng thái cho phép chỉnh sửa.", 409);
    }

    await replaceWorkHandoverItems(connection, id, items);
    await connection.query(
      "UPDATE work_handovers SET employee_note = ?, updated_at = NOW() WHERE id = ?",
      [employeeNote, id],
    );
  });

  return getWorkHandoverDetail(user, id);
};

export const submitWorkHandover = async (user, idParam, payload = {}) => {
  await ensureOffboardingHandoverSchema();
  const id = parsePositiveInt(idParam);
  if (!id) throw fail("Mã phiếu bàn giao không hợp lệ");

  const incomingItems = Array.isArray(payload.items)
    ? normalizeWorkItemsInput(payload.items)
    : null;
  const employeeNote =
    payload.employee_note !== undefined
      ? normalizeText(payload.employee_note).slice(0, 3000) || null
      : undefined;

  const notifications = await withTransaction(async (connection) => {
    const actorEmpId = await resolveActorEmployeeId(connection, user);
    const [[current]] = await connection.query(
      `SELECT wh.*, e.full_name AS employee_name, e.employee_code, c.contract_code
         FROM work_handovers wh
         INNER JOIN employees e ON e.id = wh.employee_id
         INNER JOIN contracts c ON c.id = wh.contract_id
        WHERE wh.id = ? FOR UPDATE`,
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu bàn giao công việc", 404);
    if (!actorEmpId || Number(current.employee_id) !== Number(actorEmpId)) {
      throw fail("Chỉ nhân viên sở hữu phiếu mới được gửi duyệt bàn giao.", 403);
    }
    if (!["SENT", "REVISION_REQUIRED"].includes(current.status)) {
      throw fail("Phiếu bàn giao không ở trạng thái có thể gửi duyệt.", 409);
    }

    if (incomingItems !== null) {
      await replaceWorkHandoverItems(connection, id, incomingItems);
    }

    const [[cnt]] = await connection.query(
      "SELECT COUNT(*) AS total FROM work_handover_items WHERE work_handover_id = ?",
      [id],
    );
    if (Number(cnt?.total || 0) === 0) {
      throw fail("Vui lòng điền ít nhất 1 đầu việc bàn giao trước khi gửi duyệt.", 400);
    }

    await connection.query(
      `UPDATE work_handovers
          SET status = 'SUBMITTED',
              submitted_at = NOW(),
              employee_note = COALESCE(?, employee_note),
              updated_at = NOW()
        WHERE id = ?`,
      [employeeNote === undefined ? null : employeeNote, id],
    );

    const createdNotifs = [];
    if (current.manager_employee_id) {
      const n = await notifyEmployeeUser(connection, current.manager_employee_id, {
        type: "WORK_HANDOVER_SUBMITTED",
        title: `Chờ duyệt bàn giao công việc: ${current.employee_name} (${current.handover_code})`,
        message: `${current.employee_name} (${current.employee_code || ""}) đã nộp phiếu bàn giao công việc ${current.handover_code}. Vui lòng kiểm tra và phê duyệt.`,
        priority: "HIGH",
        display_mode: "BANNER",
        require_action: 1,
        action_label: "Kiểm tra & duyệt",
        action_url: `#/cham-dut-hop-dong?workHandoverId=${id}`,
        target_type: "WORK_HANDOVER",
        target_id: id,
        dedupe_key: `WORK_HANDOVER_SUBMITTED:${id}:${Date.now()}`,
        payload: { work_handover_id: id, handover_code: current.handover_code },
      });
      if (n) createdNotifs.push(n);
    } else {
      const hrNotifs = await notifyHrManagers(connection, {
        type: "WORK_HANDOVER_SUBMITTED",
        title: `Chờ duyệt bàn giao công việc: ${current.employee_name} (${current.handover_code})`,
        message: `${current.employee_name} đã nộp phiếu bàn giao công việc ${current.handover_code} (nhân viên chưa gắn Quản lý trực tiếp).`,
        priority: "HIGH",
        display_mode: "BANNER",
        require_action: 1,
        action_label: "Kiểm tra & duyệt",
        action_url: `#/cham-dut-hop-dong?workHandoverId=${id}`,
        target_type: "WORK_HANDOVER",
        target_id: id,
        dedupe_key: `WORK_HANDOVER_SUBMITTED:${id}:${Date.now()}`,
        payload: { work_handover_id: id, handover_code: current.handover_code },
      });
      createdNotifs.push(...hrNotifs);
    }
    return createdNotifs;
  });

  publishMany(notifications);
  return getWorkHandoverDetail(user, id);
};

export const reviewWorkHandover = async (user, idParam, payload = {}) => {
  await ensureOffboardingHandoverSchema();
  const id = parsePositiveInt(idParam);
  if (!id) throw fail("Mã phiếu bàn giao không hợp lệ");

  const decision = normalizeText(payload.decision || payload.action).toUpperCase();
  if (!["APPROVE", "APPROVED", "REVISION_REQUIRED", "REJECT", "RETURN"].includes(decision)) {
    throw fail("Quyết định duyệt không hợp lệ (APPROVED hoặc REVISION_REQUIRED)");
  }
  const isApprove = decision === "APPROVE" || decision === "APPROVED";
  const comment = normalizeText(payload.comment || payload.manager_comment || payload.note).slice(0, 3000);
  if (!isApprove && !comment) {
    throw fail("Vui lòng nhập nội dung cần nhân viên bổ sung khi trả về phiếu bàn giao.", 400);
  }

  const actorUserId = parsePositiveInt(user?.user_id ?? user?.id);

  const notifications = await withTransaction(async (connection) => {
    const actorEmpId = await resolveActorEmployeeId(connection, user);
    const [rows] = await connection.query(
      `${SELECT_WORK_HANDOVER_BASE} WHERE wh.id = ? FOR UPDATE`,
      [id],
    );
    if (!rows.length) throw fail("Không tìm thấy phiếu bàn giao công việc", 404);
    const current = rows[0];

    if (actorEmpId && Number(current.employee_id) === Number(actorEmpId)) {
      throw fail("Không thể tự duyệt phiếu bàn giao công việc của chính mình.", 403);
    }

    const isDirectManager = Boolean(
      actorEmpId &&
        current.manager_employee_id &&
        Number(current.manager_employee_id) === Number(actorEmpId),
    );
    const isDeptManager =
      String(user?.role_id || "").toUpperCase() === "MANAGER" &&
      parsePositiveInt(user?.department_id) &&
      Number(user.department_id) === Number(current.department_id);

    if (!isDirectManager && !isDeptManager && !isHrOrAdmin(user)) {
      throw fail("Chỉ Quản lý trực tiếp hoặc HR/Quản trị viên mới được duyệt phiếu bàn giao công việc.", 403);
    }
    if (current.status !== "SUBMITTED") {
      throw fail("Chỉ có thể duyệt phiếu đang ở trạng thái Đã gửi duyệt (SUBMITTED).", 409);
    }

    const createdNotifs = [];

    if (!isApprove) {
      await connection.query(
        `UPDATE work_handovers
            SET status = 'REVISION_REQUIRED',
                manager_comment = ?,
                reviewed_by_user_id = ?,
                reviewed_at = NOW(),
                updated_at = NOW()
          WHERE id = ?`,
        [comment, actorUserId, id],
      );

      const n = await notifyEmployeeUser(connection, current.employee_id, {
        type: "WORK_HANDOVER_REVISION_REQUIRED",
        title: `Yêu cầu bổ sung bàn giao công việc (${current.handover_code})`,
        message: `Quản lý yêu cầu bổ sung phiếu bàn giao công việc ${current.handover_code}: ${comment}`,
        priority: "HIGH",
        display_mode: "BANNER",
        require_action: 1,
        action_label: "Cập nhật bàn giao",
        action_url: `#/ho-so-ca-nhan?tab=handover&workHandoverId=${id}`,
        target_type: "WORK_HANDOVER",
        target_id: id,
        dedupe_key: `WORK_HANDOVER_REV:${id}:${Date.now()}`,
        payload: { work_handover_id: id, comment },
      });
      if (n) createdNotifs.push(n);
      return createdNotifs;
    }

    // APPROVE -> Cập nhật APPROVED + Sinh PDF lưu vào contract_files + Đồng bộ contract_terminations
    const [items] = await connection.query(
      `SELECT whi.*, COALESCE(re.full_name, whi.receiver_name) AS receiver_display_name
         FROM work_handover_items whi
         LEFT JOIN employees re ON re.id = whi.receiver_employee_id
        WHERE whi.work_handover_id = ?
        ORDER BY whi.sort_order ASC, whi.id ASC`,
      [id],
    );

    const reviewerName = user?.full_name || user?.username || current.manager_name || "Quản lý trực tiếp";
    const approvedAtIso = new Date().toISOString();
    const html = buildWorkHandoverHtml({
      handover: {
        ...current,
        manager_comment: comment || null,
        reviewer_name: reviewerName,
        approved_at: approvedAtIso,
      },
      items,
    });

    const storedPdf = await generateAndStoreHandoverPdf(connection, {
      contractId: current.contract_id,
      fileCategory: "WORK_HANDOVER",
      handoverId: id,
      handoverCode: current.handover_code,
      title: `Biên bản bàn giao công việc ${current.handover_code}`,
      html,
      uploadedByUserId: actorUserId,
      uploadedByEmployeeId: actorEmpId,
    });

    await connection.query(
      `UPDATE work_handovers
          SET status = 'APPROVED',
              manager_comment = ?,
              reviewed_by_user_id = ?,
              reviewed_at = NOW(),
              approved_at = NOW(),
              pdf_file_id = COALESCE(?, pdf_file_id),
              updated_at = NOW()
        WHERE id = ?`,
      [comment || null, actorUserId, storedPdf?.file_id || null, id],
    );

    if (current.termination_id) {
      await syncTerminationWorkChecklist(
        connection,
        current.termination_id,
        storedPdf?.file_id || null,
      );
    }

    const empNotif = await notifyEmployeeUser(connection, current.employee_id, {
      type: "WORK_HANDOVER_APPROVED",
      title: `Đã phê duyệt bàn giao công việc (${current.handover_code})`,
      message: `Phiếu bàn giao công việc ${current.handover_code} đã được phê duyệt và lưu biên bản vào hồ sơ hợp đồng.`,
      priority: "NORMAL",
      display_mode: "BANNER",
      require_action: 0,
      action_label: "Xem biên bản",
      action_url: `#/ho-so-ca-nhan?tab=handover&workHandoverId=${id}`,
      target_type: "WORK_HANDOVER",
      target_id: id,
      dedupe_key: `WORK_HANDOVER_APPROVED:${id}:EMP`,
      payload: { work_handover_id: id, pdf_file_id: storedPdf?.file_id || null },
    });
    if (empNotif) createdNotifs.push(empNotif);

    const hrNotifs = await notifyHrManagers(
      connection,
      {
        type: "WORK_HANDOVER_APPROVED",
        title: `Hoàn tất bàn giao công việc: ${current.employee_name} (${current.handover_code})`,
        message: `${reviewerName} đã duyệt bàn giao công việc cho ${current.employee_name} (${current.contract_code}).`,
        priority: "NORMAL",
        display_mode: "BANNER",
        require_action: 0,
        action_label: "Xem thanh lý HĐ",
        action_url: `#/cham-dut-hop-dong`,
        target_type: "WORK_HANDOVER",
        target_id: id,
        dedupe_key: `WORK_HANDOVER_APPROVED:${id}:HR`,
        payload: {
          work_handover_id: id,
          termination_id: current.termination_id || null,
          pdf_file_id: storedPdf?.file_id || null,
        },
      },
      actorUserId,
    );
    createdNotifs.push(...hrNotifs);

    return createdNotifs;
  });

  publishMany(notifications);
  return getWorkHandoverDetail(user, id);
};

export const rescheduleWorkHandover = async (user, idParam, payload = {}) => {
  await ensureOffboardingHandoverSchema();
  if (!isHrOrAdmin(user)) {
    throw fail("Chỉ HR hoặc Quản trị viên mới được đổi lịch / gửi ngay phiếu bàn giao.", 403);
  }
  const id = parsePositiveInt(idParam);
  if (!id) throw fail("Mã phiếu bàn giao không hợp lệ");

  const sendNow = Boolean(payload.send_now);
  const newSchedule = sendNow ? null : parseScheduledDateTime(payload.scheduled_send_at);
  if (!sendNow && !newSchedule) {
    throw fail("Vui lòng chọn ngày hẹn gửi mới hoặc chọn Gửi ngay.");
  }

  const notifications = await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      `SELECT wh.*, c.contract_code
         FROM work_handovers wh
         INNER JOIN contracts c ON c.id = wh.contract_id
        WHERE wh.id = ? FOR UPDATE`,
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu bàn giao công việc", 404);
    if (current.status !== "SCHEDULED") {
      throw fail("Chỉ có thể đổi lịch hoặc gửi ngay khi phiếu đang ở trạng thái Hẹn gửi (SCHEDULED).", 409);
    }

    if (sendNow) {
      await connection.query(
        `UPDATE work_handovers
            SET status = 'SENT', scheduled_send_at = NULL, sent_at = NOW(), updated_at = NOW()
          WHERE id = ?`,
        [id],
      );
      const n = await notifyEmployeeUser(connection, current.employee_id, {
        type: "WORK_HANDOVER_SENT",
        title: `Yêu cầu bàn giao công việc (${current.handover_code})`,
        message: `Phòng Nhân sự đã gửi phiếu bàn giao công việc ${current.handover_code} cho hợp đồng ${current.contract_code}. Vui lòng điền và gửi Quản lý duyệt.`,
        priority: "HIGH",
        display_mode: "BANNER",
        require_action: 1,
        action_label: "Điền phiếu bàn giao",
        action_url: `#/ho-so-ca-nhan?tab=handover&workHandoverId=${id}`,
        target_type: "WORK_HANDOVER",
        target_id: id,
        dedupe_key: `WORK_HANDOVER_SENT:${id}`,
        payload: { work_handover_id: id, handover_code: current.handover_code },
      });
      return n ? [n] : [];
    }

    await connection.query(
      "UPDATE work_handovers SET scheduled_send_at = ?, updated_at = NOW() WHERE id = ?",
      [newSchedule, id],
    );
    return [];
  });

  publishMany(notifications);
  return getWorkHandoverDetail(user, id);
};

export const getWorkHandoverPdfDownload = async (user, idParam) => {
  const detail = await getWorkHandoverDetail(user, idParam);
  if (!detail.pdf_file_id) {
    throw fail("Phiếu bàn giao công việc chưa có file PDF biên bản.", 404);
  }
  const file = await resolveStoredContractFile(db, detail.pdf_file_id);
  if (!file) throw fail("Không tìm thấy file PDF trên máy chủ.", 404);
  return file;
};

/**
 * Cronjob: Quét các phiếu work_handovers đang SCHEDULED và đã đến hạn gửi (<= NOW()).
 */
export const dispatchScheduledWorkHandovers = async () => {
  await ensureOffboardingHandoverSchema();
  const [dueRows] = await db.query(
    `SELECT id FROM work_handovers
      WHERE status = 'SCHEDULED'
        AND scheduled_send_at IS NOT NULL
        AND scheduled_send_at <= NOW()
      ORDER BY scheduled_send_at ASC
      LIMIT 50`,
  );

  let dispatchedCount = 0;
  for (const row of dueRows) {
    const notifications = await withTransaction(async (connection) => {
      const [[current]] = await connection.query(
        `SELECT wh.*, c.contract_code
           FROM work_handovers wh
           INNER JOIN contracts c ON c.id = wh.contract_id
          WHERE wh.id = ? FOR UPDATE`,
        [Number(row.id)],
      );
      if (!current || current.status !== "SCHEDULED") return [];

      await connection.query(
        `UPDATE work_handovers
            SET status = 'SENT', sent_at = NOW(), updated_at = NOW()
          WHERE id = ?`,
        [Number(row.id)],
      );

      const n = await notifyEmployeeUser(connection, current.employee_id, {
        type: "WORK_HANDOVER_SENT",
        title: `Yêu cầu bàn giao công việc (${current.handover_code})`,
        message: `Đã đến lịch bàn giao công việc (${current.handover_code}) cho hợp đồng ${current.contract_code}. Vui lòng điền danh mục công việc và gửi Quản lý duyệt.`,
        priority: "HIGH",
        display_mode: "BANNER",
        require_action: 1,
        action_label: "Điền phiếu bàn giao",
        action_url: `#/ho-so-ca-nhan?tab=handover&workHandoverId=${current.id}`,
        target_type: "WORK_HANDOVER",
        target_id: Number(current.id),
        dedupe_key: `WORK_HANDOVER_SENT:${current.id}`,
        event_key: `WORK_HANDOVER_SENT:${current.id}`,
        payload: {
          work_handover_id: Number(current.id),
          handover_code: current.handover_code,
          contract_id: Number(current.contract_id),
        },
      });
      dispatchedCount += 1;
      return n ? [n] : [];
    });
    publishMany(notifications);
  }
  return dispatchedCount;
};
