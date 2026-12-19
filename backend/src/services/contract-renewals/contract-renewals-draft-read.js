import { db } from "../../config/database.js";
import {
  buildScopeClause,
  ensureNormalizedRenewalStages,
  fail,
  isHrRenewalRole,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";
import { schemaFailure } from "./contract-renewals-proposals-common.js";
import { fetchProposalHistory } from "./contract-renewals-proposals-access.js";
import {
  draftStatusLabel,
  signStatusLabel,
} from "./contract-renewals-draft-common.js";
import { loadCaseForDraft } from "./contract-renewals-draft-access.js";
import { readRecordedSignatures } from "./contract-renewals-draft-state.js";
import { loadDraftVersions } from "./contract-renewals-draft-files.js";
import { ensureDeclineSchema } from "./contract-renewals-decline.service.js";

const loadAssignments = async (connection, caseId) => {
  const [rows] = await connection.query(
    `SELECT a.id AS assignment_id, a.stage_code, a.assignee_user_id,
            a.assignee_employee_id, a.assigned_by_user_id, a.assignment_status,
            a.is_current, a.assigned_at, a.accepted_at, a.completed_at,
            COALESCE(e.full_name, u.username, CONCAT('ID ', a.assignee_user_id)) AS assignee_name,
            DATE_FORMAT(a.assigned_at, '%Y-%m-%d %H:%i:%s') AS assigned_at_label,
            DATE_FORMAT(a.accepted_at, '%Y-%m-%d %H:%i:%s') AS accepted_at_label
       FROM contract_renewal_assignments a
       LEFT JOIN users u ON u.id = a.assignee_user_id
       LEFT JOIN employees e ON e.id = a.assignee_employee_id
      WHERE a.renewal_case_id = ?
      ORDER BY a.id ASC`,
    [caseId],
  );
  return rows.map((row) => ({
    ...row,
    assignment_id: Number(row.assignment_id),
    assignee_user_id: row.assignee_user_id ? Number(row.assignee_user_id) : null,
    assigned_by_user_id: row.assigned_by_user_id
      ? Number(row.assigned_by_user_id)
      : null,
    is_current: Boolean(row.is_current),
  }));
};

const loadDraftActors = async (connection, employeeId) => {
  const [drafters] = await connection.query(
    `SELECT DISTINCT u.id AS user_id, u.username, u.role_id, e.full_name, e.employee_code
       FROM users u
       INNER JOIN role_permissions rp ON rp.role_id = u.role_id
       INNER JOIN permissions p ON p.id = rp.permission_id
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE u.is_active = 1
        AND p.permission_code IN ('HR.CONTRACT_MANAGE', 'contract_renewal.review_salary')
      ORDER BY COALESCE(e.full_name, u.username) ASC`,
  );
  const [companySigners] = await connection.query(
    `SELECT DISTINCT u.id AS user_id, u.employee_id, u.username, u.role_id, e.full_name, e.employee_code
       FROM users u
       LEFT JOIN role_permissions rp ON rp.role_id = u.role_id
       LEFT JOIN permissions p ON p.id = rp.permission_id
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE u.is_active = 1
        AND (UPPER(u.role_id) = 'DIRECTOR' OR p.permission_code = 'HR.CONTRACT_SIGN')
      ORDER BY (UPPER(u.role_id) = 'DIRECTOR') DESC, u.id ASC`,
  );
  const [employeeUsers] = await connection.query(
    `SELECT u.id AS user_id, u.username, e.id AS employee_id, e.full_name, e.employee_code
       FROM users u
       INNER JOIN employees e ON e.id = u.employee_id
      WHERE e.id = ? AND u.is_active = 1
      ORDER BY u.id ASC
      LIMIT 1`,
    [Number(employeeId)],
  );
  const mappedCompanySigners = companySigners.map((r) => ({
    ...r,
    user_id: Number(r.user_id),
    employee_id: r.employee_id ? Number(r.employee_id) : null,
  }));
  const defaultCompanySigner =
    mappedCompanySigners.find((r) => String(r.role_id || "").toUpperCase() === "DIRECTOR") ||
    mappedCompanySigners[0] ||
    null;
  return {
    drafters: drafters.map((r) => ({ ...r, user_id: Number(r.user_id) })),
    company_signers: mappedCompanySigners,
    default_company_signer: defaultCompanySigner,
    employee_user: employeeUsers[0]
      ? { ...employeeUsers[0], user_id: Number(employeeUsers[0].user_id), employee_id: Number(employeeUsers[0].employee_id) }
      : null,
  };
};

const loadNewContractSummary = async (connection, newContractId) => {
  if (!newContractId) return null;
  try {
    const [rows] = await connection.query(
      `SELECT id, contract_code, contract_type,
              DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
              DATE_FORMAT(effective_date, '%Y-%m-%d') AS effective_date,
              DATE_FORMAT(signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
              signed_salary, insurance_salary, status, approval_status, note,
              previous_contract_id, renewal_case_id
         FROM contracts
        WHERE id = ? LIMIT 1`,
      [Number(newContractId)],
    );
    return rows[0] || null;
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR" || /unknown column/i.test(String(err?.message || ""))) {
      const [rows] = await connection.query(
        `SELECT id, contract_code, contract_type,
                DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
                DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
                DATE_FORMAT(signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
                signed_salary, insurance_salary, status, approval_status, note,
                previous_contract_id, renewal_case_id
           FROM contracts
          WHERE id = ? LIMIT 1`,
        [Number(newContractId)],
      );
      return rows[0] || null;
    }
    throw err;
  }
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

const DRAFT_CASE_SELECT = `
  SELECT cr.id AS case_id, cr.case_code, cr.status AS case_status,
         cr.current_stage, cr.proposal_status, cr.approval_status,
         cr.employee_intent, cr.manager_recommendation, cr.manager_reason,
         cr.evaluation_snapshot,
         cr.draft_status, cr.employee_review_status, cr.employee_review_note,
         cr.decline_reason,
         DATE_FORMAT(cr.declined_at, '%Y-%m-%d %H:%i:%s') AS declined_at,
         COALESCE(cr.renewal_round, 1) AS renewal_round,
         cr.previous_renewal_case_id,
         cr.sign_status,
         DATE_FORMAT(cr.signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
         cr.completion_status, cr.new_contract_id,
         cr.proposed_contract_type,
         DATE_FORMAT(cr.proposed_start_date, '%Y-%m-%d') AS proposed_start_date,
         DATE_FORMAT(cr.proposed_end_date, '%Y-%m-%d') AS proposed_end_date,
         cr.proposed_signed_salary, cr.proposed_insurance_salary,
         cr.proposal_note,
         DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
         cr.employee_id, e.employee_code, e.full_name AS employee_name,
         c.id AS old_contract_id, c.contract_code,
         c.contract_type AS old_contract_type,
         DATE_FORMAT(c.start_date, '%Y-%m-%d') AS old_start_date,
         DATE_FORMAT(COALESCE(c.end_date, cr.old_contract_end_date), '%Y-%m-%d') AS old_end_date,
         c.signed_salary AS old_signed_salary,
         c.insurance_salary AS old_insurance_salary,
         c.note AS old_note
    FROM contract_renewals cr
    INNER JOIN employees e ON e.id = cr.employee_id
    LEFT JOIN contracts c ON c.id = cr.old_contract_id
`;

const mapDraftPayload = async (draft, caseIdValue) => {
  const [versions, assignments, signatures, actors, newContract] = await Promise.all([
    loadDraftVersions(db, caseIdValue).catch(() => []),
    loadAssignments(db, caseIdValue).catch(() => []),
    readRecordedSignatures(db, caseIdValue).catch(() => []),
    loadDraftActors(db, draft.employee_id).catch(() => ({
      drafters: [],
      company_signers: [],
      default_company_signer: null,
      employee_user: null,
    })),
    loadNewContractSummary(db, draft.new_contract_id).catch(() => null),
  ]);
  const evalSnapshot = parseJsonSafe(draft.evaluation_snapshot);
  const managerRecommendation =
    draft.manager_recommendation || evalSnapshot?.recommendation || null;
  const conditionalGoals = evalSnapshot?.conditional_goals || null;
  return {
    ...draft,
    case_id: Number(draft.case_id),
    employee_id: Number(draft.employee_id),
    old_contract_id: Number(draft.old_contract_id),
    new_contract_id: draft.new_contract_id ? Number(draft.new_contract_id) : null,
    new_contract: newContract,
    actors,
    manager_recommendation: managerRecommendation,
    conditional_goals: conditionalGoals,
    is_special_circumstance: Boolean(evalSnapshot?.is_special_circumstance),
    draft_status: normalizeText(draft.draft_status) || null,
    draft_status_label: draftStatusLabel(draft.draft_status),
    sign_status: normalizeText(draft.sign_status) || null,
    sign_status_label: signStatusLabel(draft.sign_status),
    versions,
    assignments,
    signatures,
    limitations: [
      "Hợp đồng cũ và toàn bộ lịch sử được giữ nguyên.",
      "Hợp đồng mới chỉ có hiệu lực sau khi hoàn tất ký kết & lưu trữ.",
    ],
  };
};

export const getRenewalDraft = async (user, caseId) => {
  await ensureNormalizedRenewalStages();
  await ensureDeclineSchema();
  const caseIdValue = parsePositiveInt(caseId, null);
  if (!caseIdValue) throw fail("Mã hồ sơ không hợp lệ.", 400);
  const scope = buildScopeClause(user);
  try {
    const [rows] = await db.query(
      `${DRAFT_CASE_SELECT}
        WHERE cr.id = ? AND ${scope.clause}
        LIMIT 1`,
      [caseIdValue, ...scope.params],
    );
    if (!rows.length) throw fail("Không tìm thấy hồ sơ trong phạm vi của bạn.", 404);
    return mapDraftPayload(rows[0], caseIdValue);
  } catch (error) {
    if (error.status) throw error;
    if (
      error.code === "ER_BAD_FIELD_ERROR" ||
      error.code === "ER_NO_SUCH_TABLE" ||
      /unknown column|doesn't exist/i.test(String(error.message || ""))
    ) {
      throw schemaFailure(error, "đọc hợp đồng dự thảo tái ký");
    }
    throw error;
  }
};

export const getEmployeeRenewalDraft = async (user, caseId) => {
  await ensureDeclineSchema();
  const caseIdValue = parsePositiveInt(caseId, null);
  if (!caseIdValue) throw fail("Mã hồ sơ không hợp lệ.", 400);
  let employeeId = parsePositiveInt(user?.employee_id, null);
  if (!employeeId && user?.user_id) {
    const [uRows] = await db
      .query("SELECT employee_id FROM users WHERE id = ? LIMIT 1", [Number(user.user_id)])
      .catch(() => [[]]);
    employeeId = parsePositiveInt(uRows[0]?.employee_id, null);
  }
  if (!employeeId) throw fail("Tài khoản chưa gắn với hồ sơ nhân viên.", 403);
  try {
    const [rows] = await db.query(
      `${DRAFT_CASE_SELECT}
        WHERE cr.id = ? AND cr.employee_id = ?
        LIMIT 1`,
      [caseIdValue, employeeId],
    );
    if (!rows.length) throw fail("Bạn không có quyền xem hồ sơ hợp đồng này.", 403);
    return await mapDraftPayload(rows[0], caseIdValue);
  } catch (error) {
    if (error.status) throw error;
    if (
      error.code === "ER_BAD_FIELD_ERROR" ||
      error.code === "ER_NO_SUCH_TABLE" ||
      /unknown column|doesn't exist/i.test(String(error.message || ""))
    ) {
      throw schemaFailure(error, "đọc hợp đồng mới cho nhân viên");
    }
    throw error;
  }
};

export const downloadRenewalDraftFile = async (user, caseId, fileId) => {
  const caseIdValue = parsePositiveInt(caseId, null);
  const fileIdValue = parsePositiveInt(fileId, null);
  if (!caseIdValue || !fileIdValue) {
    throw fail("Mã hồ sơ hoặc mã tệp không hợp lệ.", 400);
  }
  const [caseRows] = await db.query(
    `SELECT cr.id, cr.employee_id, cf.id AS file_id, cf.file_name, cf.file_path
       FROM contract_renewals cr
       INNER JOIN contract_files cf ON cf.renewal_case_id = cr.id AND cf.id = ?
       INNER JOIN employees e ON e.id = cr.employee_id
      WHERE cr.id = ?
      LIMIT 1`,
    [fileIdValue, caseIdValue],
  );
  if (!caseRows.length) {
    throw fail("Không tìm thấy tệp hợp đồng thuộc hồ sơ này.", 404);
  }
  const row = caseRows[0];
  const isOwner = Number(user?.employee_id) === Number(row.employee_id);
  if (!isOwner && !isHrRenewalRole(user)) {
    throw fail("Bạn không có quyền tải tệp hợp đồng này.", 403);
  }
  if (!isOwner) {
    const scope = buildScopeClause(user);
    const [scoped] = await db.query(
      `SELECT cr.id
         FROM contract_renewals cr
         INNER JOIN employees e ON e.id = cr.employee_id
        WHERE cr.id = ? AND ${scope.clause} LIMIT 1`,
      [caseIdValue, ...scope.params],
    );
    if (!scoped.length) throw fail("Không tìm thấy hồ sơ trong phạm vi của bạn.", 404);
  }
  return row;
};

export const getRenewalDraftHistory = async (caseId) => {
  const caseIdValue = parsePositiveInt(caseId, null);
  if (!caseIdValue) throw fail("Mã hồ sơ không hợp lệ.", 400);
  const logs = await fetchProposalHistory(caseIdValue);
  return {
    case_id: caseIdValue,
    logs,
    limitations: [
      "Lịch sử soạn thảo, phân công, xem xét và ký được lưu append-only.",
      "Có thể xem lịch sử sau khi hồ sơ hoàn tất.",
    ],
  };
};

export const getDraftCaseForActor = loadCaseForDraft;
