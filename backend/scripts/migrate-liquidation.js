import { db } from "../src/config/database.js";

const createTable = async (name, definition) => {
  await db.query(`CREATE TABLE IF NOT EXISTS \`${name}\` (${definition}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  console.log(`Đã đảm bảo bảng ${name}`);
};

const ensurePrimaryKey = async (table, column) => {
  const [rows] = await db.query(
    `SELECT 1
       FROM information_schema.TABLE_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND CONSTRAINT_TYPE = 'PRIMARY KEY'
      LIMIT 1`,
    [table],
  );
  if (!rows.length) {
    await db.query(`ALTER TABLE \`${table}\` ADD PRIMARY KEY (\`${column}\`)`);
    console.log(`Đã thêm khóa chính cho ${table}`);
  }
};

const main = async () => {
  await createTable(
    "liquidation_requests",
    `\`id\` BIGINT NOT NULL AUTO_INCREMENT,
     \`code\` VARCHAR(40) NOT NULL,
     \`employee_id\` INT NOT NULL,
     \`department_id\` INT DEFAULT NULL,
     \`employee_code_snapshot\` VARCHAR(50) DEFAULT NULL,
     \`full_name_snapshot\` VARCHAR(255) DEFAULT NULL,
     \`department_name_snapshot\` VARCHAR(255) DEFAULT NULL,
     \`position_name_snapshot\` VARCHAR(255) DEFAULT NULL,
     \`source_type\` VARCHAR(30) NOT NULL DEFAULT 'OTHER',
     \`source_request_id\` BIGINT DEFAULT NULL,
     \`proposed_by_user_id\` INT NOT NULL,
     \`proposed_by_role\` VARCHAR(30) NOT NULL,
     \`reason\` TEXT NOT NULL,
     \`violation_reference\` VARCHAR(255) DEFAULT NULL,
     \`effective_date\` DATE NOT NULL,
     \`handover_note\` TEXT DEFAULT NULL,
     \`settlement_note\` TEXT DEFAULT NULL,
     \`handover_document_json\` LONGTEXT DEFAULT NULL,
     \`handover_document_html\` LONGTEXT DEFAULT NULL,
     \`termination_document_json\` LONGTEXT DEFAULT NULL,
     \`termination_document_html\` LONGTEXT DEFAULT NULL,
     \`status\` VARCHAR(30) NOT NULL DEFAULT 'PENDING_HR',
     \`reject_reason\` TEXT DEFAULT NULL,
     \`submitted_at\` DATETIME DEFAULT NULL,
     \`completed_at\` DATETIME DEFAULT NULL,
     \`created_by\` INT NOT NULL,
     \`updated_by\` INT DEFAULT NULL,
     \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
     PRIMARY KEY (\`id\`),
     UNIQUE KEY \`uniq_liquidation_code\` (\`code\`),
     KEY \`idx_liquidation_employee\` (\`employee_id\`, \`status\`),
     KEY \`idx_liquidation_status\` (\`status\`, \`created_at\`),
     KEY \`idx_liquidation_source\` (\`source_request_id\`),
     CONSTRAINT \`fk_liquidation_employee\` FOREIGN KEY (\`employee_id\`) REFERENCES \`employees\` (\`id\`) ON DELETE RESTRICT,
     CONSTRAINT \`fk_liquidation_department\` FOREIGN KEY (\`department_id\`) REFERENCES \`departments\` (\`id\`) ON DELETE SET NULL,
     CONSTRAINT \`fk_liquidation_source_request\` FOREIGN KEY (\`source_request_id\`) REFERENCES \`employee_requests\` (\`id\`) ON DELETE SET NULL,
     CONSTRAINT \`fk_liquidation_proposer\` FOREIGN KEY (\`proposed_by_user_id\`) REFERENCES \`users\` (\`id\`) ON DELETE RESTRICT,
     CONSTRAINT \`fk_liquidation_creator\` FOREIGN KEY (\`created_by\`) REFERENCES \`users\` (\`id\`) ON DELETE RESTRICT`,
  );

  await ensurePrimaryKey("liquidation_requests", "id");

  await createTable(
    "liquidation_signatures",
    `\`id\` BIGINT NOT NULL AUTO_INCREMENT,
     \`liquidation_id\` BIGINT NOT NULL,
     \`user_id\` INT NOT NULL,
     \`role_id\` VARCHAR(30) NOT NULL,
     \`signer_name\` VARCHAR(255) NOT NULL,
     \`signature_data\` LONGTEXT NOT NULL,
     \`stage\` VARCHAR(30) NOT NULL,
     \`signed_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     PRIMARY KEY (\`id\`),
     UNIQUE KEY \`uniq_liquidation_signature\` (\`liquidation_id\`, \`user_id\`, \`stage\`),
     KEY \`idx_liquidation_signature\` (\`liquidation_id\`),
     CONSTRAINT \`fk_liquidation_signature_request\` FOREIGN KEY (\`liquidation_id\`) REFERENCES \`liquidation_requests\` (\`id\`) ON DELETE CASCADE,
     CONSTRAINT \`fk_liquidation_signature_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE`,
  );

  console.log("Hoàn tất migration đề xuất thanh lý.");
};

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Migration thất bại:", error);
    process.exit(1);
  });
