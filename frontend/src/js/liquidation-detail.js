import liquidationDetailHtml from "../pages/liquidation-detail.html?raw";
import api from "../services/api.js";
import { getCurrentUser, logout } from "../services/auth.service.js";
import { setupShell } from "./home.js";

const DETAIL_DOCUMENT_CONTEXT_KEY = "hrm.documentEditor.requestContext";
const HANDOVER_DETAIL_DRAFT_KEY = "hrm.liquidation.handoverDetailDraft";
const TERMINATION_DETAIL_DRAFT_KEY = "hrm.liquidation.terminationDetailDraft";
const HR_ROLES = ["HR_ADMIN", "SUPER_ADMIN"];
const EDITOR_HASH = "#/soan-van-ban/don-tu";
const LIST_HASH = "#/thanh-ly-hop-dong";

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

const ACTION_LABELS = {
  SUBMIT: "Lập đề xuất",
  VERIFY: "HR xác minh",
  COMPLETE: "Giám đốc ký",
  REJECT: "Từ chối",
};

const state = {
  request: null,
  history: [],
  signatures: [],
  currentUser: null,
  requestSeq: 0,
  rejectAction: null,
};

export const getLiquidationDetailIdFromHash = (
  hash = window.location.hash,
) => {
  const match = hash.match(/^#\/chi-tiet-thanh-ly\/(\d+)$/);
  return match ? Number(match[1]) : null;
};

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

const setText = (selector, value = "—") => {
  const element = document.querySelector(selector);
  if (element) element.textContent = String(value ?? "—");
};

const showNotice = (message, isError = false) => {
  const notice = document.getElementById("liquidationDetailNotice");
  if (!notice) return;
  notice.textContent = message;
  notice.className = isError
    ? "flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm border-error/30 bg-error-container text-on-error-container"
    : "flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm border-primary/30 bg-primary-fixed text-on-primary-fixed";
};

const hideNotice = () => {
  const notice = document.getElementById("liquidationDetailNotice");
  if (!notice) return;
  notice.textContent = "";
  notice.className = "hidden";
};

const bindOnce = (element, event, handler) => {
  if (!element || element.dataset.bound === "1") return;
  element.dataset.bound = "1";
  element.addEventListener(event, handler);
};

const ensureViewMounted = () => {
  if (!window.__HRM_SPA__) return;

  const main = document.querySelector("main");
  if (!main) return;

  const doc = new DOMParser().parseFromString(
    liquidationDetailHtml,
    "text/html",
  );
  const view = doc.querySelector("main > div");
  if (!view) return;

  main.innerHTML = "";
  main.appendChild(document.importNode(view, true));
  document.getElementById("modal-liquidation-detail-reject")?.remove();
  const modal = doc.getElementById("modal-liquidation-detail-reject");
  if (modal) document.body.appendChild(document.importNode(modal, true));
};

const statusBadge = (status) => {
  const meta = STATUS_META[status] || {
    label: status || "—",
    badge: "bg-surface-container-high text-on-surface-variant",
  };
  return `<span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${meta.badge}">
    <span class="w-1.5 h-1.5 rounded-full bg-current opacity-70"></span>${escapeHtml(meta.label)}
  </span>`;
};

const statusLabel = (status) => STATUS_META[status]?.label || status || "—";

const renderHistory = (history = []) => {
  const container = document.getElementById("liqDetailHistory");
  const section = document.getElementById("liqDetailHistorySection");
  if (!container || !section) return;
  section.classList.toggle("hidden", !history.length);
  if (!history.length) return;
  container.innerHTML = `<div class="space-y-2">${history
    .map((item) => {
      const comment = item.comment
        ? `<p class="font-body-sm text-body-sm text-on-surface mt-1">${escapeHtml(item.comment)}</p>`
        : "";
      return `
        <div class="flex items-start gap-space-sm rounded border border-surface-variant px-space-sm py-2">
          <span class="material-symbols-outlined text-primary text-[18px]">check_circle</span>
          <div>
            <p class="font-label-md text-label-md font-semibold text-on-surface">${escapeHtml(ACTION_LABELS[item.action] || item.action || "—")} — ${escapeHtml(item.actor_name || "Hệ thống")}</p>
            <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(statusLabel(item.from_status))} → ${escapeHtml(statusLabel(item.to_status))} · ${formatDateTime(item.created_at)}</p>
            ${comment}
          </div>
        </div>
      `;
    })
    .join("")}</div>`;
};

