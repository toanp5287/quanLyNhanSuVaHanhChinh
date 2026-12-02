import {
  ANTI_GAMING_DEFAULTS,
  CALIBRATION_ROLES,
  PILLAR_TYPES,
  capGrade,
  httpError,
  round2,
  safeJsonParse,
  scoreToGrade,
} from "./evaluationConstants.js";

/**
 * 1. Ràng buộc tổng trọng số 5 trụ cột = 100%
 */
export const validateTemplateWeights = (weights) => {
  if (!Array.isArray(weights) || weights.length === 0) {
    throw httpError(400, "Phải cấu hình trọng số cho đủ 5 trụ cột đánh giá", "INVALID_WEIGHTS");
  }
  const map = new Map();
  let sum = 0;
  for (const w of weights) {
    const pillar = String(w.pillar_type || "").trim().toUpperCase();
    if (!PILLAR_TYPES.includes(pillar)) {
      throw httpError(400, `Trụ cột không hợp lệ: ${pillar}`, "INVALID_PILLAR");
    }
    if (map.has(pillar)) {
      throw httpError(400, `Trùng lặp trụ cột: ${pillar}`, "DUPLICATE_PILLAR");
    }
    const pct = Number(w.weight_percent);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw httpError(400, `Trọng số trụ cột ${pillar} phải từ 0 đến 100`, "INVALID_WEIGHT_RANGE");
    }
    map.set(pillar, pct);
    sum += pct;
  }

  for (const p of PILLAR_TYPES) {
    if (!map.has(p)) {
      throw httpError(400, `Thiếu cấu hình trọng số cho trụ cột ${p}`, "MISSING_PILLAR");
    }
  }

  if (Math.abs(round2(sum) - 100) > 0.01) {
    throw httpError(
      400,
      `Tổng trọng số 5 trụ cột phải bằng 100% (hiện tại: ${round2(sum)}%)`,
      "WEIGHT_SUM_NOT_100",
    );
  }
  return map;
};

/**
 * 2. Evidence Guard: Điểm >= ngưỡng (mặc định 85) BẮT BUỘC có ít nhất 1 link bằng chứng hợp lệ
 */
export const validateEvidenceGuard = (
  items,
  scoreField = "self_score",
  threshold = ANTI_GAMING_DEFAULTS.EVIDENCE_SCORE_THRESHOLD,
) => {
  const violations = [];
  for (const item of items) {
    if (Number(item.is_system_pulled) === 1) continue;
    const rawScore = item[scoreField];
    if (rawScore == null || rawScore === "") continue;
    const score = Number(rawScore);
    if (!Number.isFinite(score) || score < 0 || score > 100) {
      throw httpError(400, `Điểm đầu mục "${item.title || item.id}" phải từ 0 đến 100`, "INVALID_SCORE");
    }
    const evidence = Array.isArray(item.evidence_urls)
      ? item.evidence_urls
      : safeJsonParse(item.evidence_urls, []);
    const validUrls = (Array.isArray(evidence) ? evidence : [])
      .map((u) => String(u || "").trim())
      .filter(Boolean);

    if (score >= threshold && validUrls.length === 0) {
      violations.push({
        item_id: item.id || null,
        title: item.title || "(Đầu mục chưa đặt tên)",
        score,
        threshold,
      });
    }
  }

  if (violations.length > 0) {
    throw httpError(
      400,
      `Điểm từ ${threshold} trở lên bắt buộc phải đính kèm bằng chứng (evidence_urls). Vi phạm tại: ${violations.map((v) => v.title).join(", ")}`,
      "EVIDENCE_REQUIRED",
      { violations },
    );
  }
};

/**
 * 3. Chống sửa phiếu đã FINALIZED hoặc is_payout_locked
 */
export const assertRecordMutable = (record) => {
  if (!record) {
    throw httpError(404, "Không tìm thấy phiếu đánh giá", "RECORD_NOT_FOUND");
  }
  if (record.status === "FINALIZED" || Number(record.is_payout_locked) === 1) {
    throw httpError(
      409,
      "Phiếu đánh giá đã chốt sổ (FINALIZED) hoặc đã khóa đẩy thưởng, không thể chỉnh sửa",
      "RECORD_IMMUTABLE",
    );
  }
};

/**
 * 4. Chống sửa dữ liệu kéo tự động từ hệ thống (is_system_pulled = 1)
 */
export const assertNoSystemPulledTampering = (existingItemsMap, incomingItems) => {
  for (const incoming of incomingItems) {
    const id = Number(incoming.id);
    if (!id) continue;
    const existing = existingItemsMap.get(id);
    if (existing && Number(existing.is_system_pulled) === 1) {
      throw httpError(
        400,
        `Không được phép chỉnh sửa mục dữ liệu tự động từ hệ thống: "${existing.title}"`,
        "SYSTEM_PULLED_READONLY",
      );
    }
  }
};

