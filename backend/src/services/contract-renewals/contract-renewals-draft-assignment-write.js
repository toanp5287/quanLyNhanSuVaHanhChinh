import {
  fail,
  normalizeText,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  ASSIGNMENT_DECISIONS,
  DRAFT_ACTION,
  DRAFTER_PERMISSIONS,
  DRAFT_STAGE,
  normalizeDraftDecision,
} from "./contract-renewals-draft-common.js";
import {
  assertActiveTarget,
  assertApprovedProposal,
  assertAssignmentActor,
  assertTargetPermission,
  draftActorContext,
  findIdempotentDraftLog,
  insertDraftLog,
  loadCaseForDraft,
  runDraftWrite,
  upsertAssignment,
} from "./contract-renewals-draft-access.js";
import {
  assertDraftHrActor,
  assertExpectedUpdate,
  prepareDraftInput,
} from "./contract-renewals-draft-write-support.js";

export const assignDraftWriter = (user, body) => {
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
          DRAFT_ACTION.ASSIGNED,
          input.key,
        );
        if (existing) return existing;
        assertDraftHrActor(user);
        const targetUserId = Number(body.assignee_user_id);
        if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
          throw fail("Vui lòng chọn người soạn thảo.", 400);
        }
        const target = await assertActiveTarget(connection, targetUserId);
        await assertTargetPermission(connection, target.role_id, DRAFTER_PERMISSIONS);
        const assignmentId = await upsertAssignment(connection, {
          caseId: input.caseId,
          stageCode: DRAFT_STAGE,
          assigneeUserId: target.user_id,
          assigneeEmployeeId: target.employee_id,
          assignedByUserId: actor.actorUserId,
          note: body.note,
          current: true,
        });
        await connection.query(
          `UPDATE contract_renewals
              SET draft_status = 'ASSIGNED', current_stage = ?, current_assignee_user_id = ?,
                  updated_by_user_id = ?
            WHERE id = ?`,
          [DRAFT_STAGE, target.user_id, actor.actorUserId, input.caseId],
        );
        const response = {
          case_id: input.caseId,
          assignment_id: assignmentId,
          assignee_user_id: Number(target.user_id),
          assignee_name: target.full_name || target.username || null,
          action_code: DRAFT_ACTION.ASSIGNED,
        };
        await insertDraftLog(connection, {
          ...actor,
          caseId: input.caseId,
          stageCode: DRAFT_STAGE,
          actionCode: DRAFT_ACTION.ASSIGNED,
          fromStatus: row.draft_status,
          toStatus: "ASSIGNED",
          recipientUserId: target.user_id,
          recipientEmployeeId: target.employee_id,
          comment: `Phân công soạn thảo hợp đồng tái ký cho ${response.assignee_name || target.user_id}.`,
          payloadAfter: {
            ...response,
            note: normalizeText(body.note).slice(0, 1000) || null,
            idempotency_key: input.key,
          },
        });
        return response;
      }),
    "phân công soạn thảo hợp đồng tái ký",
  );
};

export const respondDraftAssignment = (user, body) => {
  const input = prepareDraftInput(body);
  const actor = draftActorContext(user, input.caseId);
  return runDraftWrite(
    () =>
      runInTransaction(async (connection) => {
        const row = await loadCaseForDraft(connection, input.caseId, user);
        assertApprovedProposal(row);
        assertExpectedUpdate(row, input.expected);
        const decision = normalizeDraftDecision(
          body,
          ASSIGNMENT_DECISIONS,
          "Quyết định nhận việc",
        );
        const existing = await findIdempotentDraftLog(
          connection,
          input.caseId,
          decision.decision === "ACCEPT" ? DRAFT_ACTION.ACCEPTED : DRAFT_ACTION.DECLINED,
          input.key,
        );
        if (existing) return existing;
        const assignment = await assertAssignmentActor(
          connection,
          user,
          input.caseId,
          DRAFT_STAGE,
          DRAFTER_PERMISSIONS,
        );
        const accepted = decision.decision === "ACCEPT";
        const nextStatus = accepted ? "IN_PROGRESS" : "UNASSIGNED";
        await connection.query(
          `UPDATE contract_renewal_assignments
              SET assignment_status = ?, accepted_at = ?, completed_at = ?, note = ?
            WHERE id = ?`,
          [
            accepted ? "IN_PROGRESS" : "DECLINED",
            accepted ? new Date() : null,
            accepted ? null : new Date(),
            decision.reason || null,
            assignment.id,
          ],
        );
        await connection.query(
          `UPDATE contract_renewals
              SET draft_status = ?, current_assignee_user_id = ?, updated_by_user_id = ?
            WHERE id = ?`,
          [
            nextStatus,
            accepted ? actor.actorUserId : null,
            actor.actorUserId,
            input.caseId,
          ],
        );
        const response = {
          case_id: input.caseId,
          decision: decision.decision,
          draft_status: nextStatus,
          action_code: accepted ? DRAFT_ACTION.ACCEPTED : DRAFT_ACTION.DECLINED,
        };
        await insertDraftLog(connection, {
          ...actor,
          caseId: input.caseId,
          stageCode: DRAFT_STAGE,
          actionCode: response.action_code,
          fromStatus: row.draft_status,
          toStatus: nextStatus,
          comment: accepted
            ? "Người được phân công đã xác nhận nhận việc soạn thảo."
            : `Từ chối nhận việc soạn thảo. ${decision.reason}`,
          payloadAfter: {
            ...response,
            reason: decision.reason || null,
            idempotency_key: input.key,
          },
        });
        return response;
      }),
    "xác nhận phân công soạn thảo",
  );
};
