import fs from "node:fs";
import path from "node:path";
import { db } from "../../config/database.js";
import {
  ensureEmployeeRelatedDefaults,
  ensureUserAccountForEmployee,
} from "../hired-candidates/hiredCandidates.service.js";
import { evaluateCvWithGemini } from "./gemini.service.js";
import { createMailTransporter, sendInterviewInvitationEmail } from "./mail.service.js";
import { ensureRecruitmentAssetSchema } from "./schema.js";

const JOB_POST_STATUSES = new Set(["draft", "open", "closed"]);
const JOB_POST_STATUS_LABELS = {
  draft: "Bản nháp",
  open: "Đang mở",
  closed: "Đã đóng",
};
const JOB_POST_TRANSITIONS = {
  draft: new Set(["open"]),
  open: new Set(["closed"]),
  closed: new Set(),
};

const CANDIDATE_STATUSES = new Set([
  "new",
  "screening",
  "interviewing",
  "rejected",
  "offered",
  "hired",
  "cancelled",
]);
const CANDIDATE_STATUS_LABELS = {
  new: "Mới nộp",
  screening: "Đang sàng lọc",
  interviewing: "Đang phỏng vấn",
  offered: "Đã Offer",
  hired: "Đã tạo HĐ",
  rejected: "Từ chối",
  cancelled: "Đã hủy",
};
// Chuyển trạng thái thủ công hợp lệ theo quy trình (1 chiều):
// - new -> screening: tự động qua bước Chấm điểm AI
// - screening -> interviewing: tự động qua bước Mời phỏng vấn & gửi email hẹn lịch
// - interviewing -> offered: tự động khi Tạo Offer
// - offered -> hired / rejected / cancelled: tự động qua luồng Offer / Tạo Hợp đồng
const CANDIDATE_MANUAL_TRANSITIONS = {
  new: new Set(["rejected"]),
  screening: new Set(["rejected"]),
  interviewing: new Set(["rejected", "cancelled"]),
  offered: new Set(),
  hired: new Set(),
  rejected: new Set(),
  cancelled: new Set(),
};

const OFFER_STATUSES = new Set(["pending", "accepted", "rejected", "cancelled"]);
const OFFER_STATUS_LABELS = {
  pending: "Chờ xác nhận",
  accepted: "Đã đồng ý",
  rejected: "Từ chối",
  cancelled: "Đã hủy",
};
const OFFER_TRANSITIONS = {
  pending: new Set(["accepted", "rejected", "cancelled"]),
  accepted: new Set(["cancelled"]),
  rejected: new Set(),
  cancelled: new Set(),
};
const CONTRACT_STATUSES = new Set(["waiting", "created"]);

const parseJsonField = (val, fallback = []) => {
  if (val == null) return fallback;
  if (typeof val === "object") return val;
  try {
    const parsed = JSON.parse(val);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
};

const normalizeText = (value) => String(value ?? "").trim();

const parsePositiveInt = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const parseNullableMoney = (value) => {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const normalizeDate = (value) => {
  const raw = normalizeText(value).slice(0, 10);
  if (!raw) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
};

const normalizeDeviceKit = (input) => {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input
      .map((item) => {
        if (typeof item === "string") {
          const name = item.trim();
          return name ? { name, quantity: 1 } : null;
        }
        if (item && typeof item === "object") {
          const name = normalizeText(item.name || item.label || item.device);
          if (!name) return null;
          const qty = Number(item.quantity || 1);
          return {
            name,
            quantity: Number.isFinite(qty) && qty > 0 ? Math.round(qty) : 1,
            note: normalizeText(item.note) || undefined,
          };
        }
        return null;
      })
      .filter(Boolean);
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      return normalizeDeviceKit(parsed);
    } catch {
      return trimmed
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name) => ({ name, quantity: 1 }));
    }
  }
  return [];
};

const mapJobPostRow = (row) => {
  if (!row) return null;
  const headcount = Number(row.headcount || 1);
  const hiredCount = Number(row.hired_count || 0);
  return {
    ...row,
    id: Number(row.id),
    department_id: row.department_id ? Number(row.department_id) : null,
    position_id: row.position_id ? Number(row.position_id) : null,
    headcount,
    hired_count: hiredCount,
    remaining_headcount: Math.max(0, headcount - hiredCount),
    candidates_count: Number(row.candidates_count || 0),
    salary_min: row.salary_min != null ? Number(row.salary_min) : null,
    salary_max: row.salary_max != null ? Number(row.salary_max) : null,
    device_kit_json: parseJsonField(row.device_kit_json, []),
  };
};

const mapCandidateRow = (row) => {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id),
    job_post_id: Number(row.job_post_id),
    expected_salary: row.expected_salary != null ? Number(row.expected_salary) : null,
    ai_score: row.ai_score != null ? Number(row.ai_score) : null,
    ai_skills_json: parseJsonField(row.ai_skills_json, []),
    ai_questions_json: parseJsonField(row.ai_questions_json, []),
    latest_offer_id: row.latest_offer_id ? Number(row.latest_offer_id) : null,
  };
};

const mapOfferRow = (row) => {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id),
    candidate_id: Number(row.candidate_id),
    job_post_id: row.job_post_id ? Number(row.job_post_id) : null,
    department_id: row.department_id ? Number(row.department_id) : null,
    position_id: row.position_id ? Number(row.position_id) : null,
    salary: Number(row.salary || 0),
    contract_id: row.contract_id ? Number(row.contract_id) : null,
    device_kit_json: parseJsonField(row.device_kit_json, []),
  };
};

export const listRecruitmentDepartments = async () => {
  const [rows] = await db.query(
    `SELECT id, COALESCE(name, department_name) AS name
       FROM departments
      ORDER BY COALESCE(name, department_name) ASC, id ASC`,
  );
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name || "").trim() })).filter((r) => r.name);
};

// ==========================================
// 1. JOB POSTS (TIN TUYỂN DỤNG)
// ==========================================

export const listJobPosts = async (query = {}) => {
  await ensureRecruitmentAssetSchema();
  const status = normalizeText(query.status).toLowerCase();
  const search = normalizeText(query.search).slice(0, 150);

  const conditions = [];
  const params = [];

  if (status && JOB_POST_STATUSES.has(status)) {
    conditions.push("jp.status = ?");
    params.push(status);
  }
  if (search) {
    const like = `%${search}%`;
    conditions.push("(jp.title LIKE ? OR jp.department LIKE ?)");
    params.push(like, like);
  }

  const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await db.query(
    `SELECT jp.id, jp.title, jp.department, jp.department_id, jp.position_id,
            jp.headcount, jp.salary_min, jp.salary_max, jp.jd_description,
            jp.device_kit_json, jp.status, jp.created_by,
            DATE_FORMAT(jp.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            DATE_FORMAT(jp.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
            (SELECT COUNT(*) FROM candidates c WHERE c.job_post_id = jp.id) AS candidates_count,
            (SELECT COUNT(*) FROM candidates c WHERE c.job_post_id = jp.id AND c.status = 'hired') AS hired_count
       FROM job_posts jp
      ${whereSql}
      ORDER BY jp.created_at DESC, jp.id DESC`,
    params,
  );
  return rows.map(mapJobPostRow);
};

