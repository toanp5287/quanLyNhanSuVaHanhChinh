import { db } from "../../config/database.js";

const EVENT_TYPE_LABELS = {
  JOINED: "Gia nhập công ty",
  CONTRACT_SIGNED: "Ký hợp đồng lao động",
  TRANSFER: "Điều chuyển công tác",
  PROMOTION: "Thăng chức / Bổ nhiệm",
  REWARD: "Khen thưởng",
  DISCIPLINE: "Kỷ luật",
};

const ROLE_CODE_LABELS = {
  PROJECT_LEAD: "Trưởng dự án",
  MAIN_OWNER: "Phụ trách chính",
  MEMBER: "Thành viên",
  SUPPORT: "Hỗ trợ",
};

const CONTRACT_TYPE_LABELS = {
  INTERNSHIP: "Hợp đồng thực tập",
  PROBATION: "Hợp đồng thử việc",
  FIXED_TERM: "Hợp đồng xác định thời hạn",
  FIXED_TERM_1Y: "Hợp đồng xác định thời hạn (12 tháng)",
  FIXED_TERM_2Y: "Hợp đồng xác định thời hạn (24 tháng)",
  FIXED_TERM_3Y: "Hợp đồng xác định thời hạn (36 tháng)",
  INDEFINITE: "Hợp đồng không xác định thời hạn",
  FREELANCE: "Hợp đồng cộng tác viên / thời vụ",
};

const round2 = (num) => Math.round((Number(num) || 0) * 100) / 100;

export const computeRatingGrade = (totalScore) => {
  const score = Number(totalScore);
  if (!Number.isFinite(score)) return null;
  if (score >= 3.5) return "Đạt chuẩn tái ký";
  if (score >= 2.5) return "Cần xem xét / Gia hạn kèm mục tiêu";
  return "Không đạt chuẩn";
};

export const computeDeadlineStatusAndOverdue = ({
  deadlineDate,
  actualCompletedDate,
  progressPercent = 0,
}) => {
  const deadlineStr = String(deadlineDate || "").slice(0, 10);
  const actualStr = String(actualCompletedDate || "").slice(0, 10);
  const progress = Math.max(0, Math.min(100, Number(progressPercent) || 0));

  const parseUtcDate = (iso) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };

  const deadlineMs = parseUtcDate(deadlineStr);
  const actualMs = parseUtcDate(actualStr);
  const today = new Date();
  const todayMs = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  );

  if (!deadlineMs) {
    return { deadline_status: "IN_PROGRESS", overdue_days: 0 };
  }

  if (actualMs) {
    const diffDays = Math.round((actualMs - deadlineMs) / 86400000);
    if (diffDays < 0) {
      return { deadline_status: "EARLY", overdue_days: 0 };
    }
    if (diffDays === 0) {
      return { deadline_status: "ON_TIME", overdue_days: 0 };
    }
    return { deadline_status: "OVERDUE", overdue_days: diffDays };
  }

  if (progress >= 100) {
    const diffDays = Math.round((todayMs - deadlineMs) / 86400000);
    if (diffDays < 0) return { deadline_status: "EARLY", overdue_days: 0 };
    if (diffDays === 0) return { deadline_status: "ON_TIME", overdue_days: 0 };
    return { deadline_status: "OVERDUE", overdue_days: diffDays };
  }

  if (todayMs > deadlineMs) {
    const diffDays = Math.round((todayMs - deadlineMs) / 86400000);
    return { deadline_status: "OVERDUE", overdue_days: diffDays };
  }

  return { deadline_status: "IN_PROGRESS", overdue_days: 0 };
};

