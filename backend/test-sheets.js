import "dotenv/config";
import GoogleSheetsPayrollAdapter from "./src/services/payroll/googleSheetsPayroll.adapter.js";

const adapter = new GoogleSheetsPayrollAdapter();

try {
  await adapter.ensureConfiguration();
  console.log(
    "Đã chuẩn bị Google Sheets ở chế độ chỉ lưu giá trị do Backend tính toán.",
  );
} catch (error) {
  console.error("Lỗi:", error.message);
}
