import { esc, fmtDate, fmtMoney } from "./format.js";
import {
  fetchProposalDetail,
  fetchProposals,
} from "./proposals-api.js";
import {
  buildReviewPayload,
  fetchProposalHistory,
  reviewApprovalProposal,
  reviewCbProposal,
} from "./proposal-review-api.js";
import api from "../../services/api.js";
import { getCurrentUser, hasPermission } from "../../services/auth.service.js";
import {
  directorApproveSignRenewal,
  fetchPendingDirectorRenewals,
} from "./contract-draft-api.js";
import {
  mountInlineSignaturePad,
  openDirectorSignModal,
} from "./director-signature-pad.js";

const config = {
  CB: {
    section: "crCbProposalSection",
    body: "crCbBody",
    panel: "crCbFormPanel",
    refresh: "crCbRefresh",
    message: "crCbFormPanelMessage",
    permission: "contract_renewal.review_salary",
    status: "CB_REVIEW",
    action: reviewCbProposal,
  },
  APPROVAL: {
    section: "crApprovalProposalSection",
    body: "crApprovalBody",
    panel: "crApprovalFormPanel",
    refresh: "crApprovalRefresh",
    message: "crApprovalFormPanelMessage",
    permission: "contract_renewal.approve",
    altPermission: "contract_renewal.reject",
    status: "APPROVAL",
    action: reviewApprovalProposal,
  },
};

const stateByRole = {
  CB: { cases: [], selected: null, error: "" },
  APPROVAL: { cases: [], selected: null, error: "", signaturePad: null },
};

const directorSignState = {
  cases: [],
  error: "",
  loading: false,
};

const canSeeDirectorSignSection = () => {
  const user = getCurrentUser();
  if (!user) return false;
  const userRole = String(user.role_id || user.role || "").trim().toUpperCase();
  return Boolean(
    ["DIRECTOR", "SUPER_ADMIN"].includes(userRole) ||
      hasPermission("HR.CONTRACT_SIGN", user),
  );
};

const setDirectorSignMessage = (message, isError = false) => {
  const el = document.getElementById("crDirectorSignMessage");
  if (!el) return;
  el.textContent = message || "";
  el.className = `mt-2 font-label-sm text-label-sm ${
    message ? (isError ? "text-error" : "text-primary") : "hidden"
  }`;
};

const renderDirectorSignList = () => {
  const body = document.getElementById("crDirectorSignBody");
  if (!body) return;
  if (directorSignState.loading) {
    body.innerHTML = `<div class="px-3 py-4 text-center text-on-surface-variant">Đang tải hợp đồng tái ký chờ duyệt &amp; ký...</div>`;
    return;
  }
  if (directorSignState.error) {
    body.innerHTML = `<div class="px-3 py-4 text-center text-error">${esc(directorSignState.error)}</div>`;
    return;
  }
  if (!directorSignState.cases.length) {
    body.innerHTML = `<div class="px-3 py-4 text-center text-on-surface-variant">Hiện không có hợp đồng tái ký nào chờ Giám đốc duyệt &amp; ký chốt.</div>`;
    return;
  }
  body.innerHTML = directorSignState.cases
    .map(
      (item) => `<div class="px-3 py-2.5 border-b border-surface-variant last:border-b-0 bg-surface-container-lowest rounded mb-2" data-dir-sign-case-id="${esc(item.case_id)}">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div class="font-label-md text-label-md text-on-surface">${esc(item.new_contract_code || "-")} · ${esc(item.employee_name || "-")} (${esc(item.employee_code || "-")})</div>
          <span class="px-2 py-0.5 rounded text-label-sm bg-amber-50 text-amber-800 font-medium">Chờ Giám đốc duyệt &amp; ký</span>
        </div>
        <div class="mt-1 text-label-sm text-on-surface-variant">Hồ sơ ${esc(item.case_code || "-")} · ${esc(item.department_name || "-")} · Loại HĐ: ${esc(item.contract_type || "-")} · ${fmtDate(item.start_date)} → ${fmtDate(item.end_date)}</div>
        <div class="mt-1 text-label-sm text-on-surface-variant">Lương ký: <strong>${fmtMoney(item.signed_salary)}</strong> · Lương BH: <strong>${fmtMoney(item.insurance_salary)}</strong>${item.signed_by_employee_name ? ` · NV đã ký: ${esc(item.signed_by_employee_name)}${item.employee_signed_at ? ` (${esc(item.employee_signed_at)})` : ""}` : ""}</div>
        <div class="mt-2 flex flex-wrap gap-2">
          <button type="button" class="dir-sign-preview h-8 px-3 rounded border border-surface-variant text-label-sm hover:bg-surface-container-low" data-contract-id="${esc(item.new_contract_id)}">Xem hợp đồng</button>
          <button type="button" class="dir-sign-open h-8 px-3 rounded bg-emerald-700 text-white text-label-sm font-medium hover:bg-emerald-800" data-case-id="${esc(item.case_id)}">Duyệt &amp; Ký hợp đồng</button>
        </div>
      </div>`,
    )
    .join("");
};

