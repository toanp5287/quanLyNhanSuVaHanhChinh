import api from "../services/api.js";
import { confirmAction } from "./contract-renewals/confirm.js";
import { MANAGER_EVALUATION_RESULTS } from "./contract-renewals/evaluation-templates.js";
import { esc, fmtDate } from "./contract-renewals/format.js";
import { openWorkProjectQuickModal } from "./contract-renewals/work-project-quick-modal.js";

const MODAL_ID = "crManagerEvaluationModal";

const SCORE_CRITERIA = [
  {
    key: "score_project_deadline",
    label: "Kết quả dự án & Độ đúng hạn Deadline",
    weight: 0.5,
    weightLabel: "50%",
    descriptions: {
      1: "Chưa hoàn thành nhiều dự án, trễ hạn nghiêm trọng",
      2: "Trễ deadline nhiều lần, chất lượng đầu ra chưa đạt",
      3: "Hoàn thành cơ bản nhiệm vụ, còn vài điểm trễ nhỏ",
      4: "Hoàn thành tốt, đúng hạn phần lớn dự án được giao",
      5: "Xuất sắc, vượt tiến độ & mang lại giá trị nổi bật",
    },
  },
  {
    key: "score_expertise",
    label: "Năng lực chuyên môn",
    weight: 0.25,
    weightLabel: "25%",
    descriptions: {
      1: "Chưa đáp ứng yêu cầu chuyên môn cơ bản của vị trí",
      2: "Cần hướng dẫn sát sao, xử lý công việc còn chậm",
      3: "Đáp ứng yêu cầu chuyên môn ở mức tiêu chuẩn",
      4: "Chủ động, vững chuyên môn, xử lý tốt vấn đề phát sinh",
      5: "Chuyên sâu xuất sắc, có khả năng dẫn dắt/đào tạo đội ngũ",
    },
  },
  {
    key: "score_attendance_discipline",
    label: "Thời gian làm việc & Kỷ luật",
    weight: 0.15,
    weightLabel: "15%",
    descriptions: {
      1: "Vi phạm kỷ luật nặng hoặc nghỉ không phép nhiều",
      2: "Đi muộn thường xuyên, tuân thủ nội quy chưa tốt",
      3: "Chấp hành nội quy ở mức trung bình, ít vi phạm",
      4: "Đi làm đúng giờ, tuân thủ tốt quy định công ty",
      5: "Gương mẫu tuyệt đối về chuyên cần & kỷ luật lao động",
    },
  },
  {
    key: "score_teamwork",
    label: "Phối hợp đội nhóm",
    weight: 0.1,
    weightLabel: "10%",
    descriptions: {
      1: "Thiếu hợp tác, gây cản trở tiến độ chung",
      2: "Phối hợp thụ động, giao tiếp nội bộ còn hạn chế",
      3: "Phối hợp ổn định khi được phân công cụ thể",
      4: "Tích cực hỗ trợ đồng đội, giao tiếp rõ ràng hiệu quả",
      5: "Gắn kết đội ngũ xuất sắc, chủ động nâng đỡ các thành viên",
    },
  },
];

const PROPOSED_CONTRACT_OPTIONS = [
  "Hợp đồng xác định thời hạn 12 tháng",
  "Hợp đồng xác định thời hạn 36 tháng",
  "Hợp đồng không xác định thời hạn",
];

const REJECT_REASON_GROUPS = [
  "Không đạt KPI / tiến độ dự án",
  "Vi phạm kỷ luật / chuyên cần",
  "Năng lực chuyên môn chưa đáp ứng",
  "Không phù hợp văn hóa / phối hợp đội nhóm",
  "Cơ cấu tổ chức / không còn nhu cầu vị trí",
  "Lý do khác",
];

const EVENT_BADGE = {
  JOINED: "bg-sky-100 text-sky-800 border-sky-200",
  CONTRACT_SIGNED: "bg-indigo-100 text-indigo-800 border-indigo-200",
  TRANSFER: "bg-slate-100 text-slate-800 border-slate-200",
  PROMOTION: "bg-emerald-100 text-emerald-800 border-emerald-200",
  REWARD: "bg-amber-100 text-amber-800 border-amber-200",
  DISCIPLINE: "bg-rose-100 text-rose-800 border-rose-200",
};

const ROLE_BADGE = {
  PROJECT_LEAD: "bg-indigo-100 text-indigo-800 border-indigo-200",
  MAIN_OWNER: "bg-sky-100 text-sky-800 border-sky-200",
  MEMBER: "bg-slate-100 text-slate-700 border-slate-200",
  SUPPORT: "bg-purple-100 text-purple-800 border-purple-200",
};

const state = {
  caseId: null,
  item: null,
  detail: null,
  loading: false,
  busy: false,
  // Interactive form state
  projectRatings: {}, // { [projectMemberId]: { manager_rating: '', manager_note: '' } }
  scores: {
    score_project_deadline: 0,
    score_expertise: 0,
    score_attendance_discipline: 0,
    score_teamwork: 0,
  },
  criterionEvidences: {},
  general_comment: "",
  result: "",
  proposed_contract_type: PROPOSED_CONTRACT_OPTIONS[0],
  proposed_salary_note: "",
  conditional_goals: "",
  is_special_circumstance: false,
  special_circumstance_reason: "",
  high_score_reject_reason: "",
  low_score_confirm: false,
  reject_reason_group: "",
  note: "",
  discrepancy_explanation: "",
  message: "",
  isError: false,
};

const resetState = () => {
  Object.assign(state, {
    caseId: null,
    item: null,
    detail: null,
    loading: false,
    busy: false,
    projectRatings: {},
    is_special_circumstance: false,
    special_circumstance_reason: "",
    conditional_goals: "",
    high_score_reject_reason: "",
    low_score_confirm: false,
    scores: {
      score_project_deadline: 0,
      score_expertise: 0,
      score_attendance_discipline: 0,
      score_teamwork: 0,
    },
    criterionEvidences: {},
    general_comment: "",
    result: "",
    proposed_contract_type: PROPOSED_CONTRACT_OPTIONS[0],
    proposed_salary_note: "",
    reject_reason_group: "",
    note: "",
    discrepancy_explanation: "",
    message: "",
    isError: false,
  });
};

const container = () => document.getElementById(MODAL_ID);

const closeModal = () => {
  const node = container();
  if (!node) return;
  node.classList.add("hidden");
  node.classList.remove("flex");
  node.innerHTML = "";
  resetState();
};

const ensureContainer = () => {
  if (container()) return container();
  const node = document.createElement("div");
  node.id = MODAL_ID;
  node.className =
    "hidden fixed inset-0 z-[250] items-center justify-center bg-slate-950/60 backdrop-blur-sm p-2 sm:p-4";
  node.style.zIndex = "250";
  document.body.appendChild(node);
  node.addEventListener("click", (event) => {
    if (event.target === node) closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !node.classList.contains("hidden")) {
      closeModal();
    }
  });
  return node;
};

const showToastMessage = (text, type = "success") =>
  window.showToast?.(text, type);

const dash = (v) => String(v ?? "").trim() || "-";

