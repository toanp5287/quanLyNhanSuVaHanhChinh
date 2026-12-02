import api from "../../services/api.js";

export const fetchPayroll = async (month) => {
  const response = await api.get("/payroll", { params: { month_year: month } });
  return response.data?.data || { month, rows: [], summary: {}, spreadsheet_url: "" };
};

export const fetchMyPayrollHistory = async (params = {}) => {
  const response = await api.get("/payroll/my-history", { params });
  return (
    response.data?.data || {
      rows: [],
      latest: null,
      total_count: 0,
      years: [],
      summary: { gross: 0, insurance: 0, tax: 0, net: 0 },
    }
  );
};

export const syncPayroll = async (month) => {
  const response = await api.post("/payroll/sync-calculate", { month_year: month });
  return response.data?.data || {};
};

export const publishPayroll = async (month, options = {}) => {
  const response = await api.post("/payroll/publish", { month_year: month, ...options });
  return response.data?.data || {};
};

export const markPayrollPaid = async (month) => {
  const response = await api.post("/payroll/mark-paid", { month_year: month });
  return response.data?.data || {};
};

const saveBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const downloadPayrollExcel = async (month) => {
  const response = await api.get("/payroll/export-excel", {
    params: { month_year: month },
    responseType: "blob",
  });
  saveBlob(response.data, `Bang_Luong_${month}.csv`);
};

export const downloadPayslipPdf = async (id, month, employeeCode) => {
  const response = await api.get(`/payroll/${id}/payslip-pdf`, {
    responseType: "blob",
  });
  saveBlob(response.data, `Phieu_Luong_${month}_${employeeCode || "NV"}.pdf`);
};
