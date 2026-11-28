import { hasPermission } from "../../utils/helper.js";
import {
  EVALUATION_RESULTS,
  MAX_EVALUATION_FIELD_LENGTH,
  MAX_EVALUATION_NOTE_LENGTH,
  buildScopeClause,
  fail,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";

export const EVALUATION_ITEM_LABELS = {
  HR: {
    personnel_contract_status: "Tình trạng nhân sự và hợp đồng",
    staffing_need: "Nhu cầu sử dụng nhân viên",
    legal_conditions: "Điều kiện pháp lý của loại hợp đồng dự kiến",
    hr_issues: "Các vấn đề nhân sự cần lưu ý",
  },
  MANAGER: {
    work_result: "Kết quả công việc",
    task_completion: "Mức độ hoàn thành nhiệm vụ",
    expertise: "Năng lực chuyên môn",
    responsibility: "Ý thức và trách nhiệm",
    role_suitability: "Khả năng tiếp tục đảm nhiệm vị trí",
    department_need: "Nhu cầu nhân sự của bộ phận",
  },
};

export const EVALUATION_ROLE_PERMISSIONS = {
  HR: "HR.CONTRACT_MANAGE",
  MANAGER: "contract_renewal.evaluate",
};

export const canUseEvaluationRole = (user, role) =>
  hasPermission(user?.permissions, EVALUATION_ROLE_PERMISSIONS[role]);

export const resolveEvaluationRole = (user) => {
  if (canUseEvaluationRole(user, "HR")) return "HR";
  if (canUseEvaluationRole(user, "MANAGER")) return "MANAGER";
  throw fail("Bạn không có quyền truy cập đánh giá tái ký.", 403);
};

export const buildEvaluationScope = (user, role) => {
  if (role === "HR") return buildScopeClause(user);
  const managerEmployeeId = parsePositiveInt(user?.employee_id);
  if (!managerEmployeeId) {
    throw fail("Tài khoản chưa liên kết hồ sơ nhân sự để xác định quản lý trực tiếp.", 403);
  }
  return { clause: "e.manager_id = ?", params: [managerEmployeeId] };
};

export const parseEvaluationJson = (value) => {
  if (!value) return {};
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
};

export const normalizeEvaluationInput = (payload, role) => {
  const caseId = parsePositiveInt(
    payload?.case_id,
    null,
  );
  if (!caseId) throw fail("Mã hồ sơ đánh giá không hợp lệ.");

  const result = normalizeText(payload?.result);
  if (!EVALUATION_RESULTS.includes(result)) {
    throw fail("Kết quả đánh giá không hợp lệ.");
  }

  const note = normalizeText(payload?.note);
  if (!note) throw fail("Vui lòng ghi nhận xét đánh giá.");
  if (note.length > MAX_EVALUATION_NOTE_LENGTH) {
    throw fail(`Nhận xét đánh giá không được vượt quá ${MAX_EVALUATION_NOTE_LENGTH} ký tự.`);
  }

  const labels = EVALUATION_ITEM_LABELS[role];
  const rawItems =
    payload?.items && typeof payload.items === "object" ? payload.items : {};
  const items = {};
  Object.keys(labels).forEach((key) => {
    const value = normalizeText(rawItems[key]);
    if (value.length > MAX_EVALUATION_FIELD_LENGTH) {
      throw fail(`${labels[key]} không được vượt quá ${MAX_EVALUATION_FIELD_LENGTH} ký tự.`);
    }
    items[key] = value;
  });

  return { caseId, result, note, items };
};

export const buildEvaluationPayload = (role, input) => ({
  evaluation_role: role,
  result: input.result,
  items: input.items,
  note: input.note,
});

export const formatManagerReason = (input) => {
  const lines = Object.entries(EVALUATION_ITEM_LABELS.MANAGER)
    .filter(([key]) => input.items[key])
    .map(([key, label]) => `${label}: ${input.items[key]}`);
  lines.push(`Kết luận: ${input.result}`);
  lines.push(`Nhận xét: ${input.note}`);
  return lines.join("\n").slice(0, 20000);
};
