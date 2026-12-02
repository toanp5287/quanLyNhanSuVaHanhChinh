import bcrypt from "bcrypt";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { db } from "../src/config/database.js";
import {
  ensurePayrollLawSchema,
  resolveDefaultLawConfig,
} from "../src/services/payroll/payrollLawConfig.service.js";
import { buildPayrollCalculation } from "../src/services/payroll/payrollFormula.service.js";
import {
  calibrateRecord,
  finalizeRecord,
  recalculateDepartmentAnomalies,
  syncRecordSystemData,
} from "../src/services/evaluation/evaluation.service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const TEST_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || "123456";
const PRESERVED_TABLES = new Set(["roles", "permissions", "role_permissions"]);

const pad2 = (n) => String(n).padStart(2, "0");
const fmtDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const fmtDateTime = (d) =>
  `${fmtDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

const now = new Date();
const currYear = now.getFullYear();
const currMonthNum = now.getMonth() + 1;
const prevMonthDate = new Date(currYear, currMonthNum - 2, 1);
const prevYear = prevMonthDate.getFullYear();
const prevMonthNum = prevMonthDate.getMonth() + 1;

const CURR_MONTH = `${currYear}-${pad2(currMonthNum)}`;
const PREV_MONTH = `${prevYear}-${pad2(prevMonthNum)}`;
const TODAY_STR = fmtDate(now);

const prevMonthDay = (day) => `${PREV_MONTH}-${pad2(day)}`;
const currMonthDay = (day) => {
  const maxDay = Math.min(day, new Date(currYear, currMonthNum, 0).getDate());
  return `${CURR_MONTH}-${pad2(maxDay)}`;
};

const FAKE_SIG_SVG =
  "data:image/svg+xml;base64," +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="48"><text x="10" y="32" font-size="18" font-family="serif">Signed</text></svg>',
  ).toString("base64");

const run = async () => {
  console.log(`=== RESET & SEED 100% DATABASE (${PREV_MONTH} & ${CURR_MONTH}) ===`);
  const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);

  // 1. TRUNCATE sạch 63 bảng dữ liệu (giữ nguyên 3 bảng định nghĩa RBAC: roles, permissions, role_permissions)
  const [tableRows] = await db.query("SHOW TABLES");
  const allTables = tableRows.map((r) => Object.values(r)[0]).sort();

  const conn = await db.getConnection();
  try {
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const tbl of allTables) {
      if (PRESERVED_TABLES.has(tbl)) continue;
      await conn.query(`TRUNCATE TABLE \`${tbl}\``);
    }
    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    console.log(`✓ Đã TRUNCATE sạch ${allTables.length - PRESERVED_TABLES.size} bảng dữ liệu.`);
  } finally {
    conn.release();
  }

  // Đảm bảo canonical data_scope cho 7 Role (cấp công ty thấy đủ 16/16, MANAGER chỉ thấy phòng ban)
  await db.query("UPDATE roles SET data_scope = 'ALL'        WHERE id IN ('SUPER_ADMIN','DIRECTOR','HR_ADMIN','CB_PAYROLL','OFFICE_ADMIN')");
  await db.query("UPDATE roles SET data_scope = 'DEPARTMENT' WHERE id = 'MANAGER'");
  await db.query("UPDATE roles SET data_scope = 'SELF'       WHERE id = 'EMPLOYEE'");
  await db.query("UPDATE permissions SET is_ess = 1 WHERE permission_code = 'EVAL.SELF_ASSESS'");
  await db.query(`
    INSERT IGNORE INTO role_permissions (role_id, permission_id)
    SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_code = 'EVAL.SELF_ASSESS'
    WHERE r.id IN ('EMPLOYEE','MANAGER','HR_ADMIN','DIRECTOR','SUPER_ADMIN','CB_PAYROLL','OFFICE_ADMIN')
  `);
  await db.query(`
    INSERT IGNORE INTO role_permissions (role_id, permission_id)
    SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_code = 'EVAL.REVIEW_9BOX'
    WHERE r.id IN ('MANAGER','HR_ADMIN','DIRECTOR','SUPER_ADMIN')
  `);

  // =========================================================================
  // NHÓM 1: CẤU HÌNH NỀN & LUẬT ĐỊNH
  // =========================================================================
  await ensurePayrollLawSchema();

  await db.query(
    `INSERT INTO attendance_policies (id, code, name, is_default, rules_json)
     VALUES (1, 'POL_DEFAULT_2026', 'Quy chế chấm công & phạt đi muộn chuẩn 2026', 1, ?)`,
    [
      JSON.stringify({
        grace_late_minutes: 5,
        grace_late_monthly_quota: 3,
        late_explain_deadline_hours: 24,
        late_approval_reminder_hours: 24,
        late_approval_escalate_hours: 48,
        late_penalty_tiers: [
          { min_minutes: 6, max_minutes: 15, amount: 50000 },
          { min_minutes: 16, max_minutes: 30, amount: 100000 },
          { min_minutes: 31, max_minutes: 999, amount: 200000 },
        ],
      }),
    ],
  );

  await db.query(
    `INSERT INTO attendance_network_settings (id, office_allowed_ips, login_allowed_ips)
     VALUES (1, '127.0.0.1,::1,192.168.1.0/24', '')`,
  );

  await db.query(
    `INSERT INTO attendance_security_settings (id, require_device_check, require_ip_check, allowed_ips)
     VALUES (1, 0, 0, ?)`,
    [JSON.stringify(["127.0.0.1", "::1"])],
  );

  await db.query(
    `INSERT INTO camera_kiosk_configs
       (id, branch_id, punch_mode, require_checkin_for_checkout, anti_double_punch_minutes,
        checkout_repeat_policy, checkout_confirm_seconds, show_estimated_workday, ai_config_json, network_config_json)
     VALUES (1, 1, 'AUTO_SMART', 1, 2, 'OVERWRITE_LATEST', 5, 1, ?, ?)`,
    [
      JSON.stringify({ min_confidence: 0.65, liveness_enabled: true }),
      JSON.stringify({ allowed_ips: ["127.0.0.1", "::1"] }),
    ],
  );

  await db.query(
    `INSERT INTO holidays (holiday_date, name, ot_rate, is_paid) VALUES
     ('${currYear}-01-01', 'Tết Dương lịch', 3.00, 1),
     ('${currYear}-04-30', 'Ngày Giải phóng miền Nam', 3.00, 1),
     ('${currYear}-05-01', 'Ngày Quốc tế Lao động', 3.00, 1),
     ('${currYear}-09-02', 'Ngày Quốc khánh', 3.00, 1)`,
  );

  // =========================================================================
  // NHÓM 2: 4 PHÒNG BAN, 12 CHỨC DANH, 16 NHÂN SỰ (100% ĐỦ CỘT, 0% FACE-ID)
  // =========================================================================
  await db.query(`
    INSERT INTO departments (id, parent_id, department_code, dept_code, name, department_name, headcount_limit, description, status) VALUES
    (1, NULL, 'BOD',   'BOD',   'Ban Giám đốc',               'Ban Giám đốc',               5,  'Điều hành chiến lược và quản trị doanh nghiệp', 'ACTIVE'),
    (2, 1,    'TECH',  'TECH',  'Phòng Kỹ thuật & Phần mềm',  'Phòng Kỹ thuật & Phần mềm',  30, 'Phát triển sản phẩm, hạ tầng và đảm bảo chất lượng', 'ACTIVE'),
    (3, 1,    'HR',    'HR',    'Phòng Hành chính – Nhân sự', 'Phòng Hành chính – Nhân sự', 15, 'Quản trị nhân sự, C&B, tuyển dụng và hành chính', 'ACTIVE'),
    (4, 1,    'SALES', 'SALES', 'Phòng Kinh doanh',           'Phòng Kinh doanh',           25, 'Phát triển thị trường, tư vấn khách hàng và doanh số', 'ACTIVE')
  `);

  await db.query(`
    INSERT INTO positions (id, department_id, position_code, pos_code, title, position_name, name, grade_level, job_description, job_requirements, min_salary, max_salary, position_allowance, level_rank) VALUES
    (1,  1, 'POS_CEO',   'POS_CEO',   'Tổng Giám đốc',            'Tổng Giám đốc',            'Tổng Giám đốc',            'L7', 'Điều hành toàn bộ doanh nghiệp',          'Tối thiểu 10 năm kinh nghiệm quản trị', 50000000, 90000000, 5000000, 7),
    (2,  1, 'POS_ADMIN', 'POS_ADMIN', 'Quản trị Hệ thống IT',     'Quản trị Hệ thống IT',     'Quản trị Hệ thống IT',     'L5', 'Quản trị hạ tầng, bảo mật và RBAC',       'Kinh nghiệm Linux, MySQL, Security',    25000000, 45000000, 2000000, 5),
    (3,  2, 'POS_EM',    'POS_EM',    'Trưởng phòng Kỹ thuật',    'Trưởng phòng Kỹ thuật',    'Trưởng phòng Kỹ thuật',    'L6', 'Quản lý đội ngũ kỹ sư và kiến trúc',      'Tối thiểu 7 năm quản lý kỹ thuật',      40000000, 70000000, 4000000, 6),
    (4,  2, 'POS_LEAD',  'POS_LEAD',  'Tech Lead',                'Tech Lead',                'Tech Lead',                'L5', 'Dẫn dắt kỹ thuật, review code & task',    'Tối thiểu 5 năm Node.js/Architecture',  30000000, 50000000, 2000000, 5),
    (5,  2, 'POS_DEV',   'POS_DEV',   'Kỹ sư Phần mềm',           'Kỹ sư Phần mềm',           'Kỹ sư Phần mềm',           'L3', 'Phát triển tính năng backend/frontend',   'Thành thạo JS/TS, SQL, REST API',       15000000, 35000000,  500000, 3),
    (6,  2, 'POS_QA',    'POS_QA',    'Kỹ sư Kiểm thử (QA)',      'Kỹ sư Kiểm thử (QA)',      'Kỹ sư Kiểm thử (QA)',      'L2', 'Kiểm thử chất lượng & tự động hóa',       'Kinh nghiệm test manual/automation',    10000000, 22000000,  300000, 2),
    (7,  3, 'POS_HRM',   'POS_HRM',   'Trưởng phòng Nhân sự',     'Trưởng phòng Nhân sự',     'Trưởng phòng Nhân sự',     'L6', 'Quản lý nhân sự, đánh giá & văn hóa',     'Tối thiểu 6 năm quản trị nhân sự',      30000000, 50000000, 3000000, 6),
    (8,  3, 'POS_CB',    'POS_CB',    'Chuyên viên C&B',          'Chuyên viên C&B',          'Chuyên viên C&B',          'L4', 'Tính lương, BHXH, thuế TNCN, chốt công',  'Am hiểu Luật Lao động & Thuế TNCN',     18000000, 30000000, 1000000, 4),
    (9,  3, 'POS_ADM',   'POS_ADM',   'Quản lý Hành chính',       'Quản lý Hành chính',       'Quản lý Hành chính',       'L4', 'Quản lý văn phòng, tài sản, thiết bị',    'Kỹ năng tổ chức hành chính tốt',        16000000, 26000000, 1000000, 4),
    (10, 3, 'POS_HRS',   'POS_HRS',   'Chuyên viên HCNS',         'Chuyên viên HCNS',         'Chuyên viên HCNS',         'L3', 'Hỗ trợ hồ sơ nhân sự, chấm công, đào tạo','Tốt nghiệp chuyên ngành QTNL',          12000000, 20000000,  500000, 3),
    (11, 4, 'POS_SM',    'POS_SM',    'Trưởng phòng Kinh doanh',  'Trưởng phòng Kinh doanh',  'Trưởng phòng Kinh doanh',  'L6', 'Quản lý mục tiêu doanh số & đội sales',   'Tối thiểu 6 năm B2B Sales',             30000000, 55000000, 3000000, 6),
    (12, 4, 'POS_SE',    'POS_SE',    'Chuyên viên Kinh doanh',   'Chuyên viên Kinh doanh',   'Chuyên viên Kinh doanh',   'L3', 'Tư vấn khách hàng và chốt hợp đồng',      'Kỹ năng đàm phán & chăm sóc KH',        12000000, 28000000,  500000, 3),
    (13, 4, 'POS_CTV',   'POS_CTV',   'Cộng tác viên Kinh doanh', 'Cộng tác viên Kinh doanh', 'Cộng tác viên Kinh doanh', 'L1', 'Hỗ trợ chiến dịch bán hàng ngắn hạn',     'Giao tiếp tốt, năng động',               7000000, 12000000,       0, 1)
  `);

  // Tạo thiết bị chấm công trước để gắn device_id = 1 cho 100% nhân sự
  await db.query(
    `INSERT INTO allowed_devices (id, device_name, location, device_token_hash, allow_attendance, allow_face_enroll, is_active, last_ip, allowed_ip, note)
     VALUES (1, 'Kiosk Lễ Tân Tầng 1', 'Sảnh chính Hà Nội', ?, 1, 1, 1, '127.0.0.1', '127.0.0.1', 'Thiết bị chấm công văn phòng chính')`,
    [crypto.createHash("sha256").update("KIOSK-MAIN-TOKEN-2026").digest("hex")],
  );

  // 16 nhân sự: BOD(2), TECH(6), HR(4), SALES(4) — Đầy đủ 100% thông tin thật VN, 0% FaceID
  const EMPLOYEES = [
    // id, code, dept, pos, name, gender, dob, phone, email, address, cccd, tax, base, ins, meal, fuel, other, depCnt, bankAcc, bankName, hire, resign, workStatus, mgrId, roleId, scope, userActive
    // --- BAN GIÁM ĐỐC (BOD: 2 người) ---
    [1,  "NV0001", 1, 1,  "Nguyễn Thành Nam",    "MALE",   "1982-05-12", "0901123401", "director@company.vn",     "Số 18 Lý Thường Kiệt, Hoàn Kiếm, Hà Nội",        "001082012301", "8012345601", 65000000, 65000000, 730000, 500000, 500000, 1, "0011004567001", "Vietcombank - CN Sở Giao Dịch", "2020-01-01", null,             "WORKING",  1,  "DIRECTOR",     "ALL",        1],
    [2,  "NV0002", 1, 2,  "Đỗ Quốc Hiếu",        "MALE",   "1991-08-20", "0901123402", "admin@company.vn",        "Số 45 Nguyễn Chí Thanh, Đống Đa, Hà Nội",        "001091012302", "8012345602", 40000000, 40000000, 730000, 300000, 300000, 0, "1903456789002", "Techcombank - CN Ba Đình",      "2021-03-01", null,             "WORKING",  1,  "SUPER_ADMIN",  "ALL",        1],

    // --- PHÒNG KỸ THUẬT & PHẦN MỀM (TECH: 6 người) ---
    [3,  "NV0003", 2, 3,  "Phạm Quang Vinh",     "MALE",   "1987-09-15", "0902234503", "mgr.tech@company.vn",     "Số 102 Duy Tân, Cầu Giấy, Hà Nội",               "001087023403", "8012345603", 60000000, 60000000, 730000, 400000, 500000, 1, "2151000888003", "BIDV - CN Cầu Giấy",            "2021-02-01", null,             "WORKING",  1,  "MANAGER",      "DEPARTMENT", 1],
    [4,  "NV0004", 2, 4,  "Nguyễn Hoàng Phúc",   "MALE",   "1992-04-09", "0902234504", "lead.tech@company.vn",    "Số 28 Trung Kính, Cầu Giấy, Hà Nội",             "001092023404", "8012345604", 35000000, 35000000, 730000, 300000, 200000, 2, "0868889990004", "MB Bank - CN Mỹ Đình",          "2022-08-01", null,             "WORKING",  3,  "MANAGER",      "DEPARTMENT", 1],
    [5,  "NV0005", 2, 5,  "Hoàng Văn Tùng",      "MALE",   "1996-10-11", "0902234505", "dev1@company.vn",         "Số 74 Xuân Thủy, Cầu Giấy, Hà Nội",              "001096023405", "8012345605", 24000000, 24000000, 730000, 200000, 200000, 0, "1903667788005", "Techcombank - CN Cầu Giấy",     "2023-03-15", null,             "WORKING",  3,  "EMPLOYEE",     "SELF",       1],
    [6,  "NV0006", 2, 5,  "Đặng Tuấn Kiệt",      "MALE",   "1997-12-03", "0902234506", "dev2@company.vn",         "Số 19 Hoàng Quốc Việt, Bắc Từ Liêm, Hà Nội",     "001097023406", "8012345606", 26000000, 26000000, 730000, 200000, 200000, 0, "0021005566006", "Vietcombank - CN Thăng Long",   "2023-09-01", null,             "WORKING",  3,  "EMPLOYEE",     "SELF",       1],
    [7,  "NV0007", 2, 5,  "Trần Đức Mạnh",       "MALE",   "1998-03-17", "0902234507", "dev3@company.vn",         "Số 56 Tố Hữu, Nam Từ Liêm, Hà Nội",              "001098023407", "8012345607", 22000000, 22000000, 730000, 200000, 100000, 0, "1122334455007", "ACB - CN Thanh Xuân",           "2024-02-01", null,             "WORKING",  4,  "EMPLOYEE",     "SELF",       1],
    [8,  "NV0008", 2, 6,  "Võ Thị Thanh Trúc",   "FEMALE", "2000-06-25", "0382234508", "qa.probation@company.vn", "Số 88 Hồ Tùng Mậu, Nam Từ Liêm, Hà Nội",         "001200023408", "8012345608", 10000000, 10000000, 730000, 200000, 0,      0, "1012023034008", "VPBank - CN Mỹ Đình",           prevMonthDay(1), null,          "WORKING",  3,  "EMPLOYEE",     "SELF",       1],

    // --- PHÒNG HÀNH CHÍNH – NHÂN SỰ (HR: 4 người) ---
    [9,  "NV0009", 3, 7,  "Trần Thu Hà",         "FEMALE", "1988-11-04", "0903345609", "hr@company.vn",           "Số 32 Kim Mã, Ba Đình, Hà Nội",                  "001188034509", "8012345609", 36000000, 36000000, 730000, 300000, 300000, 1, "0011007788009", "Vietcombank - CN Ba Đình",      "2021-06-01", null,             "WORKING",  1,  "HR_ADMIN",     "ALL",        1],
    [10, "NV0010", 3, 8,  "Lê Minh Anh",         "FEMALE", "1994-02-18", "0903345610", "cb@company.vn",           "Số 64 Láng Hạ, Đống Đa, Hà Nội",                 "001194034510", "8012345610", 25000000, 25000000, 730000, 200000, 200000, 0, "1903778899010", "Techcombank - CN Láng Hạ",      "2022-01-10", null,             "WORKING",  9,  "CB_PAYROLL",   "ALL",        1],
    [11, "NV0011", 3, 9,  "Đinh Thị Mai Phương", "FEMALE", "1993-07-22", "0903345611", "office@company.vn",       "Số 15 Thái Hà, Đống Đa, Hà Nội",                 "001193034511", "8012345611", 21000000, 21000000, 730000, 200000, 200000, 0, "2151000999011", "BIDV - CN Đống Đa",             "2022-05-01", null,             "WORKING",  9,  "OFFICE_ADMIN", "ALL",        1],
    [12, "NV0012", 3, 10, "Nguyễn Thị Hồng Ngọc","FEMALE", "1998-09-29", "0393345612", "hr.staff@company.vn",     "Số 120 Giải Phóng, Hai Bà Trưng, Hà Nội",        "001198034512", "8012345612", 16000000, 16000000, 730000, 200000, 100000, 0, "0868112233012", "MB Bank - CN Hai Bà Trưng",     "2024-04-01", null,             "WORKING",  9,  "EMPLOYEE",     "SELF",       1],

    // --- PHÒNG KINH DOANH (SALES: 4 người) ---
    [13, "NV0013", 4, 11, "Vũ Ngọc Diện",        "MALE",   "1989-03-27", "0904456713", "mgr.sale@company.vn",     "Số 88 Trần Duy Hưng, Cầu Giấy, Hà Nội",          "001089045613", "8012345613", 42000000, 42000000, 730000, 500000, 500000, 1, "0011009900013", "Vietcombank - CN Thanh Xuân",   "2021-10-01", null,             "WORKING",  1,  "MANAGER",      "DEPARTMENT", 1],
    [14, "NV0014", 4, 12, "Bùi Phương Thảo",     "FEMALE", "1995-08-14", "0904456714", "sale1@company.vn",        "Số 210 Nguyễn Trãi, Thanh Xuân, Hà Nội",         "001195045614", "8012345614", 19000000, 19000000, 730000, 300000, 200000, 0, "1903889900014", "Techcombank - CN Thanh Xuân",   "2023-05-01", null,             "WORKING",  13, "EMPLOYEE",     "SELF",       1],
    [15, "NV0015", 4, 12, "Lý Hoàng Nam",        "MALE",   "1994-01-30", "0904456715", "resigned@company.vn",     "Số 42 Lê Văn Lương, Thanh Xuân, Hà Nội",         "001094045615", "8012345615", 19000000, 19000000, 730000, 300000, 0,      0, "1122334455015", "ACB - CN Hà Nội",               "2022-04-01", prevMonthDay(28), "RESIGNED", 13, "EMPLOYEE",     "SELF",       0],
    [16, "NV0016", 4, 13, "Ngô Thị Lan Hương",   "FEMALE", "1999-11-19", "0384456716", "shortterm@company.vn",    "Số 77 Minh Khai, Hai Bà Trưng, Hà Nội",          "001199045616", "8012345616", 9000000,  9000000,  0,      200000, 0,      0, "1012023034016", "VPBank - CN Hoàn Kiếm",         prevMonthDay(1), null,          "WORKING",  13, "EMPLOYEE",     "SELF",       1],
  ];

  for (const e of EMPLOYEES) {
    const devHash = crypto.createHash("sha256").update(`OFFICE-DEV-${e[1]}`).digest("hex");
    await db.query(
      `INSERT INTO employees
         (id, employee_code, department_id, position_id, full_name, gender, dob, phone, email, address,
          citizen_id, tax_code, base_salary, insurance_salary, meal_fuel_allowance, dependents_count,
          bank_account, bank_name, hire_date, resign_date, work_status,
          face_descriptor, allowed_device_hash, allowed_lat, allowed_lng, allowed_radius_meters,
          manager_id, data_scope,
          face_status, face_enrolled_at, face_reset_by, face_reset_at, face_reset_reason,
          device_id, client_ip, insurance_region, meal_cash_allowance, fuel_allowance, other_allowance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
               ?, ?, ?, ?, ?, ?,
               ?, ?, ?, ?, ?,
               NULL, ?, 21.0285110, 105.8048170, 150,
               ?, ?,
               'UNREGISTERED', NULL, NULL, NULL, NULL,
               1, '127.0.0.1', 'I', ?, ?, ?)`,
      [
        e[0], e[1], e[2], e[3], e[4], e[5], e[6], e[7], e[8], e[9],
        e[10], e[11], e[12], e[13], e[14] + e[15], e[17],
        e[18], e[19], e[20], e[21], e[22],
        devHash,
        e[23], e[25],
        e[14], e[15], e[16],
      ],
    );

    const username = e[8].split("@")[0];
    await db.query(
      `INSERT INTO users (id, employee_id, role_id, username, password_hash, is_active, last_login)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [e[0], e[0], e[24], username, passwordHash, e[26]],
    );
  }

  // Gán trưởng phòng & cập nhật approved_by cho allowed_devices
  await db.query("UPDATE departments SET manager_id = 1  WHERE id = 1");
  await db.query("UPDATE departments SET manager_id = 3  WHERE id = 2");
  await db.query("UPDATE departments SET manager_id = 9  WHERE id = 3");
  await db.query("UPDATE departments SET manager_id = 13 WHERE id = 4");
  await db.query("UPDATE allowed_devices SET approved_by = 2, last_used_at = NOW() WHERE id = 1");

  await db.query(
    `INSERT INTO authorized_devices (device_name, device_code, auth_mode, ip_address, mac_address, device_token_hash, location, note, is_active, allow_face_enroll, last_used_at, last_ip, user_agent, created_by, updated_by)
     VALUES ('Máy chấm công Tầng 3 - TECH', 'DEV-TECH-01', 'IP', '127.0.0.1', 'AA:BB:CC:DD:EE:01', ?, 'Tầng 3 - Khối Kỹ thuật', 'Cho phép chấm công văn phòng', 1, 1, NOW(), '127.0.0.1', 'HRM-Kiosk/2.0', 2, 2)`,
    [crypto.createHash("sha256").update("DEV-TECH-01-TOKEN").digest("hex")],
  );

  // Người phụ thuộc (đủ ACTIVE & EXPIRED)
  await db.query(`
    INSERT INTO dependents (employee_id, full_name, relationship, dob, citizen_or_birth_cert, tax_code, deduction_start, deduction_end, status) VALUES
    (1,  'Nguyễn Minh Khang', 'Con ruột', '2014-05-10', 'KS20140001', '8900000001', '2021-01-01', NULL,         'ACTIVE'),
    (3,  'Phạm Ngọc Hân',     'Con ruột', '2018-03-12', 'KS20180003', '8900000003', '2022-01-01', NULL,         'ACTIVE'),
    (3,  'Phạm Văn Bảy',      'Cha đẻ',   '1955-02-01', '0010550003', '8900000013', '2022-01-01', '2025-12-31', 'EXPIRED'),
    (4,  'Nguyễn An Nhiên',   'Con ruột', '2019-07-08', 'KS20190004', '8900000004', '2023-01-01', NULL,         'ACTIVE'),
    (4,  'Nguyễn Gia Huy',    'Con ruột', '2021-11-15', 'KS20210004', '8900000014', '2023-01-01', NULL,         'ACTIVE'),
    (9,  'Trần Gia Bảo',      'Con ruột', '2016-09-20', 'KS20160009', '8900000009', '2022-01-01', NULL,         'ACTIVE'),
    (13, 'Vũ Bảo Châu',       'Con ruột', '2017-04-22', 'KS20170013', '8900000013', '2022-06-01', NULL,         'ACTIVE')
  `);

  await db.query(
    `INSERT INTO user_signatures (user_id, signature_data) VALUES (1, ?), (3, ?), (9, ?), (13, ?)`,
    [FAKE_SIG_SVG, FAKE_SIG_SVG, FAKE_SIG_SVG, FAKE_SIG_SVG],
  );

  await db.query(`
    INSERT INTO work_histories (decision_code, employee_id, action_type, from_department_id, to_department_id, from_position_id, to_position_id, old_salary, new_salary, effective_date, note) VALUES
    ('QD-2025-001', 4, 'PROMOTION',     2, 2, 5, 4, 28000000, 35000000, '2025-07-01', 'Bổ nhiệm Tech Lead Phòng Kỹ thuật'),
    ('QD-2026-002', 5, 'SALARY_ADJUST', 2, 2, 5, 5, 21000000, 24000000, '2026-01-01', 'Điều chỉnh lương định kỳ năm 2026')
  `);

  await db.query(
    `INSERT INTO rbac_audit_logs (actor_id, target_role_id, action, before_json, after_json)
     VALUES (2, 'EMPLOYEE', 'SYNC_DEFAULT_ESS', ?, ?)`,
    [JSON.stringify({ permissions: [] }), JSON.stringify({ permissions: ["ESS.PROFILE_VIEW", "EVAL.SELF_ASSESS"] })],
  );

  // =========================================================================
  // NHÓM 3: HỢP ĐỒNG (16/16 NHÂN SỰ), TÁI KÝ & THANH LÝ
  // =========================================================================
  await db.query(`
    INSERT INTO contract_templates (id, name, contract_type, template_file_path, default_html_content, is_active, created_by) VALUES
    (1, 'Mẫu HĐLĐ Không xác định thời hạn', 'INDEFINITE',    '/templates/indefinite.docx', '<h1>HỢP ĐỒNG LAO ĐỘNG KHÔNG XÁC ĐỊNH THỜI HẠN</h1>', 1, 9),
    (2, 'Mẫu HĐLĐ Thử việc 2 tháng',        'PROBATION',     '/templates/probation.docx',  '<h1>HỢP ĐỒNG THỬ VIỆC</h1>', 1, 9),
    (3, 'Mẫu HĐLĐ Xác định thời hạn 1 năm', 'FIXED_TERM_1Y', '/templates/fixed_1y.docx',   '<h1>HỢP ĐỒNG LAO ĐỘNG 12 THÁNG</h1>', 1, 9)
  `);

  const CONTRACTS = [
    // id, code, empId, type, start, end, signedSal, insSal, status, approval, exempt
    [1,  "HD-2020-001", 1,  "INDEFINITE",    "2020-01-01",     null,             65000000, 65000000, "ACTIVE",        "SIGNED", 0],
    [2,  "HD-2021-002", 2,  "INDEFINITE",    "2021-03-01",     null,             40000000, 40000000, "ACTIVE",        "SIGNED", 0],
    [3,  "HD-2021-003", 3,  "INDEFINITE",    "2021-02-01",     null,             60000000, 60000000, "ACTIVE",        "SIGNED", 0],
    [4,  "HD-2022-004", 4,  "INDEFINITE",    "2022-08-01",     null,             35000000, 35000000, "ACTIVE",        "SIGNED", 0],
    [5,  "HD-2025-005", 5,  "FIXED_TERM_1Y", "2025-12-15",     "2026-12-15",     24000000, 24000000, "EXPIRING_SOON", "SIGNED", 0],
    [6,  "HD-2024-006", 6,  "FIXED_TERM_3Y", "2024-09-01",     "2027-08-31",     26000000, 26000000, "ACTIVE",        "SIGNED", 0],
    [7,  "HD-2024-007", 7,  "FIXED_TERM_3Y", "2024-02-01",     "2027-01-31",     22000000, 22000000, "ACTIVE",        "SIGNED", 0],
    [8,  "HD-TV-008",   8,  "PROBATION",     prevMonthDay(1),  currMonthDay(31), 10000000, 10000000, "ACTIVE",        "SIGNED", 0],
    [9,  "HD-2021-009", 9,  "INDEFINITE",    "2021-06-01",     null,             36000000, 36000000, "ACTIVE",        "SIGNED", 0],
    [10, "HD-2022-010", 10, "INDEFINITE",    "2022-01-10",     null,             25000000, 25000000, "ACTIVE",        "SIGNED", 0],
    [11, "HD-2022-011", 11, "INDEFINITE",    "2022-05-01",     null,             21000000, 21000000, "ACTIVE",        "SIGNED", 0],
    [12, "HD-2024-012", 12, "FIXED_TERM_3Y", "2024-04-01",     "2027-03-31",     16000000, 16000000, "ACTIVE",        "SIGNED", 0],
    [13, "HD-2021-013", 13, "INDEFINITE",    "2021-10-01",     null,             42000000, 42000000, "ACTIVE",        "SIGNED", 0],
    [14, "HD-2025-014", 14, "FIXED_TERM_1Y", "2025-05-01",     "2027-04-30",     19000000, 19000000, "ACTIVE",        "SIGNED", 0],
    [15, "HD-2022-015", 15, "INDEFINITE",    "2022-04-01",     prevMonthDay(28), 19000000, 19000000, "TERMINATED",    "SIGNED", 0],
    [16, "HD-NH-016",   16, "FIXED_TERM",    prevMonthDay(1),  currMonthDay(31),  9000000,  9000000, "ACTIVE",        "SIGNED", 0],
  ];

  for (const c of CONTRACTS) {
    const emp = EMPLOYEES.find((x) => x[0] === c[2]);
    await db.query(
      `INSERT INTO contracts
         (id, contract_code, employee_id, contract_type, start_date, end_date, signed_salary, insurance_salary,
          status, approval_status, approver_id, approved_at, note, effective_date, signed_at,
          signed_by_company_user_id, signed_by_company_name, signed_by_employee_id, signed_by_employee_name, payroll_withholding_exempt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW(), 'Hợp đồng lao động hợp lệ đã ký số', ?, NOW(), 1, 'Nguyễn Thành Nam', ?, ?, ?)`,
      [c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7], c[8], c[9], c[4], c[2], emp[4], c[10]],
    );
  }

  await db.query(`
    INSERT INTO employment_contracts (id, contract_code, employee_id, creation_method, template_id, contract_type, start_date, end_date, base_salary, allowance, status, created_by, approver_id, is_visible_to_employee, version) VALUES
    (1, 'EC-2026-005', 5,  'FROM_TEMPLATE', 3, 'FIXED_TERM_1Y', '2025-12-15', '2026-12-15', 24000000, 930000, 'ACTIVE',           9, 1, 1, 1),
    (2, 'EC-2026-008', 8,  'FROM_TEMPLATE', 2, 'PROBATION',     '${prevMonthDay(1)}', '${currMonthDay(31)}', 10000000, 930000, 'PENDING_APPROVAL', 9, 1, 1, 1),
    (3, 'EC-2026-015', 15, 'FROM_TEMPLATE', 1, 'INDEFINITE',    '2022-04-01', '${prevMonthDay(28)}', 19000000, 1030000, 'TERMINATED',       9, 1, 1, 1)
  `);

  // Case tái ký cho NV0005 (hợp đồng sắp hết hạn)
  await db.query(`
    INSERT INTO contract_renewals
      (id, case_code, old_contract_id, employee_id, department_id_snapshot, manager_employee_id_snapshot,
       status, current_stage, assignment_status, current_assignee_user_id, is_open,
       detected_at, detected_by_user_id, old_contract_end_date, reminder_milestone_days,
       employee_intent, proposed_contract_type, proposed_signed_salary, proposed_insurance_salary, created_by_user_id)
    VALUES
      (1, 'RNW-2026-001', 5, 5, 2, 3, 'IN_PROGRESS', 'MANAGER_REVIEW', 'ASSIGNED', 3, 1,
       NOW(), 9, '2026-12-15', 30, 'WILL_RENEW', 'INDEFINITE', 27000000, 27000000, 9)
  `);

  await db.query(`
    INSERT INTO contract_renewal_assignments (id, renewal_case_id, stage_code, assignee_user_id, assignee_employee_id, assigned_by_user_id, assignment_status, is_current, assigned_at)
    VALUES (1, 1, 'MANAGER_REVIEW', 3, 3, 9, 'ASSIGNED', 1, NOW())
  `);

  await db.query(`
    INSERT INTO contract_renewal_assignment_histories (renewal_case_id, assignment_id, stage_code, from_assignee_user_id, to_assignee_user_id, changed_by_user_id, change_type, reason)
    VALUES (1, 1, 'MANAGER_REVIEW', NULL, 3, 9, 'ASSIGN', 'Phân công Trưởng phòng Kỹ thuật đánh giá tái ký NV0005')
  `);

  await db.query(`
    INSERT INTO contract_renewal_logs (renewal_case_id, stage_code, action_code, from_status, to_status, actor_type, actor_user_id, actor_employee_id, actor_role_id, comment)
    VALUES (1, 'DETECTED', 'CASE_CREATED', NULL, 'IN_PROGRESS', 'USER', 9, 9, 'HR_ADMIN', 'Phát hiện HĐ NV0005 sắp hết hạn trong 30 ngày')
  `);

  await db.query(`
    INSERT INTO contract_files (id, contract_id, version_no, file_name, stored_name, file_path, file_ext, mime_type, file_size, uploaded_by, renewal_case_id, is_current, uploaded_by_user_id)
    VALUES (1, 5, 1, 'HD-2025-005.pdf', 'hd_2025_005_v1.pdf', '/uploads/contracts/hd_2025_005_v1.pdf', 'pdf', 'application/pdf', 102400, 9, 1, 1, 9)
  `);

  await db.query(`
    INSERT INTO contract_submission_history (id, contract_id, employee_id, submitted_by, submitted_at, status, version_id, approval_round, note, approver_id, approved_at)
    VALUES (1, 5, 5, 9, NOW(), 'APPROVED', 1, 1, 'Trình ký HĐLĐ 1 năm cho Hoàng Văn Tùng', 1, NOW())
  `);

  await db.query(`
    INSERT INTO contract_approval_logs (contract_id, contract_source, actor_id, action, note)
    VALUES (5, 'CONTRACT', 1, 'DIRECTOR_APPROVE', 'Giám đốc phê duyệt hợp đồng NV0005')
  `);

  await db.query(`
    INSERT INTO contract_signatures (contract_id, contract_code, employee_id, submission_id, file_id, version_no, signer_id, signer_role, signer_name, signed_at, result, signature_method, official_file_path, official_file_name, mime_type, file_size)
    VALUES (5, 'HD-2025-005', 5, 1, 1, 1, 1, 'DIRECTOR', 'Nguyễn Thành Nam', NOW(), 'SIGNED', 'DIGITAL_SVG', '/uploads/contracts/hd_2025_005_signed.pdf', 'HD-2025-005-signed.pdf', 'application/pdf', 104857)
  `);

  // Thanh lý hợp đồng cho NV0015 (RESIGNED)
  await db.query(`
    INSERT INTO liquidation_requests
      (id, code, employee_id, department_id, employee_code_snapshot, full_name_snapshot, department_name_snapshot, position_name_snapshot,
       source_type, proposed_by_user_id, proposed_by_role, reason, effective_date, handover_note, settlement_note, status, submitted_at, completed_at, created_by)
    VALUES
      (1, 'TL-2026-001', 15, 4, 'NV0015', 'Lý Hoàng Nam', 'Phòng Kinh doanh', 'Chuyên viên Kinh doanh',
       'HR_INITIATED', 9, 'HR_ADMIN', 'Nhân viên xin nghỉ việc theo nguyện vọng cá nhân', '${prevMonthDay(28)}', 'Đã bàn giao laptop và danh sách khách hàng', 'Đã tất toán lương và phép tồn', 'COMPLETED', NOW(), NOW(), 9)
  `);

  await db.query(
    `INSERT INTO liquidation_signatures (liquidation_id, user_id, role_id, signer_name, signature_data, stage)
     VALUES (1, 1, 'DIRECTOR', 'Nguyễn Thành Nam', ?, 'DIRECTOR_SIGN')`,
    [FAKE_SIG_SVG],
  );

  // =========================================================================
  // NHÓM 4: ĐƠN TỪ NHÂN VIÊN & WORKFLOW ACTIONS
  // =========================================================================
  await db.query(`
    INSERT INTO employee_requests
      (id, employee_id, department_id, employee_code_snapshot, full_name_snapshot, department_name_snapshot,
       request_type, title, reason, start_date, end_date, status, submitted_at)
    VALUES
      (1, 6,  2, 'NV0006', 'Đặng Tuấn Kiệt', 'Phòng Kỹ thuật & Phần mềm', 'LEAVE', 'Đơn xin tạm nghỉ việc riêng', 'Giải quyết thủ tục hành chính gia đình', '${currMonthDay(5)}', '${currMonthDay(6)}', 'PENDING_MANAGER', NOW()),
      (2, 14, 4, 'NV0014', 'Bùi Phương Thảo','Phòng Kinh doanh',          'LEAVE', 'Đơn xin nghỉ phép năm',       'Nghỉ phép năm cùng gia đình',            '${prevMonthDay(18)}', '${prevMonthDay(19)}', 'APPROVED', NOW())
  `);

  await db.query(
    `INSERT INTO employee_request_files (request_id, file_name, file_format, mime_type, file_size, file_data, uploaded_by, uploaded_by_name)
     VALUES (1, 'giay-xac-nhan.txt', 'txt', 'text/plain', 32, ?, 6, 'Đặng Tuấn Kiệt')`,
    [Buffer.from("Tài liệu đính kèm minh chứng")],
  );

  await db.query(
    `INSERT INTO employee_request_signatures (request_id, user_id, role_id, signer_name, signature_data, stage)
     VALUES (2, 1, 'DIRECTOR', 'Nguyễn Thành Nam', ?, 'FINAL_APPROVAL')`,
    [FAKE_SIG_SVG],
  );

  await db.query(`
    INSERT INTO request_information_requests (request_id, requested_by, content, status, requested_at)
    VALUES (1, 3, 'Vui lòng bổ sung người nhận bàn giao task trong 2 ngày nghỉ.', 'OPEN', NOW())
  `);

  await db.query(`
    INSERT INTO workflow_actions (entity_type, entity_id, actor_id, action, from_status, to_status, comment)
    VALUES ('EMPLOYEE_REQUEST', 2, 1, 'APPROVE', 'PENDING_DIRECTOR', 'APPROVED', 'Đồng ý cho nghỉ phép năm')
  `);

  // =========================================================================
  // NHÓM 5: CA LÀM VIỆC, CHẤM CÔNG (2 THÁNG), GIẢI TRÌNH, NGHỈ PHÉP, OT
  // =========================================================================
  await db.query(`
    INSERT INTO work_shifts
      (id, code, name, start_time, end_time, break_start, break_end, grace_period, min_ot_minutes,
       standard_hours, workday_value, is_default, is_active, checkin_start, checkin_end, checkout_start, checkout_end,
       grace_period_minutes, is_overnight, has_break, require_break_punch, standard_work_hours, working_days, policy_id)
    VALUES
      (1, 'CA_HC',        'Ca Hành chính chuẩn', 080000, 173000, 120000, 133000, 5, 30, 8.00, 1.00, 1, 1, NULL, NULL, NULL, NULL, 5, 0, 1, 0, 8.00, '[1,2,3,4,5]', 1),
      (2, 'CA_LINH_HOAT', 'Ca Linh hoạt (Tech)', 090000, 183000, 123000, 140000, 5, 30, 8.00, 1.00, 0, 1, NULL, NULL, NULL, NULL, 5, 0, 1, 0, 8.00, '[1,2,3,4,5]', 1),
      (3, 'CA_DEM',       'Ca Đêm vận hành NOC', 220000, 060000, NULL,   NULL,   5, 30, 8.00, 1.00, 0, 1, NULL, NULL, NULL, NULL, 5, 1, 0, 0, 8.00, '[1,2,3,4,5]', 1)
  `);

  const workingEmps = EMPLOYEES.filter((e) => e[22] !== "RESIGNED");
  for (const e of workingEmps) {
    const shiftId = e[0] === 6 ? 2 : e[0] === 5 ? 3 : 1;
    await db.query(
      `INSERT INTO employee_shifts (employee_id, shift_id, effective_from) VALUES (?, ?, '2026-01-01')`,
      [e[0], shiftId],
    );
  }

  // Ủy quyền duyệt (Delegation): Trưởng phòng Kỹ thuật (3) ủy quyền cho Tech Lead (4)
  await db.query(`
    INSERT INTO approval_delegations (delegator_id, delegate_id, scope, start_at, end_at, reason, is_active, created_by)
    VALUES (3, 4, 'LATE_EXPLANATION', '${prevMonthDay(1)} 00:00:00', '${currMonthDay(28)} 23:59:59', 'Ủy quyền duyệt giải trình đi muộn khi Trưởng phòng đi công tác', 1, 3)
  `);

  const getWorkdaysInMonth = (year, month, maxDay = 31) => {
    const days = [];
    const total = Math.min(maxDay, new Date(year, month, 0).getDate());
    for (let d = 1; d <= total; d++) {
      const dt = new Date(year, month - 1, d);
      const dow = dt.getDay();
      if (dow !== 0 && dow !== 6) days.push(`${year}-${pad2(month)}-${pad2(d)}`);
    }
    return days;
  };

  const prevWorkdays = getWorkdaysInMonth(prevYear, prevMonthNum);
  const currWorkdays = getWorkdaysInMonth(currYear, currMonthNum, Math.max(0, now.getDate() - 1));
  const trackedAttIds = {};

  for (const e of workingEmps) {
    const empId = e[0];
    const shiftId = empId === 6 ? 2 : empId === 5 ? 3 : 1;
    const isNight = shiftId === 3;

    // Tháng trước (PREV_MONTH)
    for (let idx = 0; idx < prevWorkdays.length; idx++) {
      const wd = prevWorkdays[idx];
      let status = "COMPLETED";
      let lateMin = 0;
      let earlyMin = 0;
      let checkIn = isNight ? "22:00:00" : shiftId === 2 ? "08:58:00" : "07:57:00";
      let checkOut = isNight ? "06:00:00" : shiftId === 2 ? "18:32:00" : "17:33:00";
      let workday = 1.0;
      let paidLeave = 0;
      let penalty = 0;
      let approvedOt = 0;
      let otRate = 1.5;
      let nightHours = isNight ? 8.0 : 0;

      if (empId === 5 && idx === 2) {
        lateMin = 4; checkIn = "22:04:00";
      } else if (empId === 5 && idx === 5) {
        status = "LATE_OR_EARLY"; lateMin = 12; checkIn = "22:12:00"; penalty = 50000;
      } else if (empId === 6 && idx === 3) {
        status = "LATE_OR_EARLY"; lateMin = 35; checkIn = "09:35:00"; penalty = 200000;
      } else if (empId === 6 && idx === 8) {
        status = "LATE_OR_EARLY"; earlyMin = 20; checkOut = "18:10:00";
      } else if (empId === 14 && idx === 10) {
        status = "ON_LEAVE"; checkIn = null; checkOut = null; workday = 0; paidLeave = 1.0;
      } else if (empId === 16 && idx === 12) {
        status = "ABSENT"; checkIn = null; checkOut = null; workday = 0;
      } else if (empId === 4 && idx === 4) {
        approvedOt = 2.0; otRate = 1.5; checkOut = "19:30:00";
      }

      const [res] = await db.query(
        `INSERT INTO attendances
           (employee_id, shift_id, work_date, payroll_month_year, check_in, check_out, check_in_ip, check_out_ip,
            late_minutes, early_leave_minutes, actual_work_hours, base_workday, paid_leave_workday, total_workday,
            approved_ot_hours, ot_rate, status, net_work_minutes, work_day, final_workday, penalty_amount, night_hours)
         VALUES (?, ?, ?, ?, ?, ?, '127.0.0.1', '127.0.0.1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          empId, shiftId, wd, PREV_MONTH, checkIn, checkOut,
          lateMin, earlyMin, workday * 8, workday, paidLeave, workday + paidLeave,
          approvedOt, otRate, status, workday * 480, workday + paidLeave, workday + paidLeave, penalty, nightHours,
        ],
      );
      trackedAttIds[`${empId}_${wd}`] = res.insertId;

      if (idx < 2 && checkIn) {
        await db.query(
          `INSERT INTO attendance_logs (employee_id, scan_time, scan_type, ip_address, device_info, is_valid, device_id, client_ip)
           VALUES (?, ?, 'CHECK_IN', '127.0.0.1', 'Kiosk Lễ Tân Tầng 1', 1, 1, '127.0.0.1'),
                  (?, ?, 'CHECK_OUT', '127.0.0.1', 'Kiosk Lễ Tân Tầng 1', 1, 1, '127.0.0.1')`,
          [empId, `${wd} ${checkIn}`, empId, `${wd} ${checkOut || "17:30:00"}`],
        );
      }
    }

    // Tháng hiện tại (CURR_MONTH)
    for (let idx = 0; idx < currWorkdays.length; idx++) {
      const wd = currWorkdays[idx];
      if (wd >= currentDay) continue;
      let status = idx === currWorkdays.length - 1 && empId === 5 ? "IN_PROGRESS" : "COMPLETED";
      let lateMin = 0;
      let checkIn = isNight ? "22:00:00" : shiftId === 2 ? "08:59:00" : "07:58:00";
      let checkOut = status === "IN_PROGRESS" ? null : isNight ? "06:00:00" : "17:31:00";
      let penalty = 0;

      if (empId === 5 && idx === 0) {
        status = "LATE_OR_EARLY"; lateMin = 18; checkIn = "22:18:00"; penalty = 100000;
      } else if (empId === 6 && idx === 0) {
        status = "MISSING_OUT"; checkOut = null;
      } else if (empId === 8 && idx === 0) {
        status = "LATE_OR_EARLY"; lateMin = 25; checkIn = "08:25:00"; penalty = 100000;
      } else if (empId === 14 && idx === 0) {
        status = "LATE_OR_EARLY"; lateMin = 40; checkIn = "08:40:00"; penalty = 200000;
      }

      const [res] = await db.query(
        `INSERT INTO attendances
           (employee_id, shift_id, work_date, payroll_month_year, check_in, check_out, check_in_ip, check_out_ip,
            late_minutes, early_leave_minutes, actual_work_hours, base_workday, paid_leave_workday, total_workday,
            status, net_work_minutes, work_day, final_workday, penalty_amount, night_hours)
         VALUES (?, ?, ?, ?, ?, ?, '127.0.0.1', '127.0.0.1', ?, 0, 8.00, 1.00, 0.00, 1.00, ?, 480, 1.00, 1.00, ?, ?)`,
        [empId, shiftId, wd, CURR_MONTH, checkIn, checkOut, lateMin, status, penalty, isNight ? 8.0 : 0],
      );
      trackedAttIds[`${empId}_${wd}`] = res.insertId;
    }
  }

  // Ân hạn đi muộn
  const graceAttId = trackedAttIds[`5_${prevWorkdays[2]}`];
  if (graceAttId) {
    await db.query(
      `INSERT INTO attendance_grace_usages (employee_id, attendance_id, work_date, late_minutes, grace_applied_minutes, cycle_month, shift_id, checkin_time)
       VALUES (5, ?, ?, 4, 4, ?, 3, ?)`,
      [graceAttId, prevWorkdays[2], PREV_MONTH, `${prevWorkdays[2]} 22:04:00`],
    );
  }

  // Giải trình đi muộn (5 kịch bản)
  const sampleCurrDay = currWorkdays[0] || prevWorkdays[prevWorkdays.length - 1];
  const sampleCurrMonth = sampleCurrDay.slice(0, 7);
  const attEmp5Curr = trackedAttIds[`5_${sampleCurrDay}`];
  const attEmp8Curr = trackedAttIds[`8_${sampleCurrDay}`];
  const attEmp14Curr = trackedAttIds[`14_${sampleCurrDay}`];
  const attEmp5Prev = trackedAttIds[`5_${prevWorkdays[5]}`];
  const attEmp6Prev = trackedAttIds[`6_${prevWorkdays[3]}`];

  const dlFuture = fmtDateTime(new Date(Date.now() + 20 * 3600 * 1000));
  const dlSoon = fmtDateTime(new Date(Date.now() - 26 * 3600 * 1000));

  await db.query(
    `INSERT INTO attendance_late_explanations
       (id, employee_id, attendance_id, work_date, approver_id, delegated_approver_id, scheduled_start_time, actual_arrival_time,
        late_minutes, reason_category, reason_detail, evidence_url, submission_status, submit_deadline_at, submitted_at,
        approval_status, approved_by, approved_at, approver_note, hr_status, escalation_level, reminded_24h_at, shift_id, cycle_month)
     VALUES
       (1, 5,  ?, ?, 3, 4, '22:00:00', '22:18:00', 18, 'LEGITIMATE',       'Hỗ trợ xử lý sự cố hạ tầng đột xuất từ xa trước khi lên văn phòng', 'https://jira.company.vn/INC-901', 'SUBMITTED', ?, NOW(), 'PENDING',  NULL, NULL, NULL, 'PENDING_HR', 'LEVEL_1_REMINDER', NULL, 3, ?),
       (2, 8,  ?, ?, 3, 4, '08:00:00', '08:25:00', 25, 'PERSONAL_ROUTINE', 'Tắc đường khu vực Ngã Tư Sở do mưa lớn', NULL, 'SUBMITTED', ?, ?, 'PENDING',  NULL, NULL, NULL, 'PENDING_HR', 'LEVEL_2_ESCALATED', NOW(), 1, ?),
       (3, 14, ?, ?, 13, NULL, '08:00:00', '08:40:00', 40, NULL, NULL, NULL, 'PENDING_SUBMIT', ?, NULL, 'PENDING', NULL, NULL, NULL, 'PENDING_HR', 'NONE', NULL, 1, ?),
       (4, 5,  ?, ?, 3, NULL, '22:00:00', '22:12:00', 12, 'LEGITIMATE',    'Gặp đối tác bàn giao chứng từ hạ tầng', 'https://drive.company.vn/ev-04', 'SUBMITTED', ?, NOW(), 'APPROVED', 3, NOW(), 'Xác nhận đúng công tác, gỡ phạt đi muộn', 'RECORDED', 'NONE', NULL, 3, ?),
       (5, 6,  ?, ?, 3, NULL, '09:00:00', '09:35:00', 35, 'PERSONAL_ROUTINE', 'Ngủ quên không báo trước', NULL, 'SUBMITTED', ?, NOW(), 'REJECTED', 3, NOW(), 'Lý do cá nhân không hợp lệ, giữ nguyên phạt', 'RECORDED', 'LEVEL_3_DISCIPLINARY', NULL, 2, ?)`,
    [
      attEmp5Curr, sampleCurrDay, dlFuture, sampleCurrMonth,
      attEmp8Curr, sampleCurrDay, dlFuture, dlSoon, sampleCurrMonth,
      attEmp14Curr, sampleCurrDay, dlFuture, sampleCurrMonth,
      attEmp5Prev, prevWorkdays[5], `${prevWorkdays[5]} 23:59:00`, PREV_MONTH,
      attEmp6Prev, prevWorkdays[3], `${prevWorkdays[3]} 23:59:00`, PREV_MONTH,
    ],
  );

  await db.query(
    `INSERT INTO attendance_late_escalation_logs (explanation_id, employee_id, notified_to_id, trigger_type, escalation_level, note, attendance_id, monthly_late_count, consecutive_late_days) VALUES
     (1, 5, 3, 'MONTHLY_COUNT',    'LEVEL_1_REMINDER',     'Nhắc nhở đi muộn lần 1 trong kỳ', ?, 1, 1),
     (2, 8, 3, 'SLA_24H_REMINDER', 'LEVEL_2_ESCALATED',    'Cảnh báo đơn chờ duyệt quá 24h',  ?, 3, 2),
     (5, 6, 9, 'MONTHLY_COUNT',    'LEVEL_3_DISCIPLINARY', 'Chuyển HR xem xét kỷ luật đi muộn', ?, 5, 3)`,
    [attEmp5Curr, attEmp8Curr, attEmp6Prev],
  );

  // Quỹ phép năm & Đơn nghỉ phép & Đơn OT
  for (const e of workingEmps) {
    const used = e[0] === 14 ? 3.0 : e[0] === 5 ? 2.0 : 1.0;
    const pending = e[0] === 6 ? 1.0 : 0.0;
    await db.query(
      `INSERT INTO leave_balances (year, employee_id, annual_quota, carried_over, seniority_bonus, used_days, pending_days, remaining_days)
       VALUES (?, ?, 12.0, 2.0, 1.0, ?, ?, ?)`,
      [currYear, e[0], used, pending, 15.0 - used - pending],
    );
  }

  await db.query(`
    INSERT INTO leave_requests (employee_id, work_date, leave_type, reason_category, paid_workday, reason, status, approved_by, approved_at) VALUES
    (6,  '${currMonthDay(4)}',  'FULL_DAY', 'ANNUAL_LEAVE', 1.00, 'Nghỉ phép năm giải quyết việc gia đình', 'PENDING',  NULL, NULL),
    (14, '${prevWorkdays[10]}', 'FULL_DAY', 'ANNUAL_LEAVE', 1.00, 'Nghỉ phép năm có lương',                 'APPROVED', 13,   NOW()),
    (8,  '${currMonthDay(5)}',  'MORNING',  'SICK_LEAVE',   0.50, 'Đi khám sức khỏe định kỳ buổi sáng',     'APPROVED', 3,    NOW()),
    (16, '${prevWorkdays[12]}', 'FULL_DAY', 'UNPAID_LEAVE', 0.00, 'Xin nghỉ không lương đột xuất',          'REJECTED', 13,   NOW())
  `);

  await db.query(`
    INSERT INTO overtime_requests (employee_id, work_date, start_time, end_time, requested_hours, actual_ot_hours, ot_type, ot_rate, reason, status, approved_by, approved_at, reject_reason) VALUES
    (4,  '${prevWorkdays[4]}', '17:30:00', '19:30:00', 2.00, 2.00, 'WEEKDAY', 1.50, 'Triển khai release hệ thống chấm công', 'APPROVED', 3,    NOW(), NULL),
    (5,  '${currMonthDay(2)}', '18:00:00', '21:00:00', 3.00, NULL, 'WEEKDAY', 1.50, 'Fix lỗi tích hợp thanh toán cuối quý',  'PENDING',  NULL, NULL,  NULL),
    (6,  '${prevMonthDay(15)}','09:00:00', '13:00:00', 4.00, 4.00, 'WEEKEND', 2.00, 'Nâng cấp DB bảo trì cuối tuần',         'APPROVED', 3,    NOW(), NULL),
    (14, '${currMonthDay(3)}', '18:00:00', '20:00:00', 2.00, NULL, 'HOLIDAY', 3.00, 'Chạy sự kiện bán hàng ngoài giờ',       'REJECTED', 13,   NOW(), 'Chưa có kế hoạch phê duyệt trước')
  `);

  // =========================================================================
  // NHÓM 6: KHEN THƯỞNG / KỶ LUẬT, CHỐT CÔNG THÁNG & BẢNG LƯƠNG THẬT
  // =========================================================================
  await db.query(`
    INSERT INTO rewards_disciplines (decision_code, employee_id, record_type, title, reason, amount, applied_month, decision_date, status) VALUES
    ('KT-2026-001', 4,  'REWARD',     'Khen thưởng sáng kiến tối ưu hiệu năng',   'Giảm 40% thời gian phản hồi API',         3000000, '${PREV_MONTH}', '${prevMonthDay(25)}', 'APPROVED'),
    ('KT-2026-002', 13, 'REWARD',     'Thưởng vượt chỉ tiêu khách hàng mới',      'Ký mới 3 hợp đồng doanh nghiệp lớn',      5000000, '${PREV_MONTH}', '${prevMonthDay(26)}', 'APPROVED'),
    ('KL-2026-001', 6,  'DISCIPLINE', 'Kỷ luật cảnh cáo nặng vi phạm quy trình',  'Triển khai code production không review', 1500000, '${CURR_MONTH}', '${TODAY_STR}',        'APPROVED'),
    ('KL-2026-002', 16, 'DISCIPLINE', 'Nhắc nhở đi muộn và nghỉ không phép',      'Nghỉ không phép 1 ngày không báo trước',   300000, '${PREV_MONTH}', '${prevMonthDay(20)}', 'APPROVED')
  `);

  const lawConfig = resolveDefaultLawConfig(`${CURR_MONTH}-01`);

  for (const month of [PREV_MONTH, CURR_MONTH]) {
    const isPrev = month === PREV_MONTH;
    for (const e of workingEmps) {
      const empId = e[0];
      const baseSal = Number(e[12]);
      const insSal = Number(e[13]);
      const mealAllow = Number(e[14]);
      const fuelAllow = Number(e[15]);
      const depCount = Number(e[17]);
      const contractRow = CONTRACTS.find((c) => c[2] === empId);
      const isOfficial = contractRow[3] !== "PROBATION" && !(contractRow[3] === "FIXED_TERM" && empId === 16);

      const standardDays = 22;
      const actualWorkDays = isPrev ? (empId === 16 ? 21 : empId === 14 ? 21 : 22) : 22;
      const paidLeaveDays = isPrev && empId === 14 ? 1 : 0;
      const unpaidLeaveDays = isPrev && empId === 16 ? 1 : 0;
      const totalPayableDays = actualWorkDays + paidLeaveDays;
      const ot150 = empId === 4 ? 10 : 0;
      const ot200 = empId === 6 ? 4 : 0;
      const nightHours = empId === 5 ? 16 : 0;
      const latePenalty = empId === 6 ? 200000 : empId === 8 ? 100000 : 0;

      const calc = buildPayrollCalculation(
        {
          law_config: lawConfig,
          payroll_month: month,
          insurance_region: "I",
          standard_days: standardDays,
          total_payable_days: totalPayableDays,
          contract_type: isOfficial ? "OFFICIAL" : contractRow[3],
          contract: {
            contract_type: contractRow[3],
            start_date: contractRow[4],
            end_date: contractRow[5],
          },
          base_salary: baseSal,
          insurance_salary: insSal,
          meal_cash_allowance: mealAllow,
          fuel_allowance: fuelAllow,
          dependents_count: depCount,
          ot_hours_150: ot150,
          ot_hours_200: ot200,
          night_hours: nightHours,
          late_penalty: latePenalty,
        },
        { actualWorkdays: actualWorkDays },
      );

      const tsStatus = isPrev ? "LOCKED" : "OPEN";
      const confirmStatus = isPrev
        ? "CONFIRMED"
        : empId === 5 || empId === 7
          ? "CONFIRMED"
          : empId === 6
            ? "DISPUTED"
            : "PENDING";
      const disputeNote =
        !isPrev && empId === 6
          ? "Báo sai công ngày đầu tháng do quên chấm công ra (MISSING_OUT)"
          : null;

      const [tsRes] = await db.query(
        `INSERT INTO monthly_timesheets
           (month_year, employee_id, standard_days, actual_work_days, paid_leave_days, unpaid_leave_days, total_payable_days,
            late_count, total_late_minutes, ot_hours_150, ot_hours_200, ot_hours_300, status, locked_by, locked_at,
            total_late_penalty, confirm_status, confirmed_at, dispute_note, estimated_net_salary, salary_breakdown_json, night_hours)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          month, empId, standardDays, actualWorkDays, paidLeaveDays, unpaidLeaveDays, totalPayableDays,
          latePenalty > 0 ? 1 : 0, latePenalty > 0 ? 35 : 0, ot150, ot200,
          tsStatus, isPrev ? 10 : null, isPrev ? new Date() : null,
          latePenalty, confirmStatus, confirmStatus === "CONFIRMED" ? new Date() : null, disputeNote,
          calc.result.estimated_net_salary, JSON.stringify(calc.breakdown), nightHours,
        ],
      );
      const tsId = tsRes.insertId;

      const [snapRes] = await db.query(
        `INSERT INTO payroll_calculation_snapshots
           (employee_id, month_year, timesheet_id, input_json, law_config_json, breakdown_json, output_json, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 10)`,
        [
          empId, month, tsId,
          JSON.stringify({ base_salary: baseSal, insurance_salary: insSal, dependents_count: depCount }),
          JSON.stringify(lawConfig),
          JSON.stringify(calc.breakdown),
          JSON.stringify(calc.output),
        ],
      );

      const payStatus = isPrev ? "PAID" : empId <= 6 ? "PUBLISHED" : "DRAFT_IMPORTED";
      await db.query(
        `INSERT INTO payroll_records
           (employee_id, timesheet_id, month_year, workday_salary, ot_pay_total, gross_salary,
            social_insurance, health_insurance, unemployment_insurance, personal_income_tax, late_penalty, net_salary,
            source, raw_payload_json, snapshot_id, law_effective_from, status, published_at,
            ot_non_tax, taxable_income, assessable_income)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VN_ENGINE', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          empId, tsId, month,
          calc.result.workday_salary, calc.result.ot_pay_total, calc.result.gross_salary,
          calc.result.social_insurance, calc.result.health_insurance, calc.result.unemployment_insurance,
          calc.result.personal_income_tax, calc.result.late_penalty, calc.result.estimated_net_salary,
          JSON.stringify(calc.result), snapRes.insertId, lawConfig.effectiveFrom, payStatus,
          payStatus !== "DRAFT_IMPORTED" ? new Date() : null,
          calc.result.ot_non_tax, calc.result.taxable_income, calc.result.assessable_income,
        ],
      );
    }
  }

  await db.query(
    `INSERT INTO batch_action_locks (month_year, action_type, request_id, locked_by, locked_at, expires_at)
     VALUES (?, 'PAYROLL_CALC', ?, 10, DATE_SUB(NOW(), INTERVAL 2 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR))`,
    [PREV_MONTH, crypto.randomUUID()],
  );

  // =========================================================================
  // NHÓM 7: DỰ ÁN/TASK, ĐÁNH GIÁ ANTI-GAMING (2 KỲ) & THÔNG BÁO
  // =========================================================================
  await db.query(`
    INSERT INTO projects (id, project_code, name, department_id, owner_id, start_date, end_date, status, description) VALUES
    (1, 'PRJ-HRM-2026', 'Hệ thống Quản trị Nhân sự & Anti-Gaming Evaluation', 2, 3,  '2026-07-01', '2026-12-31', 'ACTIVE',    'Dự án trọng điểm chuyển đổi số nội bộ'),
    (2, 'PRJ-SALES-Q4', 'Chiến dịch Mở rộng Khách hàng Doanh nghiệp Q4',      4, 13, '2026-10-01', '2026-12-31', 'ACTIVE',    'Tăng trưởng doanh thu B2B'),
    (3, 'PRJ-ISO-2026', 'Chuẩn hóa Quy trình ISO Nhân sự',                    3, 9,  '2026-04-01', '2026-09-30', 'COMPLETED', 'Đã nghiệm thu hoàn tất Quý 3')
  `);

  await db.query(`
    INSERT INTO project_tasks
      (project_id, task_code, title, assignee_id, difficulty_points, original_due_date, current_due_date, rework_count, status, verified_by, verified_at)
    VALUES
      (1, 'HRM-201', 'Xây dựng Engine tính lương 7 bậc chuẩn luật VN',  4,  8, '${prevMonthDay(15)}', '${prevMonthDay(15)}', 0, 'VERIFIED_DONE', 3, '${prevMonthDay(14)} 16:00:00'),
      (1, 'HRM-202', 'Xây dựng Anti-Gaming Evaluation Engine',          4,  8, '${prevMonthDay(25)}', '${prevMonthDay(25)}', 0, 'VERIFIED_DONE', 3, '${prevMonthDay(24)} 17:00:00'),
      (1, 'HRM-203', 'Tối ưu RBAC Data Scope & Audit Log',              5,  5, '${prevMonthDay(20)}', '${prevMonthDay(20)}', 0, 'VERIFIED_DONE', 3, '${prevMonthDay(19)} 15:00:00'),
      (1, 'HRM-204', 'Refactor luồng đồng bộ Google Sheets',            6,  3, '${prevMonthDay(18)}', '${prevMonthDay(26)}', 2, 'VERIFIED_DONE', 3, '${prevMonthDay(25)} 18:00:00'),
      (1, 'HRM-205', 'Viết test tự động module giải trình đi muộn',     8,  2, '${currMonthDay(15)}', '${currMonthDay(15)}', 0, 'IN_REVIEW',     NULL, NULL),
      (1, 'HRM-206', 'Tối ưu UI Mobile cho phiếu lương cá nhân',        7,  3, '${currMonthDay(20)}', '${currMonthDay(20)}', 0, 'IN_PROGRESS',   NULL, NULL),
      (2, 'SAL-301', 'Chốt hợp đồng chuỗi bán lẻ miền Bắc',             14, 5, '${currMonthDay(18)}', '${currMonthDay(18)}', 0, 'TODO',          NULL, NULL),
      (2, 'SAL-302', 'Tích hợp đối tác thanh toán doanh nghiệp',        14, 5, '${currMonthDay(22)}', '${currMonthDay(22)}', 1, 'BLOCKED',       NULL, NULL)
  `);

  await db.query(`
    INSERT INTO evaluation_templates (id, template_code, name, department_id, hard_gate_min_discipline, evidence_score_threshold, is_locked, is_active, created_by) VALUES
    (1, 'TPL_TECH_2026', 'Khung đánh giá Khối Kỹ thuật 2026',  2, 75.00, 85.00, 1, 1, 9),
    (2, 'TPL_HR_2026',   'Khung đánh giá Khối HC–NS 2026',     3, 75.00, 85.00, 1, 1, 9),
    (3, 'TPL_SALE_2026', 'Khung đánh giá Khối Kinh doanh 2026',4, 75.00, 85.00, 0, 1, 9)
  `);

  await db.query(`
    INSERT INTO evaluation_template_weights (template_id, pillar_type, weight_percent) VALUES
    (1,'BAU',20),(1,'PROJECT_OKR',40),(1,'BUSINESS_OUTPUT',10),(1,'DISCIPLINE',15),(1,'COMPETENCY',15),
    (2,'BAU',40),(2,'PROJECT_OKR',20),(2,'BUSINESS_OUTPUT',5), (2,'DISCIPLINE',20),(2,'COMPETENCY',15),
    (3,'BAU',15),(3,'PROJECT_OKR',15),(3,'BUSINESS_OUTPUT',45),(3,'DISCIPLINE',10),(3,'COMPETENCY',15)
  `);

  await db.query(`
    INSERT INTO evaluation_cycles (id, cycle_code, name, cycle_type, start_date, end_date, status, created_by, finalized_by, finalized_at) VALUES
    (1, 'EVAL-2026-Q3', 'Kỳ đánh giá Quý 3/2026 (Đã chốt sổ)', 'QUARTERLY', '2026-07-01', '2026-09-30', 'FINALIZED',   9, 1, '2026-10-05 17:00:00'),
    (2, 'EVAL-2026-Q4', 'Kỳ đánh giá Quý 4/2026 (Đang mở)',    'QUARTERLY', '${prevMonthDay(1)}', '${currMonthDay(31)}', 'CALIBRATION', 9, NULL, NULL)
  `);

  await db.query(`
    INSERT INTO evaluation_department_kpis (cycle_id, department_id, kpi_target_percent, kpi_achieved_percent, note, updated_by) VALUES
    (1, 2, 100, 92, 'Hoàn thành xuất sắc Q3', 9),
    (1, 3, 100, 90, 'Hoàn thành tốt Q3', 9),
    (1, 4, 100, 85, 'Đạt kế hoạch Q3', 9),
    (2, 2, 100, 92, 'Hoàn thành dự án trọng điểm Q4', 9),
    (2, 3, 100, 90, 'Vận hành chuẩn xác Q4', 9),
    (2, 4, 100, 75, 'Chỉ đạt 75% doanh thu Q4 (mốc soi cờ lạm phát)', 9)
  `);

  const adminActor = { user_id: 2, employee_id: 2, role_id: "SUPER_ADMIN", data_scope: "ALL" };
  for (const empId of [4, 5, 14]) {
    const deptId = empId === 14 ? 4 : 2;
    const tplId = empId === 14 ? 3 : 1;
    const [rIns] = await db.query(
      `INSERT INTO evaluation_records (cycle_id, employee_id, department_id, template_id, reviewer_id, status, bau_score, project_okr_score, business_output_score, discipline_score, competency_score, raw_total_score, calibrated_score, final_grade)
       VALUES (1, ?, ?, ?, ?, 'IN_CALIBRATION', 90, 92, 88, 100, 90, 91.50, 91.50, 'S')`,
      [empId, deptId, tplId, empId === 14 ? 13 : 3],
    );
    await db.query(
      `INSERT INTO evaluation_items (record_id, pillar_type, title, difficulty_weight, self_score, manager_score, evidence_urls, is_system_pulled)
       VALUES (?, 'PROJECT_OKR', 'Hoàn thành mục tiêu Q3', 1.00, 90, 92, '["https://jira.company.vn/Q3-OKR"]', 0)`,
      [rIns.insertId],
    );
    await finalizeRecord(adminActor, rIns.insertId);
  }

  const q4RecordMap = {};
  for (const e of workingEmps) {
    const empId = e[0];
    const deptId = e[2];
    const tplId = deptId === 2 ? 1 : deptId === 3 ? 2 : 3;
    const reviewerId = e[23] || 1;
    const initStatus = empId === 5 ? "SELF_SUBMITTED" : empId === 8 ? "GOAL_LOCKED" : "MANAGER_DRAFT";

    const [rIns] = await db.query(
      `INSERT INTO evaluation_records (cycle_id, employee_id, department_id, position_id, template_id, reviewer_id, status)
       VALUES (2, ?, ?, ?, ?, ?, ?)`,
      [empId, deptId, e[3], tplId, reviewerId, initStatus],
    );
    const recId = rIns.insertId;
    q4RecordMap[empId] = recId;

    const mgrScore =
      empId === 5 || empId === 8
        ? null
        : empId === 4
          ? 93
          : empId === 6
            ? 94
            : empId === 14
              ? 93
              : 84;
    const selfScore = empId === 8 ? null : empId === 4 ? 92 : empId === 5 ? 89 : 85;
    const ev = JSON.stringify([`https://jira.company.vn/browse/EVIDENCE-${empId}`]);

    await db.query(
      `INSERT INTO evaluation_items (record_id, pillar_type, title, difficulty_weight, self_score, manager_score, evidence_urls, is_system_pulled) VALUES
       (?, 'BAU',             'Hoàn thành vận hành định kỳ đúng SLA',      1.00, ?, ?, ?, 0),
       (?, 'PROJECT_OKR',     'Hoàn thành dự án & OKR trọng điểm Q4',      1.10, ?, ?, ?, 0),
       (?, 'BUSINESS_OUTPUT', 'Đóng góp chỉ tiêu đầu ra đơn vị',           1.00, ?, ?, ?, 0),
       (?, 'COMPETENCY',      'Năng lực cốt lõi (BARS) & Sáng kiến',       1.00, ?, ?, ?, 0)`,
      [
        recId, selfScore, mgrScore, ev,
        recId, selfScore, mgrScore, ev,
        recId, selfScore, mgrScore, ev,
        recId, selfScore, mgrScore, ev,
      ],
    );
    await syncRecordSystemData(recId);
  }

  await recalculateDepartmentAnomalies(2, 4);

  await calibrateRecord(adminActor, q4RecordMap[14], {
    calibrated_score: 86,
    reason:
      "Hội đồng hiệu chuẩn điều chỉnh điểm NV0014 từ 93 xuống 86 do KPI doanh số toàn Phòng Kinh doanh chỉ đạt 75% kế hoạch Quý 4.",
  });

  await db.query(
    `INSERT INTO evaluation_goal_unlock_logs (record_id, requested_by, reason, status)
     VALUES (?, 8, 'Xin bổ sung mục tiêu tự động hóa bộ test hồi quy mới được giao giữa kỳ.', 'PENDING')`,
    [q4RecordMap[8]],
  );

  // 360° Feedback: 4 lượt ẩn danh cho NV0004 (Tech Lead) + 2 lượt cho NV0005
  await db.query(`
    INSERT INTO evaluation_360_feedback (cycle_id, target_employee_id, giver_employee_id, feedback_type, reference_task_code, score, comment, is_verified) VALUES
    (2, 4, 3, 'LEADERSHIP_READINESS', 'HRM-201', 92, 'Dẫn dắt kỹ thuật xuất sắc, hỗ trợ team giải quyết bottleneck kịp thời', 1),
    (2, 4, 5, 'PEER_RECOGNITION',     'HRM-202', 95, 'Review kiến trúc chi tiết và mentoring rất tận tâm', 1),
    (2, 4, 6, 'LEADERSHIP_READINESS', 'HRM-202', 88, 'Phân chia task rõ ràng và công bằng', 1),
    (2, 4, 9, 'LEADERSHIP_READINESS', 'HRM-201', 90, 'Phối hợp chặt chẽ với HR trong đợt chuyển đổi số', 1),
    (2, 5, 4, 'PEER_RECOGNITION',     'HRM-203', 88, 'Chủ động hoàn thành module RBAC đúng hạn', 1),
    (2, 5, 7, 'SLA_ISSUE',            'HRM-203', 78, 'Cần cập nhật tài liệu API sớm hơn trước khi bàn giao', 1)
  `);

  await db.query(`
    INSERT INTO promotion_nominations (employee_id, cycle_id, current_position_id, target_position, consecutive_high_periods, board_review_score, acting_start_date, acting_end_date, status, decision_note, nominated_by) VALUES
    (4, 2, 4, 'Engineering Manager',      2, 91.50, '${currMonthDay(1)}', '2027-02-28', 'ACTING_TRIAL', 'Đủ 2 kỳ S/A liên tiếp, 360° lãnh đạo 91.25đ (4 lượt)', 3),
    (5, 2, 5, 'Senior Software Engineer', 2, NULL,  NULL,                 NULL,         'ELIGIBLE',     'Đạt chuẩn chuyên môn, chờ Hội đồng xét duyệt', 3)
  `);

  for (const e of workingEmps) {
    await db.query(
      `INSERT INTO notifications
         (recipient_user_id, recipient_employee_id, type, audience_scope, title, message, body, target_type, target_id, event_key, is_read, priority, priority_rank, display_mode, action_url, action_label)
       VALUES
         (?, ?, 'PAYROLL_PAID',    'INDIVIDUAL', 'Đã chi trả lương tháng ${PREV_MONTH}', 'Phiếu lương tháng ${PREV_MONTH} đã được chi trả.', 'Vui lòng kiểm tra chi tiết phiếu lương và thuế TNCN trong mục Lương của tôi.', 'PAYROLL',    ?, 'PAYROLL_PAID_${PREV_MONTH}_${e[0]}', 1, 'MEDIUM', 2, 'INBOX_ONLY', '#/phieu-luong', 'Xem phiếu lương'),
         (?, ?, 'EVALUATION_OPEN', 'INDIVIDUAL', 'Kỳ đánh giá Quý 4/2026 đang mở',      'Hãy hoàn tất tự đánh giá và đính kèm bằng chứng.', 'Lưu ý: Mục chấm từ 85 điểm trở lên bắt buộc gắn link bằng chứng.',             'EVALUATION', ?, 'EVAL_Q4_${e[0]}',                   0, 'HIGH',   1, 'TOAST',      '#/danh-gia',    'Mở phiếu đánh giá')`,
      [e[0], e[0], e[0], e[0], e[0], q4RecordMap[e[0]] || 1],
    );
  }

  // =========================================================================
  // KIỂM CHỨNG SQL TRỰC TIẾP TRÊN DATABASE
  // =========================================================================
  console.log("\n=== 1. KIỂM TRA NULL TRÊN TOÀN BỘ 40 CỘT BẢNG EMPLOYEES ===");
  const [empCols] = await db.query("DESCRIBE employees");
  const nullExprs = empCols.map((c) => `SUM(CASE WHEN \`${c.Field}\` IS NULL THEN 1 ELSE 0 END) AS \`${c.Field}\``);
  const [[nullCounts]] = await db.query(`SELECT ${nullExprs.join(", ")} FROM employees`);
  const ALLOWED_NULL_COLS = new Set([
    "resign_date",
    "face_descriptor",
    "face_enrolled_at",
    "face_reset_by",
    "face_reset_at",
    "face_reset_reason",
  ]);
  const unexpectedNulls = [];
  for (const c of empCols) {
    const n = Number(nullCounts[c.Field] || 0);
    if (n > 0 && !ALLOWED_NULL_COLS.has(c.Field)) unexpectedNulls.push(`${c.Field}=${n}`);
    console.log(`  ${c.Field.padEnd(26)} | NULL: ${n}/16`);
  }

  console.log("\n=== 2. TỔNG HỢP NHÂN SỰ THEO PHÒNG BAN ===");
  const [deptCounts] = await db.query(`
    SELECT d.department_code, d.name, COUNT(e.id) AS total_employees
    FROM departments d
    LEFT JOIN employees e ON e.department_id = d.id
    GROUP BY d.id, d.department_code, d.name
    ORDER BY d.id
  `);
  let totalEmp = 0;
  for (const r of deptCounts) {
    totalEmp += Number(r.total_employees);
    console.log(`  ${r.department_code.padEnd(8)} | ${r.name.padEnd(30)} | ${r.total_employees}`);
  }
  console.log(`  TỔNG CỘNG: ${totalEmp} nhân sự`);

  console.log("\n=== 3. XÁC NHẬN FACE-ID ===");
  const [[faceCheck]] = await db.query(`
    SELECT COUNT(*) AS activated_count
    FROM employees
    WHERE face_descriptor IS NOT NULL OR face_status <> 'UNREGISTERED' OR face_enrolled_at IS NOT NULL
  `);
  console.log(`  Số nhân viên đã kích hoạt FaceID: ${faceCheck.activated_count} (Bắt buộc = 0)`);

  console.log("\n=== 4. SỐ DÒNG HIỆN CÓ CỦA 100% BẢNG (66 BẢNG) ===");
  const emptyTables = [];
  for (const tbl of allTables) {
    const [[row]] = await db.query(`SELECT COUNT(*) AS c FROM \`${tbl}\``);
    const cnt = Number(row.c);
    if (cnt === 0) emptyTables.push(tbl);
    console.log(`  ${tbl.padEnd(42)} | ${cnt}`);
  }

  console.log("\n=== 5. XÁC NHẬN LOGIN THẬT (bcryptjs) 7/7 ROLE ===");
  const [sampleUsers] = await db.query(`
    SELECT u.role_id, r.data_scope, e.email, u.password_hash
    FROM users u
    JOIN employees e ON e.id = u.employee_id
    JOIN roles r ON r.id = u.role_id
    ORDER BY u.id
  `);
  const seen = new Set();
  for (const u of sampleUsers) {
    if (seen.has(u.role_id)) continue;
    seen.add(u.role_id);
    const ok = await bcrypt.compare(TEST_PASSWORD, u.password_hash);
    console.log(`  ${u.role_id.padEnd(14)} | scope=${u.data_scope.padEnd(10)} | ${u.email.padEnd(25)} | verify=${ok}`);
    if (!ok) throw new Error(`Verify failed for ${u.email}`);
  }

  if (unexpectedNulls.length > 0) {
    throw new Error(`VI PHẠM: Còn cột hồ sơ bị NULL: ${unexpectedNulls.join(", ")}`);
  }
  if (Number(faceCheck.activated_count) !== 0) {
    throw new Error(`VI PHẠM: Phát hiện ${faceCheck.activated_count} nhân viên có FaceID!`);
  }
  if (emptyTables.length > 0) {
    throw new Error(`VI PHẠM: Còn ${emptyTables.length} bảng trống: ${emptyTables.join(", ")}`);
  }

  console.log(`\n✅ HOÀN TẤT 100%: 16 nhân sự (4 phòng ban), 0 cột hồ sơ bị NULL, 66/66 bảng có dữ liệu thật, FaceID = 0%!`);
  await db.end();
};

run().catch((err) => {
  console.error("❌ LỖI RESET & SEED:", err);
  process.exit(1);
});
