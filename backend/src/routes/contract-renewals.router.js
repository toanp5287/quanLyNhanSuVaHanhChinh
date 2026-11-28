import express from "express";
import {
  createRenewalCase,
  listContractRenewalCandidates,
  listEmployeeRenewalRequests,
  sendIntentRequest,
  submitEmployeeResponse,
} from "../controllers/contract-renewals/contract-renewals.controller.js";
import {
  getEvaluationDetail,
  listHrEvaluations,
  listManagerEvaluations,
  submitHrEvaluation,
  submitManagerEvaluation,
} from "../controllers/contract-renewals/contract-renewals-evaluations.controller.js";
import {
  getProposal,
  listProposals,
  saveDraft,
  submitProposal,
} from "../controllers/contract-renewals/contract-renewals-proposals.controller.js";
import {
  requireAnyPermission,
  requirePermission,
  verifyToken,
} from "../middlewares/auth.middleware.js";

const routerContractRenewals = express.Router();

routerContractRenewals.get(
  "/candidates",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  listContractRenewalCandidates,
);

routerContractRenewals.get("/me/requests", verifyToken, listEmployeeRenewalRequests);

routerContractRenewals.post(
  "/me/requests/:caseId/response",
  verifyToken,
  submitEmployeeResponse,
);

routerContractRenewals.post(
  "/cases",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  createRenewalCase,
);

routerContractRenewals.post(
  "/intent-requests",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  sendIntentRequest,
);

routerContractRenewals.get(
  "/proposals",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  listProposals,
);

routerContractRenewals.get(
  "/proposals/:caseId",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  getProposal,
);

routerContractRenewals.post(
  "/proposals/:caseId/draft",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  saveDraft,
);

routerContractRenewals.put(
  "/proposals/:caseId/draft",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  saveDraft,
);

routerContractRenewals.post(
  "/proposals/:caseId/submit",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  submitProposal,
);

routerContractRenewals.get(
  "/evaluations/hr",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  listHrEvaluations,
);

routerContractRenewals.get(
  "/evaluations/manager",
  verifyToken,
  requirePermission("contract_renewal.evaluate"),
  listManagerEvaluations,
);

routerContractRenewals.get(
  "/evaluations/:caseId",
  verifyToken,
  requireAnyPermission([
    "HR.CONTRACT_MANAGE",
    "contract_renewal.evaluate",
  ]),
  getEvaluationDetail,
);

routerContractRenewals.post(
  "/evaluations/:caseId/hr",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  submitHrEvaluation,
);

routerContractRenewals.post(
  "/evaluations/:caseId/manager",
  verifyToken,
  requirePermission("contract_renewal.evaluate"),
  submitManagerEvaluation,
);

export default routerContractRenewals;
