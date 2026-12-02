import { db } from "../../config/database.js";
import {
  notifyEmployee,
  notifyUsers,
  publishNotificationRow,
  resolveLiquidationRoleNotifications,
  resolveLiquidationStageNotifications,
  resolveRequestReadyForLiquidationNotifications,
} from "../notifications/notification.service.js";
import { buildEmployeeScope } from "../../utils/helper.js";
import {
  selectEmployeeContractSummary,
  selectEmployeeProfileSummary,
} from "../../utils/employeeContractSummary.js";
import { upsertUserSignature } from "../signatures/signature.service.js";

const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

const SOURCE_TYPES = ["RESIGNATION", "VIOLATION", "OTHER"];
const HR_ROLES = ["HR_ADMIN", "SUPER_ADMIN"];
const ADMIN_CHECK_ROLES = ["OFFICE_ADMIN", "SUPER_ADMIN"];
const CREATE_ROLES = [...HR_ROLES, "MANAGER", "DIRECTOR"];
const ACTIVE_STATUSES = [
  "PENDING_EMPLOYEE_HANDOVER",
  "PENDING_HR",
  "PENDING_DIRECTOR",
];
const SOURCE_LABELS = {
  RESIGNATION: "Đơn nghỉ việc đã duyệt",
  VIOLATION: "Vi phạm / kỷ luật",
  OTHER: "Lý do khác",
};
const STAGE_LABELS = {
  SUBMIT: "HR lập đề xuất",
  EMPLOYEE_HANDOVER: "Nhân viên xác nhận bàn giao",
  HR_CHECK: "Chuyên viên Nhân sự kiểm tra",
  ADMIN_CHECK: "Chuyên viên Hành chính kiểm tra",
  PENDING_HR: "Chuyên viên Nhân sự kiểm tra",
  PENDING_DIRECTOR: "Giám đốc ký hoàn tất",
  DIRECTOR_SIGN: "Giám đốc ký hoàn tất",
};

const parseText = (value, field, { required = false, max = 255 } = {}) => {
  const text = String(value ?? "").trim();
  if (required && !text) throw fail(`Vui lòng nhập ${field}`);
  if (text.length > max) throw fail(`${field} không được vượt quá ${max} ký tự`);
  return text;
};

