import {
  getCurrentUser,
  hasAnyPermission,
  hasPermission,
  logout,
  updateCurrentUser,
} from "../services/auth.service.js";
import api from "../services/api.js";
import { requireDevicePermission } from "../services/deviceSecurity.js";
import { UI_PERMISSIONS, getUiAccess } from "../utils/uiAccess.js";
import {
  applyRbacToDOM,
  getEffectiveUser,
  hasMinScope,
  renderPreviewBanner,
} from "../utils/rbac.js";
import { renderDynamicSidebar } from "../config/sidebarConfig.js";
import { fetchMyPayrollHistory } from "./payroll/payrollApi.js";
import { money, statusLabel } from "./payroll/payrollFormat.js";
import { Human } from "@vladmandic/human";

const ROLE_LABELS = {
  SUPER_ADMIN: "Quản trị hệ thống (IT Admin)",
  DIRECTOR: "Ban Giám đốc (BOD / CEO)",
  HR_ADMIN: "Quản lý Nhân sự (HR)",
  CB_PAYROLL: "Chuyên viên C&B (Lương & BHXH)",
  OFFICE_ADMIN: "Quản lý Hành chính (Admin)",
  MANAGER: "Trưởng bộ phận (Manager)",
  EMPLOYEE: "Nhân viên (Employee)",
};

const CARD_PERMISSIONS = {
  "Tất cả nhân viên": ["HR.PROFILE_VIEW"],
  "Nhân viên đang làm": ["HR.PROFILE_VIEW"],
  "Nhân viên đã nghỉ": ["HR.PROFILE_VIEW"],
  "Hợp đồng lao động": ["HR.CONTRACT_MANAGE"],
  "Sơ đồ phòng ban": ["HR.PROFILE_VIEW"],
  "Bảng chấm công tháng": ["ATT.VIEW"],
  "Phân ca làm việc": ["ATT.SHIFT_OT_MANAGE"],
  "Dữ liệu máy chấm công": ["ATT.VIEW"],
  "Làm thêm giờ (OT)": ["ATT.SHIFT_OT_MANAGE", "ESS.SELF_PROFILE"],
  "Giải trình đi muộn/về sớm": ["ATT.LATE_EXPLAIN_SELF", "ATT.LATE_EXPLAIN_APPROVE", "ATT.LATE_EXPLAIN_HR_VERIFY", "ATT.LATE_EXPLAIN_POLICY"],
  "Quỹ phép năm": ["LEAVE.QUOTA_MANAGE", "LEAVE.VIEW_REQUEST"],
  "Đơn xin nghỉ phép": ["LEAVE.VIEW_REQUEST", "LEAVE.APPROVE"],
  "Tạo & Kết chuyển phép": ["LEAVE.QUOTA_MANAGE"],
  "Nghỉ bù làm thêm": ["LEAVE.VIEW_REQUEST"],
  "Hồ sơ BHXH / BHYT": ["INS.BHXH_MANAGE"],
  "Báo tăng / Báo giảm BH": ["INS.BHXH_MANAGE"],
  "Chế độ Thai sản & Ốm đau": ["INS.MATERNITY_ACCIDENT"],
  "Bảo hiểm sức khỏe": ["INS.BHXH_MANAGE"],
  "Thưởng theo KPI/OKR": ["P3.VIEW", "P3.CALCULATE_APPROVE"],
  "Hoa hồng kinh doanh": ["P3.VIEW", "P3.CALCULATE_APPROVE"],
  "Lương khoán sản phẩm": ["P3.VIEW", "P3.CALCULATE_APPROVE"],
  "Quỹ thưởng dự án": ["P3.CALCULATE_APPROVE"],
  "Bảng tính lương tháng": ["PAY.RUN_PAYROLL"],
  "Quy chế & Thang bảng lương": ["PAY.VIEW_OWN_PAYSLIP"],
  "Thuế TNCN & Giảm trừ": ["PAY.RUN_PAYROLL"],
  "Khen thưởng & Kỷ luật": ["HR.REWARD_DISCIPLINE"],
  "Phiếu lương (Payslip)": ["PAY.VIEW_OWN_PAYSLIP"],
  "Yêu cầu tuyển dụng": ["REC.MANAGE"],
  "Kho ứng viên (CV)": ["REC.MANAGE"],
  "Lịch phỏng vấn & Đánh giá": ["REC.MANAGE"],
  "Tiếp nhận Onboarding": ["REC.MANAGE"],
  "Kế hoạch đào tạo": ["TRN.MANAGE"],
  "Khóa học trực tuyến": ["TRN.VIEW_JOIN", "TRN.MANAGE"],
  "Thi sát hạch & Chứng chỉ": ["TRN.MANAGE"],
  "Tài liệu & Cam kết đào tạo": ["TRN.VIEW_JOIN", "TRN.MANAGE"],
  "Thiết lập mục tiêu KPI": ["EVAL.SELF_ASSESS", "EVAL.REVIEW_9BOX"],
  "Đánh giá năng lực 360": ["EVAL.REVIEW_9BOX"],
  "Ma trận nhân tài 9-Box": ["EVAL.REVIEW_9BOX"],
  "Đánh giá HĐ thử việc": ["EVAL.REVIEW_9BOX"],
  "Danh mục trang thiết bị": ["ASSET.ALLOCATE_MANAGE", "ASSET.VIEW_OWN"],
  "Cấp phát & Bàn giao": ["ASSET.ALLOCATE_MANAGE"],
  "Thu hồi khi nghỉ việc": ["ASSET.ALLOCATE_MANAGE"],
  "Báo hỏng & Đền bù": ["ASSET.VIEW_OWN", "ASSET.ALLOCATE_MANAGE"],
  "Cổng thông tin cá nhân": [],
  "Lịch sử chấm công": ["ESS.SELF_PROFILE"],
  "Lương của tôi": ["PAY.VIEW_OWN_PAYSLIP", "ESS.SELF_PROFILE"],
  "Tạo đơn từ trực tuyến": ["LEAVE.VIEW_REQUEST", "ESS.SELF_PROFILE"],
  "Đề xuất thanh lý hợp đồng": [],
  "Chữ ký của tôi": [],
  "Trung tâm Phê duyệt": [...UI_PERMISSIONS.approvals],
  "Bản tin & Nội quy công ty": [],
  "Dashboard Biến động nhân sự": ["BI.DASHBOARD_VIEW"],
  "Báo cáo Chi phí quỹ lương": ["BI.DASHBOARD_VIEW"],
  "Báo cáo Chuyên cần & OT": ["BI.DASHBOARD_VIEW"],
  "Báo cáo Hiệu quả tuyển dụng": ["BI.DASHBOARD_VIEW"],
};

const NAV_PERMISSIONS = {
  "menu-launcher": [],
  "nhan-su": ["HR.PROFILE_VIEW"],
  "lich-bieu": [],
  "nghi-phep": ["LEAVE.VIEW_REQUEST", "LEAVE.APPROVE", "LEAVE.QUOTA_MANAGE"],
  "bao-hiem": ["INS.BHXH_MANAGE", "INS.MATERNITY_ACCIDENT"],
  "khen-thuong": ["HR.REWARD_DISCIPLINE", "P3.VIEW", "P3.CALCULATE_APPROVE"],
  "tien-luong": ["PAY.VIEW_OWN_PAYSLIP", "PAY.RUN_PAYROLL", "P3.VIEW"],
  "tuyen-dung": ["REC.MANAGE"],
  "dao-tao": ["TRN.VIEW_JOIN", "TRN.MANAGE"],
  "danh-gia": ["EVAL.SELF_ASSESS", "EVAL.REVIEW_9BOX"],
  "tai-san": ["ASSET.VIEW_OWN", "ASSET.ALLOCATE_MANAGE"],
  "bao-cao": ["BI.DASHBOARD_VIEW"],
  "thong-tin-noi-bo": [],
  "cham-cong": ["ATT.VIEW"],
  "phan-quyen": UI_PERMISSIONS.system,
  "quan-ly-thiet-bi": UI_PERMISSIONS.system,
};

const ACTION_BUTTONS = {
  SUPER_ADMIN: [
    {
      label: "Cấp phát / Thu hồi thiết bị",
      icon: "inventory",
      permission: "ASSET.ALLOCATE_MANAGE",
    },
    {
      label: "Kiểm tra log máy chấm công",
      icon: "fingerprint",
      permission: "ATT.VIEW",
    },
  ],
  DIRECTOR: [
    {
      label: "Duyệt Bảng lương tổng",
      icon: "fact_check",
      permission: "PAY.RUN_PAYROLL",
    },
    {
      label: "Duyệt Quỹ thưởng P3",
      icon: "price_check",
      permission: "P3.CALCULATE_APPROVE",
    },
    {
      label: "Duyệt Đơn nghỉ phép",
      icon: "approval",
      permission: "LEAVE.APPROVE",
    },
    {
      label: "Duyệt Định biên Tuyển dụng",
      icon: "person_add",
      permission: "REC.MANAGE",
    },
  ],
  HR_ADMIN: [
    {
      label: "+ Thêm nhân viên",
      icon: "person_add",
      permission: "HR.PROFILE_MANAGE",
    },
    {
      label: "Sửa hồ sơ & lương cá nhân",
      icon: "edit_note",
      permission: "HR.PROFILE_MANAGE",
    },
    {
      label: "Tạo/Gia hạn hợp đồng",
      icon: "history_edu",
      permission: "HR.CONTRACT_MANAGE",
    },
    {
      label: "Khởi tạo phép năm",
      icon: "event_available",
      permission: "LEAVE.QUOTA_MANAGE",
    },
    {
      label: "Tiếp nhận Onboard",
      icon: "how_to_reg",
      permission: "REC.MANAGE",
    },
    {
      label: "Tạo khóa đào tạo",
      icon: "school",
      permission: "TRN.MANAGE",
    },
  ],
  CB_PAYROLL: [
    {
      label: "Chốt bảng công",
      icon: "task_alt",
      permission: "ATT.SHIFT_OT_MANAGE",
    },
    {
      label: "Báo tăng/giảm BHXH",
      icon: "health_and_safety",
      permission: "INS.BHXH_MANAGE",
    },
    {
      label: "Tính thưởng P3",
      icon: "calculate",
      permission: "P3.CALCULATE_APPROVE",
    },
    {
      label: "Chạy bảng lương tháng & Thuế TNCN",
      icon: "payments",
      permission: "PAY.RUN_PAYROLL",
    },
  ],
  OFFICE_ADMIN: [
    {
      label: "Nhập kho thiết bị",
      icon: "add_box",
      permission: "ASSET.ALLOCATE_MANAGE",
    },
    {
      label: "Cấp phát / Thu hồi & Tính đền bù thiết bị",
      icon: "swap_horiz",
      permission: "ASSET.ALLOCATE_MANAGE",
    },
    {
      label: "Ghi nhận Tai nạn lao động",
      icon: "report",
      permission: "INS.MATERNITY_ACCIDENT",
    },
  ],
  MANAGER: [
    {
      label: "Phân ca & Duyệt OT phòng mình",
      icon: "schedule",
      permission: "ATT.SHIFT_OT_MANAGE",
    },
    {
      label: "Duyệt đơn nghỉ phép nhân viên trong phòng",
      icon: "approval",
      permission: "LEAVE.APPROVE",
    },
    {
      label: "Chấm điểm KPI cấp dưới",
      icon: "rate_review",
      permission: "EVAL.REVIEW_9BOX",
    },
    {
      label: "Đề xuất tuyển dụng",
      icon: "person_search",
      permission: "REC.MANAGE",
    },
  ],
  EMPLOYEE: [
    {
      label: "+ Tạo đơn xin nghỉ phép",
      icon: "event_note",
      permission: "LEAVE.VIEW_REQUEST",
    },
    {
      label: "Tự đánh giá KPI",
      icon: "fact_check",
      permission: "EVAL.SELF_ASSESS",
    },
    {
      label: "Báo hỏng thiết bị",
      icon: "report_problem",
      permission: "ASSET.VIEW_OWN",
    },
  ],
};

