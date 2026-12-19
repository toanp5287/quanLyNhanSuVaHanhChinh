import api from "../services/api.js";
import { confirmAction } from "./contract-renewals/confirm.js";
import { esc, fmtDate } from "./contract-renewals/format.js";

export const RENEWAL_INTENT_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_3_INTENT_REQUEST";

const NOTIFICATION_TITLE = "THÔNG BÁO XÁC NHẬN NGUYỆN VỌNG TÁI KÝ";
const QUESTION =
  "Bạn có nguyện vọng tiếp tục làm việc tại công ty và tái ký hợp đồng không?";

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
  node.className =
    "hidden fixed inset-0 z-[250] items-center justify-center bg-black/50 backdrop-blur-sm";
  node.style.zIndex = "250";
  document.body.appendChild(node);
  let backdropPointerDown = false;
  node.addEventListener("pointerdown", (event) => {
    backdropPointerDown = event.target === node;
  });
  node.addEventListener("click", (event) => {
    const shouldClose = backdropPointerDown && event.target === node && !state.busy;
    backdropPointerDown = false;
    if (shouldClose) closeModal();
  });
  document.addEventListener("keydown", (event) => {
    const confirmOpen = Boolean(document.getElementById("hrmConfirmDialog")?.open);
    if (event.key === "Escape" && !node.classList.contains("hidden") && !confirmOpen && !state.busy) {
      closeModal();
    }
  });
  return node;
};

const closeModal = () => {
  const node = container();
  if (!node) return;
  node.classList.add("hidden");
  node.classList.remove("flex");
  node.innerHTML = "";
  Object.assign(state, { caseId: null, item: null, request: null, intent: "", note: "", busy: false, message: "", isError: false });
};

const setMessage = (message, isError = false) => {
  state.message = message || "";
  state.isError = isError;
};

const dash = (value) => String(value ?? "").trim() || "-";

const dateText = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "-";
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw;
  const formatted = fmtDate(raw);
  const timePart = raw.length > 10 ? ` ${raw.slice(11, 16)}` : "";
  return formatted === "-" ? "-" : `${formatted}${timePart}`;
};

const requestOf = () => {
  const payload = state.item?.payload || {};
  const request = state.request || {};
  const p = payload.employee || {};
  const c = payload.contract || {};
  const e = request.employee || {};
  const ct = request.contract || {};
  const emp = (key) => e?.[key] || p?.[key] || null;
  const con = (key) => ct?.[key] || c?.[key] || null;
  return {
    title: request.template_title || payload.template_title || NOTIFICATION_TITLE,
    question: request.question || payload.question || QUESTION,
    case_code: request.case_code || payload.case_code || "-",
    employee: {
      employee_code: emp("employee_code"), full_name: emp("full_name"),
      department_name: emp("department_name"), position_name: emp("position_name"),
      hire_date: emp("hire_date"), manager_name: emp("manager_name"),
      work_status: emp("work_status"),
    },
    contract: {
      contract_code: con("contract_code"), contract_type: con("contract_type"),
      start_date: con("start_date"), end_date: con("end_date"),
      status: con("status"),
    },
    request_content:
      request.request_content || payload.request_content || "HR chưa ghi nội dung yêu cầu.",
    sent_at: request.sent_at || payload.sent_at || null,
    response_due_at:
      request.response_due_at || payload.response_due_at || payload.response_due_at_display || null,
    employee_responded_at: request.employee_responded_at || null,
    employee_intent: request.employee_intent || null,
    employee_intent_note: request.employee_intent_note || null,
    responded: Boolean(request.responded || request.employee_responded_at),
  };
};

const detailRows = (r) => [
  ["Mã nhân viên", r.employee.employee_code], ["Họ tên", r.employee.full_name], ["Phòng ban", r.employee.department_name], ["Chức danh", r.employee.position_name],
  ["Ngày vào làm", dateText(r.employee.hire_date)], ["Quản lý trực tiếp", r.employee.manager_name], ["Trạng thái làm việc", r.employee.work_status], ["Mã hợp đồng", r.contract.contract_code],
  ["Loại hợp đồng", r.contract.contract_type], ["Ngày bắt đầu", dateText(r.contract.start_date)], ["Ngày kết thúc", dateText(r.contract.end_date)], ["Trạng thái hợp đồng", r.contract.status], ["Hạn phản hồi", dateText(r.response_due_at)],
];

