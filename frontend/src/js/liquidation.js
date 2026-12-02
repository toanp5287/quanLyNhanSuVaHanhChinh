import liquidationHtml from "../pages/liquidation.html?raw";
import api from "../services/api.js";
import { getCurrentUser, logout } from "../services/auth.service.js";
import { setupShell } from "./home.js";

const FORM_DRAFT_KEY = "hrm.liquidation.formDraft";
const HANDOVER_DRAFT_KEY = "hrm.liquidation.handoverDraft";
const TERMINATION_DRAFT_KEY = "hrm.liquidation.terminationDraft";
const REOPEN_KEY = "hrm.liquidation.reopenForm";
const EDITOR_CONTEXT_KEY = "hrm.documentEditor.requestContext";

const currentOwnerKey = () => String(state.user?.user_id || "guest");
const formDraftKey = () => `${FORM_DRAFT_KEY}.${currentOwnerKey()}`;
const handoverDraftKey = (employeeId) =>
  employeeId ? `${HANDOVER_DRAFT_KEY}.${currentOwnerKey()}.${employeeId}` : null;
const terminationDraftKey = (employeeId) =>
  employeeId ? `${TERMINATION_DRAFT_KEY}.${currentOwnerKey()}.${employeeId}` : null;
const readScopedDocDraft = (key, employeeId) => {
  if (!key || !employeeId) return null;
  const draft = readJson(key);
  if (!draft?.html) return null;
  if (draft.employee_id && String(draft.employee_id) !== String(employeeId)) return null;
  if (draft.owner_user_id && String(draft.owner_user_id) !== currentOwnerKey()) return null;
  return draft;
};

const CREATOR_ROLES = ["HR_ADMIN", "SUPER_ADMIN", "MANAGER", "DIRECTOR"];

const STATUS_META = {
  PENDING_EMPLOYEE_HANDOVER: {
    label: "Chờ NV xác nhận bàn giao",
    badge: "bg-orange-100 text-orange-700",
  },
  PENDING_HR: {
    label: "Chờ Nhân sự & Hành chính kiểm tra",
    badge: "bg-blue-100 text-blue-700",
  },
  PENDING_DIRECTOR: {
    label: "Chờ Giám đốc ký",
    badge: "bg-amber-100 text-amber-700",
  },
  COMPLETED: { label: "Hoàn tất", badge: "bg-emerald-100 text-emerald-700" },
  REJECTED: { label: "Từ chối", badge: "bg-red-100 text-red-600" },
};

const SOURCE_LABELS = {
  RESIGNATION: "Đơn nghỉ việc",
  VIOLATION: "Vi phạm / kỷ luật",
  OTHER: "Khác",
};

const state = {
  user: null,
  requests: [],
  summary: {},
  employees: [],
  resignations: [],
  status: "ALL",
  keyword: "",
  sourceType: "",
  fromDate: "",
  toDate: "",
  searchTimer: null,
  requestSeq: 0,
  form: null,
  employeeQuery: "",
  employeeActiveIndex: -1,
};

const emptyForm = () => ({
  employee_id: "",
  source_type: "VIOLATION",
  source_request_id: "",
  effective_date: "",
  violation_reference: "",
  reason: "",
  handover_note: "",
  settlement_note: "",
  employee: null,
});

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const formatDate = (value) => {
  if (!value) return "—";
  const [year, month, day] = String(value).slice(0, 10).split("-");
  if (!year || !month || !day) return escapeHtml(value);
  return `${day}/${month}/${year}`;
};

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return escapeHtml(value);
  return date.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const setText = (selector, value) => {
  const element = document.querySelector(selector);
  if (element) element.textContent = value;
};

const readJson = (key) => {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
};

const writeJson = (key, value) => {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    return false;
  }
};

const removeKeys = (...keys) => {
  keys.filter(Boolean).forEach((key) => sessionStorage.removeItem(key));
};

const showNotice = (message, isError = false) => {
  const notice = document.getElementById("liquidationNotice");
  if (!notice) return;
  notice.textContent = message;
  notice.className = isError
    ? "flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm border-error/30 bg-error-container text-on-error-container"
    : "flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm border-primary/30 bg-primary-fixed text-on-primary-fixed";
};

const hideNotice = () => {
  const notice = document.getElementById("liquidationNotice");
  if (!notice) return;
  notice.textContent = "";
  notice.className = "hidden";
};

const showFormError = (message) => {
  const error = document.getElementById("liquidationFormError");
  if (!error) return;
  error.textContent = message;
  error.classList.remove("hidden");
  error.scrollIntoView({ behavior: "smooth", block: "center" });
};

