import api from "../services/api.js";
import { canManageContractRenewals } from "./contract-renewals/permissions.js";
import { LEGACY_EVALUATION_LABELS } from "./contract-renewals/evaluation-templates.js";
import { esc, fmtDate, fmtMoney } from "./contract-renewals/format.js";
import { openContractPreviewModal } from "./contract-preview-modal.js";

const OVERLAY_ID = "contractRenewalHistoryModal";

const CONTRACT_TYPE_LABELS = {
  FIXED_TERM: "Xác định thời hạn",
  FIXED_TERM_1Y: "Xác định thời hạn 1 năm",
  FIXED_TERM_2Y: "Xác định thời hạn 2 năm",
  FIXED_TERM_3Y: "Xác định thời hạn 3 năm",
  INDEFINITE: "Không xác định thời hạn",
  PROBATION: "Thử việc",
  INTERNSHIP: "Thực tập",
};

const formatContractType = (value) =>
  CONTRACT_TYPE_LABELS[String(value || "").trim().toUpperCase()] ||
  value ||
  "-";

const state = {
  mode: "LIST", // "LIST" | "DETAIL"
  outcome: "PROCESSED",
  keyword: "",
  page: 1,
  limit: 10,
  total: 0,
  totalPages: 0,
  summary: {
    total_all: 0,
    total_processed: 0,
    total_renewed: 0,
    total_declined: 0,
    total_in_progress: 0,
  },
  items: [],
  loading: false,
  error: "",
  detailCaseId: null,
  detail: null,
  detailLoading: false,
  detailError: "",
  seq: 0,
};

const dash = (v) => String(v ?? "").trim() || "-";

const outcomeBadgeClass = (outcomeType, outcomeCode) => {
  if (outcomeType === "RENEWED") return "bg-emerald-50 text-emerald-700 border border-emerald-200";
  if (outcomeCode === "EMPLOYEE_DECLINED_PENDING") {
    return "bg-amber-100 text-amber-800 border border-amber-300";
  }
  if (outcomeType === "DECLINED") return "bg-error-container text-on-error-container border border-error/20";
  return "bg-sky-50 text-sky-700 border border-sky-200";
};

const onKeydown = (event) => {
  if (event.key !== "Escape") return;
  if (!document.getElementById(OVERLAY_ID)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (state.mode === "DETAIL") {
    state.mode = "LIST";
    state.detail = null;
    state.detailError = "";
    render();
    return;
  }
  closeRenewalHistoryModal();
};

export const closeRenewalHistoryModal = () => {
  document.removeEventListener("keydown", onKeydown, true);
  document.getElementById(OVERLAY_ID)?.remove();
  if (!document.getElementById("contractRenewalModal")) {
    document.body.classList.remove("overflow-hidden");
    document.documentElement.classList.remove("overflow-hidden");
  }
};

const ensureOverlay = () => {
  let overlay = document.getElementById(OVERLAY_ID);
  if (overlay) return overlay;
  overlay = document.createElement("div");
  overlay.id = OVERLAY_ID;
  overlay.className =
    "fixed inset-0 z-[220] flex items-center justify-center bg-black/45 backdrop-blur-sm p-2 sm:p-4";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Lịch sử tái ký / từ chối hợp đồng");
  const app = document.getElementById("app");
  if (app) app.before(overlay);
  else document.body.prepend(overlay);
  document.body.classList.add("overflow-hidden");
  document.documentElement.classList.add("overflow-hidden");
  document.addEventListener("keydown", onKeydown, true);

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target.closest("[data-crh-close]")) {
      event.preventDefault();
      event.stopPropagation();
      closeRenewalHistoryModal();
      return;
    }
    const outcomeBtn = event.target.closest("[data-crh-outcome]");
    if (outcomeBtn) {
      state.outcome = outcomeBtn.getAttribute("data-crh-outcome") || "PROCESSED";
      state.page = 1;
      void loadHistoryList();
      return;
    }
    if (event.target.closest("#crhSearchBtn")) {
      state.keyword = document.getElementById("crhKeyword")?.value?.trim() || "";
      state.page = 1;
      void loadHistoryList();
      return;
    }
    if (event.target.closest("#crhResetBtn")) {
      state.keyword = "";
      state.outcome = "PROCESSED";
      state.page = 1;
      void loadHistoryList();
      return;
    }
    if (event.target.closest("#crhPrevBtn") && state.page > 1) {
      state.page -= 1;
      void loadHistoryList();
      return;
    }
    if (event.target.closest("#crhNextBtn") && state.page < state.totalPages) {
      state.page += 1;
      void loadHistoryList();
      return;
    }
    const detailBtn = event.target.closest("[data-crh-detail]");
    if (detailBtn) {
      const caseId = Number(detailBtn.getAttribute("data-crh-detail"));
      if (caseId) void loadHistoryDetail(caseId);
      return;
    }
    if (event.target.closest("[data-crh-back]")) {
      state.mode = "LIST";
      state.detail = null;
      state.detailError = "";
      render();
      return;
    }
    const openLiveBtn = event.target.closest("[data-crh-open-live]");
    if (openLiveBtn) {
      const contractId = Number(openLiveBtn.getAttribute("data-contract-id"));
      const caseId = Number(openLiveBtn.getAttribute("data-case-id"));
      if (contractId) {
        closeRenewalHistoryModal();
        void import("./contract-renewal-modal.js").then(({ openRenewalModal }) =>
          openRenewalModal(contractId, { caseId: caseId || null }),
        );
      }
      return;
    }
    const viewFileBtn = event.target.closest("[data-crh-contract-file]");
    if (viewFileBtn) {
      const contractId = Number(viewFileBtn.getAttribute("data-crh-contract-file"));
      if (contractId) void openContractPdf(contractId);
      return;
    }
    const draftFileBtn = event.target.closest("[data-crh-draft-file]");
    if (draftFileBtn) {
      const caseId = Number(draftFileBtn.getAttribute("data-case-id"));
      const fileId = Number(draftFileBtn.getAttribute("data-crh-draft-file"));
      const fileName = draftFileBtn.getAttribute("data-file-name") || "hop-dong.pdf";
      if (caseId && fileId) void downloadDraftFile(caseId, fileId, fileName);
      return;
    }
    const exportBtn = event.target.closest("[data-crh-export-contract]");
    if (exportBtn) {
      const contractId = Number(exportBtn.getAttribute("data-crh-export-contract"));
      const format = exportBtn.getAttribute("data-export-format") || "docx";
      const contractCode = exportBtn.getAttribute("data-contract-code") || "";
      if (contractId) {
        void exportGeneratedContract(contractId, format, contractCode, exportBtn);
      }
      return;
    }
    const previewBtn = event.target.closest("[data-crh-preview-contract]");
    if (previewBtn) {
      const contractId = Number(previewBtn.getAttribute("data-crh-preview-contract"));
      const contractCode = previewBtn.getAttribute("data-contract-code") || "";
      if (contractId) {
        void openContractPreviewModal({
          contractId,
          contractCode,
        });
      }
    }
  });

  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target?.id === "crhKeyword") {
      event.preventDefault();
      state.keyword = event.target.value.trim();
      state.page = 1;
      void loadHistoryList();
    }
  });

  return overlay;
};

