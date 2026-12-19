import api from "../services/api.js";
import { getToastContainer } from "../shared/toast.js";
import {
  clearSession,
  getCurrentUser,
  getMe,
  getToken,
} from "../services/auth.service.js";
import { getUiAccess } from "../utils/uiAccess.js";
import { bindFaceEnrollModal, openFaceEnrollModal } from "./home.js";
import { RENEWAL_INTENT_NOTIFICATION_TYPE, openRenewalIntentRequest } from "./contract-renewal-employee-notification.js";
import { EVALUATION_REQUEST_NOTIFICATION_TYPE } from "./contract-renewals/evaluation-request.js";
import { openManagerEvaluationModal } from "./contract-renewal-manager-evaluation-modal.js";
import {
  APPROVAL_REQUEST_NOTIFICATION_TYPE,
  openManagerApprovalModal,
} from "./contract-renewal-manager-approval-modal.js";
import {
  EMPLOYEE_DRAFT_REVIEW_NOTIFICATION_TYPE,
  openEmployeeDraftReviewModal,
} from "./contract-renewal-draft-review-modal.js";
import {
  openMySalaryDetailDrawer,
  openSalaryDetailDrawer,
} from "./salary-detail-drawer.js";

const STREAM_EVENT_TYPES = [
  "notification:new",
  "notification:resolved",
  "attendance:updated",
  "RBAC_UPDATED",
];
const subscribers = new Set();

const state = {
  active: false,
  userKey: null,
  source: null,
  reconnectTimer: null,
  notifications: [],
  unread: 0,
};

const computeUnreadCount = () =>
  state.notifications.reduce((sum, item) => sum + (item?.is_read ? 0 : 1), 0);

const escapeHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const parsePayload = (value) => {
  if (typeof value !== "string") return value || {};
  try {
    return JSON.parse(value || "{}");
  } catch {
    return {};
  }
};

const priorityLabel = {
  CRITICAL: "Khẩn cấp",
  HIGH: "Cao",
  MEDIUM: "Trung bình",
  LOW: "Thấp",
};
const scopeLabel = {
  COMPANY: "Toàn công ty",
  DEPARTMENT: "Phòng ban",
  INDIVIDUAL: "Cá nhân",
  ROLE: "Theo vai trò",
};
const scopeOf = (item) => {
  const raw = String(
    item.audience_scope || item.payload?.scope || "",
  ).toUpperCase();
  if (scopeLabel[raw]) return raw;
  const legacy = String(item.payload?.target_type || "").toUpperCase();
  return legacy === "COMPANY" || legacy === "DEPARTMENT"
    ? legacy
    : "INDIVIDUAL";
};
const priorityColor = {
  CRITICAL: "bg-error text-on-error",
  HIGH: "bg-error-container text-on-error-container",
  MEDIUM: "bg-tertiary-container text-on-tertiary-container",
  LOW: "bg-surface-container-high text-on-surface-variant",
};

const ensureContainers = () => {
  document.getElementById("hrmNotificationBanner")?.remove();
  document.getElementById("hrmNotificationModal")?.remove();
  document.body.classList.remove("hrm-banner-open");
  if (document.getElementById("hrmNotificationContainers")) return;

  const style = document.createElement("style");
  style.id = "hrmNotificationContainers";
  style.textContent = `
    @keyframes hrm-notif-in { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: translateY(0); } }
    .hrm-notif-in { animation: hrm-notif-in 180ms ease both; }
  `;
  document.head.appendChild(style);

  getToastContainer();

  const dropdown = document.createElement("div");
  dropdown.id = "hrmNotificationDropdown";
  dropdown.className =
    "hidden fixed z-[110] w-[380px] max-w-[calc(100vw-2rem)] bg-surface-container-lowest rounded-lg shadow-xl border border-outline-variant overflow-hidden";
  document.body.appendChild(dropdown);

  document.addEventListener("click", (event) => {
    if (
      !event.target.closest("#notificationBellBtn") &&
      !event.target.closest("#hrmNotificationDropdown")
    ) {
      dropdown.classList.add("hidden");
    }
  });
};

