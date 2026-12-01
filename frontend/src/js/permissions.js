import api, { USER_KEY } from "../services/api.js";
import { getUiAccess } from "../utils/uiAccess.js";
import { setPreviewRole } from "../utils/rbac.js";

const MODULE_LABELS = {
  M00_SYSTEM: "Hệ thống & Tài khoản",
  M01_HR: "Hồ sơ & Hợp đồng",
  M02_ATTENDANCE: "Chấm công & Giải trình",
  M03_LEAVE: "Nghỉ phép",
  M04_INSURANCE: "Bảo hiểm & Chế độ",
  M05_P3_SALARY: "Lương hiệu quả P3",
  M06_PAYROLL: "Tiền lương & Thuế",
  M07_RECRUIT: "Tuyển dụng & Onboard",
  M08_TRAINING: "Đào tạo",
  M09_EVAL: "Đánh giá nhân viên",
  M10_ASSET: "Trang thiết bị & Tài sản",
  M11_ESS: "Không gian cá nhân (ESS)",
  M12_BI: "Báo cáo quản trị (BI)",
};

const ACTION_LABELS = {
  VIEW: "Xem",
  CREATE: "Tạo",
  UPDATE: "Cập nhật",
  APPROVE: "Duyệt",
  MANAGE: "Quản lý",
  LOCK: "Chốt",
  EXECUTE: "Thực thi",
};

const ACTION_TONES = {
  VIEW: "bg-slate-500/20 text-slate-200 border-slate-400/30",
  CREATE: "bg-sky-500/20 text-sky-300 border-sky-400/30",
  UPDATE: "bg-sky-500/20 text-sky-300 border-sky-400/30",
  APPROVE: "bg-emerald-500/20 text-emerald-300 border-emerald-400/30",
  MANAGE: "bg-violet-500/20 text-violet-300 border-violet-400/30",
  LOCK: "bg-rose-500/20 text-rose-300 border-rose-400/30",
  EXECUTE: "bg-rose-500/20 text-rose-300 border-rose-400/30",
};

const SCOPE_LABELS = {
  ALL: "Toàn công ty (ALL)",
  DEPARTMENT: "Phòng ban (DEPT)",
  SELF: "Bản thân (SELF)",
};

const AUDIT_ACTION_LABELS = {
  BATCH_UPDATE: { label: "Lưu hàng loạt", tone: "bg-sky-500/20 text-sky-300 border-sky-400/30" },
  UPDATE_PERMISSIONS: { label: "Sửa quyền", tone: "bg-violet-500/20 text-violet-300 border-violet-400/30" },
  UPDATE_SCOPE: { label: "Đổi Scope", tone: "bg-amber-500/20 text-amber-300 border-amber-400/30" },
  CLONE_ROLE: { label: "Nhân bản Role", tone: "bg-emerald-500/20 text-emerald-300 border-emerald-400/30" },
  DELETE_ROLE: { label: "Xóa Role", tone: "bg-rose-500/20 text-rose-300 border-rose-400/30" },
};

const icon = (name, className = "text-[18px]") =>
  `<span class="material-symbols-outlined ${className}" aria-hidden="true">${name}</span>`;

const state = {
  roles: [],
  modules: [],
  permissions: [],
  matrix: {},
  originalMatrix: {},
  draftMatrix: {},
  originalScopes: {},
  draftScopes: {},
  totals: { roles: 0, permissions: 0, assignments: 0 },
  search: "",
  moduleFilter: "ALL",
  actionFilter: "ALL",
  quickFilter: "ALL", // ALL | ENABLED | CHANGED
  collapsed: new Set(),
  activeTab: "matrix", // matrix | audit
  auditLogs: [],
  auditLoading: false,
  cloneModalOpen: false,
  loading: false,
};

const escapeHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const normalizeText = (value) =>
  String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

const unwrap = (response) => response?.data?.data ?? response?.data ?? {};

const getErrorMessage = (error) =>
  error?.response?.data?.message || error?.message || "Không thể kết nối máy chủ";

let toastTimer = null;

const showToast = (message, type = "success") => {
  document.getElementById("rbacToast")?.remove();
  window.clearTimeout(toastTimer);
  const toast = document.createElement("div");
  toast.id = "rbacToast";
  toast.className = `fixed bottom-20 right-5 z-[290] max-w-sm rounded-xl border px-4 py-3 text-xs font-medium shadow-2xl backdrop-blur-md ${type === "error"
    ? "border-rose-400/40 bg-rose-950/90 text-rose-100"
    : "border-emerald-400/40 bg-slate-900/95 text-emerald-100"
    }`;
  toast.textContent = message;
  document.body.appendChild(toast);
  toastTimer = window.setTimeout(() => toast.remove(), 3800);
};

const isLocked = (role) => Boolean(role?.is_locked) || role?.id === "SUPER_ADMIN";

const allPermissions = () => state.modules.flatMap((module) => module.permissions || []);

const getPermissionById = (id) =>
  allPermissions().find((permission) => String(permission.id) === String(id)) || null;

const getRoleScopeConflicts = (roleId) => {
  if (state.draftScopes[roleId] !== "SELF") return [];
  const grantedIds = state.draftMatrix[roleId] || [];
  return grantedIds
    .map((id) => getPermissionById(id))
    .filter((perm) => perm && !perm.is_ess);
};

const countChanges = () => {
  let permissions = 0;
  const changedRoles = new Set();
  const changedCells = new Set();
  const changedPermissionIds = new Set();
  const permissionIds = new Set(allPermissions().map((permission) => permission.id));

  state.roles.forEach((role) => {
    if (isLocked(role)) return;
    const original = new Set(state.originalMatrix[role.id] || []);
    const draft = new Set(state.draftMatrix[role.id] || []);

    permissionIds.forEach((permissionId) => {
      if (original.has(permissionId) !== draft.has(permissionId)) {
        permissions += 1;
        changedRoles.add(role.id);
        changedCells.add(`${role.id}:${permissionId}`);
        changedPermissionIds.add(permissionId);
      }
    });

    if (state.originalScopes[role.id] !== state.draftScopes[role.id]) {
      changedRoles.add(role.id);
    }
  });

  const scopes = state.roles.filter(
    (role) =>
      !isLocked(role) && state.originalScopes[role.id] !== state.draftScopes[role.id],
  ).length;

  return {
    permissions,
    scopes,
    roles: changedRoles.size,
    total: permissions + scopes,
    changedCells,
    changedPermissionIds,
  };
};

