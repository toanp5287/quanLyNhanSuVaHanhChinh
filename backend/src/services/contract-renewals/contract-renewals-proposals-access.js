import { db } from "../../config/database.js";
import { hasAnyPermission } from "../../utils/helper.js";
import {
  buildScopeClause,
  fail,
  normalizeText,
} from "./contract-renewals-common.js";

const loadAssignment = async (connection, caseId, stageCode) => {
  const [rows] = await connection.query(
    `SELECT id, assignee_user_id, assignee_employee_id
       FROM contract_renewal_assignments
      WHERE renewal_case_id = ? AND stage_code = ? AND is_current = 1
      ORDER BY id DESC
      LIMIT 1`,
    [caseId, stageCode],
  );
  return rows[0] || null;
};

const assertInScope = async (connection, user, caseId) => {
  const scope = buildScopeClause(user);
  const [rows] = await connection.query(
    `SELECT cr.id
       FROM contract_renewals cr
       INNER JOIN employees e ON e.id = cr.employee_id
      WHERE cr.id = ? AND ${scope.clause}
      LIMIT 1`,
    [caseId, ...scope.params],
  );
  if (!rows.length) {
    throw fail("Không tìm thấy hồ sơ trong phạm vi của bạn.", 404);
  }
};

const claimStage = async (connection, user, caseId, stageCode) => {
  const actorUserId = Number(user?.user_id ?? user?.employee_id ?? 0) || 0;
  if (!actorUserId) {
    throw fail("Không xác định được tài khoản người xử lý.", 403);
  }
  await assertInScope(connection, user, caseId);
  await connection.query(
    `UPDATE contract_renewal_assignments
        SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
      WHERE renewal_case_id = ? AND is_current = 1`,
    [caseId],
  );
  const [ins] = await connection.query(
    `INSERT INTO contract_renewal_assignments
       (renewal_case_id, stage_code, assignee_user_id, assignee_employee_id,
        assigned_by_user_id, assignment_status, is_current, assigned_at)
     VALUES (?, ?, ?, ?, ?, 'ASSIGNED', 1, NOW())`,
    [
      caseId,
      stageCode,
      actorUserId,
      Number(user?.employee_id) || null,
      actorUserId || null,
    ],
  );
  return {
    id: Number(ins.insertId),
    renewal_case_id: caseId,
    stage_code: stageCode,
    assignee_user_id: actorUserId,
    assignee_employee_id: Number(user?.employee_id) || null,
    assignment_status: "ASSIGNED",
    is_current: 1,
  };
};

export const assertStageActor = async (
  connection,
  user,
  caseId,
  stageCode,
  permissionCodes,
) => {
  const actorId = Number(user?.user_id ?? user?.employee_id ?? 0) || 0;
  if (!actorId) throw fail("Không xác định được tài khoản người xử lý.", 403);
  if (!hasAnyPermission(user?.permissions, permissionCodes)) {
    throw fail("Bạn không có quyền thực hiện bước xử lý này.", 403);
  }
  const assignment = await loadAssignment(connection, caseId, stageCode);
  if (assignment) {
    if (Number(assignment.assignee_user_id) !== actorId) {
      throw fail("Hồ sơ này đang do người khác xử lý.", 403);
    }
    return assignment;
  }
  return claimStage(connection, user, caseId, stageCode);
};

export const fetchProposalHistory = async (caseId) => {
  const [rows] = await db.query(
    `SELECT l.id AS log_id,
            l.stage_code,
            l.action_code,
            l.from_status,
            l.to_status,
            l.comment,
            l.payload_before,
            l.payload_after,
            l.actor_user_id,
            l.actor_employee_id,
            l.actor_role_id,
            l.recipient_user_id,
            l.recipient_employee_id,
            l.request_content,
            l.related_file_id,
            l.related_contract_id,
            DATE_FORMAT(l.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            COALESCE(actor.full_name, actorUser.username, 'Hệ thống') AS actor_name,
            COALESCE(recipient.full_name, recipientUser.username, null) AS recipient_name
       FROM contract_renewal_logs l
       LEFT JOIN users actorUser ON actorUser.id = l.actor_user_id
       LEFT JOIN employees actor ON actor.id = actorUser.employee_id
       LEFT JOIN users recipientUser ON recipientUser.id = l.recipient_user_id
       LEFT JOIN employees recipient ON recipient.id = recipientUser.employee_id
      WHERE l.renewal_case_id = ?
      ORDER BY l.created_at ASC, l.id ASC`,
    [caseId],
  );
  return rows.map((row) => ({
    ...row,
    log_id: Number(row.log_id),
    actor_user_id: row.actor_user_id ? Number(row.actor_user_id) : null,
    recipient_user_id: row.recipient_user_id
      ? Number(row.recipient_user_id)
      : null,
    payload_before: parseJson(row.payload_before),
    payload_after: parseJson(row.payload_after),
  }));
};

const parseJson = (value) => {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

export const normalizeHistoryCaseId = (value) => {
  const caseId = Number(value);
  if (!Number.isInteger(caseId) || caseId <= 0) {
    throw fail("Mã hồ sơ không hợp lệ.", 400);
  }
  return caseId;
};

export const permissionLabel = (user) =>
  normalizeText(user?.role_id).slice(0, 40) || null;
