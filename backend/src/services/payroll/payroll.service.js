import { db } from "../../config/database.js";
import { acquireBatchLock } from "../../utils/batchLock.js";
import {
  notifyEmployee,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import GoogleSheetsPayrollAdapter from "./googleSheetsPayroll.adapter.js";
import {
  buildPayrollCalculation,
  resolveContractType,
  round2,
  roundMoney,
} from "./payrollFormula.service.js";
import {
  ensurePayrollLawSchema,
  resolveLawConfigForMonth,
} from "./payrollLawConfig.service.js";
import { loadPayrollContext } from "./payrollContext.service.js";
import {
  insertPayrollSnapshot,
  ensurePayrollSnapshotSchema,
} from "./payrollSnapshot.service.js";

const PAYROLL_WRITE_ROLES = ["SUPER_ADMIN", "HR_ADMIN", "CB_PAYROLL"];
const PAYROLL_VIEW_ROLES = [...PAYROLL_WRITE_ROLES, "DIRECTOR"];
const PAYROLL_SOURCE = process.env.PAYROLL_SOURCE || "BACKEND_SINGLE_SOURCE";

const fail = (message, status = 400, code = null) =>
  Object.assign(new Error(message), { status, code });

const validateMonth = (value) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || "")))
    throw fail("Kỳ lương không hợp lệ (YYYY-MM)", 400, "INVALID_MONTH");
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

const assertRole = (user, roles) => {
  if (!roles.includes(user?.role_id))
    throw fail("Bạn không có quyền thực hiện thao tác lương này", 403, "FORBIDDEN");
};

export const canViewOfficialPayroll = (user) =>
  PAYROLL_VIEW_ROLES.includes(user?.role_id);

const ensureTableColumn = async (connection, table, column, definition) => {
  const [rows] = await connection.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column],
  );
  if (!rows.length)
    await connection.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
};

const ensurePayrollColumn = (connection, column, definition) =>
  ensureTableColumn(connection, "payroll_records", column, definition);

const ensurePayrollDependencySchema = async (connection = db) => {
  await ensureTableColumn(connection, "employees", "insurance_region", "VARCHAR(8) NULL");
  await ensureTableColumn(
    connection,
    "employees",
    "meal_cash_allowance",
    "DECIMAL(15,2) NULL DEFAULT 0",
  );
  await ensureTableColumn(
    connection,
    "employees",
    "fuel_allowance",
    "DECIMAL(15,2) NULL DEFAULT 0",
  );
  await ensureTableColumn(
    connection,
    "employees",
    "other_allowance",
    "DECIMAL(15,2) NULL DEFAULT 0",
  );
  await ensureTableColumn(
    connection,
    "contracts",
    "payroll_withholding_exempt",
    "TINYINT(1) NOT NULL DEFAULT 0",
  );
};

export const ensurePayrollSchema = async (connection = db) => {
  await ensurePayrollDependencySchema(connection);
  await connection.query(
    `CREATE TABLE IF NOT EXISTS payroll_records (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      employee_id BIGINT UNSIGNED NOT NULL,
      timesheet_id BIGINT UNSIGNED NULL,
      month_year CHAR(7) NOT NULL,
      workday_salary DECIMAL(15,2) NOT NULL DEFAULT 0,
      ot_pay_total DECIMAL(15,2) NOT NULL DEFAULT 0,
      ot_non_tax DECIMAL(15,2) NOT NULL DEFAULT 0,
      gross_salary DECIMAL(15,2) NOT NULL DEFAULT 0,
      social_insurance DECIMAL(15,2) NOT NULL DEFAULT 0,
      health_insurance DECIMAL(15,2) NOT NULL DEFAULT 0,
      unemployment_insurance DECIMAL(15,2) NOT NULL DEFAULT 0,
      taxable_income DECIMAL(15,2) NOT NULL DEFAULT 0,
      assessable_income DECIMAL(15,2) NOT NULL DEFAULT 0,
      personal_income_tax DECIMAL(15,2) NOT NULL DEFAULT 0,
      late_penalty DECIMAL(15,2) NOT NULL DEFAULT 0,
      net_salary DECIMAL(15,2) NOT NULL DEFAULT 0,
      source VARCHAR(64) NOT NULL DEFAULT 'BACKEND_SINGLE_SOURCE',
      raw_payload_json LONGTEXT NULL,
      snapshot_id BIGINT UNSIGNED NULL,
      law_effective_from DATE NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'DRAFT_IMPORTED',
      published_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_payroll_employee_month (employee_id, month_year),
      KEY idx_payroll_month (month_year)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
  await ensurePayrollColumn(connection, "snapshot_id", "BIGINT UNSIGNED NULL AFTER raw_payload_json");
  await ensurePayrollColumn(connection, "law_effective_from", "DATE NULL AFTER snapshot_id");
  await ensurePayrollSnapshotSchema(connection);
  await ensurePayrollLawSchema(connection);
  const [indexRows] = await connection.query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payroll_records'
        AND INDEX_NAME = 'uq_payroll_employee_month'`,
  );
  if (!indexRows.length) {
    await connection.query(
      `ALTER TABLE payroll_records ADD UNIQUE KEY uq_payroll_employee_month (employee_id, month_year)`,
    );
  }
};

