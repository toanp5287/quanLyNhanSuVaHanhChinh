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
import {
  ENROLL_SPOOF_WARNING,
  HUMAN_MODEL_BASE_PATH,
  checkFaceLiveness,
  createHumanLivenessFaceConfig,
} from "./face-liveness-config.js";
import {
  CHALLENGE_HOLD_FRAMES,
  CHALLENGE_MIN_LUMA,
  CHALLENGE_STEP_TIMEOUT_MS,
  LIVENESS_CHALLENGE_MESSAGES,
  LIVENESS_STATES,
  assertRealCameraStream,
  computeL2Centroid,
  createChallengeSequence,
  getChallengeStepMeta,
  getLivenessLockoutTracker,
  isChallengeActionMatched,
  isNeutralPoseMatched,
  logLivenessDebug,
  verifyAntiSwapEmbeddings,
} from "./face-liveness-challenge.js";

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
  "Xin tăng ca (OT)": ["ESS.SELF_PROFILE"],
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
const FACE_ENROLL_SAMPLE_COUNT = 3;
const FACE_ENROLL_CONFIG = Object.freeze({
  canvasWidth: 320,
  canvasHeight: 240,
  sampleCount: FACE_ENROLL_SAMPLE_COUNT,
  sampleIntervalMs: 200,
  timeoutMs: 25000,
  minFaceScore: 0.85,
  maxYawRad: 0.25,
  maxPitchRad: 0.25,
  maxRollRad: 0.25,
  roi: Object.freeze({ xMin: 0.18, xMax: 0.82, yMin: 0.1, yMax: 0.9 }),
  faceHeightMinRatio: 0.28,
  faceHeightMaxRatio: 0.78,
  avgLumaMin: 75,
  avgLumaMax: 225,
  blownOutMaxRatio: 0.22,
  intraMin: 0.82,
  vectorDimension: 1024,
});

const FACE_ENROLL_HUMAN_CONFIG = {
  backend: "webgl",
  modelBasePath: HUMAN_MODEL_BASE_PATH,
  cacheSensitivity: 0,
  deallocate: true,
  filter: { enabled: false, equalization: false },
  face: {
    enabled: true,
    detector: {
      modelPath: "blazeface.json",
      maxDetected: 2,
      rotation: true,
      minConfidence: 0.65,
      return: false,
      skipFrames: 0,
      skipTime: 0,
    },
    mesh: { enabled: true, skipFrames: 0, skipTime: 0 },
    description: { enabled: true, skipFrames: 0, skipTime: 0 },
    attention: { enabled: false },
    iris: { enabled: false },
    emotion: { enabled: false },
    age: { enabled: false },
    gender: { enabled: false },
    ...createHumanLivenessFaceConfig(),
  },
  body: { enabled: false },
  hand: { enabled: false },
  object: { enabled: false },
  gesture: { enabled: false },
  segmentation: { enabled: false },
};

const human = new Human(FACE_ENROLL_HUMAN_CONFIG);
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

const setFaceEnrollProgress = (count, total = FACE_ENROLL_SAMPLE_COUNT) => {
  const safeCount = Math.max(0, Math.min(total, Number(count) || 0));
  const pct = Math.round((safeCount / total) * 100);
  const label = `${safeCount}/${total}`;
  const textEl = document.getElementById("faceEnrollProgressText");
  const badgeEl = document.getElementById("faceEnrollProgressBadge");
  const barEl = document.getElementById("faceEnrollProgressBar");
  if (textEl) textEl.textContent = label;
  if (badgeEl) {
    badgeEl.textContent = label;
    badgeEl.className = `absolute bottom-2.5 left-1/2 -translate-x-1/2 z-30 rounded-full px-3 py-0.5 text-xs font-bold text-white backdrop-blur-sm ${
      safeCount >= total ? "bg-emerald-600/90" : safeCount > 0 ? "bg-sky-600/85" : "bg-black/70"
    }`;
  }
  if (barEl) barEl.style.width = `${pct}%`;
};

const closeFaceEnrollModal = () => {
  faceEnrollSession++;
  clearFaceEnrollLockoutTimer();
  stopFaceEnrollStream();
  faceEnrollDescriptor = null;
  setFaceEnrollProgress(0, FACE_ENROLL_SAMPLE_COUNT);
  document.getElementById("faceEnrollProgressWrap")?.classList.add("hidden");
  const password = document.getElementById("faceEnrollPassword");
  if (password) password.value = "";
  const hintEl = document.getElementById("faceEnrollHint");
  if (hintEl) {
    hintEl.classList.remove("text-red-600", "font-semibold");
    hintEl.classList.add("text-on-surface-variant");
  }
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
  if (!faceModelPromise) {
    faceModelPromise = (async () => {
      await human.load();
      await human.warmup();
    })().catch((error) => {
      faceModelPromise = null;
      throw error;
    });
  }
  await faceModelPromise;
};

const ensureEnrollFaceModels = () => ensureFaceModels();

const vectorSimilarity = (a, b) => {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA * normB);
  return denom > 1e-10 ? dot / denom : -1;
};

const eyeRatio = (face) => {
  const distance = (a, b) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : NaN);
  const mesh = face?.mesh || [];
  const eye = (indices) => {
    const [a, b, c, d, e, f] = indices.map((index) => mesh[index]);
    return (distance(b, f) + distance(c, e)) / (2 * distance(a, d));
  };
  const meshRatios = [eye([33, 160, 158, 133, 153, 144]), eye([362, 385, 387, 263, 373, 380])];
  if (meshRatios.every(Number.isFinite)) return (meshRatios[0] + meshRatios[1]) / 2;
  return NaN;
};

