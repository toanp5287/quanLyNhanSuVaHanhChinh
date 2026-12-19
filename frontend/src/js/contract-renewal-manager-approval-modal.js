import api from "../services/api.js";
import { confirmAction } from "./contract-renewals/confirm.js";
import { openDirectorSignModal } from "./contract-renewals/director-signature-pad.js";
import { esc, fmtDate, fmtMoney } from "./contract-renewals/format.js";
import { reviewApprovalProposal } from "./contract-renewals/proposal-review-api.js";

export const APPROVAL_REQUEST_NOTIFICATION_TYPE =
  "CONTRACT_RENEWAL_STEP_8_APPROVAL_REQUEST";

const MODAL_ID = "crManagerApprovalModal";

const DECISIONS = [
  {
    value: "APPROVE",
    label: "Phê duyệt tái ký",
    activeClass: "border-emerald-600 bg-emerald-50 text-emerald-800",
    confirmLabel: "Phê duyệt đơn tái ký",
  },
  {
    value: "RETURN",
    label: "Yêu cầu bổ sung",
    activeClass: "border-amber-600 bg-amber-50 text-amber-800",
    confirmLabel: "Trả bổ sung đề xuất tái ký",
  },
  {
    value: "REJECT",
    label: "Từ chối tái ký",
    activeClass: "border-error bg-error-container text-on-error-container",
    confirmLabel: "Từ chối đơn tái ký",
  },
];

const state = {
  caseId: null,
  item: null,
  detail: null,
  loading: false,
  busy: false,
  decision: "",
  reason: "",
  message: "",
  isError: false,
};

const resetState = () => {
  Object.assign(state, {
    caseId: null,
    item: null,
    detail: null,
    loading: false,
    busy: false,
    decision: "",
    reason: "",
    message: "",
    isError: false,
  });
};

const container = () => document.getElementById(MODAL_ID);

const closeModal = () => {
  const node = container();
  if (!node) return;
  node.classList.add("hidden");
  node.classList.remove("flex");
  node.innerHTML = "";
  resetState();
};

const ensureContainer = () => {
  if (container()) return container();
  const node = document.createElement("div");
  node.id = MODAL_ID;
  node.className =
    "hidden fixed inset-0 z-[250] items-center justify-center bg-black/50 backdrop-blur-sm p-3 sm:p-4";
  node.style.zIndex = "250";
  document.body.appendChild(node);
  node.addEventListener("click", (event) => {
    if (event.target === node) closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !node.classList.contains("hidden")) {
      closeModal();
    }
  });
  return node;
};

const showToastMessage = (text, type = "success") =>
  window.showToast?.(text, type);

const dash = (value) => String(value ?? "").trim() || "-";

const idempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() ||
  `cr-mgr-approval-${Date.now()}-${Math.random().toString(16).slice(2)}`;

