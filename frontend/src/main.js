import homeHtml from "./pages/home.html?raw";
import loginHtml from "./pages/login.html?raw";
import { initLogin } from "./js/login.js";
import { applyUiPermissions, initHome, setupShell } from "./js/home.js";
import { initPermissions } from "./js/permissions.js";
import { initQuanLyThietBi } from "./js/quan-ly-thiet-bi.js";
import { initInformation } from "./js/information.js";
import { initMyProfile } from "./js/my-profile.js";
import { initChamCong } from "./js/cham-cong.js";
import { initLichSuChamCong } from "./js/lich-su-cham-cong.js";
import { initQuanLyCaLam } from "./js/quan-ly-ca-lam.js";
import { initTongHopChotCong } from "./js/tong-hop-chot-cong.js";
import { initBangLuong } from "./js/bang-luong.js";
import { initPhieuLuongCaNhan } from "./js/phieu-luong-ca-nhan.js";
import { initQuanLyLamThemGio } from "./js/quan-ly-lam-them-gio.js";
import { initFaceKiosk } from "./js/diem-danh-nhat-ky-quet-the-phan-ca.js";
import {
  initNotifications,
  mountBell,
  stopNotificationStream,
} from "./js/notifications.js";
import { getEmployeeModeFromHash, initEmployees } from "./js/employees.js";
import {
  getContractStatusFromHash,
  initContracts,
} from "./js/contracts.js";
import { initDirectorSigning } from "./js/director-signing.js";
import {
  getOrganizationTabFromHash,
  initOrganization,
} from "./js/organization.js";
import {
  getEmployeeRequestTypeFromHash,
  initEmployeeRequests,
} from "./js/employee-requests.js";
import {
  getEmployeeRequestIdFromHash,
  initEmployeeRequestDetail,
} from "./js/employee-request-detail.js";
import {
  getApprovalStatusFromHash,
  initRequestApprovals,
} from "./js/request-approvals.js";
import "./shared/toast.js";
import { initLiquidation } from "./js/liquidation.js";
import { initContractAudit } from "./js/contract-audit.js";
import { initContractLifecycle } from "./js/contract-lifecycle.js";
import {
  getLiquidationDetailIdFromHash,
  initLiquidationDetail,
} from "./js/liquidation-detail.js";
import { initDocumentEditor } from "./js/document-editor.js";
import { initGiaiTrinhDiMuon } from "./js/giai-trinh-di-muon.js";
import { initDanhGiaNhanSu } from "./js/danh-gia-nhan-su.js";
import { initRecruitment } from "./js/recruitment.js";
import { initAssetRequests } from "./js/asset-requests.js";
import { initWorkHandovers } from "./js/work-handovers.js";
import {
  clearSession,
  getCurrentUser,
  getMe,
  getToken,
  hasPermission,
  logout,
} from "./services/auth.service.js";
import { getUiAccess } from "./utils/uiAccess.js";
import {
  clearPreviewRole,
  getEffectiveUser,
  showAccessDeniedToast,
  showFeatureUnavailableToast,
} from "./utils/rbac.js";
import { recordRouteTransition } from "./utils/returnNavigation.js";

window.__HRM_SPA__ = true;
let lastRouteHash = window.location.hash || "";

const app = document.querySelector("#app");

const transitionStyle = document.createElement("style");
transitionStyle.textContent = `
  @keyframes hrm-fade-out { from { opacity: 1; } to { opacity: 0; } }
  @keyframes hrm-fade-in { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
  .hrm-fade-out { animation: hrm-fade-out .25s ease forwards; }
  .hrm-fade-in { animation: hrm-fade-in .4s ease; }
`;
document.head.appendChild(transitionStyle);

function mountPage(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");

  if (window.__HRM_DOCUMENT_EDITOR__ && !window.__HRM_DOCUMENT_EDITOR__.isDestroyed) {
    window.__HRM_DOCUMENT_EDITOR__.destroy();
  }
  window.__HRM_DOCUMENT_EDITOR__ = null;

  document.body.className = doc.body.className;
  app.innerHTML = doc.body.innerHTML;

  app.querySelectorAll("script").forEach((oldScript) => {
    if (oldScript.src) return;

    const script = document.createElement("script");
    Array.from(oldScript.attributes).forEach((attr) => {
      script.setAttribute(attr.name, attr.value);
    });

    script.textContent = oldScript.textContent;
    oldScript.replaceWith(script);
  });
}

