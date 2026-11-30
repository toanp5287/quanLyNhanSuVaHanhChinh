-- 005_revoke_hr_contract_sign_from_non_director_roles.down.sql
-- Restores HR.CONTRACT_SIGN assignments revoked by 005 up migration.
-- Run only after approval.

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT src.role_id, p.id
FROM (
  SELECT 'CB_PAYROLL' AS role_id
  UNION ALL SELECT 'OFFICE_ADMIN'
  UNION ALL SELECT 'SUPER_ADMIN'
) AS src
INNER JOIN permissions p ON p.permission_code = 'HR.CONTRACT_SIGN';