const loadLockedTimesheets = async (connection, month) => {
  const [rows] = await connection.query(
    `SELECT mt.id AS timesheet_id, mt.employee_id, mt.month_year,
             mt.standard_days, mt.total_payable_days,
             mt.ot_hours_150, mt.ot_hours_200, mt.ot_hours_300,
             COALESCE(mt.night_hours, 0) AS night_hours,
             COALESCE(mt.total_late_penalty, 0) AS late_penalty,
             mt.salary_breakdown_json,
             e.employee_code, e.full_name, e.work_status, e.base_salary,
              e.insurance_salary, e.meal_fuel_allowance, e.dependents_count,
              p.position_allowance, e.bank_account, e.bank_name, e.tax_code,
             COALESCE(d.department_name, d.name) AS department_name
        FROM monthly_timesheets mt
        JOIN employees e ON e.id = mt.employee_id
        LEFT JOIN departments d ON d.id = e.department_id
        LEFT JOIN positions p ON p.id = e.position_id
       WHERE mt.month_year = ? AND mt.status = 'LOCKED'
       ORDER BY e.employee_code`,
    [month],
  );
  return rows;
};

export const buildPayrollInput = (row, context = {}) => {
  const breakdown = parseJson(row.salary_breakdown_json, {}) || {};
  const law = context.law || resolveLawConfigForMonth(row.month_year);
  const mealCashRaw = Number(
    context.mealCashAllowance ?? row.meal_cash_allowance ?? 0,
  );
  const legacyMealFuel = Number(row.meal_fuel_allowance ?? 0);
  const mealCashAllowance = mealCashRaw > 0 ? mealCashRaw : legacyMealFuel;
  const fuelAllowance = Number(context.fuelAllowance ?? row.fuel_allowance ?? 0);
  const otherAllowance = Number(
    context.otherAllowance ?? row.other_allowance ?? breakdown.other_allowance ?? 0,
  );
  const sourceContractType = context.sourceContractType || row.work_status || "";
  const contractType = resolveContractType(sourceContractType, {
    contract: context.contract,
    month: row.month_year,
  });

  return {
    employee_code: row.employee_code,
    full_name: row.full_name,
    payroll_month: row.month_year,
    contract_type: contractType,
    source_contract_type: sourceContractType,
    contract: context.contract || null,
    law_config: law,
    lawPayload: context.lawPayload || null,
    insurance_region: context.insuranceRegion || law.defaultRegion || "I",
    withholding_exempt: Boolean(context.withholdingExempt),
    base_salary: roundMoney(row.base_salary),
    insurance_salary: roundMoney(row.insurance_salary),
    meal_cash_allowance: roundMoney(mealCashAllowance),
    fuel_allowance: roundMoney(fuelAllowance),
    meal_fuel_allowance: roundMoney(mealCashAllowance + fuelAllowance),
    position_allowance: roundMoney(row.position_allowance),
    other_allowance: roundMoney(otherAllowance),
    dependents_count: Math.round(
      Number(context.dependentsCount ?? row.dependents_count ?? 0),
    ),
    dependent_details: context.dependents || [],
    standard_days: Number(row.standard_days || 0),
    total_payable_days: Number(row.total_payable_days || 0),
    ot_hours_150: Number(
      breakdown.ot_hours_150 ?? row.ot_hours_150 ?? 0,
    ),
    ot_hours_200: Number(
      breakdown.ot_hours_200 ?? row.ot_hours_200 ?? 0,
    ),
    ot_hours_300: Number(
      breakdown.ot_hours_300 ?? row.ot_hours_300 ?? 0,
    ),
    night_hours: Number(
      breakdown.night_hours ?? row.night_hours ?? 0,
    ),
    late_penalty: roundMoney(row.late_penalty),
    bonus: roundMoney(breakdown.bonus_total ?? 0),
  };
};

