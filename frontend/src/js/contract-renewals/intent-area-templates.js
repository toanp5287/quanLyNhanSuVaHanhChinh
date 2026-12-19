import { esc, fmtDate, fmtDateTime } from "./format.js";
import { LEGACY_EVALUATION_LABELS } from "./evaluation-templates.js";

const EXTRA_EVAL_LABELS = {
  score_summary: "Tổng hợp điểm đánh giá",
};

const NOTIFICATION_TITLE = "THÔNG BÁO XÁC NHẬN NGUYỆN VỌNG TÁI KÝ";
const QUESTION =
  "Bạn có nguyện vọng tiếp tục làm việc tại công ty và tái ký hợp đồng không?";

const first = (value) => (Array.isArray(value?.items) ? value.items[0] : null) || {};
const dash = (value) => String(value ?? "").trim() || "-";

const row = (label, value) => `
  <div class="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3 py-1.5 border-b border-surface-variant/60 last:border-0">
    <div class="w-full sm:w-[160px] shrink-0 text-label-sm text-on-surface-variant">${esc(label)}</div>
    <div class="flex-1 font-body-sm text-body-sm text-on-surface break-words">${esc(dash(value))}</div>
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
  `<span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm ${className}">${esc(dash(text))}</span>`;

const intentForm = (data, current, canSubmit, statusHint) => {
  const employee = first(data.groups?.employee_profile);
  const contract = first(data.groups?.current_contract);
  const contractId = contract.contract_id || contract.id || data.contract_id || "";
  return `
    <div id="crIntentPanel" class="mt-4 rounded-lg border border-surface-variant bg-surface-container-low px-space-md py-space-sm">
      <div class="font-label-md text-label-md text-on-surface">Form gửi thông báo cho nhân viên</div>
      <div class="mt-1 font-body-sm text-body-sm text-on-surface-variant">
        Hồ sơ: <span id="crIntentCaseCode" class="font-medium text-primary">${esc(current.case_code || "Tự động tạo khi gửi")}</span>
        · Nhân viên: <span id="crIntentRecipient" class="font-medium text-on-surface">${esc(employee.full_name ? `${employee.full_name} (${dash(employee.employee_code)})` : "-")}</span>
        · Hợp đồng: <span id="crIntentContract" class="font-medium text-on-surface">${esc(dash(contract.contract_code))}</span>
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-3 mt-3">
        <label class="text-label-sm text-on-surface-variant">Nội dung bổ sung cho nhân viên<textarea id="crIntentContent" rows="3" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest"></textarea></label>
        <label class="text-label-sm text-on-surface-variant">Thời hạn phản hồi<input id="crIntentDueAt" type="datetime-local" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest"></label>
      </div>
      <div class="mt-3 rounded-lg border border-surface-variant bg-surface-container-lowest px-3 py-2">
        <div id="crIntentTitle" class="font-label-md text-label-md text-on-surface">Gửi yêu cầu xác nhận tái ký (bước 3)</div>
        <div id="crIntentPreview" class="mt-2 font-body-sm text-body-sm text-on-surface-variant"></div>
      </div>
      <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div id="crIntentMessage" class="font-label-sm text-label-sm text-on-surface-variant">${esc(statusHint)}</div>
        <div class="flex flex-wrap items-center gap-2">
          <button data-action="start-renewal" data-contract-id="${esc(contractId)}" type="button" class="h-9 px-4 rounded border border-outline-variant font-label-md text-label-md hover:bg-surface-container transition-colors" ${current.case_id || !data.can_create_case ? "hidden" : ""}>Tạo hồ sơ để gửi</button>
          <button id="crIntentSubmit" type="button" class="h-9 px-4 rounded bg-primary text-on-primary font-label-md text-label-md disabled:opacity-50 hover:opacity-95 transition-opacity" ${canSubmit ? "" : "disabled"}>Gửi yêu cầu cho nhân viên</button>
        </div>
      </div>
    </div>`;
};

