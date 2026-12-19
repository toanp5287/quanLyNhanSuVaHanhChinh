import { esc, fmtDate, fmtDateTime, fmtMoney } from "./format.js";

export const renderContractDraftPanels = () => `
  <section id="crDraftSection" class="hidden px-space-md py-space-sm border-b border-surface-variant bg-sky-50">
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <div class="font-label-md text-label-md text-on-surface">Tạo hợp đồng mới, gửi Nhân viên ký &amp; trình Giám đốc duyệt ký chốt</div>
        <div class="text-label-sm text-on-surface-variant">Sau khi có kết quả đánh giá Tiếp tục tái ký (hoặc Nhân viên đã đồng ý điều kiện KPI), HR tạo hợp đồng mới, gửi Nhân viên xem &amp; ký xác nhận trước, rồi trình Giám đốc duyệt &amp; ký chốt ở bước cuối.</div>
      </div>
      <div class="flex gap-2">
        <input id="crDraftCaseId" type="number" min="1" placeholder="Mã hồ sơ" class="h-9 w-32 px-2 rounded border border-surface-variant bg-surface-container-lowest">
        <button id="crDraftLoad" type="button" class="h-9 px-3 rounded border border-surface-variant bg-surface-container-lowest">Tải hồ sơ</button>
        <button id="crDraftHistory" type="button" class="h-9 px-3 rounded border border-surface-variant bg-surface-container-lowest">Lịch sử</button>
      </div>
    </div>
    <div id="crDraftSummary" class="mt-3 rounded border border-surface-variant bg-surface-container-lowest px-3 py-2 text-label-sm text-on-surface"></div>
    <div id="crDraftDeclinedBox" class="hidden mt-3 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-3 text-label-sm text-rose-950"></div>
    <div id="crDraftMessage" class="hidden mt-3 font-label-sm text-label-sm"></div>
    <div class="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-3">
      <div class="rounded border border-surface-variant bg-surface-container-lowest p-3">
        <div class="font-label-md text-label-md">1. Tạo / cập nhật hợp đồng mới dựa trên hợp đồng cũ</div>
        <div class="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label class="block text-label-sm text-on-surface-variant sm:col-span-2">Loại hợp đồng mới
            <input id="crDraftContractType" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="VD: Xác định thời hạn 12 tháng">
          </label>
          <label class="block text-label-sm text-on-surface-variant">Ngày bắt đầu
            <input id="crDraftStartDate" type="date" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest">
          </label>
          <label class="block text-label-sm text-on-surface-variant">Ngày kết thúc
            <input id="crDraftEndDate" type="date" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest">
          </label>
          <label class="block text-label-sm text-on-surface-variant">Lương ký hợp đồng
            <input id="crDraftSignedSalary" type="number" min="0" step="1000" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest">
          </label>
          <label class="block text-label-sm text-on-surface-variant">Lương bảo hiểm
            <input id="crDraftInsuranceSalary" type="number" min="0" step="1000" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest">
          </label>
        </div>
        <label class="mt-2 block text-label-sm text-on-surface-variant">File hợp đồng mới (.docx/.pdf, tùy chọn)
          <input id="crDraftFile" type="file" accept=".docx,.pdf" class="mt-1 w-full text-label-sm">
        </label>
        <label class="mt-2 block text-label-sm text-on-surface-variant">Nội dung thay đổi / Ghi chú hợp đồng mới
          <textarea id="crDraftChangeNote" rows="2" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant" placeholder="Ghi chú nội dung điều chỉnh so với hợp đồng cũ (nếu có)"></textarea>
        </label>
        <div class="mt-3 flex flex-wrap gap-2">
          <button id="crDraftSaveVersion" type="button" class="h-9 px-3 rounded bg-primary text-on-primary font-label-md text-label-md">Lưu / Tạo hợp đồng mới</button>
          <button id="crDraftSubmitReview" type="button" class="h-9 px-3 rounded border border-primary text-primary font-label-md text-label-md">Gửi hợp đồng cho Nhân viên</button>
        </div>
        <div id="crDraftVersions" class="mt-3 text-label-sm text-on-surface-variant"></div>
        <details class="mt-3 rounded border border-surface-variant p-2">
          <summary class="cursor-pointer text-label-sm text-on-surface-variant">Phân công người soạn thảo (tùy chọn)</summary>
          <label class="mt-2 block text-label-sm text-on-surface-variant">Người soạn thảo
            <select id="crDraftAssignee" class="mt-1 w-full h-8 px-2 rounded border border-surface-variant bg-surface-container-lowest text-label-sm"><option value="">Chọn người soạn</option></select>
          </label>
          <label class="mt-2 block text-label-sm text-on-surface-variant">Ghi chú<input id="crDraftAssignNote" class="mt-1 w-full h-8 px-2 rounded border border-surface-variant text-label-sm"></label>
          <div class="mt-2 flex flex-wrap gap-2">
            <button id="crDraftAssign" type="button" class="h-8 px-3 rounded bg-primary text-on-primary text-label-sm">Phân công</button>
            <button id="crDraftAccept" type="button" class="h-8 px-3 rounded border border-emerald-600 text-emerald-700 text-label-sm">Nhận việc</button>
            <button id="crDraftDecline" type="button" class="h-8 px-3 rounded border border-red-600 text-red-700 text-label-sm">Từ chối</button>
          </div>
        </details>
      </div>
      <div class="rounded border border-surface-variant bg-surface-container-lowest p-3">
        <div class="font-label-md text-label-md">2. Trình Giám đốc duyệt &amp; ký chốt (sau khi Nhân viên đã ký)</div>
        <div id="crDraftDirectorGateHint" class="mt-2 rounded border border-surface-variant bg-surface-container-low px-2.5 py-2 text-label-sm text-on-surface-variant">Chỉ mở nút Trình Giám đốc khi Nhân viên đã ký xác nhận hợp đồng mới.</div>
        <div id="crDraftSignerTargetBox" class="mt-2 rounded border border-surface-variant bg-surface-container-low px-2.5 py-2 text-label-sm text-on-surface">
          <div>Người ký đại diện công ty (mặc định): <strong id="crDraftDefaultSignerLabel">Giám đốc</strong></div>
          <label class="mt-1.5 inline-flex items-center gap-1.5 text-xs text-on-surface-variant cursor-pointer">
            <input id="crDraftUseDelegateSigner" type="checkbox" class="rounded border-surface-variant">
            <span>Chọn người ký khác / ủy quyền</span>
          </label>
          <div id="crDraftDelegateSignerWrap" class="hidden mt-2">
            <select id="crDraftDelegateSignerSelect" class="w-full h-8 px-2 rounded border border-surface-variant bg-surface-container-lowest text-label-sm">
              <option value="">Chọn người ký được ủy quyền</option>
            </select>
          </div>
        </div>
        <label class="mt-2 block text-label-sm text-on-surface-variant">Ghi chú trình Giám đốc / lưu trữ
          <input id="crDraftCompleteNote" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant" placeholder="Ghi chú trình Giám đốc duyệt & ký chốt hợp đồng tái ký">
        </label>
        <div class="mt-3 flex flex-col gap-2">
          <button id="crDraftSubmitDirector" type="button" class="w-full h-10 px-4 rounded bg-primary text-on-primary font-label-md text-label-md disabled:opacity-50" disabled>Trình Giám đốc duyệt &amp; ký</button>
          <button id="crDraftDirectorApproveSign" type="button" class="hidden w-full h-10 px-4 rounded bg-emerald-700 text-white font-label-md text-label-md disabled:opacity-50">Duyệt &amp; Ký hợp đồng (Giám đốc)</button>
        </div>
        <details class="mt-3 rounded border border-surface-variant p-2">
          <summary class="cursor-pointer text-label-sm text-on-surface-variant">Tải bản ký scan / Ghi nhận ký thủ công (tùy chọn)</summary>
          <label class="mt-2 block text-label-sm text-on-surface-variant">Người ký phía công ty (tùy chọn)
            <select id="crDraftCompleteSigner" class="mt-1 w-full h-8 px-2 rounded border border-surface-variant bg-surface-container-lowest text-label-sm"><option value="">Chọn người ký đại diện</option></select>
          </label>
          <label class="mt-2 block text-label-sm text-on-surface-variant">Thời điểm ký hoàn tất
            <input id="crDraftSignedAt" type="datetime-local" class="mt-1 w-full h-8 px-2 rounded border border-surface-variant bg-surface-container-lowest text-label-sm">
          </label>
          <label class="mt-2 block text-label-sm text-on-surface-variant">Bản hợp đồng đã ký (.pdf/.docx, tùy chọn)
            <input id="crDraftSignedFile" type="file" accept=".pdf,.docx" class="mt-1 w-full text-label-sm">
          </label>
          <button id="crDraftCompleteSigning" type="button" class="mt-2 w-full h-9 px-3 rounded border border-emerald-700 text-emerald-800 font-label-sm text-label-sm disabled:opacity-50">Hoàn tất ký kết &amp; lưu trữ thủ công</button>
          <div class="mt-2 flex gap-2">
            <button id="crDraftEmployeeAgree" type="button" class="h-8 px-2 rounded border border-emerald-600 text-emerald-700 text-label-sm">NV đồng ý</button>
            <button id="crDraftEmployeeRevise" type="button" class="h-8 px-2 rounded border border-amber-600 text-amber-700 text-label-sm">Yêu cầu sửa</button>
          </div>
          <label class="mt-2 block text-label-sm text-on-surface-variant">Lý do<input id="crDraftReason" class="mt-1 w-full h-8 px-2 rounded border border-surface-variant text-label-sm"></label>
          <div class="mt-2 grid grid-cols-2 gap-2">
            <select id="crDraftCompanySigner" class="h-8 px-2 rounded border border-surface-variant text-label-sm"><option value="">Người ký công ty</option></select>
            <select id="crDraftEmployeeSigner" class="h-8 px-2 rounded border border-surface-variant text-label-sm"><option value="">Người ký NV</option></select>
          </div>
          <button id="crDraftAssignSigners" type="button" class="mt-2 h-8 px-3 rounded border border-surface-variant text-label-sm">Phân công ký</button>
          <div class="mt-2 grid grid-cols-2 gap-2">
            <select id="crDraftSignParty" class="h-8 px-2 rounded border border-surface-variant text-label-sm"><option value="COMPANY">Công ty</option><option value="EMPLOYEE">Nhân viên</option></select>
            <input id="crDraftSignatureId" type="number" min="1" placeholder="Mã xác nhận ký" class="h-8 px-2 rounded border border-surface-variant text-label-sm">
          </div>
          <input id="crDraftNewContractId" type="number" min="1" placeholder="ID hợp đồng mới (nếu có)" class="mt-2 w-full h-8 px-2 rounded border border-surface-variant text-label-sm">
          <div class="mt-2 flex gap-2">
            <button id="crDraftSigningReady" type="button" class="h-8 px-2 rounded border border-surface-variant text-label-sm">Sẵn sàng ký</button>
            <button id="crDraftRecordSignature" type="button" class="h-8 px-2 rounded bg-emerald-700 text-white text-label-sm">Ghi nhận ký</button>
          </div>
        </details>
        <div id="crDraftSignatures" class="mt-3 text-label-sm text-on-surface-variant"></div>
      </div>
    </div>
  </section>`;

