import {
  normalizePayrollLawConfig,
  resolveDefaultLawConfig,
} from "./payrollLawConfig.service.js";

export const PAYROLL_CONSTANTS = Object.freeze({
  socialInsuranceRate: 0.08,
  healthInsuranceRate: 0.015,
  unemploymentInsuranceRate: 0.01,
  socialHealthCap: 46800000,
  unemploymentCap: 99200000,
  personalDeduction: 11000000,
  dependentDeduction: 4400000,
  probationTaxRate: 0.1,
  probationTaxThreshold: 2000000,
  mealCashExemptLimit: 730000,
  unpaidInsuranceThreshold: 14,
});

export const TAX_BRACKETS = Object.freeze([
  { from: 0, limit: 5000000, rate: 0.05, deduction: 0, label: "Bậc 1 (5%)" },
  { from: 5000000, limit: 10000000, rate: 0.1, deduction: 250000, label: "Bậc 2 (10%)" },
  { from: 10000000, limit: 18000000, rate: 0.15, deduction: 750000, label: "Bậc 3 (15%)" },
  { from: 18000000, limit: 32000000, rate: 0.2, deduction: 1650000, label: "Bậc 4 (20%)" },
  { from: 32000000, limit: 52000000, rate: 0.25, deduction: 3250000, label: "Bậc 5 (25%)" },
  { from: 52000000, limit: 80000000, rate: 0.3, deduction: 5850000, label: "Bậc 6 (30%)" },
  { from: 80000000, limit: null, rate: 0.35, deduction: 9850000, label: "Bậc 7 (35%)" },
]);

const ZERO = Object.freeze({ num: 0n, den: 1n });
const ONE = Object.freeze({ num: 1n, den: 1n });
const pow10 = (places) => 10n ** BigInt(places);

const toRational = (value) => {
  if (
    value &&
    typeof value === "object" &&
    typeof value.num === "bigint" &&
    typeof value.den === "bigint"
  )
    return value;
  if (typeof value === "bigint") return { num: value, den: 1n };
  const text = String(value ?? "").trim();
  const match = text.match(/^([+-]?)(\d+)?(?:\.(\d*))?$/);
  if (!match || (!match[2] && !match[3])) return ZERO;
  const whole = match[2] || "0";
  const fraction = match[3] || "";
  const digits = `${whole}${fraction}`;
  let num = digits.length ? BigInt(digits) : 0n;
  if (match[1] === "-") num = -num;
  return { num, den: pow10(fraction.length) };
};

const roundDiv = (num, den) => {
  if (den === 0n) return 0n;
  const negative = num < 0n;
  const absolute = negative ? -num : num;
  const rounded = (absolute * 2n + den) / (2n * den);
  return negative ? -rounded : rounded;
};

const rat = (value) => toRational(value);
const ratMul = (a, b) => ({ num: a.num * b.num, den: a.den * b.den });
const ratDiv = (a, b) => ({ num: a.num * b.den, den: a.den * b.num });
const ratAdd = (a, b) => ({
  num: a.num * b.den + b.num * a.den,
  den: a.den * b.den,
});
const ratSub = (a, b) => ({
  num: a.num * b.den - b.num * a.den,
  den: a.den * b.den,
});
const ratMax = (a, b) =>
  a.num * b.den >= b.num * a.den ? a : b;
const ratMin = (a, b) =>
  a.num * b.den <= b.num * a.den ? a : b;

const money = (value) => {
  const rational = rat(value);
  return roundDiv(rational.num, rational.den);
};

const mulMoney = (amount, rate) => roundDiv(amount * rate.num, rate.den);

const maxMoney = (a, b) => (a > b ? a : b);
const minMoney = (a, b) => (a < b ? a : b);

const toNumber = (value) => Number(value ?? 0);

const roundDecimal = (value, places) => {
  const rational = rat(value);
  const factor = pow10(places);
  return toNumber(roundDiv(rational.num * factor, rational.den)) /
    toNumber(factor);
};

export const roundMoney = (value) => toNumber(money(value));
export const round2 = (value) => roundDecimal(value, 2);

