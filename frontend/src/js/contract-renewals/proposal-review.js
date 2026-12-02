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
import { getCurrentUser, hasPermission } from "../../services/auth.service.js";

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
  APPROVAL: { cases: [], selected: null, error: "" },
};

const canUse = (role, cfg) => {
  const user = getCurrentUser();
  if (!user) return false;
  if (role === "APPROVAL") {
    return Boolean(user.employee_id);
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
    .map(
      (item) => `<div class="px-3 py-2 border-b border-surface-variant last:border-b-0" data-case-id="${esc(item.case_id)}">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div class="font-label-md text-label-md text-on-surface">${esc(item.case_code || "-")} · ${esc(item.employee_name || "-")}</div>
          <span class="px-2 py-0.5 rounded text-label-sm bg-surface-container-high">${esc(item.proposal?.status_label || "-")}</span>
        </div>
        <div class="mt-1 text-label-sm text-on-surface-variant">Lương ký ${fmtMoney(item.proposed_signed_salary)} · Lương BH ${fmtMoney(item.proposed_insurance_salary)} · Cập nhật ${esc(item.proposal?.updated_at || "-")}</div>
        <div class="mt-2 flex gap-2">
          <button type="button" class="review-open px-2 py-1 rounded border border-surface-variant text-label-sm" data-role="${role}" data-id="${esc(item.case_id)}">Xử lý</button>
        </div>
      </div>`,
    )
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
      meta.textContent = [
        `Nhân viên: ${detail.employee_name || "-"} (${detail.employee_code || "-"})`,
        `Lương ký: ${fmtMoney(detail.proposed_signed_salary)}`,
        `Lương BH: ${fmtMoney(detail.proposed_insurance_salary)}`,
        `Hợp đồng cũ: ${detail.contract_code || "-"} · ${fmtDate(detail.contract_end_date)}`,
      ].join(" · ");
    }
    panel.classList.remove("hidden");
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
  Object.keys(config).forEach((role) => {
    const cfg = config[role];
    const section = document.getElementById(cfg.section);
    if (section) section.classList.toggle("hidden", !canUse(role, cfg));
  });
  const root = document.getElementById("contractRenewalSection");
  if (!root || root.dataset.proposalReviewBound === "1") return;
  root.dataset.proposalReviewBound = "1";
  root.addEventListener("click", async (event) => {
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
  document.addEventListener("hrm:proposal-history", (event) => {
    loadHistory(event.detail?.caseId);
  });
  Object.keys(config).forEach((role) => loadList(role));
};