const openContractPdf = async (contractId) => {
  await openContractPreviewModal({
    contractId,
    subtitle: "Tệp hợp đồng đã lưu trong hệ thống",
    customFetch: () =>
      api.get(`/contracts/${contractId}/file`, {
        responseType: "blob",
        params: { _: Date.now() },
      }),
  });
};

const downloadDraftFile = async (caseId, fileId, fileName) => {
  try {
    const response = await api.get(
      `/contract-renewals/drafts/${encodeURIComponent(caseId)}/files/${encodeURIComponent(fileId)}/download`,
      { responseType: "blob" },
    );
    const url = URL.createObjectURL(response.data);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName || "hop-dong-tai-ky.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (error) {
    window.showToast?.(
      error.response?.data?.message || "Không thể tải tệp hợp đồng này.",
      "error",
    );
  }
};

const parseBlobErrorMessage = async (error, fallback) => {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text);
      if (parsed?.message) return parsed.message;
    } catch {
      // ignore parse failure
    }
  }
  return error?.response?.data?.message || fallback;
};

const extractDownloadFileName = (headers, fallback) => {
  const disposition = String(headers?.["content-disposition"] || "");
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      // fallback below
    }
  }
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  return plainMatch?.[1]?.trim() || fallback;
};

const exportGeneratedContract = async (contractId, format, contractCode, button) => {
  const normalizedFormat = String(format || "docx").toLowerCase();
  const originalHtml = button ? button.innerHTML : "";
  if (button) {
    button.disabled = true;
    button.textContent = "Đang soạn file...";
  }
  try {
    const response = await api.get(`/contracts/${contractId}/export`, {
      params: { format: normalizedFormat },
      responseType: "blob",
    });
    const fallbackName = `Hop-dong-${contractCode || contractId}.${normalizedFormat}`;
    const fileName = extractDownloadFileName(response.headers, fallbackName);
    const url = URL.createObjectURL(response.data);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (error) {
    const message = await parseBlobErrorMessage(
      error,
      "Không thể soạn và xuất file hợp đồng này.",
    );
    window.showToast?.(message, "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = originalHtml;
    }
  }
};

const infoRow = (label, value) => `
  <div class="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-2 py-1 border-b border-surface-variant/50 last:border-0 text-xs">
    <div class="w-full sm:w-[140px] shrink-0 text-on-surface-variant">${esc(label)}</div>
    <div class="flex-1 text-on-surface font-medium break-words">${esc(dash(value))}</div>
  </div>`;

const renderListView = () => {
  const s = state.summary;
  const tabCls = (key, activeBorder) =>
    state.outcome === key
      ? `${activeBorder} ring-1 shadow-sm`
      : "border-surface-variant hover:bg-surface-container-low";

  const rowsHtml = state.loading
    ? `<tr><td colspan="6" class="px-3 py-10 text-center text-on-surface-variant">Đang tải lịch sử tái ký / từ chối...</td></tr>`
    : state.error
      ? `<tr><td colspan="6" class="px-3 py-10 text-center text-error">${esc(state.error)}</td></tr>`
      : !state.items.length
        ? `<tr><td colspan="6" class="px-3 py-10 text-center text-on-surface-variant">Chưa có hồ sơ nào trong nhóm lọc này.</td></tr>`
        : state.items
            .map((item) => {
              const e = item.employee || {};
              const oldC = item.old_contract || {};
              const newC = item.new_contract || null;
              const hasActiveNewContract =
                Boolean(newC) &&
                item.outcome_type !== "DECLINED" &&
                String(newC.status || "").toUpperCase() !== "CANCELLED";
              const resultDetail =
                item.outcome_type === "DECLINED"
                  ? `<div class="text-xs text-error font-medium">Lý do: ${esc((item.closed_reason || item.employee_intent_note || "Không tái ký").slice(0, 90))}</div>`
                  : hasActiveNewContract
                    ? `<div class="font-mono text-xs font-semibold text-emerald-700 truncate" title="${esc(newC.contract_code || "")}">${esc(newC.contract_code || "-")}</div>
                       <div class="text-xs text-on-surface-variant">${fmtDate(newC.start_date)} → ${newC.end_date ? fmtDate(newC.end_date) : "Không XĐTH"}</div>
                       <div class="text-xs font-medium text-on-surface">Lương mới: ${fmtMoney(newC.signed_salary)}</div>`
                    : `<div class="text-xs text-on-surface-variant">${esc(item.stage_label || "-")}</div>`;
              const timeText =
                item.completed_at ||
                item.employee_responded_at ||
                item.updated_at ||
                item.created_at ||
                "-";
              return `<tr class="group hover:bg-surface-container-low/60 align-top">
                <td class="px-2.5 py-2.5 max-w-[180px]">
                  <div class="font-mono text-xs font-semibold text-primary truncate" title="${esc(item.case_code || "")}">${esc(item.case_code || "-")}</div>
                  <div class="mt-1">
                    <span class="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${outcomeBadgeClass(item.outcome_type, item.outcome_code)}">${esc(item.outcome_label)}</span>
                  </div>
                  <div class="mt-1 text-[11px] text-on-surface-variant">${esc(item.log_count)} bước lịch sử</div>
                </td>
                <td class="px-2.5 py-2.5 max-w-[200px]">
                  <div class="font-semibold text-on-surface truncate" title="${esc(e.full_name || "")}">${esc(e.full_name || "-")}</div>
                  <div class="text-xs text-on-surface-variant truncate">${esc(e.employee_code || "-")} · ${esc(e.department_name || "-")}</div>
                  ${e.manager_name ? `<div class="text-[11px] text-on-surface-variant truncate">QLTT: ${esc(e.manager_name)}</div>` : ""}
                </td>
                <td class="px-2.5 py-2.5 max-w-[175px]">
                  <div class="font-mono text-xs text-on-surface truncate" title="${esc(oldC.contract_code || "")}">${esc(oldC.contract_code || "-")}</div>
                  <div class="text-xs text-on-surface-variant">Hết hạn: ${fmtDate(oldC.end_date)}</div>
                  <div class="text-xs text-on-surface-variant">Lương cũ: ${fmtMoney(oldC.signed_salary)}</div>
                </td>
                <td class="px-2.5 py-2.5 max-w-[220px]">${resultDetail}</td>
                <td class="px-2.5 py-2.5 whitespace-nowrap text-xs text-on-surface-variant">
                  <div>${esc(timeText)}</div>
                  ${item.hr_handler_name ? `<div class="text-[11px] mt-0.5">HR: ${esc(item.hr_handler_name)}</div>` : ""}
                </td>
                <td class="sticky right-0 bg-surface-container-lowest group-hover:bg-surface-container-low border-l border-surface-variant/60 px-2.5 py-2.5 text-center whitespace-nowrap">
                  <button type="button" data-crh-detail="${esc(item.case_id)}" class="px-2.5 py-1.5 rounded bg-primary text-on-primary text-xs font-medium hover:bg-primary-container whitespace-nowrap">Xem đầy đủ</button>
                </td>
              </tr>`;
            })
            .join("");

  return `
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 mb-4">
      <button type="button" data-crh-outcome="PROCESSED" class="text-left rounded-lg border px-3 py-2.5 bg-surface-container-lowest transition-all ${tabCls("PROCESSED", "border-primary ring-primary/30 bg-primary/5")}">
        <div class="text-xs text-on-surface-variant">Đã tái ký &amp; Từ chối</div>
        <div class="mt-0.5 text-xl font-bold text-primary">${esc(s.total_processed)}</div>
      </button>
      <button type="button" data-crh-outcome="RENEWED" class="text-left rounded-lg border px-3 py-2.5 bg-emerald-50/60 transition-all ${tabCls("RENEWED", "border-emerald-600 ring-emerald-500/30")}">
        <div class="text-xs text-emerald-700">Đã tái ký thành công</div>
        <div class="mt-0.5 text-xl font-bold text-emerald-700">${esc(s.total_renewed)}</div>
      </button>
      <button type="button" data-crh-outcome="DECLINED" class="text-left rounded-lg border px-3 py-2.5 bg-red-50/60 transition-all ${tabCls("DECLINED", "border-error ring-error/30")}">
        <div class="text-xs text-error">Từ chối / Không tái ký</div>
        <div class="mt-0.5 text-xl font-bold text-error">${esc(s.total_declined)}</div>
      </button>
      <button type="button" data-crh-outcome="ALL" class="text-left rounded-lg border px-3 py-2.5 bg-surface-container-low transition-all ${tabCls("ALL", "border-outline ring-outline/30")}">
        <div class="text-xs text-on-surface-variant">Tất cả hồ sơ (gồm đang xử lý)</div>
        <div class="mt-0.5 text-xl font-bold text-on-surface">${esc(s.total_all)}</div>
      </button>
    </div>

    <div class="flex flex-col sm:flex-row gap-2 mb-3">
      <input id="crhKeyword" value="${esc(state.keyword)}" class="flex-1 h-9 px-3 rounded border border-surface-variant bg-surface-container-lowest text-sm" placeholder="Tìm theo mã hồ sơ, mã NV, tên NV, mã HĐ cũ/mới, phòng ban...">
      <div class="flex gap-2">
        <button id="crhSearchBtn" type="button" class="h-9 px-4 rounded bg-primary text-on-primary text-sm font-medium">Tìm kiếm</button>
        <button id="crhResetBtn" type="button" class="h-9 px-3 rounded border border-surface-variant text-sm">Làm mới</button>
      </div>
    </div>

    <div class="overflow-x-auto rounded-lg border border-surface-variant">
      <table class="w-full text-left border-collapse table-auto">
        <thead>
          <tr class="bg-surface-container-high text-on-surface text-xs uppercase tracking-wide">
            <th class="px-2.5 py-2 whitespace-nowrap">Hồ sơ / Kết quả</th>
            <th class="px-2.5 py-2 whitespace-nowrap">Nhân viên / Phòng ban</th>
            <th class="px-2.5 py-2 whitespace-nowrap">Hợp đồng cũ</th>
            <th class="px-2.5 py-2 whitespace-nowrap">Hợp đồng mới / Lý do</th>
            <th class="px-2.5 py-2 whitespace-nowrap">Thời điểm</th>
            <th class="sticky right-0 bg-surface-container-high border-l border-surface-variant/60 px-2.5 py-2 text-center whitespace-nowrap w-[104px]">Thao tác</th>
          </tr>
        </thead>
        <tbody class="text-sm divide-y divide-surface-container-high">${rowsHtml}</tbody>
      </table>
    </div>

    <div class="mt-3 flex items-center justify-between gap-2 text-xs text-on-surface-variant">
      <span>Trang ${state.totalPages ? state.page : 0}/${state.totalPages} · Tổng ${state.total} hồ sơ</span>
      <div class="flex gap-2">
        <button id="crhPrevBtn" type="button" class="h-8 px-3 rounded border border-surface-variant disabled:opacity-50" ${state.loading || state.page <= 1 ? "disabled" : ""}>Trước</button>
        <button id="crhNextBtn" type="button" class="h-8 px-3 rounded border border-surface-variant disabled:opacity-50" ${state.loading || state.totalPages === 0 || state.page >= state.totalPages ? "disabled" : ""}>Sau</button>
      </div>
    </div>`;
};

const renderDetailView = () => {
  if (state.detailLoading) {
    return `<div class="py-12 text-center text-sm text-on-surface-variant">Đang tải toàn bộ hồ sơ tái ký...</div>`;
  }
  if (state.detailError || !state.detail) {
    return `
      <div class="mb-3">
        <button type="button" data-crh-back class="h-8 px-3 rounded border border-surface-variant text-xs font-medium">← Quay lại danh sách</button>
      </div>
      <div class="py-10 text-center text-sm text-error">${esc(state.detailError || "Không có dữ liệu chi tiết.")}</div>`;
  }

  const d = state.detail;
  const c = d.case || {};
  const emp = d.employee || {};
  const oldC = d.old_contract || {};
  const newC =
    c.outcome_type === "DECLINED" ||
    String(d.new_contract?.status || "").toUpperCase() === "CANCELLED"
      ? null
      : d.new_contract || null;
  const evalItems =
    c.manager_evaluation_items && typeof c.manager_evaluation_items === "object"
      ? Object.entries(c.manager_evaluation_items).filter(([, v]) => String(v || "").trim())
      : [];

  const renderExportActions = (contractId, contractCode, accentEmerald) => {
    if (!contractId) return "";
    const viewCls = accentEmerald
      ? "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700"
      : "border-primary bg-primary text-on-primary hover:opacity-90";
    const docxCls = accentEmerald
      ? "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
      : "border-primary/30 bg-primary/5 text-primary hover:bg-primary/10";
    const pdfCls = accentEmerald
      ? "border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50"
      : "border-surface-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low";
    return `
      <div class="flex flex-wrap items-center gap-1.5 pt-1">
        <button type="button" data-crh-preview-contract="${esc(contractId)}" data-contract-code="${esc(contractCode || "")}" class="inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${viewCls}">
          <span class="material-symbols-outlined text-[14px]">visibility</span>
          <span>Xem file</span>
        </button>
        <button type="button" data-crh-export-contract="${esc(contractId)}" data-export-format="docx" data-contract-code="${esc(contractCode || "")}" class="inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${docxCls}">
          <span class="material-symbols-outlined text-[14px]">description</span>
          <span>Xuất Word (.docx)</span>
        </button>
        <button type="button" data-crh-export-contract="${esc(contractId)}" data-export-format="pdf" data-contract-code="${esc(contractCode || "")}" class="inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${pdfCls}">
          <span class="material-symbols-outlined text-[14px]">picture_as_pdf</span>
          <span>Xuất PDF</span>
        </button>
      </div>`;
  };

  const renderFilesList = (files, contractId, isDraft) => {
    if (!files?.length) {
      return "";
    }
    return files
      .map(
        (f) => `
          <div class="flex items-center justify-between gap-2 rounded bg-surface-container-low px-2.5 py-1.5 text-xs">
            <span class="truncate">v${esc(f.version_no || 1)} · ${esc(f.file_name || "hop-dong")} (${esc(f.created_at || "-")})</span>
            ${
              isDraft
                ? `<button type="button" data-crh-draft-file="${esc(f.id)}" data-case-id="${esc(c.case_id)}" data-file-name="${esc(f.file_name || "hop-dong.pdf")}" class="text-primary font-semibold hover:underline shrink-0">Tải file</button>`
                : `<button type="button" data-crh-contract-file="${esc(contractId)}" class="text-primary font-semibold hover:underline shrink-0">Xem file</button>`
            }
          </div>`,
      )
      .join("");
  };

  const signaturesHtml = (d.signatures || []).length
    ? `<div class="overflow-x-auto">
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="bg-surface-container-high text-on-surface">
              <th class="px-2.5 py-1.5">Hợp đồng</th>
              <th class="px-2.5 py-1.5">Người ký</th>
              <th class="px-2.5 py-1.5">Phương thức</th>
              <th class="px-2.5 py-1.5">Kết quả</th>
              <th class="px-2.5 py-1.5">Thời điểm ký</th>
              <th class="px-2.5 py-1.5">Tệp đã ký</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-surface-container-high">
            ${d.signatures
              .map(
                (sig) => `<tr>
                  <td class="px-2.5 py-1.5 font-medium">${esc(sig.contract_role)}</td>
                  <td class="px-2.5 py-1.5">${esc(sig.signer_name || "-")}</td>
                  <td class="px-2.5 py-1.5">${esc(sig.signature_method || "-")}</td>
                  <td class="px-2.5 py-1.5"><span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">${esc(sig.result || "-")}</span></td>
                  <td class="px-2.5 py-1.5 whitespace-nowrap">${esc(sig.signed_at || "-")}</td>
                  <td class="px-2.5 py-1.5">${esc(sig.file_name || "-")}</td>
                </tr>`,
              )
              .join("")}
          </tbody>
        </table>
      </div>`
    : `<div class="text-xs text-on-surface-variant">Chưa có bản ghi chữ ký điện tử trong bảng contract_signatures (xem đầy đủ lịch sử ký kết ở dòng thời gian bên dưới).</div>`;

  const timelineHtml = (d.timeline || []).length
    ? `<ol class="relative border-l-2 border-surface-variant ml-2 space-y-3">
        ${d.timeline
          .map((log, idx) => {
            const extraPayload = log.payload_after || {};
            const extraNotice = extraPayload.notice_message
              ? `<div class="mt-1 rounded bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-xs text-amber-900"><span class="font-semibold">Thông báo gửi nhân viên:</span> ${esc(extraPayload.notice_message)}</div>`
              : "";
            return `
              <li class="pl-4 relative">
                <span class="absolute -left-[9px] top-1.5 h-4 w-4 rounded-full bg-primary text-on-primary text-[10px] font-bold flex items-center justify-center">${idx + 1}</span>
                <div class="rounded-lg border border-surface-variant bg-surface-container-lowest p-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="font-semibold text-xs text-on-surface">${esc(log.action_label)}</div>
                    <span class="text-[11px] text-on-surface-variant">${esc(log.created_at || "-")}</span>
                  </div>
                  <div class="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-on-surface-variant">
                    <span>Người thực hiện: <strong class="text-on-surface">${esc(log.actor_name)}</strong>${log.actor_role_id ? ` (${esc(log.actor_role_id)})` : ""}</span>
                    ${log.recipient_name ? `<span>Người nhận: <strong class="text-on-surface">${esc(log.recipient_name)}</strong></span>` : ""}
                    <span>Giai đoạn: ${esc(log.stage_label)}</span>
                    ${log.from_status || log.to_status ? `<span>Trạng thái: ${esc(log.from_status || "-")} → ${esc(log.to_status || "-")}</span>` : ""}
                  </div>
                  ${log.comment ? `<div class="mt-1.5 text-xs text-on-surface whitespace-pre-line">${esc(log.comment)}</div>` : ""}
                  ${log.request_content && log.request_content !== log.comment ? `<div class="mt-1 rounded bg-surface-container-low px-2.5 py-1.5 text-xs text-on-surface whitespace-pre-line">${esc(log.request_content)}</div>` : ""}
                  ${extraNotice}
                </div>
              </li>`;
          })
          .join("")}
      </ol>`
    : `<div class="text-xs text-on-surface-variant">Chưa có nhật ký xử lý cho hồ sơ này.</div>`;

  return `
    <div class="flex flex-wrap items-center justify-between gap-2 mb-4 pb-3 border-b border-surface-variant">
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" data-crh-back class="h-8 px-3 rounded border border-surface-variant text-xs font-medium hover:bg-surface-container-low">← Quay lại danh sách</button>
        <span class="font-mono text-sm font-bold text-primary">${esc(c.case_code || `#${c.case_id}`)}</span>
        <span class="inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${outcomeBadgeClass(c.outcome_type, c.outcome_code)}">${esc(c.outcome_label)}</span>
      </div>
      ${
        c.is_open && oldC.id
          ? `<button type="button" data-crh-open-live data-contract-id="${esc(oldC.id)}" data-case-id="${esc(c.case_id)}" class="h-8 px-3 rounded bg-primary text-on-primary text-xs font-medium">Mở hồ sơ để xử lý tiếp</button>`
          : ""
      }
    </div>

    <div class="space-y-4">
      <section class="rounded-lg border border-surface-variant bg-surface-container-low/60 p-3.5">
        <div class="text-xs font-bold uppercase tracking-wide text-primary mb-2">1. Thông tin nhân viên &amp; Kết quả xử lý</div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-x-6">
          ${infoRow("Nhân viên", `${emp.full_name || "-"} (${emp.employee_code || "-"})`)}
          ${infoRow("Phòng ban / Chức danh", `${emp.department_name || "-"} · ${emp.position_name || "-"}`)}
          ${infoRow("Quản lý trực tiếp", emp.manager_name ? `${emp.manager_name} (${emp.manager_code || "-"})` : "-")}
          ${infoRow("HR phụ trách", c.hr_handler_name)}
          ${infoRow("Nguyện vọng NV", c.employee_intent ? `${c.employee_intent} (${c.employee_responded_at || "-"})` : "Chưa phản hồi")}
          ${infoRow("Ghi chú / Lý do NV", c.employee_intent_note)}
          ${infoRow("Ngày tạo hồ sơ", c.created_at)}
          ${infoRow("Ngày hoàn tất / đóng", c.completed_at || c.signed_at)}
          ${c.closed_reason ? infoRow("Lý do đóng hồ sơ", c.closed_reason) : ""}
        </div>
        ${
          c.hr_notice_message
            ? `<div class="mt-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                 <div class="font-semibold">Thông báo kết thúc HĐ &amp; bàn giao HR đã gửi cho nhân viên:</div>
                 <div class="mt-1 whitespace-pre-line">${esc(c.hr_notice_message)}</div>
               </div>`
            : ""
        }
      </section>

      <section class="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div class="rounded-lg border border-surface-variant bg-surface-container-lowest p-3.5">
          <div class="flex items-center justify-between gap-2 mb-2">
            <div class="text-xs font-bold uppercase tracking-wide text-on-surface-variant">2A. Hợp đồng cũ (gốc)</div>
            <span class="font-mono text-xs px-2 py-0.5 rounded bg-surface-container-high text-on-surface">${esc(oldC.contract_code || "-")}</span>
          </div>
          ${infoRow("Loại hợp đồng", formatContractType(oldC.contract_type))}
          ${infoRow("Thời hạn cũ", `${fmtDate(oldC.start_date)} → ${fmtDate(oldC.end_date)}`)}
          ${infoRow("Lương ký HĐ cũ", fmtMoney(oldC.signed_salary))}
          ${infoRow("Lương BHXH cũ", fmtMoney(oldC.insurance_salary))}
          ${infoRow("Trạng thái HĐ cũ", oldC.status)}
          ${oldC.note ? infoRow("Ghi chú", oldC.note) : ""}
          <div class="mt-2.5 pt-2 border-t border-surface-variant/60 space-y-1.5">
            <div class="text-[11px] font-semibold text-on-surface-variant">Tệp hợp đồng cũ</div>
            ${renderFilesList(oldC.files, oldC.id, false)}
            ${renderExportActions(oldC.id, oldC.contract_code, false)}
          </div>
        </div>

        <div class="rounded-lg border ${newC && String(newC.status || "").toUpperCase() !== "CANCELLED" ? "border-emerald-300 bg-emerald-50/30" : "border-surface-variant bg-surface-container-low/40"} p-3.5">
          <div class="flex items-center justify-between gap-2 mb-2">
            <div class="text-xs font-bold uppercase tracking-wide ${newC && String(newC.status || "").toUpperCase() !== "CANCELLED" ? "text-emerald-800" : "text-on-surface-variant"}">2B. Hợp đồng mới (sau tái ký)</div>
            ${
              newC && String(newC.status || "").toUpperCase() !== "CANCELLED"
                ? `<span class="font-mono text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">${esc(newC.contract_code || "-")}</span>`
                : newC
                  ? `<span class="font-mono text-xs px-2 py-0.5 rounded bg-error-container text-on-error-container font-semibold">${esc(newC.contract_code || "-")} · Đã hủy</span>`
                  : `<span class="text-xs text-on-surface-variant">Không phát sinh HĐ mới</span>`
            }
          </div>
          ${
            newC
              ? `
                ${infoRow("Loại hợp đồng mới", formatContractType(newC.contract_type))}
                ${infoRow("Thời hạn mới", `${fmtDate(newC.start_date)} → ${newC.end_date ? fmtDate(newC.end_date) : "Không xác định thời hạn"}`)}
                ${infoRow("Ngày hiệu lực", fmtDate(newC.effective_date || newC.start_date))}
                ${infoRow("Lương ký HĐ mới", fmtMoney(newC.signed_salary))}
                ${infoRow("Lương BHXH mới", fmtMoney(newC.insurance_salary))}
                ${infoRow("Trạng thái / Ngày ký", `${newC.status || "-"} · ${newC.signed_at || "-"}`)}
                ${newC.note ? infoRow("Ghi chú", newC.note) : ""}
                <div class="mt-2.5 pt-2 border-t border-emerald-200/70 space-y-1.5">
                  <div class="text-[11px] font-semibold text-emerald-900">Tệp hợp đồng mới</div>
                  ${renderFilesList(newC.files, newC.id, true)}
                  ${renderExportActions(newC.id, newC.contract_code, true)}
                </div>`
              : `<div class="py-6 text-center text-xs text-on-surface-variant">Hồ sơ này không tạo hợp đồng mới (${esc(c.outcome_label)}). Hợp đồng cũ và toàn bộ lịch sử được bảo toàn.</div>`
          }
        </div>
      </section>

      <section class="rounded-lg border border-surface-variant bg-surface-container-lowest p-3.5">
        <div class="text-xs font-bold uppercase tracking-wide text-primary mb-2">3. Đánh giá quản lý trực tiếp, Đề xuất &amp; Phê duyệt</div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-x-6">
          ${infoRow("Người đánh giá (QLTT)", c.manager_evaluator_name)}
          ${infoRow("Đề xuất quản lý", c.manager_recommendation ? `${c.manager_recommendation} (${c.manager_evaluated_at || "-"})` : "Chưa có")}
          ${infoRow("Lý do đánh giá", c.manager_reason)}
          ${infoRow("Trạng thái đề xuất", c.proposal_status)}
          ${infoRow("Lương đề xuất (ký / BH)", c.proposed_signed_salary !== null ? `${fmtMoney(c.proposed_signed_salary)} / ${fmtMoney(c.proposed_insurance_salary)}` : "-")}
          ${infoRow("C&B kiểm tra", c.cb_review_status ? `${c.cb_review_status}${c.cb_review_note ? ` · ${c.cb_review_note}` : ""}` : "-")}
          ${infoRow("Phê duyệt đơn tái ký", c.approval_status ? `${c.approval_status}${c.approved_by_name ? ` bởi ${c.approved_by_name}` : ""}${c.approved_at ? ` (${c.approved_at})` : ""}` : "-")}
          ${infoRow("Ghi chú phê duyệt", c.approval_note)}
          ${infoRow("NV xem xét dự thảo", c.employee_review_status ? `${c.employee_review_status}${c.employee_review_note ? ` · ${c.employee_review_note}` : ""}` : "-")}
        </div>
        ${
          evalItems.length
            ? `<div class="mt-2.5 pt-2 border-t border-surface-variant/60 grid grid-cols-1 md:grid-cols-2 gap-2">
                 ${evalItems
                   .map(
                     ([k, v]) =>
                       `<div class="rounded bg-surface-container-low px-2.5 py-1.5 text-xs"><span class="text-on-surface-variant">${esc(LEGACY_EVALUATION_LABELS[k] || k)}:</span> <span class="text-on-surface">${esc(v)}</span></div>`,
                   )
                   .join("")}
               </div>`
            : ""
        }
      </section>

      <section class="rounded-lg border border-surface-variant bg-surface-container-lowest p-3.5">
        <div class="text-xs font-bold uppercase tracking-wide text-primary mb-2">4. Bản ghi ký hợp đồng</div>
        ${signaturesHtml}
      </section>

      <section class="rounded-lg border border-surface-variant bg-surface-container-lowest p-3.5">
        <div class="text-xs font-bold uppercase tracking-wide text-primary mb-3">5. Toàn bộ quá trình ký đơn &amp; xử lý tái ký (${(d.timeline || []).length} mốc)</div>
        ${timelineHtml}
      </section>
    </div>`;
};

const render = () => {
  const overlay = ensureOverlay();
  const title =
    state.mode === "DETAIL"
      ? "Hồ sơ lưu trữ tái ký hợp đồng"
      : "Lịch sử nhân viên đã tái ký & từ chối";
  const subtitle =
    state.mode === "DETAIL"
      ? "Lưu đầy đủ thông tin hợp đồng cũ, hợp đồng mới, đánh giá, phê duyệt và toàn bộ quá trình ký đơn"
      : "Tra cứu toàn bộ nhân viên đã thực hiện tái ký hoặc từ chối tái ký hợp đồng";

  overlay.innerHTML = `
    <div class="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-surface-container-lowest shadow-2xl">
      <div class="flex shrink-0 items-start justify-between gap-space-md border-b border-outline-variant px-space-lg py-space-md">
        <div class="flex min-w-0 items-start gap-2.5">
          <button type="button" ${state.mode === "DETAIL" ? "data-crh-back" : "data-crh-close"} class="mt-0.5 inline-flex h-8 shrink-0 items-center gap-1 rounded border border-surface-variant bg-surface-container-lowest px-2.5 text-xs font-medium text-on-surface hover:bg-surface-container-low">
            <span class="material-symbols-outlined text-[16px]">arrow_back</span>
            <span>Quay lại</span>
          </button>
          <div class="min-w-0">
            <h2 class="truncate font-headline-md text-headline-md text-on-surface">${esc(title)}</h2>
            <p class="mt-0.5 truncate font-body-sm text-body-sm text-on-surface-variant">${esc(subtitle)}</p>
          </div>
        </div>
        <button type="button" data-crh-close class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high" aria-label="Đóng">
          <span class="material-symbols-outlined">close</span>
        </button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-space-lg py-space-md">
        ${state.mode === "DETAIL" ? renderDetailView() : renderListView()}
      </div>
    </div>`;
};

const loadHistoryList = async () => {
  const seq = ++state.seq;
  state.loading = true;
  state.error = "";
  render();
  try {
    const params = {
      outcome: state.outcome,
      page: state.page,
      limit: state.limit,
    };
    if (state.keyword) params.keyword = state.keyword;
    const res = await api.get("/contract-renewals/history", { params });
    if (seq !== state.seq) return;
    const data = res.data || {};
    state.summary = data.summary || state.summary;
    state.items = Array.isArray(data.items) ? data.items : [];
    state.total = Number(data.pagination?.total || 0);
    state.totalPages = Number(data.pagination?.total_pages || 0);
  } catch (error) {
    if (seq !== state.seq) return;
    state.error =
      error.response?.data?.message || "Không thể tải lịch sử tái ký / từ chối.";
    state.items = [];
  } finally {
    if (seq === state.seq) {
      state.loading = false;
      render();
    }
  }
};

const loadHistoryDetail = async (caseId) => {
  const seq = ++state.seq;
  state.mode = "DETAIL";
  state.detailCaseId = caseId;
  state.detail = null;
  state.detailLoading = true;
  state.detailError = "";
  render();
  try {
    const res = await api.get(
      `/contract-renewals/history/${encodeURIComponent(caseId)}`,
    );
    if (seq !== state.seq) return;
    state.detail = res.data?.data || null;
  } catch (error) {
    if (seq !== state.seq) return;
    state.detailError =
      error.response?.data?.message || "Không thể tải chi tiết hồ sơ tái ký.";
  } finally {
    if (seq === state.seq) {
      state.detailLoading = false;
      render();
    }
  }
};

export const openRenewalHistoryModal = async (initialOutcome = "PROCESSED") => {
  if (!canManageContractRenewals()) return;
  Object.assign(state, {
    mode: "LIST",
    outcome: initialOutcome || "PROCESSED",
    keyword: "",
    page: 1,
    detailCaseId: null,
    detail: null,
    detailError: "",
  });
  ensureOverlay();
  await loadHistoryList();
};
