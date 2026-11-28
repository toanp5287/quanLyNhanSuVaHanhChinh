import { getContractRenewalCaseDetail } from "../../services/contract-renewals/contract-renewals-case-detail.js";
import { recordProfileReview } from "../../services/contract-renewals/contract-renewals-profile-review.js";
import { getRenewalContractSource } from "../../services/contract-renewals/contract-renewals-source.js";

const errorResponse = (res, error, fallback) => {
  if (!error.status) console.error(fallback, error);
  return res.status(error.status || 500).json({
    success: false,
    message: error.status ? error.message : fallback,
    ...(error.missing_fields ? { missing_fields: error.missing_fields } : {}),
    ...(error.required_action ? { required_action: error.required_action } : {}),
  });
};

export const getContractSource = async (req, res) => {
  try {
    const data = await getRenewalContractSource(req.user, req.query || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi tải hợp đồng cũ cần tái ký");
  }
};

export const getCaseDetail = async (req, res) => {
  try {
    const data = await getContractRenewalCaseDetail(req.user, req.query || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi tải chi tiết hồ sơ tái ký");
  }
};

export const reviewCaseProfile = async (req, res) => {
  try {
    const data = await recordProfileReview(req.user, req.body || {});
    return res.status(200).json({
      success: true,
      message: "Đã ghi nhận đã kiểm tra hồ sơ trước khi gửi yêu cầu.",
      data,
    });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi ghi nhận kiểm tra hồ sơ");
  }
};
