import api from "../services/api.js";
import { getCurrentUser } from "../services/auth.service.js";
import { buildLateExplainAccess } from "../utils/lateExplainAccess.js";

const BASE = "/attendance-late-explanations";
const DELEGATION_BASE = "/approval-delegations";

const DEFAULT_RULES = {
  grace_late_minutes: 5,
  grace_late_monthly_quota: 3,
  late_explain_deadline_hours: 24,
  late_approval_reminder_hours: 24,
  late_approval_escalate_hours: 48,
  late_escalation: {
    warning_min_count: 1,
    escalation_min_count: 3,
    disciplinary_min_count: 5,
    consecutive_days_limit: 3,
  },
};

const SUBMISSION_BADGE = {
  PENDING_SUBMIT: {
    label: "Chờ nộp",
    cls: "bg-amber-50 text-amber-800 border-amber-200",
  },
  SUBMITTED: {
    label: "Đã nộp",
    cls: "bg-primary/10 text-primary border-primary/20",
  },
  OVERDUE: {
    label: "Quá hạn nộp",
    cls: "bg-error-container text-on-error-container border-error/20",
  },
};

const APPROVAL_BADGE = {
  PENDING: {
    label: "Chờ duyệt",
    cls: "bg-amber-50 text-amber-800 border-amber-200",
  },
  APPROVED: {
    label: "Đã duyệt",
    cls: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  REJECTED: {
    label: "Từ chối",
    cls: "bg-error-container text-on-error-container border-error/20",
  },
  AUTO_SELF_DECLARED: {
    label: "Tự khai báo",
    cls: "bg-sky-50 text-sky-700 border-sky-200",
  },
  EXPIRED: {
    label: "Hết hạn",
    cls: "bg-surface-container text-on-surface-variant border-outline-variant",
  },
};

const HR_BADGE = {
  PENDING_HR: {
    label: "Chờ HR",
    cls: "bg-surface-container-low text-on-surface-variant border-outline-variant",
  },
  RECORDED: {
    label: "HR đã ghi nhận",
    cls: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  INVALID_SUBMISSION: {
    label: "Không hợp lệ",
    cls: "bg-error-container text-on-error-container border-error/20",
  },
};

const ESCALATION_BADGE = {
  NONE: { label: "Bình thường", cls: "bg-surface-container-low text-on-surface-variant border-outline-variant" },
  LEVEL_1_REMINDER: { label: "Cấp 1 · Nhắc nhở", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  LEVEL_2_ESCALATED: { label: "Cấp 2 · Leo thang", cls: "bg-orange-50 text-orange-800 border-orange-200" },
  LEVEL_3_DISCIPLINARY: { label: "Cấp 3 · Kỷ luật", cls: "bg-error-container text-on-error-container border-error/20" },
};

const REASON_LABELS = {
  LEGITIMATE: "Lý do chính đáng (bất khả kháng / công vụ)",
  PERSONAL_ROUTINE: "Lý do cá nhân thường nhật",
  UNSUBMITTED_OVERDUE: "Không nộp giải trình đúng hạn",
};

const currentMonth = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
};

const state = {
  root: null,
  user: null,
  access: null,
  month: currentMonth(),
  tab: "my",
  hrFilter: "ALL",
  rules: DEFAULT_RULES,
  grace: { grace_late_minutes: 5, quota: 3, used: 0, remaining: 3 },
  delegations: { created: [], received: [] },
  my: [],
  approval: [],
  hr: [],
  counts: { approve: 0, hr: 0 },
  loading: false,
  tick: null,
};

const escapeHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const icon = (name, cls = "text-[18px]") =>
  `<span class="material-symbols-outlined ${cls}" aria-hidden="true">${name}</span>`;

const unwrap = (response) => response?.data?.data ?? response?.data;

const errorMessage = (error) => {
  if (error?.response?.data?.message) return error.response.data.message;
  if (error?.response?.status === 401) return "Phiên đăng nhập đã hết hạn.";
  if (error?.response?.status === 403) return "Bạn không có quyền thực hiện thao tác này.";
  if (error?.response?.status === 404) return "Không tìm thấy dữ liệu giải trình.";
  return error?.message || "Không thể kết nối máy chủ.";
};

const formatDate = (value) => {
  const raw = String(value || "").slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : raw || "—";
};

const formatTime = (value) => {
  if (!value) return "—";
  const str = String(value);
  return str.length >= 16 ? str.slice(11, 16) : str.slice(0, 5);
};

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const toIsoLocal = (value) => {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  return raw.length === 16 ? `${raw.replace("T", " ")}:00` : raw.replace("T", " ");
};

const badge = (map, key, fallback) => {
  const item = map[key] || {
    label: fallback || key || "—",
    cls: "bg-surface-container text-on-surface-variant border-outline-variant",
  };
  return `<span class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${item.cls}">${escapeHtml(item.label)}</span>`;
};

const countdownInfo = (deadline) => {
  if (!deadline) return { text: "—", cls: "text-on-surface-variant" };
  const target = new Date(String(deadline).replace(" ", "T")).getTime();
  if (Number.isNaN(target)) return { text: String(deadline), cls: "text-on-surface-variant" };
  const diff = target - Date.now();
  if (diff <= 0) return { text: "Đã quá hạn", cls: "text-error font-semibold" };
  const hours = Math.floor(diff / 3600000);
  const mins = Math.floor((diff % 3600000) / 60000);
  if (hours < 4) return { text: `Còn ${hours}g ${mins}p`, cls: "text-amber-700 font-semibold" };
  return { text: `Còn ${hours}g ${mins}p`, cls: "text-primary font-medium" };
};

let toastTimer = null;
const showToast = (message, type = "info") => {
  document.getElementById("lateExplainToast")?.remove();
  window.clearTimeout(toastTimer);
  const el = document.createElement("div");
  el.id = "lateExplainToast";
  const tone =
    type === "error"
      ? "border-error/30 bg-error-container text-on-error-container"
      : type === "success"
        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
        : "border-outline-variant bg-inverse-surface text-inverse-on-surface";
  el.className = `fixed bottom-5 right-5 z-[280] max-w-sm rounded-xl border px-4 py-3 text-sm font-medium shadow-xl flex items-center gap-2 ${tone}`;
  el.innerHTML = `${icon(type === "error" ? "error" : type === "success" ? "check_circle" : "info", "text-[18px] shrink-0")}<span>${escapeHtml(message)}</span>`;
  document.body.appendChild(el);
  toastTimer = window.setTimeout(() => el.remove(), 3600);
};

const activeReceivedDelegation = () => {
  const now = Date.now();
  return (state.delegations.received || []).some((item) => {
    if (!Number(item.is_active)) return false;
    const start = new Date(String(item.start_at).replace(" ", "T")).getTime();
    const end = new Date(String(item.end_at).replace(" ", "T")).getTime();
    return Number.isFinite(start) && Number.isFinite(end) && start <= now && now <= end;
  });
};

const findRow = (id) => {
  const target = Number(id);
  return (
    state.my.find((r) => Number(r.id) === target) ||
    state.approval.find((r) => Number(r.id) === target) ||
    state.hr.find((r) => Number(r.id) === target) ||
    null
  );
};

const loadRules = async () => {
  try {
    const data = unwrap(await api.get(`${BASE}/rules`));
    if (data && typeof data === "object") {
      state.rules = {
        ...DEFAULT_RULES,
        ...data,
        late_escalation: {
          ...DEFAULT_RULES.late_escalation,
          ...(data.late_escalation || {}),
        },
      };
    }
  } catch {
    state.rules = DEFAULT_RULES;
  }
};

const loadDelegations = async () => {
  try {
    const data = unwrap(await api.get(`${DELEGATION_BASE}/my`));
    state.delegations = {
      created: Array.isArray(data?.created) ? data.created : [],
      received: Array.isArray(data?.received) ? data.received : [],
    };
  } catch {
    state.delegations = { created: [], received: [] };
  }
};

const loadCounts = async () => {
  const tasks = [];
  if (state.access?.canApprove) {
    tasks.push(
      api
        .get(`${BASE}/pending-approval`)
        .then((res) => {
          const rows = unwrap(res);
          state.counts.approve = Array.isArray(rows) ? rows.length : 0;
        })
        .catch(() => {
          state.counts.approve = 0;
        }),
    );
  }
  if (state.access?.canHrVerify) {
    tasks.push(
      api
        .get(`${BASE}/hr-queue`, { params: { month: state.month } })
        .then((res) => {
          const rows = unwrap(res);
          state.counts.hr = Array.isArray(rows)
            ? rows.filter((r) => r.hr_status === "PENDING_HR").length
            : 0;
        })
        .catch(() => {
          state.counts.hr = 0;
        }),
    );
  }
  await Promise.all(tasks);
};

const loadActiveTabData = async () => {
  state.loading = true;
  renderContent();
  try {
    if (state.tab === "my" && state.access?.canSelf) {
      const data = unwrap(await api.get(`${BASE}/my`, { params: { month: state.month } }));
      state.my = Array.isArray(data?.items) ? data.items : [];
      if (data?.grace) state.grace = data.grace;
    } else if (state.tab === "approve" && state.access?.canApprove) {
      const data = unwrap(await api.get(`${BASE}/pending-approval`));
      state.approval = Array.isArray(data) ? data : [];
      state.counts.approve = state.approval.length;
    } else if (state.tab === "hr" && state.access?.canHrVerify) {
      const data = unwrap(await api.get(`${BASE}/hr-queue`, { params: { month: state.month } }));
      state.hr = Array.isArray(data) ? data : [];
      state.counts.hr = state.hr.filter((r) => r.hr_status === "PENDING_HR").length;
    }
  } catch (error) {
    showToast(errorMessage(error), "error");
  } finally {
    state.loading = false;
    renderHeaderStats();
    renderTabBar();
    renderContent();
  }
};

const renderHeaderStats = () => {
  const box = document.getElementById("leKpiGrid");
  if (!box) return;
  const access = state.access;
  if (!access) return;

  const kpiCard = (label, value, sub, iconName, tone) => `
    <div class="rounded-2xl border border-outline-variant/70 bg-white p-4 shadow-sm flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="text-xs font-medium text-on-surface-variant">${escapeHtml(label)}</p>
        <p class="mt-1.5 text-xl font-bold tabular-nums text-on-surface">${escapeHtml(value)}</p>
        <p class="mt-1 text-[11px] text-outline truncate">${escapeHtml(sub)}</p>
      </div>
      <span class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${tone}">${icon(iconName, "text-[22px]")}</span>
    </div>
  `;

  if (access.isEmployeeRole) {
    const pendingSubmit = state.my.filter((r) => r.submission_status === "PENDING_SUBMIT").length;
    const pendingApprove = state.my.filter(
      (r) => r.submission_status === "SUBMITTED" && r.approval_status === "PENDING",
    ).length;
    const approved = state.my.filter((r) => r.approval_status === "APPROVED").length;
    const g = state.grace || {};
    box.innerHTML = [
      kpiCard(
        "Ân hạn đi muộn tháng này",
        `${g.remaining ?? 0} / ${g.quota ?? state.rules.grace_late_monthly_quota}`,
        `Miễn phạt khi muộn ≤ ${g.grace_late_minutes ?? state.rules.grace_late_minutes} phút`,
        "verified",
        "bg-emerald-50 text-emerald-700",
      ),
      kpiCard(
        "Cần nộp giải trình",
        String(pendingSubmit),
        `Hạn nộp trong ${state.rules.late_explain_deadline_hours} giờ`,
        "edit_calendar",
        "bg-amber-50 text-amber-700",
      ),
      kpiCard(
        "Đang chờ duyệt",
        String(pendingApprove),
        "Chờ quản lý trực tiếp xem xét",
        "hourglass_top",
        "bg-primary-fixed text-primary",
      ),
      kpiCard(
        "Đã duyệt / Miễn phạt",
        String(approved),
        `Tổng ${state.my.length} bản ghi tháng ${state.month}`,
        "task_alt",
        "bg-teal-50 text-teal-700",
      ),
    ].join("");
    return;
  }

  const activeDelegations = (state.delegations.created || []).filter((d) => Number(d.is_active)).length;
  box.innerHTML = [
    kpiCard(
      "Chính sách cá nhân (v1.3)",
      "Miễn trừ",
      "Chỉ áp dụng giải trình cá nhân cho Nhân viên",
      "shield",
      "bg-emerald-50 text-emerald-700",
    ),
    kpiCard(
      "Đơn chờ bạn duyệt",
      String(state.counts.approve),
      `Nhắc duyệt ${state.rules.late_approval_reminder_hours}h · Leo thang ${state.rules.late_approval_escalate_hours}h`,
      "fact_check",
      "bg-amber-50 text-amber-700",
    ),
    kpiCard(
      "Chờ HR ghi nhận",
      String(state.counts.hr),
      `Kỳ tháng ${state.month}`,
      "inventory",
      "bg-primary-fixed text-primary",
    ),
    kpiCard(
      "Ủy quyền đang bật",
      String(activeDelegations),
      state.access.hasActiveDelegation ? "Bạn đang nhận ủy quyền duyệt thay" : "Quản lý ủy quyền duyệt thay",
      "supervisor_account",
      "bg-indigo-50 text-indigo-700",
    ),
  ].join("");
};

const renderTabBar = () => {
  const container = document.getElementById("leTabs");
  if (!container) return;
  const tabs = state.access?.tabs || [];
  if (tabs.length <= 1) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }
  container.classList.remove("hidden");
  container.innerHTML = tabs
    .map((tab) => {
      const active = state.tab === tab.id;
      const count =
        tab.id === "approve"
          ? state.counts.approve
          : tab.id === "hr"
            ? state.counts.hr
            : 0;
      const pill =
        count > 0
          ? `<span class="ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${active ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800"}">${count}</span>`
          : "";
      return `
        <button type="button" data-le-action="tab" data-tab="${tab.id}"
          class="inline-flex items-center rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
            active
              ? "bg-primary text-on-primary shadow-sm"
              : "bg-surface-container-low text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
          }">
          ${escapeHtml(tab.label)}${pill}
        </button>
      `;
    })
    .join("");
};

const renderRowActions = (row) => {
  const buttons = [
    `<button type="button" data-le-action="detail" data-id="${row.id}" title="Xem chi tiết" class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-outline-variant/80 bg-white text-on-surface-variant hover:bg-surface-container hover:text-primary transition-colors">${icon("visibility", "text-[17px]")}</button>`,
  ];

  if (state.tab === "my" && state.access.canSubmitRow(row)) {
    buttons.push(
      `<button type="button" data-le-action="open-submit" data-id="${row.id}" class="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-semibold text-on-primary hover:bg-primary-container transition-colors">${icon("send", "text-[15px]")} Nộp giải trình</button>`,
    );
  }

  if (state.tab === "approve" && state.access.canApproveRow(row)) {
    buttons.push(
      `<button type="button" data-le-action="open-approve" data-decision="APPROVED" data-id="${row.id}" title="Duyệt đơn" class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors">${icon("check_circle", "text-[17px]")}</button>`,
      `<button type="button" data-le-action="open-approve" data-decision="REJECTED" data-id="${row.id}" title="Từ chối đơn" class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-error/25 bg-error-container text-on-error-container hover:opacity-90 transition-colors">${icon("cancel", "text-[17px]")}</button>`,
    );
  }

  if (state.tab === "hr" && state.access.canHrVerifyRow(row)) {
    buttons.push(
      `<button type="button" data-le-action="open-hr" data-decision="RECORDED" data-id="${row.id}" title="HR Ghi nhận công" class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors">${icon("fact_check", "text-[17px]")}</button>`,
      `<button type="button" data-le-action="open-hr" data-decision="INVALID_SUBMISSION" data-id="${row.id}" title="Đánh dấu không hợp lệ" class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-error/25 bg-error-container text-on-error-container hover:opacity-90 transition-colors">${icon("report_problem", "text-[17px]")}</button>`,
    );
  }

  return `<div class="inline-flex items-center justify-end gap-1.5">${buttons.join("")}</div>`;
};

const getVisibleRows = () => {
  if (state.tab === "my") return state.my;
  if (state.tab === "approve") return state.approval;
  if (state.tab === "hr") {
    if (state.hrFilter === "PENDING_HR") return state.hr.filter((r) => r.hr_status === "PENDING_HR");
    if (state.hrFilter === "RECORDED") return state.hr.filter((r) => r.hr_status === "RECORDED");
    if (state.hrFilter === "INVALID_SUBMISSION") return state.hr.filter((r) => r.hr_status === "INVALID_SUBMISSION");
    if (state.hrFilter === "ESCALATED") {
      return state.hr.filter((r) =>
        ["LEVEL_2_ESCALATED", "LEVEL_3_DISCIPLINARY"].includes(r.escalation_level),
      );
    }
    return state.hr;
  }
  return [];
};

const renderContent = () => {
  const box = document.getElementById("leTableArea");
  if (!box) return;

  if (!state.access?.tabs?.length) {
    box.innerHTML = `
      <div class="rounded-2xl border border-outline-variant/70 bg-white p-8 text-center shadow-sm">
        <span class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">${icon("verified_user", "text-[26px]")}</span>
        <h3 class="mt-3 text-base font-bold text-on-surface">Miễn trừ giải trình đi muộn cá nhân</h3>
        <p class="mt-1 text-sm text-on-surface-variant">Theo quy chế v1.3, giải trình đi muộn chỉ áp dụng cho Nhân viên (EMPLOYEE). Cấp quản lý trở lên không cần nộp giải trình cá nhân.</p>
      </div>`;
    return;
  }

  const hrFilterBar =
    state.tab === "hr"
      ? `<div class="flex flex-wrap items-center gap-1.5 border-b border-outline-variant/60 px-5 py-3 bg-surface-container-low/50">
          ${[
            ["ALL", "Tất cả"],
            ["PENDING_HR", "Chờ HR ghi nhận"],
            ["RECORDED", "Đã ghi nhận"],
            ["INVALID_SUBMISSION", "Không hợp lệ"],
            ["ESCALATED", "Leo thang Cấp 2-3"],
          ]
            .map(
              ([val, label]) =>
                `<button type="button" data-le-action="hr-filter" data-value="${val}" class="rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  state.hrFilter === val
                    ? "border-primary bg-primary text-on-primary"
                    : "border-outline-variant bg-white text-on-surface-variant hover:bg-surface-container"
                }">${label}</button>`,
            )
            .join("")}
        </div>`
      : "";

  if (state.loading) {
    box.innerHTML = `
      <div class="rounded-2xl border border-outline-variant/70 bg-white p-10 text-center text-sm text-on-surface-variant shadow-sm">
        Đang tải dữ liệu giải trình đi muộn...
      </div>`;
    return;
  }

  const rows = getVisibleRows();
  const showEmployeeCol = state.tab !== "my";

  if (!rows.length) {
    const emptyText =
      state.tab === "my"
        ? `Không có bản ghi đi muộn nào cần giải trình trong tháng ${state.month}.`
        : state.tab === "approve"
          ? "Hiện không có đơn giải trình nào đang chờ bạn duyệt."
          : "Không có đơn giải trình nào khớp bộ lọc trong tháng này.";
    box.innerHTML = `
      <div class="rounded-2xl border border-outline-variant/70 bg-white shadow-sm overflow-hidden">
        ${hrFilterBar}
        <div class="p-10 text-center">
          <span class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-container text-outline">${icon("event_available", "text-[26px]")}</span>
          <p class="mt-3 text-sm font-medium text-on-surface">${escapeHtml(emptyText)}</p>
        </div>
      </div>`;
    return;
  }

  box.innerHTML = `
    <div class="rounded-2xl border border-outline-variant/70 bg-white shadow-sm overflow-hidden">
      ${hrFilterBar}
      <div class="overflow-x-auto">
        <table class="w-full min-w-[820px] border-collapse text-left text-sm">
          <thead>
            <tr class="border-b border-outline-variant/70 bg-surface-container-low/70 text-xs uppercase tracking-wider text-on-surface-variant">
              ${showEmployeeCol ? '<th class="px-4 py-3 font-semibold">Nhân viên</th>' : ""}
              <th class="px-4 py-3 font-semibold">Ngày &amp; Giờ vào</th>
              <th class="px-3 py-3 text-right font-semibold">Đi muộn</th>
              <th class="px-3 py-3 font-semibold">Trạng thái nộp</th>
              <th class="px-3 py-3 font-semibold">Duyệt &amp; HR</th>
              <th class="px-3 py-3 font-semibold">Leo thang</th>
              <th class="px-4 py-3 text-right font-semibold">Thao tác</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-outline-variant/50">
            ${rows
              .map((row) => {
                const isDelegated =
                  state.tab === "approve" &&
                  row.delegated_approver_id &&
                  Number(row.delegated_approver_id) === Number(state.user?.employee_id);
                const deadline =
                  row.submission_status === "PENDING_SUBMIT"
                    ? countdownInfo(row.submit_deadline_at)
                    : null;
                return `
                  <tr class="hover:bg-surface-container-low/60 transition-colors">
                    ${
                      showEmployeeCol
                        ? `<td class="px-4 py-3">
                            <div class="font-semibold text-on-surface">${escapeHtml(row.full_name || `NV #${row.employee_id}`)}</div>
                            <div class="text-xs text-on-surface-variant flex items-center gap-1.5">
                              <span>${escapeHtml(row.employee_code || `#${row.employee_id}`)}</span>
                              ${row.department_name ? `<span>· ${escapeHtml(row.department_name)}</span>` : ""}
                              ${isDelegated ? '<span class="rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">Ủy quyền</span>' : ""}
                            </div>
                          </td>`
                        : ""
                    }
                    <td class="px-4 py-3">
                      <div class="font-semibold text-on-surface tabular-nums">${escapeHtml(formatDate(row.work_date))}</div>
                      <div class="text-xs text-on-surface-variant tabular-nums">
                        Vào ${escapeHtml(formatTime(row.actual_arrival_time || row.check_in))} (Ca ${escapeHtml(formatTime(row.scheduled_start_time))})
                      </div>
                    </td>
                    <td class="px-3 py-3 text-right">
                      <span class="inline-flex rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-bold tabular-nums text-amber-800">${Number(row.late_minutes || 0)} phút</span>
                    </td>
                    <td class="px-3 py-3">
                      <div class="flex flex-col gap-1 items-start">
                        ${badge(SUBMISSION_BADGE, row.submission_status)}
                        ${
                          deadline
                            ? `<span class="text-[11px] tabular-nums ${deadline.cls}" data-le-deadline="${escapeHtml(row.submit_deadline_at)}">${escapeHtml(deadline.text)}</span>`
                            : row.submitted_at
                              ? `<span class="text-[11px] text-outline tabular-nums">${escapeHtml(formatDateTime(row.submitted_at))}</span>`
                              : ""
                        }
                      </div>
                    </td>
                    <td class="px-3 py-3">
                      <div class="flex flex-wrap gap-1">
                        ${badge(APPROVAL_BADGE, row.approval_status)}
                        ${badge(HR_BADGE, row.hr_status)}
                      </div>
                    </td>
                    <td class="px-3 py-3">
                      ${badge(ESCALATION_BADGE, row.escalation_level || "NONE")}
                    </td>
                    <td class="px-4 py-3 text-right whitespace-nowrap">
                      ${renderRowActions(row)}
                    </td>
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
};

const closeModal = () => {
  const overlay = document.getElementById("leModalOverlay");
  if (overlay) {
    overlay.innerHTML = "";
    overlay.classList.add("hidden");
    overlay.classList.remove("flex");
  }
};

const openModal = (title, bodyHtml, subtitle = "") => {
  const overlay = document.getElementById("leModalOverlay");
  if (!overlay) return;
  overlay.innerHTML = `
    <div class="w-full max-w-xl rounded-2xl border border-outline-variant bg-white shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
      <div class="flex items-start justify-between gap-3 border-b border-outline-variant/60 px-5 py-4 bg-surface-container-low/50">
        <div>
          <h3 class="text-base font-bold text-on-surface">${escapeHtml(title)}</h3>
          ${subtitle ? `<p class="mt-0.5 text-xs text-on-surface-variant">${escapeHtml(subtitle)}</p>` : ""}
        </div>
        <button type="button" data-le-action="close-modal" class="h-8 w-8 rounded-lg text-on-surface-variant hover:bg-surface-container-high flex items-center justify-center">
          ${icon("close", "text-[20px]")}
        </button>
      </div>
      <div class="p-5 overflow-y-auto text-sm text-on-surface">${bodyHtml}</div>
    </div>
  `;
  overlay.classList.remove("hidden");
  overlay.classList.add("flex");
};

const openDetailModal = (row) => {
  const infoRow = (label, val) => `
    <div class="flex justify-between gap-4 py-1.5 border-b border-outline-variant/40 text-xs">
      <span class="text-on-surface-variant">${escapeHtml(label)}</span>
      <span class="font-medium text-on-surface text-right">${val}</span>
    </div>`;
  openModal(
    `Chi tiết giải trình #${row.id}`,
    `
      <div class="space-y-4">
        <div>
          ${infoRow("Nhân viên", escapeHtml(row.full_name || `#${row.employee_id}`))}
          ${infoRow("Ngày làm việc", escapeHtml(formatDate(row.work_date)))}
          ${infoRow("Giờ ca / Giờ vào thực tế", `${escapeHtml(formatTime(row.scheduled_start_time))} / ${escapeHtml(formatTime(row.actual_arrival_time || row.check_in))}`)}
          ${infoRow("Số phút đi muộn", `<strong class="text-amber-700">${Number(row.late_minutes || 0)} phút</strong>`)}
          ${infoRow("Trạng thái nộp", badge(SUBMISSION_BADGE, row.submission_status))}
          ${infoRow("Trạng thái duyệt", badge(APPROVAL_BADGE, row.approval_status))}
          ${infoRow("HR ghi nhận", badge(HR_BADGE, row.hr_status))}
          ${infoRow("Mức leo thang", badge(ESCALATION_BADGE, row.escalation_level || "NONE"))}
          ${infoRow("Loại lý do", escapeHtml(REASON_LABELS[row.reason_category] || "Chưa nộp"))}
          ${infoRow("Báo trước", row.pre_notified ? `Có (${escapeHtml(formatDateTime(row.pre_notified_at))})` : "Không")}
        </div>
        ${
          row.reason_detail
            ? `<div class="rounded-xl border border-outline-variant/60 bg-surface-container-low p-3 text-xs">
                <p class="font-semibold text-on-surface-variant mb-1">Nội dung giải trình</p>
                <p class="text-on-surface whitespace-pre-wrap">${escapeHtml(row.reason_detail)}</p>
              </div>`
            : ""
        }
        ${
          row.evidence_url
            ? `<div class="text-xs"><a href="${escapeHtml(row.evidence_url)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline">${icon("attachment", "text-[16px]")} Xem ảnh minh chứng đính kèm</a></div>`
            : ""
        }
        ${
          row.approver_note
            ? `<div class="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs"><p class="font-semibold text-primary mb-1">Ghi chú người duyệt</p><p>${escapeHtml(row.approver_note)}</p></div>`
            : ""
        }
        ${
          row.hr_note
            ? `<div class="rounded-xl border border-outline-variant/60 bg-surface-container-low p-3 text-xs"><p class="font-semibold text-on-surface-variant mb-1">Ghi chú HR</p><p>${escapeHtml(row.hr_note)}</p></div>`
            : ""
        }
        <div class="flex justify-end pt-2">
          <button type="button" data-le-action="close-modal" class="rounded-xl border border-outline-variant px-4 py-2 text-xs font-semibold hover:bg-surface-container">Đóng</button>
        </div>
      </div>
    `,
    `Ngày ${formatDate(row.work_date)} · Đi muộn ${Number(row.late_minutes || 0)} phút`,
  );
};

const openSubmitModal = (row) => {
  openModal(
    "Nộp giải trình đi muộn",
    `
      <form data-le-form="submit" data-id="${row.id}" class="space-y-3.5 text-xs">
        <div class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-900">
          Ngày <strong>${escapeHtml(formatDate(row.work_date))}</strong> · Đi muộn <strong>${Number(row.late_minutes || 0)} phút</strong> · Hạn nộp: <strong>${escapeHtml(formatDateTime(row.submit_deadline_at))}</strong>
        </div>
        <div>
          <label class="block font-semibold text-on-surface mb-1">Phân loại lý do</label>
          <select name="reason_category" required class="w-full h-10 rounded-xl border border-outline-variant bg-white px-3 text-sm text-on-surface">
            <option value="LEGITIMATE">Lý do chính đáng (bất khả kháng / công vụ / kẹt xe nghiêm trọng)</option>
            <option value="PERSONAL_ROUTINE">Lý do cá nhân thường nhật</option>
          </select>
        </div>
        <div>
          <label class="block font-semibold text-on-surface mb-1">Diễn giải chi tiết (tối thiểu 10 ký tự)</label>
          <textarea name="reason_detail" rows="3" required minlength="10" placeholder="Trình bày cụ thể nguyên nhân đi muộn..." class="w-full rounded-xl border border-outline-variant bg-white p-3 text-sm text-on-surface"></textarea>
        </div>
        <div class="flex flex-wrap items-center gap-4">
          <label class="inline-flex items-center gap-2 font-medium text-on-surface cursor-pointer">
            <input type="checkbox" name="pre_notified" class="h-4 w-4 accent-primary" />
            Đã chủ động báo trước cho quản lý
          </label>
          <input type="datetime-local" name="pre_notified_at" class="h-9 rounded-xl border border-outline-variant bg-white px-2.5 text-xs text-on-surface" />
        </div>
        <div>
          <label class="block font-semibold text-on-surface mb-1">Ảnh minh chứng (tùy chọn, tối đa 5MB)</label>
          <input type="file" name="evidence" accept="image/*" class="block w-full text-xs text-on-surface-variant file:mr-3 file:rounded-lg file:border file:border-outline-variant file:bg-surface-container-low file:px-3 file:py-1.5 file:text-xs file:font-semibold hover:file:bg-surface-container" />
        </div>
        <div class="flex justify-end gap-2 pt-3 border-t border-outline-variant/60">
          <button type="button" data-le-action="close-modal" class="rounded-xl border border-outline-variant px-4 py-2 text-xs font-semibold hover:bg-surface-container">Hủy</button>
          <button type="submit" class="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-on-primary hover:bg-primary-container">Gửi giải trình</button>
        </div>
      </form>
    `,
    `Đơn #${row.id}`,
  );
};

const openApproveModal = (row, decision) => {
  const isReject = decision === "REJECTED";
  openModal(
    isReject ? "Từ chối giải trình đi muộn" : "Duyệt giải trình đi muộn",
    `
      <form data-le-form="approve" data-id="${row.id}" data-decision="${decision}" class="space-y-3.5 text-xs">
        <div class="rounded-xl border border-outline-variant/60 bg-surface-container-low p-3 space-y-1">
          <p><strong>${escapeHtml(row.full_name || `#${row.employee_id}`)}</strong> · Ngày ${escapeHtml(formatDate(row.work_date))} · Muộn ${Number(row.late_minutes || 0)} phút</p>
          <p class="text-on-surface-variant">Lý do: ${escapeHtml(row.reason_detail || "—")}</p>
        </div>
        <div>
          <label class="block font-semibold text-on-surface mb-1">${isReject ? "Lý do từ chối (bắt buộc ≥ 5 ký tự)" : "Ghi chú duyệt (tùy chọn)"}</label>
          <textarea name="approver_note" rows="3" ${isReject ? "required minlength=\"5\"" : ""} placeholder="${isReject ? "Nhập lý do từ chối..." : "Nhập ghi chú nếu có..."}" class="w-full rounded-xl border border-outline-variant bg-white p-3 text-sm text-on-surface"></textarea>
        </div>
        <div class="flex justify-end gap-2 pt-3 border-t border-outline-variant/60">
          <button type="button" data-le-action="close-modal" class="rounded-xl border border-outline-variant px-4 py-2 text-xs font-semibold hover:bg-surface-container">Hủy</button>
          <button type="submit" class="rounded-xl px-4 py-2 text-xs font-semibold text-white ${isReject ? "bg-error hover:opacity-90" : "bg-emerald-600 hover:bg-emerald-700"}">${isReject ? "Xác nhận từ chối" : "Xác nhận duyệt"}</button>
        </div>
      </form>
    `,
    `Đơn #${row.id}`,
  );
};

const openHrModal = (row, decision) => {
  const isInvalid = decision === "INVALID_SUBMISSION";
  openModal(
    isInvalid ? "HR đánh dấu hồ sơ không hợp lệ" : "HR xác nhận & ghi nhận công",
    `
      <form data-le-form="hr" data-id="${row.id}" data-decision="${decision}" class="space-y-3.5 text-xs">
        <div class="rounded-xl border border-outline-variant/60 bg-surface-container-low p-3 space-y-1">
          <p><strong>${escapeHtml(row.full_name || `#${row.employee_id}`)}</strong> · Ngày ${escapeHtml(formatDate(row.work_date))} · Muộn ${Number(row.late_minutes || 0)} phút</p>
          <p class="text-on-surface-variant">Kết quả quản lý: ${escapeHtml(APPROVAL_BADGE[row.approval_status]?.label || row.approval_status)}</p>
        </div>
        <div>
          <label class="block font-semibold text-on-surface mb-1">Ghi chú HR</label>
          <textarea name="hr_note" rows="3" placeholder="Nhập ghi chú ghi nhận công / lý do không hợp lệ..." class="w-full rounded-xl border border-outline-variant bg-white p-3 text-sm text-on-surface"></textarea>
        </div>
        <div class="flex justify-end gap-2 pt-3 border-t border-outline-variant/60">
          <button type="button" data-le-action="close-modal" class="rounded-xl border border-outline-variant px-4 py-2 text-xs font-semibold hover:bg-surface-container">Hủy</button>
          <button type="submit" class="rounded-xl px-4 py-2 text-xs font-semibold text-white ${isInvalid ? "bg-error hover:opacity-90" : "bg-primary hover:bg-primary-container"}">${isInvalid ? "Đánh dấu không hợp lệ" : "Ghi nhận công"}</button>
        </div>
      </form>
    `,
    `Đơn #${row.id}`,
  );
};

const openPolicyModal = () => {
  const r = state.rules || DEFAULT_RULES;
  const esc = r.late_escalation || DEFAULT_RULES.late_escalation;
  const row = (k, v) => `<div class="flex justify-between py-2 border-b border-outline-variant/40 text-xs"><span class="text-on-surface-variant">${k}</span><strong class="text-on-surface tabular-nums">${v}</strong></div>`;
  openModal(
    "Quy chế Giải trình đi muộn (v1.3)",
    `
      <div class="space-y-3">
        <div class="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-primary">
          Áp dụng riêng cho <strong>Nhân viên (EMPLOYEE)</strong>. Cấp Quản lý trở lên được miễn trừ hoàn toàn hook ân hạn, đơn giải trình và tiền phạt đi muộn.
        </div>
        <div>
          ${row("Ngưỡng ân hạn mỗi lần đi muộn", `≤ ${r.grace_late_minutes} phút`)}
          ${row("Hạn mức lượt ân hạn / tháng", `${r.grace_late_monthly_quota} lần`)}
          ${row("Hạn nộp giải trình sau khi check-in", `${r.late_explain_deadline_hours} giờ`)}
          ${row("SLA nhắc duyệt (Quản lý)", `${r.late_approval_reminder_hours} giờ`)}
          ${row("SLA leo thang duyệt cấp trên", `${r.late_approval_escalate_hours} giờ`)}
          ${row("Ngưỡng Cấp 1 (Nhắc nhở)", `${esc.warning_min_count} lần vi phạm/tháng`)}
          ${row("Ngưỡng Cấp 2 (Leo thang)", `${esc.escalation_min_count} lần vi phạm/tháng`)}
          ${row("Ngưỡng Cấp 3 (Kỷ luật)", `${esc.disciplinary_min_count} lần/tháng hoặc ${esc.consecutive_days_limit} ngày liên tiếp`)}
        </div>
        <div class="flex justify-end pt-2">
          <button type="button" data-le-action="close-modal" class="rounded-xl border border-outline-variant px-4 py-2 text-xs font-semibold hover:bg-surface-container">Đóng</button>
        </div>
      </div>
    `,
    "Tham số đọc trực tiếp từ attendance_policies.rules_json",
  );
};

const openDelegationModal = async () => {
  let candidates = [];
  try {
    const data = unwrap(await api.get(`${DELEGATION_BASE}/candidates`));
    candidates = Array.isArray(data) ? data : [];
  } catch {
    candidates = [];
  }
  await loadDelegations();

  const createdList = (state.delegations.created || []).length
    ? state.delegations.created
        .map(
          (d) => `
          <div class="flex items-center justify-between gap-2 rounded-xl border border-outline-variant/60 bg-surface-container-low p-2.5 text-xs">
            <div>
              <p class="font-semibold text-on-surface">${escapeHtml(d.delegate_name || `NV #${d.delegate_id}`)}</p>
              <p class="text-[11px] text-on-surface-variant">${escapeHtml(formatDateTime(d.start_at))} → ${escapeHtml(formatDateTime(d.end_at))}</p>
            </div>
            ${
              Number(d.is_active)
                ? `<button type="button" data-le-action="revoke-delegation" data-id="${d.id}" class="rounded-lg border border-error/30 bg-error-container px-2.5 py-1 text-[11px] font-semibold text-on-error-container hover:opacity-90">Thu hồi</button>`
                : '<span class="text-[11px] text-outline">Đã thu hồi</span>'
            }
          </div>`,
        )
        .join("")
    : '<p class="text-xs text-outline">Chưa có ủy quyền nào được tạo.</p>';

  openModal(
    "Ủy quyền duyệt thay",
    `
      <div class="space-y-4 text-xs">
        <form data-le-form="delegation" class="space-y-3 rounded-xl border border-outline-variant/60 bg-surface-container-low/50 p-3.5">
          <p class="font-bold text-on-surface">Tạo ủy quyền mới</p>
          <div>
            <label class="block font-medium text-on-surface-variant mb-1">Người được ủy quyền</label>
            <select name="delegate_id" required class="w-full h-9 rounded-xl border border-outline-variant bg-white px-3 text-xs text-on-surface">
              <option value="">— Chọn nhân sự —</option>
              ${candidates.map((c) => `<option value="${c.id}">${escapeHtml(c.full_name)} (${escapeHtml(c.employee_code || `#${c.id}`)})</option>`).join("")}
            </select>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label class="block font-medium text-on-surface-variant mb-1">Từ thời điểm</label>
              <input type="datetime-local" name="start_at" required class="w-full h-9 rounded-xl border border-outline-variant bg-white px-2.5 text-xs" />
            </div>
            <div>
              <label class="block font-medium text-on-surface-variant mb-1">Đến thời điểm</label>
              <input type="datetime-local" name="end_at" required class="w-full h-9 rounded-xl border border-outline-variant bg-white px-2.5 text-xs" />
            </div>
          </div>
          <input type="hidden" name="scope" value="LATE_EXPLANATION" />
          <div>
            <label class="block font-medium text-on-surface-variant mb-1">Lý do ủy quyền</label>
            <input type="text" name="reason" placeholder="VD: Đi công tác / nghỉ phép" class="w-full h-9 rounded-xl border border-outline-variant bg-white px-3 text-xs" />
          </div>
          <div class="flex justify-end">
            <button type="submit" class="rounded-xl bg-primary px-4 py-2 font-semibold text-on-primary hover:bg-primary-container">Lưu ủy quyền</button>
          </div>
        </form>

        <div class="space-y-2">
          <p class="font-bold text-on-surface">Ủy quyền bạn đã tạo</p>
          ${createdList}
        </div>
      </div>
    `,
    "Ủy quyền duyệt đơn giải trình đi muộn trong khoảng thời gian xác định",
  );
};

const renderShell = () => {
  const access = state.access;
  state.root.innerHTML = `
    <section id="lateExplainWorkspace" class="flex flex-col gap-4 bg-surface text-on-surface pb-8">
      <!-- Page Header -->
      <div class="rounded-2xl border border-outline-variant/70 bg-white p-5 shadow-sm">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <a href="#/trang-chu" class="text-xs text-primary hover:underline">Trang chủ / Giải trình đi muộn</a>
            <div class="mt-1 flex flex-wrap items-center gap-2">
              <h1 class="text-xl font-bold text-on-surface">Giải trình đi muộn &amp; Ân hạn</h1>
              <span class="rounded-full bg-primary-fixed px-2.5 py-0.5 text-[11px] font-semibold text-on-primary-fixed">Quy chế v1.3</span>
            </div>
            <p class="mt-1 text-xs text-on-surface-variant">
              ${
                access.isEmployeeRole
                  ? "Theo dõi lượt ân hạn đi muộn, nộp giải trình đúng hạn trong 24 giờ và xem trạng thái phê duyệt."
                  : "Duyệt giải trình đi muộn của nhân viên, theo dõi SLA 24h/48h và ghi nhận công theo quy chế."
              }
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            ${
              access.canDelegate
                ? `<button type="button" data-le-action="open-delegation" class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-outline-variant bg-white px-3 text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors">${icon("supervisor_account", "text-[17px]")} Ủy quyền</button>`
                : ""
            }
            ${
              access.canConfigPolicy
                ? `<button type="button" data-le-action="open-policy" class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-outline-variant bg-white px-3 text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors">${icon("tune", "text-[17px]")} Quy chế</button>`
                : ""
            }
            <a href="#/lich-su-cham-cong" class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-outline-variant bg-white px-3 text-xs font-semibold text-on-surface hover:bg-surface-container transition-colors">${icon("calendar_month", "text-[17px]")} Lịch sử công</a>
          </div>
        </div>
      </div>

      <!-- KPI Cards -->
      <div id="leKpiGrid" class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"></div>

      <!-- Filter & Tabs Bar -->
      <div class="rounded-2xl border border-outline-variant/70 bg-white p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div id="leTabs" class="flex flex-wrap items-center gap-2"></div>
        <div class="flex flex-wrap items-center gap-2 ml-auto">
          <label class="inline-flex items-center gap-2 text-xs text-on-surface-variant">
            <span>Kỳ tháng</span>
            <input id="leMonth" type="month" value="${escapeHtml(state.month)}" class="h-9 rounded-xl border border-outline-variant bg-white px-3 text-sm text-on-surface tabular-nums" />
          </label>
          <button type="button" data-le-action="refresh" class="inline-flex h-9 items-center gap-1 rounded-xl bg-surface-container px-3 text-xs font-semibold text-on-surface hover:bg-surface-container-high transition-colors">
            ${icon("refresh", "text-[16px]")} Tải lại
          </button>
        </div>
      </div>

      <!-- Main Table -->
      <div id="leTableArea"></div>

      <!-- Modal Overlay -->
      <div id="leModalOverlay" class="hidden fixed inset-0 z-[240] items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"></div>
    </section>
  `;
};

const reloadAll = async () => {
  await Promise.all([loadRules(), loadDelegations()]);
  state.access = buildLateExplainAccess(state.user, {
    hasActiveDelegation: activeReceivedDelegation(),
  });
  if (!state.access.tabs.some((t) => t.id === state.tab)) {
    state.tab = state.access.defaultTab;
  }
  await loadCounts();
  await loadActiveTabData();
};

const handleClick = (event) => {
  const overlay = document.getElementById("leModalOverlay");
  if (overlay && event.target === overlay) {
    closeModal();
    return;
  }

  const btn = event.target.closest("[data-le-action]");
  if (!btn) return;
  const action = btn.dataset.leAction;

  if (action === "close-modal") {
    closeModal();
    return;
  }
  if (action === "tab") {
    const next = btn.dataset.tab;
    if (next && next !== state.tab) {
      state.tab = next;
      renderTabBar();
      void loadActiveTabData();
    }
    return;
  }
  if (action === "hr-filter") {
    state.hrFilter = btn.dataset.value || "ALL";
    renderContent();
    return;
  }
  if (action === "refresh") {
    void reloadAll();
    return;
  }
  if (action === "open-policy") {
    openPolicyModal();
    return;
  }
  if (action === "open-delegation") {
    void openDelegationModal();
    return;
  }
  if (action === "revoke-delegation") {
    const id = btn.dataset.id;
    if (!id) return;
    void api
      .patch(`${DELEGATION_BASE}/${id}/revoke`)
      .then(() => {
        showToast("Đã thu hồi ủy quyền", "success");
        return openDelegationModal();
      })
      .catch((error) => showToast(errorMessage(error), "error"));
    return;
  }

  const row = findRow(btn.dataset.id);
  if (!row) return;
  if (action === "detail") openDetailModal(row);
  if (action === "open-submit") openSubmitModal(row);
  if (action === "open-approve") openApproveModal(row, btn.dataset.decision);
  if (action === "open-hr") openHrModal(row, btn.dataset.decision);
};

const handleChange = (event) => {
  if (event.target.id === "leMonth") {
    state.month = event.target.value || currentMonth();
    void reloadAll();
  }
};

const handleSubmit = async (event) => {
  const form = event.target.closest("[data-le-form]");
  if (!form) return;
  event.preventDefault();
  const kind = form.dataset.leForm;
  const formData = new FormData(form);
  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;

  try {
    if (kind === "submit") {
      const row = findRow(form.dataset.id);
      if (!row || !state.access.canSubmitRow(row)) return;
      const reasonDetail = String(formData.get("reason_detail") || "").trim();
      if (reasonDetail.length < 10) {
        throw new Error("Diễn giải lý do phải tối thiểu 10 ký tự.");
      }
      let evidenceUrl = row.evidence_url || null;
      const file = formData.get("evidence");
      if (file && typeof file === "object" && file.size > 0) {
        const upload = new FormData();
        upload.append("evidence", file);
        const uploaded = unwrap(await api.post(`${BASE}/evidence`, upload));
        evidenceUrl = uploaded?.evidence_url || null;
      }
      await api.post(`${BASE}/${row.id}/submit`, {
        reason_category: formData.get("reason_category"),
        reason_detail: reasonDetail,
        evidence_url: evidenceUrl,
        pre_notified: formData.get("pre_notified") === "on",
        pre_notified_at: formData.get("pre_notified_at")
          ? toIsoLocal(formData.get("pre_notified_at"))
          : null,
      });
      closeModal();
      showToast("Đã nộp giải trình đi muộn thành công", "success");
      await reloadAll();
      return;
    }

    if (kind === "approve") {
      const row = findRow(form.dataset.id);
      const decision = form.dataset.decision;
      if (!row || !state.access.canApproveRow(row)) return;
      const note = String(formData.get("approver_note") || "").trim();
      if (decision === "REJECTED" && note.length < 5) {
        throw new Error("Lý do từ chối phải tối thiểu 5 ký tự.");
      }
      await api.patch(`${BASE}/${row.id}/approve`, {
        decision,
        approver_note: note || null,
      });
      closeModal();
      showToast(
        decision === "REJECTED" ? "Đã từ chối giải trình" : "Đã duyệt giải trình",
        "success",
      );
      await reloadAll();
      return;
    }

    if (kind === "hr") {
      const row = findRow(form.dataset.id);
      const decision = form.dataset.decision;
      if (!row || !state.access.canHrVerifyRow(row)) return;
      await api.patch(`${BASE}/${row.id}/hr-verify`, {
        hr_status: decision,
        hr_note: String(formData.get("hr_note") || "").trim() || null,
      });
      closeModal();
      showToast(
        decision === "RECORDED" ? "HR đã ghi nhận công" : "Đã đánh dấu hồ sơ không hợp lệ",
        "success",
      );
      await reloadAll();
      return;
    }

    if (kind === "delegation") {
      const startAt = toIsoLocal(formData.get("start_at"));
      const endAt = toIsoLocal(formData.get("end_at"));
      if (!startAt || !endAt || new Date(endAt) <= new Date(startAt)) {
        throw new Error("Thời gian kết thúc phải sau thời gian bắt đầu.");
      }
      await api.post(`${DELEGATION_BASE}`, {
        delegate_id: Number(formData.get("delegate_id")),
        scope: formData.get("scope") || "LATE_EXPLANATION",
        start_at: startAt,
        end_at: endAt,
        reason: String(formData.get("reason") || "").trim(),
      });
      showToast("Đã tạo ủy quyền duyệt thay", "success");
      await openDelegationModal();
    }
  } catch (error) {
    showToast(errorMessage(error), "error");
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
};

const tickDeadlines = () => {
  if (!document.getElementById("lateExplainWorkspace")) {
    if (state.tick) {
      window.clearInterval(state.tick);
      state.tick = null;
    }
    return;
  }
  document.querySelectorAll("[data-le-deadline]").forEach((node) => {
    const info = countdownInfo(node.dataset.leDeadline);
    node.textContent = info.text;
    node.className = `text-[11px] tabular-nums ${info.cls}`;
  });
};

export async function initGiaiTrinhDiMuon(user) {
  if (state.tick) window.clearInterval(state.tick);
  state.tick = null;

  const root = document.getElementById("homeMain") || document.querySelector("main");
  if (!root) return;

  state.root = root;
  state.user = user || getCurrentUser();
  state.month = currentMonth();
  state.hrFilter = "ALL";
  state.my = [];
  state.approval = [];
  state.hr = [];
  state.counts = { approve: 0, hr: 0 };

  await Promise.all([loadRules(), loadDelegations()]);
  state.access = buildLateExplainAccess(state.user, {
    hasActiveDelegation: activeReceivedDelegation(),
  });
  state.tab = state.access.defaultTab;

  renderShell();
  renderHeaderStats();
  renderTabBar();

  root.onclick = handleClick;
  root.onchange = handleChange;
  root.onsubmit = (e) => void handleSubmit(e);

  await loadCounts();
  await loadActiveTabData();

  state.tick = window.setInterval(tickDeadlines, 30000);
}
