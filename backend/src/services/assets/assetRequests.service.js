import { db } from "../../config/database.js";
import { ensureRecruitmentAssetSchema } from "../recruitment/schema.js";

const ASSET_REQUEST_STATUSES = new Set(["pending", "handed_over", "cancelled"]);

const parseJsonField = (val, fallback = []) => {
  if (val == null) return fallback;
  if (typeof val === "object") return val;
  try {
    const parsed = JSON.parse(val);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
};

const normalizeText = (value) => String(value ?? "").trim();

const mapAssetRequestRow = (row) => {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id),
    contract_id: Number(row.contract_id),
    candidate_id: row.candidate_id ? Number(row.candidate_id) : null,
    recommended_kit_json: parseJsonField(row.recommended_kit_json, []),
    assigned_assets_json: parseJsonField(row.assigned_assets_json, []),
  };
};

const ASSET_REQUEST_SELECT = `
  SELECT ar.id, ar.contract_id, ar.candidate_id,
         ar.employee_name, ar.department,
         DATE_FORMAT(ar.start_date, '%Y-%m-%d') AS start_date,
         ar.recommended_kit_json, ar.assigned_assets_json,
         ar.handover_note, ar.status, ar.handed_over_by,
         DATE_FORMAT(ar.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
         DATE_FORMAT(ar.handed_over_at, '%Y-%m-%d %H:%i:%s') AS handed_over_at,
         c.contract_code, c.contract_type, c.status AS contract_status,
         c.approval_status AS contract_approval_status,
         e.employee_code, e.email AS employee_email, e.phone AS employee_phone,
         p.title AS position_name,
         hb.full_name AS handed_over_by_name
    FROM asset_requests ar
    INNER JOIN contracts c ON c.id = ar.contract_id
    LEFT JOIN employees e ON e.id = c.employee_id
    LEFT JOIN positions p ON p.id = e.position_id
    LEFT JOIN employees hb ON hb.id = ar.handed_over_by
`;

/**
 * Tự động tạo phiếu cấp phát thiết bị khi hợp đồng chuyển sang trạng thái Đã ký (SIGNED).
 * Chạy idempotent bên trong transaction ký hợp đồng (không tạo trùng nhờ UNIQUE contract_id).
 */
export const createAssetRequestForSignedContract = async (connection, contractId) => {
  const cId = Number(contractId);
  if (!Number.isInteger(cId) || cId <= 0) return null;

  const [existing] = await connection.query(
    "SELECT id FROM asset_requests WHERE contract_id = ? LIMIT 1",
    [cId],
  );
  if (existing.length) {
    return { id: Number(existing[0].id), created: false };
  }

  const [rows] = await connection.query(
    `SELECT c.id AS contract_id, c.offer_id,
            DATE_FORMAT(c.start_date, '%Y-%m-%d') AS contract_start_date,
            e.full_name AS employee_name,
            d.name AS employee_department,
            jo.candidate_id,
            DATE_FORMAT(jo.start_date, '%Y-%m-%d') AS offer_start_date,
            jp.department AS job_department,
            jp.device_kit_json
       FROM contracts c
       LEFT JOIN employees e ON e.id = c.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN job_offers jo ON jo.id = c.offer_id
       LEFT JOIN candidates cand ON cand.id = jo.candidate_id
       LEFT JOIN job_posts jp ON jp.id = cand.job_post_id
      WHERE c.id = ?
      LIMIT 1`,
    [cId],
  );

  const info = rows[0];
  if (!info) return null;

  const recommendedKit = parseJsonField(info.device_kit_json, []);
  const employeeName = normalizeText(info.employee_name) || "Nhân viên mới";
  const department = normalizeText(info.job_department || info.employee_department) || null;
  const startDate = info.offer_start_date || info.contract_start_date || null;

  const [ins] = await connection.query(
    `INSERT INTO asset_requests
       (contract_id, candidate_id, employee_name, department, start_date,
        recommended_kit_json, assigned_assets_json, status)
     VALUES (?, ?, ?, ?, ?, ?, '[]', 'pending')`,
    [
      cId,
      info.candidate_id ? Number(info.candidate_id) : null,
      employeeName,
      department,
      startDate,
      JSON.stringify(recommendedKit),
    ],
  );

  return { id: Number(ins.insertId), created: true };
};

