import express from "express";
import {
  calculateHandler,
  confirmHandler,
  disputeHandler,
  listTimesheets,
  lockTimesheetsHandler,
  mySalaryDetailHandler,
  myTimesheetHandler,
  preCheckHandler,
  recalculateTimesheets,
  reopenHandler,
  salaryDetailHandler,
  sendReviewHandler,
} from "../controllers/tong-hop-chot-cong/tongHopChotCong.controller.js";
import { verifyToken } from "../middlewares/auth.middleware.js";

const routerTongHopChotCong = express.Router();

const hasPayrollRole = (user) =>
  ["HR_ADMIN", "SUPER_ADMIN", "CB_PAYROLL"].includes(user?.role_id) ||
  Boolean(user?.permissions?.includes("PAY.RUN_PAYROLL"));

const requirePayrollAccess = (req, res, next) => {
  if (!hasPayrollRole(req.user))
    return res
      .status(403)
      .json({ success: false, message: "Bạn không có quyền chốt công" });
  return next();
};

const requireHrAdmin = (req, res, next) => {
  if (!["HR_ADMIN", "SUPER_ADMIN"].includes(req.user?.role_id))
    return res
      .status(403)
      .json({ success: false, message: "Chỉ HR/Quản trị được mở khóa bảng công" });
  return next();
};

routerTongHopChotCong.use(verifyToken);

routerTongHopChotCong.get("/", requirePayrollAccess, listTimesheets);
routerTongHopChotCong.post("/recalculate", requirePayrollAccess, recalculateTimesheets);
routerTongHopChotCong.get("/pre-check", requirePayrollAccess, preCheckHandler);
routerTongHopChotCong.post("/calculate", requirePayrollAccess, calculateHandler);
routerTongHopChotCong.post(
  "/send-review",
  requirePayrollAccess,
  sendReviewHandler,
);
routerTongHopChotCong.get("/my", myTimesheetHandler);
routerTongHopChotCong.get("/my/salary-detail", mySalaryDetailHandler);
routerTongHopChotCong.post("/lock", requirePayrollAccess, lockTimesheetsHandler);
routerTongHopChotCong.post("/:id/reopen", requireHrAdmin, reopenHandler);
routerTongHopChotCong.get("/:id/salary-detail", salaryDetailHandler);
routerTongHopChotCong.post("/:id/confirm", confirmHandler);
routerTongHopChotCong.post("/:id/dispute", disputeHandler);

export default routerTongHopChotCong;
