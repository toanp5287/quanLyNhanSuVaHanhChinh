export const PROFILE_PERMISSION = "ESS.SELF_PROFILE";

export const WORK_STATUS = {
  WORKING: { label: "Đang làm việc", classes: "bg-emerald-50 text-emerald-800" },
  MATERNITY: { label: "Nghỉ thai sản", classes: "bg-amber-50 text-amber-900" },
  RESIGNED: {
    label: "Đã nghỉ việc",
    classes: "bg-surface-container-high text-on-surface-variant",
  },
};

export const CONTRACT_STATUS = {
  ACTIVE: { label: "Hiện hành", classes: "bg-emerald-50 text-emerald-800" },
  EXPIRING_SOON: { label: "Sắp hết hạn", classes: "bg-amber-50 text-amber-900" },
  EXPIRED: { label: "Quá hạn", classes: "bg-red-50 text-red-700" },
  TERMINATED: {
    label: "Đã chấm dứt",
    classes: "bg-surface-container-high text-on-surface-variant",
  },
  SIGNED: { label: "Đã ký chính thức", classes: "bg-emerald-50 text-emerald-800" },
  APPROVED: { label: "Đã duyệt (Chờ GĐ ký)", classes: "bg-blue-50 text-blue-800" },
  PENDING_EMPLOYEE_SIGN: { label: "Chờ bạn ký", classes: "bg-amber-100 text-amber-900" },
  EMPLOYEE_REVISION_REQUESTED: { label: "Đã yêu cầu bổ sung", classes: "bg-orange-50 text-orange-800" },
  EMPLOYEE_SIGNED: { label: "Bạn đã ký · Chờ duyệt", classes: "bg-sky-50 text-sky-800" },
  PENDING_SIGN: { label: "Chờ ký", classes: "bg-amber-50 text-amber-900" },
  PENDING_APPROVAL: { label: "Chờ Giám đốc duyệt", classes: "bg-amber-50 text-amber-900" },
  REJECTED: { label: "Bị từ chối", classes: "bg-red-50 text-red-700" },
  DRAFT: {
    label: "Nháp",
    classes: "bg-surface-container-high text-on-surface-variant",
  },
};

export const CONTRACT_TYPE_LABELS = {
  INTERNSHIP: "Hợp đồng thực tập",
  PROBATION: "Hợp đồng thử việc",
  FIXED_TERM: "Hợp đồng xác định thời hạn",
  FIXED_TERM_1Y: "Hợp đồng xác định thời hạn 1 năm",
  FIXED_TERM_2Y: "Hợp đồng xác định thời hạn 2 năm",
  FIXED_TERM_3Y: "Hợp đồng xác định thời hạn 3 năm",
  INDEFINITE: "Hợp đồng không xác định thời hạn",
};

export const ACTION_TYPE = {
  ONBOARDING: "Tiếp nhận / Onboarding",
  PROMOTION: "Bổ nhiệm",
  TRANSFER: "Điều chuyển",
  SALARY_REVIEW: "Điều chỉnh lương",
  MATERNITY_LEAVE: "Nghỉ thai sản",
  RESIGNATION: "Nghỉ việc",
};

export const RECORD_TYPE = {
  REWARD: { label: "Khen thưởng", classes: "bg-emerald-50 text-emerald-800" },
  DISCIPLINE: { label: "Kỷ luật", classes: "bg-red-50 text-red-700" },
};

export const RECORD_STATUS = {
  ACTIVE: { label: "Đang áp dụng", classes: "bg-emerald-50 text-emerald-800" },
  INACTIVE: {
    label: "Ngừng áp dụng",
    classes: "bg-surface-container-high text-on-surface-variant",
  },
  APPROVED: { label: "Đã duyệt", classes: "bg-emerald-50 text-emerald-800" },
  PENDING: { label: "Chờ duyệt", classes: "bg-amber-50 text-amber-900" },
};

export const ROLE_LABELS = {
  SUPER_ADMIN: "Quản trị hệ thống (IT Admin)",
  DIRECTOR: "Ban Giám đốc (BOD / CEO)",
  HR_ADMIN: "Quản lý Nhân sự (HR)",
  CB_PAYROLL: "Chuyên viên C&B (Lương & BHXH)",
  OFFICE_ADMIN: "Quản lý Hành chính (Admin)",
  MANAGER: "Trưởng bộ phận (Manager)",
  EMPLOYEE: "Nhân viên (Employee)",
};

export const state = {
  profile: null,
  bound: false,
  myContracts: [],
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

export const profileUiActions = {
  loadMyContracts: null,
  updateFaceButtonState: null,
};

export const setProfileUiActions = (actions) => {
  Object.assign(profileUiActions, actions || {});
};
