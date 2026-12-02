import { db } from "../../config/database.js";
import {
  notifyApprovers,
  notifyEmployee,
  notifyUsers,
  publishNotificationRow,
  resolveRequestStageNotifications,
} from "../notifications/notification.service.js";
import {
  assertCanApprove,
  buildEmployeeScope,
  hasPermission,
} from "../../utils/helper.js";
import { resolveOpenPayrollMonth } from "../../utils/monthLock.js";
import {
  clearLatePenalty,
  ensureAttendancePolicySchema,
} from "../attendance-policy/attendancePolicy.service.js";
import { selectEmployeeContractSummary } from "../../utils/employeeContractSummary.js";
import { upsertUserSignature } from "../signatures/signature.service.js";

const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

const REQUEST_TYPES = ["RESIGNATION", "TEMPORARY_LEAVE"];
const DEFAULT_TITLES = {
  RESIGNATION: "Đơn xin nghỉ việc",
  TEMPORARY_LEAVE: "Đơn xin tạm nghỉ",
};
const ACTIVE_STATUSES = [
  "DRAFT",
  "PENDING_DEPARTMENT",
  "PENDING_HR",
  "WAITING_EMPLOYEE_UPDATE",
  "PENDING_DIRECTOR",
];
const VIEW_STATUSES = [...ACTIVE_STATUSES, "APPROVED", "REJECTED", "CANCELLED"];
const REQUEST_TYPE_LABELS = {
  RESIGNATION: "đơn xin nghỉ việc",
  TEMPORARY_LEAVE: "đơn xin tạm nghỉ",
};
const HR_ROLES = ["HR_ADMIN", "SUPER_ADMIN"];
const TEMPORARY_LEAVE_DIRECTOR_AFTER_DAYS = Math.max(
  1,
  Number.parseInt(process.env.TEMPORARY_LEAVE_DIRECTOR_AFTER_DAYS || "3", 10) ||
  3,
);
const REQUEST_ATTACHMENT_MAX_FILES = 5;
const REQUEST_ATTACHMENT_MAX_SIZE = 10 * 1024 * 1024;
const REQUEST_ATTACHMENT_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "jpg",
  "jpeg",
  "png",
]);

const isHrRole = (user) => HR_ROLES.includes(user?.role_id);

const toPolicyDate = (value) => {
  if (value instanceof Date) return value;
  const matched = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!matched) return null;
  const parsed = new Date(
    Number(matched[1]),
    Number(matched[2]) - 1,
    Number(matched[3]),
  );
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const temporaryLeaveNeedsDirector = (request) => {
  if (request?.request_type !== "TEMPORARY_LEAVE") return false;
  const startDate = toPolicyDate(request.start_date);
  const endDate = toPolicyDate(request.end_date);
  if (!startDate || !endDate) return true;
  const totalDays = Math.floor((endDate - startDate) / 86400000) + 1;
  return totalDays > TEMPORARY_LEAVE_DIRECTOR_AFTER_DAYS;
};

const assertHrRole = (user, message) => {
  if (
    !isHrRole(user) ||
    !hasPermission(user?.permissions, "HR.PROFILE_MANAGE")
  ) {
    throw fail(message, 403);
  }
};

const publishNotifications = (rows = []) => {
  if (rows.length) setImmediate(() => rows.forEach(publishNotificationRow));
};

const notifyRoles = async (connection, roles = [], data = {}) => {
  if (!roles.length) return [];
  const placeholders = roles.map(() => "?").join(", ");
  const [rows] = await connection.query(
    `SELECT id FROM users WHERE is_active = 1 AND role_id IN (${placeholders})`,
    roles,
  );
  return notifyUsers(
    connection,
    rows.map((row) => row.id),
    data,
  );
};

const SIGNATURE_STAGE_LABELS = {
  SUBMIT: "Người làm đơn",
  PENDING_DEPARTMENT: "Trưởng phòng",
  PENDING_HR: "HR",
  PENDING_DIRECTOR: "Giám đốc",
};

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const selectRequestSignatures = async (executor, requestId) => {
  const [rows] = await executor.query(
    `SELECT id, request_id, user_id, role_id, signer_name, signature_data, stage, signed_at
       FROM employee_request_signatures
      WHERE request_id = ?
      ORDER BY signed_at ASC, id ASC`,
    [requestId],
  );
  return rows;
};

const captureApprovalSignature = async (
  connection,
  {
    requestId,
    userId,
    roleId,
    stage,
    inlineSignatureData = null,
    requireSignature = false,
  },
) => {
  let signatureData = "";
  if (inlineSignatureData && String(inlineSignatureData).trim()) {
    signatureData = await upsertUserSignature(
      connection,
      userId,
      inlineSignatureData,
    );
  } else {
    const [signatures] = await connection.query(
      "SELECT signature_data FROM user_signatures WHERE user_id = ? LIMIT 1",
      [userId],
    );
    signatureData = signatures[0]?.signature_data || "";
  }

  if (requireSignature && !signatureData) {
    throw fail("Vui lòng tạo chữ ký cá nhân trước khi ký duyệt đơn.", 400);
  }

  const [names] = await connection.query(
    `SELECT COALESCE(e.full_name, u.username) AS signer_name
       FROM users u
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE u.id = ? LIMIT 1`,
    [userId],
  );

  await connection.query(
    `INSERT INTO employee_request_signatures
      (request_id, user_id, role_id, signer_name, signature_data, stage, signed_at)
     VALUES (?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE
       signature_data = VALUES(signature_data),
       signer_name = VALUES(signer_name),
       signed_at = NOW()`,
    [
      requestId,
      userId,
      roleId || "",
      names[0]?.signer_name || "Người ký",
      signatureData,
      stage,
    ],
  );
};

