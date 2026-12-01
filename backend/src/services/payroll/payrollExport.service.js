import { existsSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const CSV_HEADERS = [
  "STT",
  "Mã NV",
  "Họ và tên",
  "Số tài khoản",
  "Ngân hàng",
  "Ngày công chuẩn",
  "Ngày công hưởng lương",
  "Lương cơ bản",
  "Lương theo ngày công",
  "Tiền tăng ca (OT)",
  "Phụ cấp thực nhận",
  "Tổng thu nhập (Gross)",
  "Bảo hiểm NLĐ (10.5%)",
  "Thu nhập chịu thuế",
  "Thu nhập tính thuế",
  "Thuế TNCN",
  "Phạt đi muộn",
  "Thực lĩnh (Net)",
  "Lương dự kiến",
  "Chênh lệch",
  "Trạng thái",
];

const STATUS_LABELS = {
  DRAFT_IMPORTED: "Bản nháp",
  PUBLISHED: "Đã phát hành",
  PAID: "Đã chi trả",
};

const numeric = (value) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const money = (value) =>
  numeric(value).toLocaleString("vi-VN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char],
  );

const csvCell = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;

const allowanceActual = (record) => {
  const breakdown = record.salary_breakdown || record.raw_payload_json?.breakdown || {};
  return numeric(
    record.actual_meal_fuel_allowance ??
      breakdown.actual_meal_fuel_allowance ??
      breakdown.earnings?.actual_allowance_total ??
      breakdown.earnings?.allowances?.reduce(
        (sum, item) => sum + numeric(item.actual_amount ?? item.amount),
        0,
      ) ?? 0,
  );
};

export const buildPayrollExcelCsv = (rows = [], monthYear = "") => {
  const lines = [
    CSV_HEADERS.map(csvCell).join(","),
    ...rows.map((row, index) =>
      [
        index + 1,
        row.employee_code,
        row.full_name,
        row.bank_account,
        row.bank_name,
        row.standard_days,
        row.total_payable_days,
        money(row.base_salary),
        money(row.workday_salary),
        money(row.ot_pay_total),
        money(allowanceActual(row)),
        money(row.gross_salary),
        money(
          numeric(row.social_insurance) +
            numeric(row.health_insurance) +
            numeric(row.unemployment_insurance),
        ),
        money(row.taxable_income),
        money(row.assessable_income),
        money(row.personal_income_tax),
        money(row.late_penalty),
        money(row.net_salary),
        money(row.estimated_net_salary),
        money(row.diff_amount),
        STATUS_LABELS[row.status] || row.status,
      ]
        .map(csvCell)
        .join(","),
    ),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
};

const resolveChromeExecutable = () => {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe")
      : null,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "Microsoft", "Edge", "Application", "msedge.exe")
      : null,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) || null;
};

