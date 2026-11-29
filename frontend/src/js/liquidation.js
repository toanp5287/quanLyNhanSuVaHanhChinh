import liquidationHtml from "../pages/liquidation.html?raw";
import api from "../services/api.js";
import { getCurrentUser, logout } from "../services/auth.service.js";
import { setupShell } from "./home.js";

const FORM_DRAFT_KEY = "hrm.liquidation.formDraft";
const HANDOVER_DRAFT_KEY = "hrm.liquidation.handoverDraft";
const TERMINATION_DRAFT_KEY = "hrm.liquidation.terminationDraft";
const REOPEN_KEY = "hrm.liquidation.reopenForm";
const EDITOR_CONTEXT_KEY = "hrm.documentEditor.requestContext";
const HR_ROLES = ["HR_ADMIN", "SUPER_ADMIN"];

const STATUS_META = {
  PENDING_HR: { label: "Chờ HR xác minh", badge: "bg-blue-100 text-blue-700" },
  PENDING_DIRECTOR: { label: "Chờ Giám đốc ký", badge: "bg-amber-100 text-amber-700" },
  COMPLETED: { label: "Hoàn tất", badge: "bg-emerald-100 text-emerald-700" },
  REJECTED: { label: "Từ chối", badge: "bg-red-100 text-red-600" },
};

const SOURCE_LABELS = {
  RESIGNATION: "Đơn nghỉ việc",
  VIOLATION: "Vi phạm / kỷ luật",
  OTHER: "Khác",
};

