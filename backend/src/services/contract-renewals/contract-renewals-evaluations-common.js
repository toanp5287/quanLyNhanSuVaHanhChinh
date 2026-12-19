import { hasPermission } from "../../utils/helper.js";
import {
  EVALUATION_RESULTS,
  MANAGER_EVALUATION_RESULTS,
  MAX_EVALUATION_FIELD_LENGTH,
  MAX_EVALUATION_NOTE_LENGTH,
  buildScopeClause,
  fail,
  isContinueEvaluationResult,
  isStopEvaluationResult,
  normalizeText,
  parsePositiveInt,
} from "./contract-renewals-common.js";
import { computeRatingGrade } from "./contract-renewals-evidence.service.js";

export const MANAGER_SCORE_CRITERIA = [
  {
    key: "score_project_deadline",
    label: "Kết quả dự án & Độ đúng hạn Deadline",
    weight: 0.5,
  },
  {
    key: "score_expertise",
    label: "Năng lực chuyên môn",
    weight: 0.25,
  },
  {
    key: "score_attendance_discipline",
    label: "Thời gian làm việc & Kỷ luật",
    weight: 0.15,
  },
  {
    key: "score_teamwork",
    label: "Phối hợp đội nhóm",
    weight: 0.1,
  },
];

export const ALLOWED_PROJECT_RATINGS = new Set(["EXCEEDED", "MET", "NOT_MET"]);

export const PROPOSED_CONTRACT_TYPE_OPTIONS = [
  "Hợp đồng xác định thời hạn 12 tháng",
  "Hợp đồng xác định thời hạn 36 tháng",
  "Hợp đồng không xác định thời hạn",
  "FIXED_TERM_1Y",
  "FIXED_TERM_3Y",
  "INDEFINITE",
];

export const REJECT_REASON_GROUPS = [
  "Không đạt KPI / tiến độ dự án",
  "Vi phạm kỷ luật / chuyên cần",
  "Năng lực chuyên môn chưa đáp ứng",
  "Không phù hợp văn hóa / phối hợp đội nhóm",
  "Cơ cấu tổ chức / không còn nhu cầu vị trí",
  "Lý do khác",
];

export const EVALUATION_ITEM_LABELS = {
  HR: {
    personnel_contract_status: "Tình trạng nhân sự và hợp đồng",
    staffing_need: "Nhu cầu sử dụng nhân viên",
    legal_conditions: "Điều kiện pháp lý của loại hợp đồng dự kiến",
    hr_issues: "Các vấn đề nhân sự cần lưu ý",
  },
  MANAGER: {
    work_result: "Kết quả công việc",
    expertise: "Năng lực chuyên môn",
    work_attitude: "Thái độ làm việc",
    strengths: "Ưu điểm",
    limitations: "Hạn chế",
    general_comment: "Nhận xét chung",
  },
};

export const LEGACY_MANAGER_ITEM_LABELS = {
  ...EVALUATION_ITEM_LABELS.MANAGER,
  task_completion: "Mức độ hoàn thành nhiệm vụ",
  responsibility: "Thái độ làm việc và trách nhiệm",
  role_suitability: "Khả năng tiếp tục đảm nhiệm vị trí",
  department_need: "Nhu cầu nhân sự của bộ phận",
};

export const EVALUATION_ROLE_PERMISSIONS = {
  HR: "HR.CONTRACT_MANAGE",
  MANAGER: "contract_renewal.evaluate",
};

export const canUseEvaluationRole = (user, role) => {
  if (role === "HR") {
    return hasPermission(user?.permissions, EVALUATION_ROLE_PERMISSIONS.HR);
  }
  if (role === "MANAGER") {
    return Boolean(parsePositiveInt(user?.employee_id));
  }
  return false;
};

export const resolveEvaluationRole = (user) => {
  if (canUseEvaluationRole(user, "HR")) return "HR";
  if (canUseEvaluationRole(user, "MANAGER")) return "MANAGER";
  throw fail("Bạn không có quyền truy cập đánh giá tái ký.", 403);
};

