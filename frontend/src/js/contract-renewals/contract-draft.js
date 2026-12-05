import { esc, fmtDate, fmtMoney } from "./format.js";
import {
  assignContractSigners,
  assignDraftWriter,
  completeRenewalSigning,
  downloadContractDraftFile,
  fetchContractDraft,
  recordEmployeeDraftReview,
  markSigningReady,
  recordSignatureReference,
  respondDraftAssignment,
  saveDraftVersion,
  submitDraftForReview,
} from "./contract-draft-api.js";
import {
  draftSignatureRows,
  draftVersionRows,
} from "./contract-draft-templates.js";
import { confirmAction } from "./confirm.js";
import { getCurrentUser } from "../../services/auth.service.js";

const state = { detail: null, busy: false };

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

const suggestDatesFromOld = (oldStart, oldEnd) => {
  if (!oldEnd || !/^\d{4}-\d{2}-\d{2}/.test(oldEnd)) return { start: "", end: "" };
  const nextStart = addDaysIso(oldEnd, 1);
  if (!nextStart) return { start: "", end: "" };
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
    detail.employee_review_status === "AGREED"
      ? "NV đã đồng ý"
      : detail.employee_review_status === "WAITING"
        ? "Đang chờ NV xem xét"
        : detail.employee_review_status === "REVISION_REQUESTED"
          ? `NV đề nghị sửa: ${detail.employee_review_note || ""}`
          : "Chưa gửi NV xem xét";
  summary.innerHTML = `
    <div class="font-label-md text-label-md">${esc(detail.case_code || detail.case_id)} · ${esc(detail.employee_name || "-")} (${esc(detail.employee_code || "-")})${esc(newContractInfo)}</div>
    <div class="mt-1">HĐ cũ: <span class="font-medium">${esc(detail.contract_code || "-")}</span> · ${esc(detail.old_contract_type || "-")} · ${fmtDate(detail.old_start_date)} → ${fmtDate(detail.old_end_date)} · Lương ký: ${fmtMoney(detail.old_signed_salary)} · Lương BH: ${fmtMoney(detail.old_insurance_salary)}</div>
    <div class="mt-1">Quản lý đánh giá: <span class="font-medium">${esc(detail.manager_recommendation || "-")}</span> · Xem xét NV: <span class="font-medium">${esc(reviewBadge)}</span></div>
    <div class="mt-1 text-on-surface-variant">${esc((detail.limitations || []).join(" "))}</div>`;
  const versions = document.getElementById("crDraftVersions");
  if (versions) versions.innerHTML = draftVersionRows(detail.versions, detail.case_id);
  const signatures = document.getElementById("crDraftSignatures");
  if (signatures) signatures.innerHTML = draftSignatureRows(detail.signatures);

  const actors = detail.actors || {};
  fillActorSelect("crDraftAssignee", actors.drafters, "Chọn người soạn");
  fillActorSelect("crDraftCompanySigner", actors.company_signers, "Người ký công ty");
  fillActorSelect("crDraftCompleteSigner", actors.company_signers, "Chọn người ký đại diện công ty");
  fillActorSelect(
    "crDraftEmployeeSigner",
    actors.employee_user ? [actors.employee_user] : [],
    "Người ký nhân viên",
  );
  const completeBtn = document.getElementById("crDraftCompleteSigning");
  if (completeBtn) {
    const done = detail.completion_status === "COMPLETED";
    completeBtn.disabled = done;
    completeBtn.textContent = done
      ? "Đã hoàn tất ký kết & lưu trữ"
      : "Hoàn tất ký kết & lưu trữ hợp đồng";
  }
  const signedAtInput = document.getElementById("crDraftSignedAt");
  if (signedAtInput && !signedAtInput.value) {
    signedAtInput.value = new Date().toISOString().slice(0, 16);
  }
  const nc = detail.new_contract || {};
  const suggested = suggestDatesFromOld(detail.old_start_date, detail.old_end_date);
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && val !== null && val !== undefined) el.value = String(val);
  };
  setVal("crDraftContractType", nc.contract_type || detail.proposed_contract_type || detail.old_contract_type || "");
  setVal("crDraftStartDate", nc.start_date || detail.proposed_start_date || suggested.start || "");
  setVal("crDraftEndDate", nc.end_date || detail.proposed_end_date || suggested.end || "");
  setVal("crDraftSignedSalary", nc.signed_salary ?? detail.proposed_signed_salary ?? detail.old_signed_salary ?? "");
  setVal("crDraftInsuranceSalary", nc.insurance_salary ?? detail.proposed_insurance_salary ?? detail.old_insurance_salary ?? "");
  if (detail.proposal_note) {
    setVal("crDraftChangeNote", detail.proposal_note);
    setVal("crDraftCompleteNote", detail.proposal_note);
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
