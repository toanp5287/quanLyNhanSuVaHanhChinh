DROP TABLE IF EXISTS batch_action_locks;

ALTER TABLE overtime_requests
  DROP COLUMN IF EXISTS ot_rate_adjust_reason,
  DROP COLUMN IF EXISTS requested_ot_type;

ALTER TABLE monthly_timesheets
  DROP COLUMN IF EXISTS night_hours;

ALTER TABLE attendances
  DROP COLUMN IF EXISTS night_hours;
