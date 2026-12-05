import assert from "node:assert/strict";
import test from "node:test";
import {
  checkScanWindow,
  cleanupUnverifiedSeedAttendance,
  computeCheckInPunctuality,
  formatScanWindowLabel,
  getVietnamDate,
  resolveAutoPunchAction,
  serverDate,
  shiftTimeWindow,
  validateDate,
  validateShiftPayload,
} from "../src/services/diem-danh-nhat-ky-quet-the-phan-ca/diemDanhNhatKyQuetThePhanCa.service.js";

test("computeCheckInPunctuality - tính đi sớm, đúng giờ, trong ân hạn và đi muộn theo giờ ca động", () => {
  const early = computeCheckInPunctuality({
    checkIn: "07:45:00",
    shiftStart: "08:00:00",
    shiftEnd: "17:30:00",
    gracePeriod: 5,
  });
  assert.equal(early.early_in_minutes, 15);
  assert.equal(early.late_minutes, 0);
  assert.equal(early.grace_late_minutes, 0);
  assert.equal(early.check_in_diff_minutes, -15);
  assert.equal(early.punctuality_status, "EARLY");

  const onTime = computeCheckInPunctuality({
    checkIn: "09:30:00",
    shiftStart: "09:30:00",
    shiftEnd: "18:30:00",
    gracePeriod: 5,
  });
  assert.equal(onTime.early_in_minutes, 0);
  assert.equal(onTime.late_minutes, 0);
  assert.equal(onTime.punctuality_status, "ON_TIME");

  const withinGrace = computeCheckInPunctuality({
    checkIn: "09:34:00",
    shiftStart: "09:30:00",
    shiftEnd: "18:30:00",
    gracePeriod: 5,
  });
  assert.equal(withinGrace.early_in_minutes, 0);
  assert.equal(withinGrace.late_minutes, 0);
  assert.equal(withinGrace.grace_late_minutes, 4);
  assert.equal(withinGrace.punctuality_status, "WITHIN_GRACE");

  const late = computeCheckInPunctuality({
    checkIn: "09:45:00",
    shiftStart: "09:30:00",
    shiftEnd: "18:30:00",
    gracePeriod: 5,
  });
  assert.equal(late.early_in_minutes, 0);
  assert.equal(late.late_minutes, 15);
  assert.equal(late.grace_late_minutes, 0);
  assert.equal(late.punctuality_status, "LATE");

  const lateWithExempt = computeCheckInPunctuality({
    checkIn: "08:25:00",
    shiftStart: "08:00:00",
    shiftEnd: "17:30:00",
    gracePeriod: 5,
    exemptMinutes: 15,
  });
  assert.equal(lateWithExempt.late_minutes, 10);
  assert.equal(lateWithExempt.punctuality_status, "LATE");
});

test("computeCheckInPunctuality - ca đêm qua nửa đêm vẫn tính đúng đi sớm / đi muộn", () => {
  const earlyNight = computeCheckInPunctuality({
    checkIn: "21:40:00",
    shiftStart: "22:00:00",
    shiftEnd: "06:00:00",
    gracePeriod: 5,
    isOvernight: true,
  });
  assert.equal(earlyNight.early_in_minutes, 20);
  assert.equal(earlyNight.late_minutes, 0);
  assert.equal(earlyNight.punctuality_status, "EARLY");

  const lateAfterMidnight = computeCheckInPunctuality({
    checkIn: "00:15:00",
    shiftStart: "22:00:00",
    shiftEnd: "06:00:00",
    gracePeriod: 5,
    isOvernight: true,
  });
  assert.equal(lateAfterMidnight.early_in_minutes, 0);
  assert.equal(lateAfterMidnight.late_minutes, 135);
  assert.equal(lateAfterMidnight.punctuality_status, "LATE");
});

