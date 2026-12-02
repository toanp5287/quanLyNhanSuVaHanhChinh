import liquidationDetailHtml from "../pages/liquidation-detail.html?raw";
import api from "../services/api.js";
import { getCurrentUser, logout } from "../services/auth.service.js";
import { openSignatureModal, setupShell } from "./home.js";
import { resolveReturnTarget } from "../utils/returnNavigation.js";

const DETAIL_DOCUMENT_CONTEXT_KEY = "hrm.documentEditor.requestContext";
const HANDOVER_DETAIL_DRAFT_KEY = "hrm.liquidation.handoverDetailDraft";
const TERMINATION_DETAIL_DRAFT_KEY = "hrm.liquidation.terminationDetailDraft";
const HR_ROLES = ["HR_ADMIN", "SUPER_ADMIN"];
const OFFICE_ADMIN_ROLES = ["OFFICE_ADMIN", "SUPER_ADMIN"];
const EDITOR_HASH = "#/soan-van-ban/don-tu";
const LIST_HASH = "#/thanh-ly-hop-dong";

const STATUS_META = {
  PENDING_EMPLOYEE_HANDOVER: {
    label: "Chờ NV xác nhận bàn giao",
    badge: "bg-orange-100 text-orange-700",
  },
  PENDING_HR: {
    label: "Chờ Nhân sự & Hành chính kiểm tra",
    badge: "bg-blue-100 text-blue-700",
  },
  PENDING_DIRECTOR: { label: "Chờ Giám đốc ký", badge: "bg-amber-100 text-amber-700" },
  COMPLETED: { label: "Hoàn tất", badge: "bg-emerald-100 text-emerald-700" },
  REJECTED: { label: "Từ chối", badge: "bg-red-100 text-red-600" },
};

const SOURCE_LABELS = {
  RESIGNATION: "Đơn nghỉ việc",
  VIOLATION: "Vi phạm / kỷ luật",
  OTHER: "Khác",
};

const ACTION_LABELS = {
  SUBMIT: "HR lập đề xuất",
  CONFIRM_HANDOVER: "Nhân viên xác nhận bàn giao",
  HR_CHECK: "Chuyên viên Nhân sự kiểm tra",
  ADMIN_CHECK: "Chuyên viên Hành chính kiểm tra",
  RETURN_HANDOVER: "Yêu cầu bàn giao lại",
  VERIFY: "Chuyên viên Nhân sự kiểm tra",
  COMPLETE: "Giám đốc ký hoàn tất",
  REJECT: "Từ chối",
};

const WORK_STATUS_LABEL = {
  WORKING: "Đang làm việc",
  MATERNITY: "Nghỉ thai sản",
  RESIGNED: "Đã nghỉ việc",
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

const CONTRACT_STATUS_META = {
  ACTIVE: { label: "Hiệu lực", badge: "bg-emerald-100 text-emerald-700" },
  EXPIRING_SOON: { label: "Sắp hết hạn", badge: "bg-amber-100 text-amber-700" },
  EXPIRED: { label: "Hết hạn", badge: "bg-red-100 text-red-700" },
  TERMINATED: { label: "Chấm dứt", badge: "bg-surface-container-high text-on-surface-variant" },
  CANCELLED: { label: "Đã hủy", badge: "bg-surface-container-high text-on-surface-variant" },
  DRAFT: { label: "Nháp", badge: "bg-surface-container-high text-on-surface-variant" },
};

const contractTypeLabel = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "—";
  return CONTRACT_TYPE_LABELS[raw.toUpperCase()] || raw;
};

const state = {
  request: null,
  history: [],
  signatures: [],
  employeeProfile: null,
  currentContract: null,
  contracts: [],
  currentUser: null,
  requestSeq: 0,
  rejectAction: null,
  processing: false,
};

