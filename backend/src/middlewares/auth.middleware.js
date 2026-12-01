import jwt from "jsonwebtoken";
import { db } from "../config/database.js";
import { hasAnyPermission, hasPermission } from "../utils/helper.js";
import { loginIpGuard } from "./deviceSecurity.middleware.js";

const normalizeRoleId = (value) => String(value || "").trim().toUpperCase();

const extractBearerToken = (req) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim() || null;
  }
  return null;
};

const extractStreamToken = (req) =>
  extractBearerToken(req) || (req.query?.token ? String(req.query.token) : null);

const reloadAuthClaims = async (req) => {
  const userId = Number(req.user?.user_id ?? req.user?.id);
  if (!Number.isInteger(userId) || userId <= 0) return;

  const [rows] = await db.query(
    `SELECT u.id AS user_id, u.employee_id, u.role_id, u.is_active,
            CASE WHEN u.role_id = 'SUPER_ADMIN' THEN 'ALL'
                 ELSE COALESCE(e.data_scope, r.data_scope) END AS data_scope
     FROM users u
     LEFT JOIN employees e ON e.id = u.employee_id
     LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.id = ? LIMIT 1`,
    [userId],
  );
  const row = rows[0];
  if (!row || Number(row.is_active) !== 1) {
    throw Object.assign(new Error("Tài khoản không còn hoạt động"), {
      code: "AUTH_USER_INACTIVE",
    });
  }

  const [permissionRows] = await db.query(
    `SELECT p.permission_code
     FROM role_permissions rp
     INNER JOIN permissions p ON p.id = rp.permission_id
     WHERE rp.role_id = ?
     ORDER BY p.id`,
    [row.role_id],
  );

  req.user = {
    ...req.user,
    user_id: Number(row.user_id),
    employee_id: row.employee_id ? Number(row.employee_id) : null,
    role_id: row.role_id,
    data_scope: row.data_scope,
    permissions: permissionRows.map((permission) => permission.permission_code),
  };
};

const authorizeRequest = async (
  req,
  res,
  next,
  { allowQueryToken = false } = {},
) => {
  try {
    const token = allowQueryToken
      ? extractStreamToken(req)
      : extractBearerToken(req);

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Bạn chưa đăng nhập",
      });
    }

    req.user = jwt.verify(token, process.env.JWT_SECRET);
    if (req.path === "/logout" || req.originalUrl?.includes("/auth/logout")) {
      return next();
    }
    await reloadAuthClaims(req);
    return loginIpGuard(req, res, next);
  } catch (error) {
    if (error.code === "AUTH_USER_INACTIVE") {
      return res.status(401).json({
        success: false,
        message: "Tài khoản không còn hoạt động",
      });
    }
    return res.status(401).json({
      success: false,
      message:
        error.name === "TokenExpiredError"
          ? "Token đã hết hạn, vui lòng đăng nhập lại"
          : "Token không hợp lệ",
    });
  }
};

export const verifyToken = (req, res, next) => authorizeRequest(req, res, next);

export const verifyStreamToken = (req, res, next) =>
  authorizeRequest(req, res, next, { allowQueryToken: true });

export const requireRole = (roleId) => {
  const expected = normalizeRoleId(roleId);
  return (req, res, next) => {
    const current = normalizeRoleId(req.user?.role_id || req.user?.role);
    if (current !== expected) {
      return res.status(403).json({
        success: false,
        message: "Bạn không có quyền thực hiện chức năng này",
      });
    }

    next();
  };
};

export const requireAdmin = requireRole("SUPER_ADMIN");

export const requirePermission = (permissionCode) => {
  return (req, res, next) => {
    if (!hasPermission(req.user?.permissions, permissionCode)) {
      return res.status(403).json({
        success: false,
        message: "Bạn không có quyền thực hiện chức năng này",
      });
    }

    next();
  };
};

const HR_RENEWAL_ROLES = new Set(["HR_ADMIN", "CB_PAYROLL", "SUPER_ADMIN"]);

export const requireHrRenewalRole = (req, res, next) => {
  const user = req.user || {};
  if (
    !HR_RENEWAL_ROLES.has(user.role_id) ||
    !hasPermission(user.permissions, "HR.CONTRACT_MANAGE")
  ) {
    return res.status(403).json({
      success: false,
      message: "Bạn không có quyền thao tác tái ký hợp đồng",
    });
  }
  return next();
};

export const requireHrOrManagerRenewalRole = (req, res, next) => {
  const user = req.user || {};
  const isHr =
    HR_RENEWAL_ROLES.has(user.role_id) &&
    hasPermission(user.permissions, "HR.CONTRACT_MANAGE");
  if (isHr || hasPermission(user.permissions, "contract_renewal.evaluate")) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: "Bạn không có quyền xem đánh giá tái ký hợp đồng",
  });
};

export const requireAnyPermission = (permissionCodes = []) => {
  return (req, res, next) => {
    if (!hasAnyPermission(req.user?.permissions, permissionCodes)) {
      return res.status(403).json({
        success: false,
        message: "Bạn không có quyền thực hiện chức năng này",
      });
    }

    next();
  };
};

const normalizeIp = (ip) => {
  if (!ip) return "";
  return String(ip)
    .replace(/^::ffff:/, "")
    .trim();
};

let missingDeviceWarningLogged = false;

export const requireAllowedAttendanceDevice = (req, res, next) => {
  const configured = String(process.env.ALLOWED_DEVICE_ID || "")
    .trim()
    .toLowerCase();
  if (!configured) {
    if (!missingDeviceWarningLogged) {
      console.warn("ALLOWED_DEVICE_ID chưa được cấu hình: kiểm tra thiết bị chấm công đang bị bỏ qua.");
      missingDeviceWarningLogged = true;
    }
    return next();
  }
  const supplied = String(
    req.headers["x-device-id"] || req.body?.device_id || "",
  )
    .trim()
    .toLowerCase();
  if (supplied && supplied === configured) return next();
  return res.status(403).json({
    success: false,
    message: "Chỉ máy chấm công đã đăng ký mới được vào ca hoặc tan ca.",
  });
};

export const requireAllowedAttendanceIp = (req, res, next) => {
  if (
    String(process.env.STRICT_ATTENDANCE_LOCK || "").toLowerCase() !== "true"
  ) {
    return next();
  }

  const allowed = String(process.env.ALLOWED_ATTENDANCE_IPS || "")
    .split(",")
    .map((value) => normalizeIp(value))
    .filter(Boolean);

  if (!allowed.length) return next();

  const clientIp = normalizeIp(req.ip || req.socket?.remoteAddress || "");

  if (allowed.includes(clientIp)) return next();

  return res.status(403).json({
    success: false,
    message: "IP máy không được phép chấm công.",
  });
};
