import { GoogleGenAI, Type } from "@google/genai";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];

const getModelName = () => process.env.GEMINI_MODEL || DEFAULT_MODEL;

const getAIClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !String(apiKey).trim()) {
    throw new Error("Thiếu cấu hình GEMINI_API_KEY");
  }
  const useVertex =
    String(process.env.GEMINI_USE_VERTEXAI || "").toLowerCase() === "true";
  return new GoogleGenAI(useVertex ? { vertexai: true, apiKey } : { apiKey });
};

const isModelNotFoundError = (error) => {
  const status = Number(error?.status || error?.statusCode);
  const msg = String(error?.message || "").toLowerCase();
  return status === 404 || msg.includes("not found") || msg.includes("no longer available");
};

const isQuotaOrToolError = (error) => {
  const status = Number(error?.status || error?.statusCode);
  const msg = String(error?.message || "").toLowerCase();
  return (
    status === 429 ||
    status === 403 ||
    msg.includes("quota") ||
    msg.includes("resource_exhausted") ||
    msg.includes("search")
  );
};

const generateWithModelFallback = async (ai, { contents, config }) => {
  const candidates = [
    ...new Set([getModelName(), ...FALLBACK_MODELS].filter(Boolean)),
  ];
  let lastError;
  for (const model of candidates) {
    try {
      return await ai.models.generateContent({ model, contents, config });
    } catch (error) {
      lastError = error;
      if (isModelNotFoundError(error)) {
        continue;
      }
      throw error;
    }
  }
  throw lastError;
};

export const maskPiiText = (input) => {
  if (input === null || input === undefined) return null;
  let text = String(input);
  if (!text.trim()) return null;

  // Mask email
  text = text.replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    "[MASKED_EMAIL]",
  );
  // Mask số điện thoại VN (+84 / 84 / 0 theo sau 9-10 chữ số, có thể có dấu chấm/gạch/khoảng trắng)
  text = text.replace(
    /(?:\+?84|0)(?:[\s.-]?\d){9,10}\b/g,
    "[MASKED_PHONE]",
  );
  // Mask CCCD/CMND (9 hoặc 12 chữ số liên tiếp)
  text = text.replace(/\b\d{12}\b/g, "[MASKED_ID]");
  text = text.replace(/\b\d{9}\b/g, "[MASKED_ID]");
  // Mask số tài khoản ngân hàng khi xuất hiện gần từ khóa TK/STK/tài khoản
  text = text.replace(
    /(?:stk|số\s*tài\s*khoản|tài\s*khoản|tk\s*ngân\s*hàng)\s*[:#-]?\s*\d[\d\s-]{6,18}\d/gi,
    "[MASKED_BANK_ACCOUNT]",
  );

  return text;
};

