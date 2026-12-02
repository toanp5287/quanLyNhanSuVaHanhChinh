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
const today = () => new Date().toISOString().slice(0, 10);

const proposalDates = (row) => {
  const oldStart = isoDate(row.start_date);
  const oldEnd = isoDate(row.end_date);
  const start = oldEnd ? addDays(oldEnd, 1) : today();
  const duration =
    oldStart && oldEnd ? Math.max(1, (dateValue(oldEnd) - dateValue(oldStart)) / 86400000 + 1) : 365;
  return { start, end: addDays(start, Math.round(duration) - 1) };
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
      throw fail(
        "Hợp đồng không đủ điều kiện tái ký hoặc nằm ngoài phạm vi quản lý.",
        404,
      );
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
    const contractCode = await makeContractCode(connection, caseId, dates.start);
    const [draftResult] = await connection.query(
      `INSERT INTO contracts
        (contract_code, employee_id, contract_type, start_date, end_date,
         signed_salary, insurance_salary, status, approval_status, note,
         renewal_case_id, previous_contract_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'DRAFT', 'DRAFT', ?, ?, ?)`,
      [
        contractCode,
        Number(oldContract.employee_id),
        oldContract.contract_type,
        dates.start,
        dates.end,
        oldContract.signed_salary,
        oldContract.insurance_salary ?? null,
        normalizeText(oldContract.old_note).slice(0, 20000) || null,
        caseId,
        contractId,
      ],
    );
    const draftContractId = Number(draftResult.insertId);
    let inheritedFileId = null;
    if (oldContract.old_file_path) {
      const [fileResult] = await connection.query(
        `INSERT INTO contract_files
          (contract_id, renewal_case_id, version_no, file_name, stored_name,
           file_path, file_ext, mime_type, file_size, uploaded_by,
           uploaded_by_user_id, file_category, file_group_code,
           is_current, checksum_sha256, note)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT_REFERENCE', 'RENEWAL_DRAFT', 1, ?, ?)`,
        [
          draftContractId,
          caseId,
          oldContract.old_file_name,
          oldContract.old_stored_name || oldContract.old_file_name,
          oldContract.old_file_path,
          oldContract.old_file_ext || null,
          oldContract.old_mime_type || null,
          oldContract.old_file_size || null,
          oldContract.old_uploaded_by || null,
          actor.actorUserId,
          oldContract.old_checksum || null,
          `Kế thừa từ hợp đồng ${oldContract.contract_code}; không thay đổi file gốc.`,
        ],
      );
      inheritedFileId = Number(fileResult.insertId);
    }
    await connection.query(
      "UPDATE contract_renewals SET new_contract_id = ?, updated_by_user_id = ? WHERE id = ?",
      [draftContractId, actor.actorUserId, caseId],
    );
    const response = {
      case_id: caseId,
      case_code: caseCode,
      status: "DETECTED",
      current_stage: "STEP_1_DETECTED",
      old_contract: inherited.contract,
      draft_contract: {
        id: draftContractId,
        contract_code: contractCode,
        status: "DRAFT",
        approval_status: "DRAFT",
        start_date: dates.start,
        end_date: dates.end,
        signed_salary: oldContract.signed_salary,
        insurance_salary: oldContract.insurance_salary ?? null,
      },
      inherited,
      inherited_file_id: inheritedFileId,
      next_action: "POST /contract-renewals/intent-requests",
    };
    await insertDraftLog(connection, {
      ...actor,
      caseId,
      stageCode: "STEP_1_DETECTED",
      actionCode: "RENEWAL_STARTED_FROM_CONTRACT",
      fromStatus: null,
      toStatus: "DETECTED",
      relatedContractId: draftContractId,
      relatedFileId: inheritedFileId,
      comment: `Bắt đầu tái ký từ hợp đồng ${oldContract.contract_code}; tạo dự thảo ${contractCode}, giữ nguyên hợp đồng gốc.`,
      payloadAfter: response,
    });
    return response;
  });
};
