import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import directorSigningHtml from "../pages/director-signing.html?raw";
import api from "../services/api.js";
import { getCurrentUser, logout } from "../services/auth.service.js";
import { setupShell } from "./home.js";
import {
  createContractSignSession,
  detectPartySignaturePlacement,
  fetchSavedUserSignature,
  getSignPreviewHeaders,
  readSignApiErrorBody,
  saveUserSignatureTemplate,
} from "./components/contract-sign-widget.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const state = {
  user: null,
  activeTab: "contracts",
  keyword: "",
  contracts: [],
  renewals: [],
  lifecycle: [],
  requests: [],
  loading: false,
  signingContract: null,
  revisingContract: null,
  signSession: null,
  signPreviewLoading: false,
  selectedContractIds: new Set(),
  batchContracts: [],
  batchRunning: false,
};

const batchPad = {
  canvas: null,
  ctx: null,
  drawing: false,
  pointerId: null,
  hasInk: false,
  savedSignaturePng: "",
  usingSavedTemplate: false,
};

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const fmtDate = (v) => {
  if (!v) return "—";
  const s = String(v).slice(0, 10);
  const [y, m, d] = s.split("-");
  return y && m && d ? `${d}/${m}/${y}` : esc(v);
};

const fmtDateTime = (v) => {
  if (!v) return "—";
  const str = String(v).replace("T", " ").slice(0, 16);
  const [datePart, timePart] = str.split(" ");
  return timePart ? `${fmtDate(datePart)} ${timePart}` : fmtDate(datePart);
};

const RENEWAL_STAGE_VI = {
  DIRECTOR_REVIEW: "Chờ Giám đốc duyệt",
  DIRECTOR_APPROVAL: "Chờ Giám đốc duyệt",
  PENDING_DIRECTOR: "Chờ Giám đốc duyệt",
  PENDING_APPROVAL: "Chờ phê duyệt",
  DRAFT_DIRECTOR_REVIEW: "Chờ Giám đốc xem bản thảo",
  DIRECTOR_SIGN: "Chờ Giám đốc ký",
  WAITING_DIRECTOR: "Chờ Giám đốc xử lý",
  WAITING_SIGN: "Chờ ký chính thức",
  SUBMITTED: "Đã trình Giám đốc",
  APPROVED: "Đã phê duyệt",
  SIGNED: "Đã ký",
  COMPLETED: "Hoàn tất",
  REJECTED: "Đã từ chối",
};

const APPENDIX_TYPE_VI = {
  SALARY_CHANGE: "Điều chỉnh mức lương",
  POSITION_CHANGE: "Thay đổi chức danh / vị trí",
  DEPARTMENT_CHANGE: "Điều chuyển phòng ban",
  OTHER: "Phụ lục điều chỉnh khác",
};

const TERMINATION_TYPE_VI = {
  RESIGNATION: "Nhân viên xin nghỉ việc",
  EXPIRED_NO_RENEW: "Hết hạn hợp đồng (không tái ký)",
  MUTUAL_AGREEMENT: "Thỏa thuận chấm dứt hợp đồng",
  DISMISSAL: "Sa thải / Kỷ luật lao động",
};

const REQUEST_TYPE_VI = {
  LEAVE: "Đơn xin nghỉ phép",
  ANNUAL_LEAVE: "Đơn nghỉ phép năm",
  UNPAID_LEAVE: "Đơn nghỉ không lương",
  SICK_LEAVE: "Đơn nghỉ ốm",
  MATERNITY_LEAVE: "Đơn nghỉ thai sản",
  RESIGNATION: "Đơn xin thôi việc",
  TEMPORARY_LEAVE: "Đơn tạm hoãn / nghỉ tạm thời",
  OVERTIME: "Đề xuất làm thêm giờ (OT)",
  LATE_EXPLANATION: "Giải trình đi muộn / về sớm",
  BUSINESS_TRIP: "Đề xuất đi công tác",
  WFH: "Đề xuất làm việc từ xa",
  SALARY_ADVANCE: "Đề xuất tạm ứng lương",
  EQUIPMENT: "Đề xuất cấp phát thiết bị",
  OTHER: "Đề xuất / Yêu cầu khác",
};

const REQUEST_STATUS_VI = {
  PENDING: "Chờ xử lý",
  PENDING_APPROVAL: "Chờ phê duyệt",
  PENDING_DIRECTOR: "Chờ Giám đốc duyệt",
  WAITING_DIRECTOR: "Chờ Giám đốc duyệt",
  HR_VERIFIED: "HR đã kiểm tra · Chờ Giám đốc",
  APPROVED: "Đã phê duyệt",
  REJECTED: "Đã từ chối",
  CANCELLED: "Đã hủy",
};

const translateLabel = (map, raw, fallback = "Chờ xử lý") => {
  const key = String(raw || "").trim().toUpperCase();
  if (!key) return fallback;
  return map[key] || String(raw);
};

const fmtMoney = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return "—";
  return `${n.toLocaleString("vi-VN")} ₫`;
};

const notify = (msg, tone = "info") => {
  if (typeof window.showToast === "function") {
    window.showToast(msg, tone);
  }
};

const showModal = (id) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove("hidden");
  el.classList.add("flex");
};

const hideModal = (id) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add("hidden");
  el.classList.remove("flex");
};

const ensureMounted = () => {
  const main = document.querySelector("main");
  if (!main) return;
  const doc = new DOMParser().parseFromString(directorSigningHtml, "text/html");
  main.innerHTML = doc.body.innerHTML;
};

const getSignSession = () => {
  if (state.signSession) return state.signSession;
  state.signSession = createContractSignSession({
    party: "A",
    ids: {
      modal: "modal-director-sign",
      viewport: "dirSignPreviewViewport",
      pdfCanvas: "dirSignPdfCanvas",
      placementBox: "dirSignPlacement",
      placementImg: "dirSignPlacementImg",
      placementHandle: "dirSignPlacementHandle",
      pageInfo: "dirSignPageInfo",
      zoomInfo: "dirSignZoomInfo",
      signatureCanvas: "dirSignatureCanvas",
      modeBadge: "dirSignModeBadge",
      modeHint: "dirSignModeHint",
      useSavedBtn: "btnDirUseSavedSig",
      saveTemplateWrap: "dirSaveSigTemplateWrap",
    },
    onToast: (msg, tone) => notify(msg, tone),
  });
  return state.signSession;
};

const setSignConfirmLoading = (loading, label = "") => {
  state.signPreviewLoading = Boolean(loading);
  const btn = document.getElementById("btnConfirmDirSign");
  if (!btn) return;
  btn.disabled = Boolean(loading);
  btn.classList.toggle("opacity-60", Boolean(loading));
  btn.innerHTML = loading
    ? `<span class="material-symbols-outlined text-[18px] animate-spin">progress_activity</span><span>${esc(label || "Đang tải PDF...")}</span>`
    : `<span class="material-symbols-outlined text-[18px]">draw</span><span>Xác nhận duyệt &amp; ký</span>`;
};

