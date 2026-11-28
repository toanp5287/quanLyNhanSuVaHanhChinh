import { esc } from "./format.js";

const GROUPS = [
  ["employee_profile", "1. Hồ sơ nhân viên"],
  ["current_contract", "2. Hợp đồng hiện tại"],
  ["related_files", "3. Phụ lục / hồ sơ liên quan / file đính kèm"],
  ["contract_history", "4. Lịch sử hợp đồng"],
  ["attendance_leave", "5. Chấm công / nghỉ phép"],
  ["rewards_discipline", "6. Khen thưởng / kỷ luật"],
  ["renewal_history", "7. Lịch sử tái ký"],
  ["processing_history", "8. Quá trình xử lý / đề xuất đã duyệt"],
];

const STEPS = [
  ["contract", "Hồ sơ & hợp đồng", ["employee_profile", "current_contract"]],
  ["evidence", "Phụ lục & lịch sử", ["related_files", "contract_history"]],
  ["behavior", "Chấm công & kỷ luật", ["attendance_leave", "rewards_discipline"]],
  ["workflow", "Tái ký & xử lý", ["renewal_history", "processing_history"]],
];

const displayValue = (value) => {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

const renderItems = (value) => {
  const items = Array.isArray(value?.items) ? value.items : [];
  if (!items.length) {
    return `<div class="text-label-sm text-on-surface-variant py-2">${esc(value?.message || "Chưa có dữ liệu")}</div>`;
  }
  const keys = [...new Set(items.flatMap((item) => Object.keys(item || {})))].slice(0, 7);
  return `<div class="overflow-x-auto"><table class="w-full text-left border-collapse text-label-sm"><thead><tr class="bg-surface-container-high">${keys.map((key) => `<th class="px-2 py-1 whitespace-nowrap">${esc(key)}</th>`).join("")}</tr></thead><tbody>${items
    .map(
      (item) =>
        `<tr class="border-t border-surface-variant">${keys.map((key) => `<td class="px-2 py-1 align-top whitespace-nowrap">${esc(displayValue(item?.[key]))}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table></div>`;
};

export const renderSourceGroupBody = (value) => {
  if (!value || typeof value !== "object") {
    return `<div class="text-label-sm text-on-surface-variant">Chưa có dữ liệu.</div>`;
  }
  return renderSubSection(value);
};

const renderSubSection = (value) => {
  if (!value || typeof value !== "object") return "";
  if (Array.isArray(value.items)) {
    return `<div class="mb-3"><div class="font-label-md text-label-md text-primary mb-1">${esc(value.source || "Dữ liệu")}</div>${renderItems(value)}</div>`;
  }
  return Object.entries(value)
    .filter(([, item]) => item && typeof item === "object")
    .map(
      ([key, item]) =>
        `<div class="mb-3"><div class="font-label-md text-label-md text-primary mb-1">${esc(key)}</div>${renderItems(item)}</div>`,
    )
    .join("");
};

export const renderSourcePanel = () => `
<div id="crSourcePanel" class="hidden px-space-md py-space-md border-b border-surface-variant bg-surface-container-low">
  <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
    <div>
      <div class="font-label-md text-label-md text-on-surface">Xem hợp đồng cũ & chuẩn bị tái ký</div>
      <div id="crSourceMeta" class="text-label-sm text-on-surface-variant">-</div>
      <div id="crSourceEligibility" class="text-label-sm mt-1"></div>
    </div>
    <div class="flex gap-2">
      <button id="crSourceClose" type="button" class="h-8 px-3 rounded border border-surface-variant text-label-sm">Đóng</button>
      <button id="crSourceCreate" type="button" class="hidden h-8 px-3 rounded bg-primary text-on-primary text-label-sm">Tạo hồ sơ tái ký</button>
    </div>
  </div>
  <div id="crSourceMessage" class="hidden font-label-sm text-label-sm mt-2"></div>
  <div class="flex gap-2 mt-3 overflow-x-auto">
    ${STEPS.map(
      ([key, label], index) =>
        `<button type="button" data-source-step-target="${key}" class="cr-source-step ${index === 0 ? "bg-primary text-on-primary" : "bg-surface-container-high text-on-surface-variant"} h-8 px-3 rounded whitespace-nowrap text-label-sm">${esc(label)}</button>`,
    ).join("")}
  </div>
  <div class="mt-3 grid grid-cols-1 xl:grid-cols-2 gap-3">
    ${GROUPS.map(
      ([key, label]) =>
        `<div data-source-group="${key}" class="hidden p-3 rounded border border-surface-variant bg-surface-container-lowest"><div class="font-label-md text-label-md text-on-surface mb-2">${esc(label)}</div><div data-source-body="${key}"><div class="text-label-sm text-on-surface-variant">Chưa tải dữ liệu.</div></div></div>`,
    ).join("")}
  </div>
</div>`;
