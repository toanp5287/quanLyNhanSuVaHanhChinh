import { db } from "../../config/database.js";
import {
  buildScopeClause,
  deriveDisplayStatus,
  isFixedTermSql,
  isIndefiniteContractType,
  isSchemaMissingError,
} from "./contract-renewals-common.js";
import {
  buildContractTypeFilterSql,
  expiringThresholdDaysSql,
  isTimeLimitedSql,
} from "../contracts/contract-lifecycle-rules.js";
import { appendRenewalReadinessConditions } from "./contract-renewals-eligibility.js";
import { ensureDeclineSchema } from "./contract-renewals-decline.service.js";

export const buildBaseConditions = (user, filters) => {
  const scope = buildScopeClause(user);
  const conditions = [scope.clause];
  const params = [...scope.params];

  // Cho phép đủ 7/8 loại hợp đồng có thời hạn (chỉ loại trừ Không xác định thời hạn)
  conditions.push(isTimeLimitedSql("c"));

  if (filters.status === "ALL") {
    conditions.push("c.status IN ('ACTIVE', 'EXPIRING_SOON', 'EXPIRED')");
  } else if (filters.status === "EMPLOYEE_DECLINED") {
    conditions.push("c.status IN ('ACTIVE', 'EXPIRING_SOON', 'EXPIRED')");
    conditions.push(
      `EXISTS (
         SELECT 1 FROM contract_renewals cr_dec
          WHERE cr_dec.old_contract_id = c.id
            AND cr_dec.is_open = 1
            AND (cr_dec.status = 'EMPLOYEE_DECLINED' OR cr_dec.employee_review_status = 'EMPLOYEE_DECLINED')
       )`,
    );
  } else if (filters.status === "EXPIRING_SOON") {
    conditions.push("c.status IN ('ACTIVE', 'EXPIRING_SOON')");
  } else if (filters.status === "EXPIRED") {
    conditions.push("c.status IN ('ACTIVE', 'EXPIRING_SOON', 'EXPIRED')");
  } else {
    conditions.push("c.status = ?");
    params.push(filters.status);
  }

  if (filters.departmentId) {
    conditions.push("e.department_id = ?");
    params.push(filters.departmentId);
  }

  if (filters.contractType && !isIndefiniteContractType(filters.contractType)) {
    const typeFilter = buildContractTypeFilterSql(filters.contractType, "c");
    if (typeFilter) {
      conditions.push(typeFilter.sql);
      params.push(...typeFilter.params);
    }
  }

  if (filters.keyword) {
    const like = `%${filters.keyword}%`;
    conditions.push(
      "(c.contract_code LIKE ? OR e.employee_code LIKE ? OR e.full_name LIKE ?)",
    );
    params.push(like, like, like);
  }

  const asOfExpr = filters.asOfDate ? "DATE(?)" : "CURDATE()";
  if (filters.asOfDate) params.push(filters.asOfDate);
  if (filters.status === "EXPIRED") {
    conditions.push(`c.end_date < ${asOfExpr}`);
  } else {
    conditions.push(
      `DATEDIFF(c.end_date, ${asOfExpr}) <= GREATEST(${expiringThresholdDaysSql("c")}, ?)`,
    );
    params.push(Number(filters.expiringWithinDays || 0));
  }

  return {
    conditions,
    params,
    asOfExpr,
    selectAsOfParams: filters.asOfDate ? [filters.asOfDate] : [],
  };
};

const CANDIDATE_SELECT = `
  SELECT
    c.id AS contract_id,
    c.contract_code,
    c.contract_type,
    DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
    DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
    c.status AS contract_status,
    c.signed_salary,
    c.insurance_salary,
    c.note,
    e.id AS employee_id,
    e.employee_code,
    e.full_name,
    DATE_FORMAT(e.hire_date, '%Y-%m-%d') AS hire_date,
    e.work_status AS employee_work_status,
    e.manager_id,
    mgr.employee_code AS manager_code,
    mgr.full_name AS manager_name,
    e.department_id,
    d.department_code,
    d.name AS department_name,
    e.position_id,
    p.position_code,
    p.title AS position_title,
    DATEDIFF(c.end_date, __AS_OF_EXPR__) AS days_until_end
  FROM contracts c
  INNER JOIN employees e ON e.id = c.employee_id
  LEFT JOIN employees mgr ON mgr.id = e.manager_id
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN positions p ON p.id = e.position_id
  LEFT JOIN contract_renewals cr_pri ON cr_pri.old_contract_id = c.id AND cr_pri.is_open = 1
`;

