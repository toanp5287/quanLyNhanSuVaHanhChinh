import express from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import {
  getCurrentLawHandler,
  listComplianceAlertsHandler,
  requireComplianceAdmin,
  requireComplianceViewer,
  scanAllContractsHandler,
  syncLawHandler,
  updateComplianceAlertStatusHandler,
} from "../controllers/contracts/contractCompliance.controller.js";

const routerContractCompliance = express.Router();

routerContractCompliance.post(
  "/sync-law",
  verifyToken,
  requireComplianceAdmin,
  syncLawHandler,
);

routerContractCompliance.get(
  "/law-current",
  verifyToken,
  requireComplianceViewer,
  getCurrentLawHandler,
);

routerContractCompliance.post(
  "/scan-all",
  verifyToken,
  requireComplianceAdmin,
  scanAllContractsHandler,
);

routerContractCompliance.get(
  "/alerts",
  verifyToken,
  requireComplianceViewer,
  listComplianceAlertsHandler,
);

routerContractCompliance.patch(
  "/alerts/:id/status",
  verifyToken,
  requireComplianceAdmin,
  updateComplianceAlertStatusHandler,
);

export default routerContractCompliance;