export const getJobPostById = async (id) => {
  await ensureRecruitmentAssetSchema();
  const jobId = parsePositiveInt(id);
  if (!jobId) return null;
  const [rows] = await db.query(
    `SELECT jp.id, jp.title, jp.department, jp.department_id, jp.position_id,
            jp.headcount, jp.salary_min, jp.salary_max, jp.jd_description,
            jp.device_kit_json, jp.status, jp.created_by,
            DATE_FORMAT(jp.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            DATE_FORMAT(jp.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
            (SELECT COUNT(*) FROM candidates c WHERE c.job_post_id = jp.id) AS candidates_count,
            (SELECT COUNT(*) FROM candidates c WHERE c.job_post_id = jp.id AND c.status = 'hired') AS hired_count
       FROM job_posts jp
      WHERE jp.id = ?
      LIMIT 1`,
    [jobId],
  );
  return mapJobPostRow(rows[0] || null);
};

export const createJobPost = async (user, payload = {}) => {
  await ensureRecruitmentAssetSchema();
  const title = normalizeText(payload.title).slice(0, 255);
  let department = normalizeText(payload.department).slice(0, 150);
  const departmentId = parsePositiveInt(payload.department_id);
  const positionId = parsePositiveInt(payload.position_id);

  if (departmentId && !department) {
    const [dRows] = await db.query("SELECT name FROM departments WHERE id = ? LIMIT 1", [departmentId]);
    department = normalizeText(dRows[0]?.name);
  }

  if (!title) return { error: "Vui lòng nhập tiêu đề / vị trí tuyển dụng." };
  if (!department) return { error: "Vui lòng nhập hoặc chọn phòng ban tuyển dụng." };

  const headcount = parsePositiveInt(payload.headcount) || 1;
  const salaryMin = parseNullableMoney(payload.salary_min);
  const salaryMax = parseNullableMoney(payload.salary_max);
  if (salaryMin !== null && salaryMax !== null && salaryMax < salaryMin) {
    return { error: "Mức lương tối đa phải lớn hơn hoặc bằng mức lương tối thiểu." };
  }

  const jdDescription = normalizeText(payload.jd_description);
  if (!jdDescription) return { error: "Vui lòng nhập mô tả công việc (JD)." };

  const requestedStatus = normalizeText(payload.status).toLowerCase();
  if (requestedStatus === "closed") {
    return { error: "Không thể tạo tin tuyển dụng mới ở trạng thái Đã đóng. Vui lòng chọn Bản nháp hoặc Đang mở." };
  }
  const status = requestedStatus === "draft" ? "draft" : "open";
  const deviceKit = normalizeDeviceKit(payload.device_kit_json ?? payload.device_kit);

  const [ins] = await db.query(
    `INSERT INTO job_posts
       (title, department, department_id, position_id, headcount, salary_min, salary_max,
        jd_description, device_kit_json, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      title,
      department,
      departmentId,
      positionId,
      headcount,
      salaryMin,
      salaryMax,
      jdDescription,
      JSON.stringify(deviceKit),
      status,
      Number(user?.employee_id || user?.user_id) || null,
    ],
  );

  return { data: await getJobPostById(ins.insertId) };
};

export const updateJobPost = async (id, payload = {}) => {
  await ensureRecruitmentAssetSchema();
  const existing = await getJobPostById(id);
  if (!existing) return { notFound: true };

  if (existing.status === "closed") {
    return { error: "Tin tuyển dụng đã đóng, không thể chỉnh sửa." };
  }

  const title = normalizeText(payload.title ?? existing.title).slice(0, 255);
  let department = normalizeText(payload.department ?? existing.department).slice(0, 150);
  const departmentId =
    payload.department_id !== undefined
      ? parsePositiveInt(payload.department_id)
      : existing.department_id;
  const positionId =
    payload.position_id !== undefined
      ? parsePositiveInt(payload.position_id)
      : existing.position_id;

  if (departmentId && !department) {
    const [dRows] = await db.query("SELECT name FROM departments WHERE id = ? LIMIT 1", [departmentId]);
    department = normalizeText(dRows[0]?.name);
  }

  if (!title) return { error: "Tiêu đề tin tuyển dụng không được để trống." };
  if (!department) return { error: "Phòng ban tuyển dụng không được để trống." };

  const headcount = parsePositiveInt(payload.headcount ?? existing.headcount) || 1;
  const salaryMin =
    payload.salary_min !== undefined
      ? parseNullableMoney(payload.salary_min)
      : existing.salary_min;
  const salaryMax =
    payload.salary_max !== undefined
      ? parseNullableMoney(payload.salary_max)
      : existing.salary_max;

  if (salaryMin !== null && salaryMax !== null && salaryMax < salaryMin) {
    return { error: "Mức lương tối đa phải lớn hơn hoặc bằng mức lương tối thiểu." };
  }

  const jdDescription = normalizeText(payload.jd_description ?? existing.jd_description);
  if (!jdDescription) return { error: "Mô tả công việc (JD) không được để trống." };

  // Giữ nguyên trạng thái hiện tại khi cập nhật thông tin tin tuyển dụng.
  // Chuyển trạng thái chỉ đi qua API chuyên biệt theo đúng quy trình (draft -> open -> closed).
  const status = existing.status;
  const deviceKit =
    payload.device_kit_json !== undefined || payload.device_kit !== undefined
      ? normalizeDeviceKit(payload.device_kit_json ?? payload.device_kit)
      : existing.device_kit_json;

  await db.query(
    `UPDATE job_posts
        SET title = ?, department = ?, department_id = ?, position_id = ?,
            headcount = ?, salary_min = ?, salary_max = ?,
            jd_description = ?, device_kit_json = ?, status = ?
      WHERE id = ?`,
    [
      title,
      department,
      departmentId,
      positionId,
      headcount,
      salaryMin,
      salaryMax,
      jdDescription,
      JSON.stringify(deviceKit),
      status,
      existing.id,
    ],
  );

  return { data: await getJobPostById(existing.id) };
};

export const updateJobPostStatus = async (id, status) => {
  await ensureRecruitmentAssetSchema();
  const existing = await getJobPostById(id);
  if (!existing) return { notFound: true };
  const normalized = normalizeText(status).toLowerCase();
  if (!JOB_POST_STATUSES.has(normalized)) {
    return { error: "Trạng thái tin tuyển dụng không hợp lệ (draft | open | closed)." };
  }
  if (normalized === existing.status) {
    return { error: `Tin tuyển dụng hiện đang ở trạng thái "${JOB_POST_STATUS_LABELS[existing.status] || existing.status}".` };
  }
  const allowedNext = JOB_POST_TRANSITIONS[existing.status] || new Set();
  if (!allowedNext.has(normalized)) {
    if (existing.status === "closed") {
      return { error: "Tin tuyển dụng đã đóng, không thể mở lại hoặc chuyển về bản nháp." };
    }
    return {
      error: `Không thể chuyển trạng thái tin tuyển dụng từ "${JOB_POST_STATUS_LABELS[existing.status] || existing.status}" sang "${JOB_POST_STATUS_LABELS[normalized] || normalized}". Quy trình hợp lệ: Bản nháp → Đang mở → Đã đóng.`,
    };
  }
  await db.query("UPDATE job_posts SET status = ? WHERE id = ?", [normalized, existing.id]);
  return { data: await getJobPostById(existing.id) };
};

export const deleteJobPost = async (id) => {
  await ensureRecruitmentAssetSchema();
  const existing = await getJobPostById(id);
  if (!existing) return { notFound: true };

  const [[linked]] = await db.query(
    `SELECT COUNT(*) AS total
       FROM job_offers jo
       INNER JOIN candidates c ON c.id = jo.candidate_id
      WHERE c.job_post_id = ? AND jo.contract_status = 'created'`,
    [existing.id],
  );
  if (Number(linked?.total || 0) > 0) {
    return {
      error: "Không thể xóa tin tuyển dụng đã có ứng viên ký hợp đồng. Vui lòng chuyển sang trạng thái Đóng.",
    };
  }

  await db.query("DELETE FROM job_posts WHERE id = ?", [existing.id]);
  return { deleted: true };
};

// ==========================================
// 2. CANDIDATES & AI SCORING (ỨNG VIÊN)
// ==========================================

export const listCandidates = async (query = {}) => {
  await ensureRecruitmentAssetSchema();
  const jobPostId = parsePositiveInt(query.job_post_id);
  const status = normalizeText(query.status).toLowerCase();
  const search = normalizeText(query.search).slice(0, 150);

  const conditions = [];
  const params = [];

  if (jobPostId) {
    conditions.push("c.job_post_id = ?");
    params.push(jobPostId);
  }
  if (status && CANDIDATE_STATUSES.has(status)) {
    conditions.push("c.status = ?");
    params.push(status);
  }
  if (search) {
    const like = `%${search}%`;
    conditions.push("(c.full_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR jp.title LIKE ?)");
    params.push(like, like, like, like);
  }

  const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await db.query(
    `SELECT c.id, c.job_post_id, c.full_name, c.phone, c.email,
            c.expected_salary, DATE_FORMAT(c.available_date, '%Y-%m-%d') AS available_date,
            c.cv_file_url, c.cv_original_name, c.ai_score, c.ai_summary,
            c.ai_skills_json, c.ai_questions_json, c.status,
            DATE_FORMAT(c.interview_at, '%Y-%m-%d %H:%i') AS interview_at,
            c.interview_mode, c.interview_location, c.interview_interviewer, c.interview_note,
            DATE_FORMAT(c.interview_invited_at, '%Y-%m-%d %H:%i:%s') AS interview_invited_at,
            DATE_FORMAT(c.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            jp.title AS job_title, jp.department AS job_department,
            (SELECT jo.id FROM job_offers jo WHERE jo.candidate_id = c.id ORDER BY jo.id DESC LIMIT 1) AS latest_offer_id,
            (SELECT jo.offer_status FROM job_offers jo WHERE jo.candidate_id = c.id ORDER BY jo.id DESC LIMIT 1) AS latest_offer_status,
            (SELECT jo.contract_status FROM job_offers jo WHERE jo.candidate_id = c.id ORDER BY jo.id DESC LIMIT 1) AS latest_contract_status
       FROM candidates c
       INNER JOIN job_posts jp ON jp.id = c.job_post_id
      ${whereSql}
      ORDER BY COALESCE(c.ai_score, -1) DESC, c.created_at DESC, c.id DESC`,
    params,
  );
  return rows.map(mapCandidateRow);
};

export const getCandidateById = async (id) => {
  await ensureRecruitmentAssetSchema();
  const candidateId = parsePositiveInt(id);
  if (!candidateId) return null;
  const [rows] = await db.query(
    `SELECT c.id, c.job_post_id, c.full_name, c.phone, c.email,
            c.expected_salary, DATE_FORMAT(c.available_date, '%Y-%m-%d') AS available_date,
            c.cv_file_url, c.cv_original_name, c.ai_score, c.ai_summary,
            c.ai_skills_json, c.ai_questions_json, c.status,
            DATE_FORMAT(c.interview_at, '%Y-%m-%d %H:%i') AS interview_at,
            c.interview_mode, c.interview_location, c.interview_interviewer, c.interview_note,
            DATE_FORMAT(c.interview_invited_at, '%Y-%m-%d %H:%i:%s') AS interview_invited_at,
            DATE_FORMAT(c.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            jp.title AS job_title, jp.department AS job_department,
            jp.jd_description, jp.salary_min, jp.salary_max
       FROM candidates c
       INNER JOIN job_posts jp ON jp.id = c.job_post_id
      WHERE c.id = ?
      LIMIT 1`,
    [candidateId],
  );
  return mapCandidateRow(rows[0] || null);
};

export const createCandidate = async (payload = {}, file = null) => {
  await ensureRecruitmentAssetSchema();
  const jobPostId = parsePositiveInt(payload.job_post_id);
  if (!jobPostId) return { error: "Vui lòng chọn tin tuyển dụng." };

  const jobPost = await getJobPostById(jobPostId);
  if (!jobPost) return { error: "Không tìm thấy tin tuyển dụng đã chọn." };
  if (jobPost.status !== "open") {
    return {
      error: `Tin tuyển dụng "${jobPost.title}" hiện đang ở trạng thái "${JOB_POST_STATUS_LABELS[jobPost.status] || jobPost.status}". Chỉ có thể nộp CV vào tin đang mở tuyển.`,
    };
  }

  let fullName = normalizeText(payload.full_name).slice(0, 255);
  let phone = normalizeText(payload.phone).slice(0, 30);
  let email = normalizeText(payload.email).slice(0, 150);
  const expectedSalary = parseNullableMoney(payload.expected_salary);
  const availableDate = normalizeDate(payload.available_date);
  const cvText = normalizeText(payload.cv_text);

  if (!fullName && !file && !cvText) {
    return { error: "Vui lòng nhập họ tên ứng viên hoặc tải lên file CV." };
  }

  const autoEvaluate = String(payload.auto_evaluate ?? "true").toLowerCase() !== "false";
  let aiResult = null;
  let aiWarning = null;

  if (autoEvaluate && (file?.path || cvText)) {
    try {
      aiResult = await evaluateCvWithGemini({
        jobPost,
        candidateInfo: { full_name: fullName, phone, email, expected_salary: expectedSalary },
        filePath: file?.path || null,
        mimeType: file?.mimetype || "",
        originalName: file?.originalname || "",
        cvText,
      });
      if (!fullName && aiResult.extracted_full_name) fullName = aiResult.extracted_full_name.slice(0, 255);
      if (!phone && aiResult.extracted_phone) phone = aiResult.extracted_phone.slice(0, 30);
      if (!email && aiResult.extracted_email) email = aiResult.extracted_email.slice(0, 150);
    } catch (error) {
      if (error?.code === "NOT_A_CV") {
        return { error: error.message, code: "NOT_A_CV", status: 422 };
      }
      aiWarning = error?.message || "Không thể chấm điểm AI tự động, hồ sơ vẫn được lưu.";
    }
  }

  if (!fullName) {
    fullName = file?.originalname
      ? path.parse(file.originalname).name.slice(0, 255)
      : "Ứng viên chưa rõ tên";
  }

  const cvFileUrl = file?.filename ? `/recruitment/cv/${file.filename}` : null;
  const initialStatus = aiResult ? "screening" : "new";

  const [ins] = await db.query(
    `INSERT INTO candidates
       (job_post_id, full_name, phone, email, expected_salary, available_date,
        cv_file_url, cv_original_name, ai_score, ai_summary,
        ai_skills_json, ai_questions_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      jobPostId,
      fullName,
      phone || null,
      email || null,
      expectedSalary,
      availableDate,
      cvFileUrl,
      file?.originalname ? String(file.originalname).slice(0, 255) : null,
      aiResult ? aiResult.ai_score : null,
      aiResult ? aiResult.ai_summary : null,
      aiResult ? JSON.stringify(aiResult.ai_skills) : null,
      aiResult ? JSON.stringify(aiResult.ai_questions) : null,
      initialStatus,
    ],
  );

  return {
    data: await getCandidateById(ins.insertId),
    ai_warning: aiWarning,
  };
};

export const reEvaluateCandidateAi = async (candidateId, extraCvText = "") => {
  await ensureRecruitmentAssetSchema();
  const candidate = await getCandidateById(candidateId);
  if (!candidate) return { notFound: true };

  if (!["new", "screening"].includes(candidate.status)) {
    return {
      error: `Chỉ có thể chấm điểm AI cho ứng viên ở bước "Mới nộp" hoặc "Đang sàng lọc" (hiện tại: "${CANDIDATE_STATUS_LABELS[candidate.status] || candidate.status}").`,
    };
  }

  let filePath = null;
  if (candidate.cv_file_url) {
    const fileName = path.basename(candidate.cv_file_url);
    const resolved = path.resolve(process.cwd(), "uploads", "recruitment", "cv", fileName);
    if (fs.existsSync(resolved)) {
      filePath = resolved;
    }
  }

  if (!filePath && !normalizeText(extraCvText)) {
    return {
      error: "Ứng viên này chưa có file CV lưu trên hệ thống. Vui lòng upload CV hoặc nhập nội dung CV để chấm điểm AI.",
    };
  }

  const aiResult = await evaluateCvWithGemini({
    jobPost: {
      title: candidate.job_title,
      department: candidate.job_department,
      jd_description: candidate.jd_description,
      salary_min: candidate.salary_min,
      salary_max: candidate.salary_max,
    },
    candidateInfo: candidate,
    filePath,
    originalName: candidate.cv_original_name || path.basename(filePath || ""),
    cvText: extraCvText,
  });

  await db.query(
    `UPDATE candidates
        SET ai_score = ?,
            ai_summary = ?,
            ai_skills_json = ?,
            ai_questions_json = ?,
            status = IF(status = 'new', 'screening', status)
      WHERE id = ?`,
    [
      aiResult.ai_score,
      aiResult.ai_summary,
      JSON.stringify(aiResult.ai_skills),
      JSON.stringify(aiResult.ai_questions),
      candidate.id,
    ],
  );

  return { data: await getCandidateById(candidate.id) };
};

export const updateCandidateStatus = async (id, status) => {
  await ensureRecruitmentAssetSchema();
  const candidate = await getCandidateById(id);
  if (!candidate) return { notFound: true };
  const normalized = normalizeText(status).toLowerCase();
  if (!CANDIDATE_STATUSES.has(normalized)) {
    return { error: "Trạng thái ứng viên không hợp lệ." };
  }

  const current = candidate.status;
  if (normalized === current) {
    return { error: `Ứng viên hiện đang ở trạng thái "${CANDIDATE_STATUS_LABELS[current] || current}".` };
  }

  if (["hired", "rejected", "cancelled"].includes(current)) {
    return {
      error: `Hồ sơ ứng viên đã kết thúc quy trình ("${CANDIDATE_STATUS_LABELS[current] || current}"), không thể thay đổi trạng thái.`,
    };
  }

  if (current === "offered") {
    return {
      error: "Ứng viên đang ở giai đoạn Offer. Trạng thái sẽ tự động cập nhật theo kết quả Offer hoặc khi tạo Hợp đồng.",
    };
  }

  if (normalized === "offered") {
    return {
      error: "Không thể tự chuyển sang 'Đã Offer'. Vui lòng thực hiện bước Tạo Offer cho ứng viên ở giai đoạn Phỏng vấn.",
    };
  }

  if (normalized === "hired") {
    return {
      error: "Không thể tự chuyển sang 'Đã tạo HĐ'. Trạng thái sẽ tự động cập nhật khi hoàn tất tạo Hợp đồng.",
    };
  }

  if (current === "new" && normalized === "screening") {
    return {
      error: "Vui lòng thực hiện bước 'Chấm AI' để tự động chuyển ứng viên từ Mới nộp sang Đang sàng lọc.",
    };
  }

  if (normalized === "interviewing") {
    return {
      error: "Vui lòng dùng chức năng 'Mời phỏng vấn' để đặt lịch hẹn cụ thể và gửi email mời phỏng vấn cho ứng viên.",
    };
  }

  const allowedNext = CANDIDATE_MANUAL_TRANSITIONS[current] || new Set();
  if (!allowedNext.has(normalized)) {
    return {
      error: `Không thể chuyển trạng thái ứng viên từ "${CANDIDATE_STATUS_LABELS[current] || current}" sang "${CANDIDATE_STATUS_LABELS[normalized] || normalized}". Vui lòng tuân thủ đúng quy trình tuyển dụng.`,
    };
  }

  await db.query("UPDATE candidates SET status = ? WHERE id = ?", [normalized, candidate.id]);
  return { data: await getCandidateById(candidate.id) };
};

export const inviteCandidateToInterview = async (id, payload = {}) => {
  await ensureRecruitmentAssetSchema();
  const candidate = await getCandidateById(id);
  if (!candidate) return { notFound: true };

  if (candidate.status !== "screening") {
    return {
      error: `Chỉ có thể mời phỏng vấn ứng viên ở bước "Đang sàng lọc" (hiện tại: "${CANDIDATE_STATUS_LABELS[candidate.status] || candidate.status}").`,
    };
  }

  const targetEmail = normalizeText(payload.email || candidate.email).slice(0, 150);
  if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
    return { error: "Vui lòng nhập địa chỉ email hợp lệ của ứng viên để gửi thư mời phỏng vấn." };
  }

  const interviewDate = normalizeDate(payload.interview_date);
  if (!interviewDate) {
    return { error: "Vui lòng chọn ngày hẹn phỏng vấn hợp lệ (YYYY-MM-DD)." };
  }

  const interviewTime = normalizeText(payload.interview_time).slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(interviewTime)) {
    return { error: "Vui lòng chọn giờ hẹn phỏng vấn hợp lệ (HH:mm)." };
  }

  const interviewMode =
    normalizeText(payload.interview_mode).toLowerCase() === "online" ? "online" : "offline";
  const interviewLocation = normalizeText(payload.interview_location).slice(0, 500);
  if (!interviewLocation) {
    return {
      error:
        interviewMode === "online"
          ? "Vui lòng nhập đường dẫn (Link) phỏng vấn trực tuyến."
          : "Vui lòng nhập địa điểm đến phỏng vấn cụ thể.",
    };
  }

  const interviewer = normalizeText(payload.interviewer).slice(0, 255) || null;
  const note = normalizeText(payload.note).slice(0, 2000) || null;

  await sendInterviewInvitationEmail({
    toEmail: targetEmail,
    candidateName: candidate.full_name,
    jobTitle: candidate.job_title,
    department: candidate.job_department,
    interviewDate,
    interviewTime,
    interviewMode,
    interviewLocation,
    interviewer,
    note,
  });

  const interviewAt = `${interviewDate} ${interviewTime}:00`;
  await db.query(
    `UPDATE candidates
        SET status = 'interviewing',
            email = ?,
            interview_at = ?,
            interview_mode = ?,
            interview_location = ?,
            interview_interviewer = ?,
            interview_note = ?,
            interview_invited_at = NOW()
      WHERE id = ?`,
    [
      targetEmail,
      interviewAt,
      interviewMode,
      interviewLocation,
      interviewer,
      note,
      candidate.id,
    ],
  );

  return {
    data: await getCandidateById(candidate.id),
    sent_to: targetEmail,
  };
};

