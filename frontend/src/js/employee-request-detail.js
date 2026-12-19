import employeeRequestDetailHtml from "../pages/employee-request-detail.html?raw";
import api, { uploadEmployeeRequestFiles } from "../services/api.js";
import {
  getCurrentUser,
  hasPermission,
  logout,
} from "../services/auth.service.js";
import { openSignatureModal, setupShell } from "./home.js";
import { resolveReturnTarget } from "../utils/returnNavigation.js";
import {
  REQUEST_TYPES,
  STATUS_META,
  getRequestDocumentHtml,
  isUploadedFileRequest,
  requestDocumentTemplateLabel,
  requestDocumentTitle,
} from "./employee-requests.js";

const ACTION_META = {
  SUBMIT: { label: "Gửi đơn", icon: "send", color: "text-primary bg-primary-fixed" },
  APPROVE: { label: "Phê duyệt", icon: "check_circle", color: "text-emerald-700 bg-emerald-100" },
  REJECT: { label: "Từ chối", icon: "cancel", color: "text-red-700 bg-red-100" },
  REQUEST_UPDATE: { label: "Yêu cầu bổ sung", icon: "fact_check", color: "text-orange-700 bg-orange-100" },
  RESUBMIT: { label: "Gửi lại hồ sơ", icon: "send", color: "text-indigo-700 bg-indigo-100" },
  CHECK: { label: "Kiểm tra hồ sơ", icon: "fact_check", color: "text-blue-700 bg-blue-100" },
  RECEIVE: { label: "Tiếp nhận hồ sơ bổ sung", icon: "inventory_2", color: "text-emerald-700 bg-emerald-100" },
};

const APPROVAL_STAGE_META = {
  SUBMIT: { label: "Nhân viên gửi đơn", icon: "person", color: "text-primary bg-primary-fixed" },
  RESUBMIT: { label: "Nhân viên gửi lại hồ sơ", icon: "person", color: "text-indigo-700 bg-indigo-100" },
  CHECK: { label: "HR kiểm tra hồ sơ", icon: "fact_check", color: "text-blue-700 bg-blue-100" },
  RECEIVE: { label: "HR tiếp nhận bổ sung", icon: "inventory_2", color: "text-emerald-700 bg-emerald-100" },
  REQUEST_UPDATE: { label: "HR yêu cầu bổ sung", icon: "fact_check", color: "text-orange-700 bg-orange-100" },
};

const APPROVER_ROLES = ["MANAGER", "DIRECTOR", "HR_ADMIN"];

const WORK_STATUS_LABEL = {
  WORKING: "Đang làm việc",
  MATERNITY: "Nghỉ thai sản",
  RESIGNED: "Đã nghỉ việc",
};

const CONTRACT_STATUS_META = {
  ACTIVE: { label: "Hiệu lực", badge: "bg-emerald-100 text-emerald-700" },
  EXPIRING_SOON: { label: "Sắp hết hạn", badge: "bg-amber-100 text-amber-700" },
  EXPIRED: { label: "Hết hạn", badge: "bg-red-100 text-red-700" },
  TERMINATED: { label: "Chấm dứt", badge: "bg-surface-container-high text-on-surface-variant" },
  CANCELLED: { label: "Đã hủy", badge: "bg-surface-container-high text-on-surface-variant" },
  DRAFT: { label: "Nháp", badge: "bg-surface-container-high text-on-surface-variant" },
};

const CONTRACT_TYPE_LABELS = {
  INTERNSHIP: "Hợp đồng thực tập",
  PROBATION: "Hợp đồng thử việc",
  FIXED_TERM: "Hợp đồng xác định thời hạn",
  FIXED_TERM_1Y: "Hợp đồng xác định thời hạn (12 tháng)",
  FIXED_TERM_2Y: "Hợp đồng xác định thời hạn (24 tháng)",
  FIXED_TERM_3Y: "Hợp đồng xác định thời hạn (36 tháng)",
  INDEFINITE: "Hợp đồng không xác định thời hạn",
  FREELANCE: "Hợp đồng cộng tác viên / thời vụ",
  OFFICIAL: "Hợp đồng chính thức",
  PART_TIME: "Hợp đồng bán thời gian",
};

const CONTRACT_STATUS_RANK = {
  ACTIVE: 1,
  EXPIRING_SOON: 2,
  EXPIRED: 3,
  TERMINATED: 4,
  CANCELLED: 6,
  REJECTED: 6,
  SUPERSEDED: 6,
};

const contractTypeLabel = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "—";
  return CONTRACT_TYPE_LABELS[raw.toUpperCase()] || raw;
};

const pickCurrentContract = (contracts = []) => {
  if (!Array.isArray(contracts) || !contracts.length) return null;
  const rank = (status) =>
    CONTRACT_STATUS_RANK[String(status || "").toUpperCase()] ?? 5;
  return [...contracts].sort((a, b) => {
    const rankDiff = rank(a?.status) - rank(b?.status);
    if (rankDiff !== 0) return rankDiff;
    const dateDiff = String(b?.start_date || "").localeCompare(
      String(a?.start_date || ""),
    );
    if (dateDiff !== 0) return dateDiff;
    return Number(b?.id || 0) - Number(a?.id || 0);
  })[0] || null;
};

const formatContractPeriod = (contract) => {
  const start = formatDate(contract?.start_date);
  const isIndefinite =
    String(contract?.contract_type || "").toUpperCase() === "INDEFINITE" &&
    !contract?.end_date;
  const end = isIndefinite ? "Không thời hạn" : formatDate(contract?.end_date);
  return `${start} — ${end}`;
};

const LEAVE_STATUS_META = {
  PENDING: { label: "Chờ duyệt", badge: "bg-amber-100 text-amber-700" },
  APPROVED: { label: "Đã duyệt", badge: "bg-emerald-100 text-emerald-700" },
  REJECTED: { label: "Từ chối", badge: "bg-red-100 text-red-700" },
};

const state = {
  request: null,
  requestSeq: 0,
  viewerSeq: 0,
  currentUser: null,
  attachmentViewerUrl: null,
  attachmentViewerFile: null,
  attachmentViewerBlob: null,
};

const DETAIL_DOCUMENT_CONTEXT_KEY = "hrm.documentEditor.requestContext";
const DETAIL_DOCUMENT_DRAFT_KEY = "hrm.employeeRequest.documentDraft";

export const getEmployeeRequestIdFromHash = (
  hash = window.location.hash,
) => {
  const match = hash.match(
    /^#\/(?:don-tu|duyet-don|hr-don-tu|giam-doc-don-tu)\/(\d+)$/,
  );
  return match ? Number(match[1]) : null;
};

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const formatDate = (value) => {
  if (!value) return "—";
  const [year, month, day] = String(value).slice(0, 10).split("-");
  if (!year || !month || !day) return escapeHtml(value);
  return `${day}/${month}/${year}`;
};

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return escapeHtml(value);
  return date.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatMoney = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (Number.isNaN(number)) return escapeHtml(value);
  return `${new Intl.NumberFormat("vi-VN").format(number)} đ`;
};

const errorMessage = (reason, fallback) =>
  reason?.response?.data?.message || reason?.message || fallback;

const setText = (selector, value) => {
  const element = document.querySelector(selector);
  if (element) element.textContent = value;
};

const showNotice = (message, isError = false) => {
  const notice = document.getElementById("employeeRequestDetailNotice");
  if (!notice) return;
  notice.textContent = message;
  notice.className = isError
    ? "flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm border-error/30 bg-error-container text-on-error-container"
    : "flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm border-primary/30 bg-primary-fixed text-on-primary-fixed";
  notice.scrollIntoView({ behavior: "smooth", block: "nearest" });
};

const hideNotice = () => {
  const notice = document.getElementById("employeeRequestDetailNotice");
  if (!notice) return;
  notice.textContent = "";
  notice.className = "hidden";
};

const ensureViewMounted = () => {
  if (!window.__HRM_SPA__) return;

  const main = document.querySelector("main");
  if (!main) return;

  const doc = new DOMParser().parseFromString(
    employeeRequestDetailHtml,
    "text/html",
  );
  const view = doc.querySelector("main > div");
  if (!view) return;

  main.innerHTML = "";
  main.appendChild(document.importNode(view, true));
};

const statusBadge = (status) => {
  const meta = STATUS_META[status] || {
    label: status || "—",
    badge: "bg-surface-container-high text-on-surface-variant",
  };
  return `<span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${meta.badge}">
    <span class="w-1.5 h-1.5 rounded-full bg-current opacity-70"></span>
    ${escapeHtml(meta.label)}
  </span>`;
};

const statusLabel = (status) => STATUS_META[status]?.label || status || "—";

