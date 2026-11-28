import api from "../../services/api.js";

const idempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() ||
  `cr-proposal-${Date.now()}-${Math.random().toString(16).slice(2)}`;

const parseAllowances = (value) =>
  String(value || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [label, amount] = line.split(":").map((part) => String(part).trim());
      return { label, amount: Number(String(amount || "").replace(/[,\s₫]/g, "")) };
    })
    .filter((item) => item.label && Number.isFinite(item.amount));

const parseChanges = (value) =>
  String(value || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [field, from, to, note] = line
        .split("|")
        .map((part) => String(part).trim());
      return { field, from, to, note };
    })
    .filter((item) => item.field);

export const buildProposalPayload = (panel, item, complete = false) => {
  const payload = { idempotency_key: idempotencyKey() };
  if (item?.updated_at) payload.expected_updated_at = item.updated_at;
  panel.querySelectorAll("[data-prop-field]").forEach((el) => {
    const field = el.getAttribute("data-prop-field");
    const value = String(el.value || "").trim();
    if (field === "proposed_allowances_json") {
      payload[field] = parseAllowances(value);
      return;
    }
    if (field === "proposed_changes_json") {
      payload[field] = parseChanges(value);
      return;
    }
    payload[field] = value === "" ? null : value;
  });
  if (complete) {
    Object.keys(payload).forEach((key) => {
      if (
        payload[key] === null &&
        key.startsWith("proposed_") &&
        key !== "proposed_allowances_json" &&
        key !== "proposed_changes_json"
      ) {
        delete payload[key];
      }
    });
  }
  return payload;
};

export const fetchProposals = (params) =>
  api.get("/contract-renewals/proposals", { params });

export const fetchProposalDetail = (caseId) =>
  api.get(`/contract-renewals/proposals/${encodeURIComponent(caseId)}`);

export const saveProposalDraft = (caseId, payload) =>
  api.post(`/contract-renewals/proposals/${encodeURIComponent(caseId)}/draft`, payload, {
    headers: { "X-Idempotency-Key": payload.idempotency_key },
  });

export const updateProposalDraft = (caseId, payload) =>
  api.put(`/contract-renewals/proposals/${encodeURIComponent(caseId)}/draft`, payload, {
    headers: { "X-Idempotency-Key": payload.idempotency_key },
  });

export const submitProposal = (caseId, payload) =>
  api.post(`/contract-renewals/proposals/${encodeURIComponent(caseId)}/submit`, payload, {
    headers: { "X-Idempotency-Key": payload.idempotency_key },
  });