test("validateShiftPayload - giữ nguyên khung giờ quét vào/ra, ân hạn và cho phép ca không nghỉ giữa ca", () => {
  const result = validateShiftPayload({
    code: "CA_TEST",
    name: "Ca kiểm thử",
    start_time: "09:00",
    end_time: "18:00",
    checkin_start: "07:30",
    checkin_end: "",
    checkout_start: "17:00",
    checkout_end: "21:00",
    grace_period_minutes: 10,
    has_break: 0,
    break_start: "",
    break_end: "",
    standard_hours: 9,
    workday_value: 1,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.payload.start_time, "09:00:00");
  assert.equal(result.payload.end_time, "18:00:00");
  assert.equal(result.payload.checkin_start, "07:30:00");
  assert.equal(result.payload.checkin_end, null);
  assert.equal(result.payload.checkout_start, "17:00:00");
  assert.equal(result.payload.checkout_end, "21:00:00");
  assert.equal(result.payload.grace_period, 10);
  assert.equal(result.payload.grace_period_minutes, 10);
  assert.equal(result.payload.break_start, null);
  assert.equal(result.payload.break_end, null);
});

test("checkScanWindow - không giới hạn giờ vào khi checkin_end = null và hỗ trợ ca qua đêm", () => {
  const openEndShift = {
    start_time: "08:00:00",
    end_time: "17:30:00",
    checkin_start: "06:30:00",
    checkin_end: null,
    grace_period_minutes: 5,
  };
  assert.equal(checkScanWindow(openEndShift, "CHECK_IN", "06:29:00").allowed, false);
  assert.equal(checkScanWindow(openEndShift, "CHECK_IN", "06:30:00").allowed, true);
  assert.equal(checkScanWindow(openEndShift, "CHECK_IN", "13:30:00").allowed, true);
  assert.match(formatScanWindowLabel(shiftTimeWindow(openEndShift, "CHECK_IN")), /06:30/);

  const overnightShift = {
    start_time: "22:00:00",
    end_time: "06:00:00",
    is_overnight: 1,
    checkin_start: "21:00:00",
    checkin_end: "01:00:00",
    grace_period_minutes: 5,
  };
  assert.equal(checkScanWindow(overnightShift, "CHECK_IN", "22:30:00").allowed, true);
  assert.equal(checkScanWindow(overnightShift, "CHECK_IN", "00:30:00").allowed, true);
  assert.equal(checkScanWindow(overnightShift, "CHECK_IN", "02:00:00").allowed, false);
});

test("cleanupUnverifiedSeedAttendance - chỉ dọn bản ghi seed giả ngày hôm nay/tương lai không có log CHECK_IN", async () => {
  const executed = [];
  const fakeConn = {
    query: async (sql, params = []) => {
      executed.push({ sql, params });
      if (sql.includes("information_schema.TABLES")) {
        return [[{ total: 1 }]];
      }
      if (
        sql.includes("FROM attendances a") &&
        sql.includes("a.work_date >= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR))")
      ) {
        return [[
          { id: 901, employee_id: 1, work_date: "2026-12-02", month_year: "2026-12" },
          { id: 902, employee_id: 1, work_date: "2026-12-03", month_year: "2026-12" },
        ]];
      }
      if (sql.includes("SELECT status FROM monthly_timesheets")) {
        return [[{ status: "LOCKED" }]];
      }
      return [[]];
    },
  };

  const result = await cleanupUnverifiedSeedAttendance(fakeConn);
  assert.equal(result.cleaned, 2);
  const deleteAtt = executed.find((q) => q.sql.includes("DELETE FROM attendances WHERE id IN"));
  assert.ok(deleteAtt);
  assert.deepEqual(deleteAtt.params, [901, 902]);
  const deleteCheckOutLogs = executed.filter((q) =>
    q.sql.includes("DELETE FROM attendance_logs") && q.sql.includes("scan_type = 'CHECK_OUT'"),
  );
  assert.equal(deleteCheckOutLogs.length, 2);
});

test("resolveAutoPunchAction - ghi nhận lần quét ra cuối cùng theo OVERWRITE_LATEST và khóa khi LOCK_FIRST", () => {
  const today = "2026-12-02";

  // Chưa có bản ghi hôm nay -> vào ca
  assert.equal(resolveAutoPunchAction(null, today), "check-in");
  assert.equal(
    resolveAutoPunchAction({ work_date: today, check_in: null, check_out: null }, today),
    "check-in",
  );

  // Đúng ngày hôm nay, đã vào ca và chưa tan ca -> tan ca
  assert.equal(
    resolveAutoPunchAction({ work_date: today, check_in: "08:05:00", check_out: null }, today),
    "check-out",
  );

  // Đúng ngày hôm nay, đã có cả giờ vào và giờ ra:
  // - Mặc định (OVERWRITE_LATEST): tiếp tục chuyển sang check-out để ghi nhận lần quét ra cuối cùng
  assert.equal(
    resolveAutoPunchAction(
      { work_date: today, check_in: "08:05:00", check_out: "17:30:00" },
      today,
    ),
    "check-out",
  );
  assert.equal(
    resolveAutoPunchAction(
      { work_date: today, check_in: "08:05:00", check_out: "17:30:00" },
      today,
      "OVERWRITE_LATEST",
    ),
    "check-out",
  );
  // - Khi cấu hình LOCK_FIRST: không ghi đè giờ ra đầu tiên (để báo COMPLETED)
  assert.equal(
    resolveAutoPunchAction(
      { work_date: today, check_in: "08:05:00", check_out: "17:30:00" },
      today,
      "LOCK_FIRST",
    ),
    "check-in",
  );

  // Bản ghi quên check-out từ ngày hôm trước -> tuyệt đối không làm hôm nay nhảy sang tan ca
  assert.equal(
    resolveAutoPunchAction(
      { work_date: "2026-12-01", check_in: "08:00:00", check_out: null },
      today,
    ),
    "check-in",
  );
});

test("getVietnamDate, validateDate & serverDate - luôn tính ngày theo múi giờ Asia/Ho_Chi_Minh (UTC+7)", async () => {
  // 17:30 UTC ngày 01/12 là 00:30 ngày 02/12 tại Việt Nam (UTC+7)
  assert.equal(getVietnamDate(new Date("2026-12-01T17:30:00.000Z")), "2026-12-02");
  // 16:59 UTC ngày 02/12 vẫn là 23:59 ngày 02/12 tại Việt Nam
  assert.equal(getVietnamDate(new Date("2026-12-02T16:59:59.000Z")), "2026-12-02");
  // 17:00 UTC ngày 02/12 đã sang 00:00 ngày 03/12 tại Việt Nam
  assert.equal(getVietnamDate(new Date("2026-12-02T17:00:00.000Z")), "2026-12-03");

  assert.equal(validateDate("2024-02-29"), "2024-02-29");
  assert.throws(() => validateDate("2026-02-29"), /Ngày chấm công không hợp lệ/);
  assert.throws(() => validateDate("2026-13-01"), /Ngày chấm công không hợp lệ/);

  let capturedSql = "";
  const fakeDb = {
    query: async (sql) => {
      capturedSql = sql;
      return [[{ today: "2026-12-02" }]];
    },
  };
  const date = await serverDate(fakeDb);
  assert.equal(date, "2026-12-02");
  assert.match(capturedSql, /DATE_ADD\(UTC_TIMESTAMP\(\), INTERVAL 7 HOUR\)/);
});

