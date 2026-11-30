import {
  fail,
  normalizeText,
} from "./contract-renewals-common.js";
import { PROPOSAL_STAGE_CODE } from "./contract-renewals-proposals-common.js";
import {
  insertProposalNotification,
  resolveProposalRecipient,
} from "./contract-renewals-proposals-resolver.js";
import { assertStageActor } from "./contract-renewals-proposals-access.js";
import {
  assertExpectedUpdate,
  buildActorContext,
  findIdempotentLog,
  insertProposalLog,
  loadCaseForProposal,
  requireIdempotencyKey,
  runProposalWrite,
} from "./contract-renewals-proposals-write-support.js";
import {
  APPROVAL_ACTION,
  APPROVAL_DECISIONS,
  APPROVAL_REJECT_ACTION,
  APPROVAL_RETURN_ACTION,
  APPROVAL_STAGE_CODE,
  approvalStatusForDecision,
  cbReviewStatusForDecision,
  CB_DECISIONS,
  CB_RETURN_ACTION,
  CB_REVIEW_ACTION,
  CB_STAGE_CODE,
  PROPOSAL_ACTION_NOTIFICATION,
  buildReturnedTo,
  decisionLabel,
  normalizeDecisionInput,
  statusForDecision,
} from "./contract-renewals-proposals-review-common.js";

const CB_PERMISSIONS = ["contract_renewal.review_salary"];
const APPROVAL_PERMISSIONS = [
  "contract_renewal.approve",
  "contract_renewal.reject",
];

const resolveActionCode = (decision, stageCode) => {
  if (stageCode === APPROVAL_STAGE_CODE) {
    if (decision === "RETURN") return APPROVAL_RETURN_ACTION;
    if (decision === "REJECT") return APPROVAL_REJECT_ACTION;
    return APPROVAL_ACTION;
  }
  if (decision === "RETURN" || decision === "CANNOT_CONFIRM") {
    return CB_RETURN_ACTION;
  }
  return CB_REVIEW_ACTION;
};

const assertProposalStage = (status, stageCode) => {
  const allowed =
    stageCode === CB_STAGE_CODE
      ? ["CB_REVIEW", "SUBMITTED"]
      : ["APPROVAL"];
  if (!allowed.includes(normalizeText(status))) {
    throw fail("Hồ sơ không ở bước xử lý tương ứng.", 409);
  }
};

const notifyHr = async (connection, context) => {
  const hr = await resolveProposalRecipient(
    connection,
    context.caseId,
    PROPOSAL_STAGE_CODE,
  );
  await insertProposalNotification(connection, {
    case_id: context.caseId,
    case_code: context.caseCode,
    action_code: context.actionCode,
    proposal_status: context.proposalStatus,
    next_stage: "STEP_6_PROPOSAL",
    notification_type: PROPOSAL_ACTION_NOTIFICATION,
    recipient: hr,
    actor_user_id: context.actorUserId,
  });
  return hr;
};

const recordDecision = async (user, body, options) => {
  const { stageCode, allowedDecisions, permissions, role } = options;
  const input = normalizeDecisionInput(body, allowedDecisions);
  const idempotencyKey = requireIdempotencyKey(body);
  const actor = buildActorContext(user, input.caseId);

  return runProposalWrite(
    async (connection) => {
      const row = await loadCaseForProposal(connection, input.caseId, user);
      assertProposalStage(row.proposal_status, stageCode);
      if (!normalizeText(body.expected_updated_at)) {
        throw fail("Thiếu expected_updated_at khi xử lý đề xuất.", 400);
      }
      assertExpectedUpdate(row, body.expected_updated_at);
      await assertStageActor(
        connection,
        user,
        input.caseId,
        stageCode,
        permissions,
      );
      const existing = await findIdempotentLog(
        connection,
        input.caseId,
        resolveActionCode(input.decision, stageCode),
        idempotencyKey,
      );
      if (existing) return existing;

      const actionCode = resolveActionCode(input.decision, stageCode);
      const nextStatus = statusForDecision(input.decision);
      const sets = [];
      const values = [];
      if (stageCode === CB_STAGE_CODE) {
        sets.push("cb_review_status = ?", "cb_review_note = ?");
        values.push(cbReviewStatusForDecision(input.decision), input.reason || null);
      } else {
        sets.push("approval_status = ?", "approval_note = ?");
        values.push(approvalStatusForDecision(input.decision), input.reason || null);
        if (input.decision === "APPROVE") {
          sets.push("approved_by_user_id = ?", "approved_at = NOW()");
          values.push(actor.actorUserId);
        }
      }
      sets.push("proposal_status = ?", "updated_by_user_id = ?");
      values.push(nextStatus, actor.actorUserId, input.caseId);
      await connection.query(
        `UPDATE contract_renewals SET ${sets.join(", ")} WHERE id = ?`,
        values,
      );

      const returnedTo = ["RETURN", "CANNOT_CONFIRM"].includes(input.decision)
        ? buildReturnedTo({
            stageCode:
              stageCode === APPROVAL_STAGE_CODE
                ? APPROVAL_STAGE_CODE
                : CB_STAGE_CODE,
            stepCode: stageCode,
            role,
            actionCode,
            actorUserId: actor.actorUserId,
            actorRoleId: actor.actorRoleId,
            reason: input.reason,
          })
        : null;
      const response = {
        case_id: input.caseId,
        case_code: row.case_code,
        decision: input.decision,
        action_code: actionCode,
        proposal_status: nextStatus,
      };
      const hr = await notifyHr(connection, {
        caseId: input.caseId,
        caseCode: row.case_code,
        actionCode,
        proposalStatus: nextStatus,
        actorUserId: actor.actorUserId,
      });
      response.recipient = hr
        ? { user_id: Number(hr.user_id), full_name: hr.full_name || hr.username || null }
        : null;
      await insertProposalLog(connection, {
        ...actor,
        row,
        actionCode,
        recipientUserId: hr?.user_id ? Number(hr.user_id) : null,
        recipientEmployeeId: hr?.employee_id ? Number(hr.employee_id) : null,
        comment: `${decisionLabel(input.decision)}. ${input.reason || ""}`.trim().slice(0, 20000),
        payloadAfter: {
          decision: input.decision,
          reason: input.reason || null,
          idempotency_key: idempotencyKey,
          returned_to: returnedTo,
          response,
        },
      });
      return response;
    },
    `xử lý đề xuất tái ký (${stageCode})`,
  );
};

export const recordCbReview = (user, body) =>
  recordDecision(user, body, {
    stageCode: CB_STAGE_CODE,
    allowedDecisions: CB_DECISIONS,
    permissions: CB_PERMISSIONS,
    role: "CB",
  });

export const recordApprovalDecision = (user, body) =>
  recordDecision(user, body, {
    stageCode: APPROVAL_STAGE_CODE,
    allowedDecisions: APPROVAL_DECISIONS,
    permissions: APPROVAL_PERMISSIONS,
    role: "APPROVER",
  });