const sumOtherDisciplines = (details = {}) =>
  (Array.isArray(details.otherDisciplines) ? details.otherDisciplines : []).reduce(
    (sum, item) => sum + money(Math.abs(toNumber(item?.amount))),
    0n,
  );

const withPostTaxDeductions = (input = {}, details = {}) => ({
  ...input,
  other_discipline_deduction: toNumber(sumOtherDisciplines(details)),
});

const normalizeText = (value) => String(value ?? "").trim().toUpperCase();

const isShortTermContract = (contract) => {
  if (!contract?.start_date || !contract?.end_date) return false;
  const [year, month, day] = String(contract.start_date)
    .split("-")
    .map(Number);
  if (!year || !month || !day) return false;
  const threeMonthsLater = new Date(Date.UTC(year, month - 1 + 3, day));
  return String(contract.end_date) < threeMonthsLater.toISOString().slice(0, 10);
};

export const resolveContractType = (value, options = {}) => {
  const contract =
    options.contract && typeof options.contract === "object"
      ? options.contract
      : null;
  const raw = normalizeText(contract?.contract_type ?? value);
  if (!raw) return "OFFICIAL";
  const nonOfficialKeywords = [
    "PROBATION",
    "INTERNSHIP",
    "INTERN",
    "THỰC TẬP",
    "THUC TAP",
    "CTV",
    "FREELANCE",
    "PART_TIME",
    "PART-TIME",
    "SHORT_TERM",
  ];
  const nonOfficial =
    nonOfficialKeywords.some((keyword) => raw.includes(keyword)) ||
    isShortTermContract(contract);
  return nonOfficial ? raw : "OFFICIAL";
};

const isOfficialContractType = (contractType) =>
  normalizeText(contractType) === "OFFICIAL";

const resolveLaw = (input = {}) => {
  if (input.law_config || input.lawConfig)
    return normalizePayrollLawConfig(input.law_config || input.lawConfig);
  const month = String(input.payroll_month || "");
  return resolveDefaultLawConfig(
    input.payroll_date || (month ? `${month.slice(0, 7)}-01` : "2026-07-01"),
  );
};

export const progressiveIncomeTax = (assessableIncome, lawConfig = null) => {
  const law = normalizePayrollLawConfig(lawConfig || {});
  const income = maxMoney(0n, money(assessableIncome));
  const brackets = [];
  let cumulativeTax = 0n;
  let applicableDeduction = 0n;
  for (const item of law.taxBrackets) {
    const from = money(item.from);
    const to = item.to == null ? null : money(item.to);
    const upper = to == null ? income : minMoney(income, to);
    const taxable = maxMoney(0n, upper - from);
    const rate = rat(item.rate);
    const tax = mulMoney(taxable, rate);
    brackets.push({
      from: toNumber(from),
      to: to == null ? null : toNumber(to),
      rate: toNumber(item.rate),
      taxable: toNumber(taxable),
      tax: toNumber(tax),
    });
    if (taxable > 0n) {
      applicableDeduction = maxMoney(
        0n,
        mulMoney(from, rate) - cumulativeTax,
      );
    }
    cumulativeTax += tax;
  }
  const applicableIndex = brackets.findLastIndex((item) => item.taxable > 0);
  const applicable = brackets[applicableIndex >= 0 ? applicableIndex : 0];
  return {
    tax: toNumber(cumulativeTax),
    bracket: `Bậc ${(applicableIndex >= 0 ? applicableIndex : 0) + 1} (${Math.round(applicable.rate * 100)}%)`,
    rate: applicable.rate,
    deduction: toNumber(applicableDeduction),
    brackets,
  };
};

