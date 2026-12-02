import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import express from "express";
import multer from "multer";
import {
  CONTRACT_DRAFT_ROOT,
  CONTRACT_FILE_ROOT,
  CONTRACT_TEMPLATE_ROOT,
} from "../services/contracts/contract-paths.js";
import {
  approveContractApprovalHandler,
  createContractHandler,
  createDraftContractHandler,
  downloadContractFileHandler,
  downloadContractOfficialFileHandler,
  downloadContractTemplateHandler,
  downloadContractVersionHandler,
  exportGeneratedContractHandler,
  getContractTemplateEditorConfigHandler,
  getContractDetailHandler,
  getContractEditorConfigHandler,
  getContractFileByTokenHandler,
  getContractSignPreviewHandler,
  getMyOfficialContractEditorConfigHandler,
  getMyContractSignPreviewHandler,
  getMyContractHistoryHandler,
  listContractTemplatesHandler,
  listContractSignaturesHandler,
  listContractVersionsHandler,
  listContracts,
  listMyOfficialContracts,
  onlyOfficeCallbackHandler,
  previewContractTemplateHandler,
  rejectContractApprovalHandler,
  requestContractSigningRevisionHandler,
  requestMyContractRevisionHandler,
  sendContractToEmployeeHandler,
  signContractHandler,
  signMyContractHandler,
  submitContractApprovalHandler,
  terminateContractHandler,
  updateContractHandler,
  downloadMyOfficialContractFileHandler,
  viewMyOfficialContractFileHandler,
  buildDocxFromTextHandler,
  parseUploadedDocxHandler,
  previewContractTemplateDocxHandler,
  previewContractTemplateHtmlHandler,
  previewUploadedDocxHandler,
  uploadContractFileHandler,
  updateContractTemplateContentHandler,
  uploadContractTemplateHandler,
} from "../controllers/contracts/contracts.controller.js";
import { requireRole, verifyToken } from "../middlewares/auth.middleware.js";
import {
  canManageContracts,
  canViewContracts,
} from "../services/contracts/contracts.service.js";

const draftStorage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    const year = String(new Date().getFullYear());
    const directory = path.resolve(CONTRACT_DRAFT_ROOT, year);

    try {
      fs.mkdirSync(directory, { recursive: true });
      callback(null, directory);
    } catch (error) {
      callback(error);
    }
  },
  filename: (_req, file, callback) => {
    callback(null, `${crypto.randomUUID()}.docx`);
  },
});

const draftUpload = multer({
  storage: draftStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!/\.docx$/i.test(path.extname(file.originalname || ""))) {
      return callback(new Error("Chỉ chấp nhận file hợp đồng định dạng .docx"));
    }

    return callback(null, true);
  },
}).single("file");

const handleDraftUpload = (req, res, next) => {
  draftUpload(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message:
          error.code === "LIMIT_FILE_SIZE"
            ? "File hợp đồng không được vượt quá 10MB"
            : error.message || "Không thể upload file hợp đồng",
      });
    }

    return next();
  });
};

const templateStorage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    const directory = CONTRACT_TEMPLATE_ROOT;

    try {
      fs.mkdirSync(directory, { recursive: true });
      callback(null, directory);
    } catch (error) {
      callback(error);
    }
  },
  filename: (_req, file, callback) => {
    callback(null, `${crypto.randomUUID()}.docx`);
  },
});

const templateUpload = multer({
  storage: templateStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!/\.docx$/i.test(path.extname(file.originalname || ""))) {
      return callback(new Error("Chỉ chấp nhận file mẫu định dạng .docx"));
    }

    return callback(null, true);
  },
}).single("templateFile");

const handleTemplateUpload = (req, res, next) => {
  templateUpload(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message:
          error.code === "LIMIT_FILE_SIZE"
            ? "File mẫu hợp đồng không được vượt quá 10MB"
            : error.message || "Không thể upload file mẫu hợp đồng",
      });
    }

    return next();
  });
};

const contractFileStorage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    const year = String(new Date().getFullYear());
    const directory = path.resolve(CONTRACT_FILE_ROOT, year);

    try {
      fs.mkdirSync(directory, { recursive: true });
      callback(null, directory);
    } catch (error) {
      callback(error);
    }
  },
  filename: (_req, file, callback) => {
    const extension = /\.pdf$/i.test(path.extname(file.originalname || ""))
      ? ".pdf"
      : ".docx";
    callback(null, `${crypto.randomUUID()}${extension}`);
  },
});

const contractFileUpload = multer({
  storage: contractFileStorage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!/\.(docx|pdf)$/i.test(path.extname(file.originalname || ""))) {
      return callback(
        new Error("Chỉ chấp nhận file hợp đồng định dạng .docx hoặc .pdf"),
      );
    }

    return callback(null, true);
  },
}).single("file");

const handleContractFileUpload = (req, res, next) => {
  contractFileUpload(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message:
          error.code === "LIMIT_FILE_SIZE"
            ? "File hợp đồng không được vượt quá 15MB"
            : error.message || "Không thể upload file hợp đồng",
      });
    }

    return next();
  });
};

const canListContracts = (req, res, next) => {
  if (canViewContracts(req.user)) {
    return next();
  }

  return res.status(403).json({
    success: false,
    message: "Bạn không có quyền truy cập danh sách hợp đồng",
  });
};

const requireContractManager = (req, res, next) => {
  if (canManageContracts(req.user)) return next();

  return res.status(403).json({
    success: false,
    message: "Bạn không có quyền quản lý hợp đồng",
  });
};

