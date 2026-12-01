import { round2 } from "./evaluationConstants.js";

const SEVERE_KEYWORDS = ["NẶNG", "CẢNH CÁO", "SA THẢI", "KÉO DÀI", "CÁCH CHỨC", "HẠ BẬC", "NGHIÊM TRỌNG"];

const isSevereDisciplineRecord = (row) => {
  const text = `${row.title || ""} ${row.reason || ""}`.toUpperCase();
  if (SEVERE_KEYWORDS.some((kw) => text.includes(kw))) return true;
  if (Number(row.amount || 0) >= 1000000) return true;
  return false;
};

/**
 * Kéo dữ liệu cứng (READ-ONLY) từ attendances, monthly_timesheets,
 * attendance_late_explanations và rewards_disciplines trong khoảng kỳ đánh giá.
 */
export const pullDisciplineMetrics = async (executor, employeeId, startDate, endDate) => {
  const startMonth = String(startDate).slice(0, 7);
  const endMonth = String(endDate).slice(0, 7);

  const [
    [attRows],
    [timesheetRows],
    [disciplineRows],
    [lateEscRows],
  ] = await Promise.all([
    executor.query(
      `SELECT
         SUM(CASE WHEN late_minutes > 0 THEN 1 ELSE 0 END) AS late_days,
         COALESCE(SUM(late_minutes), 0) AS total_late_minutes,
         SUM(CASE WHEN status = 'ABSENT' THEN 1 ELSE 0 END) AS absent_days,
         COALESCE(SUM(penalty_amount), 0) AS total_penalty_amount
       FROM attendances
       WHERE employee_id = ?
         AND work_date BETWEEN ? AND ?`,
      [employeeId, startDate, endDate],
    ),
    executor.query(
      `SELECT
         COALESCE(SUM(late_count), 0) AS ts_late_count,
         COALESCE(SUM(unpaid_leave_days), 0) AS unpaid_leave_days,
         COALESCE(SUM(total_late_penalty), 0) AS ts_late_penalty
       FROM monthly_timesheets
       WHERE employee_id = ?
         AND month_year BETWEEN ? AND ?`,
      [employeeId, startMonth, endMonth],
    ),
    executor.query(
      `SELECT id, decision_code, title, reason, amount, decision_date, applied_month, status
       FROM rewards_disciplines
       WHERE employee_id = ?
         AND UPPER(COALESCE(record_type, '')) = 'DISCIPLINE'
         AND UPPER(COALESCE(status, 'APPROVED')) NOT IN ('CANCELLED', 'REJECTED', 'VOID')
         AND (
           (decision_date IS NOT NULL AND decision_date BETWEEN ? AND ?)
           OR (applied_month IS NOT NULL AND applied_month BETWEEN ? AND ?)
         )`,
      [employeeId, startDate, endDate, startMonth, endMonth],
    ),
    executor.query(
      `SELECT
         SUM(CASE WHEN escalation_level = 'LEVEL_3_DISCIPLINARY' THEN 1 ELSE 0 END) AS level3_count,
         SUM(CASE WHEN submission_status = 'OVERDUE' THEN 1 ELSE 0 END) AS overdue_count
       FROM attendance_late_explanations
       WHERE employee_id = ?
         AND work_date BETWEEN ? AND ?`,
      [employeeId, startDate, endDate],
    ),
  ]);

  const att = attRows[0] || {};
  const ts = timesheetRows[0] || {};
  const esc = lateEscRows[0] || {};

  const lateCount = Math.max(Number(att.late_days || 0), Number(ts.ts_late_count || 0));
  const totalLateMinutes = Number(att.total_late_minutes || 0);
  const absentDays = Number(att.absent_days || 0);
  const unpaidLeaveDays = Number(ts.unpaid_leave_days || 0);
  const level3Escalations = Number(esc.level3_count || 0);
  const overdueExplanations = Number(esc.overdue_count || 0);

  let minorDisciplineCount = 0;
  let severeDisciplineCount = 0;
  for (const row of disciplineRows) {
    if (isSevereDisciplineRecord(row)) severeDisciplineCount += 1;
    else minorDisciplineCount += 1;
  }

  // Công thức tính điểm Kỷ luật & Chuyên cần tự động (thang 100)
  const deduction =
    lateCount * 3 +
    absentDays * 10 +
    overdueExplanations * 4 +
    level3Escalations * 15 +
    minorDisciplineCount * 15 +
    severeDisciplineCount * 35;

  const score = round2(Math.max(0, Math.min(100, 100 - deduction)));
  const hasSevereDiscipline = severeDisciplineCount > 0 || level3Escalations > 0;

  return {
    score,
    lateCount,
    totalLateMinutes,
    absentDays,
    unpaidLeaveDays,
    overdueExplanations,
    level3Escalations,
    minorDisciplineCount,
    severeDisciplineCount,
    hasSevereDiscipline,
    disciplineRecords: disciplineRows.map((r) => ({
      id: r.id,
      decision_code: r.decision_code,
      title: r.title,
      amount: Number(r.amount || 0),
      decision_date: r.decision_date,
      is_severe: isSevereDisciplineRecord(r),
    })),
  };
};

