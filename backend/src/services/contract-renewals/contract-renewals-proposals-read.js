import { db } from "../../config/database.js";
import { buildScopeClause, fail, parsePositiveInt } from "./contract-renewals-common.js";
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
  c.insurance_salary
`;

const FROM_CLAUSE = `
  FROM contract_renewals cr
  INNER JOIN employees e ON e.id = cr.employee_id
  INNER JOIN contracts c ON c.id = cr.old_contract_id
  LEFT JOIN departments d ON d.id = e.department_id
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

const buildView = (row, eligibility, activeReturn = null) => ({
  ...row,
  case_id: Number(row.case_id),
  employee_id: Number(row.employee_id),
  old_contract_id: Number(row.old_contract_id),
  proposal: buildProposal(row),
  eligibility: eligibility || null,
  active_return: activeReturn,
  allowed_actions: {
    create: editable(row.proposal_status) && Boolean(eligibility?.ready_for_proposal),
    submit: editable(row.proposal_status) && Boolean(eligibility?.ready_for_proposal),
  },
});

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
  const scope = buildScopeClause(user);
  try {
    const [rows] = await db.query(
      `SELECT ${PROPOSAL_FIELDS} ${FROM_CLAUSE}
        WHERE cr.id = ?
          AND cr.is_open = 1
          AND cr.new_contract_id IS NULL
          AND cr.employee_intent = 'Đồng ý'
          AND cr.employee_responded_at IS NOT NULL
          AND ${scope.clause}
        LIMIT 1`,
      [caseIdValue, ...scope.params],
    );
    if (!rows.length) {
      throw fail("Không tìm thấy hồ sơ đề xuất trong phạm vi của bạn.", 404);
    }
    const eligibilityMap = await readProposalEligibility(db, [caseIdValue]);
    const activeReturn = await readActiveReturn(db, caseIdValue);
    return {
      ...buildView(rows[0], eligibilityMap.get(caseIdValue), activeReturn),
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
  const scope = buildScopeClause(user);
  const conditions = [
    "cr.is_open = 1",
    "cr.new_contract_id IS NULL",
    "cr.employee_intent = 'Đồng ý'",
    "cr.employee_responded_at IS NOT NULL",
    scope.clause,
  ];
  const params = [...scope.params];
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
      buildView(row, eligibilityMap.get(Number(row.case_id))),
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
