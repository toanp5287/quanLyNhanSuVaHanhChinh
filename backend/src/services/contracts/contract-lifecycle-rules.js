/**
 * Single Source of Truth cho phân loại 8 loại hợp đồng, ngưỡng "Sắp hết hạn"
 * và trạng thái hiệu lực động (ACTIVE / EXPIRING_SOON / EXPIRED).
 *
 * 8 loại hợp đồng chuẩn:
 * 1. INTERNSHIP      (Hợp đồng thực tập)                        -> <= 15 ngày
 * 2. PROBATION       (Hợp đồng thử việc)                        -> <= 7 ngày
 * 3. FIXED_TERM      (Hợp đồng xác định thời hạn)               -> <= 45 ngày
 * 4. FIXED_TERM_1Y   (Hợp đồng xác định thời hạn (12 tháng))    -> <= 45 ngày
 * 5. FIXED_TERM_2Y   (Hợp đồng xác định thời hạn (24 tháng))    -> <= 45 ngày
 * 6. FIXED_TERM_3Y   (Hợp đồng xác định thời hạn (36 tháng))    -> <= 45 ngày
 * 7. FREELANCE       (Hợp đồng cộng tác viên / thời vụ)         -> <= 15 ngày
 * 8. INDEFINITE      (Hợp đồng không xác định thời hạn)         -> Không thời hạn (null)
 */

export const CONTRACT_TYPE_CATALOG = [
  { code: "INTERNSHIP", label: "Hợp đồng thực tập", expiringDays: 15, timeLimited: true },
  { code: "PROBATION", label: "Hợp đồng thử việc", expiringDays: 7, timeLimited: true },
  { code: "FIXED_TERM", label: "Hợp đồng xác định thời hạn", expiringDays: 45, timeLimited: true },
  { code: "FIXED_TERM_1Y", label: "Hợp đồng xác định thời hạn (12 tháng)", expiringDays: 45, timeLimited: true },
  { code: "FIXED_TERM_2Y", label: "Hợp đồng xác định thời hạn (24 tháng)", expiringDays: 45, timeLimited: true },
  { code: "FIXED_TERM_3Y", label: "Hợp đồng xác định thời hạn (36 tháng)", expiringDays: 45, timeLimited: true },
  { code: "FREELANCE", label: "Hợp đồng cộng tác viên / thời vụ", expiringDays: 15, timeLimited: true },
  { code: "INDEFINITE", label: "Hợp đồng không xác định thời hạn", expiringDays: null, timeLimited: false },
];

const normalizeRawType = (value) => String(value ?? "").trim();

export const normalizeContractTypeKey = (contractType) => {
  const raw = normalizeRawType(contractType);
  const upper = raw.toUpperCase();
  const lower = raw.toLowerCase();

  if (!raw) return "FIXED_TERM";

  if (
    upper === "INDEFINITE" ||
    upper === "INDEFINITE_TERM" ||
    lower.includes("không xác định") ||
    lower.includes("khong xac dinh")
  ) {
    return "INDEFINITE";
  }

  if (
    upper === "PROBATION" ||
    lower.includes("thử việc") ||
    lower.includes("thu viec")
  ) {
    return "PROBATION";
  }

  if (
    upper === "INTERNSHIP" ||
    lower.includes("thực tập") ||
    lower.includes("thuc tap")
  ) {
    return "INTERNSHIP";
  }

  if (
    upper === "FREELANCE" ||
    upper === "SEASONAL" ||
    upper === "PART_TIME" ||
    lower.includes("cộng tác viên") ||
    lower.includes("cong tac vien") ||
    lower.includes("thời vụ") ||
    lower.includes("thoi vu") ||
    lower.includes("bán thời gian")
  ) {
    return "FREELANCE";
  }

  if (upper === "FIXED_TERM_1Y" || lower.includes("12 tháng")) return "FIXED_TERM_1Y";
  if (upper === "FIXED_TERM_2Y" || lower.includes("24 tháng")) return "FIXED_TERM_2Y";
  if (upper === "FIXED_TERM_3Y" || lower.includes("36 tháng")) return "FIXED_TERM_3Y";

  if (
    upper === "FIXED_TERM" ||
    upper.startsWith("FIXED_TERM") ||
    lower.includes("xác định thời hạn") ||
    lower.includes("xac dinh thoi han")
  ) {
    return "FIXED_TERM";
  }

  if (upper === "OFFICIAL") return "INDEFINITE";

  return "FIXED_TERM";
};

export const isIndefiniteContract = (contractType, endDate = undefined) => {
  const key = normalizeContractTypeKey(contractType);
  if (key === "INDEFINITE") return true;
  if (endDate !== undefined && (endDate === null || String(endDate).trim() === "")) {
    return true;
  }
  return false;
};

export const getExpiringThresholdDays = (contractType) => {
  const key = normalizeContractTypeKey(contractType);
  const found = CONTRACT_TYPE_CATALOG.find((item) => item.code === key);
  return found ? found.expiringDays : 45;
};

export const isTimeLimitedContract = (contractType, endDate = undefined) => {
  if (isIndefiniteContract(contractType, endDate)) return false;
  return getExpiringThresholdDays(contractType) !== null;
};

