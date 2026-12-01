import payslipHtml from "../pages/phieu-luong-ca-nhan.html?raw";
import { getCurrentUser } from "../services/auth.service.js";
import {
  downloadPayslipPdf,
  fetchMyPayrollHistory,
} from "./payroll/payrollApi.js";
import { openPayrollBreakdownModal } from "./payroll/payrollBreakdownModal.js";
import {
  apiErrorMessage,
  currentMonth,
  escapeHtml,
  money,
  numeric,
  statusClass,
  statusLabel,
} from "./payroll/payrollFormat.js";

const NOTICE_STYLES = {
  error: "border-error/30 bg-error-container text-on-error-container",
  success: "border-primary/20 bg-primary/10 text-primary",
  info: "border-outline-variant bg-surface-container text-on-surface-variant",
};

const parseHashParams = () => {
  const queryIndex = window.location.hash.indexOf("?");
  if (queryIndex < 0) return {};
  const params = new URLSearchParams(window.location.hash.slice(queryIndex + 1));
  const rawMonth = params.get("month") || "";
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth) ? rawMonth : "";
  const payrollId = Number(params.get("id") || 0) || null;
  return { month, payrollId };
};

const formatMonthLabel = (monthYear) => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthYear || ""));
  if (!match) return String(monthYear || "—");
  return `Tháng ${match[2]}/${match[1]}`;
};

const formatDateTime = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("vi-VN");
};