const ACTION_CATEGORY = {
  "Cấp phát / Thu hồi thiết bị": 10,
  "Kiểm tra log máy chấm công": 2,
  "Duyệt Bảng lương tổng": 6,
  "Duyệt Quỹ thưởng P3": 5,
  "Duyệt Đơn nghỉ phép": 3,
  "Duyệt Định biên Tuyển dụng": 7,
  "+ Thêm nhân viên": 1,
  "Sửa hồ sơ & lương cá nhân": 1,
  "Tạo/Gia hạn hợp đồng": 1,
  "Khởi tạo phép năm": 3,
  "Tiếp nhận Onboard": 7,
  "Tạo khóa đào tạo": 8,
  "Chốt bảng công": 2,
  "Báo tăng/giảm BHXH": 4,
  "Tính thưởng P3": 5,
  "Chạy bảng lương tháng & Thuế TNCN": 6,
  "Nhập kho thiết bị": 10,
  "Cấp phát / Thu hồi & Tính đền bù thiết bị": 10,
  "Ghi nhận Tai nạn lao động": 4,
  "Phân ca & Duyệt OT phòng mình": 2,
  "Duyệt đơn nghỉ phép nhân viên trong phòng": 3,
  "Chấm điểm KPI cấp dưới": 9,
  "Đề xuất tuyển dụng": 7,
  "+ Tạo đơn xin nghỉ phép": 3,
  "Tự đánh giá KPI": 9,
  "Báo hỏng thiết bị": 10,
};

const escapeHtml = (value) => {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

const setupHeaderUser = (user) => {
  const button = document.getElementById("userMenuBtn");
  const dropdown = document.getElementById("userMenuDropdown");
  if (!button || !dropdown) return;

  const roleLabel = ROLE_LABELS[user.role_id] || user.role_name || user.role_id;

  dropdown.innerHTML = `
    <div class="flex items-center gap-3">
      <div class="w-10 h-10 rounded-full bg-primary-container text-on-primary flex items-center justify-center shrink-0">
        <span class="material-symbols-outlined text-[22px]">account_circle</span>
      </div>
      <div class="min-w-0">
        <p class="font-body-lg text-body-lg font-bold truncate">${escapeHtml(user.full_name)}</p>
        <p class="font-label-md text-label-md text-on-surface-variant">${escapeHtml(user.employee_code)}</p>
      </div>
    </div>
    <div class="mt-3 pt-3 border-t border-surface-variant space-y-1.5 font-body-sm text-body-sm">
      <p><span class="text-on-surface-variant">Phòng ban:</span> <span class="font-medium">${escapeHtml(user.department_name || "-")}</span></p>
      <p><span class="text-on-surface-variant">Vị trí:</span> <span class="font-medium">${escapeHtml(user.position_title || "-")}</span></p>
      <p><span class="text-on-surface-variant">Vai trò:</span> <span class="font-medium">${escapeHtml(roleLabel)}</span></p>
    </div>
    <div class="mt-3 pt-3 border-t border-surface-variant">
      <button
        id="btnOpenSignatureFromMenu"
        type="button"
        class="w-full h-9 px-3 rounded-lg bg-primary-fixed/60 hover:bg-primary-fixed text-on-primary-fixed font-label-md text-label-md font-semibold flex items-center justify-center gap-1.5 transition-colors"
      >
        <span class="material-symbols-outlined text-[18px]">draw</span>
        <span>Chữ ký cá nhân của tôi</span>
      </button>
    </div>
  `;

  dropdown
    .querySelector("#btnOpenSignatureFromMenu")
    ?.addEventListener("click", (event) => {
      event.stopPropagation();
      dropdown.classList.add("hidden");
      openSignatureModal();
    });

  if (button.dataset.bound === "1") return;
  button.dataset.bound = "1";

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    dropdown.classList.toggle("hidden");
  });

  document.addEventListener("click", (event) => {
    if (dropdown.classList.contains("hidden")) return;
    if (!dropdown.contains(event.target) && !button.contains(event.target)) {
      dropdown.classList.add("hidden");
    }
  });
};

const applyCardPermissions = (rawUser) => {
  const user = getEffectiveUser(rawUser);
  if (!user) return;
  document.querySelectorAll(".hrm-module-actions").forEach((el) => el.remove());

  const cards = document.querySelectorAll(".action-card");
  const access = getUiAccess(user);
  const isDeptOrAbove = hasMinScope("DEPARTMENT", user);

  cards.forEach((card) => {
    const title = card.getAttribute("data-title") || "";
    const categorySection = card.closest(".category-block");
    const categoryId = Number(categorySection?.getAttribute("data-category") || 0);
    const isEssCategory = categoryId === 11;
    const requiredPermissions = CARD_PERMISSIONS[title];
    let allowed = true;

    if (!isEssCategory && !isDeptOrAbove) {
      allowed = false;
    } else if (Array.isArray(requiredPermissions) && requiredPermissions.length) {
      allowed = hasAnyPermission(requiredPermissions, user);
    }

    if (
      title === "Hợp đồng lao động" &&
      isDeptOrAbove &&
      String(user?.role_id || "").toUpperCase() === "DIRECTOR"
    ) {
      allowed = true;
    }

    if (
      title === "Trung tâm Phê duyệt" &&
      (!isDeptOrAbove || !hasAnyPermission(UI_PERMISSIONS.approvals, user))
    ) {
      allowed = false;
    }

    if (title === "Chữ ký của tôi") {
      allowed = true;
    }

    if (title === "Đề xuất thanh lý hợp đồng") {
      const canAccessLiquidation = [
        "EMPLOYEE",
        "MANAGER",
        "HR_ADMIN",
        "OFFICE_ADMIN",
        "DIRECTOR",
        "SUPER_ADMIN",
      ].includes(user.role_id);
      allowed = canAccessLiquidation;
      const heading = card.querySelector("h4");
      const desc = card.querySelector("p");
      if (user.role_id === "EMPLOYEE") {
        if (heading) heading.textContent = "Bàn giao & Thanh lý HĐ";
        if (desc) desc.textContent = "Xác nhận bàn giao công việc & theo dõi thanh lý";
      } else if (user.role_id === "OFFICE_ADMIN") {
        if (heading) heading.textContent = "Kiểm tra bàn giao & Thanh lý";
        if (desc) desc.textContent = "Hành chính kiểm tra bàn giao tài sản, công việc";
      }
    }

    if (title === "Trung tâm Phê duyệt") {
      const heading = card.querySelector("h4");
      if (hasAnyPermission(["PAY.RUN_PAYROLL", "P3.CALCULATE_APPROVE"], user)) {
        if (heading) heading.textContent = "Đơn chờ Giám đốc duyệt";
        card.setAttribute("data-title", "Đơn chờ Giám đốc duyệt");
      } else if (
        hasAnyPermission(["HR.PROFILE_MANAGE", "ATT.LATE_EXPLAIN_HR_VERIFY"], user)
      ) {
        if (heading) heading.textContent = "Đơn chờ HR xử lý";
        card.setAttribute("data-title", "Đơn chờ HR xử lý");
      } else {
        if (heading) heading.textContent = "Trung tâm Phê duyệt";
        card.setAttribute("data-title", "Trung tâm Phê duyệt");
      }
    }

    if (
      ["Bảng tính lương tháng", "Phiếu lương (Payslip)"].includes(title) &&
      isDeptOrAbove &&
      (access.canViewOfficialPayroll || access.canViewOwnPayslip)
    ) {
      allowed = true;
    }

    if (title === "Lương của tôi") {
      allowed = Boolean(access.canViewOwnPayslip);
    }

    if (
      !access.canViewEmployees &&
      ["Tất cả nhân viên", "Nhân viên đang làm", "Nhân viên đã nghỉ", "Sơ đồ phòng ban"].includes(
        title,
      )
    ) {
      allowed = false;
    }

    if (!allowed) {
      card.dataset.denied = "1";
      card.style.display = "none";
    } else {
      delete card.dataset.denied;
      card.style.display = "flex";
    }
  });

  document.querySelectorAll(".category-block").forEach((section) => {
    const visibleCards = Array.from(
      section.querySelectorAll(".action-card"),
    ).filter((card) => card.dataset.denied !== "1");

    const countBadge = section.querySelector(
      ".category-header span.bg-primary-fixed",
    );
    if (countBadge) countBadge.textContent = String(visibleCards.length);

    section.style.display = visibleCards.length ? "block" : "none";
  });

  const launcher = document.getElementById("launcherWorkspace");
  if (launcher) launcher.style.display = "";
};

const applyNavPermissions = (rawUser) => {
  const user = getEffectiveUser(rawUser);
  if (!user) return;
  renderDynamicSidebar(user, window.location.hash);
};

const ensurePermissionsNav = () => {
  // Handled dynamically by renderDynamicSidebar in sidebarConfig.js
};

const showToast = (message, options = {}) => {
  const oldToast = document.getElementById(options.id || "hrmToast");
  if (oldToast) oldToast.remove();

  const toast = document.createElement("div");
  toast.id = options.id || "hrmToast";
  toast.className =
    options.className ||
    "fixed bottom-5 right-5 z-[100] max-w-sm rounded-lg bg-inverse-surface text-inverse-on-surface shadow-lg px-4 py-3 font-body-sm text-body-sm";
  toast.textContent = message;
  document.body.appendChild(toast);

  if (options.persistent !== true) {
    window.setTimeout(() => toast.remove(), options.duration || 2600);
  }
  return toast;
};

const DEBUG_FACE_SCAN = false;
const FACE_CAPTURE_MODEL = "human-faceres1024-subjectlock-v3";
const FACE_SAMPLE_COUNT = 5;
const FACE_ENROLL_CONFIG = {
  scanIntervalMs: 80,
  sampleIntervalMs: 180,
  faceHeightMin: 0.28,
  faceHeightMax: 0.62,
  maxYawRad: 12 * Math.PI / 180,
  maxPitchRad: 15 * Math.PI / 180,
  maxRollRad: 10 * Math.PI / 180,
  luminanceMin: 65,
  luminanceMax: 215,
  blurScoreMin: 30,
  realMin: 0.72,
  liveMin: 0.68,
  scoreMin: 0.85,
  emotionScoreMax: 0.28,
  marMax: 0.14,
  mouthWidthRatioMax: 0.44,
  intraScoreMin: 0.84,
  staticSampleMax: 0.9988,
  duplicateHardThreshold: 0.72,
  duplicateWarnThreshold: 0.64,
};
const TRACK_CONFIG = {
  face: {
    enabled: true,
    detector: { modelPath: "blazeface.json", maxDetected: 4, rotation: true, minConfidence: 0.45, skipFrames: 0, skipTime: 0 },
    mesh: { enabled: false }, attention: { enabled: false }, iris: { enabled: false },
    description: { enabled: false }, antispoof: { enabled: false }, liveness: { enabled: false }, emotion: { enabled: false },
  },
  body: { enabled: false },
  hand: { enabled: false }, object: { enabled: false }, gesture: { enabled: false },
};
const RECOGNIZE_CONFIG = {
  face: {
    enabled: true,
    detector: { modelPath: "blazeface.json", maxDetected: 1, rotation: true, minConfidence: 0.5, skipFrames: 0, skipTime: 0 },
    mesh: { enabled: true }, attention: { enabled: false }, iris: { enabled: true },
    description: { enabled: true, skipFrames: 0, skipTime: 0 },
    antispoof: { enabled: true, skipFrames: 0, skipTime: 0 },
    liveness: { enabled: true, skipFrames: 0, skipTime: 0 }, emotion: { enabled: false },
  },
  body: { enabled: false }, hand: { enabled: false }, object: { enabled: false }, gesture: { enabled: true },
};
const ENROLL_RECOGNIZE_CONFIG = {
  ...RECOGNIZE_CONFIG,
  face: {
    ...RECOGNIZE_CONFIG.face,
    emotion: { enabled: true, skipFrames: 0, skipTime: 0 },
  },
};

const human = new Human({
  modelBasePath: "https://cdn.jsdelivr.net/npm/@vladmandic/human/models/",
  cacheSensitivity: 0,
  face: {
    enabled: true, detector: { maxDetected: 2, rotation: true }, mesh: { enabled: true },
    iris: { enabled: true }, description: { enabled: true, skipFrames: 0, skipTime: 0 }, antispoof: { enabled: true, skipFrames: 0, skipTime: 0 }, liveness: { enabled: true, skipFrames: 0, skipTime: 0 },
    emotion: { enabled: false }
  },
  body: { enabled: false }, hand: { enabled: false }, object: { enabled: false }, gesture: { enabled: true },
});