const appendSignaturesToDocument = (html, signatures = []) => {
  const base = String(html || "").replace(
    /<!-- HRM_SIGNATURE_BLOCK_START -->[\s\S]*?<!-- HRM_SIGNATURE_BLOCK_END -->/g,
    "",
  );
  if (!signatures.length) return base;

  const rows = signatures
    .map((signature) => {
      const source = String(signature.signature_data || "");
      const validSource = /^data:image\/(png|jpeg|webp);base64,/.test(source);
      const label =
        SIGNATURE_STAGE_LABELS[signature.stage] ||
        signature.role_id ||
        "Người duyệt";
      const time = signature.signed_at
        ? new Date(
          String(signature.signed_at).replace(" ", "T"),
        ).toLocaleString("vi-VN")
        : "";
      const signatureCell = validSource
        ? `<p style="text-align:center;"><img src="${source}" alt="Chữ ký ${escapeHtml(signature.signer_name || "")}"></p>`
        : `<p style="text-align:center;">Chưa có chữ ký</p>`;
      return `<tr>
        <td style="padding:6px 8px;border:1px solid #ccc;width:28%;"><p><strong>${escapeHtml(label)}</strong><br>${escapeHtml(signature.signer_name || "—")}</p></td>
        <td style="padding:6px 8px;border:1px solid #ccc;text-align:center;">${signatureCell}</td>
        <td style="padding:6px 8px;border:1px solid #ccc;width:24%;"><p>${escapeHtml(time)}</p></td>
      </tr>`;
    })
    .join("");

  if (!rows) return base;

  return `${base}
<!-- HRM_SIGNATURE_BLOCK_START -->
<h3 style="margin-top:24px;">Ký duyệt</h3>
<table style="width:100%;border-collapse:collapse;font-size:12px;">
  <tbody>${rows}</tbody>
</table>
<!-- HRM_SIGNATURE_BLOCK_END -->`;
};

const REQUEST_COLUMNS = `r.id, r.employee_id, r.department_id, r.request_type,
  r.title, r.reason, r.document_id, r.document_title, r.document_template_code,
  r.document_content_json, r.document_content_html,
  DATE_FORMAT(r.start_date, '%Y-%m-%d') AS start_date,
  DATE_FORMAT(r.last_working_date, '%Y-%m-%d') AS last_working_date,
  DATE_FORMAT(r.end_date, '%Y-%m-%d') AS end_date,
  r.status, r.submitted_at, r.created_at, r.updated_at,
  r.employee_code_snapshot AS employee_code_at_submit,
  r.full_name_snapshot AS full_name_at_submit,
  r.department_name_snapshot AS department_name_at_submit,
  COALESCE(r.employee_code_snapshot, e.employee_code) AS employee_code,
  COALESCE(r.full_name_snapshot, e.full_name) AS full_name,
  COALESCE(r.department_name_snapshot, d.department_name, d.name) AS department_name,
  EXISTS(
    SELECT 1 FROM request_information_requests rir
    WHERE rir.request_id = r.id AND rir.status = 'SUBMITTED'
  ) AS has_pending_supplement,
  (
    SELECT lq.id FROM liquidation_requests lq
    WHERE lq.source_request_id = r.id AND lq.status <> 'REJECTED'
    ORDER BY lq.id DESC LIMIT 1
  ) AS liquidation_id,
  (
    SELECT lq.status FROM liquidation_requests lq
    WHERE lq.source_request_id = r.id AND lq.status <> 'REJECTED'
    ORDER BY lq.id DESC LIMIT 1
  ) AS liquidation_status`;

const REQUEST_PROFILE_COLUMNS = `,
  e.work_status AS profile_work_status,
  DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS profile_hire_date,
  e.phone AS profile_phone,
  e.email AS profile_email,
  COALESCE(p.position_name, p.name, p.title) AS profile_position_title,
  p.grade_level AS profile_grade_level,
  e.citizen_id AS profile_citizen_id`;

