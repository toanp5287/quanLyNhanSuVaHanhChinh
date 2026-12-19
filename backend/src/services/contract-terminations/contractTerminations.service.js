import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { db } from "../../config/database.js";
import { notify } from "../notifications/notification.service.js";
import {
  CONTRACT_FILE_ROOT,
  resolveExistingPathWithinRoots,
  toStoredRelativePath,
} from "../contracts/contract-paths.js";
import { ensureOffboardingHandoverSchema } from "../offboarding/offboardingSchema.js";

const TERMINATION_TYPES = [
  "RESIGNATION",
  "EXPIRED_NO_RENEW",
  "MUTUAL_AGREEMENT",
  "DISMISSAL",
];

const normalizeTerminationType = (raw) => {
  const val = String(raw || "").trim().toUpperCase();
  if (val === "EXPIRED_NO_RENEWAL") return "EXPIRED_NO_RENEW";
  return val;
};

const TERMINATION_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "HANDOVER_IN_PROGRESS",
  "READY_TO_SIGN",
  "COMPLETED",
  "CANCELLED",
];

const ACTIVE_TERMINATION_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "HANDOVER_IN_PROGRESS",
  "READY_TO_SIGN",
];

const ALLOWED_FILE_CATEGORIES = [
  "TERMINATION_DECISION",
  "LIQUIDATION_MINUTES",
];

const DOWNLOADABLE_FILE_CATEGORIES = [
  "TERMINATION_DECISION",
  "LIQUIDATION_MINUTES",
  "WORK_HANDOVER",
  "ASSET_HANDOVER",
];

const DEFAULT_HANDOVER_CHECKLIST = [
  {
    item: "Bàn giao tài sản & thiết bị (laptop, thẻ từ, đồng phục)",
    required: true,
    done: false,
    note: "",
  },
  {
    item: "Bàn giao công việc, tài liệu & tài khoản hệ thống",
    required: true,
    done: false,
    note: "",
  },
  {
    item: "Đối soát công nợ, tạm ứng & quyết toán lương/phép năm",
    required: true,
    done: false,
    note: "",
  },
  {
    item: "Hoàn tất hồ sơ chốt sổ BHXH",
    required: false,
    done: false,
    note: "",
  },
];

const fail = (message, status = 400, extra = {}) =>
  Object.assign(new Error(message), { status, ...extra });

const getTodayVietnam = () => {
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
};

const formatDateOnly = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    const shifted = new Date(value.getTime() + 7 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
};

const parseDate = (value, field, { required = true } = {}) => {
  if (!value || !String(value).trim()) {
    if (required) throw fail(`Vui lòng nhập ${field}`);
    return null;
  }
  const text = String(value).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw fail(`${field} không hợp lệ (YYYY-MM-DD)`);
  }
  const d = new Date(`${text}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== text) {
    throw fail(`${field} không hợp lệ`);
  }
  return text;
};

const parsePositiveInt = (value, field) => {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw fail(`${field} không hợp lệ`);
  }
  return n;
};

const parseAmount = (value) => {
  if (value === undefined || value === null || value === "") return 0;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    throw fail("Số tiền tất toán cuối cùng không hợp lệ (>= 0)");
  }
  return Math.round(num * 100) / 100;
};

const parseJsonSafe = (value, fallback = null) => {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const normalizeChecklist = (raw) => {
  const arr = Array.isArray(raw) ? raw : parseJsonSafe(raw, null);
  if (!Array.isArray(arr) || arr.length === 0) {
    return DEFAULT_HANDOVER_CHECKLIST.map((x) => ({ ...x }));
  }
  return arr
    .map((entry) => ({
      item: String(entry?.item || "").trim().slice(0, 255),
      required: Boolean(entry?.required),
      done: Boolean(entry?.done),
      note: String(entry?.note || "").trim().slice(0, 500),
    }))
    .filter((entry) => entry.item.length > 0);
};

const assertRequiredChecklistDone = (checklist) => {
  const list = normalizeChecklist(checklist);
  const pending = list.filter((entry) => entry.required && !entry.done);
  if (pending.length > 0) {
    throw fail(
      `Còn ${pending.length} đầu mục bàn giao bắt buộc chưa hoàn tất: ${pending.map((p) => p.item).join("; ")}`,
      400,
    );
  }
};

const actorUserId = (user) => {
  const id = Number(user?.user_id ?? user?.id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const isDirectorOrSuper = (user) =>
  ["DIRECTOR", "SUPER_ADMIN"].includes(String(user?.role_id || "").toUpperCase());

const generateTerminationCode = () => {
  const ymd = getTodayVietnam().replace(/-/g, "").slice(2);
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `TLHD-${ymd}-${rand}`;
};

const sha256File = (filePath) => {
  try {
    const buffer = fs.readFileSync(filePath);
    return crypto.createHash("sha256").update(buffer).digest("hex");
  } catch {
    return null;
  }
};

const buildScopeClause = (user) => {
  const scope = String(user?.data_scope || "SELF").toUpperCase();
  if (scope === "ALL") return { clause: "1 = 1", params: [] };
  if (scope === "DEPARTMENT" && Number(user?.department_id) > 0) {
    return {
      clause: "e.department_id = ?",
      params: [Number(user.department_id)],
    };
  }
  if (Number(user?.employee_id) > 0) {
    return { clause: "t.employee_id = ?", params: [Number(user.employee_id)] };
  }
  return { clause: "1 = 0", params: [] };
};

const withTransaction = async (fn) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const res = await fn(connection);
    await connection.commit();
    return res;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const writeLog = async (
  connection,
  { terminationId, action, fromStatus, toStatus, actorId, note = null, metadata = null },
) => {
  await connection.query(
    `INSERT INTO contract_termination_logs
      (termination_id, action, from_status, to_status, actor_user_id, note, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      terminationId,
      action,
      fromStatus || null,
      toStatus || null,
      actorId || null,
      note || null,
      metadata ? JSON.stringify(metadata) : null,
    ],
  );
};

