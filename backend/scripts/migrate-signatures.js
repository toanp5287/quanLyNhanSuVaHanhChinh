import { db } from "../src/config/database.js";

const createTable = async (name, definition) => {
  await db.query(`CREATE TABLE IF NOT EXISTS \`${name}\` (${definition}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  console.log(`Đã đảm bảo bảng ${name}`);
};

const main = async () => {
  await createTable(
    "user_signatures",
    `\`user_id\` INT NOT NULL,
     \`signature_data\` LONGTEXT NOT NULL,
     \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
     PRIMARY KEY (\`user_id\`),
     CONSTRAINT \`fk_user_signatures_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE`,
  );

  await createTable(
    "employee_request_signatures",
    `\`id\` BIGINT NOT NULL AUTO_INCREMENT,
     \`request_id\` BIGINT NOT NULL,
     \`user_id\` INT NOT NULL,
     \`role_id\` VARCHAR(30) NOT NULL,
     \`signer_name\` VARCHAR(255) NOT NULL,
     \`signature_data\` LONGTEXT NOT NULL,
     \`stage\` VARCHAR(30) NOT NULL,
     \`signed_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     PRIMARY KEY (\`id\`),
     UNIQUE KEY \`uniq_request_signature\` (\`request_id\`, \`user_id\`, \`stage\`),
     KEY \`idx_request_signature_request\` (\`request_id\`),
     CONSTRAINT \`fk_request_signatures_request\` FOREIGN KEY (\`request_id\`) REFERENCES \`employee_requests\` (\`id\`) ON DELETE CASCADE,
     CONSTRAINT \`fk_request_signatures_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE`,
  );

  console.log("Hoàn tất migration chữ ký.");
};

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Migration thất bại:", error);
    process.exit(1);
  });
