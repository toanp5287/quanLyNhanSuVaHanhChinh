import {
  confirmRenewalExpiry,
  createCounterOfferRenewal,
  declineRenewalByEmployee,
} from "../../services/contract-renewals/contract-renewals-decline.service.js";

const sendError = (res, error, fallbackMessage) => {
  const status = error?.status || 500;
  return res.status(status).json({
    success: false,
    message: error?.message || fallbackMessage,
    code: error?.code || undefined,
  });
};

export const declineRenewalHandler = async (req, res) => {
  try {
    const data = await declineRenewalByEmployee(
      req.user,
      req.params.caseId,
      req.body || {},
    );
    return res.status(200).json({
      success: true,
      message: "Đã ghi nhận từ chối tái ký hợp đồng thành công.",
      data,
    });
  } catch (error) {
    return sendError(res, error, "Không thể ghi nhận từ chối tái ký hợp đồng.");
  }
};

export const counterOfferRenewalHandler = async (req, res) => {
  try {
    const data = await createCounterOfferRenewal(
      req.user,
      req.params.caseId,
      req.body || {},
    );
    return res.status(201).json({
      success: true,
      message: `Đã tạo đề xuất thương lượng tái ký mới (Vòng ${data.renewal_round}).`,
      data,
    });
  } catch (error) {
    return sendError(res, error, "Không thể tạo đề xuất thương lượng tái ký mới.");
  }
};

export const confirmExpiryHandler = async (req, res) => {
  try {
    const data = await confirmRenewalExpiry(
      req.user,
      req.params.caseId,
      req.body || {},
    );
    return res.status(200).json({
      success: true,
      message:
        "Đã xác nhận chấm dứt hợp đồng khi hết hạn. Hợp đồng hiện tại vẫn giữ hiệu lực đến hết ngày kết thúc.",
      data,
    });
  } catch (error) {
    return sendError(res, error, "Không thể xác nhận chốt không tái ký.");
  }
};
