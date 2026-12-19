import { db } from "../../config/database.js";
import {
  buildScopeClause,
  fail,
  isSchemaMissingError,
} from "./contract-renewals-common.js";
import {
  deriveEffectiveContractStatus,
  getExpiringThresholdDays,
  isIndefiniteContract,
  isTimeLimitedContract,
} from "../contracts/contract-lifecycle-rules.js";

const CONTRACT_COLUMNS = [
  "previous_contract_id",
  "superseded_at",
  "actual_end_at",
  "effective_date",
  "signed_at",
  "is_renewal_declined",
];

const RENEWAL_COLUMNS = ["new_contract_id", "completion_status", "is_open"];

let schemaCache = null;

const loadSchemaCapabilities = async () => {
  if (schemaCache) return schemaCache;
  try {
    const [columnRows] = await db.query(
      `SELECT TABLE_NAME, COLUMN_NAME
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND ((TABLE_NAME = 'contracts' AND COLUMN_NAME IN (${CONTRACT_COLUMNS.map(() => "?").join(", ")}))
            OR (TABLE_NAME = 'contract_renewals' AND COLUMN_NAME IN (${RENEWAL_COLUMNS.map(() => "?").join(", ")})))`,
      [...CONTRACT_COLUMNS, ...RENEWAL_COLUMNS],
    );
    const [tableRows] = await db.query(
      `SELECT TABLE_NAME
         FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contract_renewals'`,
    );
    schemaCache = {
      contractColumns: new Set(
        columnRows
          .filter((row) => row.TABLE_NAME === "contracts")
          .map((row) => row.COLUMN_NAME),
      ),
      renewalColumns: new Set(
        columnRows
          .filter((row) => row.TABLE_NAME === "contract_renewals")
          .map((row) => row.COLUMN_NAME),
      ),
      renewalTable: tableRows.length > 0,
    };
  } catch {
    schemaCache = {
      contractColumns: new Set(),
      renewalColumns: new Set(),
      renewalTable: false,
    };
  }
  return schemaCache;
};

const START_MIGRATION = "backend/sql/20261123_contract_renewal_staging.sql";
const START_TABLES = ["contract_renewals", "contract_renewal_logs", "contract_renewal_assignments"];
const START_COLUMNS = {
  contracts: ["renewal_case_id", "previous_contract_id", "effective_date", "signed_at", "signed_by_company_user_id", "signed_by_company_name", "signed_by_employee_id", "signed_by_employee_name"],
  contract_renewals: ["new_contract_id", "is_open", "approval_status", "proposed_contract_type", "proposed_start_date", "proposed_end_date", "proposed_signed_salary", "proposed_insurance_salary", "proposed_allowances_json", "proposed_job_title", "proposed_job_details_json", "proposed_work_location_json", "proposed_working_time_json", "proposed_insurance_json", "proposed_changes_json", "proposal_note"],
  contract_files: ["renewal_case_id", "file_category", "file_group_code", "is_current", "replaced_file_id", "checksum_sha256", "uploaded_by_user_id", "storage_provider", "note"],
};
let startSchemaCache = null;
const loadStartSchema = async () => {
  if (startSchemaCache) return startSchemaCache;
  const entries = Object.entries(START_COLUMNS);
  const empty = () => ({
    tables: new Set(),
    columns: Object.fromEntries(entries.map(([table]) => [table, new Set()])),
  });
  try {
    const params = [];
    const clauses = entries.flatMap(([table, columns]) => {
      params.push(table, ...columns);
      return `(TABLE_NAME = ? AND COLUMN_NAME IN (${columns.map(() => "?").join(", ")}))`;
    });
    const [columnRows] = await db.query(
      `SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND (${clauses.join(" OR ")})`,
      params,
    );
    const [tableRows] = await db.query(
      `SELECT TABLE_NAME FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${START_TABLES.map(() => "?").join(", ")})`,
      START_TABLES,
    );
    startSchemaCache = {
      tables: new Set(tableRows.map((row) => row.TABLE_NAME)),
      columns: Object.fromEntries(
        entries.map(([table]) => [
          table,
          new Set(columnRows.filter((row) => row.TABLE_NAME === table).map((row) => row.COLUMN_NAME)),
        ]),
      ),
    };
  } catch {
    startSchemaCache = empty();
  }
  return startSchemaCache;
};