const computeWeightedSummary = () => {
  let allScored = true;
  let sum = 0;
  for (const c of SCORE_CRITERIA) {
    const val = Number(state.scores[c.key] || 0);
    if (val < 1 || val > 5) {
      allScored = false;
    } else {
      sum += val * c.weight;
    }
  }
  const totalScore = allScored ? Math.round(sum * 100) / 100 : null;
  let grade = "Chưa đủ điểm";
  let gradeClass = "bg-surface-container-high text-on-surface-variant";
  if (totalScore !== null) {
    if (totalScore >= 3.5) {
      grade = "Đạt chuẩn tái ký";
      gradeClass = "bg-emerald-100 text-emerald-800 border border-emerald-200";
    } else if (totalScore >= 2.5) {
      grade = "Cần xem xét / Gia hạn kèm mục tiêu";
      gradeClass = "bg-amber-100 text-amber-800 border border-amber-200";
    } else {
      grade = "Không đạt chuẩn";
      gradeClass = "bg-rose-100 text-rose-800 border border-rose-200";
    }
  }

  const rawSuggested = state.detail?.system_suggested_score;
  const hasSufficientData =
    rawSuggested !== null &&
    rawSuggested !== undefined &&
    Number.isFinite(Number(rawSuggested)) &&
    Number(rawSuggested) > 0;
  const suggested = hasSufficientData ? Number(rawSuggested) : null;
  const scoreGap =
    totalScore !== null && suggested !== null
      ? Math.abs(totalScore - suggested) >= 1.5
      : false;
  const isSpecial = Boolean(state.is_special_circumstance);
  const isLowScoreKeep =
    !isSpecial &&
    totalScore !== null &&
    totalScore < 2.5 &&
    state.result === "Tiếp tục tái ký";
  const isHighScoreReject =
    !isSpecial &&
    totalScore !== null &&
    totalScore >= 3.5 &&
    state.result === "Không tiếp tục tái ký";
  const discrepancyFlagged = scoreGap;

  const discrepancyReasons = [];
  if (scoreGap) {
    discrepancyReasons.push(
      `Điểm quản lý chấm (${totalScore.toFixed(2)}) lệch từ 1.50 điểm trở lên so với điểm dữ liệu hệ thống (${suggested.toFixed(2)}).`,
    );
  }

  return {
    allScored,
    totalScore,
    grade,
    gradeClass,
    suggested,
    hasSufficientData,
    isLowScoreKeep,
    isHighScoreReject,
    discrepancyFlagged,
    discrepancyReasons,
  };
};

const renderDeadlineBadge = (proj) => {
  const st = proj.deadline_status;
  if (st === "EARLY") {
    return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">Sớm hạn</span>`;
  }
  if (st === "ON_TIME") {
    return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 text-sky-800 border border-sky-200">Đúng hạn</span>`;
  }
  if (st === "OVERDUE") {
    return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-800 border border-rose-200">Trễ ${Number(proj.overdue_days || 0)} ngày</span>`;
  }
  return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">Đang thực hiện</span>`;
};

const renderBlock1 = (d, payload, alreadyCompleted) => {
  const infoRows = [
    ["Mã hồ sơ", d.case_code || payload.case_code || state.caseId],
    [
      "Nhân viên",
      `${d.employee_name || d.full_name || payload.employee_name || "-"} (${d.employee_code || payload.employee_code || "-"})`,
    ],
    ["Phòng ban", d.department_name || "-"],
    ["Chức danh", d.position_title || "-"],
    [
      "Hợp đồng hiện tại",
      `${d.contract_code || payload.contract_code || "-"} (${fmtDate(d.contract_start_date)} → ${fmtDate(d.contract_end_date)})`,
    ],
    [
      "Nguyện vọng nhân viên",
      `${d.employee_intent || "Đồng ý"} · Phản hồi: ${d.employee_responded_at || "-"}`,
    ],
  ];

  const timelines = Array.isArray(d.work_histories) ? d.work_histories : [];

  return `
    <section class="rounded-xl border border-surface-variant bg-surface-container-low/60 p-4">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div class="flex items-center gap-2">
          <span class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-on-primary text-xs font-bold">1</span>
          <h3 class="text-sm font-bold text-on-surface">Thông tin hồ sơ &amp; Quá trình làm việc</h3>
          <span class="text-[11px] px-2 py-0.5 rounded bg-surface-container-high text-on-surface-variant">Read-only</span>
        </div>
        ${
          !alreadyCompleted && d.employee_id
            ? `<button type="button" data-open-quick-wh class="h-7 px-2.5 rounded-lg border border-primary/40 bg-primary/5 text-primary text-xs font-semibold hover:bg-primary/10">+ Thêm mốc công tác</button>`
            : ""
        }
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs bg-surface-container-lowest rounded-lg p-3 border border-surface-variant/70">
        ${infoRows
          .map(
            ([label, value]) => `
            <div>
              <div class="text-[11px] text-on-surface-variant">${esc(label)}</div>
              <div class="font-semibold text-on-surface mt-0.5">${esc(dash(value))}</div>
            </div>`,
          )
          .join("")}
      </div>

      <div class="mt-3">
        <div class="text-xs font-semibold text-on-surface mb-2">Timeline quá trình công tác &amp; Hợp đồng đã ký (${timelines.length} mốc)</div>
        ${
          timelines.length
            ? `<div class="max-h-44 overflow-y-auto pr-1 space-y-2 border-l-2 border-primary/30 ml-2 pl-3">
                ${timelines
                  .map((ev) => {
                    const badgeCls =
                      EVENT_BADGE[ev.event_type] ||
                      "bg-slate-100 text-slate-700 border-slate-200";
                    const dateRange = ev.end_date
                      ? `${fmtDate(ev.start_date)} → ${fmtDate(ev.end_date)}`
                      : fmtDate(ev.start_date);
                    return `
                      <div class="relative rounded-lg bg-surface-container-lowest border border-surface-variant/70 px-3 py-2 text-xs">
                        <span class="absolute -left-[19px] top-3 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-surface-container-lowest"></span>
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <span class="inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${badgeCls}">${esc(ev.event_label || ev.event_type)}</span>
                          <span class="text-[11px] font-medium text-on-surface-variant">${esc(dateRange)}</span>
                        </div>
                        <div class="mt-1 text-on-surface font-medium">
                          ${esc([ev.position_title, ev.department_name].filter(Boolean).join(" · ") || "Thông tin quá trình công tác")}
                        </div>
                        ${ev.note ? `<div class="mt-0.5 text-[11px] text-on-surface-variant">${esc(ev.note)}</div>` : ""}
                      </div>`;
                  })
                  .join("")}
              </div>`
            : `<div class="rounded-lg border border-dashed border-surface-variant p-3 text-xs text-on-surface-variant">Chưa có bản ghi quá trình làm việc.</div>`
        }
      </div>
    </section>
  `;
};

