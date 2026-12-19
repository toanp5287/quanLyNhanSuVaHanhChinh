import { db } from "../../config/database.js";
import { acquireBatchLock } from "../../utils/batchLock.js";
import { buildEmployeeScope } from "../../utils/helper.js";
import { assertNoOpenTimesheets } from "../../utils/monthLock.js";
import { ensureAttendancePolicySchema } from "../attendance-policy/attendancePolicy.service.js";
import {
  notifyEmployee,
  notifyUsers,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import {
  buildPayrollBreakdown,
  resolveContractType,
  round2,
  roundMoney,
} from "../payroll/payrollFormula.service.js";
import { loadPayrollContext } from "../payroll/payrollContext.service.js";
import {
  ensurePayrollSnapshotSchema,
  loadLatestPayrollSnapshot,
} from "../payroll/payrollSnapshot.service.js";

const fail = (message, status = 400, code = null) =>
  Object.assign(new Error(message), { status, code });
const finiteNumber = (value) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const formatMoney = (value) => roundMoney(value).toLocaleString("vi-VN");
const validateMonth = (value) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || "")))
    throw fail("Kỳ công không hợp lệ (YYYY-MM)");
  return value;
};
const standardDays = (month) => {
  const [year, number] = month.split("-").map(Number);
  let days = 0;
  for (let day = 1; day <= new Date(year, number, 0).getDate(); day++) {
    if (![0, 6].includes(new Date(year, number - 1, day).getDay())) days++;
  }
  return days;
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

const buildSalaryBreakdown = async (
  connection,
  employeeId,
  month,
  aggregates,
) => {
  const [employees] = await connection.query(
    `SELECT e.base_salary, e.insurance_salary, e.meal_fuel_allowance,
            e.dependents_count, e.work_status, p.position_allowance
       FROM employees e LEFT JOIN positions p ON p.id = e.position_id
      WHERE e.id = ? LIMIT 1`,
    [employeeId],
  );
  const [contracts] = await connection.query(
    `SELECT signed_salary FROM contracts
      WHERE employee_id = ? ORDER BY start_date DESC, id DESC LIMIT 1`,
    [employeeId],
  );
  const context = await loadPayrollContext(connection, employeeId, month);
  const employee = employees[0] || {};
  const baseSalary = Number(
    employee.base_salary ?? contracts[0]?.signed_salary ?? 0,
  );
  const [rewards] = await connection.query(
    `SELECT title, amount FROM rewards_disciplines
      WHERE employee_id = ? AND applied_month = ? AND amount > 0
        AND COALESCE(status, 'APPROVED') NOT IN ('REJECTED', 'CANCELLED')
        AND (record_type LIKE '%BONUS%' OR record_type LIKE '%THUONG%')`,
    [employeeId, month],
  );
  const bonuses = rewards.map((row) => ({
    name: row.title,
    amount: roundMoney(row.amount),
  }));

  const [penaltyRows] = await connection.query(
    `SELECT DATE_FORMAT(a.work_date, '%Y-%m-%d') AS date, a.late_minutes,
            a.penalty_amount, a.penalty_note
       FROM attendances a
      WHERE a.employee_id = ? AND a.work_date >= CONCAT(?, '-01')
        AND a.work_date <= LAST_DAY(CONCAT(?, '-01')) AND a.penalty_amount > 0
        AND NOT EXISTS (
          SELECT 1 FROM attendance_late_explanations le
           WHERE le.employee_id = a.employee_id
             AND (le.attendance_id = a.id OR le.work_date = a.work_date)
             AND le.approval_status = 'APPROVED'
        )
      ORDER BY a.work_date`,
    [employeeId, month, month],
  );
  const penaltyItems = penaltyRows.map((row) => ({
    date: row.date,
    late_minutes: Number(row.late_minutes || 0),
    amount: roundMoney(row.penalty_amount),
    note: row.penalty_note || "",
  }));
  const [cutRows] = await connection.query(
    `SELECT DATE_FORMAT(work_date, '%Y-%m-%d') AS date, late_minutes,
            base_workday, final_workday, penalty_note
       FROM attendances
      WHERE employee_id = ? AND work_date >= CONCAT(?, '-01')
        AND work_date <= LAST_DAY(CONCAT(?, '-01'))
        AND COALESCE(final_workday, 0) < COALESCE(base_workday, 0)
      ORDER BY work_date`,
    [employeeId, month, month],
  );
  const workdayCutDays = cutRows.map((row) => ({
    date: row.date,
    late_minutes: Number(row.late_minutes || 0),
    base_workday: Number(row.base_workday || 0),
    final_workday: Number(row.final_workday || 0),
    note: row.penalty_note || "",
  }));
  const [disciplineRows] = await connection.query(
    `SELECT title, amount FROM rewards_disciplines
      WHERE employee_id = ? AND applied_month = ? AND amount <> 0
        AND COALESCE(status, 'APPROVED') NOT IN ('REJECTED', 'CANCELLED')
        AND (record_type NOT LIKE '%BONUS%' AND record_type NOT LIKE '%THUONG%')`,
    [employeeId, month],
  );
  const otherDisciplines = disciplineRows.map((row) => ({
    name: row.title,
    amount: roundMoney(row.amount),
  }));

  return buildPayrollBreakdown(
    {
      base_salary: baseSalary,
      insurance_salary: employee.insurance_salary ?? baseSalary,
      contract_type: resolveContractType(
        context.sourceContractType || employee.work_status,
        { contract: context.contract, month },
      ),
      source_contract_type: context.sourceContractType || employee.work_status || "",
      contract: context.contract,
      law_config: context.law,
      payroll_month: month,
      insurance_region: context.insuranceRegion,
      withholding_exempt: context.withholdingExempt,
      meal_cash_allowance:
        Number(context.mealCashAllowance ?? 0) > 0
          ? context.mealCashAllowance
          : Number(employee.meal_fuel_allowance ?? 0),
      fuel_allowance: context.fuelAllowance,
      meal_fuel_allowance: employee.meal_fuel_allowance,
      position_allowance: employee.position_allowance,
      other_allowance: context.otherAllowance,
      dependents_count: context.dependentsCount,
      dependent_details: context.dependents,
      standard_days: aggregates.standard_days,
      total_payable_days: aggregates.payable,
      ot_hours_150: aggregates.ot.WEEKDAY,
      ot_hours_200: aggregates.ot.WEEKEND,
      ot_hours_300: aggregates.ot.HOLIDAY,
      night_hours: aggregates.nightHours,
      late_penalty: aggregates.latePenalty,
      bonus: bonuses.reduce((sum, item) => sum + item.amount, 0),
    },
    {
      actualWorkdays: aggregates.actual,
      bonuses,
      penaltyItems,
      workdayCutDays,
      otherDisciplines,
    },
  );
};

export const recalculateEmployeeMonth = async (
  connection,
  employeeId,
  month,
  options = {},
) => {
  validateMonth(month);
  await ensureAttendancePolicySchema();
  const [existing] = await connection.query(
    "SELECT status FROM monthly_timesheets WHERE employee_id = ? AND month_year = ? FOR UPDATE",
    [employeeId, month],
  );
  if (["LOCKED", "PAID"].includes(existing[0]?.status))
    throw fail("Bảng công tháng này đã khóa", 403, "MONTH_LOCKED");
  const [logs] = await connection.query(
    `SELECT DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date,
      a.base_workday, a.final_workday,
      CASE
        WHEN EXISTS (
          SELECT 1 FROM attendance_late_explanations le
           WHERE le.employee_id = a.employee_id
             AND (le.attendance_id = a.id OR le.work_date = a.work_date)
             AND le.approval_status = 'APPROVED'
        ) THEN 0
        ELSE a.penalty_amount
      END AS penalty_amount,
      a.total_workday, a.paid_leave_workday, a.late_minutes,
      COALESCE(a.night_hours, 0) AS night_hours
      FROM attendances a WHERE a.employee_id = ? AND a.payroll_month_year = ?`,
    [employeeId, month],
  );
  const [leaves] = await connection.query(
    `SELECT DATE_FORMAT(lr.work_date, '%Y-%m-%d') AS work_date,
      lr.leave_type, lr.paid_workday, lr.paid_workday > 0 AS is_paid
      FROM leave_requests lr
      LEFT JOIN attendances a ON a.employee_id = lr.employee_id AND a.work_date = lr.work_date
      WHERE lr.employee_id = ? AND lr.status = 'APPROVED'
        AND COALESCE(a.payroll_month_year, DATE_FORMAT(lr.work_date, '%Y-%m')) = ?`,
    [employeeId, month],
  );
  const leaveDays = new Map();
  for (const leave of leaves) {
    const entry = leaveDays.get(leave.work_date) || { paid: 0, unpaid: 0 };
    const unit =
      leave.leave_type === "FULL_DAY"
        ? 1
        : leave.leave_type === "MORNING" || leave.leave_type === "AFTERNOON"
          ? 0.5
          : 0;
    if (Number(leave.is_paid)) entry.paid = Math.min(1, entry.paid + unit);
    else entry.unpaid = Math.min(1, entry.unpaid + unit);
    leaveDays.set(leave.work_date, entry);
  }
  let actual = 0,
    paid = 0,
    unpaid = 0,
    lateCount = 0,
    lateMinutes = 0,
    latePenalty = 0,
    nightHours = 0;
  for (const log of logs) {
    actual += finiteNumber(log.final_workday ?? log.base_workday ?? 0);
    latePenalty += finiteNumber(log.penalty_amount);
    nightHours += finiteNumber(log.night_hours);
    paid += finiteNumber(log.paid_leave_workday);
    if (finiteNumber(log.late_minutes) > 0) lateCount++;
    lateMinutes += finiteNumber(log.late_minutes);
  }
  for (const [date, leave] of leaveDays) {
    const work = logs.find((log) => log.work_date === date);
    const available = Math.max(
      0,
      1 - Number(work?.base_workday || 0) - Number(work?.paid_leave_workday || 0),
    );
    const paidUnit = Math.min(available, leave.paid);
    paid += paidUnit;
    unpaid += Math.min(available - paidUnit, leave.unpaid);
  }
  const [overtime] = await connection.query(
    `SELECT ot_rate, ROUND(SUM(approved_ot_hours), 2) AS hours
      FROM attendances
      WHERE employee_id = ? AND payroll_month_year = ?
        AND approved_ot_hours > 0
      GROUP BY ot_rate`,
    [employeeId, month],
  );
  const ot = { WEEKDAY: 0, WEEKEND: 0, HOLIDAY: 0 };
  for (const row of overtime) {
    const rate = Number(row.ot_rate);
    const key = rate >= 2.5 ? "HOLIDAY" : rate >= 1.75 ? "WEEKEND" : "WEEKDAY";
    ot[key] = round2(ot[key] + Number(row.hours || 0));
  }
  const aggregates = {
    standard_days: standardDays(month),
    actual: round2(actual),
    payable: round2(actual + paid),
    latePenalty,
    nightHours: round2(nightHours),
    ot,
  };
  const insertColumns = [
    "employee_id",
    "month_year",
    "standard_days",
    "actual_work_days",
    "paid_leave_days",
    "unpaid_leave_days",
    "total_payable_days",
    "late_count",
    "total_late_minutes",
    "total_late_penalty",
    "ot_hours_150",
    "ot_hours_200",
    "ot_hours_300",
    "night_hours",
    "status",
  ];
  const insertValues = [
    employeeId,
    month,
    aggregates.standard_days,
    aggregates.actual,
    round2(paid),
    round2(unpaid),
    round2(actual + paid),
    lateCount,
    lateMinutes,
    roundMoney(latePenalty),
    ot.WEEKDAY,
    ot.WEEKEND,
    ot.HOLIDAY,
    aggregates.nightHours,
    options.status || "OPEN",
  ];
  const updateParts = [
    "standard_days = VALUES(standard_days)",
    "actual_work_days = VALUES(actual_work_days)",
    "paid_leave_days = VALUES(paid_leave_days)",
    "unpaid_leave_days = VALUES(unpaid_leave_days)",
    "total_payable_days = VALUES(total_payable_days)",
    "late_count = VALUES(late_count)",
    "total_late_minutes = VALUES(total_late_minutes)",
    "total_late_penalty = VALUES(total_late_penalty)",
    "ot_hours_150 = VALUES(ot_hours_150)",
    "ot_hours_200 = VALUES(ot_hours_200)",
    "ot_hours_300 = VALUES(ot_hours_300)",
    "night_hours = VALUES(night_hours)",
  ];
  if (options.status) updateParts.push("status = VALUES(status)");
  if (options.computeSalary) {
    const breakdown = await buildSalaryBreakdown(
      connection,
      employeeId,
      month,
      aggregates,
    );
    insertColumns.push("estimated_net_salary", "salary_breakdown_json");
    insertValues.push(breakdown.estimated_net_salary, JSON.stringify(breakdown));
    updateParts.push(
      "estimated_net_salary = VALUES(estimated_net_salary)",
      "salary_breakdown_json = VALUES(salary_breakdown_json)",
    );
  }
  await connection.query(
    `INSERT INTO monthly_timesheets (${insertColumns.join(", ")})
      VALUES (${insertColumns.map(() => "?").join(", ")})
      ON DUPLICATE KEY UPDATE ${updateParts.join(", ")}`,
    insertValues,
  );
};

export const listMonthlyTimesheets = async (month, user) => {
  validateMonth(month);
  requirePayrollRole(user);
  await ensureAttendancePolicySchema();
  const scope = buildEmployeeScope(user);
  const [rows] = await db.query(
    `SELECT e.id AS employee_id, e.employee_code, e.full_name, e.department_id,
      COALESCE(d.department_name, d.name) AS department_name,
      mt.id, mt.standard_days, mt.actual_work_days, mt.paid_leave_days, mt.unpaid_leave_days, mt.total_payable_days,
      mt.late_count, mt.total_late_minutes, COALESCE(mt.total_late_penalty, 0) AS total_late_penalty,
      mt.ot_hours_150, mt.ot_hours_200, mt.ot_hours_300,
      COALESCE(mt.night_hours, 0) AS night_hours,
      COALESCE(mt.status, 'OPEN') AS status,
      COALESCE(mt.confirm_status, 'PENDING') AS confirm_status,
      mt.confirmed_at, mt.dispute_note, mt.confirm_deadline,
      COALESCE(mt.estimated_net_salary, 0) AS estimated_net_salary,
      mt.locked_at
      FROM employees e LEFT JOIN departments d ON d.id = e.department_id
      LEFT JOIN monthly_timesheets mt ON mt.employee_id = e.id AND mt.month_year = ?
      ${scope.clause || "WHERE 1 = 1"} AND (e.work_status = 'WORKING' OR mt.id IS NOT NULL) ORDER BY e.employee_code`,
    [month, ...scope.params],
  );
  return { month, rows, standard_days: standardDays(month) };
};

export const updateMonth = async (month, user, lock = false, departmentId = null) => {
  validateMonth(month);
  requirePayrollRole(user);
  const scope = buildEmployeeScope(user);
  const locks = [];
  try {
    locks.push(
      await acquireBatchLock(month, "ATTENDANCE_RECALC", user?.user_id || null),
    );
    if (lock)
      locks.push(
        await acquireBatchLock(month, "TIMESHEET_LOCK", user?.user_id || null),
      );
  } catch (error) {
    for (const lockHandle of [...locks].reverse()) await lockHandle.release();
    throw error;
  }
  let connection = null;
  try {
    connection = await db.getConnection();
    await connection.beginTransaction();
    const [employees] = await connection.query(
      `SELECT e.id FROM employees e ${scope.clause || "WHERE 1 = 1"}
        AND (e.work_status = 'WORKING' OR EXISTS (SELECT 1 FROM monthly_timesheets mt WHERE mt.employee_id = e.id AND mt.month_year = ?))
        ${departmentId ? "AND e.department_id = ?" : ""} ORDER BY e.id FOR UPDATE`,
      [...scope.params, month, ...(departmentId ? [departmentId] : [])],
    );
    let count = 0;
    for (const employee of employees) {
      const [current] = await connection.query(
        "SELECT status FROM monthly_timesheets WHERE employee_id = ? AND month_year = ? FOR UPDATE",
        [employee.id, month],
      );
      if (["LOCKED", "PAID"].includes(current[0]?.status)) continue;
      await recalculateEmployeeMonth(connection, employee.id, month, {
        computeSalary: true,
      });
      if (lock)
        await connection.query(
          "UPDATE monthly_timesheets SET status = 'LOCKED', locked_by = ?, locked_at = NOW() WHERE employee_id = ? AND month_year = ?",
          [user.user_id, employee.id, month],
        );
      count++;
    }
    await connection.commit();
    return { count, month };
  } catch (error) {
    if (connection) await connection.rollback();
    throw error;
  } finally {
    if (connection) connection.release();
    for (const lockHandle of [...locks].reverse()) await lockHandle.release();
  }
};

const notifyRoleUsers = async (connection, roles, data) => {
  const placeholders = roles.map(() => "?").join(",");
  const [rows] = await connection.query(
    `SELECT id FROM users WHERE role_id IN (${placeholders}) AND is_active = 1`,
    roles,
  );
  const created = await notifyUsers(
    connection,
    rows.map((row) => row.id),
    data,
  );
  created.forEach((row) => publishNotificationRow(row));
  return created;
};

const requirePayrollRole = (user) => {
  if (
    !["HR_ADMIN", "SUPER_ADMIN", "CB_PAYROLL"].includes(user?.role_id) &&
    !Boolean(user?.permissions?.includes("PAY.RUN_PAYROLL"))
  )
    throw fail("Bạn không có quyền thực hiện chốt công", 403);
};

const resolveReviewNotifications = async (connection, timesheetId) => {
  await connection.query(
    `UPDATE notifications
        SET is_resolved = 1, resolved_at = NOW()
      WHERE is_resolved = 0 AND dedupe_key LIKE ?`,
    [`TS_REVIEW:${timesheetId}:%`],
  );
};

export const preCheckTimesheets = async (month, user = null) => {
  validateMonth(month);
  requirePayrollRole(user);
  const [leave] = await db.query(
    `SELECT lr.employee_id, lr.work_date FROM leave_requests lr
      LEFT JOIN attendances a ON a.employee_id = lr.employee_id AND a.work_date = lr.work_date
      WHERE lr.status = 'PENDING'
        AND COALESCE(a.payroll_month_year, DATE_FORMAT(lr.work_date, '%Y-%m')) = ?`,
    [month],
  );
  const [requests] = await db.query(
    `SELECT employee_id, start_date AS work_date FROM employee_requests
      WHERE status LIKE 'PENDING%' AND start_date >= CONCAT(?, '-01') AND start_date <= LAST_DAY(CONCAT(?, '-01'))`,
    [month, month],
  );
  const [explanations] = await db.query(
    `SELECT employee_id, work_date FROM attendance_late_explanations
      WHERE approval_status = 'PENDING' AND cycle_month = ?`,
    [month],
  );
  const [overtime] = await db.query(
    `SELECT o.employee_id, o.work_date FROM overtime_requests o
      LEFT JOIN attendances a ON a.employee_id = o.employee_id AND a.work_date = o.work_date
      WHERE o.status = 'PENDING'
        AND COALESCE(a.payroll_month_year, DATE_FORMAT(o.work_date, '%Y-%m')) = ?`,
    [month],
  );
  const [missingCheckouts] = await db.query(
    `SELECT a.employee_id, e.employee_code, e.full_name,
            DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date
       FROM attendances a JOIN employees e ON e.id = a.employee_id
      WHERE a.payroll_month_year = ?
        AND a.check_in IS NOT NULL AND a.check_out IS NULL AND a.status <> 'ON_LEAVE'
      ORDER BY a.work_date, e.employee_code`,
    [month],
  );
  return {
    month,
    pending_requests: {
      leave: leave.length,
      employee_requests: requests.length,
      late_explanations: explanations.length,
      overtime: overtime.length,
    },
    total_pending:
      leave.length + requests.length + explanations.length + overtime.length,
    missing_checkouts: missingCheckouts,
  };
};

export const calculateTimesheets = async (month, user) => {
  validateMonth(month);
  requirePayrollRole(user);
  await ensureAttendancePolicySchema();
  const [employees] = await db.query(
    `SELECT DISTINCT e.id
       FROM employees e
       JOIN attendances a ON a.employee_id = e.id
       LEFT JOIN monthly_timesheets mt
         ON mt.employee_id = e.id AND mt.month_year = ?
      WHERE a.work_date >= CONCAT(?, '-01')
        AND a.work_date <= LAST_DAY(CONCAT(?, '-01'))
        AND (mt.status IS NULL OR mt.status NOT IN ('LOCKED', 'PAID'))
      ORDER BY e.id`,
    [month, month, month],
  );

  let count = 0;
  const BATCH_SIZE = 8;
  for (let i = 0; i < employees.length; i += BATCH_SIZE) {
    const batch = employees.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (employee) => {
        const connection = await db.getConnection();
        try {
          await connection.beginTransaction();
          const [current] = await connection.query(
            "SELECT status FROM monthly_timesheets WHERE employee_id = ? AND month_year = ? FOR UPDATE",
            [employee.id, month],
          );
          if (["LOCKED", "PAID"].includes(current[0]?.status)) {
            await connection.commit();
            return 0;
          }
          await recalculateEmployeeMonth(connection, employee.id, month, {
            computeSalary: true,
            status: "DRAFT",
          });
          await connection.query(
            `UPDATE monthly_timesheets
                SET confirm_status = 'PENDING', confirmed_at = NULL, dispute_note = NULL
              WHERE employee_id = ? AND month_year = ?`,
            [employee.id, month],
          );
          await connection.commit();
          return 1;
        } catch (error) {
          await connection.rollback();
          throw error;
        } finally {
          connection.release();
        }
      }),
    );
    count += results.reduce((sum, n) => sum + n, 0);
  }
  return { count, month };
};

