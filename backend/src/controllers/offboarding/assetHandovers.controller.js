import {
  getAssetHandoverDetail,
  getAssetHandoverPdfDownload,
  listAssetHandovers,
  rescheduleAssetHandover,
  reviewAssetHandover,
  submitAssetHandover,
  updateAssetHandoverItems,
} from "../../services/offboarding/assetHandovers.service.js";

const handle =
  (operation, message, status = 200) =>
  async (req, res) => {
    try {
      const data = await operation(req);
      return res.status(status).json({ success: true, message, data });
    } catch (error) {
      if (!error.status) console.error(`[assetHandovers] ${message}:`, error);
      return res.status(error.status || 500).json({
        success: false,
        message: error.status
          ? error.message
          : "Không thể xử lý yêu cầu bàn giao tài sản.",
        code: error.code || undefined,
      });
    }
  };

export const listAssetHandoversHandler = handle(
  (req) => listAssetHandovers(req.user, req.query || {}),
  "Danh sách phiếu thu hồi / bàn giao tài sản",
);

export const getAssetHandoverDetailHandler = handle(
  (req) => getAssetHandoverDetail(req.user, req.params.id),
  "Chi tiết phiếu bàn giao tài sản",
);

export const updateAssetHandoverItemsHandler = handle(
  (req) => updateAssetHandoverItems(req.user, req.params.id, req.body || {}),
  "Đã cập nhật kết quả kiểm kê tài sản",
);

export const submitAssetHandoverHandler = handle(
  (req) => submitAssetHandover(req.user, req.params.id, req.body || {}),
  "Đã xác nhận bàn giao tài sản",
);

export const reviewAssetHandoverHandler = handle(
  (req) => reviewAssetHandover(req.user, req.params.id, req.body || {}),
  "Đã cập nhật kết quả duyệt thu hồi tài sản",
);

export const rescheduleAssetHandoverHandler = handle(
  (req) => rescheduleAssetHandover(req.user, req.params.id, req.body || {}),
  "Đã cập nhật lịch gửi phiếu bàn giao tài sản",
);

export const downloadAssetHandoverPdfHandler = async (req, res) => {
  try {
    const file = await getAssetHandoverPdfDownload(req.user, req.params.id);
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
        : "Không thể tải biên bản bàn giao tài sản.",
    });
  }
};