const render = () => {
  const node = container();
  if (!node || !state.caseId) return;
  const r = requestOf();
  const reasonRequired = state.intent === "Không đồng ý";
  const canSubmit =
    Boolean(state.intent) &&
    (!reasonRequired || Boolean(state.note.trim())) &&
    !state.busy;
  const rows = detailRows(r)
    .map(
      ([label, value]) =>
        `<div><span class="font-medium">${esc(label)}:</span> ${esc(dash(value))}</div>`,
    )
    .join("");

  node.innerHTML = `
    <div class="bg-surface-container-lowest rounded-lg shadow-2xl w-[640px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-2rem)] overflow-y-auto p-5">
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="text-xs font-bold uppercase tracking-wide text-primary">Thông báo tái ký hợp đồng</p>
          <h2 class="mt-1 text-lg font-bold text-on-surface">${esc(r.title)}</h2>
          <p class="mt-1 text-sm text-on-surface-variant">Hồ sơ ${esc(r.case_code)}</p>
        </div>
        <button type="button" data-crp-close class="h-8 w-8 rounded hover:bg-surface-container-high text-on-surface-variant" aria-label="Đóng">✕</button>
      </div>
      <div class="mt-4 rounded-lg bg-surface-container-low px-3 py-2 text-sm text-on-surface">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">${rows}</div>
      </div>
      <div class="mt-3 rounded-lg border border-surface-variant px-3 py-2 text-sm text-on-surface">
        <div class="font-medium">${esc(r.question)}</div>
        <div class="mt-2 whitespace-pre-line">${esc(r.request_content)}</div>
        <div class="mt-1 text-xs text-on-surface-variant">Thời gian gửi: ${esc(
          dateText(r.sent_at),
        )}</div>
      </div>
      ${
        r.responded
          ? `<div class="mt-3 rounded-lg bg-surface-container-low px-3 py-2 text-sm text-on-surface">
              <div>Trạng thái: <span class="font-medium">Đã phản hồi</span></div>
              <div>Kết quả: <span class="font-medium ${
                r.employee_intent === "Không đồng ý" ? "text-error" : "text-primary"
              }">${esc(dash(r.employee_intent))}</span></div>
              <div>Thời gian: ${esc(dateText(r.employee_responded_at))}</div>
              <div class="mt-1 whitespace-pre-line">Lý do: ${esc(
                dash(r.employee_intent_note),
              )}</div>
            </div>`
          : `<div class="mt-4">
              <div class="text-label-sm text-on-surface-variant">Phản hồi của bạn</div>
              <div class="mt-2 flex flex-wrap gap-2">
                <button type="button" data-crp-intent="Đồng ý" class="h-9 px-4 rounded border text-sm font-semibold ${
                  state.intent === "Đồng ý"
                    ? "border-primary bg-primary-container text-on-primary-container"
                    : "border-surface-variant text-on-surface"
                }">Đồng ý</button>
                <button type="button" data-crp-intent="Không đồng ý" class="h-9 px-4 rounded border text-sm font-semibold ${
                  state.intent === "Không đồng ý"
                    ? "border-error bg-error-container text-on-error-container"
                    : "border-surface-variant text-on-surface"
                }">Không đồng ý</button>
              </div>
              ${
                  state.intent
                    ? `<label class="mt-3 block text-label-sm text-on-surface-variant">${reasonRequired ? "Lý do không đồng ý (bắt buộc)" : "Nguyện vọng / ghi chú bổ sung (không bắt buộc)"}
                        <textarea data-crp-note rows="3" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Vui lòng nêu rõ lý do hoặc nguyện vọng của bạn">${esc(
                          state.note,
                        )}</textarea>
                       </label>`
                    : ""
              }
              <div class="mt-4 flex items-center justify-between gap-2">
                <div data-crp-message class="text-label-sm ${
                  state.message
                    ? state.isError
                      ? "text-error"
                      : "text-primary"
                    : "hidden"
                }">${esc(state.message)}</div>
                <button type="button" data-crp-submit class="h-9 px-4 rounded bg-primary text-on-primary disabled:opacity-50" ${
                  canSubmit ? "" : "disabled"
                }>${state.busy ? "Đang gửi..." : "Gửi phản hồi"}</button>
              </div>
            </div>`
      }
    </div>`;

  node.classList.remove("hidden");
  node.classList.add("flex");
  node.querySelector("[data-crp-close]")?.addEventListener("click", closeModal);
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
      submit.disabled =
        state.busy ||
        !state.intent ||
        (state.intent === "Không đồng ý" && !state.note.trim());
    }
    const message = node.querySelector("[data-crp-message]");
    if (message && state.message) {
      message.textContent = "";
      message.className = "text-label-sm hidden";
      state.message = "";
    }
  });
  node.querySelector("[data-crp-submit]")?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void submitResponse();
  });
};

