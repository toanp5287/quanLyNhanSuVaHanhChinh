import {
  renderHrEvaluationPanel,
  renderManagerEvaluationSection,
} from "./contract-renewals/evaluation-templates.js";
import { renderProposalPanel } from "./contract-renewals/proposal-templates.js";
import { renderProposalReviewPanels } from "./contract-renewals/proposal-review-templates.js";
import { renderContractDraftPanels } from "./contract-renewals/contract-draft-templates.js";
import { renderCaseDetailPanel } from "./contract-renewals/case-detail-templates.js";
import { renderRenewalDraftComparison } from "./contract-renewals/contract-draft-templates.js";
import { esc, fmtDate, fmtMoney } from "./contract-renewals/format.js";

const first = (value) => (Array.isArray(value?.items) ? value.items[0] : null) || {};

const row = (label, value) => `
  <div class="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3 py-1.5 border-b border-surface-variant/60 last:border-0">
    <div class="w-full sm:w-[150px] shrink-0 text-label-sm text-on-surface-variant">${esc(label)}</div>
    <div class="flex-1 font-body-sm text-body-sm text-on-surface break-words">${esc(value || "-")}</div>
  </div>`;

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
      ${row("Phòng ban", e.department_name)}
      ${row("Chức danh", e.position_name)}
      ${row("Trạng thái làm việc", e.work_status)}
      ${row("Ngày vào làm", fmtDate(e.hire_date))}
      ${row("Điện thoại", e.phone)}
      ${row("Email", e.email)}
      ${row("Người quản lý", e.manager_name || e.manager_id)}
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
      ${data.can_create_case ? `<button id="crpStartRenewal" type="button" class="h-9 px-4 rounded bg-primary text-on-primary font-label-md text-label-md">Bắt đầu tái ký</button>` : ""}
      ${data.case_id ? `<button id="crpOpenIntent" type="button" class="h-9 px-4 rounded border border-surface-variant font-label-md text-label-md">Gửi yêu cầu xác nhận tái ký</button>` : ""}
      ${data.case_id ? `<button id="crpOpenProposal" type="button" class="h-9 px-4 rounded border border-surface-variant font-label-md text-label-md">Bổ sung thông tin hợp đồng</button>` : ""}
      <button id="crpRefresh" type="button" class="h-9 px-4 rounded border border-surface-variant font-label-md text-label-md">Làm mới</button>
    </div>`;
  return card(
    "C",
    "Chuẩn bị hợp đồng mới",
    "Bản dự thảo được tạo riêng từ hợp đồng gốc và chỉ trở thành hợp đồng mới sau phê duyệt, ký và hoàn tất.",
    `${comparison}${actions}`,
    badge(data.draft_contract?.contract_code || "Chưa có bản dự thảo"),
  );
};

const STEPS = [
  "Xác nhận nguyện vọng nhân viên",
  "HR và quản lý đánh giá",
  "Lập đề xuất",
  "C&B kiểm tra (nếu cần)",
  "Phê duyệt",
  "Soạn thảo hợp đồng mới",
  "Nhân viên xem xét",
  "Ký và hoàn tất",
];

export const stepNumber = (value) => {
  const match = String(value || "").match(/STEP_(\d+)/);
  return match ? Number(match[1]) : 0;
};

const activeStepIndex = (stage) => {
  const step = stepNumber(stage);
  if (step <= 2) return 0;
  if (step <= 5) return 1;
  if (step <= 6) return 2;
  if (step <= 7) return 3;
  if (step <= 8) return 4;
  if (step <= 9) return 5;
  if (step <= 10) return 6;
  return 7;
};

export const renderWorkflowArea = (data) => {
  const current = first(data.groups?.processing_history?.current_case);
  const active = current.case_id ? activeStepIndex(current.current_stage) : -1;
  const stepper = `<div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">${STEPS.map(
    (label, index) => {
      const stateClass =
        active < 0
          ? "bg-surface-container-low text-on-surface-variant"
          : index === active
            ? "bg-primary text-on-primary"
            : index < active
              ? "bg-emerald-50 text-emerald-700"
              : "bg-surface-container-low text-on-surface-variant";
      return `<div class="rounded-lg px-3 py-2 ${stateClass}"><div class="font-label-sm text-label-sm opacity-80">Bước ${index + 1}</div><div class="font-body-sm text-body-sm">${esc(label)}</div></div>`;
    },
  ).join("")}</div>`;
  const statuses = `
    <div class="mt-3 grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-2">
      ${["case_status", "proposal_status", "draft_status", "employee_review_status", "sign_status", "completion_status"]
        .map(
          (key) =>
            `<div class="rounded bg-surface-container-low px-2 py-1.5"><div class="text-label-sm text-on-surface-variant">${esc(key.replaceAll("_", " "))}</div><div class="font-body-sm text-body-sm text-on-surface">${esc(current[key] || "-")}</div></div>`,
        )
        .join("")}
    </div>`;
  const responded = Boolean(current.employee_responded_at);
  const requestSent = Boolean(current.intent_request_sent_at || current.response_due_at);
  const responseState = responded
    ? `Đã phản hồi: ${current.employee_intent || "-"}`
    : requestSent
      ? "Chờ phản hồi nhân viên"
      : "Chưa gửi yêu cầu xác nhận";
  const responseDetail = responded
    ? [
        `Kết quả: ${esc(current.employee_intent || "-")}`,
        `Người phản hồi: ${esc(current.employee_responder_name || current.employee_responder_employee_id || "-")}`,
        `Thời gian: ${esc(current.employee_responded_at || "-")}`,
        current.employee_intent_note
          ? `Nội dung/lý do: ${esc(current.employee_intent_note)}`
          : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : requestSent
      ? [
          `Đã gửi: ${esc(current.intent_request_sent_at || "-")}`,
          `Người gửi: ${esc(current.intent_requester_name || "-")}`,
          `Hạn phản hồi: ${esc(current.response_due_at || "-")}`,
        ].join(" · ")
      : "HR chưa gửi yêu cầu xác nhận nguyện vọng cho nhân viên.";
  const responseBlock = current.case_id
    ? `<div class="mt-3 rounded-lg border border-surface-variant bg-surface-container-low px-3 py-2">
        <div class="font-label-md text-label-md text-on-surface">${esc(responseState)}</div>
        <div class="mt-1 font-body-sm text-body-sm text-on-surface-variant">${responseDetail}</div>
      </div>`
    : "";
  return card(
    "D",
    "Tiến trình tái ký",
    "Trạng thái và thao tác hiển thị theo quyền của bạn và bước hiện tại của hồ sơ.",
    `${stepper}${current.case_id ? statuses : `<div class="mt-3 font-body-sm text-body-sm text-on-surface-variant">Chưa có hồ sơ tái ký. Chọn “Bắt đầu tái ký” ở mục C để tạo hồ sơ và bản dự thảo.</div>`}${responseBlock}`,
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
    "E",
    "Lịch sử xử lý",
    "Ghi nhận đầy đủ người thực hiện, thời gian, hành động, kết quả và lý do theo log của hệ thống.",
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
  <div id="crIntentPanel" class="hidden px-space-md py-space-sm border-b border-surface-variant bg-surface-container-low">
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <div id="crIntentTitle" class="font-label-md text-label-md text-on-surface">Gửi yêu cầu xác nhận tái ký</div>
        <div class="text-label-sm text-on-surface-variant">Hồ sơ: <span id="crIntentCaseCode" class="font-medium text-primary">-</span> · Nhân viên: <span id="crIntentRecipient" class="font-medium text-on-surface">-</span> · Hợp đồng: <span id="crIntentContract" class="font-medium text-on-surface">-</span></div>
      </div>
      <button id="crIntentClose" type="button" class="h-8 px-3 rounded border border-surface-variant text-label-sm">Đóng</button>
    </div>
    <div class="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-3 mt-3">
      <label class="text-label-sm text-on-surface-variant">Nội dung yêu cầu<textarea id="crIntentContent" rows="3" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest"></textarea></label>
      <label class="text-label-sm text-on-surface-variant">Thời hạn phản hồi<input id="crIntentDueAt" type="datetime-local" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest"></label>
    </div>
    <div class="flex items-center justify-between gap-2 mt-3">
      <div id="crIntentMessage" class="hidden font-label-sm text-label-sm mt-2"></div>
      <button id="crIntentSubmit" type="button" class="h-9 px-4 rounded bg-primary text-on-primary font-label-md text-label-md disabled:opacity-50">Gửi yêu cầu</button>
    </div>
  </div>`;
