import crypto from "node:crypto";
import { db } from "../../config/database.js";
import { hasAnyPermission } from "../../utils/helper.js";
import {
  INTENT_REQUEST_ACTION_CODE,
  fail,
  isHrRenewalRole,
  normalizeText,
  parsePositiveInt,
  runInTransaction,
} from "./contract-renewals-common.js";
import { resolveEvaluationHr } from "./contract-renewals-evaluation-notification.js";
import {
  createNotification,
  publishNotificationRow,
} from "../notifications/notification.service.js";
import { ensureOffboardingHandoverSchema } from "../offboarding/offboardingSchema.js";
import { createWorkHandoverInTx } from "../offboarding/workHandovers.service.js";
import { createAssetHandoverInTx } from "../offboarding/assetHandovers.service.js";

export const DECLINE_STATUS = "EMPLOYEE_DECLINED";
export const DECLINE_ACTION_CODE = "EMPLOYEE_DECLINED_RENEWAL";
export const COUNTER_OFFER_ACTION_CODE = "COUNTER_OFFER_CREATED";
export const CONFIRM_EXPIRY_ACTION_CODE = "EXPIRY_CONFIRMED_AFTER_DECLINE";
export const DECLINE_NOTIFICATION_TYPE = "CONTRACT_RENEWAL_EMPLOYEE_DECLINED";

let schemaEnsured = false;

export const ensureDeclineSchema = async () => {
  if (schemaEnsured) return;
  const statements = [
    `ALTER TABLE contract_renewals ADD COLUMN decline_reason TEXT NULL`,
    `ALTER TABLE contract_renewals ADD COLUMN declined_at DATETIME NULL`,
    `ALTER TABLE contract_renewals ADD COLUMN renewal_round INT NOT NULL DEFAULT 1`,
    `ALTER TABLE contract_renewals ADD COLUMN previous_renewal_case_id BIGINT NULL`,
    `ALTER TABLE contracts ADD COLUMN is_renewal_declined TINYINT(1) NOT NULL DEFAULT 0`,
  ];
  for (const sql of statements) {
    try {
      await db.query(sql);
    } catch (err) {
      const code = String(err?.code || "");
      const msg = String(err?.message || "");
      if (
        code === "ER_DUP_FIELDNAME" ||
        /duplicate column/i.test(msg)
      ) {
        continue;
      }
      if (
        code === "ER_NO_SUCH_TABLE" ||
        code === "ECONNREFUSED" ||
        code === "ENOTFOUND"
      ) {
        return;
      }
    }
  }
  schemaEnsured = true;
};

const assertHrManagePermission = (user) => {
  const allowed =
    isHrRenewalRole(user) ||
    hasAnyPermission(user, ["HR.CONTRACT_MANAGE", "ADMIN.FULL"]);
  if (!allowed) {
    throw fail("Chỉ HR hoặc Quản trị viên mới được thực hiện thao tác này.", 403);
  }
};

const resolveActorEmployeeId = async (connection, user) => {
  let employeeId = parsePositiveInt(user?.employee_id, null);
  if (!employeeId && user?.user_id) {
    const [rows] = await connection
      .query("SELECT employee_id FROM users WHERE id = ? LIMIT 1", [
        Number(user.user_id),
      ])
      .catch(() => [[]]);
    employeeId = parsePositiveInt(rows[0]?.employee_id, null);
  }
  return employeeId;
};

const toIsoDate = (val) => {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return null;
};

const formatDateLabel = (value, fallback = "chưa xác định") => {
  const iso = toIsoDate(value);
  if (!iso) return fallback;
  const parts = iso.split("-");
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return iso;
};

