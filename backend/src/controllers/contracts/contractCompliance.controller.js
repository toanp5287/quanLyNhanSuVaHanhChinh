import crypto from "node:crypto";
import { db } from "../../config/database.js";
import { buildEmployeeScope } from "../../utils/helper.js";
import {
  createNotification,
  publishNotificationRow,
} from "../../services/notifications/notification.service.js";
import {
  scanContractsBatch,
  syncLatestVietnamLaborLaw,
} from "../../services/contracts/contractComplianceAI.service.js";

const HR_ADMIN_DIRECTOR_ROLES = new Set([
  "HR_ADMIN",
  "SUPER_ADMIN",
  "OFFICE_ADMIN",
  "DIRECTOR",
]);

const VIEW_COMPLIANCE_ROLES = new Set([
  "MANAGER",
  "HR_ADMIN",
  "SUPER_ADMIN",
  "OFFICE_ADMIN",
  "DIRECTOR",
]);

const BATCH_SIZE = 8;
const BATCH_DELAY_MS = 800;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const getActorUserId = (req) => {
  const id = Number(req.user?.user_id ?? req.user?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const normalizeRole = (role) => String(role || "").trim().toUpperCase();

const computeViolationHash = (contractId, violationTitle, legalReference) => {
  const payload = `${Number(contractId)}|${String(violationTitle || "")
    .trim()
    .toLowerCase()}|${String(legalReference || "")
    .trim()
    .toLowerCase()}`;
  return crypto.createHash("sha256").update(payload).digest("hex");
};

const isRateLimitError = (error) => {
  const status = Number(error?.status || error?.statusCode || error?.code);
  const message = String(error?.message || "").toUpperCase();
  return (
    status === 429 ||
    message.includes("429") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    message.includes("TOO MANY REQUESTS")
  );
};

const extractRetryDelayMs = (error, attempt) => {
  const raw = String(error?.message || "");
  const secMatch =
    raw.match(/retry in\s+(\d+(?:\.\d+)?)s/i) ||
    raw.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (secMatch) {
    const parsedSec = Math.ceil(Number(secMatch[1]));
    if (Number.isFinite(parsedSec) && parsedSec > 0) {
      return Math.min((parsedSec + 2) * 1000, 65000);
    }
  }
  return Math.min(3000 * attempt * attempt, 30000);
};

const scanBatchWithRetry = async (batch, activeLawContent, maxRetries = 4) => {
  let attempt = 0;
  while (true) {
    try {
      return await scanContractsBatch(batch, activeLawContent);
    } catch (error) {
      if (attempt < maxRetries && isRateLimitError(error)) {
        attempt += 1;
        const waitMs = extractRetryDelayMs(error, attempt);
        console.warn(
          `[ComplianceScan] Chạm giới hạn 429 (lần ${attempt}/${maxRetries}), tự động chờ ${Math.round(waitMs / 1000)}s rồi thử lại...`,
        );
        await sleep(waitMs);
        continue;
      }
      throw error;
    }
  }
};

const parseSourcesJson = (value) => {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const isFixedTermContractType = (contractType) => {
  const upper = String(contractType || "").trim().toUpperCase();
  return upper.startsWith("FIXED_TERM");
};

const computeConsecutiveFixedTermMap = async (employeeIds = []) => {
  const uniqueIds = [...new Set(employeeIds.map(Number).filter(Boolean))];
  const result = new Map();
  if (!uniqueIds.length) return result;

  const placeholders = uniqueIds.map(() => "?").join(",");
  const [rows] = await db.query(
    `SELECT employee_id, contract_type, start_date, id
       FROM contracts
      WHERE employee_id IN (${placeholders})
        AND status NOT IN ('CANCELLED', 'DRAFT')
      ORDER BY employee_id ASC, COALESCE(start_date, created_at) DESC, id DESC`,
    uniqueIds,
  );

  const grouped = new Map();
  for (const row of rows) {
    const empId = Number(row.employee_id);
    if (!grouped.has(empId)) grouped.set(empId, []);
    grouped.get(empId).push(row);
  }

  for (const [empId, list] of grouped.entries()) {
    let consecutiveFixed = 0;
    for (const item of list) {
      if (isFixedTermContractType(item.contract_type)) {
        consecutiveFixed += 1;
      } else {
        break;
      }
    }
    result.set(empId, {
      consecutive_fixed_term_count: consecutiveFixed,
      total_contracts_count: list.length,
    });
  }

  return result;
};

const fetchContractsForComplianceScan = async (singleContractId = null) => {
  const params = [];
  let whereClause = "c.status IN ('ACTIVE', 'EXPIRING_SOON')";
  if (singleContractId) {
    whereClause = "c.id = ?";
    params.push(Number(singleContractId));
  }

  const [rows] = await db.query(
    `SELECT
        c.id,
        c.contract_code,
        c.employee_id,
        c.contract_type,
        c.status,
        DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
        DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
        DATE_FORMAT(c.effective_date, '%Y-%m-%d') AS effective_date,
        c.signed_salary,
        c.insurance_salary,
        c.payroll_withholding_exempt,
        c.note,
        e.department_id,
        e.base_salary AS employee_base_salary,
        e.insurance_salary AS employee_insurance_salary,
        e.insurance_region
       FROM contracts c
       INNER JOIN employees e ON e.id = c.employee_id
      WHERE ${whereClause}
      ORDER BY c.id ASC`,
    params,
  );

  if (!rows.length) return [];

  const historyMap = await computeConsecutiveFixedTermMap(
    rows.map((r) => r.employee_id),
  );

  return rows.map((row) => {
    const hist = historyMap.get(Number(row.employee_id)) || {
      consecutive_fixed_term_count: isFixedTermContractType(row.contract_type)
        ? 1
        : 0,
      total_contracts_count: 1,
    };
    return {
      ...row,
      consecutive_fixed_term_count: hist.consecutive_fixed_term_count,
      total_contracts_count: hist.total_contracts_count,
    };
  });
};

const resolveComplianceRecipients = async (departmentIds = []) => {
  const [hrRows] = await db.query(
    `SELECT id
       FROM users
      WHERE is_active = 1
        AND role_id IN ('HR_ADMIN', 'SUPER_ADMIN', 'OFFICE_ADMIN', 'DIRECTOR')`,
  );
  const recipientUserIds = new Set(hrRows.map((r) => Number(r.id)));

  const uniqueDeptIds = [
    ...new Set(departmentIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)),
  ];
  if (uniqueDeptIds.length > 0) {
    const placeholders = uniqueDeptIds.map(() => "?").join(",");
    const [managerRows] = await db.query(
      `SELECT DISTINCT u.id
         FROM users u
         INNER JOIN employees e ON e.id = u.employee_id
         LEFT JOIN departments d ON d.manager_id = e.id
        WHERE u.is_active = 1
          AND u.role_id = 'MANAGER'
          AND (e.department_id IN (${placeholders}) OR d.id IN (${placeholders}))`,
      [...uniqueDeptIds, ...uniqueDeptIds],
    );
    for (const row of managerRows) {
      recipientUserIds.add(Number(row.id));
    }
  }

  return [...recipientUserIds];
};

const dispatchComplianceNotifications = async ({
  departmentIds = [],
  title,
  message,
  type,
  priority = "HIGH",
  payload = {},
  actionUrl = "/contracts",
  actionLabel = "Xem cảnh báo",
}) => {
  try {
    const userIds = await resolveComplianceRecipients(departmentIds);
    const eventBatchToken =
      payload?.scan_batch_id ||
      `${payload?.contract_id || "all"}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    for (const userId of userIds) {
      try {
        const uniqueEventKey = `${type}:${eventBatchToken}:${userId}`.slice(0, 120);
        const row = await createNotification(db, {
          recipient_user_id: userId,
          title,
          message,
          type,
          event_key: uniqueEventKey,
          audience_scope: "INDIVIDUAL",
          priority,
          payload,
          action_url: actionUrl,
          action_label: actionLabel,
          require_action: priority === "HIGH" || priority === "CRITICAL",
        });
        if (row) publishNotificationRow(row);
      } catch (err) {
        console.error(
          `[ComplianceSSE] Lỗi gửi thông báo tới user ${userId}:`,
          err?.message || err,
        );
      }
    }
  } catch (error) {
    console.error("[ComplianceSSE] Lỗi xử lý thông báo:", error?.message || error);
  }
};

export const requireComplianceAdmin = (req, res, next) => {
  const role = normalizeRole(req.user?.role_id || req.user?.role);
  if (!HR_ADMIN_DIRECTOR_ROLES.has(role)) {
    return res.status(403).json({
      success: false,
      message: "Chỉ HR, Quản trị viên hoặc Ban Giám đốc mới có quyền thực hiện chức năng này",
    });
  }
  return next();
};

export const requireComplianceViewer = (req, res, next) => {
  const role = normalizeRole(req.user?.role_id || req.user?.role);
  if (!VIEW_COMPLIANCE_ROLES.has(role)) {
    return res.status(403).json({
      success: false,
      message: "Bạn không có quyền xem dữ liệu tuân thủ pháp luật hợp đồng",
    });
  }
  return next();
};

export const syncLawHandler = async (req, res) => {
  const actorUserId = getActorUserId(req);
  try {
    const { versionLabel, rulesContent, sources } =
      await syncLatestVietnamLaborLaw();

    const connection = await db.getConnection();
    let insertedId;
    try {
      await connection.beginTransaction();
      await connection.query(
        "UPDATE legal_law_versions SET is_active = 0 WHERE is_active = 1",
      );
      const [insertResult] = await connection.query(
        `INSERT INTO legal_law_versions
          (version_label, rules_content, sources_json, is_active, updated_by)
         VALUES (?, ?, ?, 1, ?)`,
        [versionLabel, rulesContent, JSON.stringify(sources), actorUserId],
      );
      insertedId = insertResult.insertId;
      await connection.commit();
    } catch (txError) {
      await connection.rollback();
      throw txError;
    } finally {
      connection.release();
    }

    const [rows] = await db.query(
      "SELECT * FROM legal_law_versions WHERE id = ? LIMIT 1",
      [insertedId],
    );
    const saved = rows[0];

    return res.status(200).json({
      success: true,
      message: "Đã cập nhật quy chuẩn Pháp luật Lao động VN mới nhất thành công",
      data: {
        ...saved,
        sources_json: parseSourcesJson(saved?.sources_json),
      },
    });
  } catch (error) {
    console.error("[ComplianceSyncLaw] Lỗi cập nhật luật:", error);
    return res.status(500).json({
      success: false,
      message:
        error?.message ||
        "Không thể đồng bộ quy chuẩn Pháp luật Lao động từ AI",
    });
  }
};

export const getCurrentLawHandler = async (_req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT l.*, u.username AS updated_by_username
         FROM legal_law_versions l
         LEFT JOIN users u ON u.id = l.updated_by
        WHERE l.is_active = 1
        ORDER BY l.id DESC
        LIMIT 1`,
    );

    if (!rows.length) {
      return res.status(200).json({
        success: true,
        data: null,
        message: "Chưa có phiên bản luật lao động nào được đồng bộ",
      });
    }

    const law = rows[0];
    return res.status(200).json({
      success: true,
      data: {
        ...law,
        sources_json: parseSourcesJson(law.sources_json),
      },
    });
  } catch (error) {
    console.error("[ComplianceLawCurrent] Lỗi lấy luật hiện hành:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể lấy phiên bản luật hiện hành",
    });
  }
};