/**
 * 5. Blind Review: Ẩn self_score của nhân viên & dữ liệu 360° khỏi Manager trước khi nộp MANAGER_DRAFT
 */
export const applyBlindReviewMask = ({ record, items, feedback360, viewer }) => {
  const roleId = String(viewer?.role_id || "").toUpperCase();
  const isOwner = Number(viewer?.employee_id) === Number(record.employee_id);
  const isCalibrator = CALIBRATION_ROLES.has(roleId);
  const managerHasSubmitted = ["MANAGER_DRAFT", "IN_CALIBRATION", "FINALIZED"].includes(
    record.status,
  );

  // Manager (không phải chủ phiếu, không phải HR/Director hiệu chuẩn) xem trước khi nộp MANAGER_DRAFT => BLIND MODE
  const shouldBlind = !isOwner && !isCalibrator && !managerHasSubmitted;

  if (!shouldBlind) {
    return {
      blind_review_active: false,
      record,
      items,
      feedback360,
    };
  }

  return {
    blind_review_active: true,
    record: {
      ...record,
      self_total_score: null,
      self_summary: null,
    },
    items: items.map((item) => ({
      ...item,
      self_score: null,
      self_comment: null,
    })),
    feedback360: {
      hidden: true,
      reason: "Dữ liệu tự đánh giá và 360° được ẩn cho đến khi Quản lý nộp xong bản chấm nháp (Blind Review).",
    },
  };
};

/**
 * 6. Tính điểm 5 trụ cột, tổng điểm, Hard Knock-out Gate và Cờ cảnh báo bất thường (Anomaly Flags)
 */
