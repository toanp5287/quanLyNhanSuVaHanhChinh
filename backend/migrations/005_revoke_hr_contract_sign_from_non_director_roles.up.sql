-- 005_revoke_hr_contract_sign_from_non_director_roles.up.sql
-- Purpose: Revoke HR.CONTRACT_SIGN from CB_PAYROLL, OFFICE_ADMIN, SUPER_ADMIN.
-- Reason: Contract approval/rejection/signing is restricted to DIRECTOR in application code.
-- Scope: role_permissions only; does not delete permissions/roles rows.
-- Run only after approval.

-- Pre-check (report/review):
-- SELECT p.id, p.permission_code, rp.role_id
-- FROM role_permissions rp
-- JOIN permissions p ON p.id = rp.permission_id
-- WHERE p.permission_code = 'HR.CONTRACT_SIGN'
-- ORDER BY rp.role_id;

DELETE rp
FROM role_permissions rp
INNER JOIN permissions p ON p.id = rp.permission_id
WHERE p.permission_code = 'HR.CONTRACT_SIGN'
  AND rp.role_id IN ('CB_PAYROLL', 'OFFICE_ADMIN', 'SUPER_ADMIN');

-- Post-check:
-- SELECT p.id, p.permission_code, rp.role_id
-- FROM role_permissions rp
-- JOIN permissions p ON p.id = rp.permission_id
-- WHERE p.permission_code = 'HR.CONTRACT_SIGN'
-- ORDER BY rp.role_id;