export const fetchEmployeeWorkHistory = async (
  connection = db,
  employeeId,
) => {
  const [whRows] = await connection.query(
    `SELECT wh.id,
            wh.decision_code,
            COALESCE(wh.event_type, wh.action_type, 'TRANSFER') AS event_type,
            DATE_FORMAT(COALESCE(wh.start_date, wh.effective_date), '%Y-%m-%d') AS start_date,
            DATE_FORMAT(wh.end_date, '%Y-%m-%d') AS end_date,
            COALESCE(wh.department_name, td.name, fd.name) AS department_name,
            COALESCE(wh.position_title, tp.title, fp.title) AS position_title,
            wh.note,
            DATE_FORMAT(wh.created_at, '%Y-%m-%d %H:%i') AS created_at
       FROM work_histories wh
       LEFT JOIN departments td ON td.id = wh.to_department_id
       LEFT JOIN departments fd ON fd.id = wh.from_department_id
       LEFT JOIN positions tp ON tp.id = wh.to_position_id
       LEFT JOIN positions fp ON fp.id = wh.from_position_id
      WHERE wh.employee_id = ?
      ORDER BY COALESCE(wh.start_date, wh.effective_date) DESC, wh.id DESC`,
    [employeeId],
  );

  const [contractRows] = await connection.query(
    `SELECT c.id,
            c.contract_code,
            c.contract_type,
            DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
            c.status,
            c.signed_salary,
            d.name AS department_name,
            p.title AS position_title
       FROM contracts c
       LEFT JOIN employees e ON e.id = c.employee_id
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN positions p ON p.id = e.position_id
      WHERE c.employee_id = ?
      ORDER BY c.start_date DESC, c.id DESC`,
    [employeeId],
  );

  let rewardsRows = [];
  try {
    const [rdRows] = await connection.query(
      `SELECT id,
              decision_code,
              record_type,
              title,
              reason,
              DATE_FORMAT(decision_date, '%Y-%m-%d') AS decision_date
         FROM rewards_disciplines
        WHERE employee_id = ?
          AND COALESCE(status, 'APPROVED') <> 'REJECTED'
        ORDER BY decision_date DESC, id DESC
        LIMIT 20`,
      [employeeId],
    );
    rewardsRows = rdRows;
  } catch {
    rewardsRows = [];
  }

  const timeline = [
    ...whRows.map((row) => {
      const evType = String(row.event_type || "TRANSFER").toUpperCase();
      return {
        source: "WORK_HISTORY",
        id: Number(row.id),
        event_type: evType,
        event_label: EVENT_TYPE_LABELS[evType] || evType,
        start_date: row.start_date || null,
        end_date: row.end_date || null,
        department_name: row.department_name || null,
        position_title: row.position_title || null,
        note: row.note || null,
        decision_code: row.decision_code || null,
      };
    }),
    ...contractRows.map((c) => ({
      source: "CONTRACT",
      id: Number(c.id),
      event_type: "CONTRACT_SIGNED",
      event_label: `Hợp đồng: ${CONTRACT_TYPE_LABELS[c.contract_type] || c.contract_type || "Lao động"}`,
      start_date: c.start_date || null,
      end_date: c.end_date || null,
      department_name: c.department_name || null,
      position_title: c.position_title || null,
      note: `Mã HĐ: ${c.contract_code || "-"} · Trạng thái: ${c.status || "-"}`,
      contract_code: c.contract_code || null,
      contract_type: c.contract_type || null,
      contract_status: c.status || null,
    })),
    ...rewardsRows.map((rd) => {
      const isDiscipline = String(rd.record_type || "").toUpperCase().includes("DISCIPLINE");
      const evType = isDiscipline ? "DISCIPLINE" : "REWARD";
      return {
        source: "REWARDS_DISCIPLINES",
        id: Number(rd.id),
        event_type: evType,
        event_label: isDiscipline ? "Kỷ luật" : "Khen thưởng",
        start_date: rd.decision_date || null,
        end_date: null,
        department_name: null,
        position_title: null,
        note: [rd.title, rd.reason].filter(Boolean).join(" — ") || null,
        decision_code: rd.decision_code || null,
      };
    }),
  ].sort((a, b) => String(b.start_date || "").localeCompare(String(a.start_date || "")));

  return {
    timeline,
    contracts_history: contractRows.map((c) => ({
      id: Number(c.id),
      contract_code: c.contract_code,
      contract_type: c.contract_type,
      contract_type_label: CONTRACT_TYPE_LABELS[c.contract_type] || c.contract_type,
      start_date: c.start_date,
      end_date: c.end_date,
      status: c.status,
    })),
    work_history_records: whRows,
  };
};

