import {
  batchUpdateRbac,
  cloneRole,
  deleteRole,
  getPermissionMatrix,
  getRbacAuditLogs,
  updateRolePermissions,
  updateRoleScope,
} from "../../services/permissions/permissions.service.js";
import {
  batchUpdateRbacSchema,
  cloneRoleSchema,
  updateRolePermissionsSchema,
  updateRoleScopeSchema,
  validationMessage,
} from "../../validators/rbac.validator.js";

const sendError = (res, error, label) => {
  const status = Number(error?.status) || 500;
  if (status < 500) {
    return res.status(status).json({
      success: false,
      message: error?.message || "Yêu cầu không hợp lệ",
      code: error?.code || null,
    });
  }

  console.error(label, error);
  return res.status(500).json({
    success: false,
    message: "Không thể hoàn tất yêu cầu",
  });
};

export const getMatrix = async (req, res) => {
  try {
    const data = await getPermissionMatrix();
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return sendError(res, error, "Lỗi tải ma trận phân quyền:");
  }
};

export const updateRole = async (req, res) => {
  const parsed = updateRolePermissionsSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: validationMessage(parsed.error),
      code: "VALIDATION_ERROR",
    });
  }

  try {
    const data = await updateRolePermissions(
      req.params.roleId,
      parsed.data.permission_ids,
      req.user?.user_id || null,
    );
    return res.status(200).json({
      success: true,
      message: "Cập nhật phân quyền thành công",
      data,
    });
  } catch (error) {
    return sendError(res, error, "Lỗi cập nhật phân quyền:");
  }
};

export const updateRolePermissionsHandler = updateRole;

export const updateRoleScopeHandler = async (req, res) => {
  const parsed = updateRoleScopeSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: validationMessage(parsed.error),
      code: "VALIDATION_ERROR",
    });
  }

  try {
    const data = await updateRoleScope(
      req.params.roleId,
      parsed.data.data_scope,
      req.user?.user_id || null,
    );
    return res.status(200).json({
      success: true,
      message: "Cập nhật phạm vi dữ liệu thành công",
      data,
    });
  } catch (error) {
    return sendError(res, error, "Lỗi cập nhật phạm vi dữ liệu:");
  }
};

export const batchUpdateHandler = async (req, res) => {
  const parsed = batchUpdateRbacSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: validationMessage(parsed.error),
      code: "VALIDATION_ERROR",
    });
  }

  try {
    const data = await batchUpdateRbac(
      parsed.data.updates,
      req.user?.user_id || null,
    );
    return res.status(200).json({
      success: true,
      message: "Đã lưu toàn bộ thay đổi phân quyền",
      data,
    });
  } catch (error) {
    return sendError(res, error, "Lỗi lưu hàng loạt phân quyền:");
  }
};

export const cloneRoleHandler = async (req, res) => {
  const parsed = cloneRoleSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: validationMessage(parsed.error),
      code: "VALIDATION_ERROR",
    });
  }

  try {
    const data = await cloneRole(parsed.data, req.user?.user_id || null);
    return res.status(201).json({
      success: true,
      message: `Đã nhân bản vai trò ${data.name}`,
      data,
    });
  } catch (error) {
    return sendError(res, error, "Lỗi nhân bản vai trò:");
  }
};

export const deleteRoleHandler = async (req, res) => {
  try {
    const data = await deleteRole(req.params.roleId, req.user?.user_id || null);
    return res.status(200).json({
      success: true,
      message: "Đã xóa vai trò",
      data,
    });
  } catch (error) {
    return sendError(res, error, "Lỗi xóa vai trò:");
  }
};

export const getAuditLogsHandler = async (req, res) => {
  try {
    const logs = await getRbacAuditLogs({
      limit: req.query?.limit,
      roleId: req.query?.role_id || "",
    });
    return res.status(200).json({ success: true, data: logs });
  } catch (error) {
    return sendError(res, error, "Lỗi tải lịch sử phân quyền:");
  }
};