export const draftVersionRows = (versions = [], caseId = null) =>
  versions.length
    ? versions
        .map(
          (item) =>
            `<div class="flex items-center justify-between gap-2 py-0.5">
              <span>v${esc(item.version_no)} · ${esc(item.file_name || "-")} · ${esc(item.uploaded_by_name || "-")} · ${esc(item.created_at || "-")}</span>
              ${caseId && item.file_id ? `<button type="button" data-draft-download="${esc(item.file_id)}" data-file-name="${esc(item.file_name || "hop-dong.pdf")}" class="text-primary hover:underline font-medium shrink-0">Tải file</button>` : ""}
            </div>`,
        )
        .join("")
    : `<div>Chưa đính kèm file phiên bản hợp đồng.</div>`;

export const draftSignatureRows = (signatures = {}, detail = null) =>
  ["COMPANY", "EMPLOYEE"]
    .map((party) => {
      const item = signatures[party];
      if (item) {
        return `<div>${party === "COMPANY" ? "Công ty" : "Nhân viên"}: đã ký lúc ${esc(fmtDateTime(item.signed_at))} (#${esc(item.signature_id)})</div>`;
      }
      if (
        party === "EMPLOYEE" &&
        detail &&
        (detail.employee_review_status === "AGREED" ||
          detail.sign_status === "SIGNED_EMPLOYEE" ||
          detail.sign_status === "COMPLETED" ||
          detail.case_status === "COMPLETED" ||
          detail.new_contract?.employee_signed_at)
      ) {
        const at =
          detail.new_contract?.employee_signed_at ||
          detail.employee_reviewed_at ||
          detail.employee_signed_at;
        return `<div>Nhân viên: đã ký xác nhận${at ? ` lúc ${esc(fmtDateTime(at))}` : ""}</div>`;
      }
      return `<div>${party === "COMPANY" ? "Công ty" : "Nhân viên"}: chưa có xác nhận ký</div>`;
    })
    .join("");

