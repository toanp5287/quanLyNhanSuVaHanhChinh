import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { google } from "googleapis";

const MODULE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const TAB_CONFIG = "Cấu Hình Luật VN";
const TAB_INPUT = "Dữ Liệu Chấm Công";
const TAB_OUTPUT = "Bảng Lương Chi Tiết";

const INPUT_HEADERS = [
  "employee_code",
  "full_name",
  "contract_type",
  "base_salary",
  "insurance_salary",
  "meal_cash_allowance",
  "fuel_allowance",
  "position_allowance",
  "other_allowance",
  "dependents_count",
  "standard_days",
  "total_payable_days",
  "ot_hours_150",
  "ot_hours_200",
  "ot_hours_300",
  "night_hours",
  "late_penalty",
  "bonus",
];

const OUTPUT_HEADERS = [
  "employee_code",
  "full_name",
  "workday_salary",
  "ot_pay_total",
  "ot_non_tax",
  "night_pay",
  "gross_salary",
  "social_insurance",
  "health_insurance",
  "unemployment_insurance",
  "taxable_income",
  "assessable_income",
  "personal_income_tax",
  "late_penalty",
  "net_salary",
];

const OUTPUT_FIELDS = OUTPUT_HEADERS;

const buildConfigRows = (law = {}) => [
  ["Chỉ số", "Giá trị", "Ghi chú"],
  ["Chế độ", "CHỈ_GHI_KẾT_QUẢ_BACKEND", "Google Sheets không tự tính công thức"],
  ["Effective from", law.effectiveFrom || law.effective_from || "", "Ngày hiệu lực bộ luật"],
  ["Trần BHXH/BHYT", law.socialHealthCap ?? "", "Backend đã clamp theo luật"],
  ["Ngưỡng khấu trừ 10%", law.probationTaxThreshold ?? "", "Tổng chi trả >= ngưỡng"],
  [
    "Trần ăn ca tiền mặt miễn thuế",
    law.mealCashExemptLimit == null ? "KHONG_GIOI_HAN" : law.mealCashExemptLimit,
    "Phần vượt đã tính vào TNCT",
  ],
  ["Giảm trừ bản thân", law.personalDeduction ?? "", "Tháng"],
  ["Giảm trừ NPT", law.dependentDeduction ?? "", "Người/tháng"],
  ["Vùng & sàn/trần", JSON.stringify(law.regions || {}), "Snapshot cấu hình vùng"],
  ["Biểu thuế", JSON.stringify(law.taxBrackets || []), "Snapshot 7 bậc"],
];

export class GoogleSheetsPayrollAdapter {
  constructor(options = {}) {
    this.credentialsPath =
      options.credentialsPath || process.env.GOOGLE_SHEETS_CREDENTIALS_PATH;
    this.spreadsheetId = options.spreadsheetId || process.env.PAYROLL_SPREADSHEET_ID;
    this.lawConfig = options.lawConfig || null;
    this.sheetsPromise = null;
  }

  async getSheets() {
    if (!this.credentialsPath || !this.spreadsheetId)
      throw new Error(
        "Thiếu cấu hình GOOGLE_SHEETS_CREDENTIALS_PATH hoặc PAYROLL_SPREADSHEET_ID",
      );
    if (!this.sheetsPromise) {
      this.sheetsPromise = (async () => {
        const candidates = path.isAbsolute(this.credentialsPath)
          ? [this.credentialsPath]
          : [
              path.resolve(process.cwd(), this.credentialsPath),
              path.resolve(MODULE_ROOT, this.credentialsPath),
            ];
        const keyFile = candidates.find((candidate) => fs.existsSync(candidate));
        if (!keyFile)
          throw new Error(
            `Không tìm thấy file credentials Google Sheets: ${this.credentialsPath}`,
          );
        const credentials = JSON.parse(fs.readFileSync(keyFile, "utf8"));
        const auth = new google.auth.GoogleAuth({
          credentials,
          scopes: ["https://www.googleapis.com/auth/spreadsheets"],
        });
        const authClient = await auth.getClient();
        return google.sheets({ version: "v4", auth: authClient });
      })();
    }
    return this.sheetsPromise;
  }

