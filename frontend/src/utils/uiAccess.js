import { can, canAny, getEffectiveUser, hasMinScope } from "./rbac.js";

export const UI_PERMISSIONS = {
  system: ["SYS.USER_MANAGE"],
  employeeList: ["HR.PROFILE_VIEW"],
  organization: ["HR.PROFILE_VIEW"],
  attendance: ["ATT.VIEW"],
  shiftManagement: ["ATT.SHIFT_OT_MANAGE", "ATT.VIEW"],
  selfService: ["ESS.SELF_PROFILE", "ESS.PROFILE_VIEW"],
  contracts: ["HR.CONTRACT_MANAGE", "HR.CONTRACT_SIGN"],
  requests: [
    "ESS.SELF_PROFILE",
    "ESS.LEAVE_CREATE",
    "LEAVE.APPROVE",
    "HR.PROFILE_MANAGE",
  ],
  approvals: [
    "LEAVE.APPROVE",
    "HR.PROFILE_MANAGE",
    "ATT.SHIFT_OT_MANAGE",
    "ATT.LATE_EXPLAIN_APPROVE",
    "ATT.LATE_EXPLAIN_HR_VERIFY",
    "PAY.RUN_PAYROLL",
    "P3.CALCULATE_APPROVE",
  ],
  lateExplanation: [
    "ESS.LATE_EXPLAIN_CREATE",
    "ATT.LATE_EXPLAIN_SELF",
    "ATT.LATE_EXPLAIN_APPROVE",
    "ATT.LATE_EXPLAIN_HR_VERIFY",
    "ATT.LATE_EXPLAIN_POLICY",
  ],
};

export const getUiAccess = (rawUser) => {
  const user = getEffectiveUser(rawUser);
  const isSelfScope = !hasMinScope("DEPARTMENT", user);
  const isDeptOrAbove = hasMinScope("DEPARTMENT", user);
  const isAllScope = hasMinScope("ALL", user);

  const canManageSystem = isAllScope && can("SYS.USER_MANAGE", user);
  const canRunPayroll =
    isAllScope &&
    (["HR_ADMIN", "SUPER_ADMIN", "CB_PAYROLL"].includes(user?.role_id) ||
      can("PAY.RUN_PAYROLL", user));
  const canViewOfficialPayroll =
    isAllScope &&
    (["HR_ADMIN", "SUPER_ADMIN", "CB_PAYROLL", "DIRECTOR"].includes(user?.role_id) ||
      canAny(["PAY.VIEW_PAYROLL", "PAY.RUN_PAYROLL"], user));
  const canViewOwnPayslip =
    canAny(["ESS.PAYSLIP_VIEW", "PAY.VIEW_OWN_PAYSLIP", "ESS.SELF_PROFILE"], user) ||
    Boolean(user?.employee_id);

  return {
    canManageSystem,
    canRunPayroll,
    canViewOfficialPayroll,
    canViewOwnPayslip,
    canViewOwnPayroll:
      Boolean(user?.employee_id) &&
      canAny(["ESS.TIMESHEET_CONFIRM", "ESS.SELF_PROFILE", "ESS.PAYSLIP_VIEW"], user),
    canManageDevices: canManageSystem,
    canViewEmployees: isDeptOrAbove && can("HR.PROFILE_VIEW", user),
    canViewOrganization: isDeptOrAbove && can("HR.PROFILE_VIEW", user),
    canViewAttendance: isDeptOrAbove && can("ATT.VIEW", user),
    canManageShifts: isDeptOrAbove && canAny(UI_PERMISSIONS.shiftManagement, user),
    canViewOwnProfile:
      Number(user?.employee_id) > 0 || canAny(UI_PERMISSIONS.selfService, user),
    canViewContracts:
      isDeptOrAbove &&
      (canAny(UI_PERMISSIONS.contracts, user) || user?.role_id === "DIRECTOR"),
    canAccessDirectorSigning:
      isAllScope && ["DIRECTOR", "SUPER_ADMIN"].includes(user?.role_id),
    canManageRecruitment:
      isDeptOrAbove &&
      (["HR_ADMIN", "SUPER_ADMIN", "DIRECTOR", "MANAGER"].includes(user?.role_id) ||
        can("REC.MANAGE", user) ||
        canAny(UI_PERMISSIONS.contracts, user)),
    canManageAssets:
      isDeptOrAbove &&
      (["HR_ADMIN", "OFFICE_ADMIN", "SUPER_ADMIN", "DIRECTOR"].includes(user?.role_id) ||
        can("ASSET.ALLOCATE_MANAGE", user) ||
        canAny(UI_PERMISSIONS.contracts, user)),
    canAccessRequests: canAny(UI_PERMISSIONS.requests, user),
    canApproveRequests:
      isDeptOrAbove && canAny(UI_PERMISSIONS.approvals, user),
    canUseLateExplanation: canAny(UI_PERMISSIONS.lateExplanation, user),
    canUseDocumentEditor: Boolean(user),
    canViewInformation: Boolean(user),
    isSelfScope,
    isDeptOrAbove,
    isAllScope,
  };
};
