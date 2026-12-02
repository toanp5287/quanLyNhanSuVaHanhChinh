import {
  EVALUATION_REQUEST_ACTION_CODE,
  EVALUATION_REQUEST_NOTIFICATION_TYPE,
  EVALUATION_STAGE_CODE,
  fail,
  isHrRenewalRole,
  normalizeText,
  parsePositiveInt,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  buildEvaluationScope,
  canUseEvaluationRole,
} from "./contract-renewals-evaluations-common.js";
import {
  createNotification,
  publishNotificationRow,
} from "../notifications/notification.service.js";

const CASE_FIELDS = `
  cr.id AS case_id, cr.case_code, cr.status AS case_status, cr.current_stage,
  cr.old_contract_id, cr.employee_id, cr.manager_employee_id_snapshot,
  cr.employee_intent, cr.employee_responded_at, cr.current_assignee_user_id, e.employee_code,
  e.full_name AS employee_name, e.manager_id AS manager_id, c.contract_code
`;

const resolveManager = async (connection, managerEmployeeId, employeeId) => {
  const id = parsePositiveInt(managerEmployeeId);
  if (!id || Number(id) === Number(employeeId)) {
    throw fail(
      "Không xác định được quản lý trực tiếp hợp lệ để gửi yêu cầu đánh giá.",
      409,
    );
  }
  const [rows] = await connection.query(
    `SELECT m.id AS employee_id, m.employee_code, m.full_name,
            u.id AS user_id, u.username, u.role_id
       FROM employees m
       INNER JOIN users u ON u.employee_id = m.id AND u.is_active = 1
      WHERE m.id = ?
      ORDER BY u.id
      LIMIT 1`,
    [id],
  );
  const manager = rows[0];
  if (!manager?.user_id) {
    throw fail(
      "Quản lý trực tiếp chưa có tài khoản hoạt động trên hệ thống.",
      409,
    );
  }
  return {
    employee_id: Number(manager.employee_id),
    employee_code: manager.employee_code || null,
    full_name: manager.full_name || null,
    user_id: Number(manager.user_id),
    username: manager.username || null,
    role_id: manager.role_id || null,
  };
};

