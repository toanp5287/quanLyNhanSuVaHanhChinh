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
  getProposalHistory,
  listProposals,
  resubmitProposal,
  reviewApproval,
  reviewCb,
  saveDraft,
  submitProposal,
} from "../controllers/contract-renewals/contract-renewals-proposals.controller.js";
import {
  requireAnyPermission,
  requirePermission,
  verifyToken,
} from "../middlewares/auth.middleware.js";

const routerContractRenewals = express.Router();
const proposalViewPermissions = [
  "HR.CONTRACT_MANAGE",
  "contract_renewal.review_salary",
  "contract_renewal.approve",
  "contract_renewal.reject",
];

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
  requireAnyPermission(proposalViewPermissions),
  listProposals,
);

routerContractRenewals.get(
  "/proposals/:caseId",
  verifyToken,
  requireAnyPermission(proposalViewPermissions),
  getProposal,
);

routerContractRenewals.get(
  "/proposals/:caseId/history",
  verifyToken,
  requireAnyPermission(proposalViewPermissions),
  getProposalHistory,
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

routerContractRenewals.post(
  "/proposals/:caseId/resubmit",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  resubmitProposal,
);

routerContractRenewals.post(
  "/proposals/:caseId/cb-review",
  verifyToken,
  requirePermission("contract_renewal.review_salary"),
  reviewCb,
);

routerContractRenewals.post(
  "/proposals/:caseId/approval",
  verifyToken,
  requireAnyPermission([
    "contract_renewal.approve",
    "contract_renewal.reject",
  ]),
  reviewApproval,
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
