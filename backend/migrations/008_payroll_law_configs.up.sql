CREATE TABLE IF NOT EXISTS payroll_law_configs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  config_key VARCHAR(64) NOT NULL,
  region_code VARCHAR(8) NOT NULL DEFAULT 'ALL',
  effective_from DATE NOT NULL,
  effective_to DATE NULL,
  payload_json LONGTEXT NOT NULL,
  note VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_payroll_law_effective (config_key, region_code, effective_from),
  KEY idx_payroll_law_range (config_key, effective_from, effective_to)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS insurance_region VARCHAR(8) NULL AFTER dependents_count;
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS meal_cash_allowance DECIMAL(15,2) NULL DEFAULT 0 AFTER meal_fuel_allowance;
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS fuel_allowance DECIMAL(15,2) NULL DEFAULT 0 AFTER meal_cash_allowance;
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS other_allowance DECIMAL(15,2) NULL DEFAULT 0 AFTER fuel_allowance;

ALTER TABLE contracts
  ADD COLUMN IF NOT EXISTS payroll_withholding_exempt TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS payroll_calculation_snapshots (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE payroll_records
  ADD COLUMN IF NOT EXISTS snapshot_id BIGINT UNSIGNED NULL AFTER raw_payload_json;
ALTER TABLE payroll_records
  ADD COLUMN IF NOT EXISTS law_effective_from DATE NULL AFTER snapshot_id;

INSERT IGNORE INTO payroll_law_configs
  (config_key, region_code, effective_from, effective_to, payload_json, note)
VALUES
  ('VN_PAYROLL_MONTHLY', 'ALL', '1900-01-01', '2026-06-30',
   '{"socialInsuranceRate":0.08,"healthInsuranceRate":0.015,"unemploymentInsuranceRate":0.01,"socialHealthCap":46800000,"unemploymentCap":106200000,"personalDeduction":15500000,"dependentDeduction":6200000,"probationTaxRate":0.1,"probationTaxThreshold":2000000,"mealCashExemptLimit":null,"unpaidInsuranceThreshold":14,"defaultRegion":"I","regions":{"I":{"minWage":0,"unemploymentCap":106200000},"II":{"minWage":0,"unemploymentCap":106200000},"III":{"minWage":0,"unemploymentCap":106200000},"IV":{"minWage":0,"unemploymentCap":106200000}},"taxBrackets":[{"from":0,"to":10000000,"rate":0.05},{"from":10000000,"to":30000000,"rate":0.1},{"from":30000000,"to":60000000,"rate":0.2},{"from":60000000,"to":100000000,"rate":0.3},{"from":100000000,"to":null,"rate":0.35}]}',
   'Luật áp dụng trước 01/07/2026: trần BH 46,8tr, ngưỡng khấu trừ 2tr'),
  ('VN_PAYROLL_MONTHLY', 'ALL', '2026-07-01', NULL,
   '{"socialInsuranceRate":0.08,"healthInsuranceRate":0.015,"unemploymentInsuranceRate":0.01,"socialHealthCap":50600000,"unemploymentCap":106200000,"personalDeduction":15500000,"dependentDeduction":6200000,"probationTaxRate":0.1,"probationTaxThreshold":5000000,"mealCashExemptLimit":1200000,"unpaidInsuranceThreshold":14,"defaultRegion":"I","regions":{"I":{"minWage":5310000,"unemploymentCap":106200000},"II":{"minWage":4730000,"unemploymentCap":94600000},"III":{"minWage":4140000,"unemploymentCap":82800000},"IV":{"minWage":3700000,"unemploymentCap":74000000}},"taxBrackets":[{"from":0,"to":10000000,"rate":0.05},{"from":10000000,"to":30000000,"rate":0.1},{"from":30000000,"to":60000000,"rate":0.2},{"from":60000000,"to":100000000,"rate":0.3},{"from":100000000,"to":null,"rate":0.35}]}',
   'NĐ 253/2026/NĐ-CP từ 01/07/2026: trần BH 50,6tr, khấu trừ 5tr, ăn ca 1,2tr/tháng');
