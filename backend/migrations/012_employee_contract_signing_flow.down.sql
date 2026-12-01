-- 012_employee_contract_signing_flow.down.sql
ALTER TABLE contracts
  DROP COLUMN IF EXISTS employee_signed_at,
  DROP COLUMN IF EXISTS employee_sent_by,
  DROP COLUMN IF EXISTS employee_sent_at;

ALTER TABLE contract_signatures
  DROP COLUMN IF EXISTS signer_party;
