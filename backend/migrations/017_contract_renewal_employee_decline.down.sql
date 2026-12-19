-- Rollback Migration 017: Luồng Nhân viên từ chối tái ký hợp đồng
-- Chỉ gỡ bỏ các cột và index mới thêm; giữ nguyên toàn bộ bảng và dữ liệu hiện có.

DROP INDEX IF EXISTS idx_contracts_renewal_declined ON contracts;

ALTER TABLE contracts
  DROP COLUMN IF EXISTS is_renewal_declined;

DROP INDEX IF EXISTS idx_cr_status_declined ON contract_renewals;
DROP INDEX IF EXISTS idx_cr_previous_case ON contract_renewals;

ALTER TABLE contract_renewals
  DROP COLUMN IF EXISTS previous_renewal_case_id,
  DROP COLUMN IF EXISTS renewal_round,
  DROP COLUMN IF EXISTS declined_at,
  DROP COLUMN IF EXISTS decline_reason;