/**
 * Kéo dữ liệu cứng (READ-ONLY) từ project_tasks:
 * CHỈ tính task ở trạng thái VERIFIED_DONE.
 * So sánh tỷ lệ đúng hạn với original_due_date (chống lách tự gia hạn current_due_date).
 */
export const pullProjectMetrics = async (executor, employeeId, startDate, endDate) => {
  const [rows] = await executor.query(
    `SELECT id, task_code, title, difficulty_points,
            DATE_FORMAT(original_due_date, '%Y-%m-%d') AS original_due_date,
            DATE_FORMAT(current_due_date, '%Y-%m-%d') AS current_due_date,
            rework_count, status, verified_by,
            DATE_FORMAT(verified_at, '%Y-%m-%d') AS verified_date
     FROM project_tasks
     WHERE assignee_id = ?
       AND status = 'VERIFIED_DONE'
       AND (
         (verified_at IS NOT NULL AND DATE(verified_at) BETWEEN ? AND ?)
         OR (verified_at IS NULL AND original_due_date BETWEEN ? AND ?)
       )`,
    [employeeId, startDate, endDate, startDate, endDate],
  );

  const verifiedCount = rows.length;
  if (verifiedCount === 0) {
    return {
      verifiedCount: 0,
      totalDifficultyPoints: 0,
      onTimeCount: 0,
      onTimeRate: 0,
      reworkTaskCount: 0,
      totalReworkCount: 0,
      reworkRate: 0,
      highDifficultyCount: 0,
      highDifficultyShare: 0,
      deadlineExtendedCount: 0,
      systemSuggestedScore: null,
    };
  }

  let totalDifficultyPoints = 0;
  let onTimeCount = 0;
  let reworkTaskCount = 0;
  let totalReworkCount = 0;
  let highDifficultyCount = 0;
  let deadlineExtendedCount = 0;

  for (const t of rows) {
    const pts = Number(t.difficulty_points || 1);
    totalDifficultyPoints += pts;
    if (pts >= 5) highDifficultyCount += 1;
    if (t.verified_date && t.original_due_date && t.verified_date <= t.original_due_date) {
      onTimeCount += 1;
    }
    if (t.current_due_date && t.original_due_date && t.current_due_date > t.original_due_date) {
      deadlineExtendedCount += 1;
    }
    const rw = Number(t.rework_count || 0);
    if (rw > 0) {
      reworkTaskCount += 1;
      totalReworkCount += rw;
    }
  }

  const onTimeRate = round2(onTimeCount / verifiedCount);
  const reworkRate = round2(reworkTaskCount / verifiedCount);
  const highDifficultyShare = round2(highDifficultyCount / verifiedCount);

  // Điểm tham chiếu hệ thống (0-100): 50% đúng hạn gốc + 30% chất lượng ít rework + 20% tỷ trọng task khó
  const systemSuggestedScore = round2(
    Math.max(
      0,
      Math.min(
        100,
        onTimeRate * 50 + (1 - reworkRate) * 30 + Math.min(1, highDifficultyShare * 2) * 20,
      ),
    ),
  );

  return {
    verifiedCount,
    totalDifficultyPoints,
    onTimeCount,
    onTimeRate,
    reworkTaskCount,
    totalReworkCount,
    reworkRate,
    highDifficultyCount,
    highDifficultyShare,
    deadlineExtendedCount,
    systemSuggestedScore,
  };
};
