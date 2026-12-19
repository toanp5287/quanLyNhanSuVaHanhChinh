import fs from "node:fs";
import path from "node:path";
import jwt from "jsonwebtoken";

import {
  createContract,
  createDraftContract,
  getActiveContractTemplates,
  getContractAccessContext,
  getContractDetail,
  getContractEditorConfig,
  getContractFile,
  getContractFileForToken,
  getContractFileVersion,
  getContractFileVersions,
  getContractOfficialFile,
  getContractSignPreviewPdf,
  getContractSignatures,
  getContractTemplateEditorConfig,
  getContractTemplateFile,
  getContractTemplatePreview,
  getContractFilterOptions,
  getContractList,
  getContractSummary,
  getMyOfficialContractEditorConfig,
  getMyOfficialContractFile,
  getMyOfficialContracts,
  getMyContractApprovalHistory,
  getMyContractSignPreviewPdf,
  getSuggestedContractCode,
  canApproveContracts,
  canManageContracts,
  canSignContracts,
  requestContractEmployeeRevision,
  requestContractSigningRevision,
  reviewContractApproval,
  saveContractFile,
  sendContractToEmployee,
  signContract,
  signContractAsEmployee,
  buildDocxBufferFromText,
  parseUploadedDocxBuffer,
  renderContractTemplatePreviewDocx,
  renderContractTemplatePreviewHtml,
  renderPreviewDocxBuffer,
  saveContractTemplate,
  saveContractTemplateContent,
  saveOnlyOfficeCallbackFile,
  saveOnlyOfficeTemplateCallbackFile,
  submitContractApproval,
  terminateContract,
  updateContractDraft,
  validateContractFilters,
  validateContractPayload,
  validateDraftContractPayload,
} from "../../services/contracts/contracts.service.js";
import { generateContractExportFile } from "../../services/contracts/contract-export.service.js";

const removeUploadedFile = (file) => {
  if (file?.path) {
    fs.promises.unlink(file.path).catch(() => {});
  }
};

const parseTemplateId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const parseContractId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const safeFileName = (value) =>
  String(value || "hop-dong").replace(/["\r\n]/g, "_");

const getDocJwtSecret = () => process.env.ONLYOFFICE_JWT_SECRET || "";

export const listContracts = async (req, res) => {
  const { filters, error } = validateContractFilters(req.query);

  if (error) {
    return res.status(400).json({ success: false, message: error });
  }

  try {
    const user = req.user;
    const canManage = canManageContracts(user);

    const [contracts, summary, options] = await Promise.all([
      getContractList(user, filters),
      getContractSummary(user, filters),
      getContractFilterOptions(user, canManage),
    ]);

    const suggestedContractCode = canManage
      ? await getSuggestedContractCode()
      : null;

    return res.status(200).json({
      success: true,
      data_scope: user.data_scope,
      can_manage: canManage,
      can_approve: canApproveContracts(user),
      can_sign: canSignContracts(user),
      total: contracts.length,
      summary,
      suggested_contract_code: suggestedContractCode,
      filters: options,
      contracts,
    });
  } catch (error) {
    console.error("Lỗi lấy danh sách hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi lấy danh sách hợp đồng",
    });
  }
};

export const getContractDetailHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getContractDetail(req.user, contractId);

    if (result.notFound || result.forbidden) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    return res.status(200).json({
      success: true,
      can_manage: canManageContracts(req.user),
      contract: result.contract,
      renewal_info: result.renewal_info || null,
      file: result.file,
      versions: result.versions || [],
      history: result.history,
      submissions: result.submissions || [],
      approval: result.approval,
      permissions: result.permissions,
      signing: result.signing || null,
    });
  } catch (error) {
    console.error("Lỗi lấy chi tiết hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi lấy chi tiết hợp đồng",
    });
  }
};

export const downloadContractFileHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getContractFile(req.user, contractId);

    if (result.notFound || result.forbidden) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Hợp đồng này chưa có file đính kèm",
      });
    }

    res.setHeader("Cache-Control", "no-store");
    if (result.buffer) {
      const fileName = safeFileName(result.fileName || "hop-dong.pdf");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", result.mimeType || "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(result.fileName || "hop-dong.pdf")}`,
      );
      return res.status(200).send(result.buffer);
    }
    return res.download(result.filePath, result.fileName);
  } catch (error) {
    console.error("Lỗi tải file hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi tải file hợp đồng",
    });
  }
};

export const listContractVersionsHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const context = await getContractAccessContext(req.user, contractId);
    if (context.notFound || !context.permissions.canView) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    const versions = await getContractFileVersions(contractId);
    return res.status(200).json({ success: true, versions });
  } catch (error) {
    console.error("Lỗi lấy danh sách phiên bản hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi lấy danh sách phiên bản hợp đồng",
    });
  }
};

export const downloadContractVersionHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);
  const fileId = parseContractId(req.params.fileId);

  if (!contractId || !fileId) {
    return res.status(400).json({
      success: false,
      message: "Phiên bản hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getContractFileVersion(req.user, contractId, fileId);

    if (result.notFound || result.forbidden || result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phiên bản file hợp đồng",
      });
    }

    res.setHeader("Cache-Control", "no-store");
    if (result.buffer) {
      const fileName = safeFileName(result.fileName || "hop-dong.pdf");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", result.mimeType || "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(result.fileName || "hop-dong.pdf")}`,
      );
      return res.status(200).send(result.buffer);
    }
    return res.download(result.filePath, result.fileName);
  } catch (error) {
    console.error("Lỗi tải phiên bản file hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi tải phiên bản file hợp đồng",
    });
  }
};

