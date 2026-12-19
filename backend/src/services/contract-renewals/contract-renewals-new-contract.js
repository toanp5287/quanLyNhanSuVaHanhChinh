import {
  DRAFT_ACTION,
  DRAFT_STAGE,
} from "./contract-renewals-draft-common.js";
import { insertDraftLog } from "./contract-renewals-draft-access.js";
import {
  CONDITION_CONFIRM_STAGE_CODE,
  CONDITION_DISPUTED_STAGE_CODE,
  fail,
  isContinueEvaluationResult,
  isStopEvaluationResult,
  normalizeText,
} from "./contract-renewals-common.js";
import { schemaFailure } from "./contract-renewals-proposals-common.js";

const CASE_SQL = `
  SELECT cr.id AS case_id, cr.case_code, cr.employee_id,
         cr.old_contract_id, cr.new_contract_id,
         cr.status, cr.current_stage, cr.result_code,
         cr.approval_status, cr.employee_intent, cr.manager_recommendation,
         cr.evaluation_snapshot,
         cr.proposed_contract_type,
         DATE_FORMAT(cr.proposed_start_date, '%Y-%m-%d') AS proposed_start_date,
         DATE_FORMAT(cr.proposed_end_date, '%Y-%m-%d') AS proposed_end_date,
         cr.proposed_signed_salary, cr.proposed_insurance_salary,
         cr.proposal_reason, cr.proposal_note,
         c.contract_code AS old_contract_code,
         c.insurance_salary AS old_insurance_salary,
         c.note AS old_note
    FROM contract_renewals cr
    INNER JOIN contracts c ON c.id = cr.old_contract_id
   WHERE cr.id = ? AND cr.is_open = 1
   LIMIT 1 FOR UPDATE
`;

const extractConditionalGoals = (snapshotRaw) => {
  if (!snapshotRaw) return "";
  try {
    const obj = typeof snapshotRaw === "object" ? snapshotRaw : JSON.parse(snapshotRaw);
    return normalizeText(obj?.conditional_goals);
  } catch {
    return "";
  }
};

const composeRenewalContractNote = (row) => {
  const baseNote = normalizeText(row.proposal_note || row.proposal_reason || row.old_note);
  const conditionalGoals = extractConditionalGoals(row.evaluation_snapshot);
  if (conditionalGoals && !baseNote.includes(conditionalGoals)) {
    const prefix = `[Tái ký có điều kiện - Mục tiêu KPI]: ${conditionalGoals}`;
    return (baseNote ? `${prefix}\n\n${baseNote}` : prefix).slice(0, 20000);
  }
  return baseNote.slice(0, 20000) || null;
};

const requiredProposalFields = (row) => {
  const missing = [];
  if (!normalizeText(row.proposed_contract_type)) missing.push("loại hợp đồng đề xuất");
  if (!normalizeText(row.proposed_start_date)) missing.push("ngày bắt đầu đề xuất");
  if (!normalizeText(row.proposed_end_date)) missing.push("ngày kết thúc đề xuất");
  if (row.proposed_signed_salary === null || row.proposed_signed_salary === undefined) {
    missing.push("lương ký đề xuất");
  }
  return missing;
};

const makeContractCode = async (connection, caseId, startDate) => {
  const year = String(startDate || new Date().toISOString().slice(0, 10)).slice(0, 4);
  for (let sequence = 1; sequence <= 20; sequence += 1) {
    const code = `HD-${year}-${String(caseId).padStart(6, "0")}-${String(sequence).padStart(2, "0")}`;
    const [rows] = await connection.query(
      "SELECT id FROM contracts WHERE contract_code = ? LIMIT 1",
      [code],
    );
    if (!rows.length) return code;
  }
  throw fail("Không thể tạo mã hợp đồng mới duy nhất cho hồ sơ này.", 409);
};

const loadCase = async (connection, caseId) => {
  const [rows] = await connection.query(CASE_SQL, [caseId]);
  const row = rows[0];
  if (!row) throw fail("Không tìm thấy hồ sơ tái ký đang mở.", 404);
  return row;
};

