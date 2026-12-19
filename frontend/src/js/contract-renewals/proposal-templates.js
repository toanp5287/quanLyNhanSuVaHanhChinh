import { esc } from "./format.js";

export const PROPOSAL_STATUS_OPTIONS = [
  ["ALL", "Tất cả"],
  ["DRAFT", "Nháp"],
  ["SUBMITTED", "Đã gửi"],
  ["CB_REVIEW", "Chờ C&B"],
  ["APPROVAL", "Chờ phê duyệt"],
  ["CLOSED", "Đã đóng"],
  ["RETURNED_FOR_SUPPLEMENT", "Trả bổ sung"],
];

export const renderProposalPanel = () => `
  <div id="crProposalPanel" class="hidden px-space-md py-space-sm border-b border-surface-variant bg-surface-container-low">
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <div class="font-label-md text-label-md text-on-surface">Lập đề xuất tái ký hợp đồng (bước 6)</div>
        <div class="text-label-sm text-on-surface-variant">HR lập đề xuất tái ký (loại HĐ mới, lương, điều kiện KPI nếu có) và trình Giám đốc phê duyệt trước khi soạn dự thảo hợp đồng. Đề xuất đã gửi bị khóa, chỉ mở lại khi được trả bổ sung.</div>
      </div>
      <div class="flex flex-wrap gap-2">
        <input id="crProposalKeyword" class="h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Mã hồ sơ, mã NV, tên NV">
        <select id="crProposalStatus" class="h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest">
          ${PROPOSAL_STATUS_OPTIONS.map(
            ([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`,
          ).join("")}
        </select>
        <button id="crProposalRefresh" type="button" class="h-9 px-3 rounded border border-surface-variant">Làm mới</button>
      </div>
    </div>
    <div id="crProposalBody" class="mt-3 font-body-sm text-body-sm text-on-surface"></div>
    <div id="crProposalFormPanel" class="hidden mt-3 rounded border border-surface-variant bg-surface-container-lowest p-3">
      <div class="flex items-center justify-between gap-2">
        <div id="crProposalFormTitle" class="font-label-md text-label-md text-on-surface">Lập đề xuất</div>
        <button id="crProposalClose" type="button" class="px-2 py-1 rounded border border-surface-variant text-label-sm">Đóng</button>
      </div>
      <div id="crProposalMeta" class="mt-2 rounded bg-surface-container-low px-3 py-2 text-label-sm text-on-surface-variant"></div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
        <label class="text-label-sm text-on-surface-variant">Loại hợp đồng đề xuất
          <input data-prop-field="proposed_contract_type" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest" maxlength="80">
        </label>
        <label class="text-label-sm text-on-surface-variant">Chức danh đề xuất
          <input data-prop-field="proposed_job_title" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest" maxlength="150">
        </label>
        <label class="text-label-sm text-on-surface-variant">Ngày bắt đầu
          <input data-prop-field="proposed_start_date" type="date" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest">
        </label>
        <label class="text-label-sm text-on-surface-variant">Ngày kết thúc
          <input data-prop-field="proposed_end_date" type="date" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest">
        </label>
        <label class="text-label-sm text-on-surface-variant">Lương ký đề xuất
          <input data-prop-field="proposed_signed_salary" type="number" min="0" step="1000" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest">
        </label>
        <label class="text-label-sm text-on-surface-variant">Lương bảo hiểm đề xuất
          <input data-prop-field="proposed_insurance_salary" type="number" min="0" step="1000" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest">
        </label>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
        <label class="text-label-sm text-on-surface-variant">Phụ cấp / khoản bổ sung (mỗi dòng: tên: số tiền)
          <textarea data-prop-field="proposed_allowances_json" rows="3" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest"></textarea>
        </label>
        <label class="text-label-sm text-on-surface-variant">Thay đổi đề xuất (mỗi dòng: trường | từ | sang | ghi chú)
          <textarea data-prop-field="proposed_changes_json" rows="3" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest"></textarea>
        </label>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
        <label class="text-label-sm text-on-surface-variant">Lý do lập đề xuất
          <textarea data-prop-field="proposal_reason" rows="3" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest"></textarea>
        </label>
        <label class="text-label-sm text-on-surface-variant">Ghi chú
          <textarea data-prop-field="proposal_note" rows="3" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest"></textarea>
        </label>
      </div>
      <div id="crProposalMessage" class="hidden mt-3 font-label-sm text-label-sm"></div>
      <div class="flex flex-wrap gap-2 justify-end mt-3">
        <button id="crProposalSave" type="button" class="h-9 px-4 rounded border border-surface-variant disabled:opacity-50">Lưu nháp</button>
        <button id="crProposalSubmit" type="button" class="h-9 px-4 rounded bg-primary text-on-primary disabled:opacity-50">Trình Giám đốc duyệt</button>
      </div>
    </div>
  </div>`;
