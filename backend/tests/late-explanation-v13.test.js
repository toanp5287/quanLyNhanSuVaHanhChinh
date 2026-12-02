import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateEscalation,
  handleLateCheckinHook,
  isLateExplanationSubjectRole,
  mergeLateRules,
} from "../src/services/late-explanation/lateExplanation.service.js";

test("v1.3 - chỉ áp dụng giải trình đi muộn cho role EMPLOYEE, miễn trừ cấp quản lý trở lên", () => {
  assert.equal(isLateExplanationSubjectRole("EMPLOYEE"), true);
  assert.equal(isLateExplanationSubjectRole("employee"), true);
  assert.equal(isLateExplanationSubjectRole("MANAGER"), false);
  assert.equal(isLateExplanationSubjectRole("HR_ADMIN"), false);
  assert.equal(isLateExplanationSubjectRole("DIRECTOR"), false);
  assert.equal(isLateExplanationSubjectRole("CB_PAYROLL"), false);
  assert.equal(isLateExplanationSubjectRole("OFFICE_ADMIN"), false);
  assert.equal(isLateExplanationSubjectRole("SUPER_ADMIN"), false);
});

test("v1.3 - handleLateCheckinHook bỏ qua hoàn toàn cho role !== EMPLOYEE (không query tạo ân hạn/đơn)", async () => {
  let queryCalls = 0;
  const fakeConnection = {
    query: async () => {
      queryCalls += 1;
      return [[{ role_id: "MANAGER" }]];
    },
  };

  const resultDirect = await handleLateCheckinHook(fakeConnection, {
    id: 101,
    employee_id: 22,
    late_minutes: 18,
    role_id: "DIRECTOR",
  });
  assert.deepEqual(resultDirect, {
    skipped: true,
    exempt_role: "DIRECTOR",
    grace_applied: false,
  });
  assert.equal(queryCalls, 0);

  const resultLookup = await handleLateCheckinHook(fakeConnection, {
    id: 102,
    employee_id: 23,
    late_minutes: 12,
  });
  assert.deepEqual(resultLookup, {
    skipped: true,
    exempt_role: "MANAGER",
    grace_applied: false,
  });
  assert.equal(queryCalls, 1);
});

test("v1.3 - tham số quy chế mặc định và ngưỡng leo thang chuẩn (1 / 3 / 5 / 3 ngày liên tiếp)", () => {
  const rules = mergeLateRules(null);
  assert.equal(rules.grace_late_minutes, 5);
  assert.equal(rules.grace_late_monthly_quota, 3);
  assert.equal(rules.late_explain_deadline_hours, 24);
  assert.equal(rules.late_approval_reminder_hours, 24);
  assert.equal(rules.late_approval_escalate_hours, 48);
  assert.equal(evaluateEscalation(rules, 0, 0), "NONE");
  assert.equal(evaluateEscalation(rules, 1, 1), "LEVEL_1_REMINDER");
  assert.equal(evaluateEscalation(rules, 3, 1), "LEVEL_2_ESCALATED");
  assert.equal(evaluateEscalation(rules, 5, 1), "LEVEL_3_DISCIPLINARY");
  assert.equal(evaluateEscalation(rules, 2, 3), "LEVEL_3_DISCIPLINARY");
});