const promoteDraftValues = (row) => {
  const insuranceSalary =
    row.proposed_insurance_salary ?? row.old_insurance_salary ?? null;
  return [
    row.proposed_contract_type,
    row.proposed_start_date,
    row.proposed_end_date,
    row.proposed_signed_salary,
    insuranceSalary,
    composeRenewalContractNote(row),
  ];
};

const promoteDraftContract = async (connection, row, contract, actorUserId) => {
  const contractId = Number(contract.id);
  await connection.query(
    `UPDATE contracts
        SET contract_type = ?, start_date = ?, end_date = ?,
            signed_salary = ?, insurance_salary = ?, note = ?,
            status = CASE WHEN status IN ('ACTIVE', 'SIGNED') THEN status ELSE 'DRAFT' END,
            approval_status = CASE
              WHEN approval_status IN ('PENDING_EMPLOYEE_SIGN', 'EMPLOYEE_SIGNED', 'PENDING_APPROVAL', 'APPROVED', 'SIGNED')
                THEN approval_status
              ELSE 'DRAFT'
            END,
            renewal_case_id = ?, previous_contract_id = ?
      WHERE id = ?`,
    [...promoteDraftValues(row), row.case_id, row.old_contract_id, contractId],
  );
  if (!row.new_contract_id) {
    await connection.query(
      "UPDATE contract_renewals SET new_contract_id = ?, updated_by_user_id = ? WHERE id = ?",
      [contractId, actorUserId || null, row.case_id],
    );
  }
  const response = {
    contract_id: contractId,
    contract_code: contract.contract_code,
    old_contract_id: Number(row.old_contract_id),
    case_id: Number(row.case_id),
    status: "DRAFT",
    effective_date: null,
    created: false,
    prepared_from_draft: true,
  };
  await insertDraftLog(connection, {
    caseId: row.case_id,
    actorUserId: actorUserId || null,
    actorEmployeeId: null,
    actorRoleId: null,
    stageCode: DRAFT_STAGE,
    actionCode: "NEW_CONTRACT_PREPARED",
    fromStatus: "DRAFT",
    toStatus: "PENDING_SIGN",
    relatedContractId: contractId,
    comment: `Cập nhật bản dự thảo ${contract.contract_code} theo đề xuất đã phê duyệt; giữ nguyên hợp đồng cũ ${row.old_contract_code || ""}.`,
    payloadAfter: response,
  });
  return response;
};

export const discardRenewalDraftContract = async (
  connection,
  caseId,
  actorUserId = null,
) => {
  const [caseRows] = await connection.query(
    "SELECT new_contract_id FROM contract_renewals WHERE id = ? LIMIT 1",
    [caseId],
  );
  const linkedId = caseRows[0]?.new_contract_id
    ? Number(caseRows[0].new_contract_id)
    : null;

  const [draftRows] = await connection.query(
    `SELECT id, status, approval_status
       FROM contracts
      WHERE (renewal_case_id = ?${linkedId ? " OR id = ?" : ""})
        AND COALESCE(approval_status, '') <> 'SIGNED'
        AND COALESCE(status, '') IN ('DRAFT', 'PENDING_SIGN', 'CANCELLED')`,
    linkedId ? [caseId, linkedId] : [caseId],
  );

  await connection.query(
    `UPDATE contract_renewals
        SET new_contract_id = NULL,
            updated_by_user_id = COALESCE(?, updated_by_user_id)
      WHERE id = ?`,
    [actorUserId || null, caseId],
  );

  for (const draft of draftRows) {
    const draftId = Number(draft.id);
    if (!draftId) continue;
    await connection
      .query(
        `UPDATE contract_renewal_logs
            SET related_contract_id = NULL
          WHERE related_contract_id = ?`,
        [draftId],
      )
      .catch(() => {});
    await connection
      .query("DELETE FROM contract_files WHERE contract_id = ?", [draftId])
      .catch(() => {});
    try {
      await connection.query("DELETE FROM contracts WHERE id = ?", [draftId]);
    } catch {
      await connection
        .query(
          `UPDATE contracts
              SET status = 'CANCELLED',
                  approval_status = 'REJECTED',
                  renewal_case_id = NULL,
                  previous_contract_id = NULL
            WHERE id = ?`,
          [draftId],
        )
        .catch(() => {});
    }
  }

  return draftRows.map((d) => Number(d.id));
};