export const scanAllContractsHandler = async (req, res) => {
  try {
    const [lawRows] = await db.query(
      "SELECT id, version_label, rules_content FROM legal_law_versions WHERE is_active = 1 ORDER BY id DESC LIMIT 1",
    );
    if (!lawRows.length) {
      return res.status(400).json({
        success: false,
        message:
          "Chưa có phiên bản Luật Lao động đang áp dụng. Vui lòng cập nhật luật trước khi quét.",
      });
    }
    const activeLaw = lawRows[0];

    const contracts = await fetchContractsForComplianceScan();
    if (!contracts.length) {
      return res.status(200).json({
        success: true,
        message: "Không có hợp đồng đang hiệu lực nào để quét",
        data: {
          scan_batch_id: null,
          law_version_id: activeLaw.id,
          scanned_contracts: 0,
          total_violations: 0,
          skipped_ignored: 0,
        },
      });
    }

    const contractMap = new Map(contracts.map((c) => [Number(c.id), c]));
    const allViolations = [];

    for (let i = 0; i < contracts.length; i += BATCH_SIZE) {
      const batch = contracts.slice(i, i + BATCH_SIZE);
      const batchViolations = await scanBatchWithRetry(
        batch,
        activeLaw.rules_content,
      );
      allViolations.push(...batchViolations);

      if (i + BATCH_SIZE < contracts.length) {
        await sleep(BATCH_DELAY_MS);
      }
    }

    const scanBatchId = crypto.randomUUID();
    let insertedCount = 0;
    let skippedIgnoredCount = 0;
    const affectedDepartmentIds = new Set();
    const affectedContractIds = new Set();
    let highSeverityCount = 0;

    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();

      const [ignoredRows] = await connection.query(
        `SELECT contract_id, violation_hash
           FROM contract_compliance_alerts
          WHERE status = 'IGNORED'`,
      );
      const ignoredKeySet = new Set(
        ignoredRows.map((r) => `${Number(r.contract_id)}:${r.violation_hash}`),
      );

      // Chỉ xóa OPEN cũ, bảo toàn toàn bộ RESOLVED và IGNORED
      await connection.query(
        "DELETE FROM contract_compliance_alerts WHERE status = 'OPEN'",
      );

      const batchSeenKeys = new Set();
      for (const v of allViolations) {
        const contract = contractMap.get(Number(v.contract_id));
        if (!contract) continue;

        const hash = computeViolationHash(
          v.contract_id,
          v.violation_title,
          v.legal_reference,
        );
        const compositeKey = `${Number(v.contract_id)}:${hash}`;

        if (ignoredKeySet.has(compositeKey)) {
          skippedIgnoredCount += 1;
          continue;
        }
        if (batchSeenKeys.has(compositeKey)) {
          continue;
        }
        batchSeenKeys.add(compositeKey);

        await connection.query(
          `INSERT INTO contract_compliance_alerts
            (scan_batch_id, law_version_id, contract_id, employee_id, violation_hash,
             severity, violation_title, legal_reference, detail_reason, suggested_fix, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`,
          [
            scanBatchId,
            activeLaw.id,
            Number(v.contract_id),
            Number(contract.employee_id),
            hash,
            v.severity,
            v.violation_title,
            v.legal_reference,
            v.detail_reason,
            v.suggested_fix,
          ],
        );

        insertedCount += 1;
        affectedContractIds.add(Number(v.contract_id));
        if (contract.department_id) {
          affectedDepartmentIds.add(Number(contract.department_id));
        }
        if (v.severity === "HIGH") {
          highSeverityCount += 1;
        }
      }

      await connection.commit();
    } catch (txError) {
      await connection.rollback();
      throw txError;
    } finally {
      connection.release();
    }

    if (insertedCount > 0) {
      dispatchComplianceNotifications({
        departmentIds: [...affectedDepartmentIds],
        title: `Phát hiện ${insertedCount} cảnh báo tuân thủ hợp đồng`,
        message: `Hệ thống AI vừa quét ${contracts.length} hợp đồng theo bản luật ${activeLaw.version_label}: phát hiện ${insertedCount} sai phạm trên ${affectedContractIds.size} hợp đồng (${highSeverityCount} mức CAO).`,
        type: "CONTRACT_COMPLIANCE_ALERT",
        priority: highSeverityCount > 0 ? "HIGH" : "MEDIUM",
        payload: {
          scan_batch_id: scanBatchId,
          law_version_id: activeLaw.id,
          total_violations: insertedCount,
          high_severity_count: highSeverityCount,
          affected_contracts: affectedContractIds.size,
        },
        actionUrl: "/contracts",
        actionLabel: "Kiểm tra sai phạm",
      }).catch((err) =>
        console.error("[ComplianceSSE] Scan-all error:", err?.message || err),
      );
    }

    return res.status(200).json({
      success: true,
      message: `Đã hoàn tất quét ${contracts.length} hợp đồng`,
      data: {
        scan_batch_id: scanBatchId,
        law_version_id: activeLaw.id,
        law_version_label: activeLaw.version_label,
        scanned_contracts: contracts.length,
        total_violations: insertedCount,
        high_severity_count: highSeverityCount,
        affected_contracts: affectedContractIds.size,
        skipped_ignored: skippedIgnoredCount,
      },
    });
  } catch (error) {
    console.error("[ComplianceScanAll] Lỗi quét toàn bộ hợp đồng:", error);
    return res.status(500).json({
      success: false,
      message: error?.message || "Không thể thực hiện quét tuân thủ hợp đồng",
    });
  }
};