const renderSignatures = (signatures = []) => {
  const container = document.getElementById("liqDetailSignatures");
  const section = document.getElementById("liqDetailSignaturesSection");
  if (!container || !section) return;
  section.classList.toggle("hidden", !signatures.length);
  if (!signatures.length) return;
  container.innerHTML = `<div class="grid grid-cols-1 md:grid-cols-2 gap-space-sm">${signatures
    .map((signature) => {
      const source = String(signature.signature_data || "");
      const validSource = /^data:image\/(png|jpeg|webp);base64,/.test(source);
      const image = validSource
        ? `<img src="${source}" alt="Chữ ký ${escapeHtml(signature.signer_name)}" class="mt-2 max-h-[60px] max-w-full object-contain" />`
        : '<p class="font-body-sm text-body-sm text-on-surface-variant mt-2">Chưa có chữ ký hình ảnh</p>';
      const STAGE_LABELS = {
        PENDING_HR: "HR xác minh",
        PENDING_DIRECTOR: "Giám đốc ký duyệt",
        DIRECTOR_SIGN: "Giám đốc ký duyệt",
      };
      return `
        <div class="rounded border border-surface-variant p-space-sm">
          <p class="font-label-md text-label-md font-semibold text-on-surface">${escapeHtml(STAGE_LABELS[signature.stage] || ACTION_LABELS[signature.stage] || signature.role_id || "—")}</p>
          <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(signature.signer_name)} · ${formatDateTime(signature.signed_at)}</p>
          ${image}
        </div>
      `;
    })
    .join("")}</div>`;
};

const renderDocumentStatus = (statusSelector, buttonSelector, html) => {
  setText(statusSelector, html ? "Đã soạn" : "Chưa có nội dung");
  const button = document.querySelector(buttonSelector);
  if (!button) return;
  button.disabled = !html;
  button.classList.toggle("opacity-50", !html);
  button.classList.toggle("cursor-not-allowed", !html);
};

const renderActions = (request) => {
  const section = document.getElementById("liqDetailActionsSection");
  const container = document.getElementById("liqDetailActions");
  if (!section || !container) return;

  const buttons = [];
  const role = state.currentUser?.role_id;
  if (request.status === "PENDING_HR" && HR_ROLES.includes(role)) {
    buttons.push(`<button class="h-9 px-space-md rounded bg-primary text-white font-label-sm text-label-sm" data-liq-action="VERIFY" type="button">Xác minh & trình Giám đốc</button>`);
    buttons.push(`<button class="h-9 px-space-md rounded border border-error text-error font-label-sm text-label-sm" data-liq-action="REJECT" type="button">Từ chối</button>`);
  }
  if (request.status === "PENDING_DIRECTOR" && role === "DIRECTOR") {
    buttons.push(`<button class="h-9 px-space-md rounded bg-primary text-white font-label-sm text-label-sm" data-liq-action="COMPLETE" type="button">Ký và hoàn tất</button>`);
    buttons.push(`<button class="h-9 px-space-md rounded border border-error text-error font-label-sm text-label-sm" data-liq-action="REJECT" type="button">Từ chối ký</button>`);
  }

  section.classList.toggle("hidden", !buttons.length);
  container.innerHTML =
    buttons.join("") ||
    '<span class="font-body-sm text-body-sm text-on-surface-variant">Không có thao tác nào cho đề xuất này.</span>';
};

