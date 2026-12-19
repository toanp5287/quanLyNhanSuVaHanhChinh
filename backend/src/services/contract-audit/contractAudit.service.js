import crypto from "node:crypto";
import { GoogleGenAI, Type } from "@google/genai";
import { db } from "../../config/database.js";
import { generateContractExportFile } from "../contracts/contract-export.service.js";
import {
  notifyUsers,
  publishNotificationRow,
} from "../notifications/notification.service.js";

const ALLOWED_AUDIT_ROLES = new Set(["HR_ADMIN", "DIRECTOR", "SUPER_ADMIN"]);
const DEFAULT_MODEL = "gemini-2.5-flash";
const FALLBACK_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-3.5-flash-lite"];

let schemaReadyPromise = null;

export const canAuditContracts = (user) => {
  if (!user) return false;
  const role = String(user.role_id || "").trim().toUpperCase();
  const scope = String(user.data_scope || "").trim().toUpperCase();
  if (ALLOWED_AUDIT_ROLES.has(role) && (scope === "ALL" || !scope)) return true;
  if (
    scope === "ALL" &&
    Array.isArray(user.permissions) &&
    user.permissions.includes("HR.CONTRACT_MANAGE")
  ) {
    return true;
  }
  return false;
};

export const ensureContractAuditSchema = async () => {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await db.query(
        `CREATE TABLE IF NOT EXISTS contract_audit_revisions (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          contract_id BIGINT NOT NULL,
          original_html LONGTEXT NULL,
          edited_html LONGTEXT NULL,
          audit_result_json LONGTEXT NULL,
          dismissed_issues_json LONGTEXT NULL,
          changes_json LONGTEXT NULL,
          applied_count INT NOT NULL DEFAULT 0,
          workflow_status VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
          sent_to_employee_at DATETIME NULL,
          sent_by_user_id BIGINT NULL,
          employee_decision VARCHAR(20) NULL,
          employee_reject_reason TEXT NULL,
          employee_responded_at DATETIME NULL,
          employee_signature_data LONGTEXT NULL,
          director_signed_by BIGINT NULL,
          director_signed_at DATETIME NULL,
          director_signature_data LONGTEXT NULL,
          new_contract_id BIGINT NULL,
          new_contract_code VARCHAR(80) NULL,
          updated_by BIGINT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_contract_audit_contract_id (contract_id),
          INDEX idx_contract_audit_updated (updated_at),
          INDEX idx_contract_audit_workflow (workflow_status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      );

      // Idempotent migration for existing tables created before workflow columns
      const [cols] = await db.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_audit_revisions'`,
      );
      const existing = new Set(cols.map((c) => String(c.COLUMN_NAME).toLowerCase()));
      const alters = [
        ["original_html", "ADD COLUMN original_html LONGTEXT NULL AFTER contract_id"],
        ["changes_json", "ADD COLUMN changes_json LONGTEXT NULL AFTER dismissed_issues_json"],
        ["workflow_status", "ADD COLUMN workflow_status VARCHAR(32) NOT NULL DEFAULT 'DRAFT' AFTER applied_count"],
        ["sent_to_employee_at", "ADD COLUMN sent_to_employee_at DATETIME NULL AFTER workflow_status"],
        ["sent_by_user_id", "ADD COLUMN sent_by_user_id BIGINT NULL AFTER sent_to_employee_at"],
        ["employee_decision", "ADD COLUMN employee_decision VARCHAR(20) NULL AFTER sent_by_user_id"],
        ["employee_reject_reason", "ADD COLUMN employee_reject_reason TEXT NULL AFTER employee_decision"],
        ["employee_responded_at", "ADD COLUMN employee_responded_at DATETIME NULL AFTER employee_reject_reason"],
        ["employee_signature_data", "ADD COLUMN employee_signature_data LONGTEXT NULL AFTER employee_responded_at"],
        ["director_signed_by", "ADD COLUMN director_signed_by BIGINT NULL AFTER employee_signature_data"],
        ["director_signed_at", "ADD COLUMN director_signed_at DATETIME NULL AFTER director_signed_by"],
        ["director_signature_data", "ADD COLUMN director_signature_data LONGTEXT NULL AFTER director_signed_at"],
        ["new_contract_id", "ADD COLUMN new_contract_id BIGINT NULL AFTER director_signature_data"],
        ["new_contract_code", "ADD COLUMN new_contract_code VARCHAR(80) NULL AFTER new_contract_id"],
      ];
      for (const [col, ddl] of alters) {
        if (!existing.has(col)) {
          await db.query(`ALTER TABLE contract_audit_revisions ${ddl}`);
        }
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
};

const parseJson = (val, fallback = null) => {
  if (val == null) return fallback;
  if (typeof val === "object") return val;
  try {
    return JSON.parse(String(val));
  } catch {
    return fallback;
  }
};

const stripHtmlToText = (html) =>
  String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

export const extractBodyHtml = (fullHtml) => {
  const raw = String(fullHtml || "");
  const styleMatches = raw.match(/<style[\s\S]*?<\/style>/gi) || [];
  const bodyMatch = raw.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (!bodyMatch) return raw;
  const scopedStyles = styleMatches
    .map((s) =>
      s
        .replace(/@page\s*\{[\s\S]*?\}/gi, "")
        .replace(/\bbody\s*\{/gi, ".ca-doc-canvas {")
        .replace(/\bhtml\s*,\s*body\s*\{/gi, ".ca-doc-canvas {"),
    )
    .join("\n");
  return `${scopedStyles}\n<div class="ca-doc-canvas">${bodyMatch[1]}</div>`;
};

export const maskPiiForAudit = (text, employee = {}) => {
  let masked = String(text || "");
  if (!masked) return "";

  // Mask exact known employee PII values first
  const knownReplacements = [
    [employee.citizen_id, "[CCCD_HIDDEN]"],
    [employee.phone, "[PHONE_HIDDEN]"],
    [employee.email, "[EMAIL_HIDDEN]"],
    [employee.bank_account, "[BANK_ACCOUNT_HIDDEN]"],
    [employee.address, "[ADDRESS_HIDDEN]"],
  ];
  for (const [val, token] of knownReplacements) {
    const clean = String(val || "").trim();
    if (clean.length >= 5) {
      masked = masked.split(clean).join(token);
    }
  }

  // Regex fallback PII masking
  masked = masked.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    "[EMAIL_HIDDEN]",
  );
  masked = masked.replace(
    /(?:\+84|84|0)(?:3|5|7|8|9)\d[\d\s.-]{6,9}\d/g,
    "[PHONE_HIDDEN]",
  );
  masked = masked.replace(
    /(CCCD|CMND|Căn cước công dân|Chứng minh nhân dân)([\s:.-]*số)?[\s:.-]*\d{9,12}/gi,
    "$1: [CCCD_HIDDEN]",
  );
  masked = masked.replace(
    /(Số tài khoản|STK|Tài khoản ngân hàng)[\s:.-]*\d{8,20}/gi,
    "$1: [BANK_ACCOUNT_HIDDEN]",
  );
  masked = masked.replace(
    /(Địa chỉ thường trú|Chỗ ở hiện tại|Nơi ở hiện tại|Địa chỉ liên hệ)[\s:.-]*[^\n]{8,140}/gi,
    "$1: [ADDRESS_HIDDEN]",
  );

  return masked;
};

const daysBetween = (startStr, endStr) => {
  if (!startStr || !endStr) return null;
  const s = new Date(`${String(startStr).slice(0, 10)}T00:00:00Z`);
  const e = new Date(`${String(endStr).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
  return Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
};

const findSnippetInText = (plainText, patterns = []) => {
  const lines = plainText
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const regex of patterns) {
    const found = lines.find((line) => regex.test(line));
    if (found) return found.slice(0, 220);
  }
  return "";
};

const makeIssueId = (prefix, index) =>
  `${prefix}-${index}-${crypto.randomBytes(2).toString("hex")}`;

// ==================== LAYER 1: HARD LAW RULES (BLLĐ 2019) ====================
const runHardLawRules = async (contract, employee, plainText, opts = {}) => {
  const issues = [];
  const type = String(contract.contract_type || "").trim().toUpperCase();
  const durationDays = daysBetween(contract.start_date, contract.end_date);
  const signedSalary = Number(contract.signed_salary || 0);
  const baseSalary = Number(employee.base_salary || 0);
  const posTitle = String(employee.position_name || "").toLowerCase();

  // 1. Điều 25 BLLĐ 2019: Thời hạn thử việc
  if (type === "PROBATION") {
    let maxDays = 60;
    let tierLabel = "công việc có chức danh nghề nghiệp cần trình độ chuyên môn, kỹ thuật từ cao đẳng trở lên (tối đa 60 ngày)";
    if (/giám đốc|trưởng phòng|phó phòng|quản lý|director|manager|lead/i.test(posTitle)) {
      maxDays = 180;
      tierLabel = "người quản lý doanh nghiệp (tối đa 180 ngày)";
    } else if (/trung cấp|kỹ thuật viên|công nhân/i.test(posTitle)) {
      maxDays = 30;
      tierLabel = "trình độ trung cấp / công nhân kỹ thuật (tối đa 30 ngày)";
    } else if (/tạp vụ|bảo vệ|lao động phổ thông|phục vụ/i.test(posTitle)) {
      maxDays = 6;
      tierLabel = "công việc khác (tối đa 06 ngày làm việc)";
    }

    if (durationDays !== null && durationDays > maxDays) {
      const quote = findSnippetInText(plainText, [
        /thời hạn.*thử việc|thời gian thử việc|từ ngày.*đến ngày/i,
      ]);
      issues.push({
        id: makeIssueId("RULE-PROB-DUR", issues.length + 1),
        source: "RULE",
        type: quote ? "REWRITE" : "MISSING",
        severity: "HIGH",
        exact_quote: quote,
        law_citation: "Điều 25 Bộ luật Lao động 2019",
        reason: `Thời gian thử việc hiện tại là ${durationDays} ngày, vượt quá giới hạn pháp luật cho phép đối với ${tierLabel}.`,
        suggested_text: `Thời gian thử việc không quá ${maxDays} ngày (tính từ ngày ${contract.start_date || "..."} theo đúng quy định tại Điều 25 Bộ luật Lao động 2019).`,
      });
    }

    // Điều 26 BLLĐ 2019: Lương thử việc >= 85% lương chính thức
    if (baseSalary > 0 && signedSalary > 0 && signedSalary < baseSalary * 0.85) {
      const ratio = Math.round((signedSalary / baseSalary) * 100);
      const quote = findSnippetInText(plainText, [
        /mức lương|lương chính|lương thử việc|VNĐ|đồng/i,
      ]);
      issues.push({
        id: makeIssueId("RULE-PROB-SAL", issues.length + 1),
        source: "RULE",
        type: quote ? "REWRITE" : "MISSING",
        severity: "HIGH",
        exact_quote: quote,
        law_citation: "Điều 26 Bộ luật Lao động 2019",
        reason: `Mức lương thử việc (${signedSalary.toLocaleString("vi-VN")}đ) chỉ đạt ${ratio}% mức lương chính thức (${baseSalary.toLocaleString("vi-VN")}đ), vi phạm mức tối thiểu 85%.`,
        suggested_text: `Mức lương trong thời gian thử việc bằng ít nhất 85% mức lương chính thức (${Math.ceil(baseSalary * 0.85).toLocaleString("vi-VN")} đồng/tháng) theo quy định tại Điều 26 Bộ luật Lao động 2019.`,
      });
    }
  }

  // 2. Điều 25 Khoản 3: Cấm thử việc đối với HĐ dưới 1 tháng
  if (
    type !== "INDEFINITE" &&
    durationDays !== null &&
    durationDays > 0 &&
    durationDays < 30 &&
    /thử việc/i.test(plainText)
  ) {
    const quote = findSnippetInText(plainText, [/thử việc/i]);
    issues.push({
      id: makeIssueId("RULE-NO-PROB-1M", issues.length + 1),
      source: "RULE",
      type: quote ? "REWRITE" : "MISSING",
      severity: "HIGH",
      exact_quote: quote,
      law_citation: "Khoản 3 Điều 24 Bộ luật Lao động 2019",
      reason: `Hợp đồng có thời hạn ${durationDays} ngày (dưới 01 tháng) nhưng có đề cập đến thử việc — pháp luật cấm áp dụng thử việc đối với hợp đồng dưới 01 tháng.`,
      suggested_text: "Không áp dụng thời gian thử việc đối với hợp đồng lao động có thời hạn dưới 01 tháng theo Khoản 3 Điều 24 Bộ luật Lao động 2019.",
    });
  }

  // 3. Điều 20 BLLĐ 2019: HĐ xác định thời hạn tối đa 36 tháng & tối đa 2 lần liên tiếp
  if (type.startsWith("FIXED_TERM")) {
    if (durationDays !== null && durationDays > 1096) {
      const quote = findSnippetInText(plainText, [
        /thời hạn hợp đồng|từ ngày.*đến ngày|xác định thời hạn/i,
      ]);
      issues.push({
        id: makeIssueId("RULE-FT-36M", issues.length + 1),
        source: "RULE",
        type: quote ? "REWRITE" : "MISSING",
        severity: "HIGH",
        exact_quote: quote,
        law_citation: "Điểm b Khoản 1 Điều 20 Bộ luật Lao động 2019",
        reason: `Hợp đồng xác định thời hạn có thời lượng ${durationDays} ngày (vượt quá 36 tháng tối đa theo luật định).`,
        suggested_text: "Hợp đồng lao động xác định thời hạn có thời hạn không quá 36 tháng kể từ ngày có hiệu lực theo Điểm b Khoản 1 Điều 20 Bộ luật Lao động 2019.",
      });
    }

    let maxConsecutive = Number(opts?.precomputedMaxConsecutiveFixed);
    if (!Number.isFinite(maxConsecutive)) {
      const [historyRows] = await db.query(
        `SELECT id, contract_code, contract_type, start_date
           FROM contracts
          WHERE employee_id = ? AND status <> 'CANCELLED'
          ORDER BY start_date ASC, id ASC`,
        [contract.employee_id],
      );
      let consecutiveFixed = 0;
      maxConsecutive = 0;
      for (const h of historyRows) {
        if (String(h.contract_type || "").toUpperCase().startsWith("FIXED_TERM")) {
          consecutiveFixed += 1;
          if (consecutiveFixed > maxConsecutive) maxConsecutive = consecutiveFixed;
        } else if (String(h.contract_type || "").toUpperCase() === "INDEFINITE") {
          consecutiveFixed = 0;
        }
      }
    }
    if (maxConsecutive > 2) {
      const quote = findSnippetInText(plainText, [
        /loại hợp đồng|xác định thời hạn/i,
      ]);
      issues.push({
        id: makeIssueId("RULE-FT-RENEW", issues.length + 1),
        source: "RULE",
        type: quote ? "REWRITE" : "MISSING",
        severity: "HIGH",
        exact_quote: quote,
        law_citation: "Điểm c Khoản 2 Điều 20 Bộ luật Lao động 2019",
        reason: `Nhân viên đã có ${maxConsecutive} hợp đồng xác định thời hạn liên tiếp trong hệ thống (vượt quá giới hạn tối đa 02 lần liên tiếp). Từ lần ký tiếp theo bắt buộc phải ký Hợp đồng không xác định thời hạn.`,
        suggested_text: "Loại hợp đồng: Hợp đồng lao động không xác định thời hạn (chuyển đổi theo Điểm c Khoản 2 Điều 20 Bộ luật Lao động 2019).",
      });
    }
  }

  // 4. Điều 21 BLLĐ 2019: Các nội dung chủ yếu bắt buộc của HĐLĐ
  const mandatoryChecks = [
    {
      key: "PAYMENT_TERM",
      test: /kỳ hạn trả lương|ngày trả lương|hình thức trả lương|trả lương vào ngày|chuyển khoản/i,
      citation: "Điểm đ Khoản 1 Điều 21 Bộ luật Lao động 2019",
      reason: "Chưa nêu rõ hình thức và kỳ hạn trả lương cụ thể cho người lao động.",
      suggested_text: "Hình thức và kỳ hạn trả lương: Trả lương bằng chuyển khoản vào tài khoản ngân hàng của Người lao động định kỳ 01 lần/tháng, chậm nhất vào ngày 05 của tháng kế tiếp.",
    },
    {
      key: "WORKING_HOURS",
      test: /thời giờ làm việc|giờ làm việc|thời giờ nghỉ ngơi|ngày nghỉ/i,
      citation: "Điểm g Khoản 1 Điều 21 Bộ luật Lao động 2019",
      reason: "Thiếu quy định bắt buộc về thời giờ làm việc, thời giờ nghỉ ngơi.",
      suggested_text: "Thời giờ làm việc và nghỉ ngơi: Không quá 08 giờ/ngày và 48 giờ/tuần; Người lao động được nghỉ hằng tuần, nghỉ lễ, tết và nghỉ hằng năm hưởng nguyên lương theo quy định của Bộ luật Lao động 2019.",
    },
    {
      key: "SOCIAL_INSURANCE",
      test: /bảo hiểm xã hội|BHXH|BHYT|BHTN/i,
      citation: "Điểm i Khoản 1 Điều 21 Bộ luật Lao động 2019",
      reason: "Thiếu điều khoản bắt buộc về chế độ Bảo hiểm xã hội, Bảo hiểm y tế và Bảo hiểm thất nghiệp.",
      suggested_text: "Bảo hiểm xã hội, bảo hiểm y tế và bảo hiểm thất nghiệp: Người sử dụng lao động và Người lao động thực hiện trích đóng đầy đủ theo đúng tỷ lệ và mức lương đóng bảo hiểm quy định của pháp luật hiện hành.",
    },
    {
      key: "SAFETY_TRAINING",
      test: /an toàn.*vệ sinh lao động|bảo hộ lao động|đào tạo.*bồi dưỡng/i,
      citation: "Điểm h, k Khoản 1 Điều 21 Bộ luật Lao động 2019",
      reason: "Chưa có điều khoản về trang bị bảo hộ / an toàn vệ sinh lao động và đào tạo, nâng cao trình độ kỹ năng nghề.",
      suggested_text: "An toàn vệ sinh lao động & Đào tạo: Công ty đảm bảo điều kiện làm việc an toàn, vệ sinh lao động và tạo điều kiện cho Người lao động tham gia đào tạo, bồi dưỡng nâng cao trình độ chuyên môn theo kế hoạch của Công ty.",
    },
  ];

  for (const check of mandatoryChecks) {
    if (!check.test.test(plainText)) {
      issues.push({
        id: makeIssueId(`RULE-ART21-${check.key}`, issues.length + 1),
        source: "RULE",
        type: "MISSING",
        severity: "MEDIUM",
        exact_quote: "",
        law_citation: check.citation,
        reason: check.reason,
        suggested_text: check.suggested_text,
      });
    }
  }

  return issues;
};

// ==================== LAYER 2: GEMINI SEMANTIC AUDIT ====================
const AUDIT_SYSTEM_PROMPT = `Bạn là Chuyên gia Pháp chế Lao động Việt Nam cao cấp.
NHIỆM VỤ: Rà soát nội dung văn bản Hợp đồng lao động (đã ẩn danh PII) và chỉ ra các điều khoản SAI LUẬT, LỎNG LẺO/MÂU THUẪN, hoặc THIẾU ĐIỀU KHOẢN BẮT BUỘC.

NGUYÊN TẮC KHÓA CHẶT:
1. CHỈ đối chiếu theo Bộ luật Lao động 2019 (Luật số 45/2019/QH14), Nghị định 145/2020/NĐ-CP và các văn bản hướng dẫn hiện hành của Việt Nam.
2. TUYỆT ĐỐI KHÔNG suy diễn, KHÔNG bịa đặt số Điều/Khoản luật. Nếu không chắc chắn 100% căn cứ pháp lý, không đưa ra cảnh báo.
3. Chú ý phát hiện các sai phạm phổ biến:
   - Hành vi bị nghiêm cấm (Điều 17 BLLĐ 2019): giữ bản chính giấy tờ tùy thân/văn bằng, yêu cầu đặt cọc tiền/tài sản bảo đảm thực hiện HĐLĐ.
   - Kỷ luật trái luật (Điều 127 BLLĐ 2019): phạt tiền, cắt lương thay cho xử lý kỷ luật lao động.
   - Điều khoản chấm dứt HĐLĐ / thời gian báo trước sai Điều 35, Điều 36 BLLĐ 2019.
   - Điều khoản làm thêm giờ / nghỉ phép / lương thử việc / khấu trừ lương (Điều 102) trái luật hoặc gây mâu thuẫn nội bộ.
   - Thiếu điều khoản bảo vệ quyền lợi hợp pháp của người lao động hoặc điều khoản nâng bậc, nâng lương (Điểm e Khoản 1 Điều 21 BLLĐ 2019).
4. QUY TẮC VỀ exact_quote:
   - Với type = "REWRITE": exact_quote PHẢI là chuỗi trích dẫn NGUYÊN VĂN (copy chính xác từng chữ, dài từ 15 đến 200 ký tự) có mặt trong văn bản hợp đồng được cung cấp, KHÔNG thay đổi dấu câu hay viết tắt, và KHÔNG chứa chuỗi [CCCD_HIDDEN]/[PHONE_HIDDEN]/[EMAIL_HIDDEN]/[ADDRESS_HIDDEN] nếu có thể chọn đoạn điều khoản nguyên văn.
   - Với type = "MISSING": exact_quote PHẢI là chuỗi rỗng "".
5. Tối đa 8 lỗi quan trọng nhất, rõ ràng, thực tế, không trùng lặp với danh sách lỗi Lớp 1 đã phát hiện.`;

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    issues: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          type: { type: Type.STRING, enum: ["REWRITE", "MISSING"] },
          severity: { type: Type.STRING, enum: ["HIGH", "MEDIUM"] },
          exact_quote: { type: Type.STRING },
          law_citation: { type: Type.STRING },
          reason: { type: Type.STRING },
          suggested_text: { type: Type.STRING },
        },
        required: [
          "type",
          "severity",
          "exact_quote",
          "law_citation",
          "reason",
          "suggested_text",
        ],
      },
    },
  },
  required: ["issues"],
};

const getGeminiClient = () => {
  const apiKey = String(process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;
  const useVertex =
    String(process.env.GEMINI_USE_VERTEXAI || "").toLowerCase() === "true";
  return new GoogleGenAI(useVertex ? { vertexai: true, apiKey } : { apiKey });
};

const withTimeout = (promise, ms, label = "AI request timeout") => {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(label)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
};

const runGeminiSemanticAudit = async (maskedText, ruleIssues, opts = {}) => {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      issues: [],
      warning: "Chưa cấu hình GEMINI_API_KEY, hệ thống chỉ chạy Lớp 1 (Rule luật cứng).",
      model: null,
    };
  }

  const timeoutMs = Math.max(5000, Number(opts?.timeoutMs || 45000));
  const ruleSummary = ruleIssues.length
    ? ruleIssues
        .map((r, i) => `${i + 1}. [${r.law_citation}] ${r.reason}`)
        .join("\n")
    : "Chưa phát hiện lỗi từ Lớp 1.";

  const userPrompt = `DANH SÁCH LỖI ĐÃ BẮT TỪ LỚP 1 (không lặp lại các lỗi này):
${ruleSummary}

NỘI DUNG HỢP ĐỒNG LAO ĐỘNG (ĐÃ ẨN DANH PII):
---
${maskedText.slice(0, 24000)}
---

Hãy rà soát ngữ nghĩa theo Bộ luật Lao động 2019 và trả về JSON đúng schema.`;

  const candidates = [
    ...new Set([process.env.GEMINI_MODEL || DEFAULT_MODEL, ...FALLBACK_MODELS].filter(Boolean)),
  ];

  let lastError = null;
  for (const model of candidates) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: userPrompt,
          config: {
            systemInstruction: AUDIT_SYSTEM_PROMPT,
            temperature: 0.1,
            responseMimeType: "application/json",
            responseSchema: RESPONSE_SCHEMA,
          },
        }),
        timeoutMs,
        `Gemini (${model}) quá thời gian chờ (${Math.round(timeoutMs / 1000)}s)`,
      );
      const text = response?.text || "{}";
      const parsed = parseJson(text, { issues: [] });
      const rawList = Array.isArray(parsed?.issues) ? parsed.issues : [];
      const issues = rawList
        .filter((item) => item && item.reason && item.law_citation && item.suggested_text)
        .map((item, idx) => {
          const type = item.type === "MISSING" ? "MISSING" : "REWRITE";
          const severity = item.severity === "HIGH" ? "HIGH" : "MEDIUM";
          return {
            id: makeIssueId("AI", idx + 1),
            source: "AI",
            type,
            severity,
            exact_quote: type === "MISSING" ? "" : String(item.exact_quote || "").trim(),
            law_citation: String(item.law_citation || "").trim(),
            reason: String(item.reason || "").trim(),
            suggested_text: String(item.suggested_text || "").trim(),
          };
        });
      return { issues, warning: null, model };
    } catch (error) {
      lastError = error;
      const status = Number(error?.status || error?.statusCode);
      const msg = String(error?.message || "").toLowerCase();
      if (
        status === 404 ||
        status === 429 ||
        status === 503 ||
        msg.includes("not found") ||
        msg.includes("not supported") ||
        msg.includes("unavailable") ||
        msg.includes("overloaded") ||
        msg.includes("quá thời gian chờ")
      ) {
        continue;
      }
      break;
    }
  }

  return {
    issues: [],
    warning: `Gemini AI tạm thời không phản hồi (${lastError?.message || "Lỗi kết nối AI"}). Kết quả hiện hiển thị từ Lớp 1 (Rule luật cứng).`,
    model: null,
  };
};

const summarizeIssues = (issues = []) => {
  const highCount = issues.filter((i) => i.severity === "HIGH").length;
  const mediumCount = issues.filter((i) => i.severity !== "HIGH").length;
  return {
    total_issues: issues.length,
    high_count: highCount,
    medium_count: mediumCount,
  };
};

// ==================== PUBLIC SERVICE METHODS ====================
export const listAuditContracts = async (user, query = {}) => {
  await ensureContractAuditSchema();
  const keyword = String(query.keyword || "").trim();
  const params = [];
  const where = ["c.status <> 'CANCELLED'"];
  if (keyword) {
    where.push(
      "(c.contract_code LIKE ? OR e.employee_code LIKE ? OR e.full_name LIKE ? OR c.contract_type LIKE ?)",
    );
    const like = `%${keyword}%`;
    params.push(like, like, like, like);
  }
  const [rows] = await db.query(
    `SELECT c.id, c.contract_code, c.contract_type, c.status,
            DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
            c.signed_salary,
            e.id AS employee_id, e.employee_code, e.full_name,
            COALESCE(d.department_name, d.name) AS department_name,
            COALESCE(p.position_name, p.name, p.title) AS position_name,
            car.applied_count,
            car.workflow_status,
            car.new_contract_code,
            DATE_FORMAT(car.updated_at, '%Y-%m-%d %H:%i:%s') AS last_audited_at
       FROM contracts c
       INNER JOIN employees e ON e.id = c.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
       LEFT JOIN contract_audit_revisions car ON car.contract_id = c.id
      WHERE ${where.join(" AND ")}
      ORDER BY c.id DESC
      LIMIT 300`,
    params,
  );
  return { contracts: rows };
};

export const getAuditContractDetail = async (user, contractId) => {
  await ensureContractAuditSchema();
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) {
    return { badRequest: "Mã hợp đồng không hợp lệ" };
  }

  const [[contract]] = await db.query(
    `SELECT c.id, c.contract_code, c.contract_type, c.status,
            DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
            c.signed_salary, c.insurance_salary, c.note,
            e.id AS employee_id, e.employee_code, e.full_name,
            e.base_salary, e.citizen_id, e.phone, e.email, e.bank_account, e.address,
            COALESCE(d.department_name, d.name) AS department_name,
            COALESCE(p.position_name, p.name, p.title) AS position_name
       FROM contracts c
       INNER JOIN employees e ON e.id = c.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
      WHERE c.id = ? LIMIT 1`,
    [id],
  );
  if (!contract) return { notFound: true };

  const exported = await generateContractExportFile(user, id, "html");
  if (exported?.notFound) return { notFound: true };
  if (exported?.forbidden) return { forbidden: true };

  const originalHtml = extractBodyHtml(exported.buffer.toString("utf8"));
  const [[revision]] = await db.query(
    `SELECT original_html, edited_html, audit_result_json, dismissed_issues_json,
            changes_json, applied_count, workflow_status,
            DATE_FORMAT(sent_to_employee_at, '%Y-%m-%d %H:%i:%s') AS sent_to_employee_at,
            employee_decision, employee_reject_reason,
            DATE_FORMAT(employee_responded_at, '%Y-%m-%d %H:%i:%s') AS employee_responded_at,
            employee_signature_data,
            director_signed_by,
            DATE_FORMAT(director_signed_at, '%Y-%m-%d %H:%i:%s') AS director_signed_at,
            director_signature_data,
            new_contract_id, new_contract_code,
            DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
       FROM contract_audit_revisions
      WHERE contract_id = ? LIMIT 1`,
    [id],
  );

  return {
    contract: {
      id: contract.id,
      contract_code: contract.contract_code,
      contract_type: contract.contract_type,
      status: contract.status,
      start_date: contract.start_date,
      end_date: contract.end_date,
      signed_salary: Number(contract.signed_salary || 0),
      employee_id: contract.employee_id,
      employee_code: contract.employee_code,
      full_name: contract.full_name,
      department_name: contract.department_name,
      position_name: contract.position_name,
    },
    original_html: revision?.original_html || originalHtml,
    html: revision?.edited_html || originalHtml,
    has_saved_revision: Boolean(revision?.edited_html),
    applied_count: Number(revision?.applied_count || 0),
    last_saved_at: revision?.updated_at || null,
    audit_result: parseJson(revision?.audit_result_json, null),
    dismissed_issues: parseJson(revision?.dismissed_issues_json, {}),
    workflow: {
      status: revision?.workflow_status || "DRAFT",
      changes: parseJson(revision?.changes_json, []),
      sent_to_employee_at: revision?.sent_to_employee_at || null,
      employee_decision: revision?.employee_decision || null,
      employee_reject_reason: revision?.employee_reject_reason || null,
      employee_responded_at: revision?.employee_responded_at || null,
      employee_signature_data: revision?.employee_signature_data || null,
      director_signed_at: revision?.director_signed_at || null,
      director_signature_data: revision?.director_signature_data || null,
      new_contract_id: revision?.new_contract_id || null,
      new_contract_code: revision?.new_contract_code || null,
    },
  };
};

export const scanContractAudit = async (user, contractId, payload = {}) => {
  await ensureContractAuditSchema();
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) {
    return { badRequest: "Mã hợp đồng không hợp lệ" };
  }

  const [[row]] = await db.query(
    `SELECT c.id, c.contract_code, c.contract_type, c.status,
            DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
            c.signed_salary, c.insurance_salary, c.note,
            e.id AS employee_id, e.employee_code, e.full_name,
            e.base_salary, e.citizen_id, e.phone, e.email, e.bank_account, e.address,
            COALESCE(d.department_name, d.name) AS department_name,
            COALESCE(p.position_name, p.name, p.title) AS position_name
       FROM contracts c
       INNER JOIN employees e ON e.id = c.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
      WHERE c.id = ? LIMIT 1`,
    [id],
  );
  if (!row) return { notFound: true };

  let currentHtml = String(payload.html || "").trim();
  if (!currentHtml) {
    const detail = await getAuditContractDetail(user, id);
    if (detail.notFound || detail.forbidden) return detail;
    currentHtml = detail.html;
  }

  const plainText = stripHtmlToText(currentHtml);

  // Layer 1: Hard Law Rules (BLLĐ 2019)
  const ruleIssues = await runHardLawRules(row, row, plainText);

  // Layer 2: PII Masking + Gemini Semantic Audit
  const maskedText = maskPiiForAudit(plainText, row);
  const aiResult = await runGeminiSemanticAudit(maskedText, ruleIssues);

  const issues = [...ruleIssues, ...aiResult.issues];
  const summary = summarizeIssues(issues);

  const auditResult = {
    summary,
    issues,
    meta: {
      contract_id: id,
      contract_code: row.contract_code,
      scanned_at: new Date().toISOString(),
      rule_count: ruleIssues.length,
      ai_count: aiResult.issues.length,
      ai_model: aiResult.model,
      ai_warning: aiResult.warning,
      pii_masked: true,
    },
  };

  await db.query(
    `INSERT INTO contract_audit_revisions (contract_id, audit_result_json, updated_by)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE
       audit_result_json = VALUES(audit_result_json),
       updated_by = VALUES(updated_by),
       updated_at = NOW()`,
    [id, JSON.stringify(auditResult), user?.user_id || null],
  );

  return auditResult;
};

export const saveContractAuditRevision = async (user, contractId, payload = {}) => {
  await ensureContractAuditSchema();
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) {
    return { badRequest: "Mã hợp đồng không hợp lệ" };
  }
  const editedHtml = String(payload.edited_html || "").trim();
  if (!editedHtml) {
    return { badRequest: "Nội dung hợp đồng sau chỉnh sửa không được để trống" };
  }

  const [[exists]] = await db.query(
    "SELECT id, contract_code FROM contracts WHERE id = ? LIMIT 1",
    [id],
  );
  if (!exists) return { notFound: true };

  const appliedCount = Math.max(0, Number(payload.applied_count || 0));
  const auditJson = payload.audit_result ? JSON.stringify(payload.audit_result) : null;
  const dismissedJson = payload.dismissed_issues
    ? JSON.stringify(payload.dismissed_issues)
    : JSON.stringify({});

  await db.query(
    `INSERT INTO contract_audit_revisions
       (contract_id, edited_html, audit_result_json, dismissed_issues_json, applied_count, updated_by)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       edited_html = VALUES(edited_html),
       audit_result_json = COALESCE(VALUES(audit_result_json), audit_result_json),
       dismissed_issues_json = VALUES(dismissed_issues_json),
       applied_count = VALUES(applied_count),
       updated_by = VALUES(updated_by),
       updated_at = NOW()`,
    [id, editedHtml, auditJson, dismissedJson, appliedCount, user?.user_id || null],
  );

  return {
    contract_id: id,
    contract_code: exists.contract_code,
    applied_count: appliedCount,
    saved_at: new Date().toISOString(),
  };
};

// ==================== BATCH SCAN (ALL OR BY CONTRACT TYPE) ====================
export const scanBatchContractAudit = async (user, payload = {}) => {
  await ensureContractAuditSchema();
  const rawType = String(payload.contract_type || "ALL").trim().toUpperCase();
  const mode =
    String(payload.mode || "RULE_ONLY").trim().toUpperCase() === "RULE_AND_AI"
      ? "RULE_AND_AI"
      : "RULE_ONLY";
  const maxLimit = mode === "RULE_AND_AI" ? 10 : 300;
  const limit = Math.min(maxLimit, Math.max(1, Number(payload.limit || maxLimit)));

  const where = ["c.status <> 'CANCELLED'"];
  const params = [];
  if (rawType && rawType !== "ALL") {
    where.push("UPPER(c.contract_type) = ?");
    params.push(rawType);
  }

  const [rows] = await db.query(
    `SELECT c.id, c.contract_code, c.contract_type, c.status,
            DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
            c.signed_salary, c.insurance_salary, c.note,
            e.id AS employee_id, e.employee_code, e.full_name,
            e.base_salary, e.citizen_id, e.phone, e.email, e.bank_account, e.address,
            COALESCE(d.department_name, d.name) AS department_name,
            COALESCE(p.position_name, p.name, p.title) AS position_name,
            car.edited_html
       FROM contracts c
       INNER JOIN employees e ON e.id = c.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
       LEFT JOIN contract_audit_revisions car ON car.contract_id = c.id
      WHERE ${where.join(" AND ")}
      ORDER BY c.id DESC
      LIMIT ?`,
    [...params, limit],
  );

  // Pre-fetch fixed-term history counts per employee in 1 query for speed
  const empIds = [...new Set(rows.map((r) => Number(r.employee_id)).filter(Boolean))];
  const fixedCountsByEmp = new Map();
  if (empIds.length) {
    const [histRows] = await db.query(
      `SELECT employee_id, contract_type
         FROM contracts
        WHERE employee_id IN (?) AND status <> 'CANCELLED'
        ORDER BY employee_id ASC, start_date ASC, id ASC`,
      [empIds],
    );
    const curMap = new Map();
    for (const h of histRows) {
      const eid = Number(h.employee_id);
      const t = String(h.contract_type || "").toUpperCase();
      if (t.startsWith("FIXED_TERM")) {
        const next = (curMap.get(eid) || 0) + 1;
        curMap.set(eid, next);
        if (next > (fixedCountsByEmp.get(eid) || 0)) {
          fixedCountsByEmp.set(eid, next);
        }
      } else if (t === "INDEFINITE") {
        curMap.set(eid, 0);
      }
    }
  }

  // In RULE_ONLY mode, cache 1 rendered template text per distinct contract_type
  // to avoid running hundreds of redundant export DB queries over remote MySQL.
  const templateTextByType = new Map();
  if (mode === "RULE_ONLY") {
    const sampleByType = new Map();
    for (const r of rows) {
      if (r.edited_html) continue;
      const tKey = String(r.contract_type || "UNKNOWN").toUpperCase();
      if (!sampleByType.has(tKey)) sampleByType.set(tKey, r.id);
    }
    await Promise.all(
      [...sampleByType.entries()].map(async ([tKey, sampleId]) => {
        try {
          const exported = await generateContractExportFile(user, sampleId, "html");
          if (exported?.buffer) {
            templateTextByType.set(tKey, stripHtmlToText(exported.buffer.toString("utf8")));
          }
        } catch {
          templateTextByType.set(tKey, "");
        }
      }),
    );
  }

  const flagged = [];
  let aiWarnings = 0;
  const BATCH_SIZE = mode === "RULE_AND_AI" ? 3 : 25;

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const chunkResults = await Promise.all(
      chunk.map(async (row) => {
        try {
          let plainText = "";
          if (row.edited_html) {
            plainText = stripHtmlToText(row.edited_html);
          } else if (mode === "RULE_ONLY") {
            const tKey = String(row.contract_type || "UNKNOWN").toUpperCase();
            plainText = `${templateTextByType.get(tKey) || ""}\n${row.note || ""}`;
          } else {
            const exported = await generateContractExportFile(user, row.id, "html");
            if (!exported?.buffer) return null;
            plainText = stripHtmlToText(exported.buffer.toString("utf8"));
          }

          const precomputedFixed = fixedCountsByEmp.get(Number(row.employee_id)) || 0;
          const ruleIssues = await runHardLawRules(row, row, plainText, {
            precomputedMaxConsecutiveFixed: precomputedFixed,
          });
          let issues = [...ruleIssues];
          let aiWarning = null;
          if (mode === "RULE_AND_AI") {
            const maskedText = maskPiiForAudit(plainText, row);
            const aiRes = await runGeminiSemanticAudit(maskedText, ruleIssues, {
              timeoutMs: 18000,
            });
            issues = [...ruleIssues, ...aiRes.issues];
            aiWarning = aiRes.warning;
            if (aiWarning) aiWarnings += 1;
          }
          if (!issues.length) return null;
          const summary = summarizeIssues(issues);
          return {
            id: row.id,
            contract_code: row.contract_code,
            contract_type: row.contract_type,
            status: row.status,
            start_date: row.start_date,
            end_date: row.end_date,
            employee_code: row.employee_code,
            full_name: row.full_name,
            department_name: row.department_name || "—",
            total_issues: summary.total_issues,
            high_count: summary.high_count,
            medium_count: summary.medium_count,
            rule_count: ruleIssues.length,
            ai_count: issues.length - ruleIssues.length,
            top_citations: [...new Set(issues.map((x) => x.law_citation))].slice(0, 3),
            ai_warning: aiWarning,
          };
        } catch {
          return null;
        }
      }),
    );
    for (const item of chunkResults) {
      if (item) flagged.push(item);
    }
  }

  flagged.sort(
    (a, b) =>
      b.high_count - a.high_count ||
      b.total_issues - a.total_issues ||
      b.id - a.id,
  );

  return {
    contract_type: rawType,
    mode,
    scanned_count: rows.length,
    flagged_count: flagged.length,
    clean_count: Math.max(0, rows.length - flagged.length),
    ai_warnings_count: aiWarnings,
    flagged_contracts: flagged,
    scanned_at: new Date().toISOString(),
  };
};

// ==================== WORKFLOW: HR -> EMPLOYEE -> DIRECTOR -> NEW CONTRACT ====================
const resolveRoleUserIds = async (connection, roles = []) => {
  if (!roles.length) return [];
  const [rows] = await connection.query(
    `SELECT id FROM users WHERE is_active = 1 AND UPPER(role_id) IN (?)`,
    [roles.map((r) => String(r).toUpperCase())],
  );
  return rows.map((r) => Number(r.id)).filter(Boolean);
};

const resolveEmployeeUserId = async (connection, employeeId) => {
  const [[u]] = await connection.query(
    "SELECT id FROM users WHERE employee_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1",
    [Number(employeeId)],
  );
  return u ? Number(u.id) : null;
};

const safeNotify = async (connection, userIds, data) => {
  try {
    if (!userIds.length) return [];
    const created = await notifyUsers(connection, userIds, data);
    return Array.isArray(created) ? created : [];
  } catch (err) {
    console.warn("[contract-audit] notification failed:", err?.message || err);
    return [];
  }
};

const publishManySafe = (rows = []) => {
  for (const row of rows) {
    try {
      if (row) publishNotificationRow(row);
    } catch {
      // ignore realtime publish failure
    }
  }
};

const makeRevisedContractCode = async (connection, baseCode) => {
  const cleanBase = String(baseCode || "HD").replace(/-S\d+$/i, "").slice(0, 60);
  for (let seq = 1; seq <= 30; seq += 1) {
    const candidate = `${cleanBase}-S${seq}`;
    const [exists] = await connection.query(
      "SELECT id FROM contracts WHERE contract_code = ? LIMIT 1",
      [candidate],
    );
    if (!exists.length) return candidate;
  }
  return `${cleanBase}-S${Date.now().toString().slice(-4)}`;
};

export const sendAuditProposalToEmployee = async (user, contractId, payload = {}) => {
  await ensureContractAuditSchema();
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) {
    return { badRequest: "Mã hợp đồng không hợp lệ" };
  }
  const editedHtml = String(payload.edited_html || "").trim();
  const changes = Array.isArray(payload.changes) ? payload.changes : [];
  if (!editedHtml) {
    return { badRequest: "Vui lòng áp dụng ít nhất 1 chỉnh sửa trước khi gửi nhân viên." };
  }
  if (!changes.length) {
    return { badRequest: "Chưa có thay đổi nào được áp dụng để gửi nhân viên xác nhận." };
  }

  const [[contract]] = await db.query(
    `SELECT c.id, c.contract_code, c.employee_id, c.status,
            e.employee_code, e.full_name
       FROM contracts c
       INNER JOIN employees e ON e.id = c.employee_id
      WHERE c.id = ? LIMIT 1`,
    [id],
  );
  if (!contract) return { notFound: true };
  if (String(contract.status || "").toUpperCase() === "TERMINATED") {
    return { badRequest: "Hợp đồng này đã chấm dứt / vô hiệu, không thể gửi sửa đổi." };
  }

  let originalHtml = String(payload.original_html || "").trim();
  if (!originalHtml) {
    const exported = await generateContractExportFile(user, id, "html");
    if (exported?.buffer) originalHtml = extractBodyHtml(exported.buffer.toString("utf8"));
  }

  const appliedCount = Math.max(changes.length, Number(payload.applied_count || 0));
  const auditJson = payload.audit_result ? JSON.stringify(payload.audit_result) : null;
  const dismissedJson = payload.dismissed_issues
    ? JSON.stringify(payload.dismissed_issues)
    : JSON.stringify({});

  const connection = await db.getConnection();
  let notifications = [];
  try {
    await connection.beginTransaction();
    await connection.query(
      `INSERT INTO contract_audit_revisions
         (contract_id, original_html, edited_html, audit_result_json, dismissed_issues_json,
          changes_json, applied_count, workflow_status, sent_to_employee_at, sent_by_user_id,
          employee_decision, employee_reject_reason, employee_responded_at,
          employee_signature_data, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_EMPLOYEE', NOW(), ?, NULL, NULL, NULL, NULL, ?)
       ON DUPLICATE KEY UPDATE
         original_html = COALESCE(original_html, VALUES(original_html)),
         edited_html = VALUES(edited_html),
         audit_result_json = COALESCE(VALUES(audit_result_json), audit_result_json),
         dismissed_issues_json = VALUES(dismissed_issues_json),
         changes_json = VALUES(changes_json),
         applied_count = VALUES(applied_count),
         workflow_status = 'PENDING_EMPLOYEE',
         sent_to_employee_at = NOW(),
         sent_by_user_id = VALUES(sent_by_user_id),
         employee_decision = NULL,
         employee_reject_reason = NULL,
         employee_responded_at = NULL,
         employee_signature_data = NULL,
         updated_by = VALUES(updated_by),
         updated_at = NOW()`,
      [
        id,
        originalHtml || null,
        editedHtml,
        auditJson,
        dismissedJson,
        JSON.stringify(changes),
        appliedCount,
        user?.user_id || null,
        user?.user_id || null,
      ],
    );

    const empUserId = await resolveEmployeeUserId(connection, contract.employee_id);
    if (empUserId) {
      const changePreview = changes
        .slice(0, 2)
        .map((c) => c.law_citation || c.reason)
        .filter(Boolean)
        .join("; ");
      notifications = await safeNotify(connection, [empUserId], {
        type: "CONTRACT_AUDIT_EMPLOYEE_REVIEW",
        title: `Yêu cầu xác nhận sửa đổi hợp đồng ${contract.contract_code}`,
        message: `Phòng Nhân sự đã rà soát & đề xuất ${changes.length} nội dung điều chỉnh cho hợp đồng ${contract.contract_code} (${changePreview}). Vui lòng xem chi tiết thay đổi và xác nhận đồng ý ký hoặc gửi lý do không đồng ý.`,
        priority: "HIGH",
        display_mode: "TOAST_STICKY",
        require_action: 1,
        action_label: "Xem & Xác nhận thay đổi",
        action_url: "#/ho-so-ca-nhan",
        target_type: "CONTRACT_AUDIT",
        target_id: id,
        dedupe_key: `CONTRACT_AUDIT_EMP_REVIEW:${id}:${Date.now()}`,
        payload: {
          contract_id: id,
          contract_code: contract.contract_code,
          changes_count: changes.length,
        },
      });
    }

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  publishManySafe(notifications);
  return {
    contract_id: id,
    contract_code: contract.contract_code,
    workflow_status: "PENDING_EMPLOYEE",
    changes_count: changes.length,
    employee_name: contract.full_name,
    employee_code: contract.employee_code,
  };
};

export const listMyAuditProposals = async (user) => {
  await ensureContractAuditSchema();
  const employeeId = Number(user?.employee_id || 0);
  if (!employeeId) return { proposals: [] };

  const [rows] = await db.query(
    `SELECT car.contract_id, car.edited_html, car.changes_json, car.applied_count,
            car.workflow_status,
            DATE_FORMAT(car.sent_to_employee_at, '%Y-%m-%d %H:%i:%s') AS sent_to_employee_at,
            car.employee_decision, car.employee_reject_reason,
            DATE_FORMAT(car.employee_responded_at, '%Y-%m-%d %H:%i:%s') AS employee_responded_at,
            car.employee_signature_data,
            DATE_FORMAT(car.director_signed_at, '%Y-%m-%d %H:%i:%s') AS director_signed_at,
            car.director_signature_data,
            car.new_contract_id, car.new_contract_code,
            c.contract_code, c.contract_type, c.status AS contract_status,
            DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
            c.signed_salary,
            e.employee_code, e.full_name
       FROM contract_audit_revisions car
       INNER JOIN contracts c ON c.id = car.contract_id
       INNER JOIN employees e ON e.id = c.employee_id
      WHERE c.employee_id = ?
        AND car.workflow_status IN ('PENDING_EMPLOYEE', 'EMPLOYEE_REJECTED', 'PENDING_DIRECTOR', 'COMPLETED')
      ORDER BY car.updated_at DESC`,
    [employeeId],
  );

  return {
    proposals: rows.map((r) => ({
      ...r,
      signed_salary: Number(r.signed_salary || 0),
      changes: parseJson(r.changes_json, []),
    })),
  };
};

export const respondToAuditProposalAsEmployee = async (user, contractId, payload = {}) => {
  await ensureContractAuditSchema();
  const id = Number(contractId);
  const employeeId = Number(user?.employee_id || 0);
  if (!Number.isInteger(id) || id <= 0) return { badRequest: "Mã hợp đồng không hợp lệ" };
  if (!employeeId) return { forbidden: "Không xác định được nhân viên từ phiên đăng nhập" };

  const decision = String(payload.decision || "").trim().toUpperCase();
  if (!["AGREE", "REJECT"].includes(decision)) {
    return { badRequest: "Quyết định không hợp lệ (chỉ nhận AGREE hoặc REJECT)" };
  }
  const rejectReason = String(payload.reason || "").trim();
  const signatureData = String(payload.signature_data || "").trim();

  if (decision === "REJECT" && !rejectReason) {
    return { badRequest: "Vui lòng nhập lý do không đồng ý để Phòng Nhân sự chỉnh sửa lại." };
  }
  if (decision === "AGREE" && !signatureData.startsWith("data:image/")) {
    return { badRequest: "Vui lòng ký chữ ký điện tử để xác nhận đồng ý hợp đồng mới." };
  }

  const connection = await db.getConnection();
  let notifications = [];
  let resultData = null;

  try {
    await connection.beginTransaction();
    const [[row]] = await connection.query(
      `SELECT car.*, c.contract_code, c.employee_id, e.employee_code, e.full_name
         FROM contract_audit_revisions car
         INNER JOIN contracts c ON c.id = car.contract_id
         INNER JOIN employees e ON e.id = c.employee_id
        WHERE car.contract_id = ? FOR UPDATE`,
      [id],
    );
    if (!row) {
      await connection.rollback();
      return { notFound: true };
    }
    if (Number(row.employee_id) !== employeeId) {
      await connection.rollback();
      return { forbidden: "Bạn chỉ được phản hồi đề xuất sửa đổi hợp đồng của chính mình." };
    }
    if (row.workflow_status !== "PENDING_EMPLOYEE") {
      await connection.rollback();
      return { badRequest: "Đề xuất này không còn ở trạng thái chờ nhân viên phản hồi." };
    }

    if (decision === "REJECT") {
      // Revert edited_html back to original_html and clear applied_ids
      const auditObj = parseJson(row.audit_result_json, null);
      if (auditObj && typeof auditObj === "object") {
        auditObj.applied_ids = [];
      }
      await connection.query(
        `UPDATE contract_audit_revisions
            SET edited_html = COALESCE(original_html, edited_html),
                audit_result_json = ?,
                applied_count = 0,
                workflow_status = 'EMPLOYEE_REJECTED',
                employee_decision = 'REJECTED',
                employee_reject_reason = ?,
                employee_responded_at = NOW(),
                employee_signature_data = NULL,
                updated_at = NOW()
          WHERE contract_id = ?`,
        [auditObj ? JSON.stringify(auditObj) : row.audit_result_json, rejectReason, id],
      );

      const hrIds = await resolveRoleUserIds(connection, ["HR_ADMIN", "SUPER_ADMIN"]);
      notifications = await safeNotify(connection, hrIds, {
        type: "CONTRACT_AUDIT_EMPLOYEE_REJECTED",
        title: `Nhân viên không đồng ý sửa đổi HĐ ${row.contract_code}`,
        message: `${row.full_name} (${row.employee_code}) không đồng ý thay đổi hợp đồng ${row.contract_code}. Lý do: "${rejectReason}". Nội dung hợp đồng đã được khôi phục về bản gốc để HR chỉnh sửa lại.`,
        priority: "HIGH",
        display_mode: "TOAST_STICKY",
        require_action: 1,
        action_label: "Mở & Chỉnh sửa lại",
        action_url: `#/contract-audit?contractId=${id}`,
        target_type: "CONTRACT_AUDIT",
        target_id: id,
        dedupe_key: `CONTRACT_AUDIT_EMP_REJECT:${id}:${Date.now()}`,
        payload: { contract_id: id, contract_code: row.contract_code, reason: rejectReason },
      });

      resultData = {
        contract_id: id,
        contract_code: row.contract_code,
        workflow_status: "EMPLOYEE_REJECTED",
        reverted_to_original: true,
        reason: rejectReason,
      };
    } else {
      // AGREE: save employee signature & route to Director
      await connection.query(
        `UPDATE contract_audit_revisions
            SET workflow_status = 'PENDING_DIRECTOR',
                employee_decision = 'AGREED',
                employee_reject_reason = NULL,
                employee_responded_at = NOW(),
                employee_signature_data = ?,
                updated_at = NOW()
          WHERE contract_id = ?`,
        [signatureData, id],
      );

      const directorIds = await resolveRoleUserIds(connection, ["DIRECTOR", "SUPER_ADMIN"]);
      notifications = await safeNotify(connection, directorIds, {
        type: "CONTRACT_AUDIT_DIRECTOR_SIGN",
        title: `Chờ Giám đốc ký hợp đồng mới thay thế ${row.contract_code}`,
        message: `${row.full_name} (${row.employee_code}) đã đồng ý và ký xác nhận các điều chỉnh cho hợp đồng ${row.contract_code}. Vui lòng duyệt & ký chốt để ban hành hợp đồng mới (hợp đồng cũ sẽ tự động vô hiệu).`,
        priority: "HIGH",
        display_mode: "TOAST_STICKY",
        require_action: 1,
        action_label: "Xem & Ký duyệt",
        action_url: `#/contract-audit?contractId=${id}`,
        target_type: "CONTRACT_AUDIT",
        target_id: id,
        dedupe_key: `CONTRACT_AUDIT_DIR_SIGN:${id}:${Date.now()}`,
        payload: { contract_id: id, contract_code: row.contract_code },
      });

      resultData = {
        contract_id: id,
        contract_code: row.contract_code,
        workflow_status: "PENDING_DIRECTOR",
      };
    }

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  publishManySafe(notifications);
  return resultData;
};

export const directorSignAuditProposal = async (user, contractId, payload = {}) => {
  await ensureContractAuditSchema();
  const role = String(user?.role_id || "").trim().toUpperCase();
  if (!["DIRECTOR", "SUPER_ADMIN"].includes(role)) {
    return { forbidden: "Chỉ Giám đốc hoặc Quản trị viên mới có quyền ký ban hành hợp đồng mới." };
  }
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) return { badRequest: "Mã hợp đồng không hợp lệ" };

  const signatureData = String(payload.signature_data || "").trim();
  if (!signatureData.startsWith("data:image/")) {
    return { badRequest: "Vui lòng ký chữ ký điện tử Giám đốc trước khi phê duyệt." };
  }

  const connection = await db.getConnection();
  let notifications = [];
  let resultData = null;

  try {
    await connection.beginTransaction();
    const [[rev]] = await connection.query(
      `SELECT car.*, c.contract_code, c.employee_id, c.contract_type,
              DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
              c.signed_salary, c.insurance_salary, c.note AS old_note,
              e.employee_code, e.full_name
         FROM contract_audit_revisions car
         INNER JOIN contracts c ON c.id = car.contract_id
         INNER JOIN employees e ON e.id = c.employee_id
        WHERE car.contract_id = ? FOR UPDATE`,
      [id],
    );
    if (!rev) {
      await connection.rollback();
      return { notFound: true };
    }
    if (rev.workflow_status !== "PENDING_DIRECTOR") {
      await connection.rollback();
      return { badRequest: "Hồ sơ này chưa được nhân viên ký đồng ý hoặc đã hoàn tất." };
    }

    const newContractCode = await makeRevisedContractCode(connection, rev.contract_code);
    const directorName =
      String(user?.full_name || user?.username || "Giám đốc").trim();
    const directorEmpId = Number(user?.employee_id || 0) || null;

    // Inspect available columns on `contracts` so insert/update is 100% schema-safe
    const [contractCols] = await connection.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contracts'`,
    );
    const colSet = new Set(contractCols.map((c) => String(c.COLUMN_NAME).toLowerCase()));

    const insertCols = [
      "contract_code",
      "employee_id",
      "contract_type",
      "start_date",
      "end_date",
      "signed_salary",
      "insurance_salary",
      "status",
      "note",
    ];
    const insertVals = [
      newContractCode,
      Number(rev.employee_id),
      rev.contract_type,
      rev.start_date,
      rev.end_date || null,
      Number(rev.signed_salary || 0),
      rev.insurance_salary !== null && rev.insurance_salary !== undefined
        ? Number(rev.insurance_salary)
        : null,
      "ACTIVE",
      `Hợp đồng mới ban hành sau rà soát AI (thay thế ${rev.contract_code}, đã có chữ ký Nhân viên & Giám đốc).`,
    ];

    const optionalInsert = [
      ["approval_status", "SIGNED"],
      ["previous_contract_id", id],
      ["employee_signed_at", rev.employee_responded_at || new Date()],
      ["signed_by_employee_id", Number(rev.employee_id)],
      ["signed_by_employee_name", rev.full_name],
      ["director_signed_at", new Date()],
      ["signed_at", new Date()],
      ["signed_by_director_id", directorEmpId],
      ["signed_by_director_name", directorName],
      ["signed_by", directorEmpId],
    ];
    for (const [col, val] of optionalInsert) {
      if (colSet.has(col)) {
        insertCols.push(col);
        insertVals.push(val);
      }
    }

    const [insRes] = await connection.query(
      `INSERT INTO contracts (${insertCols.join(", ")})
       VALUES (${insertCols.map(() => "?").join(", ")})`,
      insertVals,
    );
    const newContractId = Number(insRes.insertId);

    // Invalidate / supersede old contract
    const oldUpdates = ["status = 'TERMINATED'"];
    const oldParams = [];
    if (colSet.has("is_superseded")) oldUpdates.push("is_superseded = 1");
    if (colSet.has("superseded_at")) oldUpdates.push("superseded_at = NOW()");
    if (colSet.has("renewed_to_contract_id")) {
      oldUpdates.push("renewed_to_contract_id = ?");
      oldParams.push(newContractId);
    }
    if (colSet.has("renewed_to_contract_code")) {
      oldUpdates.push("renewed_to_contract_code = ?");
      oldParams.push(newContractCode);
    }
    oldUpdates.push("note = ?");
    oldParams.push(
      `${rev.old_note ? `${rev.old_note} | ` : ""}Đã vô hiệu, thay thế bởi hợp đồng mới ${newContractCode} sau rà soát AI.`,
    );
    oldParams.push(id);
    await connection.query(
      `UPDATE contracts SET ${oldUpdates.join(", ")} WHERE id = ?`,
      oldParams,
    );

    // Append dual-signature block into final HTML for visual archival
    const signedBlockHtml = `
      <div class="ca-signed-seal" style="margin-top:24px;padding:16px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;">
        <div style="font-weight:700;font-size:13px;color:#0f172a;margin-bottom:10px;text-transform:uppercase;">
          Xác nhận ký điện tử — Hợp đồng mới ${newContractCode} (Thay thế ${rev.contract_code})
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;text-align:center;">
          <div>
            <div style="font-weight:700;font-size:12px;">NGƯỜI LAO ĐỘNG (BÊN B)</div>
            <img src="${rev.employee_signature_data}" alt="Chữ ký nhân viên" style="max-height:72px;margin:8px auto;display:block;" />
            <div style="font-size:12px;font-weight:600;">${rev.full_name}</div>
          </div>
          <div>
            <div style="font-weight:700;font-size:12px;">ĐẠI DIỆN CÔNG TY (BÊN A)</div>
            <img src="${signatureData}" alt="Chữ ký Giám đốc" style="max-height:72px;margin:8px auto;display:block;" />
            <div style="font-size:12px;font-weight:600;">${directorName}</div>
          </div>
        </div>
      </div>`;
    const finalHtml = `${rev.edited_html || ""}\n${signedBlockHtml}`;

    await connection.query(
      `UPDATE contract_audit_revisions
          SET edited_html = ?,
              workflow_status = 'COMPLETED',
              director_signed_by = ?,
              director_signed_at = NOW(),
              director_signature_data = ?,
              new_contract_id = ?,
              new_contract_code = ?,
              updated_by = ?,
              updated_at = NOW()
        WHERE contract_id = ?`,
      [
        finalHtml,
        user?.user_id || null,
        signatureData,
        newContractId,
        newContractCode,
        user?.user_id || null,
        id,
      ],
    );

    // Notify Employee + HR
    const empUserId = await resolveEmployeeUserId(connection, rev.employee_id);
    const hrIds = await resolveRoleUserIds(connection, ["HR_ADMIN", "SUPER_ADMIN"]);
    const targetIds = [...new Set([...(empUserId ? [empUserId] : []), ...hrIds])];
    notifications = await safeNotify(connection, targetIds, {
      type: "CONTRACT_AUDIT_COMPLETED",
      title: `Ban hành hợp đồng mới ${newContractCode} (Thay thế ${rev.contract_code})`,
      message: `Giám đốc ${directorName} đã ký duyệt hợp đồng mới ${newContractCode} cho ${rev.full_name} (${rev.employee_code}). Hợp đồng mới đã có hiệu lực và hợp đồng cũ ${rev.contract_code} đã chuyển sang vô hiệu.`,
      priority: "HIGH",
      display_mode: "TOAST_STICKY",
      require_action: 0,
      action_label: "Xem hợp đồng",
      action_url: "#/hop-dong",
      target_type: "CONTRACT",
      target_id: newContractId,
      dedupe_key: `CONTRACT_AUDIT_DONE:${newContractId}`,
      payload: {
        old_contract_id: id,
        old_contract_code: rev.contract_code,
        new_contract_id: newContractId,
        new_contract_code: newContractCode,
      },
    });

    resultData = {
      old_contract_id: id,
      old_contract_code: rev.contract_code,
      old_contract_status: "TERMINATED",
      new_contract_id: newContractId,
      new_contract_code: newContractCode,
      new_contract_status: "ACTIVE",
      workflow_status: "COMPLETED",
    };

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  publishManySafe(notifications);
  return resultData;
};