const isFaceAlert = (item) =>
  ["FACE_ENROLLMENT_REQUIRED", "FACE_RESET"].includes(item?.type);

const updateBadge = () => {
  const badge = document.getElementById("notificationBadge");
  if (!badge) return;
  const count = Math.max(0, state.unread);
  badge.textContent = count > 99 ? "99+" : String(count);
  badge.classList.toggle("hidden", count === 0);
};

const navigate = (url) => {
  if (!url) return;
  document.getElementById("hrmNotificationDropdown")?.classList.add("hidden");
  if (url.startsWith("#/")) {
    if (window.location.hash === url) {
      window.dispatchEvent(new Event("hashchange"));
      window.dispatchEvent(new CustomEvent("hrm:renewal-route-refresh"));
    } else {
      window.location.hash = url;
    }
    return;
  }
  window.location.href = url;
};

const KNOWN_SPA_PREFIXES = [
  "#/ho-so-ca-nhan",
  "#/don-tu",
  "#/duyet-don",
  "#/hr-don-tu",
  "#/giam-doc-don-tu",
  "#/thanh-ly-hop-dong",
  "#/chi-tiet-thanh-ly",
  "#/phu-luc-hop-dong",
  "#/cham-dut-hop-dong",
  "#/ban-giao-cong-viec",
  "#/cap-phat-thiet-bi",
  "#/hop-dong",
  "#/contract-audit",
  "#/tai-ky-hop-dong",
  "#/contract-renewals",
  "#/nhan-vien",
  "#/so-do-phong-ban",
  "#/thong-tin-noi-bo",
  "#/cham-cong",
  "#/diem-danh",
  "#/quan-ly-ca-lam",
  "#/lam-them-gio",
  "#/lich-su-cham-cong",
  "#/giai-trinh-di-muon",
  "#/soan-van-ban",
  "#/phan-quyen",
  "#/quan-ly-thiet-bi",
  "#/trang-chu",
];

const isSupportedActionUrl = (url) => {
  const raw = String(url || "").trim();
  if (!raw) return false;
  if (!raw.startsWith("#/")) return true;
  return KNOWN_SPA_PREFIXES.some((prefix) => raw === prefix || raw.startsWith(`${prefix}/`) || raw.startsWith(`${prefix}?`));
};

const closeNotificationDetailModal = () => {
  const modal = document.getElementById("hrmNotificationDetailModal");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
  modal.innerHTML = "";
};

const formatDateTime = (value) => {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("vi-VN");
};

