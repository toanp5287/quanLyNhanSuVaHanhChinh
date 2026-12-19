import api from "../../services/api.js";
import { esc } from "./format.js";

export const EVALUATION_REQUEST_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_5_EVALUATION_REQUEST";

let activeItem = null;
let activeCallback = null;
let pendingCaseId = null;
let bound = false;

export const setManagerEvaluationCase = (caseId) => {
  pendingCaseId = Number(caseId) || null;
};

export const takeManagerEvaluationCase = () => pendingCaseId;

export const clearManagerEvaluationCase = () => {
  pendingCaseId = null;
};

export const openManagerEvaluationRequest = (item) => {
  const caseId = Number(item?.payload?.renewal_case_id || item?.target_id || 0);
  if (!caseId) return false;
  document.getElementById("hrmNotificationDropdown")?.classList.add("hidden");
  const event = new CustomEvent("hrm:open-manager-evaluation", {
    detail: { caseId },
  });
  pendingCaseId = caseId;
  if (window.location.hash === "#/ho-so-ca-nhan") {
    window.dispatchEvent(event);
  } else {
    window.location.hash = "#/ho-so-ca-nhan";
  }
  return true;
};

const row = (label, value) => `
  <div class="rounded bg-surface-container-low px-3 py-2">
    <div class="text-label-sm text-on-surface-variant">${esc(label)}</div>
    <div class="font-label-sm text-label-sm text-on-surface">${esc(value || "-")}</div>
  </div>`;

const dialogTemplate = () => `
<div id="crEvalRequestDialog" class="hidden fixed inset-0 z-[250] items-center justify-center bg-black/50 p-4" style="z-index: 250;">
  <div class="w-full max-w-2xl rounded-lg bg-surface-container-lowest p-space-md shadow-xl">
    <div class="flex items-center justify-between gap-2">
      <div class="font-headline-sm text-headline-sm font-bold text-on-surface">Tạo yêu cầu đánh giá</div>
      <button type="button" data-eval-request-close class="px-2 py-1 rounded border border-surface-variant text-label-sm">Đóng</button>
    </div>
    <div id="crEvalRequestInfo" class="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2"></div>
    <div class="mt-3 text-label-sm text-on-surface-variant">Chỉ gửi khi nhân viên đã đồng ý. Hệ thống sẽ gửi yêu cầu và thông báo tới đúng quản lý trực tiếp có tài khoản hợp lệ.</div>
    <div id="crEvalRequestMessage" class="hidden mt-3 font-label-sm text-label-sm"></div>
    <div class="mt-4 flex justify-end gap-2">
      <button type="button" data-eval-request-close class="h-9 px-4 rounded border border-surface-variant">Hủy</button>
      <button type="button" data-eval-request-confirm class="h-9 px-4 rounded bg-primary text-on-primary disabled:opacity-50">Xác nhận gửi</button>
    </div>
  </div>
</div>`;

const setMessage = (text, isError = false) => {
  const dialog = document.getElementById("crEvalRequestDialog");
  const el = dialog?.querySelector("#crEvalRequestMessage");
  if (!el) return;
  el.textContent = text || "";
  el.className = `mt-3 font-label-sm text-label-sm ${
    text ? (isError ? "text-error" : "text-primary") : "hidden"
  }`;
};

const closeDialog = () => {
  const dialog = document.getElementById("crEvalRequestDialog");
  dialog?.classList.add("hidden");
  dialog?.classList.remove("flex");
  activeItem = null;
  activeCallback = null;
  setMessage("");
};

export const initEvaluationRequest = () => {
  if (bound) return;
  const host = document.getElementById("crEvalRequestDialog") || (() => {
    const wrapper = document.createElement("div");
    wrapper.innerHTML = dialogTemplate();
    const node = wrapper.firstElementChild;
    document.body.appendChild(node);
    return node;
  })();
  bound = true;
  host.addEventListener("click", async (event) => {
    if (event.target === host || event.target.closest("[data-eval-request-close]")) {
      closeDialog();
      return;
    }
    const confirm = event.target.closest("[data-eval-request-confirm]");
    if (!confirm || !activeItem || confirm.disabled) return;
    confirm.disabled = true;
    setMessage("Đang gửi yêu cầu đánh giá...");
    try {
      const response = await api.post(
        `/contract-renewals/evaluations/${encodeURIComponent(activeItem.case_id)}/request`,
      );
      const manager = response.data?.data?.manager || {};
      setMessage(`Đã gửi yêu cầu đánh giá tới ${manager.full_name || manager.username || "quản lý trực tiếp"}.`);
      const callback = activeCallback;
      window.dispatchEvent(
        new CustomEvent("hrm:evaluation-request-sent", {
          detail: response.data?.data || {},
        }),
      );
      closeDialog();
      await callback?.();
    } catch (error) {
      setMessage(error.response?.data?.message || "Không thể gửi yêu cầu đánh giá.", true);
      confirm.disabled = false;
    }
  });
};

export const openEvaluationRequest = (item, onSuccess) => {
  initEvaluationRequest();
  if (!item) return;
  activeItem = item;
  activeCallback = onSuccess || null;
  const dialog = document.getElementById("crEvalRequestDialog");
  const info = dialog?.querySelector("#crEvalRequestInfo");
  if (!dialog || !info) return;
  info.innerHTML = [
    row("Hồ sơ", item.case_code || item.case_id),
    row("Nhân viên", `${item.employee_name || "-"} (${item.employee_code || "-"})`),
    row("Hợp đồng", `${item.contract_code || "-"} · hết hạn ${item.contract_end_date || "-"}`),
    row("Phản hồi", `${item.employee_intent || "-"} · ${item.employee_responded_at || "-"}`),
    row("Quản lý trực tiếp", `${item.manager_name || "Chưa xác định"} (${item.manager_code || "-"})`),
    row("Tài khoản nhận", item.manager_username || "Chưa có tài khoản hợp lệ"),
  ].join("");
  const confirm = dialog.querySelector("[data-eval-request-confirm]");
  const readyStages = new Set([
    "STEP_4_EMPLOYEE_RESPONSE",
    "STEP_4_READY_FOR_EVALUATION",
  ]);
  const hasAgreed = item.employee_intent === "Đồng ý";
  const isNotEvaluated = !item.manager_evaluated_at;
  const isStageReady = readyStages.has(item.current_stage);
  const hasValidManager = Boolean(item.manager_user_id || item.manager_username);
  const canSend = hasAgreed && isNotEvaluated && isStageReady && hasValidManager;
  confirm.disabled = !canSend;
  let reason = "";
  if (!hasAgreed) {
    reason = "Chỉ tạo được yêu cầu đánh giá khi nhân viên đã phản hồi đồng ý tái ký.";
  } else if (!isNotEvaluated) {
    reason = "Hồ sơ này đã có kết quả đánh giá từ quản lý trực tiếp.";
  } else if (!isStageReady) {
    reason = "Hồ sơ không ở trạng thái chờ tạo yêu cầu đánh giá.";
  } else if (!hasValidManager) {
    reason = "Không xác định được quản lý trực tiếp hoặc tài khoản hợp lệ để gửi.";
  }
  setMessage(reason, !canSend);
  document.body.appendChild(dialog);
  dialog.classList.remove("hidden");
  dialog.classList.add("flex");
};
