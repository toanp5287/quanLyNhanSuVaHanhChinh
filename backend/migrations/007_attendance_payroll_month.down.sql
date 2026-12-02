ALTER TABLE attendances
  DROP INDEX IF EXISTS idx_attendance_payroll_month,
  DROP COLUMN IF EXISTS payroll_month_year;
