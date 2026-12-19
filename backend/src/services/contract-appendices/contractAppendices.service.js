import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { db } from "../../config/database.js";
import { notify } from "../notifications/notification.service.js";
import {
  CONTRACT_FILE_ROOT,
  resolveExistingPathWithinRoots,
  toStoredRelativePath,
} from "../contracts/contract-paths.js";

const APPENDIX_TYPES = [
  "SALARY_CHANGE",
  "POSITION_CHANGE",
  "DEPARTMENT_CHANGE",
  "OTHER",
];

const APPENDIX_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "SIGNED",
  "ACTIVE",
  "REJECTED",
  "CANCELLED",
];

const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

const getTodayVietnam = () => {
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
};

const formatDateOnly = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    const shifted = new Date(value.getTime() + 7 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
};

const parseDate = (value, field) => {
  const text = String(value || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw fail(`${field} không hợp lệ (YYYY-MM-DD)`);
  }
  const d = new Date(`${text}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== text) {
    throw fail(`${field} không hợp lệ`);
  }
  return text;
};

const parsePositiveInt = (value, field) => {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw fail(`${field} không hợp lệ`);
  }
  return n;
};

const parseJsonSafe = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const actorUserId = (user) => {
  const id = Number(user?.user_id ?? user?.id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const isDirectorOrSuper = (user) =>
  ["DIRECTOR", "SUPER_ADMIN"].includes(String(user?.role_id || "").toUpperCase());

const generateAppendixCode = (contractCode) => {
  const prefix = String(contractCode || "HD")
    .replace(/[^A-Za-z0-9-]/g, "")
    .slice(0, 18);
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  const ymd = getTodayVietnam().replace(/-/g, "").slice(2);
  return `PL-${prefix}-${ymd}-${rand}`;
};

const sha256File = (filePath) => {
  try {
    const buffer = fs.readFileSync(filePath);
    return crypto.createHash("sha256").update(buffer).digest("hex");
  } catch {
    return null;
  }
};

const buildScopeClause = (user) => {
  const scope = String(user?.data_scope || "SELF").toUpperCase();
  if (scope === "ALL") return { clause: "1 = 1", params: [] };
  if (scope === "DEPARTMENT" && Number(user?.department_id) > 0) {
    return {
      clause: "e.department_id = ?",
      params: [Number(user.department_id)],
    };
  }
  if (Number(user?.employee_id) > 0) {
    return { clause: "a.employee_id = ?", params: [Number(user.employee_id)] };
  }
  return { clause: "1 = 0", params: [] };
};

const withTransaction = async (fn) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const res = await fn(connection);
    await connection.commit();
    return res;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const loadContractAndEmployee = async (connection, contractId) => {
  const [rows] = await connection.query(
    `SELECT c.id AS contract_id, c.contract_code, c.status AS contract_status,
            c.employee_id, c.signed_salary, c.contract_type,
            DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
            e.employee_code, e.full_name, e.base_salary,
            e.department_id, e.position_id,
            COALESCE(d.department_name, d.name) AS department_name,
            COALESCE(p.position_name, p.name, p.title) AS position_name
       FROM contracts c
       INNER JOIN employees e ON e.id = c.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
      WHERE c.id = ?
      LIMIT 1`,
    [contractId],
  );
  if (!rows.length) throw fail("Không tìm thấy hợp đồng gốc", 404);
  return rows[0];
};

const buildSnapshotAndValidateValues = async (
  connection,
  contractInfo,
  appendixType,
  rawNewValues = {},
) => {
  const oldValues = {
    signed_salary:
      contractInfo.signed_salary !== null
        ? Number(contractInfo.signed_salary)
        : null,
    base_salary:
      contractInfo.base_salary !== null
        ? Number(contractInfo.base_salary)
        : null,
    position_id: contractInfo.position_id
      ? Number(contractInfo.position_id)
      : null,
    position_name: contractInfo.position_name || null,
    department_id: contractInfo.department_id
      ? Number(contractInfo.department_id)
      : null,
    department_name: contractInfo.department_name || null,
  };

  const nv =
    rawNewValues && typeof rawNewValues === "object" ? { ...rawNewValues } : {};
  const newValues = {};

  if (appendixType === "SALARY_CHANGE") {
    const rawSalary =
      nv.signed_salary ?? nv.base_salary ?? nv.salary ?? nv.new_salary;
    const salary = Number(rawSalary);
    if (!Number.isFinite(salary) || salary <= 0) {
      throw fail("Vui lòng nhập mức lương mới hợp lệ (> 0)");
    }
    newValues.signed_salary = salary;
    newValues.base_salary = salary;
  } else if (appendixType === "POSITION_CHANGE") {
    const posId = parsePositiveInt(
      nv.position_id ?? nv.new_position_id,
      "Chức danh mới",
    );
    if (!posId) throw fail("Vui lòng chọn chức danh mới");
    const [[pos]] = await connection.query(
      "SELECT id, COALESCE(position_name, name, title) AS position_name FROM positions WHERE id = ? LIMIT 1",
      [posId],
    );
    if (!pos) throw fail("Chức danh mới không tồn tại", 404);
    newValues.position_id = Number(pos.id);
    newValues.position_name = pos.position_name || null;
  } else if (appendixType === "DEPARTMENT_CHANGE") {
    const deptId = parsePositiveInt(
      nv.department_id ?? nv.new_department_id,
      "Phòng ban mới",
    );
    if (!deptId) throw fail("Vui lòng chọn phòng ban mới");
    const [[dept]] = await connection.query(
      "SELECT id, COALESCE(department_name, name) AS department_name FROM departments WHERE id = ? LIMIT 1",
      [deptId],
    );
    if (!dept) throw fail("Phòng ban mới không tồn tại", 404);
    newValues.department_id = Number(dept.id);
    newValues.department_name = dept.department_name || null;
  } else {
    const summary = String(
      nv.summary ?? nv.terms ?? nv.description ?? "",
    ).trim();
    if (!summary) {
      throw fail("Vui lòng nhập nội dung điều khoản thay đổi");
    }
    newValues.summary = summary;
  }

  return { oldValues, newValues };
};

/**
 * Thực thi hiệu ứng nghiệp vụ khi Phụ lục chuyển sang ACTIVE trong transaction hiện tại.
 * - Cập nhật lương / position_id / department_id vào employees (và signed_salary vào contracts nếu đổi lương).
 * - Giữ nguyên contracts.status = 'ACTIVE'.
 */
const applyAppendixActivationTx = async (connection, appendixRow, userId) => {
  const [[contract]] = await connection.query(
    "SELECT id, status, employee_id, signed_salary FROM contracts WHERE id = ? FOR UPDATE",
    [appendixRow.contract_id],
  );
  if (!contract) throw fail("Không tìm thấy hợp đồng gốc", 404);
  if (String(contract.status || "").toUpperCase() !== "ACTIVE") {
    throw fail(
      `Hợp đồng gốc không còn ở trạng thái ACTIVE (hiện tại: ${contract.status}), không thể kích hoạt phụ lục`,
      409,
    );
  }

  const newValues = parseJsonSafe(appendixRow.new_values) || {};
  const empUpdates = [];
  const empParams = [];

  if (appendixRow.appendix_type === "SALARY_CHANGE") {
    const newSalary = Number(
      newValues.signed_salary ?? newValues.base_salary ?? 0,
    );
    if (Number.isFinite(newSalary) && newSalary > 0) {
      empUpdates.push("base_salary = ?");
      empParams.push(newSalary);
      await connection.query(
        "UPDATE contracts SET signed_salary = ? WHERE id = ?",
        [newSalary, contract.id],
      );
    }
  } else if (appendixRow.appendix_type === "POSITION_CHANGE") {
    const posId = Number(newValues.position_id);
    if (Number.isSafeInteger(posId) && posId > 0) {
      empUpdates.push("position_id = ?");
      empParams.push(posId);
    }
  } else if (appendixRow.appendix_type === "DEPARTMENT_CHANGE") {
    const deptId = Number(newValues.department_id);
    if (Number.isSafeInteger(deptId) && deptId > 0) {
      empUpdates.push("department_id = ?");
      empParams.push(deptId);
    }
  }

  if (empUpdates.length > 0) {
    await connection.query(
      `UPDATE employees SET ${empUpdates.join(", ")} WHERE id = ?`,
      [...empParams, appendixRow.employee_id],
    );
  }

  await connection.query(
    `UPDATE contract_appendices
        SET status = 'ACTIVE',
            activated_at = NOW(),
            updated_by = COALESCE(?, updated_by)
      WHERE id = ?`,
    [userId, appendixRow.id],
  );
};

/**
 * Quét tự động kích hoạt các phụ lục ở trạng thái SIGNED đã tới ngày hiệu lực (effective_date <= CURDATE()).
 */
export const activateDueSignedAppendices = async () => {
  const today = getTodayVietnam();
  let dueRows = [];
  try {
    const [rows] = await db.query(
      `SELECT a.id
         FROM contract_appendices a
         INNER JOIN contracts c ON c.id = a.contract_id
        WHERE a.status = 'SIGNED'
          AND a.effective_date <= ?
          AND c.status = 'ACTIVE'
        ORDER BY a.effective_date ASC, a.id ASC
        LIMIT 50`,
      [today],
    );
    dueRows = rows;
  } catch (error) {
    if (error?.code === "ER_NO_SUCH_TABLE") return 0;
    throw error;
  }

  let activatedCount = 0;
  for (const item of dueRows) {
    try {
      await withTransaction(async (connection) => {
        const [[row]] = await connection.query(
          "SELECT * FROM contract_appendices WHERE id = ? FOR UPDATE",
          [item.id],
        );
        if (
          !row ||
          row.status !== "SIGNED" ||
          formatDateOnly(row.effective_date) > today
        ) {
          return;
        }
        await applyAppendixActivationTx(connection, row, null);
        activatedCount += 1;
      });
    } catch (error) {
      console.error(
        `[contract-appendices] Auto-activate #${item.id} failed:`,
        error.message || error,
      );
    }
  }
  return activatedCount;
};

