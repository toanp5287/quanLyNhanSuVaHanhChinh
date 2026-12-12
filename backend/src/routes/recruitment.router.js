import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { canManageContracts } from "../services/contracts/contracts.service.js";
import {
  bulkInviteCandidatesInterviewHandler,
  createCandidateHandler,
  createJobPostHandler,
  createOfferHandler,
  deleteJobPostHandler,
  downloadCandidateCvHandler,
  evaluateCandidateAiHandler,
  getCandidateHandler,
  getJobPostHandler,
  getOfferHandler,
  inviteCandidateInterviewHandler,
  listCandidatesHandler,
  listDepartmentsHandler,
  listJobPostsHandler,
  listOffersHandler,
  parseCandidateCvHandler,
  scanCccdHandler,
  updateCandidateStatusHandler,
  updateJobPostHandler,
  updateJobPostStatusHandler,
  updateOfferHandler,
  updateOfferStatusHandler,
} from "../controllers/recruitment/recruitment.controller.js";

const routerRecruitment = express.Router();

const CV_UPLOAD_DIR = path.resolve(process.cwd(), "uploads", "recruitment", "cv");
fs.mkdirSync(CV_UPLOAD_DIR, { recursive: true });

const cvStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(CV_UPLOAD_DIR, { recursive: true });
    cb(null, CV_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase() || ".pdf";
    cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`);
  },
});

const uploadCv = multer({
  storage: cvStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const allowed = [".pdf", ".docx", ".txt", ".png", ".jpg", ".jpeg", ".webp"];
    if (!allowed.includes(ext)) {
      return cb(new Error("Chỉ chấp nhận file CV định dạng PDF, DOCX, TXT hoặc ảnh (PNG/JPG/WEBP)."));
    }
    return cb(null, true);
  },
});

const uploadCvMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const allowed = [".pdf", ".docx", ".txt", ".png", ".jpg", ".jpeg", ".webp"];
    if (!allowed.includes(ext)) {
      return cb(new Error("Chỉ chấp nhận file CV định dạng PDF, DOCX, TXT hoặc ảnh (PNG/JPG/WEBP)."));
    }
    return cb(null, true);
  },
});

const uploadCccd = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!String(file.mimetype || "").startsWith("image/")) {
      return cb(new Error("Chỉ chấp nhận file ảnh (JPG, PNG, WEBP) cho ảnh CCCD."));
    }
    return cb(null, true);
  },
});

const requireRecruitmentAccess = (req, res, next) => {
  const role = String(req.user?.role_id || "").toUpperCase();
  const perms = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  if (
    ["SUPER_ADMIN", "HR_ADMIN", "DIRECTOR", "MANAGER"].includes(role) ||
    perms.includes("REC.MANAGE") ||
    canManageContracts(req.user)
  ) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: "Bạn không có quyền truy cập phân hệ Tuyển dụng.",
  });
};

const handleMulterError = (uploadMiddleware) => (req, res, next) => {
  uploadMiddleware(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message || "Lỗi tải file lên máy chủ.",
      });
    }
    return next();
  });
};

routerRecruitment.use(verifyToken, requireRecruitmentAccess);

// Departments
routerRecruitment.get("/departments", listDepartmentsHandler);

// Job Posts
routerRecruitment.get("/job-posts", listJobPostsHandler);
routerRecruitment.get("/job-posts/:id", getJobPostHandler);
routerRecruitment.post("/job-posts", createJobPostHandler);
routerRecruitment.put("/job-posts/:id", updateJobPostHandler);
routerRecruitment.patch("/job-posts/:id/status", updateJobPostStatusHandler);
routerRecruitment.delete("/job-posts/:id", deleteJobPostHandler);

// Candidates & AI
routerRecruitment.post(
  "/candidates/parse-cv",
  handleMulterError(uploadCvMemory.single("cv_file")),
  parseCandidateCvHandler,
);
routerRecruitment.post("/candidates/bulk-invite-interview", bulkInviteCandidatesInterviewHandler);
routerRecruitment.get("/candidates", listCandidatesHandler);
routerRecruitment.get("/candidates/:id", getCandidateHandler);
routerRecruitment.post("/candidates", handleMulterError(uploadCv.single("cv_file")), createCandidateHandler);
routerRecruitment.post("/candidates/:id/evaluate-ai", evaluateCandidateAiHandler);
routerRecruitment.post("/candidates/:id/invite-interview", inviteCandidateInterviewHandler);
routerRecruitment.patch("/candidates/:id/status", updateCandidateStatusHandler);
routerRecruitment.get("/candidates/:id/cv", downloadCandidateCvHandler);

// Offers & CCCD Vision OCR (hỗ trợ 1 hoặc 2 ảnh: mặt trước & mặt sau)
routerRecruitment.post(
  "/offers/scan-cccd",
  handleMulterError(
    uploadCccd.fields([
      { name: "cccd_images", maxCount: 2 },
      { name: "cccd_image", maxCount: 2 },
    ]),
  ),
  scanCccdHandler,
);
routerRecruitment.get("/offers", listOffersHandler);
routerRecruitment.get("/offers/:id", getOfferHandler);
routerRecruitment.post("/offers", createOfferHandler);
routerRecruitment.put("/offers/:id", updateOfferHandler);
routerRecruitment.patch("/offers/:id/status", updateOfferStatusHandler);

export default routerRecruitment;
