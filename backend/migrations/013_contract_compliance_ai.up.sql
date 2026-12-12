-- 013_contract_compliance_ai.up.sql
-- Tạo 2 bảng riêng cho tính năng Quét sai phạm hợp đồng AI theo Luật Lao động VN

CREATE TABLE IF NOT EXISTS legal_law_versions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  version_label VARCHAR(50) NOT NULL,
  rules_content LONGTEXT NOT NULL,
  sources_json JSON NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_legal_law_active (is_active, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contract_compliance_alerts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  scan_batch_id VARCHAR(36) NOT NULL,
  law_version_id INT NOT NULL,
  contract_id INT NOT NULL,
  employee_id INT NOT NULL,
  violation_hash VARCHAR(64) NOT NULL,
  severity ENUM('HIGH','MEDIUM','LOW') NOT NULL,
  violation_title VARCHAR(255) NOT NULL,
  legal_reference VARCHAR(255) NOT NULL,
  detail_reason TEXT NOT NULL,
  suggested_fix TEXT NOT NULL,
  status ENUM('OPEN','RESOLVED','IGNORED') NOT NULL DEFAULT 'OPEN',
  resolution_note TEXT NULL,
  resolved_by INT NULL,
  resolved_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_cca_status_severity (status, severity),
  INDEX idx_cca_contract_status (contract_id, status),
  INDEX idx_cca_contract_hash (contract_id, violation_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
