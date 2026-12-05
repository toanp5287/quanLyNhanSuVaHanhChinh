import api from "../../services/api.js";
import { openRenewalIntentRequest } from "../contract-renewal-employee-notification.js";
import { openEmployeeDraftReviewModal } from "../contract-renewal-draft-review-modal.js";
import { employeeState } from "./state.js";
import { esc, fmtDate, fmtMoney } from "./format.js";

let employeeRequestSeq = 0;

const renderEmployeeRequests = () => {
  const body = document.getElementById("crEmployeeBody");
  if (!body) return;
  if (employeeState.loading) {
    body.innerHTML = `<div class="px-space-md py-6 text-center text-on-surface-variant">Đang tải yêu cầu tái ký...</div>`;
    return;
  }
  if (employeeState.error) {
    body.innerHTML = `<div class="px-space-md py-6 text-center text-error">${esc(employeeState.error)}</div>`;
    return;
  }
  if (!employeeState.requests.length) {
    body.innerHTML = `<div class="px-space-md py-6 text-center text-on-surface-variant">Không có yêu cầu xác nhận tái ký nào.</div>`;
    return;
  }
  body.innerHTML = employeeState.requests.map((request) => {
    const isNotRenewed = Boolean(
      request.is_not_renewed ||
        request.case_status === "NOT_RENEWED" ||
        request.result_code === "EMPLOYEE_DECLINED" ||
        request.result_code === "COMPANY_NOT_RENEWED",
    );
    const isCompleted =
      !isNotRenewed &&
      Boolean(
        request.is_completed ||
          request.completion_status === "COMPLETED" ||
          request.result_code === "RENEWED" ||
          request.case_status === "COMPLETED",
      );
    const responded = Boolean(request.responded || request.employee_responded_at);
    const reviewStatus = String(request.employee_review_status || "").trim();
    const nc = request.new_contract || null;

    if (isNotRenewed) {
      const hrNotice =
        request.hr_notice_message ||
        `Hợp đồng ${request.contract?.contract_code || ""} sẽ kết thúc theo đúng thời hạn (${fmtDate(request.contract?.end_date)}). Vui lòng chủ động sắp xếp và bàn giao công việc, tài sản theo quy định.`;
      return `<div class="px-space-md py-space-sm border-b border-surface-variant last:border-b-0" data-case-id="${esc(request.case_id)}">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div class="font-label-md text-label-md text-on-surface">Hồ sơ ${esc(request.case_code || "-")} · Hợp đồng ${esc(request.contract?.contract_code || "-")}</div>
          <span class="px-2 py-1 rounded text-label-sm font-semibold bg-amber-100 text-amber-800">Kết thúc HĐ theo thời hạn</span>
        </div>
        <div class="mt-2 rounded border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-label-sm text-on-surface">
          <div class="font-semibold text-amber-900">Thông báo từ Phòng Nhân sự</div>
          <div class="mt-1 whitespace-pre-line text-on-surface">${esc(hrNotice)}</div>
          <div class="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-on-surface-variant">
            <div>Ngày hết hạn HĐ: <strong class="text-on-surface">${esc(fmtDate(request.contract?.end_date))}</strong></div>
            <div>Phản hồi của bạn: <strong class="text-error">${esc(request.employee_intent || "Không đồng ý")}</strong></div>
            ${request.employee_intent_note ? `<div class="sm:col-span-2">Lý do đã gửi: <span class="text-on-surface">${esc(request.employee_intent_note)}</span></div>` : ""}
          </div>
        </div>
      </div>`;
    }

    if (isCompleted) {
      const signedDate = fmtDate(nc?.signed_at || request.signed_at || request.completed_at);
      const effectiveDate = fmtDate(nc?.effective_date || nc?.start_date);
      const periodText = nc
        ? `${fmtDate(nc.start_date)} → ${nc.end_date ? fmtDate(nc.end_date) : "Không xác định thời hạn"}`
        : "—";
      return `<div class="px-space-md py-space-sm border-b border-surface-variant last:border-b-0" data-case-id="${esc(request.case_id)}">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div class="font-label-md text-label-md text-on-surface">Hồ sơ ${esc(request.case_code || "-")} · Hợp đồng cũ ${esc(request.contract?.contract_code || "-")}</div>
          <span class="px-2 py-1 rounded text-label-sm font-semibold bg-emerald-50 text-emerald-700">Đã tái ký</span>
        </div>
        <div class="mt-2 rounded border border-emerald-200 bg-emerald-50/60 px-3 py-2.5 text-label-sm text-on-surface">
          <div class="font-semibold text-emerald-800">Đã hoàn tất tái ký hợp đồng mới${nc?.contract_code ? ` (${esc(nc.contract_code)})` : ""}</div>
          <div class="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-on-surface-variant">
            <div>Loại hợp đồng mới: <strong class="text-on-surface">${esc(nc?.contract_type || request.proposed_contract_type || "—")}</strong></div>
            <div>Thời hạn mới: <strong class="text-on-surface">${esc(periodText)}</strong></div>
            <div>Ngày hiệu lực: <strong class="text-on-surface">${esc(effectiveDate)}</strong></div>
            <div>Ngày ký: <strong class="text-on-surface">${esc(signedDate)}</strong></div>
            ${nc?.signed_salary !== null && nc?.signed_salary !== undefined ? `<div>Lương ký HĐ mới: <strong class="text-on-surface">${esc(fmtMoney(nc.signed_salary))}</strong></div>` : ""}
            ${nc?.insurance_salary !== null && nc?.insurance_salary !== undefined ? `<div>Lương BHXH mới: <strong class="text-on-surface">${esc(fmtMoney(nc.insurance_salary))}</strong></div>` : ""}
          </div>
          <div class="mt-2.5 flex flex-wrap items-center gap-2">
            <button type="button" class="h-8 px-3 rounded bg-primary text-on-primary font-label-sm text-label-sm font-semibold hover:opacity-90" data-action="open-employee-draft-review" data-id="${esc(request.case_id)}">Xem hợp đồng mới &amp; tải file</button>
          </div>
        </div>
      </div>`;
    }

    const hasDraftReview = Boolean(
      reviewStatus || request.draft_status === "SUBMITTED_FOR_REVIEW",
    );
    const draftButton = hasDraftReview
      ? `<div class="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" class="h-9 px-4 rounded bg-primary text-on-primary font-label-md text-label-md" data-action="open-employee-draft-review" data-id="${esc(request.case_id)}">Xem hợp đồng mới</button>
          <span class="text-label-sm ${reviewStatus === "AGREED" ? "text-emerald-700" : reviewStatus === "REVISION_REQUESTED" ? "text-amber-700" : "text-primary"}">${
            reviewStatus === "AGREED"
              ? "Đã đồng ý hợp đồng mới"
              : reviewStatus === "REVISION_REQUESTED"
                ? `Đã đề nghị chỉnh sửa: ${esc(request.employee_review_note || "")}`
                : "Đang chờ bạn xem xét hợp đồng mới"
          }</span>
        </div>`
      : "";
    const responseBlock = responded
      ? `<div class="mt-3 rounded bg-surface-container-low px-3 py-2 text-label-sm text-on-surface-variant">
          <div>Phản hồi nguyện vọng: <span class="font-medium ${String(request.employee_intent) === "Không đồng ý" ? "text-error" : "text-primary"}">${esc(request.employee_intent || "-")}</span> · ${esc(request.employee_responded_at || "-")}</div>
          ${request.employee_intent_note ? `<div class="mt-1">Ghi chú/lý do: ${esc(request.employee_intent_note)}</div>` : ""}
          ${draftButton}
        </div>`
      : `<div class="mt-3 rounded bg-surface-container-low px-3 py-2 font-body-sm text-body-sm text-on-surface">
          Chưa phản hồi. Mở thông báo xác nhận nguyện vọng để xem mẫu, chọn “Đồng ý” hoặc “Không đồng ý” và gửi phản hồi tại một nơi.
        </div>
        <div class="mt-3">
          <button type="button" class="h-9 px-4 rounded border border-surface-variant font-label-md text-label-md" data-action="open-employee-request" data-id="${esc(request.case_id)}">Mở thông báo phản hồi</button>
        </div>`;
    return `<div class="px-space-md py-space-sm border-b border-surface-variant last:border-b-0" data-case-id="${esc(request.case_id)}">
      <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
        <div class="font-label-md text-label-md text-on-surface">Hồ sơ ${esc(request.case_code || "-")} · Hợp đồng ${esc(request.contract?.contract_code || "-")}</div>
        <span class="px-2 py-1 rounded text-label-sm ${responded ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}">${responded ? "Đã phản hồi" : "Chưa phản hồi"}</span>
      </div>
      <div class="mt-1 text-label-sm text-on-surface-variant">Ngày hết hạn HĐ: ${fmtDate(request.contract?.end_date)} · Gửi lúc: ${esc(request.sent_at || "-")} · Hạn phản hồi: ${esc(request.response_due_at || "-")}</div>
      <div class="mt-2 rounded bg-surface-container-low px-3 py-2 font-body-sm text-body-sm text-on-surface">${esc(request.request_content || "HR chưa ghi nội dung yêu cầu.")}</div>
      ${responseBlock}
    </div>`;
  }).join("");
};

