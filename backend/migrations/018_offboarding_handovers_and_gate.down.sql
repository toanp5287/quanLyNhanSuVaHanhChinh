-- Rollback Migration 018: Offboarding Handovers & Handover Gate

ALTER TABLE contract_terminations
  DROP COLUMN IF EXISTS no_notice_penalty,
  DROP COLUMN IF EXISTS override_gate_note,
  DROP COLUMN IF EXISTS override_handover_gate,
  DROP COLUMN IF EXISTS asset_handover_file_id,
  DROP COLUMN IF EXISTS work_handover_file_id,
  DROP COLUMN IF EXISTS asset_handover_id,
  DROP COLUMN IF EXISTS work_handover_id,
  DROP COLUMN IF EXISTS renewal_case_id;

DROP TABLE IF EXISTS asset_handovers;
DROP TABLE IF EXISTS work_handover_items;
DROP TABLE IF EXISTS work_handovers;
