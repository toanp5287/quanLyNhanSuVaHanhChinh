import {
  EVALUATION_STAGE_CODE,
  buildScopeClause,
  fail,
  normalizeText,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  PROPOSAL_STAGE_CODE,
  PROPOSAL_UPDATE_FIELDS,
  schemaFailure,
  serializeProposalValue,
} from "./contract-renewals-proposals-common.js";
import { wrapProposalSchemaError } from "./contract-renewals-proposals-resolver.js";

const CASE_FIELDS = `
  cr.id AS case_id,
  cr.case_code,
  cr.status AS case_status,
  cr.current_stage,
  cr.proposal_status,
  cr.employee_id,
  cr.old_contract_id,
  COALESCE(cr.manager_employee_id_snapshot, e.manager_id) AS direct_manager_employee_id,
  e.employee_code,
  e.full_name AS employee_name,
  cr.proposed_signed_salary,
  cr.proposed_insurance_salary,
  cr.proposed_allowances_json,
  cr.proposed_changes_json,
  cr.created_by_user_id,
  cr.detected_by_user_id,
  cr.current_assignee_user_id,
  DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
  c.contract_code,
  c.signed_salary,
  c.insurance_salary
`;

export const loadCaseForProposal = async (
  connection,
  caseId,
  user,
  options = {},
) => {
  let scopeClause;
  let scopeParams;
  const actorRole = String(user?.role_id || user?.role || "").trim().toUpperCase();
  if (options.directManagerOnly) {
    const managerEmployeeId = Number(user?.employee_id || 0);
    if (!managerEmployeeId) {
      throw fail("Tài khoản chưa liên kết hồ sơ nhân sự để xác định quản lý trực tiếp.", 403);
    }
    scopeClause =
      "COALESCE(cr.manager_employee_id_snapshot, e.manager_id) = ? AND cr.employee_id <> ?";
    scopeParams = [managerEmployeeId, managerEmployeeId];
  } else if (["DIRECTOR", "SUPER_ADMIN"].includes(actorRole)) {
    scopeClause = "1 = 1";
    scopeParams = [];
  } else {
    const scope = buildScopeClause(user);
    scopeClause = scope.clause;
    scopeParams = scope.params;
  }
  const [rows] = await connection.query(
    `SELECT ${CASE_FIELDS}
       FROM contract_renewals cr
       INNER JOIN employees e ON e.id = cr.employee_id
       INNER JOIN contracts c ON c.id = cr.old_contract_id
      WHERE cr.id = ?
        AND cr.is_open = 1
        AND COALESCE(cr.completion_status, '') <> 'COMPLETED'
        AND cr.employee_intent = 'Đồng ý'
        AND cr.employee_responded_at IS NOT NULL
        AND (
          cr.current_stage IN (?, ?, ?, ?, ?)
          OR cr.proposal_status IN ('DRAFT', 'SUBMITTED', 'CB_REVIEW', 'APPROVAL', 'RETURNED_FOR_SUPPLEMENT')
        )
        AND ${scopeClause}
      FOR UPDATE`,
    [
      caseId,
      EVALUATION_STAGE_CODE,
      PROPOSAL_STAGE_CODE,
      "STEP_7_CB_REVIEW",
      "STEP_8_APPROVAL",
      "STEP_9_DRAFTING",
      ...scopeParams,
    ],
  );
  if (!rows.length) {
    throw fail(
      options.directManagerOnly
        ? "Chỉ quản lý trực tiếp của nhân viên mới có quyền duyệt đơn tái ký này."
        : "Không tìm thấy hồ sơ đề xuất trong phạm vi của bạn.",
      options.directManagerOnly ? 403 : 404,
    );
  }
  return rows[0];
};

export const actorIdOf = (user) =>
  Number(user?.user_id ?? user?.employee_id ?? 0) || 0;

