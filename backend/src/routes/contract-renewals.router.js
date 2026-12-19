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
  postEmployeeEvaluationFeedback,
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
  directorSignRenewal,
  getPendingDirectorRenewals,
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
  submitDraftToDirector,
} from "../controllers/contract-renewals/contract-renewals-draft.controller.js";
import {
  confirmExpiryHandler,
  counterOfferRenewalHandler,
  declineRenewalHandler,
} from "../controllers/contract-renewals/contract-renewals-decline.controller.js";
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
  listContractRenewalCandidates,
);

routerContractRenewals.get(
  "/history",
  verifyToken,

  listRenewalHistory,
);

routerContractRenewals.get(
  "/history/:caseId",
  verifyToken,

  getRenewalHistoryDetail,
);

routerContractRenewals.get("/contract-source", verifyToken, getContractSource);

routerContractRenewals.get("/case-detail", verifyToken, getCaseDetail);

routerContractRenewals.get(
  "/me/requests",
  verifyToken,
  listEmployeeRenewalRequests,
);

routerContractRenewals.post(
  "/me/requests/:caseId/response",
  verifyToken,
  submitEmployeeResponse,
);

routerContractRenewals.post(
  "/:caseId/evaluation-feedback",
  verifyToken,
  postEmployeeEvaluationFeedback,
);

routerContractRenewals.post(
  "/start-renewal",
  verifyToken,

  startRenewal,
);

routerContractRenewals.post("/cases", verifyToken, createRenewalCase);

routerContractRenewals.post(
  "/cases/:caseId/profile-review",
  verifyToken,
  reviewCaseProfile,
);

routerContractRenewals.post("/intent-requests", verifyToken, sendIntentRequest);

routerContractRenewals.get("/proposals", verifyToken, listProposals);

routerContractRenewals.get("/proposals/:caseId", verifyToken, getProposal);

routerContractRenewals.get(
  "/proposals/:caseId/history",
  verifyToken,
  getProposalHistory,
);

routerContractRenewals.post("/proposals/:caseId/draft", verifyToken, saveDraft);

routerContractRenewals.put("/proposals/:caseId/draft", verifyToken, saveDraft);

routerContractRenewals.post(
  "/proposals/:caseId/submit",
  verifyToken,
  submitProposal,
);

routerContractRenewals.post(
  "/proposals/:caseId/resubmit",
  verifyToken,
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

routerContractRenewals.get("/evaluations/hr", verifyToken, listHrEvaluations);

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
  requestEvaluation,
);

routerContractRenewals.post(
  "/evaluations/:caseId/hr",
  verifyToken,
  submitHrEvaluation,
);

routerContractRenewals.post(
  "/evaluations/:caseId/manager",
  verifyToken,
  submitManagerEvaluation,
);

routerContractRenewals.put(
  "/evaluations/:caseId/manager",
  verifyToken,
  submitManagerEvaluation,
);

routerContractRenewals.post(
  "/evaluations/:caseId/close-no-renewal",
  verifyToken,
  closeEvaluationNoRenewal,
);

routerContractRenewals.get(
  "/drafts/pending-director",
  verifyToken,
  getPendingDirectorRenewals,
);

routerContractRenewals.get(
  "/drafts/:caseId",
  verifyToken,
  requireAnyPermission([
    ...proposalViewPermissions,
    "ESS.SELF_PROFILE",
    "ESS.PROFILE_VIEW",
  ]),
  getDraft,
);

routerContractRenewals.get(
  "/drafts/:caseId/history",
  verifyToken,
  getDraftHistory,
);

routerContractRenewals.post("/drafts/:caseId/assign", verifyToken, assignDraft);

routerContractRenewals.post(
  "/drafts/:caseId/assignment-response",
  verifyToken,
  respondAssignment,
);

const optionalSignedFileUpload = (req, res, next) => {
  if (req.is("multipart/form-data")) {
    return uploadDraftContractFile(req, res, next);
  }
  return next();
};

routerContractRenewals.get("/me/drafts/:caseId", verifyToken, getEmployeeDraft);

routerContractRenewals.get(
  "/drafts/:caseId/files/:fileId/download",
  verifyToken,
  downloadDraftFile,
);

routerContractRenewals.post(
  "/drafts/:caseId/version",
  verifyToken,
  optionalSignedFileUpload,
  saveDraftVersion,
);

routerContractRenewals.post(
  "/drafts/:caseId/submit-review",
  verifyToken,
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
  optionalSignedFileUpload,
  completeSigning,
);

routerContractRenewals.post(
  "/drafts/:caseId/submit-director",
  verifyToken,
  submitDraftToDirector,
);

routerContractRenewals.post(
  "/drafts/:caseId/director-approve-sign",
  verifyToken,
  directorSignRenewal,
);

// Luồng Nhân viên từ chối tái ký / HR thương lượng lại / HR chốt không tái ký
routerContractRenewals.post(
  "/:caseId/decline",
  verifyToken,
  declineRenewalHandler,
);

routerContractRenewals.post(
  "/:caseId/counter-offer",
  verifyToken,
  counterOfferRenewalHandler,
);

routerContractRenewals.post(
  "/:caseId/confirm-expiry",
  verifyToken,
  confirmExpiryHandler,
);

export default routerContractRenewals;
