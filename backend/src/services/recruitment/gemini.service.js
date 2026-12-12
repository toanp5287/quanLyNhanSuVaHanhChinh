import fs from "node:fs";
import path from "node:path";
import PizZip from "pizzip";
import { GoogleGenAI } from "@google/genai";

const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
const FALLBACK_GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const extractHttpStatus = (error) => {
  const direct = Number(error?.status || error?.statusCode || error?.code || 0);
  if (Number.isInteger(direct) && direct >= 100 && direct <= 599) return direct;
  const msg = String(error?.message || "");
  const match = msg.match(/"code"\s*:\s*(\d{3})|\b(400|401|403|404|429|500|503)\b/);
  if (match) return Number(match[1] || match[2]);
  return 0;
};

const isOverloadOrRateLimitError = (error) => {
  const status = extractHttpStatus(error);
  const msg = String(error?.message || "");
  if (status === 503 || status === 429) return true;
  if (status === 400 || status === 401 || status === 403) return false;
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded/i.test(msg);
};

const getPrioritizedModels = (primaryModel) => {
  const list = [
    primaryModel || DEFAULT_GEMINI_MODEL,
    ...FALLBACK_GEMINI_MODELS,
  ]
    .map((m) => String(m || "").trim())
    .filter(Boolean);
  return [...new Set(list)];
};

export const callGeminiWithRetryAndFallback = async (
  ai,
  primaryModel,
  { contents, config, taskName = "Gemini API" },
) => {
  const models = getPrioritizedModels(primaryModel);
  const maxAttemptsPerModel = 2;
  let lastError = null;

  for (let modelIndex = 0; modelIndex < models.length; modelIndex += 1) {
    const currentModel = models[modelIndex];

    for (let attempt = 1; attempt <= maxAttemptsPerModel; attempt += 1) {
      try {
        const response = await ai.models.generateContent({
          model: currentModel,
          contents,
          config,
        });
        console.log(
          `[Gemini][${taskName}] Thành công với model "${currentModel}" (lần thử ${attempt}/${maxAttemptsPerModel}).`,
        );
        return { response, usedModel: currentModel };
      } catch (error) {
        lastError = error;
        const httpStatus = extractHttpStatus(error);
        const retryable = isOverloadOrRateLimitError(error);

        if (!retryable) {
          console.error(
            `[Gemini][${taskName}] Lỗi không thể retry (HTTP ${httpStatus || "unknown"}) ở model "${currentModel}":`,
            error?.message || error,
          );
          const cleanStatus = httpStatus === 400 || httpStatus === 401 || httpStatus === 403 ? httpStatus : 502;
          throw Object.assign(
            new Error(
              `Lỗi Gemini API (${currentModel}${httpStatus ? ` - HTTP ${httpStatus}` : ""}): ${error?.message || "Yêu cầu không hợp lệ hoặc sai API key"}`,
            ),
            { code: "GEMINI_NON_RETRYABLE_ERROR", status: cleanStatus },
          );
        }

        if (attempt < maxAttemptsPerModel) {
          const waitMs = 2000 * attempt;
          console.warn(
            `[Gemini][${taskName}] Model "${currentModel}" quá tải/giới hạn (HTTP ${httpStatus || "503/429"}) ở lần thử ${attempt}/${maxAttemptsPerModel}. Đợi ${waitMs}ms rồi thử lại...`,
          );
          await sleep(waitMs);
        } else {
          const nextModel = models[modelIndex + 1];
          if (nextModel) {
            console.warn(
              `[Gemini][${taskName}] Hết ${maxAttemptsPerModel} lần thử với model "${currentModel}". Chuyển sang model dự phòng "${nextModel}"...`,
            );
          } else {
            console.error(
              `[Gemini][${taskName}] Tất cả các model (${models.join(", ")}) đều quá tải hoặc vượt giới hạn request.`,
            );
          }
        }
      }
    }
  }

  throw Object.assign(
    new Error(
      `Hệ thống Gemini AI đang quá tải tạm thời trên tất cả các model (${models.join(" -> ")}). Vui lòng thử lại sau ít phút. Chi tiết: ${lastError?.message || "503 UNAVAILABLE"}`,
    ),
    { code: "GEMINI_ALL_MODELS_UNAVAILABLE", status: 503 },
  );
};

