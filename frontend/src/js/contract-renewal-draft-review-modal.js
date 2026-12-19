import api from "../services/api.js";
import {
  declineRenewalByEmployee,
  downloadContractDraftFile,
  fetchContractDraftFileBlob,
  fetchEmployeeContractDraft,
  recordEmployeeDraftReview,
} from "./contract-renewals/contract-draft-api.js";
import { esc, fmtDate, fmtMoney } from "./contract-renewals/format.js";
import { openDirectorSignModal } from "./contract-renewals/director-signature-pad.js";

export const EMPLOYEE_DRAFT_REVIEW_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_10_EMPLOYEE_REVIEW";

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
  return CONTRACT_TYPE_VI[key] || String(raw || "").trim() || "-";
};

const DECLINE_QUICK_REASONS = [
  "Lương/phúc lợi chưa phù hợp",
  "Chuyển hướng công việc",
  "Lý do cá nhân",
  "Khác",
];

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
  declineModalOpen: false,
  declineCategory: DECLINE_QUICK_REASONS[0],
  declineDetail: "",
  declineError: "",
  preview: {
    fileId: null,
    fileName: "",
    ext: "",
    loading: false,
    error: "",
    objectUrl: null,
    docxBlob: null,
    seq: 0,
  },
};

const modalNode = () => document.getElementById(MODAL_ID);

const revokePreviewUrl = () => {
  if (state.preview.objectUrl) {
    URL.revokeObjectURL(state.preview.objectUrl);
    state.preview.objectUrl = null;
  }
  state.preview.docxBlob = null;
};

const closeModal = () => {
  const node = modalNode();
  if (!node) return;
  revokePreviewUrl();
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
    declineModalOpen: false,
    declineCategory: DECLINE_QUICK_REASONS[0],
    declineDetail: "",
    declineError: "",
    preview: {
      fileId: null,
      fileName: "",
      ext: "",
      loading: false,
      error: "",
      objectUrl: null,
      docxBlob: null,
      seq: 0,
    },
  });
};