const approvalStage = (action, request) => {
  if (action.action === "APPROVE" || action.action === "REJECT") {
    const decision = action.action === "REJECT" ? "từ chối" : "phê duyệt";
    if (action.from_status === "PENDING_DEPARTMENT") {
      const forwardedToDirector =
        action.action === "APPROVE" && action.to_status === "PENDING_DIRECTOR";
      return {
        label: forwardedToDirector
          ? "Trưởng phòng tiếp nhận & chuyển Giám đốc"
          : `Trưởng phòng ${decision}`,
        icon:
          decision === "từ chối"
            ? "cancel"
            : forwardedToDirector
              ? "forward_to_inbox"
              : "check_circle",
        color:
          decision === "từ chối"
            ? "text-red-700 bg-red-100"
            : "text-emerald-700 bg-emerald-100",
      };
    }
    if (action.from_status === "PENDING_HR") {
      const isForward =
        action.action === "APPROVE" && request.request_type === "RESIGNATION";
      return {
        label: isForward ? "HR trình Giám đốc" : `HR ${decision}`,
        icon: isForward ? "forward_to_inbox" : decision === "từ chối" ? "cancel" : "check_circle",
        color: isForward ? "text-blue-700 bg-blue-100" : decision === "từ chối" ? "text-red-700 bg-red-100" : "text-emerald-700 bg-emerald-100",
      };
    }
    if (action.from_status === "PENDING_DIRECTOR") {
      return {
        label:
          action.action === "APPROVE"
            ? "Giám đốc tiếp nhận & ký duyệt"
            : `Giám đốc ${decision}`,
        icon: decision === "từ chối" ? "cancel" : "draw",
        color: decision === "từ chối" ? "text-red-700 bg-red-100" : "text-purple-700 bg-purple-100",
      };
    }
  }

  return (
    APPROVAL_STAGE_META[action.action] || {
      label: ACTION_META[action.action]?.label || action.action || "Hoạt động",
      icon: "history",
      color: "bg-surface-container-high text-on-surface-variant",
    }
  );
};

const formatFileSize = (value) => {
  const size = Number(value || 0);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
};

const extractBlobErrorMessage = async (error, fallback) => {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text);
      if (parsed?.message) return parsed.message;
    } catch {
      // Ignore non-JSON error payloads
    }
  }
  return error?.response?.data?.message || error?.message || fallback;
};

const fetchAttachmentBlob = async (
  requestId,
  fileId,
  disposition = "inline",
) => {
  const query = disposition === "download" ? "?disposition=download" : "";
  const response = await api.get(
    `/employee-requests/${requestId}/files/${fileId}/download${query}`,
    {
      responseType: "blob",
      timeout: 60000,
      headers: { Accept: "*/*" },
    },
  );
  return response.data;
};

const resolveAttachmentFormat = (fileFormat, fileName) => {
  const fromField = String(fileFormat || "").trim().toUpperCase();
  if (fromField && fromField !== "FILE") return fromField;
  const match = String(fileName || "").trim().match(/\.([a-z0-9]+)$/i);
  return match ? match[1].toUpperCase() : "FILE";
};