const insertRenewalAuditLog = async (
  connection,
  {
    caseId,
    actorUserId,
    actionCode,
    fromStage,
    toStage,
    fromStatus,
    toStatus,
    note,
    payloadBefore = null,
    payloadAfter = null,
  },
) => {
  await connection.query(
    `INSERT INTO contract_renewal_logs (
       renewal_case_id,
       stage_code,
       action_code,
       from_status,
       to_status,
       actor_user_id,
       comment,
       payload_before,
       payload_after
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      Number(caseId),
      toStage || fromStage || DECLINE_STATUS,
      actionCode,
      fromStatus || null,
      toStatus || null,
      actorUserId ? Number(actorUserId) : null,
      note ? String(note).slice(0, 2000) : null,
      payloadBefore ? JSON.stringify(payloadBefore) : null,
      payloadAfter ? JSON.stringify(payloadAfter) : null,
    ],
  );
};

const collectDeclineRecipients = async (connection, row, actorUserId) => {
  const recipients = new Map();
  const addRecipient = (u, roleTag) => {
    const uid = parsePositiveInt(u?.user_id, null);
    if (!uid || uid === Number(actorUserId)) return;
    if (!recipients.has(uid)) {
      recipients.set(uid, {
        user_id: uid,
        employee_id: parsePositiveInt(u?.employee_id, null),
        role_tag: roleTag,
      });
    }
  };

  // 1. HR phụ trách (ưu tiên HR xử lý hồ sơ, fallback HR có quyền HR.CONTRACT_MANAGE)
  const primaryHr = await resolveEvaluationHr(connection, row.case_id).catch(
    () => null,
  );
  if (primaryHr?.user_id) {
    addRecipient(primaryHr, "HR");
  } else {
    const [hrUsers] = await connection
      .query(
        `SELECT DISTINCT u.id AS user_id, u.employee_id
           FROM users u
           INNER JOIN role_permissions rp ON rp.role_id = u.role_id
           INNER JOIN permissions p ON p.id = rp.permission_id
          WHERE u.is_active = 1
            AND p.permission_code = 'HR.CONTRACT_MANAGE'
          LIMIT 5`,
      )
      .catch(() => [[]]);
    for (const hr of hrUsers) addRecipient(hr, "HR");
  }

  // 2. Quản lý trực tiếp của nhân viên
  const managerEmpId = parsePositiveInt(
    row.manager_employee_id_snapshot || row.employee_manager_id,
    null,
  );
  if (managerEmpId) {
    const [mgrRows] = await connection
      .query(
        `SELECT id AS user_id, employee_id
           FROM users
          WHERE employee_id = ? AND is_active = 1
          ORDER BY id ASC
          LIMIT 1`,
        [managerEmpId],
      )
      .catch(() => [[]]);
    if (mgrRows[0]) addRecipient(mgrRows[0], "MANAGER");
  }

  // 3. Giám đốc (CHỈ gửi nếu bản tái ký này trước đó thực sự đã qua bước Giám đốc duyệt)
  let wasApprovedByDirector = false;
  const approvedById = parsePositiveInt(row.approved_by_user_id, null);
  if (approvedById) {
    const [approverRows] = await connection
      .query(
        `SELECT id FROM users WHERE id = ? AND UPPER(role_id) = 'DIRECTOR' LIMIT 1`,
        [approvedById],
      )
      .catch(() => [[]]);
    if (approverRows.length) {
      wasApprovedByDirector = true;
    }
  }
  if (!wasApprovedByDirector) {
    const [dirLogRows] = await connection
      .query(
        `SELECT l.id
           FROM contract_renewal_logs l
           INNER JOIN users u ON u.id = l.actor_user_id
          WHERE l.renewal_case_id = ?
            AND UPPER(u.role_id) = 'DIRECTOR'
          LIMIT 1`,
        [Number(row.case_id)],
      )
      .catch(() => [[]]);
    if (dirLogRows.length) {
      wasApprovedByDirector = true;
    }
  }
  if (wasApprovedByDirector) {
    const [directorRows] = await connection
      .query(
        `SELECT id AS user_id, employee_id
           FROM users
          WHERE is_active = 1 AND UPPER(role_id) = 'DIRECTOR'
          ORDER BY id ASC`,
      )
      .catch(() => [[]]);
    for (const dir of directorRows) addRecipient(dir, "DIRECTOR");
  }

  return Array.from(recipients.values());
};

/**
 * 1. API Nhân viên từ chối tái ký hợp đồng
 * POST /api/contract-renewals/:caseId/decline
 */
export const declineRenewalByEmployee = async (user, caseIdParam, payload = {}) => {
  await ensureDeclineSchema();
  const caseId = parsePositiveInt(caseIdParam, null);
  if (!caseId) throw fail("Mã hồ sơ tái ký không hợp lệ.", 400);

  const actorUserId = parsePositiveInt(user?.user_id, null);
  const category = normalizeText(payload?.decline_category || payload?.reason_category).slice(0, 120);
  const detail = normalizeText(payload?.decline_reason || payload?.reason || payload?.note).slice(0, 4000);
  const fullReason = category
    ? detail
      ? `[${category}] ${detail}`
      : category
    : detail;

  if (!detail) {
    throw fail("Vui lòng nhập lý do chi tiết khi từ chối tái ký hợp đồng.", 400);
  }

  const txResult = await runInTransaction(async (connection) => {
    const actorEmployeeId = await resolveActorEmployeeId(connection, user);
    if (!actorEmployeeId) {
      throw fail("Tài khoản đang đăng nhập chưa gắn với hồ sơ nhân viên.", 403);
    }

    const [rows] = await connection.query(
      `SELECT cr.id AS case_id, cr.case_code, cr.status AS case_status,
              cr.current_stage, cr.is_open, cr.employee_id, cr.old_contract_id,
              cr.new_contract_id, cr.employee_review_status, cr.draft_status,
              cr.sign_status, cr.approval_status, cr.approved_by_user_id,
              cr.manager_employee_id_snapshot,
              COALESCE(cr.renewal_round, 1) AS renewal_round,
              DATE_FORMAT(c.end_date, '%Y-%m-%d') AS old_end_date,
              c.contract_code AS old_contract_code,
              nc.approval_status AS new_contract_approval_status,
              e.full_name AS employee_name, e.employee_code,
              e.manager_id AS employee_manager_id
         FROM contract_renewals cr
         INNER JOIN employees e ON e.id = cr.employee_id
         INNER JOIN contracts c ON c.id = cr.old_contract_id
         LEFT JOIN contracts nc ON nc.id = cr.new_contract_id
        WHERE cr.id = ?
        FOR UPDATE`,
      [caseId],
    );

    if (!rows.length) {
      throw fail("Không tìm thấy hồ sơ tái ký hợp đồng.", 404);
    }
    const row = rows[0];

    // Phân quyền: Chỉ đúng nhân viên sở hữu hợp đồng mới được từ chối
    if (Number(row.employee_id) !== Number(actorEmployeeId)) {
      throw fail("Bạn không có quyền từ chối hồ sơ tái ký của nhân viên khác.", 403);
    }

    const currentStatus = normalizeText(row.case_status).toUpperCase();
    const reviewStatus = normalizeText(row.employee_review_status).toUpperCase();
    const stage = normalizeText(row.current_stage).toUpperCase();
    const newApproval = normalizeText(row.new_contract_approval_status).toUpperCase();

    if (currentStatus === DECLINE_STATUS || reviewStatus === DECLINE_STATUS) {
      throw fail("Hồ sơ tái ký này đã được bạn từ chối trước đó.", 409);
    }
    if (!Number(row.is_open) || currentStatus === "COMPLETED" || currentStatus === "NOT_RENEWED") {
      throw fail("Hồ sơ tái ký đã đóng, không thể thao tác từ chối.", 409);
    }
    const isWaitingEmployee =
      reviewStatus === "WAITING" ||
      stage === "STEP_10_EMPLOYEE_SIGN" ||
      newApproval === "PENDING_EMPLOYEE_SIGN";

    if (!isWaitingEmployee) {
      throw fail(
        "Hồ sơ tái ký không ở trạng thái chờ nhân viên phản hồi/ký xác nhận.",
        409,
      );
    }

    // Cập nhật bản ghi tái ký sang EMPLOYEE_DECLINED và khóa ký
    await connection.query(
      `UPDATE contract_renewals
          SET status = ?,
              current_stage = ?,
              employee_review_status = ?,
              employee_review_note = ?,
              draft_status = 'LOCKED',
              sign_status = 'DECLINED',
              decline_reason = ?,
              declined_at = NOW(),
              updated_at = NOW()
        WHERE id = ?`,
      [
        DECLINE_STATUS,
        DECLINE_STATUS,
        DECLINE_STATUS,
        fullReason,
        fullReason,
        caseId,
      ],
    );

    // Khóa bản nháp hợp đồng mới (nếu đã sinh) để tuyệt đối không thể ký tiếp
    if (row.new_contract_id) {
      await connection.query(
        `UPDATE contracts
            SET approval_status = ?
          WHERE id = ?`,
        [DECLINE_STATUS, Number(row.new_contract_id)],
      );
    }

    // Giữ nguyên hợp đồng hiện tại ở trạng thái ACTIVE / EXPIRING_SOON, chỉ đánh dấu cờ không tái ký
    await connection.query(
      `UPDATE contracts
          SET is_renewal_declined = 1
        WHERE id = ?`,
      [Number(row.old_contract_id)],
    );

    // Đóng assignment hiện tại của nhân viên
    await connection.query(
      `UPDATE contract_renewal_assignments
          SET is_current = 0,
              assignment_status = 'CANCELLED',
              completed_at = NOW()
        WHERE renewal_case_id = ? AND is_current = 1`,
      [caseId],
    );

    await insertRenewalAuditLog(connection, {
      caseId,
      actorUserId,
      actionCode: DECLINE_ACTION_CODE,
      fromStage: row.current_stage,
      toStage: DECLINE_STATUS,
      fromStatus: row.case_status,
      toStatus: DECLINE_STATUS,
      note: fullReason,
      payloadBefore: {
        status: row.case_status,
        current_stage: row.current_stage,
        employee_review_status: row.employee_review_status,
      },
      payloadAfter: {
        status: DECLINE_STATUS,
        decline_category: category || null,
        decline_reason: fullReason,
        old_contract_is_renewal_declined: 1,
      },
    });

    // Chuẩn bị thông báo tới HR, Quản lý trực tiếp và Giám đốc (nếu đã qua GĐ duyệt)
    const recipients = await collectDeclineRecipients(connection, row, actorUserId);
    const createdNotifications = [];
    const ts = Date.now();
    for (const rec of recipients) {
      const notif = await createNotification(connection, {
        recipient_user_id: rec.user_id,
        recipient_employee_id: rec.employee_id,
        audience_scope: "INDIVIDUAL",
        type: DECLINE_NOTIFICATION_TYPE,
        title: `Nhân viên từ chối tái ký hợp đồng (${row.case_code})`,
        message: `${row.employee_name || "Nhân viên"} (${row.employee_code || ""}) đã từ chối tái ký hợp đồng ${row.old_contract_code || ""}. Lý do: ${fullReason}`.trim(),
        priority: "HIGH",
        display_mode: "MODAL",
        require_action: rec.role_tag === "HR" ? 1 : 0,
        action_label: rec.role_tag === "HR" ? "Xem & xử lý hồ sơ" : "Xem chi tiết",
        action_url: `#/contract-renewals/${Number(row.old_contract_id)}/detail?case=${caseId}`,
        target_type: "CONTRACT_RENEWAL",
        target_id: caseId,
        dedupe_key: `${DECLINE_NOTIFICATION_TYPE}:${caseId}:${rec.user_id}:${ts}`,
        event_key: `${DECLINE_NOTIFICATION_TYPE}:${caseId}:${ts}`,
        payload: {
          renewal_case_id: caseId,
          case_code: row.case_code,
          contract_id: Number(row.old_contract_id),
          employee_id: Number(row.employee_id),
          employee_name: row.employee_name,
          decline_reason: fullReason,
          recipient_role: rec.role_tag,
        },
      }).catch(() => null);
      if (notif) createdNotifications.push(notif);
    }

    const [updatedRows] = await connection.query(
      `SELECT id AS case_id, case_code, status AS case_status, current_stage,
              employee_review_status, decline_reason,
              DATE_FORMAT(declined_at, '%Y-%m-%d %H:%i:%s') AS declined_at,
              COALESCE(renewal_round, 1) AS renewal_round
         FROM contract_renewals
        WHERE id = ? LIMIT 1`,
      [caseId],
    );

    return {
      caseData: updatedRows[0],
      notifications: createdNotifications,
    };
  });

  for (const notif of txResult.notifications) {
    try {
      publishNotificationRow(notif);
    } catch {
      // Bỏ qua lỗi realtime push nếu client chưa kết nối socket
    }
  }

  return txResult.caseData;
};

