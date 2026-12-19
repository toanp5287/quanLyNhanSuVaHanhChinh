import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import {
  AlignmentType,
  BorderStyle,
  Document as DocxDocument,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { db } from "../../config/database.js";
import { getContractAccessContext } from "./contracts.service.js";
import { buildFileName, validateGeneratedFile } from "../documents/documentRendering.service.js";

const __exportFilename = fileURLToPath(import.meta.url);
const __exportDirname = path.dirname(__exportFilename);
const UPLOADS_ROOT = path.resolve(__exportDirname, "../../../../uploads");
const PROJECT_ROOT = path.resolve(__exportDirname, "../../../..");

const parseSignatureDataUrl = (rawData) => {
  const value = String(rawData || "").trim();
  const match = value.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const kind = match[1].toLowerCase() === "png" ? "png" : "jpg";
  const buffer = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (!buffer.length) return null;
  return {
    buffer,
    type: kind,
    mimeType: kind === "png" ? "image/png" : "image/jpeg",
    dataUrl: `data:${kind === "png" ? "image/png" : "image/jpeg"};base64,${buffer.toString("base64")}`,
  };
};

const readSignatureImageFromPath = (rawPath) => {
  const value = String(rawPath || "").trim();
  if (!value || !/\.(png|jpe?g)$/i.test(value)) return null;
  const normalized = value.replace(/\\/g, "/").replace(/^\/+/, "");
  const candidates = [
    path.isAbsolute(value) ? value : null,
    path.join(UPLOADS_ROOT, normalized.replace(/^uploads\//i, "")),
    path.join(PROJECT_ROOT, normalized),
  ].filter(Boolean);
  for (const filePath of candidates) {
    try {
      if (!existsSync(filePath)) continue;
      const buffer = readFileSync(filePath);
      if (!buffer.length) continue;
      const kind = /\.png$/i.test(filePath) ? "png" : "jpg";
      const mimeType = kind === "png" ? "image/png" : "image/jpeg";
      return {
        buffer,
        type: kind,
        mimeType,
        dataUrl: `data:${mimeType};base64,${buffer.toString("base64")}`,
      };
    } catch {
      // try next candidate
    }
  }
  return null;
};

const safeParseJson = (raw) => {
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const FONT_NAME = "Times New Roman";
const FONT_SIZE_BODY = 26; // 13pt in half-points
const FONT_SIZE_SMALL = 24; // 12pt
const FONT_SIZE_TITLE = 30; // 15pt
const PAGE_WIDTH_TWIP = 11906; // A4 210mm
const PAGE_HEIGHT_TWIP = 16838; // A4 297mm
const MM_TO_TWIP = 56.6929133858;

const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

const CONTRACT_TYPE_INFO = {
  PROBATION: {
    title: "HỢP ĐỒNG THỬ VIỆC",
    label: "Hợp đồng thử việc",
    isIndefinite: false,
  },
  INTERNSHIP: {
    title: "HỢP ĐỒNG THỰC TẬP",
    label: "Hợp đồng thực tập",
    isIndefinite: false,
  },
  FIXED_TERM: {
    title: "HỢP ĐỒNG LAO ĐỘNG",
    label: "Hợp đồng lao động xác định thời hạn",
    isIndefinite: false,
  },
  FIXED_TERM_1Y: {
    title: "HỢP ĐỒNG LAO ĐỘNG",
    label: "Hợp đồng lao động xác định thời hạn 12 tháng",
    isIndefinite: false,
  },
  FIXED_TERM_2Y: {
    title: "HỢP ĐỒNG LAO ĐỘNG",
    label: "Hợp đồng lao động xác định thời hạn 24 tháng",
    isIndefinite: false,
  },
  FIXED_TERM_3Y: {
    title: "HỢP ĐỒNG LAO ĐỘNG",
    label: "Hợp đồng lao động xác định thời hạn 36 tháng",
    isIndefinite: false,
  },
  INDEFINITE: {
    title: "HỢP ĐỒNG LAO ĐỘNG",
    label: "Hợp đồng lao động không xác định thời hạn",
    isIndefinite: true,
  },
};

const GENDER_LABELS = {
  MALE: "Nam",
  FEMALE: "Nữ",
  OTHER: "Khác",
  NAM: "Nam",
  NU: "Nữ",
  "NỮ": "Nữ",
};

const normalizeText = (value) => String(value ?? "").trim();

const formatDateVn = (value) => {
  const raw = normalizeText(value);
  if (!raw) return "................................";
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  return raw;
};

const formatDateLongVn = (value) => {
  const raw = normalizeText(value);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `ngày ${match[3]} tháng ${match[2]} năm ${match[1]}`;
  }
  const now = new Date();
  const d = String(now.getDate()).padStart(2, "0");
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `ngày ${d} tháng ${m} năm ${now.getFullYear()}`;
};

const formatCurrencyVn = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return `${Math.round(num).toLocaleString("vi-VN")} VNĐ`;
};

const DIGITS_VN = [
  "không",
  "một",
  "hai",
  "ba",
  "bốn",
  "năm",
  "sáu",
  "bảy",
  "tám",
  "chín",
];

const readThreeDigitsVn = (num, showZeroHundred) => {
  const hundred = Math.floor(num / 100);
  const ten = Math.floor((num % 100) / 10);
  const unit = num % 10;
  const parts = [];

  if (hundred > 0 || showZeroHundred) {
    parts.push(`${DIGITS_VN[hundred]} trăm`);
  }
  if (ten > 1) {
    parts.push(`${DIGITS_VN[ten]} mươi`);
    if (unit === 1) parts.push("mốt");
    else if (unit === 4) parts.push("tư");
    else if (unit === 5) parts.push("lăm");
    else if (unit > 0) parts.push(DIGITS_VN[unit]);
  } else if (ten === 1) {
    parts.push("mười");
    if (unit === 5) parts.push("lăm");
    else if (unit > 0) parts.push(DIGITS_VN[unit]);
  } else if (unit > 0) {
    if (hundred > 0 || showZeroHundred) parts.push("linh");
    parts.push(DIGITS_VN[unit]);
  }
  return parts.join(" ").trim();
};

export const moneyToVietnameseWords = (value) => {
  const amount = Math.round(Number(value));
  if (!Number.isFinite(amount) || amount < 0) return "";
  if (amount === 0) return "Không đồng";

  const units = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ"];
  const groups = [];
  let remaining = amount;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const words = [];
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const groupVal = groups[i];
    if (groupVal === 0) continue;
    const showZeroHundred = i < groups.length - 1;
    const chunk = readThreeDigitsVn(groupVal, showZeroHundred);
    if (chunk) {
      words.push(units[i] ? `${chunk} ${units[i]}` : chunk);
    }
  }

  const sentence = `${words.join(" ").trim()} đồng chẵn`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
};

const formatGenderVn = (value) => {
  const key = normalizeText(value).toUpperCase();
  return GENDER_LABELS[key] || normalizeText(value) || "Chưa cập nhật";
};

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (ch) => {
    const map = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[ch];
  });

const resolveChromePath = () =>
  [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ]
    .filter(Boolean)
    .find((candidate) => existsSync(candidate));

const loadCompanyProfile = async () => {
  let directorName = normalizeText(process.env.COMPANY_REPRESENTATIVE);
  let directorTitle = normalizeText(process.env.COMPANY_REPRESENTATIVE_TITLE) || "Giám đốc";

  if (!directorName) {
    try {
      const [rows] = await db.query(
        `SELECT e.full_name, COALESCE(p.position_name, p.name, p.title) AS position_name
           FROM users u
           INNER JOIN employees e ON e.id = u.employee_id
           LEFT JOIN positions p ON p.id = e.position_id
          WHERE UPPER(u.role_id) = 'DIRECTOR'
            AND COALESCE(e.work_status, 'WORKING') <> 'RESIGNED'
          ORDER BY u.id ASC
          LIMIT 1`,
      );
      if (rows[0]?.full_name) {
        directorName = normalizeText(rows[0].full_name);
        if (rows[0]?.position_name) {
          directorTitle = normalizeText(rows[0].position_name);
        }
      }
    } catch {
      // Fallback to default representative label
    }
  }

  return {
    name:
      normalizeText(process.env.COMPANY_NAME) ||
      "CÔNG TY TNHH QUẢN LÝ NHÂN SỰ VÀ HÀNH CHÍNH",
    address:
      normalizeText(process.env.COMPANY_ADDRESS) ||
      "Trụ sở chính công ty (theo Giấy chứng nhận đăng ký doanh nghiệp)",
    tax_code: normalizeText(process.env.COMPANY_TAX_CODE) || "Đang cập nhật",
    phone: normalizeText(process.env.COMPANY_PHONE) || "Đang cập nhật",
    representative_name: directorName || "Đại diện Ban Giám đốc Công ty",
    representative_title: directorTitle || "Giám đốc",
    location: normalizeText(process.env.COMPANY_CITY) || "Việt Nam",
  };
};