const buildCalculationDetails = (row) => {
  const breakdown = parseJson(row.salary_breakdown_json, {}) || {};
  return {
    actualWorkdays: breakdown.actual_workdays ?? row.total_payable_days,
    bonuses: breakdown.earnings?.bonuses || breakdown.bonuses || [],
    penaltyItems: breakdown.deductions?.late_penalty?.items || [],
    workdayCutDays: breakdown.deductions?.workday_cut_days || [],
    otherDisciplines: breakdown.deductions?.other_disciplines || [],
  };
};

const payrollColumns = [
  "employee_id",
  "timesheet_id",
  "month_year",
  "workday_salary",
  "ot_pay_total",
  "ot_non_tax",
  "gross_salary",
  "social_insurance",
  "health_insurance",
  "unemployment_insurance",
  "taxable_income",
  "assessable_income",
  "personal_income_tax",
  "late_penalty",
  "net_salary",
  "source",
  "raw_payload_json",
  "snapshot_id",
  "law_effective_from",
  "status",
];

export const syncCalculatePayroll = async (monthValue, user, adapter = null) => {
  const month = validateMonth(monthValue);
  assertRole(user, PAYROLL_WRITE_ROLES);
  const engine = adapter || new GoogleSheetsPayrollAdapter();
  const lockHandle = await acquireBatchLock(
    month,
    "PAYROLL_SYNC",
    user?.user_id || null,
  );
  try {
  const selectionConnection = await db.getConnection();
  let lockedRows = [];
  let frozenRows = [];
  try {
    await ensurePayrollSchema(selectionConnection);
    await selectionConnection.beginTransaction();
    lockedRows = await loadLockedTimesheets(selectionConnection, month);
    const [frozen] = await selectionConnection.query(
      `SELECT employee_id, status FROM payroll_records
        WHERE month_year = ? AND status IN ('PUBLISHED', 'PAID') FOR UPDATE`,
      [month],
    );
    frozenRows = frozen;
    await selectionConnection.commit();
  } catch (error) {
    await selectionConnection.rollback();
    throw error;
  } finally {
    selectionConnection.release();
  }

  const frozenByEmployee = new Map(
    frozenRows.map((row) => [Number(row.employee_id), row.status]),
  );
  const writableRows = lockedRows.filter(
    (row) => !frozenByEmployee.has(Number(row.employee_id)),
  );
  const skippedFrozen = lockedRows.length - writableRows.length;
  if (!writableRows.length)
    return {
      month,
      count: 0,
      locked_count: lockedRows.length,
      skipped_frozen_count: skippedFrozen,
      frozen_rows: frozenRows,
      mismatches: [],
      spreadsheet_url: engine.getSpreadsheetUrl(),
      note: `Không có kỳ công LOCKED có thể tính lương trong tháng ${month}; ${skippedFrozen} bản ghi đã phát hành/chi trả được giữ nguyên.`,
    };

  const contexts = await Promise.all(
    writableRows.map((row) => loadPayrollContext(db, row.employee_id, month)),
  );
  const inputs = writableRows.map((row, index) =>
    buildPayrollInput(row, contexts[index]),
  );
  const calculations = inputs.map((input, index) =>
    buildPayrollCalculation(input, buildCalculationDetails(writableRows[index])),
  );
  const outputs = calculations.map(({ output, breakdown }) => ({
    ...output,
    employee_code: breakdown.employee_code || output.employee_code,
    full_name: breakdown.full_name || output.full_name,
  }));

  const effectiveLawConfig =
    contexts.find((context) => context?.law)?.law ||
    inputs.find((input) => input?.law_config)?.law_config ||
    null;
  if (typeof engine.writeCalculatedValues === "function")
    await engine.writeCalculatedValues(inputs, outputs, effectiveLawConfig);
  else await engine.calculate(inputs, outputs, effectiveLawConfig);

  const upsertConnection = await db.getConnection();
  try {
    await ensurePayrollSchema(upsertConnection);
    await upsertConnection.beginTransaction();
    for (let index = 0; index < writableRows.length; index++) {
      const row = writableRows[index];
      const input = inputs[index];
      const context = contexts[index];
      const { breakdown, output, result } = calculations[index];
      const snapshotId = await insertPayrollSnapshot(upsertConnection, {
        employee_id: row.employee_id,
        month_year: month,
        timesheet_id: row.timesheet_id,
        input,
        law_config: context.law,
        breakdown,
        output,
        created_by: user?.user_id || null,
      });
      await upsertConnection.query(
        `UPDATE monthly_timesheets
            SET estimated_net_salary = ?, salary_breakdown_json = ?
          WHERE id = ?`,
        [breakdown.estimated_net_salary, JSON.stringify(breakdown), row.timesheet_id],
      );
      const values = [
        row.employee_id,
        row.timesheet_id,
        month,
        output.workday_salary,
        output.ot_pay_total,
        output.ot_non_tax,
        output.gross_salary,
        output.social_insurance,
        output.health_insurance,
        output.unemployment_insurance,
        output.taxable_income,
        output.assessable_income,
        output.personal_income_tax,
        output.late_penalty,
        output.net_salary,
        PAYROLL_SOURCE,
        JSON.stringify({
          input_row: input,
          law_config: context.law,
          snapshot: {
            id: snapshotId,
            breakdown,
            law_config: context.law,
          },
          sheet_row: output,
          computed: result,
        }),
        snapshotId,
        breakdown.law_effective_from,
        "DRAFT_IMPORTED",
      ];
      const updates = payrollColumns
        .filter((column) => !["employee_id", "month_year", "status"].includes(column))
        .map((column) => `${column} = VALUES(${column})`);
      updates.push(
        "status = CASE WHEN status IN ('PUBLISHED', 'PAID') THEN status ELSE 'DRAFT_IMPORTED' END",
        "published_at = CASE WHEN status IN ('PUBLISHED', 'PAID') THEN published_at ELSE NULL END",
        "updated_at = NOW()",
      );
      await upsertConnection.query(
        `INSERT INTO payroll_records (${payrollColumns.join(", ")})
          VALUES (${payrollColumns.map(() => "?").join(", ")})
          ON DUPLICATE KEY UPDATE ${updates.join(", ")}`,
        values,
      );
    }
    await upsertConnection.commit();
  } catch (error) {
    await upsertConnection.rollback();
    throw error;
  } finally {
    upsertConnection.release();
  }

  return {
    month,
    count: writableRows.length,
    locked_count: lockedRows.length,
    skipped_frozen_count: skippedFrozen,
    frozen_rows: frozenRows,
    mismatches: [],
    spreadsheet_url: engine.getSpreadsheetUrl(),
  };
  } finally {
    await lockHandle.release();
  }
};

