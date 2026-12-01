import {
  renderHrEvaluationPanel,
  renderManagerEvaluationSection,
} from "./contract-renewals/evaluation-templates.js";
import { renderProposalPanel } from "./contract-renewals/proposal-templates.js";
import { renderProposalReviewPanels } from "./contract-renewals/proposal-review-templates.js";
import { renderContractDraftPanels } from "./contract-renewals/contract-draft-templates.js";
import { renderCaseDetailPanel } from "./contract-renewals/case-detail-templates.js";
import {
  renderEvaluationArea,
  renderIntentArea,
  renderResponseArea,
} from "./contract-renewals/intent-area-templates.js";
import { renderRenewalDraftComparison } from "./contract-renewals/contract-draft-templates.js";
import { esc, fmtDate, fmtMoney } from "./contract-renewals/format.js";

const first = (value) => (Array.isArray(value?.items) ? value.items[0] : null) || {};

const row = (label, value) => `
  <div class="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3 py-1.5 border-b border-surface-variant/60 last:border-0">
    <div class="w-full sm:w-[150px] shrink-0 text-label-sm text-on-surface-variant">${esc(label)}</div>
    <div class="flex-1 font-body-sm text-body-sm text-on-surface break-words">${esc(value || "-")}</div>
  </div>`;

const createCaseHint = (data) => {
  if (data.case_id) {
    return "Hồ sơ tái ký đã được tạo. Tiếp tục kiểm tra hồ sơ và gửi thông báo cho nhân viên.";
  }
  if (data.can_create_case) {
    return "Hợp đồng đủ điều kiện tái ký. Nhấn Bắt đầu tái ký để tạo hồ sơ.";
  }
  const reasons = first(data.groups?.current_contract).eligibility?.reasons || [];
  return reasons.length
    ? `Chưa đủ điều kiện tạo hồ sơ: ${esc(reasons.join("; "))}`
    : "Không thể tạo hồ sơ tái ký cho hợp đồng này.";
};

const card = (index, title, subtitle, body, badge = "") => `
  <section class="bg-surface-container-lowest rounded-lg shadow-sm border border-surface-variant overflow-hidden">
    <div class="px-space-md py-space-sm border-b border-surface-variant flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <h2 class="font-headline-sm text-headline-sm text-on-surface font-bold">${index}. ${esc(title)}</h2>
        <p class="font-body-sm text-body-sm text-on-surface-variant mt-0.5">${esc(subtitle)}</p>
      </div>
      ${badge ? `<div class="flex flex-wrap items-center gap-2">${badge}</div>` : ""}
    </div>
    <div class="px-space-md py-space-md">${body}</div>
  </section>`;

const badge = (text, className = "bg-primary-fixed text-on-primary-fixed") =>
  `<span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm ${className}">${esc(text || "-")}</span>`;

export const renderEmployeeArea = (data) => {
  const e = first(data.groups?.employee_profile);
  const body = `
    <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-space-md">
      ${row("Mã nhân viên", e.employee_code)}
      ${row("Họ tên", e.full_name)}
      ${row("Giới tính", e.gender)}
      ${row("Ngày sinh", fmtDate(e.dob))}
      ${row("Phòng ban", e.department_name)}
      ${row("Chức danh", e.position_name)}
      ${row("Cấp bậc", e.grade_level)}
      ${row("Trạng thái làm việc", e.work_status)}
      ${row("Ngày vào làm", fmtDate(e.hire_date))}
      ${row("Ngày nghỉ việc", fmtDate(e.resign_date))}
      ${row("Điện thoại", e.phone)}
      ${row("Email", e.email)}
      ${row("Địa chỉ", e.address)}
      ${row("CCCD/CMND", e.citizen_id)}
      ${row("Mã thuế", e.tax_code)}
      ${row("Tài khoản ngân hàng", e.bank_account)}
      ${row("Ngân hàng", e.bank_name)}
      ${row("Số người phụ thuộc", e.dependents_count)}
      ${row("Mã quản lý", e.manager_code)}
      ${row("Người quản lý", e.manager_name || e.manager_id)}
      ${row("Mô tả công việc", e.job_description)}
    </div>`;
  return card(
    "A",
    "Thông tin nhân viên",
    "Thông tin được lấy từ hồ sơ nhân sự hiện có; không tạo dữ liệu mẫu.",
    body,
    badge(e.employee_code || "Chưa có mã NV"),
  );
};