export const renderIntentArea = (data) => {
  const current = first(data.groups?.processing_history?.current_case);
  const hasCase = Boolean(current.case_id);
  const sent = Boolean(current.intent_request_sent_at || current.intent_log_id);
  const responded = Boolean(current.employee_responded_at || current.employee_intent);
  const canSend =
    hasCase &&
    Boolean(data.can_send_intent) &&
    !sent &&
    !current.employee_responded_at &&
    !current.employee_intent;
  const canCreateAndSend =
    !hasCase && Boolean(data.can_create_case) && !sent && !responded;
  const canSubmit = canSend || canCreateAndSend;
  const status = !hasCase
    ? "Chưa có hồ sơ"
    : responded
      ? "Đã phản hồi"
      : sent
        ? "Đã gửi yêu cầu"
        : "Chưa gửi yêu cầu";
  const eligibility = first(data.groups?.current_contract).eligibility || {};
  const blockedReason = Array.isArray(eligibility.reasons) && eligibility.reasons.length
    ? eligibility.reasons.join("; ")
    : "Hợp đồng chưa đủ điều kiện tạo hồ sơ tái ký.";
  const statusHint = canSend
    ? ""
    : canCreateAndSend
      ? "Bạn có thể bấm “Tạo hồ sơ để gửi” hoặc bấm thẳng “Gửi yêu cầu cho nhân viên” để hệ thống tự tạo hồ sơ và gửi ngay."
      : hasCase
        ? "Yêu cầu đã được gửi hoặc nhân viên đã phản hồi; không gửi lại."
        : blockedReason;
  const sentBody = `
    <div class="grid grid-cols-1 xl:grid-cols-2 gap-x-space-md">
      ${row("Tiêu đề thông báo", NOTIFICATION_TITLE)}
      ${row("Câu hỏi xác nhận", QUESTION)}
      ${row("Hồ sơ áp dụng", current.case_code)}
      ${row("Người gửi", current.intent_requester_name)}
      ${row("Người nhận", current.intent_recipient_name)}
      ${row("Thời gian gửi", current.intent_request_sent_at)}
      ${row("Hạn phản hồi", current.response_due_at)}
      ${row("Nội dung đã gửi", current.intent_request_content)}
      ${row("Mã nhật ký gửi", current.intent_log_id)}
    </div>
    <div class="mt-3 rounded-lg bg-emerald-50 px-3 py-2 font-body-sm text-body-sm text-emerald-700">
      Yêu cầu đã gửi cho đúng nhân viên của hồ sơ; xem chi tiết ở mục Lịch sử xử lý bên dưới.
    </div>`;
  const pendingBody = intentForm(
    data,
    current,
    canSubmit,
    statusHint,
  );
  return card(
    "1",
    "Mẫu thông báo xác nhận nguyện vọng",
    "Mẫu cố định theo nghiệp vụ; dữ liệu nhân viên và hợp đồng lấy từ hồ sơ thực.",
    sent ? sentBody : pendingBody,
    badge(status, sent ? "bg-emerald-50 text-emerald-700" : "bg-primary-fixed text-on-primary-fixed"),
  );
};

