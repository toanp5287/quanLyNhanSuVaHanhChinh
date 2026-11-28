import {
  HR_EVALUATION_ACTION,
  MANAGER_EVALUATION_ACTION,
  PROPOSAL_STAGE_CODE,
  schemaFailure,
} from "./contract-renewals-proposals-common.js";
import {
  EVALUATION_RESULTS,
  isSchemaMissingError as isBaseSchemaError,
  normalizeText,
} from "./contract-renewals-common.js";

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
    const valid =
      Boolean(hr?.result) &&
      Boolean(manager?.result) &&
      EVALUATION_RESULTS.includes(hr.result) &&
      EVALUATION_RESULTS.includes(manager.result);
    const supplementActive = [hr, manager].some(
      (item) => item?.result === "Yêu cầu bổ sung",
    );
    const continueResult = "Đề xuất tiếp tục sử dụng";
    const bothContinue =
      valid && hr.result === continueResult && manager.result === continueResult;
    result.set(caseId, {
      hr,
      manager,
      evaluation_status: valid ? "EVALUATION_COMPLETED" : "EVALUATION_IN_PROGRESS",
      ready_for_proposal: bothContinue && !supplementActive,
      conflict:
        valid &&
        !supplementActive &&
        hr.result !== manager.result &&
        (hr.result !== continueResult || manager.result !== continueResult),
      supplement_active: supplementActive,
      reason: supplementActive
        ? "Có yêu cầu bổ sung chưa được xử lý."
        : !valid
          ? "HR và quản lý chưa hoàn tất đánh giá."
          : bothContinue
            ? null
            : "Kết quả đánh giá trái ngược; cần Giám đốc quyết định.",
    });
  });
  return result;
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
  return rows[0] || null;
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
    if (!isSchemaMissingError(error) && !isBaseSchemaError(error)) throw error;
    try {
      [result] = await connection.query(
        `INSERT IGNORE INTO notifications
           (recipient_user_id, recipient_employee_id, title, message, type,
            target_type, target_id, event_key, payload, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        values,
      );
    } catch (fallbackError) {
      if (isSchemaMissingError(fallbackError)) {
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
  if (isSchemaMissingError(error) || isBaseSchemaError(error)) {
    throw schemaFailure(error, context);
  }
  throw error;
};

export const actorLabel = (user) =>
  normalizeText(
    user?.full_name || user?.username || user?.employee_code || user?.user_id,
  ).slice(0, 150);
