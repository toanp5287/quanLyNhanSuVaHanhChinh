import { hasAnyPermission } from "../../utils/helper.js";
import {
  fail,
  normalizeText,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  DRAFT_ACTION,
  DRAFT_STAGE,
  EMPLOYEE_SIGN_STAGE,
  COMPANY_SIGN_STAGE,
  COMPANY_SIGNER_PERMISSIONS,
  SIGN_PARTIES,
  assertExpectedUpdate,
  normalizeDraftCaseId,
  requireDraftIdempotency,
  requireExpectedUpdate,
  stageForParty,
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
  linkNewContract,
  readRecordedSignatures,
} from "./contract-renewals-draft-state.js";
import { latestDraftVersion } from "./contract-renewals-draft-files.js";
import { activateRenewalContract, ensureRenewalContract } from "./contract-renewals-new-contract.js";

const prepareInput = (body) => ({
  caseId: normalizeDraftCaseId(body?.case_id),
  key: requireDraftIdempotency(body),
  expected: requireExpectedUpdate(body),
});

const normalizeSigners = (body) => {
  const signers = Array.isArray(body?.signers) ? body.signers : [];
  if (signers.length !== SIGN_PARTIES.length) {
    throw fail("Vui lòng phân công đủ người ký của công ty và nhân viên.", 400);
  }
  const parties = signers.map((item) => normalizeText(item?.party).toUpperCase());
  if (
    new Set(parties).size !== SIGN_PARTIES.length ||
    parties.some((party) => !SIGN_PARTIES.includes(party))
  ) {
    throw fail("Bên ký không hợp lệ hoặc bị trùng lặp.", 400);
  }
  return signers.map((item) => ({
    party: normalizeText(item.party).toUpperCase(),
    userId: Number(item.user_id),
  }));
};

export const assignSigners = (user, body) => {
  const input = prepareInput(body);
  const actor = draftActorContext(user, input.caseId);
  const signers = normalizeSigners(body);
  return runDraftWrite(
    () =>
      runInTransaction(async (connection) => {
        const row = await loadCaseForDraft(connection, input.caseId, user);
        assertApprovedProposal(row);
        assertExpectedUpdate(row, input.expected);
        const existing = await findIdempotentDraftLog(
          connection,
          input.caseId,
          DRAFT_ACTION.SIGNERS_ASSIGNED,
          input.key,
        );
        if (existing) return existing;
        if (!hasAnyPermission(user?.permissions, ["HR.CONTRACT_MANAGE"])) {
          throw fail("Bạn không có quyền phân công ký hợp đồng.", 403);
        }
        if (normalizeText(row.employee_review_status) !== "AGREED") {
          throw fail("Nhân viên chưa đồng ý nội dung hợp đồng.", 409);
        }
        if (!["PENDING_ASSIGNMENT", "ASSIGNED", "WAITING"].includes(normalizeText(row.sign_status))) {
          throw fail("Hồ sơ không ở bước phân công ký.", 409);
        }
        const latest = await latestDraftVersion(connection, input.caseId);
        if (!latest) throw fail("Chưa có phiên bản hợp đồng để ký.", 409);
        await ensureRenewalContract(connection, input.caseId, actor.actorUserId);
        const assignments = [];
        for (const signer of signers) {
          if (!Number.isInteger(signer.userId) || signer.userId <= 0) {
            throw fail("Vui lòng chọn người ký hợp lệ.", 400);
          }
          const target = await assertActiveTarget(connection, signer.userId);
          if (signer.party === "COMPANY") {
            await assertTargetPermission(
              connection,
              target.role_id,
              COMPANY_SIGNER_PERMISSIONS,
            );
          } else if (Number(target.employee_id) !== Number(row.employee_id)) {
            throw fail("Người ký bên nhân viên phải là nhân viên của hồ sơ này.", 400);
          }
          const assignmentId = await upsertAssignment(connection, {
            caseId: input.caseId,
            stageCode: stageForParty(signer.party),
            assigneeUserId: target.user_id,
            assigneeEmployeeId: target.employee_id,
            assignedByUserId: actor.actorUserId,
            note: `Phân công ký bên ${signer.party}.`,
            current: false,
          });
          assignments.push({
            party: signer.party,
            user_id: Number(target.user_id),
            name: target.full_name || target.username || null,
            assignment_id: assignmentId,
          });
          await insertDraftLog(connection, {
            ...actor,
            caseId: input.caseId,
            stageCode: stageForParty(signer.party),
            actionCode: DRAFT_ACTION.SIGNERS_ASSIGNED,
            fromStatus: row.sign_status,
            toStatus: "ASSIGNED",
            recipientUserId: target.user_id,
            recipientEmployeeId: target.employee_id,
            relatedFileId: latest.file_id,
            comment: `Phân công ký hợp đồng cho ${target.full_name || target.username || target.user_id} (${signer.party}).`,
            payloadAfter: {
              case_id: input.caseId,
              party: signer.party,
              assignment_id: assignmentId,
              actor_user_id: actor.actorUserId,
              idempotency_key: input.key,
            },
          });
        }
        await connection.query(
          `UPDATE contract_renewals
              SET sign_status = 'ASSIGNED', current_stage = 'STEP_11_SIGNING',
                  updated_by_user_id = ?
            WHERE id = ?`,
          [actor.actorUserId, input.caseId],
        );
        return {
          case_id: input.caseId,
          action_code: DRAFT_ACTION.SIGNERS_ASSIGNED,
          sign_status: "ASSIGNED",
          assignments,
        };
      }),
    "phân công ký hợp đồng tái ký",
  );
};