const parseDate = (value, field) => {
  const text = String(value || "");
  const parsed = new Date(`${text}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(text) ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== text
  ) {
    throw fail(`${field} không hợp lệ (YYYY-MM-DD)`);
  }
  return text;
};

const formatDateOnly = (value) =>
  value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value || "").slice(0, 10);

const parsePositiveInt = (value, field) => {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw fail(`${field} không hợp lệ`);
  }
  return number;
};

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const transaction = async (operation) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const publishNotifications = (rows = []) => {
  if (rows.length) setImmediate(() => rows.forEach(publishNotificationRow));
};

const notifyRoles = async (connection, roles = [], data = {}) => {
  if (!roles.length) return [];
  const placeholders = roles.map(() => "?").join(", ");
  const [rows] = await connection.query(
    `SELECT id FROM users WHERE is_active = 1 AND role_id IN (${placeholders})`,
    roles,
  );
  return notifyUsers(
    connection,
    rows.map((row) => row.id),
    data,
  );
};

const assertCreator = (user) => {
  if (!CREATE_ROLES.includes(user?.role_id)) {
    throw fail("Chỉ quản lý, HR hoặc Giám đốc được lập đề xuất thanh lý", 403);
  }
};

const assertHr = (user) => {
  if (!HR_ROLES.includes(user?.role_id)) {
    throw fail("Chỉ Chuyên viên Nhân sự (HR) được thực hiện bước kiểm tra này", 403);
  }
};

const assertOfficeAdmin = (user) => {
  if (!ADMIN_CHECK_ROLES.includes(user?.role_id)) {
    throw fail("Chỉ Chuyên viên Hành chính được thực hiện bước kiểm tra này", 403);
  }
};

const assertHrOrOfficeAdmin = (user) => {
  if (
    !HR_ROLES.includes(user?.role_id) &&
    !ADMIN_CHECK_ROLES.includes(user?.role_id)
  ) {
    throw fail("Chỉ Chuyên viên Nhân sự hoặc Hành chính được thực hiện thao tác này", 403);
  }
};

const assertDirector = (user) => {
  if (user?.role_id !== "DIRECTOR") {
    throw fail("Chỉ Giám đốc được ký hoàn tất đề xuất", 403);
  }
};

const actorId = (user) => {
  const id = Number(user?.user_id ?? user?.employee_id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw fail("Thông tin người dùng không hợp lệ", 403);
  }
  return id;
};

const generateCode = () => {
  const now = new Date();
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("");
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `TL-${date}-${suffix}`;
};

const parseDocumentJson = (value, field) => {
  if (!value) return null;
  const raw =
    typeof value === "string" ? value : JSON.stringify(value);
  parseText(raw, field, { max: 2000000 });
  return raw;
};

const parseDocumentHtml = (value, field) => {
  if (!value) return null;
  return parseText(value, field, { max: 2000000 });
};

const selectEmployeeSnapshot = async (connection, employeeId) => {
  const [rows] = await connection.query(
    `SELECT e.id, e.department_id, e.employee_code, e.full_name,
            COALESCE(d.department_name, d.name) AS department_name,
            COALESCE(p.position_name, p.name, p.title) AS position_name
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
      WHERE e.id = ? LIMIT 1`,
    [employeeId],
  );
  if (!rows.length) throw fail("Không tìm thấy hồ sơ nhân sự", 404);
  return rows[0];
};

const selectSignature = async (connection, userId) => {
  const [rows] = await connection.query(
    "SELECT signature_data FROM user_signatures WHERE user_id = ? LIMIT 1",
    [userId],
  );
  return rows[0]?.signature_data || "";
};

const selectSignerName = async (connection, userId) => {
  const [rows] = await connection.query(
    `SELECT COALESCE(e.full_name, u.username) AS signer_name
       FROM users u
       LEFT JOIN employees e ON e.id = u.employee_id
      WHERE u.id = ? LIMIT 1`,
    [userId],
  );
  return rows[0]?.signer_name || "Người ký";
};

const captureSignature = async (
  connection,
  {
    liquidationId,
    userId,
    roleId,
    stage,
    inlineSignatureData = null,
    requireSignature = false,
  },
) => {
  let signatureData = "";
  if (inlineSignatureData && String(inlineSignatureData).trim()) {
    signatureData = await upsertUserSignature(
      connection,
      userId,
      inlineSignatureData,
    );
  } else {
    signatureData = await selectSignature(connection, userId);
  }
  if (requireSignature && !signatureData) {
    throw fail("Vui lòng tạo chữ ký cá nhân trước khi xác nhận / ký hồ sơ.", 400);
  }
  const signerName = await selectSignerName(connection, userId);
  await connection.query(
    `INSERT INTO liquidation_signatures
      (liquidation_id, user_id, role_id, signer_name, signature_data, stage, signed_at)
     VALUES (?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE
       signature_data = VALUES(signature_data),
       signer_name = VALUES(signer_name),
       signed_at = NOW()`,
    [liquidationId, userId, roleId, signerName, signatureData, stage],
  );
};

const buildDefaultHandoverHtml = ({
  code,
  employee,
  effectiveDate,
  reason,
  handoverNote,
}) => {
  const today = new Date().toLocaleDateString("vi-VN");
  return `<h2 style="text-align:center;">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM<br>Độc lập — Tự do — Hạnh phúc</h2>
<p style="text-align:center;">---o0o---</p>
<h2 style="text-align:center;">BIÊN BẢN BÀN GIAO CÔNG VIỆC VÀ TÀI SẢN</h2>
<p style="text-align:center;">Số: ${escapeHtml(code)} · Ngày lập: ${escapeHtml(today)}</p>
<p><strong>Nhân viên bàn giao:</strong> ${escapeHtml(employee.full_name || "—")} (${escapeHtml(employee.employee_code || "—")})</p>
<p><strong>Phòng ban / Chức danh:</strong> ${escapeHtml(employee.department_name || "—")} — ${escapeHtml(employee.position_name || "—")}</p>
<p><strong>Ngày chấm dứt hiệu lực:</strong> ${escapeHtml(effectiveDate)}</p>
<p><strong>Căn cứ / Lý do:</strong> ${escapeHtml(reason || "—")}</p>
<p><strong>Nội dung bàn giao công việc &amp; tài sản:</strong> ${escapeHtml(handoverNote || "Nhân viên bàn giao toàn bộ hồ sơ công việc, tài liệu và trang thiết bị được cấp phát cho bộ phận chuyên môn, Nhân sự và Hành chính.")}</p>`;
};

const buildDefaultTerminationHtml = ({
  code,
  employee,
  effectiveDate,
  reason,
  settlementNote,
}) => {
  const today = new Date().toLocaleDateString("vi-VN");
  return `<h2 style="text-align:center;">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM<br>Độc lập — Tự do — Hạnh phúc</h2>
<p style="text-align:center;">---o0o---</p>
<h2 style="text-align:center;">BIÊN BẢN THANH LÝ HỢP ĐỒNG LAO ĐỘNG</h2>
<p style="text-align:center;">Số: ${escapeHtml(code)} · Ngày lập: ${escapeHtml(today)}</p>
<p><strong>Người lao động:</strong> ${escapeHtml(employee.full_name || "—")} (${escapeHtml(employee.employee_code || "—")})</p>
<p><strong>Phòng ban / Chức danh:</strong> ${escapeHtml(employee.department_name || "—")} — ${escapeHtml(employee.position_name || "—")}</p>
<p><strong>Ngày chấm dứt hợp đồng lao động:</strong> ${escapeHtml(effectiveDate)}</p>
<p><strong>Lý do thanh lý:</strong> ${escapeHtml(reason || "—")}</p>
<p><strong>Nội dung thanh toán &amp; chế độ:</strong> ${escapeHtml(settlementNote || "Hai bên thống nhất thanh toán đầy đủ lương, phép năm còn lại và các chế độ BHXH theo quy định.")}</p>`;
};

const selectSignatures = async (connection, liquidationId) => {
  const [rows] = await connection.query(
    `SELECT id, liquidation_id, user_id, role_id, signer_name, signature_data, stage, signed_at
       FROM liquidation_signatures
      WHERE liquidation_id = ?
      ORDER BY signed_at ASC, id ASC`,
    [liquidationId],
  );
  return rows;
};

const appendSignaturesToDocument = (html, signatures = []) => {
  const base = String(html || "").replace(
    /<!-- HRM_LIQUIDATION_SIGNATURE_START -->[\s\S]*?<!-- HRM_LIQUIDATION_SIGNATURE_END -->/g,
    "",
  );
  if (!signatures.length) return base;

  const rows = signatures
    .map((signature) => {
      const source = String(signature.signature_data || "");
      const validSource = /^data:image\/(png|jpeg|webp);base64,/.test(source);
      const label = STAGE_LABELS[signature.stage] || signature.role_id || "Người ký";
      const time = signature.signed_at
        ? new Date(String(signature.signed_at).replace(" ", "T")).toLocaleString("vi-VN")
        : "";
      const signatureCell = validSource
        ? `<p style="text-align:center;"><img src="${source}" alt="Chữ ký ${escapeHtml(signature.signer_name || "")}"></p>`
        : `<p style="text-align:center;">Chưa có chữ ký</p>`;
      return `<tr>
        <td style="padding:6px 8px;border:1px solid #ccc;width:32%;"><p><strong>${escapeHtml(label)}</strong><br>${escapeHtml(signature.signer_name || "—")}</p></td>
        <td style="padding:6px 8px;border:1px solid #ccc;text-align:center;">${signatureCell}</td>
        <td style="padding:6px 8px;border:1px solid #ccc;width:24%;"><p>${escapeHtml(time)}</p></td>
      </tr>`;
    })
    .join("");

  return `${base}
<!-- HRM_LIQUIDATION_SIGNATURE_START -->
<h3 style="margin-top:24px;">Ký duyệt</h3>
<table style="width:100%;border-collapse:collapse;font-size:12px;">
  <tbody>${rows}</tbody>
</table>
<!-- HRM_LIQUIDATION_SIGNATURE_END -->`;
};

const LIQUIDATION_COLUMNS = `l.id, l.code, l.employee_id, l.department_id,
  l.employee_code_snapshot, l.full_name_snapshot, l.department_name_snapshot,
  l.position_name_snapshot, l.source_type, l.source_request_id,
  l.proposed_by_user_id, l.proposed_by_role, l.reason, l.violation_reference,
  l.handover_note, l.settlement_note, l.status, l.reject_reason,
  l.submitted_at, l.completed_at, l.created_at, l.updated_at,
  DATE_FORMAT(l.effective_date, '%Y-%m-%d') AS effective_date,
  COALESCE(l.employee_code_snapshot, e.employee_code) AS employee_code,
  COALESCE(l.full_name_snapshot, e.full_name) AS full_name,
  COALESCE(l.department_name_snapshot, d.department_name, d.name) AS department_name,
  COALESCE(l.position_name_snapshot, p.position_name, p.name, p.title) AS position_name,
  COALESCE(eu.full_name, u.username) AS proposed_by_name,
  EXISTS(
    SELECT 1 FROM liquidation_signatures ls
    WHERE ls.liquidation_id = l.id AND ls.stage = 'EMPLOYEE_HANDOVER'
  ) AS employee_handover_confirmed,
  EXISTS(
    SELECT 1 FROM liquidation_signatures ls
    WHERE ls.liquidation_id = l.id AND ls.stage IN ('HR_CHECK', 'PENDING_HR')
  ) AS hr_checked,
  EXISTS(
    SELECT 1 FROM liquidation_signatures ls
    WHERE ls.liquidation_id = l.id AND ls.stage = 'ADMIN_CHECK'
  ) AS admin_checked,
  EXISTS(
    SELECT 1 FROM liquidation_signatures ls
    WHERE ls.liquidation_id = l.id AND ls.stage IN ('PENDING_DIRECTOR', 'DIRECTOR_SIGN')
  ) AS has_director_signature`;

const LIQUIDATION_DOCUMENT_COLUMNS = `,
  l.handover_document_json, l.termination_document_json,
  l.handover_document_html, l.termination_document_html`;

const normalizeLiquidationRow = (row) => {
  if (!row) return row;
  const parsed = { ...row };
  for (const key of [
    "handover_document_json",
    "termination_document_json",
    "handover_document_html",
    "termination_document_html",
  ]) {
    if (!parsed[key]) continue;
    if (key.endsWith("_json")) {
      try {
        parsed[key] =
          typeof parsed[key] === "string"
            ? JSON.parse(parsed[key])
            : parsed[key];
      } catch (error) {
        parsed[key] = null;
      }
    }
  }
  return parsed;
};

export const createLiquidationRequest = async (user, payload = {}) => {
  assertCreator(user);
  const creatorId = actorId(user);

  const employeeId = parsePositiveInt(payload.employee_id, "Mã nhân viên");
  if (!employeeId) throw fail("Vui lòng chọn nhân viên");

  // Kiểm tra Data Scope phòng ban (chống IDOR cho MANAGER)
  if (String(user?.data_scope || "").toUpperCase() === "DEPARTMENT") {
    const [[targetEmp]] = await db.query(
      "SELECT department_id FROM employees WHERE id = ? LIMIT 1",
      [employeeId],
    );
    if (!targetEmp || Number(targetEmp.department_id) !== Number(user?.department_id)) {
      throw fail("Bạn chỉ được tạo đề xuất thanh lý cho nhân sự thuộc phòng ban mình quản lý", 403);
    }
  }

  const sourceType = String(payload.source_type || "OTHER").toUpperCase();
  if (!SOURCE_TYPES.includes(sourceType)) throw fail("Nguồn đề xuất không hợp lệ");

  let sourceRequestId = parsePositiveInt(
    payload.source_request_id,
    "Mã đơn nghỉ việc",
  );
  if (sourceType === "RESIGNATION" && !sourceRequestId) {
    throw fail("Vui lòng chọn đơn nghỉ việc đã duyệt");
  }
  if (sourceType !== "RESIGNATION") sourceRequestId = null;

  const reason = parseText(payload.reason, "lý do thanh lý", {
    required: true,
    max: 5000,
  });
  const effectiveDate = parseDate(
    payload.effective_date,
    "ngày chấm dứt hiệu lực",
  );
  const violationReference = parseText(
    payload.violation_reference,
    "số biên bản / căn cứ vi phạm",
    { max: 255 },
  );
  const handoverNote = parseText(payload.handover_note, "ghi chú bàn giao", {
    max: 5000,
  });
  const settlementNote = parseText(payload.settlement_note, "ghi chú thanh toán", {
    max: 5000,
  });

  const handoverDocumentJson = parseDocumentJson(
    payload.handover_document_json,
    "nội dung biên bản bàn giao",
  );
  const handoverDocumentHtml = parseDocumentHtml(
    payload.handover_document_html,
    "nội dung biên bản bàn giao",
  );
  const terminationDocumentJson = parseDocumentJson(
    payload.termination_document_json,
    "nội dung biên bản thanh lý",
  );
  const terminationDocumentHtml = parseDocumentHtml(
    payload.termination_document_html,
    "nội dung biên bản thanh lý",
  );

  return transaction(async (connection) => {
    const employee = await selectEmployeeSnapshot(connection, employeeId);

    if (sourceRequestId) {
      const [sourceRows] = await connection.query(
        `SELECT id FROM employee_requests
          WHERE id = ? AND employee_id = ? AND request_type = 'RESIGNATION'
            AND status = 'APPROVED' LIMIT 1`,
        [sourceRequestId, employeeId],
      );
      if (!sourceRows.length) {
        throw fail("Đơn nghỉ việc được chọn không hợp lệ hoặc chưa được duyệt", 400);
      }
      const [duplicateSource] = await connection.query(
        `SELECT id FROM liquidation_requests
          WHERE source_request_id = ? AND status <> 'REJECTED' LIMIT 1`,
        [sourceRequestId],
      );
      if (duplicateSource.length) {
        throw fail("Đơn nghỉ việc này đã có đề xuất thanh lý", 409);
      }
    }

    const placeholders = ACTIVE_STATUSES.map(() => "?").join(", ");
    const [existing] = await connection.query(
      `SELECT id FROM liquidation_requests
        WHERE employee_id = ? AND status IN (${placeholders}) LIMIT 1`,
      [employeeId, ...ACTIVE_STATUSES],
    );
    if (existing.length) {
      throw fail("Nhân viên này đang có đề xuất thanh lý chưa hoàn tất", 409);
    }

    const initialStatus = "PENDING_EMPLOYEE_HANDOVER";
    const code = generateCode();
    const finalHandoverHtml =
      handoverDocumentHtml ||
      buildDefaultHandoverHtml({
        code,
        employee,
        effectiveDate,
        reason,
        handoverNote,
      });
    const finalTerminationHtml =
      terminationDocumentHtml ||
      buildDefaultTerminationHtml({
        code,
        employee,
        effectiveDate,
        reason,
        settlementNote,
      });

    const [result] = await connection.query(
      `INSERT INTO liquidation_requests
        (code, employee_id, department_id, employee_code_snapshot,
         full_name_snapshot, department_name_snapshot, position_name_snapshot,
         source_type, source_request_id, proposed_by_user_id, proposed_by_role,
         reason, violation_reference, effective_date, handover_note, settlement_note,
         handover_document_json, handover_document_html,
         termination_document_json, termination_document_html,
         status, submitted_at, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?)`,
      [
        code,
        employeeId,
        employee.department_id ?? null,
        employee.employee_code ?? null,
        employee.full_name ?? null,
        employee.department_name ?? null,
        employee.position_name ?? null,
        sourceType,
        sourceRequestId,
        creatorId,
        user.role_id,
        reason,
        violationReference || null,
        effectiveDate,
        handoverNote || null,
        settlementNote || null,
        handoverDocumentJson,
        finalHandoverHtml,
        terminationDocumentJson,
        finalTerminationHtml,
        initialStatus,
        creatorId,
        creatorId,
      ],
    );

    await connection.query(
      `INSERT INTO workflow_actions
        (entity_type, entity_id, actor_id, action, from_status, to_status, comment)
       VALUES ('LIQUIDATION', ?, ?, 'SUBMIT', 'DRAFT', ?, ?)`,
      [result.insertId, creatorId, initialStatus, `HR lập đề xuất thanh lý & bàn giao ${code}`],
    );

    await captureSignature(connection, {
      liquidationId: result.insertId,
      userId: creatorId,
      roleId: user.role_id,
      stage: "SUBMIT",
      inlineSignatureData: payload.signature_data || null,
      requireSignature: false,
    });

    const initialSigs = await selectSignatures(connection, result.insertId);
    await connection.query(
      `UPDATE liquidation_requests
          SET handover_document_html = ?, termination_document_html = ?
        WHERE id = ?`,
      [
        appendSignaturesToDocument(finalHandoverHtml, initialSigs),
        appendSignaturesToDocument(finalTerminationHtml, initialSigs),
        result.insertId,
      ],
    );

    const [rows] = await connection.query(
      "SELECT id, code, status, submitted_at FROM liquidation_requests WHERE id = ?",
      [result.insertId],
    );
    return {
      created: rows[0],
      notifyContext: {
        liquidationId: result.insertId,
        employeeId,
        code,
        sourceRequestId,
      },
    };
  }).then(({ created, notifyContext }) => {
    setImmediate(async () => {
      try {
        if (notifyContext.sourceRequestId) {
          await resolveRequestReadyForLiquidationNotifications(
            db,
            notifyContext.sourceRequestId,
          );
        }
        const createdNotifications = await notifyEmployee(
          db,
          notifyContext.employeeId,
          {
            type: "LIQUIDATION_PENDING_EMPLOYEE_HANDOVER",
            title: "Yêu cầu xác nhận bàn giao công việc & thanh lý hợp đồng",
            message: `HR đã lập đề xuất thanh lý & bàn giao ${notifyContext.code}. Vui lòng kiểm tra và ký xác nhận bàn giao công việc.`,
            priority: "CRITICAL",
            action_url: `#/chi-tiet-thanh-ly/${notifyContext.liquidationId}`,
            action_label: "Xác nhận bàn giao",
            require_action: true,
            dedupe_key: `LIQUIDATION_HANDOVER:${notifyContext.liquidationId}`,
            payload: {
              liquidation_id: notifyContext.liquidationId,
              code: notifyContext.code,
            },
          },
        );
        publishNotifications(createdNotifications);
      } catch (err) {
        console.error("Async create liquidation notification failed:", err.message || err);
      }
    });
    return created;
  });
};