const openNotificationDetailModal = (item) => {
  if (!item) return;
  let modal = document.getElementById("hrmNotificationDetailModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "hrmNotificationDetailModal";
    modal.className = "hidden fixed inset-0 z-[250] items-center justify-center bg-black/50 backdrop-blur-sm p-4";
    modal.style.zIndex = "250";
    document.body.appendChild(modal);
    modal.addEventListener("click", (event) => {
      if (event.target === modal) closeNotificationDetailModal();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !modal.classList.contains("hidden")) {
        closeNotificationDetailModal();
      }
    });
  }

  const p = item.payload && typeof item.payload === "object" ? item.payload : {};
  const metaRows = [
    p.case_code ? ["Mã hồ sơ", p.case_code] : null,
    p.new_contract_code || p.contract_code ? ["Mã hợp đồng", p.new_contract_code || p.contract_code] : null,
    p.effective_date ? ["Ngày hiệu lực", p.effective_date] : null,
    p.signed_at ? ["Thời điểm ký", p.signed_at] : null,
    p.result ? ["Kết quả", p.result] : null,
    p.reason ? ["Lý do", p.reason] : null,
  ].filter(Boolean);

  const pendingAction = Boolean(item.require_action && !item.is_resolved);
  const statusTag = pendingAction
    ? `<span class="px-2 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-800">Chưa xác nhận</span>`
    : item.is_resolved
      ? `<span class="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-700">Đã xử lý</span>`
      : `<span class="px-2 py-0.5 rounded text-[11px] font-semibold bg-surface-container-high text-on-surface-variant">Thông báo</span>`;
  const canNavigate = isSupportedActionUrl(item.action_url);

  modal.innerHTML = `
    <div class="bg-surface-container-lowest rounded-lg shadow-2xl border border-outline-variant w-[540px] max-w-full max-h-[85vh] overflow-y-auto p-5">
      <div class="flex items-start justify-between gap-3 pb-3 border-b border-outline-variant">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2 py-0.5 rounded text-[10px] font-bold ${priorityColor[item.priority] || priorityColor.MEDIUM}">${escapeHtml(priorityLabel[item.priority] || item.priority)}</span>
            <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-primary-container text-on-primary-container">${escapeHtml(scopeLabel[scopeOf(item)])}</span>
            ${statusTag}
          </div>
          <h3 class="mt-2 font-headline-sm text-headline-sm font-bold text-on-surface">${escapeHtml(item.title || "Thông báo")}</h3>
          <p class="mt-0.5 text-xs text-on-surface-variant">${escapeHtml(formatDateTime(item.created_at))}</p>
        </div>
        <button type="button" data-notif-detail-close class="h-8 w-8 rounded border border-outline-variant flex items-center justify-center text-on-surface-variant hover:text-on-surface shrink-0" aria-label="Đóng">✕</button>
      </div>
      <div class="mt-4 text-sm text-on-surface whitespace-pre-line leading-relaxed">${escapeHtml(item.message || "")}</div>
      ${
        metaRows.length
          ? `<div class="mt-4 rounded-lg bg-surface-container-low p-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-on-surface-variant">${metaRows
              .map(([label, val]) => `<div><span>${escapeHtml(label)}:</span> <strong class="text-on-surface">${escapeHtml(val)}</strong></div>`)
              .join("")}</div>`
          : ""
      }
      <div class="mt-5 pt-3 border-t border-outline-variant flex flex-wrap justify-end gap-2">
        ${pendingAction ? `<button type="button" data-notif-detail-resolve class="h-9 px-4 rounded bg-emerald-700 text-white text-sm font-semibold">Xác nhận đã xử lý</button>` : ""}
        ${canNavigate ? `<button type="button" data-notif-detail-nav class="h-9 px-4 rounded bg-primary text-on-primary text-sm font-semibold">${escapeHtml(item.action_label || "Mở trang liên quan")}</button>` : ""}
        <button type="button" data-notif-detail-close class="h-9 px-4 rounded border border-outline-variant text-sm font-medium text-on-surface">Đóng</button>
      </div>
    </div>
  `;

  modal.classList.remove("hidden");
  modal.classList.add("flex");
  modal.querySelectorAll("[data-notif-detail-close]").forEach((btn) => {
    btn.addEventListener("click", closeNotificationDetailModal);
  });
  modal.querySelector("[data-notif-detail-resolve]")?.addEventListener("click", async () => {
    await resolveBlocking(item);
    closeNotificationDetailModal();
  });
  modal.querySelector("[data-notif-detail-nav]")?.addEventListener("click", () => {
    closeNotificationDetailModal();
    navigate(item.action_url);
  });
};

