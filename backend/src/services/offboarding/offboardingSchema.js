import { db } from "../../config/database.js";

let offboardingSchemaPromise = null;

const runAlterSafe = async (sql) => {
  try {
    await db.query(sql);
  } catch (err) {
    const code = String(err?.code || "");
    const msg = String(err?.message || "");
    if (
      code === "ER_DUP_FIELDNAME" ||
      code === "ER_DUP_KEYNAME" ||
      /duplicate column|duplicate key name/i.test(msg)
    ) {
      return;
    }
    if (
      code === "ER_NO_SUCH_TABLE" ||
      code === "ECONNREFUSED" ||
      code === "ENOTFOUND"
    ) {
      return;
    }
    throw err;
  }
};

export const ensureOffboardingHandoverSchema = async () => {
  if (!offboardingSchemaPromise) {
    offboardingSchemaPromise = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS work_handovers (
          id BIGINT NOT NULL AUTO_INCREMENT,
          handover_code VARCHAR(50) NOT NULL,
          contract_id INT NOT NULL,
          employee_id INT NOT NULL,
          manager_employee_id INT NULL,
          renewal_case_id BIGINT NULL,
          termination_id BIGINT NULL,
          status ENUM('SCHEDULED', 'SENT', 'SUBMITTED', 'REVISION_REQUIRED', 'APPROVED', 'CANCELLED') NOT NULL DEFAULT 'SENT',
          scheduled_send_at DATETIME NULL,
          sent_at DATETIME NULL,
          submitted_at DATETIME NULL,
          reviewed_at DATETIME NULL,
          approved_at DATETIME NULL,
          reviewed_by_user_id INT NULL,
          employee_note TEXT NULL,
          manager_comment TEXT NULL,
          pdf_file_id INT NULL,
          created_by INT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY uk_work_handovers_code (handover_code),
          INDEX idx_wh_contract_status (contract_id, status),
          INDEX idx_wh_employee_status (employee_id, status),
          INDEX idx_wh_manager_status (manager_employee_id, status),
          INDEX idx_wh_termination (termination_id),
          INDEX idx_wh_schedule (status, scheduled_send_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await db.query(`
        CREATE TABLE IF NOT EXISTS work_handover_items (
          id BIGINT NOT NULL AUTO_INCREMENT,
          work_handover_id BIGINT NOT NULL,
          task_title VARCHAR(255) NOT NULL,
          task_description TEXT NULL,
          document_links TEXT NULL,
          receiver_employee_id INT NULL,
          receiver_name VARCHAR(255) NULL,
          completion_status VARCHAR(40) NOT NULL DEFAULT 'IN_PROGRESS',
          sort_order INT NOT NULL DEFAULT 0,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          INDEX idx_whi_handover (work_handover_id, sort_order),
          INDEX idx_whi_receiver (receiver_employee_id),
          CONSTRAINT fk_whi_handover_auto FOREIGN KEY (work_handover_id) REFERENCES work_handovers(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await db.query(`
        CREATE TABLE IF NOT EXISTS asset_handovers (
          id BIGINT NOT NULL AUTO_INCREMENT,
          handover_code VARCHAR(50) NOT NULL,
          contract_id INT NOT NULL,
          employee_id INT NOT NULL,
          renewal_case_id BIGINT NULL,
          termination_id BIGINT NULL,
          source_asset_request_id INT NULL,
          status ENUM('SCHEDULED', 'SENT', 'SUBMITTED', 'REVISION_REQUIRED', 'APPROVED', 'CANCELLED') NOT NULL DEFAULT 'SENT',
          scheduled_send_at DATETIME NULL,
          sent_at DATETIME NULL,
          submitted_at DATETIME NULL,
          approved_at DATETIME NULL,
          items_json JSON NULL,
          total_deduction_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
          employee_note TEXT NULL,
          reviewer_note TEXT NULL,
          reviewed_by_user_id INT NULL,
          pdf_file_id INT NULL,
          created_by INT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY uk_asset_handovers_code (handover_code),
          INDEX idx_ah_contract_status (contract_id, status),
          INDEX idx_ah_employee_status (employee_id, status),
          INDEX idx_ah_termination (termination_id),
          INDEX idx_ah_source_request (source_asset_request_id),
          INDEX idx_ah_schedule (status, scheduled_send_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      const alterStatements = [
        `ALTER TABLE contract_terminations ADD COLUMN renewal_case_id BIGINT NULL`,
        `ALTER TABLE contract_terminations ADD COLUMN work_handover_id BIGINT NULL`,
        `ALTER TABLE contract_terminations ADD COLUMN asset_handover_id BIGINT NULL`,
        `ALTER TABLE contract_terminations ADD COLUMN work_handover_file_id INT NULL`,
        `ALTER TABLE contract_terminations ADD COLUMN asset_handover_file_id INT NULL`,
        `ALTER TABLE contract_terminations ADD COLUMN override_handover_gate TINYINT(1) NOT NULL DEFAULT 0`,
        `ALTER TABLE contract_terminations ADD COLUMN override_gate_note TEXT NULL`,
        `ALTER TABLE contract_terminations ADD COLUMN no_notice_penalty TINYINT(1) NOT NULL DEFAULT 0`,
      ];
      for (const sql of alterStatements) {
        await runAlterSafe(sql);
      }
    })().catch((err) => {
      offboardingSchemaPromise = null;
      throw err;
    });
  }
  return offboardingSchemaPromise;
};
