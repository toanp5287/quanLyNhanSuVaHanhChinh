import api from "../../services/api.js";
import { esc, fmtDate } from "./format.js";
import { EVALUATION_RESULTS } from "./evaluation-templates.js";

const stateByRole = {
  HR: { loading: false, error: "", cases: [], selected: null, seq: 0 },
  MANAGER: { loading: false, error: "", cases: [], selected: null, seq: 0 },
};

const configByRole = {
  HR: {
    body: "crEvalBody",
    keyword: "crEvalKeyword",
    refresh: "crEvalRefresh",
    panel: "crEvalFormPanel",
    endpoint: "/contract-renewals/evaluations/hr",
  },
  MANAGER: {
    body: "crMgrEvalBody",
    keyword: null,
    refresh: "crMgrEvalRefresh",
    panel: "crMgrEvalFormPanel",
    endpoint: "/contract-renewals/evaluations/manager",
  },
};

const statusLabel = (item) => {
  if (item.ready_for_proposal) return "Đã đánh giá, chờ HR lập đề xuất";
  if (item.evaluation_status === "EVALUATION_COMPLETED") return "Đã hoàn tất đánh giá";
  if (item.evaluation_status === "EVALUATION_IN_PROGRESS") return "Đang đánh giá";
  return "Chưa đánh giá";
};

const statusClass = (item) =>
  item.ready_for_proposal
    ? "bg-emerald-50 text-emerald-700"
    : item.evaluation_status === "EVALUATION_PENDING"
      ? "bg-amber-50 text-amber-700"
      : "bg-surface-container-high text-on-surface-variant";

const evaluationText = (evaluation) => {
  if (!evaluation?.result) return "-";
  return `${evaluation.result}${evaluation.evaluated_at ? ` · ${evaluation.evaluated_at}` : ""}`;
};

const renderRows = (role) => {
  const config = configByRole[role];
  const body = document.getElementById(config.body);
  if (!body) return;
  const state = stateByRole[role];
  if (state.loading) {
    body.innerHTML = `<div class="px-space-md py-6 text-center text-on-surface-variant">Đang tải danh sách đánh giá...</div>`;
    return;
  }
  if (state.error) {
    body.innerHTML = `<div class="px-space-md py-6 text-center text-error">${esc(state.error)}</div>`;
    return;
  }
  if (!state.cases.length) {
    body.innerHTML = `<div class="px-space-md py-6 text-center text-on-surface-variant">Không có hồ sơ nào cần đánh giá trong phạm vi của bạn.</div>`;
    return;
  }

  body.innerHTML = state.cases
    .map((item) => {
      const manager = item.evaluations?.manager;
      return `<div class="px-space-md py-space-sm border-b border-surface-variant last:border-b-0" data-case-id="${esc(item.case_id)}">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div class="font-label-md text-label-md text-on-surface">${esc(item.case_code || "-")} · ${esc(item.employee_name || "-")} (${esc(item.employee_code || "-")})</div>
          <span class="px-2 py-0.5 rounded text-label-sm ${statusClass(item)}">${esc(statusLabel(item))}</span>
        </div>
        <div class="mt-1 text-label-sm text-on-surface-variant">Hợp đồng ${esc(item.contract_code || "-")} · Hết hạn ${fmtDate(item.contract_end_date)} · Phản hồi lúc ${esc(item.employee_responded_at || "-")}</div>
        <div class="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2 text-label-sm text-on-surface">
          <div class="rounded bg-surface-container-low px-3 py-2">Quản lý: ${esc(evaluationText(manager))}</div>
          <div class="rounded bg-surface-container-low px-3 py-2">HR: ${esc(evaluationText(item.evaluations?.hr))}</div>
        </div>
        <div class="mt-3 flex gap-2">
          <button type="button" class="eval-detail px-2 py-1 rounded border border-surface-variant text-label-sm" data-id="${esc(item.case_id)}">Xem chi tiết</button>
          <button type="button" class="eval-open px-2 py-1 rounded bg-primary text-on-primary text-label-sm" data-id="${esc(item.case_id)}">${role === "HR" ? "Đánh giá HR" : "Đánh giá quản lý"}</button>
        </div>
      </div>`;
    })
    .join("");
};

const loadCases = async (role) => {
  const config = configByRole[role];
  const state = stateByRole[role];
  const seq = ++state.seq;
  state.loading = true;
  state.error = "";
  renderRows(role);
  try {
    const params = {};
    const keywordEl = config.keyword ? document.getElementById(config.keyword) : null;
    if (keywordEl?.value.trim()) params.keyword = keywordEl.value.trim();
    const res = await api.get(config.endpoint, { params });
    if (seq !== state.seq) return;
    state.cases = Array.isArray(res.data?.cases) ? res.data.cases : [];
  } catch (error) {
    if (seq !== state.seq) return;
    state.error = error.response?.data?.message || "Không thể tải danh sách đánh giá.";
    state.cases = [];
  } finally {
    if (seq === state.seq) {
      state.loading = false;
      renderRows(role);
    }
  }
};