const FACE_ENROLL_FAST_CONFIG = Object.freeze({
  sampleCount: 3,
  scanIntervalMs: 40,
  frameIntervalMs: 200,
  timeoutMs: 15000,
  canvasWidth: 320,
  canvasHeight: 240,
  scoreMin: 0.85,
  maxYawRad: 0.25,
  maxPitchRad: 0.25,
  maxRollRad: 0.25,
  luminanceMin: 75,
  luminanceMax: 230,
  faceHeightMin: 0.25,
  faceHeightMax: 0.75,
  faceWidthMin: 0.18,
  roi: { x: 0.12, y: 0.04, w: 0.76, h: 0.92 },
  intraMin: 0.82,
  staticSampleMax: 0.9988,
});
const FACE_ENROLL_HUMAN_CONFIG = {
  modelBasePath: "https://cdn.jsdelivr.net/npm/@vladmandic/human/models/",
  backend: "webgl",
  cacheSensitivity: 0,
  filter: { enabled: false },
  face: {
    enabled: true,
    detector: { modelPath: "blazeface.json", maxDetected: 1, rotation: true, minConfidence: 0.6, skipFrames: 0, skipTime: 0 },
    mesh: { enabled: true },
    description: { enabled: true, skipFrames: 0, skipTime: 0 },
    iris: { enabled: false },
    attention: { enabled: false },
    antispoof: { enabled: false },
    liveness: { enabled: false },
    emotion: { enabled: false },
  },
  body: { enabled: false },
  hand: { enabled: false },
  object: { enabled: false },
  gesture: { enabled: false },
};
const enrollHuman = new Human(FACE_ENROLL_HUMAN_CONFIG);
let enrollHumanPromise;
const ensureEnrollHuman = async () => {
  if (!enrollHumanPromise)
    enrollHumanPromise = (async () => {
      await enrollHuman.load();
      await enrollHuman.warmup();
    })().catch((error) => {
      enrollHumanPromise = null;
      throw error;
    });
  await enrollHumanPromise;
};

let faceModelPromise;
let faceEnrollStream = null;
let faceEnrollDescriptor = null;
let faceEnrollTimer = null;

const stopFaceEnrollStream = () => {
  if (faceEnrollTimer) {
    clearTimeout(faceEnrollTimer);
    faceEnrollTimer = null;
  }
  if (faceEnrollStream) {
    faceEnrollStream.getTracks().forEach((t) => t.stop());
    faceEnrollStream = null;
  }
  const video = document.getElementById("faceEnrollVideo");
  if (video) video.srcObject = null;
};

const setFaceEnrollProgress = (count = 0, total = FACE_ENROLL_FAST_CONFIG.sampleCount, visible = true) => {
  const wrap = document.getElementById("faceEnrollProgressWrap");
  const bar = document.getElementById("faceEnrollProgressBar");
  const text = document.getElementById("faceEnrollProgressText");
  if (wrap) {
    wrap.classList.toggle("hidden", !visible);
    if (visible) wrap.classList.remove("hidden");
  }
  const safeTotal = Math.max(1, Number(total) || FACE_ENROLL_FAST_CONFIG.sampleCount);
  const safeCount = Math.min(safeTotal, Math.max(0, Number(count) || 0));
  if (bar) bar.style.width = `${Math.round((safeCount / safeTotal) * 100)}%`;
  if (text) text.textContent = `${safeCount}/${safeTotal}`;
};

const closeFaceEnrollModal = () => {
  faceEnrollSession++;
  stopFaceEnrollStream();
  faceEnrollDescriptor = null;
  setFaceEnrollProgress(0, FACE_ENROLL_FAST_CONFIG.sampleCount, false);
  const password = document.getElementById("faceEnrollPassword");
  if (password) password.value = "";
  const modal = document.getElementById("modal-faceid-enroll");
  if (modal) {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }
};

window.addEventListener("hashchange", closeFaceEnrollModal);
window.addEventListener("pagehide", closeFaceEnrollModal);

const setFaceEnrollStatus = (text, hint) => {
  const status = document.getElementById("faceEnrollStatus");
  const hintEl = document.getElementById("faceEnrollHint");
  if (status && text) status.textContent = text;
  if (hintEl && hint) hintEl.textContent = hint;
};

export const ensureFaceModels = async () => {
  if (!faceModelPromise) faceModelPromise = (async () => { await human.load(); await human.warmup(); })().catch(error => { faceModelPromise = null; throw error; });
  await faceModelPromise;
};

let faceEnrollModelPromise;
let faceWarmupPromise;
const ensureEnrollFaceModels = async () => {
  await ensureFaceModels();
  if (!faceEnrollModelPromise) faceEnrollModelPromise = human.load(ENROLL_RECOGNIZE_CONFIG).catch(error => {
    faceEnrollModelPromise = null;
    throw error;
  });
  await faceEnrollModelPromise;
  if (!faceWarmupPromise) faceWarmupPromise = human.warmup(ENROLL_RECOGNIZE_CONFIG).catch(() => undefined);
  await faceWarmupPromise;
};

const vectorSimilarity = (a, b) => {
  if (!a || !b || a.length !== b.length) return -1;
  const norm = Math.hypot(...a) * Math.hypot(...b);
  return norm ? a.reduce((sum, value, index) => sum + value * b[index], 0) / norm : -1;
};
const eyeRatio = face => {
  const distance = (a, b) => a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : NaN;
  const mesh = face.mesh || [];
  const eye = indices => {
    const [a, b, c, d, e, f] = indices.map(index => mesh[index]);
    return (distance(b, f) + distance(c, e)) / (2 * distance(a, d));
  };
  const meshRatios = [eye([33, 160, 158, 133, 153, 144]), eye([362, 385, 387, 263, 373, 380])];
  if (meshRatios.every(Number.isFinite)) return (meshRatios[0] + meshRatios[1]) / 2;
  const ratios = ["left", "right"].map(side => {
    const upper = face.annotations?.[`${side}EyeUpper0`], lower = face.annotations?.[`${side}EyeLower0`];
    if (!upper?.length || !lower?.length) return NaN;
    const width = Math.max(...[...upper, ...lower].map(p => p[0])) - Math.min(...[...upper, ...lower].map(p => p[0]));
    return Math.abs(upper.reduce((sum, p) => sum + p[1], 0) / upper.length - lower.reduce((sum, p) => sum + p[1], 0) / lower.length) / width;
  });
  return ratios.every(Number.isFinite) ? (ratios[0] + ratios[1]) / 2 : NaN;
};
export const detectEyeBlink = (face, gestures, state = {}, now = performance.now()) => {
  const ear = eyeRatio(face);
  const blinkGesture = (gestures || []).some(item => /blink (left|right) eye/i.test(typeof item === "string" ? item : item.gesture || ""));
  if (ear > 0.23 && !state.closedAt) state.open = true;
  if (state.open && (ear < 0.175 || blinkGesture) && !state.closedAt) state.closedAt = now;
  if (state.closedAt && now - state.closedAt > 900) { state.closedAt = null; state.open = false; }
  if (state.closedAt && ear > 0.22 && !blinkGesture) {
    const duration = now - state.closedAt;
    state.closedAt = null; state.open = true;
    return duration >= 60 && duration <= 900;
  }
  return false;
};

const mouthMetrics = (face) => {
  const mesh = face?.mesh;
  if (!Array.isArray(mesh)) return null;
  const distance = (first, second) => first && second ? Math.hypot(first[0] - second[0], first[1] - second[1]) : NaN;
  const mouthWidth = distance(mesh[61], mesh[291]);
  const lipGap = distance(mesh[13], mesh[14]);
  const jawWidth = distance(mesh[234], mesh[454]);
  if (![mouthWidth, lipGap, jawWidth].every(Number.isFinite) || mouthWidth <= 0 || jawWidth <= 0) return null;
  return { mar: lipGap / mouthWidth, mouthWidthRatio: mouthWidth / jawWidth };
};

const evaluateNeutralFace = (face) => {
  const mouth = mouthMetrics(face);
  if (!mouth) return { ok: false, message: "Giữ khuôn mặt tự nhiên, không cười khi kích hoạt", mar: 0, mouthWidthRatio: 0, emotion: null };
  if (mouth.mar > FACE_ENROLL_CONFIG.marMax || mouth.mouthWidthRatio > FACE_ENROLL_CONFIG.mouthWidthRatioMax)
    return { ok: false, message: "Giữ khuôn mặt tự nhiên, không cười khi kích hoạt", mar: mouth.mar, mouthWidthRatio: mouth.mouthWidthRatio, emotion: null };
  const emotions = Array.isArray(face?.emotion) ? face.emotion : [];
  const dominant = emotions.reduce((best, item) => {
    const score = Number(item?.score || 0);
    return !best || score > best.score ? { name: item?.emotion || item?.name || "", score } : best;
  }, null);
  const blocked = emotions.find(item => {
    const name = item?.emotion || item?.name || "";
    return ["happy", "surprised", "angry", "disgust"].includes(name) && Number(item?.score || 0) > FACE_ENROLL_CONFIG.emotionScoreMax;
  });
  if (blocked || (dominant && dominant.name && dominant.name !== "neutral" && dominant.score > 0.35))
    return { ok: false, message: "Giữ khuôn mặt tự nhiên, không cười khi kích hoạt", mar: mouth.mar, mouthWidthRatio: mouth.mouthWidthRatio, emotion: dominant?.name || "non-neutral" };
  return { ok: true, message: "", mar: mouth.mar, mouthWidthRatio: mouth.mouthWidthRatio, emotion: dominant?.name || "neutral" };
};

const detectEnrollmentBlink = (face, gestures, state, now) => {
  const ear = eyeRatio(face);
  const blinkGesture = (gestures || []).some(item => /blink (left|right) eye/i.test(typeof item === "string" ? item : item.gesture || ""));
  if (!state.baselineEars) state.baselineEars = [];
  if (!state.blinkState) state.blinkState = {};
  if (Number.isFinite(ear) && ear > 0.12 && !blinkGesture && state.baselineEars.length < FACE_ENROLL_CONFIG.baselineEarFrames)
    state.baselineEars.push(ear);
  if (!state.baselineEAR && state.baselineEars.length >= FACE_ENROLL_CONFIG.baselineEarFrames)
    state.baselineEAR = median(state.baselineEars);
  const ratio = state.baselineEAR ? ear / state.baselineEAR : null;
  const closeSignal = blinkGesture || (ratio !== null && ratio < FACE_ENROLL_CONFIG.blinkCloseRatio);
  const openSignal = !blinkGesture && (ratio !== null
    ? ratio >= FACE_ENROLL_CONFIG.blinkOpenRatio
    : Number.isFinite(ear) && ear > 0.22);
  if (state.blinkState.closedAt && !openSignal) {
    if (now - state.blinkState.closedAt > FACE_ENROLL_CONFIG.blinkMaxMs) state.blinkState.closedAt = null;
    return false;
  }
  if (!state.blinkState.closedAt && (state.baselineEAR || blinkGesture) && closeSignal) {
    state.blinkState.closedAt = now;
    return false;
  }
  if (state.blinkState.closedAt && openSignal) {
    const duration = now - state.blinkState.closedAt;
    state.blinkState.closedAt = null;
    return duration >= FACE_ENROLL_CONFIG.blinkMinMs && duration <= FACE_ENROLL_CONFIG.blinkMaxMs;
  }
  return false;
};

const evaluateEnrollmentFraming = (subject, width, height) => {
  const box = subject?.faceBox;
  if (!box) return { ok: false, message: "Đưa mặt vào giữa khung", faceHeightRatio: 0 };
  const faceHeightRatio = box[3] / height;
  const centerX = box[0] + box[2] / 2;
  const centerY = box[1] + box[3] / 2;
  const insideGuide = centerX > width * 0.3 && centerX < width * 0.7 && centerY > height * 0.16 && centerY < height * 0.78;
  if (!insideGuide) return { ok: false, message: "Đưa mặt vào giữa khung", faceHeightRatio };
  if (faceHeightRatio < FACE_ENROLL_CONFIG.faceHeightMin) return { ok: false, message: "Lại gần hơn một chút", faceHeightRatio };
  if (faceHeightRatio > FACE_ENROLL_CONFIG.faceHeightMax) return { ok: false, message: "Lùi ra một chút", faceHeightRatio };
  return { ok: true, message: "", faceHeightRatio };
};

const meanVector = (vectors) => vectors[0].map((_, index) =>
  vectors.reduce((sum, vector) => sum + vector[index], 0) / vectors.length
);