export const renderOldContractArea = (data, contractId) => {
  const c = first(data.groups?.current_contract);
  const compensation = first(data.groups?.current_contract?.compensation);
  const file = first(data.groups?.related_files?.contract_files);
  const changes = data.groups?.contract_history?.contract_changes?.items || [];
  const canViewSalary = Boolean(data.permissions?.view_salary);
  const canViewFile = Boolean(data.permissions?.view_files);
  const body = `
    <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-space-md">
      ${row("Mã hợp đồng", c.contract_code)}
      ${row("Loại hợp đồng", c.contract_type)}
      ${row("Từ ngày", fmtDate(c.start_date))}
      ${row("Đến ngày", fmtDate(c.end_date))}
      ${row("Trạng thái", c.status)}
      ${row("Người tạo bản gốc", c.created_by_name || c.creator_name)}
    </div>
    <div class="mt-3 rounded-lg bg-surface-container-low p-3">
      <div class="font-label-md text-label-md text-on-surface mb-1">Thông tin lương hợp đồng gốc</div>
      ${
        canViewSalary
          ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-x-space-md">
              ${row("Lương ký trên hợp đồng", fmtMoney(compensation.contract_signed_salary))}
              ${row("Lương bảo hiểm", fmtMoney(compensation.contract_insurance_salary))}
              ${row("Lương cơ bản", fmtMoney(compensation.salary))}
              ${row("Phụ cấp ăn ca/xăng xe", fmtMoney(compensation.meal_fuel_allowance))}
              ${row("Phụ cấp chức danh", fmtMoney(compensation.position_allowance))}
            </div>`
          : `<div class="font-body-sm text-body-sm text-on-surface-variant">Bạn không có quyền xem thông tin lương.</div>`
      }
    </div>
    <div class="mt-3 rounded-lg bg-surface-container-low p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div class="font-body-sm text-body-sm text-on-surface">
        <div class="font-label-md text-label-md text-on-surface mb-1">File hợp đồng gốc</div>
        <div>${esc(file.file_name || "Chưa có file lưu trong hệ thống")}${file.version_no ? ` · phiên bản ${esc(file.version_no)}` : ""}</div>
      </div>
      ${
        canViewFile && file.id
          ? `<button id="crpViewOldFile" type="button" data-contract-id="${esc(contractId)}" class="h-9 px-3 rounded border border-surface-variant hover:bg-surface-container">Xem file hợp đồng gốc</button>`
          : ""
      }
    </div>
    <div class="mt-3 rounded-lg border border-surface-variant p-3">
      <div class="font-label-md text-label-md text-on-surface mb-2">Lịch sử thay đổi hợp đồng gốc</div>
      ${
        changes.length
          ? `<div class="flex flex-col gap-1.5">${changes
              .map(
                (item) =>
                  `<div class="font-body-sm text-body-sm text-on-surface-variant">${esc(item.occurred_at || "-")} · ${esc(item.kind || "-")} · ${esc(item.status || "-")}${item.note ? ` · ${esc(item.note)}` : ""}</div>`,
              )
              .join("")}</div>`
          : `<div class="font-body-sm text-body-sm text-on-surface-variant">Chưa có lịch sử thay đổi được lưu.</div>`
      }
    </div>`;
  return card(
    "B",
    "Hợp đồng gốc",
    "Hợp đồng hiện hành được dùng làm nguồn; bản dự thảo mới sẽ không ghi đè hợp đồng này.",
    body,
    badge(c.contract_code || `HĐ #${contractId}`),
  );
};

export const renderNewContractArea = (data) => {
  const comparison = renderRenewalDraftComparison(data, {});
  const actions = `
    <div class="mt-3 flex flex-wrap items-center gap-2">
      ${data.case_id ? `<button id="crpOpenProposal" type="button" class="h-9 px-4 rounded border border-surface-variant font-label-md text-label-md">Bổ sung thông tin hợp đồng</button>` : ""}
    </div>`;
  return card(
    "C",
    "Chuẩn bị hợp đồng mới",
    "Bản dự thảo được tạo riêng từ hợp đồng gốc và chỉ trở thành hợp đồng mới sau phê duyệt, ký và hoàn tất.",
    `${comparison}${actions}`,
    badge(data.draft_contract?.contract_code || "Chưa có bản dự thảo"),
  );
};

