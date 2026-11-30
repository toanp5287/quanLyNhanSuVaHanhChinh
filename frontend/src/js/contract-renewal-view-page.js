import viewHtml from "../pages/contract-renewal-view-page.html?raw";
import api from "../services/api.js";
import { esc, fmtDate, fmtMoney } from "./contract-renewals/format.js";
import { goBackToRenewalList } from "./contract-renewals/navigation.js";

const first = (value) => (Array.isArray(value?.items) ? value.items[0] : null) || {};
const VIEW_TITLES = {
  "old-contract": "Xem hợp đồng cũ",
  "new-contract": "Xem hợp đồng mới",
  employee: "Xem hồ sơ nhân viên",
};

const ensureViewMounted = () => {
  const main = document.querySelector("main");
  if (!main) return false;
  const doc = new DOMParser().parseFromString(viewHtml, "text/html");
  const view = doc.querySelector("main > div");
  if (!view) return false;
  main.innerHTML = "";
  main.appendChild(document.importNode(view, true));
  return true;
};

const showNotice = (message, isError = false) => {
  const notice = document.getElementById("crvNotice");
  if (!notice) return;
  notice.textContent = message || "";
  notice.className = `flex items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm ${
    message
      ? isError
        ? "border-red-200 bg-red-50 text-red-700"
        : "border-emerald-200 bg-emerald-50 text-emerald-700"
      : "hidden"
  }`;
};

const setLoading = (loading) => {
  document.getElementById("crvLoading")?.classList.toggle("hidden", !loading);
  document.getElementById("crvContent")?.classList.toggle("hidden", loading);
  document.getElementById("crvContent")?.classList.toggle("flex", !loading);
};

const bindOnce = (id, handler) => {
  const element = document.getElementById(id);
  if (!element || element.dataset.renewalViewBound === "1") return;
  element.dataset.renewalViewBound = "1";
  element.addEventListener("click", handler);
};

const setText = (id, value) => {
  const element = document.getElementById(id);
  if (element) element.textContent = value || "";
};

const rowsHtml = (rows) =>
  rows
    .map(
      ([label, value]) => `<div class="flex flex-col gap-0.5 py-2 border-b border-surface-container last:border-b-0">
        <span class="font-label-sm text-label-sm text-on-surface-variant">${esc(label)}</span>
        <span class="font-body-sm text-body-sm text-on-surface">${esc(value || "-")}</span>
      </div>`,
    )
    .join("");

const oldInsuranceSalary = (compensation) =>
  compensation.contract_insurance_salary || compensation.insurance_salary;

const getNewContractId = (data) => {
  const current = first(data.groups?.processing_history?.current_case);
  const draft = data.draft_contract || {};
  return (
    current.new_contract_id ||
    (draft.status === "COMPLETED" ? draft.id : null) ||
    draft.id ||
    null
  );
};

const renderHeader = (data, view) => {
  const employee = first(data.groups?.employee_profile);
  const contract = first(data.groups?.current_contract);
  setText("crvBreadcrumb", VIEW_TITLES[view] || "Xem chi tiết");
  setText("crvTitle", VIEW_TITLES[view] || "Xem chi tiết");
  const descriptions = {
    "old-contract": "Thông tin hợp đồng gốc và các phiên bản/file liên quan. Chế độ xem, không chỉnh sửa.",
    "new-contract": "Bản dự thảo hoặc hợp đồng mới được tạo từ hợp đồng gốc. Chế độ xem, không chỉnh sửa.",
    employee: "Thông tin hồ sơ nhân viên theo đúng phạm vi dữ liệu được phép.",
  };
  setText("crvSubtitle", descriptions[view] || "");
  const meta = document.getElementById("crvMeta");
  if (!meta) return;
  meta.innerHTML = [
    contract.contract_code ? `Hợp đồng: ${esc(contract.contract_code)}` : "",
    employee.full_name ? `Nhân viên: ${esc(employee.full_name)}` : "",

  ]
    .filter(Boolean)
    .map(
      (item) =>
        `<span class="inline-flex items-center px-2 py-0.5 rounded bg-primary-fixed text-on-primary-fixed font-label-sm text-label-sm">${item}</span>`,
    )
    .join("");
};

const renderOldContract = (data, contractId) => {
  const contract = first(data.groups?.current_contract);
  const compensation = first(data.groups?.current_contract?.compensation);
  const versions = Array.isArray(
    data.groups?.contract_history?.contract_changes?.items,
  )
    ? data.groups.contract_history.contract_changes.items
    : [];
  const files = Array.isArray(
    data.groups?.related_files?.contract_files?.items,
  )
    ? data.groups.related_files.contract_files.items
    : [];
  document.getElementById("crvInfo").innerHTML = `<h2 class="font-title-md text-title-md text-on-surface mb-space-sm">Thông tin hợp đồng cũ</h2>${rowsHtml([
    ["Mã hợp đồng", contract.contract_code],
    ["Loại hợp đồng", contract.contract_type],
    ["Ngày bắt đầu", fmtDate(contract.start_date)],
    ["Ngày kết thúc", fmtDate(contract.end_date)],
    ["Lương ký kết", fmtMoney(contract.signed_salary)],
    ["Lương đóng BHXH", fmtMoney(oldInsuranceSalary(compensation))],
  ])}`;
  document.getElementById("crvFiles").innerHTML = `<h2 class="font-title-md text-title-md text-on-surface mb-space-sm">Phiên bản và file liên quan</h2>${
    files.length || versions.length
      ? `<div class="flex flex-col">${[
          ...files.map(
            (file) => [
              "File hợp đồng",
              `${file.file_name || file.name || "File đính kèm"}${file.created_at ? ` · ${fmtDate(file.created_at)}` : ""}${file.is_current ? " · Hiện hành" : ""}`,
            ],
          ),
          ...versions.map((version) => [
            "Phiên bản",
            `${version.version_label || version.version_no || version.version || "-"}${version.effective_date ? ` · ${fmtDate(version.effective_date)}` : ""}`,
          ]),
        ]
          .map(
            ([label, value]) =>
              `<div class="flex items-center justify-between gap-space-md py-2 border-b border-surface-container last:border-b-0"><span class="font-body-sm text-body-sm text-on-surface-variant">${esc(label)}</span><span class="font-body-sm text-body-sm text-on-surface text-right">${esc(value)}</span></div>`,
          )
          .join("")}</div>`
      : `<p class="font-body-sm text-body-sm text-on-surface-variant">Không có phiên bản/file liên quan.</p>`
  }`;
  document.getElementById("crvActions").innerHTML =
    '<button type="button" id="crvOpenFile" class="px-space-md py-space-xs rounded bg-primary text-on-primary hover:bg-primary-container font-label-sm text-label-sm">Mở file hợp đồng cũ</button>';
  bindOnce("crvOpenFile", () => openContractFile(contractId));
};

