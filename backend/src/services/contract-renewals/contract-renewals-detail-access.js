import { db } from "../../config/database.js";
import {
  hasAnyPermission,
  hasPermission,
} from "../../utils/helper.js";
import {
  buildScopeClause,
  fail,
  isSchemaMissingError,
} from "./contract-renewals-common.js";
import {
  APPROVAL_STAGE_CODE,
  CB_REVIEW_STAGE_CODE,
} from "./contract-renewals-proposals-common.js";
import {
  COMPANY_SIGN_STAGE,
  DRAFT_STAGE,
  EMPLOYEE_SIGN_STAGE,
} from "./contract-renewals-draft-common.js";

export const DETAIL_HR_PERMISSIONS = [
  "HR.CONTRACT_MANAGE",
  "HR.PROFILE_VIEW",
];
export const DETAIL_CB_PERMISSIONS = ["contract_renewal.review_salary"];
export const DETAIL_APPROVAL_PERMISSIONS = [
  "contract_renewal.approve",
  "contract_renewal.reject",
];
export const DETAIL_MANAGER_PERMISSIONS = ["contract_renewal.evaluate"];

const NO_DATA = "Chưa có dữ liệu";
const NO_PERMISSION = "Không có quyền xem nhóm dữ liệu này";

export const unavailable = (reason = NO_DATA) => ({
  available: false,
  items: [],
  source: null,
  updated_at: null,
  message: reason,
});

export const section = (items, source, updatedAt = null, allowed = true) =>
  allowed
    ? {
        available: true,
        items: Array.isArray(items) ? items : [],
        source,
        updated_at: updatedAt || null,
        message: !items?.length ? NO_DATA : null,
      }
    : unavailable(NO_PERMISSION);

export const safeRead = async (
  sql,
  params,
  source,
  allowed = true,
  updatedAt = null,
) => {
  if (!allowed) return unavailable(NO_PERMISSION);
  try {
    const [rows] = await db.query(sql, params);
    return section(rows, source, updatedAt);
  } catch (error) {
    if (isSchemaMissingError(error)) return unavailable(NO_DATA);
    throw error;
  }
};

export const parseDetailId = (value, label) => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw fail(`${label} không hợp lệ.`, 400);
  return id;
};

export const loadEmployeeInScope = async (user, employeeId) => {
  const scope = buildScopeClause(user);
  const [rows] = await db.query(
    `SELECT e.id, e.employee_code, e.full_name, e.manager_id,
            e.department_id, e.position_id, e.work_status
       FROM employees e
      WHERE e.id = ? AND ${scope.clause}
      LIMIT 1`,
    [employeeId, ...scope.params],
  );
  return rows[0] || null;
};

export const loadAssignments = async (caseId, userId) => {
  if (!caseId || !userId) return [];
  const [rows] = await db.query(
    `SELECT id, stage_code, assignee_user_id, assignee_employee_id,
            assignment_status, assigned_at, accepted_at
       FROM contract_renewal_assignments
      WHERE renewal_case_id = ? AND assignee_user_id = ? AND is_current = 1`,
    [caseId, userId],
  );
  return rows;
};

const hasStage = (assignments, stage) =>
  assignments.some((item) => item.stage_code === stage);

export const resolveDetailAccess = async (user, employee, caseId = null) => {
  if (!user || !employee) throw fail("Không tìm thấy hồ sơ trong phạm vi truy cập.", 404);
  const permissions = user.permissions || [];
  const userId = Number(user.user_id ?? user.id) || null;
  const employeeId = Number(employee.employee_id ?? employee.id);
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    throw fail("Không tìm thấy hồ sơ trong phạm vi truy cập.", 404);
  }
  const assignments = await loadAssignments(caseId, userId);
  const inScope = Boolean(await loadEmployeeInScope(user, employeeId));
  const isSelf =
    Number(user.employee_id) === employeeId &&
    hasPermission(permissions, "ESS.SELF_PROFILE");
  const isHr =
    inScope && hasAnyPermission(permissions, DETAIL_HR_PERMISSIONS);
  const managerEmployeeId = Number(user.employee_id) || 0;
  let directManagerId = Number(employee.manager_id) || 0;
  if (caseId) {
    const [caseRows] = await db.query(
      `SELECT manager_employee_id_snapshot FROM contract_renewals WHERE id = ? LIMIT 1`,
      [caseId],
    );
    const snapshotId = Number(caseRows[0]?.manager_employee_id_snapshot) || 0;
    if (snapshotId > 0) directManagerId = snapshotId;
  }
  const isManager =
    managerEmployeeId > 0 &&
    managerEmployeeId !== employeeId &&
    directManagerId === managerEmployeeId;
  const actorRole = String(user.role_id || user.role || "").trim().toUpperCase();
  const isDirector = ["DIRECTOR", "SUPER_ADMIN"].includes(actorRole);
  const isCb =
    Boolean(caseId) &&
    hasAnyPermission(permissions, DETAIL_CB_PERMISSIONS) &&
    hasStage(assignments, CB_REVIEW_STAGE_CODE);
  const isApprover =
    isDirector ||
    isManager ||
    (Boolean(caseId) &&
      hasAnyPermission(permissions, DETAIL_APPROVAL_PERMISSIONS) &&
      hasStage(assignments, APPROVAL_STAGE_CODE));
  const isDrafter =
    Boolean(caseId) &&
    hasAnyPermission(permissions, [...DETAIL_HR_PERMISSIONS, ...DETAIL_CB_PERMISSIONS]) &&
    hasStage(assignments, DRAFT_STAGE);
  const isSigner =
    Boolean(caseId) &&
    hasStage(assignments, COMPANY_SIGN_STAGE) &&
    hasPermission(permissions, "HR.CONTRACT_SIGN");
  const isEmployeeSigner =
    Boolean(caseId) &&
    hasStage(assignments, EMPLOYEE_SIGN_STAGE) &&
    isSelf;
  const allowed =
    isSelf || isHr || isManager || isCb || isApprover || isDrafter ||
    isSigner || isEmployeeSigner;
  if (!allowed) throw fail("Bạn không có quyền xem hồ sơ tái ký này.", 403);

  return {
    role: isHr
      ? "HR"
      : isSelf
        ? "EMPLOYEE"
        : isManager
          ? "MANAGER"
          : isCb
            ? "CB"
            : isApprover
              ? "APPROVER"
              : isDrafter
                ? "DRAFTER"
                : "SIGNER",
    permissions: {
      view_full_profile: isHr || isSelf || isManager,
      view_salary: isHr || isSelf || isCb || isApprover || isDrafter,
      view_files: isHr || isSelf || isDrafter || isSigner || isApprover,
      view_attendance: isHr || isSelf || isManager,
      view_evaluation: isHr || isSelf || isManager || isApprover,
      view_rewards: isHr || isSelf || isManager,
      view_renewal_history: isHr || isSelf || isManager || isApprover || isDrafter,
      review_profile: isHr,
    },
    assignments,
  };
};