export const downloadContractOfficialFileHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getContractOfficialFile(req.user, contractId, req.query?.party);

    if (result.notFound || result.forbidden) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Hợp đồng này chưa có bản hợp đồng chính thức",
      });
    }

    res.setHeader("Cache-Control", "no-store");
    if (result.buffer) {
      const fileName = safeFileName(result.fileName || "hop-dong.pdf");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", result.mimeType || "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(result.fileName || "hop-dong.pdf")}`,
      );
      return res.status(200).send(result.buffer);
    }
    return res.download(result.filePath, result.fileName);
  } catch (error) {
    console.error("Lỗi tải bản hợp đồng chính thức:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi tải bản hợp đồng chính thức",
    });
  }
};

const sendSignPreviewResponse = (res, result) => {
  if (result.missingEmployee) {
    return res.status(403).json({
      success: false,
      message: "Không xác định được nhân viên từ phiên đăng nhập",
    });
  }

  if (result.notFound) {
    return res.status(404).json({
      success: false,
      message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
    });
  }

  if (result.forbidden) {
    return res.status(403).json({
      success: false,
      message: result.reason || "Bạn không có quyền xem trước hợp đồng này",
    });
  }

  if (result.invalidState) {
    return res.status(409).json({
      success: false,
      message: "Hợp đồng không ở trạng thái chờ ký hoặc đã được xử lý",
      approval: result.approval || null,
    });
  }

  if (result.alreadySigned) {
    return res.status(409).json({
      success: false,
      message: "Hợp đồng đã được ký ở bước này",
    });
  }

  if (result.missingFile) {
    return res.status(404).json({
      success: false,
      message: "Không tìm thấy file hợp đồng để xem trước",
    });
  }

  if (result.unsupported) {
    return res.status(422).json({
      success: false,
      message: "Không thể tạo PDF xem trước từ định dạng file hiện tại",
    });
  }

  if (result.unsupportedPdfPageFormat) {
    return res.status(422).json({
      success: false,
      code: "UNSUPPORTED_PDF_PAGE_FORMAT",
      message: "Tài liệu không đúng định dạng A4 trang đứng. Vui lòng điều chỉnh lại PDF trước khi ký.",
      details: result.details || null,
    });
  }

  if (result.invalidPdf) {
    return res.status(422).json({
      success: false,
      code: "INVALID_PDF",
      message: "File PDF không hợp lệ hoặc không đọc được. Vui lòng kiểm tra lại tài liệu.",
    });
  }

  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("X-Sign-Preview-Hash", result.sourceHash || "");
  res.setHeader("X-Sign-Preview-Token", result.previewToken || "");
  if (result.previewPath) res.setHeader("X-Sign-Preview-Path", encodeURIComponent(result.previewPath));
  res.setHeader("Content-Disposition", `inline; filename="${safeFileName(result.fileName || "hop-dong-preview.pdf")}"`);
  return res.status(200).send(result.buffer);
};

export const getContractSignPreviewHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getContractSignPreviewPdf(req.user, contractId);
    return sendSignPreviewResponse(res, result);
  } catch (error) {
    console.error("Lỗi tạo PDF xem trước ký hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi tạo PDF xem trước",
    });
  }
};

export const getMyContractSignPreviewHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getMyContractSignPreviewPdf(req.user, contractId);
    return sendSignPreviewResponse(res, result);
  } catch (error) {
    console.error("Lỗi tạo PDF xem trước ký hợp đồng nhân viên:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi tạo PDF xem trước",
    });
  }
};

export const listMyOfficialContracts = async (_req, res) => {
  try {
    const result = await getMyOfficialContracts(_req.user);

    if (result.missingEmployee) {
      return res.status(403).json({
        success: false,
        message: "Không xác định được nhân viên từ phiên đăng nhập",
      });
    }

    return res.status(200).json({
      success: true,
      data_scope: "SELF",
      total: result.contracts.length,
      contracts: result.contracts,
    });
  } catch (error) {
    console.error("Lỗi lấy hợp đồng chính thức của nhân viên:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi lấy hợp đồng của bạn",
    });
  }
};

export const getMyContractHistoryHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getMyContractApprovalHistory(req.user, contractId);

    if (result.missingEmployee) {
      return res.status(403).json({
        success: false,
        message: "Không xác định được nhân viên từ phiên đăng nhập",
      });
    }

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("Lỗi lấy lịch sử duyệt hợp đồng của nhân viên:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi lấy lịch sử duyệt hợp đồng",
    });
  }
};

export const viewMyOfficialContractFileHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getMyOfficialContractFile(req.user, contractId);

    if (result.missingEmployee) {
      return res.status(403).json({
        success: false,
        message: "Không xác định được nhân viên từ phiên đăng nhập",
      });
    }

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Hợp đồng này chưa có bản hợp đồng chính thức",
      });
    }

    const fileName = safeFileName(result.fileName);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", result.mimeType || "application/octet-stream");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
    );
    if (result.buffer) {
      return res.status(200).send(result.buffer);
    }
    return res.sendFile(result.filePath);
  } catch (error) {
    console.error("Lỗi xem bản hợp đồng chính thức:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi xem hợp đồng",
    });
  }
};

export const downloadMyOfficialContractFileHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getMyOfficialContractFile(req.user, contractId);

    if (result.missingEmployee) {
      return res.status(403).json({
        success: false,
        message: "Không xác định được nhân viên từ phiên đăng nhập",
      });
    }

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Hợp đồng này chưa có bản hợp đồng chính thức",
      });
    }

    res.setHeader("Cache-Control", "no-store");
    if (result.buffer) {
      const fileName = safeFileName(result.fileName || "hop-dong.pdf");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", result.mimeType || "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(result.fileName || "hop-dong.pdf")}`,
      );
      return res.status(200).send(result.buffer);
    }
    return res.download(result.filePath, result.fileName);
  } catch (error) {
    console.error("Lỗi tải bản hợp đồng chính thức của nhân viên:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi tải hợp đồng",
    });
  }
};

export const getMyOfficialContractEditorConfigHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getMyOfficialContractEditorConfig(req.user, contractId);

    if (result.missingEmployee) {
      return res.status(403).json({
        success: false,
        message: "Không xác định được nhân viên từ phiên đăng nhập",
      });
    }

    if (result.notFound || result.forbidden) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Hợp đồng này chưa có bản hợp đồng chính thức",
      });
    }

    if (result.unsupported) {
      return res.status(400).json({
        success: false,
        message: "Chỉ hỗ trợ xem trực tiếp file DOCX trên trình xem tài liệu",
      });
    }

    if (result.disabled) {
      return res.status(503).json({
        success: false,
        onlyoffice_configured: false,
        message: "ONLYOFFICE chưa được cấu hình",
      });
    }

    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    console.error("Lỗi tạo trình xem hợp đồng chính thức:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi mở trình xem tài liệu",
    });
  }
};

export const listContractSignaturesHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const context = await getContractAccessContext(req.user, contractId);
    if (context.notFound || !context.permissions.canView) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    const signatures = await getContractSignatures(contractId);
    return res.status(200).json({ success: true, signatures });
  } catch (error) {
    console.error("Lỗi lấy lịch sử ký hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi lấy lịch sử ký hợp đồng",
    });
  }
};

const sendContractSignResult = (res, result, { isEmployee = false } = {}) => {
  if (result.missingEmployee) {
    return res.status(403).json({
      success: false,
      message: "Không xác định được nhân viên từ phiên đăng nhập",
    });
  }

  if (result.notFound) {
    return res.status(404).json({
      success: false,
      message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
    });
  }

  if (result.forbidden || result.missingReviewer || result.missingSigner) {
    return res.status(403).json({
      success: false,
      message:
        result.reason ||
        (result.missingSigner
          ? "Không xác định được người ký từ phiên đăng nhập"
          : isEmployee
            ? "Bạn không có quyền ký hợp đồng này"
            : "Chỉ Giám đốc được ký hợp đồng"),
    });
  }

  if (result.invalidState) {
    return res.status(409).json({
      success: false,
      message: "Hợp đồng không ở trạng thái chờ ký hoặc đã được xử lý",
      approval: result.approval || null,
    });
  }

  if (result.alreadySigned) {
    return res.status(409).json({
      success: false,
      message: isEmployee
        ? "Bạn đã ký phiên bản hợp đồng này"
        : "Hợp đồng đã được ký chính thức",
    });
  }

  if (result.missingFile) {
    return res.status(404).json({
      success: false,
      message: isEmployee
        ? "Không tìm thấy file hợp đồng để ký"
        : "Không tìm thấy file hợp đồng đã được Giám đốc phê duyệt",
    });
  }

  if (result.confirmationRequired) {
    return res.status(422).json({
      success: false,
      message: "Vui lòng xác nhận trước khi ký hợp đồng",
    });
  }

  if (result.signatureRequired || result.invalidSignature) {
    return res.status(422).json({
      success: false,
      message: result.signatureRequired
        ? "Vui lòng ký vào khung chữ ký trước khi xác nhận"
        : "Chữ ký không hợp lệ. Vui lòng ký lại.",
    });
  }

  if (result.invalidSignaturePlacement) {
    return res.status(422).json({
      success: false,
      message: "Vị trí chữ ký trên PDF không hợp lệ",
    });
  }

  if (result.previewRequired || result.invalidPreview) {
    return res.status(422).json({
      success: false,
      message: "Bản xem trước PDF đã hết hạn hoặc không hợp lệ. Vui lòng tải lại bản xem trước trước khi ký.",
    });
  }

  if (result.unsupportedPdfPageFormat) {
    return res.status(422).json({
      success: false,
      code: "UNSUPPORTED_PDF_PAGE_FORMAT",
      message: "Tài liệu không đúng định dạng A4 trang đứng. Vui lòng điều chỉnh lại PDF trước khi ký.",
      details: result.details || null,
    });
  }

  if (result.invalidPdf) {
    return res.status(422).json({
      success: false,
      code: "INVALID_PDF",
      message: "File PDF không hợp lệ hoặc không đọc được. Vui lòng kiểm tra lại tài liệu.",
    });
  }

  if (result.officialPdfRequired) {
    return res.status(501).json({
      success: false,
      message: "Chưa thể tạo PDF chính thức đã chèn chữ ký.",
    });
  }

  if (result.unsupportedOfficialSource) {
    return res.status(422).json({
      success: false,
      message: "Không thể tạo PDF từ định dạng file hiện tại",
    });
  }

  return res.status(200).json({
    success: true,
    message: isEmployee
      ? "Bạn đã ký xác nhận hợp đồng thành công và gửi thông báo cho HR."
      : "Đã ký chính thức hợp đồng. Đây là xác nhận nội bộ, không phải chữ ký số.",
    signature_id: result.signature_id,
    signed_at: result.signed_at,
    signer_id: result.signer_id,
    signer_name: result.signer_name,
    signer_role: result.signer_role,
    signer_party: result.signer_party || (isEmployee ? "EMPLOYEE" : "COMPANY"),
    signature_method: result.signature_method,
    submission_id: result.submission_id || null,
    version_id: result.version_id,
    version_no: result.version_no,
    official_file_name: result.official_file_name,
    approval: result.approval,
    permissions: result.permissions || null,
  });
};

export const signContractHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await signContract(req.user, contractId, req.body || {});
    return sendContractSignResult(res, result, { isEmployee: false });
  } catch (error) {
    console.error("Lỗi ký hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi ký hợp đồng",
    });
  }
};

export const signMyContractHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await signContractAsEmployee(req.user, contractId, req.body || {});
    return sendContractSignResult(res, result, { isEmployee: true });
  } catch (error) {
    console.error("Lỗi nhân viên ký hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi ký hợp đồng",
    });
  }
};

