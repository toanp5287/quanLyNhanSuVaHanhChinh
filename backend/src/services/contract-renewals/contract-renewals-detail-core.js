import { db } from "../../config/database.js";
import {
  fail,
  isSchemaMissingError,
  parsePositiveInt,
} from "./contract-renewals-common.js";
import {
  parseDetailId,
  safeRead,
  section,
  unavailable,
} from "./contract-renewals-detail-access.js";

const CASE_CONTEXT_SQL = `
  SELECT
    cr.id AS case_id, cr.case_code, cr.status AS case_status,
    cr.current_stage, cr.proposal_status, cr.cb_review_status, cr.approval_status,
    cr.draft_status, cr.employee_review_status, cr.sign_status, cr.completion_status,
    cr.result_code, cr.closed_reason,
    cr.employee_intent, cr.employee_intent_note, cr.employee_responded_at,
    cr.response_due_at,
    cr.manager_recommendation, cr.manager_reason, cr.manager_evaluated_at,
    cr.proposed_signed_salary, cr.proposed_insurance_salary,
    cr.proposed_allowances_json, cr.proposed_changes_json,
    cr.new_contract_id, cr.completed_at,
    DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS case_updated_at,
    c.id AS contract_id, c.contract_code, c.contract_type,
    DATE_FORMAT(c.start_date, '%Y-%m-%d') AS contract_start_date,
    DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date,
    c.status AS contract_status, c.note AS contract_note,
    e.id AS employee_id, e.employee_code, e.full_name,
    e.manager_id, e.department_id, e.position_id, e.work_status,
    cr.manager_employee_id_snapshot,
    mgr.employee_code AS manager_code, mgr.full_name AS manager_name,
    mu.id AS manager_user_id, mu.username AS manager_username,
    d.name AS department_name,
    COALESCE(p.position_name, p.name, p.title) AS position_name
  FROM contract_renewals cr
  INNER JOIN contracts c ON c.id = cr.old_contract_id
  INNER JOIN employees e ON e.id = cr.employee_id
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN positions p ON p.id = e.position_id
  LEFT JOIN employees mgr ON mgr.id = COALESCE(cr.manager_employee_id_snapshot, e.manager_id)
  LEFT JOIN users mu ON mu.employee_id = mgr.id AND mu.is_active = 1
  WHERE cr.id = ?
  LIMIT 1
`;

const CONTRACT_CONTEXT_SQL = `
  SELECT
    cr.id AS case_id, cr.case_code, cr.status AS case_status,
    cr.current_stage, cr.proposal_status, cr.cb_review_status, cr.approval_status,
    cr.draft_status, cr.employee_review_status, cr.sign_status,
    cr.completion_status, cr.result_code, cr.closed_reason, cr.employee_intent,
    cr.employee_intent_note, cr.employee_responded_at,
    cr.response_due_at,
    cr.manager_recommendation, cr.manager_reason,
    cr.manager_evaluated_at, cr.proposed_signed_salary,
    cr.proposed_insurance_salary, cr.proposed_allowances_json,
    cr.proposed_changes_json, cr.new_contract_id,
    cr.completed_at, DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS case_updated_at,
    c.id AS contract_id, c.contract_code, c.contract_type,
    DATE_FORMAT(c.start_date, '%Y-%m-%d') AS contract_start_date,
    DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date,
    c.status AS contract_status, c.note AS contract_note,
    e.id AS employee_id, e.employee_code, e.full_name,
    e.manager_id, e.department_id, e.position_id, e.work_status,
    cr.manager_employee_id_snapshot,
    mgr.employee_code AS manager_code, mgr.full_name AS manager_name,
    mu.id AS manager_user_id, mu.username AS manager_username,
    d.name AS department_name,
    COALESCE(p.position_name, p.name, p.title) AS position_name
  FROM contracts c
  INNER JOIN employees e ON e.id = c.employee_id
  LEFT JOIN (SELECT * FROM contract_renewals WHERE old_contract_id = ? ORDER BY created_at DESC, id DESC LIMIT 1) cr ON cr.old_contract_id = c.id
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN positions p ON p.id = e.position_id
  LEFT JOIN employees mgr ON mgr.id = COALESCE(cr.manager_employee_id_snapshot, e.manager_id)
  LEFT JOIN users mu ON mu.employee_id = mgr.id AND mu.is_active = 1
  WHERE c.id = ?
  LIMIT 1
`;

