import { getEffectiveUser, hasMinScope } from "./rbac.js";

export function buildLateExplainAccess(rawUser, { hasActiveDelegation = false } = {}) {
  const user = getEffectiveUser(rawUser);
  const perms = new Set(user?.permissions || []);
  const roleId = String(user?.role_id || "").trim().toUpperCase();
  const isDirector = roleId === "DIRECTOR";
  const isEmployeeRole = roleId === "EMPLOYEE";
  const isDeptOrAbove = hasMinScope("DEPARTMENT", user);

  // v1.3: Chỉ áp dụng giải trình đi muộn cá nhân cho Nhân viên (role === 'EMPLOYEE')
  const canSelf =
    isEmployeeRole &&
    (perms.has("ESS.LATE_EXPLAIN_CREATE") ||
      perms.has("ATT.LATE_EXPLAIN_SELF") ||
      perms.has("ESS.SELF_PROFILE"));
  const canApprove =
    isDeptOrAbove && (perms.has("ATT.LATE_EXPLAIN_APPROVE") || hasActiveDelegation);
  const canHrVerify = isDeptOrAbove && perms.has("ATT.LATE_EXPLAIN_HR_VERIFY");
  const canConfigPolicy = isDeptOrAbove && perms.has("ATT.LATE_EXPLAIN_POLICY");

  const tabs = [];
  if (canSelf) tabs.push({ id: "my", label: "Của tôi" });
  if (canApprove) tabs.push({ id: "approve", label: "Cần duyệt" });
  if (canHrVerify) tabs.push({ id: "hr", label: "HR Ghi nhận" });

  return {
    tabs,
    showTabBar: tabs.length > 1,
    defaultTab: tabs[0]?.id || "approve",
    isDirector,
    isEmployeeRole,
    isExemptFromSelfExplain: !isEmployeeRole,
    canSelf,
    canApprove,
    canHrVerify,
    canDelegate: isDeptOrAbove && perms.has("ATT.LATE_EXPLAIN_APPROVE"),
    canConfigPolicy,
    hasActiveDelegation,

    canSubmitRow(row) {
      return (
        canSelf &&
        Number(row?.employee_id) === Number(user?.employee_id) &&
        row?.submission_status === "PENDING_SUBMIT"
      );
    },

    canApproveRow(row) {
      if (!canApprove) return false;
      if (Number(row?.employee_id) === Number(user?.employee_id)) return false;
      return (
        row?.submission_status === "SUBMITTED" &&
        row?.approval_status === "PENDING"
      );
    },

    canHrVerifyRow(row) {
      if (!canHrVerify) return false;
      if (Number(row?.employee_id) === Number(user?.employee_id)) return false;
      return (
        row?.approval_status !== "PENDING" && row?.hr_status === "PENDING_HR"
      );
    },
  };
}
