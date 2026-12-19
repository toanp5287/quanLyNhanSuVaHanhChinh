import { db } from "../../config/database.js";
import { buildEmployeeScope } from "../../utils/helper.js";

export const DEFAULT_PAGE = 1;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;
export const DEFAULT_EXPIRING_WITHIN_DAYS = 90;
export const ALLOWED_CONTRACT_STATUSES = ["ACTIVE", "EXPIRING_SOON"];
export const INTENT_SENT_STAGE_CODE = "STEP_3_INTENT_SENT";
export const INTENT_REQUEST_ACTION_CODE = "STEP_3_INTENT_REQUEST_SENT";
export const INTENT_REQUEST_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_3_INTENT_REQUEST";
export const INTENT_NOTIFICATION_TITLE =
  "THÔNG BÁO XÁC NHẬN NGUYỆN VỌNG TÁI KÝ";
export const INTENT_QUESTION =
  "Bạn có nguyện vọng tiếp tục làm việc tại công ty và tái ký hợp đồng không?";
export const EMPLOYEE_RESPONSE_ACTION_CODE = "STEP_4_INTENT_RESPONSE_RECEIVED";
export const EMPLOYEE_RESPONSE_STAGE_CODE = "STEP_4_EMPLOYEE_RESPONSE";
export const READY_FOR_EVALUATION_STAGE_CODE = "STEP_4_READY_FOR_EVALUATION";
export const EMPLOYEE_RESPONSE_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_4_INTENT_RESPONSE_RECEIVED";
export const EMPLOYEE_RESPONSES = ["Đồng ý", "Không đồng ý"];
export const MAX_INTENT_CONTENT_LENGTH = 5000;
export const MAX_RESPONSE_NOTE_LENGTH = 5000;
export const EVALUATION_STAGE_CODE = "STEP_5_EVALUATION";
export const CONDITION_CONFIRM_STAGE_CODE = "STEP_5B_CONDITION_CONFIRM";
export const CONDITION_DISPUTED_STAGE_CODE = "STEP_5B_CONDITION_DISPUTED";
export const DRAFTING_STAGE_CODE = "STEP_9_DRAFTING";
export const EMPLOYEE_SIGN_STAGE_CODE = "STEP_10_EMPLOYEE_SIGN";
export const HR_REVIEW_SIGNED_STAGE_CODE = "STEP_11_HR_REVIEW_SIGNED";
export const DIRECTOR_SIGN_STAGE_CODE = "STEP_12_DIRECTOR_SIGN";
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
  "Tái ký có điều kiện",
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
    normalized === "Tái ký có điều kiện" ||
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

let normalizeStuckStagesPromise = null;

/**
 * Tự động chuẩn hóa các hồ sơ tái ký đang mở bị lệch stage từ lần sửa trước
 * về đúng stage tương ứng của luồng 5 bước mới (chạy idempotent 1 lần/process).
 */
export const ensureNormalizedRenewalStages = async () => {
  if (!normalizeStuckStagesPromise) {
    normalizeStuckStagesPromise = (async () => {
      try {
        const [rows] = await db.query(
          `SELECT id, current_stage, status, employee_intent, manager_recommendation,
                  manager_evaluated_at, evaluation_snapshot, employee_review_status,
                  approval_status
             FROM contract_renewals
            WHERE is_open = 1
              AND COALESCE(status, '') NOT IN ('COMPLETED', 'NOT_RENEWED', 'REJECTED')`,
        );
        for (const row of rows) {
          const stage = normalizeText(row.current_stage);
          const rec = normalizeText(row.manager_recommendation);
          const intent = normalizeText(row.employee_intent);
          const reviewStatus = normalizeText(row.employee_review_status);
          const approval = normalizeText(row.approval_status).toUpperCase();
          let targetStage = null;

          if (
            rec === "Tái ký có điều kiện" &&
            [
              "STEP_5_EVALUATION",
              "STEP_6_PROPOSAL",
              "STEP_7_CB_REVIEW",
              "STEP_8_APPROVAL",
            ].includes(stage)
          ) {
            let feedbackStatus = "";
            try {
              const snap =
                typeof row.evaluation_snapshot === "object"
                  ? row.evaluation_snapshot
                  : row.evaluation_snapshot
                    ? JSON.parse(row.evaluation_snapshot)
                    : null;
              feedbackStatus = normalizeText(snap?.employee_feedback?.status).toUpperCase();
            } catch {
              feedbackStatus = "";
            }
            if (feedbackStatus === "AGREED") {
              targetStage = DRAFTING_STAGE_CODE;
            } else if (feedbackStatus === "HAS_COMMENT") {
              targetStage = CONDITION_DISPUTED_STAGE_CODE;
            } else {
              targetStage = CONDITION_CONFIRM_STAGE_CODE;
            }
          } else if (
            (rec === "Tiếp tục tái ký" || rec === "Đề xuất tiếp tục sử dụng") &&
            [
              "STEP_5_EVALUATION",
              "STEP_6_PROPOSAL",
              "STEP_7_CB_REVIEW",
              "STEP_8_APPROVAL",
            ].includes(stage)
          ) {
            targetStage = DRAFTING_STAGE_CODE;
          } else if (
            intent === "Đồng ý" &&
            !row.manager_evaluated_at &&
            stage === EMPLOYEE_RESPONSE_STAGE_CODE
          ) {
            targetStage = READY_FOR_EVALUATION_STAGE_CODE;
          } else if (stage === "STEP_10_EMPLOYEE_REVIEW" && reviewStatus === "WAITING") {
            targetStage = EMPLOYEE_SIGN_STAGE_CODE;
          } else if (
            stage === "STEP_11_SIGNING" &&
            reviewStatus === "AGREED" &&
            !["PENDING_APPROVAL", "APPROVED"].includes(approval)
          ) {
            targetStage = HR_REVIEW_SIGNED_STAGE_CODE;
          }

          if (targetStage && targetStage !== stage) {
            await db.query(
              "UPDATE contract_renewals SET current_stage = ? WHERE id = ?",
              [targetStage, row.id],
            );
          }
        }
      } catch (err) {
        if (!isSchemaMissingError(err)) {
          console.warn("ensureNormalizedRenewalStages skipped:", err?.message || err);
        }
      }
    })();
  }
  return normalizeStuckStagesPromise;
};
