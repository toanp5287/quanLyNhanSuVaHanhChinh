import { db } from "../../config/database.js";
import {
  buildScopeClause,
  fail,
  isHrRenewalRole,
  parsePositiveInt,
} from "./contract-renewals-common.js";
import {
  PROPOSAL_STATUSES,
  parseProposalFilters,
  schemaFailure,
  serializeProposalValue,
} from "./contract-renewals-proposals-common.js";
import {
  readProposalEligibility,
  wrapProposalSchemaError,
} from "./contract-renewals-proposals-resolver.js";
import { readActiveReturn } from "./contract-renewals-proposals-return.js";
import {
  fetchProposalHistory,
  normalizeHistoryCaseId,
} from "./contract-renewals-proposals-access.js";

const PROPOSAL_FIELDS = `
  cr.id AS case_id,
  cr.case_code,
  cr.status AS case_status,
  cr.current_stage,
  cr.proposal_status,
  cr.approval_status,
  cr.manager_recommendation,
  cr.evaluation_snapshot,
  cr.proposed_contract_type,
  DATE_FORMAT(cr.proposed_start_date, '%Y-%m-%d') AS proposed_start_date,
  DATE_FORMAT(cr.proposed_end_date, '%Y-%m-%d') AS proposed_end_date,
  cr.proposed_signed_salary,
  cr.proposed_insurance_salary,
  cr.proposed_allowances_json,
  cr.proposed_job_title,
  cr.proposed_job_details_json,
  cr.proposed_work_location_json,
  cr.proposed_working_time_json,
  cr.proposed_insurance_json,
  cr.proposed_changes_json,
  cr.proposal_reason,
  cr.proposal_note,
  DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
  e.id AS employee_id,
  e.employee_code,
  e.full_name AS employee_name,
  d.name AS department_name,
  c.id AS old_contract_id,
  c.contract_code,
  c.contract_type,
  DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date,
  c.signed_salary,
  c.insurance_salary,
  COALESCE(cr.manager_employee_id_snapshot, e.manager_id) AS direct_manager_employee_id,
  mgr.employee_code AS manager_code,
  mgr.full_name AS manager_name
`;

const FROM_CLAUSE = `
  FROM contract_renewals cr
  INNER JOIN employees e ON e.id = cr.employee_id
  INNER JOIN contracts c ON c.id = cr.old_contract_id
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN employees mgr ON mgr.id = COALESCE(cr.manager_employee_id_snapshot, e.manager_id)
`;

const editable = (status) =>
  status === null || status === "DRAFT" || status === "RETURNED_FOR_SUPPLEMENT";

const statusLabel = (status) =>
  ({
    DRAFT: "Nháp",
    RETURNED_FOR_SUPPLEMENT: "Trả bổ sung",
    SUBMITTED: "Đã gửi",
    CB_REVIEW: "Chờ C&B",
    APPROVAL: "Chờ phê duyệt",
    CLOSED: "Đã đóng",
  })[status] || "Chưa lập";

const buildProposal = (row) => {
  if (!row.proposal_status) return null;
  const proposal = {
    proposal_status: row.proposal_status,
    editable: editable(row.proposal_status),
    status_label: statusLabel(row.proposal_status),
    updated_at: row.updated_at || null,
  };
  [
    "proposed_contract_type",
    "proposed_start_date",
    "proposed_end_date",
    "proposed_signed_salary",
    "proposed_insurance_salary",
    "proposed_allowances_json",
    "proposed_job_title",
    "proposed_job_details_json",
    "proposed_work_location_json",
    "proposed_working_time_json",
    "proposed_insurance_json",
    "proposed_changes_json",
    "proposal_reason",
    "proposal_note",
  ].forEach((field) => {
    proposal[field] = serializeProposalValue(field, row[field] ?? null);
  });
  return proposal;
};

