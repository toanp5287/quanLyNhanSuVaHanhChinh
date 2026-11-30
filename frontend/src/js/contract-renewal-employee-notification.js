import api from "../services/api.js";
import { esc, fmtDate } from "./contract-renewals/format.js";

export const RENEWAL_INTENT_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_3_INTENT_REQUEST";

const state = {
  caseId: null,
  item: null,
  request: null,
  intent: "",
  note: "",
  busy: false,
  message: "",
  isError: false,
};

const container = () => document.getElementById("crEmployeeRequestModal");

const ensureContainer = () => {
  if (container()) return container();
  const node = document.createElement("div");
  node.id = "crEmployeeRequestModal";
  node.className = "hidden fixed inset-0 z-[190] items-center justify-center bg-black/50 backdrop-blur-sm";
  document.body.appendChild(node);
  node.addEventListener("click", (event) => {
    if (event.target === node) closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !node.classList.contains("hidden")) closeModal();
  });
  return node;
};

const closeModal = () => {
  const node = container();
  if (!node) return;
  node.classList.add("hidden");
  node.classList.remove("flex");
  node.innerHTML = "";
  state.caseId = null;
  state.item = null;
  state.request = null;
  state.intent = "";
  state.note = "";
  state.busy = false;
  state.message = "";
  state.isError = false;
};

const setMessage = (message, isError = false) => {
  state.message = message || "";
  state.isError = isError;
};

const payloadOf = () => state.item?.payload || {};

const requestOf = () => {
  const payload = payloadOf();
  const request = state.request || {};
  return {
    case_code: request.case_code || payload.case_code || "-",
    contract_code: request.contract?.contract_code || payload.contract_code || "-",
    contract_end_date: request.contract?.end_date || null,
    request_content: request.request_content || payload.request_content || "",
    response_due_at: request.response_due_at || payload.response_due_at || null,
    sent_at: request.sent_at || payload.sent_at || null,
    employee_responded_at:
      request.employee_responded_at || payload.responded_at || null,
    employee_intent: request.employee_intent || payload.employee_intent || null,
    employee_intent_note:
      request.employee_intent_note || payload.employee_intent_note || null,
  };
};

const render = () => {
  const node = container();
  if (!node || !state.caseId) return;
  const r = requestOf();
  const responded = Boolean(r.employee_responded_at || r.employee_intent);
  const noteVisible = state.intent === "Không đồng ý";
  const canSubmit = Boolean(state.intent) && (!noteVisible || Boolean(state.note.trim()));
  node.innerHTML = `
    <div class="bg-surface-container-lowest rounded-lg shadow-2xl w-[620px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-2rem)] overflow-y-auto p-5">
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="text-xs font-bold uppercase tracking-wide text-primary">Thông báo tái ký hợp đồng</p>
          <h2 class="mt-1 text-lg font-bold text-on-surface">Yêu cầu xác nhận tái ký</h2>
          <p class="mt-1 text-sm text-on-surface-variant">Hồ sơ ${esc(r.case_code)} · Hợp đồng ${esc(r.contract_code)}</p>
        </div>
        <button type="button" data-crp-close class="h-8 w-8 rounded hover:bg-surface-container-high text-on-surface-variant" aria-label="Đóng">✕</button>
      </div>
      <div class="mt-4 rounded-lg bg-surface-container-low px-3 py-2 text-sm text-on-surface">
        <div>Hợp đồng: <span class="font-medium">${esc(r.contract_code)}</span></div>
        <div>Ngày hết hạn: <span class="font-medium">${esc(fmtDate(r.contract_end_date) || "-")}</span></div>
        <div>Thời hạn phản hồi: <span class="font-medium">${esc(r.response_due_at || "-")}</span></div>
        <button type="button" data-crp-contract class="mt-2 text-xs font-bold text-primary hover:underline">Xem chi tiết hợp đồng</button>
        <div data-crp-contract-detail class="hidden mt-2 whitespace-pre-line text-xs text-on-surface-variant"></div>
      </div>
      <div class="mt-3">
        <div class="text-label-sm text-on-surface-variant">Nội dung yêu cầu từ HR</div>
        <div class="mt-1 rounded-lg border border-surface-variant px-3 py-2 text-sm text-on-surface whitespace-pre-line">${esc(r.request_content || "HR chưa ghi nội dung yêu cầu.")}</div>
      </div>
      ${
        responded
          ? `<div class="mt-3 rounded-lg bg-surface-container-low px-3 py-2 text-sm text-on-surface">
              <div>Trạng thái: <span class="font-medium">Đã phản hồi</span></div>
              <div>Kết quả: <span class="font-medium ${String(r.employee_intent) === "Không đồng ý" ? "text-error" : "text-primary"}">${esc(r.employee_intent || "-")}</span></div>
              <div>Thời gian: ${esc(r.employee_responded_at || "-")}</div>
              ${
                r.employee_intent_note
                  ? `<div class="mt-1">Nội dung/lý do: ${esc(r.employee_intent_note)}</div>`
                  : ""
              }
            </div>`
          : `<div class="mt-4">
              <div class="text-label-sm text-on-surface-variant">Phản hồi của bạn</div>
              <div class="mt-2 flex flex-wrap gap-2">
                <button type="button" data-crp-intent="Đồng ý" class="h-9 px-3 rounded border ${state.intent === "Đồng ý" ? "border-primary bg-primary-container text-on-primary-container" : "border-surface-variant text-on-surface"}">Đồng ý tái ký</button>
                <button type="button" data-crp-intent="Không đồng ý" class="h-9 px-3 rounded border ${state.intent === "Không đồng ý" ? "border-error bg-error-container text-on-error-container" : "border-surface-variant text-on-surface"}">Không đồng ý tái ký</button>
              </div>
              ${
                noteVisible
                  ? `<label class="mt-3 block text-label-sm text-on-surface-variant">Lý do không đồng ý (bắt buộc)
                      <textarea data-crp-note rows="3" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Vui lòng nêu rõ lý do">${esc(state.note)}</textarea>
                    </label>`
                  : state.intent === "Đồng ý"
                    ? `<label class="mt-3 block text-label-sm text-on-surface-variant">Nguyện vọng bổ sung (không bắt buộc)
                        <textarea data-crp-note rows="2" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Ví dụ: vị trí, lương, phụ cấp">${esc(state.note)}</textarea>
                      </label>`
                    : ""
              }
              <div class="mt-4 flex items-center justify-between gap-2">
                <div data-crp-message class="text-label-sm ${state.message ? (state.isError ? "text-error" : "text-primary") : "hidden"}">${esc(state.message)}</div>
                <button type="button" data-crp-submit class="h-9 px-4 rounded bg-primary text-on-primary disabled:opacity-50" ${canSubmit && !state.busy ? "" : "disabled"}>${state.busy ? "Đang gửi..." : "Gửi phản hồi"}</button>
              </div>
            </div>`
      }
    </div>`;
  node.classList.remove("hidden");
  node.classList.add("flex");
  node.querySelector("[data-crp-close]")?.addEventListener("click", closeModal);
  node.querySelector("[data-crp-contract]")?.addEventListener("click", showContractDetail);
  node.querySelectorAll("[data-crp-intent]").forEach((button) => {
    button.addEventListener("click", () => {
      state.intent = button.getAttribute("data-crp-intent") || "";
      state.note = "";
      setMessage("");
      render();
    });
  });
  node.querySelector("[data-crp-note]")?.addEventListener("input", (event) => {
    state.note = event.target.value || "";
    const submit = node.querySelector("[data-crp-submit]");
    if (submit) {
      const noteRequired = state.intent === "Không đồng ý";
      const noteReady = !noteRequired || Boolean(state.note.trim());
      submit.disabled = state.busy || !state.intent || !noteReady;
    }
  });
  node.querySelector("[data-crp-submit]")?.addEventListener("click", submitResponse);
};

