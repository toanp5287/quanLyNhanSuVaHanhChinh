import { esc, fmtDate, fmtMoney } from "./format.js";
import {
  assignContractSigners,
  assignDraftWriter,
  completeRenewalSigning,
  confirmRenewalExpiry,
  createRenewalCounterOffer,
  directorApproveSignRenewal,
  downloadContractDraftFile,
  fetchContractDraft,
  recordEmployeeDraftReview,
  markSigningReady,
  recordSignatureReference,
  respondDraftAssignment,
  saveDraftVersion,
  submitDraftForReview,
  submitDraftToDirector,
} from "./contract-draft-api.js";
import {
  draftSignatureRows,
  draftVersionRows,
} from "./contract-draft-templates.js";
import { confirmAction } from "./confirm.js";
import { openDirectorSignModal } from "./director-signature-pad.js";
import { getCurrentUser, hasPermission } from "../../services/auth.service.js";

const state = { detail: null, busy: false };

const CONTRACT_TYPE_VI = {
  FIXED_TERM: "Xác định thời hạn",
  FIXED_TERM_1Y: "Xác định thời hạn 1 năm",
  FIXED_TERM_2Y: "Xác định thời hạn 2 năm",
  FIXED_TERM_3Y: "Xác định thời hạn 3 năm",
  INDEFINITE: "Không xác định thời hạn",
  INDEFINITE_TERM: "Không xác định thời hạn",
  PROBATION: "Thử việc",
  INTERNSHIP: "Thực tập",
  SEASONAL: "Thời vụ",
  PART_TIME: "Bán thời gian",
  FREELANCE: "Cộng tác viên",
};

const formatContractTypeVi = (raw) => {
  const key = String(raw || "").trim().toUpperCase();
  return CONTRACT_TYPE_VI[key] || String(raw || "").trim() || "";
};

const value = (id) => document.getElementById(id)?.value?.trim() || "";

const setMessage = (text, isError = false) => {
  const el = document.getElementById("crDraftMessage");
  if (!el) return;
  el.textContent = text || "";
  el.className = `mt-3 font-label-sm text-label-sm ${
    text ? (isError ? "text-error" : "text-primary") : "hidden"
  }`;
};

const errorText = (error) =>
  error.response?.data?.message || error.message || "Thao tác không thành công.";

const basePayload = () => ({
  case_id: value("crDraftCaseId"),
  expected_updated_at: state.detail?.updated_at || state.detail?.updatedAt || "",
});

const fillActorSelect = (id, list, placeholder) => {
  const el = document.getElementById(id);
  if (!el) return;
  const current = el.value;
  el.innerHTML =
    `<option value="">${esc(placeholder)}</option>` +
    (list || [])
      .map(
        (u) =>
          `<option value="${esc(u.user_id)}">${esc(u.full_name || u.username)} (${esc(u.username || u.user_id)})</option>`,
      )
      .join("");
  if (current) el.value = current;
};