const normalizeAppendixRow = (row) => {
  if (!row) return null;
  return {
    ...row,
    effective_date: formatDateOnly(row.effective_date),
    old_values: parseJsonSafe(row.old_values),
    new_values: parseJsonSafe(row.new_values),
  };
};

const SELECT_APPENDIX_BASE = `
  SELECT a.id, a.contract_id, a.employee_id, a.appendix_code, a.appendix_type,
         a.title, DATE_FORMAT(a.effective_date, '%Y-%m-%d') AS effective_date,
         a.status, a.old_values, a.new_values, a.reason, a.note, a.reject_reason,
         a.file_id, a.created_by, a.updated_by, a.approved_by, a.approved_at,
         a.signed_by, a.signed_at, a.activated_at, a.created_at, a.updated_at,
         c.contract_code, c.status AS contract_status, c.signed_salary AS contract_signed_salary,
         e.employee_code, e.full_name AS employee_name,
         COALESCE(d.department_name, d.name) AS department_name,
         COALESCE(p.position_name, p.name, p.title) AS position_name,
         cf.file_name, cf.file_ext, cf.file_size, cf.version_no AS file_version_no,
         COALESCE(ec.full_name, uc.username) AS created_by_name,
         COALESCE(ea.full_name, ua.username) AS approved_by_name,
         COALESCE(es.full_name, us.username) AS signed_by_name
    FROM contract_appendices a
    INNER JOIN contracts c ON c.id = a.contract_id
    INNER JOIN employees e ON e.id = a.employee_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN positions p ON p.id = e.position_id
    LEFT JOIN contract_files cf ON cf.id = a.file_id
    LEFT JOIN users uc ON uc.id = a.created_by
    LEFT JOIN employees ec ON ec.id = uc.employee_id
    LEFT JOIN users ua ON ua.id = a.approved_by
    LEFT JOIN employees ea ON ea.id = ua.employee_id
    LEFT JOIN users us ON us.id = a.signed_by
    LEFT JOIN employees es ON es.id = us.employee_id
`;