const visibleModules = () => {
  const query = normalizeText(state.search.trim());
  const changes = countChanges();

  return state.modules
    .filter((module) => state.moduleFilter === "ALL" || module.module_code === state.moduleFilter)
    .map((module) => ({
      ...module,
      permissions: (module.permissions || []).filter((permission) => {
        if (state.actionFilter !== "ALL" && permission.action !== state.actionFilter) {
          return false;
        }
        if (state.quickFilter === "ENABLED") {
          const enabledAnywhere = state.roles.some(
            (role) => !isLocked(role) && (state.draftMatrix[role.id] || []).includes(permission.id),
          );
          if (!enabledAnywhere) return false;
        }
        if (state.quickFilter === "CHANGED") {
          if (!changes.changedPermissionIds.has(permission.id)) return false;
        }
        if (!query) return true;
        return normalizeText(
          `${permission.id} ${permission.permission_code} ${permission.name} ${permission.action} ${module.module_code} ${module.module_label}`,
        ).includes(query);
      }),
    }))
    .filter((module) => module.permissions.length > 0);
};

const setPermission = (roleId, permissionId, enabled) => {
  const role = state.roles.find((item) => item.id === roleId);
  if (!role || isLocked(role)) return;
  const draft = new Set(state.draftMatrix[roleId] || []);
  if (enabled) draft.add(permissionId);
  else draft.delete(permissionId);
  state.draftMatrix[roleId] = [...draft];
};

const setModulePermissions = (roleId, permissions, enabled) => {
  const role = state.roles.find((item) => item.id === roleId);
  if (!role || isLocked(role)) return;
  const draft = new Set(state.draftMatrix[roleId] || []);
  permissions.forEach((permission) => {
    if (enabled) draft.add(permission.id);
    else draft.delete(permission.id);
  });
  state.draftMatrix[roleId] = [...draft];
};

const toggleRoleViewColumn = (roleId) => {
  const role = state.roles.find((item) => item.id === roleId);
  if (!role || isLocked(role)) return;
  const viewPerms = visibleModules()
    .flatMap((module) => module.permissions)
    .filter((permission) => permission.action === "VIEW");
  if (!viewPerms.length) return;
  const draft = new Set(state.draftMatrix[roleId] || []);
  const allChecked = viewPerms.every((perm) => draft.has(perm.id));
  viewPerms.forEach((perm) => {
    if (allChecked) draft.delete(perm.id);
    else draft.add(perm.id);
  });
  state.draftMatrix[roleId] = [...draft];
  refreshDraftUi();
};

const startPreviewRole = (roleId) => {
  const role = state.roles.find((item) => item.id === roleId);
  if (!role) return;
  const grantedIds = new Set(state.draftMatrix[roleId] || role.permission_ids || []);
  const permCodes = allPermissions()
    .filter((perm) => grantedIds.has(perm.id))
    .map((perm) => perm.permission_code);
  const scope = state.draftScopes[roleId] || role.data_scope || "SELF";

  setPreviewRole(
    {
      role_id: role.id,
      role_name: role.name,
      data_scope: scope,
      permissions: permCodes,
    },
    { dispatch: false },
  );
  showToast(`Đang xem thử giao diện dưới góc nhìn vai trò ${role.name}`);
  window.location.hash = "#/trang-chu";
};

const styles = `
  <style>
    .rbac-dark {
      background: radial-gradient(circle at top right, rgba(30, 58, 138, 0.25), transparent 45%),
                  linear-gradient(180deg, #0b1120 0%, #0f172a 100%);
      color: #e2e8f0;
    }
    .rbac-glass {
      background: rgba(15, 23, 42, 0.72);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.1);
    }
    .rbac-icon-btn {
      position: relative;
      width: 2rem;
      height: 2rem;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 0.5rem;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(30, 41, 59, 0.7);
      color: #cbd5e1;
      transition: all 0.15s ease;
    }
    .rbac-icon-btn:hover {
      background: rgba(51, 65, 85, 0.9);
      color: #ffffff;
      border-color: rgba(148, 163, 184, 0.4);
    }
    .rbac-tip[data-tip] { position: relative; }
    .rbac-tip[data-tip]::after {
      content: attr(data-tip);
      position: absolute;
      bottom: calc(100% + 6px);
      left: 50%;
      transform: translateX(-50%);
      background: #020617;
      color: #f8fafc;
      border: 1px solid rgba(255,255,255,0.15);
      font-size: 11px;
      font-weight: 500;
      padding: 4px 8px;
      border-radius: 6px;
      white-space: nowrap;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.12s ease;
      z-index: 60;
    }
    .rbac-tip[data-tip]:hover::after { opacity: 1; }
    .rbac-pill {
      border-radius: 9999px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      padding: 4px 11px;
      font-size: 11px;
      font-weight: 500;
      color: #cbd5e1;
      background: rgba(30, 41, 59, 0.6);
      transition: all 0.15s ease;
    }
    .rbac-pill:hover { background: rgba(51, 65, 85, 0.9); color: #fff; }
    .rbac-pill.active {
      border-color: #38bdf8;
      background: rgba(14, 165, 233, 0.22);
      color: #7dd3fc;
    }
    .rbac-matrix-table thead th {
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(2, 6, 23, 0.94);
      backdrop-filter: blur(12px);
    }
    .rbac-matrix-table thead th:first-child {
      left: 0;
      z-index: 30;
    }
    .rbac-matrix-table td:first-child {
      position: sticky;
      left: 0;
      z-index: 10;
      background: rgba(15, 23, 42, 0.96);
    }
    .rbac-matrix-table tr.rbac-module-row td:first-child {
      background: rgba(30, 41, 59, 0.96);
    }
    .rbac-check {
      width: 1rem;
      height: 1rem;
      accent-color: #38bdf8;
      cursor: pointer;
    }
    .rbac-scope-select {
      width: 100%;
      border-radius: 0.375rem;
      border: 1px solid rgba(255, 255, 255, 0.15);
      background: rgba(15, 23, 42, 0.9);
      color: #e2e8f0;
      font-size: 11px;
      padding: 4px 6px;
    }
  </style>
`;

