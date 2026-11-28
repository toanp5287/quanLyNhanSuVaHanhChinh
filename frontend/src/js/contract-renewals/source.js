import api from "../../services/api.js";
import { renewalUiActions, state } from "./state.js";
import { setText } from "./format.js";
import { renderSourceGroupBody } from "./source-templates.js";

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

const STEP_GROUPS = {
  contract: ["employee_profile", "current_contract"],
  evidence: ["related_files", "contract_history"],
  behavior: ["attendance_leave", "rewards_discipline"],
  workflow: ["renewal_history", "processing_history"],
};

const setMessage = (message, isError = false) => {
  const el = document.getElementById("crSourceMessage");
  if (!el) return;
  el.textContent = message || "";
  el.className = `font-label-sm text-label-sm mt-2 ${message ? (isError ? "text-error" : "text-primary") : "hidden"}`;
};

const showStep = (stepKey) => {
  const keys = STEP_GROUPS[stepKey] || STEP_GROUPS.contract;
  document.querySelectorAll("[data-source-step-target]").forEach((button) => {
    const active = button.getAttribute("data-source-step-target") === stepKey;
    button.classList.toggle("bg-primary", active);
    button.classList.toggle("text-on-primary", active);
    button.classList.toggle("bg-surface-container-high", !active);
    button.classList.toggle("text-on-surface-variant", !active);
  });
  GROUP_KEYS.forEach((key) => {
    document
      .querySelector(`[data-source-group="${key}"]`)
      ?.classList.toggle("hidden", !keys.includes(key));
  });
};

const renderGroups = (data) => {
  GROUP_KEYS.forEach((key) => {
    const body = document.querySelector(`[data-source-body="${key}"]`);
    if (body) body.innerHTML = renderSourceGroupBody(data?.groups?.[key]);
  });
};

const prepareActionButton = (data, mode) => {
  const button = document.getElementById("crSourceCreate");
  if (!button) return;
  button.classList.add("hidden");
  button.dataset.mode = "";
  if (mode !== "create") return;
  if (data?.can_create_case) {
    button.textContent = "Tạo hồ sơ tái ký";
    button.dataset.mode = "create";
    button.classList.remove("hidden");
  } else if (data?.can_send_intent) {
    button.textContent = "Gửi yêu cầu xác nhận";
    button.dataset.mode = "intent";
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
    window.alert("Không tìm thấy thông tin hợp đồng cần xem.");
    return;
  }
  const panel = document.getElementById("crSourcePanel");
  if (!panel) return;
  panel.classList.remove("hidden");
  setText("crSourceMeta", "Đang tải dữ liệu hợp đồng cũ...");
  setText("crSourceEligibility", "");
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
    setText(
      "crSourceMeta",
      `${data.auto_fill?.employee_id || "-"} · HĐ ${data.auto_fill?.old_contract_id || contract.id} · ${item?.employee?.full_name || ""} (${item?.employee?.employee_code || ""})`,
    );
    const eligibility = data.groups?.current_contract?.eligibility;
    setText(
      "crSourceEligibility",
      eligibility?.eligible
        ? "Đủ điều kiện tạo hồ sơ tái ký: hợp đồng hiện hành chưa bị thay thế."
        : `Chưa đủ điều kiện: ${(eligibility?.reasons || ["Không xác định"]).join(" ")}`,
    );
    renderGroups(data);
    prepareActionButton(data, mode);
  } catch (error) {
    setMessage(
      error.response?.data?.message || "Không thể tải hợp đồng cũ cần tái ký.",
      true,
    );
  } finally {
    state.sourceLoading = false;
  }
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
    if (kind === "create" && !state.sourceLoading && state.selectedSource) {
      const { item, data } = state.selectedSource;
      if (action.dataset.mode === "intent") {
        renewalUiActions.openIntentForm?.(item);
        closeSourcePanel();
        return;
      }
      if (data?.can_create_case && renewalUiActions.createRenewalCase) {
        await renewalUiActions.createRenewalCase(item, action);
        closeSourcePanel();
      }
    }
  });
};

export const resetSourcePanel = () => {
  closeSourcePanel();
};
