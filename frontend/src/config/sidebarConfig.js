import { canAccess, getEffectiveUser, hasMinScope } from "../utils/rbac.js";

/**
 * Flattened ESS (Module 11) Sidebar items for users with data_scope === 'SELF'.
 * Gives 1-click access to personal tools while hiding all M01-M10 admin modules.
 */
export const ESS_FLAT_SIDEBAR_ITEMS = [
  {
    id: "menu-launcher",
    label: "Trang chủ",
    icon: "home",
    href: "#/trang-chu",
    match: ["", "#/trang-chu"],
  },
  {
    id: "ess-profile",
    label: "Hồ sơ cá nhân",
    icon: "badge",
    href: "#/ho-so-ca-nhan",
    allowWithEmployeeId: true,
    anyPermissions: ["ESS.PROFILE_VIEW", "ESS.SELF_PROFILE"],
    match: ["#/ho-so-ca-nhan"],
  },
  {
    id: "ess-faceid",
    label: "Chấm công FaceID",
    icon: "face",
    href: "#/face-id",
    anyPermissions: ["ESS.CHECKIN_FACEID", "ESS.SELF_PROFILE"],
    match: ["#/face-id"],
  },
  {
    id: "ess-attendance",
    label: "Lịch sử chấm công",
    icon: "calendar_month",
    href: "#/lich-su-cham-cong",
    anyPermissions: ["ESS.ATTENDANCE_VIEW", "ESS.SELF_PROFILE"],
    match: ["#/lich-su-cham-cong"],
  },
  {
    id: "ess-late-explain",
    label: "Giải trình đi muộn",
    icon: "edit_calendar",
    href: "#/giai-trinh-di-muon",
    anyPermissions: [
      "ESS.LATE_EXPLAIN_CREATE",
      "ATT.LATE_EXPLAIN_SELF",
      "ESS.SELF_PROFILE",
    ],
    match: ["#/giai-trinh-di-muon"],
  },
  {
    id: "ess-overtime",
    label: "Đăng ký tăng ca (OT)",
    icon: "more_time",
    href: "#/lam-them-gio",
    anyPermissions: ["ESS.SELF_PROFILE", "ESS.PROFILE_VIEW"],
    match: ["#/lam-them-gio"],
  },
  {
    id: "ess-requests",
    label: "Đơn từ trực tuyến",
    icon: "note_add",
    href: "#/don-tu",
    anyPermissions: ["ESS.LEAVE_CREATE", "ESS.SELF_PROFILE"],
    match: ["#/don-tu"],
  },
  {
    id: "ess-liquidation",
    label: "Bàn giao & Thanh lý HĐ",
    icon: "assignment_return",
    href: "#/thanh-ly-hop-dong",
    anyPermissions: ["ESS.SELF_PROFILE"],
    match: ["#/thanh-ly-hop-dong", "#/chi-tiet-thanh-ly"],
  },
  {
    id: "ess-work-handover",
    label: "Bàn giao công việc",
    icon: "assignment_turned_in",
    href: "#/ban-giao-cong-viec",
    allowWithEmployeeId: true,
    anyPermissions: ["ESS.SELF_PROFILE", "ESS.PROFILE_VIEW"],
    match: ["#/ban-giao-cong-viec"],
  },
  {
    id: "ess-payslip",
    label: "Phiếu lương & Lịch sử",
    icon: "payments",
    href: "#/phieu-luong",
    anyPermissions: [
      "ESS.PAYSLIP_VIEW",
      "PAY.VIEW_OWN_PAYSLIP",
      "ESS.SELF_PROFILE",
    ],
    match: ["#/phieu-luong"],
  },
  {
    id: "ess-evaluation",
    label: "Đánh giá cá nhân & 360°",
    icon: "rate_review",
    href: "#/danh-gia",
    anyPermissions: ["EVAL.SELF_ASSESS", "ESS.SELF_PROFILE"],
    match: ["#/danh-gia"],
  },
  {
    id: "thong-tin-noi-bo",
    label: "Bản tin & Nội quy",
    icon: "campaign",
    href: "#/thong-tin-noi-bo",
    match: ["#/thong-tin-noi-bo"],
  },
];