const renderShell = () => {
  const main = document.querySelector("main");
  if (!main) return;

  bindTooltipEvents();
  hideTooltip();
  main.innerHTML = `
    <div id="rbacApp" class="rbac-dark -mx-space-lg -my-space-md min-h-[calc(100vh-100px)] p-4 md:p-6 flex flex-col gap-4">
      ${styles}

      <!-- Header -->
      <div class="rbac-glass rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-lg">
        <div class="flex items-center gap-3">
          <div class="w-11 h-11 rounded-xl bg-sky-500/20 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0">
            ${icon("admin_panel_settings", "text-[24px]")}
          </div>
          <div>
            <h1 class="text-lg font-bold text-white">Quản trị Phân quyền Động (RBAC &amp; Scope Matrix)</h1>
            <p class="text-xs text-slate-400">Tách bạch quyền Cá nhân (ESS) &amp; Quản trị (M01–M10) · Lưu hàng loạt · Đồng bộ realtime SSE.</p>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <div class="inline-flex rounded-lg border border-white/10 bg-slate-950/60 p-0.5">
            <button type="button" data-action="tab" data-value="matrix" class="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${state.activeTab === "matrix" ? "bg-sky-500/25 text-sky-200 border border-sky-400/30" : "text-slate-400 hover:text-white"}">
              ${icon("grid_view", "text-[16px]")} Ma trận quyền
            </button>
            <button type="button" data-action="tab" data-value="audit" class="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${state.activeTab === "audit" ? "bg-sky-500/25 text-sky-200 border border-sky-400/30" : "text-slate-400 hover:text-white"}">
              ${icon("history", "text-[16px]")} Lịch sử thay đổi
            </button>
          </div>
          <button type="button" data-action="open-clone" class="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 transition-colors">
            ${icon("content_copy", "text-[15px]")} Nhân bản vai trò
          </button>
          <button type="button" data-action="expand-all" data-tip="Mở rộng tất cả" class="rbac-icon-btn rbac-tip">${icon("unfold_more")}</button>
          <button type="button" data-action="collapse-all" data-tip="Thu gọn tất cả" class="rbac-icon-btn rbac-tip">${icon("unfold_less")}</button>
          <button type="button" data-action="reload" data-tip="Tải lại dữ liệu" class="rbac-icon-btn rbac-tip">${icon("refresh")}</button>
        </div>
      </div>

      <!-- KPI Strip -->
      <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div class="rbac-glass rounded-xl px-4 py-3 flex items-center gap-3">
          <span class="w-9 h-9 rounded-lg bg-sky-500/15 text-sky-300 flex items-center justify-center">${icon("group")}</span>
          <div><p class="text-[11px] text-slate-400">Vai trò</p><p id="rbacStatRoles" class="text-lg font-bold text-white tabular-nums">0</p></div>
        </div>
        <div class="rbac-glass rounded-xl px-4 py-3 flex items-center gap-3">
          <span class="w-9 h-9 rounded-lg bg-violet-500/15 text-violet-300 flex items-center justify-center">${icon("key")}</span>
          <div><p class="text-[11px] text-slate-400">Mã quyền</p><p id="rbacStatPermissions" class="text-lg font-bold text-white tabular-nums">0</p></div>
        </div>
        <div class="rbac-glass rounded-xl px-4 py-3 flex items-center gap-3">
          <span class="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-300 flex items-center justify-center">${icon("verified_user")}</span>
          <div><p class="text-[11px] text-slate-400">Lượt cấp quyền</p><p id="rbacStatAssignments" class="text-lg font-bold text-white tabular-nums">0</p></div>
        </div>
        <div class="rbac-glass rounded-xl px-4 py-3 flex items-center gap-3">
          <span class="w-9 h-9 rounded-lg bg-amber-500/15 text-amber-300 flex items-center justify-center">${icon("edit_note")}</span>
          <div><p class="text-[11px] text-slate-400">Thay đổi chưa lưu</p><p id="rbacStatChanges" class="text-lg font-bold text-amber-300 tabular-nums">0</p></div>
        </div>
      </div>

      <div id="rbacScopeWarningBanner"></div>

      <!-- Sticky Toolbar -->
      <div id="rbacToolbar" class="${state.activeTab === "matrix" ? "" : "hidden"} rbac-glass sticky top-0 z-30 rounded-xl p-3.5 shadow-lg space-y-3">
        <div class="flex flex-wrap items-center gap-2.5">
          <div class="relative flex-1 min-w-[220px]">
            <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">${icon("search", "text-[18px]")}</span>
            <input id="rbacSearch" type="text" value="${escapeHtml(state.search)}" placeholder="Tìm theo mã quyền (P31, ESS.PAYSLIP_VIEW), tên quyền hoặc phân hệ..." class="w-full h-9 pl-9 pr-3 rounded-lg border border-white/10 bg-slate-950/70 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60" />
          </div>
          <select id="rbacModuleFilter" class="h-9 rounded-lg border border-white/10 bg-slate-950/70 px-3 text-xs text-slate-200 focus:outline-none focus:border-sky-400/60">
            <option value="ALL">Tất cả phân hệ</option>
            ${state.modules
      .map(
        (module) =>
          `<option value="${escapeHtml(module.module_code)}" ${state.moduleFilter === module.module_code ? "selected" : ""}>${escapeHtml(module.module_code)} · ${escapeHtml(module.module_label || module.module_code)}</option>`,
      )
      .join("")}
          </select>
          <div class="flex items-center gap-1.5">
            <button type="button" data-action="quick-filter" data-value="ALL" class="rbac-pill ${state.quickFilter === "ALL" ? "active" : ""}">Tất cả</button>
            <button type="button" data-action="quick-filter" data-value="ENABLED" class="rbac-pill ${state.quickFilter === "ENABLED" ? "active" : ""}">Đang bật</button>
            <button type="button" data-action="quick-filter" data-value="CHANGED" class="rbac-pill ${state.quickFilter === "CHANGED" ? "active" : ""}">Vừa thay đổi</button>
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
          <div id="rbacActionFilters" class="flex flex-wrap items-center gap-1.5"></div>
          <div class="flex items-center gap-3 text-[11px] text-slate-400">
            <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-emerald-500/30 border border-emerald-400/50"></span> ESS (Cá nhân)</span>
            <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-amber-500/30 border border-amber-400/60"></span> Vừa sửa</span>
            <span class="inline-flex items-center gap-1 text-amber-300">${icon("lock", "text-[14px]")} SUPER_ADMIN khóa</span>
          </div>
        </div>
      </div>

      <!-- Content Area -->
      <div id="rbacMainArea" class="rbac-glass rounded-xl overflow-hidden shadow-xl"></div>

      <!-- Floating Dirty-State Bar -->
      <div id="rbacFloatingBar"></div>

      <!-- Clone Role Modal -->
      <div id="rbacCloneModalContainer"></div>
    </div>
  `;

  const app = document.getElementById("rbacApp");
  if (app) {
    app.onclick = handleClick;
    app.onchange = handleChange;
    app.oninput = handleInput;
    app.onsubmit = handleSubmit;
  }
};

