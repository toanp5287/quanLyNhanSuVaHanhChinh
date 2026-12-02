import employeeRequestsHtml from "../pages/employee-requests.html?raw";
import api, { uploadEmployeeRequestFiles } from "../services/api.js";
import { getCurrentUser, logout } from "../services/auth.service.js";
import { openSignatureModal, setupShell } from "./home.js";

const REQUEST_FORM_DRAFT_KEY = "hrm.employeeRequest.formDraft";
const REQUEST_DOCUMENT_DRAFT_KEY = "hrm.employeeRequest.documentDraft";
const REQUEST_DOCUMENT_CONTEXT_KEY = "hrm.documentEditor.requestContext";
const REQUEST_REOPEN_KEY = "hrm.employeeRequest.reopenForm";

export const ACTIVE_STATUSES = [
  "DRAFT",
  "PENDING_DEPARTMENT",
  "PENDING_HR",
  "WAITING_EMPLOYEE_UPDATE",
  "PENDING_DIRECTOR",
];

export const REQUEST_TYPES = {
  RESIGNATION: "Đơn xin nghỉ việc",
  TEMPORARY_LEAVE: "Đơn xin tạm nghỉ",
};

export const STATUS_META = {
  DRAFT: {
    label: "Nháp",
    badge: "bg-surface-container-high text-on-surface-variant",
  },
  PENDING_DEPARTMENT: {
    label: "Chờ Trưởng phòng tiếp nhận",
    badge: "bg-amber-100 text-amber-700",
  },
  PENDING_HR: {
    label: "Chờ HR duyệt",
    badge: "bg-blue-100 text-blue-700",
  },
  WAITING_EMPLOYEE_UPDATE: {
    label: "Chờ bổ sung hồ sơ",
    badge: "bg-orange-100 text-orange-700",
  },
  PENDING_DIRECTOR: {
    label: "Chờ Giám đốc ký duyệt",
    badge: "bg-indigo-100 text-indigo-700",
  },
  APPROVED: {
    label: "Giám đốc đã ký duyệt",
    badge: "bg-emerald-100 text-emerald-700",
  },
  REJECTED: {
    label: "Từ chối",
    badge: "bg-red-100 text-red-700",
  },
  CANCELLED: {
    label: "Đã hủy",
    badge: "bg-surface-container-high text-on-surface-variant",
  },
};

const state = {
  requests: [],
  summary: {},
  type: "ALL",
  status: "ALL",
  keyword: "",
  fromDate: "",
  toDate: "",
  requestSeq: 0,
  searchTimer: null,
  formType: "RESIGNATION",
  mySignature: null,
  selectedFiles: [],
  fileViewerSeq: 0,
  fileViewerUrl: null,
};

