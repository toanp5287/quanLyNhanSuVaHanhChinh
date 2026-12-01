import crypto from "node:crypto";
import { db } from "../../config/database.js";
import {
  buildScopeClause,
  fail,
  isHrRenewalRole,
  isSchemaMissingError,
  normalizeText,
  runInTransaction,
} from "./contract-renewals-common.js";

export const PROFILE_REVIEW_STAGE_CODE = "STEP_2_PROFILE_REVIEW";
export const PROFILE_REVIEW_ACTION_CODE = "STEP_2_PROFILE_REVIEWED";

export const REQUIRED_PROFILE_FIELDS = [
  ["employee_id", "Mã nhân viên"],
  ["employee_code", "Mã nhân viên (mã NV)"],
  ["full_name", "Họ tên nhân viên"],
  ["contract_id", "Mã hợp đồng hiện tại"],
  ["contract_code", "Mã hợp đồng hiện tại (số HĐ)"],
  ["contract_type", "Loại hợp đồng hiện tại"],
  ["contract_start_date", "Ngày bắt đầu hợp đồng hiện tại"],
  ["contract_end_date", "Ngày kết thúc hợp đồng hiện tại"],
];

const parseJson = (value) => {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const snapshotHash = (row) =>
  crypto
    .createHash("sha256")
    .update(
      REQUIRED_PROFILE_FIELDS.map(([field]) => normalizeText(row[field])).join("|"),
    )
    .digest("hex");

const subjectSql = (scopeClause) => `
  SELECT cr.id AS case_id, c.id AS contract_id, c.contract_code,
         c.contract_type, DATE_FORMAT(c.start_date, '%Y-%m-%d') AS contract_start_date,
         DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date,
         e.id AS employee_id, e.employee_code, e.full_name
    FROM contract_renewals cr
    INNER JOIN contracts c ON c.id = cr.old_contract_id
    INNER JOIN employees e ON e.id = cr.employee_id
   WHERE cr.id = ? AND ${scopeClause}
   LIMIT 1
`;

const loadSubject = async (executor, caseId, scope = null) => {
  const clause = scope ? scope.clause : "1 = 1";
  const params = scope ? [caseId, ...scope.params] : [caseId];
  try {
    const [rows] = await executor.query(subjectSql(clause), params);
    return rows[0] || null;
  } catch (error) {
    if (isSchemaMissingError(error)) {
      throw fail("Chưa có schema dữ liệu cần thiết để kiểm tra hồ sơ.", 503);
    }
    throw error;
  }
};

const missingFieldsOf = (row) =>
  REQUIRED_PROFILE_FIELDS.filter(([field]) => !normalizeText(row?.[field])).map(
    ([, label]) => label,
  );

const readLatestReview = async (connection, caseId) => {
  const [rows] = await connection.query(
    `SELECT id, payload_after, created_at
       FROM contract_renewal_logs
      WHERE renewal_case_id = ? AND action_code = ?
      ORDER BY id DESC
      LIMIT 1`,
    [caseId, PROFILE_REVIEW_ACTION_CODE],
  );
  return rows[0] || null;
};

export const getProfileReviewState = async (caseId) => {
  if (!caseId) return { reviewed: false, review: null };
  try {
    const row = await readLatestReview(db, caseId);
    return { reviewed: Boolean(row), review: row ? parseJson(row.payload_after) : null };
  } catch {
    return { reviewed: false, review: null };
  }
};

export const assertProfileReviewedForIntent = async (connection, caseId) => {
  const subject = await loadSubject(connection, caseId);
  if (!subject) throw fail("Không tìm thấy hồ sơ tái ký để kiểm tra.", 404);
  const missing = missingFieldsOf(subject);
  if (missing.length) {
    throw fail(`Thiếu thông tin bắt buộc để xác định nhân viên/hợp đồng: ${missing.join(", ")}.`, 422, {
      missing_fields: missing,
    });
  }
  const review = await readLatestReview(connection, caseId);
  const payload = review ? parseJson(review.payload_after) : null;
  if (!review || payload?.snapshot_hash !== snapshotHash(subject)) {
    throw fail(
      "HR phải kiểm tra hồ sơ trước khi gửi yêu cầu nhân viên xác nhận ý định tái ký.",
      409,
      { required_action: PROFILE_REVIEW_ACTION_CODE },
    );
  }
  return { case_id: Number(caseId), reviewed_at: review.created_at };
};

export const recordProfileReview = async (user, body = {}) => {
  if (!isHrRenewalRole(user)) {
    throw fail("Chỉ HR được kiểm tra hồ sơ trước khi gửi thông báo.", 403);
  }
  const caseId = Number(body.case_id ?? body.caseId);
  if (!Number.isInteger(caseId) || caseId <= 0) {
    throw fail("Mã hồ sơ không hợp lệ.", 400);
  }
  const key = normalizeText(body.idempotency_key).slice(0, 150);
  if (!key) throw fail("Thiếu khóa idempotency cho thao tác kiểm tra hồ sơ.", 400);
  const scope = buildScopeClause(user);
  const actorUserId = Number(user?.user_id ?? user?.id) || null;

  return runInTransaction(async (connection) => {
    const subject = await loadSubject(connection, caseId, scope);
    if (!subject) throw fail("Không tìm thấy hồ sơ trong phạm vi quản lý.", 404);
    const missing = missingFieldsOf(subject);
    if (missing.length) {
      throw fail(`Không thể xác nhận đã kiểm tra; thiếu: ${missing.join(", ")}.`, 422, {
        missing_fields: missing,
      });
    }
    const [existing] = await connection.query(
      `SELECT id, payload_after, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
         FROM contract_renewal_logs
        WHERE renewal_case_id = ? AND action_code = ? AND request_content = ?
        ORDER BY id DESC
        LIMIT 1`,
      [caseId, PROFILE_REVIEW_ACTION_CODE, key],
    );
    if (existing.length) {
      return {
        case_id: caseId,
        reviewed_at: existing[0].created_at,
        idempotent: true,
      };
    }
    const payloadAfter = {
      action_code: PROFILE_REVIEW_ACTION_CODE,
      snapshot_hash: snapshotHash(subject),
      checked_fields: REQUIRED_PROFILE_FIELDS.map(([, label]) => label),
      idempotency_key: key,
    };
    const [result] = await connection.query(
      `INSERT INTO contract_renewal_logs
         (renewal_case_id, stage_code, action_code, from_status, to_status,
          actor_type, actor_user_id, actor_employee_id, actor_role_id,
          comment, payload_after, related_contract_id, request_content, created_at)
       VALUES (?, ?, ?, NULL, NULL, 'USER', ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        caseId,
        PROFILE_REVIEW_STAGE_CODE,
        PROFILE_REVIEW_ACTION_CODE,
        actorUserId,
        user?.employee_id ? Number(user.employee_id) : null,
        normalizeText(user?.role_id).slice(0, 30) || null,
        "HR đã kiểm tra thông tin nhân viên và hợp đồng hiện tại trước khi gửi yêu cầu tái ký.",
        JSON.stringify(payloadAfter),
        Number(subject.contract_id),
        key,
      ],
    );
    return {
      case_id: caseId,
      log_id: Number(result.insertId),
      reviewed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
      idempotent: false,
    };
  });
};