export const detectEyeBlink = (face, gestures, state = {}, now = performance.now()) => {
  const ear = eyeRatio(face);
  const blinkGesture = (gestures || []).some((item) =>
    /blink (left|right) eye/i.test(typeof item === "string" ? item : item.gesture || ""),
  );
  if (ear > 0.23 && !state.closedAt) state.open = true;
  if (state.open && (ear < 0.175 || blinkGesture) && !state.closedAt) state.closedAt = now;
  if (state.closedAt && now - state.closedAt > 900) {
    state.closedAt = null;
    state.open = false;
  }
  if (state.closedAt && ear > 0.22 && !blinkGesture) {
    const duration = now - state.closedAt;
    state.closedAt = null;
    state.open = true;
    return duration >= 60 && duration <= 900;
  }
  return false;
};

const nextAnimationFrame = () =>
  new Promise((resolve) => window.requestAnimationFrame(resolve));

const computeFaceBrightness = (ctx, box, canvasWidth, canvasHeight) => {
  const sx = Math.max(0, Math.floor(box[0]));
  const sy = Math.max(0, Math.floor(box[1]));
  const sw = Math.max(1, Math.min(canvasWidth - sx, Math.ceil(box[2])));
  const sh = Math.max(1, Math.min(canvasHeight - sy, Math.ceil(box[3])));
  const data = ctx.getImageData(sx, sy, sw, sh).data;
  const totalPixels = sw * sh;
  let sumLuma = 0;
  let blownOut = 0;
  for (let i = 0; i < data.length; i += 4) {
    const luma = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    sumLuma += luma;
    if (luma >= 245) blownOut += 1;
  }
  return {
    avgLuma: totalPixels > 0 ? sumLuma / totalPixels : 0,
    blownOutRatio: totalPixels > 0 ? blownOut / totalPixels : 0,
  };
};

const evaluateEnrollFrameQuality = (result, offCtx) => {
  const {
    canvasWidth,
    canvasHeight,
    minFaceScore,
    maxYawRad,
    maxPitchRad,
    maxRollRad,
    roi,
    faceHeightMinRatio,
    faceHeightMaxRatio,
    avgLumaMin,
    avgLumaMax,
    blownOutMaxRatio,
    vectorDimension,
  } = FACE_ENROLL_CONFIG;

  const faces = (result?.face || []).filter((f) => Array.isArray(f?.box) && Number(f.score ?? f.faceScore ?? 0) >= 0.45);
  if (faces.length === 0) {
    return { ok: false, reason: "NO_FACE", message: "Đưa khuôn mặt vào khung trung tâm" };
  }
  if (faces.length > 1) {
    return { ok: false, reason: "MULTIPLE_FACES", message: "Chỉ 1 người trong khung hình khi đăng ký" };
  }

  const face = faces[0];
  const faceScore = Number(face.score ?? face.faceScore ?? 0);
  const box = face.box;
  if (!Number.isFinite(faceScore) || faceScore < minFaceScore) {
    return { ok: false, reason: "LOW_SCORE", face, faceScore, box, message: "Khuôn mặt chưa đủ rõ, nhìn thẳng vào camera" };
  }

  const roiLeft = canvasWidth * roi.xMin;
  const roiRight = canvasWidth * roi.xMax;
  const roiTop = canvasHeight * roi.yMin;
  const roiBottom = canvasHeight * roi.yMax;
  const [bx, by, bw, bh] = box;
  const heightRatio = bh / canvasHeight;

  if (heightRatio < faceHeightMinRatio) {
    return { ok: false, reason: "TOO_FAR", face, faceScore, box, message: "Lại gần camera hơn một chút" };
  }
  if (heightRatio > faceHeightMaxRatio) {
    return { ok: false, reason: "TOO_CLOSE", face, faceScore, box, message: "Lùi ra xa camera một chút" };
  }
  if (bx < roiLeft || bx + bw > roiRight || by < roiTop || by + bh > roiBottom) {
    return { ok: false, reason: "OUT_OF_ROI", face, faceScore, box, message: "Đưa khuôn mặt nằm gọn trong khung trung tâm" };
  }

  const angle = face.rotation?.angle;
  const yaw = Number(angle?.yaw);
  const pitch = Number(angle?.pitch);
  const roll = Number(angle?.roll);
  if (
    !Number.isFinite(yaw) ||
    !Number.isFinite(pitch) ||
    !Number.isFinite(roll) ||
    Math.abs(yaw) > maxYawRad ||
    Math.abs(pitch) > maxPitchRad ||
    Math.abs(roll) > maxRollRad
  ) {
    return {
      ok: false,
      reason: "BAD_POSE",
      face,
      faceScore,
      box,
      yaw,
      pitch,
      roll,
      message: "Giữ đầu thẳng, không nghiêng hoặc xoay mặt",
    };
  }

  const { avgLuma, blownOutRatio } = computeFaceBrightness(offCtx, box, canvasWidth, canvasHeight);
  if (avgLuma < avgLumaMin) {
    return {
      ok: false,
      reason: "TOO_DARK",
      face,
      faceScore,
      box,
      yaw,
      pitch,
      roll,
      avgLuma,
      message: "Thiếu sáng, vui lòng hướng mặt về nguồn sáng",
    };
  }
  if (avgLuma > avgLumaMax || blownOutRatio > blownOutMaxRatio) {
    return {
      ok: false,
      reason: "OVEREXPOSED",
      face,
      faceScore,
      box,
      yaw,
      pitch,
      roll,
      avgLuma,
      message: "Ánh sáng quá chói / ngược sáng, vui lòng điều chỉnh",
    };
  }

  const { real, live, passed } = checkFaceLiveness(face);
  if (!passed) {
    return {
      ok: false,
      reason: "SPOOF_DETECTED",
      face,
      faceScore,
      box,
      yaw,
      pitch,
      roll,
      avgLuma,
      real,
      live,
      message: ENROLL_SPOOF_WARNING,
    };
  }

  const rawEmbedding = face.embedding;
  if (
    !rawEmbedding ||
    rawEmbedding.length !== vectorDimension ||
    Array.from(rawEmbedding).some((v) => typeof v !== "number" || !Number.isFinite(v))
  ) {
    return {
      ok: false,
      reason: "NO_EMBEDDING",
      face,
      faceScore,
      box,
      yaw,
      pitch,
      roll,
      avgLuma,
      real,
      live,
      message: "Đang trích xuất đặc trưng khuôn mặt...",
    };
  }

  return {
    ok: true,
    face,
    faceScore,
    box,
    yaw,
    pitch,
    roll,
    avgLuma,
    real,
    live,
    embedding: Array.from(rawEmbedding),
  };
};

