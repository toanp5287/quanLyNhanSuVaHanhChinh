import {
  fail,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";

export const DRAFT_STAGE = "STEP_9_DRAFTING";
export const EMPLOYEE_REVIEW_STAGE = "STEP_10_EMPLOYEE_SIGN";
export const HR_REVIEW_SIGNED_STAGE = "STEP_11_HR_REVIEW_SIGNED";
export const DIRECTOR_SIGN_STAGE = "STEP_12_DIRECTOR_SIGN";
export const COMPANY_SIGN_STAGE = "STEP_12_DIRECTOR_SIGN";
export const EMPLOYEE_SIGN_STAGE = "STEP_10_EMPLOYEE_SIGN";

export const DRAFT_ACTION = {
  ASSIGNED: "STEP_9_DRAFT_ASSIGNED",
  ACCEPTED: "STEP_9_DRAFT_ACCEPTED",
  DECLINED: "STEP_9_DRAFT_DECLINED",
  VERSION_SAVED: "STEP_9_DRAFT_VERSION_SAVED",
  SUBMITTED: "STEP_9_DRAFT_SUBMITTED_FOR_REVIEW",
  EMPLOYEE_REVIEWED: "STEP_10_EMPLOYEE_REVIEW_RECORDED",
  SIGNERS_ASSIGNED: "STEP_11_SIGNERS_ASSIGNED",
  SIGNING_READY: "STEP_11_SIGNING_READY",
  SIGNATURE_RECORDED: "STEP_11_SIGNATURE_RECORDED",
  NEW_CONTRACT_CREATED: "STEP_12_NEW_CONTRACT_CREATED",
  CONTRACT_ACTIVATED: "STEP_13_CONTRACT_ACTIVATED",
};

export const DRAFT_NOTIFICATION_TYPE = "CONTRACT_RENEWAL_DRAFT_ACTION";
export const DRAFT_FILE_GROUP_PREFIX = "RENEWAL_DRAFT_";

export const DRAFT_PERMISSIONS = ["HR.CONTRACT_MANAGE"];
export const DRAFTER_PERMISSIONS = [
  "HR.CONTRACT_MANAGE",
  "contract_renewal.review_salary",
];
export const COMPANY_SIGNER_PERMISSIONS = ["HR.CONTRACT_SIGN"];
export const ASSIGNMENT_DECISIONS = ["ACCEPT", "DECLINE"];
export const EMPLOYEE_REVIEW_DECISIONS = ["AGREE", "REQUEST_REVISION"];
export const SIGN_PARTIES = ["COMPANY", "EMPLOYEE"];

export const fileGroupCode = (caseId) =>
  `${DRAFT_FILE_GROUP_PREFIX}${Number(caseId)}`;

export const normalizeDraftCaseId = (value) => {
  const caseId = parsePositiveInt(value, null);
  if (!caseId) throw fail("Mã hồ sơ không hợp lệ.", 400);
  return caseId;
};

export const normalizeDraftDecision = (body, allowed, label) => {
  const decision = normalizeText(body?.decision).toUpperCase();
  if (!allowed.includes(decision)) {
    throw fail(`${label} không hợp lệ.`, 400);
  }
  const reason = normalizeText(body?.reason).slice(0, 5000);
  if (decision !== "ACCEPT" && decision !== "AGREE" && !reason) {
    throw fail("Vui lòng ghi rõ lý do.", 400);
  }
  return { decision, reason };
};

export const requireDraftIdempotency = (body) => {
  const key = normalizeText(body?.idempotency_key).slice(0, 150);
  if (!key) throw fail("Thiếu khóa idempotency cho thao tác ghi.", 400);
  return key;
};

export const requireExpectedUpdate = (body) => {
  const value = normalizeText(body?.expected_updated_at);
  if (!value) throw fail("Thiếu expected_updated_at khi cập nhật.", 400);
  return value;
};

export const assertExpectedUpdate = (row, expected) => {
  if (normalizeText(row.updated_at) !== normalizeText(expected)) {
    throw fail("Hồ sơ đã thay đổi từ lần đọc trước. Vui lòng tải lại.", 409);
  }
};

export const stageForParty = (party) =>
  party === "EMPLOYEE" ? EMPLOYEE_SIGN_STAGE : COMPANY_SIGN_STAGE;

export const partyLabel = (party) =>
  party === "EMPLOYEE" ? "Nhân viên" : "Công ty";

export const draftStatusLabel = (status) =>
  ({
    ASSIGNED: "Đã phân công soạn thảo",
    IN_PROGRESS: "Đang soạn thảo",
    VERSION_SAVED: "Đã lưu phiên bản",
    SUBMITTED_FOR_REVIEW: "Chờ nhân viên xem xét",
    RETURNED_FOR_REVIEW: "Được yêu cầu chỉnh sửa",
    AGREED: "Nhân viên đã đồng ý",
    EMPLOYEE_DECLINED: "Nhân viên từ chối tái ký",
    LOCKED: "Đã khóa nội dung",
  })[status] || "Chưa soạn thảo";

export const signStatusLabel = (status) =>
  ({
    PENDING_ASSIGNMENT: "Chờ phân công ký",
    ASSIGNED: "Đã phân công ký",
    WAITING: "Đang chờ ký",
    SIGNED_COMPANY: "Công ty đã ký",
    SIGNED_EMPLOYEE: "Nhân viên đã ký",
    DECLINED: "Nhân viên đã từ chối ký",
    COMPLETED: "Hoàn tất ký",
  })[status] || "Chưa phân công ký";
