import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const EXPECTED_TABLES = [
  "contract_appendices",
  "contract_terminations",
  "contract_termination_logs",
];

const run = async () => {
  const sqlPath = path.resolve(
    __dirname,
    "../migrations/016_contract_appendices_and_terminations.up.sql",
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
    console.log(
      "Đang chạy migration 016_contract_appendices_and_terminations.up.sql ...",
    );
    await connection.query(sql);

    const [rows] = await connection.query("SHOW TABLES");
    const existing = new Set(rows.map((r) => Object.values(r)[0]));
    const missing = EXPECTED_TABLES.filter((t) => !existing.has(t));

    if (missing.length > 0) {
      throw new Error(`Thiếu bảng sau migration: ${missing.join(", ")}`);
    }

    for (const table of EXPECTED_TABLES) {
      const [indexes] = await connection.query(`SHOW INDEX FROM ${table}`);
      const indexNames = [...new Set(indexes.map((i) => i.Key_name))];
      console.log(`  - ${table}: indexes = [${indexNames.join(", ")}]`);
    }

    console.log(
      `✅ Migration thành công ${EXPECTED_TABLES.length}/${EXPECTED_TABLES.length} bảng.`,
    );
  } finally {
    await connection.end();
  }
};

run().catch((error) => {
  console.error(
    "❌ Lỗi chạy migration Phụ lục & Thanh lý hợp đồng:",
    error,
  );
  process.exit(1);
});
