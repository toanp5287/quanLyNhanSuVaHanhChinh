import { getCurrentUser, getRawCurrentUser } from "../services/auth.service.js";

export const PREVIEW_ROLE_KEY = "hrm_rbac_preview_role";

export const SCOPE_RANK = {
  SELF: 1,
  DEPARTMENT: 2,
  ALL: 3,
};

export const normalizeScope = (scope) => {
  const upper = String(scope || "SELF").trim().toUpperCase();
  return SCOPE_RANK[upper] ? upper : "SELF";
};

export const getPreviewRole = () => {
  try {
    const raw = sessionStorage.getItem(PREVIEW_ROLE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.role_id) return null;
    return parsed;
  } catch {
    sessionStorage.removeItem(PREVIEW_ROLE_KEY);
    return null;
  }
};

export const isPreviewingRole = () => Boolean(getPreviewRole());

export const setPreviewRole = (roleSnapshot, { dispatch = true } = {}) => {
  if (!roleSnapshot?.role_id) return;
  const payload = {
    role_id: String(roleSnapshot.role_id),
    role_name: String(roleSnapshot.role_name || roleSnapshot.role_id),
    data_scope: normalizeScope(roleSnapshot.data_scope),
    permissions: Array.isArray(roleSnapshot.permissions) ? roleSnapshot.permissions : [],
  };
  sessionStorage.setItem(PREVIEW_ROLE_KEY, JSON.stringify(payload));
  renderPreviewBanner();
  if (dispatch) {
    window.dispatchEvent(new CustomEvent("hrm:preview-changed", { detail: payload }));
  }
};

export const clearPreviewRole = ({ navigateToRbac = false } = {}) => {
  sessionStorage.removeItem(PREVIEW_ROLE_KEY);
  document.getElementById("hrmRbacPreviewBanner")?.remove();
  document.body.classList.remove("hrm-preview-open");
  window.dispatchEvent(new CustomEvent("hrm:preview-changed", { detail: null }));
  if (navigateToRbac) {
    window.location.hash = "#/phan-quyen";
  }
};

export const getEffectiveUser = (rawUser = getRawCurrentUser()) => {
  if (!rawUser) return null;
  if (rawUser.__is_preview) return rawUser;
  const preview = getPreviewRole();
  if (!preview || rawUser.role_id !== "SUPER_ADMIN") {
    return rawUser;
  }
  return {
    ...rawUser,
    role_id: preview.role_id,
    role_name: preview.role_name,
    data_scope: preview.data_scope,
    permissions: preview.permissions,
    __is_preview: true,
    __real_role_id: rawUser.role_id,
  };
};

export const can = (permissionCode, user = getEffectiveUser()) => {
  if (!permissionCode) return true;
  const effective = getEffectiveUser(user);
  if (!effective || !Array.isArray(effective.permissions)) return false;
  return effective.permissions.includes(permissionCode);
};

export const canAny = (permissionCodes = [], user = getEffectiveUser()) => {
  if (!Array.isArray(permissionCodes) || !permissionCodes.length) return true;
  return permissionCodes.some((code) => can(code, user));
};

export const hasMinScope = (minScope = "SELF", user = getEffectiveUser()) => {
  if (!minScope) return true;
  const effective = getEffectiveUser(user);
  if (!effective) return false;
  const actualRank = SCOPE_RANK[normalizeScope(effective.data_scope)] || 1;
  const requiredRank = SCOPE_RANK[normalizeScope(minScope)] || 1;
  return actualRank >= requiredRank;
};

export const canAccess = (
  { requiredPermission = null, anyPermissions = null, minScope = null } = {},
  user = getEffectiveUser(),
) => {
  const effective = getEffectiveUser(user);
  if (!effective) return false;
  if (minScope && !hasMinScope(minScope, effective)) return false;
  if (requiredPermission && !can(requiredPermission, effective)) return false;
  if (Array.isArray(anyPermissions) && anyPermissions.length && !canAny(anyPermissions, effective)) {
    return false;
  }
  return true;
};