export const listAssetRequests = async (query = {}) => {
  await ensureRecruitmentAssetSchema();
  const status = normalizeText(query.status).toLowerCase();
  const search = normalizeText(query.search).slice(0, 150);

  const conditions = [];
  const params = [];

  if (status && ASSET_REQUEST_STATUSES.has(status)) {
    conditions.push("ar.status = ?");
    params.push(status);
  }
  if (search) {
    const like = `%${search}%`;
    conditions.push(
      "(ar.employee_name LIKE ? OR ar.department LIKE ? OR c.contract_code LIKE ? OR e.employee_code LIKE ?)",
    );
    params.push(like, like, like, like);
  }

  const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await db.query(
    `${ASSET_REQUEST_SELECT}
     ${whereSql}
     ORDER BY FIELD(ar.status, 'pending', 'handed_over', 'cancelled'), ar.created_at DESC, ar.id DESC`,
    params,
  );
  return rows.map(mapAssetRequestRow);
};

export const getAssetRequestById = async (id) => {
  await ensureRecruitmentAssetSchema();
  const reqId = Number(id);
  if (!Number.isInteger(reqId) || reqId <= 0) return null;
  const [rows] = await db.query(`${ASSET_REQUEST_SELECT} WHERE ar.id = ? LIMIT 1`, [reqId]);
  return mapAssetRequestRow(rows[0] || null);
};

export const completeAssetHandover = async (user, id, payload = {}) => {
  await ensureRecruitmentAssetSchema();
  const existing = await getAssetRequestById(id);
  if (!existing) return { notFound: true };
  if (existing.status === "handed_over") {
    return { error: "Phiếu cấp phát này đã hoàn tất bàn giao trước đó." };
  }
  if (existing.status === "cancelled") {
    return { error: "Phiếu cấp phát đã bị hủy, không thể bàn giao." };
  }

  const rawAssets = Array.isArray(payload.assigned_assets_json)
    ? payload.assigned_assets_json
    : Array.isArray(payload.assigned_assets)
      ? payload.assigned_assets
      : [];

  const assignedAssets = rawAssets
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const name = normalizeText(item.name || item.device_name);
      if (!name) return null;
      return {
        name,
        serial_number: normalizeText(item.serial_number || item.serial || item.asset_code),
        condition: normalizeText(item.condition || "Mới / Tốt"),
        quantity: Number(item.quantity) > 0 ? Math.round(Number(item.quantity)) : 1,
      };
    })
    .filter(Boolean);

  if (!assignedAssets.length) {
    return { error: "Vui lòng chọn hoặc nhập ít nhất 1 thiết bị bàn giao." };
  }

  const handoverNote = normalizeText(payload.handover_note).slice(0, 1000) || null;
  const actorId = Number(user?.employee_id || user?.user_id) || null;

  await db.query(
    `UPDATE asset_requests
        SET assigned_assets_json = ?,
            handover_note = ?,
            status = 'handed_over',
            handed_over_by = ?,
            handed_over_at = NOW()
      WHERE id = ?`,
    [JSON.stringify(assignedAssets), handoverNote, actorId, existing.id],
  );

  return { data: await getAssetRequestById(existing.id) };
};

export const cancelAssetRequest = async (id, note = "") => {
  await ensureRecruitmentAssetSchema();
  const existing = await getAssetRequestById(id);
  if (!existing) return { notFound: true };
  if (existing.status === "handed_over") {
    return { error: "Không thể hủy phiếu cấp phát đã hoàn tất bàn giao." };
  }

  await db.query(
    `UPDATE asset_requests
        SET status = 'cancelled',
            handover_note = COALESCE(NULLIF(?, ''), handover_note)
      WHERE id = ?`,
    [normalizeText(note).slice(0, 1000), existing.id],
  );

  return { data: await getAssetRequestById(existing.id) };
};
