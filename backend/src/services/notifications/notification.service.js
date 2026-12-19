import { db } from "../../config/database.js";
import { resolveApprovalChain } from "../../utils/helper.js";

const PRIORITY_RANK = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
const AUDIENCE_SCOPES = ["COMPANY", "DEPARTMENT", "INDIVIDUAL", "ROLE"];
const DISPLAY_MODE = {
  LOW: "INBOX_ONLY",
  MEDIUM: "TOAST",
  HIGH: "TOAST_STICKY",
  CRITICAL: "MODAL",
};

export const PROCESSED_INBOX_ONLY_TYPES = new Set([
  "EMPLOYEE_REQUEST_RESULT",
  "EMPLOYEE_REQUEST_APPROVED_HR",
  "EMPLOYEE_REQUEST_FORWARDED_DIRECTOR",
  "LIQUIDATION_RESULT",
  "LEAVE_APPROVED",
  "LEAVE_REJECTED",
  "OVERTIME_APPROVED",
  "OVERTIME_REJECTED",
]);

const parsePayloadObject = (raw) => {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" ? raw : {};
};

const columnCache = new Map();
let schemaPromise;
const legacyColumns = { body: false, target_type: false, target_id: false, event_key: false };

const hasColumn = async (connection, table, column) => {
  const key = `${table}.${column}`;
  const cached = columnCache.get(key);
  if (cached && Date.now() - cached.at < 30000) return cached.value;
  const [rows] = await connection.query(
    `SELECT COUNT(*) AS total FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column],
  );
  const value = Number(rows[0]?.total) > 0;
  columnCache.set(key, { at: Date.now(), value });
  return value;
};

const hasIndex = async (connection, table, indexName) => {
  const [rows] = await connection.query(
    `SELECT COUNT(*) AS total FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [table, indexName],
  );
  return Number(rows[0]?.total) > 0;
};