const sanitizeDownloadFileName = (fileName, fileFormat) => {
  const cleaned =
    String(fileName || "file")
      .replace(/[\\/:*?"<>|\r\n]/g, "_")
      .trim() || "file";
  const format = resolveAttachmentFormat(fileFormat, cleaned);
  if (!/\.[a-z0-9]+$/i.test(cleaned) && format && format !== "FILE") {
    return `${cleaned}.${format.toLowerCase()}`;
  }
  return cleaned;
};

const mimeTypeForFormat = (format, fallback = "application/octet-stream") => {
  switch (format) {
    case "PDF":
      return "application/pdf";
    case "PNG":
      return "image/png";
    case "JPG":
    case "JPEG":
      return "image/jpeg";
    case "DOCX":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "DOC":
      return "application/msword";
    default:
      return fallback;
  }
};

const closeAttachmentViewer = () => {
  state.viewerSeq += 1;
  if (state.attachmentViewerUrl) {
    URL.revokeObjectURL(state.attachmentViewerUrl);
  }
  state.attachmentViewerUrl = null;
  state.attachmentViewerFile = null;
  state.attachmentViewerBlob = null;
  const viewer = document.getElementById("detailAttachmentViewer");
  const body = document.getElementById("detailAttachmentViewerBody");
  const openTabBtn = document.getElementById("btnOpenDetailAttachmentNewTab");
  if (openTabBtn) {
    openTabBtn.classList.add("hidden");
    openTabBtn.classList.remove("flex");
  }
  if (body) body.innerHTML = "";
  if (viewer) {
    viewer.classList.add("hidden");
    viewer.classList.remove("flex");
  }
};

const triggerBlobDownload = async (blob, fileName, fileFormat) => {
  if (!(blob instanceof Blob) || blob.size <= 0) {
    throw new Error("File đính kèm trống hoặc không hợp lệ.");
  }

  const blobType = String(blob.type || "").toLowerCase();
  if (blobType.includes("application/json") || blobType.includes("text/html")) {
    let message = "Không thể tải file đính kèm.";
    try {
      const text = await blob.text();
      const parsed = JSON.parse(text);
      if (parsed?.message) message = parsed.message;
    } catch {
      // Keep default error message
    }
    throw new Error(message);
  }

  const format = resolveAttachmentFormat(fileFormat, fileName);
  const mime =
    blobType && blobType !== "application/octet-stream"
      ? blob.type
      : mimeTypeForFormat(format);
  const downloadBlob = blob.type === mime ? blob : new Blob([blob], { type: mime });
  const url = URL.createObjectURL(downloadBlob);
  const link = document.createElement("a");
  link.href = url;
  link.download = sanitizeDownloadFileName(fileName, fileFormat);
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
};

const downloadRequestAttachment = async (
  requestId,
  fileId,
  fileName,
  fileFormat,
  options = {},
) => {
  if (options.cachedBlob instanceof Blob && options.cachedBlob.size > 0) {
    await triggerBlobDownload(options.cachedBlob, fileName, fileFormat);
    return;
  }
  const blob = await fetchAttachmentBlob(requestId, fileId, "download");
  await triggerBlobDownload(blob, fileName, fileFormat);
};

const viewRequestAttachment = async (
  requestId,
  fileId,
  fileName,
  fileFormat,
) => {
  const format = resolveAttachmentFormat(fileFormat, fileName);
  const viewer = document.getElementById("detailAttachmentViewer");
  const body = document.getElementById("detailAttachmentViewerBody");
  const openTabBtn = document.getElementById("btnOpenDetailAttachmentNewTab");
  if (!viewer || !body) return;

  closeAttachmentViewer();
  const seq = state.viewerSeq;
  state.attachmentViewerFile = { requestId, fileId, fileName, fileFormat: format };
  setText("#detailAttachmentViewerTitle", fileName || "Xem file đính kèm");
  setText("#detailAttachmentViewerMeta", `${format} • Đang tải...`);
  if (openTabBtn) {
    openTabBtn.classList.add("hidden");
    openTabBtn.classList.remove("flex");
  }
  body.innerHTML = `
    <div class="flex h-full min-h-[60vh] flex-col items-center justify-center gap-3 p-space-md text-on-surface-variant">
      <span class="material-symbols-outlined animate-spin text-[32px] text-primary">progress_activity</span>
      <p class="font-body-sm text-body-sm">Đang tải nội dung file...</p>
    </div>
  `;
  viewer.classList.remove("hidden");
  viewer.classList.add("flex");

  try {
    const rawBlob = await fetchAttachmentBlob(requestId, fileId);
    if (seq !== state.viewerSeq || viewer.classList.contains("hidden")) return;

    const mime = rawBlob?.type && rawBlob.type !== "application/octet-stream"
      ? rawBlob.type
      : mimeTypeForFormat(format);
    const typedBlob = rawBlob.type === mime ? rawBlob : new Blob([rawBlob], { type: mime });
    const url = URL.createObjectURL(typedBlob);
    state.attachmentViewerUrl = url;
    state.attachmentViewerBlob = typedBlob;
    setText(
      "#detailAttachmentViewerMeta",
      `${format} • ${formatFileSize(typedBlob.size)}`,
    );

    const canOpenTab = ["PDF", "JPG", "JPEG", "PNG"].includes(format);
    if (openTabBtn) {
      openTabBtn.classList.toggle("hidden", !canOpenTab);
      openTabBtn.classList.toggle("flex", canOpenTab);
    }

    if (format === "PDF") {
      body.innerHTML = `<iframe class="block h-full min-h-[70vh] w-full border-0 bg-white" src="${escapeHtml(url)}" title="${escapeHtml(fileName || "File đính kèm")}"></iframe>`;
      return;
    }
    if (["JPG", "JPEG", "PNG"].includes(format)) {
      body.innerHTML = `<div class="flex h-full min-h-[60vh] items-center justify-center p-space-sm"><img class="max-h-[74vh] max-w-full object-contain bg-white shadow" src="${escapeHtml(url)}" alt="${escapeHtml(fileName || "File đính kèm")}" /></div>`;
      return;
    }
    if (format === "DOCX") {
      body.innerHTML =
        '<div class="p-space-md"><div class="mx-auto w-full max-w-[210mm] min-h-[297mm] bg-white p-[16mm] text-black shadow"></div></div>';
      const container = body.firstElementChild.firstElementChild;
      const arrayBuffer = await typedBlob.arrayBuffer();
      if (seq !== state.viewerSeq || viewer.classList.contains("hidden")) return;
      const { renderAsync } = await import("docx-preview");
      await renderAsync(arrayBuffer, container, null, {
        className: "docx-preview",
        inWrapper: true,
        ignoreWidth: false,
        breakPages: true,
      });
      return;
    }
    body.innerHTML = `
      <div class="flex h-full min-h-[50vh] flex-col items-center justify-center gap-space-sm p-space-md text-center">
        <span class="material-symbols-outlined text-[40px] text-on-surface-variant">description</span>
        <p class="font-body-md text-body-md text-on-surface">Trình duyệt chưa hỗ trợ xem trực tiếp định dạng ${escapeHtml(format || "này")}.</p>
        <button type="button" data-viewer-fallback-download class="h-9 px-space-md rounded bg-primary text-on-primary hover:bg-primary-container font-label-lg text-label-lg inline-flex items-center gap-1.5">
          <span class="material-symbols-outlined text-[18px]">download</span>
          <span>Tải file xuống để xem</span>
        </button>
      </div>
    `;
    body.querySelector("[data-viewer-fallback-download]")?.addEventListener("click", async () => {
      try {
        await downloadRequestAttachment(requestId, fileId, fileName, format, {
          cachedBlob: state.attachmentViewerBlob,
        });
      } catch (error) {
        const message = await extractBlobErrorMessage(
          error,
          "Không thể tải file đính kèm.",
        );
        setText("#detailAttachmentViewerMeta", `${format} • ${message}`);
        showNotice(message, true);
      }
    });
  } catch (error) {
    if (seq !== state.viewerSeq) return;
    const message = await extractBlobErrorMessage(error, "Không thể mở file đính kèm.");
    setText("#detailAttachmentViewerMeta", `${format} • Lỗi tải file`);
    body.innerHTML = `
      <div class="flex h-full min-h-[50vh] flex-col items-center justify-center gap-space-sm p-space-md text-center">
        <span class="material-symbols-outlined text-[40px] text-error">error</span>
        <p class="font-body-md text-body-md text-error">${escapeHtml(message)}</p>
      </div>
    `;
  }
};

const renderAttachments = (request) => {
  const section = document.getElementById("detailAttachmentSection");
  const list = document.getElementById("detailAttachmentList");
  const count = document.getElementById("detailAttachmentCount");
  if (!list) return;

  const uploadedOnly = isUploadedFileRequest(request);
  setText(
    "#detailAttachmentHeading",
    uploadedOnly ? "File đơn đã tải lên" : "File đính kèm",
  );
  if (section) {
    section.classList.toggle("border-primary/30", uploadedOnly);
    section.classList.toggle("border-surface-variant", !uploadedOnly);
  }

  const attachments = Array.isArray(request.attachments) ? request.attachments : [];
  if (count) {
    count.textContent = `${attachments.length} file`;
  }

  if (!attachments.length) {
    list.innerHTML = `
      <div class="rounded border border-dashed border-surface-variant px-space-md py-space-md text-center text-on-surface-variant font-body-sm text-body-sm">
        Chưa có file đính kèm.
      </div>
    `;
    return;
  }

  list.innerHTML = attachments
    .map((file) => {
      const name = escapeHtml(file.file_name || "File đính kèm");
      const format = resolveAttachmentFormat(file.file_format, file.file_name);
      const meta = `${escapeHtml(format)} • ${formatFileSize(file.file_size)}`;
      const fileId = Number(file.id) || 0;
      return `<div
        class="flex items-center justify-between gap-space-sm rounded border border-surface-variant hover:bg-surface-container-low px-space-md py-space-sm transition-colors w-full cursor-pointer"
        data-attachment-id="${fileId}"
        data-file-name="${name}"
        data-file-format="${escapeHtml(format)}"
      >
        <span class="flex items-center gap-space-xs min-w-0">
          <span class="material-symbols-outlined text-primary shrink-0">description</span>
          <span class="flex flex-col min-w-0">
            <span class="font-body-sm text-body-sm font-medium text-on-surface truncate">${name}</span>
            <span class="font-label-sm text-label-sm text-on-surface-variant">${meta}</span>
          </span>
        </span>
        <div class="flex items-center gap-space-xs shrink-0">
          <button
            type="button"
            class="h-8 px-space-sm rounded border border-primary text-primary hover:bg-primary-fixed font-label-sm text-label-sm inline-flex items-center gap-1"
            data-attachment-action="view"
            data-attachment-id="${fileId}"
            data-file-name="${name}"
            data-file-format="${escapeHtml(format)}"
          >
            <span class="material-symbols-outlined text-[16px]">visibility</span>
            <span>Xem file</span>
          </button>
          <button
            type="button"
            class="h-8 px-space-sm rounded border border-surface-variant text-on-surface hover:bg-surface-container-high font-label-sm text-label-sm inline-flex items-center gap-1"
            data-attachment-action="download"
            data-attachment-id="${fileId}"
            data-file-name="${name}"
            data-file-format="${escapeHtml(format)}"
            title="Tải về"
            aria-label="Tải về"
          >
            <span class="material-symbols-outlined text-[16px]">download</span>
            <span>Tải về</span>
          </button>
        </div>
      </div>`;
    })
    .join("");
};

const buildProgressConfig = (request) => {
  const timeline = Array.isArray(request.timeline) ? request.timeline : [];
  const employeeName =
    request.full_name_at_submit || request.full_name || "Nhân viên";
  const submitAction = timeline.find((a) => a.action === "SUBMIT");
  const wentDirectlyToDirector = submitAction?.to_status === "PENDING_DIRECTOR";
  const hadHrStep =
    request.status === "PENDING_HR" ||
    request.status === "WAITING_EMPLOYEE_UPDATE" ||
    timeline.some(
      (a) =>
        a.from_status === "PENDING_HR" ||
        a.to_status === "PENDING_HR" ||
        a.to_status === "WAITING_EMPLOYEE_UPDATE",
    );

  const lastDecision = (fromStatus) =>
    [...timeline]
      .reverse()
      .find(
        (a) =>
          a.from_status === fromStatus &&
          (a.action === "APPROVE" || a.action === "REJECT"),
      );

  const deptAction = lastDecision("PENDING_DEPARTMENT");
  const hrAction = lastDecision("PENDING_HR");
  const directorAction = lastDecision("PENDING_DIRECTOR");
  const hrApprovedDirectly =
    hrAction?.action === "APPROVE" &&
    hrAction.to_status === "APPROVED" &&
    !directorAction;

  const stoppedBefore =
    deptAction?.action === "REJECT" || hrAction?.action === "REJECT";

  const directorStep = (num) => ({
    title: `${num}. Giám đốc ký duyệt`,
    rejected: directorAction?.action === "REJECT",
    done:
      request.status === "APPROVED" || directorAction?.action === "APPROVE",
    active: request.status === "PENDING_DIRECTOR",
    detail:
      directorAction?.action === "REJECT"
        ? `${directorAction.actor_name || "Giám đốc"} đã từ chối`
        : request.status === "APPROVED" || directorAction?.action === "APPROVE"
          ? request.request_type === "RESIGNATION"
            ? "Giám đốc đã ký duyệt (chuyển HR lập thanh lý)"
            : "Giám đốc đã ký duyệt"
          : request.status === "PENDING_DIRECTOR"
            ? "Chờ Giám đốc tiếp nhận & ký duyệt"
            : stoppedBefore
              ? "Đã dừng do bị từ chối ở cấp trước"
              : "Chờ chuyển lên Giám đốc",
  });

  if (wentDirectlyToDirector && !hadHrStep) {
    return {
      subtitle: "Người gửi đơn → Giám đốc tiếp nhận & ký duyệt",
      gridClass: "grid grid-cols-1 sm:grid-cols-2 gap-space-sm",
      steps: [
        {
          title: "1. Gửi đơn",
          done: true,
          detail: `${submitAction?.actor_name || employeeName} đã gửi đơn`,
        },
        directorStep(2),
      ],
    };
  }

  if (!hadHrStep) {
    const deptDone =
      deptAction?.action === "APPROVE" ||
      ["PENDING_DIRECTOR", "APPROVED"].includes(request.status);
    return {
      subtitle: "Nhân viên gửi đơn → Trưởng phòng tiếp nhận → Giám đốc ký duyệt",
      gridClass: "grid grid-cols-1 sm:grid-cols-3 gap-space-sm",
      steps: [
        {
          title: "1. Nhân viên gửi đơn",
          done: true,
          detail: `${submitAction?.actor_name || employeeName} đã gửi đơn`,
        },
        {
          title: "2. Trưởng phòng tiếp nhận",
          rejected: deptAction?.action === "REJECT",
          done: deptDone,
          active: request.status === "PENDING_DEPARTMENT",
          detail:
            deptAction?.action === "REJECT"
              ? `${deptAction.actor_name || "Trưởng phòng"} đã từ chối`
              : deptDone
                ? `${deptAction?.actor_name || "Trưởng phòng"} đã tiếp nhận & chuyển GĐ`
                : "Chờ Trưởng phòng tiếp nhận",
        },
        directorStep(3),
      ],
    };
  }

  const deptDoneLegacy =
    deptAction?.action === "APPROVE" ||
    [
      "PENDING_HR",
      "WAITING_EMPLOYEE_UPDATE",
      "PENDING_DIRECTOR",
      "APPROVED",
    ].includes(request.status);

  const deptStepLegacy = {
    title: "2. Trưởng phòng duyệt",
    rejected: deptAction?.action === "REJECT",
    done: deptDoneLegacy,
    active: request.status === "PENDING_DEPARTMENT",
    detail:
      deptAction?.action === "REJECT"
        ? `${deptAction.actor_name || "Trưởng phòng"} đã từ chối`
        : deptDoneLegacy
          ? `${deptAction?.actor_name || "Trưởng phòng"} đã duyệt`
          : "Chờ Trưởng phòng duyệt",
  };

  if (hrApprovedDirectly) {
    return {
      subtitle: "Nhân viên gửi đơn → Trưởng phòng duyệt → HR phê duyệt",
      gridClass: "grid grid-cols-1 sm:grid-cols-3 gap-space-sm",
      steps: [
        {
          title: "1. Nhân viên gửi đơn",
          done: true,
          detail: `${submitAction?.actor_name || employeeName} đã gửi đơn`,
        },
        deptStepLegacy,
        {
          title: "3. HR phê duyệt",
          rejected: false,
          done: true,
          active: false,
          detail: `${hrAction?.actor_name || "HR"} đã phê duyệt`,
        },
      ],
    };
  }

  const hrDone =
    hrAction?.action === "APPROVE" ||
    ["PENDING_DIRECTOR", "APPROVED"].includes(request.status);
  return {
    subtitle:
      "Nhân viên gửi đơn → Trưởng phòng duyệt → HR kiểm tra → Giám đốc ký duyệt",
    gridClass: "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-space-sm",
    steps: [
      {
        title: "1. Nhân viên gửi đơn",
        done: true,
        detail: `${submitAction?.actor_name || employeeName} đã gửi đơn`,
      },
      deptStepLegacy,
      {
        title: "3. HR kiểm tra hồ sơ",
        rejected: hrAction?.action === "REJECT",
        done: hrDone,
        active:
          request.status === "PENDING_HR" ||
          request.status === "WAITING_EMPLOYEE_UPDATE",
        detail:
          hrAction?.action === "REJECT"
            ? `${hrAction.actor_name || "HR"} đã từ chối`
            : hrDone
              ? `${hrAction?.actor_name || "HR"} đã kiểm tra & trình GĐ`
              : request.status === "WAITING_EMPLOYEE_UPDATE"
                ? "Chờ nhân viên bổ sung hồ sơ"
                : request.status === "PENDING_HR"
                  ? "Chờ HR kiểm tra hồ sơ"
                  : deptAction?.action === "REJECT"
                    ? "Đã dừng do bị từ chối ở cấp trước"
                    : "Chờ chuyển về HR",
      },
      directorStep(4),
    ],
  };
};

const renderProgressSteps = (request) => {
  const container = document.getElementById("detailProgressSteps");
  if (!container) return;

  const { subtitle, gridClass, steps } = buildProgressConfig(request);
  setText("#detailProgressSubtitle", subtitle);
  container.className = gridClass;

  container.innerHTML = steps
    .map((step) => {
      const boxClass = step.rejected
        ? "border-red-300 bg-red-50 text-red-900"
        : step.done
          ? "border-emerald-300 bg-emerald-50 text-emerald-900"
          : step.active
            ? "border-primary bg-primary-fixed/50 text-on-primary-fixed"
            : "border-surface-variant bg-surface-container-low text-on-surface-variant";
      const icon = step.rejected
        ? "cancel"
        : step.done
          ? "check_circle"
          : step.active
            ? "pending_actions"
            : "radio_button_unchecked";
      return `
        <div class="rounded-lg border p-space-sm ${boxClass}">
          <div class="flex items-center gap-1.5 font-label-md text-label-md font-bold">
            <span class="material-symbols-outlined text-[18px]">${icon}</span>
            <span>${escapeHtml(step.title)}</span>
          </div>
          <p class="font-body-sm text-body-sm mt-1 opacity-90">${escapeHtml(step.detail)}</p>
        </div>
      `;
    })
    .join("");
};

const renderApprovalHistory = (request) => {
  const container = document.getElementById("detailApprovalHistory");
  if (!container) return;

  const timeline = Array.isArray(request.timeline) ? request.timeline : [];
  if (!timeline.length) {
    container.innerHTML = `
      <p class="font-body-sm text-body-sm text-on-surface-variant">Chưa có lịch sử duyệt các cấp.</p>
    `;
    return;
  }

  container.innerHTML = `<div class="space-y-2">${timeline
    .map((action) => {
      const stage = approvalStage(action, request);
      const isReject = action.action === "REJECT";
      const iconName = isReject ? "cancel" : "check_circle";
      const iconClass = isReject ? "text-error" : "text-primary";
      const comment = action.comment
        ? `<p class="whitespace-pre-wrap font-body-sm text-body-sm text-on-surface mt-1">${escapeHtml(action.comment)}</p>`
        : "";
      return `
        <div class="flex items-start gap-space-sm rounded border border-surface-variant px-space-sm py-2">
          <span class="material-symbols-outlined ${iconClass} text-[18px]">${iconName}</span>
          <div>
            <p class="font-label-md text-label-md font-semibold text-on-surface">${escapeHtml(stage.label)} — ${escapeHtml(action.actor_name || "Hệ thống")}</p>
            <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(statusLabel(action.from_status))} → ${escapeHtml(statusLabel(action.to_status))} · ${formatDateTime(action.created_at)}</p>
            ${comment}
          </div>
        </div>
      `;
    })
    .join("")}</div>`;
};

const renderResubmitSection = (request) => {
  const box = document.getElementById("detailUpdateBox");
  if (!box) return;

  const isWaiting = request.status === "WAITING_EMPLOYEE_UPDATE";
  box.classList.toggle("hidden", !isWaiting);

  if (!isWaiting) return;

  const timeline = Array.isArray(request.timeline) ? request.timeline : [];
  const updateAction = [...timeline]
    .reverse()
    .find((action) => action.action === "REQUEST_UPDATE");

  setText(
    "#detailUpdateContent",
    updateAction?.comment ||
      "HR đã yêu cầu bổ sung hồ sơ. Vui lòng cập nhật nội dung và gửi lại đơn.",
  );
};

const renderRejectionDocument = (request, rejectAction) => {
  const container = document.getElementById("detailRejectionDocument");
  if (!container) return;

  const showDoc = Boolean(rejectAction && request && !isUploadedFileRequest(request));
  container.classList.toggle("hidden", !showDoc);
  if (!showDoc) return;

  setText(
    "#detailRejectionDocumentTitle",
    `${requestDocumentTitle(request)} • ${requestDocumentTemplateLabel(request)}`,
  );

  const content = document.getElementById("detailRejectionDocumentContent");
  if (content) content.innerHTML = getRequestDocumentHtml(request);
};

const canViewHrProfile = () =>
  state.currentUser?.role_id === "HR_ADMIN" &&
  (hasPermission("HR.PROFILE_MANAGE", state.currentUser) ||
    hasPermission("HR.PROFILE_VIEW", state.currentUser));

const renderHrActions = (request) => {
  const section = document.getElementById("detailHrActionsSection");
  const isSelf =
    Number(request.employee_id) === Number(state.currentUser?.employee_id);
  const visible =
    canViewHrProfile() && request.status === "PENDING_HR" && !isSelf;
  section?.classList.toggle("hidden", !visible);
  if (!visible) return;

  setText(
    "#btnHrForwardDetail",
    request.request_type === "RESIGNATION" ? "Trình Giám đốc" : "Duyệt đơn",
  );

  const hasSupplement =
    request.has_pending_supplement === true ||
    Number(request.has_pending_supplement) === 1;
  document.getElementById("btnHrReceiveDetail")?.classList.toggle("hidden", !hasSupplement);
};

const renderManagerActions = (request) => {
  const section = document.getElementById("detailManagerActionsSection");
  if (!section) return;
  const isSelf =
    Number(request.employee_id) === Number(state.currentUser?.employee_id);
  const visible =
    state.currentUser?.role_id === "MANAGER" &&
    request.status === "PENDING_DEPARTMENT" &&
    !isSelf;
  section.classList.toggle("hidden", !visible);
};

const renderHrLiquidationSection = (request) => {
  const section = document.getElementById("detailHrLiquidationSection");
  if (!section) return;
  const isHrOrAdmin = ["HR_ADMIN", "SUPER_ADMIN"].includes(
    state.currentUser?.role_id,
  );
  const visible =
    isHrOrAdmin &&
    request.status === "APPROVED" &&
    request.request_type === "RESIGNATION";
  section.classList.toggle("hidden", !visible);
  if (!visible) return;

  if (request.liquidation_id) {
    setText(
      "#detailHrLiquidationTitle",
      `Đã lập đề xuất thanh lý & bàn giao (#${request.liquidation_id})`,
    );
    setText(
      "#detailHrLiquidationSubtitle",
      "Theo dõi trạng thái nhân viên xác nhận bàn giao, Nhân sự/Hành chính kiểm tra và Giám đốc ký hoàn tất.",
    );
    setText("#btnCreateLiquidationFromDetailLabel", "Xem hồ sơ thanh lý & bàn giao");
  } else {
    setText(
      "#detailHrLiquidationTitle",
      "Giám đốc đã ký duyệt — Tự động chuyển về HR",
    );
    setText(
      "#detailHrLiquidationSubtitle",
      "HR vui lòng lập đề xuất thanh lý hợp đồng và bàn giao công việc để nhân viên xác nhận bàn giao.",
    );
    setText(
      "#btnCreateLiquidationFromDetailLabel",
      "Lập đề xuất thanh lý & bàn giao",
    );
  }
};

const REQUEST_SIGNATURE_STAGE_LABELS = {
  SUBMIT: "Người làm đơn",
  PENDING_DEPARTMENT: "Trưởng phòng",
  PENDING_HR: "HR",
  PENDING_DIRECTOR: "Giám đốc",
};

const renderRequestSignatures = (request) => {
  const section = document.getElementById("detailSignaturesSection");
  const container = document.getElementById("detailSignaturesList");
  if (!section || !container) return;

  const signatures = Array.isArray(request.signatures) ? request.signatures : [];
  section.classList.toggle("hidden", !signatures.length);
  if (!signatures.length) return;

  container.innerHTML = signatures
    .map((sig) => {
      const src = String(sig.signature_data || "");
      const valid = /^data:image\/(png|jpeg|webp);base64,/.test(src);
      const stageLabel =
        REQUEST_SIGNATURE_STAGE_LABELS[sig.stage] || sig.role_id || "Người ký";
      return `
        <div class="rounded-lg border border-surface-variant bg-surface-container-low/50 p-space-sm flex flex-col justify-between gap-2">
          <div>
            <p class="font-label-md text-label-md font-bold text-on-surface">${escapeHtml(stageLabel)}</p>
            <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(sig.signer_name || "—")}</p>
            <p class="font-label-sm text-label-sm text-outline">${formatDateTime(sig.signed_at)}</p>
          </div>
          <div class="h-16 rounded border border-surface-variant bg-white flex items-center justify-center p-1">
            ${
              valid
                ? `<img src="${src}" alt="Chữ ký ${escapeHtml(sig.signer_name || "")}" class="max-h-14 max-w-full object-contain" />`
                : `<span class="font-label-sm text-label-sm text-outline">Chưa có ảnh chữ ký</span>`
            }
          </div>
        </div>
      `;
    })
    .join("");
};

const renderDirectorActions = (request) => {
  const section = document.getElementById("detailDirectorActionsSection");
  if (!section) return;

  const isSelf =
    Number(request.employee_id) === Number(state.currentUser?.employee_id);
  const visible =
    state.currentUser?.role_id === "DIRECTOR" &&
    request.status === "PENDING_DIRECTOR" &&
    !isSelf;

  section.classList.toggle("hidden", !visible);
};

const runDetailHrAction = async (action, button, message) => {
  const id = state.request?.id;
  if (!id) return;

  hideNotice();
  const originalHtml = button.innerHTML;
  button.disabled = true;
  button.innerHTML = "<span>Đang xử lý...</span>";

  try {
    const response = await api.post(`/employee-requests/${id}/${action}`, {
      note: "",
    });
    const nextStatus = response.data?.data?.status;
    const successMessage =
      nextStatus === "PENDING_DIRECTOR"
        ? `Đã trình Giám đốc đơn #${id}.`
        : message(`#${id}`);
    showNotice(successMessage, false);
    await loadDetail(id);
  } catch (error) {
    showNotice(
      error.response?.data?.message || "Không thể thực hiện thao tác. Vui lòng thử lại.",
      true,
    );
  } finally {
    button.disabled = false;
    button.innerHTML = originalHtml;
  }
};

const runManagerApprove = async (button) => {
  const id = state.request?.id;
  if (!id) return;

  hideNotice();
  const originalHtml = button.innerHTML;
  button.disabled = true;
  button.innerHTML = "<span>Đang chuyển Giám đốc...</span>";

  try {
    await api.post(`/employee-requests/${id}/approve`, {
      note: "Trưởng phòng tiếp nhận và chuyển lên Giám đốc",
    });
    await loadDetail(id);
    showNotice(`Đã tiếp nhận và chuyển đơn #${id} lên Giám đốc.`, false);
  } catch (error) {
    showNotice(
      errorMessage(error, "Không thể tiếp nhận và chuyển đơn. Vui lòng thử lại."),
      true,
    );
  } finally {
    button.disabled = false;
    button.innerHTML = originalHtml;
  }
};

const runDirectorApprove = async (button) => {
  const id = state.request?.id;
  if (!id) return;

  hideNotice();
  const originalHtml = button.innerHTML;
  button.disabled = true;
  button.innerHTML = "<span>Đang ký duyệt...</span>";

  try {
    await api.post(`/employee-requests/${id}/approve`, {
      note: "Giám đốc tiếp nhận và ký duyệt",
    });
    await loadDetail(id);
    const isResignation = state.request?.request_type === "RESIGNATION";
    showNotice(
      isResignation
        ? `Giám đốc đã ký duyệt đơn #${id} và tự động chuyển về HR lập đề xuất thanh lý & bàn giao.`
        : `Giám đốc đã ký duyệt đơn #${id}.`,
      false,
    );
  } catch (error) {
    const msg = errorMessage(error, "Không thể duyệt đơn. Vui lòng thử lại.");
    showNotice(msg, true);
    if (msg.toLowerCase().includes("chữ ký")) openSignatureModal();
  } finally {
    button.disabled = false;
    button.innerHTML = originalHtml;
  }
};

const showDirectorRejectError = (message) => {
  const error = document.getElementById("directorRejectError");
  if (!error) return;
  error.textContent = message;
  error.classList.remove("hidden");
};

const hideDirectorRejectError = () => {
  const error = document.getElementById("directorRejectError");
  if (!error) return;
  error.textContent = "";
  error.classList.add("hidden");
};

const renderDirectorRejectSummary = (request) => {
  const container = document.getElementById("directorRejectSummary");
  if (!container) return;

  if (!request) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }

  const employeeName = request.full_name_at_submit || request.full_name || "—";
  const employeeCode = request.employee_code_at_submit || request.employee_code || "—";
  const departmentName = request.department_name_at_submit || request.department_name || "—";
  const requestTypeLabel = REQUEST_TYPES[request.request_type] || request.request_type || "—";
  const statusMeta = STATUS_META[request.status] || {
    label: request.status || "—",
    badge: "bg-surface-container-high text-on-surface-variant",
  };

  const fields = [
    ["Phòng ban", departmentName],
    ...(request.profile_position_title ? [["Chức danh", request.profile_position_title]] : []),
    ["Loại đơn", requestTypeLabel],
    ["Ngày gửi", formatDateTime(request.submitted_at)],
  ];

  const reasonHtml = request.reason
    ? `
      <div class="mt-space-xs pt-space-xs border-t border-surface-variant">
        <span class="font-label-sm text-label-sm text-on-surface-variant block">Lý do gửi đơn</span>
        <p class="font-body-sm text-body-sm text-on-surface whitespace-pre-wrap max-h-24 overflow-y-auto mt-0.5">${escapeHtml(request.reason)}</p>
      </div>
    `
    : "";

  container.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-space-xs">
      <div class="flex flex-wrap items-center gap-space-xs">
        <span class="font-body-md text-body-md font-bold text-on-surface">${escapeHtml(employeeName)}</span>
        <span class="inline-flex items-center rounded bg-surface-container-high px-2 py-0.5 font-label-sm text-label-sm text-on-surface-variant">${escapeHtml(employeeCode)}</span>
      </div>
      <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${statusMeta.badge}">
        <span class="w-1.5 h-1.5 rounded-full bg-current opacity-70"></span>
        ${escapeHtml(statusMeta.label)}
      </span>
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-space-md gap-y-space-xs mt-space-xs">
      ${fields
        .map(
          ([label, value]) => `
            <div class="text-body-sm font-body-sm">
              <span class="text-on-surface-variant">${escapeHtml(label)}:</span>
              <span class="font-medium text-on-surface ml-1">${escapeHtml(value)}</span>
            </div>
          `,
        )
        .join("")}
    </div>
    ${reasonHtml}
  `;
  container.classList.remove("hidden");
};

const renderDirectorRejectDocument = (request) => {
  const preview = document.getElementById("directorRejectDocumentPreview");
  if (!preview) return;

  const showDoc = Boolean(request && !isUploadedFileRequest(request));
  preview.classList.toggle("hidden", !showDoc);
  if (!showDoc) return;

  setText("#directorRejectDocumentTitle", requestDocumentTitle(request));
  setText(
    "#directorRejectDocumentTemplate",
    requestDocumentTemplateLabel(request),
  );

  const content = document.getElementById("directorRejectDocumentContent");
  if (content) content.innerHTML = getRequestDocumentHtml(request);
};

const openDirectorRejectModal = () => {
  const modal = document.getElementById("modal-director-reject-request");
  const form = document.getElementById("directorRejectRequestForm");
  if (!modal || !form) return;

  const request = state.request;
  const id = request?.id ?? "—";
  const employeeName = request?.full_name_at_submit || request?.full_name || "";
  const employeeCode = request?.employee_code_at_submit || request?.employee_code || "";
  const subtitle = employeeName
    ? `Đơn #${id} • ${employeeName}${employeeCode ? ` (${employeeCode})` : ""}`
    : `Đơn #${id}`;

  form.reset();
  hideDirectorRejectError();
  setText("#directorRejectSubtitle", subtitle);
  renderDirectorRejectSummary(request);
  renderDirectorRejectDocument(request);
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

const closeDirectorRejectModal = () => {
  const modal = document.getElementById("modal-director-reject-request");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const submitDirectorReject = async (event) => {
  event.preventDefault();
  const id = state.request?.id;
  if (!id) return;

  hideDirectorRejectError();
  const reason = document.getElementById("directorRejectReason")?.value.trim();
  if (!reason) {
    showDirectorRejectError("Vui lòng nhập lý do từ chối.");
    return;
  }

  const button = document.getElementById("btnConfirmDirectorReject");
  const originalHtml = button?.innerHTML || "";
  if (button) {
    button.disabled = true;
    button.innerHTML = "<span>Đang gửi...</span>";
  }

  try {
    await api.post(`/employee-requests/${id}/reject`, {
      reject_reason: reason,
    });
    closeDirectorRejectModal();
    await loadDetail(id);
    showNotice(`Đã từ chối đơn #${id}.`, false);
  } catch (error) {
    showDirectorRejectError(
      errorMessage(error, "Không thể từ chối đơn. Vui lòng thử lại."),
    );
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = originalHtml;
    }
  }
};

const buildFallbackProfileFromRequest = (request) => {
  const code = request.employee_code || request.employee_code_at_submit;
  return {
    id: request.employee_id,
    employee_code: code,
    employee_code_at_submit: request.employee_code_at_submit,
    full_name: request.full_name_at_submit || request.full_name,
    department_name: request.department_name_at_submit || request.department_name,
    position_title: request.profile_position_title,
    position_name: request.profile_position_title,
    work_status: request.profile_work_status,
    hire_date: request.profile_hire_date,
    phone: request.profile_phone,
    email: request.profile_email,
    grade_level: request.profile_grade_level,
    citizen_id: request.profile_citizen_id,
  };
};

const fetchProfileByEmployee = async (request) => {
  const fallback = buildFallbackProfileFromRequest(request);
  const canViewDirectory =
    hasPermission("HR.PROFILE_MANAGE", state.currentUser) ||
    hasPermission("HR.PROFILE_VIEW", state.currentUser);
  if (!canViewDirectory) {
    return fallback;
  }
  const code = request.employee_code || request.employee_code_at_submit;
  try {
    const response = await api.get("/employees", {
      timeout: 10000,
      params: {
        status: "ALL",
        ...(code ? { keyword: code } : {}),
      },
    });
    const raw = response.data?.data;
    const employees = Array.isArray(raw)
      ? raw
      : raw?.employees || raw?.items || response.data?.employees || [];
    return (
      employees.find(
        (employee) => Number(employee.id) === Number(request.employee_id),
      ) ||
      employees.find((employee) => employee.employee_code === code) ||
      fallback
    );
  } catch {
    return fallback;
  }
};

const fetchContractsByEmployee = async (request) => {
  const code = request.employee_code || request.employee_code_at_submit;
  const response = await api.get("/contracts", {
    timeout: 10000,
    params: code ? { keyword: code } : {},
  });
  const contracts =
    response.data?.contracts ||
    response.data?.data?.contracts ||
    (Array.isArray(response.data?.data) ? response.data.data : []) ||
    [];
  return contracts.filter(
    (contract) =>
      Number(contract.employee_id) === Number(request.employee_id) ||
      contract.employee_code === code,
  );
};

const fetchLeaveBalance = async (request) => {
  const response = await api.get("/leave/balances", {
    timeout: 10000,
    params: {
      employee_id: request.employee_id,
      year: new Date().getFullYear(),
    },
  });
  const data = response.data?.data;
  if (Array.isArray(data)) return data[0] || null;
  if (Array.isArray(data?.balances)) return data.balances[0] || null;
  if (Array.isArray(data?.items)) return data.items[0] || null;
  return data?.balance || data || null;
};

const fetchLeaveRequests = async (request) => {
  const response = await api.get("/leave/requests", {
    timeout: 10000,
    params: { employee_id: request.employee_id },
  });
  const data = response.data?.data;
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.requests)) return data.requests;
  if (Array.isArray(data?.items)) return data.items;
  return [];
};

