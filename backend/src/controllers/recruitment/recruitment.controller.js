import fs from "node:fs";
import path from "node:path";
import {
  extractCandidateProfileFromCvWithGemini,
  extractIdCardWithGemini,
} from "../../services/recruitment/gemini.service.js";
import {
  bulkInviteCandidatesToInterview,
  createCandidate,
  createJobPost,
  createOrUpdateOffer,
  deleteJobPost,
  getCandidateById,
  getJobPostById,
  getOfferById,
  inviteCandidateToInterview,
  listCandidates,
  listJobPosts,
  listOffers,
  listRecruitmentDepartments,
  reEvaluateCandidateAi,
  updateCandidateStatus,
  updateJobPost,
  updateJobPostStatus,
  updateOfferStatus,
} from "../../services/recruitment/recruitment.service.js";

// --- DEPARTMENTS ---

export const listDepartmentsHandler = async (_req, res) => {
  try {
    const data = await listRecruitmentDepartments();
    return res.status(200).json({ success: true, total: data.length, data });
  } catch (error) {
    console.error("Lỗi lấy danh sách phòng ban:", error);
    return res.status(500).json({ success: false, message: "Không thể tải danh sách phòng ban." });
  }
};

// --- JOB POSTS ---

export const listJobPostsHandler = async (req, res) => {
  try {
    const data = await listJobPosts(req.query || {});
    return res.status(200).json({ success: true, total: data.length, data });
  } catch (error) {
    console.error("Lỗi lấy danh sách tin tuyển dụng:", error);
    return res.status(500).json({ success: false, message: "Không thể tải danh sách tin tuyển dụng." });
  }
};

export const getJobPostHandler = async (req, res) => {
  try {
    const data = await getJobPostById(req.params.id);
    if (!data) return res.status(404).json({ success: false, message: "Không tìm thấy tin tuyển dụng." });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Lỗi lấy chi tiết tin tuyển dụng:", error);
    return res.status(500).json({ success: false, message: "Không thể tải chi tiết tin tuyển dụng." });
  }
};

export const createJobPostHandler = async (req, res) => {
  try {
    const result = await createJobPost(req.user, req.body || {});
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(201).json({ success: true, data: result.data, message: "Đã tạo tin tuyển dụng." });
  } catch (error) {
    console.error("Lỗi tạo tin tuyển dụng:", error);
    return res.status(500).json({ success: false, message: "Không thể tạo tin tuyển dụng." });
  }
};

export const updateJobPostHandler = async (req, res) => {
  try {
    const result = await updateJobPost(req.params.id, req.body || {});
    if (result.notFound) return res.status(404).json({ success: false, message: "Không tìm thấy tin tuyển dụng." });
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(200).json({ success: true, data: result.data, message: "Đã cập nhật tin tuyển dụng." });
  } catch (error) {
    console.error("Lỗi cập nhật tin tuyển dụng:", error);
    return res.status(500).json({ success: false, message: "Không thể cập nhật tin tuyển dụng." });
  }
};

export const updateJobPostStatusHandler = async (req, res) => {
  try {
    const result = await updateJobPostStatus(req.params.id, req.body?.status);
    if (result.notFound) return res.status(404).json({ success: false, message: "Không tìm thấy tin tuyển dụng." });
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(200).json({ success: true, data: result.data, message: "Đã cập nhật trạng thái tin tuyển dụng." });
  } catch (error) {
    console.error("Lỗi đổi trạng thái tin tuyển dụng:", error);
    return res.status(500).json({ success: false, message: "Không thể đổi trạng thái tin tuyển dụng." });
  }
};

export const deleteJobPostHandler = async (req, res) => {
  try {
    const result = await deleteJobPost(req.params.id);
    if (result.notFound) return res.status(404).json({ success: false, message: "Không tìm thấy tin tuyển dụng." });
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(200).json({ success: true, message: "Đã xóa tin tuyển dụng." });
  } catch (error) {
    console.error("Lỗi xóa tin tuyển dụng:", error);
    return res.status(500).json({ success: false, message: "Không thể xóa tin tuyển dụng." });
  }
};

// --- CANDIDATES ---

export const listCandidatesHandler = async (req, res) => {
  try {
    const data = await listCandidates(req.query || {});
    return res.status(200).json({ success: true, total: data.length, data });
  } catch (error) {
    console.error("Lỗi lấy danh sách ứng viên:", error);
    return res.status(500).json({ success: false, message: "Không thể tải danh sách ứng viên." });
  }
};

