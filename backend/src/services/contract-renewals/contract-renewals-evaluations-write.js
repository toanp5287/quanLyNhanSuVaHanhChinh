import {
  CONDITION_CONFIRM_STAGE_CODE,
  CONDITION_DISPUTED_STAGE_CODE,
  DRAFTING_STAGE_CODE,
  EVALUATION_REQUEST_NOTIFICATION_TYPE,
  EVALUATION_STAGE_CODE,
  HR_EVALUATION_ACTION_CODE,
  MANAGER_EVALUATION_ACTION_CODE,
  NO_RENEWAL_ACTION_CODE,
  fail,
  isContinueEvaluationResult,
  isHrRenewalRole,
  isSchemaMissingError,
  isStopEvaluationResult,
  normalizeText,
  parsePositiveInt,
  runInTransaction,
} from "./contract-renewals-common.js";
import {
  buildEvaluationPayload,
  buildEvaluationScope,
  canUseEvaluationRole,
  formatManagerReason,
  normalizeEvaluationInput,
  normalizeManagerTransparentEvaluationInput,
  parseEvaluationJson,
} from "./contract-renewals-evaluations-common.js";
import { buildEvaluationEvidenceBundle } from "./contract-renewals-evidence.service.js";
import {
  insertManagerEvaluationResultNotification,
  resolveEvaluationHr,
} from "./contract-renewals-evaluation-notification.js";
import {
  createNotification,
  notify,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import { db } from "../../config/database.js";
import { discardRenewalDraftContract } from "./contract-renewals-new-contract.js";

const CASE_FIELDS = `
  cr.id AS case_id,
  cr.case_code,
  cr.status AS case_status,
  cr.current_stage,
  cr.old_contract_id,
  cr.new_contract_id,
  cr.employee_intent,
  cr.manager_recommendation,
  cr.manager_evaluated_at,
  e.id AS employee_id,
  e.employee_code,
  e.full_name AS employee_name,
  COALESCE(cr.manager_employee_id_snapshot, e.manager_id) AS manager_employee_id,
  c.contract_code,
  c.contract_type,
  DATE_FORMAT(c.start_date, '%Y-%m-%d') AS contract_start_date,
  DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date
`;

const loadCaseForUpdate = async (connection, caseId, role, user) => {
  const scope = buildEvaluationScope(user, role);
  const [rows] = await connection.query(
    `SELECT ${CASE_FIELDS}
     FROM contract_renewals cr
     INNER JOIN employees e ON e.id = cr.employee_id
     INNER JOIN contracts c ON c.id = cr.old_contract_id
     WHERE cr.id = ?
        AND cr.is_open = 1
        AND COALESCE(cr.completion_status, '') <> 'COMPLETED'
        AND cr.employee_responded_at IS NOT NULL
        AND cr.current_stage = ?
        AND ${scope.clause}
      FOR UPDATE`,
    [caseId, EVALUATION_STAGE_CODE, ...scope.params],
  );
  if (!rows.length) {
    throw fail("Không tìm thấy hồ sơ đánh giá trong phạm vi của bạn.", 404);
  }
  return rows[0];
};

const assertNoCompletedEvaluation = async (connection, caseId, role, row) => {
  const actionCode =
    role === "HR" ? HR_EVALUATION_ACTION_CODE : MANAGER_EVALUATION_ACTION_CODE;
  const [logs] = await connection.query(
    `SELECT action_code, payload_after
     FROM contract_renewal_logs
     WHERE renewal_case_id = ? AND action_code = ?`,
    [caseId, actionCode],
  );
  const hasCompleted = logs.some(
    (log) =>
      parseEvaluationJson(log.payload_after).result !== "Yêu cầu bổ sung",
  );
  if (hasCompleted) {
    throw fail("Hồ sơ này đã có đánh giá hoàn tất của vai trò tương ứng.", 409);
  }
  if (
    role === "MANAGER" &&
    row.manager_evaluated_at &&
    normalizeText(row.manager_recommendation) !== "Yêu cầu bổ sung"
  ) {
    throw fail("Quản lý trực tiếp đã ghi nhận đánh giá cho hồ sơ này.", 409);
  }
};

const insertEvaluationLog = async (connection, context) => {
  const payloadBefore = JSON.stringify({
    case_id: context.caseId,
    case_code: context.row.case_code,
    status: context.row.case_status,
    current_stage: context.row.current_stage,
    manager_recommendation: context.row.manager_recommendation || null,
  });
  const [result] = await connection.query(
    `INSERT INTO contract_renewal_logs
       (renewal_case_id, stage_code, action_code, from_status, to_status,
        actor_type, actor_user_id, actor_employee_id, actor_role_id,
        comment, payload_before, payload_after, related_contract_id,
        recipient_user_id, recipient_employee_id, created_at)
     VALUES (?, ?, ?, ?, ?, 'USER', ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [
      context.caseId,
      context.stageCode,
      context.actionCode,
      context.row.case_status,
      context.toStatus || context.row.case_status,
      context.actorUserId,
      context.actorEmployeeId,
      context.actorRoleId,
      context.comment,
      payloadBefore,
      JSON.stringify(context.payloadAfter),
      context.row.old_contract_id || null,
      context.recipientUserId || null,
      context.recipientEmployeeId || null,
    ],
  );
  return result.insertId;
};

const handbackAssignmentToHr = async (connection, context) => {
  await connection.query(
    `UPDATE contract_renewal_assignments
        SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
      WHERE renewal_case_id = ? AND is_current = 1`,
    [context.caseId],
  );
  const normalizedResult = normalizeText(context.result);
  const isConditional = normalizedResult === "Tái ký có điều kiện";
  const isStopped = isStopEvaluationResult(normalizedResult);
  const nextStage = isConditional
    ? CONDITION_CONFIRM_STAGE_CODE
    : isContinueEvaluationResult(normalizedResult)
      ? DRAFTING_STAGE_CODE
      : EVALUATION_STAGE_CODE;
  const [assignment] = await connection.query(
    `INSERT INTO contract_renewal_assignments
       (renewal_case_id, stage_code, assignee_user_id, assignee_employee_id,
        assigned_by_user_id, assignment_status, is_current, assigned_at, note)
     VALUES (?, ?, ?, ?, ?, 'ASSIGNED', 1, NOW(), ?)`,
    [
      context.caseId,
      nextStage,
      context.hr.user_id,
      context.hr.employee_id || null,
      context.actorUserId,
      `Quản lý gửi kết quả đánh giá (${context.result}) về HR phụ trách.`,
    ],
  );
  await connection.query(
    `INSERT INTO contract_renewal_assignment_histories
       (renewal_case_id, assignment_id, stage_code, from_assignee_user_id,
        to_assignee_user_id, changed_by_user_id, change_type, reason)
     VALUES (?, ?, ?, ?, ?, ?, 'RETURNED', ?)`,
    [
      context.caseId,
      assignment.insertId,
      nextStage,
      context.actorUserId,
      context.hr.user_id,
      context.actorUserId,
      `Quản lý hoàn tất đánh giá: ${context.result}.`,
    ],
  );
  if (isStopped) {
    await connection.query(
      `UPDATE contract_renewals
          SET status = 'NOT_RENEWED',
              result_code = 'COMPANY_NOT_RENEWED',
              current_stage = ?,
              current_assignee_user_id = ?,
              assignment_status = 'ASSIGNED',
              updated_by_user_id = ?
        WHERE id = ?`,
      [nextStage, context.hr.user_id, context.actorUserId, context.caseId],
    );
  } else {
    await connection.query(
      `UPDATE contract_renewals
          SET current_stage = ?, current_assignee_user_id = ?,
              assignment_status = 'ASSIGNED', updated_by_user_id = ?
        WHERE id = ?`,
      [nextStage, context.hr.user_id, context.actorUserId, context.caseId],
    );
  }
  await connection
    .query(
      `UPDATE notifications
          SET is_read = 1, read_at = COALESCE(read_at, NOW()),
              is_resolved = 1, resolved_at = COALESCE(resolved_at, NOW())
        WHERE target_type = 'CONTRACT_RENEWAL'
          AND target_id = ?
          AND type = ?
          AND recipient_user_id = ?`,
      [context.caseId, EVALUATION_REQUEST_NOTIFICATION_TYPE, context.actorUserId],
    )
    .catch(() => {});
  return nextStage;
};

const submitEvaluation = async (user, payload, role) => {
  if (!canUseEvaluationRole(user, role)) {
    throw fail("Bạn không có quyền thực hiện đánh giá tái ký.", 403);
  }
  const hrInput = role === "HR" ? normalizeEvaluationInput(payload, role) : null;
  const caseId =
    role === "HR" ? hrInput.caseId : parsePositiveInt(payload?.case_id, null);
  if (!caseId) throw fail("Mã hồ sơ đánh giá không hợp lệ.");

  const actorUserId = Number(user?.user_id ?? user?.employee_id);
  const actorEmployeeId = Number(user?.employee_id) || null;
  if (!actorUserId) throw fail("Không xác định được tài khoản người đánh giá.", 403);

  const completed = await runInTransaction(async (connection) => {
    const row = await loadCaseForUpdate(connection, caseId, role, user);
    await assertNoCompletedEvaluation(connection, caseId, role, row);

    let input = hrInput;
    let hr = null;
    let nextStage = row.current_stage;

    if (role === "MANAGER") {
      const evidence = await buildEvaluationEvidenceBundle(connection, {
        employeeId: Number(row.employee_id),
        contractStartDate: row.contract_start_date,
        contractEndDate: row.contract_end_date,
      });

      input = normalizeManagerTransparentEvaluationInput(
        { ...payload, case_id: caseId },
        {
          projects: evidence.projects,
          systemSuggestedScore: evidence.system_suggested_score,
        },
      );

      hr = await resolveEvaluationHr(connection, input.caseId);
      if (!hr?.user_id) {
        throw fail("Không tìm thấy HR phụ trách để nhận kết quả đánh giá.", 409);
      }

      // Lưu đánh giá từng dự án vào project_members
      const ratingMap = new Map();
      for (const pr of input.project_ratings) {
        ratingMap.set(Number(pr.project_member_id), pr);
        await connection.query(
          `UPDATE project_members
              SET manager_rating = ?, manager_note = ?
            WHERE id = ? AND employee_id = ?`,
          [
            pr.manager_rating,
            pr.manager_note || null,
            pr.project_member_id,
            Number(row.employee_id),
          ],
        );
      }

      // Đóng băng toàn bộ dữ liệu thực tế + đánh giá tại thời điểm gửi (Luật 4)
      const frozenProjects = evidence.projects.map((p) => {
        const rated = ratingMap.get(Number(p.id));
        return {
          ...p,
          manager_rating: rated?.manager_rating || p.manager_rating || null,
          manager_note: rated?.manager_note ?? p.manager_note ?? null,
        };
      });

      const evaluationSnapshot = {
        captured_at: new Date().toISOString(),
        case_id: input.caseId,
        case_code: row.case_code,
        employee: {
          employee_id: Number(row.employee_id),
          employee_code: row.employee_code,
          employee_name: row.employee_name,
        },
        contract: {
          contract_id: Number(row.old_contract_id),
          contract_code: row.contract_code,
          contract_type: row.contract_type || null,
          start_date: row.contract_start_date || null,
          end_date: row.contract_end_date || null,
        },
        work_histories: evidence.work_histories,
        contracts_history: evidence.contracts_history,
        attendance_summary: evidence.attendance_summary,
        project_summary: evidence.project_summary,
        projects: frozenProjects,
        scores: input.scores,
        system_suggested_score: evidence.system_suggested_score,
        attendance_only_score: evidence.attendance_only_score,
        has_project_data: Boolean(evidence.has_project_data),
        has_sufficient_data: Boolean(evidence.has_sufficient_data),
        system_score_label: evidence.system_score_label || null,
        system_suggested_grade: evidence.system_suggested_grade,
        rating_grade: input.rating_grade,
        criterion_evidences: input.criterion_evidences,
        is_special_circumstance: Boolean(input.is_special_circumstance),
        special_circumstance_reason: input.special_circumstance_reason || null,
        conditional_goals: input.conditional_goals || null,
        high_score_reject_reason: input.high_score_reject_reason || null,
        is_discrepancy_flagged: Boolean(input.is_discrepancy_flagged),
        discrepancy_explanation: input.discrepancy_explanation,
        recommendation: input.result,
        proposed_contract_type: input.proposed_contract_type,
        proposed_salary_note: input.proposed_salary_note,
        reject_reason_group: input.reject_reason_group,
        general_comment: input.general_comment,
        note: input.note,
        employee_feedback: null,
      };

      await connection.query(
        `UPDATE contract_renewals
         SET manager_recommendation = ?,
             manager_reason = ?,
             manager_evaluated_at = NOW(),
             score_project_deadline = ?,
             score_expertise = ?,
             score_attendance_discipline = ?,
             score_teamwork = ?,
             total_score = ?,
             system_suggested_score = ?,
             rating_grade = ?,
             is_discrepancy_flagged = ?,
             discrepancy_explanation = ?,
             proposed_contract_type = COALESCE(?, proposed_contract_type),
             proposed_salary_note = ?,
             reject_reason_group = ?,
             evaluation_snapshot = ?,
             updated_by_user_id = ?
         WHERE id = ?`,
        [
          input.result,
          formatManagerReason(input),
          input.scores.score_project_deadline,
          input.scores.score_expertise,
          input.scores.score_attendance_discipline,
          input.scores.score_teamwork,
          input.scores.total_score,
          input.scores.system_suggested_score,
          input.rating_grade,
          input.is_discrepancy_flagged,
          input.discrepancy_explanation,
          input.proposed_contract_type,
          input.proposed_salary_note,
          input.reject_reason_group,
          JSON.stringify(evaluationSnapshot),
          actorUserId,
          input.caseId,
        ],
      );

      nextStage = await handbackAssignmentToHr(connection, {
        caseId: input.caseId,
        result: input.result,
        actorUserId,
        hr,
      });
      if (isStopEvaluationResult(input.result)) {
        await discardRenewalDraftContract(connection, input.caseId, actorUserId);
      }
    }

    let logId;
    try {
      logId = await insertEvaluationLog(connection, {
        caseId: input.caseId,
        row,
        stageCode: EVALUATION_STAGE_CODE,
        actionCode:
          role === "HR"
            ? HR_EVALUATION_ACTION_CODE
            : MANAGER_EVALUATION_ACTION_CODE,
        toStatus: row.case_status,
        actorUserId,
        actorEmployeeId,
        actorRoleId: normalizeText(user?.role_id).slice(0, 30) || null,
        recipientUserId: hr?.user_id ? Number(hr.user_id) : null,
        recipientEmployeeId: hr?.employee_id ? Number(hr.employee_id) : null,
        comment:
          role === "MANAGER" && input.scores
            ? `Đánh giá quản lý: ${input.result} · Điểm: ${input.scores.total_score}/5.0 (${input.rating_grade})${input.is_discrepancy_flagged ? " [Cảnh báo lệch số liệu]" : ""}. Nhận xét: ${input.general_comment || input.note}`.slice(0, 20000)
            : `Đánh giá ${role === "HR" ? "HR" : "quản lý"}: ${input.result}. Lý do: ${input.note}`.slice(0, 20000),
        payloadAfter: buildEvaluationPayload(role, input),
      });
    } catch (error) {
      if (isSchemaMissingError(error)) {
        throw fail(
          "Chưa có schema lưu lịch sử đánh giá tái ký. Cần triển khai migration đã review trước.",
          503,
        );
      }
      throw error;
    }

    const evaluatorName = normalizeText(user?.full_name || user?.username) || null;
    const notificationRow =
      role === "MANAGER"
        ? await insertManagerEvaluationResultNotification(connection, {
            caseId: input.caseId,
            caseCode: row.case_code,
            contractId: row.old_contract_id,
            contractCode: row.contract_code,
            employeeId: row.employee_id,
            employeeCode: row.employee_code,
            employeeName: row.employee_name,
            result: input.result,
            note: input.note,
            items: input.items,
            evaluatorName,
            actorUserId,
            hr,
            logId,
          })
        : null;

    return {
      case_id: input.caseId,
      case_code: row.case_code,
      employee_id: Number(row.employee_id),
      role,
      result: input.result,
      note: input.note,
      items: input.items,
      scores: input.scores || null,
      rating_grade: input.rating_grade || null,
      is_special_circumstance: Boolean(input.is_special_circumstance),
      special_circumstance_reason: input.special_circumstance_reason || null,
      conditional_goals: input.conditional_goals || null,
      is_discrepancy_flagged: Boolean(input.is_discrepancy_flagged),
      proposed_contract_type: input.proposed_contract_type || null,
      proposed_salary_note: input.proposed_salary_note || null,
      reject_reason_group: input.reject_reason_group || null,
      next_stage: nextStage,
      recipient_hr: hr
        ? {
            user_id: Number(hr.user_id),
            full_name: hr.full_name || hr.username || null,
          }
        : null,
      status_changed: nextStage !== row.current_stage,
      notificationRow,
    };
  });

  if (completed.notificationRow) {
    publishNotificationRow(completed.notificationRow);
  }
  const { notificationRow, ...result } = completed;
  return result;
};

export const submitHrRenewalEvaluation = (user, payload) =>
  submitEvaluation(user, payload, "HR");

export const submitManagerRenewalEvaluation = async (user, payload) => {
  const result = await submitEvaluation(user, payload, "MANAGER");
  if (result?.employee_id) {
    const isConditional = normalizeText(result.result) === "Tái ký có điều kiện";
    notify(db, {
      employeeIds: [Number(result.employee_id)],
      type: isConditional
        ? "CONTRACT_RENEWAL_CONDITION_CONFIRM"
        : "CONTRACT_RENEWAL_EVALUATION_READY",
      title: isConditional
        ? `Xác nhận điều kiện tái ký hợp đồng (${result.case_code || "Hồ sơ tái ký"})`
        : `Quản lý đã hoàn tất đánh giá tái ký (${result.case_code || "Hồ sơ tái ký"})`,
      message: isConditional
        ? `Quản lý đề xuất Tái ký có điều kiện với mục tiêu KPI: "${result.conditional_goals || ""}". Vui lòng vào Hồ sơ cá nhân để xác nhận Đồng ý điều kiện tái ký hoặc Đề nghị trao đổi thêm.`
        : `Kết quả đánh giá tái ký hợp đồng của bạn đã sẵn sàng (${result.result || ""}). Vui lòng xem tóm tắt đánh giá tại Hồ sơ cá nhân.`,
      priority: "HIGH",
      action_label: isConditional ? "Xác nhận điều kiện tái ký" : "Xem đánh giá & phản hồi",
      target_type: "CONTRACT_RENEWAL",
      target_id: Number(result.case_id),
      dedupe_key: `RENEWAL_EVAL_EMP:${result.case_id}:${isConditional ? "COND" : "STD"}`,
      urls: { employee: "#/ho-so-ca-nhan", hr: "#/hop-dong", approver: "#/hop-dong" },
      payload: {
        renewal_case_id: Number(result.case_id),
        case_code: result.case_code || null,
        recommendation: result.result || null,
        conditional_goals: result.conditional_goals || null,
        next_stage: result.next_stage || null,
      },
    }).catch((err) =>
      console.warn("Notify employee evaluation ready failed:", err?.message || err),
    );
  }
  return result;
};

export const submitEmployeeEvaluationFeedback = async (user, caseIdRaw, payload = {}) => {
  const caseId = parsePositiveInt(caseIdRaw, null);
  if (!caseId) throw fail("Mã hồ sơ tái ký không hợp lệ.");

  const employeeId = parsePositiveInt(user?.employee_id, null);
  const actorUserId = Number(user?.user_id ?? user?.id) || null;
  if (!employeeId) {
    throw fail("Tài khoản chưa liên kết hồ sơ nhân sự.", 403);
  }

  const rawStatus = String(payload?.feedback_status || payload?.status || "")
    .trim()
    .toUpperCase();
  if (!["AGREED", "HAS_COMMENT"].includes(rawStatus)) {
    throw fail("Vui lòng chọn Đồng thuận hoặc Có ý kiến bổ sung.");
  }

  const feedbackNote = normalizeText(
    payload?.feedback_note ?? payload?.note ?? payload?.comment,
  ).slice(0, 3000);
  if (rawStatus === "HAS_COMMENT" && feedbackNote.length < 5) {
    throw fail("Vui lòng nhập nội dung ý kiến bổ sung (tối thiểu 5 ký tự).");
  }

  const saved = await runInTransaction(async (connection) => {
    const [rows] = await connection.query(
      `SELECT cr.id, cr.case_code, cr.employee_id, cr.status, cr.current_stage,
              cr.old_contract_id, cr.manager_recommendation, cr.manager_evaluated_at,
              cr.evaluation_snapshot,
              e.full_name AS employee_name, c.contract_code
         FROM contract_renewals cr
         INNER JOIN employees e ON e.id = cr.employee_id
         INNER JOIN contracts c ON c.id = cr.old_contract_id
        WHERE cr.id = ?
        FOR UPDATE`,
      [caseId],
    );
    const row = rows[0];
    if (!row) throw fail("Không tìm thấy hồ sơ tái ký.", 404);
    if (Number(row.employee_id) !== employeeId) {
      throw fail("Bạn chỉ có quyền gửi phản hồi cho hồ sơ tái ký của chính mình.", 403);
    }
    if (!row.manager_evaluated_at) {
      throw fail("Quản lý chưa hoàn tất đánh giá cho hồ sơ này.", 409);
    }

    const snapshot = parseEvaluationJson(row.evaluation_snapshot);
    const isConditionalCase =
      normalizeText(row.manager_recommendation) === "Tái ký có điều kiện" ||
      normalizeText(row.current_stage) === CONDITION_CONFIRM_STAGE_CODE ||
      normalizeText(row.current_stage) === CONDITION_DISPUTED_STAGE_CODE;

    const feedback = {
      status: rawStatus,
      label:
        rawStatus === "AGREED"
          ? isConditionalCase
            ? "Đã đồng ý điều kiện tái ký"
            : "Đã xem và đồng thuận với đánh giá"
          : isConditionalCase
            ? "Không đồng ý / Đề nghị trao đổi thêm về điều kiện tái ký"
            : "Có ý kiến bổ sung / Đề nghị trao đổi thêm",
      note: feedbackNote || null,
      submitted_at: new Date().toISOString(),
      employee_id: employeeId,
    };
    const nextSnapshot = {
      ...snapshot,
      employee_feedback: feedback,
    };

    const currentStage = normalizeText(row.current_stage);
    const canTransitionConditionStage =
      isConditionalCase &&
      [
        CONDITION_CONFIRM_STAGE_CODE,
        CONDITION_DISPUTED_STAGE_CODE,
        EVALUATION_STAGE_CODE,
        "STEP_6_PROPOSAL",
        "STEP_7_CB_REVIEW",
        "STEP_8_APPROVAL",
      ].includes(currentStage);

    const nextStage = canTransitionConditionStage
      ? rawStatus === "AGREED"
        ? DRAFTING_STAGE_CODE
        : CONDITION_DISPUTED_STAGE_CODE
      : currentStage || EVALUATION_STAGE_CODE;

    const hr = canTransitionConditionStage
      ? await resolveEvaluationHr(connection, caseId).catch(() => null)
      : null;

    await connection.query(
      `UPDATE contract_renewals
          SET evaluation_snapshot = ?,
              current_stage = ?,
              current_assignee_user_id = COALESCE(?, current_assignee_user_id),
              updated_by_user_id = ?
        WHERE id = ?`,
      [
        JSON.stringify(nextSnapshot),
        nextStage,
        hr?.user_id ? Number(hr.user_id) : null,
        actorUserId,
        caseId,
      ],
    );

    if (canTransitionConditionStage && hr?.user_id) {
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
          nextStage,
          Number(hr.user_id),
          hr.employee_id ? Number(hr.employee_id) : null,
          actorUserId,
          rawStatus === "AGREED"
            ? "Nhân viên đồng ý điều kiện tái ký — mở bước HR tạo hợp đồng mới."
            : "Nhân viên đề nghị trao đổi thêm về điều kiện tái ký — chuyển về HR xử lý.",
        ],
      );
    }

    await connection
      .query(
        `UPDATE notifications
            SET is_resolved = 1, is_read = 1,
                read_at = COALESCE(read_at, NOW()),
                resolved_at = COALESCE(resolved_at, NOW())
          WHERE target_type = 'CONTRACT_RENEWAL'
            AND target_id = ?
            AND type IN ('CONTRACT_RENEWAL_CONDITION_CONFIRM', 'CONTRACT_RENEWAL_EVALUATION_READY')
            AND recipient_employee_id = ?
            AND is_resolved = 0`,
        [caseId, employeeId],
      )
      .catch(() => {});

    await connection.query(
      `INSERT INTO contract_renewal_logs
         (renewal_case_id, stage_code, action_code, from_status, to_status,
          actor_type, actor_user_id, actor_employee_id, actor_role_id,
          comment, payload_after, related_contract_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'USER', ?, ?, ?, ?, ?, ?, NOW())`,
      [
        caseId,
        nextStage,
        canTransitionConditionStage
          ? rawStatus === "AGREED"
            ? "STEP_5B_CONDITION_AGREED"
            : "STEP_5B_CONDITION_DISPUTED"
          : "STEP_5_EMPLOYEE_EVALUATION_FEEDBACK",
        row.status,
        row.status,
        actorUserId,
        employeeId,
        normalizeText(user?.role_id).slice(0, 30) || "EMPLOYEE",
        feedbackNote
          ? `${feedback.label}: ${feedbackNote}`
          : feedback.label,
        JSON.stringify({
          employee_feedback: feedback,
          next_stage: nextStage,
        }),
        row.old_contract_id || null,
      ],
    );

    return {
      case_id: caseId,
      case_code: row.case_code,
      employee_name: row.employee_name,
      contract_code: row.contract_code,
      current_stage: nextStage,
      is_conditional_case: isConditionalCase,
      employee_feedback: feedback,
    };
  });

  notify(db, {
    hrContractManagers: true,
    type: "CONTRACT_RENEWAL_EMPLOYEE_FEEDBACK",
    title:
      rawStatus === "HAS_COMMENT"
        ? saved.is_conditional_case
          ? `Nhân viên không đồng ý / đề nghị trao đổi điều kiện tái ký (${saved.case_code})`
          : `Nhân viên có ý kiến bổ sung về đánh giá tái ký (${saved.case_code})`
        : saved.is_conditional_case
          ? `Nhân viên đã đồng ý điều kiện tái ký — Sẵn sàng tạo HĐ mới (${saved.case_code})`
          : `Nhân viên đã đồng thuận đánh giá tái ký (${saved.case_code})`,
    message:
      rawStatus === "HAS_COMMENT"
        ? `${saved.employee_name} đã gửi ý kiến đề nghị trao đổi thêm cho hồ sơ ${saved.case_code}: ${feedbackNote}`
        : saved.is_conditional_case
          ? `${saved.employee_name} đã xác nhận đồng ý điều kiện / mục tiêu KPI tái ký cho hồ sơ ${saved.case_code}. HR có thể tiến hành tạo hợp đồng mới và gửi nhân viên ký.`
          : `${saved.employee_name} đã xác nhận đồng thuận với đánh giá tái ký của hồ sơ ${saved.case_code}.`,
    priority: "HIGH",
    action_label: saved.is_conditional_case && rawStatus === "AGREED" ? "Tạo hợp đồng mới" : "Xem hồ sơ tái ký",
    target_type: "CONTRACT_RENEWAL",
    target_id: caseId,
    dedupe_key: `RENEWAL_EMP_FEEDBACK:${caseId}:${Date.now()}`,
    urls: { hr: "#/hop-dong", approver: "#/hop-dong", employee: "#/ho-so-ca-nhan" },
    payload: {
      renewal_case_id: caseId,
      case_code: saved.case_code,
      feedback_status: rawStatus,
      current_stage: saved.current_stage,
    },
  }).catch((err) =>
    console.warn("Notify HR employee feedback failed:", err?.message || err),
  );

  return saved;
};

const formatDateVn = (isoDate) => {
  const raw = normalizeText(isoDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw || "hết hạn hợp đồng";
  const [y, m, d] = raw.split("-");
  return `${d}/${m}/${y}`;
};

export const closeCaseWithoutRenewal = async (user, payload = {}) => {
  if (!canUseEvaluationRole(user, "HR") || !isHrRenewalRole(user)) {
    throw fail("Chỉ HR được xử lý đóng hồ sơ không tiếp tục tái ký.", 403);
  }
  const caseId = parsePositiveInt(payload?.case_id, null);
  if (!caseId) throw fail("Mã hồ sơ không hợp lệ.", 400);
  const reason = normalizeText(payload?.reason || payload?.note).slice(0, 5000);
  if (!reason) throw fail("Vui lòng nhập lý do xác nhận không tiếp tục tái ký.", 400);
  const customNotice = normalizeText(payload?.notice_message).slice(0, 2000);
  const actorUserId = Number(user?.user_id ?? user?.employee_id);
  const actorEmployeeId = Number(user?.employee_id) || null;
  if (!actorUserId) throw fail("Không xác định được tài khoản HR.", 403);

  const scope = buildEvaluationScope(user, "HR");
  const result = await runInTransaction(async (connection) => {
    const [rows] = await connection.query(
      `SELECT ${CASE_FIELDS},
              (SELECT u.id FROM users u WHERE u.employee_id = cr.employee_id AND u.is_active = 1 ORDER BY u.id LIMIT 1) AS employee_user_id
         FROM contract_renewals cr
         INNER JOIN employees e ON e.id = cr.employee_id
         INNER JOIN contracts c ON c.id = cr.old_contract_id
        WHERE cr.id = ? AND cr.is_open = 1 AND ${scope.clause}
        FOR UPDATE`,
      [caseId, ...scope.params],
    );
    const row = rows[0];
    if (!row) throw fail("Không tìm thấy hồ sơ tái ký đang mở trong phạm vi của bạn.", 404);
    const employeeDeclined = normalizeText(row.employee_intent) === "Không đồng ý";
    const managerStopped = isStopEvaluationResult(row.manager_recommendation);
    if (!employeeDeclined && !managerStopped) {
      throw fail(
        "Chỉ đóng hồ sơ không tái ký khi nhân viên không đồng ý hoặc quản lý đề xuất không tiếp tục tái ký.",
        409,
      );
    }

    await discardRenewalDraftContract(connection, caseId, actorUserId);

    await connection.query(
      `UPDATE contract_renewal_assignments
          SET is_current = 0, assignment_status = 'COMPLETED', completed_at = NOW()
        WHERE renewal_case_id = ? AND is_current = 1`,
      [caseId],
    );

    const resultCode = employeeDeclined ? "EMPLOYEE_DECLINED" : "COMPANY_NOT_RENEWED";
    const endDateText = formatDateVn(row.contract_end_date);
    const contractLabel = row.contract_code ? ` ${row.contract_code}` : "";
    const defaultNotice = employeeDeclined
      ? `Phòng Nhân sự đã tiếp nhận phản hồi không tái ký hợp đồng${contractLabel} của bạn. Hợp đồng sẽ kết thúc theo đúng thời hạn (${endDateText}). Vui lòng chủ động sắp xếp và bàn giao công việc, tài sản theo quy định trước ngày hết hạn hợp đồng.`
      : `Phòng Nhân sự thông báo hợp đồng${contractLabel} sẽ không tiếp tục tái ký và kết thúc theo đúng thời hạn (${endDateText}). Vui lòng chủ động sắp xếp và bàn giao công việc, tài sản theo quy định trước ngày hết hạn hợp đồng.`;
    const noticeMessage = customNotice || defaultNotice;

    await connection.query(
      `UPDATE contract_renewals
          SET status = 'NOT_RENEWED',
              result_code = ?,
              completion_status = 'COMPLETED',
              is_open = 0,
              closed_reason = ?,
              current_assignee_user_id = NULL,
              assignment_status = 'COMPLETED',
              completed_at = NOW(),
              updated_by_user_id = ?
        WHERE id = ?`,
      [resultCode, reason, actorUserId, caseId],
    );

    await connection
      .query(
        `UPDATE notifications
            SET is_resolved = 1,
                is_read = 1,
                read_at = COALESCE(read_at, NOW()),
                resolved_at = COALESCE(resolved_at, NOW())
          WHERE target_type = 'CONTRACT_RENEWAL'
            AND target_id = ?
            AND type IN ('CONTRACT_RENEWAL_STEP_4_INTENT_RESPONSE_RECEIVED', 'CONTRACT_RENEWAL_STEP_5_EVALUATION_RESULT')
            AND is_resolved = 0`,
        [caseId],
      )
      .catch(() => {});

    const logId = await insertEvaluationLog(connection, {
      caseId,
      row,
      stageCode: row.current_stage || EVALUATION_STAGE_CODE,
      actionCode: NO_RENEWAL_ACTION_CODE,
      toStatus: "NOT_RENEWED",
      actorUserId,
      actorEmployeeId,
      actorRoleId: normalizeText(user?.role_id).slice(0, 30) || null,
      recipientUserId: row.employee_user_id ? Number(row.employee_user_id) : null,
      recipientEmployeeId: Number(row.employee_id),
      comment: `HR tiếp nhận không tiếp tục tái ký và gửi thông báo kết thúc hợp đồng theo thời hạn cho nhân viên (giữ nguyên hợp đồng cũ ${row.contract_code || ""}). Lý do: ${reason}. Thông báo: ${noticeMessage}`.slice(0, 20000),
      payloadAfter: {
        case_id: caseId,
        result_code: resultCode,
        closed_reason: reason,
        notice_message: noticeMessage,
        contract_end_date: row.contract_end_date || null,
        old_contract_preserved: true,
      },
    });

    let notificationRow = null;
    if (row.employee_user_id) {
      notificationRow = await createNotification(connection, {
        recipient_user_id: Number(row.employee_user_id),
        recipient_employee_id: Number(row.employee_id),
        audience_scope: "INDIVIDUAL",
        type: "CONTRACT_RENEWAL_NOT_RENEWED",
        title: `Thông báo kết thúc hợp đồng theo thời hạn (${row.contract_code || row.case_code})`,
        message: noticeMessage,
        priority: "HIGH",
        display_mode: "MODAL",
        require_action: 1,
        action_label: "Xem chi tiết & xác nhận",
        action_url: "#/ho-so-ca-nhan",
        target_type: "CONTRACT_RENEWAL",
        target_id: caseId,
        dedupe_key: `${NO_RENEWAL_ACTION_CODE}:${logId}`,
        event_key: `${NO_RENEWAL_ACTION_CODE}:${logId}`,
        payload: {
          renewal_case_id: caseId,
          case_code: row.case_code,
          contract_id: Number(row.old_contract_id),
          contract_code: row.contract_code,
          contract_end_date: row.contract_end_date || null,
          result_code: resultCode,
          result: "Kết thúc hợp đồng theo thời hạn — chủ động bàn giao công việc",
          closed_reason: reason,
          reason: noticeMessage,
          notice_message: noticeMessage,
        },
      });
    }

    return {
      case_id: caseId,
      case_code: row.case_code,
      status: "NOT_RENEWED",
      result_code: resultCode,
      closed_reason: reason,
      notice_message: noticeMessage,
      employee_notified: Boolean(notificationRow),
      old_contract_preserved: true,
      notificationRow,
    };
  });

  if (result.notificationRow) {
    publishNotificationRow(result.notificationRow);
  }
  const { notificationRow, ...response } = result;
  return response;
};
