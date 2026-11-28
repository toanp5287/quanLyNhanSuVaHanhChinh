import {
  fail,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";

export const PROPOSAL_STAGE_CODE = "STEP_6_PROPOSAL";
export const PROPOSAL_ACTION_SAVED = "STEP_6_PROPOSAL_SAVED";
export const PROPOSAL_ACTION_SUBMITTED = "STEP_6_PROPOSAL_SUBMITTED";
export const HR_EVALUATION_ACTION = "STEP_5_HR_EVALUATION_RECORDED";
export const MANAGER_EVALUATION_ACTION = "STEP_5_MANAGER_EVALUATION_RECORDED";
export const CB_REVIEW_STAGE_CODE = "STEP_7_CB_REVIEW";
export const APPROVAL_STAGE_CODE = "STEP_8_APPROVAL";
export const PROPOSAL_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_6_PROPOSAL_SUBMITTED";

export const PROPOSAL_STATUSES = [
  "DRAFT",
  "RETURNED_FOR_SUPPLEMENT",
  "SUBMITTED",
  "CB_REVIEW",
  "APPROVAL",
  "CLOSED",
];

export const PROPOSAL_UPDATE_FIELDS = [
  ["proposed_contract_type", "proposed_contract_type"],
  ["proposed_start_date", "proposed_start_date"],
  ["proposed_end_date", "proposed_end_date"],
  ["proposed_signed_salary", "proposed_signed_salary"],
  ["proposed_insurance_salary", "proposed_insurance_salary"],
  ["proposed_allowances_json", "proposed_allowances_json"],
  ["proposed_job_title", "proposed_job_title"],
  ["proposed_job_details_json", "proposed_job_details_json"],
  ["proposed_work_location_json", "proposed_work_location_json"],
  ["proposed_working_time_json", "proposed_working_time_json"],
  ["proposed_insurance_json", "proposed_insurance_json"],
  ["proposed_changes_json", "proposed_changes_json"],
  ["proposal_reason", "proposal_reason"],
  ["proposal_note", "proposal_note"],
];

const JSON_FIELDS = new Set([
  "proposed_allowances_json",
  "proposed_job_details_json",
  "proposed_work_location_json",
  "proposed_working_time_json",
  "proposed_insurance_json",
  "proposed_changes_json",
]);

const COMPENSATION_KEYS =
  /salary|allowance|insurance|bonus|lương|phụ_cấp|phu_cap|bổ_sung|bo_sung/i;

export const parseProposalJson = (value, label, fallback) => {
  if (value === undefined || value === null || value === "") return fallback;
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw fail(`${label} không phải JSON hợp lệ.`);
    }
  }
  if (Array.isArray(fallback) !== Array.isArray(parsed)) {
    throw fail(`${label} sai định dạng.`);
  }
  return parsed;
};

export const normalizeDateField = (value, label, required = false) => {
  const raw = normalizeText(value);
  if (!raw) {
    if (required) throw fail(`Vui lòng nhập ${label}.`);
    return undefined;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw fail(`${label} không hợp lệ.`);
  }
  const [year, month, day] = raw.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    throw fail(`${label} không hợp lệ.`);
  }
  return raw;
};

export const normalizeMoneyField = (value, label, required = false) => {
  if (value === undefined || value === null || value === "") {
    if (required) throw fail(`Vui lòng nhập ${label}.`);
    return undefined;
  }
  const amount = Number(String(value).replace(/[,\s₫]/g, ""));
  if (!Number.isFinite(amount) || amount < 0) {
    throw fail(`${label} không hợp lệ.`);
  }
  return Math.round(amount * 100) / 100;
};

const normalizeAllowances = (value) => {
  const parsed = parseProposalJson(value, "Phụ cấp", []);
  return parsed.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw fail("Phụ cấp không hợp lệ.");
    }
    const label = normalizeText(item.label || item.name);
    if (!label) throw fail("Tên phụ cấp không được để trống.");
    const amount = normalizeMoneyField(item.amount, `Phụ cấp ${label}`, true);
    return { label: label.slice(0, 150), amount };
  });
};

const normalizeChanges = (value) => {
  const parsed = parseProposalJson(value, "Thay đổi đề xuất", []);
  return parsed.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw fail("Thay đổi đề xuất không hợp lệ.");
    }
    return {
      field: normalizeText(item.field).slice(0, 100),
      from: normalizeText(item.from).slice(0, 255),
      to: normalizeText(item.to).slice(0, 255),
      note: normalizeText(item.note).slice(0, 1000),
    };
  });
};