export const getEmployeeRequestTypeFromHash = (
  hash = window.location.hash,
) => {
  if (hash === "#/don-tu/nghi-viec" || hash === "#/don-tu/tam-nghi") {
    return "RESIGNATION";
  }
  return "ALL";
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

const REQUEST_FILE_MAX_FILES = 5;
const REQUEST_FILE_MAX_SIZE = 10 * 1024 * 1024;
const REQUEST_FILE_PATTERN = /\.(pdf|docx?|jpe?g|png)$/i;

const formatFileSize = (value) => {
  const size = Number(value || 0);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
};

const requestFileFormat = (file) => {
  const match = String(file?.name || "").match(/\.([a-z0-9]+)$/i);
  return match ? match[1].toUpperCase() : "FILE";
};

const requestFileKey = (file) =>
  `${file.name}-${file.size}-${file.lastModified || 0}`;

const syncSelectedRequestFilesToInput = () => {
  const input = document.getElementById("employeeRequestFiles");
  if (!input) return;
  try {
    const transfer = new DataTransfer();
    state.selectedFiles.forEach((file) => transfer.items.add(file));
    input.files = transfer.files;
  } catch (error) {
    return;
  }
};

const renderSelectedRequestFiles = () => {
  const wrap = document.getElementById("employeeRequestSelectedFilesWrap");
  const list = document.getElementById("employeeRequestSelectedFilesList");
  if (!wrap || !list) return;
  const total = state.selectedFiles.length;
  wrap.classList.toggle("hidden", total === 0);
  wrap.classList.toggle("flex", total > 0);
  setText(
    "#employeeRequestSelectedFilesLabel",
    `File đã chọn (${total}/${REQUEST_FILE_MAX_FILES})`,
  );
  if (!total) {
    list.innerHTML = "";
    return;
  }
  list.innerHTML = state.selectedFiles
    .map((file, index) => {
      const format = requestFileFormat(file);
      return `<div class="flex items-center justify-between gap-space-sm rounded border border-surface-variant bg-surface-container-low px-space-sm py-1.5">
        <span class="flex min-w-0 items-center gap-space-xs">
          <span class="material-symbols-outlined text-primary text-[18px] shrink-0">description</span>
          <span class="min-w-0">
            <span class="block truncate font-body-sm text-body-sm text-on-surface">${escapeHtml(file.name)}</span>
            <span class="font-label-sm text-label-sm text-on-surface-variant">${escapeHtml(format)} • ${formatFileSize(file.size)}</span>
          </span>
        </span>
        <span class="flex shrink-0 items-center gap-space-xs">
          <button class="h-8 px-space-sm rounded border border-primary text-primary hover:bg-primary-fixed font-label-sm text-label-sm inline-flex items-center gap-1" data-request-file-action="view" data-request-file-index="${index}" type="button">
            <span class="material-symbols-outlined text-[16px]">visibility</span>
            <span>Xem</span>
          </button>
          <button class="h-8 w-8 rounded border border-error/40 text-error hover:bg-error-container inline-flex items-center justify-center" data-request-file-action="remove" data-request-file-index="${index}" type="button" title="Xoá file" aria-label="Xoá file">
            <span class="material-symbols-outlined text-[16px]">delete</span>
          </button>
        </span>
      </div>`;
    })
    .join("");
};

const resetSelectedRequestFiles = () => {
  state.selectedFiles = [];
  syncSelectedRequestFilesToInput();
  renderSelectedRequestFiles();
};

const removeSelectedRequestFile = (index) => {
  state.selectedFiles = state.selectedFiles.filter(
    (file, fileIndex) => fileIndex !== index,
  );
  syncSelectedRequestFilesToInput();
  renderSelectedRequestFiles();
};

const addSelectedRequestFiles = (fileList) => {
  const incoming = Array.from(fileList || []);
  if (!incoming.length) return;
  const existing = new Set(state.selectedFiles.map(requestFileKey));
  const fresh = incoming.filter((file) => !existing.has(requestFileKey(file)));
  if (!fresh.length) {
    setFormError("Các file vừa chọn đã có trong danh sách.");
    return;
  }
  if (state.selectedFiles.length + fresh.length > REQUEST_FILE_MAX_FILES) {
    setFormError(`Chỉ được chọn tối đa ${REQUEST_FILE_MAX_FILES} file đơn.`);
    return;
  }
  const tooLarge = fresh.find((file) => file.size > REQUEST_FILE_MAX_SIZE);
  if (tooLarge) {
    setFormError(`File "${tooLarge.name}" vượt quá 10MB.`);
    return;
  }
  const invalid = fresh.find((file) => !REQUEST_FILE_PATTERN.test(file.name));
  if (invalid) {
    setFormError(`File "${invalid.name}" không đúng định dạng PDF, DOC, DOCX, JPG, PNG.`);
    return;
  }
  state.selectedFiles = [...state.selectedFiles, ...fresh];
  syncSelectedRequestFilesToInput();
  renderSelectedRequestFiles();
  hideFormError();
};

const closeEmployeeRequestFileViewer = () => {
  state.fileViewerSeq += 1;
  if (state.fileViewerUrl) URL.revokeObjectURL(state.fileViewerUrl);
  state.fileViewerUrl = null;
  const body = document.getElementById("employeeRequestFileViewerBody");
  const viewer = document.getElementById("employeeRequestFileViewer");
  if (body) body.innerHTML = "";
  if (viewer) {
    viewer.classList.add("hidden");
    viewer.classList.remove("flex");
  }
};

const viewSelectedRequestFile = async (index) => {
  const file = state.selectedFiles[index];
  const viewer = document.getElementById("employeeRequestFileViewer");
  const body = document.getElementById("employeeRequestFileViewerBody");
  if (!file || !viewer || !body) return;

  closeEmployeeRequestFileViewer();
  const seq = state.fileViewerSeq;
  const format = requestFileFormat(file);
  setText("#employeeRequestFileViewerTitle", file.name || "Xem file đã chọn");
  setText(
    "#employeeRequestFileViewerMeta",
    `${format} • ${formatFileSize(file.size)}`,
  );
  body.innerHTML = `<div class="flex h-full min-h-[60vh] flex-col items-center justify-center gap-3 p-space-md text-on-surface-variant">
    <span class="material-symbols-outlined animate-spin text-[32px] text-primary">progress_activity</span>
    <p class="font-body-sm text-body-sm">Đang mở file...</p>
  </div>`;
  viewer.classList.remove("hidden");
  viewer.classList.add("flex");

  try {
    const url = URL.createObjectURL(file);
    state.fileViewerUrl = url;
    if (format === "PDF") {
      body.innerHTML = `<iframe class="block h-full min-h-[70vh] w-full border-0 bg-white" src="${escapeHtml(url)}" title="${escapeHtml(file.name)}"></iframe>`;
      return;
    }
    if (["JPG", "JPEG", "PNG"].includes(format)) {
      body.innerHTML = `<div class="flex h-full min-h-[60vh] items-center justify-center p-space-sm"><img class="max-h-[74vh] max-w-full object-contain bg-white shadow" src="${escapeHtml(url)}" alt="${escapeHtml(file.name)}" /></div>`;
      return;
    }
    if (format === "DOCX") {
      body.innerHTML = '<div class="docx-viewer-paper"></div>';
      const container = body.firstElementChild;
      const arrayBuffer = await file.arrayBuffer();
      if (seq !== state.fileViewerSeq || viewer.classList.contains("hidden")) return;
      const { renderAsync } = await import("docx-preview");
      await renderAsync(arrayBuffer, container, container, {
        className: "docx-preview",
      });
      return;
    }
    body.innerHTML = `<div class="flex h-full min-h-[50vh] flex-col items-center justify-center gap-space-sm p-space-md text-center">
      <span class="material-symbols-outlined text-[40px] text-on-surface-variant">description</span>
      <p class="font-body-md text-body-md text-on-surface">Trình duyệt chưa hỗ trợ xem trực tiếp định dạng ${escapeHtml(format)}.</p>
      <a class="h-9 px-space-md rounded bg-primary text-on-primary hover:bg-primary-container font-label-lg text-label-lg inline-flex items-center gap-1.5" href="${escapeHtml(url)}" download="${escapeHtml(file.name)}">
        <span class="material-symbols-outlined text-[18px]">download</span>
        <span>Tải file xuống để xem</span>
      </a>
    </div>`;
  } catch (error) {
    if (seq !== state.fileViewerSeq) return;
    body.innerHTML = `<div class="flex h-full min-h-[50vh] flex-col items-center justify-center gap-space-sm p-space-md text-center">
      <span class="material-symbols-outlined text-[40px] text-error">error</span>
      <p class="font-body-md text-body-md text-error">Không thể mở file đã chọn.</p>
    </div>`;
  }
};

export const DOCUMENT_TEMPLATE_LABELS = {
  resignation: "Đơn xin nghỉ việc",
  "temporary-leave": "Đơn xin tạm nghỉ",
  "uploaded-file": "File tải lên",
};

export const isUploadedFileRequest = (request) => {
  if (!request) return false;
  const templateCode = String(request.document_template_code || "").toLowerCase();
  if (templateCode === "uploaded-file") return true;
  const attachments = Array.isArray(request.attachments) ? request.attachments : [];
  const hasAttachments = attachments.length > 0;
  const hasHtml = Boolean(String(request.document_content_html || "").trim());
  if (hasAttachments && !hasHtml) return true;
  const docTitle = String(request.document_title || "").trim();
  const hasJson = Boolean(request.document_content_json);
  if (!hasJson) {
    if (String(request.reason || "").startsWith("Nộp đơn kèm file tải lên:")) {
      return true;
    }
    if (/\.(pdf|docx?|jpe?g|png)$/i.test(docTitle)) {
      return true;
    }
    if (
      hasAttachments &&
      attachments.some((file) => String(file?.file_name || "").trim() === docTitle && docTitle)
    ) {
      return true;
    }
  }
  return false;
};

const templateCodeForRequestType = (type) =>
  type === "TEMPORARY_LEAVE" ? "temporary-leave" : "resignation";

export const requestDocumentTitle = (request) =>
  request?.document_title ||
  REQUEST_TYPES[request?.request_type] ||
  "Văn bản đơn từ";

export const requestDocumentTemplateLabel = (request) => {
  const code =
    request?.document_template_code || templateCodeForRequestType(request?.request_type);
  return DOCUMENT_TEMPLATE_LABELS[code] || code || "Văn bản";
};

export const buildRequestDocumentHtml = (request = {}) => {
  const isResignation = request.request_type !== "TEMPORARY_LEAVE";
  const employee = `${request.full_name_at_submit || request.full_name || "—"} (${request.employee_code_at_submit || request.employee_code || "—"})`;
  const department = request.department_name_at_submit || request.department_name || "—";
  const submitted = formatDate(
    request.submitted_at ||
      request.created_at ||
      new Date().toISOString().slice(0, 10),
  );
  const period = isResignation
    ? request.last_working_date
      ? `kể từ ngày ${formatDate(request.last_working_date)}`
      : `theo đơn gửi ngày ${submitted}`
    : `từ ngày ${formatDate(request.start_date)} đến ngày ${formatDate(request.end_date)}`;
  const title = escapeHtml(requestDocumentTitle(request));
  const reason = escapeHtml(request.reason || "..........");

  return `<h2 style="text-align: center;">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM<br>Độc lập — Tự do — Hạnh phúc</h2>
<p style="text-align: center;">---o0o---</p>
<h2 style="text-align: center;">${title}</h2>
<p style="text-align: center;">Số: ${escapeHtml(request.id ? `#${request.id}` : "..........")}/${new Date().getFullYear()}</p>
<p>Kính gửi: Ban Giám đốc Công ty</p>
<p>Tôi tên <strong>${escapeHtml(employee)}</strong>, công tác tại <strong>${escapeHtml(department)}</strong>, xin ${isResignation ? "chấm dứt hợp đồng lao động" : "tạm nghỉ"} ${escapeHtml(period)}.</p>
<p><strong>Lý do:</strong> ${reason}</p>
<p>Kính đề nghị Ban Giám đốc xem xét và giải quyết.</p>
<p style="text-align: right;">${submitted === "—" ? "" : `ngày ${submitted}`}</p>
<p style="text-align: right;"><strong>Người làm đơn</strong></p>
<p style="text-align: right;">${escapeHtml(request.full_name_at_submit || request.full_name || "—")}</p>`;
};

const SIGNATURE_STAGE_LABELS = {
  SUBMIT: "Người làm đơn",
  PENDING_DEPARTMENT: "Trưởng phòng",
  PENDING_HR: "HR",
  PENDING_DIRECTOR: "Giám đốc",
};

const signatureImageSrc = (value) => {
  const source = String(value || "");
  return /^data:image\/(png|jpeg|webp);base64,/.test(source) ? source : "";
};

export const appendRequestSignatures = (html, request) => {
  const base = String(html || "").replace(
    /<!-- HRM_SIGNATURE_BLOCK_START -->[\s\S]*?<!-- HRM_SIGNATURE_BLOCK_END -->/g,
    "",
  );
  const signatures = Array.isArray(request?.signatures) ? request.signatures : [];
  if (!signatures.length) return base;

  const rows = signatures
    .map((signature) => {
      const source = signatureImageSrc(signature.signature_data);
      const label =
        SIGNATURE_STAGE_LABELS[signature.stage] ||
        signature.role_id ||
        "Người duyệt";
      const signatureCell = source
        ? `<p style="text-align:center;"><img src="${source}" alt="Chữ ký ${escapeHtml(signature.signer_name || "")}" style="max-width:180px;max-height:70px;object-fit:contain;display:inline-block;"></p>`
        : `<p style="text-align:center;color:#777;">Chưa có chữ ký</p>`;
      return `<tr>
        <td style="padding:6px 8px;border:1px solid #ccc;width:28%;"><p><strong>${escapeHtml(label)}</strong><br>${escapeHtml(signature.signer_name || "—")}</p></td>
        <td style="padding:6px 8px;border:1px solid #ccc;text-align:center;">${signatureCell}</td>
        <td style="padding:6px 8px;border:1px solid #ccc;width:24%;"><p>${escapeHtml(formatDateTime(signature.signed_at))}</p></td>
      </tr>`;
    })
    .join("");

  if (!rows) return base;

  return `${base}
<!-- HRM_SIGNATURE_BLOCK_START -->
<h3 style="margin-top:24px;">Ký duyệt</h3>
<table style="width:100%;border-collapse:collapse;font-size:12px;">
  <tbody>${rows}</tbody>
</table>
<!-- HRM_SIGNATURE_BLOCK_END -->`;
};

export const getRequestDocumentHtml = (request) =>
  appendRequestSignatures(
    request?.document_content_html || buildRequestDocumentHtml(request),
    request,
  );

const setText = (selector, value) => {
  const element = document.querySelector(selector);
  if (element) element.textContent = value;
};

const showNotice = (message, isError = false) => {
  const notice = document.getElementById("employeeRequestsNotice");
  if (!notice) return;

  notice.textContent = message;
  notice.className = isError
    ? "flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm border-error/30 bg-error-container text-on-error-container"
    : "flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm border-primary/30 bg-primary-fixed text-on-primary-fixed";
};

const hideNotice = () => {
  const notice = document.getElementById("employeeRequestsNotice");
  if (!notice) return;
  notice.textContent = "";
  notice.className = "hidden";
};

const ensureViewMounted = () => {
  if (!window.__HRM_SPA__) return;

  const main = document.querySelector("main");
  if (!main) return;

  const doc = new DOMParser().parseFromString(employeeRequestsHtml, "text/html");
  const view = doc.querySelector("main > div");
  const modal = doc.getElementById("modal-employee-request-form");
  const viewer = doc.getElementById("employeeRequestFileViewer");
  if (!view) return;

  main.innerHTML = "";
  document.getElementById("modal-employee-request-form")?.remove();
  document.getElementById("employeeRequestFileViewer")?.remove();
  main.appendChild(document.importNode(view, true));
  if (modal) document.body.appendChild(document.importNode(modal, true));
  if (viewer) document.body.appendChild(document.importNode(viewer, true));
};

const visibleRequests = () => {
  if (state.status !== "PENDING_GROUP") return state.requests;
  return state.requests.filter((row) => ACTIVE_STATUSES.includes(row.status));
};

const renderSummary = () => {
  setText("#countRequestAll", String(state.summary.total ?? 0));
  setText("#countRequestPending", String(state.summary.pending ?? 0));
  setText("#countRequestApproved", String(state.summary.approved ?? 0));
  setText("#countRequestRejected", String(state.summary.rejected ?? 0));
};

const renderStatusCards = () => {
  document.querySelectorAll("[data-request-status]").forEach((card) => {
    const selected = card.getAttribute("data-request-status") === state.status;
    card.classList.toggle("border-primary", selected);
    card.classList.toggle("border-transparent", !selected);
  });
};

const renderRows = () => {
  const tbody = document.getElementById("employeeRequestsBody");
  if (!tbody) return;

  const rows = visibleRequests();
  if (!rows.length) {
    tbody.innerHTML = `
      <tr>
        <td class="px-3 py-8 text-center text-on-surface-variant" colspan="8">
          Không có đơn từ nào phù hợp với bộ lọc hiện tại.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = rows
    .map((row) => {
      const typeLabel = REQUEST_TYPES[row.request_type] || row.request_type || "—";
      const status = STATUS_META[row.status] || {
        label: row.status || "—",
        badge: "bg-surface-container-high text-on-surface-variant",
      };

      return `
        <tr
          class="cursor-pointer hover:bg-surface-container-low transition-colors"
          data-view-request-id="${escapeHtml(row.id)}"
        >
          <td class="px-3 py-3 font-semibold text-on-surface">#${escapeHtml(row.id)}</td>
          <td class="px-3 py-3 text-on-surface">${escapeHtml(typeLabel)}</td>
          <td class="px-3 py-3 min-w-[240px]">
            <p class="font-medium text-on-surface truncate">${escapeHtml(row.title)}</p>
            <p class="font-body-sm text-body-sm text-on-surface-variant truncate" title="${escapeHtml(row.reason)}">${escapeHtml(row.reason)}</p>
          </td>
          <td class="px-3 py-3">
            <p class="font-medium text-on-surface">${escapeHtml(row.full_name)}</p>
            <p class="font-label-sm text-label-sm text-on-surface-variant">${escapeHtml(row.employee_code)}</p>
          </td>
          <td class="px-3 py-3 text-on-surface-variant">${escapeHtml(row.department_name || "—")}</td>
          <td class="px-3 py-3 text-center">
            <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${status.badge}">
              <span class="w-1.5 h-1.5 rounded-full bg-current opacity-70"></span>
              ${escapeHtml(status.label)}
            </span>
          </td>
          <td class="px-3 py-3 whitespace-nowrap text-on-surface-variant">${formatDateTime(row.submitted_at)}</td>
          <td class="px-3 py-3 text-center">
            <button
              class="h-8 px-space-sm rounded border border-surface-variant text-primary hover:bg-primary-fixed font-label-sm text-label-sm inline-flex items-center gap-1"
              data-view-request-id="${escapeHtml(row.id)}"
              type="button"
            >
              <span class="material-symbols-outlined text-[16px]">visibility</span>
              <span>Xem</span>
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
};

const renderTableLoading = () => {
  const tbody = document.getElementById("employeeRequestsBody");
  if (!tbody) return;
  tbody.innerHTML = `
    <tr>
      <td class="px-3 py-8 text-center text-on-surface-variant" colspan="8">Đang tải danh sách đơn từ...</td>
    </tr>
  `;
};

const renderTableError = (message) => {
  const tbody = document.getElementById("employeeRequestsBody");
  if (!tbody) return;
  tbody.innerHTML = `
    <tr>
      <td class="px-3 py-8 text-center text-error" colspan="8">${escapeHtml(message)}</td>
    </tr>
  `;
};

const loadRequests = async () => {
  const sequence = ++state.requestSeq;
  hideNotice();
  renderTableLoading();

  try {
    const params = { request_type: "RESIGNATION" };
    if (state.status !== "ALL" && state.status !== "PENDING_GROUP") {
      params.status = state.status;
    }
    if (state.keyword) params.keyword = state.keyword;
    if (state.fromDate) params.from_date = state.fromDate;
    if (state.toDate) params.to_date = state.toDate;

    const response = await api.get("/employee-requests", { params });
    if (sequence !== state.requestSeq) return;

    const payload = response.data?.data || {};
    const rows = Array.isArray(payload.requests) ? payload.requests : [];
    state.requests = rows.filter((row) => row.request_type !== "TEMPORARY_LEAVE");
    state.summary = payload.summary || state.summary;

    renderSummary();
    renderStatusCards();
    renderRows();

    const typeLabel =
      state.type === "ALL"
        ? "tất cả loại đơn"
        : REQUEST_TYPES[state.type] || state.type;

    setText(
      "#employeeRequestsSubtitle",
      `Danh sách ${typeLabel} trong phạm vi dữ liệu của bạn.`,
    );
    setText(
      "#employeeRequestsResultInfo",
      `Hiển thị ${visibleRequests().length} / ${state.summary.total ?? state.requests.length} đơn`,
    );
    setText(
      "#employeeRequestsUpdatedAt",
      `Cập nhật lúc ${new Date().toLocaleTimeString("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
      })}`,
    );
  } catch (error) {
    if (sequence !== state.requestSeq) return;

    const message =
      error.response?.data?.message ||
      error.message ||
      "Không thể tải danh sách đơn từ. Vui lòng thử lại.";

    showNotice(message, true);
    renderTableError(message);
    setText("#employeeRequestsResultInfo", "Không thể tải dữ liệu");
  }
};

const bindOnce = (element, event, handler) => {
  if (!element || element.dataset.bound === "1") return;
  element.dataset.bound = "1";
  element.addEventListener(event, handler);
};

const setStatus = (value) => {
  state.status = value;
  const select = document.getElementById("filterEmployeeRequestStatus");
  if (select) select.value = value;
  renderStatusCards();
  loadRequests();
};

const setFormError = (message) => {
  const error = document.getElementById("employeeRequestFormError");
  if (!error) return;
  error.textContent = message;
  error.classList.remove("hidden");
  error.scrollIntoView({ behavior: "smooth", block: "center" });
};

const hideFormError = () => {
  const error = document.getElementById("employeeRequestFormError");
  if (!error) return;
  error.textContent = "";
  error.classList.add("hidden");
};

const readSessionJson = (key) => {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
};

const writeSessionJson = (key, value) => {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    setFormError("Không thể lưu dữ liệu tạm trên trình duyệt.");
    return false;
  }
};

const templateIdForRequestType = (type) =>
  type === "TEMPORARY_LEAVE" ? "temporary-leave" : "resignation";

const getRequestFormValues = () => {
  const user = getCurrentUser() || {};
  return {
    type: state.formType,
    title: REQUEST_TYPES[state.formType] || "Đơn từ",
    reason: document.getElementById("employeeRequestReason")?.value || "",
    fullName: user.full_name || user.username || "",
    employeeCode: user.employee_code || "",
    departmentName: user.department_name || "",
    positionName: user.position_name || "",
  };
};

const saveRequestFormDraft = () =>
  writeSessionJson(REQUEST_FORM_DRAFT_KEY, getRequestFormValues());

const restoreRequestFormDraft = () => {
  const draft = readSessionJson(REQUEST_FORM_DRAFT_KEY);
  if (!draft) return null;

  const reason = document.getElementById("employeeRequestReason");
  if (reason) reason.value = draft.reason || "";
  setText("#employeeRequestReasonCount", `${(draft.reason || "").length} / 5000`);
  return draft;
};

const renderAttachedDocument = () => {
  const summary = document.getElementById("employeeRequestDocumentSummary");
  const hint = document.getElementById("employeeRequestDocumentHint");
  const draft = readSessionJson(REQUEST_DOCUMENT_DRAFT_KEY);
  const active = draft && String(draft.type) === String(state.formType);

  summary?.classList.toggle("hidden", !active);
  if (active) {
    const time = draft.saved_at
      ? new Date(draft.saved_at).toLocaleString("vi-VN")
      : "";
    if (summary) {
      summary.textContent = `Đã lưu văn bản: ${draft.title || "Văn bản đơn từ"}${time ? ` — ${time}` : ""}. Nhấn “Mở mẫu Word” để chỉnh sửa lại.`;
    }
  }
  if (hint) {
    hint.textContent = active
      ? "Văn bản mẫu đã được lưu và sẽ gửi kèm cùng đơn."
      : "Chọn loại đơn rồi mở mẫu Word tương ứng để soạn thảo ngay tại đây.";
  }
};

const clearAttachedDocument = () => {
  try {
    sessionStorage.removeItem(REQUEST_DOCUMENT_DRAFT_KEY);
  } catch (error) {
    setFormError("Không thể xóa văn bản đính kèm tạm.");
  }
  renderAttachedDocument();
};

const openRequestDocument = () => {
  if (!saveRequestFormDraft()) return;
  const templateId = templateIdForRequestType(state.formType);
  const returnHash = window.location.hash.startsWith("#/don-tu")
    ? window.location.hash
    : "#/don-tu";
  const saved = writeSessionJson(REQUEST_DOCUMENT_CONTEXT_KEY, {
    type: state.formType,
    template_id: templateId,
    return_hash: returnHash,
  });
  if (!saved) return;
  try {
    sessionStorage.setItem(REQUEST_REOPEN_KEY, "1");
  } catch (error) {
    setFormError("Không thể lưu trạng thái quay lại form tạo đơn.");
    return;
  }
  closeCreateForm();
  window.location.hash = "#/soan-van-ban/don-tu";
};

const applyFormTypeUi = () => {
  state.formType = "RESIGNATION";

  const typeSelect = document.getElementById("employeeRequestType");
  if (typeSelect) typeSelect.value = state.formType;

  setText("#employeeRequestFormTitle", "Tạo đơn xin nghỉ việc");
  setText(
    "#employeeRequestFormSubtitle",
    "Nhập lý do và gửi đơn xin nghỉ việc. Thời gian gửi đơn sẽ được hệ thống tự động lưu.",
  );
};

const renderMySignatureInForm = (signatureData = null) => {
  state.mySignature = signatureData || null;
  const img = document.getElementById("employeeRequestSignatureImg");
  if (signatureData && /^data:image\/(png|jpeg|webp);base64,/.test(signatureData)) {
    setText(
      "#employeeRequestSignatureStatus",
      "Đã có chữ ký cá nhân — sẽ tự động đính kèm khi nộp đơn.",
    );
    if (img) {
      img.src = signatureData;
      img.classList.remove("hidden");
    }
  } else {
    setText(
      "#employeeRequestSignatureStatus",
      "Bạn chưa tạo chữ ký cá nhân. Bấm “Tạo / Đổi chữ ký” để thiết lập.",
    );
    img?.classList.add("hidden");
  }
};

const loadMySignatureForForm = async () => {
  try {
    const res = await api.get("/signatures/me");
    renderMySignatureInForm(res.data?.data?.signature_data || null);
  } catch {
    renderMySignatureInForm(null);
  }
};

const openCreateForm = (type, options = {}) => {
  const modal = document.getElementById("modal-employee-request-form");
  const form = document.getElementById("employeeRequestForm");
  if (!modal || !form) return;

  const draft = readSessionJson(REQUEST_FORM_DRAFT_KEY);
  form.reset();
  if (options.preserveFiles) {
    syncSelectedRequestFilesToInput();
    renderSelectedRequestFiles();
  } else {
    resetSelectedRequestFiles();
  }
  closeEmployeeRequestFileViewer();
  hideFormError();
  applyFormTypeUi(type || draft?.type || state.formType || "RESIGNATION");
  restoreRequestFormDraft();
  renderAttachedDocument();
  void loadMySignatureForForm();
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

const closeCreateForm = () => {
  closeEmployeeRequestFileViewer();
  const modal = document.getElementById("modal-employee-request-form");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const submitCreateForm = async (event) => {
  event.preventDefault();
  hideFormError();

  state.formType = "RESIGNATION";
  const attachmentFiles = [...state.selectedFiles];
  const reason =
    document.getElementById("employeeRequestReason")?.value.trim() || "";

  if (!reason) {
    setFormError("Vui lòng nhập lý do gửi đơn.");
    return;
  }

  const endpoint = "/employee-requests/resignation";
  const payload = {
    title: "Đơn xin nghỉ việc",
    reason,
  };

  const documentDraft = readSessionJson(REQUEST_DOCUMENT_DRAFT_KEY);
  if (documentDraft && String(documentDraft.type) === String(state.formType)) {
    payload.document_title = documentDraft.title || REQUEST_TYPES[state.formType];
    payload.document_template_code =
      documentDraft.template_id || templateIdForRequestType(state.formType);
    payload.document_content_json = documentDraft.content || null;
    payload.document_content_html = documentDraft.html || "";
  } else {
    const formValues = getRequestFormValues();
    const fallbackRequest = {
      ...payload,
      request_type: state.formType,
      submitted_at: new Date().toISOString().slice(0, 10),
      full_name_at_submit: formValues.fullName,
      employee_code_at_submit: formValues.employeeCode,
      department_name_at_submit: formValues.departmentName,
    };
    payload.document_title = requestDocumentTitle(fallbackRequest);
    payload.document_template_code = templateCodeForRequestType(state.formType);
    payload.document_content_json = null;
    payload.document_content_html = buildRequestDocumentHtml(fallbackRequest);
  }

  const button = document.getElementById("btnSubmitEmployeeRequest");
  const originalHtml = button?.innerHTML || "";
  if (button) {
    button.disabled = true;
    button.innerHTML = "<span>Đang gửi...</span>";
  }

  try {
    const response = await api.post(endpoint, payload);
    const data = response.data?.data || {};
    let uploadWarning = "";
    if (data.id && attachmentFiles.length) {
      try {
        await uploadEmployeeRequestFiles(data.id, attachmentFiles);
      } catch (uploadError) {
        uploadWarning = ` Đã gửi đơn nhưng tải file chưa thành công: ${uploadError.response?.data?.message || "vui lòng thử lại sau."}`;
      }
    }
    closeCreateForm();
    resetSelectedRequestFiles();
    showNotice(`Đã gửi ${data.request_type === "TEMPORARY_LEAVE" ? "đơn xin tạm nghỉ" : "đơn xin nghỉ việc"} #${data.id || ""}.${uploadWarning}`, Boolean(uploadWarning));
    try {
      sessionStorage.removeItem(REQUEST_FORM_DRAFT_KEY);
      sessionStorage.removeItem(REQUEST_DOCUMENT_DRAFT_KEY);
    } catch (error) {
      showNotice("Đã gửi đơn nhưng không thể dọn dữ liệu tạm.", true);
    }
    loadRequests();
  } catch (error) {
    setFormError(
      error.response?.data?.message ||
      error.message ||
      "Không thể gửi đơn. Vui lòng thử lại.",
    );
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = originalHtml;
    }
  }
};

