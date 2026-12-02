import payslipHtml from "../pages/bang-luong.html?raw";
import { getCurrentUser } from "../services/auth.service.js";
import {
  downloadPayrollExcel,
  downloadPayslipPdf,
  fetchPayroll,
  markPayrollPaid,
  publishPayroll,
  syncPayroll,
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

export function initBangLuong(user = getCurrentUser()) {
  const main = document.querySelector("main");
  if (!main) return;
  const doc = new DOMParser().parseFromString(payslipHtml, "text/html");
  main.replaceChildren(doc.getElementById("payrollWorkspace"));
  const root = document.getElementById("payrollWorkspace");
  if (!root) return;
  const q = (selector) => root.querySelector(selector);
  const state = {
    month: currentMonth(),
    rows: [],
    summary: {},
    lockedCount: 0,
    needsSync: false,
    busy: false,
  };

  const setNotice = (message = "", type = "info") => {
    const box = q("#prNotice");
    if (!message) {
      box.className = "hidden";
      box.textContent = "";
      return;
    }
    box.className = `rounded-xl px-4 py-3 text-sm ${NOTICE_STYLES[type] || NOTICE_STYLES.info}`;
    box.textContent = message;
  };

  const setBusy = (busy) => {
    state.busy = busy;
    root.querySelectorAll("button, input").forEach((element) => {
      element.disabled = busy;
    });
  };

  const renderKpi = () => {
    const s = state.summary || {};
    const cards = [
      ["Tổng quỹ lương Gross", money(s.gross), "text-primary"],
      ["Tổng bảo hiểm (10.5%)", money(s.insurance), "text-secondary"],
      ["Tổng thuế TNCN", money(s.tax), "text-amber-700"],
      ["Tổng thực lĩnh Net", money(s.net), "text-primary"],
    ];
    q("#prKpi").innerHTML = cards
      .map(
        ([label, value, color]) => `
        <div class="rounded-2xl border border-outline-variant/70 bg-white p-4 shadow-sm">
          <p class="text-xs text-on-surface-variant">${escapeHtml(label)}</p>
          <p class="mt-2 text-2xl font-bold tabular-nums ${color}">${escapeHtml(value)}đ</p>
        </div>`,
      )
      .join("");
  };

  const renderTable = () => {
    const body = q("#prTableBody");
    if (!state.rows.length) {
      const message = state.lockedCount
        ? `Đã có ${state.lockedCount} kỳ công LOCKED trong tháng này. Bấm “Tính lương &amp; Thuế (Sheets)” để tạo bảng lương.`
        : 'Chưa có bảng lương cho kỳ này. Chọn tháng đã khóa sổ rồi bấm “Tính lương &amp; Thuế (Sheets)”.';
      body.innerHTML = `<tr><td colspan="10" class="px-4 py-10 text-center text-sm text-on-surface-variant">${message}</td></tr>`;
      return;
    }
    body.innerHTML = state.rows
      .map((row) => {
        const insurance =
          numeric(row.social_insurance) +
          numeric(row.health_insurance) +
          numeric(row.unemployment_insurance);
        const diff = numeric(row.diff_amount);
        return `<tr class="hover:bg-surface-container-low/60">
          <td class="px-4 py-3"><div class="font-semibold text-on-surface">${escapeHtml(row.full_name)}</div><div class="text-xs text-on-surface-variant">${escapeHtml(row.employee_code)}</div></td>
          <td class="px-3 py-3 text-right tabular-nums">${numeric(row.total_payable_days)} / ${numeric(row.standard_days)}</td>
          <td class="px-3 py-3 text-right tabular-nums">${money(row.gross_salary)}đ</td>
          <td class="px-3 py-3 text-right tabular-nums">${money(insurance)}đ</td>
          <td class="px-3 py-3 text-right tabular-nums">${money(row.personal_income_tax)}đ</td>
          <td class="px-3 py-3 text-right tabular-nums text-amber-700">${money(row.late_penalty)}đ</td>
          <td class="px-3 py-3 text-right font-bold tabular-nums text-primary">${money(row.net_salary)}đ</td>
          <td class="px-3 py-3 text-right tabular-nums ${Math.abs(diff) > 1 ? "text-error" : "text-slate-500"}">${money(diff)}đ</td>
          <td class="px-3 py-3"><span class="rounded-full border px-2 py-1 text-xs ${statusClass[row.status] || "border-outline-variant text-on-surface-variant"}">${escapeHtml(statusLabel[row.status] || row.status)}</span></td>
          <td class="px-3 py-3 text-right whitespace-nowrap">
            <button type="button" data-detail="${row.id}" class="text-xs text-primary hover:underline">Chiết tính</button>
            <button type="button" data-pdf="${row.id}" class="ml-3 text-xs text-secondary hover:underline">PDF</button>
          </td>
        </tr>`;
      })
      .join("");
  };

  const reload = async () => {
    const data = await fetchPayroll(state.month);
    state.rows = data.rows || [];
    state.summary = data.summary || {};
    state.lockedCount = Number(data.locked_count || 0);
    state.needsSync = Boolean(data.needs_sync);
    const sheetLink = q("#prOpenSheet");
    if (data.spreadsheet_url) sheetLink.href = data.spreadsheet_url;
    else sheetLink.classList.add("pointer-events-none", "opacity-40");
    q("#prRoleBadge").textContent = `${state.month} · ${state.rows.length} nhân viên`;
    renderKpi();
    renderTable();
    if (state.needsSync)
      setNotice(
        `Đã có ${state.lockedCount} kỳ công LOCKED. Bấm “Tính lương & Thuế (Sheets)” để tạo bảng lương.`,
        "info",
      );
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

  q("#prMonth").value = state.month;
  q("#prMonth").addEventListener("change", (event) => {
    state.month = event.target.value || currentMonth();
    void run(reload);
  });
  q("#prRefresh")?.addEventListener("click", () => void run(reload));

  q("#prSync")?.addEventListener("click", () =>
    void run(async () => {
      const result = await syncPayroll(state.month);
      const mismatch = result.mismatches?.length || 0;
      return `Đã tính ${result.count || 0} phiếu qua Google Sheets${mismatch ? ` · ${mismatch} phiếu chênh lệch > 1đ` : " · đối chiếu 0đ"}.`;
    }),
  );

  q("#prExport")?.addEventListener("click", () =>
    void run(async () => {
      await downloadPayrollExcel(state.month);
      return "Đã tải bảng lương CSV (UTF-8 BOM).";
    }),
  );

  q("#prPublish")?.addEventListener("click", () =>
    void run(async () => {
      if (!state.rows.length) {
        return `Chưa có bảng lương cho tháng ${state.month}. Hãy bấm “Tính lương & Thuế (Sheets)” trước.`;
      }
      const draftCount = state.rows.filter((row) => row.status === "DRAFT_IMPORTED").length;
      const publishedCount = state.rows.filter((row) => row.status === "PUBLISHED").length;
      if (draftCount > 0) {
        if (!window.confirm(`Phát hành ${draftCount} phiếu lương bản nháp tháng ${state.month}?`))
          return "Đã hủy thao tác.";
        const result = await publishPayroll(state.month);
        return `Đã phát hành ${result.count || 0} phiếu lương, gửi ${result.notified || 0} thông báo.`;
      }
      if (publishedCount > 0) {
        if (
          !window.confirm(
            `Tất cả ${publishedCount} phiếu lương tháng ${state.month} đã ở trạng thái Đã phát hành. Bạn có muốn gửi lại thông báo cho nhân viên không?`,
          )
        ) {
          return "Đã hủy thao tác.";
        }
        const result = await publishPayroll(state.month, { resend: true });
        return `Đã gửi lại thông báo phiếu lương tháng ${state.month} (${result.count || 0} phiếu, gửi ${result.notified || 0} thông báo).`;
      }
      return `Tất cả phiếu lương tháng ${state.month} đã ở trạng thái Đã chi trả.`;
    }),
  );

  q("#prMarkPaid")?.addEventListener("click", () =>
    void run(async () => {
      if (!window.confirm(`Xác nhận đã chi trả lương tháng ${state.month}?`))
        return "Đã hủy thao tác.";
      const result = await markPayrollPaid(state.month);
      return `Đã cập nhật ${result.count || 0} phiếu sang trạng thái đã chi trả.`;
    }),
  );

  q("#prTableBody")?.addEventListener("click", (event) => {
    const detail = event.target.closest("[data-detail]");
    const pdf = event.target.closest("[data-pdf]");
    if (detail) {
      const record = state.rows.find((row) => String(row.id) === detail.dataset.detail);
      if (record) openPayrollBreakdownModal(record);
    }
    if (pdf) {
      const record = state.rows.find((row) => String(row.id) === pdf.dataset.pdf);
      if (record)
        void downloadPayslipPdf(record.id, record.month_year, record.employee_code).catch((error) =>
          setNotice(apiErrorMessage(error), "error"),
        );
    }
  });

  void reload().catch((error) => setNotice(apiErrorMessage(error), "error"));
}
