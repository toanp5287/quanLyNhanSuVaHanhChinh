import { db } from "../../config/database.js";
import { broadcastRbacUpdated } from "../notifications/notification.service.js";

const ROLE_ORDER = [
  "SUPER_ADMIN",
  "DIRECTOR",
  "HR_ADMIN",
  "MANAGER",
  "CB_PAYROLL",
  "OFFICE_ADMIN",
  "EMPLOYEE",
];

const SYSTEM_ROLES = new Set(ROLE_ORDER);

const MODULE_LABELS = {
  M00_SYSTEM: "Hệ thống & Tài khoản",
  M01_HR: "Hồ sơ & Hợp đồng",
  M02_ATTENDANCE: "Chấm công & Giải trình",
  M03_LEAVE: "Nghỉ phép",
  M04_INSURANCE: "Bảo hiểm & Chế độ",
  M05_P3_SALARY: "Lương hiệu quả P3",
  M06_PAYROLL: "Tiền lương & Thuế",
  M07_RECRUIT: "Tuyển dụng & Onboard",
  M08_TRAINING: "Đào tạo",
  M09_EVAL: "Đánh giá nhân viên",
  M10_ASSET: "Trang thiết bị & Tài sản",
  M11_ESS: "Không gian cá nhân (ESS)",
  M12_BI: "Báo cáo quản trị (BI)",
};

const serviceError = (message, status = 400, code = null) =>
  Object.assign(new Error(message), { status, code });

const normalizeModuleCode = (moduleCode) => {
  const code = String(moduleCode || "").trim();
  if (code === "HR") return "M01_HR";
  return code;
};

const moduleLabel = (moduleCode) => MODULE_LABELS[moduleCode] || moduleCode || "Khác";

const isEssPermission = (permission) => {
  if (permission?.is_ess != null) return Boolean(Number(permission.is_ess));
  const code = String(permission?.permission_code || "");
  const mod = String(permission?.module_code || "");
  return (
    mod === "M11_ESS" ||
    code.startsWith("ESS.") ||
    code === "PAY.VIEW_OWN_PAYSLIP" ||
    code === "ATT.LATE_EXPLAIN_SELF"
  );
};

const sortRoles = (roles) =>
  roles.sort((a, b) => {
    const indexA = ROLE_ORDER.indexOf(a.id);
    const indexB = ROLE_ORDER.indexOf(b.id);

    if (indexA === -1 && indexB === -1) return String(a.name).localeCompare(String(b.name));
    if (indexA === -1) return 1;
    if (indexB === -1) return -1;
    return indexA - indexB;
  });

let schemaEnsured = false;

const ensureColumn = async (connection, table, column, definition) => {
  const [rows] = await connection.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column],
  );
  if (!rows.length) {
    await connection.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
};