export const recordSignatureReference = (user, body) => {
  const input = prepareInput(body);
  const actor = draftActorContext(user, input.caseId);
  const party = normalizeText(body?.party).toUpperCase();
  if (!SIGN_PARTIES.includes(party)) throw fail("Bên ký không hợp lệ.", 400);
  return runDraftWrite(
    () =>
      runInTransaction(async (connection) => {
        const row = await loadCaseForDraft(connection, input.caseId, user);
        assertApprovedProposal(row);
        assertExpectedUpdate(row, input.expected);
        const existing = await findIdempotentDraftLog(
          connection,
          input.caseId,
          DRAFT_ACTION.SIGNATURE_RECORDED,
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
        if (!["WAITING", "SIGNED_COMPANY", "SIGNED_EMPLOYEE"].includes(normalizeText(row.sign_status))) {
          throw fail("Hồ sơ chưa sẵn sàng ghi nhận ký.", 409);
        }
        let contractId = row.new_contract_id ? Number(row.new_contract_id) : null;
        if (!contractId && body.new_contract_id) {
          const linked = await linkNewContract(connection, input.caseId, body.new_contract_id);
          contractId = linked ? Number(linked.id) : null;
        }
        if (!contractId) {
          throw fail("Chưa có hợp đồng mới được liên kết để xác nhận ký.", 409);
        }
        const signatureId = Number(body.signature_id);
        let signature = null;
        if (Number.isInteger(signatureId) && signatureId > 0) {
          const actorIds = [actor.actorUserId, actor.actorEmployeeId].filter(Boolean);
          const placeholders = actorIds.map(() => "?").join(", ");
          const [signatureRows] = await connection.query(
            `SELECT cs.id, cs.signer_id, cs.signer_name, cs.signed_at,
                    cs.signature_method, cs.result, cs.file_id, cs.version_no,
                    c.contract_code
               FROM contract_signatures cs
               INNER JOIN contracts c ON c.id = cs.contract_id
              WHERE cs.id = ? AND cs.contract_id = ? AND cs.result = 'SUCCESS'
                AND cs.signer_id IN (${placeholders})
              LIMIT 1`,
            [signatureId, contractId, ...actorIds],
          );
          if (!signatureRows.length) {
            throw fail(
              "Không tìm thấy xác nhận ký hợp lệ của bạn cho hợp đồng này; không ghi nhận ký giả.",
              409,
            );
          }
          signature = signatureRows[0];
        } else {
          // Tối ưu luồng ký tái ký trực tiếp: ghi nhận chữ ký điện tử chính thức cho bên COMPANY hoặc EMPLOYEE
          const [[contractRow]] = await connection.query(
            "SELECT contract_code, employee_id FROM contracts WHERE id = ? LIMIT 1",
            [contractId],
          );
          const [[latestFile]] = await connection.query(
            "SELECT id, version_no, file_path, file_name, mime_type, file_size FROM contract_files WHERE renewal_case_id = ? ORDER BY version_no DESC, id DESC LIMIT 1",
            [input.caseId],
          );
          const signerName = normalizeText(user?.full_name || user?.username || (party === "COMPANY" ? "Đại diện Công ty" : row.employee_name));
          const [[hasPartyCol]] = await connection.query(
            `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_signatures' AND COLUMN_NAME = 'signer_party'`,
          );
          const includeParty = Number(hasPartyCol?.cnt || 0) > 0;
          const [sigIns] = await connection.query(
            `INSERT INTO contract_signatures
               (contract_id, contract_code, employee_id, submission_id, file_id, version_no,
                signer_id, signer_role, ${includeParty ? "signer_party, " : ""}signer_name, signed_at, result, signature_method,
                official_file_path, official_file_name, mime_type, file_size)
             VALUES (?, ?, ?, 0, ?, ?, ?, ?, ${includeParty ? "?, " : ""}?, NOW(), 'SUCCESS', 'RENEWAL_E_SIGN', ?, ?, ?, ?)`,
            [
              contractId,
              contractRow?.contract_code || row.contract_code,
              Number(row.employee_id),
              Number(latestFile?.id || 0),
              Number(latestFile?.version_no || 1),
              actor.actorUserId || actor.actorEmployeeId,
              party === "COMPANY" ? String(user?.role_id || "DIRECTOR") : "EMPLOYEE",
              ...(includeParty ? [party] : []),
              signerName,
              latestFile?.file_path || "",
              latestFile?.file_name || `${contractRow?.contract_code || row.contract_code}.pdf`,
              latestFile?.mime_type || "application/pdf",
              Number(latestFile?.file_size || 0),
            ],
          );
          signature = {
            id: Number(sigIns.insertId),
            signer_id: actor.actorUserId || actor.actorEmployeeId,
            signer_name: signerName,
            signed_at: new Date(),
            signature_method: "RENEWAL_E_SIGN",
          };
        }
        await connection.query(
          `UPDATE contract_renewal_assignments
              SET assignment_status = 'COMPLETED', completed_at = NOW()
            WHERE id = ?`,
          [assignment.id],
        );
        const recorded = await readRecordedSignatures(connection, input.caseId);
        recorded[party] = {
          signature_id: Number(signature.id),
          signer_user_id: actor.actorUserId,
          signer_name: signature.signer_name,
          employee_id: Number(assignment.assignee_employee_id) || null,
          signed_at: signature.signed_at,
        };
        const completed = Boolean(recorded.COMPANY && recorded.EMPLOYEE);
        const signedAt = completed
          ? [recorded.COMPANY.signed_at, recorded.EMPLOYEE.signed_at].sort().at(-1)
          : signature.signed_at;
        if (completed) {
          await activateRenewalContract(connection, input.caseId, contractId, signedAt, actor.actorUserId, recorded);
          await connection.query(
            `UPDATE contracts
                SET status = 'TERMINATED', superseded_at = NOW(), actual_end_reason = 'RENEWED'
              WHERE id = ? AND status <> 'TERMINATED'`,
            [row.old_contract_id],
          );
        }
        const nextStatus = completed
          ? "COMPLETED"
          : party === "COMPANY"
            ? "SIGNED_COMPANY"
            : "SIGNED_EMPLOYEE";
        await connection.query(
          `UPDATE contract_renewals
              SET sign_status = ?, signed_at = ?,
                  completion_status = ?, draft_status = ?,
                  status = CASE WHEN ? THEN 'COMPLETED' ELSE status END,
                  is_open = CASE WHEN ? THEN 0 ELSE is_open END,
                  completed_at = CASE WHEN ? THEN NOW() ELSE completed_at END,
                  updated_by_user_id = ?
            WHERE id = ?`,
          [
            nextStatus,
            signedAt,
            completed ? "COMPLETED" : row.completion_status || null,
            completed ? "LOCKED" : row.draft_status,
            completed ? 1 : 0,
            completed ? 1 : 0,
            completed ? 1 : 0,
            actor.actorUserId,
            input.caseId,
          ],
        );
        const response = {
          case_id: input.caseId,
          action_code: DRAFT_ACTION.SIGNATURE_RECORDED,
          party,
          signature_id: Number(signature.id),
          signature_method: signature.signature_method,
          signed_at: signature.signed_at,
          sign_status: nextStatus,
          completion_status: completed ? "COMPLETED" : null,
          assignment_id: Number(assignment.id),
        };
        await insertDraftLog(connection, {
          ...actor,
          caseId: input.caseId,
          stageCode: stageForParty(party),
          actionCode: DRAFT_ACTION.SIGNATURE_RECORDED,
          fromStatus: row.sign_status,
          toStatus: nextStatus,
          relatedContractId: contractId,
          relatedFileId: signature.file_id ? Number(signature.file_id) : null,
          comment: `${party === "COMPANY" ? "Công ty" : "Nhân viên"} đã ký hợp đồng ${signature.contract_code} phiên bản v${Number(signature.version_no || 0)} qua ${signature.signature_method}.`,
          payloadAfter: {
            ...response,
            new_contract_id: contractId,
            file_id: signature.file_id ? Number(signature.file_id) : null,
            version_no: Number(signature.version_no || 0),
            idempotency_key: input.key,
          },
        });
        return response;
      }),
    "ghi nhận ký hợp đồng tái ký",
  );
};

export const signStageCodes = {
  draft: DRAFT_STAGE,
  company: COMPANY_SIGN_STAGE,
  employee: EMPLOYEE_SIGN_STAGE,
};
