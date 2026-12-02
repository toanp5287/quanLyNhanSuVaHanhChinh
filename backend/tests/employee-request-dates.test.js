import test from "node:test";
import assert from "node:assert/strict";
import { resolveResignationDates } from "../src/services/employee-requests/employeeRequests.service.js";

test("resolveResignationDates defaults startDate to Vietnam today and lastWorkingDate to null when omitted", () => {
  const fixedNow = new Date("2026-12-02T17:30:00.000Z"); // 2026-12-03 00:30 in Asia/Ho_Chi_Minh
  const result = resolveResignationDates({}, fixedNow);

  assert.deepEqual(result, {
    startDate: "2026-12-03",
    lastWorkingDate: null,
  });
});

test("resolveResignationDates preserves explicit valid start_date and last_working_date", () => {
  const result = resolveResignationDates({
    start_date: "2026-12-10",
    last_working_date: "2026-12-15",
  });

  assert.deepEqual(result, {
    startDate: "2026-12-10",
    lastWorkingDate: "2026-12-15",
  });
});

test("resolveResignationDates rejects last_working_date earlier than start_date", () => {
  assert.throws(
    () =>
      resolveResignationDates({
        start_date: "2026-12-20",
        last_working_date: "2026-12-10",
      }),
    /Ngày làm việc cuối không được trước ngày bắt đầu nghỉ/,
  );
});