const handleAction = (item) => {
  if (!item) return;
  document.getElementById("hrmNotificationDropdown")?.classList.add("hidden");
  if (Array.isArray(state.blocking) && state.blocking.some((entry) => String(entry.id) === String(item.id))) {
    state.actionDismissedId = String(item.id);
    renderAll();
  }
  if (
    item.type === RENEWAL_INTENT_NOTIFICATION_TYPE &&
    openRenewalIntentRequest(item)
  ) {
    return;
  }
  if (item.type === EVALUATION_REQUEST_NOTIFICATION_TYPE && openManagerEvaluationModal(item)) return;
  if (item.type === "CONTRACT_RENEWAL_STEP_5_EVALUATION_RESULT") {
    const p = item.payload && typeof item.payload === "object" ? item.payload : {};
    const targetUrl =
      item.action_url ||
      (p.contract_id && (p.renewal_case_id || item.target_id)
        ? `#/contract-renewals/${Number(p.contract_id)}/detail?case=${Number(p.renewal_case_id || item.target_id)}`
        : "");
    if (targetUrl && isSupportedActionUrl(targetUrl)) {
      navigate(targetUrl);
      return;
    }
    if (openManagerEvaluationModal(item)) return;
  }
  if (
    item.type === APPROVAL_REQUEST_NOTIFICATION_TYPE &&
    openManagerApprovalModal(item)
  ) {
    return;
  }
  if (
    item.type === EMPLOYEE_DRAFT_REVIEW_NOTIFICATION_TYPE &&
    openEmployeeDraftReviewModal(item)
  ) {
    return;
  }
  if (isFaceAlert(item)) {
    const enrollModal = document.getElementById("modal-faceid-enroll");
    if (!enrollModal) {
      navigate(item.action_url || "#/ho-so-ca-nhan");
      return;
    }
    if (!enrollModal.classList.contains("hidden")) return;
    bindFaceEnrollModal();
    void openFaceEnrollModal();
    return;
  }
  if (
    ["TIMESHEET_REVIEW", "TIMESHEET_LOCKED", "TIMESHEET_DISPUTED"].includes(
      item.type,
    )
  ) {
    const timesheetId =
      item.payload?.timesheet_id || item.metadata?.timesheet_id;
    const month = item.payload?.month_year || item.metadata?.month_year;
    const access = getUiAccess(getCurrentUser());
    const open =
      access.canRunPayroll && timesheetId
        ? () => openSalaryDetailDrawer(timesheetId)
        : () => openMySalaryDetailDrawer(month);
    void open().catch(() => {
      navigate(item.action_url || "#/chot-cong");
    });
    return;
  }
  if (["PAYROLL_PUBLISHED", "PAYROLL_PAID"].includes(item.type)) {
    const month = item.payload?.month_year || item.metadata?.month_year;
    const payrollId = item.payload?.payroll_id || item.metadata?.payroll_id;
    const params = new URLSearchParams();
    if (month) params.set("month", month);
    if (payrollId) params.set("id", String(payrollId));
    const query = params.toString();
    const base = item.action_url || "#/phieu-luong";
    navigate(query ? `${base.split("?")[0]}?${query}` : base);
    return;
  }
  if (item.action_url && isSupportedActionUrl(item.action_url)) {
    navigate(item.action_url);
  } else {
    openNotificationDetailModal(item);
  }
};

