import api from "../services/api.js";
import { confirmAction } from "./contract-renewals/confirm.js";
import {
  EVALUATION_ITEMS,
  LEGACY_EVALUATION_LABELS,
  MANAGER_EVALUATION_RESULTS,
} from "./contract-renewals/evaluation-templates.js";
import { esc, fmtDate } from "./contract-renewals/format.js";

const MODAL_ID = "crManagerEvaluationModal";

const state = {
  caseId: null,
  item: null,
  detail: null,
  loading: false,
  busy: false,
  result: "",
  note: "",
  items: {},
  message: "",
  isError: false,
};

const resetState = () => {
  Object.assign(state, {
    caseId: null,
    item: null,
    detail: null,
    loading: false,
    busy: false,
    result: "",
    note: "",
    items: {},
    message: "",
    isError: false,
  });
};

const container = () => document.getElementById(MODAL_ID);

const closeModal = () => {
  const node = container();
  if (!node) return;
  node.classList.add("hidden");
  node.classList.remove("flex");
  node.innerHTML = "";
  resetState();
};

const ensureContainer = () => {
  if (container()) return container();
  const node = document.createElement("div");
  node.id = MODAL_ID;
  node.className =
    "hidden fixed inset-0 z-[250] items-center justify-center bg-black/50 backdrop-blur-sm p-3 sm:p-4";
  node.style.zIndex = "250";
  document.body.appendChild(node);
  node.addEventListener("click", (event) => {
    if (event.target === node) closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !node.classList.contains("hidden")) {
      closeModal();
    }
  });
  return node;
};

const showToastMessage = (text) => {
  document.getElementById("hrmMgrEvalToast")?.remove();
  const toast = document.createElement("div");
  toast.id = "hrmMgrEvalToast";
  toast.className =
    "fixed bottom-5 right-5 z-[260] max-w-md rounded-lg bg-emerald-700 text-white px-4 py-3 font-body-sm text-body-sm shadow-xl";
  toast.style.zIndex = "260";
  toast.textContent = text;
  document.body.appendChild(toast);
  window.setTimeout(() => toast.remove(), 4000);
};

const dash = (v) => String(v ?? "").trim() || "-";