const boxCenter = (box) => [box[0] + box[2] / 2, box[1] + box[3] / 2];

const median = values => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
const percentile = (values, fraction) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
};

const boxIoU = (a, b) => {
  const intersectionWidth = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
  const intersectionHeight = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const intersection = intersectionWidth * intersectionHeight;
  const union = a[2] * a[3] + b[2] * b[3] - intersection;
  return union > 0 ? intersection / union : 0;
};

const expandBox = (box, factor, width, height) => {
  const [x, y, w, h] = box;
  const left = Math.max(0, x - w * (factor - 1) / 2);
  const top = Math.max(0, y - h * (factor - 1) / 2);
  return [left, top, Math.min(width - left, w * factor), Math.min(height - top, h * factor)];
};

const cropMetrics = (context, size) => {
  const pixels = context.getImageData(0, 0, size, size).data;
  const gray = new Float32Array(size * size);
  let brightness = 0;
  for (let index = 0, pixel = 0; index < gray.length; index++, pixel += 4) {
    gray[index] = 0.2126 * pixels[pixel] + 0.7152 * pixels[pixel + 1] + 0.0722 * pixels[pixel + 2];
    brightness += gray[index];
  }
  let sum = 0;
  let sumSquares = 0;
  let count = 0;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const index = y * size + x;
      const laplacian = 4 * gray[index] - gray[index - 1] - gray[index + 1] - gray[index - size] - gray[index + size];
      sum += laplacian;
      sumSquares += laplacian * laplacian;
      count++;
    }
  }
  const mean = sum / count;
  return { brightness: brightness / gray.length, sharpness: Math.max(0, sumSquares / count - mean * mean) };
};

const averageLuma = (context, width, height) => {
  const pixels = context.getImageData(0, 0, width, height).data;
  let sum = 0;
  let count = 0;
  for (let index = 0; index < pixels.length; index += 16) {
    sum += 0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2];
    count++;
  }
  return count ? sum / count : 0;
};

const buildFastEnrollCapture = (stats, samples) => ({
  model: FACE_CAPTURE_MODEL,
  face_only: true,
  samples,
  quality: {
    min_score: stats.minScore,
    brightness_min: stats.brightnessMin,
    brightness_max: stats.brightnessMax,
    min_face_width: stats.minFaceWidth,
    max_abs_yaw: stats.maxAbsYaw,
    max_abs_pitch: stats.maxAbsPitch,
    max_abs_roll: stats.maxAbsRoll,
  },
  liveness: { blink_verified: false, blink_count: 0 },
  subject: { locked: true, stable_frames: samples, max_speed: 0, rejected_moving_persons: 0 },
});

const drawEnrollGuide = (canvas, video, faceBox, valid, note) => {
  if (!canvas || !video?.videoWidth || !video.clientWidth) return;
  const width = video.clientWidth;
  const height = video.clientHeight;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext("2d");
  const cfg = FACE_ENROLL_FAST_CONFIG;
  context.clearRect(0, 0, width, height);
  const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
  const offsetX = (width - video.videoWidth * scale) / 2;
  const offsetY = (height - video.videoHeight * scale) / 2;
  const displayBox = (box) => {
    const nx = box[0] / cfg.canvasWidth;
    const ny = box[1] / cfg.canvasHeight;
    const nw = box[2] / cfg.canvasWidth;
    const nh = box[3] / cfg.canvasHeight;
    return [offsetX + (1 - nx - nw) * video.videoWidth * scale, offsetY + ny * video.videoHeight * scale, nw * video.videoWidth * scale, nh * video.videoHeight * scale];
  };
  const roi = displayBox([cfg.canvasWidth * cfg.roi.x, cfg.canvasHeight * cfg.roi.y, cfg.canvasWidth * cfg.roi.w, cfg.canvasHeight * cfg.roi.h]);
  context.lineWidth = 2;
  context.setLineDash([8, 6]);
  context.strokeStyle = valid ? "rgba(52, 211, 153, 0.95)" : "rgba(251, 191, 36, 0.9)";
  context.strokeRect(roi[0], roi[1], roi[2], roi[3]);
  if (faceBox) {
    const face = displayBox(faceBox);
    context.setLineDash([]);
    context.strokeStyle = valid ? "rgba(52, 211, 153, 1)" : "rgba(248, 113, 113, 0.95)";
    context.strokeRect(face[0], face[1], face[2], face[3]);
  }
  context.setLineDash([]);
  if (note) {
    context.font = "600 12px sans-serif";
    const textWidth = context.measureText(note).width;
    const left = Math.max(0, (width - textWidth - 20) / 2);
    context.fillStyle = "rgba(0, 0, 0, 0.68)";
    context.fillRect(left, height - 34, textWidth + 20, 26);
    context.fillStyle = "rgba(255, 255, 255, 0.96)";
    context.fillText(note, left + 10, height - 16);
  }
};

const captureEnrollFrames = async (video, { onProgress = () => { }, onStage = () => { }, isActive = () => true } = {}) => {
  await ensureEnrollHuman();
  const cfg = FACE_ENROLL_FAST_CONFIG;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const canvas = document.createElement("canvas");
  canvas.width = cfg.canvasWidth;
  canvas.height = cfg.canvasHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const guide = document.getElementById("faceEnrollOverlay");
  video.style.transform = "scaleX(-1)";
  const state = {
    samples: [],
    lastAccepted: 0,
    stats: { minScore: Infinity, brightnessMin: Infinity, brightnessMax: -Infinity, minFaceWidth: Infinity, maxAbsYaw: 0, maxAbsPitch: 0, maxAbsRoll: 0 },
  };
  const reset = () => {
    state.samples = [];
    state.lastAccepted = 0;
    onProgress(0, cfg.sampleCount);
  };
  const deadline = performance.now() + cfg.timeoutMs;
  onProgress(0, cfg.sampleCount);
  try {
    while (performance.now() < deadline) {
      if (!isActive()) throw new Error("Đã dừng quét khuôn mặt.");
      context.drawImage(video, 0, 0, cfg.canvasWidth, cfg.canvasHeight);
      const result = await enrollHuman.detect(canvas);
      if (!isActive()) throw new Error("Đã dừng quét khuôn mặt.");
      const faces = result.face || [];
      const face = faces.length === 1 ? faces[0] : null;
      const box = face?.box;
      const angle = face?.rotation?.angle;
      const embedding = face?.embedding;
      const luma = face ? averageLuma(context, cfg.canvasWidth, cfg.canvasHeight) : 0;
      const faceHeight = (box?.[3] || 0) / cfg.canvasHeight;
      const faceWidth = (box?.[2] || 0) / cfg.canvasWidth;
      const { x: roiX, y: roiY, w: roiW, h: roiH } = cfg.roi;
      const insideRoi = Boolean(box)
        && box[0] / cfg.canvasWidth >= roiX
        && box[1] / cfg.canvasHeight >= roiY
        && (box[0] + box[2]) / cfg.canvasWidth <= roiX + roiW
        && (box[1] + box[3]) / cfg.canvasHeight <= roiY + roiH;
      let message = "";
      if (faces.length > 1) message = "Chỉ để một khuôn mặt trong khung hình.";
      else if (!face) message = "Đưa khuôn mặt vào khung hình.";
      else if (Number(face.score) < cfg.scoreMin) message = "Đang nhận diện khuôn mặt...";
      else if (!insideRoi) message = "Đưa khuôn mặt vào giữa khung.";
      else if (faceHeight < cfg.faceHeightMin) message = "Lại gần camera hơn.";
      else if (faceHeight > cfg.faceHeightMax) message = "Lùi ra xa camera một chút.";
      else if (faceWidth < cfg.faceWidthMin) message = "Giữ khuôn mặt rõ hơn.";
      else if (!angle) message = "Nhìn thẳng vào camera.";
      else if (Math.abs(angle.yaw) > cfg.maxYawRad || Math.abs(angle.pitch) > cfg.maxPitchRad || Math.abs(angle.roll) > cfg.maxRollRad) message = "Nhìn thẳng vào camera.";
      else if (luma < cfg.luminanceMin) message = "Thiếu sáng, hãy hướng mặt về nguồn sáng.";
      else if (luma > cfg.luminanceMax) message = "Ánh sáng quá chói hoặc ngược sáng.";
      else if (!Array.isArray(embedding) || embedding.length !== 1024) message = "Mô hình nhận diện chưa sẵn sàng, vui lòng đợi.";
      const valid = !message;
      drawEnrollGuide(guide, video, box, valid, message || `Đang lấy mẫu ${state.samples.length + 1}/${cfg.sampleCount}`);
      if (!valid) {
        reset();
        onStage(message);
        await wait(cfg.scanIntervalMs);
        continue;
      }
      const now = performance.now();
      if (now - state.lastAccepted < cfg.frameIntervalMs) {
        onStage(`Giữ yên... ${state.samples.length}/${cfg.sampleCount}`);
        await wait(20);
        continue;
      }
      state.samples.push(Array.from(embedding));
      state.lastAccepted = now;
      state.stats.minScore = Math.min(state.stats.minScore, Number(face.score));
      state.stats.brightnessMin = Math.min(state.stats.brightnessMin, luma);
      state.stats.brightnessMax = Math.max(state.stats.brightnessMax, luma);
      state.stats.minFaceWidth = Math.min(state.stats.minFaceWidth, box[2]);
      state.stats.maxAbsYaw = Math.max(state.stats.maxAbsYaw, Math.abs(angle.yaw));
      state.stats.maxAbsPitch = Math.max(state.stats.maxAbsPitch, Math.abs(angle.pitch));
      state.stats.maxAbsRoll = Math.max(state.stats.maxAbsRoll, Math.abs(angle.roll));
      if (state.samples.length >= 2) {
        let minSim = 1;
        for (let i = 0; i < state.samples.length; i++) {
          for (let j = i + 1; j < state.samples.length; j++) minSim = Math.min(minSim, vectorSimilarity(state.samples[i], state.samples[j]));
        }
        if (minSim < cfg.intraMin) {
          reset();
          onStage("Mẫu chưa đồng nhất, giữ yên và quét lại.");
          await wait(cfg.scanIntervalMs);
          continue;
        }
      }
      onProgress(state.samples.length, cfg.sampleCount);
      if (state.samples.length === cfg.sampleCount) {
        let maxSim = -1;
        for (let i = 0; i < state.samples.length; i++) {
          for (let j = i + 1; j < state.samples.length; j++) maxSim = Math.max(maxSim, vectorSimilarity(state.samples[i], state.samples[j]));
        }
        if (maxSim > cfg.staticSampleMax) {
          reset();
          onStage("Phát hiện ảnh tĩnh không hợp lệ. Vui lòng quét trực tiếp.");
          await wait(cfg.scanIntervalMs);
          continue;
        }
        return { embeddings: state.samples, capture: buildFastEnrollCapture(state.stats, state.samples.length) };
      }
      onStage(`Đã lấy ${state.samples.length}/${cfg.sampleCount} khung đạt chuẩn. Giữ yên...`);
      await wait(cfg.scanIntervalMs);
    }
    throw new Error("Không lấy đủ 3 khung khuôn mặt. Đứng yên, nhìn thẳng, đủ sáng rồi quét lại.");
  } finally {
    guide?.getContext("2d")?.clearRect(0, 0, guide.width, guide.height);
  }
};