export const sanitizeContractForAI = (contract) => {
  const startDate = contract.start_date
    ? String(contract.start_date).slice(0, 10)
    : null;
  const endDate = contract.end_date
    ? String(contract.end_date).slice(0, 10)
    : null;
  const effectiveDate = contract.effective_date
    ? String(contract.effective_date).slice(0, 10)
    : null;

  const contractType = contract.contract_type || null;
  const isProbation = String(contractType || "").toUpperCase() === "PROBATION";

  let probationDays = null;
  if (isProbation && startDate && endDate) {
    const startMs = Date.parse(startDate);
    const endMs = Date.parse(endDate);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
      probationDays = Math.round((endMs - startMs) / (1000 * 60 * 60 * 24)) + 1;
    }
  }

  let overdueDays = 0;
  if (endDate) {
    const endMs = Date.parse(endDate);
    const todayIso = new Date().toISOString().slice(0, 10);
    const todayMs = Date.parse(todayIso);
    if (!Number.isNaN(endMs) && todayMs > endMs) {
      overdueDays = Math.floor((todayMs - endMs) / (1000 * 60 * 60 * 24));
    }
  }

  const signedSalary =
    contract.signed_salary !== null && contract.signed_salary !== undefined
      ? Number(contract.signed_salary)
      : null;
  const employeeBaseSalary =
    contract.employee_base_salary !== null &&
    contract.employee_base_salary !== undefined
      ? Number(contract.employee_base_salary)
      : null;
  const insuranceSalary =
    contract.insurance_salary !== null &&
    contract.insurance_salary !== undefined
      ? Number(contract.insurance_salary)
      : contract.employee_insurance_salary !== null &&
          contract.employee_insurance_salary !== undefined
        ? Number(contract.employee_insurance_salary)
        : null;

  return {
    contract_id: Number(contract.id ?? contract.contract_id),
    contract_type: contractType,
    status: contract.status || null,
    start_date: startDate,
    end_date: endDate,
    effective_date: effectiveDate,
    consecutive_fixed_term_count:
      contract.consecutive_fixed_term_count !== undefined
        ? Number(contract.consecutive_fixed_term_count)
        : null,
    total_contracts_count:
      contract.total_contracts_count !== undefined
        ? Number(contract.total_contracts_count)
        : null,
    signed_salary_vnd: Number.isFinite(signedSalary) ? signedSalary : null,
    reference_base_salary_vnd: Number.isFinite(employeeBaseSalary)
      ? employeeBaseSalary
      : null,
    insurance_salary_vnd: Number.isFinite(insuranceSalary)
      ? insuranceSalary
      : null,
    has_social_insurance:
      insuranceSalary !== null ? insuranceSalary > 0 : null,
    insurance_region: contract.insurance_region || null,
    probation_duration_days: probationDays,
    overdue_days_past_end_date: overdueDays,
    payroll_withholding_exempt:
      contract.payroll_withholding_exempt !== null &&
      contract.payroll_withholding_exempt !== undefined
        ? Boolean(Number(contract.payroll_withholding_exempt))
        : null,
    note_masked: maskPiiText(contract.note),
  };
};

const extractGroundingSources = (response) => {
  const chunks =
    response?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const seen = new Set();
  const sources = [];

  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    sources.push({
      title: String(chunk?.web?.title || uri).trim(),
      uri: String(uri).trim(),
    });
  }
  return sources;
};

