import { db } from "../config/database.js";

const CLOSED_STATUSES = new Set(["DRAFT", "LOCKED", "PAID"]);
let schemaPromise = null;

export const ensureAttendancePayrollMonthSchema = () => {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const [columns] = await db.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendances'
            AND COLUMN_NAME = 'payroll_month_year'`,
      );
      if (!columns.length) {
        await db.query(
          "ALTER TABLE attendances ADD COLUMN payroll_month_year VARCHAR(7) NULL AFTER work_date",
        );
      }
      const [indexes] = await db.query(
        `SELECT INDEX_NAME FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendances'
            AND INDEX_NAME = 'idx_attendance_payroll_month'`,
      );
      if (!indexes.length) {
        await db.query(
          "ALTER TABLE attendances ADD INDEX idx_attendance_payroll_month (employee_id, payroll_month_year)",
        );
      }
      await db.query(
        "UPDATE attendances SET payroll_month_year = DATE_FORMAT(work_date, '%Y-%m') WHERE payroll_month_year IS NULL",
      );
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
};

export const assertNoOpenTimesheets = (openCount, month) => {
  const total = Number(openCount || 0);
  if (total > 0)
    throw Object.assign(
      new Error(
        `Còn ${total} kỳ công ở trạng thái OPEN trong tháng ${month}. Vui lòng chạy Tổng hợp công để chuyển sang DRAFT trước khi khóa sổ.`,
      ),
      { status: 409, code: "TIMESHEET_OPEN" },
    );
  return true;
};

const nextMonth = (month) => {
  const [year, number] = String(month).split("-").map(Number);
  return number === 12
    ? `${year + 1}-01`
    : `${year}-${String(number + 1).padStart(2, "0")}`;
};

const standardDays = (month) => {
  const [year, number] = String(month).split("-").map(Number);
  let days = 0;
  for (let day = 1; day <= new Date(year, number, 0).getDate(); day++) {
    if (![0, 6].includes(new Date(year, number - 1, day).getDay())) days++;
  }
  return days;
};

const toMonthString = (workDate) => {
  if (!workDate) return "";
  if (workDate instanceof Date && !Number.isNaN(workDate.getTime())) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
    })
      .format(workDate)
      .slice(0, 7);
  }
  const str = String(workDate).trim();
  if (/^\d{4}-\d{2}/.test(str)) return str.slice(0, 7);
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
    })
      .format(parsed)
      .slice(0, 7);
  }
  return str.slice(0, 7);
};

export const resolveOpenPayrollMonth = async (
  connection = db,
  employeeId,
  workDate,
) => {
  const month = toMonthString(workDate);
  if (!employeeId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return month;

  let target = month;
  for (let attempt = 0; attempt < 24; attempt++) {
    const [rows] = await connection.query(
      `SELECT status FROM monthly_timesheets
        WHERE employee_id = ? AND month_year = ? LIMIT 1 FOR UPDATE`,
      [employeeId, target],
    );
    if (!rows.length) {
      await connection.query(
        `INSERT INTO monthly_timesheets
          (employee_id, month_year, standard_days, actual_work_days, paid_leave_days,
           unpaid_leave_days, total_payable_days, late_count, total_late_minutes,
           ot_hours_150, ot_hours_200, ot_hours_300, status)
         VALUES (?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 'OPEN')
         ON DUPLICATE KEY UPDATE employee_id = employee_id`,
        [employeeId, target, standardDays(target)],
      );
      return target;
    }
    if (!CLOSED_STATUSES.has(rows[0]?.status)) return target;
    target = nextMonth(target);
  }

  throw Object.assign(
    new Error("Không tìm thấy kỳ công mở cho ngày chấm công này"),
    { status: 409, code: "MONTH_LOCKED" },
  );
};
