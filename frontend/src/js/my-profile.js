import myProfileHtml from "../pages/my-profile.html?raw";
import api from "../services/api.js";
import {
  getCurrentUser,
  hasAnyPermission,
  hasPermission,
  updateCurrentUser,
} from "../services/auth.service.js";
import { hasMinScope } from "../utils/rbac.js";
import {
  initContractRenewalEmployeeSection,
  renderContractRenewalEmployeeSection,
} from "./contract-renewals/employee.js";
import { renderManagerEvaluationSection } from "./contract-renewals/evaluation-templates.js";
import { initManagerEvaluationSection } from "./contract-renewals/evaluations.js";
import { bindFaceEnrollModal, openFaceEnrollModal, setupShell } from "./home.js";
import {
  createContractSignSession,
  fetchSavedUserSignature,
  saveUserSignatureTemplate,
} from "./components/contract-sign-widget.js";

const PROFILE_PERMISSION = "ESS.SELF_PROFILE";

const WORK_STATUS = {
  WORKING: { label: "Đang làm việc", classes: "bg-emerald-50 text-emerald-800" },
  MATERNITY: { label: "Nghỉ thai sản", classes: "bg-amber-50 text-amber-900" },
  RESIGNED: { label: "Đã nghỉ việc", classes: "bg-surface-container-high text-on-surface-variant" },
};

const CONTRACT_STATUS = {
  ACTIVE: { label: "Hiện hành", classes: "bg-emerald-50 text-emerald-800" },
  EXPIRING_SOON: { label: "Sắp hết hạn", classes: "bg-amber-50 text-amber-900" },
  EXPIRED: { label: "Quá hạn", classes: "bg-red-50 text-red-700" },
  TERMINATED: { label: "Đã chấm dứt", classes: "bg-surface-container-high text-on-surface-variant" },
  SIGNED: { label: "Đã ký chính thức", classes: "bg-emerald-50 text-emerald-800" },
  APPROVED: { label: "Đã duyệt (Chờ GĐ ký)", classes: "bg-blue-50 text-blue-800" },
  PENDING_EMPLOYEE_SIGN: { label: "Chờ bạn ký", classes: "bg-amber-100 text-amber-900" },
  EMPLOYEE_REVISION_REQUESTED: { label: "Đã yêu cầu bổ sung", classes: "bg-orange-50 text-orange-800" },
  EMPLOYEE_SIGNED: { label: "Bạn đã ký · Chờ duyệt", classes: "bg-sky-50 text-sky-800" },
  PENDING_SIGN: { label: "Chờ ký", classes: "bg-amber-50 text-amber-900" },
  PENDING_APPROVAL: { label: "Chờ Giám đốc duyệt", classes: "bg-amber-50 text-amber-900" },
  REJECTED: { label: "Bị từ chối", classes: "bg-red-50 text-red-700" },
  REWORKED: { label: "HR đã sửa · Chờ gửi lại", classes: "bg-indigo-50 text-indigo-800" },
  DRAFT: { label: "Nháp", classes: "bg-surface-container-high text-on-surface-variant" },
};

const CONTRACT_HISTORY_ACTION_META = {
  CREATE: { label: "Tạo hợp đồng", dot: "bg-outline" },
  EDIT_SAVE_DOCX: { label: "HR chỉnh sửa nội dung DOCX", dot: "bg-indigo-500" },
  SEND_TO_EMPLOYEE: { label: "HR gửi nhân viên xem xét & ký", dot: "bg-amber-500" },
  EMPLOYEE_SIGN: { label: "Nhân viên đã ký Bên B", dot: "bg-teal-500" },
  EMPLOYEE_REVISION_REQUEST: { label: "Nhân viên yêu cầu bổ sung", dot: "bg-orange-500" },
  SUBMIT_APPROVAL: { label: "HR trình Giám đốc phê duyệt", dot: "bg-blue-500" },
  DIRECTOR_APPROVE: { label: "Giám đốc phê duyệt", dot: "bg-emerald-500" },
  DIRECTOR_REJECT: { label: "Giám đốc từ chối", dot: "bg-red-500" },
  SIGN_OFFICIAL: { label: "Ký chính thức (Bên A)", dot: "bg-emerald-600" },
  SIGN_REVISION_REQUEST: { label: "Yêu cầu chỉnh sửa sau duyệt", dot: "bg-amber-600" },
  TERMINATE: { label: "Chấm dứt hợp đồng", dot: "bg-outline" },
  FILE_UPLOAD: { label: "Upload file hợp đồng", dot: "bg-blue-500" },
  FILE_REPLACE: { label: "HR cập nhật phiên bản file", dot: "bg-indigo-500" },
  FILE_DELETE: { label: "Xóa file hợp đồng", dot: "bg-red-500" },
};

const CONTRACT_SUBMISSION_STATUS_META = {
  PENDING_APPROVAL: { label: "Đang chờ duyệt", badge: "bg-blue-50 text-blue-700" },
  APPROVED: { label: "Đã duyệt", badge: "bg-emerald-50 text-emerald-700" },
  REJECTED: { label: "Bị từ chối", badge: "bg-red-50 text-red-700" },
  SUPERSEDED: { label: "Đã thay thế", badge: "bg-surface-container-high text-on-surface-variant" },
};

const ACTION_TYPE = {
  ONBOARDING: "Tiếp nhận / Onboarding",
  PROMOTION: "Bổ nhiệm",
  TRANSFER: "Điều chuyển",
  SALARY_REVIEW: "Điều chỉnh lương",
  MATERNITY_LEAVE: "Nghỉ thai sản",
  RESIGNATION: "Nghỉ việc",
};

const RECORD_TYPE = {
  REWARD: { label: "Khen thưởng", classes: "bg-emerald-50 text-emerald-800" },
  DISCIPLINE: { label: "Kỷ luật", classes: "bg-red-50 text-red-700" },
};

const RECORD_STATUS = {
  ACTIVE: { label: "Đang áp dụng", classes: "bg-emerald-50 text-emerald-800" },
  INACTIVE: { label: "Ngừng áp dụng", classes: "bg-surface-container-high text-on-surface-variant" },
  APPROVED: { label: "Đã duyệt", classes: "bg-emerald-50 text-emerald-800" },
  PENDING: { label: "Chờ duyệt", classes: "bg-amber-50 text-amber-900" },
};

const ROLE_LABELS = {
  SUPER_ADMIN: "Quản trị hệ thống (IT Admin)",
  DIRECTOR: "Ban Giám đốc (BOD / CEO)",
  HR_ADMIN: "Quản lý Nhân sự (HR)",
  CB_PAYROLL: "Chuyên viên C&B (Lương & BHXH)",
  OFFICE_ADMIN: "Quản lý Hành chính (Admin)",
  MANAGER: "Trưởng bộ phận (Manager)",
  EMPLOYEE: "Nhân viên (Employee)",
};

const state = {
  profile: null,
  bound: false,
  myContracts: [],
  signingContract: null,
  historyContractId: null,
  openedSignHashContractId: null,
  contractViewer: {
    contract: null,
    type: null,
    objectUrl: null,
    editor: null,
    scriptUrl: "",
    loading: false,
    error: "",
  },
};

const WORKFLOW_BADGE_STATES = new Set([
  "PENDING_EMPLOYEE_SIGN",
  "EMPLOYEE_REVISION_REQUESTED",
  "EMPLOYEE_SIGNED",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "SIGNED",
]);

const getSignContractIdFromHash = () => {
  const hash = String(window.location.hash || "");
  const queryIdx = hash.indexOf("?");
  if (queryIdx < 0) return null;
  const params = new URLSearchParams(hash.slice(queryIdx + 1));
  const id = Number(params.get("signContract") || params.get("contractId") || 0);
  return Number.isInteger(id) && id > 0 ? id : null;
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
  if (!year || !month || !day) return "—";
  return `${day}/${month}/${year}`;
};

const formatDateTime = (value) => {
  if (!value) return "—";
  const [date, time] = String(value).split(" ");
  return time ? `${formatDate(date)} ${time.slice(0, 5)}` : formatDate(date);
};

const formatCurrency = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (Number.isNaN(number)) return "—";
  return `${number.toLocaleString("vi-VN")} ₫`;
};

