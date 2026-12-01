import assert from "node:assert/strict";
import test from "node:test";
import { buildPayrollCalculation } from "../src/services/payroll/payrollFormula.service.js";
import { loadPayrollContext } from "../src/services/payroll/payrollContext.service.js";
import {
  resolveDefaultLawConfig,
  resolveLawConfigForMonth,
} from "../src/services/payroll/payrollLawConfig.service.js";

const MONTH = "2026-11";

const close = (actual, expected, tolerance = 1) => {
  assert.ok(
    Math.abs(Number(actual) - expected) <= tolerance,
    `expected ${expected}, got ${actual}`,
  );
};

const calculate = (overrides = {}, details = {}) => {
  const input = {
    law_config: resolveLawConfigForMonth(overrides.payroll_month || MONTH),
    payroll_month: MONTH,
    insurance_region: "I",
    standard_days: 22,
    total_payable_days: 22,
    contract_type: "OFFICIAL",
    base_salary: 0,
    insurance_salary: 0,
    ...overrides,
  };
  return buildPayrollCalculation(input, {
    actualWorkdays: 22,
    bonuses: [],
    penaltyItems: [],
    workdayCutDays: [],
    otherDisciplines: [],
    ...details,
  });
};

test("cấu hình luật VN hiện hành: 7 bậc, giảm trừ 11tr/4.4tr, trần BH 46.8tr/99.2tr, ăn trưa 730k, ngưỡng 10% là 2tr", () => {
  for (const date of ["2026-06-30", "2026-07-01"]) {
    const cfg = resolveDefaultLawConfig(date);
    assert.equal(cfg.socialHealthCap, 46800000);
    assert.equal(cfg.unemploymentCap, 99200000);
    assert.equal(cfg.probationTaxThreshold, 2000000);
    assert.equal(cfg.mealCashExemptLimit, 730000);
    assert.equal(cfg.personalDeduction, 11000000);
    assert.equal(cfg.dependentDeduction, 4400000);
    assert.equal(cfg.taxBrackets.length, 7);
    assert.equal(cfg.regions.I.minWage, 4960000);
    assert.equal(cfg.regions.I.unemploymentCap, 99200000);
  }
});

test("Audit Test Case 1: Thử việc lương 10tr, HĐ 2 tháng -> không BHXH, thuế 1.000.000đ, Net 9.000.000đ", () => {
  const { result } = calculate({
    base_salary: 10000000,
    insurance_salary: 10000000,
    contract: {
      contract_type: "PROBATION",
      start_date: "2026-10-01",
      end_date: "2026-11-30",
    },
  });
  assert.equal(result.is_official, false);
  assert.equal(result.tax_category, "WITHHOLDING");
  assert.equal(result.insurance_base_salary, 0);
  assert.equal(result.total_insurance, 0);
  assert.equal(result.taxable_income, 10000000);
  assert.equal(result.personal_income_tax, 1000000);
  assert.equal(result.estimated_net_salary, 9000000);
});

test("Audit Test Case 1b: Thử việc có phụ cấp ăn trưa miễn thuế 730k -> thuế 10% tính trên taxableIncome (không đánh lên phần miễn thuế)", () => {
  const { result } = calculate({
    base_salary: 10000000,
    insurance_salary: 10000000,
    meal_cash_allowance: 730000,
    contract_type: "PROBATION",
  });
  assert.equal(result.gross_salary, 10730000);
  assert.equal(result.meal_exempt_allowance, 730000);
  assert.equal(result.taxable_income, 10000000);
  assert.equal(result.personal_income_tax, 1000000);
  assert.equal(result.estimated_net_salary, 9730000);
});

test("Audit Test Case 2: Chính thức 35tr, OT 150% tổng 3tr, ăn trưa 730k, 2 NPT -> miễn 1tr OT + 730k ăn trưa, PIT 1.278.750đ (Bậc 3 - 15%)", () => {
  // base_salary = 35,000,000, standard_days = 22 => hourlyRate = 35,000,000 / 176
  // ot_hours_150 = 352 / 35 => OT 150% = 3,000,000đ chính xác, phần miễn thuế (50% gốc) = 1,000,000đ chính xác
  const { result } = calculate({
    base_salary: 35000000,
    insurance_salary: 35000000,
    meal_cash_allowance: 730000,
    ot_hours_150: 352 / 35,
    dependents_count: 2,
  });
  assert.equal(result.ot_pay_150, 3000000);
  assert.equal(result.ot_non_tax, 1000000);
  assert.equal(result.meal_exempt_allowance, 730000);
  assert.equal(result.taxable_meal_allowance, 0);
  assert.equal(result.gross_salary, 38730000);
  assert.equal(result.taxable_income, 37000000);
  assert.equal(result.total_insurance, 3675000);
  assert.equal(result.law_config.personalDeduction, 11000000);
  assert.equal(result.law_config.dependentDeduction * result.dependents_count, 8800000);
  assert.equal(result.assessable_income, 13525000);
  assert.equal(result.personal_income_tax, 1278750);
  assert.equal(result.tax_bracket, "Bậc 3 (15%)");
  assert.equal(result.tax_rate, 0.15);
  assert.equal(result.tax_deduction, 750000);
  assert.equal(result.estimated_net_salary, 33776250);
});

