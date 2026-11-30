import { esc } from "./format.js";
import {
  assignContractSigners,
  assignDraftWriter,
  fetchContractDraft,
  recordEmployeeDraftReview,
  markSigningReady,
  recordSignatureReference,
  respondDraftAssignment,
  saveDraftVersion,
  submitDraftForReview,
} from "./contract-draft-api.js";
import {
  draftSignatureRows,
  draftVersionRows,
} from "./contract-draft-templates.js";
import { getCurrentUser } from "../../services/auth.service.js";

const state = { detail: null, busy: false };

const value = (id) => document.getElementById(id)?.value?.trim() || "";

const setMessage = (text, isError = false) => {
  const el = document.getElementById("crDraftMessage");
  if (!el) return;
  el.textContent = text || "";
  el.className = `mt-3 font-label-sm text-label-sm ${
    text ? (isError ? "text-error" : "text-primary") : "hidden"
  }`;
};

const errorText = (error) =>
  error.response?.data?.message || error.message || "Thao tác không thành công.";

const basePayload = () => ({
  case_id: value("crDraftCaseId"),
  expected_updated_at: state.detail?.updated_at || state.detail?.updatedAt || "",
});

const renderSummary = (detail) => {
  const summary = document.getElementById("crDraftSummary");
  if (!summary) return;
  if (!detail) {
    summary.textContent = "Chưa tải hồ sơ.";
    return;
  }
  summary.innerHTML = `
    <div class="font-label-md text-label-md">${esc(detail.case_code || detail.case_id)} · ${esc(detail.employee_name || "-")} (${esc(detail.employee_code || "-")})</div>
    <div class="mt-1">Phê duyệt: ${esc(detail.approval_status || "-")} · Soạn thảo: ${esc(detail.draft_status_label || "-")} · Nhân viên: ${esc(detail.employee_review_status || "-")} · Ký: ${esc(detail.sign_status_label || "-")} · Hoàn tất: ${esc(detail.completion_status || "-")}</div>
    <div class="mt-1 text-on-surface-variant">${esc((detail.limitations || []).join(" "))}</div>`;
  const versions = document.getElementById("crDraftVersions");
  if (versions) versions.innerHTML = draftVersionRows(detail.versions);
  const signatures = document.getElementById("crDraftSignatures");
  if (signatures) signatures.innerHTML = draftSignatureRows(detail.signatures);
};

const loadDetail = async () => {
  const caseId = value("crDraftCaseId");
  if (!caseId) {
    setMessage("Vui lòng nhập mã hồ sơ.", true);
    return;
  }
  setMessage("Đang tải hồ sơ...");
  try {
    const res = await fetchContractDraft(caseId);
    state.detail = res.data?.data || null;
    renderSummary(state.detail);
    setMessage("");
  } catch (error) {
    state.detail = null;
    renderSummary(null);
    setMessage(errorText(error), true);
  }
};

const runAction = async (action, message, options = {}) => {
  if (state.busy) return;
  if (options.requiresFile && !document.getElementById("crDraftFile")?.files?.[0]) {
    setMessage("Vui lòng chọn file hợp đồng dự thảo.", true);
    return;
  }
  if (options.requiresReason && !value("crDraftReason")) {
    setMessage("Vui lòng ghi rõ lý do.", true);
    return;
  }
  if (!state.detail) {
    setMessage("Vui lòng tải hồ sơ trước.", true);
    return;
  }
  state.busy = true;
  setMessage("Đang xử lý...");
  try {
    const res = await action();
    setMessage([message, ...(res.data?.data?.limitations || [])].join(" "));
    await loadDetail();
    document.dispatchEvent(
      new CustomEvent("hrm:proposal-history", {
        detail: { caseId: state.detail?.case_id || value("crDraftCaseId") },
      }),
    );
  } catch (error) {
    setMessage(errorText(error), true);
  } finally {
    state.busy = false;
  }
};

const bindActions = () => {
  const root = document.getElementById("contractRenewalSection");
  if (!root || root.dataset.contractDraftBound === "1") return;
  root.dataset.contractDraftBound = "1";
  const payload = () => basePayload();
  root.addEventListener("click", async (event) => {
    const id = event.target.id;
    const caseId = value("crDraftCaseId");
    if (id === "crDraftLoad") return loadDetail();
    if (id === "crDraftHistory") {
      document.dispatchEvent(
        new CustomEvent("hrm:proposal-history", { detail: { caseId } }),
      );
      return;
    }
    if (id === "crDraftAssign") {
      await runAction(
        () => assignDraftWriter(caseId, {
          ...payload(),
          assignee_user_id: value("crDraftAssignee"),
          note: value("crDraftAssignNote"),
        }),
        "Đã phân công soạn thảo.",
      );
      return;
    }
    if (id === "crDraftAccept" || id === "crDraftDecline") {
      const decision = id === "crDraftAccept" ? "ACCEPT" : "DECLINE";
      await runAction(
        () => respondDraftAssignment(caseId, { ...payload(), decision, reason: value("crDraftReason") }),
        "Đã ghi nhận phản hồi phân công.",
        { requiresReason: decision === "DECLINE" },
      );
      return;
    }
    if (id === "crDraftSaveVersion") {
      await runAction(
        () => saveDraftVersion(
          caseId,
          { ...payload(), change_note: value("crDraftChangeNote") },
          document.getElementById("crDraftFile")?.files?.[0],
        ),
        "Đã lưu phiên bản hợp đồng.",
        { requiresFile: true },
      );
      return;
    }
    if (id === "crDraftSubmitReview") {
      await runAction(
        () => submitDraftForReview(caseId, payload()),
        "Đã gửi hợp đồng cho nhân viên xem xét.",
      );
      return;
    }
    if (id === "crDraftEmployeeAgree" || id === "crDraftEmployeeRevise") {
      const decision = id === "crDraftEmployeeAgree" ? "AGREE" : "REQUEST_REVISION";
      await runAction(
        () => recordEmployeeDraftReview(caseId, { ...payload(), decision, reason: value("crDraftReason") }),
        "Đã ghi nhận xem xét hợp đồng.",
        { requiresReason: decision === "REQUEST_REVISION" },
      );
      return;
    }
    if (id === "crDraftAssignSigners") {
      await runAction(
        () => assignContractSigners(caseId, {
          ...payload(),
          signers: [
            { party: "COMPANY", user_id: value("crDraftCompanySigner") },
            { party: "EMPLOYEE", user_id: value("crDraftEmployeeSigner") },
          ],
        }),
        "Đã phân công ký hợp đồng.",
      );
      return;
    }
    if (id === "crDraftSigningReady") {
      await runAction(
        () => markSigningReady(caseId, { ...payload(), party: value("crDraftSignParty") }),
        "Đã xác nhận sẵn sàng ký.",
      );
      return;
    }
    if (id === "crDraftRecordSignature") {
      await runAction(
        () => recordSignatureReference(caseId, {
          ...payload(),
          party: value("crDraftSignParty"),
          signature_id: value("crDraftSignatureId"),
          new_contract_id: value("crDraftNewContractId"),
        }),
        "Đã ghi nhận xác nhận ký hợp lệ.",
      );
    }
  });
};

export const initContractDraftSection = () => {
  const section = document.getElementById("crDraftSection");
  if (section) section.classList.toggle("hidden", !getCurrentUser());
  bindActions();
};
