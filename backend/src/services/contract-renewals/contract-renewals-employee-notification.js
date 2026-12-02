import { createNotification } from "../notifications/notification.service.js";
import {
  EMPLOYEE_RESPONSE_ACTION_CODE,
  EMPLOYEE_RESPONSE_NOTIFICATION_TYPE,
  INTENT_REQUEST_ACTION_CODE,
} from "./contract-renewals-common.js";

export const resolveRenewalResponseHr = async (connection, caseId) => {
  const [rows] = await connection.query(
    `SELECT
       request_log.actor_user_id AS user_id,
       u.employee_id AS employee_id,
       COALESCE(e.full_name, u.username) AS full_name,
       u.username
     FROM contract_renewal_logs request_log
     INNER JOIN users u ON u.id = request_log.actor_user_id AND u.is_active = 1
     LEFT JOIN employees e ON e.id = u.employee_id
     WHERE request_log.renewal_case_id = ?
       AND request_log.action_code = ?
     ORDER BY request_log.id DESC
     LIMIT 1`,
    [caseId, INTENT_REQUEST_ACTION_CODE],
  );
  if (rows[0]?.user_id) return rows[0];

  const [caseFallback] = await connection.query(
    `SELECT
       u.id AS user_id,
       u.employee_id AS employee_id,
       COALESCE(e.full_name, u.username) AS full_name,
       u.username
     FROM contract_renewals cr
     INNER JOIN users u
       ON u.id = COALESCE(cr.created_by_user_id, cr.detected_by_user_id, cr.current_assignee_user_id)
      AND u.is_active = 1
     LEFT JOIN employees e ON e.id = u.employee_id
     WHERE cr.id = ?
     LIMIT 1`,
    [caseId],
  );
  if (caseFallback[0]?.user_id) return caseFallback[0];

  const [hrFallback] = await connection.query(
    `SELECT
       u.id AS user_id,
       u.employee_id AS employee_id,
       COALESCE(e.full_name, u.username) AS full_name,
       u.username
     FROM users u
     LEFT JOIN employees e ON e.id = u.employee_id
     WHERE u.is_active = 1
       AND u.role_id IN ('HR_ADMIN', 'SUPER_ADMIN')
     ORDER BY FIELD(u.role_id, 'HR_ADMIN', 'SUPER_ADMIN'), u.id ASC
     LIMIT 1`,
  );
  return hrFallback[0] || null;
};

export const insertRenewalResponseNotification = async (
  connection,
  hr,
  context,
) => {
  if (!hr?.user_id) {
    return {
      sent: false,
      duplicate: false,
      reason: "Không tìm thấy HR phụ trách còn tài khoản hoạt động để nhận thông báo.",
    };
  }

  const declined = context.employeeIntent === "Không đồng ý";
  const eventKey = `CONTRACT_RENEWAL_${EMPLOYEE_RESPONSE_ACTION_CODE}:${context.caseId}`;
  const dedupeKey = `${eventKey}:${context.logId || Date.now()}`;
  const notificationPayload = {
    renewal_case_id: Number(context.caseId),
    case_code: context.caseCode || null,
    contract_id: context.contractId ? Number(context.contractId) : null,
    contract_code: context.contractCode || null,
    action_code: EMPLOYEE_RESPONSE_ACTION_CODE,
    employee_id: Number(context.employeeId),
    employee_code: context.employeeCode || null,
    employee_name: context.employeeName || null,
    employee_intent: context.employeeIntent,
    employee_intent_note: context.note || null,
    result: context.employeeIntent,
    reason: context.note || null,
    responded_at: context.respondedAt || null,
    log_id: Number(context.logId),
  };

  const empLabel = [
    context.employeeName || "Nhân viên",
    context.employeeCode ? `(${context.employeeCode})` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const contractLabel = context.contractCode ? ` ${context.contractCode}` : "";
  const title = declined
    ? `Nhân viên từ chối tái ký: ${context.caseCode || context.caseId}`
    : `Nhân viên đồng ý tái ký: ${context.caseCode || context.caseId}`;
  const message = declined
    ? `${empLabel} đã phản hồi KHÔNG ĐỒNG Ý tái ký hợp đồng${contractLabel}. Lý do: ${context.note || "Không ghi rõ"}`
    : `${empLabel} đã phản hồi ĐỒNG Ý tái ký hợp đồng${contractLabel}.${context.note ? ` Ghi chú: ${context.note}` : ""}`;
  const actionUrl = context.contractId
    ? `#/contract-renewals/${Number(context.contractId)}?case=${Number(context.caseId)}`
    : "#/hop-dong";

  const notificationRow = await createNotification(connection, {
    recipient_user_id: Number(hr.user_id),
    recipient_employee_id: hr.employee_id ? Number(hr.employee_id) : null,
    audience_scope: "INDIVIDUAL",
    type: EMPLOYEE_RESPONSE_NOTIFICATION_TYPE,
    title,
    message: message.slice(0, 1000),
    priority: "HIGH",
    display_mode: declined ? "MODAL" : "TOAST_STICKY",
    require_action: 1,
    action_label: declined ? "Xem lý do & xử lý" : "Mở hồ sơ tái ký",
    action_url: actionUrl,
    target_type: "CONTRACT_RENEWAL",
    target_id: Number(context.caseId),
    dedupe_key: dedupeKey,
    event_key: eventKey,
    payload: notificationPayload,
  });

  if (!notificationRow) {
    return {
      sent: false,
      duplicate: true,
      reason: "Thông báo cho hồ sơ này đã tồn tại.",
      event_key: eventKey,
      recipient_user_id: Number(hr.user_id),
    };
  }

  return {
    sent: true,
    duplicate: false,
    event_key: eventKey,
    recipient_user_id: Number(hr.user_id),
    recipient_name: hr.full_name || hr.username || null,
    row: notificationRow,
  };
};