export const stepNumber = (value) => {
  const match = String(value || "").match(/STEP_(\d+)/);
  return match ? Number(match[1]) : 0;
};

const isManagerContinueRec = (val) => {
  const s = String(val || "").trim();
  return s === "Tiếp tục tái ký" || s === "Đề xuất tiếp tục sử dụng";
};

const isManagerStopRec = (val) => {
  const s = String(val || "").trim();
  return s === "Không tiếp tục tái ký" || s === "Không đề xuất tiếp tục sử dụng";
};

const buildWorkflowFlow = (current) => {
  const hasCase = Boolean(current.case_id);
  const step = stepNumber(current.current_stage);
  const caseStatus = String(current.case_status || "").toUpperCase();
  const resultCode = String(current.result_code || "").toUpperCase();
  const sent = Boolean(current.intent_request_sent_at || current.intent_log_id);
  const intent = String(current.employee_intent || "").trim();
  const responded = Boolean(current.employee_responded_at || intent);
  const agreed = intent === "Đồng ý";
  const declined = intent === "Không đồng ý" || resultCode === "EMPLOYEE_DECLINED";
  const managerRec = String(current.manager_recommendation || "").trim();
  const managerEvaluated = Boolean(managerRec || current.manager_evaluated_at);
  const managerStop = isManagerStopRec(managerRec) || resultCode === "COMPANY_NOT_RENEWED";
  const managerContinue = isManagerContinueRec(managerRec);
  const proposalStatus = String(current.proposal_status || "").toUpperCase();
  const cbStatus = String(current.cb_review_status || "").toUpperCase();
  const approvalStatus = String(current.approval_status || "").toUpperCase();
  const draftStatus = String(current.draft_status || "").toUpperCase();
  const reviewStatus = String(current.employee_review_status || "").toUpperCase();
  const signStatus = String(current.sign_status || "").toUpperCase();
  const isNotRenewed = caseStatus === "NOT_RENEWED";
  const isRejected = caseStatus === "REJECTED" || resultCode === "COMPANY_REJECTED";
  const isCompleted =
    !isNotRenewed &&
    !isRejected &&
    (caseStatus === "COMPLETED" ||
      resultCode === "RENEWED" ||
      String(current.completion_status || "").toUpperCase() === "COMPLETED");

  // Nhánh 1: Nhân viên từ chối tái ký
  if (hasCase && declined) {
    return [
      { label: "Tạo hồ sơ & gửi yêu cầu", state: "done" },
      { label: "Nhân viên phản hồi (Không đồng ý)", state: "done" },
      {
        label: "HR tiếp nhận & thông báo kết thúc HĐ",
        state: isNotRenewed ? "done" : "active",
      },
      {
        label: "Đóng hồ sơ (kết thúc theo thời hạn)",
        state: isNotRenewed ? "done" : "pending",
      },
    ];
  }

  // Nhánh 2: Quản lý trực tiếp đề xuất không tiếp tục tái ký
  if (hasCase && managerStop) {
    return [
      { label: "Tạo hồ sơ & gửi yêu cầu", state: "done" },
      { label: "Nhân viên phản hồi (Đồng ý)", state: "done" },
      { label: "Quản lý trực tiếp đánh giá (Không tái ký)", state: "done" },
      {
        label: "HR xác nhận & thông báo kết thúc HĐ",
        state: isNotRenewed ? "done" : "active",
      },
      {
        label: "Đóng hồ sơ (không tái ký)",
        state: isNotRenewed ? "done" : "pending",
      },
    ];
  }

  // Nhánh 3: Quản lý trực tiếp từ chối đơn đề xuất tái ký
  if (hasCase && isRejected) {
    const steps = [
      { label: "Tạo hồ sơ & gửi yêu cầu", state: "done" },
      { label: "Nhân viên phản hồi (Đồng ý)", state: "done" },
      { label: "Quản lý trực tiếp đánh giá", state: "done" },
      { label: "HR lập đề xuất", state: "done" },
    ];
    if (cbStatus) steps.push({ label: "C&B kiểm tra lương", state: "done" });
    steps.push(
      { label: "Quản lý duyệt đơn (Từ chối)", state: "done" },
      { label: "Đóng hồ sơ (từ chối tái ký)", state: "done" },
    );
    return steps;
  }

  // Nhánh 4: Luồng tái ký chuẩn (chưa phản hồi hoặc đã đồng ý)
  const proposalUsedOrUpcoming =
    !hasCase ||
    step < 9 ||
    Boolean(proposalStatus) ||
    Boolean(approvalStatus);
  const showCb = Boolean(cbStatus) || proposalStatus === "CB_REVIEW" || step === 7;
  const proposalSubmitted =
    ["SUBMITTED", "CB_REVIEW", "APPROVAL", "CLOSED"].includes(proposalStatus) ||
    approvalStatus === "APPROVED" ||
    step >= 7 ||
    isCompleted;
  const approvalDone =
    approvalStatus === "APPROVED" || step >= 9 || isCompleted;
  const draftDone =
    ["SUBMITTED_FOR_REVIEW", "AGREED", "COMPLETED"].includes(draftStatus) ||
    Boolean(reviewStatus) ||
    step >= 10 ||
    isCompleted;
  const reviewDone =
    reviewStatus === "AGREED" || step >= 11 || isCompleted;

  const steps = [
    {
      label: "Tạo hồ sơ & gửi yêu cầu",
      state: !hasCase
        ? "pending"
        : sent || responded
          ? "done"
          : "active",
    },
    {
      label: agreed ? "Nhân viên phản hồi (Đồng ý)" : "Nhân viên phản hồi",
      state: responded ? "done" : sent ? "active" : "pending",
    },
    {
      label: managerContinue
        ? "Quản lý trực tiếp đánh giá (Tiếp tục)"
        : "Quản lý trực tiếp đánh giá",
      state: managerEvaluated
        ? "done"
        : responded && agreed
          ? "active"
          : "pending",
    },
  ];

  if (proposalUsedOrUpcoming) {
    steps.push({
      label: "HR lập đề xuất",
      state: proposalSubmitted
        ? "done"
        : managerContinue || proposalStatus === "DRAFT" || proposalStatus === "RETURNED_FOR_SUPPLEMENT"
          ? "active"
          : "pending",
    });
    if (showCb) {
      steps.push({
        label: "C&B kiểm tra lương",
        state:
          cbStatus === "CONFIRMED" || step >= 8 || isCompleted
            ? "done"
            : step === 7 || proposalStatus === "CB_REVIEW"
              ? "active"
              : "pending",
      });
    }
    steps.push({
      label: "Quản lý duyệt đơn",
      state: approvalDone
        ? "done"
        : proposalStatus === "APPROVAL" || step === 8
          ? "active"
          : "pending",
    });
  }

  steps.push(
    {
      label: "Soạn thảo HĐ mới",
      state: draftDone
        ? "done"
        : approvalDone || step === 9 || (managerContinue && !proposalUsedOrUpcoming)
          ? "active"
          : "pending",
    },
    {
      label: "Nhân viên xem xét HĐ",
      state: reviewDone
        ? "done"
        : draftDone || step === 10
          ? "active"
          : "pending",
    },
    {
      label: "Ký & hoàn tất tái ký",
      state: isCompleted
        ? "done"
        : reviewDone || step === 11 || signStatus === "READY_TO_SIGN"
          ? "active"
          : "pending",
    },
  );

  // Đảm bảo chỉ có tối đa 1 bước đang xử lý (màu vàng) để nhìn rõ tiến độ
  let activeAssigned = false;
  return steps.map((item) => {
    if (item.state !== "active") return item;
    if (activeAssigned) return { ...item, state: "pending" };
    activeAssigned = true;
    return item;
  });
};

