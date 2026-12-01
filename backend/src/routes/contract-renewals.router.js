import express from "express";
import {
  getCaseDetail,
  getContractSource,
  reviewCaseProfile,
} from "../controllers/contract-renewals/contract-renewals-case-detail.controller.js";
import {
  createRenewalCase,
  listContractRenewalCandidates,
  listEmployeeRenewalRequests,
  sendIntentRequest,
  startRenewal,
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
  assignContractSigners,
  assignDraft,
  employeeDraftReview,
  getDraft,
  getDraftHistory,
  markReadyToSign,
  recordSignature,
  respondAssignment,
  saveDraftVersion,
  submitDraftReview,
} from "../controllers/contract-renewals/contract-renewals-draft.controller.js";
import { uploadDraftContractFile } from "../middlewares/contract-renewals-draft-upload.js";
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
  "HR.CONTRACT_SIGN",
];

routerContractRenewals.get(
  "/candidates",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  listContractRenewalCandidates,
);

routerContractRenewals.get("/contract-source", verifyToken, getContractSource);

routerContractRenewals.get("/case-detail", verifyToken, getCaseDetail);

routerContractRenewals.get("/me/requests", verifyToken, listEmployeeRenewalRequests);

routerContractRenewals.post(
  "/me/requests/:caseId/response",
  verifyToken,
  submitEmployeeResponse,
);

routerContractRenewals.post(
  "/start-renewal",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  startRenewal,
);

routerContractRenewals.post(
  "/cases",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  createRenewalCase,
);

routerContractRenewals.post(
  "/cases/:caseId/profile-review",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  reviewCaseProfile,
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

routerContractRenewals.get(
  "/drafts/:caseId",
  verifyToken,
  requireAnyPermission([...proposalViewPermissions, "ESS.SELF_PROFILE", "ESS.PROFILE_VIEW"]),
  getDraft,
);

routerContractRenewals.get(
  "/drafts/:caseId/history",
  verifyToken,
  requireAnyPermission(proposalViewPermissions),
  getDraftHistory,
);

routerContractRenewals.post(
  "/drafts/:caseId/assign",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  assignDraft,
);

routerContractRenewals.post(
  "/drafts/:caseId/assignment-response",
  verifyToken,
  requireAnyPermission([
    "HR.CONTRACT_MANAGE",
    "contract_renewal.review_salary",
  ]),
  respondAssignment,
);

routerContractRenewals.post(
  "/drafts/:caseId/version",
  verifyToken,
  requireAnyPermission([
    "HR.CONTRACT_MANAGE",
    "contract_renewal.review_salary",
  ]),
  uploadDraftContractFile,
  saveDraftVersion,
);

routerContractRenewals.post(
  "/drafts/:caseId/submit-review",
  verifyToken,
  requireAnyPermission([
    "HR.CONTRACT_MANAGE",
    "contract_renewal.review_salary",
  ]),
  submitDraftReview,
);

routerContractRenewals.post(
  "/drafts/:caseId/employee-review",
  verifyToken,
  employeeDraftReview,
);

routerContractRenewals.post(
  "/drafts/:caseId/assign-signers",
  verifyToken,
  requirePermission("HR.CONTRACT_MANAGE"),
  assignContractSigners,
);

routerContractRenewals.post(
  "/drafts/:caseId/signing-ready",
  verifyToken,
  markReadyToSign,
);

routerContractRenewals.post(
  "/drafts/:caseId/signature",
  verifyToken,
  recordSignature,
);

export default routerContractRenewals;
