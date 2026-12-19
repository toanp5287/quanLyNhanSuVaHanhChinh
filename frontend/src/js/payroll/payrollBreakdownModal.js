import { escapeHtml, money, numeric } from "./payrollFormat.js";

const line = (label, value, note = "", accent = false) => `
  <div class="flex items-start justify-between gap-4 border-b border-outline-variant/60 py-2 last:border-0">
    <div>
      <p class="text-sm text-on-surface-variant">${escapeHtml(label)}</p>
      ${note ? `<p class="mt-0.5 text-xs text-slate-500">${escapeHtml(note)}</p>` : ""}
    </div>
    <p class="text-sm font-semibold tabular-nums ${accent ? "text-primary" : "text-on-surface"}">${escapeHtml(value)}</p>
  </div>`;

const section = (title, body) => `
  <section class="rounded-2xl border border-outline-variant/70 bg-white p-4 shadow-sm">
    <h3 class="mb-2 text-xs font-bold uppercase tracking-wider text-primary">${escapeHtml(title)}</h3>
    ${body}
  </section>`;

export const openPayrollBreakdownModal = (record = {}) => {
  const b = record.salary_breakdown || {};
  const sheet = record.sheet_row || {};
  const insurance = b.insurance || {};
  const tax = b.tax || {};
  const earnings = b.earnings || {};
  const ot = earnings.ot_pay || {};
  const value = (path) => path.split(".").reduce((acc, part) => acc?.[part], b);
  const allowance = numeric(
    record.actual_meal_fuel_allowance ??
      b.actual_meal_fuel_allowance ??
      earnings.actual_allowance_total ??
      0,
  );
  const gross = numeric(record.gross_salary ?? sheet.gross_salary ?? b.gross_salary);
  const social = numeric(record.social_insurance ?? sheet.social_insurance ?? b.social_insurance);
  const health = numeric(record.health_insurance ?? sheet.health_insurance ?? b.health_insurance);
  const unemployment = numeric(
    record.unemployment_insurance ?? sheet.unemployment_insurance ?? b.unemployment_insurance,
  );
  const totalInsurance = social + health + unemployment;
  const taxable = numeric(record.taxable_income ?? sheet.taxable_income ?? b.taxable_income);
  const assessable = numeric(
    record.assessable_income ?? sheet.assessable_income ?? b.assessable_income,
  );
  const taxAmount = numeric(
    record.personal_income_tax ?? sheet.personal_income_tax ?? b.personal_income_tax,
  );
  const penalty = numeric(record.late_penalty ?? sheet.late_penalty ?? b.late_penalty);
  const net = numeric(record.net_salary ?? sheet.net_salary ?? b.estimated_net_salary);
  const standardDays = numeric(value("standard_workdays") ?? record.standard_days);
  const payableDays = numeric(value("payable_workdays") ?? record.total_payable_days);
  const bracket = tax.bracket || b.tax_bracket || "Biểu thuế lũy tiến 5 bậc";

  document.getElementById("hrmPayrollBreakdownModal")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "hrmPayrollBreakdownModal";
  overlay.className =
    "fixed inset-0 z-[280] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm";
  overlay.innerHTML = `
    <div class="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-outline-variant bg-white text-on-surface shadow-2xl">
      <div class="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-outline-variant/70 bg-white/95 px-6 py-4 backdrop-blur">
        <div>
          <p class="text-xs font-semibold uppercase tracking-wider text-primary">Giải trình chiết tính lương</p>
          <h2 class="mt-1 text-lg font-bold text-on-surface">${escapeHtml(record.full_name)} · ${escapeHtml(record.employee_code)}</h2>
          <p class="mt-1 text-xs text-on-surface-variant">Kỳ lương ${escapeHtml(record.month_year)} · ${escapeHtml(bracket)}</p>
        </div>
        <button type="button" data-close-payroll-modal class="rounded-lg border border-outline-variant px-2 py-1 text-on-surface-variant hover:bg-surface-container" aria-label="Đóng">✕</button>
      </div>
      <div class="space-y-4 bg-surface p-6">
        ${section(
          "1. Dữ liệu đầu vào",
          line("Lương cơ bản", `${money(record.base_salary ?? b.base_salary)}đ`) +
            line("Ngày công chuẩn / hưởng lương", `${standardDays} / ${payableDays} ngày`) +
            line(
              "Tỷ lệ hưởng phụ cấp",
              `${Math.min(1, standardDays ? payableDays / standardDays : 0).toFixed(4)}`,
              `work_ratio = MIN(1, ${payableDays}/${standardDays || 1})`,
            ) +
            line("Giờ công", `${money(numeric(b.hourly_rate))}đ/giờ`, "base_salary / standard_days / 8") +
            line("Ngày nghỉ không lương", `${numeric(b.unpaid_days ?? Math.max(0, standardDays - payableDays))} ngày`) +
            line("Loại hợp đồng", b.contract_type || (numeric(record.base_salary) ? "OFFICIAL" : "—")),
        )}
        ${section(
          "2. Thu nhập",
          line("Lương theo ngày công", `${money(record.workday_salary ?? b.workday_salary)}đ`, `${money(record.base_salary ?? b.base_salary)} / ${standardDays} × ${payableDays}`) +
            line("OT 150%", `${money(ot.ot_150?.amount ?? 0)}đ`, `${numeric(ot.ot_150?.hours)} giờ × 1.5`) +
            line("OT 200%", `${money(ot.ot_200?.amount ?? 0)}đ`, `${numeric(ot.ot_200?.hours)} giờ × 2.0`) +
            line("OT 300%", `${money(ot.ot_300?.amount ?? 0)}đ`, `${numeric(ot.ot_300?.hours)} giờ × 3.0`) +
            line("Phần OT miễn thuế", `${money(record.ot_non_tax ?? sheet.ot_non_tax ?? b.ot_non_tax)}đ`, "OT 150% × 0.5 + OT 200% × 1 + OT 300% × 2") +
            line("Phụ cấp thực nhận", `${money(allowance)}đ`, "meal_fuel_allowance × work_ratio") +
            line("Thưởng / khoản khác", `${money(b.bonus ?? 0)}đ`) +
            line("Tổng thu nhập (Gross)", `${money(gross)}đ`, "", true),
        )}
        ${section(
          "3. Bảo hiểm bắt buộc",
          line("BHXH 8%", `${money(social)}đ`) +
            line("BHYT 1.5%", `${money(health)}đ`) +
            line("BHTN 1%", `${money(unemployment)}đ`) +
            line(
              "Tổng khấu trừ bảo hiểm",
              `${money(totalInsurance)}đ`,
              totalInsurance === 0
                ? insurance.exemption_reason || b.insurance_exemption_reason || ""
                : "",
              true,
            ),
        )}
        ${section(
          "4. Thuế TNCN",
          line("Thu nhập chịu thuế", `${money(taxable)}đ`, "Gross − phụ cấp ăn trưa/xăng xe − OT miễn thuế") +
            line("Trừ bảo hiểm", `-${money(totalInsurance)}đ`) +
            line("Giảm trừ bản thân", `-${money(tax.personal_deduction ?? 15500000)}đ`) +
            line(
              `Giảm trừ người phụ thuộc (${numeric(tax.dependent_count ?? b.dependents_count)} người)`,
              `-${money(tax.dependent_deduction ?? numeric(tax.dependent_count ?? b.dependents_count) * 6200000)}đ`,
            ) +
            line("Thu nhập tính thuế", `${money(assessable)}đ`) +
            line("Thuế TNCN", `${money(taxAmount)}đ`, bracket, true),
        )}
        ${section(
          "5. Thực lĩnh",
          line("Phạt đi muộn", `-${money(penalty)}đ`) +
            line("Thực lĩnh", `${money(net)}đ`, "Gross − bảo hiểm − thuế − phạt muộn", true) +
            line("Lương dự kiến", `${money(record.estimated_net_salary)}đ`) +
            line("Chênh lệch", `${money(record.diff_amount ?? net - numeric(record.estimated_net_salary))}đ`, "net_salary − estimated_net_salary"),
        )}
      </div>
    </div>`;

  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
  };
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target.closest("[data-close-payroll-modal]")) close();
  });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(overlay);
  return close;
};