const findOpenRenewals = async (connection, contractId) => {
  try {
    const [rows] = await connection.query(
      `SELECT id, case_code, status, current_stage, created_at
         FROM contract_renewals
        WHERE old_contract_id = ? AND is_open = 1
        ORDER BY id DESC`,
      [contractId],
    );
    return rows;
  } catch (error) {
    if (error?.code === "ER_NO_SUCH_TABLE") return [];
    throw error;
  }
};

const normalizeTerminationRow = (row) => {
  if (!row) return null;
  const checklist = normalizeChecklist(row.handover_checklist);
  const requiredTotal = checklist.filter((i) => i.required).length;
  const requiredDone = checklist.filter((i) => i.required && i.done).length;
  const workHandover = row.work_handover_id
    ? {
        id: Number(row.work_handover_id),
        handover_code: row.wh_code || null,
        status: row.wh_status || null,
        scheduled_send_at: row.wh_scheduled_send_at || null,
        approved_at: row.wh_approved_at || null,
        pdf_file_id: row.work_handover_file_id || row.wh_pdf_file_id || null,
        file_name: row.work_handover_file_name || null,
        approved: String(row.wh_status || "").toUpperCase() === "APPROVED",
      }
    : null;
  const assetHandover = row.asset_handover_id
    ? {
        id: Number(row.asset_handover_id),
        handover_code: row.ah_code || null,
        status: row.ah_status || null,
        scheduled_send_at: row.ah_scheduled_send_at || null,
        approved_at: row.ah_approved_at || null,
        total_deduction_amount: Number(row.ah_total_deduction || 0),
        pdf_file_id: row.asset_handover_file_id || row.ah_pdf_file_id || null,
        file_name: row.asset_handover_file_name || null,
        approved: String(row.ah_status || "").toUpperCase() === "APPROVED",
      }
    : null;
  const hasGate = Boolean(workHandover || assetHandover);
  const gatePassed =
    !hasGate ||
    ((!workHandover || workHandover.approved) && (!assetHandover || assetHandover.approved));

  return {
    ...row,
    notice_date: formatDateOnly(row.notice_date),
    effective_date: formatDateOnly(row.effective_date),
    final_settlement_amount: Number(row.final_settlement_amount || 0),
    no_notice_penalty: Boolean(
      Number(row.no_notice_penalty) ||
        String(row.termination_type || "").toUpperCase() === "EXPIRED_NO_RENEW",
    ),
    override_handover_gate: Boolean(Number(row.override_handover_gate)),
    handover_checklist: checklist,
    handover_progress: {
      required_total: requiredTotal,
      required_done: requiredDone,
      total: checklist.length,
      done: checklist.filter((i) => i.done).length,
      all_required_done: requiredDone >= requiredTotal,
    },
    handover_gate: {
      has_gate: hasGate,
      gate_passed: gatePassed,
      override_used: Boolean(Number(row.override_handover_gate)),
      override_note: row.override_gate_note || null,
      work: workHandover,
      asset: assetHandover,
    },
  };
};

const SELECT_TERMINATION_BASE = `
  SELECT t.id, t.termination_code, t.contract_id, t.employee_id,
         t.termination_type, t.reason,
         DATE_FORMAT(t.notice_date, '%Y-%m-%d') AS notice_date,
         DATE_FORMAT(t.effective_date, '%Y-%m-%d') AS effective_date,
         t.status, t.handover_checklist, t.final_settlement_amount,
         t.settlement_note, t.cancelled_renewal_id,
         t.renewal_case_id, t.work_handover_id, t.asset_handover_id,
         t.work_handover_file_id, t.asset_handover_file_id,
         t.override_handover_gate, t.override_gate_note, t.no_notice_penalty,
         t.decision_file_id, t.liquidation_file_id, t.cancel_reason,
         t.created_by, t.updated_by, t.approved_by, t.approved_at,
         t.completed_by, t.completed_at, t.created_at, t.updated_at,
         c.contract_code, c.status AS contract_status, c.contract_type,
         c.signed_salary,
         DATE_FORMAT(c.start_date, '%Y-%m-%d') AS contract_start_date,
         DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date,
         e.employee_code, e.full_name AS employee_name, e.work_status,
         COALESCE(d.department_name, d.name) AS department_name,
         COALESCE(p.position_name, p.name, p.title) AS position_name,
         df.file_name AS decision_file_name, df.file_ext AS decision_file_ext,
         lf.file_name AS liquidation_file_name, lf.file_ext AS liquidation_file_ext,
         wh.handover_code AS wh_code, wh.status AS wh_status,
         DATE_FORMAT(wh.scheduled_send_at, '%Y-%m-%d %H:%i:%s') AS wh_scheduled_send_at,
         DATE_FORMAT(wh.approved_at, '%Y-%m-%d %H:%i:%s') AS wh_approved_at,
         wh.pdf_file_id AS wh_pdf_file_id,
         whf.file_name AS work_handover_file_name,
         ah.handover_code AS ah_code, ah.status AS ah_status,
         DATE_FORMAT(ah.scheduled_send_at, '%Y-%m-%d %H:%i:%s') AS ah_scheduled_send_at,
         DATE_FORMAT(ah.approved_at, '%Y-%m-%d %H:%i:%s') AS ah_approved_at,
         ah.total_deduction_amount AS ah_total_deduction,
         ah.pdf_file_id AS ah_pdf_file_id,
         ahf.file_name AS asset_handover_file_name,
         COALESCE(ec.full_name, uc.username) AS created_by_name,
         COALESCE(ea.full_name, ua.username) AS approved_by_name,
         COALESCE(ef.full_name, uf.username) AS completed_by_name
    FROM contract_terminations t
    INNER JOIN contracts c ON c.id = t.contract_id
    INNER JOIN employees e ON e.id = t.employee_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN positions p ON p.id = e.position_id
    LEFT JOIN contract_files df ON df.id = t.decision_file_id
    LEFT JOIN contract_files lf ON lf.id = t.liquidation_file_id
    LEFT JOIN work_handovers wh ON wh.id = t.work_handover_id
    LEFT JOIN contract_files whf ON whf.id = COALESCE(t.work_handover_file_id, wh.pdf_file_id)
    LEFT JOIN asset_handovers ah ON ah.id = t.asset_handover_id
    LEFT JOIN contract_files ahf ON ahf.id = COALESCE(t.asset_handover_file_id, ah.pdf_file_id)
    LEFT JOIN users uc ON uc.id = t.created_by
    LEFT JOIN employees ec ON ec.id = uc.employee_id
    LEFT JOIN users ua ON ua.id = t.approved_by
    LEFT JOIN employees ea ON ea.id = ua.employee_id
    LEFT JOIN users uf ON uf.id = t.completed_by
    LEFT JOIN employees ef ON ef.id = uf.employee_id
`;