const render = () => {
  const node = container();
  if (!node || !state.caseId) return;
  document.body.appendChild(node);

  const d = state.detail || {};
  const payload = state.item?.payload || {};
  const existing = d.evaluations?.manager || null;
  const alreadyCompleted =
    Boolean(existing?.result) && existing.result !== "Yêu cầu bổ sung";

  const infoRows = [
    ["Mã hồ sơ", d.case_code || payload.case_code || state.caseId],
    [
      "Nhân viên",
      `${d.employee_name || d.full_name || payload.employee_name || "-"} (${d.employee_code || payload.employee_code || "-"})`,
    ],
    ["Phòng ban", d.department_name || "-"],
    [
      "Hợp đồng",
      `${d.contract_code || payload.contract_code || "-"} · hết hạn ${fmtDate(d.contract_end_date)}`,
    ],
    ["Nguyện vọng nhân viên", d.employee_intent || "Đồng ý"],
    ["Phản hồi lúc", d.employee_responded_at || "-"],
  ];

  const itemsHtml = EVALUATION_ITEMS.MANAGER.map(([key, label]) => {
    const val = alreadyCompleted ? existing.items?.[key] || "" : state.items[key] || "";
    return `
      <label class="text-label-sm text-on-surface-variant block">
        ${esc(label)} <span class="text-error">*</span>
        <textarea data-mgr-eval-item="${key}" rows="2" maxlength="2000" ${
          alreadyCompleted || state.busy ? "disabled" : ""
        } class="mt-1 w-full px-2.5 py-2 rounded border border-surface-variant bg-surface-container-lowest text-on-surface disabled:bg-surface-container-low" placeholder="Nhập ${esc(label.toLowerCase())}">${esc(val)}</textarea>
      </label>`;
  }).join("");

  const currentResult = alreadyCompleted ? existing.result : state.result;
  const currentNote = alreadyCompleted ? existing.note || "" : state.note;

  const extraLegacy = alreadyCompleted
    ? Object.entries(existing.items || {})
        .filter(
          ([k, v]) =>
            String(v || "").trim() &&
            !EVALUATION_ITEMS.MANAGER.some(([mk]) => mk === k),
        )
        .map(
          ([k, v]) =>
            `<div><span class="font-medium">${esc(LEGACY_EVALUATION_LABELS[k] || k)}:</span> ${esc(v)}</div>`,
        )
        .join("")
    : "";

  node.innerHTML = `
    <div class="bg-surface-container-lowest rounded-lg shadow-2xl w-[780px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100vh-2rem)] overflow-y-auto p-5">
      <div class="flex items-start justify-between gap-3 border-b border-surface-variant pb-3">
        <div>
          <p class="text-xs font-bold uppercase tracking-wide text-primary">Đánh giá nhân viên tái ký hợp đồng</p>
          <h2 class="mt-1 text-lg font-bold text-on-surface">Phiếu đánh giá của quản lý trực tiếp</h2>
          <p class="mt-0.5 text-xs text-on-surface-variant">Hoàn thành đánh giá, chọn đề xuất và gửi kết quả trực tiếp về HR phụ trách hồ sơ.</p>
        </div>
        <button type="button" data-mgr-modal-close class="h-8 w-8 rounded hover:bg-surface-container-high text-on-surface-variant" aria-label="Đóng">✕</button>
      </div>

      <div class="mt-3 rounded-lg bg-surface-container-low px-3 py-2.5 text-sm text-on-surface">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
          ${infoRows
            .map(
              ([label, value]) =>
                `<div><span class="font-medium text-on-surface-variant">${esc(label)}:</span> ${esc(dash(value))}</div>`,
            )
            .join("")}
        </div>
      </div>

      ${
        state.loading
          ? `<div class="py-8 text-center text-sm text-on-surface-variant">Đang tải thông tin hồ sơ đánh giá...</div>`
          : `
            <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4">${itemsHtml}</div>
            ${extraLegacy ? `<div class="mt-2 rounded bg-surface-container-low p-2 text-xs">${extraLegacy}</div>` : ""}

            <div class="mt-4">
              <div class="text-label-sm text-on-surface-variant mb-2">Đề xuất của quản lý <span class="text-error">*</span></div>
              <div class="flex flex-wrap gap-2">
                ${MANAGER_EVALUATION_RESULTS.map((opt) => {
                  const selected = currentResult === opt;
                  const isContinue = opt === "Tiếp tục tái ký";
                  const cls = selected
                    ? isContinue
                      ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                      : "border-error bg-error-container text-on-error-container"
                    : "border-surface-variant text-on-surface hover:bg-surface-container-low";
                  return `<button type="button" data-mgr-eval-result="${esc(opt)}" ${
                    alreadyCompleted || state.busy ? "disabled" : ""
                  } class="h-10 px-4 rounded border text-sm font-semibold transition-colors ${cls}">${esc(opt)}</button>`;
                }).join("")}
              </div>
            </div>

            <label class="mt-3 block text-label-sm text-on-surface-variant">
              Lý do đề xuất <span class="text-error">*</span>
              <textarea data-mgr-eval-note rows="3" maxlength="5000" ${
                alreadyCompleted || state.busy ? "disabled" : ""
              } class="mt-1 w-full px-2.5 py-2 rounded border border-surface-variant bg-surface-container-lowest text-on-surface disabled:bg-surface-container-low" placeholder="Bắt buộc nhập lý do đề xuất">${esc(currentNote)}</textarea>
            </label>

            <div class="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-surface-variant">
              <div data-mgr-eval-message class="text-label-sm ${
                state.message
                  ? state.isError
                    ? "text-error"
                    : "text-primary"
                  : alreadyCompleted
                    ? "text-emerald-700"
                    : "hidden"
              }">${esc(
                state.message ||
                  (alreadyCompleted ? "Đã gửi kết quả đánh giá về HR phụ trách hồ sơ." : ""),
              )}</div>
              <div class="flex justify-end gap-2 ml-auto">
                <button type="button" data-mgr-modal-close class="h-9 px-4 rounded border border-surface-variant text-sm">Đóng</button>
                ${
                  alreadyCompleted
                    ? ""
                    : `<button type="button" data-mgr-eval-submit class="h-9 px-4 rounded bg-primary text-on-primary text-sm font-semibold disabled:opacity-50" ${
                        state.busy ? "disabled" : ""
                      }>${state.busy ? "Đang gửi..." : "Duyệt & gửi kết quả về HR"}</button>`
                }
              </div>
            </div>
          `
      }
    </div>`;

  node.classList.remove("hidden");
  node.classList.add("flex");

  node.querySelectorAll("[data-mgr-modal-close]").forEach((btn) => {
    btn.addEventListener("click", closeModal);
  });
  node.querySelectorAll("[data-mgr-eval-item]").forEach((el) => {
    el.addEventListener("input", (event) => {
      state.items[el.getAttribute("data-mgr-eval-item")] = event.target.value;
    });
  });
  node.querySelector("[data-mgr-eval-note]")?.addEventListener("input", (event) => {
    state.note = event.target.value;
  });
  node.querySelectorAll("[data-mgr-eval-result]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (alreadyCompleted || state.busy) return;
      state.result = btn.getAttribute("data-mgr-eval-result") || "";
      state.message = "";
      state.isError = false;
      render();
    });
  });
  node.querySelector("[data-mgr-eval-submit]")?.addEventListener("click", submitModal);
};

