import { db } from "../../config/database.js";
import {
  ANTI_GAMING_DEFAULTS,
  CALIBRATION_ROLES,
  CYCLE_STATUS_ORDER,
  MANAGER_ROLES,
  PILLAR_TYPES,
  httpError,
  round2,
  safeJsonParse,
} from "./evaluationConstants.js";
import {
  pullDisciplineMetrics,
  pullProjectMetrics,
} from "./systemSync.service.js";
import {
  applyBlindReviewMask,
  assertNoSystemPulledTampering,
  assertRecordMutable,
  computeEvaluationOutcome,
  validateEvidenceGuard,
  validateTemplateWeights,
} from "./antiGamingEngine.service.js";

const DEFAULT_WEIGHTS = [
  { pillar_type: "BAU", weight_percent: 30, description: "Công việc vận hành thường xuyên" },
  { pillar_type: "PROJECT_OKR", weight_percent: 25, description: "Dự án & Mục tiêu OKR" },
  { pillar_type: "BUSINESS_OUTPUT", weight_percent: 15, description: "Đầu ra cứng / Doanh số" },
  { pillar_type: "DISCIPLINE", weight_percent: 15, description: "Kỷ luật & Chuyên cần (Hệ thống)" },
  { pillar_type: "COMPETENCY", weight_percent: 15, description: "Năng lực cốt lõi (BARS) & Sáng kiến" },
];

const isCalibrator = (user) => CALIBRATION_ROLES.has(String(user?.role_id || "").toUpperCase());
const isManagerOrAbove = (user) => MANAGER_ROLES.has(String(user?.role_id || "").toUpperCase());

const loadTemplateWeightsMap = async (executor, templateId) => {
  const map = new Map();
  if (templateId) {
    const [rows] = await executor.query(
      `SELECT pillar_type, weight_percent FROM evaluation_template_weights WHERE template_id = ?`,
      [templateId],
    );
    for (const r of rows) {
      map.set(r.pillar_type, Number(r.weight_percent));
    }
  }
  if (map.size !== PILLAR_TYPES.length) {
    for (const w of DEFAULT_WEIGHTS) map.set(w.pillar_type, w.weight_percent);
  }
  return map;
};

/* ============================================================================
 * 1. TEMPLATES & WEIGHTS
 * ============================================================================ */

export const listTemplates = async () => {
  const [templates] = await db.query(
    `SELECT t.*, d.name AS department_name, p.title AS position_title
     FROM evaluation_templates t
     LEFT JOIN departments d ON d.id = t.department_id
     LEFT JOIN positions p ON p.id = t.position_id
     ORDER BY t.id DESC`,
  );
  if (!templates.length) return [];
  const ids = templates.map((t) => t.id);
  const [weights] = await db.query(
    `SELECT template_id, pillar_type, weight_percent, description
     FROM evaluation_template_weights
     WHERE template_id IN (?)`,
    [ids],
  );
  const byTpl = new Map();
  for (const w of weights) {
    if (!byTpl.has(w.template_id)) byTpl.set(w.template_id, []);
    byTpl.get(w.template_id).push({
      pillar_type: w.pillar_type,
      weight_percent: Number(w.weight_percent),
      description: w.description || "",
    });
  }
  return templates.map((t) => ({
    ...t,
    hard_gate_min_discipline: Number(t.hard_gate_min_discipline),
    evidence_score_threshold: Number(t.evidence_score_threshold),
    is_locked: Boolean(t.is_locked),
    is_active: Boolean(t.is_active),
    weights: byTpl.get(t.id) || [],
  }));
};