export const listComplianceAlertsHandler = async (req, res) => {
  try {
    const role = normalizeRole(req.user?.role_id || req.user?.role);
    const conditions = [];
    const params = [];

    if (role === "MANAGER" || req.user?.data_scope !== "ALL") {
      const scope = buildEmployeeScope(req.user);
      const scopeClause = scope.clause
        ? scope.clause.replace(/^WHERE\s+/i, "")
        : "1 = 0";
      conditions.push(`(${scopeClause})`);
      params.push(...scope.params);
    }

    const statusFilter = String(req.query?.status || "")
      .trim()
      .toUpperCase();
    if (statusFilter) {
      if (!["OPEN", "RESOLVED", "IGNORED"].includes(statusFilter)) {
        return res.status(400).json({
          success: false,
          message: "Trạng thái lọc không hợp lệ (OPEN, RESOLVED, IGNORED)",
        });
      }
      conditions.push("a.status = ?");
      params.push(statusFilter);
    }

    const severityFilter = String(req.query?.severity || "")
      .trim()
      .toUpperCase();
    if (severityFilter) {
      if (!["HIGH", "MEDIUM", "LOW"].includes(severityFilter)) {
        return res.status(400).json({
          success: false,
          message: "Mức độ lọc không hợp lệ (HIGH, MEDIUM, LOW)",
        });
      }
      conditions.push("a.severity = ?");
      params.push(severityFilter);
    }

    if (req.query?.contract_id !== undefined && req.query?.contract_id !== "") {
      const contractId = Number(req.query.contract_id);
      if (!Number.isInteger(contractId) || contractId <= 0) {
        return res.status(400).json({
          success: false,
          message: "contract_id không hợp lệ",
        });
      }
      conditions.push("a.contract_id = ?");
      params.push(contractId);
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const [rows] = await db.query(
      `SELECT
          a.*,
          c.contract_code,
          c.contract_type,
          c.status AS contract_status,
          DATE_FORMAT(c.start_date, '%Y-%m-%d') AS contract_start_date,
          DATE_FORMAT(c.end_date, '%Y-%m-%d') AS contract_end_date,
          e.employee_code,
          e.full_name AS employee_name,
          e.department_id,
          COALESCE(d.department_name, d.name) AS department_name,
          l.version_label AS law_version_label,
          u_res.username AS resolved_by_username
         FROM contract_compliance_alerts a
         INNER JOIN contracts c ON c.id = a.contract_id
         INNER JOIN employees e ON e.id = a.employee_id
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN legal_law_versions l ON l.id = a.law_version_id
         LEFT JOIN users u_res ON u_res.id = a.resolved_by
        ${whereSql}
        ORDER BY
          FIELD(a.status, 'OPEN', 'RESOLVED', 'IGNORED'),
          FIELD(a.severity, 'HIGH', 'MEDIUM', 'LOW'),
          a.created_at DESC,
          a.id DESC`,
      params,
    );

    const summary = {
      total: rows.length,
      open: 0,
      resolved: 0,
      ignored: 0,
      high: 0,
      medium: 0,
      low: 0,
    };
    for (const row of rows) {
      if (row.status === "OPEN") summary.open += 1;
      else if (row.status === "RESOLVED") summary.resolved += 1;
      else if (row.status === "IGNORED") summary.ignored += 1;

      if (row.severity === "HIGH") summary.high += 1;
      else if (row.severity === "MEDIUM") summary.medium += 1;
      else if (row.severity === "LOW") summary.low += 1;
    }

    return res.status(200).json({
      success: true,
      summary,
      data: rows,
    });
  } catch (error) {
    console.error("[ComplianceListAlerts] Lỗi lấy danh sách cảnh báo:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể lấy danh sách cảnh báo tuân thủ hợp đồng",
    });
  }
};

