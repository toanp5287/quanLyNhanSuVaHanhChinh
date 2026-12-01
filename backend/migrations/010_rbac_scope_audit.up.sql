-- Migration 010: Normalize RBAC (ESS vs Management permissions, role scope/version, audit logs)
-- Idempotent for MySQL 8 / TiDB

-- 1. Add is_ess to permissions if missing
SET @has_is_ess := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'permissions' AND COLUMN_NAME = 'is_ess'
);
SET @sql := IF(@has_is_ess = 0,
  'ALTER TABLE permissions ADD COLUMN is_ess TINYINT(1) NOT NULL DEFAULT 0 AFTER action',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Add is_system and perm_version to roles if missing
SET @has_is_system := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'roles' AND COLUMN_NAME = 'is_system'
);
SET @sql := IF(@has_is_system = 0,
  'ALTER TABLE roles ADD COLUMN is_system TINYINT(1) NOT NULL DEFAULT 0 AFTER description',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_perm_version := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'roles' AND COLUMN_NAME = 'perm_version'
);
SET @sql := IF(@has_perm_version = 0,
  'ALTER TABLE roles ADD COLUMN perm_version INT NOT NULL DEFAULT 1 AFTER is_system',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. Create rbac_audit_logs table
CREATE TABLE IF NOT EXISTS rbac_audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_id INT NULL,
  target_role_id VARCHAR(30) NOT NULL,
  action VARCHAR(50) NOT NULL,
  before_json LONGTEXT NULL,
  after_json LONGTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_rbac_audit_role (target_role_id, created_at),
  KEY idx_rbac_audit_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Lock the 7 core system roles & enforce canonical data_scope
UPDATE roles SET is_system = 1, data_scope = 'ALL'        WHERE id = 'SUPER_ADMIN';
UPDATE roles SET is_system = 1, data_scope = 'ALL'        WHERE id = 'DIRECTOR';
UPDATE roles SET is_system = 1, data_scope = 'ALL'        WHERE id = 'HR_ADMIN';
UPDATE roles SET is_system = 1, data_scope = 'DEPARTMENT' WHERE id = 'MANAGER';
UPDATE roles SET is_system = 1, data_scope = 'ALL'        WHERE id = 'CB_PAYROLL';
UPDATE roles SET is_system = 1, data_scope = 'ALL'        WHERE id = 'OFFICE_ADMIN';
UPDATE roles SET is_system = 1, data_scope = 'SELF'       WHERE id = 'EMPLOYEE';

-- 5. Upsert ESS.* permissions (Module 11 - Self Service) using non-colliding IDs ESS01..ESS07
INSERT INTO permissions (id, module_code, permission_code, name, action, is_ess) VALUES
  ('ESS01', 'M11_ESS', 'ESS.CHECKIN_FACEID',      'Điểm danh chấm công FaceID cá nhân',            'CREATE', 1),
  ('ESS02', 'M11_ESS', 'ESS.ATTENDANCE_VIEW',     'Xem lịch sử chấm công cá nhân',                 'VIEW',   1),
  ('ESS03', 'M11_ESS', 'ESS.LATE_EXPLAIN_CREATE', 'Nộp & theo dõi giải trình đi muộn cá nhân',     'CREATE', 1),
  ('ESS04', 'M11_ESS', 'ESS.LEAVE_CREATE',        'Tạo & theo dõi đơn từ trực tuyến cá nhân',      'CREATE', 1),
  ('ESS05', 'M11_ESS', 'ESS.PAYSLIP_VIEW',        'Xem phiếu lương & lịch sử lương cá nhân',       'VIEW',   1),
  ('ESS06', 'M11_ESS', 'ESS.TIMESHEET_CONFIRM',   'Đối chiếu & xác nhận bảng công tháng cá nhân',  'UPDATE', 1),
  ('ESS07', 'M11_ESS', 'ESS.PROFILE_VIEW',        'Xem & cập nhật hồ sơ cá nhân',                  'VIEW',   1)
ON DUPLICATE KEY UPDATE
  module_code = VALUES(module_code),
  permission_code = VALUES(permission_code),
  name = VALUES(name),
  action = VALUES(action),
  is_ess = 1;

-- Normalize existing ESS / self-service permissions
UPDATE permissions SET module_code = 'M11_ESS', is_ess = 1
 WHERE permission_code LIKE 'ESS.%'
    OR permission_code IN ('PAY.VIEW_OWN_PAYSLIP', 'ATT.LATE_EXPLAIN_SELF');

-- Ensure all other permissions (M00..M10, M12) are management permissions (is_ess = 0)
UPDATE permissions SET is_ess = 0
 WHERE module_code <> 'M11_ESS'
   AND permission_code NOT LIKE 'ESS.%'
   AND permission_code NOT IN ('PAY.VIEW_OWN_PAYSLIP', 'ATT.LATE_EXPLAIN_SELF');

-- Normalize legacy module_code 'HR' -> 'M01_HR'
UPDATE permissions SET module_code = 'M01_HR' WHERE module_code = 'HR';

-- 6. Reset & seed default role_permissions for the 7 core roles safely
-- 6.1 EMPLOYEE (SELF): ONLY is_ess = 1 permissions (remove all M01-M10 management permissions!)
DELETE FROM role_permissions WHERE role_id = 'EMPLOYEE';
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT 'EMPLOYEE', id FROM permissions WHERE is_ess = 1;

-- 6.2 MANAGER (DEPARTMENT): ESS.* + department management/approval permissions
DELETE FROM role_permissions WHERE role_id = 'MANAGER';
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT 'MANAGER', id FROM permissions
 WHERE is_ess = 1
    OR permission_code IN (
      'HR.PROFILE_VIEW',
      'ATT.VIEW',
      'ATT.SHIFT_OT_MANAGE',
      'ATT.LATE_EXPLAIN_APPROVE',
      'LEAVE.VIEW_REQUEST',
      'LEAVE.APPROVE',
      'REC.MANAGE',
      'EVAL.SELF_ASSESS',
      'EVAL.REVIEW_9BOX',
      'ASSET.VIEW_OWN',
      'contract_renewal.evaluate',
      'contract_renewal.history.own'
    );

-- 6.3 HR_ADMIN (ALL): ESS.* + HR, Contract (except Director sign), Attendance, Leave, Recruit, Training, Eval
DELETE FROM role_permissions WHERE role_id = 'HR_ADMIN';
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT 'HR_ADMIN', id FROM permissions
 WHERE is_ess = 1
    OR permission_code IN (
      'HR.PROFILE_VIEW',
      'HR.PROFILE_MANAGE',
      'HR.CONTRACT_MANAGE',
      'HR.REWARD_DISCIPLINE',
      'ATT.VIEW',
      'ATT.SHIFT_OT_MANAGE',
      'ATT.LATE_EXPLAIN_APPROVE',
      'ATT.LATE_EXPLAIN_HR_VERIFY',
      'ATT.LATE_EXPLAIN_POLICY',
      'LEAVE.VIEW_REQUEST',
      'LEAVE.APPROVE',
      'LEAVE.QUOTA_MANAGE',
      'REC.MANAGE',
      'TRN.VIEW_JOIN',
      'TRN.MANAGE',
      'EVAL.SELF_ASSESS',
      'EVAL.REVIEW_9BOX',
      'BI.DASHBOARD_VIEW',
      'contract_renewal.evaluate',
      'contract_renewal.review_salary',
      'contract_renewal.history',
      'contract_renewal.cancel'
    );

-- 6.4 CB_PAYROLL (ALL): ESS.* + Timesheet, Payroll, Attendance policy, Insurance, P3, BI
DELETE FROM role_permissions WHERE role_id = 'CB_PAYROLL';
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT 'CB_PAYROLL', id FROM permissions
 WHERE is_ess = 1
    OR permission_code IN (
      'HR.PROFILE_VIEW',
      'ATT.VIEW',
      'ATT.SHIFT_OT_MANAGE',
      'ATT.LATE_EXPLAIN_POLICY',
      'INS.BHXH_MANAGE',
      'INS.MATERNITY_ACCIDENT',
      'P3.VIEW',
      'P3.CALCULATE_APPROVE',
      'PAY.RUN_PAYROLL',
      'PAY.VIEW_PAYROLL',
      'BI.DASHBOARD_VIEW',
      'contract_renewal.review_salary',
      'contract_renewal.history'
    );

-- 6.5 OFFICE_ADMIN (ALL): ESS.* + Assets, Office administration, Workplace accidents
DELETE FROM role_permissions WHERE role_id = 'OFFICE_ADMIN';
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT 'OFFICE_ADMIN', id FROM permissions
 WHERE is_ess = 1
    OR permission_code IN (
      'ASSET.VIEW_OWN',
      'ASSET.ALLOCATE_MANAGE',
      'INS.MATERNITY_ACCIDENT'
    );

-- 6.6 DIRECTOR (ALL): ESS.* + Executive dashboard, high-level approvals, contract signing, payroll approval
DELETE FROM role_permissions WHERE role_id = 'DIRECTOR';
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT 'DIRECTOR', id FROM permissions
 WHERE is_ess = 1
    OR permission_code IN (
      'HR.PROFILE_VIEW',
      'HR.CONTRACT_SIGN',
      'HR.REWARD_DISCIPLINE',
      'ATT.VIEW',
      'ATT.LATE_EXPLAIN_APPROVE',
      'LEAVE.VIEW_REQUEST',
      'LEAVE.APPROVE',
      'P3.VIEW',
      'P3.CALCULATE_APPROVE',
      'PAY.RUN_PAYROLL',
      'PAY.VIEW_PAYROLL',
      'REC.MANAGE',
      'EVAL.REVIEW_9BOX',
      'BI.DASHBOARD_VIEW',
      'contract_renewal.approve',
      'contract_renewal.reject',
      'contract_renewal.history'
    );

-- 6.7 SUPER_ADMIN (ALL): All permissions
DELETE FROM role_permissions WHERE role_id = 'SUPER_ADMIN';
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT 'SUPER_ADMIN', id FROM permissions;

-- Bump perm_version so active sessions know permissions were normalized
UPDATE roles SET perm_version = perm_version + 1 WHERE is_system = 1;
