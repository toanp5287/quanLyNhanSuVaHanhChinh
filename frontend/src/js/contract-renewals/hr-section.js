import { renderDirectorSignPanel } from "./proposal-review-templates.js";

export const renderContractRenewalSection = () => `
<section id="contractRenewalSection" class="bg-surface-container-lowest rounded-lg shadow-sm overflow-hidden border border-surface-variant">
  ${renderDirectorSignPanel()}
  <div class="px-space-md py-space-md border-b border-surface-variant flex flex-col lg:flex-row lg:items-center justify-between gap-space-sm">
    <div>
      <div class="flex flex-wrap items-center gap-2">
        <h2 class="font-headline-sm text-headline-sm text-on-surface font-bold">Quản lý tái ký hợp đồng</h2>
        <button id="crOpenHistoryBtn" type="button" class="inline-flex items-center gap-1 h-8 px-3 rounded border border-primary/40 bg-primary/5 text-primary hover:bg-primary/10 font-label-sm text-label-sm font-semibold transition-colors">
          <span class="material-symbols-outlined text-[16px]">history</span>
          <span>Lịch sử tái ký</span>
        </button>
      </div>
      <p class="font-body-sm text-body-sm text-on-surface-variant mt-1">Ứng viên tái ký từ HĐ xác định thời hạn trong khoảng lọc. Chọn một hợp đồng để mở trang tái ký riêng và xử lý các bước tiếp theo.</p>
      <p id="crStatNote" class="font-label-sm text-label-sm text-on-surface-variant mt-1"></p>
    </div>
    <div class="grid grid-cols-2 md:grid-cols-4 gap-2 min-w-[320px]">
      <div class="rounded bg-surface-container-low px-3 py-2"><div class="text-label-sm text-on-surface-variant">Tổng</div><div id="crStatTotal" class="font-headline-sm text-primary font-bold">0</div></div>
      <div class="rounded bg-emerald-50 px-3 py-2"><div class="text-label-sm text-emerald-700">Hiện hành</div><div id="crStatActive" class="font-headline-sm text-emerald-700 font-bold">0</div></div>
      <div class="rounded bg-amber-50 px-3 py-2"><div class="text-label-sm text-amber-700">Sắp hết hạn</div><div id="crStatExpiring" class="font-headline-sm text-amber-700 font-bold">0</div></div>
      <div class="rounded bg-red-50 px-3 py-2"><div class="text-label-sm text-red-700">Quá hạn</div><div id="crStatExpired" class="font-headline-sm text-red-700 font-bold">0</div></div>
    </div>
  </div>
  <div class="px-space-md py-space-sm border-b border-surface-variant flex flex-col xl:flex-row gap-space-sm xl:items-end">
    <div class="flex-1 grid grid-cols-1 md:grid-cols-5 gap-2">
      <label class="text-label-sm text-on-surface-variant">Tìm kiếm<input id="crKeyword" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Mã HĐ, mã NV, tên NV"></label>
      <label class="text-label-sm text-on-surface-variant">Phòng ban<input id="crDepartmentId" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Mã phòng ban"></label>
      <label class="text-label-sm text-on-surface-variant">Loại HĐ<input id="crContractType" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Ví dụ: xác định thời hạn"></label>
      <label class="text-label-sm text-on-surface-variant">Trạng thái<select id="crStatus" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest"><option value="ALL">Tất cả</option><option value="EMPLOYEE_DECLINED">Nhân viên từ chối tái ký</option><option value="ACTIVE">Hiện hành</option><option value="EXPIRING_SOON">Sắp hết hạn</option></select></label>
      <label class="text-label-sm text-on-surface-variant">Số ngày sắp hết hạn<input id="crDays" type="number" min="1" max="3650" value="90" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest"></label>
    </div>
    <div class="flex gap-2">
      <button id="crApply" type="button" class="h-9 px-3 rounded bg-primary text-on-primary font-label-md text-label-md">Lọc</button>
      <button id="crReset" type="button" class="h-9 px-3 rounded border border-surface-variant font-label-md text-label-md">Xóa lọc</button>
    </div>
  </div>
  <div class="overflow-x-auto">
    <table class="w-full text-left border-collapse table-auto">
      <thead><tr class="bg-surface-container-high text-on-surface font-label-sm text-label-sm uppercase tracking-wide">
        <th class="px-2.5 py-2 whitespace-nowrap">Mã HĐ</th>
        <th class="px-2.5 py-2 whitespace-nowrap">Nhân viên / Phòng ban</th>
        <th class="px-2.5 py-2 whitespace-nowrap">Loại HĐ</th>
        <th class="px-2.5 py-2 whitespace-nowrap">Hết hạn</th>
        <th class="px-2.5 py-2 whitespace-nowrap">Trạng thái</th>
        <th class="px-2 py-2 text-center whitespace-nowrap">Lần ký</th>
        <th class="px-2.5 py-2 text-right whitespace-nowrap">Lương ký</th>
        <th class="sticky right-0 bg-surface-container-high border-l border-surface-variant/60 px-2.5 py-2 text-center whitespace-nowrap w-[92px]">Thao tác</th>
      </tr></thead>
      <tbody id="crBody" class="font-body-sm text-body-sm divide-y divide-surface-container-high"></tbody>
    </table>
  </div>
  <div class="px-space-md py-space-sm bg-surface-container-low flex items-center justify-between gap-2 font-label-sm text-label-sm text-on-surface-variant">
    <span id="crPageInfo">Trang 0/0 - 0 hồ sơ</span>
    <div class="flex gap-2"><button id="crPrevPage" type="button" class="h-8 px-3 rounded border border-surface-variant disabled:opacity-50">Trước</button><button id="crNextPage" type="button" class="h-8 px-3 rounded border border-surface-variant disabled:opacity-50">Sau</button></div>
  </div>
</section>`;