export const computeEvaluationOutcome = ({
  weightsMap,
  items,
  disciplineMetrics,
  projectMetrics,
  hardGateMinDiscipline = ANTI_GAMING_DEFAULTS.HARD_GATE_MIN_DISCIPLINE,
  calibratedScoreOverride = null,
  deptKpiAchieved = null,
  deptAvgScore = null,
}) => {
  const byPillar = {
    BAU: [],
    PROJECT_OKR: [],
    BUSINESS_OUTPUT: [],
    DISCIPLINE: [],
    COMPETENCY: [],
  };

  for (const item of items) {
    if (byPillar[item.pillar_type]) byPillar[item.pillar_type].push(item);
  }

  const calcPillarAvg = (pillarItems, field) => {
    const scored = pillarItems.filter((i) => i[field] != null && i[field] !== "");
    if (scored.length === 0) return 0;
    let weightedSum = 0;
    let totalWeight = 0;
    for (const item of scored) {
      const dw = Math.max(0.7, Math.min(1.2, Number(item.difficulty_weight || 1)));
      weightedSum += Number(item[field]) * dw;
      totalWeight += dw;
    }
    return totalWeight > 0 ? round2(weightedSum / totalWeight) : 0;
  };

  const disciplineScore = round2(Number(disciplineMetrics?.score ?? 100));

  const computeTotalForField = (field) => {
    const pillarScores = {
      BAU: calcPillarAvg(byPillar.BAU, field),
      PROJECT_OKR: calcPillarAvg(byPillar.PROJECT_OKR, field),
      BUSINESS_OUTPUT: calcPillarAvg(byPillar.BUSINESS_OUTPUT, field),
      DISCIPLINE: disciplineScore,
      COMPETENCY: calcPillarAvg(byPillar.COMPETENCY, field),
    };
    let total = 0;
    for (const p of PILLAR_TYPES) {
      const w = Number(weightsMap.get(p) ?? 0);
      total += (pillarScores[p] * w) / 100;
    }
    return { pillarScores, total: round2(total) };
  };

  const selfCalc = computeTotalForField("self_score");
  const managerCalc = computeTotalForField("manager_score");

  const hasManagerScores = items.some(
    (i) => Number(i.is_system_pulled) !== 1 && i.manager_score != null,
  );
  const activePillarScores = hasManagerScores ? managerCalc.pillarScores : selfCalc.pillarScores;
  const rawTotalScore = hasManagerScores ? managerCalc.total : selfCalc.total;
  const effectiveScore =
    calibratedScoreOverride != null ? round2(Number(calibratedScoreOverride)) : rawTotalScore;

  // Hard Knock-out Gates
  let hardGateCappedGrade = null;
  const hardGateReasons = [];
  if (disciplineScore < hardGateMinDiscipline) {
    hardGateCappedGrade = "B";
    hardGateReasons.push(
      `Điểm Kỷ luật & Chuyên cần (${disciplineScore}) dưới ngưỡng tối thiểu (${hardGateMinDiscipline})`,
    );
  }
  if (disciplineMetrics?.hasSevereDiscipline) {
    hardGateCappedGrade = "B";
    hardGateReasons.push("Có biên bản kỷ luật nặng hoặc vi phạm đi muộn cấp độ 3 trong kỳ");
  }

  const uncappedGrade = scoreToGrade(effectiveScore);
  const finalGrade = capGrade(uncappedGrade, hardGateCappedGrade);

  // Anomaly Flags (Chống lạm phát điểm KHÔNG ép zero-sum quota)
  const anomalyFlags = [];

  if (
    deptKpiAchieved != null &&
    deptAvgScore != null &&
    Number(deptAvgScore) - Number(deptKpiAchieved) > ANTI_GAMING_DEFAULTS.DEPT_INFLATION_GAP
  ) {
    anomalyFlags.push({
      code: "DEPT_SCORE_INFLATION",
      severity: "HIGH",
      message: `Điểm TB phòng (${round2(deptAvgScore)}) cao hơn tỷ lệ hoàn thành KPI phòng (${round2(deptKpiAchieved)}%) vượt quá ${ANTI_GAMING_DEFAULTS.DEPT_INFLATION_GAP} điểm`,
    });
  }

  if (["S", "A"].includes(uncappedGrade) && projectMetrics && projectMetrics.verifiedCount > 0) {
    if (projectMetrics.reworkRate > ANTI_GAMING_DEFAULTS.REWORK_ANOMALY_RATE) {
      anomalyFlags.push({
        code: "HIGH_GRADE_HIGH_REWORK",
        severity: "HIGH",
        message: `Đạt loại ${uncappedGrade} nhưng tỷ lệ làm lại (rework) dự án là ${round2(projectMetrics.reworkRate * 100)}% (> 25%)`,
      });
    }
    if (projectMetrics.highDifficultyCount === 0) {
      anomalyFlags.push({
        code: "HIGH_GRADE_NO_HIGH_DIFFICULTY",
        severity: "MEDIUM",
        message: `Đạt loại ${uncappedGrade} nhưng chưa có task dự án độ khó cao (difficulty_points >= 5)`,
      });
    }
  }

  const lowDifficultyItems = items.filter(
    (i) =>
      Number(i.is_system_pulled) !== 1 &&
      Number(i.difficulty_weight || 1) < ANTI_GAMING_DEFAULTS.LOW_DIFFICULTY_WEIGHT,
  );
  if (lowDifficultyItems.length > 0) {
    anomalyFlags.push({
      code: "LOW_DIFFICULTY_GOAL",
      severity: "MEDIUM",
      message: `Có ${lowDifficultyItems.length} mục tiêu bị hạ chuẩn độ khó (difficulty_weight < 0.85)`,
    });
  }

  if (
    hasManagerScores &&
    selfCalc.total > 0 &&
    Math.abs(managerCalc.total - selfCalc.total) > ANTI_GAMING_DEFAULTS.SCORE_DIVERGENCE_THRESHOLD
  ) {
    anomalyFlags.push({
      code: "SELF_MANAGER_DIVERGENCE",
      severity: "MEDIUM",
      message: `Điểm quản lý chấm (${managerCalc.total}) lệch điểm tự chấm (${selfCalc.total}) quá ${ANTI_GAMING_DEFAULTS.SCORE_DIVERGENCE_THRESHOLD} điểm`,
    });
  }

  if (
    hasManagerScores &&
    projectMetrics?.systemSuggestedScore != null &&
    Math.abs(managerCalc.pillarScores.PROJECT_OKR - projectMetrics.systemSuggestedScore) >
      ANTI_GAMING_DEFAULTS.SCORE_DIVERGENCE_THRESHOLD
  ) {
    anomalyFlags.push({
      code: "PROJECT_SYSTEM_DIVERGENCE",
      severity: "HIGH",
      message: `Điểm dự án sếp chấm (${managerCalc.pillarScores.PROJECT_OKR}) lệch dữ liệu task hệ thống (${projectMetrics.systemSuggestedScore}) quá 25 điểm`,
    });
  }

  return {
    pillarScores: activePillarScores,
    selfTotalScore: selfCalc.total,
    managerTotalScore: hasManagerScores ? managerCalc.total : null,
    rawTotalScore,
    effectiveScore,
    uncappedGrade,
    hardGateCappedGrade,
    hardGateReason: hardGateReasons.length ? hardGateReasons.join("; ") : null,
    finalGrade,
    anomalyFlags,
  };
};
