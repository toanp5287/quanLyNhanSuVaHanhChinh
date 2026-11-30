import api from "../../services/api.js";

const key = (prefix) =>
  globalThis.crypto?.randomUUID?.() ||
  `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const fetchProposalHistory = (caseId) =>
  api.get(`/contract-renewals/proposals/${encodeURIComponent(caseId)}/history`);

export const resubmitProposal = (caseId, payload) =>
  api.post(
    `/contract-renewals/proposals/${encodeURIComponent(caseId)}/resubmit`,
    payload,
    { headers: { "X-Idempotency-Key": payload.idempotency_key } },
  );

export const reviewCbProposal = (caseId, payload) =>
  api.post(
    `/contract-renewals/proposals/${encodeURIComponent(caseId)}/cb-review`,
    payload,
    { headers: { "X-Idempotency-Key": payload.idempotency_key } },
  );

export const reviewApprovalProposal = (caseId, payload) =>
  api.post(
    `/contract-renewals/proposals/${encodeURIComponent(caseId)}/approval`,
    payload,
    { headers: { "X-Idempotency-Key": payload.idempotency_key } },
  );

export const buildReviewPayload = (panel, detail) => {
  const decision = panel.querySelector("[data-review-decision]")?.value || "";
  const reason = panel.querySelector("[data-review-reason]")?.value.trim() || "";
  return {
    decision,
    reason,
    idempotency_key: key("cr-review"),
    expected_updated_at: detail?.updated_at,
  };
};

export const buildResubmitPayload = (payload) => ({
  ...payload,
  idempotency_key: key("cr-resubmit"),
});
