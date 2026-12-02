import {
  downloadContractDraftFile,
  fetchEmployeeContractDraft,
  recordEmployeeDraftReview,
} from "./contract-renewals/contract-draft-api.js";
import { esc, fmtDate, fmtMoney } from "./contract-renewals/format.js";

export const EMPLOYEE_DRAFT_REVIEW_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_10_EMPLOYEE_REVIEW";

const MODAL_ID = "crEmployeeDraftReviewModal";
const state = {
  caseId: null,
  item: null,
  detail: null,
  loading: false,
  busy: false,
  error: "",
  success: "",
  reason: "",
};

const modalNode = () => document.getElementById(MODAL_ID);

const closeModal = () => {
  const node = modalNode();
  if (!node) return;
  node.classList.add("hidden");
  node.classList.remove("flex");
  node.innerHTML = "";
  Object.assign(state, {
    caseId: null,
    item: null,
    detail: null,
    loading: false,
    busy: false,
    error: "",
    success: "",
    reason: "",
  });
};

const ensureModal = () => {
  if (modalNode()) return modalNode();
  const node = document.createElement("div");
  node.id = MODAL_ID;
  node.className =
    "hidden fixed inset-0 z-[250] items-center justify-center bg-black/50 backdrop-blur-sm p-4";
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

const render = () => {
  const node = ensureModal();
  if (!state.caseId) return;

  let bodyHtml = "";
  if (state.loading) {
    bodyHtml = `<div class="py-8 text-center text-body-sm text-on-surface-variant">Đang tải thông tin hợp đồng mới...</div>`;
  } else if (state.error && !state.detail) {
    bodyHtml = `<div class="py-6 text-center text-body-sm text-error">${esc(state.error)}</div>`;
  } else if (state.detail) {
    const d = state.detail;
    const nc = d.new_contract || {};
    const newType = nc.contract_type || d.proposed_contract_type || "-";
    const newStart = nc.start_date || d.proposed_start_date || "";
    const newEnd = nc.end_date || d.proposed_end_date || "";
    const newSalary = nc.signed_salary ?? d.proposed_signed_salary;
    const newIns = nc.insurance_salary ?? d.proposed_insurance_salary;
    const filesHtml = (d.versions || []).length
      ? d.versions
          .map(
            (v) =>
              `<div class="flex items-center justify-between gap-2 rounded border border-surface-variant px-3 py-2 text-label-sm">
                <span>Phiên bản v${esc(v.version_no)} · ${esc(v.file_name || "hop-dong")} (${esc(v.created_at || "-")})</span>
                <button type="button" data-emp-draft-download="${esc(v.file_id)}" data-file-name="${esc(v.file_name || "hop-dong.pdf")}" class="text-primary font-semibold hover:underline shrink-0">Tải về xem</button>
              </div>`,
          )
          .join("")
      : `<div class="text-label-sm text-on-surface-variant">Không có tệp đính kèm (.docx/.pdf); thông tin hợp đồng mới hiển thị trực tiếp bên trên.</div>`;

    const status = String(d.employee_review_status || "").trim();
    const canRespond = status === "WAITING" && !state.success;
    const statusBadge =
      status === "AGREED"
        ? `<div class="rounded bg-emerald-50 border border-emerald-200 px-3 py-2 text-label-sm text-emerald-700">Bạn đã đồng ý với hợp đồng tái ký mới.</div>`
        : status === "REVISION_REQUESTED"
          ? `<div class="rounded bg-amber-50 border border-amber-200 px-3 py-2 text-label-sm text-amber-800">Bạn đã đề nghị chỉnh sửa: ${esc(d.employee_review_note || "-")}</div>`
          : "";

    bodyHtml = `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-label-sm">
        <div class="rounded border border-surface-variant bg-surface-container-low p-3">
          <div class="font-label-md text-label-md text-on-surface">Hợp đồng hiện tại (cũ)</div>
          <div class="mt-2 space-y-1 text-on-surface-variant">
            <div>Mã HĐ: <strong class="text-on-surface">${esc(d.contract_code || "-")}</strong></div>
            <div>Loại HĐ: <strong class="text-on-surface">${esc(d.old_contract_type || "-")}</strong></div>
            <div>Thời hạn: <strong class="text-on-surface">${fmtDate(d.old_start_date)} → ${fmtDate(d.old_end_date)}</strong></div>
            <div>Lương ký HĐ: <strong class="text-on-surface">${fmtMoney(d.old_signed_salary)}</strong></div>
            <div>Lương bảo hiểm: <strong class="text-on-surface">${fmtMoney(d.old_insurance_salary)}</strong></div>
          </div>
        </div>
        <div class="rounded border border-primary/40 bg-sky-50/60 p-3">
          <div class="font-label-md text-label-md text-primary">Hợp đồng tái ký mới (dự thảo)</div>
          <div class="mt-2 space-y-1 text-on-surface-variant">
            <div>Mã HĐ mới: <strong class="text-on-surface">${esc(nc.contract_code || "Chờ cấp mã")}</strong></div>
            <div>Loại HĐ mới: <strong class="text-on-surface">${esc(newType)}</strong></div>
            <div>Thời hạn mới: <strong class="text-on-surface">${fmtDate(newStart)} → ${fmtDate(newEnd)}</strong></div>
            <div>Lương ký HĐ: <strong class="text-on-surface">${fmtMoney(newSalary)}</strong></div>
            <div>Lương bảo hiểm: <strong class="text-on-surface">${fmtMoney(newIns)}</strong></div>
          </div>
        </div>
      </div>
      ${d.proposal_note ? `<div class="mt-3 rounded bg-surface-container-low px-3 py-2 text-label-sm text-on-surface"><span class="font-medium">Ghi chú từ HR:</span> ${esc(d.proposal_note)}</div>` : ""}
      <div class="mt-3 space-y-2">
        <div class="font-label-sm text-label-sm text-on-surface">Tệp hợp đồng đính kèm</div>
        ${filesHtml}
      </div>
      ${statusBadge ? `<div class="mt-3">${statusBadge}</div>` : ""}
      ${
        canRespond
          ? `<div class="mt-4 pt-3 border-t border-surface-variant">
              <label class="block text-label-sm text-on-surface-variant">Ghi chú / Nội dung đề nghị chỉnh sửa (bắt buộc nếu chọn Đề nghị chỉnh sửa)
                <textarea id="crEmpDraftReason" rows="2" class="mt-1 w-full px-3 py-2 rounded border border-surface-variant bg-surface-container-lowest text-on-surface">${esc(state.reason)}</textarea>
              </label>
              <div class="mt-3 flex flex-wrap justify-end gap-2">
                <button type="button" data-emp-draft-action="REQUEST_REVISION" ${state.busy ? "disabled" : ""} class="h-9 px-4 rounded border border-amber-600 text-amber-800 font-label-md text-label-md disabled:opacity-50">Đề nghị chỉnh sửa</button>
                <button type="button" data-emp-draft-action="AGREE" ${state.busy ? "disabled" : ""} class="h-9 px-4 rounded bg-emerald-700 text-white font-label-md text-label-md disabled:opacity-50">${state.busy ? "Đang gửi..." : "Đồng ý hợp đồng"}</button>
              </div>
            </div>`
          : ""
      }
      ${state.error ? `<div class="mt-3 text-label-sm text-error">${esc(state.error)}</div>` : ""}
      ${state.success ? `<div class="mt-3 rounded bg-emerald-50 border border-emerald-200 px-3 py-2 text-label-sm text-emerald-700">${esc(state.success)}</div>` : ""}
    `;
  }

  node.innerHTML = `
    <div class="bg-surface-container-lowest rounded-lg shadow-2xl border border-surface-variant w-[720px] max-w-full max-h-[90vh] overflow-y-auto p-5">
      <div class="flex items-start justify-between gap-3 pb-3 border-b border-surface-variant">
        <div>
          <h3 class="font-headline-sm text-headline-sm text-on-surface font-bold">Xem xét hợp đồng tái ký mới</h3>
          <p class="text-label-sm text-on-surface-variant mt-0.5">${esc(state.detail?.case_code || "")} · Đối chiếu hợp đồng cũ và xác nhận nội dung hợp đồng mới</p>
        </div>
        <button type="button" data-emp-draft-close class="h-8 w-8 rounded border border-surface-variant flex items-center justify-center text-on-surface-variant hover:text-on-surface">✕</button>
      </div>
      <div class="mt-4">${bodyHtml}</div>
    </div>
  `;

  node.querySelector("[data-emp-draft-close]")?.addEventListener("click", closeModal);
  node.querySelectorAll("[data-emp-draft-download]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const fileId = btn.getAttribute("data-emp-draft-download");
      const fileName = btn.getAttribute("data-file-name") || "hop-dong-tai-ky.pdf";
      try {
        await downloadContractDraftFile(state.caseId, fileId, fileName);
      } catch (err) {
        state.error = err.response?.data?.message || "Không thể tải tệp hợp đồng.";
        render();
      }
    });
  });

  const reasonEl = node.querySelector("#crEmpDraftReason");
  reasonEl?.addEventListener("input", () => {
    state.reason = reasonEl.value;
  });

  node.querySelectorAll("[data-emp-draft-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (state.busy || !state.detail) return;
      const decision = btn.getAttribute("data-emp-draft-action");
      const reason = (node.querySelector("#crEmpDraftReason")?.value || "").trim();
      if (decision === "REQUEST_REVISION" && !reason) {
        state.error = "Vui lòng nhập nội dung cần chỉnh sửa.";
        render();
        return;
      }
      state.busy = true;
      state.error = "";
      render();
      try {
        await recordEmployeeDraftReview(state.caseId, {
          case_id: state.caseId,
          decision,
          reason,
          expected_updated_at: state.detail.updated_at || "",
        });
        state.success =
          decision === "AGREE"
            ? "Bạn đã xác nhận đồng ý hợp đồng tái ký mới. Thông báo đã gửi về HR."
            : "Đã gửi yêu cầu chỉnh sửa hợp đồng về HR.";
        if (state.item?.id) {
          window.dispatchEvent(
            new CustomEvent("hrm:notification-resolved", {
              detail: { id: state.item.id },
            }),
          );
        }
        window.dispatchEvent(
          new CustomEvent("hrm:employee-draft-reviewed", {
            detail: { caseId: state.caseId, decision },
          }),
        );
      } catch (err) {
        state.error = err.response?.data?.message || "Không thể gửi phản hồi xem xét hợp đồng.";
      } finally {
        state.busy = false;
        render();
      }
    });
  });
};

export const openEmployeeDraftReviewModal = (itemOrCaseId) => {
  const caseId =
    typeof itemOrCaseId === "object"
      ? Number(
          itemOrCaseId?.payload?.renewal_case_id ||
            itemOrCaseId?.payload?.case_id ||
            itemOrCaseId?.target_id ||
            itemOrCaseId?.case_id ||
            0,
        )
      : Number(itemOrCaseId || 0);
  if (!caseId) return false;

  const node = ensureModal();
  Object.assign(state, {
    caseId,
    item: typeof itemOrCaseId === "object" ? itemOrCaseId : null,
    detail: null,
    loading: true,
    busy: false,
    error: "",
    success: "",
    reason: "",
  });
  node.classList.remove("hidden");
  node.classList.add("flex");
  render();

  void fetchEmployeeContractDraft(caseId)
    .then((res) => {
      state.detail = res.data?.data || null;
      state.loading = false;
      render();
    })
    .catch((err) => {
      state.error = err.response?.data?.message || "Không thể tải thông tin hợp đồng mới.";
      state.loading = false;
      render();
    });

  return true;
};