test("Audit Test Case 3: Lương kịch trần BH 60tr, 1 NPT -> trần BHXH/BHYT 46.8tr, BH 5.046.000đ, PIT 6.638.500đ (Bậc 5 - 25%)", () => {
  const { result } = calculate({
    base_salary: 60000000,
    insurance_salary: 60000000,
    dependents_count: 1,
  });
  assert.equal(result.insurance_base_salary, 46800000);
  assert.equal(result.social_insurance, 3744000);
  assert.equal(result.health_insurance, 702000);
  assert.equal(result.unemployment_insurance, 600000);
  assert.equal(result.total_insurance, 5046000);
  assert.equal(result.assessable_income, 39554000);
  assert.equal(result.personal_income_tax, 6638500);
  assert.equal(result.tax_bracket, "Bậc 5 (25%)");
  assert.equal(result.estimated_net_salary, 48315500);
});

test("ca 1: chính thức 4 triệu áp sàn lương tối thiểu Vùng I (4.960.000đ)", () => {
  const { result } = calculate({
    base_salary: 4000000,
    insurance_salary: 4000000,
  });
  assert.equal(result.insurance_base_salary, 4960000);
  assert.equal(result.social_insurance, 396800);
  assert.equal(result.health_insurance, 74400);
  assert.equal(result.unemployment_insurance, 49600);
  assert.equal(result.total_insurance, 520800);
  assert.equal(result.personal_income_tax, 0);
  assert.equal(result.estimated_net_salary, 3479200);
});

test("ca 2: chính thức 80 triệu, 2 NPT, BH chặn trần 46.8 triệu và biểu thuế 7 bậc", () => {
  const { result } = calculate({
    base_salary: 80000000,
    insurance_salary: 80000000,
    dependents_count: 2,
  });
  assert.equal(result.insurance_base_salary, 46800000);
  assert.equal(result.social_insurance, 3744000);
  assert.equal(result.health_insurance, 702000);
  assert.equal(result.unemployment_insurance, 800000);
  assert.equal(result.total_insurance, 5246000);
  assert.equal(result.gross_salary, 80000000);
  assert.equal(result.taxable_income, 80000000);
  assert.equal(result.assessable_income, 54954000);
  assert.equal(result.personal_income_tax, 10636200);
  assert.equal(result.tax_bracket, "Bậc 6 (30%)");
  assert.equal(result.estimated_net_salary, 64117800);
  assert.equal(result.tax_brackets.length, 7);
  assert.equal(result.tax_brackets.filter((item) => item.tax > 0).length, 6);
});

test("ca 3: OT150 10h, OT200 5h, ăn ca 1.5 triệu chỉ miễn 730k", () => {
  const { result } = calculate({
    base_salary: 20000000,
    insurance_salary: 20000000,
    meal_cash_allowance: 1500000,
    ot_hours_150: 10,
    ot_hours_200: 5,
  });
  close(result.ot_pay_total, 2840909);
  close(result.ot_non_tax, 1136364);
  close(result.gross_salary, 24340909);
  assert.equal(result.meal_exempt_allowance, 730000);
  assert.equal(result.taxable_meal_allowance, 770000);
  close(result.taxable_income, 22474545);
  close(result.assessable_income, 9374545);
  assert.equal(result.personal_income_tax, 687455);
  assert.equal(result.tax_bracket, "Bậc 2 (10%)");
  assert.equal(result.estimated_net_salary, 21553454);
});

test("ca 4: thử việc 1.9 triệu dưới ngưỡng 2 triệu -> không BH, không thuế", () => {
  const { result } = calculate({
    base_salary: 1900000,
    insurance_salary: 1900000,
    contract_type: "PROBATION",
  });
  assert.equal(result.is_official, false);
  assert.equal(result.tax_category, "WITHHOLDING");
  assert.equal(result.insurance_base_salary, 0);
  assert.equal(result.total_insurance, 0);
  assert.equal(result.personal_income_tax, 0);
  assert.equal(result.estimated_net_salary, 1900000);
});

test("ca 5: thử việc 2 triệu đạt ngưỡng 2 triệu -> không BH, khấu trừ 10%", () => {
  const { result } = calculate({
    base_salary: 2000000,
    insurance_salary: 2000000,
    contract_type: "PROBATION",
  });
  assert.equal(result.tax_category, "WITHHOLDING");
  assert.equal(result.total_insurance, 0);
  assert.equal(result.personal_income_tax, 200000);
  assert.equal(result.estimated_net_salary, 1800000);
});

test("ca 6: chính thức 10 triệu, nghỉ không lương 15 ngày (>= 14 ngày không đóng BH), phạt đi muộn 200k trừ vào Net", () => {
  const { result } = calculate(
    {
      base_salary: 10000000,
      insurance_salary: 10000000,
      total_payable_days: 7,
      late_penalty: 200000,
    },
    { actualWorkdays: 7 },
  );
  assert.equal(result.insurance_base_salary, 0);
  assert.equal(result.total_insurance, 0);
  close(result.gross_salary, 3181818);
  assert.equal(result.personal_income_tax, 0);
  assert.equal(result.estimated_net_salary, 2981818);
});