const payrollSelect = `
  SELECT pr.*, e.employee_code, e.full_name, e.tax_code, e.bank_account, e.bank_name,
          e.base_salary, e.insurance_salary, e.meal_fuel_allowance,
          e.dependents_count, e.work_status,
          COALESCE(d.department_name, d.name) AS department_name, p.position_name,
          COALESCE(mt.estimated_net_salary, 0) AS estimated_net_salary,
          mt.standard_days, mt.total_payable_days, mt.salary_breakdown_json,
          (pr.net_salary - COALESCE(mt.estimated_net_salary, 0)) AS diff_amount
     FROM payroll_records pr
     JOIN employees e ON e.id = pr.employee_id
     LEFT JOIN departments d ON d.id = e.department_id
     LEFT JOIN positions p ON p.id = e.position_id
     LEFT JOIN monthly_timesheets mt
       ON mt.employee_id = pr.employee_id AND mt.month_year = pr.month_year`;

const decoratePayrollRow = (row) => {
  const raw = parseJson(row.raw_payload_json, {}) || {};
  const snapshot = raw.snapshot || {};
  const snapshotBreakdown = snapshot.breakdown || raw.computed || null;
  const timesheetBreakdown = parseJson(row.salary_breakdown_json, null);
  const timesheetMatchesRecord =
    Boolean(timesheetBreakdown) &&
    Math.abs(Number(timesheetBreakdown.gross_salary ?? 0) - Number(row.gross_salary ?? 0)) <= 1 &&
    Math.abs(
      Number(timesheetBreakdown.estimated_net_salary ?? timesheetBreakdown.net_salary ?? 0) -
        Number(row.net_salary ?? 0),
    ) <= 1;
  const effectiveBreakdown =
    snapshotBreakdown || (timesheetMatchesRecord ? timesheetBreakdown : null);
  const snapshotStandardDays =
    snapshotBreakdown?.standard_workdays ?? raw.input?.standard_days ?? null;
  const snapshotPayableDays =
    snapshotBreakdown?.payable_workdays ?? raw.input?.payable_days ?? null;
  const inferredPayableDays =
    !effectiveBreakdown &&
    Number(row.base_salary || 0) > 0 &&
    Number(row.standard_days || 0) > 0 &&
    Number(row.workday_salary || 0) > 0
      ? round2((Number(row.workday_salary) / Number(row.base_salary)) * Number(row.standard_days))
      : null;
  return {
    ...row,
    standard_days:
      snapshotStandardDays !== null && snapshotStandardDays !== undefined
        ? snapshotStandardDays
        : row.standard_days,
    total_payable_days:
      snapshotPayableDays !== null && snapshotPayableDays !== undefined
        ? snapshotPayableDays
        : inferredPayableDays !== null
          ? inferredPayableDays
          : row.total_payable_days,
    salary_breakdown: effectiveBreakdown,
    snapshot_id: row.snapshot_id || snapshot.id || null,
    law_config: snapshot.law_config || raw.law_config || null,
    tax_brackets: snapshot.breakdown?.tax?.brackets || [],
    sheet_row: raw.sheet_row || null,
    diff_amount: round2(row.diff_amount),
  };
};

