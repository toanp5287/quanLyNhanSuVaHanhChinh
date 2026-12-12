-- Migration 015: Recruitment (job_posts, candidates, job_offers) & Asset Requests (asset_requests)
-- Liên kết trực tiếp với bảng contracts qua cột offer_id (nullable FK -> job_offers.id)

CREATE TABLE IF NOT EXISTS job_posts (
  id INT NOT NULL AUTO_INCREMENT,
  title VARCHAR(255) NOT NULL COMMENT 'Tiêu đề tin tuyển dụng / Vị trí',
  department VARCHAR(150) NOT NULL COMMENT 'Phòng ban tuyển dụng',
  department_id INT NULL COMMENT 'Khóa ngoại tùy chọn tới departments.id',
  position_id INT NULL COMMENT 'Khóa ngoại tùy chọn tới positions.id',
  headcount INT NOT NULL DEFAULT 1 COMMENT 'Chỉ tiêu tuyển dụng',
  salary_min DECIMAL(15, 2) NULL COMMENT 'Mức lương tối thiểu',
  salary_max DECIMAL(15, 2) NULL COMMENT 'Mức lương tối đa',
  jd_description TEXT NOT NULL COMMENT 'Mô tả công việc (JD) dùng để AI chấm điểm CV',
  device_kit_json JSON NULL COMMENT 'Gói thiết bị mặc định cấp phát khi nhận việc',
  status ENUM('draft', 'open', 'closed') NOT NULL DEFAULT 'draft',
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_job_posts_status (status),
  INDEX idx_job_posts_department (department),
  INDEX idx_job_posts_department_id (department_id),
  CONSTRAINT fk_job_posts_department
    FOREIGN KEY (department_id) REFERENCES departments(id)
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT fk_job_posts_position
    FOREIGN KEY (position_id) REFERENCES positions(id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS candidates (
  id INT NOT NULL AUTO_INCREMENT,
  job_post_id INT NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  phone VARCHAR(30) NULL,
  email VARCHAR(150) NULL,
  expected_salary DECIMAL(15, 2) NULL,
  available_date DATE NULL,
  cv_file_url VARCHAR(500) NULL,
  cv_original_name VARCHAR(255) NULL,
  ai_score INT NULL COMMENT 'Điểm AI đánh giá CV so với JD (0-100)',
  ai_summary TEXT NULL COMMENT 'Tóm tắt điểm mạnh / điểm yếu từ Gemini AI',
  ai_skills_json JSON NULL COMMENT 'Danh sách kỹ năng trích xuất từ CV',
  ai_questions_json JSON NULL COMMENT 'Câu hỏi phỏng vấn gợi ý bởi Gemini AI',
  status ENUM('new', 'screening', 'interviewing', 'rejected', 'offered', 'hired', 'cancelled') NOT NULL DEFAULT 'new',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_candidates_job_post_id (job_post_id),
  INDEX idx_candidates_status (status),
  INDEX idx_candidates_ai_score (ai_score),
  CONSTRAINT fk_candidates_job_post
    FOREIGN KEY (job_post_id) REFERENCES job_posts(id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS job_offers (
  id INT NOT NULL AUTO_INCREMENT,
  candidate_id INT NOT NULL,
  salary DECIMAL(15, 2) NOT NULL COMMENT 'Mức lương chốt Offer',
  start_date DATE NOT NULL COMMENT 'Ngày dự kiến nhận việc',
  contract_type VARCHAR(100) NOT NULL DEFAULT 'PROBATION' COMMENT 'Loại hợp đồng dự kiến',
  id_card_number VARCHAR(30) NULL COMMENT 'Số CCCD/CMND',
  id_card_issue_date DATE NULL COMMENT 'Ngày cấp CCCD',
  id_card_place VARCHAR(255) NULL COMMENT 'Nơi cấp CCCD',
  permanent_address VARCHAR(500) NULL COMMENT 'Địa chỉ thường trú',
  bank_account VARCHAR(50) NULL COMMENT 'Số tài khoản ngân hàng',
  bank_name VARCHAR(150) NULL COMMENT 'Tên ngân hàng',
  tax_code VARCHAR(50) NULL COMMENT 'Mã số thuế cá nhân',
  offer_status ENUM('pending', 'accepted', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
  contract_status ENUM('waiting', 'created') NOT NULL DEFAULT 'waiting',
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_job_offers_candidate_id (candidate_id),
  INDEX idx_job_offers_statuses (offer_status, contract_status),
  CONSTRAINT fk_job_offers_candidate
    FOREIGN KEY (candidate_id) REFERENCES candidates(id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS asset_requests (
  id INT NOT NULL AUTO_INCREMENT,
  contract_id INT NOT NULL,
  candidate_id INT NULL,
  employee_name VARCHAR(255) NOT NULL,
  department VARCHAR(150) NULL,
  start_date DATE NULL,
  recommended_kit_json JSON NULL COMMENT 'Gói thiết bị khuyến nghị từ tin tuyển dụng',
  assigned_assets_json JSON NULL COMMENT 'Danh sách thiết bị thực tế đã bàn giao (tên, serial, tình trạng)',
  handover_note TEXT NULL,
  status ENUM('pending', 'handed_over', 'cancelled') NOT NULL DEFAULT 'pending',
  handed_over_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  handed_over_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_asset_requests_contract_id (contract_id),
  INDEX idx_asset_requests_status (status),
  INDEX idx_asset_requests_candidate_id (candidate_id),
  CONSTRAINT fk_asset_requests_contract
    FOREIGN KEY (contract_id) REFERENCES contracts(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_asset_requests_candidate
    FOREIGN KEY (candidate_id) REFERENCES candidates(id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