const loadContractExportData = async (contractId) => {
  const [rows] = await db.query(
    `SELECT
       c.id AS contract_id,
       c.contract_code,
       c.contract_type,
       DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
       DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
       DATE_FORMAT(c.effective_date, '%Y-%m-%d') AS effective_date,
       c.signed_salary,
       c.insurance_salary,
       c.status AS contract_status,
       c.approval_status,
       DATE_FORMAT(c.signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
       DATE_FORMAT(c.employee_signed_at, '%Y-%m-%d %H:%i:%s') AS employee_signed_at,
       c.approver_id,
       c.signed_by_company_user_id,
       c.signed_by_company_name,
       c.signed_by_employee_id,
       c.signed_by_employee_name,
       c.note AS contract_note,
       c.previous_contract_id,
       c.renewal_case_id,
       prev_c.contract_code AS previous_contract_code,
       DATE_FORMAT(prev_c.start_date, '%Y-%m-%d') AS previous_start_date,
       DATE_FORMAT(prev_c.end_date, '%Y-%m-%d') AS previous_end_date,
       cr.case_code AS renewal_case_code,
       cr.proposed_job_title,
       cr.approved_by_user_id AS renewal_approved_by_user_id,
       DATE_FORMAT(cr.approved_at, '%Y-%m-%d %H:%i:%s') AS renewal_approved_at,
       COALESCE(appr_e.full_name, appr_u.username) AS renewal_approved_by_name,
       e.id AS employee_id,
       e.employee_code,
       e.full_name,
       e.gender,
       DATE_FORMAT(e.dob, '%Y-%m-%d') AS dob,
       e.phone,
       e.email,
       e.address,
       e.citizen_id,
       e.tax_code,
       e.base_salary AS employee_base_salary,
       e.insurance_salary AS employee_insurance_salary,
       e.meal_fuel_allowance,
       e.dependents_count,
       e.bank_account,
       e.bank_name,
       DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS hire_date,
       e.work_status,
       COALESCE(d.department_code, d.dept_code) AS department_code,
       COALESCE(d.department_name, d.name) AS department_name,
       COALESCE(p.position_code, p.pos_code) AS position_code,
       COALESCE(p.position_name, p.name, p.title) AS position_name,
       p.grade_level,
       p.job_description,
       p.job_requirements,
       p.position_allowance,
       mgr.employee_code AS manager_code,
       mgr.full_name AS manager_name
     FROM contracts c
     INNER JOIN employees e ON e.id = c.employee_id
     LEFT JOIN departments d ON d.id = e.department_id
     LEFT JOIN positions p ON p.id = e.position_id
     LEFT JOIN employees mgr ON mgr.id = e.manager_id
     LEFT JOIN contracts prev_c ON prev_c.id = c.previous_contract_id
     LEFT JOIN contract_renewals cr ON cr.id = c.renewal_case_id
     LEFT JOIN users appr_u ON appr_u.id = cr.approved_by_user_id
     LEFT JOIN employees appr_e ON appr_e.id = appr_u.employee_id
    WHERE c.id = ?
    LIMIT 1`,
    [contractId],
  );

  const row = rows[0];
  if (!row) return null;

  const [signatureRows] = await db
    .query(
      `SELECT signer_id, signer_role, signer_party, signer_name, signature_method, result,
              official_file_path,
              DATE_FORMAT(signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at
         FROM contract_signatures
        WHERE contract_id = ?
        ORDER BY signed_at DESC, id DESC`,
      [contractId],
    )
    .catch(() => [[]]);

  const sigList = signatureRows || [];
  const companySigRow =
    sigList.find(
      (s) =>
        normalizeText(s.signer_party).toUpperCase() === "COMPANY" ||
        normalizeText(s.signer_role).toUpperCase() === "DIRECTOR",
    ) || null;
  const employeeSigRow =
    sigList.find(
      (s) =>
        normalizeText(s.signer_party).toUpperCase() === "EMPLOYEE" ||
        normalizeText(s.signer_role).toUpperCase() === "EMPLOYEE",
    ) || null;

  let companySignatureImage = null;
  let employeeSignatureImage = null;

  if (row.renewal_case_id) {
    const [renewalLogs] = await db
      .query(
        `SELECT action_code, payload_after
           FROM contract_renewal_logs
          WHERE renewal_case_id = ?
            AND action_code IN ('STEP_12_RENEWAL_COMPLETED', 'STEP_8_APPROVED', 'STEP_10_EMPLOYEE_REVIEWED')
          ORDER BY id DESC`,
        [Number(row.renewal_case_id)],
      )
      .catch(() => [[]]);
    for (const log of renewalLogs || []) {
      const payload = safeParseJson(log.payload_after);
      const sigPath = payload?.signature_file_path || payload?.response?.signature_file_path;
      if (!sigPath) continue;
      if (
        !companySignatureImage &&
        ["STEP_12_RENEWAL_COMPLETED", "STEP_8_APPROVED"].includes(log.action_code)
      ) {
        companySignatureImage = readSignatureImageFromPath(sigPath);
      }
      if (!employeeSignatureImage && log.action_code === "STEP_10_EMPLOYEE_REVIEWED") {
        employeeSignatureImage = readSignatureImageFromPath(sigPath);
      }
    }
  }

  if (!companySignatureImage && companySigRow?.official_file_path) {
    companySignatureImage = readSignatureImageFromPath(companySigRow.official_file_path);
  }
  if (!employeeSignatureImage && employeeSigRow?.official_file_path) {
    employeeSignatureImage = readSignatureImageFromPath(employeeSigRow.official_file_path);
  }

  if (!companySignatureImage) {
    const companyIds = [
      row.signed_by_company_user_id,
      row.renewal_approved_by_user_id,
      companySigRow?.signer_id,
      row.approver_id,
    ]
      .map((v) => Number(v))
      .filter((v) => Number.isInteger(v) && v > 0);
    if (companyIds.length) {
      const ph = companyIds.map(() => "?").join(", ");
      const [userSigs] = await db
        .query(
          `SELECT us.signature_data
             FROM user_signatures us
             INNER JOIN users u ON u.id = us.user_id
            WHERE u.id IN (${ph}) OR u.employee_id IN (${ph})
            ORDER BY us.updated_at DESC
            LIMIT 1`,
          [...companyIds, ...companyIds],
        )
        .catch(() => [[]]);
      if (userSigs?.[0]?.signature_data) {
        companySignatureImage = parseSignatureDataUrl(userSigs[0].signature_data);
      }
    }
    if (!companySignatureImage) {
      const [dirSigs] = await db
        .query(
          `SELECT us.signature_data
             FROM user_signatures us
             INNER JOIN users u ON u.id = us.user_id
            WHERE u.is_active = 1 AND UPPER(u.role_id) = 'DIRECTOR'
            ORDER BY us.updated_at DESC
            LIMIT 1`,
        )
        .catch(() => [[]]);
      if (dirSigs?.[0]?.signature_data) {
        companySignatureImage = parseSignatureDataUrl(dirSigs[0].signature_data);
      }
    }
  }

  if (!employeeSignatureImage && Number(row.employee_id) > 0) {
    const [empSigs] = await db
      .query(
        `SELECT us.signature_data
           FROM user_signatures us
           INNER JOIN users u ON u.id = us.user_id
          WHERE u.employee_id = ?
          ORDER BY us.updated_at DESC
          LIMIT 1`,
        [Number(row.employee_id)],
      )
      .catch(() => [[]]);
    if (empSigs?.[0]?.signature_data) {
      employeeSignatureImage = parseSignatureDataUrl(empSigs[0].signature_data);
    }
  }

  const company = await loadCompanyProfile();
  return {
    row,
    company,
    signatures: sigList,
    companySigRow,
    employeeSigRow,
    companySignatureImage,
    employeeSignatureImage,
  };
};

