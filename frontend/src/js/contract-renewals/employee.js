import api from "../../services/api.js";
import { openRenewalIntentRequest } from "../contract-renewal-employee-notification.js";
import { openEmployeeDraftReviewModal } from "../contract-renewal-draft-review-modal.js";
import { employeeState } from "./state.js";
import { esc, fmtDate, fmtDateTime, fmtMoney } from "./format.js";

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
    const isEmployeeDeclined =
      !isNotRenewed &&
      !isCompleted &&
      Boolean(
        request.is_employee_declined ||
          String(request.case_status || "").toUpperCase() === "EMPLOYEE_DECLINED" ||
          reviewStatus.toUpperCase() === "EMPLOYEE_DECLINED",
      );

    if (isEmployeeDeclined) {
      const roundBadge =
        Number(request.renewal_round || 1) > 1
          ? ` · Vòng ${esc(request.renewal_round)}`
          : "";
      return `<div class="px-space-md py-space-sm border-b border-surface-variant last:border-b-0" data-case-id="${esc(request.case_id)}">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div class="font-label-md text-label-md text-on-surface">Hồ sơ ${esc(request.case_code || "-")}${roundBadge} · Hợp đồng ${esc(request.contract?.contract_code || "-")}</div>
          <span class="px-2.5 py-1 rounded text-label-sm font-semibold bg-rose-100 text-rose-800">Đã từ chối tái ký</span>
        </div>
        <div class="mt-2 rounded border border-rose-200 bg-rose-50/70 px-3 py-2.5 text-label-sm text-on-surface">
          <div class="font-semibold text-rose-900">Bạn đã từ chối đề xuất tái ký hợp đồng này</div>
          <div class="mt-1 whitespace-pre-line text-on-surface"><span class="text-on-surface-variant font-medium">Lý do đã nhập:</span> ${esc(request.decline_reason || request.employee_review_note || "—")}</div>
          <div class="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-on-surface-variant">
            <div>Thời điểm từ chối: <strong class="text-on-surface">${esc(request.declined_at || "—")}</strong></div>
            <div>Ngày hết hạn HĐ hiện tại: <strong class="text-on-surface">${esc(fmtDate(request.contract?.end_date))}</strong></div>
          </div>
          <div class="mt-2 text-xs text-on-surface-variant">Hợp đồng hiện tại của bạn vẫn giữ hiệu lực và tiếp tục chấm công bình thường cho đến hết ngày kết thúc. Phòng Nhân sự sẽ liên hệ nếu có đề xuất thương lượng mới hoặc xác nhận kết thúc đúng hạn.</div>
          <div class="mt-2.5 flex flex-wrap items-center gap-2">
            <button type="button" class="h-8 px-3 rounded border border-surface-variant text-on-surface font-label-sm text-label-sm hover:bg-surface-container-low" data-action="open-employee-draft-review" data-id="${esc(request.case_id)}">Xem lại hồ sơ (chỉ đọc)</button>
          </div>
        </div>
      </div>`;
    }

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

    const stage = String(request.current_stage || "").toUpperCase();
    const ncApproval = String(nc?.approval_status || "").toUpperCase();
    const isProposalRejected =
      String(request.case_status || "").toUpperCase() === "REJECTED";
    const isWaitingEmployeeSign =
      stage === "STEP_10_EMPLOYEE_SIGN" ||
      stage === "STEP_10_EMPLOYEE_REVIEW" ||
      reviewStatus === "WAITING" ||
      ncApproval === "PENDING_EMPLOYEE_SIGN" ||
      (request.draft_status === "SUBMITTED_FOR_REVIEW" && reviewStatus !== "AGREED");
    const isEmployeeSigned =
      stage === "STEP_11_HR_REVIEW_SIGNED" ||
      reviewStatus === "AGREED" ||
      ncApproval === "EMPLOYEE_SIGNED";
    const isPendingDirectorSign =
      stage === "STEP_12_DIRECTOR_SIGN" ||
      ncApproval === "PENDING_APPROVAL" ||
      ncApproval === "APPROVED";
    const isConditionConfirm =
      stage === "STEP_5B_CONDITION_CONFIRM" ||
      (request.manager_evaluation?.recommendation === "Tái ký có điều kiện" &&
        !request.manager_evaluation?.employee_feedback &&
        !isWaitingEmployeeSign &&
        !isEmployeeSigned &&
        !isPendingDirectorSign);
    const isConditionDisputed = stage === "STEP_5B_CONDITION_DISPUTED";
    const employeeAgreed =
      String(request.employee_intent || "").trim() === "Đồng ý";

    let draftButton = "";
    if (isWaitingEmployeeSign || isEmployeeSigned || isPendingDirectorSign || reviewStatus === "REVISION_REQUESTED") {
      const statusText = isPendingDirectorSign
        ? "Bạn đã ký — Hợp đồng đã được HR trình Giám đốc duyệt & ký chốt"
        : isEmployeeSigned
          ? "Bạn đã ký xác nhận hợp đồng mới — Đang chờ HR tiếp nhận & trình Giám đốc"
          : reviewStatus === "REVISION_REQUESTED"
            ? `Đã đề nghị chỉnh sửa: ${esc(request.employee_review_note || "")}`
            : "HR đã phát hành hợp đồng mới — Mời bạn xem chi tiết & ký xác nhận";
      const statusColor = isPendingDirectorSign || isEmployeeSigned
        ? "text-emerald-700"
        : reviewStatus === "REVISION_REQUESTED"
          ? "text-amber-700"
          : "text-primary";
      const btnLabel = isWaitingEmployeeSign
        ? "Xem & Ký xác nhận hợp đồng"
        : "Xem hợp đồng mới";
      draftButton = `<div class="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" class="h-9 px-4 rounded bg-primary text-on-primary font-label-md text-label-md" data-action="open-employee-draft-review" data-id="${esc(request.case_id)}">${btnLabel}</button>
          <span class="text-label-sm ${statusColor}">${statusText}</span>
        </div>`;
    } else if (responded && employeeAgreed) {
      if (isProposalRejected) {
        draftButton = `<div class="mt-2 rounded border border-error/30 bg-error-container/20 px-3 py-2 text-label-sm text-on-surface">Hồ sơ tái ký không được phê duyệt. Phòng Nhân sự sẽ liên hệ hướng dẫn thủ tục kết thúc hợp đồng theo thời hạn.</div>`;
      } else if (isConditionConfirm) {
        draftButton = `<div class="mt-2 rounded border border-amber-400/50 bg-amber-500/10 px-3 py-2 text-label-sm text-on-surface">Vui lòng xem tóm tắt đánh giá &amp; <strong>Điều kiện / Mục tiêu KPI tái ký</strong> bên trên và bấm xác nhận trước khi HR tạo hợp đồng mới.</div>`;
      } else if (isConditionDisputed) {
        draftButton = `<div class="mt-2 rounded border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-label-sm text-on-surface">Bạn đã gửi đề nghị trao đổi thêm về điều kiện tái ký. Phòng Nhân sự sẽ liên hệ làm rõ trước khi phát hành hợp đồng mới.</div>`;
      } else if (stage === "STEP_9_DRAFTING") {
        draftButton = `<div class="mt-2 rounded border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-label-sm text-on-surface">Đã hoàn tất đánh giá — Đang chờ Phòng Nhân sự tạo hợp đồng mới và gửi bạn xem &amp; ký xác nhận.</div>`;
      } else {
        draftButton = `<div class="mt-2 rounded border border-sky-400/40 bg-sky-500/10 px-3 py-2 text-label-sm text-on-surface">Phòng Nhân sự đang phối hợp với Quản lý trực tiếp hoàn tất đánh giá tái ký hợp đồng của bạn.</div>`;
      }
    }
    const evalData = request.manager_evaluation || null;
    const evalFeedback = evalData?.employee_feedback || null;
    const evalBlock = evalData
      ? `<div class="mt-3 rounded-lg border border-primary/30 bg-primary-fixed/20 p-3 flex flex-col gap-2 text-body-sm">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-label-md text-label-md font-bold text-on-surface">Tóm tắt đánh giá tái ký từ Quản lý</span>
            <span class="px-2 py-0.5 rounded-full text-label-sm font-semibold ${
              evalData.recommendation === "Không tiếp tục tái ký"
                ? "bg-rose-500/15 text-rose-700"
                : evalData.recommendation === "Tái ký có điều kiện"
                  ? "bg-amber-500/15 text-amber-700"
                  : "bg-emerald-500/15 text-emerald-700"
            }">${esc(evalData.recommendation || "—")}</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-label-sm">
            <div>Điểm tổng kết: <strong class="text-primary">${evalData.total_score !== null && evalData.total_score !== undefined ? Number(evalData.total_score).toFixed(2) : "—"} / 5.00</strong>${evalData.rating_grade ? ` · ${esc(evalData.rating_grade)}` : ""}</div>
            <div>Thời điểm đánh giá: <strong>${esc(evalData.evaluated_at || "—")}</strong></div>
          </div>
          ${evalData.general_comment ? `<div class="text-body-sm text-on-surface"><span class="text-on-surface-variant font-medium">Nhận xét tổng hợp: </span>${esc(evalData.general_comment)}</div>` : ""}
          ${evalData.conditional_goals ? `<div class="rounded border border-amber-400/50 bg-amber-50/70 px-2.5 py-2 text-body-sm text-amber-950"><strong>Điều kiện / Mục tiêu KPI tái ký:</strong> ${esc(evalData.conditional_goals)}</div>` : ""}
          ${
            evalFeedback && !isConditionConfirm
              ? `<div class="rounded border ${evalFeedback.status === "AGREED" ? "border-emerald-400/50 bg-emerald-50/70 text-emerald-900" : "border-rose-400/50 bg-rose-50/70 text-rose-900"} px-2.5 py-2 text-label-sm">
                  <div class="font-semibold">Phản hồi của bạn: ${esc(evalFeedback.label || (evalFeedback.status === "AGREED" ? "Đã đồng ý điều kiện tái ký" : "Không đồng ý / Đề nghị trao đổi thêm"))}</div>
                  ${evalFeedback.note ? `<div class="mt-1">${esc(evalFeedback.note)}</div>` : ""}
                </div>`
              : isConditionConfirm
                ? `<div class="pt-2 border-t border-surface-variant/60 flex flex-col gap-2" data-emp-eval-feedback-box="${esc(request.case_id)}">
                    <div class="text-label-sm font-semibold text-amber-900">Xác nhận Điều kiện / Mục tiêu KPI tái ký:</div>
                    <textarea data-emp-eval-note="${esc(request.case_id)}" rows="2" maxlength="3000" placeholder="Nhập ý kiến hoặc nội dung đề nghị trao đổi thêm (bắt buộc nếu chọn Không đồng ý / Đề nghị trao đổi thêm)..." class="w-full px-2.5 py-1.5 rounded border border-surface-variant bg-surface-container-lowest text-body-sm text-on-surface"></textarea>
                    <div class="flex flex-wrap justify-end gap-2">
                      <button type="button" class="h-9 px-3.5 rounded border border-rose-600 text-rose-700 font-label-sm text-label-sm font-semibold hover:bg-rose-50" data-action="submit-employee-eval-feedback" data-feedback-status="HAS_COMMENT" data-id="${esc(request.case_id)}">Không đồng ý / Đề nghị trao đổi thêm</button>
                      <button type="button" class="h-9 px-3.5 rounded bg-emerald-700 text-white font-label-sm text-label-sm font-semibold hover:opacity-90" data-action="submit-employee-eval-feedback" data-feedback-status="AGREED" data-id="${esc(request.case_id)}">Đồng ý điều kiện tái ký</button>
                    </div>
                  </div>`
                : `<div class="pt-2 border-t border-surface-variant/60 flex flex-col gap-2" data-emp-eval-feedback-box="${esc(request.case_id)}">
                    <div class="text-label-sm font-semibold text-on-surface">Xác nhận / Ý kiến phản hồi của bạn:</div>
                    <div class="flex flex-wrap gap-3 text-label-sm">
                      <label class="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="radio" name="empEvalFeedback_${esc(request.case_id)}" value="AGREED" checked class="accent-emerald-600" />
                        <span>Đã xem và đồng thuận với đánh giá</span>
                      </label>
                      <label class="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="radio" name="empEvalFeedback_${esc(request.case_id)}" value="HAS_COMMENT" class="accent-rose-600" />
                        <span>Có ý kiến bổ sung / Đề nghị trao đổi thêm</span>
                      </label>
                    </div>
                    <textarea data-emp-eval-note="${esc(request.case_id)}" rows="2" maxlength="3000" placeholder="Nhập ý kiến bổ sung hoặc nội dung đề nghị trao đổi (bắt buộc nếu chọn Có ý kiến bổ sung)..." class="w-full px-2.5 py-1.5 rounded border border-surface-variant bg-surface-container-lowest text-body-sm text-on-surface"></textarea>
                    <div class="flex justify-end">
                      <button type="button" class="h-8 px-3.5 rounded bg-primary text-on-primary font-label-sm text-label-sm font-semibold hover:opacity-90" data-action="submit-employee-eval-feedback" data-id="${esc(request.case_id)}">Gửi phản hồi đánh giá</button>
                    </div>
                  </div>`
          }
        </div>`
      : "";
    const responseBlock = responded
      ? `<div class="mt-3 rounded bg-surface-container-low px-3 py-2 text-label-sm text-on-surface-variant">
          <div>Phản hồi nguyện vọng: <span class="font-medium ${String(request.employee_intent) === "Không đồng ý" ? "text-error" : "text-primary"}">${esc(request.employee_intent || "-")}</span> · ${esc(request.employee_responded_at || "-")}</div>
          ${request.employee_intent_note ? `<div class="mt-1">Ghi chú/lý do: ${esc(request.employee_intent_note)}</div>` : ""}
          ${evalBlock}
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
      <div class="mt-1 text-label-sm text-on-surface-variant">Ngày hết hạn HĐ: ${fmtDate(request.contract?.end_date || request.old_contract_end_date || request.contract_end_date || request.end_date)} · Gửi lúc: ${esc(fmtDateTime(request.sent_at))} · Hạn phản hồi: ${esc(fmtDateTime(request.response_due_at))}</div>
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
    if (action === "submit-employee-eval-feedback") {
      const button = event.target.closest(
        '[data-action="submit-employee-eval-feedback"]',
      );
      const caseId = button?.getAttribute("data-id");
      if (!caseId) return;
      const explicitStatus = button?.getAttribute("data-feedback-status");
      const checked = section.querySelector(
        `input[name="empEvalFeedback_${caseId}"]:checked`,
      );
      const feedbackStatus = explicitStatus || checked?.value || "AGREED";
      const noteEl = section.querySelector(`[data-emp-eval-note="${caseId}"]`);
      const feedbackNote = String(noteEl?.value || "").trim();
      if (feedbackStatus === "HAS_COMMENT" && feedbackNote.length < 5) {
        window.showToast?.(
          "Vui lòng nhập nội dung ý kiến bổ sung (tối thiểu 5 ký tự).",
          "warning",
        );
        return;
      }
      const originalLabel = button.textContent;
      button.disabled = true;
      button.textContent = "Đang gửi...";
      try {
        await api.post(
          `/contract-renewals/${encodeURIComponent(caseId)}/evaluation-feedback`,
          {
            feedback_status: feedbackStatus,
            feedback_note: feedbackNote,
          },
          { timeout: 25000 },
        );
        window.showToast?.(
          "Đã gửi phản hồi của bạn về kết quả đánh giá tái ký.",
          "success",
        );
        await loadEmployeeRenewalRequests();
      } catch (error) {
        window.showToast?.(
          error?.response?.data?.message || "Không thể gửi phản hồi đánh giá.",
          "error",
        );
      } finally {
        if (button.isConnected) {
          button.disabled = false;
          button.textContent = originalLabel;
        }
      }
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
