import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const hasColumn = async (connection, tableName, columnName) => {
  const [rows] = await connection.query(
    `SELECT COUNT(*) AS total
       FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND COLUMN_NAME = ?`,
    [tableName, columnName],
  );
  return Number(rows[0]?.total || 0) > 0;
};

const hasIndex = async (connection, tableName, indexName) => {
  const [rows] = await connection.query(
    `SELECT COUNT(*) AS total
       FROM INFORMATION_SCHEMA.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND INDEX_NAME = ?`,
    [tableName, indexName],
  );
  return Number(rows[0]?.total || 0) > 0;
};

const hasForeignKey = async (connection, tableName, constraintName) => {
  const [rows] = await connection.query(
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

const run = async () => {
  const sqlPath = path.resolve(
    __dirname,
    "../migrations/015_create_recruitment_and_assets.up.sql",
  );
  const sql = fs.readFileSync(sqlPath, "utf8");

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "hr_management",
    multipleStatements: true,
    ssl: { minVersion: "TLSv1.2" },
  });

  try {
    console.log("Đang chạy migration 015_create_recruitment_and_assets.up.sql ...");
    await connection.query(sql);

    if (!(await hasColumn(connection, "contracts", "offer_id"))) {
      console.log("Đang thêm cột offer_id vào bảng contracts ...");
      await connection.query(
        "ALTER TABLE contracts ADD COLUMN offer_id INT NULL COMMENT 'Khóa ngoại tới job_offers.id'",
      );
    }

    if (!(await hasIndex(connection, "contracts", "idx_contracts_offer_id"))) {
      await connection.query(
        "ALTER TABLE contracts ADD INDEX idx_contracts_offer_id (offer_id)",
      );
    }

    if (!(await hasForeignKey(connection, "contracts", "fk_contracts_offer_id"))) {
      await connection.query(
        `ALTER TABLE contracts
           ADD CONSTRAINT fk_contracts_offer_id
           FOREIGN KEY (offer_id) REFERENCES job_offers(id)
           ON DELETE SET NULL ON UPDATE CASCADE`,
      );
    }

    console.log(
      "✅ Migration 015 hoàn tất! Đã tạo bảng job_posts, candidates, job_offers, asset_requests và bổ sung contracts.offer_id.",
    );
  } finally {
    await connection.end();
  }
};

run().catch((error) => {
  console.error("❌ Lỗi chạy migration 015:", error);
  process.exit(1);
});