export const bulkInviteCandidatesToInterview = async (payload = {}) => {
  await ensureRecruitmentAssetSchema();

  const minScore = 80;
  const interviewDate = normalizeDate(payload.interview_date);
  if (!interviewDate) {
    return { error: "Vui lòng chọn ngày hẹn phỏng vấn hợp lệ (YYYY-MM-DD)." };
  }

  const interviewTime = normalizeText(payload.interview_time).slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(interviewTime)) {
    return { error: "Vui lòng chọn giờ hẹn phỏng vấn hợp lệ (HH:mm)." };
  }

  const interviewMode =
    normalizeText(payload.interview_mode).toLowerCase() === "online" ? "online" : "offline";
  const interviewLocation = normalizeText(payload.interview_location).slice(0, 500);
  if (!interviewLocation) {
    return {
      error:
        interviewMode === "online"
          ? "Vui lòng nhập đường dẫn (Link) phỏng vấn trực tuyến."
          : "Vui lòng nhập địa điểm đến phỏng vấn cụ thể.",
    };
  }

  const interviewer = normalizeText(payload.interviewer).slice(0, 255) || null;
  const note = normalizeText(payload.note).slice(0, 2000) || null;

  const rawIds = Array.isArray(payload.candidate_ids) ? payload.candidate_ids : [];
  const candidateIds = [...new Set(rawIds.map(parsePositiveInt).filter(Boolean))];
  const jobPostId = parsePositiveInt(payload.job_post_id);
  const mode = normalizeText(payload.mode).toLowerCase() === "saved" ? "saved" : "over80";
  const enforceMinScore = !(
    (mode === "saved" || payload.skip_score_filter === true) &&
    candidateIds.length > 0
  );

  let rows = [];
  if (candidateIds.length > 0) {
    const placeholders = candidateIds.map(() => "?").join(", ");
    const [fetched] = await db.query(
      `SELECT c.id, c.job_post_id, c.full_name, c.email, c.ai_score, c.status,
              jp.title AS job_title, jp.department AS job_department
         FROM candidates c
         INNER JOIN job_posts jp ON jp.id = c.job_post_id
        WHERE c.id IN (${placeholders})
        ORDER BY COALESCE(c.ai_score, -1) DESC, c.id ASC`,
      candidateIds,
    );
    rows = fetched;
  } else {
    const conditions = ["c.status = 'screening'", "c.ai_score > ?"];
    const params = [minScore];
    if (jobPostId) {
      conditions.push("c.job_post_id = ?");
      params.push(jobPostId);
    }
    const [fetched] = await db.query(
      `SELECT c.id, c.job_post_id, c.full_name, c.email, c.ai_score, c.status,
              jp.title AS job_title, jp.department AS job_department
         FROM candidates c
         INNER JOIN job_posts jp ON jp.id = c.job_post_id
        WHERE ${conditions.join(" AND ")}
        ORDER BY c.ai_score DESC, c.id ASC`,
      params,
    );
    rows = fetched;
  }

  if (!rows.length) {
    return {
      error: `Không tìm thấy ứng viên nào ở bước "Đang sàng lọc" có điểm AI trên ${minScore} để gửi email mời phỏng vấn.`,
    };
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const eligible = [];
  const skipped = [];

  for (const row of rows) {
    const id = Number(row.id);
    const fullName = row.full_name || "Ứng viên";
    const email = normalizeText(row.email).slice(0, 150);
    const aiScore = row.ai_score !== null && row.ai_score !== undefined ? Number(row.ai_score) : null;

    if (row.status !== "screening") {
      skipped.push({
        id,
        full_name: fullName,
        email: email || null,
        ai_score: aiScore,
        reason: `Trạng thái hiện tại là "${CANDIDATE_STATUS_LABELS[row.status] || row.status}", không phải "Đang sàng lọc".`,
      });
      continue;
    }

    if (enforceMinScore && (aiScore === null || !Number.isFinite(aiScore) || aiScore <= minScore)) {
      skipped.push({
        id,
        full_name: fullName,
        email: email || null,
        ai_score: aiScore,
        reason: `Điểm AI (${aiScore ?? "chưa chấm"}) không vượt trên ${minScore}.`,
      });
      continue;
    }

    if (!email || !emailRegex.test(email)) {
      skipped.push({
        id,
        full_name: fullName,
        email: email || null,
        ai_score: aiScore,
        reason: "Thiếu hoặc sai định dạng email ứng viên.",
      });
      continue;
    }

    eligible.push({
      id,
      full_name: fullName,
      email,
      ai_score: aiScore,
      job_title: row.job_title,
      job_department: row.job_department,
    });
  }

  if (!eligible.length) {
    return {
      error: enforceMinScore
        ? `Không có ứng viên nào đủ điều kiện gửi email (Đang sàng lọc, điểm AI > ${minScore} và có email hợp lệ).`
        : "Không có ứng viên nào trong danh sách lưu tạm đủ điều kiện gửi email (Đang sàng lọc và có email hợp lệ).",
      skipped,
    };
  }

  const transporter = createMailTransporter();
  const interviewAt = `${interviewDate} ${interviewTime}:00`;
  const sent = [];
  const failed = [];

  for (const cand of eligible) {
    try {
      await sendInterviewInvitationEmail({
        toEmail: cand.email,
        candidateName: cand.full_name,
        jobTitle: cand.job_title,
        department: cand.job_department,
        interviewDate,
        interviewTime,
        interviewMode,
        interviewLocation,
        interviewer,
        note,
        transporter,
      });

      await db.query(
        `UPDATE candidates
            SET status = 'interviewing',
                interview_at = ?,
                interview_mode = ?,
                interview_location = ?,
                interview_interviewer = ?,
                interview_note = ?,
                interview_invited_at = NOW()
          WHERE id = ?`,
        [
          interviewAt,
          interviewMode,
          interviewLocation,
          interviewer,
          note,
          cand.id,
        ],
      );

      sent.push({
        id: cand.id,
        full_name: cand.full_name,
        email: cand.email,
        ai_score: cand.ai_score,
      });
    } catch (error) {
      if (error?.isAuthError) {
        throw error;
      }
      failed.push({
        id: cand.id,
        full_name: cand.full_name,
        email: cand.email,
        ai_score: cand.ai_score,
        reason: error?.message || "Gửi email thất bại.",
      });
    }
  }

  return {
    summary: {
      total: rows.length,
      eligible_count: eligible.length,
      sent_count: sent.length,
      skipped_count: skipped.length,
      failed_count: failed.length,
    },
    sent,
    skipped,
    failed,
  };
};

