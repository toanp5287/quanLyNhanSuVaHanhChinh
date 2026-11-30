import { fail, normalizeText } from "./contract-renewals-common.js";

export const CB_STAGE_CODE = "STEP_7_CB_REVIEW";
export const APPROVAL_STAGE_CODE = "STEP_8_APPROVAL";
export const CB_REVIEW_ACTION = "STEP_7_CB_REVIEW_RECORDED";
export const CB_RETURN_ACTION = "STEP_7_CB_RETURNED_FOR_SUPPLEMENT";
export const APPROVAL_ACTION = "STEP_8_APPROVAL_RECORDED";
export const APPROVAL_RETURN_ACTION =
  "STEP_8_APPROVAL_RETURNED_FOR_SUPPLEMENT";
export const APPROVAL_REJECT_ACTION = "STEP_8_APPROVAL_REJECTED";
export const RESUBMIT_ACTION = "STEP_6_PROPOSAL_RESUBMITTED";
export const PROPOSAL_ACTION_NOTIFICATION =
  "CONTRACT_RENEWAL_PROPOSAL_ACTION";

export const CB_DECISIONS = ["CONFIRM", "RETURN", "CANNOT_CONFIRM"];
export const APPROVAL_DECISIONS = ["APPROVE", "REJECT", "RETURN"];

export const RETURN_ACTION_CODES = new Set([
  CB_RETURN_ACTION,
  APPROVAL_RETURN_ACTION,
]);

const REQUIRED_REASON_DECISIONS = new Set([
  "RETURN",
  "CANNOT_CONFIRM",
  "REJECT",
]);

export const normalizeDecisionInput = (body = {}, allowed = []) => {
  const caseId = Number(body.case_id);
  if (!Number.isInteger(caseId) || caseId <= 0) {
    throw fail("Mã hồ sơ không hợp lệ.", 400);
  }
  const decision = normalizeText(body.decision).toUpperCase();
  if (!allowed.includes(decision)) {
    throw fail("Quyết định xử lý không hợp lệ.", 400);
  }
  const reason = normalizeText(body.reason).slice(0, 5000);
  if (REQUIRED_REASON_DECISIONS.has(decision) && !reason) {
    throw fail("Vui lòng ghi rõ lý do xử lý.", 400);
  }
  return { caseId, decision, reason };
};

export const buildReturnedTo = (context) => ({
  stage_code: context.stageCode,
  step_code: context.stepCode || context.stageCode,
  role: context.role || null,
  from_action_code: context.actionCode,
  from_log_id: context.logId || null,
  requested_by_user_id: Number(context.actorUserId) || null,
  requested_by_role: context.actorRoleId || null,
  reason: context.reason || null,
  active_state: "ACTIVE",
  created_at: new Date().toISOString(),
});

export const decisionLabel = (decision) =>
  ({
    CONFIRM: "C&B xác nhận",
    RETURN: "Yêu cầu HR bổ sung",
    CANNOT_CONFIRM: "C&B không thể xác nhận",
    APPROVE: "Phê duyệt",
    REJECT: "Từ chối",
  })[decision] || decision;

export const statusForDecision = (decision) => {
  if (decision === "CONFIRM") return "APPROVAL";
  if (decision === "RETURN" || decision === "CANNOT_CONFIRM") {
    return "RETURNED_FOR_SUPPLEMENT";
  }
  if (decision === "APPROVE" || decision === "REJECT") return "CLOSED";
  return null;
};

export const stageForReturn = (stageCode) =>
  stageCode === APPROVAL_STAGE_CODE ? APPROVAL_STAGE_CODE : CB_STAGE_CODE;

export const cbReviewStatusForDecision = (decision) =>
  ({
    CONFIRM: "CONFIRMED",
    RETURN: "RETURNED_FOR_SUPPLEMENT",
    CANNOT_CONFIRM: "CANNOT_CONFIRM",
  })[decision] || decision;

export const approvalStatusForDecision = (decision) =>
  ({
    APPROVE: "APPROVED",
    REJECT: "REJECTED",
    RETURN: "RETURNED_FOR_SUPPLEMENT",
  })[decision] || decision;
