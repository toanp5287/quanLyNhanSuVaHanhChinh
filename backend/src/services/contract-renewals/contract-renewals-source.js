import { getContractRenewalCaseDetail } from "./contract-renewals-case-detail.js";
import {
  EVALUATION_STAGE_CODE,
  fail,
  isHrRenewalRole,
  isSchemaMissingError,
  parsePositiveInt,
} from "./contract-renewals-common.js";
import {
  safeRead,
  section,
  unavailable,
} from "./contract-renewals-detail-access.js";
import { evaluateRenewalEligibility } from "./contract-renewals-eligibility.js";

const APPROVED_PROPOSAL_SQL = `
  SELECT cr.id AS case_id, cr.case_code,
         cr.proposal_status, cr.approval_status,
         cr.current_stage, cr.status AS case_status,
         cr.proposed_contract_type,
         DATE_FORMAT(cr.proposed_start_date, '%Y-%m-%d') AS proposed_start_date,
         DATE_FORMAT(cr.proposed_end_date, '%Y-%m-%d') AS proposed_end_date,
         cr.proposed_signed_salary, cr.proposed_insurance_salary,
         cr.proposed_allowances_json, cr.proposed_job_title,
         cr.proposed_job_details_json, cr.proposed_work_location_json,
         cr.proposed_working_time_json, cr.proposed_insurance_json,
         cr.proposed_changes_json, cr.proposal_reason, cr.proposal_note,
         DATE_FORMAT(cr.approved_at, '%Y-%m-%d %H:%i:%s') AS approved_at,
         cr.approval_note, cr.draft_status, cr.employee_review_status,
         cr.sign_status, cr.completion_status, cr.new_contract_id,
         DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
    FROM contract_renewals cr
   WHERE cr.id = ? AND cr.old_contract_id = ?
   LIMIT 1
`;

const DRAFT_CONTRACT_SQL = `
  SELECT c.id, c.contract_code, c.contract_type,
         DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
         DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
         c.signed_salary, c.insurance_salary, c.status, c.approval_status,
          c.note, c.renewal_case_id, c.previous_contract_id,
          (SELECT cf.file_name FROM contract_files cf WHERE cf.contract_id = c.id ORDER BY cf.id DESC LIMIT 1) AS draft_file_name

    FROM contracts c
   WHERE c.previous_contract_id = ?
   ORDER BY c.id DESC
   LIMIT 1
`;

const SIGNED_FILE_SQL = `
  SELECT cs.id AS signature_id, cs.contract_id, cs.signer_id, cs.signer_name,
         cs.signature_method, cs.result,
         DATE_FORMAT(cs.signed_at, '%Y-%m-%d %H:%i:%s') AS signed_at,
         cs.file_id, cs.version_no, cf.file_name, cf.file_path
    FROM contract_signatures cs
    LEFT JOIN contract_files cf ON cf.id = cs.file_id
   WHERE cs.contract_id = ? AND cs.result = 'SUCCESS'
   ORDER BY cs.signed_at DESC, cs.id DESC
   LIMIT 20
`;