export const createTemplate = async (user, payload) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc/Admin được phép tạo bộ mẫu đánh giá", "FORBIDDEN");
  }
  const {
    template_code,
    name,
    description = null,
    department_id = null,
    position_id = null,
    hard_gate_min_discipline = ANTI_GAMING_DEFAULTS.HARD_GATE_MIN_DISCIPLINE,
    evidence_score_threshold = ANTI_GAMING_DEFAULTS.EVIDENCE_SCORE_THRESHOLD,
    weights,
  } = payload || {};

  if (!template_code || !name) {
    throw httpError(400, "Thiếu mã mẫu (template_code) hoặc tên mẫu (name)", "INVALID_INPUT");
  }
  const weightsMap = validateTemplateWeights(weights);

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [ins] = await conn.query(
      `INSERT INTO evaluation_templates
         (template_code, name, description, department_id, position_id,
          hard_gate_min_discipline, evidence_score_threshold, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(template_code).trim().toUpperCase(),
        String(name).trim(),
        description,
        department_id || null,
        position_id || null,
        Number(hard_gate_min_discipline),
        Number(evidence_score_threshold),
        user.user_id || null,
      ],
    );
    const templateId = ins.insertId;
    for (const p of PILLAR_TYPES) {
      const wObj = weights.find((x) => String(x.pillar_type).toUpperCase() === p);
      await conn.query(
        `INSERT INTO evaluation_template_weights (template_id, pillar_type, weight_percent, description)
         VALUES (?, ?, ?, ?)`,
        [templateId, p, weightsMap.get(p), wObj?.description || null],
      );
    }
    await conn.commit();
    return { id: templateId, template_code: String(template_code).trim().toUpperCase() };
  } catch (err) {
    await conn.rollback();
    if (err?.code === "ER_DUP_ENTRY") {
      throw httpError(409, "Mã template đã tồn tại", "DUPLICATE_TEMPLATE_CODE");
    }
    throw err;
  } finally {
    conn.release();
  }
};

export const updateTemplate = async (user, templateId, payload) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc/Admin được phép sửa bộ mẫu đánh giá", "FORBIDDEN");
  }
  const [rows] = await db.query("SELECT * FROM evaluation_templates WHERE id = ? LIMIT 1", [
    templateId,
  ]);
  const tpl = rows[0];
  if (!tpl) throw httpError(404, "Không tìm thấy bộ mẫu đánh giá", "TEMPLATE_NOT_FOUND");
  if (Number(tpl.is_locked) === 1) {
    throw httpError(409, "Bộ mẫu đánh giá đã bị khóa khi kỳ đánh giá bắt đầu, không thể sửa", "TEMPLATE_LOCKED");
  }

  const weightsMap = payload.weights ? validateTemplateWeights(payload.weights) : null;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `UPDATE evaluation_templates
          SET name = COALESCE(?, name),
              description = COALESCE(?, description),
              department_id = ?,
              position_id = ?,
              hard_gate_min_discipline = COALESCE(?, hard_gate_min_discipline),
              evidence_score_threshold = COALESCE(?, evidence_score_threshold)
        WHERE id = ?`,
      [
        payload.name ?? null,
        payload.description ?? null,
        payload.department_id !== undefined ? payload.department_id || null : tpl.department_id,
        payload.position_id !== undefined ? payload.position_id || null : tpl.position_id,
        payload.hard_gate_min_discipline ?? null,
        payload.evidence_score_threshold ?? null,
        templateId,
      ],
    );
    if (weightsMap) {
      for (const p of PILLAR_TYPES) {
        const wObj = payload.weights.find((x) => String(x.pillar_type).toUpperCase() === p);
        await conn.query(
          `INSERT INTO evaluation_template_weights (template_id, pillar_type, weight_percent, description)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE weight_percent = VALUES(weight_percent), description = VALUES(description)`,
          [templateId, p, weightsMap.get(p), wObj?.description || null],
        );
      }
    }
    await conn.commit();
    return { id: Number(templateId), updated: true };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
};

export const lockTemplate = async (user, templateId, isLocked = true) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Không có quyền khóa/mở mẫu đánh giá", "FORBIDDEN");
  }
  await db.query("UPDATE evaluation_templates SET is_locked = ? WHERE id = ?", [
    isLocked ? 1 : 0,
    templateId,
  ]);
  return { id: Number(templateId), is_locked: Boolean(isLocked) };
};

/* ============================================================================
 * 2. CYCLES & DEPARTMENT KPIS
 * ============================================================================ */

export const listCycles = async () => {
  const [cycles] = await db.query(
    `SELECT c.*,
            (SELECT COUNT(*) FROM evaluation_records r WHERE r.cycle_id = c.id) AS total_records,
            (SELECT COUNT(*) FROM evaluation_records r WHERE r.cycle_id = c.id AND r.status = 'FINALIZED') AS finalized_records
     FROM evaluation_cycles c
     ORDER BY c.start_date DESC, c.id DESC`,
  );
  if (!cycles.length) return [];
  const ids = cycles.map((c) => c.id);
  const [kpis] = await db.query(
    `SELECT k.*, d.name AS department_name
     FROM evaluation_department_kpis k
     JOIN departments d ON d.id = k.department_id
     WHERE k.cycle_id IN (?)
     ORDER BY d.id`,
    [ids],
  );
  const byCycle = new Map();
  for (const k of kpis) {
    if (!byCycle.has(k.cycle_id)) byCycle.set(k.cycle_id, []);
    byCycle.get(k.cycle_id).push({
      ...k,
      kpi_target_percent: Number(k.kpi_target_percent),
      kpi_achieved_percent: Number(k.kpi_achieved_percent),
    });
  }
  return cycles.map((c) => ({
    ...c,
    department_kpis: byCycle.get(c.id) || [],
  }));
};

export const createCycle = async (user, payload) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc/Admin được phép tạo kỳ đánh giá", "FORBIDDEN");
  }
  const {
    cycle_code,
    name,
    cycle_type = "QUARTERLY",
    start_date,
    end_date,
    goal_lock_at = null,
    description = null,
    department_kpis = [],
  } = payload || {};

  if (!cycle_code || !name || !start_date || !end_date) {
    throw httpError(400, "Thiếu thông tin bắt buộc của kỳ đánh giá", "INVALID_INPUT");
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [ins] = await conn.query(
      `INSERT INTO evaluation_cycles
         (cycle_code, name, cycle_type, start_date, end_date, goal_lock_at, status, description, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?)`,
      [
        String(cycle_code).trim().toUpperCase(),
        String(name).trim(),
        cycle_type,
        start_date,
        end_date,
        goal_lock_at || null,
        description,
        user.user_id || null,
      ],
    );
    const cycleId = ins.insertId;
    for (const k of department_kpis) {
      if (!k.department_id) continue;
      await conn.query(
        `INSERT INTO evaluation_department_kpis (cycle_id, department_id, kpi_target_percent, kpi_achieved_percent, note, updated_by)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           kpi_target_percent = VALUES(kpi_target_percent),
           kpi_achieved_percent = VALUES(kpi_achieved_percent),
           note = VALUES(note),
           updated_by = VALUES(updated_by)`,
        [
          cycleId,
          Number(k.department_id),
          Number(k.kpi_target_percent ?? 100),
          Number(k.kpi_achieved_percent ?? 0),
          k.note || null,
          user.user_id || null,
        ],
      );
    }
    await conn.commit();
    return { id: cycleId, cycle_code: String(cycle_code).trim().toUpperCase() };
  } catch (err) {
    await conn.rollback();
    if (err?.code === "ER_DUP_ENTRY") {
      throw httpError(409, "Mã kỳ đánh giá đã tồn tại", "DUPLICATE_CYCLE_CODE");
    }
    throw err;
  } finally {
    conn.release();
  }
};

export const upsertDepartmentKpi = async (user, cycleId, payload) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc/Admin được phép cập nhật KPI phòng ban", "FORBIDDEN");
  }
  const { department_id, kpi_target_percent = 100, kpi_achieved_percent = 0, note = null } = payload || {};
  if (!department_id) throw httpError(400, "Thiếu department_id", "INVALID_INPUT");

  await db.query(
    `INSERT INTO evaluation_department_kpis (cycle_id, department_id, kpi_target_percent, kpi_achieved_percent, note, updated_by)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       kpi_target_percent = VALUES(kpi_target_percent),
       kpi_achieved_percent = VALUES(kpi_achieved_percent),
       note = VALUES(note),
       updated_by = VALUES(updated_by)`,
    [
      cycleId,
      Number(department_id),
      Number(kpi_target_percent),
      Number(kpi_achieved_percent),
      note,
      user.user_id || null,
    ],
  );
  // Tự động rà soát lại cờ lạm phát phòng ban trong kỳ
  await recalculateDepartmentAnomalies(cycleId, Number(department_id));
  return { cycle_id: Number(cycleId), department_id: Number(department_id), kpi_achieved_percent: Number(kpi_achieved_percent) };
};

const pickTemplateForEmployee = (templates, departmentId, positionId) => {
  return (
    templates.find((t) => Number(t.department_id) === Number(departmentId) && Number(t.position_id) === Number(positionId)) ||
    templates.find((t) => Number(t.department_id) === Number(departmentId) && !t.position_id) ||
    templates.find((t) => !t.department_id && !t.position_id) ||
    templates[0] ||
    null
  );
};

export const initializeCycleRecords = async (user, cycleId) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc/Admin được phép khởi tạo phiếu đánh giá kỳ", "FORBIDDEN");
  }
  const [[cycle]] = await db.query("SELECT * FROM evaluation_cycles WHERE id = ? LIMIT 1", [cycleId]);
  if (!cycle) throw httpError(404, "Không tìm thấy kỳ đánh giá", "CYCLE_NOT_FOUND");

  const [templates] = await db.query("SELECT * FROM evaluation_templates WHERE is_active = 1 ORDER BY id ASC");
  const [employees] = await db.query(
    `SELECT e.id, e.department_id, e.position_id, COALESCE(e.manager_id, d.manager_id) AS reviewer_id
     FROM employees e
     LEFT JOIN departments d ON d.id = e.department_id
     WHERE COALESCE(e.work_status, 'ACTIVE') NOT IN ('RESIGNED', 'TERMINATED', 'INACTIVE')`,
  );

  let created = 0;
  for (const emp of employees) {
    const tpl = pickTemplateForEmployee(templates, emp.department_id, emp.position_id);
    const [res] = await db.query(
      `INSERT IGNORE INTO evaluation_records
         (cycle_id, employee_id, department_id, position_id, template_id, reviewer_id, status)
       VALUES (?, ?, ?, ?, ?, ?, 'GOAL_SETTING')`,
      [
        cycleId,
        emp.id,
        emp.department_id || null,
        emp.position_id || null,
        tpl?.id || null,
        emp.reviewer_id && Number(emp.reviewer_id) !== Number(emp.id) ? emp.reviewer_id : null,
      ],
    );
    if (res.affectedRows > 0) {
      created += 1;
      await syncRecordSystemData(res.insertId);
    }
  }
  return { cycle_id: Number(cycleId), total_employees: employees.length, newly_created: created };
};

export const transitionCycleStatus = async (user, cycleId, nextStatus) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc/Admin được phép chuyển trạng thái kỳ đánh giá", "FORBIDDEN");
  }
  const target = String(nextStatus || "").trim().toUpperCase();
  if (!CYCLE_STATUS_ORDER.includes(target)) {
    throw httpError(400, `Trạng thái kỳ không hợp lệ: ${target}`, "INVALID_STATUS");
  }

  const [[cycle]] = await db.query("SELECT * FROM evaluation_cycles WHERE id = ? LIMIT 1", [cycleId]);
  if (!cycle) throw httpError(404, "Không tìm thấy kỳ đánh giá", "CYCLE_NOT_FOUND");
  if (cycle.status === "FINALIZED") {
    throw httpError(409, "Kỳ đánh giá đã FINALIZED, không thể thay đổi trạng thái", "CYCLE_FINALIZED");
  }

  if (target === "GOAL_LOCKED") {
    // Khóa template đang dùng và khóa mục tiêu các phiếu GOAL_SETTING
    await db.query(
      `UPDATE evaluation_templates t
       JOIN evaluation_records r ON r.template_id = t.id
       SET t.is_locked = 1
       WHERE r.cycle_id = ?`,
      [cycleId],
    );
    await db.query(
      `UPDATE evaluation_records
       SET status = 'GOAL_LOCKED'
       WHERE cycle_id = ? AND status = 'GOAL_SETTING'`,
      [cycleId],
    );
  }

  if (target === "CALIBRATION") {
    await db.query(
      `UPDATE evaluation_records
       SET status = 'IN_CALIBRATION'
       WHERE cycle_id = ? AND status IN ('MANAGER_DRAFT', 'SELF_SUBMITTED')`,
      [cycleId],
    );
    // Rà soát cờ bất thường cho tất cả phòng ban trong kỳ
    const [depts] = await db.query(
      "SELECT DISTINCT department_id FROM evaluation_records WHERE cycle_id = ? AND department_id IS NOT NULL",
      [cycleId],
    );
    for (const d of depts) {
      await recalculateDepartmentAnomalies(cycleId, d.department_id);
    }
  }

  if (target === "FINALIZED") {
    return finalizeCycle(user, cycleId);
  }

  await db.query("UPDATE evaluation_cycles SET status = ? WHERE id = ?", [target, cycleId]);
  return { cycle_id: Number(cycleId), status: target };
};

/* ============================================================================
 * 3. SYSTEM SYNC & ANOMALY RECALCULATION
 * ============================================================================ */

export const syncRecordSystemData = async (recordId) => {
  const [[record]] = await db.query(
    `SELECT r.*,
            DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
            COALESCE(t.hard_gate_min_discipline, 75) AS hard_gate_min_discipline
     FROM evaluation_records r
     JOIN evaluation_cycles c ON c.id = r.cycle_id
     LEFT JOIN evaluation_templates t ON t.id = r.template_id
     WHERE r.id = ? LIMIT 1`,
    [recordId],
  );
  if (!record) throw httpError(404, "Không tìm thấy phiếu đánh giá", "RECORD_NOT_FOUND");
  if (record.status === "FINALIZED") return record;

  const startDate = String(record.start_date).slice(0, 10);
  const endDate = String(record.end_date).slice(0, 10);

  const [disciplineMetrics, projectMetrics, weightsMap, [items]] = await Promise.all([
    pullDisciplineMetrics(db, record.employee_id, startDate, endDate),
    pullProjectMetrics(db, record.employee_id, startDate, endDate),
    loadTemplateWeightsMap(db, record.template_id),
    db.query("SELECT * FROM evaluation_items WHERE record_id = ? ORDER BY id ASC", [recordId]),
  ]);

  // Đảm bảo có 1 item hệ thống read-only cho trụ cột DISCIPLINE
  const sysDisciplineItem = items.find(
    (i) => i.pillar_type === "DISCIPLINE" && Number(i.is_system_pulled) === 1,
  );
  const disciplineDesc = `Đi muộn: ${disciplineMetrics.lateCount} lần (${disciplineMetrics.totalLateMinutes}p) | Nghỉ KP: ${disciplineMetrics.absentDays} ngày | Kỷ luật nhẹ: ${disciplineMetrics.minorDisciplineCount} | Kỷ luật nặng: ${disciplineMetrics.severeDisciplineCount}`;

  if (sysDisciplineItem) {
    await db.query(
      `UPDATE evaluation_items
          SET description = ?, self_score = ?, manager_score = ?, calibrated_score = ?
        WHERE id = ?`,
      [disciplineDesc, disciplineMetrics.score, disciplineMetrics.score, disciplineMetrics.score, sysDisciplineItem.id],
    );
    sysDisciplineItem.self_score = disciplineMetrics.score;
    sysDisciplineItem.manager_score = disciplineMetrics.score;
  } else {
    const [ins] = await db.query(
      `INSERT INTO evaluation_items
         (record_id, pillar_type, title, description, difficulty_weight, self_score, manager_score, calibrated_score, is_system_pulled)
       VALUES (?, 'DISCIPLINE', 'Kỷ luật & Chuyên cần (Dữ liệu hệ thống Read-only)', ?, 1.00, ?, ?, ?, 1)`,
      [recordId, disciplineDesc, disciplineMetrics.score, disciplineMetrics.score, disciplineMetrics.score],
    );
    items.push({
      id: ins.insertId,
      record_id: Number(recordId),
      pillar_type: "DISCIPLINE",
      title: "Kỷ luật & Chuyên cần (Dữ liệu hệ thống Read-only)",
      description: disciplineDesc,
      difficulty_weight: 1,
      self_score: disciplineMetrics.score,
      manager_score: disciplineMetrics.score,
      is_system_pulled: 1,
    });
  }

  // Lấy KPI phòng ban và điểm TB phòng hiện tại (nếu có)
  const [[deptKpi]] = await db.query(
    `SELECT kpi_achieved_percent FROM evaluation_department_kpis
     WHERE cycle_id = ? AND department_id = ? LIMIT 1`,
    [record.cycle_id, record.department_id || 0],
  );
  const [[deptAvgRow]] = await db.query(
    `SELECT AVG(COALESCE(calibrated_score, raw_total_score)) AS avg_score
     FROM evaluation_records
     WHERE cycle_id = ? AND department_id = ? AND raw_total_score > 0`,
    [record.cycle_id, record.department_id || 0],
  );

  const outcome = computeEvaluationOutcome({
    weightsMap,
    items,
    disciplineMetrics,
    projectMetrics,
    hardGateMinDiscipline: Number(record.hard_gate_min_discipline || 75),
    calibratedScoreOverride: record.calibrated_score != null ? Number(record.calibrated_score) : null,
    deptKpiAchieved: deptKpi ? Number(deptKpi.kpi_achieved_percent) : null,
    deptAvgScore: deptAvgRow?.avg_score != null ? Number(deptAvgRow.avg_score) : null,
  });

  const systemMetrics = {
    synced_at: new Date().toISOString(),
    discipline: disciplineMetrics,
    project: projectMetrics,
  };

  await db.query(
    `UPDATE evaluation_records
        SET bau_score = ?,
            project_okr_score = ?,
            business_output_score = ?,
            discipline_score = ?,
            competency_score = ?,
            self_total_score = ?,
            manager_total_score = ?,
            raw_total_score = ?,
            final_grade = ?,
            hard_gate_capped_grade = ?,
            hard_gate_reason = ?,
            anomaly_flags = ?,
            system_metrics_json = ?
      WHERE id = ?`,
    [
      outcome.pillarScores.BAU,
      outcome.pillarScores.PROJECT_OKR,
      outcome.pillarScores.BUSINESS_OUTPUT,
      outcome.pillarScores.DISCIPLINE,
      outcome.pillarScores.COMPETENCY,
      outcome.selfTotalScore,
      outcome.managerTotalScore,
      outcome.rawTotalScore,
      outcome.finalGrade,
      outcome.hardGateCappedGrade,
      outcome.hardGateReason,
      JSON.stringify(outcome.anomalyFlags),
      JSON.stringify(systemMetrics),
      recordId,
    ],
  );

  return { record_id: Number(recordId), outcome, systemMetrics };
};

export const recalculateDepartmentAnomalies = async (cycleId, departmentId) => {
  if (!departmentId) return { deptAvgScore: null, kpiAchieved: null, inflated: false };
  const [[deptKpi]] = await db.query(
    `SELECT kpi_achieved_percent FROM evaluation_department_kpis
     WHERE cycle_id = ? AND department_id = ? LIMIT 1`,
    [cycleId, departmentId],
  );
  const [records] = await db.query(
    `SELECT id, raw_total_score, calibrated_score, anomaly_flags, status
     FROM evaluation_records
     WHERE cycle_id = ? AND department_id = ?`,
    [cycleId, departmentId],
  );
  if (!records.length) return { deptAvgScore: null, kpiAchieved: null, inflated: false };

  const scored = records
    .map((r) => Number(r.calibrated_score ?? r.raw_total_score ?? 0))
    .filter((v) => v > 0);
  const deptAvgScore = scored.length
    ? round2(scored.reduce((a, b) => a + b, 0) / scored.length)
    : null;
  const kpiAchieved = deptKpi ? Number(deptKpi.kpi_achieved_percent) : null;
  const inflated =
    deptAvgScore != null &&
    kpiAchieved != null &&
    deptAvgScore - kpiAchieved > ANTI_GAMING_DEFAULTS.DEPT_INFLATION_GAP;

  for (const rec of records) {
    if (rec.status === "FINALIZED") continue;
    const existingFlags = (safeJsonParse(rec.anomaly_flags, []) || []).filter(
      (f) => f.code !== "DEPT_SCORE_INFLATION",
    );
    if (inflated) {
      existingFlags.unshift({
        code: "DEPT_SCORE_INFLATION",
        severity: "HIGH",
        message: `Điểm TB phòng (${deptAvgScore}) cao hơn tỷ lệ hoàn thành KPI phòng (${kpiAchieved}%) vượt quá ${ANTI_GAMING_DEFAULTS.DEPT_INFLATION_GAP} điểm`,
      });
    }
    await db.query("UPDATE evaluation_records SET anomaly_flags = ? WHERE id = ?", [
      JSON.stringify(existingFlags),
      rec.id,
    ]);
  }
  return { deptAvgScore, kpiAchieved, inflated };
};

/* ============================================================================
 * 4. RECORDS, GOALS, SELF-ASSESSMENT & MANAGER BLIND REVIEW
 * ============================================================================ */

export const listRecords = async (user, { cycle_id, department_id, status, only_anomalies } = {}) => {
  const where = ["1 = 1"];
  const params = [];

  if (cycle_id) {
    where.push("r.cycle_id = ?");
    params.push(Number(cycle_id));
  }
  if (status) {
    where.push("r.status = ?");
    params.push(status);
  }

  // RBAC Data Scope enforcement
  const scope = String(user?.data_scope || "SELF").toUpperCase();
  if (scope === "SELF") {
    where.push("r.employee_id = ?");
    params.push(Number(user.employee_id || 0));
  } else if (scope === "DEPARTMENT") {
    where.push("(r.department_id = ? OR r.reviewer_id = ? OR r.employee_id = ?)");
    params.push(Number(user.department_id || 0), Number(user.employee_id || 0), Number(user.employee_id || 0));
  } else if (department_id) {
    where.push("r.department_id = ?");
    params.push(Number(department_id));
  }

  const [rows] = await db.query(
    `SELECT r.*,
            e.employee_code, e.full_name AS employee_name,
            d.name AS department_name, p.title AS position_title,
            rv.full_name AS reviewer_name,
            c.cycle_code, c.name AS cycle_name, c.status AS cycle_status,
            t.name AS template_name,
            dk.kpi_achieved_percent AS department_kpi_achieved
     FROM evaluation_records r
     JOIN employees e ON e.id = r.employee_id
     JOIN evaluation_cycles c ON c.id = r.cycle_id
     LEFT JOIN departments d ON d.id = r.department_id
     LEFT JOIN positions p ON p.id = r.position_id
     LEFT JOIN employees rv ON rv.id = r.reviewer_id
     LEFT JOIN evaluation_templates t ON t.id = r.template_id
     LEFT JOIN evaluation_department_kpis dk ON dk.cycle_id = r.cycle_id AND dk.department_id = r.department_id
     WHERE ${where.join(" AND ")}
     ORDER BY r.cycle_id DESC, r.department_id ASC, e.employee_code ASC`,
    params,
  );

  const mapped = rows.map((r) => {
    const flags = safeJsonParse(r.anomaly_flags, []) || [];
    const roleId = String(user?.role_id || "").toUpperCase();
    const isOwner = Number(user?.employee_id) === Number(r.employee_id);
    const hideSelf =
      !isOwner &&
      !CALIBRATION_ROLES.has(roleId) &&
      !["MANAGER_DRAFT", "IN_CALIBRATION", "FINALIZED"].includes(r.status);

    return {
      ...r,
      bau_score: Number(r.bau_score),
      project_okr_score: Number(r.project_okr_score),
      business_output_score: Number(r.business_output_score),
      discipline_score: Number(r.discipline_score),
      competency_score: Number(r.competency_score),
      self_total_score: hideSelf ? null : r.self_total_score != null ? Number(r.self_total_score) : null,
      manager_total_score: r.manager_total_score != null ? Number(r.manager_total_score) : null,
      raw_total_score: Number(r.raw_total_score),
      calibrated_score: r.calibrated_score != null ? Number(r.calibrated_score) : null,
      department_kpi_achieved: r.department_kpi_achieved != null ? Number(r.department_kpi_achieved) : null,
      anomaly_flags: flags,
      system_metrics: safeJsonParse(r.system_metrics_json, null),
      is_payout_locked: Boolean(r.is_payout_locked),
      blind_review_active: hideSelf,
    };
  });

  if (String(only_anomalies) === "true" || only_anomalies === true) {
    return mapped.filter((r) => r.anomaly_flags.length > 0);
  }
  return mapped;
};

export const getRecordDetail = async (user, recordId) => {
  const [[record]] = await db.query(
    `SELECT r.*,
            e.employee_code, e.full_name AS employee_name,
            d.name AS department_name, p.title AS position_title,
            rv.full_name AS reviewer_name,
            c.cycle_code, c.name AS cycle_name, c.start_date, c.end_date, c.status AS cycle_status,
            t.name AS template_name,
            COALESCE(t.hard_gate_min_discipline, 75) AS hard_gate_min_discipline,
            COALESCE(t.evidence_score_threshold, 85) AS evidence_score_threshold
     FROM evaluation_records r
     JOIN employees e ON e.id = r.employee_id
     JOIN evaluation_cycles c ON c.id = r.cycle_id
     LEFT JOIN departments d ON d.id = r.department_id
     LEFT JOIN positions p ON p.id = r.position_id
     LEFT JOIN employees rv ON rv.id = r.reviewer_id
     LEFT JOIN evaluation_templates t ON t.id = r.template_id
     WHERE r.id = ? LIMIT 1`,
    [recordId],
  );
  if (!record) throw httpError(404, "Không tìm thấy phiếu đánh giá", "RECORD_NOT_FOUND");

  // Kiểm tra quyền xem phiếu theo scope
  const scope = String(user?.data_scope || "SELF").toUpperCase();
  const isOwner = Number(user?.employee_id) === Number(record.employee_id);
  const isReviewer = Number(user?.employee_id) === Number(record.reviewer_id);
  const sameDept = Number(user?.department_id) === Number(record.department_id);
  if (scope === "SELF" && !isOwner) {
    throw httpError(403, "Bạn chỉ có thể xem phiếu đánh giá của chính mình", "FORBIDDEN");
  }
  if (scope === "DEPARTMENT" && !isOwner && !isReviewer && !sameDept) {
    throw httpError(403, "Phiếu đánh giá này nằm ngoài phòng ban của bạn", "FORBIDDEN");
  }

  const [[items], weightsMap, [calLogs], feedback360] = await Promise.all([
    db.query("SELECT * FROM evaluation_items WHERE record_id = ? ORDER BY pillar_type, id ASC", [recordId]),
    loadTemplateWeightsMap(db, record.template_id),
    db.query(
      `SELECT l.*, u.username AS actor_username, e.full_name AS actor_name
       FROM evaluation_calibration_logs l
       JOIN users u ON u.id = l.actor_id
       LEFT JOIN employees e ON e.id = u.employee_id
       WHERE l.record_id = ?
       ORDER BY l.created_at DESC`,
      [recordId],
    ),
    get360Summary(record.cycle_id, record.employee_id),
  ]);

  const parsedItems = items.map((i) => ({
    ...i,
    difficulty_weight: Number(i.difficulty_weight),
    self_score: i.self_score != null ? Number(i.self_score) : null,
    manager_score: i.manager_score != null ? Number(i.manager_score) : null,
    calibrated_score: i.calibrated_score != null ? Number(i.calibrated_score) : null,
    evidence_urls: safeJsonParse(i.evidence_urls, []) || [],
    is_system_pulled: Boolean(i.is_system_pulled),
  }));

  const normalizedRecord = {
    ...record,
    bau_score: Number(record.bau_score),
    project_okr_score: Number(record.project_okr_score),
    business_output_score: Number(record.business_output_score),
    discipline_score: Number(record.discipline_score),
    competency_score: Number(record.competency_score),
    self_total_score: record.self_total_score != null ? Number(record.self_total_score) : null,
    manager_total_score: record.manager_total_score != null ? Number(record.manager_total_score) : null,
    raw_total_score: Number(record.raw_total_score),
    calibrated_score: record.calibrated_score != null ? Number(record.calibrated_score) : null,
    hard_gate_min_discipline: Number(record.hard_gate_min_discipline),
    evidence_score_threshold: Number(record.evidence_score_threshold),
    anomaly_flags: safeJsonParse(record.anomaly_flags, []) || [],
    system_metrics: safeJsonParse(record.system_metrics_json, null),
    snapshot: safeJsonParse(record.snapshot_json, null),
    is_payout_locked: Boolean(record.is_payout_locked),
  };

  // Áp dụng Blind Review cho Manager trước khi nộp MANAGER_DRAFT
  const masked = applyBlindReviewMask({
    record: normalizedRecord,
    items: parsedItems,
    feedback360,
    viewer: user,
  });

  return {
    ...masked,
    weights: Object.fromEntries(weightsMap.entries()),
    calibration_logs: calLogs,
  };
};

export const upsertGoalItems = async (user, recordId, itemsPayload = []) => {
  const [[record]] = await db.query("SELECT * FROM evaluation_records WHERE id = ? LIMIT 1", [recordId]);
  assertRecordMutable(record);

  if (record.status !== "GOAL_SETTING") {
    throw httpError(
      409,
      "Mục tiêu đã bị khóa (GOAL_LOCKED trở đi). Vui lòng gửi yêu cầu mở khóa để cấp trên phê duyệt.",
      "GOAL_LOCKED",
    );
  }
  const isOwner = Number(user?.employee_id) === Number(record.employee_id);
  if (!isOwner && !isManagerOrAbove(user)) {
    throw httpError(403, "Không có quyền cập nhật mục tiêu cho phiếu này", "FORBIDDEN");
  }

  const [existingItems] = await db.query("SELECT * FROM evaluation_items WHERE record_id = ?", [recordId]);
  const existingMap = new Map(existingItems.map((i) => [Number(i.id), i]));
  assertNoSystemPulledTampering(existingMap, itemsPayload);

  for (const item of itemsPayload) {
    const pillar = String(item.pillar_type || "").toUpperCase();
    if (!PILLAR_TYPES.includes(pillar) || pillar === "DISCIPLINE") {
      throw httpError(400, "Không được tạo/sửa mục thuộc trụ cột hệ thống DISCIPLINE", "SYSTEM_PULLED_READONLY");
    }
    const dw = Number(item.difficulty_weight ?? 1.0);
    if (!Number.isFinite(dw) || dw < 0.7 || dw > 1.2) {
      throw httpError(400, "Hệ số độ khó (difficulty_weight) phải nằm trong khoảng 0.7 đến 1.2", "INVALID_DIFFICULTY");
    }
    if (item.id && existingMap.has(Number(item.id))) {
      await db.query(
        `UPDATE evaluation_items
            SET title = ?, description = ?, target_metric = ?, difficulty_weight = ?
          WHERE id = ? AND record_id = ? AND is_system_pulled = 0`,
        [
          String(item.title || "").trim(),
          item.description || null,
          item.target_metric || null,
          dw,
          Number(item.id),
          recordId,
        ],
      );
    } else {
      await db.query(
        `INSERT INTO evaluation_items
           (record_id, pillar_type, title, description, target_metric, difficulty_weight, is_system_pulled)
         VALUES (?, ?, ?, ?, ?, ?, 0)`,
        [
          recordId,
          pillar,
          String(item.title || "").trim(),
          item.description || null,
          item.target_metric || null,
          dw,
        ],
      );
    }
  }

  await syncRecordSystemData(recordId);
  return getRecordDetail(user, recordId);
};

export const requestGoalUnlock = async (user, recordId, reason) => {
  const [[record]] = await db.query("SELECT * FROM evaluation_records WHERE id = ? LIMIT 1", [recordId]);
  assertRecordMutable(record);
  if (!reason || String(reason).trim().length < 15) {
    throw httpError(400, "Lý do xin mở khóa mục tiêu cần tối thiểu 15 ký tự", "REASON_TOO_SHORT");
  }
  const [ins] = await db.query(
    `INSERT INTO evaluation_goal_unlock_logs (record_id, requested_by, reason, status)
     VALUES (?, ?, ?, 'PENDING')`,
    [recordId, user.user_id, String(reason).trim()],
  );
  return { id: ins.insertId, record_id: Number(recordId), status: "PENDING" };
};

export const approveGoalUnlock = async (user, unlockLogId, approve = true) => {
  if (!isManagerOrAbove(user)) {
    throw httpError(403, "Chỉ cấp quản lý/HR được duyệt yêu cầu mở khóa mục tiêu", "FORBIDDEN");
  }
  const [[log]] = await db.query("SELECT * FROM evaluation_goal_unlock_logs WHERE id = ? LIMIT 1", [
    unlockLogId,
  ]);
  if (!log) throw httpError(404, "Không tìm thấy yêu cầu mở khóa", "NOT_FOUND");
  const [[record]] = await db.query("SELECT * FROM evaluation_records WHERE id = ? LIMIT 1", [
    log.record_id,
  ]);
  assertRecordMutable(record);

  const nextStatus = approve ? "APPROVED" : "REJECTED";
  await db.query(
    `UPDATE evaluation_goal_unlock_logs SET status = ?, approved_by = ?, decided_at = NOW() WHERE id = ?`,
    [nextStatus, user.user_id, unlockLogId],
  );
  if (approve) {
    await db.query("UPDATE evaluation_records SET status = 'GOAL_SETTING' WHERE id = ?", [log.record_id]);
  }
  return { id: Number(unlockLogId), record_id: log.record_id, status: nextStatus };
};

export const submitSelfAssessment = async (user, recordId, payload) => {
  const [[record]] = await db.query(
    `SELECT r.*, COALESCE(t.evidence_score_threshold, 85) AS evidence_score_threshold
     FROM evaluation_records r
     LEFT JOIN evaluation_templates t ON t.id = r.template_id
     WHERE r.id = ? LIMIT 1`,
    [recordId],
  );
  assertRecordMutable(record);

  if (Number(user?.employee_id) !== Number(record.employee_id) && !isCalibrator(user)) {
    throw httpError(403, "Chỉ chính nhân viên mới được nộp tự đánh giá", "FORBIDDEN");
  }

  const incomingItems = Array.isArray(payload?.items) ? payload.items : [];
  if (!incomingItems.length) {
    throw httpError(400, "Danh sách đầu mục tự đánh giá không được rỗng", "EMPTY_ITEMS");
  }

  const [existingItems] = await db.query("SELECT * FROM evaluation_items WHERE record_id = ?", [recordId]);
  const existingMap = new Map(existingItems.map((i) => [Number(i.id), i]));

  // Chặn sửa mục dữ liệu kéo tự động
  assertNoSystemPulledTampering(existingMap, incomingItems);

  // Merge title/existing evidence để kiểm tra Evidence Guard
  const mergedForCheck = incomingItems.map((inc) => {
    const ex = existingMap.get(Number(inc.id)) || {};
    return {
      ...ex,
      ...inc,
      title: inc.title || ex.title,
      evidence_urls: inc.evidence_urls !== undefined ? inc.evidence_urls : ex.evidence_urls,
    };
  });
  validateEvidenceGuard(mergedForCheck, "self_score", Number(record.evidence_score_threshold || 85));

  for (const inc of incomingItems) {
    const id = Number(inc.id);
    if (!id || !existingMap.has(id)) continue;
    const urls = Array.isArray(inc.evidence_urls)
      ? inc.evidence_urls.map((u) => String(u || "").trim()).filter(Boolean)
      : safeJsonParse(existingMap.get(id).evidence_urls, []);
    await db.query(
      `UPDATE evaluation_items
          SET self_score = ?, self_comment = ?, evidence_urls = ?
        WHERE id = ? AND record_id = ? AND is_system_pulled = 0`,
      [
        inc.self_score != null ? Number(inc.self_score) : null,
        inc.self_comment ?? null,
        JSON.stringify(urls),
        id,
        recordId,
      ],
    );
  }

  await db.query(
    `UPDATE evaluation_records
        SET self_summary = COALESCE(?, self_summary),
            self_submitted_at = NOW(),
            status = CASE WHEN status IN ('GOAL_SETTING', 'GOAL_LOCKED') THEN 'SELF_SUBMITTED' ELSE status END
      WHERE id = ?`,
    [payload?.self_summary ?? null, recordId],
  );

  await syncRecordSystemData(recordId);
  return getRecordDetail(user, recordId);
};

export const submitManagerDraft = async (user, recordId, payload) => {
  if (!isManagerOrAbove(user)) {
    throw httpError(403, "Chỉ Quản lý/HR/Giám đốc được phép chấm đánh giá", "FORBIDDEN");
  }
  const [[record]] = await db.query(
    `SELECT r.*, COALESCE(t.evidence_score_threshold, 85) AS evidence_score_threshold
     FROM evaluation_records r
     LEFT JOIN evaluation_templates t ON t.id = r.template_id
     WHERE r.id = ? LIMIT 1`,
    [recordId],
  );
  assertRecordMutable(record);

  if (Number(user?.employee_id) === Number(record.employee_id) && !isCalibrator(user)) {
    throw httpError(403, "Không thể tự đóng vai Quản lý chấm phiếu của chính mình", "FORBIDDEN");
  }

  const incomingItems = Array.isArray(payload?.items) ? payload.items : [];
  if (!incomingItems.length) {
    throw httpError(400, "Danh sách đầu mục chấm điểm không được rỗng", "EMPTY_ITEMS");
  }

  const [existingItems] = await db.query("SELECT * FROM evaluation_items WHERE record_id = ?", [recordId]);
  const existingMap = new Map(existingItems.map((i) => [Number(i.id), i]));

  assertNoSystemPulledTampering(existingMap, incomingItems);

  const mergedForCheck = incomingItems.map((inc) => {
    const ex = existingMap.get(Number(inc.id)) || {};
    return {
      ...ex,
      ...inc,
      title: inc.title || ex.title,
      evidence_urls: inc.evidence_urls !== undefined ? inc.evidence_urls : ex.evidence_urls,
    };
  });
  validateEvidenceGuard(mergedForCheck, "manager_score", Number(record.evidence_score_threshold || 85));

  for (const inc of incomingItems) {
    const id = Number(inc.id);
    if (!id || !existingMap.has(id)) continue;
    const urls = Array.isArray(inc.evidence_urls)
      ? inc.evidence_urls.map((u) => String(u || "").trim()).filter(Boolean)
      : safeJsonParse(existingMap.get(id).evidence_urls, []);
    await db.query(
      `UPDATE evaluation_items
          SET manager_score = ?, manager_comment = ?, evidence_urls = ?
        WHERE id = ? AND record_id = ? AND is_system_pulled = 0`,
      [
        inc.manager_score != null ? Number(inc.manager_score) : null,
        inc.manager_comment ?? null,
        JSON.stringify(urls),
        id,
        recordId,
      ],
    );
  }

  await db.query(
    `UPDATE evaluation_records
        SET manager_summary = COALESCE(?, manager_summary),
            manager_submitted_at = NOW(),
            status = CASE WHEN status IN ('GOAL_SETTING', 'GOAL_LOCKED', 'SELF_SUBMITTED') THEN 'MANAGER_DRAFT' ELSE status END
      WHERE id = ?`,
    [payload?.manager_summary ?? null, recordId],
  );

  await syncRecordSystemData(recordId);
  if (record.department_id) {
    await recalculateDepartmentAnomalies(record.cycle_id, record.department_id);
  }
  return getRecordDetail(user, recordId);
};

/* ============================================================================
 * 5. CALIBRATION BOARD, AUDIT LOG & IMMUTABLE FINALIZATION
 * ============================================================================ */

export const getCalibrationBoard = async (user, { cycle_id, department_id } = {}) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc/Hội đồng hiệu chuẩn mới có quyền xem Bảng Hiệu chuẩn", "FORBIDDEN");
  }
  if (!cycle_id) throw httpError(400, "Thiếu cycle_id", "INVALID_INPUT");

  // Cập nhật lại cờ lạm phát phòng ban trước khi trả bảng
  const [depts] = await db.query(
    "SELECT DISTINCT department_id FROM evaluation_records WHERE cycle_id = ? AND department_id IS NOT NULL",
    [cycle_id],
  );
  const deptSummaries = [];
  for (const d of depts) {
    const summary = await recalculateDepartmentAnomalies(cycle_id, d.department_id);
    const [[dRow]] = await db.query("SELECT id, name FROM departments WHERE id = ? LIMIT 1", [
      d.department_id,
    ]);
    deptSummaries.push({
      department_id: d.department_id,
      department_name: dRow?.name || `Phòng #${d.department_id}`,
      ...summary,
    });
  }

  const records = await listRecords(user, { cycle_id, department_id });
  const [logs] = await db.query(
    `SELECT l.*, e.employee_code, e.full_name AS employee_name, u.username AS actor_username
     FROM evaluation_calibration_logs l
     JOIN evaluation_records r ON r.id = l.record_id
     JOIN employees e ON e.id = r.employee_id
     JOIN users u ON u.id = l.actor_id
     WHERE r.cycle_id = ?
     ORDER BY l.created_at DESC
     LIMIT 100`,
    [cycle_id],
  );

  return {
    cycle_id: Number(cycle_id),
    department_summaries: deptSummaries,
    records,
    anomaly_count: records.filter((r) => r.anomaly_flags.length > 0).length,
    hard_gate_count: records.filter((r) => r.hard_gate_capped_grade != null).length,
    calibration_logs: logs,
  };
};