export const checkRenewalConflict = async (contractId) => {
  const cid = parsePositiveInt(contractId, "Mã hợp đồng");
  if (!cid) throw fail("Mã hợp đồng không hợp lệ");
  const openRenewals = await findOpenRenewals(db, cid);
  return {
    has_conflict: openRenewals.length > 0,
    renewals: openRenewals,
  };
};

export const listContractTerminations = async (user, filters = {}) => {
  await ensureOffboardingHandoverSchema();
  const scope = buildScopeClause(user);
  const conditions = [scope.clause];
  const params = [...scope.params];

  if (filters.contract_id) {
    const cid = parsePositiveInt(filters.contract_id, "Mã hợp đồng");
    conditions.push("t.contract_id = ?");
    params.push(cid);
  }
  if (filters.employee_id) {
    const eid = parsePositiveInt(filters.employee_id, "Mã nhân viên");
    conditions.push("t.employee_id = ?");
    params.push(eid);
  }
  const status = String(filters.status || "").trim().toUpperCase();
  if (status && status !== "ALL") {
    if (!TERMINATION_STATUSES.includes(status)) {
      throw fail("Trạng thái thanh lý không hợp lệ");
    }
    conditions.push("t.status = ?");
    params.push(status);
  }
  const type = normalizeTerminationType(filters.termination_type);
  if (type && type !== "ALL") {
    if (!TERMINATION_TYPES.includes(type)) {
      throw fail("Loại chấm dứt hợp đồng không hợp lệ");
    }
    conditions.push("t.termination_type = ?");
    params.push(type);
  }
  const keyword = String(filters.keyword || filters.q || "").trim();
  if (keyword) {
    const like = `%${keyword}%`;
    conditions.push(
      "(t.termination_code LIKE ? OR c.contract_code LIKE ? OR e.full_name LIKE ? OR e.employee_code LIKE ? OR t.reason LIKE ?)",
    );
    params.push(like, like, like, like, like);
  }

  const [rows] = await db.query(
    `${SELECT_TERMINATION_BASE}
      WHERE ${conditions.join(" AND ")}
      ORDER BY t.created_at DESC, t.id DESC`,
    params,
  );

  const items = rows.map(normalizeTerminationRow);
  const summary = {
    total: items.length,
    in_progress: items.filter((r) => ACTIVE_TERMINATION_STATUSES.includes(r.status)).length,
    completed: items.filter((r) => r.status === "COMPLETED").length,
    cancelled: items.filter((r) => r.status === "CANCELLED").length,
  };
  return { items, summary };
};

export const getContractTerminationDetail = async (user, terminationId) => {
  await ensureOffboardingHandoverSchema();
  const id = parsePositiveInt(terminationId, "Mã phiếu thanh lý");
  if (!id) throw fail("Mã phiếu thanh lý không hợp lệ");

  const scope = buildScopeClause(user);
  const [rows] = await db.query(
    `${SELECT_TERMINATION_BASE}
      WHERE ${scope.clause} AND t.id = ?
      LIMIT 1`,
    [...scope.params, id],
  );
  if (!rows.length) throw fail("Không tìm thấy phiếu thanh lý hợp đồng", 404);

  const [logs] = await db.query(
    `SELECT l.id, l.action, l.from_status, l.to_status, l.note, l.metadata_json,
            l.created_at, COALESCE(e.full_name, u.username) AS actor_name
       FROM contract_termination_logs l
       LEFT JOIN users u ON u.id = l.actor_user_id
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE l.termination_id = ?
      ORDER BY l.created_at ASC, l.id ASC`,
    [id],
  );

  return {
    ...normalizeTerminationRow(rows[0]),
    logs: logs.map((l) => ({
      ...l,
      metadata_json: parseJsonSafe(l.metadata_json, null),
    })),
  };
};