const getGeminiClient = () => {
  const apiKey = String(process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw Object.assign(
      new Error("Chưa cấu hình GEMINI_API_KEY trong file .env của backend."),
      { code: "GEMINI_API_KEY_MISSING", status: 503 },
    );
  }
  const model = String(process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  return {
    ai: new GoogleGenAI({ apiKey }),
    model,
  };
};

const stripMarkdownJsonFence = (rawText) => {
  const text = String(rawText || "").trim();
  if (!text) return "";
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return text.slice(firstBrace, lastBrace + 1).trim();
  }
  return text;
};

const safeParseJson = (rawText) => {
  const cleaned = stripMarkdownJsonFence(rawText);
  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
};

const extractTextFromDocxBuffer = (buffer) => {
  try {
    const zip = new PizZip(buffer);
    const docXml = zip.file("word/document.xml")?.asText() || "";
    if (!docXml) return "";
    return docXml
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+\n/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  } catch {
    return "";
  }
};

const normalizeDateIso = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dmy = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, "0");
    const mm = dmy[2].padStart(2, "0");
    const yyyy = dmy[3];
    return `${yyyy}-${mm}-${dd}`;
  }
  return null;
};

const normalizeStringArray = (value, maxItems = 12) => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item ?? "").trim())
    .filter(Boolean)
    .slice(0, maxItems);
};

const buildCvParts = async ({ filePath, mimeType, originalName, cvText }) => {
  const parts = [];
  const ext = path.extname(originalName || filePath || "").toLowerCase();

  if (filePath && fs.existsSync(filePath)) {
    const buffer = await fs.promises.readFile(filePath);
    const resolvedMime = String(mimeType || "").toLowerCase();

    if (
      resolvedMime === "application/pdf" ||
      ext === ".pdf" ||
      resolvedMime.startsWith("image/") ||
      [".png", ".jpg", ".jpeg", ".webp"].includes(ext)
    ) {
      const finalMime =
        resolvedMime ||
        (ext === ".pdf"
          ? "application/pdf"
          : ext === ".png"
            ? "image/png"
            : ext === ".webp"
              ? "image/webp"
              : "image/jpeg");
      parts.push({
        inlineData: {
          mimeType: finalMime,
          data: buffer.toString("base64"),
        },
      });
    } else if (
      ext === ".docx" ||
      resolvedMime ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
      const docxText = extractTextFromDocxBuffer(buffer);
      if (docxText) {
        parts.push({ text: `Nội dung CV trích xuất từ file DOCX:\n${docxText.slice(0, 25000)}` });
      }
    } else {
      const plain = buffer.toString("utf8").slice(0, 25000);
      if (plain.trim()) {
        parts.push({ text: `Nội dung CV:\n${plain}` });
      }
    }
  }

  if (cvText && String(cvText).trim()) {
    parts.push({ text: `Thông tin bổ sung từ ứng viên:\n${String(cvText).trim().slice(0, 10000)}` });
  }

  return parts;
};