const renderDropdown = () => {
  const dropdown = document.getElementById("hrmNotificationDropdown");
  if (!dropdown) return;
  const items = state.notifications.slice(0, 30);
  const unreadOnlyCount = state.notifications.reduce(
    (sum, item) => sum + (!item?.is_read && !item?.is_resolved ? 1 : 0),
    0,
  );
  const pendingCount = state.notifications.reduce(
    (sum, item) => sum + (!item?.is_resolved && item?.require_action ? 1 : 0),
    0,
  );
  dropdown.innerHTML = `
    <div class="flex items-center justify-between px-4 py-3 border-b border-outline-variant">
      <div>
        <p class="font-bold text-on-surface">Thông báo</p>
        <p class="text-xs text-on-surface-variant">${unreadOnlyCount} chưa đọc${pendingCount ? ` · <span class="text-amber-700 font-semibold">${pendingCount} chờ xác nhận</span>` : ""}</p>
      </div>
      ${state.unread > 0 ? '<button type="button" data-mark-all class="text-xs font-semibold text-primary hover:underline">Đánh dấu đã đọc</button>' : ""}
    </div>
    <div class="max-h-[420px] overflow-y-auto">
      ${items.length
      ? items
        .map(
          (item) => {
            const isResolved = Boolean(item.is_resolved);
            const isPendingAction = Boolean(!isResolved && item.require_action);
            const isRead = Boolean(item.is_read || isResolved);
            const rowStateClass = isResolved
              ? "opacity-70"
              : !isRead
                ? "bg-primary/5"
                : isPendingAction
                  ? "bg-amber-50/40"
                  : "opacity-75";
            return `
        <div class="px-4 py-3 border-b border-outline-variant/60 hover:bg-surface-container-low cursor-pointer ${rowStateClass}" data-notif-id="${escapeHtml(item.id)}">
          <div class="flex items-center gap-2 flex-wrap">
            ${isRead ? "" : '<span class="w-2 h-2 rounded-full bg-primary shrink-0"></span>'}
            <span class="px-2 py-0.5 rounded text-[10px] font-bold ${priorityColor[item.priority] || priorityColor.MEDIUM}">${escapeHtml(priorityLabel[item.priority] || item.priority)}</span>
            <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-primary-container text-on-primary-container">${escapeHtml(scopeLabel[scopeOf(item)])}</span>
            ${
              isResolved
                ? '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-surface-container-high text-on-surface-variant shrink-0">Đã xử lý</span>'
                : isPendingAction
                  ? '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 shrink-0">Chờ xử lý</span>'
                  : ""
            }
            <p class="font-semibold text-sm text-on-surface truncate flex-1 min-w-0">${escapeHtml(item.title)}</p>
          </div>
          <p class="text-xs text-on-surface-variant mt-1 line-clamp-2">${escapeHtml(item.message)}</p>
        </div>`;
          },
        )
        .join("")
      : '<div class="px-4 py-8 text-center text-sm text-on-surface-variant">Chưa có thông báo nào.</div>'
    }
    </div>
  `;
  dropdown
    .querySelector("[data-mark-all]")
    ?.addEventListener("click", markAllRead);
  dropdown.querySelectorAll("[data-notif-id]").forEach((element) => {
    element.addEventListener("click", () => {
      const item = itemFromDom(element);
      if (!item) return;
      handleAction(item);
      void markRead(item.id);
    });
  });
};

const itemFromDom = (element) => {
  const id = element.getAttribute("data-notif-id");
  return state.notifications.find((item) => String(item.id) === String(id));
};

const shouldShowToast = (item) =>
  Boolean(
    item &&
      !item.is_resolved &&
      item.display_mode !== "INBOX_ONLY" &&
      (!item.is_read || item.require_action),
  );

