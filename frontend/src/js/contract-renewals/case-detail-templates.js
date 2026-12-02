import { esc, fmtDate, fmtMoney } from "./format.js";

const LABELS = {
  employee_id: "Mã NV",
  employee_code: "Mã nhân viên",
  full_name: "Họ tên",
  gender: "Giới tính",
  dob: "Ngày sinh",
  phone: "Điện thoại",
  email: "Email",
  address: "Địa chỉ",
  citizen_id: "CCCD/CMND",
  tax_code: "Mã thuế",
  bank_account: "Tài khoản",
  bank_name: "Ngân hàng",
  hire_date: "Vào làm",
  resign_date: "Nghỉ việc",
  work_status: "Trạng thái",
  department_name: "Phòng ban",
  position_name: "Chức danh",
  grade_level: "Cấp bậc",
  job_description: "Mô tả công việc",
  dependents_count: "Số người phụ thuộc",
  contract_id: "Mã HĐ",
  contract_code: "Số HĐ",
  contract_type: "Loại HĐ",
  start_date: "Bắt đầu",
  end_date: "Kết thúc",
  status: "Trạng thái",
  note: "Ghi chú",
  file_name: "Tên file",
  file_category: "Loại file",
  file_group_code: "Nhóm file",
  version_no: "Phiên bản",
  is_current: "Đang dùng",
  created_at: "Tạo lúc",
  salary: "Lương",
  insurance_salary: "Lương BHXH",
  meal_fuel_allowance: "Phụ cấp ăn/uống/xăng",
  position_allowance: "Phụ cấp chức danh",
  contract_signed_salary: "Lương ký HĐ hiện tại",
  contract_insurance_salary: "Lương BHXH HĐ hiện tại",
  proposed_signed_salary: "Lương ký đề xuất",
  proposed_insurance_salary: "Lương BHXH đề xuất",
  proposed_allowances: "Phụ cấp đề xuất",
  proposed_changes: "Thay đổi đề xuất",
  additional_amounts: "Khoản bổ sung",
  kind: "Loại",
  occurred_at: "Thời điểm",
  action_type: "Hành động",
  decision_code: "Số quyết định",
  old_salary: "Lương cũ",
  new_salary: "Lương mới",
  effective_date: "Hiệu lực",
  to_position_title: "Chức danh mới",
  work_date: "Ngày",
  late_minutes: "Trễ (phút)",
  early_leave_minutes: "Về sớm (phút)",
  leave_type: "Loại nghỉ",
  reason_category: "Nhóm lý do",
  paid_workday: "Ngày công hưởng lương",
  reason: "Lý do",
  action_code: "Hành động",
  evaluated_at: "Đánh giá lúc",
  result: "Kết quả",
  record_type: "Loại",
  title: "Tiêu đề",
  amount: "Số tiền",
  applied_month: "Tháng áp dụng",
  decision_date: "Ngày quyết định",
  case_id: "Mã hồ sơ",
  case_code: "Mã hồ sơ",
  case_status: "Trạng thái",
  current_stage: "Bước hiện tại",
  proposal_status: "Đề xuất",
  draft_status: "Soạn thảo",
  employee_review_status: "NV xem xét",
  sign_status: "Ký",
  completion_status: "Hoàn tất",
  employee_intent: "Nguyện vọng",
  employee_responded_at: "Phản hồi lúc",
  new_contract_id: "HĐ mới",
  completed_at: "Hoàn tất lúc",
  updated_at: "Cập nhật lúc",
  result_code: "Kết quả",
};

const displayValue = (key, value) => {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "object") return esc(JSON.stringify(value));
  if (/salary|allowance|amount/i.test(key)) return esc(fmtMoney(value));
  if (/date|_at$|time/i.test(key)) return esc(fmtDate(value));
  if (value === 1 || value === true) return "Có";
  if (value === 0 || value === false) return "Không";
  return esc(value);
};

