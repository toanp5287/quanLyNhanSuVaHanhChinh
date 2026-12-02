-- Rollback Migration 013: Transparent Data-Driven Contract Renewal Evaluation
-- Only removes newly added objects/columns; preserves all pre-existing tables & columns.

DELETE FROM work_histories
 WHERE decision_code IN ('WH-SEED-84-01', 'WH-SEED-84-02', 'WH-SEED-68-01', 'WH-SEED-68-02');

DROP TABLE IF EXISTS project_members;

DELETE FROM projects
 WHERE project_code IN ('PRJ-HRM-2026-01', 'PRJ-HRM-2026-02', 'PRJ-OPS-2026-03');

ALTER TABLE contract_renewals
  DROP COLUMN IF EXISTS evaluation_snapshot,
  DROP COLUMN IF EXISTS reject_reason_group,
  DROP COLUMN IF EXISTS proposed_salary_note,
  DROP COLUMN IF EXISTS discrepancy_explanation,
  DROP COLUMN IF EXISTS is_discrepancy_flagged,
  DROP COLUMN IF EXISTS rating_grade,
  DROP COLUMN IF EXISTS system_suggested_score,
  DROP COLUMN IF EXISTS total_score,
  DROP COLUMN IF EXISTS score_teamwork,
  DROP COLUMN IF EXISTS score_attendance_discipline,
  DROP COLUMN IF EXISTS score_expertise,
  DROP COLUMN IF EXISTS score_project_deadline;

ALTER TABLE projects
  DROP COLUMN IF EXISTS actual_end_date,
  DROP COLUMN IF EXISTS deadline_date,
  DROP COLUMN IF EXISTS department_name;

ALTER TABLE work_histories
  DROP COLUMN IF EXISTS created_at,
  DROP COLUMN IF EXISTS position_title,
  DROP COLUMN IF EXISTS department_name,
  DROP COLUMN IF EXISTS end_date,
  DROP COLUMN IF EXISTS start_date,
  DROP COLUMN IF EXISTS event_type;
