import api from "../../services/api.js";
import { STATUS_META, renewalUiActions, state } from "./state.js";
import { esc, fmtDate, fmtMoney, setText } from "./format.js";
import {
  openContractRenewalDetail,
  openEmployeeView,
  openNewContractView,
  openOldContractView,
  openRenewalStartPage,
} from "./navigation.js";

const statusOf = (item) => {
  const c = item?.contract || {};
  if (c.display_status) return c.display_status;
  const days = Number(c.days_until_end);
  if (!Number.isFinite(days)) return c.status || "ACTIVE";
  if (days < 0) return "EXPIRED";
  return days <= state.expiringWithinDays ? "EXPIRING_SOON" : "ACTIVE";
};

const getFilters = () => {
  const params = {
    page: state.page,
    limit: state.limit,
    expiring_within_days: state.expiringWithinDays,
  };
  if (state.keyword) params.keyword = state.keyword;
  if (state.departmentId) params.department_id = state.departmentId;
  if (state.contractType) params.contract_type = state.contractType;
  if (state.status !== "ALL") params.status = state.status;
  return params;
};

const renderStats = () => {
  const counts = {
    ALL: state.total,
    ACTIVE: 0,
    EXPIRING_SOON: 0,
    EXPIRED: 0,
  };
  state.candidates.forEach((item) => {
    const s = statusOf(item);
    if (counts[s] !== undefined) counts[s] += 1;
  });
  setText("crStatTotal", String(state.total));
  setText("crStatActive", String(counts.ACTIVE));
  setText("crStatExpiring", String(counts.EXPIRING_SOON));
  setText("crStatExpired", String(counts.EXPIRED));
  const note = document.getElementById("crStatNote");
  if (note) {
    note.textContent =
      "Chỉ gồm HĐ xác định thời hạn trong khoảng lọc. Tổng = toàn bộ ứng viên khớp bộ lọc; Hiện hành/Sắp hết hạn/Quá hạn = đếm trên trang hiện tại (tối đa 10 dòng). Trạng thái suy từ ngày hết hạn, không dùng số liệu trang Hợp đồng.";
  }
};

const renderPagination = () => {
  setText(
    "crPageInfo",
    `Trang ${state.totalPages ? state.page : 0}/${state.totalPages} - ${state.total} hồ sơ`,
  );
  const prev = document.getElementById("crPrevPage");
  const next = document.getElementById("crNextPage");
  if (prev) prev.disabled = state.loading || state.page <= 1;
  if (next) {
    next.disabled =
      state.loading || state.totalPages === 0 || state.page >= state.totalPages;
  }
};