const settledValue = (result, fallback = null) =>
  result?.status === "fulfilled" ? result.value : fallback;

const settledError = (result, fallback) =>
  result?.status === "rejected" ? errorMessage(result.reason, fallback) : null;

const hrNoteBlock = (title, message) => `
  <div class="rounded-lg border border-surface-variant p-space-md">
    <h3 class="font-label-lg text-label-lg font-bold text-on-surface mb-1">${escapeHtml(title)}</h3>
    <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(message)}</p>
  </div>
`;

const renderHrInfoBlock = (employee, error, isHr = false) => {
  if (error) return hrNoteBlock("Thông tin hồ sơ", error);
  if (!employee) {
    return hrNoteBlock("Thông tin hồ sơ", "Không tìm thấy hồ sơ nhân viên tương ứng.");
  }

  const rows = [
    ["Họ tên", employee.full_name],
    ["Mã nhân viên", employee.employee_code],
    ["Chức danh", employee.position_title || employee.position_name],
    ["Phòng ban", employee.department_name],
    [
      "Trạng thái",
      WORK_STATUS_LABEL[employee.work_status] || employee.work_status,
    ],
    ["Ngày vào làm", formatDate(employee.hire_date)],
    ["Điện thoại", employee.phone],
    ["Email", employee.email],
    ["Cấp bậc", employee.grade_level],
  ];
  if (isHr) rows.push(["CCCD/Hộ chiếu", employee.citizen_id]);

  return `
    <div class="rounded-lg border border-surface-variant p-space-md">
      <h3 class="font-label-lg text-label-lg font-bold text-on-surface mb-space-sm">
        Thông tin hồ sơ
      </h3>
      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-space-md">
        ${rows
          .map(
            ([label, value]) => `
              <div>
                <p class="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">${escapeHtml(label)}</p>
                <p class="font-body-md text-body-md text-on-surface font-semibold">${escapeHtml(value ?? "—")}</p>
              </div>
            `,
          )
          .join("")}
      </div>
    </div>
  `;
};

