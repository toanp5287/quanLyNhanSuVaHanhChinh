import {
  buildPayrollExcelCsv,
  renderPayslipPdfBuffer,
} from "../services/payroll/payrollExport.service.js";
import {
  getPayrollExportRows,
  getPayslipRecord,
  listMyPayrollHistory,
  listPayrollRecords,
  markPayrollPaid,
  publishPayrollRecords,
  syncCalculatePayroll,
} from "../services/payroll/payroll.service.js";

const respond = (res, error, fallback) => {
  if (!error.status) console.error(fallback, error);
  return res.status(error.status || 500).json({
    success: false,
    message: error.status ? error.message : fallback,
    ...(error.code ? { code: error.code } : {}),
  });
};

export const syncCalculate = async (req, res) => {
  try {
    const data = await syncCalculatePayroll(
      req.body?.month_year || req.body?.month || req.query?.month_year,
      req.user,
    );
    return res.status(200).json({
      success: true,
      message:
        data.note ||
        `Đã tính lương & thuế TNCN cho ${data.count} nhân viên qua Google Sheets.`,
      data,
    });
  } catch (error) {
    return respond(res, error, "Không thể đồng bộ tính lương qua Google Sheets");
  }
};

export const listPayroll = async (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      data: await listPayrollRecords(req.query?.month_year || req.query?.month, req.user),
    });
  } catch (error) {
    return respond(res, error, "Không thể tải bảng lương");
  }
};

export const listMyHistory = async (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      data: await listMyPayrollHistory(req.user, { year: req.query?.year }),
    });
  } catch (error) {
    return respond(res, error, "Không thể tải lịch sử lương cá nhân");
  }
};

export const publish = async (req, res) => {
  try {
    const data = await publishPayrollRecords(req.body || {}, req.user);
    return res.status(200).json({
      success: true,
      message: `Đã phát hành ${data.count} phiếu lương.`,
      data,
    });
  } catch (error) {
    return respond(res, error, "Không thể phát hành phiếu lương");
  }
};

export const markPaid = async (req, res) => {
  try {
    const data = await markPayrollPaid(req.body || {}, req.user);
    return res.status(200).json({
      success: true,
      message: `Đã xác nhận chi trả cho ${data.count} nhân viên.`,
      data,
    });
  } catch (error) {
    return respond(res, error, "Không thể xác nhận chi trả lương");
  }
};

export const exportExcel = async (req, res) => {
  try {
    const month = req.query?.month_year || req.query?.month;
    const rows = await getPayrollExportRows(month, req.user);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Bang_Luong_${month}.csv"`,
    );
    return res.status(200).send(buildPayrollExcelCsv(rows, month));
  } catch (error) {
    return respond(res, error, "Không thể xuất bảng lương Excel");
  }
};

export const payslipPdf = async (req, res) => {
  try {
    const record = await getPayslipRecord(req.params.id, req.user);
    const pdf = await renderPayslipPdfBuffer(record);
    const safeCode = String(record.employee_code || "NV").replace(/[^\w-]/g, "_");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Phieu_Luong_${record.month_year}_${safeCode}.pdf"`,
    );
    return res.status(200).send(pdf);
  } catch (error) {
    return respond(res, error, "Không thể xuất phiếu lương PDF");
  }
};
