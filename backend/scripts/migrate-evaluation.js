import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const EXPECTED_TABLES = [
  "evaluation_templates",
  "evaluation_template_weights",
  "evaluation_cycles",
  "evaluation_department_kpis",
  "evaluation_records",
  "evaluation_items",
  "evaluation_360_feedback",
  "evaluation_calibration_logs",
  "promotion_nominations",
  "projects",
  "project_tasks",
  "evaluation_goal_unlock_logs",
];

const run = async () => {
  const sqlPath = path.resolve(
    __dirname,
    "../migrations/011_evaluation_anti_gaming_engine.up.sql",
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
    console.log("Đang chạy migration 011_evaluation_anti_gaming_engine.up.sql ...");
    await connection.query(sql);

    const [rows] = await connection.query("SHOW TABLES");
    const existing = new Set(rows.map((r) => Object.values(r)[0]));
    const missing = EXPECTED_TABLES.filter((t) => !existing.has(t));

    if (missing.length > 0) {
      throw new Error(`Thiếu bảng sau migration: ${missing.join(", ")}`);
    }

    console.log(
      `✅ Đã xác nhận tạo thành công ${EXPECTED_TABLES.length}/${EXPECTED_TABLES.length} bảng:\n  - ${EXPECTED_TABLES.join("\n  - ")}`,
    );
  } finally {
    await connection.end();
  }
};

run().catch((error) => {
  console.error("❌ Lỗi chạy migration Evaluation Engine:", error);
  process.exit(1);
});
