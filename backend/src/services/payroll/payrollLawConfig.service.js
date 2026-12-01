import { db } from "../../config/database.js";

export const PAYROLL_LAW_CONFIG_KEY = "VN_PAYROLL_MONTHLY";
export const DEFAULT_PAYROLL_REGION = "I";
export const PAYROLL_REGIONS = Object.freeze(["I", "II", "III", "IV"]);

const TAX_BRACKETS = Object.freeze([
  { from: 0, to: 5000000, rate: 0.05 },
  { from: 5000000, to: 10000000, rate: 0.1 },
  { from: 10000000, to: 18000000, rate: 0.15 },
  { from: 18000000, to: 32000000, rate: 0.2 },
  { from: 32000000, to: 52000000, rate: 0.25 },
  { from: 52000000, to: 80000000, rate: 0.3 },
  { from: 80000000, to: null, rate: 0.35 },
]);

const buildRegions = (minWages, caps) =>
  Object.freeze(
    Object.fromEntries(
      PAYROLL_REGIONS.map((region) => [
        region,
        Object.freeze({ minWage: minWages[region], unemploymentCap: caps[region] }),
      ]),
    ),
  );

const VN_CURRENT_REGIONS = buildRegions(
  { I: 4960000, II: 4410000, III: 3860000, IV: 3450000 },
  { I: 99200000, II: 88200000, III: 77200000, IV: 69000000 },
);

const LEGACY_PAYLOAD = Object.freeze({
  socialInsuranceRate: 0.08,
  healthInsuranceRate: 0.015,
  unemploymentInsuranceRate: 0.01,
  socialHealthCap: 46800000,
  unemploymentCap: 99200000,
  personalDeduction: 11000000,
  dependentDeduction: 4400000,
  probationTaxRate: 0.1,
  probationTaxThreshold: 2000000,
  mealCashExemptLimit: 730000,
  unpaidInsuranceThreshold: 14,
  defaultRegion: DEFAULT_PAYROLL_REGION,
  regions: VN_CURRENT_REGIONS,
  taxBrackets: TAX_BRACKETS,
});

const CURRENT_PAYLOAD = Object.freeze({
  ...LEGACY_PAYLOAD,
  socialHealthCap: 46800000,
  unemploymentCap: 99200000,
  personalDeduction: 11000000,
  dependentDeduction: 4400000,
  probationTaxThreshold: 2000000,
  mealCashExemptLimit: 730000,
  regions: VN_CURRENT_REGIONS,
});

export const DEFAULT_LAW_CONFIGS = Object.freeze([
  Object.freeze({
    effectiveFrom: "1900-01-01",
    effectiveTo: "2026-06-30",
    payload: LEGACY_PAYLOAD,
  }),
  Object.freeze({
    effectiveFrom: "2026-07-01",
    effectiveTo: null,
    payload: CURRENT_PAYLOAD,
  }),
]);

const normalizeDate = (value) => String(value || "").slice(0, 10);

const parsePayload = (value) => {
  if (value && typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

export const normalizePayrollLawConfig = (payload = {}) => {
  const source = parsePayload(payload) || {};
  const effectiveFrom =
    source.effectiveFrom || source.effective_from || source.effective_date;
  const base = effectiveFrom && effectiveFrom < "2026-07-01"
    ? LEGACY_PAYLOAD
    : CURRENT_PAYLOAD;
  return {
    ...base,
    ...source,
    regions: {
      ...base.regions,
      ...(source.regions || {}),
    },
    taxBrackets:
      Array.isArray(source.taxBrackets) && source.taxBrackets.length
        ? source.taxBrackets
        : base.taxBrackets,
  };
};

export const resolveDefaultLawConfig = (dateValue) => {
  const date = normalizeDate(dateValue);
  const match = [...DEFAULT_LAW_CONFIGS]
    .reverse()
    .find(
      (item) =>
        item.effectiveFrom <= date &&
        (!item.effectiveTo || item.effectiveTo >= date),
    );
  return normalizePayrollLawConfig({
    ...(match?.payload || CURRENT_PAYLOAD),
    effectiveFrom: match?.effectiveFrom || "1900-01-01",
  });
};

export const resolveLawConfigForMonth = (month) =>
  resolveDefaultLawConfig(`${String(month || "").slice(0, 7)}-01`);

export const ensurePayrollLawSchema = async (connection = db) => {
  await connection.query(
    `CREATE TABLE IF NOT EXISTS payroll_law_configs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      config_key VARCHAR(64) NOT NULL,
      region_code VARCHAR(8) NOT NULL DEFAULT 'ALL',
      effective_from DATE NOT NULL,
      effective_to DATE NULL,
      payload_json LONGTEXT NOT NULL,
      note VARCHAR(255) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_payroll_law_effective (config_key, region_code, effective_from),
      KEY idx_payroll_law_range (config_key, effective_from, effective_to)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );

  const seeds = DEFAULT_LAW_CONFIGS.map((item) => [
    PAYROLL_LAW_CONFIG_KEY,
    "ALL",
    item.effectiveFrom,
    item.effectiveTo,
    JSON.stringify(item.payload),
    item.effectiveFrom < "2026-07-01"
      ? "Luật trước 01/07/2026"
      : "Luật từ 01/07/2026",
  ]);
  await connection.query(
    `INSERT INTO payroll_law_configs
      (config_key, region_code, effective_from, effective_to, payload_json, note)
     VALUES ?
     ON DUPLICATE KEY UPDATE
       payload_json = VALUES(payload_json),
       note = VALUES(note)`,
    [seeds],
  );
};

export const loadPayrollLawConfig = async (executor = db, month) => {
  await ensurePayrollLawSchema(executor);
  const date = `${String(month || "").slice(0, 7)}-01`;
  const [rows] = await executor.query(
    `SELECT payload_json, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from
       FROM payroll_law_configs
      WHERE config_key = ? AND region_code = 'ALL'
        AND effective_from <= ?
        AND (effective_to IS NULL OR effective_to >= ?)
      ORDER BY effective_from DESC
      LIMIT 1`,
    [PAYROLL_LAW_CONFIG_KEY, date, date],
  );
  const payload = parsePayload(rows[0]?.payload_json);
  return normalizePayrollLawConfig({
    ...(payload || {}),
    effectiveFrom: rows[0]?.effective_from || date,
  });
};
