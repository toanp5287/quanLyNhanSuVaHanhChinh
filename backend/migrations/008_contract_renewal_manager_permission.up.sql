INSERT INTO permissions (id, module_code, permission_code, name, action)
SELECT 'P31', 'M01_HR', 'contract_renewal.evaluate', 'Đánh giá nguyện vọng tái ký hợp đồng của nhân viên', 'APPROVE'
WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE permission_code = 'contract_renewal.evaluate')
  AND NOT EXISTS (SELECT 1 FROM permissions WHERE id = 'P31');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT 'MANAGER', id FROM permissions WHERE permission_code = 'contract_renewal.evaluate';