export const calibrateRecord = async (user, recordId, { calibrated_score, reason } = {}) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc/Hội đồng hiệu chuẩn được phép hiệu chuẩn điểm", "FORBIDDEN");
  }
  const [[record]] = await db.query(
    `SELECT r.*, COALESCE(t.hard_gate_min_discipline, 75) AS hard_gate_min_discipline
     FROM evaluation_records r
     LEFT JOIN evaluation_templates t ON t.id = r.template_id
     WHERE r.id = ? LIMIT 1`,
    [recordId],
  );
  assertRecordMutable(record);

  const cleanReason = String(reason || "").trim();
  if (cleanReason.length < ANTI_GAMING_DEFAULTS.MIN_CALIBRATION_REASON_LEN) {
    throw httpError(
      400,
      `Lý do hiệu chuẩn điểm bắt buộc phải có ít nhất ${ANTI_GAMING_DEFAULTS.MIN_CALIBRATION_REASON_LEN} ký tự (hiện tại: ${cleanReason.length})`,
      "CALIBRATION_REASON_TOO_SHORT",
    );
  }

  const newScore = Number(calibrated_score);
  if (!Number.isFinite(newScore) || newScore < 0 || newScore > 100) {
    throw httpError(400, "Điểm hiệu chuẩn phải nằm trong khoảng 0 đến 100", "INVALID_SCORE");
  }

  const oldScore = record.calibrated_score != null ? Number(record.calibrated_score) : Number(record.raw_total_score);
  const oldGrade = record.final_grade || null;

  await db.query(
    `UPDATE evaluation_records
        SET calibrated_score = ?,
            status = CASE WHEN status <> 'FINALIZED' THEN 'IN_CALIBRATION' ELSE status END
      WHERE id = ?`,
    [round2(newScore), recordId],
  );

  // Tính lại hạng (vẫn tuân thủ Hard Gate không được phép phá trần kỷ luật!)
  const { outcome } = await syncRecordSystemData(recordId);

  const [logIns] = await db.query(
    `INSERT INTO evaluation_calibration_logs
       (record_id, actor_id, old_score, new_score, old_grade, new_grade, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [recordId, user.user_id, oldScore, round2(newScore), oldGrade, outcome.finalGrade, cleanReason],
  );

  if (record.department_id) {
    await recalculateDepartmentAnomalies(record.cycle_id, record.department_id);
  }

  return {
    calibration_log_id: logIns.insertId,
    record_id: Number(recordId),
    old_score: oldScore,
    new_score: round2(newScore),
    old_grade: oldGrade,
    new_grade: outcome.finalGrade,
    hard_gate_capped_grade: outcome.hardGateCappedGrade,
    reason: cleanReason,
  };
};

export const finalizeRecord = async (user, recordId) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc/Admin được phép chốt sổ phiếu đánh giá", "FORBIDDEN");
  }
  const [[record]] = await db.query("SELECT * FROM evaluation_records WHERE id = ? LIMIT 1", [recordId]);
  assertRecordMutable(record);

  await syncRecordSystemData(recordId);
  const detail = await getRecordDetail(user, recordId);

  const snapshot = {
    finalized_at: new Date().toISOString(),
    finalized_by: user.user_id,
    record: detail.record,
    items: detail.items,
    weights: detail.weights,
    calibration_logs: detail.calibration_logs,
  };

  await db.query(
    `UPDATE evaluation_records
        SET status = 'FINALIZED',
            finalized_at = NOW(),
            snapshot_json = ?,
            is_payout_locked = 1
      WHERE id = ?`,
    [JSON.stringify(snapshot), recordId],
  );

  return { record_id: Number(recordId), status: "FINALIZED", is_payout_locked: true };
};

export const finalizeCycle = async (user, cycleId) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc/Admin được phép chốt sổ toàn kỳ đánh giá", "FORBIDDEN");
  }
  const [[cycle]] = await db.query("SELECT * FROM evaluation_cycles WHERE id = ? LIMIT 1", [cycleId]);
  if (!cycle) throw httpError(404, "Không tìm thấy kỳ đánh giá", "CYCLE_NOT_FOUND");
  if (cycle.status === "FINALIZED") {
    throw httpError(409, "Kỳ đánh giá đã được chốt sổ trước đó", "CYCLE_FINALIZED");
  }

  const [records] = await db.query(
    "SELECT id FROM evaluation_records WHERE cycle_id = ? AND status <> 'FINALIZED'",
    [cycleId],
  );
  for (const r of records) {
    await finalizeRecord(user, r.id);
  }
  await db.query(
    "UPDATE evaluation_cycles SET status = 'FINALIZED', finalized_by = ?, finalized_at = NOW() WHERE id = ?",
    [user.user_id, cycleId],
  );
  return { cycle_id: Number(cycleId), status: "FINALIZED", finalized_count: records.length };
};

/* ============================================================================
 * 6. 360° FEEDBACK (TÁCH RỜI ĐIỂM THƯỞNG, ẨN DANH, CHỈ HIỆN KHI >= 4 LƯỢT)
 * ============================================================================ */

export const submit360Feedback = async (user, payload) => {
  const {
    cycle_id,
    target_employee_id,
    feedback_type = "PEER_RECOGNITION",
    reference_task_code = null,
    score = 85,
    comment = "",
  } = payload || {};

  if (!cycle_id || !target_employee_id) {
    throw httpError(400, "Thiếu cycle_id hoặc target_employee_id", "INVALID_INPUT");
  }
  if (!user?.employee_id) {
    throw httpError(400, "Tài khoản chưa gắn hồ sơ nhân viên", "MISSING_EMPLOYEE");
  }
  if (Number(user.employee_id) === Number(target_employee_id)) {
    throw httpError(400, "Không thể tự gửi phản hồi 360° cho chính mình", "SELF_360_FORBIDDEN");
  }
  if (feedback_type === "PEER_RECOGNITION" && !reference_task_code) {
    throw httpError(400, "Ghi nhận hỗ trợ đồng nghiệp cần đính kèm mã công việc (reference_task_code)", "TASK_CODE_REQUIRED");
  }

  await db.query(
    `INSERT INTO evaluation_360_feedback
       (cycle_id, target_employee_id, giver_employee_id, feedback_type, reference_task_code, score, comment)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       reference_task_code = VALUES(reference_task_code),
       score = VALUES(score),
       comment = VALUES(comment)`,
    [
      Number(cycle_id),
      Number(target_employee_id),
      Number(user.employee_id),
      feedback_type,
      reference_task_code,
      Number(score),
      comment,
    ],
  );

  return { success: true, cycle_id: Number(cycle_id), target_employee_id: Number(target_employee_id), feedback_type };
};

export const get360Summary = async (cycleId, targetEmployeeId) => {
  const [rows] = await db.query(
    `SELECT feedback_type, score, comment, reference_task_code, is_verified
     FROM evaluation_360_feedback
     WHERE cycle_id = ? AND target_employee_id = ?`,
    [cycleId, targetEmployeeId],
  );

  const totalCount = rows.length;
  const thresholdMet = totalCount >= ANTI_GAMING_DEFAULTS.MIN_360_REVIEWERS;

  if (!thresholdMet) {
    return {
      total_reviewers: totalCount,
      min_required: ANTI_GAMING_DEFAULTS.MIN_360_REVIEWERS,
      threshold_met: false,
      note: `Chỉ hiển thị tổng hợp 360° khi có tối thiểu ${ANTI_GAMING_DEFAULTS.MIN_360_REVIEWERS} người đánh giá (hiện có: ${totalCount}) để đảm bảo ẩn danh.`,
      by_type: {},
      anonymous_comments: [],
    };
  }

  const byType = {};
  for (const r of rows) {
    if (!byType[r.feedback_type]) byType[r.feedback_type] = { count: 0, sum: 0 };
    byType[r.feedback_type].count += 1;
    byType[r.feedback_type].sum += Number(r.score || 0);
  }
  const summaryByType = {};
  for (const [k, v] of Object.entries(byType)) {
    summaryByType[k] = { count: v.count, avg_score: round2(v.sum / v.count) };
  }

  return {
    total_reviewers: totalCount,
    min_required: ANTI_GAMING_DEFAULTS.MIN_360_REVIEWERS,
    threshold_met: true,
    overall_avg: round2(rows.reduce((s, r) => s + Number(r.score || 0), 0) / totalCount),
    by_type: summaryByType,
    // Tuyệt đối KHÔNG trả về giver_employee_id hay tên người đánh giá
    anonymous_comments: rows
      .filter((r) => r.comment && String(r.comment).trim())
      .map((r) => ({
        feedback_type: r.feedback_type,
        reference_task_code: r.reference_task_code || null,
        comment: r.comment,
      })),
  };
};

/* ============================================================================
 * 7. TÁCH BIỆT LUỒNG KHEN THƯỞNG (REWARDS) & THĂNG CHỨC (PROMOTION)
 * ============================================================================ */

export const getRewardProposals = async (cycleId) => {
  const [rows] = await db.query(
    `SELECT r.id AS record_id, r.employee_id, e.employee_code, e.full_name,
            d.name AS department_name, p.title AS position_title,
            r.raw_total_score, r.calibrated_score, r.final_grade,
            r.discipline_score, r.hard_gate_capped_grade, r.hard_gate_reason,
            r.status, r.is_payout_locked
     FROM evaluation_records r
     JOIN employees e ON e.id = r.employee_id
     LEFT JOIN departments d ON d.id = r.department_id
     LEFT JOIN positions p ON p.id = r.position_id
     WHERE r.cycle_id = ?
     ORDER BY COALESCE(r.calibrated_score, r.raw_total_score) DESC`,
    [cycleId],
  );

  return rows.map((r) => {
    const finalScore = Number(r.calibrated_score ?? r.raw_total_score ?? 0);
    const blockedByHardGate = r.hard_gate_capped_grade != null;
    const eligibleForExcellence = !blockedByHardGate && ["S", "A"].includes(r.final_grade);
    const suggestedTier = !eligibleForExcellence
      ? "KHONG_DE_XUAT"
      : r.final_grade === "S"
        ? "XUAT_SAC_BAC_1"
        : "XUAT_SAC_BAC_2";

    return {
      ...r,
      effective_score: finalScore,
      blocked_by_hard_gate: blockedByHardGate,
      eligible_for_reward: eligibleForExcellence,
      suggested_reward_tier: suggestedTier,
      reason: blockedByHardGate
        ? `Không đủ điều kiện do Hard Gate: ${r.hard_gate_reason}`
        : eligibleForExcellence
          ? `Đạt hạng ${r.final_grade} (${finalScore}đ), không vi phạm kỷ luật`
          : `Hạng ${r.final_grade || "chưa xếp"} chưa đạt ngưỡng khen thưởng xuất sắc (A/S)`,
    };
  });
};

export const getPromotionEligibility = async (cycleId) => {
  const [records] = await db.query(
    `SELECT r.id AS record_id, r.employee_id, e.employee_code, e.full_name,
            d.name AS department_name, p.id AS position_id, p.title AS position_title,
            r.final_grade, r.competency_score, r.discipline_score,
            r.hard_gate_capped_grade, r.hard_gate_reason, r.anomaly_flags
     FROM evaluation_records r
     JOIN employees e ON e.id = r.employee_id
     LEFT JOIN departments d ON d.id = r.department_id
     LEFT JOIN positions p ON p.id = r.position_id
     WHERE r.cycle_id = ?`,
    [cycleId],
  );

  const [historyRows] = await db.query(
    `SELECT r.employee_id, r.cycle_id, r.final_grade, c.end_date
     FROM evaluation_records r
     JOIN evaluation_cycles c ON c.id = r.cycle_id
     WHERE r.final_grade IS NOT NULL
     ORDER BY c.end_date DESC, r.cycle_id DESC`,
  );

  const historyByEmp = new Map();
  for (const h of historyRows) {
    if (!historyByEmp.has(h.employee_id)) historyByEmp.set(h.employee_id, []);
    historyByEmp.get(h.employee_id).push(h);
  }

  const [nominations] = await db.query(
    `SELECT * FROM promotion_nominations ORDER BY created_at DESC`,
  );
  const nomByEmp = new Map();
  for (const n of nominations) {
    if (!nomByEmp.has(n.employee_id)) nomByEmp.set(n.employee_id, n);
  }

  const results = [];
  for (const r of records) {
    const empHistory = historyByEmp.get(r.employee_id) || [];
    let consecutiveHigh = 0;
    for (const h of empHistory) {
      if (["S", "A"].includes(h.final_grade)) consecutiveHigh += 1;
      else break;
    }

    const flags = safeJsonParse(r.anomaly_flags, []) || [];
    const summary360 = await get360Summary(cycleId, r.employee_id);
    const leadership360 = summary360.threshold_met
      ? summary360.by_type?.LEADERSHIP_READINESS?.avg_score ?? summary360.overall_avg ?? null
      : null;

    const checks = {
      consecutive_high_ok: consecutiveHigh >= ANTI_GAMING_DEFAULTS.MIN_CONSECUTIVE_PROMO_PERIODS,
      competency_ok: Number(r.competency_score) >= ANTI_GAMING_DEFAULTS.MIN_PROMO_COMPETENCY_SCORE,
      no_hard_gate: r.hard_gate_capped_grade == null,
      no_anomaly_flags: flags.length === 0,
      leadership_360_ready:
        summary360.threshold_met &&
        Number(leadership360 ?? 0) >= ANTI_GAMING_DEFAULTS.MIN_360_LEADERSHIP_SCORE,
    };

    const eligibleSpecialist =
      checks.consecutive_high_ok &&
      checks.competency_ok &&
      checks.no_hard_gate &&
      checks.no_anomaly_flags;

    const eligibleManagement = eligibleSpecialist && checks.leadership_360_ready;

    results.push({
      employee_id: r.employee_id,
      employee_code: r.employee_code,
      full_name: r.full_name,
      department_name: r.department_name,
      current_position: r.position_title,
      current_grade: r.final_grade,
      competency_score: Number(r.competency_score),
      consecutive_high_periods: consecutiveHigh,
      anomaly_count: flags.length,
      hard_gate_capped_grade: r.hard_gate_capped_grade,
      feedback_360_summary: summary360,
      checks,
      eligible_for_promotion: eligibleSpecialist,
      eligible_for_management_promotion: eligibleManagement,
      nomination: nomByEmp.get(r.employee_id) || null,
    });
  }

  return results;
};

export const createPromotionNomination = async (user, payload) => {
  if (!isManagerOrAbove(user)) {
    throw httpError(403, "Không có quyền tạo đề xuất thăng chức", "FORBIDDEN");
  }
  const { employee_id, cycle_id = null, target_position, acting_start_date = null, acting_end_date = null, decision_note = null } = payload || {};
  if (!employee_id || !target_position) {
    throw httpError(400, "Thiếu employee_id hoặc target_position", "INVALID_INPUT");
  }

  const [[emp]] = await db.query("SELECT position_id FROM employees WHERE id = ? LIMIT 1", [employee_id]);
  const [hist] = await db.query(
    `SELECT r.final_grade FROM evaluation_records r
     JOIN evaluation_cycles c ON c.id = r.cycle_id
     WHERE r.employee_id = ? AND r.final_grade IS NOT NULL
     ORDER BY c.end_date DESC`,
    [employee_id],
  );
  let consecutive = 0;
  for (const h of hist) {
    if (["S", "A"].includes(h.final_grade)) consecutive += 1;
    else break;
  }

  const [ins] = await db.query(
    `INSERT INTO promotion_nominations
       (employee_id, cycle_id, current_position_id, target_position, consecutive_high_periods,
        acting_start_date, acting_end_date, status, decision_note, nominated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'ELIGIBLE', ?, ?)`,
    [
      Number(employee_id),
      cycle_id ? Number(cycle_id) : null,
      emp?.position_id || null,
      String(target_position).trim(),
      consecutive,
      acting_start_date || null,
      acting_end_date || null,
      decision_note,
      user.user_id || null,
    ],
  );
  return { id: ins.insertId, status: "ELIGIBLE", consecutive_high_periods: consecutive };
};

export const updatePromotionNomination = async (user, nominationId, payload) => {
  if (!isCalibrator(user)) {
    throw httpError(403, "Chỉ HR/Giám đốc được phép duyệt trạng thái thăng chức", "FORBIDDEN");
  }
  const { status, board_review_score = null, acting_start_date = null, acting_end_date = null, decision_note = null } = payload || {};
  await db.query(
    `UPDATE promotion_nominations
        SET status = COALESCE(?, status),
            board_review_score = COALESCE(?, board_review_score),
            acting_start_date = COALESCE(?, acting_start_date),
            acting_end_date = COALESCE(?, acting_end_date),
            decision_note = COALESCE(?, decision_note),
            decided_by = ?
      WHERE id = ?`,
    [status || null, board_review_score, acting_start_date, acting_end_date, decision_note, user.user_id, nominationId],
  );
  return { id: Number(nominationId), status };
};

/* ============================================================================
 * 8. PROJECTS & PROJECT TASKS (NGUỒN DỮ LIỆU CỨNG CHỐNG LÁCH)
 * ============================================================================ */

export const listProjectsWithTasks = async (user) => {
  const [projects] = await db.query(
    `SELECT p.*, d.name AS department_name, e.full_name AS owner_name
     FROM projects p
     LEFT JOIN departments d ON d.id = p.department_id
     LEFT JOIN employees e ON e.id = p.owner_id
     ORDER BY p.id DESC`,
  );
  const [tasks] = await db.query(
    `SELECT t.*, e.full_name AS assignee_name, e.employee_code AS assignee_code,
            v.full_name AS verifier_name
     FROM project_tasks t
     JOIN employees e ON e.id = t.assignee_id
     LEFT JOIN employees v ON v.id = t.verified_by
     ORDER BY t.id DESC`,
  );
  const byProj = new Map();
  for (const t of tasks) {
    if (!byProj.has(t.project_id)) byProj.set(t.project_id, []);
    byProj.get(t.project_id).push(t);
  }
  return projects.map((p) => ({ ...p, tasks: byProj.get(p.id) || [] }));
};

export const createProjectTask = async (user, payload) => {
  if (!isManagerOrAbove(user)) {
    throw httpError(403, "Chỉ Quản lý/HR được phép giao task dự án", "FORBIDDEN");
  }
  const { project_id, task_code, title, assignee_id, difficulty_points = 3, original_due_date, description = null } = payload || {};
  if (!project_id || !task_code || !title || !assignee_id || !original_due_date) {
    throw httpError(400, "Thiếu thông tin bắt buộc của task dự án", "INVALID_INPUT");
  }
  if (![1, 2, 3, 5, 8].includes(Number(difficulty_points))) {
    throw httpError(400, "difficulty_points phải thuộc tập Fibonacci [1, 2, 3, 5, 8]", "INVALID_DIFFICULTY");
  }
  const [ins] = await db.query(
    `INSERT INTO project_tasks
       (project_id, task_code, title, description, assignee_id, difficulty_points, original_due_date, current_due_date, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'TODO')`,
    [
      Number(project_id),
      String(task_code).trim().toUpperCase(),
      String(title).trim(),
      description,
      Number(assignee_id),
      Number(difficulty_points),
      original_due_date,
      original_due_date,
    ],
  );
  return { id: ins.insertId };
};

export const verifyProjectTask = async (user, taskId, { rework_increment = 0, status = "VERIFIED_DONE" } = {}) => {
  if (!isManagerOrAbove(user)) {
    throw httpError(403, "Chỉ Quản lý/Tech Lead được phép nghiệm thu (VERIFIED_DONE) task", "FORBIDDEN");
  }
  await db.query(
    `UPDATE project_tasks
        SET status = ?,
            rework_count = rework_count + ?,
            verified_by = CASE WHEN ? = 'VERIFIED_DONE' THEN ? ELSE verified_by END,
            verified_at = CASE WHEN ? = 'VERIFIED_DONE' THEN NOW() ELSE verified_at END
      WHERE id = ?`,
    [status, Number(rework_increment || 0), status, user.employee_id || null, status, taskId],
  );
  return { id: Number(taskId), status };
};