export const renderResponseArea = (data) => {
  const current = first(data.groups?.processing_history?.current_case);
  const responded = Boolean(
    current.employee_responded_at || current.employee_intent,
  );
  const sent = Boolean(current.intent_request_sent_at || current.intent_log_id);
  const intent = String(current.employee_intent || "").trim();
  const stateLabel = responded
    ? intent === "Không đồng ý"
      ? "Không đồng ý"
      : intent === "Đồng ý"
        ? "Đồng ý"
        : "Đã phản hồi"
    : sent
      ? "Đang chờ phản hồi"
      : "Chưa gửi yêu cầu";
  const stateClass = responded
    ? intent === "Không đồng ý"
      ? "bg-error-container text-on-error-container"
      : "bg-emerald-50 text-emerald-700"
    : sent
      ? "bg-tertiary-container text-on-tertiary-container"
      : "bg-surface-container-high text-on-surface-variant";
  const body = responded
    ? `<div class="grid grid-cols-1 xl:grid-cols-2 gap-x-space-md">
        ${row("Kết quả", intent)}
        ${row("Thời gian phản hồi", current.employee_responded_at)}
        ${row("Người phản hồi", current.employee_responder_name || current.employee_responder_employee_id)}
        ${row("Lý do / nguyện vọng", current.employee_intent_note)}
      </div>`
    : sent
      ? `<div class="grid grid-cols-1 xl:grid-cols-2 gap-x-space-md">
          ${row("Trạng thái", "Đang chờ phản hồi")}
          ${row("Thời gian gửi", fmtDateTime(current.intent_request_sent_at))}
          ${row("Người gửi", current.intent_requester_name)}
          ${row("Người nhận", current.intent_recipient_name)}
          ${row("Hạn phản hồi", fmtDateTime(current.response_due_at))}
          ${row("Nội dung đã gửi", current.intent_request_content)}
        </div>`
      : `<div class="font-body-sm text-body-sm text-on-surface-variant">HR chưa gửi yêu cầu xác nhận nguyện vọng cho nhân viên.</div>`;
  return card(
    "2",
    "Kết quả phản hồi nhân viên",
    "Trạng thái được suy từ log gửi yêu cầu và log phản hồi trên cùng hồ sơ.",
    body,
    badge(stateLabel, stateClass),
  );
};

const isContinue = (val) =>
  val === "Tiếp tục tái ký" ||
  val === "Tái ký có điều kiện" ||
  val === "Đề xuất tiếp tục sử dụng";
const isStop = (val) =>
  val === "Không tiếp tục tái ký" || val === "Không đề xuất tiếp tục sử dụng";

const parseSnapshot = (raw) => {
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
};