export const requestMyContractRevisionHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await requestContractEmployeeRevision(
      req.user,
      contractId,
      req.body || {},
    );

    if (result.missingEmployee) {
      return res.status(403).json({
        success: false,
        message: "Không xác định được nhân viên từ phiên đăng nhập",
      });
    }

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.invalidState) {
      return res.status(400).json({
        success: false,
        message:
          result.reason ||
          "Nhân viên chưa ký xác nhận hợp đồng, chưa thể trình Giám đốc",
      });
    }

    if (result.forbidden) {
      return res.status(403).json({
        success: false,
        message: result.reason || "Bạn không có quyền gửi yêu cầu chỉnh sửa hợp đồng này",
      });
    }

    if (result.invalidState) {
      return res.status(409).json({
        success: false,
        message: "Hợp đồng không ở trạng thái chờ nhân viên ký",
      });
    }

    if (result.validationErrors?.length) {
      return res.status(422).json({
        success: false,
        message: result.validationErrors[0],
        errors: result.validationErrors,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Đã gửi yêu cầu bổ sung/chỉnh sửa hợp đồng cho HR",
      approval: result.approval,
      note: result.note,
    });
  } catch (error) {
    console.error("Lỗi gửi yêu cầu bổ sung hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi gửi yêu cầu bổ sung hợp đồng",
    });
  }
};

export const requestContractSigningRevisionHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await requestContractSigningRevision(
      req.user,
      contractId,
      req.body || {},
    );

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.forbidden || result.missingSigner) {
      return res.status(403).json({
        success: false,
        message:
          result.reason ||
          (result.missingSigner
            ? "Không xác định được người ký từ phiên đăng nhập"
            : "Chỉ Giám đốc được yêu cầu chỉnh sửa hợp đồng"),
      });
    }

    if (result.invalidState || result.alreadySigned) {
      return res.status(409).json({
        success: false,
        message: "Hợp đồng không ở trạng thái chờ ký hoặc đã được xử lý",
      });
    }

    if (result.validationErrors?.length) {
      return res.status(422).json({
        success: false,
        message: "Vui lòng cung cấp đầy đủ thông tin yêu cầu chỉnh sửa",
        errors: result.validationErrors,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Đã gửi yêu cầu chỉnh sửa cho HR",
      approval: result.approval,
      permissions: result.permissions,
    });
  } catch (error) {
    console.error("Lỗi gửi yêu cầu chỉnh sửa hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi gửi yêu cầu chỉnh sửa hợp đồng",
    });
  }
};

export const uploadContractFileHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);
  const fail = (status, message) => {
    removeUploadedFile(req.file);
    return res.status(status).json({ success: false, message });
  };

  if (!contractId) {
    return fail(400, "Hợp đồng không hợp lệ");
  }

  if (!req.file) {
    return fail(400, "Vui lòng chọn file DOCX hoặc PDF để upload");
  }

  if (!/\.(docx|pdf)$/i.test(path.extname(req.file.originalname || ""))) {
    return fail(400, "Chỉ chấp nhận file hợp đồng định dạng .docx hoặc .pdf");
  }

  try {
    const result = await saveContractFile(req.user, contractId, req.file, {
      fromEditor: String(req.body?.edit_source || "").toLowerCase() === "editor",
    });

    if (result.notFound) {
      return fail(
        404,
        "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      );
    }

    if (result.invalidState) {
      return res.status(400).json({
        success: false,
        message:
          result.reason ||
          "Nhân viên chưa ký xác nhận hợp đồng, chưa thể trình Giám đốc",
      });
    }

    if (result.forbidden) {
      return fail(
        403,
        "Trạng thái hợp đồng hiện tại không cho phép chỉnh sửa file",
      );
    }

    if (result.invalidFile) {
      return fail(400, "Chỉ chấp nhận file hợp đồng định dạng .docx hoặc .pdf");
    }

    if (result.missingActor) {
      return fail(
        403,
        result.reason || "Không xác định được người thực hiện từ phiên đăng nhập",
      );
    }

    return res.status(200).json({
      success: true,
      message: "Đã lưu file hợp đồng và cập nhật lịch sử",
      file: result.file,
    });
  } catch (error) {
    console.error("Lỗi lưu file hợp đồng:", error);
    return fail(500, "Có lỗi xảy ra khi lưu file hợp đồng");
  }
};

export const sendContractToEmployeeHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await sendContractToEmployee(
      req.user,
      contractId,
      req.body?.note,
    );

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.invalidState) {
      return res.status(400).json({
        success: false,
        message:
          result.reason ||
          "Nhân viên chưa ký xác nhận hợp đồng, chưa thể trình Giám đốc",
      });
    }

    if (result.forbidden) {
      return res.status(403).json({
        success: false,
        message: result.reason || "Trạng thái hợp đồng hiện tại không cho phép gửi nhân viên ký",
      });
    }

    if (result.validationErrors?.length) {
      return res.status(422).json({
        success: false,
        message: "Hợp đồng chưa đủ điều kiện gửi nhân viên ký",
        errors: result.validationErrors,
      });
    }

    if (result.missingCreator) {
      return res.status(403).json({
        success: false,
        message: "Tài khoản chưa liên kết hồ sơ nhân sự để gửi hợp đồng",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Đã gửi hợp đồng cho nhân viên xem xét và ký xác nhận",
      contractId: result.contractId,
      sentAt: result.sentAt,
      approval: result.approval,
    });
  } catch (error) {
    console.error("Lỗi gửi hợp đồng cho nhân viên ký:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi gửi hợp đồng cho nhân viên ký",
    });
  }
};