const render = () => {
  const node = container();
  if (!node || !state.caseId) return;
  document.body.appendChild(node);

  const d = state.detail || {};
  const p = d.proposal || {};
  const payload = state.item?.payload || {};
  const canApprove = Boolean(d.can_approve);
  const alreadyProcessed =
    !state.loading &&
    Boolean(d.case_id) &&
    d.proposal_status !== "APPROVAL";

  const employeeRows = [
    ["Mã hồ sơ", d.case_code || payload.case_code || state.caseId],
    [
      "Nhân viên",
      `${d.employee_name || payload.employee_name || "-"} (${d.employee_code || payload.employee_code || "-"})`,
    ],
    ["Phòng ban", d.department_name || "-"],
    ["Quản lý trực tiếp", d.manager_name ? `${d.manager_name}${d.manager_code ? ` (${d.manager_code})` : ""}` : "-"],
    [
      "Hợp đồng hiện tại",
      `${d.contract_code || payload.contract_code || "-"} · hết hạn ${fmtDate(d.contract_end_date)}`,
    ],
    ["Lương cũ (ký / BH)", `${fmtMoney(d.signed_salary)} / ${fmtMoney(d.insurance_salary)}`],
  ];

  const proposalRows = [
    ["Loại HĐ đề xuất", p.proposed_contract_type || d.proposed_contract_type || "-"],
    [
      "Thời hạn đề xuất",
      `${fmtDate(p.proposed_start_date || d.proposed_start_date)} → ${fmtDate(p.proposed_end_date || d.proposed_end_date)}`,
    ],
    ["Lương ký đề xuất", fmtMoney(p.proposed_signed_salary ?? d.proposed_signed_salary)],
    ["Lương BH đề xuất", fmtMoney(p.proposed_insurance_salary ?? d.proposed_insurance_salary)],
    ["Chức danh đề xuất", p.proposed_job_title || d.proposed_job_title || "-"],
    ["Trạng thái đề xuất", p.status_label || d.proposal_status || "-"],
  ];

  const proposalReason = p.proposal_reason || d.proposal_reason || "";
  const proposalNote = p.proposal_note || d.proposal_note || "";

  node.innerHTML = `
    <div class="bg-surface-container-lowest rounded-lg shadow-2xl w-[780px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100vh-2rem)] overflow-y-auto p-5">
      <div class="flex items-start justify-between gap-3 border-b border-surface-variant pb-3">
        <div>
          <p class="text-xs font-bold uppercase tracking-wide text-primary">Phê duyệt đơn tái ký hợp đồng</p>
          <h2 class="mt-1 text-lg font-bold text-on-surface">Quản lý trực tiếp duyệt đề xuất tái ký</h2>
          <p class="mt-0.5 text-xs text-on-surface-variant">Kiểm tra nội dung đề xuất tái ký và xác nhận phê duyệt, yêu cầu bổ sung hoặc từ chối.</p>
        </div>
        <button type="button" data-mgr-appr-close class="h-8 w-8 rounded hover:bg-surface-container-high text-on-surface-variant" aria-label="Đóng">✕</button>
      </div>

      ${
        state.loading
          ? `<div class="py-8 text-center text-sm text-on-surface-variant">Đang tải thông tin đề xuất tái ký...</div>`
          : `
            <div class="mt-3 rounded-lg bg-surface-container-low px-3 py-2.5 text-sm text-on-surface">
              <div class="text-xs font-bold uppercase tracking-wide text-on-surface-variant mb-2">Thông tin nhân sự & hợp đồng cũ</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
                ${employeeRows
                  .map(
                    ([label, value]) =>
                      `<div><span class="font-medium text-on-surface-variant">${esc(label)}:</span> ${esc(dash(value))}</div>`,
                  )
                  .join("")}
              </div>
            </div>

            <div class="mt-3 rounded-lg border border-surface-variant px-3 py-2.5 text-sm text-on-surface">
              <div class="text-xs font-bold uppercase tracking-wide text-primary mb-2">Nội dung đề xuất tái ký</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
                ${proposalRows
                  .map(
                    ([label, value]) =>
                      `<div><span class="font-medium text-on-surface-variant">${esc(label)}:</span> <strong>${esc(dash(value))}</strong></div>`,
                  )
                  .join("")}
              </div>
              ${
                proposalReason
                  ? `<div class="mt-2 pt-2 border-t border-surface-variant/70 text-xs text-on-surface"><span class="font-medium text-on-surface-variant">Lý do đề xuất:</span> ${esc(proposalReason)}</div>`
                  : ""
              }
              ${
                proposalNote
                  ? `<div class="mt-1 text-xs text-on-surface"><span class="font-medium text-on-surface-variant">Ghi chú HR:</span> ${esc(proposalNote)}</div>`
                  : ""
              }
            </div>

            <div class="mt-4">
              <div class="text-label-sm text-on-surface-variant mb-2">Quyết định của quản lý trực tiếp <span class="text-error">*</span></div>
              <div class="flex flex-wrap gap-2">
                ${DECISIONS.map((opt) => {
                  const selected = state.decision === opt.value;
                  const cls = selected
                    ? opt.activeClass
                    : "border-surface-variant text-on-surface hover:bg-surface-container-low";
                  return `<button type="button" data-mgr-appr-decision="${esc(opt.value)}" ${
                    !canApprove || state.busy ? "disabled" : ""
                  } class="h-10 px-4 rounded border text-sm font-semibold transition-colors disabled:opacity-50 ${cls}">${esc(opt.label)}</button>`;
                }).join("")}
              </div>
            </div>

            <label class="mt-3 block text-label-sm text-on-surface-variant">
              Ghi chú / Lý do ${state.decision === "RETURN" || state.decision === "REJECT" ? '<span class="text-error">*</span>' : "(không bắt buộc khi phê duyệt)"}
              <textarea data-mgr-appr-reason rows="3" maxlength="5000" ${
                !canApprove || state.busy ? "disabled" : ""
              } class="mt-1 w-full px-2.5 py-2 rounded border border-surface-variant bg-surface-container-lowest text-on-surface disabled:bg-surface-container-low" placeholder="Nhập ghi chú phê duyệt hoặc lý do trả bổ sung / từ chối">${esc(state.reason)}</textarea>
            </label>

            <div class="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-surface-variant">
              <div data-mgr-appr-message class="text-label-sm ${
                state.message
                  ? state.isError
                    ? "text-error"
                    : "text-primary"
                  : alreadyProcessed
                    ? "text-emerald-700"
                    : !canApprove && d.case_id
                      ? "text-amber-700"
                      : "hidden"
              }">${esc(
                state.message ||
                  (alreadyProcessed
                    ? `Đơn tái ký này đã được xử lý (trạng thái: ${p.status_label || d.proposal_status}).`
                    : !canApprove && d.case_id
                      ? "Chỉ quản lý trực tiếp của nhân viên mới có quyền duyệt đơn tái ký này."
                      : ""),
              )}</div>
              <div class="flex justify-end gap-2 ml-auto">
                <button type="button" data-mgr-appr-close class="h-9 px-4 rounded border border-surface-variant text-sm">Đóng</button>
                ${
                  canApprove
                    ? `<button type="button" data-mgr-appr-submit class="h-9 px-4 rounded bg-primary text-on-primary text-sm font-semibold disabled:opacity-50" ${
                        state.busy ? "disabled" : ""
                      }>${state.busy ? "Đang gửi..." : "Xác nhận quyết định"}</button>`
                    : ""
                }
              </div>
            </div>
          `
      }
    </div>`;

  node.classList.remove("hidden");
  node.classList.add("flex");

  node.querySelectorAll("[data-mgr-appr-close]").forEach((btn) => {
    btn.addEventListener("click", closeModal);
  });
  node.querySelector("[data-mgr-appr-reason]")?.addEventListener("input", (event) => {
    state.reason = event.target.value;
  });
  node.querySelectorAll("[data-mgr-appr-decision]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!canApprove || state.busy) return;
      state.decision = btn.getAttribute("data-mgr-appr-decision") || "";
      state.message = "";
      state.isError = false;
      render();
    });
  });
  node.querySelector("[data-mgr-appr-submit]")?.addEventListener("click", submitModal);
};