export const getLiquidationDetailIdFromHash = (
  hash = window.location.hash,
) => {
  const match = hash.match(/^#\/chi-tiet-thanh-ly\/(\d+)$/);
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

const setText = (selector, value = "—") => {
  const element = document.querySelector(selector);
  if (element) element.textContent = String(value ?? "—");
};

const showNotice = (message, isError = false) => {
  const notice = document.getElementById("liquidationDetailNotice");
  if (!notice) return;
  notice.textContent = message;
  notice.className = isError
    ? "flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm border-error/30 bg-error-container text-on-error-container"
    : "flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm border-primary/30 bg-primary-fixed text-on-primary-fixed";
  const rect = notice.getBoundingClientRect();
  if (rect.top < 80 || rect.bottom > window.innerHeight) {
    notice.scrollIntoView({ behavior: "smooth", block: "center" });
  }
};

const hideNotice = () => {
  const notice = document.getElementById("liquidationDetailNotice");
  if (!notice) return;
  notice.textContent = "";
  notice.className = "hidden";
};

const bindOnce = (element, event, handler) => {
  if (!element || element.dataset.bound === "1") return;
  element.dataset.bound = "1";
  element.addEventListener(event, handler);
};

const ensureViewMounted = () => {
  if (!window.__HRM_SPA__) return;

  const main = document.querySelector("main");
  if (!main) return;

  const doc = new DOMParser().parseFromString(
    liquidationDetailHtml,
    "text/html",
  );
  const view = doc.querySelector("main > div");
  if (!view) return;

  main.innerHTML = "";
  main.appendChild(document.importNode(view, true));
  document.getElementById("modal-liquidation-detail-reject")?.remove();
  const modal = doc.getElementById("modal-liquidation-detail-reject");
  if (modal) document.body.appendChild(document.importNode(modal, true));
};

const statusBadge = (status) => {
  const meta = STATUS_META[status] || {
    label: status || "—",
    badge: "bg-surface-container-high text-on-surface-variant",
  };
  return `<span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-label-sm ${meta.badge}">
    <span class="w-1.5 h-1.5 rounded-full bg-current opacity-70"></span>${escapeHtml(meta.label)}
  </span>`;
};

const statusLabel = (status) => STATUS_META[status]?.label || status || "—";

const renderHistory = (history = []) => {
  const container = document.getElementById("liqDetailHistory");
  const section = document.getElementById("liqDetailHistorySection");
  if (!container || !section) return;
  section.classList.toggle("hidden", !history.length);
  if (!history.length) return;
  container.innerHTML = `<div class="space-y-2">${history
    .map((item) => {
      const comment = item.comment
        ? `<p class="font-body-sm text-body-sm text-on-surface mt-1">${escapeHtml(item.comment)}</p>`
        : "";
      return `
        <div class="flex items-start gap-space-sm rounded border border-surface-variant px-space-sm py-2">
          <span class="material-symbols-outlined text-primary text-[18px]">check_circle</span>
          <div>
            <p class="font-label-md text-label-md font-semibold text-on-surface">${escapeHtml(ACTION_LABELS[item.action] || item.action || "—")} — ${escapeHtml(item.actor_name || "Hệ thống")}</p>
            <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(statusLabel(item.from_status))} → ${escapeHtml(statusLabel(item.to_status))} · ${formatDateTime(item.created_at)}</p>
            ${comment}
          </div>
        </div>
      `;
    })
    .join("")}</div>`;
};

const renderSignatures = (signatures = []) => {
  const container = document.getElementById("liqDetailSignatures");
  const section = document.getElementById("liqDetailSignaturesSection");
  if (!container || !section) return;
  section.classList.toggle("hidden", !signatures.length);
  if (!signatures.length) return;
  container.innerHTML = `<div class="grid grid-cols-1 md:grid-cols-2 gap-space-sm">${signatures
    .map((signature) => {
      const source = String(signature.signature_data || "");
      const validSource = /^data:image\/(png|jpeg|webp);base64,/.test(source);
      const image = validSource
        ? `<img src="${source}" alt="Chữ ký ${escapeHtml(signature.signer_name)}" class="mt-2 max-h-[60px] max-w-full object-contain" />`
        : '<p class="font-body-sm text-body-sm text-on-surface-variant mt-2">Chưa có chữ ký hình ảnh</p>';
      const STAGE_LABELS = {
        SUBMIT: "HR lập đề xuất",
        EMPLOYEE_HANDOVER: "Nhân viên xác nhận bàn giao",
        HR_CHECK: "Chuyên viên Nhân sự kiểm tra",
        ADMIN_CHECK: "Chuyên viên Hành chính kiểm tra",
        PENDING_HR: "Chuyên viên Nhân sự kiểm tra",
        PENDING_DIRECTOR: "Giám đốc ký hoàn tất",
        DIRECTOR_SIGN: "Giám đốc ký hoàn tất",
      };
      return `
        <div class="rounded border border-surface-variant p-space-sm">
          <p class="font-label-md text-label-md font-semibold text-on-surface">${escapeHtml(STAGE_LABELS[signature.stage] || ACTION_LABELS[signature.stage] || signature.role_id || "—")}</p>
          <p class="font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(signature.signer_name)} · ${formatDateTime(signature.signed_at)}</p>
          ${image}
        </div>
      `;
    })
    .join("")}</div>`;
};

const renderDocumentStatus = (statusSelector, buttonSelector, html) => {
  setText(statusSelector, html ? "Đã soạn" : "Chưa có nội dung");
  const button = document.querySelector(buttonSelector);
  if (!button) return;
  button.disabled = !html;
  button.classList.toggle("opacity-50", !html);
  button.classList.toggle("cursor-not-allowed", !html);
};

const renderProgressSteps = (request) => {
  const container = document.getElementById("liqDetailProgressSteps");
  if (!container) return;

  const empConfirmed = Boolean(Number(request.employee_handover_confirmed));
  const hrChecked = Boolean(Number(request.hr_checked));
  const adminChecked = Boolean(Number(request.admin_checked));

  const steps = [
    {
      title: "1. HR lập đề xuất",
      done: true,
      detail: `${request.proposed_by_name || "HR"} đã lập`,
    },
    {
      title: "2. NV xác nhận bàn giao",
      done: empConfirmed,
      active: request.status === "PENDING_EMPLOYEE_HANDOVER",
      detail: empConfirmed ? "Nhân viên đã ký xác nhận" : "Chờ nhân viên xác nhận",
    },
    {
      title: "3. Nhân sự & Hành chính kiểm tra & ký",
      done: (hrChecked && adminChecked) || request.status === "COMPLETED",
      active: request.status === "PENDING_HR",
      detail:
        request.status === "COMPLETED"
          ? "Đã kiểm tra & ký hoàn tất thanh lý"
          : `NS: ${hrChecked ? "Đã ký" : "Chờ"} · HC: ${adminChecked ? "Đã ký" : "Chờ"}`,
    },
  ];

  container.innerHTML = steps
    .map((step) => {
      const boxClass = step.done
        ? "border-emerald-300 bg-emerald-50 text-emerald-900"
        : step.active
          ? "border-primary bg-primary-fixed/50 text-on-primary-fixed"
          : "border-surface-variant bg-surface-container-low text-on-surface-variant";
      const icon = step.done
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

const renderActions = (request) => {
  const section = document.getElementById("liqDetailActionsSection");
  const container = document.getElementById("liqDetailActions");
  const handoverBox = document.getElementById("liqEmployeeHandoverBox");
  if (!section || !container) return;

  const buttons = [];
  const role = state.currentUser?.role_id;
  const isTargetEmployee =
    Number(state.currentUser?.employee_id) > 0 &&
    Number(state.currentUser.employee_id) === Number(request.employee_id);
  const hrChecked = Boolean(Number(request.hr_checked));
  const adminChecked = Boolean(Number(request.admin_checked));

  let showHandoverInput = false;
  let statusHint = "";

  if (request.status === "PENDING_EMPLOYEE_HANDOVER") {
    if (isTargetEmployee) {
      showHandoverInput = true;
      setText("#liqDetailActionsTitle", "Xác nhận bàn giao công việc");
      setText(
        "#liqDetailActionsSubtitle",
        "Vui lòng kiểm tra biên bản bàn giao, nhập ghi chú (nếu có) và ký xác nhận bằng chữ ký cá nhân để chuyển Chuyên viên Nhân sự & Hành chính kiểm tra lại.",
      );
      buttons.push(
        `<button class="h-9 px-space-md rounded bg-primary text-white hover:bg-primary-container font-label-sm text-label-sm flex items-center gap-1.5" data-liq-action="CONFIRM_HANDOVER" type="button"><span class="material-symbols-outlined text-[16px]">draw</span><span>Ký &amp; Xác nhận bàn giao công việc</span></button>`,
      );
    } else if (HR_ROLES.includes(role) || role === "DIRECTOR") {
      setText("#liqDetailActionsTitle", "Đang chờ nhân viên xác nhận bàn giao");
      setText(
        "#liqDetailActionsSubtitle",
        "Hệ thống đã thông báo cho nhân viên. Sau khi nhân viên ký xác nhận bàn giao, Chuyên viên Nhân sự và Hành chính sẽ tiến hành kiểm tra lại.",
      );
      buttons.push(
        `<button class="h-9 px-space-md rounded border border-error text-error hover:bg-error-container font-label-sm text-label-sm" data-liq-action="REJECT" type="button">Hủy / Từ chối đề xuất</button>`,
      );
    }
  } else if (request.status === "PENDING_HR" && !isTargetEmployee) {
    setText("#liqDetailActionsTitle", "Kiểm tra lại bàn giao & ký hoàn tất thanh lý");
    setText(
      "#liqDetailActionsSubtitle",
      "Nhân viên đã xác nhận bàn giao công việc. Chuyên viên Nhân sự và Chuyên viên Hành chính kiểm tra & ký xác nhận là hoàn tất thanh lý (không cần Giám đốc ký).",
    );
    const canHrCheck = HR_ROLES.includes(role) && !hrChecked;
    const canAdminCheck = OFFICE_ADMIN_ROLES.includes(role) && !adminChecked;
    if (canHrCheck) {
      buttons.push(
        `<button class="h-9 px-space-md rounded bg-primary text-white hover:bg-primary-container font-label-sm text-label-sm flex items-center gap-1.5" data-liq-action="HR_CHECK" type="button"><span class="material-symbols-outlined text-[16px]">fact_check</span><span>Chuyên viên Nhân sự kiểm tra &amp; ký</span></button>`,
      );
    }
    if (canAdminCheck) {
      buttons.push(
        `<button class="h-9 px-space-md rounded bg-indigo-700 text-white hover:opacity-90 font-label-sm text-label-sm flex items-center gap-1.5" data-liq-action="ADMIN_CHECK" type="button"><span class="material-symbols-outlined text-[16px]">verified</span><span>Chuyên viên Hành chính kiểm tra &amp; ký</span></button>`,
      );
    }
    if (HR_ROLES.includes(role) || OFFICE_ADMIN_ROLES.includes(role)) {
      if (!canHrCheck && HR_ROLES.includes(role) && !adminChecked) {
        statusHint =
          '<span class="font-body-sm text-body-sm text-emerald-700 font-medium mr-auto">✓ Chuyên viên Nhân sự đã kiểm tra &amp; ký — đang chờ Chuyên viên Hành chính kiểm tra lại.</span>';
      } else if (!canAdminCheck && OFFICE_ADMIN_ROLES.includes(role) && !hrChecked) {
        statusHint =
          '<span class="font-body-sm text-body-sm text-emerald-700 font-medium mr-auto">✓ Chuyên viên Hành chính đã kiểm tra &amp; ký — đang chờ Chuyên viên Nhân sự kiểm tra lại.</span>';
      }
      buttons.push(
        `<button class="h-9 px-space-md rounded border border-orange-400 text-orange-700 hover:bg-orange-50 font-label-sm text-label-sm" data-liq-action="RETURN_HANDOVER" type="button">Yêu cầu NV bàn giao lại</button>`,
      );
      buttons.push(
        `<button class="h-9 px-space-md rounded border border-error text-error hover:bg-error-container font-label-sm text-label-sm" data-liq-action="REJECT" type="button">Từ chối</button>`,
      );
    }
  } else if (request.status === "PENDING_DIRECTOR" && role === "DIRECTOR" && !isTargetEmployee) {
    setText("#liqDetailActionsTitle", "Giám đốc ký hoàn tất thanh lý hợp đồng");
    setText(
      "#liqDetailActionsSubtitle",
      "Nhân viên đã bàn giao, Chuyên viên Nhân sự và Hành chính đã kiểm tra xong. Bấm ký hoàn tất để đóng hợp đồng.",
    );
    buttons.push(
      `<button class="h-9 px-space-md rounded bg-primary text-white hover:bg-primary-container font-label-sm text-label-sm flex items-center gap-1.5" data-liq-action="COMPLETE" type="button"><span class="material-symbols-outlined text-[16px]">draw</span><span>Ký và hoàn tất thanh lý</span></button>`,
    );
    buttons.push(
      `<button class="h-9 px-space-md rounded border border-error text-error hover:bg-error-container font-label-sm text-label-sm" data-liq-action="REJECT" type="button">Từ chối ký</button>`,
    );
  }

  handoverBox?.classList.toggle("hidden", !showHandoverInput);
  section.classList.toggle("hidden", !buttons.length && !statusHint);
  container.innerHTML =
    statusHint + buttons.join("") ||
    '<span class="font-body-sm text-body-sm text-on-surface-variant">Không có thao tác nào cho đề xuất này.</span>';
};

const formatContractPeriod = (contract) => {
  const start = formatDate(contract?.start_date);
  const isIndefinite =
    String(contract?.contract_type || "").toUpperCase() === "INDEFINITE" &&
    !contract?.end_date;
  const end = isIndefinite ? "Không thời hạn" : formatDate(contract?.end_date);
  return `${start} — ${end}`;
};

const renderEmployeeProfileSection = (
  request,
  profile,
  currentContract,
  contracts = [],
) => {
  const section = document.getElementById("liqDetailProfileSection");
  const content = document.getElementById("liqDetailProfileContent");
  if (!section || !content) return;

  const mergedProfile = {
    full_name: profile?.full_name || request.full_name || "—",
    employee_code: profile?.employee_code || request.employee_code || "—",
    position_title: profile?.position_title || request.position_name || "—",
    department_name: profile?.department_name || request.department_name || "—",
    work_status: profile?.work_status || "",
    hire_date: profile?.hire_date || null,
    phone: profile?.phone || "—",
    email: profile?.email || "—",
    grade_level: profile?.grade_level || "—",
    citizen_id: profile?.citizen_id || null,
  };

  setText(
    "#liqDetailProfileEmployee",
    `${mergedProfile.full_name} (${mergedProfile.employee_code})`,
  );

  const infoRows = [
    ["Họ tên", mergedProfile.full_name],
    ["Mã nhân viên", mergedProfile.employee_code],
    ["Chức danh", mergedProfile.position_title],
    ["Phòng ban", mergedProfile.department_name],
    [
      "Trạng thái",
      WORK_STATUS_LABEL[mergedProfile.work_status] ||
        mergedProfile.work_status ||
        "—",
    ],
    ["Ngày vào làm", formatDate(mergedProfile.hire_date)],
    ["Điện thoại", mergedProfile.phone],
    ["Email", mergedProfile.email],
    ["Cấp bậc", mergedProfile.grade_level],
  ];
  if (mergedProfile.citizen_id) {
    infoRows.push(["CCCD/Hộ chiếu", mergedProfile.citizen_id]);
  }

  const infoBlock = `
    <div class="rounded-lg border border-surface-variant p-space-md">
      <h3 class="font-label-lg text-label-lg font-bold text-on-surface mb-space-sm">
        Thông tin hồ sơ
      </h3>
      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-space-md">
        ${infoRows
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

  const primaryContract =
    currentContract || (Array.isArray(contracts) ? contracts[0] : null) || null;
  const otherContracts = (Array.isArray(contracts) ? contracts : [])
    .filter((item) => !primaryContract || Number(item.id) !== Number(primaryContract.id))
    .slice(0, 2);

  let contractBody = `
    <p class="font-body-sm text-body-sm text-on-surface-variant">
      Chưa có hợp đồng lao động nào được ghi nhận.
    </p>
  `;

  if (primaryContract) {
    const primaryMeta = CONTRACT_STATUS_META[primaryContract.status] || {
      label: primaryContract.status || "—",
      badge: "bg-surface-container-high text-on-surface-variant",
    };
    const salaryText =
      primaryContract.signed_salary != null
        ? ` • ${formatMoney(primaryContract.signed_salary)}`
        : "";
    const signedAtText = primaryContract.signed_at
      ? ` · Ký lúc ${formatDateTime(primaryContract.signed_at)}`
      : "";
    contractBody = `
      <div class="rounded-lg border border-primary/30 bg-primary-fixed/25 px-space-md py-space-sm flex flex-col sm:flex-row sm:items-center justify-between gap-space-sm">
        <div>
          <p class="font-body-md text-body-md font-bold text-on-surface">
            ${escapeHtml(primaryContract.contract_code || "Hợp đồng")} • ${escapeHtml(contractTypeLabel(primaryContract.contract_type))}
          </p>
          <p class="font-label-sm text-label-sm text-on-surface-variant mt-0.5">
            ${escapeHtml(formatContractPeriod(primaryContract))}${escapeHtml(salaryText)}${escapeHtml(signedAtText)}
          </p>
        </div>
        <span class="inline-flex items-center self-start sm:self-center rounded-full px-2.5 py-0.5 font-label-sm text-label-sm shrink-0 ${primaryMeta.badge}">
          ${escapeHtml(primaryMeta.label)}
        </span>
      </div>
      ${
        otherContracts.length
          ? `
            <div class="mt-space-sm flex flex-col gap-space-xs">
              <p class="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">Hợp đồng khác</p>
              ${otherContracts
                .map((contract) => {
                  const meta = CONTRACT_STATUS_META[contract.status] || {
                    label: contract.status || "—",
                    badge: "bg-surface-container-high text-on-surface-variant",
                  };
                  const contractSalary =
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
                          ${escapeHtml(formatContractPeriod(contract))}${escapeHtml(contractSalary)}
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
    `;
  }

  const contractBlock = `
    <div class="rounded-lg border border-surface-variant p-space-md">
      <h3 class="font-label-lg text-label-lg font-bold text-on-surface mb-space-sm">
        Hợp đồng hiện tại
      </h3>
      ${contractBody}
    </div>
  `;

  content.innerHTML = `${infoBlock}${contractBlock}`;
  section.classList.remove("hidden");
};

const renderDetail = () => {
  const request = state.request;
  if (!request) return;

  const code = request.code || `#${request.id}`;
  document.getElementById("liqDetailCode").textContent = code;
  const statusElement = document.getElementById("liqDetailStatus");
  if (statusElement) statusElement.innerHTML = statusBadge(request.status);
  setText("#liqDetailUpdatedAt", `Cập nhật lúc ${formatDateTime(request.updated_at)}`);
  setText("#liqDetailSource", SOURCE_LABELS[request.source_type] || request.source_type);
  setText(
    "#liqDetailEmployee",
    [request.full_name, request.employee_code].filter(Boolean).join(" · ") || "—",
  );
  setText("#liqDetailDepartment", request.department_name);
  setText("#liqDetailPosition", request.position_name);
  setText("#liqDetailEffectiveDate", formatDate(request.effective_date));
  setText(
    "#liqDetailProposedBy",
    [request.proposed_by_name, request.proposed_by_role].filter(Boolean).join(" · ") || "—",
  );
  setText(
    "#liqDetailSourceRequest",
    request.source_request_id ? `#${request.source_request_id}` : "—",
  );
  setText("#liqDetailSubmittedAt", formatDateTime(request.submitted_at));
  setText("#liqDetailCompletedAt", formatDateTime(request.completed_at));
  setText(
    "#liqDetailSignatureStatus",
    Number(request.has_director_signature) ? "Đã ký" : "Chưa ký",
  );
  setText("#liqDetailReason", request.reason);
  setText("#liqDetailViolationReference", request.violation_reference);
  setText("#liqDetailHandoverNote", request.handover_note);
  setText("#liqDetailSettlementNote", request.settlement_note);

  document.getElementById("liqDetailRejectBlock")?.classList.toggle(
    "hidden",
    !request.reject_reason,
  );
  setText("#liqDetailRejectReason", request.reject_reason);

  renderDocumentStatus(
    "#liqDetailHandoverDocStatus",
    "#btnViewHandoverDocument",
    request.handover_document_html,
  );
  renderDocumentStatus(
    "#liqDetailTerminationDocStatus",
    "#btnViewTerminationDocument",
    request.termination_document_html,
  );
  renderProgressSteps(request);
  renderEmployeeProfileSection(
    request,
    state.employeeProfile,
    state.currentContract,
    state.contracts,
  );
  renderActions(request);
  renderHistory(state.history);
  renderSignatures(state.signatures);
};

const loadDetail = async (id, { preserveNotice = false } = {}) => {
  const sequence = ++state.requestSeq;
  if (!preserveNotice) hideNotice();
  document.getElementById("liquidationDetailLoading")?.classList.remove("hidden");
  document.getElementById("liquidationDetailContent")?.classList.add("hidden");
  try {
    const response = await api.get(`/liquidation-requests/${id}`);
    if (sequence !== state.requestSeq) return;
    const data = response?.data?.data || {};
    state.request = data.request || null;
    state.history = Array.isArray(data.history) ? data.history : [];
    state.signatures = Array.isArray(data.signatures) ? data.signatures : [];
    state.employeeProfile = data.employee_profile || null;
    state.currentContract = data.current_contract || null;
    state.contracts = Array.isArray(data.contracts) ? data.contracts : [];
    if (!state.request) throw new Error("Không tìm thấy đề xuất thanh lý");
    renderDetail();
    document.getElementById("liquidationDetailContent")?.classList.remove("hidden");
  } catch (error) {
    if (sequence !== state.requestSeq) return;
    showNotice(
      error?.response?.data?.message || "Không thể tải chi tiết đề xuất thanh lý.",
      true,
    );
  } finally {
    if (sequence === state.requestSeq) {
      document.getElementById("liquidationDetailLoading")?.classList.add("hidden");
    }
  }
};

const parseDocumentContent = (value) => {
  if (!value) return null;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    return null;
  }
};

const appendLiquidationSignaturesHtml = (html, signatures = []) => {
  const base = String(html || "").replace(
    /<!-- HRM_LIQUIDATION_SIGNATURE_START -->[\s\S]*?<!-- HRM_LIQUIDATION_SIGNATURE_END -->/g,
    "",
  );
  if (!Array.isArray(signatures) || !signatures.length) return base;
  const STAGE_LABELS = {
    SUBMIT: "HR lập đề xuất",
    EMPLOYEE_HANDOVER: "Nhân viên xác nhận bàn giao",
    HR_CHECK: "Chuyên viên Nhân sự kiểm tra",
    ADMIN_CHECK: "Chuyên viên Hành chính kiểm tra",
    PENDING_HR: "Chuyên viên Nhân sự kiểm tra",
    PENDING_DIRECTOR: "Giám đốc ký hoàn tất",
    DIRECTOR_SIGN: "Giám đốc ký hoàn tất",
  };
  const rows = signatures
    .map((sig) => {
      const source = String(sig.signature_data || "");
      const valid = /^data:image\/(png|jpeg|webp);base64,/.test(source);
      const label = STAGE_LABELS[sig.stage] || sig.role_id || "Người ký";
      const cell = valid
        ? `<p style="text-align:center;"><img src="${source}" alt="Chữ ký ${escapeHtml(sig.signer_name || "")}" style="max-width:180px;max-height:70px;object-fit:contain;display:inline-block;"></p>`
        : `<p style="text-align:center;color:#777;">Chưa có chữ ký</p>`;
      return `<tr>
        <td style="padding:6px 8px;border:1px solid #ccc;width:32%;"><p><strong>${escapeHtml(label)}</strong><br>${escapeHtml(sig.signer_name || "—")}</p></td>
        <td style="padding:6px 8px;border:1px solid #ccc;text-align:center;">${cell}</td>
        <td style="padding:6px 8px;border:1px solid #ccc;width:24%;"><p>${escapeHtml(formatDateTime(sig.signed_at))}</p></td>
      </tr>`;
    })
    .join("");
  return `${base}
<!-- HRM_LIQUIDATION_SIGNATURE_START -->
<h3 style="margin-top:24px;">Ký duyệt</h3>
<table style="width:100%;border-collapse:collapse;font-size:12px;">
  <tbody>${rows}</tbody>
</table>
<!-- HRM_LIQUIDATION_SIGNATURE_END -->`;
};

const openDocument = (kind) => {
  const request = state.request;
  if (!request) return;

  const isHandover = kind === "handover";
  const title = isHandover
    ? "Biên bản bàn giao công việc và tài sản"
    : "Biên bản thanh lý hợp đồng";
  const type = isHandover ? "LIQUIDATION_HANDOVER" : "LIQUIDATION_TERMINATION";
  const templateId = isHandover ? "handover" : "termination-minutes";
  const draftKey = isHandover
    ? HANDOVER_DETAIL_DRAFT_KEY
    : TERMINATION_DETAIL_DRAFT_KEY;
  const rawHtml = isHandover
    ? request.handover_document_html
    : request.termination_document_html;

  if (!rawHtml) {
    showNotice("Biên bản này chưa có nội dung để xem.", true);
    return;
  }

  const html = appendLiquidationSignaturesHtml(rawHtml, state.signatures);

  const draft = {
    type,
    template_id: templateId,
    title,
    number: "",
    meta: { title, number: "" },
    content: null,
    html,
    saved_at: request.updated_at || new Date().toISOString(),
  };
  const context = {
    type,
    template_id: templateId,
    draft_key: draftKey,
    return_hash: window.location.hash || LIST_HASH,
    return_key: "hrm.liquidation.reopenDetail",
    read_only: true,
  };

  try {
    sessionStorage.setItem(draftKey, JSON.stringify(draft));
    sessionStorage.setItem(
      DETAIL_DOCUMENT_CONTEXT_KEY,
      JSON.stringify(context),
    );
  } catch (error) {
    showNotice("Không thể mở văn bản. Vui lòng thử lại.", true);
    return;
  }

  window.location.hash = EDITOR_HASH;
};

const showRejectModalError = (message) => {
  const errorEl = document.getElementById("liqDetailRejectError");
  if (!errorEl) return;
  errorEl.textContent = message;
  errorEl.classList.remove("hidden");
};

const hideRejectModalError = () => {
  const errorEl = document.getElementById("liqDetailRejectError");
  if (!errorEl) return;
  errorEl.textContent = "";
  errorEl.classList.add("hidden");
};

const openRejectModal = (action) => {
  state.rejectAction = action;
  hideRejectModalError();
  const isReturn = action === "RETURN_HANDOVER";
  setText(
    "#liqDetailRejectModalTitle",
    isReturn ? "Yêu cầu nhân viên bàn giao lại" : "Từ chối đề xuất thanh lý",
  );
  setText(
    "#btnConfirmLiquidationDetailReject",
    isReturn ? "Gửi yêu cầu bàn giao lại" : "Xác nhận từ chối",
  );
  const input = document.getElementById("liqDetailRejectInput");
  if (input) {
    input.value = "";
    input.placeholder = isReturn
      ? "Nhập nội dung bàn giao cần bổ sung/kiểm tra lại..."
      : "Nhập lý do từ chối";
  }
  const modal = document.getElementById("modal-liquidation-detail-reject");
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  input?.focus();
};

const closeRejectModal = () => {
  state.rejectAction = null;
  hideRejectModalError();
  const modal = document.getElementById("modal-liquidation-detail-reject");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const ACTIONS_REQUIRING_SIGNATURE = [
  "CONFIRM_HANDOVER",
  "HR_CHECK",
  "ADMIN_CHECK",
  "COMPLETE",
];

const setActionButtonBusy = (button, busy, busyLabel = "Đang xử lý...") => {
  if (!button) return;
  if (busy) {
    if (!button.dataset.originalHtml) {
      button.dataset.originalHtml = button.innerHTML;
    }
    button.disabled = true;
    button.classList.add("opacity-70", "cursor-wait");
    button.innerHTML = `<span>${escapeHtml(busyLabel)}</span>`;
  } else {
    button.disabled = false;
    button.classList.remove("opacity-70", "cursor-wait");
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
  }
};

const processRequest = async (
  action,
  rejectReason = "",
  triggerButton = null,
) => {
  const request = state.request;
  if (!request || state.processing) return;
  state.processing = true;
  hideNotice();
  hideRejectModalError();
  setActionButtonBusy(triggerButton, true);

  try {
    if (ACTIONS_REQUIRING_SIGNATURE.includes(action)) {
      try {
        const sigRes = await api.get("/signatures/me");
        if (!sigRes.data?.data?.signature_data) {
          showNotice(
            "Bạn chưa tạo chữ ký cá nhân. Vui lòng vẽ hoặc tải ảnh chữ ký rồi thực hiện lại thao tác này.",
            true,
          );
          openSignatureModal();
          return;
        }
      } catch {
        // Backend will validate
      }
    }

    const handoverInput = document
      .getElementById("liqEmployeeHandoverInput")
      ?.value?.trim();
    const res = await api.post(`/liquidation-requests/${request.id}/process`, {
      action,
      reject_reason: rejectReason || undefined,
      handover_note:
        action === "CONFIRM_HANDOVER" ? handoverInput || undefined : undefined,
    });
    closeRejectModal();
    const resultData = res.data?.data || {};
    let msg = "Đã xử lý đề xuất thanh lý.";
    if (action === "CONFIRM_HANDOVER") {
      msg =
        "Bạn đã ký xác nhận bàn giao công việc. Hồ sơ đã chuyển Chuyên viên Nhân sự và Hành chính kiểm tra lại.";
    } else if (action === "HR_CHECK") {
      msg =
        resultData.status === "COMPLETED"
          ? "Chuyên viên Nhân sự và Hành chính đều đã kiểm tra & ký xác nhận. Hồ sơ thanh lý hợp đồng đã hoàn tất!"
          : "Chuyên viên Nhân sự đã kiểm tra & ký xác nhận. Đang chờ Chuyên viên Hành chính kiểm tra & ký hoàn tất.";
    } else if (action === "ADMIN_CHECK") {
      msg =
        resultData.status === "COMPLETED"
          ? "Chuyên viên Hành chính và Nhân sự đều đã kiểm tra & ký xác nhận. Hồ sơ thanh lý hợp đồng đã hoàn tất!"
          : "Chuyên viên Hành chính đã kiểm tra & ký xác nhận. Đang chờ Chuyên viên Nhân sự kiểm tra & ký hoàn tất.";
    } else if (action === "RETURN_HANDOVER") {
      msg = "Đã trả hồ sơ về nhân viên để bổ sung và xác nhận lại bàn giao.";
    } else if (action === "COMPLETE") {
      msg = "Giám đốc đã ký và hoàn tất thanh lý hợp đồng.";
    }
    showNotice(msg);
    await loadDetail(request.id, { preserveNotice: true });
  } catch (error) {
    const msg =
      error?.response?.data?.message || "Không thể xử lý đề xuất thanh lý.";
    showRejectModalError(msg);
    showNotice(msg, true);
    if (msg.toLowerCase().includes("chữ ký")) openSignatureModal();
  } finally {
    state.processing = false;
    setActionButtonBusy(triggerButton, false);
  }
};

const bindEvents = () => {
  const currentHash = window.location.hash;
  const returnTarget = resolveReturnTarget(
    currentHash,
    LIST_HASH,
    "Danh sách đề xuất thanh lý",
  );
  const backBtn = document.getElementById("btnBackLiquidationList");
  const backLabel = backBtn?.querySelector("span:last-child");
  if (backLabel) backLabel.textContent = returnTarget.label;
  bindOnce(backBtn, "click", () => {
    window.location.hash = returnTarget.hash;
  });
  bindOnce(document.getElementById("btnLiqOpenMySignature"), "click", () => {
    openSignatureModal();
  });
  bindOnce(document.getElementById("btnViewHandoverDocument"), "click", () => {
    openDocument("handover");
  });
  bindOnce(document.getElementById("btnViewTerminationDocument"), "click", () => {
    openDocument("termination");
  });
  bindOnce(document.getElementById("liqDetailActions"), "click", (event) => {
    const button = event.target.closest("[data-liq-action]");
    if (!button || button.disabled || state.processing) return;
    const action = button.getAttribute("data-liq-action");
    if (action === "REJECT" || action === "RETURN_HANDOVER") {
      openRejectModal(action);
      return;
    }
    processRequest(action, "", button);
  });
  bindOnce(document.getElementById("liqDetailRejectInput"), "input", () => {
    hideRejectModalError();
  });
  bindOnce(document.getElementById("btnCancelLiquidationDetailReject"), "click", () => {
    if (!state.processing) closeRejectModal();
  });
  bindOnce(document.getElementById("modal-liquidation-detail-reject"), "click", (event) => {
    if (event.target === event.currentTarget && !state.processing) closeRejectModal();
  });
  bindOnce(document.getElementById("btnConfirmLiquidationDetailReject"), "click", (event) => {
    if (state.processing) return;
    const action = state.rejectAction || "REJECT";
    const reason = document.getElementById("liqDetailRejectInput")?.value || "";
    if (!reason.trim()) {
      showRejectModalError(
        action === "RETURN_HANDOVER"
          ? "Vui lòng nhập nội dung yêu cầu bàn giao lại."
          : "Vui lòng nhập lý do từ chối.",
      );
      document.getElementById("liqDetailRejectInput")?.focus();
      return;
    }
    processRequest(action, reason, event.currentTarget);
  });
};

export const initLiquidationDetail = (
  user = getCurrentUser(),
  id,
) => {
  if (!user) {
    logout();
    return;
  }
  if (!id) {
    window.location.hash = LIST_HASH;
    return;
  }

  ensureViewMounted();
  if (!window.__HRM_SPA__) setupShell(user);

  state.currentUser = user;
  state.processing = false;
  bindEvents();
  loadDetail(id);
};