  async ensureConfiguration(sheets = null, lawConfig = null) {
    const client = sheets || (await this.getSheets());
    const law = lawConfig || this.lawConfig || {};
    await client.spreadsheets.batchUpdate({
      spreadsheetId: this.spreadsheetId,
      requestBody: {
        requests: [
          {
            updateSpreadsheetProperties: {
              properties: { locale: "en_US" },
              fields: "locale",
            },
          },
        ],
      },
    });
    await client.spreadsheets.values.clear({
      spreadsheetId: this.spreadsheetId,
      range: `'${TAB_CONFIG}'!A1:C20`,
    });
    await client.spreadsheets.values.clear({
      spreadsheetId: this.spreadsheetId,
      range: `'${TAB_INPUT}'!A2:S501`,
    });
    await client.spreadsheets.values.clear({
      spreadsheetId: this.spreadsheetId,
      range: `'${TAB_OUTPUT}'!A2:O501`,
    });
    await client.spreadsheets.values.batchUpdate({
      spreadsheetId: this.spreadsheetId,
      requestBody: {
        valueInputOption: "RAW",
        data: [
          {
            range: `'${TAB_CONFIG}'!A1:C${buildConfigRows(law).length}`,
            values: buildConfigRows(law),
          },
          { range: `'${TAB_INPUT}'!A1:S1`, values: [INPUT_HEADERS] },
          { range: `'${TAB_OUTPUT}'!A1:O1`, values: [OUTPUT_HEADERS] },
        ],
      },
    });
  }

  async writeCalculatedValues(inputRows = [], outputRows = [], lawConfig = null) {
    if (!Array.isArray(inputRows) || !Array.isArray(outputRows))
      throw new Error("Dữ liệu ghi Google Sheets phải là mảng");
    if (inputRows.length !== outputRows.length)
      throw new Error("Số dòng input/output Google Sheets không khớp");
    if (outputRows.length > 500)
      throw new Error("Google Sheets hỗ trợ tối đa 500 nhân viên mỗi kỳ lương");

    const sheets = await this.getSheets();
    await this.ensureConfiguration(sheets, lawConfig || this.lawConfig);
    if (!outputRows.length) return [];

    const inputValues = inputRows.map((row) => [
      row.employee_code,
      row.full_name,
      row.contract_type,
      row.base_salary,
      row.insurance_salary,
      row.meal_cash_allowance,
      row.fuel_allowance,
      row.position_allowance,
      row.other_allowance,
      row.dependents_count,
      row.standard_days,
      row.total_payable_days,
      row.ot_hours_150,
      row.ot_hours_200,
      row.ot_hours_300,
      row.night_hours,
      row.late_penalty,
      row.bonus,
    ]);
    const outputValues = outputRows.map((row) =>
      OUTPUT_FIELDS.map((field) => row[field] ?? ""),
    );
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: this.spreadsheetId,
      requestBody: {
        valueInputOption: "RAW",
        data: [
          { range: `'${TAB_INPUT}'!A2`, values: inputValues },
          { range: `'${TAB_OUTPUT}'!A2`, values: outputValues },
        ],
      },
    });

    return outputRows.map((row, index) => ({ ...row, row_number: index + 2 }));
  }

  async calculate(inputRows = [], outputRows = null, lawConfig = null) {
    if (!Array.isArray(outputRows))
      throw new Error(
        "Google Sheets chỉ lưu giá trị đã chốt từ Backend; hãy truyền kết quả tính toán",
      );
    return this.writeCalculatedValues(inputRows, outputRows, lawConfig);
  }

  getSpreadsheetUrl() {
    if (!this.spreadsheetId) return "";
    return `https://docs.google.com/spreadsheets/d/${this.spreadsheetId}/edit`;
  }
}

export default GoogleSheetsPayrollAdapter;