const showToast = (item) => {
  const container = getToastContainer();
  if (!container || !shouldShowToast(item)) return;
  const notifId = String(item.id ?? "");
  if (notifId) {
    container.querySelectorAll("[data-toast-notif-id]").forEach((el) => {
      if (el.getAttribute("data-toast-notif-id") === notifId) el.remove();
    });
  }
  const sticky = item.priority === "CRITICAL" || item.priority === "HIGH";
  const needsConfirmation = Boolean(!item.is_resolved && item.require_action);
  const toast = document.createElement("div");
  toast.dataset.toastNotifId = notifId;
  if (item.type) toast.dataset.toastNotifType = String(item.type);
  toast.className = `hrm-notif-in pointer-events-auto rounded-lg border border-outline-variant bg-surface-container-lowest shadow-xl p-3`;
  toast.innerHTML = `
    <div class="flex items-start gap-3">
      <span class="px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${priorityColor[item.priority] || priorityColor.MEDIUM}">${escapeHtml(priorityLabel[item.priority] || item.priority)}</span>
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5">
          <p class="font-semibold text-sm text-on-surface">${escapeHtml(item.title)}</p>
          ${needsConfirmation ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 shrink-0">Chưa xác nhận</span>` : ""}
        </div>
        <p class="text-xs text-on-surface-variant mt-0.5">${escapeHtml(item.message)}</p>
        ${item.action_url || item.require_action ? `<button type="button" data-toast-action class="mt-2 text-xs font-bold text-primary hover:underline">${escapeHtml(item.action_label || "Xem & xác nhận")}</button>` : ""}
      </div>
      <button type="button" data-toast-close class="text-on-surface-variant hover:text-on-surface shrink-0" aria-label="Đóng">
        <span class="material-symbols-outlined text-[18px]">close</span>
      </button>
    </div>
  `;
  const triggerToastAction = (event) => {
    event?.stopPropagation?.();
    void markRead(item.id);
    toast.remove();
    handleAction(item);
  };
  toast.addEventListener("click", (event) => {
    if (event.target.closest("[data-toast-close]")) return;
    triggerToastAction(event);
  });
  toast
    .querySelector("[data-toast-action]")
    ?.addEventListener("click", triggerToastAction);
  toast
    .querySelector("[data-toast-close]")
    ?.addEventListener("click", (event) => {
      event.stopPropagation();
      toast.remove();
    });
  container.appendChild(toast);
  if (!needsConfirmation) {
    window.setTimeout(() => toast.remove(), sticky ? 10000 : 5000);
  }
};

const isPayrollNotification = (item) =>
  ["PAYROLL_PUBLISHED", "PAYROLL_PAID"].includes(item?.type);

const syncPayrollNotificationState = () => {
  const unreadPayroll = state.notifications.filter(
    (item) => isPayrollNotification(item) && !item.is_read && !item.is_resolved,
  );
  const detail = {
    unreadCount: unreadPayroll.length,
    latest: unreadPayroll[0] || null,
  };
  window.__HRM_PAYROLL_NOTIF_STATE__ = detail;
  window.dispatchEvent(
    new CustomEvent("hrm:payroll-notifications-updated", { detail }),
  );
};

const renderAll = () => {
  updateBadge();
  renderDropdown();
  syncPayrollNotificationState();
};

const markRead = async (id) => {
  const local = state.notifications.find(
    (item) => String(item.id) === String(id),
  );
  const wasUnread = Boolean(local && !local.is_read);
  if (local) local.is_read = true;
  if (wasUnread && state.unread > 0) state.unread -= 1;
  updateBadge();
  syncPayrollNotificationState();
  if (!Number.isFinite(Number(id)) || Number(id) <= 0) return;
  try {
    await api.patch(`/api/v1/notifications/${id}/read`);
  } catch {
    return;
  }
};

const markAllRead = async () => {
  try {
    await api.patch("/api/v1/notifications/read-all");
    state.notifications.forEach((item) => {
      item.is_read = true;
    });
    state.unread = computeUnreadCount();
    renderAll();
  } catch {
    return;
  }
};

const handleIncoming = (payload) => {
  if (!payload) return;
  const item = {
    ...payload,
    payload: parsePayload(payload.payload),
    priority_rank: Number(payload.priority_rank || 2),
  };
  const existing = state.notifications.find(
    (entry) => String(entry.id) === String(item.id),
  );
  const existingUnread = Boolean(
    existing && !existing.is_read && !existing.is_resolved,
  );
  const nextUnread = Boolean(!item.is_read && !item.is_resolved);
  state.notifications = [
    item,
    ...state.notifications.filter(
      (entry) => String(entry.id) !== String(item.id),
    ),
  ];
  if (nextUnread && !existingUnread) state.unread += 1;
  else if (!nextUnread && existingUnread && state.unread > 0) state.unread -= 1;
  renderAll();
  showToast(item);
  if (isPayrollNotification(item)) {
    window.dispatchEvent(
      new CustomEvent("hrm:payroll-notification", { detail: item }),
    );
  }
};

const handleResolved = (payload) => {
  const id = payload?.id != null ? String(payload.id) : "";
  const type = payload?.type || "";
  const matchesEntry = (entry) =>
    (id && String(entry.id) === id) || (type && entry.type === type);
  const resolvedUnread = state.notifications.filter(
    (entry) => matchesEntry(entry) && !entry.is_read && !entry.is_resolved,
  ).length;
  state.unread = Math.max(0, state.unread - resolvedUnread);
  state.notifications = state.notifications.map((entry) =>
    matchesEntry(entry) ? { ...entry, is_resolved: true, is_read: true } : entry,
  );
  const container = getToastContainer();
  if (container) {
    container.querySelectorAll("[data-toast-notif-id]").forEach((toast) => {
      const toastId = toast.getAttribute("data-toast-notif-id") || "";
      const toastType = toast.getAttribute("data-toast-notif-type") || "";
      if ((id && toastId === id) || (type && toastType === type)) {
        toast.remove();
      }
    });
  }
  renderAll();
};

export const subscribeNotificationEvents = (handler) => {
  if (typeof handler !== "function") return () => { };
  subscribers.add(handler);
  return () => subscribers.delete(handler);
};

export const stopNotificationStream = () => {
  state.active = false;
  state.userKey = null;
  window.clearTimeout(state.reconnectTimer);
  state.reconnectTimer = null;
  try {
    state.source?.close();
  } catch { }
  state.source = null;
  const toasts = getToastContainer();
  if (toasts) {
    toasts.querySelectorAll("[data-toast-notif-id]").forEach((el) => el.remove());
  }
};

const buildStreamUrl = () => {
  const token = getToken();
  if (!token) return null;
  const base = String(api.defaults.baseURL || "").replace(/\/+$/, "");
  const isAbsolute = /^https?:\/\//i.test(base);
  const normalizedBase = isAbsolute ? base.replace(/\/api$/, "") : base;
  const suffix =
    isAbsolute && normalizedBase !== base
      ? "/v1/notifications/stream"
      : "/api/v1/notifications/stream";
  return `${normalizedBase}${suffix}?token=${encodeURIComponent(token)}`;
};

const checkSession = async () => {
  if (!getToken()) return "expired";
  try {
    await getMe();
    return "ok";
  } catch (error) {
    if (error?.response?.data?.code === "LOGIN_IP_NOT_ALLOWED") return "blocked";
    const status = error?.response?.status;
    if (status === 401 || status === 403 || !getToken()) return "expired";
    return "offline";
  }
};

const handleSessionExpired = () => {
  stopNotificationStream();
  clearSession();
  window.dispatchEvent(new CustomEvent("hrm:session-expired"));
};

const handleRbacUpdated = async (payload) => {
  try {
    const freshUser = await getMe();
    if (freshUser) {
      window.dispatchEvent(new CustomEvent("hrm:user-updated", { detail: freshUser }));
      window.dispatchEvent(
        new CustomEvent("hrm:rbac-realtime-updated", {
          detail: { user: freshUser, payload },
        }),
      );
      showToast({
        id: `rbac-${Date.now()}`,
        priority: "MEDIUM",
        title: "Cập nhật phân quyền",
        message: "Quyền truy cập của bạn vừa được cập nhật theo thời gian thực.",
      });
    }
  } catch {
    return;
  }
};

const dispatchStreamEvent = (type, event) => {
  let data = null;
  try {
    data = JSON.parse(event.data);
  } catch {
    data = null;
  }
  if (type === "notification:new" && data) handleIncoming(data);
  if (type === "notification:resolved" && data) handleResolved(data);
  if (type === "RBAC_UPDATED") void handleRbacUpdated(data);
  for (const subscriber of subscribers) {
    try {
      subscriber({ type, data });
    } catch { }
  }
};

const connectStream = () => {
  if (!state.active || typeof EventSource === "undefined") return;
  const url = buildStreamUrl();
  if (!url) return;
  state.source?.close();
  state.source = null;
  const stream = new EventSource(url);
  state.source = stream;

  for (const type of STREAM_EVENT_TYPES) {
    stream.addEventListener(type, (event) => dispatchStreamEvent(type, event));
  }
  stream.onerror = async () => {
    const failedStream = stream;
    try {
      failedStream.close();
    } catch { }
    if (state.source === failedStream) state.source = null;
    if (!state.active) return;
    window.clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
    const session = await checkSession();
    if (session === "expired") {
      handleSessionExpired();
      return;
    }
    if (session === "blocked") return;
    if (!state.active) return;
    state.reconnectTimer = window.setTimeout(connectStream, 5000);
  };
};

const bootstrap = async () => {
  try {
    const response = await api.get("/api/v1/notifications/bootstrap");
    const data = response.data?.data || {};
    const normalizePayload = (item) => ({
      ...item,
      payload: parsePayload(item?.payload),
    });
    state.notifications = (data.notifications || []).map(normalizePayload);
    state.unread = Number(data.unread_count || 0);
    renderAll();

    const seenIds = new Set();
    const startupAlerts = [
      data.startup_popup ? normalizePayload(data.startup_popup) : null,
      ...(Array.isArray(data.blocking_alerts)
        ? data.blocking_alerts.map(normalizePayload)
        : []),
      ...(Array.isArray(data.pending_actions)
        ? data.pending_actions.map(normalizePayload)
        : []),
    ]
      .filter(shouldShowToast)
      .filter((item) => {
        const key = String(item.id ?? "");
        if (!key || seenIds.has(key)) return false;
        seenIds.add(key);
        return true;
      });

    if (startupAlerts.length <= 3) {
      startupAlerts.forEach((item) => showToast(item));
    } else {
      startupAlerts.slice(0, 2).forEach((item) => showToast(item));
      showToast({
        id: "pending-summary",
        priority: "HIGH",
        require_action: true,
        is_read: false,
        is_resolved: false,
        display_mode: "TOAST_STICKY",
        title: "Còn công việc chờ xử lý",
        message: `Bạn còn ${startupAlerts.length - 2} thông báo cần xử lý khác.`,
        action_url: startupAlerts[2]?.action_url || "",
        action_label: "Xem ngay",
      });
    }
  } catch {
    return;
  }
};

export const mountBell = () => {
  ensureContainers();
  const button = document.getElementById("notificationBellBtn");
  if (!button || button.dataset.bound === "1") {
    updateBadge();
    return;
  }
  button.dataset.bound = "1";
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    ensureContainers();
    const dropdown = document.getElementById("hrmNotificationDropdown");
    if (!dropdown) return;
    const rect = button.getBoundingClientRect();
    dropdown.style.top = `${rect.bottom + 8}px`;
    dropdown.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
    dropdown.classList.toggle("hidden");
    if (!dropdown.classList.contains("hidden")) renderDropdown();
  });
  updateBadge();
};

export const initNotifications = async (user) => {
  if (!user?.user_id || !getToken()) return;
  const key = `${user.user_id}:${user.employee_id ?? ""}`;
  if (state.active && state.userKey === key) {
    mountBell();
    return;
  }

  stopNotificationStream();
  state.active = true;
  state.userKey = key;
  state.notifications = [];
  state.unread = 0;

  ensureContainers();
  mountBell();
  await bootstrap();
  connectStream();
};

window.addEventListener("hrm:face-updated", () =>
  handleResolved({ type: "FACE_ENROLLMENT_REQUIRED" }),
);
window.addEventListener("pagehide", stopNotificationStream);
window.addEventListener("beforeunload", stopNotificationStream);
window.addEventListener("pageshow", (event) => {
  if (!event.persisted || state.active || !state.userKey || !getToken()) return;
  state.active = true;
  connectStream();
});
