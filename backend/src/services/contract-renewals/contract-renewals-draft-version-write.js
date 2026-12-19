import {
  fail,
  normalizeText,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  DRAFT_ACTION,
  DRAFT_STAGE,
  EMPLOYEE_REVIEW_STAGE,
} from "./contract-renewals-draft-common.js";
import {
  assertApprovedProposal,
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
import { ensureRenewalContract } from "./contract-renewals-new-contract.js";
import {
  createNotification,
  publishNotificationRow,
} from "../notifications/notification.service.js";

const parseContractFields = (body = {}) => {
  const contractType = normalizeText(body.contract_type).slice(0, 80);
  const startDate = normalizeText(body.start_date).slice(0, 10);
  const endDate = normalizeText(body.end_date).slice(0, 10);
  const signedSalaryRaw = body.signed_salary;
  const insuranceSalaryRaw = body.insurance_salary;
  const hasSigned =
    signedSalaryRaw !== undefined &&
    signedSalaryRaw !== null &&
    String(signedSalaryRaw).trim() !== "";
  const hasInsurance =
    insuranceSalaryRaw !== undefined &&
    insuranceSalaryRaw !== null &&
    String(insuranceSalaryRaw).trim() !== "";
  const signedSalary = hasSigned
    ? Number(String(signedSalaryRaw).replace(/[,\s₫]/g, ""))
    : null;
  const insuranceSalary = hasInsurance
    ? Number(String(insuranceSalaryRaw).replace(/[,\s₫]/g, ""))
    : null;
  const hasAny =
    Boolean(contractType) ||
    Boolean(startDate) ||
    Boolean(endDate) ||
    hasSigned ||
    hasInsurance;
  if (!hasAny) return null;

  if (!contractType) throw fail("Vui lòng nhập loại hợp đồng mới.", 400);
  if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    throw fail("Vui lòng nhập ngày bắt đầu hợp đồng hợp lệ.", 400);
  }
  if (!endDate || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw fail("Vui lòng nhập ngày kết thúc hợp đồng hợp lệ.", 400);
  }
  if (endDate < startDate) {
    throw fail("Ngày kết thúc hợp đồng phải sau ngày bắt đầu.", 400);
  }
  if (!hasSigned || !Number.isFinite(signedSalary) || signedSalary < 0) {
    throw fail("Vui lòng nhập lương ký hợp đồng hợp lệ.", 400);
  }
  if (hasInsurance && (!Number.isFinite(insuranceSalary) || insuranceSalary < 0)) {
    throw fail("Lương bảo hiểm không hợp lệ.", 400);
  }
  return {
    contractType,
    startDate,
    endDate,
    signedSalary,
    insuranceSalary: hasInsurance ? insuranceSalary : null,
  };
};