export const syncLatestVietnamLaborLaw = async () => {
  const ai = getAIClient();
  const model = getModelName();
  const todayStr = new Date().toISOString().slice(0, 10);

  const prompt = `Bạn là chuyên gia Pháp chế Lao động Việt Nam. Hôm nay là ngày ${todayStr}.
Hãy tra cứu Google Search và tổng hợp CHÍNH XÁC bộ quy chuẩn Pháp luật Lao động Việt Nam MỚI NHẤT ĐANG CÓ HIỆU LỰC để làm căn cứ kiểm tra tính hợp pháp của Hợp đồng lao động doanh nghiệp.

BẮT BUỘC bao gồm đầy đủ, chi tiết, có trích dẫn rõ Điều/Khoản/Nghị định/Luật cho 6 nhóm quy định sau:
1. Điều 20 Bộ luật Lao động 2019 (Luật số 45/2019/QH14):
   - Phân loại hợp đồng lao động (xác định thời hạn không quá 36 tháng; không xác định thời hạn).
   - Giới hạn số lần ký hợp đồng lao động xác định thời hạn liên tiếp (chỉ được ký thêm 01 lần -> tối đa 02 lần liên tiếp, sau đó nếu tiếp tục làm việc phải ký HĐLĐ không xác định thời hạn; nêu rõ các trường hợp ngoại lệ).
   - Quy định khi HĐLĐ xác định thời hạn hết hạn mà người lao động vẫn tiếp tục làm việc quá 30 ngày không ký HĐ mới (trở thành HĐLĐ không xác định thời hạn).
2. Điều 25 Bộ luật Lao động 2019 — Thời gian thử việc tối đa:
   - Không quá 180 ngày đối với công việc của người quản lý doanh nghiệp theo Luật Doanh nghiệp.
   - Không quá 60 ngày đối với công việc có chức danh nghề nghiệp cần trình độ chuyên môn, kỹ thuật từ cao đẳng trở lên.
   - Không quá 30 ngày đối với công việc có chức danh nghề nghiệp cần trình độ chuyên môn, kỹ thuật trung cấp, công nhân kỹ thuật, nhân viên nghiệp vụ.
   - Không quá 06 ngày làm việc đối với công việc khác.
   - Chỉ được thử việc 01 lần đối với một công việc; không áp dụng thử việc đối với HĐLĐ có thời hạn dưới 01 tháng.
3. Điều 26 Bộ luật Lao động 2019 — Tiền lương thử việc:
   - Tiền lương trong thời gian thử việc do hai bên thỏa thuận nhưng ít nhất phải bằng 85% mức lương của công việc đó.
4. Nghị định về Mức lương tối thiểu vùng I, II, III, IV MỚI NHẤT đang có hiệu lực tại Việt Nam tính đến ngày ${todayStr}:
   - Nêu rõ số hiệu Nghị định, ngày ban hành, ngày có hiệu lực.
   - Liệt kê chính xác mức lương tối thiểu tháng (VNĐ/tháng) và giờ (VNĐ/giờ) cho từng Vùng I, Vùng II, Vùng III, Vùng IV.
5. Luật Bảo hiểm xã hội 2024 (Luật số 41/2024/QH15) và quy định đóng BHXH bắt buộc:
   - Đối tượng hợp đồng lao động bắt buộc tham gia BHXH (HĐLĐ không xác định thời hạn, HĐLĐ xác định thời hạn từ đủ 01 tháng trở lên...).
   - Căn cứ tiền lương làm cơ sở đóng BHXH bắt buộc (mức sàn không thấp hơn lương tối thiểu vùng / mức tham chiếu theo quy định hiện hành).
6. Điều 17 và Điều 127 Bộ luật Lao động 2019 — Các hành vi và điều khoản bị nghiêm cấm:
   - Giữ bản chính giấy tờ tùy thân, văn bằng, chứng chỉ của người lao động.
   - Yêu cầu người lao động thực hiện biện pháp bảo đảm bằng tiền hoặc tài sản khác cho việc thực hiện HĐLĐ.
   - Buộc người lao động thực hiện HĐLĐ để trả nợ cho người sử dụng lao động.
   - Phạt tiền, cắt lương thay việc xử lý kỷ luật lao động.

Trình bày rõ ràng theo từng mục đánh số, súc tích, chính xác số liệu pháp lý để hệ thống AI đối chiếu trực tiếp với dữ liệu hợp đồng.`;

  let response;
  try {
    response = await generateWithModelFallback(ai, {
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.1,
      },
    });
  } catch (error) {
    if (!isQuotaOrToolError(error)) throw error;
    console.warn(
      "[ComplianceSyncLaw] Google Search grounding không khả dụng trên quota hiện tại, chuyển sang tổng hợp trực tiếp từ Gemini:",
      error?.message || error,
    );
    response = await generateWithModelFallback(ai, {
      contents: prompt,
      config: {
        temperature: 0.1,
      },
    });
  }

  const rulesContent = String(response?.text || "").trim();
  if (!rulesContent) {
    throw new Error("Gemini không trả về nội dung tổng hợp luật lao động");
  }

  const sources = extractGroundingSources(response);
  const versionLabel = `VN-LABOR-${todayStr}`;

  return {
    versionLabel,
    rulesContent,
    sources,
  };
};

const VIOLATION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    violations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          contract_id: { type: Type.INTEGER },
          severity: {
            type: Type.STRING,
            enum: ["HIGH", "MEDIUM", "LOW"],
          },
          violation_title: { type: Type.STRING },
          legal_reference: { type: Type.STRING },
          detail_reason: { type: Type.STRING },
          suggested_fix: { type: Type.STRING },
        },
        required: [
          "contract_id",
          "severity",
          "violation_title",
          "legal_reference",
          "detail_reason",
          "suggested_fix",
        ],
      },
    },
  },
  required: ["violations"],
};

const ALLOWED_SEVERITIES = new Set(["HIGH", "MEDIUM", "LOW"]);

