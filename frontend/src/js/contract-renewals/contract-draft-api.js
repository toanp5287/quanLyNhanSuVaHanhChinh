import api from "../../services/api.js";

const key = (prefix) =>
  globalThis.crypto?.randomUUID?.() ||
  `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const fetchContractDraft = (caseId) =>
  api.get(`/contract-renewals/drafts/${encodeURIComponent(caseId)}`);

export const fetchContractDraftHistory = (caseId) =>
  api.get(`/contract-renewals/drafts/${encodeURIComponent(caseId)}/history`);

const postAction = (caseId, path, payload, prefix) => {
  const idempotencyKey = payload.idempotency_key || key(prefix);
  return api.post(
    `/contract-renewals/drafts/${encodeURIComponent(caseId)}/${path}`,
    { ...payload, idempotency_key: idempotencyKey },
    { headers: { "X-Idempotency-Key": idempotencyKey } },
  );
};

export const assignDraftWriter = (caseId, payload) =>
  postAction(caseId, "assign", payload, "cr-draft-assign");

export const respondDraftAssignment = (caseId, payload) =>
  postAction(caseId, "assignment-response", payload, "cr-draft-response");

export const saveDraftVersion = (caseId, payload, file) => {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("change_note", payload.change_note || "");
  formData.append("expected_updated_at", payload.expected_updated_at || "");
  formData.append("idempotency_key", payload.idempotency_key || key("cr-draft-file"));
  return api.post(
    `/contract-renewals/drafts/${encodeURIComponent(caseId)}/version`,
    formData,
    { headers: { "X-Idempotency-Key": formData.get("idempotency_key") } },
  );
};

export const submitDraftForReview = (caseId, payload) =>
  postAction(caseId, "submit-review", payload, "cr-draft-submit");

export const recordEmployeeDraftReview = (caseId, payload) =>
  postAction(caseId, "employee-review", payload, "cr-draft-employee");

export const assignContractSigners = (caseId, payload) =>
  postAction(caseId, "assign-signers", payload, "cr-sign-assign");

export const markSigningReady = (caseId, payload) =>
  postAction(caseId, "signing-ready", payload, "cr-sign-ready");

export const recordSignatureReference = (caseId, payload) =>
  postAction(caseId, "signature", payload, "cr-signature");
