import { db } from "../../config/database.js";

export const ensurePayrollSnapshotSchema = async (connection = db) => {
  await connection.query(
    `CREATE TABLE IF NOT EXISTS payroll_calculation_snapshots (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      employee_id BIGINT UNSIGNED NOT NULL,
      month_year CHAR(7) NOT NULL,
      timesheet_id BIGINT UNSIGNED NULL,
      input_json LONGTEXT NOT NULL,
      law_config_json LONGTEXT NOT NULL,
      breakdown_json LONGTEXT NOT NULL,
      output_json LONGTEXT NOT NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_payroll_snapshot_employee_month (employee_id, month_year, id),
      KEY idx_payroll_snapshot_timesheet (timesheet_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
};

const stringify = (value) => JSON.stringify(value ?? null);

export const insertPayrollSnapshot = async (connection, payload = {}) => {
  const [result] = await connection.query(
    `INSERT INTO payroll_calculation_snapshots
      (employee_id, month_year, timesheet_id, input_json, law_config_json,
       breakdown_json, output_json, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      payload.employee_id,
      payload.month_year,
      payload.timesheet_id ?? null,
      stringify(payload.input),
      stringify(payload.law_config),
      stringify(payload.breakdown),
      stringify(payload.output),
      payload.created_by ?? null,
    ],
  );
  return Number(result.insertId);
};

export const loadLatestPayrollSnapshot = async (
  connection,
  { employeeId, month, timesheetId = null } = {},
) => {
  const conditions = ["employee_id = ?", "month_year = ?"];
  const params = [employeeId, month];
  if (timesheetId != null) {
    conditions.push("timesheet_id = ?");
    params.push(timesheetId);
  }
  const [rows] = await connection.query(
    `SELECT id, employee_id, month_year, timesheet_id, input_json,
            law_config_json, breakdown_json, output_json, created_at
       FROM payroll_calculation_snapshots
      WHERE ${conditions.join(" AND ")}
      ORDER BY id DESC
      LIMIT 1`,
    params,
  );
  if (!rows.length) return null;
  const row = rows[0];
  const parse = (value) => {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  };
  return {
    id: Number(row.id),
    employee_id: Number(row.employee_id),
    month_year: row.month_year,
    timesheet_id: row.timesheet_id == null ? null : Number(row.timesheet_id),
    input: parse(row.input_json),
    law_config: parse(row.law_config_json),
    breakdown: parse(row.breakdown_json),
    output: parse(row.output_json),
    created_at: row.created_at,
  };
};