const buildContractModel = ({
  row,
  company,
  signatures,
  companySigRow = null,
  employeeSigRow = null,
  companySignatureImage = null,
  employeeSignatureImage = null,
}) => {
  const typeKey = normalizeText(row.contract_type).toUpperCase();
  const typeInfo = CONTRACT_TYPE_INFO[typeKey] || {
    title: "HỢP ĐỒNG LAO ĐỘNG",
    label: normalizeText(row.contract_type) || "Hợp đồng lao động",
    isIndefinite: !row.end_date,
  };

  const signedSalary =
    row.signed_salary !== null && row.signed_salary !== undefined
      ? Number(row.signed_salary)
      : Number(row.employee_base_salary || 0);
  const insuranceSalary =
    row.insurance_salary !== null && row.insurance_salary !== undefined
      ? Number(row.insurance_salary)
      : row.employee_insurance_salary !== null && row.employee_insurance_salary !== undefined
        ? Number(row.employee_insurance_salary)
        : signedSalary;
  const positionAllowance = Number(row.position_allowance || 0);
  const mealFuelAllowance = Number(row.meal_fuel_allowance || 0);
  const totalEstimatedIncome = signedSalary + positionAllowance + mealFuelAllowance;

  const isRenewal = Boolean(row.previous_contract_id || row.renewal_case_id);
  const oldContractDateBase = row.hire_date || row.start_date || row.effective_date;
  const signDateBase = isRenewal
    ? row.signed_at?.slice(0, 10) || row.effective_date || row.start_date
    : oldContractDateBase || row.signed_at?.slice(0, 10);
  const durationText =
    typeInfo.isIndefinite || !row.end_date
      ? `Không xác định thời hạn, bắt đầu từ ngày ${formatDateVn(row.start_date)}`
      : `Từ ngày ${formatDateVn(row.start_date)} đến hết ngày ${formatDateVn(row.end_date)}`;

  const jobTitle =
    normalizeText(row.proposed_job_title) ||
    normalizeText(row.position_name) ||
    "Nhân viên";

  const jobDescriptionLines = normalizeText(row.job_description)
    ? normalizeText(row.job_description)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [
        `Thực hiện đầy đủ các nhiệm vụ chuyên môn của chức danh ${jobTitle} tại ${normalizeText(row.department_name) || "đơn vị được phân công"}.`,
        "Tuân thủ quy trình làm việc, chỉ tiêu công việc (KPI/OKR) và sự điều động hợp lý của Quản lý trực tiếp và Ban Giám đốc.",
        "Phối hợp với các phòng ban liên quan và bảo đảm tiến độ, chất lượng công việc được giao.",
      ];

  const salaryRows = [
    [
      "1",
      "Mức lương chính (lương ký hợp đồng)",
      formatCurrencyVn(signedSalary) || "Theo thỏa thuận",
      signedSalary > 0 ? moneyToVietnameseWords(signedSalary) : "Theo quy định công ty",
    ],
    [
      "2",
      "Mức lương làm căn cứ đóng BHXH, BHYT, BHTN",
      formatCurrencyVn(insuranceSalary) || "Theo lương ký HĐ",
      "Áp dụng theo quy định pháp luật hiện hành",
    ],
    [
      "3",
      "Phụ cấp chức vụ / trách nhiệm",
      formatCurrencyVn(positionAllowance) || "0 VNĐ",
      positionAllowance > 0 ? "Chi trả hàng tháng cùng kỳ lương" : "Theo chính sách vị trí công việc",
    ],
    [
      "4",
      "Phụ cấp ăn trưa, xăng xe / đi lại",
      formatCurrencyVn(mealFuelAllowance) || "0 VNĐ",
      mealFuelAllowance > 0 ? "Chi trả theo ngày công thực tế / tháng" : "Theo quy chế tài chính công ty",
    ],
    [
      "5",
      "Tổng thu nhập cố định dự kiến / tháng",
      formatCurrencyVn(totalEstimatedIncome) || "Theo thỏa thuận",
      totalEstimatedIncome > 0 ? moneyToVietnameseWords(totalEstimatedIncome) : "",
    ],
  ];

  const bankDisplay =
    normalizeText(row.bank_account) && normalizeText(row.bank_name)
      ? `Số TK ${normalizeText(row.bank_account)} tại Ngân hàng ${normalizeText(row.bank_name)}`
      : normalizeText(row.bank_account)
        ? `Số TK ${normalizeText(row.bank_account)}`
        : "Tài khoản ngân hàng cá nhân do Người lao động đăng ký với phòng Kế toán";

  const latestSignature = companySigRow || signatures[0] || null;
  const contractStatus = normalizeText(row.contract_status).toUpperCase();
  const approvalStatus = normalizeText(row.approval_status).toUpperCase();
  const companyApproved = Boolean(
    companySigRow ||
      ["APPROVED", "SIGNED"].includes(approvalStatus) ||
      ["ACTIVE", "EXPIRING_SOON", "EXPIRED", "SIGNED", "TERMINATED"].includes(contractStatus) ||
      normalizeText(row.signed_by_company_name) ||
      normalizeText(row.renewal_approved_at),
  );
  const employeeApproved = Boolean(
    employeeSigRow ||
      ["EMPLOYEE_SIGNED", "SIGNED"].includes(approvalStatus) ||
      ["ACTIVE", "EXPIRING_SOON", "EXPIRED", "SIGNED", "TERMINATED"].includes(contractStatus) ||
      normalizeText(row.signed_by_employee_name) ||
      normalizeText(row.employee_signed_at),
  );
  const companySignerName =
    normalizeText(row.signed_by_company_name) ||
    normalizeText(companySigRow?.signer_name) ||
    normalizeText(row.renewal_approved_by_name) ||
    company.representative_name;
  const companyApprovedDate = formatDateVn(
    companySigRow?.signed_at ||
      row.signed_at ||
      row.renewal_approved_at ||
      (isRenewal ? row.effective_date || row.start_date : oldContractDateBase),
  );
  const employeeApprovedDate = formatDateVn(
    employeeSigRow?.signed_at ||
      row.employee_signed_at ||
      row.signed_at ||
      (isRenewal ? row.effective_date || row.start_date : oldContractDateBase),
  );

  return {
    contractId: Number(row.contract_id),
    contractCode: normalizeText(row.contract_code) || `HD-${row.contract_id}`,
    contractTitle: typeInfo.title,
    contractTypeLabel: typeInfo.label,
    isRenewal,
    previousContractCode: normalizeText(row.previous_contract_code),
    previousStartDate: formatDateVn(row.previous_start_date),
    previousEndDate: formatDateVn(row.previous_end_date),
    renewalCaseCode: normalizeText(row.renewal_case_code),
    signDateLong: formatDateLongVn(signDateBase),
    startDate: formatDateVn(row.start_date),
    endDate: row.end_date ? formatDateVn(row.end_date) : "Không xác định thời hạn",
    effectiveDate: formatDateVn(row.effective_date || row.start_date),
    durationText,
    contractNote: normalizeText(row.contract_note),
    signedAt: normalizeText(row.signed_at),
    company,
    employee: {
      code: normalizeText(row.employee_code) || "-",
      fullName: normalizeText(row.full_name) || "-",
      gender: formatGenderVn(row.gender),
      dob: formatDateVn(row.dob),
      citizenId: normalizeText(row.citizen_id) || "Chưa cập nhật",
      taxCode: normalizeText(row.tax_code) || "Chưa cập nhật",
      address: normalizeText(row.address) || "Chưa cập nhật",
      phone: normalizeText(row.phone) || "Chưa cập nhật",
      email: normalizeText(row.email) || "Chưa cập nhật",
      hireDate: formatDateVn(row.hire_date),
      dependentsCount: Number(row.dependents_count || 0),
      bankDisplay,
      departmentName: normalizeText(row.department_name) || "Chưa phân bổ",
      departmentCode: normalizeText(row.department_code),
      positionName: jobTitle,
      gradeLevel: normalizeText(row.grade_level),
      managerDisplay: row.manager_name
        ? `${normalizeText(row.manager_name)}${row.manager_code ? ` (${normalizeText(row.manager_code)})` : ""}`
        : "Trưởng đơn vị / Ban Giám đốc",
    },
    signedSalary,
    signedSalaryText: formatCurrencyVn(signedSalary) || "Theo thỏa thuận",
    signedSalaryWords: signedSalary > 0 ? moneyToVietnameseWords(signedSalary) : "",
    insuranceSalaryText: formatCurrencyVn(insuranceSalary) || "Theo quy định",
    salaryRows,
    jobDescriptionLines,
    latestSignature,
    approvalStamp: {
      companyApproved,
      employeeApproved,
      companySignerName,
      companyApprovedDate,
      employeeApprovedDate,
      companySignatureImage,
      employeeSignatureImage,
    },
  };
};

// -------------------- DOCX BUILDER --------------------

const run = (text, opts = {}) =>
  new TextRun({
    text: String(text ?? ""),
    font: FONT_NAME,
    size: opts.size ?? FONT_SIZE_BODY,
    bold: Boolean(opts.bold),
    italics: Boolean(opts.italics),
    underline: opts.underline ? {} : undefined,
    color: opts.color || undefined,
  });

