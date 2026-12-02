import express from "express";
import {
  getCaseDetail,
  getContractSource,
  reviewCaseProfile,
} from "../controllers/contract-renewals/contract-renewals-case-detail.controller.js";
import {
  createRenewalCase,
  getRenewalHistoryDetail,
  listContractRenewalCandidates,
  listEmployeeRenewalRequests,
  listRenewalHistory,
  sendIntentRequest,
  startRenewal,
  submitEmployeeResponse,
} from "../controllers/contract-renewals/contract-renewals.controller.js";
import {
  closeEvaluationNoRenewal,
  getEvaluationDetail,
  listHrEvaluations,
  listManagerEvaluations,
  requestEvaluation,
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
  completeSigning,
  downloadDraftFile,
  employeeDraftReview,
  getDraft,
  getDraftHistory,
  getEmployeeDraft,
  markReadyToSign,
  recordSignature,
  respondAssignment,
  saveDraftVersion,
  submitDraftReview,
} from "../controllers/contract-renewals/contract-renewals-draft.controller.js";
import { uploadDraftContractFile } from "../middlewares/contract-renewals-draft-upload.js";
import {
  requireAnyPermission,
  requireHrOrManagerRenewalRole,
  requireHrRenewalRole,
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
  requireHrRenewalRole,
  listContractRenewalCandidates,
);

routerContractRenewals.get(
  "/history",
  verifyToken,
  requireHrRenewalRole,
  listRenewalHistory,
);

routerContractRenewals.get(
  "/history/:caseId",
  verifyToken,
  requireHrRenewalRole,
  getRenewalHistoryDetail,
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
  requireHrRenewalRole,
  startRenewal,
);

routerContractRenewals.post(
  "/cases",
  verifyToken,
  requireHrRenewalRole,
  createRenewalCase,
);

routerContractRenewals.post(
  "/cases/:caseId/profile-review",
  verifyToken,
  requireHrRenewalRole,
  reviewCaseProfile,
);

routerContractRenewals.post(
  "/intent-requests",
  verifyToken,
  requireHrRenewalRole,
  sendIntentRequest,
);

routerContractRenewals.get(
  "/proposals",
  verifyToken,
  listProposals,
);

routerContractRenewals.get(
  "/proposals/:caseId",
  verifyToken,
  getProposal,
);

routerContractRenewals.get(
  "/proposals/:caseId/history",
  verifyToken,
  getProposalHistory,
);

routerContractRenewals.post(
  "/proposals/:caseId/draft",
  verifyToken,
  requireHrRenewalRole,
  saveDraft,
);

routerContractRenewals.put(
  "/proposals/:caseId/draft",
  verifyToken,
  requireHrRenewalRole,
  saveDraft,
);

routerContractRenewals.post(
  "/proposals/:caseId/submit",
  verifyToken,
  requireHrRenewalRole,
  submitProposal,
);

routerContractRenewals.post(
  "/proposals/:caseId/resubmit",
  verifyToken,
  requireHrRenewalRole,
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
  reviewApproval,
);

routerContractRenewals.get(
  "/evaluations/hr",
  verifyToken,
  requireHrRenewalRole,
  listHrEvaluations,
);

routerContractRenewals.get(
  "/evaluations/manager",
  verifyToken,
  listManagerEvaluations,
);

routerContractRenewals.get(
  "/evaluations/:caseId",
  verifyToken,
  getEvaluationDetail,
);

routerContractRenewals.post(
  "/evaluations/:caseId/request",
  verifyToken,
  requireHrRenewalRole,
  requestEvaluation,
);

routerContractRenewals.post(
  "/evaluations/:caseId/hr",
  verifyToken,
  requireHrRenewalRole,
  submitHrEvaluation,
);

routerContractRenewals.post(
  "/evaluations/:caseId/manager",
  verifyToken,
  submitManagerEvaluation,
);

routerContractRenewals.post(
  "/evaluations/:caseId/close-no-renewal",
  verifyToken,
  requireHrRenewalRole,
  closeEvaluationNoRenewal,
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
  requireHrRenewalRole,
  getDraftHistory,
);

routerContractRenewals.post(
  "/drafts/:caseId/assign",
  verifyToken,
  requireHrRenewalRole,
  assignDraft,
);

routerContractRenewals.post(
  "/drafts/:caseId/assignment-response",
  verifyToken,
  requireHrRenewalRole,
  respondAssignment,
);

const optionalSignedFileUpload = (req, res, next) => {
  if (req.is("multipart/form-data")) {
    return uploadDraftContractFile(req, res, next);
  }
  return next();
};

routerContractRenewals.get(
  "/me/drafts/:caseId",
  verifyToken,
  getEmployeeDraft,
);

routerContractRenewals.get(
  "/drafts/:caseId/files/:fileId/download",
  verifyToken,
  downloadDraftFile,
);

routerContractRenewals.post(
  "/drafts/:caseId/version",
  verifyToken,
  requireHrRenewalRole,
  optionalSignedFileUpload,
  saveDraftVersion,
);

routerContractRenewals.post(
  "/drafts/:caseId/submit-review",
  verifyToken,
  requireHrRenewalRole,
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
  requireHrRenewalRole,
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

routerContractRenewals.post(
  "/drafts/:caseId/complete-signing",
  verifyToken,
  requireHrRenewalRole,
  optionalSignedFileUpload,
  completeSigning,
);

export default routerContractRenewals;