export const createContractTermination = async (user, payload = {}) => {
  await ensureOffboardingHandoverSchema();
  const userId = actorUserId(user);
  const contractId = parsePositiveInt(payload.contract_id, "Hợp đồng");
  if (!contractId) throw fail("Vui lòng chọn hợp đồng cần thanh lý");

  const terminationType = normalizeTerminationType(payload.termination_type);
  if (!TERMINATION_TYPES.includes(terminationType)) {
    throw fail("Loại chấm dứt hợp đồng không hợp lệ");
  }
  const noNoticePenalty = terminationType === "EXPIRED_NO_RENEW" ? 1 : 0;

  const reason = String(payload.reason || "").trim();
  if (!reason) throw fail("Vui lòng nhập lý do thanh lý hợp đồng");

  const noticeDate = parseDate(payload.notice_date, "Ngày báo nghỉ", {
    required: false,
  });
  const effectiveDate = parseDate(
    payload.effective_date,
    "Ngày nghỉ chính thức",
    { required: true },
  );
  if (noticeDate && effectiveDate < noticeDate) {
    throw fail("Ngày nghỉ chính thức không được trước ngày báo nghỉ");
  }

  const checklist = normalizeChecklist(payload.handover_checklist);
  const finalSettlementAmount = parseAmount(payload.final_settlement_amount);
  const settlementNote =
    String(payload.settlement_note || "").trim().slice(0, 5000) || null;
  const cancelConflictingRenewal = Boolean(payload.cancel_conflicting_renewal);

  const createdId = await withTransaction(async (connection) => {
    const [[contract]] = await connection.query(
      "SELECT id, employee_id, contract_code, status FROM contracts WHERE id = ? FOR UPDATE",
      [contractId],
    );
    if (!contract) throw fail("Không tìm thấy hợp đồng", 404);
    if (String(contract.status || "").toUpperCase() === "TERMINATED") {
      throw fail("Hợp đồng này đã được chấm dứt / thanh lý trước đó", 409);
    }

    const placeholders = ACTIVE_TERMINATION_STATUSES.map(() => "?").join(", ");
    const [existingActive] = await connection.query(
      `SELECT id, termination_code
         FROM contract_terminations
        WHERE contract_id = ? AND status IN (${placeholders})
        LIMIT 1`,
      [contractId, ...ACTIVE_TERMINATION_STATUSES],
    );
    if (existingActive.length > 0) {
      throw fail(
        `Hợp đồng đã có phiếu thanh lý đang xử lý (${existingActive[0].termination_code})`,
        409,
      );
    }

    // Chặn xung đột Tái ký
    const openRenewals = await findOpenRenewals(connection, contractId);
    let cancelledRenewalId = null;
    if (openRenewals.length > 0) {
      if (!cancelConflictingRenewal) {
        const first = openRenewals[0];
        throw fail(
          `Hợp đồng đang có phiếu tái ký chưa đóng (${first.case_code} - ${first.status}). Vui lòng xác nhận hủy phiếu tái ký để tiếp tục tạo thanh lý.`,
          409,
          { code: "RENEWAL_CONFLICT", renewals: openRenewals },
        );
      }
      cancelledRenewalId = Number(openRenewals[0].id);
      for (const ren of openRenewals) {
        await connection.query(
          `UPDATE contract_renewals
              SET is_open = 0,
                  status = 'CANCELLED',
                  closed_reason = 'Tự động hủy do chốt tạo phiếu thanh lý hợp đồng',
                  completed_at = NOW()
            WHERE id = ?`,
          [ren.id],
        );
      }
    }

    const code = generateTerminationCode();
    const [insertRes] = await connection.query(
      `INSERT INTO contract_terminations
        (termination_code, contract_id, employee_id, termination_type, reason,
         notice_date, effective_date, status, handover_checklist,
         final_settlement_amount, settlement_note, cancelled_renewal_id,
         no_notice_penalty, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?)`,
      [
        code,
        contractId,
        contract.employee_id,
        terminationType,
        reason.slice(0, 5000),
        noticeDate,
        effectiveDate,
        JSON.stringify(checklist),
        finalSettlementAmount,
        settlementNote,
        cancelledRenewalId,
        noNoticePenalty,
        userId,
        userId,
      ],
    );

    const terminationId = Number(insertRes.insertId);
    await writeLog(connection, {
      terminationId,
      action: "CREATE",
      fromStatus: null,
      toStatus: "DRAFT",
      actorId: userId,
      note: cancelledRenewalId
        ? `Tạo phiếu thanh lý ${code} (đã hủy phiếu tái ký #${cancelledRenewalId})`
        : `Tạo phiếu thanh lý ${code}`,
      metadata: cancelledRenewalId
        ? { cancelled_renewal_ids: openRenewals.map((r) => r.id) }
        : null,
    });

    return terminationId;
  });

  return getContractTerminationDetail(user, createdId);
};

export const updateContractTermination = async (user, terminationId, payload = {}) => {
  const id = parsePositiveInt(terminationId, "Mã phiếu thanh lý");
  if (!id) throw fail("Mã phiếu thanh lý không hợp lệ");
  const userId = actorUserId(user);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_terminations WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu thanh lý hợp đồng", 404);
    if (["COMPLETED", "CANCELLED"].includes(current.status)) {
      throw fail("Phiếu thanh lý đã đóng, không thể chỉnh sửa", 409);
    }

    const terminationType = payload.termination_type
      ? normalizeTerminationType(payload.termination_type)
      : current.termination_type;
    if (!TERMINATION_TYPES.includes(terminationType)) {
      throw fail("Loại chấm dứt hợp đồng không hợp lệ");
    }
    const noNoticePenalty = terminationType === "EXPIRED_NO_RENEW" ? 1 : 0;

    const reason =
      payload.reason !== undefined
        ? String(payload.reason || "").trim()
        : current.reason;
    if (!reason) throw fail("Vui lòng nhập lý do thanh lý");

    const noticeDate =
      payload.notice_date !== undefined
        ? parseDate(payload.notice_date, "Ngày báo nghỉ", { required: false })
        : formatDateOnly(current.notice_date);
    const effectiveDate =
      payload.effective_date !== undefined
        ? parseDate(payload.effective_date, "Ngày nghỉ chính thức", {
            required: true,
          })
        : formatDateOnly(current.effective_date);

    const checklist =
      payload.handover_checklist !== undefined
        ? normalizeChecklist(payload.handover_checklist)
        : normalizeChecklist(current.handover_checklist);
    const amount =
      payload.final_settlement_amount !== undefined
        ? parseAmount(payload.final_settlement_amount)
        : Number(current.final_settlement_amount || 0);
    const settlementNote =
      payload.settlement_note !== undefined
        ? String(payload.settlement_note || "").trim().slice(0, 5000) || null
        : current.settlement_note;

    await connection.query(
      `UPDATE contract_terminations
          SET termination_type = ?, reason = ?, notice_date = ?, effective_date = ?,
              handover_checklist = ?, final_settlement_amount = ?, settlement_note = ?,
              no_notice_penalty = ?, updated_by = ?
        WHERE id = ?`,
      [
        terminationType,
        reason.slice(0, 5000),
        noticeDate,
        effectiveDate,
        JSON.stringify(checklist),
        amount,
        settlementNote,
        noNoticePenalty,
        userId,
        id,
      ],
    );

    await writeLog(connection, {
      terminationId: id,
      action: "UPDATE",
      fromStatus: current.status,
      toStatus: current.status,
      actorId: userId,
      note: "Cập nhật thông tin / checklist bàn giao",
    });
  });

  return getContractTerminationDetail(user, id);
};

