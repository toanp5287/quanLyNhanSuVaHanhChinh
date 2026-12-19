import crypto from "node:crypto";
import {
  DEFAULT_EXPIRING_WITHIN_DAYS,
  fail,
  isHrRenewalRole,
  normalizeText,
  parsePositiveInt,
  runInTransaction,
} from "./contract-renewals-common.js";
import { buildBaseConditions } from "./contract-renewals-candidates.js";
import {
  appendRenewalReadinessConditions,
  assertStartRenewalSchema,
  evaluateRenewalEligibility,
} from "./contract-renewals-eligibility.js";
import {
  draftActorContext,
  insertDraftLog,
} from "./contract-renewals-draft-access.js";

const isoDate = (value) => normalizeText(value).slice(0, 10) || null;
const dateValue = (value) => {
  const [year, month, day] = String(value).split("-").map(Number);
  return Date.UTC(year, month - 1, day);
};
const addDays = (value, days) =>
  new Date(dateValue(value) + days * 86400000).toISOString().slice(0, 10);
const addMonthsMinusOneDay = (value, months) => {
  const [year, month, day] = String(value).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, day - 1))
    .toISOString()
    .slice(0, 10);
};
const today = () => new Date().toISOString().slice(0, 10);

const CONTRACT_TYPE_MONTHS = {
  FIXED_TERM_1Y: 12,
  FIXED_TERM_2Y: 24,
  FIXED_TERM_3Y: 36,
};

const proposalDates = (row) => {
  const oldStart = isoDate(row.start_date);
  const oldEnd = isoDate(row.end_date);
  const start = oldEnd ? addDays(oldEnd, 1) : today();
  const type = String(row.contract_type || "").trim().toUpperCase();
  if (type === "INDEFINITE") {
    return { start, end: null };
  }
  if (CONTRACT_TYPE_MONTHS[type]) {
    return { start, end: addMonthsMinusOneDay(start, CONTRACT_TYPE_MONTHS[type]) };
  }
  let duration = 365;
  if (oldStart && oldEnd) {
    const diff = Math.round((dateValue(oldEnd) - dateValue(oldStart)) / 86400000) + 1;
    if (diff > 0 && diff <= 1096) duration = diff;
  }
  return { start, end: addDays(start, duration - 1) };
};

const json = (value) => (value ? JSON.stringify(value) : null);

const makeContractCode = async (connection, caseId, startDate) => {
  const year = String(startDate || today()).slice(0, 4);
  for (let sequence = 1; sequence <= 20; sequence += 1) {
    const code = `HD-${year}-${String(caseId).padStart(6, "0")}-${String(sequence).padStart(2, "0")}`;
    const [rows] = await connection.query(
      "SELECT id FROM contracts WHERE contract_code = ? LIMIT 1",
      [code],
    );
    if (!rows.length) return code;
  }
  throw fail("Không thể tạo mã hợp đồng mới duy nhất.", 409);
};