const bindEvents = () => {
  bindOnce(document.getElementById("btnRefreshEmployeeRequests"), "click", () => {
    loadRequests();
  });

  bindOnce(document.getElementById("employeeRequestSearch"), "input", (event) => {
    state.keyword = event.target.value.trim();
    window.clearTimeout(state.searchTimer);
    state.searchTimer = window.setTimeout(() => loadRequests(), 300);
  });

  bindOnce(document.getElementById("filterEmployeeRequestType"), "change", (event) => {
    state.type = event.target.value || "ALL";
    loadRequests();
  });

  bindOnce(document.getElementById("filterEmployeeRequestStatus"), "change", (event) => {
    setStatus(event.target.value || "ALL");
  });

  bindOnce(document.getElementById("filterEmployeeRequestFromDate"), "change", (event) => {
    state.fromDate = event.target.value;
    loadRequests();
  });

  bindOnce(document.getElementById("filterEmployeeRequestToDate"), "change", (event) => {
    state.toDate = event.target.value;
    loadRequests();
  });

  document.querySelectorAll("[data-request-status]").forEach((card) => {
    bindOnce(card, "click", () => {
      setStatus(card.getAttribute("data-request-status") || "ALL");
    });
  });

  bindOnce(document.getElementById("employeeRequestsBody"), "click", (event) => {
    const button = event.target.closest("[data-view-request-id]");
    if (!button) return;
    window.location.hash = `#/don-tu/${button.getAttribute("data-view-request-id")}`;
  });

  bindOnce(document.getElementById("btnCreateEmployeeRequest"), "click", () => {
    openCreateForm();
  });
  bindOnce(document.getElementById("employeeRequestType"), "change", (event) => {
    saveRequestFormDraft();
    const previous = state.formType;
    applyFormTypeUi(event.target.value);
    if (previous !== state.formType) clearAttachedDocument();
  });
  bindOnce(document.getElementById("btnOpenRequestDocument"), "click", openRequestDocument);
  bindOnce(document.getElementById("btnManageRequestSignature"), "click", () => {
    openSignatureModal();
  });
  bindOnce(document.getElementById("employeeRequestFiles"), "change", (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    addSelectedRequestFiles(files);
    syncSelectedRequestFilesToInput();
  });
  bindOnce(document.getElementById("employeeRequestSelectedFilesList"), "click", (event) => {
    const button = event.target.closest("[data-request-file-action]");
    if (!button) return;
    const index = Number(button.getAttribute("data-request-file-index"));
    if (!Number.isInteger(index)) return;
    if (button.getAttribute("data-request-file-action") === "remove") {
      removeSelectedRequestFile(index);
      return;
    }
    void viewSelectedRequestFile(index);
  });
  bindOnce(document.getElementById("btnCloseEmployeeRequestFileViewer"), "click", closeEmployeeRequestFileViewer);
  bindOnce(document.getElementById("employeeRequestFileViewer"), "click", (event) => {
    if (event.target === event.currentTarget) closeEmployeeRequestFileViewer();
  });
  if (document.body.dataset.hrmReqSigListener !== "1") {
    document.body.dataset.hrmReqSigListener = "1";
    window.addEventListener("hrm:signature-updated", (event) => {
      renderMySignatureInForm(event.detail?.signature_data || null);
    });
  }
  bindOnce(document.getElementById("btnCloseEmployeeRequestForm"), "click", closeCreateForm);
  bindOnce(document.getElementById("btnCancelEmployeeRequestForm"), "click", closeCreateForm);
  bindOnce(document.getElementById("employeeRequestForm"), "submit", submitCreateForm);
  bindOnce(document.getElementById("employeeRequestReason"), "input", (event) => {
    setText("#employeeRequestReasonCount", `${event.target.value.length} / 5000`);
  });

  const modal = document.getElementById("modal-employee-request-form");
  bindOnce(modal, "click", (event) => {
    if (event.target === modal) closeCreateForm();
  });
};