export const submitContractTermination = async (user, terminationId) => {
  const id = parsePositiveInt(terminationId, "Mã phiếu thanh lý");
  if (!id) throw fail("Mã phiếu thanh lý không hợp lệ");
  const userId = actorUserId(user);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_terminations WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu thanh lý hợp đồng", 404);
    if (current.status !== "DRAFT") {
      throw fail("Chỉ có thể trình duyệt phiếu ở trạng thái Nháp (DRAFT)", 409);
    }

    await connection.query(
      "UPDATE contract_terminations SET status = 'PENDING_APPROVAL', updated_by = ? WHERE id = ?",
      [userId, id],
    );
    await writeLog(connection, {
      terminationId: id,
      action: "SUBMIT",
      fromStatus: "DRAFT",
      toStatus: "PENDING_APPROVAL",
      actorId: userId,
      note: "Trình duyệt đề xuất thanh lý hợp đồng",
    });
  });

  const detail = await getContractTerminationDetail(user, id);
  notify(db, {
    roles: ["DIRECTOR"],
    type: "CONTRACT_TERMINATION_SUBMITTED",
    title: `Phiếu thanh lý ${detail.termination_code} chờ duyệt`,
    message: `Đề xuất thanh lý hợp đồng ${detail.contract_code} (${detail.employee_name}) đang chờ Giám đốc phê duyệt.`,
    priority: "HIGH",
    require_action: true,
    action_label: "Xem & duyệt thanh lý",
    target_type: "CONTRACT_TERMINATION",
    target_id: id,
    dedupe_key: `TERM_SUBMIT:${id}:${Date.now()}`,
    urls: { approver: "#/cham-dut-hop-dong", hr: "#/cham-dut-hop-dong", employee: "#/ho-so-ca-nhan" },
    payload: { termination_id: id, contract_id: detail.contract_id, termination_code: detail.termination_code },
  }).catch((err) => console.warn("Notify submit termination failed:", err?.message || err));
  return detail;
};

export const approveContractTermination = async (user, terminationId, payload = {}) => {
  if (!isDirectorOrSuper(user)) {
    throw fail("Chỉ Giám đốc hoặc Quản trị hệ thống được phê duyệt thanh lý", 403);
  }
  const id = parsePositiveInt(terminationId, "Mã phiếu thanh lý");
  if (!id) throw fail("Mã phiếu thanh lý không hợp lệ");
  const userId = actorUserId(user);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_terminations WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu thanh lý hợp đồng", 404);
    if (current.status !== "PENDING_APPROVAL") {
      throw fail("Phiếu thanh lý không ở trạng thái Chờ duyệt", 409);
    }

    await connection.query(
      `UPDATE contract_terminations
          SET status = 'HANDOVER_IN_PROGRESS',
              approved_by = ?, approved_at = NOW(), updated_by = ?
        WHERE id = ?`,
      [userId, userId, id],
    );
    await writeLog(connection, {
      terminationId: id,
      action: "APPROVE",
      fromStatus: "PENDING_APPROVAL",
      toStatus: "HANDOVER_IN_PROGRESS",
      actorId: userId,
      note: String(payload.note || "Phê duyệt, chuyển sang bước bàn giao").slice(0, 1000),
    });
  });

  const detail = await getContractTerminationDetail(user, id);
  notify(db, {
    hrContractManagers: true,
    userIds: detail.created_by ? [detail.created_by] : [],
    excludeUserIds: userId ? [userId] : [],
    type: "CONTRACT_TERMINATION_APPROVED",
    title: `Phiếu thanh lý ${detail.termination_code} đã được duyệt`,
    message: `Phiếu thanh lý ${detail.termination_code} (${detail.employee_name}) đã chuyển sang bước bàn giao.`,
    priority: "MEDIUM",
    action_label: "Thực hiện bàn giao",
    target_type: "CONTRACT_TERMINATION",
    target_id: id,
    dedupe_key: `TERM_APPROVE:${id}`,
    urls: { hr: "#/cham-dut-hop-dong", approver: "#/cham-dut-hop-dong", employee: "#/ho-so-ca-nhan" },
    payload: { termination_id: id, contract_id: detail.contract_id },
  }).catch((err) => console.warn("Notify approve termination failed:", err?.message || err));
  return detail;
};

