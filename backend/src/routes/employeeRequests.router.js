import express from "express";
import multer from "multer";
import {
  approveRequest,
  checkRequest,
  downloadRequestFile,
  getHistory,
  getRequestDetail,
  getRequests,
  postRequest,
  postRequestFiles,
  postResignationRequest,
  postTemporaryLeaveRequest,
  receiveRequest,
  rejectRequest,
  requestUpdate,
  resubmitRequest,
} from "../controllers/employee-requests/employeeRequests.controller.js";
import {
  requireAnyPermission,
  verifyToken,
} from "../middlewares/auth.middleware.js";

const routerEmployeeRequests = express.Router();

routerEmployeeRequests.use(
  verifyToken,
  requireAnyPermission([
    "ESS.SELF_PROFILE",
    "LEAVE.APPROVE",
    "HR.PROFILE_MANAGE",
  ]),
);

const uploadRequestFiles = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (request, file, callback) => {
    const allowed = /\.(pdf|doc|docx|jpe?g|png)$/i.test(
      String(file.originalname || ""),
    );
    callback(
      allowed ? null : new Error("Định dạng file không được hỗ trợ"),
      allowed,
    );
  },
}).array("files", 5);

const handleUploadRequestFiles = (req, res, next) => {
  uploadRequestFiles(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message: "File đính kèm không hợp lệ (PDF, DOC, DOCX, JPG, PNG, tối đa 10MB/file).",
      });
    }
    return next();
  });
};

routerEmployeeRequests.post("/", postRequest);
routerEmployeeRequests.post("/resignation", postResignationRequest);
routerEmployeeRequests.post("/temporary-leave", postTemporaryLeaveRequest);
routerEmployeeRequests.get("/", getRequests);
routerEmployeeRequests.post("/:id/files", handleUploadRequestFiles, postRequestFiles);
routerEmployeeRequests.get("/:id/files/:fileId/download", downloadRequestFile);
routerEmployeeRequests.get("/:id", getRequestDetail);
routerEmployeeRequests.post("/:id/approve", approveRequest);
routerEmployeeRequests.post("/:id/reject", rejectRequest);
routerEmployeeRequests.post("/:id/request-update", requestUpdate);
routerEmployeeRequests.post("/:id/resubmit", resubmitRequest);
routerEmployeeRequests.post("/:id/check", checkRequest);
routerEmployeeRequests.post("/:id/receive", receiveRequest);
routerEmployeeRequests.get("/:id/history", getHistory);

export default routerEmployeeRequests;