export const listContractAppendices = async (user, filters = {}) => {
  await activateDueSignedAppendices();

  const scope = buildScopeClause(user);
  const conditions = [scope.clause];
  const params = [...scope.params];

  if (filters.contract_id) {
    const cid = parsePositiveInt(filters.contract_id, "Mã hợp đồng");
    conditions.push("a.contract_id = ?");
    params.push(cid);
  }
  if (filters.employee_id) {
    const eid = parsePositiveInt(filters.employee_id, "Mã nhân viên");
    conditions.push("a.employee_id = ?");
    params.push(eid);
  }
  const status = String(filters.status || "").trim().toUpperCase();
  if (status && status !== "ALL") {
    if (!APPENDIX_STATUSES.includes(status)) {
      throw fail("Trạng thái phụ lục không hợp lệ");
    }
    conditions.push("a.status = ?");
    params.push(status);
  }
  const type = String(filters.appendix_type || "").trim().toUpperCase();
  if (type && type !== "ALL") {
    if (!APPENDIX_TYPES.includes(type)) {
      throw fail("Loại phụ lục không hợp lệ");
    }
    conditions.push("a.appendix_type = ?");
    params.push(type);
  }
  const keyword = String(filters.keyword || filters.q || "").trim();
  if (keyword) {
    const like = `%${keyword}%`;
    conditions.push(
      "(a.appendix_code LIKE ? OR a.title LIKE ? OR c.contract_code LIKE ? OR e.full_name LIKE ? OR e.employee_code LIKE ?)",
    );
    params.push(like, like, like, like, like);
  }

  const [rows] = await db.query(
    `${SELECT_APPENDIX_BASE}
      WHERE ${conditions.join(" AND ")}
      ORDER BY a.created_at DESC, a.id DESC`,
    params,
  );

  const items = rows.map(normalizeAppendixRow);
  const summary = {
    total: items.length,
    draft: items.filter((r) => r.status === "DRAFT" || r.status === "REJECTED").length,
    pending: items.filter((r) =>
      ["PENDING_APPROVAL", "APPROVED", "SIGNED"].includes(r.status),
    ).length,
    active: items.filter((r) => r.status === "ACTIVE").length,
    cancelled: items.filter((r) => r.status === "CANCELLED").length,
  };
  return { items, summary };
};