/**
 * 2. API HR Thương lượng lại (Counter-offer)
 * POST /api/contract-renewals/:caseId/counter-offer
 */
export const createCounterOfferRenewal = async (user, caseIdParam, payload = {}) => {
  await ensureDeclineSchema();
  assertHrManagePermission(user);

  const caseId = parsePositiveInt(caseIdParam, null);
  if (!caseId) throw fail("Mã hồ sơ tái ký không hợp lệ.", 400);
  const actorUserId = parsePositiveInt(user?.user_id, null);

  const txResult = await runInTransaction(async (connection) => {
    const [rows] = await connection.query(
      `SELECT cr.*,
              e.full_name AS employee_name, e.employee_code,
              c.contract_code AS old_contract_code,
              DATE_FORMAT(c.end_date, '%Y-%m-%d') AS old_contract_end_date_str
         FROM contract_renewals cr
         INNER JOIN employees e ON e.id = cr.employee_id
         INNER JOIN contracts c ON c.id = cr.old_contract_id
        WHERE cr.id = ?
        FOR UPDATE`,
      [caseId],
    );
    if (!rows.length) {
      throw fail("Không tìm thấy hồ sơ tái ký hợp đồng.", 404);
    }
    const oldRow = rows[0];
    const oldStatus = normalizeText(oldRow.status).toUpperCase();
    const oldReviewStatus = normalizeText(oldRow.employee_review_status).toUpperCase();

    if (oldStatus !== DECLINE_STATUS && oldReviewStatus !== DECLINE_STATUS) {
      throw fail(
        "Chỉ được tạo đề xuất thương lượng lại từ hồ sơ đang ở trạng thái Nhân viên từ chối (EMPLOYEE_DECLINED).",
        409,
      );
    }

    const proposedContractType =
      normalizeText(payload?.proposed_contract_type) ||
      normalizeText(oldRow.proposed_contract_type) ||
      "Xác định thời hạn 12 tháng";
    const proposedStartDate =
      toIsoDate(payload?.proposed_start_date) ||
      toIsoDate(oldRow.proposed_start_date);
    const proposedEndDate =
      payload?.proposed_end_date !== undefined
        ? toIsoDate(payload.proposed_end_date)
        : toIsoDate(oldRow.proposed_end_date);

    const rawSignedSalary =
      payload?.proposed_signed_salary !== undefined &&
      payload?.proposed_signed_salary !== ""
        ? Number(payload.proposed_signed_salary)
        : oldRow.proposed_signed_salary !== null
          ? Number(oldRow.proposed_signed_salary)
          : null;
    if (
      rawSignedSalary !== null &&
      (!Number.isFinite(rawSignedSalary) || rawSignedSalary <= 0)
    ) {
      throw fail("Mức lương đề xuất mới phải lớn hơn 0.", 400);
    }

    const rawInsuranceSalary =
      payload?.proposed_insurance_salary !== undefined &&
      payload?.proposed_insurance_salary !== ""
        ? Number(payload.proposed_insurance_salary)
        : oldRow.proposed_insurance_salary !== null
          ? Number(oldRow.proposed_insurance_salary)
          : rawSignedSalary;

    const proposalNote =
      normalizeText(payload?.proposal_note || payload?.note).slice(0, 3000) ||
      oldRow.proposal_note ||
      null;

    // Đóng cờ is_open trên bản ghi bị từ chối cũ (giữ nguyên toàn bộ thông tin & lý do từ chối làm audit log)
    await connection.query(
      `UPDATE contract_renewals
          SET is_open = 0,
              updated_at = NOW()
        WHERE id = ?`,
      [caseId],
    );

    const nextRound = Number(oldRow.renewal_round || 1) + 1;
    const baseCode = String(oldRow.case_code || `RNW-${caseId}`)
      .replace(/-R\d+(?:-\d+)?$/i, "")
      .slice(0, 26);
    let nextCaseCode = `${baseCode}-R${nextRound}`;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const candidate =
        attempt === 0
          ? `${baseCode}-R${nextRound}`
          : `${baseCode.slice(0, 22)}-R${nextRound}-${attempt}`;
      const [dupRows] = await connection.query(
        "SELECT id FROM contract_renewals WHERE case_code = ? LIMIT 1",
        [candidate],
      );
      if (!dupRows.length) {
        nextCaseCode = candidate;
        break;
      }
      if (attempt === 19) {
        nextCaseCode = `CR-R${nextRound}-${caseId}-${String(Date.now()).slice(-6)}`.slice(0, 40);
      }
    }

    // Tạo bản ghi tái ký mới (vòng tiếp theo) đẩy lại vào quy trình soạn thảo & gửi ký hiện có
    const [insertRes] = await connection.query(
      `INSERT INTO contract_renewals (
         case_code,
         old_contract_id,
         employee_id,
         department_id_snapshot,
         manager_employee_id_snapshot,
         old_contract_end_date,
         is_open,
         status,
         current_stage,
         employee_intent,
         manager_recommendation,
         manager_reason,
         evaluation_snapshot,
         proposal_status,
         approval_status,
         approved_by_user_id,
         approved_at,
         proposed_contract_type,
         proposed_start_date,
         proposed_end_date,
         proposed_signed_salary,
         proposed_insurance_salary,
         proposal_note,
         draft_status,
         employee_review_status,
         sign_status,
         renewal_round,
         previous_renewal_case_id,
         detected_by_user_id,
         created_by_user_id
       ) VALUES (
         ?, ?, ?, ?, ?, ?, 1,
         'IN_PROGRESS', 'STEP_9_DRAFTING',
         ?, ?, ?, ?,
         'APPROVED', 'APPROVED', ?, ?,
         ?, ?, ?, ?, ?, ?,
         'IN_PROGRESS', NULL, NULL,
         ?, ?, ?, ?
       )`,
      [
        nextCaseCode,
        Number(oldRow.old_contract_id),
        Number(oldRow.employee_id),
        oldRow.department_id_snapshot || null,
        oldRow.manager_employee_id_snapshot || null,
        oldRow.old_contract_end_date || oldRow.old_contract_end_date_str || null,
        oldRow.employee_intent || "Đồng ý",
        oldRow.manager_recommendation || "Tiếp tục tái ký",
        oldRow.manager_reason || null,
        oldRow.evaluation_snapshot
          ? typeof oldRow.evaluation_snapshot === "string"
            ? oldRow.evaluation_snapshot
            : JSON.stringify(oldRow.evaluation_snapshot)
          : null,
        oldRow.approved_by_user_id || null,
        oldRow.approved_at || null,
        proposedContractType,
        proposedStartDate,
        proposedEndDate,
        rawSignedSalary,
        rawInsuranceSalary,
        proposalNote,
        nextRound,
        caseId,
        oldRow.detected_by_user_id || actorUserId,
        actorUserId,
      ],
    );

    const newCaseId = Number(insertRes.insertId);

    // Bỏ cờ is_renewal_declined trên hợp đồng cũ vì HR đang thương lượng vòng mới
    await connection.query(
      `UPDATE contracts
          SET is_renewal_declined = 0
        WHERE id = ?`,
      [Number(oldRow.old_contract_id)],
    );

    await insertRenewalAuditLog(connection, {
      caseId,
      actorUserId,
      actionCode: COUNTER_OFFER_ACTION_CODE,
      fromStage: oldRow.current_stage,
      toStage: oldRow.current_stage,
      fromStatus: oldRow.status,
      toStatus: oldRow.status,
      note: `HR tạo đề xuất thương lượng vòng ${nextRound} (${nextCaseCode}).`,
      payloadAfter: {
        new_case_id: newCaseId,
        new_case_code: nextCaseCode,
        renewal_round: nextRound,
      },
    });

    await insertRenewalAuditLog(connection, {
      caseId: newCaseId,
      actorUserId,
      actionCode: COUNTER_OFFER_ACTION_CODE,
      fromStage: DECLINE_STATUS,
      toStage: "STEP_9_DRAFTING",
      fromStatus: DECLINE_STATUS,
      toStatus: "IN_PROGRESS",
      note: proposalNote || `Đề xuất thương lượng lại vòng ${nextRound} từ hồ sơ ${oldRow.case_code}.`,
      payloadAfter: {
        previous_renewal_case_id: caseId,
        renewal_round: nextRound,
        proposed_contract_type: proposedContractType,
        proposed_signed_salary: rawSignedSalary,
        proposed_insurance_salary: rawInsuranceSalary,
        proposed_start_date: proposedStartDate,
        proposed_end_date: proposedEndDate,
      },
    });

    // Ghi nhận log INTENT_REQUEST trên hồ sơ vòng mới để hiển thị ngay trong danh sách yêu cầu tái ký của nhân viên
    await connection.query(
      `INSERT INTO contract_renewal_logs (
         renewal_case_id,
         stage_code,
         action_code,
         from_status,
         to_status,
         actor_user_id,
         request_content,
         comment
       ) VALUES (?, 'STEP_9_DRAFTING', ?, 'EMPLOYEE_DECLINED', 'IN_PROGRESS', ?, ?, ?)`,
      [
        newCaseId,
        INTENT_REQUEST_ACTION_CODE,
        actorUserId || null,
        `Đề xuất tái ký thương lượng lại (Vòng ${nextRound}) cho hợp đồng ${oldRow.old_contract_code || ""}.`,
        proposalNote || null,
      ],
    );

    // Thông báo cho nhân viên biết HR đã tạo đề xuất thương lượng mới
    const [empUsers] = await connection
      .query(
        `SELECT id AS user_id, employee_id
           FROM users
          WHERE employee_id = ? AND is_active = 1
          ORDER BY id ASC
          LIMIT 1`,
        [Number(oldRow.employee_id)],
      )
      .catch(() => [[]]);

    let employeeNotification = null;
    if (empUsers[0]?.user_id) {
      employeeNotification = await createNotification(connection, {
        recipient_user_id: Number(empUsers[0].user_id),
        recipient_employee_id: Number(oldRow.employee_id),
        audience_scope: "INDIVIDUAL",
        type: "CONTRACT_RENEWAL_COUNTER_OFFER",
        title: `Đề xuất tái ký hợp đồng mới (Vòng ${nextRound})`,
        message: `Phòng Nhân sự đã tạo đề xuất thương lượng tái ký mới (${nextCaseCode}) cho hợp đồng ${oldRow.old_contract_code || ""}. HR sẽ sớm gửi bản hợp đồng mới để bạn xem xét.`,
        priority: "HIGH",
        display_mode: "BANNER",
        require_action: 0,
        action_label: "Xem hồ sơ cá nhân",
        action_url: "#/ho-so-ca-nhan",
        target_type: "CONTRACT_RENEWAL",
        target_id: newCaseId,
        dedupe_key: `CONTRACT_RENEWAL_COUNTER_OFFER:${newCaseId}`,
        event_key: `CONTRACT_RENEWAL_COUNTER_OFFER:${newCaseId}`,
        payload: {
          renewal_case_id: newCaseId,
          previous_renewal_case_id: caseId,
          case_code: nextCaseCode,
          renewal_round: nextRound,
        },
      }).catch(() => null);
    }

    return {
      newCase: {
        case_id: newCaseId,
        case_code: nextCaseCode,
        previous_renewal_case_id: caseId,
        old_contract_id: Number(oldRow.old_contract_id),
        renewal_round: nextRound,
        status: "IN_PROGRESS",
        current_stage: "STEP_9_DRAFTING",
        proposed_contract_type: proposedContractType,
        proposed_start_date: proposedStartDate,
        proposed_end_date: proposedEndDate,
        proposed_signed_salary: rawSignedSalary,
        proposed_insurance_salary: rawInsuranceSalary,
        proposal_note: proposalNote,
      },
      notification: employeeNotification,
    };
  });

  if (txResult.notification) {
    try {
      publishNotificationRow(txResult.notification);
    } catch {
      // Bỏ qua lỗi socket push
    }
  }

  return txResult.newCase;
};