export const assertHrHandler = (row, actorId) => {
  const candidates = [
    row.current_assignee_user_id,
    row.created_by_user_id,
    row.detected_by_user_id,
  ]
    .map((value) => Number(value))
    .filter(Boolean);
  if (candidates.length && !candidates.includes(actorId)) {
    throw fail("Bạn không phải người phụ trách hồ sơ tái ký này.", 403);
  }
};

export const assertEditable = (status) => {
  if (
    status !== null &&
    status !== "DRAFT" &&
    status !== "RETURNED_FOR_SUPPLEMENT"
  ) {
    throw fail(
      "Đề xuất đã được gửi; chỉ có thể chỉnh sửa khi được trả bổ sung.",
      409,
    );
  }
};

export const assertExpectedUpdate = (row, expected) => {
  if (!expected) return;
  if (normalizeText(expected) !== normalizeText(row.updated_at)) {
    throw fail("Hồ sơ đã thay đổi từ lần đọc trước. Vui lòng tải lại.", 409);
  }
};

export const requireIdempotencyKey = (body) => {
  const key = normalizeText(body.idempotency_key).slice(0, 150);
  if (!key) throw fail("Thiếu khóa idempotency cho thao tác ghi.", 400);
  return key;
};

export const findIdempotentLog = async (
  connection,
  caseId,
  actionCode,
  key,
) => {
  const [rows] = await connection.query(
    `SELECT payload_after
       FROM contract_renewal_logs
      WHERE renewal_case_id = ?
        AND action_code = ?
        AND JSON_UNQUOTE(JSON_EXTRACT(payload_after, '$.idempotency_key')) = ?
      ORDER BY id DESC
      LIMIT 1`,
    [caseId, actionCode, key],
  );
  if (!rows.length || !rows[0].payload_after) return null;
  try {
    return JSON.parse(rows[0].payload_after).response || null;
  } catch {
    return null;
  }
};

export const buildUpdateClause = (input) => {
  const assignments = [];
  const values = [];
  PROPOSAL_UPDATE_FIELDS.forEach(([key, column]) => {
    if (!Object.prototype.hasOwnProperty.call(input, key)) return;
    assignments.push(`${column} = ?`);
    values.push(serializeProposalValue(key, input[key]));
  });
  assignments.push("proposal_status = ?", "updated_by_user_id = ?");
  return { sql: assignments.join(", "), values };
};

export const insertProposalLog = async (connection, context) => {
  await connection.query(
    `INSERT INTO contract_renewal_logs
       (renewal_case_id, stage_code, action_code, from_status, to_status,
        actor_type, actor_user_id, actor_employee_id, actor_role_id,
        comment, payload_before, payload_after, recipient_user_id,
        recipient_employee_id, related_contract_id, created_at)
     VALUES (?, ?, ?, ?, ?, 'USER', ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [
      context.caseId,
      PROPOSAL_STAGE_CODE,
      context.actionCode,
      context.row.case_status,
      context.row.case_status,
      context.actorUserId,
      context.actorEmployeeId,
      context.actorRoleId,
      context.comment,
      JSON.stringify({
        case_id: context.caseId,
        proposal_status: context.row.proposal_status || null,
        updated_at: context.row.updated_at || null,
      }),
      JSON.stringify(context.payloadAfter),
      context.recipientUserId || null,
      context.recipientEmployeeId || null,
      null,
    ],
  );
};

export const buildActorContext = (user, caseId) => ({
  caseId,
  actorUserId: actorIdOf(user),
  actorEmployeeId: Number(user?.employee_id) || null,
  actorRoleId: normalizeText(user?.role_id).slice(0, 30) || null,
  actorName: normalizeText(user?.full_name || user?.username || "").slice(0, 150) || null,
});

export const runProposalWrite = async (operation, context) => {
  try {
    return await runInTransaction(operation);
  } catch (error) {
    if (error.status) throw error;
    if (
      error.code === "ER_BAD_FIELD_ERROR" ||
      /unknown column/i.test(error.message)
    ) {
      throw schemaFailure(error, context);
    }
    wrapProposalSchemaError(error, context);
  }
};
