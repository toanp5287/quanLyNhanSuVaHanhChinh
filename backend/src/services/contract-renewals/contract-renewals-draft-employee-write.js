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
  HR_REVIEW_SIGNED_STAGE,
  normalizeDraftDecision,
} from "./contract-renewals-draft-common.js";
import {
  assertActiveTarget,
  assertApprovedProposal,
  draftActorContext,
  findIdempotentDraftLog,
  insertDraftLog,
  loadAssignment,
  loadCaseForDraft,
  runDraftWrite,
  upsertAssignment,
} from "./contract-renewals-draft-access.js";
import { findSubmittingDrafter } from "./contract-renewals-draft-state.js";
import {
  assertExpectedUpdate,
  prepareDraftInput,
} from "./contract-renewals-draft-write-support.js";
import { resolveEvaluationHr } from "./contract-renewals-evaluation-notification.js";
import {
  createNotification,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import {
  parseDirectorSignatureData,
  saveDirectorSignatureFile,
} from "./contract-renewals-signature-helper.js";

export const recordEmployeeDraftReview = async (user, body) => {
  const input = prepareDraftInput(body);
  const actor = draftActorContext(user, input.caseId);
  const rawSig = normalizeText(body?.signature_data || body?.signatureData);
  let savedEmployeeSignature = null;
  if (rawSig) {
    const parsed = parseDirectorSignatureData(rawSig);
    savedEmployeeSignature = await saveDirectorSignatureFile({
      ...parsed,
      prefix: `renewal-employee-${input.caseId}`,
    });
  }
  const result = await runDraftWrite(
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
        const assignment = await loadAssignment(
          connection,
          input.caseId,
          EMPLOYEE_REVIEW_STAGE,
          actor.actorUserId,
        );
        if (normalizeText(row.employee_review_status) !== "WAITING") {
          throw fail("Hợp đồng không ở trạng thái chờ nhân viên xem xét.", 409);
        }
        const agreed = decision.decision === "AGREE";
        const reviewStatus = agreed ? "AGREED" : "REVISION_REQUESTED";
        const draftStatus = agreed ? "AGREED" : "RETURNED_FOR_REVIEW";

        const hrRecipient = await resolveEvaluationHr(connection, input.caseId);
        let recipient = hrRecipient;

        if (agreed) {
          if (assignment) {
            await connection.query(
              `UPDATE contract_renewal_assignments
                  SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
                WHERE id = ?`,
              [assignment.id],
            );
          } else {
            await connection.query(
              `UPDATE contract_renewal_assignments
                  SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
                WHERE renewal_case_id = ? AND stage_code = ? AND is_current = 1`,
              [input.caseId, EMPLOYEE_REVIEW_STAGE],
            );
          }
        } else {
          const drafterId = (await findSubmittingDrafter(connection, input.caseId)) || hrRecipient?.user_id;
          if (drafterId) {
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
        }

        if (row.new_contract_id) {
          const newContractId = Number(row.new_contract_id);
          await connection.query(
            `UPDATE contracts
                SET approval_status = ?,
                    employee_signed_at = CASE WHEN ? = 'EMPLOYEE_SIGNED' THEN COALESCE(employee_signed_at, NOW()) ELSE employee_signed_at END,
                    signed_by_employee_id = CASE WHEN ? = 'EMPLOYEE_SIGNED' THEN COALESCE(signed_by_employee_id, ?) ELSE signed_by_employee_id END,
                    signed_by_employee_name = CASE WHEN ? = 'EMPLOYEE_SIGNED' THEN COALESCE(signed_by_employee_name, ?) ELSE signed_by_employee_name END
              WHERE id = ?
                AND COALESCE(approval_status, 'DRAFT') IN ('DRAFT', 'PENDING_EMPLOYEE_SIGN', 'EMPLOYEE_REVISION_REQUESTED')`,
            [
              agreed ? "EMPLOYEE_SIGNED" : "EMPLOYEE_REVISION_REQUESTED",
              agreed ? "EMPLOYEE_SIGNED" : "EMPLOYEE_REVISION_REQUESTED",
              agreed ? "EMPLOYEE_SIGNED" : "EMPLOYEE_REVISION_REQUESTED",
              Number(row.employee_id),
              agreed ? "EMPLOYEE_SIGNED" : "EMPLOYEE_REVISION_REQUESTED",
              row.employee_name || user?.full_name || "Nhân viên",
              newContractId,
            ],
          );
          if (agreed) {
            const [[existingEmpSig]] = await connection.query(
              `SELECT id FROM contract_signatures
                WHERE contract_id = ?
                  AND (signer_party = 'EMPLOYEE' OR UPPER(COALESCE(signer_role, '')) = 'EMPLOYEE')
                  AND result IN ('SUCCESS', 'SIGNED')
                LIMIT 1`,
              [newContractId],
            );
            if (!existingEmpSig) {
              const [[contractMeta]] = await connection.query(
                "SELECT contract_code FROM contracts WHERE id = ? LIMIT 1",
                [newContractId],
              );
              const [[latestFile]] = await connection.query(
                `SELECT id, version_no, file_path, file_name, mime_type, file_size
                   FROM contract_files
                  WHERE contract_id = ? OR renewal_case_id = ?
                  ORDER BY version_no DESC, id DESC
                  LIMIT 1`,
                [newContractId, input.caseId],
              );
              const [[hasPartyCol]] = await connection.query(
                `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = DATABASE()
                    AND TABLE_NAME = 'contract_signatures'
                    AND COLUMN_NAME = 'signer_party'`,
              );
              const includeParty = Number(hasPartyCol?.cnt || 0) > 0;
              await connection
                .query(
                  `INSERT INTO contract_signatures
                     (contract_id, contract_code, employee_id, submission_id, file_id, version_no,
                      signer_id, signer_role, ${includeParty ? "signer_party, " : ""}signer_name, signed_at, result, signature_method,
                      official_file_path, official_file_name, mime_type, file_size)
                   VALUES (?, ?, ?, 0, ?, ?, ?, 'EMPLOYEE', ${includeParty ? "'EMPLOYEE', " : ""}?, NOW(), 'SUCCESS', 'RENEWAL_E_SIGN', ?, ?, ?, ?)`,
                  [
                    newContractId,
                    contractMeta?.contract_code || row.contract_code,
                    Number(row.employee_id),
                    Number(latestFile?.id || 0),
                    Number(latestFile?.version_no || 1),
                    Number(row.employee_id),
                    row.employee_name || user?.full_name || "Nhân viên",
                    latestFile?.file_path || savedEmployeeSignature?.relativePath || "",
                    latestFile?.file_name ||
                      savedEmployeeSignature?.fileName ||
                      `${contractMeta?.contract_code || row.contract_code}.pdf`,
                    latestFile?.mime_type || (savedEmployeeSignature ? "image/png" : "application/pdf"),
                    Number(latestFile?.file_size || 0),
                  ],
                )
                .catch(() => {});
            }
            await connection
              .query(
                `INSERT INTO contract_approval_logs
                  (contract_id, contract_source, actor_id, action, note)
                 VALUES (?, 'CONTRACT', ?, 'EMPLOYEE_SIGN', ?)`,
                [
                  newContractId,
                  Number(row.employee_id),
                  `Nhân viên ${row.employee_name || ""} đã ký xác nhận hợp đồng tái ký ${row.case_code || ""}.`,
                ],
              )
              .catch(() => {});
          } else {
            await connection
              .query(
                `INSERT INTO contract_approval_logs
                  (contract_id, contract_source, actor_id, action, note)
                 VALUES (?, 'CONTRACT', ?, 'EMPLOYEE_REVISION_REQUEST', ?)`,
                [
                  newContractId,
                  Number(row.employee_id),
                  decision.reason || "Nhân viên đề nghị chỉnh sửa hợp đồng tái ký.",
                ],
              )
              .catch(() => {});
          }
        }

        if (agreed && recipient?.user_id) {
          await upsertAssignment(connection, {
            caseId: input.caseId,
            stageCode: HR_REVIEW_SIGNED_STAGE,
            assigneeUserId: recipient.user_id,
            assigneeEmployeeId: recipient.employee_id || null,
            assignedByUserId: actor.actorUserId,
            note: "Nhân viên đã ký xác nhận hợp đồng mới — chờ HR tiếp nhận và trình Giám đốc.",
            current: true,
          });
        }

        await connection.query(
          `UPDATE contract_renewals
              SET employee_review_status = ?,
                  employee_review_note = ?,
                  draft_status = ?,
                  sign_status = ?,
                  current_stage = ?,
                  current_assignee_user_id = ?,
                  updated_by_user_id = ?
            WHERE id = ?`,
          [
            reviewStatus,
            decision.reason || null,
            draftStatus,
            agreed ? "SIGNED_EMPLOYEE" : null,
            agreed ? HR_REVIEW_SIGNED_STAGE : DRAFT_STAGE,
            recipient?.user_id ? Number(recipient.user_id) : null,
            actor.actorUserId,
            input.caseId,
          ],
        );

        await connection.query(
          `UPDATE notifications
              SET is_resolved = 1, is_read = 1,
                  read_at = COALESCE(read_at, NOW()),
                  resolved_at = COALESCE(resolved_at, NOW())
            WHERE recipient_user_id = ?
              AND type = 'CONTRACT_RENEWAL_STEP_10_EMPLOYEE_REVIEW'
              AND target_type = 'CONTRACT_RENEWAL'
              AND target_id = ?
              AND is_resolved = 0`,
          [actor.actorUserId, input.caseId],
        );

        const response = {
          case_id: input.caseId,
          action_code: DRAFT_ACTION.EMPLOYEE_REVIEWED,
          decision: decision.decision,
          employee_review_status: reviewStatus,
          draft_status: draftStatus,
          ...(savedEmployeeSignature
            ? { signature_file_path: savedEmployeeSignature.relativePath }
            : {}),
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
            : `Nhân viên đề nghị chỉnh sửa hợp đồng: ${decision.reason}`,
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

        let hrNotificationRow = null;
        if (recipient?.user_id) {
          hrNotificationRow = await createNotification(connection, {
            recipient_user_id: Number(recipient.user_id),
            recipient_employee_id: recipient.employee_id ? Number(recipient.employee_id) : null,
            audience_scope: "INDIVIDUAL",
            type: "CONTRACT_RENEWAL_STEP_10_EMPLOYEE_REVIEWED",
            title: agreed
              ? `Nhân viên đã đồng ý hợp đồng mới (${row.case_code})`
              : `Nhân viên đề nghị chỉnh sửa hợp đồng (${row.case_code})`,
            message: agreed
              ? `${row.employee_name || "Nhân viên"} đã xem và xác nhận đồng ý hợp đồng mới ${row.case_code}. HR có thể kiểm tra và trình Giám đốc ký chốt & lưu trữ.`
              : `${row.employee_name || "Nhân viên"} đề nghị chỉnh sửa hợp đồng ${row.case_code}: ${decision.reason}`,
            priority: "HIGH",
            display_mode: "MODAL",
            require_action: 1,
            action_label: agreed ? "Trình Giám đốc / Hoàn tất ký" : "Cập nhật hợp đồng",
            action_url: `#/tai-ky-hop-dong/chi-tiet/${row.old_contract_id}`,
            target_type: "CONTRACT_RENEWAL",
            target_id: input.caseId,
            dedupe_key: `STEP_10_EMPLOYEE_REVIEWED:${input.caseId}:${Date.now()}`,
            event_key: `STEP_10_EMPLOYEE_REVIEWED:${input.caseId}`,
            payload: {
              case_id: input.caseId,
              case_code: row.case_code,
              old_contract_id: Number(row.old_contract_id),
              new_contract_id: row.new_contract_id ? Number(row.new_contract_id) : null,
              decision: decision.decision,
              reason: decision.reason || null,
            },
          });
        }

        return { ...response, hrNotificationRow };
      }),
    "ghi nhận xem xét hợp đồng của nhân viên",
  );

  if (result?.hrNotificationRow) {
    publishNotificationRow(result.hrNotificationRow);
    delete result.hrNotificationRow;
  }
  return result;
};