export const startRenewalFromContract = async (user, body = {}) => {
  if (!isHrRenewalRole(user)) {
    throw fail("Chỉ HR được tạo hồ sơ tái ký.", 403);
  }
  const contractId = parsePositiveInt(body.contract_id);
  if (!contractId) throw fail("Hợp đồng không hợp lệ");
  await assertStartRenewalSchema();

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
  const actor = draftActorContext(user, null);
  const caseCode = `CR-${Date.now()}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;

  return runInTransaction(async (connection) => {
    const [contractRows] = await connection.query(
      `SELECT c.id AS contract_id, c.contract_code, c.contract_type,
              DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
              c.signed_salary, c.insurance_salary, c.note AS old_note,
              e.id AS employee_id, e.employee_code, e.full_name,
              e.department_id, e.position_id, e.manager_id, e.meal_fuel_allowance,
              COALESCE(d.department_name, d.name) AS department_name,
              COALESCE(p.position_name, p.name, p.title) AS position_title,
              p.position_allowance,
              (SELECT cf.file_name FROM contract_files cf WHERE cf.contract_id = c.id ORDER BY cf.id DESC LIMIT 1) AS old_file_name,
              (SELECT cf.stored_name FROM contract_files cf WHERE cf.contract_id = c.id ORDER BY cf.id DESC LIMIT 1) AS old_stored_name,
              (SELECT cf.file_path FROM contract_files cf WHERE cf.contract_id = c.id ORDER BY cf.id DESC LIMIT 1) AS old_file_path,
              (SELECT cf.file_ext FROM contract_files cf WHERE cf.contract_id = c.id ORDER BY cf.id DESC LIMIT 1) AS old_file_ext,
              (SELECT cf.mime_type FROM contract_files cf WHERE cf.contract_id = c.id ORDER BY cf.id DESC LIMIT 1) AS old_mime_type,
              (SELECT cf.file_size FROM contract_files cf WHERE cf.contract_id = c.id ORDER BY cf.id DESC LIMIT 1) AS old_file_size,
              (SELECT cf.uploaded_by FROM contract_files cf WHERE cf.contract_id = c.id ORDER BY cf.id DESC LIMIT 1) AS old_uploaded_by,
              (SELECT cf.checksum_sha256 FROM contract_files cf WHERE cf.contract_id = c.id ORDER BY cf.id DESC LIMIT 1) AS old_checksum
         FROM contracts c
         INNER JOIN employees e ON e.id = c.employee_id
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN positions p ON p.id = e.position_id
        WHERE ${conditions.join(" AND ")}
          AND c.start_date IS NOT NULL AND c.id = ?
        FOR UPDATE`,
      [...params, contractId],
    );
    const oldContract = contractRows[0];
    if (!oldContract) {
      const check = await evaluateRenewalEligibility(user, contractId);
      const specificReason =
        check?.reasons?.length > 0
          ? check.reasons.join(" ")
          : check?.reason ||
            "Hợp đồng không đủ điều kiện tái ký hoặc nằm ngoài phạm vi quản lý.";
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

    const [openCaseRows] = await connection.query(
      `SELECT id, case_code, status, current_stage,
              DATE_FORMAT(detected_at, '%Y-%m-%d %H:%i:%s') AS detected_at,
              new_contract_id
         FROM contract_renewals WHERE old_contract_id = ? AND is_open = 1`,
      [contractId],
    );
    if (openCaseRows.length) {
      const existing = openCaseRows[0];
      const [draftRows] = await connection.query(
        `SELECT id, contract_code, status, approval_status FROM contracts
          WHERE renewal_case_id = ? LIMIT 1`,
        [existing.id],
      );
      throw fail("Hợp đồng đã có đợt tái ký đang mở, không tạo trùng.", 409, {
        existing_case: {
          id: Number(existing.id),
          case_code: existing.case_code,
          status: existing.status,
          current_stage: existing.current_stage,
          detected_at: existing.detected_at,
        },
        existing_draft_contract: draftRows[0]
          ? {
              id: Number(draftRows[0].id),
              contract_code: draftRows[0].contract_code,
              status: draftRows[0].status,
              approval_status: draftRows[0].approval_status,
            }
          : null,
      });
    }

    const dates = proposalDates(oldContract);
    const inherited = {
      employee: {
        id: Number(oldContract.employee_id),
        employee_code: oldContract.employee_code,
        full_name: oldContract.full_name,
      },
      department: oldContract.department_name || null,
      position: oldContract.position_title || null,
      contract: {
        id: Number(oldContract.contract_id),
        contract_code: oldContract.contract_code,
        contract_type: oldContract.contract_type,
        start_date: oldContract.start_date,
        end_date: oldContract.end_date,
        signed_salary: oldContract.signed_salary,
        insurance_salary: oldContract.insurance_salary,
      },
      file: oldContract.old_file_name
        ? {
            file_name: oldContract.old_file_name,
            stored_name: oldContract.old_stored_name || null,
            file_path: oldContract.old_file_path || null,
          }
        : null,
    };
    const managerSnapshotId =
      oldContract.manager_id &&
      Number(oldContract.manager_id) !== Number(oldContract.employee_id)
        ? Number(oldContract.manager_id)
        : null;
    const [caseResult] = await connection.query(
      `INSERT INTO contract_renewals
        (case_code, old_contract_id, employee_id, department_id_snapshot,
         manager_employee_id_snapshot, detected_by_user_id, old_contract_end_date,
         created_by_user_id, updated_by_user_id, proposed_contract_type,
         proposed_start_date, proposed_end_date, proposed_signed_salary,
         proposed_insurance_salary, proposed_allowances_json, proposed_job_title,
         proposed_job_details_json, proposed_work_location_json,
         proposed_working_time_json, proposed_insurance_json,
         proposed_changes_json, proposal_note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        caseCode,
        contractId,
        Number(oldContract.employee_id),
        oldContract.department_id || null,
        managerSnapshotId,
        actor.actorUserId,
        oldContract.end_date || null,
        actor.actorUserId,
        actor.actorUserId,
        oldContract.contract_type,
        dates.start,
        dates.end,
        oldContract.signed_salary,
        oldContract.insurance_salary ?? null,
        json({
          meal_fuel_allowance: oldContract.meal_fuel_allowance ?? null,
          position_allowance: oldContract.position_allowance ?? null,
        }),
        oldContract.position_title || null,
        json({
          old_contract_code: oldContract.contract_code,
          old_note: oldContract.old_note || null,
          old_file_name: oldContract.old_file_name || null,
          department_name: oldContract.department_name || null,
        }),
        null,
        null,
        json({ insurance_salary: oldContract.insurance_salary ?? null }),
        json({ inherited_from_contract_id: contractId, inherited_at: new Date() }),
        normalizeText(oldContract.old_note).slice(0, 20000) || null,
      ],
    );
    const caseId = Number(caseResult.insertId);
    const response = {
      case_id: caseId,
      case_code: caseCode,
      status: "DETECTED",
      current_stage: "STEP_1_DETECTED",
      old_contract: inherited.contract,
      draft_contract: null,
      inherited,
      inherited_file_id: null,
      next_action: "POST /contract-renewals/intent-requests",
    };
    await insertDraftLog(connection, {
      ...actor,
      caseId,
      stageCode: "STEP_1_DETECTED",
      actionCode: "RENEWAL_STARTED_FROM_CONTRACT",
      fromStatus: null,
      toStatus: "DETECTED",
      relatedContractId: contractId,
      relatedFileId: null,
      comment: `Bắt đầu hồ sơ tái ký ${caseCode} từ hợp đồng ${oldContract.contract_code}; chưa tạo hợp đồng mới cho tới khi nhân viên đồng ý và quản lý trực tiếp phê duyệt.`,
      payloadAfter: response,
    });
    return response;
  });
};
