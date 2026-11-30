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
import { initQuanLyLamThemGio } from "./js/quan-ly-lam-them-gio.js";
import { initFaceKiosk } from "./js/diem-danh-nhat-ky-quet-the-phan-ca.js";
import { initNotifications, mountBell } from "./js/notifications.js";
import { getEmployeeModeFromHash, initEmployees } from "./js/employees.js";
import {
  getContractStatusFromHash,
  initContracts,
} from "./js/contracts.js";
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
import { initLiquidation } from "./js/liquidation.js";
import {
  getLiquidationDetailIdFromHash,
  initLiquidationDetail,
} from "./js/liquidation-detail.js";
import { initDocumentEditor } from "./js/document-editor.js";
import { initGiaiTrinhDiMuon } from "./js/giai-trinh-di-muon.js";
import {
  clearSession,
  getCurrentUser,
  getMe,
  getToken,
  hasPermission,
  logout,
} from "./services/auth.service.js";
import { getUiAccess } from "./utils/uiAccess.js";

window.__HRM_SPA__ = true;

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
  link.className = "fixed bottom-6 right-6 z-50 rounded-xl bg-primary text-white px-5 py-3 shadow-lg font-semibold";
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
    try { detail = raw ? JSON.parse(raw) : {}; } catch {}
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
      try { await navigator.clipboard.writeText(ip); } catch {}
    });
  }
}

function showHome(user) {
  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  initHome(user || getCurrentUser());
}

function transitionTo(render) {
  app.classList.add("hrm-fade-out");
  window.setTimeout(() => {
    render();
    app.classList.remove("hrm-fade-out");
    app.classList.add("hrm-fade-in");
  }, 250);
}