const renderHrContractsBlock = (
  contracts,
  error,
  canView,
  preferredCurrent = null,
) => {
  if (!canView) {
    return hrNoteBlock(
      "Hợp đồng hiện tại",
      "Bạn không có quyền xem hợp đồng của nhân viên.",
    );
  }
  if (error) return hrNoteBlock("Hợp đồng hiện tại", error);

  const list = Array.isArray(contracts) ? contracts : [];
  const current = preferredCurrent || pickCurrentContract(list);

  if (!current) {
    return hrNoteBlock("Hợp đồng hiện tại", "Không có hợp đồng nào được ghi nhận.");
  }

  const currentMeta = CONTRACT_STATUS_META[current.status] || {
    label: current.status || "—",
    badge: "bg-surface-container-high text-on-surface-variant",
  };
  const currentSalary =
    current.signed_salary != null
      ? ` • ${formatMoney(current.signed_salary)}`
      : "";
  const others = list
    .filter((item) => Number(item.id) !== Number(current.id))
    .slice(0, 2);

  return `
    <div class="rounded-lg border border-surface-variant p-space-md">
      <h3 class="font-label-lg text-label-lg font-bold text-on-surface mb-space-sm">
        Hợp đồng hiện tại
      </h3>
      <div class="rounded-lg border border-primary/30 bg-primary-fixed/25 px-space-md py-space-sm flex flex-col sm:flex-row sm:items-center justify-between gap-space-sm">
        <div>
          <p class="font-body-md text-body-md font-bold text-on-surface">
            ${escapeHtml(current.contract_code || "Hợp đồng")} • ${escapeHtml(contractTypeLabel(current.contract_type))}
          </p>
          <p class="font-label-sm text-label-sm text-on-surface-variant mt-0.5">
            ${escapeHtml(formatContractPeriod(current))}${escapeHtml(currentSalary)}
          </p>
        </div>
        <span class="inline-flex items-center self-start sm:self-center rounded-full px-2.5 py-0.5 font-label-sm text-label-sm shrink-0 ${currentMeta.badge}">
          ${escapeHtml(currentMeta.label)}
        </span>
      </div>
      ${
        others.length
          ? `
            <div class="mt-space-sm flex flex-col gap-space-xs">
              <p class="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">Hợp đồng khác</p>
              ${others
                .map((contract) => {
                  const meta = CONTRACT_STATUS_META[contract.status] || {
                    label: contract.status || "—",
                    badge: "bg-surface-container-high text-on-surface-variant",
                  };
                  const salaryText =
                    contract.signed_salary != null
                      ? ` • ${formatMoney(contract.signed_salary)}`
                      : "";
                  return `
                    <div class="flex items-center justify-between gap-space-sm rounded bg-surface-container-low px-space-sm py-space-xs">
                      <div>
                        <p class="font-body-md text-body-md font-semibold text-on-surface">
                          ${escapeHtml(contract.contract_code || "Hợp đồng")} • ${escapeHtml(contractTypeLabel(contract.contract_type))}
                        </p>
                        <p class="font-label-sm text-label-sm text-on-surface-variant">
                          ${escapeHtml(formatContractPeriod(contract))}${escapeHtml(salaryText)}
                        </p>
                      </div>
                      <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm shrink-0 ${meta.badge}">
                        ${escapeHtml(meta.label)}
                      </span>
                    </div>
                  `;
                })
                .join("")}
            </div>
          `
          : ""
      }
    </div>
  `;
};