// ==========================================
// 3. JOB OFFERS & SHORTLISTED CANDIDATES
// ==========================================

const OFFER_SELECT_SQL = `
  SELECT jo.id, jo.candidate_id, jo.salary,
         DATE_FORMAT(jo.start_date, '%Y-%m-%d') AS start_date,
         jo.contract_type, jo.id_card_number,
         DATE_FORMAT(jo.id_card_issue_date, '%Y-%m-%d') AS id_card_issue_date,
         jo.id_card_place, jo.permanent_address, jo.bank_account,
         jo.bank_name, jo.tax_code, jo.offer_status, jo.contract_status,
         DATE_FORMAT(jo.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
         c.full_name, c.phone, c.email, c.ai_score, c.status AS candidate_status,
         jp.id AS job_post_id, jp.title AS position_name, jp.department AS department_name,
         jp.department_id, jp.position_id, jp.device_kit_json,
         (SELECT ct.id FROM contracts ct WHERE ct.offer_id = jo.id ORDER BY ct.id DESC LIMIT 1) AS contract_id,
         (SELECT ct.contract_code FROM contracts ct WHERE ct.offer_id = jo.id ORDER BY ct.id DESC LIMIT 1) AS contract_code
    FROM job_offers jo
    INNER JOIN candidates c ON c.id = jo.candidate_id
    INNER JOIN job_posts jp ON jp.id = c.job_post_id
`;

