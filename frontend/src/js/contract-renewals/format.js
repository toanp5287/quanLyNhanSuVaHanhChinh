export const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[m]);

export const fmtDate = (v) => {
  if (!v) return "-";
  const str = String(v).trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) return str;
  const [y, m, d] = str.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : "-";
};

export const fmtDateTime = (v) => {
  if (!v) return "-";
  const str = String(v).trim();
  if (!str) return "-";
  const dt = new Date(str);
  if (Number.isNaN(dt.getTime())) return str;
  const parts = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(dt);
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
};

export const fmtMoney = (v) => {
  if (v === null || v === undefined || v === "") return "-";
  const n = Number(v);
  return Number.isFinite(n) ? `${new Intl.NumberFormat("vi-VN").format(n)} ₫` : "-";
};

export const setText = (id, text) => {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
};

export const setIntentMessage = (message, isError = false) => {
  const el = document.getElementById("crIntentMessage");
  if (!el) return;
  el.textContent = message || "";
  el.className = `font-label-sm text-label-sm mt-2 ${
    message ? (isError ? "text-error" : "text-primary") : "hidden"
  }`;
};

export const setEmployeeCardMessage = (card, message, isError = false) => {
  const el = card?.querySelector('[data-role="employee-message"]');
  if (!el) return;
  el.textContent = message || "";
  el.className = `font-label-sm text-label-sm mt-2 ${
    message ? (isError ? "text-error" : "text-primary") : "hidden"
  }`;
};
