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
  const [y, m, d] = String(v).slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : "-";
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