export const buildEvaluationScope = (user, role) => {
  if (role === "HR") return buildScopeClause(user);
  const managerEmployeeId = parsePositiveInt(user?.employee_id);
  if (!managerEmployeeId) {
    throw fail("Tài khoản chưa liên kết hồ sơ nhân sự để xác định quản lý trực tiếp.", 403);
  }
  return {
    clause:
      "COALESCE(cr.manager_employee_id_snapshot, e.manager_id) = ? AND cr.employee_id <> ?",
    params: [managerEmployeeId, managerEmployeeId],
  };
};

export const parseEvaluationJson = (value) => {
  if (!value) return {};
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
};

export const normalizeEvaluationInput = (payload, role) => {
  const caseId = parsePositiveInt(
    payload?.case_id,
    null,
  );
  if (!caseId) throw fail("Mã hồ sơ đánh giá không hợp lệ.");

  const result = normalizeText(payload?.result);
  const allowedResults =
    role === "MANAGER" ? MANAGER_EVALUATION_RESULTS : EVALUATION_RESULTS;
  if (!allowedResults.includes(result) && !EVALUATION_RESULTS.includes(result)) {
    throw fail(
      role === "MANAGER"
        ? "Vui lòng chọn đề xuất: Tiếp tục tái ký hoặc Không tiếp tục tái ký."
        : "Kết quả đánh giá không hợp lệ.",
    );
  }

  const labels = EVALUATION_ITEM_LABELS[role];
  const rawItems =
    payload?.items && typeof payload.items === "object" ? payload.items : {};
  const items = {};
  Object.keys(labels).forEach((key) => {
    const value = normalizeText(rawItems[key]);
    if (role === "MANAGER" && !value) {
      throw fail(`Vui lòng nhập ${labels[key].toLowerCase()}.`);
    }
    if (value.length > MAX_EVALUATION_FIELD_LENGTH) {
      throw fail(`${labels[key]} không được vượt quá ${MAX_EVALUATION_FIELD_LENGTH} ký tự.`);
    }
    items[key] = value;
  });

  const note = normalizeText(payload?.note);
  if (!note) {
    throw fail(
      role === "MANAGER"
        ? "Vui lòng nhập lý do đề xuất."
        : "Vui lòng ghi nhận xét đánh giá.",
    );
  }
  if (note.length > MAX_EVALUATION_NOTE_LENGTH) {
    throw fail(`Lý do đề xuất không được vượt quá ${MAX_EVALUATION_NOTE_LENGTH} ký tự.`);
  }

  return { caseId, result, note, items };
};

