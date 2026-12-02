import api from "../services/api.js";
import {
  clearSession,
  getCurrentUser,
  getMe,
  getToken,
} from "../services/auth.service.js";
import { getUiAccess } from "../utils/uiAccess.js";
import { bindFaceEnrollModal, openFaceEnrollModal } from "./home.js";
import {
  openMySalaryDetailDrawer,
  openSalaryDetailDrawer,
} from "./salary-detail-drawer.js";
import {
  openRenewalIntentRequest,
  RENEWAL_INTENT_NOTIFICATION_TYPE,
} from "./contract-renewal-employee-notification.js";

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

  const toasts = document.createElement("div");
  toasts.id = "hrmNotificationToasts";
  toasts.className =
    "fixed top-20 right-6 z-[160] flex flex-col gap-2 w-[360px] max-w-[calc(100vw-2rem)] pointer-events-none";
  document.body.appendChild(toasts);

  const dropdown = document.createElement("div");
  dropdown.id = "hrmNotificationDropdown";
  dropdown.className =
    "hidden fixed z-[120] w-[380px] max-w-[calc(100vw-2rem)] bg-surface-container-lowest rounded-lg shadow-xl border border-outline-variant overflow-hidden";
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
    } else {
      window.location.hash = url;
    }
    return;
  }
  window.location.href = url;
};

const handleAction = (item) => {
  if (!item) return;
  if (
    item.type === RENEWAL_INTENT_NOTIFICATION_TYPE &&
    openRenewalIntentRequest(item)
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
  navigate(item.action_url);
};

const renderDropdown = () => {
  const dropdown = document.getElementById("hrmNotificationDropdown");
  if (!dropdown) return;
  const items = state.notifications.slice(0, 30);
  dropdown.innerHTML = `
    <div class="flex items-center justify-between px-4 py-3 border-b border-outline-variant">
      <div>
        <p class="font-bold text-on-surface">Thông báo</p>
        <p class="text-xs text-on-surface-variant">${state.unread} chưa đọc</p>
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
      markRead(item.id);
      handleAction(item);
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
  const container = document.getElementById("hrmNotificationToasts");
  if (!container || !shouldShowToast(item)) return;
  const notifId = String(item.id ?? "");
  if (notifId) {
    container.querySelectorAll("[data-toast-notif-id]").forEach((el) => {
      if (el.getAttribute("data-toast-notif-id") === notifId) el.remove();
    });
  }
  const sticky = item.priority === "CRITICAL" || item.priority === "HIGH";
  const toast = document.createElement("div");
  toast.dataset.toastNotifId = notifId;
  if (item.type) toast.dataset.toastNotifType = String(item.type);
  toast.className = `hrm-notif-in pointer-events-auto rounded-lg border border-outline-variant bg-surface-container-lowest shadow-xl p-3`;
  toast.innerHTML = `
    <div class="flex items-start gap-3">
      <span class="px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${priorityColor[item.priority] || priorityColor.MEDIUM}">${escapeHtml(priorityLabel[item.priority] || item.priority)}</span>
      <div class="min-w-0 flex-1">
        <p class="font-semibold text-sm text-on-surface">${escapeHtml(item.title)}</p>
        <p class="text-xs text-on-surface-variant mt-0.5">${escapeHtml(item.message)}</p>
        ${item.action_url ? `<button type="button" data-toast-action class="mt-2 text-xs font-bold text-primary hover:underline">${escapeHtml(item.action_label || "Xem chi tiết")}</button>` : ""}
      </div>
      <button type="button" data-toast-close class="text-on-surface-variant hover:text-on-surface shrink-0" aria-label="Đóng">
        <span class="material-symbols-outlined text-[18px]">close</span>
      </button>
    </div>
  `;
  toast.querySelector("[data-toast-action]")?.addEventListener("click", () => {
    void markRead(item.id);
    handleAction(item);
  });
  toast
    .querySelector("[data-toast-close]")
    ?.addEventListener("click", () => toast.remove());
  container.appendChild(toast);
  window.setTimeout(() => toast.remove(), sticky ? 10000 : 5000);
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
    state.unread = 0;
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
  const container = document.getElementById("hrmNotificationToasts");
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
  const toasts = document.getElementById("hrmNotificationToasts");
  if (toasts) toasts.innerHTML = "";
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