export const ensureRbacSchema = async (connection = db) => {
  if (schemaEnsured && connection === db) return;
  try {
    await ensureColumn(connection, "permissions", "is_ess", "TINYINT(1) NOT NULL DEFAULT 0 AFTER action");
    await ensureColumn(connection, "roles", "is_system", "TINYINT(1) NOT NULL DEFAULT 0 AFTER description");
    await ensureColumn(connection, "roles", "perm_version", "INT NOT NULL DEFAULT 1 AFTER is_system");

    await connection.query(
      `CREATE TABLE IF NOT EXISTS rbac_audit_logs (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        actor_id INT NULL,
        target_role_id VARCHAR(30) NOT NULL,
        action VARCHAR(50) NOT NULL,
        before_json LONGTEXT NULL,
        after_json LONGTEXT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_rbac_audit_role (target_role_id, created_at),
        KEY idx_rbac_audit_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );

    await connection.query(
      `UPDATE roles SET is_system = 1 WHERE id IN (${ROLE_ORDER.map(() => "?").join(", ")})`,
      ROLE_ORDER,
    );
    await connection.query(
      `UPDATE permissions SET is_ess = 1
        WHERE module_code = 'M11_ESS'
           OR permission_code LIKE 'ESS.%'
           OR permission_code IN ('PAY.VIEW_OWN_PAYSLIP', 'ATT.LATE_EXPLAIN_SELF')`,
    );
    if (connection === db) schemaEnsured = true;
  } catch (error) {
    console.warn("Không thể tự kiểm tra schema RBAC:", error.message);
  }
};

const ensureRole = async (connection, roleId) => {
  const [rows] = await connection.query(
    "SELECT id, name, data_scope, description, is_system, perm_version FROM roles WHERE id = ? LIMIT 1",
    [roleId],
  );
  if (!rows.length) throw serviceError("Không tìm thấy vai trò", 404, "ROLE_NOT_FOUND");
  return rows[0];
};

const loadRolePermissionIds = async (connection, roleId) => {
  const [rows] = await connection.query(
    "SELECT permission_id FROM role_permissions WHERE role_id = ? ORDER BY permission_id ASC",
    [roleId],
  );
  return rows.map((row) => row.permission_id);
};

const writeAuditLog = async (connection, { actorId, targetRoleId, action, before, after }) => {
  await connection.query(
    `INSERT INTO rbac_audit_logs (actor_id, target_role_id, action, before_json, after_json)
     VALUES (?, ?, ?, ?, ?)`,
    [
      actorId ?? null,
      targetRoleId,
      action,
      before != null ? JSON.stringify(before) : null,
      after != null ? JSON.stringify(after) : null,
    ],
  );
};

const validatePermissionIds = async (connection, ids) => {
  if (!ids.length) return;
  const placeholders = ids.map(() => "?").join(", ");
  const [validRows] = await connection.query(
    `SELECT id FROM permissions WHERE id IN (${placeholders})`,
    ids,
  );
  if (validRows.length !== ids.length) {
    throw serviceError("Có quyền không tồn tại trong hệ thống", 400, "INVALID_PERMISSION_ID");
  }
};

export const getPermissionMatrix = async () => {
  await ensureRbacSchema();

  const [roleRows] = await db.query(
    `SELECT r.id, r.name, r.data_scope, r.description,
            COALESCE(r.is_system, 0) AS is_system,
            COALESCE(r.perm_version, 1) AS perm_version,
            (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id AND u.is_active = 1) AS user_count
       FROM roles r`,
  );

  const [permissionRows] = await db.query(
    `SELECT id, module_code, permission_code, name, action, COALESCE(is_ess, 0) AS is_ess
       FROM permissions
      ORDER BY module_code ASC, id ASC`,
  );

  const [mappingRows] = await db.query(
    `SELECT role_id, permission_id FROM role_permissions`,
  );

  const matrix = {};
  roleRows.forEach((role) => {
    matrix[role.id] = [];
  });

  mappingRows.forEach((row) => {
    if (matrix[row.role_id]) matrix[row.role_id].push(row.permission_id);
  });

  const permissions = permissionRows.map((permission) => ({
    ...permission,
    module_code: normalizeModuleCode(permission.module_code),
    is_ess: isEssPermission(permission),
  }));

  const modulesMap = new Map();
  permissions.forEach((permission) => {
    if (!modulesMap.has(permission.module_code)) {
      modulesMap.set(permission.module_code, []);
    }
    modulesMap.get(permission.module_code).push(permission);
  });

  const modules = Array.from(modulesMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([moduleCode, items]) => ({
      module_code: moduleCode,
      module_label: moduleLabel(moduleCode),
      is_ess: moduleCode === "M11_ESS",
      permissions: items,
    }));

  const roles = sortRoles(
    roleRows.map((role) => ({
      id: role.id,
      name: role.name,
      data_scope: role.data_scope,
      description: role.description,
      is_system: Boolean(Number(role.is_system)) || SYSTEM_ROLES.has(role.id),
      perm_version: Number(role.perm_version || 1),
      user_count: Number(role.user_count || 0),
      is_locked: role.id === "SUPER_ADMIN",
      permission_ids: matrix[role.id] || [],
    })),
  );

  return {
    roles,
    modules,
    matrix,
    permissions,
    totals: {
      roles: roles.length,
      permissions: permissions.length,
      assignments: mappingRows.length,
    },
  };
};

export const updateRolePermissions = async (roleId, permissionIds, actorId = null) => {
  if (roleId === "SUPER_ADMIN") {
    throw serviceError("Không thể chỉnh sửa quyền của SUPER_ADMIN", 403, "SUPER_ADMIN_LOCKED");
  }

  await ensureRbacSchema();
  const connection = await db.getConnection();
  let transactionStarted = false;

  try {
    const role = await ensureRole(connection, roleId);
    const ids = [...new Set((Array.isArray(permissionIds) ? permissionIds : []).map(String).filter(Boolean))];
    await validatePermissionIds(connection, ids);

    const beforePerms = await loadRolePermissionIds(connection, roleId);

    await connection.beginTransaction();
    transactionStarted = true;
    await connection.query("DELETE FROM role_permissions WHERE role_id = ?", [roleId]);

    if (ids.length) {
      const values = ids.map((permissionId) => [roleId, permissionId]);
      await connection.query(
        "INSERT INTO role_permissions (role_id, permission_id) VALUES ?",
        [values],
      );
    }

    await connection.query(
      "UPDATE roles SET perm_version = COALESCE(perm_version, 1) + 1 WHERE id = ?",
      [roleId],
    );

    await writeAuditLog(connection, {
      actorId,
      targetRoleId: roleId,
      action: "UPDATE_PERMISSIONS",
      before: { data_scope: role.data_scope, permission_ids: beforePerms },
      after: { data_scope: role.data_scope, permission_ids: ids },
    });

    await connection.commit();
    broadcastRbacUpdated({ roles: [roleId], action: "UPDATE_PERMISSIONS" });
    return { role_id: roleId, permission_ids: ids };
  } catch (error) {
    if (transactionStarted) await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
};

export const updateRoleScope = async (roleId, dataScope, actorId = null) => {
  if (roleId === "SUPER_ADMIN") {
    throw serviceError("Không thể chỉnh sửa phạm vi của SUPER_ADMIN", 403, "SUPER_ADMIN_LOCKED");
  }

  await ensureRbacSchema();
  const connection = await db.getConnection();
  let transactionStarted = false;

  try {
    const role = await ensureRole(connection, roleId);
    await connection.beginTransaction();
    transactionStarted = true;

    await connection.query(
      "UPDATE roles SET data_scope = ?, perm_version = COALESCE(perm_version, 1) + 1 WHERE id = ?",
      [dataScope, roleId],
    );

    await writeAuditLog(connection, {
      actorId,
      targetRoleId: roleId,
      action: "UPDATE_SCOPE",
      before: { data_scope: role.data_scope },
      after: { data_scope: dataScope },
    });

    await connection.commit();
    broadcastRbacUpdated({ roles: [roleId], action: "UPDATE_SCOPE" });
    return { role_id: roleId, data_scope: dataScope };
  } catch (error) {
    if (transactionStarted) await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
};

export const batchUpdateRbac = async (updates = [], actorId = null) => {
  await ensureRbacSchema();
  const connection = await db.getConnection();
  let transactionStarted = false;

  try {
    for (const item of updates) {
      if (item.role_id === "SUPER_ADMIN") {
        throw serviceError("Không thể chỉnh sửa vai trò SUPER_ADMIN", 403, "SUPER_ADMIN_LOCKED");
      }
      await ensureRole(connection, item.role_id);
      if (Array.isArray(item.permission_ids)) {
        await validatePermissionIds(connection, item.permission_ids);
      }
    }

    await connection.beginTransaction();
    transactionStarted = true;

    const updatedRoles = [];

    for (const item of updates) {
      const role = await ensureRole(connection, item.role_id);
      const beforePerms = await loadRolePermissionIds(connection, item.role_id);
      const nextPerms = Array.isArray(item.permission_ids) ? item.permission_ids : beforePerms;
      const nextScope = item.data_scope || role.data_scope;

      if (Array.isArray(item.permission_ids)) {
        await connection.query("DELETE FROM role_permissions WHERE role_id = ?", [item.role_id]);
        if (nextPerms.length) {
          const values = nextPerms.map((permissionId) => [item.role_id, permissionId]);
          await connection.query(
            "INSERT INTO role_permissions (role_id, permission_id) VALUES ?",
            [values],
          );
        }
      }

      await connection.query(
        "UPDATE roles SET data_scope = ?, perm_version = COALESCE(perm_version, 1) + 1 WHERE id = ?",
        [nextScope, item.role_id],
      );

      await writeAuditLog(connection, {
        actorId,
        targetRoleId: item.role_id,
        action: "BATCH_UPDATE",
        before: { data_scope: role.data_scope, permission_ids: beforePerms },
        after: { data_scope: nextScope, permission_ids: nextPerms },
      });

      updatedRoles.push({
        role_id: item.role_id,
        data_scope: nextScope,
        permission_ids: nextPerms,
      });
    }

    await connection.commit();
    broadcastRbacUpdated({
      roles: updatedRoles.map((r) => r.role_id),
      action: "BATCH_UPDATE",
    });
    return { updated: updatedRoles };
  } catch (error) {
    if (transactionStarted) await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
};

export const cloneRole = async (payload, actorId = null) => {
  await ensureRbacSchema();
  const connection = await db.getConnection();
  let transactionStarted = false;

  try {
    const sourceRole = await ensureRole(connection, payload.source_role_id);
    const [existing] = await connection.query("SELECT id FROM roles WHERE id = ? LIMIT 1", [
      payload.new_role_id,
    ]);
    if (existing.length) {
      throw serviceError("Mã vai trò mới đã tồn tại", 409, "ROLE_ALREADY_EXISTS");
    }

    const sourcePerms = await loadRolePermissionIds(connection, sourceRole.id);
    const nextScope = payload.data_scope || sourceRole.data_scope || "SELF";

    await connection.beginTransaction();
    transactionStarted = true;

    await connection.query(
      `INSERT INTO roles (id, name, data_scope, description, is_system, perm_version)
       VALUES (?, ?, ?, ?, 0, 1)`,
      [payload.new_role_id, payload.name, nextScope, payload.description || ""],
    );

    if (sourcePerms.length) {
      const values = sourcePerms.map((permissionId) => [payload.new_role_id, permissionId]);
      await connection.query(
        "INSERT INTO role_permissions (role_id, permission_id) VALUES ?",
        [values],
      );
    }

    await writeAuditLog(connection, {
      actorId,
      targetRoleId: payload.new_role_id,
      action: "CLONE_ROLE",
      before: { source_role_id: sourceRole.id },
      after: {
        role_id: payload.new_role_id,
        name: payload.name,
        data_scope: nextScope,
        permission_ids: sourcePerms,
      },
    });

    await connection.commit();
    broadcastRbacUpdated({ roles: [payload.new_role_id], action: "CLONE_ROLE" });
    return {
      id: payload.new_role_id,
      name: payload.name,
      data_scope: nextScope,
      description: payload.description || "",
      permission_ids: sourcePerms,
    };
  } catch (error) {
    if (transactionStarted) await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
};

export const deleteRole = async (roleId, actorId = null) => {
  await ensureRbacSchema();
  const connection = await db.getConnection();
  let transactionStarted = false;

  try {
    const role = await ensureRole(connection, roleId);
    if (Boolean(Number(role.is_system)) || SYSTEM_ROLES.has(role.id)) {
      throw serviceError("Không thể xóa vai trò hệ thống mặc định", 403, "SYSTEM_ROLE_LOCKED");
    }

    const [users] = await connection.query(
      "SELECT COUNT(*) AS total FROM users WHERE role_id = ?",
      [roleId],
    );
    if (Number(users[0]?.total || 0) > 0) {
      throw serviceError(
        "Không thể xóa vai trò đang có nhân viên sử dụng",
        409,
        "ROLE_IN_USE",
      );
    }

    const beforePerms = await loadRolePermissionIds(connection, roleId);

    await connection.beginTransaction();
    transactionStarted = true;
    await connection.query("DELETE FROM role_permissions WHERE role_id = ?", [roleId]);
    await connection.query("DELETE FROM roles WHERE id = ?", [roleId]);

    await writeAuditLog(connection, {
      actorId,
      targetRoleId: roleId,
      action: "DELETE_ROLE",
      before: { name: role.name, data_scope: role.data_scope, permission_ids: beforePerms },
      after: null,
    });

    await connection.commit();
    broadcastRbacUpdated({ roles: [roleId], action: "DELETE_ROLE" });
    return { role_id: roleId };
  } catch (error) {
    if (transactionStarted) await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
};

const safeJsonParse = (value) => {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

export const getRbacAuditLogs = async ({ limit = 50, roleId = "" } = {}) => {
  await ensureRbacSchema();
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const params = [];
  let where = "";
  if (roleId) {
    where = "WHERE l.target_role_id = ?";
    params.push(roleId);
  }
  params.push(safeLimit);

  const [rows] = await db.query(
    `SELECT l.id, l.actor_id, l.target_role_id, l.action, l.before_json, l.after_json, l.created_at,
            u.username AS actor_username,
            e.full_name AS actor_name,
            r.name AS target_role_name
       FROM rbac_audit_logs l
       LEFT JOIN users u ON u.id = l.actor_id
       LEFT JOIN employees e ON e.id = u.employee_id
       LEFT JOIN roles r ON r.id = l.target_role_id
      ${where}
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT ?`,
    params,
  );

  return rows.map((row) => ({
    id: row.id,
    actor_id: row.actor_id,
    actor_name: row.actor_name || row.actor_username || "Hệ thống",
    target_role_id: row.target_role_id,
    target_role_name: row.target_role_name || row.target_role_id,
    action: row.action,
    before: safeJsonParse(row.before_json),
    after: safeJsonParse(row.after_json),
    created_at: row.created_at,
  }));
};