export const listOffers = async (query = {}) => {
  await ensureRecruitmentAssetSchema();
  const offerStatus = normalizeText(query.offer_status).toLowerCase();
  const contractStatus = normalizeText(query.contract_status).toLowerCase();
  const search = normalizeText(query.search).slice(0, 150);

  const conditions = [];
  const params = [];

  if (offerStatus && OFFER_STATUSES.has(offerStatus)) {
    conditions.push("jo.offer_status = ?");
    params.push(offerStatus);
  }
  if (contractStatus && CONTRACT_STATUSES.has(contractStatus)) {
    conditions.push("jo.contract_status = ?");
    params.push(contractStatus);
  }
  if (search) {
    const like = `%${search}%`;
    conditions.push(
      "(c.full_name LIKE ? OR c.phone LIKE ? OR c.email LIKE ? OR jo.id_card_number LIKE ? OR jp.title LIKE ?)",
    );
    params.push(like, like, like, like, like);
  }

  const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await db.query(
    `${OFFER_SELECT_SQL}
     ${whereSql}
     ORDER BY jo.created_at DESC, jo.id DESC`,
    params,
  );
  return rows.map(mapOfferRow);
};

export const getOfferById = async (id) => {
  await ensureRecruitmentAssetSchema();
  const offerId = parsePositiveInt(id);
  if (!offerId) return null;
  const [rows] = await db.query(`${OFFER_SELECT_SQL} WHERE jo.id = ? LIMIT 1`, [offerId]);
  return mapOfferRow(rows[0] || null);
};