export const renderActionArea = (data) => `
  <div class="flex flex-wrap items-center gap-space-sm mb-space-md">
    <button id="crpRefresh" type="button" class="inline-flex items-center gap-1 rounded-full border border-outline-variant px-space-md py-space-xs font-label-sm text-label-sm text-on-surface-variant hover:bg-surface-container-low">Làm mới</button>
    <button id="crpStartRenewal" type="button" class="inline-flex items-center gap-1 rounded-full bg-primary px-space-md py-space-xs font-label-sm text-label-sm text-on-primary hover:bg-primary-hover">Bắt đầu tái ký</button>
    <p id="crpStartHint" class="w-full font-label-sm text-label-sm text-on-surface-variant">${createCaseHint(data)}</p>
  </div>
  ${renderIntentArea(data)}${renderResponseArea(data)}${renderEvaluationArea(data)}
`;

export const renderWorkflowArea = (data) => {
  const current = first(data.groups?.processing_history?.current_case);
  const flow = buildWorkflowFlow(current);
  const textClassOf = (st) =>
    st === "done"
      ? "text-emerald-700 font-semibold"
      : st === "active"
        ? "text-amber-600 font-bold"
        : "text-slate-400 font-normal";
  const prefixOf = (st) =>
    st === "done" ? "✓ " : st === "active" ? "● " : "";
  const arrowClassOf = (st) =>
    st === "done" ? "text-emerald-600 font-semibold" : "text-slate-300";

  const stepper = `
    <div class="flex flex-wrap items-center gap-y-2 gap-x-1.5 py-1 text-sm leading-relaxed">
      ${flow
        .map((item, idx) => {
          const arrow =
            idx < flow.length - 1
              ? `<span class="mx-1 select-none ${arrowClassOf(item.state)}" aria-hidden="true">→</span>`
              : "";
          return `<span class="inline-flex items-center ${textClassOf(item.state)}">${prefixOf(item.state)}${esc(item.label)}</span>${arrow}`;
        })
        .join("")}
    </div>
    <div class="mt-2 pt-2 border-t border-surface-variant/60 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <span class="text-emerald-700 font-medium">✓ Xanh: Đã hoàn thành</span>
      <span class="text-amber-600 font-semibold">● Vàng: Đang xử lý</span>
      <span class="text-slate-400">Xám: Chưa đến</span>
    </div>`;
  const emptyCase = `<div class="mt-2 font-body-sm text-body-sm text-on-surface-variant">Chưa có hồ sơ tái ký. Chọn “Bắt đầu tái ký” hoặc “Gửi yêu cầu cho nhân viên” để bắt đầu quy trình.</div>`;
  return card(
    "4",
    "Thông tin hồ sơ tái ký",
    "Tiến trình tự động điều chỉnh theo phản hồi Đồng ý / Không đồng ý và cập nhật trạng thái từng giai đoạn.",
    `${stepper}${current.case_id ? "" : emptyCase}`,
    badge(current.case_code || "Chưa có hồ sơ"),
  );
};