export const calculatePayroll = (input = {}) => {
  const law = resolveLaw(input);
  const contractType = resolveContractType(
    input.contract_type ?? input.work_status,
    {
      contract: input.contract,
      month: input.payroll_month,
    },
  );
  const isOfficial = isOfficialContractType(contractType) || Boolean(input.is_official);
  const withholdingExempt = Boolean(
    input.withholding_exempt ??
      input.contract?.payroll_withholding_exempt ??
      false,
  );

  const baseSalary = money(input.base_salary);
  const insuranceSalary = money(input.insurance_salary);
  const standardR = ratMax(rat(input.standard_days), ZERO);
  const payableR = ratMax(rat(input.total_payable_days), ZERO);
  const clampedPayableR = standardR.num > 0n ? ratMin(payableR, standardR) : ZERO;
  const workRatioR = standardR.num > 0n ? ratDiv(clampedPayableR, standardR) : ZERO;
  const hourlyRateR =
    standardR.num > 0n
      ? ratDiv({ num: baseSalary, den: 1n }, ratMul(standardR, rat(8)))
      : ZERO;

  const unpaidDays = roundDecimal(
    ratMax(ratSub(standardR, clampedPayableR), ZERO),
    2,
  );
  const workdaySalary =
    standardR.num > 0n ? mulMoney(baseSalary, workRatioR) : 0n;

  const ot150R = ratMax(rat(input.ot_hours_150), ZERO);
  const ot200R = ratMax(rat(input.ot_hours_200), ZERO);
  const ot300R = ratMax(rat(input.ot_hours_300), ZERO);
  const calculateOtPay = (hoursR, multiplier) =>
    roundDiv(
      hourlyRateR.num * hoursR.num * BigInt(Math.round(multiplier * 100)),
      hourlyRateR.den * hoursR.den * 100n,
    );
  const ot150Amount = calculateOtPay(ot150R, 1.5);
  const ot200Amount = calculateOtPay(ot200R, 2);
  const ot300Amount = calculateOtPay(ot300R, 3);
  const otPayTotal = ot150Amount + ot200Amount + ot300Amount;
  const otNonTaxHours = ratAdd(
    ratAdd(ratMul(ot150R, rat(0.5)), ratMul(ot200R, rat(1))),
    ratMul(ot300R, rat(2)),
  );
  const otNonTax = roundDiv(
    hourlyRateR.num * otNonTaxHours.num,
    hourlyRateR.den * otNonTaxHours.den,
  );
  const nightHoursR = ratMax(rat(input.night_hours), ZERO);
  const nightPayRateR = rat(law.nightPayRate ?? 0.3);
  const nightPay = roundDiv(
    hourlyRateR.num * nightHoursR.num * nightPayRateR.num,
    hourlyRateR.den * nightHoursR.den * nightPayRateR.den,
  );
  const otNonTaxWithNight = otNonTax + nightPay;

  const legacyMealFuel = money(input.meal_fuel_allowance);
  const mealCashAllowance =
    input.meal_cash_allowance != null
      ? money(input.meal_cash_allowance)
      : legacyMealFuel;
  const fuelAllowance =
    input.fuel_allowance != null ? money(input.fuel_allowance) : 0n;
  const positionAllowance = money(input.position_allowance);
  const otherAllowance = money(input.other_allowance);
  const bonus = money(input.bonus);
  const latePenalty = money(input.late_penalty);
  const otherDisciplineDeduction = money(input.other_discipline_deduction);

  const actualMealCash = mulMoney(mealCashAllowance, workRatioR);
  const actualFuel = mulMoney(fuelAllowance, workRatioR);
  const actualPosition = mulMoney(positionAllowance, workRatioR);
  const actualOther = mulMoney(otherAllowance, workRatioR);
  const mealExemptLimit =
    law.mealCashExemptLimit == null ? null : money(law.mealCashExemptLimit);
  const mealExempt = mealExemptLimit == null
    ? actualMealCash
    : minMoney(actualMealCash, mealExemptLimit);
  const taxableMeal = maxMoney(0n, actualMealCash - mealExempt);

  const grossSalary =
    workdaySalary +
    otPayTotal +
    nightPay +
    actualMealCash +
    actualFuel +
    actualPosition +
    actualOther +
    bonus;

  const insuranceEligible =
    isOfficial && unpaidDays < Number(law.unpaidInsuranceThreshold);
  let insuranceExemptionReason = null;
  if (!isOfficial)
    insuranceExemptionReason = "Không đóng BHXH, BHYT, BHTN theo loại hợp đồng";
  else if (!insuranceEligible)
    insuranceExemptionReason = "Miễn đóng do nghỉ không lương từ 14 ngày";

  const regionKey = normalizeText(input.insurance_region) || law.defaultRegion || "I";
  const regionConfig =
    law.regions?.[regionKey] ||
    law.regions?.I || { minWage: 0, unemploymentCap: law.unemploymentCap };
  const minWage = money(regionConfig.minWage ?? 0);
  const socialHealthCap = money(law.socialHealthCap);
  const unemploymentCap = money(regionConfig.unemploymentCap ?? law.unemploymentCap);
  const clampInsuranceBase = (cap) => {
    let value = insuranceSalary;
    if (value < minWage) value = minWage;
    if (value > cap) value = cap;
    return value;
  };
  const socialHealthBase = clampInsuranceBase(socialHealthCap);
  const unemploymentBase = clampInsuranceBase(unemploymentCap);
  const socialInsurance = insuranceEligible
    ? mulMoney(socialHealthBase, rat(law.socialInsuranceRate))
    : 0n;
  const healthInsurance = insuranceEligible
    ? mulMoney(socialHealthBase, rat(law.healthInsuranceRate))
    : 0n;
  const unemploymentInsurance = insuranceEligible
    ? mulMoney(unemploymentBase, rat(law.unemploymentInsuranceRate))
    : 0n;
  const totalInsurance =
    socialInsurance + healthInsurance + unemploymentInsurance;

  const taxableIncome = maxMoney(
    0n,
    grossSalary - mealExempt - otNonTaxWithNight,
  );
  const dependentsCount = Math.max(0, Math.round(toNumber(input.dependents_count)));
  const assessableIncome = isOfficial
    ? maxMoney(
        0n,
        taxableIncome -
          totalInsurance -
          money(law.personalDeduction) -
          BigInt(dependentsCount) * money(law.dependentDeduction),
      )
    : taxableIncome;

  let taxResult;
  if (isOfficial) {
    taxResult = progressiveIncomeTax(toNumber(assessableIncome), law);
  } else {
    const threshold = money(law.probationTaxThreshold);
    const withholdingTax =
      !withholdingExempt && taxableIncome >= threshold
        ? mulMoney(taxableIncome, rat(law.probationTaxRate))
        : 0n;
    taxResult = {
      tax: toNumber(withholdingTax),
      bracket: withholdingExempt ? "Miễn khấu trừ 10%" : "Khấu trừ 10%",
      rate: toNumber(law.probationTaxRate),
      deduction: 0,
      brackets: [
        {
          from: toNumber(threshold),
          to: null,
          rate: toNumber(law.probationTaxRate),
          taxable: toNumber(taxableIncome),
          tax: toNumber(withholdingTax),
        },
      ],
    };
  }

  const personalIncomeTax = money(taxResult.tax);
  const netSalary =
    grossSalary -
    totalInsurance -
    personalIncomeTax -
    latePenalty -
    otherDisciplineDeduction;
  const totalDeductions =
    totalInsurance + personalIncomeTax + latePenalty + otherDisciplineDeduction;

  return {
    version: 3,
    engine: "VN_SINGLE_SOURCE_BIGINT_VND",
    law_config: law,
    law_effective_from: law.effectiveFrom || law.effective_from || null,
    payroll_month: input.payroll_month || null,
    contract_type: contractType,
    source_contract_type:
      input.source_contract_type || normalizeText(input.contract?.contract_type) || contractType,
    tax_category: isOfficial
      ? "OFFICIAL"
      : withholdingExempt
        ? "EXEMPT"
        : "WITHHOLDING",
    is_official: isOfficial,
    withholding_exempt: withholdingExempt,
    insurance_region: regionKey,
    base_salary: toNumber(baseSalary),
    insurance_salary: toNumber(insuranceSalary),
    insurance_base_salary: toNumber(insuranceEligible ? socialHealthBase : 0n),
    unemployment_insurance_base: toNumber(insuranceEligible ? unemploymentBase : 0n),
    standard_days: roundDecimal(standardR, 2),
    total_payable_days: roundDecimal(clampedPayableR, 2),
    unpaid_days: unpaidDays,
    work_ratio: roundDecimal(workRatioR, 4),
    hourly_rate: roundDecimal(hourlyRateR, 2),
    dependents_count: dependentsCount,
    meal_cash_allowance: toNumber(mealCashAllowance),
    fuel_allowance: toNumber(fuelAllowance),
    meal_fuel_allowance: toNumber(mealCashAllowance + fuelAllowance),
    meal_cash_exempt_limit:
      mealExemptLimit == null ? null : toNumber(mealExemptLimit),
    actual_meal_cash_allowance: toNumber(actualMealCash),
    meal_exempt_allowance: toNumber(mealExempt),
    taxable_meal_allowance: toNumber(taxableMeal),
    actual_fuel_allowance: toNumber(actualFuel),
    position_allowance: toNumber(positionAllowance),
    actual_position_allowance: toNumber(actualPosition),
    other_allowance: toNumber(otherAllowance),
    actual_other_allowance: toNumber(actualOther),
    bonus: toNumber(bonus),
    workday_salary: toNumber(workdaySalary),
    ot_hours_150: roundDecimal(ot150R, 2),
    ot_hours_200: roundDecimal(ot200R, 2),
    ot_hours_300: roundDecimal(ot300R, 2),
    ot_pay_150: toNumber(ot150Amount),
    ot_pay_200: toNumber(ot200Amount),
    ot_pay_300: toNumber(ot300Amount),
    ot_pay_total: toNumber(otPayTotal),
    ot_non_tax: toNumber(otNonTaxWithNight),
    night_hours: roundDecimal(nightHoursR, 2),
    night_pay: toNumber(nightPay),
    night_pay_non_tax: toNumber(nightPay),
    gross_salary: toNumber(grossSalary),
    insurance_eligible: insuranceEligible,
    insurance_exemption_reason: insuranceExemptionReason,
    social_insurance: toNumber(socialInsurance),
    health_insurance: toNumber(healthInsurance),
    unemployment_insurance: toNumber(unemploymentInsurance),
    total_insurance: toNumber(totalInsurance),
    taxable_income: toNumber(taxableIncome),
    assessable_income: toNumber(assessableIncome),
    tax_bracket: taxResult.bracket,
    tax_rate: taxResult.rate,
    tax_brackets: taxResult.brackets,
    tax_deduction: taxResult.deduction,
    personal_income_tax: toNumber(personalIncomeTax),
    late_penalty: toNumber(latePenalty),
    other_discipline_deduction: toNumber(otherDisciplineDeduction),
    total_deductions: toNumber(totalDeductions),
    estimated_net_salary: toNumber(netSalary),
  };
};