const renderBody = () => {
  const body = document.getElementById("crBody");
  if (!body) return;
  if (state.loading) {
    body.innerHTML = `<tr><td colspan="9" class="px-3 py-8 text-center text-on-surface-variant">Đang tải danh sách tái ký...</td></tr>`;
    return;
  }
  if (state.error) {
    body.innerHTML = `<tr><td colspan="9" class="px-3 py-8 text-center text-error">${esc(state.error)}</td></tr>`;
    return;
  }
  if (!state.candidates.length) {
    body.innerHTML = `<tr><td colspan="9" class="px-3 py-8 text-center text-on-surface-variant">Không có hợp đồng cần xem xét tái ký.</td></tr>`;
    return;
  }
  body.innerHTML = state.candidates
    .map((item) => {
      const c = item.contract || {};
      const e = item.employee || {};
      const review = item.renewal_review || {};
      const statusKey = statusOf(item);
      const meta = STATUS_META[statusKey] || {
        label: statusKey,
        badge: "bg-surface-container-high text-on-surface-variant",
      };
      const days = c.days_until_end;
      const daysText =
        days === null || days === undefined
          ? "-"
          : days < 0
            ? `Quá ${Math.abs(days)} ngày`
            : `Còn ${days} ngày`;
      const count = review.definite_term_signed_count;
      return `<tr class="hover:bg-surface-container-low/50">
        <td class="px-3 py-2 font-medium text-primary">${esc(c.contract_code || "-")}<div class="text-label-sm text-on-surface-variant">${item.renewal_case?.case_code ? `Hồ sơ: ${esc(item.renewal_case.case_code)}` : "Chưa có hồ sơ"}</div>${item.renewal_case?.employee_responded_at ? `<div class="text-label-sm ${String(item.renewal_case.employee_intent) === "Không đồng ý" ? "text-error" : "text-primary"}">Phản hồi: ${esc(item.renewal_case.employee_intent || "-")}${item.renewal_case.employee_intent_note ? ` · ${esc(String(item.renewal_case.employee_intent_note).slice(0, 60))}` : ""}</div>` : ""}</td>
        <td class="px-3 py-2"><div class="font-medium text-on-surface">${esc(e.full_name || "-")}</div><div class="text-label-sm text-on-surface-variant">${esc(e.employee_code || "-")}</div></td>
        <td class="px-3 py-2 text-on-surface-variant">${esc(e.department?.name || "-")}</td>
        <td class="px-3 py-2 text-on-surface-variant">${esc(c.contract_type || "-")}</td>
        <td class="px-3 py-2 whitespace-nowrap">${fmtDate(c.end_date)}<div class="text-label-sm text-on-surface-variant">${esc(daysText)}</div></td>
        <td class="px-3 py-2"><span class="inline-flex px-2 py-0.5 rounded-full text-label-sm ${meta.badge}">${esc(meta.label)}</span></td>
        <td class="px-3 py-2 text-center">${count === null || count === undefined ? "-" : esc(count)}</td>
        <td class="px-3 py-2 text-right whitespace-nowrap">${fmtMoney(c.signed_salary)}</td>
        <td class="px-3 py-2"><div class="flex items-center justify-center gap-1">
          <button type="button" class="cr-action px-2 py-1 rounded text-label-sm bg-surface-container-high hover:bg-surface-container-highest" data-action="view-case" data-id="${esc(c.id)}" data-contract-id="${esc(c.id)}" data-employee-id="${esc(e.id)}" data-case-id="${esc(item.renewal_case?.id || "")}">Chi tiết</button>
          <button type="button" class="cr-action px-2 py-1 rounded text-label-sm bg-surface-container-high hover:bg-surface-container-highest" data-action="view-source" data-id="${esc(c.id)}" data-contract-id="${esc(c.id)}" data-employee-id="${esc(e.id)}" data-case-id="${esc(item.renewal_case?.id || "")}">Xem HĐ cũ</button>
          <button type="button" class="cr-action px-2 py-1 rounded text-label-sm bg-surface-container-high hover:bg-surface-container-highest" data-action="view-contract" data-id="${esc(c.id)}" data-contract-id="${esc(c.id)}" data-employee-id="${esc(e.id)}" data-case-id="${esc(item.renewal_case?.id || "")}">Xem HĐ</button>
          <button type="button" class="cr-action px-2 py-1 rounded text-label-sm bg-surface-container-high hover:bg-surface-container-highest" data-action="view-employee" data-id="${esc(c.id)}" data-contract-id="${esc(c.id)}" data-employee-id="${esc(e.id)}" data-case-id="${esc(item.renewal_case?.id || "")}">Xem NV</button>
          <button type="button" class="cr-action px-2 py-1 rounded text-label-sm bg-primary text-on-primary hover:bg-primary-container" data-action="${item.renewal_case?.id ? "send-intent" : "start-renewal"}" data-id="${esc(c.id)}" data-contract-id="${esc(c.id)}" data-employee-id="${esc(e.id)}" data-case-id="${esc(item.renewal_case?.id || "")}">Tái ký hợp đồng</button>
        </div></td>
      </tr>`;
    })
    .join("");
};

const render = () => {
  renderStats();
  renderPagination();
  renderBody();
};

