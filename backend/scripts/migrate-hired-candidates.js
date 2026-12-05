import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const run = async () => {
  const sqlPath = path.resolve(
    __dirname,
    "../migrations/014_create_hired_candidates.up.sql",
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
    console.log("Đang chạy migration 014_create_hired_candidates.up.sql ...");
    await connection.query(sql);

    const [[countRow]] = await connection.query(
      "SELECT COUNT(*) AS total, SUM(contract_status = 'PENDING') AS pending_total FROM hired_candidates",
    );
    console.log(
      `✅ Migration 014 hoàn tất!\n` +
        `   - Tổng bản ghi hired_candidates: ${countRow.total}\n` +
        `   - Đang chờ tạo hợp đồng (PENDING): ${countRow.pending_total}`,
    );
  } finally {
    await connection.end();
  }
};

run().catch((error) => {
  console.error("❌ Lỗi chạy migration 014:", error);
  process.exit(1);
});
