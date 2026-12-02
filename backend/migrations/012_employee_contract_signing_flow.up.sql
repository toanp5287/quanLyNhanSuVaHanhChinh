-- 012_employee_contract_signing_flow.up.sql
-- Support HR -> Employee review/sign (or revision request) -> HR -> Director approve & sign flow.

ALTER TABLE contracts
  ADD COLUMN IF NOT EXISTS employee_sent_at DATETIME NULL,
  ADD COLUMN IF NOT EXISTS employee_sent_by INT NULL,
  ADD COLUMN IF NOT EXISTS employee_signed_at DATETIME NULL,
  ADD COLUMN IF NOT EXISTS signed_by_company_user_id INT NULL,
  ADD COLUMN IF NOT EXISTS signed_by_company_name VARCHAR(150) NULL,
  ADD COLUMN IF NOT EXISTS signed_by_employee_id INT NULL,
  ADD COLUMN IF NOT EXISTS signed_by_employee_name VARCHAR(150) NULL;

ALTER TABLE contract_signatures
  ADD COLUMN IF NOT EXISTS signer_party VARCHAR(20) NOT NULL DEFAULT 'COMPANY' AFTER signer_role;

UPDATE contract_signatures
   SET signer_party = 'EMPLOYEE'
 WHERE UPPER(COALESCE(signer_role, '')) = 'EMPLOYEE';

SET @drop_sub_idx = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_signatures'
      AND INDEX_NAME = 'uk_contract_signatures_submission') > 0,
  'ALTER TABLE contract_signatures DROP INDEX uk_contract_signatures_submission',
  'SELECT 1'
);
PREPARE stmt_drop_sub_idx FROM @drop_sub_idx;
EXECUTE stmt_drop_sub_idx;
DEALLOCATE PREPARE stmt_drop_sub_idx;

SET @add_sub_idx = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_signatures'
      AND INDEX_NAME = 'idx_contract_signatures_submission') = 0,
  'ALTER TABLE contract_signatures ADD INDEX idx_contract_signatures_submission (submission_id)',
  'SELECT 1'
);
PREPARE stmt_add_sub_idx FROM @add_sub_idx;
EXECUTE stmt_add_sub_idx;
DEALLOCATE PREPARE stmt_add_sub_idx;

SET @drop_ver_idx = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_signatures'
      AND INDEX_NAME = 'uk_contract_signatures_contract_version') > 0,
  'ALTER TABLE contract_signatures DROP INDEX uk_contract_signatures_contract_version',
  'SELECT 1'
);
PREPARE stmt_drop_ver_idx FROM @drop_ver_idx;
EXECUTE stmt_drop_ver_idx;
DEALLOCATE PREPARE stmt_drop_ver_idx;

SET @add_ver_party_idx = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_signatures'
      AND INDEX_NAME = 'uk_contract_signatures_contract_version_party') = 0,
  'ALTER TABLE contract_signatures ADD UNIQUE KEY uk_contract_signatures_contract_version_party (contract_id, version_no, signer_party)',
  'SELECT 1'
);
PREPARE stmt_add_ver_party_idx FROM @add_ver_party_idx;
EXECUTE stmt_add_ver_party_idx;
DEALLOCATE PREPARE stmt_add_ver_party_idx;

ALTER TABLE contract_approval_logs
  MODIFY action ENUM(
    'CREATE',
    'EDIT_SAVE_DOCX',
    'SEND_TO_EMPLOYEE',
    'EMPLOYEE_SIGN',
    'EMPLOYEE_REVISION_REQUEST',
    'SUBMIT_APPROVAL',
    'DIRECTOR_APPROVE',
    'DIRECTOR_REJECT',
    'SIGN_OFFICIAL',
    'SIGN_REVISION_REQUEST',
    'TERMINATE',
    'FILE_UPLOAD',
    'FILE_REPLACE',
    'FILE_DELETE'
  ) NOT NULL;