export const ensureNotificationSchema = async () => {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await db.query(
        `CREATE TABLE IF NOT EXISTS notifications (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          recipient_user_id BIGINT UNSIGNED NULL,
          recipient_employee_id BIGINT UNSIGNED NULL,
          title VARCHAR(255) NOT NULL,
          message TEXT NOT NULL,
          type VARCHAR(80) NOT NULL DEFAULT 'GENERAL',
          audience_scope ENUM('COMPANY','DEPARTMENT','INDIVIDUAL','ROLE') NOT NULL DEFAULT 'INDIVIDUAL',
          target_department_id BIGINT UNSIGNED NULL,
          target_role_id VARCHAR(40) NULL,
          priority ENUM('CRITICAL','HIGH','MEDIUM','LOW') NOT NULL DEFAULT 'MEDIUM',
          priority_rank TINYINT NOT NULL DEFAULT 2,
          display_mode ENUM('MODAL','BANNER','TOAST_STICKY','TOAST','INBOX_ONLY') NOT NULL DEFAULT 'TOAST',
          payload JSON NULL,
          action_url VARCHAR(255) NULL,
          action_label VARCHAR(80) NULL,
          require_action TINYINT(1) NOT NULL DEFAULT 0,
          is_read TINYINT(1) NOT NULL DEFAULT 0,
          is_resolved TINYINT(1) NOT NULL DEFAULT 0,
          expires_at DATETIME NULL,
          read_at DATETIME NULL,
          resolved_at DATETIME NULL,
          dedupe_key VARCHAR(150) NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      );

      const definitions = [
        ["recipient_user_id", "BIGINT UNSIGNED NULL AFTER id"],
        ["recipient_employee_id", "BIGINT UNSIGNED NULL AFTER recipient_user_id"],
        ["message", "TEXT NULL AFTER title"],
        ["audience_scope", "ENUM('COMPANY','DEPARTMENT','INDIVIDUAL','ROLE') NOT NULL DEFAULT 'INDIVIDUAL' AFTER type"],
        ["target_department_id", "BIGINT UNSIGNED NULL AFTER audience_scope"],
        ["target_role_id", "VARCHAR(40) NULL AFTER target_department_id"],
        ["priority", "ENUM('CRITICAL','HIGH','MEDIUM','LOW') NOT NULL DEFAULT 'MEDIUM' AFTER target_role_id"],
        ["priority_rank", "TINYINT NOT NULL DEFAULT 2 AFTER priority"],
        ["display_mode", "ENUM('MODAL','BANNER','TOAST_STICKY','TOAST','INBOX_ONLY') NOT NULL DEFAULT 'TOAST' AFTER priority_rank"],
        ["action_url", "VARCHAR(255) NULL AFTER payload"],
        ["action_label", "VARCHAR(80) NULL AFTER action_url"],
        ["require_action", "TINYINT(1) NOT NULL DEFAULT 0 AFTER action_label"],
        ["is_resolved", "TINYINT(1) NOT NULL DEFAULT 0 AFTER is_read"],
        ["expires_at", "DATETIME NULL AFTER is_resolved"],
        ["resolved_at", "DATETIME NULL AFTER read_at"],
        ["dedupe_key", "VARCHAR(150) NULL AFTER expires_at"],
      ];
      for (const [column, definition] of definitions) {
        if (await hasColumn(db, "notifications", column)) continue;
        await db.query(`ALTER TABLE notifications ADD COLUMN ${column} ${definition}`);
        columnCache.delete(`notifications.${column}`);
      }
      if (!(await hasIndex(db, "notifications", "idx_notif_user_priority"))) {
        await db.query(
          "CREATE INDEX idx_notif_user_priority ON notifications (recipient_user_id, is_read, priority_rank, created_at)",
        );
      }
      if (!(await hasIndex(db, "notifications", "idx_notif_scope_target"))) {
        await db.query(
          "CREATE INDEX idx_notif_scope_target ON notifications (audience_scope, target_department_id)",
        );
      }
      for (const column of Object.keys(legacyColumns)) {
        legacyColumns[column] = await hasColumn(db, "notifications", column);
      }
    })().catch((error) => {
      schemaPromise = undefined;
      throw error;
    });
  }
  return schemaPromise;
};

const streams = new Map();
const streamCleanups = new Set();
const streamCleanupByClient = new WeakMap();

export const normalizeNotification = (row) => {
  const type = row.type;
  const displayMode = PROCESSED_INBOX_ONLY_TYPES.has(type)
    ? "INBOX_ONLY"
    : row.display_mode || DISPLAY_MODE[row.priority] || "TOAST";
  return {
    id: row.id,
    title: row.title,
    message: row.message ?? row.body ?? "",
    type,
    audience_scope: AUDIENCE_SCOPES.includes(String(row.audience_scope || "").toUpperCase())
      ? String(row.audience_scope).toUpperCase()
      : String(row.target_type || "").toUpperCase() === "COMPANY"
        ? "COMPANY"
        : String(row.target_type || "").toUpperCase() === "DEPARTMENT"
          ? "DEPARTMENT"
          : "INDIVIDUAL",
    target_department_id: row.target_department_id ?? null,
    target_role_id: row.target_role_id ?? null,
    priority: row.priority,
    priority_rank: Number(row.priority_rank ?? PRIORITY_RANK[row.priority] ?? 2),
    display_mode: displayMode,
    payload: parsePayloadObject(row.payload),
    action_url: row.action_url || null,
    action_label: row.action_label || null,
    require_action: Boolean(row.require_action),
    is_read: Boolean(row.is_read),
    is_resolved: Boolean(row.is_resolved),
    created_at: row.created_at,
  };
};

export const registerNotificationStream = (userId, response) => {
  const key = String(userId);
  if (!streams.has(key)) streams.set(key, new Set());
  streams.get(key).add(response);
  let heartbeat;
  let cleaned = false;
  const unregister = () => {
    if (cleaned) return;
    cleaned = true;
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
    const clients = streams.get(key);
    clients?.delete(response);
    streamCleanupByClient.delete(response);
    if (clients && !clients.size) streams.delete(key);
    streamCleanups.delete(unregister);
  };
  streamCleanupByClient.set(response, unregister);
  streamCleanups.add(unregister);
  heartbeat = setInterval(() => {
    if (response.writableEnded || response.destroyed) {
      unregister();
      return;
    }
    try {
      response.write(": ping\n\n");
    } catch {
      unregister();
    }
  }, 25000);
  return unregister;
};

const writeEvent = (userId, eventName, payload) => {
  const clients = streams.get(String(userId));
  if (!clients?.size) return;
  const chunk = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  const cleanupClient = (client) => {
    const cleanup = streamCleanupByClient.get(client);
    if (cleanup) cleanup();
    else clients.delete(client);
  };
  for (const client of clients) {
    if (client.writableEnded || client.destroyed) {
      cleanupClient(client);
      continue;
    }
    try {
      client.write(chunk);
    } catch {
      cleanupClient(client);
    }
  }
};

export const closeAllNotificationStreams = () => {
  const clients = [];
  for (const group of streams.values()) {
    clients.push(...group);
  }
  for (const cleanup of [...streamCleanups]) cleanup();
  for (const client of clients) {
    try {
      client.end();
    } catch { }
  }
};

export const publishNotificationEvent = (userId, eventName, payload) => {
  if (userId != null) writeEvent(userId, eventName, payload);
};

export const broadcastRbacUpdated = (payload = {}) => {
  const eventPayload = {
    type: "RBAC_UPDATED",
    timestamp: new Date().toISOString(),
    ...payload,
  };
  for (const userId of streams.keys()) {
    writeEvent(userId, "RBAC_UPDATED", eventPayload);
  }
};

export const publishAttendanceChanged = async (employeeIds = [], payload = {}) => {
  try {
    const userIds = await resolveUserIdsByEmployees(db, employeeIds);
    for (const userId of userIds) {
      writeEvent(userId, "attendance:updated", payload);
    }
  } catch { }
};

export const publishNotificationRow = (row) => {
  if (!row?.recipient_user_id) return;
  writeEvent(row.recipient_user_id, "notification:new", normalizeNotification(row));
};

export const publishFaceResolved = async (employeeId) => {
  const userIds = await resolveUserIdsByEmployees(db, [employeeId]);
  for (const userId of userIds) {
    writeEvent(userId, "notification:resolved", {
      type: "FACE_ENROLLMENT_REQUIRED",
      employee_id: Number(employeeId),
    });
  }
};

const resolveUserIdsByEmployees = async (connection, employeeIds) => {
  const ids = [...new Set(employeeIds.map(Number).filter(Boolean))];
  if (!ids.length) return [];
  const placeholders = ids.map(() => "?").join(",");
  const [rows] = await connection.query(
    `SELECT id FROM users WHERE employee_id IN (${placeholders})`,
    ids,
  );
  return rows.map((row) => row.id);
};

const resolveUserIdByEmployee = async (connection, employeeId) => {
  const [rows] = await connection.query(
    "SELECT id FROM users WHERE employee_id = ? ORDER BY id LIMIT 1",
    [employeeId],
  );
  return rows[0]?.id ?? null;
};

export const resolveUserIdsForApprovers = async (connection, employeeId) => {
  const chain = await resolveApprovalChain(connection, employeeId);
  if (!chain) return [];
  return resolveUserIdsByEmployees(connection, [...chain.approvers]);
};

export const createNotification = async (connection, data = {}) => {
  await ensureNotificationSchema();
  const priority = ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(data.priority)
    ? data.priority
    : "MEDIUM";
  const dedupeKey = data.dedupe_key ? String(data.dedupe_key).slice(0, 150) : null;
  if (dedupeKey) {
    const [existing] = await connection.query(
      "SELECT id FROM notifications WHERE dedupe_key = ? AND is_resolved = 0 LIMIT 1",
      [dedupeKey],
    );
    if (existing.length) return null;
  }

  if (!String(data.title || "").trim())
    throw new Error("Tiêu đề thông báo là bắt buộc");
  const message = String(data.message || "");
  const notificationType = String(data.type || "GENERAL").slice(0, 50);
  const columns = [
    "recipient_user_id",
    "recipient_employee_id",
    "title",
    "message",
    "type",
    "audience_scope",
    "target_department_id",
    "target_role_id",
    "priority",
    "priority_rank",
    "display_mode",
    "payload",
    "action_url",
    "action_label",
    "require_action",
    "expires_at",
    "dedupe_key",
    "created_at",
  ];
  const values = [
    data.recipient_user_id ?? null,
    data.recipient_employee_id ?? null,
    String(data.title).slice(0, 255),
    message,
    notificationType,
    AUDIENCE_SCOPES.includes(String(data.audience_scope || "").toUpperCase())
      ? String(data.audience_scope).toUpperCase()
      : "INDIVIDUAL",
    data.target_department_id ?? null,
    data.target_role_id ? String(data.target_role_id).slice(0, 40) : null,
    priority,
    PRIORITY_RANK[priority],
    PROCESSED_INBOX_ONLY_TYPES.has(notificationType)
      ? "INBOX_ONLY"
      : data.display_mode || DISPLAY_MODE[priority],
    JSON.stringify(data.payload || {}),
    data.action_url ? String(data.action_url).slice(0, 255) : null,
    data.action_label ? String(data.action_label).slice(0, 80) : null,
    data.require_action ? 1 : 0,
    data.expires_at || null,
    dedupeKey,
    new Date(),
  ];
  if (legacyColumns.body) {
    columns.push("body");
    values.push(message);
  }
  if (legacyColumns.target_type) {
    columns.push("target_type");
    values.push(String(data.target_type || data.type || "GENERAL").slice(0, 50));
  }
  if (legacyColumns.target_id) {
    columns.push("target_id");
    values.push(Number(data.target_id || data.payload?.target_id || 0));
  }
  if (legacyColumns.event_key) {
    columns.push("event_key");
    values.push(String(data.event_key || dedupeKey || notificationType).slice(0, 120));
  }
  const placeholders = columns.map(() => "?").join(", ");
  const [result] = await connection.query(
    `INSERT INTO notifications (${columns.join(", ")}) VALUES (${placeholders})`,
    values,
  );
  const [rows] = await connection.query(
    "SELECT * FROM notifications WHERE id = ?",
    [result.insertId],
  );
  return rows[0];
};

export const notifyUsers = async (connection, userIds = [], data = {}) => {
  const uniqueIds = [...new Set(userIds.map(Number).filter(Boolean))];
  if (!uniqueIds.length) return [];
  const createOne = (userId) =>
    createNotification(connection, {
      ...data,
      recipient_user_id: userId,
      dedupe_key: data.dedupe_key
        ? `${data.dedupe_key}:${userId}`.slice(0, 150)
        : null,
    });
  if (connection === db) {
    const settled = await Promise.all(uniqueIds.map(createOne));
    return settled.filter(Boolean);
  }
  const rows = [];
  for (const userId of uniqueIds) {
    const row = await createOne(userId);
    if (row) rows.push(row);
  }
  return rows;
};

export const notifyCompany = async (connection, data = {}) => {
  const [rows] = await connection.query(
    "SELECT id FROM users WHERE is_active = 1",
  );
  return notifyUsers(connection, rows.map((row) => row.id), {
    ...data,
    audience_scope: "COMPANY",
  });
};

export const notifyDepartment = async (connection, departmentId, data = {}) => {
  const [rows] = await connection.query(
    `SELECT u.id
       FROM users u
       JOIN employees e ON e.id = u.employee_id
      WHERE u.is_active = 1 AND e.department_id = ?`,
    [departmentId],
  );
  return notifyUsers(connection, rows.map((row) => row.id), {
    ...data,
    audience_scope: "DEPARTMENT",
    target_department_id: departmentId,
  });
};

export const notifyEmployee = async (connection, employeeId, data = {}) => {
  const userId = await resolveUserIdByEmployee(connection, employeeId);
  if (!userId) return [];
  const rows = await notifyUsers(connection, [userId], {
    ...data,
    recipient_employee_id: Number(employeeId),
    audience_scope: "INDIVIDUAL",
  });
  return rows;
};

export const notifyApprovers = async (connection, employeeId, data = {}) => {
  const userIds = await resolveUserIdsForApprovers(connection, employeeId);
  return notifyUsers(connection, userIds, data);
};

export const sendNotification = async (data = {}) => {
  const row = await createNotification(db, data);
  if (row) publishNotificationRow(row);
  return row;
};

const ADMIN_NOTIFICATION_ROLES = new Set([
  "DIRECTOR",
  "HR_ADMIN",
  "SUPER_ADMIN",
  "MANAGER",
  "OFFICE_ADMIN",
]);

const resolveRoleActionUrl = (
  recipient,
  {
    urls = {},
    action_url = null,
    employeeOnlyIds = new Set(),
    adminRecipientUserIds = new Set(),
  } = {},
) => {
  const role = String(recipient?.role_id || "").toUpperCase();
  const uid = Number(recipient?.id);
  const isTargetEmployee =
    recipient?.employee_id && employeeOnlyIds.has(Number(recipient.employee_id));
  const isAdminRecipient = adminRecipientUserIds.has(uid);

  // Nếu người nhận chỉ được gửi với tư cách nhân viên đứng tên hồ sơ (kể cả MANAGER/HR/DIRECTOR)
  // hoặc không có vai trò quản trị → luôn trỏ về trang cá nhân (#/ho-so-ca-nhan)
  if (!ADMIN_NOTIFICATION_ROLES.has(role) || (isTargetEmployee && !isAdminRecipient)) {
    return urls.employee || "#/ho-so-ca-nhan";
  }
  if (role === "DIRECTOR") {
    return urls.approver || urls.hr || urls.default || action_url || "#/hop-dong";
  }
  return urls.hr || urls.default || action_url || "#/hop-dong";
};

/**
 * Hàm tập trung tạo và định tuyến thông báo theo phân quyền người nhận.
 */
export const notify = async (connection, options = {}) => {
  const conn = connection || db;
  await ensureNotificationSchema();

  const {
    roles = [],
    hrContractManagers = false,
    userIds = [],
    employeeIds = [],
    excludeUserIds = [],
    type = "GENERAL",
    title = "",
    message = "",
    priority = "MEDIUM",
    display_mode = null,
    payload = null,
    action_url = null,
    action_label = null,
    urls = {},
    require_action = false,
    dedupe_key = null,
    target_type = null,
    target_id = null,
    publish = true,
  } = options;

  const candidateUserIds = new Set(
    (Array.isArray(userIds) ? userIds : [userIds])
      .map(Number)
      .filter((id) => Number.isSafeInteger(id) && id > 0),
  );
  const adminRecipientUserIds = new Set(candidateUserIds);
  const employeeIdList = (Array.isArray(employeeIds) ? employeeIds : [employeeIds])
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  const employeeOnlyIds = new Set(employeeIdList);

  const normalizedRoles = (Array.isArray(roles) ? roles : [roles])
    .map((r) => String(r || "").trim().toUpperCase())
    .filter(Boolean);

  if (normalizedRoles.length) {
    const placeholders = normalizedRoles.map(() => "?").join(", ");
    const [rows] = await conn.query(
      `SELECT id FROM users WHERE is_active = 1 AND role_id IN (${placeholders})`,
      normalizedRoles,
    );
    rows.forEach((r) => {
      candidateUserIds.add(Number(r.id));
      adminRecipientUserIds.add(Number(r.id));
    });
  }

  if (hrContractManagers) {
    const [rows] = await conn.query(
      `SELECT DISTINCT u.id
         FROM users u
         LEFT JOIN role_permissions rp ON rp.role_id = u.role_id
         LEFT JOIN permissions p ON p.id = rp.permission_id
        WHERE u.is_active = 1
          AND (u.role_id IN ('HR_ADMIN', 'SUPER_ADMIN') OR p.permission_code = 'HR.CONTRACT_MANAGE')`,
    );
    rows.forEach((r) => {
      candidateUserIds.add(Number(r.id));
      adminRecipientUserIds.add(Number(r.id));
    });
  }

  if (employeeIdList.length) {
    const placeholders = employeeIdList.map(() => "?").join(", ");
    const [rows] = await conn.query(
      `SELECT id FROM users WHERE is_active = 1 AND employee_id IN (${placeholders})`,
      employeeIdList,
    );
    rows.forEach((r) => candidateUserIds.add(Number(r.id)));
  }

  const excluded = new Set(
    (Array.isArray(excludeUserIds) ? excludeUserIds : [excludeUserIds])
      .map(Number)
      .filter(Boolean),
  );
  for (const ex of excluded) candidateUserIds.delete(ex);

  const finalUserIds = [...candidateUserIds];
  if (!finalUserIds.length) return [];

  const placeholders = finalUserIds.map(() => "?").join(", ");
  const [recipients] = await conn.query(
    `SELECT id, role_id, employee_id FROM users WHERE is_active = 1 AND id IN (${placeholders})`,
    finalUserIds,
  );
  if (!recipients.length) return [];

  const created = [];
  for (const recipient of recipients) {
    const resolvedUrl = resolveRoleActionUrl(recipient, {
      urls,
      action_url,
      employeeOnlyIds,
      adminRecipientUserIds,
    });
    const row = await createNotification(conn, {
      recipient_user_id: Number(recipient.id),
      recipient_employee_id: recipient.employee_id ? Number(recipient.employee_id) : null,
      type,
      title,
      message,
      priority,
      display_mode: display_mode || undefined,
      payload,
      action_url: resolvedUrl,
      action_label,
      require_action,
      audience_scope: "INDIVIDUAL",
      target_role_id: recipient.role_id || null,
      target_type,
      target_id,
      dedupe_key: dedupe_key
        ? `${dedupe_key}:${recipient.id}`.slice(0, 150)
        : null,
    });
    if (row) created.push(row);
  }

  if (publish && created.length) {
    setImmediate(() => {
      created.forEach((row) => {
        try {
          publishNotificationRow(row);
        } catch {
          // ignore stream push error
        }
      });
    });
  }

  return created;
};

export const resolveFaceAlertsForEmployee = async (connection, employeeId) => {
  await ensureNotificationSchema();
  await connection.query(
    `UPDATE notifications
        SET is_resolved = 1, resolved_at = NOW()
      WHERE recipient_employee_id = ?
        AND is_resolved = 0
        AND type IN ('FACE_ENROLLMENT_REQUIRED', 'FACE_RESET')`,
    [employeeId],
  );
};

const REQUEST_STAGE_NOTIFICATION_TYPES = {
  PENDING_DEPARTMENT: "EMPLOYEE_REQUEST_PENDING",
  PENDING_HR: "EMPLOYEE_REQUEST_PENDING_HR",
  PENDING_DIRECTOR: "EMPLOYEE_REQUEST_PENDING_DIRECTOR",
};

const resolveNotificationsByEntity = async (
  connection,
  { types, payloadKey, entityId, roleIds = null },
) => {
  const typeList = (Array.isArray(types) ? types : [types]).filter(Boolean);
  const numericId = Number(entityId);
  if (!typeList.length || !Number.isSafeInteger(numericId) || numericId <= 0) {
    return [];
  }
  await ensureNotificationSchema();

  const typePlaceholders = typeList.map(() => "?").join(", ");
  const params = [...typeList, numericId];
  let roleJoin = "";
  let roleFilter = "";
  if (Array.isArray(roleIds) && roleIds.length) {
    const normalizedRoles = [...new Set(roleIds.map(String).filter(Boolean))];
    if (normalizedRoles.length) {
      roleJoin = "JOIN users u ON u.id = n.recipient_user_id";
      roleFilter = `AND u.role_id IN (${normalizedRoles.map(() => "?").join(", ")})`;
      params.push(...normalizedRoles);
    }
  }

  const [rows] = await connection.query(
    `SELECT n.id, n.recipient_user_id
       FROM notifications n
       ${roleJoin}
      WHERE n.is_resolved = 0
        AND n.type IN (${typePlaceholders})
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(n.payload, '$.${payloadKey}')) AS UNSIGNED) = ?
        ${roleFilter}`,
    params,
  );
  if (!rows.length) return [];

  const placeholders = rows.map(() => "?").join(", ");
  await connection.query(
    `UPDATE notifications
        SET is_resolved = 1, is_read = 1,
            resolved_at = COALESCE(resolved_at, NOW()),
            read_at = COALESCE(read_at, NOW())
      WHERE id IN (${placeholders})`,
    rows.map((row) => row.id),
  );

  for (const row of rows) {
    if (!row.recipient_user_id) continue;
    writeEvent(row.recipient_user_id, "notification:resolved", {
      id: row.id,
      [payloadKey]: numericId,
    });
  }
  return rows;
};

const resolveStageNotifications = async (
  connection,
  entityId,
  status,
  typeMap,
  payloadKey,
) => {
  const type = typeMap[status];
  if (!type) return [];
  return resolveNotificationsByEntity(connection, {
    types: [type],
    payloadKey,
    entityId,
  });
};

export const resolveRequestStageNotifications = async (
  connection,
  requestId,
  status,
) =>
  resolveStageNotifications(
    connection,
    requestId,
    status,
    REQUEST_STAGE_NOTIFICATION_TYPES,
    "request_id",
  );

export const resolveRequestReadyForLiquidationNotifications = async (
  connection,
  requestId,
) =>
  resolveNotificationsByEntity(connection, {
    types: ["EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION"],
    payloadKey: "request_id",
    entityId: requestId,
  });

const LIQUIDATION_STAGE_NOTIFICATION_TYPES = {
  PENDING_EMPLOYEE_HANDOVER: "LIQUIDATION_PENDING_EMPLOYEE_HANDOVER",
  PENDING_HR: "LIQUIDATION_PENDING_HR",
  PENDING_DIRECTOR: "LIQUIDATION_PENDING_DIRECTOR",
};

export const resolveLiquidationStageNotifications = async (
  connection,
  liquidationId,
  status,
) =>
  resolveStageNotifications(
    connection,
    liquidationId,
    status,
    LIQUIDATION_STAGE_NOTIFICATION_TYPES,
    "liquidation_id",
  );

export const resolveLiquidationRoleNotifications = async (
  connection,
  liquidationId,
  roleIds = [],
) =>
  resolveNotificationsByEntity(connection, {
    types: ["LIQUIDATION_PENDING_HR"],
    payloadKey: "liquidation_id",
    entityId: liquidationId,
    roleIds,
  });

export const resolveLeaveRequestNotifications = async (
  connection,
  leaveRequestId,
) =>
  resolveNotificationsByEntity(connection, {
    types: ["LEAVE_PENDING"],
    payloadKey: "leave_request_id",
    entityId: leaveRequestId,
  });

export const resolveOvertimeRequestNotifications = async (
  connection,
  overtimeRequestId,
) =>
  resolveNotificationsByEntity(connection, {
    types: ["OVERTIME_PENDING"],
    payloadKey: "overtime_request_id",
    entityId: overtimeRequestId,
  });

const positiveInt = (value) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

export const findStaleProcessedNotificationIds = (
  notifications = [],
  user = {},
  stateMaps = {},
) => {
  const {
    requestsById = new Map(),
    liquidationsById = new Map(),
    leavesById = new Map(),
    overtimesById = new Map(),
  } = stateMaps;
  const roleId = String(user?.role_id || "").toUpperCase();
  const staleIds = [];

  for (const item of notifications) {
    if (!item || item.is_resolved) continue;
    const payload = parsePayloadObject(item.payload);
    switch (item.type) {
      case "EMPLOYEE_REQUEST_PENDING": {
        const rid = positiveInt(payload.request_id);
        if (!rid) break;
        const req = requestsById.get(rid);
        if (!req || req.status !== "PENDING_DEPARTMENT") staleIds.push(item.id);
        break;
      }
      case "EMPLOYEE_REQUEST_PENDING_HR": {
        const rid = positiveInt(payload.request_id);
        if (!rid) break;
        const req = requestsById.get(rid);
        if (!req || req.status !== "PENDING_HR") staleIds.push(item.id);
        break;
      }
      case "EMPLOYEE_REQUEST_PENDING_DIRECTOR": {
        const rid = positiveInt(payload.request_id);
        if (!rid) break;
        const req = requestsById.get(rid);
        if (!req || req.status !== "PENDING_DIRECTOR") staleIds.push(item.id);
        break;
      }
      case "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION": {
        const rid = positiveInt(payload.request_id);
        if (!rid) break;
        const req = requestsById.get(rid);
        if (!req || req.status !== "APPROVED" || Boolean(req.has_liquidation)) {
          staleIds.push(item.id);
        }
        break;
      }
      case "LIQUIDATION_PENDING_EMPLOYEE_HANDOVER": {
        const lid = positiveInt(payload.liquidation_id);
        if (!lid) break;
        const liq = liquidationsById.get(lid);
        if (!liq || liq.status !== "PENDING_EMPLOYEE_HANDOVER") {
          staleIds.push(item.id);
        }
        break;
      }
      case "LIQUIDATION_PENDING_DIRECTOR": {
        const lid = positiveInt(payload.liquidation_id);
        if (!lid) break;
        const liq = liquidationsById.get(lid);
        if (!liq || liq.status !== "PENDING_DIRECTOR") {
          staleIds.push(item.id);
        }
        break;
      }
      case "LIQUIDATION_PENDING_HR": {
        const lid = positiveInt(payload.liquidation_id);
        if (!lid) break;
        const liq = liquidationsById.get(lid);
        if (
          !liq ||
          liq.status !== "PENDING_HR" ||
          (roleId === "HR_ADMIN" && Boolean(liq.hr_checked)) ||
          (roleId === "OFFICE_ADMIN" && Boolean(liq.admin_checked))
        ) {
          staleIds.push(item.id);
        }
        break;
      }
      case "LEAVE_PENDING": {
        const leaveId = positiveInt(payload.leave_request_id);
        if (!leaveId) break;
        const leave = leavesById.get(leaveId);
        if (!leave || leave.status !== "PENDING") staleIds.push(item.id);
        break;
      }
      case "OVERTIME_PENDING": {
        const otId = positiveInt(payload.overtime_request_id);
        if (!otId) break;
        const ot = overtimesById.get(otId);
        if (!ot || ot.status !== "PENDING") staleIds.push(item.id);
        break;
      }
      default:
        break;
    }
  }
  return staleIds;
};

const reconcileProcessedNotifications = async (connection, user, notifications) => {
  const unresolved = notifications.filter((item) => item && !item.is_resolved);
  if (!unresolved.length) return [];

  const requestIds = new Set();
  const liquidationIds = new Set();
  const leaveIds = new Set();
  const overtimeIds = new Set();

  for (const item of unresolved) {
    const payload = parsePayloadObject(item.payload);
    if (
      [
        "EMPLOYEE_REQUEST_PENDING",
        "EMPLOYEE_REQUEST_PENDING_HR",
        "EMPLOYEE_REQUEST_PENDING_DIRECTOR",
        "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION",
      ].includes(item.type)
    ) {
      const id = positiveInt(payload.request_id);
      if (id) requestIds.add(id);
    } else if (
      [
        "LIQUIDATION_PENDING_EMPLOYEE_HANDOVER",
        "LIQUIDATION_PENDING_HR",
        "LIQUIDATION_PENDING_DIRECTOR",
      ].includes(item.type)
    ) {
      const id = positiveInt(payload.liquidation_id);
      if (id) liquidationIds.add(id);
    } else if (item.type === "LEAVE_PENDING") {
      const id = positiveInt(payload.leave_request_id);
      if (id) leaveIds.add(id);
    } else if (item.type === "OVERTIME_PENDING") {
      const id = positiveInt(payload.overtime_request_id);
      if (id) overtimeIds.add(id);
    }
  }

  const requestsById = new Map();
  if (requestIds.size) {
    const ids = [...requestIds];
    const placeholders = ids.map(() => "?").join(", ");
    let queriedRequests = false;
    try {
      const [rows] = await connection.query(
        `SELECT id, status FROM employee_requests WHERE id IN (${placeholders})`,
        ids,
      );
      queriedRequests = true;
      for (const row of rows) {
        requestsById.set(Number(row.id), {
          id: Number(row.id),
          status: row.status,
          has_liquidation: false,
        });
      }
    } catch {
      queriedRequests = false;
    }
    if (queriedRequests) {
      try {
        const [liqRows] = await connection.query(
          `SELECT DISTINCT source_request_id
             FROM liquidation_requests
            WHERE source_request_id IN (${placeholders})
              AND status <> 'REJECTED'`,
          ids,
        );
        for (const row of liqRows) {
          const entry = requestsById.get(Number(row.source_request_id));
          if (entry) entry.has_liquidation = true;
        }
      } catch {
        // Optional table or column; skip has_liquidation enrichment if absent
      }
    } else {
      for (const item of unresolved) {
        if (item.type.startsWith("EMPLOYEE_REQUEST_")) {
          const rid = positiveInt(parsePayloadObject(item.payload).request_id);
          if (rid) {
            requestsById.set(rid, {
              id: rid,
              status:
                item.type === "EMPLOYEE_REQUEST_PENDING"
                  ? "PENDING_DEPARTMENT"
                  : item.type === "EMPLOYEE_REQUEST_PENDING_HR"
                    ? "PENDING_HR"
                    : item.type === "EMPLOYEE_REQUEST_PENDING_DIRECTOR"
                      ? "PENDING_DIRECTOR"
                      : "APPROVED",
              has_liquidation: false,
            });
          }
        }
      }
    }
  }

  const liquidationsById = new Map();
  if (liquidationIds.size) {
    const ids = [...liquidationIds];
    const placeholders = ids.map(() => "?").join(", ");
    let queriedLiquidations = false;
    try {
      const [rows] = await connection.query(
        `SELECT id, status FROM liquidation_requests WHERE id IN (${placeholders})`,
        ids,
      );
      queriedLiquidations = true;
      for (const row of rows) {
        liquidationsById.set(Number(row.id), {
          id: Number(row.id),
          status: row.status,
          hr_checked: false,
          admin_checked: false,
        });
      }
    } catch {
      queriedLiquidations = false;
    }
    if (queriedLiquidations) {
      try {
        const [sigRows] = await connection.query(
          `SELECT liquidation_id, stage
             FROM liquidation_signatures
            WHERE liquidation_id IN (${placeholders})
              AND stage IN ('HR_CHECK', 'PENDING_HR', 'ADMIN_CHECK')`,
          ids,
        );
        for (const row of sigRows) {
          const entry = liquidationsById.get(Number(row.liquidation_id));
          if (!entry) continue;
          if (row.stage === "ADMIN_CHECK") entry.admin_checked = true;
          else entry.hr_checked = true;
        }
      } catch {
        // Skip signature enrichment if unavailable
      }
    } else {
      for (const item of unresolved) {
        if (item.type.startsWith("LIQUIDATION_PENDING_")) {
          const lid = positiveInt(parsePayloadObject(item.payload).liquidation_id);
          if (lid) {
            liquidationsById.set(lid, {
              id: lid,
              status: item.type.replace("LIQUIDATION_", ""),
              hr_checked: false,
              admin_checked: false,
            });
          }
        }
      }
    }
  }

  const leavesById = new Map();
  if (leaveIds.size) {
    const ids = [...leaveIds];
    const placeholders = ids.map(() => "?").join(", ");
    try {
      const [rows] = await connection.query(
        `SELECT id, status FROM leave_requests WHERE id IN (${placeholders})`,
        ids,
      );
      for (const row of rows) {
        leavesById.set(Number(row.id), { id: Number(row.id), status: row.status });
      }
    } catch {
      for (const id of ids) leavesById.set(id, { id, status: "PENDING" });
    }
  }

  const overtimesById = new Map();
  if (overtimeIds.size) {
    const ids = [...overtimeIds];
    const placeholders = ids.map(() => "?").join(", ");
    try {
      const [rows] = await connection.query(
        `SELECT id, status FROM overtime_requests WHERE id IN (${placeholders})`,
        ids,
      );
      for (const row of rows) {
        overtimesById.set(Number(row.id), { id: Number(row.id), status: row.status });
      }
    } catch {
      for (const id of ids) overtimesById.set(id, { id, status: "PENDING" });
    }
  }

  const staleIds = findStaleProcessedNotificationIds(notifications, user, {
    requestsById,
    liquidationsById,
    leavesById,
    overtimesById,
  });
  if (!staleIds.length) return [];

  const staleSet = new Set(staleIds.map(String));
  const placeholders = staleIds.map(() => "?").join(", ");
  await connection.query(
    `UPDATE notifications
        SET is_resolved = 1, is_read = 1,
            resolved_at = COALESCE(resolved_at, NOW()),
            read_at = COALESCE(read_at, NOW())
      WHERE recipient_user_id = ?
        AND id IN (${placeholders})`,
    [user.user_id, ...staleIds],
  );
  for (const item of notifications) {
    if (staleSet.has(String(item.id))) {
      item.is_resolved = true;
      item.is_read = true;
    }
  }
  return staleIds;
};

export const isActiveBootstrapNotification = (item) =>
  Boolean(
    item &&
      !item.is_resolved &&
      item.display_mode !== "INBOX_ONLY" &&
      (!item.is_read || Boolean(item.require_action)),
  );

export const selectBootstrapPopups = (notifications = []) => {
  const activePopupCandidates = notifications.filter(isActiveBootstrapNotification);
  return {
    blocking_alerts: activePopupCandidates.filter(
      (item) => item.priority === "CRITICAL",
    ),
    startup_popup:
      activePopupCandidates.find((item) => item.display_mode === "MODAL") ||
      activePopupCandidates.find((item) => Boolean(item.require_action)) ||
      null,
    pending_actions: activePopupCandidates.filter((item) =>
      Boolean(item.require_action),
    ),
  };
};

export const findMissingReadyForLiquidationRequests = (
  pendingResignations = [],
  existingUnresolvedNotifications = [],
) => {
  const coveredRequestIds = new Set();
  for (const item of existingUnresolvedNotifications) {
    if (!item || item.is_resolved) continue;
    if (item.type !== "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION") continue;
    const rid = positiveInt(parsePayloadObject(item.payload).request_id);
    if (rid) coveredRequestIds.add(rid);
  }
  return pendingResignations.filter((row) => {
    const rid = positiveInt(row?.id);
    return Boolean(rid && !coveredRequestIds.has(rid));
  });
};

const ensurePendingHrLiquidationNotifications = async (connection, user) => {
  if (String(user?.role_id || "").toUpperCase() !== "HR_ADMIN") return;
  const userId = positiveInt(user?.user_id);
  if (!userId) return;

  try {
    const [pendingResignations] = await connection.query(
      `SELECT r.id,
              COALESCE(r.full_name_snapshot, e.full_name, 'nhân viên') AS employee_name
         FROM employee_requests r
         LEFT JOIN employees e ON e.id = r.employee_id
        WHERE r.request_type = 'RESIGNATION'
          AND r.status = 'APPROVED'
          AND NOT EXISTS (
            SELECT 1 FROM liquidation_requests lq
            WHERE lq.source_request_id = r.id
              AND lq.status <> 'REJECTED'
          )
        ORDER BY r.id DESC
        LIMIT 20`,
    );
    if (!pendingResignations.length) return;

    const [existingRows] = await connection.query(
      `SELECT id, type, is_resolved, payload
         FROM notifications
        WHERE recipient_user_id = ?
          AND is_resolved = 0
          AND type = 'EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION'`,
      [userId],
    );

    const missing = findMissingReadyForLiquidationRequests(
      pendingResignations,
      existingRows,
    );
    for (const req of missing) {
      const requestId = Number(req.id);
      await createNotification(connection, {
        recipient_user_id: userId,
        type: "EMPLOYEE_REQUEST_READY_FOR_LIQUIDATION",
        title: "Giám đốc đã ký đơn nghỉ việc — Lập đề xuất thanh lý & bàn giao",
        message: `Giám đốc đã ký duyệt đơn xin nghỉ việc #${requestId} của ${req.employee_name}. Hệ thống đã tự chuyển về HR để lập đề xuất thanh lý hợp đồng và bàn giao công việc.`,
        priority: "CRITICAL",
        display_mode: "MODAL",
        action_url: `#/thanh-ly-hop-dong?from_request=${requestId}`,
        action_label: "Lập thanh lý & bàn giao",
        require_action: true,
        dedupe_key: `EMPLOYEE_REQUEST_APPROVED_HR:${requestId}:${userId}`,
        payload: {
          request_id: requestId,
          request_type: "RESIGNATION",
          status: "APPROVED",
        },
      });
    }
  } catch {
    // Optional schema or tables; skip silently during bootstrap
  }
};

