import {
  APPROVAL_STAGE_CODE,
  HR_EVALUATION_ACTION,
  MANAGER_EVALUATION_ACTION,
  PROPOSAL_STAGE_CODE,
  schemaFailure,
} from "./contract-renewals-proposals-common.js";
import {
  EVALUATION_RESULTS,
  fail,
  isContinueEvaluationResult,
  isSchemaMissingError as isBaseSchemaError,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";
import { createNotification } from "../notifications/notification.service.js";

const parsePayload = (value) => {
  if (!value) return {};
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
};

const latestResult = (logs, actionCode) => {
  const log = logs.find((item) => item.action_code === actionCode);
  if (!log) return null;
  const payload = parsePayload(log.payload_after);
  return {
    result: payload.result || null,
    note: payload.note || log.comment || null,
    evaluated_at: log.created_at || null,
  };
};

export const readProposalEligibility = async (connection, caseIds) => {
  const ids = [...new Set(caseIds.map(Number).filter(Boolean))];
  if (!ids.length) return new Map();
  const placeholders = ids.map(() => "?").join(", ");
  const [rows] = await connection.query(
    `SELECT renewal_case_id AS case_id, action_code, comment, payload_after,
            DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS created_at
       FROM contract_renewal_logs
      WHERE renewal_case_id IN (${placeholders})
        AND action_code IN (?, ?)
      ORDER BY created_at DESC, id DESC`,
    [...ids, HR_EVALUATION_ACTION, MANAGER_EVALUATION_ACTION],
  );
  const logsByCase = new Map();
  rows.forEach((row) => {
    const key = Number(row.case_id);
    const list = logsByCase.get(key) || [];
    list.push(row);
    logsByCase.set(key, list);
  });
  const result = new Map();
  ids.forEach((caseId) => {
    const logs = logsByCase.get(caseId) || [];
    const hr = latestResult(logs, HR_EVALUATION_ACTION);
    const manager = latestResult(logs, MANAGER_EVALUATION_ACTION);
    const hrValid = Boolean(hr?.result) && EVALUATION_RESULTS.includes(hr.result);
    const managerValid =
      Boolean(manager?.result) && EVALUATION_RESULTS.includes(manager.result);
    const valid = managerValid && (!hr || hrValid);
    const supplementActive = [hr, manager].some(
      (item) => item?.result === "Yêu cầu bổ sung",
    );
    const managerContinue = managerValid && isContinueEvaluationResult(manager.result);
    const hrAllows = !hr || isContinueEvaluationResult(hr.result);
    const ready = managerContinue && hrAllows && !supplementActive;
    result.set(caseId, {
      hr,
      manager,
      evaluation_status: valid ? "EVALUATION_COMPLETED" : "EVALUATION_IN_PROGRESS",
      ready_for_proposal: ready,
      conflict:
        valid &&
        !supplementActive &&
        Boolean(hr) &&
        isContinueEvaluationResult(hr.result) !== isContinueEvaluationResult(manager.result),
      supplement_active: supplementActive,
      reason: supplementActive
        ? "Có yêu cầu bổ sung chưa được xử lý."
        : !managerValid
          ? "Quản lý trực tiếp chưa hoàn tất đánh giá."
          : ready
            ? null
            : !managerContinue
              ? "Quản lý trực tiếp đề xuất không tiếp tục tái ký."
              : "Kết quả đánh giá HR và quản lý chưa thống nhất.",
    });
  });
  return result;
};

export const resolveDirectManagerForCase = async (connection, caseId) => {
  const [rows] = await connection.query(
    `SELECT cr.employee_id,
            COALESCE(cr.manager_employee_id_snapshot, e.manager_id) AS manager_employee_id,
            m.employee_code,
            m.full_name,
            u.id AS user_id,
            u.username,
            u.role_id
       FROM contract_renewals cr
       INNER JOIN employees e ON e.id = cr.employee_id
       LEFT JOIN employees m ON m.id = COALESCE(cr.manager_employee_id_snapshot, e.manager_id)
       LEFT JOIN users u ON u.employee_id = m.id AND u.is_active = 1
      WHERE cr.id = ?
      ORDER BY u.id ASC
      LIMIT 1`,
    [caseId],
  );
  const row = rows[0];
  const managerEmployeeId = parsePositiveInt(row?.manager_employee_id, null);
  if (
    !row ||
    !managerEmployeeId ||
    managerEmployeeId === Number(row.employee_id) ||
    !row.user_id
  ) {
    return null;
  }
  return {
    user_id: Number(row.user_id),
    employee_id: managerEmployeeId,
    employee_code: row.employee_code || null,
    full_name: row.full_name || null,
    username: row.username || null,
    role_id: row.role_id || null,
  };
};

export const assignDirectManagerForApproval = async (
  connection,
  { caseId, actorUserId, reason },
) => {
  const manager = await resolveDirectManagerForCase(connection, caseId);
  if (!manager?.user_id) {
    throw fail(
      "Không xác định được quản lý trực tiếp có tài khoản hoạt động để phê duyệt đơn tái ký.",
      409,
    );
  }
  const [previous] = await connection.query(
    `SELECT assignee_user_id FROM contract_renewal_assignments
      WHERE renewal_case_id = ? AND is_current = 1 LIMIT 1`,
    [caseId],
  );
  await connection.query(
    `UPDATE contract_renewal_assignments
        SET is_current = 0, assignment_status = 'SUPERSEDED', completed_at = NOW()
      WHERE renewal_case_id = ? AND is_current = 1`,
    [caseId],
  );
  const [assignment] = await connection.query(
    `INSERT INTO contract_renewal_assignments
       (renewal_case_id, stage_code, assignee_user_id, assignee_employee_id,
        assigned_by_user_id, assignment_status, is_current, assigned_at, note)
     VALUES (?, ?, ?, ?, ?, 'ASSIGNED', 1, NOW(), ?)`,
    [
      caseId,
      APPROVAL_STAGE_CODE,
      manager.user_id,
      manager.employee_id,
      actorUserId || null,
      reason || "Chuyển quản lý trực tiếp phê duyệt đơn tái ký.",
    ],
  );
  await connection.query(
    `INSERT INTO contract_renewal_assignment_histories
       (renewal_case_id, assignment_id, stage_code, from_assignee_user_id,
        to_assignee_user_id, changed_by_user_id, change_type, reason)
     VALUES (?, ?, ?, ?, ?, ?, 'ASSIGNED', ?)`,
    [
      caseId,
      assignment.insertId,
      APPROVAL_STAGE_CODE,
      previous[0]?.assignee_user_id || null,
      manager.user_id,
      actorUserId || null,
      reason || "Chuyển quản lý trực tiếp phê duyệt đơn tái ký.",
    ],
  );
  await connection.query(
    `UPDATE contract_renewals
        SET current_assignee_user_id = ?, assignment_status = 'ASSIGNED', updated_by_user_id = ?
      WHERE id = ?`,
    [manager.user_id, actorUserId || null, caseId],
  );
  return manager;
};

export const createDirectManagerApprovalNotification = async (
  connection,
  context,
) => {
  if (!context.manager?.user_id) return null;
  return createNotification(connection, {
    recipient_user_id: Number(context.manager.user_id),
    recipient_employee_id: Number(context.manager.employee_id) || null,
    audience_scope: "INDIVIDUAL",
    type: "CONTRACT_RENEWAL_STEP_8_APPROVAL_REQUEST",
    title: `Duyệt đơn tái ký: ${context.caseCode || context.caseId}`,
    message: `Đề xuất tái ký hợp đồng ${context.contractCode || ""} của ${context.employeeName || "nhân viên"} (${context.employeeCode || ""}) đang chờ quản lý trực tiếp phê duyệt.`,
    priority: "HIGH",
    display_mode: "MODAL",
    require_action: 1,
    action_label: "Duyệt đơn tái ký",
    action_url: "#/ho-so-ca-nhan",
    target_type: "CONTRACT_RENEWAL",
    target_id: Number(context.caseId),
    dedupe_key: `STEP_8_APPROVAL_REQUEST:${context.caseId}:${Date.now()}`,
    event_key: `STEP_8_APPROVAL_REQUEST:${context.caseId}`,
    payload: {
      renewal_case_id: Number(context.caseId),
      case_code: context.caseCode || null,
      contract_id: context.contractId ? Number(context.contractId) : null,
      contract_code: context.contractCode || null,
      employee_id: context.employeeId ? Number(context.employeeId) : null,
      employee_code: context.employeeCode || null,
      employee_name: context.employeeName || null,
      manager_user_id: Number(context.manager.user_id),
      manager_employee_id: Number(context.manager.employee_id) || null,
      requested_by_user_id: context.actorUserId ? Number(context.actorUserId) : null,
    },
  });
};

export const resolveProposalRecipient = async (connection, caseId, stageCode) => {
  const [rows] = await connection.query(
    `SELECT a.assignee_user_id AS user_id,
            a.assignee_employee_id AS employee_id,
            u.username,
            e.full_name
       FROM contract_renewal_assignments a
       LEFT JOIN users u ON u.id = a.assignee_user_id
       LEFT JOIN employees e ON e.id = a.assignee_employee_id
      WHERE a.renewal_case_id = ?
        AND a.stage_code = ?
        AND a.is_current = 1
        AND a.assignment_status IN ('ASSIGNED', 'IN_PROGRESS')
        AND u.is_active = 1
      ORDER BY a.id DESC
      LIMIT 1`,
    [caseId, stageCode || PROPOSAL_STAGE_CODE],
  );
  if (rows[0]) return rows[0];
  if (stageCode === APPROVAL_STAGE_CODE) {
    return resolveDirectManagerForCase(connection, caseId);
  }
  if (!stageCode || stageCode === PROPOSAL_STAGE_CODE) {
    const [fallback] = await connection.query(
      `SELECT u.id AS user_id, u.employee_id, u.username, e.full_name
         FROM contract_renewals cr
         INNER JOIN users u ON u.id = COALESCE(cr.created_by_user_id, cr.detected_by_user_id) AND u.is_active = 1
         LEFT JOIN employees e ON e.id = u.employee_id
        WHERE cr.id = ?
        LIMIT 1`,
      [caseId],
    );
    return fallback[0] || null;
  }
  return null;
};

export const insertProposalNotification = async (connection, context) => {
  if (!context.recipient?.user_id) {
    return {
      sent: false,
      reason:
        "Chưa có người nhận được giao cho bước tiếp theo; không tự chọn người xử lý.",
    };
  }
  const eventKey = `CR:${context.case_code || context.case_id}:${context.action_code}:${context.next_stage}:${context.recipient.user_id}`;
  const payload = {
    renewal_case_id: Number(context.case_id),
    case_code: context.case_code || null,
    action_code: context.action_code,
    proposal_status: context.proposal_status || null,
    next_stage: context.next_stage || null,
    actor_user_id: Number(context.actor_user_id) || null,
  };
  const title = `Đề xuất tái ký hợp đồng: ${context.case_code || context.case_id}`;
  const message = `Đề xuất đã được gửi tới ${context.next_stage || "bước xử lý tiếp theo"}.`;
  const values = [
    Number(context.recipient.user_id),
    context.recipient.employee_id ? Number(context.recipient.employee_id) : null,
    title,
    message,
    context.notification_type,
    "CONTRACT_RENEWAL",
    Number(context.case_id),
    eventKey,
    JSON.stringify(payload),
  ];
  let result;
  try {
    [result] = await connection.query(
      `INSERT IGNORE INTO notifications
         (recipient_user_id, recipient_employee_id, title, body, type,
          target_type, target_id, event_key, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      values,
    );
  } catch (error) {
    if (!isBaseSchemaError(error)) throw error;
    try {
      [result] = await connection.query(
        `INSERT IGNORE INTO notifications
           (recipient_user_id, recipient_employee_id, title, message, type,
            target_type, target_id, event_key, payload, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        values,
      );
    } catch (fallbackError) {
      if (isBaseSchemaError(fallbackError)) {
        return {
          sent: false,
          reason:
            "Bảng notifications chưa có cột event_key/body hoặc message theo migration đã review.",
        };
      }
      throw fallbackError;
    }
  }
  return {
    sent: Number(result.affectedRows) > 0,
    duplicate: Number(result.affectedRows) === 0,
    recipient_user_id: Number(context.recipient.user_id),
  };
};

export const wrapProposalSchemaError = (error, context) => {
  if (isBaseSchemaError(error)) {
    throw schemaFailure(error, context);
  }
  throw error;
};

export const actorLabel = (user) =>
  normalizeText(
    user?.full_name || user?.username || user?.employee_code || user?.user_id,
  ).slice(0, 150);
