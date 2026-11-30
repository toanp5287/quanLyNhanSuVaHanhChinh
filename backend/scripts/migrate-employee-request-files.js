import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "../src/config/database.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const sqlPath = join(currentDir, "..", "migrations", "007_create_employee_request_files.up.sql");
const statements = readFileSync(sqlPath, "utf8")
  .split(/;\s*\r?\n/)
  .map((statement) => statement.trim())
  .filter(Boolean);

for (const statement of statements) {
  await db.query(statement);
}

console.log("Đã đảm bảo bảng employee_request_files");
await db.end();