export const getContractAppendixDetail = async (user, appendixId) => {
  await activateDueSignedAppendices();
  const id = parsePositiveInt(appendixId, "Mã phụ lục");
  if (!id) throw fail("Mã phụ lục không hợp lệ");

  const scope = buildScopeClause(user);
  const [rows] = await db.query(
    `${SELECT_APPENDIX_BASE}
      WHERE ${scope.clause} AND a.id = ?
      LIMIT 1`,
    [...scope.params, id],
  );
  if (!rows.length) throw fail("Không tìm thấy phụ lục hợp đồng", 404);
  return normalizeAppendixRow(rows[0]);
};

export const createContractAppendix = async (user, payload = {}) => {
  const userId = actorUserId(user);
  const contractId = parsePositiveInt(payload.contract_id, "Hợp đồng gốc");
  if (!contractId) throw fail("Vui lòng chọn hợp đồng gốc");

  const appendixType = String(payload.appendix_type || "")
    .trim()
    .toUpperCase();
  if (!APPENDIX_TYPES.includes(appendixType)) {
    throw fail("Loại biến động phụ lục không hợp lệ");
  }

  const effectiveDate = parseDate(payload.effective_date, "Ngày hiệu lực");
  const title = String(payload.title || "").trim().slice(0, 255) || null;
  const reason = String(payload.reason || "").trim().slice(0, 5000) || null;
  const note = String(payload.note || "").trim().slice(0, 5000) || null;

  const createdId = await withTransaction(async (connection) => {
    const contractInfo = await loadContractAndEmployee(connection, contractId);
    if (String(contractInfo.contract_status || "").toUpperCase() !== "ACTIVE") {
      throw fail(
        "Chỉ cho phép tạo phụ lục khi hợp đồng gốc đang ở trạng thái ACTIVE",
        400,
      );
    }

    const { oldValues, newValues } = await buildSnapshotAndValidateValues(
      connection,
      contractInfo,
      appendixType,
      payload.new_values || payload,
    );

    const appendixCode =
      String(payload.appendix_code || "").trim().slice(0, 50) ||
      generateAppendixCode(contractInfo.contract_code);

    const [insertResult] = await connection.query(
      `INSERT INTO contract_appendices
        (contract_id, employee_id, appendix_code, appendix_type, title,
         effective_date, status, old_values, new_values, reason, note,
         created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?)`,
      [
        contractId,
        contractInfo.employee_id,
        appendixCode,
        appendixType,
        title,
        effectiveDate,
        JSON.stringify(oldValues),
        JSON.stringify(newValues),
        reason,
        note,
        userId,
        userId,
      ],
    );
    return Number(insertResult.insertId);
  });

  return getContractAppendixDetail(user, createdId);
};