const parseDate = (value, field) => {
  const text = String(value || "");
  const parsed = new Date(`${text}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(text) ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== text
  ) {
    throw fail(`${field} không hợp lệ (YYYY-MM-DD)`);
  }
  return text;
};

const parseText = (value, field, { required = false, max = 255 } = {}) => {
  const text = String(value ?? "").trim();
  if (required && !text) throw fail(`Vui lòng nhập ${field}`);
  if (text.length > max)
    throw fail(`${field} không được vượt quá ${max} ký tự`);
  return text;
};

const parsePositiveInt = (value, field) => {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw fail(`${field} không hợp lệ`);
  }
  return number;
};

const normalizeRequestRow = (row) => {
  if (!row) return row;
  let documentContent = null;
  if (row.document_content_json) {
    try {
      documentContent =
        typeof row.document_content_json === "string"
          ? JSON.parse(row.document_content_json)
          : row.document_content_json;
    } catch (error) {
      documentContent = null;
    }
  }
  return {
    ...row,
    document_content_json: documentContent,
  };
};

const buildListFilters = (filters = {}) => {
  const result = {};
  if (filters.request_type) {
    if (!REQUEST_TYPES.includes(filters.request_type)) {
      throw fail("Loại đơn không hợp lệ");
    }
    result.request_type = filters.request_type;
  }
  if (filters.status) {
    if (!VIEW_STATUSES.includes(filters.status)) {
      throw fail("Trạng thái đơn không hợp lệ");
    }
    result.status = filters.status;
  }
  result.employee_id = parsePositiveInt(filters.employee_id, "Mã nhân viên");
  result.department_id = parsePositiveInt(
    filters.department_id,
    "Mã phòng ban",
  );
  result.from_date = filters.from_date
    ? parseDate(filters.from_date, "Từ ngày")
    : null;
  result.to_date = filters.to_date
    ? parseDate(filters.to_date, "Đến ngày")
    : null;
  if (result.from_date && result.to_date && result.to_date < result.from_date) {
    throw fail("Đến ngày không được trước từ ngày");
  }
  result.keyword = parseText(filters.keyword || filters.q, "Từ khóa", {
    max: 100,
  });
  return result;
};

const transaction = async (operation) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const resolveResignationDates = (payload = {}, now = new Date()) => {
  const hasStart = Boolean(String(payload?.start_date || "").trim());
  const hasLast = Boolean(String(payload?.last_working_date || "").trim());

  if (!hasStart && !hasLast) {
    const todayIso = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
    }).format(now);
    return { startDate: todayIso, lastWorkingDate: null };
  }

  const lastWorkingDate = parseDate(
    payload.last_working_date || payload.start_date,
    "ngày làm việc cuối",
  );
  const startDate = hasStart
    ? parseDate(payload.start_date, "ngày bắt đầu nghỉ")
    : lastWorkingDate;
  if (lastWorkingDate < startDate) {
    throw fail("Ngày làm việc cuối không được trước ngày bắt đầu nghỉ");
  }
  return { startDate, lastWorkingDate };
};

export const createEmployeeRequest = async (
  user,
  payload = {},
  requestType,
) => {
  if (!REQUEST_TYPES.includes(requestType)) throw fail("Loại đơn không hợp lệ");

  const employeeId = Number(user?.employee_id);
  if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
    throw fail("Tài khoản chưa liên kết hồ sơ nhân sự", 403);
  }
  const actorId = Number(user?.user_id ?? employeeId);
  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw fail("Thông tin người dùng không hợp lệ", 403);
  }
  if (payload.employee_id && Number(payload.employee_id) !== employeeId) {
    throw fail("Chỉ được tạo đơn cho chính mình", 403);
  }

  const title = parseText(
    payload.title || DEFAULT_TITLES[requestType],
    "tiêu đề",
    {
      required: true,
    },
  );
  const reason = parseText(
    payload.reason ||
      (String(payload.creation_mode || "").toUpperCase() === "UPLOAD"
        ? "Đơn nộp kèm file tải lên"
        : ""),
    "lý do",
    {
      required: true,
      max: 5000,
    },
  );
  const documentId = parsePositiveInt(payload.document_id, "Mã văn bản");
  const documentTitle = payload.document_title
    ? parseText(payload.document_title, "tiêu đề văn bản", { max: 255 })
    : null;
  const documentTemplateCode = payload.document_template_code
    ? parseText(payload.document_template_code, "mẫu văn bản", {
      max: 50,
    }).toLowerCase()
    : null;
  let documentContentJson = null;
  let documentContentHtml = null;
  if (payload.document_content_json) {
    documentContentJson =
      typeof payload.document_content_json === "string"
        ? payload.document_content_json
        : JSON.stringify(payload.document_content_json);
    parseText(documentContentJson, "nội dung văn bản", { max: 2000000 });
  }
  if (payload.document_content_html) {
    documentContentHtml = parseText(
      payload.document_content_html,
      "nội dung văn bản",
      {
        max: 2000000,
      },
    );
  }

  let startDate;
  let lastWorkingDate = null;
  let endDate = null;

  if (requestType === "RESIGNATION") {
    ({ startDate, lastWorkingDate } = resolveResignationDates(payload));
  } else {
    startDate = parseDate(payload.start_date, "ngày bắt đầu tạm nghỉ");
    endDate = parseDate(payload.end_date, "ngày kết thúc tạm nghỉ");
    if (endDate < startDate) {
      throw fail("Ngày kết thúc tạm nghỉ không được trước ngày bắt đầu");
    }
  }

  return transaction(async (connection) => {
    const [employees] = await connection.query(
      `SELECT e.id, e.department_id, e.employee_code, e.full_name,
              COALESCE(d.department_name, d.name) AS department_name
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
        WHERE e.id = ? LIMIT 1`,
      [employeeId],
    );
    if (!employees.length) throw fail("Không tìm thấy hồ sơ nhân sự", 404);
    const departmentId = employees[0].department_id ?? null;
    const employeeCodeSnapshot = employees[0].employee_code ?? null;
    const fullNameSnapshot = employees[0].full_name ?? null;
    const departmentNameSnapshot = employees[0].department_name ?? null;

    const placeholders = ACTIVE_STATUSES.map(() => "?").join(", ");
    const statusParams = [employeeId, requestType, ...ACTIVE_STATUSES];
    const [existing] = await connection.query(
      `SELECT id FROM employee_requests
        WHERE employee_id = ? AND request_type = ? AND status IN (${placeholders})
        ${requestType === "TEMPORARY_LEAVE" ? "AND start_date <= ? AND end_date >= ?" : ""}
        LIMIT 1`,
      requestType === "TEMPORARY_LEAVE"
        ? [...statusParams, endDate, startDate]
        : statusParams,
    );
    if (existing.length)
      throw fail("Đã tồn tại đơn đang xử lý trùng nội dung", 409);

    const initialStatus = isHrRole(user)
      ? "PENDING_DIRECTOR"
      : "PENDING_DEPARTMENT";

    const [result] = await connection.query(
      `INSERT INTO employee_requests
        (employee_id, department_id, employee_code_snapshot, full_name_snapshot, department_name_snapshot,
         request_type, title, reason, document_id, document_title, document_template_code,
         document_content_json, document_content_html,
         start_date, last_working_date, end_date, status, submitted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        employeeId,
        departmentId,
        employeeCodeSnapshot,
        fullNameSnapshot,
        departmentNameSnapshot,
        requestType,
        title,
        reason,
        documentId,
        documentTitle,
        documentTemplateCode,
        documentContentJson,
        documentContentHtml,
        startDate,
        lastWorkingDate,
        endDate,
        initialStatus,
      ],
    );

    await connection.query(
      `INSERT INTO workflow_actions
        (entity_type, entity_id, actor_id, action, from_status, to_status, comment)
        VALUES ('EMPLOYEE_REQUEST', ?, ?, 'SUBMIT', 'DRAFT', ?, ?)`,
      [result.insertId, actorId, initialStatus, title],
    );

    await captureApprovalSignature(connection, {
      requestId: result.insertId,
      userId: actorId,
      roleId: user?.role_id,
      stage: "SUBMIT",
      inlineSignatureData: payload.signature_data || null,
      requireSignature: false,
    });

    if (documentContentHtml) {
      const initialSignatures = await selectRequestSignatures(
        connection,
        result.insertId,
      );
      await connection.query(
        "UPDATE employee_requests SET document_content_html = ? WHERE id = ?",
        [
          appendSignaturesToDocument(documentContentHtml, initialSignatures),
          result.insertId,
        ],
      );
    }

    const [rows] = await connection.query(
      "SELECT id, request_type, title, status, submitted_at FROM employee_requests WHERE id = ?",
      [result.insertId],
    );
    return {
      created: rows[0],
      notifyContext: {
        requestId: result.insertId,
        requestType,
        initialStatus,
        employeeId,
        fullNameSnapshot,
      },
    };
  }).then(({ created, notifyContext }) => {
    setImmediate(async () => {
      try {
        const {
          requestId: rid,
          requestType: rType,
          initialStatus: initStatus,
          employeeId: empId,
          fullNameSnapshot: empName,
        } = notifyContext;
        const typeLabel = REQUEST_TYPE_LABELS[rType] || "đơn từ";
        let createdNotifications = [];
        if (initStatus === "PENDING_DIRECTOR") {
          createdNotifications = await notifyRoles(db, ["DIRECTOR"], {
            type: "EMPLOYEE_REQUEST_PENDING_DIRECTOR",
            title: "Đơn từ chờ Giám đốc duyệt & ký",
            message: `HR đã tạo ${typeLabel} #${rid}, đang chờ Giám đốc tiếp nhận và ký duyệt.`,
            priority: "CRITICAL",
            action_url: "#/duyet-don/cho-giam-doc",
            action_label: "Xem đơn chờ GĐ",
            require_action: true,
            dedupe_key: `EMPLOYEE_REQUEST_DIRECTOR:${rid}`,
            payload: { request_id: rid, request_type: rType },
          });
        } else {
          createdNotifications = await notifyApprovers(db, empId, {
            type: "EMPLOYEE_REQUEST_PENDING",
            title: "Đơn từ chờ Trưởng phòng tiếp nhận",
            message: `${empName || "Nhân viên"} đã gửi ${typeLabel} #${rid}, đang chờ Trưởng phòng tiếp nhận và chuyển lên Giám đốc.`,
            priority: "HIGH",
            action_url: "#/duyet-don/can-duyet",
            action_label: "Tiếp nhận & chuyển GĐ",
            require_action: true,
            dedupe_key: `EMPLOYEE_REQUEST_PENDING:${rid}`,
            payload: { request_id: rid, request_type: rType },
          });
        }
        publishNotifications(createdNotifications);
      } catch (err) {
        console.error("Async create request notification failed:", err.message || err);
      }
    });
    return created;
  });
};