export const evaluateCvWithGemini = async ({
  jobPost,
  candidateInfo = {},
  filePath = null,
  mimeType = "",
  originalName = "",
  cvText = "",
}) => {
  const { ai, model } = getGeminiClient();

  const cvParts = await buildCvParts({ filePath, mimeType, originalName, cvText });
  if (!cvParts.length) {
    throw Object.assign(
      new Error("Không có nội dung CV (file hoặc văn bản) để Gemini AI phân tích."),
      { code: "EMPTY_CV_CONTENT", status: 400 },
    );
  }

  const salaryRange =
    jobPost.salary_min || jobPost.salary_max
      ? `${jobPost.salary_min || "Thỏa thuận"} - ${jobPost.salary_max || "Thỏa thuận"} VNĐ`
      : "Thỏa thuận";

  const expectedSalaryLine = candidateInfo.expected_salary
    ? `\n- Mức lương ứng viên mong muốn: ${candidateInfo.expected_salary} VNĐ`
    : "";

  const prompt = `Bạn là chuyên gia Tuyển dụng Nhân sự (HR Tech Recruiter) nghiêm khắc và khách quan tại Việt Nam.

BƯỚC 1 — KIỂM TRA TÀI LIỆU CÓ PHẢI CV HAY KHÔNG (BẮT BUỘC):
Trước tiên, hãy kiểm tra xem file/hình ảnh/văn bản đính kèm có phải là CV / Sơ yếu lý lịch / Hồ sơ ứng tuyển xin việc hay không.
- Tài liệu KHÔNG PHẢI CV bao gồm: hóa đơn, biên lai, hợp đồng, báo cáo tài chính/công việc, ảnh phong cảnh/đồ vật/cá nhân/meme/CCCD đơn thuần, bài tập, đề thi, tài liệu hướng dẫn, sách, văn bản vô nghĩa hoặc không chứa thông tin hồ sơ ứng tuyển.
- Nếu KHÔNG PHẢI CV: lập tức trả về "is_cv": false, nêu rõ loại tài liệu bạn nhìn thấy trong "not_cv_reason" (tiếng Việt), KHÔNG cần chấm điểm (để ai_score = 0, các mảng rỗng).

BƯỚC 2 — NẾU ĐÚNG LÀ CV, HÃY ĐÁNH GIÁ MỨC ĐỘ PHÙ HỢP VÀ CHẤM ĐIỂM NGHIÊM NGẶT THEO THANG 100 ĐIỂM so với Bản mô tả công việc (JD) sau:
- Vị trí tuyển dụng: ${jobPost.title || ""}
- Phòng ban: ${jobPost.department || ""}
- Mức lương dự kiến: ${salaryRange}${expectedSalaryLine}
- Mô tả công việc (JD):
${jobPost.jd_description || ""}

NGUYÊN TẮC CHẤM ĐIỂM NGHIÊM NGẶT (BẮT BUỘC TUÂN THỦ):
- Đánh giá trước 2 cờ điều kiện tiên quyết:
  + "is_domain_match" (true/false): CV có thuộc đúng chuyên môn/lĩnh vực hoặc lĩnh vực trực tiếp liên quan đến vị trí tuyển dụng không? Nếu trái ngành hoàn toàn (ví dụ: tuyển Lập trình viên nhưng CV làm Kế toán/Bán hàng/Hành chính không có kỹ năng & kinh nghiệm chuyên môn liên quan) => BẮT BUỘC là false.
  + "meets_must_have" (true/false): Ứng viên có đáp ứng được các yêu cầu chuyên môn BẮT BUỘC (must-have) cốt lõi trong JD không? Nếu thiếu đa số kỹ năng bắt buộc hoặc chưa có kinh nghiệm cốt lõi theo JD => false.
- TUYỆT ĐỐI KHÔNG chấm "điểm an ủi" cho kỹ năng mềm chung chung hay kinh nghiệm trái ngành không phục vụ vị trí tuyển dụng.
- Nếu is_domain_match = false (trái ngành hoàn toàn): technical_skills tối đa 5/35, experience_projects tối đa 5/30, role_fit tối đa 3/15, education_certs tối đa 3/10; tổng ai_score KHÔNG vượt quá 25/100 và recommendation BẮT BUỘC là "Chưa phù hợp".
- Nếu is_domain_match = true nhưng meets_must_have = false (thiếu yêu cầu cốt lõi): tổng ai_score KHÔNG vượt quá 45/100 và recommendation BẮT BUỘC là "Chưa phù hợp".

RUBRIC CHẤM ĐIỂM CHI TIẾT (tổng đúng bằng 100 điểm):
1. technical_skills (0–35 điểm):
   - 0–5: Trái ngành hoàn toàn hoặc hầu như không có kỹ năng chuyên môn khớp JD.
   - 6–14: Chỉ có kiến thức cơ bản/rất ít kỹ năng khớp (<35% yêu cầu chuyên môn trong JD).
   - 15–24: Khớp một phần quan trọng (40–70% yêu cầu JD), còn thiếu một số kỹ năng chính.
   - 25–31: Khớp hầu hết kỹ năng bắt buộc (>75%).
   - 32–35: Khớp đầy đủ kỹ năng bắt buộc và nhiều kỹ năng ưu tiên.
2. experience_projects (0–30 điểm):
   - 0–5: Không có kinh nghiệm/dự án liên quan trực tiếp đến vị trí (kinh nghiệm trái ngành KHÔNG được tính điểm cao).
   - 6–12: Mới chỉ có đồ án/thực tập hoặc <1 năm kinh nghiệm liên quan.
   - 13–20: Có kinh nghiệm liên quan ở mức trung bình, đáp ứng một phần yêu cầu số năm/quy mô.
   - 21–26: Đạt yêu cầu số năm kinh nghiệm và có dự án thực tế rõ ràng.
   - 27–30: Vượt yêu cầu, có thành tích đo lường được nổi bật.
3. role_fit (0–15 điểm):
   - 0–3: Trái ngành / sai định hướng / sai cấp bậc hoàn toàn.
   - 4–7: Liên quan gián tiếp, cần đào tạo lại nhiều.
   - 8–11: Phù hợp khá tốt với vai trò và cấp bậc.
   - 12–15: Rất khớp vai trò, cấp bậc và định hướng nghề nghiệp.
4. education_certs (0–10 điểm):
   - Chỉ cho 7–10 điểm khi học vấn, chứng chỉ, ngoại ngữ PHÙ HỢP với yêu cầu JD. Nếu bằng cấp trái ngành và không hỗ trợ vị trí, tối đa 3/10.
5. presentation_clarity (0–10 điểm):
   - Cách trình bày CV, bố cục rõ ràng, có số liệu minh chứng cụ thể (0–10).

YÊU CẦU TRẢ VỀ DUY NHẤT 1 OBJECT JSON HỢP LỆ (không kèm markdown, không giải thích ngoài JSON) theo đúng schema sau:
{
  "is_cv": true,
  "not_cv_reason": "",
  "is_domain_match": true,
  "meets_must_have": true,
  "full_name": "Họ tên ứng viên đọc được từ CV (hoặc rỗng nếu không thấy)",
  "phone": "Số điện thoại đọc được từ CV (hoặc rỗng)",
  "email": "Email đọc được từ CV (hoặc rỗng)",
  "ai_score": 0,
  "recommendation": "Rất phù hợp | Phù hợp - Nên phỏng vấn | Cân nhắc thêm | Chưa phù hợp",
  "score_breakdown": {
    "technical_skills": { "score": 0, "max": 35, "comment": "Phân tích chi tiết kỹ năng khớp/thiếu so với JD" },
    "experience_projects": { "score": 0, "max": 30, "comment": "Phân tích chi tiết kinh nghiệm và dự án thực tế liên quan" },
    "role_fit": { "score": 0, "max": 15, "comment": "Đánh giá mức độ phù hợp vai trò/cấp bậc" },
    "education_certs": { "score": 0, "max": 10, "comment": "Đánh giá học vấn, chứng chỉ, ngoại ngữ liên quan JD" },
    "presentation_clarity": { "score": 0, "max": 10, "comment": "Đánh giá độ rõ ràng, bố cục và minh chứng trong CV" }
  },
  "strengths": ["Điểm mạnh cụ thể 1 dẫn chứng từ CV", "Điểm mạnh cụ thể 2"],
  "weaknesses": ["Điểm còn thiếu hoặc rủi ro 1 so với JD", "Điểm còn thiếu 2"],
  "ai_summary": "Nhận xét tổng kết chi tiết bằng tiếng Việt (3-5 câu) giải thích rõ lý do chấm mức điểm này",
  "ai_skills": ["Kỹ năng 1", "Kỹ năng 2"],
  "ai_questions": [
    "Câu hỏi phỏng vấn chuyên môn / tình huống 1 sát với CV và JD",
    "Câu hỏi phỏng vấn 2",
    "Câu hỏi phỏng vấn 3",
    "Câu hỏi phỏng vấn 4"
  ]
}

Lưu ý:
- Nếu is_cv = true thì ai_score BẮT BUỘC bằng tổng 5 điểm thành phần trong score_breakdown (số nguyên 0..100).
- Chỉ dựa trên dữ liệu có thật trong CV và JD, không bịa đặt thông tin không có trong CV.`;

  try {
    const { response, usedModel } = await callGeminiWithRetryAndFallback(ai, model, {
      taskName: "evaluateCvWithGemini",
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }, ...cvParts],
        },
      ],
      config: {
        responseMimeType: "application/json",
        temperature: 0,
        topP: 0.1,
        seed: 42,
      },
    });

    const rawText =
      typeof response?.text === "string"
        ? response.text
        : response?.candidates?.[0]?.content?.parts
            ?.map((p) => p.text || "")
            .join("") || "";

    const parsed = safeParseJson(rawText);
    if (!parsed || typeof parsed !== "object") {
      throw Object.assign(
        new Error("Gemini AI trả về định dạng không hợp lệ khi phân tích CV."),
        { code: "GEMINI_INVALID_JSON", status: 502 },
      );
    }

    if (parsed.is_cv === false) {
      const reason = String(parsed.not_cv_reason || "").trim();
      throw Object.assign(
        new Error(
          reason
            ? `File tải lên không phải là CV / hồ sơ ứng tuyển (${reason}). Hệ thống không chấm điểm file này.`
            : "File tải lên không phải là CV / hồ sơ ứng tuyển. Vui lòng chọn đúng file CV của ứng viên.",
        ),
        { code: "NOT_A_CV", status: 422 },
      );
    }

    const clamp = (val, max) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : 0;
    };

    const bd = parsed.score_breakdown && typeof parsed.score_breakdown === "object"
      ? parsed.score_breakdown
      : null;

    let aiScore = clamp(parsed.ai_score, 100);
    const detailLines = [];
    const scoresByKey = {};
    const bdLines = [];
    let hasAnyBreakdown = false;

    if (bd) {
      const criteria = [
        { key: "technical_skills", label: "Kỹ năng chuyên môn & công nghệ", max: 35 },
        { key: "experience_projects", label: "Kinh nghiệm & Dự án thực tế", max: 30 },
        { key: "role_fit", label: "Mức độ phù hợp vai trò", max: 15 },
        { key: "education_certs", label: "Học vấn, chứng chỉ & ngoại ngữ", max: 10 },
        { key: "presentation_clarity", label: "Trình bày CV & độ rõ ràng", max: 10 },
      ];
      let sum = 0;
      for (const c of criteria) {
        const entry = bd[c.key];
        if (entry && typeof entry === "object") {
          hasAnyBreakdown = true;
          const s = clamp(entry.score, c.max);
          scoresByKey[c.key] = s;
          sum += s;
          const comment = String(entry.comment || "").trim();
          bdLines.push(`  • ${c.label}: ${s}/${c.max}${comment ? ` — ${comment}` : ""}`);
        }
      }
      if (hasAnyBreakdown) {
        aiScore = clamp(sum, 100);
      }
    }

    const isDomainMatch = parsed.is_domain_match !== false;
    const meetsMustHave = parsed.meets_must_have !== false;
    const techScore = scoresByKey.technical_skills ?? null;
    const expScore = scoresByKey.experience_projects ?? null;
    const roleScore = scoresByKey.role_fit ?? null;

    let capNotice = "";
    if (!isDomainMatch || (techScore !== null && expScore !== null && techScore <= 5 && expScore <= 5)) {
      if (aiScore > 25) {
        aiScore = 25;
        capNotice = "Áp dụng trần điểm ≤ 25/100 do hồ sơ không đúng chuyên môn/lĩnh vực của vị trí tuyển dụng.";
      }
    } else if (!meetsMustHave || (techScore !== null && roleScore !== null && techScore < 12 && roleScore <= 5)) {
      if (aiScore > 45) {
        aiScore = 45;
        capNotice = "Áp dụng trần điểm ≤ 45/100 do hồ sơ chưa đáp ứng yêu cầu chuyên môn cốt lõi (must-have) của JD.";
      }
    }

    const normalizedRecommendation =
      aiScore >= 80
        ? "Rất phù hợp"
        : aiScore >= 65
          ? "Phù hợp - Nên phỏng vấn"
          : aiScore >= 50
            ? "Cân nhắc thêm"
            : "Chưa phù hợp";

    detailLines.push(
      `ĐÁNH GIÁ TỔNG QUAN: ${normalizedRecommendation} · Tổng điểm ${aiScore}/100 (Model: ${usedModel})`,
    );
    if (capNotice) {
      detailLines.push(`LƯU Ý CHẤM ĐIỂM: ${capNotice}`);
    }
    if (hasAnyBreakdown) {
      detailLines.push("BẢNG ĐIỂM CHI TIẾT:");
      detailLines.push(...bdLines);
    }

    const strengths = normalizeStringArray(parsed.strengths, 8);
    if (strengths.length) {
      detailLines.push("ĐIỂM MẠNH NỔI BẬT:");
      strengths.forEach((s) => detailLines.push(`  + ${s}`));
    }

    const weaknesses = normalizeStringArray(parsed.weaknesses, 8);
    if (weaknesses.length) {
      detailLines.push("ĐIỂM CÒN THIẾU / RỦI RO SO VỚI JD:");
      weaknesses.forEach((w) => detailLines.push(`  - ${w}`));
    }

    const summaryText = String(parsed.ai_summary || "").trim();
    if (summaryText) {
      detailLines.push(`NHẬN XÉT TỔNG KẾT:\n${summaryText}`);
    }

    const finalSummary =
      detailLines.join("\n") || summaryText || "Không có tóm tắt từ AI.";

    return {
      model: usedModel,
      extracted_full_name: String(parsed.full_name || "").trim(),
      extracted_phone: String(parsed.phone || "").trim(),
      extracted_email: String(parsed.email || "").trim(),
      ai_score: aiScore,
      ai_summary: finalSummary,
      ai_skills: normalizeStringArray(parsed.ai_skills, 15),
      ai_questions: normalizeStringArray(parsed.ai_questions, 8),
    };
  } catch (error) {
    if (error?.code && error?.status) throw error;
    const msg = error?.message || "Lỗi không xác định khi gọi Gemini API";
    throw Object.assign(
      new Error(`Không thể gọi Gemini AI chấm điểm CV (${model}): ${msg}`),
      { code: "GEMINI_API_ERROR", status: 502 },
    );
  }
};

