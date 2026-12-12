import {
  cancelAssetRequest,
  completeAssetHandover,
  getAssetRequestById,
  listAssetRequests,
} from "../../services/assets/assetRequests.service.js";

export const listAssetRequestsHandler = async (req, res) => {
  try {
    const data = await listAssetRequests(req.query || {});
    return res.status(200).json({ success: true, total: data.length, data });
  } catch (error) {
    console.error("Lỗi lấy danh sách phiếu cấp phát thiết bị:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tải danh sách phiếu cấp phát thiết bị.",
    });
  }
};

export const getAssetRequestHandler = async (req, res) => {
  try {
    const data = await getAssetRequestById(req.params.id);
    if (!data) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phiếu cấp phát thiết bị.",
      });
    }
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Lỗi lấy chi tiết phiếu cấp phát:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tải chi tiết phiếu cấp phát thiết bị.",
    });
  }
};

export const handoverAssetRequestHandler = async (req, res) => {
  try {
    const result = await completeAssetHandover(req.user, req.params.id, req.body || {});
    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phiếu cấp phát thiết bị.",
      });
    }
    if (result.error) {
      return res.status(400).json({ success: false, message: result.error });
    }
    return res.status(200).json({
      success: true,
      data: result.data,
      message: "Đã hoàn tất bàn giao thiết bị thành công.",
    });
  } catch (error) {
    console.error("Lỗi hoàn tất bàn giao thiết bị:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể hoàn tất bàn giao thiết bị.",
    });
  }
};

export const cancelAssetRequestHandler = async (req, res) => {
  try {
    const result = await cancelAssetRequest(req.params.id, req.body?.handover_note || req.body?.note || "");
    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phiếu cấp phát thiết bị.",
      });
    }
    if (result.error) {
      return res.status(400).json({ success: false, message: result.error });
    }
    return res.status(200).json({
      success: true,
      data: result.data,
      message: "Đã hủy phiếu cấp phát thiết bị.",
    });
  } catch (error) {
    console.error("Lỗi hủy phiếu cấp phát:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể hủy phiếu cấp phát thiết bị.",
    });
  }
};