const buildListConditions = (user, filters = {}) => {
  const scope = buildEmployeeScope(user);
  const conditions = [scope.clause || "WHERE 1 = 1"];
  const params = [...scope.params];

  const status = String(filters.status || "ALL").toUpperCase();
  if (status === "PENDING_GROUP") {
    conditions.push(`l.status IN (${ACTIVE_STATUSES.map(() => "?").join(", ")})`);
    params.push(...ACTIVE_STATUSES);
  } else if (status !== "ALL") {
    conditions.push("l.status = ?");
    params.push(status);
  }

  const sourceType = String(filters.source_type || "").toUpperCase();
  if (sourceType) {
    if (!SOURCE_TYPES.includes(sourceType)) throw fail("Nguồn đề xuất không hợp lệ");
    conditions.push("l.source_type = ?");
    params.push(sourceType);
  }

  const employeeId = parsePositiveInt(filters.employee_id, "Mã nhân viên");
  if (employeeId) {
    conditions.push("l.employee_id = ?");
    params.push(employeeId);
  }

  const departmentId = parsePositiveInt(filters.department_id, "Mã phòng ban");
  if (departmentId) {
    conditions.push("l.department_id = ?");
    params.push(departmentId);
  }

  const keyword = parseText(filters.keyword || filters.q, "Từ khóa", { max: 100 });
  if (keyword) {
    conditions.push(`(
      l.code LIKE ? OR l.reason LIKE ? OR l.violation_reference LIKE ?
      OR COALESCE(l.full_name_snapshot, e.full_name) LIKE ?
      OR COALESCE(l.employee_code_snapshot, e.employee_code) LIKE ?
    )`);
    const term = `%${keyword}%`;
    params.push(term, term, term, term, term);
  }

  const fromDate = filters.from_date ? parseDate(filters.from_date, "Từ ngày") : null;
  const toDate = filters.to_date ? parseDate(filters.to_date, "Đến ngày") : null;
  if (fromDate && toDate && toDate < fromDate) {
    throw fail("Đến ngày không được trước từ ngày");
  }
  if (fromDate) {
    conditions.push("DATE(l.effective_date) >= ?");
    params.push(fromDate);
  }
  if (toDate) {
    conditions.push("DATE(l.effective_date) <= ?");
    params.push(toDate);
  }

  return { where: conditions.filter(Boolean).join(" AND "), params };
};