const para = (children, opts = {}) =>
  new Paragraph({
    alignment: opts.alignment ?? AlignmentType.JUSTIFIED,
    spacing: {
      before: opts.before ?? 0,
      after: opts.after ?? 100,
      line: opts.line ?? 276, // 1.15x
    },
    indent: opts.indent,
    keepNext: Boolean(opts.keepNext),
    children: Array.isArray(children) ? children : [run(children)],
  });

const labelValuePara = (label, value, opts = {}) =>
  para([run(`${label}: `, { bold: true }), run(value)], {
    after: opts.after ?? 70,
    alignment: AlignmentType.LEFT,
  });

const articleHeading = (text) =>
  para([run(text, { bold: true })], {
    alignment: AlignmentType.LEFT,
    before: 180,
    after: 90,
    keepNext: true,
  });

const bulletPara = (text) =>
  para([run(`- ${text}`)], {
    after: 70,
    indent: { left: 280 },
  });

const buildDocxBuffer = async (m) => {
  const thinBorder = { style: BorderStyle.SINGLE, size: 4, color: "333333" };
  const noBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };

  const salaryTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: thinBorder,
      bottom: thinBorder,
      left: thinBorder,
      right: thinBorder,
      insideHorizontal: thinBorder,
      insideVertical: thinBorder,
    },
    rows: [
      new TableRow({
        tableHeader: true,
        children: [
          { text: "STT", width: 8, align: AlignmentType.CENTER },
          { text: "Khoản mục thu nhập / chế độ", width: 38, align: AlignmentType.LEFT },
          { text: "Mức áp dụng", width: 22, align: AlignmentType.RIGHT },
          { text: "Ghi chú / Bằng chữ", width: 32, align: AlignmentType.LEFT },
        ].map(
          (col) =>
            new TableCell({
              width: { size: col.width, type: WidthType.PERCENTAGE },
              shading: { fill: "F2F4F7" },
              margins: { top: 80, bottom: 80, left: 100, right: 100 },
              children: [
                para([run(col.text, { bold: true, size: FONT_SIZE_SMALL })], {
                  alignment: col.align,
                  after: 0,
                }),
              ],
            }),
        ),
      }),
      ...m.salaryRows.map(
        (r, idx) =>
          new TableRow({
            children: [
              { text: r[0], align: AlignmentType.CENTER, bold: idx === 4 },
              { text: r[1], align: AlignmentType.LEFT, bold: idx === 4 },
              { text: r[2], align: AlignmentType.RIGHT, bold: idx === 0 || idx === 4 },
              { text: r[3], align: AlignmentType.LEFT, bold: false },
            ].map(
              (cell) =>
                new TableCell({
                  margins: { top: 70, bottom: 70, left: 100, right: 100 },
                  children: [
                    para([run(cell.text, { bold: cell.bold, size: FONT_SIZE_SMALL })], {
                      alignment: cell.align,
                      after: 0,
                    }),
                  ],
                }),
            ),
          }),
      ),
    ],
  });

  const stamp = m.approvalStamp || {};
  const buildDocxStampBox = (label, subtext, colorHex, fillHex) => {
    const stampBorder = { style: BorderStyle.DOUBLE, size: 8, color: colorHex };
    return new Table({
      width: { size: 72, type: WidthType.PERCENTAGE },
      alignment: AlignmentType.CENTER,
      borders: {
        top: stampBorder,
        bottom: stampBorder,
        left: stampBorder,
        right: stampBorder,
        insideHorizontal: noBorder,
        insideVertical: noBorder,
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              shading: { fill: fillHex },
              margins: { top: 90, bottom: 90, left: 120, right: 120 },
              children: [
                para([run(label, { bold: true, size: FONT_SIZE_BODY, color: colorHex })], {
                  alignment: AlignmentType.CENTER,
                  after: 30,
                }),
                para([run(subtext, { italics: true, size: 20, color: colorHex })], {
                  alignment: AlignmentType.CENTER,
                  after: 0,
                }),
              ],
            }),
          ],
        }),
      ],
    });
  };

  const buildOldContractApprovedNodes = (dateText) => [
    para(
      [
        run("Đã duyệt", {
          bold: true,
          size: 20, // 10pt small black text
          color: "111111",
        }),
      ],
      { alignment: AlignmentType.CENTER, before: 80, after: 20 },
    ),
    ...(dateText && !dateText.includes("....")
      ? [
          para(
            [run(`(${dateText})`, { italics: true, size: 18, color: "111111" })],
            { alignment: AlignmentType.CENTER, after: 120 },
          ),
        ]
      : [para([], { after: 120 })]),
  ];

  const buildDocxSignatureNodes = (sigImage, captionText, colorHex) => [
    para(
      [
        new ImageRun({
          data: sigImage.buffer,
          transformation: { width: 150, height: 60 },
          type: sigImage.type === "jpg" ? "jpg" : "png",
        }),
      ],
      { alignment: AlignmentType.CENTER, before: 60, after: 40 },
    ),
    para(
      [
        run(captionText, {
          italics: true,
          size: 18,
          color: colorHex,
        }),
      ],
      { alignment: AlignmentType.CENTER, after: 80 },
    ),
  ];

  const companyStampNodes = stamp.companyApproved
    ? stamp.companySignatureImage?.buffer
      ? buildDocxSignatureNodes(
          stamp.companySignatureImage,
          `Đã ký duyệt ngày ${stamp.companyApprovedDate}`,
          "B91C1C",
        )
      : m.isRenewal
        ? [
            para([], { after: 60 }),
            buildDocxStampBox(
              "ĐÃ KÝ DUYỆT",
              `Ngày duyệt: ${stamp.companyApprovedDate}`,
              "B91C1C",
              "FEF2F2",
            ),
            para([], { after: 80 }),
          ]
        : buildOldContractApprovedNodes(stamp.companyApprovedDate)
    : [
        para([run("(Chờ phê duyệt / Ký xác nhận)", { italics: true, size: FONT_SIZE_SMALL })], {
          alignment: AlignmentType.CENTER,
          after: 500,
        }),
      ];

  const employeeStampNodes = stamp.employeeApproved
    ? stamp.employeeSignatureImage?.buffer
      ? buildDocxSignatureNodes(
          stamp.employeeSignatureImage,
          `Đã ký xác nhận ngày ${stamp.employeeApprovedDate}`,
          "047857",
        )
      : m.isRenewal
        ? [
            para([], { after: 60 }),
            buildDocxStampBox(
              "ĐÃ KÝ XÁC NHẬN",
              `Xác nhận ngày: ${stamp.employeeApprovedDate}`,
              "047857",
              "ECFDF5",
            ),
            para([], { after: 80 }),
          ]
        : buildOldContractApprovedNodes(stamp.employeeApprovedDate)
    : [
        para([run("(Chờ người lao động xác nhận)", { italics: true, size: FONT_SIZE_SMALL })], {
          alignment: AlignmentType.CENTER,
          after: 500,
        }),
      ];

  const signatureTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: noBorder,
      bottom: noBorder,
      left: noBorder,
      right: noBorder,
      insideHorizontal: noBorder,
      insideVertical: noBorder,
    },
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            margins: { top: 100, bottom: 100, left: 80, right: 80 },
            children: [
              para([run("ĐẠI DIỆN NGƯỜI SỬ DỤNG LAO ĐỘNG", { bold: true })], {
                alignment: AlignmentType.CENTER,
                after: 40,
              }),
              para([run(m.company.representative_title, { bold: true, size: FONT_SIZE_SMALL })], {
                alignment: AlignmentType.CENTER,
                after: 40,
              }),
              ...companyStampNodes,
              para([run(stamp.companySignerName || m.company.representative_name, { bold: true })], {
                alignment: AlignmentType.CENTER,
                after: 0,
              }),
            ],
          }),
          new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            margins: { top: 100, bottom: 100, left: 80, right: 80 },
            children: [
              para([run("NGƯỜI LAO ĐỘNG", { bold: true })], {
                alignment: AlignmentType.CENTER,
                after: 40,
              }),
              para([run(`Mã NV: ${m.employee.code}`, { size: FONT_SIZE_SMALL })], {
                alignment: AlignmentType.CENTER,
                after: 40,
              }),
              ...employeeStampNodes,
              para([run(m.employee.fullName, { bold: true })], {
                alignment: AlignmentType.CENTER,
                after: 0,
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const children = [
    para([run("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", { bold: true })], {
      alignment: AlignmentType.CENTER,
      after: 30,
    }),
    para([run("Độc lập - Tự do - Hạnh phúc", { bold: true, underline: true })], {
      alignment: AlignmentType.CENTER,
      after: 180,
    }),
    para([run(m.contractTitle, { bold: true, size: FONT_SIZE_TITLE })], {
      alignment: AlignmentType.CENTER,
      after: 50,
    }),
    para([run(`Số: ${m.contractCode}`, { bold: true, italics: true })], {
      alignment: AlignmentType.CENTER,
      after: 160,
    }),
    para([run("- Căn cứ Bộ luật Lao động số 45/2019/QH14 ngày 20/11/2019 và các văn bản hướng dẫn thi hành;", { italics: true })], {
      after: 50,
    }),
    para([run("- Căn cứ Nghị định số 145/2020/NĐ-CP ngày 14/12/2020 của Chính phủ quy định chi tiết một số điều của Bộ luật Lao động;", { italics: true })], {
      after: 50,
    }),
    ...(m.isRenewal
      ? [
          para(
            [
              run(
                `- Căn cứ kết quả đánh giá và hồ sơ tái ký hợp đồng${m.renewalCaseCode ? ` mã ${m.renewalCaseCode}` : ""}${m.previousContractCode ? ` (tiếp nối Hợp đồng số ${m.previousContractCode}, thời hạn ${m.previousStartDate} - ${m.previousEndDate})` : ""};`,
                { italics: true },
              ),
            ],
            { after: 50 },
          ),
        ]
      : []),
    para([run("- Căn cứ nhu cầu sử dụng lao động của Công ty và năng lực, nguyện vọng của Người lao động.", { italics: true })], {
      after: 120,
    }),
    para([
      run(`Hôm nay, ${m.signDateLong}, tại ${m.company.name}, chúng tôi gồm có:`),
    ]),

    // BÊN A
    para([run("BÊN A: NGƯỜI SỬ DỤNG LAO ĐỘNG", { bold: true })], {
      alignment: AlignmentType.LEFT,
      before: 120,
      after: 70,
      keepNext: true,
    }),
    labelValuePara("Tên đơn vị", m.company.name),
    labelValuePara("Địa chỉ trụ sở", m.company.address),
    labelValuePara("Mã số thuế", m.company.tax_code),
    labelValuePara("Điện thoại", m.company.phone),
    labelValuePara("Người đại diện theo pháp luật / ủy quyền", `${m.company.representative_name} — Chức vụ: ${m.company.representative_title}`),

    // BÊN B
    para([run("BÊN B: NGƯỜI LAO ĐỘNG", { bold: true })], {
      alignment: AlignmentType.LEFT,
      before: 140,
      after: 70,
      keepNext: true,
    }),
    labelValuePara("Họ và tên", `${m.employee.fullName} (Mã nhân viên: ${m.employee.code})`),
    labelValuePara("Giới tính", `${m.employee.gender}     |     Ngày sinh: ${m.employee.dob}`),
    labelValuePara("Số CCCD/CMND", `${m.employee.citizenId}     |     Mã số thuế TNCN: ${m.employee.taxCode}`),
    labelValuePara("Địa chỉ thường trú / liên hệ", m.employee.address),
    labelValuePara("Số điện thoại", `${m.employee.phone}     |     Email: ${m.employee.email}`),
    labelValuePara("Ngày bắt đầu làm việc tại Công ty", m.employee.hireDate),
    labelValuePara("Tài khoản nhận lương", m.employee.bankDisplay),

    para([
      run(
        "Hai bên cùng thỏa thuận ký kết Hợp đồng lao động này và cam kết thực hiện đúng các điều khoản sau đây:",
      ),
    ], { before: 100 }),

    // ĐIỀU 1
    articleHeading("Điều 1. Loại hợp đồng, thời hạn và công việc phải làm"),
    bulletPara(`Loại hợp đồng: ${m.contractTypeLabel}.`),
    bulletPara(`Thời hạn hợp đồng: ${m.durationText}.`),
    bulletPara(`Ngày hiệu lực chính thức: ${m.effectiveDate}.`),
    bulletPara(
      `Đơn vị / Phòng ban công tác: ${m.employee.departmentName}${m.employee.departmentCode ? ` (${m.employee.departmentCode})` : ""}.`,
    ),
    bulletPara(
      `Chức danh / Vị trí công việc: ${m.employee.positionName}${m.employee.gradeLevel ? ` (Cấp bậc: ${m.employee.gradeLevel})` : ""}.`,
    ),
    bulletPara(`Quản lý trực tiếp: ${m.employee.managerDisplay}.`),
    bulletPara(`Địa điểm làm việc: Tại trụ sở Công ty hoặc địa điểm khác theo phân công công tác hợp lý của Bên A.`),
    para([run("Nhiệm vụ công việc chính:", { bold: true })], {
      alignment: AlignmentType.LEFT,
      before: 60,
      after: 50,
    }),
    ...m.jobDescriptionLines.map((line) => bulletPara(line)),

    // ĐIỀU 2
    articleHeading("Điều 2. Chế độ làm việc và thời giờ nghỉ ngơi"),
    bulletPara("Thời giờ làm việc bình thường: 08 giờ/ngày và không quá 48 giờ/tuần, tuân thủ lịch phân ca và nội quy chấm công hiện hành của Công ty."),
    bulletPara("Thời giờ nghỉ ngơi: Nghỉ hàng tuần, nghỉ lễ, Tết theo quy định của Bộ luật Lao động; nghỉ phép năm hưởng nguyên lương 12 ngày/năm (tính theo tỷ lệ thời gian làm việc thực tế nếu chưa đủ 12 tháng)."),
    bulletPara("Làm thêm giờ: Khi có yêu cầu công việc phát sinh, Bên B thực hiện làm thêm giờ theo thỏa thuận và được hưởng lương làm thêm giờ theo đúng quy định pháp luật và quy chế Công ty."),
    bulletPara("Thiết bị, công cụ làm việc: Bên A trang bị phương tiện, công cụ, tài khoản hệ thống cần thiết phục vụ công việc; Bên B có trách nhiệm bảo quản và hoàn trả khi chấm dứt hợp đồng."),

    // ĐIỀU 3
    articleHeading("Điều 3. Tiền lương, phụ cấp và các chế độ đãi ngộ"),
    para([
      run(
        `Bên A trả cho Bên B mức lương chính là ${m.signedSalaryText}${m.signedSalaryWords ? ` (${m.signedSalaryWords})` : ""} cùng các khoản phụ cấp (nếu có) theo bảng chi tiết dưới đây:`,
      ),
    ]),
    salaryTable,
    para([], { after: 60 }),
    bulletPara(`Hình thức trả lương: Chuyển khoản vào tài khoản cá nhân của Bên B (${m.employee.bankDisplay}).`),
    bulletPara("Kỳ hạn trả lương: Trả 01 lần/tháng vào ngày 05 đến ngày 10 của tháng kế tiếp (nếu trùng ngày nghỉ sẽ chi trả vào ngày làm việc liền trước/sau theo thông báo của phòng Tài chính - Kế toán)."),
    bulletPara("Chế độ nâng lương, thưởng: Được xem xét đánh giá định kỳ theo kết quả thực hiện công việc (KPI), tình hình kinh doanh và quy chế lương thưởng của Công ty."),

    // ĐIỀU 4
    articleHeading("Điều 4. Bảo hiểm xã hội, bảo hiểm y tế, bảo hiểm thất nghiệp và thuế TNCN"),
    bulletPara(`Bên A và Bên B cùng thực hiện trích nộp BHXH, BHYT, BHTN bắt buộc theo tỷ lệ quy định của pháp luật trên mức lương đóng bảo hiểm là ${m.insuranceSalaryText}.`),
    bulletPara(`Thuế thu nhập cá nhân (TNCN): Bên A thực hiện khấu trừ, kê khai và nộp thay Bên B theo quy định của Luật Thuế TNCN (số người phụ thuộc đăng ký giảm trừ gia cảnh hiện ghi nhận: ${m.employee.dependentsCount} người).`),
    bulletPara("Bên B có trách nhiệm cung cấp đầy đủ hồ sơ, chứng từ hợp lệ liên quan đến sổ BHXH, mã số thuế và hồ sơ người phụ thuộc cho phòng Nhân sự."),

    // ĐIỀU 5
    articleHeading("Điều 5. Quyền và nghĩa vụ của Người lao động (Bên B)"),
    bulletPara("Được hưởng đầy đủ tiền lương, phụ cấp, chế độ bảo hiểm, đào tạo và các phúc lợi khác theo Hợp đồng này và Quy chế Công ty."),
    bulletPara("Được bảo đảm điều kiện làm việc an toàn, vệ sinh lao động và tôn trọng danh dự, nhân phẩm."),
    bulletPara("Hoàn thành tốt công việc được giao, tuân thủ Nội quy lao động, quy định chấm công, quy trình nghiệp vụ và sự điều hành hợp pháp của Bên A."),
    bulletPara("Bồi thường thiệt hại vật chất nếu làm hư hỏng, mất mát tài sản hoặc gây thiệt hại cho Công ty do lỗi cố ý hoặc vi phạm nghiêm trọng quy định."),

    // ĐIỀU 6
    articleHeading("Điều 6. Quyền và nghĩa vụ của Người sử dụng lao động (Bên A)"),
    bulletPara("Điều hành, phân công công việc, đánh giá hiệu suất, khen thưởng và xử lý kỷ luật lao động theo đúng Nội quy lao động và Bộ luật Lao động."),
    bulletPara("Thanh toán đầy đủ, đúng hạn tiền lương và các chế độ phúc lợi đã thỏa thuận trong Hợp đồng này."),
    bulletPara("Đóng đầy đủ các khoản bảo hiểm bắt buộc và thực hiện đầy đủ các cam kết đối với Người lao động theo quy định pháp luật."),

    // ĐIỀU 7
    articleHeading("Điều 7. Bảo mật thông tin và kỷ luật lao động"),
    bulletPara("Bên B cam kết giữ bí mật tuyệt đối mọi thông tin nội bộ, dữ liệu khách hàng, thông tin tài chính, công nghệ, mã nguồn, chiến lược kinh doanh và thông tin tiền lương trong suốt thời gian làm việc và sau khi chấm dứt hợp đồng."),
    bulletPara("Bên B không được sử dụng tài sản, dữ liệu hoặc danh nghĩa của Công ty cho mục đích cá nhân hoặc gây xung đột lợi ích với Bên A."),

    // ĐIỀU 8
    articleHeading("Điều 8. Điều khoản thi hành"),
    ...(m.contractNote
      ? [bulletPara(`Thỏa thuận bổ sung / Ghi chú hợp đồng: ${m.contractNote}.`)]
      : []),
    bulletPara("Những nội dung không được quy định trong Hợp đồng này sẽ được thực hiện theo Nội quy lao động, Thỏa ước lao động tập thể (nếu có) và quy định của Bộ luật Lao động hiện hành."),
    bulletPara("Mọi sửa đổi, bổ sung Hợp đồng phải được lập thành Phụ lục hợp đồng bằng văn bản và có chữ ký xác nhận của hai bên."),
    bulletPara(`Hợp đồng này có hiệu lực kể từ ngày ${m.effectiveDate}, được lập thành 02 (hai) bản có giá trị pháp lý như nhau, mỗi bên giữ 01 (một) bản để thực hiện.`),

    para([run(`${m.company.location}, ${m.signDateLong}`, { italics: true })], {
      alignment: AlignmentType.RIGHT,
      before: 180,
      after: 120,
      keepNext: true,
    }),
    signatureTable,
  ];

  const doc = new DocxDocument({
    creator: "HRM System",
    title: `${m.contractTitle} - ${m.contractCode}`,
    description: `Hợp đồng lao động của ${m.employee.fullName} (${m.employee.code})`,
    sections: [
      {
        properties: {
          page: {
            size: { width: PAGE_WIDTH_TWIP, height: PAGE_HEIGHT_TWIP },
            margin: {
              top: Math.round(20 * MM_TO_TWIP),
              right: Math.round(18 * MM_TO_TWIP),
              bottom: Math.round(20 * MM_TO_TWIP),
              left: Math.round(25 * MM_TO_TWIP),
            },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
};

// -------------------- HTML / PDF BUILDER --------------------

const buildContractHtml = (m) => {
  const renewalBasisHtml = m.isRenewal
    ? `<p class="italic">- Căn cứ kết quả đánh giá và hồ sơ tái ký hợp đồng${m.renewalCaseCode ? ` mã <strong>${escapeHtml(m.renewalCaseCode)}</strong>` : ""}${m.previousContractCode ? ` (tiếp nối Hợp đồng số <strong>${escapeHtml(m.previousContractCode)}</strong>, thời hạn ${escapeHtml(m.previousStartDate)} - ${escapeHtml(m.previousEndDate)})` : ""};</p>`
    : "";

  const jobItemsHtml = m.jobDescriptionLines
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join("");

  const salaryRowsHtml = m.salaryRows
    .map(
      (r, idx) => `
      <tr class="${idx === 4 ? "total-row" : ""}">
        <td class="center">${escapeHtml(r[0])}</td>
        <td>${escapeHtml(r[1])}</td>
        <td class="right ${idx === 0 || idx === 4 ? "bold" : ""}">${escapeHtml(r[2])}</td>
        <td>${escapeHtml(r[3])}</td>
      </tr>`,
    )
    .join("");

  const stamp = m.approvalStamp || {};
  const oldApprovedHtml = (dateText) =>
    `<div class="old-approved-text">Đã duyệt${dateText && !dateText.includes("....") ? `<div class="old-approved-date">(${escapeHtml(dateText)})</div>` : ""}</div>`;
  const signatureImgHtml = (sigImage, captionText, colorClass) =>
    `<div class="sig-visual-wrap">
       <img class="sig-img" src="${sigImage.dataUrl}" alt="Chữ ký điện tử" />
       <div class="sig-caption ${colorClass}">${escapeHtml(captionText)}</div>
     </div>`;
  const companyStampHtml = stamp.companyApproved
    ? stamp.companySignatureImage?.dataUrl
      ? signatureImgHtml(
          stamp.companySignatureImage,
          `Đã ký duyệt ngày ${stamp.companyApprovedDate}`,
          "sig-caption-company",
        )
      : m.isRenewal
        ? `<div class="approval-stamp stamp-company">
             <div class="stamp-title">ĐÃ KÝ DUYỆT</div>
             <div class="stamp-date">Ngày duyệt: ${escapeHtml(stamp.companyApprovedDate)}</div>
           </div>`
        : oldApprovedHtml(stamp.companyApprovedDate)
    : `<div class="sign-hint">(Chờ phê duyệt / Ký xác nhận)</div><div class="sign-space"></div>`;
  const employeeStampHtml = stamp.employeeApproved
    ? stamp.employeeSignatureImage?.dataUrl
      ? signatureImgHtml(
          stamp.employeeSignatureImage,
          `Đã ký xác nhận ngày ${stamp.employeeApprovedDate}`,
          "sig-caption-employee",
        )
      : m.isRenewal
        ? `<div class="approval-stamp stamp-employee">
             <div class="stamp-title">ĐÃ KÝ XÁC NHẬN</div>
             <div class="stamp-date">Xác nhận ngày: ${escapeHtml(stamp.employeeApprovedDate)}</div>
           </div>`
        : oldApprovedHtml(stamp.employeeApprovedDate)
    : `<div class="sign-hint">(Chờ người lao động xác nhận)</div><div class="sign-space"></div>`;

  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<title>${escapeHtml(m.contractTitle)} - ${escapeHtml(m.contractCode)}</title>
<style>
  @page {
    size: A4 portrait;
    margin: 20mm 18mm 20mm 25mm;
  }
  body {
    margin: 0;
    color: #111;
    font-family: "Times New Roman", "DejaVu Serif", serif;
    font-size: 13pt;
    line-height: 1.45;
  }
  .center { text-align: center; }
  .right { text-align: right; }
  .bold { font-weight: 700; }
  .italic { font-style: italic; }
  .header-nation {
    font-weight: 700;
    font-size: 13pt;
    margin: 0;
    text-transform: uppercase;
  }
  .header-motto {
    font-weight: 700;
    font-size: 13pt;
    margin: 2px 0 14px;
    text-decoration: underline;
    text-underline-offset: 4px;
  }
  .doc-title {
    font-weight: 700;
    font-size: 15.5pt;
    margin: 0 0 4px;
    text-transform: uppercase;
  }
  .doc-code {
    font-weight: 700;
    font-style: italic;
    margin: 0 0 14px;
  }
  p {
    margin: 0 0 6px;
    text-align: justify;
  }
  .party-title {
    font-weight: 700;
    margin: 12px 0 6px;
    text-transform: uppercase;
    page-break-after: avoid;
  }
  .info-grid {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 6px;
  }
  .info-grid td {
    padding: 2px 4px 2px 0;
    vertical-align: top;
    border: none;
  }
  .info-label {
    width: 34%;
    font-weight: 700;
    white-space: nowrap;
  }
  .article-title {
    font-weight: 700;
    margin: 13px 0 6px;
    page-break-after: avoid;
  }
  ul {
    margin: 2px 0 8px;
    padding-left: 22px;
  }
  li {
    margin-bottom: 4px;
    text-align: justify;
  }
  table.salary-table {
    width: 100%;
    border-collapse: collapse;
    margin: 8px 0 10px;
    font-size: 12pt;
    page-break-inside: avoid;
  }
  table.salary-table th,
  table.salary-table td {
    border: 1px solid #333;
    padding: 5px 7px;
    vertical-align: top;
  }
  table.salary-table th {
    background: #f2f4f7;
    font-weight: 700;
  }
  table.salary-table tr.total-row td {
    font-weight: 700;
    background: #fafafa;
  }
  .sign-block {
    margin-top: 18px;
    page-break-inside: avoid;
  }
  .sign-date {
    text-align: right;
    font-style: italic;
    margin-bottom: 10px;
  }
  table.sign-table {
    width: 100%;
    border-collapse: collapse;
  }
  table.sign-table td {
    width: 50%;
    text-align: center;
    vertical-align: top;
    padding: 4px 8px;
    border: none;
  }
  .sign-space {
    height: 54px;
  }
  .sign-hint {
    font-style: italic;
    font-size: 11.5pt;
    margin-top: 4px;
  }
  .approval-stamp {
    display: inline-block;
    margin: 12px auto;
    padding: 7px 20px;
    border-radius: 6px;
    border: 2.5px double;
    text-align: center;
    min-width: 155px;
  }
  .stamp-company {
    border-color: #b91c1c;
    background: #fef2f2;
    color: #b91c1c;
  }
  .stamp-employee {
    border-color: #047857;
    background: #ecfdf5;
    color: #047857;
  }
  .stamp-title {
    font-weight: 700;
    font-size: 13.5pt;
    letter-spacing: 1px;
    text-transform: uppercase;
  }
  .sig-visual-wrap {
    margin: 8px auto 6px;
    text-align: center;
  }
  .sig-img {
    display: block;
    margin: 0 auto;
    max-width: 190px;
    max-height: 70px;
    object-fit: contain;
  }
  .sig-caption {
    margin-top: 4px;
    font-size: 10pt;
    font-style: italic;
  }
  .sig-caption-company {
    color: #b91c1c;
  }
  .sig-caption-employee {
    color: #047857;
  }
  .stamp-date {
    font-style: italic;
    font-size: 10.5pt;
    margin-top: 2px;
  }
  .old-approved-text {
    margin: 14px auto;
    font-size: 10pt;
    font-weight: 700;
    color: #111;
    text-align: center;
  }
  .old-approved-date {
    font-size: 9pt;
    font-weight: 400;
    font-style: italic;
    color: #111;
    margin-top: 2px;
  }
</style>
</head>
<body>
  <div class="center">
    <p class="header-nation center">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</p>
    <p class="header-motto center">Độc lập - Tự do - Hạnh phúc</p>
    <p class="doc-title center">${escapeHtml(m.contractTitle)}</p>
    <p class="doc-code center">Số: ${escapeHtml(m.contractCode)}</p>
  </div>

  <p class="italic">- Căn cứ Bộ luật Lao động số 45/2019/QH14 ngày 20/11/2019 và các văn bản hướng dẫn thi hành;</p>
  <p class="italic">- Căn cứ Nghị định số 145/2020/NĐ-CP ngày 14/12/2020 của Chính phủ quy định chi tiết một số điều của Bộ luật Lao động;</p>
  ${renewalBasisHtml}
  <p class="italic">- Căn cứ nhu cầu sử dụng lao động của Công ty và năng lực, nguyện vọng của Người lao động.</p>

  <p style="margin-top:8px;">Hôm nay, ${escapeHtml(m.signDateLong)}, tại ${escapeHtml(m.company.name)}, chúng tôi gồm có:</p>

  <div class="party-title">BÊN A: NGƯỜI SỬ DỤNG LAO ĐỘNG</div>
  <table class="info-grid">
    <tr><td class="info-label">Tên đơn vị:</td><td><strong>${escapeHtml(m.company.name)}</strong></td></tr>
    <tr><td class="info-label">Địa chỉ trụ sở:</td><td>${escapeHtml(m.company.address)}</td></tr>
    <tr><td class="info-label">Mã số thuế:</td><td>${escapeHtml(m.company.tax_code)} &nbsp;|&nbsp; <strong>Điện thoại:</strong> ${escapeHtml(m.company.phone)}</td></tr>
    <tr><td class="info-label">Người đại diện:</td><td><strong>${escapeHtml(m.company.representative_name)}</strong> &nbsp;—&nbsp; Chức vụ: ${escapeHtml(m.company.representative_title)}</td></tr>
  </table>

  <div class="party-title">BÊN B: NGƯỜI LAO ĐỘNG</div>
  <table class="info-grid">
    <tr><td class="info-label">Họ và tên:</td><td><strong>${escapeHtml(m.employee.fullName)}</strong> &nbsp;(Mã nhân viên: <strong>${escapeHtml(m.employee.code)}</strong>)</td></tr>
    <tr><td class="info-label">Giới tính / Ngày sinh:</td><td>${escapeHtml(m.employee.gender)} &nbsp;|&nbsp; Ngày sinh: ${escapeHtml(m.employee.dob)}</td></tr>
    <tr><td class="info-label">Số CCCD/CMND:</td><td>${escapeHtml(m.employee.citizenId)} &nbsp;|&nbsp; <strong>Mã số thuế TNCN:</strong> ${escapeHtml(m.employee.taxCode)}</td></tr>
    <tr><td class="info-label">Địa chỉ liên hệ:</td><td>${escapeHtml(m.employee.address)}</td></tr>
    <tr><td class="info-label">Số điện thoại / Email:</td><td>${escapeHtml(m.employee.phone)} &nbsp;|&nbsp; ${escapeHtml(m.employee.email)}</td></tr>
    <tr><td class="info-label">Ngày vào làm:</td><td>${escapeHtml(m.employee.hireDate)}</td></tr>
    <tr><td class="info-label">Tài khoản nhận lương:</td><td>${escapeHtml(m.employee.bankDisplay)}</td></tr>
  </table>

  <p style="margin-top:6px;">Hai bên cùng thỏa thuận ký kết Hợp đồng lao động này và cam kết thực hiện đúng các điều khoản sau đây:</p>

  <div class="article-title">Điều 1. Loại hợp đồng, thời hạn và công việc phải làm</div>
  <ul>
    <li><strong>Loại hợp đồng:</strong> ${escapeHtml(m.contractTypeLabel)}.</li>
    <li><strong>Thời hạn hợp đồng:</strong> ${escapeHtml(m.durationText)}.</li>
    <li><strong>Ngày hiệu lực chính thức:</strong> ${escapeHtml(m.effectiveDate)}.</li>
    <li><strong>Đơn vị / Phòng ban công tác:</strong> ${escapeHtml(m.employee.departmentName)}${m.employee.departmentCode ? ` (${escapeHtml(m.employee.departmentCode)})` : ""}.</li>
    <li><strong>Chức danh / Vị trí công việc:</strong> ${escapeHtml(m.employee.positionName)}${m.employee.gradeLevel ? ` (Cấp bậc: ${escapeHtml(m.employee.gradeLevel)})` : ""}.</li>
    <li><strong>Quản lý trực tiếp:</strong> ${escapeHtml(m.employee.managerDisplay)}.</li>
    <li><strong>Địa điểm làm việc:</strong> Tại trụ sở Công ty hoặc địa điểm khác theo phân công công tác hợp lý của Bên A.</li>
  </ul>
  <p class="bold" style="margin-top:4px;">Nhiệm vụ công việc chính:</p>
  <ul>${jobItemsHtml}</ul>

  <div class="article-title">Điều 2. Chế độ làm việc và thời giờ nghỉ ngơi</div>
  <ul>
    <li><strong>Thời giờ làm việc bình thường:</strong> 08 giờ/ngày và không quá 48 giờ/tuần, tuân thủ lịch phân ca và nội quy chấm công hiện hành của Công ty.</li>
    <li><strong>Thời giờ nghỉ ngơi:</strong> Nghỉ hàng tuần, nghỉ lễ, Tết theo quy định của Bộ luật Lao động; nghỉ phép năm hưởng nguyên lương 12 ngày/năm (tính theo tỷ lệ thời gian làm việc thực tế nếu chưa đủ 12 tháng).</li>
    <li><strong>Làm thêm giờ:</strong> Khi có yêu cầu công việc phát sinh, Bên B thực hiện làm thêm giờ theo thỏa thuận và được hưởng lương làm thêm giờ theo quy định pháp luật và quy chế Công ty.</li>
    <li><strong>Phương tiện làm việc:</strong> Bên A trang bị công cụ, thiết bị và tài khoản hệ thống phục vụ công việc; Bên B có trách nhiệm bảo quản và hoàn trả khi chấm dứt hợp đồng.</li>
  </ul>

  <div class="article-title">Điều 3. Tiền lương, phụ cấp và các chế độ đãi ngộ</div>
  <p>Bên A trả cho Bên B mức lương chính là <strong>${escapeHtml(m.signedSalaryText)}</strong>${m.signedSalaryWords ? ` (<em>${escapeHtml(m.signedSalaryWords)}</em>)` : ""} cùng các khoản phụ cấp (nếu có) theo bảng chi tiết dưới đây:</p>
  <table class="salary-table">
    <thead>
      <tr>
        <th style="width:7%;" class="center">STT</th>
        <th style="width:39%;">Khoản mục thu nhập / chế độ</th>
        <th style="width:22%;" class="right">Mức áp dụng</th>
        <th style="width:32%;">Ghi chú / Bằng chữ</th>
      </tr>
    </thead>
    <tbody>${salaryRowsHtml}</tbody>
  </table>
  <ul>
    <li><strong>Hình thức trả lương:</strong> Chuyển khoản vào tài khoản cá nhân của Bên B (${escapeHtml(m.employee.bankDisplay)}).</li>
    <li><strong>Kỳ hạn trả lương:</strong> Trả 01 lần/tháng vào ngày 05 đến ngày 10 của tháng kế tiếp.</li>
    <li><strong>Nâng lương, thưởng:</strong> Được xem xét đánh giá định kỳ theo hiệu suất công việc (KPI) và quy chế lương thưởng của Công ty.</li>
  </ul>

  <div class="article-title">Điều 4. Bảo hiểm xã hội, bảo hiểm y tế, bảo hiểm thất nghiệp và thuế TNCN</div>
  <ul>
    <li>Bên A và Bên B cùng thực hiện trích nộp BHXH, BHYT, BHTN bắt buộc theo tỷ lệ quy định của pháp luật trên mức lương đóng bảo hiểm là <strong>${escapeHtml(m.insuranceSalaryText)}</strong>.</li>
    <li><strong>Thuế TNCN:</strong> Bên A khấu trừ, kê khai và nộp thay Bên B theo Luật Thuế TNCN (số người phụ thuộc đăng ký giảm trừ gia cảnh hiện ghi nhận: <strong>${escapeHtml(m.employee.dependentsCount)}</strong> người).</li>
    <li>Bên B có trách nhiệm cung cấp đầy đủ hồ sơ sổ BHXH, mã số thuế và hồ sơ người phụ thuộc hợp lệ cho phòng Nhân sự.</li>
  </ul>

  <div class="article-title">Điều 5. Quyền và nghĩa vụ của Người lao động (Bên B)</div>
  <ul>
    <li>Được hưởng đầy đủ tiền lương, phụ cấp, chế độ bảo hiểm, đào tạo và các phúc lợi khác theo Hợp đồng này và Quy chế Công ty.</li>
    <li>Được bảo đảm điều kiện làm việc an toàn, vệ sinh lao động và tôn trọng danh dự, nhân phẩm.</li>
    <li>Hoàn thành tốt công việc được giao, tuân thủ Nội quy lao động, quy định chấm công, quy trình nghiệp vụ và sự điều hành hợp pháp của Bên A.</li>
    <li>Bồi thường thiệt hại vật chất nếu làm hư hỏng, mất mát tài sản hoặc gây thiệt hại cho Công ty do lỗi cố ý hoặc vi phạm nghiêm trọng quy định.</li>
  </ul>

  <div class="article-title">Điều 6. Quyền và nghĩa vụ của Người sử dụng lao động (Bên A)</div>
  <ul>
    <li>Điều hành, phân công công việc, đánh giá hiệu suất, khen thưởng và xử lý kỷ luật lao động theo đúng Nội quy lao động và Bộ luật Lao động.</li>
    <li>Thanh toán đầy đủ, đúng hạn tiền lương và các chế độ phúc lợi đã thỏa thuận trong Hợp đồng này.</li>
    <li>Đóng đầy đủ các khoản bảo hiểm bắt buộc và thực hiện đầy đủ các cam kết đối với Người lao động theo quy định pháp luật.</li>
  </ul>

  <div class="article-title">Điều 7. Bảo mật thông tin và kỷ luật lao động</div>
  <ul>
    <li>Bên B cam kết giữ bí mật tuyệt đối mọi thông tin nội bộ, dữ liệu khách hàng, thông tin tài chính, công nghệ, mã nguồn, chiến lược kinh doanh và thông tin tiền lương trong suốt thời gian làm việc và sau khi chấm dứt hợp đồng.</li>
    <li>Bên B không được sử dụng tài sản, dữ liệu hoặc danh nghĩa của Công ty cho mục đích cá nhân hoặc gây xung đột lợi ích với Bên A.</li>
  </ul>

  <div class="article-title">Điều 8. Điều khoản thi hành</div>
  <ul>
    ${m.contractNote ? `<li><strong>Thỏa thuận bổ sung / Ghi chú hợp đồng:</strong> ${escapeHtml(m.contractNote)}.</li>` : ""}
    <li>Những nội dung không được quy định trong Hợp đồng này sẽ được thực hiện theo Nội quy lao động, Thỏa ước lao động tập thể (nếu có) và quy định của Bộ luật Lao động hiện hành.</li>
    <li>Mọi sửa đổi, bổ sung Hợp đồng phải được lập thành Phụ lục hợp đồng bằng văn bản và có chữ ký xác nhận của hai bên.</li>
    <li>Hợp đồng này có hiệu lực kể từ ngày <strong>${escapeHtml(m.effectiveDate)}</strong>, được lập thành 02 (hai) bản có giá trị pháp lý như nhau, mỗi bên giữ 01 (một) bản để thực hiện.</li>
  </ul>

  <div class="sign-block">
    <div class="sign-date">${escapeHtml(m.company.location)}, ${escapeHtml(m.signDateLong)}</div>
    <table class="sign-table">
      <tr>
        <td>
          <div class="bold">ĐẠI DIỆN NGƯỜI SỬ DỤNG LAO ĐỘNG</div>
          <div class="bold" style="font-size:12pt;">${escapeHtml(m.company.representative_title)}</div>
          ${companyStampHtml}
          <div class="bold">${escapeHtml(stamp.companySignerName || m.company.representative_name)}</div>
        </td>
        <td>
          <div class="bold">NGƯỜI LAO ĐỘNG</div>
          <div style="font-size:12pt;">Mã NV: ${escapeHtml(m.employee.code)}</div>
          ${employeeStampHtml}
          <div class="bold">${escapeHtml(m.employee.fullName)}</div>
        </td>
      </tr>
    </table>
  </div>
</body>
</html>`;
};

const buildPdfBuffer = async (model) => {
  const executablePath = resolveChromePath();
  if (!executablePath) {
    throw fail(
      "Chưa tìm thấy trình duyệt Chrome/Edge để xuất PDF. Vui lòng xuất file Word (.docx) hoặc cấu hình CHROME_PATH.",
      503,
    );
  }
  const html = buildContractHtml(model);
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "networkidle0" });
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
};

export const generateContractExportFile = async (user, contractId, rawFormat = "docx") => {
  const format = normalizeText(rawFormat || "docx").toUpperCase();
  if (!["DOCX", "PDF", "HTML"].includes(format)) {
    throw fail("Định dạng xuất hợp đồng chỉ hỗ trợ DOCX, PDF hoặc HTML.", 400);
  }

  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };

  const contractStatus = normalizeText(context.contract?.status).toUpperCase();
  const isSelfVisibleContract =
    Number(user?.employee_id) > 0 &&
    Number(user.employee_id) === Number(context.contract?.employee_id) &&
    !["DRAFT", "CANCELLED"].includes(contractStatus);

  if (!context.permissions?.canView && !isSelfVisibleContract) {
    return { forbidden: true };
  }

  const data = await loadContractExportData(contractId);
  if (!data) return { notFound: true };

  const model = buildContractModel(data);
  let buffer;
  let mimeType;

  if (format === "DOCX") {
    buffer = await buildDocxBuffer(model);
    mimeType =
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    validateGeneratedFile(buffer, format);
  } else if (format === "PDF") {
    buffer = await buildPdfBuffer(model);
    mimeType = "application/pdf";
    validateGeneratedFile(buffer, format);
  } else {
    const html = buildContractHtml(model);
    buffer = Buffer.from(html, "utf8");
    mimeType = "text/html; charset=utf-8";
  }

  const rawTitle = `Hop-dong-${model.contractCode}-${model.employee.code}-${model.employee.fullName}`;
  const fileName = buildFileName(rawTitle, format);

  return {
    buffer,
    mimeType,
    fileName,
    format,
  };
};

// Exported for unit / smoke testing without DB
export const __testInternals = {
  buildContractModel,
  buildDocxBuffer,
  buildContractHtml,
  buildPdfBuffer,
};
