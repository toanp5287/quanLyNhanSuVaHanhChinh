import {
  getWorkHandoverDetail,
  getWorkHandoverPdfDownload,
  listWorkHandovers,
  rescheduleWorkHandover,
  reviewWorkHandover,
  saveWorkHandoverDraft,
  submitWorkHandover,
} from "../../services/offboarding/workHandovers.service.js";

const handle =
  (operation, message, status = 200) =>
  async (req, res) => {
    try {
      const data = await operation(req);
      return res.status(status).json({ success: true, message, data });
    } catch (error) {
      if (!error.status) console.error(`[workHandovers] ${message}:`, error);
      return res.status(error.status || 500).json({
        success: false,
        message: error.status
          ? error.message
          : "Không thể xử lý yêu cầu bàn giao công việc.",
        code: error.code || undefined,
      });
    }
  };

export const listWorkHandoversHandler = handle(
  (req) => listWorkHandovers(req.user, req.query || {}),
  "Danh sách phiếu bàn giao công việc",
);

export const getWorkHandoverDetailHandler = handle(
  (req) => getWorkHandoverDetail(req.user, req.params.id),
  "Chi tiết phiếu bàn giao công việc",
);

export const saveWorkHandoverDraftHandler = handle(
  (req) => saveWorkHandoverDraft(req.user, req.params.id, req.body || {}),
  "Đã lưu nháp bàn giao công việc",
);

export const submitWorkHandoverHandler = handle(
  (req) => submitWorkHandover(req.user, req.params.id, req.body || {}),
  "Đã gửi phiếu bàn giao công việc cho Quản lý duyệt",
);

export const reviewWorkHandoverHandler = handle(
  (req) => reviewWorkHandover(req.user, req.params.id, req.body || {}),
  "Đã cập nhật kết quả duyệt bàn giao công việc",
);

export const rescheduleWorkHandoverHandler = handle(
  (req) => rescheduleWorkHandover(req.user, req.params.id, req.body || {}),
  "Đã cập nhật lịch gửi phiếu bàn giao công việc",
);

export const downloadWorkHandoverPdfHandler = async (req, res) => {
  try {
    const file = await getWorkHandoverPdfDownload(req.user, req.params.id);
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${encodeURIComponent(file.fileName)}"`,
    );
    return res.sendFile(file.fullPath);
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.status
        ? error.message
        : "Không thể tải biên bản bàn giao công việc.",
    });
  }
};