export const fetchAttendanceStatsForContract = async (
  connection = db,
  employeeId,
  contractStartDate,
  contractEndDate,
) => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const startDate =
    contractStartDate && /^\d{4}-\d{2}-\d{2}$/.test(String(contractStartDate).slice(0, 10))
      ? String(contractStartDate).slice(0, 10)
      : (() => {
          const d = new Date();
          d.setFullYear(d.getFullYear() - 1);
          return d.toISOString().slice(0, 10);
        })();
  const rawEnd =
    contractEndDate && /^\d{4}-\d{2}-\d{2}$/.test(String(contractEndDate).slice(0, 10))
      ? String(contractEndDate).slice(0, 10)
      : todayIso;
  const endDate = rawEnd < todayIso ? rawEnd : todayIso;

  const [attRows] = await connection.query(
    `SELECT
       COUNT(*) AS total_records,
       COALESCE(SUM(
         CASE
           WHEN COALESCE(final_workday, 0) > 0 THEN final_workday
           WHEN COALESCE(total_workday, 0) > 0 THEN total_workday
           WHEN COALESCE(base_workday, 0) > 0 THEN base_workday
           WHEN status IN ('COMPLETED','LATE_OR_EARLY','IN_PROGRESS') THEN 1
           ELSE 0
         END
       ), 0) AS actual_workdays,
       SUM(CASE WHEN status IN ('COMPLETED','LATE_OR_EARLY','IN_PROGRESS','MISSING_OUT') THEN 1 ELSE 0 END) AS attended_days,
       SUM(CASE WHEN COALESCE(late_minutes, 0) > 0 OR status = 'LATE_OR_EARLY' THEN 1 ELSE 0 END) AS late_count,
       SUM(CASE WHEN status = 'ON_LEAVE' THEN 1 ELSE 0 END) AS on_leave_days,
       SUM(CASE WHEN status = 'ABSENT' THEN 1 ELSE 0 END) AS absent_days,
       COALESCE(SUM(COALESCE(late_minutes, 0)), 0) AS total_late_minutes
     FROM attendances
    WHERE employee_id = ?
      AND work_date >= ?
      AND work_date <= ?`,
    [employeeId, startDate, endDate],
  );

  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;
  try {
    const [leaveRows] = await connection.query(
      `SELECT
         SUM(CASE WHEN reason_category IN ('ANNUAL_LEAVE','SICK_LEAVE') THEN COALESCE(NULLIF(paid_workday, 0), 1) ELSE 0 END) AS paid_leave_days,
         SUM(CASE WHEN reason_category = 'UNPAID_LEAVE' THEN 1 ELSE 0 END) AS unpaid_leave_days
       FROM leave_requests
      WHERE employee_id = ?
        AND status = 'APPROVED'
        AND work_date >= ?
        AND work_date <= ?`,
      [employeeId, startDate, endDate],
    );
    paidLeaveDays = round2(leaveRows[0]?.paid_leave_days || 0);
    unpaidLeaveDays = Number(leaveRows[0]?.unpaid_leave_days || 0);
  } catch {
    paidLeaveDays = 0;
    unpaidLeaveDays = 0;
  }

  let approvedLateExplanations = 0;
  try {
    const [expRows] = await connection.query(
      `SELECT COUNT(DISTINCT attendance_id) AS approved_late_count
         FROM attendance_late_explanations
        WHERE employee_id = ?
          AND approval_status = 'APPROVED'
          AND work_date >= ?
          AND work_date <= ?`,
      [employeeId, startDate, endDate],
    );
    approvedLateExplanations = Number(expRows[0]?.approved_late_count || 0);
  } catch {
    approvedLateExplanations = 0;
  }

  const stat = attRows[0] || {};
  const attendedDays = Number(stat.attended_days || 0);
  const rawLateCount = Number(stat.late_count || 0);
  const lateCount = Math.max(0, rawLateCount - approvedLateExplanations);
  const onTimeDays = Math.max(0, attendedDays - lateCount);
  const onTimeRate =
    attendedDays > 0 ? round2((onTimeDays / attendedDays) * 100) : 100;
  const actualWorkdays = round2(stat.actual_workdays || 0);
  const absentDays = Number(stat.absent_days || 0);
  const totalPaidLeave = Math.max(paidLeaveDays, Number(stat.on_leave_days || 0));
  const totalUnpaidAbsent = absentDays + unpaidLeaveDays;

  return {
    period_start: startDate,
    period_end: endDate,
    total_records: Number(stat.total_records || 0),
    actual_workdays: actualWorkdays,
    attended_days: attendedDays,
    on_time_days: onTimeDays,
    on_time_rate: onTimeRate,
    raw_late_count: rawLateCount,
    approved_late_explanations: approvedLateExplanations,
    late_count: lateCount,
    total_late_minutes: Number(stat.total_late_minutes || 0),
    paid_leave_days: totalPaidLeave,
    unpaid_absent_days: totalUnpaidAbsent,
    has_attendance_data: Number(stat.total_records || 0) > 0,
  };
};