export const ensureRenewalContract = async (connection, caseId, actorUserId) => {
  try {
    const row = await loadCase(connection, caseId);
    const caseStatus = normalizeText(row.status).toUpperCase();
    const resultCode = normalizeText(row.result_code).toUpperCase();
    const approval = normalizeText(row.approval_status).toUpperCase();
    const employeeDeclined = normalizeText(row.employee_intent) === "Không đồng ý";
    const managerStopped = isStopEvaluationResult(row.manager_recommendation);
    if (
      employeeDeclined ||
      managerStopped ||
      approval === "REJECTED" ||
      ["NOT_RENEWED", "REJECTED"].includes(caseStatus) ||
      ["EMPLOYEE_DECLINED", "COMPANY_NOT_RENEWED", "COMPANY_REJECTED"].includes(resultCode)
    ) {
      throw fail(
        "Hồ sơ đã bị nhân viên hoặc quản lý từ chối tái ký, không được tạo hợp đồng mới.",
        409,
      );
    }
    const currentStage = normalizeText(row.current_stage).toUpperCase();
    if (
      currentStage === CONDITION_CONFIRM_STAGE_CODE ||
      currentStage === CONDITION_DISPUTED_STAGE_CODE
    ) {
      throw fail(
        "Đang chờ nhân viên xác nhận đồng ý điều kiện tái ký trước khi tạo hợp đồng mới.",
        409,
      );
    }
    if (row.new_contract_id) {
      const [existingRows] = await connection.query(
        "SELECT id, contract_code FROM contracts WHERE id = ? LIMIT 1",
        [row.new_contract_id],
      );
      if (existingRows.length) {
        return promoteDraftContract(connection, row, existingRows[0], actorUserId);
      }
    }
    const [draftRows] = await connection.query(
      `SELECT id, contract_code FROM contracts
        WHERE renewal_case_id = ? OR previous_contract_id = ?
        ORDER BY id DESC LIMIT 1`,
      [row.case_id, row.old_contract_id],
    );
    if (draftRows.length) {
      return promoteDraftContract(connection, row, draftRows[0], actorUserId);
    }
    const missing = requiredProposalFields(row);
    if (missing.length) {
      throw fail(`Thiếu dữ liệu đề xuất đã duyệt: ${missing.join(", ")}.`, 422, {
        missing_fields: missing,
      });
    }
    const contractCode = await makeContractCode(
      connection,
      row.case_id,
      row.proposed_start_date,
    );
    const note = composeRenewalContractNote(row);
    const insuranceSalary =
      row.proposed_insurance_salary ?? row.old_insurance_salary ?? null;
    const [result] = await connection.query(
      `INSERT INTO contracts
         (contract_code, employee_id, contract_type, start_date, end_date,
          signed_salary, insurance_salary, status, approval_status, note,
          renewal_case_id, previous_contract_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'DRAFT', 'DRAFT', ?, ?, ?)`,
      [
        contractCode,
        Number(row.employee_id),
        row.proposed_contract_type,
        row.proposed_start_date,
        row.proposed_end_date,
        row.proposed_signed_salary,
        insuranceSalary,
        note,
        row.case_id,
        row.old_contract_id,
      ],
    );
    const contractId = Number(result.insertId);
    await connection.query(
      "UPDATE contract_renewals SET new_contract_id = ?, updated_by_user_id = ? WHERE id = ?",
      [contractId, actorUserId || null, row.case_id],
    );
    const response = {
      contract_id: contractId,
      contract_code: contractCode,
      old_contract_id: Number(row.old_contract_id),
      case_id: Number(row.case_id),
      status: "PENDING_SIGN",
      effective_date: null,
      created: true,
    };
    await insertDraftLog(connection, {
      caseId: row.case_id,
      actorUserId: actorUserId || null,
      actorEmployeeId: null,
      actorRoleId: null,
      stageCode: DRAFT_STAGE,
      actionCode: DRAFT_ACTION.NEW_CONTRACT_CREATED,
      fromStatus: "APPROVED",
      toStatus: "PENDING_SIGN",
      relatedContractId: contractId,
      comment: `Tạo hợp đồng mới ${contractCode} từ đề xuất đã phê duyệt; giữ nguyên hợp đồng cũ ${row.old_contract_code || ""}.`,
      payloadAfter: response,
    });
    return response;
  } catch (error) {
    if (error.status) throw error;
    throw schemaFailure(error, "tạo hợp đồng mới sau phê duyệt");
  }
};