const loadDetail = async () => {
  state.loading = true;
  render();
  try {
    const res = await api.get(
      `/contract-renewals/proposals/${encodeURIComponent(state.caseId)}`,
    );
    state.detail = res.data?.data || {};
  } catch (error) {
    state.message =
      error.response?.data?.message || "Không thể tải chi tiết đơn tái ký.";
    state.isError = true;
  } finally {
    state.loading = false;
    render();
  }
};

const submitModal = async () => {
  if (state.busy || !state.caseId || !state.detail?.can_approve) return;
  const option = DECISIONS.find((entry) => entry.value === state.decision);
  if (!option) {
    state.message = "Vui lòng chọn quyết định phê duyệt.";
    state.isError = true;
    render();
    return;
  }
  const reason = String(state.reason || "").trim();
  if ((state.decision === "RETURN" || state.decision === "REJECT") && !reason) {
    state.message = "Vui lòng nhập lý do khi yêu cầu bổ sung hoặc từ chối.";
    state.isError = true;
    render();
    container()?.querySelector("[data-mgr-appr-reason]")?.focus();
    return;
  }

  let signatureData = "";
  if (state.decision === "APPROVE") {
    const signResult = await openDirectorSignModal({
      title: `Ký phê duyệt đề xuất tái ký ${state.detail?.case_code || state.caseId}`,
      subtitle: "Giám đốc vui lòng ký chữ ký điện tử để xác nhận phê duyệt đề xuất tái ký.",
      summaryRows: [
        ["Mã hồ sơ", state.detail?.case_code || state.caseId],
        ["Nhân viên", `${state.detail?.employee_name || "-"} (${state.detail?.employee_code || "-"})`],
        ["Loại HĐ đề xuất", state.detail?.proposed_contract_type || "-"],
        ["Lương ký đề xuất", fmtMoney(state.detail?.proposed_signed_salary)],
      ],
      confirmLabel: "Ký & Phê duyệt",
      checkboxLabel: "Tôi xác nhận đã kiểm tra đề xuất tái ký và đồng ý ký phê duyệt.",
    });
    if (!signResult?.signatureData) return;
    signatureData = signResult.signatureData;
  } else {
    const confirmed = await confirmAction(
      `Xác nhận “${option.label}” cho đơn tái ký ${state.detail?.case_code || state.caseId} của ${state.detail?.employee_name || "nhân viên"}?`,
      option.confirmLabel,
    );
    if (!confirmed) return;
  }

  state.busy = true;
  state.message = "Đang ghi nhận quyết định phê duyệt...";
  state.isError = false;
  render();

  try {
    const res = await reviewApprovalProposal(state.caseId, {
      decision: state.decision,
      reason,
      ...(signatureData ? { signature_data: signatureData } : {}),
      idempotency_key: idempotencyKey(),
      expected_updated_at: state.detail?.updated_at,
    });
    const notifId = state.item?.id;
    if (notifId) {
      await api
        .patch(`/api/v1/notifications/${encodeURIComponent(notifId)}/resolve`)
        .catch(() => null);
      window.dispatchEvent(
        new CustomEvent("hrm:notification-resolved", {
          detail: { id: notifId, type: state.item?.type },
        }),
      );
    }
    const submitted = res.data?.data || {
      case_id: state.caseId,
      decision: state.decision,
    };
    const caseCode = state.detail?.case_code || state.caseId;
    closeModal();
    showToastMessage(`Đã ${option.label.toLowerCase()} đơn tái ký ${caseCode}.`);
    window.dispatchEvent(
      new CustomEvent("hrm:manager-approval-submitted", { detail: submitted }),
    );
    window.dispatchEvent(
      new CustomEvent("hrm:renewal-updated", { detail: { caseId: submitted.case_id } }),
    );
  } catch (error) {
    state.busy = false;
    state.message =
      error.response?.data?.message || "Không thể ghi nhận quyết định phê duyệt.";
    state.isError = true;
    render();
  }
};

export const openManagerApprovalModal = (itemOrCaseId) => {
  const isObject = itemOrCaseId && typeof itemOrCaseId === "object";
  const caseId = Number(
    isObject
      ? itemOrCaseId?.payload?.renewal_case_id ||
          itemOrCaseId?.target_id ||
          itemOrCaseId?.case_id ||
          0
      : itemOrCaseId || 0,
  );
  if (!caseId) return false;
  document.getElementById("hrmNotificationDropdown")?.classList.add("hidden");
  resetState();
  state.caseId = caseId;
  state.item = isObject ? itemOrCaseId : null;
  ensureContainer();
  render();
  void loadDetail();
  return true;
};
