-- Migration 013: Transparent Data-Driven Contract Renewal Evaluation
-- Target DB: MySQL 8 / TiDB (compatible with existing employees, contracts, contract_renewals, projects, work_histories)
-- Safety: Non-destructive. Does NOT drop or overwrite any existing tables or columns.

-- ============================================================================
-- 1. Mở rộng bảng work_histories (đã tồn tại sẵn trong hệ thống)
--    Giữ nguyên các cột cũ: decision_code, action_type, from/to_department_id,
--    from/to_position_id, old_salary, new_salary, effective_date, note
-- ============================================================================
ALTER TABLE work_histories
  ADD COLUMN IF NOT EXISTS event_type ENUM('JOINED','CONTRACT_SIGNED','TRANSFER','PROMOTION','REWARD','DISCIPLINE') NULL,
  ADD COLUMN IF NOT EXISTS start_date DATE NULL,
  ADD COLUMN IF NOT EXISTS end_date DATE NULL,
  ADD COLUMN IF NOT EXISTS department_name VARCHAR(150) NULL,
  ADD COLUMN IF NOT EXISTS position_title VARCHAR(150) NULL,
  ADD COLUMN IF NOT EXISTS created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- ============================================================================
-- 2. Mở rộng bảng projects (đã tồn tại sẵn từ Migration 011 - Evaluation Engine)
--    Giữ nguyên toàn bộ cột cũ: id, project_code, name, department_id, owner_id,
--    start_date, end_date, status, description, created_at, updated_at
-- ============================================================================
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS department_name VARCHAR(150) NULL,
  ADD COLUMN IF NOT EXISTS deadline_date DATE NULL,
  ADD COLUMN IF NOT EXISTS actual_end_date DATE NULL;

-- Mở rộng ENUM status để hỗ trợ cả trạng thái cũ (Evaluation Engine) và mới (Renewal Projects)
ALTER TABLE projects
  MODIFY COLUMN status ENUM('PLANNING','ACTIVE','IN_PROGRESS','ON_HOLD','COMPLETED','OVERDUE','CANCELLED') NOT NULL DEFAULT 'IN_PROGRESS';

-- Đồng bộ deadline_date từ end_date cho các bản ghi projects cũ nếu chưa có
UPDATE projects
   SET deadline_date = end_date
 WHERE deadline_date IS NULL AND end_date IS NOT NULL;

