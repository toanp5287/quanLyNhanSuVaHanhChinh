-- Migration 018: Offboarding Handovers (work_handovers, work_handover_items, asset_handovers)
--                & Handover Gate trên contract_terminations
-- Target DB: TiDB / MySQL 8
-- An toàn tuyệt đối: chỉ CREATE TABLE IF NOT EXISTS và ADD COLUMN NULL/DEFAULT,
-- KHÔNG đụng vào liquidation_requests, asset_requests, contract_appendices hay dữ liệu cũ.

-- 1. Bảng Phiếu Bàn giao công việc (work_handovers)
CREATE TABLE IF NOT EXISTS work_handovers (
  id BIGINT NOT NULL AUTO_INCREMENT,
  handover_code VARCHAR(50) NOT NULL,
  contract_id INT NOT NULL,
  employee_id INT NOT NULL,
  manager_employee_id INT NULL COMMENT 'Quản lý trực tiếp duyệt bàn giao công việc',
  renewal_case_id BIGINT NULL COMMENT 'Hồ sơ tái ký bị từ chối/chốt không tái ký (nếu có)',
  termination_id BIGINT NULL COMMENT 'Phiếu thanh lý hợp đồng liên kết (contract_terminations.id)',
  status ENUM('SCHEDULED', 'SENT', 'SUBMITTED', 'REVISION_REQUIRED', 'APPROVED', 'CANCELLED') NOT NULL DEFAULT 'SENT',
  scheduled_send_at DATETIME NULL COMMENT 'Thời điểm hẹn gửi tự động (khi status = SCHEDULED)',
  sent_at DATETIME NULL COMMENT 'Thời điểm thực tế đã gửi cho nhân viên',
  submitted_at DATETIME NULL COMMENT 'Thời điểm nhân viên nộp phiếu bàn giao',
  reviewed_at DATETIME NULL COMMENT 'Thời điểm Quản lý kiểm tra gần nhất',
  approved_at DATETIME NULL COMMENT 'Thời điểm Quản lý phê duyệt hoàn tất',
  reviewed_by_user_id INT NULL COMMENT 'User ID của Quản lý duyệt/yêu cầu bổ sung',
  employee_note TEXT NULL COMMENT 'Ghi chú chung của nhân viên khi bàn giao',
  manager_comment TEXT NULL COMMENT 'Nhận xét của Quản lý (lý do yêu cầu bổ sung hoặc ghi chú duyệt)',
  pdf_file_id INT NULL COMMENT 'File biên bản bàn giao công việc PDF lưu trong contract_files (WORK_HANDOVER)',
  created_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_work_handovers_code (handover_code),
  INDEX idx_wh_contract_status (contract_id, status),
  INDEX idx_wh_employee_status (employee_id, status),
  INDEX idx_wh_manager_status (manager_employee_id, status),
  INDEX idx_wh_termination (termination_id),
  INDEX idx_wh_schedule (status, scheduled_send_at),
  CONSTRAINT fk_wh_contract FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_wh_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE RESTRICT,
  CONSTRAINT fk_wh_manager FOREIGN KEY (manager_employee_id) REFERENCES employees(id) ON DELETE SET NULL,
  CONSTRAINT fk_wh_pdf_file FOREIGN KEY (pdf_file_id) REFERENCES contract_files(id) ON DELETE SET NULL,
  CONSTRAINT fk_wh_reviewed_by FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_wh_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Bảng Chi tiết đầu việc bàn giao (work_handover_items)
CREATE TABLE IF NOT EXISTS work_handover_items (
  id BIGINT NOT NULL AUTO_INCREMENT,
  work_handover_id BIGINT NOT NULL,
  task_title VARCHAR(255) NOT NULL COMMENT 'Tên đầu việc / hạng mục bàn giao',
  task_description TEXT NULL COMMENT 'Mô tả chi tiết tình trạng & ghi chú bàn giao',
  document_links TEXT NULL COMMENT 'Tài liệu / đường dẫn đính kèm',
  receiver_employee_id INT NULL COMMENT 'Nhân viên tiếp nhận công việc',
  receiver_name VARCHAR(255) NULL COMMENT 'Tên người tiếp nhận (fallback hoặc snapshot)',
  completion_status VARCHAR(40) NOT NULL DEFAULT 'IN_PROGRESS' COMMENT 'DONE | IN_PROGRESS | PENDING',
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_whi_handover (work_handover_id, sort_order),
  INDEX idx_whi_receiver (receiver_employee_id),
  CONSTRAINT fk_whi_handover FOREIGN KEY (work_handover_id) REFERENCES work_handovers(id) ON DELETE CASCADE,
  CONSTRAINT fk_whi_receiver FOREIGN KEY (receiver_employee_id) REFERENCES employees(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Bảng Phiếu Thu hồi / Bàn giao tài sản (asset_handovers)
-- Tách riêng khỏi asset_requests (Onboarding) để không xung đột UNIQUE(contract_id);
-- tự động nạp sẵn thiết bị từ asset_requests.assigned_assets_json khi khởi tạo.
CREATE TABLE IF NOT EXISTS asset_handovers (
  id BIGINT NOT NULL AUTO_INCREMENT,
  handover_code VARCHAR(50) NOT NULL,
  contract_id INT NOT NULL,
  employee_id INT NOT NULL,
  renewal_case_id BIGINT NULL COMMENT 'Hồ sơ tái ký liên kết (nếu có)',
  termination_id BIGINT NULL COMMENT 'Phiếu thanh lý hợp đồng liên kết (contract_terminations.id)',
  source_asset_request_id INT NULL COMMENT 'Phiếu cấp phát đầu vào asset_requests.id (nếu có)',
  status ENUM('SCHEDULED', 'SENT', 'SUBMITTED', 'REVISION_REQUIRED', 'APPROVED', 'CANCELLED') NOT NULL DEFAULT 'SENT',
  scheduled_send_at DATETIME NULL COMMENT 'Thời điểm hẹn gửi tự động (khi status = SCHEDULED)',
  sent_at DATETIME NULL COMMENT 'Thời điểm thực tế đã gửi cho nhân viên',
  submitted_at DATETIME NULL COMMENT 'Thời điểm nhân viên xác nhận bàn giao tài sản',
  approved_at DATETIME NULL COMMENT 'Thời điểm Hành chính / HR duyệt thu hồi tài sản',
  items_json JSON NULL COMMENT 'Danh sách kiểm kê tài sản [{ asset_name, serial_number, quantity, condition, deduction_amount, note }]',
  total_deduction_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00 COMMENT 'Tổng tiền khấu trừ do hỏng/mất tài sản',
  employee_note TEXT NULL,
  reviewer_note TEXT NULL,
  reviewed_by_user_id INT NULL,
  pdf_file_id INT NULL COMMENT 'File biên bản bàn giao/thu hồi tài sản PDF lưu trong contract_files (ASSET_HANDOVER)',
  created_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_asset_handovers_code (handover_code),
  INDEX idx_ah_contract_status (contract_id, status),
  INDEX idx_ah_employee_status (employee_id, status),
  INDEX idx_ah_termination (termination_id),
  INDEX idx_ah_source_request (source_asset_request_id),
  INDEX idx_ah_schedule (status, scheduled_send_at),
  CONSTRAINT fk_ah_contract FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ah_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ah_source_request FOREIGN KEY (source_asset_request_id) REFERENCES asset_requests(id) ON DELETE SET NULL,
  CONSTRAINT fk_ah_pdf_file FOREIGN KEY (pdf_file_id) REFERENCES contract_files(id) ON DELETE SET NULL,
  CONSTRAINT fk_ah_reviewed_by FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_ah_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Mở rộng bảng contract_terminations (tất cả cột đều NULL hoặc DEFAULT, tương thích 100% dữ liệu cũ)
ALTER TABLE contract_terminations
  ADD COLUMN IF NOT EXISTS renewal_case_id BIGINT NULL COMMENT 'ID hồ sơ tái ký không gia hạn liên kết',
  ADD COLUMN IF NOT EXISTS work_handover_id BIGINT NULL COMMENT 'ID phiếu bàn giao công việc liên kết (work_handovers.id)',
  ADD COLUMN IF NOT EXISTS asset_handover_id BIGINT NULL COMMENT 'ID phiếu thu hồi tài sản liên kết (asset_handovers.id)',
  ADD COLUMN IF NOT EXISTS work_handover_file_id INT NULL COMMENT 'File PDF biên bản bàn giao công việc trong contract_files',
  ADD COLUMN IF NOT EXISTS asset_handover_file_id INT NULL COMMENT 'File PDF biên bản bàn giao tài sản trong contract_files',
  ADD COLUMN IF NOT EXISTS override_handover_gate TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Cờ HR xác nhận hoàn tất ngoại lệ khi chưa đủ 2 phiếu bàn giao APPROVED',
  ADD COLUMN IF NOT EXISTS override_gate_note TEXT NULL COMMENT 'Lý do bắt buộc khi HR xác nhận hoàn tất ngoại lệ',
  ADD COLUMN IF NOT EXISTS no_notice_penalty TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = Hết hạn hợp đồng không tái ký, không tính phạt vi phạm báo trước';

CREATE INDEX IF NOT EXISTS idx_ct_renewal_case ON contract_terminations (renewal_case_id);
CREATE INDEX IF NOT EXISTS idx_ct_work_handover ON contract_terminations (work_handover_id);
CREATE INDEX IF NOT EXISTS idx_ct_asset_handover ON contract_terminations (asset_handover_id);
