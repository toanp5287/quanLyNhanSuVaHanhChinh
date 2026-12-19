import { esc } from "./format.js";

const reviewForm = (id, title, options, actionClass) => `
  <div id="${id}" class="hidden mt-3 rounded border border-surface-variant bg-surface-container-lowest p-3">
    <div class="flex items-center justify-between gap-2">
      <div id="${id}Title" class="font-label-md text-label-md text-on-surface">${esc(title)}</div>
      <button type="button" class="${actionClass}-close px-2 py-1 rounded border border-surface-variant text-label-sm">Đóng</button>
    </div>
    <div id="${id}Meta" class="mt-2 rounded bg-surface-container-low px-3 py-2 text-label-sm text-on-surface-variant"></div>
    <div class="mt-3 grid grid-cols-1 gap-3">
      <label class="text-label-sm text-on-surface-variant">Quyết định
        <select data-review-decision class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest">
          <option value="">Chọn quyết định</option>
          ${options.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join("")}
        </select>
      </label>
      <label class="text-label-sm text-on-surface-variant">Lý do / nhận xét
        <textarea data-review-reason rows="3" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Bắt buộc khi trả bổ sung, không thể xác nhận hoặc từ chối"></textarea>
      </label>
      <div id="${id}SignatureHost" class="hidden"></div>
    </div>
    <div id="${id}Message" class="hidden mt-3 font-label-sm text-label-sm"></div>
    <div class="flex justify-end mt-3">
      <button type="button" class="${actionClass}-submit h-9 px-4 rounded bg-primary text-on-primary disabled:opacity-50">Ghi nhận</button>
    </div>
  </div>`;

export const renderDirectorSignPanel = () => `
  <section id="crDirectorSignSection" class="hidden px-space-md py-space-sm border-b border-surface-variant bg-sky-50">
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <div class="font-label-md text-label-md text-on-surface">Hợp đồng tái ký chờ Giám đốc duyệt &amp; ký chốt</div>
        <div class="text-label-sm text-on-surface-variant">Các hợp đồng tái ký đã có chữ ký Nhân viên và được HR trình lên Giám đốc duyệt &amp; ký chính thức.</div>
      </div>
      <button id="crDirectorSignRefresh" type="button" class="h-9 px-3 rounded border border-surface-variant bg-surface-container-lowest">Làm mới</button>
    </div>
    <div id="crDirectorSignMessage" class="hidden mt-2 font-label-sm text-label-sm"></div>
    <div id="crDirectorSignBody" class="mt-3 font-body-sm text-body-sm text-on-surface"></div>
  </section>`;

export const renderProposalReviewPanels = () => `
  <section id="crCbProposalSection" class="hidden px-space-md py-space-sm border-b border-surface-variant bg-surface-container-low">
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <div class="font-label-md text-label-md text-on-surface">Kiểm tra đề xuất tái ký - C&B</div>
        <div class="text-label-sm text-on-surface-variant">Kiểm tra lương, lương bảo hiểm, phụ cấp và khoản bổ sung. Trả bổ sung sẽ gửi đúng HR phụ trách.</div>
      </div>
      <button id="crCbRefresh" type="button" class="h-9 px-3 rounded border border-surface-variant">Làm mới</button>
    </div>
    <div id="crCbBody" class="mt-3 font-body-sm text-body-sm text-on-surface"></div>
    ${reviewForm("crCbFormPanel", "Xử lý C&B", [
      ["CONFIRM", "Xác nhận"],
      ["RETURN", "Yêu cầu HR bổ sung"],
      ["CANNOT_CONFIRM", "Không thể xác nhận"],
    ], "cb-review")}
  </section>
  ${renderDirectorSignPanel()}
  <section id="crApprovalProposalSection" class="hidden px-space-md py-space-sm border-b border-surface-variant bg-emerald-50">
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <div class="font-label-md text-label-md text-on-surface">Phê duyệt đề xuất tái ký (Giám đốc)</div>
        <div class="text-label-sm text-on-surface-variant">Giám đốc phê duyệt chủ trương tái ký (kèm điều kiện KPI nếu có) trước khi HR soạn thảo dự thảo hợp đồng gửi nhân viên ký.</div>
      </div>
      <button id="crApprovalRefresh" type="button" class="h-9 px-3 rounded border border-surface-variant">Làm mới</button>
    </div>
    <div id="crApprovalBody" class="mt-3 font-body-sm text-body-sm text-on-surface"></div>
    ${reviewForm("crApprovalFormPanel", "Quyết định phê duyệt", [
      ["APPROVE", "Phê duyệt"],
      ["REJECT", "Từ chối"],
      ["RETURN", "Yêu cầu HR bổ sung"],
    ], "approval")}
  </section>
  <section id="crProposalHistorySection" class="hidden px-space-md py-space-sm border-b border-surface-variant">
    <div class="flex items-center justify-between gap-2">
      <div class="font-label-md text-label-md text-on-surface">Lịch sử xử lý đề xuất</div>
      <button id="crProposalHistoryRefresh" type="button" class="h-9 px-3 rounded border border-surface-variant">Làm mới</button>
    </div>
    <div id="crProposalHistoryBody" class="mt-3 font-body-sm text-body-sm text-on-surface"></div>
  </section>`;