const renderScopeWarnings = () => {
  const box = document.getElementById("rbacScopeWarningBanner");
  if (!box) return;
  const warnings = state.roles
    .filter((role) => !isLocked(role))
    .map((role) => ({ role, conflicts: getRoleScopeConflicts(role.id) }))
    .filter((item) => item.conflicts.length > 0);

  if (!warnings.length) {
    box.innerHTML = "";
    return;
  }

  box.innerHTML = `
    <div class="rounded-xl border border-amber-400/40 bg-amber-500/15 px-4 py-3 text-xs text-amber-100 flex items-start gap-3">
      <span class="text-amber-300 mt-0.5">${icon("warning", "text-[20px]")}</span>
      <div class="space-y-1">
        <p class="font-bold text-amber-200">Cảnh báo xung đột Scope (SELF đang được gán quyền Quản trị)</p>
        ${warnings
      .map(
        ({ role, conflicts }) =>
          `<p>• Vai trò <strong>${escapeHtml(role.name)} (${escapeHtml(role.id)})</strong> đang có <code>data_scope = SELF</code> nhưng được gán <strong>${conflicts.length}</strong> quyền quản trị (<code>is_ess = false</code>): <span class="text-amber-200/90">${conflicts
            .slice(0, 4)
            .map((c) => escapeHtml(c.permission_code))
            .join(", ")}${conflicts.length > 4 ? ` +${conflicts.length - 4}` : ""}</span>. Hãy nâng Scope lên DEPARTMENT/ALL hoặc gỡ các quyền quản trị.</p>`,
      )
      .join("")}
      </div>

      <div class="flex flex-wrap items-center gap-x-space-xl gap-y-space-sm rounded-xl border border-outline-variant/50 bg-surface-container-lowest/70 px-4 py-2.5">
        ${statCard("group", "Vai trò", "rbacStatRoles", "bg-primary-fixed text-primary")}
        ${statCard("key", "Quyền", "rbacStatPermissions", "bg-secondary-fixed text-on-secondary-fixed")}
        ${statCard("shield", "Lượt gán", "rbacStatAssignments", "bg-tertiary-fixed text-on-tertiary-fixed")}
        ${statCard("swap_horiz", "Thay đổi", "rbacStatChanges", "bg-[#dcfce7] text-[#166534]")}
      </div>

      <div id="rbacRoleChips" class="flex flex-wrap gap-space-xs"></div>

      <div class="sticky top-0 z-30 rounded-xl border border-outline-variant/70 bg-surface-container-lowest/95 p-space-md shadow-sm backdrop-blur-md">
        <div class="flex flex-wrap items-center gap-space-sm">
          <div class="relative min-w-[220px] flex-1">
            <span class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-outline">${icon("search", "text-[18px]")}</span>
            <input id="rbacSearch" type="text" value="${escapeHtml(state.search)}" placeholder="Tìm mã quyền, tên quyền hoặc phân hệ..." class="w-full h-9 pl-8 pr-3 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface placeholder:text-outline focus:outline-none focus:bg-surface-container-lowest focus:ring-1 focus:ring-primary" />
          </div>
          <select id="rbacModuleFilter" class="h-9 rounded-lg border border-outline-variant bg-surface-container-low px-3 font-body-md text-body-md text-on-surface focus:outline-none focus:ring-1 focus:ring-primary">
            <option value="ALL">Tất cả phân hệ</option>
            ${state.modules
      .map(
        (module) =>
          `<option value="${escapeHtml(module.module_code)}" ${state.moduleFilter === module.module_code ? "selected" : ""}>${escapeHtml(module.module_label || module.module_code)}</option>`,
      )
      .join("")}
          </select>
          <div id="rbacActionFilters" class="flex flex-wrap items-center gap-space-xs"></div>
        </div>
        <div class="mt-space-sm flex flex-wrap items-center justify-between gap-space-sm border-t border-outline-variant/50 pt-space-sm">
          <div class="flex flex-wrap items-center gap-space-xs">
            <span class="rbac-legend-icon text-[#166534]" data-tooltip="Được phép: quyền đã được cấp cho vai trò này" aria-label="Được phép">${icon("check_circle", "text-[17px]")}</span>
            <span class="rbac-legend-icon text-[#8a5a00]" data-tooltip="Chưa lưu: thay đổi của bạn chưa được gửi lên máy chủ" aria-label="Chưa lưu">${icon("edit_note", "text-[17px]")}</span>
            <span class="rbac-legend-icon text-[#8a5a00]" data-tooltip="Không thể sửa: vai trò toàn quyền hệ thống" aria-label="Không thể sửa">${icon("lock", "text-[17px]")}</span>
            <span class="rbac-legend-icon text-on-surface-variant" data-tooltip="Phạm vi dữ liệu: Tất cả · Phòng ban · Bản thân" aria-label="Phạm vi dữ liệu">${icon("public", "text-[17px]")}</span>
          </div>
          <div id="rbacBulkActions" class="flex flex-wrap items-center gap-space-xs"></div>
        </div>
      </div>

      <div id="rbacTableArea" class="max-h-[64vh] overflow-auto rounded-xl border border-outline-variant/70 bg-surface-container-lowest shadow-sm"></div>
      <div id="rbacFloatingBar"></div>
    </div>
  `;

  const app = document.getElementById("rbacApp");
  if (app) {
    app.onclick = handleClick;
    app.onchange = handleChange;
    app.oninput = handleInput;
  }
};

const renderActionFilters = () => {
  const container = document.getElementById("rbacActionFilters");
  if (!container) return;
  const actions = [
    "ALL",
    ...new Set(allPermissions().map((permission) => permission.action).filter(Boolean)),
  ];
  container.innerHTML = actions
    .map(
      (action) =>
        `<button type="button" data-action="filter-action" data-value="${escapeHtml(action)}" class="rbac-pill ${state.actionFilter === action ? "active" : ""}">${action === "ALL" ? "Mọi hành động" : escapeHtml(ACTION_LABELS[action] || action)}</button>`,
    )
    .join("");
};

