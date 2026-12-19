import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BACKEND_ROOT,
  CONTRACT_BUILTIN_TEMPLATE_ROOT,
  CONTRACT_DRAFT_ROOT,
  CONTRACT_FILE_ROOT,
  CONTRACT_OFFICIAL_ROOT,
  CONTRACT_SIGN_PREVIEW_ROOT,
  CONTRACT_TEMPLATE_ROOT,
  LEGACY_UPLOADS_ROOT,
  UPLOADS_ROOT,
  resolveExistingPathWithinRoots,
  resolvePathWithinRoot,
  toStoredRelativePath,
} from "./contract-paths.js";
import jwt from "jsonwebtoken";
import Docxtemplater from "docxtemplater";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
} from "docx";
import PizZip from "pizzip";
import { db } from "../../config/database.js";
import {
  createContractDecisionNotifications,
  createContractSigningNotifications,
  createContractSigningRevisionNotifications,
  createContractSubmissionNotifications,
} from "../notifications/notifications.service.js";
import {
  createNotification,
  ensureNotificationSchema,
  publishNotificationEvent,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import {
  convertDocxToPdfWithOnlyOffice,
  convertHtmlToA4PdfWithBrowser,
  isPdfBuffer,
  normalizePdfPagesToA4Portrait,
  readPdfBuffer,
  resolveSafePdfPath,
  stampSignatureOnPdf,
  validateA4PortraitPdf,
  validateSignaturePlacement,
} from "./contract-pdf.service.js";
import { buildEmployeeScope, hasPermission } from "../../utils/helper.js";
import {
  CONTRACT_STATUS_SYNC,
  canEditByApproval,
  deriveApprovalState,
  getSendToEmployeeReadiness,
  getSubmitReadiness,
  hasFileUpdateSinceActions,
} from "./contract-workflow-helpers.js";
import {
  buildContractTypeFilterSql,
  deriveEffectiveContractStatus,
  isDynamicActiveSql,
  isDynamicExpiredSql,
  isDynamicExpiringSoonSql,
} from "./contract-lifecycle-rules.js";
import {
  lockAndResolveCandidateEmployee,
  markCandidateContractCreated,
} from "../hired-candidates/hiredCandidates.service.js";
import {
  lockAndResolveOfferEmployee,
  markOfferContractCreated,
} from "../recruitment/recruitment.service.js";
import { createAssetRequestForSignedContract } from "../assets/assetRequests.service.js";

const CONTRACT_STATUSES = [
  "ACTIVE",
  "EXPIRING_SOON",
  "EXPIRED",
  "TERMINATED",
];

const CREATABLE_CONTRACT_STATUSES = new Set([
  "DRAFT",
  ...CONTRACT_STATUSES.filter((status) => status !== "ACTIVE"),
]);

const DOCX_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const isDocxBuffer = (buffer) => {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 4 ||
    !buffer.subarray(0, 4).equals(DOCX_MAGIC)
  ) {
    return false;
  }
  try {
    return Boolean(new PizZip(buffer).file("word/document.xml"));
  } catch {
    return false;
  }
};
const isAllowedUploadBuffer = (buffer, extension) =>
  extension === "pdf" ? isPdfBuffer(buffer) : isDocxBuffer(buffer);

const validateTemplateDocxBuffer = (buffer) => {
  if (!isDocxBuffer(buffer)) return { valid: false };

  try {
    const zip = new PizZip(buffer);
    if (
      !zip.file("word/document.xml") ||
      !zip.file("[Content_Types].xml") ||
      !zip.file("_rels/.rels")
    ) {
      return { valid: false };
    }
    return { valid: true, zip };
  } catch {
    return { valid: false };
  }
};

const STATUS_FILTERS = [
  "ALL",
  "DRAFT",
  "PENDING_EMPLOYEE_SIGN",
  "EMPLOYEE_REVISION_REQUESTED",
  "REWORKED",
  "EMPLOYEE_SIGNED",
  ...CONTRACT_STATUSES,
  "PENDING_APPROVAL",
  "REJECTED",
  "PENDING_SIGN",
  "SIGNED",
];

let contractWorkflowSchemaPromise = null;

export const ensureContractWorkflowSchema = async () => {
  if (!contractWorkflowSchemaPromise) {
    contractWorkflowSchemaPromise = (async () => {
      const hasColumn = async (table, column) => {
        const [rows] = await db.query(
          `SELECT COUNT(*) AS total
             FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
          [table, column],
        );
        return Number(rows[0]?.total || 0) > 0;
      };

      const hasIndex = async (table, indexName) => {
        const [rows] = await db.query(
          `SELECT COUNT(*) AS total
             FROM INFORMATION_SCHEMA.STATISTICS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
          [table, indexName],
        );
        return Number(rows[0]?.total || 0) > 0;
      };

      const contractColumns = [
        ["employee_sent_at", "DATETIME NULL"],
        ["employee_sent_by", "INT NULL"],
        ["employee_signed_at", "DATETIME NULL"],
        ["signed_by_company_user_id", "INT NULL"],
        ["signed_by_company_name", "VARCHAR(150) NULL"],
        ["signed_by_employee_id", "INT NULL"],
        ["signed_by_employee_name", "VARCHAR(150) NULL"],
      ];
      for (const [column, definition] of contractColumns) {
        if (!(await hasColumn("contracts", column))) {
          await db.query(`ALTER TABLE contracts ADD COLUMN ${column} ${definition}`);
        }
      }

      if (!(await hasColumn("contract_signatures", "signer_party"))) {
        await db.query(
          "ALTER TABLE contract_signatures ADD COLUMN signer_party VARCHAR(20) NOT NULL DEFAULT 'COMPANY' AFTER signer_role",
        );
        await db.query(
          "UPDATE contract_signatures SET signer_party = 'EMPLOYEE' WHERE UPPER(COALESCE(signer_role, '')) = 'EMPLOYEE'",
        );
      }

      if (await hasIndex("contract_signatures", "uk_contract_signatures_submission")) {
        if (!(await hasIndex("contract_signatures", "idx_contract_signatures_submission"))) {
          await db.query(
            "ALTER TABLE contract_signatures ADD INDEX idx_contract_signatures_submission (submission_id)",
          );
        }
        await db.query(
          "ALTER TABLE contract_signatures DROP INDEX uk_contract_signatures_submission",
        );
      }

      if (await hasIndex("contract_signatures", "uk_contract_signatures_contract_version")) {
        if (!(await hasIndex("contract_signatures", "uk_contract_signatures_contract_version_party"))) {
          await db.query(
            "ALTER TABLE contract_signatures ADD UNIQUE KEY uk_contract_signatures_contract_version_party (contract_id, version_no, signer_party)",
          );
        }
        await db.query(
          "ALTER TABLE contract_signatures DROP INDEX uk_contract_signatures_contract_version",
        );
      } else if (!(await hasIndex("contract_signatures", "uk_contract_signatures_contract_version_party"))) {
        await db.query(
          "ALTER TABLE contract_signatures ADD UNIQUE KEY uk_contract_signatures_contract_version_party (contract_id, version_no, signer_party)",
        );
      }

      const [actionColRows] = await db.query(
        `SELECT COLUMN_TYPE, DATA_TYPE
           FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE()
            AND TABLE_NAME = 'contract_approval_logs'
            AND COLUMN_NAME = 'action'
          LIMIT 1`,
      );
      const colType = String(actionColRows[0]?.COLUMN_TYPE || "");
      if (
        String(actionColRows[0]?.DATA_TYPE || "").toLowerCase() === "enum" &&
        (!colType.includes("SEND_TO_EMPLOYEE") ||
          !colType.includes("EMPLOYEE_SIGN") ||
          !colType.includes("EMPLOYEE_REVISION_REQUEST"))
      ) {
        await db.query(
          `ALTER TABLE contract_approval_logs
            MODIFY action ENUM(
              'CREATE',
              'EDIT_SAVE_DOCX',
              'SEND_TO_EMPLOYEE',
              'EMPLOYEE_SIGN',
              'EMPLOYEE_REVISION_REQUEST',
              'SUBMIT_APPROVAL',
              'DIRECTOR_APPROVE',
              'DIRECTOR_REJECT',
              'SIGN_OFFICIAL',
              'SIGN_REVISION_REQUEST',
              'TERMINATE',
              'FILE_UPLOAD',
              'FILE_REPLACE',
              'FILE_DELETE'
            ) NOT NULL`,
        );
      }

      contractSignatureColumnSetCache.clear();
    })().catch((error) => {
      contractWorkflowSchemaPromise = null;
      throw error;
    });
  }
  return contractWorkflowSchemaPromise;
};

const CONTRACT_TEMPLATE_TYPE_LABELS = {
  INTERNSHIP: "Hợp đồng thực tập",
  PROBATION: "Hợp đồng thử việc",
  FIXED_TERM: "Hợp đồng xác định thời hạn",
  FIXED_TERM_1Y: "Hợp đồng xác định thời hạn (12 tháng)",
  FIXED_TERM_2Y: "Hợp đồng xác định thời hạn (24 tháng)",
  FIXED_TERM_3Y: "Hợp đồng xác định thời hạn (36 tháng)",
  INDEFINITE: "Hợp đồng không xác định thời hạn",
  FREELANCE: "Hợp đồng cộng tác viên / thời vụ",
};

const BUILTIN_CONTRACT_TEMPLATES = {
  INTERNSHIP: {
    id: 900001,
    contract_type: "INTERNSHIP",
    name: "Mau_hop_dong_thuc_tap.docx",
    display_name: "Mẫu hợp đồng thực tập",
    relative_path: "src/templates/contracts/Mau_hop_dong_thuc_tap.docx",
  },
  PROBATION: {
    id: 900002,
    contract_type: "PROBATION",
    name: "Mau_hop_dong_thu_viec.docx",
    display_name: "Mẫu hợp đồng thử việc",
    relative_path: "src/templates/contracts/Mau_hop_dong_thu_viec.docx",
  },
  FIXED_TERM: {
    id: 900003,
    contract_type: "FIXED_TERM",
    name: "Mau_hop_dong_xac_dinh_thoi_han.docx",
    display_name: "Mẫu hợp đồng xác định thời hạn",
    relative_path: "src/templates/contracts/Mau_hop_dong_xac_dinh_thoi_han.docx",
  },
  FIXED_TERM_1Y: {
    id: 900004,
    contract_type: "FIXED_TERM_1Y",
    name: "Mau_hop_dong_xac_dinh_thoi_han_12_thang.docx",
    display_name: "Mẫu hợp đồng xác định thời hạn (12 tháng)",
    relative_path: "src/templates/contracts/Mau_hop_dong_xac_dinh_thoi_han_12_thang.docx",
  },
  FIXED_TERM_2Y: {
    id: 900005,
    contract_type: "FIXED_TERM_2Y",
    name: "Mau_hop_dong_xac_dinh_thoi_han_24_thang.docx",
    display_name: "Mẫu hợp đồng xác định thời hạn (24 tháng)",
    relative_path: "src/templates/contracts/Mau_hop_dong_xac_dinh_thoi_han_24_thang.docx",
  },
  FIXED_TERM_3Y: {
    id: 900006,
    contract_type: "FIXED_TERM_3Y",
    name: "Mau_hop_dong_xac_dinh_thoi_han_36_thang.docx",
    display_name: "Mẫu hợp đồng xác định thời hạn (36 tháng)",
    relative_path: "src/templates/contracts/Mau_hop_dong_xac_dinh_thoi_han_36_thang.docx",
  },
  INDEFINITE: {
    id: 900007,
    contract_type: "INDEFINITE",
    name: "Mau_hop_dong_khong_xac_dinh_thoi_han.docx",
    display_name: "Mẫu hợp đồng không xác định thời hạn",
    relative_path: "src/templates/contracts/Mau_hop_dong_khong_xac_dinh_thoi_han.docx",
  },
  FREELANCE: {
    id: 900008,
    contract_type: "FREELANCE",
    name: "Mau_hop_dong_cong_tac_vien.docx",
    display_name: "Mẫu hợp đồng cộng tác viên / thời vụ",
    relative_path: "src/templates/contracts/Mau_hop_dong_cong_tac_vien.docx",
  },
};

const BUILTIN_CONTRACT_TEMPLATES_BY_ID = Object.fromEntries(
  Object.values(BUILTIN_CONTRACT_TEMPLATES).map((item) => [item.id, item]),
);

const getBuiltinOverrideRelativePath = (contractType) =>
  `uploads/templates/builtin_${String(contractType || "").trim().toLowerCase()}.docx`;

const resolveBuiltinTemplateRelativePath = (contractType) => {
  const builtin = BUILTIN_CONTRACT_TEMPLATES[String(contractType || "").trim().toUpperCase()];
  if (!builtin) return null;

  const overrideRelative = getBuiltinOverrideRelativePath(builtin.contract_type);
  const overridePath = resolvePathWithinRoot(CONTRACT_TEMPLATE_ROOT, overrideRelative);
  if (overridePath && fs.existsSync(overridePath)) {
    return overrideRelative;
  }

  return builtin.relative_path;
};

const DRAFT_CONTRACT_TYPES = Object.keys(CONTRACT_TEMPLATE_TYPE_LABELS);
const CREATE_METHODS = ["FROM_TEMPLATE", "UPLOAD_DOCX"];

const TEMPLATE_FIELD_MAP = {
  hoten: { label: "Họ tên nhân viên", value: (p) => p.employee_name },
  ten: { label: "Họ tên nhân viên", value: (p) => p.employee_name },
  tennhanvien: { label: "Họ tên nhân viên", value: (p) => p.employee_name },
  employeename: { label: "Họ tên nhân viên", value: (p) => p.employee_name },
  manhanvien: { label: "Mã nhân viên", value: (p) => p.employee_code },
  manv: { label: "Mã nhân viên", value: (p) => p.employee_code },
  nhanvien: { label: "Mã nhân viên", value: (p) => p.employee_code },
  employeecode: { label: "Mã nhân viên", value: (p) => p.employee_code },
  ngaysinh: { label: "Ngày sinh", value: (p) => formatDisplayDate(p.employee_dob) },
  dob: { label: "Ngày sinh", value: (p) => formatDisplayDate(p.employee_dob) },
  gioitinh: { label: "Giới tính", value: (p) => formatGender(p.employee_gender), optional: true, fallback: "—" },
  gender: { label: "Giới tính", value: (p) => formatGender(p.employee_gender), optional: true, fallback: "—" },
  diachi: { label: "Địa chỉ", value: (p) => p.employee_address },
  address: { label: "Địa chỉ", value: (p) => p.employee_address },
  sodienthoai: { label: "Số điện thoại", value: (p) => p.employee_phone },
  dienthoai: { label: "Số điện thoại", value: (p) => p.employee_phone },
  sdt: { label: "Số điện thoại", value: (p) => p.employee_phone },
  phone: { label: "Số điện thoại", value: (p) => p.employee_phone },
  email: { label: "Email", value: (p) => p.employee_email, optional: true, fallback: "—" },
  phongban: { label: "Phòng ban", value: (p) => p.employee_department, optional: true, fallback: "—" },
  phong: { label: "Phòng ban", value: (p) => p.employee_department, optional: true, fallback: "—" },
  donvi: { label: "Phòng ban", value: (p) => p.employee_department, optional: true, fallback: "—" },
  department: { label: "Phòng ban", value: (p) => p.employee_department, optional: true, fallback: "—" },
  chucvu: { label: "Chức vụ", value: (p) => p.employee_position, optional: true, fallback: "—" },
  chucdanh: { label: "Chức vụ", value: (p) => p.employee_position, optional: true, fallback: "—" },
  position: { label: "Chức vụ", value: (p) => p.employee_position, optional: true, fallback: "—" },
  sohopdong: { label: "Mã hợp đồng", value: (p) => p.contract_code },
  contractcode: { label: "Mã hợp đồng", value: (p) => p.contract_code },
  loaihopdong: {
    label: "Loại hợp đồng",
    value: (p) => CONTRACT_TEMPLATE_TYPE_LABELS[p.contract_type] || p.contract_type,
    optional: true,
    fallback: "—",
  },
  contracttype: {
    label: "Loại hợp đồng",
    value: (p) => CONTRACT_TEMPLATE_TYPE_LABELS[p.contract_type] || p.contract_type,
    optional: true,
    fallback: "—",
  },
  ngaybatdau: { label: "Ngày bắt đầu", value: (p) => formatDisplayDate(p.start_date) },
  ngayky: { label: "Ngày bắt đầu", value: (p) => formatDisplayDate(p.start_date) },
  ngaylap: { label: "Ngày bắt đầu", value: (p) => formatDisplayDate(p.start_date) },
  startdate: { label: "Ngày bắt đầu", value: (p) => formatDisplayDate(p.start_date) },
  contractdate: { label: "Ngày bắt đầu", value: (p) => formatDisplayDate(p.start_date) },
  ngayketthuc: {
    label: "Ngày kết thúc",
    value: (p) => formatDisplayDate(p.end_date),
    optional: true,
    fallback: "Không xác định thời hạn",
  },
  enddate: {
    label: "Ngày kết thúc",
    value: (p) => formatDisplayDate(p.end_date),
    optional: true,
    fallback: "Không xác định thời hạn",
  },
  luongcoban: { label: "Lương ký hợp đồng", value: (p) => formatCurrency(p.base_salary) },
  luong: { label: "Lương ký hợp đồng", value: (p) => formatCurrency(p.base_salary) },
  basesalary: { label: "Lương ký hợp đồng", value: (p) => formatCurrency(p.base_salary) },
  phucap: { label: "Phụ cấp", value: (p) => formatCurrency(p.allowance) },
  allowance: { label: "Phụ cấp", value: (p) => formatCurrency(p.allowance) },
};

const normalizeText = (value) => String(value ?? "").trim();

const normalizeTemplateKey = (value) =>
  normalizeText(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const formatDisplayDate = (value) => {
  const date = normalizeText(value);
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : date;
};

const formatGender = (value) => {
  const gender = normalizeText(value).toUpperCase();
  if (["MALE", "NAM", "M"].includes(gender)) return "Nam";
  if (["FEMALE", "NU", "NỮ", "F"].includes(gender)) return "Nữ";
  if (["OTHER", "KHAC", "KHÁC", "O"].includes(gender)) return "Khác";
  return normalizeText(value);
};

const formatCurrency = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return new Intl.NumberFormat("vi-VN").format(number);
};

const parsePositiveInt = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
};

const normalizeRoleId = (value) => String(value || "").trim().toUpperCase();

const resolveActorEmployeeId = async (user, executor = db) => {
  const employeeId = parsePositiveInt(user?.employee_id);
  if (employeeId) return employeeId;

  const userId = parsePositiveInt(user?.user_id ?? user?.id);
  if (!userId) return null;

  const [rows] = await executor.query(
    "SELECT employee_id FROM users WHERE id = ? LIMIT 1",
    [userId],
  );
  return parsePositiveInt(rows[0]?.employee_id);
};

const isActiveContractActor = async (employeeId, executor = db) => {
  const id = parsePositiveInt(employeeId);
  if (!id) return false;

  const [rows] = await executor.query(
    "SELECT id FROM employees WHERE id = ? AND work_status <> 'RESIGNED' LIMIT 1",
    [id],
  );
  return rows.length > 0;
};

const isIndefiniteContract = (contractType) =>
  normalizeText(contractType).toLowerCase().includes("không xác định");

const buildScopeClause = (user) => {
  const scope = buildEmployeeScope(user);

  return {
    clause: scope.clause ? scope.clause.replace(/^WHERE\s+/i, "") : "1 = 1",
    params: [...scope.params],
  };
};

const buildBaseConditions = (user, filters = {}) => {
  const scope = buildScopeClause(user);
  const conditions = [scope.clause];
  const params = [...scope.params];

  const actorRole = String(user?.role_id || user?.role || "").trim().toUpperCase();
  if (actorRole === "DIRECTOR") {
    // Giám đốc chỉ xem các hợp đồng đã qua bước nhân viên ký và được HR trình duyệt trở đi (hoặc HĐ đã hiệu lực/lưu trữ)
    conditions.push(
      "COALESCE(c.approval_status, 'SIGNED') NOT IN ('DRAFT', 'PENDING_EMPLOYEE_SIGN', 'EMPLOYEE_REVISION_REQUESTED', 'EMPLOYEE_SIGNED')",
    );
  }

  if (filters.keyword) {
    const like = `%${String(filters.keyword).toLowerCase()}%`;
    conditions.push(
      "(LOWER(c.contract_code) LIKE ? OR LOWER(e.employee_code) LIKE ? OR LOWER(e.full_name) LIKE ?)",
    );
    params.push(like, like, like);
  }

  if (filters.departmentId) {
    conditions.push("e.department_id = ?");
    params.push(filters.departmentId);
  }

  if (filters.contractType) {
    const typeFilter = buildContractTypeFilterSql(filters.contractType, "c");
    if (typeFilter) {
      conditions.push(typeFilter.sql);
      params.push(...typeFilter.params);
    }
  }

  return { conditions, params };
};

const NOT_RENEWED_EXPIRING_SQL = `(
  c.superseded_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM contracts nc
     WHERE nc.previous_contract_id = c.id
       AND nc.status NOT IN ('DRAFT', 'REJECTED')
       AND COALESCE(nc.approval_status, 'SIGNED') NOT IN ('DRAFT', 'PENDING_APPROVAL', 'REJECTED')
  )
  AND NOT EXISTS (
    SELECT 1 FROM contract_renewals cr_done
     WHERE cr_done.old_contract_id = c.id
       AND (cr_done.completion_status = 'COMPLETED' OR cr_done.result_code = 'RENEWED')
  )
  AND NOT EXISTS (
    SELECT 1 FROM contracts active_new
     WHERE active_new.employee_id = c.employee_id
       AND active_new.id <> c.id
       AND active_new.status = 'ACTIVE'
       AND COALESCE(active_new.approval_status, 'SIGNED') NOT IN ('DRAFT', 'PENDING_APPROVAL', 'REJECTED')
       AND c.end_date IS NOT NULL
       AND (active_new.end_date IS NULL OR active_new.end_date > c.end_date)
  )
)`;

const IS_SUPERSEDED_CONTRACT_SQL = `(
  c.superseded_at IS NOT NULL
  OR (
    c.status IN ('ACTIVE', 'EXPIRING_SOON', 'EXPIRED')
    AND NOT ${NOT_RENEWED_EXPIRING_SQL}
  )
)`;

const RENEWED_TO_SELECT_SQL = `
      (
        SELECT nc.id
        FROM contracts nc
        WHERE (
          nc.previous_contract_id = c.id
          OR EXISTS (
            SELECT 1 FROM contract_renewals cr_rep
             WHERE cr_rep.old_contract_id = c.id
               AND cr_rep.new_contract_id = nc.id
               AND (cr_rep.completion_status = 'COMPLETED' OR cr_rep.result_code = 'RENEWED')
          )
          OR (
            nc.employee_id = c.employee_id
            AND nc.id <> c.id
            AND nc.status = 'ACTIVE'
            AND c.end_date IS NOT NULL
            AND (nc.end_date IS NULL OR nc.end_date > c.end_date)
          )
        )
          AND nc.status NOT IN ('DRAFT', 'REJECTED')
          AND COALESCE(nc.approval_status, 'SIGNED') NOT IN ('DRAFT', 'PENDING_APPROVAL', 'REJECTED')
        ORDER BY nc.id DESC
        LIMIT 1
      ) AS renewed_to_contract_id,
      (
        SELECT nc.contract_code
        FROM contracts nc
        WHERE (
          nc.previous_contract_id = c.id
          OR EXISTS (
            SELECT 1 FROM contract_renewals cr_rep
             WHERE cr_rep.old_contract_id = c.id
               AND cr_rep.new_contract_id = nc.id
               AND (cr_rep.completion_status = 'COMPLETED' OR cr_rep.result_code = 'RENEWED')
          )
          OR (
            nc.employee_id = c.employee_id
            AND nc.id <> c.id
            AND nc.status = 'ACTIVE'
            AND c.end_date IS NOT NULL
            AND (nc.end_date IS NULL OR nc.end_date > c.end_date)
          )
        )
          AND nc.status NOT IN ('DRAFT', 'REJECTED')
          AND COALESCE(nc.approval_status, 'SIGNED') NOT IN ('DRAFT', 'PENDING_APPROVAL', 'REJECTED')
        ORDER BY nc.id DESC
        LIMIT 1
      ) AS renewed_to_contract_code`;

export const validateContractFilters = (query = {}) => {
  const status = normalizeText(query.status || "ALL").toUpperCase();

  if (!STATUS_FILTERS.includes(status)) {
    return { error: "Trạng thái hợp đồng không hợp lệ" };
  }

  const departmentId = parsePositiveInt(query.department_id);

  if (
    query.department_id !== undefined &&
    query.department_id !== "" &&
    !departmentId
  ) {
    return { error: "Phòng ban lọc không hợp lệ" };
  }

  const contractType = normalizeText(query.contract_type).slice(0, 100);
  const keyword = normalizeText(query.keyword || query.q).slice(0, 100);

  return { filters: { status, departmentId, contractType, keyword } };
};

export const validateContractPayload = (payload = {}) => {
  const candidateId = parsePositiveInt(payload.candidate_id);
  const offerId = parsePositiveInt(payload.offer_id);
  const employeeId = parsePositiveInt(payload.employee_id);
  if (!employeeId && !candidateId && !offerId) {
    return { error: "Vui lòng chọn nhân viên ký hợp đồng" };
  }

  const contractCode = normalizeText(payload.contract_code).slice(0, 50);
  if (!contractCode) return { error: "Mã hợp đồng không được để trống" };

  const contractType = normalizeText(payload.contract_type).slice(0, 100);
  if (!contractType) return { error: "Vui lòng chọn loại hợp đồng" };

  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const startDate = normalizeText(payload.start_date);
  if (!datePattern.test(startDate)) {
    return { error: "Ngày bắt đầu không hợp lệ" };
  }

  let endDate = normalizeText(payload.end_date) || null;

  if (endDate && !datePattern.test(endDate)) {
    return { error: "Ngày kết thúc không hợp lệ" };
  }

  if (!endDate && !isIndefiniteContract(contractType)) {
    return {
      error: "Hợp đồng xác định thời hạn bắt buộc phải có ngày kết thúc",
    };
  }

  if (endDate && endDate < startDate) {
    return { error: "Ngày kết thúc phải sau ngày bắt đầu" };
  }

  if (isIndefiniteContract(contractType)) endDate = null;

  const signedSalary = Number(payload.signed_salary);
  if (!Number.isFinite(signedSalary) || signedSalary < 0) {
    return { error: "Lương ký hợp đồng không hợp lệ" };
  }

  const insuranceSalary = Number(payload.insurance_salary);
  if (!Number.isFinite(insuranceSalary) || insuranceSalary < 0) {
    return { error: "Lương đóng BHXH không hợp lệ" };
  }

  const status = normalizeText(payload.status || "DRAFT").toUpperCase();
  if (!CREATABLE_CONTRACT_STATUSES.has(status)) {
    return { error: "Trạng thái hợp đồng không hợp lệ" };
  }

  const replacesContractId = parsePositiveInt(payload.replaces_contract_id);

  return {
    payload: {
      employee_id: employeeId || null,
      candidate_id: candidateId || null,
      offer_id: offerId || null,
      contract_code: contractCode,
      contract_type: contractType,
      start_date: startDate,
      end_date: endDate,
      signed_salary: signedSalary,
      insurance_salary: insuranceSalary,
      status,
      note: normalizeText(payload.note).slice(0, 500) || null,
      replaces_contract_id: replacesContractId,
    },
  };
};

const escapeHtml = (value) =>
  normalizeText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const buildEmployeeSummaryHtml = (payload) => {
  const rows = [
    ["Mã nhân viên", payload.employee_code],
    ["Họ tên", payload.employee_name],
    ["Ngày sinh", payload.employee_dob],
    ["Giới tính", payload.employee_gender],
    ["Địa chỉ", payload.employee_address],
    ["Số điện thoại", payload.employee_phone],
    ["Email", payload.employee_email],
    ["Phòng ban", payload.employee_department],
    ["Chức vụ", payload.employee_position],
  ];

  return `<table border="1" cellpadding="6" cellspacing="0"><tbody>${rows
    .map(
      ([label, value]) =>
        `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value || "—")}</td></tr>`,
    )
    .join("")}</tbody></table>${payload.note ? `<p><strong>Ghi chú:</strong> ${escapeHtml(payload.note)}</p>` : ""
    }`;
};

const resolveTemplatePath = (templateFilePath) => {
  const relativePath = normalizeText(templateFilePath);
  if (
    !relativePath ||
    path.isAbsolute(relativePath) ||
    relativePath.split(/[\\/]+/).includes("..")
  ) {
    throw Object.assign(new Error("Đường dẫn mẫu hợp đồng không hợp lệ"), {
      code: "INVALID_TEMPLATE_PATH",
    });
  }

  const builtinPath = resolvePathWithinRoot(CONTRACT_BUILTIN_TEMPLATE_ROOT, relativePath);
  if (builtinPath && fs.existsSync(builtinPath)) {
    return builtinPath;
  }

  const resolvedPath = resolveExistingPathWithinRoots(CONTRACT_TEMPLATE_ROOT, relativePath);
  if (resolvedPath) {
    return resolvedPath;
  }

  if (builtinPath) {
    return builtinPath;
  }

  throw Object.assign(new Error("Đường dẫn mẫu hợp đồng không hợp lệ"), {
    code: "INVALID_TEMPLATE_PATH",
  });
};

const readTemplateZip = async (template) => {
  const templatePath = resolveTemplatePath(template.template_file_path);
  const content = await fs.promises.readFile(templatePath);
  return new PizZip(content);
};

const decodeXmlText = (value) =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, "&");

const getTemplateXmlFiles = (zip) =>
  Object.keys(zip.files).filter((name) =>
    /^word\/(document|header\d*|footer\d*)\.xml$/i.test(name),
  );

const extractTemplatePlaceholders = (zip) => {
  const placeholders = new Set();

  getTemplateXmlFiles(zip).forEach((name) => {
    const xml = zip.file(name)?.asText() || "";
    const plainText = decodeXmlText(xml.replace(/<[^>]+>/g, ""));
    const matches =
      `${xml}\n${plainText}`.match(/\{([\p{L}][\p{L}\p{N}_]{0,99})\}/gu) || [];

    matches.forEach((match) => {
      placeholders.add(match.slice(1, -1));
    });
  });

  return [...placeholders];
};

const extractTemplateText = (zip) => {
  const parts = getTemplateXmlFiles(zip).map((name) => {
    const xml = zip.file(name)?.asText() || "";
    return decodeXmlText(
      xml
        .replace(/<\/w:p>/g, "\n")
        .replace(/<w:tab[^>]*\/>/g, "\t")
        .replace(/<[^>]+>/g, ""),
    );
  });

  return parts.join("\n").replace(/\n{3,}/g, "\n\n").trim();
};

const buildTemplateData = (placeholders, payload) => {
  const data = {};
  const missingFields = [];

  placeholders.forEach((placeholder) => {
    const config = TEMPLATE_FIELD_MAP[normalizeTemplateKey(placeholder)];

    if (!config) {
      missingFields.push({
        placeholder,
        label: placeholder,
        reason: "Chưa được cấu hình dữ liệu",
      });
      return;
    }

    const rawValue = config.value(payload);
    if (!normalizeText(rawValue)) {
      if (config.optional) {
        data[placeholder] = config.fallback ?? "";
        return;
      }
      missingFields.push({
        placeholder,
        label: config.label,
        reason: "Chưa có dữ liệu",
      });
      return;
    }

    data[placeholder] = rawValue;
  });

  return { data, missingFields };
};

const DOT_HEADER_FIELD_MAP = [
  { label: "Số", value: (p) => p.contract_code, patternType: "code" },
];

const DOT_FIELD_MAP = [
  { label: "Ngày, tháng, năm sinh", value: (p) => formatDisplayDate(p.employee_dob), patternType: "date" },
  { label: "Ngày sinh", value: (p) => formatDisplayDate(p.employee_dob), patternType: "date" },
  { label: "Họ và tên", value: (p) => p.employee_name },
  { label: "Họ tên", value: (p) => p.employee_name },
  { label: "Mã nhân viên", value: (p) => p.employee_code },
  { label: "Giới tính", value: (p) => formatGender(p.employee_gender) },
  { label: "Địa chỉ thường trú", value: (p) => p.employee_address },
  { label: "Địa chỉ hiện tại", value: (p) => p.employee_address },
  { label: "Địa chỉ liên hệ", value: (p) => p.employee_address },
  { label: "Nơi ở hiện tại", value: (p) => p.employee_address },
  { label: "Địa chỉ", value: (p) => p.employee_address },
  { label: "Số điện thoại", value: (p) => p.employee_phone },
  { label: "Điện thoại", value: (p) => p.employee_phone },
  { label: "Email", value: (p) => p.employee_email },
  { label: "Phòng ban công tác", value: (p) => p.employee_department },
  { label: "Phòng/Ban", value: (p) => p.employee_department },
  { label: "Phòng ban", value: (p) => p.employee_department },
  { label: "Bộ phận tiếp nhận", value: (p) => p.employee_department },
  { label: "Chức danh / Vị trí công việc", value: (p) => p.employee_position },
  { label: "Chức danh công việc", value: (p) => p.employee_position },
  { label: "Vị trí công việc", value: (p) => p.employee_position },
  { label: "Chức vụ", value: (p) => p.employee_position },
  { label: "Chức danh", value: (p) => p.employee_position },
  { label: "Ngày bắt đầu làm việc", value: (p) => formatDisplayDate(p.start_date), patternType: "date" },
  { label: "Ngày có hiệu lực", value: (p) => formatDisplayDate(p.start_date), patternType: "date" },
  { label: "Thời gian bắt đầu", value: (p) => formatDisplayDate(p.start_date), patternType: "date" },
  { label: "Ngày bắt đầu", value: (p) => formatDisplayDate(p.start_date), patternType: "date" },
  { label: "Thời gian kết thúc", value: (p) => formatDisplayDate(p.end_date), patternType: "date" },
  { label: "Ngày kết thúc", value: (p) => formatDisplayDate(p.end_date), patternType: "date" },
  { label: "Mức lương chính thức dự kiến", value: (p) => formatCurrency(p.base_salary) },
  { label: "Mức lương ký hợp đồng", value: (p) => formatCurrency(p.base_salary) },
  { label: "Mức lương cơ bản", value: (p) => formatCurrency(p.base_salary) },
  { label: "Lương cơ bản", value: (p) => formatCurrency(p.base_salary) },
  { label: "Mức lương", value: (p) => formatCurrency(p.base_salary) },
  { label: "Phụ cấp", value: (p) => formatCurrency(p.allowance) },
];