const addDaysIso = (isoDate, days) => {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return "";
  const date = new Date(`${isoDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

const CONTRACT_TYPE_MONTHS = {
  FIXED_TERM_1Y: 12,
  FIXED_TERM_2Y: 24,
  FIXED_TERM_3Y: 36,
};

const addMonthsMinusOneDayIso = (iso, months) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + months, d - 1)).toISOString().slice(0, 10);
};

const suggestDatesFromOld = (oldStart, oldEnd, contractType = "") => {
  if (!oldEnd || !/^\d{4}-\d{2}-\d{2}/.test(oldEnd)) return { start: "", end: "" };
  const nextStart = addDaysIso(oldEnd, 1);
  if (!nextStart) return { start: "", end: "" };
  const normalizedType = String(contractType || "").trim().toUpperCase();
  if (normalizedType === "INDEFINITE") {
    return { start: nextStart, end: "" };
  }
  if (CONTRACT_TYPE_MONTHS[normalizedType]) {
    return { start: nextStart, end: addMonthsMinusOneDayIso(nextStart, CONTRACT_TYPE_MONTHS[normalizedType]) };
  }
  let durationDays = 364;
  if (oldStart && /^\d{4}-\d{2}-\d{2}/.test(oldStart)) {
    const d1 = new Date(`${oldStart.slice(0, 10)}T00:00:00`);
    const d2 = new Date(`${oldEnd.slice(0, 10)}T00:00:00`);
    const diff = Math.round((d2 - d1) / 86400000);
    if (diff > 0 && diff <= 1096) durationDays = diff;
  }
  return { start: nextStart, end: addDaysIso(nextStart, durationDays) };
};

const renderSummary = (detail) => {
  const summary = document.getElementById("crDraftSummary");
  if (!summary) return;
  if (!detail) {
    summary.textContent = "Chưa tải hồ sơ.";
    return;
  }
  const newContractInfo = detail.new_contract
    ? ` · HĐ mới: ${detail.new_contract.contract_code} (${detail.new_contract.status})`
    : " · Chưa tạo mã HĐ mới";
  const reviewBadge =
    detail.employee_review_status === "EMPLOYEE_DECLINED" ||
    String(detail.case_status || "").toUpperCase() === "EMPLOYEE_DECLINED"
      ? "Nhân viên từ chối"
      : detail.employee_review_status === "AGREED"
        ? "NV đã đồng ý"
        : detail.employee_review_status === "WAITING"
          ? "Đang chờ NV xem xét"
          : detail.employee_review_status === "REVISION_REQUESTED"
            ? `NV đề nghị sửa: ${detail.employee_review_note || ""}`
            : "Chưa gửi NV xem xét";
  const isEmployeeDeclined =
    String(detail.case_status || "").toUpperCase() === "EMPLOYEE_DECLINED" ||
    String(detail.employee_review_status || "").toUpperCase() === "EMPLOYEE_DECLINED";
  const roundNum = Number(detail.renewal_round || 1);
  const roundTag = roundNum > 1 ? ` · Vòng ${roundNum}` : "";
  const isConditional = detail.manager_recommendation === "Tái ký có điều kiện";
  const conditionalBanner =
    isConditional || detail.conditional_goals
      ? `<div class="mt-2 rounded border border-amber-400/50 bg-amber-500/10 px-2.5 py-2 text-body-sm text-on-surface">
          <span class="inline-flex items-center px-2 py-0.5 rounded-full text-label-sm font-semibold bg-amber-500/20 text-amber-800 dark:text-amber-300 mr-2">Tái ký có điều kiện</span>
          <span><strong>Mục tiêu / KPI cần đưa vào hợp đồng:</strong> ${esc(detail.conditional_goals || "Theo đánh giá của Quản lý")}</span>
        </div>`
      : "";
  summary.innerHTML = `
    <div class="font-label-md text-label-md">${esc(detail.case_code || detail.case_id)}${esc(roundTag)} · ${esc(detail.employee_name || "-")} (${esc(detail.employee_code || "-")})${esc(newContractInfo)}</div>
    <div class="mt-1">HĐ cũ: <span class="font-medium">${esc(detail.contract_code || "-")}</span> · ${esc(formatContractTypeVi(detail.old_contract_type) || "-")} · ${fmtDate(detail.old_start_date)} → ${fmtDate(detail.old_end_date)} · Lương ký: ${fmtMoney(detail.old_signed_salary)} · Lương BH: ${fmtMoney(detail.old_insurance_salary)}</div>
    <div class="mt-1">Quản lý đánh giá: <span class="font-medium">${esc(detail.manager_recommendation || "-")}</span> · Phê duyệt GĐ: <span class="font-medium">${esc(detail.approval_status === "APPROVED" ? "Đã phê duyệt" : detail.approval_status || "Chưa duyệt")}</span> · Xem xét NV: <span class="font-medium ${isEmployeeDeclined ? "text-rose-700 font-bold" : ""}">${esc(reviewBadge)}</span></div>
    ${conditionalBanner}
    <div class="mt-1 text-on-surface-variant">${esc((detail.limitations || []).join(" "))}</div>`;

  const declinedBox = document.getElementById("crDraftDeclinedBox");
  if (declinedBox) {
    if (isEmployeeDeclined) {
      declinedBox.classList.remove("hidden");
      declinedBox.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-600 text-white">Nhân viên từ chối</span>
            <span class="font-semibold text-rose-900">Hồ sơ tái ký vòng ${esc(roundNum)} đã bị nhân viên từ chối</span>
          </div>
          ${detail.declined_at ? `<span class="text-xs text-rose-700">Thời điểm từ chối: ${esc(detail.declined_at)}</span>` : ""}
        </div>
        <div class="mt-2 rounded border border-rose-200 bg-white/80 px-3 py-2 text-body-sm text-on-surface whitespace-pre-line">
          <span class="font-semibold text-rose-900">Lý do nhân viên từ chối:</span> ${esc(detail.decline_reason || detail.employee_review_note || "Không có ghi chú")}
        </div>
        <div class="mt-2 text-xs text-rose-800">
          Hợp đồng hiện tại (<strong>${esc(detail.contract_code || "-")}</strong>) vẫn giữ trạng thái hiệu lực đến hết ngày <strong>${detail.old_end_date ? fmtDate(detail.old_end_date) : "Chưa xác định ngày kết thúc"}</strong>. HR có thể thương lượng lại bằng đề xuất mới (Vòng ${esc(roundNum + 1)}) hoặc xác nhận chấm dứt khi hết hạn.
        </div>
        <div class="mt-3 flex flex-wrap gap-2">
          <button id="crDraftOpenCounterOffer" type="button" class="h-9 px-3.5 rounded bg-primary text-on-primary font-label-sm text-label-sm font-semibold hover:opacity-90">Tạo đề xuất mới (Thương lượng lại)</button>
          <button id="crDraftConfirmExpiry" type="button" class="h-9 px-3.5 rounded border border-rose-600 bg-white text-rose-700 font-label-sm text-label-sm font-semibold hover:bg-rose-50">Xác nhận chấm dứt khi hết hạn</button>
        </div>
      `;
    } else {
      declinedBox.classList.add("hidden");
      declinedBox.innerHTML = "";
    }
  }
  const versions = document.getElementById("crDraftVersions");
  if (versions) versions.innerHTML = draftVersionRows(detail.versions, detail.case_id);
  const signatures = document.getElementById("crDraftSignatures");
  if (signatures) signatures.innerHTML = draftSignatureRows(detail.signatures, detail);

  const actors = detail.actors || {};
  const defaultSigner = actors.default_company_signer || actors.company_signers?.[0] || null;
  fillActorSelect("crDraftAssignee", actors.drafters, "Chọn người soạn");
  fillActorSelect("crDraftCompanySigner", actors.company_signers, "Người ký công ty");
  fillActorSelect("crDraftCompleteSigner", actors.company_signers, "Chọn người ký đại diện công ty");
  fillActorSelect("crDraftDelegateSignerSelect", actors.company_signers, "Chọn người ký được ủy quyền");
  fillActorSelect(
    "crDraftEmployeeSigner",
    actors.employee_user ? [actors.employee_user] : [],
    "Người ký nhân viên",
  );
  const defaultSignerLabel = document.getElementById("crDraftDefaultSignerLabel");
  if (defaultSignerLabel) {
    defaultSignerLabel.textContent = defaultSigner
      ? `${defaultSigner.full_name || defaultSigner.username}${String(defaultSigner.role_id || "").toUpperCase() === "DIRECTOR" ? " (Giám đốc)" : ""}`
      : "Giám đốc";
  }
  const ncApproval = String(detail.new_contract?.approval_status || "").toUpperCase();
  const isEmployeeSigned =
    ncApproval === "EMPLOYEE_SIGNED" ||
    String(detail.employee_review_status || "").toUpperCase() === "AGREED" ||
    Boolean(detail.signatures?.EMPLOYEE);
  const isPendingDirector = ["PENDING_APPROVAL", "APPROVED"].includes(ncApproval);
  const done = detail.completion_status === "COMPLETED" || ncApproval === "SIGNED";
  const currentUser = getCurrentUser();
  const currentRole = String(currentUser?.role_id || "").trim().toUpperCase();
  const isDirector = currentRole === "DIRECTOR";
  const canSignAsCompany =
    isDirector ||
    currentRole === "SUPER_ADMIN" ||
    hasPermission("HR.CONTRACT_SIGN", currentUser);
  const currentUid = Number(currentUser?.user_id || 0);
  const isAssignedSigner = Boolean(
    currentUid > 0 &&
      Array.isArray(detail.assignments) &&
      detail.assignments.some(
        (a) =>
          a.is_current &&
          String(a.stage_code || "").toUpperCase() === "STEP_12_DIRECTOR_SIGN" &&
          Number(a.assignee_user_id) === currentUid &&
          Number(a.assigned_by_user_id || 0) !== currentUid,
      ),
  );

  const saveVerBtn = document.getElementById("crDraftSaveVersion");
  if (saveVerBtn) saveVerBtn.disabled = isEmployeeDeclined || done;
  const submitRevBtn = document.getElementById("crDraftSubmitReview");
  if (submitRevBtn) submitRevBtn.disabled = isEmployeeDeclined || done;

  const signerTargetBox = document.getElementById("crDraftSignerTargetBox");
  if (signerTargetBox) {
    signerTargetBox.classList.toggle("hidden", isDirector || isPendingDirector || done || isEmployeeDeclined);
  }

  const submitDirectorBtn = document.getElementById("crDraftSubmitDirector");
  if (submitDirectorBtn) {
    submitDirectorBtn.hidden = isDirector || isPendingDirector || done || isEmployeeDeclined;
    submitDirectorBtn.disabled = !isEmployeeSigned || done || isEmployeeDeclined;
    const signerShortName = defaultSigner?.full_name || "Giám đốc";
    submitDirectorBtn.textContent = done
      ? "Đã hoàn tất tái ký"
      : isPendingDirector
        ? "Đã trình Giám đốc duyệt & ký"
        : isEmployeeSigned
          ? `Trình Giám đốc ký (${signerShortName})`
          : "Chờ Nhân viên ký xác nhận trước khi trình Giám đốc";
  }

  const directorSignBtn = document.getElementById("crDraftDirectorApproveSign");
  if (directorSignBtn) {
    const showDirSign = (canSignAsCompany || isAssignedSigner) && isPendingDirector && !done && !isEmployeeDeclined;
    directorSignBtn.classList.toggle("hidden", !showDirSign);
    directorSignBtn.disabled = !showDirSign;
  }

  const gateHint = document.getElementById("crDraftDirectorGateHint");
  if (gateHint) {
    gateHint.textContent = isEmployeeDeclined
      ? "Nhân viên đã từ chối tái ký hồ sơ này. Vui lòng chọn Tạo đề xuất mới (Thương lượng lại) hoặc Xác nhận chấm dứt khi hết hạn."
      : done
        ? "Hợp đồng tái ký đã được Giám đốc duyệt & ký chốt, kích hoạt thành công."
        : isPendingDirector
          ? "Hợp đồng (đã có chữ ký Nhân viên) đã được trình lên Giám đốc chờ duyệt & ký chốt."
          : isEmployeeSigned
            ? "Nhân viên đã ký xác nhận hợp đồng mới — HR có thể bấm Trình Giám đốc duyệt & ký ngay."
            : "Chỉ mở nút Trình Giám đốc duyệt & ký khi Nhân viên đã ký xác nhận hợp đồng mới (approval_status = EMPLOYEE_SIGNED).";
  }

  const completeBtn = document.getElementById("crDraftCompleteSigning");
  if (completeBtn) {
    const employeeConfirmed =
      detail.employee_review_status === "AGREED" ||
      Boolean(detail.signatures?.EMPLOYEE) ||
      ["EMPLOYEE_SIGNED", "PENDING_APPROVAL", "APPROVED", "SIGNED"].includes(ncApproval);
    completeBtn.disabled = done || isEmployeeDeclined || !employeeConfirmed;
    completeBtn.textContent = isEmployeeDeclined
      ? "Hồ sơ đã bị Nhân viên từ chối"
      : done
        ? "Đã hoàn tất ký kết & lưu trữ"
        : !employeeConfirmed
          ? "Chờ nhân viên xem & ký xác nhận trước khi hoàn tất"
          : "Hoàn tất ký kết & lưu trữ thủ công";
  }
  const signedAtInput = document.getElementById("crDraftSignedAt");
  if (signedAtInput && !signedAtInput.value) {
    signedAtInput.value = new Date().toISOString().slice(0, 16);
  }
  const nc = detail.new_contract || {};
  const effectiveType = nc.contract_type || detail.proposed_contract_type || detail.old_contract_type || "";
  const suggested = suggestDatesFromOld(detail.old_start_date, detail.old_end_date, effectiveType);
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && val !== null && val !== undefined) el.value = String(val);
  };
  setVal("crDraftContractType", formatContractTypeVi(nc.contract_type || detail.proposed_contract_type || detail.old_contract_type || ""));
  setVal("crDraftStartDate", nc.start_date || detail.proposed_start_date || suggested.start || "");
  setVal("crDraftEndDate", nc.end_date || detail.proposed_end_date || suggested.end || "");
  setVal("crDraftSignedSalary", nc.signed_salary ?? detail.proposed_signed_salary ?? detail.old_signed_salary ?? "");
  setVal("crDraftInsuranceSalary", nc.insurance_salary ?? detail.proposed_insurance_salary ?? detail.old_insurance_salary ?? "");
  const defaultChangeNote = detail.proposal_note
    || (detail.conditional_goals ? `[Tái ký có điều kiện - Mục tiêu KPI]: ${detail.conditional_goals}` : "");
  if (defaultChangeNote) {
    setVal("crDraftChangeNote", defaultChangeNote);
    setVal("crDraftCompleteNote", defaultChangeNote);
  }
};

