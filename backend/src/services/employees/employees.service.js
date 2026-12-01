import { db } from "../../config/database.js";
import { buildEmployeeScope } from "../../utils/helper.js";
import { attendanceError } from "../diem-danh-nhat-ky-quet-the-phan-ca/diemDanhNhatKyQuetThePhanCa.service.js";
import {
  notifyEmployee,
  publishNotificationRow,
} from "../notifications/notification.service.js";

const STATUS_FILTERS = ["ALL", "ACTIVE", "WORKING", "MATERNITY", "RESIGNED"];

const normalizeText = (value) => String(value ?? "").trim();

const parsePositiveInt = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
};

const parseBirthMonth = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 12
    ? number
    : null;
};

const buildScopeConditions = (user) => {
  const scope = buildEmployeeScope(user);

  if (!scope.clause) return { conditions: [], params: [] };

  return {
    conditions: [scope.clause.replace(/^WHERE\s+/i, "")],
    params: [...scope.params],
  };
};

const buildWhereClause = (conditions) =>
  conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

export const validateEmployeeFilters = (query = {}) => {
  const status = normalizeText(query.status || "ALL").toUpperCase();

  if (!STATUS_FILTERS.includes(status)) {
    return { error: "Trạng thái lọc không hợp lệ" };
  }

  const departmentId = parsePositiveInt(query.department_id);
  if (query.department_id !== undefined && query.department_id !== "" && !departmentId) {
    return { error: "Phòng ban lọc không hợp lệ" };
  }

  const positionId = parsePositiveInt(query.position_id);
  if (query.position_id !== undefined && query.position_id !== "" && !positionId) {
    return { error: "Chức vụ lọc không hợp lệ" };
  }

  const birthMonth = parseBirthMonth(query.birth_month);
  if (query.birth_month !== undefined && query.birth_month !== "" && !birthMonth) {
    return { error: "Tháng sinh không hợp lệ" };
  }

  const keyword = normalizeText(query.keyword || query.q).slice(0, 100);

  return {
    filters: { status, departmentId, positionId, birthMonth, keyword },
  };
};

