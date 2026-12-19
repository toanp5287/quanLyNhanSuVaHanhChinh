import {
  ALLOWED_CONTRACT_STATUSES,
  DEFAULT_EXPIRING_WITHIN_DAYS,
  DEFAULT_LIMIT,
  DEFAULT_PAGE,
  MAX_INTENT_CONTENT_LENGTH,
  MAX_LIMIT,
  fail,
  normalizeResponseDueAt,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";

export const validateIntentRequestInput = (body = {}) => {
  const caseId = parsePositiveInt(body.case_id);
  if (!caseId) throw fail("Hồ sơ tái ký không hợp lệ");
  const contractId = parsePositiveInt(body.contract_id);
  if (!contractId) throw fail("Hợp đồng không hợp lệ");

  const requestContent = normalizeText(body.request_content);
  if (!requestContent) throw fail("Nội dung yêu cầu không được để trống");
  if (requestContent.length > MAX_INTENT_CONTENT_LENGTH) {
    throw fail(
      `Nội dung yêu cầu không được vượt quá ${MAX_INTENT_CONTENT_LENGTH} ký tự`,
    );
  }

  const responseDueAt = normalizeResponseDueAt(body.response_due_at);
  if (!responseDueAt) throw fail("Vui lòng chọn hạn phản hồi");

  return {
    caseId,
    contractId,
    requestContent,
    responseDueAt,
  };
};

export const validateCandidateFilters = (query = {}) => {
  const keyword = normalizeText(query.keyword || query.q).slice(0, 100);
  const contractType = normalizeText(query.contract_type).slice(0, 100);

  const departmentIdRaw = query.department_id;
  const departmentId = parsePositiveInt(departmentIdRaw);
  if (departmentIdRaw !== undefined && departmentIdRaw !== "" && !departmentId) {
    return { error: "Phòng ban lọc không hợp lệ" };
  }

  const statusRaw = normalizeText(query.status).toUpperCase();
  const allowedStatuses = [...ALLOWED_CONTRACT_STATUSES, "EMPLOYEE_DECLINED"];
  const status = statusRaw || "ALL";
  if (status !== "ALL" && !allowedStatuses.includes(status)) {
    return { error: "Trạng thái hợp đồng không hợp lệ" };
  }

  const expiringWithinDaysRaw = query.expiring_within_days;
  const expiringWithinDays = parsePositiveInt(
    expiringWithinDaysRaw,
    DEFAULT_EXPIRING_WITHIN_DAYS,
  );
  if (
    expiringWithinDaysRaw !== undefined &&
    expiringWithinDaysRaw !== "" &&
    (!expiringWithinDays || expiringWithinDays > 3650)
  ) {
    return { error: "Số ngày sắp hết hạn không hợp lệ" };
  }

  const page = parsePositiveInt(query.page, DEFAULT_PAGE);
  const limitRaw = parsePositiveInt(query.limit, DEFAULT_LIMIT);
  const limit = Math.min(limitRaw || DEFAULT_LIMIT, MAX_LIMIT);
  const offset = (page - 1) * limit;

  const asOfDate = normalizeText(query.as_of_date);
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if (asOfDate && !datePattern.test(asOfDate)) {
    return { error: "Ngày tham chiếu không hợp lệ" };
  }

  return {
    filters: {
      keyword,
      contractType,
      departmentId,
      status,
      expiringWithinDays: expiringWithinDays || DEFAULT_EXPIRING_WITHIN_DAYS,
      asOfDate: asOfDate || null,
      page,
      limit,
      offset,
    },
  };
};
