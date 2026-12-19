import contractsHtml from "../pages/contracts.html?raw";
import api from "../services/api.js";
import {
  getCurrentUser,
  hasPermission,
  logout,
} from "../services/auth.service.js";
import { setupShell } from "./home.js";
import {
  hideContractRenewalSection,
  initContractRenewalSection,
  renderContractRenewalSection,
  resetContractRenewalSectionState,
} from "./contract-renewals-ui.js";
import { openRenewalListModal } from "./contract-renewal-modal.js";
import { openContractPreviewModal } from "./contract-preview-modal.js";
import {
  computeContractCountdown,
  startCountdownTicker,
} from "../utils/contract-countdown.js";
import {
  canAccessContractRenewals,
  canManageContractRenewals,
} from "./contract-renewals/permissions.js";
import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const STATUS_META = {
  ALL: {
    title: "Tất cả hợp đồng",
    subtitle:
      "Quản lý hợp đồng lao động, thời hạn và mức lương ghi trên hợp đồng.",
    route: "#/hop-dong",
  },
  DRAFT: {
    title: "Hợp đồng bản nháp",
    subtitle:
      "Danh sách hợp đồng đã lưu nháp, sẵn sàng chỉnh sửa hoặc gửi cho nhân viên xem xét và ký.",
    route: "#/hop-dong/ban-nhap",
  },
  PENDING_EMPLOYEE_SIGN: {
    title: "Hợp đồng chờ nhân viên ký",
    subtitle:
      "Danh sách hợp đồng HR đã gửi cho nhân viên xem xét và ký xác nhận Bên B.",
    route: "#/hop-dong/cho-nhan-vien-ky",
  },
  EMPLOYEE_REVISION_REQUESTED: {
    title: "Nhân viên yêu cầu bổ sung",
    subtitle:
      "Danh sách hợp đồng nhân viên đề nghị chỉnh sửa/bổ sung trước khi ký.",
    route: "#/hop-dong/nhan-vien-can-sua",
  },
  REWORKED: {
    title: "Hợp đồng đã sửa sau yêu cầu",
    subtitle:
      "Danh sách hợp đồng HR đã cập nhật sau yêu cầu bổ sung hoặc từ chối, sẵn sàng gửi lại cho nhân viên ký.",
    route: "#/hop-dong/da-sua-sau-yeu-cau",
  },
  EMPLOYEE_SIGNED: {
    title: "Nhân viên đã ký · Chờ trình Giám đốc",
    subtitle:
      "Danh sách hợp đồng nhân viên đã ký Bên B, sẵn sàng để HR gửi lên Giám đốc phê duyệt.",
    route: "#/hop-dong/nhan-vien-da-ky",
  },
  PENDING_APPROVAL: {
    title: "Hợp đồng chờ Giám đốc ký",
    subtitle: "Danh sách hợp đồng đã được HR trình lên Giám đốc phê duyệt và ký chính thức.",
    route: "#/hop-dong/cho-duyet",
  },
  REJECTED: {
    title: "Hợp đồng cần sửa (Giám đốc yêu cầu)",
    subtitle: "Danh sách hợp đồng bị từ chối hoặc Giám đốc yêu cầu chỉnh sửa để gửi trình ký lại.",
    route: "#/hop-dong/bi-tu-choi",
  },
  PENDING_SIGN: {
    title: "Hợp đồng chờ Giám đốc ký",
    subtitle: "Danh sách hợp đồng đã được trình lên Giám đốc để phê duyệt và ký chính thức trong 1 bước.",
    route: "#/hop-dong/cho-ky",
  },
  SIGNED: {
    title: "Hợp đồng đã ký chính thức",
    subtitle: "Danh sách hợp đồng đã hoàn tất ký nội bộ và lưu bản chính thức.",
    route: "#/hop-dong/da-ky",
  },
  ACTIVE: {
    title: "Hợp đồng hiện hành",
    subtitle: "Danh sách hợp đồng đang có hiệu lực tại công ty.",
    route: "#/hop-dong/hien-hanh",
  },
  EXPIRING_SOON: {
    title: "Hợp đồng sắp hết hạn",
    subtitle: "Các hợp đồng sắp hết hạn, cần gia hạn hoặc tái ký.",
    route: "#/hop-dong/sap-het-han",
  },
  EXPIRED: {
    title: "Hợp đồng quá hạn",
    subtitle: "Các hợp đồng đã quá ngày kết thúc và cần xử lý.",
    route: "#/hop-dong/qua-han",
  },
  TERMINATED: {
    title: "Hợp đồng đã chấm dứt",
    subtitle: "Hồ sơ hợp đồng đã chấm dứt hiệu lực để tra cứu khi cần.",
    route: "#/hop-dong/da-thanh-ly",
  },
};

const STATUS_BADGES = {
  DRAFT: { label: "Bản nháp", badge: "bg-surface-container-high text-on-surface-variant", dot: "bg-outline" },
  PENDING_EMPLOYEE_SIGN: { label: "Chờ NV ký", badge: "bg-amber-50 text-amber-800", dot: "bg-amber-500" },
  EMPLOYEE_REVISION_REQUESTED: { label: "NV cần sửa", badge: "bg-orange-50 text-orange-800", dot: "bg-orange-500" },
  REWORKED: { label: "Đã sửa · Chờ gửi lại", badge: "bg-indigo-50 text-indigo-800", dot: "bg-indigo-500" },
  EMPLOYEE_SIGNED: { label: "NV đã ký", badge: "bg-teal-50 text-teal-800", dot: "bg-teal-500" },
  EMPLOYEE_DECLINED: { label: "NV từ chối tái ký", badge: "bg-rose-100 text-rose-800", dot: "bg-rose-500" },
  PENDING_APPROVAL: { label: "Chờ GĐ ký", badge: "bg-sky-50 text-sky-700", dot: "bg-sky-500" },
  REJECTED: { label: "Bị từ chối", badge: "bg-red-50 text-red-700", dot: "bg-red-500" },
  APPROVED: { label: "Chờ GĐ ký", badge: "bg-sky-50 text-sky-700", dot: "bg-sky-500" },
  SIGNED: { label: "Đã ký", badge: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  ACTIVE: { label: "Hiện hành", badge: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  EXPIRING_SOON: { label: "Sắp hết hạn", badge: "bg-amber-50 text-amber-700", dot: "bg-amber-500" },
  EXPIRED: { label: "Quá hạn", badge: "bg-red-50 text-red-700", dot: "bg-red-500" },
  TERMINATED: { label: "Đã chấm dứt", badge: "bg-surface-container-high text-on-surface-variant", dot: "bg-outline" },
  SUPERSEDED: { label: "Đã tái ký (HĐ cũ)", badge: "bg-surface-container-high text-on-surface-variant", dot: "bg-outline" },
};

const APPROVAL_ACTION_META = {
  CREATE: { label: "Tạo hợp đồng", badge: "bg-surface-container-high text-on-surface-variant", dot: "bg-outline" },
  EDIT_SAVE_DOCX: { label: "Lưu chỉnh sửa DOCX", badge: "bg-blue-50 text-blue-700", dot: "bg-blue-500" },
  SEND_TO_EMPLOYEE: { label: "Gửi nhân viên ký", badge: "bg-amber-50 text-amber-800", dot: "bg-amber-500" },
  EMPLOYEE_SIGN: { label: "Nhân viên đã ký Bên B", badge: "bg-teal-50 text-teal-800", dot: "bg-teal-500" },
  EMPLOYEE_REVISION_REQUEST: { label: "Nhân viên yêu cầu bổ sung", badge: "bg-orange-50 text-orange-800", dot: "bg-orange-500" },
  SUBMIT_APPROVAL: { label: "Gửi Giám đốc duyệt", badge: "bg-blue-50 text-blue-700", dot: "bg-blue-500" },
  DIRECTOR_APPROVE: { label: "Giám đốc phê duyệt", badge: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  DIRECTOR_REJECT: { label: "Giám đốc từ chối", badge: "bg-red-50 text-red-700", dot: "bg-red-500" },
  SIGN_OFFICIAL: { label: "Ký chính thức", badge: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  SIGN_REVISION_REQUEST: { label: "Yêu cầu chỉnh sửa sau duyệt", badge: "bg-amber-50 text-amber-700", dot: "bg-amber-500" },
  TERMINATE: { label: "Chấm dứt hợp đồng", badge: "bg-surface-container-high text-on-surface-variant", dot: "bg-outline" },
  FILE_UPLOAD: { label: "Upload file hợp đồng", badge: "bg-blue-50 text-blue-700", dot: "bg-blue-500" },
  FILE_REPLACE: { label: "Thay thế file hợp đồng", badge: "bg-amber-50 text-amber-700", dot: "bg-amber-500" },
  FILE_DELETE: { label: "Xóa file hợp đồng", badge: "bg-red-50 text-red-700", dot: "bg-red-500" },
};

const APPROVAL_STATE_META = {
  DRAFT: { label: "Bản nháp", badge: "bg-surface-container-high text-on-surface-variant" },
  PENDING_EMPLOYEE_SIGN: { label: "Chờ nhân viên ký", badge: "bg-amber-50 text-amber-800" },
  EMPLOYEE_REVISION_REQUESTED: { label: "NV yêu cầu bổ sung", badge: "bg-orange-50 text-orange-800" },
  EMPLOYEE_SIGNED: { label: "Nhân viên đã ký", badge: "bg-teal-50 text-teal-800" },
  EMPLOYEE_DECLINED: { label: "Nhân viên từ chối tái ký", badge: "bg-rose-100 text-rose-800" },
  REWORK_REQUIRED: { label: "Chờ gửi lại", badge: "bg-amber-50 text-amber-700" },
  PENDING_APPROVAL: { label: "Chờ Giám đốc ký", badge: "bg-sky-50 text-sky-700" },
  REJECTED: { label: "Bị từ chối", badge: "bg-red-50 text-red-700" },
  APPROVED: { label: "Chờ Giám đốc ký", badge: "bg-sky-50 text-sky-700" },
  SIGNED: { label: "Đã ký chính thức", badge: "bg-emerald-50 text-emerald-700" },
};

const getApprovalDisplayState = (approval) =>
  approval?.reworkRequired && approval?.state === "DRAFT"
    ? "REWORK_REQUIRED"
    : approval?.state || "DRAFT";

const SUBMISSION_STATUS_META = {
  PENDING_APPROVAL: { label: "Đang chờ duyệt", badge: "bg-blue-50 text-blue-700" },
  APPROVED: { label: "Đã duyệt", badge: "bg-emerald-50 text-emerald-700" },
  REJECTED: { label: "Bị từ chối", badge: "bg-red-50 text-red-700" },
  SUPERSEDED: { label: "Đã thay thế", badge: "bg-surface-container-high text-on-surface-variant" },
};

const SCOPE_LABELS = {
  ALL: "Toàn công ty",
  DEPARTMENT: "Phòng ban của tôi",
  SELF: "Chỉ hồ sơ của tôi",
};

const DEFAULT_CONTRACT_TYPES = [
  "INTERNSHIP",
  "PROBATION",
  "FIXED_TERM",
  "FIXED_TERM_1Y",
  "FIXED_TERM_2Y",
  "FIXED_TERM_3Y",
  "INDEFINITE",
  "FREELANCE",
];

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

const contractTypeLabel = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "—";
  const key = raw.toUpperCase();
  return CONTRACT_TYPE_LABELS[key] || raw;
};

const DRAFT_CONTRACT_TYPES = [
  { value: "INTERNSHIP", label: "Hợp đồng thực tập" },
  { value: "PROBATION", label: "Hợp đồng thử việc" },
  { value: "FIXED_TERM", label: "Hợp đồng xác định thời hạn" },
  { value: "FIXED_TERM_1Y", label: "Hợp đồng xác định thời hạn (12 tháng)" },
  { value: "FIXED_TERM_2Y", label: "Hợp đồng xác định thời hạn (24 tháng)" },
  { value: "FIXED_TERM_3Y", label: "Hợp đồng xác định thời hạn (36 tháng)" },
  { value: "INDEFINITE", label: "Hợp đồng không xác định thời hạn" },
  { value: "FREELANCE", label: "Hợp đồng cộng tác viên / thời vụ" },
];

const AUTO_FILL_FIXED_TERM_MONTHS = {
  FIXED_TERM_1Y: 12,
  FIXED_TERM_2Y: 24,
  FIXED_TERM_3Y: 36,
};

const getAutoFillFixedTermMonths = (contractType) => {
  const value = String(contractType || "").trim().toUpperCase();
  return AUTO_FILL_FIXED_TERM_MONTHS[value] || null;
};

const TEMPLATE_DOWNLOAD_NAMES = {
  INTERNSHIP: "Mau_hop_dong_thuc_tap.docx",
  PROBATION: "Mau_hop_dong_thu_viec.docx",
  FIXED_TERM: "Mau_hop_dong_xac_dinh_thoi_han.docx",
  FIXED_TERM_1Y: "Mau_hop_dong_xac_dinh_thoi_han_12_thang.docx",
  FIXED_TERM_2Y: "Mau_hop_dong_xac_dinh_thoi_han_24_thang.docx",
  FIXED_TERM_3Y: "Mau_hop_dong_xac_dinh_thoi_han_36_thang.docx",
  INDEFINITE: "Mau_hop_dong_khong_xac_dinh_thoi_han.docx",
  FREELANCE: "Mau_hop_dong_cong_tac_vien.docx",
};

const state = {
  status: "ALL",
  keyword: "",
  departmentId: "",
  contractType: "",
  scope: "ALL",
  summary: {
    total: 0,
    draft: 0,
    pending_employee_sign: 0,
    employee_revision: 0,
    reworked: 0,
    employee_signed: 0,
    active: 0,
    expiring: 0,
    expired: 0,
    terminated: 0,
    pending: 0,
    rejected: 0,
    pending_sign: 0,
    signed: 0,
  },
  openedHashContractId: null,
  options: { departments: [], contract_types: [], employees: [], renewable_contracts: [] },
  contracts: [],
  selectedContractIds: new Set(),
  canManage: false,
  canRenew: false,
  canApprove: false,
  canSign: false,
  currentUser: null,
  reviewDecision: "APPROVE",
  suggestedCode: "",
  formMode: "create",
  formBaseContract: null,
  contractTemplates: [],
  templatePreview: null,
  selectedEmployee: null,
  hiredCandidates: [],
  recruitmentOffers: [],
  hiredCandidatesLoading: false,
  hiredCandidatesSearch: "",
  selectedCandidateId: null,
  selectedCandidate: null,
  selectedOfferId: null,
  selectedOffer: null,
  creationMethod: "FROM_TEMPLATE",
  templateUploadReplace: false,
  templateUploadStatus: null,
  terminateContract: null,
  detailContract: null,
  detailFile: null,
  detailHistory: [],
  detailSubmissions: [],
  detailVersions: [],
  detailApproval: null,
  detailPermissions: null,
  detailSigning: null,
  detailTab: "info",
  detailEditingInfo: false,
  detailViewer: {
    type: null,
    mode: "view",
    url: null,
    page: 1,
    pages: 1,
    scale: 1,
    loading: false,
    error: "",
  },
  detailOfficialViewer: {
    contractId: null,
    url: null,
    loading: false,
    error: "",
  },
  detailDocEditor: null,
  detailOnlyOfficeScript: "",
  templateEditor: { scriptUrl: "", editor: null, generation: 0 },
  detailLoading: false,
  detailError: "",
  detailLoadSeq: 0,
  signPreview: {
    pdf: null,
    page: 1,
    total: 0,
    scale: 1,
    fitWidth: true,
    pageWidthPt: 0,
    pageHeightPt: 0,
    renderTask: null,
    renderTasks: [],
    renderComplete: false,
    pages: [],
    canvasCssWidth: 0,
    canvasCssHeight: 0,
    sourceHash: "",
    previewPath: "",
    previewToken: "",
    objectUrl: "",
    placement: { page: 1, x: 48, y: 48, width: 180, height: 72 },
    dragging: false,
    resizing: false,
    dragOffset: null,
  },
  requestSeq: 0,
  searchTimer: null,
};

let modalKeyHandler = null;
let contractOpenHandlerBound = false;

export const getContractStatusFromHash = (hash = window.location.hash) => {
  const baseHash = String(hash || "").split("?")[0];
  if (baseHash === STATUS_META.DRAFT.route) return "DRAFT";
  if (baseHash === STATUS_META.PENDING_EMPLOYEE_SIGN.route) return "PENDING_EMPLOYEE_SIGN";
  if (baseHash === STATUS_META.EMPLOYEE_REVISION_REQUESTED.route) return "EMPLOYEE_REVISION_REQUESTED";
  if (baseHash === STATUS_META.REWORKED.route) return "REWORKED";
  if (baseHash === STATUS_META.EMPLOYEE_SIGNED.route) return "EMPLOYEE_SIGNED";
  if (baseHash === STATUS_META.PENDING_APPROVAL.route) return "PENDING_APPROVAL";
  if (baseHash === STATUS_META.REJECTED.route) return "REJECTED";
  if (baseHash === STATUS_META.PENDING_SIGN.route) return "PENDING_SIGN";
  if (baseHash === STATUS_META.SIGNED.route) return "SIGNED";
  if (baseHash === STATUS_META.ACTIVE.route) return "ACTIVE";
  if (baseHash === STATUS_META.EXPIRING_SOON.route) return "EXPIRING_SOON";
  if (baseHash === STATUS_META.EXPIRED.route) return "EXPIRED";
  if (baseHash === STATUS_META.TERMINATED.route) return "TERMINATED";
  return "ALL";
};

const getContractIdFromHash = (hash = window.location.hash) => {
  const str = String(hash || "");
  const queryIdx = str.indexOf("?");
  if (queryIdx < 0) return null;
  const params = new URLSearchParams(str.slice(queryIdx + 1));
  const id = Number(params.get("contractId") || 0);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const formatDate = (value) => {
  if (!value) return "—";
  const [year, month, day] = String(value).slice(0, 10).split("-");
  if (!year || !month || !day) return "—";
  return `${day}/${month}/${year}`;
};

const formatCurrency = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return `${new Intl.NumberFormat("vi-VN").format(number)} ₫`;
};

const truncate = (value, length = 60) => {
  const text = String(value ?? "");
  return text.length > length ? `${text.slice(0, length)}…` : text;
};

const todayIso = () => {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const toIsoDate = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const addDays = (isoDate, days) => {
  const date = new Date(`${isoDate}T00:00:00`);
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
};

const addMonths = (isoDate, months) => {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(year, month - 1 + months, day);
  if (date.getDate() !== day) date.setDate(0);
  return toIsoDate(date);
};

const isIndefiniteType = (contractType) => {
  const value = String(contractType || "").trim().toUpperCase();
  return (
    value === "INDEFINITE" ||
    value === "FREELANCE" ||
    value.toLowerCase().includes("không xác định")
  );
};

const getDefaultEndDate = (startDate, contractType) => {
  if (!startDate || isIndefiniteType(contractType)) return "";

  const autoMonths = getAutoFillFixedTermMonths(contractType);
  if (!autoMonths) return "";

  return addMonths(startDate, autoMonths);
};

const showToast = (message, type = "info") =>
  window.showToast?.(message, type);

const showNotice = (message) => {
  const notice = document.getElementById("contractsNotice");
  if (!notice) return;

  notice.className =
    "flex items-start gap-space-sm rounded-lg border border-error/40 bg-error-container text-on-error-container px-space-md py-space-sm font-body-sm text-body-sm";
  notice.innerHTML = `
    <span class="material-symbols-outlined text-[18px]">error</span>
    <span>${escapeHtml(message)}</span>
  `;
};

const hideNotice = () => {
  const notice = document.getElementById("contractsNotice");
  if (!notice) return;
  notice.className = "hidden";
  notice.innerHTML = "";
};

const setText = (selector, text) => {
  const element = document.querySelector(selector);
  if (element) element.textContent = text;
};

const ensureViewMounted = () => {
  if (!window.__HRM_SPA__) return;

  const main = document.querySelector("main");
  if (!main) return;

  const doc = new DOMParser().parseFromString(contractsHtml, "text/html");
  const view = doc.querySelector("main > div");
  const modalIds = [
    "modal-contract-form",
    "modal-contract-terminate",
    "modal-contract-detail",
    "modal-contract-send-employee",
    "modal-contract-submit-approval",
    "modal-contract-review",
    "modal-contract-sign",
    "modal-contract-signing-revision",
    "modal-template-editor",
  ];
  const modals = modalIds
    .map((id) => doc.getElementById(id))
    .filter(Boolean);

  state.templateEditor.generation += 1;
  destroyTemplateEditor();
  resetContractSignPreview();
  main.innerHTML = "";
  modalIds.forEach((id) => document.getElementById(id)?.remove());

  if (view) main.appendChild(document.importNode(view, true));
  modals.forEach((modal) => document.body.appendChild(document.importNode(modal, true)));

  const renewalMount = document.getElementById("contractRenewalMount");
  if (renewalMount) renewalMount.innerHTML = renderContractRenewalSection();
};

const applyStatusHeader = () => {
  const config = STATUS_META[state.status] || STATUS_META.ALL;
  setText("#contractsTitle", config.title);
  setText("#contractsSubtitle", config.subtitle);

  document.querySelectorAll("[data-contract-tab]").forEach((button) => {
    const isActive = button.getAttribute("data-contract-tab") === state.status;
    button.classList.toggle("border-primary-container", isActive);
    button.classList.toggle("border-transparent", !isActive);
    button.classList.toggle("text-primary", isActive);
    button.classList.toggle("text-on-surface-variant", !isActive);
    button.classList.toggle("font-semibold", isActive);
  });

  document.querySelectorAll("[data-contract-status]").forEach((card) => {
    const isActive = card.getAttribute("data-contract-status") === state.status;
    card.classList.toggle("ring-1", isActive);
    card.classList.toggle("ring-primary-container", isActive);
    card.classList.toggle("border-transparent", !isActive);
  });
};

const renderHeaderBadges = (user, total) => {
  setText("#contractsTotalBadge", `${total} hợp đồng`);
  setText("#contractsScopeBadge", `Phạm vi: ${SCOPE_LABELS[state.scope] || "—"}`);
  setText("#contractsRoleBadge", user?.role_name || user?.role_id || "—");
};

const renderSummary = () => {
  setText("#countContractActive", String(state.summary.active));
  setText("#countContractExpiring", String(state.summary.expiring));
  setText("#countContractExpired", String(state.summary.expired));
  setText("#countContractTerminated", String(state.summary.terminated));
  setText("#countContractPendingEmployee", String(state.summary.pending_employee_sign || 0));
  setText("#countContractEmployeeRevision", String(state.summary.employee_revision || 0));
  setText("#countContractReworked", String(state.summary.reworked || 0));
  setText("#countContractEmployeeSigned", String(state.summary.employee_signed || 0));
  setText("#countContractPending", String(state.summary.pending || 0));
  setText("#countContractRejected", String(state.summary.rejected || 0));
  setText("#countContractPendingSign", String(state.summary.pending_sign || 0));
  setText("#countContractSigned", String(state.summary.signed || 0));
  setText("#countTabAll", String(state.summary.total));
  setText("#countTabDraft", String(state.summary.draft || 0));
  setText("#countTabPendingEmployee", String(state.summary.pending_employee_sign || 0));
  setText("#countTabEmployeeRevision", String(state.summary.employee_revision || 0));
  setText("#countTabReworked", String(state.summary.reworked || 0));
  setText("#countTabEmployeeSigned", String(state.summary.employee_signed || 0));
  setText("#countTabActive", String(state.summary.active));
  setText("#countTabExpiring", String(state.summary.expiring));
  setText("#countTabExpired", String(state.summary.expired));
  setText("#countTabTerminated", String(state.summary.terminated));
  setText("#countTabPending", String(state.summary.pending || 0));
  setText("#countTabRejected", String(state.summary.rejected || 0));
  setText("#countTabPendingSign", String(state.summary.pending_sign || 0));
  setText("#countTabSigned", String(state.summary.signed || 0));
};

const renderDepartmentOptions = () => {
  const select = document.getElementById("filterContractDepartment");
  if (!select) return;

  const current = state.departmentId;
  select.innerHTML =
    '<option value="">Phòng ban: Tất cả</option>' +
    (state.options.departments || [])
      .map(
        (department) =>
          `<option value="${escapeHtml(department.id)}">${escapeHtml(department.name)}</option>`,
      )
      .join("");

  if ([...select.options].some((option) => option.value === current)) {
    select.value = current;
  }
};

const getContractTypes = () =>
  [...new Set([...(state.options.contract_types || []), ...DEFAULT_CONTRACT_TYPES])];

const renderTypeOptions = () => {
  const select = document.getElementById("filterContractType");
  if (!select) return;

  const current = state.contractType;
  select.innerHTML =
    '<option value="">Loại HĐ: Tất cả</option>' +
    DRAFT_CONTRACT_TYPES.map(
      (type) =>
        `<option value="${escapeHtml(type.value)}">${escapeHtml(type.label)}</option>`,
    ).join("");

  if ([...select.options].some((option) => option.value === current)) {
    select.value = current;
  }
};

const renderChips = () => {
  const container = document.getElementById("contractsChips");
  if (!container) return;

  const chips = [];
  const clearButton = (key, label) => `
    <button type="button" class="inline-flex items-center gap-1 rounded-full bg-primary-fixed px-2 py-0.5 text-on-primary-fixed hover:opacity-80 transition-opacity" data-clear-contract-filter="${key}">
      <span>${escapeHtml(label)}</span>
      <span class="material-symbols-outlined text-[14px]">close</span>
    </button>
  `;

  if (state.status !== "ALL") {
    chips.push(
      clearButton(
        "status",
        `Trạng thái: ${STATUS_META[state.status]?.title || state.status}`,
      ),
    );
  }

  if (state.keyword) {
    chips.push(clearButton("keyword", `Từ khóa: ${state.keyword}`));
  }

  if (state.departmentId) {
    const department = (state.options.departments || []).find(
      (item) => String(item.id) === String(state.departmentId),
    );
    chips.push(clearButton("department", `Phòng ban: ${department?.name || state.departmentId}`));
  }

  if (state.contractType) {
    chips.push(clearButton("type", `Loại HĐ: ${contractTypeLabel(state.contractType)}`));
  }

  container.innerHTML = `<span class="text-on-surface-variant">Đang lọc theo:</span>${
    chips.length
      ? chips.join("")
      : '<span class="text-on-surface-variant italic">Chưa có bộ lọc bổ sung</span>'
  }`;
};

const renderPermissionControls = () => {
  const buttons = [
    "btnCreateContract",
    "btnRenewContract",
    "btnTerminateContract",
  ];

  buttons.forEach((id) => {
    const button = document.getElementById(id);
    if (button) button.hidden = id === "btnRenewContract" ? !state.canRenew : !state.canManage;
  });

  const draftTab = document.getElementById("contractDraftTab");
  if (draftTab) {
    draftTab.classList.toggle("hidden", !state.canManage);
  }

  for (const id of [
    "contractPendingEmployeeCard",
    "contractEmployeeRevisionCard",
    "contractReworkedCard",
    "contractEmployeeSignedCard",
    "contractPendingEmployeeTab",
    "contractEmployeeRevisionTab",
    "contractReworkedTab",
    "contractEmployeeSignedTab",
  ]) {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("hidden", !state.canManage);
  }

  const batchBar = document.getElementById("contractsBatchBar");
  if (batchBar) {
    batchBar.classList.toggle("hidden", !state.canManage);
  }

  const pendingCard = document.getElementById("contractPendingCard");
  if (pendingCard) {
    pendingCard.classList.toggle("hidden", !(state.canApprove || state.canManage));
  }

  const pendingTab = document.getElementById("contractPendingTab");
  if (pendingTab) {
    pendingTab.classList.toggle("hidden", !(state.canApprove || state.canManage));
  }

  const rejectedCard = document.getElementById("contractRejectedCard");
  if (rejectedCard) {
    rejectedCard.classList.toggle("hidden", !state.canManage);
  }

  const rejectedTab = document.getElementById("contractRejectedTab");
  if (rejectedTab) {
    rejectedTab.classList.toggle("hidden", !state.canManage);
  }

  const pendingSignCard = document.getElementById("contractPendingSignCard");
  if (pendingSignCard) {
    pendingSignCard.classList.toggle("hidden", !state.canSign);
  }

  const pendingSignTab = document.getElementById("contractPendingSignTab");
  if (pendingSignTab) {
    pendingSignTab.classList.toggle("hidden", !state.canSign);
  }

  const signedCard = document.getElementById("contractSignedCard");
  if (signedCard) {
    signedCard.classList.toggle("hidden", !state.canSign);
  }

  const signedTab = document.getElementById("contractSignedTab");
  if (signedTab) {
    signedTab.classList.toggle("hidden", !state.canSign);
  }
};

const isContractSendableToEmployee = (contract) => {
  if (!state.canManage || !contract) return false;
  if (contract.status === "TERMINATED") return false;
  const approvalStatus = contract.approval_status || "DRAFT";
  return approvalStatus === "DRAFT";
};

const isContractSubmittable = (contract) => {
  if (!state.canManage || !contract) return false;
  if (contract.status === "TERMINATED") return false;
  return contract.approval_status === "EMPLOYEE_SIGNED";
};

const isContractBatchSelectable = (contract) =>
  isContractSendableToEmployee(contract) || isContractSubmittable(contract);

const syncBatchSelectionUI = () => {
  const validIds = new Set(
    state.contracts.filter(isContractBatchSelectable).map((c) => String(c.id)),
  );
  Array.from(state.selectedContractIds).forEach((id) => {
    if (!validIds.has(String(id))) state.selectedContractIds.delete(id);
  });

  const selectedRows = state.contracts.filter((c) =>
    state.selectedContractIds.has(String(c.id)),
  );
  const selectedSendCount = selectedRows.filter(isContractSendableToEmployee).length;
  const selectedSubmitCount = selectedRows.filter(isContractSubmittable).length;
  const selectedCount = selectedRows.length;
  const selectableCount = validIds.size;

  const countEl = document.getElementById("contractsSelectedCount");
  if (countEl) {
    countEl.textContent =
      selectedCount > 0
        ? `Đã chọn ${selectedCount}/${selectableCount} hợp đồng hợp lệ`
        : selectableCount > 0
          ? `Có ${selectableCount} hợp đồng sẵn sàng gửi nhân viên hoặc trình Giám đốc`
          : "Không có hợp đồng chờ xử lý trong danh sách hiện tại";
  }

  const batchSendBtn = document.getElementById("btnBatchSendToEmployee");
  if (batchSendBtn) {
    batchSendBtn.disabled = selectedSendCount === 0;
  }

  const batchBtn = document.getElementById("btnBatchSubmitApproval");
  if (batchBtn) {
    batchBtn.disabled = selectedSubmitCount === 0;
  }

  const clearBtn = document.getElementById("btnClearContractSelection");
  if (clearBtn) {
    clearBtn.classList.toggle("hidden", selectedCount === 0);
  }

  const selectAllBtn = document.getElementById("btnSelectAllSubmittable");
  if (selectAllBtn) {
    selectAllBtn.disabled = selectableCount === 0;
    selectAllBtn.textContent =
      selectedCount > 0 && selectedCount === selectableCount
        ? "Bỏ chọn tất cả"
        : `Chọn tất cả HĐ hợp lệ (${selectableCount})`;
  }

  const selectAllCheckbox = document.getElementById("contractsSelectAll");
  if (selectAllCheckbox) {
    selectAllCheckbox.disabled = selectableCount === 0;
    selectAllCheckbox.checked =
      selectableCount > 0 && selectedCount === selectableCount;
    selectAllCheckbox.indeterminate =
      selectedCount > 0 && selectedCount < selectableCount;
  }
};

const renderRows = () => {
  const tbody = document.getElementById("contractsBody");
  if (!tbody) return;

  if (!state.contracts.length) {
    tbody.innerHTML = `
      <tr>
        <td class="px-3 py-10 text-center text-on-surface-variant" colspan="14">
          <div class="flex flex-col items-center gap-2">
            <span class="material-symbols-outlined text-[34px] text-outline">contract</span>
            <span>Không có hợp đồng phù hợp với bộ lọc hiện tại.</span>
          </div>
        </td>
      </tr>
    `;
    syncBatchSelectionUI();
    return;
  }

  tbody.innerHTML = state.contracts
    .map((contract) => {
      const approvalStatus = contract.approval_status || "DRAFT";
      const isSuperseded = Boolean(
        Number(contract.is_superseded) || contract.superseded_at,
      );
      const isPendingEmployeeSign = approvalStatus === "PENDING_EMPLOYEE_SIGN";
      const isEmployeeRevision = approvalStatus === "EMPLOYEE_REVISION_REQUESTED";
      const isReworked =
        approvalStatus === "DRAFT" &&
        contract.status === "DRAFT" &&
        Boolean(String(contract.revision_request || contract.rejection_reason || "").trim());
      const isEmployeeSigned = approvalStatus === "EMPLOYEE_SIGNED";
      const isPending = approvalStatus === "PENDING_APPROVAL";
      const isPendingSign = approvalStatus === "APPROVED";
      const isSigned = approvalStatus === "SIGNED";
      const effectiveStatus = contract.effective_status || contract.status;
      const statusKey = isReworked
        ? "REWORKED"
        : ["EXPIRING_SOON", "EXPIRED", "TERMINATED"].includes(effectiveStatus)
          ? effectiveStatus
          : [
              "PENDING_EMPLOYEE_SIGN",
              "EMPLOYEE_REVISION_REQUESTED",
              "EMPLOYEE_SIGNED",
              "PENDING_APPROVAL",
              "REJECTED",
              "APPROVED",
              "SIGNED",
            ].includes(approvalStatus)
            ? approvalStatus
            : effectiveStatus;
      const status = STATUS_BADGES[statusKey] || STATUS_BADGES.TERMINATED;
      const isRejected = approvalStatus === "REJECTED";
      const selectable = isContractBatchSelectable(contract);
      const isChecked = selectable && state.selectedContractIds.has(String(contract.id));
      const note = contract.note
        ? `<span title="${escapeHtml(contract.note)}">${escapeHtml(truncate(contract.note))}</span>`
        : '<span class="text-on-surface-variant">—</span>';
      const conditionalBadge = contract.is_conditional_renewal
        ? `<div class="mt-1"><span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">Tái ký có điều kiện</span></div>`
        : "";
      const supersededNote =
        isSuperseded && contract.renewed_to_contract_code
          ? `<div class="mt-1 font-label-sm text-label-sm text-primary">Đã chuyển sang ${escapeHtml(contract.renewed_to_contract_code)}</div>`
          : conditionalBadge;
      const rejectionNote = isRejected
        ? `<div class="mt-1 text-error font-label-sm text-label-sm" title="${escapeHtml(contract.rejection_reason || "")}">Lý do: ${escapeHtml(truncate(contract.rejection_reason || "—"))}</div>
           ${contract.revision_request ? `<div class="mt-0.5 text-amber-700 font-label-sm text-label-sm" title="${escapeHtml(contract.revision_request)}">Yêu cầu: ${escapeHtml(truncate(contract.revision_request))}</div>` : ""}`
        : isEmployeeRevision
          ? `<div class="mt-1 text-orange-800 font-label-sm text-label-sm" title="${escapeHtml(contract.revision_request || contract.rejection_reason || "")}">NV yêu cầu sửa: ${escapeHtml(truncate(contract.revision_request || contract.rejection_reason || "—"))}</div>`
          : isReworked
            ? `<div class="mt-1 text-indigo-800 font-label-sm text-label-sm" title="${escapeHtml(contract.revision_request || contract.rejection_reason || "")}">Đã sửa theo YC: ${escapeHtml(truncate(contract.revision_request || contract.rejection_reason || "—"))}</div>`
            : "";
      const submittedCell = isPending
        ? `<div class="whitespace-nowrap">${escapeHtml(formatDateTime(contract.submitted_at))}</div>
           <div class="mt-1 font-label-sm text-label-sm text-blue-700">Vòng ${escapeHtml(contract.approval_round || 1)}${contract.submitted_by_name ? ` • ${escapeHtml(contract.submitted_by_name)}` : ""}</div>`
        : isPendingEmployeeSign
          ? `<div class="whitespace-nowrap">${escapeHtml(formatDateTime(contract.employee_sent_at))}</div>
             <div class="mt-1 font-label-sm text-label-sm text-amber-800">Đã gửi NV ký</div>`
          : isEmployeeRevision
            ? `<div class="whitespace-nowrap">${escapeHtml(formatDateTime(contract.employee_sent_at))}</div>
               <div class="mt-1 font-label-sm text-label-sm text-orange-800">NV yêu cầu bổ sung</div>`
            : isReworked
              ? `<div class="whitespace-nowrap">${escapeHtml(formatDateTime(contract.employee_sent_at))}</div>
                 <div class="mt-1 font-label-sm text-label-sm text-indigo-800">HR đã sửa · Chờ gửi lại</div>`
              : isEmployeeSigned
              ? `<div class="whitespace-nowrap">${escapeHtml(formatDateTime(contract.employee_signed_at))}</div>
                 <div class="mt-1 font-label-sm text-label-sm text-teal-800">${escapeHtml(contract.signed_by_employee_name || contract.full_name || "NV đã ký")} • Chờ trình GĐ</div>`
              : isPendingSign
                ? `<div class="whitespace-nowrap">${escapeHtml(formatDateTime(contract.approved_at))}</div>
                   <div class="mt-1 font-label-sm text-label-sm text-sky-700">Đã duyệt${contract.approver_name ? ` • ${escapeHtml(contract.approver_name)}` : ""}</div>`
                : isSigned
                  ? `<div class="whitespace-nowrap">${escapeHtml(formatDateTime(contract.signed_at))}</div>
                     <div class="mt-1 font-label-sm text-label-sm text-emerald-700">${escapeHtml(contract.signed_by_name || "Đã ký")}${contract.signed_version_no ? ` • v${escapeHtml(contract.signed_version_no)}` : ""}</div>`
                  : '<span class="text-on-surface-variant">—</span>';

      const manageActions =
        state.canManage && !isSuperseded && contract.status !== "TERMINATED"
          ? `<button type="button" class="w-8 h-8 rounded hover:bg-surface-container-high text-primary flex items-center justify-center" data-contract-action="renew" data-contract-id="${escapeHtml(contract.id)}" title="Gia hạn / Tái ký">
              <span class="material-symbols-outlined text-[18px]">autorenew</span>
            </button>`
          : "";

      const sendToEmployeeAction =
        isContractSendableToEmployee(contract)
          ? `<button type="button" class="w-8 h-8 rounded hover:bg-amber-50 text-amber-700 flex items-center justify-center" data-contract-action="send-employee" data-contract-id="${escapeHtml(contract.id)}" title="Gửi nhân viên xem xét & ký">
              <span class="material-symbols-outlined text-[18px]">forward_to_inbox</span>
            </button>`
          : "";

      const submitApprovalAction =
        isContractSubmittable(contract)
          ? `<button type="button" class="w-8 h-8 rounded hover:bg-emerald-50 text-emerald-700 flex items-center justify-center" data-contract-action="submit-approval" data-contract-id="${escapeHtml(contract.id)}" title="Gửi lên Giám đốc phê duyệt">
              <span class="material-symbols-outlined text-[18px]">send</span>
            </button>`
          : "";

      const reviewAction =
        state.canApprove && isPending
          ? `<button type="button" class="w-8 h-8 rounded hover:bg-primary-fixed text-primary flex items-center justify-center" data-contract-action="review" data-contract-id="${escapeHtml(contract.id)}" title="Phê duyệt hợp đồng">
              <span class="material-symbols-outlined text-[18px]">fact_check</span>
            </button>`
          : "";

      const reworkAction =
        state.canManage && (isRejected || isEmployeeRevision || isReworked)
          ? `<button type="button" class="w-8 h-8 rounded hover:bg-amber-50 text-amber-700 flex items-center justify-center" data-contract-action="rework" data-contract-id="${escapeHtml(contract.id)}" title="Chỉnh sửa theo yêu cầu">
              <span class="material-symbols-outlined text-[18px]">edit_document</span>
            </button>`
          : "";

      const signAction =
        state.canSign && isPendingSign && !contract.signed_at
          ? `<button type="button" class="w-8 h-8 rounded hover:bg-emerald-50 text-emerald-700 flex items-center justify-center" data-contract-action="sign" data-contract-id="${escapeHtml(contract.id)}" title="Ký chính thức hợp đồng">
              <span class="material-symbols-outlined text-[18px]">draw</span>
            </button>`
          : "";

      const actions = `<div class="flex items-center justify-center gap-1">
        <button type="button" class="w-8 h-8 rounded hover:bg-surface-container-high text-primary flex items-center justify-center" data-contract-action="view" data-contract-id="${escapeHtml(contract.id)}" title="Xem chi tiết hợp đồng">
          <span class="material-symbols-outlined text-[18px]">visibility</span>
        </button>
        ${sendToEmployeeAction}
        ${submitApprovalAction}
        ${reworkAction}
        ${reviewAction}
        ${signAction}
        ${manageActions}
      </div>`;

      const isLeavingSoon = Boolean(contract.is_leaving_soon && contract.leaving_soon);
      const leavingSoon = contract.leaving_soon || null;
      const leavingCountdown = isLeavingSoon && contract.end_date
        ? computeContractCountdown(contract.end_date)
        : null;
      const rowClasses = isLeavingSoon
        ? "cursor-pointer bg-red-50/95 hover:bg-red-100/90 border-l-4 border-l-red-600 transition-colors"
        : `cursor-pointer hover:bg-surface-container-low/60 transition-colors ${isChecked ? "bg-primary-fixed/25" : ""}`;
      const rowTitle = isLeavingSoon
        ? `Nhân viên sắp nghỉ việc (${leavingSoon.label}) — Nhấn để xem hợp đồng & đồng hồ đếm ngược thời gian hết hạn`
        : "Nhấn để xem chi tiết hợp đồng";
      const leavingCodeTag = isLeavingSoon
        ? `<div class="mt-1 flex flex-wrap items-center gap-1">
             <span class="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white shadow-xs">
               <span class="w-1.5 h-1.5 rounded-full bg-white animate-pulse"></span>
               Sắp nghỉ việc
             </span>
             <span class="inline-flex items-center rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-800 border border-red-200">${escapeHtml(leavingSoon.label)}</span>
           </div>`
        : "";
      const leavingEndDateCountdown =
        isLeavingSoon && contract.end_date
          ? `<div class="mt-1 inline-flex items-center gap-1 rounded bg-red-100/90 border border-red-200 px-1.5 py-0.5 font-mono text-[11px] font-bold text-red-700" title="Đếm ngược thời gian hết hợp đồng">
               <span class="material-symbols-outlined text-[13px]">timer</span>
               <span data-expiry-countdown="${escapeHtml(contract.end_date)}">${escapeHtml(leavingCountdown?.compactText || "")}</span>
             </div>`
          : "";
      const leavingStatusBadge = isLeavingSoon
        ? `<div class="mb-1">
             <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm font-bold bg-red-600 text-white">
               <span class="material-symbols-outlined text-[13px]">person_off</span>
               Sắp nghỉ việc
             </span>
           </div>`
        : "";
      const leavingReasonNote =
        isLeavingSoon && leavingSoon?.reason
          ? `<div class="mt-1 text-red-700 font-label-sm text-label-sm" title="${escapeHtml(leavingSoon.reason)}">${escapeHtml(leavingSoon.label)}: ${escapeHtml(truncate(leavingSoon.reason, 70))}</div>`
          : "";

      return `
        <tr class="${rowClasses}" data-contract-id="${escapeHtml(contract.id)}" title="${escapeHtml(rowTitle)}">
          <td class="px-3 py-3 text-center" data-contract-checkbox-cell>
            <input
              type="checkbox"
              class="w-4 h-4 rounded border-outline accent-primary cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              data-contract-select="${escapeHtml(contract.id)}"
              ${isChecked ? "checked" : ""}
              ${selectable ? "" : "disabled"}
              title="${selectable ? "Chọn hợp đồng để xử lý hàng loạt" : "Hợp đồng ở trạng thái này không có thao tác gửi hàng loạt"}"
            />
          </td>
          <td class="px-3 py-3">
            <span class="font-label-md text-label-md font-semibold ${isLeavingSoon ? "text-red-700" : "text-primary"}">${escapeHtml(contract.contract_code)}</span>
            ${leavingCodeTag}
          </td>
          <td class="px-3 py-3 ${isLeavingSoon ? "text-red-900 font-medium" : "text-on-surface-variant"}">${escapeHtml(contract.employee_code)}</td>
          <td class="px-3 py-3 font-medium ${isLeavingSoon ? "text-red-900 font-semibold" : "text-on-surface"}">${escapeHtml(contract.full_name)}</td>
          <td class="px-3 py-3 ${isLeavingSoon ? "text-red-900/80" : "text-on-surface-variant"}">${escapeHtml(contract.department_name || "—")}</td>
          <td class="px-3 py-3 ${isLeavingSoon ? "text-red-900/80" : "text-on-surface-variant"}">${escapeHtml(contractTypeLabel(contract.contract_type))}</td>
          <td class="px-3 py-3 whitespace-nowrap">${formatDate(contract.start_date)}</td>
          <td class="px-3 py-3 whitespace-nowrap">
            <div class="${isLeavingSoon ? "font-bold text-red-700" : ""}">${formatDate(contract.end_date)}</div>
            ${leavingEndDateCountdown}
          </td>
          <td class="px-3 py-3">${submittedCell}</td>
          <td class="px-3 py-3 text-right whitespace-nowrap">${formatCurrency(contract.signed_salary)}</td>
          <td class="px-3 py-3 text-right whitespace-nowrap">${formatCurrency(contract.insurance_salary)}</td>
          <td class="px-3 py-3 text-center">
            ${leavingStatusBadge}
            <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${status.badge}">
              <span class="w-1.5 h-1.5 rounded-full ${status.dot}"></span>
              ${status.label}
            </span>
          </td>
          <td class="px-3 py-3 text-on-surface-variant max-w-[220px]">${note}${supersededNote}${rejectionNote}${leavingReasonNote}</td>
          <td class="px-3 py-3 text-center">${actions}</td>
        </tr>
      `;
    })
    .join("");

  syncBatchSelectionUI();
  startCountdownTicker();
};

const renderTableLoading = () => {
  const tbody = document.getElementById("contractsBody");
  if (!tbody) return;

  tbody.innerHTML = `
    <tr>
      <td class="px-3 py-10 text-center text-on-surface-variant" colspan="14">
        <span class="inline-flex items-center gap-2">
          <span class="w-4 h-4 rounded-full border-2 border-primary border-t-transparent animate-spin"></span>
          Đang tải danh sách hợp đồng...
        </span>
      </td>
    </tr>
  `;
};

const renderTableError = (message) => {
  const tbody = document.getElementById("contractsBody");
  if (!tbody) return;

  tbody.innerHTML = `
    <tr>
      <td class="px-3 py-10 text-center" colspan="14">
        <div class="flex flex-col items-center gap-2 text-error">
          <span class="material-symbols-outlined text-[32px]">error</span>
          <span>${escapeHtml(message)}</span>
          <button type="button" class="mt-2 h-8 px-3 rounded bg-primary text-on-primary font-label-md text-label-md" data-contract-retry>
            Thử lại
          </button>
        </div>
      </td>
    </tr>
  `;
};

const getRenewableContracts = () => {
  const source =
    state.options.renewable_contracts?.length > 0
      ? state.options.renewable_contracts
      : state.contracts.filter(
          (contract) =>
            ["ACTIVE", "EXPIRING_SOON", "EXPIRED"].includes(contract.status),
        );

  return [...source].sort((a, b) =>
    String(a.employee_code).localeCompare(String(b.employee_code)),
  );
};

const getTerminableContracts = () => {
  const map = new Map();

  [...(state.options.renewable_contracts || []), ...state.contracts].forEach(
    (contract) => {
      if (contract.status !== "TERMINATED") map.set(contract.id, contract);
    },
  );

  return [...map.values()].sort((a, b) =>
    String(a.employee_code).localeCompare(String(b.employee_code)),
  );
};

const getActiveEmployeesByDepartment = (departmentId = "") => {
  const all = state.options.employees || [];
  const active = all.filter(
    (emp) => String(emp.work_status || "").trim().toUpperCase() !== "RESIGNED",
  );
  if (!departmentId) return [];
  return active.filter(
    (emp) => String(emp.department_id || "") === String(departmentId),
  );
};

const populateFormDepartmentOptions = () => {
  const select = document.getElementById("contractFormDepartment");
  if (!select) return;

  const current = select.value;
  const deptMap = new Map();

  (state.options.departments || []).forEach((d) => {
    const id = String(d.id ?? d.department_id ?? "");
    const name = d.name || d.department_name || "";
    if (id && name) deptMap.set(id, name);
  });

  if (!deptMap.size) {
    (state.options.employees || []).forEach((emp) => {
      if (
        emp.department_id &&
        emp.department_name &&
        String(emp.work_status || "").toUpperCase() !== "RESIGNED"
      ) {
        deptMap.set(String(emp.department_id), emp.department_name);
      }
    });
  }

  select.innerHTML =
    '<option value="">-- Chọn phòng ban --</option>' +
    [...deptMap.entries()]
      .map(([id, name]) => {
        const count = getActiveEmployeesByDepartment(id).length;
        return `<option value="${escapeHtml(id)}">${escapeHtml(name)} (${count} nhân viên)</option>`;
      })
      .join("");

  if ([...select.options].some((option) => option.value === current)) {
    select.value = current;
  }
};

const populateEmployeeOptions = (departmentId = null) => {
  const select = document.getElementById("contractEmployee");
  if (!select) return;

  const deptSelect = document.getElementById("contractFormDepartment");
  const countHint = document.getElementById("contractPickerCount");
  const effectiveDeptId =
    departmentId !== null ? departmentId : deptSelect?.value || "";

  if (state.formMode === "renew") {
    const current = select.value;
    select.innerHTML =
      '<option value="">Chọn nhân viên</option>' +
      (state.options.employees || [])
        .map(
          (employee) =>
            `<option value="${escapeHtml(employee.id)}" data-employee-code="${escapeHtml(employee.employee_code)}">${escapeHtml(employee.employee_code)} - ${escapeHtml(employee.full_name)}</option>`,
        )
        .join("");
    if ([...select.options].some((option) => option.value === current)) {
      select.value = current;
    }
    return;
  }

  if (!effectiveDeptId) {
    select.innerHTML = '<option value="">Vui lòng chọn phòng ban trước</option>';
    select.value = "";
    select.disabled = true;
    if (countHint) {
      countHint.textContent = "Chọn phòng ban để hiện nhân viên đang làm việc";
    }
    return;
  }

  const list = getActiveEmployeesByDepartment(effectiveDeptId);
  const current = select.value;
  select.disabled = false;
  select.innerHTML =
    `<option value="">-- Chọn nhân viên (${list.length} thành viên đang làm việc) --</option>` +
    list
      .map((employee) => {
        const pos = employee.position_title ? ` · ${employee.position_title}` : "";
        return `<option value="${escapeHtml(employee.id)}" data-employee-code="${escapeHtml(employee.employee_code)}">${escapeHtml(employee.employee_code)} - ${escapeHtml(employee.full_name)}${escapeHtml(pos)}</option>`;
      })
      .join("");

  if (countHint) {
    countHint.textContent = `Hiển thị ${list.length} thành viên đang làm việc (đã ẩn nhân viên nghỉ việc)`;
  }

  if ([...select.options].some((option) => option.value === current)) {
    select.value = current;
  } else {
    select.value = "";
  }
};

const populateFormTypeOptions = () => {
  const select = document.getElementById("contractType");
  if (!select) return;

  const current = select.value;
  const options =
    state.formMode === "create"
      ? DRAFT_CONTRACT_TYPES.map((type) => ({ value: type.value, label: type.label }))
      : getContractTypes().map((type) => ({ value: type, label: contractTypeLabel(type) }));

  select.innerHTML =
    '<option value="">Chọn loại hợp đồng</option>' +
    options
      .map(
        (type) =>
          `<option value="${escapeHtml(type.value)}">${escapeHtml(type.label)}</option>`,
      )
      .join("");

  if ([...select.options].some((option) => option.value === current)) {
    select.value = current;
  }
};

const EMPLOYEE_INFO_FIELDS = [
  ["contractEmployeeCode", "employee_code"],
  ["contractEmployeeName", "full_name"],
  ["contractDob", "dob"],
  ["contractAddress", "address"],
  ["contractPhone", "phone"],
  ["contractEmail", "email"],
  ["contractDepartmentName", "department_name"],
  ["contractPositionName", "position_title"],
];

const normalizeGender = (value) => {
  const gender = String(value || "").trim().toUpperCase();
  if (["MALE", "NAM", "M"].includes(gender)) return "MALE";
  if (["FEMALE", "NU", "NỮ", "F"].includes(gender)) return "FEMALE";
  if (["OTHER", "KHAC", "KHÁC", "O"].includes(gender)) return "OTHER";
  return "";
};

const applyEmployeeSelection = (employeeId) => {
  const employee = (state.options.employees || []).find(
    (item) => String(item.id) === String(employeeId),
  );

  state.selectedEmployee = employee || null;

  EMPLOYEE_INFO_FIELDS.forEach(([elementId, field]) => {
    const element = document.getElementById(elementId);
    if (!element) return;
    let val = employee?.[field] ?? "";
    if (field === "dob" && val) val = String(val).slice(0, 10);
    element.value = val;
  });

  const gender = document.getElementById("contractGender");
  if (gender) gender.value = normalizeGender(employee?.gender);

  // Tự động điền Lương cơ bản & Lương đóng BHXH từ hồ sơ nhân viên
  const salaryEl = document.getElementById("contractSalary");
  if (salaryEl) {
    salaryEl.value =
      employee?.base_salary != null && Number(employee.base_salary) > 0
        ? Math.round(Number(employee.base_salary))
        : "";
  }
  const insEl = document.getElementById("contractInsurance");
  if (insEl) {
    insEl.value =
      employee?.insurance_salary != null && Number(employee.insurance_salary) > 0
        ? Math.round(Number(employee.insurance_salary))
        : "";
  }

  const hint = document.getElementById("contractEmployeeInfoHint");
  if (hint) {
    hint.textContent = employee
      ? `Đã điền đầy đủ thông tin hồ sơ của ${employee.full_name}`
      : "Tự động điền từ hồ sơ nhân sự";
  }

  setFormError("");
};

const formatFileSize = (bytes) => {
  const size = Number(bytes);
  if (!Number.isFinite(size) || size <= 0) return "—";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
};

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
};

const estimatePdfPages = (buffer) => {
  const text = new TextDecoder("latin1").decode(buffer);
  const matches = text.match(/\/Type\s*\/Page\b/g) || [];
  return Math.max(1, matches.length);
};

const getCurrentTemplateType = () =>
  document.getElementById("contractTemplateType")?.value ||
  document.getElementById("contractType")?.value ||
  DRAFT_CONTRACT_TYPES[2].value;

const getTemplateForType = (contractType) => {
  const matching = state.contractTemplates
    .filter((item) => item.contract_type === contractType)
    .sort((a, b) => Number(b.id) - Number(a.id));

  return matching.find((item) => item.has_file) || matching[0] || null;
};

const getTemplateDownloadName = (contractType, fallback = "Mau_hop_dong.docx") =>
  TEMPLATE_DOWNLOAD_NAMES[contractType] || fallback;

const setTemplateUploadStatus = (text, kind = "info") => {
  state.templateUploadStatus = text ? { text, kind } : null;
  const cardError = document.getElementById("contractTemplateCardError");

  if (cardError) {
    if (kind === "error" && text) {
      cardError.textContent = text;
      cardError.classList.remove("hidden");
    } else {
      cardError.textContent = "";
      cardError.classList.add("hidden");
    }
  }
};

const renderTemplateFileCard = () => {
  const contractType = getCurrentTemplateType();
  const template = getTemplateForType(contractType);
  const hiddenSelect = document.getElementById("contractTemplateSelect");
  const displayName = document.getElementById("contractTemplateDisplayName");
  const fileName = document.getElementById("contractTemplateFileName");
  const meta = document.getElementById("contractTemplateFileMeta");
  const statusBadge = document.getElementById("contractTemplateStatusBadge");
  const cardError = document.getElementById("contractTemplateCardError");
  const viewButton = document.getElementById("btnViewTemplateFile");
  const editButton = document.getElementById("btnEditTemplateFile");
  const saveButton = document.getElementById("btnSaveTemplateFile");

  if (hiddenSelect) hiddenSelect.value = template?.id || "";
  if (displayName) {
    displayName.textContent =
      template?.display_name || `Mẫu ${contractTypeLabel(contractType)}`;
  }
  if (fileName) {
    fileName.textContent = template?.file_name || "Đang tải hợp đồng mẫu...";
  }
  if (meta) {
    if (template?.has_file) {
      const sizeText = formatFileSize(template.file_size);
      const updatedText = template.file_updated_at
        ? ` • Cập nhật ${formatDateTime(template.file_updated_at)}`
        : "";
      meta.textContent = `${template.file_format || "DOCX"} • ${sizeText}${updatedText}`;
    } else {
      meta.textContent = "Đang đồng bộ hợp đồng mẫu từ hệ thống...";
    }
  }
  if (statusBadge) {
    if (template?.has_file) {
      statusBadge.className =
        "inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 font-label-sm text-label-sm font-semibold text-emerald-800";
      statusBadge.innerHTML =
        '<span class="w-1.5 h-1.5 rounded-full bg-emerald-600"></span><span>Sẵn sàng</span>';
    } else {
      statusBadge.className =
        "inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-label-sm text-label-sm font-semibold text-amber-800";
      statusBadge.innerHTML =
        '<span class="w-1.5 h-1.5 rounded-full bg-amber-600"></span><span>Chưa sẵn sàng</span>';
    }
  }
  if (cardError) {
    const status = state.templateUploadStatus;
    if (status?.kind === "error" && status.text) {
      cardError.textContent = status.text;
      cardError.classList.remove("hidden");
    } else {
      cardError.textContent = "";
      cardError.classList.add("hidden");
    }
  }

  if (viewButton) viewButton.disabled = !template?.has_file;
  if (editButton) editButton.disabled = !template?.has_file;
  if (saveButton) saveButton.disabled = !template?.has_file;
};

const syncSelectedTemplateType = () => {
  const contractType = getCurrentTemplateType();
  const hiddenType = document.getElementById("contractType");

  if (hiddenType) hiddenType.value = contractType;
  state.templatePreview = null;
  setTemplateUploadStatus("");
  syncEndDateState({ compute: true, typeChanged: true });
  renderTemplateFileCard();
};

const loadContractTemplates = async () => {
  try {
    const response = await api.get("/contracts/templates");
    state.contractTemplates = Array.isArray(response.data?.templates)
      ? response.data.templates
      : [];
    renderTemplateFileCard();
  } catch (error) {
    state.contractTemplates = [];
    renderTemplateFileCard();
    setFormError(
      error.response?.data?.message ||
        "Không thể tải danh sách mẫu hợp đồng. Vui lòng thử lại.",
    );
  }
};

const ensureTemplatePreviewModal = () => {
  const existing = document.getElementById("modal-template-preview");
  if (existing) return existing;

  document.body.insertAdjacentHTML(
    "beforeend",
    `<div class="fixed inset-0 z-50 hidden items-center justify-center bg-black/50 p-space-md" id="modal-template-preview">
      <div class="w-full max-w-3xl rounded-xl bg-surface-container-lowest p-space-lg shadow-xl">
        <div class="flex items-center justify-between gap-space-md">
          <div>
            <h3 class="font-label-lg text-label-lg font-bold text-on-surface" id="templatePreviewTitle">Xem mẫu hợp đồng</h3>
            <p class="mt-1 font-body-sm text-body-sm text-on-surface-variant" id="templatePreviewFields"></p>
          </div>
          <button class="w-9 h-9 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container transition-colors" data-template-preview-close type="button">
            <span class="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>
        <pre class="mt-4 max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-surface-variant bg-surface-container-low p-space-md font-body-sm text-body-sm text-on-surface-variant" id="templatePreviewText"></pre>
      </div>
    </div>`,
  );

  const modal = document.getElementById("modal-template-preview");
  modal
    .querySelector("[data-template-preview-close]")
    ?.addEventListener("click", () => closeModal("modal-template-preview"));
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeModal("modal-template-preview");
  });

  return modal;
};

const showTemplatePreview = (preview) => {
  ensureTemplatePreviewModal();

  const title = document.getElementById("templatePreviewTitle");
  const fields = document.getElementById("templatePreviewFields");
  const text = document.getElementById("templatePreviewText");

  if (title) title.textContent = preview.template?.name || "Xem mẫu hợp đồng";
  if (fields) {
    const labels = (preview.placeholders || []).map(
      (item) => `${item.label}${item.mapped ? "" : " (chưa map)"}`,
    );
    fields.textContent = labels.length
      ? `Trường tự điền: ${labels.join(", ")}`
      : "Mẫu không có trường cần điền.";
  }
  if (text) text.textContent = preview.text || "Không trích xuất được nội dung mẫu.";

  openModal("modal-template-preview");
};

const readTemplateBlob = async (response) => {
  const blob =
    response?.data instanceof Blob ? response.data : new Blob([response?.data]);
  if (!blob.size) throw new Error("File mẫu không hợp lệ.");

  const header = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (
    header.length < 4 ||
    header[0] !== 0x50 ||
    header[1] !== 0x4b ||
    header[2] !== 0x03 ||
    header[3] !== 0x04
  ) {
    throw new Error("File mẫu không đúng định dạng DOCX.");
  }
  return blob;
};

const ensureTemplateFileReady = async (template) => {
  if (!template?.id) {
    throw new Error("Loại hợp đồng này chưa có mẫu. Vui lòng chọn file DOCX.");
  }

  try {
    const response = await api.get(`/contracts/templates/${template.id}/file`, {
      responseType: "blob",
      params: { _: Date.now() },
    });
    await readTemplateBlob(response);
    return true;
  } catch (error) {
    const body = await readContractApiErrorBody(error);
    if (body?.message) throw new Error(body.message);
    if (error?.message && !/Request failed with status code/.test(error.message)) {
      throw error;
    }
    throw new Error("File mẫu không tồn tại hoặc không đúng định dạng DOCX.");
  }
};

const loadTemplateTextPreview = async (template) => {
  const response = await api.get(`/contracts/templates/${template.id}/preview`);
  state.templatePreview = response.data;
  showTemplatePreview(response.data);
};

const loadTemplatePreview = async () => {
  const template = getTemplateForType(getCurrentTemplateType());
  if (!template?.has_file) {
    setFormError("Loại hợp đồng này chưa có file mẫu để xem.");
    return;
  }

  setFormError("");
  await openTemplateDocument("view", template);
};

const downloadTemplateFile = async (notify = true) => {
  const contractType = getCurrentTemplateType();
  const template = getTemplateForType(contractType);
  if (!template?.has_file) {
    setFormError("Loại hợp đồng này chưa có file mẫu để tải.");
    return;
  }

  try {
    const response = await api.get(`/contracts/templates/${template.id}/file`, {
      responseType: "blob",
      params: { _: Date.now() },
    });
    const blob = await readTemplateBlob(response);
    const blobUrl = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = getTemplateDownloadName(
      contractType,
      template.file_name || template.name || "Mau_hop_dong.docx",
    );
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(blobUrl);
    if (notify) {
      showToast("Đã tải file mẫu hợp đồng về máy");
      setTemplateUploadStatus("Đã lưu file mẫu về máy");
    }
  } catch (error) {
    const body = await readContractApiErrorBody(error);
    setFormError(body?.message || error?.message || "Không thể tải file mẫu hợp đồng.");
  }
};

const getModalZIndex = (element) => {
  let current = element;

  while (current && current !== document.documentElement) {
    const zIndex = window.getComputedStyle(current).zIndex;
    if (zIndex && zIndex !== "auto") return Number(zIndex) || 0;
    current = current.parentElement;
  }
  return 0;
};

const bringTemplateEditorToFront = (modal) => {
  if (!modal) return;

  let maxZ = 0;
  document.querySelectorAll('[id^="modal-"].fixed:not(.hidden)').forEach((element) => {
    if (element !== modal) maxZ = Math.max(maxZ, getModalZIndex(element));
  });
  modal.style.zIndex = String(maxZ + 1);
};

const destroyTemplateEditor = () => {
  if (state.templateEditor.editor?.destroyEditor) {
    try {
      state.templateEditor.editor.destroyEditor();
    } catch {}
  }
  state.templateEditor.editor = null;
  document.getElementById("contractTemplateOnlyOfficeEditor")?.replaceChildren();
};

const closeTemplateEditor = () => {
  state.templateEditor.generation += 1;
  closeModal("modal-template-editor");
  destroyTemplateEditor();
  loadContractTemplates();
};

const ensureTemplateEditorModal = () => {
  const existing = document.getElementById("modal-template-editor");
  if (existing) return existing;

  document.body.insertAdjacentHTML(
    "beforeend",
    `<div class="fixed inset-0 z-[60] hidden items-center justify-center bg-black/60 p-3" id="modal-template-editor">
      <div class="w-full max-w-7xl h-[94vh] flex flex-col rounded-xl bg-surface-container-lowest shadow-xl overflow-hidden">
        <div class="flex items-center justify-between gap-space-md px-space-lg py-space-md border-b border-surface-variant">
          <div>
            <h3 class="font-label-lg text-label-lg font-bold text-on-surface" id="templateEditorTitle">Chỉnh sửa mẫu hợp đồng</h3>
            <p class="mt-1 font-body-sm text-body-sm text-on-surface-variant" id="templateEditorStatus"></p>
          </div>
          <button class="w-9 h-9 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container transition-colors" id="btnCloseTemplateEditor" type="button" aria-label="Đóng trình soạn thảo">
            <span class="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>
        <div class="flex-1 min-h-0 p-space-md">
          <div class="w-full h-full" id="contractTemplateOnlyOfficeEditor"></div>
        </div>
      </div>
    </div>`,
  );

  const modal = document.getElementById("modal-template-editor");
  document
    .getElementById("btnCloseTemplateEditor")
    ?.addEventListener("click", closeTemplateEditor);
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeTemplateEditor();
  });

  return modal;
};

const refreshTemplateAfterSave = async (previousUpdatedAt) => {
  const contractType = getCurrentTemplateType();

  for (let attempt = 0; attempt < 4; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    try {
      const response = await api.get("/contracts/templates");
      state.contractTemplates = Array.isArray(response.data?.templates)
        ? response.data.templates
        : [];
      const current = getTemplateForType(contractType);
      renderTemplateFileCard();
      if (current?.file_updated_at && current.file_updated_at !== previousUpdatedAt) {
        setTemplateUploadStatus("Thay thế thành công");
        return;
      }
    } catch {}
  }

  setTemplateUploadStatus(
    "Không xác nhận được việc lưu ONLYOFFICE. Vui lòng kiểm tra lại.",
    "error",
  );
};

const BUILTIN_TEMPLATE_PLACEHOLDERS = [
  "{so_hop_dong}",
  "{ho_ten}",
  "{ma_nv}",
  "{ngay_sinh}",
  "{gioi_tinh}",
  "{dia_chi}",
  "{so_dien_thoai}",
  "{email}",
  "{phong_ban}",
  "{chuc_vu}",
  "{luong_co_ban}",
  "{ngay_bat_dau}",
  "{ngay_ket_thuc}",
];

const getCurrentEmployeePlaceholderMap = () => {
  const val = (id) => String(document.getElementById(id)?.value || "").trim();
  const genderRaw = val("contractGender").toUpperCase();
  const genderLabel =
    genderRaw === "MALE" ? "Nam" : genderRaw === "FEMALE" ? "Nữ" : genderRaw === "OTHER" ? "Khác" : "";
  const formatVnd = (n) => {
    const num = Number(n);
    return Number.isFinite(num) && num > 0
      ? `${new Intl.NumberFormat("vi-VN").format(num)} VNĐ`
      : "";
  };
  const fmtDate = (iso) => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso;
    const [y, m, d] = iso.slice(0, 10).split("-");
    return `${d}/${m}/${y}`;
  };

  return {
    so_hop_dong: val("contractCode"),
    contract_code: val("contractCode"),
    loai_hop_dong: contractTypeLabel(val("contractTemplateType") || val("contractType")),
    ma_nv: val("contractEmployeeCode"),
    employee_code: val("contractEmployeeCode"),
    ho_ten: val("contractEmployeeName"),
    full_name: val("contractEmployeeName"),
    employee_name: val("contractEmployeeName"),
    ngay_sinh: fmtDate(val("contractDob")),
    dob: fmtDate(val("contractDob")),
    gioi_tinh: genderLabel,
    gender: genderLabel,
    dia_chi: val("contractAddress"),
    address: val("contractAddress"),
    so_dien_thoai: val("contractPhone"),
    phone: val("contractPhone"),
    email: val("contractEmail"),
    phong_ban: val("contractDepartmentName"),
    department_name: val("contractDepartmentName"),
    chuc_vu: val("contractPositionName"),
    position_title: val("contractPositionName"),
    luong_co_ban: formatVnd(val("contractSalary")),
    base_salary: formatVnd(val("contractSalary")),
    luong_bhxh: formatVnd(val("contractInsurance")),
    insurance_salary: formatVnd(val("contractInsurance")),
    phucap: formatVnd(val("contractInsurance")),
    allowance: formatVnd(val("contractInsurance")),
    ngay_bat_dau: fmtDate(val("contractStart")),
    start_date: fmtDate(val("contractStart")),
    ngay_ket_thuc: fmtDate(val("contractEnd")) || "Không xác định thời hạn",
    end_date: fmtDate(val("contractEnd")) || "Không xác định thời hạn",
  };
};

const getCurrentContractPreviewPayload = () => {
  const val = (id) => String(document.getElementById(id)?.value || "").trim();
  return {
    contract_code: val("contractCode"),
    contract_type: val("contractTemplateType") || val("contractType"),
    start_date: val("contractStart"),
    end_date: val("contractEnd"),
    base_salary: val("contractSalary"),
    allowance: val("contractInsurance"),
    employee_code: val("contractEmployeeCode"),
    employee_name: val("contractEmployeeName"),
    employee_dob: val("contractDob"),
    employee_gender: val("contractGender"),
    employee_address: val("contractAddress"),
    employee_phone: val("contractPhone"),
    employee_email: val("contractEmail"),
    employee_department: val("contractDepartmentName"),
    employee_position: val("contractPositionName"),
    note: val("contractNote"),
  };
};

const applyEmployeePlaceholdersToText = (text = "") => {
  const map = getCurrentEmployeePlaceholderMap();
  let output = String(text || "").replace(/\{\{?\s*([a-zA-Z0-9_]+)\s*\}?\}/g, (match, rawKey) => {
    const key = String(rawKey || "").toLowerCase();
    return map[key] ? map[key] : match;
  });

  const dotFields = [
    ["Ngày, tháng, năm sinh", map.ngay_sinh],
    ["Ngày sinh", map.ngay_sinh],
    ["Họ và tên", map.ho_ten],
    ["Họ tên", map.ho_ten],
    ["Mã nhân viên", map.ma_nv],
    ["Giới tính", map.gioi_tinh],
    ["Địa chỉ thường trú", map.dia_chi],
    ["Nơi ở hiện tại", map.dia_chi],
    ["Địa chỉ", map.dia_chi],
    ["Số điện thoại", map.so_dien_thoai],
    ["Email", map.email],
    ["Phòng ban công tác", map.phong_ban],
    ["Phòng ban", map.phong_ban],
    ["Chức vụ", map.chuc_vu],
    ["Chức danh", map.chuc_vu],
  ];
  dotFields.forEach(([label, value]) => {
    if (!value) return;
    const pattern = new RegExp(
      `${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*[.…_]{2,}`,
      "g",
    );
    output = output.replace(pattern, `${label}: ${value}`);
  });

  return output;
};

const applyEmployeePlaceholdersToHtml = (html = "") => {
  if (!html) return "";
  const container = document.createElement("div");
  container.innerHTML = html;

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) {
    textNodes.push(node);
  }
  textNodes.forEach((textNode) => {
    const next = applyEmployeePlaceholdersToText(textNode.nodeValue || "");
    if (next !== textNode.nodeValue) textNode.nodeValue = next;
  });

  // Also fill dotted lines when label and dots are split across inline tags inside the same paragraph
  const map = getCurrentEmployeePlaceholderMap();
  const dotFields = [
    ["Ngày, tháng, năm sinh", map.ngay_sinh],
    ["Ngày sinh", map.ngay_sinh],
    ["Họ và tên", map.ho_ten],
    ["Họ tên", map.ho_ten],
    ["Mã nhân viên", map.ma_nv],
    ["Giới tính", map.gioi_tinh],
    ["Địa chỉ thường trú", map.dia_chi],
    ["Nơi ở hiện tại", map.dia_chi],
    ["Địa chỉ", map.dia_chi],
    ["Số điện thoại", map.so_dien_thoai],
    ["Email", map.email],
    ["Phòng ban công tác", map.phong_ban],
    ["Phòng ban", map.phong_ban],
    ["Chức vụ", map.chuc_vu],
    ["Chức danh", map.chuc_vu],
  ].filter(([, value]) => Boolean(value));

  if (dotFields.length) {
    container.querySelectorAll("p, td, li").forEach((el) => {
      const text = el.textContent || "";
      dotFields.forEach(([label, value]) => {
        const pattern = new RegExp(
          `(${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*)([.…_]{2,})`,
        );
        if (!pattern.test(text)) return;
        const innerTextNodes = [];
        const pWalker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let tn;
        while ((tn = pWalker.nextNode())) innerTextNodes.push(tn);
        const dotsNode = innerTextNodes.find((item) => /[.…_]{2,}/.test(item.nodeValue || ""));
        if (dotsNode) {
          dotsNode.nodeValue = (dotsNode.nodeValue || "").replace(/[.…_]{2,}/, value);
        }
      });
    });
  }

  return container.innerHTML;
};

const renderDocxPreviewInHost = async (container, blobOrFile) => {
  container.innerHTML =
    '<div class="w-full h-full overflow-y-auto bg-[#e5e7eb] rounded-lg p-6"><div id="builtInDocxHost" class="w-full flex flex-col items-center gap-4"></div></div>';
  const host = document.getElementById("builtInDocxHost");
  const { renderAsync } = await import("docx-preview");
  await renderAsync(blobOrFile, host, null, {
    inWrapper: false,
    ignoreWidth: false,
    ignoreHeight: true,
    breakPages: true,
    useBase64URL: true,
  });
  host?.querySelectorAll("section.docx").forEach((sec) => {
    sec.style.margin = "0 auto";
    sec.style.background = "#ffffff";
    sec.style.boxShadow = "0 2px 10px rgba(0, 0, 0, 0.12)";
    sec.style.borderRadius = "4px";
    sec.style.maxWidth = "100%";
    sec.style.boxSizing = "border-box";
  });
};

const getActiveUploadedFile = () =>
  state.uploadedCustomFile || document.getElementById("contractFileInput")?.files?.[0] || null;

const renderUploadedFileCard = () => {
  const card = document.getElementById("contractUploadedFileCard");
  const nameEl = document.getElementById("contractUploadedFileName");
  const metaEl = document.getElementById("contractUploadedFileMeta");
  const file = getActiveUploadedFile();

  if (!card) return;
  if (!file) {
    card.classList.add("hidden");
    return;
  }
  card.classList.remove("hidden");
  if (nameEl) nameEl.textContent = file.name || "hop_dong.docx";
  if (metaEl) {
    metaEl.textContent = `DOCX • ${formatFileSize(file.size)}${
      state.uploadedCustomFile ? " • Đã chỉnh sửa trực tiếp" : " • Sẵn sàng xem / chỉnh sửa"
    }`;
  }
};

const openUploadedDocxViewer = async () => {
  const file = getActiveUploadedFile();
  if (!file) {
    setFormError("Vui lòng chọn file DOCX để xem.");
    return;
  }
  const editorModal = ensureTemplateEditorModal();
  const status = document.getElementById("templateEditorStatus");
  const title = document.getElementById("templateEditorTitle");
  const container = document.getElementById("contractTemplateOnlyOfficeEditor");
  if (title) title.textContent = `Xem file upload: ${file.name}`;
  if (status) status.textContent = "Đang tạo bản xem trước file DOCX...";
  openModal("modal-template-editor");
  bringTemplateEditorToFront(editorModal);
  destroyTemplateEditor();

  if (!container) return;
  try {
    let previewBlob = file;
    const payload = getCurrentContractPreviewPayload();
    try {
      const fd = new FormData();
      fd.append("templateFile", file);
      fd.append("payload", JSON.stringify(payload));
      const response = await api.post("/contracts/templates/preview-uploaded-docx", fd, {
        headers: { "Content-Type": undefined },
        responseType: "blob",
      });
      previewBlob = await readTemplateBlob(response);
    } catch {
      previewBlob = file;
    }

    await renderDocxPreviewInHost(container, previewBlob);
    if (status) {
      status.textContent = payload.employee_name
        ? "Đang xem trực tiếp file DOCX upload (đã điền thông tin nhân viên, giữ nguyên bố cục Word)."
        : "Đang xem trực tiếp file DOCX upload (giữ nguyên bố cục Word).";
    }
  } catch (err) {
    if (status) status.textContent = err?.message || "Không thể hiển thị file DOCX này.";
  }
};

const plainTextToEditorHtml = (text = "") => {
  const raw = String(text || "");
  if (/<(p|div|h[1-4]|ul|ol|li|b|strong|i|em|u|table)\b/i.test(raw)) return raw;
  return raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => `<p style="margin:0 0 8px 0;">${line ? escapeHtml(line) : "<br>"}</p>`)
    .join("");
};

const renderWordLikeEditor = (
  container,
  initialContent,
  {
    onSave,
    saveLabel = "Lưu chỉnh sửa",
    saveIcon = "save",
    showPlaceholders = false,
    statusEl = null,
    hintText = "",
  } = {},
) => {
  const placeholderBar = showPlaceholders
    ? `<div class="flex flex-wrap items-center gap-1.5 px-3 py-1.5 bg-surface-container-low border-t border-surface-variant">
        <span class="text-[11px] font-semibold text-on-surface-variant mr-1">Chèn trường dữ liệu:</span>
        ${BUILTIN_TEMPLATE_PLACEHOLDERS.map(
          (ph) =>
            `<button type="button" data-word-ph="${escapeHtml(ph)}" class="px-2 py-0.5 rounded border border-surface-variant bg-white hover:bg-primary/10 hover:text-primary text-[11px] font-mono transition-colors">${escapeHtml(ph)}</button>`,
        ).join("")}
      </div>`
    : "";

  container.innerHTML = `
    <div class="w-full h-full flex flex-col gap-2">
      <div class="rounded-lg border border-surface-variant bg-white shadow-xs overflow-hidden">
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-surface-container-low/70">
          <div class="flex flex-wrap items-center gap-1" id="wordEditorToolbar">
            <button type="button" data-word-cmd="undo" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Hoàn tác (Ctrl+Z)">
              <span class="material-symbols-outlined text-[17px]">undo</span>
            </button>
            <button type="button" data-word-cmd="redo" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Làm lại (Ctrl+Y)">
              <span class="material-symbols-outlined text-[17px]">redo</span>
            </button>
            <span class="w-px h-5 bg-surface-variant mx-1"></span>

            <select id="wordFontFamily" class="h-7 px-1.5 rounded border border-surface-variant bg-white text-xs text-on-surface outline-none" title="Phông chữ">
              <option value="Times New Roman">Times New Roman</option>
              <option value="Arial">Arial</option>
              <option value="Calibri">Calibri</option>
              <option value="Tahoma">Tahoma</option>
              <option value="Georgia">Georgia</option>
            </select>

            <select id="wordFontSize" class="h-7 px-1.5 rounded border border-surface-variant bg-white text-xs text-on-surface outline-none" title="Cỡ chữ">
              <option value="2">10pt</option>
              <option value="3" selected>12pt</option>
              <option value="4">14pt</option>
              <option value="5">18pt</option>
              <option value="6">24pt</option>
            </select>

            <select id="wordFormatBlock" class="h-7 px-1.5 rounded border border-surface-variant bg-white text-xs text-on-surface outline-none" title="Kiểu đoạn văn">
              <option value="P">Văn bản thường</option>
              <option value="H1">Tiêu đề 1</option>
              <option value="H2">Tiêu đề 2</option>
              <option value="H3">Tiêu đề 3</option>
            </select>

            <span class="w-px h-5 bg-surface-variant mx-1"></span>

            <button type="button" data-word-cmd="bold" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center font-bold text-sm text-on-surface" title="In đậm (Ctrl+B)">B</button>
            <button type="button" data-word-cmd="italic" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center italic font-serif text-sm text-on-surface" title="In nghiêng (Ctrl+I)">I</button>
            <button type="button" data-word-cmd="underline" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center underline text-sm text-on-surface" title="Gạch chân (Ctrl+U)">U</button>
            <button type="button" data-word-cmd="strikeThrough" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center line-through text-sm text-on-surface" title="Gạch ngang">S</button>

            <label class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center cursor-pointer relative" title="Màu chữ">
              <span class="material-symbols-outlined text-[17px]">format_color_text</span>
              <input id="wordTextColor" type="color" value="#111827" class="opacity-0 absolute inset-0 w-full h-full cursor-pointer" />
            </label>
            <label class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center cursor-pointer relative" title="Màu nền chữ">
              <span class="material-symbols-outlined text-[17px]">border_color</span>
              <input id="wordHiliteColor" type="color" value="#fef08a" class="opacity-0 absolute inset-0 w-full h-full cursor-pointer" />
            </label>

            <span class="w-px h-5 bg-surface-variant mx-1"></span>

            <button type="button" data-word-cmd="justifyLeft" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Căn trái">
              <span class="material-symbols-outlined text-[17px]">format_align_left</span>
            </button>
            <button type="button" data-word-cmd="justifyCenter" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Căn giữa">
              <span class="material-symbols-outlined text-[17px]">format_align_center</span>
            </button>
            <button type="button" data-word-cmd="justifyRight" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Căn phải">
              <span class="material-symbols-outlined text-[17px]">format_align_right</span>
            </button>
            <button type="button" data-word-cmd="justifyFull" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Căn đều hai bên">
              <span class="material-symbols-outlined text-[17px]">format_align_justify</span>
            </button>

            <span class="w-px h-5 bg-surface-variant mx-1"></span>

            <button type="button" data-word-cmd="insertUnorderedList" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Danh sách chấm đầu dòng">
              <span class="material-symbols-outlined text-[17px]">format_list_bulleted</span>
            </button>
            <button type="button" data-word-cmd="insertOrderedList" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Danh sách đánh số">
              <span class="material-symbols-outlined text-[17px]">format_list_numbered</span>
            </button>
            <button type="button" data-word-cmd="outdent" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Giảm thụt lề">
              <span class="material-symbols-outlined text-[17px]">format_indent_decrease</span>
            </button>
            <button type="button" data-word-cmd="indent" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Tăng thụt lề">
              <span class="material-symbols-outlined text-[17px]">format_indent_increase</span>
            </button>

            <span class="w-px h-5 bg-surface-variant mx-1"></span>

            <button type="button" id="wordInsertTable" class="h-7 px-2 rounded hover:bg-surface-container-high flex items-center gap-1 text-xs text-on-surface" title="Chèn bảng 3x3">
              <span class="material-symbols-outlined text-[16px]">table</span>
              <span>Bảng</span>
            </button>
            <button type="button" data-word-cmd="insertHorizontalRule" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Chèn đường kẻ ngang">
              <span class="material-symbols-outlined text-[17px]">horizontal_rule</span>
            </button>
            <button type="button" data-word-cmd="removeFormat" class="w-7 h-7 rounded hover:bg-surface-container-high flex items-center justify-center text-on-surface" title="Xóa định dạng">
              <span class="material-symbols-outlined text-[17px]">format_clear</span>
            </button>
          </div>

          <button type="button" id="wordEditorSaveBtn" class="h-8 px-4 rounded-lg bg-primary text-on-primary text-xs font-semibold hover:opacity-95 inline-flex items-center gap-1.5 shrink-0">
            <span class="material-symbols-outlined text-[16px]">${escapeHtml(saveIcon)}</span>
            <span>${escapeHtml(saveLabel)}</span>
          </button>
        </div>
        ${placeholderBar}
      </div>

      ${hintText ? `<div class="text-xs text-on-surface-variant px-1">${escapeHtml(hintText)}</div>` : ""}

      <div class="flex-1 min-h-0 overflow-y-auto bg-[#e5e7eb] rounded-lg p-6">
        <div
          id="wordEditorCanvas"
          contenteditable="true"
          spellcheck="false"
          class="mx-auto w-[860px] max-w-full h-auto min-h-full bg-white border border-gray-300 shadow-md px-14 py-12 text-[#111827] outline-none focus:ring-1 focus:ring-primary/40 break-words"
          style="font-family: 'Times New Roman', serif; font-size: 14px; line-height: 1.75;"
        >${plainTextToEditorHtml(initialContent)}</div>
      </div>
    </div>
  `;

  const canvas = document.getElementById("wordEditorCanvas");
  const exec = (cmd, value = null) => {
    canvas?.focus();
    document.execCommand(cmd, false, value);
  };

  container.querySelectorAll("[data-word-cmd]").forEach((btn) => {
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => {
      exec(btn.getAttribute("data-word-cmd"));
    });
  });

  document.getElementById("wordFontFamily")?.addEventListener("change", (e) => {
    exec("fontName", e.target.value);
  });

  document.getElementById("wordFontSize")?.addEventListener("change", (e) => {
    exec("fontSize", e.target.value);
  });

  document.getElementById("wordFormatBlock")?.addEventListener("change", (e) => {
    exec("formatBlock", e.target.value);
  });

  document.getElementById("wordTextColor")?.addEventListener("input", (e) => {
    exec("foreColor", e.target.value);
  });

  document.getElementById("wordHiliteColor")?.addEventListener("input", (e) => {
    exec("hiliteColor", e.target.value);
  });

  document.getElementById("wordInsertTable")?.addEventListener("click", () => {
    const tableHtml =
      '<table style="width:100%;border-collapse:collapse;margin:10px 0;">' +
      '<thead><tr><th style="border:1px solid #9ca3af;padding:6px 8px;background:#f3f4f6;">Cột 1</th><th style="border:1px solid #9ca3af;padding:6px 8px;background:#f3f4f6;">Cột 2</th><th style="border:1px solid #9ca3af;padding:6px 8px;background:#f3f4f6;">Cột 3</th></tr></thead>' +
      '<tbody><tr><td style="border:1px solid #9ca3af;padding:6px 8px;">&nbsp;</td><td style="border:1px solid #9ca3af;padding:6px 8px;">&nbsp;</td><td style="border:1px solid #9ca3af;padding:6px 8px;">&nbsp;</td></tr>' +
      '<tr><td style="border:1px solid #9ca3af;padding:6px 8px;">&nbsp;</td><td style="border:1px solid #9ca3af;padding:6px 8px;">&nbsp;</td><td style="border:1px solid #9ca3af;padding:6px 8px;">&nbsp;</td></tr></tbody></table><p><br></p>';
    exec("insertHTML", tableHtml);
  });

  container.querySelectorAll("[data-word-ph]").forEach((btn) => {
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => {
      exec("insertText", btn.getAttribute("data-word-ph") || "");
    });
  });

  document.getElementById("wordEditorSaveBtn")?.addEventListener("click", async () => {
    const html = canvas?.innerHTML || "";
    const plain = (canvas?.innerText || "").trim();
    if (!plain) {
      if (statusEl) statusEl.textContent = "Nội dung hợp đồng không được để trống.";
      return;
    }
    const saveBtn = document.getElementById("wordEditorSaveBtn");
    if (saveBtn) saveBtn.disabled = true;
    try {
      await onSave?.(html, plain);
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });
};

const openUploadedDocxEditor = async () => {
  const file = getActiveUploadedFile();
  if (!file) {
    setFormError("Vui lòng chọn file DOCX để chỉnh sửa.");
    return;
  }
  const editorModal = ensureTemplateEditorModal();
  const status = document.getElementById("templateEditorStatus");
  const title = document.getElementById("templateEditorTitle");
  const container = document.getElementById("contractTemplateOnlyOfficeEditor");
  if (title) title.textContent = `Chỉnh sửa file upload: ${file.name}`;
  if (status) status.textContent = "Đang đọc nội dung file DOCX...";
  openModal("modal-template-editor");
  bringTemplateEditorToFront(editorModal);
  destroyTemplateEditor();

  if (!container) return;
  let initialContent = "";
  try {
    const fd = new FormData();
    fd.append("templateFile", file);
    fd.append("payload", JSON.stringify(getCurrentContractPreviewPayload()));
    const res = await api.post("/contracts/templates/parse-docx", fd, {
      headers: { "Content-Type": undefined },
    });
    initialContent = res.data?.html
      ? applyEmployeePlaceholdersToHtml(res.data.html)
      : applyEmployeePlaceholdersToText(res.data?.text || "");
  } catch (err) {
    if (status) status.textContent = err?.response?.data?.message || "Không thể đọc nội dung file DOCX.";
    return;
  }

  renderWordLikeEditor(container, initialContent, {
    saveLabel: "Áp dụng chỉnh sửa",
    saveIcon: "check",
    showPlaceholders: true,
    statusEl: status,
    hintText: "Chỉnh sửa trực tiếp như Word (định dạng chữ, căn lề, bảng, danh sách). Bấm 'Áp dụng chỉnh sửa' để cập nhật file DOCX.",
    onSave: async (htmlContent) => {
      if (status) status.textContent = "Đang tạo lại file DOCX đã chỉnh sửa...";
      try {
        const res = await api.post(
          "/contracts/templates/build-docx",
          { content: htmlContent },
          { responseType: "blob" },
        );
        state.uploadedCustomFile = new File([res.data], file.name, {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        renderUploadedFileCard();
        showToast("Đã cập nhật nội dung file DOCX upload");
        closeModal("modal-template-editor");
      } catch (err) {
        if (status) status.textContent = err?.response?.data?.message || "Không thể áp dụng chỉnh sửa.";
      }
    },
  });
  if (status) status.textContent = "Trình soạn thảo Word tích hợp sẵn sàng.";
};

const openBuiltInTemplateViewer = async (template, status) => {
  const container = document.getElementById("contractTemplateOnlyOfficeEditor");
  if (!container) return;

  const payload = getCurrentContractPreviewPayload();
  const hasSelectedEmp = Boolean(
    document.getElementById("contractEmployee")?.value || payload.employee_name,
  );
  if (status) {
    status.textContent = hasSelectedEmp
      ? "Đang tạo bản xem trước hợp đồng mẫu đã điền thông tin nhân viên..."
      : "Đang hiển thị bản xem trước DOCX trực tiếp...";
  }

  try {
    const response = await api.post(
      `/contracts/templates/${template.id}/preview-docx`,
      payload,
      { responseType: "blob" },
    );
    const blob = await readTemplateBlob(response);
    await renderDocxPreviewInHost(container, blob);
    if (status) {
      status.textContent = hasSelectedEmp
        ? "Đã tự động điền thông tin nhân viên và hợp đồng vào mẫu (giữ nguyên bố cục Word)."
        : "Đang xem trực tiếp hợp đồng mẫu DOCX (chọn nhân viên để tự động điền thông tin).";
    }
    return;
  } catch {
    // Fallback: try raw DOCX blob
  }

  try {
    const response = await api.get(`/contracts/templates/${template.id}/file`, {
      responseType: "blob",
      params: { _: Date.now() },
    });
    const blob = await readTemplateBlob(response);
    await renderDocxPreviewInHost(container, blob);
    if (status) status.textContent = "Đang xem trực tiếp file mẫu DOCX (Trình xem tích hợp).";
  } catch {
    const previewRes = await api.get(`/contracts/templates/${template.id}/preview`);
    const renderedHtml = previewRes.data?.html
      ? applyEmployeePlaceholdersToHtml(previewRes.data.html)
      : plainTextToEditorHtml(
          applyEmployeePlaceholdersToText(previewRes.data?.text || "Không có nội dung hiển thị."),
        );
    container.innerHTML =
      `<div class="w-full h-full overflow-y-auto bg-[#e5e7eb] rounded-lg p-6">` +
      `<div class="mx-auto w-[860px] max-w-full bg-white shadow-md rounded px-14 py-12 text-[#111827]" style="font-family:'Times New Roman',serif;font-size:14px;line-height:1.75;">${renderedHtml}</div>` +
      `</div>`;
    if (status) status.textContent = "Đang xem nội dung mẫu hợp đồng.";
  }
};

const openBuiltInTemplateEditor = async (template, status) => {
  const container = document.getElementById("contractTemplateOnlyOfficeEditor");
  if (!container) return;

  if (status) status.textContent = "Đang tải nội dung vào trình soạn thảo Word...";
  const payload = getCurrentContractPreviewPayload();
  let initialContent = "";
  try {
    const previewRes = await api.post(
      `/contracts/templates/${template.id}/preview-html`,
      payload,
    );
    initialContent = previewRes.data?.html
      ? applyEmployeePlaceholdersToHtml(previewRes.data.html)
      : applyEmployeePlaceholdersToText(previewRes.data?.text || "");
  } catch {
    try {
      const fallbackRes = await api.get(`/contracts/templates/${template.id}/preview`);
      initialContent = fallbackRes.data?.html
        ? applyEmployeePlaceholdersToHtml(fallbackRes.data.html)
        : applyEmployeePlaceholdersToText(fallbackRes.data?.text || "");
    } catch {
      initialContent = "";
    }
  }

  renderWordLikeEditor(container, initialContent, {
    saveLabel: "Lưu mẫu DOCX",
    saveIcon: "save",
    showPlaceholders: true,
    statusEl: status,
    hintText: "Soạn thảo trực tiếp như Word — Bấm 'Lưu mẫu DOCX' sau khi chỉnh sửa xong.",
    onSave: async (htmlContent) => {
      if (status) status.textContent = "Đang lưu file mẫu DOCX...";
      try {
        await api.put(`/contracts/templates/${template.id}/content`, { content: htmlContent });
        showToast("Đã lưu mẫu hợp đồng DOCX thành công");
        setTemplateUploadStatus("Đã lưu mẫu hợp đồng thành công");
        if (status) status.textContent = "Đã lưu thành công vào hệ thống!";
        await loadContractTemplates();
      } catch (err) {
        const msg = err?.response?.data?.message || err?.message || "Không thể lưu mẫu hợp đồng.";
        if (status) status.textContent = msg;
        setTemplateUploadStatus("Thất bại", "error");
      }
    },
  });

  if (status) {
    status.textContent = "Trình soạn thảo mẫu DOCX tích hợp (đầy đủ định dạng Word).";
  }
};

const openTemplateDocument = async (mode = "edit", templateArg = null) => {
  const template = templateArg || getTemplateForType(getCurrentTemplateType());
  if (!template?.has_file) {
    setFormError(
      mode === "view"
        ? "Loại hợp đồng này chưa có file mẫu để xem."
        : "Loại hợp đồng này chưa có file mẫu để chỉnh sửa.",
    );
    return;
  }

  setFormError("");
  const editorModal = ensureTemplateEditorModal();
  const status = document.getElementById("templateEditorStatus");
  const title = document.getElementById("templateEditorTitle");
  const generation = ++state.templateEditor.generation;
  const isCurrent = () =>
    generation === state.templateEditor.generation &&
    document.getElementById("modal-template-editor")?.classList.contains("flex");
  const canEdit = mode === "edit";
  const previousUpdatedAt = template.file_updated_at || template.updated_at || null;

  if (title) {
    title.textContent = `${canEdit ? "Chỉnh sửa" : "Xem"}: ${template.file_name || template.name || "Mẫu hợp đồng"}`;
  }
  if (status) status.textContent = "Đang mở tài liệu mẫu hợp đồng...";
  openModal("modal-template-editor");
  bringTemplateEditorToFront(editorModal);
  destroyTemplateEditor();

  if (!canEdit) {
    try {
      await openBuiltInTemplateViewer(template, status);
    } catch (viewerErr) {
      if (status) {
        status.textContent =
          viewerErr?.response?.data?.message ||
          viewerErr?.message ||
          "Không thể hiển thị mẫu hợp đồng.";
      }
    }
    return;
  }

  try {
    await openBuiltInTemplateEditor(template, status);
  } catch (fallbackErr) {
    if (status) {
      status.textContent =
        fallbackErr?.response?.data?.message ||
        fallbackErr?.message ||
        "Không thể mở trình chỉnh sửa mẫu tích hợp.";
    }
    setTemplateUploadStatus("Thất bại", "error");
  }
};

const syncCreationMethodUI = () => {
  const templateWrap = document.getElementById("contractTemplateModeWrap");
  const uploadWrap = document.getElementById("contractUploadWrap");
  const templateCard = document.getElementById("contractCreationFromTemplateCard");
  const uploadCard = document.getElementById("contractCreationUploadCard");

  const isUpload = state.creationMethod === "UPLOAD_DOCX";
  templateWrap?.classList.toggle("hidden", isUpload);
  uploadWrap?.classList.toggle("hidden", !isUpload);

  if (templateCard) {
    templateCard.className = isUpload
      ? "flex items-start gap-3 rounded-lg border border-surface-variant bg-surface-container-low p-3 cursor-pointer transition-all hover:border-primary/50"
      : "flex items-start gap-3 rounded-lg border border-primary bg-primary/5 ring-1 ring-primary/20 p-3 cursor-pointer transition-all hover:border-primary/70";
  }
  if (uploadCard) {
    uploadCard.className = isUpload
      ? "flex items-start gap-3 rounded-lg border border-primary bg-primary/5 ring-1 ring-primary/20 p-3 cursor-pointer transition-all hover:border-primary/70"
      : "flex items-start gap-3 rounded-lg border border-surface-variant bg-surface-container-low p-3 cursor-pointer transition-all hover:border-primary/50";
  }
};

const populateBaseOptions = () => {
  const select = document.getElementById("contractBase");
  if (!select) return;

  const current = select.value;
  select.innerHTML =
    '<option value="">Chọn hợp đồng</option>' +
    getRenewableContracts()
      .map((contract) => {
        const status = STATUS_BADGES[contract.status] || STATUS_BADGES.TERMINATED;
        return `<option value="${escapeHtml(contract.id)}">${escapeHtml(contract.contract_code)} - ${escapeHtml(contract.employee_code)} - ${escapeHtml(contract.full_name)} (${status.label})</option>`;
      })
      .join("");

  if ([...select.options].some((option) => option.value === current)) {
    select.value = current;
  }
};

const populateTerminateOptions = () => {
  const select = document.getElementById("terminateContractSelect");
  if (!select) return;

  const current = select.value;
  select.innerHTML =
    '<option value="">Chọn hợp đồng</option>' +
    getTerminableContracts()
      .map(
        (contract) =>
          `<option value="${escapeHtml(contract.id)}">${escapeHtml(contract.contract_code)} - ${escapeHtml(contract.employee_code)} - ${escapeHtml(contract.full_name)}</option>`,
      )
      .join("");

  if ([...select.options].some((option) => option.value === current)) {
    select.value = current;
  }
};

const hydrateFormOptions = () => {
  populateEmployeeOptions();
  populateFormTypeOptions();
  populateBaseOptions();
  populateTerminateOptions();
};

const openModal = (id) => {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

const closeModal = (id) => {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const setFormError = (message, focusFieldId = "") => {
  const errorBox = document.getElementById("contractFormError");
  if (!errorBox) return;

  if (!message) {
    errorBox.className =
      "hidden items-start gap-space-sm rounded-lg border border-error/40 bg-error-container text-on-error-container px-space-md py-space-sm font-body-sm text-body-sm";
    errorBox.innerHTML = "";
    return;
  }

  errorBox.className =
    "flex items-start gap-space-sm rounded-lg border border-error/40 bg-error-container text-on-error-container px-space-md py-space-sm font-body-sm text-body-sm";
  errorBox.innerHTML = `
    <span class="material-symbols-outlined text-[18px]">error</span>
    <span>${escapeHtml(message)}</span>
  `;
  errorBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
  if (focusFieldId) {
    const field = document.getElementById(focusFieldId);
    if (field && !field.disabled) field.focus({ preventScroll: true });
  }
  showToast(message);
};

const setTerminateError = (message) => {
  const errorBox = document.getElementById("terminateError");
  if (!errorBox) return;

  if (!message) {
    errorBox.className =
      "hidden items-start gap-space-sm rounded-lg border border-error/40 bg-error-container text-on-error-container px-space-md py-space-sm font-body-sm text-body-sm";
    errorBox.innerHTML = "";
    return;
  }

  errorBox.className =
    "flex items-start gap-space-sm rounded-lg border border-error/40 bg-error-container text-on-error-container px-space-md py-space-sm font-body-sm text-body-sm";
  errorBox.innerHTML = `
    <span class="material-symbols-outlined text-[18px]">error</span>
    <span>${escapeHtml(message)}</span>
  `;
};

const syncEndDateState = ({ compute = false, typeChanged = false } = {}) => {
  const type =
    state.formMode === "create"
      ? document.getElementById("contractTemplateType")?.value ||
        document.getElementById("contractType")?.value ||
        ""
      : document.getElementById("contractType")?.value || "";
  const start = document.getElementById("contractStart")?.value || "";
  const end = document.getElementById("contractEnd");
  const endHint = document.getElementById("contractEndHint");
  const durationBadge = document.getElementById("contractDurationBadge");
  if (!end) return;

  const autoMonths = getAutoFillFixedTermMonths(type);

  if (isIndefiniteType(type)) {
    end.value = "";
    end.disabled = true;
    delete end.dataset.autoFilled;
    if (durationBadge) {
      durationBadge.textContent = "Không xác định thời hạn";
      durationBadge.className =
        "hidden sm:inline-flex items-center gap-1 rounded-full bg-surface-container-high px-2.5 py-0.5 font-label-sm text-label-sm font-medium text-on-surface-variant";
    }
    if (endHint) {
      endHint.textContent = "Không áp dụng ngày kết thúc cho loại hợp đồng này.";
      endHint.className = "mt-1 font-body-sm text-body-sm text-on-surface-variant";
    }
    return;
  }

  end.disabled = false;

  if (autoMonths) {
    if (compute || typeChanged) {
      end.value = start ? addMonths(start, autoMonths) : "";
      end.dataset.autoFilled = "true";
    }
    if (durationBadge) {
      durationBadge.textContent = `Tự động điền ${autoMonths} tháng`;
      durationBadge.className =
        "hidden sm:inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-primary";
    }
    if (endHint) {
      endHint.textContent = `Tự động điền ngày kết thúc (+${autoMonths} tháng từ ngày bắt đầu).`;
      endHint.className = "mt-1 font-body-sm text-body-sm font-medium text-primary";
    }
    return;
  }

  if (typeChanged || end.dataset.autoFilled === "true") {
    end.value = "";
    delete end.dataset.autoFilled;
  }
  if (durationBadge) {
    durationBadge.textContent = "Chọn thời hạn thủ công";
    durationBadge.className =
      "hidden sm:inline-flex items-center gap-1 rounded-full bg-surface-container-high px-2.5 py-0.5 font-label-sm text-label-sm font-medium text-on-surface-variant";
  }
  if (endHint) {
    endHint.textContent = "";
    endHint.className = "hidden";
  }
};

const resetFormFields = () => {
  const fields = [
    "contractBase",
    "contractFormDepartment",
    "contractEmployee",
    "contractCode",
    "contractType",
    "contractStart",
    "contractEnd",
    "contractSalary",
    "contractInsurance",
    "contractNote",
    "contractEmployeeCode",
    "contractEmployeeName",
    "contractDob",
    "contractGender",
    "contractAddress",
    "contractPhone",
    "contractEmail",
    "contractDepartmentName",
    "contractPositionName",
    "contractTemplateSelect",
    "contractTemplateType",
    "contractFileInput",
  ];

  fields.forEach((id) => {
    const field = document.getElementById(id);
    if (field) field.value = "";
  });

  const status = document.getElementById("contractStatus");
  if (status) status.value = "ACTIVE";

  const employee = document.getElementById("contractEmployee");
  if (employee) employee.disabled = false;

  const end = document.getElementById("contractEnd");
  if (end) {
    end.disabled = false;
    delete end.dataset.autoFilled;
  }
};

const fillCreateForm = () => {
  resetFormFields();
  setFormError("");

  state.formMode = "create";
  state.formBaseContract = null;
  state.selectedEmployee = null;
  state.templatePreview = null;
  state.uploadedCustomFile = null;
  state.creationMethod = "FROM_TEMPLATE";
  renderUploadedFileCard();

  const baseWrap = document.getElementById("contractBaseWrap");
  if (baseWrap) baseWrap.classList.add("hidden");

  document.getElementById("contractEmployeeInfoWrap")?.classList.remove("hidden");
  document.getElementById("contractCreationWrap")?.classList.remove("hidden");
  state.selectedCandidateId = null;
  state.selectedCandidate = null;
  state.selectedOfferId = null;
  state.selectedOffer = null;
  document.getElementById("contractHiredCandidatesSection")?.classList.remove("hidden");
  document.getElementById("contractSelectedCandidateBanner")?.classList.add("hidden");
  document.getElementById("contractSelectedCandidateBanner")?.classList.remove("flex");
  document.getElementById("contractPickerWrap")?.classList.add("hidden");
  document.getElementById("contractTypeFieldWrap")?.classList.add("hidden");
  document.getElementById("contractStatusWrap")?.classList.add("hidden");

  const deptSelect = document.getElementById("contractFormDepartment");
  if (deptSelect) {
    deptSelect.disabled = false;
    deptSelect.value = "";
  }
  populateFormDepartmentOptions();
  populateEmployeeOptions("");

  const code = document.getElementById("contractCode");
  if (code) code.value = state.suggestedCode || "";

  populateFormTypeOptions();

  const start = document.getElementById("contractStart");
  if (start) start.value = todayIso();

  const templateType = document.getElementById("contractTemplateType");
  if (templateType) templateType.value = "FIXED_TERM";
  syncSelectedTemplateType();

  const fromTemplate = document.getElementById("contractCreationFromTemplate");
  const upload = document.getElementById("contractCreationUpload");
  if (fromTemplate) fromTemplate.checked = state.creationMethod === "FROM_TEMPLATE";
  if (upload) upload.checked = state.creationMethod === "UPLOAD_DOCX";
  syncCreationMethodUI();

  const submit = document.getElementById("contractFormSubmit");
  if (submit) {
    submit.innerHTML =
      '<span class="material-symbols-outlined text-[18px]">save</span><span>Lưu bản nháp</span>';
  }
  document.getElementById("contractFormSubmitApproval")?.classList.remove("hidden");

  setText("#contractFormTitle", "Tạo hợp đồng mới");
};

const fillRenewFields = (contract, { showBase = false } = {}) => {
  resetFormFields();
  setFormError("");

  state.formMode = "renew";
  state.formBaseContract = contract;
  state.selectedEmployee = null;
  state.selectedCandidateId = null;
  state.selectedCandidate = null;
  state.selectedOfferId = null;
  state.selectedOffer = null;

  document.getElementById("contractHiredCandidatesSection")?.classList.add("hidden");
  document.getElementById("contractSelectedCandidateBanner")?.classList.add("hidden");
  document.getElementById("contractSelectedCandidateBanner")?.classList.remove("flex");
  document.getElementById("contractEmployeeInfoWrap")?.classList.add("hidden");
  document.getElementById("contractCreationWrap")?.classList.add("hidden");
  document.getElementById("contractTypeFieldWrap")?.classList.remove("hidden");
  document.getElementById("contractStatusWrap")?.classList.remove("hidden");

  const submit = document.getElementById("contractFormSubmit");
  if (submit) {
    submit.innerHTML =
      '<span class="material-symbols-outlined text-[18px]">save</span><span>Lưu hợp đồng</span>';
  }
  document.getElementById("contractFormSubmitApproval")?.classList.add("hidden");

  const baseWrap = document.getElementById("contractBaseWrap");
  if (baseWrap) baseWrap.classList.toggle("hidden", !showBase);

  const base = document.getElementById("contractBase");
  if (base) base.value = showBase ? String(contract.id) : "";

  populateFormDepartmentOptions();
  populateEmployeeOptions();
  const deptSelect = document.getElementById("contractFormDepartment");
  if (deptSelect) {
    deptSelect.value = contract.department_id ? String(contract.department_id) : "";
    deptSelect.disabled = true;
  }

  const employee = document.getElementById("contractEmployee");
  if (employee) {
    employee.value = String(contract.employee_id);
    employee.disabled = true;
  }

  const code = document.getElementById("contractCode");
  if (code) code.value = state.suggestedCode || "";

  populateFormTypeOptions();

  const type = document.getElementById("contractType");
  if (type) type.value = contract.contract_type || "";

  const start = document.getElementById("contractStart");
  const startDate = contract.end_date ? addDays(contract.end_date, 1) : todayIso();
  if (start) start.value = startDate;

  const end = document.getElementById("contractEnd");
  if (end) end.value = getDefaultEndDate(startDate, contract.contract_type);

  syncEndDateState();

  const salary = document.getElementById("contractSalary");
  if (salary) salary.value = contract.signed_salary ?? "";

  const insurance = document.getElementById("contractInsurance");
  if (insurance) insurance.value = contract.insurance_salary ?? "";

  const status = document.getElementById("contractStatus");
  if (status) status.value = "ACTIVE";

  const note = document.getElementById("contractNote");
  if (note) note.value = `Gia hạn từ ${contract.contract_code}`;

  setText("#contractFormTitle", "Gia hạn / Tái ký hợp đồng");
};

const CANDIDATE_CONTRACT_TYPE_LABELS = {
  INTERNSHIP: "HĐ Thực tập",
  PROBATION: "HĐ Thử việc",
  FIXED_TERM: "HĐ Xác định thời hạn",
  FIXED_TERM_1Y: "HĐ XĐTH 12 tháng",
  FIXED_TERM_2Y: "HĐ XĐTH 24 tháng",
  FIXED_TERM_3Y: "HĐ XĐTH 36 tháng",
  INDEFINITE: "HĐ Không xác định thời hạn",
  FREELANCE: "HĐ CTV / Thời vụ",
};

const renderHiredCandidatesTable = () => {
  const tbody = document.getElementById("hiredCandidatesTableBody");
  const badge = document.getElementById("hiredCandidateCountBadge");
  if (!tbody) return;

  const offers = Array.isArray(state.recruitmentOffers) ? state.recruitmentOffers : [];
  const list = Array.isArray(state.hiredCandidates) ? state.hiredCandidates : [];
  const totalWaiting = offers.length + list.length;
  if (badge) {
    badge.textContent = `${totalWaiting} người chờ`;
  }

  if (state.hiredCandidatesLoading) {
    tbody.innerHTML = `<tr><td class="px-3 py-5 text-center text-on-surface-variant" colspan="7">Đang tải danh sách người trúng tuyển...</td></tr>`;
    return;
  }

  if (!totalWaiting) {
    tbody.innerHTML = `<tr><td class="px-3 py-6 text-center text-on-surface-variant" colspan="7">
      ${
        state.hiredCandidatesSearch
          ? "Không tìm thấy người trúng tuyển nào khớp với từ khóa tìm kiếm."
          : "Hiện không còn người trúng tuyển nào đang chờ tạo hợp đồng."
      }
    </td></tr>`;
    return;
  }

  const offerRowsHtml = offers
    .map((o) => {
      const typeLabel =
        CANDIDATE_CONTRACT_TYPE_LABELS[String(o.contract_type || "").toUpperCase()] ||
        o.contract_type ||
        "—";
      return `
        <tr class="hover:bg-primary/5 transition-colors align-top bg-emerald-50/30">
          <td class="px-3 py-2.5 font-mono font-semibold text-emerald-700 whitespace-nowrap">
            <div>OFFER-${Number(o.id)}</div>
            <span class="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-sans font-semibold">Tuyển dụng</span>
          </td>
          <td class="px-3 py-2.5">
            <div class="font-semibold text-on-surface">${escapeHtml(o.full_name)}</div>
            <div class="text-label-sm text-on-surface-variant">${escapeHtml(o.phone || "—")} · ${escapeHtml(o.email || "—")}</div>
            ${o.id_card_number ? `<div class="text-[11px] font-mono text-on-surface-variant">CCCD: ${escapeHtml(o.id_card_number)}</div>` : ""}
          </td>
          <td class="px-3 py-2.5">
            <div class="font-medium text-on-surface">${escapeHtml(o.department_name || "—")}</div>
            <div class="text-label-sm text-on-surface-variant">${escapeHtml(o.position_name || "—")}</div>
          </td>
          <td class="px-3 py-2.5">
            <div class="font-medium text-on-surface">${escapeHtml(typeLabel)}</div>
            <div class="text-label-sm text-on-surface-variant">Nhận việc: ${escapeHtml(formatDate(o.start_date))}</div>
          </td>
          <td class="px-3 py-2.5 font-semibold text-on-surface whitespace-nowrap">${escapeHtml(formatCurrency(o.salary))}</td>
          <td class="px-3 py-2.5 whitespace-nowrap">${escapeHtml(formatDate(o.start_date))}</td>
          <td class="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
            <button
              type="button"
              data-select-recruitment-offer="${Number(o.id)}"
              class="h-8 px-3 rounded-lg bg-primary text-on-primary hover:bg-primary-container transition-colors font-label-sm text-label-sm font-semibold inline-flex items-center gap-1"
            >
              <span class="material-symbols-outlined text-[15px]">description</span>
              <span>Tạo hợp đồng</span>
            </button>
            <button
              type="button"
              data-cancel-recruitment-offer="${Number(o.id)}"
              class="h-8 px-2.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 transition-colors font-label-sm text-label-sm font-semibold inline-flex items-center"
            >
              Hủy
            </button>
          </td>
        </tr>`;
    })
    .join("");

  const legacyRowsHtml = list
    .map((c) => {
      const typeLabel =
        CANDIDATE_CONTRACT_TYPE_LABELS[String(c.contract_type || "").toUpperCase()] ||
        c.contract_type ||
        "—";
      const termText = c.end_date
        ? `${formatDate(c.start_date)} → ${formatDate(c.end_date)}`
        : `${formatDate(c.start_date)} → Không thời hạn`;
      return `
        <tr class="hover:bg-primary/5 transition-colors align-top">
          <td class="px-3 py-2.5 font-mono font-semibold text-primary whitespace-nowrap">${escapeHtml(c.candidate_code)}</td>
          <td class="px-3 py-2.5">
            <div class="font-semibold text-on-surface">${escapeHtml(c.full_name)}</div>
            <div class="text-label-sm text-on-surface-variant">${escapeHtml(c.phone || "—")} · ${escapeHtml(c.email || "—")}</div>
          </td>
          <td class="px-3 py-2.5">
            <div class="font-medium text-on-surface">${escapeHtml(c.department_name || "—")}</div>
            <div class="text-label-sm text-on-surface-variant">${escapeHtml(c.position_name || "—")}</div>
          </td>
          <td class="px-3 py-2.5">
            <div class="font-medium text-on-surface">${escapeHtml(typeLabel)}</div>
            <div class="text-label-sm text-on-surface-variant">${escapeHtml(termText)}</div>
          </td>
          <td class="px-3 py-2.5 font-semibold text-on-surface whitespace-nowrap">${escapeHtml(formatCurrency(c.signed_salary))}</td>
          <td class="px-3 py-2.5 whitespace-nowrap">${escapeHtml(formatDate(c.onboard_date))}</td>
          <td class="px-3 py-2.5 text-right whitespace-nowrap">
            <button
              type="button"
              data-select-hired-candidate="${Number(c.id)}"
              class="h-8 px-3 rounded-lg bg-primary text-on-primary hover:bg-primary-container transition-colors font-label-sm text-label-sm font-semibold inline-flex items-center gap-1"
            >
              <span class="material-symbols-outlined text-[15px]">description</span>
              <span>Tạo hợp đồng</span>
            </button>
          </td>
        </tr>`;
    })
    .join("");

  tbody.innerHTML = offerRowsHtml + legacyRowsHtml;
};

const loadPendingHiredCandidates = async (search = state.hiredCandidatesSearch) => {
  state.hiredCandidatesLoading = true;
  renderHiredCandidatesTable();
  const trimmed = String(search || "").trim();
  const [offersResult, hiredResult] = await Promise.allSettled([
    api.get("/api/recruitment/offers", {
      params: {
        offer_status: "accepted",
        contract_status: "waiting",
        ...(trimmed ? { search: trimmed } : {}),
      },
    }),
    api.get("/api/hired-candidates", {
      params: {
        status: "PENDING",
        ...(trimmed ? { search: trimmed } : {}),
      },
    }),
  ]);

  state.recruitmentOffers =
    offersResult.status === "fulfilled" && Array.isArray(offersResult.value?.data?.data)
      ? offersResult.value.data.data
      : [];

  if (hiredResult.status === "fulfilled") {
    const res = hiredResult.value;
    state.hiredCandidates = Array.isArray(res.data?.data)
      ? res.data.data
      : Array.isArray(res.data?.candidates)
        ? res.data.candidates
        : [];
  } else {
    state.hiredCandidates = [];
  }

  state.hiredCandidatesLoading = false;
  renderHiredCandidatesTable();
};

const mapOfferToContractForm = (offer) => {
  if (!offer) return;
  state.selectedOfferId = Number(offer.id);
  state.selectedOffer = offer;
  state.selectedCandidateId = null;
  state.selectedCandidate = null;
  state.selectedEmployee = null;
  setFormError("");

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val ?? "";
  };

  const deptSelect = document.getElementById("contractFormDepartment");
  if (deptSelect && offer.department_id) {
    deptSelect.value = String(offer.department_id);
  }
  const empSelect = document.getElementById("contractEmployee");
  if (empSelect) empSelect.value = "";

  setVal("contractEmployeeCode", `OFFER-${offer.id}`);
  setVal("contractEmployeeName", offer.full_name || "");
  setVal("contractDob", offer.dob || "1998-01-01");
  setVal("contractGender", "MALE");
  setVal("contractAddress", offer.permanent_address || "");
  setVal("contractPhone", offer.phone || "");
  setVal("contractEmail", offer.email || "");
  setVal("contractDepartmentName", offer.department_name || "");
  setVal("contractPositionName", offer.position_name || "");

  const contractType = String(offer.contract_type || "PROBATION").toUpperCase();
  setVal("contractTemplateType", contractType);
  setVal("contractType", contractType);
  setVal("contractStart", offer.start_date || todayIso());
  syncSelectedTemplateType();
  syncEndDateState();

  setVal("contractSalary", offer.salary ?? "");
  setVal("contractInsurance", offer.salary ?? "");

  const noteParts = [];
  if (offer.id_card_number) {
    noteParts.push(
      `CCCD: ${offer.id_card_number}${offer.id_card_issue_date ? ` (cấp ${formatDate(offer.id_card_issue_date)})` : ""}${offer.id_card_place ? ` tại ${offer.id_card_place}` : ""}`,
    );
  }
  if (offer.bank_account) {
    noteParts.push(`TK: ${offer.bank_account}${offer.bank_name ? ` - ${offer.bank_name}` : ""}`);
  }
  if (offer.tax_code) {
    noteParts.push(`MST: ${offer.tax_code}`);
  }
  setVal("contractNote", noteParts.join(" | ").slice(0, 500));

  const infoHint = document.getElementById("contractEmployeeInfoHint");
  if (infoHint) {
    infoHint.textContent = `Tự động điền từ Offer trúng tuyển (OFFER-${offer.id}) — HR có thể chỉnh sửa trước khi lưu`;
  }

  const banner = document.getElementById("contractSelectedCandidateBanner");
  const bannerText = document.getElementById("contractSelectedCandidateText");
  const bannerMeta = document.getElementById("contractSelectedCandidateMeta");
  if (banner && bannerText) {
    bannerText.innerHTML = `Đang tạo hợp đồng từ Offer trúng tuyển: <strong>${escapeHtml(offer.full_name)}</strong> (<span class="font-mono font-semibold">OFFER-${Number(offer.id)}</span>) — ${escapeHtml(offer.position_name || "—")} / ${escapeHtml(offer.department_name || "—")}`;
    if (bannerMeta) {
      const metaItems = [
        offer.id_card_number ? `CCCD: ${offer.id_card_number}` : "",
        offer.bank_account
          ? `TK: ${offer.bank_account}${offer.bank_name ? ` (${offer.bank_name})` : ""}`
          : "",
        offer.tax_code ? `MST: ${offer.tax_code}` : "",
      ].filter(Boolean);
      bannerMeta.textContent = metaItems.join(" · ");
    }
    banner.classList.remove("hidden");
    banner.classList.add("flex");
  }

  document.getElementById("contractHiredCandidatesSection")?.classList.add("hidden");
  document.getElementById("contractPickerWrap")?.classList.add("hidden");
};

const mapCandidateToContractForm = (candidate) => {
  if (!candidate) return;
  state.selectedCandidateId = Number(candidate.id);
  state.selectedCandidate = candidate;
  state.selectedEmployee = candidate.employee_id
    ? { id: Number(candidate.employee_id) }
    : null;
  setFormError("");

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val ?? "";
  };

  // Phòng ban & thông tin nhân sự
  const deptSelect = document.getElementById("contractFormDepartment");
  if (deptSelect && candidate.department_id) {
    deptSelect.value = String(candidate.department_id);
  }
  const empSelect = document.getElementById("contractEmployee");
  if (empSelect) {
    empSelect.value = candidate.employee_id ? String(candidate.employee_id) : "";
  }

  setVal("contractEmployeeCode", candidate.candidate_code || "");
  setVal("contractEmployeeName", candidate.full_name || "");
  setVal("contractDob", candidate.dob || "");
  const normalizedGender = String(candidate.gender || "").toUpperCase();
  setVal(
    "contractGender",
    ["MALE", "FEMALE", "OTHER"].includes(normalizedGender)
      ? normalizedGender
      : "MALE",
  );
  setVal(
    "contractAddress",
    candidate.current_address || candidate.permanent_address || "",
  );
  setVal("contractPhone", candidate.phone || "");
  setVal("contractEmail", candidate.email || "");
  setVal("contractDepartmentName", candidate.department_name || "");
  setVal("contractPositionName", candidate.position_name || "");

  // Loại hợp đồng & thời hạn
  const contractType = String(candidate.contract_type || "FIXED_TERM").toUpperCase();
  setVal("contractTemplateType", contractType);
  setVal("contractType", contractType);
  setVal("contractStart", candidate.start_date || candidate.onboard_date || todayIso());
  setVal("contractEnd", isIndefiniteType(contractType) ? "" : candidate.end_date || "");
  syncSelectedTemplateType();
  // Khôi phục lại ngày kết thúc đúng theo offer của ứng viên sau khi syncSelectedTemplateType chạy
  if (!isIndefiniteType(contractType) && candidate.end_date) {
    setVal("contractEnd", candidate.end_date);
  }
  syncEndDateState();

  // Lương & Ghi chú (kèm thông tin phụ cấp, tỷ lệ thử việc, CCCD, ngân hàng)
  setVal("contractSalary", candidate.signed_salary ?? "");
  setVal("contractInsurance", candidate.insurance_salary ?? "");

  const allowanceParts = [];
  if (Number(candidate.allowance_meal || 0) > 0) {
    allowanceParts.push(`Ăn trưa: ${formatCurrency(candidate.allowance_meal)}`);
  }
  if (Number(candidate.allowance_transport || 0) > 0) {
    allowanceParts.push(`Đi lại: ${formatCurrency(candidate.allowance_transport)}`);
  }
  if (Number(candidate.allowance_phone || 0) > 0) {
    allowanceParts.push(`Điện thoại: ${formatCurrency(candidate.allowance_phone)}`);
  }
  if (Number(candidate.allowance_other || 0) > 0) {
    allowanceParts.push(`Khác: ${formatCurrency(candidate.allowance_other)}`);
  }
  const noteParts = [];
  if (candidate.offer_notes) noteParts.push(candidate.offer_notes);
  if (contractType === "PROBATION" && candidate.probation_rate) {
    noteParts.push(`Tỷ lệ lương thử việc: ${candidate.probation_rate}%`);
  }
  if (allowanceParts.length) {
    noteParts.push(`Phụ cấp: ${allowanceParts.join(", ")}`);
  }
  setVal("contractNote", noteParts.join(" | ").slice(0, 500));

  // Cập nhật gợi ý thông tin nhân sự & hiển thị banner ứng viên đang chọn
  const infoHint = document.getElementById("contractEmployeeInfoHint");
  if (infoHint) {
    infoHint.textContent = `Tự động điền từ hồ sơ trúng tuyển (${candidate.candidate_code})`;
  }

  const banner = document.getElementById("contractSelectedCandidateBanner");
  const bannerText = document.getElementById("contractSelectedCandidateText");
  const bannerMeta = document.getElementById("contractSelectedCandidateMeta");
  if (banner && bannerText) {
    bannerText.innerHTML = `Đang tạo hợp đồng cho: <strong>${escapeHtml(candidate.full_name)}</strong> (<span class="font-mono font-semibold">${escapeHtml(candidate.candidate_code)}</span>) — ${escapeHtml(candidate.position_name || "—")} / ${escapeHtml(candidate.department_name || "—")}`;
    if (bannerMeta) {
      const metaItems = [
        candidate.cccd_number ? `CCCD: ${candidate.cccd_number}` : "",
        candidate.bank_account
          ? `TK: ${candidate.bank_account}${candidate.bank_name ? ` (${candidate.bank_name})` : ""}`
          : "",
        candidate.work_location ? `Nơi làm việc: ${candidate.work_location}` : "",
        allowanceParts.length ? `Phụ cấp: ${allowanceParts.join(", ")}` : "",
      ].filter(Boolean);
      bannerMeta.textContent = metaItems.join(" · ");
    }
    banner.classList.remove("hidden");
    banner.classList.add("flex");
  }

  document.getElementById("contractHiredCandidatesSection")?.classList.add("hidden");
  document.getElementById("contractPickerWrap")?.classList.add("hidden");
};

const clearSelectedCandidate = () => {
  fillCreateForm();
  void loadPendingHiredCandidates();
};

const openCreateForm = () => {
  hydrateFormOptions();
  fillCreateForm();
  openModal("modal-contract-form");
  loadContractTemplates();
  void loadPendingHiredCandidates();
};

const openRenewForm = (contract) => {
  hydrateFormOptions();
  fillRenewFields(contract, { showBase: false });
  openModal("modal-contract-form");
};

const openRenewPicker = () => {
  hydrateFormOptions();
  fillCreateForm();

  state.formMode = "renew";
  state.formBaseContract = null;
  state.selectedEmployee = null;
  state.selectedCandidateId = null;
  state.selectedCandidate = null;
  state.selectedOfferId = null;
  state.selectedOffer = null;

  document.getElementById("contractHiredCandidatesSection")?.classList.add("hidden");
  document.getElementById("contractSelectedCandidateBanner")?.classList.add("hidden");
  document.getElementById("contractSelectedCandidateBanner")?.classList.remove("flex");
  document.getElementById("contractEmployeeInfoWrap")?.classList.add("hidden");
  document.getElementById("contractCreationWrap")?.classList.add("hidden");
  document.getElementById("contractTypeFieldWrap")?.classList.remove("hidden");
  document.getElementById("contractStatusWrap")?.classList.remove("hidden");

  const submit = document.getElementById("contractFormSubmit");
  if (submit) {
    submit.innerHTML =
      '<span class="material-symbols-outlined text-[18px]">save</span><span>Lưu hợp đồng</span>';
  }
  document.getElementById("contractFormSubmitApproval")?.classList.add("hidden");

  populateFormTypeOptions();

  const baseWrap = document.getElementById("contractBaseWrap");
  if (baseWrap) baseWrap.classList.remove("hidden");

  const employee = document.getElementById("contractEmployee");
  if (employee) employee.disabled = true;

  setText("#contractFormTitle", "Gia hạn / Tái ký hợp đồng");
  openModal("modal-contract-form");
};

const renderTerminateSummary = (contract) => {
  const container = document.getElementById("terminateSummary");
  if (!container) return;

  if (!contract) {
    container.innerHTML =
      '<p class="text-on-surface-variant font-body-sm text-body-sm">Chưa chọn hợp đồng.</p>';
    return;
  }

  const status = STATUS_BADGES[contract.status] || STATUS_BADGES.TERMINATED;

  container.innerHTML = `
    <div class="flex items-start justify-between gap-space-sm">
      <div>
        <p class="font-label-md text-label-md font-semibold text-primary">${escapeHtml(contract.contract_code)}</p>
        <p class="font-body-sm text-body-sm text-on-surface">${escapeHtml(contract.employee_code)} - ${escapeHtml(contract.full_name)}</p>
      </div>
      <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${status.badge}">
        <span class="w-1.5 h-1.5 rounded-full ${status.dot}"></span>
        ${status.label}
      </span>
    </div>
    <div class="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1 font-body-sm text-body-sm text-on-surface-variant">
      <span>Loại: ${escapeHtml(contractTypeLabel(contract.contract_type))}</span>
      <span>Thời hạn: ${formatDate(contract.start_date)} - ${formatDate(contract.end_date)}</span>
      <span>Lương ký HĐ: ${formatCurrency(contract.signed_salary)}</span>
      <span>Lương đóng BHXH: ${formatCurrency(contract.insurance_salary)}</span>
    </div>
  `;
};

const openTerminate = (contract) => {
  if (contract?.id) {
    window.location.hash = `#/cham-dut-hop-dong?contract_id=${encodeURIComponent(contract.id)}&create=1`;
    return;
  }
  window.location.hash = "#/cham-dut-hop-dong?create=1";
};

const openTerminatePicker = () => {
  window.location.hash = "#/cham-dut-hop-dong?create=1";
};

const getInitials = (name) => {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "?";
  return parts
    .slice(-2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
};

const getDaysDifference = (isoDate) => {
  if (!isoDate) return null;
  const target = new Date(`${String(isoDate).slice(0, 10)}T00:00:00`);
  const today = new Date(`${todayIso()}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.ceil((target.getTime() - today.getTime()) / 86400000);
};

const getDurationText = (startDate, endDate) => {
  if (!startDate || !endDate) return "Không xác định thời hạn";
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "—";
  const days = Math.max(
    0,
    Math.round((end.getTime() - start.getTime()) / 86400000),
  );
  return `${days} ngày`;
};

const getRemainingText = (contract) => {
  if (Number(contract.is_superseded) || contract.superseded_at) {
    return {
      label: "Đã tái ký (HĐ cũ)",
      className: "text-on-surface-variant",
    };
  }

  if (contract.status === "TERMINATED") {
    return {
      label: "Đã chấm dứt",
      className: "text-on-surface-variant",
    };
  }

  if (!contract.end_date) {
    return {
      label: "Không thời hạn",
      className: "text-sky-700",
    };
  }

  const days = getDaysDifference(contract.end_date);
  if (days === null) return { label: "—", className: "text-on-surface-variant" };
  if (days < 0) {
    return {
      label: `Quá hạn ${Math.abs(days)} ngày`,
      className: "text-red-600",
    };
  }
  if (days === 0) {
    return { label: "Hết hạn hôm nay", className: "text-red-600" };
  }
  if (days <= 30) {
    return { label: `Còn ${days} ngày`, className: "text-amber-600" };
  }
  return { label: `Còn ${days} ngày`, className: "text-emerald-700" };
};

const renderDetailTabs = () => {
  document.querySelectorAll("[data-contract-detail-tab]").forEach((button) => {
    const active = button.dataset.contractDetailTab === state.detailTab;
    button.className = active
      ? "h-9 px-space-md rounded-t-lg font-label-md text-label-md font-semibold transition-colors bg-primary text-on-primary"
      : "h-9 px-space-md rounded-t-lg font-label-md text-label-md font-semibold transition-colors text-on-surface-variant hover:bg-surface-container";
    button.setAttribute("aria-selected", String(active));
  });
};

const renderDetailInfoTab = (contract) => {
  const isSuperseded = Boolean(Number(contract.is_superseded) || contract.superseded_at);
  const status = isSuperseded
    ? STATUS_BADGES.SUPERSEDED
    : STATUS_BADGES[contract.status] || STATUS_BADGES.TERMINATED;
  const remaining = getRemainingText(contract);
  const employeeMeta = [contract.position_title, contract.department_name]
    .filter(Boolean)
    .join(" • ");
  const latestSubmission = state.detailSubmissions[0] || null;
  const submittedAt =
    state.detailApproval?.submitted_at || latestSubmission?.submitted_at;
  const submittedBy =
    state.detailApproval?.submitted_by_name || latestSubmission?.submitted_by_name;
  const versionId =
    state.detailApproval?.version_id || latestSubmission?.version_id;
  const approvalNotice = renderApprovalNotice();
  const canEdit = Boolean(state.detailPermissions?.canEdit);
  const startDateValue = contract.start_date ? String(contract.start_date).slice(0, 10) : "";
  const endDateValue = contract.end_date ? String(contract.end_date).slice(0, 10) : "";
  const currentTypeKey = String(contract.contract_type || "").trim().toUpperCase();
  const typeOptions = DRAFT_CONTRACT_TYPES.some((item) => item.value === currentTypeKey)
    ? DRAFT_CONTRACT_TYPES
    : currentTypeKey
      ? [{ value: currentTypeKey, label: contractTypeLabel(currentTypeKey) }, ...DRAFT_CONTRACT_TYPES]
      : DRAFT_CONTRACT_TYPES;
  const endDateDisabled = ["INDEFINITE", "FREELANCE"].includes(currentTypeKey);

  const contractInfoBody = state.detailEditingInfo && canEdit
    ? `
      <form id="contractDetailInfoEditForm" class="p-space-md grid grid-cols-1 sm:grid-cols-2 gap-space-md font-body-sm text-body-sm" novalidate>
        <div class="sm:col-span-2 hidden rounded-lg border border-error/30 bg-error-container/30 px-3 py-2 text-error font-body-sm text-body-sm" id="contractDetailInfoEditError"></div>
        <div class="sm:col-span-2">
          <label class="block font-label-sm text-label-sm text-on-surface-variant uppercase mb-1" for="contractDetailEditType">Loại hợp đồng</label>
          <select class="w-full h-9 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 font-body-sm text-body-sm text-on-surface focus:outline-none focus:ring-1 focus:ring-primary" id="contractDetailEditType" name="contract_type">
            ${typeOptions.map((opt) => `<option value="${escapeHtml(opt.value)}" ${opt.value === currentTypeKey ? "selected" : ""}>${escapeHtml(opt.label)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="block font-label-sm text-label-sm text-on-surface-variant uppercase mb-1" for="contractDetailEditStartDate">Ngày bắt đầu</label>
          <input class="w-full h-9 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 font-body-sm text-body-sm text-on-surface focus:outline-none focus:ring-1 focus:ring-primary" id="contractDetailEditStartDate" name="start_date" type="date" value="${escapeHtml(startDateValue)}" required />
        </div>
        <div>
          <label class="block font-label-sm text-label-sm text-on-surface-variant uppercase mb-1" for="contractDetailEditEndDate">Ngày kết thúc</label>
          <input class="w-full h-9 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 font-body-sm text-body-sm text-on-surface focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50" id="contractDetailEditEndDate" name="end_date" type="date" value="${endDateDisabled ? "" : escapeHtml(endDateValue)}" ${endDateDisabled ? "disabled" : ""} />
        </div>
        <div>
          <label class="block font-label-sm text-label-sm text-on-surface-variant uppercase mb-1" for="contractDetailEditSignedSalary">Lương ghi trên hợp đồng (VNĐ)</label>
          <input class="w-full h-9 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 font-body-sm text-body-sm text-on-surface focus:outline-none focus:ring-1 focus:ring-primary" id="contractDetailEditSignedSalary" name="signed_salary" type="number" min="0" step="100000" value="${escapeHtml(Number(contract.signed_salary ?? 0))}" required />
        </div>
        <div>
          <label class="block font-label-sm text-label-sm text-on-surface-variant uppercase mb-1" for="contractDetailEditInsuranceSalary">Lương đóng bảo hiểm (VNĐ)</label>
          <input class="w-full h-9 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 font-body-sm text-body-sm text-on-surface focus:outline-none focus:ring-1 focus:ring-primary" id="contractDetailEditInsuranceSalary" name="insurance_salary" type="number" min="0" step="100000" value="${escapeHtml(Number(contract.insurance_salary ?? 0))}" required />
        </div>
        <div class="sm:col-span-2">
          <label class="block font-label-sm text-label-sm text-on-surface-variant uppercase mb-1" for="contractDetailEditNote">Ghi chú</label>
          <textarea class="w-full rounded-lg border border-outline-variant bg-surface-container-lowest p-3 font-body-sm text-body-sm text-on-surface focus:outline-none focus:ring-1 focus:ring-primary" id="contractDetailEditNote" name="note" rows="2" maxlength="500">${escapeHtml(contract.note || "")}</textarea>
        </div>
        <div class="sm:col-span-2 flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-surface-container-high">
          <button class="h-9 px-3 rounded bg-surface-container text-on-surface hover:bg-surface-container-high font-label-md text-label-md" id="btnCancelContractInfoEdit" type="button">Hủy</button>
          <button class="h-9 px-3 rounded bg-primary text-on-primary hover:opacity-90 font-label-md text-label-md inline-flex items-center gap-1.5" id="btnSaveContractInfoEdit" type="submit">
            <span class="material-symbols-outlined text-[17px]">save</span>
            <span>Lưu thông tin</span>
          </button>
          ${state.detailFile && !/\.pdf$/i.test(state.detailFile.file_name || "") ? `<button class="h-9 px-3 rounded bg-amber-600 text-white hover:bg-amber-700 font-label-md text-label-md inline-flex items-center gap-1.5" id="btnSaveInfoAndEditDocx" type="button"><span class="material-symbols-outlined text-[17px]">edit_document</span><span>Lưu &amp; Sửa file Word</span></button>` : ""}
        </div>
      </form>`
    : `
          <dl class="p-space-md grid grid-cols-1 sm:grid-cols-2 gap-space-md font-body-sm text-body-sm">
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Mã hợp đồng</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(contract.contract_code)}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Tên nhân viên</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(contract.full_name || "—")}${contract.employee_code ? ` (${escapeHtml(contract.employee_code)})` : ""}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Loại hợp đồng</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(contractTypeLabel(contract.contract_type))}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Ngày bắt đầu</dt>
              <dd class="mt-1 font-semibold text-on-surface">${formatDate(contract.start_date)}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Ngày kết thúc</dt>
              <dd class="mt-1 font-semibold text-on-surface">${contract.end_date ? formatDate(contract.end_date) : "Không xác định"}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Thời hạn hợp đồng</dt>
              <dd class="mt-1 font-semibold text-on-surface">${getDurationText(contract.start_date, contract.end_date)}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Trạng thái</dt>
              <dd class="mt-1"><span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${status.badge}">${status.label}</span></dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Ngày tạo</dt>
              <dd class="mt-1 font-semibold text-on-surface">${formatDateTime(contract.created_at)}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Ngày gửi duyệt</dt>
              <dd class="mt-1 font-semibold text-on-surface">${submittedAt ? formatDateTime(submittedAt) : "—"}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Người gửi duyệt</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(submittedBy || "—")}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Phiên bản file gửi duyệt</dt>
              <dd class="mt-1 font-semibold text-on-surface">${versionId ? `Phiên bản #${escapeHtml(versionId)}` : "—"}</dd>
            </div>
            <div class="sm:col-span-2 flex items-center justify-between gap-space-sm pt-space-sm border-t border-surface-container-high">
              <dt class="text-on-surface-variant">Lương ghi trên hợp đồng</dt>
              <dd class="font-headline-sm text-headline-sm font-bold text-primary">${formatCurrency(contract.signed_salary)}</dd>
            </div>
            <div class="sm:col-span-2 flex items-center justify-between gap-space-sm">
              <dt class="text-on-surface-variant">Lương đóng bảo hiểm</dt>
              <dd class="font-headline-sm text-headline-sm font-bold text-on-surface">${formatCurrency(contract.insurance_salary)}</dd>
            </div>
          </dl>`;

  const renewalInfo = state.detailRenewalInfo || null;
  const renewalCard = renewalInfo
    ? `<section class="rounded-lg border ${renewalInfo.is_conditional_renewal ? "border-amber-400 bg-amber-50/70" : "border-primary/30 bg-primary-fixed/15"} p-space-md">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Thông tin đánh giá tái ký (${escapeHtml(renewalInfo.case_code || `#${renewalInfo.case_id}`)})</h4>
          <div class="flex flex-wrap items-center gap-1.5">
            ${renewalInfo.is_conditional_renewal ? `<span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-label-sm font-semibold bg-amber-200 text-amber-900">Tái ký có điều kiện</span>` : ""}
            <span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-label-sm font-semibold bg-emerald-100 text-emerald-800">${escapeHtml(renewalInfo.manager_recommendation || "Tiếp tục tái ký")}</span>
          </div>
        </div>
        <div class="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 font-body-sm text-body-sm">
          <div>Điểm đánh giá Trưởng phòng: <strong class="text-primary">${renewalInfo.total_score !== null && renewalInfo.total_score !== undefined ? Number(renewalInfo.total_score).toFixed(2) : "—"} / 5.00</strong>${renewalInfo.rating_grade ? ` • ${escapeHtml(renewalInfo.rating_grade)}` : ""}</div>
          <div>Thời điểm đánh giá: <strong>${escapeHtml(renewalInfo.manager_evaluated_at || "—")}</strong></div>
        </div>
        ${renewalInfo.general_comment ? `<p class="mt-2 font-body-sm text-body-sm text-on-surface"><span class="font-semibold">Nhận xét Trưởng phòng:</span> ${escapeHtml(renewalInfo.general_comment)}</p>` : ""}
        ${renewalInfo.conditional_goals ? `<div class="mt-2 rounded border border-amber-400 bg-white/80 px-3 py-2 font-body-sm text-body-sm text-amber-950"><strong>Điều kiện / Mục tiêu KPI tái ký:</strong> ${escapeHtml(renewalInfo.conditional_goals)}</div>` : ""}
        ${renewalInfo.employee_feedback ? `<p class="mt-2 font-label-sm text-label-sm text-emerald-800">Phản hồi Nhân viên: <strong>${escapeHtml(renewalInfo.employee_feedback.label || renewalInfo.employee_feedback.status)}</strong>${renewalInfo.employee_feedback.note ? ` — ${escapeHtml(renewalInfo.employee_feedback.note)}` : ""}</p>` : ""}
      </section>`
    : "";

  return `
    <div class="flex flex-col gap-space-md">
      ${approvalNotice}
      ${renewalCard}
      <div class="rounded-lg border border-surface-variant bg-surface-container-low p-space-md flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
        <div class="flex items-center gap-space-md min-w-0">
          <span class="w-12 h-12 rounded-full bg-primary-fixed text-on-primary-fixed flex items-center justify-center font-headline-sm text-headline-sm font-bold shrink-0">${escapeHtml(getInitials(contract.full_name))}</span>
          <div class="min-w-0">
            <p class="font-headline-sm text-headline-sm font-bold text-on-surface truncate">${escapeHtml(contract.full_name || "—")}</p>
            <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(contract.employee_code || "—")}${employeeMeta ? ` • ${escapeHtml(employeeMeta)}` : ""}</p>
            <div class="mt-1 flex flex-wrap items-center gap-space-sm font-label-sm text-label-sm text-on-surface-variant">
              <span class="inline-flex items-center gap-1"><span class="material-symbols-outlined text-[15px]">mail</span>${escapeHtml(contract.email || "—")}</span>
              <span class="inline-flex items-center gap-1"><span class="material-symbols-outlined text-[15px]">call</span>${escapeHtml(contract.phone || "—")}</span>
            </div>
          </div>
        </div>
        <div class="text-left sm:text-right shrink-0">
          <p class="font-label-sm text-label-sm text-on-surface-variant uppercase">Thời hạn còn lại</p>
          <p class="font-headline-sm text-headline-sm font-bold ${remaining.className}">${remaining.label}</p>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-space-md">
        <section class="rounded-lg border border-surface-variant overflow-hidden">
          <div class="px-space-md py-space-sm bg-surface-container-low">
            <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Thông tin nhân viên</h4>
          </div>
          <dl class="p-space-md grid grid-cols-1 sm:grid-cols-2 gap-space-md font-body-sm text-body-sm">
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Họ tên</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(contract.full_name || "—")}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Mã nhân viên</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(contract.employee_code || "—")}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Phòng ban</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(contract.department_name || "—")}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Chức vụ</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(contract.position_title || "—")}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Email</dt>
              <dd class="mt-1 font-semibold text-on-surface break-all">${escapeHtml(contract.email || "—")}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Số điện thoại</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(contract.phone || "—")}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Ngày sinh</dt>
              <dd class="mt-1 font-semibold text-on-surface">${formatDate(contract.dob)}</dd>
            </div>
            <div>
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Giới tính</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(contract.gender || "—")}</dd>
            </div>
            <div class="sm:col-span-2">
              <dt class="font-label-sm text-label-sm text-on-surface-variant uppercase">Địa chỉ</dt>
              <dd class="mt-1 font-semibold text-on-surface">${escapeHtml(contract.address || "—")}</dd>
            </div>
          </dl>
        </section>

        <section class="rounded-lg border border-surface-variant overflow-hidden">
          <div class="px-space-md py-space-sm bg-surface-container-low flex items-center justify-between gap-2">
            <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Thông tin hợp đồng</h4>
            ${canEdit ? `<button class="h-7 px-2.5 rounded bg-surface-container text-on-surface hover:bg-surface-container-high font-label-sm text-label-sm inline-flex items-center gap-1" id="btnToggleContractInfoEdit" type="button"><span class="material-symbols-outlined text-[15px]">${state.detailEditingInfo ? "close" : "edit"}</span><span>${state.detailEditingInfo ? "Hủy chỉnh sửa" : "Chỉnh sửa thông tin"}</span></button>` : ""}
          </div>
          ${contractInfoBody}
        </section>
      </div>

      <section class="rounded-lg border border-surface-variant p-space-md">
        <h4 class="font-label-lg text-label-lg font-bold text-on-surface mb-1">Ghi chú</h4>
        <p class="whitespace-pre-line font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(contract.note || "Không có ghi chú.")}</p>
        ${latestSubmission?.note ? `<p class="mt-2 whitespace-pre-line font-body-sm text-body-sm text-on-surface-variant"><span class="font-semibold">Ghi chú khi gửi duyệt:</span> ${escapeHtml(latestSubmission.note)}</p>` : ""}
      </section>
    </div>
  `;
};

const renderApprovalNotice = () => {
  const approval = state.detailApproval || { state: "DRAFT", reason: "" };
  const displayState = getApprovalDisplayState(approval);
  const meta = APPROVAL_STATE_META[displayState] || APPROVAL_STATE_META.DRAFT;

  if (approval.state === "PENDING_EMPLOYEE_SIGN") {
    return `
      <div class="rounded-lg border border-amber-300 bg-amber-50 p-space-md">
        <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm font-semibold ${meta.badge}">${meta.label}</span>
        <p class="mt-1 font-body-sm text-body-sm text-amber-900">Hợp đồng đã được gửi cho nhân viên xem xét và ký xác nhận Bên B. Không thể chỉnh sửa trong lúc nhân viên đang xem xét.</p>
      </div>`;
  }

  if (approval.state === "EMPLOYEE_REVISION_REQUESTED") {
    const canEdit = Boolean(state.detailPermissions?.canEdit);
    const hasDocx = Boolean(state.detailFile && !/\.pdf$/i.test(state.detailFile.file_name || ""));
    return `
      <div class="rounded-lg border border-orange-300 bg-orange-50 p-space-md">
        <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm font-semibold ${meta.badge}">${meta.label}</span>
        <p class="mt-1 font-body-sm text-body-sm text-orange-950 font-medium">Yêu cầu bổ sung từ nhân viên: ${escapeHtml(approval.revisionRequest || approval.reason || "Nhân viên đề nghị cập nhật lại thông tin hợp đồng.")}</p>
        <p class="mt-1 font-body-sm text-body-sm text-orange-900">HR vui lòng chỉnh sửa nội dung / upload phiên bản mới rồi gửi lại cho nhân viên ký.</p>
        ${
          canEdit
            ? `<div class="mt-2.5 flex flex-wrap items-center gap-2">
                <button class="h-8 px-3 rounded bg-white border border-orange-300 text-orange-950 hover:bg-orange-100 font-label-sm text-label-sm inline-flex items-center gap-1" data-rework-action="edit-info" type="button">
                  <span class="material-symbols-outlined text-[16px]">edit_note</span>
                  <span>Sửa thông tin</span>
                </button>
                ${
                  hasDocx
                    ? `<button class="h-8 px-3 rounded bg-primary text-on-primary hover:opacity-90 font-label-sm text-label-sm inline-flex items-center gap-1" data-rework-action="edit-docx" type="button">
                        <span class="material-symbols-outlined text-[16px]">edit_document</span>
                        <span>Sửa nội dung Word</span>
                      </button>`
                    : ""
                }
                <button class="h-8 px-3 rounded bg-white border border-outline-variant text-on-surface hover:bg-surface-container font-label-sm text-label-sm inline-flex items-center gap-1" data-rework-action="upload-file" type="button">
                  <span class="material-symbols-outlined text-[16px]">upload_file</span>
                  <span>Upload file mới</span>
                </button>
              </div>`
            : ""
        }
      </div>`;
  }

  if (approval.state === "EMPLOYEE_SIGNED") {
    return `
      <div class="rounded-lg border border-teal-300 bg-teal-50 p-space-md">
        <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm font-semibold ${meta.badge}">${meta.label}</span>
        <p class="mt-1 font-body-sm text-body-sm text-teal-900">Nhân viên đã ký xác nhận Bên B. HR có thể kiểm tra bản đã ký và gửi lên Giám đốc phê duyệt.</p>
      </div>`;
  }

  if (approval.state === "REJECTED") {
    return `
      <div class="rounded-lg border border-error/30 bg-error-container/30 p-space-md">
        <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm font-semibold ${meta.badge}">${meta.label}</span>
        <p class="mt-1 font-body-sm text-body-sm text-error">Lý do từ chối: ${escapeHtml(approval.reason || "Giám đốc đã từ chối hợp đồng.")}</p>
        <p class="mt-1 font-body-sm text-body-sm text-error">Yêu cầu chỉnh sửa: ${escapeHtml(approval.revisionRequest || "Vui lòng rà soát và cập nhật nội dung hợp đồng trước khi gửi lại.")}</p>
        <p class="mt-1 font-body-sm text-body-sm text-on-surface-variant">Người từ chối: ${escapeHtml(approval.rejectedByName || "Giám đốc")}${approval.rejectedAt ? ` • Thời gian: ${formatDateTime(approval.rejectedAt)}` : ""}</p>
      </div>`;
  }

  if (displayState === "REWORK_REQUIRED") {
    const canSendEmployee = Boolean(state.detailPermissions?.canSendToEmployee);
    return `
      <div class="rounded-lg border border-amber-300 bg-amber-50 p-space-md flex flex-col sm:flex-row sm:items-center justify-between gap-space-sm">
        <div>
          <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm font-semibold ${meta.badge}">${meta.label}</span>
          <p class="mt-1 font-body-sm text-body-sm text-amber-900">Hợp đồng đã được cập nhật phiên bản mới. Vui lòng gửi lại cho nhân viên xem xét và ký xác nhận Bên B.</p>
        </div>
        ${
          canSendEmployee
            ? `<button class="h-9 px-space-md rounded bg-amber-600 text-white hover:bg-amber-700 font-label-md text-label-md inline-flex items-center gap-1.5 shrink-0" data-detail-send-employee type="button">
                <span class="material-symbols-outlined text-[18px]">forward_to_inbox</span>
                <span>Gửi lại nhân viên ký</span>
              </button>`
            : ""
        }
      </div>`;
  }

  if (approval.state === "PENDING_APPROVAL" || approval.state === "APPROVED") {
    return `
      <div class="rounded-lg border border-surface-variant bg-surface-container-low p-space-md">
        <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm font-semibold ${meta.badge}">${meta.label}</span>
        <p class="mt-1 font-body-sm text-body-sm text-on-surface-variant">${approval.state === "PENDING_APPROVAL" ? "Không thể chỉnh sửa nội dung đang chờ duyệt." : "Không thể tự ý thay đổi nội dung đã duyệt."}</p>
        ${approval.submitted_at ? `<p class="mt-1 font-body-sm text-body-sm text-on-surface-variant">Người gửi: ${escapeHtml(approval.submitted_by_name || "—")} • Ngày gửi: ${formatDateTime(approval.submitted_at)}${approval.approval_round ? ` • Vòng ${approval.approval_round}` : ""}</p>` : ""}
      </div>`;
  }

  return "";
};

const renderVersionList = (submittedVersionId) => {
  const versions = state.detailVersions || [];
  if (!versions.length) return "";

  const latestId = Number(state.detailFile?.id);
  const rows = versions
    .map((version) => {
      const isLatest = Number(version.id) === latestId;
      const isSubmitted = Number(version.id) === Number(submittedVersionId);
      const isDocx = /\.docx$/i.test(version.file_name || "") || version.file_ext === "docx";
      return `
        <tr>
          <td class="px-3 py-2 whitespace-nowrap font-medium text-on-surface">v${escapeHtml(version.version_no || "—")}${isLatest ? '<span class="ml-1 rounded bg-primary-fixed px-1.5 py-0.5 text-[11px] font-semibold text-on-primary-fixed">Mới nhất</span>' : ""}${isSubmitted ? '<span class="ml-1 rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700">Đã gửi duyệt</span>' : ""}</td>
          <td class="px-3 py-2 text-on-surface-variant max-w-[220px] truncate" title="${escapeHtml(version.file_name || "")}">${escapeHtml(version.file_name || "—")}</td>
          <td class="px-3 py-2 whitespace-nowrap text-on-surface-variant">${formatFileSize(version.file_size)}</td>
          <td class="px-3 py-2 whitespace-nowrap text-on-surface-variant">${escapeHtml(version.uploaded_by_name || "—")}</td>
          <td class="px-3 py-2 whitespace-nowrap text-on-surface-variant">${formatDateTime(version.uploaded_at)}</td>
          <td class="px-3 py-2 text-center whitespace-nowrap">
            <button class="h-7 px-2 rounded bg-surface-container text-on-surface hover:bg-surface-container-high font-label-sm text-label-sm inline-flex items-center gap-1" type="button" data-version-action="download" data-version-id="${escapeHtml(version.id)}"><span class="material-symbols-outlined text-[15px]">download</span>Tải</button>
            ${isDocx ? `<button class="ml-1 h-7 px-2 rounded bg-surface-container text-on-surface hover:bg-surface-container-high font-label-sm text-label-sm inline-flex items-center gap-1" type="button" data-version-action="view" data-version-id="${escapeHtml(version.id)}"><span class="material-symbols-outlined text-[15px]">visibility</span>Xem</button>` : ""}
          </td>
        </tr>`;
    })
    .join("");

  return `
    <section class="flex flex-col gap-space-sm">
      <div class="flex items-center justify-between gap-space-sm">
        <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Lịch sử phiên bản file</h4>
        <span class="font-label-sm text-label-sm text-on-surface-variant">${versions.length} phiên bản được lưu</span>
      </div>
      <div class="overflow-x-auto rounded-lg border border-surface-variant">
        <table class="w-full min-w-[760px] text-left font-body-sm text-body-sm">
          <thead class="bg-surface-container-low text-on-surface-variant">
            <tr>
              <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Phiên bản</th>
              <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Tên file</th>
              <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Kích thước</th>
              <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Người lưu</th>
              <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Thời gian</th>
              <th class="px-3 py-2 font-label-sm text-label-sm uppercase text-center">Thao tác</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-surface-variant">${rows}</tbody>
        </table>
      </div>
    </section>`;
};

const renderDetailFileTab = () => {
  const official = state.detailSigning?.official_file || null;
  const file = state.detailFile;
  const displayFile = official || file;
  const canEditFile = Boolean(state.detailPermissions?.canEdit) && !official;
  const approvalNotice = renderApprovalNotice();
  const latestSubmission = state.detailSubmissions[0] || null;
  const submittedVersionId =
    state.detailApproval?.version_id || latestSubmission?.version_id;
  const submittedVersion = (state.detailVersions || []).find(
    (version) => Number(version.id) === Number(submittedVersionId),
  );
  const uploadControl = canEditFile
    ? `
      <div class="rounded-lg border border-dashed border-outline-variant bg-surface-container-low p-space-md flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
        <div>
          <p class="font-label-md text-label-md font-semibold text-on-surface">${file ? "Cập nhật / thay thế file hợp đồng" : "Upload file hợp đồng"}</p>
          <p class="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">Chấp nhận DOCX hoặc PDF, tối đa 15MB. File được lưu và liên kết theo mã hợp đồng.</p>
        </div>
        <button class="h-9 px-space-md rounded bg-primary text-on-primary hover:opacity-90 font-label-md text-label-md shrink-0" id="btnPickContractFile" type="button">Chọn file</button>
        <input class="hidden" type="file" id="contractFileUploadInput" accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf" />
      </div>`
    : "";

  if (!displayFile) {
    return `
      <div class="flex flex-col gap-space-md">
        <div class="rounded-lg border border-surface-variant p-space-lg text-center">
          <span class="material-symbols-outlined text-[34px] text-outline">description</span>
          <p class="mt-2 font-body-sm text-body-sm text-on-surface-variant">Hợp đồng này chưa có file DOCX/PDF đính kèm.</p>
          <p class="mt-1 font-body-sm text-body-sm text-on-surface-variant">Bạn có thể tự động soạn hợp đồng chi tiết từ thông tin nhân viên &amp; hợp đồng để xuất ra ngoài:</p>
          <div class="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button class="h-9 px-space-md rounded bg-primary text-on-primary hover:opacity-90 font-label-md text-label-md inline-flex items-center gap-1.5 disabled:opacity-50" type="button" data-detail-file-action="preview-generated"><span class="material-symbols-outlined text-[18px]">visibility</span>Xem file</button>
            <button class="h-9 px-space-md rounded border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 font-label-md text-label-md inline-flex items-center gap-1.5 disabled:opacity-50" type="button" data-detail-file-action="export-docx"><span class="material-symbols-outlined text-[18px]">description</span>Xuất hợp đồng Word (.docx)</button>
            <button class="h-9 px-space-md rounded border border-surface-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low font-label-md text-label-md inline-flex items-center gap-1.5 disabled:opacity-50" type="button" data-detail-file-action="export-pdf"><span class="material-symbols-outlined text-[18px]">picture_as_pdf</span>Xuất hợp đồng PDF</button>
          </div>
        </div>
        ${approvalNotice}
        ${uploadControl}
        ${renderVersionList(submittedVersionId)}
      </div>
    `;
  }

  const isPdf =
    Boolean(official) ||
    /\.pdf$/i.test(displayFile.file_name || "") ||
    displayFile.mime_type === "application/pdf";
  const viewer = state.detailViewer;
  const viewerStage = viewer.loading
    ? `<div class="flex h-full items-center justify-center gap-2 text-on-surface-variant font-body-sm text-body-sm"><span class="material-symbols-outlined animate-spin text-[20px]">progress_activity</span>Đang tải trình xem tài liệu...</div>`
    : viewer.error
      ? `<div class="flex h-full flex-col items-center justify-center gap-2 p-space-md text-center"><span class="material-symbols-outlined text-[30px] text-outline">error</span><p class="font-body-sm text-body-sm text-error">${escapeHtml(viewer.error)}</p><button class="h-9 px-space-md rounded bg-primary text-on-primary font-label-md text-label-md" type="button" data-viewer-action="reload">Thử lại</button></div>`
      : isPdf
        ? `<iframe class="w-full h-full border-0 bg-white" title="Xem file hợp đồng" src="${escapeHtml(viewer.url || "")}#page=${viewer.page}&zoom=${Math.round(viewer.scale * 100)}"></iframe>`
        : `<div id="contractOnlyOfficeViewer" class="w-full h-full overflow-y-auto"></div>`;

  const viewerControls = `
    <div class="flex flex-wrap items-center gap-2 px-space-md py-space-sm border-b border-surface-variant bg-surface-container-low/60">
      <button class="w-8 h-8 rounded hover:bg-surface-container text-on-surface flex items-center justify-center" title="Phóng to" type="button" data-viewer-action="zoomIn"><span class="material-symbols-outlined text-[18px]">zoom_in</span></button>
      <button class="w-8 h-8 rounded hover:bg-surface-container text-on-surface flex items-center justify-center" title="Thu nhỏ" type="button" data-viewer-action="zoomOut"><span class="material-symbols-outlined text-[18px]">zoom_out</span></button>
      <span class="font-label-sm text-label-sm text-on-surface-variant" data-viewer-scale>${Math.round(viewer.scale * 100)}%</span>
      <span class="w-px h-5 bg-surface-variant mx-1"></span>
      <button class="w-8 h-8 rounded hover:bg-surface-container text-on-surface flex items-center justify-center" title="Trang trước" type="button" data-viewer-action="prevPage"><span class="material-symbols-outlined text-[18px]">chevron_left</span></button>
      <span class="font-label-sm text-label-sm text-on-surface-variant" data-viewer-page>${isPdf ? `Trang ${viewer.page} / ${viewer.pages}` : `Trang ${viewer.page}`}</span>
      <button class="w-8 h-8 rounded hover:bg-surface-container text-on-surface flex items-center justify-center" title="Trang sau" type="button" data-viewer-action="nextPage"><span class="material-symbols-outlined text-[18px]">chevron_right</span></button>
      <div class="flex-1"></div>
      ${canEditFile ? `<button class="h-8 px-space-sm rounded bg-primary text-on-primary hover:opacity-90 font-label-sm text-label-sm inline-flex items-center gap-1" type="button" data-viewer-action="edit"><span class="material-symbols-outlined text-[16px]">edit</span>Chỉnh sửa</button>` : ""}
      <button class="h-8 px-space-sm rounded bg-surface-container text-on-surface hover:bg-surface-container-high font-label-sm text-label-sm inline-flex items-center gap-1" type="button" data-detail-file-action="download"><span class="material-symbols-outlined text-[16px]">download</span>Tải file</button>
      <button class="h-8 px-space-sm rounded border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 font-label-sm text-label-sm inline-flex items-center gap-1 disabled:opacity-50" type="button" data-detail-file-action="export-docx"><span class="material-symbols-outlined text-[16px]">description</span>Xuất HĐ (.docx)</button>
      <button class="h-8 px-space-sm rounded border border-surface-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low font-label-sm text-label-sm inline-flex items-center gap-1 disabled:opacity-50" type="button" data-detail-file-action="export-pdf"><span class="material-symbols-outlined text-[16px]">picture_as_pdf</span>Xuất HĐ (.pdf)</button>
    </div>`;

  const renewalInfo = state.detailRenewalInfo || null;
  const renewalCard = renewalInfo
    ? `<section class="rounded-lg border ${renewalInfo.is_conditional_renewal ? "border-amber-400 bg-amber-50/70" : "border-primary/30 bg-primary-fixed/15"} p-space-md">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Thông tin đánh giá tái ký (${escapeHtml(renewalInfo.case_code || `#${renewalInfo.case_id}`)})</h4>
          <div class="flex flex-wrap items-center gap-1.5">
            ${renewalInfo.is_conditional_renewal ? `<span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-label-sm font-semibold bg-amber-200 text-amber-900">Tái ký có điều kiện</span>` : ""}
            <span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-label-sm font-semibold bg-emerald-100 text-emerald-800">${escapeHtml(renewalInfo.manager_recommendation || "Tiếp tục tái ký")}</span>
          </div>
        </div>
        <div class="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 font-body-sm text-body-sm">
          <div>Điểm đánh giá Trưởng phòng: <strong class="text-primary">${renewalInfo.total_score !== null && renewalInfo.total_score !== undefined ? Number(renewalInfo.total_score).toFixed(2) : "—"} / 5.00</strong>${renewalInfo.rating_grade ? ` • ${escapeHtml(renewalInfo.rating_grade)}` : ""}</div>
          <div>Thời điểm đánh giá: <strong>${escapeHtml(renewalInfo.manager_evaluated_at || "—")}</strong></div>
        </div>
        ${renewalInfo.general_comment ? `<p class="mt-2 font-body-sm text-body-sm text-on-surface"><span class="font-semibold">Nhận xét Trưởng phòng:</span> ${escapeHtml(renewalInfo.general_comment)}</p>` : ""}
        ${renewalInfo.conditional_goals ? `<div class="mt-2 rounded border border-amber-400 bg-white/80 px-3 py-2 font-body-sm text-body-sm text-amber-950"><strong>Điều kiện / Mục tiêu KPI tái ký:</strong> ${escapeHtml(renewalInfo.conditional_goals)}</div>` : ""}
        ${renewalInfo.employee_feedback ? `<p class="mt-2 font-label-sm text-label-sm text-emerald-800">Phản hồi Nhân viên: <strong>${escapeHtml(renewalInfo.employee_feedback.label || renewalInfo.employee_feedback.status)}</strong>${renewalInfo.employee_feedback.note ? ` — ${escapeHtml(renewalInfo.employee_feedback.note)}` : ""}</p>` : ""}
      </section>`
    : "";

  return `
    <div class="flex flex-col gap-space-md">
      ${approvalNotice}
      ${renewalCard}
      <section class="rounded-lg border border-surface-variant overflow-hidden">
        <div class="px-space-md py-space-sm bg-surface-container-low flex items-center justify-between gap-space-sm">
          <div class="min-w-0">
            <h4 class="font-label-lg text-label-lg font-bold text-on-surface">${official ? "Bản hợp đồng chính thức đã ký" : "Xem nội dung hợp đồng"}</h4>
            <p class="font-body-sm text-body-sm text-on-surface-variant truncate">${escapeHtml(displayFile.file_name || "—")} • ${formatFileSize(displayFile.file_size)} • ${official ? `Ký lúc ${formatDateTime(official.signed_at)}` : `Cập nhật ${formatDateTime(displayFile.uploaded_at)}`}</p>
            ${submittedVersionId ? `<p class="mt-0.5 font-label-sm text-label-sm text-blue-700">Phiên bản đã gửi duyệt: v${escapeHtml(submittedVersion?.version_no || "—")} (#${escapeHtml(submittedVersionId)})</p>` : ""}
          </div>
          <span class="inline-flex items-center rounded ${official ? "bg-emerald-100 text-emerald-800" : "bg-primary-fixed text-on-primary-fixed"} px-2 py-0.5 font-label-sm text-label-sm font-bold uppercase shrink-0">${official ? "PDF ĐÃ KÝ" : escapeHtml(displayFile.file_ext || "file")}</span>
        </div>
        ${viewerControls}
        <div class="relative h-[65vh] min-h-[420px] bg-surface-container-low" id="contractDocumentStage">${viewerStage}</div>
      </section>
      ${uploadControl}
      ${renderVersionList(submittedVersionId)}
    </div>
  `;
};

const parseTimelineTime = (value) => {
  const text = String(value || "");
  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]} ${iso[4]}:${iso[5]}`;
  const parts = text.split(" ");
  const date = parts[0] || "";
  const [day, month, year] = date.split("/");
  if (day && month && year) return `${year}-${month}-${day} ${parts[1] || ""}`;
  return text;
};

const renderApprovalTimeline = () => {
  const events = [];

  (state.detailSubmissions || []).forEach((submission) => {
    events.push({
      time: submission.submitted_at,
      title: `HR gửi duyệt vòng ${submission.approval_round || "—"}`,
      actor: submission.submitted_by_name,
      dot: "bg-blue-500",
      detail: submission.note || "",
    });

    if (
      submission.status === "REJECTED" ||
      submission.status === "APPROVED"
    ) {
      const rejected = submission.status === "REJECTED";
      events.push({
        time: rejected ? submission.rejected_at : submission.approved_at,
        title: rejected ? "Giám đốc từ chối" : "Giám đốc phê duyệt",
        actor: submission.approver_name,
        dot: rejected ? "bg-red-500" : "bg-emerald-500",
        detail: rejected
          ? [
              submission.rejection_reason
                ? `Lý do: ${submission.rejection_reason}`
                : "",
              submission.revision_request
                ? `Yêu cầu: ${submission.revision_request}`
                : "",
            ]
              .filter(Boolean)
              .join(" • ")
          : "Hợp đồng đã được phê duyệt",
      });
    }
  });

  (state.detailHistory || []).forEach((item) => {
    const meta = APPROVAL_ACTION_META[item.action] || {
      label: item.action || "Cập nhật",
      dot: "bg-outline",
    };
    events.push({
      time: item.created_at,
      title: meta.label,
      actor: item.actor_name,
      dot: meta.dot,
      detail: item.note || "",
    });
  });

  if (!events.length) return "";

  events.sort((a, b) =>
    parseTimelineTime(b.time).localeCompare(parseTimelineTime(a.time)),
  );

  return `
    <section class="flex flex-col gap-space-sm">
      <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Tiến trình xử lý</h4>
      <div class="rounded-lg border border-surface-variant p-space-md">
        <ol class="relative ml-2 border-l border-surface-variant space-y-space-md">
          ${events
            .map(
              (event) => `
            <li class="ml-space-md relative">
              <span class="absolute -left-[25px] top-1 w-2.5 h-2.5 rounded-full ${event.dot}"></span>
              <p class="font-label-md text-label-md font-semibold text-on-surface">${escapeHtml(event.title)}</p>
              <p class="font-body-sm text-body-sm text-on-surface-variant">${formatDateTime(event.time)} • ${escapeHtml(event.actor || "Hệ thống")}</p>
              ${event.detail ? `<p class="mt-0.5 font-body-sm text-body-sm text-on-surface-variant whitespace-pre-line">${escapeHtml(event.detail)}</p>` : ""}
            </li>`,
            )
            .join("")}
        </ol>
      </div>
    </section>`;
};

const renderDetailHistoryTab = () => {
  const isRework = Boolean(state.detailApproval?.reworkRequired);
  const canSendEmployee = Boolean(state.detailPermissions?.canSendToEmployee);
  const submitControl = canSendEmployee
    ? `
      <section class="rounded-lg border border-amber-200 bg-amber-50/40 p-space-md flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
        <div>
          <p class="font-label-md text-label-md font-semibold text-on-surface">Gửi hợp đồng cho nhân viên xem xét &amp; ký</p>
          <p class="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">Nhân viên sẽ kiểm tra file hợp đồng và ký Bên B (hoặc gửi yêu cầu bổ sung cho HR) trước khi trình Giám đốc duyệt.</p>
        </div>
        <button class="h-9 px-space-md rounded bg-amber-600 text-white hover:bg-amber-700 font-label-md text-label-md inline-flex items-center gap-1.5 shrink-0" id="btnSendContractToEmployee" type="button">
          <span class="material-symbols-outlined text-[18px]">forward_to_inbox</span>
          Gửi nhân viên ký
        </button>
      </section>`
    : state.detailPermissions?.canSubmit
      ? `
      <section class="rounded-lg border border-teal-200 bg-teal-50/40 p-space-md flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
        <div>
          <p class="font-label-md text-label-md font-semibold text-on-surface">${isRework ? "Gửi lại hợp đồng cho Giám đốc phê duyệt" : "Gửi hợp đồng cho Giám đốc phê duyệt"}</p>
          <p class="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">Nhân viên đã ký xác nhận Bên B. Bấm gửi để thông báo cho Giám đốc xem xét phê duyệt và ký Bên A.</p>
        </div>
        <button class="h-9 px-space-md rounded bg-primary text-on-primary hover:opacity-90 font-label-md text-label-md inline-flex items-center gap-1.5 shrink-0" id="btnSubmitContractApproval" type="button">
          <span class="material-symbols-outlined text-[18px]">send</span>
          ${isRework ? "Gửi duyệt lại" : "Gửi Giám đốc duyệt"}
        </button>
      </section>`
      : state.detailApproval?.state === "PENDING_EMPLOYEE_SIGN"
        ? `
      <section class="rounded-lg border border-amber-300/60 bg-amber-50/40 p-space-md flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
        <div>
          <p class="font-label-md text-label-md font-semibold text-amber-800">Đang chờ nhân viên ký xác nhận</p>
          <p class="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">Hợp đồng đã gửi sang tài khoản nhân viên. Chỉ sau khi nhân viên ký xác nhận Bên B, HR mới có thể trình Giám đốc phê duyệt.</p>
        </div>
        <button class="h-9 px-space-md rounded bg-surface-container-high text-on-surface-variant font-label-md text-label-md inline-flex items-center gap-1.5 shrink-0 opacity-60 cursor-not-allowed" type="button" disabled title="Nhân viên chưa ký xác nhận hợp đồng">
          <span class="material-symbols-outlined text-[18px]">lock</span>
          Trình Giám đốc
        </button>
      </section>`
      : state.detailPermissions?.canEdit
        ? `
      <div class="rounded-lg border border-surface-variant bg-surface-container-low p-space-md font-body-sm text-body-sm text-on-surface-variant">
        ${escapeHtml(
          ["DRAFT", "EMPLOYEE_REVISION_REQUESTED", "REJECTED"].includes(state.detailApproval?.state || "DRAFT")
            ? state.detailPermissions?.sendToEmployeeBlockReason || state.detailPermissions?.submitBlockReason || "Hợp đồng chưa đủ điều kiện gửi nhân viên ký"
            : state.detailPermissions?.submitBlockReason || state.detailPermissions?.sendToEmployeeBlockReason || "Hợp đồng chưa đủ điều kiện gửi duyệt",
        )}
      </div>`
        : "";

  const submissionRows = (state.detailSubmissions || [])
    .map((item) => {
      const meta = SUBMISSION_STATUS_META[item.status] || {
        label: item.status || "—",
        badge: "bg-surface-container-high text-on-surface-variant",
      };
      const details = [
        item.note ? `Ghi chú: ${item.note}` : "",
        item.previous_rejection_reason ? `Lý do lần trước: ${item.previous_rejection_reason}` : "",
        item.rejection_reason ? `Lý do: ${item.rejection_reason}` : "",
        item.revision_request ? `Yêu cầu: ${item.revision_request}` : "",
      ]
        .filter(Boolean)
        .join(" • ");

      return `
        <tr>
          <td class="px-3 py-3 whitespace-nowrap text-on-surface-variant">${formatDateTime(item.submitted_at)}</td>
          <td class="px-3 py-3 font-medium text-on-surface">${escapeHtml(item.submitted_by_name || "—")}</td>
          <td class="px-3 py-3 text-center text-on-surface">${escapeHtml(item.approval_round || "—")}</td>
          <td class="px-3 py-3 whitespace-nowrap text-on-surface-variant">${item.version_id ? `#${escapeHtml(item.version_id)}` : "—"}</td>
          <td class="px-3 py-3">
            <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm ${meta.badge}">${escapeHtml(meta.label)}</span>
          </td>
          <td class="px-3 py-3 text-on-surface-variant whitespace-pre-line">${escapeHtml(details || "—")}</td>
        </tr>
      `;
    })
    .join("");

  const rows = (state.detailHistory || [])
    .map((item) => {
      const meta = APPROVAL_ACTION_META[item.action] || {
        label: item.action || "Cập nhật",
        badge: "bg-surface-container-high text-on-surface-variant",
        dot: "bg-outline",
      };

      return `
        <tr>
          <td class="px-3 py-3 whitespace-nowrap text-on-surface-variant">${formatDateTime(item.created_at)}</td>
          <td class="px-3 py-3 font-medium text-on-surface">${escapeHtml(item.actor_name || "—")}</td>
          <td class="px-3 py-3">
            <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${meta.badge}">
              <span class="w-1.5 h-1.5 rounded-full ${meta.dot}"></span>
              ${meta.label}
            </span>
          </td>
          <td class="px-3 py-3 text-on-surface-variant whitespace-pre-line">${escapeHtml(item.note || "—")}</td>
        </tr>
      `;
    })
    .join("");

  return `
    <div class="flex flex-col gap-space-md">
      ${submitControl}
      ${renderApprovalTimeline()}
      ${
        submissionRows
          ? `<section class="flex flex-col gap-space-sm">
              <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Lịch sử gửi duyệt</h4>
              <div class="overflow-x-auto rounded-lg border border-surface-variant">
                <table class="w-full min-w-[760px] text-left font-body-sm text-body-sm">
                  <thead class="bg-surface-container-low text-on-surface-variant">
                    <tr>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Ngày gửi</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Người gửi</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase text-center">Vòng</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Phiên bản file</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Trạng thái</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Ghi chú / quyết định</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-surface-variant">${submissionRows}</tbody>
                </table>
              </div>
            </section>`
          : ""
      }
      ${
        rows
          ? `<div class="overflow-x-auto rounded-lg border border-surface-variant">
              <table class="w-full min-w-[680px] text-left font-body-sm text-body-sm">
                <thead class="bg-surface-container-low text-on-surface-variant">
                  <tr>
                    <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Thời gian</th>
                    <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Người thực hiện</th>
                    <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Trạng thái</th>
                    <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Lý do / yêu cầu</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-surface-variant">${rows}</tbody>
              </table>
            </div>`
          : `<div class="rounded-lg border border-surface-variant p-space-lg text-center">
              <span class="material-symbols-outlined text-[34px] text-outline">history</span>
              <p class="mt-2 font-body-sm text-body-sm text-on-surface-variant">Chưa có lịch sử gửi duyệt cho hợp đồng này.</p>
            </div>`
      }
    </div>
  `;
};

const renderDetailSigningTab = () => {
  const signing = state.detailSigning || {};
  const signatures = Array.isArray(signing.signatures) ? signing.signatures : [];
  const official = signing.official_file || null;
  const employeeSigFile = signing.employee_signature || signing.employee_signed_file || null;
  const displaySignedFile = official || employeeSigFile;
  const canSign = Boolean(signing.can_sign || state.detailPermissions?.canSign);
  const canRequestRevision = Boolean(
    signing.can_request_revision || state.detailPermissions?.canRequestSigningRevision,
  );

  const statusNotice = official
    ? `<div class="rounded-lg border border-emerald-300 bg-emerald-50 p-space-md">
        <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm font-semibold bg-emerald-100 text-emerald-800">Đã ký chính thức (Đủ Bên A &amp; Bên B)</span>
        <p class="mt-1 font-body-sm text-body-sm text-emerald-900">Đại diện Công ty (Bên A): ${escapeHtml(official.signer_name || "—")} • ${formatDateTime(official.signed_at)} • Phiên bản v${escapeHtml(official.version_no || "—")}</p>
        ${employeeSigFile ? `<p class="mt-0.5 font-body-sm text-body-sm text-emerald-900">Người lao động (Bên B): ${escapeHtml(employeeSigFile.signer_name || "—")} • ${formatDateTime(employeeSigFile.signed_at)}</p>` : ""}
      </div>`
    : canSign
      ? `<div class="rounded-lg border border-sky-300 bg-sky-50 p-space-md">
          <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm font-semibold bg-sky-100 text-sky-800">Chờ Giám đốc ký Bên A</span>
          <p class="mt-1 font-body-sm text-body-sm text-sky-900">Hợp đồng phiên bản v${escapeHtml(signing.approved_version_no || "—")}${signing.approved_version_id ? ` (#${escapeHtml(signing.approved_version_id)})` : ""} đang chờ Giám đốc phê duyệt &amp; ký Bên A trong 1 bước.</p>
          ${employeeSigFile ? `<p class="mt-0.5 font-body-sm text-body-sm text-sky-900">Người lao động (Bên B) đã ký xác nhận lúc ${formatDateTime(employeeSigFile.signed_at)}. Bản PDF bên dưới đã bao gồm chữ ký của nhân viên; Giám đốc chỉ cần đặt chữ ký Bên A.</p>` : ""}
          ${canRequestRevision ? '<p class="mt-0.5 font-body-sm text-body-sm text-sky-900">Nếu cần chỉnh sửa nội dung, hãy dùng nút yêu cầu chỉnh sửa để trả lại cho HR.</p>' : ""}
        </div>`
      : employeeSigFile
        ? `<div class="rounded-lg border border-teal-300 bg-teal-50 p-space-md">
            <span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm font-semibold bg-teal-100 text-teal-800">Nhân viên đã ký Bên B</span>
            <p class="mt-1 font-body-sm text-body-sm text-teal-900">Người ký: ${escapeHtml(employeeSigFile.signer_name || "—")} • ${formatDateTime(employeeSigFile.signed_at)} • Phiên bản v${escapeHtml(employeeSigFile.version_no || "—")}.</p>
          </div>`
        : "";

  const ov = state.detailOfficialViewer || {};
  const officialStage = ov.loading
    ? `<div class="flex h-full items-center justify-center gap-2 text-on-surface-variant font-body-sm text-body-sm"><span class="material-symbols-outlined animate-spin text-[20px]">progress_activity</span>Đang tải bản hợp đồng PDF...</div>`
    : ov.error
      ? `<div class="flex h-full flex-col items-center justify-center gap-2 p-space-md text-center"><span class="material-symbols-outlined text-[30px] text-outline">error</span><p class="font-body-sm text-body-sm text-error">${escapeHtml(ov.error)}</p><button class="h-9 px-space-md rounded bg-primary text-on-primary font-label-md text-label-md" type="button" data-signing-action="reload-official">Thử lại</button></div>`
      : ov.url
        ? `<iframe class="w-full h-full border-0 bg-white" title="Bản hợp đồng PDF đã ký" src="${escapeHtml(ov.url)}#view=FitH"></iframe>`
        : `<div class="flex h-full items-center justify-center gap-2 text-on-surface-variant font-body-sm text-body-sm"><span class="material-symbols-outlined animate-spin text-[20px]">progress_activity</span>Đang chuẩn bị bản xem trước PDF...</div>`;

  const officialSection = displaySignedFile
    ? `<section class="rounded-lg border border-surface-variant overflow-hidden">
        <div class="px-space-md py-space-sm bg-surface-container-low border-b border-surface-variant flex flex-wrap items-center justify-between gap-space-sm">
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h4 class="font-label-lg text-label-lg font-bold text-on-surface">${official ? "Bản hợp đồng chính thức" : "Bản hợp đồng nhân viên đã ký (Bên B)"}</h4>
              <span class="inline-flex items-center rounded-full ${official ? "bg-emerald-100 text-emerald-800" : "bg-teal-100 text-teal-800"} px-2 py-0.5 font-label-sm text-label-sm font-semibold">${official ? "PDF đầy đủ 2 bên" : "PDF chữ ký Bên B"}</span>
            </div>
            <p class="font-body-sm text-body-sm text-on-surface-variant truncate">${escapeHtml(displaySignedFile.file_name || "—")} • ${escapeHtml(displaySignedFile.mime_type || "application/pdf")} • Ký lúc ${formatDateTime(displaySignedFile.signed_at)}</p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            ${
              ov.url
                ? `<button class="h-9 px-space-sm rounded border border-surface-variant bg-white text-on-surface hover:bg-surface-container font-label-md text-label-md inline-flex items-center gap-1" type="button" data-signing-action="open-official">
                    <span class="material-symbols-outlined text-[18px]">open_in_new</span>
                    Mở tab mới
                  </button>`
                : ""
            }
            <button class="h-9 px-space-md rounded bg-primary text-on-primary hover:opacity-90 font-label-md text-label-md inline-flex items-center gap-1.5" type="button" data-signing-action="download-official">
              <span class="material-symbols-outlined text-[18px]">download</span>
              ${official ? "Tải bản chính thức" : "Tải bản NV đã ký"}
            </button>
          </div>
        </div>
        <div class="relative h-[68vh] min-h-[460px] bg-surface-container-low" id="contractOfficialPdfStage">${officialStage}</div>
      </section>`
    : `<div class="rounded-lg border border-dashed border-outline-variant bg-surface-container-low p-space-lg text-center">
        <span class="material-symbols-outlined text-[34px] text-outline">draw</span>
        <p class="mt-2 font-body-sm text-body-sm text-on-surface-variant">Hợp đồng chưa có chữ ký điện tử nội bộ nào được ghi nhận.</p>
      </div>`;

  const ROLE_LABELS_VI = {
    DIRECTOR: "Giám đốc",
    EMPLOYEE: "Nhân viên",
    HR_ADMIN: "Quản trị nhân sự (HR)",
    SUPER_ADMIN: "Quản trị hệ thống",
    MANAGER: "Quản lý phòng ban",
  };
  const METHOD_LABELS_VI = {
    DRAWN_SIGNATURE: "Ký điện tử (Chữ ký tay)",
    ELECTRONIC_SIGNATURE: "Ký điện tử",
    RENEWAL_ARCHIVE: "Hồ sơ tái ký",
    UPLOADED: "Tải lên bản ký",
  };
  const RESULT_LABELS_VI = {
    SUCCESS: "Thành công",
    SIGNED: "Đã ký",
    FAILED: "Thất bại",
    REJECTED: "Từ chối",
  };

  const signatureRows = signatures
    .map((item) => {
      const roleKey = String(item.signer_role || "").toUpperCase();
      const methodKey = String(item.signature_method || "").toUpperCase();
      const resultKey = String(item.result || "").toUpperCase();
      const isOk = resultKey === "SUCCESS" || resultKey === "SIGNED";
      return `
        <tr>
          <td class="px-3 py-3 whitespace-nowrap text-on-surface-variant">${formatDateTime(item.signed_at)}</td>
          <td class="px-3 py-3 font-medium text-on-surface">${escapeHtml(item.signer_name || "—")}</td>
          <td class="px-3 py-3 text-on-surface-variant">${escapeHtml(ROLE_LABELS_VI[roleKey] || item.signer_role || "—")}</td>
          <td class="px-3 py-3 text-center text-on-surface">${item.version_no ? `v${escapeHtml(item.version_no)}` : "—"}</td>
          <td class="px-3 py-3 text-on-surface-variant">${escapeHtml(METHOD_LABELS_VI[methodKey] || item.signature_method || "—")}</td>
          <td class="px-3 py-3"><span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm ${isOk ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}">${escapeHtml(RESULT_LABELS_VI[resultKey] || item.result || "—")}</span></td>
          <td class="px-3 py-3 text-on-surface-variant whitespace-pre-line">${escapeHtml(item.transaction_ref || "—")}</td>
        </tr>`;
    })
    .join("");

  return `
    <div class="flex flex-col gap-space-md">
      ${statusNotice}
      ${officialSection}
      ${
        signatureRows
          ? `<section class="flex flex-col gap-space-sm">
              <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Lịch sử ký hợp đồng</h4>
              <div class="overflow-x-auto rounded-lg border border-surface-variant">
                <table class="w-full min-w-[860px] text-left font-body-sm text-body-sm">
                  <thead class="bg-surface-container-low text-on-surface-variant">
                    <tr>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Thời gian ký</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Người ký</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Vai trò</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase text-center">Phiên bản</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Phương thức</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Kết quả</th>
                      <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Mã tham chiếu</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-surface-variant">${signatureRows}</tbody>
                </table>
              </div>
            </section>`
          : ""
      }
    </div>
  `;
};

const renderContractDetail = () => {
  const contract = state.detailContract;

  setText("#contractDetailCode", contract?.contract_code || "—");
  setText("#contractDetailTitle", contract?.full_name || "Chi tiết hợp đồng");
  setText(
    "#contractDetailSubtitle",
    contract
      ? `${contractTypeLabel(contract.contract_type)} • ${contract.department_name || "Chưa xác định phòng ban"}`
      : "",
  );

  const statusElement = document.getElementById("contractDetailStatus");
  if (statusElement) {
    const isTerminated = String(contract?.status || "").toUpperCase() === "TERMINATED";
    const displayState = getApprovalDisplayState(state.detailApproval);
    const status = contract
      ? isTerminated
        ? STATUS_BADGES.TERMINATED
        : STATUS_BADGES[displayState] ||
          STATUS_BADGES[contract.status] ||
          STATUS_BADGES.TERMINATED
      : null;
    const approvalMeta =
      APPROVAL_STATE_META[displayState] || APPROVAL_STATE_META.DRAFT;
    const leavingBadgeHtml =
      !isTerminated && contract?.is_leaving_soon && contract?.leaving_soon
        ? `<span class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-label-sm text-label-sm font-bold bg-red-600 text-white">
             <span class="w-1.5 h-1.5 rounded-full bg-white animate-pulse"></span>
             Sắp nghỉ việc · ${escapeHtml(contract.leaving_soon.label)}
           </span>`
        : "";
    const approvalBadgeHtml = isTerminated
      ? ""
      : `<span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm font-semibold ${approvalMeta.badge}">${approvalMeta.label}</span>`;
    statusElement.innerHTML = status
      ? `${leavingBadgeHtml}
        <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${status.badge}">
          <span class="w-1.5 h-1.5 rounded-full ${status.dot}"></span>
          ${status.label}
        </span>
        ${approvalBadgeHtml}`
      : "";
  }

  const leavingBanner = document.getElementById("contractDetailLeavingBanner");
  if (leavingBanner) {
    const leaving = contract?.is_leaving_soon ? contract.leaving_soon : null;
    if (leaving && !state.detailLoading && !state.detailError) {
      const endDateStr = contract.end_date || leaving.end_date || "";
      const cd = computeContractCountdown(endDateStr);
      const pad2 = (n) => String(Math.max(0, Math.floor(n))).padStart(2, "0");
      const hasOfficialPdf = Boolean(
        state.detailSigning?.official_file || state.detailSigning?.employee_signature,
      );
      const targetViewTab = hasOfficialPdf ? "signing" : "file";
      const showQuickViewBtn =
        state.detailTab !== targetViewTab &&
        (hasOfficialPdf || Boolean(state.detailFile));

      leavingBanner.className = "px-space-lg pt-space-md";
      leavingBanner.innerHTML = `
        <div class="rounded-xl border-2 border-red-500/80 bg-gradient-to-r from-red-50 via-rose-50 to-red-50 p-4 shadow-sm">
          <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-bold text-white shadow-xs">
                  <span class="material-symbols-outlined text-[15px]">person_off</span>
                  <span>NHÂN VIÊN SẮP NGHỈ VIỆC</span>
                </span>
                <span class="inline-flex items-center rounded-full bg-red-100 border border-red-300 px-2.5 py-0.5 text-xs font-semibold text-red-800">
                  ${escapeHtml(leaving.label)}
                </span>
                ${
                  leaving.case_code
                    ? `<span class="text-xs font-mono text-red-700/80">Hồ sơ: ${escapeHtml(leaving.case_code)}</span>`
                    : ""
                }
              </div>
              <p class="mt-2 text-sm text-red-950 font-medium">
                Hợp đồng <strong class="font-mono">${escapeHtml(contract.contract_code || "—")}</strong> của <strong>${escapeHtml(contract.full_name || "nhân viên")}</strong> sẽ kết thúc vào ngày <strong>${endDateStr ? formatDate(endDateStr) : "—"}</strong> (23:59:59).
              </p>
              ${
                leaving.reason
                  ? `<p class="mt-1 text-xs text-red-900/90 whitespace-pre-line"><span class="font-semibold">Lý do:</span> ${escapeHtml(leaving.reason)}</p>`
                  : ""
              }
              ${
                showQuickViewBtn
                  ? `<div class="mt-2.5">
                       <button type="button" class="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-red-600 text-white hover:bg-red-700 text-xs font-semibold transition-colors shadow-xs" data-leaving-view-tab="${targetViewTab}">
                         <span class="material-symbols-outlined text-[16px]">description</span>
                         <span>Xem bản hợp đồng</span>
                       </button>
                     </div>`
                  : ""
              }
            </div>
            <div class="shrink-0 rounded-xl bg-white/95 border border-red-200 px-4 py-3 shadow-xs" data-expiry-clock="${escapeHtml(endDateStr)}">
              <div class="flex items-center justify-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-red-700 mb-2">
                <span class="material-symbols-outlined text-[16px]">timer</span>
                <span>Đếm ngược hết hợp đồng</span>
              </div>
              <div class="flex items-center justify-center gap-1.5 ${cd.valid ? "" : "hidden"}" data-cd-boxes>
                <div class="min-w-[54px] rounded-lg bg-red-600 text-white px-2 py-1.5 text-center shadow-xs">
                  <div class="font-mono text-xl font-bold leading-none" data-cd-days>${pad2(cd.days)}</div>
                  <div class="mt-1 text-[10px] font-semibold uppercase tracking-wide text-red-100">Ngày</div>
                </div>
                <span class="font-mono text-lg font-bold text-red-600">:</span>
                <div class="min-w-[48px] rounded-lg bg-red-600 text-white px-2 py-1.5 text-center shadow-xs">
                  <div class="font-mono text-xl font-bold leading-none" data-cd-hours>${pad2(cd.hours)}</div>
                  <div class="mt-1 text-[10px] font-semibold uppercase tracking-wide text-red-100">Giờ</div>
                </div>
                <span class="font-mono text-lg font-bold text-red-600">:</span>
                <div class="min-w-[48px] rounded-lg bg-red-600 text-white px-2 py-1.5 text-center shadow-xs">
                  <div class="font-mono text-xl font-bold leading-none" data-cd-minutes>${pad2(cd.minutes)}</div>
                  <div class="mt-1 text-[10px] font-semibold uppercase tracking-wide text-red-100">Phút</div>
                </div>
                <span class="font-mono text-lg font-bold text-red-600">:</span>
                <div class="min-w-[48px] rounded-lg bg-red-600 text-white px-2 py-1.5 text-center shadow-xs">
                  <div class="font-mono text-xl font-bold leading-none" data-cd-seconds>${pad2(cd.seconds)}</div>
                  <div class="mt-1 text-[10px] font-semibold uppercase tracking-wide text-red-100">Giây</div>
                </div>
              </div>
              <div class="${cd.valid && !cd.expired ? "hidden" : ""} mt-1.5 text-center text-xs font-bold text-red-700" data-cd-expired>
                ${!cd.valid ? "Hợp đồng không có ngày kết thúc cụ thể." : "Hợp đồng đã hết hiệu lực!"}
              </div>
            </div>
          </div>
        </div>
      `;
    } else {
      leavingBanner.className = "hidden px-space-lg pt-space-md";
      leavingBanner.innerHTML = "";
    }
  }

  renderDetailTabs();

  const body = document.getElementById("contractDetailBody");
  if (body) {
    if (state.detailLoading) {
      body.innerHTML = `
        <div class="flex items-center justify-center gap-2 py-10 text-on-surface-variant font-body-sm text-body-sm">
          <span class="material-symbols-outlined animate-spin text-[20px]">progress_activity</span>
          Đang tải chi tiết hợp đồng...
        </div>`;
    } else if (state.detailError) {
      body.innerHTML = `
        <div class="rounded-lg border border-error/30 bg-error-container/30 p-space-md text-center">
          <p class="font-body-sm text-body-sm text-error">${escapeHtml(state.detailError)}</p>
          <button class="mt-3 h-9 px-space-md rounded bg-primary text-on-primary font-label-md text-label-md" type="button" data-detail-retry>Thử lại</button>
        </div>`;
    } else if (!contract) {
      body.innerHTML = "";
    } else if (state.detailTab === "file") {
      body.innerHTML = renderDetailFileTab();
    } else if (state.detailTab === "history") {
      body.innerHTML = renderDetailHistoryTab();
    } else if (state.detailTab === "signing") {
      body.innerHTML = renderDetailSigningTab();
    } else {
      body.innerHTML = renderDetailInfoTab(contract);
    }
  }

  const canAct =
    Boolean(contract) &&
    state.canManage &&
    contract.status !== "TERMINATED" &&
    !Number(contract.is_superseded) &&
    !contract.superseded_at;
  const renewButton = document.getElementById("contractDetailRenew");

  if (renewButton) {
    renewButton.hidden = !canAct;
    renewButton.classList.toggle("hidden", !canAct);
    renewButton.classList.toggle("flex", canAct);
  }

  const canSendEmployee = Boolean(contract && state.detailPermissions?.canSendToEmployee);
  const sendEmployeeBtn = document.getElementById("contractDetailSendToEmployee");
  const sendEmployeeLabel = document.getElementById("contractDetailSendToEmployeeLabel");
  if (sendEmployeeBtn) {
    sendEmployeeBtn.hidden = !canSendEmployee;
    sendEmployeeBtn.classList.toggle("hidden", !canSendEmployee);
    sendEmployeeBtn.classList.toggle("flex", canSendEmployee);
  }
  if (sendEmployeeLabel) {
    sendEmployeeLabel.textContent = state.detailApproval?.reworkRequired
      ? "Gửi lại nhân viên ký"
      : "Gửi nhân viên ký";
  }

  const canSubmit = Boolean(contract && state.detailPermissions?.canSubmit);
  const submitApprovalBtn = document.getElementById("contractDetailSubmitApproval");
  if (submitApprovalBtn) {
    submitApprovalBtn.hidden = !canSubmit;
    submitApprovalBtn.classList.toggle("hidden", !canSubmit);
    submitApprovalBtn.classList.toggle("flex", canSubmit);
  }

  const canReview =
    Boolean(contract) &&
    Boolean(state.detailPermissions?.canApprove) &&
    state.detailApproval?.state === "PENDING_APPROVAL";
  const approveButton = document.getElementById("contractDetailApprove");
  const rejectButton = document.getElementById("contractDetailReject");

  for (const button of [approveButton, rejectButton]) {
    if (!button) continue;
    button.hidden = !canReview;
    button.classList.toggle("hidden", !canReview);
    button.classList.toggle("flex", canReview);
  }

  const canSign = Boolean(
    state.detailSigning?.can_sign || state.detailPermissions?.canSign,
  );
  const canRequestSigningRevision = Boolean(
    state.detailSigning?.can_request_revision ||
      state.detailPermissions?.canRequestSigningRevision,
  );
  const signButton = document.getElementById("contractDetailSign");
  const revisionButton = document.getElementById(
    "contractDetailRequestSigningRevision",
  );

  if (signButton) {
    signButton.hidden = !canSign;
    signButton.classList.toggle("hidden", !canSign);
    signButton.classList.toggle("flex", canSign);
  }
  if (revisionButton) {
    revisionButton.hidden = !canRequestSigningRevision;
    revisionButton.classList.toggle("hidden", !canRequestSigningRevision);
    revisionButton.classList.toggle("flex", canRequestSigningRevision);
  }
  startCountdownTicker();
};

const closeContractDetail = () => {
  state.detailLoadSeq += 1;
  resetContractSignPreview();
  destroyDocumentViewer();
  destroyOfficialPdfViewer();
  state.detailContract = null;
  state.detailFile = null;
  state.detailHistory = [];
  state.detailSubmissions = [];
  state.detailVersions = [];
  state.detailApproval = null;
  state.detailPermissions = null;
  state.detailSigning = null;
  state.detailRenewalInfo = null;
  state.detailError = "";
  state.detailLoading = false;
  state.detailEditingInfo = false;
  const leavingBanner = document.getElementById("contractDetailLeavingBanner");
  if (leavingBanner) {
    leavingBanner.className = "hidden px-space-lg pt-space-md";
    leavingBanner.innerHTML = "";
  }
  closeModal("modal-contract-detail");
};

const openContractDetail = async (contractId, tab = "info") => {
  const numericId = Number(contractId);
  if (!Number.isInteger(numericId) || numericId <= 0) return;

  state.detailTab = ["info", "file", "history", "signing"].includes(tab) ? tab : "info";
  state.detailEditingInfo = false;
  destroyDocumentViewer();
  destroyOfficialPdfViewer();
  state.detailRequestedContractId = numericId;
  state.detailContract = null;
  state.detailFile = null;
  state.detailHistory = [];
  state.detailSubmissions = [];
  state.detailVersions = [];
  state.detailApproval = null;
  state.detailPermissions = null;
  state.detailSigning = null;
  state.detailRenewalInfo = null;
  state.detailError = "";
  state.detailLoading = true;
  const sequence = ++state.detailLoadSeq;

  renderContractDetail();
  openModal("modal-contract-detail");

  const fetchDetail = async () => {
    try {
      return await api.get(`/contracts/${numericId}`);
    } catch (err) {
      const status = Number(err?.response?.status || 0);
      const isTransient = !err?.response || err?.code === "ECONNABORTED" || [500, 502, 503, 504].includes(status);
      if (!isTransient) throw err;
      await new Promise((r) => setTimeout(r, 700));
      return await api.get(`/contracts/${numericId}`);
    }
  };

  try {
    const response = await fetchDetail();

    if (sequence !== state.detailLoadSeq) return;

    const payload = response.data || {};
    state.detailContract = payload.contract || null;
    state.detailFile = payload.file || null;
    state.detailHistory = Array.isArray(payload.history) ? payload.history : [];
    state.detailSubmissions = Array.isArray(payload.submissions)
      ? payload.submissions
      : [];
    state.detailVersions = Array.isArray(payload.versions) ? payload.versions : [];
    state.detailApproval = payload.approval || null;
    state.detailPermissions = payload.permissions || null;
    state.detailSigning = payload.signing || null;
    state.detailRenewalInfo = payload.renewal_info || null;
    state.detailLoading = false;

    if (!state.detailContract) {
      state.detailError = "Không tìm thấy hợp đồng trong phạm vi được phép.";
    }
  } catch (error) {
    if (sequence !== state.detailLoadSeq) return;
    console.error("[contracts] openContractDetail failed:", error);
    const serverMsg = error?.response?.data?.message;
    const status = error?.response?.status;
    state.detailError =
      serverMsg ||
      (status
        ? `Không thể tải chi tiết hợp đồng (HTTP ${status}). Vui lòng thử lại.`
        : error?.code === "ECONNABORTED"
          ? "Hết thời gian chờ máy chủ khi tải chi tiết hợp đồng. Vui lòng thử lại."
          : "Không thể kết nối máy chủ để tải chi tiết hợp đồng. Vui lòng thử lại.");
    state.detailLoading = false;
  }

  renderContractDetail();

  if (!state.detailError && state.detailTab === "file" && (state.detailFile || state.detailSigning?.official_file)) {
    loadDocumentViewer("view");
  }
  if (!state.detailError && state.detailTab === "signing" && (state.detailSigning?.official_file || state.detailSigning?.employee_signature)) {
    loadOfficialPdfViewer();
  }
};

const refreshContractDetail = (tab = state.detailTab) => {
  const targetId = state.detailContract?.id || state.detailRequestedContractId;
  if (!targetId) return Promise.resolve();
  return openContractDetail(targetId, tab);
};

const destroyOfficialPdfViewer = () => {
  if (state.detailOfficialViewer?.url) {
    window.URL.revokeObjectURL(state.detailOfficialViewer.url);
  }
  state.detailOfficialViewer = {
    contractId: null,
    url: null,
    loading: false,
    error: "",
  };
};

const loadOfficialPdfViewer = async ({ force = false } = {}) => {
  const contractId = state.detailContract?.id;
  const official = state.detailSigning?.official_file || state.detailSigning?.employee_signature;
  if (!contractId || !official) return;

  if (
    !force &&
    state.detailOfficialViewer?.contractId === contractId &&
    state.detailOfficialViewer?.url &&
    !state.detailOfficialViewer?.error
  ) {
    renderContractDetail();
    return;
  }

  destroyOfficialPdfViewer();
  state.detailOfficialViewer = {
    contractId,
    url: null,
    loading: true,
    error: "",
  };
  renderContractDetail();

  try {
    const response = await api.get(`/contracts/${contractId}/official-file`, {
      responseType: "blob",
      params: { _: Date.now() },
    });
    if (state.detailContract?.id !== contractId) return;
    const blob = new Blob([response.data], { type: "application/pdf" });
    const url = window.URL.createObjectURL(blob);
    state.detailOfficialViewer = {
      contractId,
      url,
      loading: false,
      error: "",
    };
    renderContractDetail();
  } catch (error) {
    if (state.detailContract?.id !== contractId) return;
    const body = await readContractApiErrorBody(error);
    state.detailOfficialViewer = {
      contractId,
      url: null,
      loading: false,
      error: body?.message || "Không thể tải file hợp đồng chính thức đã ký.",
    };
    renderContractDetail();
  }
};

const destroyDocumentViewer = () => {
  if (state.detailDocEditor?.destroyEditor) {
    try {
      state.detailDocEditor.destroyEditor();
    } catch {}
  }
  state.detailDocEditor = null;

  if (state.detailViewer.url) {
    window.URL.revokeObjectURL(state.detailViewer.url);
  }

  state.detailViewer = {
    type: null,
    mode: "view",
    url: null,
    page: 1,
    pages: 1,
    scale: 1,
    loading: false,
    error: "",
  };
};

let onlyOfficeScriptPromise = null;
let onlyOfficeScriptUrl = "";

const loadOnlyOfficeScript = (url) => {
  if (!url) {
    return Promise.reject(new Error("ONLYOFFICE chưa được cấu hình"));
  }
  if (window.DocsAPI?.DocEditor) {
    return Promise.resolve();
  }
  if (onlyOfficeScriptPromise && onlyOfficeScriptUrl === url) {
    return onlyOfficeScriptPromise;
  }

  document
    .querySelectorAll("script[data-onlyoffice-api='true']")
    .forEach((element) => element.remove());
  onlyOfficeScriptUrl = url;
  const pending = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.dataset.onlyofficeApi = "true";
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) {
        script.remove();
        reject(error);
        return;
      }
      if (!window.DocsAPI?.DocEditor) {
        script.remove();
        reject(new Error("ONLYOFFICE tải xong nhưng DocsAPI chưa sẵn sàng"));
        return;
      }
      resolve();
    };
    const timeout = setTimeout(() => {
      finish(
        new Error(
          "Không thể tải ONLYOFFICE. Kiểm tra Document Server đang chạy và địa chỉ ONLYOFFICE_PUBLIC_URL.",
        ),
      );
    }, 15000);

    script.onload = () => finish();
    script.onerror = () =>
      finish(
        new Error(
          "Không thể tải ONLYOFFICE. Kiểm tra Document Server đang chạy và địa chỉ ONLYOFFICE_PUBLIC_URL.",
        ),
      );
    document.head.appendChild(script);
  }).finally(() => {
    if (onlyOfficeScriptPromise === pending) onlyOfficeScriptPromise = null;
  });
  onlyOfficeScriptPromise = pending;
  return pending;
};

const initOnlyOfficeEditor = async (config) => {
  const container = document.getElementById("contractOnlyOfficeViewer");
  if (!container) return;

  await loadOnlyOfficeScript(state.detailOnlyOfficeScript);
  if (!window.DocsAPI?.DocEditor) {
    throw new Error("ONLYOFFICE chưa sẵn sàng");
  }

  state.detailDocEditor = new window.DocsAPI.DocEditor(container.id, config);
};

const loadDocumentViewer = async (mode = "view", versionId = null) => {
  const official = state.detailSigning?.official_file || null;
  const file = state.detailFile;
  if ((!file && !official) || !state.detailContract) return;

  destroyDocumentViewer();
  const useOfficialPdf = Boolean(official) && !versionId;
  const isPdf =
    useOfficialPdf ||
    /\.pdf$/i.test(file?.file_name || "") ||
    file?.mime_type === "application/pdf";
  const requestedMode =
    mode === "edit" && state.detailPermissions?.canEdit && !useOfficialPdf ? "edit" : "view";

  state.detailViewer = {
    ...state.detailViewer,
    type: isPdf ? "pdf" : "docx",
    mode: requestedMode,
    loading: true,
    error: "",
  };
  renderContractDetail();

  try {
    if (isPdf) {
      let blob;
      if (useOfficialPdf) {
        const res = await api.get(`/contracts/${state.detailContract.id}/official-file`, {
          responseType: "blob",
          params: { _: Date.now() },
        });
        blob = new Blob([res.data], { type: "application/pdf" });
      } else {
        blob = await fetchContractFileBlob();
        if (blob) blob = new Blob([blob], { type: "application/pdf" });
      }
      if (!blob) return;
      const pages = estimatePdfPages(await blob.arrayBuffer());
      state.detailViewer = {
        ...state.detailViewer,
        url: window.URL.createObjectURL(blob),
        pages,
        loading: false,
      };
      renderContractDetail();
      return;
    }

    try {
      const response = await api.get(
        `/contracts/${state.detailContract.id}/editor-config`,
        {
          params: {
            mode: requestedMode,
            ...(versionId ? { versionId } : {}),
          },
        },
      );
      const payload = response.data || {};
      if (!payload.editorScriptUrl) throw new Error("ONLYOFFICE chưa được cấu hình");
      state.detailOnlyOfficeScript = payload.editorScriptUrl || "";
      state.detailViewer = {
        ...state.detailViewer,
        mode: payload.mode || requestedMode,
        loading: false,
      };
      renderContractDetail();
      await initOnlyOfficeEditor(payload.config);
      return;
    } catch {
      // Fallback to built-in docx-preview viewer when ONLYOFFICE is unavailable
      const blob = await fetchContractFileBlob();
      if (!blob) throw new Error("Không thể tải file hợp đồng.");
      state.detailViewer = {
        ...state.detailViewer,
        mode: "view",
        loading: false,
        error: "",
      };
      renderContractDetail();
      const container = document.getElementById("contractOnlyOfficeViewer");
      if (container) {
        await renderDocxPreviewInHost(container, blob);
      }
    }
  } catch (error) {
    state.detailViewer = {
      ...state.detailViewer,
      loading: false,
      error:
        error.response?.data?.message ||
        error.message ||
        "Không thể mở trình xem tài liệu",
    };
    renderContractDetail();
  }
};

const adjustDocumentViewer = (action) => {
  const viewer = state.detailViewer;

  if (action === "reload") {
    loadDocumentViewer(viewer.mode);
    return;
  }

  if (action === "edit") {
    if (viewer.type === "pdf") {
      showToast("File PDF không hỗ trợ sửa trực tiếp, vui lòng dùng nút Chọn file để thay thế.");
      return;
    }
    openContractDetailDocxEditor();
    return;
  }

  if (action === "zoomIn" || action === "zoomOut") {
    const step = action === "zoomIn" ? 0.1 : -0.1;
    state.detailViewer = {
      ...viewer,
      scale: Math.min(2, Math.max(0.6, Number((viewer.scale + step).toFixed(2)))),
    };
    const scaleLabel = document.querySelector("[data-viewer-scale]");
    if (scaleLabel) {
      scaleLabel.textContent = `${Math.round(state.detailViewer.scale * 100)}%`;
    }
    updateViewerMedia();
    return;
  }

  if (action === "prevPage" || action === "nextPage") {
    const maxPage = viewer.type === "pdf" ? viewer.pages : 999;
    const delta = action === "nextPage" ? 1 : -1;
    state.detailViewer = {
      ...viewer,
      page: Math.min(maxPage, Math.max(1, viewer.page + delta)),
    };
    const pageLabel = document.querySelector("[data-viewer-page]");
    if (pageLabel) {
      pageLabel.textContent =
        viewer.type === "pdf"
          ? `Trang ${state.detailViewer.page} / ${viewer.pages}`
          : `Trang ${state.detailViewer.page}`;
    }
    updateViewerMedia();
  }
};

const updateViewerMedia = () => {
  const viewer = state.detailViewer;

  if (viewer.type === "pdf") {
    const iframe = document.querySelector("#contractDocumentStage iframe");
    if (iframe) {
      iframe.src = `${viewer.url}#page=${viewer.page}&zoom=${Math.round(viewer.scale * 100)}`;
    }
    return;
  }

  const container = document.getElementById("contractOnlyOfficeViewer");
  if (container) container.style.zoom = String(viewer.scale);
  if (viewer.type === "docx") {
    state.detailDocEditor?.gotoPage?.(viewer.page);
  }
};

const fetchContractFileBlob = async () => {
  if (!state.detailContract) return null;
  const response = await api.get(
    `/contracts/${state.detailContract.id}/file`,
    {
      responseType: "blob",
      params: { _: Date.now() },
    },
  );
  return new Blob([response.data]);
};

const downloadBlobFile = (blob, fileName, objectUrl = null) => {
  const url = objectUrl || window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName || "hop-dong.docx";
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (!objectUrl) window.URL.revokeObjectURL(url);
};

const exportGeneratedDetailContract = async (format, button) => {
  if (!state.detailContract?.id) return;
  const normalizedFormat = String(format || "docx").toLowerCase();
  const originalHtml = button ? button.innerHTML : "";
  if (button) {
    button.disabled = true;
    button.textContent = "Đang soạn file...";
  }
  try {
    const response = await api.get(
      `/contracts/${state.detailContract.id}/export`,
      {
        params: { format: normalizedFormat },
        responseType: "blob",
      },
    );
    const disposition = String(response.headers?.["content-disposition"] || "");
    const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
    let fileName = `Hop-dong-${state.detailContract.contract_code || state.detailContract.id}.${normalizedFormat}`;
    if (utf8Match?.[1]) {
      try {
        fileName = decodeURIComponent(utf8Match[1].trim());
      } catch {
        // keep fallback
      }
    } else if (plainMatch?.[1]) {
      fileName = plainMatch[1].trim();
    }
    downloadBlobFile(new Blob([response.data]), fileName);
    showToast(`Đã xuất file hợp đồng (${normalizedFormat.toUpperCase()})`);
  } catch (error) {
    let message =
      error.response?.data?.message ||
      "Không thể soạn và xuất file hợp đồng chi tiết.";
    if (error.response?.data instanceof Blob) {
      try {
        const parsed = JSON.parse(await error.response.data.text());
        if (parsed?.message) message = parsed.message;
      } catch {
        // ignore parse error
      }
    }
    showToast(message);
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = originalHtml;
    }
  }
};

const previewGeneratedDetailContract = async () => {
  if (!state.detailContract?.id) return;
  await openContractPreviewModal({
    contractId: state.detailContract.id,
    contractCode: state.detailContract.contract_code || "",
    subtitle: `${state.detailContract.employee_name || ""} ${state.detailContract.employee_code ? `(${state.detailContract.employee_code})` : ""}`.trim(),
  });
};

const showDetailFileError = (error) => {
  state.detailError =
    error.response?.data?.message ||
    "Không thể xử lý file hợp đồng. Vui lòng thử lại.";
  renderContractDetail();
};

const viewContractDetailFile = async () => {
  state.detailTab = "file";
  renderContractDetail();
  await loadDocumentViewer("view");
};

const downloadContractDetailFile = async () => {
  try {
    const blob = await fetchContractFileBlob();
    if (!blob) return;
    downloadBlobFile(blob, state.detailFile?.file_name || "hop-dong.docx");
  } catch (error) {
    showDetailFileError(error);
  }
};

const handleVersionAction = async (action, versionId) => {
  const version = (state.detailVersions || []).find(
    (item) => String(item.id) === String(versionId),
  );
  if (!version || !state.detailContract) return;

  if (action === "view") {
    await loadDocumentViewer("view", version.id);
    return;
  }

  try {
    const response = await api.get(
      `/contracts/${state.detailContract.id}/versions/${version.id}/file`,
      { responseType: "blob" },
    );
    downloadBlobFile(new Blob([response.data]), version.file_name || "hop-dong.docx");
  } catch (error) {
    showDetailFileError(error);
  }
};

const openContractDetailDocxEditor = async () => {
  const contract = state.detailContract;
  const file = state.detailFile;
  if (!contract || !file || !state.detailPermissions?.canEdit) return;

  const fileName = file.file_name || `${contract.contract_code || "hop-dong"}.docx`;
  if (/\.pdf$/i.test(fileName) || file.mime_type === "application/pdf") {
    showToast("File PDF không hỗ trợ chỉnh sửa trực tiếp. Vui lòng chọn file mới để thay thế.");
    return;
  }

  const editorModal = ensureTemplateEditorModal();
  const status = document.getElementById("templateEditorStatus");
  const title = document.getElementById("templateEditorTitle");
  const container = document.getElementById("contractTemplateOnlyOfficeEditor");
  if (title) title.textContent = `Chỉnh sửa nội dung hợp đồng: ${contract.contract_code || fileName}`;
  if (status) status.textContent = "Đang tải nội dung file DOCX...";
  openModal("modal-template-editor");
  bringTemplateEditorToFront(editorModal);
  destroyTemplateEditor();

  if (!container) return;
  let initialContent = "";
  try {
    const blob = await fetchContractFileBlob();
    if (!blob) throw new Error("Không tải được file hợp đồng hiện tại.");
    const docxFile = new File([blob], fileName, {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const fd = new FormData();
    fd.append("templateFile", docxFile);
    const res = await api.post("/contracts/templates/parse-docx", fd, {
      headers: { "Content-Type": undefined },
    });
    initialContent = res.data?.html || plainTextToEditorHtml(res.data?.text || "");
  } catch (err) {
    if (status) {
      status.textContent = err?.response?.data?.message || err?.message || "Không thể đọc nội dung file DOCX.";
    }
    return;
  }

  renderWordLikeEditor(container, initialContent, {
    saveLabel: "Lưu phiên bản mới",
    saveIcon: "save",
    showPlaceholders: false,
    statusEl: status,
    hintText: "Chỉnh sửa trực tiếp nội dung hợp đồng (mức lương, thời hạn, điều khoản...). Bấm 'Lưu phiên bản mới' để cập nhật phiên bản rồi gửi lại nhân viên ký.",
    onSave: async (htmlContent) => {
      if (status) status.textContent = "Đang tạo file DOCX phiên bản mới...";
      try {
        const res = await api.post(
          "/contracts/templates/build-docx",
          { content: htmlContent },
          { responseType: "blob" },
        );
        const updatedFile = new File([res.data], fileName, {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        const formData = new FormData();
        formData.append("file", updatedFile);
        formData.append("edit_source", "editor");
        await api.post(`/contracts/${contract.id}/file`, formData, {
          headers: { "Content-Type": undefined },
        });
        closeModal("modal-template-editor");
        showToast("Đã lưu phiên bản hợp đồng mới. Bạn có thể bấm Gửi lại nhân viên ký.");
        await refreshContractDetail("file");
        await loadContracts(state.currentUser || getCurrentUser());
      } catch (err) {
        if (status) {
          status.textContent = err?.response?.data?.message || "Không thể lưu phiên bản hợp đồng mới.";
        }
      }
    },
  });
  if (status) status.textContent = "Trình soạn thảo Word tích hợp sẵn sàng.";
};

const saveContractDetailInfo = async (event, { openDocxAfter = false } = {}) => {
  event?.preventDefault?.();
  const contract = state.detailContract;
  if (!contract || !state.detailPermissions?.canEdit) return;

  const errBox = document.getElementById("contractDetailInfoEditError");
  const showEditErr = (msg) => {
    if (!errBox) return;
    if (!msg) {
      errBox.classList.add("hidden");
      errBox.textContent = "";
      return;
    }
    errBox.classList.remove("hidden");
    errBox.textContent = msg;
  };
  showEditErr("");

  const contractType = String(document.getElementById("contractDetailEditType")?.value || "").trim().toUpperCase();
  const startDate = String(document.getElementById("contractDetailEditStartDate")?.value || "").trim();
  const noEndDate = ["INDEFINITE", "FREELANCE"].includes(contractType);
  const endDate = noEndDate ? null : String(document.getElementById("contractDetailEditEndDate")?.value || "").trim() || null;
  const signedSalary = Number(document.getElementById("contractDetailEditSignedSalary")?.value ?? 0);
  const insuranceSalary = Number(document.getElementById("contractDetailEditInsuranceSalary")?.value ?? 0);
  const note = String(document.getElementById("contractDetailEditNote")?.value || "").trim();

  if (!contractType) {
    showEditErr("Vui lòng chọn loại hợp đồng.");
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    showEditErr("Ngày bắt đầu không hợp lệ.");
    return;
  }
  if (!noEndDate && !endDate) {
    showEditErr("Hợp đồng xác định thời hạn bắt buộc phải có ngày kết thúc.");
    return;
  }
  if (endDate && endDate < startDate) {
    showEditErr("Ngày kết thúc phải sau ngày bắt đầu.");
    return;
  }
  if (!Number.isFinite(signedSalary) || signedSalary < 0 || !Number.isFinite(insuranceSalary) || insuranceSalary < 0) {
    showEditErr("Mức lương không hợp lệ.");
    return;
  }

  const saveBtn = document.getElementById("btnSaveContractInfoEdit");
  const saveEditBtn = document.getElementById("btnSaveInfoAndEditDocx");
  if (saveBtn) saveBtn.disabled = true;
  if (saveEditBtn) saveEditBtn.disabled = true;

  try {
    await api.put(`/contracts/${contract.id}`, {
      contract_type: contractType,
      start_date: startDate,
      end_date: endDate,
      signed_salary: signedSalary,
      insurance_salary: insuranceSalary,
      note,
    });
    state.detailEditingInfo = false;
    showToast("Đã cập nhật thông tin hợp đồng");
    await refreshContractDetail(openDocxAfter ? "file" : "info");
    await loadContracts(state.currentUser || getCurrentUser());
    if (openDocxAfter) {
      await openContractDetailDocxEditor();
    }
  } catch (error) {
    showEditErr(error?.response?.data?.message || "Không thể cập nhật thông tin hợp đồng.");
  } finally {
    if (saveBtn) saveBtn.disabled = false;
    if (saveEditBtn) saveEditBtn.disabled = false;
  }
};

const uploadContractDetailFile = async (file) => {
  if (!state.detailContract || !file) return;

  if (!/\.(docx|pdf)$/i.test(file.name)) {
    showToast("Chỉ chấp nhận file hợp đồng định dạng .docx hoặc .pdf");
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    showToast("File hợp đồng không được vượt quá 15MB");
    return;
  }

  const formData = new FormData();
  formData.append("file", file);

  try {
    const response = await api.post(
      `/contracts/${state.detailContract.id}/file`,
      formData,
      { headers: { "Content-Type": undefined } },
    );
    showToast(response.data?.message || "Đã lưu file hợp đồng");
    await refreshContractDetail("file");
  } catch (error) {
    showDetailFileError(error);
  }
};

const renderContractSendEmployeeErrors = (errors = []) => {
  const container = document.getElementById("contractSendEmployeeErrors");
  if (!container) return;

  if (!errors.length) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return;
  }

  container.classList.remove("hidden");
  container.innerHTML = `
    <p class="font-label-md text-label-md font-bold text-error">Hợp đồng chưa đủ điều kiện gửi nhân viên ký:</p>
    <ul class="mt-1 list-disc pl-5 space-y-0.5 font-body-sm text-body-sm text-error">
      ${errors.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
    </ul>`;
};

const openContractSendEmployeeModal = (contractOverride = null) => {
  const contract = contractOverride || state.detailContract;
  if (!contract) return;
  state.sendEmployeeContract = contract;

  setText("#contractSendEmployeeCode", contract.contract_code || "—");
  setText(
    "#contractSendEmployeeName",
    `${contract.full_name || "—"}${contract.employee_code ? ` (${contract.employee_code})` : ""}`,
  );
  const note = document.getElementById("contractSendEmployeeNote");
  if (note) note.value = "";
  renderContractSendEmployeeErrors([]);
  openModal("modal-contract-send-employee");
};

const closeContractSendEmployeeModal = () => {
  state.sendEmployeeContract = null;
  closeModal("modal-contract-send-employee");
};

const confirmContractSendEmployee = async () => {
  const target = state.sendEmployeeContract || state.detailContract;
  if (!target) return;

  const button = document.getElementById("btnConfirmContractSendEmployee");
  const note = document.getElementById("contractSendEmployeeNote")?.value || "";
  if (button) button.disabled = true;
  renderContractSendEmployeeErrors([]);

  try {
    const response = await api.post(
      `/contracts/${target.id}/send-to-employee`,
      { note: note.trim() },
    );
    showToast(response.data?.message || "Đã gửi hợp đồng cho nhân viên xem xét & ký");
    closeContractSendEmployeeModal();
    if (state.detailContract && Number(state.detailContract.id) === Number(target.id)) {
      await refreshContractDetail("history");
    }
    await loadContracts(state.currentUser || getCurrentUser());
  } catch (error) {
    const apiErrors = Array.isArray(error.response?.data?.errors) ? error.response.data.errors : [];
    const message = error.response?.data?.message || "Không thể gửi hợp đồng cho nhân viên ký.";
    renderContractSendEmployeeErrors(apiErrors.length ? apiErrors : [message]);
    showToast(message, "error");
  } finally {
    if (button) button.disabled = false;
  }
};

const renderContractSubmitErrors = (errors = []) => {
  const container = document.getElementById("contractSubmitErrors");
  if (!container) return;

  if (!errors.length) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return;
  }

  container.classList.remove("hidden");
  container.innerHTML = `
    <p class="font-label-md text-label-md font-bold text-error">Hợp đồng chưa đủ điều kiện gửi duyệt:</p>
    <ul class="mt-1 list-disc pl-5 space-y-0.5 font-body-sm text-body-sm text-error">
      ${errors.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
    </ul>`;
};

const openContractSubmitModal = () => {
  const contract = state.detailContract;
  if (!contract) return;

  setText("#contractSubmitCode", contract.contract_code || "—");
  setText(
    "#contractSubmitEmployee",
    `${contract.full_name || "—"}${contract.employee_code ? ` (${contract.employee_code})` : ""}`,
  );
  const note = document.getElementById("contractSubmitNote");
  if (note) note.value = "";
  renderContractSubmitErrors([]);
  openModal("modal-contract-submit-approval");
};

const closeContractSubmitModal = () => {
  closeModal("modal-contract-submit-approval");
};

const confirmContractSubmission = async () => {
  if (!state.detailContract) return;

  const button = document.getElementById("btnConfirmContractSubmit");
  const note = document.getElementById("contractSubmitNote")?.value || "";
  if (button) button.disabled = true;
  renderContractSubmitErrors([]);

  try {
    const response = await api.post(
      `/contracts/${state.detailContract.id}/submit-approval`,
      { note: note.trim() },
    );
    showToast(response.data?.message || "Đã gửi hợp đồng cho Giám đốc phê duyệt");
    closeContractSubmitModal();
    await refreshContractDetail("history");
  } catch (error) {
    renderContractSubmitErrors(error.response?.data?.errors || []);
    showToast(
      error.response?.data?.message || "Không thể gửi hợp đồng. Vui lòng thử lại.",
    );
  } finally {
    if (button) button.disabled = false;
  }
};

const renderContractReviewErrors = (errors = []) => {
  const container = document.getElementById("contractReviewErrors");
  if (!container) return;

  if (!errors.length) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return;
  }

  container.classList.remove("hidden");
  container.innerHTML = `
    <p class="font-label-md text-label-md font-bold text-error">Vui lòng kiểm tra lại:</p>
    <ul class="mt-1 list-disc pl-5 space-y-0.5 font-body-sm text-body-sm text-error">
      ${errors.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
    </ul>`;
};

const openContractReviewModal = (decision) => {
  const contract = state.detailContract;
  if (!contract) return;

  state.reviewDecision = decision === "REJECT" ? "REJECT" : "APPROVE";
  const isReject = state.reviewDecision === "REJECT";

  setText(
    "#contractReviewTitle",
    isReject ? "Từ chối hợp đồng" : "Phê duyệt hợp đồng",
  );
  setText(
    "#contractReviewSubtitle",
    isReject
      ? "Cung cấp lý do và yêu cầu chỉnh sửa cho HR"
      : "Kiểm tra thông tin trước khi xác nhận",
  );
  setText("#contractReviewCode", contract.contract_code || "—");
  setText(
    "#contractReviewEmployee",
    `${contract.full_name || "—"}${contract.employee_code ? ` (${contract.employee_code})` : ""}`,
  );
  setText(
    "#contractReviewConfirmLabel",
    isReject ? "Xác nhận từ chối" : "Xác nhận phê duyệt",
  );
  setText(
    "#contractReviewConfirmIcon",
    isReject ? "cancel" : "fact_check",
  );
  const rejectionReasonInput = document.getElementById("contractRejectionReason");
  const revisionRequestInput = document.getElementById("contractRevisionRequest");
  if (rejectionReasonInput) rejectionReasonInput.value = "";
  if (revisionRequestInput) revisionRequestInput.value = "";

  const rejectFields = document.getElementById("contractRejectFields");
  if (rejectFields) {
    rejectFields.classList.toggle("hidden", !isReject);
    rejectFields.classList.toggle("flex", isReject);
  }
  renderContractReviewErrors([]);
  openModal("modal-contract-review");
};

const closeContractReviewModal = () => {
  closeModal("modal-contract-review");
};

const confirmContractReview = async () => {
  if (!state.detailContract) return;

  const decision = state.reviewDecision;
  const rejectionReason =
    document.getElementById("contractRejectionReason")?.value.trim() || "";
  const revisionRequest =
    document.getElementById("contractRevisionRequest")?.value.trim() || "";

  if (decision === "REJECT") {
    const errors = [];
    if (!rejectionReason) errors.push("Vui lòng nhập lý do từ chối hợp đồng");
    if (!revisionRequest) errors.push("Vui lòng nhập yêu cầu chỉnh sửa cho nhân viên");
    if (errors.length) {
      renderContractReviewErrors(errors);
      return;
    }
  }

  const button = document.getElementById("btnConfirmContractReview");
  if (button) button.disabled = true;
  renderContractReviewErrors([]);

  try {
    const endpoint = decision === "APPROVE" ? "approve" : "reject";
    const payload =
      decision === "APPROVE"
        ? {}
        : { rejectionReason, revisionRequest };
    const response = await api.post(
      `/contracts/${state.detailContract.id}/${endpoint}`,
      payload,
    );

    showToast(response.data?.message || "Đã cập nhật quyết định phê duyệt");
    closeContractReviewModal();
    await refreshContractDetail("history");
    await loadContracts(state.currentUser || getCurrentUser());
  } catch (error) {
    const errors = error.response?.data?.errors || [];
    renderContractReviewErrors(
      errors.length
        ? errors
        : [error.response?.data?.message || "Không thể cập nhật quyết định phê duyệt"],
    );
    showToast(
      error.response?.data?.message || "Không thể cập nhật quyết định phê duyệt",
    );
  } finally {
    if (button) button.disabled = false;
  }
};

const renderContractSignErrors = (errors = [], { allowRetry = false } = {}) => {
  const container = document.getElementById("contractSignErrors");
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
        ${errors.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
      </ul>
      ${
        allowRetry
          ? `<button type="button" data-retry-contract-sign-preview class="h-8 px-3 rounded bg-error text-on-error hover:opacity-90 font-label-sm text-label-sm inline-flex items-center gap-1 shrink-0">
              <span class="material-symbols-outlined text-[15px]">refresh</span>
              <span>Tải lại PDF</span>
            </button>`
          : ""
      }
    </div>`;
  container
    .querySelector("[data-retry-contract-sign-preview]")
    ?.addEventListener("click", () => {
      reloadContractSignPreview();
    });
};

const contractSignaturePad = {
  canvas: null,
  ctx: null,
  drawing: false,
  hasInk: false,
  applied: false,
  savedSignatureData: "",
  savedSignaturePng: "",
  usingSavedTemplate: false,
  pointerId: null,
  resizeHandler: null,
};

const updateContractSignatureModeUI = (mode) => {
  const badge = document.getElementById("contractSignatureModeBadge");
  const hint = document.getElementById("contractSignatureModeHint");
  const useSavedBtn = document.getElementById("btnUseSavedContractSignature");
  const saveWrap = document.getElementById("contractSaveSignatureTemplateWrap");
  const hasSaved = Boolean(contractSignaturePad.savedSignaturePng);

  if (useSavedBtn) {
    useSavedBtn.classList.toggle("hidden", !hasSaved);
  }
  if (saveWrap) {
    saveWrap.classList.toggle("hidden", contractSignaturePad.usingSavedTemplate);
  }

  if (mode === "saved_applied") {
    if (badge) {
      badge.className =
        "inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-emerald-800";
      badge.textContent = "Đã điền chữ ký mẫu";
    }
    if (hint) {
      hint.innerHTML =
        "Đã tự động lấy <strong>chữ ký mẫu</strong> điền vào dưới mục <strong>ĐẠI DIỆN BÊN A</strong> trong file PDF. Bạn có thể bấm <strong>Xóa chữ ký</strong> để ký trực tiếp nếu muốn.";
    }
  } else if (mode === "manual_applied") {
    if (badge) {
      badge.className =
        "inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-sky-800";
      badge.textContent = "Đã đặt dưới Đại diện Bên A";
    }
    if (hint) {
      hint.innerHTML =
        "Chữ ký trực tiếp đã hiện ở phần dưới mục <strong>ĐẠI DIỆN BÊN A</strong> trong file PDF. Kiểm tra vị trí rồi bấm <strong>Xác nhận ký</strong>.";
    }
  } else if (mode === "manual_drawing") {
    if (badge) {
      badge.className =
        "inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-amber-800";
      badge.textContent = "Chờ xác nhận chữ ký";
    }
    if (hint) {
      hint.innerHTML =
        "Bấm <strong>Xác nhận chữ ký</strong> để đưa chữ ký vừa vẽ vào dưới mục <strong>ĐẠI DIỆN BÊN A</strong> trong file PDF.";
    }
  } else {
    if (badge) {
      badge.className =
        "inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-amber-800";
      badge.textContent = hasSaved ? "Đã xóa — ký trực tiếp hoặc dùng mẫu" : "Chưa có chữ ký mẫu";
    }
    if (hint) {
      hint.innerHTML = hasSaved
        ? "Ký trực tiếp vào khung rồi bấm <strong>Xác nhận chữ ký</strong>, hoặc bấm <strong>Dùng chữ ký mẫu</strong>."
        : "Chưa có chữ ký mẫu — vui lòng ký trực tiếp vào khung bên dưới, sau đó bấm <strong>Xác nhận chữ ký</strong> để hiện vào dưới mục <strong>ĐẠI DIỆN BÊN A</strong> trong file PDF.";
    }
  }
};

const ensurePngSignatureDataUrl = (dataUrl) =>
  new Promise((resolve) => {
    const raw = String(dataUrl || "").trim();
    if (!raw) return resolve("");
    if (raw.startsWith("data:image/png;base64,")) return resolve(raw);
    const img = new Image();
    img.onload = () => {
      try {
        const offscreen = document.createElement("canvas");
        offscreen.width = img.naturalWidth || 400;
        offscreen.height = img.naturalHeight || 160;
        const ctx = offscreen.getContext("2d");
        ctx?.drawImage(img, 0, 0, offscreen.width, offscreen.height);
        resolve(offscreen.toDataURL("image/png"));
      } catch {
        resolve("");
      }
    };
    img.onerror = () => resolve("");
    img.src = raw;
  });

const drawImageOnContractSignaturePad = (dataUrl) =>
  new Promise((resolve) => {
    resizeContractSignaturePad();
    const canvas = contractSignaturePad.canvas || document.getElementById("contractSignatureCanvas");
    const ctx = contractSignaturePad.ctx;
    if (!canvas || !ctx || !dataUrl) return resolve(false);
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(300, rect.width || 400);
    const cssH = Math.max(160, rect.height || 160);
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, cssW, cssH);
      const pad = 12;
      const maxW = Math.max(40, cssW - pad * 2);
      const maxH = Math.max(40, cssH - pad * 2);
      const scale = Math.min(maxW / (img.naturalWidth || maxW), maxH / (img.naturalHeight || maxH));
      const drawW = (img.naturalWidth || maxW) * scale;
      const drawH = (img.naturalHeight || maxH) * scale;
      const drawX = (cssW - drawW) / 2;
      const drawY = (cssH - drawH) / 2;
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
      contractSignaturePad.hasInk = true;
      resolve(true);
    };
    img.onerror = () => resolve(false);
    img.src = dataUrl;
  });

const initContractSignaturePad = () => {
  const canvas = document.getElementById("contractSignatureCanvas");
  if (!canvas || contractSignaturePad.canvas === canvas) return;
  contractSignaturePad.canvas = canvas;
  contractSignaturePad.ctx = canvas.getContext("2d");
  const getPoint = (event) => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  canvas.addEventListener("pointerdown", (event) => {
    if (!contractSignaturePad.ctx) return;
    if (contractSignaturePad.usingSavedTemplate) {
      contractSignaturePad.usingSavedTemplate = false;
      contractSignaturePad.applied = false;
      resizeContractSignaturePad();
      syncContractSignPlacementImage();
    }
    contractSignaturePad.drawing = true;
    contractSignaturePad.pointerId = event.pointerId;
    canvas.setPointerCapture?.(event.pointerId);
    const p = getPoint(event);
    contractSignaturePad.ctx.beginPath();
    contractSignaturePad.ctx.moveTo(p.x, p.y);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!contractSignaturePad.drawing || event.pointerId !== contractSignaturePad.pointerId) return;
    const p = getPoint(event);
    contractSignaturePad.ctx.lineTo(p.x, p.y);
    contractSignaturePad.ctx.stroke();
    contractSignaturePad.hasInk = true;
    contractSignaturePad.usingSavedTemplate = false;
  });
  const stop = (event) => {
    if (event?.pointerId != null && event.pointerId !== contractSignaturePad.pointerId) return;
    if (!contractSignaturePad.drawing) return;
    contractSignaturePad.drawing = false;
    contractSignaturePad.pointerId = null;
    if (contractSignaturePad.hasInk) {
      contractSignaturePad.applied = false;
      updateContractSignatureModeUI("manual_drawing");
    }
  };
  canvas.addEventListener("pointerup", stop);
  canvas.addEventListener("pointercancel", stop);
  canvas.addEventListener("pointerleave", stop);
  contractSignaturePad.resizeHandler = () => {
    if (contractSignaturePad.hasInk) return;
    resizeContractSignaturePad();
  };
  window.addEventListener("resize", contractSignaturePad.resizeHandler);
};

const resizeContractSignaturePad = () => {
  const canvas = contractSignaturePad.canvas || document.getElementById("contractSignatureCanvas");
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const rect = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(300, Math.floor(rect.width * ratio));
  const height = Math.max(160, Math.floor(rect.height * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#111827";
  ctx.clearRect(0, 0, rect.width, rect.height);
  contractSignaturePad.ctx = ctx;
  contractSignaturePad.hasInk = false;
};

const clearContractSignaturePad = () => {
  contractSignaturePad.hasInk = false;
  contractSignaturePad.applied = false;
  contractSignaturePad.usingSavedTemplate = false;
  resizeContractSignaturePad();
  syncContractSignPlacementImage();
  updateContractSignatureModeUI("empty");
};

const getContractSignatureData = ({ requireApplied = false } = {}) => {
  if (requireApplied && !contractSignaturePad.applied) return "";
  if (contractSignaturePad.usingSavedTemplate && contractSignaturePad.savedSignaturePng) {
    return contractSignaturePad.savedSignaturePng;
  }
  const canvas = contractSignaturePad.canvas || document.getElementById("contractSignatureCanvas");
  if (!canvas || !contractSignaturePad.hasInk) return "";
  return canvas.toDataURL("image/png");
};

const SIGN_PREVIEW_MIN_WIDTH_PT = 60;
const SIGN_PREVIEW_MIN_HEIGHT_PT = 24;
const SIGN_PREVIEW_PAGE_GAP_PX = 18;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

const resetContractSignPreview = () => {
  const p = state.signPreview;
  p.loadSeq = (p.loadSeq || 0) + 1;
  p.loading = false;
  for (const task of p.renderTasks) { try { task.cancel(); } catch {} }
  if (p.renderTask) { try { p.renderTask.cancel(); } catch {} }
  if (p.objectUrl) { try { URL.revokeObjectURL(p.objectUrl); } catch {} }
  p.pdf = null; p.page = 1; p.total = 0; p.scale = 1; p.fitWidth = true;
  p.pageWidthPt = 0; p.pageHeightPt = 0; p.renderTask = null;
  p.renderTasks = []; p.renderComplete = false; p.pages = [];
  p.canvasCssWidth = 0; p.canvasCssHeight = 0;
  p.sourceHash = ''; p.previewPath = ''; p.previewToken = ''; p.objectUrl = '';
  p.partyAAnchor = null;
  p.placement = { page: 1, x: 48, y: 48, width: 160, height: 68 };
  p.dragging = false; p.resizing = false;
  const canvas = document.getElementById('contractSignPdfCanvas');
  if (canvas) { const ctx = canvas.getContext('2d'); ctx?.clearRect(0,0,canvas.width,canvas.height); canvas.width=0; canvas.height=0; canvas.style.width=''; canvas.style.height=''; }
  const box = document.getElementById('contractSignPlacement');
  if (box) box.classList.add('hidden');
  setText('#contractSignPageInfo', 'Trang -/-');
  setText('#contractSignZoomInfo', '100%');
};

const getContractSignPreviewHeaders = (headers) => {
  const get = (k) => headers?.get?.(k) || headers?.[k] || headers?.[k.toLowerCase()] || '';
  const rawPath = String(get('x-sign-preview-path') || '');
  let previewPath = rawPath;
  try { previewPath = decodeURIComponent(rawPath); } catch {}
  return {
    sourceHash: String(get('x-sign-preview-hash') || ''),
    previewPath,
    previewToken: String(get('x-sign-preview-token') || ''),
  };
};

const readContractApiErrorBody = async (error) => {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      try { return JSON.parse(text); } catch { return { message: text.slice(0, 500) }; }
    } catch { return null; }
  }
  return data || null;
};

const syncContractSignPlacementImage = () => {
  const img = document.getElementById('contractSignPlacementImg');
  const box = document.getElementById('contractSignPlacement');
  if (!img || !box) return;
  const data = getContractSignatureData({ requireApplied: true });
  const p = state.signPreview;
  if (data && p.renderComplete && p.placement.page === p.page) {
    img.src = data;
    box.classList.remove('hidden');
  } else {
    img.removeAttribute('src');
    box.classList.add('hidden');
  }
};

const updateContractSignPlacementBox = () => {
  const p = state.signPreview;
  const box = document.getElementById('contractSignPlacement');
  const canvas = document.getElementById('contractSignPdfCanvas');
  const info = p.pages[p.page - 1];
  if (!box || !canvas || !info || !p.canvasCssWidth || !p.canvasCssHeight) return;
  if (p.placement.page !== p.page || !getContractSignatureData({ requireApplied: true })) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  const sx = canvas.clientWidth / p.canvasCssWidth;
  const sy = canvas.clientHeight / p.canvasCssHeight;
  box.style.left = ((info.left + p.placement.x * p.scale) * sx) + 'px';
  box.style.top = ((info.top + p.placement.y * p.scale) * sy) + 'px';
  box.style.width = (p.placement.width * p.scale * sx) + 'px';
  box.style.height = (p.placement.height * p.scale * sy) + 'px';
};

const normalizeViSignText = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();

const detectPartyASignaturePlacement = async (pdf) => {
  const defaultW = 160;
  const defaultH = 68;
  const totalPages = pdf?.numPages || 1;
  let lastViewport = { width: 595.28, height: 841.89 };

  for (let pageNumber = totalPages; pageNumber >= 1; pageNumber -= 1) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    if (pageNumber === totalPages) lastViewport = viewport;

    let textContent = null;
    try {
      textContent = await page.getTextContent();
    } catch {
      continue;
    }

    const items = (textContent?.items || [])
      .filter((item) => item && String(item.str || "").trim())
      .map((item) => {
        const tx = Array.isArray(item.transform) ? Number(item.transform[4] || 0) : 0;
        const ty = Array.isArray(item.transform) ? Number(item.transform[5] || 0) : 0;
        const fontH = Math.abs(Number(item.transform?.[3] || item.height || 12)) || 12;
        const width = Math.max(0, Number(item.width || 0));
        const topY = viewport.height - ty;
        return {
          str: String(item.str || ""),
          x: tx,
          right: tx + width,
          y: topY,
          height: fontH,
        };
      });

    if (!items.length) continue;

    // Group items by visual line and horizontal half (left vs right column)
    const halfBoundary = viewport.width * 0.56;
    const lines = [];
    for (const item of items) {
      const col = item.x < halfBoundary ? "left" : "right";
      let line = lines.find((l) => l.col === col && Math.abs(l.y - item.y) <= 5);
      if (!line) {
        line = { col, y: item.y, height: item.height, items: [] };
        lines.push(line);
      }
      line.items.push(item);
      line.height = Math.max(line.height, item.height);
    }

    const parsedLines = lines
      .map((line) => {
        line.items.sort((a, b) => a.x - b.x);
        const rawText = line.items.map((i) => i.str).join(" ");
        const norm = normalizeViSignText(rawText);
        const minX = Math.min(...line.items.map((i) => i.x));
        const maxX = Math.max(...line.items.map((i) => i.right));
        return {
          col: line.col,
          y: line.y,
          height: line.height,
          minX,
          maxX,
          centerX: (minX + maxX) / 2,
          norm,
        };
      })
      .sort((a, b) => b.y - a.y); // Search bottom-up on page to find signature block first

    // Ưu tiên đặt chữ ký Giám đốc đè thay thế trực tiếp vào dòng "(Chờ phê duyệt / Ký xác nhận)" bên cột Bên A
    const placeholderMatch = parsedLines.find(
      (line) =>
        line.col === "left" &&
        (line.norm.includes("CHO PHE DUYET") ||
          line.norm.includes("KY XAC NHAN")),
    );
    if (placeholderMatch) {
      const lineWidth = Math.max(0, placeholderMatch.maxX - placeholderMatch.minX);
      const boxW = clamp(Math.max(defaultW, lineWidth + 24), defaultW, Math.max(defaultW, viewport.width * 0.44));
      const boxH = defaultH;
      const x = clamp(
        placeholderMatch.centerX - boxW / 2,
        16,
        Math.max(16, viewport.width - boxW - 16),
      );
      const y = clamp(
        placeholderMatch.y - placeholderMatch.height - 6,
        16,
        Math.max(16, viewport.height - boxH - 16),
      );
      return { page: pageNumber, x, y, width: boxW, height: boxH, found: true };
    }

    const primaryMatch = parsedLines.find(
      (line) =>
        line.norm.includes("DAI DIEN BEN A") ||
        line.norm.includes("DAI DIEN NGUOI SU DUNG LAO DONG"),
    );

    const secondaryMatch =
      primaryMatch ||
      parsedLines.find((line) => {
        if (line.col !== "left") return false;
        const looksLikePartyA =
          /^BEN A\b/.test(line.norm) ||
          line.norm === "NGUOI SU DUNG LAO DONG" ||
          line.norm.includes("DAI DIEN CONG TY");
        if (!looksLikePartyA) return false;
        // Prefer lines that sit alongside BEN B / NGUOI LAO DONG in a signature block
        const hasRightSibling = parsedLines.some(
          (other) =>
            other.col === "right" &&
            Math.abs(other.y - line.y) <= 18 &&
            (other.norm.includes("BEN B") || other.norm.includes("NGUOI LAO DONG")),
        );
        return hasRightSibling || line.y > viewport.height * 0.45;
      });

    if (secondaryMatch) {
      const anchor = secondaryMatch;
      // Check for instruction line right below e.g. "(Ký, ghi rõ họ tên và đóng dấu)"
      const subtitle = parsedLines.find(
        (line) =>
          line.col === anchor.col &&
          line.y > anchor.y + 4 &&
          line.y <= anchor.y + 36 &&
          (line.norm.includes("KY") || line.norm.includes("DONG DAU") || line.norm.includes("HO TEN")),
      );
      const targetTopY = subtitle ? subtitle.y + 8 : anchor.y + 20;
      const centerX = subtitle ? (anchor.centerX + subtitle.centerX) / 2 : anchor.centerX;
      const x = clamp(centerX - defaultW / 2, 16, Math.max(16, viewport.width - defaultW - 16));
      const y = clamp(targetTopY, 16, Math.max(16, viewport.height - defaultH - 16));
      return { page: pageNumber, x, y, width: defaultW, height: defaultH, found: true };
    }
  }

  // Fallback: last page, bottom-left signature column (Bên A)
  const fallbackX = clamp(
    lastViewport.width * 0.25 - defaultW / 2,
    24,
    Math.max(24, lastViewport.width - defaultW - 16),
  );
  const fallbackY = clamp(
    lastViewport.height - defaultH - 120,
    48,
    Math.max(48, lastViewport.height - defaultH - 24),
  );
  return {
    page: totalPages,
    x: fallbackX,
    y: fallbackY,
    width: defaultW,
    height: defaultH,
    found: false,
  };
};

const scrollContractSignPreviewToPlacement = () => {
  const p = state.signPreview;
  const viewportEl = document.getElementById("contractSignPreviewViewport");
  const info = p.pages[p.page - 1];
  if (!viewportEl || !info) return;
  const targetY = info.top + p.placement.y * p.scale - 120;
  viewportEl.scrollTop = Math.max(0, targetY);
};

const snapContractSignPlacementToPartyA = async ({ scroll = true } = {}) => {
  const p = state.signPreview;
  if (!p.pdf || !p.pages.length) return;
  const anchor = p.partyAAnchor || (await detectPartyASignaturePlacement(p.pdf));
  p.partyAAnchor = anchor;
  p.page = clamp(anchor.page, 1, p.total || p.pages.length);
  const info = p.pages[p.page - 1];
  if (info) {
    p.pageWidthPt = info.widthPt;
    p.pageHeightPt = info.heightPt;
  }
  p.placement = {
    page: p.page,
    x: anchor.x,
    y: anchor.y,
    width: anchor.width,
    height: anchor.height,
  };
  ensureContractSignPlacement();
  syncContractSignPlacementImage();
  updateContractSignPlacementBox();
  setText("#contractSignPageInfo", "Trang " + p.page + "/" + p.total);
  if (scroll) scrollContractSignPreviewToPlacement();
};

const applyDrawnSignatureToPartyA = async () => {
  if (!contractSignaturePad.hasInk && !contractSignaturePad.usingSavedTemplate) {
    showToast("Vui lòng ký trực tiếp vào khung Chữ ký Giám đốc trước khi xác nhận.");
    return false;
  }
  contractSignaturePad.applied = true;
  if (state.signPreview.pdf && state.signPreview.pages.length) {
    await snapContractSignPlacementToPartyA({ scroll: true });
  } else {
    syncContractSignPlacementImage();
    updateContractSignPlacementBox();
  }
  updateContractSignatureModeUI(
    contractSignaturePad.usingSavedTemplate ? "saved_applied" : "manual_applied",
  );
  showToast("Đã đặt chữ ký vào phần dưới Đại diện Bên A trong file PDF");
  return true;
};

const useSavedContractSignature = async () => {
  if (!contractSignaturePad.savedSignaturePng) {
    showToast("Chưa có chữ ký mẫu được lưu.");
    return false;
  }
  await drawImageOnContractSignaturePad(contractSignaturePad.savedSignaturePng);
  contractSignaturePad.usingSavedTemplate = true;
  contractSignaturePad.applied = true;
  if (state.signPreview.pdf && state.signPreview.pages.length) {
    await snapContractSignPlacementToPartyA({ scroll: true });
  } else {
    syncContractSignPlacementImage();
    updateContractSignPlacementBox();
  }
  updateContractSignatureModeUI("saved_applied");
  return true;
};

const fetchDirectorSavedSignature = async () => {
  try {
    const response = await api.get("/signatures/me");
    const rawData = response.data?.data?.signature_data || "";
    if (!rawData) return "";
    return await ensurePngSignatureDataUrl(rawData);
  } catch {
    return "";
  }
};

const ensureContractSignPlacement = () => {
  const p = state.signPreview; const pl = p.placement;
  pl.page = p.page;
  pl.width = clamp(Number(pl.width) || 180, SIGN_PREVIEW_MIN_WIDTH_PT, Math.max(SIGN_PREVIEW_MIN_WIDTH_PT, p.pageWidthPt));
  pl.height = clamp(Number(pl.height) || 72, SIGN_PREVIEW_MIN_HEIGHT_PT, Math.max(SIGN_PREVIEW_MIN_HEIGHT_PT, p.pageHeightPt));
  pl.x = clamp(Number(pl.x) || 0, 0, Math.max(0, p.pageWidthPt - pl.width));
  pl.y = clamp(Number(pl.y) || 0, 0, Math.max(0, p.pageHeightPt - pl.height));
};

const renderContractSignPreviewPages = async () => {
  const p = state.signPreview;
  const canvas = document.getElementById('contractSignPdfCanvas');
  const viewportEl = document.getElementById('contractSignPreviewViewport');
  if (!p.pdf || !canvas || !viewportEl) return;
  for (const task of p.renderTasks) { try { task.cancel(); } catch {} }
  p.renderTasks = []; p.renderComplete = false;
  if (viewportEl) viewportEl.style.maxHeight = 'min(62vh, 680px)';
  const oldTotalHeight = p.canvasCssHeight || 0;
  const oldScrollTop = viewportEl.scrollTop;
  const basePages = [];
  for (let pageNumber = 1; pageNumber <= p.total; pageNumber += 1) {
    const page = await p.pdf.getPage(pageNumber);
    basePages.push({ page, base: page.getViewport({ scale: 1 }) });
  }
  if (p.fitWidth) {
    const available = Math.max(280, viewportEl.clientWidth - 24);
    const maxWidthPt = Math.max(1, ...basePages.map((item) => Number(item.base.width) || 0));
    p.scale = clamp(available / maxWidthPt, 0.5, 2.5);
  }
  const ratio = window.devicePixelRatio || 1;
  const scaledPages = basePages.map((item) => {
    const viewport = item.page.getViewport({ scale: p.scale });
    return { ...item, viewport, widthPx: Math.floor(viewport.width), heightPx: Math.floor(viewport.height) };
  });
  const cssWidth = Math.max(1, ...scaledPages.map((item) => item.widthPx));
  let cursor = 0;
  const pageInfos = scaledPages.map((item, index) => {
    const top = index === 0 ? 0 : cursor + SIGN_PREVIEW_PAGE_GAP_PX;
    const info = {
      pageNumber: index + 1,
      left: Math.floor((cssWidth - item.widthPx) / 2),
      top,
      widthPt: Number(item.base.width),
      heightPt: Number(item.base.height),
      widthPx: item.widthPx,
      heightPx: item.heightPx,
      viewport: item.viewport,
      page: item.page,
    };
    cursor = top + item.heightPx;
    return info;
  });
  const cssHeight = Math.max(1, cursor);
  canvas.width = Math.floor(cssWidth * ratio); canvas.height = Math.floor(cssHeight * ratio);
  canvas.style.width = cssWidth + 'px'; canvas.style.height = cssHeight + 'px';
  p.canvasCssWidth = cssWidth; p.canvasCssHeight = cssHeight;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let index = 1; index < pageInfos.length; index += 1) {
    const gapTop = (pageInfos[index - 1].top + pageInfos[index - 1].heightPx) * ratio;
    ctx.fillStyle = '#e5e7eb'; ctx.fillRect(0, gapTop, canvas.width, Math.max(1, SIGN_PREVIEW_PAGE_GAP_PX * ratio));
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(Math.floor(canvas.width * 0.2), gapTop + Math.floor(SIGN_PREVIEW_PAGE_GAP_PX * ratio / 2), Math.max(1, Math.floor(canvas.width * 0.6)), Math.max(1, ratio));
  }
  p.pages = pageInfos;
  const active = pageInfos[clamp(p.page, 1, pageInfos.length) - 1];
  p.pageWidthPt = active.widthPt; p.pageHeightPt = active.heightPt;
  for (const info of pageInfos) {
    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = Math.max(1, Math.floor(info.widthPx * ratio));
    pageCanvas.height = Math.max(1, Math.floor(info.heightPx * ratio));
    const pageCtx = pageCanvas.getContext('2d');
    pageCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const task = info.page.render({ canvasContext: pageCtx, viewport: info.viewport });
    p.renderTasks.push(task);
    try { await task.promise; } catch (e) { if (e?.name !== 'RenderingCancelledException') throw e; return; }
    ctx.drawImage(pageCanvas, Math.floor(info.left * ratio), Math.floor(info.top * ratio));
  }
  ctx.strokeStyle = '#d4d4d8'; ctx.lineWidth = Math.max(1, ratio);
  for (const info of pageInfos) {
    ctx.strokeRect((info.left + 0.5) * ratio, (info.top + 0.5) * ratio, Math.max(1, (info.widthPx - 1) * ratio), Math.max(1, (info.heightPx - 1) * ratio));
  }
  p.renderTasks = []; p.renderComplete = true;
  viewportEl.scrollTop = oldTotalHeight > 0 ? oldScrollTop * (cssHeight / oldTotalHeight) : 0;
  ensureContractSignPlacement(); syncContractSignPlacementImage(); updateContractSignPlacementBox();
  setText('#contractSignPageInfo', 'Trang ' + p.page + '/' + p.total);
  setText('#contractSignZoomInfo', Math.round(p.scale * 100) + '%');
};

const setContractSignPreviewPage = async (nextPage) => {
  const p = state.signPreview; if (!p.pdf || !p.pages.length) return;
  p.page = clamp(Number(nextPage) || 1, 1, p.total || p.pages.length);
  const info = p.pages[p.page - 1];
  p.pageWidthPt = info.widthPt; p.pageHeightPt = info.heightPt;
  if (p.placement.page !== p.page) { p.placement.page = p.page; ensureContractSignPlacement(); }
  const viewportEl = document.getElementById('contractSignPreviewViewport');
  if (viewportEl) viewportEl.scrollTop = Math.max(0, info.top - 12);
  syncContractSignPlacementImage(); updateContractSignPlacementBox();
  setText('#contractSignPageInfo', 'Trang ' + p.page + '/' + p.total);
};

const setContractSignPreviewZoom = async (nextScale) => {
  const p = state.signPreview; if (!p.pdf) return;
  p.fitWidth = false; p.scale = clamp(Number(nextScale) || 1, 0.5, 2.5);
  await renderContractSignPreviewPages();
};

const fitContractSignPreviewWidth = async () => {
  const p = state.signPreview; if (!p.pdf) return;
  p.fitWidth = true;
  await renderContractSignPreviewPages();
};

const setContractSignSubmitLoading = (loading, label = "") => {
  const btn = document.getElementById("btnConfirmContractSign");
  if (!btn) return;
  btn.disabled = Boolean(loading);
  btn.classList.toggle("opacity-60", Boolean(loading));
  btn.innerHTML = loading
    ? `<span class="material-symbols-outlined text-[18px] animate-spin">progress_activity</span> ${escapeHtml(label || "Đang tải PDF...")}`
    : `<span class="material-symbols-outlined text-[18px]">draw</span> Xác nhận duyệt &amp; ký`;
};

const loadContractSignPreview = async (contractId) => {
  const p = state.signPreview;
  resetContractSignPreview();
  p.loadSeq = (p.loadSeq || 0) + 1;
  const seq = p.loadSeq;
  p.loading = true;
  const assertCurrent = () => {
    if (p.loadSeq !== seq) {
      const err = new Error("PREVIEW_LOAD_CANCELLED");
      err.code = "PREVIEW_LOAD_CANCELLED";
      throw err;
    }
  };

  setText('#contractSignPageInfo', 'Đang tải...');
  setContractSignSubmitLoading(true, 'Đang tải PDF...');

  try {
    const fetchPreviewBlob = async () => {
      try {
        return await api.get('/contracts/' + contractId + '/sign-preview', { responseType: 'blob', timeout: 90000 });
      } catch (err) {
        const status = Number(err?.response?.status || 0);
        const isTransient = !err?.response || err?.code === 'ECONNABORTED' || [500, 502, 503, 504].includes(status);
        if (!isTransient) throw err;
        assertCurrent();
        setText('#contractSignPageInfo', 'Đang thử lại...');
        await new Promise((r) => setTimeout(r, 800));
        assertCurrent();
        return await api.get('/contracts/' + contractId + '/sign-preview', { responseType: 'blob', timeout: 90000 });
      }
    };

    const response = await fetchPreviewBlob();
    assertCurrent();

    const blob = response.data instanceof Blob ? response.data : new Blob([response.data], { type: 'application/pdf' });
    const arrayBuffer = await blob.arrayBuffer();
    assertCurrent();

    const pdfBytes = new Uint8Array(arrayBuffer);
    const isPdf = pdfBytes.length >= 5 && pdfBytes[0] === 0x25 && pdfBytes[1] === 0x50 && pdfBytes[2] === 0x44 && pdfBytes[3] === 0x46 && pdfBytes[4] === 0x2d;
    if (!isPdf) {
      const text = new TextDecoder('utf-8').decode(pdfBytes.subarray(0, 1024));
      let serverMsg = '';
      try { serverMsg = JSON.parse(text)?.message || ''; } catch {}
      const err = new Error(serverMsg || 'INVALID_PDF_RESPONSE');
      err.userMessage = serverMsg || 'Dữ liệu xem trước trả về không phải định dạng PDF hợp lệ.';
      throw err;
    }

    const headers = getContractSignPreviewHeaders(response.headers);
    if (!headers.sourceHash || !headers.previewToken) {
      const err = new Error('MISSING_PREVIEW_HEADERS');
      err.userMessage = 'Thiếu thông tin xác thực bản xem trước PDF từ máy chủ. Vui lòng bấm Tải lại PDF.';
      throw err;
    }

    p.sourceHash = headers.sourceHash;
    p.previewPath = headers.previewPath;
    p.previewToken = headers.previewToken;
    p.pdf = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
    assertCurrent();

    p.total = p.pdf.numPages || 1;
    const anchor = await detectPartyASignaturePlacement(p.pdf);
    assertCurrent();

    p.partyAAnchor = anchor;
    p.page = clamp(anchor.page, 1, p.total);
    p.placement = {
      page: p.page,
      x: anchor.x,
      y: anchor.y,
      width: anchor.width,
      height: anchor.height,
    };
    await renderContractSignPreviewPages();
    assertCurrent();
    syncContractSignPlacementImage();
    updateContractSignPlacementBox();
    scrollContractSignPreviewToPlacement();
  } finally {
    if (p.loadSeq === seq) {
      p.loading = false;
      setContractSignSubmitLoading(false);
    }
  }
};

const reloadContractSignPreview = async () => {
  const contract = state.detailContract;
  if (!contract) return;
  renderContractSignErrors([]);
  try {
    await loadContractSignPreview(contract.id);
    if (contractSignaturePad.applied) {
      await snapContractSignPlacementToPartyA({ scroll: true });
    }
  } catch (error) {
    if (error?.code === "PREVIEW_LOAD_CANCELLED") return;
    console.error("[contracts] Failed to reload sign preview:", error);
    const body = await readContractApiErrorBody(error);
    const apiErrors = Array.isArray(body?.errors) ? body.errors : [];
    const fallbackMsg =
      error?.code === "ECONNABORTED" || /timeout/i.test(String(error?.message || ""))
        ? "Hết thời gian chờ tạo bản xem trước PDF. Vui lòng thử lại."
        : error?.userMessage || "Không thể tải bản xem trước PDF để ký.";
    renderContractSignErrors(apiErrors.length ? apiErrors : [body?.message || fallbackMsg], { allowRetry: true });
  }
};

const initContractSignPlacementInteractions = () => {
  const box = document.getElementById('contractSignPlacement');
  const handle = document.getElementById('contractSignPlacementHandle');
  if (!box || !handle || box.dataset.bound) return;
  box.dataset.bound = '1';
  const toPt = (clientX, clientY) => {
    const canvas = document.getElementById('contractSignPdfCanvas');
    const rect = canvas.getBoundingClientRect();
    const p = state.signPreview;
    const info = p.pages[p.page - 1];
    if (!info || !p.canvasCssWidth || !p.canvasCssHeight) return { x: 0, y: 0 };
    const sx = rect.width / p.canvasCssWidth;
    const sy = rect.height / p.canvasCssHeight;
    const canvasX = (clientX - rect.left) / sx;
    const canvasY = (clientY - rect.top) / sy;
    return {
      x: clamp((canvasX - info.left) / p.scale, 0, info.widthPt),
      y: clamp((canvasY - info.top) / p.scale, 0, info.heightPt),
    };
  };
  box.addEventListener('pointerdown', (e) => {
    if (e.target === handle) return;
    const p = state.signPreview; if (!p.pdf || p.placement.page !== p.page) return;
    const pt = toPt(e.clientX, e.clientY); p.dragging = true; p.dragOffset = { x: pt.x - p.placement.x, y: pt.y - p.placement.y };
    box.setPointerCapture?.(e.pointerId); e.preventDefault();
  });
  handle.addEventListener('pointerdown', (e) => {
    const p = state.signPreview; if (!p.pdf || p.placement.page !== p.page) return;
    p.resizing = true; box.setPointerCapture?.(e.pointerId); e.stopPropagation(); e.preventDefault();
  });
  box.addEventListener('pointermove', (e) => {
    const p = state.signPreview; if (!p.dragging && !p.resizing) return;
    const pt = toPt(e.clientX, e.clientY);
    if (p.dragging) {
      p.placement.x = clamp(pt.x - p.dragOffset.x, 0, Math.max(0, p.pageWidthPt - p.placement.width));
      p.placement.y = clamp(pt.y - p.dragOffset.y, 0, Math.max(0, p.pageHeightPt - p.placement.height));
    } else if (p.resizing) {
      const maxW = Math.max(SIGN_PREVIEW_MIN_WIDTH_PT, p.pageWidthPt - p.placement.x);
      const maxH = Math.max(SIGN_PREVIEW_MIN_HEIGHT_PT, p.pageHeightPt - p.placement.y);
      p.placement.width = clamp(pt.x - p.placement.x, SIGN_PREVIEW_MIN_WIDTH_PT, maxW);
      p.placement.height = clamp(pt.y - p.placement.y, SIGN_PREVIEW_MIN_HEIGHT_PT, maxH);
    }
    updateContractSignPlacementBox();
  });
  const stop = () => { state.signPreview.dragging = false; state.signPreview.resizing = false; };
  box.addEventListener('pointerup', stop); box.addEventListener('pointercancel', stop);
  window.addEventListener('resize', () => {
    if (!document.getElementById('modal-contract-sign')?.classList.contains('hidden') && state.signPreview.fitWidth && state.signPreview.pdf) {
      renderContractSignPreviewPages().catch(() => {});
    }
  });
};

const getContractSignaturePlacementPayload = () => {
  const p = state.signPreview;
  if (!p.pdf || !p.renderComplete || !p.pages.length || !p.pageWidthPt || !p.pageHeightPt) return null;
  if (p.placement.page !== p.page) return null;
  ensureContractSignPlacement();
  return {
    page: p.page, x: Number(p.placement.x.toFixed(2)), y: Number(p.placement.y.toFixed(2)),
    width: Number(p.placement.width.toFixed(2)), height: Number(p.placement.height.toFixed(2)),
    pageWidth: Number(p.pageWidthPt.toFixed(2)), pageHeight: Number(p.pageHeightPt.toFixed(2)),
    unit: 'pt', origin: 'top-left',
  };
};


const openContractSignModal = async () => {
  const contract = state.detailContract;
  const signing = state.detailSigning;
  if (!contract || !signing?.can_sign) return;

  setText("#contractSignCode", contract.contract_code || "-");
  setText("#contractSignEmployee", `${contract.full_name || "-"}${contract.employee_code ? ` (${contract.employee_code})` : ""}`);
  setText("#contractSignVersion", signing.approved_version_no ? `v${signing.approved_version_no}${signing.approved_version_id ? ` (#${signing.approved_version_id})` : ""}` : "-");
  const confirmInput = document.getElementById("contractConfirmSignCheck");
  if (confirmInput) confirmInput.checked = false;
  const saveTplCheck = document.getElementById("contractSaveSignatureTemplateCheck");
  if (saveTplCheck) saveTplCheck.checked = false;
  const transactionRef = document.getElementById("contractSignTransactionRef");
  if (transactionRef) transactionRef.value = "";
  renderContractSignErrors([]);

  contractSignaturePad.savedSignatureData = "";
  contractSignaturePad.savedSignaturePng = "";
  contractSignaturePad.usingSavedTemplate = false;
  contractSignaturePad.applied = false;

  openModal("modal-contract-sign");
  initContractSignaturePad();
  initContractSignPlacementInteractions();
  requestAnimationFrame(() => {
    clearContractSignaturePad();
    const badge = document.getElementById("contractSignatureModeBadge");
    if (badge) badge.textContent = "Đang kiểm tra chữ ký mẫu...";
  });

  const savedSigPromise = fetchDirectorSavedSignature();
  let previewFailed = false;
  try {
    await loadContractSignPreview(contract.id);
  } catch (error) {
    if (error?.code === "PREVIEW_LOAD_CANCELLED") return;
    previewFailed = true;
    console.error("[contracts] Failed to load sign preview:", error);
    const body = await readContractApiErrorBody(error);
    const apiErrors = Array.isArray(body?.errors) ? body.errors : [];
    const fallbackMsg =
      error?.code === "ECONNABORTED" || /timeout/i.test(String(error?.message || ""))
        ? "Hết thời gian chờ tạo bản xem trước PDF. Vui lòng thử lại."
        : error?.userMessage || "Không thể tải bản xem trước PDF để ký.";
    renderContractSignErrors(apiErrors.length ? apiErrors : [body?.message || fallbackMsg], { allowRetry: true });
  }

  const savedPng = await savedSigPromise;
  contractSignaturePad.savedSignaturePng = savedPng || "";
  if (savedPng) {
    await drawImageOnContractSignaturePad(savedPng);
    contractSignaturePad.usingSavedTemplate = true;
    contractSignaturePad.applied = true;
    if (!previewFailed) {
      await snapContractSignPlacementToPartyA({ scroll: true });
    }
    updateContractSignatureModeUI("saved_applied");
  } else {
    contractSignaturePad.usingSavedTemplate = false;
    contractSignaturePad.applied = false;
    syncContractSignPlacementImage();
    updateContractSignatureModeUI("empty");
  }
};

const closeContractSignModal = () => {
  resetContractSignPreview();
  closeModal("modal-contract-sign");
};

const confirmContractSign = async () => {
  if (!state.detailContract || !state.detailSigning?.can_sign) return;

  if (state.signPreview?.loading) {
    renderContractSignErrors(["Bản xem trước PDF đang được tải, vui lòng đợi trong giây lát."]);
    return;
  }

  // If the Director drew directly on the pad and clicked "Xác nhận ký" without clicking "Xác nhận chữ ký" first,
  // automatically place it under "ĐẠI DIỆN BÊN A" right away.
  if (contractSignaturePad.hasInk && !contractSignaturePad.applied) {
    await applyDrawnSignatureToPartyA();
  }

  const confirmInput = document.getElementById("contractConfirmSignCheck");
  const signatureData = getContractSignatureData();
  const placement = getContractSignaturePlacementPayload();
  const previewReady = Boolean(
    state.signPreview?.sourceHash &&
    state.signPreview?.previewToken &&
    state.signPreview?.renderComplete &&
    placement,
  );
  const errors = [];
  if (!previewReady) {
    errors.push("Bản xem trước PDF chưa sẵn sàng để ký. Vui lòng bấm \"Tải lại PDF\" rồi thử lại.");
  }
  if (!signatureData) errors.push("Vui lòng ký vào khung chữ ký trước khi xác nhận");
  if (!confirmInput?.checked) errors.push("Vui lòng xác nhận trước khi ký hợp đồng");
  if (errors.length) {
    renderContractSignErrors(errors, { allowRetry: !previewReady });
    return;
  }

  const button = document.getElementById("btnConfirmContractSign");
  if (button) button.disabled = true;
  renderContractSignErrors([]);

  try {
    const saveTplCheck = document.getElementById("contractSaveSignatureTemplateCheck");
    if (saveTplCheck?.checked && !contractSignaturePad.usingSavedTemplate && signatureData) {
      await api.put("/signatures/me", { signature_data: signatureData }).catch(() => {});
    }

    const body = {
      confirm: true,
      signatureData,
      signaturePlacement: placement,
      previewHash: state.signPreview.sourceHash,
      previewToken: state.signPreview.previewToken,
      transactionRef: document.getElementById("contractSignTransactionRef")?.value.trim() || "",
    };
    if (state.signPreview.previewPath) body.previewPath = state.signPreview.previewPath;
    const response = await api.post(`/contracts/${state.detailContract.id}/sign`, body);
    showToast(response.data?.message || "Đã ký chính thức hợp đồng");
    closeContractSignModal();
    await refreshContractDetail("signing");
    await loadContracts(state.currentUser || getCurrentUser());
  } catch (error) {
    const apiErrors = error.response?.data?.errors || [];
    renderContractSignErrors(apiErrors.length ? apiErrors : [error.response?.data?.message || "Không thể ký hợp đồng. Vui lòng thử lại."]);
    showToast(error.response?.data?.message || "Không thể ký hợp đồng. Vui lòng thử lại.");
  } finally {
    if (button) button.disabled = false;
  }
};

const renderContractSigningRevisionErrors = (errors = []) => {
  const container = document.getElementById("contractSigningRevisionErrors");
  if (!container) return;

  if (!errors.length) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return;
  }

  container.classList.remove("hidden");
  container.innerHTML = `
    <ul class="list-disc pl-5 space-y-0.5 font-body-sm text-body-sm text-error">
      ${errors.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
    </ul>`;
};

const openContractSigningRevisionModal = () => {
  const contract = state.detailContract;
  const signing = state.detailSigning;
  if (!contract || !signing?.can_request_revision) return;

  setText("#contractSigningRevisionCode", contract.contract_code || "—");
  setText(
    "#contractSigningRevisionEmployee",
    `${contract.full_name || "—"}${contract.employee_code ? ` (${contract.employee_code})` : ""}`,
  );
  const reason = document.getElementById("contractSigningRevisionReason");
  const request = document.getElementById("contractSigningRevisionRequest");
  if (reason) reason.value = "";
  if (request) request.value = "";
  renderContractSigningRevisionErrors([]);
  openModal("modal-contract-signing-revision");
};

const closeContractSigningRevisionModal = () => {
  closeModal("modal-contract-signing-revision");
};

const confirmContractSigningRevision = async () => {
  if (!state.detailContract || !state.detailSigning?.can_request_revision) return;

  const rejectionReason =
    document.getElementById("contractSigningRevisionReason")?.value.trim() || "";
  const revisionRequest =
    document.getElementById("contractSigningRevisionRequest")?.value.trim() || "";
  const errors = [];
  if (!rejectionReason) errors.push("Vui lòng nhập lý do yêu cầu chỉnh sửa");
  if (!revisionRequest) errors.push("Vui lòng nhập nội dung cần chỉnh sửa");
  if (errors.length) {
    renderContractSigningRevisionErrors(errors);
    return;
  }

  const button = document.getElementById("btnConfirmContractSigningRevision");
  if (button) button.disabled = true;
  renderContractSigningRevisionErrors([]);

  try {
    const response = await api.post(
      `/contracts/${state.detailContract.id}/request-signing-revision`,
      { rejectionReason, revisionRequest },
    );
    showToast(response.data?.message || "Đã gửi yêu cầu chỉnh sửa cho HR");
    closeContractSigningRevisionModal();
    await refreshContractDetail("history");
    await loadContracts(state.currentUser || getCurrentUser());
  } catch (error) {
    const errors = error.response?.data?.errors || [];
    renderContractSigningRevisionErrors(
      errors.length
        ? errors
        : [
            error.response?.data?.message ||
              "Không thể gửi yêu cầu chỉnh sửa. Vui lòng thử lại.",
          ],
    );
    showToast(
      error.response?.data?.message ||
        "Không thể gửi yêu cầu chỉnh sửa. Vui lòng thử lại.",
    );
  } finally {
    if (button) button.disabled = false;
  }
};

const downloadContractOfficialFile = async () => {
  if (!state.detailContract) return;
  try {
    const response = await api.get(
      `/contracts/${state.detailContract.id}/official-file`,
      { responseType: "blob", params: { _: Date.now() } },
    );
    downloadBlobFile(
      new Blob([response.data]),
      state.detailSigning?.official_file?.file_name || "hop-dong-chinh-thuc.docx",
    );
  } catch (error) {
    showDetailFileError(error);
  }
};

const openRenewalCandidateDetail = (item) => {
  const source = item?.contract || {};
  const employee = item?.employee || {};
  const contract = {
    ...source,
    employee_id: employee.id,
    employee_code: employee.employee_code,
    full_name: employee.full_name,
    department_name: employee.department?.name,
    position_title: employee.position?.title,
  };

  state.detailContract = contract;
  renderContractDetail(contract);

  for (const id of ["contractDetailRenew"]) {
    const button = document.getElementById(id);
    if (!button) continue;
    button.hidden = true;
    button.classList.add("hidden");
    button.classList.remove("flex");
  }

  openModal("modal-contract-detail");
};

const showRenewalCandidateEmployee = (item) => {
  const employee = item?.employee || {};
  showToast(
    `${employee.full_name || "-"} (${employee.employee_code || "-"}) · ${employee.department?.name || "-"} · ${employee.position?.title || "-"}`,
    "info",
  );
};

const loadContracts = async (user) => {
  const activeUser = user || state.currentUser || getCurrentUser();
  if (state.contractsAbortController) {
    try {
      state.contractsAbortController.abort();
    } catch {}
  }
  const abortController = new AbortController();
  state.contractsAbortController = abortController;
  const sequence = ++state.requestSeq;
  hideNotice();
  renderTableLoading();

  try {
    const params = {};

    if (state.status !== "ALL") params.status = state.status;
    if (state.keyword) params.keyword = state.keyword;
    if (state.departmentId) params.department_id = state.departmentId;
    if (state.contractType) params.contract_type = state.contractType;

    const response = await api.get("/contracts", {
      params,
      signal: abortController.signal,
    });

    if (sequence !== state.requestSeq) return;

    const payload = response.data || {};

    state.contracts = Array.isArray(payload.contracts) ? payload.contracts : [];
    state.summary = payload.summary || state.summary;
    state.options = payload.filters || state.options;
    state.scope = payload.data_scope || "ALL";
    state.suggestedCode = payload.suggested_contract_code || state.suggestedCode;
    state.canManage =
      Boolean(payload.can_manage) &&
      hasPermission("HR.CONTRACT_MANAGE", activeUser) &&
      hasPermission("HR.PROFILE_MANAGE", activeUser);
    state.canRenew = canAccessContractRenewals(activeUser);
    state.canApprove = Boolean(payload.can_approve);
    state.canSign =
      Boolean(payload.can_sign) &&
      String(activeUser?.role_id || "").toUpperCase() === "DIRECTOR";
    state.currentUser = activeUser;

    renderDepartmentOptions();
    renderTypeOptions();
    renderSummary();
    renderRows();
    renderChips();
    renderPermissionControls();
    hydrateFormOptions();
    renderHeaderBadges(activeUser, state.contracts.length);
    applyStatusHeader();

    setText(
      "#contractsResultInfo",
      `Hiển thị ${state.contracts.length} / ${state.summary.total} hợp đồng trong phạm vi`,
    );
    setText(
      "#contractsUpdatedAt",
      `Cập nhật lúc ${new Date().toLocaleTimeString("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
      })}`,
    );

    const hashContractId = getContractIdFromHash();
    if (hashContractId && state.openedHashContractId !== hashContractId) {
      state.openedHashContractId = hashContractId;
      openContractDetail(hashContractId, "history");
    }
  } catch (error) {
    if (
      error?.code === "ERR_CANCELED" ||
      error?.name === "CanceledError" ||
      error?.name === "AbortError"
    ) {
      return;
    }
    if (sequence !== state.requestSeq) return;
    console.error("[contracts] loadContracts error:", error);

    const detail = error?.response?.data?.message || error?.message || "";
    const message =
      error.response?.data?.message ||
      (detail
        ? `Không thể tải danh sách hợp đồng (${detail}). Vui lòng thử lại.`
        : "Không thể tải danh sách hợp đồng. Vui lòng thử lại.");

    showNotice(message);
    renderTableError(message);
    setText("#contractsResultInfo", "Không thể tải dữ liệu");
  }
};

const setStatus = (user, status) => {
  if (!STATUS_META[status]) return;

  hideContractRenewalSection();
  state.status = status;

  const route = STATUS_META[status].route;
  if (window.location.hash !== route) {
    window.history.replaceState(null, "", route);
  }

  applyStatusHeader();
  loadContracts(user);
};

const clearFilter = (user, key) => {
  if (key === "all" || key === "status") {
    state.keyword = "";
    state.departmentId = "";
    state.contractType = "";

    const search = document.getElementById("contractSearch");
    const department = document.getElementById("filterContractDepartment");
    const type = document.getElementById("filterContractType");

    if (search) search.value = "";
    if (department) department.value = "";
    if (type) type.value = "";

    renderDepartmentOptions();
    renderTypeOptions();
    setStatus(user, "ALL");
    return;
  }

  if (key === "keyword") {
    state.keyword = "";
    const input = document.getElementById("contractSearch");
    if (input) input.value = "";
  }

  if (key === "department") {
    state.departmentId = "";
    const select = document.getElementById("filterContractDepartment");
    if (select) select.value = "";
  }

  if (key === "type") {
    state.contractType = "";
    const select = document.getElementById("filterContractType");
    if (select) select.value = "";
  }

  loadContracts(user);
};

const submitDraftForm = async (user, { submitForApproval = false } = {}) => {
  const submitButton = document.getElementById("contractFormSubmit");
  const approvalButton = document.getElementById("contractFormSubmitApproval");
  const activeButton = submitForApproval ? approvalButton : submitButton;
  const originalHtml = activeButton?.innerHTML || "";

  const valueOf = (id) =>
    String(document.getElementById(id)?.value || "").trim();

  const employeeId = valueOf("contractEmployee");
  const contractCode = valueOf("contractCode");
  const contractType = valueOf("contractTemplateType") || valueOf("contractType");
  const selectedTemplate = getTemplateForType(contractType);
  const startDate = valueOf("contractStart");
  const endDate = valueOf("contractEnd");
  const salary = valueOf("contractSalary");
  const allowance = valueOf("contractInsurance");
  const note = valueOf("contractNote");
  const templateId = selectedTemplate?.id ? String(selectedTemplate.id) : "";
  const file = getActiveUploadedFile();

  if (!employeeId && !state.selectedCandidateId && !state.selectedOfferId) {
    return setFormError("Vui lòng chọn người trúng tuyển hoặc nhân viên ký hợp đồng.", "contractEmployee");
  }
  if (!valueOf("contractEmployeeCode")) {
    return setFormError("Mã nhân viên không được để trống.", "contractEmployeeCode");
  }
  if (!valueOf("contractEmployeeName")) {
    return setFormError("Họ tên nhân viên không được để trống.", "contractEmployeeName");
  }
  if (!valueOf("contractDob")) {
    return setFormError("Ngày sinh nhân viên không được để trống.", "contractDob");
  }
  if (!valueOf("contractAddress")) {
    return setFormError("Địa chỉ nhân viên không được để trống.", "contractAddress");
  }
  if (!valueOf("contractPhone")) {
    return setFormError("Số điện thoại nhân viên không được để trống.", "contractPhone");
  }
  if (!contractCode) return setFormError("Mã hợp đồng không được để trống.", "contractCode");
  if (!contractType) return setFormError("Vui lòng chọn loại hợp đồng.", "contractTemplateType");
  if (!startDate) return setFormError("Vui lòng chọn ngày bắt đầu.", "contractStart");
  if (!isIndefiniteType(contractType) && !endDate) {
    return setFormError("Vui lòng chọn ngày kết thúc của hợp đồng.", "contractEnd");
  }
  if (endDate && endDate < startDate) {
    return setFormError("Ngày kết thúc phải sau ngày bắt đầu.", "contractEnd");
  }
  if (salary === "" || Number(salary) < 0) {
    return setFormError("Lương ký hợp đồng không hợp lệ.", "contractSalary");
  }
  if (submitForApproval && Number(salary) <= 0) {
    return setFormError("Lương ký hợp đồng phải lớn hơn 0 để gửi cho nhân viên ký.", "contractSalary");
  }
  if (allowance === "" || Number(allowance) < 0) {
    return setFormError("Lương đóng BHXH không hợp lệ.", "contractInsurance");
  }

  if (state.creationMethod === "FROM_TEMPLATE") {
    if (!templateId || !selectedTemplate?.has_file) {
      return setFormError("Không tìm thấy hợp đồng mẫu có sẵn cho loại hợp đồng này. Vui lòng thử lại hoặc chọn Upload file DOCX riêng.");
    }
  } else {
    if (!file) return setFormError("Vui lòng upload file hợp đồng DOCX.");
    if (!/\.docx$/i.test(file.name)) {
      return setFormError("Chỉ chấp nhận file hợp đồng định dạng .docx.");
    }
    if (file.size > 10 * 1024 * 1024) {
      return setFormError("File hợp đồng không được vượt quá 10MB.");
    }
  }

  const hiddenType = document.getElementById("contractType");
  if (hiddenType) hiddenType.value = contractType;

  const formData = new FormData();
  const fields = {
    employee_id: employeeId,
    ...(state.selectedCandidateId
      ? { candidate_id: String(state.selectedCandidateId) }
      : {}),
    ...(state.selectedOfferId
      ? { offer_id: String(state.selectedOfferId) }
      : {}),
    contract_code: contractCode,
    contract_type: contractType,
    start_date: startDate,
    end_date: isIndefiniteType(contractType) ? "" : endDate,
    base_salary: salary,
    allowance,
    creation_method: state.creationMethod,
    template_id: state.creationMethod === "FROM_TEMPLATE" ? templateId : "",
    employee_code: valueOf("contractEmployeeCode"),
    employee_name: valueOf("contractEmployeeName"),
    employee_dob: valueOf("contractDob"),
    employee_gender: valueOf("contractGender"),
    employee_address: valueOf("contractAddress"),
    employee_phone: valueOf("contractPhone"),
    employee_email: valueOf("contractEmail"),
    employee_department: valueOf("contractDepartmentName"),
    employee_position: valueOf("contractPositionName"),
    note,
  };

  Object.entries(fields).forEach(([key, fieldValue]) => {
    formData.append(key, fieldValue);
  });

  if (state.creationMethod === "UPLOAD_DOCX" && file) {
    formData.append("file", file);
  }

  try {
    setFormError("");
    if (submitButton) submitButton.disabled = true;
    if (approvalButton) approvalButton.disabled = true;
    if (activeButton) {
      activeButton.innerHTML = submitForApproval
        ? '<span class="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin"></span><span>Đang gửi NV ký...</span>'
        : '<span class="w-4 h-4 rounded-full border-2 border-on-primary border-t-transparent animate-spin"></span><span>Đang lưu...</span>';
    }

    const createRes = await api.post("/contracts/draft", formData, {
      headers: { "Content-Type": undefined },
    });

    if (state.selectedCandidateId || state.selectedOfferId) {
      state.selectedCandidateId = null;
      state.selectedCandidate = null;
      state.selectedOfferId = null;
      state.selectedOffer = null;
      void loadPendingHiredCandidates();
    }

    if (submitForApproval) {
      const createdId = Number(createRes.data?.contract_id || createRes.data?.id);
      if (!createdId) {
        closeModal("modal-contract-form");
        showToast("Đã lưu bản nháp nhưng không xác định được ID hợp đồng để gửi nhân viên ký");
        await loadContracts(user);
        return;
      }
      try {
        await api.post(`/contracts/${createdId}/send-to-employee`, {
          note: note || "HR tạo mới và gửi hợp đồng cho nhân viên xem xét và ký",
        });
        closeModal("modal-contract-form");
        showToast("Đã tạo hợp đồng và gửi cho nhân viên xem xét & ký");
        await loadContracts(user);
        return;
      } catch (submitErr) {
        const detailErrors = Array.isArray(submitErr.response?.data?.errors)
          ? submitErr.response.data.errors.join("; ")
          : "";
        const errMsg =
          detailErrors ||
          submitErr.response?.data?.message ||
          "Vui lòng gửi lại cho nhân viên trong danh sách";
        closeModal("modal-contract-form");
        showToast(`Đã lưu bản nháp nhưng chưa gửi nhân viên ký được: ${errMsg}`);
        await loadContracts(user);
        return;
      }
    }

    closeModal("modal-contract-form");
    showToast("Đã lưu hợp đồng ở dạng bản nháp");
    await loadContracts(user);
  } catch (error) {
    setFormError(
      error.response?.data?.message ||
        "Không thể lưu bản nháp hợp đồng. Vui lòng kiểm tra lại dữ liệu.",
    );
  } finally {
    if (submitButton) submitButton.disabled = false;
    if (approvalButton) approvalButton.disabled = false;
    if (activeButton) activeButton.innerHTML = originalHtml;
  }
};

const submitContractForm = async (event, user) => {
  event.preventDefault();

  if (state.formMode === "create") {
    await submitDraftForm(user);
    return;
  }

  const submitButton = document.getElementById("contractFormSubmit");
  const originalHtml = submitButton?.innerHTML || "";
  const employeeId = document.getElementById("contractEmployee")?.value;
  const contractCode = document.getElementById("contractCode")?.value.trim();
  const contractType = document.getElementById("contractType")?.value;
  const startDate = document.getElementById("contractStart")?.value;
  const endDate = document.getElementById("contractEnd")?.value;
  const signedSalary = document.getElementById("contractSalary")?.value;
  const insuranceSalary = document.getElementById("contractInsurance")?.value;
  const status = document.getElementById("contractStatus")?.value;
  const note = document.getElementById("contractNote")?.value.trim();

  if (state.formMode === "renew" && !state.formBaseContract) {
    setFormError("Vui lòng chọn hợp đồng cần gia hạn hoặc tái ký.");
    return;
  }

  if (!employeeId) return setFormError("Vui lòng chọn nhân viên ký hợp đồng.");
  if (!contractCode) return setFormError("Mã hợp đồng không được để trống.");
  if (!contractType) return setFormError("Vui lòng chọn loại hợp đồng.");
  if (!startDate) return setFormError("Vui lòng chọn ngày bắt đầu.");
  if (!isIndefiniteType(contractType) && !endDate) {
    return setFormError("Vui lòng chọn ngày kết thúc của hợp đồng.");
  }
  if (endDate && endDate < startDate) {
    return setFormError("Ngày kết thúc phải sau ngày bắt đầu.");
  }
  if (signedSalary === "" || Number(signedSalary) < 0) {
    return setFormError("Lương ký hợp đồng không hợp lệ.");
  }
  if (insuranceSalary === "" || Number(insuranceSalary) < 0) {
    return setFormError("Lương đóng BHXH không hợp lệ.");
  }

  const payload = {
    employee_id: Number(employeeId),
    contract_code: contractCode,
    contract_type: contractType,
    start_date: startDate,
    end_date: isIndefiniteType(contractType) ? null : endDate,
    signed_salary: Number(signedSalary),
    insurance_salary: Number(insuranceSalary),
    status,
    note: note || null,
  };

  if (state.formMode === "renew" && state.formBaseContract) {
    payload.replaces_contract_id = state.formBaseContract.id;
  }

  try {
    setFormError("");
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.innerHTML =
        '<span class="w-4 h-4 rounded-full border-2 border-on-primary border-t-transparent animate-spin"></span><span>Đang lưu...</span>';
    }

    await api.post("/contracts", payload);

    closeModal("modal-contract-form");
    showToast(
      state.formMode === "renew"
        ? "Đã tạo hợp đồng gia hạn thành công"
        : "Đã tạo hợp đồng lao động thành công",
    );
    await loadContracts(user);
  } catch (error) {
    setFormError(
      error.response?.data?.message ||
        "Không thể lưu hợp đồng. Vui lòng kiểm tra lại dữ liệu.",
    );
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.innerHTML = originalHtml;
    }
  }
};

const confirmTerminate = async (user) => {
  if (!state.terminateContract) {
    setTerminateError("Vui lòng chọn hợp đồng cần chấm dứt.");
    return;
  }

  const button = document.getElementById("terminateConfirm");
  const originalHtml = button?.innerHTML || "";

  try {
    setTerminateError("");

    if (button) {
      button.disabled = true;
      button.innerHTML =
        '<span class="w-4 h-4 rounded-full border-2 border-on-error border-t-transparent animate-spin"></span><span>Đang xử lý...</span>';
    }

    await api.put(`/contracts/${state.terminateContract.id}/terminate`);

    closeModal("modal-contract-terminate");
    showToast("Đã chấm dứt hợp đồng lao động");
    state.terminateContract = null;
    await loadContracts(user);
  } catch (error) {
    setTerminateError(
      error.response?.data?.message ||
        "Không thể chấm dứt hợp đồng. Vui lòng thử lại.",
    );
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = originalHtml;
    }
  }
};

const bindEvents = (user) => {
  document.querySelectorAll("[data-contract-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      setStatus(user, button.getAttribute("data-contract-tab"));
    });
  });

  document.querySelectorAll("[data-contract-status]").forEach((card) => {
    card.addEventListener("click", () => {
      setStatus(user, card.getAttribute("data-contract-status"));
    });
  });

  document.getElementById("contractSearch")?.addEventListener("input", (event) => {
    const value = event.target.value;

    window.clearTimeout(state.searchTimer);
    state.searchTimer = window.setTimeout(() => {
      state.keyword = value.trim();
      loadContracts(user);
    }, 300);
  });

  document
    .getElementById("filterContractDepartment")
    ?.addEventListener("change", (event) => {
      state.departmentId = event.target.value;
      loadContracts(user);
    });

  document
    .getElementById("filterContractType")
    ?.addEventListener("change", (event) => {
      state.contractType = event.target.value;
      loadContracts(user);
    });

  document
    .getElementById("btnResetContractFilters")
    ?.addEventListener("click", () => clearFilter(user, "all"));

  document
    .getElementById("btnRefreshContracts")
    ?.addEventListener("click", () => loadContracts(user));

  document
    .getElementById("btnCreateContract")
    ?.addEventListener("click", openCreateForm);

  document
    .getElementById("btnContractAppendices")
    ?.addEventListener("click", () => {
      window.location.hash = "#/phu-luc-hop-dong";
    });

  document
    .getElementById("btnRenewContract")
    ?.addEventListener("click", openRenewalListModal);

  document
    .getElementById("btnTerminateContract")
    ?.addEventListener("click", openTerminatePicker);

  document.getElementById("contractsChips")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-clear-contract-filter]");
    if (!button) return;
    clearFilter(user, button.getAttribute("data-clear-contract-filter"));
  });

  const runBatchContractAction = async ({
    buttonId,
    predicate,
    emptyMessage,
    loadingLabel,
    endpointSuffix,
    note,
    successMessage,
    fallbackError,
  }) => {
    const selectedRows = state.contracts.filter(
      (c) => state.selectedContractIds.has(String(c.id)) && predicate(c),
    );
    const ids = selectedRows.map((c) => String(c.id));
    if (!ids.length) {
      showToast(emptyMessage);
      return;
    }

    const batchBtn = document.getElementById(buttonId);
    const originalHtml = batchBtn?.innerHTML || "";
    if (batchBtn) {
      batchBtn.disabled = true;
      batchBtn.innerHTML = `<span class="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin"></span><span>${escapeHtml(loadingLabel)}</span>`;
    }

    try {
      const results = await Promise.allSettled(
        ids.map((id) => api.post(`/contracts/${id}/${endpointSuffix}`, { note })),
      );
      const okCount = results.filter((r) => r.status === "fulfilled").length;
      const failCount = results.length - okCount;
      state.selectedContractIds.clear();
      await loadContracts(user);
      if (failCount === 0) {
        showToast(successMessage(okCount));
      } else {
        const firstErr = results.find((r) => r.status === "rejected")?.reason;
        const detailErrors = Array.isArray(firstErr?.response?.data?.errors)
          ? firstErr.response.data.errors.join("; ")
          : "";
        const reason =
          detailErrors || firstErr?.response?.data?.message || fallbackError;
        showToast(`Xử lý thành công ${okCount}/${results.length} hợp đồng. Lỗi: ${reason}`);
      }
    } finally {
      if (batchBtn) {
        batchBtn.innerHTML = originalHtml;
        syncBatchSelectionUI();
      }
    }
  };

  document.getElementById("contractsSelectAll")?.addEventListener("change", (event) => {
    const checked = Boolean(event.target.checked);
    const selectableIds = state.contracts.filter(isContractBatchSelectable).map((c) => String(c.id));
    if (checked) {
      selectableIds.forEach((id) => state.selectedContractIds.add(id));
    } else {
      selectableIds.forEach((id) => state.selectedContractIds.delete(id));
    }
    renderRows();
  });

  document.getElementById("btnSelectAllSubmittable")?.addEventListener("click", () => {
    const selectableIds = state.contracts.filter(isContractBatchSelectable).map((c) => String(c.id));
    if (!selectableIds.length) return;
    const allSelected = selectableIds.every((id) => state.selectedContractIds.has(id));
    if (allSelected) {
      state.selectedContractIds.clear();
    } else {
      selectableIds.forEach((id) => state.selectedContractIds.add(id));
    }
    renderRows();
  });

  document.getElementById("btnClearContractSelection")?.addEventListener("click", () => {
    state.selectedContractIds.clear();
    renderRows();
  });

  document.getElementById("btnBatchSendToEmployee")?.addEventListener("click", () =>
    runBatchContractAction({
      buttonId: "btnBatchSendToEmployee",
      predicate: isContractSendableToEmployee,
      emptyMessage: "Vui lòng chọn ít nhất 1 hợp đồng nháp/cần sửa để gửi nhân viên ký",
      loadingLabel: "Đang gửi NV...",
      endpointSuffix: "send-to-employee",
      note: "HR gửi hợp đồng cho nhân viên xem xét & ký",
      successMessage: (okCount) => `Đã gửi ${okCount} hợp đồng cho nhân viên ký`,
      fallbackError: "Một số hợp đồng chưa đủ điều kiện gửi nhân viên ký",
    }),
  );

  document.getElementById("btnBatchSubmitApproval")?.addEventListener("click", () =>
    runBatchContractAction({
      buttonId: "btnBatchSubmitApproval",
      predicate: isContractSubmittable,
      emptyMessage: "Vui lòng chọn ít nhất 1 hợp đồng đã được nhân viên ký để gửi Giám đốc duyệt",
      loadingLabel: "Đang gửi duyệt...",
      endpointSuffix: "submit-approval",
      note: "HR gửi duyệt lên Giám đốc",
      successMessage: (okCount) => `Đã gửi duyệt thành công ${okCount} hợp đồng lên Giám đốc`,
      fallbackError: "Một số hợp đồng chưa đủ điều kiện gửi Giám đốc duyệt",
    }),
  );

  document.getElementById("contractsBody")?.addEventListener("change", (event) => {
    const checkbox = event.target.closest("[data-contract-select]");
    if (!checkbox) return;
    const id = String(checkbox.getAttribute("data-contract-select") || "");
    if (!id) return;
    if (checkbox.checked) {
      state.selectedContractIds.add(id);
    } else {
      state.selectedContractIds.delete(id);
    }
    const row = checkbox.closest("tr");
    if (row) row.classList.toggle("bg-primary-fixed/25", checkbox.checked);
    syncBatchSelectionUI();
  });

  document.getElementById("contractsBody")?.addEventListener("click", (event) => {
    if (
      event.target.closest("[data-contract-select]") ||
      event.target.closest("[data-contract-checkbox-cell]")
    ) {
      return;
    }

    if (event.target.closest("[data-contract-retry]")) {
      loadContracts(user);
      return;
    }

    const button = event.target.closest("[data-contract-action]");
    const row = event.target.closest("tr[data-contract-id]");
    const contractId = button
      ? button.getAttribute("data-contract-id")
      : row?.getAttribute("data-contract-id");

    if (!contractId) return;

    const contract = [
      ...state.contracts,
      ...(state.options.renewable_contracts || []),
    ].find((item) => String(item.id) === String(contractId));
    if (!contract) return;

    const action = button?.getAttribute("data-contract-action") || "view";

    if (action === "view") {
      const isSignedContract =
        state.status === "SIGNED" ||
        String(contract.approval_status || "").toUpperCase() === "SIGNED";
      openContractDetail(contract.id, isSignedContract ? "signing" : "info");
    } else if (action === "send-employee") {
      openContractSendEmployeeModal(contract);
    } else if (action === "submit-approval") {
      openContractDetail(contract.id, "history");
    } else if (action === "review" || action === "rework") {
      openContractDetail(contract.id, "file");
    } else if (action === "sign") {
      openContractDetail(contract.id, "signing");
    } else if (action === "renew") {
      closeContractDetail();
      openRenewForm(contract);
    }
  });

  document.getElementById("contractForm")?.addEventListener("submit", (event) => {
    submitContractForm(event, user);
  });

  document
    .getElementById("contractFormSubmitApproval")
    ?.addEventListener("click", (event) => {
      event.preventDefault();
      if (state.formMode === "create") {
        submitDraftForm(user, { submitForApproval: true });
      }
    });

  document.getElementById("contractFormDepartment")?.addEventListener("change", (event) => {
    populateEmployeeOptions(event.target.value);
    applyEmployeeSelection("");
  });

  let candidateSearchTimer = null;
  document.getElementById("hiredCandidateSearch")?.addEventListener("input", (event) => {
    state.hiredCandidatesSearch = event.target.value || "";
    window.clearTimeout(candidateSearchTimer);
    candidateSearchTimer = window.setTimeout(() => {
      void loadPendingHiredCandidates(state.hiredCandidatesSearch);
    }, 250);
  });

  document
    .getElementById("btnRefreshHiredCandidates")
    ?.addEventListener("click", () => {
      void loadPendingHiredCandidates(state.hiredCandidatesSearch);
    });

  document
    .getElementById("hiredCandidatesTableBody")
    ?.addEventListener("click", async (event) => {
      const offerBtn = event.target.closest("[data-select-recruitment-offer]");
      if (offerBtn) {
        const offerId = Number(offerBtn.getAttribute("data-select-recruitment-offer"));
        const offer = (state.recruitmentOffers || []).find(
          (item) => Number(item.id) === offerId,
        );
        if (offer) mapOfferToContractForm(offer);
        return;
      }

      const cancelOfferBtn = event.target.closest("[data-cancel-recruitment-offer]");
      if (cancelOfferBtn) {
        const offerId = Number(cancelOfferBtn.getAttribute("data-cancel-recruitment-offer"));
        if (!window.confirm("Xác nhận hủy trúng tuyển ứng viên này trước khi tạo hợp đồng?")) return;
        try {
          await api.patch(`/api/recruitment/offers/${offerId}/status`, { offer_status: "cancelled" });
          showToast("Đã hủy trúng tuyển ứng viên.");
          void loadPendingHiredCandidates(state.hiredCandidatesSearch);
        } catch (err) {
          showToast(err?.response?.data?.message || "Không thể hủy trúng tuyển.");
        }
        return;
      }

      const btn = event.target.closest("[data-select-hired-candidate]");
      if (!btn) return;
      const candId = Number(btn.getAttribute("data-select-hired-candidate"));
      const candidate = (state.hiredCandidates || []).find(
        (item) => Number(item.id) === candId,
      );
      if (candidate) mapCandidateToContractForm(candidate);
    });

  document
    .getElementById("btnSwitchHiredCandidate")
    ?.addEventListener("click", clearSelectedCandidate);

  document.getElementById("contractEmployee")?.addEventListener("change", (event) => {
    applyEmployeeSelection(event.target.value);
  });

  document.querySelectorAll('input[name="contractCreationMethod"]').forEach((radio) => {
    radio.addEventListener("change", (event) => {
      state.creationMethod = event.target.value;
      syncCreationMethodUI();
      setFormError("");
    });
  });

  document
    .getElementById("contractTemplateType")
    ?.addEventListener("change", syncSelectedTemplateType);

  document
    .getElementById("contractFileInput")
    ?.addEventListener("change", () => {
      state.uploadedCustomFile = null;
      renderUploadedFileCard();
    });

  document
    .getElementById("btnViewUploadedDocx")
    ?.addEventListener("click", openUploadedDocxViewer);

  document
    .getElementById("btnEditUploadedDocx")
    ?.addEventListener("click", openUploadedDocxEditor);

  document
    .getElementById("btnViewTemplateFile")
    ?.addEventListener("click", loadTemplatePreview);

  document
    .getElementById("btnEditTemplateFile")
    ?.addEventListener("click", () => openTemplateDocument("edit"));

  document
    .getElementById("btnSaveTemplateFile")
    ?.addEventListener("click", () => downloadTemplateFile());

  document.getElementById("contractType")?.addEventListener("change", () => {
    syncEndDateState({ compute: true, typeChanged: true });
  });

  document.getElementById("contractStart")?.addEventListener("change", () => {
    syncEndDateState({ compute: true, typeChanged: false });
  });

  document.getElementById("contractEnd")?.addEventListener("input", (event) => {
    delete event.target.dataset.autoFilled;
  });

  document.getElementById("contractBase")?.addEventListener("change", (event) => {
    const contract = getRenewableContracts().find(
      (item) => String(item.id) === String(event.target.value),
    );

    if (!contract) {
      state.formBaseContract = null;
      return;
    }

    fillRenewFields(contract, { showBase: true });
  });

  document
    .getElementById("terminateContractSelect")
    ?.addEventListener("change", (event) => {
      const contract = getTerminableContracts().find(
        (item) => String(item.id) === String(event.target.value),
      );

      state.terminateContract = contract || null;
      renderTerminateSummary(contract);
    });

  document
    .getElementById("contractFormClose")
    ?.addEventListener("click", () => closeModal("modal-contract-form"));
  document
    .getElementById("contractFormCancel")
    ?.addEventListener("click", () => closeModal("modal-contract-form"));
  document
    .getElementById("terminateClose")
    ?.addEventListener("click", () => closeModal("modal-contract-terminate"));
  document
    .getElementById("terminateCancel")
    ?.addEventListener("click", () => closeModal("modal-contract-terminate"));
  document
    .getElementById("terminateConfirm")
    ?.addEventListener("click", () => confirmTerminate(user));

  document
    .getElementById("contractDetailClose")
    ?.addEventListener("click", closeContractDetail);
  document
    .getElementById("contractDetailDismiss")
    ?.addEventListener("click", closeContractDetail);
  document
    .getElementById("contractDetailRenew")
    ?.addEventListener("click", () => {
      const contract = state.detailContract;
      if (!contract) return;
      closeContractDetail();
      openRenewForm(contract);
    });
  document.querySelectorAll("[data-contract-detail-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      const nextTab = button.dataset.contractDetailTab || "info";
      if (nextTab !== "file" && state.detailTab === "file") {
        destroyDocumentViewer();
      }
      state.detailTab = nextTab;
      state.detailError = "";
      renderContractDetail();
      if (nextTab === "file" && (state.detailFile || state.detailSigning?.official_file)) {
        loadDocumentViewer("view");
      }
      if (nextTab === "signing" && (state.detailSigning?.official_file || state.detailSigning?.employee_signature)) {
        loadOfficialPdfViewer();
      }
    });
  });

  document
    .getElementById("modal-contract-detail")
    ?.addEventListener("click", (event) => {
      if (event.target.closest("[data-detail-retry]")) {
        refreshContractDetail();
        return;
      }

      const leavingViewBtn = event.target.closest("[data-leaving-view-tab]");
      if (leavingViewBtn) {
        const targetTab = leavingViewBtn.getAttribute("data-leaving-view-tab");
        if (targetTab) {
          const tabBtn = document.querySelector(`[data-contract-detail-tab="${targetTab}"]`);
          if (tabBtn) tabBtn.click();
        }
        return;
      }

      const openReplacementBtn = event.target.closest("[data-open-contract-id]");
      if (openReplacementBtn) {
        const nextId = Number(openReplacementBtn.dataset.openContractId);
        if (nextId > 0) openContractDetail(nextId, "info");
        return;
      }

      if (event.target.closest("#contractDetailApprove")) {
        openContractReviewModal("APPROVE");
        return;
      }

      if (event.target.closest("#contractDetailReject")) {
        openContractReviewModal("REJECT");
        return;
      }

      if (event.target.closest("#contractDetailSign")) {
        openContractSignModal();
        return;
      }

      if (event.target.closest("#contractDetailRequestSigningRevision")) {
        openContractSigningRevisionModal();
        return;
      }

      if (event.target.closest('[data-detail-file-action="download-official"]')) {
        downloadContractOfficialFile();
        return;
      }

      if (event.target.closest('[data-signing-action="download-official"]')) {
        downloadContractOfficialFile();
        return;
      }

      if (event.target.closest('[data-signing-action="reload-official"]')) {
        loadOfficialPdfViewer({ force: true });
        return;
      }

      if (event.target.closest('[data-signing-action="open-official"]')) {
        if (state.detailOfficialViewer?.url) {
          window.open(state.detailOfficialViewer.url, "_blank", "noopener,noreferrer");
        }
        return;
      }

      if (event.target.closest("#btnPickContractFile")) {
        document.getElementById("contractFileUploadInput")?.click();
        return;
      }

      if (event.target.closest("#btnSendContractToEmployee")) {
        openContractSendEmployeeModal();
        return;
      }

      if (event.target.closest("#contractDetailSendToEmployee") || event.target.closest("[data-detail-send-employee]")) {
        openContractSendEmployeeModal();
        return;
      }

      if (event.target.closest("#btnSubmitContractApproval") || event.target.closest("#contractDetailSubmitApproval")) {
        openContractSubmitModal();
        return;
      }

      const reworkBtn = event.target.closest("[data-rework-action]");
      if (reworkBtn) {
        const reworkAction = reworkBtn.dataset.reworkAction;
        if (reworkAction === "edit-info") {
          state.detailTab = "info";
          state.detailEditingInfo = true;
          renderContractDetail();
        } else if (reworkAction === "edit-docx") {
          state.detailTab = "file";
          renderContractDetail();
          openContractDetailDocxEditor();
        } else if (reworkAction === "upload-file") {
          state.detailTab = "file";
          renderContractDetail();
          window.setTimeout(() => document.getElementById("contractFileUploadInput")?.click(), 0);
        }
        return;
      }

      if (event.target.closest("#btnToggleContractInfoEdit")) {
        state.detailEditingInfo = !state.detailEditingInfo;
        renderContractDetail();
        return;
      }

      if (event.target.closest("#btnCancelContractInfoEdit")) {
        state.detailEditingInfo = false;
        renderContractDetail();
        return;
      }

      if (event.target.closest("#btnSaveInfoAndEditDocx")) {
        saveContractDetailInfo(null, { openDocxAfter: true });
        return;
      }

      const viewerAction = event.target.closest("[data-viewer-action]");
      if (viewerAction) {
        adjustDocumentViewer(viewerAction.dataset.viewerAction);
        return;
      }

      const versionAction = event.target.closest("[data-version-action]");
      if (versionAction) {
        handleVersionAction(
          versionAction.dataset.versionAction,
          versionAction.dataset.versionId,
        );
        return;
      }

      const fileAction = event.target.closest("[data-detail-file-action]");
      if (!fileAction) return;

      if (fileAction.dataset.detailFileAction === "view") {
        viewContractDetailFile();
      } else if (fileAction.dataset.detailFileAction === "download") {
        downloadContractDetailFile();
      } else if (fileAction.dataset.detailFileAction === "preview-generated") {
        previewGeneratedDetailContract(fileAction);
      } else if (fileAction.dataset.detailFileAction === "export-docx") {
        exportGeneratedDetailContract("docx", fileAction);
      } else if (fileAction.dataset.detailFileAction === "export-pdf") {
        exportGeneratedDetailContract("pdf", fileAction);
      }
    });

  document
    .getElementById("modal-contract-detail")
    ?.addEventListener("change", (event) => {
      if (event.target.id === "contractFileUploadInput") {
        const file = event.target.files?.[0] || null;
        event.target.value = "";
        uploadContractDetailFile(file);
        return;
      }
      if (event.target.id === "contractDetailEditType") {
        const endInput = document.getElementById("contractDetailEditEndDate");
        if (!endInput) return;
        const noEndDate = ["INDEFINITE", "FREELANCE"].includes(String(event.target.value || "").toUpperCase());
        endInput.disabled = noEndDate;
        if (noEndDate) endInput.value = "";
      }
    });

  document
    .getElementById("modal-contract-detail")
    ?.addEventListener("submit", (event) => {
      if (event.target.id === "contractDetailInfoEditForm") {
        saveContractDetailInfo(event, { openDocxAfter: false });
      }
    });

  document
    .getElementById("btnCloseContractSendEmployee")
    ?.addEventListener("click", closeContractSendEmployeeModal);
  document
    .getElementById("btnCancelContractSendEmployee")
    ?.addEventListener("click", closeContractSendEmployeeModal);
  document
    .getElementById("btnConfirmContractSendEmployee")
    ?.addEventListener("click", confirmContractSendEmployee);
  document
    .getElementById("modal-contract-send-employee")
    ?.addEventListener("click", (event) => {
      if (event.target.id === "modal-contract-send-employee") {
        closeContractSendEmployeeModal();
      }
    });

  document
    .getElementById("btnCloseContractSubmit")
    ?.addEventListener("click", closeContractSubmitModal);
  document
    .getElementById("btnCancelContractSubmit")
    ?.addEventListener("click", closeContractSubmitModal);
  document
    .getElementById("btnConfirmContractSubmit")
    ?.addEventListener("click", confirmContractSubmission);
  document
    .getElementById("modal-contract-submit-approval")
    ?.addEventListener("click", (event) => {
      if (event.target.id === "modal-contract-submit-approval") {
        closeContractSubmitModal();
      }
    });

  document
    .getElementById("btnCloseContractReview")
    ?.addEventListener("click", closeContractReviewModal);
  document
    .getElementById("btnCancelContractReview")
    ?.addEventListener("click", closeContractReviewModal);
  document
    .getElementById("btnConfirmContractReview")
    ?.addEventListener("click", confirmContractReview);
  document
    .getElementById("modal-contract-review")
    ?.addEventListener("click", (event) => {
      if (event.target.id === "modal-contract-review") {
        closeContractReviewModal();
      }
    });

  document
    .getElementById("btnCloseContractSign")
    ?.addEventListener("click", closeContractSignModal);
  document
    .getElementById("btnCancelContractSign")
    ?.addEventListener("click", closeContractSignModal);
  document
    .getElementById("btnContractSignPrevPage")
    ?.addEventListener("click", () => {
      setContractSignPreviewPage(state.signPreview.page - 1).catch(() => {});
    });
  document
    .getElementById("btnContractSignNextPage")
    ?.addEventListener("click", () => {
      setContractSignPreviewPage(state.signPreview.page + 1).catch(() => {});
    });
  document
    .getElementById("btnContractSignZoomOut")
    ?.addEventListener("click", () => {
      setContractSignPreviewZoom(state.signPreview.scale - 0.1).catch(() => {});
    });
  document
    .getElementById("btnContractSignZoomIn")
    ?.addEventListener("click", () => {
      setContractSignPreviewZoom(state.signPreview.scale + 0.1).catch(() => {});
    });
  document
    .getElementById("btnContractSignFitWidth")
    ?.addEventListener("click", () => {
      fitContractSignPreviewWidth().catch(() => {});
    });
  document
    .getElementById("btnReloadContractSignPreview")
    ?.addEventListener("click", () => {
      reloadContractSignPreview();
    });
  document
    .getElementById("btnSnapSignPartyA")
    ?.addEventListener("click", () => {
      snapContractSignPlacementToPartyA({ scroll: true }).catch(() => {});
    });
  document
    .getElementById("btnUseSavedContractSignature")
    ?.addEventListener("click", () => {
      useSavedContractSignature().catch(() => {});
    });
  document
    .getElementById("btnApplyContractSignature")
    ?.addEventListener("click", () => {
      applyDrawnSignatureToPartyA().catch(() => {});
    });
  document
    .getElementById("btnClearContractSignature")
    ?.addEventListener("click", clearContractSignaturePad);
  document
    .getElementById("btnConfirmContractSign")
    ?.addEventListener("click", confirmContractSign);
  document
    .getElementById("modal-contract-sign")
    ?.addEventListener("click", (event) => {
      if (event.target.id === "modal-contract-sign") {
        closeContractSignModal();
      }
    });

  document
    .getElementById("btnCloseContractSigningRevision")
    ?.addEventListener("click", closeContractSigningRevisionModal);
  document
    .getElementById("btnCancelContractSigningRevision")
    ?.addEventListener("click", closeContractSigningRevisionModal);
  document
    .getElementById("btnConfirmContractSigningRevision")
    ?.addEventListener("click", confirmContractSigningRevision);
  document
    .getElementById("modal-contract-signing-revision")
    ?.addEventListener("click", (event) => {
      if (event.target.id === "modal-contract-signing-revision") {
        closeContractSigningRevisionModal();
      }
    });

  document.getElementById("modal-contract-form")?.addEventListener("click", (event) => {
    if (event.target.id === "modal-contract-form") closeModal("modal-contract-form");
  });

  document
    .getElementById("modal-contract-terminate")
    ?.addEventListener("click", (event) => {
      if (event.target.id === "modal-contract-terminate") {
        closeModal("modal-contract-terminate");
      }
    });

  document
    .getElementById("modal-contract-detail")
    ?.addEventListener("click", (event) => {
      if (event.target.id === "modal-contract-detail") {
        closeContractDetail();
      }
    });

  if (modalKeyHandler) document.removeEventListener("keydown", modalKeyHandler);
  modalKeyHandler = (event) => {
    if (event.key !== "Escape") return;
    if (document.getElementById("modal-template-editor")?.classList.contains("flex")) {
      closeTemplateEditor();
    }
    closeModal("modal-contract-form");
    closeModal("modal-contract-terminate");
    closeModal("modal-template-preview");
    closeContractSubmitModal();
    closeContractSendEmployeeModal();
    closeContractReviewModal();
    closeContractSignModal();
    closeContractSigningRevisionModal();
    closeContractDetail();
  };
  document.addEventListener("keydown", modalKeyHandler);
};

export const initContracts = (user = getCurrentUser(), status = "ALL") => {
  if (!user) {
    logout();
    return;
  }

  ensureViewMounted();
  resetContractRenewalSectionState();
  hideContractRenewalSection();

  if (!window.__HRM_SPA__) setupShell(user);

  state.status = STATUS_META[status] ? status : "ALL";
  state.openedHashContractId = null;
  state.keyword = "";
  state.departmentId = "";
  state.contractType = "";
  state.selectedContractIds.clear();
  state.canManage = false;
  state.canApprove = false;
  state.canSign = false;
  state.currentUser = user;

  const search = document.getElementById("contractSearch");
  const department = document.getElementById("filterContractDepartment");
  const type = document.getElementById("filterContractType");

  if (search) search.value = "";
  if (department) department.value = "";
  if (type) type.value = "";

  applyStatusHeader();
  renderHeaderBadges(user, 0);
  renderPermissionControls();
  bindEvents(user);
  loadContracts(user).then(async () => {
    const queryStr = String(window.location.hash || "").split("?")[1] || "";
    const params = new URLSearchParams(queryStr);
    const offerIdParam = Number(params.get("offer_id"));
    if (offerIdParam > 0) {
      try {
        const res = await api.get(`/api/recruitment/offers/${offerIdParam}`);
        const offer = res.data?.data;
        if (offer && offer.offer_status === "accepted" && offer.contract_status === "waiting") {
          openCreateForm();
          mapOfferToContractForm(offer);
        } else if (offer?.contract_status === "created") {
          showToast("Offer này đã được tạo hợp đồng trước đó.");
        }
      } catch {
        showToast("Không thể tải thông tin Offer để điền vào form hợp đồng.");
      }
    }
  });

  if (!contractOpenHandlerBound) {
    contractOpenHandlerBound = true;
    window.addEventListener("hrm:open-contract", (event) => {
      const contractId = Number(event.detail?.contractId);
      const tab = event.detail?.tab || "history";
      if (contractId) openContractDetail(contractId, tab);
    });
  }
};