export const rejectContractTermination = async (user, terminationId, payload = {}) => {
  if (!isDirectorOrSuper(user)) {
    throw fail("Chỉ Giám đốc hoặc Quản trị hệ thống được trả về phiếu thanh lý", 403);
  }
  const id = parsePositiveInt(terminationId, "Mã phiếu thanh lý");
  if (!id) throw fail("Mã phiếu thanh lý không hợp lệ");
  const note = String(payload.reason || payload.note || "").trim();
  if (!note) throw fail("Vui lòng nhập lý do trả về");
  const userId = actorUserId(user);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_terminations WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu thanh lý hợp đồng", 404);
    if (current.status !== "PENDING_APPROVAL") {
      throw fail("Chỉ có thể trả về phiếu ở trạng thái Chờ duyệt", 409);
    }

    await connection.query(
      "UPDATE contract_terminations SET status = 'DRAFT', updated_by = ? WHERE id = ?",
      [userId, id],
    );
    await writeLog(connection, {
      terminationId: id,
      action: "REJECT_TO_DRAFT",
      fromStatus: "PENDING_APPROVAL",
      toStatus: "DRAFT",
      actorId: userId,
      note: note.slice(0, 1000),
    });
  });

  const detail = await getContractTerminationDetail(user, id);
  notify(db, {
    hrContractManagers: true,
    userIds: detail.created_by ? [detail.created_by] : [],
    excludeUserIds: userId ? [userId] : [],
    type: "CONTRACT_TERMINATION_REJECTED",
    title: `Phiếu thanh lý ${detail.termination_code} bị trả về nháp`,
    message: `Phiếu thanh lý ${detail.termination_code} (${detail.employee_name}) bị trả về: ${note}`,
    priority: "HIGH",
    action_label: "Chỉnh sửa phiếu",
    target_type: "CONTRACT_TERMINATION",
    target_id: id,
    dedupe_key: `TERM_REJECT:${id}:${Date.now()}`,
    urls: { hr: "#/cham-dut-hop-dong", approver: "#/cham-dut-hop-dong", employee: "#/ho-so-ca-nhan" },
    payload: { termination_id: id, contract_id: detail.contract_id, reason: note },
  }).catch((err) => console.warn("Notify reject termination failed:", err?.message || err));
  return detail;
};

export const markReadyToSignTermination = async (user, terminationId, payload = {}) => {
  const id = parsePositiveInt(terminationId, "Mã phiếu thanh lý");
  if (!id) throw fail("Mã phiếu thanh lý không hợp lệ");
  const userId = actorUserId(user);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_terminations WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu thanh lý hợp đồng", 404);
    if (current.status !== "HANDOVER_IN_PROGRESS") {
      throw fail("Phiếu thanh lý phải ở bước Đang bàn giao (HANDOVER_IN_PROGRESS)", 409);
    }

    const checklist =
      payload.handover_checklist !== undefined
        ? normalizeChecklist(payload.handover_checklist)
        : normalizeChecklist(current.handover_checklist);
    assertRequiredChecklistDone(checklist);

    const amount =
      payload.final_settlement_amount !== undefined
        ? parseAmount(payload.final_settlement_amount)
        : Number(current.final_settlement_amount || 0);

    await connection.query(
      `UPDATE contract_terminations
          SET status = 'READY_TO_SIGN',
              handover_checklist = ?,
              final_settlement_amount = ?,
              updated_by = ?
        WHERE id = ?`,
      [JSON.stringify(checklist), amount, userId, id],
    );
    await writeLog(connection, {
      terminationId: id,
      action: "READY_TO_SIGN",
      fromStatus: "HANDOVER_IN_PROGRESS",
      toStatus: "READY_TO_SIGN",
      actorId: userId,
      note: String(payload.note || "Hoàn tất bàn giao, sẵn sàng ký thanh lý").slice(0, 1000),
    });
  });

  const detail = await getContractTerminationDetail(user, id);
  notify(db, {
    hrContractManagers: true,
    roles: ["DIRECTOR"],
    excludeUserIds: userId ? [userId] : [],
    type: "CONTRACT_TERMINATION_READY_TO_SIGN",
    title: `Phiếu thanh lý ${detail.termination_code} sẵn sàng ký`,
    message: `Hồ sơ bàn giao của ${detail.employee_name} (${detail.contract_code}) đã hoàn tất, sẵn sàng ký biên bản thanh lý.`,
    priority: "HIGH",
    action_label: "Mở phiếu thanh lý",
    target_type: "CONTRACT_TERMINATION",
    target_id: id,
    dedupe_key: `TERM_READY:${id}`,
    urls: { approver: "#/cham-dut-hop-dong", hr: "#/cham-dut-hop-dong", employee: "#/ho-so-ca-nhan" },
    payload: { termination_id: id, contract_id: detail.contract_id },
  }).catch((err) => console.warn("Notify ready-to-sign termination failed:", err?.message || err));
  return detail;
};