export const updateContractAppendix = async (user, appendixId, payload = {}) => {
  const id = parsePositiveInt(appendixId, "Mã phụ lục");
  if (!id) throw fail("Mã phụ lục không hợp lệ");
  const userId = actorUserId(user);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_appendices WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phụ lục hợp đồng", 404);
    if (!["DRAFT", "REJECTED"].includes(current.status)) {
      throw fail("Chỉ được chỉnh sửa phụ lục ở trạng thái Nháp hoặc Bị từ chối", 409);
    }

    const appendixType = payload.appendix_type
      ? String(payload.appendix_type).trim().toUpperCase()
      : current.appendix_type;
    if (!APPENDIX_TYPES.includes(appendixType)) {
      throw fail("Loại biến động phụ lục không hợp lệ");
    }

    const effectiveDate = payload.effective_date
      ? parseDate(payload.effective_date, "Ngày hiệu lực")
      : formatDateOnly(current.effective_date);

    const contractInfo = await loadContractAndEmployee(
      connection,
      current.contract_id,
    );
    if (String(contractInfo.contract_status || "").toUpperCase() !== "ACTIVE") {
      throw fail("Hợp đồng gốc không còn ở trạng thái ACTIVE", 409);
    }

    const rawNew = payload.new_values ?? parseJsonSafe(current.new_values) ?? {};
    const { oldValues, newValues } = await buildSnapshotAndValidateValues(
      connection,
      contractInfo,
      appendixType,
      rawNew,
    );

    const title =
      payload.title !== undefined
        ? String(payload.title || "").trim().slice(0, 255) || null
        : current.title;
    const reason =
      payload.reason !== undefined
        ? String(payload.reason || "").trim().slice(0, 5000) || null
        : current.reason;
    const note =
      payload.note !== undefined
        ? String(payload.note || "").trim().slice(0, 5000) || null
        : current.note;

    await connection.query(
      `UPDATE contract_appendices
          SET appendix_type = ?, title = ?, effective_date = ?,
              status = 'DRAFT', reject_reason = NULL,
              old_values = ?, new_values = ?, reason = ?, note = ?,
              updated_by = ?
        WHERE id = ?`,
      [
        appendixType,
        title,
        effectiveDate,
        JSON.stringify(oldValues),
        JSON.stringify(newValues),
        reason,
        note,
        userId,
        id,
      ],
    );
  });

  return getContractAppendixDetail(user, id);
};

export const submitContractAppendix = async (user, appendixId) => {
  const id = parsePositiveInt(appendixId, "Mã phụ lục");
  if (!id) throw fail("Mã phụ lục không hợp lệ");
  const userId = actorUserId(user);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_appendices WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phụ lục hợp đồng", 404);
    if (!["DRAFT", "REJECTED"].includes(current.status)) {
      throw fail("Chỉ được trình duyệt phụ lục ở trạng thái Nháp hoặc Bị từ chối", 409);
    }

    const [[contract]] = await connection.query(
      "SELECT status FROM contracts WHERE id = ? LIMIT 1",
      [current.contract_id],
    );
    if (!contract || String(contract.status).toUpperCase() !== "ACTIVE") {
      throw fail("Hợp đồng gốc phải ở trạng thái ACTIVE để trình duyệt phụ lục", 409);
    }

    await connection.query(
      `UPDATE contract_appendices
          SET status = 'PENDING_APPROVAL', reject_reason = NULL, updated_by = ?
        WHERE id = ?`,
      [userId, id],
    );
  });

  const detail = await getContractAppendixDetail(user, id);
  notify(db, {
    roles: ["DIRECTOR"],
    type: "CONTRACT_APPENDIX_SUBMITTED",
    title: `Phụ lục ${detail.appendix_code} chờ phê duyệt`,
    message: `Phụ lục hợp đồng ${detail.appendix_code} (${detail.employee_name} - ${detail.contract_code}) đang chờ Giám đốc phê duyệt.`,
    priority: "HIGH",
    require_action: true,
    action_label: "Xem & duyệt phụ lục",
    target_type: "CONTRACT_APPENDIX",
    target_id: id,
    dedupe_key: `APPENDIX_SUBMIT:${id}:${Date.now()}`,
    urls: { approver: "#/phu-luc-hop-dong", hr: "#/phu-luc-hop-dong", employee: "#/ho-so-ca-nhan" },
    payload: { appendix_id: id, contract_id: detail.contract_id, appendix_code: detail.appendix_code },
  }).catch((err) => console.warn("Notify submit appendix failed:", err?.message || err));
  return detail;
};