test("kết quả chốt của Sheet luôn khớp dự kiến của engine (diff = 0)", () => {
  for (const overrides of [
    { base_salary: 4000000, insurance_salary: 4000000 },
    { base_salary: 35000000, insurance_salary: 35000000, meal_cash_allowance: 730000, ot_hours_150: 352 / 35, dependents_count: 2 },
    { base_salary: 60000000, insurance_salary: 60000000, dependents_count: 1 },
    { base_salary: 80000000, insurance_salary: 80000000, dependents_count: 2 },
  ]) {
    const { result, output } = calculate(overrides);
    assert.equal(output.net_salary, result.estimated_net_salary);
    assert.equal(output.net_salary - result.estimated_net_salary, 0);
  }
});

test("miễn thuế khấu trừ (Cam kết 08) và hợp đồng ngắn hạn dưới 3 tháng khấu trừ 10%", () => {
  const exempt = calculate({
    base_salary: 6000000,
    insurance_salary: 6000000,
    contract_type: "PROBATION",
    withholding_exempt: true,
  });
  assert.equal(exempt.result.tax_category, "EXEMPT");
  assert.equal(exempt.result.personal_income_tax, 0);

  const shortTerm = calculate({
    base_salary: 6000000,
    insurance_salary: 6000000,
    contract: {
      contract_type: "FIXED_TERM",
      start_date: "2026-10-01",
      end_date: "2026-11-30",
    },
  });
  assert.equal(shortTerm.result.contract_type, "FIXED_TERM");
  assert.equal(shortTerm.result.is_official, false);
  assert.equal(shortTerm.result.personal_income_tax, 600000);
});

test("loadPayrollContext giải nén đúng tuple [rows, fields] từ mysql2/promise (NPT & loại HĐ)", async () => {
  const createMockExecutor = ({ employeeRows, contractRows, dependentRows }) => ({
    query: async (sql) => {
      const text = String(sql);
      if (text.includes("FROM payroll_law_configs")) {
        return [[], []];
      }
      if (text.includes("FROM employees")) {
        return [employeeRows, [{ name: "insurance_region" }]];
      }
      if (text.includes("FROM contracts")) {
        return [contractRows, [{ name: "contract_type" }]];
      }
      if (text.includes("FROM dependents")) {
        return [dependentRows, [{ name: "id" }]];
      }
      return [[], []];
    },
  });

  // Case A: Nhân viên chính thức có 2 NPT
  const officialCtx = await loadPayrollContext(
    createMockExecutor({
      employeeRows: [
        {
          insurance_region: "II",
          meal_cash_allowance: 730000,
          fuel_allowance: 200000,
          other_allowance: 100000,
        },
      ],
      contractRows: [
        {
          contract_code: "HD-2026-001",
          contract_type: "INDEFINITE",
          status: "ACTIVE",
          approval_status: "SIGNED",
          start_date: "2025-01-01",
          end_date: null,
          payroll_withholding_exempt: 0,
        },
      ],
      dependentRows: [
        { id: 10, full_name: "Nguyễn Văn A", relationship: "CON", deduction_start: "2025-01-01", deduction_end: null },
        { id: 11, full_name: "Nguyễn Thị B", relationship: "CON", deduction_start: "2025-06-01", deduction_end: null },
      ],
    }),
    101,
    "2026-11",
  );

  assert.equal(officialCtx.dependentsCount, 2);
  assert.equal(officialCtx.dependents.length, 2);
  assert.equal(officialCtx.dependents[0].full_name, "Nguyễn Văn A");
  assert.equal(officialCtx.sourceContractType, "INDEFINITE");
  assert.equal(officialCtx.contract?.contract_code, "HD-2026-001");
  assert.equal(officialCtx.insuranceRegion, "II");
  assert.equal(officialCtx.mealCashAllowance, 730000);
  assert.equal(officialCtx.fuelAllowance, 200000);

  // Case B: Nhân viên thử việc 0 NPT (trước khi sửa bug destructuring, dependentsCount bị sai thành 2 vì [rows, fields].length === 2!)
  const probationCtx = await loadPayrollContext(
    createMockExecutor({
      employeeRows: [{ insurance_region: "I", meal_cash_allowance: 0, fuel_allowance: 0, other_allowance: 0 }],
      contractRows: [
        {
          contract_code: "HD-TV-002",
          contract_type: "PROBATION",
          status: "ACTIVE",
          approval_status: "SIGNED",
          start_date: "2026-10-01",
          end_date: "2026-11-30",
          payroll_withholding_exempt: 0,
        },
      ],
      dependentRows: [],
    }),
    102,
    "2026-11",
  );

  assert.equal(probationCtx.dependentsCount, 0);
  assert.equal(probationCtx.dependents.length, 0);
  assert.equal(probationCtx.sourceContractType, "PROBATION");
  assert.equal(probationCtx.contract?.start_date, "2026-10-01");
  assert.equal(probationCtx.contract?.end_date, "2026-11-30");
});
