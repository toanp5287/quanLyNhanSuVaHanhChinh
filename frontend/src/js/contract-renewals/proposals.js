import { esc, fmtDate, fmtMoney, setText } from "./format.js";
import {
  buildProposalPayload,
  fetchProposalDetail,
  fetchProposals,
  saveProposalDraft,
  submitProposal,
  updateProposalDraft,
} from "./proposals-api.js";
import {
  buildResubmitPayload,
  resubmitProposal,
} from "./proposal-review-api.js";

const uiState = {
  loading: false,
  error: "",
  cases: [],
  selected: null,
  seq: 0,
};

const statusBadge = (item) => {
  if (item.proposal?.status_label) return item.proposal.status_label;
  if (item.eligibility?.ready_for_proposal) return "Chờ lập đề xuất";
  if (item.eligibility?.supplement_active) return "Chờ bổ sung đánh giá";
  if (item.eligibility?.conflict) return "Chờ Giám đốc";
  return item.eligibility?.evaluation_status === "EVALUATION_IN_PROGRESS"
    ? "Đang đánh giá"
    : "Chưa đủ điều kiện";
};

const statusClass = (item) => {
  if (item.proposal?.editable) return "bg-amber-50 text-amber-700";
  if (item.proposal) return "bg-emerald-50 text-emerald-700";
  if (item.eligibility?.ready_for_proposal) return "bg-primary-container text-on-primary-container";
  return "bg-surface-container-high text-on-surface-variant";
};

const jsonLines = (value) => {
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        [item.label || item.field, item.amount ?? item.to ?? item.note]
          .filter((part) => part !== undefined && part !== null && part !== "")
          .join(": "),
      )
      .join("\n");
  }
  return "";
};

const setMessage = (message, isError = false) => {
  const el = document.getElementById("crProposalMessage");
  if (!el) return;
  el.textContent = message || "";
  el.className = `mt-3 font-label-sm text-label-sm ${
    message ? (isError ? "text-error" : "text-primary") : "hidden"
  }`;
};

const renderRows = () => {
  const body = document.getElementById("crProposalBody");
  if (!body) return;
  if (uiState.loading) {
    body.innerHTML = `<div class="px-3 py-6 text-center text-on-surface-variant">Đang tải đề xuất...</div>`;
    return;
  }
  if (uiState.error) {
    body.innerHTML = `<div class="px-3 py-6 text-center text-error">${esc(uiState.error)}</div>`;
    return;
  }
  if (!uiState.cases.length) {
    body.innerHTML = `<div class="px-3 py-6 text-center text-on-surface-variant">Không có hồ sơ đánh giá đã đồng ý trong phạm vi của bạn.</div>`;
    return;
  }
  body.innerHTML = uiState.cases
    .map((item) => {
      const proposal = item.proposal || {};
      const isConditional = item.manager_recommendation === "Tái ký có điều kiện";
      const conditionalBadge = isConditional
        ? `<span class="px-2 py-0.5 rounded-full text-label-sm font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">Tái ký có điều kiện</span>`
        : "";
      const conditionalBox = item.conditional_goals
        ? `<div class="mt-1.5 rounded border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-label-sm text-on-surface"><strong class="text-amber-700 dark:text-amber-300">Mục tiêu / KPI cải thiện:</strong> ${esc(item.conditional_goals)}</div>`
        : "";
      return `<div class="px-3 py-space-sm border-b border-surface-variant last:border-b-0" data-case-id="${esc(item.case_id)}">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div class="font-label-md text-label-md text-on-surface flex flex-wrap items-center gap-2">${esc(item.case_code || "-")} · ${esc(item.employee_name || "-")} (${esc(item.employee_code || "-")}) ${conditionalBadge}</div>
          <span class="px-2 py-0.5 rounded text-label-sm ${statusClass(item)}">${esc(statusBadge(item))}</span>
        </div>
        <div class="mt-1 text-label-sm text-on-surface-variant">Hợp đồng ${esc(item.contract_code || "-")} · ${esc(item.contract_type || "-")} · Hết hạn ${fmtDate(item.contract_end_date)} · Lương hiện tại ${fmtMoney(item.signed_salary)}</div>
        ${conditionalBox}
        <div class="mt-1 text-label-sm text-on-surface-variant">${proposal.proposal_status ? `Cập nhật ${esc(proposal.updated_at || "-")} · ` : ""}${esc(item.eligibility?.reason || "Đủ điều kiện HR lập đề xuất.")}</div>
        <div class="mt-2 flex gap-2">
          <button type="button" class="proposal-open px-2 py-1 rounded border border-surface-variant text-label-sm" data-proposal-action="open" data-id="${esc(item.case_id)}">${proposal.proposal_status ? "Xem / chỉnh sửa" : "Lập đề xuất"}</button>
          <button type="button" class="proposal-history px-2 py-1 rounded border border-surface-variant text-label-sm" data-proposal-action="history" data-id="${esc(item.case_id)}">Lịch sử</button>
        </div>
      </div>`;
    })
    .join("");
};