export const createResignationRequest = (user, payload = {}) =>
  createEmployeeRequest(user, payload, "RESIGNATION");

export const createTemporaryLeaveRequest = (user, payload = {}) =>
  createEmployeeRequest(user, payload, "TEMPORARY_LEAVE");

export const listEmployeeRequests = async (user, filters = {}) => {
  const parsed = buildListFilters(filters);
  const scope = buildEmployeeScope(user);
  const conditions = [scope.clause || "WHERE 1 = 1"];
  const params = [...scope.params];

  if (parsed.request_type) {
    conditions.push("r.request_type = ?");
    params.push(parsed.request_type);
  }
  if (parsed.status) {
    conditions.push("r.status = ?");
    params.push(parsed.status);
  }
  if (parsed.employee_id) {
    conditions.push("r.employee_id = ?");
    params.push(parsed.employee_id);
  }
  if (parsed.department_id) {
    conditions.push("r.department_id = ?");
    params.push(parsed.department_id);
  }
  if (parsed.from_date) {
    conditions.push("r.start_date >= ?");
    params.push(parsed.from_date);
  }
  if (parsed.to_date) {
    conditions.push("r.start_date <= ?");
    params.push(parsed.to_date);
  }
  if (parsed.keyword) {
    conditions.push(
      "(r.title LIKE ? OR r.reason LIKE ? OR e.employee_code LIKE ? OR e.full_name LIKE ?)",
    );
    const pattern = `%${parsed.keyword}%`;
    params.push(pattern, pattern, pattern, pattern);
  }

  const [rows] = await db.query(
    `SELECT ${REQUEST_COLUMNS}
      FROM employee_requests r
      JOIN employees e ON e.id = r.employee_id
      LEFT JOIN departments d ON d.id = r.department_id
      ${conditions.join(" AND ")}
      ORDER BY r.id DESC`,
    params,
  );

  const summary = {
    total: rows.length,
    pending: rows.filter((row) => ACTIVE_STATUSES.includes(row.status)).length,
    approved: rows.filter((row) => row.status === "APPROVED").length,
    rejected: rows.filter((row) => row.status === "REJECTED").length,
  };

  return {
    total: rows.length,
    summary,
    requests: rows.map(normalizeRequestRow),
  };
};

const selectWorkflowHistory = async (executor, requestId) => {
  const [rows] = await executor.query(
    `SELECT a.id, a.action, a.from_status, a.to_status, a.comment, a.created_at,
            COALESCE(emp.full_name, u.username) AS actor_name
      FROM workflow_actions a
      LEFT JOIN users u ON u.id = a.actor_id
      LEFT JOIN employees emp ON emp.id = u.employee_id
      WHERE a.entity_type = 'EMPLOYEE_REQUEST' AND a.entity_id = ?
      ORDER BY a.id ASC`,
    [requestId],
  );
  return rows;
};

const selectScopedRequestForAttachment = async (executor, user, requestId) => {
  const scope = buildEmployeeScope(user);
  const [rows] = await executor.query(
    `SELECT r.id, r.title, r.employee_id, r.department_id
      FROM employee_requests r
      JOIN employees e ON e.id = r.employee_id
      ${scope.clause || "WHERE 1 = 1"} AND r.id = ?
      LIMIT 1`,
    [...scope.params, requestId],
  );
  if (!rows.length) throw fail("Không tìm thấy đơn", 404);
  return rows[0];
};

const selectEmployeeRequestAttachments = async (executor, requestId) => {
  const [rows] = await executor.query(
    `SELECT id, file_name, file_format, mime_type, file_size, created_at
      FROM employee_request_files
      WHERE request_id = ?
      ORDER BY id ASC`,
    [requestId],
  );
  return rows.map((row) => ({
    id: row.id,
    file_name: row.file_name,
    file_format: row.file_format,
    mime_type: row.mime_type,
    file_size: Number(row.file_size || 0),
    created_at: row.created_at,
  }));
};