/**
 * Group 1 (Personal) for users with DEPARTMENT / ALL scope.
 */
export const ESS_COMPACT_GROUP_ITEMS = [
  {
    id: "menu-launcher",
    label: "Trang chủ",
    icon: "home",
    href: "#/trang-chu",
    match: ["", "#/trang-chu"],
  },
  {
    id: "ess-portal",
    label: "Không gian cá nhân (ESS)",
    icon: "person",
    href: "#/ho-so-ca-nhan",
    allowWithEmployeeId: true,
    anyPermissions: ["ESS.PROFILE_VIEW", "ESS.SELF_PROFILE"],
    match: ["#/ho-so-ca-nhan", "#/lich-su-cham-cong", "#/phieu-luong"],
  },
];

/**
 * Group 2 (Management Modules 1-10, 12, System) for DEPARTMENT / ALL scope.
 * Strictly gated by BOTH permissions AND minScope.
 */
export const ADMIN_SIDEBAR_ITEMS = [
  {
    id: "trinh-ky-giam-doc",
    label: "Trình ký & Đề xuất Giám đốc",
    icon: "draw",
    href: "#/trinh-ky-giam-doc",
    allowedRoles: ["DIRECTOR", "SUPER_ADMIN"],
    minScope: "ALL",
    match: ["#/trinh-ky-giam-doc"],
  },
  {
    id: "nhan-su",
    label: "Hồ sơ nhân sự",
    icon: "group",
    href: "#/nhan-vien",
    requiredPermission: "HR.PROFILE_VIEW",
    minScope: "DEPARTMENT",
    match: ["#/nhan-vien", "#/so-do-phong-ban", "#/hop-dong"],
  },
  {
    id: "cham-cong",
    label: "Chấm công & Phân ca",
    icon: "fact_check",
    href: "#/cham-cong",
    anyPermissions: ["ATT.VIEW", "ATT.SHIFT_OT_MANAGE"],
    minScope: "DEPARTMENT",
    match: ["#/cham-cong", "#/diem-danh", "#/quan-ly-ca-lam", "#/giai-trinh-di-muon"],
  },
  {
    id: "nghi-phep",
    label: "Duyệt đơn & Nghỉ phép",
    icon: "beach_access",
    href: "#/duyet-don",
    anyPermissions: ["LEAVE.APPROVE", "LEAVE.QUOTA_MANAGE", "LEAVE.VIEW_REQUEST"],
    minScope: "DEPARTMENT",
    match: ["#/duyet-don", "#/hr-don-tu", "#/giam-doc-don-tu"],
  },
  {
    id: "phu-luc-thanh-ly",
    label: "Phụ lục & Thanh lý HĐ",
    icon: "post_add",
    href: "#/phu-luc-hop-dong",
    allowedRoles: ["MANAGER", "HR_ADMIN", "DIRECTOR", "SUPER_ADMIN"],
    minScope: "DEPARTMENT",
    match: ["#/phu-luc-hop-dong", "#/cham-dut-hop-dong"],
  },
  {
    id: "contract-audit",
    label: "Rà soát hợp đồng (AI)",
    icon: "gavel",
    href: "#/contract-audit",
    allowedRoles: ["HR_ADMIN", "DIRECTOR", "SUPER_ADMIN"],
    minScope: "ALL",
    match: ["#/contract-audit"],
  },
  {
    id: "ban-giao-cong-viec",
    label: "Bàn giao công việc",
    icon: "assignment_turned_in",
    href: "#/ban-giao-cong-viec",
    allowedRoles: ["MANAGER", "HR_ADMIN", "DIRECTOR", "SUPER_ADMIN"],
    minScope: "DEPARTMENT",
    match: ["#/ban-giao-cong-viec"],
  },
  {
    id: "thanh-ly",
    label: "Thanh lý & Kiểm tra bàn giao",
    icon: "assignment_return",
    href: "#/thanh-ly-hop-dong",
    allowedRoles: ["MANAGER", "HR_ADMIN", "OFFICE_ADMIN", "DIRECTOR", "SUPER_ADMIN"],
    minScope: "DEPARTMENT",
    match: ["#/thanh-ly-hop-dong", "#/chi-tiet-thanh-ly"],
  },
  {
    id: "tien-luong",
    label: "Tiền lương & Chốt công",
    icon: "payments",
    href: "#/bang-luong",
    anyPermissions: ["PAY.RUN_PAYROLL", "PAY.VIEW_PAYROLL"],
    minScope: "ALL",
    match: ["#/bang-luong", "#/chot-cong"],
  },
  {
    id: "bao-hiem",
    label: "Bảo hiểm & Chế độ",
    icon: "shield",
    href: "#",
    implemented: false,
    anyPermissions: ["INS.BHXH_MANAGE", "INS.MATERNITY_ACCIDENT"],
    minScope: "ALL",
    match: [],
  },
  {
    id: "khen-thuong",
    label: "Thưởng P3 & Khen thưởng",
    icon: "military_tech",
    href: "#",
    implemented: false,
    anyPermissions: ["HR.REWARD_DISCIPLINE", "P3.VIEW", "P3.CALCULATE_APPROVE"],
    minScope: "DEPARTMENT",
    match: [],
  },
  {
    id: "tuyen-dung",
    label: "Tuyển dụng",
    icon: "person_search",
    href: "#/tuyen-dung",
    allowedRoles: ["HR_ADMIN", "SUPER_ADMIN", "DIRECTOR", "MANAGER"],
    minScope: "DEPARTMENT",
    match: ["#/tuyen-dung"],
  },
  {
    id: "dao-tao",
    label: "Đào tạo",
    icon: "school",
    href: "#",
    implemented: false,
    requiredPermission: "TRN.MANAGE",
    minScope: "DEPARTMENT",
    match: [],
  },
  {
    id: "danh-gia",
    label: "Đánh giá nhân sự & Thăng chức",
    icon: "rate_review",
    href: "#/danh-gia",
    anyPermissions: ["EVAL.REVIEW_9BOX", "EVAL.SELF_ASSESS"],
    minScope: "DEPARTMENT",
    match: ["#/danh-gia"],
  },
  {
    id: "tai-san",
    label: "Tài sản & Thiết bị",
    icon: "inventory_2",
    href: "#/cap-phat-thiet-bi",
    allowedRoles: ["HR_ADMIN", "OFFICE_ADMIN", "SUPER_ADMIN", "DIRECTOR"],
    minScope: "DEPARTMENT",
    match: ["#/cap-phat-thiet-bi"],
  },
  {
    id: "bao-cao",
    label: "Báo cáo quản trị (BI)",
    icon: "summarize",
    href: "#",
    implemented: false,
    requiredPermission: "BI.DASHBOARD_VIEW",
    minScope: "DEPARTMENT",
    match: [],
  },
  {
    id: "thong-tin-noi-bo",
    label: "Bản tin & Nội quy",
    icon: "campaign",
    href: "#/thong-tin-noi-bo",
    minScope: "DEPARTMENT",
    match: ["#/thong-tin-noi-bo"],
  },
  {
    id: "phan-quyen",
    label: "Quản trị Phân quyền (RBAC)",
    icon: "admin_panel_settings",
    href: "#/phan-quyen",
    requiredPermission: "SYS.USER_MANAGE",
    minScope: "ALL",
    match: ["#/phan-quyen"],
  },
  {
    id: "quan-ly-thiet-bi",
    label: "Thiết bị & Mạng",
    icon: "router",
    href: "#/quan-ly-thiet-bi",
    requiredPermission: "SYS.USER_MANAGE",
    minScope: "ALL",
    match: ["#/quan-ly-thiet-bi"],
  },
];

