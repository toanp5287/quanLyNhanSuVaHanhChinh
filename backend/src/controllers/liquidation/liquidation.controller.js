import {
  createLiquidationRequest,
  getLiquidationRequestDetail,
  listLiquidationRequests,
  processLiquidationRequest,
} from "../../services/liquidation/liquidation.service.js";

const handle = (operation, message, status = 201) => async (req, res) => {
  try {
    return res
      .status(status)
      .json({ success: true, message, data: await operation(req) });
  } catch (error) {
    if (!error.status) console.error(message, error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "Không thể xử lý yêu cầu",
    });
  }
};

export const postLiquidation = handle(
  (req) => createLiquidationRequest(req.user, req.body),
  "Đã gửi đề xuất thanh lý",
);

export const getLiquidations = handle(
  (req) => listLiquidationRequests(req.user, req.query),
  "Danh sách đề xuất thanh lý",
  200,
);

export const getLiquidationDetail = handle(
  (req) => getLiquidationRequestDetail(req.user, req.params.id),
  "Chi tiết đề xuất thanh lý",
  200,
);

export const processLiquidation = handle(
  (req) => processLiquidationRequest(req.user, req.params.id, req.body),
  "Đã xử lý đề xuất thanh lý",
  200,
);