const routerContracts = express.Router();

routerContracts.get("/", verifyToken, canListContracts, listContracts);

routerContracts.get(
  "/templates",
  verifyToken,
  requireContractManager,
  listContractTemplatesHandler,
);

routerContracts.get(
  "/templates/:id/editor-config",
  verifyToken,
  requireContractManager,
  getContractTemplateEditorConfigHandler,
);

routerContracts.get(
  "/templates/:id/preview",
  verifyToken,
  requireContractManager,
  previewContractTemplateHandler,
);

routerContracts.get(
  "/templates/:id/file",
  verifyToken,
  requireContractManager,
  downloadContractTemplateHandler,
);

routerContracts.post(
  "/templates",
  verifyToken,
  requireContractManager,
  handleTemplateUpload,
  uploadContractTemplateHandler,
);

routerContracts.put(
  "/templates/:id/content",
  verifyToken,
  requireContractManager,
  updateContractTemplateContentHandler,
);

routerContracts.post(
  "/templates/parse-docx",
  verifyToken,
  requireContractManager,
  handleTemplateUpload,
  parseUploadedDocxHandler,
);

routerContracts.post(
  "/templates/preview-uploaded-docx",
  verifyToken,
  requireContractManager,
  handleTemplateUpload,
  previewUploadedDocxHandler,
);

routerContracts.post(
  "/templates/:id/preview-docx",
  verifyToken,
  requireContractManager,
  previewContractTemplateDocxHandler,
);

routerContracts.post(
  "/templates/:id/preview-html",
  verifyToken,
  requireContractManager,
  previewContractTemplateHtmlHandler,
);

routerContracts.post(
  "/templates/build-docx",
  verifyToken,
  requireContractManager,
  buildDocxFromTextHandler,
);

routerContracts.post(
  "/draft",
  verifyToken,
  requireContractManager,
  handleDraftUpload,
  createDraftContractHandler,
);

routerContracts.get("/files/:token", getContractFileByTokenHandler);

routerContracts.post(
  "/onlyoffice/callback",
  onlyOfficeCallbackHandler,
);

routerContracts.get("/mine", verifyToken, listMyOfficialContracts);

routerContracts.get(
  "/mine/:id/history",
  verifyToken,
  getMyContractHistoryHandler,
);

routerContracts.get(
  "/mine/:id/official-file",
  verifyToken,
  viewMyOfficialContractFileHandler,
);

routerContracts.get(
  "/mine/:id/official-file/download",
  verifyToken,
  downloadMyOfficialContractFileHandler,
);

routerContracts.get(
  "/mine/:id/sign-preview",
  verifyToken,
  getMyContractSignPreviewHandler,
);

routerContracts.post(
  "/mine/:id/sign",
  verifyToken,
  signMyContractHandler,
);

routerContracts.post(
  "/mine/:id/request-revision",
  verifyToken,
  requestMyContractRevisionHandler,
);

routerContracts.get(
  "/mine/:id/editor-config",
  verifyToken,
  getMyOfficialContractEditorConfigHandler,
);

routerContracts.get(
  "/:id/editor-config",
  verifyToken,
  getContractEditorConfigHandler,
);

routerContracts.get("/:id", verifyToken, getContractDetailHandler);

routerContracts.get(
  "/:id/versions",
  verifyToken,
  listContractVersionsHandler,
);

routerContracts.get(
  "/:id/versions/:fileId/file",
  verifyToken,
  downloadContractVersionHandler,
);

routerContracts.get(
  "/:id/official-file",
  verifyToken,
  downloadContractOfficialFileHandler,
);

routerContracts.get(
  "/:id/sign-preview",
  verifyToken,
  requireRole("DIRECTOR"),
  getContractSignPreviewHandler,
);

routerContracts.get(
  "/:id/signatures",
  verifyToken,
  listContractSignaturesHandler,
);

routerContracts.get("/:id/file", verifyToken, downloadContractFileHandler);

routerContracts.get("/:id/export", verifyToken, exportGeneratedContractHandler);

routerContracts.post(
  "/:id/sign",
  verifyToken,
  requireRole("DIRECTOR"),
  signContractHandler,
);

routerContracts.post(
  "/:id/request-signing-revision",
  verifyToken,
  requireRole("DIRECTOR"),
  requestContractSigningRevisionHandler,
);

routerContracts.post(
  "/:id/file",
  verifyToken,
  requireContractManager,
  handleContractFileUpload,
  uploadContractFileHandler,
);

routerContracts.post(
  "/:id/send-to-employee",
  verifyToken,
  requireContractManager,
  sendContractToEmployeeHandler,
);

routerContracts.post(
  "/:id/submit-approval",
  verifyToken,
  requireContractManager,
  submitContractApprovalHandler,
);

routerContracts.post(
  "/:id/approve",
  verifyToken,
  requireRole("DIRECTOR"),
  approveContractApprovalHandler,
);

routerContracts.post(
  "/:id/reject",
  verifyToken,
  requireRole("DIRECTOR"),
  rejectContractApprovalHandler,
);

routerContracts.post(
  "/",
  verifyToken,
  requireContractManager,
  createContractHandler,
);

routerContracts.put(
  "/:id/terminate",
  verifyToken,
  requireContractManager,
  terminateContractHandler,
);

routerContracts.put(
  "/:id",
  verifyToken,
  requireContractManager,
  updateContractHandler,
);

export default routerContracts;