const renderMatrixTable = () => {
  const area = document.getElementById("rbacMainArea");
  if (!area) return;

  const modules = visibleModules();
  const changes = countChanges();

  const thead = `
    <thead>
      <tr class="text-xs text-slate-300">
        <th class="min-w-[320px] border-b border-white/10 px-4 py-3 text-left font-semibold">
          Phân hệ / Quyền hạn
        </th>
        ${state.roles
      .map((role) => {
        const locked = isLocked(role);
        const conflicts = getRoleScopeConflicts(role.id);
        const scopeDirty =
          !locked && state.originalScopes[role.id] !== state.draftScopes[role.id];
        return `
              <th class="min-w-[185px] border-b border-l border-white/10 px-3 py-3 text-left align-top">
                <div class="flex items-start justify-between gap-1.5">
                  <div class="min-w-0">
                    <div class="truncate text-xs font-bold text-white" title="${escapeHtml(role.name)}">${escapeHtml(role.name)}</div>
                    <div class="flex items-center gap-1.5 mt-0.5">
                      <span class="text-[10px] font-mono text-slate-400">${escapeHtml(role.id)}</span>
                      <span class="rounded-full bg-slate-800 border border-white/10 px-1.5 py-0.5 text-[10px] text-slate-300">${Number(role.user_count || 0)} NV</span>
                    </div>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    <button type="button" data-action="preview-role" data-role-id="${escapeHtml(role.id)}" data-tip="Xem thử giao diện vai trò này" class="rbac-icon-btn rbac-tip !w-7 !h-7 text-sky-300 hover:text-sky-200">
                      ${icon("visibility", "text-[15px]")}
                    </button>
                    ${!role.is_system && Number(role.user_count || 0) === 0
            ? `<button type="button" data-action="delete-role" data-role-id="${escapeHtml(role.id)}" data-tip="Xóa vai trò tùy chỉnh" class="rbac-icon-btn rbac-tip !w-7 !h-7 text-rose-300 hover:text-rose-200">${icon("delete", "text-[15px]")}</button>`
            : ""
          }
                  </div>
                </div>
                <div class="mt-2 flex items-center gap-1.5">
                  ${locked
            ? `<span class="inline-flex items-center gap-1 rounded-md border border-amber-400/40 bg-amber-500/15 px-2 py-1 text-[10px] font-semibold text-amber-200">${icon("lock", "text-[13px]")} Toàn quyền (ALL)</span>`
            : `<select data-role-scope="${escapeHtml(role.id)}" class="rbac-scope-select ${scopeDirty ? "!border-amber-400 !bg-amber-500/15" : ""} ${conflicts.length ? "!border-rose-400" : ""}">
                          ${Object.entries(SCOPE_LABELS)
              .map(
                ([value, label]) =>
                  `<option value="${value}" ${state.draftScopes[role.id] === value ? "selected" : ""}>${label}</option>`,
              )
              .join("")}
                        </select>`
          }
                </div>
                ${!locked
            ? `<div class="mt-1.5 flex items-center justify-between gap-1">
                        <button type="button" data-action="toggle-view-col" data-role-id="${escapeHtml(role.id)}" class="text-[10px] font-medium text-sky-300 hover:text-sky-200 hover:underline inline-flex items-center gap-0.5">
                          ${icon("done_all", "text-[13px]")} Chọn nhanh VIEW
                        </button>
                        ${conflicts.length
              ? `<span class="rbac-tip text-amber-300 inline-flex items-center gap-0.5 text-[10px] font-semibold" data-tip="Có ${conflicts.length} quyền quản trị trên scope SELF">${icon("warning", "text-[14px]")} ${conflicts.length}</span>`
              : ""
            }
                      </div>`
            : ""
          }
              </th>
            `;
      })
      .join("")}
      </tr>
    </thead>
  `;

  if (!modules.length) {
    area.innerHTML = `<div class="max-h-[65vh] overflow-auto"><table class="rbac-matrix-table w-full border-collapse">${thead}<tbody><tr><td colspan="${state.roles.length + 1}" class="px-4 py-12 text-center text-sm text-slate-400">Không tìm thấy quyền nào khớp bộ lọc.</td></tr></tbody></table></div>`;
    return;
  }

  const tbodyRows = modules
    .map((module) => {
      const collapsed = state.collapsed.has(module.module_code);
      const isEssMod = Boolean(module.is_ess || module.module_code === "M11_ESS");
      const moduleHeader = `
        <tr class="rbac-module-row bg-slate-800/80">
          <td class="border-b border-white/10 px-4 py-2.5">
            <button type="button" data-action="toggle-module" data-module="${escapeHtml(module.module_code)}" class="flex items-center gap-2 text-left text-xs font-bold text-white hover:text-sky-300">
              <span class="text-slate-400">${icon(collapsed ? "chevron_right" : "expand_more", "text-[18px]")}</span>
              <span>${escapeHtml(module.module_code)} · ${escapeHtml(module.module_label || module.module_code)}</span>
              ${isEssMod
          ? '<span class="rounded-full bg-emerald-500/20 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">ESS Cá nhân</span>'
          : '<span class="rounded-full bg-slate-700/80 border border-white/10 px-2 py-0.5 text-[10px] font-medium text-slate-300">Quản trị</span>'
        }
              <span class="text-[11px] font-normal text-slate-400">(${module.permissions.length} quyền)</span>
            </button>
          </td>
          ${state.roles
          .map((role) => {
            if (isLocked(role)) {
              return `<td class="border-b border-l border-white/10 px-3 py-2.5 text-center"><span class="inline-flex text-amber-300/80">${icon("lock", "text-[16px]")}</span></td>`;
            }
            const selectedCount = module.permissions.filter((perm) =>
              (state.draftMatrix[role.id] || []).includes(perm.id),
            ).length;
            const checked = selectedCount === module.permissions.length && selectedCount > 0;
            return `
                <td class="border-b border-l border-white/10 px-3 py-2.5 text-center">
                  <input type="checkbox" class="rbac-check" data-group-module="${escapeHtml(module.module_code)}" data-role-id="${escapeHtml(role.id)}" ${checked ? "checked" : ""} title="Chọn/bỏ cả phân hệ này" />
                </td>
              `;
          })
          .join("")}
        </tr>
      `;

      if (collapsed) return moduleHeader;

      const permRows = module.permissions
        .map((permission) => {
          const tone = ACTION_TONES[permission.action] || ACTION_TONES.VIEW;
          const actionLabel = ACTION_LABELS[permission.action] || permission.action || "—";
          const cells = state.roles
            .map((role) => {
              if (isLocked(role)) {
                return `<td class="border-b border-l border-white/5 px-3 py-2 text-center"><span class="inline-flex text-amber-300/70" title="SUPER_ADMIN khóa bảo vệ">${icon("lock", "text-[15px]")}</span></td>`;
              }
              const checked = (state.draftMatrix[role.id] || []).includes(permission.id);
              const dirty = changes.changedCells.has(`${role.id}:${permission.id}`);
              const conflict =
                checked && !permission.is_ess && state.draftScopes[role.id] === "SELF";
              return `
                <td class="border-b border-l border-white/5 px-3 py-2 text-center ${conflict
                  ? "bg-rose-500/20 ring-1 ring-inset ring-rose-400/60"
                  : dirty
                    ? "bg-amber-500/15 ring-1 ring-inset ring-amber-400/60"
                    : ""
                }">
                  <input type="checkbox" class="rbac-check" data-permission-id="${escapeHtml(permission.id)}" data-role-id="${escapeHtml(role.id)}" ${checked ? "checked" : ""} />
                </td>
              `;
            })
            .join("");

          return `
            <tr class="hover:bg-white/[0.03] transition-colors">
              <td class="border-b border-white/5 px-4 py-2.5">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-medium text-slate-100">${escapeHtml(permission.name)}</span>
                  ${permission.is_ess ? '<span class="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">ESS</span>' : ""}
                </div>
                <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                  <span class="font-mono text-slate-300">${escapeHtml(permission.id)}</span>
                  <span>·</span>
                  <span class="font-mono">${escapeHtml(permission.permission_code)}</span>
                  <span class="rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${tone}">${escapeHtml(actionLabel)}</span>
                </div>
              </td>
              ${cells}
            </tr>
          `;
        })
        .join("");

      return moduleHeader + permRows;
    })
    .join("");

  area.innerHTML = `
    <div class="max-h-[65vh] overflow-auto">
      <table class="rbac-matrix-table w-full border-collapse" style="min-width:${Math.max(1050, 320 + state.roles.length * 185)}px">
        ${thead}
        <tbody>${tbodyRows}</tbody>
      </table>
    </div>
  `;

  area.querySelectorAll("input[data-group-module]").forEach((input) => {
    const moduleCode = input.dataset.groupModule;
    const roleId = input.dataset.roleId;
    const module = modules.find((item) => item.module_code === moduleCode);
    if (!module) return;
    const selected = module.permissions.filter((perm) =>
      (state.draftMatrix[roleId] || []).includes(perm.id),
    ).length;
    input.indeterminate = selected > 0 && selected < module.permissions.length;
  });
};