export const getEmployeeList = async (user, filters = {}) => {
  const { conditions, params } = buildScopeConditions(user);

  if (filters.keyword) {
    const like = `%${filters.keyword}%`;
    conditions.push(
      "(e.employee_code LIKE ? OR e.full_name LIKE ? OR e.phone LIKE ? OR e.email LIKE ? OR e.citizen_id LIKE ?)",
    );
    params.push(like, like, like, like, like);
  }

  if (filters.departmentId) {
    conditions.push("e.department_id = ?");
    params.push(filters.departmentId);
  }

  if (filters.positionId) {
    conditions.push("e.position_id = ?");
    params.push(filters.positionId);
  }

  if (filters.status === "ACTIVE") {
    conditions.push("e.work_status IN ('WORKING', 'MATERNITY')");
  } else if (filters.status && filters.status !== "ALL") {
    conditions.push("e.work_status = ?");
    params.push(filters.status);
  }

  if (filters.birthMonth) {
    conditions.push("MONTH(e.dob) = ?");
    params.push(filters.birthMonth);
  }

  const whereClause = buildWhereClause(conditions);

  const [rows] = await db.query(
    `SELECT
      e.id,
      e.employee_code,
      e.full_name,
      e.gender,
      DATE_FORMAT(e.dob, '%Y-%m-%d') AS dob,
      e.phone,
      e.email,
      e.citizen_id,
      e.department_id,
      COALESCE(d.department_code, d.dept_code) AS department_code,
      COALESCE(d.department_name, d.name) AS department_name,
      e.position_id,
      COALESCE(p.position_code, p.pos_code) AS position_code,
      COALESCE(p.position_name, p.name, p.title) AS position_name,
      COALESCE(p.position_name, p.name, p.title) AS position_title,
      p.grade_level,
      e.base_salary,
      e.work_status,
      (e.face_descriptor IS NOT NULL) AS has_face_descriptor,
      e.face_status,
      DATE_FORMAT(e.face_enrolled_at, '%Y-%m-%d %H:%i:%s') AS face_enrolled_at,
      DATE_FORMAT(e.face_reset_at, '%Y-%m-%d %H:%i:%s') AS face_reset_at,
      e.face_reset_reason,
      DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS hire_date,
      DATE_FORMAT(e.resign_date, '%Y-%m-%d') AS resign_date
    FROM employees e
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN positions p ON p.id = e.position_id
    ${whereClause}
    ORDER BY e.employee_code ASC`,
    params,
  );

  if (!rows.length) return rows;

  const employeeIds = rows.map((row) => Number(row.id)).filter(Boolean);
  const placeholders = employeeIds.map(() => "?").join(", ");

  const [contractRows] = await db.query(
    `SELECT
       c.id,
       c.employee_id,
       c.contract_code,
       c.contract_type,
       DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
       DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
       DATE_FORMAT(c.effective_date, '%Y-%m-%d') AS effective_date,
       c.signed_salary,
       c.insurance_salary,
       c.status,
       c.approval_status,
       DATE_FORMAT(c.signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
       c.previous_contract_id,
       c.renewal_case_id,
       prev_c.contract_code AS previous_contract_code
     FROM contracts c
     LEFT JOIN contracts prev_c ON prev_c.id = c.previous_contract_id
     WHERE c.employee_id IN (${placeholders})
       AND c.status NOT IN ('DRAFT', 'REJECTED')
       AND COALESCE(c.approval_status, 'SIGNED') NOT IN ('DRAFT', 'PENDING_APPROVAL', 'REJECTED')
     ORDER BY
       c.employee_id ASC,
       CASE WHEN c.superseded_at IS NULL THEN 0 ELSE 1 END ASC,
       FIELD(c.status, 'ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'TERMINATED'),
       COALESCE(c.signed_at, c.created_at) DESC,
       c.id DESC`,
    employeeIds,
  );

  const latestContractByEmployee = new Map();
  for (const contract of contractRows) {
    const empId = Number(contract.employee_id);
    if (!latestContractByEmployee.has(empId)) {
      latestContractByEmployee.set(empId, contract);
    }
  }

  let latestRenewalByEmployee = new Map();
  try {
    const [renewalRows] = await db.query(
      `SELECT
         cr.id AS renewal_case_id,
         cr.employee_id,
         cr.case_code,
         DATE_FORMAT(cr.completed_at, '%Y-%m-%d %H:%i:%s') AS completed_at,
         old_c.contract_code AS old_contract_code
       FROM contract_renewals cr
       LEFT JOIN contracts old_c ON old_c.id = cr.old_contract_id
       WHERE cr.employee_id IN (${placeholders})
         AND (cr.completion_status = 'COMPLETED' OR cr.result_code = 'RENEWED')
       ORDER BY
         cr.employee_id ASC,
         COALESCE(cr.completed_at, cr.updated_at, cr.created_at) DESC,
         cr.id DESC`,
      employeeIds,
    );
    for (const renewal of renewalRows) {
      const empId = Number(renewal.employee_id);
      if (!latestRenewalByEmployee.has(empId)) {
        latestRenewalByEmployee.set(empId, renewal);
      }
    }
  } catch (error) {
    if (!["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes(error?.code)) {
      throw error;
    }
  }

  return rows.map((row) => {
    const empId = Number(row.id);
    const lc = latestContractByEmployee.get(empId) || null;
    const lr = latestRenewalByEmployee.get(empId) || null;
    const hasRenewed = Boolean(
      lr || lc?.previous_contract_id || lc?.renewal_case_id,
    );
    return {
      ...row,
      latest_contract_id: lc ? Number(lc.id) : null,
      latest_contract_code: lc?.contract_code || null,
      latest_contract_type: lc?.contract_type || null,
      latest_contract_start_date: lc?.start_date || null,
      latest_contract_end_date: lc?.end_date || null,
      latest_contract_effective_date: lc?.effective_date || null,
      latest_contract_signed_salary: lc?.signed_salary ?? null,
      latest_contract_insurance_salary: lc?.insurance_salary ?? null,
      latest_contract_status: lc?.status || null,
      latest_contract_approval_status: lc?.approval_status || null,
      latest_contract_signed_at: lc?.signed_at || null,
      latest_contract_previous_code: lc?.previous_contract_code || null,
      latest_renewal_case_id: lr ? Number(lr.renewal_case_id) : null,
      latest_renewal_case_code: lr?.case_code || null,
      latest_renewal_completed_at: lr?.completed_at || null,
      latest_renewal_old_contract_code: lr?.old_contract_code || null,
      has_renewed_contract: hasRenewed ? 1 : 0,
    };
  });
};

export const resetEmployeeFace = async (employeeId, resetBy, reason) => {
  const id = Number(employeeId);
  if (!Number.isInteger(id) || id <= 0)
    throw attendanceError("Mã nhân viên không hợp lệ", 400);

  const text = String(reason ?? "").trim();
  if (text.length < 5 || text.length > 255)
    throw attendanceError("Lý do Reset FaceID phải có từ 5 đến 255 ký tự", 400);

  const adminId = Number(resetBy);
  const [result] = await db.query(
    `UPDATE employees
     SET face_descriptor = NULL,
         face_status = 'UNREGISTERED',
         face_enrolled_at = NULL,
         face_reset_by = ?,
         face_reset_at = NOW(),
         face_reset_reason = ?
     WHERE id = ?`,
    [Number.isInteger(adminId) && adminId > 0 ? adminId : null, text, id],
  );
  if (result.affectedRows !== 1)
    throw attendanceError("Không tìm thấy hồ sơ nhân viên", 404);

  const [rows] = await db.query(
    `SELECT id, face_status,
            DATE_FORMAT(face_enrolled_at, '%Y-%m-%d %H:%i:%s') AS face_enrolled_at,
            DATE_FORMAT(face_reset_at, '%Y-%m-%d %H:%i:%s') AS face_reset_at,
            face_reset_reason
     FROM employees WHERE id = ?`,
    [id],
  );
  const notificationRows = await notifyEmployee(db, id, {
    type: "FACE_RESET",
    title: "FaceID đã được reset",
    message: `Quản trị viên đã reset FaceID của bạn. Lý do: ${text}. Vui lòng đăng ký lại để tiếp tục điểm danh.`,
    priority: "CRITICAL",
    action_url: "#/ho-so-ca-nhan",
    action_label: "Đăng ký lại",
    require_action: true,
    dedupe_key: `FACE_RESET:${id}:${Date.now()}`,
    payload: { employee_id: id, reason: text },
  });
  notificationRows.forEach(publishNotificationRow);
  return rows[0];
};

export const getEmployeeSummary = async (user) => {
  const { conditions, params } = buildScopeConditions(user);
  const whereClause = buildWhereClause(conditions);

  const [rows] = await db.query(
    `SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN e.work_status = 'WORKING' THEN 1 ELSE 0 END) AS working,
      SUM(CASE WHEN e.work_status = 'MATERNITY' THEN 1 ELSE 0 END) AS maternity,
      SUM(CASE WHEN e.work_status = 'RESIGNED' THEN 1 ELSE 0 END) AS resigned
    FROM employees e
    ${whereClause}`,
    params,
  );

  const summary = rows[0] || {};

  return {
    total: Number(summary.total || 0),
    working: Number(summary.working || 0),
    maternity: Number(summary.maternity || 0),
    resigned: Number(summary.resigned || 0),
  };
};

export const getEmployeeFilterOptions = async () => {
  const [departments] = await db.query(
    `SELECT id,
            COALESCE(department_code, dept_code) AS department_code,
            COALESCE(department_name, name) AS department_name,
            COALESCE(department_name, name) AS name
     FROM departments
     ORDER BY COALESCE(department_name, name) ASC`,
  );

  const [positions] = await db.query(
    `SELECT id,
            department_id,
            COALESCE(position_code, pos_code) AS position_code,
            COALESCE(position_name, name, title) AS position_name,
            COALESCE(position_name, name, title) AS title,
            grade_level
     FROM positions
     ORDER BY COALESCE(position_name, name, title) ASC`,
  );

  return { departments, positions };
};
