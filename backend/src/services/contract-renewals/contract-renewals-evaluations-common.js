import { hasPermission } from "../../utils/helper.js";
import {
  EVALUATION_RESULTS,
  MANAGER_EVALUATION_RESULTS,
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
    expertise: "Năng lực chuyên môn",
    work_attitude: "Thái độ làm việc",
    strengths: "Ưu điểm",
    limitations: "Hạn chế",
    general_comment: "Nhận xét chung",
  },
};

export const LEGACY_MANAGER_ITEM_LABELS = {
  ...EVALUATION_ITEM_LABELS.MANAGER,
  task_completion: "Mức độ hoàn thành nhiệm vụ",
  responsibility: "Thái độ làm việc và trách nhiệm",
  role_suitability: "Khả năng tiếp tục đảm nhiệm vị trí",
  department_need: "Nhu cầu nhân sự của bộ phận",
};

export const EVALUATION_ROLE_PERMISSIONS = {
  HR: "HR.CONTRACT_MANAGE",
  MANAGER: "contract_renewal.evaluate",
};

export const canUseEvaluationRole = (user, role) => {
  if (role === "HR") {
    return hasPermission(user?.permissions, EVALUATION_ROLE_PERMISSIONS.HR);
  }
  if (role === "MANAGER") {
    return Boolean(parsePositiveInt(user?.employee_id));
  }
  return false;
};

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
  return {
    clause:
      "COALESCE(cr.manager_employee_id_snapshot, e.manager_id) = ? AND cr.employee_id <> ?",
    params: [managerEmployeeId, managerEmployeeId],
  };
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
  const allowedResults =
    role === "MANAGER" ? MANAGER_EVALUATION_RESULTS : EVALUATION_RESULTS;
  if (!allowedResults.includes(result) && !EVALUATION_RESULTS.includes(result)) {
    throw fail(
      role === "MANAGER"
        ? "Vui lòng chọn đề xuất: Tiếp tục tái ký hoặc Không tiếp tục tái ký."
        : "Kết quả đánh giá không hợp lệ.",
    );
  }

  const labels = EVALUATION_ITEM_LABELS[role];
  const rawItems =
    payload?.items && typeof payload.items === "object" ? payload.items : {};
  const items = {};
  Object.keys(labels).forEach((key) => {
    const value = normalizeText(rawItems[key]);
    if (role === "MANAGER" && !value) {
      throw fail(`Vui lòng nhập ${labels[key].toLowerCase()}.`);
    }
    if (value.length > MAX_EVALUATION_FIELD_LENGTH) {
      throw fail(`${labels[key]} không được vượt quá ${MAX_EVALUATION_FIELD_LENGTH} ký tự.`);
    }
    items[key] = value;
  });

  const note = normalizeText(payload?.note);
  if (!note) {
    throw fail(
      role === "MANAGER"
        ? "Vui lòng nhập lý do đề xuất."
        : "Vui lòng ghi nhận xét đánh giá.",
    );
  }
  if (note.length > MAX_EVALUATION_NOTE_LENGTH) {
    throw fail(`Lý do đề xuất không được vượt quá ${MAX_EVALUATION_NOTE_LENGTH} ký tự.`);
  }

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
  lines.push(`Đề xuất: ${input.result}`);
  lines.push(`Lý do đề xuất: ${input.note}`);
  return lines.join("\n").slice(0, 20000);
};
