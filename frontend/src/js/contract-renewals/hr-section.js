import { renderHrEvaluationPanel } from "./evaluation-templates.js";
import { renderProposalPanel } from "./proposal-templates.js";
import { renderProposalReviewPanels } from "./proposal-review-templates.js";
import { renderContractDraftPanels } from "./contract-draft-templates.js";
import { renderCaseDetailPanel } from "./case-detail-templates.js";
import { renderSourcePanel } from "./source-templates.js";

export const renderContractRenewalSection = () => `
<section id="contractRenewalSection" class="bg-surface-container-lowest rounded-lg shadow-sm overflow-hidden border border-surface-variant">
  <div class="px-space-md py-space-md border-b border-surface-variant flex flex-col lg:flex-row lg:items-center justify-between gap-space-sm">
    <div>
      <h2 class="font-headline-sm text-headline-sm text-on-surface font-bold">Quản lý tái ký hợp đồng</h2>
      <p class="font-body-sm text-body-sm text-on-surface-variant">Ứng viên tái ký từ HĐ xác định thời hạn trong khoảng lọc. HR có thể bắt đầu hồ sơ mới, sau đó gửi yêu cầu xác nhận nguyện vọng.</p>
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
      <label class="text-label-sm text-on-surface-variant">Phòng ban<input id="crDepartmentId" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Department ID"></label>
      <label class="text-label-sm text-on-surface-variant">Loại HĐ<input id="crContractType" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Ví dụ: xác định thời hạn"></label>
      <label class="text-label-sm text-on-surface-variant">Trạng thái<select id="crStatus" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest"><option value="ALL">Tất cả</option><option value="ACTIVE">Hiện hành</option><option value="EXPIRING_SOON">Sắp hết hạn</option></select></label>
      <label class="text-label-sm text-on-surface-variant">Số ngày sắp hết hạn<input id="crDays" type="number" min="1" max="3650" value="90" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest"></label>
    </div>
    <div class="flex gap-2">
      <button id="crApply" type="button" class="h-9 px-3 rounded bg-primary text-on-primary font-label-md text-label-md">Lọc</button>
      <button id="crReset" type="button" class="h-9 px-3 rounded border border-surface-variant font-label-md text-label-md">Xóa lọc</button>
    </div>
  </div>
  <div id="crIntentPanel" class="hidden px-space-md py-space-sm border-b border-surface-variant bg-surface-container-low">
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <div id="crIntentTitle" class="font-label-md text-label-md text-on-surface">Gửi yêu cầu xác nhận tái ký (bước 3)</div>
        <div class="text-label-sm text-on-surface-variant">Hồ sơ: <span id="crIntentCaseCode" class="font-medium text-primary">-</span> · Nhân viên nhận: <span id="crIntentRecipient" class="font-medium text-on-surface">-</span> · Hợp đồng: <span id="crIntentContract" class="font-medium text-on-surface">-</span></div>
      </div>
      <button id="crIntentClose" type="button" class="h-8 px-3 rounded border border-surface-variant text-label-sm">Đóng</button>
    </div>
    <div class="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-3 mt-3">
      <label class="text-label-sm text-on-surface-variant">Nội dung yêu cầu<textarea id="crIntentContent" rows="3" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Ghi rõ các nội dung cần xác nhận với nhân viên"></textarea></label>
      <label class="text-label-sm text-on-surface-variant">Thời hạn phản hồi<input id="crIntentDueAt" type="datetime-local" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest"></label>
    </div>
    <div class="flex items-center justify-between gap-2 mt-3">
      <div id="crIntentMessage" class="hidden font-label-sm text-label-sm mt-2"></div>
      <button id="crIntentSubmit" type="button" class="h-9 px-4 rounded bg-primary text-on-primary font-label-md text-label-md disabled:opacity-50">Gửi yêu cầu</button>
    </div>
  </div>
  ${renderHrEvaluationPanel()}
  ${renderProposalPanel()}
  ${renderProposalReviewPanels()}
  ${renderContractDraftPanels()}
  ${renderCaseDetailPanel()}
  ${renderSourcePanel()}
  <div class="overflow-x-auto">
    <table class="w-full text-left border-collapse">
      <thead><tr class="bg-surface-container-high text-on-surface font-label-md text-label-md uppercase tracking-wider">
        <th class="min-w-[120px] px-3 py-2.5">Mã HĐ</th><th class="min-w-[180px] px-3 py-2.5">Nhân viên</th><th class="min-w-[140px] px-3 py-2.5">Phòng ban</th><th class="min-w-[170px] px-3 py-2.5">Loại HĐ</th><th class="min-w-[130px] px-3 py-2.5">Ngày hết hạn</th><th class="min-w-[110px] px-3 py-2.5">Trạng thái</th><th class="min-w-[90px] px-3 py-2.5 text-center">Số lần ký</th><th class="min-w-[120px] px-3 py-2.5 text-right">Lương ký</th><th class="min-w-[220px] px-3 py-2.5 text-center">Thao tác</th>
      </tr></thead>
      <tbody id="crBody" class="font-body-sm text-body-sm divide-y divide-surface-container-high"></tbody>
    </table>
  </div>
  <div class="px-space-md py-space-sm bg-surface-container-low flex items-center justify-between gap-2 font-label-sm text-label-sm text-on-surface-variant">
    <span id="crPageInfo">Trang 0/0 - 0 hồ sơ</span>
    <div class="flex gap-2"><button id="crPrevPage" type="button" class="h-8 px-3 rounded border border-surface-variant disabled:opacity-50">Trước</button><button id="crNextPage" type="button" class="h-8 px-3 rounded border border-surface-variant disabled:opacity-50">Sau</button></div>
  </div>
</section>`;
