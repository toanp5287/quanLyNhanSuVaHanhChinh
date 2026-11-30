import api from "../../services/api.js";
import { employeeState } from "./state.js";
import { esc, fmtDate, setEmployeeCardMessage } from "./format.js";

let employeeRequestSeq = 0;

const renderEmployeeRequests = () => {
  const body = document.getElementById("crEmployeeBody");
  if (!body) return;
  if (employeeState.loading) {
    body.innerHTML = `<div class="px-space-md py-6 text-center text-on-surface-variant">Đang tải yêu cầu tái ký...</div>`;
    return;
  }
  if (employeeState.error) {
    body.innerHTML = `<div class="px-space-md py-6 text-center text-error">${esc(employeeState.error)}</div>`;
    return;
  }
  if (!employeeState.requests.length) {
    body.innerHTML = `<div class="px-space-md py-6 text-center text-on-surface-variant">Không có yêu cầu xác nhận tái ký nào.</div>`;
    return;
  }
  body.innerHTML = employeeState.requests.map((request) => {
    const responded = Boolean(request.responded || request.employee_responded_at);
    const responseBlock = responded
      ? `<div class="mt-3 rounded bg-surface-container-low px-3 py-2 text-label-sm text-on-surface-variant">
          <div>Phản hồi: <span class="font-medium ${String(request.employee_intent) === "Không đồng ý" ? "text-error" : "text-primary"}">${esc(request.employee_intent || "-")}</span> · ${esc(request.employee_responded_at || "-")}</div>
          ${request.employee_intent_note ? `<div class="mt-1">Ghi chú/lý do: ${esc(request.employee_intent_note)}</div>` : ""}
        </div>`
      : `<div class="mt-3 grid grid-cols-1 md:grid-cols-[220px_1fr] gap-3">
          <label class="text-label-sm text-on-surface-variant">Phản hồi nguyện vọng<select data-role="employee-intent" class="mt-1 w-full h-9 px-2 rounded border border-surface-variant bg-surface-container-lowest"><option value="">Chọn phản hồi</option><option value="Đồng ý">Đồng ý tái ký</option><option value="Không đồng ý">Không đồng ý tái ký</option></select></label>
          <label class="text-label-sm text-on-surface-variant">Nguyện vọng/lý do<textarea data-role="employee-note" rows="2" maxlength="5000" class="mt-1 w-full px-2 py-2 rounded border border-surface-variant bg-surface-container-lowest" placeholder="Ví dụ: nguyện vọng công việc/vị trí/lương/phụ cấp hoặc lý do không đồng ý"></textarea></label>
        </div>
        <div class="mt-3 flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div data-role="employee-message" class="hidden font-label-sm text-label-sm"></div>
          <button type="button" class="h-9 px-4 rounded bg-primary text-on-primary font-label-md text-label-md disabled:opacity-50" data-action="submit-employee-response" data-id="${esc(request.case_id)}">Gửi phản hồi</button>
        </div>`;
    return `<div class="px-space-md py-space-sm border-b border-surface-variant last:border-b-0" data-case-id="${esc(request.case_id)}">
      <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
        <div class="font-label-md text-label-md text-on-surface">Hồ sơ ${esc(request.case_code || "-")} · Hợp đồng ${esc(request.contract?.contract_code || "-")}</div>
        <span class="px-2 py-1 rounded text-label-sm ${responded ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}">${responded ? "Đã phản hồi" : "Chưa phản hồi"}</span>
      </div>
      <div class="mt-1 text-label-sm text-on-surface-variant">Ngày hết hạn HĐ: ${fmtDate(request.contract?.end_date)} · Gửi lúc: ${esc(request.sent_at || "-")} · Hạn phản hồi: ${esc(request.response_due_at || "-")}</div>
      <div class="mt-2 rounded bg-surface-container-low px-3 py-2 font-body-sm text-body-sm text-on-surface">${esc(request.request_content || "HR chưa ghi nội dung yêu cầu.")}</div>
      ${responseBlock}
    </div>`;
  }).join("");
};

