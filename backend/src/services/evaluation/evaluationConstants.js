export const PILLAR_TYPES = [
  "BAU",
  "PROJECT_OKR",
  "BUSINESS_OUTPUT",
  "DISCIPLINE",
  "COMPETENCY",
];

export const PILLAR_LABELS = {
  BAU: "Công việc vận hành (BAU)",
  PROJECT_OKR: "Dự án & Mục tiêu (OKR)",
  BUSINESS_OUTPUT: "Doanh số / Đầu ra cứng",
  DISCIPLINE: "Kỷ luật & Chuyên cần (Hệ thống)",
  COMPETENCY: "Năng lực cốt lõi (BARS) & Sáng kiến",
};

export const GRADE_RANK = {
  S: 5,
  A: 4,
  B: 3,
  C: 2,
  D: 1,
};

export const CYCLE_STATUS_ORDER = [
  "DRAFT",
  "GOAL_LOCKED",
  "REVIEWING",
  "CALIBRATION",
  "FINALIZED",
];

export const ANTI_GAMING_DEFAULTS = {
  HARD_GATE_MIN_DISCIPLINE: 75,
  EVIDENCE_SCORE_THRESHOLD: 85,
  DEPT_INFLATION_GAP: 15,
  REWORK_ANOMALY_RATE: 0.25,
  LOW_DIFFICULTY_WEIGHT: 0.85,
  SCORE_DIVERGENCE_THRESHOLD: 25,
  MIN_CALIBRATION_REASON_LEN: 50,
  MIN_360_REVIEWERS: 4,
  MIN_CONSECUTIVE_PROMO_PERIODS: 2,
  MIN_PROMO_COMPETENCY_SCORE: 80,
  MIN_360_LEADERSHIP_SCORE: 80,
};

export const CALIBRATION_ROLES = new Set(["HR_ADMIN", "DIRECTOR", "SUPER_ADMIN"]);
export const MANAGER_ROLES = new Set(["MANAGER", "HR_ADMIN", "DIRECTOR", "SUPER_ADMIN"]);

export const httpError = (status, message, code = "EVALUATION_ERROR", details = null) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  if (details) err.details = details;
  return err;
};

export const scoreToGrade = (score) => {
  const value = Number(score ?? 0);
  if (value >= 90) return "S";
  if (value >= 80) return "A";
  if (value >= 70) return "B";
  if (value >= 60) return "C";
  return "D";
};

export const capGrade = (grade, maxGrade) => {
  if (!grade || !maxGrade) return grade;
  return (GRADE_RANK[grade] || 0) > (GRADE_RANK[maxGrade] || 0) ? maxGrade : grade;
};

export const round2 = (num) => Math.round((Number(num) + Number.EPSILON) * 100) / 100;

export const safeJsonParse = (value, fallback = null) => {
  if (value == null || value === "") return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};
