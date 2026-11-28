import {
  EMPLOYEE_RESPONSE_ACTION_CODE,
  EMPLOYEE_RESPONSE_NOTIFICATION_TYPE,
  INTENT_REQUEST_ACTION_CODE,
  isSchemaMissingError,
} from "./contract-renewals-common.js";

export const resolveRenewalResponseHr = async (connection, caseId) => {
  const [rows] = await connection.query(
    `SELECT
       request_log.actor_user_id AS user_id,
       u.employee_id AS employee_id
     FROM contract_renewal_logs request_log
     INNER JOIN users u ON u.id = request_log.actor_user_id
     WHERE request_log.renewal_case_id = ?
       AND request_log.action_code = ?
       AND u.is_active = 1
     ORDER BY request_log.id DESC
     LIMIT 1`,
    [caseId, INTENT_REQUEST_ACTION_CODE],
  );
  return rows[0] || null;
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

  const eventKey = `CONTRACT_RENEWAL_${EMPLOYEE_RESPONSE_ACTION_CODE}:${context.caseId}`;
  const notificationPayload = {
    renewal_case_id: Number(context.caseId),
    case_code: context.caseCode || null,
    action_code: EMPLOYEE_RESPONSE_ACTION_CODE,
    employee_id: Number(context.employeeId),
    employee_code: context.employeeCode || null,
    employee_name: context.employeeName || null,
    employee_intent: context.employeeIntent,
    employee_intent_note: context.note || null,
    responded_at: context.respondedAt || null,
    log_id: Number(context.logId),
  };
  const title = `Nhân viên phản hồi tái ký: ${context.caseCode || context.caseId}`;
  const body = [
    context.employeeName || "Nhân viên",
    context.employeeCode ? `(${context.employeeCode})` : "",
    context.employeeIntent,
    context.note || "",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 500);
  const values = [
    Number(hr.user_id),
    hr.employee_id ? Number(hr.employee_id) : null,
    title,
    body,
    EMPLOYEE_RESPONSE_NOTIFICATION_TYPE,
    "CONTRACT_RENEWAL",
    Number(context.caseId),
    eventKey,
    JSON.stringify(notificationPayload),
  ];
  const notificationRow = {
    recipient_user_id: Number(hr.user_id),
    recipient_employee_id: hr.employee_id ? Number(hr.employee_id) : null,
    title,
    message: body,
    type: EMPLOYEE_RESPONSE_NOTIFICATION_TYPE,
    payload: notificationPayload,
    created_at: new Date(),
  };

  let result;
  try {
    [result] = await connection.query(
      `INSERT IGNORE INTO notifications
         (recipient_user_id, recipient_employee_id, title, body, type,
          target_type, target_id, event_key, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      values,
    );
  } catch (error) {
    if (!isSchemaMissingError(error)) throw error;
    try {
      [result] = await connection.query(
        `INSERT IGNORE INTO notifications
           (recipient_user_id, recipient_employee_id, title, message, type,
            target_type, target_id, event_key, payload, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        values,
      );
    } catch (fallbackError) {
      if (isSchemaMissingError(fallbackError)) {
        return {
          sent: false,
          duplicate: false,
          reason: "Bảng notifications chưa có cột event_key/body hoặc message theo migration đã review.",
        };
      }
      throw fallbackError;
    }
  }

  if (!Number(result.affectedRows)) {
    let duplicate = false;
    try {
      const [existing] = await connection.query(
        `SELECT id FROM notifications
          WHERE recipient_user_id = ? AND event_key = ?
          LIMIT 1`,
        [Number(hr.user_id), eventKey],
      );
      duplicate = existing.length > 0;
    } catch (error) {
      if (!isSchemaMissingError(error)) throw error;
    }
    return {
      sent: false,
      duplicate,
      reason: duplicate
        ? "Thông báo cho hồ sơ này đã tồn tại."
        : "Không gửi được thông báo cho HR phụ trách hồ sơ.",
      event_key: eventKey,
      recipient_user_id: Number(hr.user_id),
    };
  }

  return {
    sent: true,
    duplicate: false,
    event_key: eventKey,
    recipient_user_id: Number(hr.user_id),
    row: notificationRow,
  };
};