export const loadCandidates = async () => {
  const seq = ++state.requestSeq;
  state.loading = true;
  state.error = "";
  render();
  try {
    const res = await api.get("/contract-renewals/candidates", {
      params: getFilters(),
    });
    if (seq !== state.requestSeq) return;
    const payload = res.data || {};
    const pagination = payload.pagination || {};
    state.candidates = Array.isArray(payload.candidates)
      ? payload.candidates
      : [];
    state.total =
      Number(pagination.total ?? payload.total ?? state.candidates.length) || 0;
    state.page = Number(pagination.page ?? state.page) || 1;
    state.limit = Number(pagination.limit ?? state.limit) || 10;
    state.totalPages =
      Number(
        pagination.total_pages ??
          (state.total ? Math.ceil(state.total / state.limit) : 0),
      ) || 0;
  } catch (error) {
    if (seq !== state.requestSeq) return;
    state.error =
      error.response?.data?.message ||
      "Không thể tải danh sách ứng viên tái ký.";
    state.candidates = [];
    state.total = 0;
    state.totalPages = 0;
  } finally {
    if (seq === state.requestSeq) {
      state.loading = false;
      render();
    }
  }
};

const readFiltersFromUi = () => {
  state.keyword = document.getElementById("crKeyword")?.value.trim() || "";
  state.departmentId =
    document.getElementById("crDepartmentId")?.value.trim() || "";
  state.contractType =
    document.getElementById("crContractType")?.value.trim() || "";
  state.status = document.getElementById("crStatus")?.value || "ALL";
  const days = Number(document.getElementById("crDays")?.value || 90);
  state.expiringWithinDays =
    Number.isFinite(days) && days > 0
      ? Math.min(3650, Math.floor(days))
      : 90;
};

export const bindCandidateEvents = () => {
  const section = document.getElementById("contractRenewalSection");
  if (!section || section.dataset.renewalBound === "1") return;
  section.dataset.renewalBound = "1";
  state.mounted = true;
  section.addEventListener("click", async (event) => {
    const actionBtn = event.target.closest("[data-action]");
    if (actionBtn) {
      const action = actionBtn.getAttribute("data-action");
      const contractId = actionBtn.getAttribute("data-contract-id");
      const employeeId = actionBtn.getAttribute("data-employee-id");
      const caseId = actionBtn.getAttribute("data-case-id");
      if (action === "view-case") {
        openContractRenewalDetail(contractId, caseId);
        return;
      }
      if (action === "view-source") {
        openOldContractView(contractId, employeeId);
        return;
      }
      if (action === "view-contract") {
        openNewContractView(contractId, caseId, employeeId);
        return;
      }
      if (action === "view-employee") {
        openEmployeeView(contractId, employeeId);
        return;
      }
      if (
        action === "send-intent" ||
        action === "start-renewal" ||
        action === "create-case"
      ) {
        openRenewalStartPage(contractId, caseId);
        return;
      }
      return;
    }
    if (event.target.id === "crIntentClose") {
      renewalUiActions.closeIntentForm();
      return;
    }
    if (event.target.id === "crIntentSubmit") {
      await renewalUiActions.submitIntentRequest();
      return;
    }
    if (event.target.id === "crApply") {
      readFiltersFromUi();
      state.page = 1;
      await loadCandidates();
    }
    if (event.target.id === "crReset") {
      state.keyword = "";
      state.departmentId = "";
      state.contractType = "";
      state.status = "ALL";
      state.expiringWithinDays = 90;
      state.page = 1;
      ["crKeyword", "crDepartmentId", "crContractType"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
      });
      const st = document.getElementById("crStatus");
      if (st) st.value = "ALL";
      const days = document.getElementById("crDays");
      if (days) days.value = "90";
      await loadCandidates();
    }
    if (event.target.id === "crPrevPage" && state.page > 1) {
      state.page -= 1;
      await loadCandidates();
    }
    if (event.target.id === "crNextPage" && state.page < state.totalPages) {
      state.page += 1;
      await loadCandidates();
    }
  });
};

export { renderContractRenewalSection } from "./hr-section.js";
