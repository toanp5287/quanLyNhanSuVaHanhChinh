import { db } from "../../config/database.js";
import { hasAnyPermission } from "../../utils/helper.js";
import {
  fail,
  normalizeText,
  parsePositiveInt,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  DIRECTOR_SIGN_STAGE,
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
  resolveEmployeeUser,
  runDraftWrite,
  upsertAssignment,
} from "./contract-renewals-draft-access.js";
import {
  linkNewContract,
  readRecordedSignatures,
} from "./contract-renewals-draft-state.js";
import {
  insertSignedContractFile,
  latestDraftVersion,
  removeDraftFile,
} from "./contract-renewals-draft-files.js";
import { activateRenewalContract, ensureRenewalContract } from "./contract-renewals-new-contract.js";
import {
  createNotification,
  notify,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import {
  parseDirectorSignatureData,
  saveDirectorSignatureFile,
} from "./contract-renewals-signature-helper.js";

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
        if (party === "COMPANY") {
          const priorSignatures = await readRecordedSignatures(connection, input.caseId);
          if (!priorSignatures.EMPLOYEE && normalizeText(row.sign_status) !== "SIGNED_EMPLOYEE") {
            throw fail(
              "Nhân viên chưa ký xác nhận hợp đồng mới, chưa thể trình/ghi nhận chữ ký Giám đốc.",
              400,
            );
          }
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
        } else if (party === "EMPLOYEE") {
          await connection.query(
            `UPDATE contracts
                SET approval_status = 'EMPLOYEE_SIGNED',
                    employee_signed_at = COALESCE(employee_signed_at, NOW())
              WHERE id = ?
                AND COALESCE(approval_status, 'DRAFT') IN ('DRAFT', 'PENDING_EMPLOYEE_SIGN')`,
            [contractId],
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

export const completeRenewalSigning = async (user, body, file = null) => {
  const input = prepareInput(body);
  const actor = draftActorContext(user, input.caseId);
  if (!hasAnyPermission(user?.permissions, ["HR.CONTRACT_MANAGE"])) {
    throw fail("Chỉ HR được hoàn tất ký kết và lưu hợp đồng tái ký.", 403);
  }
  const companySignerUserId = parsePositiveInt(body?.company_signer_user_id, null);
  const signedAtRaw = normalizeText(body?.signed_at);
  const signedAt = signedAtRaw
    ? `${signedAtRaw.replace("T", " ").slice(0, 16)}:00`
    : new Date().toISOString().slice(0, 19).replace("T", " ");
  const contractType = normalizeText(body?.contract_type).slice(0, 80);
  const startDate = normalizeText(body?.start_date).slice(0, 10);
  const endDate = normalizeText(body?.end_date).slice(0, 10);
  const signedSalaryRaw = body?.signed_salary;
  const insuranceSalaryRaw = body?.insurance_salary;
  const hasSignedSalary = signedSalaryRaw !== undefined && signedSalaryRaw !== null && String(signedSalaryRaw).trim() !== "";
  const hasInsuranceSalary = insuranceSalaryRaw !== undefined && insuranceSalaryRaw !== null && String(insuranceSalaryRaw).trim() !== "";
  const signedSalary = hasSignedSalary ? Number(String(signedSalaryRaw).replace(/[,\s₫]/g, "")) : null;
  const insuranceSalary = hasInsuranceSalary ? Number(String(insuranceSalaryRaw).replace(/[,\s₫]/g, "")) : null;
  if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    throw fail("Ngày bắt đầu hợp đồng không hợp lệ.", 400);
  }
  if (endDate && !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw fail("Ngày kết thúc hợp đồng không hợp lệ.", 400);
  }
  if (startDate && endDate && endDate < startDate) {
    throw fail("Ngày kết thúc hợp đồng phải sau ngày bắt đầu.", 400);
  }
  if (hasSignedSalary && (!Number.isFinite(signedSalary) || signedSalary < 0)) {
    throw fail("Lương ký hợp đồng không hợp lệ.", 400);
  }
  if (hasInsuranceSalary && (!Number.isFinite(insuranceSalary) || insuranceSalary < 0)) {
    throw fail("Lương bảo hiểm không hợp lệ.", 400);
  }
  const updateNote = normalizeText(body?.note).slice(0, 5000);
  let savedSignedFile = null;

  const result = await runDraftWrite(
    () =>
      runInTransaction(async (connection) => {
        const row = await loadCaseForDraft(connection, input.caseId, user);
        assertApprovedProposal(row);
        assertExpectedUpdate(row, input.expected);
        if (normalizeText(row.completion_status) === "COMPLETED") {
          throw fail("Hồ sơ tái ký này đã hoàn tất.", 409);
        }
        const existingSignatures = await readRecordedSignatures(connection, input.caseId);
        let newContractApprovalStatus = "";
        if (row.new_contract_id) {
          const [ncRows] = await connection.query(
            "SELECT approval_status FROM contracts WHERE id = ? LIMIT 1",
            [Number(row.new_contract_id)],
          );
          newContractApprovalStatus = normalizeText(ncRows[0]?.approval_status).toUpperCase();
        }
        const employeeConfirmed =
          normalizeText(row.employee_review_status) === "AGREED" ||
          Boolean(existingSignatures.EMPLOYEE) ||
          ["EMPLOYEE_SIGNED", "PENDING_APPROVAL", "APPROVED", "SIGNED"].includes(
            newContractApprovalStatus,
          );
        if (!employeeConfirmed) {
          throw fail(
            "Nhân viên chưa ký xác nhận hợp đồng mới, chưa thể hoàn tất ký kết & lưu trữ.",
            400,
          );
        }
        const existing = await findIdempotentDraftLog(
          connection,
          input.caseId,
          "STEP_12_RENEWAL_COMPLETED",
          input.key,
        );
        if (existing) return existing;

        const fieldUpdates = [];
        const fieldValues = [];
        if (contractType) {
          fieldUpdates.push("proposed_contract_type = ?");
          fieldValues.push(contractType);
        }
        if (startDate) {
          fieldUpdates.push("proposed_start_date = ?");
          fieldValues.push(startDate);
        }
        if (endDate) {
          fieldUpdates.push("proposed_end_date = ?");
          fieldValues.push(endDate);
        }
        if (hasSignedSalary) {
          fieldUpdates.push("proposed_signed_salary = ?");
          fieldValues.push(signedSalary);
        }
        if (hasInsuranceSalary) {
          fieldUpdates.push("proposed_insurance_salary = ?");
          fieldValues.push(insuranceSalary);
        }
        if (updateNote) {
          fieldUpdates.push("proposal_note = ?");
          fieldValues.push(updateNote);
        }
        if (normalizeText(row.approval_status) !== "APPROVED") {
          fieldUpdates.push(
            "proposal_status = COALESCE(proposal_status, 'CLOSED')",
            "approval_status = 'APPROVED'",
            "approved_by_user_id = COALESCE(approved_by_user_id, ?)",
            "approved_at = COALESCE(approved_at, NOW())",
          );
          fieldValues.push(actor.actorUserId);
        }
        if (fieldUpdates.length) {
          fieldUpdates.push("updated_by_user_id = ?");
          fieldValues.push(actor.actorUserId, input.caseId);
          await connection.query(
            `UPDATE contract_renewals SET ${fieldUpdates.join(", ")} WHERE id = ?`,
            fieldValues,
          );
        }

        const ensured = await ensureRenewalContract(
          connection,
          input.caseId,
          actor.actorUserId,
        );
        const newContractId = Number(ensured.contract_id);
        const latestDraft = await latestDraftVersion(connection, input.caseId);

        try {
          if (file) {
            savedSignedFile = await insertSignedContractFile(connection, {
              caseId: input.caseId,
              newContractId,
              actorUserId: actor.actorUserId,
              actorEmployeeId: actor.actorEmployeeId,
              file,
              note: body?.note || "Bản hợp đồng tái ký đã hoàn tất ký kết.",
            });
          }

          let companySigner = null;
          if (companySignerUserId) {
            companySigner = await assertActiveTarget(connection, companySignerUserId);
            await assertTargetPermission(
              connection,
              companySigner.role_id,
              COMPANY_SIGNER_PERMISSIONS,
            );
          } else {
            const [signerRows] = await connection.query(
              `SELECT u.id AS user_id, u.username, u.role_id, u.employee_id, e.full_name
                 FROM users u
                 INNER JOIN role_permissions rp ON rp.role_id = u.role_id
                 INNER JOIN permissions p ON p.id = rp.permission_id
                 LEFT JOIN employees e ON e.id = u.employee_id
                WHERE u.is_active = 1 AND p.permission_code = 'HR.CONTRACT_SIGN'
                ORDER BY u.id ASC LIMIT 1`,
            );
            companySigner = signerRows[0] || {
              user_id: actor.actorUserId,
              employee_id: actor.actorEmployeeId,
              full_name: user?.full_name || user?.username || "Đại diện công ty",
            };
          }

          const employeeUser = await resolveEmployeeUser(connection, row.employee_id);
          const signatures = {
            COMPANY: {
              signer_user_id: Number(companySigner.user_id),
              signer_name: companySigner.full_name || companySigner.username || null,
              signed_at: signedAt,
            },
            EMPLOYEE: {
              employee_id: Number(row.employee_id),
              signer_user_id: employeeUser?.user_id ? Number(employeeUser.user_id) : null,
              signer_name: row.employee_name || employeeUser?.full_name || null,
              signed_at: signedAt,
            },
          };

          const activated = await activateRenewalContract(
            connection,
            input.caseId,
            newContractId,
            signedAt,
            actor.actorUserId,
            signatures,
          );

          await connection.query(
            `UPDATE contract_renewal_assignments
                SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
              WHERE renewal_case_id = ? AND is_current = 1`,
            [input.caseId],
          );

          await connection.query(
            `UPDATE contract_renewals
                SET sign_status = 'COMPLETED',
                    signed_at = ?,
                    employee_review_status = COALESCE(NULLIF(NULLIF(employee_review_status, ''), 'WAITING'), 'AGREED'),
                    draft_status = 'LOCKED',
                    completion_status = 'COMPLETED',
                    status = 'COMPLETED',
                    current_stage = 'STEP_12_COMPLETED',
                    result_code = 'RENEWED',
                    is_open = 0,
                    current_assignee_user_id = NULL,
                    assignment_status = 'COMPLETED',
                    completed_at = NOW(),
                    updated_by_user_id = ?
              WHERE id = ?`,
            [signedAt, actor.actorUserId, input.caseId],
          );

          await connection.query(
            `UPDATE notifications
                SET is_resolved = 1, is_read = 1,
                    read_at = COALESCE(read_at, NOW()),
                    resolved_at = COALESCE(resolved_at, NOW())
              WHERE target_id = ?
                AND target_type IN ('CONTRACT_RENEWAL', 'CONTRACT_RENEWAL_STEP_3_INTENT_REQUEST')
                AND is_resolved = 0
                AND type <> 'CONTRACT_RENEWAL_COMPLETED'`,
            [input.caseId],
          );

          const response = {
            case_id: input.caseId,
            case_code: row.case_code,
            action_code: "STEP_12_RENEWAL_COMPLETED",
            new_contract_id: newContractId,
            new_contract_code: activated.contract_code,
            old_contract_id: Number(row.old_contract_id),
            old_contract_preserved: true,
            signed_at: signedAt,
            effective_date: activated.effective_date,
            file_id: savedSignedFile?.file_id || latestDraft?.file_id || null,
            file_name: savedSignedFile?.file_name || latestDraft?.file_name || null,
            sign_status: "COMPLETED",
            completion_status: "COMPLETED",
            status: "COMPLETED",
          };

          await insertDraftLog(connection, {
            ...actor,
            caseId: input.caseId,
            stageCode: "STEP_12_COMPLETED",
            actionCode: "STEP_12_RENEWAL_COMPLETED",
            fromStatus: row.case_status,
            toStatus: "COMPLETED",
            recipientUserId: employeeUser?.user_id ? Number(employeeUser.user_id) : null,
            recipientEmployeeId: Number(row.employee_id),
            relatedContractId: newContractId,
            relatedFileId: savedSignedFile?.file_id || latestDraft?.file_id || null,
            comment: `Hoàn tất ký kết và lưu hợp đồng mới ${activated.contract_code} vào hệ thống; giữ nguyên hợp đồng cũ ${row.contract_code || ""} và toàn bộ lịch sử.`,
            payloadAfter: {
              ...response,
              idempotency_key: input.key,
            },
          });

          let notificationRow = null;
          if (employeeUser?.user_id) {
            notificationRow = await createNotification(connection, {
              recipient_user_id: Number(employeeUser.user_id),
              recipient_employee_id: Number(row.employee_id),
              audience_scope: "INDIVIDUAL",
              type: "CONTRACT_RENEWAL_COMPLETED",
              title: `Hoàn tất tái ký hợp đồng ${activated.contract_code}`,
              message: `Hợp đồng lao động mới ${activated.contract_code} (hiệu lực từ ${activated.effective_date}) đã hoàn tất ký kết và lưu vào hệ thống.`,
              priority: "MEDIUM",
              display_mode: "TOAST",
              require_action: 0,
              action_url: "#/ho-so-ca-nhan",
              target_type: "CONTRACT_RENEWAL",
              target_id: input.caseId,
              dedupe_key: `STEP_12_RENEWAL_COMPLETED:${input.caseId}`,
              event_key: `STEP_12_RENEWAL_COMPLETED:${input.caseId}`,
              payload: response,
            });
          }

          return { ...response, notificationRow };
        } catch (error) {
          await removeDraftFile(savedSignedFile?.absolute_path);
          throw error;
        }
      }),
    "hoàn tất ký kết hợp đồng tái ký",
  );

  if (result?.notificationRow) {
    publishNotificationRow(result.notificationRow);
    delete result.notificationRow;
  }
  return result;
};

const resolveCompanySignerTarget = async (connection, requestedUserId = null) => {
  const targetId = parsePositiveInt(requestedUserId, null);
  if (targetId) {
    const [[row]] = await connection.query(
      `SELECT u.id AS user_id, u.employee_id, u.username, u.role_id,
              COALESCE(e.full_name, u.username) AS full_name
         FROM users u
         LEFT JOIN employees e ON e.id = u.employee_id
        WHERE u.id = ? AND u.is_active = 1
        LIMIT 1`,
      [targetId],
    );
    if (!row) {
      throw fail("Không tìm thấy người ký đại diện công ty hợp lệ.", 404);
    }
    return {
      user_id: Number(row.user_id),
      employee_id: row.employee_id ? Number(row.employee_id) : null,
      username: row.username || null,
      role_id: row.role_id || null,
      full_name: row.full_name || row.username || "Người ký công ty",
      is_delegated: String(row.role_id || "").toUpperCase() !== "DIRECTOR",
    };
  }
  const [[directorRow]] = await connection.query(
    `SELECT u.id AS user_id, u.employee_id, u.username, u.role_id,
            COALESCE(e.full_name, u.username) AS full_name
       FROM users u
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE u.is_active = 1 AND UPPER(u.role_id) = 'DIRECTOR'
      ORDER BY u.id ASC
      LIMIT 1`,
  );
  if (!directorRow) return null;
  return {
    user_id: Number(directorRow.user_id),
    employee_id: directorRow.employee_id ? Number(directorRow.employee_id) : null,
    username: directorRow.username || null,
    role_id: directorRow.role_id || "DIRECTOR",
    full_name: directorRow.full_name || directorRow.username || "Giám đốc",
    is_delegated: false,
  };
};

export const submitRenewalToDirector = async (user, body = {}) => {
  const input = prepareInput(body);
  const actor = draftActorContext(user, input.caseId);
  if (!hasAnyPermission(user?.permissions, ["HR.CONTRACT_MANAGE"])) {
    throw fail("Chỉ HR được trình hợp đồng tái ký lên Giám đốc duyệt & ký.", 403);
  }
  const note = normalizeText(body?.note).slice(0, 1000) || null;
  const requestedSignerUserId = parsePositiveInt(
    body?.signer_user_id ?? body?.company_signer_user_id,
    null,
  );

  const submitted = await runDraftWrite(
    () =>
      runInTransaction(async (connection) => {
        const row = await loadCaseForDraft(connection, input.caseId, user);
        assertApprovedProposal(row);
        if (input.expected) {
          assertExpectedUpdate(row, input.expected);
        }
        const existing = await findIdempotentDraftLog(
          connection,
          input.caseId,
          "STEP_12_SUBMITTED_TO_DIRECTOR",
          input.key,
        );
        if (existing) return existing;

        const newContractId = row.new_contract_id ? Number(row.new_contract_id) : null;
        if (!newContractId) {
          throw fail("Chưa có hợp đồng mới để trình Giám đốc duyệt & ký.", 400);
        }

        const [[contractRow]] = await connection.query(
          `SELECT id, contract_code, contract_type, employee_id, signed_salary, approval_status
             FROM contracts
            WHERE id = ?
            FOR UPDATE`,
          [newContractId],
        );
        if (!contractRow) {
          throw fail("Không tìm thấy hợp đồng mới tương ứng.", 404);
        }
        const approvalStatus = normalizeText(contractRow.approval_status || "DRAFT").toUpperCase();
        if (approvalStatus === "PENDING_APPROVAL") {
          throw fail("Hợp đồng tái ký này đã được trình Giám đốc và đang chờ ký.", 409);
        }
        if (["APPROVED", "SIGNED"].includes(approvalStatus)) {
          throw fail("Hợp đồng tái ký này đã được duyệt hoặc ký chính thức.", 409);
        }
        const [[empSigRow]] = await connection.query(
          `SELECT id
             FROM contract_signatures
            WHERE contract_id = ?
              AND (signer_party = 'EMPLOYEE' OR UPPER(COALESCE(signer_role, '')) = 'EMPLOYEE')
              AND result IN ('SUCCESS', 'SIGNED')
            LIMIT 1`,
          [newContractId],
        );
        const employeeSigned =
          approvalStatus === "EMPLOYEE_SIGNED" ||
          normalizeText(row.employee_review_status).toUpperCase() === "AGREED" ||
          Boolean(empSigRow);
        if (!employeeSigned) {
          throw fail(
            "Nhân viên chưa ký xác nhận hợp đồng mới, chưa thể trình Giám đốc ký.",
            400,
          );
        }

        const [[latestFile]] = await connection.query(
          `SELECT id, version_no
             FROM contract_files
            WHERE contract_id = ? OR renewal_case_id = ?
            ORDER BY version_no DESC, id DESC
            LIMIT 1`,
          [newContractId, input.caseId],
        );
        const [[roundRow]] = await connection.query(
          `SELECT COALESCE(MAX(approval_round), 0) AS max_round
             FROM contract_submission_history
            WHERE contract_id = ?`,
          [newContractId],
        );
        const approvalRound = Number(roundRow?.max_round || 0) + 1;
        await connection.query(
          `UPDATE contract_submission_history
              SET status = 'SUPERSEDED'
            WHERE contract_id = ? AND status = 'PENDING_APPROVAL'`,
          [newContractId],
        );
        if (actor.actorEmployeeId) {
          await connection
            .query(
              `INSERT INTO contract_submission_history
                 (contract_id, employee_id, submitted_by, submitted_at, status, version_id, approval_round, note)
               VALUES (?, ?, ?, NOW(), 'PENDING_APPROVAL', ?, ?, ?)`,
              [
                newContractId,
                Number(row.employee_id),
                actor.actorEmployeeId,
                Number(latestFile?.id || 0),
                approvalRound,
                note || `HR trình hợp đồng tái ký ${contractRow.contract_code} (${row.case_code}) lên Giám đốc duyệt & ký.`,
              ],
            )
            .catch(() => {});
          await connection
            .query(
              `INSERT INTO contract_approval_logs
                 (contract_id, contract_source, actor_id, action, note)
               VALUES (?, 'CONTRACT', ?, 'SUBMIT_APPROVAL', ?)`,
              [
                newContractId,
                actor.actorEmployeeId,
                note || `HR trình hợp đồng tái ký ${contractRow.contract_code} lên Giám đốc duyệt & ký.`,
              ],
            )
            .catch(() => {});
        }

        const targetSigner = await resolveCompanySignerTarget(
          connection,
          requestedSignerUserId,
        );

        await connection.query(
          `UPDATE contracts
              SET approval_status = 'PENDING_APPROVAL'
            WHERE id = ?`,
          [newContractId],
        );

        if (targetSigner?.user_id) {
          await upsertAssignment(connection, {
            caseId: input.caseId,
            stageCode: DIRECTOR_SIGN_STAGE,
            assigneeUserId: targetSigner.user_id,
            assigneeEmployeeId: targetSigner.employee_id || null,
            assignedByUserId: actor.actorUserId,
            note: targetSigner.is_delegated
              ? `HR trình người được ủy quyền ký hợp đồng tái ký (${targetSigner.full_name}).`
              : `HR trình Giám đốc (${targetSigner.full_name}) duyệt & ký chốt hợp đồng tái ký.`,
            current: true,
          });
        }

        await connection.query(
          `UPDATE contract_renewals
              SET current_stage = ?,
                  approval_status = 'PENDING_APPROVAL',
                  sign_status = 'WAITING',
                  current_assignee_user_id = COALESCE(?, current_assignee_user_id),
                  assignment_status = CASE WHEN ? IS NOT NULL THEN 'ASSIGNED' ELSE assignment_status END,
                  updated_by_user_id = ?
            WHERE id = ?`,
          [
            DIRECTOR_SIGN_STAGE,
            targetSigner?.user_id || null,
            targetSigner?.user_id || null,
            actor.actorUserId,
            input.caseId,
          ],
        );

        await connection
          .query(
            `UPDATE notifications
                SET is_resolved = 1, is_read = 1,
                    read_at = COALESCE(read_at, NOW()),
                    resolved_at = COALESCE(resolved_at, NOW())
              WHERE target_type = 'CONTRACT_RENEWAL'
                AND target_id = ?
                AND type = 'CONTRACT_RENEWAL_STEP_10_EMPLOYEE_REVIEWED'
                AND is_resolved = 0`,
            [input.caseId],
          )
          .catch(() => {});

        const response = {
          case_id: input.caseId,
          case_code: row.case_code,
          new_contract_id: newContractId,
          new_contract_code: contractRow.contract_code,
          current_stage: DIRECTOR_SIGN_STAGE,
          approval_status: "PENDING_APPROVAL",
          employee_name: row.employee_name,
          manager_recommendation: row.manager_recommendation || null,
          target_signer: targetSigner,
        };

        await insertDraftLog(connection, {
          ...actor,
          caseId: input.caseId,
          stageCode: DIRECTOR_SIGN_STAGE,
          actionCode: "STEP_12_SUBMITTED_TO_DIRECTOR",
          fromStatus: row.current_stage,
          toStatus: DIRECTOR_SIGN_STAGE,
          relatedContractId: newContractId,
          recipientUserId: targetSigner?.user_id || null,
          recipientEmployeeId: targetSigner?.employee_id || null,
          comment:
            note ||
            (targetSigner?.is_delegated
              ? `HR trình người được ủy quyền ${targetSigner.full_name} duyệt & ký chốt hợp đồng tái ký ${contractRow.contract_code}.`
              : `HR trình Giám đốc ${targetSigner?.full_name || ""} duyệt & ký chốt hợp đồng tái ký ${contractRow.contract_code} (nhân viên đã ký).`),
          payloadAfter: {
            ...response,
            idempotency_key: input.key,
          },
        });

        return response;
      }),
    "trình Giám đốc duyệt & ký hợp đồng tái ký",
  );

  const notifyTarget = submitted?.target_signer?.is_delegated && submitted?.target_signer?.user_id
    ? { userIds: [Number(submitted.target_signer.user_id)] }
    : { roles: ["DIRECTOR"] };

  notify(db, {
    ...notifyTarget,
    type: "CONTRACT_DIRECTOR_APPROVAL_PENDING",
    title: `Hợp đồng tái ký ${submitted.new_contract_code} chờ Giám đốc duyệt & ký`,
    message: `${submitted.employee_name || "Nhân viên"} đã ký xác nhận hợp đồng tái ký ${submitted.new_contract_code} (${submitted.case_code})${submitted.manager_recommendation === "Tái ký có điều kiện" ? " [Tái ký có điều kiện]" : ""}. HR đã trình lên để Giám đốc phê duyệt và ký chốt.`,
    priority: "HIGH",
    action_label: "Xem & duyệt ký hợp đồng",
    target_type: "CONTRACT",
    target_id: Number(submitted.new_contract_id),
    dedupe_key: `RENEWAL_DIR_SIGN:${submitted.case_id}:${submitted.new_contract_id}:${Date.now()}`,
    urls: {
      approver: `#/hop-dong?contractId=${submitted.new_contract_id}`,
      hr: `#/hop-dong?contractId=${submitted.new_contract_id}`,
      employee: "#/ho-so-ca-nhan",
    },
    payload: {
      contract_id: Number(submitted.new_contract_id),
      contract_code: submitted.new_contract_code,
      renewal_case_id: Number(submitted.case_id),
      case_code: submitted.case_code,
      manager_recommendation: submitted.manager_recommendation,
    },
  }).catch((err) =>
    console.warn("Notify director renewal sign failed:", err?.message || err),
  );

  return submitted;
};

export const directorApproveAndSignRenewal = async (user, body = {}) => {
  const input = prepareInput(body);
  const actor = draftActorContext(user, input.caseId);
  const roleId = normalizeText(user?.role_id).toUpperCase();
  const hasBaseSignRight =
    ["DIRECTOR", "SUPER_ADMIN"].includes(roleId) ||
    hasAnyPermission(user?.permissions, COMPANY_SIGNER_PERMISSIONS);
  const parsedSignature = parseDirectorSignatureData(
    body.signature_data || body.signatureData,
  );
  const savedSignature = await saveDirectorSignatureFile({
    ...parsedSignature,
    prefix: `renewal-case-${input.caseId}`,
  });
  const signedAt = new Date().toISOString().slice(0, 19).replace("T", " ");
  const signerName =
    normalizeText(user?.full_name || user?.username) || "Giám đốc";

  const completed = await runDraftWrite(
    () =>
      runInTransaction(async (connection) => {
        const row = await loadCaseForDraft(connection, input.caseId, user);
        const [[delegatedStep12]] = await connection.query(
          `SELECT id FROM contract_renewal_assignments
            WHERE renewal_case_id = ?
              AND stage_code = ?
              AND is_current = 1
              AND assignee_user_id = ?
              AND COALESCE(assigned_by_user_id, 0) <> ?
            LIMIT 1`,
          [input.caseId, DIRECTOR_SIGN_STAGE, actor.actorUserId, actor.actorUserId],
        );
        const isAssignedSigner = Boolean(delegatedStep12?.id);
        if (!hasBaseSignRight && !isAssignedSigner) {
          throw fail("Chỉ Giám đốc hoặc người được ủy quyền mới có quyền duyệt & ký chốt hợp đồng tái ký.", 403);
        }
        if (normalizeText(row.completion_status) === "COMPLETED") {
          throw fail("Hồ sơ tái ký này đã hoàn tất.", 409);
        }
        const newContractId = row.new_contract_id ? Number(row.new_contract_id) : null;
        if (!newContractId) {
          throw fail("Không tìm thấy hợp đồng mới để duyệt & ký.", 404);
        }
        const [[contractRow]] = await connection.query(
          `SELECT id, contract_code, employee_id,
                  DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
                  signed_salary, insurance_salary, approval_status
             FROM contracts
            WHERE id = ?
            FOR UPDATE`,
          [newContractId],
        );
        if (!contractRow) {
          throw fail("Không tìm thấy hợp đồng mới.", 404);
        }
        const approvalStatus = normalizeText(contractRow.approval_status || "DRAFT").toUpperCase();
        if (!["PENDING_APPROVAL", "APPROVED"].includes(approvalStatus)) {
          throw fail(
            "Hợp đồng tái ký chưa được nhân viên ký và HR trình lên Giám đốc.",
            400,
          );
        }

        const todayIso = new Date().toISOString().slice(0, 10);
        const startDate = normalizeText(contractRow.start_date) || todayIso;
        const nextContractStatus = startDate <= todayIso ? "ACTIVE" : "SIGNED";

        await connection.query(
          `UPDATE contracts
              SET status = ?,
                  approval_status = 'SIGNED',
                  effective_date = COALESCE(effective_date, ?),
                  approver_id = COALESCE(approver_id, ?),
                  approved_at = COALESCE(approved_at, NOW()),
                  signed_at = ?,
                  signed_by_company_user_id = ?,
                  signed_by_company_name = ?
            WHERE id = ?`,
          [
            nextContractStatus,
            startDate,
            actor.actorEmployeeId || null,
            signedAt,
            actor.actorUserId || null,
            signerName,
            newContractId,
          ],
        );

        await connection.query(
          `UPDATE contracts
              SET superseded_at = COALESCE(superseded_at, NOW())
            WHERE id = ?`,
          [row.old_contract_id],
        );

        if (startDate <= todayIso && Number(contractRow.signed_salary) > 0) {
          await connection.query(
            `UPDATE employees
                SET base_salary = ?,
                    insurance_salary = COALESCE(NULLIF(?, 0), insurance_salary)
              WHERE id = ?`,
            [
              contractRow.signed_salary,
              contractRow.insurance_salary || 0,
              Number(row.employee_id),
            ],
          );
        }

        await connection.query(
          `UPDATE contract_renewal_assignments
              SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
            WHERE renewal_case_id = ? AND is_current = 1`,
          [input.caseId],
        );

        await connection.query(
          `UPDATE contract_renewals
              SET approval_status = 'APPROVED',
                  approved_by_user_id = COALESCE(approved_by_user_id, ?),
                  approved_at = COALESCE(approved_at, NOW()),
                  sign_status = 'COMPLETED',
                  signed_at = ?,
                  draft_status = 'LOCKED',
                  completion_status = 'COMPLETED',
                  status = 'COMPLETED',
                  current_stage = 'COMPLETED',
                  result_code = 'RENEWED',
                  is_open = 0,
                  current_assignee_user_id = NULL,
                  assignment_status = 'COMPLETED',
                  completed_at = NOW(),
                  updated_by_user_id = ?
            WHERE id = ?`,
          [actor.actorUserId, signedAt, actor.actorUserId, input.caseId],
        );

        await connection
          .query(
            `UPDATE contract_submission_history
                SET status = 'APPROVED', reviewed_by = ?, reviewed_at = NOW()
              WHERE contract_id = ? AND status = 'PENDING_APPROVAL'`,
            [actor.actorEmployeeId || actor.actorUserId, newContractId],
          )
          .catch(() => {});

        let companySignatureId = null;
        try {
          const [[latestFile]] = await connection.query(
            `SELECT id, version_no, file_path, file_name, mime_type, file_size
               FROM contract_files
              WHERE contract_id = ? OR renewal_case_id = ?
              ORDER BY version_no DESC, id DESC
              LIMIT 1`,
            [newContractId, input.caseId],
          );
          const [[latestSub]] = await connection.query(
            `SELECT id FROM contract_submission_history
              WHERE contract_id = ?
              ORDER BY id DESC
              LIMIT 1`,
            [newContractId],
          );
          const [sigCols] = await connection.query(
            `SELECT COLUMN_NAME FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_signatures'`,
          );
          const colSet = new Set(sigCols.map((c) => c.COLUMN_NAME));
          const insertCols = [
            "contract_id",
            "contract_code",
            "employee_id",
            "submission_id",
            "file_id",
            "version_no",
            "signer_id",
            "signer_role",
            "signer_name",
            "signed_at",
            "result",
            "signature_method",
            "official_file_path",
            "official_file_name",
            "mime_type",
            "file_size",
          ];
          const insertVals = [
            newContractId,
            contractRow.contract_code,
            Number(row.employee_id),
            Number(latestSub?.id || 0),
            Number(latestFile?.id || 0),
            Number(latestFile?.version_no || 1),
            actor.actorEmployeeId || actor.actorUserId || 0,
            roleId || "DIRECTOR",
            signerName,
            signedAt,
            "SUCCESS",
            "DRAWN_SIGNATURE",
            latestFile?.file_path || savedSignature.relativePath,
            latestFile?.file_name || savedSignature.fileName,
            latestFile?.mime_type || parsedSignature.mimeType,
            Number(latestFile?.file_size || parsedSignature.buffer.length),
          ];
          if (colSet.has("signer_party")) {
            insertCols.push("signer_party");
            insertVals.push("COMPANY");
          }
          if (colSet.has("signature_file_path")) {
            insertCols.push("signature_file_path");
            insertVals.push(savedSignature.relativePath);
          }
          if (colSet.has("signature_file_name")) {
            insertCols.push("signature_file_name");
            insertVals.push(savedSignature.fileName);
          }
          const [sigInsert] = await connection.query(
            `INSERT INTO contract_signatures (${insertCols.join(", ")})
             VALUES (${insertCols.map(() => "?").join(", ")})`,
            insertVals,
          );
          companySignatureId = Number(sigInsert.insertId) || null;
        } catch (sigErr) {
          console.warn("Insert company renewal signature warning:", sigErr?.message || sigErr);
        }

        if (actor.actorEmployeeId) {
          await connection
            .query(
              `INSERT INTO contract_approval_logs
                 (contract_id, contract_source, actor_id, action, note)
               VALUES (?, 'CONTRACT', ?, 'SIGN_OFFICIAL', ?)`,
              [
                newContractId,
                actor.actorEmployeeId,
                `Giám đốc ${signerName} đã duyệt & ký chốt hợp đồng tái ký ${contractRow.contract_code}.`,
              ],
            )
            .catch(() => {});
        }

        const response = {
          case_id: input.caseId,
          case_code: row.case_code,
          employee_id: Number(row.employee_id),
          employee_name: row.employee_name,
          new_contract_id: newContractId,
          new_contract_code: contractRow.contract_code,
          contract_status: nextContractStatus,
          approval_status: "SIGNED",
          status: "COMPLETED",
          current_stage: "COMPLETED",
          signed_at: signedAt,
          signature_id: companySignatureId,
          signature_file_path: savedSignature.relativePath,
        };

        await insertDraftLog(connection, {
          ...actor,
          caseId: input.caseId,
          stageCode: "COMPLETED",
          actionCode: "STEP_12_RENEWAL_COMPLETED",
          fromStatus: row.case_status,
          toStatus: "COMPLETED",
          relatedContractId: newContractId,
          comment: `Giám đốc ${signerName} đã duyệt & ký chốt hợp đồng tái ký ${contractRow.contract_code}. Hồ sơ tái ký hoàn tất.`,
          payloadAfter: {
            ...response,
            idempotency_key: input.key,
          },
        });

        return response;
      }),
    "Giám đốc duyệt & ký chốt hợp đồng tái ký",
  );

  notify(db, {
    employeeIds: [Number(completed.employee_id)],
    hrContractManagers: true,
    type: "CONTRACT_RENEWAL_COMPLETED",
    title: `Hoàn tất tái ký hợp đồng ${completed.new_contract_code}`,
    message: `Giám đốc đã phê duyệt và ký chốt hợp đồng tái ký ${completed.new_contract_code} (${completed.case_code}) cho ${completed.employee_name || "nhân viên"}.`,
    priority: "MEDIUM",
    action_label: "Xem hợp đồng",
    target_type: "CONTRACT_RENEWAL",
    target_id: Number(completed.case_id),
    dedupe_key: `RENEWAL_COMPLETED:${completed.case_id}:${Date.now()}`,
    urls: {
      employee: "#/ho-so-ca-nhan",
      hr: `#/hop-dong?contractId=${completed.new_contract_id}`,
      approver: `#/hop-dong?contractId=${completed.new_contract_id}`,
    },
    payload: completed,
  }).catch((err) =>
    console.warn("Notify renewal completed failed:", err?.message || err),
  );

  return completed;
};

export const listPendingDirectorRenewalContracts = async (user) => {
  const roleId = normalizeText(user?.role_id || user?.role).toUpperCase();
  const actorUserId = Number(user?.user_id || 0);
  const isDirectorOrAdmin = ["DIRECTOR", "SUPER_ADMIN"].includes(roleId);
  const hasSignPerm = hasAnyPermission(user?.permissions, COMPANY_SIGNER_PERMISSIONS);
  const canSeeAll = isDirectorOrAdmin || hasSignPerm;
  if (!canSeeAll && !actorUserId) {
    return { cases: [] };
  }
  const assigneeFilter = canSeeAll
    ? ""
    : " AND EXISTS (SELECT 1 FROM contract_renewal_assignments cra WHERE cra.renewal_case_id = cr.id AND cra.stage_code = ? AND cra.assignee_user_id = ? AND cra.is_current = 1 AND COALESCE(cra.assigned_by_user_id, 0) <> ?)";
  const queryParams = canSeeAll
    ? [DIRECTOR_SIGN_STAGE]
    : [DIRECTOR_SIGN_STAGE, DIRECTOR_SIGN_STAGE, actorUserId, actorUserId];
  const [rows] = await db.query(
    `SELECT
       cr.id AS case_id,
       cr.case_code,
       cr.old_contract_id,
       cr.new_contract_id,
       cr.current_stage,
       cr.approval_status,
       cr.sign_status,
       cr.current_assignee_user_id,
       DATE_FORMAT(cr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
       nc.contract_code AS new_contract_code,
       nc.contract_type,
       DATE_FORMAT(nc.start_date, '%Y-%m-%d') AS start_date,
       DATE_FORMAT(nc.end_date, '%Y-%m-%d') AS end_date,
       nc.signed_salary,
       nc.insurance_salary,
       nc.status AS new_contract_status,
       nc.approval_status AS new_contract_approval_status,
       nc.signed_by_employee_name,
       DATE_FORMAT(nc.employee_signed_at, '%Y-%m-%d %H:%i') AS employee_signed_at,
       e.id AS employee_id,
       e.employee_code,
       e.full_name AS employee_name,
       COALESCE(d.department_name, d.name) AS department_name,
       COALESCE(ae.full_name, au.username) AS assigned_signer_name
     FROM contract_renewals cr
     INNER JOIN contracts nc ON nc.id = cr.new_contract_id
     INNER JOIN employees e ON e.id = cr.employee_id
     LEFT JOIN departments d ON d.id = e.department_id
     LEFT JOIN users au ON au.id = cr.current_assignee_user_id
     LEFT JOIN employees ae ON ae.id = au.employee_id
    WHERE cr.is_open = 1
      AND COALESCE(cr.completion_status, '') <> 'COMPLETED'
      AND (
        cr.current_stage = ?
        OR nc.approval_status IN ('PENDING_APPROVAL', 'APPROVED')
      )
      AND COALESCE(nc.approval_status, '') <> 'SIGNED'
      ${assigneeFilter}
    ORDER BY cr.updated_at DESC, cr.id DESC
    LIMIT 50`,
    queryParams,
  );
  return {
    cases: rows.map((row) => ({
      ...row,
      case_id: Number(row.case_id),
      old_contract_id: Number(row.old_contract_id),
      new_contract_id: Number(row.new_contract_id),
      employee_id: Number(row.employee_id),
      current_assignee_user_id: row.current_assignee_user_id
        ? Number(row.current_assignee_user_id)
        : null,
    })),
  };
};

export const signStageCodes = {
  draft: DRAFT_STAGE,
  company: COMPANY_SIGN_STAGE,
  employee: EMPLOYEE_SIGN_STAGE,
};