const drawFaceGuides = (canvas, video, subject, note) => {
  if (!canvas || !video.videoWidth || !video.clientWidth) return;
  const width = video.clientWidth;
  const height = video.clientHeight;
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, width, height);
  const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
  const offsetX = (width - video.videoWidth * scale) / 2;
  const offsetY = (height - video.videoHeight * scale) / 2;
  const displayBox = (box) => [offsetX + (video.videoWidth - box[0] - box[2]) * scale, offsetY + box[1] * scale, box[2] * scale, box[3] * scale];
  context.lineWidth = 2;
  context.setLineDash([8, 6]);
  context.strokeStyle = subject?.locked ? "rgba(251, 191, 36, 0.95)" : "rgba(148, 163, 184, 0.85)";
  const guide = displayBox([video.videoWidth * 0.3, video.videoHeight * 0.16, video.videoWidth * 0.4, video.videoHeight * 0.62]);
  context.strokeRect(guide[0], guide[1], guide[2], guide[3]);
  if (subject) {
    const person = displayBox(subject.personBox);
    const face = displayBox(subject.faceBox);
    context.strokeStyle = subject.locked ? "rgba(251, 191, 36, 0.95)" : "rgba(148, 163, 184, 0.8)";
    context.strokeRect(person[0], person[1], person[2], person[3]);
    context.setLineDash([]);
    context.strokeStyle = subject.locked ? "rgba(52, 211, 153, 1)" : "rgba(148, 163, 184, 0.9)";
    context.strokeRect(face[0], face[1], face[2], face[3]);
    context.font = "600 12px sans-serif";
    context.fillStyle = subject.locked ? "rgba(52, 211, 153, 1)" : "rgba(226, 232, 240, 0.95)";
    context.fillText(subject.locked ? "KHUÔN MẶT (đã khóa)" : "ĐANG XÁC ĐỊNH KHUÔN MẶT", Math.max(4, person[0]), Math.max(14, person[1] - 6));
  }
  context.setLineDash([]);
  if (note) {
    context.font = "600 12px sans-serif";
    const textWidth = context.measureText(note).width;
    const left = Math.max(0, (width - textWidth - 20) / 2);
    context.fillStyle = "rgba(0, 0, 0, 0.68)";
    context.fillRect(left, height - 34, textWidth + 20, 26);
    context.fillStyle = "rgba(255, 255, 255, 0.96)";
    context.fillText(note, left + 10, height - 16);
  }
};

const buildCandidates = (result, width, height) => {
  const faces = (result.face || []).filter(face => face?.box && Number(face.score) >= 0.45 && face.box[2] >= 40);
  return faces.map(face => ({
    personBox: expandBox(face.box, 2.2, width, height),
    faceBox: face.box,
    score: Number(face.score) || 0,
  })).sort((a, b) => b.score - a.score);
};

const updateTrackMetrics = (track, candidate, now, width, height) => {
  track.missed = 0;
  track.personBox = candidate.personBox;
  track.faceBox = track.faceBox
    ? track.faceBox.map((value, index) => value + (candidate.faceBox[index] - value) * 0.45)
    : candidate.faceBox;
  track.score = candidate.score;
  const [rawCenterX, rawCenterY] = boxCenter(track.personBox);
  const previous = track.history[track.history.length - 1];
  const elapsed = previous ? Math.max(16, now - previous.t) : 100;
  const centerX = previous ? previous.centerX + (rawCenterX - previous.centerX) * 0.3 : rawCenterX;
  const centerY = previous ? previous.centerY + (rawCenterY - previous.centerY) * 0.3 : rawCenterY;
  const smoothWidth = previous ? previous.width + (track.personBox[2] - previous.width) * 0.25 : track.personBox[2];
  const speed = previous ? Math.hypot(centerX - previous.centerX, centerY - previous.centerY) / elapsed * 1000 / width * 100 : 0;
  track.history.push({ t: now, centerX, centerY, width: smoothWidth, speed });
  if (track.history.length > 16) track.history.shift();
  const recent = track.history.filter(entry => entry.t >= now - 6000);
  const maxSpeed = percentile(recent.map(entry => entry.speed), 0.85);
  const widths = recent.map(entry => entry.width);
  const medianWidth = median(widths);
  const drift = medianWidth ? (percentile(widths, 0.9) - percentile(widths, 0.1)) / medianWidth : 1;
  const faceWidth = track.faceBox[2];
  const centered = centerX > width * 0.2 && centerX < width * 0.8;
  const faceInside = track.faceBox[0] >= 6 && track.faceBox[1] >= 6 && track.faceBox[0] + faceWidth <= width - 6 && track.faceBox[1] + track.faceBox[3] <= height - 6;
  const ready = recent.length >= 8 && maxSpeed <= 12 && drift <= 0.4 && faceWidth >= 100 && centered && faceInside;
  track.speed = speed;
  track.maxSpeedRecent = maxSpeed;
  track.drift = drift;
  track.stableFrames = ready ? recent.length : 0;
  track.moving = speed > 36 || maxSpeed > 24 || drift > 0.55;
  return track;
};

const trackSubject = (candidates, tracks, now, width, height) => {
  const active = tracks.filter(track => track.missed < 12);
  const used = new Set();
  for (const track of active) {
    let bestIndex = -1;
    let bestOverlap = 0;
    candidates.forEach((candidate, index) => {
      if (used.has(index)) return;
      const overlap = boxIoU(candidate.personBox, track.personBox);
      if (overlap > bestOverlap) { bestOverlap = overlap; bestIndex = index; }
    });
    if (bestIndex >= 0 && bestOverlap >= 0.18) {
      used.add(bestIndex);
      updateTrackMetrics(track, candidates[bestIndex], now, width, height);
    } else {
      track.missed += 1;
    }
  }
  candidates.forEach((candidate, index) => {
    if (used.has(index)) return;
    const track = {
      personBox: candidate.personBox,
      faceBox: candidate.faceBox,
      score: candidate.score,
      history: [],
      stableFrames: 0,
      missed: 0,
      locked: false,
      readyStreak: 0,
      fastFrames: 0,
      maxSpeed: 0,
      moving: false,
    };
    updateTrackMetrics(track, candidate, now, width, height);
    active.push(track);
  });
  const nextTracks = active.filter(track => track.missed < 12 || track.locked).slice(-6);
  let subject = nextTracks.find(track => track.locked && track.missed < 12);
  if (subject) {
    subject.maxSpeed = Math.max(subject.maxSpeed || 0, subject.maxSpeedRecent || 0);
    subject.fastFrames = (subject.speed || 0) > 30 ? subject.fastFrames + 1 : 0;
    subject.otherPersons = 0;
    if (subject.fastFrames >= 5 || subject.maxSpeedRecent > 40 || subject.missed >= 8) {
      subject.locked = false;
      subject.readyStreak = 0;
      subject.history.length = 0;
      subject.stableFrames = 0;
      subject = null;
    }
  }
  if (!subject) {
    const eligible = nextTracks
      .filter(track => track.missed === 0 && !track.moving && track.stableFrames >= 8)
      .sort((a, b) => (b.readyStreak - a.readyStreak) || (b.stableFrames - a.stableFrames) || (b.score - a.score));
    subject = eligible[0] || null;
    if (subject) {
      subject.readyStreak += 1;
      if (subject.readyStreak >= 2) {
        subject.locked = true;
        subject.lockedStableFrames = subject.stableFrames;
        subject.maxSpeed = 0;
      }
    }
  }
  const otherPersons = nextTracks.filter(track => track !== subject && track.missed === 0).length;
  if (subject) subject.otherPersons = otherPersons;
  const message = !subject
    ? candidates.length ? "Đang phân biệt người đứng yên và người đi qua. Giữ yên để khóa khuôn mặt." : "Đưa khuôn mặt vào khung hình, đứng yên để hệ thống tự tách mặt và khóa đúng người."
    : subject.locked
      ? otherPersons > 0 ? "Đã khóa đúng người quét. Người đi qua lại đang bị bỏ qua." : "Đã khóa đúng người quét. Giữ nguyên tư thế và nhìn thẳng vào camera."
      : otherPersons > 0 ? "Đang khóa người đứng yên. Người đi qua đang bị bỏ qua." : "Đứng yên đúng chỗ, nhìn thẳng vào camera để khóa người quét.";
  return { tracks: nextTracks, subject, otherPersons, speed: subject?.speed || 0, message };
};

const cropFaceRegion = (video, faceBox, canvas) => {
  const [centerX, centerY] = boxCenter(faceBox);
  const side = Math.min(Math.max(faceBox[2], faceBox[3]) * 1.9, Math.min(video.videoWidth, video.videoHeight));
  const x = Math.max(0, Math.min(centerX - side / 2, video.videoWidth - side));
  const y = Math.max(0, Math.min(centerY - side / 2, video.videoHeight - side));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(video, x, y, side, side, 0, 0, canvas.width, canvas.height);
  return context;
};

const buildCaptureMetadata = (state) => {
  const stats = state.stats;
  return {
    model: FACE_CAPTURE_MODEL,
    face_only: true,
    samples: state.samples.length || 1,
    quality: {
      min_score: stats.minScore,
      min_real: stats.minReal,
      min_live: stats.minLive,
      min_sharpness: stats.minSharpness,
      brightness_min: stats.brightnessMin,
      brightness_max: stats.brightnessMax,
      min_face_width: stats.minFaceWidth,
    },
    liveness: {
      blink_verified: state.blinks > 0,
      blink_count: state.blinks,
      min_real: stats.minReal,
      min_live: stats.minLive,
    },
    subject: {
      locked: true,
      stable_frames: state.subject?.lockedStableFrames || state.subject?.stableFrames || 0,
      max_speed: Math.round((state.subject?.maxSpeed || 0) * 100) / 100,
      rejected_moving_persons: state.rejectedOthers,
    },
  };
};

