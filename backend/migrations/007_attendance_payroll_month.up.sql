ALTER TABLE attendances
  ADD COLUMN IF NOT EXISTS payroll_month_year VARCHAR(7) NULL AFTER work_date;

ALTER TABLE attendances
  ADD INDEX IF NOT EXISTS idx_attendance_payroll_month (employee_id, payroll_month_year);

UPDATE attendances
   SET payroll_month_year = DATE_FORMAT(work_date, '%Y-%m')
 WHERE payroll_month_year IS NULL;
