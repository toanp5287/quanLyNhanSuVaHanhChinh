import api from "../services/api.js";

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char],
  );
const finiteNumber = (value) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const money = (value) => finiteNumber(value).toLocaleString("vi-VN");
const num = (value, suffix = "") => `${finiteNumber(value)}${suffix}`;

const row = (label, value, strong = false, note = "", accent = false) => `
  <div class="flex items-start justify-between gap-4 border-b border-outline-variant/60 py-2 last:border-0">
    <div>
      <p class="text-sm text-on-surface-variant">${escapeHtml(label)}</p>
      ${note ? `<p class="mt-0.5 text-xs text-slate-500">${escapeHtml(note)}</p>` : ""}
    </div>
    <p class="text-sm font-semibold tabular-nums ${accent || strong ? "text-primary" : "text-on-surface"}">${escapeHtml(value)}</p>
  </div>`;

const listRows = (items, nameKey) =>
  items?.length
    ? items
        .map(
          (item) =>
            `<li class="flex justify-between gap-4 py-1"><span class="text-on-surface-variant">${escapeHtml(item[nameKey] || "Khoản mục")}</span><span class="font-semibold tabular-nums text-on-surface">${money(item.actual_amount ?? item.amount)}đ</span></li>`,
        )
        .join("")
    : '<li class="text-slate-500">Không có</li>';

const penaltyItems = (items = []) =>
  items.length
    ? `<table class="mt-2 w-full text-xs"><thead class="bg-surface-container-low text-on-surface-variant"><tr><th class="px-2 py-1 text-left">Ngày</th><th class="px-2 py-1 text-right">Muộn</th><th class="px-2 py-1 text-right">Tiền phạt</th><th class="px-2 py-1 text-left">Ghi chú</th></tr></thead><tbody>${items
        .map(
          (item) =>
            `<tr class="border-b border-outline-variant/50"><td class="px-2 py-1">${escapeHtml(item.date)}</td><td class="px-2 py-1 text-right tabular-nums">${num(item.late_minutes, "p")}</td><td class="px-2 py-1 text-right font-semibold tabular-nums text-amber-700">${money(item.amount)}đ</td><td class="px-2 py-1">${escapeHtml(item.note)}</td></tr>`,
        )
        .join("")}</tbody></table>`
    : '<p class="mt-2 text-xs text-slate-500">Không có lượt đi muộn bị phạt.</p>';

const cutDays = (items = []) =>
  items.length
    ? `<table class="mt-2 w-full text-xs"><thead class="bg-surface-container-low text-on-surface-variant"><tr><th class="px-2 py-1 text-left">Ngày</th><th class="px-2 py-1 text-right">Muộn</th><th class="px-2 py-1 text-right">Công gốc</th><th class="px-2 py-1 text-right">Công thực</th><th class="px-2 py-1 text-left">Ghi chú</th></tr></thead><tbody>${items
        .map(
          (item) =>
            `<tr class="border-b border-outline-variant/50"><td class="px-2 py-1">${escapeHtml(item.date)}</td><td class="px-2 py-1 text-right tabular-nums">${num(item.late_minutes, "p")}</td><td class="px-2 py-1 text-right tabular-nums">${num(item.base_workday)}</td><td class="px-2 py-1 text-right font-semibold tabular-nums text-amber-700">${num(item.final_workday)}</td><td class="px-2 py-1">${escapeHtml(item.note)}</td></tr>`,
        )
        .join("")}</tbody></table>`
    : '<p class="mt-2 text-xs text-slate-500">Không có ngày bị trừ công.</p>';