const renderBlock2 = (d) => {
  const att = d.attendance_summary || {};
  const ps = d.project_summary || {};
  const suggested = Number(d.system_suggested_score ?? 0);
  const suggestedGrade = d.system_suggested_grade || "";
  const periodLabel =
    att.period_start && att.period_end
      ? `Kỳ đối chiếu: ${fmtDate(att.period_start)} → ${fmtDate(att.period_end)}`
      : "Tự động tổng hợp từ bảng chấm công";

  return `
    <section class="rounded-xl border border-surface-variant bg-surface-container-low/60 p-4">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div class="flex items-center gap-2">
          <span class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-on-primary text-xs font-bold">2</span>
          <h3 class="text-sm font-bold text-on-surface">Thống kê Thời gian làm việc &amp; Hiệu suất Deadline</h3>
        </div>
        <span class="text-[11px] text-on-surface-variant">${esc(periodLabel)}</span>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <!-- Nhóm thẻ Chuyên cần -->
        <div class="rounded-lg bg-surface-container-lowest border border-surface-variant/80 p-3">
          <div class="text-[11px] font-bold uppercase tracking-wide text-on-surface-variant mb-2">Chuyên cần &amp; Kỷ luật thời gian</div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div class="rounded-lg bg-surface-container-low p-2.5 text-center">
              <div class="text-lg font-bold text-on-surface">${esc(att.actual_workdays ?? 0)}</div>
              <div class="text-[11px] text-on-surface-variant mt-0.5">Ngày công thực tế</div>
            </div>
            <div class="rounded-lg bg-emerald-50 border border-emerald-200/70 p-2.5 text-center">
              <div class="text-lg font-bold text-emerald-700">${esc(att.on_time_rate ?? 100)}%</div>
              <div class="text-[11px] text-emerald-800 mt-0.5">Tỷ lệ đúng giờ</div>
            </div>
            <div class="rounded-lg bg-amber-50 border border-amber-200/70 p-2.5 text-center">
              <div class="text-lg font-bold text-amber-700">${esc(att.late_count ?? 0)}</div>
              <div class="text-[11px] text-amber-800 mt-0.5">Số lần đi muộn</div>
            </div>
            <div class="rounded-lg ${Number(att.unpaid_absent_days || 0) > 0 ? "bg-rose-50 border border-rose-200/70" : "bg-surface-container-low"} p-2.5 text-center">
              <div class="text-lg font-bold ${Number(att.unpaid_absent_days || 0) > 0 ? "text-rose-700" : "text-on-surface"}">${esc(att.unpaid_absent_days ?? 0)}</div>
              <div class="text-[11px] text-on-surface-variant mt-0.5">Nghỉ không phép</div>
            </div>
          </div>
          <div class="mt-2 text-[11px] text-on-surface-variant flex flex-wrap gap-x-4 gap-y-1">
            <span>Nghỉ phép hưởng lương: <strong>${esc(att.paid_leave_days ?? 0)}</strong> ngày</span>
            <span>Tổng phút đi muộn: <strong>${esc(att.total_late_minutes ?? 0)}</strong> phút</span>
            ${att.has_attendance_data ? "" : `<span class="text-amber-700">(Chưa phát sinh bản ghi chấm công trong kỳ)</span>`}
          </div>
        </div>

        <!-- Nhóm thẻ Dự án & Deadline + Điểm gợi ý -->
        <div class="rounded-lg bg-surface-container-lowest border border-surface-variant/80 p-3">
          <div class="text-[11px] font-bold uppercase tracking-wide text-on-surface-variant mb-2">Hiệu suất Dự án &amp; Mốc đối chiếu hệ thống</div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div class="rounded-lg bg-sky-50 border border-sky-200/70 p-2.5 text-center">
              <div class="text-lg font-bold text-sky-700">${esc(ps.avg_progress_percent ?? 0)}%</div>
              <div class="text-[11px] text-sky-800 mt-0.5">Tiến độ TB (${esc(ps.total_projects ?? 0)} DA)</div>
            </div>
            <div class="rounded-lg bg-emerald-50 border border-emerald-200/70 p-2.5 text-center">
              <div class="text-lg font-bold text-emerald-700">${esc(ps.on_time_deadline_rate ?? 0)}%</div>
              <div class="text-[11px] text-emerald-800 mt-0.5">Đúng/Sớm Deadline</div>
            </div>
            <div class="rounded-lg ${Number(ps.overdue_projects_count || 0) > 0 ? "bg-rose-50 border border-rose-200/70" : "bg-surface-container-low"} p-2.5 text-center">
              <div class="text-lg font-bold ${Number(ps.overdue_projects_count || 0) > 0 ? "text-rose-700" : "text-on-surface"}">${esc(ps.overdue_projects_count ?? 0)}</div>
              <div class="text-[11px] text-on-surface-variant mt-0.5">Dự án trễ hạn</div>
            </div>
            <div class="rounded-lg bg-primary text-on-primary p-2.5 text-center shadow-sm">
              <div class="text-lg font-extrabold">${suggested.toFixed(2)} <span class="text-xs font-normal opacity-80">/ 5.0</span></div>
              <div class="text-[10px] opacity-90 mt-0.5">Điểm gợi ý hệ thống</div>
            </div>
          </div>
          <div class="mt-2 text-[11px] text-on-surface-variant flex items-center justify-between">
            <span>Xếp loại gợi ý từ dữ liệu thực tế: <strong class="text-primary">${esc(suggestedGrade || "-")}</strong></span>
            <span>Sớm: <strong>${esc(ps.early_count ?? 0)}</strong> · Đúng hạn: <strong>${esc(ps.on_time_count ?? 0)}</strong></span>
          </div>
        </div>
      </div>
    </section>
  `;
};