const loadDetail = async () => {
  const caseId = value("crDraftCaseId");
  if (!caseId) {
    setMessage("Vui lòng nhập mã hồ sơ.", true);
    return;
  }
  setMessage("Đang tải hồ sơ...");
  try {
    const res = await fetchContractDraft(caseId);
    state.detail = res.data?.data || null;
    renderSummary(state.detail);
    setMessage("");
  } catch (error) {
    state.detail = null;
    renderSummary(null);
    setMessage(errorText(error), true);
  }
};

const runAction = async (action, message, options = {}) => {
  if (state.busy) return;
  if (options.requiresReason && !value("crDraftReason")) {
    setMessage("Vui lòng ghi rõ lý do.", true);
    return;
  }
  if (!state.detail) {
    setMessage("Vui lòng tải hồ sơ trước.", true);
    return;
  }
  state.busy = true;
  setMessage("Đang xử lý...");
  try {
    const res = await action();
    setMessage([message, ...(res.data?.data?.limitations || [])].join(" "));
    await loadDetail();
    const caseId = state.detail?.case_id || value("crDraftCaseId");
    document.dispatchEvent(
      new CustomEvent("hrm:proposal-history", {
        detail: { caseId },
      }),
    );
    window.dispatchEvent(
      new CustomEvent("hrm:renewal-updated", { detail: { caseId } }),
    );
  } catch (error) {
    setMessage(errorText(error), true);
  } finally {
    state.busy = false;
  }
};

