import {
  fail,
  normalizeText,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  DRAFT_ACTION,
  DRAFTER_PERMISSIONS,
  DRAFT_STAGE,
  EMPLOYEE_REVIEW_STAGE,
} from "./contract-renewals-draft-common.js";
import {
  assertApprovedProposal,
  assertAssignmentActor,
  assertDraftStageActor,
  draftActorContext,
  findIdempotentDraftLog,
  insertDraftLog,
  loadCaseForDraft,
  resolveEmployeeUser,
  runDraftWrite,
  upsertAssignment,
} from "./contract-renewals-draft-access.js";
import {
  insertDraftVersion,
  latestDraftVersion,
  removeDraftFile,
} from "./contract-renewals-draft-files.js";
import {
  assertDraftEditable,
  assertExpectedUpdate,
  prepareDraftInput,
} from "./contract-renewals-draft-write-support.js";

export const saveDraftContractVersion = (user, body, file) => {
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
          DRAFT_ACTION.VERSION_SAVED,
          input.key,
        );
        if (existing) return existing;
        await assertDraftStageActor(connection, user, input.caseId);
        assertDraftEditable(row);
        let savedFile = null;
        try {
          savedFile = await insertDraftVersion(connection, {
            caseId: input.caseId,
            oldContractId: row.old_contract_id,
            actorUserId: actor.actorUserId,
            actorEmployeeId: actor.actorEmployeeId,
            changeNote: body.change_note,
            file,
          });
          await connection.query(
            `UPDATE contract_renewals
                SET draft_status = 'VERSION_SAVED', employee_review_status = ?,
                    updated_by_user_id = ?
              WHERE id = ?`,
            [
              normalizeText(row.employee_review_status) === "REVISION_REQUESTED"
                ? "REVISION_IN_PROGRESS"
                : row.employee_review_status || null,
              actor.actorUserId,
              input.caseId,
            ],
          );
          const response = {
            case_id: input.caseId,
            action_code: DRAFT_ACTION.VERSION_SAVED,
            file_id: savedFile.file_id,
            version_no: savedFile.version_no,
            replaced_file_id: savedFile.replaced_file_id,
          };
          await insertDraftLog(connection, {
            ...actor,
            caseId: input.caseId,
            stageCode: DRAFT_STAGE,
            actionCode: DRAFT_ACTION.VERSION_SAVED,
            fromStatus: row.draft_status,
            toStatus: "VERSION_SAVED",
            comment: `Lưu phiên bản v${savedFile.version_no} hợp đồng dự thảo. ${normalizeText(body.change_note).slice(0, 5000)}`.trim(),
            relatedFileId: savedFile.file_id,
            relatedContractId: row.old_contract_id,
            payloadAfter: {
              ...response,
              change_note: normalizeText(body.change_note).slice(0, 5000) || null,
              file_name: savedFile.file_name,
              checksum_sha256: savedFile.checksum_sha256,
              idempotency_key: input.key,
            },
          });
          return response;
        } catch (error) {
          await removeDraftFile(savedFile?.absolute_path);
          throw error;
        }
      }),
    "lưu phiên bản hợp đồng dự thảo",
  );
};

export const submitDraftForEmployeeReview = (user, body) => {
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
          DRAFT_ACTION.SUBMITTED,
          input.key,
        );
        if (existing) return existing;
        await assertAssignmentActor(
          connection,
          user,
          input.caseId,
          DRAFT_STAGE,
          DRAFTER_PERMISSIONS,
        );
        if (
          !["VERSION_SAVED", "RETURNED_FOR_REVIEW"].includes(
            normalizeText(row.draft_status),
          )
        ) {
          throw fail("Chưa có phiên bản hợp đồng để gửi nhân viên xem xét.", 409);
        }
        const latest = await latestDraftVersion(connection, input.caseId);
        if (!latest) throw fail("Không tìm thấy file hợp đồng dự thảo.", 404);
        const employeeUser = await resolveEmployeeUser(connection, row.employee_id);
        if (!employeeUser) {
          throw fail("Nhân viên chưa có tài khoản để xem xét hợp đồng.", 409);
        }
        await upsertAssignment(connection, {
          caseId: input.caseId,
          stageCode: EMPLOYEE_REVIEW_STAGE,
          assigneeUserId: employeeUser.user_id,
          assigneeEmployeeId: employeeUser.employee_id,
          assignedByUserId: actor.actorUserId,
          note: `Gửi phiên bản v${latest.version_no} cho nhân viên xem xét.`,
          current: true,
        });
        await connection.query(
          `UPDATE contract_renewals
              SET draft_status = 'SUBMITTED_FOR_REVIEW', employee_review_status = 'WAITING',
                  current_stage = ?, current_assignee_user_id = ?, updated_by_user_id = ?
            WHERE id = ?`,
          [EMPLOYEE_REVIEW_STAGE, employeeUser.user_id, actor.actorUserId, input.caseId],
        );
        const response = {
          case_id: input.caseId,
          action_code: DRAFT_ACTION.SUBMITTED,
          version_no: latest.version_no,
          employee_user_id: Number(employeeUser.user_id),
        };
        await insertDraftLog(connection, {
          ...actor,
          caseId: input.caseId,
          stageCode: DRAFT_STAGE,
          actionCode: DRAFT_ACTION.SUBMITTED,
          fromStatus: row.draft_status,
          toStatus: "SUBMITTED_FOR_REVIEW",
          recipientUserId: employeeUser.user_id,
          recipientEmployeeId: employeeUser.employee_id,
          relatedFileId: latest.file_id,
          comment: `Gửi phiên bản v${latest.version_no} cho nhân viên xem xét.`,
          payloadAfter: {
            ...response,
            submitted_by_user_id: actor.actorUserId,
            idempotency_key: input.key,
          },
        });
        return response;
      }),
    "gửi hợp đồng dự thảo cho nhân viên",
  );
};