export const completeContractTermination = async (user, terminationId, payload = {}) => {
  await ensureOffboardingHandoverSchema();
  const id = parsePositiveInt(terminationId, "Mã phiếu thanh lý");
  if (!id) throw fail("Mã phiếu thanh lý không hợp lệ");
  const userId = actorUserId(user);
  const overrideGate = Boolean(payload?.override_handover_gate);
  const overrideGateNote = String(payload?.override_gate_note || "").trim().slice(0, 2000);

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_terminations WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu thanh lý hợp đồng", 404);
    if (current.status !== "READY_TO_SIGN") {
      throw fail("Chỉ có thể hoàn tất thanh lý khi phiếu đang ở trạng thái READY_TO_SIGN", 409);
    }

    // Cổng kiểm tra bàn giao (Handover Gate): chỉ áp dụng khi phiếu có gắn work_handover_id hoặc asset_handover_id
    // Các phiếu thanh lý cũ (cả 2 cột NULL) vẫn hoạt động hoàn toàn bình thường.
    let gateOverridden = false;
    if (current.work_handover_id || current.asset_handover_id) {
      const incompleteParts = [];
      if (current.work_handover_id) {
        const [[wh]] = await connection.query(
          "SELECT handover_code, status FROM work_handovers WHERE id = ? LIMIT 1",
          [Number(current.work_handover_id)],
        );
        if (wh && String(wh.status || "").toUpperCase() !== "APPROVED") {
          incompleteParts.push(`Bàn giao công việc (${wh.handover_code}: ${wh.status})`);
        }
      }
      if (current.asset_handover_id) {
        const [[ah]] = await connection.query(
          "SELECT handover_code, status FROM asset_handovers WHERE id = ? LIMIT 1",
          [Number(current.asset_handover_id)],
        );
        if (ah && String(ah.status || "").toUpperCase() !== "APPROVED") {
          incompleteParts.push(`Bàn giao tài sản (${ah.handover_code}: ${ah.status})`);
        }
      }
      if (incompleteParts.length > 0) {
        if (!overrideGate) {
          throw fail(
            `Chưa hoàn tất cổng kiểm tra bàn giao: ${incompleteParts.join(", ")}. Vui lòng đợi cả 2 phiếu được APPROVED hoặc xác nhận ngoại lệ có ghi chú.`,
            400,
            { code: "HANDOVER_GATE_INCOMPLETE" },
          );
        }
        if (!overrideGateNote) {
          throw fail(
            "Vui lòng nhập lý do/ghi chú bắt buộc khi xác nhận hoàn tất thanh lý ngoại lệ.",
            400,
          );
        }
        gateOverridden = true;
      }
    }

    // Điều kiện bắt buộc 1: Hoàn tất toàn bộ mục required trong handover_checklist
    if (!gateOverridden) {
      assertRequiredChecklistDone(current.handover_checklist);
    }

    // Điều kiện bắt buộc 2: Phải có file Biên bản thanh lý (LIQUIDATION_MINUTES)
    if (!current.liquidation_file_id) {
      throw fail(
        "Bắt buộc tải lên file Biên bản thanh lý (LIQUIDATION_MINUTES) trước khi hoàn tất",
        400,
      );
    }

    const [[liqFile]] = await connection.query(
      `SELECT id FROM contract_files
        WHERE id = ? AND contract_id = ? AND file_category = 'LIQUIDATION_MINUTES'
        LIMIT 1`,
      [current.liquidation_file_id, current.contract_id],
    );
    if (!liqFile) {
      throw fail("Không tìm thấy file Biên bản thanh lý hợp lệ trong hệ thống", 400);
    }

    const effDate = formatDateOnly(current.effective_date);

    // 1. Cập nhật phiếu thanh lý -> COMPLETED
    await connection.query(
      `UPDATE contract_terminations
          SET status = 'COMPLETED',
              override_handover_gate = ?,
              override_gate_note = ?,
              completed_by = ?, completed_at = NOW(), updated_by = ?
        WHERE id = ?`,
      [
        gateOverridden ? 1 : Number(current.override_handover_gate || 0),
        gateOverridden ? overrideGateNote : current.override_gate_note || null,
        userId,
        userId,
        id,
      ],
    );

    // 2. Hiệu ứng dây chuyền 1: Khóa hợp đồng -> TERMINATED
    await connection.query(
      `UPDATE contracts
          SET status = 'TERMINATED',
              actual_end_reason = ?,
              actual_end_at = NOW()
        WHERE id = ?`,
      [current.termination_type, current.contract_id],
    );

    // 3. Hiệu ứng dây chuyền 2: Cập nhật nhân viên -> RESIGNED + resign_date
    await connection.query(
      `UPDATE employees
          SET work_status = 'RESIGNED',
              resign_date = ?
        WHERE id = ?`,
      [effDate, current.employee_id],
    );

    // 4. Thông báo hoàn tất cho HR & nhân viên liên quan (trước khi khóa users.is_active = 0)
    await notify(connection, {
      hrContractManagers: true,
      employeeIds: [current.employee_id],
      type: "CONTRACT_TERMINATION_COMPLETED",
      title: `Hoàn tất thanh lý ${current.termination_code}`,
      message: `Hợp đồng đã hoàn tất thanh lý hiệu lực từ ngày ${effDate}. Hồ sơ đã chuyển sang nghỉ việc và khóa tài khoản đăng nhập.`,
      priority: "MEDIUM",
      action_label: "Xem hồ sơ",
      target_type: "CONTRACT_TERMINATION",
      target_id: id,
      dedupe_key: `TERM_COMPLETE:${id}`,
      urls: { hr: "#/cham-dut-hop-dong", approver: "#/cham-dut-hop-dong", employee: "#/ho-so-ca-nhan" },
      payload: { termination_id: id, contract_id: current.contract_id, employee_id: current.employee_id },
    });

    // 5. Hiệu ứng dây chuyền 3: Khóa tài khoản đăng nhập (users.is_active = 0)
    await connection.query(
      "UPDATE users SET is_active = 0 WHERE employee_id = ?",
      [current.employee_id],
    );

    // 5. Safety net: đóng mọi phiếu tái ký còn mở của hợp đồng này
    try {
      await connection.query(
        `UPDATE contract_renewals
            SET is_open = 0,
                status = 'CANCELLED',
                closed_reason = 'Hợp đồng đã hoàn tất thanh lý',
                completed_at = NOW()
          WHERE old_contract_id = ? AND is_open = 1`,
        [current.contract_id],
      );
    } catch (error) {
      if (error?.code !== "ER_NO_SUCH_TABLE") throw error;
    }

    await writeLog(connection, {
      terminationId: id,
      action: "COMPLETE",
      fromStatus: "READY_TO_SIGN",
      toStatus: "COMPLETED",
      actorId: userId,
      note: String(
        payload.note ||
          "Hoàn tất thanh lý: đã khóa hợp đồng (TERMINATED), chuyển nhân viên sang RESIGNED và khóa tài khoản đăng nhập",
      ).slice(0, 1000),
      metadata: {
        contract_id: current.contract_id,
        employee_id: current.employee_id,
        effective_date: effDate,
      },
    });
  });

  return getContractTerminationDetail(user, id);
};

export const cancelContractTermination = async (user, terminationId, payload = {}) => {
  const id = parsePositiveInt(terminationId, "Mã phiếu thanh lý");
  if (!id) throw fail("Mã phiếu thanh lý không hợp lệ");
  const userId = actorUserId(user);
  const cancelReason = String(payload.cancel_reason || payload.reason || "").trim();

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT * FROM contract_terminations WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu thanh lý hợp đồng", 404);
    if (["COMPLETED", "CANCELLED"].includes(current.status)) {
      throw fail("Không thể hủy phiếu thanh lý đã hoàn tất hoặc đã hủy", 409);
    }

    await connection.query(
      `UPDATE contract_terminations
          SET status = 'CANCELLED', cancel_reason = ?, updated_by = ?
        WHERE id = ?`,
      [cancelReason ? cancelReason.slice(0, 5000) : null, userId, id],
    );
    await writeLog(connection, {
      terminationId: id,
      action: "CANCEL",
      fromStatus: current.status,
      toStatus: "CANCELLED",
      actorId: userId,
      note: cancelReason || "Hủy phiếu thanh lý (rút đơn)",
    });
  });

  return getContractTerminationDetail(user, id);
};

