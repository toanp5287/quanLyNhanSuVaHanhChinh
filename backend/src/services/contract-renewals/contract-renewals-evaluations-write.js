import {
  EVALUATION_STAGE_CODE,
  HR_EVALUATION_ACTION_CODE,
  MANAGER_EVALUATION_ACTION_CODE,
  fail,
  isSchemaMissingError,
  normalizeText,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  buildEvaluationPayload,
  buildEvaluationScope,
  canUseEvaluationRole,
  formatManagerReason,
  normalizeEvaluationInput,
  parseEvaluationJson,
} from "./contract-renewals-evaluations-common.js";

const CASE_FIELDS = `
  cr.id AS case_id,
  cr.case_code,
  cr.status AS case_status,
  cr.current_stage,
  cr.old_contract_id,
  cr.manager_recommendation,
  cr.manager_evaluated_at,
  e.id AS employee_id,
  e.employee_code,
  e.full_name AS employee_name,
  c.contract_code,
  DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date
`;

const loadCaseForUpdate = async (connection, caseId, role, user) => {
  const scope = buildEvaluationScope(user, role);
  const [rows] = await connection.query(
    `SELECT ${CASE_FIELDS}
     FROM contract_renewals cr
     INNER JOIN employees e ON e.id = cr.employee_id
     INNER JOIN contracts c ON c.id = cr.old_contract_id
     WHERE cr.id = ?
       AND cr.is_open = 1
       AND cr.new_contract_id IS NULL
       AND cr.employee_intent = 'Đồng ý'
       AND cr.employee_responded_at IS NOT NULL
       AND ${scope.clause}
     FOR UPDATE`,
    [caseId, ...scope.params],
  );
  if (!rows.length) {
    throw fail("Không tìm thấy hồ sơ đánh giá trong phạm vi của bạn.", 404);
  }
  return rows[0];
};

const assertNoCompletedEvaluation = async (connection, caseId, role, row) => {
  const actionCode =
    role === "HR" ? HR_EVALUATION_ACTION_CODE : MANAGER_EVALUATION_ACTION_CODE;
  const [logs] = await connection.query(
    `SELECT action_code, payload_after
     FROM contract_renewal_logs
     WHERE renewal_case_id = ? AND action_code = ?`,
    [caseId, actionCode],
  );
  const hasCompleted = logs.some(
    (log) =>
      parseEvaluationJson(log.payload_after).result !== "Yêu cầu bổ sung",
  );
  if (hasCompleted) {
    throw fail("Hồ sơ này đã có đánh giá hoàn tất của vai trò tương ứng.", 409);
  }
  if (
    role === "MANAGER" &&
    row.manager_evaluated_at &&
    normalizeText(row.manager_recommendation) !== "Yêu cầu bổ sung"
  ) {
    throw fail("Quản lý trực tiếp đã ghi nhận đánh giá cho hồ sơ này.", 409);
  }
};

const insertEvaluationLog = async (connection, context) => {
  const payloadBefore = JSON.stringify({
    case_id: context.caseId,
    case_code: context.row.case_code,
    status: context.row.case_status,
    current_stage: context.row.current_stage,
    manager_recommendation: context.row.manager_recommendation || null,
  });
  await connection.query(
    `INSERT INTO contract_renewal_logs
       (renewal_case_id, stage_code, action_code, from_status, to_status,
        actor_type, actor_user_id, actor_employee_id, actor_role_id,
        comment, payload_before, payload_after, related_contract_id, created_at)
     VALUES (?, ?, ?, ?, ?, 'USER', ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [
      context.caseId,
      context.stageCode,
      context.actionCode,
      context.row.case_status,
      context.row.case_status,
      context.actorUserId,
      context.actorEmployeeId,
      context.actorRoleId,
      context.comment,
      payloadBefore,
      JSON.stringify(context.payloadAfter),
      context.row.old_contract_id || null,
    ],
  );
};

const submitEvaluation = async (user, payload, role) => {
  if (!canUseEvaluationRole(user, role)) {
    throw fail("Bạn không có quyền thực hiện đánh giá tái ký.", 403);
  }
  const input = normalizeEvaluationInput(payload, role);
  const actorUserId = Number(user?.user_id ?? user?.employee_id);
  const actorEmployeeId = Number(user?.employee_id) || null;
  if (!actorUserId) throw fail("Không xác định được tài khoản người đánh giá.", 403);

  return runInTransaction(async (connection) => {
    const row = await loadCaseForUpdate(connection, input.caseId, role, user);
    await assertNoCompletedEvaluation(connection, input.caseId, role, row);

    if (role === "MANAGER") {
      await connection.query(
        `UPDATE contract_renewals
         SET manager_recommendation = ?, manager_reason = ?,
             manager_evaluated_at = NOW(), updated_by_user_id = ?
         WHERE id = ?`,
        [
          input.result,
          formatManagerReason(input),
          actorUserId,
          input.caseId,
        ],
      );
    }

    try {
      await insertEvaluationLog(connection, {
        caseId: input.caseId,
        row,
        stageCode: EVALUATION_STAGE_CODE,
        actionCode:
          role === "HR"
            ? HR_EVALUATION_ACTION_CODE
            : MANAGER_EVALUATION_ACTION_CODE,
        actorUserId,
        actorEmployeeId,
        actorRoleId: normalizeText(user?.role_id).slice(0, 30) || null,
        comment: `Đánh giá ${role === "HR" ? "HR" : "quản lý"}: ${input.result}. ${input.note}`.slice(0, 20000),
        payloadAfter: buildEvaluationPayload(role, input),
      });
    } catch (error) {
      if (isSchemaMissingError(error)) {
        throw fail(
          "Chưa có schema lưu lịch sử đánh giá tái ký. Cần triển khai migration đã review trước.",
          503,
        );
      }
      throw error;
    }

    return {
      case_id: input.caseId,
      case_code: row.case_code,
      role,
      result: input.result,
      note: input.note,
      items: input.items,
      status_changed: false,
    };
  });
};

export const submitHrRenewalEvaluation = (user, payload) =>
  submitEvaluation(user, payload, "HR");

export const submitManagerRenewalEvaluation = (user, payload) =>
  submitEvaluation(user, payload, "MANAGER");
