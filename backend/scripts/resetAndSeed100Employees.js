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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const DEFAULT_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || "123456";
const PRESERVED_TABLES = new Set(["roles", "permissions"]);

const pad2 = (n) => String(n).padStart(2, "0");
const pad4 = (n) => String(n).padStart(4, "0");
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

const prevMonthDay = (day) => `${PREV_MONTH}-${pad2(Math.min(day, new Date(prevYear, prevMonthNum, 0).getDate()))}`;
const currMonthDay = (day) => `${CURR_MONTH}-${pad2(Math.min(day, new Date(currYear, currMonthNum, 0).getDate()))}`;

const FAKE_SIG_SVG =
  "data:image/svg+xml;base64," +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="48"><text x="10" y="32" font-size="18" font-family="serif">Signed</text></svg>',
  ).toString("base64");

// Helper: bulk insert theo chunk để chạy siêu nhanh & an toàn trên TiDB Cloud
const bulkInsert = async (table, columns, rows, chunkSize = 200) => {
  if (!rows.length) return;
  const colList = columns.map((c) => `\`${c}\``).join(", ");
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const placeholders = chunk
      .map(() => `(${columns.map(() => "?").join(", ")})`)
      .join(", ");
    const flat = [];
    for (const r of chunk) {
      for (const v of r) flat.push(v);
    }
    await db.query(`INSERT INTO \`${table}\` (${colList}) VALUES ${placeholders}`, flat);
  }
};

const LAST_NAMES = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Huỳnh", "Phan", "Vũ", "Võ", "Đặng", "Bùi", "Đỗ", "Hồ", "Ngô", "Dương", "Lý"];
const MID_MALE = ["Văn", "Đức", "Quang", "Minh", "Hoàng", "Tuấn", "Thành", "Quốc", "Anh", "Hữu"];
const MID_FEMALE = ["Thị", "Thu", "Minh", "Phương", "Thanh", "Hồng", "Ngọc", "Lan", "Mai", "Thùy"];
const FIRST_MALE = ["Nam", "Hùng", "Dũng", "Tùng", "Kiệt", "Mạnh", "Phúc", "Vinh", "Hiếu", "Long", "Khánh", "Sơn", "Đạt", "Huy", "Trung", "Bình", "Cường", "Phong", "Quân", "Toàn"];
const FIRST_FEMALE = ["Hà", "Anh", "Phương", "Thảo", "Trúc", "Hương", "Ngọc", "Linh", "Trang", "Huyền", "Nhi", "Vy", "Yến", "Tâm", "My", "Chi", "Dung", "Hạnh", "Mai", "Oanh"];
const STREETS = [
  "Lý Thường Kiệt, Hoàn Kiếm",
  "Nguyễn Chí Thanh, Đống Đa",
  "Duy Tân, Cầu Giấy",
  "Trung Kính, Cầu Giấy",
  "Xuân Thủy, Cầu Giấy",
  "Hoàng Quốc Việt, Bắc Từ Liêm",
  "Tố Hữu, Nam Từ Liêm",
  "Hồ Tùng Mậu, Nam Từ Liêm",
  "Kim Mã, Ba Đình",
  "Láng Hạ, Đống Đa",
  "Thái Hà, Đống Đa",
  "Giải Phóng, Hai Bà Trưng",
  "Trần Duy Hưng, Cầu Giấy",
  "Nguyễn Trãi, Thanh Xuân",
  "Lê Văn Lương, Thanh Xuân",
  "Minh Khai, Hai Bà Trưng",
];
const BANKS = [
  "Vietcombank - CN Sở Giao Dịch",
  "Techcombank - CN Cầu Giấy",
  "BIDV - CN Hoàn Kiếm",
  "MB Bank - CN Mỹ Đình",
  "ACB - CN Thanh Xuân",
  "VPBank - CN Đống Đa",
];

// Ma trận phân quyền chuẩn 7 vai trò (SUPER_ADMIN nhận 100% quyền qua role_permissions)
const ROLE_MATRIX = {
  DIRECTOR: [
    "HR.PROFILE_VIEW", "HR.CONTRACT_SIGN", "HR.REWARD_DISCIPLINE", "contract_renewal.evaluate",
    "ATT.VIEW", "ATT.LATE_EXPLAIN_SELF", "ATT.LATE_EXPLAIN_APPROVE",
    "LEAVE.VIEW_REQUEST", "LEAVE.APPROVE",
    "P3.VIEW", "P3.CALCULATE_APPROVE",
    "PAY.VIEW_OWN_PAYSLIP", "PAY.RUN_PAYROLL",
    "EVAL.SELF_ASSESS", "EVAL.REVIEW_9BOX",
    "ASSET.VIEW_OWN", "ESS.SELF_PROFILE", "BI.DASHBOARD_VIEW",
  ],
  HR_ADMIN: [
    "HR.PROFILE_VIEW", "HR.PROFILE_MANAGE", "HR.CONTRACT_MANAGE", "HR.REWARD_DISCIPLINE", "contract_renewal.evaluate",
    "ATT.VIEW", "ATT.SHIFT_OT_MANAGE", "ATT.LATE_EXPLAIN_SELF", "ATT.LATE_EXPLAIN_APPROVE", "ATT.LATE_EXPLAIN_HR_VERIFY", "ATT.LATE_EXPLAIN_POLICY",
    "LEAVE.VIEW_REQUEST", "LEAVE.APPROVE", "LEAVE.QUOTA_MANAGE",
    "INS.BHXH_MANAGE", "INS.MATERNITY_ACCIDENT",
    "PAY.VIEW_OWN_PAYSLIP", "REC.MANAGE", "TRN.VIEW_JOIN", "TRN.MANAGE",
    "EVAL.SELF_ASSESS", "EVAL.REVIEW_9BOX",
    "ASSET.VIEW_OWN", "ESS.SELF_PROFILE", "BI.DASHBOARD_VIEW",
  ],
  CB_PAYROLL: [
    "HR.PROFILE_VIEW", "ATT.VIEW", "ATT.LATE_EXPLAIN_SELF",
    "LEAVE.VIEW_REQUEST", "INS.BHXH_MANAGE", "INS.MATERNITY_ACCIDENT",
    "P3.VIEW", "P3.CALCULATE_APPROVE",
    "PAY.VIEW_OWN_PAYSLIP", "PAY.RUN_PAYROLL",
    "EVAL.SELF_ASSESS", "ASSET.VIEW_OWN", "ESS.SELF_PROFILE", "BI.DASHBOARD_VIEW",
  ],
  OFFICE_ADMIN: [
    "HR.PROFILE_VIEW", "ATT.VIEW", "ATT.LATE_EXPLAIN_SELF",
    "PAY.VIEW_OWN_PAYSLIP", "EVAL.SELF_ASSESS",
    "ASSET.VIEW_OWN", "ASSET.ALLOCATE_MANAGE", "ESS.SELF_PROFILE",
  ],
  MANAGER: [
    "HR.PROFILE_VIEW", "contract_renewal.evaluate",
    "ATT.VIEW", "ATT.SHIFT_OT_MANAGE", "ATT.LATE_EXPLAIN_SELF", "ATT.LATE_EXPLAIN_APPROVE",
    "LEAVE.VIEW_REQUEST", "LEAVE.APPROVE",
    "PAY.VIEW_OWN_PAYSLIP", "EVAL.SELF_ASSESS", "EVAL.REVIEW_9BOX",
    "ASSET.VIEW_OWN", "ESS.SELF_PROFILE", "BI.DASHBOARD_VIEW",
  ],
  EMPLOYEE: [
    "ESS.SELF_PROFILE", "PAY.VIEW_OWN_PAYSLIP", "ATT.LATE_EXPLAIN_SELF",
    "EVAL.SELF_ASSESS", "TRN.VIEW_JOIN", "ASSET.VIEW_OWN",
  ],
};