export const fetchEmployeeProjectMetrics = async (
  connection = db,
  employeeId,
  { contractStartDate = null, contractEndDate = null } = {},
) => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const startDate =
    contractStartDate && /^\d{4}-\d{2}-\d{2}$/.test(String(contractStartDate).slice(0, 10))
      ? String(contractStartDate).slice(0, 10)
      : null;
  const rawEnd =
    contractEndDate && /^\d{4}-\d{2}-\d{2}$/.test(String(contractEndDate).slice(0, 10))
      ? String(contractEndDate).slice(0, 10)
      : todayIso;
  const endDate = rawEnd < todayIso ? rawEnd : todayIso;

  const periodConditions = ["pm.employee_id = ?"];
  const queryParams = [employeeId];
  if (startDate) {
    periodConditions.push(
      "(pm.deadline_date >= ? OR pm.actual_completed_date >= ? OR pm.joined_at >= ? OR p.start_date >= ?)",
    );
    queryParams.push(startDate, startDate, startDate, startDate);
  }
  periodConditions.push("COALESCE(pm.joined_at, p.start_date, pm.deadline_date) <= ?");
  queryParams.push(endDate);

  const [rows] = await connection.query(
    `SELECT pm.id,
            pm.project_id,
            pm.employee_id,
            p.project_code,
            p.name AS project_name,
            COALESCE(p.department_name, d.name) AS department_name,
            DATE_FORMAT(p.start_date, '%Y-%m-%d') AS project_start_date,
            DATE_FORMAT(COALESCE(p.deadline_date, p.end_date), '%Y-%m-%d') AS project_deadline_date,
            DATE_FORMAT(p.actual_end_date, '%Y-%m-%d') AS project_actual_end_date,
            p.status AS project_status,
            pm.role_code,
            pm.detailed_role,
            pm.responsibilities,
            DATE_FORMAT(pm.joined_at, '%Y-%m-%d') AS joined_at,
            DATE_FORMAT(pm.deadline_date, '%Y-%m-%d') AS deadline_date,
            DATE_FORMAT(pm.actual_completed_date, '%Y-%m-%d') AS actual_completed_date,
            pm.progress_percent,
            pm.deadline_status,
            pm.overdue_days,
            pm.process_notes,
            pm.deliverables,
            pm.evidence_url,
            pm.manager_rating,
            pm.manager_note
       FROM project_members pm
       INNER JOIN projects p ON p.id = pm.project_id
       LEFT JOIN departments d ON d.id = p.department_id
      WHERE ${periodConditions.join(" AND ")}
      ORDER BY pm.deadline_date DESC, pm.id DESC`,
    queryParams,
  );

  const projects = rows.map((row) => {
    const computed = computeDeadlineStatusAndOverdue({
      deadlineDate: row.deadline_date,
      actualCompletedDate: row.actual_completed_date,
      progressPercent: row.progress_percent,
    });
    const deadlineStatus = row.deadline_status || computed.deadline_status;
    const overdueDays =
      deadlineStatus === "OVERDUE"
        ? Math.max(Number(row.overdue_days || 0), computed.overdue_days)
        : Number(row.overdue_days || 0);

    return {
      id: Number(row.id),
      project_id: Number(row.project_id),
      employee_id: Number(row.employee_id),
      project_code: row.project_code,
      project_name: row.project_name,
      department_name: row.department_name || null,
      project_status: row.project_status,
      role_code: row.role_code,
      role_label: ROLE_CODE_LABELS[row.role_code] || row.role_code,
      detailed_role: row.detailed_role,
      responsibilities: row.responsibilities || null,
      joined_at: row.joined_at || null,
      deadline_date: row.deadline_date || null,
      actual_completed_date: row.actual_completed_date || null,
      progress_percent: Number(row.progress_percent || 0),
      deadline_status: deadlineStatus,
      overdue_days: overdueDays,
      process_notes: row.process_notes || null,
      deliverables: row.deliverables || null,
      evidence_url: row.evidence_url || null,
      manager_rating: row.manager_rating || null,
      manager_note: row.manager_note || null,
    };
  });

  const totalProjects = projects.length;
  const avgProgressPercent =
    totalProjects > 0
      ? round2(
          projects.reduce((sum, p) => sum + Number(p.progress_percent || 0), 0) /
            totalProjects,
        )
      : 0;
  const earlyCount = projects.filter((p) => p.deadline_status === "EARLY").length;
  const onTimeCount = projects.filter((p) => p.deadline_status === "ON_TIME").length;
  const overdueCount = projects.filter((p) => p.deadline_status === "OVERDUE").length;
  const inProgressCount = projects.filter(
    (p) => p.deadline_status === "IN_PROGRESS",
  ).length;

  const evaluatedDeadlineCount = earlyCount + onTimeCount + overdueCount;
  const onTimeDeadlineRate =
    evaluatedDeadlineCount > 0
      ? round2(((earlyCount + onTimeCount) / evaluatedDeadlineCount) * 100)
      : totalProjects > 0
        ? 100
        : 0;

  return {
    projects,
    summary: {
      total_projects: totalProjects,
      avg_progress_percent: avgProgressPercent,
      early_count: earlyCount,
      on_time_count: onTimeCount,
      on_time_or_early_count: earlyCount + onTimeCount,
      on_time_deadline_rate: onTimeDeadlineRate,
      overdue_projects_count: overdueCount,
      in_progress_count: inProgressCount,
    },
  };
};