const loadRequest = async () => {
  const targetCaseId = state.caseId;
  try {
    const res = await api.get("/contract-renewals/me/requests");
    if (state.caseId !== targetCaseId || state.busy) return;
    const requests = Array.isArray(res.data?.requests) ? res.data.requests : [];
    state.request =
      requests.find((row) => String(row.case_id) === String(targetCaseId)) ||
      state.request;
  } catch (error) {
    if (state.caseId !== targetCaseId || state.busy) return;
    setMessage(
      error.response?.data?.message || "Không thể tải chi tiết yêu cầu.",
      true,
    );
  }
  if (state.caseId === targetCaseId && !state.busy) render();
};

const submitResponse = async () => {
  if (state.busy || !state.caseId || !state.intent) return;
  if (state.intent === "Không đồng ý" && !state.note.trim()) {
    setMessage("Vui lòng nhập lý do khi không đồng ý tái ký.", true);
    render();
    return;
  }
  const confirmed = await confirmAction(
    `Gửi phản hồi “${state.intent}” cho hồ sơ ${requestOf().case_code}?`,
    "Xác nhận gửi phản hồi",
  );
  if (!confirmed) return;
  state.busy = true;
  setMessage("Đang gửi phản hồi...");
  render();
  try {
    await api.post(
      `/contract-renewals/me/requests/${encodeURIComponent(state.caseId)}/response`,
      { employee_intent: state.intent, note: state.note.trim() },
      { timeout: 25000 },
    );
    const notifId = state.item?.id;
    if (notifId) {
      void api
        .patch(`/v1/notifications/${encodeURIComponent(notifId)}/resolve`)
        .catch(() => null);
    }
    const caseId = state.caseId;
    const intentLabel = state.intent;
    closeModal();
    window.showToast?.(
      `Đã gửi phản hồi “${intentLabel}” về HR thành công.`,
      "success",
    );
    window.dispatchEvent(
      new CustomEvent("hrm:renewal-response", {
        detail: { case_id: Number(caseId) },
      }),
    );
  } catch (error) {
    state.busy = false;
    const errMsg =
      error?.code === "ECONNABORTED"
        ? "Hết thời gian chờ phản hồi từ máy chủ. Vui lòng thử lại."
        : error?.response?.data?.message || "Không thể gửi phản hồi.";
    setMessage(errMsg, true);
    window.showToast?.(errMsg, "error");
    render();
  }
};

export const openRenewalIntentRequest = (item) => {
  const caseId = Number(
    item?.payload?.renewal_case_id || item?.payload?.case_id || item?.target_id || 0,
  );
  if (!caseId) return false;
  state.caseId = caseId;
  state.item = item;
  state.request = item?.request || null;
  state.intent = "";
  state.note = "";
  state.busy = false;
  setMessage("");
  ensureContainer();
  render();
  void loadRequest();
  return true;
};