const drawFaceEnrollOverlay = (canvas, video, evalResult, streakCount, totalCount, banner = null) => {
  if (!canvas || !video.clientWidth || !video.clientHeight) return;
  const width = video.clientWidth;
  const height = video.clientHeight;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, width, height);

  const ringColor =
    streakCount >= totalCount
      ? "rgba(34, 197, 94, 1)"
      : banner?.tone === "warn" || evalResult?.reason === "SPOOF_DETECTED"
        ? "rgba(239, 68, 68, 1)"
        : banner?.tone === "challenge"
          ? "rgba(245, 158, 11, 0.95)"
          : evalResult?.ok
            ? "rgba(56, 189, 248, 0.95)"
            : "rgba(251, 191, 36, 0.9)";

  const cameraWrap = document.getElementById("faceEnrollCameraStep");
  if (cameraWrap) cameraWrap.style.borderColor = ringColor;

  const { canvasWidth, canvasHeight } = FACE_ENROLL_CONFIG;
  const scale = Math.max(width / canvasWidth, height / canvasHeight);
  const offsetX = (width - canvasWidth * scale) / 2;
  const offsetY = (height - canvasHeight * scale) / 2;
  const toDisplayBox = (box) => [
    offsetX + (canvasWidth - box[0] - box[2]) * scale,
    offsetY + box[1] * scale,
    box[2] * scale,
    box[3] * scale,
  ];

  ctx.save();
  // Khung oval mảnh căn giữa gọn vừa khuôn mặt
  ctx.lineWidth = 2;
  ctx.setLineDash(evalResult?.ok ? [] : [6, 5]);
  ctx.strokeStyle = ringColor;
  ctx.beginPath();
  ctx.ellipse(width / 2, height / 2, width * 0.42, height * 0.43, 0, 0, Math.PI * 2);
  ctx.stroke();

  if (evalResult?.box) {
    const [fx, fy, fw, fh] = toDisplayBox(evalResult.box);
    ctx.setLineDash([]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = evalResult.ok ? "rgba(52, 211, 153, 0.9)" : "rgba(248, 113, 113, 0.85)";
    ctx.strokeRect(fx, fy, fw, fh);
  }

  if (banner?.text) {
    const label = String(banner.text);
    ctx.setLineDash([]);
    ctx.font = "700 12px system-ui, -apple-system, sans-serif";
    const textWidth = ctx.measureText(label).width;
    const pillWidth = Math.min(width - 16, textWidth + 20);
    const pillHeight = 24;
    const pillX = (width - pillWidth) / 2;
    const pillY = 12;
    const radius = pillHeight / 2;
    ctx.fillStyle =
      banner.tone === "warn"
        ? "rgba(239, 68, 68, 0.92)"
        : banner.tone === "capture"
          ? "rgba(16, 185, 129, 0.92)"
          : "rgba(245, 158, 11, 0.95)";
    ctx.beginPath();
    ctx.moveTo(pillX + radius, pillY);
    ctx.lineTo(pillX + pillWidth - radius, pillY);
    ctx.quadraticCurveTo(pillX + pillWidth, pillY, pillX + pillWidth, pillY + radius);
    ctx.quadraticCurveTo(pillX + pillWidth, pillY + pillHeight, pillX + pillWidth - radius, pillY + pillHeight);
    ctx.lineTo(pillX + radius, pillY + pillHeight);
    ctx.quadraticCurveTo(pillX, pillY + pillHeight, pillX, pillY + radius);
    ctx.quadraticCurveTo(pillX, pillY, pillX + radius, pillY);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = banner.tone === "warn" ? "#ffffff" : "#0f172a";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, width / 2, pillY + pillHeight / 2, pillWidth - 10);
  }
  ctx.restore();
};