const runFaceCapture = async (video, { onProgress = () => { }, onStage = () => { }, isActive = () => true, probeOnly = false, timeoutMs = 25000, enrollmentMode = false, initialBaseline = null }) => {
  if (enrollmentMode) await ensureEnrollFaceModels();
  else await ensureFaceModels();
  const host = video.parentElement;
  video.style.transform = "scaleX(-1)";
  let guide = host?.querySelector("canvas[data-face-guide], #faceEnrollOverlay");
  if (!guide && host) {
    guide = document.createElement("canvas");
    guide.dataset.faceGuide = "1";
    guide.className = "absolute inset-0 w-full h-full pointer-events-none z-20";
    host.appendChild(guide);
  }
  const faceCanvas = document.createElement("canvas");
  faceCanvas.width = 320;
  faceCanvas.height = 320;
  const state = {
    subject: null,
    tracks: [],
    samples: [],
    blinks: 0,
    rejectedOthers: 0,
    lastCapture: 0,
    blinkState: {},
    baselineEars: initialBaseline?.baselineEars ? [...initialBaseline.baselineEars] : [],
    baselineEAR: initialBaseline?.baselineEAR || null,
    lastIntraScore: 0,
    stats: { minScore: null, minReal: null, minLive: null, minSharpness: null, brightnessMin: null, brightnessMax: null, minFaceWidth: null },
  };
  const updateMin = (key, value) => {
    state.stats[key] = state.stats[key] === null ? value : Math.min(state.stats[key], value);
  };
  const deadline = performance.now() + timeoutMs;
  try {
    while (performance.now() < deadline) {
      const cycleStarted = performance.now();
      if (!isActive()) throw new Error("Đã dừng quét khuôn mặt.");
      const tracking = await human.detect(video, TRACK_CONFIG);
      if (!isActive()) throw new Error("Đã dừng quét khuôn mặt.");
      const width = video.videoWidth || 640;
      const height = video.videoHeight || 480;
      const candidates = buildCandidates(tracking, width, height);
      const tracked = trackSubject(candidates, state.tracks, performance.now(), width, height);
      state.tracks = tracked.tracks;
      state.subject = tracked.subject;
      if (tracked.otherPersons > 0) state.rejectedOthers += 1;
      drawFaceGuides(guide, video, state.subject, tracked.message);
      const idleMs = enrollmentMode ? FACE_ENROLL_CONFIG.scanIntervalMs : 60;
      if (enrollmentMode && candidates.length !== 1) {
        onStage(candidates.length > 1 ? "Chỉ được có 1 khuôn mặt trong khung hình khi đăng ký." : tracked.message);
        await new Promise(resolve => setTimeout(resolve, idleMs));
        continue;
      }
      if (!state.subject?.locked) {
        onStage(tracked.message);
        await new Promise(resolve => setTimeout(resolve, idleMs));
        continue;
      }
      const context = cropFaceRegion(video, state.subject.faceBox, faceCanvas);
      const recognition = await human.detect(faceCanvas, enrollmentMode ? ENROLL_RECOGNIZE_CONFIG : RECOGNIZE_CONFIG);
      if (!isActive()) throw new Error("Đã dừng quét khuôn mặt.");
      const face = recognition.face?.length === 1 ? recognition.face[0] : null;
      const metrics = cropMetrics(context, faceCanvas.width);
      const angle = face?.rotation?.angle;
      const facing = enrollmentMode
        ? Boolean(angle
          && Math.abs(angle.yaw) <= FACE_ENROLL_CONFIG.maxYawRad
          && Math.abs(angle.pitch) <= FACE_ENROLL_CONFIG.maxPitchRad
          && Math.abs(angle.roll) <= FACE_ENROLL_CONFIG.maxRollRad)
        : Boolean(angle && Math.abs(angle.yaw) <= 0.22 && Math.abs(angle.pitch) <= 0.22 && Math.abs(angle.roll) <= 0.22);
      const box = face?.box;
      const boxValid = box && box[0] >= 10 && box[1] >= 10 && box[0] + box[2] <= 310 && box[1] + box[3] <= 310 && box[2] >= 130;
      const framing = enrollmentMode ? evaluateEnrollmentFraming(state.subject, width, height) : { ok: true, message: "", faceHeightRatio: 0 };
      const neutral = enrollmentMode ? evaluateNeutralFace(face) : { ok: true, message: "", mar: 0, mouthWidthRatio: 0, emotion: null };
      const currentEar = enrollmentMode ? eyeRatio(face) : null;
      if (!enrollmentMode && face && Number(face.score) >= 0.7 && detectEyeBlink(face, recognition.gesture, state.blinkState)) state.blinks += 1;
      const embeddingLength = face?.embedding?.length || 0;
      const embeddingValid = enrollmentMode ? embeddingLength === 1024 : embeddingLength >= 512;
      const blurMinimum = enrollmentMode ? FACE_ENROLL_CONFIG.blurScoreMin : 30;
      const brightnessMinimum = enrollmentMode ? FACE_ENROLL_CONFIG.luminanceMin : 50;
      const brightnessMaximum = enrollmentMode ? FACE_ENROLL_CONFIG.luminanceMax : 220;
      const realMin = enrollmentMode ? FACE_ENROLL_CONFIG.realMin : 0.7;
      const liveMin = enrollmentMode ? FACE_ENROLL_CONFIG.liveMin : 0.7;
      const scoreMin = enrollmentMode ? FACE_ENROLL_CONFIG.scoreMin : 0.85;
      const quality = face && facing && framing.ok && neutral.ok && Number(face.real) >= realMin && Number(face.live) >= liveMin && eyeRatio(face) > 0.18 && boxValid && Number(face.score) >= scoreMin && embeddingValid && metrics.brightness >= brightnessMinimum && metrics.brightness <= brightnessMaximum && metrics.sharpness >= blurMinimum;
      if (DEBUG_FACE_SCAN) {
        console.log("[FACE_SCAN]", JSON.stringify({
          detectMs: Math.round(performance.now() - cycleStarted),
          faceHeightRatio: Number(framing.faceHeightRatio.toFixed(3)),
          yaw: angle ? Number(angle.yaw.toFixed(3)) : null,
          pitch: angle ? Number(angle.pitch.toFixed(3)) : null,
          roll: angle ? Number(angle.roll.toFixed(3)) : null,
          luminance: Number(metrics.brightness.toFixed(1)),
          blurScore: Number(metrics.sharpness.toFixed(1)),
          emotion: neutral.emotion,
          mar: Number(neutral.mar.toFixed(3)),
          mouthWidthRatio: Number(neutral.mouthWidthRatio.toFixed(3)),
          ear: Number.isFinite(currentEar) ? Number(currentEar.toFixed(3)) : null,
          baselineEAR: state.baselineEAR ? Number(state.baselineEAR.toFixed(3)) : null,
          earRatio: state.baselineEAR && Number.isFinite(currentEar) ? Number((currentEar / state.baselineEAR).toFixed(3)) : null,
          intraScore: Number(state.lastIntraScore.toFixed(4)),
          quality: Boolean(quality),
        }));
      }
      if (!quality) {
        onStage(!face ? "Đang lấy lại nét khuôn mặt đã khóa." : !framing.ok ? framing.message : !neutral.ok ? neutral.message : !facing ? "Nhìn thẳng vào camera" : metrics.sharpness < blurMinimum ? "Giữ yên khuôn mặt" : metrics.brightness < brightnessMinimum ? "Thiếu sáng, hãy hướng mặt về nguồn sáng" : metrics.brightness > brightnessMaximum ? "Ánh sáng quá chói hoặc ngược sáng" : !embeddingValid ? "Mô hình nhận diện chưa sẵn sàng, vui lòng đợi rồi quét lại." : "Đang chờ khung hình khuôn mặt đạt chất lượng.");
        await new Promise(resolve => setTimeout(resolve, idleMs));
        continue;
      }
      updateMin("minScore", Number(face.score));
      updateMin("minReal", Number(face.real));
      updateMin("minLive", Number(face.live));
      updateMin("minSharpness", metrics.sharpness);
      updateMin("brightnessMin", metrics.brightness);
      state.stats.brightnessMax = Math.max(state.stats.brightnessMax ?? metrics.brightness, metrics.brightness);
      updateMin("minFaceWidth", box[2]);
      const values = Array.from(face.embedding);
      if (probeOnly) return { embedding: values, capture: buildCaptureMetadata(state), blinkBaseline: { baselineEars: state.baselineEars, baselineEAR: state.baselineEAR } };
      if (!enrollmentMode && !state.blinks) {
        onStage("Đã khóa đúng người quét. HÃY CHỚP MẮT 1 LẦN ĐỂ BẮT ĐẦU QUÉT");
        await new Promise(resolve => setTimeout(resolve, idleMs));
        continue;
      }
      const sampleIntervalMs = enrollmentMode ? FACE_ENROLL_CONFIG.sampleIntervalMs : 120;
      const betweenSamplesMs = enrollmentMode ? FACE_ENROLL_CONFIG.scanIntervalMs : 35;
      if (performance.now() - state.lastCapture < sampleIntervalMs) {
        await new Promise(resolve => setTimeout(resolve, betweenSamplesMs));
        continue;
      }
      const sampleLimit = enrollmentMode ? FACE_ENROLL_CONFIG.intraScoreMin : 0.82;
      if (state.samples.length && vectorSimilarity(values, state.samples[0]) < sampleLimit) {
        onStage("Khung hình chưa khớp ổn định với các mẫu trước, đang thử lại.");
        await new Promise(resolve => setTimeout(resolve, idleMs));
        continue;
      }
      state.samples.push(values);
      state.lastCapture = performance.now();
      onProgress(state.samples.length, FACE_SAMPLE_COUNT);
      onStage(`Đang lấy mẫu khuôn mặt: ${state.samples.length}/${FACE_SAMPLE_COUNT}. Người đi qua lại đã được bỏ qua.`);
      if (state.samples.length === FACE_SAMPLE_COUNT) {
        if (enrollmentMode) {
          let minSim = 1;
          let maxSim = -1;
          for (let i = 0; i < state.samples.length; i++) {
            for (let j = i + 1; j < state.samples.length; j++) {
              const score = vectorSimilarity(state.samples[i], state.samples[j]);
              minSim = Math.min(minSim, score);
              maxSim = Math.max(maxSim, score);
            }
          }
          state.lastIntraScore = minSim;
          if (maxSim > FACE_ENROLL_CONFIG.staticSampleMax) {
            state.samples = [];
            state.lastCapture = 0;
            onStage("Phát hiện ảnh tĩnh không hợp lệ. Vui lòng quét khuôn mặt thật trực tiếp.");
            await new Promise(resolve => setTimeout(resolve, idleMs));
            continue;
          }
          if (minSim < FACE_ENROLL_CONFIG.intraScoreMin) {
            state.samples = [];
            state.lastCapture = 0;
            onStage("Giữ yên khuôn mặt và thử lại");
            await new Promise(resolve => setTimeout(resolve, idleMs));
            continue;
          }
        }
        return { embeddings: state.samples, blink_verified: !enrollmentMode, capture: buildCaptureMetadata(state) };
      }
      await new Promise(resolve => setTimeout(resolve, betweenSamplesMs));
    }
    throw new Error(probeOnly
      ? "Không khóa được đúng người quét. Đứng yên trước camera rồi thử lại."
      : "Không lấy đủ mẫu khuôn mặt. Đứng yên, nhìn thẳng, đủ sáng rồi quét lại.");
  } finally {
    guide?.getContext("2d").clearRect(0, 0, guide.width, guide.height);
  }
};

export const captureFaceSamples = async (video, onProgress = () => { }, isActive = () => true, onStage = () => { }, options = {}) =>
  runFaceCapture(video, { onProgress, onStage, isActive, probeOnly: false, timeoutMs: 25000, ...options });

const captureFaceProbe = async (video, isActive = () => true, onStage = () => { }) =>
  runFaceCapture(video, { onStage, isActive, probeOnly: true, timeoutMs: 25000, enrollmentMode: true });


const isVirtualCameraLabel = (label = "") => {
  const normalized = String(label || "").toLowerCase();
  return ["obs", "virtual", "manycam", "snap camera", "splitcam", "youcam", "camtwist", "vcam", "iriun", "droidcam"].some((pattern) => normalized.includes(pattern));
};

const showFaceEnrollConflict = (error, retryLabel = "Quét lại khuôn mặt") => {
  const data = error.response?.data || {};
  const code = data.error_code;
  const conflict = data.conflict_employee;
  const blockingCodes = new Set([
    "FACE_DUPLICATE_CONFLICT",
    "FACE_ALREADY_ACTIVATED",
    "DUPLICATE_FACE_DETECTED",
    "SIMILAR_FACE_REVIEW_REQUIRED",
    "FACE_ALREADY_ENROLLED",
  ]);
  if (!blockingCodes.has(code)) return false;
  document.getElementById("faceEnrollConflict")?.remove();
  const warning = document.createElement("div");
  warning.id = "faceEnrollConflict";
  warning.className = "mt-3 rounded-lg border border-red-400 bg-red-50 p-3 text-sm text-red-900";
  warning.setAttribute("role", "alert");
  const title = document.createElement("p");
  title.className = "font-bold";
  title.textContent = code === "FACE_ALREADY_ENROLLED"
    ? "TÀI KHOẢN ĐÃ KÍCH HOẠT FACEID"
    : "KHÔNG THỂ KÍCH HOẠT FACEID";
  warning.appendChild(title);
  const message = document.createElement("p");
  message.textContent = data.message || "Không thể kích hoạt FaceID.";
  warning.appendChild(message);
  if (conflict && ["FACE_DUPLICATE_CONFLICT", "FACE_ALREADY_ACTIVATED"].includes(code)) {
    for (const text of [`Mã hồ sơ: ${conflict.employee_code}`, `Họ tên: ${conflict.full_name}`, `Độ khớp: ${conflict.similarity_percent}%`]) {
      const line = document.createElement("p"); line.textContent = text; warning.appendChild(line);
    }
  }
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = code === "FACE_ALREADY_ENROLLED" ? "Đã hiểu" : retryLabel;
  retry.className = "mt-2 rounded border px-3 py-2 font-semibold";
  retry.addEventListener("click", code === "FACE_ALREADY_ENROLLED" ? closeFaceEnrollModal : runFaceEnrollScan);
  warning.appendChild(retry);
  document.getElementById("faceEnrollHint")?.parentElement.appendChild(warning);
  setFaceEnrollStatus("Không cho phép kích hoạt khuôn mặt", data.message || "Vui lòng liên hệ Admin/HR.");
  showToast(data.message || "Không thể kích hoạt FaceID.", { duration: 6000 });
  return true;
};

