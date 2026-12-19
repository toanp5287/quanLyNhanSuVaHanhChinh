import api from "../../services/api.js";
import { canManageContractRenewals } from "./permissions.js";
import { renewalUiActions, state } from "./state.js";
import { setText } from "./format.js";
import {
  renderSourceGroupBody,
  renderSourceSummary,
} from "./source-templates.js";

const GROUP_KEYS = [
  "employee_profile",
  "current_contract",
  "related_files",
  "contract_history",
  "attendance_leave",
  "rewards_discipline",
  "renewal_history",
  "processing_history",
];

const setMessage = (message, isError = false) => {
  const el = document.getElementById("crSourceMessage");
  if (!el) return;
  el.textContent = message || "";
  el.className = `font-label-sm text-label-sm mt-2 ${message ? (isError ? "text-error" : "text-primary") : "hidden"}`;
};

const showStep = (stepKey) => {
  document.querySelectorAll("[data-source-step-target]").forEach((button) => {
    const active = button.getAttribute("data-source-step-target") === stepKey;
    button.classList.toggle("bg-primary", active);
    button.classList.toggle("text-on-primary", active);
    button.classList.toggle("bg-surface-container-high", !active);
    button.classList.toggle("text-on-surface-variant", !active);
  });
  document.querySelectorAll("[data-source-panel]").forEach((panel) => {
    panel.classList.toggle(
      "hidden",
      panel.getAttribute("data-source-panel") !== stepKey,
    );
  });
};

const renderGroups = (data) => {
  GROUP_KEYS.forEach((key) => {
    const body = document.querySelector(`[data-source-body="${key}"]`);
    if (body) body.innerHTML = renderSourceGroupBody(data?.groups?.[key]);
  });
};

const renderSummary = (data, item) => {
  const el = document.getElementById("crSourceSummary");
  if (el) el.innerHTML = renderSourceSummary(data, item);
};

const togglePanel = (id, visible) => {
  document.getElementById(id)?.classList.toggle("hidden", !visible);
};

export const setWorkflowVisibility = (data) => {
  const canManage = canManageContractRenewals();
  const processing = data?.groups?.processing_history || {};
  const currentCase = processing.current_case?.items?.[0] || {};
  const proposal = processing.approved_proposal?.items?.[0] || {};
  const hasCase = Boolean(data?.case_id);
  const employeeAgreed =
    String(currentCase.employee_intent || "").trim() === "Đồng ý";
  const employeeResponded = Boolean(
    currentCase.employee_responded_at || currentCase.employee_intent,
  );
  const stageCode = String(currentCase.current_stage || "");
  const stepMatch = stageCode.match(/STEP_(\d+)/);
  const stepNum = stepMatch ? Number(stepMatch[1]) : 0;
  const atEvaluationStage = stageCode === "STEP_5_EVALUATION";
  const waitingConditionConfirm =
    stageCode === "STEP_5B_CONDITION_CONFIRM" ||
    stageCode === "STEP_5B_CONDITION_DISPUTED";
  const evaluationReady = hasCase && employeeResponded && atEvaluationStage;
  const managerContinue = [
    "Tiếp tục tái ký",
    "Tái ký có điều kiện",
    "Đề xuất tiếp tục sử dụng",
  ].includes(String(currentCase.manager_recommendation || "").trim());
  const draftReady =
    !waitingConditionConfirm &&
    (stageCode === "STEP_9_DRAFTING" ||
      stepNum >= 9 ||
      Boolean(proposal.draft_status) ||
      (employeeAgreed && managerContinue));
  togglePanel("crEvaluationPanel", canManage && evaluationReady);
  togglePanel("crProposalPanel", false);
  togglePanel("crDraftSection", canManage && draftReady);
};

const prepareActionButton = (data, mode) => {
  const button = document.getElementById("crSourceCreate");
  if (!button) return;
  button.classList.add("hidden");
  button.dataset.mode = "";
  if (mode !== "create") return;
  if (data?.can_create_case) {
    button.textContent = "Tái ký hợp đồng";
    button.dataset.mode = "create";
    button.classList.remove("hidden");
  }
};

export const closeSourcePanel = () => {
  document.getElementById("crSourcePanel")?.classList.add("hidden");
  state.selectedSource = null;
  setMessage("");
};

export const openSourcePanel = async (item, mode = "view") => {
  const contract = item?.contract || {};
  if (!contract.id) {
    window.showToast?.("Không tìm thấy thông tin hợp đồng cần xem.", "warning");
    return;
  }
  const panel = document.getElementById("crSourcePanel");
  if (!panel) return;
  panel.classList.remove("hidden");
  setText("crSourceMeta", "Đang tải dữ liệu hợp đồng cũ...");
  setText("crSourceEligibility", "");
  renderSummary({}, item);
  setMessage("");
  state.selectedSource = { item, mode, data: null };
  state.sourceLoading = true;
  showStep("contract");
  try {
    const params = { contract_id: contract.id };
    if (item?.renewal_case?.id) params.case_id = item.renewal_case.id;
    const res = await api.get("/contract-renewals/contract-source", { params });
    const data = res.data?.data || {};
    state.selectedSource.data = data;
    const employee = item?.employee || {};
    setText(
      "crSourceMeta",
      `${employee.employee_code || "-"} · ${employee.full_name || "-"} · HĐ ${contract.contract_code || "-"}`,
    );
    const eligibility = data.groups?.current_contract?.eligibility;
    setText(
      "crSourceEligibility",
      eligibility?.eligible
        ? "Đủ điều kiện tạo hồ sơ tái ký: hợp đồng hiện hành chưa bị thay thế."
        : `Chưa đủ điều kiện: ${(eligibility?.reasons || ["Không xác định"]).join(" ")}`,
    );
    renderSummary(data, item);
    renderGroups(data);
    prepareActionButton(data, mode);
    setWorkflowVisibility(data);
  } catch (error) {
    renderSummary({}, item);
    setWorkflowVisibility({});
    setMessage(
      error.response?.data?.message || "Không thể tải hợp đồng cũ cần tái ký.",
      true,
    );
  } finally {
    state.sourceLoading = false;
  }
};

const refreshCurrentSource = async (contractId) => {
  const updated = state.candidates.find(
    (x) => String(x?.contract?.id) === String(contractId),
  );
  if (!updated) return;
  state.selectedSource.item = updated;
  await openSourcePanel(updated, state.selectedSource.mode || "create");
};

export const bindSourceEvents = () => {
  const section = document.getElementById("contractRenewalSection");
  if (!section || section.dataset.sourceBound === "1") return;
  section.dataset.sourceBound = "1";
  section.addEventListener("click", async (event) => {
    const step = event.target.closest("[data-source-step-target]");
    if (step) {
      showStep(step.getAttribute("data-source-step-target"));
      return;
    }
    const action = event.target.closest("[data-source-action]");
    if (!action) return;
    const kind = action.getAttribute("data-source-action");
    if (kind === "close") {
      closeSourcePanel();
      return;
    }
    if (kind !== "create" || state.sourceLoading || !state.selectedSource) return;
    const { item, data } = state.selectedSource;
    if (data?.can_create_case && renewalUiActions.createRenewalCase) {
      await renewalUiActions.createRenewalCase(item, action);
      await refreshCurrentSource(item?.contract?.id);
    }
  });
};

export const resetSourcePanel = () => {
  closeSourcePanel();
  setWorkflowVisibility({});
};
