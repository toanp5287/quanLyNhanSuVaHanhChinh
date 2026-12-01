DELETE rp
FROM role_permissions rp
INNER JOIN permissions p ON p.id = rp.permission_id
WHERE p.permission_code = 'contract_renewal.evaluate'
  AND rp.role_id = 'MANAGER';

DELETE FROM permissions WHERE permission_code = 'contract_renewal.evaluate';