const DRAFT_STATUS_LABELS = {
  DETECTED: "Đã bắt đầu tái ký",
  STEP_3_INTENT_SENT: "Đã gửi hỏi nguyện vọng",
  STEP_4_EMPLOYEE_RESPONSE: "Đã nhận phản hồi nhân viên",
  STEP_4_READY_FOR_EVALUATION: "NV đồng ý · Chờ gửi đánh giá",
  STEP_5_EVALUATION: "Đang đánh giá",
  STEP_5B_CONDITION_CONFIRM: "Chờ NV xác nhận điều kiện KPI",
  STEP_5B_CONDITION_DISPUTED: "NV đề nghị trao đổi điều kiện",
  STEP_6_PROPOSAL: "Đang lập đề xuất",
  STEP_7_CB_REVIEW: "C&B kiểm tra",
  STEP_8_APPROVAL: "Chờ phê duyệt",
  STEP_9_DRAFTING: "HR tạo hợp đồng mới",
  STEP_10_EMPLOYEE_SIGN: "Chờ nhân viên xem & ký",
  STEP_10_EMPLOYEE_REVIEW: "Nhân viên xem xét",
  STEP_11_HR_REVIEW_SIGNED: "NV đã ký · Chờ HR trình GĐ",
  STEP_11_SIGNING: "Đang ký kết",
  STEP_12_DIRECTOR_SIGN: "Chờ Giám đốc duyệt & ký",
  STEP_12_COMPLETED: "Đã hoàn tất tái ký",
  EMPLOYEE_DECLINED: "Nhân viên từ chối tái ký",
  NOT_RENEWED: "Không tái ký (Chờ hết hạn)",
  CLOSED_NO_RENEWAL: "Đã chốt không tái ký",
  DRAFT: "Bản dự thảo",
  PENDING_EMPLOYEE_SIGN: "Chờ nhân viên ký",
  EMPLOYEE_SIGNED: "Nhân viên đã ký",
  PENDING_APPROVAL: "Chờ Giám đốc duyệt",
  PENDING_SIGN: "Chờ ký",
  SIGNED: "Đã ký",
  ACTIVE: "Hiện hành",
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
    DRAFT_STATUS_LABELS[currentCase.case_status] ||
    currentCase.current_stage ||
    currentCase.case_status ||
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
      <div class="font-label-md text-label-md text-on-surface">C. So sánh hợp đồng gốc và hợp đồng mới</div>
      <div class="text-label-sm text-primary">Trạng thái xử lý: ${esc(statusText)}</div>
    </div>
    <div class="overflow-x-auto"><table class="w-full text-left border-collapse text-label-sm"><thead><tr class="bg-surface-container-high"><th class="px-2 py-1">Nội dung</th><th class="px-2 py-1">Hợp đồng gốc</th><th class="px-2 py-1">Hợp đồng mới</th></tr></thead><tbody>${rows
      .map(
        ([label, oldValue, newValue]) =>
          `<tr class="border-t border-surface-variant"><td class="px-2 py-1 text-on-surface-variant">${esc(label)}</td><td class="px-2 py-1">${esc(oldValue || "Chưa có dữ liệu")}</td><td class="px-2 py-1">${esc(newValue || "Chưa có dữ liệu")}</td></tr>`,
      )
      .join("")}</tbody></table></div>
    <div class="mt-2 text-label-sm text-on-surface-variant">Hợp đồng mới chỉ trở thành hợp đồng chính thức sau khi hoàn tất ký kết và lưu hệ thống. Hợp đồng gốc và toàn bộ lịch sử được giữ nguyên.</div>
  </div>`;
};