export const applyRbacToDOM = (container = document, user = getEffectiveUser()) => {
  if (!container || typeof container.querySelectorAll !== "function") return;
  const effective = getEffectiveUser(user);
  const nodes = container.querySelectorAll("[data-perm], [data-any-perm], [data-min-scope]");

  nodes.forEach((el) => {
    const requiredPermission = el.getAttribute("data-perm") || null;
    const anyRaw = el.getAttribute("data-any-perm") || "";
    const anyPermissions = anyRaw
      ? anyRaw
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : null;
    const minScope = el.getAttribute("data-min-scope") || null;

    const allowed = canAccess({ requiredPermission, anyPermissions, minScope }, effective);
    if (!allowed) {
      el.dataset.rbacHidden = "1";
      el.classList.add("hidden");
    } else if (el.dataset.rbacHidden === "1") {
      delete el.dataset.rbacHidden;
      el.classList.remove("hidden");
    }
  });
};

export const showAccessDeniedToast = (
  message = "Bạn không có quyền truy cập phân hệ này.",
) => {
  document.getElementById("hrmRbacDeniedToast")?.remove();
  const toast = document.createElement("div");
  toast.id = "hrmRbacDeniedToast";
  toast.className =
    "fixed bottom-5 right-5 z-[300] max-w-sm rounded-xl border border-error/30 bg-error-container px-4 py-3 text-sm font-medium text-on-error-container shadow-xl flex items-center gap-2";
  toast.innerHTML = `
    <span class="material-symbols-outlined text-[18px] shrink-0">gpp_bad</span>
    <span>${String(message).replace(/</g, "&lt;")}</span>
  `;
  document.body.appendChild(toast);
  window.setTimeout(() => toast.remove(), 3800);
};

export const showFeatureUnavailableToast = (featureName = "") => {
  document.getElementById("hrmFeatureUnavailableToast")?.remove();
  const message = featureName
    ? `Chức năng "${featureName}" hiện chưa được triển khai.`
    : "Chức năng này hiện chưa được triển khai.";
  const toast = document.createElement("div");
  toast.id = "hrmFeatureUnavailableToast";
  toast.className =
    "fixed bottom-5 right-5 z-[300] max-w-sm rounded-xl border border-amber-400/50 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950 shadow-xl flex items-center gap-2";
  toast.innerHTML = `
    <span class="material-symbols-outlined text-[18px] text-amber-600 shrink-0">construction</span>
    <span>${String(message).replace(/</g, "&lt;")}</span>
  `;
  document.body.appendChild(toast);
  window.setTimeout(() => toast.remove(), 3600);
};

export const renderPreviewBanner = () => {
  const realUser = getRawCurrentUser();
  const preview = getPreviewRole();
  const existing = document.getElementById("hrmRbacPreviewBanner");

  if (!preview || realUser?.role_id !== "SUPER_ADMIN") {
    existing?.remove();
    document.body.classList.remove("hrm-preview-open");
    return;
  }

  const scopeText =
    preview.data_scope === "ALL"
      ? "Toàn công ty (ALL)"
      : preview.data_scope === "DEPARTMENT"
        ? "Phòng ban (DEPARTMENT)"
        : "Cá nhân (SELF)";

  const banner = existing || document.createElement("div");
  banner.id = "hrmRbacPreviewBanner";
  banner.className =
    "fixed bottom-4 left-1/2 -translate-x-1/2 z-[280] flex flex-wrap items-center gap-3 rounded-full border border-amber-400/40 bg-slate-900/95 px-4 py-2 text-xs text-amber-100 shadow-2xl backdrop-blur-md";
  banner.innerHTML = `
    <span class="flex items-center gap-1.5 font-semibold text-amber-300">
      <span class="material-symbols-outlined text-[16px]">visibility</span>
      Đang xem thử với vai trò:
    </span>
    <span class="rounded-full bg-amber-500/20 border border-amber-400/30 px-2.5 py-0.5 font-bold text-amber-200">
      ${String(preview.role_name).replace(/</g, "&lt;")} (${String(preview.role_id).replace(/</g, "&lt;")}) · ${scopeText}
    </span>
    <button type="button" id="hrmExitPreviewBtn" class="ml-1 inline-flex items-center gap-1 rounded-full bg-amber-400 px-3 py-1 font-bold text-slate-950 hover:bg-amber-300 transition-colors">
      <span class="material-symbols-outlined text-[15px]">close</span>
      Thoát xem thử
    </button>
  `;

  if (!existing) document.body.appendChild(banner);
  document.body.classList.add("hrm-preview-open");

  banner.querySelector("#hrmExitPreviewBtn")?.addEventListener("click", () => {
    clearPreviewRole({ navigateToRbac: true });
  });
};