export const extractCandidateProfileFromCvWithGemini = async ({
  buffer = null,
  mimeType = "",
  originalName = "",
  cvText = "",
}) => {
  const { ai, model } = getGeminiClient();

  const parts = [];
  const ext = path.extname(originalName || "").toLowerCase();
  const resolvedMime = String(mimeType || "").toLowerCase();

  if (buffer && buffer.length) {
    if (
      resolvedMime === "application/pdf" ||
      ext === ".pdf" ||
      resolvedMime.startsWith("image/") ||
      [".png", ".jpg", ".jpeg", ".webp"].includes(ext)
    ) {
      const finalMime =
        resolvedMime ||
        (ext === ".pdf"
          ? "application/pdf"
          : ext === ".png"
            ? "image/png"
            : ext === ".webp"
              ? "image/webp"
              : "image/jpeg");
      parts.push({
        inlineData: {
          mimeType: finalMime,
          data: buffer.toString("base64"),
        },
      });
    } else if (
      ext === ".docx" ||
      resolvedMime ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
      const docxText = extractTextFromDocxBuffer(buffer);
      if (docxText) {
        parts.push({ text: `Nội dung CV trích xuất từ DOCX:\n${docxText.slice(0, 25000)}` });
      }
    } else {
      const plain = buffer.toString("utf8").slice(0, 25000);
      if (plain.trim()) {
        parts.push({ text: `Nội dung CV:\n${plain}` });
      }
    }
  }

  if (cvText && String(cvText).trim()) {
    parts.push({ text: String(cvText).trim().slice(0, 10000) });
  }

  if (!parts.length) {
    throw Object.assign(
      new Error("Không đọc được nội dung từ file CV đã chọn."),
      { code: "EMPTY_CV_CONTENT", status: 400 },
    );
  }

  const prompt = `Bạn là hệ thống kiểm tra và trích xuất thông tin ứng viên từ CV.
BƯỚC 1: Kiểm tra xem file/ảnh/văn bản đính kèm có phải là CV / Sơ yếu lý lịch / Hồ sơ xin việc hay không.
- Nếu KHÔNG PHẢI CV (ví dụ: hóa đơn, hợp đồng, báo cáo, ảnh phong cảnh/meme/CCCD đơn thuần, bài giảng, văn bản vô nghĩa...), trả về "is_cv": false và giải thích ngắn gọn trong "not_cv_reason" (tiếng Việt).
BƯỚC 2: Nếu ĐÚNG LÀ CV, chỉ trích xuất những thông tin CÓ THẬT, xuất hiện rõ ràng trong CV.
TUYỆT ĐỐI KHÔNG tự suy đoán hay bịa đặt dữ liệu; trường nào không tìm thấy trong CV thì trả về chuỗi rỗng "" (hoặc null với expected_salary).

Trả về DUY NHẤT 1 OBJECT JSON hợp lệ theo schema sau:
{
  "is_cv": true,
  "not_cv_reason": "",
  "full_name": "Họ và tên ứng viên (hoặc rỗng)",
  "phone": "Số điện thoại (hoặc rỗng)",
  "email": "Địa chỉ email hợp lệ (hoặc rỗng)",
  "expected_salary": null,
  "available_date": "Ngày có thể nhận việc định dạng YYYY-MM-DD (hoặc rỗng nếu CV không ghi ngày cụ thể)"
}

Lưu ý:
- expected_salary chỉ điền số nguyên VNĐ nếu CV ghi rõ mức lương mong muốn (ví dụ 20000000); nếu không ghi thì để null.
- phone chỉ giữ 1 số điện thoại chính của ứng viên.`;

  try {
    const { response, usedModel } = await callGeminiWithRetryAndFallback(ai, model, {
      taskName: "extractCandidateProfileFromCvWithGemini",
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }, ...parts],
        },
      ],
      config: {
        responseMimeType: "application/json",
        temperature: 0.1,
      },
    });

    const rawText =
      typeof response?.text === "string"
        ? response.text
        : response?.candidates?.[0]?.content?.parts
            ?.map((p) => p.text || "")
            .join("") || "";

    const parsed = safeParseJson(rawText);
    if (!parsed || typeof parsed !== "object") {
      throw Object.assign(
        new Error("Gemini AI trả về định dạng không hợp lệ khi đọc thông tin CV."),
        { code: "GEMINI_INVALID_JSON", status: 502 },
      );
    }

    if (parsed.is_cv === false) {
      const reason = String(parsed.not_cv_reason || "").trim();
      throw Object.assign(
        new Error(
          reason
            ? `File tải lên không phải là CV / hồ sơ ứng tuyển (${reason}). Vui lòng chọn đúng file CV.`
            : "File tải lên không phải là CV / hồ sơ ứng tuyển. Vui lòng chọn đúng file CV.",
        ),
        { code: "NOT_A_CV", status: 422 },
      );
    }

    const rawEmail = String(parsed.email || "").trim();
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : "";
    const rawSalary =
      parsed.expected_salary === null || parsed.expected_salary === undefined || parsed.expected_salary === ""
        ? null
        : Number(String(parsed.expected_salary).replace(/[^\d.]/g, ""));
    const expectedSalary =
      Number.isFinite(rawSalary) && rawSalary > 0 ? Math.round(rawSalary) : null;

    return {
      model: usedModel,
      full_name: String(parsed.full_name || "").trim().slice(0, 255),
      phone: String(parsed.phone || "").trim().slice(0, 30),
      email: email.slice(0, 150),
      expected_salary: expectedSalary,
      available_date: normalizeDateIso(parsed.available_date) || "",
    };
  } catch (error) {
    if (error?.code && error?.status) throw error;
    const msg = error?.message || "Lỗi không xác định khi gọi Gemini API";
    throw Object.assign(
      new Error(`Không thể đọc thông tin CV bằng Gemini AI (${model}): ${msg}`),
      { code: "GEMINI_PARSE_CV_ERROR", status: 502 },
    );
  }
};