const normalizeAttachmentFile = (file) => {
  if (!Buffer.isBuffer(file?.buffer)) {
    throw fail("Không đọc được file đính kèm", 400);
  }
  const fileName = String(file.originalname || file.name || "")
    .split(/[\\/]/)
    .pop()
    .trim();
  if (!fileName) throw fail("Tên file đính kèm không hợp lệ", 400);
  const extension = fileName.includes(".")
    ? fileName.split(".").pop().toLowerCase()
    : "";
  if (!REQUEST_ATTACHMENT_EXTENSIONS.has(extension)) {
    throw fail("Chỉ hỗ trợ file PDF, DOC, DOCX, JPG, PNG", 400);
  }
  const fileSize = Number(file.size || file.buffer.length || 0);
  if (!fileSize) throw fail("File đính kèm không được rỗng", 400);
  if (fileSize > REQUEST_ATTACHMENT_MAX_SIZE) {
    throw fail("Mỗi file đính kèm tối đa 10MB", 400);
  }
  return {
    file_name: fileName.slice(0, 255),
    file_format: extension.toUpperCase(),
    mime_type: String(file.mimetype || "application/octet-stream").slice(0, 150),
    file_size: fileSize,
    buffer: file.buffer,
  };
};

export const getEmployeeRequestDetail = async (user, id) => {
  const requestId = parsePositiveInt(id, "Mã đơn");
  if (!requestId) throw fail("Mã đơn không hợp lệ");

  const scope = buildEmployeeScope(user);
  const [rows] = await db.query(
    `SELECT ${REQUEST_COLUMNS}${REQUEST_PROFILE_COLUMNS}
      FROM employee_requests r
      JOIN employees e ON e.id = r.employee_id
      LEFT JOIN departments d ON d.id = r.department_id
      LEFT JOIN positions p ON p.id = e.position_id
      ${scope.clause || "WHERE 1 = 1"} AND r.id = ?
      LIMIT 1`,
    [...scope.params, requestId],
  );
  if (!rows.length) throw fail("Không tìm thấy đơn", 404);

  const [timeline, signatures, attachments, contractSummary] = await Promise.all([
    selectWorkflowHistory(db, requestId),
    selectRequestSignatures(db, requestId),
    selectEmployeeRequestAttachments(db, requestId),
    selectEmployeeContractSummary(db, rows[0].employee_id, user),
  ]);
  return {
    ...normalizeRequestRow(rows[0]),
    timeline,
    signatures,
    attachments,
    current_contract: contractSummary.current_contract,
    contracts: contractSummary.contracts,
  };
};

export const getEmployeeRequestHistory = async (user, id) => {
  const requestId = parsePositiveInt(id, "Mã đơn");
  if (!requestId) throw fail("Mã đơn không hợp lệ");

  const scope = buildEmployeeScope(user);
  const [rows] = await db.query(
    `SELECT r.id
      FROM employee_requests r
      JOIN employees e ON e.id = r.employee_id
      ${scope.clause || "WHERE 1 = 1"} AND r.id = ?
      LIMIT 1`,
    [...scope.params, requestId],
  );
  if (!rows.length) throw fail("Không tìm thấy đơn", 404);

  return {
    request_id: requestId,
    entity_type: "EMPLOYEE_REQUEST",
    history: await selectWorkflowHistory(db, requestId),
  };
};

const resolveNextStatus = (request, action) => {
  if (action === "reject") return "REJECTED";
  if (request.status === "PENDING_DEPARTMENT") return "PENDING_DIRECTOR";
  if (request.status === "PENDING_HR") {
    if (request.request_type === "RESIGNATION") return "PENDING_DIRECTOR";
    return temporaryLeaveNeedsDirector(request)
      ? "PENDING_DIRECTOR"
      : "APPROVED";
  }
  if (request.status === "PENDING_DIRECTOR") return "APPROVED";
  throw fail("Đơn ở trạng thái hiện tại không thể duyệt", 409);
};

const eachDateInRange = (startDate, endDate) => {
  const dates = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  const last = new Date(`${endDate}T00:00:00Z`);
  if (
    !Number.isFinite(cursor.getTime()) ||
    !Number.isFinite(last.getTime()) ||
    cursor > last
  )
    return dates;
  for (let index = 0; index < 400 && cursor <= last; index += 1) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
};