export const loadProposals = async () => {
  const seq = ++uiState.seq;
  uiState.loading = true;
  uiState.error = "";
  renderRows();
  try {
    const keyword = document.getElementById("crProposalKeyword")?.value.trim() || "";
    const status = document.getElementById("crProposalStatus")?.value || "ALL";
    const res = await fetchProposals({ keyword, status, limit: 50 });
    if (seq !== uiState.seq) return;
    uiState.cases = Array.isArray(res.data?.cases) ? res.data.cases : [];
  } catch (error) {
    if (seq !== uiState.seq) return;
    uiState.error = error.response?.data?.message || "Không thể tải danh sách đề xuất.";
    uiState.cases = [];
  } finally {
    if (seq === uiState.seq) {
      uiState.loading = false;
      renderRows();
    }
  }
};

const fillForm = (detail) => {
  const panel = document.getElementById("crProposalFormPanel");
  if (!panel) return;
  const proposal = detail.proposal || {};
  const defaults = detail.auto_fill || {};
  panel.querySelectorAll("[data-prop-field]").forEach((el) => {
    const field = el.getAttribute("data-prop-field");
    let value = proposal[field] ?? defaults[field];
    if (field === "proposed_allowances_json" || field === "proposed_changes_json") {
      value = jsonLines(value);
    }
    el.value = value === null || value === undefined ? "" : String(value);
    el.disabled = !detail.allowed_actions?.create;
  });
  const meta = document.getElementById("crProposalMeta");
  if (meta) {
    const metaText = [
      `Hồ sơ: ${detail.case_code || "-"}`,
      `Nhân viên: ${detail.employee_name || "-"} (${detail.employee_code || "-"})`,
      `Hợp đồng cũ: ${detail.contract_code || "-"} · ${fmtMoney(detail.signed_salary)}`,
      `Đánh giá QL: ${detail.manager_recommendation || "-"}`,
      `Trạng thái: ${proposal.status_label || "Chưa lập"}`,
      detail.active_return
        ? `Bổ sung: ${detail.active_return.reason || "Theo yêu cầu"} (${detail.active_return.action_code || "-"})`
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const isConditional = detail.manager_recommendation === "Tái ký có điều kiện";
    meta.innerHTML = `
      <div>${esc(metaText)}</div>
      ${
        isConditional || detail.conditional_goals
          ? `<div class="mt-2 rounded border border-amber-400/50 bg-amber-500/10 px-2.5 py-2 text-body-sm text-on-surface">
              <span class="inline-flex items-center px-2 py-0.5 rounded-full text-label-sm font-semibold bg-amber-500/20 text-amber-800 dark:text-amber-300 mr-2">Tái ký có điều kiện</span>
              ${detail.conditional_goals ? `<span><strong>Mục tiêu / KPI cải thiện:</strong> ${esc(detail.conditional_goals)}</span>` : ""}
            </div>`
          : ""
      }`;
  }
  const save = document.getElementById("crProposalSave");
  const submit = document.getElementById("crProposalSubmit");
  if (save) save.disabled = !detail.allowed_actions?.create;
  if (submit) submit.disabled = !detail.allowed_actions?.submit;
};

const openForm = async (caseId) => {
  const panel = document.getElementById("crProposalFormPanel");
  if (!panel) return;
  setMessage("");
  try {
    const res = await fetchProposalDetail(caseId);
    uiState.selected = res.data?.data || null;
    if (!uiState.selected) return;
    const title = document.getElementById("crProposalFormTitle");
    if (title) {
      title.textContent = `Đề xuất tái ký: ${uiState.selected.case_code || caseId}`;
    }
    fillForm(uiState.selected);
    panel.classList.remove("hidden");
    if (!uiState.selected.allowed_actions?.create) {
      setMessage(uiState.selected.eligibility?.reason || "Đề xuất không cho phép chỉnh sửa.");
    }
  } catch (error) {
    setMessage(error.response?.data?.message || "Không thể tải chi tiết đề xuất.", true);
  }
};

const saveOrSubmit = async (mode, button) => {
  const panel = document.getElementById("crProposalFormPanel");
  const detail = uiState.selected;
  if (!panel || !detail || button?.disabled) return;
  if (
    mode === "submit" &&
    !window.confirm("Gửi đề xuất này? Sau khi gửi sẽ khóa chỉnh sửa.")
  ) {
    return;
  }
  const payload = buildProposalPayload(panel, detail, mode === "submit");
  if (button) button.disabled = true;
  setMessage(mode === "submit" ? "Đang gửi đề xuất..." : "Đang lưu nháp...");
  try {
    const caseId = encodeURIComponent(detail.case_id);
    if (mode === "submit") {
      const isResubmit = Boolean(detail.active_return);
      const submitPayload = isResubmit
        ? buildResubmitPayload({
            ...payload,
            returned_to_log_id: detail.active_return.log_id,
          })
        : payload;
      const res = isResubmit
        ? await resubmitProposal(caseId, submitPayload)
        : await submitProposal(caseId, submitPayload);
      const limitations = res.data?.data?.limitations || [];
      setMessage(
        [
          isResubmit ? "Đã bổ sung và gửi lại đề xuất." : "Đã gửi đề xuất.",
          ...limitations,
        ].join(" "),
        limitations.length > 0,
      );
    } else {
      const hasDraft = Boolean(detail.proposal?.proposal_status);
      const res = hasDraft
        ? await updateProposalDraft(caseId, payload)
        : await saveProposalDraft(caseId, payload);
      setMessage(res.data?.message || "Đã lưu nháp đề xuất.");
    }
    await openForm(detail.case_id);
    await loadProposals();
    window.dispatchEvent(
      new CustomEvent("hrm:renewal-updated", { detail: { caseId: detail.case_id } }),
    );
  } catch (error) {
    setMessage(error.response?.data?.message || "Không thể lưu đề xuất.", true);
    if (button) button.disabled = false;
  }
};

export const bindProposalEvents = () => {
  const section = document.getElementById("contractRenewalSection");
  if (!section || section.dataset.proposalBound === "1") return;
  section.dataset.proposalBound = "1";
  section.addEventListener("click", async (event) => {
    const action = event.target.closest("[data-proposal-action]");
    if (action) {
      const caseId = action.getAttribute("data-id");
      if (action.getAttribute("data-proposal-action") === "history") {
        document.dispatchEvent(
          new CustomEvent("hrm:proposal-history", { detail: { caseId } }),
        );
      } else {
        await openForm(caseId);
      }
      return;
    }
    if (event.target.id === "crProposalRefresh") {
      await loadProposals();
      return;
    }
    if (event.target.id === "crProposalClose") {
      document.getElementById("crProposalFormPanel")?.classList.add("hidden");
      return;
    }
    if (event.target.id === "crProposalSave") {
      await saveOrSubmit("save", event.target);
      return;
    }
    if (event.target.id === "crProposalSubmit") {
      await saveOrSubmit("submit", event.target);
    }
  });
  loadProposals();
};

export const openProposalForm = (caseId) => openForm(caseId);

export const initHrProposalSection = () => bindProposalEvents();

export const resetHrProposalState = () => {
  uiState.loading = false;
  uiState.error = "";
  uiState.cases = [];
  uiState.selected = null;
  uiState.seq += 1;
};