export const submitContractApprovalHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await submitContractApproval(
      req.user,
      contractId,
      req.body?.note,
    );

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.invalidState) {
      return res.status(400).json({
        success: false,
        message:
          result.reason ||
          "Nhân viên chưa ký xác nhận hợp đồng, chưa thể trình Giám đốc",
      });
    }

    if (result.forbidden) {
      return res.status(403).json({
        success: false,
        message: result.reason || "Trạng thái hợp đồng hiện tại không cho phép gửi duyệt",
      });
    }

    if (result.alreadyPending) {
      return res.status(409).json({
        success: false,
        message: "Hợp đồng đã có yêu cầu duyệt đang chờ xử lý",
      });
    }

    if (result.staleVersion) {
      return res.status(422).json({
        success: false,
        message: result.reason || "Cần cập nhật file hợp đồng trước khi gửi duyệt lại",
      });
    }

    if (result.validationErrors?.length) {
      return res.status(422).json({
        success: false,
        message: "Hợp đồng chưa đủ điều kiện gửi Giám đốc duyệt",
        errors: result.validationErrors,
      });
    }

    if (result.missingCreator) {
      return res.status(403).json({
        success: false,
        message: "Tài khoản chưa liên kết hồ sơ nhân sự để gửi duyệt",
      });
    }

    return res.status(201).json({
      success: true,
      message: "Đã gửi hợp đồng cho Giám đốc phê duyệt",
      submissionId: result.submissionId,
      approvalRound: result.approvalRound,
      submittedAt: result.submittedAt,
      approval: result.approval,
      permissions: result.permissions,
    });
  } catch (error) {
    console.error("Lỗi gửi duyệt hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi gửi duyệt hợp đồng",
    });
  }
};

const handleContractReview = async (req, res, decision) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await reviewContractApproval(
      req.user,
      contractId,
      decision,
      req.body || {},
    );

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.invalidDecision) {
      return res.status(400).json({
        success: false,
        message: "Quyết định phê duyệt không hợp lệ",
      });
    }

    if (result.forbidden || result.missingReviewer) {
      return res.status(403).json({
        success: false,
        message:
          result.reason ||
          (result.missingReviewer
            ? "Không xác định được người duyệt từ phiên đăng nhập"
            : "Chỉ Giám đốc được phê duyệt hợp đồng"),
      });
    }

    if (result.invalidState) {
      return res.status(409).json({
        success: false,
        message: "Yêu cầu duyệt không còn hiệu lực hoặc đã được xử lý",
        approval: result.approval || null,
      });
    }

    if (result.validationErrors?.length) {
      return res.status(422).json({
        success: false,
        message:
          decision === "APPROVE"
            ? "Không thể phê duyệt hợp đồng"
            : "Vui lòng cung cấp đầy đủ thông tin từ chối",
        errors: result.validationErrors,
      });
    }

    return res.status(200).json({
      success: true,
      message:
        decision === "APPROVE"
          ? "Đã phê duyệt hợp đồng"
          : "Đã từ chối hợp đồng và gửi yêu cầu chỉnh sửa",
      decision: result.decision,
      submissionId: result.submissionId,
      approvalRound: result.approvalRound,
      decidedAt: result.decidedAt,
      approval: result.approval,
      permissions: result.permissions,
    });
  } catch (error) {
    console.error("Lỗi phê duyệt hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi phê duyệt hợp đồng",
    });
  }
};

export const approveContractApprovalHandler = (req, res) =>
  handleContractReview(req, res, "APPROVE");

export const rejectContractApprovalHandler = (req, res) =>
  handleContractReview(req, res, "REJECT");

export const getContractEditorConfigHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getContractEditorConfig(
      req.user,
      contractId,
      req.query.mode === "edit" ? "edit" : "view",
      parseContractId(req.query.versionId),
    );

    if (result.notFound || result.forbidden) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Hợp đồng này chưa có file DOCX để xem",
      });
    }

    if (result.unsupported) {
      return res.status(400).json({
        success: false,
        message: "ONLYOFFICE chỉ hỗ trợ xem trực tiếp file DOCX",
      });
    }

    if (result.disabled) {
      return res.status(503).json({
        success: false,
        onlyoffice_configured: false,
        message: "ONLYOFFICE chưa được cấu hình",
      });
    }

    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    console.error("Lỗi tạo cấu hình ONLYOFFICE:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi mở trình xem tài liệu",
    });
  }
};