const escapeXmlDocxText = (value) =>
  normalizeText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const escapeXmlDocxTextPreserveSpace = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const escapeRegExpDocx = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getParagraphPlainText = (paragraphXml) => {
  let text = "";
  const tRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
  let match;
  while ((match = tRegex.exec(paragraphXml)) !== null) {
    text += decodeXmlText(match[1] || "");
  }
  return text;
};

const replaceDottedSpanAcrossRuns = (paragraphXml, label, replacementValue, patternType = "default") => {
  const tMatches = [];
  const tRegex = /(<w:t(?:\s[^>]*)?>)([\s\S]*?)(<\/w:t>)/g;
  let match;
  while ((match = tRegex.exec(paragraphXml)) !== null) {
    tMatches.push({
      start: match.index,
      end: match.index + match[0].length,
      openTag: match[1],
      rawText: match[2],
      text: decodeXmlText(match[2]),
      closeTag: match[3],
    });
  }
  if (!tMatches.length) return paragraphXml;

  const fullText = tMatches.map((item) => item.text).join("");
  const dotsClass =
    patternType === "date"
      ? "[.\\u2026_/\\s]{3,}"
      : patternType === "code"
        ? "[.\\u2026_\\-/0-9A-Za-zÀ-ỹ]{2,}"
        : "[.\\u2026_\\s]{2,}";
  const pattern = new RegExp(
    `(${escapeRegExpDocx(label)})(\\s*:\\s*)(${dotsClass})`,
    "g",
  );

  const edits = [];
  let m;
  while ((m = pattern.exec(fullText)) !== null) {
    const dotsOnly = m[3];
    if (!/[.\u2026_]{2,}/.test(dotsOnly)) continue;
    const replaceStart = m.index + m[1].length + m[2].length;
    const replaceEnd = replaceStart + dotsOnly.length;
    const needsLeadingSpace = !/\s$/.test(m[2]);
    const trailingSpace = /\s+$/.test(dotsOnly) ? " " : "";
    edits.push({
      start: replaceStart,
      end: replaceEnd,
      text: `${needsLeadingSpace ? " " : ""}${replacementValue}${trailingSpace}`,
    });
  }
  if (!edits.length) return paragraphXml;

  let cursor = 0;
  const nodeRanges = tMatches.map((item) => {
    const range = { ...item, charStart: cursor, charEnd: cursor + item.text.length, nextText: item.text };
    cursor += item.text.length;
    return range;
  });

  for (let i = edits.length - 1; i >= 0; i -= 1) {
    const edit = edits[i];
    let inserted = false;
    for (const node of nodeRanges) {
      if (node.charEnd <= edit.start || node.charStart >= edit.end) continue;
      const localStart = Math.max(0, edit.start - node.charStart);
      const localEnd = Math.min(node.nextText.length, edit.end - node.charStart);
      const insertText = inserted ? "" : edit.text;
      inserted = true;
      node.nextText =
        node.nextText.slice(0, localStart) + insertText + node.nextText.slice(localEnd);
    }
  }

  let rebuilt = "";
  let xmlCursor = 0;
  for (const node of nodeRanges) {
    rebuilt += paragraphXml.slice(xmlCursor, node.start);
    const openTag = node.openTag.includes("xml:space")
      ? node.openTag
      : node.openTag.replace(/^<w:t/, '<w:t xml:space="preserve"');
    rebuilt += `${openTag}${escapeXmlDocxTextPreserveSpace(node.nextText)}${node.closeTag}`;
    xmlCursor = node.end;
  }
  rebuilt += paragraphXml.slice(xmlCursor);
  return rebuilt;
};

const fillDottedFieldsInXml = (xml, payload) => {
  const activeHeaderFields = DOT_HEADER_FIELD_MAP.map((field) => ({
    label: field.label,
    value: normalizeText(field.value(payload)),
    patternType: field.patternType || "default",
  })).filter((item) => Boolean(item.value));

  const activeFields = DOT_FIELD_MAP.map((field) => ({
    label: field.label,
    value: normalizeText(field.value(payload)),
    patternType: field.patternType || "default",
  })).filter((item) => Boolean(item.value));

  if (!activeFields.length && !activeHeaderFields.length) return xml;

  let inPartyASection = false;

  return xml.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, (paragraphXml) => {
    const plain = getParagraphPlainText(paragraphXml).trim();
    const upper = plain.toUpperCase();

    if (/^BÊN\s*A\b/.test(upper)) {
      inPartyASection = true;
      return paragraphXml;
    }
    if (/^(BÊN\s*B\b|ĐIỀU\s+\d+|HAI\s+BÊN\b|SAU\s+ĐÂY\s+GỌI\s+LÀ\s+BÊN\s+A)/.test(upper)) {
      inPartyASection = false;
    }

    let nextParagraph = paragraphXml;
    for (const field of activeHeaderFields) {
      nextParagraph = replaceDottedSpanAcrossRuns(
        nextParagraph,
        field.label,
        field.value,
        field.patternType,
      );
    }

    if (inPartyASection) {
      return nextParagraph;
    }

    for (const field of activeFields) {
      nextParagraph = replaceDottedSpanAcrossRuns(
        nextParagraph,
        field.label,
        field.value,
        field.patternType,
      );
    }
    return nextParagraph;
  });
};

const fillDottedFields = (zip, payload) => {
  getTemplateXmlFiles(zip).forEach((name) => {
    const xml = zip.file(name)?.asText() || "";
    const replaced = fillDottedFieldsInXml(xml, payload);
    if (replaced !== xml) zip.file(name, Buffer.from(replaced, "utf8"));
  });
};

const normalizePreviewPayload = (payload = {}) => ({
  contract_code: normalizeText(payload.contract_code),
  contract_type: normalizeText(payload.contract_type).toUpperCase(),
  start_date: normalizeText(payload.start_date),
  end_date: normalizeText(payload.end_date),
  base_salary:
    payload.base_salary !== undefined && payload.base_salary !== ""
      ? Number(payload.base_salary)
      : NaN,
  allowance:
    payload.allowance !== undefined && payload.allowance !== ""
      ? Number(payload.allowance)
      : NaN,
  employee_code: normalizeText(payload.employee_code),
  employee_name: normalizeText(payload.employee_name),
  employee_dob: normalizeText(payload.employee_dob),
  employee_gender: normalizeText(payload.employee_gender),
  employee_address: normalizeText(payload.employee_address),
  employee_phone: normalizeText(payload.employee_phone),
  employee_email: normalizeText(payload.employee_email),
  employee_department: normalizeText(payload.employee_department),
  employee_position: normalizeText(payload.employee_position),
  note: normalizeText(payload.note),
});

const buildPreviewTemplateData = (placeholders, payload) => {
  const data = {};
  const isIndef = ["INDEFINITE", "FREELANCE"].includes(payload.contract_type);

  placeholders.forEach((placeholder) => {
    const key = normalizeTemplateKey(placeholder);
    const config = TEMPLATE_FIELD_MAP[key];
    if (!config) {
      data[placeholder] = `{${placeholder}}`;
      return;
    }

    const rawValue = config.value(payload);
    if (normalizeText(rawValue)) {
      data[placeholder] = rawValue;
      return;
    }

    if ((key === "ngayketthuc" || key === "enddate") && isIndef) {
      data[placeholder] = "Không xác định thời hạn";
      return;
    }

    data[placeholder] = `{${placeholder}}`;
  });

  return data;
};

const normalizeDoubleBracesInZip = (zip) => {
  getTemplateXmlFiles(zip).forEach((name) => {
    const xml = zip.file(name)?.asText() || "";
    const replaced = xml.replace(/\{\{([\p{L}][\p{L}\p{N}_]{0,99})\}\}/gu, "{$1}");
    if (replaced !== xml) zip.file(name, Buffer.from(replaced, "utf8"));
  });
};

export const renderPreviewDocxBuffer = (sourceBuffer, rawPayload = {}) => {
  const payload = normalizePreviewPayload(rawPayload);
  const zip = new PizZip(sourceBuffer);
  normalizeDoubleBracesInZip(zip);

  const placeholders = extractTemplatePlaceholders(zip);
  const data = buildPreviewTemplateData(placeholders, payload);

  let renderedZip = zip;
  try {
    const document = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: (part) => (part?.value ? `{${part.value}}` : ""),
    });
    document.render(data);
    renderedZip = document.getZip();
  } catch {
    // Fallback: replace single-brace placeholders directly if the uploaded DOCX has malformed docxtemplater tags
    renderedZip = new PizZip(sourceBuffer);
    normalizeDoubleBracesInZip(renderedZip);
    getTemplateXmlFiles(renderedZip).forEach((name) => {
      let xml = renderedZip.file(name)?.asText() || "";
      Object.entries(data).forEach(([placeholder, val]) => {
        if (val && val !== `{${placeholder}}`) {
          xml = xml.replace(
            new RegExp(`\\{${escapeRegExpDocx(placeholder)}\\}`, "g"),
            escapeXmlDocxText(val),
          );
        }
      });
      renderedZip.file(name, Buffer.from(xml, "utf8"));
    });
  }

  fillDottedFields(renderedZip, payload);

  return renderedZip.generate({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
};

export const renderContractTemplatePreviewDocx = async (templateId, payload = {}) => {
  const template = await getTemplateById(templateId);
  if (!template) return { notFound: true };

  try {
    const filePath = resolveTemplatePath(template.template_file_path);
    const sourceBuffer = await fs.promises.readFile(filePath);
    const buffer = renderPreviewDocxBuffer(sourceBuffer, payload);
    return {
      success: true,
      name: template.name,
      buffer,
    };
  } catch (error) {
    if (error.code === "INVALID_TEMPLATE_PATH" || error.code === "ENOENT") {
      return { missingFile: true };
    }
    throw error;
  }
};

export const renderContractTemplatePreviewHtml = async (templateId, payload = {}) => {
  const docxRes = await renderContractTemplatePreviewDocx(templateId, payload);
  if (!docxRes.success) return docxRes;
  const parsed = parseUploadedDocxBuffer(docxRes.buffer);
  return {
    success: true,
    name: docxRes.name,
    ...parsed,
  };
};

const extractRunHtmlFromParagraphXml = (paragraphXml) => {
  const runs = [];
  const runRegex = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
  let runMatch;

  while ((runMatch = runRegex.exec(paragraphXml)) !== null) {
    const runXml = runMatch[1];
    const rPrMatch = runXml.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/);
    const rPr = rPrMatch ? rPrMatch[1] : "";

    const isBold =
      /<w:b(?:\s+w:val="(?:true|1)")?\s*\/>/i.test(rPr) &&
      !/<w:b\s+w:val="(?:false|0)"/i.test(rPr);
    const isItalic =
      /<w:i(?:\s+w:val="(?:true|1)")?\s*\/>/i.test(rPr) &&
      !/<w:i\s+w:val="(?:false|0)"/i.test(rPr);
    const isUnderline =
      /<w:u\b/i.test(rPr) && !/<w:u\b[^>]*w:val="none"/i.test(rPr);
    const isStrike =
      /<w:strike(?:\s+w:val="(?:true|1)")?\s*\/>/i.test(rPr) &&
      !/<w:strike\s+w:val="(?:false|0)"/i.test(rPr);

    const szMatch = rPr.match(/<w:sz\b[^>]*w:val="(\d+)"/i);
    const fontSizePt = szMatch ? Number(szMatch[1]) / 2 : null;

    const colorMatch = rPr.match(/<w:color\b[^>]*w:val="([0-9A-Fa-f]{6})"/i);
    const fontColor = colorMatch && colorMatch[1].toUpperCase() !== "000000" ? `#${colorMatch[1]}` : null;

    const fontMatch = rPr.match(/<w:rFonts\b[^>]*w:(?:ascii|hAnsi)="([^"]+)"/i);
    const fontFamily = fontMatch ? fontMatch[1] : null;

    let runContent = "";
    const pieceRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:br\b[^>]*\/>|<w:tab\b[^>]*\/>/g;
    let pieceMatch;
    while ((pieceMatch = pieceRegex.exec(runXml)) !== null) {
      if (pieceMatch[0].startsWith("<w:br")) {
        runContent += "<br>";
      } else if (pieceMatch[0].startsWith("<w:tab")) {
        runContent += "&nbsp;&nbsp;&nbsp;&nbsp;";
      } else {
        const decoded = decodeXmlText(pieceMatch[1] || "");
        runContent += escapeHtml(decoded);
      }
    }

    if (!runContent) continue;

    const styles = [];
    if (fontFamily) styles.push(`font-family:'${fontFamily.replace(/'/g, "")}',serif`);
    if (fontSizePt && Number.isFinite(fontSizePt)) styles.push(`font-size:${fontSizePt}pt`);
    if (fontColor) styles.push(`color:${fontColor}`);
    if (isUnderline) styles.push("text-decoration:underline");
    if (isStrike) styles.push("text-decoration:line-through");

    let htmlPiece = runContent;
    if (isBold) htmlPiece = `<strong>${htmlPiece}</strong>`;
    if (isItalic) htmlPiece = `<em>${htmlPiece}</em>`;
    if (styles.length) {
      htmlPiece = `<span style="${styles.join(";")}">${htmlPiece}</span>`;
    }
    runs.push(htmlPiece);
  }

  return runs.join("");
};

const extractParagraphHtml = (paragraphXml) => {
  const pPrMatch = paragraphXml.match(/<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/);
  const pPr = pPrMatch ? pPrMatch[1] : "";

  const jcMatch = pPr.match(/<w:jc\b[^>]*w:val="(left|center|right|both|justify)"/i);
  const rawAlign = jcMatch ? jcMatch[1].toLowerCase() : "";
  const textAlign =
    rawAlign === "both" ? "justify" : ["left", "center", "right", "justify"].includes(rawAlign) ? rawAlign : "";

  const indMatch = pPr.match(/<w:ind\b([^>]*)\/>/i);
  const indAttrs = indMatch ? indMatch[1] : "";
  const leftTwips = indAttrs.match(/w:left="(\d+)"/i);
  const firstLineTwips = indAttrs.match(/w:firstLine="(\d+)"/i);

  const spacingMatch = pPr.match(/<w:spacing\b([^>]*)\/>/i);
  const spacingAttrs = spacingMatch ? spacingMatch[1] : "";
  const beforeTwips = spacingAttrs.match(/w:before="(\d+)"/i);
  const afterTwips = spacingAttrs.match(/w:after="(\d+)"/i);

  const hasBottomBorder =
    /<w:pBdr\b[^>]*>[\s\S]*?<w:bottom\b(?![^>]*w:val="(?:none|nil)")/i.test(pPr);

  const styles = [];
  if (textAlign) styles.push(`text-align:${textAlign}`);
  if (leftTwips && Number(leftTwips[1]) > 0) {
    styles.push(`margin-left:${Math.round(Number(leftTwips[1]) / 15)}px`);
  }
  if (firstLineTwips && Number(firstLineTwips[1]) > 0) {
    styles.push(`text-indent:${Math.round(Number(firstLineTwips[1]) / 15)}px`);
  }
  const marginTopPx = beforeTwips ? Math.round(Number(beforeTwips[1]) / 20) : 0;
  const marginBottomPx = afterTwips ? Math.max(4, Math.round(Number(afterTwips[1]) / 20)) : 6;
  styles.push(`margin:${marginTopPx}px 0 ${marginBottomPx}px 0`);
  if (hasBottomBorder) styles.push("border-bottom:1px solid #9ca3af;padding-bottom:4px");

  const innerHtml = extractRunHtmlFromParagraphXml(paragraphXml);
  return `<p style="${styles.join(";")}">${innerHtml || "<br>"}</p>`;
};

const extractTableHtml = (tableXml) => {
  const tblPrMatch = tableXml.match(/<w:tblPr\b[^>]*>([\s\S]*?)<\/w:tblPr>/);
  const tblPr = tblPrMatch ? tblPrMatch[1] : "";
  const bordersMatch = tblPr.match(/<w:tblBorders\b[^>]*>([\s\S]*?)<\/w:tblBorders>/);
  const bordersXml = bordersMatch ? bordersMatch[1] : "";
  const isBorderless =
    Boolean(bordersXml) &&
    !/w:val="(?!none|nil)[^"]+"/i.test(bordersXml);

  const rowRegex = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
  const rowsHtml = [];
  let rowMatch;
  while ((rowMatch = rowRegex.exec(tableXml)) !== null) {
    const cellRegex = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
    const cellsHtml = [];
    let cellMatch;
    while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
      const cellXml = cellMatch[1];
      const spanMatch = cellXml.match(/<w:gridSpan\b[^>]*w:val="(\d+)"/i);
      const colspanAttr = spanMatch && Number(spanMatch[1]) > 1 ? ` colspan="${Number(spanMatch[1])}"` : "";

      const cellParagraphs = [];
      const pRegex = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
      let pMatch;
      while ((pMatch = pRegex.exec(cellXml)) !== null) {
        cellParagraphs.push(extractParagraphHtml(pMatch[0]));
      }
      const cellStyle = isBorderless
        ? "border:none;padding:6px 8px;vertical-align:top;"
        : "border:1px solid #9ca3af;padding:6px 8px;vertical-align:top;";
      cellsHtml.push(`<td${colspanAttr} style="${cellStyle}">${cellParagraphs.join("") || "<p><br></p>"}</td>`);
    }
    if (cellsHtml.length) {
      rowsHtml.push(`<tr>${cellsHtml.join("")}</tr>`);
    }
  }

  if (!rowsHtml.length) return "";
  const tableStyle = isBorderless
    ? "width:100%;border-collapse:collapse;border:none;margin:12px 0;"
    : "width:100%;border-collapse:collapse;margin:12px 0;";
  const borderlessAttr = isBorderless ? ' data-borderless="true"' : "";
  return `<table${borderlessAttr} style="${tableStyle}"><tbody>${rowsHtml.join("")}</tbody></table>`;
};

const extractDocxRichHtml = (zip) => {
  const xml = zip.file("word/document.xml")?.asText() || "";
  const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const blocks = [];
  let index = 0;
  while (index < bodyXml.length) {
    const nextP = bodyXml.indexOf("<w:p", index);
    const nextTbl = bodyXml.indexOf("<w:tbl", index);

    const hasP = nextP !== -1 && /^<w:p[\s>]/.test(bodyXml.slice(nextP, nextP + 6));
    const hasTbl = nextTbl !== -1 && /^<w:tbl[\s>]/.test(bodyXml.slice(nextTbl, nextTbl + 8));

    if (!hasP && !hasTbl) {
      if (nextP !== -1 || nextTbl !== -1) {
        const skip = Math.min(
          nextP === -1 ? Infinity : nextP,
          nextTbl === -1 ? Infinity : nextTbl,
        );
        index = skip + 4;
        continue;
      }
      break;
    }

    if (hasTbl && (!hasP || nextTbl < nextP)) {
      const endTbl = bodyXml.indexOf("</w:tbl>", nextTbl);
      if (endTbl === -1) break;
      const tblXml = bodyXml.slice(nextTbl, endTbl + "</w:tbl>".length);
      const html = extractTableHtml(tblXml);
      if (html) blocks.push(html);
      index = endTbl + "</w:tbl>".length;
    } else {
      const endP = bodyXml.indexOf("</w:p>", nextP);
      if (endP === -1) break;
      const pXml = bodyXml.slice(nextP, endP + "</w:p>".length);
      blocks.push(extractParagraphHtml(pXml));
      index = endP + "</w:p>".length;
    }
  }

  return blocks.join("\n");
};

const generateFilledContractDocx = async (template, payload) => {
  const zip = await readTemplateZip(template);
  const placeholders = extractTemplatePlaceholders(zip);
  const { data, missingFields } = buildTemplateData(placeholders, payload);

  if (missingFields.length) {
    return { missingFields };
  }

  const document = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: (part) => {
      const placeholder = String(part?.value || "").trim();
      throw Object.assign(new Error("Thiếu dữ liệu mẫu hợp đồng"), {
        code: "MISSING_TEMPLATE_VALUE",
        placeholder,
      });
    },
  });
  try {
    document.render(data);
  } catch (error) {
    if (error.code === "MISSING_TEMPLATE_VALUE") {
      const placeholder = error.placeholder || "?";
      return {
        missingFields: [
          {
            placeholder,
            label: placeholder,
            reason: "Chưa có dữ liệu",
          },
        ],
      };
    }
    throw error;
  }

  const renderedZip = document.getZip();
  fillDottedFields(renderedZip, payload);

  const output = renderedZip.generate({
    type: "nodebuffer",
    compression: "DEFLATE",
  });

  const directory = path.resolve(
    CONTRACT_DRAFT_ROOT,
    String(new Date().getFullYear()),
  );
  await fs.promises.mkdir(directory, { recursive: true });

  const filename = `${crypto.randomUUID()}.docx`;
  const absolutePath = path.join(directory, filename);
  await fs.promises.writeFile(absolutePath, output);

  return {
    relativePath: toStoredRelativePath(absolutePath),
    absolutePath,
    placeholders,
  };
};

export const validateDraftContractPayload = (payload = {}, file = null) => {
  const candidateId = parsePositiveInt(payload.candidate_id);
  const offerId = parsePositiveInt(payload.offer_id);
  const employeeId = parsePositiveInt(payload.employee_id);
  if (!employeeId && !candidateId && !offerId) {
    return { error: "Vui lòng chọn nhân viên ký hợp đồng" };
  }

  const contractCode = normalizeText(payload.contract_code).slice(0, 50);
  if (!contractCode) return { error: "Mã hợp đồng không được để trống" };

  const contractType = normalizeText(payload.contract_type).toUpperCase();
  if (!DRAFT_CONTRACT_TYPES.includes(contractType)) {
    return { error: "Loại hợp đồng không hợp lệ" };
  }

  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const startDate = normalizeText(payload.start_date);
  if (!datePattern.test(startDate)) {
    return { error: "Ngày bắt đầu không hợp lệ" };
  }

  let endDate = normalizeText(payload.end_date) || null;
  if (endDate && !datePattern.test(endDate)) {
    return { error: "Ngày kết thúc không hợp lệ" };
  }

  const noEndDate = ["INDEFINITE", "FREELANCE"].includes(contractType);
  if (!endDate && !noEndDate) {
    return { error: "Hợp đồng xác định thời hạn bắt buộc phải có ngày kết thúc" };
  }
  if (endDate && endDate < startDate) {
    return { error: "Ngày kết thúc phải sau ngày bắt đầu" };
  }
  if (noEndDate) endDate = null;

  const baseSalary = Number(payload.base_salary);
  if (!Number.isFinite(baseSalary) || baseSalary < 0) {
    return { error: "Lương ký hợp đồng không hợp lệ" };
  }

  const allowance = Number(payload.allowance);
  if (!Number.isFinite(allowance) || allowance < 0) {
    return { error: "Lương đóng BHXH không hợp lệ" };
  }

  const creationMethod = normalizeText(payload.creation_method).toUpperCase();
  if (!CREATE_METHODS.includes(creationMethod)) {
    return { error: "Cách tạo hợp đồng không hợp lệ" };
  }

  let templateId = null;
  if (creationMethod === "FROM_TEMPLATE") {
    templateId = parsePositiveInt(payload.template_id);
    if (!templateId) return { error: "Vui lòng chọn mẫu hợp đồng Word" };
  } else if (!file) {
    return { error: "Vui lòng upload file hợp đồng DOCX" };
  }

  if (
    file &&
    !/\.docx$/i.test(path.extname(file.originalname || file.filename || ""))
  ) {
    return { error: "Chỉ chấp nhận file hợp đồng định dạng .docx" };
  }

  return {
    payload: {
      employee_id: employeeId || null,
      candidate_id: candidateId || null,
      offer_id: offerId || null,
      contract_code: contractCode,
      contract_type: contractType,
      start_date: startDate,
      end_date: endDate,
      base_salary: baseSalary,
      allowance,
      creation_method: creationMethod,
      template_id: templateId,
      employee_code: normalizeText(payload.employee_code).slice(0, 50),
      employee_name: normalizeText(payload.employee_name).slice(0, 255),
      employee_dob: normalizeText(payload.employee_dob).slice(0, 10),
      employee_gender: normalizeText(payload.employee_gender).slice(0, 20),
      employee_address: normalizeText(payload.employee_address).slice(0, 500),
      employee_phone: normalizeText(payload.employee_phone).slice(0, 50),
      employee_email: normalizeText(payload.employee_email).slice(0, 255),
      employee_department: normalizeText(payload.employee_department).slice(0, 255),
      employee_position: normalizeText(payload.employee_position).slice(0, 255),
      note: normalizeText(payload.note).slice(0, 500),
    },
  };
};

const resolveTemplateRowWithBuiltinFallback = (row) => {
  if (!row) return null;

  let hasOwnFile = false;
  if (row.template_file_path) {
    try {
      const ownPath = resolveTemplatePath(row.template_file_path);
      hasOwnFile = fs.existsSync(ownPath) && fs.statSync(ownPath).isFile();
    } catch {
      hasOwnFile = false;
    }
  }

  if (hasOwnFile) {
    return { ...row, is_builtin_fallback: false };
  }

  const builtin = BUILTIN_CONTRACT_TEMPLATES[String(row.contract_type || "").trim().toUpperCase()];
  const fallbackRelativePath = resolveBuiltinTemplateRelativePath(row.contract_type);
  if (builtin && fallbackRelativePath) {
    return {
      ...row,
      name: builtin.name,
      display_name: builtin.display_name,
      template_file_path: fallbackRelativePath,
      is_builtin_fallback: true,
    };
  }

  return { ...row, is_builtin_fallback: false };
};

const buildTemplateSummary = (rawRow) => {
  const row = resolveTemplateRowWithBuiltinFallback(rawRow);
  const builtin = BUILTIN_CONTRACT_TEMPLATES[String(row.contract_type || "").trim().toUpperCase()];
  let hasFile = false;
  let fileSize = null;
  let fileUpdatedAt = null;

  if (row.template_file_path) {
    try {
      const filePath = resolveTemplatePath(row.template_file_path);
      const stats = fs.statSync(filePath);
      hasFile = stats.isFile();
      fileSize = stats.size;
      fileUpdatedAt = stats.mtime.toISOString();
    } catch {
      hasFile = false;
    }
  }

  return {
    id: row.id,
    name: row.name,
    display_name: row.display_name || builtin?.display_name || row.name,
    contract_type: row.contract_type,
    contract_type_label:
      CONTRACT_TEMPLATE_TYPE_LABELS[row.contract_type] || row.contract_type,
    has_file: hasFile,
    file_name: row.name,
    file_format: "DOCX",
    file_size: fileSize,
    file_updated_at:
      !row.is_builtin_fallback && row.updated_at
        ? new Date(row.updated_at).toISOString()
        : fileUpdatedAt,
    is_builtin: Boolean(row.is_builtin || row.is_builtin_fallback),
  };
};

export const getActiveContractTemplates = async () => {
  const [rows] = await db.query(
    `SELECT id, name, contract_type, template_file_path, updated_at
     FROM contract_templates
     WHERE is_active = 1
     ORDER BY id ASC`,
  );

  const summaries = rows.map(buildTemplateSummary);
  const coveredTypes = new Set(
    summaries
      .filter((item) => item.has_file)
      .map((item) => String(item.contract_type || "").trim().toUpperCase()),
  );

  for (const contractType of DRAFT_CONTRACT_TYPES) {
    if (coveredTypes.has(contractType)) continue;
    const builtin = BUILTIN_CONTRACT_TEMPLATES[contractType];
    const relativePath = resolveBuiltinTemplateRelativePath(contractType);
    if (!builtin || !relativePath) continue;

    summaries.push(
      buildTemplateSummary({
        id: builtin.id,
        name: builtin.name,
        display_name: builtin.display_name,
        contract_type: builtin.contract_type,
        template_file_path: relativePath,
        updated_at: null,
        is_builtin: true,
      }),
    );
  }

  return summaries;
};

const getTemplateById = async (templateId) => {
  const numericId = parsePositiveInt(templateId);
  if (!numericId) return null;

  const [rows] = await db.query(
    `SELECT id, name, contract_type, template_file_path, default_html_content
     FROM contract_templates
     WHERE id = ? AND is_active = 1
     LIMIT 1`,
    [numericId],
  );

  if (rows[0]) {
    return resolveTemplateRowWithBuiltinFallback(rows[0]);
  }

  const builtin = BUILTIN_CONTRACT_TEMPLATES_BY_ID[numericId];
  if (!builtin) return null;

  const relativePath = resolveBuiltinTemplateRelativePath(builtin.contract_type);
  if (!relativePath) return null;

  return {
    id: builtin.id,
    name: builtin.name,
    display_name: builtin.display_name,
    contract_type: builtin.contract_type,
    template_file_path: relativePath,
    default_html_content: "",
    is_builtin: true,
  };
};

const getInternshipTemplateBlock = async (contractType) => {
  if (String(contractType || "").trim().toUpperCase() !== "INTERNSHIP") {
    return null;
  }

  const [rows] = await db.query(
    `SELECT * FROM contract_templates
     WHERE contract_type = 'INTERNSHIP' AND is_active = 1
     ORDER BY id DESC LIMIT 1`,
  );
  const template = rows[0] || null;
  if (!template) {
    return null;
  }

  try {
    const filePath = resolveTemplatePath(template.template_file_path);
    const stats = await fs.promises.stat(filePath);
    if (stats.isFile()) return null;
  } catch { }

  return null;
};

export const getContractTemplatePreview = async (templateId) => {
  const template = await getTemplateById(templateId);
  if (!template) return { notFound: true };

  try {
    const zip = await readTemplateZip(template);
    const placeholders = extractTemplatePlaceholders(zip);

    return {
      success: true,
      template: {
        id: template.id,
        name: template.name,
        contract_type: template.contract_type,
      },
      placeholders: placeholders.map((placeholder) => ({
        placeholder,
        label:
          TEMPLATE_FIELD_MAP[normalizeTemplateKey(placeholder)]?.label ||
          placeholder,
        mapped: Boolean(TEMPLATE_FIELD_MAP[normalizeTemplateKey(placeholder)]),
      })),
      text: extractTemplateText(zip),
      html: extractDocxRichHtml(zip),
    };
  } catch (error) {
    if (error.code === "INVALID_TEMPLATE_PATH" || error.code === "ENOENT") {
      return { missingFile: true };
    }

    throw error;
  }
};

const decodeHtmlEntities = (str = "") =>
  String(str)
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)));

const normalizeHexColor = (value = "") => {
  const raw = String(value || "").trim();
  const hexMatch = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexMatch) {
    const h = hexMatch[1];
    return (h.length === 3 ? h.split("").map((c) => c + c).join("") : h).toUpperCase();
  }
  const rgbMatch = raw.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return [rgbMatch[1], rgbMatch[2], rgbMatch[3]]
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  }
  return undefined;
};

