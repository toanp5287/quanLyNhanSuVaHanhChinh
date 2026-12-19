import { db } from "../../config/database.js";
import { hasAnyPermission } from "../../utils/helper.js";
import {
  CONDITION_CONFIRM_STAGE_CODE,
  CONDITION_DISPUTED_STAGE_CODE,
  buildScopeClause,
  fail,
  isContinueEvaluationResult,
  isStopEvaluationResult,
  normalizeText,
} from "./contract-renewals-common.js";
import { assertStageActor } from "./contract-renewals-proposals-access.js";
import {
  DRAFT_PERMISSIONS,
  DRAFTER_PERMISSIONS,
  fileGroupCode,
} from "./contract-renewals-draft-common.js";
import { schemaFailure } from "./contract-renewals-proposals-common.js";

const CASE_FIELDS = `
  cr.id AS case_id,
  cr.case_code,
  cr.status AS case_status,
  cr.current_stage,
  cr.proposal_status,
  cr.approval_status,
  cr.approved_at,
  cr.employee_id,
  cr.employee_intent,
  cr.manager_recommendation,
  cr.draft_status,
  cr.employee_review_status,
  cr.sign_status,
  cr.signed_at,
  cr.completion_status,
  cr.new_contract_id,
  cr.current_assignee_user_id,
  DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
  e.employee_code,
  e.full_name AS employee_name,
  c.id AS old_contract_id,
  c.contract_code
`;

export const loadCaseForDraft = async (connection, caseId, user, lock = true) => {
  const scope = buildScopeClause(user);
  const [rows] = await connection.query(
    `SELECT ${CASE_FIELDS}
       FROM contract_renewals cr
       INNER JOIN employees e ON e.id = cr.employee_id
       INNER JOIN contracts c ON c.id = cr.old_contract_id
      WHERE cr.id = ?
        AND cr.is_open = 1
        AND ${scope.clause}
      ${lock ? "FOR UPDATE" : ""}`,
    [caseId, ...scope.params],
  );
  if (!rows.length) {
    throw fail("Không tìm thấy hồ sơ tái ký trong phạm vi của bạn.", 404);
  }
  return rows[0];
};

export const assertApprovedProposal = (row) => {
  const caseStatus = normalizeText(row.case_status || row.status).toUpperCase();
  const approval = normalizeText(row.approval_status).toUpperCase();
  const stage = normalizeText(row.current_stage).toUpperCase();
  if (approval === "REJECTED" || caseStatus === "REJECTED") {
    throw fail("Hồ sơ tái ký đã bị Giám đốc từ chối.", 409);
  }
  if (
    caseStatus === "NOT_RENEWED" ||
    normalizeText(row.employee_intent) === "Không đồng ý" ||
    isStopEvaluationResult(row.manager_recommendation)
  ) {
    throw fail("Hồ sơ đã đóng hoặc không tiếp tục tái ký.", 409);
  }
  if (stage === CONDITION_CONFIRM_STAGE_CODE) {
    throw fail(
      "Đang chờ nhân viên xác nhận điều kiện / mục tiêu KPI tái ký trước khi soạn hợp đồng mới.",
      409,
    );
  }
  if (stage === CONDITION_DISPUTED_STAGE_CODE) {
    throw fail(
      "Nhân viên đang đề nghị trao đổi thêm về điều kiện tái ký, chưa thể phát hành hợp đồng mới.",
      409,
    );
  }
  const hasContinueEval = isContinueEvaluationResult(row.manager_recommendation);
  const alreadyInDraftOrLater = [
    "STEP_9_DRAFTING",
    "STEP_10_EMPLOYEE_SIGN",
    "STEP_10_EMPLOYEE_REVIEW",
    "STEP_11_HR_REVIEW_SIGNED",
    "STEP_11_SIGNING",
    "STEP_12_DIRECTOR_SIGN",
  ].includes(stage);
  if (!hasContinueEval && !alreadyInDraftOrLater && !normalizeText(row.draft_status)) {
    throw fail(
      "Cần hoàn tất đánh giá Tiếp tục tái ký từ quản lý trực tiếp trước khi soạn hợp đồng mới.",
      409,
    );
  }
};

export const actorIdOf = (user) =>
  Number(user?.user_id ?? user?.employee_id ?? 0) || 0;

export const loadAssignment = async (connection, caseId, stageCode, userId = null) => {
  const params = [caseId, stageCode];
  let actorClause = "";
  if (userId) {
    actorClause = " AND assignee_user_id = ?";
    params.push(userId);
  }
  const [rows] = await connection.query(
    `SELECT id, stage_code, assignee_user_id, assignee_employee_id,
            assigned_by_user_id, assignment_status, is_current, accepted_at, note
       FROM contract_renewal_assignments
      WHERE renewal_case_id = ? AND stage_code = ?${actorClause}
      ORDER BY is_current DESC, id DESC
      LIMIT 1`,
    params,
  );
  return rows[0] || null;
};

export const assertDraftStageActor = async (connection, user, caseId) => {
  const assignment = await assertStageActor(
    connection,
    user,
    caseId,
    "STEP_9_DRAFTING",
    DRAFT_PERMISSIONS,
  );
  if (assignment?.assignment_status === "DECLINED") {
    throw fail("Người này đã từ chối nhận việc soạn thảo.", 403);
  }
  return assignment;
};