const isHashActive = (item, currentHash) => {
  const normalized = String(currentHash || "").split("?")[0];
  if (!Array.isArray(item.match) || !item.match.length) return false;
  return item.match.some((prefix) => {
    if (prefix === "") return normalized === "";
    return normalized === prefix || normalized.startsWith(`${prefix}/`);
  });
};

const renderNavItem = (item, currentHash) => {
  const active = isHashActive(item, currentHash);
  const unimplemented = item.implemented === false;
  const stateClasses = active
    ? "bg-secondary-fixed text-on-secondary-fixed font-bold"
    : unimplemented
      ? "text-on-surface-variant/60 hover:bg-surface-container-high hover:text-on-surface"
      : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface";
  const tooltip = unimplemented ? `${item.label} (Chưa triển khai)` : item.label;

  return `
    <a
      class="w-10 h-10 shrink-0 rounded-full flex items-center justify-center transition-all ${stateClasses}"
      data-path="${item.id}"
      data-href="${item.href}"
      ${unimplemented ? `data-unimplemented="1" data-feature-name="${item.label}"` : ""}
      href="${item.href}"
      data-tooltip="${tooltip}"
      aria-label="${item.label}"
      ${active ? 'aria-current="page"' : ""}
    >
      <span class="material-symbols-outlined text-[20px]">${item.icon}</span>
    </a>
  `;
};

