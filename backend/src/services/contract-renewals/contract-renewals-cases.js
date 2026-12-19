import crypto from "node:crypto";
import {
  DEFAULT_EXPIRING_WITHIN_DAYS,
  fail,
  isSchemaMissingError,
  parsePositiveInt,
  runInTransaction,
} from "./contract-renewals-common.js";
import { buildBaseConditions } from "./contract-renewals-candidates.js";
import {
  appendRenewalReadinessConditions,
  evaluateRenewalEligibility,
} from "./contract-renewals-eligibility.js";

export const createContractRenewalCase = async (user, body = {}) => {
  const contractId = parsePositiveInt(body.contract_id);
  if (!contractId) throw fail("Hợp đồng không hợp lệ");

  const filters = {
    keyword: null,
    contractType: null,
    departmentId: null,
    status: "ALL",
    expiringWithinDays: DEFAULT_EXPIRING_WITHIN_DAYS,
    asOfDate: null,
  };
  const { conditions, params } = buildBaseConditions(user, filters);
  await appendRenewalReadinessConditions(conditions, params);

  const actorUserId = Number(user?.user_id ?? user?.id) || null;
  const caseCode = `CR-${Date.now()}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;

  return runInTransaction(async (connection) => {
    let contractRows;
    try {
      [contractRows] = await connection.query(
        `SELECT
           c.id AS contract_id,
           c.contract_code,
           c.end_date,
           e.id AS employee_id,
           e.employee_code,
           e.full_name,
           e.department_id AS department_id_snapshot,
           e.manager_id AS manager_employee_id_snapshot
         FROM contracts c
         INNER JOIN employees e ON e.id = c.employee_id
         WHERE ${conditions.join(" AND ")}
           AND c.start_date IS NOT NULL
           AND c.id = ?
         FOR UPDATE`,
        [...params, contractId],
      );
    } catch (error) {
      if (isSchemaMissingError(error)) {
        throw fail(
          "Chưa có schema lưu hồ sơ tái ký. Cần triển khai migration đã review trước.",
          503,
        );
      }
      throw error;
    }

    const contractRow = contractRows[0];
    if (!contractRow) {
      const check = await evaluateRenewalEligibility(user, contractId);
      const specificReason =
        check?.reasons?.length > 0
          ? check.reasons.join(" ")
          : check?.reason ||
            "Hợp đồng không đủ điều kiện tạo hồ sơ tái ký hoặc nằm ngoài phạm vi quản lý";
      throw fail(specificReason, check?.open_termination || check?.open_renewal ? 409 : 400);
    }

    try {
      const [openTerms] = await connection.query(
        `SELECT termination_code, status FROM contract_terminations
          WHERE contract_id = ? AND status NOT IN ('COMPLETED', 'CANCELLED')
          LIMIT 1`,
        [contractId],
      );
      if (openTerms.length) {
        throw fail(
          `Hợp đồng đang có phiếu thanh lý ${openTerms[0].termination_code} (${openTerms[0].status}) đang chờ xử lý.`,
          409,
        );
      }
    } catch (err) {
      if (err?.status) throw err;
    }

    let openCaseRows;
    try {
      [openCaseRows] = await connection.query(
        `SELECT
           id,
           case_code,
           status,
           current_stage,
           DATE_FORMAT(detected_at, '%Y-%m-%d %H:%i:%s') AS detected_at
         FROM contract_renewals
         WHERE old_contract_id = ? AND is_open = 1`,
        [contractId],
      );
    } catch (error) {
      if (isSchemaMissingError(error)) {
        throw fail(
          "Chưa có schema lưu hồ sơ tái ký. Cần triển khai migration đã review trước.",
          503,
        );
      }
      throw error;
    }

    if (openCaseRows.length) {
      const existing = openCaseRows[0];
      throw fail("Hợp đồng đã có hồ sơ tái ký đang mở", 409, {
        existing_case: {
          id: Number(existing.id),
          case_code: existing.case_code,
          status: existing.status,
          current_stage: existing.current_stage,
          detected_at: existing.detected_at,
        },
      });
    }

    let insertResult;
    try {
      [insertResult] = await connection.query(
        `INSERT INTO contract_renewals
           (case_code, old_contract_id, employee_id, department_id_snapshot,
            manager_employee_id_snapshot, detected_by_user_id,
            old_contract_end_date, created_by_user_id, updated_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          caseCode,
          contractId,
          Number(contractRow.employee_id),
          contractRow.department_id_snapshot || null,
          contractRow.manager_employee_id_snapshot || null,
          actorUserId,
          contractRow.end_date,
          actorUserId,
          actorUserId,
        ],
      );
    } catch (error) {
      const message = String(error?.message || "");
      if (
        error?.code === "ER_DUP_ENTRY" &&
        /uk_cr_open_old_contract|open_old_contract_id/.test(message)
      ) {
        throw fail("Hợp đồng đã có hồ sơ tái ký đang mở", 409);
      }
      if (error?.code === "ER_DUP_ENTRY" && /uk_cr_case_code|case_code/.test(message)) {
        throw fail("Mã hồ sơ tái ký bị trùng, vui lòng thử lại", 409);
      }
      if (isSchemaMissingError(error)) {
        throw fail(
          "Chưa có schema lưu hồ sơ tái ký. Cần triển khai migration đã review trước.",
          503,
        );
      }
      throw error;
    }

    let createdRows;
    try {
      [createdRows] = await connection.query(
        `SELECT
           id,
           case_code,
           status,
           current_stage,
           DATE_FORMAT(detected_at, '%Y-%m-%d %H:%i:%s') AS detected_at,
           DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
         FROM contract_renewals
         WHERE id = ?`,
        [insertResult.insertId],
      );
    } catch (error) {
      if (isSchemaMissingError(error)) {
        throw fail(
          "Chưa có schema lưu hồ sơ tái ký. Cần triển khai migration đã review trước.",
          503,
        );
      }
      throw error;
    }

    const created = createdRows[0] || {};
    return {
      case_id: Number(insertResult.insertId),
      case_code: created.case_code || caseCode,
      status: created.status || "DETECTED",
      current_stage: created.current_stage || "STEP_1_DETECTED",
      detected_at: created.detected_at || null,
      created_at: created.created_at || null,
      contract: {
        id: Number(contractRow.contract_id),
        contract_code: contractRow.contract_code,
        end_date: contractRow.end_date,
      },
      employee: {
        id: Number(contractRow.employee_id),
        employee_code: contractRow.employee_code,
        full_name: contractRow.full_name,
      },
      next_action: "POST /contract-renewals/intent-requests",
    };
  });
};
