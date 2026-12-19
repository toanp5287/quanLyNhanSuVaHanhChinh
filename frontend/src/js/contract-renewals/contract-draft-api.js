import api from "../../services/api.js";

const key = (prefix) =>
  globalThis.crypto?.randomUUID?.() ||
  `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const fetchContractDraft = (caseId) =>
  api.get(`/contract-renewals/drafts/${encodeURIComponent(caseId)}`);

export const fetchEmployeeContractDraft = (caseId) =>
  api.get(`/contract-renewals/me/drafts/${encodeURIComponent(caseId)}`);

export const fetchContractDraftHistory = (caseId) =>
  api.get(`/contract-renewals/drafts/${encodeURIComponent(caseId)}/history`);

export const fetchContractDraftFileBlob = async (caseId, fileId) => {
  const res = await api.get(
    `/contract-renewals/drafts/${encodeURIComponent(caseId)}/files/${encodeURIComponent(fileId)}/download`,
    { responseType: "blob" },
  );
  return {
    blob: res.data,
    contentType: String(res.headers?.["content-type"] || res.data?.type || ""),
  };
};

export const downloadContractDraftFile = async (caseId, fileId, fileName = "hop-dong-tai-ky.pdf") => {
  const { blob } = await fetchContractDraftFileBlob(caseId, fileId);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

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

export const saveDraftVersion = (caseId, payload, file = null) => {
  const idempotencyKey = payload.idempotency_key || key("cr-draft-file");
  const fields = {
    contract_type: payload.contract_type || "",
    start_date: payload.start_date || "",
    end_date: payload.end_date || "",
    signed_salary: payload.signed_salary ?? "",
    insurance_salary: payload.insurance_salary ?? "",
    change_note: payload.change_note || "",
    expected_updated_at: payload.expected_updated_at || "",
    idempotency_key: idempotencyKey,
  };
  if (file) {
    const formData = new FormData();
    formData.append("file", file);
    Object.entries(fields).forEach(([k, v]) => formData.append(k, String(v)));
    return api.post(
      `/contract-renewals/drafts/${encodeURIComponent(caseId)}/version`,
      formData,
      { headers: { "X-Idempotency-Key": idempotencyKey } },
    );
  }
  return api.post(
    `/contract-renewals/drafts/${encodeURIComponent(caseId)}/version`,
    fields,
    { headers: { "X-Idempotency-Key": idempotencyKey } },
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

export const submitDraftToDirector = (caseId, payload) =>
  postAction(caseId, "submit-director", payload, "cr-submit-director");

export const directorApproveSignRenewal = (caseId, payload) =>
  postAction(caseId, "director-approve-sign", payload, "cr-director-sign");

export const fetchPendingDirectorRenewals = () =>
  api.get("/contract-renewals/drafts/pending-director");

export const declineRenewalByEmployee = (caseId, payload) =>
  api.post(`/contract-renewals/${encodeURIComponent(caseId)}/decline`, payload);

export const createRenewalCounterOffer = (caseId, payload) =>
  api.post(
    `/contract-renewals/${encodeURIComponent(caseId)}/counter-offer`,
    payload,
  );

export const confirmRenewalExpiry = (caseId, payload = {}) =>
  api.post(
    `/contract-renewals/${encodeURIComponent(caseId)}/confirm-expiry`,
    payload,
  );

export const completeRenewalSigning = (caseId, payload, file = null) => {
  const idempotencyKey = payload.idempotency_key || key("cr-complete-signing");
  const fields = {
    contract_type: payload.contract_type || "",
    start_date: payload.start_date || "",
    end_date: payload.end_date || "",
    signed_salary: payload.signed_salary ?? "",
    insurance_salary: payload.insurance_salary ?? "",
    company_signer_user_id: payload.company_signer_user_id || "",
    signed_at: payload.signed_at || "",
    note: payload.note || "",
    expected_updated_at: payload.expected_updated_at || "",
    idempotency_key: idempotencyKey,
  };
  if (file) {
    const formData = new FormData();
    formData.append("file", file);
    Object.entries(fields).forEach(([k, v]) => formData.append(k, String(v)));
    return api.post(
      `/contract-renewals/drafts/${encodeURIComponent(caseId)}/complete-signing`,
      formData,
      { headers: { "X-Idempotency-Key": idempotencyKey } },
    );
  }
  return api.post(
    `/contract-renewals/drafts/${encodeURIComponent(caseId)}/complete-signing`,
    fields,
    { headers: { "X-Idempotency-Key": idempotencyKey } },
  );
};