export const loadDetailContext = async (params = {}) => {
  const caseId = params.case_id ? parseDetailId(params.case_id, "Mã hồ sơ") : null;
  const contractId = params.contract_id
    ? parseDetailId(params.contract_id, "Mã hợp đồng")
    : null;
  const employeeId = params.employee_id
    ? parseDetailId(params.employee_id, "Mã nhân viên")
    : null;
  if (!caseId && !contractId) {
    throw fail("Thiếu mã hồ sơ hoặc mã hợp đồng để xem chi tiết.", 400);
  }
  let rows;
  try {
    [rows] = await db.query(
      caseId ? CASE_CONTEXT_SQL : CONTRACT_CONTEXT_SQL,
      caseId ? [caseId] : [contractId, contractId],
    );
  } catch (error) {
    if (isSchemaMissingError(error)) {
      throw fail("Chưa có schema dữ liệu cần thiết để xem chi tiết hồ sơ.", 503);
    }
    throw error;
  }
  const row = rows[0];
  if (!row) throw fail("Không tìm thấy hồ sơ/hợp đồng tái ký.", 404);
  if (contractId && Number(row.contract_id) !== contractId) {
    throw fail("Hồ sơ tái ký không khớp hợp đồng đã chọn.", 409);
  }
  if (employeeId && Number(row.employee_id) !== employeeId) {
    throw fail("Hợp đồng không thuộc nhân viên đã chọn.", 409);
  }
  return {
    caseId: row.case_id ? Number(row.case_id) : null,
    contractId: Number(row.contract_id),
    employeeId: Number(row.employee_id),
    case: row,
    employee: row,
    contract: row,
  };
};

const FULL_EMPLOYEE_SQL = `
  SELECT e.id AS employee_id, e.employee_code, e.full_name, e.gender,
         DATE_FORMAT(e.dob, '%Y-%m-%d') AS dob, e.phone, e.email, e.address,
         e.citizen_id, e.tax_code, e.bank_account, e.bank_name,
         DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS hire_date,
         DATE_FORMAT(e.resign_date, '%Y-%m-%d') AS resign_date,
         e.work_status, e.dependents_count,
          COALESCE(d.department_name, d.name) AS department_name,
          COALESCE(p.position_name, p.name, p.title) AS position_name,
          mgr.employee_code AS manager_code,
          mgr.full_name AS manager_name,
          p.grade_level, p.job_description
     FROM employees e
     LEFT JOIN departments d ON d.id = e.department_id
     LEFT JOIN positions p ON p.id = e.position_id
     LEFT JOIN employees mgr ON mgr.id = e.manager_id
   WHERE e.id = ?
   LIMIT 1
`;