export const initEmployeeRequests = (
  user = getCurrentUser(),
  type = "ALL",
) => {
  if (!user) {
    logout();
    return;
  }

  ensureViewMounted();
  if (!window.__HRM_SPA__) setupShell(user);

  state.type = type || "ALL";
  state.status = "ALL";
  state.keyword = "";
  state.fromDate = "";
  state.toDate = "";

  const typeSelect = document.getElementById("filterEmployeeRequestType");
  if (typeSelect) typeSelect.value = state.type === "ALL" ? "" : state.type;

  const statusSelect = document.getElementById("filterEmployeeRequestStatus");
  if (statusSelect) statusSelect.value = state.status;

  const search = document.getElementById("employeeRequestSearch");
  if (search) search.value = "";

  const fromDate = document.getElementById("filterEmployeeRequestFromDate");
  if (fromDate) fromDate.value = "";

  const toDate = document.getElementById("filterEmployeeRequestToDate");
  if (toDate) toDate.value = "";

  bindEvents();
  renderStatusCards();
  loadRequests();

  try {
    if (sessionStorage.getItem(REQUEST_REOPEN_KEY) === "1") {
      sessionStorage.removeItem(REQUEST_REOPEN_KEY);
      openCreateForm(undefined, { preserveFiles: true });
    }
  } catch (error) {
    showNotice("Không thể khôi phục form tạo đơn.", true);
  }
};