const renderSignErrors = (errors = [], { allowRetry = false } = {}) => {
  const container = document.getElementById("dirSignErrors");
  if (!container) return;
  if (!errors.length) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return;
  }
  container.classList.remove("hidden");
  container.innerHTML = `
    <div class="flex items-start justify-between gap-3 flex-wrap">
      <ul class="list-disc pl-5 space-y-0.5 font-body-sm text-body-sm text-error">
        ${errors.map((e) => `<li>${esc(e)}</li>`).join("")}
      </ul>
      ${
        allowRetry
          ? `<button type="button" data-dir-retry-preview class="h-8 px-3 rounded bg-error text-on-error hover:opacity-90 font-label-sm text-label-sm inline-flex items-center gap-1 shrink-0">
              <span class="material-symbols-outlined text-[15px]">refresh</span>
              <span>Tải lại PDF</span>
            </button>`
          : ""
      }
    </div>`;
  container.querySelector("[data-dir-retry-preview]")?.addEventListener("click", () => {
    reloadDirectorSignPreview();
  });
};

const reloadDirectorSignPreview = async () => {
  const contract = state.signingContract;
  if (!contract) return;
  renderSignErrors([]);
  setSignConfirmLoading(true, "Đang tải PDF...");
  try {
    const session = getSignSession();
    await session.loadPreview(`/contracts/${contract.id}/sign-preview`);
    if (session.pad.applied) {
      await session.snapToPartyAnchor({ scroll: true });
    }
  } catch (error) {
    if (error?.code === "PREVIEW_LOAD_CANCELLED") return;
    renderSignErrors(
      [error?.userMessage || error?.response?.data?.message || "Không thể tải bản xem trước PDF. Vui lòng thử lại."],
      { allowRetry: true },
    );
  } finally {
    setSignConfirmLoading(false);
  }
};

const openDirectorSignModal = async (contractId) => {
  const contract = state.contracts.find((c) => Number(c.id) === Number(contractId));
  if (!contract) return;
  state.signingContract = contract;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setText("dirSignCode", contract.contract_code || "—");
  setText(
    "dirSignEmployee",
    `${contract.full_name || "—"}${contract.employee_code ? ` (${contract.employee_code})` : ""}`,
  );
  setText(
    "dirSignMeta",
    `${contract.contract_type || "Hợp đồng"}${contract.department_name ? ` · ${contract.department_name}` : ""}`,
  );

  const confirmInput = document.getElementById("dirConfirmSignCheck");
  if (confirmInput) confirmInput.checked = false;
  const saveTplCheck = document.getElementById("dirSaveSigTemplateCheck");
  if (saveTplCheck) saveTplCheck.checked = false;
  const txRef = document.getElementById("dirSignTransactionRef");
  if (txRef) txRef.value = "";
  renderSignErrors([]);

  showModal("modal-director-sign");
  setSignConfirmLoading(true, "Đang tải PDF...");

  const session = getSignSession();
  try {
    await session.prepareModalOpen({
      previewEndpoint: `/contracts/${contract.id}/sign-preview`,
      savedSignaturePngPromise: fetchSavedUserSignature(),
      onError: (body, error) => {
        const apiErrors = Array.isArray(body?.errors) ? body.errors : [];
        renderSignErrors(
          apiErrors.length
            ? apiErrors
            : [body?.message || error?.userMessage || "Không thể tải bản xem trước PDF hợp đồng để ký."],
          { allowRetry: true },
        );
      },
    });
  } finally {
    setSignConfirmLoading(false);
  }
};

const closeDirectorSignModal = () => {
  getSignSession().resetPreview();
  state.signingContract = null;
  hideModal("modal-director-sign");
};

const confirmDirectorSign = async () => {
  const contract = state.signingContract;
  if (!contract) return;
  if (state.signPreviewLoading) {
    renderSignErrors(["Bản xem trước PDF đang được tải, vui lòng đợi trong giây lát."]);
    return;
  }

  const session = getSignSession();
  if (session.pad.hasInk && !session.pad.applied) {
    await session.applyDrawnSignature();
  }

  const confirmInput = document.getElementById("dirConfirmSignCheck");
  const signatureData = session.getSignatureData();
  const placement = session.getPlacementPayload();
  const previewReady = Boolean(
    session.preview.sourceHash &&
    session.preview.previewToken &&
    session.preview.renderComplete &&
    placement,
  );

  const errors = [];
  if (!previewReady) {
    errors.push('Bản xem trước PDF chưa sẵn sàng để ký. Vui lòng bấm "Tải lại PDF" rồi thử lại.');
  }
  if (!signatureData) errors.push("Vui lòng ký vào khung chữ ký trước khi xác nhận.");
  if (!confirmInput?.checked) {
    errors.push("Vui lòng tích chọn xác nhận phê duyệt và ký hợp đồng.");
  }
  if (errors.length) {
    renderSignErrors(errors, { allowRetry: !previewReady });
    return;
  }

  setSignConfirmLoading(true, "Đang ký...");
  renderSignErrors([]);

  try {
    const saveTplCheck = document.getElementById("dirSaveSigTemplateCheck");
    if (saveTplCheck?.checked && !session.pad.usingSavedTemplate && signatureData) {
      await saveUserSignatureTemplate(signatureData);
    }

    const body = {
      confirm: true,
      signatureData,
      signaturePlacement: placement,
      previewHash: session.preview.sourceHash,
      previewToken: session.preview.previewToken,
      transactionRef: document.getElementById("dirSignTransactionRef")?.value.trim() || "",
    };
    if (session.preview.previewPath) body.previewPath = session.preview.previewPath;

    const res = await api.post(`/contracts/${contract.id}/sign`, body);
    notify(res.data?.message || "Đã phê duyệt và ký chính thức hợp đồng", "success");
    closeDirectorSignModal();
    await loadAllQueues();
  } catch (error) {
    const apiErrors = error?.response?.data?.errors || [];
    const msg = error?.response?.data?.message || "Không thể ký hợp đồng. Vui lòng thử lại.";
    renderSignErrors(apiErrors.length ? apiErrors : [msg]);
    notify(msg, "error");
  } finally {
    setSignConfirmLoading(false);
  }
};

const openDirectorRevisionModal = (contractId) => {
  const contract = state.contracts.find((c) => Number(c.id) === Number(contractId));
  if (!contract) return;
  state.revisingContract = contract;
  const sub = document.getElementById("dirRevSubtitle");
  if (sub) {
    sub.textContent = `${contract.contract_code || "—"} · ${contract.full_name || "—"}`;
  }
  const r = document.getElementById("dirRevReason");
  const c = document.getElementById("dirRevContent");
  const err = document.getElementById("dirRevErrors");
  if (r) r.value = "";
  if (c) c.value = "";
  if (err) {
    err.classList.add("hidden");
    err.textContent = "";
  }
  showModal("modal-director-revision");
};

