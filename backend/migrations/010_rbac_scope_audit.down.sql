-- Rollback Migration 010
DROP TABLE IF EXISTS rbac_audit_logs;
DELETE FROM role_permissions WHERE permission_id IN ('ESS01','ESS02','ESS03','ESS04','ESS05','ESS06','ESS07');
DELETE FROM permissions WHERE id IN ('ESS01','ESS02','ESS03','ESS04','ESS05','ESS06','ESS07');