export const saveDraftContractVersion = (user, body, file = null) => {
  const input = prepareDraftInput(body);
  const actor = draftActorContext(user, input.caseId);
  const contractFields = parseContractFields(body);
  if (!file && !contractFields) {
    throw fail(
      "Vui lòng nhập thông tin hợp đồng mới hoặc chọn file hợp đồng (.docx/.pdf).",
      400,
    );
  }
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
        let ensuredContract = null;
        try {
          if (contractFields) {
            const noteValue = normalizeText(body.change_note).slice(0, 5000);
            await connection.query(
              `UPDATE contract_renewals
                  SET proposed_contract_type = ?,
                      proposed_start_date = ?,
                      proposed_end_date = ?,
                      proposed_signed_salary = ?,
                      proposed_insurance_salary = COALESCE(?, proposed_insurance_salary),
                      proposal_note = COALESCE(NULLIF(?, ''), proposal_note),
                      updated_by_user_id = ?
                WHERE id = ?`,
              [
                contractFields.contractType,
                contractFields.startDate,
                contractFields.endDate,
                contractFields.signedSalary,
                contractFields.insuranceSalary,
                noteValue,
                actor.actorUserId,
                input.caseId,
              ],
            );
            ensuredContract = await ensureRenewalContract(
              connection,
              input.caseId,
              actor.actorUserId,
            );
          }

          if (file) {
            savedFile = await insertDraftVersion(connection, {
              caseId: input.caseId,
              oldContractId: row.old_contract_id,
              actorUserId: actor.actorUserId,
              actorEmployeeId: actor.actorEmployeeId,
              changeNote: body.change_note,
              file,
            });
          }

          await connection.query(
            `UPDATE contract_renewals
                SET draft_status = 'VERSION_SAVED',
                    employee_review_status = ?,
                    current_stage = ?,
                    updated_by_user_id = ?
              WHERE id = ?`,
            [
              normalizeText(row.employee_review_status) === "REVISION_REQUESTED"
                ? "REVISION_IN_PROGRESS"
                : row.employee_review_status || null,
              DRAFT_STAGE,
              actor.actorUserId,
              input.caseId,
            ],
          );

          const response = {
            case_id: input.caseId,
            action_code: DRAFT_ACTION.VERSION_SAVED,
            file_id: savedFile?.file_id || null,
            version_no: savedFile?.version_no || null,
            replaced_file_id: savedFile?.replaced_file_id || null,
            new_contract_id: ensuredContract?.contract_id || row.new_contract_id || null,
            new_contract_code: ensuredContract?.contract_code || null,
          };

          const summaryParts = [];
          if (ensuredContract?.contract_code) {
            summaryParts.push(
              `Tạo/cập nhật hợp đồng mới dự thảo ${ensuredContract.contract_code} dựa trên hợp đồng cũ ${row.contract_code || ""}.`,
            );
          }
          if (savedFile) {
            summaryParts.push(`Lưu phiên bản file v${savedFile.version_no} (${savedFile.file_name}).`);
          }
          if (normalizeText(body.change_note)) {
            summaryParts.push(normalizeText(body.change_note).slice(0, 5000));
          }

          await insertDraftLog(connection, {
            ...actor,
            caseId: input.caseId,
            stageCode: DRAFT_STAGE,
            actionCode: DRAFT_ACTION.VERSION_SAVED,
            fromStatus: row.draft_status,
            toStatus: "VERSION_SAVED",
            comment: summaryParts.join(" ").trim(),
            relatedFileId: savedFile?.file_id || null,
            relatedContractId: ensuredContract?.contract_id || row.old_contract_id,
            payloadAfter: {
              ...response,
              contract_fields: contractFields,
              change_note: normalizeText(body.change_note).slice(0, 5000) || null,
              file_name: savedFile?.file_name || null,
              checksum_sha256: savedFile?.checksum_sha256 || null,
              idempotency_key: input.key,
            },
          });
          return response;
        } catch (error) {
          await removeDraftFile(savedFile?.absolute_path);
          throw error;
        }
      }),
    "lưu hợp đồng mới dự thảo",
  );
};