const renderDetail = () => {
  const request = state.request;
  if (!request) return;

  const code = request.code || `#${request.id}`;
  document.getElementById("liqDetailCode").textContent = code;
  const statusElement = document.getElementById("liqDetailStatus");
  if (statusElement) statusElement.innerHTML = statusBadge(request.status);
  setText("#liqDetailUpdatedAt", `Cập nhật lúc ${formatDateTime(request.updated_at)}`);
  setText("#liqDetailSource", SOURCE_LABELS[request.source_type] || request.source_type);
  setText(
    "#liqDetailEmployee",
    [request.full_name, request.employee_code].filter(Boolean).join(" · ") || "—",
  );
  setText("#liqDetailDepartment", request.department_name);
  setText("#liqDetailPosition", request.position_name);
  setText("#liqDetailEffectiveDate", formatDate(request.effective_date));
  setText(
    "#liqDetailProposedBy",
    [request.proposed_by_name, request.proposed_by_role].filter(Boolean).join(" · ") || "—",
  );
  setText(
    "#liqDetailSourceRequest",
    request.source_request_id ? `#${request.source_request_id}` : "—",
  );
  setText("#liqDetailSubmittedAt", formatDateTime(request.submitted_at));
  setText("#liqDetailCompletedAt", formatDateTime(request.completed_at));
  setText(
    "#liqDetailSignatureStatus",
    Number(request.has_director_signature) ? "Đã ký" : "Chưa ký",
  );
  setText("#liqDetailReason", request.reason);
  setText("#liqDetailViolationReference", request.violation_reference);
  setText("#liqDetailHandoverNote", request.handover_note);
  setText("#liqDetailSettlementNote", request.settlement_note);

  document.getElementById("liqDetailRejectBlock")?.classList.toggle(
    "hidden",
    !request.reject_reason,
  );
  setText("#liqDetailRejectReason", request.reject_reason);

  renderDocumentStatus(
    "#liqDetailHandoverDocStatus",
    "#btnViewHandoverDocument",
    request.handover_document_html,
  );
  renderDocumentStatus(
    "#liqDetailTerminationDocStatus",
    "#btnViewTerminationDocument",
    request.termination_document_html,
  );
  renderActions(request);
  renderHistory(state.history);
  renderSignatures(state.signatures);
};

const loadDetail = async (id) => {
  const sequence = ++state.requestSeq;
  hideNotice();
  document.getElementById("liquidationDetailLoading")?.classList.remove("hidden");
  document.getElementById("liquidationDetailContent")?.classList.add("hidden");
  try {
    const response = await api.get(`/liquidation-requests/${id}`);
    if (sequence !== state.requestSeq) return;
    const data = response?.data?.data || {};
    state.request = data.request || null;
    state.history = Array.isArray(data.history) ? data.history : [];
    state.signatures = Array.isArray(data.signatures) ? data.signatures : [];
    if (!state.request) throw new Error("Không tìm thấy đề xuất thanh lý");
    renderDetail();
    document.getElementById("liquidationDetailContent")?.classList.remove("hidden");
  } catch (error) {
    if (sequence !== state.requestSeq) return;
    showNotice(
      error?.response?.data?.message || "Không thể tải chi tiết đề xuất thanh lý.",
      true,
    );
  } finally {
    if (sequence === state.requestSeq) {
      document.getElementById("liquidationDetailLoading")?.classList.add("hidden");
    }
  }
};

const parseDocumentContent = (value) => {
  if (!value) return null;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    return null;
  }
};