export const evaluateSystemScoreSummary = ({ attendance, projectSummary }) => {
  const hasProjects = Number(projectSummary?.total_projects || 0) > 0;
  const hasAttendance = Boolean(attendance?.has_attendance_data);

  // Chuyên cần hiệu chỉnh: chỉ trừ ngày nghỉ không phép (không trừ phép năm / nghỉ ốm / đi muộn đã duyệt giải trình)
  const rawAttendanceRate = hasAttendance
    ? Number(attendance.on_time_rate ?? 100)
    : null;
  const attendanceAdjusted =
    rawAttendanceRate !== null
      ? Math.max(
          0,
          Math.min(100, rawAttendanceRate - Number(attendance?.unpaid_absent_days || 0) * 5),
        )
      : null;
  const attendanceOnlyScore =
    attendanceAdjusted !== null
      ? Math.min(5, Math.max(1, round2(attendanceAdjusted / 20)))
      : null;

  if (!hasProjects) {
    // 0 dự án trong kỳ: KHÔNG suy diễn thành 5.00/5.0, để system_suggested_score = null
    return {
      system_suggested_score: null,
      attendance_only_score: attendanceOnlyScore,
      has_project_data: false,
      has_attendance_data: hasAttendance,
      has_sufficient_data: false,
      display_label:
        attendanceOnlyScore !== null
          ? `Chưa có dữ liệu dự án trong kỳ (Chỉ đối chiếu chuyên cần: ${attendanceOnlyScore.toFixed(2)} / 5.0)`
          : "Chưa có dữ liệu dự án và chấm công trong kỳ",
    };
  }

  const avgProgress = Math.max(
    0,
    Math.min(100, Number(projectSummary.avg_progress_percent || 0)),
  );
  const deadlineRate = Math.max(
    0,
    Math.min(100, Number(projectSummary.on_time_deadline_rate || 0)),
  );

  // Nếu có cả dự án và chấm công: 40% tiến độ + 40% đúng hạn + 20% chuyên cần
  // Nếu chỉ có dự án, chưa có chấm công: 50% tiến độ + 50% đúng hạn
  const compositePercent =
    attendanceAdjusted !== null
      ? avgProgress * 0.4 + deadlineRate * 0.4 + attendanceAdjusted * 0.2
      : avgProgress * 0.5 + deadlineRate * 0.5;
  const score = Math.min(5, Math.max(1, round2(compositePercent / 20)));

  return {
    system_suggested_score: score,
    attendance_only_score: attendanceOnlyScore,
    has_project_data: true,
    has_attendance_data: hasAttendance,
    has_sufficient_data: true,
    display_label: `${score.toFixed(2)} / 5.0`,
  };
};

export const calculateSystemSuggestedScore = ({ attendance, projectSummary }) =>
  evaluateSystemScoreSummary({ attendance, projectSummary }).system_suggested_score;

export const buildEvaluationEvidenceBundle = async (
  connection = db,
  { employeeId, contractStartDate, contractEndDate },
) => {
  const [workHistory, attendanceSummary, projectData] = await Promise.all([
    fetchEmployeeWorkHistory(connection, employeeId),
    fetchAttendanceStatsForContract(
      connection,
      employeeId,
      contractStartDate,
      contractEndDate,
    ),
    fetchEmployeeProjectMetrics(connection, employeeId, {
      contractStartDate,
      contractEndDate,
    }),
  ]);

  const scoreSummary = evaluateSystemScoreSummary({
    attendance: attendanceSummary,
    projectSummary: projectData.summary,
  });

  return {
    work_histories: workHistory.timeline,
    contracts_history: workHistory.contracts_history,
    attendance_summary: attendanceSummary,
    project_summary: projectData.summary,
    projects: projectData.projects,
    system_suggested_score: scoreSummary.system_suggested_score,
    attendance_only_score: scoreSummary.attendance_only_score,
    has_project_data: scoreSummary.has_project_data,
    has_sufficient_data: scoreSummary.has_sufficient_data,
    system_score_label: scoreSummary.display_label,
    system_suggested_grade:
      scoreSummary.system_suggested_score !== null
        ? computeRatingGrade(scoreSummary.system_suggested_score)
        : null,
  };
};