const runFastFaceEnrollCapture = async (
  video,
  {
    onProgress = () => { },
    onStage = () => { },
    isActive = () => true,
    timeoutMs = FACE_ENROLL_CONFIG.timeoutMs,
  } = {},
) => {
  await ensureEnrollFaceModels();
  const host = video.parentElement;
  video.style.transform = "scaleX(-1)";
  const guide = host?.querySelector("#faceEnrollOverlay, canvas[data-face-guide]");

  // Offscreen 320x240 canvas for high-FPS WebGL inference
  const offscreen = document.createElement("canvas");
  offscreen.width = FACE_ENROLL_CONFIG.canvasWidth;
  offscreen.height = FACE_ENROLL_CONFIG.canvasHeight;
  const offCtx = offscreen.getContext("2d", { willReadFrequently: true });

  const lockout = getLivenessLockoutTracker("face-enroll");
  const initialLockSeconds = lockout.getRemainingSeconds();
  if (initialLockSeconds > 0) {
    const err = new Error(LIVENESS_CHALLENGE_MESSAGES.lockoutText(initialLockSeconds));
    err.code = "LIVENESS_LOCKED";
    err.lockSeconds = initialLockSeconds;
    throw err;
  }

  const total = FACE_ENROLL_CONFIG.sampleCount;
  let phase = LIVENESS_STATES.NEUTRAL_CHECK;
  let challengeSequence = createChallengeSequence();
  let holdCount = 0;
  let neutralEmbedding = null;
  let challenge1Embedding = null;
  let stepStartedAt = performance.now();
  let noticeUntil = 0;
  let streakSamples = [];
  let lastSampleAt = 0;
  let lastReason = null;
  let stats = {
    minScore: null,
    avgLumaMin: null,
    avgLumaMax: null,
    maxYawRad: 0,
    maxPitchRad: 0,
    maxRollRad: 0,
  };

  const resetStreak = (message, reason = null) => {
    lastReason = reason;
    if (streakSamples.length > 0) {
      streakSamples = [];
      lastSampleAt = 0;
      stats = {
        minScore: null,
        avgLumaMin: null,
        avgLumaMax: null,
        maxYawRad: 0,
        maxPitchRad: 0,
        maxRollRad: 0,
      };
      onProgress(0, total);
    }
    if (message) onStage(message, reason);
  };

  let deadline = performance.now() + timeoutMs;

  const resetToNeutral = (noticeMessage = null, reason = LIVENESS_STATES.NEUTRAL_CHECK) => {
    phase = LIVENESS_STATES.NEUTRAL_CHECK;
    challengeSequence = createChallengeSequence();
    holdCount = 0;
    neutralEmbedding = null;
    challenge1Embedding = null;
    stepStartedAt = performance.now();
    deadline = performance.now() + timeoutMs;
    streakSamples = [];
    lastSampleAt = 0;
    stats = {
      minScore: null,
      avgLumaMin: null,
      avgLumaMax: null,
      maxYawRad: 0,
      maxPitchRad: 0,
      maxRollRad: 0,
    };
    onProgress(0, total);
    if (noticeMessage) {
      noticeUntil = performance.now() + 1400;
      lastReason = reason;
      onStage(noticeMessage, reason);
    } else {
      noticeUntil = 0;
      lastReason = null;
      onStage(LIVENESS_CHALLENGE_MESSAGES.NEUTRAL_HINT, LIVENESS_STATES.NEUTRAL_CHECK);
    }
  };

  const handleEnrollLivenessFailure = (noticeMessage, reason) => {
    const failure = lockout.recordFailure();
    if (failure.locked) {
      const lockMsg = LIVENESS_CHALLENGE_MESSAGES.lockoutText(failure.lockSeconds);
      onStage(lockMsg, "LIVENESS_LOCKED");
      const err = new Error(lockMsg);
      err.code = "LIVENESS_LOCKED";
      err.lockSeconds = failure.lockSeconds;
      throw err;
    }
    resetToNeutral(noticeMessage, reason);
  };

  resetToNeutral(null, LIVENESS_STATES.NEUTRAL_CHECK);

  try {
    while (performance.now() < deadline) {
      await nextAnimationFrame();
      if (!isActive()) throw new Error("Đã dừng quét khuôn mặt.");
      if (!video.videoWidth || !video.videoHeight) continue;

      if (
        phase === LIVENESS_STATES.CHALLENGE_1 &&
        performance.now() - stepStartedAt >= CHALLENGE_STEP_TIMEOUT_MS
      ) {
        handleEnrollLivenessFailure(LIVENESS_CHALLENGE_MESSAGES.TIMEOUT, "CHALLENGE_TIMEOUT");
        drawFaceEnrollOverlay(guide, video, { ok: false }, 0, total, {
          text: "Hết thời gian thử lại",
          tone: "warn",
        });
        continue;
      }

      const cycleStart = performance.now();
      offCtx.drawImage(video, 0, 0, offscreen.width, offscreen.height);
      const result = await human.detect(offscreen);
      if (!isActive()) throw new Error("Đã dừng quét khuôn mặt.");

      const detectedFaces = (result?.face || []).filter(
        (f) => Array.isArray(f?.box) && Number(f.score ?? f.faceScore ?? 0) >= 0.45,
      );
      const primaryFace = detectedFaces.length === 1 ? detectedFaces[0] : null;
      const yawRad = primaryFace?.rotation?.angle?.yaw;
      if (primaryFace) logLivenessDebug(phase, yawRad);

      if (phase !== LIVENESS_STATES.CAPTURE) {
        const isNeutralPhase = phase === LIVENESS_STATES.NEUTRAL_CHECK;
        const stepMeta = isNeutralPhase
          ? {
              badge: LIVENESS_CHALLENGE_MESSAGES.NEUTRAL_BADGE,
              message: LIVENESS_CHALLENGE_MESSAGES.NEUTRAL_HINT,
              type: null,
            }
          : getChallengeStepMeta(0, challengeSequence[0]);

        if (detectedFaces.length !== 1) {
          holdCount = 0;
          const msg =
            detectedFaces.length > 1
              ? "Chỉ 1 người trong khung hình khi đăng ký"
              : performance.now() < noticeUntil
                ? null
                : stepMeta.message;
          if (msg) onStage(msg, detectedFaces.length > 1 ? "MULTIPLE_FACES" : phase);
          drawFaceEnrollOverlay(guide, video, { ok: false }, 0, total, {
            text: performance.now() < noticeUntil ? "Thử lại từ đầu" : stepMeta.badge,
            tone: performance.now() < noticeUntil ? "warn" : "challenge",
          });
          continue;
        }

        const { avgLuma } = computeFaceBrightness(
          offCtx,
          primaryFace.box,
          FACE_ENROLL_CONFIG.canvasWidth,
          FACE_ENROLL_CONFIG.canvasHeight,
        );
        if (avgLuma < CHALLENGE_MIN_LUMA) {
          holdCount = 0;
          onStage("Thiếu sáng, vui lòng hướng mặt về nguồn sáng", "TOO_DARK");
          drawFaceEnrollOverlay(guide, video, { ok: false, box: primaryFace.box }, 0, total, {
            text: "Thiếu sáng",
            tone: "warn",
          });
          continue;
        }

        const matched = isNeutralPhase
          ? isNeutralPoseMatched(yawRad)
          : isChallengeActionMatched(stepMeta.type, yawRad);
        if (!matched) {
          holdCount = 0;
          if (performance.now() >= noticeUntil) {
            onStage(stepMeta.message, phase);
          }
          drawFaceEnrollOverlay(guide, video, { ok: false, box: primaryFace.box }, 0, total, {
            text: performance.now() < noticeUntil ? "Thử lại từ đầu" : stepMeta.badge,
            tone: performance.now() < noticeUntil ? "warn" : "challenge",
          });
          continue;
        }

        const rawEmbedding = primaryFace.embedding;
        if (
          !rawEmbedding ||
          rawEmbedding.length !== FACE_ENROLL_CONFIG.vectorDimension ||
          Array.from(rawEmbedding).some((v) => typeof v !== "number" || !Number.isFinite(v))
        ) {
          drawFaceEnrollOverlay(guide, video, { ok: true, box: primaryFace.box }, 0, total, {
            text: stepMeta.badge,
            tone: "challenge",
          });
          continue;
        }

        holdCount += 1;
        if (holdCount < CHALLENGE_HOLD_FRAMES) {
          onStage(`${stepMeta.message} (${holdCount}/${CHALLENGE_HOLD_FRAMES})`, phase);
          drawFaceEnrollOverlay(guide, video, { ok: true, box: primaryFace.box }, 0, total, {
            text: `${stepMeta.badge} (${holdCount}/${CHALLENGE_HOLD_FRAMES})`,
            tone: "challenge",
          });
          continue;
        }

        holdCount = 0;
        const vec = Array.from(rawEmbedding);
        if (phase === LIVENESS_STATES.NEUTRAL_CHECK) {
          neutralEmbedding = vec;
          phase = LIVENESS_STATES.CHALLENGE_1;
          stepStartedAt = performance.now();
          const nextMeta = getChallengeStepMeta(0, challengeSequence[0]);
          onStage(nextMeta.message, phase);
          drawFaceEnrollOverlay(guide, video, { ok: true, box: primaryFace.box }, 0, total, {
            text: nextMeta.badge,
            tone: "challenge",
          });
        } else {
          challenge1Embedding = vec;
          phase = LIVENESS_STATES.CAPTURE;
          streakSamples = [];
          lastSampleAt = 0;
          deadline = Math.max(deadline, performance.now() + timeoutMs);
          onStage(LIVENESS_CHALLENGE_MESSAGES.CAPTURE_HINT, LIVENESS_STATES.CAPTURE);
          drawFaceEnrollOverlay(guide, video, { ok: true, box: primaryFace.box }, 0, total, {
            text: LIVENESS_CHALLENGE_MESSAGES.CAPTURE_BADGE,
            tone: "capture",
          });
        }
        continue;
      }

      const evaluation = evaluateEnrollFrameQuality(result, offCtx);
      if (DEBUG_FACE_SCAN) {
        console.log("[FACE_ENROLL_FRAME]", JSON.stringify({
          ms: Math.round(performance.now() - cycleStart),
          ok: evaluation.ok,
          reason: evaluation.reason || "OK",
          score: evaluation.faceScore ? Number(evaluation.faceScore.toFixed(3)) : null,
          luma: evaluation.avgLuma ? Number(evaluation.avgLuma.toFixed(1)) : null,
          streak: streakSamples.length,
        }));
      }

      if (!evaluation.ok) {
        resetStreak(evaluation.message, evaluation.reason);
        drawFaceEnrollOverlay(guide, video, evaluation, 0, total, {
          text:
            evaluation.reason === "SPOOF_DETECTED"
              ? "Phát hiện ảnh/màn hình"
              : LIVENESS_CHALLENGE_MESSAGES.CAPTURE_BADGE,
          tone: evaluation.reason === "SPOOF_DETECTED" ? "warn" : "capture",
        });
        continue;
      }
      lastReason = null;

      const now = performance.now();
      if (streakSamples.length === 0 || now - lastSampleAt >= FACE_ENROLL_CONFIG.sampleIntervalMs) {
        if (
          streakSamples.length > 0 &&
          vectorSimilarity(evaluation.embedding, streakSamples[0]) < FACE_ENROLL_CONFIG.intraMin
        ) {
          resetStreak("Khuôn mặt chưa ổn định, vui lòng giữ yên nhìn thẳng");
          drawFaceEnrollOverlay(guide, video, evaluation, 0, total, {
            text: LIVENESS_CHALLENGE_MESSAGES.CAPTURE_BADGE,
            tone: "capture",
          });
          continue;
        }

        streakSamples.push(evaluation.embedding);
        lastSampleAt = now;
        stats.minScore = stats.minScore === null ? evaluation.faceScore : Math.min(stats.minScore, evaluation.faceScore);
        stats.avgLumaMin = stats.avgLumaMin === null ? evaluation.avgLuma : Math.min(stats.avgLumaMin, evaluation.avgLuma);
        stats.avgLumaMax = stats.avgLumaMax === null ? evaluation.avgLuma : Math.max(stats.avgLumaMax, evaluation.avgLuma);
        stats.maxYawRad = Math.max(stats.maxYawRad, Math.abs(evaluation.yaw));
        stats.maxPitchRad = Math.max(stats.maxPitchRad, Math.abs(evaluation.pitch));
        stats.maxRollRad = Math.max(stats.maxRollRad, Math.abs(evaluation.roll));

        onProgress(streakSamples.length, total);
        const msg =
          streakSamples.length < total
            ? `Hoàn tất: Giữ yên nhìn thẳng (${streakSamples.length}/${total})...`
            : `Đã thu đủ ${total}/${total} khung hình chuẩn!`;
        onStage(msg, LIVENESS_STATES.CAPTURE);
        drawFaceEnrollOverlay(guide, video, evaluation, streakSamples.length, total, {
          text: `Hoàn tất: ${streakSamples.length}/${total}`,
          tone: "capture",
        });

        if (streakSamples.length === total) {
          let intraMin = 1;
          for (let i = 0; i < streakSamples.length; i++) {
            for (let j = i + 1; j < streakSamples.length; j++) {
              intraMin = Math.min(intraMin, vectorSimilarity(streakSamples[i], streakSamples[j]));
            }
          }
          if (intraMin < FACE_ENROLL_CONFIG.intraMin) {
            resetStreak("Các khung hình chưa đồng nhất, vui lòng giữ yên nhìn thẳng");
            continue;
          }
          const captureCentroid = computeL2Centroid(streakSamples);
          const antiSwap = verifyAntiSwapEmbeddings(captureCentroid, [
            neutralEmbedding,
            challenge1Embedding,
          ]);
          if (!antiSwap.passed) {
            handleEnrollLivenessFailure(
              LIVENESS_CHALLENGE_MESSAGES.ANTI_SWAP_FAILED,
              "ANTI_SWAP_FAILED",
            );
            drawFaceEnrollOverlay(guide, video, { ok: false }, 0, total, {
              text: "Thay đổi khuôn mặt!",
              tone: "warn",
            });
            continue;
          }
          lockout.reset();
          return {
            embeddings: streakSamples,
            capture: {
              model: FACE_CAPTURE_MODEL,
              face_only: true,
              samples: total,
              canvas: { width: offscreen.width, height: offscreen.height },
              quality: {
                min_score: Number((stats.minScore ?? 0).toFixed(4)),
                avg_luma_min: Number((stats.avgLumaMin ?? 0).toFixed(1)),
                avg_luma_max: Number((stats.avgLumaMax ?? 0).toFixed(1)),
                max_yaw_rad: Number(stats.maxYawRad.toFixed(4)),
                max_pitch_rad: Number(stats.maxPitchRad.toFixed(4)),
                max_roll_rad: Number(stats.maxRollRad.toFixed(4)),
                intra_min: Number(intraMin.toFixed(6)),
              },
            },
          };
        }
      } else {
        drawFaceEnrollOverlay(guide, video, evaluation, streakSamples.length, total, {
          text: `Hoàn tất: ${streakSamples.length}/${total}`,
          tone: "capture",
        });
      }
    }
    if (lastReason === "SPOOF_DETECTED") {
      throw new Error(ENROLL_SPOOF_WARNING);
    }
    throw new Error("Hết thời gian quét. Vui lòng đứng thẳng, đủ ánh sáng trong khung rồi thử lại.");
  } finally {
    guide?.getContext("2d")?.clearRect(0, 0, guide.width, guide.height);
  }
};

