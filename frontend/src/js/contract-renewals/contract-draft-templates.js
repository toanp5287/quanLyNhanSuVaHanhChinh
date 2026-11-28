import { esc } from "./format.js";

export const renderContractDraftPanels = () => `
  <section id="crDraftSection" class="hidden px-space-md py-space-sm border-b border-surface-variant bg-sky-50">
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <div class="font-label-md text-label-md text-on-surface">Soạn thảo và ký hợp đồng tái ký</div>
        <div class="text-label-sm text-on-surface-variant">Chỉ thao tác sau đề xuất đã phê duyệt. Mọi phiên bản và xác nhận ký đều ghi lịch sử append-only.</div>
      </div>
      <div class="flex gap-2">
        <input id="crDraftCaseId" type="number" min="1" placeholder="Mã hồ sơ" class="h-9 w-32 px-2 rounded border border-surface-variant bg-surface-container-lowest">
        <button id="crDraftLoad" type="button" class="h-9 px-3 rounded border border-surface-variant">Tải hồ sơ</button>
        <button id="crDraftHistory" type="button" class="h-9 px-3 rounded border border-surface-variant">Lịch sử</button>
      </div>
    </div>
    <div id="crDraftSummary" class="mt-3 rounded bg-surface-container-lowest px-3 py-2 text-label-sm text-on-surface"></div>
    <div id="crDraftMessage" class="hidden mt-3 font-label-sm text-label-sm"></div>
    <div class="mt-3 grid grid-cols-1 lg:grid-cols-3 gap-3">
      <div class="rounded border border-surface-variant bg-surface-container-lowest p-3">
        <div class="font-label-md text-label-md">Phân công soạn thảo</div>
        <label class="mt-2 block text-label-sm text-on-surface-variant">User ID người soạn<input id="crDraftAssignee" type="number" min="1" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant"></label>
        <label class="mt-2 block text-label-sm text-on-surface-variant">Ghi chú<input id="crDraftAssignNote" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant"></label>
        <button id="crDraftAssign" type="button" class="mt-3 h-9 px-3 rounded bg-primary text-on-primary">Phân công</button>
        <div class="mt-3 flex gap-2">
          <button id="crDraftAccept" type="button" class="h-9 px-3 rounded border border-emerald-600 text-emerald-700">Nhận việc</button>
          <button id="crDraftDecline" type="button" class="h-9 px-3 rounded border border-red-600 text-red-700">Từ chối</button>
        </div>
      </div>
      <div class="rounded border border-surface-variant bg-surface-container-lowest p-3">
        <div class="font-label-md text-label-md">Phiên bản hợp đồng</div>
        <label class="mt-2 block text-label-sm text-on-surface-variant">File .docx/.pdf<input id="crDraftFile" type="file" accept=".docx,.pdf" class="mt-1 w-full text-label-sm"></label>
        <label class="mt-2 block text-label-sm text-on-surface-variant">Nội dung thay đổi<textarea id="crDraftChangeNote" rows="2" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant"></textarea></label>
        <div class="mt-3 flex gap-2">
          <button id="crDraftSaveVersion" type="button" class="h-9 px-3 rounded bg-primary text-on-primary">Lưu phiên bản</button>
          <button id="crDraftSubmitReview" type="button" class="h-9 px-3 rounded border border-surface-variant">Gửi NV xem xét</button>
        </div>
        <div id="crDraftVersions" class="mt-3 text-label-sm text-on-surface-variant"></div>
      </div>
      <div class="rounded border border-surface-variant bg-surface-container-lowest p-3">
        <div class="font-label-md text-label-md">Xem xét và ký</div>
        <div class="mt-2 flex gap-2">
          <button id="crDraftEmployeeAgree" type="button" class="h-9 px-3 rounded border border-emerald-600 text-emerald-700">Đồng ý</button>
          <button id="crDraftEmployeeRevise" type="button" class="h-9 px-3 rounded border border-amber-600 text-amber-700">Yêu cầu sửa</button>
        </div>
        <label class="mt-2 block text-label-sm text-on-surface-variant">Lý do<input id="crDraftReason" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant"></label>
        <div class="mt-3 grid grid-cols-2 gap-2">
          <input id="crDraftCompanySigner" type="number" min="1" placeholder="User ID công ty" class="h-9 px-2 rounded border border-surface-variant">
          <input id="crDraftEmployeeSigner" type="number" min="1" placeholder="User ID NV" class="h-9 px-2 rounded border border-surface-variant">
        </div>
        <button id="crDraftAssignSigners" type="button" class="mt-2 h-9 px-3 rounded border border-surface-variant">Phân công ký</button>
        <div class="mt-3 grid grid-cols-2 gap-2">
          <select id="crDraftSignParty" class="h-9 px-2 rounded border border-surface-variant"><option value="COMPANY">Công ty</option><option value="EMPLOYEE">Nhân viên</option></select>
          <input id="crDraftSignatureId" type="number" min="1" placeholder="Mã xác nhận ký" class="h-9 px-2 rounded border border-surface-variant">
        </div>
        <input id="crDraftNewContractId" type="number" min="1" placeholder="ID hợp đồng mới (nếu có)" class="mt-2 w-full h-9 px-2 rounded border border-surface-variant">
        <button id="crDraftSigningReady" type="button" class="mt-2 h-9 px-3 rounded border border-surface-variant">Xác nhận sẵn sàng ký</button>
        <button id="crDraftRecordSignature" type="button" class="mt-2 h-9 px-3 rounded bg-emerald-700 text-white">Ghi nhận ký hợp lệ</button>
        <div id="crDraftSignatures" class="mt-3 text-label-sm text-on-surface-variant"></div>
      </div>
    </div>
  </section>`;

export const draftVersionRows = (versions = []) =>
  versions.length
    ? versions
        .map(
          (item) =>
            `<div>v${esc(item.version_no)} · ${esc(item.file_name || "-")} · ${esc(item.uploaded_by_name || "-")} · ${esc(item.created_at || "-")}</div>`,
        )
        .join("")
    : `<div>Chưa có phiên bản hợp đồng.</div>`;

export const draftSignatureRows = (signatures = {}) =>
  ["COMPANY", "EMPLOYEE"]
    .map((party) => {
      const item = signatures[party];
      return `<div>${party === "COMPANY" ? "Công ty" : "Nhân viên"}: ${
        item ? `và lúc ${esc(item.signed_at || "-")} (#${esc(item.signature_id)})` : "chưa có xác nhận ký hợp lệ"
      }</div>`;
    })
    .join("");