export const createOrUpdateOffer = async (user, payload = {}, existingOfferId = null) => {
  await ensureRecruitmentAssetSchema();

  const candidateId = parsePositiveInt(payload.candidate_id);
  let targetOffer = existingOfferId ? await getOfferById(existingOfferId) : null;
  if (existingOfferId && !targetOffer) return { notFound: true };

  const resolvedCandidateId = targetOffer ? targetOffer.candidate_id : candidateId;
  if (!resolvedCandidateId) return { error: "Vui lòng chọn ứng viên để tạo Offer." };

  const candidate = await getCandidateById(resolvedCandidateId);
  if (!candidate) return { error: "Không tìm thấy ứng viên đã chọn." };

  if (targetOffer) {
    if (targetOffer.contract_status === "created") {
      return { error: "Offer này đã được tạo hợp đồng, không thể chỉnh sửa." };
    }
    if (["rejected", "cancelled"].includes(targetOffer.offer_status)) {
      return {
        error: `Offer đã ở trạng thái "${OFFER_STATUS_LABELS[targetOffer.offer_status] || targetOffer.offer_status}", không thể chỉnh sửa.`,
      };
    }
  } else {
    if (candidate.status !== "interviewing") {
      return {
        error: `Chỉ có thể tạo Offer cho ứng viên đang ở bước "Đang phỏng vấn" (hiện tại: "${CANDIDATE_STATUS_LABELS[candidate.status] || candidate.status}"). Vui lòng hoàn tất các bước trước theo đúng quy trình.`,
      };
    }
    const [[activeOffer]] = await db.query(
      `SELECT id FROM job_offers
        WHERE candidate_id = ? AND offer_status IN ('pending', 'accepted')
        LIMIT 1`,
      [resolvedCandidateId],
    );
    if (activeOffer) {
      return { error: "Ứng viên này đã có Offer đang xử lý, không thể tạo thêm Offer mới." };
    }
  }

  const salary = Number(payload.salary);
  if (!Number.isFinite(salary) || salary <= 0) {
    return { error: "Mức lương chốt Offer phải lớn hơn 0." };
  }

  const startDate = normalizeDate(payload.start_date);
  if (!startDate) {
    return { error: "Vui lòng chọn ngày nhận việc hợp lệ (YYYY-MM-DD)." };
  }

  const contractType = normalizeText(payload.contract_type || "PROBATION").toUpperCase().slice(0, 100);
  const idCardNumber = normalizeText(payload.id_card_number).replace(/\s+/g, "").slice(0, 30) || null;
  const idCardIssueDate = normalizeDate(payload.id_card_issue_date);
  const idCardPlace = normalizeText(payload.id_card_place).slice(0, 255) || null;
  const permanentAddress = normalizeText(payload.permanent_address).slice(0, 500) || null;
  const bankAccount = normalizeText(payload.bank_account).slice(0, 50) || null;
  const bankName = normalizeText(payload.bank_name).slice(0, 150) || null;
  const taxCode = normalizeText(payload.tax_code).slice(0, 50) || null;

  // Trạng thái Offer tuân thủ quy trình 1 chiều:
  // - Tạo mới: luôn khởi tạo ở 'pending' (Chờ ứng viên xác nhận)
  // - Cập nhật thông tin: giữ nguyên offer_status hiện tại; việc chuyển trạng thái đi qua PATCH /offers/:id/status
  const offerStatus = targetOffer ? targetOffer.offer_status : "pending";

  if (offerStatus === "accepted" && !idCardNumber) {
    return { error: "Offer đã được xác nhận đồng ý, không thể xóa số CCCD." };
  }

  let offerId = targetOffer?.id || null;
  if (targetOffer) {
    await db.query(
      `UPDATE job_offers
          SET salary = ?, start_date = ?, contract_type = ?,
              id_card_number = ?, id_card_issue_date = ?, id_card_place = ?,
              permanent_address = ?, bank_account = ?, bank_name = ?, tax_code = ?,
              offer_status = ?
        WHERE id = ?`,
      [
        salary,
        startDate,
        contractType,
        idCardNumber,
        idCardIssueDate,
        idCardPlace,
        permanentAddress,
        bankAccount,
        bankName,
        taxCode,
        offerStatus,
        targetOffer.id,
      ],
    );
  } else {
    const [ins] = await db.query(
      `INSERT INTO job_offers
         (candidate_id, salary, start_date, contract_type,
          id_card_number, id_card_issue_date, id_card_place,
          permanent_address, bank_account, bank_name, tax_code,
          offer_status, contract_status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?)`,
      [
        resolvedCandidateId,
        salary,
        startDate,
        contractType,
        idCardNumber,
        idCardIssueDate,
        idCardPlace,
        permanentAddress,
        bankAccount,
        bankName,
        taxCode,
        offerStatus,
        Number(user?.employee_id || user?.user_id) || null,
      ],
    );
    offerId = Number(ins.insertId);
  }

  // Sync candidate status
  if (offerStatus === "accepted" || offerStatus === "pending") {
    await db.query(
      "UPDATE candidates SET status = 'offered' WHERE id = ? AND status NOT IN ('hired')",
      [resolvedCandidateId],
    );
  } else if (offerStatus === "cancelled") {
    await db.query("UPDATE candidates SET status = 'cancelled' WHERE id = ?", [resolvedCandidateId]);
  } else if (offerStatus === "rejected") {
    await db.query("UPDATE candidates SET status = 'rejected' WHERE id = ?", [resolvedCandidateId]);
  }

  return { data: await getOfferById(offerId) };
};