const computeDaysUntilEnd = (endDate) => {
  if (!endDate) return null;
  const text = String(endDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const nowVn = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const a = new Date(`${nowVn}T00:00:00Z`).getTime();
  const b = new Date(`${text}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86400000);
};

/**
 * Tính trạng thái hiệu lực thực tế (effective_status) nhất quán giữa danh sách, badge và kiểm tra điều kiện.
 */
export const deriveEffectiveContractStatus = ({
  status,
  contract_type,
  end_date,
  days_until_end,
} = {}) => {
  const rawStatus = String(status || "").trim().toUpperCase();
  if (["DRAFT", "TERMINATED", "CANCELLED", "REJECTED"].includes(rawStatus)) {
    return rawStatus;
  }

  if (isIndefiniteContract(contract_type, end_date)) {
    return rawStatus === "ACTIVE" || rawStatus === "EXPIRING_SOON" || rawStatus === "SIGNED"
      ? "ACTIVE"
      : rawStatus || "ACTIVE";
  }

  const days =
    days_until_end !== undefined && days_until_end !== null
      ? Number(days_until_end)
      : computeDaysUntilEnd(end_date);
  const threshold = getExpiringThresholdDays(contract_type) ?? 45;

  if (rawStatus === "EXPIRED") return "EXPIRED";
  if (["ACTIVE", "EXPIRING_SOON", "SIGNED"].includes(rawStatus)) {
    if (days !== null && Number.isFinite(days)) {
      if (days < 0) return "EXPIRED";
      if (days <= threshold) return "EXPIRING_SOON";
      return "ACTIVE";
    }
    return rawStatus === "SIGNED" ? "ACTIVE" : rawStatus;
  }

  return rawStatus || "DRAFT";
};

// ======================== SQL BUILDERS (SINGLE SOURCE OF TRUTH) ========================

export const isIndefiniteSql = (alias = "c") => `(
  ${alias}.end_date IS NULL
  OR UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) IN ('INDEFINITE', 'INDEFINITE_TERM')
  OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%không xác định%'
  OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%khong xac dinh%'
)`;

export const isTimeLimitedSql = (alias = "c") => `(
  ${alias}.end_date IS NOT NULL
  AND NOT ${isIndefiniteSql(alias)}
)`;

export const expiringThresholdDaysSql = (alias = "c") => `(
  CASE
    WHEN UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) = 'PROBATION'
      OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%thử việc%'
      OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%thu viec%'
      THEN 7
    WHEN UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) IN ('INTERNSHIP', 'SEASONAL', 'FREELANCE', 'PART_TIME')
      OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%thực tập%'
      OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%thuc tap%'
      OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%cộng tác viên%'
      OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%thời vụ%'
      OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%bán thời gian%'
      THEN 15
    ELSE 45
  END
)`;

export const isDynamicExpiringSoonSql = (alias = "c") => `(
  ${alias}.status IN ('ACTIVE', 'EXPIRING_SOON')
  AND ${isTimeLimitedSql(alias)}
  AND ${alias}.end_date >= CURDATE()
  AND DATEDIFF(${alias}.end_date, CURDATE()) <= ${expiringThresholdDaysSql(alias)}
)`;

export const isDynamicExpiredSql = (alias = "c") => `(
  (
    ${alias}.status = 'EXPIRED'
    AND NOT ${isIndefiniteSql(alias)}
  )
  OR (
    ${alias}.status IN ('ACTIVE', 'EXPIRING_SOON')
    AND ${isTimeLimitedSql(alias)}
    AND ${alias}.end_date < CURDATE()
  )
)`;

export const isDynamicActiveSql = (alias = "c") => `(
  ${alias}.status IN ('ACTIVE', 'EXPIRING_SOON')
  AND (
    ${isIndefiniteSql(alias)}
    OR (
      ${alias}.end_date >= CURDATE()
      AND DATEDIFF(${alias}.end_date, CURDATE()) > ${expiringThresholdDaysSql(alias)}
    )
  )
)`;

/**
 * Xây dựng điều kiện SQL lọc đúng theo 1 trong 8 loại hợp đồng (map cả mã enum lẫn chuỗi tiếng Việt).
 */
export const buildContractTypeFilterSql = (contractType, alias = "c") => {
  const raw = normalizeRawType(contractType);
  if (!raw || raw.toUpperCase() === "ALL") return null;

  const upper = raw.toUpperCase();
  switch (upper) {
    case "INTERNSHIP":
      return {
        sql: `(UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) = 'INTERNSHIP' OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%thực tập%')`,
        params: [],
      };
    case "PROBATION":
      return {
        sql: `(UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) = 'PROBATION' OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%thử việc%')`,
        params: [],
      };
    case "FIXED_TERM":
      return {
        sql: `(UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) = 'FIXED_TERM' OR LOWER(TRIM(COALESCE(${alias}.contract_type, ''))) IN ('hợp đồng xác định thời hạn', 'xác định thời hạn'))`,
        params: [],
      };
    case "FIXED_TERM_1Y":
      return {
        sql: `(UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) = 'FIXED_TERM_1Y' OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%12 tháng%')`,
        params: [],
      };
    case "FIXED_TERM_2Y":
      return {
        sql: `(UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) = 'FIXED_TERM_2Y' OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%24 tháng%')`,
        params: [],
      };
    case "FIXED_TERM_3Y":
      return {
        sql: `(UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) = 'FIXED_TERM_3Y' OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%36 tháng%')`,
        params: [],
      };
    case "FREELANCE":
    case "SEASONAL":
    case "PART_TIME":
      return {
        sql: `(UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) IN ('FREELANCE', 'SEASONAL', 'PART_TIME') OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%cộng tác viên%' OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%thời vụ%' OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%bán thời gian%')`,
        params: [],
      };
    case "INDEFINITE":
    case "INDEFINITE_TERM":
      return {
        sql: `(UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) IN ('INDEFINITE', 'INDEFINITE_TERM') OR LOWER(COALESCE(${alias}.contract_type, '')) LIKE '%không xác định%' OR (UPPER(TRIM(COALESCE(${alias}.contract_type, ''))) = 'OFFICIAL' AND ${alias}.end_date IS NULL))`,
        params: [],
      };
    default:
      return {
        sql: `${alias}.contract_type = ?`,
        params: [raw],
      };
  }
};
