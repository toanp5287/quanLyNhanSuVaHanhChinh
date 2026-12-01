-- Migration 011: Comprehensive Anti-Gaming HR Evaluation, Rewards & Promotion Engine
-- Idempotent for MySQL 8 / TiDB (matching existing INT PKs on employees, departments, positions, users)

-- 1. Evaluation Templates (bộ cấu hình trọng số theo phòng ban / chức danh)
CREATE TABLE IF NOT EXISTS evaluation_templates (
  id INT AUTO_INCREMENT PRIMARY KEY,
  template_code VARCHAR(40) NOT NULL,
  name VARCHAR(150) NOT NULL,
  description TEXT NULL,
  department_id INT NULL,
  position_id INT NULL,
  hard_gate_min_discipline DECIMAL(5,2) NOT NULL DEFAULT 75.00,
  evidence_score_threshold DECIMAL(5,2) NOT NULL DEFAULT 85.00,
  is_locked TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_eval_template_code (template_code),
  KEY idx_eval_template_dept_pos (department_id, position_id),
  CONSTRAINT fk_eval_tpl_dept FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
  CONSTRAINT fk_eval_tpl_pos FOREIGN KEY (position_id) REFERENCES positions(id) ON DELETE SET NULL,
  CONSTRAINT fk_eval_tpl_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Evaluation Template Weights (5 trụ cột, tổng = 100%)
CREATE TABLE IF NOT EXISTS evaluation_template_weights (
  id INT AUTO_INCREMENT PRIMARY KEY,
  template_id INT NOT NULL,
  pillar_type ENUM('BAU','PROJECT_OKR','BUSINESS_OUTPUT','DISCIPLINE','COMPETENCY') NOT NULL,
  weight_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  description VARCHAR(255) NULL,
  UNIQUE KEY uq_tpl_pillar (template_id, pillar_type),
  CONSTRAINT fk_eval_weight_tpl FOREIGN KEY (template_id) REFERENCES evaluation_templates(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Evaluation Cycles (Kỳ đánh giá Tháng / Quý / Năm)
CREATE TABLE IF NOT EXISTS evaluation_cycles (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cycle_code VARCHAR(40) NOT NULL,
  name VARCHAR(150) NOT NULL,
  cycle_type ENUM('MONTHLY','QUARTERLY','YEARLY') NOT NULL DEFAULT 'QUARTERLY',
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  goal_lock_at DATETIME NULL,
  status ENUM('DRAFT','GOAL_LOCKED','REVIEWING','CALIBRATION','FINALIZED') NOT NULL DEFAULT 'DRAFT',
  description TEXT NULL,
  created_by INT NULL,
  finalized_by INT NULL,
  finalized_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_eval_cycle_code (cycle_code),
  KEY idx_eval_cycle_status_dates (status, start_date, end_date),
  CONSTRAINT fk_eval_cycle_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_eval_cycle_finalizer FOREIGN KEY (finalized_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Department KPI Targets per Cycle (làm mốc so sánh chống lạm phát điểm phòng ban)
CREATE TABLE IF NOT EXISTS evaluation_department_kpis (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cycle_id INT NOT NULL,
  department_id INT NOT NULL,
  kpi_target_percent DECIMAL(5,2) NOT NULL DEFAULT 100.00,
  kpi_achieved_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  note VARCHAR(500) NULL,
  updated_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cycle_dept_kpi (cycle_id, department_id),
  CONSTRAINT fk_eval_dept_kpi_cycle FOREIGN KEY (cycle_id) REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
  CONSTRAINT fk_eval_dept_kpi_dept FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE,
  CONSTRAINT fk_eval_dept_kpi_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Evaluation Records (Phiếu đánh giá của từng nhân viên trong kỳ)
CREATE TABLE IF NOT EXISTS evaluation_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cycle_id INT NOT NULL,
  employee_id INT NOT NULL,
  department_id INT NULL,
  position_id INT NULL,
  template_id INT NULL,
  reviewer_id INT NULL,
  status ENUM('GOAL_SETTING','GOAL_LOCKED','SELF_SUBMITTED','MANAGER_DRAFT','IN_CALIBRATION','FINALIZED') NOT NULL DEFAULT 'GOAL_SETTING',
  bau_score DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  project_okr_score DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  business_output_score DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  discipline_score DECIMAL(5,2) NOT NULL DEFAULT 100.00,
  competency_score DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  self_total_score DECIMAL(5,2) NULL,
  manager_total_score DECIMAL(5,2) NULL,
  raw_total_score DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  calibrated_score DECIMAL(5,2) NULL,
  final_grade ENUM('S','A','B','C','D') NULL,
  hard_gate_capped_grade ENUM('S','A','B','C','D') NULL,
  hard_gate_reason VARCHAR(500) NULL,
  anomaly_flags JSON NULL,
  system_metrics_json JSON NULL,
  self_summary TEXT NULL,
  manager_summary TEXT NULL,
  self_submitted_at DATETIME NULL,
  manager_submitted_at DATETIME NULL,
  finalized_at DATETIME NULL,
  snapshot_json LONGTEXT NULL,
  is_payout_locked TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_eval_cycle_employee (cycle_id, employee_id),
  KEY idx_eval_rec_cycle_dept (cycle_id, department_id, status),
  KEY idx_eval_rec_emp_status (employee_id, status),
  KEY idx_eval_rec_reviewer (reviewer_id, status),
  CONSTRAINT fk_eval_rec_cycle FOREIGN KEY (cycle_id) REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
  CONSTRAINT fk_eval_rec_emp FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT fk_eval_rec_dept FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
  CONSTRAINT fk_eval_rec_pos FOREIGN KEY (position_id) REFERENCES positions(id) ON DELETE SET NULL,
  CONSTRAINT fk_eval_rec_tpl FOREIGN KEY (template_id) REFERENCES evaluation_templates(id) ON DELETE SET NULL,
  CONSTRAINT fk_eval_rec_reviewer FOREIGN KEY (reviewer_id) REFERENCES employees(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Evaluation Items (Chi tiết từng đầu mục trong phiếu)
CREATE TABLE IF NOT EXISTS evaluation_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  record_id INT NOT NULL,
  pillar_type ENUM('BAU','PROJECT_OKR','BUSINESS_OUTPUT','DISCIPLINE','COMPETENCY') NOT NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT NULL,
  target_metric VARCHAR(255) NULL,
  difficulty_weight DECIMAL(4,2) NOT NULL DEFAULT 1.00,
  difficulty_approved_by INT NULL,
  self_score DECIMAL(5,2) NULL,
  manager_score DECIMAL(5,2) NULL,
  calibrated_score DECIMAL(5,2) NULL,
  self_comment TEXT NULL,
  manager_comment TEXT NULL,
  evidence_urls JSON NULL,
  is_system_pulled TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_eval_item_record_pillar (record_id, pillar_type),
  CONSTRAINT fk_eval_item_record FOREIGN KEY (record_id) REFERENCES evaluation_records(id) ON DELETE CASCADE,
  CONSTRAINT fk_eval_item_approver FOREIGN KEY (difficulty_approved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Evaluation 360 Feedback (Tách hoàn toàn khỏi công thức điểm thưởng; ẩn danh, chỉ hiện tổng hợp khi >= 4 lượt)
CREATE TABLE IF NOT EXISTS evaluation_360_feedback (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cycle_id INT NOT NULL,
  target_employee_id INT NOT NULL,
  giver_employee_id INT NOT NULL,
  feedback_type ENUM('PEER_RECOGNITION','SLA_ISSUE','LEADERSHIP_READINESS') NOT NULL,
  reference_task_code VARCHAR(80) NULL,
  score DECIMAL(5,2) NOT NULL DEFAULT 80.00,
  comment TEXT NULL,
  is_verified TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_eval_360_unique_giver (cycle_id, target_employee_id, giver_employee_id, feedback_type),
  KEY idx_eval_360_target (cycle_id, target_employee_id, feedback_type),
  CONSTRAINT fk_eval_360_cycle FOREIGN KEY (cycle_id) REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
  CONSTRAINT fk_eval_360_target FOREIGN KEY (target_employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT fk_eval_360_giver FOREIGN KEY (giver_employee_id) REFERENCES employees(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Evaluation Calibration Logs (Nhật ký truy vết bắt buộc khi sửa điểm hiệu chuẩn, reason >= 50 ký tự)
CREATE TABLE IF NOT EXISTS evaluation_calibration_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  record_id INT NOT NULL,
  actor_id INT NOT NULL,
  old_score DECIMAL(5,2) NULL,
  new_score DECIMAL(5,2) NOT NULL,
  old_grade ENUM('S','A','B','C','D') NULL,
  new_grade ENUM('S','A','B','C','D') NULL,
  reason TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_eval_cal_log_record (record_id, created_at),
  CONSTRAINT fk_eval_cal_log_rec FOREIGN KEY (record_id) REFERENCES evaluation_records(id) ON DELETE CASCADE,
  CONSTRAINT fk_eval_cal_log_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Promotion Nominations (Tách riêng luồng Thăng chức khỏi Khen thưởng)
CREATE TABLE IF NOT EXISTS promotion_nominations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employee_id INT NOT NULL,
  cycle_id INT NULL,
  current_position_id INT NULL,
  target_position VARCHAR(150) NOT NULL,
  consecutive_high_periods INT NOT NULL DEFAULT 0,
  board_review_score DECIMAL(5,2) NULL,
  acting_start_date DATE NULL,
  acting_end_date DATE NULL,
  status ENUM('ELIGIBLE','BOARD_REVIEW','ACTING_TRIAL','APPROVED','REJECTED') NOT NULL DEFAULT 'ELIGIBLE',
  decision_note TEXT NULL,
  nominated_by INT NULL,
  decided_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_promo_emp_status (employee_id, status),
  CONSTRAINT fk_promo_emp FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT fk_promo_cycle FOREIGN KEY (cycle_id) REFERENCES evaluation_cycles(id) ON DELETE SET NULL,
  CONSTRAINT fk_promo_pos FOREIGN KEY (current_position_id) REFERENCES positions(id) ON DELETE SET NULL,
  CONSTRAINT fk_promo_nom_by FOREIGN KEY (nominated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_promo_dec_by FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Projects & Project Tasks (Chống lách: difficulty_points, original_due_date vs current_due_date, rework_count, VERIFIED_DONE)
CREATE TABLE IF NOT EXISTS projects (
  id INT AUTO_INCREMENT PRIMARY KEY,
  project_code VARCHAR(40) NOT NULL,
  name VARCHAR(180) NOT NULL,
  department_id INT NULL,
  owner_id INT NULL,
  start_date DATE NULL,
  end_date DATE NULL,
  status ENUM('PLANNING','ACTIVE','ON_HOLD','COMPLETED','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  description TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_project_code (project_code),
  KEY idx_project_dept_status (department_id, status),
  CONSTRAINT fk_proj_dept FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
  CONSTRAINT fk_proj_owner FOREIGN KEY (owner_id) REFERENCES employees(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_tasks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  project_id INT NOT NULL,
  task_code VARCHAR(50) NOT NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT NULL,
  assignee_id INT NOT NULL,
  difficulty_points TINYINT NOT NULL DEFAULT 3,
  original_due_date DATE NOT NULL,
  current_due_date DATE NOT NULL,
  rework_count INT NOT NULL DEFAULT 0,
  status ENUM('TODO','IN_PROGRESS','BLOCKED','IN_REVIEW','VERIFIED_DONE') NOT NULL DEFAULT 'TODO',
  verified_by INT NULL,
  verified_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_project_task_code (task_code),
  KEY idx_task_assignee_status (assignee_id, status, verified_at),
  KEY idx_task_project (project_id, status),
  CONSTRAINT fk_task_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT fk_task_assignee FOREIGN KEY (assignee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT fk_task_verifier FOREIGN KEY (verified_by) REFERENCES employees(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. Goal Unlock Audit Logs (yêu cầu mở khóa mục tiêu sau khi GOAL_LOCKED)
CREATE TABLE IF NOT EXISTS evaluation_goal_unlock_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  record_id INT NOT NULL,
  requested_by INT NOT NULL,
  approved_by INT NULL,
  reason TEXT NOT NULL,
  status ENUM('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at DATETIME NULL,
  KEY idx_eval_unlock_rec (record_id, status),
  CONSTRAINT fk_eval_unlock_rec FOREIGN KEY (record_id) REFERENCES evaluation_records(id) ON DELETE CASCADE,
  CONSTRAINT fk_eval_unlock_req FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_eval_unlock_app FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. Ensure RBAC permissions for Evaluation module (ESS self-assess + Manager/HR/Director calibration)
UPDATE permissions SET is_ess = 1 WHERE permission_code = 'EVAL.SELF_ASSESS';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.permission_code = 'EVAL.SELF_ASSESS'
 WHERE r.id IN ('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'DIRECTOR', 'SUPER_ADMIN', 'CB_PAYROLL', 'OFFICE_ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.permission_code = 'EVAL.REVIEW_9BOX'
 WHERE r.id IN ('MANAGER', 'HR_ADMIN', 'DIRECTOR', 'SUPER_ADMIN');