export const scanContractsBatch = async (contracts = [], activeLawContent) => {
  if (!Array.isArray(contracts) || contracts.length === 0) {
    return [];
  }
  if (!activeLawContent || !String(activeLawContent).trim()) {
    throw new Error("Chưa có nội dung quy chuẩn luật lao động đang áp dụng");
  }

  const ai = getAIClient();
  const model = getModelName();
  const todayStr = new Date().toISOString().slice(0, 10);

  const sanitizedBatch = contracts.map(sanitizeContractForAI);
  const validContractIds = new Set(sanitizedBatch.map((c) => c.contract_id));

  const prompt = `Bạn là chuyên gia kiểm toán tuân thủ Pháp luật Lao động Việt Nam. Hôm nay là ngày ${todayStr}.

=== QUY CHUẨN PHÁP LUẬT ĐANG ÁP DỤNG ===
${activeLawContent}
=== HẾT QUY CHUẨN ===

=== DANH SÁCH HỢP ĐỒNG CẦN KIỂM TRA (ĐÃ ẨN DANH PII) ===
${JSON.stringify(sanitizedBatch, null, 2)}
=== HẾT DANH SÁCH ===

QUY TẮC KIỂM TRA BẮT BUỘC (TUÂN THỦ TUYỆT ĐỐI, KHÔNG ĐƯỢC BÁO NHẦM):
1. Chỉ đối chiếu dữ liệu hợp đồng dựa trên QUY CHUẨN PHÁP LUẬT ĐANG ÁP DỤNG ở trên.
2. CHỈ trả về các hợp đồng CÓ VI PHẠM hoặc CẢNH BÁO PHÁP LÝ thực sự rõ ràng. Nếu tất cả hợp đồng đều hợp lệ, trả về {"violations": []}.
3. TUYỆT ĐỐI KHÔNG suy diễn lỗi đối với các trường có giá trị null (ví dụ: nếu insurance_region là null thì KHÔNG tự giả định Vùng I — chỉ báo lỗi dưới lương tối thiểu vùng nếu signed_salary_vnd > 0 và thấp hơn cả mức lương tối thiểu thấp nhất là Vùng IV; nếu reference_base_salary_vnd là null hoặc <= 0 thì không báo lỗi tỷ lệ 85% lương thử việc; nếu insurance_salary_vnd là null thì không tự suy diễn chưa đóng BHXH).
4. KIỂM TRA CHÍNH XÁC TỪNG NGƯỠNG PHÁP LÝ:
   - Số lần ký HĐLĐ xác định thời hạn liên tiếp (Khoản 2 Điều 20 BLLĐ 2019):
     * Lưu ý ý nghĩa trường consecutive_fixed_term_count: đây là TỔNG SỐ hợp đồng xác định thời hạn liên tiếp (ĐÃ BAO GỒM cả hợp đồng hiện tại).
     * consecutive_fixed_term_count = 1 (ký lần đầu) hoặc = 2 (ký lần đầu + ký thêm 01 lần) là HỢP LỆ — TUYỆT ĐỐI KHÔNG báo lỗi.
     * CHỈ báo vi phạm (severity: HIGH) khi hợp đồng thuộc nhóm FIXED_TERM* và consecutive_fixed_term_count >= 3 (đã ký từ 3 hợp đồng xác định thời hạn liên tiếp trở lên).
   - Hợp đồng xác định thời hạn đã quá ngày kết thúc (end_date < ${todayStr}) nhưng status vẫn là ACTIVE / EXPIRING_SOON:
     * Nếu overdue_days_past_end_date > 30: báo vi phạm (severity: HIGH) theo Điểm a Khoản 2 Điều 20 BLLĐ 2019 (đã quá hạn trên 30 ngày, hợp đồng mặc nhiên trở thành HĐLĐ không xác định thời hạn).
     * Nếu 1 <= overdue_days_past_end_date <= 30: báo cảnh báo (severity: MEDIUM) theo Khoản 2 Điều 20 BLLĐ 2019 — tiêu đề ghi rõ "HĐLĐ xác định thời hạn đã hết hạn, sắp quá mốc 30 ngày ký mới" (TUYỆT ĐỐI KHÔNG ghi "quá hạn trên 30 ngày"), nêu rõ đã quá bao nhiêu ngày và còn lại (30 - số ngày quá hạn) ngày để ký hợp đồng mới.
   - Thời gian thử việc (Điều 25 BLLĐ 2019):
     * Chỉ áp dụng với contract_type = PROBATION có probation_duration_days != null.
     * Nếu probation_duration_days > 180 -> severity: HIGH.
     * Nếu 60 < probation_duration_days <= 180 -> severity: MEDIUM (cần xác minh có phải chức danh người quản lý doanh nghiệp theo Luật Doanh nghiệp không).
   - Lương thử việc (Điều 26 BLLĐ 2019):
     * Chỉ áp dụng với contract_type = PROBATION khi cả signed_salary_vnd > 0 và reference_base_salary_vnd > 0.
     * Nếu signed_salary_vnd < 0.85 * reference_base_salary_vnd -> severity: HIGH (nêu rõ số tiền lương thử việc, mức lương chính thức tham chiếu và tỷ lệ % thực tế so với mốc tối thiểu 85%).
   - Lương tối thiểu vùng (Nghị định lương tối thiểu vùng hiện hành):
     * Khi signed_salary_vnd > 0 và thấp hơn mức lương tối thiểu tháng của vùng tương ứng (theo insurance_region; hoặc thấp hơn Vùng IV nếu insurance_region là null) -> severity: HIGH (nêu rõ mức lương ký trên HĐ, vùng áp dụng, mức lương tối thiểu vùng và số tiền chênh lệch).
   - Bảo hiểm xã hội bắt buộc (Luật BHXH 2024):
     * Với HĐLĐ từ đủ 01 tháng trở lên (không phải PROBATION): nếu has_social_insurance === false (insurance_salary_vnd === 0) hoặc insurance_salary_vnd > 0 nhưng thấp hơn mức lương tối thiểu vùng -> severity: HIGH/MEDIUM (nêu rõ mức lương đóng BHXH hiện tại so với quy định).
   - Điều khoản bị nghiêm cấm (Điều 17 và Điều 127 BLLĐ 2019):
     * Nếu note_masked có nội dung giữ bản chính CCCD/bằng cấp, đặt cọc tiền/tài sản, phạt tiền/cắt lương thay kỷ luật, buộc làm việc trả nợ -> severity: HIGH (trích rõ cụm từ vi phạm trong ghi chú).
5. YÊU CẦU TRÌNH BÀY RÕ RÀNG, CHUYÊN NGHIỆP (BẮT BUỘC):
   - TUYỆT ĐỐI KHÔNG xuất hiện tên biến kỹ thuật/JSON như "consecutive_fixed_term_count", "overdue_days_past_end_date", "signed_salary_vnd", "insurance_salary_vnd", "note_masked" trong nội dung trả về.
   - legal_reference: ghi đầy đủ Điểm/Khoản/Điều/tên Luật hoặc số Nghị định (ví dụ: "Điểm a Khoản 2 Điều 20 Bộ luật Lao động 2019").
   - detail_reason: BẮT BUỘC viết đúng 2 dòng rõ ràng bằng tiếng Việt nghiệp vụ nhân sự - pháp chế:
     Thực tế trên hợp đồng: <chỉ rõ số liệu cụ thể của hợp đồng: ngày bắt đầu, ngày kết thúc, số ngày quá hạn/thử việc, mức lương thực tế vs mức chuẩn, số lần ký liên tiếp hoặc nội dung ghi chú vi phạm>.
     Quy định pháp luật: <tóm tắt ngắn gọn, chính xác nội dung điều luật/nghị định được trích dẫn làm căn cứ>.
   - suggested_fix: hướng dẫn hành động cụ thể, thực tế để HR khắc phục ngay.
6. Trả về đúng JSON schema.`;

  const response = await generateWithModelFallback(ai, {
    contents: prompt,
    config: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: VIOLATION_RESPONSE_SCHEMA,
    },
  });

  const rawText = String(response?.text || "").trim();
  if (!rawText) return [];

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Không thể parse JSON từ Gemini: ${err.message}`);
  }

  const list = Array.isArray(parsed?.violations) ? parsed.violations : [];
  return list
    .filter((item) => item && validContractIds.has(Number(item.contract_id)))
    .map((item) => {
      const severityUpper = String(item.severity || "MEDIUM").toUpperCase();
      return {
        contract_id: Number(item.contract_id),
        severity: ALLOWED_SEVERITIES.has(severityUpper)
          ? severityUpper
          : "MEDIUM",
        violation_title: String(item.violation_title || "").trim().slice(0, 255),
        legal_reference: String(item.legal_reference || "").trim().slice(0, 255),
        detail_reason: String(item.detail_reason || "").trim(),
        suggested_fix: String(item.suggested_fix || "").trim(),
      };
    })
    .filter((item) => item.violation_title && item.legal_reference);
};