export const listPayrollRecords = async (monthValue, user) => {
  const month = validateMonth(monthValue);
  await ensurePayrollSchema();
  const privileged = canViewOfficialPayroll(user);
  const [lockedRows] = await db.query(
    "SELECT COUNT(*) AS total FROM monthly_timesheets WHERE month_year = ? AND status = 'LOCKED'",
    [month],
  );
  const lockedCount = Number(lockedRows[0]?.total || 0);
  const params = [month];
  let where = "WHERE pr.month_year = ?";
  if (!privileged) {
    if (!user?.employee_id)
      return {
        month,
        rows: [],
        locked_count: 0,
        needs_sync: false,
        spreadsheet_url: "",
        summary: { gross: 0, insurance: 0, tax: 0, net: 0 },
      };
    where += " AND pr.employee_id = ? AND pr.status IN ('PUBLISHED', 'PAID')";
    params.push(user.employee_id);
  }
  const [rows] = await db.query(
    `${payrollSelect} ${where} ORDER BY e.employee_code`,
    params,
  );
  const decorated = rows.map(decoratePayrollRow);
  return {
    month,
    rows: decorated,
    locked_count: lockedCount,
    needs_sync: privileged && lockedCount > 0 && decorated.length === 0,
    spreadsheet_url: privileged ? new GoogleSheetsPayrollAdapter().getSpreadsheetUrl() : "",
    summary: {
      gross: round2(decorated.reduce((sum, row) => sum + Number(row.gross_salary || 0), 0)),
      insurance: round2(
        decorated.reduce(
          (sum, row) =>
            sum +
            Number(row.social_insurance || 0) +
            Number(row.health_insurance || 0) +
            Number(row.unemployment_insurance || 0),
          0,
        ),
      ),
      tax: round2(decorated.reduce((sum, row) => sum + Number(row.personal_income_tax || 0), 0)),
      net: round2(decorated.reduce((sum, row) => sum + Number(row.net_salary || 0), 0)),
    },
  };
};