const parseAlignmentFromAttrs = (attrs = "") => {
  const match = String(attrs || "").match(
    /(?:text-align\s*:\s*|align\s*=\s*["']?)(left|center|right|justify)/i,
  );
  if (!match) return undefined;
  const val = match[1].toLowerCase();
  if (val === "center") return AlignmentType.CENTER;
  if (val === "right") return AlignmentType.RIGHT;
  if (val === "justify") return AlignmentType.JUSTIFIED;
  return AlignmentType.LEFT;
};

const parseFontSizeHalfPoints = (styleStr = "", sizeAttr = "") => {
  const ptMatch = String(styleStr).match(/font-size\s*:\s*([\d.]+)\s*pt/i);
  if (ptMatch) return Math.max(12, Math.min(96, Math.round(Number(ptMatch[1]) * 2)));
  const pxMatch = String(styleStr).match(/font-size\s*:\s*([\d.]+)\s*px/i);
  if (pxMatch) return Math.max(12, Math.min(96, Math.round(Number(pxMatch[1]) * 1.5)));
  const numSize = Number(sizeAttr);
  if (numSize >= 1 && numSize <= 7) {
    const map = { 1: 16, 2: 20, 3: 24, 4: 28, 5: 36, 6: 48, 7: 72 };
    return map[numSize];
  }
  return undefined;
};

const parseInlineHtmlToRuns = (html = "", baseStyle = {}) => {
  const runs = [];
  const tokenRegex = /(<\/?[a-z0-9]+(?:\s[^>]*)?>)/gi;
  const parts = String(html || "").split(tokenRegex);
  const stack = [
    {
      bold: Boolean(baseStyle.bold),
      italics: Boolean(baseStyle.italics),
      underline: Boolean(baseStyle.underline),
      strike: Boolean(baseStyle.strike),
      font: baseStyle.font || "Times New Roman",
      size: baseStyle.size || 24,
      color: baseStyle.color,
    },
  ];

  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith("<") && part.endsWith(">")) {
      const lower = part.toLowerCase();
      if (/^<br\s*\/?>$/i.test(lower)) {
        runs.push(new TextRun({ break: 1 }));
        continue;
      }
      if (lower.startsWith("</")) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      if (lower.endsWith("/>")) continue;

      const tagMatch = lower.match(/^<([a-z0-9]+)/);
      const tag = tagMatch ? tagMatch[1] : "";
      const prev = stack[stack.length - 1];
      const next = { ...prev };

      if (tag === "b" || tag === "strong") next.bold = true;
      if (tag === "i" || tag === "em") next.italics = true;
      if (tag === "u") next.underline = true;
      if (tag === "s" || tag === "strike" || tag === "del") next.strike = true;

      const styleMatch = part.match(/style\s*=\s*["']([^"']*)["']/i);
      const styleStr = styleMatch ? styleMatch[1] : "";
      if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(styleStr)) next.bold = true;
      if (/font-style\s*:\s*italic/i.test(styleStr)) next.italics = true;
      if (/text-decoration[^;]*underline/i.test(styleStr)) next.underline = true;
      if (/text-decoration[^;]*line-through/i.test(styleStr)) next.strike = true;

      const fontFamilyMatch =
        styleStr.match(/font-family\s*:\s*([^;]+)/i) ||
        part.match(/face\s*=\s*["']([^"']+)["']/i);
      if (fontFamilyMatch) {
        const cleaned = fontFamilyMatch[1].split(",")[0].replace(/["']/g, "").trim();
        if (cleaned) next.font = cleaned;
      }

      const sizeAttrMatch = part.match(/\bsize\s*=\s*["']?(\d+)["']?/i);
      const parsedSize = parseFontSizeHalfPoints(styleStr, sizeAttrMatch ? sizeAttrMatch[1] : "");
      if (parsedSize) next.size = parsedSize;

      const colorMatch =
        styleStr.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i) ||
        part.match(/\bcolor\s*=\s*["']([^"']+)["']/i);
      if (colorMatch) {
        const hex = normalizeHexColor(colorMatch[1]);
        if (hex) next.color = hex;
      }

      stack.push(next);
    } else {
      const text = decodeHtmlEntities(part);
      if (!text) continue;
      const cur = stack[stack.length - 1];
      runs.push(
        new TextRun({
          text,
          bold: cur.bold || undefined,
          italics: cur.italics || undefined,
          underline: cur.underline ? { type: UnderlineType.SINGLE } : undefined,
          strike: cur.strike || undefined,
          font: cur.font || "Times New Roman",
          size: cur.size || 24,
          color: cur.color || undefined,
        }),
      );
    }
  }

  return runs.length
    ? runs
    : [new TextRun({ text: "", font: "Times New Roman", size: 24 })];
};

const buildDocxChildrenFromHtml = (html = "") => {
  const children = [];
  const normalized = String(html || "")
    .replace(/\r\n/g, "\n")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "");

  const blockRegex =
    /<(table|h1|h2|h3|h4|p|div|li|blockquote|hr)([^>]*)>([\s\S]*?)<\/\1>|<hr[^>]*\/?>/gi;
  let lastIndex = 0;
  let match;
  let listCounter = 0;

  const pushPlainChunk = (chunk) => {
    const cleaned = decodeHtmlEntities(chunk.replace(/<[^>]+>/g, "")).trim();
    if (!cleaned) return;
    cleaned.split("\n").forEach((line) => {
      children.push(
        new Paragraph({
          spacing: { after: 120 },
          children: [new TextRun({ text: line, font: "Times New Roman", size: 24 })],
        }),
      );
    });
  };

  while ((match = blockRegex.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      pushPlainChunk(normalized.slice(lastIndex, match.index));
    }
    lastIndex = blockRegex.lastIndex;

    const fullTag = match[0];
    if (/^<hr/i.test(fullTag)) {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 120 },
          border: {
            bottom: { color: "999999", space: 1, style: BorderStyle.SINGLE, size: 6 },
          },
          children: [new TextRun({ text: "" })],
        }),
      );
      continue;
    }

    const tag = String(match[1] || "").toLowerCase();
    const attrs = match[2] || "";
    const inner = match[3] || "";

    if (tag === "table") {
      listCounter = 0;
      const isBorderless =
        /data-borderless\s*=\s*["']?true["']?/i.test(attrs) ||
        /border\s*:\s*(?:none|0)/i.test(attrs);
      const noneBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
      const tableBorders = isBorderless
        ? {
            top: noneBorder,
            bottom: noneBorder,
            left: noneBorder,
            right: noneBorder,
            insideHorizontal: noneBorder,
            insideVertical: noneBorder,
          }
        : undefined;

      const rowMatches = [...inner.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
      const tableRows = rowMatches
        .map((rMatch) => {
          const cellMatches = [...rMatch[1].matchAll(/<(t[dh])([^>]*)>([\s\S]*?)<\/\1>/gi)];
          if (!cellMatches.length) return null;
          const cells = cellMatches.map((cMatch) => {
            const isHeader = cMatch[1].toLowerCase() === "th";
            const cellAlignment = parseAlignmentFromAttrs(cMatch[2]);
            const cellInner = cMatch[3] || "";
            const innerBlocks = [
              ...cellInner.matchAll(/<(p|div|h[1-4])([^>]*)>([\s\S]*?)<\/\1>/gi),
            ];
            const cellParagraphs = innerBlocks.length
              ? innerBlocks.map((bMatch) => {
                  const pAlign = parseAlignmentFromAttrs(bMatch[2]) || cellAlignment;
                  return new Paragraph({
                    alignment: pAlign,
                    spacing: { before: 40, after: 60 },
                    children: parseInlineHtmlToRuns(bMatch[3], {
                      bold: isHeader,
                      size: isBorderless ? 24 : 22,
                    }),
                  });
                })
              : [
                  new Paragraph({
                    alignment: cellAlignment,
                    spacing: { before: 60, after: 60 },
                    children: parseInlineHtmlToRuns(cellInner, {
                      bold: isHeader,
                      size: isBorderless ? 24 : 22,
                    }),
                  }),
                ];

            return new TableCell({
              borders: tableBorders,
              children: cellParagraphs,
            });
          });
          return new TableRow({ children: cells });
        })
        .filter(Boolean);

      if (tableRows.length) {
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: tableBorders,
            rows: tableRows,
          }),
        );
        children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
      }
      continue;
    }

    const alignment = parseAlignmentFromAttrs(attrs);
    const headingSizes = { h1: 36, h2: 32, h3: 28, h4: 26 };
    const isHeading = Boolean(headingSizes[tag]);
    const isListItem = tag === "li";
    if (!isListItem) listCounter = 0;
    else listCounter += 1;

    const runs = parseInlineHtmlToRuns(inner, {
      bold: isHeading,
      size: headingSizes[tag] || 24,
    });

    if (isListItem) {
      runs.unshift(
        new TextRun({
          text: "• ",
          font: "Times New Roman",
          size: 24,
        }),
      );
    }

    children.push(
      new Paragraph({
        alignment,
        indent: isListItem ? { left: 480 } : undefined,
        spacing: { before: isHeading ? 160 : 0, after: isHeading ? 120 : 120 },
        children: runs,
      }),
    );
  }

  if (lastIndex < normalized.length) {
    pushPlainChunk(normalized.slice(lastIndex));
  }

  return children.length
    ? children
    : [
        new Paragraph({
          spacing: { after: 120 },
          children: [new TextRun({ text: "", font: "Times New Roman", size: 24 })],
        }),
      ];
};

export const buildDocxBufferFromText = async (content = "") => {
  const raw = String(content || "");
  const looksLikeHtml = /<(p|div|h[1-4]|ul|ol|li|b|strong|i|em|u|s|strike|br|span|font|table|hr)\b/i.test(
    raw,
  );
  const children = looksLikeHtml
    ? buildDocxChildrenFromHtml(raw)
    : raw
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map(
          (line) =>
            new Paragraph({
              spacing: { after: 120 },
              children: [
                new TextRun({
                  text: line,
                  font: "Times New Roman",
                  size: 24,
                }),
              ],
            }),
        );
  const doc = new Document({
    sections: [{ properties: {}, children }],
  });
  return Packer.toBuffer(doc);
};

export const parseUploadedDocxBuffer = (buffer) => {
  const zip = new PizZip(buffer);
  return {
    text: extractTemplateText(zip),
    html: extractDocxRichHtml(zip),
    placeholders: extractTemplatePlaceholders(zip),
  };
};

export const saveContractTemplateContent = async (templateId, content = "") => {
  const template = await getTemplateById(templateId);
  if (!template) return { notFound: true };

  const buffer = await buildDocxBufferFromText(content);

  await fs.promises.mkdir(CONTRACT_TEMPLATE_ROOT, { recursive: true });
  if (template.is_builtin) {
    const overrideRelative = getBuiltinOverrideRelativePath(template.contract_type);
    const savedPath = resolvePathWithinRoot(CONTRACT_TEMPLATE_ROOT, overrideRelative);
    await fs.promises.writeFile(savedPath, buffer);
    const updated = await getTemplateById(template.id);
    return { success: true, template: updated };
  }

  const savedPath = path.join(CONTRACT_TEMPLATE_ROOT, `${crypto.randomUUID()}.docx`);
  const templateFilePath = toStoredRelativePath(savedPath);
  await fs.promises.writeFile(savedPath, buffer);

  await db.query(
    `UPDATE contract_templates
     SET template_file_path = ?, updated_at = NOW()
     WHERE id = ? AND is_active = 1`,
    [templateFilePath, template.id],
  );

  const updated = await getTemplateById(template.id);
  return { success: true, template: updated };
};

export const getContractTemplateFile = async (templateId) => {
  const template = await getTemplateById(templateId);
  if (!template) return { notFound: true };

  try {
    const filePath = resolveTemplatePath(template.template_file_path);
    if (!fs.existsSync(filePath)) return { missingFile: true };

    return {
      success: true,
      name: template.name,
      filePath,
    };
  } catch (error) {
    if (["INVALID_TEMPLATE_PATH", "ENOENT"].includes(error.code)) {
      return { missingFile: true };
    }
    throw error;
  }
};

const getTemplateSummaryById = async (templateId) => {
  const [rows] = await db.query(
    `SELECT id, name, contract_type, template_file_path, updated_at
     FROM contract_templates
     WHERE id = ? AND is_active = 1
     LIMIT 1`,
    [templateId],
  );

  return rows[0] ? buildTemplateSummary(rows[0]) : null;
};

export const getContractTemplateEditorConfig = async (
  user,
  templateId,
  query = {},
) => {
  if (!canManageContracts(user)) {
    return { forbidden: true };
  }

  const mode = String(query?.mode || "").toLowerCase() === "view" ? "view" : "edit";
  const canEdit = mode === "edit";

  const template = await getTemplateById(templateId);
  if (!template) return { notFound: true };

  let filePath;
  let stats;
  try {
    filePath = resolveTemplatePath(template.template_file_path);
    stats = await fs.promises.stat(filePath);
  } catch (error) {
    if (["INVALID_TEMPLATE_PATH", "ENOENT"].includes(error.code)) {
      return { missingFile: true };
    }
    throw error;
  }

  if (!stats.isFile()) return { missingFile: true };
  if (!DOC_JWT_SECRET) return { disabled: true };

  const templateName = normalizeText(template.name);
  const fileName = /\.docx$/i.test(templateName)
    ? templateName
    : `${templateName || "Mau_hop_dong"}.docx`;
  const actorId = Number(user?.employee_id || user?.user_id || 0) || null;
  const documentKey = crypto
    .createHash("sha1")
    .update(`${templateId}:${path.basename(filePath)}:${Math.floor(stats.mtimeMs)}`)
    .digest("hex");
  const tokenPayload = {
    user_id: user?.user_id || null,
    employee_id: actorId,
    role_id: user?.role_id || "",
    data_scope: user?.data_scope || "ALL",
    permissions: Array.isArray(user?.permissions) ? user.permissions : [],
  };
  const fileToken = buildDocToken({
    purpose: "contract_template_file",
    templateId,
    documentKey,
    ...tokenPayload,
  });
  const editToken = canEdit
    ? buildCallbackToken({
      purpose: "onlyoffice_template_edit",
      templateId,
      documentKey,
      ...tokenPayload,
    })
    : null;

  const config = {
    document: {
      fileType: "docx",
      key: documentKey,
      title: fileName,
      url: `${CONTRACT_PUBLIC_API_URL}/contracts/files/${fileToken}`,
      permissions: {
        download: true,
        print: true,
        copy: true,
        edit: canEdit,
        modifyContent: canEdit,
        fillForms: canEdit,
        comment: canEdit,
      },
    },
    documentType: "text",
    editorConfig: {
      mode,
      lang: "vi",
      user: {
        id: String(user?.user_id || actorId || "hr"),
        name: normalizeText(user?.full_name || user?.username) || "Người dùng",
      },
      customization: {
        autosave: canEdit,
        forcesave: canEdit,
      },
      ...(canEdit
        ? {
          callbackUrl: `${CONTRACT_PUBLIC_API_URL}/contracts/onlyoffice/callback?token=${editToken}`,
        }
        : {}),
    },
  };

  return {
    enabled: true,
    canEdit,
    mode,
    editorScriptUrl: `${ONLYOFFICE_PUBLIC_URL}/web-apps/apps/api/documents/api.js`,
    config: {
      ...config,
      token: jwt.sign(config, requireDocJwtSecret(), { noTimestamp: true }),
    },
  };
};

export const saveContractTemplate = async (user, payload = {}, file = null) => {
  const contractType = normalizeText(payload.contract_type).toUpperCase();

  if (!DRAFT_CONTRACT_TYPES.includes(contractType)) {
    return { invalidType: true };
  }
  if (!file?.path) return { missingFile: true };

  const templateBuffer = await fs.promises.readFile(file.path).catch(() => null);
  if (!validateTemplateDocxBuffer(templateBuffer).valid) {
    await fs.promises.unlink(file.path).catch(() => { });
    return { invalidFile: true };
  }

  const templateFilePath = toStoredRelativePath(file.path);
  const name = normalizeText(file.originalname).slice(0, 255) || `${contractType}.docx`;
  const createdBy = Number(user?.employee_id || user?.user_id || 0) || null;
  const replace = payload.replace === true || payload.replace === "true";

  const [existingRows] = await db.query(
    `SELECT id, name, contract_type, template_file_path, updated_at
     FROM contract_templates
     WHERE contract_type = ? AND is_active = 1
     ORDER BY id DESC
     LIMIT 1`,
    [contractType],
  );
  const existingTemplate = existingRows[0] || null;

  if (existingTemplate && !replace) {
    return { needsReplace: true, template: buildTemplateSummary(existingTemplate) };
  }

  try {
    if (existingTemplate) {
      const [updateResult] = await db.query(
        `UPDATE contract_templates
         SET name = ?, template_file_path = ?, updated_at = NOW()
         WHERE id = ? AND is_active = 1`,
        [name, templateFilePath, existingTemplate.id],
      );
      if (!updateResult.affectedRows) throw new Error("Template inactive during replacement");

      if (existingTemplate.template_file_path) {
        try {
          await fs.promises.unlink(
            resolveTemplatePath(existingTemplate.template_file_path),
          );
        } catch { }
      }

      return {
        success: true,
        replaced: true,
        template: await getTemplateSummaryById(existingTemplate.id),
      };
    }

    const [insertResult] = await db.query(
      `INSERT INTO contract_templates
        (name, contract_type, template_file_path, default_html_content, is_active, created_by)
       VALUES (?, ?, ?, '', 1, ?)`,
      [name, contractType, templateFilePath, createdBy],
    );

    return {
      success: true,
      replaced: false,
      template: await getTemplateSummaryById(insertResult.insertId),
    };
  } catch (error) {
    await cleanupFiles([file?.path]);
    throw error;
  }
};

export const createDraftContract = async (user, payload, file = null) => {
  const internshipBlock = await getInternshipTemplateBlock(payload.contract_type);
  if (internshipBlock) return internshipBlock;

  if (payload.candidate_id || payload.offer_id) {
    const [duplicateRows] = await db.query(
      `SELECT contract_code FROM (
         SELECT contract_code FROM employment_contracts
         UNION ALL
         SELECT contract_code FROM contracts
       ) AS existing_contracts
       WHERE contract_code = ?
       LIMIT 1`,
      [payload.contract_code],
    );
    if (duplicateRows.length) return { duplicateCode: true };

    let template = null;
    if (payload.creation_method === "FROM_TEMPLATE") {
      template = await getTemplateById(payload.template_id);
      if (!template || !template.template_file_path) return { invalidTemplate: true };
    } else if (file?.path) {
      const uploadedBuffer = await fs.promises.readFile(file.path).catch(() => null);
      if (!isDocxBuffer(uploadedBuffer)) return { invalidFile: true };
    } else {
      return { invalidFile: true };
    }

    const createdBy = await resolveActorEmployeeId(user);
    if (!(await isActiveContractActor(createdBy))) {
      return {
        inactiveActor: true,
        reason: "Người thực hiện không còn trong diện làm việc",
      };
    }
    if (!createdBy) return { missingCreator: true };

    let generatedFile = null;
    let contractAbsolutePath = null;
    const toDateOnly = (value) =>
      value instanceof Date
        ? value.toISOString().slice(0, 10)
        : normalizeText(value).slice(0, 10);

    try {
      const txResult = await runInTransactionWithCleanup(
        async (connection) => {
          let resolved = null;
          if (payload.offer_id) {
            resolved = await lockAndResolveOfferEmployee(
              connection,
              payload.offer_id,
              payload,
            );
            if (resolved.offerNotFound) {
              throw Object.assign(new Error("OFFER_NOT_FOUND"), {
                earlyResult: { offerNotFound: true },
              });
            }
            if (resolved.offerNotAccepted) {
              throw Object.assign(new Error("OFFER_NOT_ACCEPTED"), {
                earlyResult: { offerNotAccepted: true },
              });
            }
            if (resolved.offerAlreadyContracted) {
              throw Object.assign(new Error("OFFER_ALREADY_CONTRACTED"), {
                earlyResult: { offerAlreadyContracted: true },
              });
            }
          } else {
            resolved = await lockAndResolveCandidateEmployee(
              connection,
              payload.candidate_id,
            );
            if (resolved.candidateNotFound) {
              throw Object.assign(new Error("CANDIDATE_NOT_FOUND"), {
                earlyResult: { candidateNotFound: true },
              });
            }
            if (resolved.candidateAlreadyContracted) {
              throw Object.assign(new Error("CANDIDATE_ALREADY_CONTRACTED"), {
                earlyResult: { candidateAlreadyContracted: true },
              });
            }
          }

          const employee = resolved.employee;
          const trustedPayload = {
            ...payload,
            employee_id: employee.id,
            employee_code: payload.employee_code || employee.employee_code || "",
            employee_name: payload.employee_name || employee.full_name || "",
            employee_dob: payload.employee_dob || toDateOnly(employee.dob) || "",
            employee_gender: payload.employee_gender || employee.gender || "",
            employee_address: payload.employee_address || employee.address || "",
            employee_phone: payload.employee_phone || employee.phone || "",
            employee_email: payload.employee_email || employee.email || "",
            employee_department: payload.employee_department || employee.department_name || "",
            employee_position: payload.employee_position || employee.position_name || "",
          };

          if (payload.creation_method === "FROM_TEMPLATE") {
            generatedFile = await generateFilledContractDocx(template, trustedPayload);
            if (generatedFile.missingFields) {
              throw Object.assign(new Error("MISSING_TEMPLATE_FIELDS"), {
                earlyResult: { missingTemplateFields: generatedFile.missingFields },
              });
            }
          }

          const sourceFile = generatedFile
            ? {
                absolutePath: generatedFile.absolutePath,
                originalName: `${payload.contract_code || "contract"}.docx`,
                mimeType:
                  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                size:
                  generatedFile.size ||
                  (await fs.promises.stat(generatedFile.absolutePath)).size,
              }
            : {
                absolutePath: file.path,
                originalName: file.originalname || path.basename(file.path),
                mimeType:
                  file.mimetype ||
                  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                size: file.size || (await fs.promises.stat(file.path)).size,
              };

          const year = String(new Date().getFullYear());
          const contractDirectory = path.resolve(CONTRACT_FILE_ROOT, year);
          await fs.promises.mkdir(contractDirectory, { recursive: true });
          const storedName = `${crypto.randomUUID()}.docx`;
          contractAbsolutePath = path.join(contractDirectory, storedName);
          const contractRelativePath = toStoredRelativePath(contractAbsolutePath);
          await fs.promises.copyFile(sourceFile.absolutePath, contractAbsolutePath);

          const [insertResult] = await connection.query(
            `INSERT INTO contracts
              (contract_code, employee_id, offer_id, contract_type, start_date, end_date,
               signed_salary, insurance_salary, status, note, approval_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, 'DRAFT')`,
            [
              payload.contract_code,
              employee.id,
              payload.offer_id || null,
              payload.contract_type,
              payload.start_date,
              payload.end_date,
              payload.base_salary,
              payload.allowance,
              payload.note || null,
            ],
          );

          const contractId = Number(insertResult.insertId);

          await connection.query(
            `INSERT INTO contract_files
              (contract_id, version_no, file_name, stored_name, file_path, file_ext,
               mime_type, file_size, uploaded_by)
             VALUES (?, 1, ?, ?, ?, 'docx', ?, ?, ?)`,
            [
              contractId,
              sourceFile.originalName,
              storedName,
              contractRelativePath,
              sourceFile.mimeType,
              sourceFile.size,
              createdBy,
            ],
          );

          await connection.query(
            `INSERT INTO contract_approval_logs
              (contract_id, contract_source, actor_id, action, note)
             VALUES (?, 'CONTRACT', ?, 'CREATE', ?)`,
            [
              contractId,
              createdBy,
              payload.creation_method === "FROM_TEMPLATE"
                ? "Tạo bản nháp từ mẫu Word (người trúng tuyển)"
                : "Tạo bản nháp từ file DOCX upload (người trúng tuyển)",
            ],
          );

          if (payload.offer_id) {
            await markOfferContractCreated(connection, {
              offerId: payload.offer_id,
              candidateId: resolved.offer?.candidate_id,
              jobPostId: resolved.offer?.job_post_id,
            });
          } else {
            await markCandidateContractCreated(connection, {
              candidateId: payload.candidate_id,
              contractId,
              employeeId: employee.id,
            });
          }

          return { success: true, contract_id: contractId, employee_id: employee.id };
        },
        () => (contractAbsolutePath ? [contractAbsolutePath] : []),
      );

      return txResult;
    } catch (error) {
      if (error.earlyResult) return error.earlyResult;
      if (error.code === "ER_DUP_ENTRY") return { duplicateCode: true };
      throw error;
    } finally {
      await cleanupFiles([file?.path, generatedFile?.absolutePath]);
    }
  }

  const scope = buildScopeClause(user);

  const [employeeRows] = await db.query(
    `SELECT e.id, e.employee_code, e.full_name, e.dob, e.gender, e.address,
            e.phone, e.email,
            d.name AS department_name,
            p.title AS position_name
     FROM employees e
     LEFT JOIN departments d ON d.id = e.department_id
     LEFT JOIN positions p ON p.id = e.position_id
     WHERE ${scope.clause} AND e.id = ?
     LIMIT 1`,
    [...scope.params, payload.employee_id],
  );

  if (!employeeRows.length) return { notFound: true };

  const employee = employeeRows[0];
  const toDateOnly = (value) =>
    value instanceof Date
      ? value.toISOString().slice(0, 10)
      : normalizeText(value).slice(0, 10);
  const trustedPayload = {
    ...payload,
    employee_code: employee.employee_code || payload.employee_code || "",
    employee_name: employee.full_name || payload.employee_name || "",
    employee_dob: toDateOnly(employee.dob) || payload.employee_dob || "",
    employee_gender: employee.gender || payload.employee_gender || "",
    employee_address: employee.address || payload.employee_address || "",
    employee_phone: employee.phone || payload.employee_phone || "",
    employee_email: employee.email || payload.employee_email || "",
    employee_department: employee.department_name || payload.employee_department || "",
    employee_position: employee.position_name || payload.employee_position || "",
  };

  const [duplicateRows] = await db.query(
    `SELECT contract_code FROM (
       SELECT contract_code FROM employment_contracts
       UNION ALL
       SELECT contract_code FROM contracts
     ) AS existing_contracts
     WHERE contract_code = ?
     LIMIT 1`,
    [payload.contract_code],
  );

  if (duplicateRows.length) return { duplicateCode: true };

  let template = null;
  let generatedFile = null;
  if (payload.creation_method === "FROM_TEMPLATE") {
    template = await getTemplateById(payload.template_id);

    if (!template) return { invalidTemplate: true };
    if (!template.template_file_path) return { invalidTemplate: true };

    generatedFile = await generateFilledContractDocx(template, trustedPayload);
    if (generatedFile.missingFields) {
      return { missingTemplateFields: generatedFile.missingFields };
    }
  }

  if (!generatedFile && file?.path) {
    const uploadedBuffer = await fs.promises.readFile(file.path).catch(() => null);
    if (!isDocxBuffer(uploadedBuffer)) return { invalidFile: true };
  }

  const createdBy = await resolveActorEmployeeId(user);

  if (!(await isActiveContractActor(createdBy))) {
    if (generatedFile?.absolutePath) {
      await fs.promises.unlink(generatedFile.absolutePath).catch(() => { });
    }
    return {
      inactiveActor: true,
      reason: "Người thực hiện không còn trong diện làm việc",
    };
  }

  if (!createdBy) {
    if (generatedFile?.absolutePath) {
      await fs.promises.unlink(generatedFile.absolutePath).catch(() => { });
    }
    return { missingCreator: true };
  }

  const sourceFile = generatedFile
    ? {
      absolutePath: generatedFile.absolutePath,
      originalName: `${payload.contract_code || "contract"}.docx`,
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: generatedFile.size || (await fs.promises.stat(generatedFile.absolutePath)).size,
    }
    : file
      ? {
        absolutePath: file.path,
        originalName: file.originalname || path.basename(file.path),
        mimeType:
          file.mimetype ||
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: file.size || (await fs.promises.stat(file.path)).size,
      }
      : null;

  if (!sourceFile?.absolutePath) return { invalidFile: true };

  const year = String(new Date().getFullYear());
  const contractDirectory = path.resolve(CONTRACT_FILE_ROOT, year);
  await fs.promises.mkdir(contractDirectory, { recursive: true });
  const storedName = `${crypto.randomUUID()}.docx`;
  const contractAbsolutePath = path.join(contractDirectory, storedName);
  const contractRelativePath = toStoredRelativePath(contractAbsolutePath);

  await fs.promises.copyFile(sourceFile.absolutePath, contractAbsolutePath);

  try {
    const result = await runInTransactionWithCleanup(
      async (connection) => {
        const [insertResult] = await connection.query(
          `INSERT INTO contracts
            (contract_code, employee_id, contract_type, start_date, end_date,
             signed_salary, insurance_salary, status, note, approval_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, 'DRAFT')`,
          [
            payload.contract_code,
            payload.employee_id,
            payload.contract_type,
            payload.start_date,
            payload.end_date,
            payload.base_salary,
            payload.allowance,
            payload.note || null,
          ],
        );

        const contractId = Number(insertResult.insertId);

        await connection.query(
          `INSERT INTO contract_files
            (contract_id, version_no, file_name, stored_name, file_path, file_ext,
             mime_type, file_size, uploaded_by)
           VALUES (?, 1, ?, ?, ?, 'docx', ?, ?, ?)`,
          [
            contractId,
            sourceFile.originalName,
            storedName,
            contractRelativePath,
            sourceFile.mimeType,
            sourceFile.size,
            createdBy,
          ],
        );

        const actorId = createdBy;
        await connection.query(
          `INSERT INTO contract_approval_logs
            (contract_id, contract_source, actor_id, action, note)
           VALUES (?, 'CONTRACT', ?, 'CREATE', ?)`,
          [
            contractId,
            actorId,
            payload.creation_method === "FROM_TEMPLATE"
              ? "Tạo bản nháp từ mẫu Word"
              : "Tạo bản nháp từ file DOCX upload",
          ],
        );

        return { success: true, contract_id: contractId };
      },
      () => [contractAbsolutePath],
    );

    return result;
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") return { duplicateCode: true };
    throw error;
  } finally {
    await cleanupFiles([file?.path, generatedFile?.absolutePath]);
  }
};