const insertRequestLog = async (connection, context) => {
  await connection.query(
    `INSERT INTO contract_renewal_logs
       (renewal_case_id, stage_code, action_code, from_status, to_status,
        actor_type, actor_user_id, actor_employee_id, actor_role_id,
        comment, payload_before, payload_after, related_contract_id,
        recipient_user_id, recipient_employee_id, request_content, created_at)
     VALUES (?, ?, ?, ?, ?, 'USER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [
      context.caseId,
      EVALUATION_STAGE_CODE,
      EVALUATION_REQUEST_ACTION_CODE,
      context.row.case_status,
      context.row.case_status,
      context.actorUserId,
      context.actorEmployeeId,
      context.actorRoleId,
      context.comment,
      JSON.stringify({ current_stage: context.row.current_stage }),
      JSON.stringify(context.payloadAfter),
      context.row.old_contract_id,
      context.manager.user_id,
      context.manager.employee_id,
      context.comment,
    ],
  );
};

export const createContractRenewalEvaluationRequest = async (
  user,
  body = {},
) => {
  if (!canUseEvaluationRole(user, "HR") || !isHrRenewalRole(user)) {
    throw fail("Chỉ HR được tạo yêu cầu đánh giá tái ký.", 403);
  }
  const caseId = parsePositiveInt(body?.case_id);
  if (!caseId) throw fail("Hồ sơ tái ký không hợp lệ.", 400);
  const scope = buildEvaluationScope(user, "HR");
  const actorUserId = Number(user?.user_id ?? user?.employee_id);
  const actorEmployeeId = Number(user?.employee_id) || null;
  if (!actorUserId) throw fail("Không xác định được tài khoản HR.", 403);

  const transactionResult = await runInTransaction(async (connection) => {
    const [rows] = await connection.query(
      `SELECT ${CASE_FIELDS}
         FROM contract_renewals cr
         INNER JOIN employees e ON e.id = cr.employee_id
         INNER JOIN contracts c ON c.id = cr.old_contract_id
        WHERE cr.id = ?
          AND cr.is_open = 1
          AND ${scope.clause}
        FOR UPDATE`,
      [caseId, ...scope.params],
    );
    const row = rows[0];
    if (!row) throw fail("Không tìm thấy hồ sơ tái ký trong phạm vi của bạn.", 404);
    if (!row.employee_responded_at || normalizeText(row.employee_intent) !== "Đồng ý") {
      throw fail(
        "Chỉ tạo được yêu cầu đánh giá khi nhân viên đã phản hồi đồng ý tái ký.",
        409,
      );
    }
    const [existing] = await connection.query(
      `SELECT id FROM contract_renewal_logs
        WHERE renewal_case_id = ? AND action_code = ? LIMIT 1`,
      [caseId, EVALUATION_REQUEST_ACTION_CODE],
    );
    if (existing.length) {
      throw fail("Yêu cầu đánh giá cho hồ sơ này đã được gửi.", 409);
    }

    const manager = await resolveManager(
      connection,
      row.manager_employee_id_snapshot || row.manager_id,
      row.employee_id,
    );
    const [previous] = await connection.query(
      `SELECT assignee_user_id FROM contract_renewal_assignments
        WHERE renewal_case_id = ? AND is_current = 1 LIMIT 1`,
      [caseId],
    );
    await connection.query(
      `UPDATE contract_renewal_assignments
          SET is_current = 0, assignment_status = 'SUPERSEDED', completed_at = NOW()
        WHERE renewal_case_id = ? AND is_current = 1`,
      [caseId],
    );
    const [assignment] = await connection.query(
      `INSERT INTO contract_renewal_assignments
         (renewal_case_id, stage_code, assignee_user_id, assignee_employee_id,
          assigned_by_user_id, assignment_status, is_current, assigned_at, note)
       VALUES (?, ?, ?, ?, ?, 'ASSIGNED', 1, NOW(), ?)`,
      [
        caseId,
        EVALUATION_STAGE_CODE,
        manager.user_id,
        manager.employee_id,
        actorUserId,
        `Đánh giá tái ký ${row.case_code || caseId}`,
      ],
    );
    await connection.query(
      `INSERT INTO contract_renewal_assignment_histories
         (renewal_case_id, assignment_id, stage_code, from_assignee_user_id,
          to_assignee_user_id, changed_by_user_id, change_type, reason)
       VALUES (?, ?, ?, ?, ?, ?, 'ASSIGNED', ?)`,
      [
        caseId,
        assignment.insertId,
        EVALUATION_STAGE_CODE,
        previous[0]?.assignee_user_id || null,
        manager.user_id,
        actorUserId,
        "HR chủ động gửi yêu cầu đánh giá cho quản lý trực tiếp.",
      ],
    );
    await connection.query(
      `UPDATE contract_renewals
          SET current_stage = ?, current_assignee_user_id = ?,
              assignment_status = 'ASSIGNED', updated_by_user_id = ?
        WHERE id = ?`,
      [EVALUATION_STAGE_CODE, manager.user_id, actorUserId, caseId],
    );

    const comment = `Yêu cầu đánh giá tái ký: ${row.employee_name || ""} (${row.employee_code || ""}) · ${row.contract_code || ""}`.trim();
    await insertRequestLog(connection, {
      caseId,
      row,
      manager,
      actorUserId,
      actorEmployeeId,
      actorRoleId: normalizeText(user?.role_id).slice(0, 30) || null,
      comment,
      payloadAfter: {
        case_id: Number(caseId),
        case_code: row.case_code || null,
        employee_id: Number(row.employee_id),
        employee_code: row.employee_code || null,
        employee_name: row.employee_name || null,
        employee_intent: row.employee_intent,
        contract_code: row.contract_code || null,
        manager: {
          employee_id: manager.employee_id,
          employee_code: manager.employee_code,
          full_name: manager.full_name,
          user_id: manager.user_id,
          username: manager.username,
        },
      },
    });

    const notificationRow = await createNotification(connection, {
      recipient_user_id: manager.user_id,
      recipient_employee_id: manager.employee_id,
      audience_scope: "INDIVIDUAL",
      type: EVALUATION_REQUEST_NOTIFICATION_TYPE,
      title: `Yêu cầu đánh giá tái ký: ${row.case_code || caseId}`,
      message: `${row.employee_name || "Nhân viên"} (${row.employee_code || ""}) đã đồng ý tái ký HĐ ${row.contract_code || ""}. Bấm để mở form đánh giá và gửi kết quả về HR.`,
      priority: "HIGH",
      display_mode: "MODAL",
      require_action: 1,
      action_label: "Mở form đánh giá",
      action_url: "#/ho-so-ca-nhan",
      target_type: "CONTRACT_RENEWAL",
      target_id: Number(caseId),
      dedupe_key: `${EVALUATION_REQUEST_ACTION_CODE}:${caseId}`,
      event_key: `${EVALUATION_REQUEST_ACTION_CODE}:${caseId}`,
      payload: {
        renewal_case_id: Number(caseId),
        case_code: row.case_code || null,
        contract_id: Number(row.old_contract_id),
        contract_code: row.contract_code || null,
        employee_id: Number(row.employee_id),
        employee_code: row.employee_code || null,
        employee_name: row.employee_name || null,
        manager_user_id: manager.user_id,
        manager_employee_id: manager.employee_id,
        requested_by_user_id: actorUserId,
      },
    });
    if (!notificationRow) {
      throw fail("Không gửi được yêu cầu đánh giá tới quản lý trực tiếp.", 409);
    }

    return {
      result: {
        case_id: Number(caseId),
        case_code: row.case_code || null,
        current_stage: EVALUATION_STAGE_CODE,
        manager,
        assignment_id: Number(assignment.insertId),
        notification_sent: true,
        notification_id: Number(notificationRow.id),
      },
      notificationRow,
    };
  });

  publishNotificationRow(transactionResult.notificationRow);
  return transactionResult.result;
};