export const listMyPayrollHistory = async (user, options = {}) => {
  await ensurePayrollSchema();
  if (!user?.employee_id) {
    return {
      rows: [],
      latest: null,
      total_count: 0,
      years: [],
      summary: { gross: 0, insurance: 0, tax: 0, net: 0 },
    };
  }
  const params = [user.employee_id];
  let where = "WHERE pr.employee_id = ? AND pr.status IN ('PUBLISHED', 'PAID')";
  const rawYear = String(options.year || "").trim();
  if (/^\d{4}$/.test(rawYear)) {
    where += " AND pr.month_year LIKE ?";
    params.push(`${rawYear}-%`);
  }
  const [rows] = await db.query(
    `${payrollSelect} ${where} ORDER BY pr.month_year DESC, pr.id DESC`,
    params,
  );
  const decorated = rows.map(decoratePayrollRow);
  const years = [
    ...new Set(
      decorated
        .map((row) => String(row.month_year || "").slice(0, 4))
        .filter((y) => /^\d{4}$/.test(y)),
    ),
  ].sort((a, b) => b.localeCompare(a));

  return {
    rows: decorated,
    latest: decorated[0] || null,
    total_count: decorated.length,
    years,
    summary: {
      gross: round2(decorated.reduce((sum, row) => sum + Number(row.gross_salary || 0), 0)),
      insurance: round2(
        decorated.reduce(
          (sum, row) =>
            sum +
            Number(row.social_insurance || 0) +
            Number(row.health_insurance || 0) +
            Number(row.unemployment_insurance || 0),
          0,
        ),
      ),
      tax: round2(decorated.reduce((sum, row) => sum + Number(row.personal_income_tax || 0), 0)),
      net: round2(decorated.reduce((sum, row) => sum + Number(row.net_salary || 0), 0)),
    },
  };
};

const selectPayrollForMutation = async (connection, payload, statusFilter = "DRAFT_IMPORTED") => {
  const month = payload.month_year || payload.month;
  const ids = Array.isArray(payload.ids)
    ? payload.ids.map(Number).filter(Boolean)
    : payload.id != null
      ? [Number(payload.id)]
      : [];
  const statuses = Array.isArray(statusFilter) ? statusFilter : [statusFilter];
  const conditions = [`pr.status IN (${statuses.map(() => "?").join(",")})`];
  const params = [...statuses];
  if (month) {
    validateMonth(month);
    conditions.push("pr.month_year = ?");
    params.push(month);
  }
  if (ids.length) {
    conditions.push(`pr.id IN (${ids.map(() => "?").join(",")})`);
    params.push(...ids);
  }
  const [rows] = await connection.query(
    `SELECT pr.id, pr.employee_id, pr.month_year, pr.status, pr.gross_salary, pr.net_salary, e.employee_code, e.full_name
       FROM payroll_records pr JOIN employees e ON e.id = pr.employee_id
      WHERE ${conditions.join(" AND ")}`,
    params,
  );
  return { rows, conditions, params };
};

const notifyPayrollEmployees = async (
  connection,
  rows,
  type,
  title,
  messageOf,
  dedupeSuffix = "",
) => {
  const notifications = [];
  for (const row of rows) {
    const dedupeKey = dedupeSuffix
      ? `${type}:${row.id}:${row.month_year}:${dedupeSuffix}`
      : `${type}:${row.id}:${row.month_year}`;
    const resolvedStatus = type === "PAYROLL_PAID" ? "PAID" : "PUBLISHED";
    const meta = {
      payroll_id: row.id,
      month_year: row.month_year,
      status: resolvedStatus,
      gross_salary: Number(row.gross_salary || 0),
      net_salary: Number(row.net_salary || 0),
    };
    const created = await notifyEmployee(connection, row.employee_id, {
      type,
      title,
      message: messageOf(row),
      priority: "HIGH",
      action_url: "#/phieu-luong",
      action_label: "Xem phiếu lương",
      require_action: true,
      dedupe_key: dedupeKey,
      payload: meta,
      metadata: meta,
    });
    notifications.push(...created);
  }
  return notifications;
};