export const captureFaceSamples = async (video, onProgress = () => { }, isActive = () => true, onStage = () => { }, options = {}) =>
  runFastFaceEnrollCapture(video, { onProgress, onStage, isActive, ...options });


let faceEnrollLockoutTimer = null;
const clearFaceEnrollLockoutTimer = () => {
  if (faceEnrollLockoutTimer) {
    clearInterval(faceEnrollLockoutTimer);
    faceEnrollLockoutTimer = null;
  }
};

const startFaceEnrollLockoutCountdown = () => {
  clearFaceEnrollLockoutTimer();
  const lockout = getLivenessLockoutTracker("face-enroll");
  const startBtn = document.getElementById("faceEnrollStart");
  const tick = () => {
    const left = lockout.getRemainingSeconds();
    if (left <= 0 || !document.getElementById("modal-faceid-enroll")?.isConnected) {
      clearFaceEnrollLockoutTimer();
      if (startBtn) {
        startBtn.disabled = false;
        const span = startBtn.querySelector("span:last-child");
        if (span) span.textContent = "Quét lại";
      }
      if (left <= 0 && document.getElementById("modal-faceid-enroll")?.isConnected) {
        setFaceEnrollStatus("Sẵn sàng quét lại", "Nhấn Quét lại để bắt đầu xác thực người thật.");
      }
      return;
    }
    const msg = LIVENESS_CHALLENGE_MESSAGES.lockoutText(left);
    setFaceEnrollStatus("Tạm khóa xác thực", msg);
    const hintEl = document.getElementById("faceEnrollHint");
    if (hintEl) {
      hintEl.classList.add("text-red-600", "font-semibold");
      hintEl.classList.remove("text-on-surface-variant", "text-amber-600");
    }
    if (startBtn) {
      startBtn.disabled = true;
      const span = startBtn.querySelector("span:last-child");
      if (span) span.textContent = `Thử lại sau ${left}s`;
    }
  };
  tick();
  faceEnrollLockoutTimer = setInterval(tick, 500);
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
const activeSession = (session) =>
  session === faceEnrollSession && Boolean(document.getElementById("modal-faceid-enroll")?.isConnected);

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
  document.getElementById("faceEnrollProgressWrap")?.classList.remove("hidden");
  setFaceEnrollProgress(0, FACE_ENROLL_SAMPLE_COUNT);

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
    if (!faceEnrollStream?.active) {
      throw new Error("Camera chưa sẵn sàng. Vui lòng cho phép camera rồi thử lại.");
    }
    setFaceEnrollStatus(
      "Đang quét khuôn mặt (0/3)...",
      "Đưa khuôn mặt vào khung trung tâm, nhìn thẳng và đủ ánh sáng.",
    );
    faceEnrollDescriptor = await runFastFaceEnrollCapture(video, {
      onProgress: (count, total) => {
        if (!activeSession(session)) return;
        setFaceEnrollProgress(count, total);
        if (count > 0) {
          setFaceEnrollStatus(
            `Đang thu mẫu khuôn mặt: ${count}/${total}`,
            count < total
              ? "Giữ yên đầu thẳng trong khung trung tâm..."
              : "Đã thu đủ 3/3 mẫu chuẩn, đang gửi xác thực lên máy chủ...",
          );
        }
      },
      onStage: (hint, reason) => {
        if (!activeSession(session)) return;
        const hintEl = document.getElementById("faceEnrollHint");
        const isWarn =
          reason === "SPOOF_DETECTED" ||
          reason === "ANTI_SWAP_FAILED" ||
          reason === "CHALLENGE_TIMEOUT" ||
          reason === "LIVENESS_LOCKED";
        const isChallengeStep =
          reason === LIVENESS_STATES.NEUTRAL_CHECK ||
          reason === LIVENESS_STATES.CHALLENGE_1;
        if (hintEl && hint) {
          hintEl.textContent = hint;
          hintEl.classList.toggle("text-red-600", isWarn);
          hintEl.classList.toggle("font-semibold", isWarn || isChallengeStep);
          hintEl.classList.toggle("text-amber-600", isChallengeStep);
          hintEl.classList.toggle("text-on-surface-variant", !isWarn && !isChallengeStep);
        }
        if (reason === "SPOOF_DETECTED" || reason === "ANTI_SWAP_FAILED") {
          setFaceEnrollStatus("Cảnh báo chống giả mạo", hint);
        } else if (reason === "CHALLENGE_TIMEOUT") {
          setFaceEnrollStatus("Thử thách hết thời gian", hint);
        } else if (reason === "LIVENESS_LOCKED") {
          setFaceEnrollStatus("Tạm khóa xác thực", hint);
        } else if (reason === LIVENESS_STATES.NEUTRAL_CHECK) {
          setFaceEnrollStatus("Bước 1/2: Nhìn thẳng", hint);
        } else if (reason === LIVENESS_STATES.CHALLENGE_1) {
          setFaceEnrollStatus("Bước 2/2: Xác thực người thật", hint);
        } else if (reason === LIVENESS_STATES.CAPTURE) {
          setFaceEnrollStatus("Hoàn tất: Giữ yên nhìn thẳng", hint);
        }
      },
      isActive: () => activeSession(session) && Boolean(faceEnrollStream?.active),
    });
    if (!activeSession(session)) return;
    setFaceEnrollProgress(FACE_ENROLL_SAMPLE_COUNT, FACE_ENROLL_SAMPLE_COUNT);
    setFaceEnrollStatus(
      "Đã lấy đủ 3/3 mẫu • Đang kích hoạt FaceID...",
      "Hệ thống đang kiểm tra độ nhất quán và chống trùng lặp khuôn mặt.",
    );
    await saveFaceDescriptor(session);
  } catch (error) {
    if (session !== faceEnrollSession) return;
    setFaceEnrollProgress(0, FACE_ENROLL_SAMPLE_COUNT);
    if (error.code === "LIVENESS_LOCKED") {
      startFaceEnrollLockoutCountdown();
      return;
    }
    if (showFaceEnrollConflict(error, "Quét lại khuôn mặt")) {
      if (startBtn) startBtn.querySelector("span:last-child").textContent = "Quét lại";
      return;
    }
    setFaceEnrollStatus(
      error.response?.data?.message || error.message || "Chưa thể hoàn tất đăng ký FaceID",
      "Nhấn Quét lại để thử lại trong điều kiện đủ sáng và nhìn thẳng camera.",
    );
    if (startBtn) startBtn.querySelector("span:last-child").textContent = "Quét lại";
  } finally {
    if (
      startBtn &&
      session === faceEnrollSession &&
      !getLivenessLockoutTracker("face-enroll").isLocked()
    ) {
      startBtn.disabled = false;
    }
  }
};

