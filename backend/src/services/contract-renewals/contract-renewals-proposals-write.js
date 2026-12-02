import {
  fail,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";
import {
  APPROVAL_STAGE_CODE,
  CB_REVIEW_STAGE_CODE,
  PROPOSAL_ACTION_SAVED,
  PROPOSAL_ACTION_SUBMITTED,
  PROPOSAL_NOTIFICATION_TYPE,
  PROPOSAL_STAGE_CODE,
  hasCompensationChange,
  normalizeProposalInput,
} from "./contract-renewals-proposals-common.js";
import {
  assignDirectManagerForApproval,
  createDirectManagerApprovalNotification,
  insertProposalNotification,
  readProposalEligibility,
  resolveProposalRecipient,
} from "./contract-renewals-proposals-resolver.js";
import { publishNotificationRow } from "../notifications/notification.service.js";
import {
  assertEditable,
  assertExpectedUpdate,
  assertHrHandler,
  buildActorContext,
  buildUpdateClause,
  findIdempotentLog,
  insertProposalLog,
  loadCaseForProposal,
  requireIdempotencyKey,
  runProposalWrite,
} from "./contract-renewals-proposals-write-support.js";

export const saveContractRenewalProposalDraft = async (user, body = {}) => {
  const caseId = parsePositiveInt(body.case_id, null);
  if (!caseId) throw fail("Mã hồ sơ không hợp lệ.", 400);
  const input = normalizeProposalInput(body, false);
  const idempotencyKey = requireIdempotencyKey(body);
  if (!Object.keys(input).length) {
    throw fail("Không có nội dung đề xuất để lưu.", 400);
  }
  const actor = buildActorContext(user, caseId);

  return runProposalWrite(
    async (connection) => {
      const row = await loadCaseForProposal(connection, caseId, user);
      assertHrHandler(row, actor.actorUserId);
      assertEditable(row.proposal_status);
      assertExpectedUpdate(row, body.expected_updated_at);
      const existing = await findIdempotentLog(
        connection,
        caseId,
        PROPOSAL_ACTION_SAVED,
        idempotencyKey,
      );
      if (existing) return existing;

      const update = buildUpdateClause(input);
      await connection.query(
        `UPDATE contract_renewals SET ${update.sql}, current_stage = ?, status = ? WHERE id = ?`,
        [...update.values, "DRAFT", actor.actorUserId, PROPOSAL_STAGE_CODE, "PROPOSAL_DRAFT", caseId],
      );
      const response = {
        case_id: caseId,
        case_code: row.case_code,
        proposal_status: "DRAFT",
        saved_fields: Object.keys(input),
      };
      await insertProposalLog(connection, {
        ...actor,
        row,
        actionCode: PROPOSAL_ACTION_SAVED,
        comment: "HR lưu nháp đề xuất tái ký.",
        payloadAfter: { ...input, idempotency_key: idempotencyKey, response },
      });
      return response;
    },
    "lưu nháp đề xuất tái ký",
  );
};

export const submitContractRenewalProposal = async (user, body = {}) => {
  const caseId = parsePositiveInt(body.case_id, null);
  if (!caseId) throw fail("Mã hồ sơ không hợp lệ.", 400);
  const input = normalizeProposalInput(body, true);
  const idempotencyKey = requireIdempotencyKey(body);
  const actor = buildActorContext(user, caseId);

  const result = await runProposalWrite(
    async (connection) => {
      const row = await loadCaseForProposal(connection, caseId, user);
      assertHrHandler(row, actor.actorUserId);
      assertEditable(row.proposal_status);
      if (!normalizeText(body.expected_updated_at)) {
        throw fail("Thiếu expected_updated_at khi gửi đề xuất.", 400);
      }
      assertExpectedUpdate(row, body.expected_updated_at);
      const eligibilityMap = await readProposalEligibility(connection, [caseId]);
      const eligibility = eligibilityMap.get(caseId);
      if (!eligibility?.ready_for_proposal) {
        throw fail(
          eligibility?.reason || "Hồ sơ chưa đủ điều kiện HR lập đề xuất.",
          409,
        );
      }
      const existing = await findIdempotentLog(
        connection,
        caseId,
        PROPOSAL_ACTION_SUBMITTED,
        idempotencyKey,
      );
      if (existing) return existing;

      const nextStage = hasCompensationChange(input, row)
        ? CB_REVIEW_STAGE_CODE
        : APPROVAL_STAGE_CODE;
      const nextStatus =
        nextStage === CB_REVIEW_STAGE_CODE ? "CB_REVIEW" : "APPROVAL";
      const caseStatus =
        nextStage === CB_REVIEW_STAGE_CODE ? "CB_REVIEW" : "PENDING_APPROVAL";
      const update = buildUpdateClause(input);
      await connection.query(
        `UPDATE contract_renewals SET ${update.sql}, current_stage = ?, status = ? WHERE id = ?`,
        [...update.values, nextStatus, actor.actorUserId, nextStage, caseStatus, caseId],
      );
      let recipient = null;
      let realtimeNotificationRow = null;
      let notification = null;
      if (nextStage === APPROVAL_STAGE_CODE) {
        recipient = await assignDirectManagerForApproval(connection, {
          caseId,
          actorUserId: actor.actorUserId,
          reason: "HR gửi đề xuất tái ký cho quản lý trực tiếp phê duyệt.",
        });
        realtimeNotificationRow = await createDirectManagerApprovalNotification(
          connection,
          {
            caseId,
            caseCode: row.case_code,
            contractId: row.old_contract_id,
            contractCode: row.contract_code,
            employeeId: row.employee_id,
            employeeCode: row.employee_code,
            employeeName: row.employee_name,
            manager: recipient,
            actorUserId: actor.actorUserId,
          },
        );
        notification = {
          sent: Boolean(realtimeNotificationRow),
          recipient_user_id: Number(recipient.user_id),
        };
      } else {
        recipient = await resolveProposalRecipient(
          connection,
          caseId,
          nextStage,
        );
        notification = await insertProposalNotification(connection, {
          case_id: caseId,
          case_code: row.case_code,
          action_code: PROPOSAL_ACTION_SUBMITTED,
          proposal_status: nextStatus,
          next_stage: nextStage,
          notification_type: PROPOSAL_NOTIFICATION_TYPE,
          recipient,
          actor_user_id: actor.actorUserId,
        });
      }
      const response = {
        case_id: caseId,
        case_code: row.case_code,
        proposal_status: nextStatus,
        next_stage: nextStage,
        next_handler: recipient
          ? {
              user_id: Number(recipient.user_id),
              full_name: recipient.full_name || recipient.username || null,
            }
          : null,
      };
      response.notification = notification;
      response.limitations = notification.sent
        ? []
        : [
            notification.reason ||
              "Không gửi được thông báo cho người xử lý tiếp theo.",
          ];
      await insertProposalLog(connection, {
        ...actor,
        row,
        actionCode: PROPOSAL_ACTION_SUBMITTED,
        recipientUserId: recipient?.user_id ? Number(recipient.user_id) : null,
        recipientEmployeeId: recipient?.employee_id
          ? Number(recipient.employee_id)
          : null,
        comment: `HR gửi đề xuất tái ký; chuyển ${nextStage}.`,
        payloadAfter: {
          ...input,
          idempotency_key: idempotencyKey,
          next_route: { stage_code: nextStage, recipient },
          response,
        },
      });
      return { ...response, realtimeNotificationRow };
    },
    "gửi đề xuất tái ký",
  );
  if (result?.realtimeNotificationRow) {
    publishNotificationRow(result.realtimeNotificationRow);
    delete result.realtimeNotificationRow;
  }
  return result;
};