const fetchLatestRenewalsByContractIds = async (contractIds = []) => {
  const ids = [
    ...new Set(
      (contractIds || [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  ];
  const map = new Map();
  if (!ids.length) return map;

  const placeholders = ids.map(() => "?").join(", ");
  let rows = [];
  try {
    [rows] = await db.query(
      `SELECT
         id,
         case_code,
         old_contract_id,
         status,
         current_stage,
         result_code,
         is_open,
         employee_intent,
         employee_intent_note,
         DATE_FORMAT(employee_responded_at, '%Y-%m-%d %H:%i:%s') AS employee_responded_at,
         employee_review_status,
         employee_review_note,
         termination_notice_status,
         closed_reason,
         DATE_FORMAT(completed_at, '%Y-%m-%d %H:%i:%s') AS completed_at,
         decline_reason,
         DATE_FORMAT(declined_at, '%Y-%m-%d %H:%i:%s') AS declined_at,
         COALESCE(renewal_round, 1) AS renewal_round
       FROM contract_renewals
       WHERE old_contract_id IN (${placeholders})
       ORDER BY COALESCE(renewal_round, 1) DESC, id DESC`,
      ids,
    );
  } catch (err) {
    const code = String(err?.code || "");
    if (code === "ER_NO_SUCH_TABLE") return map;
    if (code === "ER_BAD_FIELD_ERROR") {
      try {
        [rows] = await db.query(
          `SELECT
             id,
             case_code,
             old_contract_id,
             status,
             current_stage,
             result_code,
             is_open,
             employee_intent,
             employee_intent_note,
             DATE_FORMAT(employee_responded_at, '%Y-%m-%d %H:%i:%s') AS employee_responded_at,
             employee_review_status,
             employee_review_note,
             termination_notice_status,
             closed_reason,
             DATE_FORMAT(completed_at, '%Y-%m-%d %H:%i:%s') AS completed_at,
             NULL AS decline_reason,
             NULL AS declined_at,
             1 AS renewal_round
           FROM contract_renewals
           WHERE old_contract_id IN (${placeholders})
           ORDER BY id DESC`,
          ids,
        );
      } catch {
        return map;
      }
    } else {
      return map;
    }
  }

  for (const row of rows) {
    const cid = Number(row.old_contract_id);
    if (cid && !map.has(cid)) {
      map.set(cid, row);
    }
  }
  return map;
};

const evaluateLeavingSoonFromRenewal = (contractRow, latestRenewal) => {
  if (!contractRow || !latestRenewal) return null;
  const contractStatus = String(contractRow.status || "").trim().toUpperCase();
  const isSuperseded = Boolean(
    Number(contractRow.is_superseded) || contractRow.superseded_at,
  );
  if (isSuperseded || ["TERMINATED", "DRAFT"].includes(contractStatus)) {
    return null;
  }

  const crStatus = String(latestRenewal.status || "").trim().toUpperCase();
  const reviewStatus = String(latestRenewal.employee_review_status || "").trim().toUpperCase();
  const resultCode = String(latestRenewal.result_code || "").trim().toUpperCase();
  const terminationNotice = String(latestRenewal.termination_notice_status || "").trim().toUpperCase();
  const intent = String(latestRenewal.employee_intent || "").trim();
  const round = Math.max(1, Number(latestRenewal.renewal_round || 1) || 1);

  const isEmployeeDeclinedState =
    crStatus === "EMPLOYEE_DECLINED" || reviewStatus === "EMPLOYEE_DECLINED";
  const isNotRenewedByEmployee =
    crStatus === "NOT_RENEWED" &&
    (resultCode === "EMPLOYEE_DECLINED" ||
      intent === "Không đồng ý" ||
      terminationNotice === "CONFIRMED_EXPIRY");
  const isIntentDeclined = intent === "Không đồng ý";

  if ((isEmployeeDeclinedState || isNotRenewedByEmployee) && round >= 2) {
    return {
      code: "DECLINED_NEGOTIATION_ROUND_2",
      label:
        round === 2
          ? "Từ chối thương lượng lần 2"
          : `Từ chối thương lượng lần ${round}`,
      badge_text: "Nhân viên sắp nghỉ việc",
      case_id: Number(latestRenewal.id),
      case_code: latestRenewal.case_code || null,
      renewal_round: round,
      reason:
        latestRenewal.decline_reason ||
        latestRenewal.employee_review_note ||
        latestRenewal.closed_reason ||
        null,
      declined_at: latestRenewal.declined_at || latestRenewal.completed_at || null,
      end_date: contractRow.end_date || null,
    };
  }

  if (isNotRenewedByEmployee || isIntentDeclined) {
    return {
      code: "DECLINED_RENEWAL",
      label: "Từ chối gia hạn",
      badge_text: "Nhân viên sắp nghỉ việc",
      case_id: Number(latestRenewal.id),
      case_code: latestRenewal.case_code || null,
      renewal_round: round,
      reason:
        latestRenewal.decline_reason ||
        latestRenewal.employee_intent_note ||
        latestRenewal.closed_reason ||
        null,
      declined_at:
        latestRenewal.declined_at ||
        latestRenewal.employee_responded_at ||
        latestRenewal.completed_at ||
        null,
      end_date: contractRow.end_date || null,
    };
  }

  return null;
};

export const getContractList = async (user, filters = {}) => {
  await ensureContractWorkflowSchema();
  const { conditions, params } = buildBaseConditions(user, filters);

  if (filters.status === "DRAFT") {
    conditions.push(
      "c.status = 'DRAFT' AND COALESCE(c.approval_status, 'DRAFT') = 'DRAFT' AND (c.revision_request IS NULL OR TRIM(c.revision_request) = '') AND (c.rejection_reason IS NULL OR TRIM(c.rejection_reason) = '')",
    );
  } else if (filters.status === "PENDING_EMPLOYEE_SIGN") {
    conditions.push("c.approval_status = 'PENDING_EMPLOYEE_SIGN'");
  } else if (filters.status === "EMPLOYEE_REVISION_REQUESTED") {
    conditions.push("c.approval_status = 'EMPLOYEE_REVISION_REQUESTED'");
  } else if (filters.status === "REWORKED") {
    conditions.push(
      "c.status = 'DRAFT' AND COALESCE(c.approval_status, 'DRAFT') = 'DRAFT' AND ((c.revision_request IS NOT NULL AND TRIM(c.revision_request) <> '') OR (c.rejection_reason IS NOT NULL AND TRIM(c.rejection_reason) <> ''))",
    );
  } else if (filters.status === "EMPLOYEE_SIGNED") {
    conditions.push("c.approval_status = 'EMPLOYEE_SIGNED'");
  } else if (filters.status === "PENDING_APPROVAL") {
    conditions.push("c.approval_status = 'PENDING_APPROVAL'");
  } else if (filters.status === "REJECTED") {
    conditions.push("c.approval_status = 'REJECTED'");
  } else if (filters.status === "PENDING_SIGN") {
    conditions.push(
      "c.approval_status IN ('PENDING_APPROVAL', 'APPROVED') AND NOT EXISTS (SELECT 1 FROM contract_signatures cs WHERE cs.contract_id = c.id AND COALESCE(cs.signer_party, 'COMPANY') = 'COMPANY')",
    );
  } else if (filters.status === "SIGNED") {
    conditions.push("c.approval_status = 'SIGNED'");
  } else if (filters.status === "ACTIVE") {
    conditions.push(`${isDynamicActiveSql("c")} AND ${NOT_RENEWED_EXPIRING_SQL}`);
  } else if (filters.status === "EXPIRING_SOON") {
    conditions.push(`${isDynamicExpiringSoonSql("c")} AND ${NOT_RENEWED_EXPIRING_SQL}`);
  } else if (filters.status === "EXPIRED") {
    conditions.push(`${isDynamicExpiredSql("c")} AND ${NOT_RENEWED_EXPIRING_SQL}`);
  } else if (filters.status === "TERMINATED") {
    conditions.push("c.status = 'TERMINATED'");
  } else if (filters.status && filters.status !== "ALL") {
    conditions.push("c.status = ?");
    params.push(filters.status);
  }

  const [rows] = await db.query(
    `SELECT
      c.id,
      c.contract_code,
      c.employee_id,
      e.employee_code,
      e.full_name,
      e.email,
      e.phone,
      e.department_id,
      d.department_code,
      d.name AS department_name,
      e.position_id,
      p.position_code,
      p.title AS position_title,
      p.grade_level,
      c.contract_type,
      DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
      DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
      c.signed_salary,
      c.insurance_salary,
      c.status,
      CASE WHEN ${IS_SUPERSEDED_CONTRACT_SQL} THEN 1 ELSE 0 END AS is_superseded,
      DATE_FORMAT(c.superseded_at, '%Y-%m-%d %H:%i:%s') AS superseded_at,
      ${RENEWED_TO_SELECT_SQL},
      c.approval_status,
      DATE_FORMAT(c.employee_sent_at, '%Y-%m-%d %H:%i:%s') AS employee_sent_at,
      DATE_FORMAT(c.employee_signed_at, '%Y-%m-%d %H:%i:%s') AS employee_signed_at,
      c.signed_by_employee_id,
      c.signed_by_employee_name,
      c.signed_by_company_user_id,
      c.signed_by_company_name,
      c.approver_id,
      DATE_FORMAT(c.approved_at, '%Y-%m-%d %H:%i:%s') AS approved_at,
      COALESCE(NULLIF(TRIM(e_app.full_name), ''), IF(c.approver_id IS NULL, NULL, CONCAT('ID ', c.approver_id))) AS approver_name,
      c.rejected_by,
      DATE_FORMAT(c.rejected_at, '%Y-%m-%d %H:%i:%s') AS rejected_at,
      COALESCE(NULLIF(TRIM(e_rej.full_name), ''), IF(c.rejected_by IS NULL, NULL, CONCAT('ID ', c.rejected_by))) AS rejected_by_name,
      c.rejection_reason,
      c.revision_request,
      c.note,
      c.renewal_case_id,
      cr_info.case_code AS renewal_case_code,
      cr_info.manager_recommendation AS renewal_manager_recommendation,
      cr_info.total_score AS renewal_total_score,
      cr_info.rating_grade AS renewal_rating_grade,
      cr_info.evaluation_snapshot AS renewal_evaluation_snapshot,
      (
        SELECT DATE_FORMAT(cs.signed_at, '%Y-%m-%d %H:%i:%s')
        FROM contract_signatures cs
        WHERE cs.contract_id = c.id AND COALESCE(cs.signer_party, 'COMPANY') = 'COMPANY'
        ORDER BY cs.id DESC
        LIMIT 1
      ) AS signed_at,
      (
        SELECT cs.signer_id
        FROM contract_signatures cs
        WHERE cs.contract_id = c.id AND COALESCE(cs.signer_party, 'COMPANY') = 'COMPANY'
        ORDER BY cs.id DESC
        LIMIT 1
      ) AS signed_by,
      (
        SELECT cs.signer_role
        FROM contract_signatures cs
        WHERE cs.contract_id = c.id AND COALESCE(cs.signer_party, 'COMPANY') = 'COMPANY'
        ORDER BY cs.id DESC
        LIMIT 1
      ) AS signed_by_role,
      (
        SELECT cs.version_no
        FROM contract_signatures cs
        WHERE cs.contract_id = c.id AND COALESCE(cs.signer_party, 'COMPANY') = 'COMPANY'
        ORDER BY cs.id DESC
        LIMIT 1
      ) AS signed_version_no,
      (
        SELECT COALESCE(
          NULLIF(TRIM(e6.full_name), ''),
          (
            SELECT NULLIF(TRIM(u6.username), '')
            FROM users u6
            WHERE u6.employee_id = cs.signer_id
            ORDER BY u6.id ASC
            LIMIT 1
          ),
          CONCAT('ID ', cs.signer_id)
        )
        FROM contract_signatures cs
        LEFT JOIN employees e6 ON e6.id = cs.signer_id
        WHERE cs.contract_id = c.id AND COALESCE(cs.signer_party, 'COMPANY') = 'COMPANY'
        ORDER BY cs.id DESC
        LIMIT 1
      ) AS signed_by_name,
      sh.approval_round,
      DATE_FORMAT(sh.submitted_at, '%Y-%m-%d %H:%i:%s') AS submitted_at,
      COALESCE(NULLIF(TRIM(e_sub.full_name), ''), IF(sh.submitted_by IS NULL, NULL, CONCAT('ID ', sh.submitted_by))) AS submitted_by_name
    FROM contracts c
    INNER JOIN employees e ON e.id = c.employee_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN positions p ON p.id = e.position_id
    LEFT JOIN employees e_app ON e_app.id = c.approver_id
    LEFT JOIN employees e_rej ON e_rej.id = c.rejected_by
    LEFT JOIN contract_submission_history sh
      ON sh.contract_id = c.id AND sh.status = 'PENDING_APPROVAL'
    LEFT JOIN employees e_sub ON e_sub.id = sh.submitted_by
    LEFT JOIN contract_renewals cr_info ON cr_info.id = c.renewal_case_id
    WHERE ${conditions.join(" AND ")}
    ORDER BY
      is_superseded ASC,
      c.end_date IS NULL ASC,
      c.end_date ASC,
      e.employee_code ASC`,
    params,
  );

  const latestRenewalsMap = await fetchLatestRenewalsByContractIds(
    rows.map((r) => r.id),
  );

  return rows.map((row) => {
    let conditionalGoals = null;
    if (row.renewal_evaluation_snapshot) {
      try {
        const snap =
          typeof row.renewal_evaluation_snapshot === "object"
            ? row.renewal_evaluation_snapshot
            : JSON.parse(row.renewal_evaluation_snapshot);
        conditionalGoals = snap?.conditional_goals || null;
      } catch {
        conditionalGoals = null;
      }
    }
    const { renewal_evaluation_snapshot: _snap, ...rest } = row;
    const leavingSoon = evaluateLeavingSoonFromRenewal(
      row,
      latestRenewalsMap.get(Number(row.id)) || null,
    );
    return {
      ...rest,
      is_leaving_soon: Boolean(leavingSoon),
      leaving_soon: leavingSoon,
      renewal_conditional_goals: conditionalGoals,
      is_conditional_renewal:
        normalizeText(row.renewal_manager_recommendation) === "Tái ký có điều kiện" ||
        Boolean(conditionalGoals),
      effective_status: deriveEffectiveContractStatus({
        status: row.status,
        contract_type: row.contract_type,
        end_date: row.end_date,
      }),
    };
  });
};

const CONTRACT_FILE_EXTENSIONS = ["docx", "pdf"];
const CONTRACT_SIGN_PREVIEW_TTL_MS = 30 * 60 * 1000;
const inFlightSignPreviews = new Map();

const ensureDir = async (dirPath) => {
  await fs.promises.mkdir(dirPath, { recursive: true });
};

const cleanupExpiredSignPreviews = async () => {
  try {
    await ensureDir(CONTRACT_SIGN_PREVIEW_ROOT);
    const entries = await fs.promises.readdir(CONTRACT_SIGN_PREVIEW_ROOT, { withFileTypes: true });
    const now = Date.now();
    await Promise.all(entries.map(async (entry) => {
      if (!entry.isDirectory()) return;
      const dir = path.join(CONTRACT_SIGN_PREVIEW_ROOT, entry.name);
      const files = await fs.promises.readdir(dir).catch(() => []);
      await Promise.all(files.map(async (file) => {
        const filePath = path.join(dir, file);
        const stat = await fs.promises.stat(filePath).catch(() => null);
        if (stat && now - stat.mtimeMs > CONTRACT_SIGN_PREVIEW_TTL_MS) {
          await fs.promises.unlink(filePath).catch(() => { });
        }
      }));
      const remaining = await fs.promises.readdir(dir).catch(() => []);
      if (remaining.length === 0) await fs.promises.rmdir(dir).catch(() => { });
    }));
  } catch { }
};

const getSignPreviewMetaPath = (pdfPath) => `${pdfPath}.json`;

const replaceFileAtomically = async (destPath, data) => {
  const suffix = `.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const tmpPath = `${destPath}${suffix}`;
  try {
    await fs.promises.writeFile(tmpPath, data, { mode: 0o600 });
    try {
      await fs.promises.rename(tmpPath, destPath);
    } catch (renameErr) {
      if (["EPERM", "EACCES", "EBUSY"].includes(renameErr?.code)) {
        // Windows NTFS can throw EPERM/EBUSY when two renames target the same destination path concurrently
        await fs.promises.writeFile(destPath, data, { mode: 0o600 });
      } else {
        throw renameErr;
      }
    }
  } finally {
    await fs.promises.unlink(tmpPath).catch(() => {});
  }
};

const writeSignPreviewRecord = async (record) => {
  await ensureDir(path.dirname(record.pdfPath));
  const metaPath = getSignPreviewMetaPath(record.pdfPath);
  const metaJson = JSON.stringify({ ...record, buffer: undefined });
  await replaceFileAtomically(record.pdfPath, record.buffer);
  await replaceFileAtomically(metaPath, metaJson);
};

const readSignPreviewRecord = async (pdfPath) => {
  const safePath = resolveSafePdfPath(CONTRACT_SIGN_PREVIEW_ROOT, pdfPath);
  if (!safePath) return null;
  const metaPath = getSignPreviewMetaPath(safePath);
  const [metaRaw, buffer] = await Promise.all([
    fs.promises.readFile(metaPath, "utf8").catch(() => null),
    fs.promises.readFile(safePath).catch(() => null),
  ]);
  if (!metaRaw || !buffer) return null;
  try {
    const meta = JSON.parse(metaRaw);
    return { ...meta, pdfPath: safePath, buffer };
  } catch {
    return null;
  }
};
const contractSignatureColumnSetCache = new Map();

const getContractSignatureColumnSet = async (executor = db) => {
  const key = executor === db ? "db" : "trx";
  if (contractSignatureColumnSetCache.has(key)) {
    return contractSignatureColumnSetCache.get(key);
  }
  try {
    const [rows] = await executor.query(
      `SELECT COLUMN_NAME
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_signatures'`,
    );
    const set = new Set(rows.map((row) => String(row.COLUMN_NAME || "")));
    contractSignatureColumnSetCache.set(key, set);
    return set;
  } catch {
    const fallback = new Set();
    contractSignatureColumnSetCache.set(key, fallback);
    return fallback;
  }
};

const normalizeBaseUrl = (value) =>
  String(value || "")
    .trim()
    .replace(/\/+$/, "");

const ONLYOFFICE_BASE_URL = normalizeBaseUrl(
  process.env.ONLYOFFICE_URL || "http://localhost:8081",
);
const ONLYOFFICE_PUBLIC_URL = normalizeBaseUrl(
  process.env.ONLYOFFICE_PUBLIC_URL || ONLYOFFICE_BASE_URL,
);
const CONTRACT_API_BASE_URL = normalizeBaseUrl(
  process.env.CONTRACT_API_BASE_URL ||
  process.env.API_BASE_URL ||
  "http://localhost:8080",
);
const CONTRACT_PUBLIC_API_URL = normalizeBaseUrl(
  process.env.ONLYOFFICE_INTERNAL_BASE_URL ||
  process.env.CONTRACT_PUBLIC_API_URL ||
  CONTRACT_API_BASE_URL,
);
const DOC_JWT_SECRET = process.env.ONLYOFFICE_JWT_SECRET || "";

const requireDocJwtSecret = () => {
  if (!DOC_JWT_SECRET) {
    const error = new Error("Chưa cấu hình ONLYOFFICE_JWT_SECRET");
    error.code = "ONLYOFFICE_SECRET_MISSING";
    throw error;
  }
  return DOC_JWT_SECRET;
};

const ONLYOFFICE_ALLOWED_HOSTS = new Set(
  [ONLYOFFICE_BASE_URL, ONLYOFFICE_PUBLIC_URL]
    .map((value) => {
      try {
        return new URL(value).host;
      } catch {
        return null;
      }
    })
    .filter(Boolean),
);

const isAllowedOnlyOfficeUrl = (value) => {
  try {
    return ONLYOFFICE_ALLOWED_HOSTS.has(new URL(String(value)).host);
  } catch {
    return false;
  }
};

const normalizeExtension = (value) =>
  path.extname(String(value || "")).slice(1).toLowerCase();

const cleanupFiles = async (paths = []) => {
  const uniquePaths = [...new Set(paths.filter(Boolean).map((item) => String(item)))];
  await Promise.allSettled(uniquePaths.map((filePath) => fs.promises.unlink(filePath)));
};

const runInTransactionWithCleanup = async (work, getCleanupPaths) => {
  const connection = await db.getConnection();
  let result;
  try {
    await connection.beginTransaction();
    result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => { });
    const cleanupPaths =
      typeof getCleanupPaths === "function" ? await getCleanupPaths(result, error) : [];
    await cleanupFiles(cleanupPaths);
    throw error;
  } finally {
    connection.release();
  }
};

const syncContractStatus = async (
  executor,
  { contractId = null, contractCode = null, status, extraContract = {}, extraLegacy = {} },
) => {
  const statusKey = String(status || "").toUpperCase();
  const mapped = CONTRACT_STATUS_SYNC[statusKey];
  if (!mapped) {
    throw Object.assign(new Error(`Chưa map trạng thái hợp đồng ${statusKey}`), {
      code: "UNMAPPED_CONTRACT_STATUS",
      status: statusKey,
    });
  }

  const contractAssignments = [];
  const contractParams = [];
  if (mapped.contractStatus && !("status" in extraContract)) {
    contractAssignments.push("status = ?");
    contractParams.push(mapped.contractStatus);
  }
  if (mapped.approvalStatus) {
    contractAssignments.push("approval_status = ?");
    contractParams.push(mapped.approvalStatus);
  }
  for (const [column, value] of Object.entries(extraContract)) {
    contractAssignments.push(`${column} = ?`);
    contractParams.push(value);
  }
  if (contractId && contractAssignments.length) {
    contractParams.push(contractId);
    await executor.query(
      `UPDATE contracts SET ${contractAssignments.join(", ")} WHERE id = ?`,
      contractParams,
    );
  }

  if (contractCode) {
    const legacyAssignments = ["status = ?"];
    const legacyParams = [mapped.legacyStatus];
    for (const [column, value] of Object.entries(extraLegacy)) {
      legacyAssignments.push(`${column} = ?`);
      legacyParams.push(value);
    }
    legacyParams.push(contractCode);
    await executor.query(
      `UPDATE employment_contracts SET ${legacyAssignments.join(", ")} WHERE contract_code = ?`,
      legacyParams,
    );
  }

  return { updated: true, ...mapped };
};

const resolveContractFilePath = (storedPath) =>
  resolveExistingPathWithinRoots(CONTRACT_FILE_ROOT, storedPath);

const resolveOfficialFilePath = (storedPath) =>
  resolveExistingPathWithinRoots(CONTRACT_OFFICIAL_ROOT, storedPath);

const resolveReadableMyContractFile = async (storedPath) => {
  if (!storedPath) return null;
  const candidates = [
    resolveOfficialFilePath(storedPath),
    resolveContractFilePath(storedPath),
    resolveExistingPathWithinRoots(CONTRACT_DRAFT_ROOT, storedPath),
    resolveExistingPathWithinRoots(UPLOADS_ROOT, storedPath),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await fs.promises.access(candidate, fs.constants.R_OK);
      return candidate;
    } catch {
      // try next root
    }
  }
  return null;
};

const buildContractAccess = (user) => {
  const role = normalizeRoleId(user?.role_id || user?.role);
  const isAdmin = role === "SUPER_ADMIN";
  const isHr =
    role === "HR_ADMIN" &&
    hasPermission(user?.permissions, "HR.CONTRACT_MANAGE") &&
    hasPermission(user?.permissions, "HR.PROFILE_MANAGE");
  const isDirector = role === "DIRECTOR";
  const isSigner = isDirector;
  const isEmployee =
    role === "EMPLOYEE" ||
    (!isHr && !isDirector && !isAdmin && user?.data_scope === "SELF");

  return {
    role,
    isAdmin,
    isHr,
    isDirector,
    isSigner,
    isEmployee,
    canViewManaged: isHr || isDirector || isAdmin,
  };
};

export const canManageContracts = (user) => buildContractAccess(user).isHr;

export const canViewContracts = (user) =>
  hasPermission(user?.permissions, "HR.CONTRACT_MANAGE") ||
  normalizeRoleId(user?.role_id || user?.role) === "DIRECTOR";

export const canApproveContracts = (user) =>
  buildContractAccess(user).isDirector;

export const canSignContracts = (user) => buildContractAccess(user).isSigner;

const isValidDateValue = (value) => {
  if (!value) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime());
};

const validateSubmissionData = async (contract, fileRow, contractId) => {
  const errors = [];

  if (
    !contract?.employee_id ||
    !normalizeText(contract.employee_code) ||
    !normalizeText(contract.full_name)
  ) {
    errors.push("Thông tin nhân viên chưa đầy đủ (mã nhân viên, họ tên)");
  }

  if (!contract?.id || !normalizeText(contract.contract_code)) {
    errors.push("Thông tin hợp đồng chưa đầy đủ (mã hợp đồng)");
  }

  if (!normalizeText(contract?.contract_type)) {
    errors.push("Loại hợp đồng chưa hợp lệ");
  }

  const startDate = isValidDateValue(contract?.start_date)
    ? new Date(contract.start_date)
    : null;
  if (!startDate) {
    errors.push("Ngày bắt đầu hợp đồng chưa hợp lệ");
  }

  if (normalizeText(contract?.end_date)) {
    const endDate = new Date(contract.end_date);
    if (Number.isNaN(endDate.getTime())) {
      errors.push("Ngày kết thúc hợp đồng chưa hợp lệ");
    } else if (startDate && endDate < startDate) {
      errors.push("Ngày kết thúc hợp đồng phải sau ngày bắt đầu");
    }
  }

  const signedSalary = Number(contract?.signed_salary);
  if (!Number.isFinite(signedSalary) || signedSalary <= 0) {
    errors.push("Mức lương ký hợp đồng chưa được nhập");
  }

  if (fileRow) {
    if (!CONTRACT_FILE_EXTENSIONS.includes(normalizeExtension(fileRow.file_name))) {
      errors.push("File hợp đồng phải có định dạng DOCX hoặc PDF");
    }

    const readablePath = await resolveReadableMyContractFile(fileRow.file_path);
    if (!readablePath) {
      // Nếu file gốc trên ổ đĩa bị thiếu, vẫn cho phép tiếp tục vì luồng xem/ký đã hỗ trợ fallback sang bản NV đã ký hoặc tự sinh PDF
      console.warn("[validateSubmissionData] File gốc không tìm thấy trên ổ đĩa, sẽ dùng fallback khi ký:", fileRow.file_path);
    }
  }

  return errors;
};

const buildDocToken = (payload, expiresIn = "20m") =>
  jwt.sign(payload, requireDocJwtSecret(), { expiresIn });
const buildCallbackToken = (payload) => buildDocToken(payload, "12h");
const buildSignPreviewToken = ({
  contractId,
  versionId,
  actorId,
  sourceHash,
  previewPath,
}) =>
  buildDocToken(
    {
      purpose: "contract_sign_preview",
      contractId: Number(contractId),
      versionId: Number(versionId),
      actorId: String(actorId || ""),
      sourceHash,
      previewPath: previewPath || null,
    },
    "30m",
  );

const verifySignPreviewToken = (token, expected) => {
  if (!token) return null;
  let claims;
  try {
    claims = jwt.verify(token, requireDocJwtSecret());
  } catch {
    return null;
  }
  if (claims?.purpose !== "contract_sign_preview") return null;
  if (Number(claims.contractId) !== Number(expected.contractId)) return null;
  if (Number(claims.versionId) !== Number(expected.versionId)) return null;
  if (String(claims.actorId || "") !== String(expected.actorId || "")) return null;
  return claims;
};

const verifyDocToken = (token) => jwt.verify(token, requireDocJwtSecret());

const findScopedContract = async (user, contractId, executor = db) => {
  const scope = buildScopeClause(user);

  const [rows] = await executor.query(
    `SELECT
      c.id,
      c.contract_code,
      c.employee_id,
      e.employee_code,
      e.full_name,
      e.gender,
      DATE_FORMAT(e.dob, '%Y-%m-%d') AS dob,
      e.address,
      e.email,
      e.phone,
      e.hire_date,
      e.department_id,
      d.department_code,
      d.name AS department_name,
      e.position_id,
      p.position_code,
      p.title AS position_title,
      c.contract_type,
      DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
      DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
      c.signed_salary,
      c.insurance_salary,
      c.status,
      CASE WHEN ${IS_SUPERSEDED_CONTRACT_SQL} THEN 1 ELSE 0 END AS is_superseded,
      DATE_FORMAT(c.superseded_at, '%Y-%m-%d %H:%i:%s') AS superseded_at,
      ${RENEWED_TO_SELECT_SQL},
      c.approval_status,
      DATE_FORMAT(c.employee_sent_at, '%Y-%m-%d %H:%i:%s') AS employee_sent_at,
      c.employee_sent_by,
      DATE_FORMAT(c.employee_signed_at, '%Y-%m-%d %H:%i:%s') AS employee_signed_at,
      c.signed_by_employee_id,
      c.signed_by_employee_name,
      c.signed_by_company_user_id,
      c.signed_by_company_name,
      c.approver_id,
      DATE_FORMAT(c.approved_at, '%Y-%m-%d %H:%i:%s') AS approved_at,
      (
        SELECT COALESCE(
          NULLIF(TRIM(e7.full_name), ''),
          (
            SELECT NULLIF(TRIM(u7.username), '')
            FROM users u7
            WHERE u7.employee_id = a7.actor_id
            ORDER BY u7.id ASC
            LIMIT 1
          ),
          CONCAT('ID ', a7.actor_id)
        )
        FROM (SELECT c.approver_id AS actor_id) a7
        LEFT JOIN employees e7 ON e7.id = a7.actor_id
        LIMIT 1
      ) AS approver_name,
      c.rejected_by,
      DATE_FORMAT(c.rejected_at, '%Y-%m-%d %H:%i:%s') AS rejected_at,
      (
        SELECT COALESCE(
          NULLIF(TRIM(e4.full_name), ''),
          (
            SELECT NULLIF(TRIM(u4.username), '')
            FROM users u4
            WHERE u4.employee_id = a4.actor_id
            ORDER BY u4.id ASC
            LIMIT 1
          ),
          CONCAT('ID ', a4.actor_id)
        )
        FROM (SELECT c.rejected_by AS actor_id) a4
        LEFT JOIN employees e4 ON e4.id = a4.actor_id
        LIMIT 1
      ) AS rejected_by_name,
      c.rejection_reason,
      c.revision_request,
      c.note,
      c.renewal_case_id,
      DATE_FORMAT(c.created_at, '%Y-%m-%d %H:%i:%s') AS created_at
    FROM contracts c
    INNER JOIN employees e ON e.id = c.employee_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN positions p ON p.id = e.position_id
    WHERE ${scope.clause} AND c.id = ?
    LIMIT 1`,
    [...scope.params, contractId],
  );

  return rows[0] || null;
};

const CONTRACT_FILE_SELECT = `
      cf.id,
      cf.contract_id,
      cf.version_no,
      cf.source_key,
      cf.file_name,
      cf.stored_name,
      cf.file_path,
      cf.file_ext,
      cf.mime_type,
      cf.file_size,
      cf.uploaded_by,
      COALESCE(
        NULLIF(TRIM(e.full_name), ''),
        (
          SELECT NULLIF(TRIM(u.username), '')
          FROM users u
          WHERE u.employee_id = cf.uploaded_by
          ORDER BY u.id ASC
          LIMIT 1
        ),
        CONCAT('ID ', cf.uploaded_by)
      ) AS uploaded_by_name,
      DATE_FORMAT(cf.created_at, '%Y-%m-%d %H:%i:%s') AS uploaded_at
    FROM contract_files cf
    LEFT JOIN employees e ON e.id = cf.uploaded_by`;

const getContractFileRow = async (contractId, executor = db) => {
  const [rows] = await executor.query(
    `SELECT ${CONTRACT_FILE_SELECT}
    WHERE cf.contract_id = ?
    ORDER BY cf.version_no DESC, cf.id DESC
    LIMIT 1`,
    [contractId],
  );

  return rows[0] || null;
};

export const getContractFileVersions = async (contractId, executor = db) => {
  const [rows] = await executor.query(
    `SELECT ${CONTRACT_FILE_SELECT}
    WHERE cf.contract_id = ?
    ORDER BY cf.version_no DESC, cf.id DESC`,
    [contractId],
  );

  return rows.map(mapContractFile);
};

const getContractFileVersionRow = async (
  contractId,
  fileId,
  executor = db,
) => {
  const [rows] = await executor.query(
    `SELECT ${CONTRACT_FILE_SELECT}
    WHERE cf.contract_id = ? AND cf.id = ?
    LIMIT 1`,
    [contractId, fileId],
  );

  return rows[0] || null;
};

const mapContractFile = (row) => {
  if (!row) return null;

  return {
    id: row.id,
    contract_id: row.contract_id,
    version_no: Number(row.version_no || 0),
    source_key: row.source_key || null,
    file_name: row.file_name,
    stored_name: row.stored_name,
    file_ext: row.file_ext,
    mime_type: row.mime_type,
    file_size: Number(row.file_size || 0),
    uploaded_by: row.uploaded_by,
    uploaded_by_name: row.uploaded_by_name,
    uploaded_at: row.uploaded_at,
  };
};

const getContractHistory = async (contractId) => {
  const [rows] = await db.query(
    `SELECT
      l.id,
      l.action,
      l.note,
      DATE_FORMAT(l.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
      l.actor_id,
      COALESCE(
        NULLIF(TRIM(e.full_name), ''),
        (
          SELECT NULLIF(TRIM(u.username), '')
          FROM users u
          WHERE u.employee_id = l.actor_id
          ORDER BY u.id ASC
          LIMIT 1
        ),
        CONCAT('ID ', l.actor_id)
      ) AS actor_name
    FROM contract_approval_logs l
    LEFT JOIN employees e ON e.id = l.actor_id
    WHERE l.contract_id = ? AND l.contract_source = 'CONTRACT'
    ORDER BY l.created_at DESC, l.id DESC`,
    [contractId],
  );

  return rows;
};

const getContractSubmissions = async (contractId) => {
  const [rows] = await db.query(
    `SELECT
      s.id,
      s.approval_round,
      s.status,
      s.version_id,
      s.note,
      s.previous_rejection_reason,
      s.submitted_by,
      COALESCE(
        NULLIF(TRIM(e.full_name), ''),
        (
          SELECT NULLIF(TRIM(u.username), '')
          FROM users u
          WHERE u.employee_id = s.submitted_by
          ORDER BY u.id ASC
          LIMIT 1
        ),
        CONCAT('ID ', s.submitted_by)
      ) AS submitted_by_name,
      DATE_FORMAT(s.submitted_at, '%Y-%m-%d %H:%i:%s') AS submitted_at,
      s.approver_id,
      COALESCE(
        NULLIF(TRIM(ae.full_name), ''),
        (
          SELECT NULLIF(TRIM(au.username), '')
          FROM users au
          WHERE au.employee_id = s.approver_id
          ORDER BY au.id ASC
          LIMIT 1
        ),
        CONCAT('ID ', s.approver_id)
      ) AS approver_name,
      DATE_FORMAT(s.approved_at, '%Y-%m-%d %H:%i:%s') AS approved_at,
      DATE_FORMAT(s.rejected_at, '%Y-%m-%d %H:%i:%s') AS rejected_at,
      s.rejection_reason,
      s.revision_request
    FROM contract_submission_history s
    LEFT JOIN employees e ON e.id = s.submitted_by
    LEFT JOIN employees ae ON ae.id = s.approver_id
    WHERE s.contract_id = ?
    ORDER BY s.id DESC`,
    [contractId],
  );

  return rows;
};

export const getContractSignatures = async (contractId, executor = db) => {
  await ensureContractWorkflowSchema();
  const [rows] = await executor.query(
    `SELECT
      cs.id,
      cs.contract_id,
      cs.contract_code,
      cs.employee_id,
      cs.submission_id,
      cs.file_id,
      cs.version_no,
      cs.signer_id,
      cs.signer_role,
      COALESCE(cs.signer_party, CASE WHEN UPPER(COALESCE(cs.signer_role, '')) = 'EMPLOYEE' THEN 'EMPLOYEE' ELSE 'COMPANY' END) AS signer_party,
      cs.signer_name,
      DATE_FORMAT(cs.signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
      cs.result,
      cs.signature_method,
      cs.transaction_ref,
      cs.official_file_path,
      cs.official_file_name,
      cs.mime_type,
      cs.file_size,
      DATE_FORMAT(cs.created_at, '%Y-%m-%d %H:%i:%s') AS created_at
    FROM contract_signatures cs
    WHERE cs.contract_id = ?
    ORDER BY cs.id DESC`,
    [contractId],
  );

  return rows;
};

const getApprovedSubmission = async (contractId, executor = db) => {
  const [rows] = await executor.query(
    `SELECT
      s.id,
      s.version_id,
      s.status,
      s.approver_id,
      DATE_FORMAT(s.approved_at, '%Y-%m-%d %H:%i:%s') AS approved_at,
      cf.version_no,
      cf.file_name,
      cf.stored_name,
      cf.file_path,
      cf.mime_type,
      cf.file_size
    FROM contract_submission_history s
    INNER JOIN contract_files cf ON cf.id = s.version_id
    WHERE s.contract_id = ? AND s.status = 'APPROVED'
    ORDER BY s.id DESC
    LIMIT 1`,
    [contractId],
  );

  return rows[0] || null;
};

const getDirectorSigningSubmission = async (contractId, executor = db) => {
  const [rows] = await executor.query(
    `SELECT
      s.id,
      s.version_id,
      s.status,
      s.approver_id,
      DATE_FORMAT(s.approved_at, '%Y-%m-%d %H:%i:%s') AS approved_at,
      cf.version_no,
      cf.file_name,
      cf.stored_name,
      cf.file_path,
      cf.mime_type,
      cf.file_size
    FROM contract_submission_history s
    LEFT JOIN contract_files cf ON cf.id = s.version_id
    WHERE s.contract_id = ? AND s.status IN ('PENDING_APPROVAL', 'APPROVED')
    ORDER BY FIELD(s.status, 'APPROVED', 'PENDING_APPROVAL'), s.id DESC
    LIMIT 1`,
    [contractId],
  );

  return rows[0] || null;
};

export const getContractAccessContext = async (user, contractId) => {
  await ensureContractWorkflowSchema();
  const contract = await findScopedContract(user, contractId);
  if (!contract) return { notFound: true };

  const [history, signatures, directorSubmission, latestFileRow] =
    await Promise.all([
      getContractHistory(contractId).catch((err) => {
        console.warn("[getContractAccessContext] history error:", err?.message || err);
        return [];
      }),
      getContractSignatures(contractId).catch((err) => {
        console.warn("[getContractAccessContext] signatures error:", err?.message || err);
        return [];
      }),
      getDirectorSigningSubmission(contractId).catch((err) => {
        console.warn("[getContractAccessContext] submission error:", err?.message || err);
        return null;
      }),
      getContractFileRow(contractId).catch((err) => {
        console.warn("[getContractAccessContext] file error:", err?.message || err);
        return null;
      }),
    ]);
  const approvedSubmission =
    directorSubmission && String(directorSubmission.status || "").toUpperCase() === "APPROVED"
      ? directorSubmission
      : null;
  const approval = deriveApprovalState(history, contract.status, contract);
  const access = buildContractAccess(user);
  const actorEmployeeId = await resolveActorEmployeeId(user);
  const actorActive = await isActiveContractActor(actorEmployeeId);
  const companySignature =
    signatures.find(
      (item) =>
        String(item.signer_party || item.signer_role || "").toUpperCase() !== "EMPLOYEE" &&
        ["SUCCESS", "SIGNED"].includes(String(item.result || "").toUpperCase()),
    ) || null;
  const employeeSignature =
    signatures.find(
      (item) =>
        String(item.signer_party || item.signer_role || "").toUpperCase() === "EMPLOYEE" &&
        ["SUCCESS", "SIGNED"].includes(String(item.result || "").toUpperCase()) &&
        (!latestFileRow || Number(item.version_no || 0) === Number(latestFileRow.version_no || 0)),
    ) ||
    signatures.find(
      (item) =>
        String(item.signer_party || item.signer_role || "").toUpperCase() === "EMPLOYEE" &&
        ["SUCCESS", "SIGNED"].includes(String(item.result || "").toUpperCase()) &&
        Boolean(item.official_file_path),
    ) ||
    null;
  const latestSignature = companySignature;
  const isTargetEmployee =
    actorActive &&
    Boolean(actorEmployeeId) &&
    Number(actorEmployeeId) === Number(contract.employee_id);
  const canView =
    access.canViewManaged ||
    (isTargetEmployee &&
      [
        "PENDING_EMPLOYEE_SIGN",
        "EMPLOYEE_REVISION_REQUESTED",
        "EMPLOYEE_SIGNED",
        "PENDING_APPROVAL",
        "APPROVED",
        "REJECTED",
        "SIGNED",
      ].includes(approval.state));
  const canEdit = actorActive && access.isHr && canEditByApproval(approval);
  const sendToEmployeeReadiness = getSendToEmployeeReadiness(approval, history);
  const canSendToEmployee =
    actorActive &&
    access.isHr &&
    canEdit &&
    sendToEmployeeReadiness.allowed;
  const submitReadiness = getSubmitReadiness(approval, history);
  const hasEmployeeSigned =
    approval.state === "EMPLOYEE_SIGNED" || Boolean(employeeSignature);
  const isAlreadyAtDirectorOrSigned = [
    "PENDING_APPROVAL",
    "APPROVED",
    "SIGNED",
  ].includes(approval.state);
  const canSubmit =
    actorActive &&
    access.isHr &&
    hasEmployeeSigned &&
    !isAlreadyAtDirectorOrSigned;
  // Bước Giám đốc duyệt và ký được hợp nhất thành 1 bước (chỉ cần ký)
  const canApprove = false;
  const canSign =
    actorActive &&
    access.isDirector &&
    ["PENDING_APPROVAL", "APPROVED"].includes(approval.state) &&
    !companySignature;
  const canEmployeeSign =
    isTargetEmployee &&
    approval.state === "PENDING_EMPLOYEE_SIGN";
  const canEmployeeRequestRevision = canEmployeeSign;
  const canDownloadOfficial =
    canView && Boolean(companySignature || employeeSignature);

  return {
    contract,
    history,
    signatures,
    approvedSubmission,
    directorSubmission,
    latestFileRow,
    latestSignature,
    companySignature,
    employeeSignature,
    approval,
    access,
    actorEmployeeId,
    actorActive,
    permissions: {
      canView,
      canEdit,
      canSendToEmployee,
      sendToEmployeeBlockReason: sendToEmployeeReadiness.reason,
      canSubmit,
      canApprove,
      canSign,
      canEmployeeSign,
      canEmployeeRequestRevision,
      canRequestSigningRevision: canSign,
      canDownloadOfficial,
      canDownload: canView,
      canViewManaged: access.canViewManaged,
      actorActive,
      submitBlockReason: submitReadiness.reason,
    },
  };
};

