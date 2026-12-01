import { db } from "../../config/database.js";
import {
  buildScopeClause,
  fail,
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

export const getRenewalDraft = async (user, caseId) => {
  const caseIdValue = parsePositiveInt(caseId, null);
  if (!caseIdValue) throw fail("Mã hồ sơ không hợp lệ.", 400);
  const scope = buildScopeClause(user);
  try {
    const [rows] = await db.query(
      `SELECT cr.id AS case_id, cr.case_code, cr.status AS case_status,
              cr.current_stage, cr.proposal_status, cr.approval_status,
              cr.draft_status, cr.employee_review_status, cr.sign_status,
              cr.signed_at, cr.completion_status, cr.new_contract_id,
              DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
              cr.employee_id, e.employee_code, e.full_name AS employee_name,
              c.id AS old_contract_id, c.contract_code
         FROM contract_renewals cr
         INNER JOIN employees e ON e.id = cr.employee_id
         INNER JOIN contracts c ON c.id = cr.old_contract_id
        WHERE cr.id = ? AND ${scope.clause}
        LIMIT 1`,
      [caseIdValue, ...scope.params],
    );
    if (!rows.length) throw fail("Không tìm thấy hồ sơ trong phạm vi của bạn.", 404);
    const [versions, assignments, signatures] = await Promise.all([
      loadDraftVersions(db, caseIdValue),
      loadAssignments(db, caseIdValue),
      readRecordedSignatures(db, caseIdValue),
    ]);
    const draft = rows[0];
    return {
      ...draft,
      case_id: Number(draft.case_id),
      employee_id: Number(draft.employee_id),
      old_contract_id: Number(draft.old_contract_id),
      new_contract_id: draft.new_contract_id ? Number(draft.new_contract_id) : null,
      draft_status: normalizeText(draft.draft_status) || null,
      draft_status_label: draftStatusLabel(draft.draft_status),
      sign_status: normalizeText(draft.sign_status) || null,
      sign_status_label: signStatusLabel(draft.sign_status),
      versions,
      assignments,
      signatures,
      limitations: [
        "Phê duyệt đề xuất không đồng nghĩa với đã ký hợp đồng.",
        "Chỉ ghi nhận ký khi có bản ghi xác nhận ký hợp lệ từ cơ chế ký của hệ thống.",
        "Không tạo chữ ký điện tử giả và không ghi đè file/hợp đồng cũ.",
      ],
    };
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