export const activateRenewalContract = async (
  connection,
  caseId,
  contractId,
  signedAt,
  actorUserId,
  signatures = {},
) => {
  try {
    const row = await loadCase(connection, caseId);
    if (Number(row.new_contract_id) !== Number(contractId)) {
      throw fail("Hợp đồng mới không thuộc hồ sơ tái ký này.", 409);
    }
    const [contractRows] = await connection.query(
      `SELECT c.id, c.employee_id, c.contract_code, c.start_date,
              c.signed_salary, c.insurance_salary,
              e.insurance_salary AS current_insurance_salary
         FROM contracts c
         INNER JOIN employees e ON e.id = c.employee_id
        WHERE c.id = ? LIMIT 1`,
      [contractId],
    );
    const contract = contractRows[0];
    if (!contract) throw fail("Không tìm thấy hợp đồng mới cần kích hoạt.", 404);
    const effectiveDate = normalizeText(row.proposed_start_date) || normalizeText(contract.start_date) || null;
    if (!effectiveDate) throw fail("Thiếu ngày hiệu lực của hợp đồng mới.", 422);
    await connection.query(
      `UPDATE contracts
          SET status = 'ACTIVE', approval_status = 'SIGNED',
              effective_date = ?, signed_at = ?,
              signed_by_company_user_id = ?, signed_by_company_name = ?,
              signed_by_employee_id = ?, signed_by_employee_name = ?
        WHERE id = ?`,
      [
        effectiveDate,
        signedAt || new Date().toISOString().slice(0, 19).replace("T", " "),
        signatures.COMPANY?.signer_user_id || null,
        signatures.COMPANY?.signer_name || null,
        signatures.EMPLOYEE?.employee_id || null,
        signatures.EMPLOYEE?.signer_name || null,
        contractId,
      ],
    );
    await connection.query(
      `UPDATE contracts
          SET superseded_at = COALESCE(superseded_at, NOW())
        WHERE id = ?`,
      [row.old_contract_id],
    );
    const salaryUpdated = effectiveDate <= new Date().toISOString().slice(0, 10);
    if (salaryUpdated) {
      await connection.query(
        `UPDATE employees
            SET base_salary = ?, insurance_salary = ?
          WHERE id = ?`,
        [
          contract.signed_salary,
          contract.insurance_salary ?? contract.current_insurance_salary ?? null,
          contract.employee_id,
        ],
      );
    }
    const response = {
      contract_id: Number(contractId),
      contract_code: contract.contract_code,
      effective_date: effectiveDate,
      status: "ACTIVE",
      salary_updated: salaryUpdated,
      salary_update_deferred: !salaryUpdated,
    };
    await insertDraftLog(connection, {
      caseId,
      actorUserId: actorUserId || null,
      actorEmployeeId: null,
      actorRoleId: null,
      stageCode: DRAFT_STAGE,
      actionCode: DRAFT_ACTION.CONTRACT_ACTIVATED,
      fromStatus: "PENDING_SIGN",
      toStatus: "ACTIVE",
      relatedContractId: Number(contractId),
      comment: `Kích hoạt hợp đồng mới ${contract.contract_code} từ ngày ${effectiveDate}; hợp đồng cũ không bị ghi đè.`,
      payloadAfter: response,
    });
    return response;
  } catch (error) {
    if (error.status) throw error;
    throw schemaFailure(error, "kích hoạt hợp đồng mới sau ký");
  }
};
