import api from "../../services/api.js";
import { STATUS_META, renewalUiActions, state } from "./state.js";
import { esc, fmtDate, fmtMoney, setText } from "./format.js";
import { openContractRenewalDetail } from "./navigation.js";
import {
  computeContractCountdown,
  startCountdownTicker,
} from "../../utils/contract-countdown.js";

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

const CONTRACT_TYPE_LABELS = {
  FIXED_TERM: "Xác định thời hạn",
  FIXED_TERM_1Y: "XĐTH 1 năm",
  FIXED_TERM_2Y: "XĐTH 2 năm",
  FIXED_TERM_3Y: "XĐTH 3 năm",
  INDEFINITE: "Không XĐTH",
  PROBATION: "Thử việc",
  INTERNSHIP: "Thực tập",
};

const formatContractType = (value) =>
  CONTRACT_TYPE_LABELS[String(value || "").trim().toUpperCase()] ||
  value ||
  "-";

const renderBody = () => {
  const body = document.getElementById("crBody");
  if (!body) return;
  if (state.loading) {
    body.innerHTML = `<tr><td colspan="8" class="px-3 py-8 text-center text-on-surface-variant">Đang tải danh sách tái ký...</td></tr>`;
    return;
  }
  if (state.error) {
    body.innerHTML = `<tr><td colspan="8" class="px-3 py-8 text-center text-error">${esc(state.error)}</td></tr>`;
    return;
  }
  if (!state.candidates.length) {
    body.innerHTML = `<tr><td colspan="8" class="px-3 py-8 text-center text-on-surface-variant">Không có hợp đồng cần xem xét tái ký.</td></tr>`;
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
      const caseCode = item.renewal_case?.case_code || "";
      const isEmployeeDeclined =
        String(item.renewal_case?.status || "").toUpperCase() === "EMPLOYEE_DECLINED" ||
        String(item.renewal_case?.employee_review_status || "").toUpperCase() === "EMPLOYEE_DECLINED";
      const declineReason = item.renewal_case?.decline_reason || "";
      const roundNum = Number(item.renewal_case?.renewal_round || 1);
      const isLeavingRound2 = isEmployeeDeclined && roundNum >= 2;
      const countdown = isLeavingRound2 && c.end_date ? computeContractCountdown(c.end_date) : null;
      const rowBg = isLeavingRound2
        ? "bg-red-50/95 hover:bg-red-100/90 border-l-4 border-l-red-600"
        : isEmployeeDeclined
          ? "bg-rose-50/70 hover:bg-rose-50"
          : "hover:bg-surface-container-low/50";
      const stickyBg = isLeavingRound2
        ? "bg-red-50/95 group-hover:bg-red-100/90"
        : isEmployeeDeclined
          ? "bg-rose-50/90 group-hover:bg-rose-50"
          : "bg-surface-container-lowest group-hover:bg-surface-container-low";
      return `<tr class="group ${rowBg} align-top">
        <td class="px-2.5 py-2 max-w-[180px]">
          <div class="font-medium font-mono ${isLeavingRound2 ? "text-red-700 font-bold" : "text-primary"} truncate" title="${esc(c.contract_code || "-")}">${esc(c.contract_code || "-")}</div>
          <div class="text-label-sm text-on-surface-variant truncate" title="${esc(caseCode || "Chưa có hồ sơ")}">${caseCode ? `HS: ${esc(caseCode)}${roundNum > 1 ? ` (V${roundNum})` : ""}` : "Chưa có hồ sơ"}</div>
          ${
            isEmployeeDeclined
              ? `<div class="text-label-sm ${isLeavingRound2 ? "text-red-700" : "text-rose-700"} font-semibold truncate" title="${esc(declineReason || "Nhân viên từ chối tái ký")}">Từ chối${roundNum >= 2 ? ` (TL lần ${roundNum})` : ""}: ${esc(declineReason || "Đã từ chối tái ký")}</div>`
              : item.renewal_case?.employee_responded_at
                ? `<div class="text-label-sm truncate ${String(item.renewal_case.employee_intent) === "Không đồng ý" ? "text-error" : "text-primary"}" title="${esc(item.renewal_case.employee_intent_note || item.renewal_case.employee_intent || "")}">PH: ${esc(item.renewal_case.employee_intent || "-")}</div>`
                : ""
          }
        </td>
        <td class="px-2.5 py-2 max-w-[200px]">
          <div class="font-medium ${isLeavingRound2 ? "text-red-900 font-semibold" : "text-on-surface"} truncate" title="${esc(e.full_name || "-")}">${esc(e.full_name || "-")}</div>
          <div class="text-label-sm text-on-surface-variant truncate" title="${esc(`${e.employee_code || "-"} · ${e.department?.name || "-"}`)}">${esc(e.employee_code || "-")} · ${esc(e.department?.name || "-")}</div>
        </td>
        <td class="px-2.5 py-2 text-on-surface-variant max-w-[140px]">
          <span class="block truncate" title="${esc(formatContractType(c.contract_type))}">${esc(formatContractType(c.contract_type))}</span>
        </td>
        <td class="px-2.5 py-2 whitespace-nowrap">
          <div class="${isLeavingRound2 ? "font-bold text-red-700" : ""}">${fmtDate(c.end_date)}</div>
          ${
            isLeavingRound2 && c.end_date
              ? `<div class="mt-0.5 inline-flex items-center gap-1 rounded bg-red-100 border border-red-200 px-1.5 py-0.5 font-mono text-[11px] font-bold text-red-700" title="Đếm ngược thời gian hết hợp đồng">
                   <span data-expiry-countdown="${esc(c.end_date)}">${esc(countdown?.compactText || daysText)}</span>
                 </div>`
              : `<div class="text-label-sm text-on-surface-variant">${esc(daysText)}</div>`
          }
        </td>
        <td class="px-2.5 py-2 whitespace-nowrap">
          <div class="flex flex-col items-start gap-1">
            ${
              isLeavingRound2
                ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-label-sm font-bold bg-red-600 text-white"><span class="w-1.5 h-1.5 rounded-full bg-white animate-pulse"></span>Sắp nghỉ việc · TL lần ${roundNum}</span>`
                : isEmployeeDeclined
                  ? `<span class="inline-flex px-2 py-0.5 rounded-full text-label-sm font-semibold bg-rose-600 text-white">Nhân viên từ chối</span>`
                  : ""
            }
            <span class="inline-flex px-2 py-0.5 rounded-full text-label-sm font-medium ${meta.badge}">${esc(meta.label)}</span>
          </div>
        </td>
        <td class="px-2 py-2 text-center whitespace-nowrap">${count === null || count === undefined ? "-" : esc(count)}</td>
        <td class="px-2.5 py-2 text-right whitespace-nowrap font-medium">${fmtMoney(c.signed_salary)}</td>
        <td class="sticky right-0 ${stickyBg} border-l border-surface-variant/60 px-2.5 py-2 text-center whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            ${
              isLeavingRound2
                ? `<button type="button" class="cr-action px-2 py-1 rounded border border-red-600 bg-white text-red-700 hover:bg-red-50 text-label-sm font-semibold whitespace-nowrap" data-action="view-contract" data-contract-id="${esc(c.id)}" title="Xem hợp đồng & đếm ngược hết hạn">Xem HĐ</button>`
                : ""
            }
            <button type="button" class="cr-action px-2.5 py-1 rounded ${isEmployeeDeclined ? "bg-rose-600 text-white hover:bg-rose-700" : "bg-primary text-on-primary hover:bg-primary-container"} text-label-sm font-medium whitespace-nowrap" data-action="view-case" data-id="${esc(c.id)}" data-contract-id="${esc(c.id)}" data-employee-id="${esc(e.id)}" data-case-id="${esc(item.renewal_case?.id || "")}">${isEmployeeDeclined ? "Xử lý từ chối" : "Chi tiết"}</button>
          </div>
        </td>
      </tr>`;
    })
    .join("");
  startCountdownTicker();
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
    if (event.target.closest("#crOpenHistoryBtn")) {
      event.preventDefault();
      event.stopPropagation();
      const { openRenewalHistoryModal } = await import(
        "../contract-renewal-history-modal.js"
      );
      void openRenewalHistoryModal("PROCESSED");
      return;
    }
    const actionBtn = event.target.closest("[data-action]");
    if (actionBtn) {
      const action = actionBtn.getAttribute("data-action");
      const contractId = actionBtn.getAttribute("data-contract-id");
      const caseId = actionBtn.getAttribute("data-case-id");
      if (action === "view-case") {
        openContractRenewalDetail(contractId, caseId);
      } else if (action === "view-contract" && contractId) {
        window.dispatchEvent(
          new CustomEvent("hrm:open-contract", {
            detail: { contractId: Number(contractId), tab: "info" },
          }),
        );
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
