import {
  fail,
  normalizeText,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  DRAFT_ACTION,
  DRAFT_STAGE,
  EMPLOYEE_REVIEW_DECISIONS,
  EMPLOYEE_REVIEW_STAGE,
  normalizeDraftDecision,
} from "./contract-renewals-draft-common.js";
import {
  assertActiveTarget,
  assertApprovedProposal,
  assertAssignmentActor,
  draftActorContext,
  findIdempotentDraftLog,
  insertDraftLog,
  loadCaseForDraft,
  runDraftWrite,
  upsertAssignment,
} from "./contract-renewals-draft-access.js";
import { findSubmittingDrafter } from "./contract-renewals-draft-state.js";
import {
  assertExpectedUpdate,
  prepareDraftInput,
} from "./contract-renewals-draft-write-support.js";

export const recordEmployeeDraftReview = (user, body) => {
  const input = prepareDraftInput(body);
  const actor = draftActorContext(user, input.caseId);
  return runDraftWrite(
    () =>
      runInTransaction(async (connection) => {
        const row = await loadCaseForDraft(connection, input.caseId, user);
        assertApprovedProposal(row);
        assertExpectedUpdate(row, input.expected);
        const existing = await findIdempotentDraftLog(
          connection,
          input.caseId,
          DRAFT_ACTION.EMPLOYEE_REVIEWED,
          input.key,
        );
        if (existing) return existing;
        if (Number(user?.employee_id) !== Number(row.employee_id)) {
          throw fail("Chỉ nhân viên của hồ sơ này được xem xét hợp đồng.", 403);
        }
        const decision = normalizeDraftDecision(
          body,
          EMPLOYEE_REVIEW_DECISIONS,
          "Quyết định xem xét",
        );
        const assignment = await assertAssignmentActor(
          connection,
          user,
          input.caseId,
          EMPLOYEE_REVIEW_STAGE,
        );
        if (normalizeText(row.employee_review_status) !== "WAITING") {
          throw fail("Hợp đồng không ở trạng thái chờ nhân viên xem xét.", 409);
        }
        const agreed = decision.decision === "AGREE";
        const reviewStatus = agreed ? "AGREED" : "REVISION_REQUESTED";
        const draftStatus = agreed ? "AGREED" : "RETURNED_FOR_REVIEW";
        let recipient = null;
        if (agreed) {
          await connection.query(
            `UPDATE contract_renewal_assignments
                SET assignment_status = 'COMPLETED', completed_at = NOW()
              WHERE id = ?`,
            [assignment.id],
          );
        } else {
          const drafterId = await findSubmittingDrafter(connection, input.caseId);
          if (!drafterId) {
            throw fail("Không xác định được người soạn thảo để trả lại.", 409);
          }
          const drafter = await assertActiveTarget(connection, drafterId);
          await upsertAssignment(connection, {
            caseId: input.caseId,
            stageCode: DRAFT_STAGE,
            assigneeUserId: drafter.user_id,
            assigneeEmployeeId: drafter.employee_id,
            assignedByUserId: actor.actorUserId,
            note: decision.reason,
            current: true,
          });
          recipient = drafter;
        }
        await connection.query(
          `UPDATE contract_renewals
              SET employee_review_status = ?, draft_status = ?, sign_status = ?,
                  updated_by_user_id = ?
            WHERE id = ?`,
          [
            reviewStatus,
            draftStatus,
            agreed ? "PENDING_ASSIGNMENT" : null,
            actor.actorUserId,
            input.caseId,
          ],
        );
        const response = {
          case_id: input.caseId,
          action_code: DRAFT_ACTION.EMPLOYEE_REVIEWED,
          decision: decision.decision,
          employee_review_status: reviewStatus,
          draft_status: draftStatus,
        };
        await insertDraftLog(connection, {
          ...actor,
          caseId: input.caseId,
          stageCode: EMPLOYEE_REVIEW_STAGE,
          actionCode: DRAFT_ACTION.EMPLOYEE_REVIEWED,
          fromStatus: row.employee_review_status,
          toStatus: reviewStatus,
          recipientUserId: recipient?.user_id || null,
          recipientEmployeeId: recipient?.employee_id || null,
          comment: agreed
            ? "Nhân viên đã đồng ý với nội dung hợp đồng dự thảo."
            : `Yêu cầu chỉnh sửa hợp đồng. ${decision.reason}`,
          payloadAfter: {
            ...response,
            reason: decision.reason || null,
            returned_to: agreed
              ? null
              : {
                  stage_code: DRAFT_STAGE,
                  action_code: DRAFT_ACTION.SUBMITTED,
                  requested_by_user_id: actor.actorUserId,
                  reason: decision.reason,
                },
            idempotency_key: input.key,
          },
        });
        return response;
      }),
    "ghi nhận xem xét hợp đồng của nhân viên",
  );
};
