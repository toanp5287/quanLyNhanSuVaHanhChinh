import {
  fail,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";
import {
  parseDirectorSignatureData,
  saveDirectorSignatureFile,
} from "./contract-renewals-signature-helper.js";
import { PROPOSAL_STAGE_CODE } from "./contract-renewals-proposals-common.js";
import {
  assignDirectManagerForApproval,
  createDirectManagerApprovalNotification,
  insertProposalNotification,
  resolveProposalRecipient,
} from "./contract-renewals-proposals-resolver.js";
import {
  createNotification,
  notify,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import { discardRenewalDraftContract } from "./contract-renewals-new-contract.js";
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
  const isApprovalStage = stageCode === APPROVAL_STAGE_CODE;
  const parsedSignature =
    isApprovalStage && input.decision === "APPROVE"
      ? parseDirectorSignatureData(body.signature_data || body.signatureData)
      : null;
  let savedSignature = null;
  if (parsedSignature) {
    savedSignature = await saveDirectorSignatureFile({
      ...parsedSignature,
      prefix: `proposal-case-${input.caseId}`,
    });
  }

  const result = await runProposalWrite(
    async (connection) => {
      const row = await loadCaseForProposal(connection, input.caseId, user, {
        directManagerOnly: false,
      });
      assertProposalStage(row.proposal_status, stageCode);
      if (!normalizeText(body.expected_updated_at)) {
        throw fail("Thiếu expected_updated_at khi xử lý đề xuất.", 400);
      }
      assertExpectedUpdate(row, body.expected_updated_at);
      if (isApprovalStage) {
        const actorRole = String(user?.role_id || "").trim().toUpperCase();
        const actorEmployeeId = parsePositiveInt(user?.employee_id, null);
        if (!["DIRECTOR", "SUPER_ADMIN"].includes(actorRole)) {
          throw fail(
            "Chỉ Giám đốc (DIRECTOR) mới có quyền phê duyệt đề xuất tái ký này.",
            403,
          );
        }
        if (actorEmployeeId && actorEmployeeId === Number(row.employee_id)) {
          throw fail("Không thể tự phê duyệt đề xuất tái ký của chính mình.", 403);
        }
      } else {
        await assertStageActor(
          connection,
          user,
          input.caseId,
          stageCode,
          permissions,
        );
      }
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
        if (input.decision === "CONFIRM") {
          sets.push("current_stage = ?", "status = ?");
          values.push(APPROVAL_STAGE_CODE, "PENDING_APPROVAL");
        } else {
          sets.push("current_stage = ?", "status = ?");
          values.push(PROPOSAL_STAGE_CODE, "NEEDS_REVISION");
        }
      } else {
        sets.push("approval_status = ?", "approval_note = ?");
        values.push(approvalStatusForDecision(input.decision), input.reason || null);
        if (input.decision === "APPROVE") {
          sets.push(
            "approved_by_user_id = ?",
            "approved_at = NOW()",
            "current_stage = ?",
            "status = ?",
            "draft_status = COALESCE(draft_status, ?)",
          );
          values.push(
            actor.actorUserId,
            "STEP_9_DRAFTING",
            "APPROVED",
            "PENDING_ASSIGNMENT",
          );
        } else if (input.decision === "RETURN") {
          sets.push("current_stage = ?", "status = ?");
          values.push(PROPOSAL_STAGE_CODE, "NEEDS_REVISION");
        } else if (input.decision === "REJECT") {
          sets.push(
            "current_stage = ?",
            "status = ?",
            "result_code = ?",
            "is_open = 0",
            "completed_at = NOW()",
            "closed_reason = ?",
          );
          values.push(
            APPROVAL_STAGE_CODE,
            "REJECTED",
            "COMPANY_REJECTED",
            input.reason || null,
          );
        }
      }
      sets.push("proposal_status = ?", "updated_by_user_id = ?");
      values.push(nextStatus, actor.actorUserId, input.caseId);
      await connection.query(
        `UPDATE contract_renewals SET ${sets.join(", ")} WHERE id = ?`,
        values,
      );

      if (isApprovalStage && input.decision === "REJECT") {
        await discardRenewalDraftContract(
          connection,
          input.caseId,
          actor.actorUserId,
        );
      }

      const realtimeNotificationRows = [];
      let nextApprover = null;
      if (stageCode === CB_STAGE_CODE && input.decision === "CONFIRM") {
        const detailUrl = `#/contract-renewals/${Number(row.old_contract_id)}/detail?case=${input.caseId}`;
        await notify(connection, {
          roles: ["DIRECTOR"],
          type: "CONTRACT_RENEWAL_STEP_8_APPROVAL_REQUEST",
          title: `Đề xuất tái ký ${row.case_code} chờ Giám đốc duyệt`,
          message: `C&B đã xác nhận chế độ lương cho ${row.employee_name} (${row.contract_code}); đề xuất đang chờ Giám đốc phê duyệt.`,
          priority: "HIGH",
          require_action: true,
          action_label: "Xem & duyệt đề xuất",
          target_type: "CONTRACT_RENEWAL",
          target_id: input.caseId,
          dedupe_key: `RENEWAL_DIR_APPROVE:${input.caseId}:${Date.now()}`,
          urls: { approver: detailUrl, hr: detailUrl, employee: "#/ho-so-ca-nhan" },
          payload: {
            renewal_case_id: input.caseId,
            case_code: row.case_code,
            contract_id: Number(row.old_contract_id),
            employee_id: Number(row.employee_id),
          },
        });
      }

      if (isApprovalStage) {
        await connection.query(
          `UPDATE contract_renewal_assignments
              SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
            WHERE renewal_case_id = ?
              AND stage_code = ?
              AND is_current = 1`,
          [input.caseId, APPROVAL_STAGE_CODE],
        );
        await connection.query(
          `UPDATE notifications
              SET is_resolved = 1,
                  is_read = 1,
                  read_at = COALESCE(read_at, NOW()),
                  resolved_at = NOW()
            WHERE target_type = 'CONTRACT_RENEWAL'
              AND target_id = ?
              AND type = 'CONTRACT_RENEWAL_STEP_8_APPROVAL_REQUEST'
              AND is_resolved = 0`,
          [input.caseId],
        );
        const detailUrl = `#/contract-renewals/${Number(row.old_contract_id)}/detail?case=${input.caseId}`;
        const decisionTitleMap = {
          APPROVE: `Giám đốc đã duyệt đề xuất tái ký ${row.case_code}`,
          REJECT: `Giám đốc từ chối đề xuất tái ký ${row.case_code}`,
          RETURN: `Giám đốc yêu cầu chỉnh sửa đề xuất tái ký ${row.case_code}`,
        };
        const decisionMsgMap = {
          APPROVE: `Đề xuất tái ký cho ${row.employee_name} (${row.contract_code}) đã được Giám đốc phê duyệt. HR có thể soạn và gửi dự thảo hợp đồng mới cho nhân viên ký.`,
          REJECT: `Đề xuất tái ký cho ${row.employee_name} (${row.contract_code}) bị từ chối: ${input.reason || "Không có lý do"}. HR vui lòng xử lý kết thúc/thanh lý hợp đồng.`,
          RETURN: `Đề xuất tái ký cho ${row.employee_name} (${row.contract_code}) được trả về HR chỉnh sửa: ${input.reason || ""}`,
        };
        await notify(connection, {
          hrContractManagers: true,
          type: "CONTRACT_RENEWAL_DIRECTOR_DECISION",
          title: decisionTitleMap[input.decision] || `Cập nhật đề xuất tái ký ${row.case_code}`,
          message: decisionMsgMap[input.decision] || "",
          priority: input.decision === "APPROVE" ? "MEDIUM" : "HIGH",
          require_action: true,
          action_label: "Mở hồ sơ tái ký",
          target_type: "CONTRACT_RENEWAL",
          target_id: input.caseId,
          dedupe_key: `RENEWAL_DIR_DECISION:${input.caseId}:${input.decision}:${Date.now()}`,
          urls: { hr: detailUrl, approver: detailUrl, employee: "#/ho-so-ca-nhan" },
          payload: {
            renewal_case_id: input.caseId,
            case_code: row.case_code,
            decision: input.decision,
            reason: input.reason || null,
          },
        });
      }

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
        ...(savedSignature
          ? {
              signed: true,
              signature_file_path: savedSignature.relativePath,
              signed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
            }
          : {}),
        ...(nextApprover
          ? {
              next_handler: {
                user_id: Number(nextApprover.user_id),
                full_name: nextApprover.full_name || nextApprover.username || null,
              },
            }
          : {}),
      };
      const hr = await notifyHr(connection, {
        caseId: input.caseId,
        caseCode: row.case_code,
        actionCode,
        proposalStatus: nextStatus,
        actorUserId: actor.actorUserId,
      });
      if (isApprovalStage && hr?.user_id) {
        const hrNotif = await createNotification(connection, {
          recipient_user_id: Number(hr.user_id),
          recipient_employee_id: hr.employee_id ? Number(hr.employee_id) : null,
          audience_scope: "INDIVIDUAL",
          type: "CONTRACT_RENEWAL_STEP_8_APPROVAL_DECIDED",
          title: `Giám đốc đã ${decisionLabel(input.decision).toLowerCase()} đơn tái ký ${row.case_code}`,
          message: `${actor.actorName || "Giám đốc"} đã ${decisionLabel(input.decision).toLowerCase()} đề xuất tái ký hợp đồng ${row.contract_code || ""} của ${row.employee_name || "nhân viên"} (${row.employee_code || ""}).${input.reason ? ` Ghi chú: ${input.reason}` : ""}`,
          priority: "MEDIUM",
          display_mode: "TOAST",
          require_action: 0,
          action_label: "Mở hồ sơ tái ký",
          action_url: row.old_contract_id
            ? `#/contract-renewals/${row.old_contract_id}?case=${input.caseId}`
            : "#/hop-dong",
          target_type: "CONTRACT_RENEWAL",
          target_id: Number(input.caseId),
          dedupe_key: `STEP_8_APPROVAL_DECIDED:${input.caseId}:${Date.now()}`,
          event_key: `STEP_8_APPROVAL_DECIDED:${input.caseId}:${actionCode}`,
          payload: {
            renewal_case_id: Number(input.caseId),
            case_code: row.case_code || null,
            contract_id: row.old_contract_id ? Number(row.old_contract_id) : null,
            decision: input.decision,
            action_code: actionCode,
          },
        });
        if (hrNotif) realtimeNotificationRows.push(hrNotif);
      }
      response.recipient = hr
        ? { user_id: Number(hr.user_id), full_name: hr.full_name || hr.username || null }
        : null;
      await insertProposalLog(connection, {
        ...actor,
        row,
        actionCode,
        recipientUserId: nextApprover?.user_id
          ? Number(nextApprover.user_id)
          : hr?.user_id
            ? Number(hr.user_id)
            : null,
        recipientEmployeeId: nextApprover?.employee_id
          ? Number(nextApprover.employee_id)
          : hr?.employee_id
            ? Number(hr.employee_id)
            : null,
        comment: `${decisionLabel(input.decision)}. ${input.reason || ""}`.trim().slice(0, 20000),
        payloadAfter: {
          decision: input.decision,
          reason: input.reason || null,
          ...(savedSignature
            ? {
                signed: true,
                signature_file_path: savedSignature.relativePath,
              }
            : {}),
          idempotency_key: idempotencyKey,
          returned_to: returnedTo,
          response,
        },
      });
      return { ...response, realtimeNotificationRows };
    },
    `xử lý đề xuất tái ký (${stageCode})`,
  );
  if (Array.isArray(result?.realtimeNotificationRows)) {
    result.realtimeNotificationRows.forEach((notifRow) =>
      publishNotificationRow(notifRow),
    );
    delete result.realtimeNotificationRows;
  }
  return result;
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
