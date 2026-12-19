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
  activateAppendixHandler,
  approveAppendixHandler,
  cancelAppendixHandler,
  createAppendixHandler,
  downloadAppendixFileHandler,
  getAppendixDetailHandler,
  listAppendicesHandler,
  rejectAppendixHandler,
  signAppendixHandler,
  submitAppendixHandler,
  updateAppendixHandler,
  uploadAppendixFileHandler,
} from "../controllers/contract-appendices/contractAppendices.controller.js";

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
    callback(null, `appendix-${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!/\.(docx|pdf)$/i.test(path.extname(file.originalname || ""))) {
      return callback(new Error("Chỉ chấp nhận file phụ lục .docx hoặc .pdf"));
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
            ? "File phụ lục không được vượt quá 15MB"
            : error.message || "Không thể upload file phụ lục",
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
    message: "Bạn không có quyền xem phụ lục hợp đồng",
  });
};

const requireManager = (req, res, next) => {
  if (canManageContracts(req.user)) return next();
  return res.status(403).json({
    success: false,
    message: "Bạn không có quyền quản lý phụ lục hợp đồng",
  });
};

const routerContractAppendices = express.Router();

routerContractAppendices.use(verifyToken);

routerContractAppendices.get("/", requireViewer, listAppendicesHandler);
routerContractAppendices.get("/:id", requireViewer, getAppendixDetailHandler);
routerContractAppendices.get("/:id/file", requireViewer, downloadAppendixFileHandler);

routerContractAppendices.post("/", requireManager, createAppendixHandler);
routerContractAppendices.put("/:id", requireManager, updateAppendixHandler);
routerContractAppendices.post("/:id/submit", requireManager, submitAppendixHandler);
routerContractAppendices.post("/:id/approve", approveAppendixHandler);
routerContractAppendices.post("/:id/reject", rejectAppendixHandler);
routerContractAppendices.post("/:id/sign", requireManager, signAppendixHandler);
routerContractAppendices.post("/:id/activate", requireManager, activateAppendixHandler);
routerContractAppendices.post("/:id/cancel", requireManager, cancelAppendixHandler);
routerContractAppendices.post(
  "/:id/file",
  requireManager,
  handleUpload,
  uploadAppendixFileHandler,
);

export default routerContractAppendices;