export const submitDraftForEmployeeReview = async (user, body) => {
  const input = prepareDraftInput(body);
  const actor = draftActorContext(user, input.caseId);
  const result = await runDraftWrite(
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
        await assertDraftStageActor(connection, user, input.caseId);

        const latest = await latestDraftVersion(connection, input.caseId);
        const [caseMetaRows] = await connection.query(
          `SELECT proposed_contract_type,
                  DATE_FORMAT(proposed_start_date, '%Y-%m-%d') AS proposed_start_date,
                  DATE_FORMAT(proposed_end_date, '%Y-%m-%d') AS proposed_end_date,
                  proposed_signed_salary, new_contract_id
             FROM contract_renewals
            WHERE id = ? LIMIT 1`,
          [input.caseId],
        );
        const meta = caseMetaRows[0] || {};
        const hasContractData = Boolean(
          meta.new_contract_id ||
            (normalizeText(meta.proposed_contract_type) &&
              meta.proposed_start_date &&
              meta.proposed_end_date &&
              meta.proposed_signed_salary !== null),
        );
        if (!latest && !hasContractData) {
          throw fail(
            "Vui lòng tạo hợp đồng mới hoặc lưu file phiên bản hợp đồng trước khi gửi nhân viên xem xét.",
            409,
          );
        }

        const employeeUser = await resolveEmployeeUser(connection, row.employee_id);
        if (!employeeUser) {
          throw fail("Nhân viên chưa có tài khoản để xem xét hợp đồng.", 409);
        }

        let newContractId = meta.new_contract_id ? Number(meta.new_contract_id) : null;
        let newContractCode = null;
        if (
          !newContractId &&
          normalizeText(meta.proposed_contract_type) &&
          meta.proposed_start_date &&
          meta.proposed_end_date &&
          meta.proposed_signed_salary !== null
        ) {
          const ensured = await ensureRenewalContract(
            connection,
            input.caseId,
            actor.actorUserId,
          );
          newContractId = ensured.contract_id;
          newContractCode = ensured.contract_code;
        } else if (newContractId) {
          const [cRows] = await connection.query(
            "SELECT contract_code FROM contracts WHERE id = ? LIMIT 1",
            [newContractId],
          );
          newContractCode = cRows[0]?.contract_code || null;
        }

        if (newContractId) {
          await connection.query(
            `UPDATE contracts
                SET approval_status = 'PENDING_EMPLOYEE_SIGN',
                    employee_sent_at = NOW(),
                    employee_sent_by = COALESCE(?, employee_sent_by)
              WHERE id = ?
                AND COALESCE(approval_status, 'DRAFT') IN ('DRAFT', 'EMPLOYEE_REVISION_REQUESTED', 'REJECTED')`,
            [actor.actorEmployeeId || null, newContractId],
          );
          if (actor.actorEmployeeId) {
            await connection
              .query(
                `INSERT INTO contract_approval_logs
                  (contract_id, contract_source, actor_id, action, note)
                 VALUES (?, 'CONTRACT', ?, 'SEND_TO_EMPLOYEE', ?)`,
                [
                  newContractId,
                  actor.actorEmployeeId,
                  `HR gửi hợp đồng tái ký ${newContractCode || ""} cho nhân viên xem và ký xác nhận.`,
                ],
              )
              .catch(() => {});
          }
        }

        await upsertAssignment(connection, {
          caseId: input.caseId,
          stageCode: EMPLOYEE_REVIEW_STAGE,
          assigneeUserId: employeeUser.user_id,
          assigneeEmployeeId: employeeUser.employee_id,
          assignedByUserId: actor.actorUserId,
          note: latest
            ? `Gửi hợp đồng mới (${newContractCode || `v${latest.version_no}`}) cho nhân viên xem xét.`
            : `Gửi thông tin hợp đồng mới ${newContractCode || ""} cho nhân viên xem xét.`,
          current: true,
        });

        await connection.query(
          `UPDATE contract_renewals
              SET draft_status = 'SUBMITTED_FOR_REVIEW',
                  employee_review_status = 'WAITING',
                  current_stage = ?,
                  current_assignee_user_id = ?,
                  updated_by_user_id = ?
            WHERE id = ?`,
          [EMPLOYEE_REVIEW_STAGE, employeeUser.user_id, actor.actorUserId, input.caseId],
        );

        await connection.query(
          `UPDATE notifications
              SET is_resolved = 1, is_read = 1,
                  read_at = COALESCE(read_at, NOW()),
                  resolved_at = COALESCE(resolved_at, NOW())
            WHERE target_type = 'CONTRACT_RENEWAL'
              AND target_id = ?
              AND type IN ('CONTRACT_RENEWAL_STEP_5_EVALUATION_RESULT', 'CONTRACT_RENEWAL_STEP_5_MANAGER_EVALUATION_RECEIVE')
              AND is_resolved = 0`,
          [input.caseId],
        );

        const response = {
          case_id: input.caseId,
          case_code: row.case_code,
          action_code: DRAFT_ACTION.SUBMITTED,
          version_no: latest?.version_no || null,
          file_id: latest?.file_id || null,
          new_contract_id: newContractId,
          new_contract_code: newContractCode,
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
          relatedContractId: newContractId || null,
          relatedFileId: latest?.file_id || null,
          comment: latest
            ? `Gửi hợp đồng mới ${newContractCode || ""} (file v${latest.version_no}) cho nhân viên xem xét.`
            : `Gửi thông tin hợp đồng mới ${newContractCode || ""} cho nhân viên xem xét.`,
          payloadAfter: {
            ...response,
            submitted_by_user_id: actor.actorUserId,
            idempotency_key: input.key,
          },
        });

        const notificationRow = await createNotification(connection, {
          recipient_user_id: Number(employeeUser.user_id),
          recipient_employee_id: Number(row.employee_id),
          audience_scope: "INDIVIDUAL",
          type: "CONTRACT_RENEWAL_STEP_10_EMPLOYEE_REVIEW",
          title: `Xem xét hợp đồng tái ký mới (${row.case_code})`,
          message: `HR đã chuẩn bị hợp đồng lao động mới ${newContractCode || `cho hồ sơ ${row.case_code}`}. Vui lòng xem chi tiết và phản hồi xác nhận.`,
          priority: "HIGH",
          display_mode: "MODAL",
          require_action: 1,
          action_label: "Xem hợp đồng mới",
          action_url: "#/ho-so-ca-nhan",
          target_type: "CONTRACT_RENEWAL",
          target_id: input.caseId,
          dedupe_key: `STEP_10_EMPLOYEE_REVIEW:${input.caseId}:${latest?.version_no || newContractId || Date.now()}`,
          event_key: `STEP_10_EMPLOYEE_REVIEW:${input.caseId}`,
          payload: {
            case_id: input.caseId,
            renewal_case_id: input.caseId,
            case_code: row.case_code,
            new_contract_id: newContractId,
            new_contract_code: newContractCode,
            file_id: latest?.file_id || null,
          },
        });

        return { ...response, notificationRow };
      }),
    "gửi hợp đồng dự thảo cho nhân viên",
  );

  if (result?.notificationRow) {
    publishNotificationRow(result.notificationRow);
    delete result.notificationRow;
  }
  return result;
};