const closeDirectorRevisionModal = () => {
  state.revisingContract = null;
  hideModal("modal-director-revision");
};

const confirmDirectorRevision = async () => {
  const contract = state.revisingContract;
  if (!contract) return;
  const rejectionReason = document.getElementById("dirRevReason")?.value.trim() || "";
  const revisionRequest = document.getElementById("dirRevContent")?.value.trim() || "";
  const err = document.getElementById("dirRevErrors");
  if (!rejectionReason || !revisionRequest) {
    if (err) {
      err.textContent = "Vui lòng nhập đầy đủ lý do và nội dung cần HR chỉnh sửa.";
      err.classList.remove("hidden");
    }
    return;
  }

  const btn = document.getElementById("btnConfirmDirRev");
  if (btn) btn.disabled = true;
  try {
    const res = await api.post(`/contracts/${contract.id}/request-signing-revision`, {
      rejectionReason,
      revisionRequest,
    });
    notify(res.data?.message || "Đã gửi yêu cầu chỉnh sửa cho HR", "success");
    closeDirectorRevisionModal();
    await loadAllQueues();
  } catch (error) {
    const msg = error?.response?.data?.message || "Không thể gửi yêu cầu chỉnh sửa.";
    if (err) {
      err.textContent = msg;
      err.classList.remove("hidden");
    }
    notify(msg, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
};

const matchesKeyword = (haystack) => {
  const kw = state.keyword.trim().toLowerCase();
  if (!kw) return true;
  return String(haystack || "").toLowerCase().includes(kw);
};

const renderCounts = () => {
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  set("dirCountContracts", state.contracts.length);
  set("dirTabBadgeContracts", state.contracts.length);
  set("dirCountRenewals", state.renewals.length);
  set("dirTabBadgeRenewals", state.renewals.length);
  set("dirCountLifecycle", state.lifecycle.length);
  set("dirTabBadgeLifecycle", state.lifecycle.length);
  set("dirCountRequests", state.requests.length);
  set("dirTabBadgeRequests", state.requests.length);
  updateBatchSignButtonUI();
};

const updateBatchSignButtonUI = () => {
  const btn = document.getElementById("btnDirectorBatchSign");
  const label = document.getElementById("btnDirectorBatchSignLabel");
  if (!btn || !label) return;
  const total = state.contracts.length;
  const selected = [...state.selectedContractIds].filter((id) =>
    state.contracts.some((c) => Number(c.id) === Number(id)),
  ).length;
  btn.disabled = total === 0;
  btn.classList.toggle("opacity-50", total === 0);
  btn.classList.toggle("cursor-not-allowed", total === 0);
  if (selected > 0) {
    label.textContent = `Ký hàng loạt (${selected})`;
  } else if (total > 0) {
    label.textContent = `Ký hàng loạt (${total})`;
  } else {
    label.textContent = "Ký hàng loạt";
  }
};

const renderContractsTab = () => {
  const container = document.getElementById("dirContractsContent");
  if (!container) return;

  const list = state.contracts.filter((c) =>
    matchesKeyword(`${c.contract_code} ${c.full_name} ${c.employee_code} ${c.department_name} ${c.contract_type}`),
  );

  if (!list.length) {
    container.innerHTML = `
      <div class="py-12 text-center">
        <span class="material-symbols-outlined text-[42px] text-on-surface-variant/40">task_alt</span>
        <p class="mt-2 font-label-lg text-label-lg text-on-surface font-semibold">Không có hợp đồng nào đang chờ Giám đốc ký</p>
        <p class="mt-1 font-body-sm text-body-sm text-on-surface-variant">Khi HR trình hợp đồng đã có chữ ký nhân viên lên, hồ sơ sẽ xuất hiện tại đây.</p>
      </div>`;
    return;
  }

  const allSelected =
    list.length > 0 && list.every((c) => state.selectedContractIds.has(Number(c.id)));

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-left border-collapse text-sm">
        <thead>
          <tr class="border-b border-surface-variant text-xs font-semibold uppercase text-on-surface-variant">
            <th class="py-2.5 px-2 w-8">
              <input id="dirSelectAllContracts" type="checkbox" class="w-4 h-4 accent-primary cursor-pointer" ${allSelected ? "checked" : ""} title="Chọn tất cả" />
            </th>
            <th class="py-2.5 px-2">Mã hợp đồng</th>
            <th class="py-2.5 px-2">Nhân viên</th>
            <th class="py-2.5 px-2">Loại HĐ &amp; Thời hạn</th>
            <th class="py-2.5 px-2">Mức lương</th>
            <th class="py-2.5 px-2">Trạng thái</th>
            <th class="py-2.5 px-2 text-right">Thao tác Giám đốc</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-surface-variant/60 text-body-sm">
          ${list
            .map(
              (c) => `
            <tr class="hover:bg-surface-container-low/60 transition-colors">
              <td class="py-2.5 px-2">
                <input type="checkbox" data-dir-select-id="${c.id}" class="w-4 h-4 accent-primary cursor-pointer" ${state.selectedContractIds.has(Number(c.id)) ? "checked" : ""} />
              </td>
              <td class="py-2.5 px-2 font-semibold text-primary whitespace-nowrap">${esc(c.contract_code || `#${c.id}`)}</td>
              <td class="py-2.5 px-2 max-w-[190px]">
                <div class="font-semibold text-on-surface truncate" title="${esc(c.full_name || "—")}">${esc(c.full_name || "—")}</div>
                <div class="text-xs text-on-surface-variant truncate" title="${esc(c.employee_code || "—")}${c.department_name ? ` · ${esc(c.department_name)}` : ""}">${esc(c.employee_code || "—")}${c.department_name ? ` · ${esc(c.department_name)}` : ""}</div>
              </td>
              <td class="py-2.5 px-2 max-w-[200px]">
                <div class="font-medium text-on-surface truncate" title="${esc(c.contract_type || "—")}">${esc(c.contract_type || "—")}</div>
                <div class="text-xs text-on-surface-variant whitespace-nowrap">${fmtDate(c.start_date)} → ${c.end_date ? fmtDate(c.end_date) : "Không xác định"}</div>
              </td>
              <td class="py-2.5 px-2 font-medium whitespace-nowrap">${fmtMoney(c.signed_salary)}</td>
              <td class="py-2.5 px-2 whitespace-nowrap">
                <span class="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-700">
                  <span class="w-1.5 h-1.5 rounded-full bg-sky-500"></span>
                  Chờ GĐ ký
                </span>
              </td>
              <td class="py-2.5 px-2 text-right">
                <div class="inline-flex flex-wrap items-center gap-1.5 justify-end">
                  <button
                    type="button"
                    data-dir-sign-id="${c.id}"
                    class="h-8 px-2.5 rounded-lg bg-emerald-700 text-on-primary hover:bg-emerald-800 font-label-sm text-label-sm inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <span class="material-symbols-outlined text-[16px]">draw</span>
                    <span>Ký &amp; Phê duyệt</span>
                  </button>
                  <button
                    type="button"
                    data-dir-rev-id="${c.id}"
                    class="h-8 px-2 rounded-lg border border-error/40 text-error hover:bg-error/10 font-label-sm text-label-sm inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <span class="material-symbols-outlined text-[15px]">edit_document</span>
                    <span>Yêu cầu sửa</span>
                  </button>
                  <a
                    href="#/hop-dong/cho-ky?contractId=${c.id}"
                    class="h-8 px-2 rounded-lg bg-surface-container text-on-surface hover:bg-surface-container-high font-label-sm text-label-sm inline-flex items-center gap-1"
                    title="Xem chi tiết hồ sơ hợp đồng"
                  >
                    <span class="material-symbols-outlined text-[15px]">visibility</span>
                  </a>
                </div>
              </td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;

  container.querySelector("#dirSelectAllContracts")?.addEventListener("change", (e) => {
    const checked = Boolean(e.target.checked);
    list.forEach((c) => {
      if (checked) state.selectedContractIds.add(Number(c.id));
      else state.selectedContractIds.delete(Number(c.id));
    });
    renderContractsTab();
    updateBatchSignButtonUI();
  });

  container.querySelectorAll("[data-dir-select-id]").forEach((cb) => {
    cb.addEventListener("change", (e) => {
      const id = Number(cb.dataset.dirSelectId);
      if (e.target.checked) state.selectedContractIds.add(id);
      else state.selectedContractIds.delete(id);
      const selectAll = container.querySelector("#dirSelectAllContracts");
      if (selectAll) {
        selectAll.checked =
          list.length > 0 && list.every((c) => state.selectedContractIds.has(Number(c.id)));
      }
      updateBatchSignButtonUI();
    });
  });

  container.querySelectorAll("[data-dir-sign-id]").forEach((btn) => {
    btn.addEventListener("click", () => openDirectorSignModal(btn.dataset.dirSignId));
  });
  container.querySelectorAll("[data-dir-rev-id]").forEach((btn) => {
    btn.addEventListener("click", () => openDirectorRevisionModal(btn.dataset.dirRevId));
  });
};

const renderRenewalsTab = () => {
  const container = document.getElementById("dirRenewalsContent");
  if (!container) return;

  const list = state.renewals.filter((r) =>
    matchesKeyword(`${r.case_code} ${r.employee_name || r.full_name} ${r.employee_code} ${r.department_name} ${r.current_stage}`),
  );

  if (!list.length) {
    container.innerHTML = `
      <div class="py-12 text-center">
        <span class="material-symbols-outlined text-[42px] text-on-surface-variant/40">autorenew</span>
        <p class="mt-2 font-label-lg text-label-lg text-on-surface font-semibold">Không có đề xuất tái ký nào đang chờ Giám đốc</p>
        <p class="mt-1 font-body-sm text-body-sm text-on-surface-variant">Các đề xuất tái ký hợp đồng gửi từ HR / Quản lý sẽ xuất hiện tại đây.</p>
      </div>`;
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-left border-collapse">
        <thead>
          <tr class="border-b border-surface-variant text-xs font-semibold uppercase text-on-surface-variant">
            <th class="py-3 px-3">Mã hồ sơ</th>
            <th class="py-3 px-3">Nhân viên</th>
            <th class="py-3 px-3">Đề xuất / Đánh giá</th>
            <th class="py-3 px-3">Giai đoạn</th>
            <th class="py-3 px-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-surface-variant/60 text-body-sm">
          ${list
            .map(
              (r) => `
            <tr class="hover:bg-surface-container-low/60 transition-colors">
              <td class="py-3 px-3 font-semibold text-primary whitespace-nowrap">${esc(r.case_code || `#${r.case_id || r.id}`)}</td>
              <td class="py-3 px-3">
                <div class="font-semibold text-on-surface">${esc(r.employee_name || r.full_name || "—")}</div>
                <div class="text-xs text-on-surface-variant">${esc(r.employee_code || "—")}${r.department_name ? ` · ${esc(r.department_name)}` : ""}</div>
              </td>
              <td class="py-3 px-3">
                <div class="font-medium text-on-surface">${esc(r.manager_recommendation || r.proposed_contract_type || "Đề xuất tái ký")}</div>
                ${r.proposed_salary ? `<div class="text-xs text-on-surface-variant">Lương đề xuất: ${fmtMoney(r.proposed_salary)}</div>` : ""}
              </td>
              <td class="py-3 px-3 whitespace-nowrap">
                <span class="inline-flex items-center rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-700">
                  ${esc(r.status_label || translateLabel(RENEWAL_STAGE_VI, r.current_stage || r.status, "Chờ xử lý"))}
                </span>
              </td>
              <td class="py-3 px-3 text-right whitespace-nowrap">
                <a
                  href="#/hop-dong/tai-ky"
                  class="h-8 px-3 rounded-lg bg-primary text-on-primary hover:opacity-90 font-label-sm text-label-sm inline-flex items-center gap-1"
                >
                  <span class="material-symbols-outlined text-[15px]">open_in_new</span>
                  <span>Xem &amp; xử lý</span>
                </a>
              </td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
};

const renderLifecycleTab = () => {
  const container = document.getElementById("dirLifecycleContent");
  if (!container) return;

  const list = state.lifecycle.filter((item) =>
    matchesKeyword(`${item.code} ${item.employee_name} ${item.employee_code} ${item.kindLabel} ${item.title}`),
  );

  if (!list.length) {
    container.innerHTML = `
      <div class="py-12 text-center">
        <span class="material-symbols-outlined text-[42px] text-on-surface-variant/40">post_add</span>
        <p class="mt-2 font-label-lg text-label-lg text-on-surface font-semibold">Không có phụ lục hoặc hồ sơ chấm dứt nào chờ duyệt/ký</p>
      </div>`;
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-left border-collapse">
        <thead>
          <tr class="border-b border-surface-variant text-xs font-semibold uppercase text-on-surface-variant">
            <th class="py-3 px-3">Loại</th>
            <th class="py-3 px-3">Mã / Nội dung</th>
            <th class="py-3 px-3">Nhân viên</th>
            <th class="py-3 px-3">Ngày hiệu lực</th>
            <th class="py-3 px-3">Trạng thái</th>
            <th class="py-3 px-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-surface-variant/60 text-body-sm">
          ${list
            .map(
              (item) => `
            <tr class="hover:bg-surface-container-low/60 transition-colors">
              <td class="py-3 px-3 whitespace-nowrap">
                <span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${item.kind === "appendix" ? "bg-indigo-50 text-indigo-700" : "bg-amber-50 text-amber-800"}">
                  ${esc(item.kindLabel)}
                </span>
              </td>
              <td class="py-3 px-3">
                <div class="font-semibold text-on-surface">${esc(item.code || "—")}</div>
                <div class="text-xs text-on-surface-variant">${esc(item.title || "—")}</div>
              </td>
              <td class="py-3 px-3">
                <div class="font-medium text-on-surface">${esc(item.employee_name || "—")}</div>
                <div class="text-xs text-on-surface-variant">${esc(item.employee_code || "—")}</div>
              </td>
              <td class="py-3 px-3 whitespace-nowrap">${fmtDate(item.effectiveDate)}</td>
              <td class="py-3 px-3 whitespace-nowrap">
                <span class="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                  ${esc(item.statusLabel)}
                </span>
              </td>
              <td class="py-3 px-3 text-right whitespace-nowrap">
                <a
                  href="${item.href}"
                  class="h-8 px-3 rounded-lg bg-primary text-on-primary hover:opacity-90 font-label-sm text-label-sm inline-flex items-center gap-1"
                >
                  <span class="material-symbols-outlined text-[15px]">open_in_new</span>
                  <span>Mở xử lý</span>
                </a>
              </td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
};

const renderRequestsTab = () => {
  const container = document.getElementById("dirRequestsContent");
  if (!container) return;

  const list = state.requests.filter((r) =>
    matchesKeyword(`${r.request_code} ${r.employee_name || r.full_name} ${r.employee_code} ${r.request_type} ${r.title} ${r.reason}`),
  );

  if (!list.length) {
    container.innerHTML = `
      <div class="py-12 text-center">
        <span class="material-symbols-outlined text-[42px] text-on-surface-variant/40">inbox</span>
        <p class="mt-2 font-label-lg text-label-lg text-on-surface font-semibold">Không có đơn từ hay yêu cầu nào đang chờ Giám đốc</p>
      </div>`;
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-left border-collapse">
        <thead>
          <tr class="border-b border-surface-variant text-xs font-semibold uppercase text-on-surface-variant">
            <th class="py-3 px-3">Mã đơn</th>
            <th class="py-3 px-3">Người gửi</th>
            <th class="py-3 px-3">Loại yêu cầu / Lý do</th>
            <th class="py-3 px-3">Ngày gửi</th>
            <th class="py-3 px-3">Trạng thái</th>
            <th class="py-3 px-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-surface-variant/60 text-body-sm">
          ${list
            .map(
              (r) => `
            <tr class="hover:bg-surface-container-low/60 transition-colors">
              <td class="py-3 px-3 font-semibold text-primary whitespace-nowrap">${esc(r.request_code || `#${r.id}`)}</td>
              <td class="py-3 px-3">
                <div class="font-semibold text-on-surface">${esc(r.employee_name || r.full_name || "—")}</div>
                <div class="text-xs text-on-surface-variant">${esc(r.employee_code || "—")}${r.department_name ? ` · ${esc(r.department_name)}` : ""}</div>
              </td>
              <td class="py-3 px-3 max-w-md">
                <div class="font-medium text-on-surface">${esc(r.request_type_label || translateLabel(REQUEST_TYPE_VI, r.request_type, r.title || "Đề xuất"))}</div>
                <div class="text-xs text-on-surface-variant truncate">${esc(r.reason || r.description || "—")}</div>
              </td>
              <td class="py-3 px-3 whitespace-nowrap">${fmtDateTime(r.submitted_at || r.created_at)}</td>
              <td class="py-3 px-3 whitespace-nowrap">
                <span class="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                  ${esc(r.status_label || translateLabel(REQUEST_STATUS_VI, r.status, "Chờ duyệt"))}
                </span>
              </td>
              <td class="py-3 px-3 text-right whitespace-nowrap">
                <a
                  href="#/don-tu/${r.id}"
                  class="h-8 px-3 rounded-lg bg-primary text-on-primary hover:opacity-90 font-label-sm text-label-sm inline-flex items-center gap-1"
                >
                  <span class="material-symbols-outlined text-[15px]">visibility</span>
                  <span>Xem &amp; duyệt</span>
                </a>
              </td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
};

const renderActiveTab = () => {
  document.querySelectorAll(".dir-tab-btn").forEach((btn) => {
    const active = btn.dataset.dirTab === state.activeTab;
    btn.classList.toggle("border-primary-container", active);
    btn.classList.toggle("border-transparent", !active);
    btn.classList.toggle("text-primary", active);
    btn.classList.toggle("text-on-surface-variant", !active);
    btn.classList.toggle("font-semibold", active);
  });

  document.querySelectorAll(".dir-kpi-card").forEach((card) => {
    const active = card.dataset.dirTab === state.activeTab;
    card.classList.toggle("ring-2", active);
    card.classList.toggle("ring-primary/50", active);
  });

  const panelMap = {
    contracts: "dirPanelContracts",
    renewals: "dirPanelRenewals",
    lifecycle: "dirPanelLifecycle",
    requests: "dirPanelRequests",
  };
  Object.entries(panelMap).forEach(([key, id]) => {
    document.getElementById(id)?.classList.toggle("hidden", key !== state.activeTab);
  });

  renderCounts();
  renderContractsTab();
  renderRenewalsTab();
  renderLifecycleTab();
  renderRequestsTab();
};

const loadAllQueues = async () => {
  state.loading = true;
  const [contractsRes, renewalsRes, appendicesRes, terminationsRes, requestsRes] =
    await Promise.allSettled([
      api.get("/contracts", { params: { status: "PENDING_SIGN" } }),
      api.get("/contract-renewals/proposals"),
      api.get("/contract-appendices"),
      api.get("/contract-terminations"),
      api.get("/employee-requests", { params: { scope: "approval" } }),
    ]);

  if (contractsRes.status === "fulfilled") {
    const payload = contractsRes.value?.data || {};
    state.contracts = Array.isArray(payload.contracts)
      ? payload.contracts
      : Array.isArray(payload.data)
        ? payload.data
        : [];
  } else {
    state.contracts = [];
  }

  if (renewalsRes.status === "fulfilled") {
    const raw = renewalsRes.value?.data?.data || renewalsRes.value?.data?.proposals || [];
    state.renewals = (Array.isArray(raw) ? raw : []).filter((r) => {
      const stage = String(r.current_stage || r.status || r.approval_status || "").toUpperCase();
      return (
        stage.includes("DIRECTOR") ||
        stage.includes("PENDING_APPROVAL") ||
        stage.includes("SUBMITTED") ||
        stage.includes("SIGN")
      );
    });
  } else {
    state.renewals = [];
  }

  const lifecycleItems = [];
  if (appendicesRes.status === "fulfilled") {
    const raw = appendicesRes.value?.data?.data || appendicesRes.value?.data?.appendices || [];
    (Array.isArray(raw) ? raw : [])
      .filter((a) => ["PENDING_APPROVAL", "APPROVED"].includes(String(a.status || "").toUpperCase()))
      .forEach((a) => {
        lifecycleItems.push({
          kind: "appendix",
          kindLabel: "Phụ lục HĐ",
          code: a.appendix_code || `PL-${a.id}`,
          title: a.summary || translateLabel(APPENDIX_TYPE_VI, a.appendix_type, "Phụ lục hợp đồng"),
          employee_name: a.employee_name || a.full_name,
          employee_code: a.employee_code,
          effectiveDate: a.effective_date,
          statusLabel: String(a.status).toUpperCase() === "APPROVED" ? "Chờ ký" : "Chờ duyệt",
          href: "#/phu-luc-hop-dong",
        });
      });
  }
  if (terminationsRes.status === "fulfilled") {
    const raw = terminationsRes.value?.data?.data || terminationsRes.value?.data?.terminations || [];
    (Array.isArray(raw) ? raw : [])
      .filter((t) => ["PENDING_APPROVAL", "READY_TO_SIGN"].includes(String(t.status || "").toUpperCase()))
      .forEach((t) => {
        lifecycleItems.push({
          kind: "termination",
          kindLabel: "Chấm dứt HĐ",
          code: t.termination_code || `CD-${t.id}`,
          title: t.reason || translateLabel(TERMINATION_TYPE_VI, t.termination_type, "Đề xuất chấm dứt hợp đồng"),
          employee_name: t.employee_name || t.full_name,
          employee_code: t.employee_code,
          effectiveDate: t.termination_date || t.effective_date,
          statusLabel: String(t.status).toUpperCase() === "READY_TO_SIGN" ? "Sẵn sàng ký" : "Chờ duyệt",
          href: "#/cham-dut-hop-dong",
        });
      });
  }
  state.lifecycle = lifecycleItems;

  if (requestsRes.status === "fulfilled") {
    const raw =
      requestsRes.value?.data?.data ||
      requestsRes.value?.data?.requests ||
      requestsRes.value?.data?.items ||
      [];
    state.requests = (Array.isArray(raw) ? raw : []).filter((r) => {
      const st = String(r.status || "").toUpperCase();
      return (
        st.includes("DIRECTOR") ||
        st === "PENDING_APPROVAL" ||
        st === "HR_VERIFIED" ||
        st === "WAITING_DIRECTOR"
      );
    });
  } else {
    state.requests = [];
  }

  state.loading = false;
  renderActiveTab();
};

// ======================== BATCH AUTO-SIGN ========================
const resizeBatchPad = () => {
  const canvas = document.getElementById("dirBatchSignatureCanvas");
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const rect = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(300, Math.floor((rect.width || 480) * ratio));
  const height = Math.max(144, Math.floor((rect.height || 144) * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#111827";
  ctx.clearRect(0, 0, rect.width || 480, rect.height || 144);
  batchPad.canvas = canvas;
  batchPad.ctx = ctx;
  batchPad.hasInk = false;
};

const drawImageOnBatchPad = (dataUrl) =>
  new Promise((resolve) => {
    resizeBatchPad();
    const canvas = batchPad.canvas || document.getElementById("dirBatchSignatureCanvas");
    const ctx = batchPad.ctx;
    if (!canvas || !ctx || !dataUrl) return resolve(false);
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(300, rect.width || 480);
    const cssH = Math.max(144, rect.height || 144);
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, cssW, cssH);
      const padPx = 12;
      const maxW = Math.max(40, cssW - padPx * 2);
      const maxH = Math.max(40, cssH - padPx * 2);
      const scale = Math.min(maxW / (img.naturalWidth || maxW), maxH / (img.naturalHeight || maxH));
      const drawW = (img.naturalWidth || maxW) * scale;
      const drawH = (img.naturalHeight || maxH) * scale;
      ctx.drawImage(img, (cssW - drawW) / 2, (cssH - drawH) / 2, drawW, drawH);
      batchPad.hasInk = true;
      resolve(true);
    };
    img.onerror = () => resolve(false);
    img.src = dataUrl;
  });

const updateBatchSigBadge = (mode = "empty") => {
  const badge = document.getElementById("dirBatchSigBadge");
  const useSavedBtn = document.getElementById("btnDirBatchUseSaved");
  const saveWrap = document.getElementById("dirBatchSaveTplWrap");
  if (useSavedBtn) {
    useSavedBtn.classList.toggle("hidden", !batchPad.savedSignaturePng);
  }
  if (saveWrap) {
    saveWrap.classList.toggle("hidden", mode === "saved");
  }
  if (!badge) return;
  if (mode === "saved") {
    badge.className =
      "inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-emerald-800";
    badge.textContent = "Đang dùng chữ ký mẫu";
  } else if (mode === "drawn") {
    badge.className =
      "inline-flex items-center rounded-full bg-sky-100 px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-sky-800";
    badge.textContent = "Đã ký tay";
  } else {
    badge.className =
      "inline-flex items-center rounded-full bg-surface-container-high px-2.5 py-0.5 font-label-sm text-label-sm text-on-surface-variant";
    badge.textContent = batchPad.savedSignaturePng ? "Có chữ ký mẫu" : "Chưa có chữ ký";
  }
};

const initBatchPadEvents = () => {
  const canvas = document.getElementById("dirBatchSignatureCanvas");
  if (!canvas || canvas.dataset.batchBound) return;
  canvas.dataset.batchBound = "1";
  const getPt = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvas.addEventListener("pointerdown", (e) => {
    if (state.batchRunning) return;
    if (!batchPad.ctx) resizeBatchPad();
    if (batchPad.usingSavedTemplate) {
      batchPad.usingSavedTemplate = false;
      resizeBatchPad();
    }
    batchPad.drawing = true;
    batchPad.pointerId = e.pointerId;
    canvas.setPointerCapture?.(e.pointerId);
    const pt = getPt(e);
    batchPad.ctx.beginPath();
    batchPad.ctx.moveTo(pt.x, pt.y);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!batchPad.drawing || e.pointerId !== batchPad.pointerId) return;
    const pt = getPt(e);
    batchPad.ctx.lineTo(pt.x, pt.y);
    batchPad.ctx.stroke();
    batchPad.hasInk = true;
    batchPad.usingSavedTemplate = false;
  });
  const stop = (e) => {
    if (e?.pointerId != null && e.pointerId !== batchPad.pointerId) return;
    if (!batchPad.drawing) return;
    batchPad.drawing = false;
    batchPad.pointerId = null;
    if (batchPad.hasInk) updateBatchSigBadge("drawn");
  };
  canvas.addEventListener("pointerup", stop);
  canvas.addEventListener("pointercancel", stop);
  canvas.addEventListener("pointerleave", stop);
};

const clearBatchPad = () => {
  batchPad.usingSavedTemplate = false;
  batchPad.hasInk = false;
  resizeBatchPad();
  updateBatchSigBadge("empty");
};

const getBatchSignatureData = () => {
  if (batchPad.usingSavedTemplate && batchPad.savedSignaturePng) {
    return batchPad.savedSignaturePng;
  }
  const canvas = batchPad.canvas || document.getElementById("dirBatchSignatureCanvas");
  if (!canvas || !batchPad.hasInk) return "";
  return canvas.toDataURL("image/png");
};

const openDirectorBatchSignModal = async () => {
  if (!state.contracts.length) {
    notify("Không có hợp đồng nào đang chờ Giám đốc ký.", "info");
    return;
  }
  const selected = state.contracts.filter((c) =>
    state.selectedContractIds.has(Number(c.id)),
  );
  state.batchContracts = selected.length ? selected : [...state.contracts];
  state.batchRunning = false;

  const countEl = document.getElementById("dirBatchCount");
  if (countEl) countEl.textContent = String(state.batchContracts.length);
  const listEl = document.getElementById("dirBatchContractList");
  if (listEl) {
    listEl.innerHTML = state.batchContracts
      .map(
        (c) => `
        <div class="py-1.5 flex items-center justify-between gap-2">
          <span class="font-semibold text-primary">${esc(c.contract_code || `#${c.id}`)}</span>
          <span class="text-on-surface truncate">${esc(c.full_name || "—")}${c.employee_code ? ` (${esc(c.employee_code)})` : ""}</span>
        </div>`,
      )
      .join("");
  }

  const errEl = document.getElementById("dirBatchSignErrors");
  if (errEl) {
    errEl.classList.add("hidden");
    errEl.textContent = "";
  }
  const progWrap = document.getElementById("dirBatchProgressWrap");
  if (progWrap) progWrap.classList.add("hidden");
  const resultList = document.getElementById("dirBatchResultList");
  if (resultList) resultList.innerHTML = "";
  const confirmCb = document.getElementById("dirBatchConfirmCheck");
  if (confirmCb) confirmCb.checked = true;
  const saveTplCb = document.getElementById("dirBatchSaveTplCheck");
  if (saveTplCb) saveTplCb.checked = false;

  const confirmBtn = document.getElementById("btnConfirmDirBatchSign");
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.innerHTML = `<span class="material-symbols-outlined text-[18px]">done_all</span><span>Ký tự động (${state.batchContracts.length})</span>`;
  }

  showModal("modal-director-batch-sign");
  initBatchPadEvents();
  requestAnimationFrame(() => resizeBatchPad());

  const badge = document.getElementById("dirBatchSigBadge");
  if (badge) badge.textContent = "Đang tải chữ ký mẫu...";
  const savedPng = await fetchSavedUserSignature();
  batchPad.savedSignaturePng = savedPng || "";
  if (savedPng) {
    await drawImageOnBatchPad(savedPng);
    batchPad.usingSavedTemplate = true;
    updateBatchSigBadge("saved");
  } else {
    batchPad.usingSavedTemplate = false;
    updateBatchSigBadge("empty");
  }
};

const closeDirectorBatchSignModal = () => {
  if (state.batchRunning) {
    notify("Đang tiến hành ký hàng loạt, vui lòng đợi hoàn tất...", "info");
    return;
  }
  hideModal("modal-director-batch-sign");
};

const fetchPreviewForBatch = async (contractId) => {
  const req = () =>
    api.get(`/contracts/${contractId}/sign-preview`, {
      responseType: "blob",
      timeout: 90000,
    });
  try {
    return await req();
  } catch (err) {
    const status = Number(err?.response?.status || 0);
    const isTransient = !err?.response || err?.code === "ECONNABORTED" || [500, 502, 503, 504].includes(status);
    if (!isTransient) throw err;
    await new Promise((r) => setTimeout(r, 700));
    return await req();
  }
};

const confirmDirectorBatchSign = async () => {
  if (state.batchRunning || !state.batchContracts.length) return;
  const errEl = document.getElementById("dirBatchSignErrors");
  const showErr = (msg) => {
    if (!errEl) return;
    errEl.textContent = msg;
    errEl.classList.remove("hidden");
  };
  if (errEl) {
    errEl.classList.add("hidden");
    errEl.textContent = "";
  }

  const signatureData = getBatchSignatureData();
  if (!signatureData) {
    showErr("Vui lòng vẽ chữ ký Giám đốc (hoặc chọn chữ ký mẫu) trước khi ký hàng loạt.");
    return;
  }
  const confirmCb = document.getElementById("dirBatchConfirmCheck");
  if (!confirmCb?.checked) {
    showErr("Vui lòng tích chọn xác nhận phê duyệt và ký hàng loạt.");
    return;
  }

  state.batchRunning = true;
  const confirmBtn = document.getElementById("btnConfirmDirBatchSign");
  const closeBtn = document.getElementById("btnCancelDirBatchSign");
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.innerHTML = `<span class="material-symbols-outlined text-[18px] animate-spin">progress_activity</span><span>Đang ký tự động...</span>`;
  }
  if (closeBtn) closeBtn.disabled = true;

  const progWrap = document.getElementById("dirBatchProgressWrap");
  const progText = document.getElementById("dirBatchProgressText");
  const progPct = document.getElementById("dirBatchProgressPct");
  const progBar = document.getElementById("dirBatchProgressBar");
  const resultList = document.getElementById("dirBatchResultList");
  if (progWrap) progWrap.classList.remove("hidden");
  if (resultList) resultList.innerHTML = "";

  try {
    const saveTplCb = document.getElementById("dirBatchSaveTplCheck");
    if (saveTplCb?.checked && !batchPad.usingSavedTemplate) {
      await saveUserSignatureTemplate(signatureData);
    }

    const total = state.batchContracts.length;
    let successCount = 0;
    let failCount = 0;

    for (let i = 0; i < total; i += 1) {
      const c = state.batchContracts[i];
      const code = c.contract_code || `#${c.id}`;
      const pctStart = Math.round((i / total) * 100);
      if (progText) progText.textContent = `Đang ký ${i + 1}/${total}: ${code} (${c.full_name || "—"})...`;
      if (progPct) progPct.textContent = `${pctStart}%`;
      if (progBar) progBar.style.width = `${pctStart}%`;

      let pdfDoc = null;
      try {
        const previewRes = await fetchPreviewForBatch(c.id);
        const headers = getSignPreviewHeaders(previewRes.headers);
        if (!headers.sourceHash || !headers.previewToken) {
          throw new Error("Thiếu thông tin xác thực bản xem trước PDF.");
        }
        const blob =
          previewRes.data instanceof Blob
            ? previewRes.data
            : new Blob([previewRes.data], { type: "application/pdf" });
        const pdfBytes = new Uint8Array(await blob.arrayBuffer());
        pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
        const anchor = await detectPartySignaturePlacement(pdfDoc, "A");
        const targetPageNum = Math.min(Math.max(1, anchor.page || pdfDoc.numPages || 1), pdfDoc.numPages || 1);
        const targetPage = await pdfDoc.getPage(targetPageNum);
        const vp = targetPage.getViewport({ scale: 1 });
        const pageW = Number(vp.width || 595.28);
        const pageH = Number(vp.height || 841.89);
        const w = Math.min(Math.max(60, Number(anchor.width || 160)), pageW);
        const h = Math.min(Math.max(24, Number(anchor.height || 68)), pageH);
        const x = Math.min(Math.max(0, Number(anchor.x || 48)), Math.max(0, pageW - w));
        const y = Math.min(Math.max(0, Number(anchor.y || 48)), Math.max(0, pageH - h));

        const body = {
          confirm: true,
          signatureData,
          signaturePlacement: {
            page: targetPageNum,
            x: Number(x.toFixed(2)),
            y: Number(y.toFixed(2)),
            width: Number(w.toFixed(2)),
            height: Number(h.toFixed(2)),
            pageWidth: Number(pageW.toFixed(2)),
            pageHeight: Number(pageH.toFixed(2)),
            unit: "pt",
            origin: "top-left",
          },
          previewHash: headers.sourceHash,
          previewToken: headers.previewToken,
        };
        if (headers.previewPath) body.previewPath = headers.previewPath;

        await api.post(`/contracts/${c.id}/sign`, body);
        successCount += 1;
        state.selectedContractIds.delete(Number(c.id));
        if (resultList) {
          resultList.insertAdjacentHTML(
            "beforeend",
            `<div class="text-emerald-800">✓ <strong>${esc(code)}</strong> — ${esc(c.full_name || "—")}: Đã duyệt &amp; ký thành công</div>`,
          );
        }
      } catch (err) {
        failCount += 1;
        const parsed = await readSignApiErrorBody(err);
        const msg = parsed?.message || err?.response?.data?.message || err?.message || "Lỗi không xác định";
        if (resultList) {
          resultList.insertAdjacentHTML(
            "beforeend",
            `<div class="text-error">✕ <strong>${esc(code)}</strong> — ${esc(c.full_name || "—")}: ${esc(msg)}</div>`,
          );
        }
      } finally {
        if (pdfDoc?.destroy) {
          try {
            await pdfDoc.destroy();
          } catch {}
        }
      }

      const pctDone = Math.round(((i + 1) / total) * 100);
      if (progPct) progPct.textContent = `${pctDone}%`;
      if (progBar) progBar.style.width = `${pctDone}%`;
    }

    if (progText) {
      progText.textContent = `Hoàn tất: ${successCount}/${total} hợp đồng đã ký thành công${failCount ? `, ${failCount} lỗi` : ""}.`;
    }
    notify(
      failCount
        ? `Đã ký ${successCount}/${total} hợp đồng (${failCount} hợp đồng lỗi).`
        : `Đã phê duyệt & ký tự động thành công ${successCount}/${total} hợp đồng!`,
      failCount ? "warning" : "success",
    );
    await loadAllQueues();
  } finally {
    state.batchRunning = false;
    if (closeBtn) closeBtn.disabled = false;
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.innerHTML = `<span class="material-symbols-outlined text-[18px]">done_all</span><span>Ký tự động hàng loạt</span>`;
    }
  }
};

const bindEvents = () => {
  document.querySelectorAll("[data-dir-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      state.activeTab = el.dataset.dirTab || "contracts";
      renderActiveTab();
    });
  });

  document.getElementById("btnDirectorBatchSign")?.addEventListener("click", () => {
    openDirectorBatchSignModal();
  });

  document.getElementById("btnDirectorRefreshAll")?.addEventListener("click", () => {
    loadAllQueues();
  });

  document.getElementById("dirSearchInput")?.addEventListener("input", (e) => {
    state.keyword = e.target.value || "";
    renderActiveTab();
  });

  // Batch sign modal bindings
  document.getElementById("btnCloseDirBatchSign")?.addEventListener("click", closeDirectorBatchSignModal);
  document.getElementById("btnCancelDirBatchSign")?.addEventListener("click", closeDirectorBatchSignModal);
  document.getElementById("btnConfirmDirBatchSign")?.addEventListener("click", confirmDirectorBatchSign);
  document.getElementById("btnDirBatchClearSig")?.addEventListener("click", clearBatchPad);
  document.getElementById("btnDirBatchUseSaved")?.addEventListener("click", async () => {
    if (!batchPad.savedSignaturePng) return;
    await drawImageOnBatchPad(batchPad.savedSignaturePng);
    batchPad.usingSavedTemplate = true;
    updateBatchSigBadge("saved");
  });
  document.getElementById("modal-director-batch-sign")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-director-batch-sign") closeDirectorBatchSignModal();
  });

  // Sign modal bindings
  const session = getSignSession();
  document.getElementById("btnCloseDirSign")?.addEventListener("click", closeDirectorSignModal);
  document.getElementById("btnCancelDirSign")?.addEventListener("click", closeDirectorSignModal);
  document.getElementById("btnConfirmDirSign")?.addEventListener("click", confirmDirectorSign);
  document.getElementById("btnDirSignReload")?.addEventListener("click", reloadDirectorSignPreview);
  document.getElementById("btnDirSignSnap")?.addEventListener("click", () => {
    session.snapToPartyAnchor({ scroll: true }).catch(() => {});
  });
  document.getElementById("btnDirSignPrevPage")?.addEventListener("click", () => {
    session.setPage(session.preview.page - 1);
  });
  document.getElementById("btnDirSignNextPage")?.addEventListener("click", () => {
    session.setPage(session.preview.page + 1);
  });
  document.getElementById("btnDirSignZoomOut")?.addEventListener("click", () => {
    session.setZoom(session.preview.scale - 0.1).catch(() => {});
  });
  document.getElementById("btnDirSignZoomIn")?.addEventListener("click", () => {
    session.setZoom(session.preview.scale + 0.1).catch(() => {});
  });
  document.getElementById("btnDirSignFitWidth")?.addEventListener("click", () => {
    session.fitWidth().catch(() => {});
  });
  document.getElementById("btnDirUseSavedSig")?.addEventListener("click", () => {
    session.applySavedTemplate().catch(() => {});
  });
  document.getElementById("btnDirApplySig")?.addEventListener("click", () => {
    session.applyDrawnSignature().catch(() => {});
  });
  document.getElementById("btnDirClearSig")?.addEventListener("click", () => {
    session.clearPad();
  });
  document.getElementById("modal-director-sign")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-director-sign") closeDirectorSignModal();
  });

  // Revision modal bindings
  document.getElementById("btnCloseDirRev")?.addEventListener("click", closeDirectorRevisionModal);
  document.getElementById("btnCancelDirRev")?.addEventListener("click", closeDirectorRevisionModal);
  document.getElementById("btnConfirmDirRev")?.addEventListener("click", confirmDirectorRevision);
  document.getElementById("modal-director-revision")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-director-revision") closeDirectorRevisionModal();
  });
};

export const initDirectorSigning = (user = getCurrentUser(), initialTab = "contracts") => {
  if (!user) {
    logout();
    return;
  }
  state.user = user;
  state.activeTab = ["contracts", "renewals", "lifecycle", "requests"].includes(initialTab)
    ? initialTab
    : "contracts";
  state.keyword = "";
  state.signSession = null;
  state.selectedContractIds.clear();
  state.batchContracts = [];
  state.batchRunning = false;

  ensureMounted();
  if (!window.__HRM_SPA__) setupShell(user);
  bindEvents();
  loadAllQueues();
};
