import api from "../../services/api.js";

const key = (prefix) =>
  `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const fetchCaseDetail = (params) =>
  api.get("/contract-renewals/case-detail", {
    params: Object.fromEntries(
      Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== ""),
    ),
  });

export const reviewCaseProfile = (caseId, payload = {}) =>
  api.post(
    `/contract-renewals/cases/${encodeURIComponent(caseId)}/profile-review`,
    {
      ...payload,
      idempotency_key: payload.idempotency_key || key("cr-profile-review"),
    },
  );