const buildFromClause = () => `
  FROM liquidation_requests l
  INNER JOIN employees e ON e.id = l.employee_id
  LEFT JOIN departments d ON d.id = l.department_id
  LEFT JOIN positions p ON p.id = e.position_id
  LEFT JOIN users u ON u.id = l.proposed_by_user_id
  LEFT JOIN employees eu ON eu.id = u.employee_id`;

export const listLiquidationRequests = async (user, filters = {}) => {
  const { where, params } = buildListConditions(user, filters);
  const [rows] = await db.query(
    `SELECT ${LIQUIDATION_COLUMNS} ${buildFromClause()}
      ${where}
      ORDER BY l.created_at DESC, l.id DESC`,
    params,
  );

  const requests = rows.map(normalizeLiquidationRow);
  const summary = {
    total: requests.length,
    pending: requests.filter((row) => ACTIVE_STATUSES.includes(row.status)).length,
    completed: requests.filter((row) => row.status === "COMPLETED").length,
    rejected: requests.filter((row) => row.status === "REJECTED").length,
  };
  return { requests, summary };
};

export const getLiquidationRequestDetail = async (user, id) => {
  const liquidationId = parsePositiveInt(id, "Mã đề xuất");
  if (!liquidationId) throw fail("Mã đề xuất không hợp lệ");
  const scope = buildEmployeeScope(user);
  const [rows] = await db.query(
    `SELECT ${LIQUIDATION_COLUMNS}${LIQUIDATION_DOCUMENT_COLUMNS} ${buildFromClause()}
      ${scope.clause ? `${scope.clause} AND` : "WHERE"} l.id = ? LIMIT 1`,
    [...scope.params, liquidationId],
  );
  if (!rows.length) throw fail("Không tìm thấy đề xuất thanh lý", 404);

  const request = normalizeLiquidationRow(rows[0]);
  const [historyResult, signaturesResult, employeeProfile, contractSummary] =
    await Promise.all([
      db.query(
        `SELECT wa.id AS id, wa.action, wa.from_status, wa.to_status, wa.comment, wa.created_at,
                COALESCE(e.full_name, u.username) AS actor_name
           FROM workflow_actions wa
           LEFT JOIN users u ON u.id = wa.actor_id
           LEFT JOIN employees e ON e.id = u.employee_id
          WHERE wa.entity_type = 'LIQUIDATION' AND wa.entity_id = ?
          ORDER BY wa.created_at ASC, wa.id ASC`,
        [liquidationId],
      ),
      db.query(
        `SELECT id, user_id, role_id, signer_name, signature_data, stage, signed_at
           FROM liquidation_signatures
          WHERE liquidation_id = ?
          ORDER BY signed_at ASC, id ASC`,
        [liquidationId],
      ),
      selectEmployeeProfileSummary(db, request.employee_id, user),
      selectEmployeeContractSummary(db, request.employee_id, user),
    ]);

  return {
    request,
    history: historyResult[0],
    signatures: signaturesResult[0],
    employee_profile: employeeProfile,
    current_contract: contractSummary.current_contract,
    contracts: contractSummary.contracts,
  };
};

