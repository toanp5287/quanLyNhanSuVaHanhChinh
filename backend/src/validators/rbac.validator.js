import { z } from "zod";

const dataScopeEnum = z.enum(["ALL", "DEPARTMENT", "SELF"]);

export const updateRolePermissionsSchema = z.object({
  permission_ids: z
    .array(z.string().trim().min(1).max(20))
    .default([])
    .transform((ids) => [...new Set(ids)]),
});

export const updateRoleScopeSchema = z.object({
  data_scope: dataScopeEnum,
});

export const batchUpdateRbacSchema = z.object({
  updates: z
    .array(
      z.object({
        role_id: z.string().trim().min(1).max(30),
        permission_ids: z
          .array(z.string().trim().min(1).max(20))
          .optional()
          .transform((ids) => (ids ? [...new Set(ids)] : undefined)),
        data_scope: dataScopeEnum.optional(),
      }),
    )
    .min(1, "Danh sách cập nhật không được rỗng"),
});

export const cloneRoleSchema = z.object({
  source_role_id: z.string().trim().min(1, "Vui lòng chọn vai trò nguồn").max(30),
  new_role_id: z
    .string()
    .trim()
    .min(2, "Mã vai trò mới phải từ 2 ký tự trở lên")
    .max(30, "Mã vai trò mới tối đa 30 ký tự")
    .regex(/^[A-Za-z0-9_]+$/, "Mã vai trò chỉ gồm chữ cái, số và dấu gạch dưới")
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2, "Tên vai trò phải từ 2 ký tự trở lên").max(100),
  description: z.string().trim().max(500).optional().default(""),
  data_scope: dataScopeEnum.optional(),
});

export const validationMessage = (error) =>
  error?.issues?.[0]?.message || "Dữ liệu không hợp lệ";
