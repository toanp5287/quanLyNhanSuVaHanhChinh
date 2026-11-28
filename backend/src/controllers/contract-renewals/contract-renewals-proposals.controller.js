import {
  getContractRenewalProposal,
  listContractRenewalProposals,
} from "../../services/contract-renewals/contract-renewals-proposals-read.js";
import {
  saveContractRenewalProposalDraft,
  submitContractRenewalProposal,
} from "../../services/contract-renewals/contract-renewals-proposals-write.js";

const errorResponse = (res, error, message) => {
  if (!error.status) console.error(message, error);
  return res.status(error.status || 500).json({
    success: false,
    message: error.status ? error.message : message,
    ...(error.schema_column ? { missing_column: error.schema_column } : {}),
    ...(error.schema_table ? { missing_table: error.schema_table } : {}),
  });
};

const withBodyContext = (req) => ({
  ...(req.body || {}),
  case_id: req.params.caseId,
  idempotency_key:
    req.get("X-Idempotency-Key") || req.body?.idempotency_key || "",
});

export const listProposals = async (req, res) => {
  try {
    const result = await listContractRenewalProposals(req.user, req.query);
    return res.status(200).json({
      success: true,
      total: result.total,
      cases: result.cases,
      filters: result.filters,
      limitations: result.limitations,
    });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi xảy ra khi lấy danh sách đề xuất tái ký");
  }
};

export const getProposal = async (req, res) => {
  try {
    const result = await getContractRenewalProposal(req.user, req.params.caseId);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi xảy ra khi lấy đề xuất tái ký");
  }
};

export const saveDraft = async (req, res) => {
  try {
    const result = await saveContractRenewalProposalDraft(
      req.user,
      withBodyContext(req),
    );
    return res.status(200).json({
      success: true,
      message: "Đã lưu nháp đề xuất tái ký.",
      data: result,
    });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi xảy ra khi lưu nháp đề xuất");
  }
};

export const submitProposal = async (req, res) => {
  try {
    const result = await submitContractRenewalProposal(
      req.user,
      withBodyContext(req),
    );
    return res.status(200).json({
      success: true,
      message: "Đã gửi đề xuất tái ký.",
      data: result,
    });
  } catch (error) {
    return errorResponse(res, error, "Có lỗi xảy ra khi gửi đề xuất tái ký");
  }
};