export const getContractDetail = async (user, contractId) => {
  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canView) return { forbidden: true };

  const [versions, submissions] = await Promise.all([
    getContractFileVersions(contractId).catch(() => []),
    getContractSubmissions(contractId).catch(() => []),
  ]);
  const latestSubmission = submissions[0] || null;
  const isPendingDirectorReview = context.approval?.state === "PENDING_APPROVAL";
  const pendingVersionId = isPendingDirectorReview
    ? parsePositiveInt(latestSubmission?.version_id)
    : null;
  const fileRow = pendingVersionId
    ? (await getContractFileVersionRow(contractId, pendingVersionId)) ||
    (await getContractFileRow(contractId))
    : context.latestFileRow || (await getContractFileRow(contractId));

  let renewalInfo = null;
  const renewalCaseId = parsePositiveInt(context.contract?.renewal_case_id, null);
  if (renewalCaseId) {
    const [crRows] = await db
      .query(
        `SELECT id AS case_id, case_code, current_stage, status AS case_status,
                manager_recommendation, total_score, rating_grade,
                DATE_FORMAT(manager_evaluated_at, '%Y-%m-%d %H:%i:%s') AS manager_evaluated_at,
                evaluation_snapshot
           FROM contract_renewals
          WHERE id = ?
          LIMIT 1`,
        [renewalCaseId],
      )
      .catch(() => [[]]);
    const cr = crRows[0];
    if (cr) {
      let snap = null;
      try {
        snap =
          typeof cr.evaluation_snapshot === "object"
            ? cr.evaluation_snapshot
            : cr.evaluation_snapshot
              ? JSON.parse(cr.evaluation_snapshot)
              : null;
      } catch {
        snap = null;
      }
      const conditionalGoals = snap?.conditional_goals || null;
      renewalInfo = {
        case_id: Number(cr.case_id),
        case_code: cr.case_code || null,
        current_stage: cr.current_stage || null,
        case_status: cr.case_status || null,
        manager_recommendation: cr.manager_recommendation || snap?.recommendation || null,
        total_score:
          cr.total_score !== null && cr.total_score !== undefined
            ? Number(cr.total_score)
            : snap?.scores?.total_score ?? null,
        rating_grade: cr.rating_grade || snap?.rating_grade || null,
        manager_evaluated_at: cr.manager_evaluated_at || null,
        general_comment: snap?.general_comment || snap?.note || null,
        conditional_goals: conditionalGoals,
        is_conditional_renewal:
          normalizeText(cr.manager_recommendation || snap?.recommendation) === "Tái ký có điều kiện" ||
          Boolean(conditionalGoals),
        employee_feedback: snap?.employee_feedback || null,
      };
    }
  }

  const latestRenewalMap = await fetchLatestRenewalsByContractIds([contractId]);
  const leavingSoon = evaluateLeavingSoonFromRenewal(
    context.contract,
    latestRenewalMap.get(Number(contractId)) || null,
  );

  return {
    contract: {
      ...context.contract,
      is_leaving_soon: Boolean(leavingSoon),
      leaving_soon: leavingSoon,
    },
    leaving_soon: leavingSoon,
    renewal_info: renewalInfo,
    file: mapContractFile(fileRow),
    versions,
    history: context.history,
    submissions,
    approval: {
      ...context.approval,
      submitted_at: latestSubmission?.submitted_at || null,
      submitted_by_name: latestSubmission?.submitted_by_name || null,
      approval_round: latestSubmission?.approval_round || null,
      version_id: latestSubmission?.version_id || null,
      version_no: latestSubmission?.version_no || Number(fileRow?.version_no || 0) || null,
      note: latestSubmission?.note || "",
      approved_at: context.contract.approved_at || null,
      approver_name: context.contract.approver_name || "",
      reviewing_submitted_version: Boolean(
        pendingVersionId && Number(fileRow?.id) === Number(pendingVersionId),
      ),
    },
    permissions: context.permissions,
    signing: {
      can_sign: context.permissions.canSign,
      can_employee_sign: context.permissions.canEmployeeSign,
      can_employee_request_revision: context.permissions.canEmployeeRequestRevision,
      can_request_revision: context.permissions.canRequestSigningRevision,
      approved_submission_id:
        context.directorSubmission?.id || context.approvedSubmission?.id || null,
      approved_version_id:
        context.directorSubmission?.version_id ||
        context.approvedSubmission?.version_id ||
        context.latestFileRow?.id ||
        null,
      approved_version_no: Number(
        context.directorSubmission?.version_no ||
          context.approvedSubmission?.version_no ||
          context.latestFileRow?.version_no ||
          0,
      ),
      approved_at:
        context.directorSubmission?.approved_at ||
        context.approvedSubmission?.approved_at ||
        null,
      approver_id: context.contract.approver_id || null,
      approver_name: context.contract.approver_name || "",
      signatures: context.signatures,
      employee_signature: context.employeeSignature
        ? {
          id: context.employeeSignature.id,
          file_name: context.employeeSignature.official_file_name,
          mime_type: context.employeeSignature.mime_type,
          version_no: Number(context.employeeSignature.version_no || 0),
          signed_at: context.employeeSignature.signed_at,
          signer_name: context.employeeSignature.signer_name,
          signature_method: context.employeeSignature.signature_method,
        }
        : null,
      official_file: context.companySignature
        ? {
          id: context.companySignature.id,
          file_name: context.companySignature.official_file_name,
          mime_type: context.companySignature.mime_type,
          version_no: Number(context.companySignature.version_no || 0),
          signed_at: context.companySignature.signed_at,
          signer_name: context.companySignature.signer_name,
          signature_method: context.companySignature.signature_method,
        }
        : null,
      employee_signed_file: context.employeeSignature
        ? {
          id: context.employeeSignature.id,
          file_name: context.employeeSignature.official_file_name,
          mime_type: context.employeeSignature.mime_type,
          version_no: Number(context.employeeSignature.version_no || 0),
          signed_at: context.employeeSignature.signed_at,
          signer_name: context.employeeSignature.signer_name,
          signature_method: context.employeeSignature.signature_method,
        }
        : null,
    },
  };
};

export const getContractFile = async (user, contractId) => {
  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canView) return { forbidden: true };

  const submissions = await getContractSubmissions(contractId);
  const latestSubmission = submissions[0] || null;
  const pendingVersionId =
    context.approval?.state === "PENDING_APPROVAL"
      ? parsePositiveInt(latestSubmission?.version_id)
      : null;
  const fileRow = pendingVersionId
    ? (await getContractFileVersionRow(contractId, pendingVersionId)) ||
    (await getContractFileRow(contractId))
    : await getContractFileRow(contractId);
  if (!fileRow) return { missingFile: true };

  const absolutePath = resolveContractFilePath(fileRow.file_path);
  if (!absolutePath) return { missingFile: true };

  try {
    await fs.promises.access(absolutePath, fs.constants.R_OK);
  } catch {
    return { missingFile: true };
  }

  return {
    filePath: absolutePath,
    fileName: fileRow.file_name,
    mimeType: fileRow.mime_type,
  };
};

export const getContractFileVersion = async (
  user,
  contractId,
  fileId,
) => {
  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canView) return { forbidden: true };

  const fileRow = await getContractFileVersionRow(contractId, fileId);
  if (!fileRow) return { missingFile: true };

  const absolutePath = resolveContractFilePath(fileRow.file_path);
  if (!absolutePath) return { missingFile: true };

  try {
    await fs.promises.access(absolutePath, fs.constants.R_OK);
  } catch {
    return { missingFile: true };
  }

  return {
    filePath: absolutePath,
    fileName: fileRow.file_name,
    mimeType: fileRow.mime_type,
    file: mapContractFile(fileRow),
  };
};

export const getContractOfficialFile = async (user, contractId, party = null) => {
  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canView) return { forbidden: true };

  const targetParty = normalizeText(party).toUpperCase();
  const signature =
    targetParty === "EMPLOYEE"
      ? context.employeeSignature
      : targetParty === "COMPANY"
        ? context.companySignature
        : context.companySignature || context.employeeSignature;

  if (signature?.official_file_path) {
    const resolvedSignaturePath = await resolveReadableMyContractFile(
      signature.official_file_path,
    );
    if (resolvedSignaturePath) {
      return {
        filePath: resolvedSignaturePath,
        fileName:
          signature.official_file_name ||
          `${context.contract.contract_code || "hop-dong"}.pdf`,
        mimeType: signature.mime_type || "application/pdf",
        signature,
      };
    }
  }

  // Fallback 1: các file chính thức / tái ký trong contract_files
  const [renewalRows] = await db.query(
    `SELECT cf.id, cf.file_path, cf.file_name, cf.mime_type, cf.version_no
     FROM contracts c
     INNER JOIN contract_files cf
       ON (cf.contract_id = c.id OR (c.renewal_case_id IS NOT NULL AND cf.renewal_case_id = c.renewal_case_id))
      AND cf.file_category IN ('RENEWAL_SIGNED', 'CONTRACT_OFFICIAL', 'RENEWAL_DRAFT')
     WHERE c.id = ?
     ORDER BY FIELD(cf.file_category, 'RENEWAL_SIGNED', 'CONTRACT_OFFICIAL', 'RENEWAL_DRAFT'), cf.version_no DESC, cf.id DESC
     LIMIT 1`,
    [contractId],
  );
  const candidateFile = renewalRows[0] || context.latestFileRow || null;
  if (!candidateFile) return { missingFile: true };

  const resolved = await resolveReadableMyContractFile(candidateFile.file_path);
  if (!resolved) return { missingFile: true };

  const ext = normalizeExtension(candidateFile.file_name || resolved);
  if (ext === "docx") {
    try {
      const preview = await buildSignPreviewPdfForSource({
        user,
        contract: context.contract,
        versionId: Number(candidateFile.id || 0),
        sourcePath: resolved,
        sourceFileName: candidateFile.file_name,
      });
      if (preview?.buffer) {
        return {
          buffer: preview.buffer,
          fileName: `${normalizeText(context.contract.contract_code) || "hop-dong"}.pdf`,
          mimeType: "application/pdf",
          signature: signature || {
            id: Number(candidateFile.id),
            version_no: Number(candidateFile.version_no || 1),
          },
        };
      }
    } catch (err) {
      console.warn("Không thể chuyển DOCX sang PDF cho official-file, trả về file gốc:", err?.message || err);
    }
  }

  return {
    filePath: resolved,
    fileName: candidateFile.file_name,
    mimeType: candidateFile.mime_type || (ext === "pdf" ? "application/pdf" : "application/octet-stream"),
    signature: signature || {
      id: Number(candidateFile.id),
      version_no: Number(candidateFile.version_no || 1),
    },
  };
};

const ensureA4PortraitPdfBuffer = async (rawBuffer) => {
  try {
    await validateA4PortraitPdf(rawBuffer);
    return rawBuffer;
  } catch (err) {
    if (err?.code === "UNSUPPORTED_PDF_PAGE_FORMAT") {
      const normalized = await normalizePdfPagesToA4Portrait(rawBuffer);
      await validateA4PortraitPdf(normalized);
      return normalized;
    }
    throw err;
  }
};

const buildSignPreviewPdfForSource = async ({
  user,
  contract,
  versionId,
  sourcePath,
  sourceFileName,
  forcePdfBuffer = null,
  cacheForcePdf = false,
}) => {
  const ext = forcePdfBuffer ? "pdf" : normalizeExtension(sourceFileName);
  const actorId = String(user?.user_id || "");

  try {
    await cleanupExpiredSignPreviews();

    if (ext === "pdf") {
      const rawBuffer = forcePdfBuffer || (await readPdfBuffer(sourcePath));
      const buffer = await ensureA4PortraitPdfBuffer(rawBuffer);
      const sourceHash = crypto.createHash("sha256").update(buffer).digest("hex");

      if (cacheForcePdf) {
        const previewDir = path.join(
          CONTRACT_SIGN_PREVIEW_ROOT,
          `${Number(contract.id)}_${Number(versionId || 0)}_${actorId}`,
        );
        await ensureDir(previewDir);
        const previewPdfPath = path.join(previewDir, `generated_${sourceHash.slice(0, 16)}.pdf`);
        await writeSignPreviewRecord({
          contractId: Number(contract.id),
          versionId: Number(versionId || 0),
          actorId,
          sourceDocHash: sourceHash,
          sourceHash,
          createdAtMs: Date.now(),
          pdfPath: previewPdfPath,
          buffer,
        });
        const previewPath = path
          .relative(CONTRACT_SIGN_PREVIEW_ROOT, previewPdfPath)
          .split(path.sep)
          .join("/");
        return {
          buffer,
          fileName: `${normalizeText(contract.contract_code) || "hop-dong"}-preview.pdf`,
          sourceHash,
          previewPath,
          previewToken: buildSignPreviewToken({
            contractId: contract.id,
            versionId: Number(versionId || 0),
            actorId,
            sourceHash,
            previewPath,
          }),
          versionId: Number(versionId || 0),
          contractId: Number(contract.id),
        };
      }

      return {
        buffer,
        fileName: `${normalizeText(contract.contract_code) || "hop-dong"}-preview.pdf`,
        sourceHash,
        previewPath: null,
        previewToken: buildSignPreviewToken({
          contractId: contract.id,
          versionId,
          actorId,
          sourceHash,
          previewPath: null,
        }),
        versionId,
        contractId: Number(contract.id),
      };
    }

    if (ext === "docx") {
      const previewDir = path.join(
        CONTRACT_SIGN_PREVIEW_ROOT,
        `${Number(contract.id)}_${versionId}_${actorId}`,
      );
      await ensureDir(previewDir);
      const sourceBuffer = await fs.promises.readFile(sourcePath);
      const sourceDocHash = crypto.createHash("sha1").update(sourceBuffer).digest("hex");
      const previewPdfPath = path.join(previewDir, `${sourceDocHash}.pdf`);
      const existing = await readSignPreviewRecord(previewPdfPath);
      if (
        existing &&
        Date.now() - Number(existing.createdAtMs || 0) <= CONTRACT_SIGN_PREVIEW_TTL_MS
      ) {
        await validateA4PortraitPdf(existing.buffer);
        const previewPath = path
          .relative(CONTRACT_SIGN_PREVIEW_ROOT, previewPdfPath)
          .split(path.sep)
          .join("/");
        return {
          buffer: existing.buffer,
          fileName: `${normalizeText(contract.contract_code) || "hop-dong"}-preview.pdf`,
          sourceHash: existing.sourceHash,
          previewPath,
          previewToken: buildSignPreviewToken({
            contractId: contract.id,
            versionId,
            actorId,
            sourceHash: existing.sourceHash,
            previewPath,
          }),
          versionId,
          contractId: Number(contract.id),
        };
      }

      const inFlightKey = `${Number(contract.id)}_${versionId}_${actorId}_${sourceDocHash}`;
      if (inFlightSignPreviews.has(inFlightKey)) {
        return await inFlightSignPreviews.get(inFlightKey);
      }

      const workPromise = (async () => {
        let converted = null;
        if (process.env.ONLYOFFICE_URL) {
          try {
            const fileToken = buildDocToken({
              purpose: "contract_file",
              contractId: Number(contract.id),
              file_id: versionId,
              user_id: user?.user_id || null,
              employee_id: Number(user?.employee_id || 0) || null,
              role_id: user?.role_id || "",
              data_scope: "ALL",
              permissions: Array.isArray(user?.permissions) ? user.permissions : [],
            });
            const sourceUrl = `${CONTRACT_PUBLIC_API_URL}/contracts/files/${fileToken}`;
            converted = await convertDocxToPdfWithOnlyOffice({
              sourceUrl,
              key: `contract-preview-${contract.id}-${versionId}-${sourceDocHash}`,
            });
          } catch (onlyOfficeErr) {
            console.warn(
              "ONLYOFFICE conversion unavailable, falling back to local browser PDF renderer:",
              onlyOfficeErr?.message || onlyOfficeErr,
            );
          }
        }

        if (!converted?.buffer) {
          const docxZip = new PizZip(sourceBuffer);
          const richHtml = extractDocxRichHtml(docxZip);
          converted = await convertHtmlToA4PdfWithBrowser({
            html: richHtml,
            title: normalizeText(contract.contract_code) || "Hợp đồng lao động",
          });
        }

        const previewBuffer = await normalizePdfPagesToA4Portrait(converted.buffer);
        await validateA4PortraitPdf(previewBuffer);
        const sourceHash = crypto.createHash("sha256").update(previewBuffer).digest("hex");
        await writeSignPreviewRecord({
          contractId: Number(contract.id),
          versionId,
          actorId,
          sourceDocHash,
          sourceHash,
          createdAtMs: Date.now(),
          pdfPath: previewPdfPath,
          buffer: previewBuffer,
        });
        const previewPath = path
          .relative(CONTRACT_SIGN_PREVIEW_ROOT, previewPdfPath)
          .split(path.sep)
          .join("/");
        return {
          buffer: previewBuffer,
          fileName: `${normalizeText(contract.contract_code) || "hop-dong"}-preview.pdf`,
          sourceHash,
          previewPath,
          previewToken: buildSignPreviewToken({
            contractId: contract.id,
            versionId,
            actorId,
            sourceHash,
            previewPath,
          }),
          versionId,
          contractId: Number(contract.id),
        };
      })().finally(() => {
        if (inFlightSignPreviews.get(inFlightKey) === workPromise) {
          inFlightSignPreviews.delete(inFlightKey);
        }
      });

      inFlightSignPreviews.set(inFlightKey, workPromise);
      return await workPromise;
    }

    return { unsupported: true };
  } catch (error) {
    if (error?.code === "UNSUPPORTED_PDF_PAGE_FORMAT") {
      return { unsupportedPdfPageFormat: true, details: error.details || null };
    }
    if (error?.code === "INVALID_PDF") return { invalidPdf: true };
    throw error;
  }
};

const resolveDirectorSigningSource = async ({
  user,
  context,
  allowGeneratedFallback = true,
}) => {
  const activeSubmission = context.directorSubmission || context.approvedSubmission;
  const fallbackFile = context.latestFileRow;

  const versionId = Number(activeSubmission?.version_id || fallbackFile?.id || 0);
  const versionNo = Number(activeSubmission?.version_no || fallbackFile?.version_no || 1);

  // 1. Ưu tiên bản PDF nhân viên đã ký Bên B (nếu đọc được trên ổ đĩa)
  const employeeSigCandidates = [
    context.employeeSignature,
    ...(Array.isArray(context.signatures)
      ? context.signatures.filter(
          (item) =>
            String(item.signer_party || item.signer_role || "").toUpperCase() === "EMPLOYEE" &&
            ["SUCCESS", "SIGNED"].includes(String(item.result || "").toUpperCase()) &&
            Boolean(item.official_file_path),
        )
      : []),
  ].filter(Boolean);

  for (const empSig of employeeSigCandidates) {
    if (!empSig.official_file_path) continue;
    const resolvedEmpPath = await resolveReadableMyContractFile(empSig.official_file_path);
    if (!resolvedEmpPath) continue;
    try {
      const pdfBuf = await readPdfBuffer(resolvedEmpPath);
      return {
        versionId: Number(empSig.file_id || versionId || 0),
        versionNo: Number(empSig.version_no || versionNo || 1),
        sourcePath: resolvedEmpPath,
        sourceFileName: empSig.official_file_name || "hop-dong-nv-ky.pdf",
        forcePdfBuffer: pdfBuf,
        cacheForcePdf: false,
        activeSubmission,
      };
    } catch {
      // Thử nguồn kế tiếp
    }
  }

  // 2. Thử các file hợp đồng từ submission, latestFileRow, hoặc mọi file thuộc contract_id / renewal_case_id
  const fileCandidates = [];
  if (activeSubmission?.file_path) {
    fileCandidates.push({
      id: activeSubmission.version_id,
      version_no: activeSubmission.version_no,
      file_name: activeSubmission.file_name,
      file_path: activeSubmission.file_path,
    });
  }
  if (fallbackFile?.file_path) {
    fileCandidates.push({
      id: fallbackFile.id,
      version_no: fallbackFile.version_no,
      file_name: fallbackFile.file_name,
      file_path: fallbackFile.file_path,
    });
  }

  const [dbFiles] = await db
    .query(
      `SELECT cf.id, cf.version_no, cf.file_name, cf.file_path
       FROM contract_files cf
       WHERE cf.contract_id = ?
          OR (? IS NOT NULL AND cf.renewal_case_id = ?)
       ORDER BY cf.version_no DESC, cf.id DESC
       LIMIT 10`,
      [
        Number(context.contract.id),
        context.contract.renewal_case_id || null,
        context.contract.renewal_case_id || null,
      ],
    )
    .catch(() => [[]]);
  for (const row of dbFiles) {
    if (row?.file_path) fileCandidates.push(row);
  }

  const seenPaths = new Set();
  for (const candidate of fileCandidates) {
    const rawPath = String(candidate.file_path || "").trim();
    if (!rawPath || seenPaths.has(rawPath)) continue;
    seenPaths.add(rawPath);
    const resolved = await resolveReadableMyContractFile(rawPath);
    if (resolved) {
      return {
        versionId: Number(candidate.id || versionId || 0),
        versionNo: Number(candidate.version_no || versionNo || 1),
        sourcePath: resolved,
        sourceFileName: candidate.file_name || path.basename(resolved),
        forcePdfBuffer: null,
        cacheForcePdf: false,
        activeSubmission,
      };
    }
  }

  // 3. Fallback cuối: tự sinh PDF từ dữ liệu hợp đồng (giống chức năng xuất hợp đồng)
  if (allowGeneratedFallback) {
    try {
      const { generateContractExportFile } = await import("./contract-export.service.js");
      const exported = await generateContractExportFile(
        user,
        Number(context.contract.id),
        "pdf",
      );
      if (exported?.buffer && isPdfBuffer(exported.buffer)) {
        return {
          versionId: Number(versionId || 0),
          versionNo: Number(versionNo || 1),
          sourcePath: null,
          sourceFileName: exported.fileName || `${context.contract.contract_code || "hop-dong"}.pdf`,
          forcePdfBuffer: exported.buffer,
          cacheForcePdf: true,
          activeSubmission,
        };
      }
    } catch (err) {
      console.warn(
        "[resolveDirectorSigningSource] Fallback generateContractExportFile failed:",
        err?.message || err,
      );
    }
  }

  console.warn("[resolveDirectorSigningSource] missingFile", {
    contractId: context.contract.id,
    submissionFile: activeSubmission?.file_path || null,
    latestFile: fallbackFile?.file_path || null,
    empSigFile: context.employeeSignature?.official_file_path || null,
  });
  return null;
};

export const getContractSignPreviewPdf = async (user, contractId) => {
  const context = await getContractAccessContext(user, Number(contractId));
  if (context.notFound) return { notFound: true };
  if (!context.access.isDirector || !context.actorActive || !canSignContracts(user)) {
    return {
      forbidden: true,
      reason: context.actorActive
        ? "Bạn không có quyền xem trước hợp đồng để ký"
        : "Người thực hiện không còn trong diện làm việc",
    };
  }
  if (!["PENDING_APPROVAL", "APPROVED"].includes(context.approval?.state)) {
    return { invalidState: true, approval: context.approval || null };
  }
  if (context.companySignature) return { alreadySigned: true };

  const resolvedSource = await resolveDirectorSigningSource({
    user,
    context,
    allowGeneratedFallback: true,
  });
  if (!resolvedSource) return { missingFile: true };

  return buildSignPreviewPdfForSource({
    user,
    contract: context.contract,
    versionId: resolvedSource.versionId,
    sourcePath: resolvedSource.sourcePath,
    sourceFileName: resolvedSource.sourceFileName,
    forcePdfBuffer: resolvedSource.forcePdfBuffer,
    cacheForcePdf: resolvedSource.cacheForcePdf,
  });
};

const resolveEmployeeSigningSource = async ({
  user,
  context,
  allowGeneratedFallback = true,
}) => {
  const fileRow = context.latestFileRow || null;
  if (fileRow?.file_path) {
    const sourcePath = resolveContractFilePath(fileRow.file_path);
    if (sourcePath) {
      try {
        await fs.promises.access(sourcePath, fs.constants.R_OK);
        return {
          versionId: Number(fileRow.id || 0),
          versionNo: Number(fileRow.version_no || 0),
          sourcePath,
          sourceFileName: fileRow.file_name || path.basename(sourcePath),
          forcePdfBuffer: null,
          cacheForcePdf: false,
        };
      } catch {
        // Fall through to generated PDF fallback when file is missing on disk
      }
    }
  }

  if (allowGeneratedFallback) {
    try {
      const { generateContractExportFile } = await import("./contract-export.service.js");
      const exported = await generateContractExportFile(
        user,
        Number(context.contract.id),
        "pdf",
      );
      if (exported?.buffer && isPdfBuffer(exported.buffer)) {
        return {
          versionId: Number(fileRow?.id || 0),
          versionNo: Number(fileRow?.version_no || 1),
          sourcePath: null,
          sourceFileName:
            exported.fileName || `${context.contract.contract_code || "hop-dong"}.pdf`,
          forcePdfBuffer: exported.buffer,
          cacheForcePdf: true,
        };
      }
    } catch (err) {
      console.warn(
        "[resolveEmployeeSigningSource] Fallback generateContractExportFile failed:",
        err?.message || err,
      );
    }
  }

  return null;
};

export const getMyContractSignPreviewPdf = async (user, contractId) => {
  await ensureContractWorkflowSchema();
  const employeeId = resolveSelfEmployeeId(user);
  if (!employeeId) return { missingEmployee: true };

  const contractPk = parsePositiveInt(contractId);
  if (!contractPk) return { notFound: true };

  const selfUser = {
    ...user,
    employee_id: employeeId,
    data_scope: "SELF",
  };
  const context = await getContractAccessContext(selfUser, contractPk);
  if (context.notFound || Number(context.contract.employee_id) !== employeeId) {
    return { notFound: true };
  }
  if (!context.actorActive) {
    return {
      forbidden: true,
      reason: "Người thực hiện không còn trong diện làm việc",
    };
  }
  if (context.approval?.state !== "PENDING_EMPLOYEE_SIGN") {
    return { invalidState: true, approval: context.approval || null };
  }

  const resolvedSource = await resolveEmployeeSigningSource({
    user: selfUser,
    context,
    allowGeneratedFallback: true,
  });
  if (!resolvedSource) return { missingFile: true };

  return buildSignPreviewPdfForSource({
    user: selfUser,
    contract: context.contract,
    versionId: resolvedSource.versionId,
    sourcePath: resolvedSource.sourcePath,
    sourceFileName: resolvedSource.sourceFileName,
    forcePdfBuffer: resolvedSource.forcePdfBuffer,
    cacheForcePdf: resolvedSource.cacheForcePdf,
  });
};

const resolveSelfEmployeeId = (user) => parsePositiveInt(user?.employee_id);

export const getMyOfficialContracts = async (user) => {
  await ensureContractWorkflowSchema();
  const employeeId = resolveSelfEmployeeId(user);
  if (!employeeId) return { missingEmployee: true };

  const [rows] = await db.query(
    `SELECT
      c.id,
      c.contract_code,
      c.contract_type,
      DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
      DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
      c.signed_salary,
      c.insurance_salary,
      c.status,
      CASE WHEN ${IS_SUPERSEDED_CONTRACT_SQL} THEN 1 ELSE 0 END AS is_superseded,
      DATE_FORMAT(c.superseded_at, '%Y-%m-%d %H:%i:%s') AS superseded_at,
      ${RENEWED_TO_SELECT_SQL},
      c.approval_status,
      c.rejection_reason,
      c.revision_request,
      c.note,
      c.renewal_case_id,
      DATE_FORMAT(c.employee_sent_at, '%Y-%m-%d %H:%i:%s') AS employee_sent_at,
      DATE_FORMAT(c.employee_signed_at, '%Y-%m-%d %H:%i:%s') AS employee_signed_at,
      e.employee_code,
      e.full_name,
      cf.id AS current_file_id,
      cf.version_no AS current_file_version_no,
      cf.file_name AS current_file_name,
      cs.id AS official_signature_id,
      cs.official_file_path,
      cs.official_file_name,
      cs.mime_type AS official_mime_type,
      cs.version_no AS official_version_no,
      DATE_FORMAT(cs.signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
      cs.signer_name,
      cs.signature_method,
      cse.id AS emp_signature_id,
      cse.official_file_path AS emp_file_path,
      cse.official_file_name AS emp_file_name,
      cse.mime_type AS emp_mime_type,
      cse.version_no AS emp_version_no,
      DATE_FORMAT(cse.signed_at, '%Y-%m-%d %H:%i:%s') AS emp_signed_at,
      cse.signer_name AS emp_signer_name,
      cse.signature_method AS emp_signature_method
    FROM contracts c
    INNER JOIN employees e ON e.id = c.employee_id
    LEFT JOIN (
      SELECT contract_id, MAX(id) AS current_file_id
      FROM contract_files
      GROUP BY contract_id
    ) cfm ON cfm.contract_id = c.id
    LEFT JOIN contract_files cf ON cf.id = cfm.current_file_id
    LEFT JOIN (
      SELECT contract_id, MAX(id) AS company_sig_id
      FROM contract_signatures
      WHERE COALESCE(signer_party, 'COMPANY') = 'COMPANY'
        AND result IN ('SUCCESS', 'SIGNED')
      GROUP BY contract_id
    ) csm ON csm.contract_id = c.id
    LEFT JOIN contract_signatures cs ON cs.id = csm.company_sig_id
    LEFT JOIN (
      SELECT contract_id, MAX(id) AS emp_sig_id
      FROM contract_signatures
      WHERE (signer_party = 'EMPLOYEE' OR UPPER(COALESCE(signer_role, '')) = 'EMPLOYEE')
        AND result IN ('SUCCESS', 'SIGNED')
      GROUP BY contract_id
    ) csem ON csem.contract_id = c.id
    LEFT JOIN contract_signatures cse ON cse.id = csem.emp_sig_id
    WHERE c.employee_id = ?
      AND COALESCE(c.status, '') <> 'CANCELLED'
      AND (
        c.status IN ('ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'SIGNED', 'TERMINATED')
        OR c.approval_status IN (
          'PENDING_EMPLOYEE_SIGN',
          'EMPLOYEE_REVISION_REQUESTED',
          'EMPLOYEE_SIGNED',
          'PENDING_APPROVAL',
          'APPROVED',
          'REJECTED',
          'SIGNED'
        )
        OR (
          c.status = 'DRAFT'
          AND COALESCE(c.approval_status, 'DRAFT') = 'DRAFT'
          AND c.revision_request IS NOT NULL
          AND TRIM(c.revision_request) <> ''
        )
        OR c.superseded_at IS NOT NULL
      )
    ORDER BY
      is_superseded ASC,
      COALESCE(c.signed_at, c.start_date, c.created_at) DESC,
      c.id DESC`,
    [employeeId],
  );
  if (!rows.length) return { contracts: [] };

  const contractIds = rows.map((r) => Number(r.id));
  const renewalCaseIds = [
    ...new Set(rows.map((r) => Number(r.renewal_case_id || 0)).filter(Boolean)),
  ];
  const [sigRows] = await db.query(
    `SELECT cs.id AS official_signature_id, cs.contract_id,
            cs.official_file_path, cs.official_file_name,
            cs.mime_type AS official_mime_type, cs.version_no AS official_version_no,
            DATE_FORMAT(cs.signed_at, '%Y-%m-%d %H:%i:%s') AS signature_signed_at,
            cs.signer_name, cs.signature_method
       FROM contract_signatures cs
      WHERE cs.contract_id IN (${contractIds.map(() => "?").join(", ")})
        AND cs.result = 'SUCCESS'
        AND cs.official_file_path IS NOT NULL
        AND cs.official_file_name IS NOT NULL
      ORDER BY cs.id DESC`,
    contractIds,
  );
  const sigByContract = new Map();
  for (const s of sigRows) {
    const cid = Number(s.contract_id);
    if (!sigByContract.has(cid)) sigByContract.set(cid, s);
  }

  const fileWhereParts = [`cf.contract_id IN (${contractIds.map(() => "?").join(", ")})`];
  const fileParams = [...contractIds];
  if (renewalCaseIds.length) {
    fileWhereParts.push(`cf.renewal_case_id IN (${renewalCaseIds.map(() => "?").join(", ")})`);
    fileParams.push(...renewalCaseIds);
  }
  const [fileRows] = await db.query(
    `SELECT cf.id AS renewal_file_id, cf.contract_id, cf.renewal_case_id,
            cf.file_path AS renewal_file_path, cf.file_name AS renewal_file_name,
            cf.mime_type AS renewal_mime_type, cf.version_no AS renewal_version_no,
            cf.file_category
       FROM contract_files cf
      WHERE (${fileWhereParts.join(" OR ")})
        AND cf.file_category IN ('RENEWAL_SIGNED', 'CONTRACT_OFFICIAL', 'RENEWAL_DRAFT')
      ORDER BY FIELD(cf.file_category, 'RENEWAL_SIGNED', 'CONTRACT_OFFICIAL', 'RENEWAL_DRAFT'), cf.version_no DESC, cf.id DESC`,
    fileParams,
  );
  const fileByContract = new Map();
  const fileByCase = new Map();
  for (const f of fileRows) {
    const cid = Number(f.contract_id || 0);
    const caseId = Number(f.renewal_case_id || 0);
    if (cid && !fileByContract.has(cid)) fileByContract.set(cid, f);
    if (caseId && !fileByCase.has(caseId)) fileByCase.set(caseId, f);
  }

  const checkOfficialAccessible = async (storedPath) => {
    if (!storedPath) return false;
    const filePath = resolveOfficialFilePath(storedPath);
    if (!filePath) return false;
    try {
      await fs.promises.access(filePath, fs.constants.R_OK);
      return true;
    } catch {
      return false;
    }
  };

  const contracts = await Promise.all(
    rows.map(async (row) => {
      const [hasCompanyFile, hasEmployeeFile] = await Promise.all([
        checkOfficialAccessible(row.official_file_path),
        checkOfficialAccessible(row.emp_file_path),
      ]);
      const displayFile = hasCompanyFile
        ? {
          signature_id: Number(row.official_signature_id),
          file_name: row.official_file_name,
          mime_type: row.official_mime_type,
          version_no: Number(row.official_version_no || 0),
          signed_at: row.signed_at,
          signer_name: row.signer_name,
          signature_method: row.signature_method,
          has_file: true,
        }
        : hasEmployeeFile
          ? {
            signature_id: Number(row.emp_signature_id),
            file_name: row.emp_file_name,
            mime_type: row.emp_mime_type,
            version_no: Number(row.emp_version_no || 0),
            signed_at: row.emp_signed_at,
            signer_name: row.emp_signer_name,
            signature_method: row.emp_signature_method,
            has_file: true,
          }
          : null;

      const cid = Number(row.id);
      return {
        id: cid,
        contract_code: row.contract_code,
        employee_code: row.employee_code,
        full_name: row.full_name,
        contract_type: row.contract_type,
        start_date: row.start_date,
        end_date: row.end_date,
        effective_date: row.effective_date || null,
        signed_salary: row.signed_salary,
        insurance_salary: row.insurance_salary,
        status: row.status,
        approval_status: row.approval_status,
        rejection_reason: row.rejection_reason,
        revision_request: row.revision_request,
        note: row.note,
        employee_sent_at: row.employee_sent_at,
        employee_signed_at: row.employee_signed_at || row.emp_signed_at || null,
        current_file_version_no: Number(row.current_file_version_no || 0) || null,
        current_file_name: row.current_file_name || null,
        is_reworked:
          String(row.status || "").toUpperCase() === "DRAFT" &&
          String(row.approval_status || "DRAFT").toUpperCase() === "DRAFT" &&
          Boolean(String(row.revision_request || "").trim()),
        can_sign: String(row.approval_status || "").toUpperCase() === "PENDING_EMPLOYEE_SIGN",
        can_request_revision: String(row.approval_status || "").toUpperCase() === "PENDING_EMPLOYEE_SIGN",
        has_official_file: Boolean(displayFile?.has_file),
        official: displayFile,
        employee_signature: row.emp_signature_id
          ? {
            signature_id: Number(row.emp_signature_id),
            file_name: row.emp_file_name,
            mime_type: row.emp_mime_type,
            version_no: Number(row.emp_version_no || 0),
            signed_at: row.emp_signed_at,
            signer_name: row.emp_signer_name,
            signature_method: row.emp_signature_method,
            has_file: hasEmployeeFile,
          }
          : null,
      };
    }),
  );

  return { contracts };
};

