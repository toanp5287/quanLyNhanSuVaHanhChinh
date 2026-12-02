export const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char],
  );

export const numeric = (value) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const money = (value) =>
  numeric(value).toLocaleString("vi-VN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

export const currentMonth = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
};

export const statusLabel = {
  DRAFT_IMPORTED: "Bản nháp",
  PUBLISHED: "Đã phát hành",
  PAID: "Đã chi trả",
};

export const statusClass = {
  DRAFT_IMPORTED: "bg-amber-50 text-amber-800 border-amber-200",
  PUBLISHED: "bg-primary/10 text-primary border-primary/20",
  PAID: "bg-secondary-container text-on-secondary-container border-secondary/20",
};

export const apiErrorMessage = (error) => {
  if (error.response?.data?.message) return error.response.data.message;
  if (error.response?.status === 403) return "Bạn không có quyền thực hiện thao tác này.";
  if (error.response?.status === 404) return "Không tìm thấy dữ liệu lương cho kỳ này.";
  if (error.response?.status === 409) return "Trạng thái lương hiện tại không cho phép thao tác này.";
  if (error.response) return `Máy chủ báo lỗi (HTTP ${error.response.status}).`;
  return "Không thể kết nối máy chủ.";
};