export const processEmployeeRequest = async (
  user,
  id,
  action,
  payload = {},
) => {
  if (!["approve", "reject"].includes(action))
    throw fail("Hành động không hợp lệ");
  const requestId = parsePositiveInt(id, "Mã đơn");
  if (!requestId) throw fail("Mã đơn không hợp lệ");
  const actorId = Number(user?.user_id ?? user?.employee_id);
  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw fail("Thông tin người dùng không hợp lệ", 403);
  }

  return transaction(async (connection) => {
    const [rows] = await connection.query(
      "SELECT * FROM employee_requests WHERE id = ? FOR UPDATE",
      [requestId],
    );
    if (!rows.length) throw fail("Không tìm thấy đơn", 404);
    const request = rows[0];

    if (Number(user?.employee_id) === Number(request.employee_id)) {
      throw fail("Không thể tự duyệt đơn của chính mình", 403);
    }

    const nextStatus = resolveNextStatus(request, action);

    if (request.status === "PENDING_DIRECTOR") {
      if (user?.role_id !== "DIRECTOR") {
        throw fail("Chỉ Giám đốc được duyệt đơn ở bước này", 403);
      }
    } else if (request.status === "PENDING_HR") {
      assertHrRole(user, "Chỉ HR được xử lý đơn ở bước này");
    } else if (request.status === "PENDING_DEPARTMENT") {
      await assertCanApprove(connection, user, request.employee_id);
    } else {
      throw fail("Đơn ở trạng thái hiện tại không thể xử lý", 409);
    }

    await resolveOpenPayrollMonth(
      connection,
      request.employee_id,
      request.start_date,
    );
    const endDate = String(
      request.end_date || request.last_working_date || request.start_date,
    ).slice(0, 10);
    if (endDate.slice(0, 7) !== String(request.start_date).slice(0, 7))
      await resolveOpenPayrollMonth(connection, request.employee_id, endDate);

    const comment =
      action === "reject"
        ? parseText(payload.reject_reason || payload.reason, "lý do từ chối", {
          required: true,
          max: 5000,
        })
        : parseText(payload.note, "ghi chú", { max: 1000 });

    await connection.query(
      "UPDATE employee_requests SET status = ? WHERE id = ?",
      [nextStatus, requestId],
    );
    if (
      nextStatus === "APPROVED" &&
      request.request_type === "TEMPORARY_LEAVE"
    ) {
      await ensureAttendancePolicySchema();
      const start = String(request.start_date || "").slice(0, 10);
      const end = endDate;
      for (const workDate of eachDateInRange(start, end)) {
        const payrollMonth = await resolveOpenPayrollMonth(
          connection,
          request.employee_id,
          workDate,
        );
        await clearLatePenalty(connection, {
          employeeId: request.employee_id,
          workDate,
          payrollMonth,
          reason: "Miễn phạt (Đơn đã duyệt)",
        });
      }
    }
    await connection.query(
      `INSERT INTO workflow_actions
        (entity_type, entity_id, actor_id, action, from_status, to_status, comment)
        VALUES ('EMPLOYEE_REQUEST', ?, ?, ?, ?, ?, ?)`,
      [
        requestId,
        actorId,
        action === "approve" ? "APPROVE" : "REJECT",
        request.status,
        nextStatus,
        comment || null,
      ],
    );

    if (action === "approve") {
      await captureApprovalSignature(connection, {
        requestId,
        userId: actorId,
        roleId: user?.role_id,
        stage: request.status,
        inlineSignatureData: payload.signature_data || null,
        requireSignature: request.status === "PENDING_DIRECTOR",
      });

      const signatures = await selectRequestSignatures(connection, requestId);
      if (request.document_content_html) {
        await connection.query(
          "UPDATE employee_requests SET document_content_html = ? WHERE id = ?",
          [
            appendSignaturesToDocument(
              request.document_content_html,
              signatures,
            ),
            requestId,
          ],
        );
      }
    }

    return {
      result: { id: requestId, from_status: request.status, status: nextStatus },
      notifyContext: {
        requestId,
        requestType: request.request_type,
        fromStatus: request.status,
        nextStatus,
        employeeId: request.employee_id,
        employeeLabel: request.full_name_snapshot || "nhân viên",
      },
    };
  }).then(({ result, notifyContext }) => {
    setImmediate(async () => {
      try {
        const {
          requestId: rid,
          requestType,
          fromStatus,
          nextStatus: ns,
          employeeId: empId,
          employeeLabel,
        } = notifyContext;
        await resolveRequestStageNotifications(db, rid, fromStatus);
        const typeLabel = REQUEST_TYPE_LABELS[requestType] || "đơn từ";
        const processNotifications = [];

        if (ns === "PENDING_HR") {
          processNotifications.push(
            ...(await notifyRoles(db, ["HR_ADMIN"], {
              type: "EMPLOYEE_REQUEST_PENDING_HR",
              title: "Đơn từ chuyển HR",
              message: `${typeLabel} #${rid} đã được phê duyệt bởi quản lý, chờ HR kiểm tra.`,
              priority: "HIGH",
              action_url: "#/duyet-don/da-chuyen-hr",
              action_label: "Xem đơn chờ HR",
              require_action: true,
              dedupe_key: `EMPLOYEE_REQUEST_HR:${rid}`,
              payload: { request_id: rid, request_type: requestType },
            })),
          );
        }

        if (ns === "PENDING_DIRECTOR") {
          const forwardSource =
            fromStatus === "PENDING_DEPARTMENT" ? "Trưởng phòng" : "HR";
          processNotifications.push(
            ...(await notifyRoles(db, ["DIRECTOR"], {
              type: "EMPLOYEE_REQUEST_PENDING_DIRECTOR",
              title: "Đơn từ chờ Giám đốc tiếp nhận & ký",
              message: `${forwardSource} đã tiếp nhận và chuyển ${typeLabel} #${rid} của ${employeeLabel} lên Giám đốc phê duyệt & ký.`,
              priority: "CRITICAL",
              action_url: "#/duyet-don/cho-giam-doc",
              action_label: "Tiếp nhận & ký duyệt",
              require_action: true,
              dedupe_key: `EMPLOYEE_REQUEST_DIRECTOR:${rid}`,
              payload: { request_id: rid, request_type: requestType },
            })),
            ...(await notifyEmployee(db, empId, {
              type: "EMPLOYEE_REQUEST_FORWARDED_DIRECTOR",
              title: "Trưởng phòng đã tiếp nhận đơn",
              message: `${typeLabel} #${rid} đã được ${forwardSource} tiếp nhận và chuyển lên Giám đốc xem xét ký duyệt.`,
              priority: "MEDIUM",
              display_mode: "INBOX_ONLY",
              action_url: `#/don-tu/${rid}`,
              action_label: "Xem chi tiết đơn",
              dedupe_key: `EMPLOYEE_REQUEST_FWD_DIRECTOR:${rid}`,
              payload: { request_id: rid, status: ns },
            })),
          );
        }

        if (ns === "APPROVED") {
          const isResignation = requestType === "RESIGNATION";
          processNotifications.push(
            ...(await notifyEmployee(db, empId, {
              type: "EMPLOYEE_REQUEST_RESULT",
              title: "Giám đốc đã ký duyệt đơn",
              message: isResignation
                ? `${typeLabel} #${rid} đã được Giám đốc ký duyệt và tự động chuyển về HR để lập đề xuất thanh lý hợp đồng & bàn giao công việc.`
                : `${typeLabel} #${rid} đã được Giám đốc ký duyệt.`,
              priority: "HIGH",
              display_mode: "INBOX_ONLY",
              action_url: `#/don-tu/${rid}`,
              action_label: "Xem chi tiết đơn",
              dedupe_key: `EMPLOYEE_REQUEST_RESULT:${rid}:APPROVED`,
              payload: { request_id: rid, status: ns },
            })),
            ...(await notifyRoles(db, ["HR_ADMIN"], {
              type: isResignation
                ? "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION"
                : "EMPLOYEE_REQUEST_APPROVED_HR",
              title: isResignation
                ? "Giám đốc đã ký đơn nghỉ việc — Lập đề xuất thanh lý & bàn giao"
                : "Đơn từ đã được Giám đốc ký duyệt",
              message: isResignation
                ? `Giám đốc đã ký duyệt ${typeLabel} #${rid} của ${employeeLabel}. Hệ thống đã tự chuyển về HR để lập đề xuất thanh lý hợp đồng và bàn giao công việc.`
                : `Giám đốc đã ký duyệt ${typeLabel} #${rid} của ${employeeLabel}.`,
              priority: isResignation ? "CRITICAL" : "MEDIUM",
              display_mode: isResignation ? undefined : "INBOX_ONLY",
              action_url: isResignation
                ? `#/thanh-ly-hop-dong?from_request=${rid}`
                : `#/hr-don-tu/da-duyet`,
              action_label: isResignation ? "Lập thanh lý & bàn giao" : "Xem đơn đã duyệt",
              require_action: isResignation,
              dedupe_key: `EMPLOYEE_REQUEST_APPROVED_HR:${rid}`,
              payload: { request_id: rid, request_type: requestType, status: ns },
            })),
          );
        }

        if (ns === "REJECTED") {
          processNotifications.push(
            ...(await notifyEmployee(db, empId, {
              type: "EMPLOYEE_REQUEST_RESULT",
              title: "Đơn từ bị từ chối",
              message: `${typeLabel} #${rid} đã bị từ chối.`,
              priority: "MEDIUM",
              display_mode: "INBOX_ONLY",
              action_url: `#/don-tu/${rid}`,
              action_label: "Xem chi tiết đơn",
              dedupe_key: `EMPLOYEE_REQUEST_RESULT:${rid}:REJECTED`,
              payload: { request_id: rid, status: ns },
            })),
          );
        }

        publishNotifications(processNotifications);
      } catch (err) {
        console.error("Async employee request notification failed:", err.message || err);
      }
    });
    return result;
  });
};