export const getMyContractApprovalHistory = async (user, contractId) => {
  await ensureContractWorkflowSchema();
  const employeeId = resolveSelfEmployeeId(user);
  if (!employeeId) return { missingEmployee: true };

  const contractPk = parsePositiveInt(contractId);
  if (!contractPk) return { notFound: true };

  const selfUser = {
    ...user,
    employee_id: employeeId,
    data_scope: "SELF",
  };
  const contract = await findScopedContract(selfUser, contractPk);
  if (!contract || Number(contract.employee_id) !== employeeId) {
    return { notFound: true };
  }

  const upperStatus = String(contract.status || "").toUpperCase();
  const upperApproval = String(contract.approval_status || "DRAFT").toUpperCase();
  const isVisibleToEmployee =
    ["ACTIVE", "EXPIRING_SOON", "EXPIRED", "TERMINATED"].includes(upperStatus) ||
    [
      "PENDING_EMPLOYEE_SIGN",
      "EMPLOYEE_REVISION_REQUESTED",
      "EMPLOYEE_SIGNED",
      "PENDING_APPROVAL",
      "APPROVED",
      "REJECTED",
      "SIGNED",
    ].includes(upperApproval) ||
    (upperStatus === "DRAFT" &&
      upperApproval === "DRAFT" &&
      Boolean(String(contract.revision_request || "").trim()));
  if (!isVisibleToEmployee) return { notFound: true };

  const [history, submissions, signatures, versions] = await Promise.all([
    getContractHistory(contractPk),
    getContractSubmissions(contractPk),
    getContractSignatures(contractPk),
    getContractFileVersions(contractPk),
  ]);
  const approval = deriveApprovalState(history, contract.status, contract);

  return {
    contract: {
      id: Number(contract.id),
      contract_code: contract.contract_code,
      contract_type: contract.contract_type,
      start_date: contract.start_date,
      end_date: contract.end_date,
      signed_salary: contract.signed_salary,
      insurance_salary: contract.insurance_salary,
      status: contract.status,
      approval_status: contract.approval_status,
      rejection_reason: contract.rejection_reason,
      revision_request: contract.revision_request,
      note: contract.note,
    },
    approval,
    history,
    submissions,
    signatures,
    versions,
  };
};

export const getMyOfficialContractFile = async (
  user,
  contractId,
  signatureId = null,
) => {
  await ensureContractWorkflowSchema();
  const employeeId = resolveSelfEmployeeId(user);
  if (!employeeId) return { missingEmployee: true };

  const contractPk = parsePositiveInt(contractId);
  if (!contractPk) return { notFound: true };

  const [contractRows] = await db.query(
    `SELECT c.id AS contract_id, c.contract_code, c.renewal_case_id,
            DATE_FORMAT(c.signed_at, '%Y-%m-%d %H:%i:%s') AS contract_signed_at,
            c.signed_by_company_name
       FROM contracts c
      WHERE c.id = ? AND c.employee_id = ?
      LIMIT 1`,
    [contractPk, employeeId],
  );
  const row = contractRows[0];
  if (!row) return { notFound: true };

  const requestedSignatureId = parsePositiveInt(signatureId);
  const [sigRows] = await db.query(
    `SELECT id AS signature_id, official_file_path, official_file_name,
            mime_type, version_no, signed_at, signer_name, signature_method
       FROM contract_signatures
      WHERE contract_id = ?
        AND result IN ('SUCCESS', 'SIGNED')
        AND official_file_path IS NOT NULL
        AND official_file_name IS NOT NULL
        ${requestedSignatureId ? "AND id = ?" : ""}
      ORDER BY
        CASE WHEN COALESCE(signer_party, 'COMPANY') = 'COMPANY' THEN 0 ELSE 1 END ASC,
        id DESC
      LIMIT 1`,
    requestedSignatureId ? [contractPk, requestedSignatureId] : [contractPk],
  );
  const sig = sigRows[0] || null;

  let cf = null;
  if (!sig) {
    const fileParams = [contractPk];
    let caseClause = "";
    if (row.renewal_case_id) {
      caseClause = " OR cf.renewal_case_id = ?";
      fileParams.push(Number(row.renewal_case_id));
    }
    const [fileRows] = await db.query(
      `SELECT cf.id AS renewal_file_id, cf.file_path AS renewal_file_path,
              cf.file_name AS renewal_file_name, cf.mime_type AS renewal_mime_type,
              cf.version_no AS renewal_version_no
         FROM contract_files cf
        WHERE (cf.contract_id = ?${caseClause})
        ORDER BY
          CASE cf.file_category
            WHEN 'RENEWAL_SIGNED' THEN 1
            WHEN 'CONTRACT_OFFICIAL' THEN 2
            WHEN 'RENEWAL_DRAFT' THEN 3
            ELSE 4
          END ASC,
          cf.version_no DESC,
          cf.id DESC
        LIMIT 1`,
      fileParams,
    );
    cf = fileRows[0] || null;
  }

  if (!sig && !cf) return { missingFile: true };

  const hasSigFile = Boolean(sig?.signature_id && sig?.official_file_path);
  let storedPath = hasSigFile ? sig.official_file_path : cf?.renewal_file_path;
  let filePath = await resolveReadableMyContractFile(storedPath);
  if (!filePath && hasSigFile) {
    // Nếu file chữ ký trên ổ đĩa không tồn tại, fallback về file hợp đồng mới nhất
    const latestCf = await getContractFileRow(contractPk);
    if (latestCf?.file_path) {
      filePath = await resolveReadableMyContractFile(latestCf.file_path);
      if (filePath) {
        cf = {
          renewal_file_id: latestCf.id,
          renewal_file_path: latestCf.file_path,
          renewal_file_name: latestCf.file_name,
          renewal_mime_type: latestCf.mime_type,
          renewal_version_no: latestCf.version_no,
        };
      }
    }
  }
  if (!filePath) return { missingFile: true };

  const resolvedFileName =
    hasSigFile && filePath && storedPath === sig.official_file_path
      ? sig.official_file_name
      : cf?.renewal_file_name || `${row.contract_code || "hop-dong"}.pdf`;
  const resolvedMimeType =
    hasSigFile && filePath && storedPath === sig.official_file_path
      ? sig.mime_type
      : cf?.renewal_mime_type || "application/pdf";

  const ext = normalizeExtension(resolvedFileName || filePath);
  if (ext === "docx") {
    try {
      const preview = await buildSignPreviewPdfForSource({
        user,
        contract: { id: Number(row.contract_id), contract_code: row.contract_code },
        versionId: Number((hasSigFile ? sig.signature_id : cf?.renewal_file_id) || 0),
        sourcePath: filePath,
        sourceFileName: resolvedFileName,
      });
      if (preview?.buffer) {
        return {
          buffer: preview.buffer,
          fileName: `${normalizeText(row.contract_code) || "hop-dong"}.pdf`,
          mimeType: "application/pdf",
          contractId: Number(row.contract_id),
          contractCode: row.contract_code,
          signature: {
            id: Number(sig?.signature_id || cf?.renewal_file_id),
            version_no: Number((hasSigFile ? sig.version_no : cf?.renewal_version_no) || 1),
            signed_at: sig?.signed_at || row.contract_signed_at || null,
            signer_name: sig?.signer_name || row.signed_by_company_name || null,
            signature_method: sig?.signature_method || "RENEWAL_ARCHIVE",
          },
        };
      }
    } catch (err) {
      console.warn("Không thể chuyển DOCX sang PDF cho my official-file:", err?.message || err);
    }
  }

  return {
    filePath,
    fileName: resolvedFileName,
    mimeType: resolvedMimeType,
    contractId: Number(row.contract_id),
    contractCode: row.contract_code,
    signature: {
      id: Number(sig?.signature_id || cf?.renewal_file_id),
      version_no: Number((hasSigFile ? sig.version_no : cf?.renewal_version_no) || 1),
      signed_at: sig?.signed_at || row.contract_signed_at || null,
      signer_name: sig?.signer_name || row.signed_by_company_name || null,
      signature_method: sig?.signature_method || "RENEWAL_ARCHIVE",
    },
  };
};

export const getMyOfficialContractEditorConfig = async (user, contractId) => {
  const file = await getMyOfficialContractFile(user, contractId);
  if (file.notFound || file.missingFile || file.missingEmployee) return file;
  if (normalizeExtension(file.fileName) !== "docx") return { unsupported: true };
  if (!DOC_JWT_SECRET) return { disabled: true };

  const actorId = resolveSelfEmployeeId(user);
  const tokenPayload = {
    user_id: user?.user_id || null,
    employee_id: actorId,
    role_id: user?.role_id || "",
    data_scope: "SELF",
    permissions: Array.isArray(user?.permissions) ? user.permissions : [],
  };
  const fileToken = buildDocToken({
    purpose: "contract_official_file",
    contractId: file.contractId,
    file_id: file.signature.id,
    ...tokenPayload,
  });
  const documentKey = crypto
    .createHash("sha1")
    .update(`official:${file.contractId}:${file.signature.id}:${file.filePath}`)
    .digest("hex");

  const config = {
    document: {
      fileType: "docx",
      key: documentKey,
      title: file.fileName,
      url: `${CONTRACT_PUBLIC_API_URL}/contracts/files/${fileToken}`,
      permissions: {
        download: true,
        print: true,
        copy: true,
        edit: false,
        modifyContent: false,
        fillForms: false,
        comment: false,
      },
    },
    documentType: "text",
    editorConfig: {
      mode: "view",
      lang: "vi",
      user: {
        id: String(user?.user_id || actorId),
        name: normalizeText(user?.full_name || user?.username) || "Nhân viên",
      },
      customization: {
        autosave: false,
        forcesave: false,
      },
    },
  };

  return {
    enabled: true,
    mode: "view",
    editorScriptUrl: `${ONLYOFFICE_PUBLIC_URL}/web-apps/apps/api/documents/api.js`,
    config: {
      ...config,
      token: jwt.sign(config, requireDocJwtSecret(), { noTimestamp: true }),
    },
  };
};

const SIGNATURE_PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const parseSignatureData = (value) => {
  const raw = normalizeText(value);
  if (!raw) return { missing: true };
  const match = raw.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return { invalid: true };

  let buffer;
  try {
    buffer = Buffer.from(match[1], "base64");
  } catch {
    return { invalid: true };
  }
  if (!buffer.length || buffer.length > 2 * 1024 * 1024) return { invalid: true };
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(SIGNATURE_PNG_MAGIC)) {
    return { invalid: true };
  }

  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height || width > 4000 || height > 2000) {
    return { invalid: true };
  }

  return {
    buffer,
    ext: "png",
    mimeType: "image/png",
    width,
    height,
  };
};

const resolveUserIdsForContractRecipients = async ({
  employeeIds = [],
  roles = [],
} = {}) => {
  const userIds = new Set();
  const empIds = [...new Set(employeeIds.map(Number).filter(Boolean))];
  if (empIds.length) {
    const placeholders = empIds.map(() => "?").join(",");
    const [rows] = await db.query(
      `SELECT id FROM users WHERE employee_id IN (${placeholders}) AND is_active = 1`,
      empIds,
    );
    for (const row of rows) userIds.add(Number(row.id));
  }
  const roleIds = [...new Set(roles.map((r) => normalizeText(r).toUpperCase()).filter(Boolean))];
  if (roleIds.length) {
    const placeholders = roleIds.map(() => "?").join(",");
    const [rows] = await db.query(
      `SELECT id FROM users WHERE UPPER(role_id) IN (${placeholders}) AND is_active = 1`,
      roleIds,
    );
    for (const row of rows) userIds.add(Number(row.id));
  }
  return [...userIds].filter(Boolean);
};

const emitRealtimeContractNotifications = async ({
  employeeIds = [],
  roles = [],
  type,
  title,
  message,
  priority = "HIGH",
  displayMode = "TOAST_STICKY",
  actionUrl = null,
  actionLabel = null,
  requireAction = false,
  dedupeKey = null,
  payload = {},
} = {}) => {
  try {
    await ensureNotificationSchema();
    const userIds = await resolveUserIdsForContractRecipients({ employeeIds, roles });
    if (!userIds.length) return [];
    const createdRows = [];
    for (const userId of userIds) {
      const row = await createNotification(db, {
        recipient_user_id: userId,
        recipient_employee_id: employeeIds.length === 1 ? Number(employeeIds[0]) : null,
        title,
        message,
        type,
        audience_scope: roles.length ? "ROLE" : "INDIVIDUAL",
        target_role_id: roles.length === 1 ? roles[0] : null,
        priority,
        display_mode: displayMode,
        payload,
        action_url: actionUrl,
        action_label: actionLabel,
        require_action: requireAction ? 1 : 0,
        dedupe_key: dedupeKey ? `${dedupeKey}:${userId}`.slice(0, 150) : null,
      });
      if (row) {
        createdRows.push(row);
        publishNotificationRow(row);
      }
    }
    return createdRows;
  } catch (err) {
    console.warn("emitRealtimeContractNotifications error:", err?.message || err);
    return [];
  }
};

const resolveRealtimeContractNotifications = async (contractId, types = []) => {
  try {
    const contractPk = Number(contractId);
    const typeList = [...new Set(types.map((t) => normalizeText(t)).filter(Boolean))];
    if (!contractPk || !typeList.length) return;
    await ensureNotificationSchema();
    const placeholders = typeList.map(() => "?").join(",");
    const [rows] = await db.query(
      `SELECT id, recipient_user_id
       FROM notifications
       WHERE is_resolved = 0
         AND type IN (${placeholders})
         AND CAST(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.contract_id')) AS UNSIGNED) = ?`,
      [...typeList, contractPk],
    );
    if (!rows.length) return;
    const idPlaceholders = rows.map(() => "?").join(",");
    await db.query(
      `UPDATE notifications
       SET is_resolved = 1, is_read = 1, resolved_at = NOW(), read_at = COALESCE(read_at, NOW())
       WHERE id IN (${idPlaceholders})`,
      rows.map((r) => r.id),
    );
    for (const row of rows) {
      if (!row.recipient_user_id) continue;
      publishNotificationEvent(row.recipient_user_id, "notification:resolved", {
        id: row.id,
        contract_id: contractPk,
      });
    }
  } catch (err) {
    console.warn("resolveRealtimeContractNotifications error:", err?.message || err);
  }
};

const getVietnamNowParts = () => {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(now).map((p) => [p.type, p.value]),
  );
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return {
    sqlDateTime: `${parts.year}-${parts.month}-${parts.day} ${hour}:${parts.minute}:${parts.second}`,
    displayDate: `${parts.day}/${parts.month}/${parts.year}`,
  };
};

const prepareAndStampSignedPdf = async ({
  contractPk,
  contractCode,
  versionId,
  versionNo,
  actorUserId,
  sourcePath,
  sourceFileName,
  forcePdfBuffer = null,
  signature,
  payload = {},
  filePrefix = "",
  signedDateText = "",
}) => {
  const previewClaims = verifySignPreviewToken(payload.previewToken, {
    contractId: contractPk,
    versionId,
    actorId: actorUserId,
  });
  if (!previewClaims) return { error: { previewRequired: true } };

  const placementValidation = validateSignaturePlacement(payload.signaturePlacement);
  if (!placementValidation.valid) return { error: { invalidSignaturePlacement: true } };

  const year = String(new Date().getFullYear());
  const directory = path.resolve(CONTRACT_OFFICIAL_ROOT, year);
  const safeCode =
    normalizeText(contractCode).replace(/[^a-zA-Z0-9_-]/g, "_") || "hop_dong";
  const stamp = Date.now();
  const safePrefix = filePrefix ? `${filePrefix}_` : "";
  const officialFileName = `${safeCode}_${safePrefix}v${Number(versionNo || 0)}_${stamp}.pdf`;
  const officialPath = path.join(directory, officialFileName);
  const signatureFileName = `${safeCode}_${safePrefix}v${Number(versionNo || 0)}_${stamp}_signature.${signature.ext}`;
  const signaturePath = path.join(directory, signatureFileName);
  const officialRelativePath = toStoredRelativePath(officialPath);
  const signatureRelativePath = toStoredRelativePath(signaturePath);
  const directoryPath = path.resolve(directory);
  const officialsRoot = path.resolve(CONTRACT_OFFICIAL_ROOT);
  if (directoryPath !== officialsRoot && !directoryPath.startsWith(`${officialsRoot}${path.sep}`)) {
    return { error: { invalidFile: true } };
  }
  await fs.promises.mkdir(directoryPath, { recursive: true });

  const generatedFiles = [officialPath, signaturePath];
  let signatureWritten = false;
  const failWithCleanup = async (result) => {
    if (signatureWritten) await cleanupFiles(generatedFiles);
    return { error: result };
  };

  try {
    const extension = normalizeExtension(sourceFileName);
    const previewHash = normalizeText(previewClaims.sourceHash) || null;
    const previewPath = normalizeText(previewClaims.previewPath);
    const rawSourceBuffer = forcePdfBuffer
      ? forcePdfBuffer
      : sourcePath
        ? await fs.promises.readFile(sourcePath).catch(() => Buffer.alloc(0))
        : Buffer.alloc(0);
    const sourceIsPdf = Boolean(forcePdfBuffer) || isPdfBuffer(rawSourceBuffer);
    let officialPdfBuffer = null;

    if (previewPath) {
      const safePreviewPath =
        !path.isAbsolute(previewPath)
          ? resolveSafePdfPath(CONTRACT_SIGN_PREVIEW_ROOT, path.join(CONTRACT_SIGN_PREVIEW_ROOT, previewPath))
          : null;
      if (!safePreviewPath || !previewHash) return { error: { previewRequired: true } };
      const preview = await readSignPreviewRecord(safePreviewPath);
      if (!preview) return failWithCleanup({ invalidPreview: true });
      if (Number(preview.contractId) !== contractPk) return { error: { invalidPreview: true } };
      if (Number(preview.versionId) !== Number(versionId)) return { error: { invalidPreview: true } };
      if (String(preview.actorId || "") !== String(actorUserId || "")) {
        return { error: { invalidPreview: true } };
      }
      if (Date.now() - Number(preview.createdAtMs || 0) > CONTRACT_SIGN_PREVIEW_TTL_MS) {
        return { error: { invalidPreview: true } };
      }
      const previewBufferHash = crypto.createHash("sha256").update(preview.buffer).digest("hex");
      if (previewHash !== preview.sourceHash || previewHash !== previewBufferHash) {
        return { error: { invalidPreview: true } };
      }
      await fs.promises.writeFile(signaturePath, signature.buffer, { flag: "wx", mode: 0o600 });
      await fs.promises.chmod(signaturePath, 0o600).catch(() => { });
      signatureWritten = true;
      officialPdfBuffer = await stampSignatureOnPdf({
        pdfBuffer: preview.buffer,
        signatureBuffer: signature.buffer,
        placement: placementValidation.value,
        signedDateText,
      });
    } else if (sourceIsPdf) {
      if (!previewHash) return { error: { previewRequired: true } };
      const normalizedPdfBuffer = await ensureA4PortraitPdfBuffer(rawSourceBuffer);
      const signSourceHash = crypto.createHash("sha256").update(normalizedPdfBuffer).digest("hex");
      if (previewHash !== signSourceHash) return { error: { invalidPreview: true } };
      await fs.promises.writeFile(signaturePath, signature.buffer, { flag: "wx", mode: 0o600 });
      await fs.promises.chmod(signaturePath, 0o600).catch(() => { });
      signatureWritten = true;
      officialPdfBuffer = await stampSignatureOnPdf({
        pdfBuffer: normalizedPdfBuffer,
        signatureBuffer: signature.buffer,
        placement: placementValidation.value,
        signedDateText,
      });
    } else if (extension === "docx") {
      return { error: { previewRequired: true } };
    } else {
      throw Object.assign(new Error("UNSUPPORTED_OFFICIAL_PDF_SOURCE"), {
        code: "UNSUPPORTED_OFFICIAL_PDF_SOURCE",
      });
    }

    await fs.promises.writeFile(officialPath, officialPdfBuffer, { flag: "wx", mode: 0o600 });
    await fs.promises.chmod(officialPath, 0o600).catch(() => { });
    const officialFileStat = await fs.promises.stat(officialPath);

    return {
      officialPath,
      officialFileName,
      officialRelativePath,
      signaturePath,
      signatureFileName,
      signatureRelativePath,
      officialFileSize: Number(officialFileStat.size || 0),
      generatedFiles,
    };
  } catch (error) {
    await cleanupFiles(generatedFiles);
    if (error?.code === "PDF_SIGN_NOT_IMPLEMENTED") return { error: { officialPdfRequired: true } };
    if (error?.code === "INVALID_PLACEMENT") return { error: { invalidSignaturePlacement: true } };
    if (error?.code === "INVALID_SIGNATURE_IMAGE") return { error: { invalidSignature: true } };
    if (error?.code === "UNSUPPORTED_PDF_PAGE_FORMAT") {
      return { error: { unsupportedPdfPageFormat: true, details: error.details || null } };
    }
    if (error?.code === "INVALID_PDF") return { error: { invalidPdf: true } };
    if (error?.code === "UNSUPPORTED_OFFICIAL_PDF_SOURCE") {
      return { error: { unsupportedOfficialSource: true } };
    }
    throw error;
  }
};

