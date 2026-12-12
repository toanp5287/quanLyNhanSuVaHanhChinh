import { db } from "../../config/database.js";

let schemaReadyPromise = null;

const hasColumn = async (tableName, columnName) => {
  const [rows] = await db.query(
    `SELECT COUNT(*) AS total
       FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND COLUMN_NAME = ?`,
    [tableName, columnName],
  );
  return Number(rows[0]?.total || 0) > 0;
};

const hasIndex = async (tableName, indexName) => {
  const [rows] = await db.query(
    `SELECT COUNT(*) AS total
       FROM INFORMATION_SCHEMA.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND INDEX_NAME = ?`,
    [tableName, indexName],
  );
  return Number(rows[0]?.total || 0) > 0;
};

const hasForeignKey = async (tableName, constraintName) => {
  const [rows] = await db.query(
    `SELECT COUNT(*) AS total
       FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND CONSTRAINT_NAME = ?
        AND CONSTRAINT_TYPE = 'FOREIGN KEY'`,
    [tableName, constraintName],
  );
  return Number(rows[0]?.total || 0) > 0;
};

export const ensureRecruitmentAssetSchema = async () => {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS job_posts (
          id INT NOT NULL AUTO_INCREMENT,
          title VARCHAR(255) NOT NULL,
          department VARCHAR(150) NOT NULL,
          department_id INT NULL,
          position_id INT NULL,
          headcount INT NOT NULL DEFAULT 1,
          salary_min DECIMAL(15, 2) NULL,
          salary_max DECIMAL(15, 2) NULL,
          jd_description TEXT NOT NULL,
          device_kit_json JSON NULL,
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
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await db.query(`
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
          ai_score INT NULL,
          ai_summary TEXT NULL,
          ai_skills_json JSON NULL,
          ai_questions_json JSON NULL,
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
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      const candidateInterviewColumns = [
        ["interview_at", "DATETIME NULL COMMENT 'Thời gian hẹn phỏng vấn'"],
        ["interview_mode", "VARCHAR(30) NULL COMMENT 'Hình thức phỏng vấn: offline | online'"],
        ["interview_location", "VARCHAR(500) NULL COMMENT 'Địa điểm hoặc link phỏng vấn'"],
        ["interview_interviewer", "VARCHAR(255) NULL COMMENT 'Người phỏng vấn / liên hệ'"],
        ["interview_note", "TEXT NULL COMMENT 'Ghi chú mời phỏng vấn'"],
        ["interview_invited_at", "DATETIME NULL COMMENT 'Thời điểm gửi email mời phỏng vấn'"],
      ];
      for (const [colName, colDef] of candidateInterviewColumns) {
        if (!(await hasColumn("candidates", colName))) {
          await db.query(`ALTER TABLE candidates ADD COLUMN ${colName} ${colDef}`);
        }
      }

      await db.query(`
        CREATE TABLE IF NOT EXISTS job_offers (
          id INT NOT NULL AUTO_INCREMENT,
          candidate_id INT NOT NULL,
          salary DECIMAL(15, 2) NOT NULL,
          start_date DATE NOT NULL,
          contract_type VARCHAR(100) NOT NULL DEFAULT 'PROBATION',
          id_card_number VARCHAR(30) NULL,
          id_card_issue_date DATE NULL,
          id_card_place VARCHAR(255) NULL,
          permanent_address VARCHAR(500) NULL,
          bank_account VARCHAR(50) NULL,
          bank_name VARCHAR(150) NULL,
          tax_code VARCHAR(50) NULL,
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
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      if (!(await hasColumn("contracts", "offer_id"))) {
        await db.query(
          "ALTER TABLE contracts ADD COLUMN offer_id INT NULL COMMENT 'Khóa ngoại tới job_offers.id'",
        );
      }

      if (!(await hasIndex("contracts", "idx_contracts_offer_id"))) {
        await db.query(
          "ALTER TABLE contracts ADD INDEX idx_contracts_offer_id (offer_id)",
        );
      }

      if (!(await hasForeignKey("contracts", "fk_contracts_offer_id"))) {
        await db.query(`
          ALTER TABLE contracts
            ADD CONSTRAINT fk_contracts_offer_id
            FOREIGN KEY (offer_id) REFERENCES job_offers(id)
            ON DELETE SET NULL ON UPDATE CASCADE
        `);
      }

      await db.query(`
        CREATE TABLE IF NOT EXISTS asset_requests (
          id INT NOT NULL AUTO_INCREMENT,
          contract_id INT NOT NULL,
          candidate_id INT NULL,
          employee_name VARCHAR(255) NOT NULL,
          department VARCHAR(150) NULL,
          start_date DATE NULL,
          recommended_kit_json JSON NULL,
          assigned_assets_json JSON NULL,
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
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    })().catch((error) => {
      schemaReadyPromise = null;
      throw error;
    });
  }

  return schemaReadyPromise;
};
