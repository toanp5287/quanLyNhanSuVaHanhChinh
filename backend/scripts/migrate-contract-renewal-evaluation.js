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
    "../migrations/013_contract_renewal_transparent_evaluation.up.sql",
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
    console.log("Đang chạy migration 013_contract_renewal_transparent_evaluation.up.sql ...");
    await connection.query(sql);

    const [[pmCount]] = await connection.query("SELECT COUNT(*) AS total FROM project_members");
    const [[whCount]] = await connection.query(
      "SELECT COUNT(*) AS total FROM work_histories WHERE decision_code LIKE 'WH-SEED-%'",
    );
    const [crCols] = await connection.query(
      `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'contract_renewals'
          AND COLUMN_NAME IN (
            'score_project_deadline','score_expertise','score_attendance_discipline',
            'score_teamwork','total_score','system_suggested_score','rating_grade',
            'is_discrepancy_flagged','discrepancy_explanation','proposed_salary_note',
            'reject_reason_group','evaluation_snapshot'
          )`,
    );

    console.log(
      `✅ Migration 013 hoàn tất!\n` +
        `   - Cột mới trên contract_renewals: ${crCols.length}/12\n` +
        `   - Bản ghi mẫu project_members: ${pmCount.total}\n` +
        `   - Bản ghi mẫu work_histories: ${whCount.total}`,
    );
  } finally {
    await connection.end();
  }
};

run().catch((error) => {
  console.error("❌ Lỗi chạy migration 013:", error);
  process.exit(1);
});