export const assertStartRenewalSchema = async () => {
  const schema = await loadStartSchema();
  const missing = [
    ...START_TABLES.filter((table) => !schema.tables.has(table)).map((table) => `table:${table}`),
    ...Object.entries(START_COLUMNS).flatMap(([table, columns]) =>
      columns.filter((column) => !schema.columns[table]?.has(column)).map((column) => `column:${table}.${column}`),
    ),
  ];
  if (!missing.length) return;
  throw fail(
    "Chưa có schema để tái ký trực tiếp từ hợp đồng cũ. Cần triển khai migration đã review trước khi tạo bản dự thảo.",
    503,
    { required_migration: START_MIGRATION, missing_schema: missing },
  );
};

const isUnsafeStatus = (value) =>
  ["DRAFT", "REJECTED", "TERMINATED", "CANCELLED"].includes(
    String(value ?? "").trim().toUpperCase(),
  );

export const appendRenewalReadinessConditions = async (conditions, params) => {
  const schema = await loadSchemaCapabilities();
  conditions.push("c.status NOT IN ('DRAFT', 'REJECTED', 'TERMINATED', 'CANCELLED')");
  if (schema.contractColumns.has("superseded_at")) {
    conditions.push("c.superseded_at IS NULL");
  }
  if (schema.contractColumns.has("actual_end_at")) {
    conditions.push("c.actual_end_at IS NULL");
  }
  if (schema.contractColumns.has("is_renewal_declined")) {
    if (schema.renewalTable && schema.renewalColumns.has("is_open")) {
      conditions.push(
        `(COALESCE(c.is_renewal_declined, 0) = 0 OR EXISTS (
           SELECT 1 FROM contract_renewals open_declined
            WHERE open_declined.old_contract_id = c.id
              AND open_declined.is_open = 1
         ))`,
      );
    } else {
      conditions.push("COALESCE(c.is_renewal_declined, 0) = 0");
    }
  }
  if (schema.contractColumns.has("previous_contract_id")) {
    conditions.push(
      `NOT EXISTS (
         SELECT 1 FROM contracts n
          WHERE n.previous_contract_id = c.id
            AND n.status NOT IN ('DRAFT', 'REJECTED')
       )`,
    );
  }
  if (
    schema.renewalTable &&
    schema.renewalColumns.has("new_contract_id") &&
    schema.renewalColumns.has("completion_status")
  ) {
    conditions.push(
      `NOT EXISTS (
         SELECT 1 FROM contract_renewals done
          WHERE done.old_contract_id = c.id
            AND (done.completion_status = 'COMPLETED' OR done.result_code = 'RENEWED')
       )`,
    );
  }
  conditions.push(
    `NOT EXISTS (
       SELECT 1 FROM contracts active_new
        WHERE active_new.employee_id = c.employee_id
          AND active_new.id <> c.id
          AND active_new.status = 'ACTIVE'
          AND (active_new.end_date IS NULL OR active_new.end_date > c.end_date)
     )`,
  );
  return { conditions, params };
};

