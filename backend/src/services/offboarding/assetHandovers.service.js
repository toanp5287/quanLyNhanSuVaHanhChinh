import crypto from "node:crypto";
import { db } from "../../config/database.js";
import { hasAnyPermission } from "../../utils/helper.js";
import {
  createNotification,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import { ensureOffboardingHandoverSchema } from "./offboardingSchema.js";
import {
  buildAssetHandoverHtml,
  generateAndStoreHandoverPdf,
  resolveStoredContractFile,
} from "./handoverPdf.helper.js";

const VALID_STATUSES = [
  "SCHEDULED",
  "SENT",
  "SUBMITTED",
  "REVISION_REQUIRED",
  "APPROVED",
  "CANCELLED",
];

const ACTIVE_STATUSES = ["SCHEDULED", "SENT", "SUBMITTED", "REVISION_REQUIRED"];
const VALID_CONDITIONS = ["INTACT", "DAMAGED", "LOST"];

const fail = (message, status = 400, extra = {}) =>
  Object.assign(new Error(message), { status, ...extra });

const normalizeText = (value) => String(value ?? "").trim();

const parsePositiveInt = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

const parseJsonSafe = (val, fallback = []) => {
  if (val === null || val === undefined) return fallback;
  if (typeof val === "object") return val;
  try {
    return JSON.parse(val) ?? fallback;
  } catch {
    return fallback;
  }
};

const getTodayVietnam = () => {
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
};

const generateAssetHandoverCode = () => {
  const ymd = getTodayVietnam().replace(/-/g, "").slice(2);
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `BGTS-${ymd}-${rand}`;
};

const parseScheduledDateTime = (raw) => {
  const str = normalizeText(raw);
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return `${str} 08:00:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/.test(str)) {
    const clean = str.replace("T", " ");
    return clean.length === 16 ? `${clean}:00` : clean.slice(0, 19);
  }
  throw fail("Thời điểm hẹn gửi không hợp lệ (YYYY-MM-DD hoặc YYYY-MM-DD HH:mm:ss)");
};

const isAssetReviewer = (user) => {
  const role = String(user?.role_id || "").toUpperCase();
  return (
    ["SUPER_ADMIN", "HR_ADMIN", "OFFICE_ADMIN", "DIRECTOR"].includes(role) ||
    hasAnyPermission(user, ["ASSET.ALLOCATE_MANAGE", "HR.CONTRACT_MANAGE", "ADMIN.FULL"])
  );
};

const resolveActorEmployeeId = async (connection, user) => {
  let empId = parsePositiveInt(user?.employee_id);
  if (!empId && user?.user_id) {
    const [rows] = await connection
      .query("SELECT employee_id FROM users WHERE id = ? LIMIT 1", [Number(user.user_id)])
      .catch(() => [[]]);
    empId = parsePositiveInt(rows[0]?.employee_id);
  }
  return empId;
};

const withTransaction = async (fn) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const res = await fn(connection);
    await connection.commit();
    return res;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
};

const publishMany = (notifications = []) => {
  for (const n of notifications) {
    if (!n) continue;
    try {
      publishNotificationRow(n);
    } catch {
      // ignore socket push errors
    }
  }
};

const notifyEmployeeUser = async (connection, employeeId, notifPayload) => {
  if (!employeeId) return null;
  const [rows] = await connection
    .query(
      `SELECT id AS user_id, employee_id
         FROM users
        WHERE employee_id = ? AND is_active = 1
        ORDER BY id ASC LIMIT 1`,
      [Number(employeeId)],
    )
    .catch(() => [[]]);
  if (!rows[0]?.user_id) return null;
  return createNotification(connection, {
    recipient_user_id: Number(rows[0].user_id),
    recipient_employee_id: Number(employeeId),
    audience_scope: "INDIVIDUAL",
    ...notifPayload,
  }).catch(() => null);
};

const notifyAssetReviewers = async (connection, notifPayload, excludeUserId = null) => {
  const [rows] = await connection
    .query(
      `SELECT DISTINCT u.id AS user_id, u.employee_id
         FROM users u
         LEFT JOIN role_permissions rp ON rp.role_id = u.role_id
         LEFT JOIN permissions p ON p.id = rp.permission_id
        WHERE u.is_active = 1
          AND (UPPER(u.role_id) IN ('OFFICE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
               OR p.permission_code IN ('ASSET.ALLOCATE_MANAGE', 'HR.CONTRACT_MANAGE'))
        LIMIT 10`,
    )
    .catch(() => [[]]);
  const created = [];
  for (const r of rows) {
    if (excludeUserId && Number(r.user_id) === Number(excludeUserId)) continue;
    const n = await createNotification(connection, {
      recipient_user_id: Number(r.user_id),
      recipient_employee_id: parsePositiveInt(r.employee_id),
      audience_scope: "INDIVIDUAL",
      ...notifPayload,
      dedupe_key: notifPayload.dedupe_key
        ? `${notifPayload.dedupe_key}:${r.user_id}`
        : undefined,
    }).catch(() => null);
    if (n) created.push(n);
  }
  return created;
};

const normalizeAssetItems = (rawItems) => {
  if (!Array.isArray(rawItems)) return { items: [], totalDeduction: 0 };
  let totalDeduction = 0;
  const items = rawItems
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const assetName = normalizeText(item.asset_name || item.name || item.device_name).slice(0, 255);
      if (!assetName) return null;
      const rawCond = normalizeText(item.condition || "INTACT").toUpperCase();
      const condition = VALID_CONDITIONS.includes(rawCond) ? rawCond : "INTACT";
      const quantity = Number(item.quantity) > 0 ? Math.round(Number(item.quantity)) : 1;
      const deductionRaw = Number(item.deduction_amount ?? 0);
      const deductionAmount =
        condition === "INTACT"
          ? 0
          : Number.isFinite(deductionRaw) && deductionRaw > 0
            ? Math.round(deductionRaw * 100) / 100
            : 0;
      totalDeduction += deductionAmount;
      return {
        asset_name: assetName,
        serial_number: normalizeText(item.serial_number || item.serial || item.asset_code).slice(0, 120),
        quantity,
        condition,
        deduction_amount: deductionAmount,
        note: normalizeText(item.note).slice(0, 500),
      };
    })
    .filter(Boolean);

  return {
    items,
    totalDeduction: Math.round(totalDeduction * 100) / 100,
  };
};

const loadPrefilledAssetsFromOnboarding = async (connection, contractId, employeeId) => {
  try {
    // Ưu tiên phiếu asset_requests gắn trực tiếp với contract_id, fallback sang phiếu gần nhất của nhân viên
    const [rows] = await connection.query(
      `SELECT ar.id, ar.assigned_assets_json
         FROM asset_requests ar
         INNER JOIN contracts c ON c.id = ar.contract_id
        WHERE (ar.contract_id = ? OR c.employee_id = ?)
          AND ar.status = 'handed_over'
        ORDER BY (ar.contract_id = ?) DESC, ar.id DESC
        LIMIT 1`,
      [Number(contractId), Number(employeeId), Number(contractId)],
    );
    const source = rows[0] || null;
    if (!source) return { sourceAssetRequestId: null, items: [] };

    const assigned = parseJsonSafe(source.assigned_assets_json, []);
    const { items } = normalizeAssetItems(
      Array.isArray(assigned)
        ? assigned.map((a) => ({
            asset_name: a?.name || a?.device_name || a?.asset_name || "",
            serial_number: a?.serial_number || a?.serial || "",
            quantity: a?.quantity || 1,
            condition: "INTACT",
            deduction_amount: 0,
            note: a?.condition ? `Tình trạng lúc cấp phát: ${a.condition}` : "",
          }))
        : [],
    );

    return {
      sourceAssetRequestId: Number(source.id),
      items,
    };
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") {
      return { sourceAssetRequestId: null, items: [] };
    }
    throw err;
  }
};

const SELECT_ASSET_HANDOVER_BASE = `
  SELECT ah.id, ah.handover_code, ah.contract_id, ah.employee_id,
         ah.renewal_case_id, ah.termination_id, ah.source_asset_request_id,
         ah.status,
         DATE_FORMAT(ah.scheduled_send_at, '%Y-%m-%d %H:%i:%s') AS scheduled_send_at,
         DATE_FORMAT(ah.sent_at, '%Y-%m-%d %H:%i:%s') AS sent_at,
         DATE_FORMAT(ah.submitted_at, '%Y-%m-%d %H:%i:%s') AS submitted_at,
         DATE_FORMAT(ah.approved_at, '%Y-%m-%d %H:%i:%s') AS approved_at,
         ah.items_json, ah.total_deduction_amount,
         ah.employee_note, ah.reviewer_note, ah.reviewed_by_user_id,
         ah.pdf_file_id, ah.created_by,
         DATE_FORMAT(ah.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
         DATE_FORMAT(ah.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
         c.contract_code, c.status AS contract_status,
         DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date,
         e.employee_code, e.full_name AS employee_name, e.department_id,
         COALESCE(d.name, '') AS department_name,
         COALESCE(p.title, '') AS position_name,
         COALESCE(er.full_name, ur.username) AS reviewer_name,
         pf.file_name AS pdf_file_name
    FROM asset_handovers ah
    INNER JOIN contracts c ON c.id = ah.contract_id
    INNER JOIN employees e ON e.id = ah.employee_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN positions p ON p.id = e.position_id
    LEFT JOIN users ur ON ur.id = ah.reviewed_by_user_id
    LEFT JOIN employees er ON er.id = ur.employee_id
    LEFT JOIN contract_files pf ON pf.id = ah.pdf_file_id
`;

const mapAssetHandoverRow = (row) => {
  if (!row) return null;
  const items = parseJsonSafe(row.items_json, []);
  return {
    ...row,
    id: Number(row.id),
    contract_id: Number(row.contract_id),
    employee_id: Number(row.employee_id),
    source_asset_request_id: parsePositiveInt(row.source_asset_request_id),
    total_deduction_amount: Number(row.total_deduction_amount || 0),
    items: Array.isArray(items) ? items : [],
    items_json: Array.isArray(items) ? items : [],
  };
};

const syncTerminationAssetChecklist = async (
  connection,
  terminationId,
  pdfFileId,
  totalDeductionAmount,
) => {
  if (!terminationId) return;
  const [[term]] = await connection.query(
    `SELECT id, handover_checklist, settlement_note FROM contract_terminations WHERE id = ? FOR UPDATE`,
    [Number(terminationId)],
  );
  if (!term) return;

  let list = [];
  try {
    list =
      typeof term.handover_checklist === "object" && Array.isArray(term.handover_checklist)
        ? term.handover_checklist
        : JSON.parse(term.handover_checklist || "[]");
  } catch {
    list = [];
  }

  const deductionNote =
    Number(totalDeductionAmount) > 0
      ? `Đã duyệt thu hồi tài sản (Khấu trừ: ${new Intl.NumberFormat("vi-VN").format(Number(totalDeductionAmount))} ₫)`
      : "Đã duyệt thu hồi tài sản (Không phát sinh khấu trừ)";

  const updatedList = list.map((entry) => {
    if (/tài sản|thiết bị/i.test(String(entry?.item || ""))) {
      return {
        ...entry,
        done: true,
        note: deductionNote,
      };
    }
    return entry;
  });

  await connection.query(
    `UPDATE contract_terminations
        SET asset_handover_file_id = COALESCE(?, asset_handover_file_id),
            handover_checklist = ?
      WHERE id = ?`,
    [pdfFileId || null, JSON.stringify(updatedList), Number(terminationId)],
  );
};

/**
 * Tạo phiếu thu hồi / thanh lý tài sản trong transaction.
 * Tự động nạp sẵn danh sách thiết bị từ asset_requests.assigned_assets_json (READ-ONLY).
 */
export const createAssetHandoverInTx = async (
  connection,
  {
    contractId,
    employeeId,
    renewalCaseId = null,
    terminationId = null,
    scheduledSendAt = null,
    createdByUserId = null,
    contractCode = "",
  },
) => {
  const placeholders = ACTIVE_STATUSES.map(() => "?").join(", ");
  const [existing] = await connection.query(
    `SELECT id, handover_code, status, scheduled_send_at
       FROM asset_handovers
      WHERE contract_id = ? AND status IN (${placeholders})
      ORDER BY id DESC LIMIT 1`,
    [Number(contractId), ...ACTIVE_STATUSES],
  );
  if (existing.length) {
    if (terminationId) {
      await connection.query(
        `UPDATE asset_handovers SET termination_id = COALESCE(termination_id, ?) WHERE id = ?`,
        [Number(terminationId), Number(existing[0].id)],
      );
    }
    return {
      handover: {
        id: Number(existing[0].id),
        handover_code: existing[0].handover_code,
        status: existing[0].status,
        reused: true,
      },
      notifications: [],
    };
  }

  const { sourceAssetRequestId, items } = await loadPrefilledAssetsFromOnboarding(
    connection,
    contractId,
    employeeId,
  );

  const parsedSchedule = scheduledSendAt ? parseScheduledDateTime(scheduledSendAt) : null;
  const isScheduled = Boolean(parsedSchedule);
  const status = isScheduled ? "SCHEDULED" : "SENT";
  const code = generateAssetHandoverCode();

  const [ins] = await connection.query(
    `INSERT INTO asset_handovers
       (handover_code, contract_id, employee_id, renewal_case_id, termination_id,
        source_asset_request_id, status, scheduled_send_at, sent_at,
        items_json, total_deduction_amount, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    [
      code,
      Number(contractId),
      Number(employeeId),
      parsePositiveInt(renewalCaseId),
      parsePositiveInt(terminationId),
      sourceAssetRequestId,
      status,
      parsedSchedule,
      isScheduled ? null : new Date(),
      JSON.stringify(items),
      parsePositiveInt(createdByUserId),
    ],
  );

  const handoverId = Number(ins.insertId);
  const notifications = [];
  if (!isScheduled) {
    const n = await notifyEmployeeUser(connection, employeeId, {
      type: "ASSET_HANDOVER_SENT",
      title: `Yêu cầu bàn giao tài sản (${code})`,
      message: `Phòng Nhân sự đã gửi phiếu thu hồi/bàn giao tài sản ${code} cho hợp đồng ${contractCode || `#${contractId}`}. Vui lòng kiểm tra danh sách thiết bị và xác nhận bàn giao.`,
      priority: "HIGH",
      display_mode: "BANNER",
      require_action: 1,
      action_label: "Xem phiếu tài sản",
      action_url: `#/ho-so-ca-nhan?tab=handover&assetHandoverId=${handoverId}`,
      target_type: "ASSET_HANDOVER",
      target_id: handoverId,
      dedupe_key: `ASSET_HANDOVER_SENT:${handoverId}`,
      event_key: `ASSET_HANDOVER_SENT:${handoverId}`,
      payload: { asset_handover_id: handoverId, handover_code: code, contract_id: Number(contractId) },
    });
    if (n) notifications.push(n);
  }

  return {
    handover: {
      id: handoverId,
      handover_code: code,
      status,
      scheduled_send_at: parsedSchedule,
      prefilled_count: items.length,
      reused: false,
    },
    notifications,
  };
};

export const listAssetHandovers = async (user, filters = {}) => {
  await ensureOffboardingHandoverSchema();
  const actorEmpId = await resolveActorEmployeeId(db, user);
  const reviewer = isAssetReviewer(user);

  const conditions = [];
  const params = [];

  if (reviewer) {
    conditions.push("1 = 1");
  } else if (actorEmpId) {
    conditions.push("ah.employee_id = ? AND ah.status <> 'SCHEDULED'");
    params.push(actorEmpId);
  } else {
    conditions.push("1 = 0");
  }

  const status = normalizeText(filters.status).toUpperCase();
  if (status && status !== "ALL") {
    if (!VALID_STATUSES.includes(status)) throw fail("Trạng thái bàn giao tài sản không hợp lệ");
    conditions.push("ah.status = ?");
    params.push(status);
  }
  const contractId = parsePositiveInt(filters.contract_id);
  if (contractId) {
    conditions.push("ah.contract_id = ?");
    params.push(contractId);
  }
  const employeeId = parsePositiveInt(filters.employee_id);
  if (employeeId) {
    conditions.push("ah.employee_id = ?");
    params.push(employeeId);
  }
  const keyword = normalizeText(filters.keyword || filters.search || filters.q);
  if (keyword) {
    const like = `%${keyword}%`;
    conditions.push(
      "(ah.handover_code LIKE ? OR c.contract_code LIKE ? OR e.full_name LIKE ? OR e.employee_code LIKE ?)",
    );
    params.push(like, like, like, like);
  }

  const [rows] = await db.query(
    `${SELECT_ASSET_HANDOVER_BASE}
      WHERE ${conditions.join(" AND ")}
      ORDER BY FIELD(ah.status, 'SUBMITTED', 'REVISION_REQUIRED', 'SENT', 'SCHEDULED', 'APPROVED', 'CANCELLED'), ah.created_at DESC`,
    params,
  );

  return {
    items: rows.map(mapAssetHandoverRow),
  };
};

const assertCanAccessAssetHandover = async (user, row) => {
  const reviewer = isAssetReviewer(user);
  const actorEmpId = await resolveActorEmployeeId(db, user);
  const isOwner = Boolean(actorEmpId && Number(row.employee_id) === Number(actorEmpId));

  if (isOwner && !reviewer && row.status === "SCHEDULED") {
    throw fail("Phiếu bàn giao tài sản chưa đến ngày gửi.", 403);
  }
  if (!reviewer && !isOwner) {
    throw fail("Bạn không có quyền truy cập phiếu bàn giao tài sản này.", 403);
  }
  return {
    isOwner,
    canSubmit: isOwner && ["SENT", "REVISION_REQUIRED"].includes(row.status),
    canReview: reviewer && !isOwner,
  };
};

export const getAssetHandoverDetail = async (user, idParam) => {
  await ensureOffboardingHandoverSchema();
  const id = parsePositiveInt(idParam);
  if (!id) throw fail("Mã phiếu bàn giao tài sản không hợp lệ");

  const [rows] = await db.query(`${SELECT_ASSET_HANDOVER_BASE} WHERE ah.id = ? LIMIT 1`, [id]);
  if (!rows.length) throw fail("Không tìm thấy phiếu bàn giao tài sản", 404);

  const mapped = mapAssetHandoverRow(rows[0]);
  const permissions = await assertCanAccessAssetHandover(user, mapped);
  return { ...mapped, permissions };
};

export const updateAssetHandoverItems = async (user, idParam, payload = {}) => {
  await ensureOffboardingHandoverSchema();
  if (!isAssetReviewer(user)) {
    throw fail("Chỉ Hành chính hoặc HR mới được cập nhật kiểm kê tình trạng & khấu trừ tài sản.", 403);
  }
  const id = parsePositiveInt(idParam);
  if (!id) throw fail("Mã phiếu bàn giao tài sản không hợp lệ");

  const { items, totalDeduction } = normalizeAssetItems(payload.items ?? payload.items_json ?? []);
  const reviewerNote =
    payload.reviewer_note !== undefined
      ? normalizeText(payload.reviewer_note).slice(0, 3000) || null
      : undefined;

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT id, status FROM asset_handovers WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu bàn giao tài sản", 404);
    if (["APPROVED", "CANCELLED"].includes(current.status)) {
      throw fail("Phiếu bàn giao tài sản đã đóng, không thể chỉnh sửa.", 409);
    }

    await connection.query(
      `UPDATE asset_handovers
          SET items_json = ?,
              total_deduction_amount = ?,
              reviewer_note = COALESCE(?, reviewer_note),
              updated_at = NOW()
        WHERE id = ?`,
      [JSON.stringify(items), totalDeduction, reviewerNote === undefined ? null : reviewerNote, id],
    );
  });

  return getAssetHandoverDetail(user, id);
};

export const submitAssetHandover = async (user, idParam, payload = {}) => {
  await ensureOffboardingHandoverSchema();
  const id = parsePositiveInt(idParam);
  if (!id) throw fail("Mã phiếu bàn giao tài sản không hợp lệ");

  const employeeNote = normalizeText(payload.employee_note || payload.note).slice(0, 3000) || null;

  const notifications = await withTransaction(async (connection) => {
    const actorEmpId = await resolveActorEmployeeId(connection, user);
    const [[current]] = await connection.query(
      `SELECT ah.*, e.full_name AS employee_name, e.employee_code, c.contract_code
         FROM asset_handovers ah
         INNER JOIN employees e ON e.id = ah.employee_id
         INNER JOIN contracts c ON c.id = ah.contract_id
        WHERE ah.id = ? FOR UPDATE`,
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu bàn giao tài sản", 404);
    if (!actorEmpId || Number(current.employee_id) !== Number(actorEmpId)) {
      throw fail("Chỉ nhân viên thuộc hồ sơ mới được xác nhận bàn giao tài sản.", 403);
    }
    if (!["SENT", "REVISION_REQUIRED"].includes(current.status)) {
      throw fail("Phiếu bàn giao tài sản không ở trạng thái có thể gửi xác nhận.", 409);
    }

    await connection.query(
      `UPDATE asset_handovers
          SET status = 'SUBMITTED',
              submitted_at = NOW(),
              employee_note = COALESCE(?, employee_note),
              updated_at = NOW()
        WHERE id = ?`,
      [employeeNote, id],
    );

    return notifyAssetReviewers(connection, {
      type: "ASSET_HANDOVER_SUBMITTED",
      title: `Chờ kiểm kê thu hồi tài sản: ${current.employee_name} (${current.handover_code})`,
      message: `${current.employee_name} (${current.employee_code || ""}) đã xác nhận bàn giao tài sản ${current.handover_code}. Bộ phận Hành chính/HR vui lòng kiểm kê và phê duyệt.`,
      priority: "HIGH",
      display_mode: "BANNER",
      require_action: 1,
      action_label: "Kiểm kê & duyệt",
      action_url: `#/cap-phat-thiet-bi?tab=returns&assetHandoverId=${id}`,
      target_type: "ASSET_HANDOVER",
      target_id: id,
      dedupe_key: `ASSET_HANDOVER_SUBMITTED:${id}:${Date.now()}`,
      payload: { asset_handover_id: id, handover_code: current.handover_code },
    });
  });

  publishMany(notifications);
  return getAssetHandoverDetail(user, id);
};

export const reviewAssetHandover = async (user, idParam, payload = {}) => {
  await ensureOffboardingHandoverSchema();
  if (!isAssetReviewer(user)) {
    throw fail("Chỉ Hành chính (OFFICE_ADMIN), HR hoặc Quản trị viên mới được duyệt thu hồi tài sản.", 403);
  }
  const id = parsePositiveInt(idParam);
  if (!id) throw fail("Mã phiếu bàn giao tài sản không hợp lệ");

  const decision = normalizeText(payload.decision || payload.action).toUpperCase();
  if (!["APPROVE", "APPROVED", "REVISION_REQUIRED", "REJECT", "RETURN"].includes(decision)) {
    throw fail("Quyết định duyệt không hợp lệ (APPROVED hoặc REVISION_REQUIRED)");
  }
  const isApprove = decision === "APPROVE" || decision === "APPROVED";
  const reviewerNote = normalizeText(payload.reviewer_note || payload.comment || payload.note).slice(0, 3000);
  if (!isApprove && !reviewerNote) {
    throw fail("Vui lòng nhập lý do khi yêu cầu nhân viên bổ sung bàn giao tài sản.", 400);
  }

  const actorUserId = parsePositiveInt(user?.user_id ?? user?.id);

  const notifications = await withTransaction(async (connection) => {
    const actorEmpId = await resolveActorEmployeeId(connection, user);
    const [rows] = await connection.query(
      `${SELECT_ASSET_HANDOVER_BASE} WHERE ah.id = ? FOR UPDATE`,
      [id],
    );
    if (!rows.length) throw fail("Không tìm thấy phiếu bàn giao tài sản", 404);
    const current = mapAssetHandoverRow(rows[0]);

    if (actorEmpId && Number(current.employee_id) === Number(actorEmpId)) {
      throw fail("Không thể tự duyệt phiếu bàn giao tài sản của chính mình.", 403);
    }
    if (!["SUBMITTED", "SENT", "REVISION_REQUIRED"].includes(current.status)) {
      throw fail("Phiếu bàn giao tài sản đã đóng, không thể duyệt.", 409);
    }

    let finalItems = current.items;
    let finalDeduction = current.total_deduction_amount;
    if (Array.isArray(payload.items ?? payload.items_json)) {
      const normalized = normalizeAssetItems(payload.items ?? payload.items_json);
      finalItems = normalized.items;
      finalDeduction = normalized.totalDeduction;
    }

    if (!isApprove) {
      await connection.query(
        `UPDATE asset_handovers
            SET status = 'REVISION_REQUIRED',
                items_json = ?,
                total_deduction_amount = ?,
                reviewer_note = ?,
                reviewed_by_user_id = ?,
                updated_at = NOW()
          WHERE id = ?`,
        [JSON.stringify(finalItems), finalDeduction, reviewerNote, actorUserId, id],
      );

      const n = await notifyEmployeeUser(connection, current.employee_id, {
        type: "ASSET_HANDOVER_REVISION_REQUIRED",
        title: `Yêu cầu bổ sung bàn giao tài sản (${current.handover_code})`,
        message: `Bộ phận Hành chính/HR yêu cầu bổ sung bàn giao tài sản ${current.handover_code}: ${reviewerNote}`,
        priority: "HIGH",
        display_mode: "BANNER",
        require_action: 1,
        action_label: "Xem phiếu tài sản",
        action_url: `#/ho-so-ca-nhan?tab=handover&assetHandoverId=${id}`,
        target_type: "ASSET_HANDOVER",
        target_id: id,
        dedupe_key: `ASSET_HANDOVER_REV:${id}:${Date.now()}`,
        payload: { asset_handover_id: id, reviewer_note: reviewerNote },
      });
      return n ? [n] : [];
    }

    const reviewerName = user?.full_name || user?.username || "Hành chính / HR";
    const html = buildAssetHandoverHtml({
      handover: {
        ...current,
        total_deduction_amount: finalDeduction,
        reviewer_note: reviewerNote || null,
        reviewer_name: reviewerName,
        approved_at: new Date().toISOString(),
      },
      items: finalItems,
    });

    const storedPdf = await generateAndStoreHandoverPdf(connection, {
      contractId: current.contract_id,
      fileCategory: "ASSET_HANDOVER",
      handoverId: id,
      handoverCode: current.handover_code,
      title: `Biên bản bàn giao tài sản ${current.handover_code}`,
      html,
      uploadedByUserId: actorUserId,
      uploadedByEmployeeId: actorEmpId,
    });

    await connection.query(
      `UPDATE asset_handovers
          SET status = 'APPROVED',
              items_json = ?,
              total_deduction_amount = ?,
              reviewer_note = ?,
              reviewed_by_user_id = ?,
              approved_at = NOW(),
              pdf_file_id = COALESCE(?, pdf_file_id),
              updated_at = NOW()
        WHERE id = ?`,
      [
        JSON.stringify(finalItems),
        finalDeduction,
        reviewerNote || null,
        actorUserId,
        storedPdf?.file_id || null,
        id,
      ],
    );

    if (current.termination_id) {
      await syncTerminationAssetChecklist(
        connection,
        current.termination_id,
        storedPdf?.file_id || null,
        finalDeduction,
      );
    }

    const createdNotifs = [];
    const empNotif = await notifyEmployeeUser(connection, current.employee_id, {
      type: "ASSET_HANDOVER_APPROVED",
      title: `Đã phê duyệt thu hồi tài sản (${current.handover_code})`,
      message: `Phiếu bàn giao tài sản ${current.handover_code} đã được kiểm kê và phê duyệt.`,
      priority: "NORMAL",
      display_mode: "BANNER",
      require_action: 0,
      action_label: "Xem biên bản",
      action_url: `#/ho-so-ca-nhan?tab=handover&assetHandoverId=${id}`,
      target_type: "ASSET_HANDOVER",
      target_id: id,
      dedupe_key: `ASSET_HANDOVER_APPROVED:${id}:EMP`,
      payload: {
        asset_handover_id: id,
        total_deduction_amount: finalDeduction,
        pdf_file_id: storedPdf?.file_id || null,
      },
    });
    if (empNotif) createdNotifs.push(empNotif);

    return createdNotifs;
  });

  publishMany(notifications);
  return getAssetHandoverDetail(user, id);
};

export const rescheduleAssetHandover = async (user, idParam, payload = {}) => {
  await ensureOffboardingHandoverSchema();
  if (!isAssetReviewer(user)) {
    throw fail("Chỉ HR hoặc Hành chính mới được đổi lịch / gửi ngay phiếu bàn giao tài sản.", 403);
  }
  const id = parsePositiveInt(idParam);
  if (!id) throw fail("Mã phiếu bàn giao tài sản không hợp lệ");

  const sendNow = Boolean(payload.send_now);
  const newSchedule = sendNow ? null : parseScheduledDateTime(payload.scheduled_send_at);
  if (!sendNow && !newSchedule) {
    throw fail("Vui lòng chọn ngày hẹn gửi mới hoặc chọn Gửi ngay.");
  }

  const notifications = await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      `SELECT ah.*, c.contract_code
         FROM asset_handovers ah
         INNER JOIN contracts c ON c.id = ah.contract_id
        WHERE ah.id = ? FOR UPDATE`,
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu bàn giao tài sản", 404);
    if (current.status !== "SCHEDULED") {
      throw fail("Chỉ có thể đổi lịch hoặc gửi ngay khi phiếu đang ở trạng thái Hẹn gửi (SCHEDULED).", 409);
    }

    if (sendNow) {
      await connection.query(
        `UPDATE asset_handovers
            SET status = 'SENT', scheduled_send_at = NULL, sent_at = NOW(), updated_at = NOW()
          WHERE id = ?`,
        [id],
      );
      const n = await notifyEmployeeUser(connection, current.employee_id, {
        type: "ASSET_HANDOVER_SENT",
        title: `Yêu cầu bàn giao tài sản (${current.handover_code})`,
        message: `Phòng Nhân sự đã gửi phiếu bàn giao tài sản ${current.handover_code} cho hợp đồng ${current.contract_code}. Vui lòng kiểm tra và xác nhận bàn giao.`,
        priority: "HIGH",
        display_mode: "BANNER",
        require_action: 1,
        action_label: "Xem phiếu tài sản",
        action_url: `#/ho-so-ca-nhan?tab=handover&assetHandoverId=${id}`,
        target_type: "ASSET_HANDOVER",
        target_id: id,
        dedupe_key: `ASSET_HANDOVER_SENT:${id}`,
        payload: { asset_handover_id: id, handover_code: current.handover_code },
      });
      return n ? [n] : [];
    }

    await connection.query(
      "UPDATE asset_handovers SET scheduled_send_at = ?, updated_at = NOW() WHERE id = ?",
      [newSchedule, id],
    );
    return [];
  });

  publishMany(notifications);
  return getAssetHandoverDetail(user, id);
};

export const getAssetHandoverPdfDownload = async (user, idParam) => {
  const detail = await getAssetHandoverDetail(user, idParam);
  if (!detail.pdf_file_id) {
    throw fail("Phiếu bàn giao tài sản chưa có file PDF biên bản.", 404);
  }
  const file = await resolveStoredContractFile(db, detail.pdf_file_id);
  if (!file) throw fail("Không tìm thấy file PDF trên máy chủ.", 404);
  return file;
};

/**
 * Cronjob: Quét các phiếu asset_handovers đang SCHEDULED và đã đến hạn gửi (<= NOW()).
 */
export const dispatchScheduledAssetHandovers = async () => {
  await ensureOffboardingHandoverSchema();
  const [dueRows] = await db.query(
    `SELECT id FROM asset_handovers
      WHERE status = 'SCHEDULED'
        AND scheduled_send_at IS NOT NULL
        AND scheduled_send_at <= NOW()
      ORDER BY scheduled_send_at ASC
      LIMIT 50`,
  );

  let dispatchedCount = 0;
  for (const row of dueRows) {
    const notifications = await withTransaction(async (connection) => {
      const [[current]] = await connection.query(
        `SELECT ah.*, c.contract_code
           FROM asset_handovers ah
           INNER JOIN contracts c ON c.id = ah.contract_id
          WHERE ah.id = ? FOR UPDATE`,
        [Number(row.id)],
      );
      if (!current || current.status !== "SCHEDULED") return [];

      await connection.query(
        `UPDATE asset_handovers
            SET status = 'SENT', sent_at = NOW(), updated_at = NOW()
          WHERE id = ?`,
        [Number(row.id)],
      );

      const n = await notifyEmployeeUser(connection, current.employee_id, {
        type: "ASSET_HANDOVER_SENT",
        title: `Yêu cầu bàn giao tài sản (${current.handover_code})`,
        message: `Đã đến lịch bàn giao tài sản (${current.handover_code}) cho hợp đồng ${current.contract_code}. Vui lòng kiểm tra danh sách thiết bị và xác nhận bàn giao.`,
        priority: "HIGH",
        display_mode: "BANNER",
        require_action: 1,
        action_label: "Xem phiếu tài sản",
        action_url: `#/ho-so-ca-nhan?tab=handover&assetHandoverId=${current.id}`,
        target_type: "ASSET_HANDOVER",
        target_id: Number(current.id),
        dedupe_key: `ASSET_HANDOVER_SENT:${current.id}`,
        event_key: `ASSET_HANDOVER_SENT:${current.id}`,
        payload: {
          asset_handover_id: Number(current.id),
          handover_code: current.handover_code,
          contract_id: Number(current.contract_id),
        },
      });
      dispatchedCount += 1;
      return n ? [n] : [];
    });
    publishMany(notifications);
  }
  return dispatchedCount;
};
