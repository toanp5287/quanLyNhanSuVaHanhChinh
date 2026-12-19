import {
  createContractRenewalEvaluationRequest,
  getContractRenewalEvaluationDetail,
  listContractRenewalEvaluations,
  parseEvaluationFilters,
} from "../../services/contract-renewals/contract-renewals.service.js";
import {
  closeCaseWithoutRenewal,
  submitEmployeeEvaluationFeedback,
  submitHrRenewalEvaluation,
  submitManagerRenewalEvaluation,
} from "../../services/contract-renewals/contract-renewals-evaluations-write.js";

const errorResponse = (res, error, message) => {
  if (!error.status) console.error(message, error);
  return res.status(error.status || 500).json({
    success: false,
    message: error.status ? error.message : message,
  });
};

const listEvaluations = async (req, res, role) => {
  try {
    const result = await listContractRenewalEvaluations(
      req.user,
      role,
      parseEvaluationFilters(req.query),
    );
    return res.status(200).json({
      success: true,
      role,
      total: result.total,
      cases: result.cases,
      limitations: result.limitations || [],
    });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi xảy ra khi lấy danh sách đánh giá tái ký");
  }
};

export const listHrEvaluations = (req, res) => listEvaluations(req, res, "HR");

export const listManagerEvaluations = (req, res) =>
  listEvaluations(req, res, "MANAGER");

export const getEvaluationDetail = async (req, res) => {
  try {
    const result = await getContractRenewalEvaluationDetail(
      req.user,
      req.params.caseId,
    );
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi xảy ra khi lấy chi tiết đánh giá tái ký");
  }
};

export const requestEvaluation = async (req, res) => {
  try {
    const result = await createContractRenewalEvaluationRequest(req.user, {
      ...(req.body || {}),
      case_id: req.params.caseId,
    });
    return res.status(200).json({
      success: true,
      message: "Đã gửi yêu cầu đánh giá tới quản lý trực tiếp.",
      data: result,
      limitations: [
        "Hồ sơ chỉ chuyển sang bước đánh giá sau khi HR xác nhận gửi yêu cầu.",
        "Không tự động chuyển sang lập đề xuất, phê duyệt hoặc hợp đồng mới.",
      ],
    });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi xảy ra khi gửi yêu cầu đánh giá tái ký");
  }
};

const submitEvaluation = async (req, res, role, handler) => {
  try {
    const result = await handler(req.user, {
      ...(req.body || {}),
      case_id: req.params.caseId,
    });
    return res.status(200).json({
      success: true,
      message: "Đã lưu kết quả đánh giá tái ký.",
      data: result,
      limitations: [
        "Không cập nhật status/current_stage/result_code của hồ sơ ở bước đánh giá.",
        "Không tự động chuyển sang bước lập đề xuất tái ký.",
      ],
    });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi xảy ra khi lưu đánh giá tái ký");
  }
};

export const submitHrEvaluation = (req, res) =>
  submitEvaluation(req, res, "HR", submitHrRenewalEvaluation);

export const submitManagerEvaluation = (req, res) =>
  submitEvaluation(req, res, "MANAGER", submitManagerRenewalEvaluation);

export const postEmployeeEvaluationFeedback = async (req, res) => {
  try {
    const result = await submitEmployeeEvaluationFeedback(
      req.user,
      req.params.caseId || req.params.id,
      req.body || {},
    );
    return res.status(200).json({
      success: true,
      message: "Đã ghi nhận phản hồi của bạn về kết quả đánh giá tái ký.",
      data: result,
    });
  } catch (error) {
    return errorResponse(res, error, "Không thể gửi phản hồi đánh giá tái ký");
  }
};

export const closeEvaluationNoRenewal = async (req, res) => {
  try {
    const result = await closeCaseWithoutRenewal(req.user, {
      ...(req.body || {}),
      case_id: req.params.caseId,
    });
    return res.status(200).json({
      success: true,
      message: "Đã xác nhận không tiếp tục tái ký và đóng hồ sơ. Hợp đồng cũ và lịch sử được giữ nguyên.",
      data: result,
    });
  } catch (error) {
    return errorResponse(
      res,
      error,
      "Có lỗi xảy ra khi đóng hồ sơ không tiếp tục tái ký",
    );
  }
};
