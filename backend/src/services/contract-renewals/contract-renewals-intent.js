import {
  INTENT_REQUEST_ACTION_CODE,
  INTENT_REQUEST_NOTIFICATION_TYPE,
  INTENT_SENT_STAGE_CODE,
  buildScopeClause,
  fail,
  isHrRenewalRole,
  isSchemaMissingError,
  normalizeText,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  createNotification,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import { validateIntentRequestInput } from "./contract-renewals-validation.js";
import { assertProfileReviewedForIntent } from "./contract-renewals-profile-review.js";
import { buildIntentTemplate } from "./contract-renewal-intent-template.js";

export const sendContractRenewalIntentRequest = async (user, body = {}) => {
  if (!isHrRenewalRole(user)) {
    throw fail("Chỉ HR được gửi thông báo xác nhận tái ký.", 403);
  }
  const input = validateIntentRequestInput(body);
  const scope = buildScopeClause(user);
  const sentAt = new Date().toISOString().slice(0, 19).replace("T", " ");

  const transactionResult = await runInTransaction(async (connection) => {
    let caseRows;
    try {
      [caseRows] = await connection.query(
        `SELECT
           cr.id AS case_id,
           cr.case_code,
           cr.status AS case_status,
           cr.current_stage,
           cr.is_open,
           cr.employee_id AS case_employee_id,
           cr.response_due_at AS current_response_due_at,
            c.id AS contract_id,
            c.contract_code,
            c.contract_type,
            DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
            c.status AS contract_status,
            c.employee_id AS contract_employee_id,
            e.id AS employee_id,
            e.employee_code,
            e.full_name,
            DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS hire_date,
            e.work_status,
            COALESCE(d.department_name, d.name) AS department_name,
            COALESCE(p.position_name, p.name, p.title) AS position_name,
            mgr.employee_code AS manager_code,
            mgr.full_name AS manager_name,
            cr.employee_responded_at,
            (
              SELECT MIN(u.id)
              FROM users u
              WHERE u.employee_id = e.id AND u.is_active = 1
            ) AS recipient_user_id
          FROM contract_renewals cr
          INNER JOIN contracts c ON c.id = cr.old_contract_id
          INNER JOIN employees e ON e.id = c.employee_id
          LEFT JOIN departments d ON d.id = COALESCE(cr.department_id_snapshot, e.department_id)
          LEFT JOIN positions p ON p.id = e.position_id
          LEFT JOIN employees mgr ON mgr.id = COALESCE(cr.manager_employee_id_snapshot, e.manager_id)
          WHERE cr.id = ? AND cr.old_contract_id = ? AND ${scope.clause}
          FOR UPDATE`,
        [input.caseId, input.contractId, ...scope.params],
      );
    } catch (error) {
      if (isSchemaMissingError(error)) {
        throw fail(
          "Chưa có schema lưu hồ sơ/yêu cầu tái ký. Cần triển khai migration đã review trước.",
          503,
        );
      }
      throw error;
    }

    const caseRow = caseRows[0];
    if (!caseRow) {
      throw fail("Không tìm thấy hồ sơ tái ký trong phạm vi của bạn", 404);
    }
    if (!Number(caseRow.is_open)) {
      throw fail("Hồ sơ tái ký đã đóng", 409);
    }
    if (
      Number(caseRow.case_employee_id) !== Number(caseRow.contract_employee_id)
    ) {
      throw fail("Hồ sơ và hợp đồng không cùng nhân viên", 409);
    }
    if (!caseRow.recipient_user_id) {
      throw fail("Nhân viên nhận yêu cầu chưa có tài khoản hoạt động", 422);
    }
    if (caseRow.employee_responded_at) {
      throw fail("Nhân viên đã phản hồi yêu cầu tái ký của hồ sơ này", 409);
    }
    await assertProfileReviewedForIntent(connection, input.caseId);

    const actorUserId = Number(user?.user_id ?? user?.id) || null;
    const actorEmployeeId = user?.employee_id
      ? Number(user.employee_id)
      : null;
    const payloadBefore = JSON.stringify({
      case_id: Number(caseRow.case_id),
      case_code: caseRow.case_code,
      status: caseRow.case_status,
      current_stage: caseRow.current_stage,
    });
    const payloadAfter = JSON.stringify({
      action_code: INTENT_REQUEST_ACTION_CODE,
      contract_id: Number(caseRow.contract_id),
      recipient_user_id: Number(caseRow.recipient_user_id),
      recipient_employee_id: Number(caseRow.employee_id),
      request_content_length: input.requestContent.length,
      response_due_at: input.responseDueAt,
    });

    if (input.responseDueAt) {
      await connection.query(
        `UPDATE contract_renewals
            SET current_stage = ?, response_due_at = ?, updated_by_user_id = ?
          WHERE id = ?`,
        [INTENT_SENT_STAGE_CODE, input.responseDueAt, actorUserId, input.caseId],
      );
    } else {
      await connection.query(
        `UPDATE contract_renewals
            SET current_stage = ?, updated_by_user_id = ?
          WHERE id = ?`,
        [INTENT_SENT_STAGE_CODE, actorUserId, input.caseId],
      );
    }

    const [insertResult] = await connection.query(
      `INSERT INTO contract_renewal_logs
         (renewal_case_id, stage_code, action_code, from_status, to_status,
          actor_type, actor_user_id, actor_employee_id, actor_role_id,
          payload_before, payload_after, related_contract_id,
          recipient_user_id, recipient_employee_id, request_content,
          reminder_sequence, created_at)
       VALUES (?, ?, ?, ?, ?, 'USER', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      [
        input.caseId,
        INTENT_SENT_STAGE_CODE,
        INTENT_REQUEST_ACTION_CODE,
        caseRow.case_status || null,
        caseRow.case_status || null,
        actorUserId,
        actorEmployeeId,
        normalizeText(user?.role_id).slice(0, 30) || null,
        payloadBefore,
        payloadAfter,
        input.contractId,
        Number(caseRow.recipient_user_id),
        Number(caseRow.employee_id),
        input.requestContent,
        sentAt,
      ],
    );

    const template = buildIntentTemplate(
      caseRow,
      input.requestContent,
      input.responseDueAt,
    );

    let notificationRow = null;
    let notificationReason = null;
    try {
      notificationRow = await createNotification(connection, {
        recipient_user_id: Number(caseRow.recipient_user_id),
        recipient_employee_id: Number(caseRow.employee_id),
        audience_scope: "INDIVIDUAL",
        type: INTENT_REQUEST_NOTIFICATION_TYPE,
        title: template.title,
        message: template.message,
        priority: "MEDIUM",
        display_mode: "TOAST",
        require_action: 1,
        action_label: "Xem yêu cầu",
        action_url: "#/ho-so-ca-nhan",
        dedupe_key: `CONTRACT_RENEWAL_STEP_3_INTENT_REQUEST:${caseRow.case_id}:${insertResult.insertId}`,
        event_key: `CONTRACT_RENEWAL_STEP_3_INTENT_REQUEST:${insertResult.insertId}`,
        target_type: "CONTRACT_RENEWAL",
        target_id: Number(caseRow.case_id),
        payload: {
          ...template.payload,
          renewal_case_id: Number(caseRow.case_id),
          case_code: caseRow.case_code || null,
          contract_id: Number(caseRow.contract_id),
          contract_code: caseRow.contract_code || null,
          employee_id: Number(caseRow.employee_id),
          employee_code: caseRow.employee_code || null,
          employee_name: caseRow.full_name || null,
          action_code: INTENT_REQUEST_ACTION_CODE,
          request_content: input.requestContent,
          response_due_at: input.responseDueAt || caseRow.current_response_due_at || null,
          sent_at: sentAt,
          log_id: Number(insertResult.insertId),
        },
      });
    } catch (error) {
      notificationReason = error?.message || "Không gửi được thông báo cho nhân viên.";
    }

    return {
      result: {
        case_id: Number(caseRow.case_id),
        case_code: caseRow.case_code,
        contract_id: Number(caseRow.contract_id),
        contract_code: caseRow.contract_code,
        recipient: {
          employee_id: Number(caseRow.employee_id),
          employee_code: caseRow.employee_code,
          full_name: caseRow.full_name,
          user_id: Number(caseRow.recipient_user_id),
        },
        log_id: Number(insertResult.insertId),
        action_code: INTENT_REQUEST_ACTION_CODE,
        request_content: input.requestContent,
        response_due_at: input.responseDueAt || caseRow.current_response_due_at || null,
        sent_at: sentAt,
        notification_sent: Boolean(notificationRow),
        notification_id: notificationRow?.id ? Number(notificationRow.id) : null,
        ...(notificationReason ? { notification_reason: notificationReason } : {}),
      },
      notificationRow,
    };
  });

  if (transactionResult.notificationRow) {
    publishNotificationRow(transactionResult.notificationRow);
  }
  return transactionResult.result;
};