const enableFaceEnrollCamera = async ({ autoScan = true } = {}) => {
  const video = document.getElementById("faceEnrollVideo");
  const fallback = document.getElementById("faceEnrollFallback");
  const cameraError = document.getElementById("faceEnrollCameraError");
  const startBtn = document.getElementById("faceEnrollStart");
  const session = faceEnrollSession;
  stopFaceEnrollStream();
  fallback?.classList.add("hidden");
  video?.classList.remove("hidden");
  document.getElementById("faceEnrollProgressWrap")?.classList.remove("hidden");
  setFaceEnrollProgress(0, FACE_ENROLL_SAMPLE_COUNT);
  setFaceEnrollStatus("Đang mở camera và khởi động AI...", "Cho phép trình duyệt sử dụng webcam nếu được hỏi.");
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
    const [stream] = await Promise.all([
      navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
        audio: false,
      }),
      ensureEnrollFaceModels(),
    ]);
    if (session !== faceEnrollSession || !document.getElementById("modal-faceid-enroll")?.isConnected) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    assertRealCameraStream(stream);
    faceEnrollStream = stream;
    if (!video) throw new Error("Không tìm thấy vùng hiển thị camera.");
    video.srcObject = stream;
    await video.play();
    if (session !== faceEnrollSession) return;
    if (startBtn) {
      startBtn.disabled = false;
      startBtn.querySelector("span:last-child").textContent = "Quét lại";
    }
    if (autoScan) {
      void runFaceEnrollScan();
    } else {
      setFaceEnrollStatus("Camera sẵn sàng (0/3)", "Nhấn Bắt đầu quét để thu nhận 3 mẫu khuôn mặt.");
    }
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
    if (startBtn) {
      startBtn.disabled = false;
      startBtn.querySelector("span:last-child").textContent = "Thử bật camera lại";
    }
  }
};