export const getBootstrap = async (user) => {
  await ensureNotificationSchema();
  await ensurePendingHrLiquidationNotifications(db, user);
  const [recentRows] = await db.query(
    `SELECT * FROM notifications
      WHERE recipient_user_id = ?
        AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY is_resolved ASC, is_read ASC, priority_rank DESC, created_at DESC
      LIMIT 50`,
    [user.user_id],
  );
  const notifications = recentRows.map(normalizeNotification);
  await reconcileProcessedNotifications(db, user, notifications);
  notifications.sort((a, b) => {
    if (Boolean(a.is_resolved) !== Boolean(b.is_resolved)) {
      return a.is_resolved ? 1 : -1;
    }
    if (Boolean(a.is_read) !== Boolean(b.is_read)) {
      return a.is_read ? 1 : -1;
    }
    if (Number(b.priority_rank) !== Number(a.priority_rank)) {
      return Number(b.priority_rank) - Number(a.priority_rank);
    }
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });

  const { blocking_alerts, startup_popup, pending_actions } =
    selectBootstrapPopups(notifications);
  const [countRows] = await db.query(
    `SELECT COUNT(*) AS total FROM notifications
      WHERE recipient_user_id = ?
        AND (is_read = 0 OR (require_action = 1 AND is_resolved = 0))
        AND (expires_at IS NULL OR expires_at > NOW())`,
    [user.user_id],
  );
  return {
    blocking_alerts,
    startup_popup,
    pending_actions,
    notifications,
    unread_count: Number(countRows[0]?.total || 0),
  };
};

