import { esc, fmtDate, fmtMoney } from "./format.js";
import { renderRenewalDraftComparison } from "./contract-draft-templates.js";

const TABS = [
  ["contract", "Hồ sơ & hợp đồng"],
  ["evidence", "Phụ lục & lịch sử"],
  ["behavior", "Chấm công & kỷ luật"],
  ["workflow", "Tái ký & xử lý"],
];

const LABELS = {
  employee_code: "Mã nhân viên",
  full_name: "Họ và tên",
  gender: "Giới tính",
  date_of_birth: "Ngày sinh",
  phone: "Số điện thoại",
  email: "Email",
  department_name: "Phòng ban",
  position_name: "Chức danh",
  contract_code: "Mã hợp đồng",
  contract_type: "Loại hợp đồng",
  start_date: "Ngày bắt đầu",
  end_date: "Ngày hết hạn",
  effective_date: "Ngày hiệu lực",
  status: "Trạng thái",
  display_status: "Trạng thái hợp đồng",
  signed_salary: "Mức lương ký",
  contract_signed_salary: "Mức lương theo hợp đồng",
  contract_insurance_salary: "Mức lương đóng bảo hiểm",
  file_name: "Tên file",
  file_type: "Loại file",
  version_no: "Phiên bản",
  uploaded_at: "Ngày đính kèm",
  created_at: "Ngày tạo",
  updated_at: "Cập nhật lúc",
  case_code: "Mã hồ sơ",
  case_status: "Trạng thái hồ sơ",
  current_stage: "Bước hiện tại",
  proposal_status: "Trạng thái đề xuất",
  approval_status: "Trạng thái phê duyệt",
  approved_at: "Ngày phê duyệt",
  approval_note: "Ý kiến phê duyệt",
  employee_intent: "Nguyện vọng nhân viên",
  employee_intent_note: "Ghi chú nguyện vọng",
  employee_responded_at: "Ngày nhân viên phản hồi",
  response_due_at: "Hạn phản hồi",
  reviewed_at: "Ngày kiểm tra",
  reviewer_name: "Người kiểm tra",
  decision: "Quyết định",
  decision_note: "Ghi chú quyết định",
  reason: "Lý do",
  note: "Ghi chú",
  note_text: "Ghi chú",
  description: "Diễn giải",
  result: "Kết quả",
  action: "Thao tác",
  stage: "Bước xử lý",
  signer_name: "Người ký",
  signature_method: "Phương thức ký",
  signed_at: "Ngày ký",
  month: "Tháng",
  work_days: "Số ngày công",
  leave_days: "Số ngày nghỉ",
  late_count: "Số lần muộn",
  leave_type: "Loại nghỉ",
  from_date: "Từ ngày",
  to_date: "Đến ngày",
  reward_type: "Loại khen thưởng",
  discipline_type: "Loại kỷ luật",
  amount: "Số tiền",
  proposed_contract_type: "Loại hợp đồng đề xuất",
  proposed_start_date: "Ngày bắt đầu đề xuất",
  proposed_end_date: "Ngày kết thúc đề xuất",
  proposed_signed_salary: "Mức lương đề xuất",
  proposed_job_title: "Chức danh đề xuất",
  new_contract_code: "Mã hợp đồng mới",
  new_start_date: "Ngày bắt đầu hợp đồng mới",
  new_end_date: "Ngày kết thúc hợp đồng mới",
};

const STATUS_LABELS = {
  ACTIVE: "Hiện hành",
  EXPIRING_SOON: "Sắp hết hạn",
  EXPIRED: "Quá hạn",
  DRAFT: "Nháp",
  SUBMITTED: "Đã gửi",
  CB_REVIEW: "Chờ C&B",
  APPROVAL: "Chờ phê duyệt",
  APPROVED: "Đã phê duyệt",
  REJECTED: "Từ chối",
  RETURNED_FOR_SUPPLEMENT: "Trả bổ sung",
  CLOSED: "Đã đóng",
  PENDING_SIGN: "Chờ ký",
  SIGNED: "Đã ký",
  COMPLETED: "Hoàn tất",
  TERMINATED: "Đã chấm dứt",
  "Đồng ý": "Đồng ý",
  "Không đồng ý": "Không đồng ý",
};

const SOURCE_LABELS = {
  "employees / departments / positions": "Hồ sơ nhân viên",
  employees: "Hồ sơ nhân viên",
  contracts: "Hợp đồng hiện tại",
  contract_files: "File hợp đồng",
  signed_files: "File đã ký",
  "employees / positions / contracts / contract_renewals": "Lịch sử hợp đồng",
  "contract_submission_history / contract_approval_logs / work_histories": "Quá trình trình ký",
  "attendances / leave_requests": "Chấm công và nghỉ phép",
  "contract_renewal_logs": "Nhật ký tái ký",
  "rewards_disciplines": "Khen thưởng và kỷ luật",
  "contract_renewals": "Hồ sơ tái ký",
  "contract_renewals / contract_renewal_logs": "Quá trình tái ký",
  "contract_renewals (đề xuất/phê duyệt)": "Đề xuất đã phê duyệt",
  evaluation: "Đánh giá tái ký",
};

