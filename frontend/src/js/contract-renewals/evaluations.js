import api from "../../services/api.js";
import { getCurrentUser, hasPermission } from "../../services/auth.service.js";
import { canManageContractRenewals } from "./permissions.js";
import { openManagerApprovalModal } from "../contract-renewal-manager-approval-modal.js";
import { openManagerEvaluationModal } from "../contract-renewal-manager-evaluation-modal.js";
import { confirmAction } from "./confirm.js";
import { esc, fmtDate, fmtMoney } from "./format.js";
import {
  EVALUATION_ITEMS,
  EVALUATION_RESULTS,
  LEGACY_EVALUATION_LABELS,
  MANAGER_EVALUATION_RESULTS,
} from "./evaluation-templates.js";
import {
  clearManagerEvaluationCase,
  initEvaluationRequest,
  openEvaluationRequest,
  setManagerEvaluationCase,
  takeManagerEvaluationCase,
} from "./evaluation-request.js";

const stateByRole = {
  HR: { loading: false, error: "", cases: [], selected: null, seq: 0 },
  MANAGER: { loading: false, error: "", cases: [], selected: null, seq: 0 },
};

const managerApprovalState = {
  loading: false,
  error: "",
  cases: [],
  seq: 0,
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

const isContinue = (val) =>
  val === "Tiếp tục tái ký" ||
  val === "Tái ký có điều kiện" ||
  val === "Đề xuất tiếp tục sử dụng";
const isStop = (val) =>
  val === "Không tiếp tục tái ký" || val === "Không đề xuất tiếp tục sử dụng";

const statusLabel = (item) => {
  const mgrResult = item.evaluations?.manager?.result;
  if (mgrResult) {
    if (mgrResult === "Tái ký có điều kiện") return "Quản lý đề xuất: Tái ký có điều kiện";
    if (isContinue(mgrResult)) return "Quản lý đề xuất: Tiếp tục tái ký";
    if (isStop(mgrResult)) return "Quản lý đề xuất: Không tiếp tục tái ký";
  }
  if (item.ready_for_proposal) return "Đã đánh giá, chờ HR lập đề xuất";
  if (item.evaluation_status === "EVALUATION_COMPLETED") return "Đã hoàn tất đánh giá";
  if (item.evaluation_status === "EVALUATION_IN_PROGRESS") return "Đang đánh giá";
  return "Chờ quản lý đánh giá";
};

const statusClass = (item) => {
  const mgrResult = item.evaluations?.manager?.result;
  if (isContinue(mgrResult) || item.ready_for_proposal) {
    return "bg-emerald-50 text-emerald-700";
  }
  if (isStop(mgrResult)) {
    return "bg-error-container text-on-error-container";
  }
  return item.evaluation_status === "EVALUATION_PENDING"
    ? "bg-amber-50 text-amber-700"
    : "bg-surface-container-high text-on-surface-variant";
};

const evaluationText = (evaluation) => {
  if (!evaluation?.result) return "-";
  const scorePart =
    evaluation.scores?.total_score != null
      ? ` · Điểm: ${Number(evaluation.scores.total_score).toFixed(2)}/5.0`
      : "";
  const flagPart = evaluation.is_discrepancy_flagged
    ? " [⚠ Lệch số liệu]"
    : "";
  return `${evaluation.result}${scorePart}${flagPart}${evaluation.evaluated_at ? ` · ${evaluation.evaluated_at}` : ""}`;
};

const evaluationDetailLines = (label, evaluation) => {
  if (!evaluation?.result) return [];
  const items = Object.entries(evaluation.items || {})
    .filter(([, value]) => String(value || "").trim())
    .map(([key, value]) => `  ${LEGACY_EVALUATION_LABELS[key] || key}: ${value}`);
  return [
    `${label}: ${evaluation.result}${evaluation.evaluated_at ? ` (${evaluation.evaluated_at})` : ""}`,
    ...items,
    `  Lý do đề xuất: ${evaluation.note || "-"}`,
  ];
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
      const roleEval = role === "HR" ? item.evaluations?.hr : manager;
      const alreadySubmitted =
        Boolean(roleEval?.result) && roleEval.result !== "Yêu cầu bổ sung";
      const canEvaluate =
        !alreadySubmitted &&
        item.employee_intent === "Đồng ý" &&
        item.current_stage === "STEP_5_EVALUATION";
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
        <div class="mt-3 flex flex-wrap gap-2">
          <button type="button" class="eval-detail px-3 py-1.5 rounded border border-surface-variant text-label-sm" data-id="${esc(item.case_id)}">${alreadySubmitted ? "Xem kết quả đã gửi" : "Xem chi tiết"}</button>
          ${
            role === "HR" &&
            item.employee_intent === "Đồng ý" &&
            !item.evaluations?.manager?.result &&
            (item.current_stage === "STEP_4_EMPLOYEE_RESPONSE" ||
              item.current_stage === "STEP_4_READY_FOR_EVALUATION")
              ? `<button type="button" class="eval-request px-3 py-1.5 rounded bg-primary text-on-primary text-label-sm" data-id="${esc(item.case_id)}">Tạo yêu cầu đánh giá</button>`
              : ""
          }
          ${
            canEvaluate
              ? `<button type="button" class="eval-open px-3 py-1.5 rounded bg-primary text-on-primary text-label-sm" data-id="${esc(item.case_id)}">${role === "HR" ? "Đánh giá HR" : "Thực hiện đánh giá"}</button>`
              : ""
          }
        </div>
      </div>`;
    })
    .join("");
};

const syncManagerSectionVisibility = () => {
  const section = document.getElementById("crManagerEvaluationSection");
  if (!section || !section.closest("#contractRenewalEmployeeMount")) return;
  const user = getCurrentUser();
  const hasEvalPerm = Boolean(user && hasPermission("contract_renewal.evaluate", user));
  const loading = stateByRole.MANAGER.loading || managerApprovalState.loading;
  const hasItems =
    stateByRole.MANAGER.cases.length > 0 || managerApprovalState.cases.length > 0;
  section.classList.toggle("hidden", !hasEvalPerm && !loading && !hasItems);
};

const renderManagerApprovals = () => {
  const body = document.getElementById("crMgrApprovalBody");
  if (!body) return;
  if (managerApprovalState.loading) {
    body.innerHTML = `<div class="px-space-md py-4 text-center text-on-surface-variant">Đang tải danh sách đơn tái ký chờ duyệt...</div>`;
    return;
  }
  if (managerApprovalState.error) {
    body.innerHTML = `<div class="px-space-md py-4 text-center text-error">${esc(managerApprovalState.error)}</div>`;
    return;
  }
  if (!managerApprovalState.cases.length) {
    body.innerHTML = `<div class="px-space-md py-4 text-center text-on-surface-variant">Hiện không có đơn tái ký nào chờ bạn phê duyệt.</div>`;
    return;
  }
  body.innerHTML = managerApprovalState.cases
    .map(
      (item) => `<div class="px-space-md py-space-sm border-b border-surface-variant last:border-b-0" data-approval-case-id="${esc(item.case_id)}">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div class="font-label-md text-label-md text-on-surface">${esc(item.case_code || "-")} · ${esc(item.employee_name || "-")} (${esc(item.employee_code || "-")})</div>
          <span class="px-2 py-0.5 rounded text-label-sm bg-amber-50 text-amber-700">${esc(item.proposal?.status_label || "Chờ phê duyệt")}</span>
        </div>
        <div class="mt-1 text-label-sm text-on-surface-variant">HĐ cũ ${esc(item.contract_code || "-")} · Đề xuất ${esc(item.proposed_contract_type || "-")} (${fmtDate(item.proposed_start_date)} → ${fmtDate(item.proposed_end_date)}) · Lương ký ${fmtMoney(item.proposed_signed_salary)}</div>
        <div class="mt-2 flex flex-wrap gap-2">
          <button type="button" class="mgr-approval-open px-3 py-1.5 rounded bg-primary text-on-primary text-label-sm font-medium" data-id="${esc(item.case_id)}">Duyệt đơn tái ký</button>
        </div>
      </div>`,
    )
    .join("");
};

const loadManagerApprovals = async () => {
  if (!document.getElementById("crMgrApprovalBody")) return;
  const seq = ++managerApprovalState.seq;
  managerApprovalState.loading = true;
  managerApprovalState.error = "";
  renderManagerApprovals();
  try {
    const res = await api.get("/contract-renewals/proposals", {
      params: { status: "APPROVAL", limit: 50 },
    });
    if (seq !== managerApprovalState.seq) return;
    const rows = Array.isArray(res.data?.cases) ? res.data.cases : [];
    managerApprovalState.cases = rows.filter((item) => Boolean(item.can_approve));
  } catch (error) {
    if (seq !== managerApprovalState.seq) return;
    managerApprovalState.error =
      error.response?.data?.message || "Không thể tải danh sách đơn tái ký chờ duyệt.";
    managerApprovalState.cases = [];
  } finally {
    if (seq === managerApprovalState.seq) {
      managerApprovalState.loading = false;
      renderManagerApprovals();
      syncManagerSectionVisibility();
    }
  }
};

const loadCases = async (role) => {
  const config = configByRole[role];
  const state = stateByRole[role];
  if (role === "HR" && !canManageContractRenewals(getCurrentUser())) {
    state.loading = false;
    state.error = "";
    state.cases = [];
    renderRows(role);
    return;
  }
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
      if (role === "MANAGER") syncManagerSectionVisibility();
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

const setFormEditable = (panel, editable, role) => {
  panel.querySelectorAll("[data-eval-result], [data-eval-note], [data-eval-item]").forEach((el) => {
    el.disabled = !editable;
  });
  const submit = panel.querySelector(".eval-submit");
  if (submit) {
    submit.disabled = !editable;
    submit.classList.toggle("hidden", !editable);
    submit.textContent =
      role === "MANAGER" ? "Gửi kết quả về HR" : "Lưu đánh giá";
  }
};

const openForm = async (role, caseId) => {
  if (role === "MANAGER") {
    openManagerEvaluationModal({ case_id: Number(caseId) });
    return;
  }
  const config = configByRole[role];
  const panel = document.getElementById(config.panel);
  const item = stateByRole[role].cases.find(
    (row) => String(row.case_id) === String(caseId),
  );
  if (!panel || !item) return;
  stateByRole[role].selected = item;
  panel.classList.remove("hidden");
  const title = document.getElementById(`${config.panel}Title`);
  if (title) {
    title.textContent =
      role === "MANAGER"
        ? `Form đánh giá nhân viên · ${item.employee_name || ""} (${item.employee_code || "-"}) · ${item.case_code || caseId}`
        : `Ghi nhận đánh giá: ${item.case_code || caseId}`;
  }
  panel.querySelectorAll("[data-eval-result], [data-eval-note], [data-eval-item]").forEach((el) => {
    el.value = "";
  });
  setFormMessage(role, "");
  setFormEditable(panel, false, role);
  const detail = document.getElementById(`${config.panel}Detail`);
  if (detail) detail.classList.add("hidden");
  try {
    const res = await api.get(`/contract-renewals/evaluations/${encodeURIComponent(caseId)}`);
    const data = res.data?.data || {};
    const existing = role === "HR" ? data.evaluations?.hr : data.evaluations?.manager;
    const isCompleted =
      Boolean(existing?.result) && existing.result !== "Yêu cầu bổ sung";
    const canEdit =
      !isCompleted &&
      data.employee_intent === "Đồng ý" &&
      data.current_stage === "STEP_5_EVALUATION";

    if (existing) {
      const resultSelect = panel.querySelector("[data-eval-result]");
      if (resultSelect) {
        if (
          existing.result &&
          ![...resultSelect.options].some((opt) => opt.value === existing.result)
        ) {
          const opt = document.createElement("option");
          opt.value = existing.result;
          opt.textContent = existing.result;
          resultSelect.appendChild(opt);
        }
        resultSelect.value = existing.result || "";
      }
      const noteEl = panel.querySelector("[data-eval-note]");
      if (noteEl) noteEl.value = existing.note || "";
      panel.querySelectorAll("[data-eval-item]").forEach((el) => {
        const key = el.getAttribute("data-eval-item");
        el.value = existing.items?.[key] || "";
      });
    }
    setFormEditable(panel, canEdit, role);
    if (isCompleted) {
      setFormMessage(role, "Đã gửi kết quả đánh giá về HR phụ trách hồ sơ.");
    }

    if (detail) {
      detail.classList.remove("hidden");
      detail.textContent = [
        `Nhân viên: ${data.full_name || item.employee_name || "-"} (${data.employee_code || item.employee_code || "-"}) · Phòng ban: ${data.department_name || item.department_name || "-"}`,
        `Hợp đồng: ${data.contract_code || item.contract_code || "-"} · Hết hạn: ${fmtDate(data.contract_end_date || item.contract_end_date)}`,
        `Nguyện vọng nhân viên: ${data.employee_intent || "Chưa phản hồi"}`,
        ...evaluationDetailLines("Đánh giá quản lý", data.evaluations?.manager),
        ...evaluationDetailLines("Đánh giá HR", data.evaluations?.hr),
      ].join("\n");
    }
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
  const items = {};
  panel.querySelectorAll("[data-eval-item]").forEach((el) => {
    items[el.getAttribute("data-eval-item")] = el.value.trim();
  });

  if (role === "MANAGER") {
    for (const [key, label] of EVALUATION_ITEMS.MANAGER) {
      if (!items[key]) {
        setFormMessage(role, `Vui lòng nhập ${label.toLowerCase()}.`, true);
        panel.querySelector(`[data-eval-item="${key}"]`)?.focus();
        return;
      }
    }
    if (!MANAGER_EVALUATION_RESULTS.includes(result)) {
      setFormMessage(
        role,
        "Vui lòng chọn đề xuất: Tiếp tục tái ký hoặc Không tiếp tục tái ký.",
        true,
      );
      panel.querySelector("[data-eval-result]")?.focus();
      return;
    }
    if (!note) {
      setFormMessage(role, "Bắt buộc nhập lý do đề xuất.", true);
      panel.querySelector("[data-eval-note]")?.focus();
      return;
    }
  } else {
    if (!EVALUATION_RESULTS.includes(result)) {
      setFormMessage(role, "Vui lòng chọn kết quả đánh giá.", true);
      return;
    }
    if (!note) {
      setFormMessage(role, "Vui lòng nhập nhận xét / lý do.", true);
      return;
    }
  }

  const confirmed = await confirmAction(
    role === "MANAGER"
      ? `Gửi kết quả đánh giá với đề xuất “${result}” về HR phụ trách hồ sơ ${state.selected.case_code || state.selected.case_id}?`
      : `Lưu đánh giá “${result}” cho hồ sơ ${state.selected.case_code || state.selected.case_id}?`,
    "Xác nhận gửi đánh giá",
  );
  if (!confirmed) return;

  if (button) button.disabled = true;
  setFormMessage(role, "Đang gửi kết quả đánh giá...");
  let succeeded = false;
  try {
    const suffix = role === "HR" ? "hr" : "manager";
    const res = await api.post(
      `/contract-renewals/evaluations/${encodeURIComponent(state.selected.case_id)}/${suffix}`,
      { result, note, items },
      { timeout: 30000 },
    );
    succeeded = true;
    const hrName = res.data?.data?.recipient_hr?.full_name;
    const okMsg = hrName
      ? `Đã gửi kết quả đánh giá về HR phụ trách: ${hrName}.`
      : "Đã lưu và gửi kết quả đánh giá.";
    setFormMessage(role, okMsg);
    window.showToast?.(okMsg, "success");
    await loadCases(role);
    setFormEditable(panel, false, role);
    window.dispatchEvent(
      new CustomEvent("hrm:manager-evaluation-submitted", {
        detail: res.data?.data || {},
      }),
    );
  } catch (error) {
    const errMsg =
      error?.response?.data?.message ||
      (error?.code === "ECONNABORTED"
        ? "Hết thời gian chờ máy chủ. Vui lòng thử lại."
        : "Không thể lưu đánh giá.");
    setFormMessage(role, errMsg, true);
    window.showToast?.(errMsg, "error");
  } finally {
    if (button && !succeeded) button.disabled = false;
  }
};

const openPendingManagerCase = async () => {
  const caseId = takeManagerEvaluationCase();
  if (!caseId) return;
  if (!stateByRole.MANAGER.cases.some((row) => String(row.case_id) === String(caseId))) {
    await loadCases("MANAGER");
  }
  if (!stateByRole.MANAGER.cases.some((row) => String(row.case_id) === String(caseId))) return;
  clearManagerEvaluationCase();
  await openForm("MANAGER", caseId);
};

export const bindEvaluationEvents = (role, rootId) => {
  const root = document.getElementById(rootId);
  if (!root || root.dataset.evalBound === "1") return;
  root.dataset.evalBound = "1";
  initEvaluationRequest();
  const config = configByRole[role];
  root.addEventListener("click", async (event) => {
    if (event.target.closest(`#${config.refresh}`)) {
      await loadCases(role);
      if (role === "MANAGER") await loadManagerApprovals();
      return;
    }
    const approvalBtn = event.target.closest(".mgr-approval-open");
    if (approvalBtn) {
      openManagerApprovalModal(approvalBtn.getAttribute("data-id"));
      return;
    }
    if (event.target.closest(".eval-close")) {
      document.getElementById(config.panel)?.classList.add("hidden");
      return;
    }
    const requestBtn = event.target.closest(".eval-request");
    if (requestBtn) {
      const item = stateByRole[role].cases.find(
        (row) => String(row.case_id) === String(requestBtn.getAttribute("data-id")),
      );
      openEvaluationRequest(item, () => loadCases(role));
      return;
    }
    const detailBtn = event.target.closest(".eval-detail");
    if (detailBtn) {
      const id = detailBtn.getAttribute("data-id");
      if (role === "MANAGER") {
        openManagerEvaluationModal({ case_id: id });
      } else {
        await openForm(role, id);
      }
      return;
    }
    const openBtn = event.target.closest(".eval-open");
    if (openBtn) {
      const id = openBtn.getAttribute("data-id");
      if (role === "MANAGER") {
        openManagerEvaluationModal({ case_id: id });
      } else {
        await openForm(role, id);
      }
      return;
    }
    const submitBtn = event.target.closest(".eval-submit");
    if (submitBtn) {
      await submitForm(role, submitBtn);
    }
  });
  void loadCases(role).then(() => {
    if (role === "MANAGER") void openPendingManagerCase();
  });
  if (role === "MANAGER") {
    void loadManagerApprovals();
  }
};

window.addEventListener("hrm:open-manager-evaluation", (event) => {
  setManagerEvaluationCase(event.detail?.caseId);
  if (document.getElementById(configByRole.MANAGER.panel)) {
    void openPendingManagerCase();
  }
});

window.addEventListener("hrm:manager-evaluation-submitted", () => {
  if (document.getElementById(configByRole.MANAGER.body)) {
    void loadCases("MANAGER");
  }
  if (document.getElementById(configByRole.HR.body)) {
    void loadCases("HR");
  }
  if (document.getElementById(configByRole.MANAGER.panel)) {
    void openPendingManagerCase();
  }
});

window.addEventListener("hrm:manager-approval-submitted", () => {
  if (document.getElementById("crMgrApprovalBody")) {
    void loadManagerApprovals();
  }
});

export const initHrEvaluationSection = () => bindEvaluationEvents("HR", "contractRenewalSection");
export const initManagerEvaluationSection = () =>
  bindEvaluationEvents("MANAGER", "crManagerEvaluationSection");