export const normalizeProposalInput = (body = {}, complete = false) => {
  const input = {};
  input.proposed_contract_type = normalizeText(
    body.proposed_contract_type,
  ).slice(0, 80);
  if (complete && !input.proposed_contract_type) {
    throw fail("Vui lòng nhập loại hợp đồng đề xuất.");
  }

  const startDate = normalizeDateField(
    body.proposed_start_date,
    "Ngày bắt đầu đề xuất",
    complete,
  );
  const endDate = normalizeDateField(
    body.proposed_end_date,
    "Ngày kết thúc đề xuất",
    complete,
  );
  if (startDate !== undefined) input.proposed_start_date = startDate;
  if (endDate !== undefined) input.proposed_end_date = endDate;
  if (startDate && endDate) {
    if (endDate < startDate) {
      throw fail("Ngày kết thúc đề xuất phải sau ngày bắt đầu.");
    }
    const [y1, m1, d1] = startDate.split("-").map(Number);
    const [y2, m2, d2] = endDate.split("-").map(Number);
    const months =
      (y2 - y1) * 12 + (m2 - m1) + (d2 >= d1 ? 0 : -1);
    if (months > 36) {
      throw fail("Thời hạn hợp đồng đề xuất không được vượt quá 36 tháng.");
    }
  }

  input.proposed_signed_salary = normalizeMoneyField(
    body.proposed_signed_salary,
    "Lương ký đề xuất",
    complete,
  );
  input.proposed_insurance_salary = normalizeMoneyField(
    body.proposed_insurance_salary,
    "Lương bảo hiểm đề xuất",
    complete,
  );
  input.proposed_job_title = normalizeText(body.proposed_job_title).slice(
    0,
    150,
  );
  input.proposal_reason = normalizeText(body.proposal_reason).slice(0, 5000);
  input.proposal_note = normalizeText(body.proposal_note).slice(0, 5000);
  if (complete && !input.proposal_reason) {
    throw fail("Vui lòng ghi lý do lập đề xuất.");
  }

  if (body.proposed_allowances_json !== undefined) {
    input.proposed_allowances_json = normalizeAllowances(
      body.proposed_allowances_json,
    );
  }
  if (body.proposed_changes_json !== undefined) {
    input.proposed_changes_json = normalizeChanges(body.proposed_changes_json);
  }
  [
    "proposed_job_details_json",
    "proposed_work_location_json",
    "proposed_working_time_json",
    "proposed_insurance_json",
  ].forEach((field) => {
    if (body[field] === undefined) return;
    const parsed = parseProposalJson(body[field], field, {});
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw fail(`${field} sai định dạng.`);
    }
    input[field] = parsed;
  });

  Object.keys(input).forEach((key) => {
    if (input[key] === undefined || input[key] === "") delete input[key];
  });
  return input;
};

export const serializeProposalValue = (key, value) => {
  if (JSON_FIELDS.has(key)) return JSON.stringify(value || []);
  return value;
};

export const hasCompensationChange = (input, row = {}) => {
  const signed = Number(input.proposed_signed_salary);
  const insurance = Number(input.proposed_insurance_salary);
  const oldSigned = Number(row.signed_salary);
  const oldInsurance = Number(row.insurance_salary);
  if (Number.isFinite(signed) && signed !== oldSigned) return true;
  if (Number.isFinite(insurance) && insurance !== oldInsurance) return true;
  if (
    Array.isArray(input.proposed_allowances_json) &&
    input.proposed_allowances_json.length > 0
  ) {
    return true;
  }
  const changes = input.proposed_changes_json || [];
  return changes.some((item) => COMPENSATION_KEYS.test(item.field || ""));
};

export const parseProposalFilters = (query = {}) => ({
  keyword: normalizeText(query.keyword).slice(0, 200),
  status: ["ALL", ...PROPOSAL_STATUSES].includes(
    normalizeText(query.status).toUpperCase(),
  )
    ? normalizeText(query.status).toUpperCase()
    : "ALL",
  page: parsePositiveInt(query.page, 1),
  limit: Math.min(parsePositiveInt(query.limit, 20), 100),
});

export const schemaFailure = (error, context) => {
  const message = String(error?.message || "");
  const column = message.match(/unknown column\s+'([^']+)'/i)?.[1];
  if (column) {
    return fail(
      `Thiếu cột schema cần thiết cho đề xuất tái ký: ${column}. Cần DBA triển khai migration đã review.`,
      503,
      { schema_column: column, schema_context: context },
    );
  }
  const table = message.match(/table\s+'[^']+\.([^']+)'\s+doesn't exist/i)?.[1];
  if (table) {
    return fail(
      `Thiếu bảng schema cần thiết cho đề xuất tái ký: ${table}. Cần DBA triển khai migration đã review.`,
      503,
      { schema_table: table, schema_context: context },
    );
  }
  return fail(
    `Chưa có schema cần thiết cho đề xuất tái ký (${context}). Cần DBA triển khai migration đã review.`,
    503,
    { schema_context: context },
  );
};