const HIDDEN_KEYS = new Set([
  "source",
  "source_key",
  "eligibility",
  "payload_before",
  "payload_after",
  "limitations",
]);

const EMPTY = `<div class="text-label-sm text-on-surface-variant py-2">Chưa có dữ liệu</div>`;
const labelOf = (key) =>
  LABELS[key] ||
  String(key)
    .replace(/_/g, " ")
    .replace(/^./, (char) => char.toUpperCase());
const isVisibleKey = (key) =>
  !HIDDEN_KEYS.has(key) && !key.endsWith("_id") && !key.startsWith("payload_");

const valueOf = (key, value) => {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "object") return "-";
  if (STATUS_LABELS[value]) return STATUS_LABELS[value];
  if (/date$|_at$/.test(key)) return fmtDate(value);
  if (/salary|amount|allowance/.test(key)) return fmtMoney(value);
  return String(value);
};

const renderTable = (group, fallbackTitle) => {
  const items = Array.isArray(group?.items) ? group.items : [];
  if (!items.length) return EMPTY;
  const keys = [
    ...new Set(items.flatMap((item) => Object.keys(item || {}))),
  ].filter(isVisibleKey).slice(0, 7);
  if (!keys.length) return EMPTY;
  return `<div class="overflow-x-auto"><table class="w-full text-left border-collapse text-label-sm"><thead><tr class="bg-surface-container-high"><th class="px-2 py-1 whitespace-nowrap">${keys
    .map((key) => esc(labelOf(key)))
    .join("</th><th class=\"px-2 py-1 whitespace-nowrap\">")}</th></tr></thead><tbody>${items
    .map(
      (item) =>
        `<tr class="border-t border-surface-variant">${keys
          .map(
            (key) =>
              `<td class="px-2 py-1 align-top">${esc(valueOf(key, item?.[key]))}</td>`,
          )
          .join("")}</tr>`,
    )
    .join("")}</tbody></table></div>`;
};

const renderSubSection = (value, fallbackTitle) => {
  if (!value || typeof value !== "object") return EMPTY;
  if (Array.isArray(value.items)) {
    const title = SOURCE_LABELS[value.source] || fallbackTitle;
    return `<div class="mb-3"><div class="font-label-md text-label-md text-primary mb-1">${esc(title)}</div>${renderTable(value, title)}</div>`;
  }
  const entries = Object.entries(value).filter(
    ([key, item]) => key !== "eligibility" && item && typeof item === "object",
  );
  if (!entries.length) return EMPTY;
  return entries
    .map(([key, item]) => renderSubSection(item, SOURCE_LABELS[key] || labelOf(key)))
    .join("");
};

export const renderSourceGroupBody = (value) => renderSubSection(value, "Dữ liệu liên quan");

const detail = (label, value) => `
  <div class="flex justify-between gap-3 py-1 border-b border-surface-variant/60 last:border-0">
    <span class="text-on-surface-variant whitespace-nowrap">${esc(label)}</span>
    <span class="text-right text-on-surface font-medium">${esc(value)}</span>
  </div>`;