export const updateOfferStatus = async (id, nextStatus) => {
  await ensureRecruitmentAssetSchema();
  const offer = await getOfferById(id);
  if (!offer) return { notFound: true };

  if (offer.contract_status === "created") {
    return { error: "Offer này đã được tạo hợp đồng, không thể thay đổi trạng thái." };
  }

  const normalized = normalizeText(nextStatus).toLowerCase();
  if (!OFFER_STATUSES.has(normalized)) {
    return { error: "Trạng thái Offer không hợp lệ (pending | accepted | rejected | cancelled)." };
  }

  if (normalized === offer.offer_status) {
    return { error: `Offer hiện đang ở trạng thái "${OFFER_STATUS_LABELS[offer.offer_status] || offer.offer_status}".` };
  }

  const allowedNext = OFFER_TRANSITIONS[offer.offer_status] || new Set();
  if (!allowedNext.has(normalized)) {
    return {
      error: `Không thể chuyển trạng thái Offer từ "${OFFER_STATUS_LABELS[offer.offer_status] || offer.offer_status}" sang "${OFFER_STATUS_LABELS[normalized] || normalized}". Vui lòng tuân thủ quy trình.`,
    };
  }

  if (normalized === "accepted" && !offer.id_card_number) {
    return { error: "Vui lòng bổ sung số CCCD trong hồ sơ Offer trước khi xác nhận trúng tuyển." };
  }

  await db.query(
    "UPDATE job_offers SET offer_status = ?, contract_status = 'waiting' WHERE id = ?",
    [normalized, offer.id],
  );

  if (normalized === "accepted") {
    await db.query("UPDATE candidates SET status = 'offered' WHERE id = ?", [offer.candidate_id]);
  } else if (normalized === "cancelled") {
    await db.query("UPDATE candidates SET status = 'cancelled' WHERE id = ?", [offer.candidate_id]);
  } else if (normalized === "rejected") {
    await db.query("UPDATE candidates SET status = 'rejected' WHERE id = ?", [offer.candidate_id]);
  }

  return { data: await getOfferById(offer.id) };
};

// ==========================================
// 4. INTEGRATION WITH EXISTING CONTRACTS MODULE
// ==========================================

const generateUniqueEmployeeCode = async (connection) => {
  const [[row]] = await connection.query(
    "SELECT COALESCE(MAX(id), 0) + 1 AS next_seq FROM employees",
  );
  let seq = Number(row?.next_seq || 1);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const code = `NV${String(seq + attempt).padStart(4, "0")}`;
    const [exists] = await connection.query(
      "SELECT id FROM employees WHERE employee_code = ? LIMIT 1",
      [code],
    );
    if (!exists.length) return code;
  }
  return `NV${Date.now().toString().slice(-6)}`;
};