export const extractIdCardWithGemini = async ({ images = null, buffer = null, mimeType = "" }) => {
  const { ai, model } = getGeminiClient();

  const imageList = Array.isArray(images) && images.length
    ? images.slice(0, 2)
    : buffer && buffer.length
      ? [{ buffer, mimeType }]
      : [];

  if (!imageList.length) {
    throw Object.assign(
      new Error("Vui lòng chọn 1 hoặc 2 file ảnh CCCD hợp lệ."),
      { code: "EMPTY_IMAGE", status: 400 },
    );
  }

  const imageParts = imageList.map((img) => {
    const resolvedMime = String(img.mimeType || "image/jpeg").toLowerCase();
    if (!resolvedMime.startsWith("image/")) {
      throw Object.assign(
        new Error("Chỉ hỗ trợ file ảnh (JPG, PNG, WEBP) để quét CCCD."),
        { code: "INVALID_IMAGE_TYPE", status: 400 },
      );
    }
    return {
      inlineData: {
        mimeType: resolvedMime,
        data: img.buffer.toString("base64"),
      },
    };
  });

  const prompt = `Bạn là hệ thống OCR chuyên bóc tách Căn cước công dân (CCCD) / Thẻ Căn cước Việt Nam.
Có ${imageParts.length} ảnh CCCD đính kèm (có thể gồm cả mặt trước và mặt sau). Hãy đọc TẤT CẢ các ảnh và kết hợp thông tin từ cả 2 mặt để trích xuất chính xác nhất:
- Từ mặt trước (hoặc nơi xuất hiện): Số CCCD 12 chữ số, Họ và tên, Ngày sinh, Nơi thường trú.
- Từ mặt sau (hoặc nơi xuất hiện): Ngày cấp, Nơi cấp (ví dụ: Cục Cảnh sát quản lý hành chính về trật tự xã hội / Bộ Công an), và Nơi cư trú (đối với thẻ Căn cước mẫu mới 2024 in nơi cư trú ở mặt sau).

Trả về DUY NHẤT 1 OBJECT JSON hợp lệ theo schema sau (nếu trường nào không nhìn thấy rõ trong bất kỳ ảnh nào thì để chuỗi rỗng ""):
{
  "id_card_number": "Số CCCD gồm 12 chữ số (chỉ giữ chữ số)",
  "full_name": "Họ và tên đầy đủ",
  "dob": "Ngày sinh định dạng YYYY-MM-DD (hoặc rỗng)",
  "id_card_issue_date": "Ngày cấp định dạng YYYY-MM-DD (hoặc rỗng)",
  "id_card_place": "Nơi cấp (ví dụ: Cục Cảnh sát QLHC về TTXH hoặc Bộ Công an)",
  "permanent_address": "Nơi thường trú / Nơi cư trú đầy đủ"
}

Không tự bịa dữ liệu nếu không xuất hiện trên ảnh.`;

  try {
    const { response, usedModel } = await callGeminiWithRetryAndFallback(ai, model, {
      taskName: "extractIdCardWithGemini",
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }, ...imageParts],
        },
      ],
      config: {
        responseMimeType: "application/json",
        temperature: 0.1,
      },
    });

    const rawText =
      typeof response?.text === "string"
        ? response.text
        : response?.candidates?.[0]?.content?.parts
            ?.map((p) => p.text || "")
            .join("") || "";

    const parsed = safeParseJson(rawText);
    if (!parsed || typeof parsed !== "object") {
      throw Object.assign(
        new Error("Gemini Vision trả về định dạng không hợp lệ khi bóc tách CCCD."),
        { code: "GEMINI_INVALID_JSON", status: 502 },
      );
    }

    const digitsOnly = String(parsed.id_card_number || "").replace(/\D/g, "");

    return {
      model: usedModel,
      id_card_number: digitsOnly.slice(0, 20),
      full_name: String(parsed.full_name || "").trim(),
      dob: normalizeDateIso(parsed.dob) || "",
      id_card_issue_date: normalizeDateIso(parsed.id_card_issue_date) || "",
      id_card_place: String(parsed.id_card_place || "").trim(),
      permanent_address: String(parsed.permanent_address || "").trim(),
    };
  } catch (error) {
    if (error?.code && error?.status) throw error;
    const msg = error?.message || "Lỗi không xác định khi gọi Gemini Vision";
    throw Object.assign(
      new Error(`Không thể quét CCCD bằng Gemini Vision (${model}): ${msg}`),
      { code: "GEMINI_VISION_ERROR", status: 502 },
    );
  }
};