const renderNewContract = (data) => {
  const draft = data.draft_contract || {};
  const targetId = getNewContractId(data);
  if (!targetId) {
    document.getElementById("crvInfo").innerHTML =
      '<p class="font-body-md text-body-md text-on-surface-variant">Chưa có hợp đồng mới</p>';
    document.getElementById("crvFiles").innerHTML = "";
    document.getElementById("crvActions").innerHTML = "";
    return;
  }
  document.getElementById("crvInfo").innerHTML = `<h2 class="font-title-md text-title-md text-on-surface mb-space-sm">Thông tin hợp đồng mới</h2>${rowsHtml([
    ["Mã hợp đồng", draft.contract_code],
    ["Trạng thái", draft.status],
    ["Loại hợp đồng", draft.contract_type],
    ["Ngày bắt đầu", fmtDate(draft.start_date)],
    ["Ngày kết thúc", fmtDate(draft.end_date)],
    ["Lương ký kết", fmtMoney(draft.signed_salary)],
  ])}`;
  document.getElementById("crvFiles").innerHTML = `<h2 class="font-title-md text-title-md text-on-surface mb-space-sm">Nguồn tạo</h2>${rowsHtml([
    ["Hợp đồng gốc", data.contract_id],
    ["Hồ sơ tái ký", data.case_id],
  ])}`;
  document.getElementById("crvActions").innerHTML =
    '<button type="button" id="crvOpenFile" class="px-space-md py-space-xs rounded bg-primary text-on-primary hover:bg-primary-container font-label-sm text-label-sm">Mở hợp đồng mới</button>';
  bindOnce("crvOpenFile", () => openContractFile(targetId));
};

const renderEmployee = (data, route) => {
  const employee = first(data.groups?.employee_profile);
  const fullProfile = Boolean(
    data.permissions?.view_full_profile ||
      data.groups?.employee_profile?.permissions?.view_full_profile,
  );
  const rows = [
    ["Mã nhân viên", employee.employee_code],
    ["Họ tên", employee.full_name],
    ["Phòng ban", employee.department_name],
    ["Chức vụ", employee.position_name],
    ["Trạng thái làm việc", employee.work_status],
    ["Ngày vào làm", fmtDate(employee.hire_date)],
    ["Số điện thoại", fullProfile ? employee.phone : "-"],
    ["Email", fullProfile ? employee.email : "-"],
  ];
  document.getElementById("crvInfo").innerHTML = `<h2 class="font-title-md text-title-md text-on-surface mb-space-sm">Hồ sơ nhân viên</h2>${rowsHtml(
    route.employeeId
      ? [...rows, ["ID nhân viên đã chọn", route.employeeId]]
      : rows,
  )}`;
  document.getElementById("crvFiles").innerHTML = "";
  document.getElementById("crvActions").innerHTML = "";
};

const openContractFile = async (contractId) => {
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) return;
  try {
    const response = await api.get(`/contracts/${id}/file`, {
      responseType: "blob",
    });
    const blob = new Blob([response.data], {
      type: response.headers?.["content-type"] || "application/pdf",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    showNotice(
      error.response?.data?.message || "Không thể mở file hợp đồng.",
      true,
    );
  }
};

const loadData = async (contractId, route) => {
  const params = { contract_id: contractId };
  if (route.caseId) params.case_id = route.caseId;
  if (route.employeeId) params.employee_id = route.employeeId;
  const response = await api.get("/contract-renewals/contract-source", {
    params,
  });
  const data = response.data?.data || {};
  if (Number(data.contract_id) !== Number(contractId)) {
    throw new Error("Không tìm thấy thông tin hợp đồng ứng viên tái ký.");
  }
  return data;
};

export const initContractRenewalViewPage = async (
  user = null,
  contractId = null,
  view = "",
  route = {},
) => {
  if (!ensureViewMounted()) return;
  bindOnce("crvBack", goBackToRenewalList);
  if (!Number.isInteger(contractId) || contractId <= 0) {
    showNotice("Liên kết xem chi tiết không hợp lệ.", true);
    setLoading(false);
    return;
  }
  setLoading(true);
  try {
    const data = await loadData(contractId, route);
    renderHeader(data, view);
    if (view === "old-contract") renderOldContract(data, contractId);
    else if (view === "new-contract") renderNewContract(data);
    else if (view === "employee") renderEmployee(data, route);
    else showNotice("Chế độ xem không hợp lệ.", true);
    setLoading(false);
  } catch (error) {
    setLoading(false);
    showNotice(
      error.response?.data?.message || error.message || "Không thể tải dữ liệu.",
      true,
    );
  }
};