const STAGE_LABELS = {
  PENDING_HR: "HR xác minh",
  PENDING_DIRECTOR: "Giám đốc ký duyệt",
  SUBMIT: "Lập đề xuất",
  VERIFY: "HR xác minh",
  COMPLETE: "Giám đốc ký",
  REJECT: "Từ chối",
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
  rejectId: null,
  detail: null,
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

const sanitizeHtml = (value) =>
  String(value ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");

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
  keys.forEach((key) => sessionStorage.removeItem(key));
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
  document.getElementById("modal-liquidation-detail")?.remove();
  document.getElementById("modal-liquidation-reject")?.remove();
  main.appendChild(document.importNode(view, true));
  ["modal-liquidation-form", "modal-liquidation-detail", "modal-liquidation-reject"].forEach((id) => {
    const modal = doc.getElementById(id);
    if (modal) document.body.appendChild(document.importNode(modal, true));
  });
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

const renderEmployeeOptions = () => {
  const select = document.getElementById("liqEmployee");
  if (!select) return;
  select.innerHTML = [
    '<option value="">Chọn nhân viên...</option>',
    ...state.employees.map(
      (employee) =>
        `<option value="${escapeHtml(employee.id)}">${escapeHtml(employee.employee_code)} — ${escapeHtml(employee.full_name)}${employee.department_name ? ` — ${escapeHtml(employee.department_name)}` : ""}</option>`,
    ),
  ].join("");
};

const renderResignationOptions = (employeeId = "") => {
  const select = document.getElementById("liqSourceRequest");
  if (!select) return;
  const list = state.resignations.filter(
    (item) => !employeeId || String(item.employee_id) === String(employeeId),
  );
  select.innerHTML = [
    '<option value="">Chọn đơn nghỉ việc đã duyệt...</option>',
    ...list.map(
      (item) =>
        `<option value="${escapeHtml(item.id)}">#${escapeHtml(item.id)} — ${escapeHtml(item.full_name || "Nhân viên")} — ${formatDate(item.last_working_date)}</option>`,
    ),
  ].join("");
};

const renderResignationHint = () => {
  const detail = document.getElementById("liqResignationDetail");
  if (!detail) return;
  if (!state.resignations.length) {
    detail.textContent = "Không có đơn nghỉ việc đã duyệt chờ lập hồ sơ thanh lý.";
    return;
  }
  const first = state.resignations[0];
  detail.textContent = `${state.resignations.length} đơn — gần nhất: #${first.id} ${first.full_name || ""} (${formatDate(first.last_working_date)})`;
};

const loadEmployeesAndResignations = async () => {
  try {
    const [employeeResponse, requestResponse] = await Promise.all([
      api.get("/employees"),
      api.get("/employee-requests", {
        params: { request_type: "RESIGNATION", status: "APPROVED" },
      }),
    ]);
    state.employees = Array.isArray(employeeResponse?.data?.employees)
      ? employeeResponse.data.employees
      : [];
    state.resignations = Array.isArray(requestResponse?.data?.data?.requests)
      ? requestResponse.data.data.requests
      : [];
  } catch (error) {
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
          <td class="px-3 py-3 text-center text-on-surface-variant">${Number(row.has_director_signature) ? "Đã ký" : "Chưa ký"}</td>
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
  const employeeSelect = document.getElementById("liqEmployee");
  if (employeeSelect) employeeSelect.value = String(request.employee_id);
  const dateInput = document.getElementById("liqEffectiveDate");
  if (dateInput && request.last_working_date) {
    dateInput.value = String(request.last_working_date).slice(0, 10);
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
  const set = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.value = value ?? "";
  };
  set("liqEmployee", state.form.employee_id);
  set("liqSourceType", state.form.source_type || "VIOLATION");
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
};

const openForm = (prefill = null) => {
  fillForm(prefill || emptyForm());
  openModal("modal-liquidation-form");
};

const closeForm = () => {
  closeModal("modal-liquidation-form");
};

const removeLiquidationModals = () => {
  [
    "modal-liquidation-form",
    "modal-liquidation-detail",
    "modal-liquidation-reject",
  ].forEach((id) => document.getElementById(id)?.remove());
};

const saveFormDraft = () => {
  const form = collectForm();
  state.form = form;
  writeJson(FORM_DRAFT_KEY, form);
  return form;
};

const restoreDocumentStatus = () => {
  const handover = readJson(HANDOVER_DRAFT_KEY);
  const termination = readJson(TERMINATION_DRAFT_KEY);
  setText(
    "#liqHandoverDocStatus",
    handover?.html
      ? `Biên bản bàn giao: đã soạn lúc ${formatDateTime(handover.saved_at)}`
      : "Biên bản bàn giao: chưa soạn",
  );
  setText(
    "#liqTerminationDocStatus",
    termination?.html
      ? `Biên bản thanh lý: đã soạn lúc ${formatDateTime(termination.saved_at)}`
      : "Biên bản thanh lý: chưa soạn",
  );
};

const openDocumentEditor = (kind) => {
  hideFormError();
  const form = saveFormDraft();
  const isHandover = kind === "handover";
  const context = {
    type: isHandover ? "LIQUIDATION_HANDOVER" : "LIQUIDATION_TERMINATION",
    template_id: isHandover ? "handover" : "termination-minutes",
    return_hash: "#/thanh-ly-hop-dong",
    return_key: REOPEN_KEY,
    draft_key: isHandover ? HANDOVER_DRAFT_KEY : TERMINATION_DRAFT_KEY,
    form_draft_key: FORM_DRAFT_KEY,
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
  const handover = readJson(HANDOVER_DRAFT_KEY);
  const termination = readJson(TERMINATION_DRAFT_KEY);
  if (!handover?.html || !termination?.html) {
    showFormError("Vui lòng soạn cả biên bản bàn giao và biên bản thanh lý trước khi gửi.");
    return;
  }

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
      handover_document_json: handover.content || null,
      handover_document_html: handover.html,
      termination_document_json: termination.content || null,
      termination_document_html: termination.html,
    });
    closeForm();
    removeKeys(FORM_DRAFT_KEY, HANDOVER_DRAFT_KEY, TERMINATION_DRAFT_KEY);
    showNotice("Đã gửi đề xuất thanh lý.");
    await loadRequests();
  } catch (error) {
    showFormError(
      error?.response?.data?.message || "Không thể gửi đề xuất thanh lý.",
    );
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = original;
    }
  }
};