const loadRequest = async () => {
  try {
    const res = await api.get("/contract-renewals/me/requests");
    const requests = Array.isArray(res.data?.requests) ? res.data.requests : [];
    state.request =
      requests.find((row) => String(row.case_id) === String(state.caseId)) || null;
  } catch (error) {
    setMessage(
      error.response?.data?.message || "Không thể tải chi tiết yêu cầu.",
      true,
    );
  }
  render();
};

const showContractDetail = async (event) => {
  const target = event.currentTarget.nextElementSibling;
  if (!target || !state.caseId) return;
  target.classList.remove("hidden");
  target.textContent = "Đang tải chi tiết hợp đồng...";
  try {
    const res = await api.get("/contract-renewals/case-detail", {
      params: { case_id: state.caseId },
    });
    const contract = res.data?.data?.current_contract?.items?.[0] || {};
    target.textContent = [
      `Mã hợp đồng: ${contract.contract_code || "-"}`,
      `Loại: ${contract.contract_type || "-"}`,
      `Từ ngày: ${fmtDate(contract.start_date) || "-"}`,
      `Đến ngày: ${fmtDate(contract.end_date) || "-"}`,
      `Trạng thái: ${contract.contract_status || "-"}`,
    ].join("\n");
  } catch (error) {
    target.textContent =
      error.response?.data?.message || "Không thể tải chi tiết hợp đồng.";
  }
};

const submitResponse = async () => {
  if (state.busy || !state.caseId || !state.intent) return;
  if (state.intent === "Không đồng ý" && !state.note.trim()) {
    setMessage("Vui lòng nhập lý do khi không đồng ý tái ký.", true);
    render();
    return;
  }
  state.busy = true;
  setMessage("Đang gửi phản hồi...");
  render();
  try {
    await api.post(
      `/contract-renewals/me/requests/${encodeURIComponent(state.caseId)}/response`,
      { employee_intent: state.intent, note: state.note.trim() },
    );
    if (state.item?.id) {
      await api
        .patch(`/api/v1/notifications/${encodeURIComponent(state.item.id)}/resolve`)
        .catch(() => null);
    }
    window.dispatchEvent(
      new CustomEvent("hrm:renewal-response", {
        detail: { case_id: Number(state.caseId) },
      }),
    );
    closeModal();
  } catch (error) {
    state.busy = false;
    setMessage(
      error.response?.data?.message || "Không thể gửi phản hồi.",
      true,
    );
    render();
  }
};

export const openRenewalIntentRequest = (item) => {
  const caseId = Number(item?.payload?.renewal_case_id || item?.target_id || 0);
  if (!caseId) return false;
  state.caseId = caseId;
  state.item = item;
  state.request = null;
  state.intent = "";
  state.note = "";
  state.busy = false;
  setMessage("");
  ensureContainer();
  render();
  void loadRequest();
  return true;
};