const renderManagerEvalDetails = (managerLog, current) => {
  const result = managerLog?.result || {};
  const snapshot = parseSnapshot(current.evaluation_snapshot);
  const recommendation = current.manager_recommendation || result.result || "";
  if (!recommendation) return "";
  const items = result.items && typeof result.items === "object" ? result.items : {};
  const orderedKeys = [
    "work_result",
    "expertise",
    "work_attitude",
    "strengths",
    "limitations",
    "general_comment",
  ];
  const extraKeys = Object.keys(items).filter((k) => !orderedKeys.includes(k));
  const detailHtml = [...orderedKeys, ...extraKeys]
    .filter((key) => String(items[key] || "").trim())
    .map((key) =>
      row(LEGACY_EVALUATION_LABELS[key] || EXTRA_EVAL_LABELS[key] || key, items[key]),
    )
    .join("");
  const note = result.note || current.manager_reason || "";
  const isSpecial = Boolean(snapshot.is_special_circumstance || result.is_special_circumstance);
  const specialReason = snapshot.special_circumstance_reason || result.special_circumstance_reason || "";
  const conditionalGoals = snapshot.conditional_goals || result.conditional_goals || "";
  const isDiscrepancy = Boolean(
    current.is_discrepancy_flagged || snapshot.is_discrepancy_flagged || result.is_discrepancy_flagged,
  );
  const empFeedback = snapshot.employee_feedback || null;

  const auditBadges = [];
  if (isSpecial) {
    auditBadges.push(
      `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-label-sm font-semibold bg-purple-500/15 text-purple-700 dark:text-purple-300">Hoàn cảnh đặc biệt</span>`,
    );
  }
  if (isDiscrepancy) {
    auditBadges.push(
      `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-label-sm font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">Chênh lệch đánh giá ≥ 1.50 điểm</span>`,
    );
  }
  const empSignedOrAgreed =
    current.employee_review_status === "AGREED" ||
    ["STEP_11_HR_REVIEW_SIGNED", "STEP_12_DIRECTOR_SIGN", "COMPLETED"].includes(
      String(current.current_stage || "").toUpperCase(),
    ) ||
    String(current.case_status || "").toUpperCase() === "COMPLETED";

  if (empFeedback?.status === "AGREED" || empSignedOrAgreed) {
    auditBadges.push(
      `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-label-sm font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">NV: Đã đồng thuận</span>`,
    );
  } else if (empFeedback?.status === "HAS_COMMENT") {
    auditBadges.push(
      `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-label-sm font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300">NV: Có ý kiến bổ sung</span>`,
    );
  } else {
    auditBadges.push(
      `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-label-sm font-semibold bg-slate-500/15 text-slate-600 dark:text-slate-300">NV: Chưa phản hồi</span>`,
    );
  }

  return `
    <div class="mt-3 rounded-lg border border-surface-variant bg-surface-container-low p-3 flex flex-col gap-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="font-label-md text-label-md text-on-surface font-semibold">Kết quả đánh giá từ quản lý trực tiếp</div>
        <div class="flex flex-wrap items-center gap-1.5">${auditBadges.join("")}</div>
      </div>
      ${isSpecial && specialReason ? `<div class="rounded border border-purple-400/40 bg-purple-500/10 px-2.5 py-2 text-body-sm text-on-surface"><strong class="text-purple-700 dark:text-purple-300">Giải trình hoàn cảnh đặc biệt:</strong> ${esc(specialReason)}</div>` : ""}
      ${conditionalGoals ? `<div class="rounded border border-amber-400/40 bg-amber-500/10 px-2.5 py-2 text-body-sm text-on-surface"><strong class="text-amber-700 dark:text-amber-300">Mục tiêu / KPI cần cải thiện kỳ tới:</strong> ${esc(conditionalGoals)}</div>` : ""}
      ${empFeedback?.status === "HAS_COMMENT" && empFeedback.note ? `<div class="rounded border border-rose-400/40 bg-rose-500/10 px-2.5 py-2 text-body-sm text-on-surface"><strong class="text-rose-700 dark:text-rose-300">Ý kiến phản hồi của nhân viên:</strong> ${esc(empFeedback.note)}</div>` : ""}
      <div class="grid grid-cols-1 xl:grid-cols-2 gap-x-space-md">
        ${row("Đề xuất", recommendation)}
        ${row("Thời gian gửi", fmtDateTime(current.manager_evaluated_at || managerLog?.evaluated_at))}
        ${row("Người đánh giá", managerLog?.evaluator_name || current.manager_name)}
        ${row("Lý do đề xuất", note)}
        ${detailHtml}
      </div>
    </div>`;
};