const loadDirectorSignList = async () => {
  const section = document.getElementById("crDirectorSignSection");
  if (!section) return;
  const canAlwaysSee = canSeeDirectorSignSection();
  if (!canAlwaysSee && !getCurrentUser()?.user_id) return;
  directorSignState.loading = true;
  directorSignState.error = "";
  if (canAlwaysSee) renderDirectorSignList();
  try {
    const res = await fetchPendingDirectorRenewals();
    directorSignState.cases = Array.isArray(res.data?.data?.cases)
      ? res.data.data.cases
      : [];
    section.classList.toggle(
      "hidden",
      !canAlwaysSee && directorSignState.cases.length === 0,
    );
  } catch (error) {
    directorSignState.error =
      error.response?.data?.message || "Không thể tải danh sách hợp đồng chờ duyệt & ký.";
    directorSignState.cases = [];
  } finally {
    directorSignState.loading = false;
    renderDirectorSignList();
  }
};

const previewRenewalContractHtml = async (contractId) => {
  if (!contractId) return;
  try {
    const res = await api.get(
      `/contracts/${encodeURIComponent(contractId)}/export?format=HTML`,
      { responseType: "blob" },
    );
    const blob = new Blob([res.data], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    setDirectorSignMessage(
      error.response?.data?.message || "Không thể mở xem trước hợp đồng.",
      true,
    );
  }
};

const handleDirectorSignClick = async (caseId, button) => {
  const item = directorSignState.cases.find(
    (entry) => String(entry.case_id) === String(caseId),
  );
  if (!item || button?.disabled) return;
  const signResult = await openDirectorSignModal({
    title: `Duyệt & Ký hợp đồng tái ký ${item.new_contract_code || item.case_code}`,
    subtitle: "Giám đốc vui lòng ký chữ ký điện tử để duyệt và ký chốt chính thức hợp đồng tái ký.",
    summaryRows: [
      ["Mã hồ sơ", item.case_code || item.case_id],
      ["Mã hợp đồng mới", item.new_contract_code || "-"],
      ["Nhân viên", `${item.employee_name || "-"} (${item.employee_code || "-"})`],
      ["Loại hợp đồng", item.contract_type || "-"],
      ["Thời hạn", `${fmtDate(item.start_date)} → ${fmtDate(item.end_date)}`],
      ["Lương ký / BH", `${fmtMoney(item.signed_salary)} / ${fmtMoney(item.insurance_salary)}`],
    ],
    confirmLabel: "Xác nhận duyệt & ký hợp đồng",
    checkboxLabel: "Tôi xác nhận đã kiểm tra đầy đủ nội dung hợp đồng tái ký và đồng ý duyệt & ký chính thức.",
  });
  if (!signResult?.signatureData) return;
  if (button) button.disabled = true;
  setDirectorSignMessage("Đang duyệt & ký chốt hợp đồng tái ký...");
  try {
    const res = await directorApproveSignRenewal(item.case_id, {
      case_id: item.case_id,
      expected_updated_at: item.updated_at || "",
      confirm: true,
      signature_data: signResult.signatureData,
    });
    const msg = res.data?.message || "Giám đốc đã duyệt & ký chốt hợp đồng tái ký thành công.";
    setDirectorSignMessage(msg, false);
    window.showToast?.(msg, "success");
    await loadDirectorSignList();
    window.dispatchEvent(
      new CustomEvent("hrm:renewal-updated", { detail: { caseId: item.case_id } }),
    );
  } catch (error) {
    setDirectorSignMessage(
      error.response?.data?.message || "Không thể duyệt & ký hợp đồng tái ký.",
      true,
    );
    if (button) button.disabled = false;
  }
};

const syncApprovalSignaturePad = () => {
  const panel = document.getElementById("crApprovalFormPanel");
  const host = document.getElementById("crApprovalFormPanelSignatureHost");
  if (!panel || !host) return;
  const decision = panel.querySelector("[data-review-decision]")?.value || "";
  const needsSign = decision === "APPROVE";
  host.classList.toggle("hidden", !needsSign);
  const submitBtn = panel.querySelector(".approval-submit");
  if (submitBtn) {
    submitBtn.textContent = needsSign ? "Ký & Phê duyệt" : "Ghi nhận";
  }
  if (needsSign) {
    if (!stateByRole.APPROVAL.signaturePad) {
      stateByRole.APPROVAL.signaturePad = mountInlineSignaturePad(host);
    } else {
      requestAnimationFrame(() => stateByRole.APPROVAL.signaturePad?.resetCanvasSize?.());
    }
  }
};

const canUse = (role, cfg) => {
  const user = getCurrentUser();
  if (!user) return false;
  if (role === "APPROVAL") {
    const userRole = String(user.role_id || user.role || "").trim().toUpperCase();
    return Boolean(
      ["DIRECTOR", "SUPER_ADMIN"].includes(userRole) ||
        hasPermission(cfg.permission, user) ||
        (cfg.altPermission && hasPermission(cfg.altPermission, user)),
    );
  }
  return Boolean(
    hasPermission(cfg.permission, user) ||
      (cfg.altPermission && hasPermission(cfg.altPermission, user)),
  );
};

const setMessage = (cfg, message, isError = false) => {
  const el = document.getElementById(cfg.message);
  if (!el) return;
  el.textContent = message || "";
  el.className = `mt-3 font-label-sm text-label-sm ${
    message ? (isError ? "text-error" : "text-primary") : "hidden"
  }`;
};

const renderList = (role) => {
  const cfg = config[role];
  const body = document.getElementById(cfg.body);
  if (!body) return;
  const state = stateByRole[role];
  if (state.error) {
    body.innerHTML = `<div class="px-3 py-6 text-center text-error">${esc(state.error)}</div>`;
    return;
  }
  if (!state.cases.length) {
    body.innerHTML = `<div class="px-3 py-6 text-center text-on-surface-variant">Không có đề xuất nào ở bước xử lý này.</div>`;
    return;
  }
  body.innerHTML = state.cases
    .map((item) => {
      const isConditional = item.manager_recommendation === "Tái ký có điều kiện";
      const conditionalBadge = isConditional
        ? `<span class="px-2 py-0.5 rounded-full text-label-sm font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">Tái ký có điều kiện</span>`
        : "";
      const conditionalBox = item.conditional_goals
        ? `<div class="mt-1.5 rounded border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-label-sm text-on-surface"><strong class="text-amber-700 dark:text-amber-300">Mục tiêu / KPI cải thiện:</strong> ${esc(item.conditional_goals)}</div>`
        : "";
      return `<div class="px-3 py-2 border-b border-surface-variant last:border-b-0" data-case-id="${esc(item.case_id)}">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div class="font-label-md text-label-md text-on-surface flex flex-wrap items-center gap-2">${esc(item.case_code || "-")} · ${esc(item.employee_name || "-")} ${conditionalBadge}</div>
          <span class="px-2 py-0.5 rounded text-label-sm bg-surface-container-high">${esc(item.proposal?.status_label || "-")}</span>
        </div>
        <div class="mt-1 text-label-sm text-on-surface-variant">Loại HĐ đề xuất: ${esc(item.proposed_contract_type || "-")} · Lương ký ${fmtMoney(item.proposed_signed_salary)} · Lương BH ${fmtMoney(item.proposed_insurance_salary)} · Cập nhật ${esc(item.proposal?.updated_at || "-")}</div>
        ${conditionalBox}
        <div class="mt-2 flex gap-2">
          <button type="button" class="review-open px-2 py-1 rounded border border-surface-variant text-label-sm" data-role="${role}" data-id="${esc(item.case_id)}">Xử lý</button>
        </div>
      </div>`;
    })
    .join("");
};

const loadList = async (role) => {
  const cfg = config[role];
  const section = document.getElementById(cfg.section);
  if (!section || section.classList.contains("hidden")) return;
  const state = stateByRole[role];
  state.error = "";
  renderList(role);
  try {
    const res = await fetchProposals({ status: cfg.status, limit: 50 });
    const rows = Array.isArray(res.data?.cases) ? res.data.cases : [];
    state.cases =
      role === "APPROVAL" ? rows.filter((item) => Boolean(item.can_approve)) : rows;
  } catch (error) {
    state.error = error.response?.data?.message || "Không thể tải danh sách đề xuất.";
    state.cases = [];
  }
  renderList(role);
};

const openForm = async (role, caseId) => {
  const cfg = config[role];
  const panel = document.getElementById(cfg.panel);
  if (!panel) return;
  setMessage(cfg, "");
  try {
    const res = await fetchProposalDetail(caseId);
    const detail = res.data?.data || null;
    stateByRole[role].selected = detail;
    if (!detail) return;
    const title = document.getElementById(`${cfg.panel}Title`);
    if (title) title.textContent = `${role === "CB" ? "C&B" : "Phê duyệt"}: ${detail.case_code || caseId}`;
    const meta = document.getElementById(`${cfg.panel}Meta`);
    if (meta) {
      const metaText = [
        `Nhân viên: ${detail.employee_name || "-"} (${detail.employee_code || "-"})`,
        `Loại HĐ đề xuất: ${detail.proposed_contract_type || "-"}`,
        `Lương ký: ${fmtMoney(detail.proposed_signed_salary)}`,
        `Lương BH: ${fmtMoney(detail.proposed_insurance_salary)}`,
        `Hợp đồng cũ: ${detail.contract_code || "-"} · ${fmtDate(detail.contract_end_date)}`,
        `Đánh giá QL: ${detail.manager_recommendation || "-"}`,
      ].join(" · ");
      const isConditional = detail.manager_recommendation === "Tái ký có điều kiện";
      meta.innerHTML = `
        <div>${esc(metaText)}</div>
        ${detail.proposal_reason ? `<div class="mt-1 text-body-sm text-on-surface"><strong>Lý do đề xuất (HR):</strong> ${esc(detail.proposal_reason)}</div>` : ""}
        ${
          isConditional || detail.conditional_goals
            ? `<div class="mt-2 rounded border border-amber-400/50 bg-amber-500/10 px-2.5 py-2 text-body-sm text-on-surface">
                <span class="inline-flex items-center px-2 py-0.5 rounded-full text-label-sm font-semibold bg-amber-500/20 text-amber-800 dark:text-amber-300 mr-2">Tái ký có điều kiện</span>
                ${detail.conditional_goals ? `<span><strong>Mục tiêu / KPI cam kết:</strong> ${esc(detail.conditional_goals)}</span>` : ""}
              </div>`
            : ""
        }`;
    }
    panel.classList.remove("hidden");
    if (role === "APPROVAL") {
      stateByRole.APPROVAL.signaturePad = null;
      syncApprovalSignaturePad();
    }
  } catch (error) {
    setMessage(cfg, error.response?.data?.message || "Không thể tải chi tiết đề xuất.", true);
  }
};

const submitDecision = async (role, button) => {
  const cfg = config[role];
  const panel = document.getElementById(cfg.panel);
  const detail = stateByRole[role].selected;
  if (!panel || !detail || button?.disabled) return;
  const payload = buildReviewPayload(panel, detail);
  if (!payload.decision) {
    setMessage(cfg, "Vui lòng chọn quyết định.", true);
    return;
  }
  if (role === "APPROVAL" && payload.decision === "APPROVE") {
    const sigPad = stateByRole.APPROVAL.signaturePad;
    const signatureData = sigPad?.getSignatureData?.() || "";
    if (!signatureData) {
      setMessage(cfg, "Vui lòng ký chữ ký điện tử trước khi phê duyệt đề xuất.", true);
      return;
    }
    payload.signature_data = signatureData;
    await sigPad?.maybeSaveTemplate?.();
  }
  if (button) button.disabled = true;
  setMessage(cfg, "Đang ghi nhận...");
  try {
    const res = await cfg.action(detail.case_id, payload);
    const limitations = res.data?.data?.limitations || [];
    setMessage(cfg, [res.data?.message || "Đã ghi nhận.", ...limitations].join(" "), false);
    await loadList(role);
    window.dispatchEvent(
      new CustomEvent("hrm:renewal-updated", { detail: { caseId: detail.case_id } }),
    );
  } catch (error) {
    setMessage(cfg, error.response?.data?.message || "Không thể ghi nhận quyết định.", true);
    if (button) button.disabled = false;
  }
};

const loadHistory = async (caseId) => {
  const section = document.getElementById("crProposalHistorySection");
  const body = document.getElementById("crProposalHistoryBody");
  if (!section || !body) return;
  section.classList.remove("hidden");
  body.innerHTML = `<div class="px-3 py-6 text-center text-on-surface-variant">Đang tải lịch sử...</div>`;
  try {
    const res = await fetchProposalHistory(caseId);
    const logs = res.data?.data?.logs || [];
    body.innerHTML = logs.length
      ? logs
          .map(
            (log) => `<div class="px-3 py-2 border-b border-surface-variant last:border-b-0">
              <div class="font-label-md">${esc(log.created_at || "-")} · ${esc(log.actor_name || "Hệ thống")} · ${esc(log.action_code || "-")}</div>
              <div class="text-label-sm text-on-surface-variant">${esc(log.from_status || "-")} → ${esc(log.to_status || "-")} · ${esc(log.recipient_name || "-")}</div>
              <div class="text-label-sm mt-1">${esc(log.comment || "")}</div>
            </div>`,
          )
          .join("")
       : `<div class="px-3 py-6 text-center text-on-surface-variant">Chưa có lịch sử.</div>`;
  } catch (error) {

    body.innerHTML = `<div class="px-3 py-6 text-center text-error">${esc(error.response?.data?.message || "Không thể tải lịch sử.")}</div>`;
  }
};

export const initProposalReviewSections = () => {
  const dirSignSection = document.getElementById("crDirectorSignSection");
  if (dirSignSection) {
    dirSignSection.classList.toggle("hidden", !canSeeDirectorSignSection());
  }
  Object.keys(config).forEach((role) => {
    const cfg = config[role];
    const section = document.getElementById(cfg.section);
    if (section) section.classList.toggle("hidden", !canUse(role, cfg));
  });
  const root = document.getElementById("contractRenewalSection");
  if (!root || root.dataset.proposalReviewBound === "1") {
    void loadDirectorSignList();
    return;
  }
  root.dataset.proposalReviewBound = "1";
  root.addEventListener("click", async (event) => {
    if (event.target.id === "crDirectorSignRefresh") {
      await loadDirectorSignList();
      return;
    }
    const previewBtn = event.target.closest(".dir-sign-preview");
    if (previewBtn) {
      await previewRenewalContractHtml(previewBtn.getAttribute("data-contract-id"));
      return;
    }
    const dirSignBtn = event.target.closest(".dir-sign-open");
    if (dirSignBtn) {
      await handleDirectorSignClick(dirSignBtn.getAttribute("data-case-id"), dirSignBtn);
      return;
    }
    if (event.target.id === "crCbRefresh") {
      await loadList("CB");
      return;
    }
    if (event.target.id === "crApprovalRefresh") {
      await loadList("APPROVAL");
      return;
    }
    if (event.target.id === "crProposalHistoryRefresh") {
      const id = event.target.closest("[data-case-id]")?.getAttribute("data-case-id");
      if (id) await loadHistory(id);
      return;
    }
    const openBtn = event.target.closest(".review-open");
    if (openBtn) {
      await openForm(openBtn.getAttribute("data-role"), openBtn.getAttribute("data-id"));
      return;
    }
    if (event.target.closest(".cb-review-close")) {
      document.getElementById("crCbFormPanel")?.classList.add("hidden");
      return;
    }
    if (event.target.closest(".approval-close")) {
      document.getElementById("crApprovalFormPanel")?.classList.add("hidden");
      return;
    }
    if (event.target.closest(".cb-review-submit")) {
      await submitDecision("CB", event.target);
      return;
    }
    if (event.target.closest(".approval-submit")) {
      await submitDecision("APPROVAL", event.target);
    }
  });
  root.addEventListener("change", (event) => {
    if (event.target.closest("#crApprovalFormPanel [data-review-decision]")) {
      syncApprovalSignaturePad();
    }
  });
  document.addEventListener("hrm:proposal-history", (event) => {
    loadHistory(event.detail?.caseId);
  });
  Object.keys(config).forEach((role) => loadList(role));
  void loadDirectorSignList();
};
