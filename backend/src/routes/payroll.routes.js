import express from "express";
import {
  exportExcel,
  listMyHistory,
  listPayroll,
  markPaid,
  payslipPdf,
  publish,
  syncCalculate,
} from "../controllers/payroll.controller.js";
import { verifyToken } from "../middlewares/auth.middleware.js";

const routerPayroll = express.Router();

const PAYROLL_WRITE_ROLES = ["SUPER_ADMIN", "HR_ADMIN", "CB_PAYROLL"];
const PAYROLL_VIEW_ROLES = [...PAYROLL_WRITE_ROLES, "DIRECTOR"];

const requireWriteRole = (req, res, next) => {
  if (!PAYROLL_WRITE_ROLES.includes(req.user?.role_id))
    return res.status(403).json({
      success: false,
      message: "Bạn không có quyền thực hiện thao tác tính lương / phát hành lương",
    });
  return next();
};

const requireViewRole = (req, res, next) => {
  if (!PAYROLL_VIEW_ROLES.includes(req.user?.role_id))
    return res.status(403).json({
      success: false,
      message: "Bạn không có quyền xem bảng lương chung",
    });
  return next();
};

routerPayroll.use(verifyToken);

routerPayroll.post("/sync-calculate", requireWriteRole, syncCalculate);
routerPayroll.get("/", listPayroll);
routerPayroll.get("/my-history", listMyHistory);
routerPayroll.post("/publish", requireWriteRole, publish);
routerPayroll.post("/mark-paid", requireWriteRole, markPaid);
routerPayroll.get("/export-excel", requireViewRole, exportExcel);
routerPayroll.get("/:id/payslip-pdf", payslipPdf);

export default routerPayroll;