export const getContractFileByTokenHandler = async (req, res) => {
  try {
    const result = await getContractFileForToken(req.params.token);

    if (result.invalidToken) {
      return res.status(401).json({ success: false, message: "Link không hợp lệ" });
    }

    const isTemplateFile = result.purpose === "template";

    if (result.notFound || result.forbidden) {
      return res.status(404).json({
        success: false,
        message: isTemplateFile
          ? "Không tìm thấy mẫu hợp đồng"
          : "Không tìm thấy file hợp đồng",
      });
    }

    if (result.missingFile) {
      return res.status(404).json({
        success: false,
        message: isTemplateFile
          ? "Mẫu hợp đồng này chưa có file"
          : "Hợp đồng này chưa có file đính kèm",
      });
    }

    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", result.mimeType || "application/octet-stream");
    res.setHeader(
      "Content-Disposition",
      `inline; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
    );
    return res.sendFile(result.filePath);
  } catch (error) {
    console.error("Lỗi đọc file hợp đồng cho ONLYOFFICE:", error);
    return res.status(401).json({ success: false, message: "Link không hợp lệ" });
  }
};

export const onlyOfficeCallbackHandler = async (req, res) => {
  const secret = getDocJwtSecret();
  if (!secret) {
    return res.status(503).json({ error: 1, message: "Chưa cấu hình ONLYOFFICE" });
  }

  try {
    const payload = jwt.verify(String(req.query.token || ""), secret);
    const isTemplateCallback = payload?.purpose === "onlyoffice_template_edit";
    if (payload?.purpose !== "onlyoffice_edit" && !isTemplateCallback) {
      return res.status(401).json({ error: 1, message: "Token không hợp lệ" });
    }

    if (!req.body?.token) {
      return res.status(401).json({ error: 1, message: "Thiếu token ONLYOFFICE" });
    }
    const body = jwt.verify(String(req.body.token), secret);
    const result = isTemplateCallback
      ? await saveOnlyOfficeTemplateCallbackFile(payload, body)
      : await saveOnlyOfficeCallbackFile(payload, body);

    if (
      result.forbidden ||
      result.invalidUrl ||
      result.downloadFailed ||
      result.invalidFile ||
      result.notFound ||
      result.invalidToken
    ) {
      return res.status(403).json({ error: 1, message: "Không thể lưu file chỉnh sửa" });
    }

    return res.status(200).json({ error: 0 });
  } catch (error) {
    console.error("Lỗi callback ONLYOFFICE:", error);
    return res.status(401).json({ error: 1, message: "Callback không hợp lệ" });
  }
};

export const listContractTemplatesHandler = async (_req, res) => {
  try {
    const templates = await getActiveContractTemplates();

    return res.status(200).json({
      success: true,
      templates,
    });
  } catch (error) {
    console.error("Lỗi lấy mẫu hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi lấy danh sách mẫu hợp đồng",
    });
  }
};

export const parseUploadedDocxHandler = async (req, res) => {
  try {
    if (!req.file?.path) {
      return res.status(400).json({ success: false, message: "Thiếu file DOCX" });
    }
    const sourceBuffer = await fs.promises.readFile(req.file.path);
    await fs.promises.unlink(req.file.path).catch(() => {});

    let payload = null;
    if (req.body?.payload) {
      try {
        payload =
          typeof req.body.payload === "string"
            ? JSON.parse(req.body.payload)
            : req.body.payload;
      } catch {
        payload = null;
      }
    } else if (req.body && Object.keys(req.body).length) {
      payload = req.body;
    }

    const finalBuffer = payload
      ? renderPreviewDocxBuffer(sourceBuffer, payload)
      : sourceBuffer;
    const parsed = parseUploadedDocxBuffer(finalBuffer);
    return res.json({ success: true, ...parsed });
  } catch (error) {
    if (req.file?.path) await fs.promises.unlink(req.file.path).catch(() => {});
    return res.status(400).json({
      success: false,
      message: error?.message || "Không thể đọc nội dung file DOCX",
    });
  }
};

export const previewContractTemplateHtmlHandler = async (req, res) => {
  const templateId = parseTemplateId(req.params.id);

  if (!templateId) {
    return res.status(400).json({
      success: false,
      message: "Mẫu hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await renderContractTemplatePreviewHtml(templateId, req.body || {});
    if (result.notFound || result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy file mẫu hợp đồng",
      });
    }

    return res.status(200).json(result);
  } catch (error) {
    console.error("Lỗi tạo HTML xem trước mẫu hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: error?.message || "Không thể đọc nội dung hợp đồng mẫu",
    });
  }
};

export const previewContractTemplateDocxHandler = async (req, res) => {
  const templateId = parseTemplateId(req.params.id);

  if (!templateId) {
    return res.status(400).json({
      success: false,
      message: "Mẫu hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await renderContractTemplatePreviewDocx(templateId, req.body || {});
    if (result.notFound || result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy file mẫu hợp đồng",
      });
    }

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    res.setHeader("Cache-Control", "no-store");
    return res.send(result.buffer);
  } catch (error) {
    console.error("Lỗi tạo bản xem trước DOCX mẫu hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: error?.message || "Không thể tạo bản xem trước hợp đồng mẫu",
    });
  }
};

export const previewUploadedDocxHandler = async (req, res) => {
  try {
    if (!req.file?.path) {
      return res.status(400).json({ success: false, message: "Thiếu file DOCX" });
    }
    const sourceBuffer = await fs.promises.readFile(req.file.path);
    await fs.promises.unlink(req.file.path).catch(() => {});

    let payload = {};
    if (req.body?.payload) {
      try {
        payload =
          typeof req.body.payload === "string"
            ? JSON.parse(req.body.payload)
            : req.body.payload;
      } catch {
        payload = req.body || {};
      }
    } else {
      payload = req.body || {};
    }

    const buffer = renderPreviewDocxBuffer(sourceBuffer, payload);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    res.setHeader("Cache-Control", "no-store");
    return res.send(buffer);
  } catch (error) {
    if (req.file?.path) await fs.promises.unlink(req.file.path).catch(() => {});
    return res.status(400).json({
      success: false,
      message: error?.message || "Không thể xem trước file DOCX",
    });
  }
};

export const buildDocxFromTextHandler = async (req, res) => {
  try {
    const content = req.body?.content;
    if (typeof content !== "string" || !content.trim()) {
      return res.status(400).json({ success: false, message: "Nội dung văn bản không được để trống" });
    }
    const buffer = await buildDocxBufferFromText(content);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    res.setHeader("Content-Disposition", 'attachment; filename="hop_dong_da_chinh_sua.docx"');
    return res.send(buffer);
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error?.message || "Không thể tạo file DOCX",
    });
  }
};

export const updateContractTemplateContentHandler = async (req, res) => {
  try {
    const content = req.body?.content;
    if (typeof content !== "string" || !content.trim()) {
      return res.status(400).json({
        success: false,
        message: "Nội dung mẫu hợp đồng không được để trống",
      });
    }
    const result = await saveContractTemplateContent(req.params.id, content);
    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy mẫu hợp đồng",
      });
    }
    return res.json({
      success: true,
      message: "Đã lưu nội dung mẫu hợp đồng DOCX thành công",
      template: result.template,
    });
  } catch (error) {
    console.error("Lỗi lưu nội dung mẫu hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: error?.message || "Không thể lưu nội dung mẫu hợp đồng",
    });
  }
};

export const uploadContractTemplateHandler = async (req, res) => {
  const fail = (status, message, extra = {}) => {
    removeUploadedFile(req.file);
    return res.status(status).json({ success: false, message, ...extra });
  };

  if (!req.file) {
    return fail(400, "Vui lòng chọn file DOCX để upload");
  }
  if (!/\.docx$/i.test(path.extname(req.file.originalname || ""))) {
    return fail(400, "Chỉ chấp nhận file mẫu định dạng .docx");
  }

  try {
    const result = await saveContractTemplate(
      req.user,
      req.body || {},
      req.file,
    );

    if (result.invalidType) {
      return fail(400, "Loại hợp đồng không hợp lệ");
    }

    if (result.invalidFile) {
      return fail(400, "File mẫu không đúng định dạng DOCX");
    }

    if (result.needsReplace) {
      return fail(
        409,
        "Loại hợp đồng này đã có mẫu. Bạn có muốn thay thế mẫu hiện tại?",
        { needs_replace: true, template: result.template },
      );
    }

    return res.status(201).json({
      success: true,
      message: result.replaced
        ? "Đã thay thế mẫu hợp đồng thành công"
        : "Đã thêm mẫu hợp đồng thành công",
      template: result.template,
    });
  } catch (error) {
    console.error("Lỗi upload mẫu hợp đồng:", error);
    return fail(500, "Có lỗi xảy ra khi upload mẫu hợp đồng");
  }
};

export const getContractTemplateEditorConfigHandler = async (req, res) => {
  const templateId = parseTemplateId(req.params.id);

  if (!templateId) {
    return res.status(400).json({
      success: false,
      message: "Mẫu hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getContractTemplateEditorConfig(
      req.user,
      templateId,
      req.query || {},
    );

    if (result.invalidState) {
      return res.status(400).json({
        success: false,
        message:
          result.reason ||
          "Nhân viên chưa ký xác nhận hợp đồng, chưa thể trình Giám đốc",
      });
    }

    if (result.forbidden) {
      return res.status(403).json({
        success: false,
        message: result.reason || "Bạn không có quyền quản lý mẫu hợp đồng",
      });
    }

    if (result.notFound || result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy file mẫu hợp đồng",
      });
    }

    if (result.disabled) {
      return res.status(503).json({
        success: false,
        onlyoffice_configured: false,
        message: "ONLYOFFICE chưa được cấu hình",
      });
    }

    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    console.error("Lỗi tạo cấu hình ONLYOFFICE cho mẫu hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể mở trình soạn thảo mẫu hợp đồng",
    });
  }
};

export const previewContractTemplateHandler = async (req, res) => {
  const templateId = parseTemplateId(req.params.id);

  if (!templateId) {
    return res.status(400).json({
      success: false,
      message: "Mẫu hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getContractTemplatePreview(templateId);

    if (result.notFound || result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy file mẫu hợp đồng",
      });
    }

    return res.status(200).json(result);
  } catch (error) {
    console.error("Lỗi đọc mẫu hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi đọc mẫu hợp đồng",
    });
  }
};

export const downloadContractTemplateHandler = async (req, res) => {
  const templateId = parseTemplateId(req.params.id);

  if (!templateId) {
    return res.status(400).json({
      success: false,
      message: "Mẫu hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await getContractTemplateFile(templateId);

    if (result.notFound || result.missingFile) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy file mẫu hợp đồng",
      });
    }

    const fileName = /\.docx$/i.test(result.name)
      ? result.name
      : `${result.name}.docx`;
    return res.download(result.filePath, fileName);
  } catch (error) {
    console.error("Lỗi tải mẫu hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi tải mẫu hợp đồng",
    });
  }
};

export const createDraftContractHandler = async (req, res) => {
  const fail = (status, message) => {
    removeUploadedFile(req.file);
    return res.status(status).json({ success: false, message });
  };

  const { payload, error } = validateDraftContractPayload(
    req.body || {},
    req.file || null,
  );

  if (error) {
    return fail(400, error);
  }

  try {
    const result = await createDraftContract(req.user, payload, req.file || null);

    if (result.offerNotFound) {
      return fail(404, "Không tìm thấy Offer trúng tuyển");
    }

    if (result.offerNotAccepted) {
      return fail(400, "Offer chưa được ứng viên xác nhận đồng ý");
    }

    if (result.offerAlreadyContracted) {
      return fail(409, "Offer này đã được tạo hợp đồng trước đó");
    }

    if (result.candidateNotFound) {
      return fail(404, "Không tìm thấy người trúng tuyển");
    }

    if (result.candidateAlreadyContracted) {
      return fail(409, "Người trúng tuyển này đã được tạo hợp đồng trước đó");
    }

    if (result.notFound) {
      return fail(
        404,
        "Không tìm thấy nhân viên trong phạm vi dữ liệu được phép",
      );
    }

    if (result.duplicateCode) {
      return fail(409, "Mã hợp đồng đã tồn tại, vui lòng kiểm tra lại");
    }

    if (result.internshipTemplateUnavailable) {
      return fail(
        423,
        `Chức năng tạo hợp đồng thực tập đang tạm khóa. HR cần cung cấp file mẫu ID 120001${result.requiredFile ? ` (${result.requiredFile})` : ""}`,
      );
    }

    if (result.invalidFile) {
      return fail(400, "File hợp đồng không đúng định dạng DOCX");
    }

    if (result.invalidTemplate) {
      return fail(
        400,
        "Mẫu hợp đồng không tồn tại hoặc đã ngừng sử dụng",
      );
    }

    if (result.missingTemplateFields) {
      const fields = result.missingTemplateFields
        .map((field) => field.label)
        .join(", ");
      return fail(
        422,
        `Mẫu hợp đồng còn thiếu dữ liệu: ${fields}. Vui lòng bổ sung trước khi lưu.`,
      );
    }

    if (result.inactiveActor) {
      return fail(
        403,
        result.reason || "Người thực hiện không còn trong diện làm việc",
      );
    }

    if (result.missingCreator) {
      return fail(
        403,
        "Tài khoản chưa liên kết hồ sơ nhân sự để tạo hợp đồng",
      );
    }

    return res.status(201).json({
      success: true,
      message: "Đã lưu hợp đồng ở trạng thái bản nháp",
      contract_id: result.contract_id,
      status: "DRAFT",
    });
  } catch (error) {
    console.error("Lỗi lưu bản nháp hợp đồng:", error);
    return fail(500, "Có lỗi xảy ra khi lưu bản nháp hợp đồng");
  }
};

export const createContractHandler = async (req, res) => {
  const { payload, error } = validateContractPayload(req.body || {});

  if (error) {
    return res.status(400).json({ success: false, message: error });
  }

  try {
    const result = await createContract(req.user, payload);

    if (result.offerNotFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy Offer trúng tuyển",
      });
    }

    if (result.offerNotAccepted) {
      return res.status(400).json({
        success: false,
        message: "Offer chưa được ứng viên xác nhận đồng ý",
      });
    }

    if (result.offerAlreadyContracted) {
      return res.status(409).json({
        success: false,
        message: "Offer này đã được tạo hợp đồng trước đó",
      });
    }

    if (result.candidateNotFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy người trúng tuyển",
      });
    }

    if (result.candidateAlreadyContracted) {
      return res.status(409).json({
        success: false,
        message: "Người trúng tuyển này đã được tạo hợp đồng trước đó",
      });
    }

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy nhân viên trong phạm vi dữ liệu được phép",
      });
    }

    if (result.duplicateCode) {
      return res.status(409).json({
        success: false,
        message: "Mã hợp đồng đã tồn tại, vui lòng kiểm tra lại",
      });
    }

    if (result.internshipTemplateUnavailable) {
      return res.status(423).json({
        success: false,
        code: "INTERNSHIP_TEMPLATE_UNAVAILABLE",
        message: `Chức năng tạo hợp đồng thực tập đang tạm khóa. HR cần cung cấp file mẫu ID 120001${result.requiredFile ? ` (${result.requiredFile})` : ""}`,
      });
    }

    if (result.invalidReplacement) {
      return res.status(400).json({
        success: false,
        message: "Hợp đồng được chọn để gia hạn không hợp lệ",
      });
    }

    if (result.inactiveActor) {
      return res.status(403).json({
        success: false,
        message: result.reason || "Người thực hiện không còn trong diện làm việc",
      });
    }

    return res.status(201).json({
      success: true,
      message: "Tạo hợp đồng lao động thành công",
      contract_id: result.contract_id,
    });
  } catch (error) {
    console.error("Lỗi tạo hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi tạo hợp đồng lao động",
    });
  }
};

export const terminateContractHandler = async (req, res) => {
  const contractId = Number(req.params.id);

  if (!Number.isInteger(contractId) || contractId <= 0) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng cần thanh lý không hợp lệ",
    });
  }

  try {
    const result = await terminateContract(req.user, contractId);

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.inactiveActor) {
      return res.status(403).json({
        success: false,
        message: result.reason || "Người thực hiện không còn trong diện làm việc",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Đã thanh lý hợp đồng lao động",
      contract_id: result.contract_id,
    });
  } catch (error) {
    console.error("Lỗi thanh lý hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi thanh lý hợp đồng lao động",
    });
  }
};

export const updateContractHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);

  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  try {
    const result = await updateContractDraft(req.user, contractId, req.body || {});

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }

    if (result.invalidState) {
      return res.status(400).json({
        success: false,
        message:
          result.reason ||
          "Nhân viên chưa ký xác nhận hợp đồng, chưa thể trình Giám đốc",
      });
    }

    if (result.forbidden) {
      return res.status(403).json({
        success: false,
        message: result.reason || "Trạng thái hợp đồng hiện tại không cho phép chỉnh sửa",
      });
    }

    if (result.validationError) {
      return res.status(400).json({
        success: false,
        message: result.validationError,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Đã cập nhật thông tin hợp đồng",
      ...result.detail,
    });
  } catch (error) {
    console.error("Lỗi cập nhật hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: "Có lỗi xảy ra khi cập nhật hợp đồng",
    });
  }
};

export const exportGeneratedContractHandler = async (req, res) => {
  const contractId = parseContractId(req.params.id);
  if (!contractId) {
    return res.status(400).json({
      success: false,
      message: "Hợp đồng không hợp lệ",
    });
  }

  const format = String(req.query.format || "docx").trim().toLowerCase();
  if (!["docx", "pdf", "html"].includes(format)) {
    return res.status(400).json({
      success: false,
      message: "Định dạng xuất hợp đồng chỉ hỗ trợ docx, pdf hoặc html",
    });
  }

  const disposition =
    String(req.query.disposition || "").trim().toLowerCase() === "inline" ||
    format === "html"
      ? "inline"
      : "attachment";

  try {
    const result = await generateContractExportFile(req.user, contractId, format);
    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy hợp đồng trong phạm vi dữ liệu được phép",
      });
    }
    if (result.invalidState) {
      return res.status(400).json({
        success: false,
        message:
          result.reason ||
          "Nhân viên chưa ký xác nhận hợp đồng, chưa thể trình Giám đốc",
      });
    }

    if (result.forbidden) {
      return res.status(403).json({
        success: false,
        message: "Bạn không có quyền xuất tệp hợp đồng này",
      });
    }

    const fileName = safeFileName(result.fileName);
    res.setHeader("Content-Type", result.mimeType);
    res.setHeader(
      "Content-Disposition",
      `${disposition}; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    res.setHeader("Content-Length", String(result.buffer.length));
    return res.status(200).send(result.buffer);
  } catch (error) {
    console.error("Lỗi xuất file hợp đồng chi tiết:", error);
    const status = Number(error?.status) || 500;
    return res.status(status).json({
      success: false,
      message: error?.message || "Có lỗi xảy ra khi soạn và xuất file hợp đồng",
    });
  }
};