const renderHrLeaveBlock = (balance, leaves, balanceError, leaveError, canView) => {
  if (!canView) {
    return hrNoteBlock(
      "Quỹ phép & đơn nghỉ",
      "Bạn không có quyền xem quỹ phép của nhân viên.",
    );
  }

  const balanceContent = balanceError
    ? `<p class="font-body-sm text-body-sm text-error">${escapeHtml(balanceError)}</p>`
    : balance
      ? `
        <div class="grid grid-cols-3 gap-space-xs">
          ${[
            ["Quỹ năm", balance.annual_quota],
            ["Đã dùng", balance.used_days],
            ["Còn lại", balance.remaining_days],
          ]
            .map(
              ([label, value]) => `
                <div class="rounded bg-surface-container-low px-space-sm py-space-xs text-center">
                  <p class="font-label-sm text-label-sm text-on-surface-variant">${escapeHtml(label)}</p>
                  <p class="font-headline-sm text-headline-sm font-bold text-on-surface">${value ?? "—"}</p>
                </div>
              `,
            )
            .join("")}
        </div>
      `
      : `<p class="font-body-sm text-body-sm text-on-surface-variant">Chưa có dữ liệu quỹ phép cho năm hiện tại.</p>`;

  const leaveContent = leaveError
    ? `<p class="font-body-sm text-body-sm text-error">${escapeHtml(leaveError)}</p>`
    : (leaves || []).length
      ? `
        <div class="flex flex-col gap-space-xs">
          ${[...leaves]
            .sort((a, b) => String(b.from_date).localeCompare(String(a.from_date)))
            .slice(0, 3)
            .map((leave) => {
              const meta = LEAVE_STATUS_META[leave.status] || {
                label: leave.status || "—",
                badge: "bg-surface-container-high text-on-surface-variant",
              };
              return `
                <div class="flex items-center justify-between gap-space-sm rounded bg-surface-container-low px-space-sm py-space-xs">
                  <div>
                    <p class="font-body-md text-body-md font-semibold text-on-surface">
                      ${escapeHtml(leave.request_code || leave.leave_type || "Đơn nghỉ")}
                    </p>
                    <p class="font-label-sm text-label-sm text-on-surface-variant">
                      ${formatDate(leave.from_date)} — ${formatDate(leave.to_date)} • ${leave.total_days ?? "—"} ngày
                    </p>
                  </div>
                  <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm ${meta.badge}">
                    ${escapeHtml(meta.label)}
                  </span>
                </div>
              `;
            })
            .join("")}
        </div>
      `
      : `<p class="font-body-sm text-body-sm text-on-surface-variant">Không có đơn nghỉ nào được ghi nhận.</p>`;

  return `
    <div class="rounded-lg border border-surface-variant p-space-md">
      <h3 class="font-label-lg text-label-lg font-bold text-on-surface mb-space-sm">
        Quỹ phép & đơn nghỉ gần đây
      </h3>
      <div class="flex flex-col gap-space-sm">
        ${balanceContent}
        ${leaveContent}
      </div>
    </div>
  `;
};