const setFormMessage = (role, message, isError = false) => {
  const panel = document.getElementById(configByRole[role].panel);
  const el = panel?.querySelector("[data-eval-message]");
  if (!el) return;
  el.textContent = message || "";
  el.className = `font-label-sm text-label-sm ${
    message ? (isError ? "text-error" : "text-primary") : "hidden"
  }`;
};

const openForm = async (role, caseId) => {
  const config = configByRole[role];
  const panel = document.getElementById(config.panel);
  const item = stateByRole[role].cases.find(
    (row) => String(row.case_id) === String(caseId),
  );
  if (!panel || !item) return;
  stateByRole[role].selected = item;
  panel.classList.remove("hidden");
  const title = document.getElementById(`${config.panel}Title`);
  if (title) title.textContent = `Ghi nhận đánh giá: ${item.case_code || caseId}`;
  panel.querySelectorAll("[data-eval-result]").forEach((el) => {
    el.value = "";
  });
  panel.querySelectorAll("[data-eval-note]").forEach((el) => {
    el.value = "";
  });
  panel.querySelectorAll("[data-eval-item]").forEach((el) => {
    el.value = "";
  });
  panel.querySelector("[data-eval-message]")?.classList.add("hidden");
  const detail = document.getElementById(`${config.panel}Detail`);
  if (detail) detail.classList.add("hidden");
  try {
    const res = await api.get(`/contract-renewals/evaluations/${encodeURIComponent(caseId)}`);
    const data = res.data?.data || {};
    if (detail) {
      detail.classList.remove("hidden");
      detail.textContent = [
        `Nhân viên: ${data.full_name || item.employee_name || "-"} (${data.employee_code || item.employee_code || "-"})`,
        `Hợp đồng: ${data.contract_code || item.contract_code || "-"}`,
        `Nguyện vọng: ${data.employee_intent || "Chưa phản hồi"}`,
        `Kết quả quản lý hiện có: ${data.evaluations?.manager?.result || "chưa có"}`,
        ...(Array.isArray(data.history) && data.history.length
          ? ["Lịch sử:", ...data.history.map((entry) => `${entry.evaluated_at || "-"} · ${entry.evaluator_name || "Hệ thống"} · ${entry.result || "-"}${entry.note ? ` · ${entry.note}` : ""}`)]
          : []),
      ].join("\n");
    }
  } catch (error) {
    setFormMessage(role, error.response?.data?.message || "Không thể tải chi tiết hồ sơ.", true);
  }
};

const submitForm = async (role, button) => {
  const config = configByRole[role];
  const state = stateByRole[role];
  const panel = document.getElementById(config.panel);
  if (!panel || !state.selected || button?.disabled) return;
  const result = panel.querySelector("[data-eval-result]")?.value || "";
  const note = panel.querySelector("[data-eval-note]")?.value.trim() || "";
  if (!EVALUATION_RESULTS.includes(result)) {
    setFormMessage(role, "Vui lòng chọn kết quả đánh giá.", true);
    return;
  }
  if (!note) {
    setFormMessage(role, "Vui lòng nhập nhận xét đánh giá.", true);
    return;
  }
  const items = {};
  panel.querySelectorAll("[data-eval-item]").forEach((el) => {
    items[el.getAttribute("data-eval-item")] = el.value.trim();
  });
  if (button) button.disabled = true;
  setFormMessage(role, "Đang lưu đánh giá...");
  try {
    const suffix = role === "HR" ? "hr" : "manager";
    await api.post(
      `/contract-renewals/evaluations/${encodeURIComponent(state.selected.case_id)}/${suffix}`,
      { result, note, items },
    );
    setFormMessage(role, "Đã lưu kết quả đánh giá.");
    await loadCases(role);
    panel.classList.add("hidden");
  } catch (error) {
    setFormMessage(role, error.response?.data?.message || "Không thể lưu đánh giá.", true);
    if (button) button.disabled = false;
  }
};

export const bindEvaluationEvents = (role, rootId) => {
  const root = document.getElementById(rootId);
  if (!root || root.dataset.evalBound === "1") return;
  root.dataset.evalBound = "1";
  const config = configByRole[role];
  root.addEventListener("click", async (event) => {
    if (event.target.closest(`#${config.refresh}`)) {
      await loadCases(role);
      return;
    }
    if (event.target.closest(".eval-close")) {
      document.getElementById(config.panel)?.classList.add("hidden");
      return;
    }
    const detailBtn = event.target.closest(".eval-detail");
    if (detailBtn) {
      await openForm(role, detailBtn.getAttribute("data-id"));
      return;
    }
    const openBtn = event.target.closest(".eval-open");
    if (openBtn) {
      await openForm(role, openBtn.getAttribute("data-id"));
      return;
    }
    const submitBtn = event.target.closest(".eval-submit");
    if (submitBtn) {
      await submitForm(role, submitBtn);
    }
  });
  loadCases(role);
};

export const initHrEvaluationSection = () => bindEvaluationEvents("HR", "contractRenewalSection");
export const initManagerEvaluationSection = () =>
  bindEvaluationEvents("MANAGER", "crManagerEvaluationSection");