export const requestEmployeeUpdate = async (user, id, payload = {}) => {
  assertHrRole(user, "Chỉ HR được yêu cầu bổ sung hồ sơ");
  const requestId = parsePositiveInt(id, "Mã đơn");
  if (!requestId) throw fail("Mã đơn không hợp lệ");
  const actorId = Number(user?.user_id ?? user?.employee_id);
  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw fail("Thông tin người dùng không hợp lệ", 403);
  }
  const content = parseText(payload.content, "nội dung cần bổ sung", {
    required: true,
    max: 5000,
  });

  return transaction(async (connection) => {
    const [rows] = await connection.query(
      "SELECT id, employee_id, status FROM employee_requests WHERE id = ? FOR UPDATE",
      [requestId],
    );
    if (!rows.length) throw fail("Không tìm thấy đơn", 404);
    if (Number(user?.employee_id) === Number(rows[0].employee_id)) {
      throw fail("Không thể yêu cầu bổ sung đơn của chính mình", 403);
    }
    if (rows[0].status !== "PENDING_HR") {
      throw fail(
        "Chỉ có thể yêu cầu bổ sung khi đơn đang chờ HR kiểm tra",
        409,
      );
    }

    const [pending] = await connection.query(
      "SELECT id FROM request_information_requests WHERE request_id = ? AND status = 'PENDING' LIMIT 1",
      [requestId],
    );
    if (pending.length) {
      throw fail("Đơn đã có yêu cầu bổ sung chưa được phản hồi", 409);
    }

    const [result] = await connection.query(
      `INSERT INTO request_information_requests
        (request_id, requested_by, content, status, requested_at)
        VALUES (?, ?, ?, 'PENDING', NOW())`,
      [requestId, actorId, content],
    );
    await connection.query(
      "UPDATE employee_requests SET status = 'WAITING_EMPLOYEE_UPDATE' WHERE id = ?",
      [requestId],
    );
    await connection.query(
      `INSERT INTO workflow_actions
        (entity_type, entity_id, actor_id, action, from_status, to_status, comment)
        VALUES ('EMPLOYEE_REQUEST', ?, ?, 'REQUEST_UPDATE', 'PENDING_HR', 'WAITING_EMPLOYEE_UPDATE', ?)`,
      [requestId, actorId, content],
    );

    return {
      id: requestId,
      status: "WAITING_EMPLOYEE_UPDATE",
      information_request_id: result.insertId,
    };
  }).then((result) => {
    setImmediate(() => {
      void resolveRequestStageNotifications(db, requestId, "PENDING_HR").catch(
        () => {},
      );
    });
    return result;
  });
};

export const resubmitEmployeeRequest = async (user, id, payload = {}) => {
  const requestId = parsePositiveInt(id, "Mã đơn");
  if (!requestId) throw fail("Mã đơn không hợp lệ");
  const actorId = Number(user?.user_id ?? user?.employee_id);
  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw fail("Thông tin người dùng không hợp lệ", 403);
  }
  const responseNote = parseText(
    payload.response_note || payload.note,
    "nội dung bổ sung",
    { required: true, max: 5000 },
  );

  return transaction(async (connection) => {
    const [rows] = await connection.query(
      "SELECT id, employee_id, status FROM employee_requests WHERE id = ? FOR UPDATE",
      [requestId],
    );
    if (!rows.length) throw fail("Không tìm thấy đơn", 404);
    const request = rows[0];

    if (Number(user?.employee_id) !== Number(request.employee_id)) {
      throw fail("Chỉ nhân viên làm đơn được gửi lại hồ sơ", 403);
    }
    if (request.status !== "WAITING_EMPLOYEE_UPDATE") {
      throw fail("Đơn hiện tại không chờ bổ sung hồ sơ", 409);
    }

    const updatedReason = payload.reason
      ? parseText(payload.reason, "lý do", { max: 5000 })
      : null;
    if (updatedReason) {
      await connection.query(
        "UPDATE employee_requests SET reason = ? WHERE id = ?",
        [updatedReason, requestId],
      );
    }

    const [answered] = await connection.query(
      `UPDATE request_information_requests
        SET status = 'SUBMITTED', responded_at = NOW(), response_note = ?
        WHERE request_id = ? AND status = 'PENDING'`,
      [responseNote, requestId],
    );
    if (!answered.affectedRows) {
      throw fail("Không tìm thấy yêu cầu bổ sung đang chờ", 409);
    }

    await connection.query(
      "UPDATE employee_requests SET status = 'PENDING_HR' WHERE id = ?",
      [requestId],
    );
    await connection.query(
      `INSERT INTO workflow_actions
        (entity_type, entity_id, actor_id, action, from_status, to_status, comment)
        VALUES ('EMPLOYEE_REQUEST', ?, ?, 'RESUBMIT', 'WAITING_EMPLOYEE_UPDATE', 'PENDING_HR', ?)`,
      [requestId, actorId, responseNote],
    );

    return {
      id: requestId,
      status: "PENDING_HR",
      updated_information_requests: answered.affectedRows,
    };
  });
};

