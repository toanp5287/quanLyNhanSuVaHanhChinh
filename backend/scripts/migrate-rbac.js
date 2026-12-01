import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const run = async () => {
  const sqlPath = path.resolve(__dirname, "../migrations/010_rbac_scope_audit.up.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "hr_management",
    multipleStatements: true,
    ssl:
      String(process.env.DB_SSL || "").toLowerCase() === "true"
        ? { rejectUnauthorized: false }
        : undefined,
  });

  try {
    console.log("Đang chạy migration 010_rbac_scope_audit.up.sql ...");
    await connection.query(sql);
    console.log("Hoàn tất chuẩn hóa RBAC, phân quyền 7 vai trò và tạo bảng rbac_audit_logs.");
  } finally {
    await connection.end();
  }
};

run().catch((error) => {
  console.error("Lỗi chạy migration RBAC:", error);
  process.exit(1);
});