export const renderHistoryArea = (data) => {
  const processing = data.groups?.processing_history?.current_case;
  const logs = processing?.history?.items || [];
  const body = logs.length
    ? `<div class="overflow-x-auto"><table class="w-full text-left border-collapse font-body-sm text-body-sm"><thead><tr class="bg-surface-container-high"><th class="px-2 py-1.5">Thời gian</th><th class="px-2 py-1.5">Người thực hiện</th><th class="px-2 py-1.5">Hành động</th><th class="px-2 py-1.5">Kết quả</th><th class="px-2 py-1.5">Lý do / nội dung</th></tr></thead><tbody>${logs
        .map(
          (log) =>
            `<tr class="border-t border-surface-variant"><td class="px-2 py-1.5 whitespace-nowrap">${esc(log.created_at || "-")}</td><td class="px-2 py-1.5">${esc(log.actor_name || "Hệ thống")}</td><td class="px-2 py-1.5">${esc(log.action_code || "-")}</td><td class="px-2 py-1.5">${esc(log.to_status || "-")}</td><td class="px-2 py-1.5">${esc(log.comment || log.request_content || "-")}${log.recipient_name ? ` · nhận: ${esc(log.recipient_name)}` : ""}</td></tr>`,
        )
        .join("")}</tbody></table></div>`
    : `<div class="font-body-sm text-body-sm text-on-surface-variant">Chưa có lịch sử xử lý được ghi nhận cho hồ sơ này.</div>`;
  return card(
    "5",
    "Lịch sử gửi thông báo và phản hồi",
    "Ghi nhận đầy đủ lượt gửi yêu cầu, phản hồi của nhân viên và các thao tác xử lý liên quan theo log hệ thống.",
    body,
    badge(`${logs.length} bản ghi`),
  );
};

export const renderWorkflowPanels = () => `
  ${renderCaseDetailPanel()}
  ${renderHrEvaluationPanel()}
  ${renderManagerEvaluationSection()}
  ${renderProposalPanel()}
  ${renderProposalReviewPanels()}
  ${renderContractDraftPanels()}
`;