export const getCandidateHandler = async (req, res) => {
  try {
    const data = await getCandidateById(req.params.id);
    if (!data) return res.status(404).json({ success: false, message: "Không tìm thấy ứng viên." });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Lỗi lấy chi tiết ứng viên:", error);
    return res.status(500).json({ success: false, message: "Không thể tải chi tiết ứng viên." });
  }
};

export const parseCandidateCvHandler = async (req, res) => {
  try {
    if (!req.file?.buffer && !String(req.body?.cv_text || "").trim()) {
      return res.status(400).json({
        success: false,
        message: "Vui lòng chọn file CV để AI đọc thông tin.",
      });
    }
    const extracted = await extractCandidateProfileFromCvWithGemini({
      buffer: req.file?.buffer || null,
      mimeType: req.file?.mimetype || "",
      originalName: req.file?.originalname || "",
      cvText: req.body?.cv_text || "",
    });
    return res.status(200).json({
      success: true,
      data: extracted,
      message: "Gemini AI đã đọc thông tin ứng viên từ CV.",
    });
  } catch (error) {
    console.error("Lỗi đọc thông tin CV bằng Gemini AI:", error);
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      success: false,
      message: error?.message || "Không thể đọc thông tin từ file CV bằng Gemini AI.",
    });
  }
};

export const createCandidateHandler = async (req, res) => {
  try {
    const result = await createCandidate(req.body || {}, req.file || null);
    if (result.error) {
      if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {});
      return res.status(Number(result.status) || 400).json({
        success: false,
        code: result.code || undefined,
        message: result.error,
      });
    }
    return res.status(201).json({
      success: true,
      data: result.data,
      ai_warning: result.ai_warning || null,
      message: result.ai_warning
        ? `Đã lưu hồ sơ ứng viên (Cảnh báo AI: ${result.ai_warning})`
        : "Đã lưu hồ sơ ứng viên và chấm điểm AI thành công.",
    });
  } catch (error) {
    if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {});
    console.error("Lỗi tạo ứng viên:", error);
    return res.status(500).json({ success: false, message: "Không thể lưu hồ sơ ứng viên." });
  }
};

export const evaluateCandidateAiHandler = async (req, res) => {
  try {
    const result = await reEvaluateCandidateAi(req.params.id, req.body?.cv_text || "");
    if (result.notFound) return res.status(404).json({ success: false, message: "Không tìm thấy ứng viên." });
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(200).json({
      success: true,
      data: result.data,
      message: "Gemini AI đã chấm điểm và phân tích CV thành công.",
    });
  } catch (error) {
    console.error("Lỗi chấm điểm AI:", error);
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      success: false,
      message: error?.message || "Lỗi khi gọi Gemini AI chấm điểm CV.",
    });
  }
};

export const updateCandidateStatusHandler = async (req, res) => {
  try {
    const result = await updateCandidateStatus(req.params.id, req.body?.status);
    if (result.notFound) return res.status(404).json({ success: false, message: "Không tìm thấy ứng viên." });
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(200).json({ success: true, data: result.data, message: "Đã cập nhật trạng thái ứng viên." });
  } catch (error) {
    console.error("Lỗi cập nhật trạng thái ứng viên:", error);
    return res.status(500).json({ success: false, message: "Không thể cập nhật trạng thái ứng viên." });
  }
};

export const inviteCandidateInterviewHandler = async (req, res) => {
  try {
    const result = await inviteCandidateToInterview(req.params.id, req.body || {});
    if (result.notFound) return res.status(404).json({ success: false, message: "Không tìm thấy ứng viên." });
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(200).json({
      success: true,
      data: result.data,
      sent_to: result.sent_to,
      message: `Đã gửi email mời phỏng vấn tới ${result.sent_to} và chuyển trạng thái sang Phỏng vấn.`,
    });
  } catch (error) {
    console.error("Lỗi gửi email mời phỏng vấn:", error);
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      success: false,
      message: error?.message || "Không thể gửi email mời phỏng vấn.",
    });
  }
};

export const bulkInviteCandidatesInterviewHandler = async (req, res) => {
  try {
    const result = await bulkInviteCandidatesToInterview(req.body || {});
    if (result.error) {
      return res.status(400).json({
        success: false,
        message: result.error,
        skipped: result.skipped || [],
      });
    }
    const { sent_count, eligible_count, skipped_count, failed_count } = result.summary;
    const parts = [`Đã gửi email mời phỏng vấn hàng loạt cho ${sent_count}/${eligible_count} ứng viên`];
    if (skipped_count > 0) parts.push(`bỏ qua ${skipped_count}`);
    if (failed_count > 0) parts.push(`lỗi ${failed_count}`);
    return res.status(200).json({
      success: true,
      summary: result.summary,
      sent: result.sent,
      skipped: result.skipped,
      failed: result.failed,
      message: `${parts.join(", ")}.`,
    });
  } catch (error) {
    console.error("Lỗi gửi email mời phỏng vấn hàng loạt:", error);
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      success: false,
      message: error?.message || "Không thể gửi email mời phỏng vấn hàng loạt.",
    });
  }
};