export const normalizeManagerTransparentEvaluationInput = (
  payload,
  { projects = [], systemSuggestedScore = 3.5 } = {},
) => {
  const caseId = parsePositiveInt(payload?.case_id, null);
  if (!caseId) throw fail("Mã hồ sơ đánh giá không hợp lệ.");

  const result = normalizeText(payload?.result);
  if (!MANAGER_EVALUATION_RESULTS.includes(result)) {
    throw fail(
      "Vui lòng chọn đề xuất: Tiếp tục tái ký hoặc Không tiếp tục tái ký.",
    );
  }

  // Luật 1: Xác nhận 100% dự án nhân viên tham gia
  const rawProjectRatings = Array.isArray(payload?.project_ratings)
    ? payload.project_ratings
    : [];
  const ratingByMemberId = new Map();
  const ratingByProjectId = new Map();
  for (const item of rawProjectRatings) {
    const memberId = parsePositiveInt(item?.project_member_id ?? item?.id, null);
    const projectId = parsePositiveInt(item?.project_id, null);
    const rating = normalizeText(item?.manager_rating).toUpperCase();
    const managerNote = normalizeText(item?.manager_note).slice(0, 2000);
    const entry = {
      project_member_id: memberId,
      project_id: projectId,
      manager_rating: rating,
      manager_note: managerNote,
    };
    if (memberId) ratingByMemberId.set(memberId, entry);
    if (projectId) ratingByProjectId.set(projectId, entry);
  }

  const normalizedProjectRatings = [];
  for (const proj of projects) {
    const found =
      ratingByMemberId.get(Number(proj.id)) ||
      ratingByProjectId.get(Number(proj.project_id));
    if (!found || !ALLOWED_PROJECT_RATINGS.has(found.manager_rating)) {
      throw fail(
        `Vui lòng xác nhận mức độ hoàn thành (Vượt yêu cầu / Đạt / Chưa đạt) cho dự án "${proj.project_name}".`,
      );
    }
    if (found.manager_rating === "NOT_MET" && found.manager_note.length < 5) {
      throw fail(
        `Dự án "${proj.project_name}" được đánh giá Chưa đạt — bắt buộc nhập ghi chú lý do.`,
      );
    }
    normalizedProjectRatings.push({
      project_member_id: Number(proj.id),
      project_id: Number(proj.project_id),
      project_name: proj.project_name,
      manager_rating: found.manager_rating,
      manager_note: found.manager_note || null,
    });
  }

  // Luật 2 & 3a: Điểm 4 tiêu chí theo trọng số & dẫn chứng bắt buộc cho điểm 1-2 hoặc 5
  const rawScores =
    payload?.scores && typeof payload.scores === "object"
      ? payload.scores
      : payload || {};
  const rawEvidences =
    payload?.criterion_evidences && typeof payload.criterion_evidences === "object"
      ? payload.criterion_evidences
      : {};

  const scores = {};
  const criterionEvidences = {};
  let weightedSum = 0;

  for (const criterion of MANAGER_SCORE_CRITERIA) {
    const val = Number(rawScores[criterion.key]);
    if (!Number.isFinite(val) || val < 1 || val > 5) {
      throw fail(
        `Vui lòng chấm điểm hợp lệ (từ 1 đến 5) cho tiêu chí "${criterion.label}".`,
      );
    }
    const rounded = Math.round(val * 100) / 100;
    scores[criterion.key] = rounded;
    weightedSum += rounded * criterion.weight;

    const evidence = normalizeText(rawEvidences[criterion.key]).slice(0, 2000);
    if (rounded <= 2 || rounded >= 5) {
      if (evidence.length < 20) {
        throw fail(
          `Tiêu chí "${criterion.label}" chấm ${rounded} điểm — bắt buộc nhập dẫn chứng cụ thể tối thiểu 20 ký tự.`,
        );
      }
    }
    if (evidence) {
      criterionEvidences[criterion.key] = evidence;
    }
  }

  const totalScore = Math.round(weightedSum * 100) / 100;
  const ratingGrade = computeRatingGrade(totalScore);
  const hasSufficientSystemData =
    systemSuggestedScore !== null &&
    systemSuggestedScore !== undefined &&
    Number.isFinite(Number(systemSuggestedScore)) &&
    Number(systemSuggestedScore) > 0;
  const suggestedScore = hasSufficientSystemData
    ? Math.round(Number(systemSuggestedScore) * 100) / 100
    : null;

  // Hoàn cảnh đặc biệt / Yếu tố khách quan
  const isSpecialCircumstance = Boolean(payload?.is_special_circumstance);
  const specialCircumstanceReason = normalizeText(
    payload?.special_circumstance_reason,
  ).slice(0, 3000);
  if (isSpecialCircumstance && specialCircumstanceReason.length < 20) {
    throw fail(
      "Khi tích chọn Hoàn cảnh đặc biệt / Yếu tố khách quan, bắt buộc nhập lý do tối thiểu 20 ký tự.",
    );
  }

  // Cảnh báo mềm đối chiếu Điểm số & Đề xuất (chỉ áp dụng khi KHÔNG tích hoàn cảnh đặc biệt)
  const highScoreRejectReason = normalizeText(
    payload?.high_score_reject_reason,
  ).slice(0, 3000);
  if (!isSpecialCircumstance) {
    if (totalScore < 2.5 && result === "Tiếp tục tái ký" && !payload?.low_score_confirm) {
      throw fail(
        "Điểm đánh giá dưới 2.50 nhưng chọn Tiếp tục tái ký — vui lòng xác nhận lại hoặc tích chọn Hoàn cảnh đặc biệt để giải trình lý do giữ nhân sự.",
      );
    }
    if (totalScore >= 3.5 && isStopEvaluationResult(result) && highScoreRejectReason.length < 20) {
      throw fail(
        "Nhân sự đạt điểm tổng kết >= 3.50/5.00 nhưng đề xuất Không tiếp tục tái ký — bắt buộc nhập Lý do từ chối tái ký tối thiểu 20 ký tự.",
      );
    }
  }

  // Cờ hậu kiểm HR: chỉ bật khi có đủ dữ liệu so sánh và độ lệch >= 1.50 điểm
  const scoreDiff =
    suggestedScore !== null ? Math.abs(totalScore - suggestedScore) : 0;
  const isDiscrepancyFlagged = hasSufficientSystemData && scoreDiff >= 1.5;

  const discrepancyExplanation =
    normalizeText(payload?.discrepancy_explanation).slice(0, 3000) ||
    (isSpecialCircumstance ? specialCircumstanceReason : "") ||
    (highScoreRejectReason || "");

  if (isDiscrepancyFlagged && !isSpecialCircumstance && discrepancyExplanation.length < 20) {
    throw fail(
      "Điểm đánh giá lệch từ 1.50 điểm trở lên so với dữ liệu thực tế hệ thống — vui lòng nhập giải trình tối thiểu 20 ký tự để HR đối chiếu.",
    );
  }

  // Nhận xét tổng hợp bắt buộc
  const generalComment = normalizeText(
    payload?.general_comment ?? payload?.items?.general_comment,
  ).slice(0, MAX_EVALUATION_NOTE_LENGTH);
  if (!generalComment) {
    throw fail("Vui lòng nhập nhận xét tổng hợp.");
  }

  // Thông tin theo đề xuất
  let proposedContractType = null;
  let proposedSalaryNote = null;
  let conditionalGoals = null;
  let rejectReasonGroup = null;
  let note = normalizeText(payload?.note).slice(0, MAX_EVALUATION_NOTE_LENGTH);

  if (result === "Tái ký có điều kiện") {
    conditionalGoals = normalizeText(payload?.conditional_goals).slice(0, 3000);
    if (conditionalGoals.length < 10) {
      throw fail(
        "Khi chọn Tái ký có điều kiện, bắt buộc nhập Mục tiêu / KPI cần cải thiện trong kỳ tới (tối thiểu 10 ký tự).",
      );
    }
  }

  if (isContinueEvaluationResult(result)) {
    proposedContractType = normalizeText(payload?.proposed_contract_type).slice(0, 100);
    if (!proposedContractType) {
      throw fail("Vui lòng chọn loại hợp đồng đề xuất khi tiếp tục tái ký.");
    }
    proposedSalaryNote =
      normalizeText(payload?.proposed_salary_note).slice(0, 255) || null;
    if (!note) {
      note = generalComment;
    }
  } else {
    rejectReasonGroup = normalizeText(payload?.reject_reason_group).slice(0, 100);
    if (!rejectReasonGroup) {
      throw fail("Vui lòng chọn nhóm lý do chính khi đề xuất không tiếp tục tái ký.");
    }
    if (!note && highScoreRejectReason) {
      note = highScoreRejectReason;
    }
    if (note.length < 10) {
      throw fail(
        "Vui lòng nhập lý do chi tiết (tối thiểu 10 ký tự) khi đề xuất không tiếp tục tái ký.",
      );
    }
  }

  return {
    caseId,
    result,
    note,
    general_comment: generalComment,
    items: {
      general_comment: generalComment,
      score_summary: `${totalScore}/5.0 (${ratingGrade})`,
    },
    scores: {
      ...scores,
      total_score: totalScore,
      system_suggested_score: suggestedScore,
    },
    rating_grade: ratingGrade,
    criterion_evidences: criterionEvidences,
    project_ratings: normalizedProjectRatings,
    is_special_circumstance: isSpecialCircumstance,
    special_circumstance_reason: isSpecialCircumstance ? specialCircumstanceReason : null,
    conditional_goals: conditionalGoals,
    high_score_reject_reason: highScoreRejectReason || null,
    is_discrepancy_flagged: isDiscrepancyFlagged ? 1 : 0,
    discrepancy_explanation:
      isDiscrepancyFlagged || isSpecialCircumstance
        ? discrepancyExplanation || null
        : null,
    proposed_contract_type: proposedContractType,
    proposed_salary_note: proposedSalaryNote,
    reject_reason_group: rejectReasonGroup,
  };
};