export const updateComplianceAlertStatusHandler = async (req, res) => {
  const alertId = Number(req.params.id);
  if (!Number.isInteger(alertId) || alertId <= 0) {
    return res.status(400).json({
      success: false,
      message: "Mã cảnh báo không hợp lệ",
    });
  }

  const nextStatus = String(req.body?.status || "")
    .trim()
    .toUpperCase();
  if (!["RESOLVED", "IGNORED"].includes(nextStatus)) {
    return res.status(400).json({
      success: false,
      message: "Trạng thái mới phải là RESOLVED hoặc IGNORED",
    });
  }

  const resolutionNote = String(req.body?.resolution_note || "").trim();
  if (nextStatus === "IGNORED" && !resolutionNote) {
    return res.status(400).json({
      success: false,
      message: "Bắt buộc nhập lý do ngoại lệ (resolution_note) khi bỏ qua cảnh báo",
    });
  }

  const actorUserId = getActorUserId(req);

  try {
    const [existing] = await db.query(
      "SELECT id FROM contract_compliance_alerts WHERE id = ? LIMIT 1",
      [alertId],
    );
    if (!existing.length) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy cảnh báo tuân thủ",
      });
    }

    await db.query(
      `UPDATE contract_compliance_alerts
          SET status = ?,
              resolution_note = ?,
              resolved_by = ?,
              resolved_at = NOW()
        WHERE id = ?`,
      [nextStatus, resolutionNote || null, actorUserId, alertId],
    );

    const [updatedRows] = await db.query(
      "SELECT * FROM contract_compliance_alerts WHERE id = ? LIMIT 1",
      [alertId],
    );

    return res.status(200).json({
      success: true,
      message:
        nextStatus === "IGNORED"
          ? "Đã đánh dấu ngoại lệ cho cảnh báo"
          : "Đã đánh dấu xử lý xong cảnh báo",
      data: updatedRows[0],
    });
  } catch (error) {
    console.error("[ComplianceUpdateStatus] Lỗi cập nhật trạng thái:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể cập nhật trạng thái cảnh báo",
    });
  }
};