const renderDocumentPreview = (title, html) => `
  <div class="rounded-lg border border-surface-variant overflow-hidden">
    <div class="px-space-md py-space-sm bg-surface-container-low font-label-md text-label-md font-semibold text-on-surface">${escapeHtml(title)}</div>
    <div class="p-space-md bg-white text-slate-800 text-[13px] leading-relaxed" style="max-height:360px;overflow:auto">
      ${html ? sanitizeHtml(html) : '<p class="text-on-surface-variant">Chưa có nội dung.</p>'}
    </div>
  </div>
`;

const renderHistory = (history = []) => {
  if (!history.length) return '<p class="text-on-surface-variant">Chưa có lịch sử xử lý.</p>';
  return `<div class="space-y-2">${history
    .map(
      (item) => `
        <div class="flex items-start gap-space-sm rounded border border-surface-variant px-space-sm py-2">
          <span class="material-symbols-outlined text-primary text-[18px]">check_circle</span>
          <div>
            <p class="font-label-md text-label-md font-semibold text-on-surface">${escapeHtml(STAGE_LABELS[item.action] || item.action)} — ${escapeHtml(item.actor_name || "Hệ thống")}</p>
            <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(item.from_status || "—")} → ${escapeHtml(item.to_status || "—")} · ${formatDateTime(item.created_at)}</p>
            ${item.comment ? `<p class="font-body-sm text-body-sm text-on-surface mt-1">${escapeHtml(item.comment)}</p>` : ""}
          </div>
        </div>
      `,
    )
    .join("")}</div>`;
};

const renderSignatureList = (signatures = []) => {
  if (!signatures.length) return '<p class="text-on-surface-variant">Chưa có chữ ký.</p>';
  return `<div class="grid grid-cols-1 md:grid-cols-2 gap-space-sm">${signatures
    .map((signature) => {
      const source = String(signature.signature_data || "");
      const validSource = /^data:image\/(png|jpeg|webp);base64,/.test(source);
      return `
        <div class="rounded border border-surface-variant p-space-sm">
          <p class="font-label-md text-label-md font-semibold text-on-surface">${escapeHtml(STAGE_LABELS[signature.stage] || signature.role_id)}</p>
          <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(signature.signer_name)} · ${formatDateTime(signature.signed_at)}</p>
          ${
            validSource
              ? `<img src="${source}" alt="Chữ ký ${escapeHtml(signature.signer_name)}" class="mt-2 max-h-[60px] max-w-full object-contain" />`
              : '<p class="font-body-sm text-body-sm text-on-surface-variant mt-2">Chưa có chữ ký hình ảnh</p>'
          }
        </div>
      `;
    })
    .join("")}</div>`;
};