const renderAuditPanel = () => {
  const area = document.getElementById("rbacMainArea");
  if (!area) return;

  if (state.auditLoading) {
    area.innerHTML = `<div class="p-10 text-center text-sm text-slate-400">Đang tải lịch sử thay đổi phân quyền...</div>`;
    return;
  }

  if (!state.auditLogs.length) {
    area.innerHTML = `<div class="p-10 text-center text-sm text-slate-400">Chưa có lịch sử thay đổi phân quyền nào được ghi nhận.</div>`;
    return;
  }

  const formatTime = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value || "") : date.toLocaleString("vi-VN");
  };

  area.innerHTML = `
    <div class="max-h-[65vh] overflow-auto divide-y divide-white/10">
      ${state.auditLogs
      .map((log) => {
        const badge = AUDIT_ACTION_LABELS[log.action] || {
          label: log.action,
          tone: "bg-slate-500/20 text-slate-300 border-slate-400/30",
        };
        const beforeCount = Array.isArray(log.before?.permission_ids)
          ? log.before.permission_ids.length
          : null;
        const afterCount = Array.isArray(log.after?.permission_ids)
          ? log.after.permission_ids.length
          : null;
        return `
            <div class="p-4 hover:bg-white/[0.02] transition-colors">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.tone}">${escapeHtml(badge.label)}</span>
                  <span class="text-xs font-bold text-white">${escapeHtml(log.target_role_name)}</span>
                  <span class="text-[11px] font-mono text-slate-400">(${escapeHtml(log.target_role_id)})</span>
                  <span class="text-xs text-slate-400">bởi <strong class="text-slate-200">${escapeHtml(log.actor_name)}</strong></span>
                </div>
                <span class="text-[11px] text-slate-400 tabular-nums">${escapeHtml(formatTime(log.created_at))}</span>
              </div>
              <div class="mt-2 grid gap-2 md:grid-cols-2 text-[11px]">
                <div class="rounded-lg border border-white/10 bg-slate-950/60 p-2.5">
                  <p class="font-semibold text-slate-400 mb-1">Trước thay đổi ${beforeCount !== null ? `(${beforeCount} quyền)` : ""}</p>
                  <pre class="overflow-x-auto text-[10px] text-slate-300 whitespace-pre-wrap">${escapeHtml(JSON.stringify(log.before, null, 2))}</pre>
                </div>
                <div class="rounded-lg border border-sky-400/20 bg-sky-950/25 p-2.5">
                  <p class="font-semibold text-sky-300 mb-1">Sau thay đổi ${afterCount !== null ? `(${afterCount} quyền)` : ""}</p>
                  <pre class="overflow-x-auto text-[10px] text-sky-100 whitespace-pre-wrap">${escapeHtml(JSON.stringify(log.after, null, 2))}</pre>
                </div>
              </div>
            </div>
          `;
      })
      .join("")}
    </div>
  `;
};