export const getContractRenewalCandidates = async (user, filters) => {
  await ensureDeclineSchema();
  const { conditions, params, asOfExpr, selectAsOfParams } = buildBaseConditions(
    user,
    filters,
  );
  await appendRenewalReadinessConditions(conditions, params);
  const whereClause = `WHERE ${conditions.join(" AND ")}`;
  const selectSql = CANDIDATE_SELECT.replaceAll("__AS_OF_EXPR__", asOfExpr);

  const countSql = `
    SELECT COUNT(*) AS total
    FROM contracts c
    INNER JOIN employees e ON e.id = c.employee_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN positions p ON p.id = e.position_id
    ${whereClause}
  `;

  const [countRows] = await db.query(countSql, params);
  const total = Number(countRows[0]?.total || 0);

  const dataSql = `
    ${selectSql}
    ${whereClause}
    ORDER BY
      (COALESCE(cr_pri.status, '') = 'EMPLOYEE_DECLINED' OR COALESCE(cr_pri.employee_review_status, '') = 'EMPLOYEE_DECLINED') DESC,
      c.end_date ASC,
      FIELD(c.status, 'EXPIRING_SOON', 'ACTIVE'),
      e.employee_code ASC,
      c.id ASC
    LIMIT ? OFFSET ?
  `;

  const [rows] = await db.query(dataSql, [
    ...selectAsOfParams,
    ...params,
    filters.limit,
    filters.offset,
  ]);

  const employeeIds = [
    ...new Set(rows.map((row) => row.employee_id).filter(Boolean)),
  ];
  let definiteTermCountByEmployee = new Map();

  if (employeeIds.length) {
    const placeholders = employeeIds.map(() => "?").join(", ");
    const [countByEmpRows] = await db.query(
      `SELECT employee_id, COUNT(*) AS definite_term_count
       FROM contracts
       WHERE employee_id IN (${placeholders})
         AND ${isFixedTermSql()}
       GROUP BY employee_id`,
      employeeIds,
    );
    definiteTermCountByEmployee = new Map(
      countByEmpRows.map((row) => [
        Number(row.employee_id),
        Number(row.definite_term_count || 0),
      ]),
    );
  }

  const contractIds = [
    ...new Set(rows.map((row) => Number(row.contract_id)).filter(Boolean)),
  ];
  let renewalCaseByContract = new Map();

  if (contractIds.length) {
    try {
      const placeholders = contractIds.map(() => "?").join(", ");
      const [caseRows] = await db.query(
        `SELECT
           id,
           case_code,
           old_contract_id,
           status,
           current_stage,
           employee_review_status,
           decline_reason,
           DATE_FORMAT(declined_at, '%Y-%m-%d %H:%i:%s') AS declined_at,
           COALESCE(renewal_round, 1) AS renewal_round,
           DATE_FORMAT(response_due_at, '%Y-%m-%d %H:%i') AS response_due_at,
           employee_intent,
           employee_intent_note,
           DATE_FORMAT(employee_responded_at, '%Y-%m-%d %H:%i') AS employee_responded_at
          FROM contract_renewals
         WHERE is_open = 1 AND old_contract_id IN (${placeholders})`,
        contractIds,
      );
      renewalCaseByContract = new Map(
        caseRows.map((row) => [
          Number(row.old_contract_id),
          {
            id: Number(row.id),
            case_code: row.case_code,
            status: row.status,
            current_stage: row.current_stage,
            employee_review_status: row.employee_review_status || null,
            decline_reason: row.decline_reason || null,
            declined_at: row.declined_at || null,
            renewal_round: Number(row.renewal_round || 1),
            response_due_at: row.response_due_at,
            employee_intent: row.employee_intent || null,
            employee_intent_note: row.employee_intent_note || null,
            employee_responded_at: row.employee_responded_at || null,
          },
        ]),
      );
    } catch (error) {
      if (!isSchemaMissingError(error)) throw error;
    }
  }

  const candidates = rows.map((row) => {
    const daysUntilEnd =
      row.days_until_end === null ? null : Number(row.days_until_end);
    const displayStatus = deriveDisplayStatus(
      daysUntilEnd,
      filters.expiringWithinDays,
    );
    const definiteTermSignedCount =
      definiteTermCountByEmployee.get(Number(row.employee_id)) ?? null;

    return {
      contract: {
        id: row.contract_id,
        contract_code: row.contract_code,
        contract_type: row.contract_type,
        start_date: row.start_date,
        end_date: row.end_date,
        status: row.contract_status,
        display_status: displayStatus,
        status_basis: "derived_from_end_date",
        signed_salary: row.signed_salary,
        insurance_salary: row.insurance_salary,
        note: row.note,
        days_until_end: daysUntilEnd,
      },
      employee: {
        id: row.employee_id,
        employee_code: row.employee_code,
        full_name: row.full_name,
        hire_date: row.hire_date,
        work_status: row.employee_work_status,
        manager: {
          id: row.manager_id || null,
          employee_code: row.manager_code || null,
          full_name: row.manager_name || null,
        },
        department: row.department_id
          ? {
              id: row.department_id,
              department_code: row.department_code,
              name: row.department_name,
            }
          : null,
        position: row.position_id
          ? {
              id: row.position_id,
              position_code: row.position_code,
              title: row.position_title,
            }
          : null,
      },
      renewal_review: {
        definite_term_signed_count: definiteTermSignedCount,
        definite_term_signed_count_basis:
          "Đếm theo hợp đồng xác định thời hạn trong bảng contracts (FIXED_TERM hoặc 'Xác định thời hạn ...'). Đây là số liệu tham khảo, chưa bao gồm kiểm tra ngoại lệ pháp lý.",
        requires_hr_review: true,
        special_case_flags: [],
        review_notes: [
          "Cần HR kiểm tra Điều 20/149/151/177, số lần ký HĐXĐTH, ngoại lệ và các trường hợp đặc biệt theo taiKyHopDong1.md.",
        ],
      },
      renewal_case: renewalCaseByContract.get(Number(row.contract_id)) || null,
    };
  });

  return {
    total,
    page: filters.page,
    limit: filters.limit,
    total_pages: total === 0 ? 0 : Math.ceil(total / filters.limit),
    candidates,
  };
};