const renderDetail = () => {
  if (!state.detail) return;
  const { request, history, signatures } = state.detail;
  const status = STATUS_META[request.status] || {
    label: request.status,
    badge: "bg-surface-container-high text-on-surface-variant",
  };
  const content = document.getElementById("liqDetailContent");
  if (content) {
    content.innerHTML = `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-space-md">
        <div class="rounded-lg bg-surface-container-low p-space-md">
          <p class="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">Mã đề xuất</p>
          <p class="font-headline-sm text-headline-sm font-bold text-on-surface">${escapeHtml(request.code || `#${request.id}`)}</p>
          <p class="font-body-sm text-body-sm text-on-surface-variant mt-2">Trạng thái: <span class="rounded-full px-2 py-0.5 ${status.badge}">${escapeHtml(status.label)}</span></p>
          ${request.reject_reason ? `<p class="font-body-sm text-body-sm text-error mt-2">Lý do từ chối: ${escapeHtml(request.reject_reason)}</p>` : ""}
        </div>
        <div class="rounded-lg bg-surface-container-low p-space-md">
          <p class="font-label-md text-label-md font-semibold text-on-surface">${escapeHtml(request.full_name || "—")}</p>
          <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(request.employee_code || "")} · ${escapeHtml(request.department_name || "")} · ${escapeHtml(request.position_name || "")}</p>
          <p class="font-body-sm text-body-sm text-on-surface-variant mt-1">Nguồn: ${escapeHtml(SOURCE_LABELS[request.source_type] || request.source_type)}</p>
          ${request.source_request_id ? `<p class="font-body-sm text-body-sm text-on-surface-variant">Đơn gốc: #${escapeHtml(request.source_request_id)}</p>` : ""}
          <p class="font-body-sm text-body-sm text-on-surface-variant">Ngày chấm dứt: ${formatDate(request.effective_date)}</p>
          <p class="font-body-sm text-body-sm text-on-surface-variant">Người đề xuất: ${escapeHtml(request.proposed_by_name || "—")} (${escapeHtml(request.proposed_by_role || "")})</p>
        </div>
      </div>
      <div class="rounded-lg border border-surface-variant p-space-md">
        <p class="font-label-md text-label-md font-semibold text-on-surface mb-1">Lý do thanh lý</p>
        <p class="font-body-md text-body-md text-on-surface whitespace-pre-wrap">${escapeHtml(request.reason)}</p>
        ${request.violation_reference ? `<p class="font-body-sm text-body-sm text-on-surface-variant mt-2">Căn cứ: ${escapeHtml(request.violation_reference)}</p>` : ""}
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-space-md">
        ${renderDocumentPreview("Biên bản bàn giao công việc và tài sản", request.handover_document_html)}
        ${renderDocumentPreview("Biên bản thanh lý hợp đồng", request.termination_document_html)}
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-space-md">
        <div><p class="font-label-md text-label-md font-semibold text-on-surface mb-2">Lịch sử xử lý</p>${renderHistory(history)}</div>
        <div><p class="font-label-md text-label-md font-semibold text-on-surface mb-2">Chữ ký</p>${renderSignatureList(signatures)}</div>
      </div>
    `;
  }

  const actions = document.getElementById("liqDetailActions");
  if (!actions) return;
  const buttons = [];
  if (request.status === "PENDING_HR" && HR_ROLES.includes(state.user?.role_id)) {
    buttons.push(`<button class="h-9 px-space-md rounded bg-primary text-white font-label-sm text-label-sm" data-liq-action="VERIFY" data-liq-id="${escapeHtml(request.id)}" type="button">Xác minh & trình Giám đốc</button>`);
    buttons.push(`<button class="h-9 px-space-md rounded border border-error text-error font-label-sm text-label-sm" data-liq-action="REJECT" data-liq-id="${escapeHtml(request.id)}" type="button">Từ chối</button>`);
  }
  if (request.status === "PENDING_DIRECTOR" && state.user?.role_id === "DIRECTOR") {
    buttons.push(`<button class="h-9 px-space-md rounded bg-primary text-white font-label-sm text-label-sm" data-liq-action="COMPLETE" data-liq-id="${escapeHtml(request.id)}" type="button">Ký và hoàn tất</button>`);
    buttons.push(`<button class="h-9 px-space-md rounded border border-error text-error font-label-sm text-label-sm" data-liq-action="REJECT" data-liq-id="${escapeHtml(request.id)}" type="button">Từ chối ký</button>`);
  }
  actions.innerHTML = buttons.join("") || '<span class="font-body-sm text-body-sm text-on-surface-variant">Không có thao tác nào cho đề xuất này.</span>';
};

const openDetail = async (id) => {
  hideNotice();
  try {
    const response = await api.get(`/liquidation-requests/${id}`);
    state.detail = response?.data?.data || null;
    renderDetail();
    openModal("modal-liquidation-detail");
  } catch (error) {
    showNotice(
      error?.response?.data?.message || "Không thể tải chi tiết đề xuất.",
      true,
    );
  }
};

const processRequest = async (id, action, rejectReason = "") => {
  try {
    await api.post(`/liquidation-requests/${id}/process`, {
      action,
      reject_reason: rejectReason || undefined,
    });
    closeModal("modal-liquidation-reject");
    closeModal("modal-liquidation-detail");
    showNotice("Đã xử lý đề xuất thanh lý.");
    await loadRequests();
  } catch (error) {
    showNotice(
      error?.response?.data?.message || "Không thể xử lý đề xuất.",
      true,
    );
  }
};

const bindEvents = () => {
  bindOnce(document.getElementById("btnRefreshLiquidations"), "click", loadRequests);
  bindOnce(document.getElementById("btnCreateLiquidation"), "click", () => openForm());
  bindOnce(document.getElementById("btnCloseLiquidationForm"), "click", closeForm);
  bindOnce(document.getElementById("btnCancelLiquidationForm"), "click", closeForm);
  bindOnce(document.getElementById("liquidationForm"), "submit", submitLiquidation);
  bindOnce(document.getElementById("btnEditHandoverDoc"), "click", () => openDocumentEditor("handover"));
  bindOnce(document.getElementById("btnEditTerminationDoc"), "click", () => openDocumentEditor("termination"));
  bindOnce(document.getElementById("liqSourceType"), "change", () => {
    syncSourceVisibility();
    syncSourceRequestPrefill();
  });
  bindOnce(document.getElementById("liqSourceRequest"), "change", syncSourceRequestPrefill);
  bindOnce(document.getElementById("liqEmployee"), "change", () => {
    renderResignationOptions(document.getElementById("liqEmployee")?.value);
    document.getElementById("liqSourceRequest").value = "";
  });

  bindOnce(document.getElementById("modal-liquidation-form"), "click", (event) => {
    if (event.target === event.currentTarget) closeForm();
  });

  bindOnce(document.getElementById("btnCloseLiquidationDetail"), "click", () => closeModal("modal-liquidation-detail"));
  bindOnce(document.getElementById("modal-liquidation-detail"), "click", (event) => {
    if (event.target === event.currentTarget) closeModal("modal-liquidation-detail");
  });

  bindOnce(document.getElementById("liqBody"), "click", (event) => {
    const viewButton = event.target.closest("[data-view-liquidation-id]");
    if (viewButton) {
      openDetail(viewButton.getAttribute("data-view-liquidation-id"));
    }
  });

  bindOnce(document.getElementById("liqDetailActions"), "click", (event) => {
    const button = event.target.closest("[data-liq-action]");
    if (!button) return;
    const id = button.getAttribute("data-liq-id");
    const action = button.getAttribute("data-liq-action");
    if (action === "REJECT") {
      state.rejectId = id;
      document.getElementById("liqRejectReason").value = "";
      openModal("modal-liquidation-reject");
      return;
    }
    processRequest(id, action);
  });

  bindOnce(document.getElementById("btnCancelLiquidationReject"), "click", () => closeModal("modal-liquidation-reject"));
  bindOnce(document.getElementById("btnConfirmLiquidationReject"), "click", () => {
    const reason = document.getElementById("liqRejectReason")?.value || "";
    if (!reason.trim()) {
      showNotice("Vui lòng nhập lý do từ chối.", true);
      return;
    }
    processRequest(state.rejectId, "REJECT", reason);
  });

  bindOnce(document.getElementById("btnUseResignation"), "click", () => {
    const first = state.resignations[0];
    if (!first) {
      showNotice("Không có đơn nghỉ việc đã duyệt để lập thanh lý.", true);
      return;
    }
    openForm({
      employee_id: first.employee_id,
      source_type: "RESIGNATION",
      source_request_id: first.id,
      effective_date: first.last_working_date,
      reason: first.reason || "",
      violation_reference: `Đơn nghỉ việc #${first.id}`,
    });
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

  bindEvents();
  renderSummary();
  await loadEmployeesAndResignations();
  await loadRequests();

  try {
    if (sessionStorage.getItem(REOPEN_KEY) === "1") {
      sessionStorage.removeItem(REOPEN_KEY);
      const draft = readJson(FORM_DRAFT_KEY) || emptyForm();
      openForm(draft);
    }
  } catch (error) {
    showNotice("Không thể khôi phục form đề xuất thanh lý.", true);
  }
};