export const approveContractAppendix = async (user, appendixId, payload = {}) => {
  if (!isDirectorOrSuper(user)) {
    throw fail("Chỉ Giám đốc hoặc Quản trị hệ thống được phê duyệt phụ lục", 403);
  }
  const id = parsePositiveInt(appendixId, "Mã phụ lục");
  if (!id) throw fail("Mã phụ lục không hợp lệ");
  const userId = actorUserId(user);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_appendices WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phụ lục hợp đồng", 404);
    if (current.status !== "PENDING_APPROVAL") {
      throw fail("Phụ lục không ở trạng thái Chờ duyệt", 409);
    }

    const note =
      payload.note !== undefined && String(payload.note).trim()
        ? String(payload.note).trim().slice(0, 5000)
        : current.note;

    await connection.query(
      `UPDATE contract_appendices
          SET status = 'APPROVED', approved_by = ?, approved_at = NOW(),
              note = ?, updated_by = ?
        WHERE id = ?`,
      [userId, note, userId, id],
    );
  });

  const detail = await getContractAppendixDetail(user, id);
  notify(db, {
    hrContractManagers: true,
    userIds: detail.created_by ? [detail.created_by] : [],
    excludeUserIds: userId ? [userId] : [],
    type: "CONTRACT_APPENDIX_APPROVED",
    title: `Phụ lục ${detail.appendix_code} đã được phê duyệt`,
    message: `Phụ lục ${detail.appendix_code} (${detail.employee_name}) đã được duyệt và sẵn sàng ký.`,
    priority: "MEDIUM",
    action_label: "Mở phụ lục",
    target_type: "CONTRACT_APPENDIX",
    target_id: id,
    dedupe_key: `APPENDIX_APPROVE:${id}`,
    urls: { hr: "#/phu-luc-hop-dong", approver: "#/phu-luc-hop-dong", employee: "#/ho-so-ca-nhan" },
    payload: { appendix_id: id, contract_id: detail.contract_id },
  }).catch((err) => console.warn("Notify approve appendix failed:", err?.message || err));
  return detail;
};

export const rejectContractAppendix = async (user, appendixId, payload = {}) => {
  if (!isDirectorOrSuper(user)) {
    throw fail("Chỉ Giám đốc hoặc Quản trị hệ thống được từ chối phụ lục", 403);
  }
  const id = parsePositiveInt(appendixId, "Mã phụ lục");
  if (!id) throw fail("Mã phụ lục không hợp lệ");
  const rejectReason = String(
    payload.reject_reason || payload.reason || "",
  ).trim();
  if (!rejectReason) throw fail("Vui lòng nhập lý do từ chối");
  const userId = actorUserId(user);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_appendices WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phụ lục hợp đồng", 404);
    if (current.status !== "PENDING_APPROVAL") {
      throw fail("Chỉ có thể từ chối phụ lục đang ở trạng thái Chờ duyệt", 409);
    }

    await connection.query(
      `UPDATE contract_appendices
          SET status = 'REJECTED', reject_reason = ?, updated_by = ?
        WHERE id = ?`,
      [rejectReason.slice(0, 5000), userId, id],
    );
  });

  const detail = await getContractAppendixDetail(user, id);
  notify(db, {
    hrContractManagers: true,
    userIds: detail.created_by ? [detail.created_by] : [],
    excludeUserIds: userId ? [userId] : [],
    type: "CONTRACT_APPENDIX_REJECTED",
    title: `Phụ lục ${detail.appendix_code} bị từ chối`,
    message: `Phụ lục ${detail.appendix_code} (${detail.employee_name}) bị từ chối: ${rejectReason}`,
    priority: "HIGH",
    action_label: "Chỉnh sửa phụ lục",
    target_type: "CONTRACT_APPENDIX",
    target_id: id,
    dedupe_key: `APPENDIX_REJECT:${id}:${Date.now()}`,
    urls: { hr: "#/phu-luc-hop-dong", approver: "#/phu-luc-hop-dong", employee: "#/ho-so-ca-nhan" },
    payload: { appendix_id: id, contract_id: detail.contract_id, reject_reason: rejectReason },
  }).catch((err) => console.warn("Notify reject appendix failed:", err?.message || err));
  return detail;
};