export const renderContractRenewalEmployeeSection = () => `
<section id="crEmployeeSection" class="bg-surface-container-lowest rounded-lg shadow-sm overflow-hidden border border-surface-variant">
  <div class="px-space-md py-space-md border-b border-surface-variant flex flex-col md:flex-row md:items-center justify-between gap-2">
    <div>
      <h2 class="font-headline-sm text-headline-sm text-on-surface font-bold">Yêu cầu xác nhận tái ký hợp đồng</h2>
      <p class="font-body-sm text-body-sm text-on-surface-variant mt-1">Xem yêu cầu HR gửi và phản hồi nguyện vọng của bạn. Không đồng ý sẽ không chấm dứt hợp đồng hiện tại.</p>
    </div>
    <button type="button" class="h-9 px-3 rounded border border-surface-variant font-label-md text-label-md" data-action="refresh-employee-requests">Làm mới</button>
  </div>
  <div id="crEmployeeBody" class="font-body-sm text-body-sm text-on-surface"></div>
</section>`;

const loadEmployeeRenewalRequests = async () => {
  const seq = ++employeeRequestSeq;
  employeeState.loading = true;
  employeeState.error = "";
  renderEmployeeRequests();
  try {
    const res = await api.get("/contract-renewals/me/requests");
    if (seq !== employeeRequestSeq) return;
    const requests = res.data?.requests;
    employeeState.requests = Array.isArray(requests) ? requests : [];
  } catch (error) {
    if (seq !== employeeRequestSeq) return;
    employeeState.error =
      error.response?.data?.message || "Không thể tải yêu cầu tái ký của bạn.";
    employeeState.requests = [];
  } finally {
    if (seq === employeeRequestSeq) {
      employeeState.loading = false;
      renderEmployeeRequests();
    }
  }
};