function showLogin() {
  mountPage(loginHtml);
  initLogin();
  const link = document.createElement("a");
  link.href = "#/face-id";
  link.className = "fixed bottom-4 left-4 z-50 rounded-xl bg-primary text-white px-4 py-2.5 text-sm shadow-lg font-semibold hover:opacity-95 transition-opacity";
  link.textContent = "Điểm danh FaceID - Không cần đăng nhập";
  app.appendChild(link);
}

function showLoginIpBlocked() {
  mountPage(loginHtml);
  const root = document.querySelector("#app");
  if (root) {
    const wrap = document.createElement("div");
    wrap.className = "fixed inset-0 z-[220] flex items-center justify-center bg-slate-900/45 px-4";
    const raw = sessionStorage.getItem("hrm_login_ip_block");
    let detail = {};
    try { detail = raw ? JSON.parse(raw) : {}; } catch { }
    const ip = detail.clientIp || "";
    wrap.innerHTML = `
      <div class="w-full max-w-[460px] rounded-xl bg-white shadow-2xl ring-1 ring-black/5 overflow-hidden">
        <div class="px-5 py-4 bg-red-50 border-b border-red-100 flex items-start gap-3">
          <span class="material-symbols-outlined text-red-600 text-[24px]">shield_lock</span>
          <div>
            <p class="text-xs font-semibold uppercase tracking-wide text-red-700">Truy cập bị chặn</p>
            <h2 class="text-lg font-bold text-slate-900 mt-1">IP không được phép sử dụng hệ thống</h2>
          </div>
        </div>
        <div class="px-5 py-4 text-sm text-slate-700 space-y-3">
          <p>${detail.message || "Địa chỉ IP hiện tại không được phép đăng nhập hoặc sử dụng hệ thống."}</p>
          ${ip ? `<div class="rounded-lg bg-slate-50 p-3 flex items-center justify-between gap-3"><span>IP hiện tại: <strong>${ip}</strong></span><button type="button" id="blockedCopyIp" class="text-[#0B57D0] font-medium">Copy IP</button></div>` : ""}
          <div class="flex justify-end"><a href="#/login" id="blockedBackLogin" class="h-10 px-4 inline-flex items-center rounded-lg bg-[#0B57D0] text-white font-medium">Về trang đăng nhập</a></div>
        </div>
      </div>`;
    root.appendChild(wrap);
    wrap.querySelector("#blockedCopyIp")?.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(ip); } catch { }
    });
  }
}

function showHome(user) {
  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  initHome(user || getCurrentUser());
}

let transitionTimer = null;

function transitionTo(render) {
  if (transitionTimer) {
    window.clearTimeout(transitionTimer);
    transitionTimer = null;
  }
  app.classList.add("hrm-fade-out");
  transitionTimer = window.setTimeout(() => {
    transitionTimer = null;
    render();
    app.classList.remove("hrm-fade-out");
    app.classList.add("hrm-fade-in");
  }, 150);
}

const clearHash = () => {
  lastRouteHash = "";
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}`,
  );
};

const denyAndRedirect = (user, message = "Bạn không có quyền truy cập phân hệ này.") => {
  showAccessDeniedToast(message);
  const access = getUiAccess(user);
  const fallbackHash = access.isSelfScope ? "#/ho-so-ca-nhan" : "#/trang-chu";
  if (window.location.hash !== fallbackHash) {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${fallbackHash}`);
  }
  if (access.isSelfScope && access.canViewOwnProfile) {
    mountPage(homeHtml);
    initMyProfile(user);
  } else {
    showHome(user);
  }
};

function showPermissions(user) {
  if (!user || !getUiAccess(user).canManageSystem) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Quản trị phân quyền.");
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initPermissions(user);
}

function showDevicesAdmin(user) {
  if (!user || !getUiAccess(user).canManageDevices) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Quản lý thiết bị & mạng.");
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initQuanLyThietBi(user);
}