const renderHrProfile = async (request) => {
  const section = document.getElementById("detailHrProfileSection");
  const initialContent = document.getElementById("detailHrProfileContent");
  if (!section || !initialContent || !state.currentUser) {
    section?.classList.add("hidden");
    return;
  }

  const isHr = canViewHrProfile();
  section.classList.remove("hidden");
  setText(
    "#detailHrProfileSubtitle",
    "Dữ liệu hiện tại từ hồ sơ nhân sự, hợp đồng và quỹ phép.",
  );
  setText(
    "#detailHrProfileEmployee",
    `${request.full_name_at_submit || request.full_name || "—"} (${request.employee_code_at_submit || request.employee_code || "—"})`,
  );

  const sequence = state.requestSeq;
  const canViewContracts =
    isHr && hasPermission("HR.CONTRACT_MANAGE", state.currentUser);
  const canViewLeave = hasPermission("ESS.SELF_PROFILE", state.currentUser);
  const backendContracts = Array.isArray(request.contracts)
    ? request.contracts
    : [];
  const hasBackendContracts =
    backendContracts.length > 0 || Boolean(request.current_contract);
  const initialContracts = backendContracts.length
    ? backendContracts
    : request.current_contract
      ? [request.current_contract]
      : [];

  // Render immediately from request snapshot so the panel never stays stuck on a loading placeholder
  initialContent.innerHTML = [
    renderHrInfoBlock(buildFallbackProfileFromRequest(request), null, isHr),
    renderHrContractsBlock(
      initialContracts,
      null,
      hasBackendContracts || canViewContracts,
      request.current_contract || null,
    ),
    hrNoteBlock("Quỹ phép & đơn nghỉ gần đây", "Đang tải quỹ phép và lịch sử nghỉ..."),
  ].join("");

  try {
    const [profileResult, contractsResult, balanceResult, leaveResult] =
      await Promise.allSettled([
        fetchProfileByEmployee(request),
        hasBackendContracts
          ? Promise.resolve(initialContracts)
          : canViewContracts
            ? fetchContractsByEmployee(request)
            : Promise.resolve([]),
        canViewLeave ? fetchLeaveBalance(request) : Promise.resolve(null),
        canViewLeave ? fetchLeaveRequests(request) : Promise.resolve([]),
      ]);

    if (sequence !== state.requestSeq) return;
    const liveContent = document.getElementById("detailHrProfileContent");
    if (!liveContent) return;

    const blocks = [
      renderHrInfoBlock(
        settledValue(profileResult) || buildFallbackProfileFromRequest(request),
        settledError(profileResult, "Không thể tải hồ sơ nhân viên."),
        isHr,
      ),
      renderHrContractsBlock(
        settledValue(contractsResult, initialContracts),
        settledError(contractsResult, "Không thể tải hợp đồng lao động."),
        true,
        request.current_contract || null,
      ),
      renderHrLeaveBlock(
        settledValue(balanceResult),
        settledValue(leaveResult, []),
        settledError(balanceResult, "Không thể tải quỹ phép."),
        settledError(leaveResult, "Không thể tải đơn nghỉ."),
        canViewLeave,
      ),
    ];
    liveContent.innerHTML = blocks.join("");
  } catch (error) {
    if (sequence !== state.requestSeq) return;
    const liveContent = document.getElementById("detailHrProfileContent");
    if (!liveContent) return;
    liveContent.innerHTML = [
      renderHrInfoBlock(buildFallbackProfileFromRequest(request), null, isHr),
      renderHrContractsBlock(
        initialContracts,
        null,
        true,
        request.current_contract || null,
      ),
      hrNoteBlock(
        "Quỹ phép & đơn nghỉ gần đây",
        errorMessage(error, "Không thể tải dữ liệu quỹ phép."),
      ),
    ].join("");
  }
};

const renderDetail = (request) => {
  state.request = request;

  const loading = document.getElementById("employeeRequestDetailLoading");
  const content = document.getElementById("employeeRequestDetailContent");
  loading?.classList.add("hidden");
  content?.classList.remove("hidden");

  setText("#employeeRequestDetailTitle", request.title || "Chi tiết đơn từ");
  setText("#employeeRequestDetailCode", `#${request.id}`);
  setText(
    "#employeeRequestDetailUpdatedAt",
    `Cập nhật lúc ${formatDateTime(request.updated_at)}`,
  );

  const statusEl = document.getElementById("employeeRequestDetailStatus");
  if (statusEl) statusEl.innerHTML = statusBadge(request.status);

  renderProgressSteps(request);

  setText("#detailType", REQUEST_TYPES[request.request_type] || request.request_type || "—");

  const employeeName =
    request.full_name_at_submit || request.full_name || "—";
  const employeeCode =
    request.employee_code_at_submit || request.employee_code || "—";
  const departmentName =
    request.department_name_at_submit || request.department_name || "—";

  setText("#detailEmployee", `${employeeName} (${employeeCode})`);
  setText("#detailDepartment", departmentName);
  setText("#detailSubmittedAt", formatDateTime(request.submitted_at));
  setText("#detailReason", request.reason || "—");

  const uploadedOnly = isUploadedFileRequest(request);
  const documentSection = document.getElementById("detailDocumentSection");
  documentSection?.classList.toggle("hidden", uploadedOnly);
  const documentContent = document.getElementById("detailDocumentContent");
  if (uploadedOnly) {
    if (documentContent) documentContent.innerHTML = "";
  } else {
    setText("#detailDocumentTitle", requestDocumentTitle(request));
    setText("#detailDocumentTemplate", requestDocumentTemplateLabel(request));
    if (documentContent) documentContent.innerHTML = getRequestDocumentHtml(request);
  }

  renderManagerActions(request);
  renderHrActions(request);
  renderDirectorActions(request);
  renderHrLiquidationSection(request);
  renderRequestSignatures(request);
  renderHrProfile(request);

  const timeline = Array.isArray(request.timeline) ? request.timeline : [];
  const rejectAction = [...timeline]
    .reverse()
    .find((action) => action.action === "REJECT");
  const rejectionBox = document.getElementById("detailRejectionBox");
  rejectionBox?.classList.toggle("hidden", !rejectAction);
  setText("#detailRejectionReason", rejectAction?.comment || "");
  renderRejectionDocument(request, rejectAction);

  renderResubmitSection(request);
  renderAttachments(request);
  renderApprovalHistory(request);
};

const loadDetail = async (id) => {
  const sequence = ++state.requestSeq;
  hideNotice();

  const loading = document.getElementById("employeeRequestDetailLoading");
  const content = document.getElementById("employeeRequestDetailContent");
  loading?.classList.remove("hidden");
  content?.classList.add("hidden");

  try {
    const response = await api.get(`/employee-requests/${id}`);
    if (sequence !== state.requestSeq) return;

    const data = response.data?.data;
    if (!data) throw new Error("Không có dữ liệu chi tiết đơn");

    renderDetail(data);
  } catch (error) {
    if (sequence !== state.requestSeq) return;

    const message =
      error.response?.data?.message || "Không thể tải chi tiết đơn từ.";
    showNotice(message, true);
    loading.textContent = message;
  }
};

const bindOnce = (element, event, handler) => {
  if (!element || element.dataset.bound === "1") return;
  element.dataset.bound = "1";
  element.addEventListener(event, handler);
};

const openDetailDocument = () => {
  const request = state.request;
  if (!request) return;

  const templateId =
    request.document_template_code ||
    (request.request_type === "TEMPORARY_LEAVE"
      ? "temporary-leave"
      : "resignation");
  const title = request.document_title || requestDocumentTitle(request);
  let content = request.document_content_json || null;
  if (typeof content === "string") {
    try {
      content = JSON.parse(content);
    } catch (error) {
      content = null;
    }
  }

  const draft = {
    type: request.request_type,
    template_id: templateId,
    title,
    number: "",
    meta: { title, number: "" },
    content: null,
    html: getRequestDocumentHtml(request),
    saved_at: new Date().toISOString(),
  };
  const context = {
    type: request.request_type,
    template_id: templateId,
    draft_key: DETAIL_DOCUMENT_DRAFT_KEY,
    return_hash: window.location.hash || `#/don-tu/${request.id}`,
    return_key: "hrm.employeeRequest.reopenDetail",
    read_only: true,
  };

  try {
    sessionStorage.setItem(DETAIL_DOCUMENT_DRAFT_KEY, JSON.stringify(draft));
    sessionStorage.setItem(DETAIL_DOCUMENT_CONTEXT_KEY, JSON.stringify(context));
  } catch (error) {
    showNotice("Không thể mở văn bản. Vui lòng thử lại.", true);
    return;
  }

  window.location.hash = "#/soan-van-ban/don-tu";
};