export const buildEvaluationPayload = (role, input) => {
  if (role === "MANAGER" && input.scores) {
    return {
      evaluation_role: role,
      result: input.result,
      scores: input.scores,
      rating_grade: input.rating_grade,
      criterion_evidences: input.criterion_evidences || {},
      project_ratings: input.project_ratings || [],
      is_special_circumstance: Boolean(input.is_special_circumstance),
      special_circumstance_reason: input.special_circumstance_reason || null,
      conditional_goals: input.conditional_goals || null,
      high_score_reject_reason: input.high_score_reject_reason || null,
      is_discrepancy_flagged: Boolean(input.is_discrepancy_flagged),
      discrepancy_explanation: input.discrepancy_explanation || null,
      proposed_contract_type: input.proposed_contract_type || null,
      proposed_salary_note: input.proposed_salary_note || null,
      reject_reason_group: input.reject_reason_group || null,
      general_comment: input.general_comment || null,
      items: input.items || {},
      note: input.note,
    };
  }
  return {
    evaluation_role: role,
    result: input.result,
    items: input.items,
    note: input.note,
  };
};

export const formatManagerReason = (input) => {
  if (input.scores) {
    const lines = [
      `Điểm tổng kết: ${input.scores.total_score}/5.0 (${input.rating_grade}) · Gợi ý hệ thống: ${input.scores.system_suggested_score}/5.0`,
      `- Dự án & Deadline (50%): ${input.scores.score_project_deadline}/5`,
      `- Năng lực chuyên môn (25%): ${input.scores.score_expertise}/5`,
      `- Thời gian làm việc & Kỷ luật (15%): ${input.scores.score_attendance_discipline}/5`,
      `- Phối hợp đội nhóm (10%): ${input.scores.score_teamwork}/5`,
      `Nhận xét tổng hợp: ${input.general_comment || "-"}`,
      `Đề xuất: ${input.result}`,
    ];
    if (input.proposed_contract_type) {
      lines.push(`Loại HĐ đề xuất: ${input.proposed_contract_type}`);
    }
    if (input.proposed_salary_note) {
      lines.push(`Đề xuất lương/vị trí: ${input.proposed_salary_note}`);
    }
    if (input.reject_reason_group) {
      lines.push(`Nhóm lý do không tái ký: ${input.reject_reason_group}`);
    }
    if (input.note && input.note !== input.general_comment) {
      lines.push(`Lý do chi tiết: ${input.note}`);
    }
    if (input.is_discrepancy_flagged && input.discrepancy_explanation) {
      lines.push(`[CẢNH BÁO LỆCH SỐ LIỆU] Giải trình: ${input.discrepancy_explanation}`);
    }
    return lines.join("\n").slice(0, 20000);
  }
  const lines = Object.entries(EVALUATION_ITEM_LABELS.MANAGER)
    .filter(([key]) => input.items[key])
    .map(([key, label]) => `${label}: ${input.items[key]}`);
  lines.push(`Đề xuất: ${input.result}`);
  lines.push(`Lý do đề xuất: ${input.note}`);
  return lines.join("\n").slice(0, 20000);
};