function showInformation(user) {
  if (!user || !getUiAccess(user).canViewInformation) {
    clearHash();
    showLogin();
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initInformation(user);
}

function showMyProfile(user) {
  if (!user || !getUiAccess(user).canViewOwnProfile) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Hồ sơ cá nhân.");
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  initMyProfile(user);
}

function showDiemDanh(user, tab = "daily") {
  if (!user || !getUiAccess(user).canViewAttendance) {
    denyAndRedirect(user, "Phân hệ Chấm công quản trị chỉ dành cho cấp Quản lý trở lên.");
    return;
  }
  mountPage(homeHtml);
  setupShell(user);
  app.classList.add("hrm-fade-in");
  initChamCong(user, tab);
}

function showQuanLyCaLam(user) {
  if (!user || !getUiAccess(user).canManageShifts) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Phân ca làm việc.");
    return;
  }
  mountPage(homeHtml);
  setupShell(user);
  initQuanLyCaLam(user);
}

function showChotCong(user) {
  const access = getUiAccess(user);
  if (!user || (!access.canRunPayroll && !access.canViewOwnPayroll)) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Bảng công tháng.");
    return;
  }
  mountPage(homeHtml);
  setupShell(user);
  initTongHopChotCong(user);
}

function showBangLuong(user) {
  const access = getUiAccess(user);
  if (!user || !access.canViewOfficialPayroll) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Bảng lương quản trị.");
    return;
  }
  mountPage(homeHtml);
  setupShell(user);
  initBangLuong(user);
}

function showPhieuLuongCaNhan(user) {
  const access = getUiAccess(user);
  if (!user || !access.canViewOwnPayslip) {
    clearHash();
    showHome(user);
    return;
  }
  mountPage(homeHtml);
  setupShell(user);
  initPhieuLuongCaNhan(user);
}

function showQuanLyLamThemGio(user) {
  if (!user || !getUiAccess(user).canViewOwnProfile) {
    clearHash();
    showHome(user);
    return;
  }
  mountPage(homeHtml);
  setupShell(user);
  initQuanLyLamThemGio(user);
}

function showDanhGiaNhanSu(user) {
  if (!user) return;
  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initDanhGiaNhanSu(user);
}

function showLichSuChamCong(user) {
  if (!user || !getUiAccess(user).canViewOwnProfile) {
    clearHash();
    showHome(user);
    return;
  }
  mountPage(homeHtml);
  setupShell(user);
  initLichSuChamCong(user);
}

