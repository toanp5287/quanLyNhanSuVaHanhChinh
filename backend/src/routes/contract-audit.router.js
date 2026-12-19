import express from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { canAuditContracts } from "../services/contract-audit/contractAudit.service.js";
import {
  directorSignAuditHandler,
  employeeRespondAuditHandler,
  getAuditContractDetailHandler,
  listAuditContractsHandler,
  listMyAuditProposalsHandler,
  saveContractAuditRevisionHandler,
  scanBatchContractAuditHandler,
  scanContractAuditHandler,
  sendAuditProposalHandler,
} from "../controllers/contract-audit/contractAudit.controller.js";

const routerContractAudit = express.Router();

const requireAuditRole = (req, res, next) => {
  if (!canAuditContracts(req.user)) {
    return res.status(403).json({
      success: false,
      message: "Chỉ HR, Admin hoặc Giám đốc mới có quyền sử dụng AI Rà soát hợp đồng",
    });
  }
  return next();
};

routerContractAudit.use(verifyToken);

// Employee self-service routes (strictly scoped to req.user.employee_id inside service)
routerContractAudit.get("/my-proposals", listMyAuditProposalsHandler);
routerContractAudit.post("/:contractId/employee-respond", employeeRespondAuditHandler);

// HR / Admin / Director routes
routerContractAudit.get("/contracts", requireAuditRole, listAuditContractsHandler);
routerContractAudit.post("/scan-batch", requireAuditRole, scanBatchContractAuditHandler);
routerContractAudit.get("/:contractId", requireAuditRole, getAuditContractDetailHandler);
routerContractAudit.post("/:contractId/scan", requireAuditRole, scanContractAuditHandler);
routerContractAudit.put("/:contractId/save", requireAuditRole, saveContractAuditRevisionHandler);
routerContractAudit.post("/:contractId/send-to-employee", requireAuditRole, sendAuditProposalHandler);
routerContractAudit.post("/:contractId/director-sign", requireAuditRole, directorSignAuditHandler);

export default routerContractAudit;