const ensureModal = () => {
  if (modalNode()) return modalNode();
  const node = document.createElement("div");
  node.id = MODAL_ID;
  node.className =
    "hidden fixed inset-0 z-[250] items-center justify-center bg-black/50 backdrop-blur-sm p-3 sm:p-4";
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

const getExtOf = (fileName = "", fallbackExt = "") => {
  const raw = String(fallbackExt || "").trim().toLowerCase().replace(/^\./, "");
  if (raw) return raw;
  const parts = String(fileName || "").toLowerCase().split(".");
  return parts.length > 1 ? parts.pop() : "";
};

const renderDocxIntoContainer = async (blob, seq) => {
  const target = document.getElementById("crEmpDraftDocxPreview");
  if (!target || !blob || seq !== state.preview.seq) return;
  try {
    const docxPreview = await import("docx-preview");
    if (seq !== state.preview.seq) return;
    target.innerHTML = "";
    await docxPreview.renderAsync(blob, target, null, {
      className: "docx-preview",
      inWrapper: true,
      ignoreWidth: false,
      ignoreHeight: false,
      breakPages: true,
    });
  } catch (err) {
    if (seq !== state.preview.seq) return;
    target.innerHTML = `<div class="p-4 text-xs text-error">Không thể hiển thị trực tiếp tệp Word này (${esc(err?.message || "lỗi định dạng")}). Bạn vẫn có thể bấm "Tải về" để mở bằng Microsoft Word.</div>`;
  }
};

const openFilePreview = async (version) => {
  if (!version || !state.caseId) return;
  const seq = ++state.preview.seq;
  revokePreviewUrl();
  const ext = getExtOf(version.file_name, version.file_ext);
  Object.assign(state.preview, {
    fileId: Number(version.file_id),
    fileName: version.file_name || `hop-dong-v${version.version_no}.${ext || "pdf"}`,
    ext,
    loading: true,
    error: "",
    objectUrl: null,
    docxBlob: null,
  });
  render();

  try {
    const { blob, contentType } = await fetchContractDraftFileBlob(
      state.caseId,
      version.file_id,
    );
    if (seq !== state.preview.seq) return;

    const isPdf =
      ext === "pdf" || contentType.toLowerCase().includes("application/pdf");
    const isDocx =
      ext === "docx" ||
      contentType.toLowerCase().includes("wordprocessingml") ||
      contentType.toLowerCase().includes("msword");

    if (isPdf) {
      const pdfBlob =
        blob.type === "application/pdf"
          ? blob
          : new Blob([blob], { type: "application/pdf" });
      state.preview.ext = "pdf";
      state.preview.objectUrl = URL.createObjectURL(pdfBlob);
    } else if (isDocx) {
      state.preview.ext = "docx";
      state.preview.docxBlob = blob;
    } else {
      state.preview.objectUrl = URL.createObjectURL(blob);
    }
    state.preview.loading = false;
    render();

    if (state.preview.ext === "docx" && state.preview.docxBlob) {
      void renderDocxIntoContainer(state.preview.docxBlob, seq);
    }
  } catch (err) {
    if (seq !== state.preview.seq) return;
    state.preview.loading = false;
    state.preview.error =
      err?.response?.data?.message || "Không thể tải tệp hợp đồng để xem trực tiếp.";
    render();
  }
};

const openGeneratedContractPreview = async (contract) => {
  if (!contract?.id) return;
  const seq = ++state.preview.seq;
  revokePreviewUrl();
  const code = contract.contract_code || `HD-${contract.id}`;
  Object.assign(state.preview, {
    fileId: `generated-${contract.id}`,
    fileName: `Bản hợp đồng ${code}`,
    ext: "pdf",
    loading: true,
    error: "",
    objectUrl: null,
    docxBlob: null,
  });
  render();

  try {
    let response;
    let ext = "pdf";
    try {
      response = await api.get(`/contracts/${contract.id}/export`, {
        params: { format: "pdf", disposition: "inline", _: Date.now() },
        responseType: "blob",
      });
    } catch (pdfErr) {
      if (pdfErr?.response?.status === 503) {
        response = await api.get(`/contracts/${contract.id}/export`, {
          params: { format: "html", disposition: "inline", _: Date.now() },
          responseType: "blob",
        });
        ext = "html";
      } else {
        throw pdfErr;
      }
    }
    if (seq !== state.preview.seq) return;
    const contentType =
      response.headers?.["content-type"] ||
      (ext === "html" ? "text/html; charset=utf-8" : "application/pdf");
    state.preview.ext = ext;
    state.preview.objectUrl = URL.createObjectURL(
      new Blob([response.data], { type: contentType }),
    );
    state.preview.loading = false;
    render();
  } catch (err) {
    if (seq !== state.preview.seq) return;
    state.preview.loading = false;
    state.preview.error =
      err?.response?.data?.message ||
      "Không thể dựng bản xem trước tệp hợp đồng. Bạn có thể bấm Tải PDF hoặc Tải Word.";
    render();
  }
};

const downloadGeneratedContract = async (contract, format = "pdf") => {
  if (!contract?.id) return;
  const fmt = format === "docx" ? "docx" : "pdf";
  const res = await api.get(`/contracts/${contract.id}/export`, {
    params: { format: fmt, _: Date.now() },
    responseType: "blob",
  });
  const url = URL.createObjectURL(new Blob([res.data]));
  const link = document.createElement("a");
  link.href = url;
  link.download = `Hop-dong-${contract.contract_code || contract.id}.${fmt}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
};

const renderPreviewPane = () => {
  const p = state.preview;
  if (!p.fileId) return "";
  return `
    <div class="mt-3 rounded-lg border border-surface-variant bg-surface-container-low overflow-hidden">
      <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-surface-variant bg-surface-container-lowest text-xs">
        <div class="font-semibold text-on-surface truncate">
          Giao diện hợp đồng: <span class="text-primary">${esc(p.fileName)}</span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          ${
            p.objectUrl && (p.ext === "pdf" || p.ext === "html")
              ? `<a href="${esc(p.objectUrl)}" target="_blank" rel="noopener noreferrer" class="text-primary font-semibold hover:underline">Mở tab mới ↗</a>`
              : ""
          }
          <button type="button" data-emp-preview-close class="px-2 py-0.5 rounded border border-surface-variant text-on-surface-variant hover:text-on-surface">Ẩn xem trước</button>
        </div>
      </div>
      ${
        p.loading
          ? `<div class="py-12 text-center text-xs text-on-surface-variant">Đang tải nội dung tệp hợp đồng...</div>`
          : p.error
            ? `<div class="p-4 text-center text-xs text-error">${esc(p.error)}</div>`
            : (p.ext === "pdf" || p.ext === "html") && p.objectUrl
              ? `<iframe src="${esc(p.objectUrl)}" title="${esc(p.fileName)}" class="w-full h-[520px] bg-white border-0"></iframe>`
              : p.ext === "docx"
                ? `<div id="crEmpDraftDocxPreview" class="w-full max-h-[520px] overflow-auto bg-white p-3 text-on-surface"><div class="py-8 text-center text-xs text-on-surface-variant">Đang dựng bản xem trước Word (.docx)...</div></div>`
                : `<div class="p-4 text-center text-xs text-on-surface-variant">Định dạng tệp không hỗ trợ xem trực tiếp. Vui lòng bấm <strong>Tải về</strong>.</div>`
      }
    </div>
  `;
};

const render = () => {
  const node = ensureModal();
  if (!state.caseId) return;

  let bodyHtml = "";
  if (state.loading) {
    bodyHtml = `<div class="py-8 text-center text-body-sm text-on-surface-variant">Đang tải thông tin hợp đồng mới...</div>`;
  } else if (state.error && !state.detail) {
    bodyHtml = `
      <div class="py-6 text-center space-y-3">
        <div class="text-body-sm text-error">${esc(state.error)}</div>
        <button type="button" data-emp-draft-retry class="h-8 px-4 rounded bg-primary text-on-primary text-xs font-semibold hover:opacity-90">Thử lại</button>
      </div>`;
  } else if (state.detail) {
    const d = state.detail;
    const nc = d.new_contract || {};
    const newType = formatContractTypeVi(nc.contract_type || d.proposed_contract_type);
    const newStart = nc.start_date || d.proposed_start_date || "";
    const newEnd = nc.end_date || d.proposed_end_date || "";
    const newSalary = nc.signed_salary ?? d.proposed_signed_salary;
    const newIns = nc.insurance_salary ?? d.proposed_insurance_salary;
    const versions = Array.isArray(d.versions) ? d.versions : [];
    const generatedRowHtml = nc.id
      ? `<div class="flex flex-wrap items-center justify-between gap-2 rounded border ${
          state.preview.fileId === `generated-${nc.id}`
            ? "border-primary bg-primary/5"
            : "border-surface-variant bg-surface-container-lowest"
        } px-3 py-2 text-label-sm">
          <span class="font-medium text-on-surface">Bản hợp đồng điện tử · <span class="font-mono">${esc(nc.contract_code || `HD-${nc.id}`)}</span></span>
          <div class="flex flex-wrap items-center gap-1.5 shrink-0">
            <button type="button" data-emp-gen-preview class="px-2.5 py-1 rounded bg-primary text-on-primary text-xs font-semibold hover:opacity-90">${state.preview.fileId === `generated-${nc.id}` ? "Đang xem" : "Xem trực tiếp"}</button>
            <button type="button" data-emp-gen-download="pdf" class="px-2.5 py-1 rounded border border-surface-variant text-primary text-xs font-semibold hover:bg-surface-container-low">Tải PDF</button>
            <button type="button" data-emp-gen-download="docx" class="px-2.5 py-1 rounded border border-surface-variant text-primary text-xs font-semibold hover:bg-surface-container-low">Tải Word</button>
          </div>
        </div>`
      : "";
    const filesHtml =
      versions.length || generatedRowHtml
        ? `${versions
            .map((v) => {
              const isActive = Number(state.preview.fileId) === Number(v.file_id);
              return `<div class="flex flex-wrap items-center justify-between gap-2 rounded border ${
                isActive
                  ? "border-primary bg-primary/5"
                  : "border-surface-variant bg-surface-container-lowest"
              } px-3 py-2 text-label-sm">
                  <span class="font-medium text-on-surface">Tệp đính kèm v${esc(v.version_no)} · ${esc(v.file_name || "hop-dong")} <span class="text-on-surface-variant font-normal">(${esc(v.created_at || "-")})</span></span>
                  <div class="flex items-center gap-2 shrink-0">
                    <button type="button" data-emp-draft-preview="${esc(v.file_id)}" class="px-2.5 py-1 rounded bg-primary text-on-primary text-xs font-semibold hover:opacity-90">${isActive ? "Đang xem" : "Xem trực tiếp"}</button>
                    <button type="button" data-emp-draft-download="${esc(v.file_id)}" data-file-name="${esc(v.file_name || "hop-dong.pdf")}" class="px-2.5 py-1 rounded border border-surface-variant text-primary text-xs font-semibold hover:bg-surface-container-low">Tải về</button>
                  </div>
                </div>`;
            })
            .join("")}${generatedRowHtml}`
        : `<div class="text-label-sm text-on-surface-variant">Chưa có tệp hợp đồng đính kèm.</div>`;

    const status = String(d.employee_review_status || "").trim();
    const caseStatus = String(d.case_status || "").trim().toUpperCase();
    const isEmployeeDeclined =
      status === "EMPLOYEE_DECLINED" || caseStatus === "EMPLOYEE_DECLINED";
    const canRespond =
      !isEmployeeDeclined && status === "WAITING" && !state.success;
    const statusBadge = isEmployeeDeclined
      ? `<div class="rounded-lg bg-rose-50 border border-rose-300 px-3.5 py-2.5 text-label-sm text-rose-900">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-600 text-white">Đã từ chối tái ký</span>
            ${d.declined_at ? `<span class="text-xs text-rose-700">Thời điểm: ${esc(d.declined_at)}</span>` : ""}
          </div>
          <div class="mt-1.5 whitespace-pre-line"><span class="font-semibold">Lý do đã gửi:</span> ${esc(d.decline_reason || d.employee_review_note || "—")}</div>
          <div class="mt-1 text-xs text-rose-700">Hợp đồng hiện tại của bạn vẫn tiếp tục có hiệu lực đến hết ngày kết thúc. Phòng Nhân sự và Quản lý trực tiếp đã nhận được thông báo.</div>
        </div>`
      : status === "AGREED"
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
            <div>Loại HĐ: <strong class="text-on-surface">${esc(formatContractTypeVi(d.old_contract_type))}</strong></div>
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
      ${
        d.conditional_goals || d.manager_recommendation === "Tái ký có điều kiện"
          ? `<div class="mt-3 rounded-lg border border-amber-400/50 bg-amber-50 px-3 py-2.5 text-label-sm text-amber-950">
              <div class="font-semibold flex items-center gap-1.5">
                <span class="px-2 py-0.5 rounded-full text-xs bg-amber-200 text-amber-900">Tái ký có điều kiện</span>
                <span>Điều kiện / Mục tiêu KPI áp dụng cho hợp đồng mới</span>
              </div>
              <div class="mt-1 whitespace-pre-line">${esc(d.conditional_goals || "Theo thỏa thuận đánh giá tái ký")}</div>
            </div>`
          : ""
      }
      ${d.proposal_note ? `<div class="mt-3 rounded bg-surface-container-low px-3 py-2 text-label-sm text-on-surface"><span class="font-medium">Ghi chú từ HR:</span> ${esc(d.proposal_note)}</div>` : ""}
      <div class="mt-3 space-y-2">
        <div class="font-label-sm text-label-sm font-semibold text-on-surface">Tệp hợp đồng đính kèm (${versions.length})</div>
        ${filesHtml}
        ${renderPreviewPane()}
      </div>
      ${statusBadge ? `<div class="mt-3">${statusBadge}</div>` : ""}
      ${
        canRespond
          ? `<div class="mt-4 pt-3 border-t border-surface-variant">
              <label class="block text-label-sm text-on-surface-variant">Ghi chú / Nội dung đề nghị chỉnh sửa (bắt buộc nếu chọn Đề nghị chỉnh sửa)
                <textarea id="crEmpDraftReason" rows="2" class="mt-1 w-full px-3 py-2 rounded border border-surface-variant bg-surface-container-lowest text-on-surface">${esc(state.reason)}</textarea>
              </label>
              <div class="mt-3 flex flex-wrap justify-end gap-2">
                <button type="button" data-emp-open-decline ${state.busy ? "disabled" : ""} class="h-9 px-4 rounded border border-rose-600 text-rose-700 hover:bg-rose-50 font-label-md text-label-md font-semibold disabled:opacity-50">Từ chối tái ký</button>
                <button type="button" data-emp-draft-action="REQUEST_REVISION" ${state.busy ? "disabled" : ""} class="h-9 px-4 rounded border border-amber-600 text-amber-800 font-label-md text-label-md disabled:opacity-50">Đề nghị chỉnh sửa</button>
                <button type="button" data-emp-draft-action="AGREE" ${state.busy ? "disabled" : ""} class="h-9 px-4 rounded bg-emerald-700 text-white font-label-md text-label-md disabled:opacity-50">${state.busy ? "Đang ký..." : "Ký xác nhận hợp đồng"}</button>
              </div>
            </div>`
          : ""
      }
      ${
        state.declineModalOpen && canRespond
          ? `<div class="fixed inset-0 z-[260] flex items-center justify-center bg-black/50 p-4" data-emp-decline-backdrop>
              <div class="bg-surface-container-lowest rounded-xl shadow-2xl border border-rose-200 w-[520px] max-w-full p-5 space-y-3">
                <div class="flex items-start justify-between gap-2 pb-2 border-b border-surface-variant">
                  <div>
                    <h4 class="font-headline-sm text-base font-bold text-rose-700">Xác nhận từ chối tái ký hợp đồng</h4>
                    <p class="text-xs text-on-surface-variant mt-0.5">Hợp đồng hiện tại vẫn giữ hiệu lực đến hết ngày kết thúc. Sau khi từ chối, bản đề xuất này sẽ bị khóa ký.</p>
                  </div>
                  <button type="button" data-emp-decline-cancel class="h-7 w-7 rounded border border-surface-variant text-xs text-on-surface-variant hover:text-on-surface">✕</button>
                </div>
                <div class="space-y-2">
                  <div class="text-label-sm font-semibold text-on-surface">Chọn lý do chính:</div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    ${DECLINE_QUICK_REASONS.map(
                      (reasonOpt) => `
                        <label class="flex items-center gap-2 rounded border px-2.5 py-2 text-xs cursor-pointer ${
                          state.declineCategory === reasonOpt
                            ? "border-rose-500 bg-rose-50 text-rose-900 font-semibold"
                            : "border-surface-variant bg-surface-container-lowest text-on-surface"
                        }">
                          <input type="radio" name="crEmpDeclineCategory" value="${esc(reasonOpt)}" ${
                            state.declineCategory === reasonOpt ? "checked" : ""
                          } class="accent-rose-600" />
                          <span>${esc(reasonOpt)}</span>
                        </label>
                      `,
                    ).join("")}
                  </div>
                </div>
                <label class="block text-label-sm font-semibold text-on-surface">
                  Ghi chú chi tiết <span class="text-rose-600">*</span>
                  <textarea id="crEmpDeclineDetail" rows="3" maxlength="3000" placeholder="Vui lòng mô tả cụ thể lý do từ chối tái ký (bắt buộc)..." class="mt-1 w-full px-3 py-2 rounded border border-surface-variant bg-surface-container-lowest text-body-sm text-on-surface font-normal">${esc(state.declineDetail)}</textarea>
                </label>
                ${state.declineError ? `<div class="text-xs text-error font-medium">${esc(state.declineError)}</div>` : ""}
                <div class="flex justify-end gap-2 pt-2 border-t border-surface-variant">
                  <button type="button" data-emp-decline-cancel ${state.busy ? "disabled" : ""} class="h-9 px-4 rounded border border-surface-variant text-label-sm font-medium text-on-surface">Hủy</button>
                  <button type="button" data-emp-decline-confirm ${state.busy ? "disabled" : ""} class="h-9 px-4 rounded bg-rose-600 text-white text-label-sm font-semibold hover:bg-rose-700 disabled:opacity-50">${state.busy ? "Đang gửi..." : "Xác nhận từ chối tái ký"}</button>
                </div>
              </div>
            </div>`
          : ""
      }
      ${state.error ? `<div class="mt-3 text-label-sm text-error">${esc(state.error)}</div>` : ""}
      ${state.success ? `<div class="mt-3 rounded bg-emerald-50 border border-emerald-200 px-3 py-2 text-label-sm text-emerald-700">${esc(state.success)}</div>` : ""}
    `;
  }

  node.innerHTML = `
    <div class="bg-surface-container-lowest rounded-xl shadow-2xl border border-surface-variant w-[880px] max-w-full max-h-[92vh] overflow-y-auto p-5">
      <div class="flex items-start justify-between gap-3 pb-3 border-b border-surface-variant">
        <div>
          <h3 class="font-headline-sm text-headline-sm text-on-surface font-bold">Xem xét hợp đồng tái ký mới</h3>
          <p class="text-label-sm text-on-surface-variant mt-0.5">${esc(state.detail?.case_code || "")} · Đối chiếu hợp đồng cũ, xem tệp đính kèm và xác nhận nội dung hợp đồng mới</p>
        </div>
        <button type="button" data-emp-draft-close class="h-8 w-8 rounded border border-surface-variant flex items-center justify-center text-on-surface-variant hover:text-on-surface">✕</button>
      </div>
      <div class="mt-4">${bodyHtml}</div>
    </div>
  `;

  if (state.preview.ext === "docx" && state.preview.docxBlob && !state.preview.loading) {
    void renderDocxIntoContainer(state.preview.docxBlob, state.preview.seq);
  }

  node.querySelector("[data-emp-draft-close]")?.addEventListener("click", closeModal);
  node.querySelector("[data-emp-draft-retry]")?.addEventListener("click", () => {
    if (state.caseId) openEmployeeDraftReviewModal(state.item || state.caseId);
  });
  node.querySelector("[data-emp-preview-close]")?.addEventListener("click", () => {
    revokePreviewUrl();
    state.preview.fileId = null;
    state.preview.error = "";
    render();
  });

  node.querySelector("[data-emp-gen-preview]")?.addEventListener("click", () => {
    if (state.detail?.new_contract?.id) {
      void openGeneratedContractPreview(state.detail.new_contract);
    }
  });
  node.querySelectorAll("[data-emp-gen-download]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const fmt = btn.getAttribute("data-emp-gen-download") || "pdf";
      try {
        await downloadGeneratedContract(state.detail?.new_contract, fmt);
      } catch (err) {
        state.error = err?.response?.data?.message || "Không thể tải tệp hợp đồng.";
        render();
      }
    });
  });

  node.querySelectorAll("[data-emp-draft-preview]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fileId = Number(btn.getAttribute("data-emp-draft-preview"));
      const version = (state.detail?.versions || []).find(
        (v) => Number(v.file_id) === fileId,
      );
      if (version) void openFilePreview(version);
    });
  });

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

  node.querySelector("[data-emp-open-decline]")?.addEventListener("click", () => {
    if (state.busy) return;
    state.declineModalOpen = true;
    state.declineError = "";
    render();
  });

  node.querySelectorAll("[data-emp-decline-cancel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.busy) return;
      state.declineModalOpen = false;
      state.declineError = "";
      render();
    });
  });

  node.querySelectorAll("input[name='crEmpDeclineCategory']").forEach((radio) => {
    radio.addEventListener("change", () => {
      state.declineCategory = radio.value;
      render();
    });
  });

  const declineDetailEl = node.querySelector("#crEmpDeclineDetail");
  declineDetailEl?.addEventListener("input", () => {
    state.declineDetail = declineDetailEl.value;
  });

  node.querySelector("[data-emp-decline-confirm]")?.addEventListener("click", async () => {
    if (state.busy || !state.detail) return;
    const detailText = (node.querySelector("#crEmpDeclineDetail")?.value || state.declineDetail || "").trim();
    if (!detailText) {
      state.declineError = "Vui lòng nhập ghi chú chi tiết lý do từ chối tái ký.";
      render();
      return;
    }
    state.busy = true;
    state.declineError = "";
    state.error = "";
    render();
    try {
      const res = await declineRenewalByEmployee(state.caseId, {
        decline_category: state.declineCategory || "",
        decline_reason: detailText,
      });
      const updated = res.data?.data || {};
      state.detail = {
        ...state.detail,
        case_status: "EMPLOYEE_DECLINED",
        current_stage: "EMPLOYEE_DECLINED",
        employee_review_status: "EMPLOYEE_DECLINED",
        decline_reason: updated.decline_reason || `[${state.declineCategory}] ${detailText}`,
        declined_at: updated.declined_at || "",
      };
      state.declineModalOpen = false;
      state.declineDetail = "";
      state.success = "Bạn đã từ chối tái ký hợp đồng. Thông báo đã được gửi tới Phòng Nhân sự và Quản lý trực tiếp.";
      if (state.item?.id) {
        window.dispatchEvent(
          new CustomEvent("hrm:notification-resolved", {
            detail: { id: state.item.id },
          }),
        );
      }
      window.dispatchEvent(
        new CustomEvent("hrm:employee-draft-reviewed", {
          detail: { caseId: state.caseId, decision: "EMPLOYEE_DECLINED" },
        }),
      );
    } catch (err) {
      state.declineError =
        err?.response?.data?.message || "Không thể ghi nhận từ chối tái ký hợp đồng.";
    } finally {
      state.busy = false;
      render();
    }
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
      let signatureData = "";
      if (decision === "AGREE") {
        const nc = state.detail?.new_contract || {};
        const signResult = await openDirectorSignModal({
          title: `Nhân viên ký xác nhận hợp đồng ${nc.contract_code || state.detail?.case_code || state.caseId}`,
          subtitle: "Vui lòng ký chữ ký điện tử của bạn để xác nhận đồng ý hợp đồng tái ký mới.",
          badgeText: "Ký điện tử nhân viên",
          signerLabel: "Chữ ký điện tử Nhân viên",
          summaryRows: [
            ["Mã hồ sơ", state.detail?.case_code || state.caseId],
            ["Mã hợp đồng mới", nc.contract_code || "-"],
            ["Loại hợp đồng", nc.contract_type || state.detail?.proposed_contract_type || "-"],
            ["Lương ký", fmtMoney(nc.signed_salary ?? state.detail?.proposed_signed_salary)],
          ],
          confirmLabel: "Ký & Xác nhận hợp đồng",
          checkboxLabel: "Tôi đã đọc kỹ nội dung hợp đồng tái ký mới và đồng ý ký xác nhận.",
        });
        if (!signResult?.signatureData) return;
        signatureData = signResult.signatureData;
      }
      state.busy = true;
      state.error = "";
      render();
      try {
        await recordEmployeeDraftReview(state.caseId, {
          case_id: state.caseId,
          decision,
          reason,
          ...(signatureData ? { signature_data: signatureData } : {}),
          expected_updated_at: state.detail.updated_at || "",
        });
        state.success =
          decision === "AGREE"
            ? "Bạn đã ký xác nhận hợp đồng tái ký mới. Thông báo đã gửi về HR để trình Giám đốc duyệt & ký chốt."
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

  revokePreviewUrl();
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
    declineModalOpen: false,
    declineCategory: DECLINE_QUICK_REASONS[0],
    declineDetail: "",
    declineError: "",
    preview: {
      fileId: null,
      fileName: "",
      ext: "",
      loading: false,
      error: "",
      objectUrl: null,
      docxBlob: null,
      seq: 0,
    },
  });
  node.classList.remove("hidden");
  node.classList.add("flex");
  render();

  void fetchEmployeeContractDraft(caseId)
    .then((res) => {
      state.detail = res.data?.data || null;
      state.loading = false;
      if (!state.detail) {
        state.error = "Không tìm thấy dữ liệu hợp đồng mới cho hồ sơ này.";
        render();
        return;
      }
      render();
      const versions = Array.isArray(state.detail?.versions)
        ? state.detail.versions
        : [];
      if (versions.length) {
        void openFilePreview(versions[versions.length - 1]);
      } else if (state.detail?.new_contract?.id) {
        void openGeneratedContractPreview(state.detail.new_contract);
      }
    })
    .catch((err) => {
      console.error("[contract-renewal-draft-review-modal] load failed:", err);
      const serverMsg = err?.response?.data?.message;
      const status = err?.response?.status;
      state.error =
        serverMsg ||
        (status
          ? `Không thể tải thông tin hợp đồng mới (HTTP ${status}).`
          : err?.message === "Network Error"
            ? "Không thể kết nối tới máy chủ để tải thông tin hợp đồng mới."
            : "Không thể tải thông tin hợp đồng mới.");
      state.loading = false;
      render();
    });

  return true;
};