export const listNotifications = async (user, filters = {}) => {
  await ensureNotificationSchema();
  const params = [user.user_id];
  let condition = "recipient_user_id = ?";
  if (filters.unread === "true" || filters.unread === true) {
    condition += " AND (is_read = 0 OR (require_action = 1 AND is_resolved = 0))";
  }
  const [rows] = await db.query(
    `SELECT * FROM notifications WHERE ${condition}
      ORDER BY (is_resolved = 0 AND require_action = 1) DESC,
               is_read ASC,
               priority_rank DESC,
               created_at DESC
      LIMIT 200`,
    params,
  );
  const [countRows] = await db.query(
    `SELECT COUNT(*) AS total
       FROM notifications
      WHERE recipient_user_id = ?
        AND (is_read = 0 OR (require_action = 1 AND is_resolved = 0))`,
    [user.user_id],
  );
  return { notifications: rows.map(normalizeNotification), unread_count: Number(countRows[0]?.total || 0) };
};

export const markNotificationRead = async (user, id) => {
  await ensureNotificationSchema();
  const [result] = await db.query(
    `UPDATE notifications SET is_read = 1, read_at = NOW()
      WHERE id = ? AND recipient_user_id = ?`,
    [id, user.user_id],
  );
  return result.affectedRows > 0;
};

export const markAllNotificationsRead = async (user) => {
  await ensureNotificationSchema();
  await db.query(
    "UPDATE notifications SET is_read = 1, read_at = NOW() WHERE recipient_user_id = ? AND is_read = 0",
    [user.user_id],
  );
  return true;
};

export const resolveNotification = async (user, id) => {
  await ensureNotificationSchema();
  const [result] = await db.query(
    `UPDATE notifications
        SET is_resolved = 1, is_read = 1, resolved_at = NOW(), read_at = COALESCE(read_at, NOW())
      WHERE id = ? AND recipient_user_id = ?`,
    [id, user.user_id],
  );
  if (result.affectedRows > 0) {
    writeEvent(user.user_id, "notification:resolved", { id: Number(id) });
  }
  return result.affectedRows > 0;
};
