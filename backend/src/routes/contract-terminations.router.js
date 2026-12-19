import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import { CONTRACT_FILE_ROOT } from "../services/contracts/contract-paths.js";
import {
  canManageContracts,
  canViewContracts,
} from "../services/contracts/contracts.service.js";
import { verifyToken } from "../middlewares/auth.middleware.js";
import {
  approveTerminationHandler,
  cancelTerminationHandler,
  checkRenewalConflictHandler,
  completeTerminationHandler,
  createTerminationHandler,
  downloadTerminationFileHandler,
  getTerminationDetailHandler,
  listTerminationsHandler,
  readyToSignTerminationHandler,
  rejectTerminationHandler,
  submitTerminationHandler,
  updateTerminationHandler,
  uploadTerminationFileHandler,
} from "../controllers/contract-terminations/contractTerminations.controller.js";

const storage = multer.diskStorage({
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
    const ext = /\.pdf$/i.test(path.extname(file.originalname || ""))
      ? ".pdf"
      : ".docx";
    callback(null, `termination-${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!/\.(docx|pdf)$/i.test(path.extname(file.originalname || ""))) {
      return callback(new Error("Chỉ chấp nhận file tài liệu .docx hoặc .pdf"));
    }
    return callback(null, true);
  },
}).single("file");

const handleUpload = (req, res, next) => {
  upload(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message:
          error.code === "LIMIT_FILE_SIZE"
            ? "File đính kèm không được vượt quá 15MB"
            : error.message || "Không thể upload file thanh lý",
      });
    }
    return next();
  });
};

const requireViewer = (req, res, next) => {
  if (canViewContracts(req.user) || Number(req.user?.employee_id) > 0) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: "Bạn không có quyền xem thanh lý hợp đồng",
  });
};

const requireManager = (req, res, next) => {
  if (canManageContracts(req.user)) return next();
  return res.status(403).json({
    success: false,
    message: "Bạn không có quyền quản lý thanh lý hợp đồng",
  });
};

const routerContractTerminations = express.Router();

routerContractTerminations.use(verifyToken);

routerContractTerminations.get(
  "/check-renewal-conflict/:contractId",
  requireManager,
  checkRenewalConflictHandler,
);
routerContractTerminations.get("/", requireViewer, listTerminationsHandler);
routerContractTerminations.get("/:id", requireViewer, getTerminationDetailHandler);
routerContractTerminations.get(
  "/:id/files/:category",
  requireViewer,
  downloadTerminationFileHandler,
);

routerContractTerminations.post("/", requireManager, createTerminationHandler);
routerContractTerminations.put("/:id", requireManager, updateTerminationHandler);
routerContractTerminations.post("/:id/submit", requireManager, submitTerminationHandler);
routerContractTerminations.post("/:id/approve", approveTerminationHandler);
routerContractTerminations.post("/:id/reject", rejectTerminationHandler);
routerContractTerminations.post(
  "/:id/ready-to-sign",
  requireManager,
  readyToSignTerminationHandler,
);
routerContractTerminations.post(
  "/:id/complete",
  requireManager,
  completeTerminationHandler,
);
routerContractTerminations.post("/:id/cancel", requireManager, cancelTerminationHandler);
routerContractTerminations.post(
  "/:id/files",
  requireManager,
  handleUpload,
  uploadTerminationFileHandler,
);

export default routerContractTerminations;