const renderCloneModal = () => {
  const container = document.getElementById("rbacCloneModalContainer");
  if (!container) return;
  if (!state.cloneModalOpen) {
    container.innerHTML = "";
    return;
  }

  container.innerHTML = `
    <div class="fixed inset-0 z-[270] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div class="rbac-glass w-full max-w-md rounded-2xl p-5 shadow-2xl border border-white/15 text-slate-100">
        <div class="flex items-center justify-between border-b border-white/10 pb-3">
          <h3 class="text-base font-bold text-white flex items-center gap-2">
            ${icon("content_copy", "text-emerald-300 text-[20px]")} Nhân bản vai trò mới
          </h3>
          <button type="button" data-action="close-clone" class="text-slate-400 hover:text-white">${icon("close")}</button>
        </div>
        <form id="rbacCloneForm" class="mt-4 space-y-3 text-xs">
          <div>
            <label class="block text-slate-300 mb-1 font-medium">Sao chép quyền từ vai trò</label>
            <select name="source_role_id" required class="w-full h-9 rounded-lg border border-white/15 bg-slate-950 px-3 text-slate-100">
              ${state.roles
      .map(
        (role) =>
          `<option value="${escapeHtml(role.id)}">${escapeHtml(role.name)} (${escapeHtml(role.id)} · ${(state.originalMatrix[role.id] || []).length} quyền)</option>`,
      )
      .join("")}
            </select>
          </div>
          <div>
            <label class="block text-slate-300 mb-1 font-medium">Mã vai trò mới (VD: TEAM_LEAD)</label>
            <input name="new_role_id" required pattern="[A-Za-z0-9_]{2,30}" placeholder="TEAM_LEAD" class="w-full h-9 rounded-lg border border-white/15 bg-slate-950 px-3 text-slate-100 uppercase font-mono" />
          </div>
          <div>
            <label class="block text-slate-300 mb-1 font-medium">Tên hiển thị</label>
            <input name="name" required placeholder="Trưởng nhóm (Team Lead)" class="w-full h-9 rounded-lg border border-white/15 bg-slate-950 px-3 text-slate-100" />
          </div>
          <div>
            <label class="block text-slate-300 mb-1 font-medium">Phạm vi dữ liệu (data_scope)</label>
            <select name="data_scope" class="w-full h-9 rounded-lg border border-white/15 bg-slate-950 px-3 text-slate-100">
              <option value="SELF">Bản thân (SELF)</option>
              <option value="DEPARTMENT" selected>Phòng ban (DEPARTMENT)</option>
              <option value="ALL">Toàn công ty (ALL)</option>
            </select>
          </div>
          <div>
            <label class="block text-slate-300 mb-1 font-medium">Mô tả</label>
            <input name="description" placeholder="Mô tả ngắn vai trò..." class="w-full h-9 rounded-lg border border-white/15 bg-slate-950 px-3 text-slate-100" />
          </div>
          <div class="flex justify-end gap-2 pt-2 border-t border-white/10">
            <button type="button" data-action="close-clone" class="rounded-lg border border-white/15 px-3 py-2 text-slate-300 hover:bg-white/10">Hủy</button>
            <button type="submit" class="rounded-lg bg-emerald-500 px-4 py-2 font-bold text-slate-950 hover:bg-emerald-400">Tạo vai trò</button>
          </div>
        </form>
      </div>
    </div>
  `;
};

const renderStats = () => {
  const changes = countChanges();
  const setVal = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
  };
  setVal("rbacStatRoles", state.roles.length);
  setVal("rbacStatPermissions", allPermissions().length);
  setVal(
    "rbacStatAssignments",
    Object.values(state.matrix).reduce((sum, ids) => sum + ids.length, 0),
  );
  setVal("rbacStatChanges", changes.total);
};

const renderFloatingBar = () => {
  const bar = document.getElementById("rbacFloatingBar");
  if (!bar) return;
  const changes = countChanges();
  if (!changes.total || state.activeTab !== "matrix") {
    bar.innerHTML = "";
    return;
  }
  const scopeText = changes.scopes ? ` · ${changes.scopes} phạm vi` : "";
  bar.innerHTML = `
    <div class="fixed bottom-5 left-1/2 z-[260] flex -translate-x-1/2 flex-wrap items-center gap-3 rounded-2xl border border-amber-400/40 bg-slate-950/95 px-5 py-3 shadow-2xl backdrop-blur-md">
      <span class="h-2.5 w-2.5 rounded-full bg-amber-400 animate-pulse"></span>
      <span class="text-xs font-medium text-slate-100">Đang thay đổi <strong class="text-amber-300">${changes.permissions}</strong> quyền trên <strong class="text-amber-300">${changes.roles}</strong> vai trò${scopeText}</span>
      <button type="button" data-action="undo" class="inline-flex items-center gap-1 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10">
        ${icon("undo", "text-[15px]")} Hủy bỏ
      </button>
      <button type="button" data-action="save" ${state.loading ? "disabled" : ""} class="inline-flex items-center gap-1 rounded-lg bg-sky-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-50">
        ${icon("save", "text-[15px]")} ${state.loading ? "Đang lưu..." : "Lưu thay đổi"}
      </button>
    </div>
  `;
};

const refreshDraftUi = () => {
  renderScopeWarnings();
  if (state.activeTab === "matrix") renderMatrixTable();
  else renderAuditPanel();
  renderStats();
  renderFloatingBar();
};

const renderAll = () => {
  renderActionFilters();
  renderCloneModal();
  refreshDraftUi();
};

const buildStateFromData = (data) => {
  state.roles = data.roles || [];
  state.modules = data.modules || [];
  state.permissions = data.permissions || [];
  state.matrix = data.matrix || {};
  state.totals = data.totals || state.totals;

  state.originalMatrix = {};
  state.draftMatrix = {};
  state.originalScopes = {};
  state.draftScopes = {};

  state.roles.forEach((role) => {
    const ids = [...new Set(state.matrix[role.id] || role.permission_ids || [])];
    state.originalMatrix[role.id] = ids;
    state.draftMatrix[role.id] = [...ids];
    state.originalScopes[role.id] = role.data_scope;
    state.draftScopes[role.id] = role.data_scope;
  });
};

const loadAuditLogs = async () => {
  try {
    state.auditLoading = true;
    renderAuditPanel();
    const response = await api.get("/api/v1/rbac/audit-logs", { params: { limit: 60 } });
    state.auditLogs = unwrap(response) || [];
  } catch (error) {
    showToast(getErrorMessage(error), "error");
  } finally {
    state.auditLoading = false;
    renderAuditPanel();
  }
};

const loadData = async ({ silent = false } = {}) => {
  try {
    state.loading = true;
    const response = await api.get("/api/v1/rbac/matrix");
    const data = unwrap(response);
    buildStateFromData(data);
    renderShell();
    renderAll();
    if (!silent) showToast("Đã tải ma trận phân quyền mới nhất");
  } catch (error) {
    showToast(getErrorMessage(error), "error");
  } finally {
    state.loading = false;
    renderFloatingBar();
  }
};

const refreshSession = async () => {
  try {
    const response = await api.get("/api/v1/auth/me");
    const user = response?.data?.user;
    if (user) {
      sessionStorage.setItem(USER_KEY, JSON.stringify(user));
      window.dispatchEvent(new CustomEvent("hrm:user-updated", { detail: user }));
    }
  } catch {
    return;
  }
};

