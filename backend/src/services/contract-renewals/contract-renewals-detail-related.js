import {
  EMPLOYEE_RESPONSE_ACTION_CODE,
  HR_EVALUATION_ACTION_CODE,
  INTENT_REQUEST_ACTION_CODE,
  MANAGER_EVALUATION_ACTION_CODE,
} from "./contract-renewals-common.js";
import {
  unavailable,
  safeRead,
  section,
} from "./contract-renewals-detail-access.js";
import { fetchProposalHistory } from "./contract-renewals-proposals-access.js";

const parseJson = (value) => {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const mapSection = (value, mapper) => ({
  ...value,
  items: (value.items || []).map(mapper),
});

export const buildAttendanceSection = async (context, permissions) => {
  const allowed = permissions.view_attendance;
  const attendance = await safeRead(
    `SELECT DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
            late_minutes, early_leave_minutes, status
       FROM attendances
      WHERE employee_id = ?
      ORDER BY work_date DESC
      LIMIT 20`,
    [context.employeeId],
    "attendances",
    allowed,
  );
  const leave = await safeRead(
    `SELECT DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
            leave_type, reason_category, paid_workday, reason, status
       FROM leave_requests
      WHERE employee_id = ?
      ORDER BY work_date DESC
      LIMIT 20`,
    [context.employeeId],
    "leave_requests",
    allowed,
  );
  return {
    available: attendance.available || leave.available,
    attendance,
    leave,
    violations: unavailable("Chưa có nguồn dữ liệu vi phạm riêng trong hệ thống"),
    source: "attendances / leave_requests",
    updated_at: attendance.updated_at || leave.updated_at || null,
    message: null,
    note: "Dữ liệu chỉ là thông tin tham khảo; không tự động đánh giá nhân viên.",
  };
};

export const buildEvaluationSection = async (context, permissions) => {
  if (!permissions.view_evaluation) return unavailable();
  const logs = await safeRead(
    `SELECT l.action_code,
            DATE_FORMAT(l.created_at, '%Y-%m-%d %H:%i:%s') AS evaluated_at,
            l.payload_after,
            COALESCE(ev.full_name, u.username) AS evaluator_name
       FROM contract_renewal_logs l
       LEFT JOIN users u ON u.id = l.actor_user_id
       LEFT JOIN employees ev ON ev.id = u.employee_id
      WHERE l.renewal_case_id = ?
        AND l.action_code IN (?, ?)
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT 20`,
    [
      context.caseId,
      HR_EVALUATION_ACTION_CODE,
      MANAGER_EVALUATION_ACTION_CODE,
    ],
    "contract_renewal_logs (đánh giá tái ký)",
  );
  return mapSection(logs, (row) => ({
    action_code: row.action_code,
    evaluated_at: row.evaluated_at,
    evaluator_name: row.evaluator_name || null,
    result: parseJson(row.payload_after),
  }));
};

export const buildRewardsSection = async (context, permissions) =>
  safeRead(
    `SELECT id, decision_code, record_type, title, reason, amount,
            applied_month, DATE_FORMAT(decision_date, '%Y-%m-%d') AS decision_date,
            status
       FROM rewards_disciplines
      WHERE employee_id = ?
      ORDER BY decision_date DESC, id DESC
      LIMIT 20`,
    [context.employeeId],
    "rewards_disciplines",
    permissions.view_rewards,
  );

export const buildPriorRenewalsSection = async (context, permissions) => {
  if (!permissions.view_renewal_history) return unavailable();
  const conditions = ["employee_id = ?"];
  const params = [context.employeeId];
  if (context.caseId) {
    conditions.push("id <> ?");
    params.push(context.caseId);
  }
  return safeRead(
    `SELECT id AS case_id, case_code, status, result_code,
            completion_status, new_contract_id,
            DATE_FORMAT(completed_at, '%Y-%m-%d') AS completed_at,
            DATE_FORMAT(created_at, '%Y-%m-%d') AS created_at
       FROM contract_renewals
      WHERE ${conditions.join(" AND ")}
      ORDER BY created_at DESC, id DESC
      LIMIT 20`,
    params,
    "contract_renewals (hồ sơ tái ký trước đó)",
  );
};

export const buildCurrentCaseSection = async (context) => {
  if (!context.caseId) return unavailable("Chưa có dữ liệu");
  const row = context.case;
  const summary = {
    case_id: context.caseId,
    case_code: row.case_code,
    case_status: row.case_status,
    current_stage: row.current_stage,
    proposal_status: row.proposal_status,
    cb_review_status: row.cb_review_status,
    approval_status: row.approval_status,
    draft_status: row.draft_status,
    employee_review_status: row.employee_review_status,
    sign_status: row.sign_status,
    completion_status: row.completion_status,
    result_code: row.result_code,
    closed_reason: row.closed_reason,
    employee_intent: row.employee_intent,
    employee_intent_note: row.employee_intent_note,
    employee_responded_at: row.employee_responded_at,
    response_due_at: row.response_due_at,
    manager_recommendation: row.manager_recommendation,
    manager_reason: row.manager_reason,
    manager_evaluated_at: row.manager_evaluated_at,
    manager_employee_id_snapshot: row.manager_employee_id_snapshot,
    manager_code: row.manager_code,
    manager_name: row.manager_name,
    manager_user_id: row.manager_user_id,
    manager_username: row.manager_username,
    new_contract_id: row.new_contract_id,
    completed_at: row.completed_at,
    updated_at: row.case_updated_at,
  };
  try {
    const logs = await fetchProposalHistory(context.caseId);
    const intentLog = logs
      .filter((log) => log.action_code === INTENT_REQUEST_ACTION_CODE)
      .at(-1);
    const responseLog = logs
      .filter((log) => log.action_code === EMPLOYEE_RESPONSE_ACTION_CODE)
      .at(-1);
    summary.intent_request_sent_at = intentLog?.created_at || null;
    summary.intent_requester_name = intentLog?.actor_name || null;
    summary.intent_recipient_name = intentLog?.recipient_name || null;
    summary.intent_request_content = intentLog?.request_content || null;
    summary.intent_log_id = intentLog?.log_id || null;
    summary.employee_responder_name = responseLog?.actor_name || null;
    summary.employee_responder_user_id = responseLog?.actor_user_id || null;
    summary.employee_responder_employee_id =
      responseLog?.actor_employee_id || null;
    return {
      available: true,
      items: [summary],
      history: section(
        logs,
        "contract_renewal_logs",
        logs.at(-1)?.created_at || null,
      ),
      source: "contract_renewals / contract_renewal_logs",
      updated_at: row.case_updated_at || null,
      message: null,
    };
  } catch {
    return {
      available: true,
      items: [summary],
      history: unavailable("Chưa có dữ liệu"),
      source: "contract_renewals / contract_renewal_logs",
      updated_at: row.case_updated_at || null,
      message: null,
    };
  }
};
