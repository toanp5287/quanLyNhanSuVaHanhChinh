import {
  fail,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";
import {
  PROPOSAL_ACTION_SUBMITTED,
  hasCompensationChange,
  normalizeProposalInput,
} from "./contract-renewals-proposals-common.js";
import {
  assignDirectManagerForApproval,
  createDirectManagerApprovalNotification,
  insertProposalNotification,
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
import {
  APPROVAL_STAGE_CODE,
  CB_STAGE_CODE,
  PROPOSAL_ACTION_NOTIFICATION,
  RESUBMIT_ACTION,
  RETURN_ACTION_CODES,
  stageForReturn,
} from "./contract-renewals-proposals-review-common.js";

const parseJson = (value) => {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

export const readActiveReturn = async (connection, caseId) => {
  const [returnRows] = await connection.query(
    `SELECT id, action_code, payload_after,
            DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
       FROM contract_renewal_logs
      WHERE renewal_case_id = ? AND action_code IN (?, ?)
      ORDER BY id DESC`,
    [caseId, ...RETURN_ACTION_CODES],
  );
  const [resubmitRows] = await connection.query(
    `SELECT payload_after
       FROM contract_renewal_logs
      WHERE renewal_case_id = ? AND action_code = ?`,
    [caseId, RESUBMIT_ACTION],
  );
  const consumed = new Set(
    resubmitRows
      .map((row) => parseJson(row.payload_after)?.returned_to_log_id)
      .filter(Boolean)
      .map(Number),
  );
  for (const row of returnRows) {
    if (consumed.has(Number(row.id))) continue;
    const returnedTo = parseJson(row.payload_after)?.returned_to;
    if (returnedTo) {
      return {
        log_id: Number(row.id),
        action_code: row.action_code,
        created_at: row.created_at,
        ...returnedTo,
      };
    }
  }
  return null;
};

export const resubmitContractRenewalProposal = async (user, body = {}) => {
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
      if (normalizeText(row.proposal_status) !== "RETURNED_FOR_SUPPLEMENT") {
        throw fail("Hồ sơ không ở trạng thái trả bổ sung.", 409);
      }
      if (!normalizeText(body.expected_updated_at)) {
        throw fail("Thiếu expected_updated_at khi gửi lại đề xuất.", 400);
      }
      assertExpectedUpdate(row, body.expected_updated_at);
      const activeReturn = await readActiveReturn(connection, caseId);
      if (!activeReturn) {
        throw fail("Không có yêu cầu bổ sung nào đang hoạt động.", 409);
      }
      const requestedLogId = parsePositiveInt(body.returned_to_log_id, null);
      if (!requestedLogId || requestedLogId !== activeReturn.log_id) {
        throw fail("Yêu cầu bổ sung không còn hiệu lực hoặc đã được xử lý.", 409);
      }
      const existing = await findIdempotentLog(
        connection,
        caseId,
        RESUBMIT_ACTION,
        idempotencyKey,
      );
      if (existing) return existing;

      const targetStage = stageForReturn(activeReturn.stage_code);
      const nextStatus = targetStage === APPROVAL_STAGE_CODE ? "APPROVAL" : "CB_REVIEW";
      const caseStatus =
        targetStage === APPROVAL_STAGE_CODE ? "PENDING_APPROVAL" : "CB_REVIEW";
      const update = buildUpdateClause(input);
      await connection.query(
        `UPDATE contract_renewals SET ${update.sql}, current_stage = ?, status = ? WHERE id = ?`,
        [...update.values, nextStatus, actor.actorUserId, targetStage, caseStatus, caseId],
      );
      let recipient = null;
      let notification = null;
      let realtimeNotificationRow = null;
      if (targetStage === APPROVAL_STAGE_CODE) {
        recipient = await assignDirectManagerForApproval(connection, {
          caseId,
          actorUserId: actor.actorUserId,
          reason: "HR bổ sung và gửi lại đề xuất tái ký cho quản lý trực tiếp phê duyệt.",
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
          targetStage,
        );
        notification = await insertProposalNotification(connection, {
          case_id: caseId,
          case_code: row.case_code,
          action_code: RESUBMIT_ACTION,
          proposal_status: nextStatus,
          next_stage: targetStage,
          notification_type: PROPOSAL_ACTION_NOTIFICATION,
          recipient,
          actor_user_id: actor.actorUserId,
        });
      }
      const response = {
        case_id: caseId,
        case_code: row.case_code,
        proposal_status: nextStatus,
        returned_to_stage: targetStage,
        returned_to_log_id: activeReturn.log_id,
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
              "Không gửi được thông báo cho người yêu cầu bổ sung.",
          ];
      await insertProposalLog(connection, {
        ...actor,
        row,
        actionCode: RESUBMIT_ACTION,
        recipientUserId: recipient?.user_id ? Number(recipient.user_id) : null,
        recipientEmployeeId: recipient?.employee_id
          ? Number(recipient.employee_id)
          : null,
        comment: `HR bổ sung và gửi lại theo yêu cầu ${activeReturn.action_code}.`,
        payloadAfter: {
          ...input,
          idempotency_key: idempotencyKey,
          returned_to_log_id: activeReturn.log_id,
          supplement_state: "CONSUMED",
          returned_to_stage: targetStage,
          response,
        },
      });
      return { ...response, realtimeNotificationRow };
    },
    "gửi lại đề xuất sau bổ sung",
  );
  if (result?.realtimeNotificationRow) {
    publishNotificationRow(result.realtimeNotificationRow);
    delete result.realtimeNotificationRow;
  }
  return result;
};

export const routeAfterSubmit = (input, row) =>
  hasCompensationChange(input, row) ? CB_STAGE_CODE : APPROVAL_STAGE_CODE;

export const SUBMITTED_LOG_ACTION = PROPOSAL_ACTION_SUBMITTED;