export const sendTimesheetsForReview = async (month, hours = 48, user = null) => {
  validateMonth(month);
  requirePayrollRole(user);
  const deadlineHours = [24, 48, 72].includes(Number(hours)) ? Number(hours) : 48;
  const scope = buildEmployeeScope(user);
  const connection = await db.getConnection();
  const notifications = [];
  try {
    await connection.beginTransaction();
    const [employees] = await connection.query(
      `SELECT e.id
         FROM employees e
         LEFT JOIN monthly_timesheets mt
           ON mt.employee_id = e.id AND mt.month_year = ?
        ${scope.clause || "WHERE 1 = 1"}
         AND (e.work_status = 'WORKING' OR mt.id IS NOT NULL)
        ORDER BY e.employee_code`,
      [month, ...scope.params],
    );
    for (const employee of employees) {
      const [current] = await connection.query(
        "SELECT status FROM monthly_timesheets WHERE employee_id = ? AND month_year = ? FOR UPDATE",
        [employee.id, month],
      );
      if (["LOCKED", "PAID"].includes(current[0]?.status)) continue;
      await recalculateEmployeeMonth(connection, employee.id, month, {
        computeSalary: true,
        status: "DRAFT",
      });
      await connection.query(
        `UPDATE monthly_timesheets
            SET confirm_status = 'PENDING',
                confirm_deadline = DATE_ADD(NOW(), INTERVAL ? HOUR),
                confirmed_at = NULL,
                dispute_note = NULL
          WHERE employee_id = ? AND month_year = ?`,
        [deadlineHours, employee.id, month],
      );
    }
    const [rows] = await connection.query(
      `SELECT mt.id, mt.employee_id, mt.month_year, mt.standard_days,
              mt.actual_work_days, mt.paid_leave_days, mt.unpaid_leave_days,
              mt.total_payable_days, mt.late_count, mt.total_late_minutes,
              mt.total_late_penalty, mt.ot_hours_150, mt.ot_hours_200,
              mt.ot_hours_300, mt.estimated_net_salary, mt.salary_breakdown_json,
              mt.confirm_deadline,
              DATE_FORMAT(mt.confirm_deadline, '%Y-%m-%d %H:%i:%s') AS confirm_deadline_text,
              DATE_FORMAT(mt.confirm_deadline, '%Y%m%d%H%i%s') AS deadline_key
         FROM monthly_timesheets mt
        WHERE mt.month_year = ? AND mt.status = 'DRAFT'
        ORDER BY mt.id`,
      [month],
    );
    for (const row of rows) {
      const breakdown = parseJson(row.salary_breakdown_json, {});
      const lateItems = breakdown?.deductions?.late_penalty?.items || [];
      const cutItems = breakdown?.deductions?.workday_cut_days || [];
      const detail = [
        `Công chuẩn ${row.standard_days} · công thực ${row.actual_work_days} · công hưởng lương ${row.total_payable_days}`,
        `Nghỉ có lương ${row.paid_leave_days} · nghỉ không lương ${row.unpaid_leave_days}`,
        `Đi muộn ${row.late_count} lần/${row.total_late_minutes} phút · phạt ${formatMoney(row.total_late_penalty)}đ`,
        `OT 150/200/300: ${row.ot_hours_150}/${row.ot_hours_200}/${row.ot_hours_300} giờ`,
        `Thực lĩnh dự kiến ${formatMoney(row.estimated_net_salary)}đ`,
      ];
      if (lateItems.length) {
        detail.push(
          `Chi tiết phạt: ${lateItems
            .slice(0, 10)
            .map((item) => `${item.date} muộn ${item.late_minutes}p/${formatMoney(item.amount)}đ`)
            .join("; ")}`,
        );
      }
      if (cutItems.length) {
        detail.push(
          `Trừ công: ${cutItems
            .slice(0, 10)
            .map((item) => `${item.date} ${item.base_workday}→${item.final_workday} công`)
            .join("; ")}`,
        );
      }
      const created = await notifyEmployee(connection, row.employee_id, {
        type: "TIMESHEET_REVIEW",
        title: "Đối phiếu lương tháng chờ xác nhận",
        message: `Tháng ${month} — ${detail.join(". ")}. Hạn đối chiếu: ${row.confirm_deadline_text}.`,
        priority: "HIGH",
        action_url: "#/chot-cong",
        action_label: "Xem chi tiết bảng công của tôi",
        require_action: true,
        expires_at: row.confirm_deadline,
        dedupe_key: `TS_REVIEW:${row.id}:${month}:${row.deadline_key}`,
        payload: {
          timesheet_id: row.id,
          month_year: month,
          detail,
          confirm_deadline: row.confirm_deadline_text,
        },
        metadata: { timesheet_id: row.id, month_year: month },
      });
      notifications.push(...created);
    }
    await connection.commit();
    notifications.forEach((row) => publishNotificationRow(row));
    return {
      count: rows.length,
      sent: notifications.length,
      deadline_hours: deadlineHours,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const getMyTimesheet = async (employeeId, month) => {
  validateMonth(month);
  if (!employeeId) throw fail("Tài khoản chưa gắn hồ sơ nhân viên", 403);
  const [rows] = await db.query(
    `SELECT id, employee_id, month_year, standard_days, actual_work_days,
            total_late_penalty, estimated_net_salary, salary_breakdown_json,
            status, confirm_status, confirmed_at, dispute_note, confirm_deadline
       FROM monthly_timesheets WHERE employee_id = ? AND month_year = ? LIMIT 1`,
    [employeeId, month],
  );
  if (!rows.length) return null;
  return {
    ...rows[0],
    salary_breakdown: parseJson(rows[0].salary_breakdown_json, null),
  };
};

export const getMySalaryDetail = async (employeeId, month) => {
  validateMonth(month);
  if (!employeeId) throw fail("Tài khoản chưa gắn hồ sơ nhân viên", 403);
  const [rows] = await db.query(
    `SELECT mt.*, e.employee_code, e.full_name,
            COALESCE(d.department_name, d.name) AS department_name
       FROM monthly_timesheets mt
       JOIN employees e ON e.id = mt.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
      WHERE mt.employee_id = ? AND mt.month_year = ? LIMIT 1`,
    [employeeId, month],
  );
  if (!rows.length) throw fail("Chưa có đối phiếu lương cho kỳ này", 404);
  return {
    ...rows[0],
    salary_breakdown: parseJson(rows[0].salary_breakdown_json, null),
  };
};

const findTimesheetForUser = async (connection, id, user) => {
  const [rows] = await connection.query(
    `SELECT id, employee_id, month_year, status, confirm_status, dispute_note
       FROM monthly_timesheets WHERE id = ? LIMIT 1`,
    [id],
  );
  if (!rows.length) throw fail("Không tìm thấy kỳ công", 404);
  const row = rows[0];
  const privileged =
    ["HR_ADMIN", "SUPER_ADMIN", "CB_PAYROLL"].includes(user?.role_id) ||
    Boolean(user?.permissions?.includes("PAY.RUN_PAYROLL"));
  if (!privileged && Number(user?.employee_id) !== Number(row.employee_id))
    throw fail("Bạn không có quyền với kỳ công này", 403);
  if (["LOCKED", "PAID"].includes(row.status))
    throw fail("Bảng công tháng này đã khóa", 403, "MONTH_LOCKED");
  return row;
};

export const confirmTimesheet = async (id, user) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const row = await findTimesheetForUser(connection, id, user);
    await connection.query(
      "UPDATE monthly_timesheets SET confirm_status = 'CONFIRMED', confirmed_at = NOW(), dispute_note = NULL WHERE id = ?",
      [row.id],
    );
    await resolveReviewNotifications(connection, row.id);
    await connection.commit();
    return { id: row.id, confirm_status: "CONFIRMED" };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const disputeTimesheet = async (id, note, user) => {
  const text = String(note || "").trim();
  if (!text) throw fail("Bắt buộc nhập lý do báo sai sót");
  const connection = await db.getConnection();
  const notifications = [];
  try {
    await connection.beginTransaction();
    const row = await findTimesheetForUser(connection, id, user);
    await connection.query(
      "UPDATE monthly_timesheets SET confirm_status = 'DISPUTED', dispute_note = ?, confirmed_at = NULL WHERE id = ?",
      [text.slice(0, 2000), row.id],
    );
    await resolveReviewNotifications(connection, row.id);
    notifications.push(
      ...(await notifyRoleUsers(connection, ["HR_ADMIN"], {
        type: "TIMESHEET_DISPUTED",
        title: "Nhân viên khiếu nại bảng công",
        message: `Kỳ công ${row.month_year} bị khiếu nại: ${text}`,
        priority: "HIGH",
        action_url: "#/chot-cong",
        require_action: true,
        dedupe_key: `TS_DISPUTE:${row.id}:${Date.now()}`,
        payload: { timesheet_id: row.id, month_year: row.month_year },
        metadata: { timesheet_id: row.id, month_year: row.month_year },
      })),
    );
    await connection.commit();
    notifications.forEach((item) => publishNotificationRow(item));
    return { id: row.id, confirm_status: "DISPUTED", dispute_note: text };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const lockTimesheets = async (month, user, force = false) => {
  validateMonth(month);
  requirePayrollRole(user);
  const lockHandle = await acquireBatchLock(
    month,
    "TIMESHEET_LOCK",
    user?.user_id || null,
  );
  let connection = null;
  const notifications = [];
  try {
    connection = await db.getConnection();
    await connection.beginTransaction();
    const [openRows] = await connection.query(
      "SELECT COUNT(*) AS total FROM monthly_timesheets WHERE month_year = ? AND status = 'OPEN'",
      [month],
    );
    assertNoOpenTimesheets(openRows[0]?.total, month);
    if (!force) {
      const [pending] = await connection.query(
        `SELECT 'LEAVE' AS type, employee_id, work_date FROM leave_requests
          WHERE status = 'PENDING' AND work_date >= CONCAT(?, '-01') AND work_date <= LAST_DAY(CONCAT(?, '-01'))
          UNION ALL
         SELECT 'EMPLOYEE_REQUEST', employee_id, start_date FROM employee_requests
          WHERE status LIKE 'PENDING%' AND start_date >= CONCAT(?, '-01') AND start_date <= LAST_DAY(CONCAT(?, '-01'))
          UNION ALL
         SELECT 'LATE_EXPLANATION', employee_id, work_date FROM attendance_late_explanations
          WHERE approval_status = 'PENDING' AND work_date >= CONCAT(?, '-01') AND work_date <= LAST_DAY(CONCAT(?, '-01'))
          UNION ALL
         SELECT 'OVERTIME', employee_id, work_date FROM overtime_requests
          WHERE status = 'PENDING' AND work_date >= CONCAT(?, '-01') AND work_date <= LAST_DAY(CONCAT(?, '-01'))`,
        [month, month, month, month, month, month, month, month],
      );
      if (pending.length)
        throw fail(
          `Còn ${pending.length} đơn chờ duyệt trong tháng ${month}. Vui lòng xử lý trước khi khóa sổ.`,
          409,
          "TIMESHEET_NOT_READY",
        );
    }
    const [disputed] = await connection.query(
      `SELECT e.employee_code, e.full_name, mt.dispute_note
         FROM monthly_timesheets mt JOIN employees e ON e.id = mt.employee_id
        WHERE mt.month_year = ? AND mt.confirm_status = 'DISPUTED'
        ORDER BY e.employee_code`,
      [month],
    );
    if (disputed.length) {
      const details = disputed
        .slice(0, 5)
        .map(
          (row) =>
            `${row.employee_code} ${row.full_name}${row.dispute_note ? `: ${String(row.dispute_note).slice(0, 80)}` : ""}`,
        )
        .join("; ");
      throw fail(
        `Không thể khóa sổ: còn ${disputed.length} kỳ công đang khiếu nại chưa giải quyết (${details}).`,
        409,
        "TIMESHEET_DISPUTED",
      );
    }
    await connection.query(
      `UPDATE monthly_timesheets
          SET confirm_status = 'CONFIRMED', confirmed_at = NOW()
        WHERE month_year = ? AND confirm_status = 'PENDING'
          AND confirm_deadline IS NOT NULL AND confirm_deadline < NOW()`,
      [month],
    );
    const [result] = await connection.query(
      `UPDATE monthly_timesheets
          SET status = 'LOCKED', locked_by = ?, locked_at = NOW()
        WHERE month_year = ? AND status = 'DRAFT'`,
      [user.user_id, month],
    );
    const [dateRows] = await connection.query(
      "SELECT CURDATE() AS today, LAST_DAY(CONCAT(?, '-01')) AS month_end",
      [month],
    );
    const today = String(dateRows[0]?.today || "").slice(0, 10);
    const monthEnd = String(dateRows[0]?.month_end || "").slice(0, 10);
    const warning =
      today && monthEnd && today < monthEnd
        ? `Bạn đang chốt kỳ ${month} trước ngày cuối tháng (${monthEnd}). Các ngày công phát sinh sau đó sẽ tự động dồn sang kỳ lương tháng sau.`
        : null;
    notifications.push(
      ...(await notifyRoleUsers(connection, ["CB_PAYROLL"], {
        type: "TIMESHEET_LOCKED",
        title: "Đã chốt cứng bảng công",
        message: `Bảng công tháng ${month} đã được chốt cứng, sẵn sàng thanh toán.`,
        priority: "HIGH",
        action_url: "#/chot-cong",
        dedupe_key: `TS_LOCK:${month}`,
        payload: { month_year: month, warning },
        metadata: { month_year: month, warning },
      })),
    );
    await connection.commit();
    notifications.forEach((item) => publishNotificationRow(item));
    return { count: result.affectedRows || 0, month, warning };
  } catch (error) {
    if (connection) await connection.rollback();
    throw error;
  } finally {
    if (connection) connection.release();
    await lockHandle.release();
  }
};

export const reopenTimesheet = async (id, reason, user) => {
  if (!["HR_ADMIN", "SUPER_ADMIN"].includes(user?.role_id))
    throw fail("Chỉ HR/Quản trị được mở khóa bảng công", 403);
  const text = String(reason || "").trim();
  if (!text) throw fail("Bắt buộc nhập lý do mở khóa");
  const connection = await db.getConnection();
  try {
    await ensurePayrollSnapshotSchema(connection);
    await connection.beginTransaction();
    const [rows] = await connection.query(
      "SELECT id, employee_id, month_year, status FROM monthly_timesheets WHERE id = ? LIMIT 1 FOR UPDATE",
      [id],
    );
    if (!rows.length) throw fail("Không tìm thấy kỳ công", 404);
    if (rows[0].status === "PAID")
      throw fail("Kỳ công đã thanh toán, không thể mở khóa", 409, "TIMESHEET_PAID");
    await connection.query(
      `UPDATE monthly_timesheets
          SET status = 'DRAFT', confirm_status = 'PENDING', confirmed_at = NULL,
              dispute_note = NULL, locked_by = NULL, locked_at = NULL,
              reopened_by = ?, reopened_at = NOW(), reopen_reason = ?
        WHERE id = ?`,
      [user.user_id, text.slice(0, 255), id],
    );
    const snapshot = await loadLatestPayrollSnapshot(connection, {
      employeeId: rows[0].employee_id,
      month: rows[0].month_year,
      timesheetId: id,
    });
    if (snapshot?.breakdown) {
      await connection.query(
        `UPDATE monthly_timesheets
            SET estimated_net_salary = ?, salary_breakdown_json = ?
          WHERE id = ?`,
        [
          snapshot.breakdown.estimated_net_salary || 0,
          JSON.stringify(snapshot.breakdown),
          id,
        ],
      );
    }
    await connection.query(
      `UPDATE monthly_timesheets
          SET confirm_status = 'PENDING', confirmed_at = NULL, dispute_note = NULL
        WHERE id = ?`,
      [id],
    );
    await connection.commit();
    return {
      id: Number(id),
      status: "DRAFT",
      restored_from_snapshot: Boolean(snapshot?.breakdown),
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const getSalaryDetail = async (id, user) => {
  const privileged =
    ["HR_ADMIN", "SUPER_ADMIN", "CB_PAYROLL"].includes(user?.role_id) ||
    Boolean(user?.permissions?.includes("PAY.RUN_PAYROLL"));
  const [rows] = await db.query(
    `SELECT mt.*, e.employee_code, e.full_name,
            COALESCE(d.department_name, d.name) AS department_name
       FROM monthly_timesheets mt
       JOIN employees e ON e.id = mt.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
      WHERE mt.id = ? LIMIT 1`,
    [id],
  );
  if (!rows.length) throw fail("Không tìm thấy kỳ công", 404);
  const row = rows[0];
  if (!privileged && Number(user?.employee_id) !== Number(row.employee_id))
    throw fail("Bạn không có quyền xem kỳ công này", 403);
  return {
    ...row,
    salary_breakdown: parseJson(row.salary_breakdown_json, null),
  };
};
