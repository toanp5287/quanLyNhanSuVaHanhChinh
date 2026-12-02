import { db } from "../../config/database.js";
import {
  HR_EVALUATION_ACTION_CODE,
  MANAGER_EVALUATION_ACTION_CODE,
  EVALUATION_RESULTS,
  EVALUATION_STAGE_CODE,
  isContinueEvaluationResult,
  isSchemaMissingError,
  parsePositiveInt,
} from "./contract-renewals-common.js";
import {
  buildEvaluationScope,
  canUseEvaluationRole,
  parseEvaluationJson,
  resolveEvaluationRole,
} from "./contract-renewals-evaluations-common.js";

const EVALUATION_SUMMARY_FIELDS = `
  cr.id AS case_id,
  cr.case_code,
  cr.status AS case_status,
  cr.current_stage,
  cr.employee_intent,
  DATE_FORMAT(cr.employee_responded_at, '%Y-%m-%d %H:%i') AS employee_responded_at,
  cr.manager_recommendation,
  cr.manager_reason,
  DATE_FORMAT(cr.manager_evaluated_at, '%Y-%m-%d %H:%i') AS manager_evaluated_at,
  e.id AS employee_id,
  e.employee_code,
  e.full_name AS employee_name,
  e.manager_id AS current_manager_id,
  cr.manager_employee_id_snapshot,
  mgr.employee_code AS manager_code,
  mgr.full_name AS manager_name,
  mu.id AS manager_user_id,
  mu.username AS manager_username,
  d.name AS department_name,
  c.id AS contract_id,
  c.contract_code,
  DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date
`;

const fromClause = () => `
  FROM contract_renewals cr
  INNER JOIN employees e ON e.id = cr.employee_id
  INNER JOIN contracts c ON c.id = cr.old_contract_id
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN employees mgr ON mgr.id = COALESCE(cr.manager_employee_id_snapshot, e.manager_id)
  LEFT JOIN users mu ON mu.employee_id = mgr.id AND mu.is_active = 1
`;

const managerAssignmentFilter = (user) => ({
  clause: `EXISTS (
    SELECT 1 FROM contract_renewal_assignments a
    WHERE a.renewal_case_id = cr.id
      AND a.stage_code = ?
      AND a.assignee_user_id = ?
      AND ((cr.current_stage = ? AND a.is_current = 1 AND a.assignment_status IN ('ASSIGNED','IN_PROGRESS'))
           OR a.assignment_status = 'COMPLETED')
  )`,
  params: [
    EVALUATION_STAGE_CODE,
    parsePositiveInt(user?.user_id) || 0,
    EVALUATION_STAGE_CODE,
  ],
});

const buildConditions = (user, role, filters) => {
  const scope = buildEvaluationScope(user, role);
  const conditions = [
    "cr.is_open = 1",
    "cr.employee_responded_at IS NOT NULL",
    scope.clause,
  ];
  const params = [...scope.params];
  if (role === "MANAGER") {
    const assignment = managerAssignmentFilter(user);
    conditions.push(assignment.clause);
    params.push(...assignment.params);
  }

  if (filters.keyword) {
    const like = `%${filters.keyword}%`;
    conditions.push(
      "(cr.case_code LIKE ? OR c.contract_code LIKE ? OR e.employee_code LIKE ? OR e.full_name LIKE ?)",
    );
    params.push(like, like, like, like);
  }
  if (filters.departmentId) {
    conditions.push("e.department_id = ?");
    params.push(filters.departmentId);
  }
  return { conditions, params };
};