const bindFloatingSidebarTooltip = (nav) => {
  if (!nav || nav.dataset.tooltipBound === "1") return;
  nav.dataset.tooltipBound = "1";

  const ensureTip = () => {
    let tip = document.getElementById("hrm-sidebar-tooltip");
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "hrm-sidebar-tooltip";
      document.body.appendChild(tip);
    }
    return tip;
  };

  const showTip = (target) => {
    const link = target?.closest?.("a[data-tooltip]");
    if (!link) return;
    const text = link.getAttribute("data-tooltip");
    if (!text) return;
    const tip = ensureTip();
    const rect = link.getBoundingClientRect();
    tip.textContent = text;
    tip.style.left = `${rect.right + 12}px`;
    tip.style.top = `${rect.top + rect.height / 2}px`;
    tip.classList.add("is-visible");
  };

  const hideTip = () => {
    const tip = document.getElementById("hrm-sidebar-tooltip");
    if (tip) tip.classList.remove("is-visible");
  };

  nav.addEventListener("mouseover", (e) => showTip(e.target));
  nav.addEventListener("focusin", (e) => showTip(e.target));
  nav.addEventListener("mouseout", (e) => {
    if (!e.relatedTarget || !nav.contains(e.relatedTarget) || !e.relatedTarget.closest?.("a[data-tooltip]")) {
      hideTip();
    }
  });
  nav.addEventListener("focusout", hideTip);
  nav.addEventListener("scroll", hideTip, { passive: true });
};

export const renderDynamicSidebar = (user, currentHash = window.location.hash) => {
  const nav = document.querySelector("aside nav");
  if (!nav) return;
  bindFloatingSidebarTooltip(nav);
  const effective = getEffectiveUser(user);
  if (!effective) return;

  const isManagerOrAbove = hasMinScope("DEPARTMENT", effective);

  const canSeeSidebarItem = (item) =>
    (item.allowWithEmployeeId && Number(effective?.employee_id) > 0) ||
    canAccess(item, effective);

  if (!isManagerOrAbove) {
    // SELF scope: flatten Module 11 ESS items directly onto sidebar, hide all M01-M10 admin modules
    const flatItems = ESS_FLAT_SIDEBAR_ITEMS.filter(canSeeSidebarItem);
    nav.innerHTML = flatItems.map((item) => renderNavItem(item, currentHash)).join("");
    return;
  }

  // DEPARTMENT / ALL scope: Group 1 (Personal) + Divider + Group 2 (Management)
  const personalItems = ESS_COMPACT_GROUP_ITEMS.filter(canSeeSidebarItem);
  const adminItems = ADMIN_SIDEBAR_ITEMS.filter(
    (item) =>
      canAccess(item, effective) &&
      (!Array.isArray(item.allowedRoles) ||
        item.allowedRoles.includes(effective.role_id)),
  );

  const divider =
    personalItems.length && adminItems.length
      ? '<hr class="w-7 my-1 border-t border-outline-variant/80" aria-hidden="true" />'
      : "";

  nav.innerHTML = [
    ...personalItems.map((item) => renderNavItem(item, currentHash)),
    divider,
    ...adminItems.map((item) => renderNavItem(item, currentHash)),
  ].join("");
};
