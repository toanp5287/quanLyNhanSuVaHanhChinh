import {
  EVALUATION_REQUEST_ACTION_CODE,
  INTENT_REQUEST_ACTION_CODE,
  MANAGER_EVALUATION_RESULT_NOTIFICATION_TYPE,
  fail,
} from "./contract-renewals-common.js";
import { createNotification } from "../notifications/notification.service.js";

export const resolveEvaluationHr = async (connection, caseId) => {
  const [rows] = await connection.query(
    `SELECT l.actor_user_id AS user_id, u.employee_id AS employee_id,
            COALESCE(e.full_name, u.username) AS full_name, u.username
       FROM contract_renewal_logs l
       INNER JOIN users u ON u.id = l.actor_user_id AND u.is_active = 1
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE l.renewal_case_id = ?
        AND l.action_code IN (?, ?)
      ORDER BY FIELD(l.action_code, ?, ?), l.id DESC LIMIT 1`,
    [
      caseId,
      EVALUATION_REQUEST_ACTION_CODE,
      INTENT_REQUEST_ACTION_CODE,
      EVALUATION_REQUEST_ACTION_CODE,
      INTENT_REQUEST_ACTION_CODE,
    ],
  );
  if (rows[0]?.user_id) return rows[0];
  const [fallbackRows] = await connection.query(
    `SELECT u.id AS user_id, u.employee_id AS employee_id,
            COALESCE(e.full_name, u.username) AS full_name, u.username
       FROM contract_renewals cr
       INNER JOIN users u ON u.id = COALESCE(cr.created_by_user_id, cr.detected_by_user_id) AND u.is_active = 1
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE cr.id = ?
      LIMIT 1`,
    [caseId],
  );
  return fallbackRows[0] || null;
};

export const insertManagerEvaluationResultNotification = async (
  connection,
  context,
) => {
  const hr = context.hr || (await resolveEvaluationHr(connection, context.caseId));
  if (!hr?.user_id) {
    throw fail("Không tìm thấy HR phụ trách để nhận kết quả đánh giá.", 409);
  }
  const evaluatedAt =
    context.evaluatedAt ||
    new Date().toISOString().slice(0, 16).replace("T", " ");
  const payload = {
    renewal_case_id: Number(context.caseId),
    case_code: context.caseCode || null,
    contract_id: Number(context.contractId),
    contract_code: context.contractCode || null,
    employee_id: Number(context.employeeId),
    employee_code: context.employeeCode || null,
    employee_name: context.employeeName || null,
    result: context.result,
    note: context.note || null,
    items: context.items || {},
    evaluator_user_id: Number(context.actorUserId),
    evaluator_name: context.evaluatorName || null,
    evaluated_at: evaluatedAt,
    log_id: Number(context.logId),
  };
  const notificationRow = await createNotification(connection, {
    recipient_user_id: hr.user_id,
    recipient_employee_id: hr.employee_id ? Number(hr.employee_id) : null,
    audience_scope: "INDIVIDUAL",
    type: MANAGER_EVALUATION_RESULT_NOTIFICATION_TYPE,
    title: `Kết quả đánh giá tái ký: ${context.caseCode || context.caseId}`,
    message: `Quản lý ${context.evaluatorName ? `${context.evaluatorName} ` : ""}đã gửi đánh giá cho ${context.employeeName || "nhân viên"}: ${context.result}. Lý do: ${context.note || ""}`.trim(),
    priority: "HIGH",
    display_mode: "MODAL",
    require_action: 1,
    action_label:
      context.result === "Tiếp tục tái ký" ||
      context.result === "Tái ký có điều kiện" ||
      context.result === "Đề xuất tiếp tục sử dụng"
        ? "Cập nhật hợp đồng & lưu trữ"
        : "Xem kết quả & xử lý",
    action_url: `#/contract-renewals/${Number(context.contractId)}/detail?case=${Number(context.caseId)}`,
    target_type: "CONTRACT_RENEWAL",
    target_id: Number(context.caseId),
    dedupe_key: `${MANAGER_EVALUATION_RESULT_NOTIFICATION_TYPE}:${context.logId}`,
    event_key: `${MANAGER_EVALUATION_RESULT_NOTIFICATION_TYPE}:${context.logId}`,
    payload,
  });
  if (!notificationRow) {
    throw fail("Không gửi được kết quả đánh giá tới HR phụ trách.", 409);
  }
  return notificationRow;
};