export const openFaceEnrollModal = async () => {
  const hintEl = document.getElementById("faceEnrollHint");
  if (hintEl) {
    hintEl.classList.remove("text-red-600", "font-semibold");
    hintEl.classList.add("text-on-surface-variant");
  }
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
  void ensureEnrollFaceModels().catch(() => undefined);

  modal.classList.remove("hidden");
  modal.classList.add("flex");
  faceEnrollDescriptor = null;
  setFaceEnrollProgress(0, FACE_ENROLL_SAMPLE_COUNT);
  document.getElementById("faceEnrollProgressWrap")?.classList.add("hidden");
  const saveBtn = document.getElementById("faceEnrollSave");
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.classList.add("hidden");
    saveBtn.classList.remove("flex");
  }
  const startBtn = document.getElementById("faceEnrollStart");
  if (startBtn) {
    startBtn.disabled = false;
    startBtn.querySelector("span:last-child").textContent = "Xác nhận mật khẩu & Bật camera";
  }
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
  setFaceEnrollStatus("Xác nhận mật khẩu để tiếp tục", "Camera sẽ mở và tự động quét 3 khung hình đạt chuẩn (~1.5-2 giây) sau khi xác nhận mật khẩu.");

  stopFaceEnrollStream();
  document.getElementById("faceEnrollPassword").value = "";
  ++faceEnrollSession;
};

