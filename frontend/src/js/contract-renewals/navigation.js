import { state } from "./state.js";

const LIST_STATE_KEY = "hrm_contract_renewal_list_state";
const AUTO_START_KEY = "hrm_contract_renewal_auto_start";

const readListState = () => {
  try {
    const raw = sessionStorage.getItem(LIST_STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const applyListState = (saved) => {
  Object.assign(state, {
    keyword: "",
    departmentId: "",
    contractType: "",
    status: "ALL",
    expiringWithinDays: 90,
    page: 1,
  });
  if (saved) Object.assign(state, saved);
};

const applyFilterInputs = (saved) => {
  const values = {
    crKeyword: saved.keyword || "",
    crDepartmentId: saved.departmentId || "",
    crContractType: saved.contractType || "",
    crStatus: saved.status || "ALL",
    crDays: String(saved.expiringWithinDays || 90),
  };
  Object.entries(values).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (element) element.value = value;
  });
};

export const saveRenewalListState = () => {
  const saved = {
    keyword: state.keyword || "",
    departmentId: state.departmentId || "",
    contractType: state.contractType || "",
    status: state.status || "ALL",
    expiringWithinDays: Number(state.expiringWithinDays) || 90,
    page: Number(state.page) || 1,
  };
  sessionStorage.setItem(LIST_STATE_KEY, JSON.stringify(saved));
};

export const takeRenewalListState = () => {
  const saved = readListState();
  if (saved) sessionStorage.removeItem(LIST_STATE_KEY);
  return saved;
};

const navigateToRenewal = (contractId, view, params = {}) => {
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) {
    window.showToast?.("Không tìm thấy thông tin hợp đồng để tái ký.", "warning");
    return;
  }
  saveRenewalListState();
  const query = new URLSearchParams();
  if (params.caseId) query.set("case", String(params.caseId));
  if (params.employeeId) query.set("employee", String(params.employeeId));
  const suffix = view ? `/${view}` : "";
  const search = query.toString();
  window.location.hash = `#/contract-renewals/${id}${suffix}${search ? `?${search}` : ""}`;
};

export const openContractRenewalDetail = (contractId, caseId = null) =>
  navigateToRenewal(contractId, "", { caseId });

export const openOldContractView = (contractId, employeeId = null) =>
  navigateToRenewal(contractId, "old-contract", { employeeId });

export const openNewContractView = (
  contractId,
  caseId = null,
  employeeId = null,
) => navigateToRenewal(contractId, "new-contract", { caseId, employeeId });

export const openEmployeeView = (contractId, employeeId = null) =>
  navigateToRenewal(contractId, "employee", { employeeId });

export const armRenewalAutoStart = (contractId) => {
  const id = Number(contractId);
  if (Number.isInteger(id) && id > 0) {
    sessionStorage.setItem(AUTO_START_KEY, String(id));
  }
};

export const openRenewalStartPage = (contractId, caseId = null) => {
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) {
    window.showToast?.("Không tìm thấy thông tin hợp đồng để tái ký.", "warning");
    return;
  }
  armRenewalAutoStart(id);
  navigateToRenewal(id, "", { caseId });
};

export const consumeAutoStart = (contractId) => {
  const raw = sessionStorage.getItem(AUTO_START_KEY);
  if (!raw) return false;
  sessionStorage.removeItem(AUTO_START_KEY);
  return Number(raw) === Number(contractId);
};

export const restoreRenewalListState = async () => {
  const saved = readListState();
  if (!saved) return;
  applyListState(saved);
  await new Promise((resolve) => window.setTimeout(resolve, 400));
  const ui = await import("../contract-renewals-ui.js");
  await ui.showContractRenewalSection();
  applyFilterInputs(saved);
  sessionStorage.removeItem(LIST_STATE_KEY);
};

export const goBackToRenewalList = () => {
  window.location.hash = "#/hop-dong";
  restoreRenewalListState();
};
