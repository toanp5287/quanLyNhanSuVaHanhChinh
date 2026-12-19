import { hasAnyPermission } from "../../utils/helper.js";
import { fail, normalizeText } from "./contract-renewals-common.js";
import {
  DRAFT_PERMISSIONS,
  assertExpectedUpdate,
  normalizeDraftCaseId,
  requireDraftIdempotency,
  requireExpectedUpdate,
} from "./contract-renewals-draft-common.js";

export const prepareDraftInput = (body) => ({
  caseId: normalizeDraftCaseId(body?.case_id),
  key: requireDraftIdempotency(body),
  expected: requireExpectedUpdate(body),
});

export const assertDraftHrActor = (user) => {
  if (!hasAnyPermission(user?.permissions, DRAFT_PERMISSIONS)) {
    throw fail("Bạn không có quyền thực hiện bước soạn thảo hợp đồng.", 403);
  }
};

export const assertDraftEditable = (row) => {
  if (normalizeText(row.completion_status) === "COMPLETED") {
    throw fail("Hồ sơ tái ký này đã hoàn tất.", 409);
  }
  const status = normalizeText(row.draft_status);
  if (
    status &&
    ![
      "PENDING_ASSIGNMENT",
      "ASSIGNED",
      "IN_PROGRESS",
      "VERSION_SAVED",
      "RETURNED_FOR_REVIEW",
    ].includes(status)
  ) {
    throw fail("Hồ sơ không ở trạng thái cho phép soạn thảo.", 409);
  }
  if (normalizeText(row.employee_review_status) === "AGREED") {
    throw fail("Nhân viên đã đồng ý; không được sửa nội dung đã gửi xem xét.", 409);
  }
};

export { assertExpectedUpdate };
