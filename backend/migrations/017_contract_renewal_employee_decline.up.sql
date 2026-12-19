-- Migration 017: Luồng Nhân viên từ chối tái ký hợp đồng (Employee Declines Contract Renewal)
-- Target DB: TiDB / MySQL 8
-- An toàn tuyệt đối: chỉ bổ sung cột mới với NULL hoặc DEFAULT, không làm mất hay ghi đè dữ liệu cũ.
-- Lưu ý: Các cột status, current_stage, employee_review_status, sign_status, result_code trên
-- bảng contract_renewals đều có kiểu VARCHAR nên giá trị 'EMPLOYEE_DECLINED' được hỗ trợ trực tiếp.

-- 1. Mở rộng bảng contract_renewals
ALTER TABLE contract_renewals
  ADD COLUMN IF NOT EXISTS decline_reason TEXT NULL COMMENT 'Lý do nhân viên từ chối tái ký hợp đồng',
  ADD COLUMN IF NOT EXISTS declined_at DATETIME NULL COMMENT 'Thời điểm nhân viên xác nhận từ chối tái ký',
  ADD COLUMN IF NOT EXISTS renewal_round INT NOT NULL DEFAULT 1 COMMENT 'Số vòng đề xuất tái ký (tăng khi HR thương lượng lại)',
  ADD COLUMN IF NOT EXISTS previous_renewal_case_id BIGINT NULL COMMENT 'ID hồ sơ tái ký bị từ chối ở vòng trước (audit log)';

CREATE INDEX IF NOT EXISTS idx_cr_previous_case ON contract_renewals (previous_renewal_case_id);
CREATE INDEX IF NOT EXISTS idx_cr_status_declined ON contract_renewals (status, declined_at);

-- 2. Mở rộng bảng contracts
ALTER TABLE contracts
  ADD COLUMN IF NOT EXISTS is_renewal_declined TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Cờ đánh dấu hợp đồng hiện tại (vẫn ACTIVE) đã chốt không tái ký / nhân viên từ chối tái ký';

CREATE INDEX IF NOT EXISTS idx_contracts_renewal_declined ON contracts (status, is_renewal_declined);
