ALTER TABLE attendances
  ADD COLUMN IF NOT EXISTS night_hours DECIMAL(6,2) NOT NULL DEFAULT 0.00;

ALTER TABLE monthly_timesheets
  ADD COLUMN IF NOT EXISTS night_hours DECIMAL(6,2) NOT NULL DEFAULT 0.00;

ALTER TABLE overtime_requests
  ADD COLUMN IF NOT EXISTS requested_ot_type VARCHAR(32) NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS ot_rate_adjust_reason VARCHAR(255) NULL DEFAULT NULL;

UPDATE overtime_requests
   SET requested_ot_type = ot_type
 WHERE requested_ot_type IS NULL AND ot_type IS NOT NULL;

CREATE TABLE IF NOT EXISTS batch_action_locks (
  month_year CHAR(7) NOT NULL,
  action_type VARCHAR(32) NOT NULL,
  request_id CHAR(36) NOT NULL,
  locked_by BIGINT UNSIGNED NULL,
  locked_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  PRIMARY KEY (month_year, action_type),
  KEY idx_batch_lock_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
