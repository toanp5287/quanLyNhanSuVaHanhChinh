import {
  getRenewalDraft,
  getRenewalDraftHistory,
} from "../../services/contract-renewals/contract-renewals-draft-read.js";
import {
  assignDraftWriter,
  recordEmployeeDraftReview,
  respondDraftAssignment,
  saveDraftContractVersion,
  submitDraftForEmployeeReview,
} from "../../services/contract-renewals/contract-renewals-draft-write.js";
import {
  assignSigners,
  recordSignatureReference,
} from "../../services/contract-renewals/contract-renewals-draft-sign.js";
import { markSigningReady } from "../../services/contract-renewals/contract-renewals-draft-sign-ready.js";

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

const respond = (res, result, message) =>
  res.status(200).json({ success: true, message, data: result });

export const getDraft = async (req, res) => {
  try {
    return respond(await getRenewalDraft(req.user, req.params.caseId), null);
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi lấy hợp đồng dự thảo tái ký");
  }
};

export const getDraftHistory = async (req, res) => {
  try {
    return respond(await getRenewalDraftHistory(req.params.caseId), null);
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi lấy lịch sử hợp đồng dự thảo");
  }
};

export const assignDraft = async (req, res) => {
  try {
    return respond(
      await assignDraftWriter(req.user, withBodyContext(req)),
      "Đã phân công soạn thảo hợp đồng.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi phân công soạn thảo");
  }
};

export const respondAssignment = async (req, res) => {
  try {
    return respond(
      await respondDraftAssignment(req.user, withBodyContext(req)),
      "Đã ghi nhận phản hồi phân công soạn thảo.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi phản hồi phân công");
  }
};

export const saveDraftVersion = async (req, res) => {
  try {
    return respond(
      await saveDraftContractVersion(req.user, withBodyContext(req), req.file),
      "Đã lưu phiên bản hợp đồng dự thảo.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi lưu phiên bản hợp đồng");
  }
};

export const submitDraftReview = async (req, res) => {
  try {
    return respond(
      await submitDraftForEmployeeReview(req.user, withBodyContext(req)),
      "Đã gửi hợp đồng dự thảo cho nhân viên xem xét.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi gửi hợp đồng cho nhân viên");
  }
};

export const employeeDraftReview = async (req, res) => {
  try {
    return respond(
      await recordEmployeeDraftReview(req.user, withBodyContext(req)),
      "Đã ghi nhận phản hồi xem xét hợp đồng.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi ghi nhận xem xét hợp đồng");
  }
};

export const assignContractSigners = async (req, res) => {
  try {
    return respond(
      await assignSigners(req.user, withBodyContext(req)),
      "Đã phân công ký hợp đồng.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi phân công ký hợp đồng");
  }
};

export const markReadyToSign = async (req, res) => {
  try {
    return respond(
      await markSigningReady(req.user, withBodyContext(req)),
      "Đã xác nhận sẵn sàng ký.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi xác nhận sẵn sàng ký");
  }
};

export const recordSignature = async (req, res) => {
  try {
    return respond(
      await recordSignatureReference(req.user, withBodyContext(req)),
      "Đã ghi nhận xác nhận ký hợp lệ.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi ghi nhận ký hợp đồng");
  }
};