const buildAutoFillProposal = (row) => {
  const autoFill = {};
  [
    "proposed_contract_type",
    "proposed_start_date",
    "proposed_end_date",
    "proposed_signed_salary",
    "proposed_insurance_salary",
    "proposed_allowances_json",
    "proposed_job_title",
    "proposed_job_details_json",
    "proposed_work_location_json",
    "proposed_working_time_json",
    "proposed_insurance_json",
    "proposed_changes_json",
    "proposal_reason",
    "proposal_note",
  ].forEach((field) => {
    autoFill[field] = serializeProposalValue(field, row[field] ?? null);
  });
  return autoFill;
};

const parseJsonSafe = (raw) => {
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const buildProposalAccessClause = (user) => {
  const actorRole = String(user?.role_id || user?.role || "").trim().toUpperCase();
  if (["DIRECTOR", "SUPER_ADMIN"].includes(actorRole)) {
    return { clause: "1 = 1", params: [] };
  }
  const isHr = isHrRenewalRole(user);
  const managerEmployeeId = parsePositiveInt(user?.employee_id, null);
  const directManagerClause =
    "COALESCE(cr.manager_employee_id_snapshot, e.manager_id) = ? AND cr.employee_id <> ?";
  if (isHr) {
    const scope = buildScopeClause(user);
    if (managerEmployeeId) {
      return {
        clause: `((${scope.clause}) OR (${directManagerClause}))`,
        params: [...scope.params, managerEmployeeId, managerEmployeeId],
      };
    }
    return scope;
  }
  if (managerEmployeeId) {
    return {
      clause: `(${directManagerClause})`,
      params: [managerEmployeeId, managerEmployeeId],
    };
  }
  throw fail("Bạn không có quyền xem danh sách đề xuất tái ký.", 403);
};

const buildView = (row, eligibility, activeReturn = null, user = null) => {
  const directManagerEmployeeId = parsePositiveInt(
    row.direct_manager_employee_id,
    null,
  );
  const currentEmployeeId = parsePositiveInt(user?.employee_id, null);
  const actorRole = String(user?.role_id || user?.role || "").trim().toUpperCase();
  const isDirector = ["DIRECTOR", "SUPER_ADMIN"].includes(actorRole);
  const isSelf = Boolean(
    currentEmployeeId && currentEmployeeId === Number(row.employee_id),
  );
  const isDirectManager = Boolean(
    currentEmployeeId &&
      directManagerEmployeeId &&
      currentEmployeeId === directManagerEmployeeId &&
      currentEmployeeId !== Number(row.employee_id),
  );
  const canApprove = Boolean(
    isDirector && !isSelf && row.proposal_status === "APPROVAL",
  );
  const evalSnapshot = parseJsonSafe(row.evaluation_snapshot);
  const managerRecommendation =
    row.manager_recommendation || evalSnapshot?.recommendation || null;
  const conditionalGoals = evalSnapshot?.conditional_goals || null;
  return {
    ...row,
    case_id: Number(row.case_id),
    employee_id: Number(row.employee_id),
    old_contract_id: Number(row.old_contract_id),
    direct_manager_employee_id: directManagerEmployeeId,
    manager_code: row.manager_code || null,
    manager_name: row.manager_name || null,
    approval_status: row.approval_status || null,
    manager_recommendation: managerRecommendation,
    conditional_goals: conditionalGoals,
    is_special_circumstance: Boolean(evalSnapshot?.is_special_circumstance),
    special_circumstance_reason: evalSnapshot?.special_circumstance_reason || null,
    employee_feedback: evalSnapshot?.employee_feedback || null,
    is_direct_manager: isDirectManager,
    is_director: isDirector,
    can_approve: canApprove,
    proposal: buildProposal(row),
    auto_fill: buildAutoFillProposal(row),
    eligibility: eligibility || null,
    active_return: activeReturn,
    allowed_actions: {
      create: editable(row.proposal_status) && Boolean(eligibility?.ready_for_proposal),
      submit: editable(row.proposal_status) && Boolean(eligibility?.ready_for_proposal),
      approve: canApprove,
      return_proposal: canApprove,
      reject: canApprove,
    },
  };
};

const loadRows = async (connection, conditions, params, limit, offset) => {
  const [rows] = await connection.query(
    `SELECT ${PROPOSAL_FIELDS} ${FROM_CLAUSE}
      WHERE ${conditions.join(" AND ")}
      ORDER BY cr.updated_at DESC, cr.id DESC
      LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  return rows;
};

export const getContractRenewalProposal = async (user, caseId) => {
  const caseIdValue = parsePositiveInt(caseId, null);
  if (!caseIdValue) throw fail("Mã hồ sơ không hợp lệ.", 400);
  const access = buildProposalAccessClause(user);
  try {
    const [rows] = await db.query(
      `SELECT ${PROPOSAL_FIELDS} ${FROM_CLAUSE}
        WHERE cr.id = ?
          AND cr.is_open = 1
          AND cr.employee_intent = 'Đồng ý'
          AND cr.employee_responded_at IS NOT NULL
          AND ${access.clause}
        LIMIT 1`,
      [caseIdValue, ...access.params],
    );
    if (!rows.length) {
      throw fail("Không tìm thấy hồ sơ đề xuất trong phạm vi của bạn.", 404);
    }
    const eligibilityMap = await readProposalEligibility(db, [caseIdValue]);
    const activeReturn = await readActiveReturn(db, caseIdValue);
    return {
      ...buildView(rows[0], eligibilityMap.get(caseIdValue), activeReturn, user),
      limitations: [
        "Không tự tạo hợp đồng mới khi chưa phê duyệt.",
        "Không cập nhật status/current_stage/result_code của hồ sơ ở bước lập đề xuất.",
      ],
    };
  } catch (error) {
    if (error.status) throw error;
    if (error.code === "ER_BAD_FIELD_ERROR" || /unknown column/i.test(error.message)) {
      throw schemaFailure(error, "đọc đề xuất tái ký");
    }
    wrapProposalSchemaError(error, "đọc đề xuất tái ký");
  }
};

export const listContractRenewalProposals = async (user, query = {}) => {
  const filters = parseProposalFilters(query);
  const access = buildProposalAccessClause(user);
  const conditions = [
    "cr.is_open = 1",
    "cr.employee_intent = 'Đồng ý'",
    "cr.employee_responded_at IS NOT NULL",
    access.clause,
  ];
  const params = [...access.params];
  if (filters.keyword) {
    const like = `%${filters.keyword}%`;
    conditions.push(
      "(cr.case_code LIKE ? OR c.contract_code LIKE ? OR e.employee_code LIKE ? OR e.full_name LIKE ?)",
    );
    params.push(like, like, like, like);
  }
  if (filters.status !== "ALL" && PROPOSAL_STATUSES.includes(filters.status)) {
    conditions.push("cr.proposal_status = ?");
    params.push(filters.status);
  }
  try {
    const offset = (filters.page - 1) * filters.limit;
    const rows = await loadRows(
      db,
      conditions,
      params,
      filters.limit,
      offset,
    );
    const eligibilityMap = await readProposalEligibility(
      db,
      rows.map((row) => Number(row.case_id)),
    );
    const cases = rows.map((row) =>
      buildView(row, eligibilityMap.get(Number(row.case_id)), null, user),
    );
    return {
      total: cases.length,
      cases,
      filters,
      limitations: [
        "Danh sách gồm hồ sơ nhân viên đã đồng ý trong phạm vi quyền của bạn.",
      ],
    };
  } catch (error) {
    if (error.code === "ER_BAD_FIELD_ERROR" || /unknown column/i.test(error.message)) {
      throw schemaFailure(error, "liệt kê đề xuất tái ký");
    }
    wrapProposalSchemaError(error, "liệt kê đề xuất tái ký");
  }
};

export const getContractRenewalProposalHistory = async (caseId) => {
  const caseIdValue = normalizeHistoryCaseId(caseId);
  try {
    const logs = await fetchProposalHistory(caseIdValue);
    return {
      case_id: caseIdValue,
      logs,
      limitations: [
        "Lịch sử được ghi append-only; không ghi đè evaluation hoặc hợp đồng cũ.",
        "Phê duyệt không đồng nghĩa với đã ký hợp đồng mới.",
      ],
    };
  } catch (error) {
    wrapProposalSchemaError(error, "đọc lịch sử đề xuất tái ký");
  }
};