export const getRenewalContractSource = async (user, params = {}) => {
  const contractId = parsePositiveInt(params.contract_id, null);
  const caseId = parsePositiveInt(params.case_id, null);
  if (!contractId) throw fail("Thiếu mã hợp đồng cần xem.", 400);

  const eligibility = await evaluateRenewalEligibility(
    user,
    contractId,
    parsePositiveInt(params.expiring_within_days, 90),
  );
  let detail;
  try {
    detail = await getContractRenewalCaseDetail(
      user,
      caseId ? { case_id: caseId } : { contract_id: contractId },
    );
  } catch (error) {
    if (isSchemaMissingError(error)) {
      throw fail("Chưa có schema dữ liệu tái ký để xem hợp đồng cũ.", 503);
    }
    throw error;
  }
  if (caseId && Number(detail.contract_id) !== contractId) {
    throw fail("Hồ sơ tái ký không thuộc hợp đồng đã chọn.", 409);
  }

  const approvedProposal = detail.case_id
    ? await safeRead(
        APPROVED_PROPOSAL_SQL,
        [detail.case_id, contractId],
        "contract_renewals (đề xuất/phê duyệt)",
        true,
      )
    : unavailable("Chưa có hồ sơ tái ký cho hợp đồng này.");
  const signedFiles = await safeRead(
    SIGNED_FILE_SQL,
    [contractId],
    "contract_signatures / contract_files",
    detail.permissions?.view_files,
  );
  const draftContract = await safeRead(
    DRAFT_CONTRACT_SQL,
    [contractId],
    "contracts (bản dự thảo tái ký)",
  );
  const proposalRow = approvedProposal.items?.[0] || null;
  if (proposalRow && proposalRow.approval_status !== "APPROVED") {
    approvedProposal.message = "Đề xuất chưa được phê duyệt để tạo hợp đồng mới.";
  }
  const oldCompensation = detail.compensation?.items?.[0] || {};
  const currentCase = detail.current_renewal?.items?.[0] || {};
  const isHr = isHrRenewalRole(user);
  const canSendIntent = Boolean(
    isHr &&
      detail.case_id &&
      !currentCase.employee_responded_at &&
      !currentCase.employee_intent,
  );
  const stepMatch = String(currentCase.current_stage || "").match(/STEP_(\d+)/);
  const currentStep = stepMatch ? Number(stepMatch[1]) : 0;
  const canRequestEvaluation = Boolean(
    isHr &&
      detail.case_id &&
      currentCase.employee_intent === "Đồng ý" &&
      !currentCase.manager_evaluated_at &&
      currentStep < 5 &&
      (currentCase.manager_user_id || currentCase.manager_username),
  );

  const groups = {
    employee_profile: detail.employee,
    current_contract: {
      ...detail.current_contract,
      compensation: detail.compensation,
      eligibility,
    },
    related_files: {
      contract_files: detail.contract_files,
      signed_files: signedFiles,
    },
    contract_history: detail.change_history,
    attendance_leave: detail.attendance_leave_violations,
    rewards_discipline: detail.rewards_discipline,
    renewal_history: detail.prior_renewals,
    processing_history: {
      current_case: detail.current_renewal,
      approved_proposal: approvedProposal,
      evaluation: detail.evaluation,
    },
  };

  return {
    contract_id: contractId,
    case_id: detail.case_id,
    case_code: detail.current_renewal?.items?.[0]?.case_code || null,
    employee_id: detail.employee_id,
    role: detail.role,
    permissions: detail.permissions,
    draft_contract: draftContract.items?.[0] || null,
    contract_source: "contracts join employees (nguồn hợp đồng hiện hành)",
    can_create_case: Boolean(isHr && eligibility.eligible && !detail.case_id),
    can_send_intent: canSendIntent,
    can_request_evaluation: canRequestEvaluation,
    auto_fill: {
      employee_id: detail.employee_id,
      old_contract_id: contractId,
      proposed_contract_type: proposalRow?.proposed_contract_type || null,
      proposed_start_date: proposalRow?.proposed_start_date || null,
      proposed_end_date: proposalRow?.proposed_end_date || null,
      proposed_signed_salary: proposalRow?.proposed_signed_salary ?? oldCompensation.contract_signed_salary ?? null,
      proposed_insurance_salary: proposalRow?.proposed_insurance_salary ?? oldCompensation.contract_insurance_salary ?? null,
      proposed_allowances_json: proposalRow?.proposed_allowances_json || null,
      proposed_job_title: proposalRow?.proposed_job_title || null,
      proposed_changes_json: proposalRow?.proposed_changes_json || null,
    },
    groups,
    generated_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    limitations: detail.limitations,
  };
};

export const getRenewalSourceSnapshot = async (user, params = {}) => {
  const source = await getRenewalContractSource(user, params);
  return section(
    [
      {
        contract_id: source.contract_id,
        case_id: source.case_id,
        auto_fill: source.auto_fill,
        draft_contract: source.draft_contract,
        groups: source.groups,
      },
    ],
    "contracts / employees / contract_files / contract_renewals",
    source.generated_at,
  );
};