const fetchLogs = async (connection, caseIds) => {
  if (!caseIds.length) return new Map();
  const placeholders = caseIds.map(() => "?").join(", ");
  const [rows] = await connection.query(
    `SELECT
       l.renewal_case_id AS case_id,
       l.action_code,
       l.comment,
       l.payload_after,
       DATE_FORMAT(l.created_at, '%Y-%m-%d %H:%i') AS created_at,
       l.actor_user_id,
       l.actor_employee_id,
       l.actor_role_id,
       COALESCE(ev.full_name, u.username) AS evaluator_name
     FROM contract_renewal_logs l
     LEFT JOIN users u ON u.id = l.actor_user_id
     LEFT JOIN employees ev ON ev.id = u.employee_id
     WHERE l.renewal_case_id IN (${placeholders})
       AND l.action_code IN (?, ?)
     ORDER BY l.created_at DESC, l.id DESC`,
    [...caseIds, HR_EVALUATION_ACTION_CODE, MANAGER_EVALUATION_ACTION_CODE],
  );

  const logsByCase = new Map();
  rows.forEach((row) => {
    const list = logsByCase.get(Number(row.case_id)) || [];
    list.push({
      action_code: row.action_code,
      comment: row.comment || null,
      created_at: row.created_at || null,
      actor_user_id: row.actor_user_id ? Number(row.actor_user_id) : null,
      actor_employee_id: row.actor_employee_id
        ? Number(row.actor_employee_id)
        : null,
      actor_role_id: row.actor_role_id || null,
      evaluator_name: row.evaluator_name || null,
      payload: parseEvaluationJson(row.payload_after),
    });
    logsByCase.set(Number(row.case_id), list);
  });
  return logsByCase;
};

const buildEvaluationView = (row, logs = []) => {
  const hrLog = logs.find(
    (log) => log.action_code === HR_EVALUATION_ACTION_CODE,
  );
  const managerLog = logs.find(
    (log) => log.action_code === MANAGER_EVALUATION_ACTION_CODE,
  );
  const hr = hrLog
    ? {
        result: hrLog.payload.result || null,
        note: hrLog.payload.note || hrLog.comment || null,
        items: hrLog.payload.items || {},
        evaluator_name: hrLog.evaluator_name,
        evaluated_at: hrLog.created_at,
      }
    : null;
  const manager =
    managerLog || row.manager_evaluated_at
      ? {
          result: row.manager_recommendation
            ? String(row.manager_recommendation)
            : managerLog?.payload?.result || null,
          note:
            managerLog?.payload?.note ||
            row.manager_reason ||
            managerLog?.comment ||
            null,
          items: managerLog?.payload?.items || {},
          evaluator_name: managerLog?.evaluator_name || null,
          evaluated_at: row.manager_evaluated_at || managerLog?.created_at || null,
        }
      : null;
  const managerValid =
    Boolean(manager?.result) && EVALUATION_RESULTS.includes(manager.result);
  const hrValid = Boolean(hr?.result) && EVALUATION_RESULTS.includes(hr.result);
  const completed =
    managerValid &&
    (!hr || hrValid) &&
    manager.result !== "Yêu cầu bổ sung" &&
    hr?.result !== "Yêu cầu bổ sung";
  const readyForProposal =
    managerValid &&
    isContinueEvaluationResult(manager.result) &&
    (!hr || isContinueEvaluationResult(hr.result));

  return {
    ...row,
    evaluations: { hr, manager },
    evaluation_status: completed
      ? "EVALUATION_COMPLETED"
      : hr || manager
        ? "EVALUATION_IN_PROGRESS"
        : "EVALUATION_PENDING",
    ready_for_proposal: readyForProposal,
  };
};