const formatSignedCurrency = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (Number.isNaN(number)) return "—";
  const sign = number > 0 ? "+" : number < 0 ? "-" : "";
  return `${sign}${Math.abs(number).toLocaleString("vi-VN")} ₫`;
};

const getInitials = (fullName) => {
  const parts = String(fullName || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (!parts.length) return "--";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[parts.length - 2][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const statusBadge = (map, value) => {
  const meta = map[value] || {
    label: value || "—",
    classes: "bg-surface-container-high text-on-surface-variant",
  };

  return `<span class="inline-flex items-center px-2 py-0.5 rounded font-label-sm text-label-sm font-semibold ${meta.classes}">${escapeHtml(meta.label)}</span>`;
};

const emptyRow = (colspan) =>
  `<tr><td class="px-space-sm py-4 text-center text-on-surface-variant" colspan="${colspan}">Chưa có dữ liệu</td></tr>`;

const showToast = (message, type = "success") => {
  document.getElementById("hrmToast")?.remove();

  const toast = document.createElement("div");
  toast.id = "hrmToast";
  toast.className = `fixed bottom-5 right-5 z-[200] max-w-sm rounded-lg px-4 py-3 font-body-sm text-body-sm shadow-lg ${type === "error"
    ? "bg-error text-on-error"
    : "bg-inverse-surface text-inverse-on-surface"
    }`;
  toast.textContent = message;
  document.body.appendChild(toast);

  window.setTimeout(() => toast.remove(), 2800);
};

const showNotice = (message) => {
  const notice = document.getElementById("profileNotice");
  if (!notice) return;

  notice.textContent = message;
  notice.className =
    "flex items-start gap-space-sm rounded-lg border border-error-container bg-error-container text-on-error-container px-space-md py-space-sm font-body-sm text-body-sm";
};

const hideNotice = () => {
  const notice = document.getElementById("profileNotice");
  if (!notice) return;

  notice.textContent = "";
  notice.className =
    "hidden items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm";
};

const setField = (name, value) => {
  document.querySelectorAll(`[data-field="${name}"]`).forEach((element) => {
    element.textContent = value === null || value === undefined || value === ""
      ? "—"
      : String(value);
  });
};

const renderProfile = (data) => {
  state.profile = data;

  const employee = data.employee || {};
  const workHistories = data.work_histories || [];
  const dependents = data.dependents || [];
  const rewards = data.rewards_disciplines || [];

  setField("employee_code", employee.employee_code);
  setField("full_name", employee.full_name);
  setField("gender", employee.gender);
  setField("dob", formatDate(employee.dob));
  setField("phone", employee.phone);
  setField("email", employee.email);
  setField("address", employee.address);
  setField("citizen_id", employee.citizen_id);
  setField("tax_code", employee.tax_code);
  setField("bank_account", employee.bank_account);
  setField("bank_name", employee.bank_name);
  setField("hire_date", formatDate(employee.hire_date));
  setField("work_status", WORK_STATUS[employee.work_status]?.label || employee.work_status);

  setField("department_name", employee.department_name);
  setField("department_code", employee.department_code);
  setField("position_title", employee.position_title);
  setField("position_code", employee.position_code);
  setField("grade_level", employee.grade_level);
  setField("job_description", employee.job_description || "Chưa cập nhật");
  setField("job_requirements", employee.job_requirements || "Chưa cập nhật");
  setField("base_salary", formatCurrency(employee.base_salary));
  setField("insurance_salary", formatCurrency(employee.insurance_salary));
  setField("position_allowance", formatCurrency(employee.position_allowance));
  setField("meal_fuel_allowance", formatCurrency(employee.meal_fuel_allowance));
  setField("dependents_count", `${Number(employee.dependents_count || 0)} người`);
  setField(
    "salary_range",
    employee.min_salary && employee.max_salary
      ? `${formatCurrency(employee.min_salary)} - ${formatCurrency(employee.max_salary)}`
      : "—",
  );

  document.getElementById("heroInitials").textContent = getInitials(employee.full_name);
  document.getElementById("heroFullName").textContent = employee.full_name || "—";
  document.getElementById("heroPosition").textContent = employee.position_title
    ? `${employee.position_title}${employee.position_code ? ` (${employee.position_code} • ${employee.grade_level || "—"})` : ""}`
    : "—";
  document.getElementById("heroDepartment").textContent = employee.department_name
    ? `${employee.department_name}${employee.department_code ? ` (${employee.department_code})` : ""}`
    : "—";

  const statusBadgeEl = document.getElementById("profileStatusBadge");
  const workStatus =
    WORK_STATUS[employee.work_status] || {
      label: employee.work_status || "Chưa xác định",
      classes: "bg-surface-container-high text-on-surface-variant",
    };
  statusBadgeEl.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded font-label-sm text-label-sm font-semibold ${workStatus.classes}`;
  statusBadgeEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-current opacity-70"></span>${escapeHtml(workStatus.label)}`;

  document.getElementById("profileEmployeeCodeBadge").textContent =
    `MÃ NV: ${employee.employee_code || "—"}`;

  document.getElementById("statWorkHistories").textContent = String(workHistories.length);
  document.getElementById("statDependents").textContent = String(
    dependents.filter((item) => item.status === "ACTIVE").length,
  );
  document.getElementById("statRewards").textContent = String(rewards.length);

  document.getElementById("workHistoriesCount").textContent = `${workHistories.length} bản ghi`;
  document.getElementById("dependentsCount").textContent = `${dependents.length} bản ghi`;
  document.getElementById("rewardsCount").textContent = `${rewards.length} bản ghi`;

  renderWorkHistories(workHistories);
  renderDependents(dependents);
  renderRewards(rewards);
};

const contractStatusValue = (row) => {
  if (row?.is_reworked) return "REWORKED";
  const workflowState = String(row?.approval_status || "").toUpperCase();
  if (WORKFLOW_BADGE_STATES.has(workflowState)) {
    if (workflowState === "SIGNED" && ["ACTIVE", "EXPIRING_SOON", "EXPIRED", "TERMINATED"].includes(row?.status)) {
      return row.status;
    }
    return workflowState;
  }
  return row?.status;
};

const updatePendingContractBanner = (rows = []) => {
  const banner = document.getElementById("myContractsPendingBanner");
  const titleEl = document.getElementById("myContractsPendingTitle");
  const descEl = document.getElementById("myContractsPendingDesc");
  const quickBtn = document.getElementById("btnQuickSignMyContract");
  if (!banner) return;

  const pendingRows = rows.filter((row) => row.can_sign);
  if (!pendingRows.length) {
    banner.classList.add("hidden");
    if (quickBtn) delete quickBtn.dataset.contractId;
    return;
  }

  const first = pendingRows[0];
  banner.classList.remove("hidden");
  if (titleEl) {
    titleEl.textContent =
      pendingRows.length > 1
        ? `Bạn có ${pendingRows.length} hợp đồng mới chờ xem xét & ký xác nhận`
        : `Hợp đồng ${first.contract_code || ""} đang chờ bạn xem xét & ký xác nhận`;
  }
  if (descEl) {
    descEl.textContent = `Loại: ${first.contract_type || "Hợp đồng lao động"} • Gửi ngày ${formatDateTime(first.employee_sent_at)}. Bấm Xem & Ký ngay để kiểm tra PDF và ký dưới mục Bên B.`;
  }
  if (quickBtn) {
    quickBtn.dataset.contractId = String(first.id);
  }
};

const renderContracts = (rows) => {
  const body = document.getElementById("contractsBody");
  if (!body) return;
  updatePendingContractBanner(rows);

  body.innerHTML = rows.length
    ? rows
      .map((row) => {
        const contractId = Number(row.id);
        const signedAt = row.official?.signed_at
          ? `Ký chính thức ngày ${formatDate(row.official.signed_at)}`
          : row.employee_signed_at
            ? `Bạn đã ký ngày ${formatDateTime(row.employee_signed_at)}`
            : row.employee_sent_at
              ? `HR gửi ngày ${formatDateTime(row.employee_sent_at)}`
              : "—";
        const revisionInfo =
          row.approval_status === "EMPLOYEE_REVISION_REQUESTED" && row.revision_request
            ? `<span class="block text-orange-800 text-xs mt-0.5">Yêu cầu bổ sung: ${escapeHtml(row.revision_request)}</span>`
            : "";

        return `
            <tr class="hover:bg-surface-container-low align-top ${row.can_sign ? "bg-amber-50/40" : ""}">
              <td class="px-space-sm py-2 font-mono whitespace-nowrap">${escapeHtml(row.contract_code)}</td>
              <td class="px-space-sm py-2">${escapeHtml(row.contract_type)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.start_date)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.end_date)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap font-semibold">${formatCurrency(row.signed_salary)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatCurrency(row.insurance_salary)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${statusBadge(CONTRACT_STATUS, contractStatusValue(row))}</td>
              <td class="px-space-sm py-2 min-w-[200px]">
                <span class="block">${escapeHtml(row.note || "—")}</span>
                <span class="block text-on-surface-variant text-xs">${escapeHtml(signedAt)}</span>
                ${revisionInfo}
              </td>
              <td class="px-space-sm py-2 whitespace-nowrap">
                <div class="flex items-center gap-1.5 flex-wrap">
                  ${row.can_sign ? `
                    <button
                      class="h-8 px-space-sm rounded bg-emerald-700 text-white hover:bg-emerald-800 font-label-sm text-label-sm inline-flex items-center gap-1"
                      data-sign-my-contract="${contractId}"
                      type="button"
                    >
                      <span class="material-symbols-outlined text-[16px]">draw</span>
                      Xem &amp; Ký
                    </button>
                  ` : ""}
                  ${row.has_official_file ? `
                    <button
                      class="h-8 px-space-sm rounded bg-surface-container text-on-surface hover:bg-surface-container-high font-label-sm text-label-sm inline-flex items-center gap-1"
                      data-view-my-contract="${contractId}"
                      type="button"
                    >
                      <span class="material-symbols-outlined text-[16px]">visibility</span>
                      Xem
                    </button>
                    <button
                      class="h-8 px-space-sm rounded bg-primary text-on-primary hover:opacity-90 font-label-sm text-label-sm inline-flex items-center gap-1"
                      data-download-my-contract="${contractId}"
                      type="button"
                    >
                      <span class="material-symbols-outlined text-[16px]">download</span>
                      Tải
                    </button>
                  ` : ""}
                  <button
                    class="h-8 px-space-sm rounded border border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container font-label-sm text-label-sm inline-flex items-center gap-1"
                    data-history-my-contract="${contractId}"
                    type="button"
                    title="Xem lịch sử duyệt và ký hợp đồng"
                  >
                    <span class="material-symbols-outlined text-[16px]">history</span>
                    Lịch sử duyệt
                  </button>
                </div>
              </td>
            </tr>
          `;
      })
      .join("")
    : emptyRow(9);
};

const loadMyContracts = async () => {
  const setCounts = (count) => {
    const stat = document.getElementById("statContracts");
    const label = document.getElementById("contractsCount");
    if (stat) stat.textContent = String(count);
    if (label) label.textContent = `${count} bản ghi`;
  };

  try {
    const response = await api.get("/contracts/mine");
    const contracts = Array.isArray(response.data?.contracts)
      ? response.data.contracts
      : [];

    state.myContracts = contracts;
    setCounts(contracts.length);
    renderContracts(contracts);

    const signTargetId = getSignContractIdFromHash();
    if (signTargetId && state.openedSignHashContractId !== signTargetId) {
      const target = contracts.find((item) => Number(item.id) === Number(signTargetId));
      if (target?.can_sign) {
        state.openedSignHashContractId = signTargetId;
        openMyContractSignModal(signTargetId);
      } else if (target?.has_official_file) {
        state.openedSignHashContractId = signTargetId;
        openMyContractViewer(signTargetId);
      }
    }
  } catch (error) {
    state.myContracts = [];
    setCounts(0);
    renderContracts([]);
    showToast(
      error.response?.data?.message || "Không thể tải danh sách hợp đồng",
      "error",
    );
  }
};

const destroyMyContractViewer = () => {
  const viewer = state.contractViewer;

  if (viewer.editor?.destroyEditor) {
    try {
      viewer.editor.destroyEditor();
    } catch { }
  }

  if (viewer.objectUrl) {
    window.URL.revokeObjectURL(viewer.objectUrl);
  }

  state.contractViewer = {
    contract: null,
    type: null,
    objectUrl: null,
    editor: null,
    scriptUrl: "",
    loading: false,
    error: "",
  };
};

const renderMyContractViewer = () => {
  const viewer = state.contractViewer;
  const title = document.getElementById("myContractViewerTitle");
  const subtitle = document.getElementById("myContractViewerSubtitle");
  const body = document.getElementById("myContractViewerBody");
  const downloadButton = document.getElementById("btnDownloadMyContract");
  if (!title || !subtitle || !body) return;

  const contract = viewer.contract;
  title.textContent = contract ? `Hợp đồng ${contract.contract_code}` : "Xem hợp đồng";
  subtitle.textContent = contract
    ? `${contract.contract_type || "—"} • ${contract.official?.file_name || "—"} • Ký ngày ${formatDate(contract.official?.signed_at)}`
    : "—";
  if (downloadButton) downloadButton.disabled = !contract;

  if (viewer.loading) {
    body.innerHTML = `<div class="flex h-full min-h-[320px] items-center justify-center gap-2 text-on-surface-variant font-body-sm text-body-sm"><span class="material-symbols-outlined animate-spin text-[20px]">progress_activity</span>Đang tải trình xem tài liệu...</div>`;
    return;
  }

  if (viewer.error) {
    body.innerHTML = `<div class="flex h-full min-h-[320px] flex-col items-center justify-center gap-2 p-space-md text-center"><span class="material-symbols-outlined text-[30px] text-outline">error</span><p class="font-body-sm text-body-sm text-error">${escapeHtml(viewer.error)}</p><button class="h-9 px-space-md rounded bg-primary text-on-primary font-label-md text-label-md" type="button" data-retry-my-contract-view>Thử lại</button></div>`;
    return;
  }

  if (viewer.type === "pdf") {
    body.innerHTML = `<iframe class="w-full h-full min-h-[420px] border-0" title="Xem hợp đồng chính thức" src="${escapeHtml(viewer.objectUrl || "")}"></iframe>`;
    return;
  }

  body.innerHTML = `<div id="myContractOnlyOfficeViewer" class="w-full h-full min-h-[420px]"></div>`;
};

let myContractOnlyOfficeScriptPromise = null;
let myContractOnlyOfficeScriptUrl = "";

const loadOnlyOfficeScriptForMyContract = (url) => {
  if (!url) {
    return Promise.reject(new Error("ONLYOFFICE chưa được cấu hình"));
  }
  if (window.DocsAPI?.DocEditor) {
    return Promise.resolve();
  }
  if (
    myContractOnlyOfficeScriptPromise &&
    myContractOnlyOfficeScriptUrl === url
  ) {
    return myContractOnlyOfficeScriptPromise;
  }

  document
    .querySelectorAll("script[data-onlyoffice-api='true']")
    .forEach((element) => element.remove());
  myContractOnlyOfficeScriptUrl = url;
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
    if (myContractOnlyOfficeScriptPromise === pending) {
      myContractOnlyOfficeScriptPromise = null;
    }
  });
  myContractOnlyOfficeScriptPromise = pending;
  return pending;
};

const initMyContractOnlyOffice = async (config) => {
  const container = document.getElementById("myContractOnlyOfficeViewer");
  if (!container) return;

  await loadOnlyOfficeScriptForMyContract(state.contractViewer.scriptUrl);
  if (!window.DocsAPI?.DocEditor) {
    throw new Error("ONLYOFFICE chưa sẵn sàng");
  }

  state.contractViewer.editor = new window.DocsAPI.DocEditor(container.id, config);
};

const showMyContractModal = () => {
  const modal = document.getElementById("modal-my-contract-view");
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

const hideMyContractModal = () => {
  const modal = document.getElementById("modal-my-contract-view");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const openMyContractViewer = async (contractId) => {
  const contract = state.myContracts.find(
    (item) => Number(item.id) === Number(contractId),
  );
  if (!contract) {
    showToast("Không tìm thấy hợp đồng trong phạm vi của bạn", "error");
    return;
  }

  destroyMyContractViewer();
  state.contractViewer = {
    contract,
    type: null,
    objectUrl: null,
    editor: null,
    scriptUrl: "",
    loading: true,
    error: "",
  };
  const viewer = state.contractViewer;
  const official = contract.official || {};
  const isPdf =
    /\.pdf$/i.test(official.file_name || "") ||
    official.mime_type === "application/pdf";

  showMyContractModal();
  renderMyContractViewer();

  try {
    if (isPdf) {
      const response = await api.get(
        `/contracts/mine/${contract.id}/official-file`,
        { responseType: "blob", params: { _: Date.now() } },
      );
      if (state.contractViewer !== viewer) return;

      viewer.type = "pdf";
      viewer.objectUrl = window.URL.createObjectURL(
        new Blob([response.data], {
          type: response.headers?.["content-type"] || "application/pdf",
        }),
      );
      viewer.loading = false;
      renderMyContractViewer();
      return;
    }

    const response = await api.get(
      `/contracts/mine/${contract.id}/editor-config`,
    );
    if (state.contractViewer !== viewer) return;

    const payload = response.data || {};
    viewer.type = "docx";
    viewer.scriptUrl = payload.editorScriptUrl || "";
    viewer.loading = false;
    renderMyContractViewer();
    await initMyContractOnlyOffice(payload.config);
  } catch (error) {
    if (state.contractViewer !== viewer) return;
    viewer.loading = false;
    viewer.error =
      error.response?.data?.message ||
      error.message ||
      "Không thể mở trình xem tài liệu";
    renderMyContractViewer();
  }
};

const closeMyContractViewer = () => {
  destroyMyContractViewer();
  hideMyContractModal();
};

const downloadMyContractFile = async (contractId) => {
  const contract =
    state.contractViewer.contract ||
    state.myContracts.find((item) => Number(item.id) === Number(contractId));
  if (!contract) return;

  try {
    const response = await api.get(
      `/contracts/mine/${contract.id}/official-file/download`,
      { responseType: "blob", params: { _: Date.now() } },
    );
    const url = window.URL.createObjectURL(new Blob([response.data]));
    const link = document.createElement("a");
    link.href = url;
    link.download = contract.official?.file_name || "hop-dong.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  } catch (error) {
    showToast(
      error.response?.data?.message || "Không thể tải file hợp đồng",
      "error",
    );
  }
};

let mySignSession = null;

const getMySignSession = () => {
  if (!mySignSession) {
    mySignSession = createContractSignSession({
      party: "B",
      onToast: showToast,
      ids: {
        modal: "modal-my-contract-sign",
        viewport: "mySignPreviewViewport",
        pdfCanvas: "mySignPdfCanvas",
        placementBox: "mySignPlacement",
        placementImg: "mySignPlacementImg",
        placementHandle: "mySignPlacementHandle",
        pageInfo: "mySignPageInfo",
        zoomInfo: "mySignZoomInfo",
        signatureCanvas: "mySignatureCanvas",
        modeBadge: "mySignModeBadge",
        modeHint: "mySignModeHint",
        useSavedBtn: "btnUseMySavedSignature",
        saveTemplateWrap: "mySaveSignatureTemplateWrap",
      },
    });
  }
  return mySignSession;
};

const showDomModal = (id) => {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

const hideDomModal = (id) => {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const renderMyContractSignErrors = (errors = [], { allowRetry = false } = {}) => {
  const container = document.getElementById("myContractSignErrors");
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
    </ul>${
      allowRetry
        ? `<button type="button" data-retry-my-contract-sign-preview class="mt-2 h-8 px-3 rounded bg-primary text-on-primary hover:opacity-90 font-label-sm text-label-sm inline-flex items-center gap-1"><span class="material-symbols-outlined text-[16px]">refresh</span><span>Thử lại tải bản xem trước</span></button>`
        : ""
    }`;
};

const renderMyContractRevisionErrors = (errors = []) => {
  const container = document.getElementById("myContractRevisionErrors");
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

const openMyContractSignModal = async (contractId) => {
  const contract = state.myContracts.find(
    (item) => Number(item.id) === Number(contractId),
  );
  if (!contract || !contract.can_sign) {
    showToast("Hợp đồng không ở trạng thái chờ bạn ký", "error");
    return;
  }

  state.signingContract = contract;
  const setLabel = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  setLabel("myContractSignCode", contract.contract_code || "—");
  setLabel("myContractSignType", contract.contract_type || "—");
  setLabel(
    "myContractSignVersion",
    contract.current_file_version_no
      ? `v${contract.current_file_version_no}${contract.current_file_name ? ` (${contract.current_file_name})` : ""}`
      : "—",
  );
  const confirmInput = document.getElementById("myConfirmSignCheck");
  if (confirmInput) confirmInput.checked = false;
  const saveTplCheck = document.getElementById("mySaveSignatureTemplateCheck");
  if (saveTplCheck) saveTplCheck.checked = false;
  const txRef = document.getElementById("mySignTransactionRef");
  if (txRef) txRef.value = "";
  renderMyContractSignErrors([]);

  showDomModal("modal-my-contract-sign");

  const session = getMySignSession();
  await session.prepareModalOpen({
    previewEndpoint: `/contracts/mine/${contract.id}/sign-preview`,
    savedSignaturePngPromise: fetchSavedUserSignature(),
    onError: (body, error) => {
      const apiErrors = Array.isArray(body?.errors) ? body.errors : [];
      renderMyContractSignErrors(
        apiErrors.length
          ? apiErrors
          : [body?.message || error?.userMessage || "Không thể tải bản xem trước PDF hợp đồng để ký."],
        { allowRetry: true },
      );
    },
  });
};

const closeMyContractSignModal = () => {
  getMySignSession().resetPreview();
  hideDomModal("modal-my-contract-sign");
};

const confirmMyContractSign = async () => {
  const contract = state.signingContract;
  if (!contract || !contract.can_sign) return;

  const session = getMySignSession();
  if (session.pad.hasInk && !session.pad.applied) {
    await session.applyDrawnSignature();
  }

  const confirmInput = document.getElementById("myConfirmSignCheck");
  const signatureData = session.getSignatureData();
  const placement = session.getPlacementPayload();
  const errors = [];
  if (!session.preview.sourceHash || !session.preview.previewToken) {
    errors.push("Chưa có bản xem trước PDF hợp lệ. Vui lòng tải lại.");
  }
  if (!session.preview.renderComplete) {
    errors.push("Bản xem trước PDF chưa hiển thị đủ trang. Vui lòng đợi trong giây lát.");
  }
  if (!signatureData) errors.push("Vui lòng ký vào khung chữ ký trước khi xác nhận.");
  if (!placement) errors.push("Vui lòng đặt chữ ký lên bản xem trước PDF.");
  if (!confirmInput?.checked) {
    errors.push("Vui lòng tích chọn xác nhận đồng ý ký hợp đồng.");
  }
  if (errors.length) {
    renderMyContractSignErrors(errors);
    return;
  }

  const button = document.getElementById("btnConfirmMyContractSign");
  await withButtonLoading(button, "Đang ký...", async () => {
    renderMyContractSignErrors([]);
    try {
      const saveTplCheck = document.getElementById("mySaveSignatureTemplateCheck");
      if (saveTplCheck?.checked && !session.pad.usingSavedTemplate && signatureData) {
        await saveUserSignatureTemplate(signatureData);
      }

      const body = {
        confirm: true,
        signatureData,
        signaturePlacement: placement,
        previewHash: session.preview.sourceHash,
        previewToken: session.preview.previewToken,
        transactionRef:
          document.getElementById("mySignTransactionRef")?.value.trim() || "",
      };
      if (session.preview.previewPath) {
        body.previewPath = session.preview.previewPath;
      }

      const response = await api.post(`/contracts/mine/${contract.id}/sign`, body);
      showToast(response.data?.message || "Bạn đã ký hợp đồng thành công");
      closeMyContractSignModal();
      state.signingContract = null;
      await loadMyContracts();
    } catch (error) {
      const apiErrors = error.response?.data?.errors || [];
      const message =
        error.response?.data?.message || "Không thể ký hợp đồng. Vui lòng thử lại.";
      renderMyContractSignErrors(apiErrors.length ? apiErrors : [message]);
      showToast(message, "error");
    }
  });
};

const openMyContractRevisionModal = () => {
  const contract = state.signingContract;
  if (!contract || !contract.can_request_revision) return;
  const setLabel = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  setLabel("myContractRevisionCode", contract.contract_code || "—");
  setLabel("myContractRevisionType", contract.contract_type || "—");
  const noteInput = document.getElementById("myContractRevisionNote");
  if (noteInput) noteInput.value = "";
  renderMyContractRevisionErrors([]);
  showDomModal("modal-my-contract-revision");
};

const closeMyContractRevisionModal = () => {
  hideDomModal("modal-my-contract-revision");
};

const closeMyContractHistoryModal = () => {
  state.historyContractId = null;
  hideDomModal("modal-my-contract-history");
};

const renderMyContractHistoryBody = (data) => {
  const container = document.getElementById("myContractHistoryBody");
  if (!container) return;

  const contract = data?.contract || {};
  const approval = data?.approval || {};
  const history = Array.isArray(data?.history) ? data.history : [];
  const submissions = Array.isArray(data?.submissions) ? data.submissions : [];
  const signatures = Array.isArray(data?.signatures) ? data.signatures : [];
  const currentState =
    approval?.reworkRequired && approval?.state === "DRAFT"
      ? "REWORKED"
      : approval?.state || contractStatusValue(contract);

  const events = [];
  submissions.forEach((submission) => {
    events.push({
      time: submission.submitted_at,
      title: `HR trình Giám đốc duyệt vòng ${submission.approval_round || "—"}`,
      actor: submission.submitted_by_name,
      dot: "bg-blue-500",
      detail: submission.note || "",
    });

    if (submission.status === "REJECTED" || submission.status === "APPROVED") {
      const rejected = submission.status === "REJECTED";
      events.push({
        time: rejected ? submission.rejected_at : submission.approved_at,
        title: rejected ? "Giám đốc từ chối" : "Giám đốc phê duyệt",
        actor: submission.approver_name,
        dot: rejected ? "bg-red-500" : "bg-emerald-500",
        detail: rejected
          ? [
              submission.rejection_reason ? `Lý do: ${submission.rejection_reason}` : "",
              submission.revision_request ? `Yêu cầu: ${submission.revision_request}` : "",
            ]
              .filter(Boolean)
              .join(" • ")
          : "Hợp đồng đã được Giám đốc phê duyệt",
      });
    }
  });

  history.forEach((item) => {
    const meta = CONTRACT_HISTORY_ACTION_META[item.action] || {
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

  const parseTimeline = (value) => {
    const text = String(value || "");
    const iso = text.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
    return iso ? `${iso[1]}-${iso[2]}-${iso[3]} ${iso[4]}:${iso[5]}:${iso[6] || "00"}` : text;
  };
  events.sort((a, b) => parseTimeline(b.time).localeCompare(parseTimeline(a.time)));

  const statusCard = `
    <div class="rounded-lg border border-surface-variant bg-surface-container-low p-space-md flex flex-col gap-1.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="font-body-sm text-body-sm text-on-surface">
          <span class="font-mono font-bold">${escapeHtml(contract.contract_code || "—")}</span>
          <span class="mx-1.5 text-on-surface-variant">•</span>
          <span>${escapeHtml(contract.contract_type || "—")}</span>
        </div>
        ${statusBadge(CONTRACT_STATUS, currentState)}
      </div>
      ${
        contract.revision_request || approval.revisionRequest
          ? `<p class="font-body-sm text-body-sm text-orange-800">Yêu cầu bổ sung: ${escapeHtml(contract.revision_request || approval.revisionRequest)}</p>`
          : ""
      }
      ${
        contract.rejection_reason || approval.reason
          ? `<p class="font-body-sm text-body-sm text-error">Lý do từ chối: ${escapeHtml(contract.rejection_reason || approval.reason)}</p>`
          : ""
      }
    </div>`;

  const timelineSection = `
    <section class="flex flex-col gap-space-sm">
      <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Tiến trình duyệt &amp; xử lý</h4>
      ${
        events.length
          ? `<div class="rounded-lg border border-surface-variant p-space-md">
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
            </div>`
          : `<div class="rounded-lg border border-surface-variant p-space-md font-body-sm text-body-sm text-on-surface-variant text-center">Chưa có lịch sử xử lý cho hợp đồng này.</div>`
      }
    </section>`;

  const submissionsSection = submissions.length
    ? `
      <section class="flex flex-col gap-space-sm">
        <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Các lượt trình Giám đốc duyệt</h4>
        <div class="overflow-x-auto rounded-lg border border-surface-variant">
          <table class="w-full min-w-[640px] text-left font-body-sm text-body-sm">
            <thead class="bg-surface-container-low text-on-surface-variant">
              <tr>
                <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Thời gian gửi</th>
                <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Người gửi</th>
                <th class="px-3 py-2 font-label-sm text-label-sm uppercase text-center">Vòng</th>
                <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Trạng thái</th>
                <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Ghi chú / Lý do</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-surface-variant">
              ${submissions
                .map((item) => {
                  const meta = CONTRACT_SUBMISSION_STATUS_META[item.status] || {
                    label: item.status || "—",
                    badge: "bg-surface-container-high text-on-surface-variant",
                  };
                  const detailText = [
                    item.note ? `Ghi chú: ${item.note}` : "",
                    item.rejection_reason ? `Lý do: ${item.rejection_reason}` : "",
                    item.revision_request ? `Yêu cầu: ${item.revision_request}` : "",
                  ]
                    .filter(Boolean)
                    .join(" • ");
                  return `
                    <tr>
                      <td class="px-3 py-2.5 whitespace-nowrap text-on-surface-variant">${formatDateTime(item.submitted_at)}</td>
                      <td class="px-3 py-2.5 font-medium text-on-surface">${escapeHtml(item.submitted_by_name || "—")}</td>
                      <td class="px-3 py-2.5 text-center text-on-surface">${escapeHtml(item.approval_round || "—")}</td>
                      <td class="px-3 py-2.5"><span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm ${meta.badge}">${escapeHtml(meta.label)}</span></td>
                      <td class="px-3 py-2.5 text-on-surface-variant whitespace-pre-line">${escapeHtml(detailText || "—")}</td>
                    </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </section>`
    : "";

  const signaturesSection = signatures.length
    ? `
      <section class="flex flex-col gap-space-sm">
        <h4 class="font-label-lg text-label-lg font-bold text-on-surface">Lịch sử ký xác nhận</h4>
        <div class="overflow-x-auto rounded-lg border border-surface-variant">
          <table class="w-full min-w-[600px] text-left font-body-sm text-body-sm">
            <thead class="bg-surface-container-low text-on-surface-variant">
              <tr>
                <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Thời gian ký</th>
                <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Người ký</th>
                <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Bên ký</th>
                <th class="px-3 py-2 font-label-sm text-label-sm uppercase text-center">Phiên bản</th>
                <th class="px-3 py-2 font-label-sm text-label-sm uppercase">Kết quả</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-surface-variant">
              ${signatures
                .map((sig) => {
                  const isEmp =
                    String(sig.signer_party || sig.signer_role || "").toUpperCase() === "EMPLOYEE";
                  const ok = ["SUCCESS", "SIGNED"].includes(String(sig.result || "").toUpperCase());
                  return `
                    <tr>
                      <td class="px-3 py-2.5 whitespace-nowrap text-on-surface-variant">${formatDateTime(sig.signed_at)}</td>
                      <td class="px-3 py-2.5 font-medium text-on-surface">${escapeHtml(sig.signer_name || "—")}</td>
                      <td class="px-3 py-2.5 text-on-surface-variant">${isEmp ? "Bên B (Người lao động)" : "Bên A (Công ty)"}</td>
                      <td class="px-3 py-2.5 text-center text-on-surface">${sig.version_no ? `v${escapeHtml(sig.version_no)}` : "—"}</td>
                      <td class="px-3 py-2.5"><span class="inline-flex items-center rounded-full px-2 py-0.5 font-label-sm text-label-sm ${ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}">${escapeHtml(sig.result || "—")}</span></td>
                    </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </section>`
    : "";

  container.innerHTML = `${statusCard}${timelineSection}${submissionsSection}${signaturesSection}`;
};

const openMyContractHistoryModal = async (contractId) => {
  const numericId = Number(contractId);
  if (!Number.isInteger(numericId) || numericId <= 0) return;

  state.historyContractId = numericId;
  const cached = state.myContracts.find((item) => Number(item.id) === numericId);
  const subtitle = document.getElementById("myContractHistorySubtitle");
  if (subtitle) {
    subtitle.textContent = cached
      ? `${cached.contract_code || "—"} • ${cached.contract_type || "Hợp đồng lao động"}`
      : `Hợp đồng #${numericId}`;
  }

  const body = document.getElementById("myContractHistoryBody");
  if (body) {
    body.innerHTML = `
      <div class="flex items-center justify-center gap-2 py-10 text-on-surface-variant font-body-sm text-body-sm">
        <span class="material-symbols-outlined animate-spin text-[20px]">progress_activity</span>
        Đang tải lịch sử duyệt hợp đồng...
      </div>`;
  }

  showDomModal("modal-my-contract-history");

  try {
    const response = await api.get(`/contracts/mine/${numericId}/history`);
    if (state.historyContractId !== numericId) return;
    const data = response.data || {};
    if (subtitle && data.contract) {
      subtitle.textContent = `${data.contract.contract_code || "—"} • ${data.contract.contract_type || "Hợp đồng lao động"}`;
    }
    renderMyContractHistoryBody(data);
  } catch (error) {
    if (state.historyContractId !== numericId) return;
    if (body) {
      body.innerHTML = `
        <div class="rounded-lg border border-error/30 bg-error-container/30 p-space-md text-center">
          <p class="font-body-sm text-body-sm text-error">${escapeHtml(error.response?.data?.message || "Không thể tải lịch sử duyệt hợp đồng.")}</p>
          <button class="mt-3 h-8 px-space-md rounded bg-primary text-on-primary font-label-sm text-label-sm" type="button" data-retry-my-contract-history>Thử lại</button>
        </div>`;
    }
  }
};

const confirmMyContractRevision = async () => {
  const contract = state.signingContract;
  if (!contract) return;
  const note = document.getElementById("myContractRevisionNote")?.value.trim() || "";
  if (!note) {
    renderMyContractRevisionErrors([
      "Vui lòng nhập nội dung cần HR chỉnh sửa hoặc bổ sung.",
    ]);
    return;
  }

  const button = document.getElementById("btnConfirmMyContractRevision");
  await withButtonLoading(button, "Đang gửi...", async () => {
    renderMyContractRevisionErrors([]);
    try {
      const response = await api.post(
        `/contracts/mine/${contract.id}/request-revision`,
        { note },
      );
      showToast(
        response.data?.message || "Đã gửi yêu cầu bổ sung hợp đồng cho HR",
      );
      closeMyContractRevisionModal();
      closeMyContractSignModal();
      state.signingContract = null;
      await loadMyContracts();
    } catch (error) {
      const apiErrors = error.response?.data?.errors || [];
      const message =
        error.response?.data?.message ||
        "Không thể gửi yêu cầu chỉnh sửa hợp đồng";
      renderMyContractRevisionErrors(apiErrors.length ? apiErrors : [message]);
      showToast(message, "error");
    }
  });
};

const bindMyContracts = () => {
  const body = document.getElementById("contractsBody");
  body?.addEventListener("click", (event) => {
    const signButton = event.target.closest("[data-sign-my-contract]");
    const viewButton = event.target.closest("[data-view-my-contract]");
    const downloadButton = event.target.closest("[data-download-my-contract]");
    const historyButton = event.target.closest("[data-history-my-contract]");

    if (signButton) {
      openMyContractSignModal(signButton.dataset.signMyContract);
      return;
    }

    if (viewButton) {
      openMyContractViewer(viewButton.dataset.viewMyContract);
      return;
    }

    if (downloadButton) {
      downloadMyContractFile(downloadButton.dataset.downloadMyContract);
      return;
    }

    if (historyButton) {
      openMyContractHistoryModal(historyButton.dataset.historyMyContract);
    }
  });

  document.getElementById("btnQuickSignMyContract")?.addEventListener("click", (event) => {
    const contractId = event.currentTarget?.dataset?.contractId;
    if (contractId) openMyContractSignModal(contractId);
  });

  const modal = document.getElementById("modal-my-contract-view");
  modal?.addEventListener("click", (event) => {
    if (
      event.target === modal ||
      event.target.closest("[data-my-contract-close]")
    ) {
      closeMyContractViewer();
      return;
    }

    if (event.target.closest("[data-retry-my-contract-view]")) {
      const contract = state.contractViewer.contract;
      if (contract) openMyContractViewer(contract.id);
    }
  });

  document.getElementById("btnDownloadMyContract")?.addEventListener("click", () => {
    const contract = state.contractViewer.contract;
    if (contract) downloadMyContractFile(contract.id);
  });

  const signModal = document.getElementById("modal-my-contract-sign");
  if (signModal && signModal.dataset.bound !== "1") {
    signModal.dataset.bound = "1";
    document.getElementById("btnCloseMyContractSign")?.addEventListener("click", closeMyContractSignModal);
    document.getElementById("btnCancelMyContractSign")?.addEventListener("click", closeMyContractSignModal);
    document.getElementById("btnSnapMySignPartyB")?.addEventListener("click", () => {
      getMySignSession().snapToPartyAnchor({ scroll: true });
    });
    document.getElementById("btnMySignPrevPage")?.addEventListener("click", () => {
      const s = getMySignSession();
      s.setPage(s.preview.page - 1);
    });
    document.getElementById("btnMySignNextPage")?.addEventListener("click", () => {
      const s = getMySignSession();
      s.setPage(s.preview.page + 1);
    });
    document.getElementById("btnMySignZoomOut")?.addEventListener("click", () => {
      const s = getMySignSession();
      s.setZoom((s.preview.scale || 1) - 0.15);
    });
    document.getElementById("btnMySignZoomIn")?.addEventListener("click", () => {
      const s = getMySignSession();
      s.setZoom((s.preview.scale || 1) + 0.15);
    });
    document.getElementById("btnMySignFitWidth")?.addEventListener("click", () => {
      getMySignSession().fitWidth();
    });
    document.getElementById("btnUseMySavedSignature")?.addEventListener("click", () => {
      getMySignSession().applySavedTemplate();
    });
    document.getElementById("btnApplyMySignature")?.addEventListener("click", () => {
      getMySignSession().applyDrawnSignature();
    });
    document.getElementById("btnClearMySignature")?.addEventListener("click", () => {
      getMySignSession().clearPad();
    });
    document.getElementById("btnConfirmMyContractSign")?.addEventListener("click", confirmMyContractSign);
    document.getElementById("btnOpenMyContractRevision")?.addEventListener("click", openMyContractRevisionModal);
    document.getElementById("myContractSignErrors")?.addEventListener("click", (event) => {
      if (event.target.closest("[data-retry-my-contract-sign-preview]") && state.signingContract?.can_sign) {
        openMyContractSignModal(state.signingContract.id);
      }
    });
    signModal.addEventListener("click", (event) => {
      if (event.target === signModal) closeMyContractSignModal();
    });
  }

  const revisionModal = document.getElementById("modal-my-contract-revision");
  if (revisionModal && revisionModal.dataset.bound !== "1") {
    revisionModal.dataset.bound = "1";
    document.getElementById("btnCloseMyContractRevision")?.addEventListener("click", closeMyContractRevisionModal);
    document.getElementById("btnCancelMyContractRevision")?.addEventListener("click", closeMyContractRevisionModal);
    document.getElementById("btnConfirmMyContractRevision")?.addEventListener("click", confirmMyContractRevision);
    revisionModal.addEventListener("click", (event) => {
      if (event.target === revisionModal) closeMyContractRevisionModal();
    });
  }

  const historyModal = document.getElementById("modal-my-contract-history");
  if (historyModal && historyModal.dataset.bound !== "1") {
    historyModal.dataset.bound = "1";
    document.getElementById("btnCloseMyContractHistory")?.addEventListener("click", closeMyContractHistoryModal);
    document.getElementById("btnDismissMyContractHistory")?.addEventListener("click", closeMyContractHistoryModal);
    historyModal.addEventListener("click", (event) => {
      if (event.target === historyModal) {
        closeMyContractHistoryModal();
        return;
      }
      if (event.target.closest("[data-retry-my-contract-history]") && state.historyContractId) {
        openMyContractHistoryModal(state.historyContractId);
      }
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!document.getElementById("modal-my-contract-revision")?.classList.contains("hidden")) {
      closeMyContractRevisionModal();
      return;
    }
    if (!document.getElementById("modal-my-contract-history")?.classList.contains("hidden")) {
      closeMyContractHistoryModal();
      return;
    }
    if (!document.getElementById("modal-my-contract-sign")?.classList.contains("hidden")) {
      closeMyContractSignModal();
      return;
    }
    if (!document.getElementById("modal-my-contract-view")?.classList.contains("hidden")) {
      closeMyContractViewer();
    }
  });
};

const renderWorkHistories = (rows) => {
  const body = document.getElementById("workHistoriesBody");
  if (!body) return;

  body.innerHTML = rows.length
    ? rows
      .map((row) => {
        const department =
          row.from_department_name && row.to_department_name && row.from_department_name !== row.to_department_name
            ? `${escapeHtml(row.from_department_name)} → ${escapeHtml(row.to_department_name)}`
            : escapeHtml(row.to_department_name || row.from_department_name || "—");

        const position =
          row.from_position_title && row.to_position_title && row.from_position_title !== row.to_position_title
            ? `${escapeHtml(row.from_position_title)} → ${escapeHtml(row.to_position_title)}`
            : escapeHtml(row.to_position_title || row.from_position_title || "—");

        return `
            <tr class="hover:bg-surface-container-low align-top">
              <td class="px-space-sm py-2 font-mono whitespace-nowrap">${escapeHtml(row.decision_code)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${escapeHtml(ACTION_TYPE[row.action_type] || row.action_type || "—")}</td>
              <td class="px-space-sm py-2 min-w-[180px]">${department}</td>
              <td class="px-space-sm py-2 min-w-[150px]">${position}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatCurrency(row.old_salary)} → ${formatCurrency(row.new_salary)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.effective_date)}</td>
              <td class="px-space-sm py-2 min-w-[180px]">${escapeHtml(row.note || "—")}</td>
            </tr>
          `;
      })
      .join("")
    : emptyRow(7);
};

const renderDependents = (rows) => {
  const body = document.getElementById("dependentsBody");
  if (!body) return;

  body.innerHTML = rows.length
    ? rows
      .map(
        (row) => `
            <tr class="hover:bg-surface-container-low align-top">
              <td class="px-space-sm py-2 font-semibold whitespace-nowrap">${escapeHtml(row.full_name)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${escapeHtml(row.relationship || "—")}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.dob)}</td>
              <td class="px-space-sm py-2 font-mono whitespace-nowrap">${escapeHtml(row.citizen_or_birth_cert || "—")}</td>
              <td class="px-space-sm py-2 font-mono whitespace-nowrap">${escapeHtml(row.tax_code || "—")}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.deduction_start)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.deduction_end)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${statusBadge(RECORD_STATUS, row.status)}</td>
            </tr>
          `,
      )
      .join("")
    : emptyRow(8);
};

const renderRewards = (rows) => {
  const body = document.getElementById("rewardsBody");
  if (!body) return;

  body.innerHTML = rows.length
    ? rows
      .map((row) => {
        const amount = Number(row.amount);
        const amountClass = amount < 0 ? "text-red-700" : "text-emerald-700";

        return `
            <tr class="hover:bg-surface-container-low align-top">
              <td class="px-space-sm py-2 font-mono whitespace-nowrap">${escapeHtml(row.decision_code)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${statusBadge(RECORD_TYPE, row.record_type)}</td>
              <td class="px-space-sm py-2 min-w-[240px]">
                <span class="font-semibold block">${escapeHtml(row.title)}</span>
                <span class="text-on-surface-variant block">${escapeHtml(row.reason || "—")}</span>
              </td>
              <td class="px-space-sm py-2 whitespace-nowrap font-semibold ${amountClass}">${formatSignedCurrency(row.amount)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${escapeHtml(row.applied_month || "—")}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${formatDate(row.decision_date)}</td>
              <td class="px-space-sm py-2 whitespace-nowrap">${statusBadge(RECORD_STATUS, row.status)}</td>
            </tr>
          `;
      })
      .join("")
    : emptyRow(7);
};

const loadAttendanceStatus = async () => {
  const el = document.getElementById("attendanceStatus");
  if (!el) return;
  try {
    const res = await api.get("/attendance/today");
    const log = res.data?.data?.log;
    if (!log) {
      el.textContent = "Trạng thái chấm công hôm nay: Chưa chấm công";
      return;
    }
    const checkIn = log.check_in ? String(log.check_in).slice(0, 5) : "—";
    const checkOut = log.check_out ? String(log.check_out).slice(0, 5) : "—";
    el.textContent = `Trạng thái chấm công hôm nay: Vào ${checkIn} - Ra ${checkOut} (${log.status || ""})`;
  } catch {
    el.textContent = "Trạng thái chấm công hôm nay: —";
  }
};

const loadProfile = async () => {
  hideNotice();

  try {
    const response = await api.get("/my-profile");
    renderProfile(response.data.data);
    await loadMyContracts();
    const employee = response.data.data?.employee || {};
    const faceStatus = employee.face_status || (employee.has_face_descriptor ? "ACTIVE" : "UNREGISTERED");
    updateCurrentUser({
      has_face_descriptor: Boolean(employee.has_face_descriptor),
      face_status: faceStatus,
      face_enrolled_at: employee.face_enrolled_at || null,
    });
    updateFaceButtonState(getCurrentUser());
  } catch (error) {
    const message =
      error.response?.data?.message ||
      "Không thể tải hồ sơ cá nhân, vui lòng thử lại";
    showNotice(message);
    showToast(message, "error");
  }
};

const fillContactForm = () => {
  const employee = state.profile?.employee || {};

  document.getElementById("inputPhone").value = employee.phone || "";
  document.getElementById("inputAddress").value = employee.address || "";
  document.getElementById("inputBankAccount").value = employee.bank_account || "";
  document.getElementById("inputBankName").value = employee.bank_name || "";
};

const setModalTab = (tab) => {
  const modal = document.getElementById("modal-self-update");
  if (!modal) return;

  modal.querySelectorAll("[data-tab]").forEach((button) => {
    const active = button.getAttribute("data-tab") === tab;
    button.className = `h-9 px-space-md rounded font-label-lg text-label-lg transition-colors ${active
      ? "bg-primary text-on-primary"
      : "text-on-surface-variant hover:bg-surface-container-high"
      }`;
  });

  document
    .getElementById("contactForm")
    ?.classList.toggle("hidden", tab !== "contact");
  document
    .getElementById("contactForm")
    ?.classList.toggle("flex", tab === "contact");
  document
    .getElementById("passwordForm")
    ?.classList.toggle("hidden", tab !== "password");
  document
    .getElementById("passwordForm")
    ?.classList.toggle("flex", tab === "password");
};

const openModal = (tab = "contact") => {
  const modal = document.getElementById("modal-self-update");
  if (!modal) return;

  if (tab === "contact") {
    fillContactForm();
  } else {
    document.getElementById("passwordForm")?.reset();
  }

  setModalTab(tab);
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

const closeModal = () => {
  const modal = document.getElementById("modal-self-update");
  if (!modal) return;

  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const withButtonLoading = async (button, loadingLabel, task) => {
  const original = button.innerHTML;
  button.disabled = true;
  button.classList.add("opacity-70", "cursor-not-allowed");
  button.textContent = loadingLabel;

  try {
    await task();
  } finally {
    button.disabled = false;
    button.classList.remove("opacity-70", "cursor-not-allowed");
    button.innerHTML = original;
  }
};

const bindModal = () => {
  const modal = document.getElementById("modal-self-update");
  if (!modal) return;

  document.getElementById("btnEditContact")?.addEventListener("click", () => openModal("contact"));
  document.getElementById("btnChangePassword")?.addEventListener("click", () => openModal("password"));
  document.getElementById("btnUpdateFaceId")?.addEventListener("click", () => {
    const user = getCurrentUser();
    if ((user?.face_status || (user?.has_face_descriptor ? "ACTIVE" : "UNREGISTERED")) === "ACTIVE") {
      showToast("FaceID đã kích hoạt. Liên hệ Admin/HR để đổi.", "error");
      return;
    }
    bindFaceEnrollModal();
    openFaceEnrollModal();
  });

  modal.querySelectorAll("[data-close-modal]").forEach((button) => {
    button.addEventListener("click", closeModal);
  });

  modal.querySelectorAll("[data-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      const tab = button.getAttribute("data-tab");
      if (tab === "contact") fillContactForm();
      setModalTab(tab);
    });
  });

  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeModal();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.classList.contains("hidden")) {
      closeModal();
    }
  });

  document.getElementById("contactForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const button = document.getElementById("contactSubmit");
    const payload = {
      phone: document.getElementById("inputPhone").value.trim(),
      address: document.getElementById("inputAddress").value.trim(),
      bank_account: document.getElementById("inputBankAccount").value.trim(),
      bank_name: document.getElementById("inputBankName").value.trim(),
    };

    if (payload.phone && !/^[0-9+\-().\s]{8,20}$/.test(payload.phone)) {
      showToast("Số điện thoại không hợp lệ", "error");
      return;
    }

    await withButtonLoading(button, "Đang lưu...", async () => {
      try {
        const response = await api.put("/my-profile/contact", payload);
        closeModal();
        await loadProfile();
        showToast(response.data.message || "Cập nhật thông tin thành công");
      } catch (error) {
        showToast(
          error.response?.data?.message || "Không thể cập nhật thông tin",
          "error",
        );
      }
    });
  });

  document.getElementById("passwordForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const button = document.getElementById("passwordSubmit");
    const currentPassword = document.getElementById("inputCurrentPassword").value;
    const newPassword = document.getElementById("inputNewPassword").value;
    const confirmPassword = document.getElementById("inputConfirmPassword").value;

    if (!currentPassword || !newPassword) {
      showToast("Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới", "error");
      return;
    }

    if (newPassword.length < 6) {
      showToast("Mật khẩu mới phải có tối thiểu 6 ký tự", "error");
      return;
    }

    if (newPassword !== confirmPassword) {
      showToast("Xác nhận mật khẩu mới không khớp", "error");
      return;
    }

    if (newPassword === currentPassword) {
      showToast("Mật khẩu mới phải khác mật khẩu hiện tại", "error");
      return;
    }

    await withButtonLoading(button, "Đang cập nhật...", async () => {
      try {
        const response = await api.put("/my-profile/password", {
          current_password: currentPassword,
          new_password: newPassword,
          confirm_password: confirmPassword,
        });
        document.getElementById("passwordForm").reset();
        closeModal();
        showToast(response.data.message || "Đổi mật khẩu thành công");
      } catch (error) {
        showToast(
          error.response?.data?.message || "Không thể đổi mật khẩu",
          "error",
        );
      }
    });
  });
};

const renderRoleBadge = (user) => {
  const badge = document.getElementById("profileRoleBadge");
  if (!badge) return;

  const roleLabel = ROLE_LABELS[user.role_id] || user.role_name || user.role_id;
  badge.textContent = roleLabel ? `Vai trò: ${roleLabel}` : "—";
};

const updateFaceButtonState = (user = getCurrentUser()) => {
  const btn = document.getElementById("btnUpdateFaceId");
  const label = document.getElementById("btnUpdateFaceIdLabel");
  const badge = document.getElementById("faceStatusBadge");
  if (!btn) return;
  const active = (user?.face_status || (user?.has_face_descriptor ? "ACTIVE" : "UNREGISTERED")) === "ACTIVE";
  if (label) label.textContent = active ? "Đã kích hoạt" : "Đăng ký FaceID";
  btn.disabled = active;
  btn.classList.toggle("opacity-60", active);
  btn.classList.toggle("cursor-not-allowed", active);
  btn.classList.toggle("bg-amber-500", !active);
  btn.classList.toggle("hover:bg-amber-600", !active);
  btn.classList.toggle("bg-emerald-600", active);
  btn.classList.toggle("hover:bg-emerald-700", active);
  btn.classList.toggle("ring-2", !active);
  btn.classList.toggle("ring-amber-300", !active);
  btn.title = active
    ? `Kích hoạt ${formatDateTime(user?.face_enrolled_at)}. Muốn đổi liên hệ Admin/HR.`
    : "Đăng ký để điểm danh";
  if (badge) {
    badge.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded font-label-sm text-label-sm font-semibold ${active ? "bg-emerald-50 text-emerald-800" : "bg-surface-container-high text-on-surface-variant"
      }`;
    badge.innerHTML = active
      ? `<span class="material-symbols-outlined text-[14px]">verified</span>FaceID · ${formatDate(user?.face_enrolled_at)}`
      : `<span class="material-symbols-outlined text-[14px]">face_retouching_natural</span>FaceID: chưa đăng ký`;
  }
};

window.addEventListener("hrm:face-updated", () => updateFaceButtonState());

const ensureViewMounted = () => {
  if (document.getElementById("myProfileRoot")) return true;

  const main = document.querySelector("main");
  if (!main) return false;

  const doc = new DOMParser().parseFromString(myProfileHtml, "text/html");
  const workspace = doc.querySelector("main > div");
  const modalIds = [
    "modal-self-update",
    "modal-my-contract-view",
    "modal-my-contract-sign",
    "modal-my-contract-revision",
    "modal-my-contract-history",
  ];

  if (!workspace) return false;
  const faceModal = document.querySelector("#app #modal-faceid-enroll");
  if (faceModal) {
    document.querySelectorAll("body > #modal-faceid-enroll").forEach(modal => modal.remove());
    document.body.appendChild(faceModal);
  }

  main.innerHTML = "";
  main.appendChild(document.importNode(workspace, true));

  modalIds.forEach((modalId) => {
    const modalEl = doc.getElementById(modalId);
    if (!modalEl) return;
    document.getElementById(modalId)?.remove();
    document.body.appendChild(document.importNode(modalEl, true));
  });

  mySignSession = null;
  return true;
};

export const initMyProfile = (providedUser) => {
  const user = providedUser || getCurrentUser();
  if (!user) return;

  if (window.__HRM_SPA__ && !ensureViewMounted()) return;

  setupShell(user);

  const root = document.getElementById("myProfileRoot");
  if (!root) return;
  if (root.dataset.bound === "1") {
    const signTargetId = getSignContractIdFromHash();
    if (signTargetId && state.openedSignHashContractId !== signTargetId) {
      loadMyContracts();
    }
    return;
  }
  root.dataset.bound = "1";
  state.openedSignHashContractId = null;

  renderRoleBadge(user);

  if (!hasAnyPermission([PROFILE_PERMISSION, "ESS.PROFILE_VIEW"], user)) {
    document.getElementById("profileActions")?.classList.add("hidden");
    showNotice("Bạn không có quyền xem hồ sơ cá nhân để truy cập trang này.");
    return;
  }

  bindModal();
  bindMyContracts();
  const renewalMount = document.getElementById("contractRenewalEmployeeMount");
  if (renewalMount) {
    const canEvaluate =
      hasMinScope("DEPARTMENT", user) &&
      hasPermission("contract_renewal.evaluate", user);
    renewalMount.innerHTML =
      renderContractRenewalEmployeeSection() +
      (canEvaluate ? renderManagerEvaluationSection() : "");
    initContractRenewalEmployeeSection();
    if (canEvaluate) {
      initManagerEvaluationSection();
    }
  }
  bindFaceEnrollModal();
  updateFaceButtonState(user);
  loadProfile();
};

if (!window.__HRM_SPA__ && document.getElementById("myProfileRoot")) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => initMyProfile());
  } else {
    initMyProfile();
  }
}
