import pageHtml from "../pages/contract-renewal-page.html?raw";
import api from "../services/api.js";
import { getCurrentUser, hasPermission } from "../services/auth.service.js";
import { setupShell } from "./home.js";
import { openIntentForm } from "./contract-renewals/intent.js";
import { openProposalForm } from "./contract-renewals/proposals.js";
import { setWorkflowVisibility } from "./contract-renewals/source.js";
import { bindCandidateEvents } from "./contract-renewals/candidates.js";
import { initCaseDetailSection } from "./contract-renewals/case-detail.js";
import {
  initHrEvaluationSection,
  initManagerEvaluationSection,
} from "./contract-renewals/evaluations.js";
import { initHrProposalSection } from "./contract-renewals/proposals.js";
import { initProposalReviewSections } from "./contract-renewals/proposal-review.js";
import { initContractDraftSection } from "./contract-renewals/contract-draft.js";
import {
  consumeAutoStart,
  goBackToRenewalList,
} from "./contract-renewals/navigation.js";
import { esc, fmtDate } from "./contract-renewals/format.js";
import {
  renderEmployeeArea,
  renderHistoryArea,
  renderNewContractArea,
  renderOldContractArea,
  renderWorkflowArea,
  renderWorkflowPanels,
  stepNumber,
} from "./contract-renewal-page-templates.js";
import "./contract-renewals-ui.js";

const first = (value) => (Array.isArray(value?.items) ? value.items[0] : null) || {};
let currentUser = null;

const ensureViewMounted = () => {
  const main = document.getElementById("crModalMount") || document.querySelector("main");
  if (!main) return false;
  const doc = new DOMParser().parseFromString(pageHtml, "text/html");
  const view = doc.querySelector("main > div");
  if (!view) return false;
  main.innerHTML = "";
  main.appendChild(document.importNode(view, true));
  return true;
};

const showNotice = (message, isError = false) => {
  const notice = document.getElementById("crpNotice");
  if (!notice) return;
  notice.textContent = message || "";
  notice.className = `flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm ${
    message
      ? isError
        ? "border-red-200 bg-red-50 text-red-700"
        : "border-emerald-200 bg-emerald-50 text-emerald-700"
      : "hidden"
  }`;
};

const hideNotice = () => showNotice("");

const setLoading = (loading) => {
  document.getElementById("crpLoading")?.classList.toggle("hidden", !loading);
  document.getElementById("crpContent")?.classList.toggle("hidden", loading);
  document.getElementById("crpContent")?.classList.toggle("flex", !loading);
};

const bindOnce = (id, handler) => {
  const element = document.getElementById(id);
  if (!element || element.dataset.renewalPageBound === "1") return;
  element.dataset.renewalPageBound = "1";
  element.addEventListener("click", handler);
};

const buildItem = (data, contractId) => {
  const contract = first(data.groups?.current_contract);
  const employee = first(data.groups?.employee_profile);
  const current = first(data.groups?.processing_history?.current_case);
  return {
    contract: { id: contractId, contract_code: contract.contract_code },
    employee: {
      id: data.employee_id,
      employee_code: employee.employee_code,
      full_name: employee.full_name,
    },
    renewal_case: current.case_id
      ? {
          id: current.case_id,
          case_code: current.case_code,
          employee_intent: current.employee_intent,
          response_due_at: current.response_due_at || null,
        }
      : null,
  };
};

const toggle = (id, visible) => {
  document.getElementById(id)?.classList.toggle("hidden", !visible);
};

const applyVisibility = (data) => {
  const canManage = Boolean(
    currentUser && hasPermission("HR.CONTRACT_MANAGE", currentUser),
  );
  const current = first(data.groups?.processing_history?.current_case);
  const step = stepNumber(current.current_stage);
  const hasCase = Boolean(current.case_id);
  const employeeResponded = Boolean(
    current.employee_responded_at || current.employee_intent,
  );
  const employeeAgreed = /đồng\s*ý/i.test(String(current.employee_intent || ""));
  const canEvaluate =
    canManage || hasPermission(user, "contract_renewal.evaluate") || String(user?.role_id || "").toUpperCase() === "MANAGER";
  const canCbReview =
    canManage || hasPermission(user, "PAY.RUN_PAYROLL") || String(user?.role_id || "").toUpperCase() === "CB_PAYROLL";
  const canDirectorApprove =
    canManage || hasPermission(user, "HR.CONTRACT_SIGN") || String(user?.role_id || "").toUpperCase() === "DIRECTOR";
  const canViewCase = canManage || canEvaluate || canCbReview || canDirectorApprove;

  setWorkflowVisibility(data);
  toggle("crCaseDetailSection", hasCase && canViewCase);
  toggle(
    "crManagerEvaluationSection",
    hasCase && canEvaluate && employeeResponded && step === 5,
  );
  toggle("crCbProposalSection", hasCase && canCbReview && step >= 7 && step <= 8);
  toggle("crApprovalProposalSection", hasCase && canDirectorApprove && step >= 8 && step <= 9);
  toggle("crProposalHistorySection", hasCase && canViewCase);
  toggle("crIntentPanel", false);
  const intentButton = document.getElementById("crpOpenIntent");
  if (intentButton) {
    intentButton.hidden = !(
      canManage &&
      data.can_send_intent &&
      hasCase &&
      !current.employee_intent &&
      step <= 4
    );
  }
  const proposalButton = document.getElementById("crpOpenProposal");
  if (proposalButton) {
    proposalButton.hidden = !(
      canManage &&
      hasCase &&
      employeeAgreed &&
      step >= 5 &&
      step <= 8
    );
  }
};

