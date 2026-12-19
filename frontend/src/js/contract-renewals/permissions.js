import { getCurrentUser, hasPermission } from "../../services/auth.service.js";

export const HR_RENEWAL_ROLES = new Set([
  "HR_ADMIN",
  "CB_PAYROLL",
  "SUPER_ADMIN",
]);

export const canManageContractRenewals = (user = getCurrentUser()) =>
  Boolean(
    user &&
      HR_RENEWAL_ROLES.has(user.role_id) &&
      hasPermission("HR.CONTRACT_MANAGE", user),
  );

export const canAccessContractRenewals = (user = getCurrentUser()) =>
  Boolean(
    canManageContractRenewals(user) ||
      ["DIRECTOR", "SUPER_ADMIN"].includes(
        String(user?.role_id || "").trim().toUpperCase(),
      ),
  );

export const canEvaluateManagerRenewal = (user = getCurrentUser()) =>
  Boolean(user && hasPermission("contract_renewal.evaluate", user));