let faceEnrollSession = 0;
const activeSession = session => session === faceEnrollSession && Boolean(document.getElementById("modal-faceid-enroll")?.isConnected);
const runFaceEnrollScan = async () => {
  const saveBtn = document.getElementById("faceEnrollSave");
  const startBtn = document.getElementById("faceEnrollStart");
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.classList.add("hidden");
    saveBtn.classList.remove("flex");
  }
  if (startBtn) startBtn.disabled = true;
  faceEnrollDescriptor = null;
  document.getElementById("faceEnrollConflict")?.remove();

  const password = document.getElementById("faceEnrollPassword")?.value;
  if (!password) {
    setFaceEnrollStatus("Cần nhập mật khẩu", "Nhập mật khẩu tài khoản để xác nhận FaceID.");
    if (startBtn) startBtn.disabled = false;
    return;
  }

  const video = document.getElementById("faceEnrollVideo");
  const session = ++faceEnrollSession;
  const hint = "Nhìn thẳng, giữ yên, đủ sáng. Hệ thống tự lưu khi đủ 3 khung đạt chuẩn.";
  try {
    if (!faceEnrollStream?.active) throw new Error("Camera chưa sẵn sàng. Vui lòng cho phép camera rồi mở lại cửa sổ.");
    setFaceEnrollProgress(0, FACE_ENROLL_FAST_CONFIG.sampleCount, true);
    setFaceEnrollStatus("Đang quét FaceID 0/3", hint);
    const captured = await captureEnrollFrames(video, {
      onProgress: (count, total) => {
        setFaceEnrollProgress(count, total, true);
        setFaceEnrollStatus(`Đã lấy ${count}/${total} khung đạt chuẩn`, hint);
      },
      onStage: (text) => setFaceEnrollStatus(text, hint),
      isActive: () => session === faceEnrollSession && Boolean(faceEnrollStream?.active) && Boolean(document.getElementById("modal-faceid-enroll")?.isConnected),
    });
    if (!activeSession(session)) return;
    faceEnrollDescriptor = captured;
    setFaceEnrollStatus("Đã đủ 3/3 khung. Đang xác thực và lưu FaceID...", "Không đóng cửa sổ trong khi hệ thống kiểm tra trùng khuôn mặt.");
    await saveFaceDescriptor(captured);
  } catch (error) {
    if (session !== faceEnrollSession) return;
    if (showFaceEnrollConflict(error, "Thử khuôn mặt khác")) {
      if (startBtn) startBtn.querySelector("span:last-child").textContent = "Thử khuôn mặt khác";
      return;
    }
    setFaceEnrollStatus(error.message, "Không lưu mẫu khi camera hoặc nhận diện chưa đạt yêu cầu.");
  } finally { if (startBtn && session === faceEnrollSession) startBtn.disabled = false; }
};

const enableFaceEnrollCamera = async () => {
  const video = document.getElementById("faceEnrollVideo");
  const fallback = document.getElementById("faceEnrollFallback");
  const cameraError = document.getElementById("faceEnrollCameraError");
  const startBtn = document.getElementById("faceEnrollStart");
  const session = faceEnrollSession;
  stopFaceEnrollStream();
  fallback?.classList.add("hidden");
  video?.classList.remove("hidden");
  setFaceEnrollStatus("Đang mở camera...", "Cho phép trình duyệt sử dụng webcam nếu được hỏi.");
  if (startBtn) startBtn.disabled = true;
  const deviceAllowed = await requireDevicePermission("face_enroll", async () => { });
  if (!deviceAllowed) {
    setFaceEnrollStatus("Thiết bị chưa được cấp phép", "Máy này chưa được cấp quyền FaceID. Vui lòng liên hệ quản trị viên để được hỗ trợ.");
    if (startBtn) startBtn.disabled = false;
    return;
  }
  try {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera cần trang HTTPS hoặc localhost và trình duyệt hỗ trợ webcam.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    if (session !== faceEnrollSession || !document.getElementById("modal-faceid-enroll")?.isConnected) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    const track = stream.getVideoTracks()[0];
    const label = track?.label || "";
    const settings = track?.getSettings?.() || {};
    if (isVirtualCameraLabel(label)) {
      stream.getTracks().forEach(t => t.stop());
      throw new Error("Phát hiện camera ảo. Vui lòng dùng webcam vật lý để đăng ký FaceID.");
    }
    faceEnrollStream = stream;
    if (!video) throw new Error("Không tìm thấy vùng hiển thị camera.");
    video.srcObject = stream;
    await video.play();
    if (!settings.width || !settings.height) {
      // best-effort metadata; continue after play
    }
    if (session !== faceEnrollSession) return;
    setFaceEnrollStatus("Camera sẵn sàng", "Nhấn Bắt đầu quét để thu nhận mẫu khuôn mặt.");
    if (startBtn) { startBtn.disabled = false; startBtn.querySelector("span:last-child").textContent = "Bắt đầu quét"; }
  } catch (error) {
    if (session !== faceEnrollSession) return;
    stopFaceEnrollStream();
    const messages = {
      NotAllowedError: "Trình duyệt đang chặn quyền camera. Hãy cho phép camera trong biểu tượng quyền trang web rồi thử lại.",
      NotFoundError: "Không tìm thấy webcam được kết nối với thiết bị.",
      NotReadableError: "Webcam đang được ứng dụng khác sử dụng hoặc không thể khởi động.",
      OverconstrainedError: "Webcam không hỗ trợ cấu hình yêu cầu. Hãy thử lại với camera mặc định.",
      SecurityError: "Camera chỉ hoạt động trên HTTPS hoặc localhost.",
    };
    const message = messages[error.name] || error.message || "Không thể mở webcam. Kiểm tra kết nối và quyền camera rồi thử lại.";
    if (cameraError) cameraError.textContent = message;
    fallback?.classList.remove("hidden");
    video?.classList.add("hidden");
    setFaceEnrollStatus("Không thể bật camera", message);
    if (startBtn) { startBtn.disabled = false; startBtn.querySelector("span:last-child").textContent = "Thử bật camera lại"; }
  }
};

export const openFaceEnrollModal = async () => {
  const modal = document.getElementById("modal-faceid-enroll");
  if (!modal) return;
  const currentUser = getCurrentUser();
  if (resolveFaceStatus(currentUser) === "ACTIVE") {
    const enrolledAt = currentUser?.face_enrolled_at ? ` lúc ${currentUser.face_enrolled_at}` : "";
    showToast(`Tài khoản đã kích hoạt FaceID${enrolledAt}. Liên hệ Admin/HR nếu cần cấp lại.`, { duration: 5500 });
    return;
  }
  const deviceAllowed = await requireDevicePermission("face_enroll", async () => { });
  if (!deviceAllowed) return;
  void ensureEnrollHuman().catch(() => undefined);

  modal.classList.remove("hidden");
  modal.classList.add("flex");
  faceEnrollDescriptor = null;
  setFaceEnrollProgress(0, FACE_ENROLL_FAST_CONFIG.sampleCount, false);
  const saveBtn = document.getElementById("faceEnrollSave");
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.classList.add("hidden");
    saveBtn.classList.remove("flex");
  }
  const startBtn = document.getElementById("faceEnrollStart");
  if (startBtn) { startBtn.disabled = false; startBtn.querySelector("span:last-child").textContent = "Xác nhận mật khẩu"; }
  document.getElementById("faceEnrollConflict")?.remove();

  document.getElementById("faceEnrollPasswordStep")?.classList.remove("hidden");
  const cameraStep = document.getElementById("faceEnrollCameraStep");
  cameraStep?.classList.add("hidden");
  cameraStep?.classList.remove("flex");
  document.getElementById("faceEnrollCameraError").textContent = "";
  const video = document.getElementById("faceEnrollVideo");
  const fallback = document.getElementById("faceEnrollFallback");
  fallback?.classList.add("hidden");
  video?.classList.remove("hidden");
  setFaceEnrollStatus("Xác nhận mật khẩu để tiếp tục", "Camera sẽ chỉ được bật sau khi mật khẩu được xác nhận.");

  stopFaceEnrollStream();
  document.getElementById("faceEnrollPassword").value = "";
  ++faceEnrollSession;
};

const saveFaceDescriptor = async (descriptor = faceEnrollDescriptor) => {
  if (!descriptor) {
    showToast("Chưa có mẫu khuôn mặt, vui lòng quét lại.");
    return false;
  }
  const saveBtn = document.getElementById("faceEnrollSave");
  const original = saveBtn?.innerHTML;
  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = "<span>Đang lưu...</span>";
    }
    const response = await api.post("/attendance/register-face", {
      ...descriptor,
      current_password: document.getElementById("faceEnrollPassword")?.value,
    });
    const updated = updateCurrentUser({
      has_face_descriptor: true,
      face_status: response.data?.data?.face_status || "ACTIVE",
      face_enrolled_at: response.data?.data?.face_enrolled_at || null,
    });
    closeFaceEnrollModal();
    window.dispatchEvent(new CustomEvent("hrm:face-updated", { detail: updated }));
    showToast("Cập nhật mẫu khuôn mặt FaceID thành công.");
    const btn = document.getElementById("btnFaceEnrollHeader");
    if (btn) {
      btn.classList.add("hidden");
      btn.classList.remove("flex");
    }
    document.getElementById("hrmFaceMissingToast")?.remove();
    if (updated) setupHeaderUser(updated);
    window.dispatchEvent(new CustomEvent("hrm:face-updated", { detail: updated }));
    return true;
  } catch (error) {
    if (!showFaceEnrollConflict(error)) {
      setFaceEnrollStatus(error.response?.data?.message || "Không thể lưu mẫu khuôn mặt", "Vui lòng thử quét lại.");
      showToast(error.response?.data?.message || "Không thể lưu mẫu khuôn mặt, vui lòng thử lại.");
    }
    return false;
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      if (original) saveBtn.innerHTML = original;
    }
  }
};

export const bindFaceEnrollModal = () => {
  const modal = document.getElementById("modal-faceid-enroll");
  if (!modal || modal.dataset.bound === "1") return;
  modal.dataset.bound = "1";

  document.getElementById("faceEnrollClose")?.addEventListener("click", closeFaceEnrollModal);
  document.getElementById("faceEnrollCancel")?.addEventListener("click", closeFaceEnrollModal);
  document.getElementById("faceEnrollStart")?.addEventListener("click", async () => {
    const password = document.getElementById("faceEnrollPassword").value;
    if (!password) { setFaceEnrollStatus("Cần nhập mật khẩu", "Nhập mật khẩu tài khoản để xác nhận FaceID."); document.getElementById("faceEnrollPassword").focus(); return; }
    const cameraStep = document.getElementById("faceEnrollCameraStep");
    if (cameraStep.classList.contains("hidden")) {
      const startBtn = document.getElementById("faceEnrollStart");
      const session = faceEnrollSession;
      startBtn.disabled = true;
      try {
        await api.post("/attendance/verify-face-password", { current_password: password });
        if (session !== faceEnrollSession) return;
        document.getElementById("faceEnrollPasswordStep").classList.add("hidden");
        cameraStep.classList.remove("hidden"); cameraStep.classList.add("flex");
        startBtn.disabled = false;
        startBtn.querySelector("span:last-child").textContent = "Bật camera";
        setFaceEnrollStatus("Đã xác nhận mật khẩu", "Bấm Bật camera để cho phép webcam và tiếp tục đăng ký.");
      } catch (error) {
        if (session !== faceEnrollSession) return;
        startBtn.disabled = false;
        setFaceEnrollStatus(error.response?.data?.message || "Không xác nhận được mật khẩu", "Kiểm tra mật khẩu tài khoản rồi thử lại.");
      }
      return;
    }
    if (!faceEnrollStream?.active) { enableFaceEnrollCamera(); return; }
    runFaceEnrollScan();
  });
  document.getElementById("faceEnrollSave")?.addEventListener("click", () => saveFaceDescriptor());
  document.getElementById("faceEnrollPassword")?.addEventListener("keydown", event => {
    if (event.key === "Enter") document.getElementById("faceEnrollStart")?.click();
  });
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeFaceEnrollModal();
  });
};

const resolveFaceStatus = (user) => user?.face_status || (user?.has_face_descriptor ? "ACTIVE" : "UNREGISTERED");

const promptFaceEnrollmentIfMissing = (user) => {
  const headerBtn = document.getElementById("btnFaceEnrollHeader");
  const needsFace = Boolean(user?.employee_id) && resolveFaceStatus(user) !== "ACTIVE";

  if (headerBtn) {
    if (needsFace) {
      headerBtn.classList.remove("hidden");
      headerBtn.classList.add("flex");
      if (headerBtn.dataset.bound !== "1") {
        headerBtn.dataset.bound = "1";
        headerBtn.addEventListener("click", openFaceEnrollModal);
      }
    } else {
      headerBtn.classList.add("hidden");
      headerBtn.classList.remove("flex");
    }
  }

  bindFaceEnrollModal();

  if (!needsFace) {
    document.getElementById("hrmFaceMissingToast")?.remove();
    return;
  }

  showToast(
    "Tài khoản chưa kích hoạt điểm danh khuôn mặt. Bấm vào đây để đăng ký FaceID.",
    {
      id: "hrmFaceMissingToast",
      duration: 6000,
      className:
        "fixed bottom-5 right-5 z-[100] max-w-sm rounded-lg bg-amber-500 text-white shadow-lg px-4 py-3 font-body-sm text-body-sm flex items-start gap-2",
    },
  );
  const toast = document.getElementById("hrmFaceMissingToast");
  if (toast) {
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    toast.tabIndex = 0;
    toast.style.cursor = "pointer";
    toast.title = "Mở đăng ký FaceID";
    toast.addEventListener("click", openFaceEnrollModal, { once: true });
    toast.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") openFaceEnrollModal();
    });
  }
};