export const listContractRenewalEvaluations = async (user, role, filters) => {
  if (!canUseEvaluationRole(user, role)) {
    throw Object.assign(new Error("Bạn không có quyền truy cập danh sách đánh giá này."), {
      status: 403,
    });
  }

  try {
    const { conditions, params } = buildConditions(user, role, filters);
    const where = `WHERE ${conditions.join(" AND ")}`;
    const [countRows] = await db.query(
      `SELECT COUNT(*) AS total ${fromClause()} ${where}`,
      params,
    );
    const total = Number(countRows[0]?.total || 0);
    const [rows] = await db.query(
      `SELECT ${EVALUATION_SUMMARY_FIELDS} ${fromClause()} ${where}
       ORDER BY cr.employee_responded_at DESC, cr.id DESC
       LIMIT ? OFFSET ?`,
      [...params, filters.limit, filters.offset],
    );
    const logsByCase = await fetchLogs(
      db,
      rows.map((row) => Number(row.case_id)),
    );
    const cases = rows.map((row) =>
      buildEvaluationView(
        {
          ...row,
          case_id: Number(row.case_id),
          employee_id: Number(row.employee_id),
          current_manager_id: row.current_manager_id
            ? Number(row.current_manager_id)
            : null,
          contract_id: row.contract_id ? Number(row.contract_id) : null,
        },
        logsByCase.get(Number(row.case_id)) || [],
      ),
    );

    return { total, cases, role };
  } catch (error) {
    if (isSchemaMissingError(error)) {
      return {
        total: 0,
        cases: [],
        role,
        limitations: [
          "Chưa có schema lưu lịch sử đánh giá tái ký. Cần triển khai migration đã review trước.",
        ],
      };
    }
    throw error;
  }
};

export const getContractRenewalEvaluationDetail = async (user, caseId) => {
  const caseIdValue = parsePositiveInt(caseId, null);
  if (!caseIdValue) throw Object.assign(new Error("Mã hồ sơ không hợp lệ."), { status: 400 });

  const accessClauses = [];
  const accessParams = [];
  if (canUseEvaluationRole(user, "HR")) {
    const hrScope = buildEvaluationScope(user, "HR");
    accessClauses.push(`(${hrScope.clause})`);
    accessParams.push(...hrScope.params);
  }
  if (canUseEvaluationRole(user, "MANAGER")) {
    const mgrScope = buildEvaluationScope(user, "MANAGER");
    const mgrAssignment = managerAssignmentFilter(user);
    accessClauses.push(`(${mgrScope.clause} AND ${mgrAssignment.clause})`);
    accessParams.push(...mgrScope.params, ...mgrAssignment.params);
  }
  if (!accessClauses.length) {
    throw Object.assign(new Error("Bạn không có quyền truy cập đánh giá tái ký."), {
      status: 403,
    });
  }

  try {
    const [rows] = await db.query(
      `SELECT ${EVALUATION_SUMMARY_FIELDS}
       ${fromClause()}
        WHERE cr.id = ?
           AND cr.is_open = 1
           AND cr.employee_responded_at IS NOT NULL
           AND (${accessClauses.join(" OR ")})
        LIMIT 1`,
      [caseIdValue, ...accessParams],
    );
    if (!rows.length) {
      throw Object.assign(new Error("Không tìm thấy hồ sơ đánh giá trong phạm vi của bạn."), {
        status: 404,
      });
    }
    const logs = await fetchLogs(db, [caseIdValue]);
    const detail = buildEvaluationView(
      { ...rows[0], case_id: caseIdValue },
      logs.get(caseIdValue) || [],
    );
    return {
      ...detail,
      history: (logs.get(caseIdValue) || []).map((log) => ({
        action_code: log.action_code,
        evaluator_name: log.evaluator_name,
        actor_user_id: log.actor_user_id,
        evaluated_at: log.created_at,
        result: log.payload.result || null,
        note: log.payload.note || log.comment || null,
        items: log.payload.items || {},
      })),
    };
  } catch (error) {
    if (isSchemaMissingError(error)) {
      throw Object.assign(
        new Error("Chưa có schema lưu lịch sử đánh giá tái ký. Cần triển khai migration đã review trước."),
        { status: 503 },
      );
    }
    throw error;
  }
};

export const parseEvaluationFilters = (query = {}) => {
  const page = parsePositiveInt(query.page, 1);
  const limit = Math.min(parsePositiveInt(query.limit, 20), 100);
  return {
    keyword: String(query.keyword || "").trim().slice(0, 200),
    departmentId: parsePositiveInt(query.department_id, null),
    page,
    limit,
    offset: (page - 1) * limit,
  };
};