function showEmployees(user, mode = "all") {
  const access = getUiAccess(user);
  if (!user || !access.canViewEmployees) {
    denyAndRedirect(user, "Phân hệ Hồ sơ nhân sự chỉ dành cho cấp Quản lý trở lên.");
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initEmployees(user, mode);
}

function showOrganization(user, tab = "chart") {
  const access = getUiAccess(user);
  if (!user || !access.canViewOrganization) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Sơ đồ phòng ban.");
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initOrganization(user, tab);
}

function showContracts(user, status = "ALL") {
  if (!user || !getUiAccess(user).canViewContracts) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Quản lý hợp đồng.");
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initContracts(user, status);
}

function showDirectorSigning(user, tab = "contracts") {
  if (!user || !getUiAccess(user).canAccessDirectorSigning) {
    denyAndRedirect(user, "Trang Trình ký & Đề xuất chỉ dành cho Giám đốc.");
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initDirectorSigning(user, tab);
}

function showRecruitment(user, tab = "jobs") {
  if (!user || !getUiAccess(user).canManageRecruitment) {
    denyAndRedirect(user, "Bạn không có quyền truy cập phân hệ Tuyển dụng.");
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initRecruitment(user, tab);
}

function showAssetRequests(user, options = {}) {
  const hash = window.location.hash || "";
  const qIdx = hash.indexOf("?");
  const params = qIdx >= 0 ? new URLSearchParams(hash.slice(qIdx + 1)) : new URLSearchParams();
  const isReturnsDeepLink =
    options?.initialTab === "returns" ||
    params.get("tab") === "returns" ||
    Boolean(params.get("assetHandoverId"));

  if (!user || (!getUiAccess(user).canManageAssets && !(isReturnsDeepLink && Number(user.employee_id) > 0))) {
    denyAndRedirect(user, "Bạn không có quyền truy cập phân hệ Cấp phát thiết bị.");
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initAssetRequests(user, options);
}

function showWorkHandovers(user) {
  if (!user) {
    clearHash();
    showLogin();
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initWorkHandovers(user);
}

function showEmployeeRequests(user, type = "ALL") {
  if (!user || !getUiAccess(user).canAccessRequests) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Đơn từ trực tuyến.");
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initEmployeeRequests(user, type);
}

function showEmployeeRequestDetail(user, id) {
  if (!user || !getUiAccess(user).canAccessRequests) {
    denyAndRedirect(user, "Bạn không có quyền xem chi tiết đơn từ.");
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initEmployeeRequestDetail(user, id);
}

function showRequestApprovals(user, status = "ALL") {
  if (!user || !getUiAccess(user).canApproveRequests) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Trung tâm Phê duyệt.");
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initRequestApprovals(user, status);
}

function showLiquidation(user) {
  const effective = getEffectiveUser(user);
  const allowedRoles = [
    "EMPLOYEE",
    "MANAGER",
    "HR_ADMIN",
    "OFFICE_ADMIN",
    "SUPER_ADMIN",
    "DIRECTOR",
  ];
  if (!effective || !allowedRoles.includes(effective.role_id)) {
    denyAndRedirect(user, "Bạn không có quyền truy cập Đề xuất thanh lý hợp đồng.");
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initLiquidation(user);
}

function showLiquidationDetail(user, id) {
  if (!user) {
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initLiquidationDetail(user, id);
}

function showContractAudit(user) {
  const role = String(user?.role_id || "").trim().toUpperCase();
  const scope = String(user?.data_scope || "").trim().toUpperCase();
  const allowed =
    Boolean(user) &&
    ["HR_ADMIN", "DIRECTOR", "SUPER_ADMIN"].includes(role) &&
    (scope === "ALL" || !scope);
  if (!allowed) {
    denyAndRedirect(
      user,
      "Chỉ HR, Admin hoặc Giám đốc mới có quyền truy cập Rà soát hợp đồng (AI).",
    );
    return;
  }
  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  void initContractAudit(user);
}

function showContractLifecycle(user, tab = "appendices") {
  if (!user) {
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initContractLifecycle(user, tab);
}

function showDocumentEditor(user, inRequestFlow = false) {
  if (!user || !getUiAccess(user).canUseDocumentEditor) {
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initDocumentEditor(user, { requestFlow: inRequestFlow });
  window.scrollTo(0, 0);
  app?.scrollTo?.(0, 0);
}

function showGiaiTrinhDiMuon(user) {
  if (!user || !getUiAccess(user).canUseLateExplanation) {
    clearHash();
    showHome(user);
    return;
  }
  mountPage(homeHtml);
  setupShell(user);
  initGiaiTrinhDiMuon(user);
}

function renderRouteView(rawUser) {
  const user = getEffectiveUser(rawUser);
  const hash = window.location.hash;
  const detailId = getEmployeeRequestIdFromHash(hash);
  const liquidationDetailId = getLiquidationDetailIdFromHash(hash);

  if (detailId) {
    showEmployeeRequestDetail(user, detailId);
    return;
  }

  if (liquidationDetailId) {
    showLiquidationDetail(user, liquidationDetailId);
    return;
  }

  if (hash === "#/soan-van-ban") {
    try {
      const raw = sessionStorage.getItem("hrm.documentEditor.requestContext");
      if (raw) {
        const context = JSON.parse(raw);
        if (context?.return_hash && context.return_hash !== hash) {
          sessionStorage.setItem(
            context.return_key || "hrm.employeeRequest.reopenForm",
            "1",
          );
          sessionStorage.removeItem("hrm.documentEditor.requestContext");
          window.location.hash = context.return_hash;
          return;
        }
      }
    } catch (error) {
      sessionStorage.removeItem("hrm.documentEditor.requestContext");
    }
  }

  if (hash === "#/soan-van-ban" || hash === "#/soan-van-ban/don-tu") {
    showDocumentEditor(user, hash === "#/soan-van-ban/don-tu");
  } else if (hash === "#/giai-trinh-di-muon") {
    showGiaiTrinhDiMuon(user);
  } else if (hash === "#/danh-gia" || hash.startsWith("#/danh-gia/")) {
    showDanhGiaNhanSu(user);
  } else if (hash === "#/face-id") {
    initFaceKiosk();
  } else if (hash === "#/phan-quyen") {
    showPermissions(user);
  } else if (hash === "#/quan-ly-thiet-bi") {
    showDevicesAdmin(user);
  } else if (
    hash === "#/so-do-phong-ban" ||
    hash.startsWith("#/so-do-phong-ban/")
  ) {
    showOrganization(user, getOrganizationTabFromHash(hash));
  } else if (
    hash === "#/trinh-ky-giam-doc" ||
    hash.startsWith("#/trinh-ky-giam-doc/") ||
    hash.startsWith("#/trinh-ky-giam-doc?")
  ) {
    const queryStr = hash.split("?")[1] || "";
    const tabParam = new URLSearchParams(queryStr).get("tab") || "contracts";
    showDirectorSigning(user, tabParam);
  } else if (
    hash === "#/hop-dong" ||
    hash.startsWith("#/hop-dong/") ||
    hash.startsWith("#/hop-dong?")
  ) {
    showContracts(user, getContractStatusFromHash(hash));
  } else if (hash === "#/tuyen-dung" || hash.startsWith("#/tuyen-dung/")) {
    const tabMap = {
      "#/tuyen-dung/ung-vien": "candidates",
      "#/tuyen-dung/offer": "offers",
      "#/tuyen-dung/trung-tuyen": "shortlisted",
    };
    showRecruitment(user, tabMap[hash] || "jobs");
  } else if (
    hash === "#/ban-giao-cong-viec" ||
    hash.startsWith("#/ban-giao-cong-viec?")
  ) {
    showWorkHandovers(user);
  } else if (
    hash === "#/cap-phat-thiet-bi" ||
    hash.startsWith("#/cap-phat-thiet-bi/") ||
    hash.startsWith("#/cap-phat-thiet-bi?")
  ) {
    showAssetRequests(user);
  } else if (hash === "#/duyet-don" || hash.startsWith("#/duyet-don/")) {
    showRequestApprovals(user, getApprovalStatusFromHash(hash));
  } else if (
    hash === "#/thanh-ly-hop-dong" ||
    hash.startsWith("#/thanh-ly-hop-dong?")
  ) {
    showLiquidation(user);
  } else if (
    hash === "#/contract-audit" ||
    hash.startsWith("#/contract-audit?")
  ) {
    showContractAudit(user);
  } else if (
    hash === "#/phu-luc-hop-dong" ||
    hash.startsWith("#/phu-luc-hop-dong?")
  ) {
    showContractLifecycle(user, "appendices");
  } else if (
    hash === "#/cham-dut-hop-dong" ||
    hash.startsWith("#/cham-dut-hop-dong?")
  ) {
    if (hash.includes("workHandoverId=")) {
      showWorkHandovers(user);
    } else {
      showContractLifecycle(user, "terminations");
    }
  } else if (hash === "#/hr-don-tu" || hash.startsWith("#/hr-don-tu/")) {
    const approvalHash = hash.replace("#/hr-don-tu", "#/duyet-don");
    showRequestApprovals(user, getApprovalStatusFromHash(approvalHash));
  } else if (
    hash === "#/giam-doc-don-tu" ||
    hash.startsWith("#/giam-doc-don-tu/")
  ) {
    const approvalHash = hash.replace("#/giam-doc-don-tu", "#/duyet-don");
    showRequestApprovals(user, getApprovalStatusFromHash(approvalHash));
  } else if (hash === "#/don-tu/tam-nghi") {
    window.location.hash = "#/don-tu";
    return;
  } else if (
    hash === "#/don-tu" ||
    hash === "#/don-tu/nghi-viec"
  ) {
    showEmployeeRequests(user, getEmployeeRequestTypeFromHash(hash));
  } else if (hash === "#/nhan-vien" || hash.startsWith("#/nhan-vien/")) {
    showEmployees(user, getEmployeeModeFromHash(hash));
  } else if (hash === "#/thong-tin-noi-bo") {
    showInformation(user);
  } else if (
    hash === "#/ho-so-ca-nhan" ||
    hash.startsWith("#/ho-so-ca-nhan?")
  ) {
    if (hash.includes("tab=handover")) {
      if (hash.includes("assetHandoverId=")) {
        showAssetRequests(user, { initialTab: "returns" });
      } else {
        showWorkHandovers(user);
      }
    } else {
      showMyProfile(user);
    }
  } else if (hash === "#/diem-danh") {
    showDiemDanh(user);
  } else if (hash === "#/quan-ly-ca-lam") {
    showQuanLyCaLam(user);
  } else if (hash === "#/chot-cong") {
    showChotCong(user);
  } else if (hash === "#/bang-luong") {
    showBangLuong(user);
  } else if (hash === "#/phieu-luong" || hash.startsWith("#/phieu-luong?")) {
    showPhieuLuongCaNhan(user);
  } else if (hash === "#/lam-them-gio") {
    showQuanLyLamThemGio(user);
  } else if (hash === "#/lich-su-cham-cong") {
    showLichSuChamCong(user);
  } else if (hash === "#/cham-cong" || hash === "#/cham-cong/thang") {
    showDiemDanh(user, "monthly");
  } else if (hash === "#/trang-chu" || hash === "#/dang-nhap") {
    showHome(user);
  } else if (!hash || hash === "#") {
    if (getUiAccess(user).isSelfScope) showMyProfile(user);
    else showHome(user);
  } else {
    showFeatureUnavailableToast();
    const fallbackHash = getUiAccess(user).isSelfScope ? "#/ho-so-ca-nhan" : "#/trang-chu";
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}${fallbackHash}`,
    );
    if (getUiAccess(user).isSelfScope && getUiAccess(user).canViewOwnProfile) {
      showMyProfile(user);
    } else {
      showHome(user);
    }
  }
}

function renderRoute(user) {
  transitionTo(() => {
    renderRouteView(user);
    mountBell();
  });
}

document.addEventListener("click", (event) => {
  const card = event.target.closest(".action-card");

  if (card && !event.target.closest("button")) {
    const title = card.getAttribute("data-title") || "";
    const cardRoutes = {
      "Cổng thông tin cá nhân": "#/ho-so-ca-nhan",
      "Hồ sơ cá nhân & JD": "#/ho-so-ca-nhan",
      "Dữ liệu máy chấm công": "#/diem-danh",
      "Bảng chấm công tháng": "#/cham-cong/thang",
      "Bảng tính lương tháng": "#/bang-luong",
      "Phiếu lương (Payslip)": "#/phieu-luong",
      "Lương của tôi": "#/phieu-luong",
      "Quản lý ca làm việc": "#/quan-ly-ca-lam",
      "Phân ca làm việc": "#/quan-ly-ca-lam",
      "Làm thêm giờ (OT)": "#/lam-them-gio",
      "Xin tăng ca (OT)": "#/lam-them-gio",
      "Lịch sử chấm công": "#/lich-su-cham-cong",
      "Tất cả nhân viên": "#/nhan-vien",
      "Nhân viên đang làm": "#/nhan-vien/dang-lam",
      "Nhân viên đã nghỉ": "#/nhan-vien/da-nghi",
      "Hợp đồng lao động": "#/hop-dong",
      "Yêu cầu tuyển dụng": "#/tuyen-dung",
      "Kho ứng viên (CV)": "#/tuyen-dung/ung-vien",
      "Lịch phỏng vấn & Đánh giá": "#/tuyen-dung/ung-vien",
      "Tiếp nhận Onboarding": "#/tuyen-dung/trung-tuyen",
      "Danh mục trang thiết bị": "#/cap-phat-thiet-bi",
      "Cấp phát & Bàn giao": "#/cap-phat-thiet-bi",
      "Tạo đơn từ trực tuyến": "#/don-tu",
      "Đề xuất thanh lý hợp đồng": "#/thanh-ly-hop-dong",
      "Trung tâm Phê duyệt": "#/duyet-don",
      "Đơn chờ HR xử lý": "#/hr-don-tu",
      "Đơn chờ Giám đốc duyệt": "#/giam-doc-don-tu",
      "Soạn văn bản A4": "#/soan-van-ban",
      "Sơ đồ phòng ban": "#/so-do-phong-ban",
      "Bản tin & Nội quy công ty": "#/thong-tin-noi-bo",
      "Giải trình đi muộn/về sớm": "#/giai-trinh-di-muon",
      "Thiết lập mục tiêu KPI": "#/danh-gia",
      "Đánh giá năng lực 360": "#/danh-gia",
      "Ma trận nhân tài 9-Box": "#/danh-gia",
      "Đánh giá HĐ thử việc": "#/danh-gia",
    };

    let cardRoute = cardRoutes[title];
    if (
      (title === "Bảng tính lương tháng" || title === "Phiếu lương (Payslip)") &&
      getUiAccess(getCurrentUser()).canViewOfficialPayroll
    ) {
      cardRoute = "#/bang-luong";
    }

    if (cardRoute) {
      event.preventDefault();
      window.location.hash = cardRoute;
      return;
    }

    if (title !== "Chữ ký của tôi") {
      event.preventDefault();
      event.stopPropagation();
      showFeatureUnavailableToast(title);
      return;
    }
  }

  const link = event.target.closest("aside nav a[data-path]");
  if (!link) return;

  event.preventDefault();

  if (link.dataset.unimplemented === "1") {
    event.stopPropagation();
    showFeatureUnavailableToast(
      link.dataset.featureName || link.getAttribute("aria-label") || "",
    );
    return;
  }

  const directHref = link.getAttribute("data-href");
  if (directHref && directHref.startsWith("#/")) {
    window.location.hash = directHref;
    return;
  }

  const path = link.getAttribute("data-path");

  if (path === "nhan-su") {
    const user = getCurrentUser();
    window.location.hash =
      user?.data_scope === "SELF" ? "#/ho-so-ca-nhan" : "#/nhan-vien";
    return;
  }

  if (path === "phan-quyen") {
    window.location.hash = "#/phan-quyen";
    return;
  }

  if (path === "quan-ly-thiet-bi") {
    window.location.hash = "#/quan-ly-thiet-bi";
    return;
  }

  if (path === "lam-them-gio-ot-phu-troi") {
    window.location.hash = "#/lam-them-gio";
    return;
  }

  if (path === "thong-tin-noi-bo") {
    window.location.hash = "#/thong-tin-noi-bo";
    return;
  }

  if (path === "tien-luong") {
    const current = getCurrentUser();
    window.location.hash = getUiAccess(current).canViewOfficialPayroll
      ? "#/bang-luong"
      : "#/phieu-luong";
    return;
  }

  if (path === "cham-cong") {
    window.location.hash = "#/cham-cong";
    return;
  }

  if (path === "menu-launcher") {
    window.location.hash = "#/trang-chu";
  }
});

const isHardAuthFailure = (error) => {
  const status = error?.response?.status;
  if (status === 401) return true;
  if (status === 403 && error?.response?.data?.code === "LOGIN_IP_NOT_ALLOWED") {
    return true;
  }
  return false;
};

const cleanupStaleRouteModals = () => {
  [
    "contractRenewalModal",
    "crDirectorSignModal",
    "crDraftReviewModal",
    "crRenewalHistoryModal",
    "hrmSalaryDetailDrawer",
    "hrmPayrollBreakdownModal",
    "hrmDeviceBlocked",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.id === "contractRenewalModal") {
      el.classList.add("hidden");
      el.classList.remove("flex");
    } else {
      el.remove();
    }
  });
  document.body.classList.remove("overflow-hidden");
};

window.addEventListener("hashchange", async () => {
  cleanupStaleRouteModals();
  const nextHash = window.location.hash || "";
  recordRouteTransition(lastRouteHash, nextHash);
  lastRouteHash = nextHash;

  if (window.location.hash === "#/face-id") {
    transitionTo(() => initFaceKiosk());
    return;
  }
  if (window.location.hash === "#/login") {
    transitionTo(() => showLogin());
    return;
  }
  if (window.location.hash === "#/login-ip-blocked") {
    transitionTo(() => showLoginIpBlocked());
    return;
  }

  if (!getToken()) {
    clearSession();
    showLogin();
    return;
  }

  const cachedUser = getCurrentUser();
  if (cachedUser) {
    renderRoute(cachedUser);
    getMe()
      .then((freshUser) => {
        if (freshUser) applyUiPermissions(freshUser);
      })
      .catch((error) => {
        if (isHardAuthFailure(error)) {
          clearSession();
          showLogin();
        }
      });
    return;
  }

  try {
    const user = await getMe();
    renderRoute(user);
  } catch (error) {
    if (isHardAuthFailure(error) || !getCurrentUser()) {
      clearSession();
      showLogin();
    }
  }
});

window.addEventListener("hrm:login-success", (event) => {
  if (window.location.hash) {
    clearHash();
  }

  transitionTo(() => {
    renderRouteView(event.detail);
    mountBell();
    initNotifications(event.detail);
  });
});

window.addEventListener("hrm:session-expired", () => {
  clearPreviewRole();
  stopNotificationStream();
  clearHash();
  transitionTo(() => {
    showLogin();
  });
});

window.addEventListener("hrm:user-updated", (event) => {
  applyUiPermissions(event.detail || getCurrentUser());
});

window.addEventListener("hrm:preview-changed", () => {
  const current = getCurrentUser();
  if (!current) return;
  renderRoute(current);
});

window.addEventListener("hrm:rbac-realtime-updated", (event) => {
  const freshUser = event.detail?.user || getCurrentUser();
  if (!freshUser) return;
  renderRoute(freshUser);
});

const syncUiFromServer = async () => {
  if (!getToken()) return;

  try {
    applyUiPermissions(await getMe());
  } catch (error) {
    if (isHardAuthFailure(error)) {
      clearSession();
      showLogin();
    }
  }
};

window.addEventListener("focus", syncUiFromServer);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) syncUiFromServer();
});

const showLogoutConfirm = (onConfirm) => {
  document.getElementById("hrmLogoutConfirm")?.remove();

  const overlay = document.createElement("div");
  overlay.id = "hrmLogoutConfirm";
  overlay.className =
    "fixed inset-0 z-[200] flex items-center justify-center bg-black/40";
  overlay.innerHTML = `
    <div class="bg-surface-container-lowest rounded-lg shadow-xl w-[320px] p-space-lg flex flex-col gap-space-md">
      <div class="flex items-center gap-space-sm">
        <span class="w-9 h-9 rounded bg-error-container text-on-error-container flex items-center justify-center shrink-0">
          <span class="material-symbols-outlined text-[20px]">logout</span>
        </span>
        <div>
          <p class="font-headline-sm text-headline-sm font-bold text-on-surface">Đăng xuất</p>
          <p class="font-body-sm text-body-sm text-on-surface-variant">Bạn có chắc chắn muốn đăng xuất?</p>
        </div>
      </div>
      <div class="flex justify-end gap-space-xs">
        <button type="button" data-logout-cancel class="h-9 px-space-md rounded text-on-surface-variant hover:bg-surface-container-high font-label-lg text-label-lg transition-colors">Hủy</button>
        <button type="button" data-logout-confirm class="h-9 px-space-md rounded bg-error text-on-error hover:opacity-90 font-label-lg text-label-lg transition-opacity">Đăng xuất</button>
      </div>
    </div>
  `;

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target.closest("[data-logout-cancel]")) {
      overlay.remove();
      return;
    }

    if (event.target.closest("[data-logout-confirm]")) {
      overlay.remove();
      onConfirm();
    }
  });

  document.body.appendChild(overlay);
};

window.addEventListener("hrm:logout-request", () => {
  showLogoutConfirm(() => {
    clearPreviewRole();
    stopNotificationStream();
    clearHash();
    transitionTo(() => {
      logout();
    });
  });
});

window.addEventListener("hrm:login-ip-blocked", () => {
  window.location.hash = "#/login-ip-blocked";
});

async function bootstrap() {
  lastRouteHash = window.location.hash || "";
  if (window.location.hash === "#/face-id") {
    initFaceKiosk();
    app.classList.add("hrm-fade-in");
    return;
  }
  if (window.location.hash === "#/login-ip-blocked") {
    showLoginIpBlocked();
    app.classList.add("hrm-fade-in");
    return;
  }
  if (!getToken()) {
    showLogin();
    return;
  }

  try {
    const user = await getMe();
    initNotifications(user);
    renderRoute(user);
  } catch (error) {
    const cachedUser = getCurrentUser();
    if (!isHardAuthFailure(error) && cachedUser) {
      initNotifications(cachedUser);
      renderRoute(cachedUser);
      return;
    }
    clearSession();
    showLogin();
  }
}

bootstrap();
