import assert from "node:assert/strict";
import test from "node:test";
import { calculateNightHours } from "../src/services/diem-danh-nhat-ky-quet-the-phan-ca/diemDanhNhatKyQuetThePhanCa.service.js";
import {
  applyLatePenalty,
  resolvePenaltyUpdateMonth,
} from "../src/services/attendance-policy/attendancePolicy.service.js";
import { assertNoOpenTimesheets } from "../src/utils/monthLock.js";
import { buildPayrollCalculation } from "../src/services/payroll/payrollFormula.service.js";
import { resolveLawConfigForMonth } from "../src/services/payroll/payrollLawConfig.service.js";

const MONTH = "2026-11";
const close = (actual, expected, tolerance = 1) => {
  assert.ok(
    Math.abs(Number(actual) - expected) <= tolerance,
    `expected ${expected}, got ${actual}`,
  );
};

const calculate = (overrides = {}, details = {}) =>
  buildPayrollCalculation(
    {
      law_config: resolveLawConfigForMonth(MONTH),
      payroll_month: MONTH,
      insurance_region: "I",
      standard_days: 22,
      total_payable_days: 22,
      contract_type: "OFFICIAL",
      base_salary: 0,
      insurance_salary: 0,
      ...overrides,
    },
    details,
  );

test("Đợt 2 - ca đêm 10h ngày thường: 8h trong khung 22:00-06:00, phụ cấp +30% miễn thuế", () => {
  const nightHours = calculateNightHours(21 * 60, 31 * 60);
  assert.equal(nightHours, 8);
  const { result, output } = calculate({
    base_salary: 10000000,
    insurance_salary: 10000000,
    night_hours: nightHours,
  });
  assert.equal(result.night_hours, 8);
  close(result.night_pay, 136364);
  assert.equal(output.night_pay, result.night_pay);
  close(result.ot_non_tax, result.night_pay);
  close(result.gross_salary, 10136364);
});

test("Đợt 2 - chặn khóa sổ khi còn bản OPEN", () => {
  assert.equal(assertNoOpenTimesheets(0, MONTH), true);
  assert.throws(
    () => assertNoOpenTimesheets(3, MONTH),
    (error) => error.code === "TIMESHEET_OPEN" && error.status === 409,
  );
});

test("Đợt 2 - miễn phạt đúng tháng cũ đã chốt, không dồn sang kỳ mở", () => {
  assert.equal(
    resolvePenaltyUpdateMonth({
      attendance: { payroll_month_year: "2026-06" },
      workDate: "2026-06-15",
      employeeId: 12,
    }),
    "2026-06",
  );
  assert.equal(
    resolvePenaltyUpdateMonth({
      payrollMonth: "2026-06",
      attendance: { payroll_month_year: "2026-07" },
      workDate: "2026-07-01",
    }),
    "2026-06",
  );
  const earlyOnly = applyLatePenalty({
    lateMinutes: 0,
    earlyLeaveMinutes: 25,
    baseWorkday: 1,
    rules: { early_penalty: { enabled: false, tiers: [] } },
  });
  assert.equal(earlyOnly.penaltyAmount, 0);
  assert.equal(earlyOnly.early_leave_minutes, 25);
});

test("Đợt 2 - kỷ luật khác 500.000đ trừ sau thuế, không làm giảm thu nhập chịu thuế", () => {
  const base = calculate({
    base_salary: 20000000,
    insurance_salary: 20000000,
  });
  const disciplined = calculate(
    {
      base_salary: 20000000,
      insurance_salary: 20000000,
    },
    { otherDisciplines: [{ name: "Kỷ luật khác", amount: 500000 }] },
  );
  assert.equal(disciplined.result.taxable_income, base.result.taxable_income);
  assert.equal(disciplined.result.assessable_income, base.result.assessable_income);
  assert.equal(
    disciplined.result.personal_income_tax,
    base.result.personal_income_tax,
  );
  assert.equal(disciplined.result.other_discipline_deduction, 500000);
  assert.equal(
    disciplined.result.estimated_net_salary,
    base.result.estimated_net_salary - 500000,
  );
  assert.equal(disciplined.breakdown.deductions.other_disciplines_total, 500000);
});
