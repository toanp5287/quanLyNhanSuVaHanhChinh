import { esc, fmtDate, fmtMoney } from "./format.js";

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

const DRAFT_STATUS_LABELS = {
  DETECTED: "Đã bắt đầu tái ký",
  DRAFT: "Bản dự thảo",
  PENDING_SIGN: "Chờ ký",
  SIGNED: "Đã ký",
  COMPLETED: "Hoàn tất",
  APPROVED: "Đã phê duyệt",
  WAITING: "Chờ xác nhận",
  AGREED: "Đã đồng ý",
};

const parseJsonObject = (value) => {
  try {
    return value && typeof value === "object" ? value : JSON.parse(value || "{}");
  } catch {
    return {};
  }
};

export const renderRenewalDraftComparison = (data = {}, item = {}) => {
  const oldContract = data.groups?.current_contract?.items?.[0] || item?.contract || {};
  const oldCompensation = data.groups?.current_contract?.compensation?.items?.[0] || {};
  const draft = data.draft_contract || {};
  const autoFill = data.auto_fill || {};
  const employee = data.groups?.employee_profile?.items?.[0] || item?.employee || {};
  const oldFile = data.groups?.related_files?.contract_files?.items?.[0]?.file_name || "-";
  const currentCase = data.groups?.processing_history?.current_case?.items?.[0] || {};
  const allowances = parseJsonObject(autoFill.proposed_allowances_json);
  const statusText =
    DRAFT_STATUS_LABELS[currentCase.current_stage] ||
    DRAFT_STATUS_LABELS[currentCase.status] ||
    currentCase.current_stage ||
    currentCase.status ||
    "Chưa có hồ sơ tái ký";
  const rows = [
    ["Mã hợp đồng", oldContract.contract_code || "Chưa có dữ liệu", draft.contract_code || "Chưa tạo"],
    ["Loại hợp đồng", oldContract.contract_type || "Chưa có dữ liệu", draft.contract_type || autoFill.proposed_contract_type || "Chưa có dữ liệu"],
    ["Ngày bắt đầu", fmtDate(oldContract.start_date), fmtDate(draft.start_date || autoFill.proposed_start_date)],
    ["Ngày hết hạn", fmtDate(oldContract.end_date), fmtDate(draft.end_date || autoFill.proposed_end_date)],
    ["Mức lương ký", fmtMoney(oldContract.signed_salary ?? oldCompensation.contract_signed_salary), fmtMoney(draft.signed_salary ?? autoFill.proposed_signed_salary)],
    ["Mức lương bảo hiểm", fmtMoney(oldContract.insurance_salary ?? oldCompensation.contract_insurance_salary), fmtMoney(draft.insurance_salary ?? autoFill.proposed_insurance_salary)],
    ["Phụ cấp", [allowances.meal_fuel_allowance, allowances.position_allowance].filter((v) => v !== null && v !== undefined).map(fmtMoney).join(" + ") || "Chưa có dữ liệu", [allowances.meal_fuel_allowance, allowances.position_allowance].filter((v) => v !== null && v !== undefined).map(fmtMoney).join(" + ") || "Chưa có dữ liệu"],
    ["Phòng ban", employee.department_name || "Chưa có dữ liệu", employee.department_name || "Kế thừa"],
    ["Chức danh", employee.position_name || "Chưa có dữ liệu", autoFill.proposed_job_title || employee.position_name || "Kế thừa"],
    ["Trạng thái", DRAFT_STATUS_LABELS[oldContract.status] || oldContract.status || "Hiện hành", DRAFT_STATUS_LABELS[draft.status] || draft.status || "Bản dự thảo"],
    ["File liên quan", oldFile, draft.draft_file_name || "Chưa có file dự thảo"],
  ];
  return `<div class="mt-3 p-3 rounded border border-surface-variant bg-surface-container-lowest md:col-span-2">
    <div class="flex flex-col md:flex-row md:items-center justify-between gap-2 mb-2">
      <div class="font-label-md text-label-md text-on-surface">C. So sánh hợp đồng gốc và bản dự thảo mới</div>
      <div class="text-label-sm text-primary">Trạng thái xử lý: ${esc(statusText)}</div>
    </div>
    <div class="overflow-x-auto"><table class="w-full text-left border-collapse text-label-sm"><thead><tr class="bg-surface-container-high"><th class="px-2 py-1">Nội dung</th><th class="px-2 py-1">Hợp đồng gốc</th><th class="px-2 py-1">Bản dự thảo mới</th></tr></thead><tbody>${rows
      .map(
        ([label, oldValue, newValue]) =>
          `<tr class="border-t border-surface-variant"><td class="px-2 py-1 text-on-surface-variant">${esc(label)}</td><td class="px-2 py-1">${esc(oldValue || "Chưa có dữ liệu")}</td><td class="px-2 py-1">${esc(newValue || "Chưa có dữ liệu")}</td></tr>`,
      )
      .join("")}</tbody></table></div>
    <div class="mt-2 text-label-sm text-on-surface-variant">Bản dự thảo mới chỉ là hợp đồng chính thức sau khi được phê duyệt, ký hợp lệ và hoàn tất. Hợp đồng gốc không bị ghi đè.</div>
  </div>`;
};