const parseJson = (value) => {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

export const buildEmployeeSection = async (context, permissions) => {
  if (!permissions.view_full_profile) {
    return section(
      [
        {
          employee_id: context.employeeId,
          employee_code: context.employee.employee_code,
          full_name: context.employee.full_name,
          department_name: context.employee.department_name,
          position_name: context.employee.position_name,
          work_status: context.employee.work_status,
        },
      ],
      "employees / departments / positions",
    );
  }
  return safeRead(
    FULL_EMPLOYEE_SQL,
    [context.employeeId],
    "employees / departments / positions",
    true,
  );
};

export const buildContractSection = (context) => {
  const row = context.contract;
  return section(
    [
      {
        contract_id: context.contractId,
        contract_code: row.contract_code,
        contract_type: row.contract_type,
        start_date: row.contract_start_date,
        end_date: row.contract_end_date,
        status: row.contract_status,
        note: row.contract_note,
      },
    ],
    "contracts",
    context.case.case_updated_at || null,
  );
};

export const buildFilesSection = async (context, permissions) =>
  safeRead(
    `SELECT id, file_name, file_category, file_group_code, version_no,
            is_current, created_at
       FROM contract_files
      WHERE contract_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT 20`,
    [context.contractId],
    "contract_files (hợp đồng/phụ lục)",
    permissions.view_files,
  );

export const buildCompensationSection = async (context, permissions) => {
  if (!permissions.view_salary) return unavailable();
  try {
    const [rows] = await db.query(
      `SELECT e.base_salary, e.insurance_salary, e.meal_fuel_allowance,
              p.position_allowance, c.signed_salary, c.insurance_salary,
              cr.proposed_signed_salary, cr.proposed_insurance_salary,
              cr.proposed_allowances_json, cr.proposed_changes_json,
              DATE_FORMAT(GREATEST(
                COALESCE(e.updated_at, c.updated_at),
                COALESCE(cr.updated_at, c.updated_at)
              ), '%Y-%m-%d %H:%i:%s') AS updated_at
         FROM employees e
         LEFT JOIN positions p ON p.id = e.position_id
         LEFT JOIN contracts c ON c.id = ?
         LEFT JOIN contract_renewals cr ON cr.id = ?
        WHERE e.id = ?
        LIMIT 1`,
      [context.contractId, context.caseId, context.employeeId],
    );
    const row = rows[0] || {};
    return section(
      [
        {
          salary: row.base_salary ?? null,
          insurance_salary: row.insurance_salary ?? null,
          meal_fuel_allowance: row.meal_fuel_allowance ?? null,
          position_allowance: row.position_allowance ?? null,
          contract_signed_salary: row.signed_salary ?? null,
          contract_insurance_salary: row.insurance_salary ?? null,
          proposed_signed_salary: row.proposed_signed_salary ?? null,
          proposed_insurance_salary: row.proposed_insurance_salary ?? null,
          proposed_allowances: parseJson(row.proposed_allowances_json),
          proposed_changes: parseJson(row.proposed_changes_json),
          additional_amounts: null,
        },
      ],
      "employees / positions / contracts / contract_renewals",
      row.updated_at || null,
    );
  } catch (error) {
    if (isSchemaMissingError(error)) return unavailable();
    throw error;
  }
};

export const buildChangeHistorySection = async (context, permissions) => {
  const contractHistory = await safeRead(
    `SELECT 'SUBMISSION' AS kind, status, note,
            DATE_FORMAT(submitted_at, '%Y-%m-%d %H:%i:%s') AS occurred_at
       FROM contract_submission_history
      WHERE contract_id = ?
      UNION ALL
     SELECT 'APPROVAL' AS kind, action AS status, note,
            DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS occurred_at
       FROM contract_approval_logs
      WHERE contract_id = ?
      ORDER BY occurred_at DESC
      LIMIT 20`,
    [context.contractId, context.contractId],
    "contract_submission_history / contract_approval_logs",
  );
  const salaryHistory = await safeRead(
    `SELECT wh.action_type, wh.decision_code, wh.old_salary, wh.new_salary,
            DATE_FORMAT(wh.effective_date, '%Y-%m-%d') AS effective_date,
            wh.note,
            COALESCE(tp.position_name, tp.name, tp.title) AS to_position_title
       FROM work_histories wh
       LEFT JOIN positions tp ON tp.id = wh.to_position_id
      WHERE wh.employee_id = ?
      ORDER BY wh.effective_date DESC, wh.id DESC
      LIMIT 20`,
    [context.employeeId],
    "work_histories",
    permissions.view_salary,
  );
  return {
    available: contractHistory.available || salaryHistory.available,
    contract_changes: contractHistory,
    salary_changes: salaryHistory,
    source: "contract_submission_history / contract_approval_logs / work_histories",
    updated_at: contractHistory.updated_at || salaryHistory.updated_at || null,
    message: null,
  };
};

export const parseRenewalValue = parseJson;