export const renderContractRenewalEmployeeSection = () => `
<section id="crEmployeeSection" class="bg-surface-container-lowest rounded-lg shadow-sm overflow-hidden border border-surface-variant">
  <div class="px-space-md py-space-md border-b border-surface-variant flex flex-col md:flex-row md:items-center justify-between gap-2">
    <div>
      <h2 class="font-headline-sm text-headline-sm text-on-surface font-bold">Yêu cầu xác nhận tái ký hợp đồng</h2>
      <p class="font-body-sm text-body-sm text-on-surface-variant mt-1">Xem yêu cầu HR gửi và phản hồi nguyện vọng của bạn. Không đồng ý sẽ không chấm dứt hợp đồng hiện tại.</p>
    </div>
    <button type="button" class="h-9 px-3 rounded border border-surface-variant font-label-md text-label-md" data-action="refresh-employee-requests">Làm mới</button>
  </div>
  <div id="crEmployeeBody" class="font-body-sm text-body-sm text-on-surface"></div>
</section>`;

const loadEmployeeRenewalRequests = async () => {
  const seq = ++employeeRequestSeq;
  employeeState.loading = true;
  employeeState.error = "";
  renderEmployeeRequests();
  try {
    const res = await api.get("/contract-renewals/me/requests");
    if (seq !== employeeRequestSeq) return;
    const requests = res.data?.requests;
    employeeState.requests = Array.isArray(requests) ? requests : [];
  } catch (error) {
    if (seq !== employeeRequestSeq) return;
    employeeState.error =
      error.response?.data?.message || "Không thể tải yêu cầu tái ký của bạn.";
    employeeState.requests = [];
  } finally {
    if (seq === employeeRequestSeq) {
      employeeState.loading = false;
      renderEmployeeRequests();
    }
  }
};

const submitEmployeeRenewalResponse = async (caseId, button) => {
  const card = [...document.querySelectorAll("[data-case-id]")].find(
    (node) => node.getAttribute("data-case-id") === String(caseId),
  );
  const intent =
    card?.querySelector('[data-role="employee-intent"]')?.value || "";
  const note =
    card?.querySelector('[data-role="employee-note"]')?.value.trim() || "";
  if (!intent) {
    setEmployeeCardMessage(card, "Vui lòng chọn phản hồi.", true);
    return;
  }
  if (intent === "Không đồng ý" && !note) {
    setEmployeeCardMessage(card, "Vui lòng nhập lý do khi không đồng ý tái ký.", true);
    return;
  }
  if (button) button.disabled = true;
  setEmployeeCardMessage(card, "Đang gửi phản hồi...");
  try {
    await api.post(
      `/contract-renewals/me/requests/${encodeURIComponent(caseId)}/response`,
      { employee_intent: intent, note },
    );
    await loadEmployeeRenewalRequests();
  } catch (error) {
    setEmployeeCardMessage(
      card,
      error.response?.data?.message || "Không thể lưu phản hồi.",
      true,
    );
    if (button) button.disabled = false;
  }
};

export const initContractRenewalEmployeeSection = () => {
  const section = document.getElementById("crEmployeeSection");
  if (!section || section.dataset.renewalEmployeeBound === "1") return;
  section.dataset.renewalEmployeeBound = "1";
  section.addEventListener("click", async (event) => {
    const action = event.target
      .closest("[data-action]")
      ?.getAttribute("data-action");
    if (action === "refresh-employee-requests") {
      await loadEmployeeRenewalRequests();
      return;
    }
    if (action === "submit-employee-response") {
      const button = event.target.closest(
        '[data-action="submit-employee-response"]',
      );
      await submitEmployeeRenewalResponse(
        button?.getAttribute("data-id"),
        button,
      );
    }
  });
  loadEmployeeRenewalRequests();
};