const saveFaceDescriptor = async (expectedSession = faceEnrollSession) => {
  if (!faceEnrollDescriptor) {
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
      ...faceEnrollDescriptor,
      current_password: document.getElementById("faceEnrollPassword")?.value,
    });
    if (expectedSession !== faceEnrollSession) return;
    const updated = updateCurrentUser({
      has_face_descriptor: true,
      face_status: response.data?.data?.face_status || "ACTIVE",
      face_enrolled_at: response.data?.data?.face_enrolled_at || null,
    });
    closeFaceEnrollModal();
    window.dispatchEvent(new CustomEvent("hrm:face-updated", { detail: updated }));
    showToast("Kích hoạt FaceID thành công.");
    const btn = document.getElementById("btnFaceEnrollHeader");
    if (btn) {
      btn.classList.add("hidden");
      btn.classList.remove("flex");
    }
    document.getElementById("hrmFaceMissingToast")?.remove();
    if (updated) setupHeaderUser(updated);
  } catch (error) {
    if (expectedSession !== faceEnrollSession) return;
    if (!showFaceEnrollConflict(error, "Quét lại khuôn mặt")) {
      const msg = error.response?.data?.message || "Không thể lưu mẫu khuôn mặt, vui lòng thử lại.";
      setFaceEnrollStatus(msg, "Bấm Quét lại để thử lại.");
      showToast(msg);
    }
    const startBtn = document.getElementById("faceEnrollStart");
    if (startBtn) {
      startBtn.disabled = false;
      startBtn.querySelector("span:last-child").textContent = "Quét lại";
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
  const hintEl = document.getElementById("faceEnrollHint");
  if (hintEl) {
    hintEl.classList.remove("text-red-600", "font-semibold");
    hintEl.classList.add("text-on-surface-variant");
  }
  const modal = document.getElementById("modal-faceid-enroll");
  if (!modal || modal.dataset.bound === "1") return;
  modal.dataset.bound = "1";

  document.getElementById("faceEnrollClose")?.addEventListener("click", closeFaceEnrollModal);
  document.getElementById("faceEnrollCancel")?.addEventListener("click", closeFaceEnrollModal);
  document.getElementById("faceEnrollStart")?.addEventListener("click", async () => {
    const password = document.getElementById("faceEnrollPassword").value;
    if (!password) {
      setFaceEnrollStatus("Cần nhập mật khẩu", "Nhập mật khẩu tài khoản để xác nhận FaceID.");
      document.getElementById("faceEnrollPassword").focus();
      return;
    }
    const cameraStep = document.getElementById("faceEnrollCameraStep");
    if (cameraStep.classList.contains("hidden")) {
      const startBtn = document.getElementById("faceEnrollStart");
      const session = faceEnrollSession;
      startBtn.disabled = true;
      try {
        await api.post("/attendance/verify-face-password", { current_password: password });
        if (session !== faceEnrollSession) return;
        document.getElementById("faceEnrollPasswordStep").classList.add("hidden");
        cameraStep.classList.remove("hidden");
        cameraStep.classList.add("flex");
        await enableFaceEnrollCamera({ autoScan: true });
      } catch (error) {
        if (session !== faceEnrollSession) return;
        startBtn.disabled = false;
        setFaceEnrollStatus(
          error.response?.data?.message || "Không xác nhận được mật khẩu",
          "Kiểm tra mật khẩu tài khoản rồi thử lại.",
        );
      }
      return;
    }
    if (!faceEnrollStream?.active) {
      await enableFaceEnrollCamera({ autoScan: true });
      return;
    }
    void runFaceEnrollScan();
  });
  document.getElementById("faceEnrollSave")?.addEventListener("click", () => saveFaceDescriptor());
  document.getElementById("faceEnrollPassword")?.addEventListener("keydown", (event) => {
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
