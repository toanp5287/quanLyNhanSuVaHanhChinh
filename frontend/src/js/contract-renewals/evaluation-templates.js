import { esc } from "./format.js";

export const EVALUATION_ITEMS = {
  HR: [
    ["personnel_contract_status", "Tình trạng nhân sự và hợp đồng"],
    ["staffing_need", "Nhu cầu sử dụng nhân viên"],
    ["legal_conditions", "Điều kiện pháp lý của loại hợp đồng dự kiến"],
    ["hr_issues", "Các vấn đề nhân sự cần lưu ý"],
  ],
  MANAGER: [
    ["work_result", "Kết quả công việc"],
    ["expertise", "Năng lực chuyên môn"],
    ["work_attitude", "Thái độ làm việc"],
    ["strengths", "Ưu điểm"],
    ["limitations", "Hạn chế"],
    ["general_comment", "Nhận xét chung"],
  ],
};

export const LEGACY_EVALUATION_LABELS = {
  ...Object.fromEntries(EVALUATION_ITEMS.HR),
  ...Object.fromEntries(EVALUATION_ITEMS.MANAGER),
  task_completion: "Mức độ hoàn thành nhiệm vụ",
  responsibility: "Thái độ làm việc và trách nhiệm",
  role_suitability: "Khả năng tiếp tục đảm nhiệm vị trí",
  department_need: "Nhu cầu nhân sự của bộ phận",
};

export const MANAGER_EVALUATION_RESULTS = [
  "Tiếp tục tái ký",
  "Tái ký có điều kiện",
  "Không tiếp tục tái ký",
];

export const EVALUATION_RESULTS = [
  ...MANAGER_EVALUATION_RESULTS,
  "Đề xuất tiếp tục sử dụng",
  "Không đề xuất tiếp tục sử dụng",
  "Yêu cầu bổ sung",
];

export const renderHrEvaluationPanel = () => `
  <div id="crEvaluationPanel" class="hidden px-space-md py-space-sm border-b border-surface-variant bg-surface-container-low">
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div>
        <div class="font-label-md text-label-md text-on-surface">Đánh giá bước 5 - sau khi HR gửi yêu cầu</div>
        <div class="text-label-sm text-on-surface-variant">HR chủ động tạo yêu cầu đánh giá cho quản lý trực tiếp, xem kết quả và ghi nhận đánh giá của mình.</div>
      </div>
      <div class="flex gap-2">
        <input id="crEvalKeyword" class="h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Mã hồ sơ, mã NV, tên NV">
        <button id="crEvalRefresh" type="button" class="h-9 px-3 rounded border border-surface-variant">Làm mới</button>
      </div>
    </div>
    <div id="crEvalBody" class="mt-3 font-body-sm text-body-sm text-on-surface"></div>
    ${renderEvaluationForm("HR", "crEvalFormPanel")}
  </div>`;

export const renderManagerEvaluationSection = () => `
<section id="crManagerEvaluationSection" class="bg-surface-container-lowest rounded-lg shadow-sm overflow-hidden border border-surface-variant mb-space-md">
  <div class="px-space-md py-space-md border-b border-surface-variant flex flex-col md:flex-row md:items-center justify-between gap-2">
    <div>
      <h2 class="font-headline-sm text-headline-sm text-on-surface font-bold">Đánh giá &amp; duyệt đơn tái ký (Quản lý trực tiếp)</h2>
      <p class="font-body-sm text-body-sm text-on-surface-variant mt-1">Quản lý trực tiếp thực hiện đánh giá tái ký và phê duyệt đơn tái ký của nhân sự cấp dưới trực tiếp (kể cả trưởng phòng trực thuộc).</p>
    </div>
    <button id="crMgrEvalRefresh" type="button" class="h-9 px-3 rounded border border-surface-variant">Làm mới</button>
  </div>
  <div id="crMgrEvalBody" class="font-body-sm text-body-sm text-on-surface"></div>
  ${renderEvaluationForm("MANAGER", "crMgrEvalFormPanel")}
  <div id="crMgrApprovalBox" class="border-t border-surface-variant">
    <div class="px-space-md py-space-sm bg-surface-container-low border-b border-surface-variant">
      <div class="font-label-md text-label-md text-on-surface font-semibold">Đơn tái ký chờ phê duyệt</div>
      <div class="text-label-sm text-on-surface-variant">Các đề xuất tái ký hợp đồng của nhân sự trực thuộc đang chờ bạn duyệt.</div>
    </div>
    <div id="crMgrApprovalBody" class="font-body-sm text-body-sm text-on-surface"></div>
  </div>
</section>`;

export const renderEvaluationForm = (role, panelId) => {
  const isManager = role === "MANAGER";
  const items = EVALUATION_ITEMS[role]
    .map(
      ([key, label]) => `
      <label class="text-label-sm text-on-surface-variant">${esc(label)}${isManager ? ' <span class="text-error">*</span>' : ""}
        <textarea data-eval-item="${key}" rows="2" maxlength="2000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Nhập ${esc(label.toLowerCase())}"></textarea>
      </label>`,
    )
    .join("");
  const resultList = isManager ? MANAGER_EVALUATION_RESULTS : EVALUATION_RESULTS;
  const options = resultList
    .map((value) => `<option value="${esc(value)}">${esc(value)}</option>`)
    .join("");
  return `
  <div id="${panelId}" class="hidden mt-3 rounded border border-surface-variant bg-surface-container-lowest p-4">
    <div class="flex items-center justify-between gap-2">
      <div id="${panelId}Title" class="font-label-md text-label-md text-on-surface">Phiếu đánh giá nhân viên</div>
      <button type="button" class="eval-close px-2 py-1 rounded border border-surface-variant text-label-sm">Đóng</button>
    </div>
    <div id="${panelId}Detail" class="hidden mt-3 rounded bg-surface-container-low px-3 py-2 text-label-sm text-on-surface-variant whitespace-pre-line"></div>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">${items}</div>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
      <label class="text-label-sm text-on-surface-variant">${isManager ? 'Đề xuất của quản lý <span class="text-error">*</span>' : "Kết quả đánh giá"}
        <select data-eval-result class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest"><option value="">Chọn đề xuất</option>${options}</select>
      </label>
      <label class="text-label-sm text-on-surface-variant">Lý do đề xuất <span class="text-error">*</span>
        <textarea data-eval-note rows="2" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Bắt buộc nhập lý do đề xuất"></textarea>
      </label>
    </div>
    <div class="flex flex-col md:flex-row md:items-center justify-between gap-2 mt-4">
      <div id="${panelId}Message" data-eval-message class="hidden font-label-sm text-label-sm"></div>
      <button type="button" class="eval-submit h-9 px-4 rounded bg-primary text-on-primary disabled:opacity-50">${isManager ? "Gửi kết quả về HR" : "Lưu đánh giá"}</button>
    </div>
  </div>`;
};