export const renderSourceSummary = (data = {}, item = {}) => {
  const groups = data.groups || {};
  const employee = groups.employee_profile?.items?.[0] || {};
  const contract = groups.current_contract?.items?.[0] || {};
  const compensation = groups.current_contract?.compensation?.items?.[0] || {};
  const files = groups.related_files?.contract_files?.items?.[0] || {};
  const signedFile = groups.related_files?.signed_files?.items?.[0] || {};
  const signedCount = item?.renewal_review?.definite_term_signed_count;
  const canViewSalary = data.permissions?.view_salary !== false;
  const salary = canViewSalary
    ? compensation.contract_signed_salary ??
      contract.signed_salary ??
      item?.contract?.signed_salary
    : null;
  const salaryText = canViewSalary ? fmtMoney(salary) : "Không có quyền xem";
  const file = files.file_name ? files : signedFile;
  const fileText = file.file_name
    ? `${file.file_name}${file.version_no ? ` (phiên bản ${file.version_no})` : ""}`
    : "Chưa có dữ liệu";
  const gender = { MALE: "Nam", FEMALE: "Nữ", OTHER: "Khác" }[employee.gender] || employee.gender;
  return `<div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
    <div class="p-3 rounded border border-surface-variant bg-surface-container-lowest">
      <div class="font-label-md text-label-md text-on-surface mb-2">A. Thông tin nhân viên</div>
      ${detail("Mã nhân viên", employee.employee_code || "Chưa có dữ liệu")}
      ${detail("Họ và tên", employee.full_name || "Chưa có dữ liệu")}
      ${detail("Giới tính", gender || "Chưa có dữ liệu")}
      ${detail("Ngày sinh", fmtDate(employee.date_of_birth))}
      ${detail("Số điện thoại", employee.phone || "Chưa có dữ liệu")}
      ${detail("Email", employee.email || "Chưa có dữ liệu")}
      ${detail("Phòng ban", employee.department_name || "Chưa có dữ liệu")}
      ${detail("Chức danh", employee.position_name || "Chưa có dữ liệu")}
    </div>
    <div class="p-3 rounded border border-surface-variant bg-surface-container-lowest">
      <div class="font-label-md text-label-md text-on-surface mb-2">B. Hợp đồng cũ</div>
      ${detail("Mã hợp đồng", contract.contract_code || item?.contract?.contract_code || "Chưa có dữ liệu")}
      ${detail("Loại hợp đồng", contract.contract_type || item?.contract?.contract_type || "Chưa có dữ liệu")}
      ${detail("Ngày bắt đầu", fmtDate(contract.start_date || item?.contract?.start_date))}
      ${detail("Ngày hết hạn", fmtDate(contract.end_date || item?.contract?.end_date))}
      ${detail("Trạng thái hợp đồng", STATUS_LABELS[contract.display_status || contract.status || item?.contract?.display_status] || contract.status || "Chưa có dữ liệu")}
      ${detail("Số lần ký", signedCount ?? "Chưa có dữ liệu")}
      ${detail("Mức lương theo hợp đồng", salaryText)}
      ${detail("File hợp đồng", fileText)}
    </div>
    ${renderRenewalDraftComparison(data, item)}
  </div>`;
};

const groupCard = (key, title) => `
  <div class="p-3 rounded border border-surface-variant bg-surface-container-lowest">
    <div class="font-label-md text-label-md text-on-surface mb-2">${esc(title)}</div>
    <div data-source-body="${key}"><div class="text-label-sm text-on-surface-variant">Chưa tải dữ liệu.</div></div>
  </div>`;

export const renderSourcePanel = () => `
<div id="crSourcePanel" class="hidden px-space-md py-space-md border-b border-surface-variant bg-surface-container-low">
  <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
    <div>
      <div class="font-label-md text-label-md text-on-surface">Chi tiết hợp đồng cũ & chuẩn bị tái ký</div>
      <div id="crSourceMeta" class="text-label-sm text-on-surface-variant">-</div>
      <div id="crSourceEligibility" class="text-label-sm mt-1"></div>
    </div>
    <div class="flex gap-2">
      <button id="crSourceClose" type="button" data-source-action="close" class="h-8 px-3 rounded border border-surface-variant text-label-sm">Đóng</button>
      <button id="crSourceCreate" type="button" data-source-action="create" class="hidden h-8 px-3 rounded bg-primary text-on-primary text-label-sm">Tái ký hợp đồng</button>
    </div>
  </div>
  <div id="crSourceMessage" class="hidden font-label-sm text-label-sm mt-2"></div>
  <div class="flex gap-2 mt-3 overflow-x-auto">
    ${TABS.map(
      ([key, label], index) =>
        `<button type="button" data-source-step-target="${key}" class="cr-source-step ${index === 0 ? "bg-primary text-on-primary" : "bg-surface-container-high text-on-surface-variant"} h-8 px-3 rounded whitespace-nowrap text-label-sm">${esc(label)}</button>`,
    ).join("")}
  </div>
  <div data-source-panel="contract" class="mt-3"><div id="crSourceSummary">Chưa tải dữ liệu.</div></div>
  <div data-source-panel="evidence" class="hidden mt-3 grid grid-cols-1 xl:grid-cols-2 gap-3">
    ${groupCard("related_files", "Phụ lục / hồ sơ liên quan / file đính kèm")}
    ${groupCard("contract_history", "Lịch sử hợp đồng")}
  </div>
  <div data-source-panel="behavior" class="hidden mt-3 grid grid-cols-1 xl:grid-cols-2 gap-3">
    ${groupCard("attendance_leave", "Chấm công / nghỉ phép")}
    ${groupCard("rewards_discipline", "Khen thưởng / kỷ luật")}
  </div>
  <div data-source-panel="workflow" class="hidden mt-3 grid grid-cols-1 xl:grid-cols-2 gap-3">
    ${groupCard("renewal_history", "Lịch sử tái ký")}
    ${groupCard("processing_history", "Quá trình xử lý / đề xuất đã duyệt")}
  </div>
</div>`;
