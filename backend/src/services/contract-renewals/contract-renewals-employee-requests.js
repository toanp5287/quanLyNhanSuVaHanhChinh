import { db } from "../../config/database.js";
import {
  INTENT_REQUEST_ACTION_CODE,
  INTENT_QUESTION,
  INTENT_NOTIFICATION_TITLE,
  NO_RENEWAL_ACTION_CODE,
  fail,
  isSchemaMissingError,
} from "./contract-renewals-common.js";
import { displayDate, contractTypeLabel } from "./contract-renewal-intent-template.js";

const parseJsonSafe = (raw) => {
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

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
         cr.is_open,
         cr.sign_status,
         cr.completion_status,
         cr.result_code,
         cr.closed_reason,
         DATE_FORMAT(cr.signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
         DATE_FORMAT(cr.completed_at, '%Y-%m-%d %H:%i:%s') AS completed_at,
         DATE_FORMAT(cr.response_due_at, '%Y-%m-%d %H:%i') AS response_due_at,
         cr.employee_intent,
         cr.employee_intent_note,
         DATE_FORMAT(cr.employee_responded_at, '%Y-%m-%d %H:%i:%s') AS employee_responded_at,
         cr.draft_status,
         cr.employee_review_status,
         cr.employee_review_note,
         cr.new_contract_id,
         cr.proposed_contract_type,
         nc.contract_code AS new_contract_code,
         nc.contract_type AS new_contract_type,
         DATE_FORMAT(nc.start_date, '%Y-%m-%d') AS new_contract_start_date,
         DATE_FORMAT(nc.end_date, '%Y-%m-%d') AS new_contract_end_date,
         DATE_FORMAT(nc.effective_date, '%Y-%m-%d') AS new_contract_effective_date,
         nc.signed_salary AS new_contract_signed_salary,
         nc.insurance_salary AS new_contract_insurance_salary,
         nc.status AS new_contract_status,
         nc.approval_status AS new_contract_approval_status,
         DATE_FORMAT(nc.signed_at, '%Y-%m-%d %H:%i:%s') AS new_contract_signed_at,
         c.id AS contract_id,
         c.contract_code,
         c.contract_type,
         DATE_FORMAT(c.start_date, '%Y-%m-%d') AS contract_start_date,
         DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date,
         c.status AS contract_status,
         e.employee_code,
         e.full_name,
         DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS hire_date,
         e.work_status,
         COALESCE(d.department_name, d.name) AS department_name,
         COALESCE(p.position_name, p.name, p.title) AS position_name,
         mgr.employee_code AS manager_code,
         mgr.full_name AS manager_name,
         request_log.request_content,
         DATE_FORMAT(request_log.created_at, '%Y-%m-%d %H:%i:%s') AS sent_at,
         no_renewal_log.payload_after AS no_renewal_payload
       FROM contract_renewals cr
       INNER JOIN contracts c ON c.id = cr.old_contract_id
       LEFT JOIN contracts nc ON nc.id = cr.new_contract_id
       INNER JOIN employees e ON e.id = cr.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
       LEFT JOIN employees mgr ON mgr.id = e.manager_id
       LEFT JOIN (
         SELECT renewal_case_id, MAX(id) AS max_log_id
         FROM contract_renewal_logs
         WHERE action_code = ?
         GROUP BY renewal_case_id
       ) rl_latest ON rl_latest.renewal_case_id = cr.id
       LEFT JOIN contract_renewal_logs request_log ON request_log.id = rl_latest.max_log_id
       LEFT JOIN (
         SELECT renewal_case_id, MAX(id) AS max_log_id
         FROM contract_renewal_logs
         WHERE action_code = ?
         GROUP BY renewal_case_id
       ) nr_latest ON nr_latest.renewal_case_id = cr.id
       LEFT JOIN contract_renewal_logs no_renewal_log ON no_renewal_log.id = nr_latest.max_log_id
       WHERE cr.employee_id = ?
         AND (cr.is_open = 1 OR cr.completion_status = 'COMPLETED' OR cr.result_code = 'RENEWED' OR cr.status = 'NOT_RENEWED')
       ORDER BY cr.is_open DESC, COALESCE(cr.completed_at, cr.updated_at, cr.created_at) DESC, cr.id DESC`,
      [INTENT_REQUEST_ACTION_CODE, NO_RENEWAL_ACTION_CODE, employeeId],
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

  return rows.map((row) => {
    const isNotRenewed =
      row.case_status === "NOT_RENEWED" ||
      row.result_code === "EMPLOYEE_DECLINED" ||
      row.result_code === "COMPANY_NOT_RENEWED";
    const isCompleted =
      !isNotRenewed &&
      (row.completion_status === "COMPLETED" ||
        row.result_code === "RENEWED" ||
        row.case_status === "COMPLETED");
    const noRenewalData = parseJsonSafe(row.no_renewal_payload);
    return {
      case_id: Number(row.case_id),
      case_code: row.case_code,
      case_status: row.case_status,
      current_stage: row.current_stage,
      is_open: Boolean(Number(row.is_open)),
      sign_status: row.sign_status || null,
      completion_status: row.completion_status || null,
      result_code: row.result_code || null,
      closed_reason: row.closed_reason || null,
      hr_notice_message: noRenewalData?.notice_message || null,
      signed_at: row.signed_at || row.new_contract_signed_at || null,
      completed_at: row.completed_at || null,
      is_completed: isCompleted,
      is_not_renewed: isNotRenewed,
      employee: {
        employee_code: row.employee_code || null,
        full_name: row.full_name || null,
        department_name: row.department_name || null,
        position_name: row.position_name || null,
        hire_date: displayDate(row.hire_date),
        manager_name: row.manager_name || null,
        work_status: row.work_status || null,
      },
      contract: {
        id: Number(row.contract_id),
        contract_code: row.contract_code,
        contract_type: contractTypeLabel(row.contract_type),
        start_date: displayDate(row.contract_start_date),
        end_date: displayDate(row.contract_end_date),
        status: row.contract_status || null,
      },
      new_contract: row.new_contract_id
        ? {
            id: Number(row.new_contract_id),
            contract_code: row.new_contract_code || null,
            contract_type: contractTypeLabel(
              row.new_contract_type || row.proposed_contract_type,
            ),
            start_date: row.new_contract_start_date || null,
            end_date: row.new_contract_end_date || null,
            effective_date: row.new_contract_effective_date || null,
            signed_salary: row.new_contract_signed_salary ?? null,
            insurance_salary: row.new_contract_insurance_salary ?? null,
            status: row.new_contract_status || null,
            approval_status: row.new_contract_approval_status || null,
            signed_at: row.new_contract_signed_at || row.signed_at || null,
          }
        : null,
      template_title: INTENT_NOTIFICATION_TITLE,
      question: INTENT_QUESTION,
      request_content: row.request_content || null,
      sent_at: row.sent_at || null,
      response_due_at: row.response_due_at || null,
      employee_intent: row.employee_intent || null,
      employee_intent_note: row.employee_intent_note || null,
      employee_responded_at: row.employee_responded_at || null,
      responded: Boolean(row.employee_responded_at),
      draft_status: row.draft_status || null,
      employee_review_status: row.employee_review_status || null,
      employee_review_note: row.employee_review_note || null,
      new_contract_id: row.new_contract_id ? Number(row.new_contract_id) : null,
      proposed_contract_type: row.proposed_contract_type || null,
    };
  });
};