const renderBlock3 = (d, alreadyCompleted) => {
  const projects = Array.isArray(d.projects) ? d.projects : [];
  const ratedCount = projects.filter((p) => {
    const r = alreadyCompleted
      ? p.manager_rating
      : state.projectRatings[p.id]?.manager_rating;
    return Boolean(r);
  }).length;

  return `
    <section class="rounded-xl border border-surface-variant bg-surface-container-low/60 p-4">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div class="flex items-center gap-2">
          <span class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-on-primary text-xs font-bold">3</span>
          <h3 class="text-sm font-bold text-on-surface">Quá trình làm Dự án, Vai trò chi tiết &amp; Độ hoàn thành Deadline</h3>
          <span class="text-[11px] px-2 py-0.5 rounded font-semibold ${
            projects.length > 0 && ratedCount === projects.length
              ? "bg-emerald-100 text-emerald-800"
              : "bg-amber-100 text-amber-800"
          }">Đã xác nhận ${ratedCount}/${projects.length} dự án</span>
        </div>
        ${
          !alreadyCompleted && d.employee_id
            ? `<button type="button" data-open-quick-pm class="h-7 px-2.5 rounded-lg border border-primary/40 bg-primary/5 text-primary text-xs font-semibold hover:bg-primary/10">+ Phân công dự án</button>`
            : ""
        }
      </div>

      ${
        !projects.length
          ? `<div class="rounded-lg border border-dashed border-surface-variant bg-surface-container-lowest p-4 text-xs text-on-surface-variant text-center">
               Nhân viên chưa có dữ liệu dự án trong kỳ. Bạn có thể bấm <strong>"+ Phân công dự án"</strong> để bổ sung hoặc tiếp tục đánh giá.
             </div>`
          : `<div class="overflow-x-auto rounded-lg border border-surface-variant bg-surface-container-lowest">
              <table class="w-full text-left text-xs border-collapse">
                <thead>
                  <tr class="bg-surface-container-low text-[11px] uppercase tracking-wide text-on-surface-variant border-b border-surface-variant">
                    <th class="px-3 py-2.5 min-w-[210px]">Dự án &amp; Vai trò chi tiết</th>
                    <th class="px-3 py-2.5 min-w-[180px]">Quá trình làm dự án</th>
                    <th class="px-3 py-2.5 min-w-[155px]">Độ hoàn thành Deadline</th>
                    <th class="px-3 py-2.5 min-w-[170px]">Kết quả &amp; Minh chứng</th>
                    <th class="px-3 py-2.5 min-w-[205px]">Quản lý xác nhận <span class="text-error">*</span></th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-surface-variant">
                  ${projects
                    .map((p) => {
                      const roleCls =
                        ROLE_BADGE[p.role_code] ||
                        "bg-slate-100 text-slate-700 border-slate-200";
                      const pct = Math.max(0, Math.min(100, Number(p.progress_percent || 0)));
                      const barCls =
                        pct >= 90
                          ? "bg-emerald-500"
                          : pct >= 60
                            ? "bg-sky-500"
                            : "bg-amber-500";
                      const currentRating = alreadyCompleted
                        ? p.manager_rating || ""
                        : state.projectRatings[p.id]?.manager_rating || "";
                      const currentNote = alreadyCompleted
                        ? p.manager_note || ""
                        : state.projectRatings[p.id]?.manager_note || "";

                      return `
                        <tr class="align-top hover:bg-surface-container-low/40">
                          <td class="px-3 py-2.5">
                            <div class="font-bold text-on-surface">${esc(p.project_name)}</div>
                            <div class="mt-1 flex flex-wrap items-center gap-1.5">
                              <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface-variant">${esc(p.project_code)}</span>
                              <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded border ${roleCls}">${esc(p.role_label || p.role_code)}</span>
                            </div>
                            <div class="mt-1.5 font-medium text-on-surface">${esc(p.detailed_role)}</div>
                            ${p.responsibilities ? `<div class="mt-0.5 text-[11px] text-on-surface-variant leading-relaxed">${esc(p.responsibilities)}</div>` : ""}
                          </td>
                          <td class="px-3 py-2.5">
                            <div class="flex items-center justify-between text-[11px] font-semibold mb-1">
                              <span>Tiến độ</span>
                              <span>${pct}%</span>
                            </div>
                            <div class="w-full h-2 rounded-full bg-surface-container-high overflow-hidden">
                              <div class="h-full rounded-full ${barCls}" style="width:${pct}%"></div>
                            </div>
                            ${p.process_notes ? `<div class="mt-1.5 text-[11px] text-on-surface-variant leading-relaxed">${esc(p.process_notes)}</div>` : `<div class="mt-1.5 text-[11px] text-on-surface-variant italic">Chưa ghi nhận nhật ký mốc</div>`}
                          </td>
                          <td class="px-3 py-2.5 space-y-1">
                            <div>${renderDeadlineBadge(p)}</div>
                            <div class="text-[11px] text-on-surface-variant">Hạn chót: <strong class="text-on-surface">${esc(fmtDate(p.deadline_date))}</strong></div>
                            <div class="text-[11px] text-on-surface-variant">Thực tế: <strong class="text-on-surface">${p.actual_completed_date ? esc(fmtDate(p.actual_completed_date)) : "Chưa xong"}</strong></div>
                          </td>
                          <td class="px-3 py-2.5">
                            <div class="text-[11px] text-on-surface leading-relaxed">${esc(p.deliverables || "-")}</div>
                            ${
                              p.evidence_url
                                ? `<a href="${esc(p.evidence_url)}" target="_blank" rel="noopener noreferrer" class="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline break-all">
                                     Xem minh chứng ↗
                                   </a>`
                                : ""
                            }
                          </td>
                          <td class="px-3 py-2.5">
                            <div class="flex flex-wrap gap-1">
                              ${[
                                ["EXCEEDED", "Vượt yêu cầu", "border-emerald-600 bg-emerald-50 text-emerald-800"],
                                ["MET", "Đạt", "border-sky-600 bg-sky-50 text-sky-800"],
                                ["NOT_MET", "Chưa đạt", "border-rose-600 bg-rose-50 text-rose-800"],
                              ]
                                .map(([code, lbl, activeCls]) => {
                                  const selected = currentRating === code;
                                  return `<button type="button" data-proj-rate="${p.id}" data-rate-val="${code}" ${
                                    alreadyCompleted || state.busy ? "disabled" : ""
                                  } class="px-2 py-1 rounded-md border text-[11px] font-semibold transition-colors ${
                                    selected
                                      ? activeCls
                                      : "border-surface-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-low"
                                  }">${lbl}</button>`;
                                })
                                .join("")}
                            </div>
                            ${
                              currentRating === "NOT_MET" || (alreadyCompleted && currentNote)
                                ? `<textarea data-proj-note="${p.id}" rows="2" maxlength="2000" ${
                                    alreadyCompleted || state.busy ? "disabled" : ""
                                  } placeholder="Bắt buộc nhập lý do chưa đạt..." class="mt-2 w-full px-2 py-1.5 rounded-md border ${
                                    currentRating === "NOT_MET" && !currentNote.trim()
                                      ? "border-rose-400 bg-rose-50/40"
                                      : "border-surface-variant bg-surface-container-lowest"
                                  } text-[11px] text-on-surface disabled:bg-surface-container-low">${esc(currentNote)}</textarea>`
                                : ""
                            }
                          </td>
                        </tr>
                      `;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>`
      }
    </section>
  `;
};

const renderBlock4 = (d, existing, alreadyCompleted) => {
  const calc = computeWeightedSummary();
  const displayTotal = alreadyCompleted
    ? Number(existing?.scores?.total_score ?? 0)
    : calc.totalScore;
  const displaySuggested = alreadyCompleted
    ? Number(existing?.scores?.system_suggested_score ?? d.system_suggested_score ?? 0)
    : calc.suggested;
  const displayGrade = alreadyCompleted
    ? existing?.scores?.rating_grade || "-"
    : calc.grade;
  const displayFlagged = alreadyCompleted
    ? Boolean(existing?.is_discrepancy_flagged)
    : calc.discrepancyFlagged;
  const displayDiscrepancyNote = alreadyCompleted
    ? existing?.discrepancy_explanation || ""
    : state.discrepancy_explanation;

  const currentResult = alreadyCompleted ? existing?.result || "" : state.result;
  const currentGeneralComment = alreadyCompleted
    ? existing?.general_comment || existing?.items?.general_comment || ""
    : state.general_comment;
  const currentProposedType = alreadyCompleted
    ? existing?.proposed_contract_type || ""
    : state.proposed_contract_type;
  const currentProposedSalary = alreadyCompleted
    ? existing?.proposed_salary_note || ""
    : state.proposed_salary_note;
  const currentRejectGroup = alreadyCompleted
    ? existing?.reject_reason_group || ""
    : state.reject_reason_group;
  const currentNote = alreadyCompleted ? existing?.note || "" : state.note;

  return `
    <section class="rounded-xl border border-surface-variant bg-surface-container-low/60 p-4 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-on-primary text-xs font-bold">4</span>
          <h3 class="text-sm font-bold text-on-surface">Chấm điểm theo trọng số &amp; Đề xuất gửi HR</h3>
        </div>
        <span class="text-[11px] text-on-surface-variant">Chấm mức 1–2 hoặc 5 điểm bắt buộc có dẫn chứng cụ thể (≥ 20 ký tự)</span>
      </div>

      <!-- 4 tiêu chí chấm điểm -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${SCORE_CRITERIA.map((c) => {
          const val = alreadyCompleted
            ? Number(existing?.scores?.[c.key] || 0)
            : Number(state.scores[c.key] || 0);
          const needsEvidence = val > 0 && (val <= 2 || val >= 5);
          const evVal = alreadyCompleted
            ? existing?.criterion_evidences?.[c.key] || ""
            : state.criterionEvidences[c.key] || "";
          return `
            <div class="rounded-lg bg-surface-container-lowest border border-surface-variant p-3">
              <div class="flex items-center justify-between gap-2">
                <div class="text-xs font-bold text-on-surface">${esc(c.label)} <span class="text-error">*</span></div>
                <span class="text-[11px] font-bold px-2 py-0.5 rounded bg-primary/10 text-primary">${c.weightLabel}</span>
              </div>
              <div class="mt-2 grid grid-cols-5 gap-1.5">
                ${[1, 2, 3, 4, 5]
                  .map((score) => {
                    const selected = val === score;
                    const activeCls =
                      score <= 2
                        ? "border-rose-600 bg-rose-50 text-rose-800"
                        : score === 3
                          ? "border-amber-600 bg-amber-50 text-amber-800"
                          : "border-emerald-600 bg-emerald-50 text-emerald-800";
                    return `<button type="button" data-score-key="${c.key}" data-score-val="${score}" ${
                      alreadyCompleted || state.busy ? "disabled" : ""
                    } title="${esc(c.descriptions[score])}" class="h-9 rounded-lg border text-xs font-bold transition-colors ${
                      selected
                        ? activeCls
                        : "border-surface-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low"
                    }">${score}</button>`;
                  })
                  .join("")}
              </div>
              <div class="mt-1.5 text-[11px] text-on-surface-variant min-h-[16px]">
                ${val ? `Mức ${val}: ${esc(c.descriptions[val] || "")}` : "Chọn mức điểm từ 1 đến 5"}
              </div>
              ${
                needsEvidence || (alreadyCompleted && evVal)
                  ? `<div class="mt-2">
                       <div class="flex items-center justify-between text-[11px] ${
                         needsEvidence ? "text-amber-800 font-semibold" : "text-on-surface-variant"
                       }">
                         <span>Dẫn chứng cụ thể ${needsEvidence ? '<span class="text-error">*</span> (≥ 20 ký tự)' : ""}</span>
                         <span data-ev-count="${c.key}">${evVal.trim().length}/20</span>
                       </div>
                       <textarea data-ev-input="${c.key}" rows="2" maxlength="2000" ${
                         alreadyCompleted || state.busy ? "disabled" : ""
                       } placeholder="Nêu rõ sự việc, dự án, số liệu làm căn cứ cho mức ${val} điểm..." class="mt-1 w-full px-2.5 py-1.5 rounded-md border border-amber-300 bg-amber-50/30 text-xs text-on-surface disabled:bg-surface-container-low">${esc(evVal)}</textarea>
                     </div>`
                  : ""
              }
            </div>
          `;
        }).join("")}
      </div>

      <!-- Hộp đối chiếu điểm tổng kết vs Điểm gợi ý -->
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 rounded-xl bg-surface-container-lowest border border-surface-variant p-3.5 items-center">
        <div>
          <div class="text-[11px] text-on-surface-variant uppercase font-semibold">Điểm tổng kết quản lý chấm</div>
          <div class="mt-0.5 flex items-baseline gap-2">
            <span class="text-2xl font-extrabold text-primary">${displayTotal !== null && Number.isFinite(displayTotal) ? displayTotal.toFixed(2) : "--"}</span>
            <span class="text-xs text-on-surface-variant">/ 5.00</span>
          </div>
        </div>
        <div>
          <div class="text-[11px] text-on-surface-variant uppercase font-semibold">Xếp loại tự động</div>
          <div class="mt-1">
            <span class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold ${calc.gradeClass}">${esc(displayGrade)}</span>
          </div>
        </div>
        <div class="md:text-right">
          <div class="text-[11px] text-on-surface-variant uppercase font-semibold">Đối chiếu dữ liệu hệ thống</div>
          ${
            calc.hasSufficientData && calc.suggested !== null
              ? `<div class="mt-0.5 text-lg font-bold text-on-surface">
                   ${calc.suggested.toFixed(2)} <span class="text-xs font-normal text-on-surface-variant">/ 5.00</span>
                 </div>
                 ${
                   displayTotal !== null && Number.isFinite(displayTotal)
                     ? `<div class="text-[11px] ${
                         Math.abs(displayTotal - calc.suggested) >= 1.5
                           ? "text-rose-600 font-semibold"
                           : "text-emerald-700"
                       }">Độ lệch: ${(displayTotal - calc.suggested >= 0 ? "+" : "") + (displayTotal - calc.suggested).toFixed(2)} điểm</div>`
                     : ""
                 }`
              : `<div class="mt-1 text-xs font-medium text-amber-700">
                   ${esc(d.system_score_label || "Chưa có dữ liệu dự án trong kỳ")}
                 </div>`
          }
        </div>
      </div>

      <!-- Checkbox Hoàn cảnh đặc biệt / Yếu tố khách quan -->
      <div class="rounded-xl border border-purple-300/70 bg-purple-50/50 p-3.5">
        <label class="flex items-start gap-2.5 cursor-pointer">
          <input type="checkbox" data-special-circumstance ${state.is_special_circumstance ? "checked" : ""} ${alreadyCompleted || state.busy ? "disabled" : ""} class="mt-0.5 w-4 h-4 accent-purple-600" />
          <div class="text-xs">
            <span class="font-bold text-purple-900">Ghi nhận hoàn cảnh đặc biệt / Yếu tố khách quan</span>
            <span class="block text-purple-800/80 mt-0.5">Tích chọn nếu nhân sự gặp sự cố bất khả kháng (ốm đau, gia đình, thay đổi yêu cầu khách hàng...) làm ảnh hưởng chỉ số ngắn hạn.</span>
          </div>
        </label>
        ${
          state.is_special_circumstance
            ? `<label class="mt-2.5 block text-xs font-semibold text-purple-900">
                 Lý do hoàn cảnh đặc biệt <span class="text-error">*</span> (tối thiểu 20 ký tự)
                 <textarea data-special-reason rows="2" maxlength="3000" ${alreadyCompleted || state.busy ? "disabled" : ""} placeholder="Nêu rõ hoàn cảnh khách quan để HR nắm thông tin khi hậu kiểm..." class="mt-1 w-full px-2.5 py-2 rounded-lg border border-purple-300 bg-white text-xs text-on-surface">${esc(state.special_circumstance_reason)}</textarea>
               </label>`
            : ""
        }
      </div>

      <!-- Banner cảnh báo khi chênh lệch >= 1.50 điểm so với hệ thống -->
      ${
        displayFlagged && !state.is_special_circumstance
          ? `<div class="rounded-xl border-2 border-amber-500 bg-amber-50 p-3.5 text-amber-950">
               <div class="flex items-start gap-2">
                 <span class="text-base leading-none">⚠️</span>
                 <div class="flex-1">
                   <div class="text-xs font-bold uppercase tracking-wide text-amber-900">Cảnh báo chênh lệch điểm đánh giá (≥ 1.50 điểm so với hệ thống)</div>
                   <ul class="mt-1 list-disc list-inside text-xs space-y-0.5">
                     ${
                       calc.discrepancyReasons.length
                         ? calc.discrepancyReasons.map((r) => `<li>${esc(r)}</li>`).join("")
                         : `<li>Hồ sơ được gắn cờ chênh lệch để HR đối chiếu.</li>`
                     }
                   </ul>
                   <label class="mt-2.5 block text-xs font-semibold text-amber-950">
                     Giải trình ngắn gửi HR đối chiếu <span class="text-error">*</span> (tối thiểu 20 ký tự)
                     <textarea data-discrepancy-input rows="2" maxlength="3000" ${
                       alreadyCompleted || state.busy ? "disabled" : ""
                     } placeholder="Giải thích căn cứ thực tế cho sự chênh lệch điểm số..." class="mt-1 w-full px-2.5 py-2 rounded-lg border border-amber-300 bg-white text-xs text-on-surface">${esc(displayDiscrepancyNote)}</textarea>
                   </label>
                 </div>
               </div>
             </div>`
          : ""
      }

      <!-- 1 ô Nhận xét tổng hợp -->
      <label class="block text-xs font-semibold text-on-surface">
        Nhận xét tổng hợp của quản lý trực tiếp <span class="text-error">*</span>
        <textarea data-general-comment rows="3" maxlength="5000" ${
          alreadyCompleted || state.busy ? "disabled" : ""
        } placeholder="Tóm tắt điểm mạnh nổi bật, điểm cần cải thiện và định hướng công việc giai đoạn tới..." class="mt-1 w-full px-3 py-2 rounded-lg border border-surface-variant bg-surface-container-lowest text-xs text-on-surface disabled:bg-surface-container-low">${esc(currentGeneralComment)}</textarea>
      </label>

      <!-- Đề xuất của quản lý (3 phương án) -->
      <div class="rounded-xl bg-surface-container-lowest border border-surface-variant p-3.5">
        <div class="text-xs font-bold text-on-surface mb-2">Đề xuất của quản lý trực tiếp <span class="text-error">*</span></div>
        <div class="flex flex-wrap gap-2">
          ${MANAGER_EVALUATION_RESULTS.map((opt) => {
            const selected = currentResult === opt;
            const isContinue = opt === "Tiếp tục tái ký";
            const isConditional = opt === "Tái ký có điều kiện";
            const cls = selected
              ? isContinue
                ? "border-emerald-600 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-200"
                : isConditional
                  ? "border-amber-600 bg-amber-50 text-amber-800 ring-2 ring-amber-200"
                  : "border-rose-600 bg-rose-50 text-rose-800 ring-2 ring-rose-200"
              : "border-surface-variant text-on-surface hover:bg-surface-container-low";
            return `<button type="button" data-mgr-eval-result="${esc(opt)}" ${
              alreadyCompleted || state.busy ? "disabled" : ""
            } class="h-10 px-4 rounded-lg border text-xs font-bold transition-all ${cls}">${esc(opt)}</button>`;
          }).join("")}
        </div>

        ${
          calc.isLowScoreKeep
            ? `<div class="mt-3 rounded-lg border border-amber-400 bg-amber-50 p-3 text-xs text-amber-950">
                 <div class="font-bold">Nhắc nhở: Điểm tổng kết (${calc.totalScore.toFixed(2)}/5.00) đang dưới 2.50 nhưng bạn chọn "Tiếp tục tái ký".</div>
                 <label class="mt-2 flex items-center gap-2 cursor-pointer">
                   <input type="checkbox" data-low-score-confirm ${state.low_score_confirm ? "checked" : ""} class="w-4 h-4 accent-amber-600" />
                   <span>Tôi xác nhận vẫn đề xuất tiếp tục tái ký (hoặc có thể chọn "Tái ký có điều kiện" / tích "Hoàn cảnh đặc biệt" ở trên).</span>
                 </label>
               </div>`
            : ""
        }

        ${
          currentResult === "Tiếp tục tái ký" || currentResult === "Tái ký có điều kiện"
            ? `<div class="mt-3 space-y-3 pt-3 border-t border-surface-variant/70">
                 ${
                   currentResult === "Tái ký có điều kiện"
                     ? `<label class="block text-xs font-semibold text-amber-900">
                          Mục tiêu / KPI cần cải thiện trong kỳ tới <span class="text-error">*</span> (tối thiểu 10 ký tự)
                          <textarea data-conditional-goals rows="2" maxlength="3000" ${alreadyCompleted || state.busy ? "disabled" : ""} placeholder="VD: Đảm bảo 95% task đúng deadline và hoàn thành chứng chỉ chuyên môn trong 3 tháng đầu..." class="mt-1 w-full px-2.5 py-2 rounded-lg border border-amber-300 bg-amber-50/40 text-xs text-on-surface">${esc(state.conditional_goals)}</textarea>
                        </label>`
                     : ""
                 }
                 <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                   <label class="block text-xs text-on-surface-variant">
                     Loại hợp đồng đề xuất <span class="text-error">*</span>
                     <select data-proposed-contract-type ${
                       alreadyCompleted || state.busy ? "disabled" : ""
                     } class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-xs text-on-surface disabled:bg-surface-container-low">
                       ${PROPOSED_CONTRACT_OPTIONS.map(
                         (opt) =>
                           `<option value="${esc(opt)}" ${currentProposedType === opt ? "selected" : ""}>${esc(opt)}</option>`,
                       ).join("")}
                     </select>
                   </label>
                   <label class="block text-xs text-on-surface-variant">
                     Đề xuất lương / vị trí (nếu có)
                     <input type="text" data-proposed-salary-note maxlength="255" ${
                       alreadyCompleted || state.busy ? "disabled" : ""
                     } value="${esc(currentProposedSalary)}" placeholder="VD: Giữ nguyên bậc lương hoặc đề xuất tăng 10%..." class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-xs text-on-surface disabled:bg-surface-container-low" />
                   </label>
                 </div>
               </div>`
            : ""
        }

        ${
          currentResult === "Không tiếp tục tái ký"
            ? `<div class="mt-3 space-y-3 pt-3 border-t border-surface-variant/70">
                 ${
                   calc.isHighScoreReject
                     ? `<label class="block text-xs font-semibold text-rose-900 rounded-lg border border-rose-300 bg-rose-50 p-3">
                          Nhân sự đạt điểm cao (${calc.totalScore.toFixed(2)}/5.00 ≥ 3.50) — Bắt buộc nhập Lý do từ chối tái ký <span class="text-error">*</span> (tối thiểu 20 ký tự)
                          <textarea data-high-score-reject-reason rows="2" maxlength="3000" ${alreadyCompleted || state.busy ? "disabled" : ""} placeholder="VD: Cơ cấu lại phòng ban, cắt giảm định biên vị trí..." class="mt-1.5 w-full px-2.5 py-2 rounded-lg border border-rose-300 bg-white text-xs text-on-surface">${esc(state.high_score_reject_reason)}</textarea>
                        </label>`
                     : ""
                 }
                 <label class="block text-xs text-on-surface-variant">
                   Nhóm lý do chính <span class="text-error">*</span>
                   <select data-reject-reason-group ${
                     alreadyCompleted || state.busy ? "disabled" : ""
                   } class="mt-1 w-full h-9 px-2.5 rounded-lg border border-surface-variant bg-surface-container-lowest text-xs text-on-surface disabled:bg-surface-container-low">
                     <option value="">-- Chọn nhóm lý do --</option>
                     ${REJECT_REASON_GROUPS.map(
                       (g) =>
                         `<option value="${esc(g)}" ${currentRejectGroup === g ? "selected" : ""}>${esc(g)}</option>`,
                     ).join("")}
                   </select>
                 </label>
                 <label class="block text-xs text-on-surface-variant">
                   Lý do chi tiết không tái ký <span class="text-error">*</span>
                   <textarea data-mgr-eval-note rows="3" maxlength="5000" ${
                     alreadyCompleted || state.busy ? "disabled" : ""
                   } placeholder="Nêu rõ lý do chi tiết làm cơ sở để HR thực hiện thủ tục kết thúc hợp đồng..." class="mt-1 w-full px-3 py-2 rounded-lg border border-surface-variant bg-surface-container-lowest text-xs text-on-surface disabled:bg-surface-container-low">${esc(currentNote)}</textarea>
                 </label>
               </div>`
            : ""
        }
      </div>
    </section>
  `;
};