export const checkEmployeeRequest = async (user, id, payload = {}) => {
  assertHrRole(user, "Chỉ HR được kiểm tra hồ sơ");
  const requestId = parsePositiveInt(id, "Mã đơn");
  if (!requestId) throw fail("Mã đơn không hợp lệ");
  const actorId = Number(user?.user_id ?? user?.employee_id);
  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw fail("Thông tin người dùng không hợp lệ", 403);
  }
  const note = parseText(payload.note, "ghi chú", { max: 1000 });

  return transaction(async (connection) => {
    const [rows] = await connection.query(
      "SELECT id, employee_id, status FROM employee_requests WHERE id = ? FOR UPDATE",
      [requestId],
    );
    if (!rows.length) throw fail("Không tìm thấy đơn", 404);
    const request = rows[0];

    if (Number(user?.employee_id) === Number(request.employee_id)) {
      throw fail("Không thể kiểm tra đơn của chính mình", 403);
    }
    if (request.status !== "PENDING_HR") {
      throw fail("Chỉ có thể kiểm tra hồ sơ khi đơn đang chờ HR", 409);
    }

    const [checked] = await connection.query(
      `SELECT id FROM workflow_actions
        WHERE entity_type = 'EMPLOYEE_REQUEST' AND entity_id = ?
          AND actor_id = ? AND action = 'CHECK' AND from_status = 'PENDING_HR'
        LIMIT 1`,
      [requestId, actorId],
    );
    if (checked.length) {
      throw fail("Bạn đã kiểm tra hồ sơ ở bước này", 409);
    }

    await connection.query(
      `INSERT INTO workflow_actions
        (entity_type, entity_id, actor_id, action, from_status, to_status, comment)
        VALUES ('EMPLOYEE_REQUEST', ?, ?, 'CHECK', 'PENDING_HR', 'PENDING_HR', ?)`,
      [requestId, actorId, note || null],
    );

    return { id: requestId, status: request.status, checked: true };
  });
};

export const receiveEmployeeRequest = async (user, id, payload = {}) => {
  assertHrRole(user, "Chỉ HR được tiếp nhận hồ sơ bổ sung");
  const requestId = parsePositiveInt(id, "Mã đơn");
  if (!requestId) throw fail("Mã đơn không hợp lệ");
  const actorId = Number(user?.user_id ?? user?.employee_id);
  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw fail("Thông tin người dùng không hợp lệ", 403);
  }
  const note = parseText(payload.note, "ghi chú", { max: 1000 });

  return transaction(async (connection) => {
    const [rows] = await connection.query(
      "SELECT id, employee_id, status FROM employee_requests WHERE id = ? FOR UPDATE",
      [requestId],
    );
    if (!rows.length) throw fail("Không tìm thấy đơn", 404);
    const request = rows[0];

    if (Number(user?.employee_id) === Number(request.employee_id)) {
      throw fail("Không thể tiếp nhận đơn của chính mình", 403);
    }
    if (request.status !== "PENDING_HR") {
      throw fail("Chỉ có thể tiếp nhận hồ sơ khi đơn đang chờ HR", 409);
    }

    const [submitted] = await connection.query(
      "SELECT id FROM request_information_requests WHERE request_id = ? AND status = 'SUBMITTED' LIMIT 1",
      [requestId],
    );
    if (!submitted.length) {
      throw fail("Không có hồ sơ bổ sung nào chờ tiếp nhận", 409);
    }

    const [result] = await connection.query(
      "UPDATE request_information_requests SET status = 'RECEIVED' WHERE request_id = ? AND status = 'SUBMITTED'",
      [requestId],
    );
    await connection.query(
      `INSERT INTO workflow_actions
        (entity_type, entity_id, actor_id, action, from_status, to_status, comment)
        VALUES ('EMPLOYEE_REQUEST', ?, ?, 'RECEIVE', 'PENDING_HR', 'PENDING_HR', ?)`,
      [requestId, actorId, note || null],
    );

    return {
      id: requestId,
      status: request.status,
      received: result.affectedRows,
    };
  });
};

export const saveEmployeeRequestFiles = async (user, id, files = []) => {
  const requestId = parsePositiveInt(id, "Mã đơn");
  if (!requestId) throw fail("Mã đơn không hợp lệ");

  const uploadedFiles = Array.isArray(files) ? files.filter((file) => file?.buffer) : [];
  if (!uploadedFiles.length) throw fail("Vui lòng chọn file để tải lên", 400);
  if (uploadedFiles.length > REQUEST_ATTACHMENT_MAX_FILES) {
    throw fail(`Tối đa ${REQUEST_ATTACHMENT_MAX_FILES} file đính kèm`, 400);
  }

  const attachments = uploadedFiles.map(normalizeAttachmentFile);
  const uploadedByName =
    String(user?.full_name || user?.username || "").slice(0, 255) || null;

  return transaction(async (connection) => {
    await selectScopedRequestForAttachment(connection, user, requestId);
    for (const attachment of attachments) {
      await connection.query(
        `INSERT INTO employee_request_files
          (request_id, file_name, file_format, mime_type, file_size, file_data, uploaded_by, uploaded_by_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          requestId,
          attachment.file_name,
          attachment.file_format,
          attachment.mime_type,
          attachment.file_size,
          attachment.buffer,
          user.user_id,
          uploadedByName,
        ],
      );
    }
    return selectEmployeeRequestAttachments(connection, requestId);
  });
};

export const downloadEmployeeRequestFile = async (
  user,
  requestIdValue,
  fileIdValue,
) => {
  const requestId = parsePositiveInt(requestIdValue, "Mã đơn");
  const fileId = parsePositiveInt(fileIdValue, "Mã file");
  if (!requestId || !fileId) throw fail("Mã file không hợp lệ");

  await selectScopedRequestForAttachment(db, user, requestId);
  const [rows] = await db.query(
    `SELECT file_name, mime_type, file_data
      FROM employee_request_files
      WHERE id = ? AND request_id = ?
      LIMIT 1`,
    [fileId, requestId],
  );
  if (!rows.length) throw fail("Không tìm thấy file đính kèm", 404);
  return rows[0];
};