const renderContent = (data, contractId) => {
  const contract = first(data.groups?.current_contract);
  const current = first(data.groups?.processing_history?.current_case);
  const meta = document.getElementById("crpHeaderMeta");
  if (meta) {
    meta.innerHTML = `
      <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-primary-fixed text-on-primary-fixed font-label-sm text-label-sm">${esc(contract.contract_code || `HĐ #${contractId}`)}</span>
      <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm bg-surface-container-high text-on-surface-variant">${esc(current.case_code || "Chưa có hồ sơ")}</span>
      <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm bg-surface-container-high text-on-surface-variant">${esc(current.case_status || "Chưa bắt đầu")}</span>
      <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm bg-surface-container-high text-on-surface-variant">${esc(fmtDate(contract.end_date))}</span>`;
  }
  document.getElementById("crpEmployeeArea").innerHTML = renderEmployeeArea(data);
  document.getElementById("crpOldContractArea").innerHTML = renderOldContractArea(
    data,
    contractId,
  );
  document.getElementById("crpNewContractArea").innerHTML =
    renderNewContractArea(data);
  document.getElementById("crpWorkflowArea").innerHTML =
    renderWorkflowArea(data);
  document.getElementById("crpHistoryArea").innerHTML = renderHistoryArea(data);
  document.getElementById("crpWorkflowPanels").innerHTML =
    renderWorkflowPanels();

  initCaseDetailSection();
  initHrEvaluationSection();
  initManagerEvaluationSection();
  initHrProposalSection();
  initProposalReviewSections();
  initContractDraftSection();
  bindCandidateEvents();
  applyVisibility(data);
};

const viewOldFile = async (contractId) => {
  try {
    const response = await api.get(`/contracts/${contractId}/file`, {
      responseType: "blob",
    });
    const blob = response.data;
    const url = URL.createObjectURL(
      new Blob([blob], { type: blob.type || "application/pdf" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    showNotice(
      error.response?.data?.message || "Không thể mở file hợp đồng gốc.",
      true,
    );
  }
};

const startRenewal = async (contractId, button = null, options = {}) => {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  hideNotice();
  try {
    const response = await api.post("/contract-renewals/start-renewal", {
      contract_id: contractId,
    });
    const created = response.data?.data || {};
    await loadPage(contractId, options);
    showNotice(
      `Đã tạo hồ sơ ${created.case_code || ""} và bản dự thảo ${created.draft_contract?.contract_code || ""} từ hợp đồng đã chọn. Hợp đồng gốc không bị ghi đè.`,
    );
  } catch (error) {
    const payload = error.response?.data || {};
    if (payload.existing_case) {
      await loadPage(contractId, options);
      showNotice(
        `Hợp đồng này đã có hồ sơ tái ký ${payload.existing_case.case_code || ""}. Không tạo trùng.`,
      );
      return;
    }
    const migration = payload.required_migration
      ? ` Triển khai migrate: ${payload.required_migration}.`
      : "";
    showNotice(
      `${payload.message || "Không thể bắt đầu tái ký."}${migration}`,
      true,
    );
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
};

const bindPageButtons = (contractId, data, options) => {
  const item = buildItem(data, contractId);
  bindOnce("crpBack", goBackToRenewalList);
  document.getElementById("crpStartRenewal")?.addEventListener("click", (event) => {
    startRenewal(contractId, event.currentTarget, options);
  });
  document.getElementById("crpRefresh")?.addEventListener("click", () => {
    loadPage(contractId, options);
  });
  document.getElementById("crpViewOldFile")?.addEventListener("click", () => {
    viewOldFile(contractId);
  });
  document.getElementById("crpOpenIntent")?.addEventListener("click", () => {
    openIntentForm(item);
  });
  document.getElementById("crpOpenProposal")?.addEventListener("click", () => {
    if (data.case_id) openProposalForm(data.case_id);
  });
};

const loadPage = async (contractId, options = {}) => {
  setLoading(true);
  try {
    const params = { contract_id: contractId };
    if (options.caseId) params.case_id = options.caseId;
    if (options.employeeId) params.employee_id = options.employeeId;
    const response = await api.get("/contract-renewals/contract-source", {
      params,
    });
    const data = response.data?.data || {};
    if (!data.contract_id || Number(data.contract_id) !== contractId) {
      throw new Error("Không tìm thấy thông tin hợp đồng ứng viên tái ký.");
    }
    renderContent(data, contractId);
    bindPageButtons(contractId, data, options);
    setLoading(false);
    return data;
  } catch (error) {
    setLoading(false);
    showNotice(
      error.response?.data?.message ||
        error.message ||
        "Không thể tải thông tin hợp đồng tái ký.",
      true,
    );
    return null;
  }
};

export const initContractRenewalPage = async (
  user = getCurrentUser(),
  contractId = null,
  options = {},
) => {
  currentUser = user;
  if (!ensureViewMounted()) return;
  hideNotice();
  if (!Number.isInteger(contractId) || contractId <= 0) {
    setLoading(false);
    showNotice("Liên kết tái ký hợp đồng không hợp lệ.", true);
    return;
  }
  bindOnce("crpBack", goBackToRenewalList);
  const data = await loadPage(contractId, options);
  if (consumeAutoStart(contractId) && data?.can_create_case) {
    await startRenewal(contractId, null, options);
  }
};