const hideFormError = () => {
  document.getElementById("liquidationFormError")?.classList.add("hidden");
};

const bindOnce = (element, event, handler) => {
  if (!element) return;
  const marker = `hrmLiquidationBound_${event}`;
  if (element.dataset[marker] === "1") return;
  element.dataset[marker] = "1";
  element.addEventListener(event, handler);
};

const ensureViewMounted = () => {
  if (!window.__HRM_SPA__) return;
  const main = document.querySelector("main");
  if (!main) return;

  const doc = new DOMParser().parseFromString(liquidationHtml, "text/html");
  const view = doc.querySelector("main > div");
  if (!view) return;

  main.innerHTML = "";
  document.getElementById("modal-liquidation-form")?.remove();
  main.appendChild(document.importNode(view, true));
  const modal = doc.getElementById("modal-liquidation-form");
  if (modal) document.body.appendChild(document.importNode(modal, true));
};

const openModal = (id) => {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

const closeModal = (id) => {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const employeeById = (id) =>
  state.employees.find((employee) => String(employee.id) === String(id)) || null;

const resignationById = (id) =>
  state.resignations.find((item) => String(item.id) === String(id)) || null;

const employeeLabel = (employee) => {
  if (!employee) return "";
  const parts = [
    employee.employee_code,
    employee.full_name,
    employee.department_name,
  ].filter(Boolean);
  return parts.join(" — ");
};

const normalizeSearchText = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();

const employeeMatchesQuery = (employee, query) => {
  const q = normalizeSearchText(query);
  if (!q) return true;
  return [employee.employee_code, employee.full_name, employee.department_name]
    .filter(Boolean)
    .some((value) => normalizeSearchText(value).includes(q));
};

const filteredEmployees = () =>
  state.employees.filter((employee) =>
    employeeMatchesQuery(employee, state.employeeQuery),
  );

const syncEmployeeSearchInput = () => {
  const search = document.getElementById("liqEmployeeSearch");
  if (!search) return;
  const selected = employeeById(state.form?.employee_id);
  search.value = selected ? employeeLabel(selected) : String(state.employeeQuery || "");
};

const closeEmployeeOptions = () => {
  const panel = document.getElementById("liqEmployeeOptions");
  const search = document.getElementById("liqEmployeeSearch");
  panel?.classList.add("hidden");
  search?.setAttribute("aria-expanded", "false");
  state.employeeActiveIndex = -1;
};

const selectEmployee = (employeeId, options = {}) => {
  const { focusSearch = false, closeList = true } = options;
  const normalized = employeeId ? String(employeeId) : "";
  const employee = employeeById(normalized);
  if (state.form) state.form.employee_id = normalized;
  const hidden = document.getElementById("liqEmployee");
  if (hidden) hidden.value = normalized;
  state.employeeQuery = employee ? "" : String(state.employeeQuery || "");
  syncEmployeeSearchInput();
  renderResignationOptions(normalized);
  if (document.getElementById("liqSourceRequest")) {
    document.getElementById("liqSourceRequest").value = "";
  }
  restoreDocumentStatus(normalized);
  if (closeList) closeEmployeeOptions();
  else renderEmployeeOptions();
  if (focusSearch) document.getElementById("liqEmployeeSearch")?.focus();
};

const renderEmployeeOptions = () => {
  const panel = document.getElementById("liqEmployeeOptions");
  if (!panel) return;
  const query = String(state.employeeQuery || "").trim();
  const selectedId = String(state.form?.employee_id || "");
  const list = filteredEmployees();
  if (!list.length) {
    panel.innerHTML = `<div class="px-3 py-2 font-body-sm text-body-sm text-on-surface-variant">Không tìm thấy nhân viên phù hợp.</div>`;
    panel.classList.remove("hidden");
    document.getElementById("liqEmployeeSearch")?.setAttribute("aria-expanded", "true");
    return;
  }

  state.employeeActiveIndex = Math.min(state.employeeActiveIndex, list.length - 1);
  panel.innerHTML = list
    .map((employee, index) => {
      const id = String(employee.id);
      const active = index === state.employeeActiveIndex;
      const selected = id === selectedId;
      return `<button type="button" role="option" aria-selected="${selected ? "true" : "false"}" data-employee-option-id="${escapeHtml(id)}" class="w-full px-3 py-2 text-left border-b border-surface-variant last:border-b-0 hover:bg-surface-container-low ${active ? "bg-surface-container-low" : ""}">
        <p class="font-body-sm text-body-sm text-on-surface ${selected ? "font-semibold" : ""}">${escapeHtml(employeeLabel(employee))}</p>
      </button>`;
    })
    .join("");
  panel.classList.remove("hidden");
  document.getElementById("liqEmployeeSearch")?.setAttribute("aria-expanded", "true");
};

const renderResignationOptions = () => {
  const select = document.getElementById("liqSourceRequest");
  if (!select) return;
  const list = [...state.resignations];
  const selected = resignationById(select.value || state.form?.source_request_id);
  if (selected && !list.some((item) => String(item.id) === String(selected.id))) {
    list.unshift(selected);
  }

  select.innerHTML = [
    '<option value="">Chọn đơn nghỉ việc đã duyệt...</option>',
    ...list
      .sort(
        (left, right) =>
          String(right.submitted_at || right.last_working_date || right.start_date || "").localeCompare(
            String(left.submitted_at || left.last_working_date || left.start_date || ""),
          ),
      )
      .map((item) => {
        const owner = [item.employee_code || item.employee_code_at_submit, item.full_name || item.full_name_at_submit]
          .filter(Boolean)
          .join(" — ");
        const liquidated = Number(item.liquidation_id) ? " — đã có thanh lý" : "";
        return `<option value="${escapeHtml(item.id)}">#${escapeHtml(item.id)} — ${escapeHtml(owner || "Nhân viên")} — ${formatDate(item.submitted_at || item.last_working_date || item.start_date)}${liquidated}</option>`;
      }),
  ].join("");
};

const renderResignationHint = () => {
  const detail = document.getElementById("liqResignationDetail");
  const countBadge = document.getElementById("liqResignationCount");
  const listEl = document.getElementById("liqResignationList");
  if (!detail) return;

  const total = state.resignations.length;
  if (countBadge) {
    countBadge.textContent = `${total} đơn`;
    countBadge.classList.toggle("hidden", total === 0);
  }

  if (!total) {
    detail.textContent = "Không có đơn nghỉ việc đã duyệt chờ lập hồ sơ thanh lý.";
    if (listEl) {
      listEl.innerHTML = "";
      listEl.classList.add("hidden");
    }
    return;
  }

  detail.textContent = "Chọn đơn nghỉ việc bên dưới để lập đề xuất thanh lý & bàn giao tương ứng.";
  if (!listEl) return;

  listEl.classList.remove("hidden");
  listEl.innerHTML = state.resignations
    .map((item) => {
      const fullName = item.full_name || item.full_name_at_submit || "Nhân viên";
      const empCode = item.employee_code || item.employee_code_at_submit || "";
      const dept = item.department_name || item.department_name_at_submit || "";
      const submittedText = formatDate(item.submitted_at || item.start_date);
      const reasonText = item.reason ? String(item.reason).trim() : "—";
      const meta = [empCode, dept].filter(Boolean).join(" · ");
      return `
        <div class="rounded-lg border border-primary/20 bg-surface-container-lowest px-space-sm py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="inline-flex items-center px-1.5 py-0.5 rounded bg-primary-fixed text-on-primary-fixed font-label-sm text-label-sm font-semibold">#${escapeHtml(item.id)}</span>
              <span class="font-body-md text-body-md font-semibold text-on-surface">${escapeHtml(fullName)}</span>
              ${meta ? `<span class="font-label-sm text-label-sm text-on-surface-variant">${escapeHtml(meta)}</span>` : ""}
              <span class="font-label-sm text-label-sm text-primary font-medium">· Gửi ngày: ${submittedText}</span>
            </div>
            <p class="font-body-sm text-body-sm text-on-surface-variant truncate mt-0.5" title="${escapeHtml(reasonText)}">${escapeHtml(reasonText)}</p>
          </div>
          <div class="flex items-center gap-space-xs shrink-0">
            <button
              class="h-8 px-space-sm rounded border border-surface-variant text-on-surface hover:bg-surface-container font-label-sm text-label-sm"
              data-view-resignation-id="${escapeHtml(item.id)}"
              type="button"
            >Xem đơn</button>
            <button
              class="h-8 px-space-sm rounded bg-primary text-on-primary hover:bg-primary-container font-label-sm text-label-sm flex items-center gap-1"
              data-use-resignation-id="${escapeHtml(item.id)}"
              type="button"
            >
              <span class="material-symbols-outlined text-[16px]">add_circle</span>
              <span>Lập thanh lý</span>
            </button>
          </div>
        </div>
      `;
    })
    .join("");
};

const loadEmployeesAndResignations = async () => {
  if (!CREATOR_ROLES.includes(state.user?.role_id)) {
    state.employees = [];
    state.resignations = [];
    return;
  }
  const [empResult, reqResult] = await Promise.allSettled([
    api.get("/employees"),
    api.get("/employee-requests", {
      params: { request_type: "RESIGNATION", status: "APPROVED" },
    }),
  ]);

  if (reqResult.status === "fulfilled") {
    const reqList = Array.isArray(reqResult.value?.data?.data?.requests)
      ? reqResult.value.data.data.requests
      : [];
    state.resignations = reqList;
  } else {
    state.resignations = [];
  }

  if (empResult.status === "fulfilled") {
    const empData =
      empResult.value?.data?.data?.employees ||
      empResult.value?.data?.employees ||
      [];
    state.employees = Array.isArray(empData) ? empData : [];
  } else {
    const seen = new Set();
    state.employees = state.resignations
      .filter((r) => {
        if (!r.employee_id || seen.has(String(r.employee_id))) return false;
        seen.add(String(r.employee_id));
        return true;
      })
      .map((r) => ({
        id: r.employee_id,
        employee_code: r.employee_code || r.employee_code_at_submit || `NV${r.employee_id}`,
        full_name: r.full_name || r.full_name_at_submit || "Nhân viên",
        department_name: r.department_name || r.department_name_at_submit || "",
      }));
  }

  if (empResult.status === "rejected" && reqResult.status === "rejected") {
    showNotice("Không thể tải danh sách nhân viên hoặc đơn nghỉ việc.", true);
  }
  renderEmployeeOptions();
  renderResignationOptions(state.form?.employee_id);
  renderResignationHint();
};

const renderSummary = () => {
  setText("#liqCountAll", String(state.summary.total ?? 0));
  setText("#liqCountPending", String(state.summary.pending ?? 0));
  setText("#liqCountCompleted", String(state.summary.completed ?? 0));
  setText("#liqCountRejected", String(state.summary.rejected ?? 0));
  document.querySelectorAll("[data-liquidation-status]").forEach((card) => {
    const selected = card.getAttribute("data-liquidation-status") === state.status;
    card.classList.toggle("border-primary", selected);
    card.classList.toggle("border-transparent", !selected);
  });
};

const renderRows = () => {
  const tbody = document.getElementById("liqBody");
  if (!tbody) return;
  if (!state.requests.length) {
    tbody.innerHTML = `<tr><td class="px-3 py-8 text-center text-on-surface-variant" colspan="9">Không có đề xuất thanh lý nào phù hợp.</td></tr>`;
    return;
  }

  tbody.innerHTML = state.requests
    .map((row) => {
      const status = STATUS_META[row.status] || {
        label: row.status || "—",
        badge: "bg-surface-container-high text-on-surface-variant",
      };
      return `
        <tr class="cursor-pointer hover:bg-surface-container-low transition-colors" data-view-liquidation-id="${escapeHtml(row.id)}">
          <td class="px-3 py-3 font-semibold text-on-surface">${escapeHtml(row.code || `#${row.id}`)}</td>
          <td class="px-3 py-3">
            <p class="font-medium text-on-surface">${escapeHtml(row.full_name || "—")}</p>
            <p class="font-label-sm text-label-sm text-on-surface-variant">${escapeHtml(row.employee_code || "")}</p>
          </td>
          <td class="px-3 py-3 text-on-surface-variant">${escapeHtml(SOURCE_LABELS[row.source_type] || row.source_type || "—")}</td>
          <td class="px-3 py-3 min-w-[220px]">
            <p class="text-on-surface truncate" title="${escapeHtml(row.reason)}">${escapeHtml(row.reason)}</p>
            ${row.violation_reference ? `<p class="font-label-sm text-label-sm text-on-surface-variant">${escapeHtml(row.violation_reference)}</p>` : ""}
          </td>
          <td class="px-3 py-3 whitespace-nowrap text-on-surface-variant">${formatDate(row.effective_date)}</td>
          <td class="px-3 py-3">
            <p class="text-on-surface">${escapeHtml(row.proposed_by_name || "—")}</p>
            <p class="font-label-sm text-label-sm text-on-surface-variant">${escapeHtml(row.proposed_by_role || "")}</p>
          </td>
          <td class="px-3 py-3 text-center">
            <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${status.badge}">
              <span class="w-1.5 h-1.5 rounded-full bg-current opacity-70"></span>${escapeHtml(status.label)}
            </span>
          </td>
          <td class="px-3 py-3 text-center">
            <div class="flex flex-wrap items-center justify-center gap-1 text-[11px] font-medium">
              <span class="rounded px-1.5 py-0.5 ${Number(row.employee_handover_confirmed) ? "bg-emerald-100 text-emerald-700" : "bg-surface-container-high text-on-surface-variant"}" title="Nhân viên xác nhận bàn giao">NV</span>
              <span class="rounded px-1.5 py-0.5 ${Number(row.hr_checked) ? "bg-emerald-100 text-emerald-700" : "bg-surface-container-high text-on-surface-variant"}" title="Chuyên viên Nhân sự kiểm tra &amp; ký">NS</span>
              <span class="rounded px-1.5 py-0.5 ${Number(row.admin_checked) ? "bg-emerald-100 text-emerald-700" : "bg-surface-container-high text-on-surface-variant"}" title="Chuyên viên Hành chính kiểm tra &amp; ký">HC</span>
            </div>
          </td>
          <td class="px-3 py-3 text-center">
            <button class="h-8 px-space-sm rounded border border-surface-variant text-primary hover:bg-primary-fixed font-label-sm text-label-sm" data-view-liquidation-id="${escapeHtml(row.id)}" type="button">Xem</button>
          </td>
        </tr>
      `;
    })
    .join("");
};

const renderTableLoading = () => {
  const tbody = document.getElementById("liqBody");
  if (tbody) {
    tbody.innerHTML = `<tr><td class="px-3 py-8 text-center text-on-surface-variant" colspan="9">Đang tải danh sách đề xuất...</td></tr>`;
  }
};

const renderTableError = (message) => {
  const tbody = document.getElementById("liqBody");
  if (tbody) {
    tbody.innerHTML = `<tr><td class="px-3 py-8 text-center text-error" colspan="9">${escapeHtml(message)}</td></tr>`;
  }
};

const loadRequests = async () => {
  const sequence = ++state.requestSeq;
  hideNotice();
  renderTableLoading();
  try {
    const params = {};
    if (state.status !== "ALL") params.status = state.status;
    if (state.sourceType) params.source_type = state.sourceType;
    if (state.keyword) params.keyword = state.keyword;
    if (state.fromDate) params.from_date = state.fromDate;
    if (state.toDate) params.to_date = state.toDate;

    const response = await api.get("/liquidation-requests", { params });
    if (sequence !== state.requestSeq) return;
    const data = response?.data?.data || {};
    state.requests = Array.isArray(data.requests) ? data.requests : [];
    state.summary = data.summary || {};
    renderSummary();
    renderRows();
  } catch (error) {
    if (sequence !== state.requestSeq) return;
    renderTableError(
      error?.response?.data?.message || "Không thể tải danh sách đề xuất thanh lý.",
    );
  }
};

const syncSourceVisibility = () => {
  const sourceType = document.getElementById("liqSourceType")?.value || "VIOLATION";
  const group = document.getElementById("liqSourceRequestGroup");
  if (group) group.classList.toggle("hidden", sourceType !== "RESIGNATION");
};

const syncSourceRequestPrefill = () => {
  const sourceType = document.getElementById("liqSourceType")?.value;
  const requestId = document.getElementById("liqSourceRequest")?.value;
  if (sourceType !== "RESIGNATION" || !requestId) return;
  const request = resignationById(requestId);
  if (!request) return;
  if (String(state.form?.employee_id || "") !== String(request.employee_id)) {
    selectEmployee(request.employee_id, { closeList: true });
  }
  renderResignationOptions(String(request.employee_id));
  const sourceSelect = document.getElementById("liqSourceRequest");
  if (sourceSelect) sourceSelect.value = String(request.id);
  const dateInput = document.getElementById("liqEffectiveDate");
  const fallbackDate =
    request.last_working_date ||
    request.start_date ||
    String(request.submitted_at || "").slice(0, 10);
  if (dateInput && fallbackDate) {
    dateInput.value = String(fallbackDate).slice(0, 10);
  }
  const reason = document.getElementById("liqReason");
  if (reason && !reason.value.trim()) reason.value = request.reason || "";
  const reference = document.getElementById("liqViolationReference");
  if (reference) reference.value = `Đơn nghỉ việc #${request.id}`;
};

const collectForm = () => {
  const employeeId = document.getElementById("liqEmployee")?.value || "";
  return {
    employee_id: employeeId,
    employee: employeeById(employeeId),
    source_type: document.getElementById("liqSourceType")?.value || "VIOLATION",
    source_request_id: document.getElementById("liqSourceRequest")?.value || "",
    effective_date: document.getElementById("liqEffectiveDate")?.value || "",
    violation_reference: document.getElementById("liqViolationReference")?.value || "",
    reason: document.getElementById("liqReason")?.value || "",
    handover_note: document.getElementById("liqHandoverNote")?.value || "",
    settlement_note: document.getElementById("liqSettlementNote")?.value || "",
  };
};

const fillForm = (form = emptyForm()) => {
  state.form = { ...emptyForm(), ...form };
  state.employeeQuery = "";
  state.employeeActiveIndex = -1;
  const set = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.value = value ?? "";
  };
  set("liqEmployee", state.form.employee_id);
  set("liqSourceType", state.form.source_type || "VIOLATION");
  syncEmployeeSearchInput();
  renderResignationOptions(state.form.employee_id);
  set("liqSourceRequest", state.form.source_request_id);
  set("liqEffectiveDate", state.form.effective_date);
  set("liqViolationReference", state.form.violation_reference);
  set("liqReason", state.form.reason);
  set("liqHandoverNote", state.form.handover_note);
  set("liqSettlementNote", state.form.settlement_note);
  syncSourceVisibility();
  restoreDocumentStatus();
  hideFormError();
  closeEmployeeOptions();
};

const openForm = (prefill = null) => {
  fillForm(prefill || emptyForm());
  openModal("modal-liquidation-form");
};

const openFormFromResignation = (item) => {
  if (!item) return;
  openForm({
    employee_id: item.employee_id,
    source_type: "RESIGNATION",
    source_request_id: item.id,
    effective_date:
      item.last_working_date ||
      item.start_date ||
      String(item.submitted_at || "").slice(0, 10) ||
      "",
    reason: item.reason || "",
    violation_reference: `Đơn nghỉ việc #${item.id}`,
  });
};

const closeForm = () => {
  closeModal("modal-liquidation-form");
};

const removeLiquidationModals = () => {
  document.getElementById("modal-liquidation-form")?.remove();
};

const saveFormDraft = () => {
  const form = collectForm();
  state.form = form;
  writeJson(formDraftKey(), form);
  return form;
};

const restoreDocumentStatus = (employeeId = "") => {
  const activeEmployeeId = String(
    employeeId ||
      document.getElementById("liqEmployee")?.value ||
      state.form?.employee_id ||
      "",
  ).trim();
  const handover = readScopedDocDraft(
    handoverDraftKey(activeEmployeeId),
    activeEmployeeId,
  );
  const termination = readScopedDocDraft(
    terminationDraftKey(activeEmployeeId),
    activeEmployeeId,
  );
  const handoverEl = document.getElementById("liqHandoverDocStatus");
  if (handoverEl) {
    handoverEl.textContent = handover?.html
      ? `Đã soạn thủ công lúc ${formatDateTime(handover.saved_at)}`
      : "Tự tạo bản chuẩn theo thông tin đề xuất";
    handoverEl.className = handover?.html
      ? "font-body-sm text-body-sm text-emerald-700 font-medium mt-0.5"
      : "font-body-sm text-body-sm text-on-surface-variant mt-0.5";
  }
  const terminationEl = document.getElementById("liqTerminationDocStatus");
  if (terminationEl) {
    terminationEl.textContent = termination?.html
      ? `Đã soạn thủ công lúc ${formatDateTime(termination.saved_at)}`
      : "Tự tạo bản chuẩn theo thông tin đề xuất";
    terminationEl.className = termination?.html
      ? "font-body-sm text-body-sm text-emerald-700 font-medium mt-0.5"
      : "font-body-sm text-body-sm text-on-surface-variant mt-0.5";
  }
};

const openDocumentEditor = (kind) => {
  hideFormError();
  const form = saveFormDraft();
  if (!form.employee_id) {
    showFormError("Vui lòng chọn nhân viên trước khi soạn văn bản đính kèm.");
    document.getElementById("liqEmployeeSearch")?.focus();
    return;
  }
  const isHandover = kind === "handover";
  const context = {
    type: isHandover ? "LIQUIDATION_HANDOVER" : "LIQUIDATION_TERMINATION",
    template_id: isHandover ? "handover" : "termination-minutes",
    return_hash: "#/thanh-ly-hop-dong",
    return_key: REOPEN_KEY,
    draft_key: isHandover
      ? handoverDraftKey(form.employee_id)
      : terminationDraftKey(form.employee_id),
    form_draft_key: formDraftKey(),
    owner_user_id: currentOwnerKey(),
    employee_id: form.employee_id,
  };
  if (!writeJson(EDITOR_CONTEXT_KEY, context)) {
    showFormError("Không thể mở trình soạn văn bản. Vui lòng thử lại.");
    return;
  }
  removeLiquidationModals();
  window.location.hash = "#/soan-van-ban/don-tu";
};

const submitLiquidation = async (event) => {
  event.preventDefault();
  hideFormError();
  const form = saveFormDraft();
  if (!form.employee_id) {
    showFormError("Vui lòng chọn nhân viên.");
    return;
  }
  if (!form.reason) {
    showFormError("Vui lòng nhập lý do thanh lý.");
    return;
  }
  if (!form.effective_date) {
    showFormError("Vui lòng chọn ngày chấm dứt hiệu lực.");
    return;
  }
  if (form.source_type === "RESIGNATION" && !form.source_request_id) {
    showFormError("Vui lòng chọn đơn nghỉ việc đã duyệt.");
    return;
  }
  const handover = readScopedDocDraft(
    handoverDraftKey(form.employee_id),
    form.employee_id,
  );
  const termination = readScopedDocDraft(
    terminationDraftKey(form.employee_id),
    form.employee_id,
  );

  const button = document.getElementById("btnSubmitLiquidation");
  const original = button?.innerHTML || "";
  if (button) {
    button.disabled = true;
    button.innerHTML = "<span>Đang gửi...</span>";
  }
  try {
    await api.post("/liquidation-requests", {
      employee_id: Number(form.employee_id),
      source_type: form.source_type,
      source_request_id: form.source_request_id ? Number(form.source_request_id) : null,
      effective_date: form.effective_date,
      violation_reference: form.violation_reference,
      reason: form.reason,
      handover_note: form.handover_note,
      settlement_note: form.settlement_note,
      handover_document_json: handover?.content || null,
      handover_document_html: handover?.html || undefined,
      termination_document_json: termination?.content || null,
      termination_document_html: termination?.html || undefined,
    });
    closeForm();
    removeKeys(
      formDraftKey(),
      handoverDraftKey(form.employee_id),
      terminationDraftKey(form.employee_id),
    );
    showNotice("Đã lập đề xuất thanh lý & bàn giao và chuyển cho nhân viên xác nhận bàn giao công việc.");
    await loadEmployeesAndResignations();
    await loadRequests();
  } catch (error) {
    showFormError(
      error?.response?.data?.message ||
        error?.message ||
        "Không thể gửi đề xuất thanh lý.",
    );
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = original;
    }
  }
};

const bindEvents = () => {
  bindOnce(document.getElementById("btnRefreshLiquidations"), "click", async () => {
    await Promise.all([loadEmployeesAndResignations(), loadRequests()]);
  });
  bindOnce(document.getElementById("btnCreateLiquidation"), "click", async () => {
    if (!state.employees.length && !state.resignations.length) {
      await loadEmployeesAndResignations();
    }
    openForm();
  });
  bindOnce(document.getElementById("btnCloseLiquidationForm"), "click", closeForm);
  bindOnce(document.getElementById("btnCancelLiquidationForm"), "click", closeForm);
  bindOnce(document.getElementById("liquidationForm"), "submit", submitLiquidation);
  bindOnce(document.getElementById("btnEditHandoverDoc"), "click", () => openDocumentEditor("handover"));
  bindOnce(document.getElementById("btnEditTerminationDoc"), "click", () => openDocumentEditor("termination"));
  bindOnce(document.getElementById("liqSourceType"), "change", () => {
    syncSourceVisibility();
    syncSourceRequestPrefill();
    restoreDocumentStatus();
  });
  bindOnce(document.getElementById("liqSourceRequest"), "change", syncSourceRequestPrefill);
  bindOnce(document.getElementById("liqEmployeeSearch"), "focus", () => {
    state.employeeActiveIndex = 0;
    renderEmployeeOptions();
  });
  bindOnce(document.getElementById("liqEmployeeSearch"), "input", (event) => {
    state.employeeQuery = event.target.value || "";
    if (state.form) state.form.employee_id = "";
    const hidden = document.getElementById("liqEmployee");
    if (hidden) hidden.value = "";
    renderResignationOptions("");
    const source = document.getElementById("liqSourceRequest");
    if (source) source.value = "";
    restoreDocumentStatus("");
    state.employeeActiveIndex = 0;
    renderEmployeeOptions();
  });
  bindOnce(document.getElementById("liqEmployeeSearch"), "keydown", (event) => {
    const panel = document.getElementById("liqEmployeeOptions");
    const list = filteredEmployees();
    if (event.key === "Escape") {
      closeEmployeeOptions();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const wasHidden = panel?.classList.contains("hidden");
      if (wasHidden) {
        state.employeeActiveIndex = 0;
      } else {
        state.employeeActiveIndex = Math.min(state.employeeActiveIndex + 1, list.length - 1);
      }
      renderEmployeeOptions();
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      state.employeeActiveIndex = Math.max(state.employeeActiveIndex - 1, 0);
      renderEmployeeOptions();
      return;
    }
    if (event.key === "Enter") {
      if (panel && !panel.classList.contains("hidden") && list[state.employeeActiveIndex]) {
        event.preventDefault();
        selectEmployee(list[state.employeeActiveIndex].id);
      }
    }
  });
  bindOnce(document.getElementById("liqEmployeeOptions"), "mousedown", (event) => {
    const option = event.target.closest("[data-employee-option-id]");
    if (!option) return;
    event.preventDefault();
    selectEmployee(option.getAttribute("data-employee-option-id"));
  });
  bindOnce(document.getElementById("liqEmployeeSearch"), "blur", () => {
    window.setTimeout(() => {
      closeEmployeeOptions();
      syncEmployeeSearchInput();
    }, 120);
  });

  bindOnce(document.getElementById("modal-liquidation-form"), "click", (event) => {
    if (event.target === event.currentTarget) closeForm();
  });

  bindOnce(document.getElementById("liqBody"), "click", (event) => {
    const viewButton = event.target.closest("[data-view-liquidation-id]");
    if (!viewButton) return;
    const id = viewButton.getAttribute("data-view-liquidation-id");
    if (id) window.location.hash = `#/chi-tiet-thanh-ly/${id}`;
  });

  bindOnce(document.getElementById("liqResignationList"), "click", (event) => {
    const useBtn = event.target.closest("[data-use-resignation-id]");
    if (useBtn) {
      const id = useBtn.getAttribute("data-use-resignation-id");
      const matched = resignationById(id);
      if (matched) openFormFromResignation(matched);
      return;
    }
    const viewBtn = event.target.closest("[data-view-resignation-id]");
    if (viewBtn) {
      const id = viewBtn.getAttribute("data-view-resignation-id");
      if (id) window.location.hash = `#/don-tu/${id}`;
    }
  });

  bindOnce(document.getElementById("liqSearch"), "input", (event) => {
    state.keyword = event.target.value.trim();
    window.clearTimeout(state.searchTimer);
    state.searchTimer = window.setTimeout(loadRequests, 300);
  });
  bindOnce(document.getElementById("liqStatusFilter"), "change", (event) => {
    state.status = event.target.value || "ALL";
    renderSummary();
    loadRequests();
  });
  bindOnce(document.getElementById("liqSourceFilter"), "change", (event) => {
    state.sourceType = event.target.value || "";
    loadRequests();
  });
  bindOnce(document.getElementById("liqFromDate"), "change", (event) => {
    state.fromDate = event.target.value || "";
    loadRequests();
  });
  bindOnce(document.getElementById("liqToDate"), "change", (event) => {
    state.toDate = event.target.value || "";
    loadRequests();
  });
  bindOnce(document.querySelector("#liquidationRoot"), "click", (event) => {
    const card = event.target.closest("[data-liquidation-status]");
    if (!card) return;
    state.status = card.getAttribute("data-liquidation-status") || "ALL";
    const filter = document.getElementById("liqStatusFilter");
    if (filter) filter.value = state.status;
    renderSummary();
    loadRequests();
  });
};

export const initLiquidation = async (user = getCurrentUser()) => {
  if (!user) {
    logout();
    return;
  }

  state.user = user;
  state.status = "ALL";
  state.keyword = "";
  state.sourceType = "";
  state.fromDate = "";
  state.toDate = "";
  state.form = emptyForm();

  ensureViewMounted();
  if (!window.__HRM_SPA__) setupShell(user);

  const search = document.getElementById("liqSearch");
  if (search) search.value = "";
  const statusFilter = document.getElementById("liqStatusFilter");
  if (statusFilter) statusFilter.value = "ALL";
  const sourceFilter = document.getElementById("liqSourceFilter");
  if (sourceFilter) sourceFilter.value = "";

  const canCreate = CREATOR_ROLES.includes(user.role_id);
  document
    .getElementById("btnCreateLiquidation")
    ?.classList.toggle("hidden", !canCreate);
  document
    .getElementById("liqResignationBanner")
    ?.classList.toggle("hidden", !canCreate);

  bindEvents();
  renderSummary();
  await loadEmployeesAndResignations();
  await loadRequests();

  const queryMatch = window.location.hash.match(/[?&]from_request=(\d+)/);
  if (canCreate && queryMatch) {
    const reqId = Number(queryMatch[1]);
    const matched = resignationById(reqId);
    if (matched) openFormFromResignation(matched);
  }

  removeKeys(FORM_DRAFT_KEY, HANDOVER_DRAFT_KEY, TERMINATION_DRAFT_KEY);
  try {
    if (sessionStorage.getItem(REOPEN_KEY) === "1") {
      sessionStorage.removeItem(REOPEN_KEY);
      const draft = readJson(formDraftKey()) || emptyForm();
      openForm(draft);
    }
  } catch (error) {
    showNotice("Không thể khôi phục form đề xuất thanh lý.", true);
  }
};