const saveChanges = async () => {
  const changes = countChanges();
  if (!changes.total || state.loading) return;

  const updates = [];
  state.roles.forEach((role) => {
    if (isLocked(role)) return;
    const original = new Set(state.originalMatrix[role.id] || []);
    const draft = new Set(state.draftMatrix[role.id] || []);
    const permChanged =
      original.size !== draft.size || [...original].some((id) => !draft.has(id));
    const scopeChanged = state.originalScopes[role.id] !== state.draftScopes[role.id];

    if (permChanged || scopeChanged) {
      const entry = { role_id: role.id };
      if (permChanged) entry.permission_ids = [...draft];
      if (scopeChanged) entry.data_scope = state.draftScopes[role.id];
      updates.push(entry);
    }
  });

  if (!updates.length) return;

  state.loading = true;
  renderFloatingBar();

  try {
    await api.put("/api/v1/rbac/roles/batch", { updates });
    await loadData({ silent: true });
    await refreshSession();
    showToast("Đã lưu thay đổi phân quyền và phát đồng bộ realtime SSE");
  } catch (error) {
    showToast(getErrorMessage(error), "error");
  } finally {
    state.loading = false;
    renderFloatingBar();
  }
};

const undoChanges = () => {
  state.roles.forEach((role) => {
    state.draftMatrix[role.id] = [...(state.originalMatrix[role.id] || [])];
    state.draftScopes[role.id] = state.originalScopes[role.id];
  });
  refreshDraftUi();
};

const handleClick = (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;

  if (action === "tab") {
    state.activeTab = button.dataset.value === "audit" ? "audit" : "matrix";
    renderShell();
    renderAll();
    if (state.activeTab === "audit") void loadAuditLogs();
    return;
  }

  if (action === "open-clone") {
    state.cloneModalOpen = true;
    renderCloneModal();
    return;
  }

  if (action === "close-clone") {
    state.cloneModalOpen = false;
    renderCloneModal();
    return;
  }

  if (action === "preview-role") {
    startPreviewRole(button.dataset.roleId);
    return;
  }

  if (action === "delete-role") {
    const roleId = button.dataset.roleId;
    if (!roleId || !window.confirm(`Xác nhận xóa vai trò tùy chỉnh ${roleId}?`)) return;
    void api
      .delete(`/api/v1/rbac/roles/${encodeURIComponent(roleId)}`)
      .then(() => {
        showToast(`Đã xóa vai trò ${roleId}`);
        return loadData({ silent: true });
      })
      .catch((error) => showToast(getErrorMessage(error), "error"));
    return;
  }

  if (action === "toggle-view-col") {
    toggleRoleViewColumn(button.dataset.roleId);
    return;
  }

  if (action === "quick-filter") {
    state.quickFilter = button.dataset.value || "ALL";
    renderShell();
    renderAll();
    return;
  }

  if (action === "filter-action") {
    state.actionFilter = button.dataset.value || "ALL";
    renderActionFilters();
    refreshDraftUi();
    return;
  }

  if (action === "toggle-module") {
    const moduleCode = button.dataset.module;
    if (state.collapsed.has(moduleCode)) state.collapsed.delete(moduleCode);
    else state.collapsed.add(moduleCode);
    renderMatrixTable();
    return;
  }

  if (action === "expand-all") {
    state.collapsed.clear();
    renderMatrixTable();
    return;
  }

  if (action === "collapse-all") {
    state.modules.forEach((module) => state.collapsed.add(module.module_code));
    renderMatrixTable();
    return;
  }

  if (action === "reload") {
    if (countChanges().total && !window.confirm("Có thay đổi chưa lưu. Tải lại sẽ bỏ các thay đổi này?")) {
      return;
    }
    if (state.activeTab === "audit") void loadAuditLogs();
    else void loadData();
    return;
  }

  if (action === "undo") {
    undoChanges();
    return;
  }

  if (action === "save") {
    void saveChanges();
  }
};

const handleChange = (event) => {
  const target = event.target;

  if (target.matches("[data-role-scope]")) {
    const roleId = target.dataset.roleScope;
    const role = state.roles.find((item) => item.id === roleId);
    if (!role || isLocked(role)) return;
    state.draftScopes[roleId] = target.value;
    refreshDraftUi();
    return;
  }

  if (target.matches("[data-group-module]")) {
    const roleId = target.dataset.roleId;
    const moduleCode = target.dataset.groupModule;
    const role = state.roles.find((item) => item.id === roleId);
    const module = visibleModules().find((item) => item.module_code === moduleCode);
    if (!role || isLocked(role) || !module) return;
    setModulePermissions(roleId, module.permissions, target.checked);
    refreshDraftUi();
    return;
  }

  if (target.matches("[data-permission-id]")) {
    const roleId = target.dataset.roleId;
    const permissionId = target.dataset.permissionId;
    const role = state.roles.find((item) => item.id === roleId);
    if (!role || isLocked(role)) return;
    setPermission(roleId, permissionId, target.checked);
    refreshDraftUi();
  }
};

const handleInput = (event) => {
  if (event.target.id === "rbacSearch") {
    state.search = event.target.value || "";
    refreshDraftUi();
    return;
  }
  if (event.target.id === "rbacModuleFilter") {
    state.moduleFilter = event.target.value || "ALL";
    refreshDraftUi();
  }
};

const handleSubmit = (event) => {
  if (event.target.id !== "rbacCloneForm") return;
  event.preventDefault();
  const formData = new FormData(event.target);
  const payload = {
    source_role_id: String(formData.get("source_role_id") || "").trim(),
    new_role_id: String(formData.get("new_role_id") || "").trim().toUpperCase(),
    name: String(formData.get("name") || "").trim(),
    data_scope: String(formData.get("data_scope") || "DEPARTMENT"),
    description: String(formData.get("description") || "").trim(),
  };

  void api
    .post("/api/v1/rbac/roles/clone", payload)
    .then(() => {
      state.cloneModalOpen = false;
      showToast(`Đã nhân bản vai trò ${payload.name} (${payload.new_role_id})`);
      return loadData({ silent: true });
    })
    .catch((error) => showToast(getErrorMessage(error), "error"));
};

export const initPermissions = (user) => {
  if (!user || !getUiAccess(user).canManageSystem) {
    window.location.hash = "#/trang-chu";
    return;
  }
  renderShell();
  void loadData({ silent: true });
};