export const evaluateRenewalEligibility = async (
  user,
  contractId,
  windowDays = 90,
) => {
  const scope = buildScopeClause(user);
  let rows;
  try {
    [rows] = await db.query(
      `SELECT c.id AS contract_id, c.contract_code, c.contract_type,
              c.status AS contract_status,
              DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
              DATEDIFF(c.end_date, CURDATE()) AS days_until_end,
              e.id AS employee_id, e.employee_code, e.full_name
         FROM contracts c
         INNER JOIN employees e ON e.id = c.employee_id
        WHERE c.id = ? AND ${scope.clause}
        LIMIT 1`,
      [contractId, ...scope.params],
    );
  } catch (error) {
    if (isSchemaMissingError(error)) {
      throw fail("Chưa có schema hợp đồng để kiểm tra điều kiện tái ký.", 503);
    }
    throw error;
  }
  const row = rows[0];
  if (!row) {
    return {
      eligible: false,
      reason: "Không tìm thấy hợp đồng trong phạm vi quản lý của bạn.",
      contract_id: Number(contractId),
    };
  }
  const schema = await loadSchemaCapabilities();
  const reasons = [];
  const effectiveStatus = deriveEffectiveContractStatus({
    status: row.contract_status,
    contract_type: row.contract_type,
    end_date: row.end_date,
    days_until_end: row.days_until_end,
  });

  if (isIndefiniteContract(row.contract_type, row.end_date)) {
    reasons.push("Hợp đồng không xác định thời hạn không thuộc diện tái ký.");
  } else if (!isTimeLimitedContract(row.contract_type, row.end_date)) {
    reasons.push("Loại hợp đồng này không thuộc nhóm có thời hạn để tái ký.");
  }
  if (isUnsafeStatus(row.contract_status)) {
    reasons.push("Hợp đồng ở trạng thái nháp, bị từ chối, đã hủy hoặc đã chấm dứt.");
  }
  const days = Number(row.days_until_end);
  const typeThreshold = getExpiringThresholdDays(row.contract_type) ?? 45;
  const maxAllowedDays = Math.max(typeThreshold, Number(windowDays || 0));
  if (
    !isIndefiniteContract(row.contract_type, row.end_date) &&
    (!Number.isFinite(days) || days > maxAllowedDays)
  ) {
    reasons.push(
      `Hợp đồng còn ${days} ngày (ngưỡng sắp hết hạn của loại hợp đồng này là <= ${typeThreshold} ngày).`,
    );
  }

  let openRenewal = null;
  let openTermination = null;
  if (schema.renewalTable) {
    try {
      const [openRenRows] = await db.query(
        `SELECT id, case_code, status, current_stage
           FROM contract_renewals
          WHERE old_contract_id = ? AND is_open = 1
          ORDER BY id DESC LIMIT 1`,
        [contractId],
      );
      if (openRenRows.length) {
        openRenewal = openRenRows[0];
      }
    } catch {
      // ignore if table not ready
    }
  }
  try {
    const [openTermRows] = await db.query(
      `SELECT id, termination_code, status
         FROM contract_terminations
        WHERE contract_id = ? AND status NOT IN ('COMPLETED', 'CANCELLED')
        ORDER BY id DESC LIMIT 1`,
      [contractId],
    );
    if (openTermRows.length) {
      openTermination = openTermRows[0];
      reasons.push(
        `Hợp đồng đang có phiếu thanh lý ${openTermination.termination_code} (${openTermination.status}) đang chờ xử lý.`,
      );
    }
  } catch {
    // ignore if contract_terminations not migrated yet
  }
  if (schema.contractColumns.has("superseded_at") || schema.contractColumns.has("actual_end_at")) {
    const fields = [
      schema.contractColumns.has("superseded_at") ? "superseded_at" : null,
      schema.contractColumns.has("actual_end_at") ? "actual_end_at" : null,
    ].filter(Boolean);
    const [lifecycleRows] = await db.query(
      `SELECT ${fields.map((field) => `c.${field}`).join(", ")}
         FROM contracts c WHERE c.id = ? LIMIT 1`,
      [contractId],
    );
    const lifecycle = lifecycleRows[0] || {};
    if (fields.some((field) => lifecycle[field])) {
      reasons.push("Hợp đồng đã bị thay thế hoặc đã kết thúc thực tế.");
    }
  }
  if (schema.contractColumns.has("previous_contract_id")) {
    const [replacementRows] = await db.query(
      `SELECT id FROM contracts
        WHERE previous_contract_id = ? AND status NOT IN ('DRAFT', 'REJECTED')
        LIMIT 1`,
      [contractId],
    );
    if (replacementRows.length) {
      reasons.push("Đã tồn tại hợp đồng mới thay thế hợp đồng này.");
    }
  }
  if (
    schema.renewalTable &&
    schema.renewalColumns.has("new_contract_id") &&
    schema.renewalColumns.has("completion_status")
  ) {
    const [completedRows] = await db.query(
      `SELECT id FROM contract_renewals
        WHERE old_contract_id = ? AND new_contract_id IS NOT NULL
          AND completion_status = 'COMPLETED'
        LIMIT 1`,
      [contractId],
    );
    if (completedRows.length) {
      reasons.push("Hợp đồng đã hoàn tất tái ký ở một hồ sơ khác.");
    }
  }
  return {
    eligible: reasons.length === 0,
    reasons,
    contract_id: Number(row.contract_id),
    contract_code: row.contract_code,
    employee_id: Number(row.employee_id),
    employee_code: row.employee_code,
    full_name: row.full_name,
    contract_type: row.contract_type,
    contract_status: row.contract_status,
    effective_status: effectiveStatus,
    start_date: row.start_date,
    end_date: row.end_date,
    days_until_end: days,
    open_renewal: openRenewal,
    open_termination: openTermination,
  };
};