export const assertAssignmentActor = async (
  connection,
  user,
  caseId,
  stageCode,
  permissionCodes = [],
) => {
  const actorId = actorIdOf(user);
  if (!actorId) throw fail("Không xác định được người xử lý.", 403);
  if (
    permissionCodes.length &&
    !hasAnyPermission(user?.permissions, permissionCodes)
  ) {
    throw fail("Bạn không có quyền thực hiện bước này.", 403);
  }
  const assignment = await loadAssignment(connection, caseId, stageCode, actorId);
  if (!assignment || Number(assignment.assignee_user_id) !== actorId) {
    throw fail("Bạn không được phân công xử lý bước này.", 403);
  }
  if (assignment.assignment_status === "DECLINED") {
    throw fail("Phân công này đã bị từ chối.", 403);
  }
  return assignment;
};

export const upsertAssignment = async (connection, context) => {
  if (context.current) {
    await connection.query(
      `UPDATE contract_renewal_assignments
          SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
        WHERE renewal_case_id = ? AND is_current = 1`,
      [context.caseId],
    );
  }
  const [result] = await connection.query(
    `INSERT INTO contract_renewal_assignments
       (renewal_case_id, stage_code, assignee_user_id, assignee_employee_id,
        assigned_by_user_id, assignment_status, is_current, assigned_at, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), ?)`,
    [
      context.caseId,
      context.stageCode,
      Number(context.assigneeUserId),
      context.assigneeEmployeeId ? Number(context.assigneeEmployeeId) : null,
      context.assignedByUserId ? Number(context.assignedByUserId) : null,
      context.assignmentStatus || "ASSIGNED",
      context.current === false ? 0 : 1,
      normalizeText(context.note).slice(0, 1000) || null,
    ],
  );
  return Number(result.insertId);
};

export const resolveEmployeeUser = async (connection, employeeId) => {
  const [rows] = await connection.query(
    `SELECT u.id AS user_id, u.username, e.id AS employee_id, e.full_name
       FROM users u
       INNER JOIN employees e ON e.id = u.employee_id
      WHERE e.id = ? AND u.is_active = 1
      ORDER BY u.id ASC
      LIMIT 1`,
    [Number(employeeId)],
  );
  return rows[0] || null;
};

export const assertActiveTarget = async (connection, userId) => {
  const [rows] = await connection.query(
    `SELECT u.id AS user_id, u.username, u.role_id, u.employee_id, e.full_name
       FROM users u
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE u.id = ? AND u.is_active = 1
      LIMIT 1`,
    [Number(userId)],
  );
  if (!rows.length) throw fail("Không tìm thấy người được phân công.", 404);
  return rows[0];
};

export const assertTargetPermission = async (connection, roleId, permissions) => {
  if (!roleId || !permissions.length) return;
  const placeholders = permissions.map(() => "?").join(", ");
  const [rows] = await connection.query(
    `SELECT p.permission_code
       FROM role_permissions rp
       INNER JOIN permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = ? AND p.permission_code IN (${placeholders})`,
    [roleId, ...permissions],
  );
  if (!rows.length) {
    throw fail("Người được phân công không có quyền cần thiết.", 403);
  }
};

export const insertDraftLog = async (connection, context) => {
  await connection.query(
    `INSERT INTO contract_renewal_logs
       (renewal_case_id, stage_code, action_code, from_status, to_status,
        actor_type, actor_user_id, actor_employee_id, actor_role_id,
        comment, payload_before, payload_after, recipient_user_id,
        recipient_employee_id, related_file_id, related_contract_id, created_at)
     VALUES (?, ?, ?, ?, ?, 'USER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [
      context.caseId,
      context.stageCode,
      context.actionCode,
      context.fromStatus || null,
      context.toStatus || null,
      context.actorUserId || null,
      context.actorEmployeeId || null,
      context.actorRoleId || null,
      normalizeText(context.comment).slice(0, 20000) || null,
      JSON.stringify(context.payloadBefore || {}),
      JSON.stringify(context.payloadAfter || {}),
      context.recipientUserId ? Number(context.recipientUserId) : null,
      context.recipientEmployeeId ? Number(context.recipientEmployeeId) : null,
      context.relatedFileId ? Number(context.relatedFileId) : null,
      context.relatedContractId ? Number(context.relatedContractId) : null,
    ],
  );
};

export const draftActorContext = (user, caseId) => ({
  caseId,
  actorUserId: actorIdOf(user),
  actorEmployeeId: Number(user?.employee_id) || null,
  actorRoleId: normalizeText(user?.role_id).slice(0, 30) || null,
});

export const draftFileGroup = (caseId) => fileGroupCode(caseId);

export const findIdempotentDraftLog = async (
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

export const runDraftWrite = async (operation, label) => {
  try {
    return await operation();
  } catch (error) {
    if (error.status) throw error;
    if (
      error.code === "ER_BAD_FIELD_ERROR" ||
      error.code === "ER_NO_SUCH_TABLE" ||
      /unknown column|doesn't exist/i.test(String(error.message || ""))
    ) {
      throw schemaFailure(error, label || "soạn thảo hợp đồng tái ký");
    }
    throw error;
  }
};

export { DRAFT_PERMISSIONS };