const clearHash = () => {
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}`,
  );
};

function showPermissions(user) {
  if (!user || !getUiAccess(user).canManageSystem) {
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initPermissions(user);
}

function showDevicesAdmin(user) {
  if (!user || !getUiAccess(user).canManageDevices) {
    clearHash();
    showHome(user);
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
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  initMyProfile(user);
}

function showDiemDanh(user, tab = "daily") {
  if (!user || !getUiAccess(user).canViewAttendance) {
    clearHash();
    showHome(user);
    return;
  }
  mountPage(homeHtml);
  setupShell(user);
  app.classList.add("hrm-fade-in");
  initChamCong(user, tab);
}

function showQuanLyCaLam(user) {
  if (!user || !getUiAccess(user).canManageShifts) {
    clearHash();
    showHome(user);
    return;
  }
  mountPage(homeHtml);
  setupShell(user);
  initQuanLyCaLam(user);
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
  if (!user || !hasPermission("HR.PROFILE_VIEW", user)) {
    clearHash();
    showHome(user);
    return;
  }

  if (getUiAccess(user).isSelfScope) {
    window.location.hash = "#/ho-so-ca-nhan";
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initEmployees(user, mode);
}

function showOrganization(user, tab = "chart") {
  if (!user || !hasPermission("HR.PROFILE_VIEW", user)) {
    clearHash();
    showHome(user);
    return;
  }

  if (getUiAccess(user).isSelfScope) {
    window.location.hash = "#/ho-so-ca-nhan";
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initOrganization(user, tab);
}

function showContracts(user, status = "ALL") {
  if (!user || !getUiAccess(user).canViewContracts) {
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  app.classList.add("hrm-fade-in");
  setupShell(user);
  initContracts(user, status);
}

function showEmployeeRequests(user, type = "ALL") {
  if (!user || !getUiAccess(user).canAccessRequests) {
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initEmployeeRequests(user, type);
}

function showEmployeeRequestDetail(user, id) {
  if (!user || !getUiAccess(user).canAccessRequests) {
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initEmployeeRequestDetail(user, id);
}

function showRequestApprovals(user, status = "ALL") {
  if (!user || !getUiAccess(user).canApproveRequests) {
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initRequestApprovals(user, status);
}

function showLiquidation(user) {
  const allowedRoles = ["MANAGER", "HR_ADMIN", "SUPER_ADMIN", "DIRECTOR"];
  if (!user || !allowedRoles.includes(user.role_id)) {
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initLiquidation(user);
}

function showLiquidationDetail(user, id) {
  const allowedRoles = ["MANAGER", "HR_ADMIN", "SUPER_ADMIN", "DIRECTOR"];
  if (!user || !allowedRoles.includes(user.role_id)) {
    clearHash();
    showHome(user);
    return;
  }

  mountPage(homeHtml);
  setupShell(user);
  initLiquidationDetail(user, id);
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

function renderRouteView(user) {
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
  } else if (hash === "#/hop-dong" || hash.startsWith("#/hop-dong/")) {
    showContracts(user, getContractStatusFromHash(hash));
  } else if (hash === "#/duyet-don" || hash.startsWith("#/duyet-don/")) {
    showRequestApprovals(user, getApprovalStatusFromHash(hash));
  } else if (hash === "#/thanh-ly-hop-dong") {
    showLiquidation(user);
  } else if (hash === "#/hr-don-tu" || hash.startsWith("#/hr-don-tu/")) {
    const approvalHash = hash.replace("#/hr-don-tu", "#/duyet-don");
    showRequestApprovals(user, getApprovalStatusFromHash(approvalHash));
  } else if (
    hash === "#/giam-doc-don-tu" ||
    hash.startsWith("#/giam-doc-don-tu/")
  ) {
    const approvalHash = hash.replace("#/giam-doc-don-tu", "#/duyet-don");
    showRequestApprovals(user, getApprovalStatusFromHash(approvalHash));
  } else if (
    hash === "#/don-tu" ||
    hash === "#/don-tu/nghi-viec" ||
    hash === "#/don-tu/tam-nghi"
  ) {
    showEmployeeRequests(user, getEmployeeRequestTypeFromHash(hash));
  } else if (hash === "#/nhan-vien" || hash.startsWith("#/nhan-vien/")) {
    showEmployees(user, getEmployeeModeFromHash(hash));
  } else if (hash === "#/thong-tin-noi-bo") {
    showInformation(user);
  } else if (hash === "#/ho-so-ca-nhan") {
    showMyProfile(user);
  } else if (hash === "#/diem-danh") {
    showDiemDanh(user);
  } else if (hash === "#/quan-ly-ca-lam") {
    showQuanLyCaLam(user);
  } else if (hash === "#/lam-them-gio") {
    showQuanLyLamThemGio(user);
  } else if (hash === "#/lich-su-cham-cong") {
    showLichSuChamCong(user);
  } else if (hash === "#/cham-cong" || hash === "#/cham-cong/thang") {
    showDiemDanh(user, "monthly");
  } else if (hash === "#/trang-chu") {
    showHome(user);
  } else if (!hash && getUiAccess(user).isSelfScope) {
    showMyProfile(user);
  } else {
    showHome(user);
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
      "Quản lý ca làm việc": "#/quan-ly-ca-lam",
      "Phân ca làm việc": "#/quan-ly-ca-lam",
      "Làm thêm giờ (OT)": "#/lam-them-gio",
      "Lịch sử chấm công": "#/lich-su-cham-cong",
      "Tất cả nhân viên": "#/nhan-vien",
      "Nhân viên đang làm": "#/nhan-vien/dang-lam",
      "Nhân viên đã nghỉ": "#/nhan-vien/da-nghi",
      "Hợp đồng lao động": "#/hop-dong",
      "Tạo đơn từ trực tuyến": "#/don-tu",
      "Đề xuất thanh lý hợp đồng": "#/thanh-ly-hop-dong",
      "Trung tâm Phê duyệt": "#/duyet-don",
      "Đơn chờ HR xử lý": "#/hr-don-tu",
      "Đơn chờ Giám đốc duyệt": "#/giam-doc-don-tu",
      "Soạn văn bản A4": "#/soan-van-ban",
      "Sơ đồ phòng ban": "#/so-do-phong-ban",
      "Bản tin & Nội quy công ty": "#/thong-tin-noi-bo",
      "Giải trình đi muộn/về sớm": "#/giai-trinh-di-muon",
    };

    const cardRoute = cardRoutes[title];

    if (cardRoute) {
      event.preventDefault();
      window.location.hash = cardRoute;
      return;
    }
  }

  const link = event.target.closest("aside nav a[data-path]");
  if (!link) return;

  event.preventDefault();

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

  if (path === "cham-cong") {
    window.location.hash = "#/cham-cong";
    return;
  }

  if (path === "menu-launcher") {
    window.location.hash = "#/trang-chu";
  }
});

window.addEventListener("hashchange", async () => {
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

  try {
    const user = await getMe();
    renderRoute(user);
  } catch {
    clearSession();
    showLogin();
  }
});

window.addEventListener("hrm:login-success", (event) => {
  if (window.location.hash) {
    clearHash();
  }

  transitionTo(() => {
    showHome(event.detail);
    mountBell();
    initNotifications(event.detail);
  });
});

window.addEventListener("hrm:user-updated", (event) => {
  applyUiPermissions(event.detail || getCurrentUser());
});

const syncUiFromServer = async () => {
  if (!getToken()) return;

  try {
    applyUiPermissions(await getMe());
  } catch {
    clearSession();
    showLogin();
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
  } catch {
    clearSession();
    showLogin();
  }
}

bootstrap();
