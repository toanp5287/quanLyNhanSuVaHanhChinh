import { canViewSalary } from "./helper.js";

export const CONTRACT_STATUS_RANK = {
  ACTIVE: 1,
  EXPIRING_SOON: 2,
  EXPIRED: 3,
  TERMINATED: 4,
  CANCELLED: 6,
  REJECTED: 6,
  SUPERSEDED: 6,
};

const statusRankOf = (status) =>
  CONTRACT_STATUS_RANK[String(status || "").toUpperCase()] ?? 5;

const toPositiveInt = (value) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

export const pickCurrentContract = (contracts = []) => {
  if (!Array.isArray(contracts) || !contracts.length) return null;
  const sorted = [...contracts].sort((a, b) => {
    const rankDiff = statusRankOf(a?.status) - statusRankOf(b?.status);
    if (rankDiff !== 0) return rankDiff;
    const dateDiff = String(b?.start_date || "").localeCompare(
      String(a?.start_date || ""),
    );
    if (dateDiff !== 0) return dateDiff;
    return Number(b?.id || 0) - Number(a?.id || 0);
  });
  return sorted[0] || null;
};

export const sanitizeContractForUser = (contract, user) => {
  if (!contract) return null;
  if (canViewSalary(user)) {
    return { ...contract };
  }
  return {
    ...contract,
    signed_salary: null,
    insurance_salary: null,
  };
};

export const selectEmployeeContractSummary = async (
  executor,
  employeeId,
  user,
) => {
  const empId = toPositiveInt(employeeId);
  if (!empId || !executor) {
    return { current_contract: null, contracts: [] };
  }

  try {
    const [rows] = await executor.query(
      `SELECT id, contract_code, contract_type, status, approval_status,
              DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
              DATE_FORMAT(effective_date, '%Y-%m-%d') AS effective_date,
              signed_salary, insurance_salary, signed_at,
              actual_end_reason, actual_end_at
         FROM contracts
        WHERE employee_id = ?
        ORDER BY CASE status
            WHEN 'ACTIVE' THEN 1
            WHEN 'EXPIRING_SOON' THEN 2
            WHEN 'EXPIRED' THEN 3
            WHEN 'TERMINATED' THEN 4
            WHEN 'CANCELLED' THEN 6
            WHEN 'REJECTED' THEN 6
            WHEN 'SUPERSEDED' THEN 6
            ELSE 5
          END ASC,
          start_date DESC,
          id DESC
        LIMIT 10`,
      [empId],
    );
    const contracts = (rows || []).map((row) =>
      sanitizeContractForUser(row, user),
    );
    return {
      current_contract: pickCurrentContract(contracts),
      contracts,
    };
  } catch {
    return { current_contract: null, contracts: [] };
  }
};

export const selectEmployeeProfileSummary = async (
  executor,
  employeeId,
  user,
) => {
  const empId = toPositiveInt(employeeId);
  if (!empId || !executor) return null;

  try {
    const [rows] = await executor.query(
      `SELECT e.id, e.employee_code, e.full_name,
              COALESCE(d.department_name, d.name) AS department_name,
              COALESCE(p.position_name, p.name, p.title) AS position_title,
              p.grade_level,
              e.work_status,
              DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS hire_date,
              DATE_FORMAT(e.resign_date, '%Y-%m-%d') AS resign_date,
              e.phone, e.email, e.citizen_id
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN positions p ON p.id = e.position_id
        WHERE e.id = ?
        LIMIT 1`,
      [empId],
    );
    if (!rows.length) return null;
    const profile = { ...rows[0] };
    const roleId = String(user?.role_id || "").toUpperCase();
    if (!["HR_ADMIN", "SUPER_ADMIN"].includes(roleId)) {
      profile.citizen_id = null;
    }
    return profile;
  } catch {
    return null;
  }
};