/**
 * 3. API HR Xác nhận chốt không tái ký (Chấm dứt khi hết hạn)
 * POST /api/contract-renewals/:caseId/confirm-expiry
 */
export const confirmRenewalExpiry = async (user, caseIdParam, payload = {}) => {
  await ensureDeclineSchema();
  const dispatchModeRaw = normalizeText(payload?.dispatch_mode).toUpperCase();
  const hasDispatchMode = ["SEND_NOW", "SCHEDULE_SHARED", "SCHEDULE_SEPARATE"].includes(
    dispatchModeRaw,
  );
  if (hasDispatchMode) {
    await ensureOffboardingHandoverSchema();
  }
  assertHrManagePermission(user);

  const caseId = parsePositiveInt(caseIdParam, null);
  if (!caseId) throw fail("Mã hồ sơ tái ký không hợp lệ.", 400);
  const actorUserId = parsePositiveInt(user?.user_id, null);
  const confirmNote = normalizeText(payload?.note || payload?.closed_reason).slice(0, 2000);

  let workScheduledAt = null;
  let assetScheduledAt = null;
  if (dispatchModeRaw === "SCHEDULE_SHARED") {
    const sharedDate = normalizeText(
      payload?.scheduled_send_at || payload?.shared_scheduled_at || payload?.work_scheduled_at,
    );
    if (!sharedDate) {
      throw fail("Vui lòng chọn ngày hẹn gửi chung cho 2 phiếu bàn giao.", 400);
    }
    workScheduledAt = sharedDate;
    assetScheduledAt = sharedDate;
  } else if (dispatchModeRaw === "SCHEDULE_SEPARATE") {
    workScheduledAt = normalizeText(payload?.work_scheduled_at) || null;
    assetScheduledAt = normalizeText(payload?.asset_scheduled_at) || null;
  }

  const txResult = await runInTransaction(async (connection) => {
    const [rows] = await connection.query(
      `SELECT cr.id AS case_id, cr.case_code, cr.status AS case_status,
              cr.current_stage, cr.is_open, cr.employee_id, cr.old_contract_id,
              cr.employee_review_status, cr.decline_reason,
              cr.manager_employee_id_snapshot,
              c.contract_code AS old_contract_code,
              c.status AS old_contract_status,
              DATE_FORMAT(COALESCE(c.end_date, cr.old_contract_end_date), '%Y-%m-%d') AS old_end_date,
              e.full_name AS employee_name, e.employee_code,
              e.manager_id AS employee_manager_id
         FROM contract_renewals cr
         INNER JOIN employees e ON e.id = cr.employee_id
         INNER JOIN contracts c ON c.id = cr.old_contract_id
        WHERE cr.id = ?
        FOR UPDATE`,
      [caseId],
    );
    if (!rows.length) {
      throw fail("Không tìm thấy hồ sơ tái ký hợp đồng.", 404);
    }
    const row = rows[0];
    const currentStatus = normalizeText(row.case_status).toUpperCase();
    const reviewStatus = normalizeText(row.employee_review_status).toUpperCase();

    if (currentStatus !== DECLINE_STATUS && reviewStatus !== DECLINE_STATUS) {
      throw fail(
        "Chỉ được xác nhận chốt không tái ký với hồ sơ đang ở trạng thái Nhân viên từ chối.",
        409,
      );
    }

    const finalReason =
      confirmNote ||
      row.decline_reason ||
      "Nhân viên từ chối tái ký - HR xác nhận chấm dứt hợp đồng khi hết hạn.";

    await connection.query(
      `UPDATE contract_renewals
          SET is_open = 0,
              status = 'NOT_RENEWED',
              current_stage = 'CLOSED_NO_RENEWAL',
              result_code = 'EMPLOYEE_DECLINED',
              completion_status = 'NO_RENEWAL',
              termination_notice_status = 'CONFIRMED_EXPIRY',
              closed_reason = ?,
              completed_at = NOW(),
              updated_at = NOW()
        WHERE id = ?`,
      [finalReason, caseId],
    );

    // Giữ nguyên hợp đồng cũ ACTIVE / EXPIRING_SOON đến hết end_date, chỉ gắn cờ không tái ký.
    // KHÔNG khóa tài khoản nhân viên (users.is_active) và KHÔNG đổi work_status ngay lập tức.
    await connection.query(
      `UPDATE contracts
          SET is_renewal_declined = 1
        WHERE id = ?`,
      [Number(row.old_contract_id)],
    );

    // Đóng mọi assignment còn mở của hồ sơ này
    await connection.query(
      `UPDATE contract_renewal_assignments
          SET is_current = 0,
              assignment_status = 'COMPLETED',
              completed_at = NOW()
        WHERE renewal_case_id = ? AND is_current = 1`,
      [caseId],
    );

    await insertRenewalAuditLog(connection, {
      caseId,
      actorUserId,
      actionCode: CONFIRM_EXPIRY_ACTION_CODE,
      fromStage: row.current_stage,
      toStage: "CLOSED_NO_RENEWAL",
      fromStatus: row.case_status,
      toStatus: "NOT_RENEWED",
      note: finalReason,
      payloadAfter: {
        status: "NOT_RENEWED",
        result_code: "EMPLOYEE_DECLINED",
        old_contract_status_kept: row.old_contract_status,
        old_contract_end_date: row.old_end_date,
        is_renewal_declined: 1,
      },
    });

    // Gửi thông báo xác nhận ngày hết hạn cho nhân viên và quản lý trực tiếp
    const notifyList = [];
    const endDateText = formatDateLabel(row.old_end_date);
    const [empUsers] = await connection
      .query(
        `SELECT id AS user_id, employee_id
           FROM users
          WHERE employee_id = ? AND is_active = 1
          ORDER BY id ASC LIMIT 1`,
        [Number(row.employee_id)],
      )
      .catch(() => [[]]);
    if (empUsers[0]?.user_id) {
      const n = await createNotification(connection, {
        recipient_user_id: Number(empUsers[0].user_id),
        recipient_employee_id: Number(row.employee_id),
        audience_scope: "INDIVIDUAL",
        type: "CONTRACT_RENEWAL_EXPIRY_CONFIRMED",
        title: `Xác nhận không tái ký - Hợp đồng kết thúc ngày ${endDateText}`,
        message: `Phòng Nhân sự đã ghi nhận quyết định không tái ký của bạn. Hợp đồng ${row.old_contract_code || ""} vẫn duy trì hiệu lực đến hết ngày ${endDateText}.`,
        priority: "HIGH",
        display_mode: "BANNER",
        require_action: 0,
        action_label: "Xem hồ sơ cá nhân",
        action_url: "#/ho-so-ca-nhan",
        target_type: "CONTRACT_RENEWAL",
        target_id: caseId,
        dedupe_key: `CONTRACT_RENEWAL_EXPIRY_CONFIRMED:${caseId}:EMP`,
        event_key: `CONTRACT_RENEWAL_EXPIRY_CONFIRMED:${caseId}`,
        payload: {
          renewal_case_id: caseId,
          old_contract_id: Number(row.old_contract_id),
          old_end_date: row.old_end_date,
        },
      }).catch(() => null);
      if (n) notifyList.push(n);
    }

    const managerEmpId = parsePositiveInt(
      row.manager_employee_id_snapshot || row.employee_manager_id,
      null,
    );
    if (managerEmpId) {
      const [mgrUsers] = await connection
        .query(
          `SELECT id AS user_id, employee_id
             FROM users
            WHERE employee_id = ? AND is_active = 1
            ORDER BY id ASC LIMIT 1`,
          [managerEmpId],
        )
        .catch(() => [[]]);
      if (mgrUsers[0]?.user_id) {
        const n = await createNotification(connection, {
          recipient_user_id: Number(mgrUsers[0].user_id),
          recipient_employee_id: managerEmpId,
          audience_scope: "INDIVIDUAL",
          type: "CONTRACT_RENEWAL_EXPIRY_CONFIRMED",
          title: `Chốt không tái ký: ${row.employee_name || "Nhân viên"} (${endDateText})`,
          message: `HR đã xác nhận chấm dứt khi hết hạn đối với hợp đồng ${row.old_contract_code || ""} của ${row.employee_name || "nhân viên"} vào ngày ${endDateText}.`,
          priority: "NORMAL",
          display_mode: "BANNER",
          require_action: 0,
          action_label: "Xem chi tiết",
          action_url: `#/contract-renewals/${Number(row.old_contract_id)}/detail?case=${caseId}`,
          target_type: "CONTRACT_RENEWAL",
          target_id: caseId,
          dedupe_key: `CONTRACT_RENEWAL_EXPIRY_CONFIRMED:${caseId}:MGR`,
          event_key: `CONTRACT_RENEWAL_EXPIRY_CONFIRMED:${caseId}`,
          payload: {
            renewal_case_id: caseId,
            old_contract_id: Number(row.old_contract_id),
            old_end_date: row.old_end_date,
          },
        }).catch(() => null);
        if (n) notifyList.push(n);
      }
    }

    // Nếu HR chọn chế độ gửi 2 phiếu bàn giao (Bàn giao công việc + Bàn giao tài sản) -> khởi tạo & nối vào contract_terminations
    let createdWorkHandover = null;
    let createdAssetHandover = null;
    let linkedTermination = null;

    if (hasDispatchMode) {
      const todayVn = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const effectiveDate = row.old_end_date || todayVn;
      const autoCreateTermination = payload?.auto_create_termination !== false;
      let terminationId = null;

      if (autoCreateTermination) {
        const [existingTerms] = await connection.query(
          `SELECT id, termination_code, status
             FROM contract_terminations
            WHERE contract_id = ? AND status IN ('DRAFT', 'PENDING_APPROVAL', 'HANDOVER_IN_PROGRESS', 'READY_TO_SIGN')
            ORDER BY id DESC LIMIT 1`,
          [Number(row.old_contract_id)],
        );
        if (existingTerms.length) {
          terminationId = Number(existingTerms[0].id);
          linkedTermination = {
            id: terminationId,
            termination_code: existingTerms[0].termination_code,
            status: existingTerms[0].status,
            reused: true,
          };
        } else {
          const ymd = todayVn.replace(/-/g, "").slice(2);
          const termCode = `TLHD-${ymd}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
          const defaultChecklist = [
            { item: "Bàn giao tài sản & thiết bị (laptop, thẻ từ, đồng phục)", required: true, done: false, note: "" },
            { item: "Bàn giao công việc, tài liệu & tài khoản hệ thống", required: true, done: false, note: "" },
            { item: "Đối soát công nợ, tạm ứng & quyết toán lương/phép năm", required: true, done: false, note: "" },
            { item: "Hoàn tất hồ sơ chốt sổ BHXH", required: false, done: false, note: "" },
          ];
          const [termIns] = await connection.query(
            `INSERT INTO contract_terminations
               (termination_code, contract_id, employee_id, termination_type, reason,
                notice_date, effective_date, status, handover_checklist,
                final_settlement_amount, settlement_note, renewal_case_id,
                no_notice_penalty, created_by, updated_by)
             VALUES (?, ?, ?, 'EXPIRED_NO_RENEW', ?, ?, ?, 'HANDOVER_IN_PROGRESS', ?, 0, ?, ?, 1, ?, ?)`,
            [
              termCode,
              Number(row.old_contract_id),
              Number(row.employee_id),
              finalReason,
              todayVn,
              effectiveDate,
              JSON.stringify(defaultChecklist),
              "Hết hạn hợp đồng - Không tái ký (không tính phạt báo trước)",
              caseId,
              actorUserId,
              actorUserId,
            ],
          );
          terminationId = Number(termIns.insertId);
          await connection.query(
            `INSERT INTO contract_termination_logs
               (termination_id, action, from_status, to_status, actor_user_id, note)
             VALUES (?, 'CREATE', NULL, 'HANDOVER_IN_PROGRESS', ?, ?)`,
            [
              terminationId,
              actorUserId,
              `Tự động khởi tạo từ xác nhận không tái ký hồ sơ ${row.case_code} (không phạt báo trước)`,
            ],
          );
          linkedTermination = {
            id: terminationId,
            termination_code: termCode,
            status: "HANDOVER_IN_PROGRESS",
            reused: false,
          };
        }
      }

      const workRes = await createWorkHandoverInTx(connection, {
        contractId: Number(row.old_contract_id),
        employeeId: Number(row.employee_id),
        managerEmployeeId: managerEmpId,
        renewalCaseId: caseId,
        terminationId,
        scheduledSendAt: workScheduledAt,
        createdByUserId: actorUserId,
        contractCode: row.old_contract_code || "",
      });
      createdWorkHandover = workRes.handover;
      notifyList.push(...(workRes.notifications || []));

      const assetRes = await createAssetHandoverInTx(connection, {
        contractId: Number(row.old_contract_id),
        employeeId: Number(row.employee_id),
        renewalCaseId: caseId,
        terminationId,
        scheduledSendAt: assetScheduledAt,
        createdByUserId: actorUserId,
        contractCode: row.old_contract_code || "",
      });
      createdAssetHandover = assetRes.handover;
      notifyList.push(...(assetRes.notifications || []));

      if (terminationId) {
        await connection.query(
          `UPDATE contract_terminations
              SET renewal_case_id = COALESCE(renewal_case_id, ?),
                  work_handover_id = COALESCE(work_handover_id, ?),
                  asset_handover_id = COALESCE(asset_handover_id, ?),
                  no_notice_penalty = 1
            WHERE id = ?`,
          [
            caseId,
            createdWorkHandover?.id || null,
            createdAssetHandover?.id || null,
            terminationId,
          ],
        );
      }
    }

    return {
      result: {
        case_id: caseId,
        case_code: row.case_code,
        status: "NOT_RENEWED",
        current_stage: "CLOSED_NO_RENEWAL",
        result_code: "EMPLOYEE_DECLINED",
        old_contract_id: Number(row.old_contract_id),
        old_contract_status: row.old_contract_status,
        old_end_date: row.old_end_date,
        is_renewal_declined: 1,
        closed_reason: finalReason,
        dispatch_mode: hasDispatchMode ? dispatchModeRaw : null,
        work_handover: createdWorkHandover,
        asset_handover: createdAssetHandover,
        termination: linkedTermination,
      },
      notifications: notifyList,
    };
  });

  for (const notif of txResult.notifications) {
    try {
      publishNotificationRow(notif);
    } catch {
      // Bỏ qua lỗi socket push
    }
  }

  return txResult.result;
};