const submitResubmit = async (event, id) => {
  event.preventDefault();
  hideNotice();

  const responseNote = document.getElementById("detailResponseNote")?.value.trim();
  const reason = document.getElementById("detailUpdatedReason")?.value.trim();

  if (!responseNote) {
    showNotice("Vui lòng nhập nội dung bổ sung.", true);
    return;
  }

  const attachmentFiles = Array.from(
    document.getElementById("detailResubmitFiles")?.files || [],
  );
  const button = document.getElementById("btnResubmitEmployeeRequest");
  const originalHtml = button?.innerHTML || "";
  if (button) {
    button.disabled = true;
    button.innerHTML = "<span>Đang gửi...</span>";
  }

  try {
    await api.post(`/employee-requests/${id}/resubmit`, {
      response_note: responseNote,
      reason: reason || undefined,
    });
    let uploadWarning = "";
    if (attachmentFiles.length) {
      try {
        await uploadEmployeeRequestFiles(id, attachmentFiles);
      } catch (uploadError) {
        uploadWarning = ` Tải file bổ sung chưa thành công: ${uploadError.response?.data?.message || "vui lòng thử lại sau."}`;
      }
    }
    await loadDetail(id);
    showNotice(`Đã gửi lại hồ sơ.${uploadWarning}`, Boolean(uploadWarning));
  } catch (error) {
    showNotice(
      error.response?.data?.message || "Không thể gửi lại hồ sơ. Vui lòng thử lại.",
      true,
    );
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = originalHtml;
    }
  }
};

const bindEvents = (id, user) => {
  const fromApprovals = APPROVER_ROLES.includes(user?.role_id);
  const isHr = user?.role_id === "HR_ADMIN";
  const isDirector = user?.role_id === "DIRECTOR";
  const defaultBackHash = isDirector
    ? "#/giam-doc-don-tu"
    : isHr
      ? "#/hr-don-tu"
      : fromApprovals
        ? "#/duyet-don"
        : "#/don-tu";
  const defaultBackLabel = isDirector
    ? "Đơn chờ Giám đốc duyệt"
    : isHr
      ? "Đơn chờ HR xử lý"
      : fromApprovals
        ? "Trung tâm phê duyệt"
        : "Danh sách đơn từ";
  const currentHash = window.location.hash || `#/don-tu/${id}`;
  const returnTarget = resolveReturnTarget(
    currentHash,
    defaultBackHash,
    defaultBackLabel,
  );
  const backButton = document.getElementById("btnBackEmployeeRequests");

  if (backButton) {
    backButton.innerHTML = `
      <span class="material-symbols-outlined text-[15px]">arrow_back</span>
      <span>${returnTarget.label}</span>
    `;
  }

  bindOnce(backButton, "click", () => {
    window.location.hash = returnTarget.hash;
  });
  bindOnce(document.getElementById("btnReloadEmployeeRequestDetail"), "click", () => {
    loadDetail(id);
  });
  bindOnce(document.getElementById("btnViewDetailDocument"), "click", openDetailDocument);
  bindOnce(document.getElementById("detailAttachmentList"), "click", async (event) => {
    const target = event.target.closest("[data-attachment-id]");
    if (!target) return;
    const fileId = Number(target.dataset.attachmentId);
    if (!fileId) return;

    const attachment = (state.request?.attachments || []).find(
      (item) => Number(item.id) === fileId,
    );
    const requestId = state.request?.id || id;
    const rawFileName =
      attachment?.file_name ||
      target.dataset.fileName ||
      "file";
    const rawFileFormat =
      attachment?.file_format ||
      target.dataset.fileFormat ||
      "";

    const actionBtn = event.target.closest("[data-attachment-action]");
    if (actionBtn?.dataset.attachmentAction === "download") {
      event.preventDefault();
      event.stopPropagation();
      const originalHtml = actionBtn.innerHTML;
      actionBtn.disabled = true;
      actionBtn.innerHTML =
        '<span class="material-symbols-outlined animate-spin text-[16px]">progress_activity</span><span>Đang tải...</span>';
      try {
        await downloadRequestAttachment(
          requestId,
          fileId,
          rawFileName,
          rawFileFormat,
        );
      } catch (error) {
        const message = await extractBlobErrorMessage(
          error,
          "Không thể tải file đính kèm.",
        );
        showNotice(message, true);
      } finally {
        actionBtn.disabled = false;
        actionBtn.innerHTML = originalHtml;
      }
      return;
    }

    void viewRequestAttachment(
      requestId,
      fileId,
      rawFileName,
      rawFileFormat,
    );
  });
  bindOnce(document.getElementById("btnCloseDetailAttachmentViewer"), "click", closeAttachmentViewer);
  bindOnce(document.getElementById("btnOpenDetailAttachmentNewTab"), "click", () => {
    if (state.attachmentViewerUrl) {
      window.open(state.attachmentViewerUrl, "_blank", "noopener");
    }
  });
  bindOnce(
    document.getElementById("btnDownloadDetailAttachmentViewer"),
    "click",
    async (event) => {
      const file = state.attachmentViewerFile;
      if (!file) return;
      const button = event.currentTarget;
      const originalHtml = button?.innerHTML || "";
      if (button && !state.attachmentViewerBlob) {
        button.disabled = true;
        button.innerHTML =
          '<span class="material-symbols-outlined animate-spin text-[16px]">progress_activity</span><span>Đang tải...</span>';
      }
      try {
        await downloadRequestAttachment(
          file.requestId,
          file.fileId,
          file.fileName,
          file.fileFormat,
          { cachedBlob: state.attachmentViewerBlob },
        );
      } catch (error) {
        const message = await extractBlobErrorMessage(
          error,
          "Không thể tải file đính kèm.",
        );
        setText(
          "#detailAttachmentViewerMeta",
          `${file.fileFormat || "FILE"} • ${message}`,
        );
        showNotice(message, true);
      } finally {
        if (button) {
          button.disabled = false;
          button.innerHTML = originalHtml;
        }
      }
    },
  );
  bindOnce(document.getElementById("detailAttachmentViewer"), "click", (event) => {
    if (event.target === event.currentTarget) closeAttachmentViewer();
  });
  if (!document.body.dataset.reqViewerEscBound) {
    document.body.dataset.reqViewerEscBound = "1";
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const viewer = document.getElementById("detailAttachmentViewer");
      if (viewer && !viewer.classList.contains("hidden")) {
        closeAttachmentViewer();
      }
    });
  }
  bindOnce(document.getElementById("btnHrCheckDetail"), "click", (event) => {
    runDetailHrAction("check", event.currentTarget, (label) => `Đã kiểm tra hồ sơ đơn ${label}.`);
  });
  bindOnce(document.getElementById("btnHrReceiveDetail"), "click", (event) => {
    runDetailHrAction("receive", event.currentTarget, (label) => `Đã tiếp nhận hồ sơ bổ sung đơn ${label}.`);
  });
  bindOnce(document.getElementById("btnHrForwardDetail"), "click", (event) => {
    runDetailHrAction("approve", event.currentTarget, (label) => `Đã duyệt đơn ${label}.`);
  });
  bindOnce(document.getElementById("btnManagerApproveDetail"), "click", (event) => {
    runManagerApprove(event.currentTarget);
  });
  bindOnce(document.getElementById("btnManagerRejectDetail"), "click", openDirectorRejectModal);
  bindOnce(document.getElementById("btnManagerSignatureDetail"), "click", () => {
    openSignatureModal();
  });
  bindOnce(document.getElementById("btnDirectorSignatureDetail"), "click", () => {
    openSignatureModal();
  });
  bindOnce(document.getElementById("btnCreateLiquidationFromDetail"), "click", () => {
    const req = state.request;
    if (!req) return;
    if (req.liquidation_id) {
      window.location.hash = `#/chi-tiet-thanh-ly/${req.liquidation_id}`;
    } else {
      window.location.hash = `#/thanh-ly-hop-dong?from_request=${req.id}`;
    }
  });
  bindOnce(document.getElementById("btnDirectorApproveDetail"), "click", (event) => {
    runDirectorApprove(event.currentTarget);
  });
  bindOnce(document.getElementById("btnDirectorRejectDetail"), "click", openDirectorRejectModal);
  bindOnce(document.getElementById("btnCloseDirectorReject"), "click", closeDirectorRejectModal);
  bindOnce(document.getElementById("btnCancelDirectorReject"), "click", closeDirectorRejectModal);
  bindOnce(document.getElementById("directorRejectRequestForm"), "submit", submitDirectorReject);

  const rejectModal = document.getElementById("modal-director-reject-request");
  bindOnce(rejectModal, "click", (event) => {
    if (event.target === rejectModal) closeDirectorRejectModal();
  });

  bindOnce(document.getElementById("detailResubmitForm"), "submit", (event) => {
    submitResubmit(event, id);
  });
};

export const initEmployeeRequestDetail = (
  user = getCurrentUser(),
  id,
) => {
  if (!user) {
    logout();
    return;
  }
  if (!id) {
    window.location.hash = "#/don-tu";
    return;
  }

  ensureViewMounted();
  if (!window.__HRM_SPA__) setupShell(user);

  state.currentUser = user;
  bindEvents(id, user);
  loadDetail(id);
};