export const renderSalaryDetailDrawer = (data, onClose = null) => {
  const breakdown = data.salary_breakdown;
  const earnings = breakdown?.earnings || {};
  const deductions = breakdown?.deductions || {};
  const insurance = breakdown?.insurance || {};
  const tax = breakdown?.tax || {};
  const otPay = earnings.ot_pay || {};
  const unpaidDays = finiteNumber(breakdown?.unpaid_days);
  const exemptionReason =
    insurance.exemption_reason ||
    breakdown?.insurance_exemption_reason ||
    (unpaidDays >= 14 ? "Miễn đóng do nghỉ không lương từ 14 ngày" : "");
  const insuranceTotal = finiteNumber(
    insurance.total ??
      (breakdown ? breakdown.total_insurance : deductions.insurance_and_tax),
  );
  const taxTotal = finiteNumber(
    tax.personal_income_tax ??
      (breakdown ? breakdown.personal_income_tax : deductions.insurance_and_tax) -
        insuranceTotal,
  );
  document.getElementById("hrmSalaryDetailDrawer")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "hrmSalaryDetailDrawer";
  overlay.className =
    "fixed inset-0 z-[260] flex justify-end bg-slate-900/45 backdrop-blur-sm";
  overlay.innerHTML = `
    <div class="h-full w-full max-w-2xl overflow-y-auto border-l border-outline-variant bg-white text-on-surface shadow-2xl">
      <div class="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-outline-variant/70 bg-white/95 px-6 py-4 backdrop-blur">
        <div>
          <p class="text-xs font-semibold uppercase tracking-wider text-primary">Chi tiết lương dự kiến</p>
          <h2 class="mt-1 text-lg font-bold text-on-surface">${escapeHtml(data.full_name)} · ${escapeHtml(data.employee_code)}</h2>
          <p class="mt-1 text-xs text-on-surface-variant">${escapeHtml(data.department_name || "")} · Kỳ công ${escapeHtml(data.month_year)}</p>
        </div>
        <button type="button" data-close-drawer class="rounded-lg border border-outline-variant px-2 py-1 text-on-surface-variant hover:bg-surface-container" aria-label="Đóng">✕</button>
      </div>
      <div class="space-y-5 p-6">
        <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div class="rounded-2xl border border-outline-variant/70 bg-surface-container-low p-3"><p class="text-xs text-on-surface-variant">Lương cơ bản</p><p class="mt-1 font-bold tabular-nums text-on-surface">${money(breakdown?.base_salary)}đ</p></div>
          <div class="rounded-2xl border border-outline-variant/70 bg-surface-container-low p-3"><p class="text-xs text-on-surface-variant">Công chuẩn / thực</p><p class="mt-1 font-bold tabular-nums text-on-surface">${num(breakdown?.standard_workdays)} / ${num(breakdown?.actual_workdays)}</p></div>
          <div class="rounded-2xl border border-outline-variant/70 bg-surface-container-low p-3"><p class="text-xs text-on-surface-variant">Tổng thu nhập</p><p class="mt-1 font-bold tabular-nums text-on-surface">${money(earnings.total_earnings)}đ</p></div>
          <div class="rounded-2xl border border-primary/20 bg-primary/10 p-3"><p class="text-xs text-primary">Thực lĩnh dự kiến</p><p class="mt-1 font-bold tabular-nums text-primary">${money(breakdown?.estimated_net_salary ?? data.estimated_net_salary)}đ</p></div>
        </div>

        <section class="rounded-2xl border border-outline-variant/70 bg-white p-4 shadow-sm">
          <h3 class="mb-2 text-xs font-bold uppercase tracking-wider text-primary">Thu nhập</h3>
          ${row("Lương theo công thực", `${money(earnings.workday_salary)}đ`, false, `${money(breakdown?.base_salary)} ÷ ${num(breakdown?.standard_workdays)} × ${num(breakdown?.payable_workdays ?? breakdown?.actual_workdays)} công`)}
          ${row("OT 150%", `${num(otPay.ot_150?.hours, "h")} · ${money(otPay.ot_150?.amount)}đ`)}
          ${row("OT 200%", `${num(otPay.ot_200?.hours, "h")} · ${money(otPay.ot_200?.amount)}đ`)}
          ${row("OT 300%", `${num(otPay.ot_300?.hours, "h")} · ${money(otPay.ot_300?.amount)}đ`)}
          ${row("Phần OT miễn thuế TNCN", `${money(otPay.non_tax ?? breakdown?.ot_non_tax)}đ`)}
          <div class="mt-3"><p class="mb-1 text-xs font-semibold text-on-surface-variant">Phụ cấp (theo tỷ lệ công hưởng lương)</p><ul class="list-none">${listRows(earnings.allowances, "name")}</ul></div>
          <div class="mt-3"><p class="mb-1 text-xs font-semibold text-on-surface-variant">Thưởng</p><ul class="list-none">${listRows(earnings.bonuses, "name")}</ul></div>
          ${row("Tổng thu nhập", `${money(earnings.total_earnings)}đ`, true)}
        </section>

        <section class="rounded-2xl border border-outline-variant/70 bg-white p-4 shadow-sm">
          <h3 class="mb-2 text-xs font-bold uppercase tracking-wider text-secondary">Khấu trừ</h3>
          ${row("Khấu trừ BHXH, BHYT, BHTN (10.5%)", `${money(insuranceTotal)}đ`, false, exemptionReason)}
          ${row("Thuế TNCN tạm tính", `${money(taxTotal)}đ`, false, tax.bracket || breakdown?.tax_bracket || "")}
          ${row("Phạt đi muộn", `${num(deductions.late_penalty?.count)} lần · ${money(deductions.late_penalty?.total)}đ`)}
          ${penaltyItems(deductions.late_penalty?.items)}
          <div class="mt-4"><p class="text-xs font-semibold text-on-surface-variant">Ngày bị trừ công</p>${cutDays(deductions.workday_cut_days)}</div>
          <div class="mt-4"><p class="mb-1 text-xs font-semibold text-on-surface-variant">Kỷ luật / khấu trừ khác</p><ul class="list-none">${listRows(deductions.other_disciplines, "name")}</ul></div>
          ${row("Tổng khấu trừ", `${money(deductions.total_deductions)}đ`, true)}
        </section>

        <div class="flex items-center justify-between rounded-2xl border border-primary/20 bg-primary/10 p-4">
          <span class="font-semibold text-primary">Thực lĩnh dự kiến</span>
          <span class="text-xl font-bold tabular-nums text-primary">${money(breakdown?.estimated_net_salary ?? data.estimated_net_salary)}đ</span>
        </div>
        ${breakdown ? "" : '<p class="text-xs text-amber-700">Kỳ công chưa có chi tiết lương. Hãy chạy “Tính lại công &amp; lương”.</p>'}
      </div>
    </div>`;

  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
    if (typeof onClose === "function") onClose();
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
  };
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target.closest("[data-close-drawer]")) close();
  });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(overlay);
  return close;
};

export const openSalaryDetailDrawer = async (id) => {
  const res = await api.get(`/timesheets/${id}/salary-detail`);
  return renderSalaryDetailDrawer(res.data?.data || {});
};

export const openMySalaryDetailDrawer = async (month) => {
  const res = await api.get("/timesheets/my/salary-detail", {
    params: month ? { month } : {},
  });
  return renderSalaryDetailDrawer(res.data?.data || {});
};