const openDocument = (kind) => {
  const request = state.request;
  if (!request) return;

  const isHandover = kind === "handover";
  const title = isHandover
    ? "Biên bản bàn giao công việc và tài sản"
    : "Biên bản thanh lý hợp đồng";
  const type = isHandover ? "LIQUIDATION_HANDOVER" : "LIQUIDATION_TERMINATION";
  const templateId = isHandover ? "handover" : "termination-minutes";
  const draftKey = isHandover
    ? HANDOVER_DETAIL_DRAFT_KEY
    : TERMINATION_DETAIL_DRAFT_KEY;
  const html = isHandover
    ? request.handover_document_html
    : request.termination_document_html;
  const content = parseDocumentContent(
    isHandover
      ? request.handover_document_json
      : request.termination_document_json,
  );

  if (!html) {
    showNotice("Biên bản này chưa có nội dung để xem.", true);
    return;
  }

  const draft = {
    type,
    template_id: templateId,
    title,
    number: "",
    meta: { title, number: "" },
    content,
    html,
    saved_at: request.updated_at || new Date().toISOString(),
  };
  const context = {
    type,
    template_id: templateId,
    draft_key: draftKey,
    return_hash: window.location.hash || LIST_HASH,
    return_key: "hrm.liquidation.reopenDetail",
    read_only: true,
  };

  try {
    sessionStorage.setItem(draftKey, JSON.stringify(draft));
    sessionStorage.setItem(
      DETAIL_DOCUMENT_CONTEXT_KEY,
      JSON.stringify(context),
    );
  } catch (error) {
    showNotice("Không thể mở văn bản. Vui lòng thử lại.", true);
    return;
  }

  window.location.hash = EDITOR_HASH;
};

const openRejectModal = (action) => {
  state.rejectAction = action;
  const input = document.getElementById("liqDetailRejectInput");
  if (input) input.value = "";
  const modal = document.getElementById("modal-liquidation-detail-reject");
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

const closeRejectModal = () => {
  state.rejectAction = null;
  const modal = document.getElementById("modal-liquidation-detail-reject");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const processRequest = async (action, rejectReason = "") => {
  const request = state.request;
  if (!request) return;
  hideNotice();
  try {
    await api.post(`/liquidation-requests/${request.id}/process`, {
      action,
      reject_reason: rejectReason || undefined,
    });
    closeRejectModal();
    showNotice("Đã xử lý đề xuất thanh lý.");
    await loadDetail(request.id);
  } catch (error) {
    showNotice(
      error?.response?.data?.message || "Không thể xử lý đề xuất thanh lý.",
      true,
    );
  }
};

const bindEvents = () => {
  bindOnce(document.getElementById("btnBackLiquidationList"), "click", () => {
    window.location.hash = LIST_HASH;
  });
  bindOnce(document.getElementById("btnViewHandoverDocument"), "click", () => {
    openDocument("handover");
  });
  bindOnce(document.getElementById("btnViewTerminationDocument"), "click", () => {
    openDocument("termination");
  });
  bindOnce(document.getElementById("liqDetailActions"), "click", (event) => {
    const button = event.target.closest("[data-liq-action]");
    if (!button) return;
    const action = button.getAttribute("data-liq-action");
    if (action === "REJECT") {
      openRejectModal(action);
      return;
    }
    processRequest(action);
  });
  bindOnce(document.getElementById("btnCancelLiquidationDetailReject"), "click", closeRejectModal);
  bindOnce(document.getElementById("modal-liquidation-detail-reject"), "click", (event) => {
    if (event.target === event.currentTarget) closeRejectModal();
  });
  bindOnce(document.getElementById("btnConfirmLiquidationDetailReject"), "click", () => {
    const reason = document.getElementById("liqDetailRejectInput")?.value || "";
    if (!reason.trim()) {
      showNotice("Vui lòng nhập lý do từ chối.", true);
      return;
    }
    processRequest(state.rejectAction || "REJECT", reason);
  });
};

export const initLiquidationDetail = (
  user = getCurrentUser(),
  id,
) => {
  if (!user) {
    logout();
    return;
  }
  if (!id) {
    window.location.hash = LIST_HASH;
    return;
  }

  ensureViewMounted();
  if (!window.__HRM_SPA__) setupShell(user);

  state.currentUser = user;
  bindEvents();
  loadDetail(id);
};