export const sendContractToEmployee = async (user, contractId, note = "") => {
  await ensureContractWorkflowSchema();
  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canSendToEmployee) {
    return {
      forbidden: true,
      reason: context.permissions.sendToEmployeeBlockReason || "Không thể gửi hợp đồng cho nhân viên ký",
    };
  }

  const contractPk = Number(contractId);
  const actorId = context.actorEmployeeId;
  if (!actorId) return { missingCreator: true };

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const [contractRows] = await connection.query(
      `SELECT id, contract_code, employee_id, approval_status
       FROM contracts WHERE id = ? FOR UPDATE`,
      [contractPk],
    );
    const lockedContract = contractRows[0] || null;
    if (!lockedContract) {
      await connection.rollback();
      return { notFound: true };
    }

    const currentStatus = String(lockedContract.approval_status || "DRAFT").toUpperCase();
    if (!["DRAFT", "EMPLOYEE_REVISION_REQUESTED", "REJECTED"].includes(currentStatus)) {
      await connection.rollback();
      return {
        forbidden: true,
        reason: "Trạng thái hợp đồng hiện tại không cho phép gửi nhân viên ký",
      };
    }

    const contract = await findScopedContract(user, contractPk, connection);
    if (!contract) {
      await connection.rollback();
      return { notFound: true };
    }

    const fileRow = await getContractFileRow(contractPk, connection);
    const validationErrors = await validateSubmissionData(contract, fileRow, contractPk);
    if (validationErrors.length) {
      await connection.rollback();
      return { validationErrors };
    }

    const cleanedNote = normalizeText(note).slice(0, 1000) || null;
    const sentAt = new Date().toISOString().slice(0, 19).replace("T", " ");

    await syncContractStatus(connection, {
      contractId: contractPk,
      contractCode: contract.contract_code,
      status: "PENDING_EMPLOYEE_SIGN",
      extraContract: {
        employee_sent_at: sentAt,
        employee_sent_by: actorId,
        rejection_reason: null,
        revision_request: null,
      },
    });

    await connection.query(
      `INSERT INTO contract_approval_logs
        (contract_id, contract_source, actor_id, action, note)
       VALUES (?, 'CONTRACT', ?, 'SEND_TO_EMPLOYEE', ?)`,
      [
        contractPk,
        actorId,
        cleanedNote || `Gửi hợp đồng v${Number(fileRow.version_no || 0)} cho nhân viên xem xét và ký`,
      ],
    );

    await connection.commit();

    await resolveRealtimeContractNotifications(contractPk, [
      "CONTRACT_EMPLOYEE_REVISION",
      "CONTRACT_DIRECTOR_REJECTED",
    ]);
    await emitRealtimeContractNotifications({
      employeeIds: [Number(contract.employee_id)],
      type: "CONTRACT_EMPLOYEE_SIGN_PENDING",
      title: `Hợp đồng ${contract.contract_code} chờ bạn ký`,
      message: `Phòng Nhân sự đã gửi hợp đồng "${contract.contract_code}" (${contract.contract_type || "Hợp đồng lao động"}). Vui lòng kiểm tra nội dung và ký xác nhận.${cleanedNote ? ` Ghi chú: ${cleanedNote}` : ""}`,
      priority: "HIGH",
      displayMode: "TOAST_STICKY",
      actionUrl: `#/ho-so-ca-nhan?signContract=${contractPk}`,
      actionLabel: "Xem & ký hợp đồng",
      requireAction: true,
      dedupeKey: `CONTRACT_EMP_SIGN:${contractPk}:v${Number(fileRow.version_no || 0)}:${Date.now()}`,
      payload: {
        contract_id: contractPk,
        contract_code: contract.contract_code,
        contract_type: contract.contract_type,
        employee_id: Number(contract.employee_id),
        version_id: Number(fileRow.id),
        version_no: Number(fileRow.version_no || 0),
        sent_at: sentAt,
        note: cleanedNote || "",
      },
    });

    setImmediate(async () => {
      try {
        const sourcePath = resolveContractFilePath(fileRow?.file_path);
        if (!sourcePath) return;
        const [empUsers] = await db.query(
          `SELECT id FROM users WHERE employee_id = ? AND is_active = 1 ORDER BY id ASC LIMIT 1`,
          [Number(contract.employee_id)],
        );
        const empUserId = Number(empUsers[0]?.id || 0);
        if (!empUserId) return;
        await buildSignPreviewPdfForSource({
          user: { user_id: empUserId, employee_id: Number(contract.employee_id) },
          contract,
          versionId: Number(fileRow.id),
          sourcePath,
          sourceFileName: fileRow.file_name,
        });
      } catch (prewarmErr) {
        console.warn(
          "Không thể tạo trước PDF xem trước hợp đồng:",
          prewarmErr?.message || prewarmErr,
        );
      }
    });

    return {
      success: true,
      contractId: contractPk,
      sentAt,
      approval: { state: "PENDING_EMPLOYEE_SIGN", reason: "", revisionRequest: "" },
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const signContractAsEmployee = async (user, contractId, payload = {}) => {
  await ensureContractWorkflowSchema();
  const confirmed =
    payload.confirm === true || String(payload.confirm || "").toLowerCase() === "true";
  if (!confirmed) return { confirmationRequired: true };
  const signature = parseSignatureData(payload.signatureData);
  if (signature.missing) return { signatureRequired: true };
  if (signature.invalid) return { invalidSignature: true };

  const employeeId = resolveSelfEmployeeId(user);
  if (!employeeId) return { missingEmployee: true };

  const contractPk = parsePositiveInt(contractId);
  if (!contractPk) return { notFound: true };

  const selfUser = {
    ...user,
    employee_id: employeeId,
    data_scope: "SELF",
  };
  const context = await getContractAccessContext(selfUser, contractPk);
  if (context.notFound || Number(context.contract.employee_id) !== employeeId) {
    return { notFound: true };
  }
  if (!context.actorActive) {
    return { forbidden: true, reason: "Người thực hiện không còn trong diện làm việc" };
  }
  if (context.approval?.state !== "PENDING_EMPLOYEE_SIGN") {
    return { invalidState: true, state: context.approval?.state || "DRAFT" };
  }

  const fileRow = context.latestFileRow;
  const resolvedSource = await resolveEmployeeSigningSource({
    user: selfUser,
    context,
    allowGeneratedFallback: !payload.previewPath,
  });
  const versionId = Number(resolvedSource?.versionId ?? fileRow?.id ?? 0);
  const versionNo = Number(
    resolvedSource?.versionNo ?? (fileRow ? Number(fileRow.version_no || 0) : 1),
  );
  const sourceFileName =
    resolvedSource?.sourceFileName ||
    fileRow?.file_name ||
    `${context.contract.contract_code || "hop-dong"}.pdf`;
  const sourcePath = resolvedSource?.sourcePath || null;
  const forcePdfBuffer = resolvedSource?.forcePdfBuffer || null;

  if (!payload.previewPath && !forcePdfBuffer && !sourcePath) {
    return { missingFile: true };
  }
  if (
    context.employeeSignature &&
    Number(context.employeeSignature.version_no || 0) === versionNo
  ) {
    return { alreadySigned: true };
  }

  const nowVn = getVietnamNowParts();
  const signedAt = nowVn.sqlDateTime;
  const signedDateText = `(${nowVn.displayDate})`;

  const stamped = await prepareAndStampSignedPdf({
    contractPk,
    contractCode: context.contract.contract_code,
    versionId,
    versionNo,
    actorUserId: user?.user_id,
    sourcePath,
    sourceFileName,
    forcePdfBuffer,
    signature,
    payload,
    filePrefix: "emp",
    signedDateText,
  });
  if (stamped.error) return stamped.error;

  const signerName =
    normalizeText(context.contract.full_name || user?.full_name || user?.username) ||
    "Nhân viên";
  const transactionRef = normalizeText(payload.transactionRef).slice(0, 100) || null;

  try {
    const txResult = await runInTransactionWithCleanup(
      async (connection) => {
        const [contractRows] = await connection.query(
          "SELECT approval_status FROM contracts WHERE id = ? FOR UPDATE",
          [contractPk],
        );
        if (contractRows[0]?.approval_status !== "PENDING_EMPLOYEE_SIGN") {
          return { invalidState: true, state: contractRows[0]?.approval_status || "DRAFT" };
        }

        const [signatureRows] = await connection.query(
          `SELECT id FROM contract_signatures
           WHERE contract_id = ? AND version_no = ? AND signer_party = 'EMPLOYEE'
           LIMIT 1 FOR UPDATE`,
          [contractPk, versionNo],
        );
        if (signatureRows.length) {
          return { alreadySigned: true };
        }

        const signatureColumns = await getContractSignatureColumnSet(connection);
        const signatureInsertColumns = [
          "contract_id",
          "contract_code",
          "employee_id",
          "submission_id",
          "file_id",
          "version_no",
          "signer_id",
          "signer_role",
          "signer_name",
          "signed_at",
          "result",
          "signature_method",
          "transaction_ref",
        ];
        const signatureInsertValues = [
          contractPk,
          context.contract.contract_code,
          employeeId,
          0,
          versionId,
          versionNo,
          employeeId,
          "EMPLOYEE",
          signerName,
          signedAt,
          "SUCCESS",
          "DRAWN_SIGNATURE",
          transactionRef,
        ];
        if (signatureColumns.has("signer_party")) {
          signatureInsertColumns.push("signer_party");
          signatureInsertValues.push("EMPLOYEE");
        }
        if (signatureColumns.has("signature_file_path")) {
          signatureInsertColumns.push(
            "signature_file_path",
            "signature_file_name",
            "signature_mime_type",
            "signature_file_size",
          );
          signatureInsertValues.push(
            stamped.signatureRelativePath,
            stamped.signatureFileName,
            signature.mimeType,
            Number(signature.buffer.length || 0),
          );
        }
        signatureInsertColumns.push(
          "official_file_path",
          "official_file_name",
          "mime_type",
          "file_size",
        );
        signatureInsertValues.push(
          stamped.officialRelativePath,
          stamped.officialFileName,
          "application/pdf",
          stamped.officialFileSize,
        );

        const [signatureResult] = await connection.query(
          `INSERT INTO contract_signatures
            (${signatureInsertColumns.join(", ")})
           VALUES (${signatureInsertColumns.map(() => "?").join(", ")})`,
          signatureInsertValues,
        );
        const signatureId = Number(signatureResult.insertId);

        await syncContractStatus(connection, {
          contractId: contractPk,
          contractCode: context.contract.contract_code,
          status: "EMPLOYEE_SIGNED",
          extraContract: {
            employee_signed_at: signedAt,
            signed_by_employee_id: employeeId,
            signed_by_employee_name: signerName,
            rejection_reason: null,
            revision_request: null,
          },
        });

        await connection.query(
          `INSERT INTO contract_approval_logs
            (contract_id, contract_source, actor_id, action, note)
           VALUES (?, 'CONTRACT', ?, 'EMPLOYEE_SIGN', ?)`,
          [
            contractPk,
            employeeId,
            `Nhân viên ${signerName} đã ký xác nhận phiên bản v${versionNo} (${stamped.officialFileName})`,
          ],
        );

        await connection
          .query(
            `UPDATE contract_renewals
                SET employee_review_status = 'AGREED',
                    draft_status = 'AGREED',
                    sign_status = 'SIGNED_EMPLOYEE',
                    current_stage = 'STEP_11_HR_REVIEW_SIGNED'
              WHERE new_contract_id = ? AND is_open = 1`,
            [contractPk],
          )
          .catch(() => {});

        return {
          success: true,
          signature_id: signatureId,
          signed_at: signedAt,
          signer_id: employeeId,
          signer_name: signerName,
          signer_role: "EMPLOYEE",
          signer_party: "EMPLOYEE",
          version_id: versionId,
          version_no: versionNo,
          official_file_name: stamped.officialFileName,
          approval: { state: "EMPLOYEE_SIGNED" },
        };
      },
      (result) => (result?.success ? [] : stamped.generatedFiles),
    );

    if (!txResult?.success) {
      await cleanupFiles(stamped.generatedFiles);
    } else {
      await resolveRealtimeContractNotifications(contractPk, ["CONTRACT_EMPLOYEE_SIGN_PENDING"]);
      await emitRealtimeContractNotifications({
        roles: ["HR_ADMIN"],
        type: "CONTRACT_EMPLOYEE_SIGNED",
        title: `Nhân viên đã ký hợp đồng ${context.contract.contract_code}`,
        message: `${signerName} (${context.contract.employee_code || ""}) đã ký xác nhận hợp đồng ${context.contract.contract_code}. Bạn có thể gửi Giám đốc phê duyệt.`,
        priority: "HIGH",
        displayMode: "TOAST_STICKY",
        actionUrl: `#/hop-dong?contractId=${contractPk}`,
        actionLabel: "Xem & trình Giám đốc",
        requireAction: true,
        dedupeKey: `CONTRACT_EMP_SIGNED:${contractPk}:v${versionNo}`,
        payload: {
          contract_id: contractPk,
          contract_code: context.contract.contract_code,
          employee_id: employeeId,
          employee_name: signerName,
          version_no: versionNo,
          signed_at: signedAt,
        },
      });
    }

    return txResult;
  } catch (error) {
    await cleanupFiles(stamped.generatedFiles);
    throw error;
  }
};

export const requestContractEmployeeRevision = async (user, contractId, payload = {}) => {
  await ensureContractWorkflowSchema();
  const employeeId = resolveSelfEmployeeId(user);
  if (!employeeId) return { missingEmployee: true };

  const contractPk = parsePositiveInt(contractId);
  if (!contractPk) return { notFound: true };

  const cleanedNote = normalizeText(
    payload.note ?? payload.revisionRequest ?? payload.revision_request ?? payload.reason,
  ).slice(0, 1000);
  if (!cleanedNote) {
    return {
      validationErrors: ["Vui lòng nhập nội dung cần HR chỉnh sửa hoặc bổ sung"],
    };
  }

  const selfUser = {
    ...user,
    employee_id: employeeId,
    data_scope: "SELF",
  };
  const context = await getContractAccessContext(selfUser, contractPk);
  if (context.notFound || Number(context.contract.employee_id) !== employeeId) {
    return { notFound: true };
  }
  if (!context.actorActive) {
    return { forbidden: true, reason: "Người thực hiện không còn trong diện làm việc" };
  }
  if (context.approval?.state !== "PENDING_EMPLOYEE_SIGN") {
    return { invalidState: true, state: context.approval?.state || "DRAFT" };
  }

  const actorName =
    normalizeText(context.contract.full_name || user?.full_name || user?.username) ||
    "Nhân viên";

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const [contractRows] = await connection.query(
      "SELECT approval_status FROM contracts WHERE id = ? FOR UPDATE",
      [contractPk],
    );
    if (contractRows[0]?.approval_status !== "PENDING_EMPLOYEE_SIGN") {
      await connection.rollback();
      return { invalidState: true, state: contractRows[0]?.approval_status || "DRAFT" };
    }

    await syncContractStatus(connection, {
      contractId: contractPk,
      contractCode: context.contract.contract_code,
      status: "EMPLOYEE_REVISION_REQUESTED",
      extraContract: {
        rejected_by: employeeId,
        rejected_at: new Date(),
        rejection_reason: cleanedNote,
        revision_request: cleanedNote,
      },
    });

    await connection.query(
      `INSERT INTO contract_approval_logs
        (contract_id, contract_source, actor_id, action, note)
       VALUES (?, 'CONTRACT', ?, 'EMPLOYEE_REVISION_REQUEST', ?)`,
      [contractPk, employeeId, cleanedNote],
    );

    await connection.commit();

    await resolveRealtimeContractNotifications(contractPk, ["CONTRACT_EMPLOYEE_SIGN_PENDING"]);
    await emitRealtimeContractNotifications({
      roles: ["HR_ADMIN"],
      type: "CONTRACT_EMPLOYEE_REVISION",
      title: `Nhân viên yêu cầu bổ sung hợp đồng ${context.contract.contract_code}`,
      message: `${actorName} đã gửi yêu cầu chỉnh sửa/bổ sung hợp đồng ${context.contract.contract_code}: ${cleanedNote}`,
      priority: "HIGH",
      displayMode: "TOAST_STICKY",
      actionUrl: `#/hop-dong?contractId=${contractPk}`,
      actionLabel: "Cập nhật hợp đồng",
      requireAction: true,
      dedupeKey: `CONTRACT_EMP_REVISION:${contractPk}:${Date.now()}`,
      payload: {
        contract_id: contractPk,
        contract_code: context.contract.contract_code,
        employee_id: employeeId,
        employee_name: actorName,
        revision_request: cleanedNote,
      },
    });

    return {
      success: true,
      contractId: contractPk,
      note: cleanedNote,
      approval: {
        state: "EMPLOYEE_REVISION_REQUESTED",
        reason: cleanedNote,
        revisionRequest: cleanedNote,
      },
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const signContract = async (user, contractId, payload = {}) => {
  await ensureContractWorkflowSchema();
  const confirmed =
    payload.confirm === true || String(payload.confirm || "").toLowerCase() === "true";
  if (!confirmed) return { confirmationRequired: true };
  const signature = parseSignatureData(payload.signatureData);
  if (signature.missing) return { signatureRequired: true };
  if (signature.invalid) return { invalidSignature: true };

  const contractPk = Number(contractId);
  const context = await getContractAccessContext(user, contractPk);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canSign) {
    return {
      forbidden: true,
      reason: context.actorActive
        ? "Chỉ Giám đốc được ký hợp đồng"
        : "Người thực hiện không còn trong diện làm việc",
    };
  }
  if (
    context.actorEmployeeId &&
    Number(context.actorEmployeeId) === Number(context.contract.employee_id)
  ) {
    return { forbidden: true, reason: "Không thể ký hợp đồng của chính mình" };
  }
  if (!["PENDING_APPROVAL", "APPROVED"].includes(context.approval?.state)) {
    return { invalidState: true, state: context.approval?.state || "DRAFT" };
  }
  if (context.companySignature) return { alreadySigned: true };

  const signerId = context.actorEmployeeId;
  if (!signerId) return { missingSigner: true };

  const resolvedSource = await resolveDirectorSigningSource({
    user,
    context,
    allowGeneratedFallback: !payload.previewPath,
  });
  const activeSubmission =
    resolvedSource?.activeSubmission ||
    context.directorSubmission ||
    context.approvedSubmission;
  const versionId = Number(
    resolvedSource?.versionId ||
      activeSubmission?.version_id ||
      context.latestFileRow?.id ||
      0,
  );
  const versionNo = Number(
    resolvedSource?.versionNo ||
      activeSubmission?.version_no ||
      context.latestFileRow?.version_no ||
      1,
  );
  const sourceFileName =
    resolvedSource?.sourceFileName ||
    activeSubmission?.file_name ||
    context.latestFileRow?.file_name ||
    `${context.contract.contract_code || "hop-dong"}.pdf`;
  const sourcePath = resolvedSource?.sourcePath || null;
  const forcePdfBuffer = resolvedSource?.forcePdfBuffer || null;

  if (!payload.previewPath && !forcePdfBuffer && !sourcePath) {
    return { missingFile: true };
  }

  const nowVn = getVietnamNowParts();
  const signedAt = nowVn.sqlDateTime;
  const signedDateText = `(${nowVn.displayDate})`;

  const stamped = await prepareAndStampSignedPdf({
    contractPk,
    contractCode: context.contract.contract_code,
    versionId,
    versionNo,
    actorUserId: user?.user_id,
    sourcePath,
    sourceFileName,
    forcePdfBuffer,
    signature,
    payload,
    signedDateText,
  });
  if (stamped.error) return stamped.error;

  const signerName =
    normalizeText(user?.full_name || user?.username) ||
    normalizeText(context.contract.employee_name) ||
    "Người được phân quyền";
  const signerRole = normalizeText(user?.role_id || "").toUpperCase() || "UNKNOWN";
  const transactionRef = normalizeText(payload.transactionRef).slice(0, 100) || null;
  try {
    const txResult = await runInTransactionWithCleanup(
      async (connection) => {
        const [contractRows] = await connection.query(
          "SELECT approval_status FROM contracts WHERE id = ? FOR UPDATE",
          [contractPk],
        );
        const currentApprovalStatus = contractRows[0]?.approval_status;
        if (!["PENDING_APPROVAL", "APPROVED"].includes(currentApprovalStatus)) {
          return { invalidState: true, state: currentApprovalStatus || "DRAFT" };
        }

        const [signatureRows] = await connection.query(
          `SELECT id FROM contract_signatures
           WHERE (submission_id = ? OR (contract_id = ? AND version_no = ?))
             AND COALESCE(signer_party, 'COMPANY') = 'COMPANY'
           LIMIT 1 FOR UPDATE`,
          [
            Number(activeSubmission?.id || 0),
            contractPk,
            versionNo,
          ],
        );
        if (signatureRows.length) {
          return { alreadySigned: true };
        }

        // Hợp nhất bước duyệt + ký: nếu hợp đồng đang ở PENDING_APPROVAL thì tự động đánh dấu duyệt submission
        if (activeSubmission?.id && currentApprovalStatus === "PENDING_APPROVAL") {
          await connection.query(
            `UPDATE contract_submission_history
             SET status = 'APPROVED',
                 approver_id = COALESCE(approver_id, ?),
                 approved_at = COALESCE(approved_at, ?)
             WHERE id = ?`,
            [signerId, signedAt, Number(activeSubmission.id)],
          );
        }

        const signatureColumns = await getContractSignatureColumnSet(connection);
        const signatureInsertColumns = [
          "contract_id",
          "contract_code",
          "employee_id",
          "submission_id",
          "file_id",
          "version_no",
          "signer_id",
          "signer_role",
          "signer_name",
          "signed_at",
          "result",
          "signature_method",
          "transaction_ref",
        ];
        const signatureInsertValues = [
          contractPk,
          context.contract.contract_code,
          Number(context.contract.employee_id),
          Number(activeSubmission?.id || 0) || null,
          versionId,
          versionNo,
          signerId,
          signerRole,
          signerName,
          signedAt,
          "SUCCESS",
          "DRAWN_SIGNATURE",
          transactionRef,
        ];
        if (signatureColumns.has("signer_party")) {
          signatureInsertColumns.push("signer_party");
          signatureInsertValues.push("COMPANY");
        }
        if (signatureColumns.has("signature_file_path")) {
          signatureInsertColumns.push(
            "signature_file_path",
            "signature_file_name",
            "signature_mime_type",
            "signature_file_size",
          );
          signatureInsertValues.push(
            stamped.signatureRelativePath,
            stamped.signatureFileName,
            signature.mimeType,
            Number(signature.buffer.length || 0),
          );
        }
        signatureInsertColumns.push(
          "official_file_path",
          "official_file_name",
          "mime_type",
          "file_size",
        );
        signatureInsertValues.push(
          stamped.officialRelativePath,
          stamped.officialFileName,
          "application/pdf",
          stamped.officialFileSize,
        );

        const [signatureResult] = await connection.query(
          `INSERT INTO contract_signatures
            (${signatureInsertColumns.join(", ")})
           VALUES (${signatureInsertColumns.map(() => "?").join(", ")})`,
          signatureInsertValues,
        );
        const signatureId = Number(signatureResult.insertId);

        await syncContractStatus(connection, {
          contractId: contractPk,
          contractCode: context.contract.contract_code,
          status: "SIGNED",
          extraContract: {
            approver_id: context.contract.approver_id || signerId,
            approved_at: context.contract.approved_at || signedAt,
            signed_at: signedAt,
            signed_by_company_user_id: signerId,
            signed_by_company_name: signerName,
          },
          extraLegacy: {
            signer_id: signerId,
            signed_at: signedAt,
            official_file_path: stamped.officialRelativePath,
            is_visible_to_employee: 1,
          },
        });
        if (context.contract.employee_id && Number(context.contract.signed_salary) > 0) {
          await connection.query(
            `UPDATE employees
             SET base_salary = ?,
                 insurance_salary = COALESCE(NULLIF(?, 0), insurance_salary)
             WHERE id = ?`,
            [
              context.contract.signed_salary,
              context.contract.insurance_salary || 0,
              context.contract.employee_id,
            ],
          );
        }
        await connection.query(
          `INSERT INTO contract_approval_logs
            (contract_id, contract_source, actor_id, action, note)
           VALUES (?, 'CONTRACT', ?, 'SIGN_OFFICIAL', ?)`,
          [
            contractPk,
            signerId,
            `Giám đốc ký chính thức phiên bản v${versionNo} (${stamped.officialFileName}); chữ ký: ${stamped.signatureFileName}`,
          ],
        );

        // Tự động tạo phiếu cấp phát thiết bị khi hợp đồng chuyển sang trạng thái Đã ký
        await createAssetRequestForSignedContract(connection, contractPk);

        // Nếu là hợp đồng tái ký: tự động đóng hồ sơ tái ký (COMPLETED) và đánh dấu hợp đồng cũ đã được thay thế
        const [renewalRows] = await connection
          .query(
            `SELECT id, old_contract_id
               FROM contract_renewals
              WHERE new_contract_id = ? AND is_open = 1
              LIMIT 1`,
            [contractPk],
          )
          .catch(() => [[]]);
        if (renewalRows.length) {
          const renewalRow = renewalRows[0];
          await connection
            .query(
              `UPDATE contract_renewal_assignments
                  SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
                WHERE renewal_case_id = ? AND is_current = 1`,
              [renewalRow.id],
            )
            .catch(() => {});
          await connection
            .query(
              `UPDATE contract_renewals
                  SET approval_status = 'APPROVED',
                      approved_by_user_id = COALESCE(approved_by_user_id, ?),
                      approved_at = COALESCE(approved_at, NOW()),
                      sign_status = 'COMPLETED',
                      signed_at = ?,
                      draft_status = 'LOCKED',
                      completion_status = 'COMPLETED',
                      status = 'COMPLETED',
                      current_stage = 'COMPLETED',
                      result_code = 'RENEWED',
                      is_open = 0,
                      current_assignee_user_id = NULL,
                      assignment_status = 'COMPLETED',
                      completed_at = NOW()
                WHERE id = ?`,
              [Number(user?.user_id || signerId) || null, signedAt, renewalRow.id],
            )
            .catch(() => {});
          if (renewalRow.old_contract_id) {
            await connection
              .query(
                `UPDATE contracts
                    SET superseded_at = COALESCE(superseded_at, NOW())
                  WHERE id = ?`,
                [renewalRow.old_contract_id],
              )
              .catch(() => {});
          }
        }

        await createContractSigningNotifications(connection, {
          contractId: contractPk,
          contractCode: context.contract.contract_code,
          contractType: context.contract.contract_type,
          employeeId: Number(context.contract.employee_id),
          employeeName: context.contract.full_name,
          signerId,
          signerName,
          signerRole,
          signedAt,
          submissionId: Number(activeSubmission?.id || 0) || null,
          versionId,
          versionNo,
          signatureId,
          signatureMethod: "DRAWN_SIGNATURE",
          officialFileName: stamped.officialFileName,
          submitterId: Number(user?.employee_id || user?.user_id) || null,
        });

        return {
          success: true,
          signature_id: signatureId,
          signed_at: signedAt,
          signer_id: signerId,
          signer_name: signerName,
          signer_role: signerRole,
          signature_method: "DRAWN_SIGNATURE",
          submission_id: Number(activeSubmission?.id || 0) || null,
          version_id: versionId,
          version_no: versionNo,
          official_file_name: stamped.officialFileName,
          approval: { state: "SIGNED" },
          permissions: {
            ...context.permissions,
            canEdit: false,
            canSubmit: false,
            canApprove: false,
            canSendToEmployee: false,
            sendToEmployeeBlockReason: null,
            submitBlockReason: null,
            canSign: false,
            canRequestSigningRevision: false,
            canDownloadOfficial: true,
          },
        };
      },
      (result) => (result?.success ? [] : stamped.generatedFiles),
    );

    if (!txResult?.success) {
      await cleanupFiles(stamped.generatedFiles);
    } else {
      await resolveRealtimeContractNotifications(contractPk, ["CONTRACT_DIRECTOR_APPROVAL_PENDING"]);
      await emitRealtimeContractNotifications({
        employeeIds: [Number(context.contract.employee_id)],
        type: "CONTRACT_SIGNED_OFFICIAL",
        title: `Hợp đồng ${context.contract.contract_code} đã có hiệu lực`,
        message: `Giám đốc đã ký chính thức hợp đồng ${context.contract.contract_code}. Bạn có thể xem và tải bản hợp đồng đầy đủ chữ ký trong Hồ sơ cá nhân.`,
        priority: "MEDIUM",
        displayMode: "TOAST",
        actionUrl: "#/ho-so-ca-nhan",
        actionLabel: "Xem hợp đồng",
        requireAction: false,
        dedupeKey: `CONTRACT_SIGNED:${contractPk}:v${versionNo}`,
        payload: {
          contract_id: contractPk,
          contract_code: context.contract.contract_code,
          signed_at: signedAt,
        },
      });
    }

    return txResult;
  } catch (error) {
    await cleanupFiles(stamped.generatedFiles);
    throw error;
  }
};

export const requestContractSigningRevision = async (
  user,
  contractId,
  payload = {},
) => {
  const contractPk = Number(contractId);
  const context = await getContractAccessContext(user, contractPk);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canRequestSigningRevision) {
    return {
      forbidden: true,
      reason: context.actorActive
        ? "Chỉ Giám đốc được yêu cầu chỉnh sửa hợp đồng"
        : "Người thực hiện không còn trong diện làm việc",
    };
  }
  if (!["PENDING_APPROVAL", "APPROVED"].includes(context.approval?.state)) {
    return { invalidState: true, state: context.approval?.state || "DRAFT" };
  }
  if (context.companySignature) return { alreadySigned: true };
  const activeSubmission = context.directorSubmission || context.approvedSubmission;

  const rejectionReason = normalizeText(payload.rejectionReason ?? payload.rejection_reason).slice(0, 1000);
  const revisionRequest = normalizeText(payload.revisionRequest ?? payload.revision_request).slice(0, 1000);
  if (!rejectionReason || !revisionRequest) {
    return {
      validationErrors: [
        "Vui lòng nhập lý do yêu cầu chỉnh sửa",
        "Vui lòng nhập nội dung cần chỉnh sửa",
      ],
    };
  }

  const signerId = context.actorEmployeeId;
  if (!signerId) return { missingSigner: true };

  const signerName =
    normalizeText(user?.full_name || user?.username) || "Người được phân quyền";
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();
    const [contractRows] = await connection.query(
      "SELECT approval_status FROM contracts WHERE id = ? FOR UPDATE",
      [contractPk],
    );
    if (!["PENDING_APPROVAL", "APPROVED"].includes(contractRows[0]?.approval_status)) {
      await connection.rollback();
      return { invalidState: true, state: contractRows[0]?.approval_status || "DRAFT" };
    }
    const [signatureRows] = await connection.query(
      `SELECT id FROM contract_signatures
       WHERE contract_id = ?
         AND COALESCE(signer_party, 'COMPANY') = 'COMPANY'
       LIMIT 1 FOR UPDATE`,
      [contractPk],
    );
    if (signatureRows.length) {
      await connection.rollback();
      return { alreadySigned: true };
    }

    if (activeSubmission?.id) {
      await connection.query(
        `UPDATE contract_submission_history
         SET status = 'REJECTED', rejected_by = ?, rejected_at = NOW(),
             approved_at = NULL, rejection_reason = ?, revision_request = ?
         WHERE id = ?`,
        [
          signerId,
          rejectionReason,
          revisionRequest,
          Number(activeSubmission.id),
        ],
      );
    }
    await syncContractStatus(connection, {
      contractId: contractPk,
      contractCode: context.contract.contract_code,
      status: "REJECTED",
      extraContract: {
        rejected_by: signerId,
        rejected_at: new Date(),
        rejection_reason: rejectionReason,
        revision_request: revisionRequest,
      },
      extraLegacy: {
        rejection_reason: rejectionReason,
        revision_request: revisionRequest,
      },
    });
    await connection.query(
      `INSERT INTO contract_approval_logs
        (contract_id, contract_source, actor_id, action, note)
       VALUES (?, 'CONTRACT', ?, 'SIGN_REVISION_REQUEST', ?)`,
      [
        contractPk,
        signerId,
        `Lý do: ${rejectionReason}. Yêu cầu chỉnh sửa: ${revisionRequest}`.slice(0, 1000),
      ],
    );

    await createContractSigningRevisionNotifications(connection, {
      contractId: contractPk,
      contractCode: context.contract.contract_code,
      contractType: context.contract.contract_type,
      employeeId: Number(context.contract.employee_id),
      employeeName: context.contract.full_name,
      signerId,
      signerName,
      rejectionReason,
      revisionRequest,
      submissionId: Number(activeSubmission?.id || 0) || null,
      versionNo: Number(activeSubmission?.version_no || context.latestFileRow?.version_no || 0),
    });

    await connection.commit();

    return {
      success: true,
      approval: {
        state: "REJECTED",
        reason: rejectionReason,
        revisionRequest,
      },
      permissions: {
        ...context.permissions,
        canSign: false,
        canRequestSigningRevision: false,
        canEdit: context.access.isHr,
      },
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const updateContractDraft = async (user, contractId, payload = {}) => {
  await ensureContractWorkflowSchema();
  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canEdit) {
    return {
      forbidden: true,
      reason: "Trạng thái hợp đồng hiện tại không cho phép chỉnh sửa",
    };
  }

  const current = context.contract;
  const contractType = normalizeText(payload.contract_type || current.contract_type).toUpperCase();
  if (!DRAFT_CONTRACT_TYPES.includes(contractType)) {
    return { validationError: "Loại hợp đồng không hợp lệ" };
  }

  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const currentStart =
    current.start_date instanceof Date
      ? current.start_date.toISOString().slice(0, 10)
      : normalizeText(current.start_date).slice(0, 10);
  const currentEnd =
    current.end_date instanceof Date
      ? current.end_date.toISOString().slice(0, 10)
      : normalizeText(current.end_date).slice(0, 10) || null;

  const startDate = normalizeText(payload.start_date || currentStart);
  if (!datePattern.test(startDate)) {
    return { validationError: "Ngày bắt đầu không hợp lệ" };
  }

  const noEndDate = ["INDEFINITE", "FREELANCE"].includes(contractType);
  let endDate = noEndDate
    ? null
    : payload.end_date !== undefined
      ? normalizeText(payload.end_date) || null
      : currentEnd;
  if (endDate && !datePattern.test(endDate)) {
    return { validationError: "Ngày kết thúc không hợp lệ" };
  }
  if (!noEndDate && !endDate) {
    return { validationError: "Hợp đồng xác định thời hạn bắt buộc phải có ngày kết thúc" };
  }
  if (endDate && endDate < startDate) {
    return { validationError: "Ngày kết thúc phải sau ngày bắt đầu" };
  }

  const signedSalary =
    payload.signed_salary !== undefined
      ? Number(payload.signed_salary)
      : payload.base_salary !== undefined
        ? Number(payload.base_salary)
        : Number(current.signed_salary ?? 0);
  if (!Number.isFinite(signedSalary) || signedSalary < 0) {
    return { validationError: "Lương ghi trên hợp đồng không hợp lệ" };
  }

  const insuranceSalary =
    payload.insurance_salary !== undefined
      ? Number(payload.insurance_salary)
      : payload.allowance !== undefined
        ? Number(payload.allowance)
        : Number(current.insurance_salary ?? 0);
  if (!Number.isFinite(insuranceSalary) || insuranceSalary < 0) {
    return { validationError: "Lương đóng bảo hiểm không hợp lệ" };
  }

  const note =
    payload.note !== undefined
      ? normalizeText(payload.note).slice(0, 500) || null
      : current.note || null;

  const contractPk = Number(contractId);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query(
      `UPDATE contracts
       SET contract_type = ?,
           start_date = ?,
           end_date = ?,
           signed_salary = ?,
           insurance_salary = ?,
           note = ?
       WHERE id = ?`,
      [contractType, startDate, endDate, signedSalary, insuranceSalary, note, contractPk],
    );

    try {
      await connection.query(
        `UPDATE employment_contracts
         SET contract_type = ?,
             start_date = ?,
             end_date = ?,
             base_salary = ?
         WHERE contract_code = ?`,
        [contractType, startDate, endDate, signedSalary, current.contract_code],
      );
    } catch {
      // Legacy employment_contracts table may not have this row or columns
    }

    await connection.commit();
    return { success: true, detail: await getContractDetail(user, contractPk) };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const saveContractFile = async (user, contractId, uploadedFile, options = {}) => {
  const fromEditor = Boolean(options?.fromEditor);
  const extension = normalizeExtension(uploadedFile?.originalname);
  if (!CONTRACT_FILE_EXTENSIONS.includes(extension)) {
    return { invalidFile: true };
  }

  const uploadedBuffer = await fs.promises
    .readFile(uploadedFile?.path)
    .catch(() => null);
  if (!isAllowedUploadBuffer(uploadedBuffer, extension)) {
    await fs.promises.unlink(uploadedFile?.path).catch(() => { });
    return { invalidFile: true };
  }

  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) {
    await fs.promises.unlink(uploadedFile.path).catch(() => { });
    return { notFound: true };
  }
  if (!context.permissions.canEdit) {
    await fs.promises.unlink(uploadedFile.path).catch(() => { });
    return { forbidden: true };
  }

  const contract = context.contract;
  const relativePath = toStoredRelativePath(uploadedFile.path);
  const actorId = context.actorEmployeeId;
  if (!actorId) {
    await fs.promises.unlink(uploadedFile.path).catch(() => { });
    return {
      missingActor: true,
      reason: "Tài khoản chưa liên kết hồ sơ nhân sự để lưu file hợp đồng",
    };
  }
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();
    await connection.query("SELECT id FROM contracts WHERE id = ? FOR UPDATE", [
      contractId,
    ]);

    const [existingRows] = await connection.query(
      `SELECT id, version_no FROM contract_files
       WHERE contract_id = ? ORDER BY version_no DESC, id DESC LIMIT 1`,
      [contractId],
    );
    const existing = existingRows[0] || null;
    const nextVersion = Number(existing?.version_no || 0) + 1;
    await connection.query(
      `UPDATE contract_files
       SET is_current = 0
       WHERE contract_id = ? AND is_current = 1`,
      [contractId],
    );
    const [insertResult] = await connection.query(
      `INSERT INTO contract_files
        (contract_id, version_no, file_name, stored_name, file_path, file_ext,
         mime_type, file_size, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        contractId,
        nextVersion,
        uploadedFile.originalname,
        path.basename(uploadedFile.path),
        relativePath,
        extension,
        uploadedFile.mimetype || `application/${extension}`,
        uploadedFile.size,
        actorId,
      ],
    );
    const fileId = Number(insertResult.insertId);

    await connection.query(
      `INSERT INTO contract_approval_logs
        (contract_id, contract_source, actor_id, action, note)
       VALUES (?, 'CONTRACT', ?, ?, ?)`,
      [
        contractId,
        actorId,
        fromEditor ? "EDIT_SAVE_DOCX" : existing ? "FILE_REPLACE" : "FILE_UPLOAD",
        fromEditor
          ? `Lưu chỉnh sửa nội dung DOCX v${nextVersion}: ${uploadedFile.originalname}`
          : existing
            ? `Cập nhật file hợp đồng v${nextVersion}: ${uploadedFile.originalname}`
            : `Upload file hợp đồng v${nextVersion}: ${uploadedFile.originalname}`,
      ],
    );

    if (["REJECTED", "EMPLOYEE_REVISION_REQUESTED"].includes(context.approval?.state)) {
      await syncContractStatus(connection, {
        contractId,
        contractCode: contract.contract_code,
        status: "DRAFT",
      });
    }

    await connection.commit();

    return {
      file: mapContractFile(await getContractFileRow(contractId)),
      file_id: fileId,
      version_no: nextVersion,
      versions: await getContractFileVersions(contractId),
    };
  } catch (error) {
    await connection.rollback();
    await fs.promises.unlink(uploadedFile.path).catch(() => { });
    throw error;
  } finally {
    connection.release();
  }
};

export const submitContractApproval = async (user, contractId, note = "") => {
  await ensureContractWorkflowSchema();
  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };
  if (context.approval?.state === "PENDING_APPROVAL") {
    return { alreadyPending: true };
  }
  if (!context.permissions.canSubmit) {
    return {
      forbidden: true,
      reason:
        context.permissions.submitBlockReason ||
        "Nhân viên chưa ký xác nhận hợp đồng, chưa thể trình Giám đốc",
    };
  }

  const contractPk = Number(contractId);
  const actorId = context.actorEmployeeId;
  if (!actorId) return { missingCreator: true };

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const [contractStatusRows] = await connection.query(
      `SELECT id, contract_code, employee_id, approval_status
       FROM contracts WHERE id = ? FOR UPDATE`,
      [contractPk],
    );
    const lockedContract = contractStatusRows[0] || null;
    if (!lockedContract) {
      await connection.rollback();
      return { notFound: true };
    }

    const currentApprovalStatus = String(lockedContract.approval_status || "DRAFT").toUpperCase();
    if (currentApprovalStatus === "PENDING_APPROVAL") {
      await connection.rollback();
      return { alreadyPending: true };
    }
    if (["APPROVED", "SIGNED"].includes(currentApprovalStatus)) {
      await connection.rollback();
      return {
        invalidState: true,
        reason: "Hợp đồng đã được trình lên Giám đốc hoặc đã ký chính thức",
      };
    }

    const [rejectedRows] = await connection.query(
      `SELECT s.id, s.version_id, s.rejection_reason, s.revision_request
       FROM contract_submission_history s
       WHERE s.contract_id = ? AND s.status = 'REJECTED'
       ORDER BY s.id DESC LIMIT 1 FOR UPDATE`,
      [contractPk],
    );
    const rejectedSubmission = rejectedRows[0] || null;
    const [currentFileRows] = await connection.query(
      `SELECT id, version_no FROM contract_files
       WHERE contract_id = ? ORDER BY version_no DESC, id DESC LIMIT 1 FOR UPDATE`,
      [contractPk],
    );
    const currentFile = currentFileRows[0] || null;
    const [empSigRows] = await connection.query(
      `SELECT id, file_id, version_no
       FROM contract_signatures
       WHERE contract_id = ?
         AND (signer_party = 'EMPLOYEE' OR UPPER(COALESCE(signer_role, '')) = 'EMPLOYEE')
         AND result IN ('SUCCESS', 'SIGNED')
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [contractPk],
    );
    const empSig = empSigRows[0] || null;
    const hasEmpSigned = currentApprovalStatus === "EMPLOYEE_SIGNED" || Boolean(empSig);
    if (!hasEmpSigned) {
      await connection.rollback();
      return {
        invalidState: true,
        reason: "Nhân viên chưa ký xác nhận hợp đồng, chưa thể trình Giám đốc",
      };
    }
    const effectiveFileId = Number(currentFile?.id || empSig?.file_id || 0);
    const effectiveVersionNo = Number(currentFile?.version_no || empSig?.version_no || 1);

    await connection.query(
      `UPDATE contract_submission_history
       SET status = 'SUPERSEDED'
       WHERE contract_id = ? AND status = 'PENDING_APPROVAL'`,
      [contractPk],
    );

    const [roundRows] = await connection.query(
      `SELECT COALESCE(MAX(approval_round), 0) AS approval_round
       FROM contract_submission_history WHERE contract_id = ? FOR UPDATE`,
      [contractPk],
    );
    const approvalRound = Number(roundRows[0]?.approval_round || 0) + 1;

    const contract = await findScopedContract(user, contractPk, connection);
    if (!contract) {
      await connection.rollback();
      return { notFound: true };
    }

    const fileRow = await getContractFileRow(contractPk, connection);
    const validationErrors = await validateSubmissionData(contract, fileRow, contractPk);
    if (validationErrors.length) {
      await connection.rollback();
      return { validationErrors };
    }

    let resolvedFileId = Number(fileRow?.id || effectiveFileId || 0) || null;
    if (!resolvedFileId && contract.renewal_case_id) {
      const [renewalFileRows] = await connection
        .query(
          `SELECT id FROM contract_files
           WHERE renewal_case_id = ?
           ORDER BY version_no DESC, id DESC LIMIT 1`,
          [Number(contract.renewal_case_id)],
        )
        .catch(() => [[]]);
      resolvedFileId = Number(renewalFileRows[0]?.id || 0) || null;
    }

    const cleanedNote = normalizeText(note).slice(0, 1000) || null;
    let submissionId = null;
    try {
      const [submissionResult] = await connection.query(
        `INSERT INTO contract_submission_history
          (contract_id, employee_id, submitted_by, submitted_at, status, version_id,
           approval_round, note, previous_rejection_reason)
         VALUES (?, ?, ?, NOW(), 'PENDING_APPROVAL', ?, ?, ?, ?)`,
        [
          contractPk,
          Number(contract.employee_id),
          actorId,
          resolvedFileId || 0,
          approvalRound,
          cleanedNote,
          rejectedSubmission?.rejection_reason || null,
        ],
      );
      submissionId = Number(submissionResult.insertId);
    } catch (subErr) {
      // Nếu cột version_id có ràng buộc khóa ngoại và không có file đính kèm trong contract_files, thử lưu với version_id = NULL
      if (!resolvedFileId) {
        const [submissionResult] = await connection
          .query(
            `INSERT INTO contract_submission_history
              (contract_id, employee_id, submitted_by, submitted_at, status, version_id,
               approval_round, note, previous_rejection_reason)
             VALUES (?, ?, ?, NOW(), 'PENDING_APPROVAL', NULL, ?, ?, ?)`,
            [
              contractPk,
              Number(contract.employee_id),
              actorId,
              approvalRound,
              cleanedNote,
              rejectedSubmission?.rejection_reason || null,
            ],
          )
          .catch((fallbackErr) => {
            console.warn("[submitContractApproval] submission history insert skipped:", fallbackErr?.message || fallbackErr);
            return [{ insertId: 0 }];
          });
        submissionId = Number(submissionResult?.insertId || 0) || null;
      } else {
        throw subErr;
      }
    }

    await syncContractStatus(connection, {
      contractId: contractPk,
      contractCode: contract.contract_code,
      status: "PENDING_APPROVAL",
    });
    await connection.query(
      `INSERT INTO contract_approval_logs
        (contract_id, contract_source, actor_id, action, note)
       VALUES (?, 'CONTRACT', ?, 'SUBMIT_APPROVAL', ?)`,
      [contractPk, actorId, cleanedNote],
    );

    await connection
      .query(
        `UPDATE contract_renewals
            SET current_stage = 'STEP_12_DIRECTOR_SIGN',
                approval_status = 'PENDING_APPROVAL',
                sign_status = 'WAITING'
          WHERE new_contract_id = ? AND is_open = 1`,
        [contractPk],
      )
      .catch(() => {});

    const [submissionRows] = submissionId
      ? await connection.query(
          `SELECT DATE_FORMAT(submitted_at, '%Y-%m-%d %H:%i:%s') AS submitted_at
           FROM contract_submission_history WHERE id = ?`,
          [submissionId],
        )
      : [[]];
    const submittedAt =
      submissionRows[0]?.submitted_at || getVietnamNowParts().sqlDateTime;

    const [submitterRows] = await connection.query(
      `SELECT COALESCE(
         NULLIF(TRIM(e.full_name), ''),
         (SELECT NULLIF(TRIM(u.username), '') FROM users u WHERE u.employee_id = ? ORDER BY u.id ASC LIMIT 1),
         CONCAT('ID ', ?)
       ) AS full_name
       FROM (SELECT ? AS actor_id) a
       LEFT JOIN employees e ON e.id = a.actor_id
       LIMIT 1`,
      [actorId, actorId, actorId],
    );
    const submittedByName =
      submitterRows[0]?.full_name || user.full_name || user.username || "";

    await createContractSubmissionNotifications(connection, {
      submissionId,
      contractId: contractPk,
      contractCode: contract.contract_code,
      contractType: contract.contract_type,
      employeeId: Number(contract.employee_id),
      employeeName: contract.full_name,
      baseSalary: contract.signed_salary,
      submittedBy: actorId,
      submittedByName,
      submittedAt,
      approvalRound,
      versionId: resolvedFileId,
      previousRejectionReason: rejectedSubmission?.rejection_reason || "",
      note: cleanedNote || "",
    });

    await connection.commit();

    await resolveRealtimeContractNotifications(contractPk, ["CONTRACT_EMPLOYEE_SIGNED"]);
    await emitRealtimeContractNotifications({
      roles: ["DIRECTOR"],
      type: "CONTRACT_DIRECTOR_APPROVAL_PENDING",
      title: `Hợp đồng ${contract.contract_code} chờ Giám đốc ký`,
      message: `${contract.full_name} đã ký xác nhận hợp đồng ${contract.contract_code}. Phòng Nhân sự (${submittedByName}) đã trình lên để Giám đốc phê duyệt và ký chính thức.`,
      priority: "HIGH",
      displayMode: "TOAST_STICKY",
      actionUrl: "#/trinh-ky-giam-doc",
      actionLabel: "Mở trang trình ký",
      requireAction: true,
      dedupeKey: `CONTRACT_DIRECTOR_APPROVAL:${submissionId || contractPk}`,
      payload: {
        contract_id: contractPk,
        contract_code: contract.contract_code,
        submission_id: submissionId,
        employee_id: Number(contract.employee_id),
        employee_name: contract.full_name,
      },
    });

    return {
      success: true,
      submissionId,
      approvalRound,
      submittedAt,
      approval: { state: "PENDING_APPROVAL", reason: "", revisionRequest: "" },
      permissions: {
        ...context.permissions,
        canEdit: false,
        canSubmit: false,
        submitBlockReason: "Hợp đồng đang chờ Giám đốc duyệt",
      },
    };
  } catch (error) {
    await connection.rollback();
    if (error?.code === "ER_DUP_ENTRY") {
      return { alreadyPending: true };
    }
    throw error;
  } finally {
    connection.release();
  }
};

export const reviewContractApproval = async (
  user,
  contractId,
  decision,
  payload = {},
) => {
  const normalizedDecision = normalizeText(decision).toUpperCase();

  if (!["APPROVE", "REJECT"].includes(normalizedDecision)) {
    return { invalidDecision: true };
  }

  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canApprove) {
    return {
      forbidden: true,
      reason: context.actorActive
        ? "Chỉ Giám đốc được phê duyệt hợp đồng"
        : "Người thực hiện không còn trong diện làm việc",
    };
  }
  if (
    context.actorEmployeeId &&
    Number(context.actorEmployeeId) === Number(context.contract.employee_id)
  ) {
    return { forbidden: true, reason: "Không thể phê duyệt hợp đồng của chính mình" };
  }
  if (context.approval?.state !== "PENDING_APPROVAL") {
    return {
      invalidState: true,
      state: context.approval?.state || "DRAFT",
    };
  }

  const rejectionReason =
    normalizedDecision === "REJECT"
      ? normalizeText(payload.rejectionReason ?? payload.rejection_reason).slice(0, 1000)
      : "";
  const revisionRequest =
    normalizedDecision === "REJECT"
      ? normalizeText(payload.revisionRequest ?? payload.revision_request).slice(0, 1000)
      : "";

  if (normalizedDecision === "REJECT" && (!rejectionReason || !revisionRequest)) {
    return {
      validationErrors: [
        "Vui lòng nhập lý do từ chối hợp đồng",
        "Vui lòng nhập yêu cầu chỉnh sửa cho nhân viên",
      ],
    };
  }

  const reviewerId = context.actorEmployeeId;
  if (!reviewerId) return { missingReviewer: true };

  const contractPk = Number(contractId);
  const isApprove = normalizedDecision === "APPROVE";
  const approvalStatus = isApprove ? "APPROVED" : "REJECTED";
  const legacyStatus = isApprove ? "APPROVED_WAITING_SIGN" : "REJECTED";
  const reviewerName =
    normalizeText(user?.full_name || user?.username) || "Giám đốc";
  const decidedAt = new Date().toISOString().slice(0, 19).replace("T", " ");

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const [submissionRows] = await connection.query(
      `SELECT id, approval_round, note, submitted_by, version_id
       FROM contract_submission_history
       WHERE contract_id = ? AND status = 'PENDING_APPROVAL'
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [contractPk],
    );
    const submission = submissionRows[0] || null;
    if (!submission) {
      await connection.rollback();
      return { invalidState: true, state: "DRAFT" };
    }

    if (isApprove) {
      await connection.query(
        `UPDATE contract_submission_history
         SET status = ?, approver_id = ?, approved_at = NOW(),
             rejected_by = NULL, rejected_at = NULL,
             rejection_reason = NULL, revision_request = NULL
         WHERE id = ?`,
        [approvalStatus, reviewerId, submission.id],
      );
      await connection.query(
        `UPDATE contracts
         SET approval_status = ?, approver_id = ?, approved_at = NOW(),
             rejected_by = NULL, rejected_at = NULL,
             rejection_reason = NULL, revision_request = NULL
         WHERE id = ?`,
        [approvalStatus, reviewerId, contractPk],
      );
    } else {
      await connection.query(
        `UPDATE contract_submission_history
         SET status = ?, approver_id = ?, rejected_by = ?, rejected_at = NOW(),
             approved_at = NULL, rejection_reason = ?, revision_request = ?
         WHERE id = ?`,
        [
          approvalStatus,
          reviewerId,
          reviewerId,
          rejectionReason,
          revisionRequest,
          submission.id,
        ],
      );
      await connection.query(
        `UPDATE contracts
         SET approval_status = ?, approver_id = ?, rejected_by = ?, rejected_at = NOW(),
             approved_at = NULL, rejection_reason = ?, revision_request = ?
         WHERE id = ?`,
        [
          approvalStatus,
          reviewerId,
          reviewerId,
          rejectionReason,
          revisionRequest,
          contractPk,
        ],
      );
    }

    await syncContractStatus(connection, {
      contractId: contractPk,
      contractCode: context.contract.contract_code,
      status: isApprove ? "APPROVED" : "REJECTED",
      extraContract: isApprove ? {} : { rejected_by: reviewerId, rejected_at: new Date(), rejection_reason: rejectionReason, revision_request: revisionRequest },
      extraLegacy: {
        approver_id: reviewerId,
        approved_at: isApprove ? decidedAt : null,
        rejection_reason: isApprove ? null : rejectionReason,
        revision_request: isApprove ? null : revisionRequest,
      },
    });

    const decisionNote = isApprove
      ? normalizeText(payload.note).slice(0, 1000) ||
      "Giám đốc đã phê duyệt hợp đồng"
      : `Lý do từ chối: ${rejectionReason}. Yêu cầu chỉnh sửa: ${revisionRequest}`.slice(
        0,
        1000,
      );

    await connection.query(
      `INSERT INTO contract_approval_logs
        (contract_id, contract_source, actor_id, action, note)
       VALUES (?, 'CONTRACT', ?, ?, ?)`,
      [
        contractPk,
        reviewerId,
        isApprove ? "DIRECTOR_APPROVE" : "DIRECTOR_REJECT",
        decisionNote,
      ],
    );

    await createContractDecisionNotifications(connection, {
      submissionId: Number(submission.id),
      contractId: contractPk,
      contractCode: context.contract.contract_code,
      contractType: context.contract.contract_type,
      employeeId: Number(context.contract.employee_id),
      employeeName: context.contract.full_name,
      decision: normalizedDecision,
      submittedBy: Number(submission.submitted_by),
      approverName: reviewerName,
      decidedAt,
      approvalRound: Number(submission.approval_round),
      versionId: Number(submission.version_id || 0) || null,
      rejectionReason,
      revisionRequest,
      note: decisionNote,
    });

    await connection.commit();

    await resolveRealtimeContractNotifications(contractPk, ["CONTRACT_DIRECTOR_APPROVAL_PENDING"]);
    if (!isApprove) {
      await emitRealtimeContractNotifications({
        roles: ["HR_ADMIN"],
        type: "CONTRACT_DIRECTOR_REJECTED",
        title: `Giám đốc từ chối hợp đồng ${context.contract.contract_code}`,
        message: `Hợp đồng ${context.contract.contract_code} (${context.contract.full_name}) cần chỉnh sửa và gửi lại nhân viên ký. Yêu cầu: ${revisionRequest}`,
        priority: "HIGH",
        displayMode: "TOAST_STICKY",
        actionUrl: `#/hop-dong?contractId=${contractPk}`,
        actionLabel: "Chỉnh sửa hợp đồng",
        requireAction: true,
        dedupeKey: `CONTRACT_DIRECTOR_REJECT:${submission.id}`,
        payload: {
          contract_id: contractPk,
          contract_code: context.contract.contract_code,
          submission_id: Number(submission.id),
          rejection_reason: rejectionReason,
          revision_request: revisionRequest,
        },
      });
    }

    return {
      success: true,
      decision: normalizedDecision,
      submissionId: Number(submission.id),
      approvalRound: Number(submission.approval_round),
      decidedAt,
      approval: {
        state: approvalStatus,
        reason: rejectionReason,
        revisionRequest,
      },
      permissions: {
        ...context.permissions,
        canApprove: false,
        canEdit: !isApprove && context.access.isHr,
        canSubmit: false,
      },
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const getContractEditorConfig = async (
  user,
  contractId,
  requestedMode = "view",
  versionId = null,
) => {
  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canView) return { forbidden: true };

  const requestedFileId = parsePositiveInt(versionId);
  const fileRow = requestedFileId
    ? await getContractFileVersionRow(contractId, requestedFileId)
    : await getContractFileRow(contractId);
  if (!fileRow) return { missingFile: true };
  if (normalizeExtension(fileRow.file_name) !== "docx") {
    return { unsupported: true };
  }
  if (!DOC_JWT_SECRET) return { disabled: true };

  const latestFileRow = await getContractFileRow(contractId);
  const isLatestFile =
    !requestedFileId || Number(latestFileRow?.id) === Number(fileRow.id);
  const canEdit =
    requestedMode === "edit" && context.permissions.canEdit && isLatestFile;
  const mode = canEdit ? "edit" : "view";
  const actorId =
    Number(user?.employee_id || user?.user_id || context.contract.employee_id) ||
    context.contract.employee_id;
  const tokenPayload = {
    user_id: user?.user_id || null,
    employee_id: Number(user?.employee_id) || null,
    role_id: user?.role_id || "",
    data_scope: user?.data_scope || "SELF",
    department_id: user?.department_id ?? null,
    permissions: Array.isArray(user?.permissions) ? user.permissions : [],
  };

  const fileToken = buildDocToken({
    purpose: "contract_file",
    contractId,
    file_id: fileRow.id,
    ...tokenPayload,
  });
  const editToken = canEdit
    ? buildCallbackToken({
      purpose: "onlyoffice_edit",
      contractId,
      file_id: fileRow.id,
      ...tokenPayload,
    })
    : null;
  const documentKey = crypto
    .createHash("sha1")
    .update(`${contractId}:${fileRow.id}:${fileRow.stored_name}`)
    .digest("hex");

  const config = {
    document: {
      fileType: "docx",
      key: documentKey,
      title: fileRow.file_name,
      url: `${CONTRACT_PUBLIC_API_URL}/contracts/files/${fileToken}`,
      permissions: {
        download: true,
        print: true,
        copy: true,
        edit: canEdit,
        modifyContent: canEdit,
        fillForms: canEdit,
        comment: canEdit,
      },
    },
    documentType: "text",
    editorConfig: {
      mode,
      lang: "vi",
      user: {
        id: String(user?.user_id || actorId),
        name: normalizeText(user?.full_name || user?.username) || "Người dùng",
      },
      customization: {
        autosave: canEdit,
        forcesave: canEdit,
      },
      ...(canEdit
        ? {
          callbackUrl: `${CONTRACT_PUBLIC_API_URL}/contracts/onlyoffice/callback?token=${editToken}`,
        }
        : {}),
    },
  };
  const signedConfig = {
    ...config,
    token: jwt.sign(config, requireDocJwtSecret(), { noTimestamp: true }),
  };

  return {
    enabled: true,
    canEdit,
    mode,
    version_id: Number(fileRow.id),
    version_no: Number(fileRow.version_no || 0),
    is_latest: isLatestFile,
    editorScriptUrl: `${ONLYOFFICE_PUBLIC_URL}/web-apps/apps/api/documents/api.js`,
    config: signedConfig,
  };
};

