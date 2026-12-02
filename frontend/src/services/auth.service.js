import api, { TOKEN_KEY, USER_KEY, LOGIN_IP_BLOCK_KEY } from "./api.js";

const PREVIEW_ROLE_KEY = "hrm_rbac_preview_role";
const WORKFLOW_DRAFT_PREFIXES = [
  "hrm.liquidation.",
  "hrm.employeeRequest.",
  "hrm.documentEditor.",
  "hrm.nav.",
];

export const clearWorkflowDrafts = () => {
  try {
    Object.keys(sessionStorage).forEach((key) => {
      if (WORKFLOW_DRAFT_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        sessionStorage.removeItem(key);
      }
    });
  } catch {
    // Ignore storage access errors
  }
};

export const saveSession = (token, user) => {
  const previousUser = getRawCurrentUser();
  if (
    previousUser?.user_id &&
    user?.user_id &&
    String(previousUser.user_id) !== String(user.user_id)
  ) {
    clearWorkflowDrafts();
  }
  sessionStorage.setItem(TOKEN_KEY, token);
  sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  sessionStorage.removeItem(LOGIN_IP_BLOCK_KEY);
};

export const clearSession = () => {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(USER_KEY);
  sessionStorage.removeItem(PREVIEW_ROLE_KEY);
  clearWorkflowDrafts();
};

export const getToken = () => sessionStorage.getItem(TOKEN_KEY);

export const getRawCurrentUser = () => {
  const raw = sessionStorage.getItem(USER_KEY);
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch {
    clearSession();
    return null;
  }
};

const applyPreviewOverlay = (rawUser) => {
  if (!rawUser) return null;
  if (rawUser.__is_preview) return rawUser;
  if (rawUser.role_id !== "SUPER_ADMIN") return rawUser;
  try {
    const rawPreview = sessionStorage.getItem(PREVIEW_ROLE_KEY);
    if (!rawPreview) return rawUser;
    const preview = JSON.parse(rawPreview);
    if (!preview?.role_id) return rawUser;
    return {
      ...rawUser,
      role_id: preview.role_id,
      role_name: preview.role_name || preview.role_id,
      data_scope: preview.data_scope || "SELF",
      permissions: Array.isArray(preview.permissions) ? preview.permissions : [],
      __is_preview: true,
      __real_role_id: rawUser.role_id,
    };
  } catch {
    sessionStorage.removeItem(PREVIEW_ROLE_KEY);
    return rawUser;
  }
};

export const getCurrentUser = () => applyPreviewOverlay(getRawCurrentUser());

export const hasPermission = (permissionCode, user = getCurrentUser()) => {
  if (!permissionCode || !user) return false;
  const effective = applyPreviewOverlay(user);
  return Array.isArray(effective?.permissions)
    ? effective.permissions.includes(permissionCode)
    : false;
};

export const hasAnyPermission = (permissionCodes = [], user = getCurrentUser()) => {
  return permissionCodes.some((code) => hasPermission(code, user));
};

export const login = async (identifier, password) => {
  const response = await api.post("/auth/login", { identifier, password });
  const { token, user } = response.data;

  saveSession(token, user);

  return response.data;
};

export const getMe = async () => {
  const response = await api.get("/auth/me");

  if (response.data?.user) {
    sessionStorage.setItem(USER_KEY, JSON.stringify(response.data.user));
  }

  return applyPreviewOverlay(response.data.user);
};

export const updateCurrentUser = (patch = {}) => {
  const current = getRawCurrentUser();
  if (!current) return null;
  const next = { ...current, ...patch };
  sessionStorage.setItem(USER_KEY, JSON.stringify(next));
  return applyPreviewOverlay(next);
};

export const getEmployees = async () => {
  const response = await api.get("/auth/employees");
  return response.data;
};

export const logout = () => {
  clearSession();
  window.location.href = "/";
};
