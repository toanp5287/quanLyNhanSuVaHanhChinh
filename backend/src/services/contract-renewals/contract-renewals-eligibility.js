import { db } from "../../config/database.js";
import {
  buildScopeClause,
  fail,
  isSchemaMissingError,
} from "./contract-renewals-common.js";

const CONTRACT_COLUMNS = [
  "previous_contract_id",
  "superseded_at",
  "actual_end_at",
  "effective_date",
  "signed_at",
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

const isFixedTerm = (value) =>
  String(value ?? "").trim() === "FIXED_TERM" ||
  /^xác định thời hạn/i.test(String(value ?? "").trim());

const isUnsafeStatus = (value) =>
  ["DRAFT", "REJECTED", "TERMINATED", "EXPIRED"].includes(
    String(value ?? "").trim().toUpperCase(),
  );

export const appendRenewalReadinessConditions = async (conditions, params) => {
  const schema = await loadSchemaCapabilities();
  conditions.push("c.status NOT IN ('DRAFT', 'REJECTED', 'TERMINATED', 'EXPIRED')");
  if (schema.contractColumns.has("superseded_at")) {
    conditions.push("c.superseded_at IS NULL");
  }
  if (schema.contractColumns.has("actual_end_at")) {
    conditions.push("c.actual_end_at IS NULL");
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
            AND done.new_contract_id IS NOT NULL
            AND done.completion_status = 'COMPLETED'
       )`,
    );
  }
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
  if (!isFixedTerm(row.contract_type)) {
    reasons.push("Hợp đồng không phải hợp đồng xác định thời hạn.");
  }
  if (/không xác định/i.test(String(row.contract_type ?? ""))) {
    reasons.push("Hợp đồng không xác định thời hạn không thuộc diện tái ký.");
  }
  if (isUnsafeStatus(row.contract_status)) {
    reasons.push("Hợp đồng ở trạng thái nháp, bị từ chối, đã hủy hoặc đã hết hiệu lực.");
  }
  const days = Number(row.days_until_end);
  if (!Number.isFinite(days) || days < 0 || days > Number(windowDays || 90)) {
    reasons.push("Hợp đồng không nằm trong khoảng sắp hết hạn cần tái ký.");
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
    start_date: row.start_date,
    end_date: row.end_date,
    days_until_end: days,
  };
};