export const signContractAppendix = async (user, appendixId) => {
  const id = parsePositiveInt(appendixId, "Mã phụ lục");
  if (!id) throw fail("Mã phụ lục không hợp lệ");
  const userId = actorUserId(user);
  const today = getTodayVietnam();

  let autoActivated = false;
  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_appendices WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phụ lục hợp đồng", 404);
    if (current.status !== "APPROVED") {
      throw fail("Chỉ có thể ký phụ lục đã được phê duyệt (APPROVED)", 409);
    }

    await connection.query(
      `UPDATE contract_appendices
          SET status = 'SIGNED', signed_by = ?, signed_at = NOW(), updated_by = ?
        WHERE id = ?`,
      [userId, userId, id],
    );

    const effDate = formatDateOnly(current.effective_date);
    if (effDate && effDate <= today) {
      await applyAppendixActivationTx(connection, current, userId);
      autoActivated = true;
    }
  });

  const detail = await getContractAppendixDetail(user, id);
  if (autoActivated) {
    notify(db, {
      hrContractManagers: true,
      employeeIds: [detail.employee_id],
      type: "CONTRACT_APPENDIX_ACTIVE",
      title: `Phụ lục ${detail.appendix_code} đã có hiệu lực`,
      message: `Phụ lục ${detail.appendix_code} (${detail.employee_name} - ${detail.contract_code}) đã được ký và tự động áp dụng hiệu lực.`,
      priority: "MEDIUM",
      action_label: "Xem chi tiết",
      target_type: "CONTRACT_APPENDIX",
      target_id: id,
      dedupe_key: `APPENDIX_ACTIVE:${id}`,
      urls: { hr: "#/phu-luc-hop-dong", approver: "#/phu-luc-hop-dong", employee: "#/ho-so-ca-nhan" },
      payload: { appendix_id: id, contract_id: detail.contract_id, employee_id: detail.employee_id },
    }).catch((err) => console.warn("Notify sign/activate appendix failed:", err?.message || err));
  }
  return { ...detail, auto_activated: autoActivated };
};

export const activateContractAppendix = async (user, appendixId) => {
  const id = parsePositiveInt(appendixId, "Mã phụ lục");
  if (!id) throw fail("Mã phụ lục không hợp lệ");
  const userId = actorUserId(user);
  const today = getTodayVietnam();

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_appendices WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phụ lục hợp đồng", 404);
    if (current.status !== "SIGNED") {
      throw fail("Chỉ có thể kích hoạt phụ lục ở trạng thái Đã ký (SIGNED)", 409);
    }
    const effDate = formatDateOnly(current.effective_date);
    if (effDate && effDate > today) {
      throw fail(
        `Phụ lục chỉ có thể kích hoạt từ ngày hiệu lực ${effDate} trở đi`,
        409,
      );
    }
    await applyAppendixActivationTx(connection, current, userId);
  });

  const detail = await getContractAppendixDetail(user, id);
  notify(db, {
    hrContractManagers: true,
    employeeIds: [detail.employee_id],
    type: "CONTRACT_APPENDIX_ACTIVE",
    title: `Phụ lục ${detail.appendix_code} đã có hiệu lực`,
    message: `Phụ lục ${detail.appendix_code} (${detail.employee_name} - ${detail.contract_code}) đã được kích hoạt hiệu lực.`,
    priority: "MEDIUM",
    action_label: "Xem chi tiết",
    target_type: "CONTRACT_APPENDIX",
    target_id: id,
    dedupe_key: `APPENDIX_ACTIVE:${id}`,
    urls: { hr: "#/phu-luc-hop-dong", approver: "#/phu-luc-hop-dong", employee: "#/ho-so-ca-nhan" },
    payload: { appendix_id: id, contract_id: detail.contract_id, employee_id: detail.employee_id },
  }).catch((err) => console.warn("Notify activate appendix failed:", err?.message || err));
  return detail;
};

