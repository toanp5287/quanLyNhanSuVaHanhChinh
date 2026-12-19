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
import {
  notify,
  publishNotificationRow,
} from "../notifications/notification.service.js";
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

      const nextStage = APPROVAL_STAGE_CODE;
      const nextStatus = "APPROVAL";
      const caseStatus = "PENDING_APPROVAL";
      const update = buildUpdateClause(input);
      await connection.query(
        `UPDATE contract_renewals SET ${update.sql}, current_stage = ?, status = ? WHERE id = ?`,
        [...update.values, nextStatus, actor.actorUserId, nextStage, caseStatus, caseId],
      );
      let recipient = null;
      let realtimeNotificationRow = null;
      let notification = null;
      if (nextStage === APPROVAL_STAGE_CODE) {
        const [dirRows] = await connection.query(
          `SELECT u.id AS user_id, u.employee_id, COALESCE(e.full_name, u.username) AS full_name
             FROM users u
             LEFT JOIN employees e ON e.id = u.employee_id
            WHERE u.is_active = 1 AND UPPER(u.role_id) = 'DIRECTOR'
            ORDER BY u.id ASC LIMIT 1`,
        );
        recipient = dirRows[0] || null;
        if (recipient) {
          await connection.query(
            `UPDATE contract_renewal_assignments
                SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
              WHERE renewal_case_id = ? AND is_current = 1`,
            [caseId],
          );
          await connection.query(
            `INSERT INTO contract_renewal_assignments
               (renewal_case_id, stage_code, assignee_user_id, assignee_employee_id,
                assigned_by_user_id, assignment_status, is_current, assigned_at, note)
             VALUES (?, ?, ?, ?, ?, 'ASSIGNED', 1, NOW(), ?)`,
            [
              caseId,
              APPROVAL_STAGE_CODE,
              Number(recipient.user_id),
              recipient.employee_id ? Number(recipient.employee_id) : null,
              actor.actorUserId,
              "HR trình đề xuất tái ký lên Giám đốc phê duyệt.",
            ],
          );
          await connection.query(
            `UPDATE contract_renewals
                SET current_assignee_user_id = ?, assignment_status = 'ASSIGNED'
              WHERE id = ?`,
            [Number(recipient.user_id), caseId],
          );
        }
        const detailUrl = `#/contract-renewals/${Number(row.old_contract_id)}/detail?case=${caseId}`;
        const notifiedRows = await notify(connection, {
          roles: ["DIRECTOR"],
          type: "CONTRACT_RENEWAL_STEP_8_APPROVAL_REQUEST",
          title: `Đề xuất tái ký ${row.case_code} chờ Giám đốc duyệt`,
          message: `HR đã trình đề xuất tái ký cho ${row.employee_name} (${row.contract_code}). Vui lòng xem chi tiết và phê duyệt trước khi phát hành hợp đồng mới.`,
          priority: "HIGH",
          require_action: true,
          action_label: "Xem & duyệt đề xuất",
          target_type: "CONTRACT_RENEWAL",
          target_id: caseId,
          dedupe_key: `RENEWAL_DIR_APPROVE:${caseId}:${Date.now()}`,
          urls: { approver: detailUrl, hr: detailUrl, employee: "#/ho-so-ca-nhan" },
          payload: {
            renewal_case_id: caseId,
            case_code: row.case_code,
            contract_id: Number(row.old_contract_id),
            contract_code: row.contract_code,
            employee_id: Number(row.employee_id),
            employee_name: row.employee_name,
          },
        });
        notification = {
          sent: notifiedRows.length > 0,
          recipient_user_id: recipient ? Number(recipient.user_id) : null,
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