export function initPhieuLuongCaNhan(user = getCurrentUser()) {
  const main = document.querySelector("main");
  if (!main) return;
  const doc = new DOMParser().parseFromString(payslipHtml, "text/html");
  main.replaceChildren(doc.getElementById("payslipWorkspace"));
  const root = document.getElementById("payslipWorkspace");
  if (!root) return;
  const q = (selector) => root.querySelector(selector);
  const hashParams = parseHashParams();
  const state = {
    month: hashParams.month || currentMonth(),
    hasExplicitMonth: Boolean(hashParams.month || hashParams.payrollId),
    payrollId: hashParams.payrollId,
    yearFilter: "",
    historyRows: [],
    years: [],
    busy: false,
  };

  const setNotice = (message = "", type = "info") => {
    const box = q("#psNotice");
    if (!box) return;
    if (!message) {
      box.className = "hidden";
      box.textContent = "";
      return;
    }
    box.className = `rounded-xl border px-4 py-3 text-sm ${NOTICE_STYLES[type] || NOTICE_STYLES.info}`;
    box.textContent = message;
  };

  const setBusy = (busy) => {
    state.busy = busy;
    root.querySelectorAll("button, input, select").forEach((element) => {
      element.disabled = busy;
    });
  };

  const pickRecord = () => {
    if (state.payrollId) {
      const byId = state.historyRows.find(
        (row) => Number(row.id) === Number(state.payrollId),
      );
      if (byId) return byId;
    }
    if (state.month) {
      const byMonth = state.historyRows.find(
        (row) => String(row.month_year) === String(state.month),
      );
      if (byMonth) return byMonth;
    }
    return null;
  };

  const syncYearOptions = () => {
    const select = q("#psYear");
    if (!select) return;
    const current = state.yearFilter;
    select.innerHTML = [
      '<option value="">Tất cả các năm</option>',
      ...state.years.map(
        (year) => `<option value="${escapeHtml(year)}">Năm ${escapeHtml(year)}</option>`,
      ),
    ].join("");
    select.value = state.years.includes(current) ? current : "";
    state.yearFilter = select.value;
  };

  const renderDetail = () => {
    const container = q("#psContent");
    const record = pickRecord();
    const badge = q("#psBadge");
    if (badge) {
      badge.textContent = record
        ? `${formatMonthLabel(record.month_year)} · ${statusLabel[record.status] || record.status}`
        : `${formatMonthLabel(state.month)} · Chưa có phiếu phát hành`;
    }
    if (!record) {
      const latestHint = state.historyRows[0]
        ? `<button id="psJumpLatest" type="button" class="mt-3 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary/90">Xem kỳ mới nhất (${escapeHtml(formatMonthLabel(state.historyRows[0].month_year))})</button>`
        : "";
      container.innerHTML = `
        <div class="rounded-2xl border border-outline-variant/70 bg-white p-8 text-center shadow-sm">
          <p class="text-sm text-on-surface">Không có phiếu lương đã phát hành cho ${escapeHtml(formatMonthLabel(state.month))}.</p>
          <p class="mt-2 text-xs text-on-surface-variant">Vui lòng chọn kỳ lương khác trong bảng lịch sử bên dưới hoặc liên hệ HR/C&amp;B nếu phiếu lương chưa được phát hành.</p>
          ${latestHint}
        </div>`;
      q("#psJumpLatest")?.addEventListener("click", () => {
        const latest = state.historyRows[0];
        if (!latest) return;
        state.month = latest.month_year;
        state.payrollId = latest.id;
        q("#psMonth").value = latest.month_year;
        renderAll();
      });
      return;
    }

    const breakdown = record.salary_breakdown || {};
    const insurance =
      numeric(record.social_insurance) +
      numeric(record.health_insurance) +
      numeric(record.unemployment_insurance);
    const card = (label, value, color) => `
      <div class="rounded-2xl border border-outline-variant/70 bg-white p-4 shadow-sm">
        <p class="text-xs text-on-surface-variant">${escapeHtml(label)}</p>
        <p class="mt-2 text-xl font-bold tabular-nums ${color}">${escapeHtml(value)}đ</p>
      </div>`;
    const publishedDate = formatDateTime(record.published_at || record.updated_at);
    container.innerHTML = `
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        ${card("Tổng thu nhập (Gross)", money(record.gross_salary), "text-primary")}
        ${card("Khấu trừ bảo hiểm", money(insurance), "text-secondary")}
        ${card("Thuế TNCN", money(record.personal_income_tax), "text-amber-700")}
        ${card("Thực lĩnh (Net)", money(record.net_salary), "text-primary")}
      </div>
      <div class="rounded-2xl border border-outline-variant/70 bg-white p-5 shadow-sm">
        <div class="flex flex-wrap items-start justify-between gap-3 border-b border-outline-variant/60 pb-4">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="text-lg font-bold">${escapeHtml(record.full_name)}</h2>
              <span class="rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusClass[record.status] || "border-outline-variant text-on-surface-variant"}">${escapeHtml(statusLabel[record.status] || record.status)}</span>
            </div>
            <p class="mt-1 text-xs text-on-surface-variant">${escapeHtml(record.employee_code)} · ${escapeHtml(record.department_name || "")} · MST ${escapeHtml(record.tax_code || "—")}</p>
            <p class="mt-1 text-xs text-on-surface-variant">Tài khoản ${escapeHtml(record.bank_account || "—")} · ${escapeHtml(record.bank_name || "—")}${publishedDate ? ` · Cập nhật ${escapeHtml(publishedDate)}` : ""}</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button id="psDetail" type="button" class="rounded-xl border border-outline-variant px-3 py-2 text-sm text-on-surface hover:bg-surface-container">Chiết tính</button>
            <button id="psPdf" type="button" class="rounded-xl bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary/90">Tải phiếu PDF</button>
          </div>
        </div>
        <div class="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <h3 class="mb-2 text-xs font-bold uppercase tracking-wider text-primary">Thu nhập</h3>
            <div class="space-y-2 text-sm">
              <div class="flex justify-between"><span class="text-on-surface-variant">Lương ngày công</span><span class="tabular-nums">${money(record.workday_salary)}đ</span></div>
              <div class="flex justify-between"><span class="text-on-surface-variant">Tăng ca (OT)</span><span class="tabular-nums">${money(record.ot_pay_total)}đ</span></div>
              <div class="flex justify-between"><span class="text-on-surface-variant">Phụ cấp thực nhận</span><span class="tabular-nums">${money(record.actual_meal_fuel_allowance ?? breakdown.actual_meal_fuel_allowance ?? breakdown.earnings?.actual_allowance_total)}đ</span></div>
              <div class="flex justify-between border-t border-outline-variant/60 pt-2 font-semibold"><span>Gross</span><span class="tabular-nums text-primary">${money(record.gross_salary)}đ</span></div>
            </div>
          </div>
          <div>
            <h3 class="mb-2 text-xs font-bold uppercase tracking-wider text-secondary">Khấu trừ</h3>
            <div class="space-y-2 text-sm">
              <div class="flex justify-between"><span class="text-on-surface-variant">BHXH (8%)</span><span class="tabular-nums">${money(record.social_insurance)}đ</span></div>
              <div class="flex justify-between"><span class="text-on-surface-variant">BHYT (1.5%)</span><span class="tabular-nums">${money(record.health_insurance)}đ</span></div>
              <div class="flex justify-between"><span class="text-on-surface-variant">BHTN (1%)</span><span class="tabular-nums">${money(record.unemployment_insurance)}đ</span></div>
              <div class="flex justify-between"><span class="text-on-surface-variant">Thuế TNCN</span><span class="tabular-nums">${money(record.personal_income_tax)}đ</span></div>
              <div class="flex justify-between"><span class="text-on-surface-variant">Phạt đi muộn</span><span class="tabular-nums">${money(record.late_penalty)}đ</span></div>
            </div>
          </div>
        </div>
        <div class="mt-4 flex items-center justify-between rounded-xl border border-primary/20 bg-primary/10 px-4 py-3">
          <span class="font-semibold text-primary">Thực lĩnh (Net) · ${escapeHtml(formatMonthLabel(record.month_year))}</span>
          <span class="text-2xl font-bold tabular-nums text-primary">${money(record.net_salary)}đ</span>
        </div>
      </div>`;

    q("#psDetail")?.addEventListener("click", () => openPayrollBreakdownModal(record));
    q("#psPdf")?.addEventListener("click", () => {
      void downloadPayslipPdf(record.id, record.month_year, record.employee_code).catch((error) =>
        setNotice(apiErrorMessage(error), "error"),
      );
    });
  };

  const renderHistory = () => {
    const tbody = q("#psHistoryTableBody");
    const countEl = q("#psHistoryCount");
    const summaryEl = q("#psHistorySummary");
    if (!tbody) return;

    const filtered = state.yearFilter
      ? state.historyRows.filter((row) =>
          String(row.month_year || "").startsWith(`${state.yearFilter}-`),
        )
      : state.historyRows;

    const activeRecord = pickRecord();
    const latestId = state.historyRows[0]?.id ?? null;

    if (countEl) countEl.textContent = `${filtered.length} kỳ`;
    if (summaryEl) {
      const totalNet = filtered.reduce((sum, row) => sum + numeric(row.net_salary), 0);
      summaryEl.innerHTML = filtered.length
        ? `Tổng thực lĩnh${state.yearFilter ? ` năm ${escapeHtml(state.yearFilter)}` : ""}: <strong class="tabular-nums text-primary">${money(totalNet)}đ</strong>`
        : "Chưa có kỳ lương nào được phát hành";
    }

    if (!filtered.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="px-4 py-8 text-center text-sm text-on-surface-variant">
            Chưa có lịch sử lương đã phát hành${state.yearFilter ? ` trong năm ${escapeHtml(state.yearFilter)}` : ""}.
          </td>
        </tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((row) => {
        const isActive = activeRecord && Number(activeRecord.id) === Number(row.id);
        const isLatest = latestId !== null && Number(row.id) === Number(latestId);
        const deductions =
          numeric(row.social_insurance) +
          numeric(row.health_insurance) +
          numeric(row.unemployment_insurance) +
          numeric(row.personal_income_tax) +
          numeric(row.late_penalty);
        const publishedDate = formatDateTime(row.published_at || row.updated_at);
        return `
          <tr data-history-id="${row.id}" class="cursor-pointer transition-colors ${isActive ? "bg-primary/5" : "hover:bg-surface-container-low/70"}">
            <td class="px-3 py-3">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="font-semibold text-on-surface tabular-nums">${escapeHtml(formatMonthLabel(row.month_year))}</span>
                ${isLatest ? '<span class="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">Mới nhất</span>' : ""}
                ${isActive ? '<span class="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">Đang xem</span>' : ""}
              </div>
              ${publishedDate ? `<div class="mt-0.5 text-[11px] text-on-surface-variant">Cập nhật: ${escapeHtml(publishedDate)}</div>` : ""}
            </td>
            <td class="px-3 py-3">
              <span class="rounded-full border px-2 py-0.5 text-xs ${statusClass[row.status] || "border-outline-variant text-on-surface-variant"}">${escapeHtml(statusLabel[row.status] || row.status)}</span>
            </td>
            <td class="px-3 py-3 text-right tabular-nums text-on-surface-variant">${numeric(row.total_payable_days)} / ${numeric(row.standard_days)}</td>
            <td class="px-3 py-3 text-right tabular-nums">${money(row.gross_salary)}đ</td>
            <td class="px-3 py-3 text-right tabular-nums text-amber-700">${money(deductions)}đ</td>
            <td class="px-3 py-3 text-right font-bold tabular-nums text-primary">${money(row.net_salary)}đ</td>
            <td class="px-3 py-3 text-right whitespace-nowrap">
              <button type="button" data-hist-view="${row.id}" class="text-xs font-semibold text-primary hover:underline">Xem</button>
              <button type="button" data-hist-detail="${row.id}" class="ml-3 text-xs text-on-surface-variant hover:text-primary hover:underline">Chiết tính</button>
              <button type="button" data-hist-pdf="${row.id}" class="ml-3 text-xs text-secondary hover:underline">PDF</button>
            </td>
          </tr>`;
      })
      .join("");

    const selectRow = (id) => {
      const found = state.historyRows.find((row) => Number(row.id) === Number(id));
      if (!found) return;
      state.month = found.month_year;
      state.payrollId = found.id;
      state.hasExplicitMonth = true;
      if (q("#psMonth")) q("#psMonth").value = found.month_year;
      renderAll();
      q("#psContent")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    };

    tbody.querySelectorAll("tr[data-history-id]").forEach((tr) => {
      tr.addEventListener("click", (event) => {
        if (event.target.closest("button")) return;
        selectRow(tr.dataset.historyId);
      });
    });

    tbody.querySelectorAll("[data-hist-view]").forEach((btn) => {
      btn.addEventListener("click", () => selectRow(btn.dataset.histView));
    });

    tbody.querySelectorAll("[data-hist-detail]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = state.historyRows.find(
          (row) => Number(row.id) === Number(btn.dataset.histDetail),
        );
        if (found) openPayrollBreakdownModal(found);
      });
    });

    tbody.querySelectorAll("[data-hist-pdf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = state.historyRows.find(
          (row) => Number(row.id) === Number(btn.dataset.histPdf),
        );
        if (!found) return;
        void downloadPayslipPdf(
          found.id,
          found.month_year,
          found.employee_code,
        ).catch((error) => setNotice(apiErrorMessage(error), "error"));
      });
    });
  };

  const renderAll = () => {
    renderDetail();
    renderHistory();
  };

  const reload = async () => {
    const data = await fetchMyPayrollHistory();
    state.historyRows = data.rows || [];
    state.years = data.years || [];
    syncYearOptions();

    if (!state.hasExplicitMonth && state.historyRows.length) {
      const hasCurrent = state.historyRows.some(
        (row) => String(row.month_year) === String(state.month),
      );
      if (!hasCurrent) {
        state.month = state.historyRows[0].month_year;
        state.payrollId = state.historyRows[0].id;
        if (q("#psMonth")) q("#psMonth").value = state.month;
      }
    }
    renderAll();
  };

  const run = async (task) => {
    if (state.busy) return;
    setBusy(true);
    setNotice("");
    try {
      const message = await task();
      await reload();
      if (message) setNotice(message, "success");
    } catch (error) {
      setNotice(apiErrorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  q("#psMonth").value = state.month;
  q("#psMonth").addEventListener("change", (event) => {
    state.month = event.target.value || currentMonth();
    state.payrollId = null;
    state.hasExplicitMonth = true;
    renderAll();
  });
  q("#psYear")?.addEventListener("change", (event) => {
    state.yearFilter = event.target.value || "";
    renderHistory();
  });
  q("#psRefresh")?.addEventListener("click", () => void run(async () => {}));

  const onPayrollNotification = (event) => {
    if (!document.body.contains(root)) {
      window.removeEventListener("hrm:payroll-notification", onPayrollNotification);
      return;
    }
    const item = event.detail;
    const month = item?.payload?.month_year || item?.metadata?.month_year;
    const payrollId = item?.payload?.payroll_id || item?.metadata?.payroll_id;
    if (month) {
      state.month = month;
      state.hasExplicitMonth = true;
      if (q("#psMonth")) q("#psMonth").value = month;
    }
    if (payrollId) state.payrollId = Number(payrollId);
    void reload()
      .then(() => {
        setNotice(
          item?.message ||
            `Bạn vừa nhận được cập nhật lương ${month ? formatMonthLabel(month) : "mới"}.`,
          "success",
        );
      })
      .catch((error) => setNotice(apiErrorMessage(error), "error"));
  };
  window.addEventListener("hrm:payroll-notification", onPayrollNotification);

  void reload().catch((error) => setNotice(apiErrorMessage(error), "error"));
}