export const cancelContractAppendix = async (user, appendixId, payload = {}) => {
  const id = parsePositiveInt(appendixId, "Mã phụ lục");
  if (!id) throw fail("Mã phụ lục không hợp lệ");
  const userId = actorUserId(user);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_appendices WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phụ lục hợp đồng", 404);
    if (current.status === "ACTIVE" || current.status === "CANCELLED") {
      throw fail("Không thể hủy phụ lục đã có hiệu lực hoặc đã hủy", 409);
    }

    const cancelNote = String(payload.reason || payload.note || "").trim();
    await connection.query(
      `UPDATE contract_appendices
          SET status = 'CANCELLED',
              note = COALESCE(?, note),
              updated_by = ?
        WHERE id = ?`,
      [cancelNote ? cancelNote.slice(0, 5000) : null, userId, id],
    );
  });

  return getContractAppendixDetail(user, id);
};

export const uploadAppendixFile = async (user, appendixId, uploadedFile) => {
  const id = parsePositiveInt(appendixId, "Mã phụ lục");
  if (!id) throw fail("Mã phụ lục không hợp lệ");
  if (!uploadedFile) throw fail("Vui lòng chọn file phụ lục (.pdf hoặc .docx)");

  const userId = actorUserId(user);
  const employeeId = Number(user?.employee_id) > 0 ? Number(user.employee_id) : null;
  const extension = /\.pdf$/i.test(path.extname(uploadedFile.originalname || ""))
    ? "pdf"
    : "docx";
  const relativePath = toStoredRelativePath(uploadedFile.path);
  const checksum = sha256File(uploadedFile.path);
  const groupCode = `APPENDIX_${id}`;

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT id, contract_id, status FROM contract_appendices WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phụ lục hợp đồng", 404);
    if (current.status === "CANCELLED") {
      throw fail("Không thể đính kèm file cho phụ lục đã hủy", 409);
    }

    const [existing] = await connection.query(
      `SELECT id, version_no
         FROM contract_files
        WHERE contract_id = ? AND file_group_code = ?
        ORDER BY version_no DESC, id DESC
        LIMIT 1`,
      [current.contract_id, groupCode],
    );
    const prev = existing[0] || null;
    const nextVersion = Number(prev?.version_no || 0) + 1;

    await connection.query(
      `UPDATE contract_files
          SET is_current = 0
        WHERE contract_id = ? AND file_group_code = ? AND is_current = 1`,
      [current.contract_id, groupCode],
    );

    const [insertRes] = await connection.query(
      `INSERT INTO contract_files
        (contract_id, version_no, file_name, stored_name, file_path, file_ext,
         mime_type, file_size, uploaded_by, file_category, file_group_code,
         is_current, replaced_file_id, checksum_sha256, uploaded_by_user_id,
         storage_provider, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPENDIX', ?, 1, ?, ?, ?, 'LOCAL', ?, NOW())`,
      [
        current.contract_id,
        nextVersion,
        uploadedFile.originalname,
        path.basename(uploadedFile.path),
        relativePath,
        extension,
        uploadedFile.mimetype ||
          (extension === "pdf"
            ? "application/pdf"
            : "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        uploadedFile.size,
        employeeId,
        groupCode,
        prev ? Number(prev.id) : null,
        checksum,
        userId,
        `File phụ lục hợp đồng #${id}`,
      ],
    );

    await connection.query(
      "UPDATE contract_appendices SET file_id = ?, updated_by = ? WHERE id = ?",
      [Number(insertRes.insertId), userId, id],
    );
  });

  return getContractAppendixDetail(user, id);
};

export const getAppendixFileDownload = async (user, appendixId) => {
  const detail = await getContractAppendixDetail(user, appendixId);
  if (!detail.file_id) throw fail("Phụ lục chưa có file đính kèm", 404);

  const [[fileRow]] = await db.query(
    `SELECT id, file_name, file_path, mime_type
       FROM contract_files
      WHERE id = ?
      LIMIT 1`,
    [detail.file_id],
  );
  if (!fileRow) throw fail("Không tìm thấy thông tin file phụ lục", 404);

  const fullPath = resolveExistingPathWithinRoots(
    CONTRACT_FILE_ROOT,
    fileRow.file_path,
  );
  if (!fullPath || !fs.existsSync(fullPath)) {
    throw fail("File phụ lục không tồn tại trên máy chủ", 404);
  }
  return {
    fullPath,
    fileName: fileRow.file_name,
    mimeType: fileRow.mime_type || "application/octet-stream",
  };
};