const loadDetail = async () => {
  state.loading = true;
  render();
  try {
    const res = await api.get(
      `/contract-renewals/evaluations/${encodeURIComponent(state.caseId)}`,
    );
    state.detail = res.data?.data || {};
  } catch (error) {
    state.message =
      error.response?.data?.message || "Không thể tải chi tiết yêu cầu đánh giá.";
    state.isError = true;
  } finally {
    state.loading = false;
    render();
  }
};

const submitModal = async () => {
  if (state.busy || !state.caseId) return;
  const items = {};
  for (const [key, label] of EVALUATION_ITEMS.MANAGER) {
    const val = String(state.items[key] || "").trim();
    if (!val) {
      state.message = `Vui lòng nhập ${label.toLowerCase()}.`;
      state.isError = true;
      render();
      container()?.querySelector(`[data-mgr-eval-item="${key}"]`)?.focus();
      return;
    }
    items[key] = val;
  }
  if (!MANAGER_EVALUATION_RESULTS.includes(state.result)) {
    state.message =
      "Vui lòng chọn đề xuất: Tiếp tục tái ký hoặc Không tiếp tục tái ký.";
    state.isError = true;
    render();
    return;
  }
  const note = String(state.note || "").trim();
  if (!note) {
    state.message = "Bắt buộc nhập lý do đề xuất.";
    state.isError = true;
    render();
    container()?.querySelector("[data-mgr-eval-note]")?.focus();
    return;
  }

  const confirmed = await confirmAction(
    `Xác nhận gửi đánh giá với đề xuất “${state.result}” về HR phụ trách hồ sơ ${state.detail?.case_code || state.caseId}?`,
    "Xác nhận duyệt & gửi về HR",
  );
  if (!confirmed) return;

  state.busy = true;
  state.message = "Đang gửi kết quả đánh giá về HR...";
  state.isError = false;
  render();

  try {
    const res = await api.post(
      `/contract-renewals/evaluations/${encodeURIComponent(state.caseId)}/manager`,
      { result: state.result, note, items },
    );
    const notifId = state.item?.id;
    if (notifId) {
      await api
        .patch(`/api/v1/notifications/${encodeURIComponent(notifId)}/resolve`)
        .catch(() => null);
      window.dispatchEvent(
        new CustomEvent("hrm:notification-resolved", {
          detail: { id: notifId, type: state.item?.type },
        }),
      );
    }
    const hrName = res.data?.data?.recipient_hr?.full_name;
    const submittedData = res.data?.data || {};
    closeModal();
    showToastMessage(
      hrName
        ? `Đã duyệt đánh giá (${submittedData.result}) và gửi về HR phụ trách: ${hrName}.`
        : `Đã duyệt đánh giá (${submittedData.result}) và gửi kết quả về HR.`,
    );
    window.dispatchEvent(
      new CustomEvent("hrm:manager-evaluation-submitted", {
        detail: submittedData,
      }),
    );
  } catch (error) {
    state.busy = false;
    state.message = error.response?.data?.message || "Không thể gửi kết quả đánh giá.";
    state.isError = true;
    render();
  }
};

export const openManagerEvaluationModal = (item) => {
  const caseId = Number(item?.payload?.renewal_case_id || item?.target_id || item?.case_id || 0);
  if (!caseId) return false;
  document.getElementById("hrmNotificationDropdown")?.classList.add("hidden");
  resetState();
  state.caseId = caseId;
  state.item = item || null;
  ensureContainer();
  render();
  void loadDetail();
  return true;
};