export const uploadTerminationFile = async (
  user,
  terminationId,
  fileCategoryRaw,
  uploadedFile,
) => {
  const id = parsePositiveInt(terminationId, "Mã phiếu thanh lý");
  if (!id) throw fail("Mã phiếu thanh lý không hợp lệ");
  if (!uploadedFile) throw fail("Vui lòng chọn file đính kèm (.pdf hoặc .docx)");

  const fileCategory = String(fileCategoryRaw || "")
    .trim()
    .toUpperCase();
  if (!ALLOWED_FILE_CATEGORIES.includes(fileCategory)) {
    throw fail(
      "Loại file không hợp lệ (chỉ nhận TERMINATION_DECISION hoặc LIQUIDATION_MINUTES)",
    );
  }

  const userId = actorUserId(user);
  const employeeId = Number(user?.employee_id) > 0 ? Number(user.employee_id) : null;
  const extension = /\.pdf$/i.test(path.extname(uploadedFile.originalname || ""))
    ? "pdf"
    : "docx";
  const relativePath = toStoredRelativePath(uploadedFile.path);
  const checksum = sha256File(uploadedFile.path);
  const groupCode = `${fileCategory}_${id}`;

  await withTransaction(async (connection) => {
    const [[current]] = await connection.query(
      "SELECT id, contract_id, status FROM contract_terminations WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!current) throw fail("Không tìm thấy phiếu thanh lý hợp đồng", 404);
    if (current.status === "CANCELLED") {
      throw fail("Không thể tải file cho phiếu thanh lý đã hủy", 409);
    }

    const [existing] = await connection.query(
      `SELECT id, version_no
         FROM contract_files
        WHERE contract_id = ? AND file_group_code = ?
        ORDER BY version_no DESC, id DESC
        LIMIT 1`,
      [current.contract_id, groupCode],
    );
    const prev = existing[0] || null;
    const nextVersion = Number(prev?.version_no || 0) + 1;

    await connection.query(
      `UPDATE contract_files
          SET is_current = 0
        WHERE contract_id = ? AND file_group_code = ? AND is_current = 1`,
      [current.contract_id, groupCode],
    );

    const [insertRes] = await connection.query(
      `INSERT INTO contract_files
        (contract_id, version_no, file_name, stored_name, file_path, file_ext,
         mime_type, file_size, uploaded_by, file_category, file_group_code,
         is_current, replaced_file_id, checksum_sha256, uploaded_by_user_id,
         storage_provider, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'LOCAL', ?, NOW())`,
      [
        current.contract_id,
        nextVersion,
        uploadedFile.originalname,
        path.basename(uploadedFile.path),
        relativePath,
        extension,
        uploadedFile.mimetype ||
          (extension === "pdf"
            ? "application/pdf"
            : "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        uploadedFile.size,
        employeeId,
        fileCategory,
        groupCode,
        prev ? Number(prev.id) : null,
        checksum,
        userId,
        `File ${fileCategory} của phiếu thanh lý #${id}`,
      ],
    );

    const fileId = Number(insertRes.insertId);
    const targetCol =
      fileCategory === "TERMINATION_DECISION"
        ? "decision_file_id"
        : "liquidation_file_id";
    await connection.query(
      `UPDATE contract_terminations SET ${targetCol} = ?, updated_by = ? WHERE id = ?`,
      [fileId, userId, id],
    );

    await writeLog(connection, {
      terminationId: id,
      action: "UPLOAD_FILE",
      fromStatus: current.status,
      toStatus: current.status,
      actorId: userId,
      note: `Tải lên ${fileCategory === "TERMINATION_DECISION" ? "Quyết định nghỉ việc" : "Biên bản thanh lý"}: ${uploadedFile.originalname}`,
      metadata: { file_id: fileId, file_category: fileCategory },
    });
  });

  return getContractTerminationDetail(user, id);
};

export const getTerminationFileDownload = async (
  user,
  terminationId,
  fileCategoryRaw,
) => {
  const detail = await getContractTerminationDetail(user, terminationId);
  const category = String(fileCategoryRaw || "").trim().toUpperCase();
  if (!DOWNLOADABLE_FILE_CATEGORIES.includes(category)) {
    throw fail("Loại file không hợp lệ");
  }

  let fileId = null;
  if (category === "TERMINATION_DECISION") {
    fileId = detail.decision_file_id;
  } else if (category === "LIQUIDATION_MINUTES") {
    fileId = detail.liquidation_file_id;
  } else if (category === "WORK_HANDOVER") {
    fileId = detail.work_handover_file_id || detail.handover_gate?.work?.pdf_file_id || null;
  } else if (category === "ASSET_HANDOVER") {
    fileId = detail.asset_handover_file_id || detail.handover_gate?.asset?.pdf_file_id || null;
  }
  if (!fileId) throw fail("Chưa có file đính kèm cho mục này", 404);

  const [[fileRow]] = await db.query(
    "SELECT id, file_name, file_path, mime_type FROM contract_files WHERE id = ? LIMIT 1",
    [fileId],
  );
  if (!fileRow) throw fail("Không tìm thấy thông tin file", 404);

  const fullPath = resolveExistingPathWithinRoots(
    CONTRACT_FILE_ROOT,
    fileRow.file_path,
  );
  if (!fullPath || !fs.existsSync(fullPath)) {
    throw fail("File không tồn tại trên máy chủ", 404);
  }
  return {
    fullPath,
    fileName: fileRow.file_name,
    mimeType: fileRow.mime_type || "application/octet-stream",
  };
};
