import fs from "node:fs";
import path from "node:path";
import {
  downloadRenewalDraftFile,
  getEmployeeRenewalDraft,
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
  completeRenewalSigning,
  directorApproveAndSignRenewal,
  listPendingDirectorRenewalContracts,
  recordSignatureReference,
  submitRenewalToDirector,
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
    return respond(res, await getRenewalDraft(req.user, req.params.caseId), null);
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi lấy hợp đồng dự thảo tái ký");
  }
};

export const getEmployeeDraft = async (req, res) => {
  try {
    return respond(res, await getEmployeeRenewalDraft(req.user, req.params.caseId), null);
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi lấy thông tin hợp đồng mới để xem xét");
  }
};

export const downloadDraftFile = async (req, res) => {
  try {
    const fileInfo = await downloadRenewalDraftFile(
      req.user,
      req.params.caseId,
      req.params.fileId,
    );
    const resolved = path.resolve(process.cwd(), fileInfo.file_path);
    if (!fs.existsSync(resolved)) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy tệp hợp đồng trên hệ thống.",
      });
    }
    return res.download(resolved, fileInfo.file_name || path.basename(resolved));
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi tải tệp hợp đồng tái ký");
  }
};

export const getDraftHistory = async (req, res) => {
  try {
    return respond(res, await getRenewalDraftHistory(req.params.caseId), null);
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi lấy lịch sử hợp đồng dự thảo");
  }
};

export const assignDraft = async (req, res) => {
  try {
    return respond(
      res,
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
      res,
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
      res,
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
      res,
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
      res,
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
      res,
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
      res,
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
      res,
      await recordSignatureReference(req.user, withBodyContext(req)),
      "Đã ghi nhận xác nhận ký hợp lệ.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi ghi nhận ký hợp đồng");
  }
};

export const completeSigning = async (req, res) => {
  try {
    return respond(
      res,
      await completeRenewalSigning(req.user, withBodyContext(req), req.file),
      "Đã hoàn tất ký kết và lưu hợp đồng mới vào hệ thống. Hợp đồng cũ và toàn bộ lịch sử được giữ nguyên.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi hoàn tất ký kết hợp đồng tái ký");
  }
};

export const submitDraftToDirector = async (req, res) => {
  try {
    return respond(
      res,
      await submitRenewalToDirector(req.user, withBodyContext(req)),
      "Đã trình hợp đồng tái ký (nhân viên đã ký) lên Giám đốc duyệt & ký.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi trình Giám đốc duyệt & ký hợp đồng tái ký");
  }
};

export const directorSignRenewal = async (req, res) => {
  try {
    return respond(
      res,
      await directorApproveAndSignRenewal(req.user, withBodyContext(req)),
      "Giám đốc đã duyệt & ký chốt hợp đồng tái ký thành công.",
    );
  } catch (error) {
    return errorResponse(res, error, "Có lỗi khi Giám đốc duyệt & ký hợp đồng tái ký");
  }
};

export const getPendingDirectorRenewals = async (req, res) => {
  try {
    const data = await listPendingDirectorRenewalContracts(req.user);
    return res.json({ success: true, data });
  } catch (error) {
    return errorResponse(
      res,
      error,
      "Không thể tải danh sách hợp đồng tái ký chờ Giám đốc duyệt & ký",
    );
  }
};