const resolveDepartmentAndPosition = async (connection, offer, overrides = {}) => {
  let departmentId = parsePositiveInt(overrides.department_id) || offer.department_id || null;
  let positionId = parsePositiveInt(overrides.position_id) || offer.position_id || null;
  let departmentName = normalizeText(overrides.employee_department) || offer.department_name || "";
  let positionName = normalizeText(overrides.employee_position) || offer.position_name || "";

  if (!departmentId && departmentName) {
    const [dRows] = await connection.query(
      "SELECT id, name FROM departments WHERE LOWER(name) = LOWER(?) LIMIT 1",
      [departmentName],
    );
    if (dRows[0]) {
      departmentId = Number(dRows[0].id);
      departmentName = dRows[0].name;
    }
  }
  if (!departmentId) {
    const [fallbackDept] = await connection.query(
      "SELECT id, name FROM departments ORDER BY id ASC LIMIT 1",
    );
    if (fallbackDept[0]) {
      departmentId = Number(fallbackDept[0].id);
      if (!departmentName) departmentName = fallbackDept[0].name;
    }
  }

  if (!positionId && positionName) {
    const [pRows] = await connection.query(
      "SELECT id, title FROM positions WHERE LOWER(title) = LOWER(?) LIMIT 1",
      [positionName],
    );
    if (pRows[0]) {
      positionId = Number(pRows[0].id);
      positionName = pRows[0].title;
    }
  }
  if (!positionId) {
    const [fallbackPos] = await connection.query(
      "SELECT id, title FROM positions WHERE department_id = ? ORDER BY id ASC LIMIT 1",
      [departmentId || 0],
    );
    if (fallbackPos[0]) {
      positionId = Number(fallbackPos[0].id);
      if (!positionName) positionName = fallbackPos[0].title;
    } else {
      const [anyPos] = await connection.query(
        "SELECT id, title FROM positions ORDER BY id ASC LIMIT 1",
      );
      if (anyPos[0]) {
        positionId = Number(anyPos[0].id);
        if (!positionName) positionName = anyPos[0].title;
      }
    }
  }

  return { departmentId, positionId, departmentName, positionName };
};

export const lockAndResolveOfferEmployee = async (connection, offerId, overrides = {}) => {
  const [rows] = await connection.query(
    `SELECT jo.*,
            DATE_FORMAT(jo.start_date, '%Y-%m-%d') AS start_date_iso,
            c.id AS candidate_pk, c.full_name, c.phone, c.email,
            jp.id AS job_post_id, jp.title AS position_name,
            jp.department AS department_name, jp.department_id, jp.position_id
       FROM job_offers jo
       INNER JOIN candidates c ON c.id = jo.candidate_id
       INNER JOIN job_posts jp ON jp.id = c.job_post_id
      WHERE jo.id = ?
      LIMIT 1
      FOR UPDATE`,
    [Number(offerId)],
  );

  if (!rows.length) {
    return { offerNotFound: true };
  }

  const offer = rows[0];
  if (String(offer.offer_status || "").toLowerCase() !== "accepted") {
    return { offerNotAccepted: true };
  }
  if (String(offer.contract_status || "").toLowerCase() !== "waiting") {
    return { offerAlreadyContracted: true };
  }

  const fullName = normalizeText(overrides.employee_name) || offer.full_name;
  const email = normalizeText(overrides.employee_email) || offer.email || null;
  const phone = normalizeText(overrides.employee_phone) || offer.phone || null;
  const address = normalizeText(overrides.employee_address) || offer.permanent_address || null;
  const dob = normalizeDate(overrides.employee_dob) || "1998-01-01";
  const genderRaw = normalizeText(overrides.employee_gender).toUpperCase();
  const gender = ["MALE", "FEMALE", "OTHER"].includes(genderRaw) ? genderRaw : "MALE";
  const salary = Number(overrides.base_salary ?? overrides.signed_salary ?? offer.salary ?? 0);
  const insuranceSalary = Number(overrides.allowance ?? overrides.insurance_salary ?? 0);

  const { departmentId, positionId, departmentName, positionName } =
    await resolveDepartmentAndPosition(connection, offer, overrides);

  let employee = null;
  if (offer.id_card_number || email) {
    const conds = [];
    const params = [];
    if (offer.id_card_number) {
      conds.push("e.citizen_id = ?");
      params.push(offer.id_card_number);
    }
    if (email) {
      conds.push("e.email = ?");
      params.push(email);
    }
    const [existing] = await connection.query(
      `SELECT e.id, e.employee_code, e.full_name, e.dob, e.gender, e.address,
              e.phone, e.email, d.name AS department_name, p.title AS position_name
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN positions p ON p.id = e.position_id
        WHERE ${conds.join(" OR ")}
        ORDER BY e.id ASC
        LIMIT 1`,
      params,
    );
    employee = existing[0] || null;
  }

  if (!employee) {
    const employeeCode = await generateUniqueEmployeeCode(connection);
    const [ins] = await connection.query(
      `INSERT INTO employees
         (employee_code, department_id, position_id, data_scope,
          insurance_region, dependents_count, full_name, gender, dob,
          phone, email, address, citizen_id, tax_code, bank_account, bank_name,
          base_salary, insurance_salary, hire_date, work_status)
       VALUES (?, ?, ?, 'SELF', 'I', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WORKING')`,
      [
        employeeCode,
        departmentId,
        positionId,
        fullName,
        gender,
        dob,
        phone,
        email,
        address,
        offer.id_card_number || null,
        offer.tax_code || null,
        offer.bank_account || null,
        offer.bank_name || null,
        salary,
        insuranceSalary,
        offer.start_date_iso || new Date().toISOString().slice(0, 10),
      ],
    );

    employee = {
      id: Number(ins.insertId),
      employee_code: employeeCode,
      full_name: fullName,
      dob,
      gender,
      address: address || "",
      phone: phone || "",
      email: email || "",
      department_name: departmentName,
      position_name: positionName,
    };
  }

  const userAccount = await ensureUserAccountForEmployee(connection, {
    employeeId: employee.id,
    employeeCode: employee.employee_code,
    email: employee.email || email,
    candidateCode: `OFFER-${offer.id}`,
  });

  await ensureEmployeeRelatedDefaults(connection, {
    employeeId: employee.id,
    departmentId,
    departmentName,
    positionTitle: positionName,
    onboardDate: offer.start_date_iso,
    candidateCode: `OFFER-${offer.id}`,
  });

  return {
    offer,
    employee,
    userAccount,
  };
};

export const markOfferContractCreated = async (connection, { offerId, candidateId, jobPostId }) => {
  await connection.query(
    "UPDATE job_offers SET contract_status = 'created' WHERE id = ?",
    [Number(offerId)],
  );

  if (candidateId) {
    await connection.query(
      "UPDATE candidates SET status = 'hired' WHERE id = ?",
      [Number(candidateId)],
    );
  }

  if (jobPostId) {
    const [[stats]] = await connection.query(
      `SELECT jp.headcount,
              (SELECT COUNT(*) FROM candidates c WHERE c.job_post_id = jp.id AND c.status = 'hired') AS hired_count
         FROM job_posts jp
        WHERE jp.id = ?
        LIMIT 1`,
      [Number(jobPostId)],
    );
    if (stats && Number(stats.hired_count || 0) >= Number(stats.headcount || 1)) {
      await connection.query(
        "UPDATE job_posts SET status = 'closed' WHERE id = ? AND status = 'open'",
        [Number(jobPostId)],
      );
    }
  }
};
