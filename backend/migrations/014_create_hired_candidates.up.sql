-- Migration 014: Create hired_candidates table & seed data for "Create Contract from Hired Candidates"
-- Target DB: MySQL 8 / TiDB (FK types match existing INT PKs on departments, positions, employees, contracts)
-- Safety: Non-destructive. Does NOT modify or drop any existing tables.

CREATE TABLE IF NOT EXISTS hired_candidates (
  id INT NOT NULL AUTO_INCREMENT,
  -- Định danh & Cá nhân
  candidate_code VARCHAR(30) NOT NULL,
  full_name VARCHAR(150) NOT NULL,
  gender VARCHAR(20) NOT NULL DEFAULT 'MALE',
  dob DATE NOT NULL,
  phone VARCHAR(20) NOT NULL,
  email VARCHAR(150) NOT NULL,
  cccd_number VARCHAR(20) NOT NULL,
  cccd_issue_date DATE NULL,
  cccd_issue_place VARCHAR(255) NULL,
  permanent_address VARCHAR(255) NULL,
  current_address VARCHAR(255) NULL,
  tax_code VARCHAR(30) NULL,
  bank_account VARCHAR(50) NULL,
  bank_name VARCHAR(150) NULL,
  -- Vị trí trúng tuyển & Tổ chức
  department_id INT NOT NULL,
  position_id INT NOT NULL,
  work_location VARCHAR(255) NULL,
  onboard_date DATE NOT NULL,
  -- Điều khoản Offer (đổ thẳng vào form Tạo hợp đồng)
  contract_type VARCHAR(80) NOT NULL DEFAULT 'PROBATION',
  start_date DATE NOT NULL,
  end_date DATE NULL,
  signed_salary DECIMAL(15,2) NOT NULL,
  insurance_salary DECIMAL(15,2) NOT NULL,
  probation_rate TINYINT NOT NULL DEFAULT 85,
  allowance_meal DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  allowance_transport DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  allowance_phone DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  allowance_other DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  offer_notes TEXT NULL,
  -- Trạng thái liên kết chống tạo trùng
  contract_status ENUM('PENDING','CONTRACT_CREATED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  employee_id INT NULL,
  contract_id INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_hc_candidate_code (candidate_code),
  UNIQUE KEY uq_hc_cccd_number (cccd_number),
  KEY idx_hc_contract_status (contract_status),
  KEY idx_hc_department_id (department_id),
  KEY idx_hc_position_id (position_id),
  CONSTRAINT fk_hc_department FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT,
  CONSTRAINT fk_hc_position FOREIGN KEY (position_id) REFERENCES positions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_hc_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE SET NULL,
  CONSTRAINT fk_hc_contract FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- Seed Data: 5 người trúng tuyển ở trạng thái PENDING (idempotent)
-- Khớp department_id (2..6), position_id (4,5,6,8,10) và contract_type thực tế trong DB
-- ============================================================================
INSERT INTO hired_candidates (
  candidate_code, full_name, gender, dob, phone, email,
  cccd_number, cccd_issue_date, cccd_issue_place,
  permanent_address, current_address, tax_code, bank_account, bank_name,
  department_id, position_id, work_location, onboard_date,
  contract_type, start_date, end_date, signed_salary, insurance_salary,
  probation_rate, allowance_meal, allowance_transport, allowance_phone, allowance_other,
  offer_notes, contract_status
)
VALUES
  (
    'UV-2026-001', 'Nguyễn Minh Khang', 'MALE', '1997-04-18', '0912345601', 'khang.nguyen.uv@company.vn',
    '079097012341', '2022-05-10', 'Cục Cảnh sát QLHC về TTXH',
    '120 Nguyễn Văn Cừ, Quận 5, TP. Hồ Chí Minh', '45 Điện Biên Phủ, Bình Thạnh, TP. Hồ Chí Minh',
    '8512345601', '1903681234001', 'Techcombank - CN TP.HCM',
    2, 5, 'Văn phòng Trụ sở chính - Tầng 8', '2026-12-07',
    'PROBATION', '2026-12-07', '2027-02-05', 22000000.00, 15000000.00,
    85, 730000.00, 500000.00, 300000.00, 0.00,
    'Thử việc 2 tháng hưởng 85% lương chính thức. Đánh giá chuyển chính thức sau 60 ngày.', 'PENDING'
  ),
  (
    'UV-2026-002', 'Trần Thảo Vy', 'FEMALE', '1998-09-22', '0912345602', 'vy.tran.uv@company.vn',
    '079198023452', '2022-08-15', 'Cục Cảnh sát QLHC về TTXH',
    '88 Lê Lợi, Quận 1, TP. Hồ Chí Minh', '12 Phan Xích Long, Phú Nhuận, TP. Hồ Chí Minh',
    '8512345602', '0071001234502', 'Vietcombank - CN Sài Gòn',
    2, 6, 'Văn phòng Trụ sở chính - Tầng 8', '2026-12-08',
    'FIXED_TERM_1Y', '2026-12-08', '2027-12-07', 18500000.00, 14000000.00,
    100, 730000.00, 400000.00, 200000.00, 500000.00,
    'Miễn thử việc do đã cộng tác dự án 6 tháng. Ký hợp đồng xác định thời hạn 12 tháng.', 'PENDING'
  ),
  (
    'UV-2026-003', 'Lê Quốc Bảo', 'MALE', '1995-11-03', '0912345603', 'bao.le.uv@company.vn',
    '079095034563', '2021-11-20', 'Cục Cảnh sát QLHC về TTXH',
    '215 Võ Văn Ngân, TP. Thủ Đức, TP. Hồ Chí Minh', '215 Võ Văn Ngân, TP. Thủ Đức, TP. Hồ Chí Minh',
    '8512345603', '101872345603', 'VietinBank - CN Thủ Đức',
    3, 8, 'Văn phòng Trụ sở chính - Tầng 5', '2026-12-10',
    'FIXED_TERM_1Y', '2026-12-10', '2027-12-09', 16000000.00, 12000000.00,
    85, 730000.00, 800000.00, 500000.00, 0.00,
    'Lương cứng 16tr + hoa hồng doanh số theo chính sách khối Kinh doanh.', 'PENDING'
  ),
  (
    'UV-2026-004', 'Phạm Ngọc Hân', 'FEMALE', '1996-02-14', '0912345604', 'han.pham.uv@company.vn',
    '079196045674', '2022-03-01', 'Cục Cảnh sát QLHC về TTXH',
    '34 Cách Mạng Tháng 8, Quận 3, TP. Hồ Chí Minh', '76 Hoàng Văn Thụ, Tân Bình, TP. Hồ Chí Minh',
    '8512345604', '2201000123404', 'BIDV - CN TP.HCM',
    4, 10, 'Văn phòng Trụ sở chính - Tầng 4', '2026-12-14',
    'FIXED_TERM_2Y', '2026-12-14', '2028-12-13', 28000000.00, 20000000.00,
    100, 730000.00, 1000000.00, 500000.00, 1000000.00,
    'Vị trí quản lý cấp trung, hưởng phụ cấp trách nhiệm và điện thoại theo quy chế.', 'PENDING'
  ),
  (
    'UV-2026-005', 'Võ Hoàng Nam', 'MALE', '1994-07-29', '0912345605', 'nam.vo.uv@company.vn',
    '079094056785', '2021-09-12', 'Cục Cảnh sát QLHC về TTXH',
    '512 Nguyễn Thị Minh Khai, Quận 3, TP. Hồ Chí Minh', '90 Nguyễn Hữu Cảnh, Bình Thạnh, TP. Hồ Chí Minh',
    '8512345605', '060198765405', 'Sacombank - CN Quận 3',
    2, 4, 'Văn phòng Trụ sở chính - Tầng 8', '2026-12-15',
    'INDEFINITE', '2026-12-15', NULL, 38000000.00, 25000000.00,
    100, 730000.00, 1000000.00, 500000.00, 1500000.00,
    'Nhân sự cấp cao Tech Lead tuyển dụng trực tiếp theo phê duyệt Ban Giám đốc.', 'PENDING'
  )
ON DUPLICATE KEY UPDATE
  updated_at = CURRENT_TIMESTAMP;
