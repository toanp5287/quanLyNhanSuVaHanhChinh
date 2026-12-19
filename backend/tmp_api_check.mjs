import dotenv from "dotenv";
dotenv.config();
import mysql from "mysql2/promise";
import jwt from "jsonwebtoken";
const base = "http://127.0.0.1:18080";
const contractId = 210002;
const token = jwt.sign(
  {
    user_id: 3,
    employee_id: 2,
    role_id: "HR_ADMIN",
    data_scope: "ALL",
    permissions: ["HR.CONTRACT_MANAGE", "HR.PROFILE_MANAGE", "HR.PROFILE_VIEW"],
  },
  process.env.JWT_SECRET,
  { expiresIn: "15m" },
);
const res = await fetch(`${base}/contracts/${contractId}`, {
  headers: { Authorization: `Bearer ${token}` },
});
const detail = await res.json();
console.log("DETAIL_STATUS", res.status);
console.log(
  "DETAIL",
  JSON.stringify({
    success: detail.success,
    id: detail.contract?.id,
    contract_code: detail.contract?.contract_code,
    status: detail.contract?.status,
    approval_status: detail.contract?.approval_status,
    employee_id: detail.contract?.employee_id,
    latest_file: detail.latest_file
      ? {
          id: detail.latest_file.id,
          version_no: detail.latest_file.version_no,
          file_path: detail.latest_file.file_path,
          stored_name: detail.latest_file.stored_name,
        }
      : null,
    versions: detail.files?.length,
    history: detail.history?.length,
    submissions: detail.submissions?.length,
    permissions: detail.permissions,
  }),
);

const db = await mysql.createConnection({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  ssl: { minVersion: "TLSv1.2" },
  connectTimeout: 8000,
});
const q = async (sql, params = []) => {
  const [r] = await db.query(sql, params);
  return r;
};
const tables = [
  "contracts",
  "contract_files",
  "contract_approval_logs",
  "contract_submission_history",
  "contract_signatures",
];
for (const t of tables) {
  const rows = await q(
    `SELECT * FROM ${t} WHERE contract_id=? ORDER BY id DESC LIMIT 10`,
    [contractId],
  );
  console.log(`TABLE:${t}`, JSON.stringify(rows));
}
const [ec] = await db.query(
  `SELECT * FROM employment_contracts WHERE contract_code=? OR id=? LIMIT 10`,
  [detail.contract?.contract_code, contractId],
);
console.log("TABLE:employment_contracts", JSON.stringify(ec));
await db.end();
