DROP TABLE IF EXISTS payroll_calculation_snapshots;
DROP TABLE IF EXISTS payroll_law_configs;

ALTER TABLE payroll_records DROP COLUMN IF EXISTS law_effective_from;
ALTER TABLE payroll_records DROP COLUMN IF EXISTS snapshot_id;

ALTER TABLE contracts DROP COLUMN IF EXISTS payroll_withholding_exempt;

ALTER TABLE employees DROP COLUMN IF EXISTS other_allowance;
ALTER TABLE employees DROP COLUMN IF EXISTS fuel_allowance;
ALTER TABLE employees DROP COLUMN IF EXISTS meal_cash_allowance;
ALTER TABLE employees DROP COLUMN IF EXISTS insurance_region;
