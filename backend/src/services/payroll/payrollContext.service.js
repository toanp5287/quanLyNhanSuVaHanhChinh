import { loadPayrollLawConfig } from "./payrollLawConfig.service.js";

const validateMonth = (value) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || "")))
    throw Object.assign(new Error("Kỳ lương không hợp lệ (YYYY-MM)"), {
      status: 400,
      code: "INVALID_MONTH",
    });
  return value;
};

const parseJson = (value, fallback = null) => {
  if (value == null || value === "") return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const normalizeType = (value) => String(value ?? "").trim().toUpperCase();

export const loadPayrollContext = async (executor, employeeId, month) => {
  const period = validateMonth(month);
  const monthStart = `${period}-01`;
  const [law, employeeResult, contractResult, dependentResult] = await Promise.all([
    loadPayrollLawConfig(executor, period),
    executor.query(
      `SELECT insurance_region, meal_cash_allowance, fuel_allowance, other_allowance
         FROM employees WHERE id = ? LIMIT 1`,
      [employeeId],
    ),
    executor.query(
      `SELECT contract_code, contract_type, status, approval_status,
              DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
              payroll_withholding_exempt
         FROM contracts
        WHERE employee_id = ?
          AND COALESCE(status, 'ACTIVE') NOT IN ('DRAFT', 'REJECTED', 'TERMINATED')
          AND start_date <= LAST_DAY(?)
          AND (end_date IS NULL OR end_date >= ?)
        ORDER BY
          CASE WHEN status IN ('ACTIVE', 'EXPIRING_SOON') THEN 0 ELSE 1 END,
          CASE WHEN approval_status IN ('SIGNED', 'APPROVED') THEN 0 ELSE 1 END,
          start_date DESC, id DESC
        LIMIT 1`,
      [employeeId, monthStart, monthStart],
    ),
    executor.query(
      `SELECT id, full_name, relationship,
              DATE_FORMAT(deduction_start, '%Y-%m-%d') AS deduction_start,
              DATE_FORMAT(deduction_end, '%Y-%m-%d') AS deduction_end
         FROM dependents
        WHERE employee_id = ?
          AND UPPER(COALESCE(status, 'ACTIVE')) = 'ACTIVE'
          AND deduction_start IS NOT NULL
          AND deduction_start <= LAST_DAY(?)
          AND (deduction_end IS NULL OR deduction_end >= ?)
        ORDER BY id`,
      [employeeId, monthStart, monthStart],
    ),
  ]);

  const extractRows = (result) =>
    Array.isArray(result?.[0]) ? result[0] : Array.isArray(result) ? result : [];

  const employeeRows = extractRows(employeeResult);
  const contractRows = extractRows(contractResult);
  const dependentRows = extractRows(dependentResult);

  const employee = employeeRows[0] || {};
  const contract = contractRows[0] || null;
  const dependents = dependentRows.map((row) => ({
    id: row.id,
    full_name: row.full_name,
    relationship: row.relationship,
    deduction_start: row.deduction_start,
    deduction_end: row.deduction_end,
  }));

  return {
    month: period,
    law,
    lawPayload: {
      effectiveFrom: law.effectiveFrom || null,
      socialHealthCap: law.socialHealthCap,
      probationTaxThreshold: law.probationTaxThreshold,
      mealCashExemptLimit: law.mealCashExemptLimit,
      regions: law.regions,
      taxBrackets: law.taxBrackets,
    },
    contract,
    sourceContractType: normalizeType(contract?.contract_type),
    withholdingExempt: Boolean(contract?.payroll_withholding_exempt),
    dependentsCount: dependents.length,
    dependents,
    insuranceRegion: normalizeType(employee.insurance_region) || law.defaultRegion || "I",
    mealCashAllowance: Number(employee.meal_cash_allowance ?? 0),
    fuelAllowance: Number(employee.fuel_allowance ?? 0),
    otherAllowance: Number(employee.other_allowance ?? 0),
  };
};

export const serializePayrollContext = (context) => {
  const { law, lawPayload, ...rest } = context;
  return {
    ...rest,
    law,
    lawPayload: lawPayload || (law ? parseJson(law) : null),
  };
};
