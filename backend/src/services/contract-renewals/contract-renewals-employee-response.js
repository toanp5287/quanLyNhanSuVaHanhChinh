import {
  ensureNotificationSchema,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import {
  EMPLOYEE_RESPONSE_ACTION_CODE,
  EMPLOYEE_RESPONSE_STAGE_CODE,
  EMPLOYEE_RESPONSES,
  INTENT_REQUEST_ACTION_CODE,
  MAX_RESPONSE_NOTE_LENGTH,
  READY_FOR_EVALUATION_STAGE_CODE,
  fail,
  isSchemaMissingError,
  normalizeText,
  parsePositiveInt,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  insertRenewalResponseNotification,
  resolveRenewalResponseHr,
} from "./contract-renewals-employee-notification.js";
import { discardRenewalDraftContract } from "./contract-renewals-new-contract.js";

export const submitEmployeeRenewalResponse = async (user, body = {}) => {
  const caseId = parsePositiveInt(body.case_id);
  if (!caseId) throw fail("Hồ sơ tái ký không hợp lệ");

  const employeeId = user?.employee_id ? Number(user.employee_id) : null;
  if (!employeeId) {
    throw fail("Tài khoản đang đăng nhập không gắn với nhân viên", 403);
  }

  const employeeIntent = normalizeText(body.employee_intent ?? body.intent);
  if (!EMPLOYEE_RESPONSES.includes(employeeIntent)) {
    throw fail("Phản hồi nguyện vọng không hợp lệ");
  }

  const note = normalizeText(body.note ?? body.employee_intent_note);
  if (employeeIntent === "Không đồng ý" && !note) {
    throw fail("Vui lòng nhập lý do khi không đồng ý tái ký");
  }
  if (note.length > MAX_RESPONSE_NOTE_LENGTH) {
    throw fail(
      `Ghi chú phản hồi không được vượt quá ${MAX_RESPONSE_NOTE_LENGTH} ký tự`,
    );
  }

  await ensureNotificationSchema();

  const result = await runInTransaction(async (connection) => {
    let rows;
    try {
      [rows] = await connection.query(
        `SELECT
           cr.id,
           cr.case_code,
           cr.status,
           cr.current_stage,
           cr.old_contract_id AS contract_id,
           c.contract_code,
           cr.employee_id,
           cr.employee_intent,
           cr.employee_responded_at,
           e.full_name AS employee_name,
           e.employee_code,
           EXISTS (
             SELECT 1
             FROM contract_renewal_logs sent
             WHERE sent.renewal_case_id = cr.id
               AND sent.action_code = ?
           ) AS request_sent,
           (
             SELECT sent.recipient_user_id
             FROM contract_renewal_logs sent
             WHERE sent.renewal_case_id = cr.id
               AND sent.action_code = ?
             ORDER BY sent.id DESC
             LIMIT 1
           ) AS request_recipient_user_id
          FROM contract_renewals cr
         INNER JOIN employees e ON e.id = cr.employee_id
         LEFT JOIN contracts c ON c.id = cr.old_contract_id
         WHERE cr.id = ? AND cr.employee_id = ? AND cr.is_open = 1
         FOR UPDATE`,
        [INTENT_REQUEST_ACTION_CODE, INTENT_REQUEST_ACTION_CODE, caseId, employeeId],
      );
    } catch (error) {
      if (isSchemaMissingError(error)) {
        throw fail(
          "Chưa có schema lưu yêu cầu/phản hồi tái ký. Cần triển khai migration đã review trước.",
          503,
        );
      }
      throw error;
    }

    const row = rows[0];
    const actorUserId = Number(user?.user_id ?? user?.id) || null;
    if (!row) {
      throw fail("Không tìm thấy yêu cầu tái ký của bạn", 404);
    }
    if (!Number(row.request_sent)) {
      throw fail("Yêu cầu xác nhận nguyện vọng chưa được gửi", 409);
    }
    if (
      row.request_recipient_user_id &&
      Number(row.request_recipient_user_id) !== actorUserId
    ) {
      throw fail("Yêu cầu tái ký này không được gửi cho tài khoản của bạn", 403);
    }
    if (row.employee_responded_at) {
      throw fail("Yêu cầu tái ký này đã được phản hồi", 409);
    }

    const hr = await resolveRenewalResponseHr(connection, caseId);
    const declined = employeeIntent === "Không đồng ý";
    const nextStage = declined
      ? EMPLOYEE_RESPONSE_STAGE_CODE
      : READY_FOR_EVALUATION_STAGE_CODE;

    if (declined) {
      await discardRenewalDraftContract(connection, caseId, actorUserId);
      await connection.query(
        `UPDATE contract_renewal_assignments
            SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
          WHERE renewal_case_id = ? AND is_current = 1`,
        [caseId],
      );
      await connection.query(
        `UPDATE contract_renewals
            SET employee_intent = ?,
                employee_intent_note = ?,
                employee_responded_at = NOW(),
                status = 'NOT_RENEWED',
                result_code = 'EMPLOYEE_DECLINED',
                completion_status = 'COMPLETED',
                is_open = 0,
                closed_reason = ?,
                current_stage = ?,
                current_assignee_user_id = COALESCE(?, current_assignee_user_id),
                assignment_status = 'COMPLETED',
                completed_at = NOW(),
                updated_by_user_id = ?
          WHERE id = ?`,
        [
          employeeIntent,
          note || null,
          note || "Nhân viên không đồng ý tái ký hợp đồng",
          nextStage,
          hr?.user_id ? Number(hr.user_id) : null,
          actorUserId,
          caseId,
        ],
      );
      if (row.contract_id) {
        await connection
          .query(
            `UPDATE contracts SET is_renewal_declined = 1 WHERE id = ?`,
            [Number(row.contract_id)],
          )
          .catch(() => {});
      }
    } else {
      await connection.query(
        `UPDATE contract_renewals
            SET employee_intent = ?,
                employee_intent_note = ?,
                employee_responded_at = NOW(),
                current_stage = ?,
                current_assignee_user_id = COALESCE(?, current_assignee_user_id),
                updated_by_user_id = ?
          WHERE id = ?`,
        [
          employeeIntent,
          note || null,
          nextStage,
          hr?.user_id ? Number(hr.user_id) : null,
          actorUserId,
          caseId,
        ],
      );
    }

    const [updatedRows] = await connection.query(
      `SELECT
         case_code,
         status,
         current_stage,
         employee_intent,
         employee_intent_note,
         DATE_FORMAT(employee_responded_at, '%Y-%m-%d %H:%i:%s') AS employee_responded_at
       FROM contract_renewals
       WHERE id = ?`,
      [caseId],
    );
    const updated = updatedRows[0] || {};
    const comment = note ? `${employeeIntent}: ${note}` : employeeIntent;
    const payloadAfter = JSON.stringify({
      action_code: EMPLOYEE_RESPONSE_ACTION_CODE,
      employee_intent: employeeIntent,
      employee_intent_note: note || null,
      employee_responded_at: updated.employee_responded_at || null,
      responder_user_id: actorUserId,
      responder_employee_id: employeeId,
      recipient_user_id: hr?.user_id ? Number(hr.user_id) : null,
      recipient_employee_id: hr?.employee_id ? Number(hr.employee_id) : null,
      notification_event_key: `CONTRACT_RENEWAL_${EMPLOYEE_RESPONSE_ACTION_CODE}:${caseId}`,
    });

    let logResult;
    try {
      [logResult] = await connection.query(
        `INSERT INTO contract_renewal_logs
           (renewal_case_id, stage_code, action_code, from_status, to_status,
            actor_type, actor_user_id, actor_employee_id, actor_role_id,
            comment, payload_before, payload_after, related_contract_id,
            recipient_user_id, recipient_employee_id, request_content,
            reminder_sequence, created_at)
         VALUES (?, ?, ?, ?, ?, 'USER', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NOW())`,
        [
          caseId,
          EMPLOYEE_RESPONSE_STAGE_CODE,
          EMPLOYEE_RESPONSE_ACTION_CODE,
          row.status || null,
          updated.status || row.status || null,
          actorUserId,
          employeeId,
          normalizeText(user?.role_id).slice(0, 30) || null,
          comment,
          JSON.stringify({
            case_id: caseId,
            case_code: row.case_code,
            status: row.status,
            current_stage: row.current_stage,
            employee_intent: row.employee_intent || null,
            employee_responded_at: row.employee_responded_at || null,
          }),
          payloadAfter,
          row.contract_id || null,
          hr?.user_id ? Number(hr.user_id) : null,
          hr?.employee_id ? Number(hr.employee_id) : null,
        ],
      );
    } catch (error) {
      if (isSchemaMissingError(error)) {
        throw fail(
          "Chưa có schema lưu lịch sử phản hồi tái ký. Cần triển khai migration đã review trước.",
          503,
        );
      }
      throw error;
    }

    const logId = Number(logResult.insertId);
    await connection.query(
      `UPDATE notifications
          SET is_resolved = 1, is_read = 1,
              read_at = COALESCE(read_at, NOW()),
              resolved_at = COALESCE(resolved_at, NOW())
        WHERE recipient_user_id = ?
          AND type = 'CONTRACT_RENEWAL_STEP_3_INTENT_REQUEST'
          AND target_id = ?
          AND is_resolved = 0`,
      [actorUserId, caseId],
    );
    const notification = await insertRenewalResponseNotification(connection, hr, {
      caseId,
      caseCode: updated.case_code || row.case_code,
      contractId: row.contract_id,
      contractCode: row.contract_code || null,
      actionCode: EMPLOYEE_RESPONSE_ACTION_CODE,
      employeeId,
      employeeCode: row.employee_code,
      employeeName: row.employee_name,
      employeeIntent,
      note,
      respondedAt: updated.employee_responded_at || null,
      logId,
    });

    return {
      case_id: caseId,
      case_code: updated.case_code || row.case_code,
      case_status: updated.status || row.status,
      current_stage: updated.current_stage || row.current_stage,
      employee_intent: updated.employee_intent || employeeIntent,
      employee_intent_note: updated.employee_intent_note || null,
      employee_responded_at: updated.employee_responded_at || null,
      history_logged: true,
      history_log_id: logId,
      action_code: EMPLOYEE_RESPONSE_ACTION_CODE,
      notification,
    };
  });

  if (result.notification?.row) {
    const notificationRow = result.notification.row;
    setImmediate(() => publishNotificationRow(notificationRow));
    delete result.notification.row;
  }

  return result;
};