const renderItems = (value) => {
  if (!value?.available) {
    return `<div class="px-3 py-2 text-label-sm text-on-surface-variant">${esc(value?.message || "Chưa có dữ liệu")}</div>`;
  }
  const items = value.items || [];
  if (!items.length) {
    return `<div class="px-3 py-2 text-label-sm text-on-surface-variant">Chưa có dữ liệu</div>`;
  }
  const keys = Object.keys(items[0]).filter(
    (key) => !key.startsWith("payload") && key !== "completion_status",
  );
  return `<div class="overflow-x-auto"><table class="w-full text-left text-label-sm"><thead><tr class="bg-surface-container-low">${keys.map((key) => `<th class="px-2 py-1 whitespace-nowrap">${esc(LABELS[key] || key)}</th>`).join("")}</tr></thead><tbody>${items.map((item) => `<tr class="border-t border-surface-container-high">${keys.map((key) => `<td class="px-2 py-1 align-top">${displayValue(key, item[key])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
};

const renderGroup = (title, value, subtitle = "") => `
  <details class="rounded border border-surface-variant bg-surface-container-lowest">
    <summary class="cursor-pointer px-3 py-2 font-label-md text-label-md text-on-surface">${esc(title)}${subtitle ? ` <span class="text-on-surface-variant">${esc(subtitle)}</span>` : ""}</summary>
    <div class="px-3 pb-3">
      ${value?.source ? `<div class="pt-2 text-label-sm text-on-surface-variant">Nguồn: ${esc(value.source)}${value.updated_at ? ` · Cập nhật: ${esc(value.updated_at)}` : ""}</div>` : ""}
      ${renderItems(value)}
    </div>
  </details>`;

const renderNested = (title, value, children) => `
  <details class="rounded border border-surface-variant bg-surface-container-lowest">
    <summary class="cursor-pointer px-3 py-2 font-label-md text-label-md text-on-surface">${esc(title)}</summary>
    <div class="px-3 pb-3 space-y-2">
      ${children.map(([label, item]) => `<div><div class="pt-2 font-label-sm text-label-sm text-on-surface-variant">${esc(label)}</div>${renderItems(item)}</div>`).join("")}
      ${value?.note ? `<div class="pt-2 text-label-sm text-on-surface-variant">${esc(value.note)}</div>` : ""}
    </div>
  </details>`;

export const renderCaseDetailPanel = () => `
  <section id="crCaseDetailSection" class="hidden px-space-md py-space-sm border-b border-surface-variant bg-surface-container-low">
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <div class="font-label-md text-label-md text-on-surface">Chi tiết hồ sơ tái ký</div>
        <div id="crCaseDetailMeta" class="text-label-sm text-on-surface-variant">Chưa chọn hồ sơ.</div>
      </div>
      <div class="flex gap-2">
        <button id="crCaseDetailReview" type="button" class="h-9 px-3 rounded bg-primary text-on-primary disabled:opacity-50">Đã kiểm tra hồ sơ</button>
        <button id="crCaseDetailClose" type="button" class="h-9 px-3 rounded border border-surface-variant">Đóng</button>
      </div>
    </div>
    <div id="crCaseDetailMessage" class="hidden mt-2 font-label-sm text-label-sm"></div>
    <div id="crCaseDetailGroups" class="mt-3 grid grid-cols-1 xl:grid-cols-2 gap-2"></div>
  </section>`;

export const renderCaseDetailGroups = (data) => `
  ${renderGroup("1. Thông tin nhân viên", data.employee)}
  ${renderGroup("2. Hợp đồng hiện tại", data.current_contract)}
  ${renderGroup("3. File hợp đồng và phụ lục", data.contract_files)}
  ${renderGroup("4. Lương, BHXH, phụ cấp và khoản bổ sung", data.compensation)}
  ${renderNested("5. Lịch sử thay đổi hợp đồng và lương", data.change_history, [
    ["Hợp đồng", data.change_history?.contract_changes],
    ["Lương", data.change_history?.salary_changes],
  ])}
  ${renderNested("6. Chấm công, nghỉ phép và vi phạm", data.attendance_leave_violations, [
    ["Chấm công", data.attendance_leave_violations?.attendance],
    ["Nghỉ phép", data.attendance_leave_violations?.leave],
    ["Vi phạm", data.attendance_leave_violations?.violations],
  ])}
  ${renderGroup("7. Kết quả đánh giá công việc", data.evaluation)}
  ${renderGroup("8. Khen thưởng, kỷ luật", data.rewards_discipline)}
  ${renderGroup("9. Lịch sử tái ký trước đó", data.prior_renewals)}
  ${renderNested("10. Trạng thái và lịch sử xử lý hồ sơ hiện tại", data.current_renewal, [
    ["Trạng thái", data.current_renewal],
    ["Lịch sử xử lý", data.current_renewal?.history],
  ])}`;