export const downloadCandidateCvHandler = async (req, res) => {
  try {
    const candidate = await getCandidateById(req.params.id);
    if (!candidate || !candidate.cv_file_url) {
      return res.status(404).json({ success: false, message: "Ứng viên chưa có file CV." });
    }
    const fileName = path.basename(candidate.cv_file_url);
    const filePath = path.resolve(process.cwd(), "uploads", "recruitment", "cv", fileName);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: "File CV không tồn tại trên máy chủ." });
    }
    return res.download(filePath, candidate.cv_original_name || fileName);
  } catch (error) {
    console.error("Lỗi tải file CV:", error);
    return res.status(500).json({ success: false, message: "Không thể tải file CV." });
  }
};

// --- OFFERS & CCCD SCAN ---

export const listOffersHandler = async (req, res) => {
  try {
    const data = await listOffers(req.query || {});
    return res.status(200).json({ success: true, total: data.length, data });
  } catch (error) {
    console.error("Lỗi lấy danh sách Offer:", error);
    return res.status(500).json({ success: false, message: "Không thể tải danh sách Offer." });
  }
};

export const getOfferHandler = async (req, res) => {
  try {
    const data = await getOfferById(req.params.id);
    if (!data) return res.status(404).json({ success: false, message: "Không tìm thấy Offer." });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Lỗi lấy chi tiết Offer:", error);
    return res.status(500).json({ success: false, message: "Không thể tải chi tiết Offer." });
  }
};

export const createOfferHandler = async (req, res) => {
  try {
    const result = await createOrUpdateOffer(req.user, req.body || {});
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(201).json({ success: true, data: result.data, message: "Đã lưu thông tin Offer." });
  } catch (error) {
    console.error("Lỗi tạo Offer:", error);
    return res.status(500).json({ success: false, message: "Không thể tạo Offer." });
  }
};

export const updateOfferHandler = async (req, res) => {
  try {
    const result = await createOrUpdateOffer(req.user, req.body || {}, req.params.id);
    if (result.notFound) return res.status(404).json({ success: false, message: "Không tìm thấy Offer." });
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(200).json({ success: true, data: result.data, message: "Đã cập nhật Offer." });
  } catch (error) {
    console.error("Lỗi cập nhật Offer:", error);
    return res.status(500).json({ success: false, message: "Không thể cập nhật Offer." });
  }
};

export const updateOfferStatusHandler = async (req, res) => {
  try {
    const result = await updateOfferStatus(req.params.id, req.body?.offer_status || req.body?.status);
    if (result.notFound) return res.status(404).json({ success: false, message: "Không tìm thấy Offer." });
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.status(200).json({ success: true, data: result.data, message: "Đã cập nhật trạng thái Offer." });
  } catch (error) {
    console.error("Lỗi cập nhật trạng thái Offer:", error);
    return res.status(500).json({ success: false, message: "Không thể cập nhật trạng thái Offer." });
  }
};

export const scanCccdHandler = async (req, res) => {
  try {
    const collected = [
      ...(Array.isArray(req.files?.cccd_images) ? req.files.cccd_images : []),
      ...(Array.isArray(req.files?.cccd_image) ? req.files.cccd_image : []),
      ...(req.file ? [req.file] : []),
    ]
      .filter((f) => f?.buffer?.length)
      .slice(0, 2);

    if (!collected.length) {
      return res.status(400).json({ success: false, message: "Vui lòng chọn 1 hoặc 2 ảnh CCCD (mặt trước / mặt sau) để quét." });
    }
    const extracted = await extractIdCardWithGemini({
      images: collected.map((f) => ({ buffer: f.buffer, mimeType: f.mimetype })),
    });
    return res.status(200).json({
      success: true,
      data: extracted,
      scanned_count: collected.length,
      message: `Gemini Vision đã bóc tách thông tin từ ${collected.length} ảnh CCCD thành công.`,
    });
  } catch (error) {
    console.error("Lỗi quét CCCD bằng Gemini Vision:", error);
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      success: false,
      message: error?.message || "Không thể quét ảnh CCCD bằng Gemini Vision.",
    });
  }
};