export const getContractFileForToken = async (token) => {
  const payload = verifyDocToken(token);
  if (
    ![
      "contract_file",
      "contract_official_file",
      "contract_template_file",
    ].includes(payload?.purpose)
  ) {
    return { invalidToken: true };
  }

  const user = {
    user_id: payload.user_id,
    employee_id: payload.employee_id,
    role_id: payload.role_id,
    data_scope: payload.data_scope || "SELF",
    department_id: payload.department_id ?? null,
    permissions: Array.isArray(payload.permissions) ? payload.permissions : [],
  };
  const requestedFileId = parsePositiveInt(payload.file_id);

  if (payload.purpose === "contract_template_file") {
    const templateId = parsePositiveInt(payload.templateId);
    if (!templateId) return { invalidToken: true };

    const template = await getContractTemplateFile(templateId);
    if (template.notFound || template.missingFile) return template;

    const templateName = normalizeText(template.name);
    return {
      purpose: "template",
      filePath: template.filePath,
      fileName: /\.docx$/i.test(templateName)
        ? templateName
        : `${templateName || "Mau_hop_dong"}.docx`,
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
  }

  if (payload.purpose === "contract_official_file") {
    const contractId = parsePositiveInt(payload.contractId);
    if (!contractId || !requestedFileId) return { invalidToken: true };

    const file = await getMyOfficialContractFile(
      user,
      contractId,
      requestedFileId,
    );
    if (file.notFound || file.missingFile || file.missingEmployee) return file;
    return { ...file, contractId };
  }
  const file = requestedFileId
    ? await getContractFileVersion(
      user,
      Number(payload.contractId),
      requestedFileId,
    )
    : await getContractFile(user, Number(payload.contractId));

  if (file.notFound || file.forbidden || file.missingFile) return file;
  return { ...file, contractId: Number(payload.contractId) };
};

export const saveOnlyOfficeCallbackFile = async (payload, body = {}) => {
  if (Number(body.status) !== 2 || !body.url) return { ignored: true };

  const user = {
    user_id: payload.user_id,
    employee_id: payload.employee_id,
    role_id: payload.role_id,
    data_scope: payload.data_scope || "SELF",
    department_id: payload.department_id ?? null,
    permissions: Array.isArray(payload.permissions) ? payload.permissions : [],
    full_name: payload.user_name || "",
  };
  const contractId = Number(payload.contractId);
  const context = await getContractAccessContext(user, contractId);
  if (context.notFound) return { notFound: true };
  if (!context.permissions.canEdit) return { forbidden: true };

  let sourceUrl;
  try {
    sourceUrl = new URL(String(body.url));
  } catch {
    return { invalidUrl: true };
  }

  if (!isAllowedOnlyOfficeUrl(sourceUrl)) return { invalidUrl: true };

  const response = await fetch(sourceUrl, {
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) return { downloadFailed: true };

  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > 15 * 1024 * 1024 || !isDocxBuffer(buffer)) {
    return { invalidFile: true };
  }

  const currentFile = mapContractFile(await getContractFileRow(contractId));
  const year = String(new Date().getFullYear());
  const directory = path.resolve(CONTRACT_FILE_ROOT, year);
  await fs.promises.mkdir(directory, { recursive: true });
  const savedPath = path.join(directory, `${crypto.randomUUID()}.docx`);
  await fs.promises.writeFile(savedPath, buffer);

  const uploadedFile = {
    originalname: currentFile?.file_name || "HopDong_docx.docx",
    filename: path.basename(savedPath),
    path: savedPath,
    mimetype:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size: buffer.length,
  };

  try {
    return await saveContractFile(user, contractId, uploadedFile);
  } catch (error) {
    await fs.promises.unlink(savedPath).catch(() => { });
    throw error;
  }
};

export const saveOnlyOfficeTemplateCallbackFile = async (payload, body = {}) => {
  if (Number(body.status) !== 2 || !body.url) return { ignored: true };
  if (!canManageContracts(payload)) {
    return { forbidden: true };
  }

  const templateId = parsePositiveInt(payload?.templateId);
  if (!templateId) return { invalidToken: true };

  const expectedKey = normalizeText(payload?.documentKey);
  const callbackKey = normalizeText(body?.key);
  if (!expectedKey || callbackKey !== expectedKey) return { invalidToken: true };

  const template = await getTemplateById(templateId);
  if (!template) return { notFound: true };

  let sourceUrl;
  try {
    sourceUrl = new URL(String(body.url));
  } catch {
    return { invalidUrl: true };
  }

  if (!isAllowedOnlyOfficeUrl(sourceUrl)) return { invalidUrl: true };

  const response = await fetch(sourceUrl, {
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) return { downloadFailed: true };

  const buffer = Buffer.from(await response.arrayBuffer());
  if (
    !buffer.length ||
    buffer.length > 10 * 1024 * 1024 ||
    !validateTemplateDocxBuffer(buffer).valid
  ) {
    return { invalidFile: true };
  }

  const directory = CONTRACT_TEMPLATE_ROOT;
  await fs.promises.mkdir(directory, { recursive: true });
  if (template.is_builtin) {
    const overrideRelative = getBuiltinOverrideRelativePath(template.contract_type);
    const overridePath = resolvePathWithinRoot(CONTRACT_TEMPLATE_ROOT, overrideRelative);
    await fs.promises.writeFile(overridePath, buffer);
    const updatedBuiltin = await getTemplateById(templateId);
    return {
      success: true,
      template: updatedBuiltin ? buildTemplateSummary(updatedBuiltin) : null,
    };
  }

  const savedPath = path.join(directory, `${crypto.randomUUID()}.docx`);
  const templateFilePath = toStoredRelativePath(savedPath);

  try {
    await fs.promises.writeFile(savedPath, buffer);
    const [updateResult] = await db.query(
      `UPDATE contract_templates
       SET template_file_path = ?, updated_at = NOW()
       WHERE id = ? AND is_active = 1`,
      [templateFilePath, templateId],
    );
    if (!updateResult.affectedRows) throw new Error("Template inactive during callback save");

    if (template.template_file_path) {
      try {
        const previousPath = resolvePathWithinRoot(
          CONTRACT_TEMPLATE_ROOT,
          template.template_file_path,
        );
        if (previousPath && previousPath !== savedPath) {
          await fs.promises.unlink(previousPath).catch(() => { });
        }
      } catch { }
    }
  } catch (error) {
    await fs.promises.unlink(savedPath).catch(() => { });
    throw error;
  }

  return {
    success: true,
    template: await getTemplateSummaryById(templateId),
  };
};

export const getContractSummary = async (user, filters = {}) => {
  const { conditions, params } = buildBaseConditions(user, filters);

  const [rows] = await db.query(
    `SELECT
      COUNT(*) AS total_count,
      SUM(CASE WHEN ${isDynamicActiveSql("c")} AND ${NOT_RENEWED_EXPIRING_SQL} THEN 1 ELSE 0 END) AS active_count,
      SUM(CASE WHEN ${isDynamicExpiringSoonSql("c")} AND ${NOT_RENEWED_EXPIRING_SQL} THEN 1 ELSE 0 END) AS expiring_count,
      SUM(CASE WHEN ${isDynamicExpiredSql("c")} AND ${NOT_RENEWED_EXPIRING_SQL} THEN 1 ELSE 0 END) AS expired_count,
      SUM(CASE WHEN c.status = 'TERMINATED' THEN 1 ELSE 0 END) AS terminated_count,
      SUM(CASE WHEN c.status = 'DRAFT' AND COALESCE(c.approval_status, 'DRAFT') = 'DRAFT' AND (c.revision_request IS NULL OR TRIM(c.revision_request) = '') AND (c.rejection_reason IS NULL OR TRIM(c.rejection_reason) = '') THEN 1 ELSE 0 END) AS draft_count,
      SUM(CASE WHEN c.approval_status = 'PENDING_EMPLOYEE_SIGN' THEN 1 ELSE 0 END) AS pending_employee_sign_count,
      SUM(CASE WHEN c.approval_status = 'EMPLOYEE_REVISION_REQUESTED' THEN 1 ELSE 0 END) AS employee_revision_count,
      SUM(CASE WHEN c.status = 'DRAFT' AND COALESCE(c.approval_status, 'DRAFT') = 'DRAFT' AND ((c.revision_request IS NOT NULL AND TRIM(c.revision_request) <> '') OR (c.rejection_reason IS NOT NULL AND TRIM(c.rejection_reason) <> '')) THEN 1 ELSE 0 END) AS reworked_count,
      SUM(CASE WHEN c.approval_status = 'EMPLOYEE_SIGNED' THEN 1 ELSE 0 END) AS employee_signed_count,
      SUM(CASE WHEN c.approval_status = 'PENDING_APPROVAL' THEN 1 ELSE 0 END) AS pending_count,
      SUM(CASE WHEN c.approval_status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_count,
      SUM(CASE
        WHEN c.approval_status IN ('PENDING_APPROVAL', 'APPROVED')
          AND NOT EXISTS (
            SELECT 1 FROM contract_signatures cs
            WHERE cs.contract_id = c.id
              AND COALESCE(cs.signer_party, 'COMPANY') = 'COMPANY'
          )
        THEN 1 ELSE 0 END) AS pending_sign_count,
      SUM(CASE WHEN c.approval_status = 'SIGNED' THEN 1 ELSE 0 END) AS signed_count
    FROM contracts c
    INNER JOIN employees e ON e.id = c.employee_id
    WHERE ${conditions.join(" AND ")}`,
    params,
  );

  const summary = rows[0] || {};

  return {
    total: Number(summary.total_count || 0),
    draft: Number(summary.draft_count || 0),
    active: Number(summary.active_count || 0),
    expiring: Number(summary.expiring_count || 0),
    expired: Number(summary.expired_count || 0),
    terminated: Number(summary.terminated_count || 0),
    pending_employee_sign: Number(summary.pending_employee_sign_count || 0),
    employee_revision: Number(summary.employee_revision_count || 0),
    reworked: Number(summary.reworked_count || 0),
    employee_signed: Number(summary.employee_signed_count || 0),
    pending: Number(summary.pending_count || 0),
    rejected: Number(summary.rejected_count || 0),
    pending_sign: Number(summary.pending_sign_count || 0),
    signed: Number(summary.signed_count || 0),
  };
};

const filterOptionsCache = new Map();
const FILTER_OPTIONS_CACHE_TTL_MS = 15000;

export const getContractFilterOptions = async (user, canManage) => {
  const scope = canManage ? buildScopeClause(user) : { clause: "1=1", params: [] };
  const cacheKey = `${canManage ? "M" : "V"}:${scope.clause}:${JSON.stringify(scope.params)}`;
  const cached = filterOptionsCache.get(cacheKey);
  if (cached && Date.now() - cached.at < FILTER_OPTIONS_CACHE_TTL_MS) {
    return cached.data;
  }

  const queries = [
    db.query(
      `SELECT id, department_code, name
       FROM departments
       ORDER BY name ASC`,
    ),
    db.query(
      `SELECT DISTINCT contract_type
       FROM contracts
       ORDER BY contract_type ASC`,
    ),
  ];

  if (canManage) {
    queries.push(
      db.query(
        `SELECT
           e.id,
           e.employee_code,
           e.full_name,
           e.gender,
           DATE_FORMAT(e.dob, '%Y-%m-%d') AS dob,
           e.address,
           e.phone,
           e.email,
           e.work_status,
           e.base_salary,
           e.insurance_salary,
           e.department_id,
           d.department_code AS department_code,
           d.name AS department_name,
           e.position_id,
           p.position_code AS position_code,
           p.title AS position_title
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN positions p ON p.id = e.position_id
         WHERE ${scope.clause}
         ORDER BY e.employee_code ASC`,
        scope.params,
      ),
      db.query(
        `SELECT
          c.id,
          c.contract_code,
          c.employee_id,
          e.employee_code,
          e.full_name,
          c.contract_type,
          DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
          DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
          c.signed_salary,
          c.insurance_salary,
          c.status
        FROM contracts c
        INNER JOIN employees e ON e.id = c.employee_id
        WHERE ${scope.clause} AND c.status IN ('ACTIVE', 'EXPIRING_SOON', 'EXPIRED') AND ${NOT_RENEWED_EXPIRING_SQL}
        ORDER BY c.end_date IS NULL ASC, c.end_date ASC, e.employee_code ASC`,
        scope.params,
      ),
    );
  }

  const results = await Promise.all(queries);
  const departments = results[0][0] || [];
  const types = results[1][0] || [];
  const employees = canManage ? results[2][0] || [] : [];
  const renewableContracts = canManage ? results[3][0] || [] : [];

  const data = {
    departments,
    contract_types: types.map((row) => row.contract_type),
    employees,
    renewable_contracts: renewableContracts,
  };
  filterOptionsCache.set(cacheKey, { at: Date.now(), data });
  return data;
};

export const getSuggestedContractCode = async () => {
  const [rows] = await db.query(
    "SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM contracts",
  );

  const nextId = Number(rows[0]?.next_id || 1);
  const year = new Date().getFullYear();

  return `HDLD-${year}/${String(nextId).padStart(3, "0")}`;
};

export const createContract = async (user, payload) => {
  const internshipBlock = await getInternshipTemplateBlock(payload.contract_type);
  if (internshipBlock) return internshipBlock;

  const scope = buildScopeClause(user);
  const actorId = await resolveActorEmployeeId(user);
  if (!(await isActiveContractActor(actorId))) {
    return {
      inactiveActor: true,
      reason: "Người thực hiện không còn trong diện làm việc",
    };
  }

  let employeeRows = [];
  if (!payload.candidate_id && !payload.offer_id) {
    [employeeRows] = await db.query(
      `SELECT e.id, e.employee_code, e.full_name
       FROM employees e
       WHERE ${scope.clause} AND e.id = ?
       LIMIT 1`,
      [...scope.params, payload.employee_id],
    );

    if (!employeeRows.length) return { notFound: true };
  }

  const [duplicateRows] = await db.query(
    "SELECT id FROM contracts WHERE contract_code = ? LIMIT 1",
    [payload.contract_code],
  );

  if (duplicateRows.length) return { duplicateCode: true };

  if (payload.replaces_contract_id && payload.employee_id) {
    const [baseRows] = await db.query(
      "SELECT id FROM contracts WHERE id = ? AND employee_id = ? LIMIT 1",
      [payload.replaces_contract_id, payload.employee_id],
    );

    if (!baseRows.length) return { invalidReplacement: true };
  }

  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    let resolvedEmployeeId = payload.employee_id;
    let resolvedEmployee = employeeRows[0] || null;
    let resolvedOffer = null;

    if (payload.offer_id) {
      const resolved = await lockAndResolveOfferEmployee(
        connection,
        payload.offer_id,
        payload,
      );
      if (resolved.offerNotFound) {
        await connection.rollback();
        return { offerNotFound: true };
      }
      if (resolved.offerNotAccepted) {
        await connection.rollback();
        return { offerNotAccepted: true };
      }
      if (resolved.offerAlreadyContracted) {
        await connection.rollback();
        return { offerAlreadyContracted: true };
      }
      resolvedEmployeeId = resolved.employee.id;
      resolvedEmployee = resolved.employee;
      resolvedOffer = resolved.offer;
    } else if (payload.candidate_id) {
      const resolved = await lockAndResolveCandidateEmployee(
        connection,
        payload.candidate_id,
      );
      if (resolved.candidateNotFound) {
        await connection.rollback();
        return { candidateNotFound: true };
      }
      if (resolved.candidateAlreadyContracted) {
        await connection.rollback();
        return { candidateAlreadyContracted: true };
      }
      resolvedEmployeeId = resolved.employee.id;
      resolvedEmployee = resolved.employee;
    }

    const [insertResult] = await connection.query(
      `INSERT INTO contracts
        (contract_code, employee_id, offer_id, contract_type, start_date, end_date,
         signed_salary, insurance_salary, status, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        payload.contract_code,
        resolvedEmployeeId,
        payload.offer_id || null,
        payload.contract_type,
        payload.start_date,
        payload.end_date,
        payload.signed_salary,
        payload.insurance_salary,
        payload.status,
        payload.note,
      ],
    );

    if (payload.replaces_contract_id && String(payload.status || "").toUpperCase() === "ACTIVE") {
      await connection.query(
        `UPDATE contracts
         SET status = 'TERMINATED', superseded_at = NOW(), actual_end_reason = 'RENEWED'
         WHERE id = ? AND employee_id = ? AND status <> 'TERMINATED'`,
        [payload.replaces_contract_id, resolvedEmployeeId],
      );
    }

    const contractId = Number(insertResult.insertId);
    if (actorId) {
      await connection.query(
        `INSERT INTO contract_approval_logs
          (contract_id, contract_source, actor_id, action, note)
         VALUES (?, 'CONTRACT', ?, 'CREATE', ?)`,
        [contractId, actorId, "Tạo hợp đồng"],
      );
    }

    if (payload.offer_id) {
      await markOfferContractCreated(connection, {
        offerId: payload.offer_id,
        candidateId: resolvedOffer?.candidate_id,
        jobPostId: resolvedOffer?.job_post_id,
      });
    } else if (payload.candidate_id) {
      await markCandidateContractCreated(connection, {
        candidateId: payload.candidate_id,
        contractId,
        employeeId: resolvedEmployeeId,
      });
    }

    await connection.commit();

    return {
      success: true,
      contract_id: contractId,
      employee: resolvedEmployee,
    };
  } catch (error) {
    await connection.rollback();

    if (error.code === "ER_DUP_ENTRY") return { duplicateCode: true };

    throw error;
  } finally {
    connection.release();
  }
};

export const terminateContract = async (user, contractId) => {
  const scope = buildScopeClause(user);
  const actorId = await resolveActorEmployeeId(user);
  if (!(await isActiveContractActor(actorId))) {
    return {
      inactiveActor: true,
      reason: "Người thực hiện không còn trong diện làm việc",
    };
  }

  const [rows] = await db.query(
    `SELECT c.id, c.status, c.contract_code
     FROM contracts c
     INNER JOIN employees e ON e.id = c.employee_id
     WHERE ${scope.clause} AND c.id = ?
     LIMIT 1`,
    [...scope.params, contractId],
  );

  if (!rows.length) return { notFound: true };

  if (rows[0].status !== "TERMINATED") {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query("UPDATE contracts SET status = 'TERMINATED' WHERE id = ?", [
        contractId,
      ]);
      await syncContractStatus(connection, {
        contractId,
        contractCode: rows[0].contract_code,
        status: "TERMINATED",
      });
      if (actorId) {
        await connection.query(
          `INSERT INTO contract_approval_logs
            (contract_id, contract_source, actor_id, action, note)
           VALUES (?, 'CONTRACT', ?, 'TERMINATE', ?)`,
          [contractId, actorId, "Thanh lý hợp đồng"],
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  return { success: true, contract_id: contractId };
};
