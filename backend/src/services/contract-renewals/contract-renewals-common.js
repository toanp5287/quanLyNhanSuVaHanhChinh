import { db } from "../../config/database.js";
import { buildEmployeeScope } from "../../utils/helper.js";

export const DEFAULT_PAGE = 1;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;
export const DEFAULT_EXPIRING_WITHIN_DAYS = 90;
export const ALLOWED_CONTRACT_STATUSES = ["ACTIVE", "EXPIRING_SOON"];
export const INTENT_REQUEST_ACTION_CODE = "STEP_3_INTENT_REQUEST_SENT";
export const INTENT_REQUEST_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_3_INTENT_REQUEST";
export const INTENT_NOTIFICATION_TITLE =
  "THÔNG BÁO XÁC NHẬN NGUYỆN VỌNG TÁI KÝ";
export const INTENT_QUESTION =
  "Bạn có nguyện vọng tiếp tục làm việc tại công ty và tái ký hợp đồng không?";
export const EMPLOYEE_RESPONSE_ACTION_CODE = "STEP_4_INTENT_RESPONSE_RECEIVED";
export const EMPLOYEE_RESPONSE_STAGE_CODE = "STEP_4_EMPLOYEE_RESPONSE";
export const EMPLOYEE_RESPONSE_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_4_INTENT_RESPONSE_RECEIVED";
export const EMPLOYEE_RESPONSES = ["Đồng ý", "Không đồng ý"];
export const MAX_INTENT_CONTENT_LENGTH = 5000;
export const MAX_RESPONSE_NOTE_LENGTH = 5000;
export const EVALUATION_STAGE_CODE = "STEP_5_EVALUATION";
export const EVALUATION_REQUEST_ACTION_CODE =
  "STEP_5_EVALUATION_REQUEST_SENT";
export const EVALUATION_REQUEST_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_5_EVALUATION_REQUEST";
export const MANAGER_EVALUATION_RESULT_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_5_EVALUATION_RESULT";
export const HR_EVALUATION_ACTION_CODE = "STEP_5_HR_EVALUATION_RECORDED";
export const MANAGER_EVALUATION_ACTION_CODE =
  "STEP_5_MANAGER_EVALUATION_RECORDED";
export const MANAGER_EVALUATION_RESULTS = [
  "Tiếp tục tái ký",
  "Không tiếp tục tái ký",
];
export const EVALUATION_RESULTS = [
  ...MANAGER_EVALUATION_RESULTS,
  "Đề xuất tiếp tục sử dụng",
  "Không đề xuất tiếp tục sử dụng",
  "Yêu cầu bổ sung",
];
export const isContinueEvaluationResult = (value) => {
  const normalized = normalizeText(value);
  return (
    normalized === "Tiếp tục tái ký" ||
    normalized === "Đề xuất tiếp tục sử dụng"
  );
};
export const isStopEvaluationResult = (value) => {
  const normalized = normalizeText(value);
  return (
    normalized === "Không tiếp tục tái ký" ||
    normalized === "Không đề xuất tiếp tục sử dụng"
  );
};
export const NO_RENEWAL_ACTION_CODE = "STEP_5_NO_RENEWAL_CONFIRMED";
export const MAX_EVALUATION_FIELD_LENGTH = 2000;
export const MAX_EVALUATION_NOTE_LENGTH = 5000;

export const fail = (message, status = 400, details = {}) =>
  Object.assign(new Error(message), { status, ...details });

export const isSchemaMissingError = (error) =>
  error?.code === "ER_NO_SUCH_TABLE" ||
  error?.code === "ER_BAD_FIELD_ERROR" ||
  /doesn't exist|unknown column/i.test(String(error?.message || ""));

export const normalizeText = (value) => String(value ?? "").trim();

export const isFixedTermSql = (alias = "") => {
  const p = alias ? `${alias}.` : "";
  return `(${p}contract_type = 'FIXED_TERM' OR LOWER(${p}contract_type) LIKE 'xác định thời hạn%')`;
};

export const deriveDisplayStatus = (days, windowDays) => {
  if (!Number.isFinite(days)) return "ACTIVE";
  if (days < 0) return "EXPIRED";
  return days <= windowDays ? "EXPIRING_SOON" : "ACTIVE";
};

export const parsePositiveInt = (value, fallback = null) => {
  if (value === undefined || value === null || value === "") return fallback;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
};

export const parseNonNegativeInt = (value, fallback = null) => {
  if (value === undefined || value === null || value === "") return fallback;
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : fallback;
};

export const isIndefiniteContractType = (contractType) =>
  normalizeText(contractType).toLowerCase().includes("không xác định");

const HR_RENEWAL_ROLES = new Set(["HR_ADMIN", "CB_PAYROLL", "SUPER_ADMIN"]);

export const isHrRenewalRole = (user) =>
  HR_RENEWAL_ROLES.has(String(user?.role_id || "").trim().toUpperCase());

export const buildScopeClause = (user) => {
  if (isHrRenewalRole(user)) return { clause: "1 = 1", params: [] };
  const scope = buildEmployeeScope(user);
  return {
    clause: scope.clause ? scope.clause.replace(/^WHERE\s+/i, "") : "1 = 1",
    params: [...scope.params],
  };
};

export const normalizeResponseDueAt = (value) => {
  const raw = normalizeText(value);
  if (!raw) return null;
  const dateTime = raw.includes("T") ? raw.replace("T", " ") : raw;
  const normalized = dateTime.length === 16 ? `${dateTime}:00` : dateTime;
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(normalized)) {
    throw fail("Thời hạn phản hồi không hợp lệ");
  }
  const [datePart, timePart] = normalized.split(" ");
  const [year, month, day] = datePart.split("-").map(Number);
  const [hour, minute, second] = timePart.split(":").map(Number);
  const parsed = new Date(year, month - 1, day, hour, minute, second);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day ||
    parsed.getHours() !== hour ||
    parsed.getMinutes() !== minute ||
    parsed.getSeconds() !== second
  ) {
    throw fail("Thời hạn phản hồi không hợp lệ");
  }
  return normalized;
};

export const runInTransaction = async (operation) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};
