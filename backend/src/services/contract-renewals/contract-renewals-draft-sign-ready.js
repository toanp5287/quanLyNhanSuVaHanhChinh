import {
  fail,
  normalizeText,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  COMPANY_SIGNER_PERMISSIONS,
  DRAFT_ACTION,
  SIGN_PARTIES,
  stageForParty,
} from "./contract-renewals-draft-common.js";
import {
  assertApprovedProposal,
  assertAssignmentActor,
  draftActorContext,
  findIdempotentDraftLog,
  insertDraftLog,
  loadCaseForDraft,
  runDraftWrite,
} from "./contract-renewals-draft-access.js";
import {
  assertExpectedUpdate,
  prepareDraftInput,
} from "./contract-renewals-draft-write-support.js";

export const markSigningReady = (user, body) => {
  const input = prepareDraftInput(body);
  const party = normalizeText(body?.party).toUpperCase();
  if (!SIGN_PARTIES.includes(party)) throw fail("Bên ký không hợp lệ.", 400);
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
          DRAFT_ACTION.SIGNING_READY,
          input.key,
        );
        if (existing) return existing;
        const assignment = await assertAssignmentActor(
          connection,
          user,
          input.caseId,
          stageForParty(party),
          party === "COMPANY" ? COMPANY_SIGNER_PERMISSIONS : [],
        );
        if (normalizeText(row.sign_status) !== "ASSIGNED") {
          throw fail("Hồ sơ không ở trạng thái đã phân công ký.", 409);
        }
        await connection.query(
          `UPDATE contract_renewals
              SET sign_status = 'WAITING', updated_by_user_id = ?
            WHERE id = ?`,
          [actor.actorUserId, input.caseId],
        );
        const response = {
          case_id: input.caseId,
          action_code: DRAFT_ACTION.SIGNING_READY,
          party,
          assignment_id: Number(assignment.id),
          sign_status: "WAITING",
        };
        await insertDraftLog(connection, {
          ...actor,
          caseId: input.caseId,
          stageCode: stageForParty(party),
          actionCode: DRAFT_ACTION.SIGNING_READY,
          fromStatus: row.sign_status,
          toStatus: "WAITING",
          comment: `${party === "COMPANY" ? "Công ty" : "Nhân viên"} đã xác nhận sẵn sàng ký hợp đồng.`,
          payloadAfter: { ...response, idempotency_key: input.key },
        });
        return response;
      }),
    "xác nhận sẵn sàng ký hợp đồng",
  );
};