-- ============================================================================
-- 3. Tạo mới bảng project_members
--    Lưu vai trò chi tiết, quá trình thực hiện, độ hoàn thành deadline & đánh giá quản lý
-- ============================================================================
CREATE TABLE IF NOT EXISTS project_members (
  id INT NOT NULL AUTO_INCREMENT,
  project_id INT NOT NULL,
  employee_id INT NOT NULL,
  role_code ENUM('PROJECT_LEAD','MAIN_OWNER','MEMBER','SUPPORT') NOT NULL DEFAULT 'MEMBER',
  detailed_role VARCHAR(255) NOT NULL,
  responsibilities TEXT NULL,
  joined_at DATE NULL,
  deadline_date DATE NOT NULL,
  actual_completed_date DATE NULL,
  progress_percent TINYINT UNSIGNED NOT NULL DEFAULT 0,
  deadline_status ENUM('EARLY','ON_TIME','OVERDUE','IN_PROGRESS') NOT NULL DEFAULT 'IN_PROGRESS',
  overdue_days INT NOT NULL DEFAULT 0,
  process_notes TEXT NULL,
  deliverables TEXT NULL,
  evidence_url VARCHAR(500) NULL,
  manager_rating ENUM('EXCEEDED','MET','NOT_MET') NULL,
  manager_note TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_pm_project_employee (project_id, employee_id),
  KEY idx_pm_employee_deadline (employee_id, deadline_status, deadline_date),
  KEY idx_pm_project (project_id),
  CONSTRAINT fk_pm_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT fk_pm_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT chk_pm_progress CHECK (progress_percent BETWEEN 0 AND 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 4. Mở rộng bảng contract_renewals
--    (Lưu ý: cột proposed_contract_type đã tồn tại sẵn VARCHAR(80), giữ nguyên)
-- ============================================================================
ALTER TABLE contract_renewals
  ADD COLUMN IF NOT EXISTS score_project_deadline DECIMAL(3,2) NULL COMMENT 'Điểm kết quả dự án & độ đúng hạn deadline (50%)',
  ADD COLUMN IF NOT EXISTS score_expertise DECIMAL(3,2) NULL COMMENT 'Điểm năng lực chuyên môn (25%)',
  ADD COLUMN IF NOT EXISTS score_attendance_discipline DECIMAL(3,2) NULL COMMENT 'Điểm thời gian làm việc & kỷ luật (15%)',
  ADD COLUMN IF NOT EXISTS score_teamwork DECIMAL(3,2) NULL COMMENT 'Điểm phối hợp đội nhóm (10%)',
  ADD COLUMN IF NOT EXISTS total_score DECIMAL(3,2) NULL COMMENT 'Điểm tổng kết quản lý chấm (thang 5.0)',
  ADD COLUMN IF NOT EXISTS system_suggested_score DECIMAL(3,2) NULL COMMENT 'Điểm gợi ý tự động từ dữ liệu thực tế',
  ADD COLUMN IF NOT EXISTS rating_grade VARCHAR(50) NULL COMMENT 'Xếp loại tự động',
  ADD COLUMN IF NOT EXISTS is_discrepancy_flagged TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Cờ cảnh báo chấm lệch số liệu thực tế',
  ADD COLUMN IF NOT EXISTS discrepancy_explanation TEXT NULL COMMENT 'Giải trình bắt buộc nếu chấm lệch',
  ADD COLUMN IF NOT EXISTS proposed_salary_note VARCHAR(255) NULL COMMENT 'Đề xuất lương / vị trí khi tái ký',
  ADD COLUMN IF NOT EXISTS reject_reason_group VARCHAR(100) NULL COMMENT 'Nhóm lý do chính khi không tái ký',
  ADD COLUMN IF NOT EXISTS evaluation_snapshot JSON NULL COMMENT 'Snapshot dữ liệu quá trình, chấm công & dự án tại thời điểm gửi đánh giá';

-- ============================================================================
-- 5. DỮ LIỆU MẪU (SEED DATA - IDEMPOTENT)
--    Gắn với nhân viên đang có hồ sơ tái ký ở STEP_5_EVALUATION (NV0084 - ID 84, NV0068 - ID 68)
-- ============================================================================

-- 5.1. Dự án mẫu
INSERT INTO projects (project_code, name, department_name, start_date, deadline_date, end_date, actual_end_date, status, description)
VALUES
  ('PRJ-HRM-2026-01', 'Nâng cấp hệ thống Quản trị Nhân sự & Chấm công FaceID', 'Phòng Công nghệ Thông tin', '2026-01-15', '2026-06-30', '2026-06-30', '2026-06-25', 'COMPLETED', 'Triển khai nhận diện khuôn mặt Kiosk, tính công tự động và khóa kỳ lương.'),
  ('PRJ-HRM-2026-02', 'Số hóa quy trình Hợp đồng điện tử & Tái ký minh bạch', 'Phòng Nhân sự - Hành chính', '2026-05-01', '2026-10-31', '2026-10-31', '2026-10-30', 'COMPLETED', 'Xây dựng quy trình tái ký hợp đồng 7 bước tích hợp ký số PDF và báo cáo hiệu suất.'),
  ('PRJ-OPS-2026-03', 'Tối ưu quy trình đối soát công lương & báo cáo KPI Quý 4', 'Phòng Vận hành', '2026-09-01', '2026-11-20', '2026-11-20', '2026-11-26', 'OVERDUE', 'Chuẩn hóa dữ liệu bảng công và tự động hóa đối soát phụ cấp cuối năm.')
ON DUPLICATE KEY UPDATE
  department_name = VALUES(department_name),
  deadline_date = VALUES(deadline_date),
  actual_end_date = VALUES(actual_end_date);

-- 5.2. Phân công dự án & độ hoàn thành deadline cho nhân viên ID 84 (Hoàng Thanh Yến) nếu tồn tại
INSERT INTO project_members (
  project_id, employee_id, role_code, detailed_role, responsibilities,
  joined_at, deadline_date, actual_completed_date, progress_percent,
  deadline_status, overdue_days, process_notes, deliverables, evidence_url
)
SELECT p.id, e.id, 'MAIN_OWNER',
       'Chuyên viên phụ trách thiết kế quy trình & kiểm thử nghiệp vụ',
       'Phân tích nghiệp vụ chấm công, xây dựng bộ test case 120 kịch bản và trực tiếp đào tạo nhân sự các phòng ban.',
       '2026-01-15', '2026-06-30', '2026-06-25', 100,
       'EARLY', 0,
       'Tháng 2: hoàn thành tài liệu BRD; Tháng 4: hoàn tất UAT 3 đợt; Tháng 6: bàn giao sớm 5 ngày.',
       'Tài liệu BRD v2.1, Bộ 120 test case UAT đạt 99.2%, Biên bản nghiệm thu đào tạo 8 phòng ban.',
       'https://docs.company.local/projects/PRJ-HRM-2026-01/uat-signoff'
  FROM projects p
  JOIN employees e ON e.id = 84
 WHERE p.project_code = 'PRJ-HRM-2026-01'
ON DUPLICATE KEY UPDATE
  progress_percent = VALUES(progress_percent),
  deadline_status = VALUES(deadline_status);

INSERT INTO project_members (
  project_id, employee_id, role_code, detailed_role, responsibilities,
  joined_at, deadline_date, actual_completed_date, progress_percent,
  deadline_status, overdue_days, process_notes, deliverables, evidence_url
)
SELECT p.id, e.id, 'PROJECT_LEAD',
       'Trưởng nhóm triển khai nghiệp vụ Tái ký hợp đồng',
       'Điều phối tiến độ giữa HR, Pháp chế và IT; kiểm soát chất lượng mẫu hợp đồng điện tử và quy trình phê duyệt.',
       '2026-05-01', '2026-10-31', '2026-10-30', 100,
       'ON_TIME', 0,
       'Mốc 1 (06/2026): chốt luồng 7 bước; Mốc 2 (08/2026): thử nghiệm nội bộ; Mốc 3 (10/2026): go-live đúng hạn.',
       'Quy trình SOP Tái ký v3.0, 06 mẫu hợp đồng chuẩn hóa, Báo cáo go-live 100% đúng tiến độ.',
       'https://docs.company.local/projects/PRJ-HRM-2026-02/golive-report'
  FROM projects p
  JOIN employees e ON e.id = 84
 WHERE p.project_code = 'PRJ-HRM-2026-02'
ON DUPLICATE KEY UPDATE
  progress_percent = VALUES(progress_percent),
  deadline_status = VALUES(deadline_status);

INSERT INTO project_members (
  project_id, employee_id, role_code, detailed_role, responsibilities,
  joined_at, deadline_date, actual_completed_date, progress_percent,
  deadline_status, overdue_days, process_notes, deliverables, evidence_url
)
SELECT p.id, e.id, 'SUPPORT',
       'Hỗ trợ rà soát dữ liệu đối soát công lương',
       'Kiểm tra chéo dữ liệu nghỉ phép, tăng ca và tổng hợp danh sách sai lệch của khối Văn phòng.',
       '2026-09-05', '2026-11-20', '2026-11-25', 90,
       'OVERDUE', 5,
       'Chờ dữ liệu bổ sung từ chi nhánh miền Trung nên hoàn tất trễ 5 ngày so với kế hoạch ban đầu.',
       'Báo cáo đối soát công lương Quý 4 (đã xử lý 95/100 hồ sơ).',
       'https://docs.company.local/projects/PRJ-OPS-2026-03/reconciliation-q4'
  FROM projects p
  JOIN employees e ON e.id = 84
 WHERE p.project_code = 'PRJ-OPS-2026-03'
ON DUPLICATE KEY UPDATE
  progress_percent = VALUES(progress_percent),
  deadline_status = VALUES(deadline_status);

-- 5.3. Phân công dự án mẫu cho nhân viên ID 68 (Hoàng Anh Kiệt) nếu tồn tại
INSERT INTO project_members (
  project_id, employee_id, role_code, detailed_role, responsibilities,
  joined_at, deadline_date, actual_completed_date, progress_percent,
  deadline_status, overdue_days, process_notes, deliverables, evidence_url
)
SELECT p.id, e.id, 'MAIN_OWNER',
       'Kỹ sư phụ trách tích hợp API & kiểm thử bảo mật',
       'Thiết kế API đồng bộ chấm công, tối ưu truy vấn báo cáo và đảm bảo SLA phản hồi < 300ms.',
       '2026-01-20', '2026-06-30', '2026-06-28', 100,
       'EARLY', 0,
       'Hoàn thành API lõi tháng 3; tối ưu index TiDB tháng 5; nghiệm thu sớm 2 ngày.',
       '24 REST API endpoints đạt 100% test pass, tài liệu Postman & benchmark hiệu năng.',
       'https://docs.company.local/projects/PRJ-HRM-2026-01/api-benchmark'
  FROM projects p
  JOIN employees e ON e.id = 68
 WHERE p.project_code = 'PRJ-HRM-2026-01'
ON DUPLICATE KEY UPDATE
  progress_percent = VALUES(progress_percent),
  deadline_status = VALUES(deadline_status);

INSERT INTO project_members (
  project_id, employee_id, role_code, detailed_role, responsibilities,
  joined_at, deadline_date, actual_completed_date, progress_percent,
  deadline_status, overdue_days, process_notes, deliverables, evidence_url
)
SELECT p.id, e.id, 'MEMBER',
       'Thành viên triển khai luồng ký số & xuất PDF',
       'Xây dựng module xuất hợp đồng PDF chuẩn A4 và đóng dấu chữ ký số cho quy trình tái ký.',
       '2026-05-10', '2026-10-31', '2026-10-31', 100,
       'ON_TIME', 0,
       'Hoàn thành bản mẫu PDF tháng 7; xử lý xong các lỗi font tiếng Việt tháng 9; bàn giao đúng hạn.',
       'Module contract-pdf.service.js ổn định trên môi trường production.',
       'https://docs.company.local/projects/PRJ-HRM-2026-02/pdf-sign-module'
  FROM projects p
  JOIN employees e ON e.id = 68
 WHERE p.project_code = 'PRJ-HRM-2026-02'
ON DUPLICATE KEY UPDATE
  progress_percent = VALUES(progress_percent),
  deadline_status = VALUES(deadline_status);

-- 5.4. Lịch sử quá trình làm việc mẫu (work_histories) cho NV ID 84 và ID 68 (chỉ chèn nếu chưa có decision_code tương ứng)
INSERT INTO work_histories (
  decision_code, employee_id, action_type, event_type,
  department_name, position_title, effective_date, start_date, end_date, note
)
SELECT 'WH-SEED-84-01', e.id, 'JOINED', 'JOINED',
       COALESCE(d.name, 'Phòng Nhân sự - Hành chính'), COALESCE(pos.title, 'Chuyên viên'),
       COALESCE(e.hire_date, '2024-12-01'), COALESCE(e.hire_date, '2024-12-01'), NULL,
       'Gia nhập công ty, hoàn thành xuất sắc giai đoạn thử việc 2 tháng.'
  FROM employees e
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN positions pos ON pos.id = e.position_id
 WHERE e.id = 84
   AND NOT EXISTS (SELECT 1 FROM work_histories wh WHERE wh.decision_code = 'WH-SEED-84-01');

INSERT INTO work_histories (
  decision_code, employee_id, action_type, event_type,
  department_name, position_title, effective_date, start_date, end_date, note
)
SELECT 'WH-SEED-84-02', e.id, 'REWARD', 'REWARD',
       COALESCE(d.name, 'Phòng Nhân sự - Hành chính'), COALESCE(pos.title, 'Chuyên viên'),
       '2026-07-05', '2026-07-05', NULL,
       'Khen thưởng cá nhân tiêu biểu Quý 2/2026 do hoàn thành sớm dự án FaceID.'
  FROM employees e
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN positions pos ON pos.id = e.position_id
 WHERE e.id = 84
   AND NOT EXISTS (SELECT 1 FROM work_histories wh WHERE wh.decision_code = 'WH-SEED-84-02');

INSERT INTO work_histories (
  decision_code, employee_id, action_type, event_type,
  department_name, position_title, effective_date, start_date, end_date, note
)
SELECT 'WH-SEED-68-01', e.id, 'JOINED', 'JOINED',
       COALESCE(d.name, 'Phòng Công nghệ Thông tin'), COALESCE(pos.title, 'Kỹ sư phần mềm'),
       COALESCE(e.hire_date, '2024-11-01'), COALESCE(e.hire_date, '2024-11-01'), NULL,
       'Tiếp nhận vị trí chính thức, phụ trách phát triển hệ thống nội bộ.'
  FROM employees e
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN positions pos ON pos.id = e.position_id
 WHERE e.id = 68
   AND NOT EXISTS (SELECT 1 FROM work_histories wh WHERE wh.decision_code = 'WH-SEED-68-01');

INSERT INTO work_histories (
  decision_code, employee_id, action_type, event_type,
  department_name, position_title, effective_date, start_date, end_date, note
)
SELECT 'WH-SEED-68-02', e.id, 'PROMOTION', 'PROMOTION',
       COALESCE(d.name, 'Phòng Công nghệ Thông tin'), 'Chuyên viên chính',
       '2026-04-01', '2026-04-01', NULL,
       'Đề bạt nâng bậc chuyên môn sau khi hoàn thành tốt các dự án chuyển đổi số.'
  FROM employees e
  LEFT JOIN departments d ON d.id = e.department_id
 WHERE e.id = 68
   AND NOT EXISTS (SELECT 1 FROM work_histories wh WHERE wh.decision_code = 'WH-SEED-68-02');
