export const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

export const formatDate = (value) => {
  if (!value) return "—";
  const [year, month, day] = String(value).slice(0, 10).split("-");
  if (!year || !month || !day) return "—";
  return `${day}/${month}/${year}`;
};

export const formatDateTime = (value) => {
  if (!value) return "—";
  const [date, time] = String(value).split(" ");
  return time ? `${formatDate(date)} ${time.slice(0, 5)}` : formatDate(date);
};

export const formatCurrency = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (Number.isNaN(number)) return "—";
  return `${number.toLocaleString("vi-VN")} ₫`;
};

export const formatSignedCurrency = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (Number.isNaN(number)) return "—";
  const sign = number > 0 ? "+" : number < 0 ? "-" : "";
  return `${sign}${Math.abs(number).toLocaleString("vi-VN")} ₫`;
};

export const getInitials = (fullName) => {
  const parts = String(fullName || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (!parts.length) return "--";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[parts.length - 2][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

export const statusBadge = (map, value) => {
  const meta = map[value] || {
    label: value || "—",
    classes: "bg-surface-container-high text-on-surface-variant",
  };

  return `<span class="inline-flex items-center px-2 py-0.5 rounded font-label-sm text-label-sm font-semibold ${meta.classes}">${escapeHtml(meta.label)}</span>`;
};

export const emptyRow = (colspan) =>
  `<tr><td class="px-space-sm py-4 text-center text-on-surface-variant" colspan="${colspan}">Chưa có dữ liệu</td></tr>`;

export const showToast = (message, type = "success") => {
  document.getElementById("hrmToast")?.remove();

  const toast = document.createElement("div");
  toast.id = "hrmToast";
  toast.className = `fixed bottom-5 right-5 z-[200] max-w-sm rounded-lg px-4 py-3 font-body-sm text-body-sm shadow-lg ${
    type === "error"
      ? "bg-error text-on-error"
      : "bg-inverse-surface text-inverse-on-surface"
  }`;
  toast.textContent = message;
  document.body.appendChild(toast);

  window.setTimeout(() => toast.remove(), 2800);
};

export const showNotice = (message) => {
  const notice = document.getElementById("profileNotice");
  if (!notice) return;

  notice.textContent = message;
  notice.className =
    "flex items-start gap-space-sm rounded-lg border border-error-container bg-error-container text-on-error-container px-space-md py-space-sm font-body-sm text-body-sm";
};

export const hideNotice = () => {
  const notice = document.getElementById("profileNotice");
  if (!notice) return;

  notice.textContent = "";
  notice.className =
    "hidden items-start gap-space-sm rounded-lg border px-space-md py-space-sm font-body-sm text-body-sm";
};

export const setField = (name, value) => {
  document.querySelectorAll(`[data-field="${name}"]`).forEach((element) => {
    element.textContent =
      value === null || value === undefined || value === ""
        ? "—"
        : String(value);
  });
};
