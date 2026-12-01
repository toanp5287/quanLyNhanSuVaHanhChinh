import { db } from "../../config/database.js";
import {
  INTENT_REQUEST_ACTION_CODE,
  fail,
  isSchemaMissingError,
} from "./contract-renewals-common.js";

export const getEmployeeRenewalRequests = async (user) => {
  const employeeId = user?.employee_id ? Number(user.employee_id) : null;
  if (!employeeId) {
    throw fail("Tài khoản đang đăng nhập không gắn với nhân viên", 403);
  }

  let rows;
  try {
    [rows] = await db.query(
      `SELECT
         cr.id AS case_id,
         cr.case_code,
         cr.status AS case_status,
         cr.current_stage,
         DATE_FORMAT(cr.response_due_at, '%Y-%m-%d %H:%i') AS response_due_at,
         cr.employee_intent,
         cr.employee_intent_note,
         DATE_FORMAT(cr.employee_responded_at, '%Y-%m-%d %H:%i:%s') AS employee_responded_at,
         c.id AS contract_id,
         c.contract_code,
         c.end_date AS contract_end_date,
         request_log.request_content,
         DATE_FORMAT(request_log.created_at, '%Y-%m-%d %H:%i:%s') AS sent_at
       FROM contract_renewals cr
       INNER JOIN contracts c ON c.id = cr.old_contract_id
       INNER JOIN (
         SELECT renewal_case_id, MAX(id) AS latest_id
         FROM contract_renewal_logs
         WHERE action_code = ?
         GROUP BY renewal_case_id
       ) latest_req ON latest_req.renewal_case_id = cr.id
       INNER JOIN contract_renewal_logs request_log ON request_log.id = latest_req.latest_id
       WHERE cr.employee_id = ? AND cr.is_open = 1
       ORDER BY cr.id DESC`,
      [INTENT_REQUEST_ACTION_CODE, employeeId],
    );
  } catch (error) {
    if (isSchemaMissingError(error)) {
      throw fail(
        "Chưa có schema lưu yêu cầu/phản hồi tái ký. Cần triển khai migration đã review trước.",
        503,
      );
    }
    throw error;
  }

  return rows.map((row) => ({
    case_id: Number(row.case_id),
    case_code: row.case_code,
    case_status: row.case_status,
    current_stage: row.current_stage,
    contract: {
      id: Number(row.contract_id),
      contract_code: row.contract_code,
      end_date: row.contract_end_date,
    },
    request_content: row.request_content || null,
    sent_at: row.sent_at || null,
    response_due_at: row.response_due_at || null,
    employee_intent: row.employee_intent || null,
    employee_intent_note: row.employee_intent_note || null,
    employee_responded_at: row.employee_responded_at || null,
    responded: Boolean(row.employee_responded_at),
  }));
};