const payslipHtml = (record) => {
  const breakdown = record.salary_breakdown || {};
  const insurance = breakdown.insurance || {};
  const tax = breakdown.tax || {};
  const deductions = breakdown.deductions || {};
  const net = numeric(record.net_salary);
  const month = String(record.month_year || "");
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8" /><title>Phiếu lương ${escapeHtml(month)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; color: #0f172a; font-size: 12px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #0f766e; padding-bottom: 14px; margin-bottom: 18px; }
  .company { font-size: 18px; font-weight: 700; color: #0f766e; }
  .company small { display: block; font-size: 11px; font-weight: 400; color: #475569; margin-top: 4px; }
  .title { text-align: right; }
  .title h1 { margin: 0; font-size: 20px; letter-spacing: 1px; }
  .title p { margin: 4px 0 0; color: #475569; }
  .badge { display: inline-block; margin-top: 6px; padding: 3px 10px; border-radius: 10px; background: #ccfbf1; color: #115e59; font-weight: 600; font-size: 10px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 26px; margin-bottom: 18px; }
  .item { display: flex; gap: 8px; border-bottom: 1px dashed #cbd5e1; padding: 5px 0; }
  .item span:first-child { width: 128px; color: #64748b; }
  .item span:last-child { font-weight: 600; }
  h2 { font-size: 13px; margin: 0 0 8px; color: #0f766e; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
  th, td { border: 1px solid #e2e8f0; padding: 7px 9px; text-align: left; }
  th { background: #f1f5f9; font-weight: 600; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .total td { background: #f8fafc; font-weight: 700; }
  .net { display: flex; justify-content: space-between; align-items: center; background: #0f766e; color: white; padding: 14px 18px; border-radius: 8px; }
  .net strong { font-size: 20px; font-variant-numeric: tabular-nums; }
  .note { margin-top: 16px; color: #64748b; font-size: 10px; line-height: 1.6; }
  .sign { display: flex; justify-content: space-between; margin-top: 42px; }
  .sign div { text-align: center; width: 40%; }
  .sign b { display: block; margin-bottom: 34px; }
</style></head>
<body>
  <div class="header">
    <div class="company">HR MANAGEMENT<small>Phòng Nhân sự &amp; Hành chính · Phiếu thanh toán lương</small></div>
    <div class="title"><h1>PHIẾU LƯƠNG</h1><p>Kỳ lương: ${escapeHtml(month)}</p><span class="badge">${escapeHtml(STATUS_LABELS[record.status] || record.status)}</span></div>
  </div>
  <div class="grid">
    <div class="item"><span>Mã nhân viên</span><span>${escapeHtml(record.employee_code)}</span></div>
    <div class="item"><span>Họ và tên</span><span>${escapeHtml(record.full_name)}</span></div>
    <div class="item"><span>Phòng ban</span><span>${escapeHtml(record.department_name)}</span></div>
    <div class="item"><span>Chức vụ</span><span>${escapeHtml(record.position_name)}</span></div>
    <div class="item"><span>Mã số thuế</span><span>${escapeHtml(record.tax_code)}</span></div>
    <div class="item"><span>Hợp đồng</span><span>${escapeHtml(insurance.contract_type || breakdown.contract_type)}</span></div>
    <div class="item"><span>Số tài khoản</span><span>${escapeHtml(record.bank_account)}</span></div>
    <div class="item"><span>Ngân hàng</span><span>${escapeHtml(record.bank_name)}</span></div>
  </div>
  <h2>1. Thu nhập</h2>
  <table><thead><tr><th>Khoản mục</th><th class="num">Số tiền (VNĐ)</th></tr></thead><tbody>
    <tr><td>Lương theo ngày công (${escapeHtml(breakdown.total_payable_days ?? record.total_payable_days)}/${escapeHtml(breakdown.standard_days ?? record.standard_days)} ngày)</td><td class="num">${money(record.workday_salary)}</td></tr>
    <tr><td>Tiền tăng ca (OT)</td><td class="num">${money(record.ot_pay_total)}</td></tr>
    <tr><td>Phụ cấp thực nhận</td><td class="num">${money(allowanceActual(record))}</td></tr>
    <tr><td>Thưởng / khoản khác</td><td class="num">${money(record.bonus ?? breakdown.bonus)}</td></tr>
    <tr class="total"><td>Tổng thu nhập (Gross)</td><td class="num">${money(record.gross_salary)}</td></tr>
  </tbody></table>
  <h2>2. Khấu trừ</h2>
  <table><thead><tr><th>Khoản mục</th><th class="num">Số tiền (VNĐ)</th></tr></thead><tbody>
    <tr><td>Bảo hiểm NLĐ (10.5%)</td><td class="num">${money(insurance.total)}</td></tr>
    <tr><td>Thuế TNCN (${escapeHtml(tax.bracket || "theo biểu lũy tiến")})</td><td class="num">${money(record.personal_income_tax)}</td></tr>
    <tr><td>Phạt đi muộn</td><td class="num">${money(record.late_penalty)}</td></tr>
    ${insurance.exemption_reason ? `<tr><td colspan="2">Ghi chú bảo hiểm: ${escapeHtml(insurance.exemption_reason)}</td></tr>` : ""}
  </tbody></table>
  <div class="net"><span>THỰC LĨNH (NET)</span><strong>${money(net)} đ</strong></div>
  <p class="note">Thu nhập chịu thuế: ${money(record.taxable_income)} đ · Thu nhập tính thuế: ${money(record.assessable_income)} đ · Giảm trừ bản thân ${money(tax.personal_deduction || 15500000)} đ${numeric(tax.dependent_count) ? ` · Giảm trừ ${numeric(tax.dependent_count)} người phụ thuộc: ${money(tax.dependent_deduction)} đ` : ""}.<br/>Phiếu lương được tính tự động từ hệ thống và đối chiếu qua Google Sheets. Số liệu lương dự kiến: ${money(record.estimated_net_salary)} đ · Chênh lệch: ${money(record.diff_amount)} đ.</p>
  <div class="sign"><div><b>Người lập</b>(Ký và ghi rõ họ tên)</div><div><b>Người nhận lương</b>(Ký và ghi rõ họ tên)</div></div>
</body></html>`;
};

export const renderPayslipPdfBuffer = async (record) => {
  const executablePath = resolveChromeExecutable();
  if (!executablePath)
    throw new Error(
      "Không tìm thấy Chrome/Edge để xuất PDF. Đặt CHROME_PATH trong file .env của backend.",
    );
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(payslipHtml(record), { waitUntil: "load" });
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "10mm", right: "10mm", bottom: "10mm", left: "10mm" },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
};