const run = async () => {
  const t0 = Date.now();
  console.log(`=== RESET & SEED 100 NHÂN VIÊN + CHUẨN HÓA RBAC (${PREV_MONTH} & ${CURR_MONTH}) ===`);
  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);

  // 1. Lấy 100% bảng & TRUNCATE toàn bộ bảng dữ liệu (giữ roles, permissions)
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
    console.log(`✓ Đã TRUNCATE sạch ${allTables.length - PRESERVED_TABLES.size} bảng.`);
  } finally {
    conn.release();
  }

  // 2. CHUẨN HÓA BẢNG PHÂN QUYỀN RBAC (roles, permissions, role_permissions)
  await db.query("UPDATE roles SET is_system = 1, data_scope = 'ALL'        WHERE id IN ('SUPER_ADMIN','DIRECTOR','HR_ADMIN','CB_PAYROLL','OFFICE_ADMIN')");
  await db.query("UPDATE roles SET is_system = 1, data_scope = 'DEPARTMENT' WHERE id = 'MANAGER'");
  await db.query("UPDATE roles SET is_system = 1, data_scope = 'SELF'       WHERE id = 'EMPLOYEE'");
  await db.query("UPDATE permissions SET is_ess = 1 WHERE permission_code IN ('ESS.SELF_PROFILE','PAY.VIEW_OWN_PAYSLIP','ATT.LATE_EXPLAIN_SELF','EVAL.SELF_ASSESS')");

  const [allPerms] = await db.query("SELECT id, permission_code FROM permissions ORDER BY id");
  const permIdByCode = new Map(allPerms.map((p) => [p.permission_code, p.id]));

  const rpRows = [];
  // SUPER_ADMIN nhận 100% TẤT CẢ mã quyền trong permissions
  for (const p of allPerms) {
    rpRows.push(["SUPER_ADMIN", p.id]);
  }
  // 6 vai trò còn lại nhận đúng ma trận
  for (const [roleId, codes] of Object.entries(ROLE_MATRIX)) {
    for (const code of codes) {
      const pid = permIdByCode.get(code);
      if (pid) rpRows.push([roleId, pid]);
    }
  }
  await bulkInsert("role_permissions", ["role_id", "permission_id"], rpRows, 200);
  console.log(`✓ Đã chuẩn hóa RBAC: SUPER_ADMIN = ${allPerms.length}/${allPerms.length} quyền, tổng ${rpRows.length} dòng role_permissions.`);

  // 3. CẤU HÌNH NỀN & LUẬT ĐỊNH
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
  await db.query(`INSERT INTO attendance_network_settings (id, office_allowed_ips, login_allowed_ips) VALUES (1, '127.0.0.1,::1,192.168.1.0/24', '')`);
  await db.query(`INSERT INTO attendance_security_settings (id, require_device_check, require_ip_check, allowed_ips) VALUES (1, 0, 0, ?)`, [JSON.stringify(["127.0.0.1", "::1"])]);
  await db.query(
    `INSERT INTO camera_kiosk_configs (id, branch_id, punch_mode, require_checkin_for_checkout, anti_double_punch_minutes, checkout_repeat_policy, checkout_confirm_seconds, show_estimated_workday, ai_config_json, network_config_json)
     VALUES (1, 1, 'AUTO_SMART', 1, 2, 'OVERWRITE_LATEST', 5, 1, ?, ?)`,
    [JSON.stringify({ min_confidence: 0.65, liveness_enabled: true }), JSON.stringify({ allowed_ips: ["127.0.0.1", "::1"] })],
  );
  await db.query(`
    INSERT INTO holidays (holiday_date, name, ot_rate, is_paid) VALUES
    ('${currYear}-01-01', 'Tết Dương lịch', 3.00, 1),
    ('${currYear}-04-30', 'Ngày Giải phóng miền Nam', 3.00, 1),
    ('${currYear}-05-01', 'Ngày Quốc tế Lao động', 3.00, 1),
    ('${currYear}-09-02', 'Ngày Quốc khánh', 3.00, 1)
  `);
  await db.query(
    `INSERT INTO allowed_devices (id, device_name, location, device_token_hash, allow_attendance, allow_face_enroll, is_active, last_ip, allowed_ip, note)
     VALUES (1, 'Kiosk Lễ Tân Tầng 1', 'Trụ sở chính Hà Nội', ?, 1, 1, 1, '127.0.0.1', '127.0.0.1', 'Thiết bị chấm công chính')`,
    [crypto.createHash("sha256").update("KIOSK-MAIN-TOKEN-2026").digest("hex")],
  );

  // 4. 6 PHÒNG BAN & 18 CHỨC DANH
  await db.query(`
    INSERT INTO departments (id, parent_id, department_code, dept_code, name, department_name, headcount_limit, description, status) VALUES
    (1, NULL, 'BOD',   'BOD',   'Ban Giám đốc',               'Ban Giám đốc',               5,  'Điều hành chiến lược & quản trị hệ thống', 'ACTIVE'),
    (2, 1,    'TECH',  'TECH',  'Phòng Kỹ thuật & Phần mềm',  'Phòng Kỹ thuật & Phần mềm',  40, 'Phát triển sản phẩm, hạ tầng & kiểm thử',  'ACTIVE'),
    (3, 1,    'SALES', 'SALES', 'Phòng Kinh doanh',           'Phòng Kinh doanh',           35, 'Phát triển thị trường & doanh số B2B/B2C', 'ACTIVE'),
    (4, 1,    'OPS',   'OPS',   'Phòng Vận hành & CSKH',      'Phòng Vận hành & CSKH',      25, 'Vận hành hệ thống 24/7 & chăm sóc KH',     'ACTIVE'),
    (5, 1,    'HR',    'HR',    'Phòng Hành chính – Nhân sự', 'Phòng Hành chính – Nhân sự', 20, 'Nhân sự, tuyển dụng, đào tạo & hành chính','ACTIVE'),
    (6, 1,    'FIN',   'FIN',   'Phòng Tài chính – Kế toán',  'Phòng Tài chính – Kế toán',  20, 'Tài chính, kế toán, tiền lương C&B',       'ACTIVE')
  `);

  await db.query(`
    INSERT INTO positions (id, department_id, position_code, pos_code, title, position_name, name, grade_level, job_description, job_requirements, min_salary, max_salary, position_allowance, level_rank) VALUES
    (1,  1, 'POS_ADMIN', 'POS_ADMIN', 'Quản trị Hệ thống Cấp cao', 'Quản trị Hệ thống Cấp cao', 'Quản trị Hệ thống Cấp cao', 'L7', 'Quản trị hạ tầng, bảo mật & RBAC',        'Kinh nghiệm hệ thống doanh nghiệp', 45000000, 75000000, 3000000, 7),
    (2,  1, 'POS_CEO',   'POS_CEO',   'Tổng Giám đốc',             'Tổng Giám đốc',             'Tổng Giám đốc',             'L7', 'Điều hành toàn bộ doanh nghiệp',          'Tối thiểu 10 năm quản trị',         65000000, 120000000,5000000, 7),
    (3,  2, 'POS_EM',    'POS_EM',    'Trưởng phòng Kỹ thuật',     'Trưởng phòng Kỹ thuật',     'Trưởng phòng Kỹ thuật',     'L6', 'Quản lý đội ngũ kỹ thuật & kiến trúc',    'Tối thiểu 7 năm quản lý kỹ thuật',  45000000, 80000000, 4000000, 6),
    (4,  2, 'POS_LEAD',  'POS_LEAD',  'Tech Lead',                 'Tech Lead',                 'Tech Lead',                 'L5', 'Dẫn dắt kỹ thuật & review kiến trúc',     'Tối thiểu 5 năm kiến trúc phần mềm',32000000, 55000000, 2000000, 5),
    (5,  2, 'POS_DEV',   'POS_DEV',   'Kỹ sư Phần mềm',            'Kỹ sư Phần mềm',            'Kỹ sư Phần mềm',            'L3', 'Phát triển sản phẩm Backend/Frontend',    'Thành thạo JS/TS/SQL',              16000000, 40000000,  500000, 3),
    (6,  2, 'POS_QA',    'POS_QA',    'Kỹ sư Kiểm thử (QA)',       'Kỹ sư Kiểm thử (QA)',       'Kỹ sư Kiểm thử (QA)',       'L2', 'Kiểm thử chất lượng & tự động hóa',       'Kinh nghiệm QA/Automation',         10000000, 24000000,  300000, 2),
    (7,  3, 'POS_SM',    'POS_SM',    'Trưởng phòng Kinh doanh',   'Trưởng phòng Kinh doanh',   'Trưởng phòng Kinh doanh',   'L6', 'Quản lý chỉ tiêu doanh số toàn khối',     'Tối thiểu 6 năm B2B Sales',         40000000, 70000000, 3000000, 6),
    (8,  3, 'POS_SE',    'POS_SE',    'Chuyên viên Kinh doanh',    'Chuyên viên Kinh doanh',    'Chuyên viên Kinh doanh',    'L3', 'Tư vấn khách hàng & ký hợp đồng',         'Kỹ năng bán hàng & đàm phán',       12000000, 35000000,  500000, 3),
    (9,  3, 'POS_CTV',   'POS_CTV',   'Cộng tác viên Kinh doanh',  'Cộng tác viên Kinh doanh',  'Cộng tác viên Kinh doanh',  'L1', 'Hỗ trợ chiến dịch bán hàng ngắn hạn',     'Giao tiếp tốt, chủ động',            7000000, 12000000,       0, 1),
    (10, 4, 'POS_OM',    'POS_OM',    'Trưởng phòng Vận hành',     'Trưởng phòng Vận hành',     'Trưởng phòng Vận hành',     'L6', 'Quản lý vận hành 24/7 & SLA CSKH',        'Tối thiểu 5 năm quản lý vận hành',  35000000, 60000000, 3000000, 6),
    (11, 4, 'POS_OPS',   'POS_OPS',   'Chuyên viên Vận hành/CSKH', 'Chuyên viên Vận hành/CSKH', 'Chuyên viên Vận hành/CSKH', 'L3', 'Hỗ trợ khách hàng & trực vận hành ca',    'Chịu được áp lực ca kíp',           11000000, 25000000,  500000, 3),
    (12, 5, 'POS_HRM',   'POS_HRM',   'Trưởng phòng HC–NS',        'Trưởng phòng HC–NS',        'Trưởng phòng HC–NS',        'L6', 'Quản trị nguồn nhân lực & hành chính',    'Tối thiểu 6 năm QTNL',              38000000, 65000000, 3000000, 6),
    (13, 5, 'POS_HR',    'POS_HR',    'Chuyên viên Nhân sự (HR)',  'Chuyên viên Nhân sự (HR)',  'Chuyên viên Nhân sự (HR)',  'L4', 'Hồ sơ, hợp đồng, tuyển dụng, đánh giá',   'Am hiểu Luật Lao động',             16000000, 32000000, 1000000, 4),
    (14, 5, 'POS_ADM',   'POS_ADM',   'Chuyên viên Hành chính',    'Chuyên viên Hành chính',    'Chuyên viên Hành chính',    'L3', 'Quản lý văn phòng, tài sản, thiết bị',    'Tổ chức hành chính chuyên nghiệp',  14000000, 26000000,  800000, 3),
    (15, 5, 'POS_HRS',   'POS_HRS',   'Nhân viên HC–NS',           'Nhân viên HC–NS',           'Nhân viên HC–NS',           'L2', 'Hỗ trợ công tác hành chính nhân sự',      'Cẩn thận, tỉ mỉ',                   10000000, 18000000,  500000, 2),
    (16, 6, 'POS_FM',    'POS_FM',    'Trưởng phòng Tài chính',    'Trưởng phòng Tài chính',    'Trưởng phòng Tài chính',    'L6', 'Quản trị tài chính & kế toán trưởng',     'Chứng chỉ Kế toán trưởng',          42000000, 75000000, 3500000, 6),
    (17, 6, 'POS_CB',    'POS_CB',    'Chuyên viên C&B / Lương',   'Chuyên viên C&B / Lương',   'Chuyên viên C&B / Lương',   'L4', 'Chốt công, tính lương, thuế TNCN, BHXH',  'Am hiểu Luật Thuế & BHXH',          18000000, 32000000, 1000000, 4),
    (18, 6, 'POS_ACC',   'POS_ACC',   'Chuyên viên Kế toán',       'Chuyên viên Kế toán',       'Chuyên viên Kế toán',       'L3', 'Kế toán tổng hợp & công nợ',              'Tốt nghiệp Kế toán - Kiểm toán',    14000000, 26000000,  500000, 3)
  `);

  // 5. TẠO ĐÚNG 100 NHÂN VIÊN (NV0001 - NV0100)
  // Phân bổ:
  // BOD (2):    1=SUPER_ADMIN (admin@gmail.com), 2=DIRECTOR (director@company.vn)
  // TECH (28):  3=MANAGER, 4..30=EMPLOYEE (27)
  // SALES (24): 31=MANAGER, 32..54=EMPLOYEE (23)
  // OPS (18):   55=MANAGER, 56..72=EMPLOYEE (17)
  // HR (14):    73=MANAGER, 74..77=HR_ADMIN (4), 78..80=OFFICE_ADMIN (3), 81..86=EMPLOYEE (6)
  // FIN (14):   87=MANAGER, 88..90=CB_PAYROLL (3), 91..100=EMPLOYEE (10)
  // Tổng: 1 SUPER_ADMIN + 1 DIRECTOR + 5 MANAGER + 4 HR_ADMIN + 3 CB_PAYROLL + 3 OFFICE_ADMIN + 83 EMPLOYEE = 100
  const DEPT_MGR = { 1: 2, 2: 3, 3: 31, 4: 55, 5: 73, 6: 87 };
  const ROLE_SCOPE = {
    SUPER_ADMIN: "ALL",
    DIRECTOR: "ALL",
    HR_ADMIN: "ALL",
    CB_PAYROLL: "ALL",
    OFFICE_ADMIN: "ALL",
    MANAGER: "DEPARTMENT",
    EMPLOYEE: "SELF",
  };

  // Trạng thái đặc biệt:
  // - 5 nhân viên đã nghỉ việc (RESIGNED, is_active = 0): IDs 30, 54, 72, 86, 100
  // - 12 nhân viên thử việc (PROBATION, lương 85% ~ 10-12tr): IDs 24..29 (6), 48..50 (3), 69..71 (3)
  // - 8 nhân viên HĐ ngắn hạn < 3 tháng (khấu trừ thuế 10%): IDs 51..53 (3), 66..68 (3), 84..85 (2)
  // - 75 nhân viên chính thức còn lại (đủ 7 bậc thuế, >10 người vượt trần BH 46.8tr, 0/1/2/3 NPT)
  const RESIGNED_SET = new Set([30, 54, 72, 86, 100]);
  const PROBATION_SET = new Set([24, 25, 26, 27, 28, 29, 48, 49, 50, 69, 70, 71]);
  const SHORT_TERM_SET = new Set([51, 52, 53, 66, 67, 68, 84, 85]);

  // Danh sách mức lương trải đủ 7 bậc thuế TNCN (có >12 người lương 50tr..110tr vượt trần BHXH/BHYT 46.8tr & BHTN 99.2tr)
  const SALARY_TIERS = [
    15000000, 18000000, 22000000, 26000000, 32000000, 38000000,
    45000000, 52000000, 62000000, 78000000, 95000000, 110000000,
  ];

  const employees = [];
  const empInsertRows = [];
  const userInsertRows = [];
  const contractInsertRows = [];
  const dependentInsertRows = [];

  for (let id = 1; id <= 100; id++) {
    const code = `NV${pad4(id)}`;
    let deptId, posId, roleId, email, fullName, gender;

    if (id === 1) {
      deptId = 1; posId = 1; roleId = "SUPER_ADMIN"; email = "admin@gmail.com"; fullName = "Đỗ Quốc Hiếu"; gender = "MALE";
    } else if (id === 2) {
      deptId = 1; posId = 2; roleId = "DIRECTOR"; email = "director@company.vn"; fullName = "Nguyễn Thành Nam"; gender = "MALE";
    } else if (id <= 30) {
      deptId = 2;
      roleId = id === 3 ? "MANAGER" : "EMPLOYEE";
      posId = id === 3 ? 3 : id <= 6 ? 4 : id <= 23 ? 5 : 6;
      email = id === 3 ? "mgr.tech@company.vn" : id === 4 ? "lead.tech@company.vn" : `tech${pad2(id - 2)}@company.vn`;
    } else if (id <= 54) {
      deptId = 3;
      roleId = id === 31 ? "MANAGER" : "EMPLOYEE";
      posId = id === 31 ? 7 : SHORT_TERM_SET.has(id) ? 9 : 8;
      email = id === 31 ? "mgr.sales@company.vn" : `sales${pad2(id - 30)}@company.vn`;
    } else if (id <= 72) {
      deptId = 4;
      roleId = id === 55 ? "MANAGER" : "EMPLOYEE";
      posId = id === 55 ? 10 : 11;
      email = id === 55 ? "mgr.ops@company.vn" : `ops${pad2(id - 54)}@company.vn`;
    } else if (id <= 86) {
      deptId = 5;
      if (id === 73) { roleId = "MANAGER"; posId = 12; email = "mgr.hr@company.vn"; }
      else if (id <= 77) { roleId = "HR_ADMIN"; posId = 13; email = id === 74 ? "hr@company.vn" : `hr${id - 73}@company.vn`; }
      else if (id <= 80) { roleId = "OFFICE_ADMIN"; posId = 14; email = id === 78 ? "office@company.vn" : `office${id - 77}@company.vn`; }
      else { roleId = "EMPLOYEE"; posId = 15; email = `hr.staff${id - 80}@company.vn`; }
    } else {
      deptId = 6;
      if (id === 87) { roleId = "MANAGER"; posId = 16; email = "mgr.fin@company.vn"; }
      else if (id <= 90) { roleId = "CB_PAYROLL"; posId = 17; email = id === 88 ? "cb@company.vn" : `cb${id - 87}@company.vn`; }
      else { roleId = "EMPLOYEE"; posId = 18; email = `fin${pad2(id - 90)}@company.vn`; }
    }

    if (!fullName) {
      gender = id % 3 === 0 ? "FEMALE" : "MALE";
      const ln = LAST_NAMES[id % LAST_NAMES.length];
      const mn = gender === "MALE" ? MID_MALE[id % MID_MALE.length] : MID_FEMALE[id % MID_FEMALE.length];
      const fn = gender === "MALE" ? FIRST_MALE[(id * 3) % FIRST_MALE.length] : FIRST_FEMALE[(id * 3) % FIRST_FEMALE.length];
      fullName = `${ln} ${mn} ${fn}`;
    }

    const isResigned = RESIGNED_SET.has(id);
    const isProbation = PROBATION_SET.has(id);
    const isShortTerm = SHORT_TERM_SET.has(id);

    let baseSalary;
    if (id === 1) baseSalary = 65000000;
    else if (id === 2) baseSalary = 105000000; // vượt cả trần BHXH 46.8tr & BHTN 99.2tr!
    else if (roleId === "MANAGER") baseSalary = 55000000 + (deptId * 2000000);
    else if (isProbation) baseSalary = 10000000 + ((id % 3) * 1000000);
    else if (isShortTerm) baseSalary = 8000000 + ((id % 3) * 1000000);
    else baseSalary = SALARY_TIERS[id % SALARY_TIERS.length];

    const insSalary = baseSalary;
    const mealAllow = isShortTerm ? 0 : 730000;
    const fuelAllow = isShortTerm ? 0 : roleId === "MANAGER" || id <= 2 ? 500000 : 250000;
    const otherAllow = roleId === "MANAGER" || id <= 2 ? 500000 : 100000;

    // Người phụ thuộc: 0 / 1 / 2 / 3 NPT cho nhóm chính thức
    let depCount = 0;
    if (!isProbation && !isShortTerm && !isResigned) {
      if (id <= 12 || id % 4 === 0) depCount = (id % 3) + 1; // 1, 2, hoặc 3 NPT
    }

    const dobYear = 1982 + (id % 19);
    const dob = `${dobYear}-${pad2((id % 12) + 1)}-${pad2((id % 27) + 1)}`;
    const phone = `09${pad2(10 + (id % 80))}${String(100000 + id * 73).slice(0, 6)}`;
    const cccd = `001${String(dobYear).slice(2)}0${String(100000 + id * 17).slice(0, 6)}`;
    const taxCode = `80${String(10000000 + id * 97).slice(0, 8)}`;
    const bankAcc = `${100000000000 + id * 13579}`;
    const bankName = BANKS[id % BANKS.length];
    const address = `Số ${10 + id} ${STREETS[id % STREETS.length]}, Hà Nội`;
    const hireDate = isProbation || isShortTerm ? prevMonthDay(1) : `${2020 + (id % 5)}-${pad2((id % 12) + 1)}-01`;
    const resignDate = isResigned ? prevMonthDay(28) : null;
    const workStatus = isResigned ? "RESIGNED" : "WORKING";
    const managerId = id <= 2 ? 2 : roleId === "MANAGER" ? 2 : DEPT_MGR[deptId];
    const dataScope = ROLE_SCOPE[roleId];
    const devHash = crypto.createHash("sha256").update(`OFFICE-DEV-${code}`).digest("hex");

    const contractType = isProbation
      ? "PROBATION"
      : isShortTerm
        ? "FIXED_TERM"
        : id % 5 === 0
          ? "FIXED_TERM_1Y"
          : "INDEFINITE";
    const contractStart = hireDate;
    const contractEnd = isProbation || isShortTerm
      ? currMonthDay(31)
      : contractType === "FIXED_TERM_1Y"
        ? "2026-12-20"
        : isResigned
          ? resignDate
          : null;
    const contractStatus = isResigned
      ? "TERMINATED"
      : contractType === "FIXED_TERM_1Y" && !isProbation && !isShortTerm
        ? "EXPIRING_SOON"
        : "ACTIVE";

    const empObj = {
      id, code, deptId, posId, fullName, gender, email, roleId, dataScope,
      baseSalary, insSalary, mealAllow, fuelAllow, otherAllow, depCount,
      workStatus, isResigned, isProbation, isShortTerm, managerId,
      contractType, contractStart, contractEnd, contractStatus,
    };
    employees.push(empObj);

    empInsertRows.push([
      id, code, deptId, posId, fullName, gender, dob, phone, email, address,
      cccd, taxCode, baseSalary, insSalary, mealAllow + fuelAllow, depCount,
      bankAcc, bankName, hireDate, resignDate, workStatus,
      null, devHash, 21.028511, 105.804817, 150,
      managerId, dataScope,
      "UNREGISTERED", null, null, null, null,
      1, "127.0.0.1", "I", mealAllow, fuelAllow, otherAllow,
    ]);

    userInsertRows.push([
      id, id, roleId, email.split("@")[0], passwordHash, isResigned ? 0 : 1, new Date(),
    ]);

    contractInsertRows.push([
      id, `HD-2026-${pad4(id)}`, id, contractType, contractStart, contractEnd,
      baseSalary, insSalary, contractStatus, "SIGNED", 2, new Date(),
      "Hợp đồng lao động hợp lệ đã ký chính thức", contractStart, new Date(),
      2, "Nguyễn Thành Nam", id, fullName, 0,
    ]);

    for (let d = 1; d <= depCount; d++) {
      const isExpired = id === 3 && d === depCount;
      const isPending = id === 4 && d === depCount;
      dependentInsertRows.push([
        id,
        `${fullName.split(" ")[0]} Minh ${d === 1 ? "An" : d === 2 ? "Khang" : "Châu"}`,
        d === 3 ? "Cha/Mẹ" : "Con ruột",
        d === 3 ? "1956-04-10" : `${2014 + d}-05-12`,
        `KS${pad4(id)}${d}`,
        `89${String(10000000 + id * 10 + d).slice(0, 8)}`,
        "2023-01-01",
        isExpired ? "2025-12-31" : null,
        isExpired ? "EXPIRED" : isPending ? "PENDING" : "ACTIVE",
      ]);
    }
  }

  await bulkInsert(
    "employees",
    [
      "id", "employee_code", "department_id", "position_id", "full_name", "gender", "dob", "phone", "email", "address",
      "citizen_id", "tax_code", "base_salary", "insurance_salary", "meal_fuel_allowance", "dependents_count",
      "bank_account", "bank_name", "hire_date", "resign_date", "work_status",
      "face_descriptor", "allowed_device_hash", "allowed_lat", "allowed_lng", "allowed_radius_meters",
      "manager_id", "data_scope",
      "face_status", "face_enrolled_at", "face_reset_by", "face_reset_at", "face_reset_reason",
      "device_id", "client_ip", "insurance_region", "meal_cash_allowance", "fuel_allowance", "other_allowance",
    ],
    empInsertRows,
    100,
  );
  await bulkInsert("users", ["id", "employee_id", "role_id", "username", "password_hash", "is_active", "last_login"], userInsertRows, 100);
  await bulkInsert(
    "contracts",
    [
      "id", "contract_code", "employee_id", "contract_type", "start_date", "end_date",
      "signed_salary", "insurance_salary", "status", "approval_status", "approver_id", "approved_at",
      "note", "effective_date", "signed_at",
      "signed_by_company_user_id", "signed_by_company_name", "signed_by_employee_id", "signed_by_employee_name", "payroll_withholding_exempt",
    ],
    contractInsertRows,
    100,
  );
  await bulkInsert(
    "dependents",
    ["employee_id", "full_name", "relationship", "dob", "citizen_or_birth_cert", "tax_code", "deduction_start", "deduction_end", "status"],
    dependentInsertRows,
    100,
  );

  // Cập nhật trưởng phòng cho 6 phòng ban & thiết bị
  for (const [dId, mId] of Object.entries(DEPT_MGR)) {
    await db.query("UPDATE departments SET manager_id = ? WHERE id = ?", [mId, Number(dId)]);
  }
  await db.query("UPDATE allowed_devices SET approved_by = 1, last_used_at = NOW() WHERE id = 1");
  await db.query(
    `INSERT INTO authorized_devices (device_name, device_code, auth_mode, ip_address, mac_address, device_token_hash, location, note, is_active, allow_face_enroll, last_used_at, last_ip, user_agent, created_by, updated_by)
     VALUES ('Máy chấm công Tầng 3 - TECH', 'DEV-TECH-01', 'IP', '127.0.0.1', 'AA:BB:CC:DD:EE:01', ?, 'Tầng 3 - Khối Kỹ thuật', 'Thiết bị văn phòng hợp lệ', 1, 1, NOW(), '127.0.0.1', 'HRM-Kiosk/2.0', 1, 1)`,
    [crypto.createHash("sha256").update("DEV-TECH-01-TOKEN").digest("hex")],
  );
  await bulkInsert(
    "user_signatures",
    ["user_id", "signature_data"],
    [[2, FAKE_SIG_SVG], [3, FAKE_SIG_SVG], [31, FAKE_SIG_SVG], [55, FAKE_SIG_SVG], [73, FAKE_SIG_SVG], [74, FAKE_SIG_SVG], [87, FAKE_SIG_SVG]],
  );
  await db.query(`
    INSERT INTO work_histories (decision_code, employee_id, action_type, from_department_id, to_department_id, from_position_id, to_position_id, old_salary, new_salary, effective_date, note) VALUES
    ('QD-2025-001', 4,  'PROMOTION',     2, 2, 5, 4, 28000000, 38000000, '2025-07-01', 'Bổ nhiệm Tech Lead Phòng Kỹ thuật'),
    ('QD-2026-002', 32, 'SALARY_ADJUST', 3, 3, 8, 8, 18000000, 22000000, '2026-01-01', 'Điều chỉnh lương định kỳ 2026')
  `);
  await db.query(
    `INSERT INTO rbac_audit_logs (actor_id, target_role_id, action, before_json, after_json)
     VALUES (1, 'SUPER_ADMIN', 'NORMALIZE_RBAC_MATRIX', ?, ?)`,
    [JSON.stringify({ total_permissions: 0 }), JSON.stringify({ total_permissions: allPerms.length, scope: "ALL" })],
  );

  // 6. HỢP ĐỒNG LEGACY, TÁI KÝ, THANH LÝ & ĐƠN TỪ (người duyệt tuân thủ RBAC: HR=74, DIRECTOR=2, MANAGER=3/31)
  await db.query(`
    INSERT INTO contract_templates (id, name, contract_type, template_file_path, default_html_content, is_active, created_by) VALUES
    (1, 'Mẫu HĐLĐ Không xác định thời hạn', 'INDEFINITE',    '/templates/indefinite.docx', '<h1>HỢP ĐỒNG LAO ĐỘNG KHÔNG XÁC ĐỊNH THỜI HẠN</h1>', 1, 74),
    (2, 'Mẫu HĐLĐ Thử việc 2 tháng',        'PROBATION',     '/templates/probation.docx',  '<h1>HỢP ĐỒNG THỬ VIỆC</h1>', 1, 74),
    (3, 'Mẫu HĐLĐ Xác định thời hạn 1 năm', 'FIXED_TERM_1Y', '/templates/fixed_1y.docx',   '<h1>HỢP ĐỒNG LAO ĐỘNG 12 THÁNG</h1>', 1, 74)
  `);
  await db.query(`
    INSERT INTO employment_contracts (id, contract_code, employee_id, creation_method, template_id, contract_type, start_date, end_date, base_salary, allowance, status, created_by, approver_id, is_visible_to_employee, version) VALUES
    (1, 'EC-2026-0005', 5,  'FROM_TEMPLATE', 3, 'FIXED_TERM_1Y', '2025-12-20', '2026-12-20', 38000000, 980000, 'ACTIVE',           74, 2, 1, 1),
    (2, 'EC-2026-0024', 24, 'FROM_TEMPLATE', 2, 'PROBATION',     '${prevMonthDay(1)}', '${currMonthDay(31)}', 10000000, 980000, 'PENDING_APPROVAL', 74, 2, 1, 1),
    (3, 'EC-2026-0030', 30, 'FROM_TEMPLATE', 1, 'INDEFINITE',    '2022-04-01', '${prevMonthDay(28)}', 45000000, 980000, 'TERMINATED',       74, 2, 1, 1)
  `);
  await db.query(`
    INSERT INTO contract_renewals
      (id, case_code, old_contract_id, employee_id, department_id_snapshot, manager_employee_id_snapshot,
       status, current_stage, assignment_status, current_assignee_user_id, is_open,
       detected_at, detected_by_user_id, old_contract_end_date, reminder_milestone_days,
       employee_intent, employee_responded_at, proposed_contract_type, proposed_signed_salary, proposed_insurance_salary, created_by_user_id)
    VALUES
      (1, 'RNW-2026-001', 5, 5, 2, 3, 'IN_PROGRESS', 'STEP_5_EVALUATION', 'ASSIGNED', 3, 1,
       NOW(), 74, '2026-12-20', 30, 'Đồng ý', NOW(), 'INDEFINITE', 42000000, 42000000, 74)
  `);
  await db.query(`INSERT INTO contract_renewal_assignments (id, renewal_case_id, stage_code, assignee_user_id, assignee_employee_id, assigned_by_user_id, assignment_status, is_current, assigned_at) VALUES (1, 1, 'STEP_5_EVALUATION', 3, 3, 74, 'ASSIGNED', 1, NOW())`);
  await db.query(`INSERT INTO contract_renewal_assignment_histories (renewal_case_id, assignment_id, stage_code, from_assignee_user_id, to_assignee_user_id, changed_by_user_id, change_type, reason) VALUES (1, 1, 'STEP_5_EVALUATION', NULL, 3, 74, 'ASSIGN', 'Phân công Trưởng phòng Kỹ thuật đánh giá tái ký NV0005')`);
  await db.query(`INSERT INTO contract_renewal_logs (renewal_case_id, stage_code, action_code, from_status, to_status, actor_type, actor_user_id, actor_employee_id, actor_role_id, comment) VALUES (1, 'DETECTED', 'CASE_CREATED', NULL, 'IN_PROGRESS', 'USER', 74, 74, 'HR_ADMIN', 'Phát hiện HĐ NV0005 sắp hết hạn')`);
  await db.query(`INSERT INTO contract_files (id, contract_id, version_no, file_name, stored_name, file_path, file_ext, mime_type, file_size, uploaded_by, renewal_case_id, is_current, uploaded_by_user_id) VALUES (1, 5, 1, 'HD-2026-0005.pdf', 'hd_2026_0005_v1.pdf', '/uploads/contracts/hd_2026_0005_v1.pdf', 'pdf', 'application/pdf', 102400, 74, 1, 1, 74)`);
  await db.query(`INSERT INTO contract_submission_history (id, contract_id, employee_id, submitted_by, submitted_at, status, version_id, approval_round, note, approver_id, approved_at) VALUES (1, 5, 5, 74, NOW(), 'APPROVED', 1, 1, 'Trình duyệt HĐ NV0005', 2, NOW())`);
  await db.query(`INSERT INTO contract_approval_logs (contract_id, contract_source, actor_id, action, note) VALUES (5, 'CONTRACT', 2, 'DIRECTOR_APPROVE', 'Giám đốc duyệt hợp đồng NV0005')`);
  await db.query(`INSERT INTO contract_signatures (contract_id, contract_code, employee_id, submission_id, file_id, version_no, signer_id, signer_role, signer_name, signed_at, result, signature_method, official_file_path, official_file_name, mime_type, file_size) VALUES (5, 'HD-2026-0005', 5, 1, 1, 1, 2, 'DIRECTOR', 'Nguyễn Thành Nam', NOW(), 'SUCCESS', 'DIGITAL_SVG', '/uploads/contracts/hd_2026_0005_signed.pdf', 'HD-2026-0005-signed.pdf', 'application/pdf', 104857)`);

  await db.query(`
    INSERT INTO liquidation_requests
      (id, code, employee_id, department_id, employee_code_snapshot, full_name_snapshot, department_name_snapshot, position_name_snapshot,
       source_type, proposed_by_user_id, proposed_by_role, reason, effective_date, handover_note, settlement_note, status, submitted_at, completed_at, created_by)
    VALUES
      (1, 'TL-2026-001', 30, 2, 'NV0030', '${employees[29].fullName}', 'Phòng Kỹ thuật & Phần mềm', 'Kỹ sư Kiểm thử (QA)',
       'RESIGNATION', 74, 'HR_ADMIN', 'Nhân viên xin nghỉ việc theo nguyện vọng cá nhân', '${prevMonthDay(28)}', 'Đã bàn giao thiết bị & source code', 'Đã tất toán lương và phép tồn', 'COMPLETED', NOW(), NOW(), 74)
  `);
  await db.query(`INSERT INTO liquidation_signatures (liquidation_id, user_id, role_id, signer_name, signature_data, stage) VALUES (1, 74, 'HR_ADMIN', '${employees[73].fullName}', ?, 'PENDING_HR'), (1, 2, 'DIRECTOR', 'Nguyễn Thành Nam', ?, 'PENDING_DIRECTOR')`, [FAKE_SIG_SVG, FAKE_SIG_SVG]);

  await db.query(`
    INSERT INTO employee_requests (id, employee_id, department_id, employee_code_snapshot, full_name_snapshot, department_name_snapshot, request_type, title, reason, start_date, end_date, status, submitted_at) VALUES
    (1, 6,  2, 'NV0006', '${employees[5].fullName}',  'Phòng Kỹ thuật & Phần mềm', 'LEAVE', 'Đơn xin tạm nghỉ việc riêng', 'Giải quyết việc gia đình', '${currMonthDay(5)}', '${currMonthDay(6)}', 'PENDING_MANAGER', NOW()),
    (2, 32, 3, 'NV0032', '${employees[31].fullName}', 'Phòng Kinh doanh',          'LEAVE', 'Đơn xin nghỉ phép năm',       'Nghỉ phép năm có lương',   '${prevMonthDay(18)}','${prevMonthDay(19)}','APPROVED', NOW())
  `);
  await db.query(`INSERT INTO employee_request_files (request_id, file_name, file_format, mime_type, file_size, file_data, uploaded_by, uploaded_by_name) VALUES (1, 'minh-chung.txt', 'txt', 'text/plain', 28, ?, 6, '${employees[5].fullName}')`, [Buffer.from("Giấy xác nhận đính kèm")]);
  await db.query(`INSERT INTO employee_request_signatures (request_id, user_id, role_id, signer_name, signature_data, stage) VALUES (2, 2, 'DIRECTOR', 'Nguyễn Thành Nam', ?, 'FINAL_APPROVAL')`, [FAKE_SIG_SVG]);
  await db.query(`INSERT INTO request_information_requests (request_id, requested_by, content, status, requested_at) VALUES (1, 3, 'Vui lòng ghi rõ người nhận bàn giao task trong 2 ngày nghỉ.', 'OPEN', NOW())`);
  await db.query(`INSERT INTO workflow_actions (entity_type, entity_id, actor_id, action, from_status, to_status, comment) VALUES ('EMPLOYEE_REQUEST', 2, 2, 'APPROVE', 'PENDING_DIRECTOR', 'APPROVED', 'Giám đốc phê duyệt đơn nghỉ phép')`);

  // 7. CA LÀM VIỆC, CHẤM CÔNG (BULK 2 THÁNG CHO 95 NV ĐANG LÀM), GIẢI TRÌNH, PHÉP, OT
  await db.query(`
    INSERT INTO work_shifts
      (id, code, name, start_time, end_time, break_start, break_end, grace_period, min_ot_minutes,
       standard_hours, workday_value, is_default, is_active, checkin_start, checkin_end, checkout_start, checkout_end,
       grace_period_minutes, is_overnight, has_break, require_break_punch, standard_work_hours, working_days, policy_id)
    VALUES
      (1, 'CA_HC',        'Ca Hành chính chuẩn', 080000, 173000, 120000, 133000, 5, 30, 8.00, 1.00, 1, 1, NULL, NULL, NULL, NULL, 5, 0, 1, 0, 8.00, '[1,2,3,4,5]', 1),
      (2, 'CA_LINH_HOAT', 'Ca Linh hoạt / Ca gãy',090000, 183000, 123000, 140000, 5, 30, 8.00, 1.00, 0, 1, NULL, NULL, NULL, NULL, 5, 0, 1, 0, 8.00, '[1,2,3,4,5]', 1),
      (3, 'CA_DEM',       'Ca Đêm vận hành NOC', 220000, 060000, NULL,   NULL,   5, 30, 8.00, 1.00, 0, 1, NULL, NULL, NULL, NULL, 5, 1, 0, 0, 8.00, '[1,2,3,4,5]', 1)
  `);

  const workingEmps = employees.filter((e) => !e.isResigned);
  const shiftOf = (e) => {
    if (e.deptId === 4 && e.id >= 62) return 3; // OPS ca đêm
    if (e.deptId === 2 && e.id % 4 === 0) return 2; // TECH ca linh hoạt
    if (e.deptId === 4 && e.id >= 58 && e.id < 62) return 2; // OPS ca gãy
    return 1;
  };

  await bulkInsert(
    "employee_shifts",
    ["employee_id", "shift_id", "effective_from"],
    workingEmps.map((e) => [e.id, shiftOf(e), "2026-01-01"]),
    100,
  );

  // Ủy quyền duyệt (Trưởng phòng TECH 3 -> Tech Lead 4, Trưởng phòng OPS 55 -> HR 74)
  await db.query(`
    INSERT INTO approval_delegations (delegator_id, delegate_id, scope, start_at, end_at, reason, is_active, created_by) VALUES
    (3,  4,  'LATE_EXPLANATION', '${prevMonthDay(1)} 00:00:00', '${currMonthDay(28)} 23:59:59', 'Ủy quyền duyệt giải trình đi muộn phòng Kỹ thuật', 1, 3),
    (55, 74, 'ALL_APPROVALS',    '${prevMonthDay(1)} 00:00:00', '${currMonthDay(28)} 23:59:59', 'Ủy quyền duyệt trong thời gian đi công tác',       1, 55)
  `);

  const getWorkdaysInMonth = (year, month, maxDay = 31) => {
    const days = [];
    const total = Math.min(maxDay, new Date(year, month, 0).getDate());
    for (let d = 1; d <= total; d++) {
      const dow = new Date(year, month - 1, d).getDay();
      if (dow !== 0 && dow !== 6) days.push(`${year}-${pad2(month)}-${pad2(d)}`);
    }
    return days;
  };
  const prevWorkdays = getWorkdaysInMonth(prevYear, prevMonthNum);
  const currWorkdays = getWorkdaysInMonth(currYear, currMonthNum, Math.max(now.getDate(), 4));
  const currentDay = currMonthDay(now.getDate());

  const attRows = [];
  const logRows = [];

  for (const e of workingEmps) {
    const sh = shiftOf(e);
    const isNight = sh === 3;
    const baseIn = isNight ? "22:00:00" : sh === 2 ? "08:58:00" : "07:57:00";
    const baseOut = isNight ? "06:00:00" : sh === 2 ? "18:32:00" : "17:32:00";

    // Tháng trước (22 ngày công)
    for (let idx = 0; idx < prevWorkdays.length; idx++) {
      const wd = prevWorkdays[idx];
      let status = "COMPLETED", lateMin = 0, earlyMin = 0, cIn = baseIn, cOut = baseOut;
      let wdVal = 1.0, paidL = 0, pen = 0, otH = 0, otR = 1.5, nH = isNight ? 8.0 : 0;

      if (e.id % 10 === 5 && idx === 2) { lateMin = 4; cIn = isNight ? "22:04:00" : "08:04:00"; } // ân hạn
      else if (e.id % 10 === 6 && idx === 4) { status = "LATE_OR_EARLY"; lateMin = 12; cIn = "08:12:00"; pen = 50000; }
      else if (e.id % 10 === 7 && idx === 6) { status = "LATE_OR_EARLY"; lateMin = 35; cIn = "08:35:00"; pen = 200000; }
      else if (e.id % 10 === 8 && idx === 8) { status = "LATE_OR_EARLY"; earlyMin = 20; cOut = "17:10:00"; }
      else if (e.id % 12 === 2 && idx === 10) { status = "ON_LEAVE"; cIn = null; cOut = null; wdVal = 0; paidL = 1.0; }
      else if (e.isShortTerm && idx === 12) { status = "ABSENT"; cIn = null; cOut = null; wdVal = 0; }
      else if (e.id % 9 === 4 && idx === 5) { otH = 2.0; otR = 1.5; cOut = "19:30:00"; }

      attRows.push([
        e.id, sh, wd, PREV_MONTH, cIn, cOut, "127.0.0.1", "127.0.0.1",
        lateMin, earlyMin, wdVal * 8, wdVal, paidL, wdVal + paidL,
        otH, otR, status, wdVal * 480, wdVal + paidL, wdVal + paidL, pen, nH,
      ]);

      if (idx === 0 && cIn) {
        logRows.push([e.id, `${wd} ${cIn}`, "CHECK_IN", "127.0.0.1", "Kiosk Lễ Tân Tầng 1", 1, 1, "127.0.0.1"]);
        logRows.push([e.id, `${wd} ${cOut || "17:30:00"}`, "CHECK_OUT", "127.0.0.1", "Kiosk Lễ Tân Tầng 1", 1, 1, "127.0.0.1"]);
      }
    }

    // Tháng hiện tại (đến hết ngày hôm qua, không seed dữ liệu chấm công hôm nay)
    for (let idx = 0; idx < currWorkdays.length; idx++) {
      const wd = currWorkdays[idx];
      if (wd >= currentDay) continue;
      let status = idx === currWorkdays.length - 1 && e.id % 5 === 0 ? "IN_PROGRESS" : "COMPLETED";
      let lateMin = 0, cIn = baseIn, cOut = status === "IN_PROGRESS" ? null : baseOut, pen = 0;
      if (idx === 0 && [5, 6, 7, 24, 32, 56].includes(e.id)) {
        status = "LATE_OR_EARLY"; lateMin = e.id % 2 === 0 ? 25 : 16; cIn = "08:25:00"; pen = 100000;
      } else if (idx === 0 && [8, 33, 57].includes(e.id)) {
        status = "MISSING_OUT"; cOut = null;
      }
      attRows.push([
        e.id, sh, wd, CURR_MONTH, cIn, cOut, "127.0.0.1", "127.0.0.1",
        lateMin, 0, 8.0, 1.0, 0, 1.0, 0, 1.5, status, 480, 1.0, 1.0, pen, isNight ? 8.0 : 0,
      ]);
    }
  }

  await bulkInsert(
    "attendances",
    [
      "employee_id", "shift_id", "work_date", "payroll_month_year", "check_in", "check_out", "check_in_ip", "check_out_ip",
      "late_minutes", "early_leave_minutes", "actual_work_hours", "base_workday", "paid_leave_workday", "total_workday",
      "approved_ot_hours", "ot_rate", "status", "net_work_minutes", "work_day", "final_workday", "penalty_amount", "night_hours",
    ],
    attRows,
    250,
  );
  await bulkInsert(
    "attendance_logs",
    ["employee_id", "scan_time", "scan_type", "ip_address", "device_info", "is_valid", "device_id", "client_ip"],
    logRows,
    200,
  );
  console.log(`✓ Đã bulk-insert ${attRows.length} dòng attendances & ${logRows.length} dòng attendance_logs.`);

  // Lấy ID attendance đại diện cho grace_usages & late_explanations
  const [sampleAtts] = await db.query(
    `SELECT id, employee_id, DATE_FORMAT(work_date,'%Y-%m-%d') AS wd, late_minutes, shift_id, payroll_month_year
     FROM attendances
     WHERE late_minutes > 0
     ORDER BY payroll_month_year DESC, id ASC
     LIMIT 20`,
  );
  const graceRow = sampleAtts.find((a) => Number(a.late_minutes) <= 5) || sampleAtts[0];
  if (graceRow) {
    await db.query(
      `INSERT INTO attendance_grace_usages (employee_id, attendance_id, work_date, late_minutes, grace_applied_minutes, cycle_month, shift_id, checkin_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [graceRow.employee_id, graceRow.id, graceRow.wd, graceRow.late_minutes, graceRow.late_minutes, graceRow.payroll_month_year, graceRow.shift_id, `${graceRow.wd} 08:04:00`],
    );
  }

  const lateTargets = sampleAtts.filter((a) => Number(a.late_minutes) >= 10).slice(0, 6);
  const dlFuture = fmtDateTime(new Date(Date.now() + 20 * 3600 * 1000));
  const dlPast26h = fmtDateTime(new Date(Date.now() - 26 * 3600 * 1000));
  const expRows = [];
  lateTargets.forEach((a, idx) => {
    const emp = employees.find((x) => x.id === Number(a.employee_id));
    const mgrId = DEPT_MGR[emp.deptId];
    const isPending = idx === 0;
    const isDelegated = idx === 1;
    const isOverdue24h = idx === 2;
    const isApproved = idx === 3;
    const isRejected = idx === 4;
    expRows.push([
      idx + 1, a.employee_id, a.id, a.wd, mgrId, isDelegated ? 4 : null,
      "08:00:00", "08:25:00", a.late_minutes,
      isPending ? null : isRejected ? "PERSONAL_ROUTINE" : "LEGITIMATE",
      isPending ? null : isRejected ? "Ngủ quên không báo trước" : "Xử lý công việc đột xuất / tắc đường có minh chứng",
      isApproved || isDelegated ? "https://jira.company.vn/INC-2026" : null,
      isPending ? "PENDING_SUBMIT" : idx === 5 ? "OVERDUE" : "SUBMITTED",
      dlFuture,
      isPending ? null : isOverdue24h ? dlPast26h : new Date(),
      isApproved ? "APPROVED" : isRejected ? "REJECTED" : "PENDING",
      isApproved || isRejected ? mgrId : null,
      isApproved || isRejected ? new Date() : null,
      isApproved ? "Trưởng phòng duyệt gỡ phạt" : isRejected ? "Không đủ căn cứ, giữ nguyên phạt" : null,
      isApproved || isRejected ? "RECORDED" : "PENDING_HR",
      isRejected ? "LEVEL_3_DISCIPLINARY" : isOverdue24h ? "LEVEL_2_ESCALATED" : "LEVEL_1_REMINDER",
      isOverdue24h ? new Date() : null,
      a.shift_id, a.payroll_month_year,
    ]);
  });
  await bulkInsert(
    "attendance_late_explanations",
    [
      "id", "employee_id", "attendance_id", "work_date", "approver_id", "delegated_approver_id",
      "scheduled_start_time", "actual_arrival_time", "late_minutes", "reason_category", "reason_detail",
      "evidence_url", "submission_status", "submit_deadline_at", "submitted_at",
      "approval_status", "approved_by", "approved_at", "approver_note", "hr_status",
      "escalation_level", "reminded_24h_at", "shift_id", "cycle_month",
    ],
    expRows,
  );
  await db.query(
    `INSERT INTO attendance_late_escalation_logs (explanation_id, employee_id, notified_to_id, trigger_type, escalation_level, note, attendance_id, monthly_late_count, consecutive_late_days) VALUES
     (1, ?, 3,  'MONTHLY_COUNT',    'LEVEL_1_REMINDER',     'Nhắc nhở đi muộn lần 1',         ?, 1, 1),
     (3, ?, 3,  'SLA_24H_REMINDER', 'LEVEL_2_ESCALATED',    'Cảnh báo đơn chờ duyệt quá 24h', ?, 3, 2),
     (5, ?, 74, 'MONTHLY_COUNT',    'LEVEL_3_DISCIPLINARY', 'Chuyển HR xử lý kỷ luật đi muộn',?, 5, 3)`,
    [expRows[0][1], expRows[0][2], expRows[2][1], expRows[2][2], expRows[4][1], expRows[4][2]],
  );

  // Quỹ phép năm (95 NV), Đơn nghỉ phép & Đơn OT đủ trạng thái ở cả 5 phòng
  await bulkInsert(
    "leave_balances",
    ["year", "employee_id", "annual_quota", "carried_over", "seniority_bonus", "used_days", "pending_days", "remaining_days"],
    workingEmps.map((e) => {
      const used = e.id % 4;
      const pend = e.id % 7 === 0 ? 1 : 0;
      return [currYear, e.id, 12, 2, 1, used, pend, 15 - used - pend];
    }),
    100,
  );
  await db.query(`
    INSERT INTO leave_requests (employee_id, work_date, leave_type, reason_category, paid_workday, reason, status, approved_by, approved_at) VALUES
    (6,  '${currMonthDay(4)}',  'FULL_DAY', 'ANNUAL_LEAVE', 1.00, 'Nghỉ phép năm việc gia đình', 'PENDING',  NULL, NULL),
    (32, '${prevWorkdays[10]}', 'FULL_DAY', 'ANNUAL_LEAVE', 1.00, 'Nghỉ phép năm có lương',      'APPROVED', 31,   NOW()),
    (56, '${currMonthDay(5)}',  'MORNING',  'SICK_LEAVE',   0.50, 'Đi khám sức khỏe định kỳ',    'APPROVED', 55,   NOW()),
    (81, '${currMonthDay(6)}',  'AFTERNOON','PERSONAL_EXEMPT',0.50,'Giải quyết thủ tục hành chính','PENDING', NULL, NULL),
    (91, '${prevWorkdays[12]}', 'FULL_DAY', 'UNPAID_LEAVE', 0.00, 'Xin nghỉ không lương đột xuất','REJECTED',87,   NOW())
  `);
  await db.query(`
    INSERT INTO overtime_requests (employee_id, work_date, start_time, end_time, requested_hours, actual_ot_hours, ot_type, ot_rate, reason, status, approved_by, approved_at, reject_reason) VALUES
    (4,  '${prevWorkdays[5]}', '17:30:00', '19:30:00', 2.00, 2.00, 'WEEKDAY', 1.50, 'Triển khai release sản phẩm',     'APPROVED', 3,    NOW(), NULL),
    (5,  '${currMonthDay(2)}', '18:00:00', '21:00:00', 3.00, NULL, 'WEEKDAY', 1.50, 'Tối ưu hiệu năng truy vấn',       'PENDING',  NULL, NULL,  NULL),
    (56, '${prevMonthDay(15)}','09:00:00', '13:00:00', 4.00, 4.00, 'WEEKEND', 2.00, 'Trực vận hành sự kiện cuối tuần', 'APPROVED', 55,   NOW(), NULL),
    (32, '${currMonthDay(3)}', '18:00:00', '20:00:00', 2.00, NULL, 'HOLIDAY', 3.00, 'Chạy sự kiện bán hàng ngoài giờ', 'REJECTED', 31,   NOW(), 'Chưa có kế hoạch duyệt trước')
  `);

  // 8. KHEN THƯỞNG / KỶ LUẬT, CHỐT CÔNG THÁNG & BẢNG LƯƠNG THẬT (95 NV × 2 THÁNG = 190 BẢN GHI)
  await db.query(`
    INSERT INTO rewards_disciplines (decision_code, employee_id, record_type, title, reason, amount, applied_month, decision_date, status) VALUES
    ('KT-2026-001', 4,  'REWARD',     'Khen thưởng sáng kiến tối ưu hiệu năng',  'Giảm 40% độ trễ API',                   3000000, '${PREV_MONTH}', '${prevMonthDay(25)}', 'APPROVED'),
    ('KT-2026-002', 31, 'REWARD',     'Thưởng vượt chỉ tiêu doanh số quý',       'Hoàn thành 120% doanh thu B2B',         5000000, '${PREV_MONTH}', '${prevMonthDay(26)}', 'APPROVED'),
    ('KL-2026-001', 7,  'DISCIPLINE', 'Kỷ luật cảnh cáo nặng vi phạm quy trình', 'Triển khai production không review',    1500000, '${CURR_MONTH}', '${TODAY_STR}',        'APPROVED'),
    ('KL-2026-002', 51, 'DISCIPLINE', 'Nhắc nhở nghỉ không phép',                'Nghỉ không phép 1 ngày không báo trước', 300000, '${PREV_MONTH}', '${prevMonthDay(20)}', 'APPROVED')
  `);

  const lawConfig = resolveDefaultLawConfig(`${CURR_MONTH}-01`);
  const tsRows = [];
  const calcCache = [];

  for (const month of [PREV_MONTH, CURR_MONTH]) {
    const isPrev = month === PREV_MONTH;
    workingEmps.forEach((e, idx) => {
      const isOfficial = !e.isProbation && !e.isShortTerm;
      const standardDays = 22;
      const actualWorkDays = isPrev && e.isShortTerm ? 21 : 22;
      const paidLeaveDays = 0;
      const unpaidLeaveDays = isPrev && e.isShortTerm ? 1 : 0;
      const totalPayableDays = actualWorkDays + paidLeaveDays;
      const ot150 = e.id % 9 === 4 ? 8 : 0;
      const ot200 = e.id % 11 === 6 ? 4 : 0;
      const nightHours = shiftOf(e) === 3 ? 16 : 0;
      const latePenalty = e.id % 10 === 7 ? 200000 : e.id % 10 === 6 ? 50000 : 0;

      const calc = buildPayrollCalculation(
        {
          law_config: lawConfig,
          payroll_month: month,
          insurance_region: "I",
          standard_days: standardDays,
          total_payable_days: totalPayableDays,
          contract_type: isOfficial ? "OFFICIAL" : e.contractType,
          contract: { contract_type: e.contractType, start_date: e.contractStart, end_date: e.contractEnd },
          base_salary: e.baseSalary,
          insurance_salary: e.insSalary,
          meal_cash_allowance: e.mealAllow,
          fuel_allowance: e.fuelAllow,
          dependents_count: e.depCount,
          ot_hours_150: ot150,
          ot_hours_200: ot200,
          night_hours: nightHours,
          late_penalty: latePenalty,
        },
        { actualWorkdays: actualWorkDays },
      );

      // Tháng hiện tại: ~50 CONFIRMED, ~35 PENDING, ~10 DISPUTED
      const confirmStatus = isPrev
        ? "CONFIRMED"
        : idx < 50
          ? "CONFIRMED"
          : idx < 85
            ? "PENDING"
            : "DISPUTED";
      const disputeNote = confirmStatus === "DISPUTED" ? "Khiếu nại thiếu 1 lượt chấm công ra đầu tháng" : null;

      tsRows.push([
        month, e.id, standardDays, actualWorkDays, paidLeaveDays, unpaidLeaveDays, totalPayableDays,
        latePenalty > 0 ? 1 : 0, latePenalty > 0 ? 25 : 0, ot150, ot200, 0,
        isPrev ? "LOCKED" : "OPEN", isPrev ? 88 : null, isPrev ? new Date() : null,
        latePenalty, confirmStatus, confirmStatus === "CONFIRMED" ? new Date() : null, disputeNote,
        calc.result.estimated_net_salary, JSON.stringify(calc.breakdown), nightHours,
      ]);
      calcCache.push({ month, isPrev, e, calc, idx });
    });
  }

  await bulkInsert(
    "monthly_timesheets",
    [
      "month_year", "employee_id", "standard_days", "actual_work_days", "paid_leave_days", "unpaid_leave_days", "total_payable_days",
      "late_count", "total_late_minutes", "ot_hours_150", "ot_hours_200", "ot_hours_300",
      "status", "locked_by", "locked_at",
      "total_late_penalty", "confirm_status", "confirmed_at", "dispute_note",
      "estimated_net_salary", "salary_breakdown_json", "night_hours",
    ],
    tsRows,
    100,
  );

  const [tsDbRows] = await db.query("SELECT id, month_year, employee_id FROM monthly_timesheets");
  const tsIdMap = new Map(tsDbRows.map((r) => [`${r.month_year}_${r.employee_id}`, Number(r.id)]));

  const snapRows = calcCache.map(({ month, e, calc }) => [
    e.id, month, tsIdMap.get(`${month}_${e.id}`),
    JSON.stringify({ base_salary: e.baseSalary, insurance_salary: e.insSalary, dependents_count: e.depCount }),
    JSON.stringify(lawConfig),
    JSON.stringify(calc.breakdown),
    JSON.stringify(calc.output),
    88, // CB_PAYROLL
  ]);
  await bulkInsert(
    "payroll_calculation_snapshots",
    ["employee_id", "month_year", "timesheet_id", "input_json", "law_config_json", "breakdown_json", "output_json", "created_by"],
    snapRows,
    100,
  );

  const [snapDbRows] = await db.query("SELECT id, month_year, employee_id FROM payroll_calculation_snapshots");
  const snapIdMap = new Map(snapDbRows.map((r) => [`${r.month_year}_${r.employee_id}`, Number(r.id)]));

  const payRows = calcCache.map(({ month, isPrev, e, calc, idx }) => {
    const status = isPrev ? "PAID" : idx < 30 ? "PUBLISHED" : "DRAFT_IMPORTED";
    return [
      e.id, tsIdMap.get(`${month}_${e.id}`), month,
      calc.result.workday_salary, calc.result.ot_pay_total, calc.result.gross_salary,
      calc.result.social_insurance, calc.result.health_insurance, calc.result.unemployment_insurance,
      calc.result.personal_income_tax, calc.result.late_penalty, calc.result.estimated_net_salary,
      "VN_ENGINE", JSON.stringify(calc.result), snapIdMap.get(`${month}_${e.id}`), lawConfig.effectiveFrom,
      status, status !== "DRAFT_IMPORTED" ? new Date() : null,
      calc.result.ot_non_tax, calc.result.taxable_income, calc.result.assessable_income,
    ];
  });
  await bulkInsert(
    "payroll_records",
    [
      "employee_id", "timesheet_id", "month_year", "workday_salary", "ot_pay_total", "gross_salary",
      "social_insurance", "health_insurance", "unemployment_insurance", "personal_income_tax", "late_penalty", "net_salary",
      "source", "raw_payload_json", "snapshot_id", "law_effective_from", "status", "published_at",
      "ot_non_tax", "taxable_income", "assessable_income",
    ],
    payRows,
    100,
  );
  await db.query(`INSERT INTO batch_action_locks (month_year, action_type, request_id, locked_by, locked_at, expires_at) VALUES (?, 'PAYROLL_CALC', ?, 88, DATE_SUB(NOW(), INTERVAL 2 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR))`, [PREV_MONTH, crypto.randomUUID()]);
  console.log(`✓ Đã bulk-insert ${tsRows.length} timesheets & ${payRows.length} payroll_records (tháng trước PAID, tháng này DRAFT/PUBLISHED).`);

  // 9. DỰ ÁN/TASK, ĐÁNH GIÁ ANTI-GAMING (2 KỲ) & THÔNG BÁO
  await db.query(`
    INSERT INTO projects (id, project_code, name, department_id, owner_id, start_date, end_date, status, description) VALUES
    (1, 'PRJ-TECH-2026', 'Nền tảng HRM & Anti-Gaming Evaluation', 2, 3,  '2026-07-01', '2026-12-31', 'ACTIVE',    'Dự án công nghệ trọng điểm'),
    (2, 'PRJ-SALE-2026', 'Mở rộng Khách hàng Doanh nghiệp Q4',   3, 31, '2026-10-01', '2026-12-31', 'ACTIVE',    'Tăng trưởng doanh thu B2B'),
    (3, 'PRJ-OPS-2026',  'Tối ưu SLA Vận hành & CSKH 24/7',      4, 55, '2026-08-01', '2026-12-31', 'ACTIVE',    'Nâng cao CSAT lên 95%'),
    (4, 'PRJ-HR-2026',   'Chuẩn hóa Quy trình ISO Nhân sự',      5, 73, '2026-04-01', '2026-09-30', 'COMPLETED', 'Đã nghiệm thu Quý 3'),
    (5, 'PRJ-FIN-2026',  'Tự động hóa Đối chiếu Thuế & Lương',   6, 87, '2026-10-01', '2026-12-31', 'PLANNING',  'Kế hoạch tích hợp kế toán')
  `);
  await db.query(`
    INSERT INTO project_tasks (project_id, task_code, title, assignee_id, difficulty_points, original_due_date, current_due_date, rework_count, status, verified_by, verified_at) VALUES
    (1, 'TECH-101', 'Engine tính lương 7 bậc chuẩn luật VN',  4,  8, '${prevMonthDay(15)}', '${prevMonthDay(15)}', 0, 'VERIFIED_DONE', 3,  '${prevMonthDay(14)} 16:00:00'),
    (1, 'TECH-102', 'Anti-Gaming Evaluation Engine',          4,  8, '${prevMonthDay(25)}', '${prevMonthDay(25)}', 0, 'VERIFIED_DONE', 3,  '${prevMonthDay(24)} 17:00:00'),
    (1, 'TECH-103', 'RBAC Scope Filter & Audit Logs',         5,  5, '${prevMonthDay(20)}', '${prevMonthDay(20)}', 0, 'VERIFIED_DONE', 3,  '${prevMonthDay(19)} 15:00:00'),
    (1, 'TECH-104', 'Refactor đồng bộ Google Sheets',         7,  3, '${prevMonthDay(18)}', '${prevMonthDay(26)}', 2, 'VERIFIED_DONE', 3,  '${prevMonthDay(25)} 18:00:00'),
    (1, 'TECH-105', 'Viết test tự động giải trình đi muộn',   24, 2, '${currMonthDay(15)}', '${currMonthDay(15)}', 0, 'IN_REVIEW',     NULL, NULL),
    (2, 'SALE-201', 'Chốt hợp đồng chuỗi bán lẻ miền Bắc',    32, 5, '${currMonthDay(18)}', '${currMonthDay(18)}', 0, 'IN_PROGRESS',   NULL, NULL),
    (3, 'OPS-301',  'Giảm thời gian phản hồi ticket < 15p',   56, 3, '${currMonthDay(20)}', '${currMonthDay(20)}', 1, 'BLOCKED',       NULL, NULL),
    (5, 'FIN-501',  'Chuẩn hóa mẫu quyết toán thuế TNCN',     88, 5, '${currMonthDay(22)}', '${currMonthDay(22)}', 0, 'TODO',          NULL, NULL)
  `);

  await db.query(`
    INSERT INTO evaluation_templates (id, template_code, name, department_id, hard_gate_min_discipline, evidence_score_threshold, is_locked, is_active, created_by) VALUES
    (1, 'TPL_TECH_2026', 'Khung đánh giá Khối Kỹ thuật 2026',  2, 75.00, 85.00, 1, 1, 74),
    (2, 'TPL_SALE_2026', 'Khung đánh giá Khối Kinh doanh 2026',3, 75.00, 85.00, 0, 1, 74),
    (3, 'TPL_GEN_2026',  'Khung đánh giá Khối Vận hành/HC/TC', NULL, 75.00, 85.00, 1, 1, 74)
  `);
  await db.query(`
    INSERT INTO evaluation_template_weights (template_id, pillar_type, weight_percent) VALUES
    (1,'BAU',20),(1,'PROJECT_OKR',40),(1,'BUSINESS_OUTPUT',10),(1,'DISCIPLINE',15),(1,'COMPETENCY',15),
    (2,'BAU',15),(2,'PROJECT_OKR',15),(2,'BUSINESS_OUTPUT',45),(2,'DISCIPLINE',10),(2,'COMPETENCY',15),
    (3,'BAU',35),(3,'PROJECT_OKR',20),(3,'BUSINESS_OUTPUT',15),(3,'DISCIPLINE',15),(3,'COMPETENCY',15)
  `);
  await db.query(`
    INSERT INTO evaluation_cycles (id, cycle_code, name, cycle_type, start_date, end_date, status, created_by, finalized_by, finalized_at) VALUES
    (1, 'EVAL-2026-Q3', 'Kỳ đánh giá Quý 3/2026 (Đã chốt sổ)', 'QUARTERLY', '2026-07-01', '2026-09-30', 'FINALIZED',   74, 2, '2026-10-05 17:00:00'),
    (2, 'EVAL-2026-Q4', 'Kỳ đánh giá Quý 4/2026 (Đang mở)',    'QUARTERLY', '${prevMonthDay(1)}', '${currMonthDay(31)}', 'CALIBRATION', 74, NULL, NULL)
  `);
  await db.query(`
    INSERT INTO evaluation_department_kpis (cycle_id, department_id, kpi_target_percent, kpi_achieved_percent, note, updated_by) VALUES
    (2, 2, 100, 92, 'Hoàn thành xuất sắc dự án Q4', 74),
    (2, 3, 100, 75, 'Chỉ đạt 75% doanh thu (mốc soi cờ lạm phát)', 74),
    (2, 4, 100, 90, 'Đạt SLA vận hành', 74),
    (2, 5, 100, 91, 'Đạt chỉ tiêu HC-NS', 74),
    (2, 6, 100, 93, 'Hoàn thành chốt sổ tài chính', 74)
  `);

  // Tạo phiếu đánh giá Q3 (FINALIZED với snapshot_json bất biến) cho ứng viên thăng chức (4, 5) & Q4 cho 95 NV (bulk)
  const evalRecRows = [];
  for (const empId of [4, 5]) {
    const snap = JSON.stringify({ finalized_at: "2026-10-05T10:00:00.000Z", finalized_by: 2, score: 92, grade: "S" });
    evalRecRows.push([
      1, empId, 2, employees[empId - 1].posId, 1, 3, "FINALIZED",
      90, 94, 88, 100, 92, 91, 92, 92, 92, "S", null, null, JSON.stringify([]), snap, 1,
    ]);
  }
  for (const e of workingEmps) {
    const tplId = e.deptId === 2 ? 1 : e.deptId === 3 ? 2 : 3;
    const isHardGate = e.id === 7; // kỷ luật nặng -> khóa trần B
    const isBlind = e.id === 5; // SELF_SUBMITTED cho Manager test Blind Review
    const isInflated = e.deptId === 3; // SALES KPI 75% vs TB 92 -> cờ DEPT_SCORE_INFLATION
    const status = isBlind ? "SELF_SUBMITTED" : e.id === 24 ? "GOAL_LOCKED" : "MANAGER_DRAFT";
    const disc = isHardGate ? 65 : 100;
    const raw = isBlind ? 0 : e.id === 4 ? 93 : isInflated ? 92 : isHardGate ? 89 : 84;
    const grade = isBlind ? null : isHardGate ? "B" : raw >= 90 ? "S" : "A";
    const flags = isInflated
      ? [{ code: "DEPT_SCORE_INFLATION", severity: "HIGH", message: "Điểm TB phòng (92) cao hơn KPI phòng (75%) vượt quá 15 điểm" }]
      : isHardGate
        ? [{ code: "HIGH_GRADE_HIGH_REWORK", severity: "HIGH", message: "Tỷ lệ làm lại (rework) dự án > 25%" }]
        : [];
    evalRecRows.push([
      2, e.id, e.deptId, e.posId, tplId, e.managerId, status,
      isBlind ? 0 : 88, isBlind ? 0 : 90, isBlind ? 0 : 86, disc, isBlind ? 0 : 88,
      89, isBlind ? null : raw, raw, e.id === 32 ? 85 : null, grade,
      isHardGate ? "B" : null,
      isHardGate ? "Điểm Kỷ luật (65) dưới ngưỡng tối thiểu (75) và có biên bản kỷ luật nặng" : null,
      JSON.stringify(flags), null, 0,
    ]);
  }
  await bulkInsert(
    "evaluation_records",
    [
      "cycle_id", "employee_id", "department_id", "position_id", "template_id", "reviewer_id", "status",
      "bau_score", "project_okr_score", "business_output_score", "discipline_score", "competency_score",
      "self_total_score", "manager_total_score", "raw_total_score", "calibrated_score", "final_grade",
      "hard_gate_capped_grade", "hard_gate_reason", "anomaly_flags", "snapshot_json", "is_payout_locked",
    ],
    evalRecRows,
    100,
  );

  const [q4Recs] = await db.query("SELECT id, employee_id, discipline_score, status FROM evaluation_records WHERE cycle_id = 2");
  const q4Map = new Map(q4Recs.map((r) => [Number(r.employee_id), Number(r.id)]));
  const evalItemRows = [];
  for (const r of q4Recs) {
    const ev = JSON.stringify([`https://jira.company.vn/browse/EV-${r.employee_id}`]);
    const isBlind = r.status === "SELF_SUBMITTED";
    evalItemRows.push([r.id, "BAU", "Hoàn thành vận hành định kỳ đúng SLA", 1.0, 88, isBlind ? null : 88, ev, 0]);
    evalItemRows.push([r.id, "PROJECT_OKR", "Hoàn thành mục tiêu dự án Q4", 1.1, 90, isBlind ? null : 92, ev, 0]);
    evalItemRows.push([r.id, "COMPETENCY", "Năng lực cốt lõi BARS & Sáng kiến", 1.0, 88, isBlind ? null : 88, ev, 0]);
    evalItemRows.push([r.id, "DISCIPLINE", "Kỷ luật & Chuyên cần (Hệ thống Read-only)", 1.0, r.discipline_score, r.discipline_score, null, 1]);
  }
  await bulkInsert(
    "evaluation_items",
    ["record_id", "pillar_type", "title", "difficulty_weight", "self_score", "manager_score", "evidence_urls", "is_system_pulled"],
    evalItemRows,
    200,
  );

  // Calibration log (>= 50 ký tự, bởi DIRECTOR=2), Goal unlock log, 360° (>= 4 lượt cho NV0004), Promotion nominations
  await db.query(
    `INSERT INTO evaluation_calibration_logs (record_id, actor_id, old_score, new_score, old_grade, new_grade, reason)
     VALUES (?, 2, 92.00, 85.00, 'S', 'A', 'Hội đồng hiệu chuẩn điều chỉnh giảm nhẹ điểm NV0032 do KPI chung toàn Phòng Kinh doanh chỉ đạt 75% kế hoạch Quý 4.')`,
    [q4Map.get(32)],
  );
  await db.query(
    `INSERT INTO evaluation_goal_unlock_logs (record_id, requested_by, reason, status)
     VALUES (?, 24, 'Xin mở khóa bổ sung mục tiêu kiểm thử tự động mới được giao trong kỳ thử việc.', 'PENDING')`,
    [q4Map.get(24)],
  );
  await db.query(`
    INSERT INTO evaluation_360_feedback (cycle_id, target_employee_id, giver_employee_id, feedback_type, reference_task_code, score, comment, is_verified) VALUES
    (2, 4, 3,  'LEADERSHIP_READINESS', 'TECH-101', 93, 'Dẫn dắt kiến trúc và hỗ trợ team rất tốt', 1),
    (2, 4, 5,  'PEER_RECOGNITION',     'TECH-102', 95, 'Review code kỹ lưỡng, mentoring tận tâm', 1),
    (2, 4, 6,  'LEADERSHIP_READINESS', 'TECH-102', 90, 'Phân bổ công việc công bằng, minh bạch', 1),
    (2, 4, 74, 'LEADERSHIP_READINESS', 'TECH-101', 91, 'Phối hợp xuất sắc với HR trong chuyển đổi số', 1),
    (2, 5, 4,  'PEER_RECOGNITION',     'TECH-103', 88, 'Hoàn thành tốt phân hệ RBAC', 1),
    (2, 5, 6,  'SLA_ISSUE',            'TECH-103', 79, 'Cần cập nhật tài liệu sớm hơn', 1)
  `);
  await db.query(`
    INSERT INTO promotion_nominations (employee_id, cycle_id, current_position_id, target_position, consecutive_high_periods, board_review_score, acting_start_date, acting_end_date, status, decision_note, nominated_by) VALUES
    (4, 2, 4, 'Engineering Manager',      2, 92.00, '${currMonthDay(1)}', '2027-02-28', 'ACTING_TRIAL', 'Đủ 2 kỳ S/A liên tiếp, 360° lãnh đạo đạt 92.25đ (4 lượt)', 3),
    (5, 2, 5, 'Senior Software Engineer', 2, NULL,  NULL,                 NULL,         'ELIGIBLE',     'Đạt chuẩn chuyên môn, chờ Hội đồng xét duyệt', 3)
  `);

  // Thông báo (đã đọc & chưa đọc cho 95 NV đang làm)
  const notifRows = [];
  for (const e of workingEmps) {
    notifRows.push([
      e.id, e.id, "PAYROLL_PAID", "INDIVIDUAL", `Đã chi trả lương tháng ${PREV_MONTH}`,
      `Phiếu lương tháng ${PREV_MONTH} đã được chi trả.`, "Kiểm tra chi tiết phiếu lương và thuế TNCN tại Lương của tôi.",
      "PAYROLL", e.id, `PAYROLL_PAID_${PREV_MONTH}_${e.id}`, 1, "MEDIUM", 2, "INBOX_ONLY", "#/phieu-luong", "Xem phiếu lương",
    ]);
    notifRows.push([
      e.id, e.id, "EVALUATION_OPEN", "INDIVIDUAL", "Kỳ đánh giá Quý 4/2026 đang mở",
      "Hoàn tất tự đánh giá kèm link bằng chứng.", "Mục chấm >= 85 điểm bắt buộc đính kèm bằng chứng.",
      "EVALUATION", q4Map.get(e.id) || 1, `EVAL_Q4_${e.id}`, 0, "HIGH", 1, "TOAST", "#/danh-gia", "Mở đánh giá",
    ]);
  }
  await bulkInsert(
    "notifications",
    [
      "recipient_user_id", "recipient_employee_id", "type", "audience_scope", "title", "message", "body",
      "target_type", "target_id", "event_key", "is_read", "priority", "priority_rank", "display_mode", "action_url", "action_label",
    ],
    notifRows,
    200,
  );

  // =========================================================================
  // GIAI ĐOẠN 3: KIỂM CHỨNG SQL THẬT 100% TRÊN DATABASE
  // =========================================================================
  console.log(`\n=== HOÀN TẤT NẠP TRONG ${((Date.now() - t0) / 1000).toFixed(1)}s — BẮT ĐẦU SQL KIỂM CHỨNG ===`);

  const [[empTotal]] = await db.query("SELECT COUNT(*) AS c FROM employees");
  const [adminCheck] = await db.query("SELECT u.role_id, e.employee_code, e.email FROM users u JOIN employees e ON e.id = u.employee_id WHERE u.role_id IN ('SUPER_ADMIN','DIRECTOR') ORDER BY u.id");
  console.log("\n=== 1. KIỂM TRA TÀI KHOẢN ĐẶC BIỆT & TỔNG NHÂN VIÊN ===");
  console.log(`  Tổng nhân viên (employees): ${empTotal.c} (Bắt buộc = 100)`);
  console.log(`  SUPER_ADMIN & DIRECTOR:`, JSON.stringify(adminCheck));

  const [roleStats] = await db.query(`
    SELECT r.id AS role_code, r.data_scope,
           (SELECT COUNT(*) FROM role_permissions rp WHERE rp.role_id = r.id) AS total_permissions_granted,
           (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS total_users
    FROM roles r ORDER BY r.id
  `);
  console.log("\n=== 2. BẢNG PHÂN QUYỀN RBAC & SỐ LƯỢNG USER THEO ROLE ===");
  for (const r of roleStats) {
    console.log(`  ${r.role_code.padEnd(14)} | scope=${r.data_scope.padEnd(10)} | perms=${String(r.total_permissions_granted).padEnd(3)} | users=${r.total_users}`);
  }

  const [deptStats] = await db.query(`
    SELECT d.department_code, d.name, COUNT(e.id) AS cnt
    FROM departments d LEFT JOIN employees e ON e.department_id = d.id
    GROUP BY d.id, d.department_code, d.name ORDER BY d.id
  `);
  console.log("\n=== 3. PHÂN BỔ 100 NHÂN VIÊN THEO 6 PHÒNG BAN ===");
  for (const d of deptStats) {
    console.log(`  ${d.department_code.padEnd(8)} | ${d.name.padEnd(28)} | ${d.cnt}`);
  }

  const [empCols] = await db.query("DESCRIBE employees");
  const nullExprs = empCols.map((c) => `SUM(CASE WHEN \`${c.Field}\` IS NULL THEN 1 ELSE 0 END) AS \`${c.Field}\``);
  const [[nullCounts]] = await db.query(`SELECT ${nullExprs.join(", ")} FROM employees`);
  const ALLOWED_NULLS = new Set(["resign_date", "face_descriptor", "face_enrolled_at", "face_reset_by", "face_reset_at", "face_reset_reason"]);
  const badNulls = [];
  console.log("\n=== 4. KIỂM TRA NULL TRÊN 40 CỘT BẢNG EMPLOYEES ===");
  for (const c of empCols) {
    const n = Number(nullCounts[c.Field] || 0);
    if (n > 0 && !ALLOWED_NULLS.has(c.Field)) badNulls.push(`${c.Field}=${n}`);
    if (n > 0) console.log(`  ${c.Field.padEnd(26)} | NULL: ${n}/100`);
  }
  console.log(`  Các cột hồ sơ còn lại (${empCols.length - ALLOWED_NULLS.size} cột): NULL = 0/100`);

  const [[faceCheck]] = await db.query("SELECT COUNT(*) AS c FROM employees WHERE face_descriptor IS NOT NULL OR face_status <> 'UNREGISTERED' OR face_enrolled_at IS NOT NULL");
  console.log(`\n=== 5. XÁC NHẬN FACE-ID ===\n  Số nhân viên đã kích hoạt FaceID: ${faceCheck.c} (Bắt buộc = 0)`);

  console.log("\n=== 6. KIỂM KÊ 100% BẢNG (66 BẢNG) ===");
  const emptyTables = [];
  for (const tbl of allTables) {
    const [[row]] = await db.query(`SELECT COUNT(*) AS c FROM \`${tbl}\``);
    const cnt = Number(row.c);
    if (cnt === 0) emptyTables.push(tbl);
    console.log(`  ${tbl.padEnd(42)} | ${cnt}`);
  }

  const [[adminUser]] = await db.query("SELECT u.password_hash FROM users u JOIN employees e ON e.id = u.employee_id WHERE e.email = 'admin@gmail.com'");
  const adminOk = await bcrypt.compare(DEFAULT_PASSWORD, adminUser.password_hash);
  console.log(`\n=== 7. VERIFY LOGIN admin@gmail.com / 123456 ===\n  bcrypt.compare = ${adminOk}`);

  if (Number(empTotal.c) !== 100) throw new Error(`Tổng nhân viên = ${empTotal.c} !== 100`);
  if (Number(faceCheck.c) !== 0) throw new Error(`FaceID = ${faceCheck.c} !== 0`);
  if (badNulls.length) throw new Error(`Còn cột hồ sơ NULL: ${badNulls.join(", ")}`);
  if (emptyTables.length) throw new Error(`Còn bảng trống: ${emptyTables.join(", ")}`);

  console.log("\n✅ PASS 100%: 100 nhân viên, 1 SUPER_ADMIN (admin@gmail.com), 1 DIRECTOR, 66/66 bảng phủ kín, 0% FaceID, 0 cột hồ sơ NULL!");
  await db.end();
};

run().catch((err) => {
  console.error("❌ LỖI RESET & SEED 100 NHÂN VIÊN:", err);
  process.exit(1);
});