const render = () => {
  const node = container();
  if (!node || !state.caseId) return;
  document.body.appendChild(node);

  const d = state.detail || {};
  const payload = state.item?.payload || {};
  const existing = d.evaluations?.manager || null;
  const alreadyCompleted =
    Boolean(existing?.result) && existing.result !== "Yêu cầu bổ sung";

  node.innerHTML = `
    <div class="bg-surface-container-lowest rounded-2xl shadow-2xl border border-surface-variant w-[1080px] max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1.5rem)] flex flex-col overflow-hidden">
      <!-- Header -->
      <div class="flex items-start justify-between gap-3 px-5 py-4 border-b border-surface-variant bg-surface-container-lowest shrink-0">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <p class="text-xs font-bold uppercase tracking-wide text-primary">Đánh giá nhân viên tái ký hợp đồng</p>
            ${
              d.is_snapshot_frozen
                ? `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">Đã đóng băng Snapshot</span>`
                : `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 text-sky-800 border border-sky-200">Đối chiếu 4 nguồn dữ liệu thực tế</span>`
            }
          </div>
          <h2 class="mt-1 text-lg font-bold text-on-surface">Phiếu đánh giá của quản lý trực tiếp</h2>
          <p class="mt-0.5 text-xs text-on-surface-variant">Hoàn thành đánh giá, chọn đề xuất và gửi kết quả trực tiếp về HR phụ trách hồ sơ.</p>
        </div>
        <button type="button" data-mgr-modal-close class="h-8 w-8 rounded-lg hover:bg-surface-container-high text-on-surface-variant" aria-label="Đóng">✕</button>
      </div>

      <!-- Body -->
      <div class="flex-1 overflow-y-auto p-5 space-y-4">
        ${
          state.loading
            ? `<div class="py-14 text-center text-sm text-on-surface-variant">Đang tổng hợp dữ liệu quá trình làm việc, chấm công &amp; tiến độ dự án...</div>`
            : `
              ${renderBlock1(d, payload, alreadyCompleted)}
              ${renderBlock2(d)}
              ${renderBlock3(d, alreadyCompleted)}
              ${renderBlock4(d, existing, alreadyCompleted)}
            `
        }
      </div>

      <!-- Footer -->
      <div class="px-5 py-3.5 border-t border-surface-variant bg-surface-container-lowest flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
        <div data-mgr-eval-message class="text-xs font-medium ${
          state.message
            ? state.isError
              ? "text-error"
              : "text-primary"
            : alreadyCompleted
              ? "text-emerald-700"
              : "hidden"
        }">${esc(
          state.message ||
            (alreadyCompleted
              ? "Đã gửi kết quả đánh giá và đóng băng dữ liệu về HR phụ trách hồ sơ."
              : ""),
        )}</div>
        <div class="flex justify-end gap-2 ml-auto">
          <button type="button" data-mgr-modal-close class="h-9 px-4 rounded-lg border border-surface-variant text-xs font-semibold text-on-surface hover:bg-surface-container-low">Đóng</button>
          ${
            alreadyCompleted || state.loading
              ? ""
              : `<button type="button" data-mgr-eval-submit class="h-9 px-5 rounded-lg bg-primary text-on-primary text-xs font-bold shadow-sm hover:opacity-95 disabled:opacity-50" ${
                  state.busy ? "disabled" : ""
                }>${state.busy ? "Đang gửi kết quả..." : "Duyệt & gửi kết quả về HR"}</button>`
          }
        </div>
      </div>
    </div>
  `;

  node.classList.remove("hidden");
  node.classList.add("flex");

  bindEvents(node, d, alreadyCompleted);
};

const bindEvents = (node, d, alreadyCompleted) => {
  node.querySelectorAll("[data-mgr-modal-close]").forEach((btn) =>
    btn.addEventListener("click", closeModal),
  );

  // Quick modals for Work History & Project Members
  node.querySelector("[data-open-quick-wh]")?.addEventListener("click", () => {
    openWorkProjectQuickModal({
      mode: "WORK_HISTORY",
      employeeId: d.employee_id,
      employeeLabel: `${d.employee_name || ""} (${d.employee_code || ""})`,
      onSaved: () => void loadDetail(),
    });
  });
  node.querySelector("[data-open-quick-pm]")?.addEventListener("click", () => {
    openWorkProjectQuickModal({
      mode: "PROJECT_MEMBER",
      employeeId: d.employee_id,
      employeeLabel: `${d.employee_name || ""} (${d.employee_code || ""})`,
      onSaved: () => void loadDetail(),
    });
  });

  if (alreadyCompleted || state.busy) return;

  // Project ratings
  node.querySelectorAll("[data-proj-rate]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pmId = btn.getAttribute("data-proj-rate");
      const val = btn.getAttribute("data-rate-val");
      state.projectRatings[pmId] = {
        ...(state.projectRatings[pmId] || {}),
        manager_rating: val,
      };
      state.message = "";
      state.isError = false;
      render();
    });
  });

  node.querySelectorAll("[data-proj-note]").forEach((el) => {
    el.addEventListener("input", (e) => {
      const pmId = el.getAttribute("data-proj-note");
      state.projectRatings[pmId] = {
        ...(state.projectRatings[pmId] || {}),
        manager_note: e.target.value,
      };
    });
  });

  // 4 Criteria scores
  node.querySelectorAll("[data-score-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-score-key");
      const val = Number(btn.getAttribute("data-score-val"));
      state.scores[key] = val;
      state.message = "";
      state.isError = false;
      render();
    });
  });

  // Criterion evidence inputs (update state & counter in-place without losing focus)
  node.querySelectorAll("[data-ev-input]").forEach((el) => {
    el.addEventListener("input", (e) => {
      const key = el.getAttribute("data-ev-input");
      state.criterionEvidences[key] = e.target.value;
      const counter = node.querySelector(`[data-ev-count="${key}"]`);
      if (counter) counter.textContent = `${e.target.value.trim().length}/20`;
    });
  });

  // Discrepancy explanation
  node.querySelector("[data-discrepancy-input]")?.addEventListener("input", (e) => {
    state.discrepancy_explanation = e.target.value;
  });

  // General comment
  node.querySelector("[data-general-comment]")?.addEventListener("input", (e) => {
    state.general_comment = e.target.value;
  });

  // Recommendation buttons
  node.querySelectorAll("[data-mgr-eval-result]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.result = btn.getAttribute("data-mgr-eval-result") || "";
      state.message = "";
      state.isError = false;
      render();
    });
  });

  node.querySelector("[data-special-circumstance]")?.addEventListener("change", (e) => {
    state.is_special_circumstance = Boolean(e.target.checked);
    render();
  });
  node.querySelector("[data-special-reason]")?.addEventListener("input", (e) => {
    state.special_circumstance_reason = e.target.value;
  });
  node.querySelector("[data-low-score-confirm]")?.addEventListener("change", (e) => {
    state.low_score_confirm = Boolean(e.target.checked);
  });
  node.querySelector("[data-conditional-goals]")?.addEventListener("input", (e) => {
    state.conditional_goals = e.target.value;
  });
  node.querySelector("[data-high-score-reject-reason]")?.addEventListener("input", (e) => {
    state.high_score_reject_reason = e.target.value;
  });

  node.querySelector("[data-proposed-contract-type]")?.addEventListener("change", (e) => {
    state.proposed_contract_type = e.target.value;
  });
  node.querySelector("[data-proposed-salary-note]")?.addEventListener("input", (e) => {
    state.proposed_salary_note = e.target.value;
  });
  node.querySelector("[data-reject-reason-group]")?.addEventListener("change", (e) => {
    state.reject_reason_group = e.target.value;
  });
  node.querySelector("[data-mgr-eval-note]")?.addEventListener("input", (e) => {
    state.note = e.target.value;
  });

  node
    .querySelector("[data-mgr-eval-submit]")
    ?.addEventListener("click", submitModal);
};

const loadDetail = async () => {
  state.loading = true;
  render();
  try {
    const res = await api.get(
      `/contract-renewals/evaluations/${encodeURIComponent(state.caseId)}`,
    );
    state.detail = res.data?.data || {};
    // Prefill existing project ratings if any
    const projects = Array.isArray(state.detail.projects)
      ? state.detail.projects
      : [];
    projects.forEach((p) => {
      if (!state.projectRatings[p.id]) {
        state.projectRatings[p.id] = {
          manager_rating: p.manager_rating || "",
          manager_note: p.manager_note || "",
        };
      }
    });
  } catch (error) {
    state.message =
      error.response?.data?.message || "Không thể tải chi tiết yêu cầu đánh giá.";
    state.isError = true;
  } finally {
    state.loading = false;
    render();
  }
};

const showValidationError = (msg) => {
  state.message = msg;
  state.isError = true;
  const node = container();
  const bodyEl = node?.querySelector(".overflow-y-auto");
  const prevScroll = bodyEl ? bodyEl.scrollTop : 0;
  render();
  const nextBodyEl = container()?.querySelector(".overflow-y-auto");
  if (nextBodyEl) nextBodyEl.scrollTop = prevScroll;
  showToastMessage(msg, "error");
};

const submitModal = async () => {
  if (state.busy || !state.caseId) return;
  try {
    const d = state.detail || {};
    const projects = Array.isArray(d.projects) ? d.projects : [];

    // Luật 1: Xác nhận 100% dự án
    const projectRatingsPayload = [];
    for (const p of projects) {
      const entry = state.projectRatings[p.id] || {};
      if (!entry.manager_rating) {
        showValidationError(`Vui lòng xác nhận mức độ hoàn thành cho dự án "${p.project_name}".`);
        return;
      }
      if (entry.manager_rating === "NOT_MET" && String(entry.manager_note || "").trim().length < 5) {
        showValidationError(`Dự án "${p.project_name}" chọn "Chưa đạt" — bắt buộc nhập ghi chú lý do.`);
        return;
      }
      projectRatingsPayload.push({
        project_member_id: Number(p.id),
        project_id: Number(p.project_id),
        manager_rating: entry.manager_rating,
        manager_note: String(entry.manager_note || "").trim(),
      });
    }

    // Luật 2 & 3a: Chấm điểm 4 tiêu chí & dẫn chứng cho 1-2 hoặc 5
    for (const c of SCORE_CRITERIA) {
      const val = Number(state.scores[c.key] || 0);
      if (val < 1 || val > 5) {
        showValidationError(`Vui lòng chọn điểm (1–5) cho tiêu chí "${c.label}".`);
        return;
      }
      if (val <= 2 || val >= 5) {
        const ev = String(state.criterionEvidences[c.key] || "").trim();
        if (ev.length < 20) {
          showValidationError(`Tiêu chí "${c.label}" chấm ${val} điểm — bắt buộc nhập dẫn chứng tối thiểu 20 ký tự.`);
          return;
        }
      }
    }

    if (!MANAGER_EVALUATION_RESULTS.includes(state.result)) {
      showValidationError(
        "Vui lòng chọn đề xuất: Tiếp tục tái ký, Tái ký có điều kiện hoặc Không tiếp tục tái ký.",
      );
      return;
    }

    if (
      state.is_special_circumstance &&
      String(state.special_circumstance_reason || "").trim().length < 20
    ) {
      showValidationError("Vui lòng nhập Lý do hoàn cảnh đặc biệt tối thiểu 20 ký tự.");
      return;
    }

    const calc = computeWeightedSummary();
    if (calc.isLowScoreKeep && !state.low_score_confirm) {
      showValidationError(
        "Điểm dưới 2.50 nhưng chọn Tiếp tục tái ký — vui lòng tích xác nhận hoặc chọn Hoàn cảnh đặc biệt.",
      );
      return;
    }
    if (
      calc.isHighScoreReject &&
      String(state.high_score_reject_reason || "").trim().length < 20
    ) {
      showValidationError(
        "Điểm >= 3.50 nhưng đề xuất Không tiếp tục tái ký — bắt buộc nhập Lý do từ chối tái ký (tối thiểu 20 ký tự).",
      );
      return;
    }
    if (
      calc.discrepancyFlagged &&
      !state.is_special_circumstance &&
      String(state.discrepancy_explanation || "").trim().length < 20
    ) {
      showValidationError(
        "Điểm đánh giá lệch từ 1.50 điểm trở lên so với dữ liệu hệ thống — vui lòng nhập giải trình tối thiểu 20 ký tự.",
      );
      return;
    }

    const generalComment = String(state.general_comment || "").trim();
    if (!generalComment) {
      showValidationError("Vui lòng nhập nhận xét tổng hợp của quản lý trực tiếp.");
      return;
    }

    const isContinueChoice =
      state.result === "Tiếp tục tái ký" || state.result === "Tái ký có điều kiện";
    if (state.result === "Tái ký có điều kiện") {
      if (String(state.conditional_goals || "").trim().length < 10) {
        showValidationError(
          "Vui lòng nhập Mục tiêu / KPI cần cải thiện trong kỳ tới (tối thiểu 10 ký tự).",
        );
        return;
      }
    }
    if (isContinueChoice) {
      if (!String(state.proposed_contract_type || "").trim()) {
        showValidationError("Vui lòng chọn loại hợp đồng đề xuất.");
        return;
      }
    } else {
      if (!String(state.reject_reason_group || "").trim()) {
        showValidationError("Vui lòng chọn nhóm lý do chính khi không tiếp tục tái ký.");
        return;
      }
      if (
        String(state.note || "").trim().length < 10 &&
        String(state.high_score_reject_reason || "").trim().length < 10
      ) {
        showValidationError("Vui lòng nhập lý do chi tiết không tái ký (tối thiểu 10 ký tự).");
        return;
      }
    }

    const confirmed = await confirmAction(
      `Xác nhận gửi phiếu đánh giá (${calc.totalScore?.toFixed(2)}/5.0 · ${calc.grade}) với đề xuất “${state.result}” về HR phụ trách hồ sơ ${d.case_code || state.caseId}?`,
      "Xác nhận duyệt & gửi về HR",
    );
    if (!confirmed) return;

    state.busy = true;
    state.message = "Đang lưu đánh giá, đóng băng dữ liệu & gửi về HR...";
    state.isError = false;
    render();

    const res = await api.post(
      `/contract-renewals/evaluations/${encodeURIComponent(state.caseId)}/manager`,
      {
        result: state.result,
        scores: { ...state.scores },
        criterion_evidences: { ...state.criterionEvidences },
        project_ratings: projectRatingsPayload,
        is_special_circumstance: Boolean(state.is_special_circumstance),
        special_circumstance_reason: state.is_special_circumstance
          ? String(state.special_circumstance_reason || "").trim()
          : null,
        conditional_goals:
          state.result === "Tái ký có điều kiện"
            ? String(state.conditional_goals || "").trim()
            : null,
        high_score_reject_reason: calc.isHighScoreReject
          ? String(state.high_score_reject_reason || "").trim()
          : null,
        low_score_confirm: Boolean(state.low_score_confirm),
        discrepancy_explanation: calc.discrepancyFlagged
          ? String(state.discrepancy_explanation || "").trim() || null
          : null,
        general_comment: generalComment,
        proposed_contract_type: isContinueChoice
          ? state.proposed_contract_type
          : null,
        proposed_salary_note: isContinueChoice
          ? String(state.proposed_salary_note || "").trim() || null
          : null,
        reject_reason_group:
          state.result === "Không tiếp tục tái ký"
            ? state.reject_reason_group
            : null,
        note:
          state.result === "Không tiếp tục tái ký"
            ? String(state.note || state.high_score_reject_reason || "").trim()
            : generalComment,
      },
      { timeout: 30000 },
    );

    const notifId = state.item?.id;
    if (notifId) {
      await api
        .patch(`/api/v1/notifications/${encodeURIComponent(notifId)}/resolve`)
        .catch(() => null);
      window.dispatchEvent(
        new CustomEvent("hrm:notification-resolved", {
          detail: { id: notifId, type: state.item?.type },
        }),
      );
    }
    const hrName = res.data?.data?.recipient_hr?.full_name;
    const submittedData = res.data?.data || {};
    closeModal();
    showToastMessage(
      hrName
        ? `Đã gửi phiếu đánh giá (${submittedData.scores?.total_score ?? ""}/5.0 · ${submittedData.result}) về HR phụ trách: ${hrName}.`
        : `Đã gửi phiếu đánh giá (${submittedData.result}) về HR.`,
    );
    window.dispatchEvent(
      new CustomEvent("hrm:manager-evaluation-submitted", {
        detail: submittedData,
      }),
    );
  } catch (error) {
    console.error("[manager-evaluation-modal] submit failed:", error);
    state.busy = false;
    state.message =
      error?.response?.data?.message ||
      (error?.code === "ECONNABORTED"
        ? "Hết thời gian chờ máy chủ khi gửi kết quả đánh giá. Vui lòng thử lại."
        : "Không thể gửi kết quả đánh giá. Vui lòng thử lại.");
    state.isError = true;
    render();
    showToastMessage(state.message, "error");
  }
};

export const openManagerEvaluationModal = (item) => {
  const caseId = Number(
    item?.payload?.renewal_case_id || item?.target_id || item?.case_id || 0,
  );
  if (!caseId) return false;
  document.getElementById("hrmNotificationDropdown")?.classList.add("hidden");
  resetState();
  state.caseId = caseId;
  state.item = item || null;
  ensureContainer();
  render();
  void loadDetail();
  return true;
};