export const processLiquidationRequest = async (user, id, payload = {}) => {
  const liquidationId = parsePositiveInt(id, "Mã đề xuất");
  if (!liquidationId) throw fail("Mã đề xuất không hợp lệ");
  const rawAction = String(payload.action || "").toUpperCase();
  const action = rawAction === "VERIFY" ? "HR_CHECK" : rawAction;
  if (
    ![
      "CONFIRM_HANDOVER",
      "HR_CHECK",
      "ADMIN_CHECK",
      "RETURN_HANDOVER",
      "COMPLETE",
      "REJECT",
    ].includes(action)
  ) {
    throw fail("Hành động không hợp lệ");
  }
  const userId = actorId(user);

  return transaction(async (connection) => {
    const [rows] = await connection.query(
      `SELECT l.*, e.full_name AS employee_name
         FROM liquidation_requests l
         INNER JOIN employees e ON e.id = l.employee_id
        WHERE l.id = ? FOR UPDATE`,
      [liquidationId],
    );
    if (!rows.length) throw fail("Không tìm thấy đề xuất thanh lý", 404);
    const current = rows[0];
    const isTargetEmployee =
      Number(user?.employee_id) > 0 &&
      Number(user.employee_id) === Number(current.employee_id);

    if (action === "CONFIRM_HANDOVER") {
      if (!isTargetEmployee) {
        throw fail("Chỉ nhân viên thuộc hồ sơ mới được xác nhận bàn giao công việc", 403);
      }
    } else if (isTargetEmployee) {
      throw fail("Không thể tự kiểm tra, duyệt hoặc tự ký đề xuất thanh lý hợp đồng của chính mình", 403);
    }

    let nextStatus = current.status;
    let signatureStageToCapture = null;
    let updatedHandoverNote = current.handover_note || null;
    const existingSignatures = await selectSignatures(connection, liquidationId);
    const hasHrChecked = existingSignatures.some((s) =>
      ["HR_CHECK", "PENDING_HR"].includes(s.stage),
    );
    const hasAdminChecked = existingSignatures.some(
      (s) => s.stage === "ADMIN_CHECK",
    );

    if (current.status === "PENDING_EMPLOYEE_HANDOVER") {
      if (action === "CONFIRM_HANDOVER") {
        signatureStageToCapture = "EMPLOYEE_HANDOVER";
        nextStatus = "PENDING_HR";
        const empNote = parseText(
          payload.handover_note || payload.note,
          "ghi chú bàn giao",
          { max: 3000 },
        );
        if (empNote) {
          updatedHandoverNote = current.handover_note
            ? `${current.handover_note}\n[NV xác nhận bàn giao]: ${empNote}`
            : `[NV xác nhận bàn giao]: ${empNote}`;
        }
      } else if (action === "REJECT") {
        if (!HR_ROLES.includes(user?.role_id) && user?.role_id !== "DIRECTOR") {
          throw fail("Chỉ HR hoặc Giám đốc được hủy/từ chối đề xuất ở bước này", 403);
        }
        nextStatus = "REJECTED";
      } else {
        throw fail("Đề xuất đang chờ nhân viên xác nhận bàn giao công việc trước", 409);
      }
    } else if (current.status === "PENDING_HR") {
      if (action === "HR_CHECK") {
        assertHr(user);
        signatureStageToCapture = "HR_CHECK";
        nextStatus = hasAdminChecked ? "COMPLETED" : "PENDING_HR";
      } else if (action === "ADMIN_CHECK") {
        assertOfficeAdmin(user);
        signatureStageToCapture = "ADMIN_CHECK";
        nextStatus = hasHrChecked ? "COMPLETED" : "PENDING_HR";
      } else if (action === "RETURN_HANDOVER") {
        assertHrOrOfficeAdmin(user);
        nextStatus = "PENDING_EMPLOYEE_HANDOVER";
      } else if (action === "REJECT") {
        assertHrOrOfficeAdmin(user);
        nextStatus = "REJECTED";
      } else {
        throw fail("Đề xuất đang chờ Chuyên viên Nhân sự và Hành chính kiểm tra lại", 409);
      }
    } else if (current.status === "PENDING_DIRECTOR") {
      assertDirector(user);
      if (action === "COMPLETE") {
        signatureStageToCapture = "PENDING_DIRECTOR";
        nextStatus = "COMPLETED";
      } else if (action === "REJECT") {
        nextStatus = "REJECTED";
      } else {
        throw fail("Đề xuất đang chờ Giám đốc ký hoàn tất", 409);
      }
    } else {
      throw fail("Đề xuất ở trạng thái hiện tại không thể xử lý", 409);
    }

    const comment =
      action === "REJECT" || action === "RETURN_HANDOVER"
        ? parseText(
            payload.reject_reason || payload.reason || payload.note,
            action === "RETURN_HANDOVER" ? "lý do yêu cầu bàn giao lại" : "lý do từ chối",
            {
              required: true,
              max: 5000,
            },
          )
        : parseText(payload.note || payload.handover_note, "ghi chú", {
            max: 1000,
          });

    if (signatureStageToCapture) {
      await captureSignature(connection, {
        liquidationId,
        userId,
        roleId: user.role_id,
        stage: signatureStageToCapture,
        inlineSignatureData: payload.signature_data || null,
        requireSignature: true,
      });
    }

    if (action === "RETURN_HANDOVER") {
      await connection.query(
        `DELETE FROM liquidation_signatures
          WHERE liquidation_id = ? AND stage IN ('EMPLOYEE_HANDOVER', 'HR_CHECK', 'PENDING_HR', 'ADMIN_CHECK')`,
        [liquidationId],
      );
    }

    await connection.query(
      `UPDATE liquidation_requests
          SET status = ?, handover_note = ?, reject_reason = ?, completed_at = ?, updated_by = ?
        WHERE id = ?`,
      [
        nextStatus,
        updatedHandoverNote,
        action === "REJECT" ? comment : null,
        nextStatus === "COMPLETED" ? new Date() : null,
        userId,
        liquidationId,
      ],
    );

    await connection.query(
      `INSERT INTO workflow_actions
        (entity_type, entity_id, actor_id, action, from_status, to_status, comment)
       VALUES ('LIQUIDATION', ?, ?, ?, ?, ?, ?)`,
      [
        liquidationId,
        userId,
        action,
        current.status,
        nextStatus,
        comment || null,
      ],
    );

    let refreshedSignatures = existingSignatures;
    if (signatureStageToCapture || action === "RETURN_HANDOVER") {
      refreshedSignatures = await selectSignatures(connection, liquidationId);
      await connection.query(
        `UPDATE liquidation_requests
            SET handover_document_html = ?, termination_document_html = ?
          WHERE id = ?`,
        [
          appendSignaturesToDocument(
            current.handover_document_html,
            refreshedSignatures,
          ),
          appendSignaturesToDocument(
            current.termination_document_html,
            refreshedSignatures,
          ),
          liquidationId,
        ],
      );
    }

    if (nextStatus === "COMPLETED") {
      await connection.query(
        `UPDATE contracts SET status = 'TERMINATED', actual_end_reason = 'LIQUIDATED', actual_end_at = NOW()
          WHERE employee_id = ? AND status <> 'TERMINATED'`,
        [current.employee_id],
      );
      await connection.query(
        `UPDATE employees
            SET work_status = 'RESIGNED', resign_date = ?
          WHERE id = ?`,
        [formatDateOnly(current.effective_date), current.employee_id],
      );
      await connection.query(
        `UPDATE users SET is_active = 0 WHERE employee_id = ?`,
        [current.employee_id],
      );
      await connection.query(
        `UPDATE contract_renewals
            SET is_open = 0, status = 'CLOSED', closed_reason = 'Nhân viên đã thanh lý hợp đồng', completed_at = NOW()
          WHERE employee_id = ? AND is_open = 1`,
        [current.employee_id],
      );
      await connection.query(
        `UPDATE employment_contracts SET status = 'TERMINATED'
          WHERE employee_id = ? AND status <> 'TERMINATED'`,
        [current.employee_id],
      );
    }

    return {
      result: {
        id: liquidationId,
        from_status: current.status,
        status: nextStatus,
        employee_handover_confirmed: refreshedSignatures.some(
          (s) => s.stage === "EMPLOYEE_HANDOVER",
        ),
        hr_checked: refreshedSignatures.some((s) =>
          ["HR_CHECK", "PENDING_HR"].includes(s.stage),
        ),
        admin_checked: refreshedSignatures.some((s) => s.stage === "ADMIN_CHECK"),
        has_director_signature: refreshedSignatures.some((s) =>
          ["PENDING_DIRECTOR", "DIRECTOR_SIGN"].includes(s.stage),
        ),
      },
      notifyContext: {
        liquidationId,
        action,
        fromStatus: current.status,
        nextStatus,
        code: current.code,
        employeeId: current.employee_id,
        employeeName: current.employee_name || "nhân viên",
        comment,
      },
    };
  }).then(({ result, notifyContext }) => {
    setImmediate(async () => {
      try {
        const {
          liquidationId: lid,
          action: act,
          fromStatus,
          nextStatus: ns,
          code,
          employeeId: empId,
          employeeName,
          comment: noteText,
        } = notifyContext;
        if (ns !== fromStatus) {
          await resolveLiquidationStageNotifications(db, lid, fromStatus);
        }
        const processNotifications = [];
        if (act === "CONFIRM_HANDOVER") {
          processNotifications.push(
            ...(await notifyRoles(db, ["HR_ADMIN", "OFFICE_ADMIN"], {
              type: "LIQUIDATION_PENDING_HR",
              title: "Nhân viên đã xác nhận bàn giao — Chờ Nhân sự & Hành chính kiểm tra",
              message: `${employeeName} đã ký xác nhận bàn giao công việc cho đề xuất ${code}. Chuyên viên Nhân sự và Hành chính vui lòng kiểm tra lại.`,
              priority: "HIGH",
              action_url: `#/chi-tiet-thanh-ly/${lid}`,
              action_label: "Kiểm tra bàn giao",
              require_action: true,
              dedupe_key: `LIQUIDATION_CHECK:${lid}`,
              payload: { liquidation_id: lid, code },
            })),
          );
        } else if (act === "HR_CHECK" && ns === "PENDING_HR") {
          await resolveLiquidationRoleNotifications(db, lid, ["HR_ADMIN"]);
          processNotifications.push(
            ...(await notifyRoles(db, ["OFFICE_ADMIN"], {
              type: "LIQUIDATION_PENDING_HR",
              title: "Chờ Hành chính kiểm tra & ký hoàn tất bàn giao",
              message: `Chuyên viên Nhân sự đã kiểm tra & ký xác nhận đề xuất ${code}. Chuyên viên Hành chính vui lòng kiểm tra lại và ký để hoàn tất thanh lý.`,
              priority: "HIGH",
              action_url: `#/chi-tiet-thanh-ly/${lid}`,
              action_label: "Hành chính kiểm tra & ký",
              require_action: true,
              dedupe_key: `LIQUIDATION_ADMIN_CHECK:${lid}`,
              payload: { liquidation_id: lid, code },
            })),
          );
        } else if (act === "ADMIN_CHECK" && ns === "PENDING_HR") {
          await resolveLiquidationRoleNotifications(db, lid, ["OFFICE_ADMIN"]);
          processNotifications.push(
            ...(await notifyRoles(db, ["HR_ADMIN"], {
              type: "LIQUIDATION_PENDING_HR",
              title: "Chờ Chuyên viên Nhân sự kiểm tra & ký hoàn tất",
              message: `Chuyên viên Hành chính đã kiểm tra & ký xác nhận đề xuất ${code}. Chuyên viên Nhân sự vui lòng kiểm tra lại và ký để hoàn tất thanh lý.`,
              priority: "HIGH",
              action_url: `#/chi-tiet-thanh-ly/${lid}`,
              action_label: "Nhân sự kiểm tra & ký",
              require_action: true,
              dedupe_key: `LIQUIDATION_HR_CHECK:${lid}`,
              payload: { liquidation_id: lid, code },
            })),
          );
        } else if (act === "RETURN_HANDOVER") {
          processNotifications.push(
            ...(await notifyEmployee(db, empId, {
              type: "LIQUIDATION_PENDING_EMPLOYEE_HANDOVER",
              title: "Yêu cầu bổ sung / xác nhận lại bàn giao công việc",
              message: `Đề xuất ${code} được yêu cầu cập nhật bàn giao: ${noteText}`,
              priority: "HIGH",
              action_url: `#/chi-tiet-thanh-ly/${lid}`,
              action_label: "Xác nhận lại bàn giao",
              require_action: true,
              dedupe_key: `LIQUIDATION_RETURN:${lid}:${Date.now()}`,
              payload: { liquidation_id: lid, code },
            })),
          );
        }

        if (ns === "PENDING_DIRECTOR") {
          processNotifications.push(
            ...(await notifyRoles(db, ["DIRECTOR"], {
              type: "LIQUIDATION_PENDING_DIRECTOR",
              title: "Đề xuất thanh lý chờ Giám đốc ký hoàn tất",
              message: `Đề xuất ${code} (${employeeName}) đang chờ Giám đốc ký.`,
              priority: "CRITICAL",
              action_url: `#/chi-tiet-thanh-ly/${lid}`,
              action_label: "Xem & ký hoàn tất",
              require_action: true,
              dedupe_key: `LIQUIDATION_DIRECTOR:${lid}`,
              payload: { liquidation_id: lid, code },
            })),
          );
        }

        if (ns === "COMPLETED" || ns === "REJECTED") {
          processNotifications.push(
            ...(await notifyEmployee(db, empId, {
              type: "LIQUIDATION_RESULT",
              title:
                ns === "COMPLETED"
                  ? "Thanh lý hợp đồng đã hoàn tất"
                  : "Đề xuất thanh lý bị từ chối",
              message: `Đề xuất thanh lý ${code} đã ${ns === "COMPLETED" ? "hoàn tất" : "bị từ chối"}.`,
              priority: "MEDIUM",
              display_mode: "INBOX_ONLY",
              action_url: `#/chi-tiet-thanh-ly/${lid}`,
              action_label: "Xem chi tiết thanh lý",
              dedupe_key: `LIQUIDATION_RESULT:${lid}:${ns}`,
              payload: { liquidation_id: lid, status: ns },
            })),
            ...(await notifyRoles(db, ["HR_ADMIN", "OFFICE_ADMIN"], {
              type: "LIQUIDATION_RESULT",
              title:
                ns === "COMPLETED"
                  ? `Hoàn tất thanh lý ${code}`
                  : `Từ chối thanh lý ${code}`,
              message: `Đề xuất thanh lý ${code} của ${employeeName} đã ${ns === "COMPLETED" ? "hoàn tất thanh lý hợp đồng" : "bị từ chối"}.`,
              priority: "MEDIUM",
              display_mode: "INBOX_ONLY",
              action_url: `#/chi-tiet-thanh-ly/${lid}`,
              action_label: "Xem hồ sơ thanh lý",
              dedupe_key: `LIQUIDATION_RESULT_STAFF:${lid}:${ns}`,
              payload: { liquidation_id: lid, status: ns },
            })),
          );
        }
        publishNotifications(processNotifications);
      } catch (err) {
        console.error("Async liquidation notification failed:", err.message || err);
      }
    });
    return result;
  });
};