const bindActions = () => {
  document.getElementById("logoutBtn")?.addEventListener("click", () => {
    window.dispatchEvent(new CustomEvent("hrm:logout-request"));
  });

};

const signatureCanvasState = {
  drawing: false,
  hasDrawn: false,
  lastPoint: null,
};

const setSignatureNotice = (message, isError = false) => {
  const element = document.getElementById("signatureModalNotice");
  if (!element) return;
  element.textContent = message || "";
  element.className = `font-label-sm text-label-sm ${isError ? "text-red-600" : "text-on-surface-variant"
    }`;
};

const showSignaturePreview = (source) => {
  const preview = document.getElementById("signaturePreview");
  const image = document.getElementById("signaturePreviewImage");
  if (!preview || !image || !source) return;
  image.src = source;
  preview.classList.remove("hidden");
};

const loadSavedSignature = async () => {
  const preview = document.getElementById("signaturePreview");
  preview?.classList.add("hidden");
  try {
    const response = await api.get("/signatures/me");
    const source = response.data?.data?.signature_data;
    if (source) showSignaturePreview(source);
  } catch (error) {
    if (error.response?.status !== 403) {
      setSignatureNotice(
        error.response?.data?.message || "Không thể tải chữ ký đã lưu",
        true,
      );
    }
  }
};

const prepareSignatureCanvas = () => {
  const canvas = document.getElementById("signatureCanvas");
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(rect.width * ratio));
  canvas.height = Math.max(1, Math.round(rect.height * ratio));

  const context = canvas.getContext("2d");
  context.scale(ratio, ratio);
  context.lineWidth = 2.2;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = "#1f2937";
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, rect.width, rect.height);

  signatureCanvasState.drawing = false;
  signatureCanvasState.hasDrawn = false;
  signatureCanvasState.lastPoint = null;
  return context;
};

const getSignaturePoint = (canvas, event) => {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
};

export const openSignatureModal = () => {
  const modal = document.getElementById("modal-signature");
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  setSignatureNotice("");
  prepareSignatureCanvas();
  loadSavedSignature();
};

const closeSignatureModal = () => {
  const modal = document.getElementById("modal-signature");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const loadSignatureImageOntoCanvas = (file) => {
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type || "")) {
    setSignatureNotice("Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP.", true);
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.getElementById("signatureCanvas");
      if (!canvas) return;
      const ctx = prepareSignatureCanvas();
      if (!ctx) return;
      const rect = canvas.getBoundingClientRect();
      const pad = 10;
      const maxW = Math.max(1, rect.width - pad * 2);
      const maxH = Math.max(1, rect.height - pad * 2);
      const scale = Math.min(maxW / img.width, maxH / img.height, 1);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const dx = (rect.width - drawW) / 2;
      const dy = (rect.height - drawH) / 2;
      ctx.drawImage(img, dx, dy, drawW, drawH);
      signatureCanvasState.hasDrawn = true;
      setSignatureNotice("Đã tải ảnh chữ ký lên khung vẽ. Nhấn “Lưu chữ ký” để xác nhận.");
    };
    img.onerror = () => {
      setSignatureNotice("Không thể đọc file ảnh chữ ký.", true);
    };
    img.src = String(reader.result || "");
  };
  reader.readAsDataURL(file);
};

const saveCurrentSignature = async () => {
  const canvas = document.getElementById("signatureCanvas");
  if (!canvas) return;
  if (!signatureCanvasState.hasDrawn) {
    setSignatureNotice("Vui lòng vẽ hoặc tải ảnh chữ ký trước khi lưu.", true);
    return;
  }

  try {
    const signatureData = canvas.toDataURL("image/png");
    const response = await api.put("/signatures/me", {
      signature_data: signatureData,
    });
    const saved = response.data?.data?.signature_data || signatureData;
    showSignaturePreview(saved);
    setSignatureNotice(
      "Đã lưu chữ ký cá nhân. Hệ thống sẽ dùng chữ ký này khi bạn gửi đơn, duyệt hoặc ký hồ sơ.",
    );
    showToast(response.data?.message || "Đã lưu chữ ký cá nhân");
    window.dispatchEvent(
      new CustomEvent("hrm:signature-updated", {
        detail: { signature_data: saved },
      }),
    );
  } catch (error) {
    setSignatureNotice(
      error.response?.data?.message || "Không thể lưu chữ ký",
      true,
    );
  }
};

const bindSignatureModal = () => {
  const modal = document.getElementById("modal-signature");
  if (!modal) return;

  const canvas = document.getElementById("signatureCanvas");
  if (canvas && modal.dataset.signatureBound !== "1") {
    modal.dataset.signatureBound = "1";
    const context = canvas.getContext("2d");

    canvas.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      const point = getSignaturePoint(canvas, event);
      signatureCanvasState.drawing = true;
      signatureCanvasState.lastPoint = point;
      signatureCanvasState.hasDrawn = true;
      canvas.setPointerCapture(event.pointerId);
      context.beginPath();
      context.arc(point.x, point.y, 1.1, 0, Math.PI * 2);
      context.fillStyle = "#1f2937";
      context.fill();
    });

    canvas.addEventListener("pointermove", (event) => {
      if (!signatureCanvasState.drawing) return;
      event.preventDefault();
      const point = getSignaturePoint(canvas, event);
      context.beginPath();
      context.moveTo(
        signatureCanvasState.lastPoint.x,
        signatureCanvasState.lastPoint.y,
      );
      context.lineTo(point.x, point.y);
      context.stroke();
      signatureCanvasState.lastPoint = point;
    });

    const finishDrawing = (event) => {
      if (!signatureCanvasState.drawing) return;
      signatureCanvasState.drawing = false;
      signatureCanvasState.lastPoint = null;
      try {
        canvas.releasePointerCapture(event.pointerId);
      } catch { }
    };

    canvas.addEventListener("pointerup", finishDrawing);
    canvas.addEventListener("pointercancel", finishDrawing);

    document
      .getElementById("btnCloseSignatureModal")
      ?.addEventListener("click", closeSignatureModal);
    document
      .getElementById("btnCancelSignature")
      ?.addEventListener("click", closeSignatureModal);
    document
      .getElementById("btnClearSignature")
      ?.addEventListener("click", () => {
        prepareSignatureCanvas();
        setSignatureNotice("");
      });
    document
      .getElementById("btnUploadSignatureImage")
      ?.addEventListener("click", () => {
        document.getElementById("signatureImageFileInput")?.click();
      });
    document
      .getElementById("signatureImageFileInput")
      ?.addEventListener("change", (event) => {
        const file = event.target.files?.[0];
        if (file) loadSignatureImageOntoCanvas(file);
        event.target.value = "";
      });
    document
      .getElementById("btnSaveSignature")
      ?.addEventListener("click", saveCurrentSignature);
  }

  const openButton = document.getElementById("btnOpenSignatureModal");
  if (openButton && openButton.dataset.signatureBound !== "1") {
    openButton.dataset.signatureBound = "1";
    openButton.addEventListener("click", (event) => {
      event.stopPropagation();
      openSignatureModal();
    });
  }

  const signatureCard = document.querySelector(
    '.action-card[data-title="Chữ ký của tôi"]',
  );
  if (signatureCard && signatureCard.dataset.signatureBound !== "1") {
    signatureCard.dataset.signatureBound = "1";
    signatureCard.addEventListener("click", (event) => {
      if (event.target.closest("button")) return;
      openSignatureModal();
    });
  }
};

export const setupShell = (user = getCurrentUser()) => {
  if (!user) {
    logout();
    return;
  }

  document.getElementById("hrmUserContext")?.remove();
  document.getElementById("hrmActionBar")?.remove();
  const mountedFaceModal = document.querySelector("#app #modal-faceid-enroll");
  if (mountedFaceModal) {
    document.querySelectorAll("body > #modal-faceid-enroll").forEach(modal => modal.remove());
    document.body.appendChild(mountedFaceModal);
  }
  const mountedSignatureModal = document.querySelector("#app #modal-signature");
  if (mountedSignatureModal) {
    document.querySelectorAll("body > #modal-signature").forEach(modal => modal.remove());
    document.body.appendChild(mountedSignatureModal);
  }

  setupHeaderUser(getEffectiveUser(user));
  ensurePermissionsNav(user);
  applyNavPermissions(user);
  if (document.getElementById("launcherWorkspace")) {
    applyCardPermissions(user);
  }
  bindActions();
  bindSignatureModal();
  promptFaceEnrollmentIfMissing(user);
  renderPreviewBanner();
  applyRbacToDOM(document, user);
};

export const applyUiPermissions = (user = getCurrentUser()) => {
  if (!user) return;

  ensurePermissionsNav(user);
  applyNavPermissions(user);
  applyCardPermissions(user);
};

let selfServiceSalaryEventsBound = false;
let latestSalaryHistoryCache = null;

const applySelfServiceSalaryCardUi = (historyData) => {
  const card = document.getElementById("selfServiceSalaryCard");
  if (!card) return;
  const subtitle = document.getElementById("selfServiceSalarySubtitle");
  const badge = document.getElementById("selfServiceSalaryBadge");
  const dot = document.getElementById("selfServiceSalaryDot");
  const notifState = window.__HRM_PAYROLL_NOTIF_STATE__ || {
    unreadCount: 0,
    latest: null,
  };
  const hasUnread = Number(notifState.unreadCount || 0) > 0;
  const latest = historyData?.latest || null;
  const totalCount = Number(historyData?.total_count || 0);

  if (subtitle) {
    if (latest) {
      const st = statusLabel[latest.status] || latest.status;
      subtitle.textContent = `T${latest.month_year} · ${money(latest.net_salary)}đ · ${st}`;
      subtitle.title = `Kỳ lương mới nhất ${latest.month_year}: Thực lĩnh ${money(latest.net_salary)}đ (${st}) · Tổng ${totalCount} kỳ lương`;
    } else if (notifState.latest?.payload?.month_year) {
      const m = notifState.latest.payload.month_year;
      subtitle.textContent = `Có thông báo lương tháng ${m}`;
    } else {
      subtitle.textContent = "Phiếu lương & lịch sử các tháng";
    }
  }

  if (badge) {
    if (hasUnread) {
      badge.textContent =
        notifState.unreadCount > 1 ? `Mới (${notifState.unreadCount})` : "Mới";
      badge.className =
        "shrink-0 rounded-full bg-error text-on-error px-1.5 py-0.5 text-[10px] font-bold leading-none";
    } else if (totalCount > 0) {
      badge.textContent = `${totalCount} kỳ`;
      badge.className =
        "shrink-0 rounded-full bg-emerald-100 text-emerald-800 px-1.5 py-0.5 text-[10px] font-semibold leading-none";
    } else {
      badge.textContent = "";
      badge.className = "hidden";
    }
  }

  if (dot) {
    dot.classList.toggle("hidden", !hasUnread);
  }

  card.classList.toggle("ring-1", hasUnread);
  card.classList.toggle("ring-emerald-400", hasUnread);
};

const hydrateSelfServiceSalaryCard = async (user = getCurrentUser()) => {
  const card = document.getElementById("selfServiceSalaryCard");
  if (!card || !user?.employee_id) return;

  if (!selfServiceSalaryEventsBound) {
    selfServiceSalaryEventsBound = true;
    window.addEventListener("hrm:payroll-notifications-updated", () => {
      applySelfServiceSalaryCardUi(latestSalaryHistoryCache);
    });
    window.addEventListener("hrm:payroll-notification", () => {
      void hydrateSelfServiceSalaryCard(getCurrentUser());
    });
  }

  if (latestSalaryHistoryCache) {
    applySelfServiceSalaryCardUi(latestSalaryHistoryCache);
  }

  try {
    const data = await fetchMyPayrollHistory();
    latestSalaryHistoryCache = data;
    applySelfServiceSalaryCardUi(data);
  } catch {
    applySelfServiceSalaryCardUi(latestSalaryHistoryCache);
  }
};

export const initHome = (user = getCurrentUser()) => {
  if (!user) {
    logout();
    return;
  }

  const workspace = document.getElementById("launcherWorkspace");
  if (!workspace) return;

  setupShell(user);
  applyCardPermissions(user);
  void hydrateSelfServiceSalaryCard(user);
};