const openCounterOfferModal = (detail) => {
  if (!detail?.case_id) return;
  const existing = document.getElementById("crCounterOfferModal");
  if (existing) existing.remove();

  const nc = detail.new_contract || {};
  const effectiveType = nc.contract_type || detail.proposed_contract_type || detail.old_contract_type || "";
  const suggested = suggestDatesFromOld(detail.old_start_date, detail.old_end_date, effectiveType);
  const nextRound = Number(detail.renewal_round || 1) + 1;
  const initType = formatContractTypeVi(nc.contract_type || detail.proposed_contract_type || detail.old_contract_type) || "Xác định thời hạn 12 tháng";
  const initStart = nc.start_date || detail.proposed_start_date || suggested.start || "";
  const initEnd = nc.end_date || detail.proposed_end_date || suggested.end || "";
  const initSalary = nc.signed_salary ?? detail.proposed_signed_salary ?? detail.old_signed_salary ?? "";
  const initIns = nc.insurance_salary ?? detail.proposed_insurance_salary ?? detail.old_insurance_salary ?? "";

  const modal = document.createElement("div");
  modal.id = "crCounterOfferModal";
  modal.className = "fixed inset-0 z-[260] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4";
  modal.innerHTML = `
    <div class="bg-surface-container-lowest rounded-xl shadow-2xl border border-surface-variant w-[560px] max-w-full max-h-[90vh] overflow-y-auto p-5 space-y-3">
      <div class="flex items-start justify-between gap-2 pb-2 border-b border-surface-variant">
        <div>
          <h4 class="font-headline-sm text-base font-bold text-on-surface">Tạo đề xuất tái ký mới (Thương lượng lại · Vòng ${esc(nextRound)})</h4>
          <p class="text-xs text-on-surface-variant mt-0.5">Hồ sơ cũ (${esc(detail.case_code || detail.case_id)}) vẫn được giữ nguyên làm lịch sử audit. Bản đề xuất mới sẽ tự đẩy vào quy trình soạn thảo &amp; gửi ký.</p>
        </div>
        <button type="button" data-co-close class="h-7 w-7 rounded border border-surface-variant text-xs text-on-surface-variant hover:text-on-surface">✕</button>
      </div>
      <div class="rounded border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-900">
        <strong>Lý do nhân viên từ chối vòng trước:</strong> ${esc(detail.decline_reason || detail.employee_review_note || "—")}
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-label-sm">
        <label class="block text-on-surface-variant sm:col-span-2">Loại hợp đồng mới
          <input id="crCoContractType" value="${esc(initType)}" class="mt-1 w-full h-9 px-2.5 rounded border border-surface-variant bg-surface-container-lowest text-on-surface" />
        </label>
        <label class="block text-on-surface-variant">Ngày bắt đầu
          <input id="crCoStartDate" type="date" value="${esc(initStart)}" class="mt-1 w-full h-9 px-2.5 rounded border border-surface-variant bg-surface-container-lowest text-on-surface" />
        </label>
        <label class="block text-on-surface-variant">Ngày kết thúc
          <input id="crCoEndDate" type="date" value="${esc(initEnd)}" class="mt-1 w-full h-9 px-2.5 rounded border border-surface-variant bg-surface-container-lowest text-on-surface" />
        </label>
        <label class="block text-on-surface-variant">Mức lương ký mới (VNĐ)
          <input id="crCoSignedSalary" type="number" min="0" step="100000" value="${esc(initSalary)}" class="mt-1 w-full h-9 px-2.5 rounded border border-surface-variant bg-surface-container-lowest text-on-surface" />
        </label>
        <label class="block text-on-surface-variant">Mức lương bảo hiểm (VNĐ)
          <input id="crCoInsSalary" type="number" min="0" step="100000" value="${esc(initIns)}" class="mt-1 w-full h-9 px-2.5 rounded border border-surface-variant bg-surface-container-lowest text-on-surface" />
        </label>
        <label class="block text-on-surface-variant sm:col-span-2">Nội dung điều chỉnh / Ghi chú thương lượng
          <textarea id="crCoNote" rows="3" placeholder="VD: Điều chỉnh tăng lương ký theo đề xuất của nhân viên..." class="mt-1 w-full px-2.5 py-2 rounded border border-surface-variant bg-surface-container-lowest text-on-surface">${esc(detail.proposal_note || "")}</textarea>
        </label>
      </div>
      <div id="crCoError" class="hidden text-xs text-error font-medium"></div>
      <div class="flex justify-end gap-2 pt-2 border-t border-surface-variant">
        <button type="button" data-co-close class="h-9 px-4 rounded border border-surface-variant text-label-sm font-medium text-on-surface">Hủy</button>
        <button type="button" id="crCoSubmitBtn" class="h-9 px-4 rounded bg-primary text-on-primary text-label-sm font-semibold hover:opacity-90">Tạo đề xuất vòng ${esc(nextRound)}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const close = () => modal.remove();
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  modal.querySelectorAll("[data-co-close]").forEach((btn) => btn.addEventListener("click", close));

  modal.querySelector("#crCoSubmitBtn")?.addEventListener("click", async () => {
    const errEl = modal.querySelector("#crCoError");
    const submitBtn = modal.querySelector("#crCoSubmitBtn");
    const showErr = (msg) => {
      if (!errEl) return;
      errEl.textContent = msg;
      errEl.classList.toggle("hidden", !msg);
    };
    const signedSalaryRaw = modal.querySelector("#crCoSignedSalary")?.value?.trim() || "";
    if (signedSalaryRaw && Number(signedSalaryRaw) <= 0) {
      showErr("Mức lương ký mới phải lớn hơn 0.");
      return;
    }
    showErr("");
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Đang tạo đề xuất...";
    }
    try {
      const res = await createRenewalCounterOffer(detail.case_id, {
        proposed_contract_type: modal.querySelector("#crCoContractType")?.value?.trim() || "",
        proposed_start_date: modal.querySelector("#crCoStartDate")?.value?.trim() || "",
        proposed_end_date: modal.querySelector("#crCoEndDate")?.value?.trim() || "",
        proposed_signed_salary: signedSalaryRaw ? Number(signedSalaryRaw) : undefined,
        proposed_insurance_salary: modal.querySelector("#crCoInsSalary")?.value?.trim()
          ? Number(modal.querySelector("#crCoInsSalary").value.trim())
          : undefined,
        proposal_note: modal.querySelector("#crCoNote")?.value?.trim() || "",
      });
      const created = res.data?.data || {};
      close();
      if (created.case_id) {
        const input = document.getElementById("crDraftCaseId");
        if (input) input.value = String(created.case_id);
        setMessage(
          `Đã tạo đề xuất thương lượng mới ${created.case_code || `#${created.case_id}`} (Vòng ${created.renewal_round || nextRound}). Bạn có thể lưu & gửi hợp đồng mới cho nhân viên.`,
        );
        await loadDetail();
        window.dispatchEvent(
          new CustomEvent("hrm:renewal-updated", { detail: { caseId: created.case_id } }),
        );
      }
    } catch (error) {
      showErr(errorText(error));
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = `Tạo đề xuất vòng ${nextRound}`;
      }
    }
  });
};

const suggestScheduleDate = (endDateIso, daysBefore = 7) => {
  const today = new Date();
  const toIso = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (endDateIso && /^\d{4}-\d{2}-\d{2}/.test(String(endDateIso))) {
    const base = new Date(`${String(endDateIso).slice(0, 10)}T00:00:00`);
    if (!Number.isNaN(base.getTime())) {
      base.setDate(base.getDate() - daysBefore);
      if (base.getTime() > today.getTime()) return toIso(base);
    }
  }
  const tomorrow = new Date(today.getTime());
  tomorrow.setDate(tomorrow.getDate() + 1);
  return toIso(tomorrow);
};

const openConfirmExpiryModal = (detail) => {
  document.getElementById("crConfirmExpiryModal")?.remove();
  const endDateLabel = detail.old_end_date
    ? fmtDate(detail.old_end_date)
    : "Chưa xác định ngày kết thúc";
  const suggestedDate = suggestScheduleDate(detail.old_end_date, 7);
  const defaultNote = value("crDraftCompleteNote") || detail.decline_reason || "";

  const modal = document.createElement("div");
  modal.id = "crConfirmExpiryModal";
  modal.className = "fixed inset-0 z-[135] bg-black/50 flex items-center justify-center p-4";
  modal.innerHTML = `
    <div class="bg-surface-container-lowest rounded-xl shadow-2xl border border-surface-variant w-full max-w-xl overflow-hidden">
      <div class="px-5 py-4 border-b border-surface-variant flex items-center justify-between gap-2 bg-rose-50/70">
        <div>
          <h4 class="font-headline-sm text-base font-bold text-rose-900">Xác nhận chấm dứt hợp đồng khi hết hạn</h4>
          <p class="text-xs text-rose-800/90 mt-0.5">
            Hồ sơ <strong>${esc(detail.case_code || `#${detail.case_id}`)}</strong> · HĐ <strong class="font-mono">${esc(detail.contract_code || "—")}</strong> · NV <strong>${esc(detail.employee_name || "—")}</strong>
          </p>
        </div>
        <button type="button" data-close-expiry-modal class="w-8 h-8 rounded-lg hover:bg-rose-100 flex items-center justify-center text-rose-800">✕</button>
      </div>
      <form id="crConfirmExpiryForm" class="p-5 space-y-4 text-body-sm">
        <div id="crConfirmExpiryError" class="hidden rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-red-700 text-xs"></div>

        <div class="rounded-lg border border-amber-300/70 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950 space-y-1">
          <div>Ngày hết hạn hợp đồng: <strong class="text-rose-700">${esc(endDateLabel)}</strong></div>
          <div>Hợp đồng hiện tại vẫn giữ hiệu lực đến hết ngày kết thúc và <strong>KHÔNG</strong> khóa tài khoản nhân viên ngay lập tức.</div>
        </div>

        <div class="space-y-2">
          <div class="text-xs font-bold uppercase tracking-wide text-on-surface-variant">Chế độ gửi 2 phiếu bàn giao (Công việc &amp; Tài sản)</div>
          <label class="flex items-start gap-2.5 p-2.5 rounded-lg border border-surface-variant hover:border-primary cursor-pointer">
            <input type="radio" name="dispatch_mode" value="SEND_NOW" checked class="mt-0.5 accent-primary" />
            <div>
              <div class="font-semibold text-on-surface">Gửi ngay cả 2 phiếu</div>
              <div class="text-xs text-on-surface-variant">Chuyển trạng thái Đã gửi (SENT) và bắn thông báo cho nhân viên ngay lập tức.</div>
            </div>
          </label>
          <label class="flex items-start gap-2.5 p-2.5 rounded-lg border border-surface-variant hover:border-primary cursor-pointer">
            <input type="radio" name="dispatch_mode" value="SCHEDULE_SHARED" class="mt-0.5 accent-primary" />
            <div class="flex-1">
              <div class="font-semibold text-on-surface">Hẹn ngày gửi chung cho cả 2 phiếu</div>
              <div class="text-xs text-on-surface-variant">Lưu trạng thái Hẹn gửi (SCHEDULED), hệ thống tự động gửi lúc 08:00 đúng ngày đã chọn.</div>
              <div id="crExpirySharedDateWrap" class="hidden mt-2">
                <input id="crExpirySharedDate" type="date" value="${esc(suggestedDate)}" class="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-lowest text-sm" />
              </div>
            </div>
          </label>
          <label class="flex items-start gap-2.5 p-2.5 rounded-lg border border-surface-variant hover:border-primary cursor-pointer">
            <input type="radio" name="dispatch_mode" value="SCHEDULE_SEPARATE" class="mt-0.5 accent-primary" />
            <div class="flex-1">
              <div class="font-semibold text-on-surface">Hẹn ngày gửi riêng từng phiếu</div>
              <div class="text-xs text-on-surface-variant">Chọn ngày hẹn riêng cho Bàn giao công việc và Bàn giao tài sản (để trống = gửi ngay tờ đó).</div>
              <div id="crExpirySeparateDateWrap" class="hidden mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label class="block text-xs text-on-surface-variant">
                  Ngày gửi Bàn giao công việc
                  <input id="crExpiryWorkDate" type="date" value="${esc(suggestedDate)}" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-lowest text-sm text-on-surface" />
                </label>
                <label class="block text-xs text-on-surface-variant">
                  Ngày gửi Bàn giao tài sản
                  <input id="crExpiryAssetDate" type="date" value="${esc(suggestedDate)}" class="mt-1 w-full h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-lowest text-sm text-on-surface" />
                </label>
              </div>
            </div>
          </label>
        </div>

        <label class="flex items-center gap-2 text-xs text-on-surface cursor-pointer">
          <input id="crExpiryAutoTermination" type="checkbox" checked class="w-4 h-4 accent-primary" />
          <span>Tự động khởi tạo phiếu <strong>Thanh lý hợp đồng</strong> (<em>Hết hạn - Không tái ký</em>, không tính phạt báo trước)</span>
        </label>

        <div>
          <label class="block text-xs font-semibold text-on-surface-variant mb-1" for="crExpiryNote">Ghi chú xác nhận (tùy chọn)</label>
          <textarea id="crExpiryNote" rows="2" maxlength="2000" placeholder="Ghi chú lý do chốt không tái ký..." class="w-full rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 text-sm text-on-surface">${esc(defaultNote)}</textarea>
        </div>

        <div class="flex items-center justify-end gap-2 pt-3 border-t border-surface-variant">
          <button type="button" data-close-expiry-modal class="h-9 px-4 rounded-lg border border-outline-variant text-sm hover:bg-surface-container">Hủy</button>
          <button id="crExpirySubmitBtn" type="submit" class="h-9 px-4 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-sm font-semibold">Xác nhận chốt &amp; Khởi tạo bàn giao</button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(modal);
  const close = () => modal.remove();
  modal.querySelectorAll("[data-close-expiry-modal]").forEach((btn) => btn.addEventListener("click", close));
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });

  const syncModeInputs = () => {
    const mode = modal.querySelector('input[name="dispatch_mode"]:checked')?.value || "SEND_NOW";
    modal.querySelector("#crExpirySharedDateWrap")?.classList.toggle("hidden", mode !== "SCHEDULE_SHARED");
    modal.querySelector("#crExpirySeparateDateWrap")?.classList.toggle("hidden", mode !== "SCHEDULE_SEPARATE");
  };
  modal.querySelectorAll('input[name="dispatch_mode"]').forEach((r) => r.addEventListener("change", syncModeInputs));
  syncModeInputs();

  const errBox = modal.querySelector("#crConfirmExpiryError");
  const showErr = (msg) => {
    if (!errBox) return;
    errBox.textContent = msg;
    errBox.classList.remove("hidden");
  };

  modal.querySelector("#crConfirmExpiryForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    errBox?.classList.add("hidden");
    const mode = modal.querySelector('input[name="dispatch_mode"]:checked')?.value || "SEND_NOW";
    const payload = {
      note: modal.querySelector("#crExpiryNote")?.value?.trim() || "",
      dispatch_mode: mode,
      auto_create_termination: Boolean(modal.querySelector("#crExpiryAutoTermination")?.checked),
    };
    if (mode === "SCHEDULE_SHARED") {
      const sharedDate = modal.querySelector("#crExpirySharedDate")?.value?.trim() || "";
      if (!sharedDate) return showErr("Vui lòng chọn ngày hẹn gửi chung cho 2 phiếu bàn giao.");
      payload.scheduled_send_at = sharedDate;
    } else if (mode === "SCHEDULE_SEPARATE") {
      const wDate = modal.querySelector("#crExpiryWorkDate")?.value?.trim() || "";
      const aDate = modal.querySelector("#crExpiryAssetDate")?.value?.trim() || "";
      if (wDate) payload.work_scheduled_at = wDate;
      if (aDate) payload.asset_scheduled_at = aDate;
    }

    const submitBtn = modal.querySelector("#crExpirySubmitBtn");
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Đang xử lý...";
    }
    try {
      const res = await confirmRenewalExpiry(detail.case_id, payload);
      const data = res?.data?.data || {};
      close();
      const whCode = data.work_handover?.handover_code || "";
      const ahCode = data.asset_handover?.handover_code || "";
      const termCode = data.termination?.termination_code || "";
      const summaryParts = [
        whCode ? `Bàn giao CV: ${whCode} (${data.work_handover.status})` : "",
        ahCode ? `Bàn giao TS: ${ahCode} (${data.asset_handover.status})` : "",
        termCode ? `Thanh lý HĐ: ${termCode}` : "",
      ].filter(Boolean);
      const okMsg = summaryParts.length
        ? `Đã xác nhận chấm dứt khi hết hạn. ${summaryParts.join(" · ")}.`
        : "Đã xác nhận chấm dứt hợp đồng khi hết hạn.";
      setMessage(okMsg);
      window.showToast?.(okMsg, "success");
      await loadDetail();
      window.dispatchEvent(new CustomEvent("hrm:renewal-updated", { detail: { caseId: detail.case_id } }));
    } catch (error) {
      showErr(errorText(error));
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Xác nhận chốt & Khởi tạo bàn giao";
      }
    }
  });
};