const buildBreakdownFromResult = (result, details = {}) => {
  const bonuses = Array.isArray(details.bonuses) ? details.bonuses : [];
  const otherDisciplines = Array.isArray(details.otherDisciplines)
    ? details.otherDisciplines
    : [];
  const penaltyItems = Array.isArray(details.penaltyItems) ? details.penaltyItems : [];
  const workdayCutDays = Array.isArray(details.workdayCutDays)
    ? details.workdayCutDays
    : [];
  const bonusTotal = bonuses.length
    ? bonuses.reduce((sum, item) => sum + money(item.amount), 0n)
    : money(result.bonus);
  const allowanceRows = [
    {
      name: "Phụ cấp ăn ca",
      amount: result.meal_cash_allowance,
      actual_amount: result.actual_meal_cash_allowance,
      exempt_amount: result.meal_exempt_allowance,
      taxable_amount: result.taxable_meal_allowance,
    },
    {
      name: "Phụ cấp xăng xe",
      amount: result.fuel_allowance,
      actual_amount: result.actual_fuel_allowance,
    },
    {
      name: "Phụ cấp chức vụ",
      amount: result.position_allowance,
      actual_amount: result.actual_position_allowance,
    },
    {
      name: "Phụ cấp khác",
      amount: result.other_allowance,
      actual_amount: result.actual_other_allowance,
    },
  ].filter((item) => item.amount > 0);

  return {
    ...result,
    formula: "VN_SINGLE_SOURCE_V3",
    standard_workdays: result.standard_days,
    actual_workdays: round2(details.actualWorkdays),
    payable_workdays: result.total_payable_days,
    earnings: {
      workday_salary: result.workday_salary,
      ot_pay: {
        ot_150: { hours: result.ot_hours_150, amount: result.ot_pay_150 },
        ot_200: { hours: result.ot_hours_200, amount: result.ot_pay_200 },
        ot_300: { hours: result.ot_hours_300, amount: result.ot_pay_300 },
        total: result.ot_pay_total,
        non_tax: result.ot_non_tax,
      },
      night_pay: {
        hours: result.night_hours,
        rate: 0.3,
        amount: result.night_pay,
        non_tax: result.night_pay_non_tax,
      },
      ot_pay_total: result.ot_pay_total,
      ot_non_tax: result.ot_non_tax,
      allowances: allowanceRows,
      actual_allowance_total:
        result.actual_meal_cash_allowance +
        result.actual_fuel_allowance +
        result.actual_position_allowance +
        result.actual_other_allowance,
      bonuses,
      bonus_total: toNumber(bonusTotal),
      total_earnings: result.gross_salary,
      gross_salary: result.gross_salary,
    },
    insurance: {
      contract_type: result.source_contract_type || result.contract_type,
      tax_category: result.tax_category,
      region: result.insurance_region,
      base_salary: result.insurance_base_salary,
      eligible: result.insurance_eligible,
      exemption_reason: result.insurance_exemption_reason,
      social_insurance: result.social_insurance,
      health_insurance: result.health_insurance,
      unemployment_insurance: result.unemployment_insurance,
      total: result.total_insurance,
    },
    tax: {
      taxable_income: result.taxable_income,
      personal_deduction: result.law_config.personalDeduction,
      dependent_count: result.dependents_count,
      dependent_deduction:
        result.dependents_count * result.law_config.dependentDeduction,
      assessable_income: result.assessable_income,
      bracket: result.tax_bracket,
      rate: result.tax_rate,
      deduction: result.tax_deduction,
      brackets: result.tax_brackets,
      meal_exempt: result.meal_exempt_allowance,
      meal_taxable: result.taxable_meal_allowance,
      withholding_exempt: result.withholding_exempt,
      personal_income_tax: result.personal_income_tax,
    },
    law: {
      effective_from: result.law_effective_from,
      meal_cash_exempt_limit: result.meal_cash_exempt_limit,
      insurance_region: result.insurance_region,
      insurance_base_salary: result.insurance_base_salary,
      social_health_cap: result.law_config.socialHealthCap,
    },
    deductions: {
      late_penalty: {
        total: result.late_penalty,
        count: penaltyItems.length,
        items: penaltyItems,
      },
      workday_cut_days: workdayCutDays,
      other_disciplines: otherDisciplines,
      other_disciplines_total: result.other_discipline_deduction,
      insurance_and_tax: result.total_insurance + result.personal_income_tax,
      total_deductions: result.total_deductions,
    },
    estimated_net_salary: result.estimated_net_salary,
  };
};

export const buildPayrollBreakdown = (input = {}, details = {}) =>
  buildBreakdownFromResult(
    calculatePayroll(withPostTaxDeductions(input, details)),
    details,
  );

export const buildPayrollCalculation = (input = {}, details = {}) => {
  const result = calculatePayroll(withPostTaxDeductions(input, details));
  const breakdown = buildBreakdownFromResult(result, details);
  const output = {
    employee_code: input.employee_code || null,
    full_name: input.full_name || null,
    workday_salary: result.workday_salary,
    ot_pay_total: result.ot_pay_total,
    ot_non_tax: result.ot_non_tax,
    night_pay: result.night_pay,
    gross_salary: result.gross_salary,
    social_insurance: result.social_insurance,
    health_insurance: result.health_insurance,
    unemployment_insurance: result.unemployment_insurance,
    taxable_income: result.taxable_income,
    assessable_income: result.assessable_income,
    personal_income_tax: result.personal_income_tax,
    late_penalty: result.late_penalty,
    net_salary: result.estimated_net_salary,
  };
  return { input, result, breakdown, output };
};