export const recheckSingleContractCompliance = async (
  contractId,
  actorUserId = null,
) => {
  try {
    const numericContractId = Number(contractId);
    if (!Number.isInteger(numericContractId) || numericContractId <= 0) return;

    // 1. Kiểm tra xem hợp đồng có đang có cảnh báo OPEN không -> không có thì thoát ngay (0 tốn API)
    const [openCountRows] = await db.query(
      `SELECT COUNT(*) AS cnt
         FROM contract_compliance_alerts
        WHERE contract_id = ? AND status = 'OPEN'`,
      [numericContractId],
    );
    if (Number(openCountRows[0]?.cnt || 0) === 0) {
      return;
    }

    // 2. Lấy bản luật active
    const [lawRows] = await db.query(
      "SELECT id, version_label, rules_content FROM legal_law_versions WHERE is_active = 1 ORDER BY id DESC LIMIT 1",
    );
    if (!lawRows.length) return;
    const activeLaw = lawRows[0];

    // 3. Lấy dữ liệu mới nhất của đúng 1 hợp đồng đó
    const contracts = await fetchContractsForComplianceScan(numericContractId);
    if (!contracts.length) return;
    const contract = contracts[0];

    // 4. Quét riêng 1 hợp đồng với bản luật active
    const rawViolations = await scanBatchWithRetry(
      [contract],
      activeLaw.rules_content,
    );

    // 5. Lọc bỏ các lỗi trùng violation_hash với IGNORED của hợp đồng đó
    const [ignoredRows] = await db.query(
      `SELECT violation_hash
         FROM contract_compliance_alerts
        WHERE contract_id = ? AND status = 'IGNORED'`,
      [numericContractId],
    );
    const ignoredHashes = new Set(ignoredRows.map((r) => r.violation_hash));

    const seenHashes = new Set();
    const activeViolations = [];
    for (const v of rawViolations) {
      const hash = computeViolationHash(
        numericContractId,
        v.violation_title,
        v.legal_reference,
      );
      if (ignoredHashes.has(hash) || seenHashes.has(hash)) continue;
      seenHashes.add(hash);
      activeViolations.push({ ...v, violation_hash: hash });
    }

    const resolvedBy =
      Number.isInteger(Number(actorUserId)) && Number(actorUserId) > 0
        ? Number(actorUserId)
        : null;

    if (activeViolations.length === 0) {
      // Hợp đồng đã hợp lệ -> tự chuyển toàn bộ OPEN của hợp đồng đó sang RESOLVED
      await db.query(
        `UPDATE contract_compliance_alerts
            SET status = 'RESOLVED',
                resolution_note = 'Hệ thống AI xác nhận đã hợp lệ sau khi cập nhật',
                resolved_by = ?,
                resolved_at = NOW()
          WHERE contract_id = ? AND status = 'OPEN'`,
        [resolvedBy, numericContractId],
      );

      await dispatchComplianceNotifications({
        departmentIds: contract.department_id ? [contract.department_id] : [],
        title: `Hợp đồng ${contract.contract_code} đã hợp lệ`,
        message: `Hệ thống AI đã tự động quét lại hợp đồng ${contract.contract_code} sau khi cập nhật và xác nhận không còn sai phạm pháp luật.`,
        type: "CONTRACT_COMPLIANCE_RESOLVED",
        priority: "MEDIUM",
        payload: {
          contract_id: numericContractId,
          contract_code: contract.contract_code,
          status: "RESOLVED",
        },
        actionUrl: "/contracts",
        actionLabel: "Xem hợp đồng",
      });
      return;
    }

    // Vẫn còn lỗi -> thay thế danh sách OPEN của riêng hợp đồng đó
    const scanBatchId = crypto.randomUUID();
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        "DELETE FROM contract_compliance_alerts WHERE contract_id = ? AND status = 'OPEN'",
        [numericContractId],
      );
      for (const v of activeViolations) {
        await connection.query(
          `INSERT INTO contract_compliance_alerts
            (scan_batch_id, law_version_id, contract_id, employee_id, violation_hash,
             severity, violation_title, legal_reference, detail_reason, suggested_fix, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`,
          [
            scanBatchId,
            activeLaw.id,
            numericContractId,
            Number(contract.employee_id),
            v.violation_hash,
            v.severity,
            v.violation_title,
            v.legal_reference,
            v.detail_reason,
            v.suggested_fix,
          ],
        );
      }
      await connection.commit();
    } catch (txError) {
      await connection.rollback();
      throw txError;
    } finally {
      connection.release();
    }

    const hasHigh = activeViolations.some((v) => v.severity === "HIGH");
    await dispatchComplianceNotifications({
      departmentIds: contract.department_id ? [contract.department_id] : [],
      title: `Hợp đồng ${contract.contract_code} vẫn còn ${activeViolations.length} cảnh báo`,
      message: `Hệ thống AI vừa quét lại hợp đồng ${contract.contract_code} sau khi chỉnh sửa và phát hiện vẫn còn ${activeViolations.length} sai phạm cần xử lý.`,
      type: "CONTRACT_COMPLIANCE_ALERT",
      priority: hasHigh ? "HIGH" : "MEDIUM",
      payload: {
        contract_id: numericContractId,
        contract_code: contract.contract_code,
        remaining_violations: activeViolations.length,
      },
      actionUrl: "/contracts",
      actionLabel: "Xem chi tiết",
    });
  } catch (error) {
    console.error(
      `[ComplianceRecheck] Lỗi quét lại hợp đồng #${contractId}:`,
      error?.message || error,
    );
  }
};