const bindActions = () => {
  const root = document.getElementById("contractRenewalSection");
  if (!root || root.dataset.contractDraftBound === "1") return;
  root.dataset.contractDraftBound = "1";
  const payload = () => basePayload();
  root.addEventListener("click", async (event) => {
    const downloadBtn = event.target.closest("[data-draft-download]");
    if (downloadBtn) {
      const caseId = state.detail?.case_id || value("crDraftCaseId");
      const fileId = downloadBtn.getAttribute("data-draft-download");
      const fileName = downloadBtn.getAttribute("data-file-name") || "hop-dong-tai-ky.pdf";
      try {
        await downloadContractDraftFile(caseId, fileId, fileName);
      } catch (error) {
        setMessage(errorText(error), true);
      }
      return;
    }
    const id = event.target.id;
    const caseId = value("crDraftCaseId");
    if (id === "crDraftLoad") return loadDetail();
    if (id === "crDraftOpenCounterOffer") {
      if (state.detail) openCounterOfferModal(state.detail);
      return;
    }
    if (id === "crDraftConfirmExpiry") {
      if (state.detail) openConfirmExpiryModal(state.detail);
      return;
    }
    if (id === "crDraftHistory") {
      document.dispatchEvent(
        new CustomEvent("hrm:proposal-history", { detail: { caseId } }),
      );
      return;
    }
    if (id === "crDraftAssign") {
      await runAction(
        () => assignDraftWriter(caseId, {
          ...payload(),
          assignee_user_id: value("crDraftAssignee"),
          note: value("crDraftAssignNote"),
        }),
        "Đã phân công soạn thảo.",
      );
      return;
    }
    if (id === "crDraftAccept" || id === "crDraftDecline") {
      const decision = id === "crDraftAccept" ? "ACCEPT" : "DECLINE";
      await runAction(
        () => respondDraftAssignment(caseId, { ...payload(), decision, reason: value("crDraftReason") }),
        "Đã ghi nhận phản hồi phân công.",
        { requiresReason: decision === "DECLINE" },
      );
      return;
    }
    if (id === "crDraftSaveVersion") {
      const fileInput = document.getElementById("crDraftFile");
      await runAction(
        async () => {
          const res = await saveDraftVersion(
            caseId,
            {
              ...payload(),
              contract_type: value("crDraftContractType"),
              start_date: value("crDraftStartDate"),
              end_date: value("crDraftEndDate"),
              signed_salary: value("crDraftSignedSalary"),
              insurance_salary: value("crDraftInsuranceSalary"),
              change_note: value("crDraftChangeNote"),
            },
            fileInput?.files?.[0] || null,
          );
          if (fileInput) fileInput.value = "";
          return res;
        },
        "Đã lưu hợp đồng mới dự thảo dựa trên hợp đồng cũ.",
      );
      return;
    }
    if (id === "crDraftSubmitReview") {
      const fileInput = document.getElementById("crDraftFile");
      const pendingFile = fileInput?.files?.[0] || null;
      await runAction(
        async () => {
          let submitPayload = payload();
          if (pendingFile) {
            await saveDraftVersion(
              caseId,
              {
                ...submitPayload,
                contract_type: value("crDraftContractType"),
                start_date: value("crDraftStartDate"),
                end_date: value("crDraftEndDate"),
                signed_salary: value("crDraftSignedSalary"),
                insurance_salary: value("crDraftInsuranceSalary"),
                change_note: value("crDraftChangeNote"),
              },
              pendingFile,
            );
            if (fileInput) fileInput.value = "";
            const fresh = await fetchContractDraft(caseId);
            state.detail = fresh.data?.data || state.detail;
            submitPayload = basePayload();
          }
          return submitDraftForReview(caseId, submitPayload);
        },
        "Đã gửi thông báo & hợp đồng mới cho nhân viên xem xét.",
      );
      return;
    }
    if (id === "crDraftEmployeeAgree" || id === "crDraftEmployeeRevise") {
      const decision = id === "crDraftEmployeeAgree" ? "AGREE" : "REQUEST_REVISION";
      await runAction(
        () => recordEmployeeDraftReview(caseId, { ...payload(), decision, reason: value("crDraftReason") }),
        "Đã ghi nhận xem xét hợp đồng.",
        { requiresReason: decision === "REQUEST_REVISION" },
      );
      return;
    }
    if (id === "crDraftAssignSigners") {
      await runAction(
        () => assignContractSigners(caseId, {
          ...payload(),
          signers: [
            { party: "COMPANY", user_id: value("crDraftCompanySigner") },
            { party: "EMPLOYEE", user_id: value("crDraftEmployeeSigner") },
          ],
        }),
        "Đã phân công ký hợp đồng.",
      );
      return;
    }
    if (id === "crDraftSigningReady") {
      await runAction(
        () => markSigningReady(caseId, { ...payload(), party: value("crDraftSignParty") }),
        "Đã xác nhận sẵn sàng ký.",
      );
      return;
    }
    if (id === "crDraftRecordSignature") {
      await runAction(
        () => recordSignatureReference(caseId, {
          ...payload(),
          party: value("crDraftSignParty"),
          signature_id: value("crDraftSignatureId"),
          new_contract_id: value("crDraftNewContractId"),
        }),
        "Đã ghi nhận xác nhận ký hợp lệ.",
      );
      return;
    }
    if (id === "crDraftSubmitDirector") {
      const useDelegate = Boolean(document.getElementById("crDraftUseDelegateSigner")?.checked);
      const actors = state.detail?.actors || {};
      const defaultSigner = actors.default_company_signer || actors.company_signers?.[0] || null;
      let targetSignerId = defaultSigner?.user_id || "";
      let targetSignerName = defaultSigner?.full_name || defaultSigner?.username || "Giám đốc";
      if (useDelegate) {
        const selectEl = document.getElementById("crDraftDelegateSignerSelect");
        targetSignerId = selectEl?.value?.trim() || "";
        if (!targetSignerId) {
          setMessage("Vui lòng chọn người ký được ủy quyền hoặc bỏ tích chọn người ký khác.", true);
          return;
        }
        const matched = (actors.company_signers || []).find(
          (u) => String(u.user_id) === String(targetSignerId),
        );
        targetSignerName = matched?.full_name || matched?.username || "người được ủy quyền";
      }
      const ok = await confirmAction(
        `Trình hợp đồng tái ký ${state.detail?.new_contract?.contract_code || state.detail?.case_code || caseId} (Nhân viên đã ký) lên ${targetSignerName} duyệt & ký chốt?`,
        "Trình duyệt & ký",
      );
      if (!ok) return;
      await runAction(
        () =>
          submitDraftToDirector(caseId, {
            ...payload(),
            ...(targetSignerId ? { signer_user_id: Number(targetSignerId) } : {}),
            note: value("crDraftCompleteNote"),
          }),
        `Đã trình hợp đồng tái ký lên ${targetSignerName} duyệt & ký chốt.`,
      );
      return;
    }
    if (id === "crDraftDirectorApproveSign") {
      const detail = state.detail || {};
      const nc = detail.new_contract || {};
      const signResult = await openDirectorSignModal({
        title: `Duyệt & Ký hợp đồng tái ký ${nc.contract_code || detail.case_code || caseId}`,
        subtitle: "Giám đốc vui lòng ký chữ ký điện tử để duyệt và ký chốt chính thức hợp đồng tái ký.",
        summaryRows: [
          ["Mã hồ sơ", detail.case_code || caseId],
          ["Mã hợp đồng mới", nc.contract_code || "-"],
          ["Nhân viên", `${detail.employee_name || "-"} (${detail.employee_code || "-"})`],
          ["Loại hợp đồng", nc.contract_type || detail.proposed_contract_type || "-"],
          ["Lương ký", fmtMoney(nc.signed_salary ?? detail.proposed_signed_salary)],
          ["Lương BH", fmtMoney(nc.insurance_salary ?? detail.proposed_insurance_salary)],
        ],
        confirmLabel: "Xác nhận duyệt & ký hợp đồng",
        checkboxLabel: "Tôi xác nhận đã kiểm tra đầy đủ nội dung hợp đồng tái ký và đồng ý duyệt & ký chính thức.",
      });
      if (!signResult?.signatureData) return;
      await runAction(
        () =>
          directorApproveSignRenewal(caseId, {
            ...payload(),
            confirm: true,
            signature_data: signResult.signatureData,
          }),
        "Giám đốc đã duyệt & ký chốt hợp đồng tái ký thành công.",
      );
      return;
    }
    if (id === "crDraftCompleteSigning") {
      const signedFile = document.getElementById("crDraftSignedFile")?.files?.[0] || null;
      const ok = await confirmAction(
        `Xác nhận cập nhật hợp đồng mới, hoàn tất ký kết và lưu trữ hồ sơ ${state.detail?.case_code || caseId}? Hợp đồng cũ và toàn bộ lịch sử được giữ nguyên.`,
        "Cập nhật hợp đồng & lưu trữ",
      );
      if (!ok) return;
      await runAction(
        () => completeRenewalSigning(
          caseId,
          {
            ...payload(),
            contract_type: value("crDraftContractType"),
            start_date: value("crDraftStartDate"),
            end_date: value("crDraftEndDate"),
            signed_salary: value("crDraftSignedSalary"),
            insurance_salary: value("crDraftInsuranceSalary"),
            company_signer_user_id: value("crDraftCompleteSigner"),
            signed_at: value("crDraftSignedAt"),
            note: value("crDraftCompleteNote"),
          },
          signedFile,
        ),
        "Đã hoàn tất ký kết và lưu hợp đồng mới vào hệ thống. Hợp đồng cũ và toàn bộ lịch sử được giữ nguyên.",
      );
    }
  });
  root.addEventListener("change", (event) => {
    if (event.target?.id === "crDraftUseDelegateSigner") {
      const wrap = document.getElementById("crDraftDelegateSignerWrap");
      wrap?.classList.toggle("hidden", !event.target.checked);
    }
  });
};

export const initContractDraftSection = (caseId = null) => {
  const section = document.getElementById("crDraftSection");
  if (section) section.classList.toggle("hidden", !getCurrentUser());
  bindActions();
  const input = document.getElementById("crDraftCaseId");
  if (caseId && input) {
    input.value = String(caseId);
    void loadDetail();
  }
};