export const initContractRenewalEmployeeSection = () => {
  const section = document.getElementById("crEmployeeSection");
  if (!section || section.dataset.renewalEmployeeBound === "1") return;
  section.dataset.renewalEmployeeBound = "1";
  section.addEventListener("click", async (event) => {
    const action = event.target
      .closest("[data-action]")
      ?.getAttribute("data-action");
    if (action === "refresh-employee-requests") {
      await loadEmployeeRenewalRequests();
      return;
    }
    if (action === "open-employee-draft-review") {
      const button = event.target.closest(
        '[data-action="open-employee-draft-review"]',
      );
      const caseId = button?.getAttribute("data-id");
      if (caseId) openEmployeeDraftReviewModal(caseId);
      return;
    }
    if (action === "open-employee-request") {
      const button = event.target.closest(
        '[data-action="open-employee-request"]',
      );
      const caseId = button?.getAttribute("data-id");
      const request = employeeState.requests.find(
        (row) => String(row.case_id) === String(caseId),
      );
      openRenewalIntentRequest({
        payload: { renewal_case_id: Number(caseId) },
        target_id: Number(caseId),
        request,
      });
    }
  });
  window.addEventListener("hrm:renewal-response", () => {
    if (document.getElementById("crEmployeeSection")) {
      void loadEmployeeRenewalRequests();
    }
  });
  window.addEventListener("hrm:employee-draft-reviewed", () => {
    if (document.getElementById("crEmployeeSection")) {
      void loadEmployeeRenewalRequests();
    }
  });
  window.addEventListener("hrm:contract-renewal-completed", () => {
    if (document.getElementById("crEmployeeSection")) {
      void loadEmployeeRenewalRequests();
    }
  });
  window.addEventListener("hrm:renewal-updated", () => {
    if (document.getElementById("crEmployeeSection")) {
      void loadEmployeeRenewalRequests();
    }
  });
  loadEmployeeRenewalRequests();
};
