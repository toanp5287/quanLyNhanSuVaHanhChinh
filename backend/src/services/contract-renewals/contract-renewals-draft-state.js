import { fail } from "./contract-renewals-common.js";

export const findSubmittingDrafter = async (connection, caseId) => {
  const [rows] = await connection.query(
    `SELECT actor_user_id, payload_after
       FROM contract_renewal_logs
      WHERE renewal_case_id = ? AND action_code = 'STEP_9_DRAFT_SUBMITTED_FOR_REVIEW'
      ORDER BY id DESC
      LIMIT 1`,
    [caseId],
  );
  if (!rows.length || !rows[0].actor_user_id) return null;
  return Number(rows[0].actor_user_id);
};

export const readRecordedSignatures = async (connection, caseId) => {
  const [rows] = await connection.query(
    `SELECT action_code, payload_after
       FROM contract_renewal_logs
      WHERE renewal_case_id = ? AND action_code = 'STEP_11_SIGNATURE_RECORDED'
      ORDER BY id ASC`,
    [caseId],
  );
  const result = { COMPANY: null, EMPLOYEE: null };
  rows.forEach((row) => {
    let payload = row.payload_after;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        payload = null;
      }
    }
    const party = payload?.party;
    if (party === "COMPANY" || party === "EMPLOYEE") {
      result[party] = {
        signature_id: Number(payload.signature_id) || null,
        signer_user_id: Number(payload.signer_user_id) || null,
        signer_name: payload.signer_name || null,
        employee_id: Number(payload.employee_id) || null,
        signed_at: payload.signed_at || null,
      };
    }
  });
  return result;
};

export const linkNewContract = async (connection, caseId, contractId) => {
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const [rows] = await connection.query(
    `SELECT id, contract_code FROM contracts
      WHERE id = ? AND renewal_case_id = ? LIMIT 1`,
    [id, caseId],
  );
  if (!rows.length) {
    throw fail("Hợp đồng mới không thuộc hồ sơ tái ký này.", 400);
  }
  await connection.query(
    "UPDATE contract_renewals SET new_contract_id = ? WHERE id = ?",
    [id, caseId],
  );
  return rows[0];
};