export const renderEvaluationArea = (data) => {
  const current = first(data.groups?.processing_history?.current_case);
  const logs = data.groups?.processing_history?.evaluation?.items || [];
  const managerLog = logs.find(
    (log) => log.action_code === "STEP_5_MANAGER_EVALUATION_RECORDED",
  );
  const hrLog = logs.find(
    (log) => log.action_code === "STEP_5_HR_EVALUATION_RECORDED",
  );
  const managerResult = managerLog?.result;
  const hrResult = hrLog?.result;
  const managerRec = current.manager_recommendation || managerResult?.result || "";
  const agreed = String(current.employee_intent || "").trim() === "Đồng ý";
  const employeeDeclined =
    String(current.employee_intent || "").trim() === "Không đồng ý";
  const evaluationStarted =
    String(current.current_stage || "").trim() === "STEP_5_EVALUATION";
  const isClosedNoRenewal = current.case_status === "NOT_RENEWED";
  const isRejectedProposal = current.case_status === "REJECTED";
  const isCompleted = current.case_status === "COMPLETED";
  const isProposalApproved =
    String(current.approval_status || "").toUpperCase() === "APPROVED";
  const proposalStatus = String(current.proposal_status || "").toUpperCase();

  const stateLabel = isClosedNoRenewal
    ? "Đã đóng - Không tái ký"
    : isRejectedProposal
      ? "Giám đốc từ chối đề xuất"
      : employeeDeclined
        ? "Nhân viên không đồng ý tái ký"
        : !agreed
          ? "Chưa đủ điều kiện"
          : isCompleted
            ? "Đã hoàn tất tái ký"
            : isContinue(managerRec)
              ? managerRec === "Tái ký có điều kiện"
                ? "Đề xuất: Tái ký có điều kiện"
                : "Đề xuất: Tiếp tục tái ký"
              : isStop(managerRec)
                ? "Đề xuất: Không tiếp tục tái ký"
                : evaluationStarted
                  ? "Đang chờ quản lý đánh giá"
                  : "Chờ HR giao đánh giá";
  const stateClass =
    isClosedNoRenewal || isRejectedProposal || employeeDeclined || isStop(managerRec)
      ? "bg-error-container text-on-error-container"
      : !agreed
        ? "bg-surface-container-high text-on-surface-variant"
        : isContinue(managerRec) || isCompleted
          ? managerRec === "Tái ký có điều kiện" && !isCompleted
            ? "bg-amber-50 text-amber-700"
            : "bg-emerald-50 text-emerald-700"
          : evaluationStarted
            ? "bg-tertiary-container text-on-tertiary-container"
            : "bg-amber-50 text-amber-700";

  const stepMatch = String(current.current_stage || "").match(/STEP_(\d+)/);
  const stepNum = stepMatch ? Number(stepMatch[1]) : 0;

  const contract = first(data.groups?.current_contract);
  const contractCodeLabel = contract.contract_code ? ` ${contract.contract_code}` : "";
  const contractEndText = contract.end_date ? fmtDate(contract.end_date) : "ngày hết hạn hợp đồng";
  const defaultDeclineNotice = `Phòng Nhân sự đã tiếp nhận phản hồi không tái ký hợp đồng${contractCodeLabel} của bạn. Hợp đồng sẽ kết thúc theo đúng thời hạn (${contractEndText}). Vui lòng chủ động sắp xếp và bàn giao công việc, tài sản theo quy định trước ngày hết hạn hợp đồng.`;
  const defaultStopNotice = `Phòng Nhân sự thông báo hợp đồng${contractCodeLabel} sẽ không tiếp tục tái ký và kết thúc theo đúng thời hạn (${contractEndText}). Vui lòng chủ động sắp xếp và bàn giao công việc, tài sản theo quy định trước ngày hết hạn hợp đồng.`;

  let actionBlock = "";
  if (agreed && data.can_request_evaluation) {
    actionBlock = `<button id="crpOpenEvaluationRequest" type="button" class="h-9 px-4 rounded bg-primary text-on-primary font-label-md text-label-md">Tạo yêu cầu đánh giá</button>`;
  } else if (isClosedNoRenewal) {
    actionBlock = `<div class="w-full rounded-lg bg-surface-container-low px-3 py-2 font-body-sm text-body-sm text-on-surface">Đã tiếp nhận không tiếp tục tái ký và gửi thông báo kết thúc hợp đồng theo thời hạn cho nhân viên (${esc(dash(current.closed_reason))}). Hợp đồng cũ và toàn bộ lịch sử được giữ nguyên.</div>`;
  } else if (employeeDeclined && !isCompleted && !isClosedNoRenewal) {
    actionBlock = `
      <div class="w-full rounded-lg border border-error/30 bg-error-container/30 p-3 flex flex-col gap-2.5">
        <div class="font-label-md text-label-md text-on-surface font-semibold">Nhân viên đã từ chối tái ký — HR tiếp nhận &amp; gửi thông báo kết thúc hợp đồng theo thời hạn</div>
        <label class="text-label-sm text-on-surface-variant">Ghi nhận lý do lưu hồ sơ <span class="text-error">*</span>
          <textarea id="crpCloseNoRenewalReason" rows="2" maxlength="5000" class="mt-1 w-full px-2.5 py-2 rounded border border-surface-variant bg-surface-container-lowest text-body-sm text-on-surface" placeholder="Nhập ghi chú / lý do xác nhận không tiếp tục tái ký (bắt buộc)">${esc(current.employee_intent_note || "")}</textarea>
        </label>
        <label class="text-label-sm text-on-surface-variant">Nội dung thông báo gửi cho nhân viên <span class="text-error">*</span>
          <textarea id="crpCloseNoRenewalNotice" rows="3" maxlength="2000" class="mt-1 w-full px-2.5 py-2 rounded border border-surface-variant bg-surface-container-lowest text-body-sm text-on-surface" placeholder="Nhập thông báo kết thúc hợp đồng theo thời hạn và hướng dẫn bàn giao công việc">${esc(defaultDeclineNotice)}</textarea>
        </label>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div id="crpCloseNoRenewalMessage" class="hidden font-label-sm text-label-sm"></div>
          <button id="crpCloseNoRenewalBtn" type="button" class="h-9 px-4 rounded bg-error text-on-error font-label-md text-label-md">Tiếp nhận &amp; gửi thông báo kết thúc HĐ cho nhân viên</button>
        </div>
      </div>`;
  } else if (isRejectedProposal) {
    actionBlock = `<div class="w-full rounded-lg border border-error/30 bg-error-container/30 px-3 py-2 font-body-sm text-body-sm text-on-surface">Giám đốc đã từ chối đề xuất tái ký (${esc(dash(current.closed_reason))}). Vui lòng chuyển sang quy trình kết thúc / thanh lý hợp đồng.</div>`;
  } else if (isContinue(managerRec) && !isCompleted && !isClosedNoRenewal) {
    const stageStr = String(current.current_stage || "").toUpperCase();
    if (stageStr === "STEP_5B_CONDITION_CONFIRM") {
      actionBlock = `<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-800 font-label-sm text-label-sm font-semibold">Tái ký có điều kiện — Đang chờ Nhân viên xác nhận đồng ý điều kiện / mục tiêu KPI tại Hồ sơ cá nhân</span>`;
    } else if (stageStr === "STEP_5B_CONDITION_DISPUTED") {
      actionBlock = `<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-800 font-label-sm text-label-sm font-semibold">Nhân viên chưa đồng ý / đề nghị trao đổi thêm về điều kiện tái ký — HR cần trao đổi xử lý</span>`;
    } else if (stageStr === "STEP_10_EMPLOYEE_SIGN" || stageStr === "STEP_10_EMPLOYEE_REVIEW") {
      actionBlock = `<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/15 text-sky-800 font-label-sm text-label-sm font-semibold">Đã gửi hợp đồng mới cho Nhân viên — Đang chờ Nhân viên xem &amp; ký xác nhận</span>`;
    } else if (stageStr === "STEP_11_HR_REVIEW_SIGNED") {
      actionBlock = `<button id="crpGoDraftSection" type="button" class="h-9 px-4 rounded bg-primary text-on-primary font-label-md text-label-md">Nhân viên đã ký — Mở mục Trình Giám đốc duyệt &amp; ký</button>`;
    } else if (stageStr === "STEP_12_DIRECTOR_SIGN") {
      actionBlock = `<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-800 font-label-sm text-label-sm font-semibold">Đã trình Giám đốc duyệt &amp; ký chốt hợp đồng tái ký</span>`;
    } else if (stageStr === "EMPLOYEE_DECLINED" || String(current.case_status || "").toUpperCase() === "EMPLOYEE_DECLINED") {
      actionBlock = `<button id="crpGoDraftSection" type="button" class="h-9 px-4 rounded bg-rose-600 text-white font-label-md text-label-md font-semibold">Nhân viên từ chối tái ký — Mở xử lý (Thương lượng / Chốt hết hạn)</button>`;
    } else {
      actionBlock = `<button id="crpGoDraftSection" type="button" class="h-9 px-4 rounded bg-primary text-on-primary font-label-md text-label-md">Tạo hợp đồng mới &amp; gửi Nhân viên ký</button>`;
    }
  } else if (isStop(managerRec) && !isCompleted && !isClosedNoRenewal) {
    actionBlock = `
      <div class="w-full rounded-lg border border-error/30 bg-error-container/30 p-3 flex flex-col gap-2.5">
        <div class="font-label-md text-label-md text-on-surface font-semibold">Quản lý đề xuất Không tiếp tục tái ký — HR tiếp nhận &amp; gửi thông báo kết thúc hợp đồng</div>
        <label class="text-label-sm text-on-surface-variant">Ghi nhận lý do lưu hồ sơ <span class="text-error">*</span>
          <textarea id="crpCloseNoRenewalReason" rows="2" maxlength="5000" class="mt-1 w-full px-2.5 py-2 rounded border border-surface-variant bg-surface-container-lowest text-body-sm text-on-surface" placeholder="Nhập ghi chú / lý do xác nhận không tiếp tục tái ký (bắt buộc)">${esc(managerResult?.note || "")}</textarea>
        </label>
        <label class="text-label-sm text-on-surface-variant">Nội dung thông báo gửi cho nhân viên <span class="text-error">*</span>
          <textarea id="crpCloseNoRenewalNotice" rows="3" maxlength="2000" class="mt-1 w-full px-2.5 py-2 rounded border border-surface-variant bg-surface-container-lowest text-body-sm text-on-surface" placeholder="Nhập thông báo kết thúc hợp đồng theo thời hạn và hướng dẫn bàn giao công việc">${esc(defaultStopNotice)}</textarea>
        </label>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div id="crpCloseNoRenewalMessage" class="hidden font-label-sm text-label-sm"></div>
          <button id="crpCloseNoRenewalBtn" type="button" class="h-9 px-4 rounded bg-error text-on-error font-label-md text-label-md">Xác nhận &amp; gửi thông báo kết thúc HĐ cho nhân viên</button>
        </div>
      </div>`;
  } else if (!agreed) {
    actionBlock = `<span class="font-body-sm text-body-sm text-on-surface-variant">Chỉ giao đánh giá sau khi nhân viên phản hồi đồng ý.</span>`;
  } else if (evaluationStarted && !managerRec) {
    actionBlock = `<span class="font-body-sm text-body-sm text-on-surface-variant">Đã gửi yêu cầu đánh giá tới ${esc(dash(current.manager_name))} (${esc(dash(current.manager_username))}). Đang chờ quản lý hoàn tất form đánh giá.</span>`;
  }

  const body = `
    <div class="grid grid-cols-1 xl:grid-cols-2 gap-x-space-md">
      ${row("Giai đoạn hiện tại", current.current_stage)}
      ${row("Người quản lý nhận yêu cầu", `${dash(current.manager_name)} (${dash(current.manager_code)})`)}
      ${row("Tài khoản nhận", current.manager_username)}
      ${row("Kết quả đánh giá quản lý", managerRec || "-")}
      ${row("Kết quả đánh giá HR", hrResult?.result || hrResult || "-")}
    </div>
    ${renderManagerEvalDetails(managerLog, current)}
    <div class="mt-3 flex flex-wrap items-center gap-2">
      ${actionBlock}
    </div>`;
  return card(
    "3",
    "Đánh giá sau xác nhận nguyện vọng",
    "HR giao cho đúng quản lý trực tiếp; quản lý gửi kết quả về HR để làm căn cứ lập đề xuất.",
    body,
    badge(stateLabel, stateClass),
  );
};