export const publishPayrollRecords = async (payload = {}, user) => {
  assertRole(user, PAYROLL_WRITE_ROLES);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await ensurePayrollSchema(connection);
    const { rows, conditions, params } = await selectPayrollForMutation(
      connection,
      payload,
      "DRAFT_IMPORTED",
    );
    if (!rows.length) {
      const { rows: publishedRows } = await selectPayrollForMutation(
        connection,
        payload,
        "PUBLISHED",
      );
      if (publishedRows.length && payload.resend) {
        const notifications = await notifyPayrollEmployees(
          connection,
          publishedRows,
          "PAYROLL_PUBLISHED",
          "Phiếu lương đã được phát hành",
          (row) =>
            `Phiếu lương tháng ${row.month_year} của bạn đã được phát hành. Vui lòng đối chiếu và tải phiếu lương.`,
          String(Date.now()),
        );
        await connection.commit();
        notifications.forEach((item) => publishNotificationRow(item));
        return {
          count: publishedRows.length,
          notified: notifications.length,
          already_published: publishedRows.length,
          resent: true,
        };
      }
      await connection.commit();
      return {
        count: 0,
        notified: 0,
        already_published: publishedRows.length,
        resent: false,
      };
    }
    await connection.query(
      `UPDATE payroll_records SET status = 'PUBLISHED', published_at = NOW(), updated_at = NOW()
        WHERE ${conditions.join(" AND ").replace(/pr\./g, "")}`,
      params,
    );
    const notifications = await notifyPayrollEmployees(
      connection,
      rows,
      "PAYROLL_PUBLISHED",
      "Phiếu lương đã được phát hành",
      (row) => `Phiếu lương tháng ${row.month_year} của bạn đã được phát hành. Vui lòng đối chiếu và tải phiếu lương.`,
      String(Date.now()),
    );
    await connection.commit();
    notifications.forEach((item) => publishNotificationRow(item));
    return {
      count: rows.length,
      notified: notifications.length,
      already_published: 0,
      resent: false,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const markPayrollPaid = async (payload = {}, user) => {
  assertRole(user, PAYROLL_WRITE_ROLES);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await ensurePayrollSchema(connection);
    const month = payload.month_year || payload.month;
    const ids = Array.isArray(payload.ids)
      ? payload.ids.map(Number).filter(Boolean)
      : payload.id != null
        ? [Number(payload.id)]
        : [];
    const conditions = ["pr.status IN ('PUBLISHED', 'DRAFT_IMPORTED')"];
    const params = [];
    if (month) {
      validateMonth(month);
      conditions.push("pr.month_year = ?");
      params.push(month);
    }
    if (ids.length) {
      conditions.push(`pr.id IN (${ids.map(() => "?").join(",")})`);
      params.push(...ids);
    }
    const [rows] = await connection.query(
      `SELECT pr.id, pr.employee_id, pr.month_year, pr.timesheet_id, pr.gross_salary, pr.net_salary, e.employee_code, e.full_name
         FROM payroll_records pr JOIN employees e ON e.id = pr.employee_id
        WHERE ${conditions.join(" AND ")}`,
      params,
    );
    if (!rows.length) {
      await connection.commit();
      return { count: 0 };
    }
    const payrollParams = [...params];
    await connection.query(
      `UPDATE payroll_records pr SET pr.status = 'PAID', pr.updated_at = NOW()
        WHERE ${conditions.join(" AND ").replace(/pr\./g, "")}`,
      payrollParams,
    );
    for (const row of rows) {
      if (row.timesheet_id)
        await connection.query(
          "UPDATE monthly_timesheets SET status = 'PAID' WHERE id = ?",
          [row.timesheet_id],
        );
    }
    const notifications = await notifyPayrollEmployees(
      connection,
      rows,
      "PAYROLL_PAID",
      "Lương đã được chi trả",
      (row) => `Khoản lương tháng ${row.month_year} đã được chi trả. Cảm ơn bạn đã làm việc!`,
    );
    await connection.commit();
    notifications.forEach((item) => publishNotificationRow(item));
    return { count: rows.length };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const getPayslipRecord = async (id, user) => {
  const [rows] = await db.query(`${payrollSelect} WHERE pr.id = ? LIMIT 1`, [id]);
  if (!rows.length) throw fail("Không tìm thấy phiếu lương", 404, "PAYSLIP_NOT_FOUND");
  const row = rows[0];
  const privileged = canViewOfficialPayroll(user);
  if (!privileged && Number(user?.employee_id) !== Number(row.employee_id))
    throw fail("Bạn không có quyền tải phiếu lương này", 403, "FORBIDDEN");
  if (!privileged && !["PUBLISHED", "PAID"].includes(row.status))
    throw fail("Phiếu lương chưa được phát hành", 403, "PAYSLIP_NOT_PUBLISHED");
  return decoratePayrollRow(row);
};

export const getPayrollExportRows = async (monthValue, user) => {
  if (!canViewOfficialPayroll(user))
    throw fail("Bạn không có quyền xuất bảng lương", 403, "FORBIDDEN");
  return (await listPayrollRecords(monthValue, user)).rows;
};
