import auditHtml from "../pages/contract-audit.html?raw";
import api from "../services/api.js";
import { getCurrentUser } from "../services/auth.service.js";
import { setupShell } from "./home.js";
import { openDirectorSignModal } from "./contract-renewals/director-signature-pad.js";

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const toast = (msg, type = "info") => window.showToast?.(msg, type);

const CONTRACT_TYPE_VI = {
  PROBATION: "Thử việc",
  INTERNSHIP: "Thực tập",
  FIXED_TERM: "Xác định thời hạn",
  FIXED_TERM_1Y: "XĐTH 12 tháng",
  FIXED_TERM_2Y: "XĐTH 24 tháng",
  FIXED_TERM_3Y: "XĐTH 36 tháng",
  INDEFINITE: "Không xác định thời hạn",
  FREELANCE: "CTV / Thời vụ",
};

const state = {
  user: null,
  contracts: [],
  selectedId: null,
  contract: null,
  originalHtml: "",
  currentHtml: "",
  issues: [],
  appliedIds: new Set(),
  dismissed: {}, // { [issueId]: reason }
  workflow: { status: "DRAFT", changes: [] },
  activeTab: "REWRITE",
  activeIssueId: null,
  scanning: false,
  saving: false,
  sending: false,
  dirty: false,
  aiWarning: "",
  meta: null,
};

const mountView = () => {
  const main = document.querySelector("main");
  if (!main) return false;
  main.innerHTML = auditHtml;
  return true;
};

const renderContractOptions = (keyword = "") => {
  const select = document.getElementById("caContractSelect");
  if (!select) return;
  const kw = keyword.trim().toLowerCase();
  const list = state.contracts.filter((c) => {
    if (!kw) return true;
    const typeVi = CONTRACT_TYPE_VI[c.contract_type] || c.contract_type || "";
    return [c.contract_code, c.full_name, c.employee_code, c.contract_type, typeVi, c.department_name]
      .some((v) => String(v || "").toLowerCase().includes(kw));
  });

  const currentVal = state.selectedId ? String(state.selectedId) : "";
  select.innerHTML =
    `<option value="">-- Chọn hợp đồng để rà soát (${list.length} hợp đồng) --</option>` +
    list
      .map((c) => {
        const typeLabel = CONTRACT_TYPE_VI[c.contract_type] || c.contract_type || "";
        const wfTag =
          c.workflow_status === "PENDING_DIRECTOR"
            ? " [Chờ GĐ ký]"
            : c.workflow_status === "PENDING_EMPLOYEE"
              ? " [Chờ NV xác nhận]"
              : c.workflow_status === "EMPLOYEE_REJECTED"
                ? " [NV không đồng ý]"
                : c.workflow_status === "COMPLETED"
                  ? ` [Đã ban hành ${c.new_contract_code || ""}]`
                  : c.last_audited_at
                    ? " ✓ Đã rà soát"
                    : "";
        return `<option value="${c.id}" ${String(c.id) === currentVal ? "selected" : ""}>${esc(c.contract_code)} — ${esc(c.full_name)} (${esc(c.employee_code)}) · ${esc(typeLabel)}${esc(wfTag)}</option>`;
      })
      .join("");
};

const unresolvedIssues = () =>
  state.issues.filter((i) => !state.appliedIds.has(i.id) && !state.dismissed[i.id]);

const updateSummaryAndButtons = () => {
  const active = unresolvedIssues();
  const high = active.filter((i) => i.severity === "HIGH").length;
  const medium = active.filter((i) => i.severity !== "HIGH").length;
  const rewriteActive = active.filter((i) => i.type === "REWRITE").length;
  const missingActive = active.filter((i) => i.type === "MISSING").length;

  const setT = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setT("caTotalIssues", active.length);
  setT("caHighCount", high);
  setT("caMediumCount", medium);
  setT("caTabRewriteCount", rewriteActive);
  setT("caTabMissingCount", missingActive);

  const scanBtn = document.getElementById("caScanBtn");
  const scanIcon = document.getElementById("caScanIcon");
  const scanLabel = document.getElementById("caScanLabel");
  if (scanBtn) scanBtn.disabled = !state.selectedId || state.scanning;
  if (scanIcon) {
    scanIcon.textContent = state.scanning ? "progress_activity" : "auto_awesome";
    scanIcon.classList.toggle("animate-spin", state.scanning);
  }
  if (scanLabel) {
    scanLabel.textContent = state.scanning ? "Đang rà soát AI..." : "Bắt đầu rà soát (AI)";
  }

  const saveBtn = document.getElementById("caSaveBtn");
  if (saveBtn) {
    saveBtn.disabled = !state.selectedId || !state.dirty || state.saving;
  }
  const sendBtn = document.getElementById("caSendEmpBtn");
  if (sendBtn) {
    const wfStatus = state.workflow?.status || "DRAFT";
    const canSendState = ["DRAFT", "EMPLOYEE_REJECTED"].includes(wfStatus);
    sendBtn.disabled =
      !state.selectedId ||
      state.appliedIds.size === 0 ||
      !canSendState ||
      state.sending ||
      String(state.contract?.status || "").toUpperCase() === "TERMINATED";
  }
  const resetBtn = document.getElementById("caResetBtn");
  if (resetBtn) {
    resetBtn.disabled = !state.selectedId || state.currentHtml === state.originalHtml;
  }

  const appliedPill = document.getElementById("caAppliedPill");
  const appliedText = document.getElementById("caAppliedCountText");
  if (appliedPill && appliedText) {
    const count = state.appliedIds.size;
    appliedPill.classList.toggle("hidden", count === 0);
    appliedText.textContent = `Đã áp dụng ${count} chỉnh sửa`;
  }

  const warnBox = document.getElementById("caAiWarning");
  if (warnBox) {
    warnBox.classList.toggle("hidden", !state.aiWarning);
    warnBox.textContent = state.aiWarning || "";
  }
  renderWorkflowBanner();
};

const renderWorkflowBanner = () => {
  const box = document.getElementById("caWorkflowBanner");
  if (!box) return;
  const wf = state.workflow || { status: "DRAFT", changes: [] };
  const status = wf.status || "DRAFT";
  if (!state.selectedId || status === "DRAFT") {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }

  const role = String(state.user?.role_id || "").trim().toUpperCase();
  const isDirector = ["DIRECTOR", "SUPER_ADMIN"].includes(role);
  const changesHtml = Array.isArray(wf.changes) && wf.changes.length
    ? `<div class="mt-2 space-y-1.5 text-xs">
         <div class="font-semibold">Các nội dung đã gửi thay đổi (${wf.changes.length}):</div>
         ${wf.changes
           .map(
             (c, i) => `
           <div class="rounded bg-white/80 border border-black/10 px-2.5 py-1.5">
             <div class="font-bold text-primary">${i + 1}. ${esc(c.law_citation || "Điều chỉnh")}</div>
             ${c.before_text ? `<div class="line-through text-rose-700">${esc(c.before_text)}</div>` : ""}
             <div class="text-emerald-900">→ ${esc(c.after_text)}</div>
           </div>`,
           )
           .join("")}
       </div>`
    : "";

  box.classList.remove("hidden");

  if (status === "PENDING_EMPLOYEE") {
    box.className = "rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950";
    box.innerHTML = `
      <div class="flex items-center gap-2 font-bold">
        <span class="material-symbols-outlined text-amber-700">hourglass_top</span>
        <span>Đang chờ Nhân viên (${esc(state.contract?.full_name)} — ${esc(state.contract?.employee_code)}) xem &amp; ký xác nhận</span>
      </div>
      <p class="mt-1 text-xs">Đã gửi lúc: <strong>${esc(wf.sent_to_employee_at || "vừa xong")}</strong>. Khi nhân viên đồng ý &amp; ký, hồ sơ sẽ tự động chuyển lên Giám đốc.</p>
      ${changesHtml}`;
    return;
  }

  if (status === "EMPLOYEE_REJECTED") {
    box.className = "rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-sm text-rose-950";
    box.innerHTML = `
      <div class="flex items-center gap-2 font-bold text-rose-800">
        <span class="material-symbols-outlined">cancel</span>
        <span>Nhân viên KHÔNG ĐỒNG Ý thay đổi — Hợp đồng đã khôi phục về bản gốc</span>
      </div>
      <div class="mt-1.5 rounded bg-white border border-rose-200 px-3 py-2 text-xs">
        <strong>Lý do nhân viên phản hồi (${esc(wf.employee_responded_at || "")}):</strong> ${esc(wf.employee_reject_reason || "—")}
      </div>
      <p class="mt-1.5 text-xs">HR có thể chỉnh sửa lại từ bản gốc, bấm <strong>Áp dụng</strong> và bấm <strong>Gửi NV xác nhận</strong> lại.</p>`;
    return;
  }

  if (status === "PENDING_DIRECTOR") {
    box.className = "rounded-xl border border-sky-300 bg-sky-50 p-3.5 text-sm text-sky-950";
    box.innerHTML = `
      <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div class="flex items-center gap-2 font-bold text-sky-900">
            <span class="material-symbols-outlined">verified_user</span>
            <span>Nhân viên đã ĐỒNG Ý &amp; KÝ XÁC NHẬN — Chờ Giám đốc duyệt ký ban hành hợp đồng mới</span>
          </div>
          <p class="mt-1 text-xs">Khi Giám đốc ký duyệt, hệ thống sẽ tạo <strong>hợp đồng mới có hiệu lực</strong> và chuyển hợp đồng cũ <strong>${esc(state.contract?.contract_code)}</strong> sang trạng thái <strong>vô hiệu</strong>.</p>
        </div>
        ${
          isDirector
            ? `<button type="button" id="caDirectorSignBtn" class="h-10 px-4 rounded-lg bg-emerald-700 text-white text-sm font-bold inline-flex items-center gap-1.5 hover:bg-emerald-800 shrink-0 shadow-sm">
                 <span class="material-symbols-outlined text-[18px]">draw</span>
                 <span>Giám đốc Ký &amp; Ban hành HĐ mới</span>
               </button>`
            : `<span class="px-3 py-1 rounded-full bg-sky-100 text-sky-800 text-xs font-semibold shrink-0">Chờ Giám đốc ký</span>`
        }
      </div>
      ${
        wf.employee_signature_data
          ? `<div class="mt-2.5 flex items-center gap-3 text-xs">
               <span class="font-semibold">Chữ ký Nhân viên (${esc(wf.employee_responded_at || "")}):</span>
               <img src="${wf.employee_signature_data}" alt="Chữ ký NV" class="h-10 rounded border border-sky-200 bg-white px-2 py-0.5" />
             </div>`
          : ""
      }
      ${changesHtml}`;

    document.getElementById("caDirectorSignBtn")?.addEventListener("click", () => {
      void handleDirectorSign();
    });
    return;
  }

  if (status === "COMPLETED") {
    box.className = "rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-sm text-emerald-950";
    box.innerHTML = `
      <div class="flex items-center gap-2 font-bold text-emerald-800">
        <span class="material-symbols-outlined">task_alt</span>
        <span>Hoàn tất ban hành hợp đồng mới ${esc(wf.new_contract_code || "")} (Đang có hiệu lực)</span>
      </div>
      <p class="mt-1 text-xs">Hợp đồng cũ <strong>${esc(state.contract?.contract_code)}</strong> đã được chuyển sang trạng thái <strong>vô hiệu (Đã chấm dứt / Thay thế)</strong>. Cả Nhân viên và Giám đốc đã ký điện tử đầy đủ.</p>
      <div class="mt-2 flex flex-wrap items-center gap-4 text-xs">
        ${wf.employee_signature_data ? `<div class="flex items-center gap-2"><span>NV đã ký:</span><img src="${wf.employee_signature_data}" class="h-9 rounded border bg-white px-1.5" /></div>` : ""}
        ${wf.director_signature_data ? `<div class="flex items-center gap-2"><span>Giám đốc đã ký:</span><img src="${wf.director_signature_data}" class="h-9 rounded border bg-white px-1.5" /></div>` : ""}
      </div>`;
  }
};

const sendToEmployee = async () => {
  if (!state.selectedId || state.sending || state.appliedIds.size === 0) return;
  const changes = state.issues
    .filter((i) => state.appliedIds.has(i.id))
    .map((i) => ({
      id: i.id,
      type: i.type,
      severity: i.severity,
      law_citation: i.law_citation,
      reason: i.reason,
      before_text: i.type === "REWRITE" ? i.exact_quote : "",
      after_text: i.suggested_text,
    }));

  state.sending = true;
  updateSummaryAndButtons();
  try {
    const res = await api.post(`/contract-audit/${state.selectedId}/send-to-employee`, {
      original_html: state.originalHtml,
      edited_html: state.currentHtml,
      changes,
      audit_result: {
        summary: {
          total_issues: unresolvedIssues().length,
          high_count: unresolvedIssues().filter((i) => i.severity === "HIGH").length,
          medium_count: unresolvedIssues().filter((i) => i.severity !== "HIGH").length,
        },
        issues: state.issues,
        applied_ids: [...state.appliedIds],
        meta: state.meta,
      },
      dismissed_issues: state.dismissed,
      applied_count: state.appliedIds.size,
    });
    state.dirty = false;
    state.workflow = {
      status: "PENDING_EMPLOYEE",
      changes,
      sent_to_employee_at: new Date().toLocaleString("vi-VN"),
    };
    toast(res.data?.message || "Đã gửi đề xuất sửa đổi cho nhân viên!", "success");
    void loadContractsList();
  } catch (err) {
    toast(err?.response?.data?.message || "Không thể gửi cho nhân viên.", "error");
  } finally {
    state.sending = false;
    updateSummaryAndButtons();
  }
};

const handleDirectorSign = async () => {
  if (!state.selectedId || !state.contract) return;
  const signResult = await openDirectorSignModal({
    title: `Giám đốc duyệt & ký ban hành HĐ mới thay thế ${state.contract.contract_code}`,
    subtitle: "Sau khi ký, hợp đồng mới sẽ có hiệu lực ngay và hợp đồng cũ sẽ chuyển sang trạng thái vô hiệu.",
    badgeText: "Ký điện tử Giám đốc",
    signerLabel: "Chữ ký điện tử Giám đốc",
    summaryRows: [
      ["Hợp đồng cũ (sẽ vô hiệu)", state.contract.contract_code],
      ["Nhân viên", `${state.contract.full_name} (${state.contract.employee_code})`],
      ["Số điều khoản sửa đổi", `${state.workflow?.changes?.length || state.appliedIds.size} nội dung`],
      ["Xác nhận nhân viên", "Đã đồng ý & ký điện tử"],
    ],
    confirmLabel: "Ký & Ban hành hợp đồng mới",
    checkboxLabel: "Tôi xác nhận phê duyệt nội dung sửa đổi, ban hành hợp đồng mới có hiệu lực và vô hiệu hóa hợp đồng cũ.",
  });
  if (!signResult?.signatureData) return;

  try {
    const res = await api.post(`/contract-audit/${state.selectedId}/director-sign`, {
      signature_data: signResult.signatureData,
    });
    toast(res.data?.message || "Đã ký ban hành hợp đồng mới thành công!", "success");
    await selectContract(state.selectedId);
    void loadContractsList();
  } catch (err) {
    toast(err?.response?.data?.message || "Không thể ký phê duyệt hợp đồng mới.", "error");
  }
};

// Find a quote even when split across inline tags (e.g. <strong>) inside rootEl
const findCrossNodeMatch = (rootEl, quote) => {
  const cleanQuote = String(quote || "").trim();
  if (!cleanQuote || cleanQuote.length < 4) return null;

  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent || ["STYLE", "SCRIPT", "MARK"].includes(parent.tagName)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes = [];
  const pieces = [];
  let fullText = "";
  let n;
  while ((n = walker.nextNode())) {
    const start = fullText.length;
    fullText += n.nodeValue;
    nodes.push({ node: n, start, end: fullText.length });
    pieces.push(n.nodeValue);
  }
  if (!fullText) return null;

  const buildRegex = (q) =>
    new RegExp(
      q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"),
      "i",
    );

  let match = buildRegex(cleanQuote).exec(fullText);
  if (!match && cleanQuote.length > 40) {
    match = buildRegex(cleanQuote.slice(0, 40)).exec(fullText);
  }
  if (!match) return null;

  const matchStart = match.index;
  const matchEnd = matchStart + match[0].length;
  const affected = nodes.filter((item) => item.end > matchStart && item.start < matchEnd);
  if (!affected.length) return null;
  return { affected, matchStart, matchEnd };
};

// Highlight exact_quote safely across inline tags without corrupting DOM structure
const highlightQuoteInContainer = (rootEl, quote, issue) => {
  const found = findCrossNodeMatch(rootEl, quote);
  if (!found) return false;

  const { affected, matchStart, matchEnd } = found;
  for (const item of affected) {
    const localStart = Math.max(0, matchStart - item.start);
    const localEnd = Math.min(item.node.nodeValue.length, matchEnd - item.start);
    if (localStart >= localEnd) continue;

    const before = item.node.nodeValue.slice(0, localStart);
    const matched = item.node.nodeValue.slice(localStart, localEnd);
    const after = item.node.nodeValue.slice(localEnd);

    const frag = document.createDocumentFragment();
    if (before) frag.appendChild(document.createTextNode(before));
    const mark = document.createElement("mark");
    mark.className = issue.severity === "HIGH" ? "ca-hl-high" : "ca-hl-medium";
    mark.dataset.auditHlId = issue.id;
    mark.title = `[${issue.law_citation}] ${issue.reason}`;
    mark.textContent = matched;
    if (state.activeIssueId === issue.id) mark.classList.add("ca-hl-active");
    frag.appendChild(mark);
    if (after) frag.appendChild(document.createTextNode(after));

    item.node.parentNode.replaceChild(frag, item.node);
  }
  return true;
};

const renderPreview = () => {
  const container = document.getElementById("caPreviewContent");
  const titleEl = document.getElementById("caPreviewTitle");
  if (!container) return;

  if (!state.contract) {
    if (titleEl) titleEl.textContent = "Khung xem nội dung hợp đồng";
    container.innerHTML = `
      <div class="py-16 text-center space-y-2">
        <span class="material-symbols-outlined text-[42px] text-outline/60">find_in_page</span>
        <p class="font-medium text-on-surface">Chọn một hợp đồng phía trên để xem nội dung và bắt đầu rà soát AI.</p>
      </div>`;
    return;
  }

  if (titleEl) {
    titleEl.textContent = `Hợp đồng ${state.contract.contract_code} — ${state.contract.full_name} (${state.contract.employee_code})`;
  }
  container.innerHTML = state.currentHtml || "<p>Không có nội dung hợp đồng.</p>";

  // Highlight all unresolved REWRITE issues that have exact_quote
  const activeRewrites = unresolvedIssues().filter(
    (i) => i.type === "REWRITE" && i.exact_quote,
  );
  for (const issue of activeRewrites) {
    highlightQuoteInContainer(container, issue.exact_quote, issue);
  }

  // Bind clicks on highlights -> scroll to & highlight issue card on right
  container.querySelectorAll("[data-audit-hl-id]").forEach((mark) => {
    mark.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = mark.dataset.auditHlId;
      focusIssue(id, { scrollCard: true, scrollPreview: false });
    });
  });
};

const focusIssue = (issueId, { scrollCard = true, scrollPreview = true } = {}) => {
  const issue = state.issues.find((i) => i.id === issueId);
  if (!issue) return;
  state.activeIssueId = issueId;

  if (state.activeTab !== issue.type) {
    state.activeTab = issue.type;
    renderTabs();
  }
  renderIssuesList();

  // Highlight mark on left
  document.querySelectorAll("[data-audit-hl-id]").forEach((el) => {
    el.classList.toggle("ca-hl-active", el.dataset.auditHlId === issueId);
  });

  if (scrollPreview) {
    const mark = document.querySelector(`[data-audit-hl-id="${CSS.escape(issueId)}"]`);
    if (mark) {
      mark.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
  if (scrollCard) {
    const card = document.querySelector(`[data-audit-card-id="${CSS.escape(issueId)}"]`);
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
};

const renderTabs = () => {
  const tabR = document.getElementById("caTabRewrite");
  const tabM = document.getElementById("caTabMissing");
  const activeCls =
    "px-3.5 py-2 text-xs font-bold rounded-t-lg border-b-2 border-primary text-primary bg-white inline-flex items-center gap-1.5";
  const idleCls =
    "px-3.5 py-2 text-xs font-semibold rounded-t-lg border-b-2 border-transparent text-on-surface-variant hover:text-on-surface inline-flex items-center gap-1.5";
  if (tabR) tabR.className = state.activeTab === "REWRITE" ? activeCls : idleCls;
  if (tabM) tabM.className = state.activeTab === "MISSING" ? activeCls : idleCls;
};

const applyIssue = (issueId) => {
  const issue = state.issues.find((i) => i.id === issueId);
  if (!issue) return;

  if (issue.type === "REWRITE" && issue.exact_quote) {
    // Replace exact_quote cleanly even when split across inline tags (e.g. <strong>)
    const tmp = document.createElement("div");
    tmp.innerHTML = state.currentHtml;
    const found = findCrossNodeMatch(tmp, issue.exact_quote);
    if (found) {
      const { affected, matchStart, matchEnd } = found;
      affected.forEach((item, idx) => {
        const localStart = Math.max(0, matchStart - item.start);
        const localEnd = Math.min(item.node.nodeValue.length, matchEnd - item.start);
        const before = item.node.nodeValue.slice(0, localStart);
        const after = item.node.nodeValue.slice(localEnd);
        item.node.nodeValue = idx === 0 ? `${before}${issue.suggested_text}${after}` : `${before}${after}`;
      });
    } else {
      // Fallback: append as replacement clause note so HR never loses the edit
      const canvas = tmp.querySelector(".ca-doc-canvas") || tmp;
      const p = document.createElement("div");
      p.className = "ca-appended-clause";
      p.innerHTML = `<strong>Điều khoản chỉnh sửa (${esc(issue.law_citation)}):</strong> ${esc(issue.suggested_text)}`;
      canvas.appendChild(p);
    }
    state.currentHtml = tmp.innerHTML;
  } else {
    // MISSING: append clause block to end of contract canvas
    const tmp = document.createElement("div");
    tmp.innerHTML = state.currentHtml;
    const canvas = tmp.querySelector(".ca-doc-canvas") || tmp;
    const block = document.createElement("div");
    block.className = "ca-appended-clause";
    block.innerHTML = `<strong>Điều khoản bổ sung (${esc(issue.law_citation)}):</strong> ${esc(issue.suggested_text)}`;
    canvas.appendChild(block);
    state.currentHtml = tmp.innerHTML;
  }

  state.appliedIds.add(issueId);
  delete state.dismissed[issueId];
  state.dirty = true;
  updateSummaryAndButtons();
  renderPreview();
  renderIssuesList();
  toast("Đã áp dụng chỉnh sửa vào bản xem trước. Bấm \"Lưu thay đổi\" để lưu.", "success");
};

const renderIssuesList = () => {
  const listEl = document.getElementById("caIssuesList");
  if (!listEl) return;

  if (!state.issues.length) {
    listEl.innerHTML = state.meta
      ? `<div class="py-12 text-center space-y-2">
           <span class="material-symbols-outlined text-[40px] text-emerald-600">verified</span>
           <p class="font-semibold text-emerald-800">Không phát hiện sai sót nào theo Bộ luật Lao động 2019!</p>
         </div>`
      : `<div class="py-14 text-center text-sm text-on-surface-variant">
           Bấm <strong>"Bắt đầu rà soát (AI)"</strong> để kiểm tra hợp đồng theo Bộ luật Lao động 2019.
         </div>`;
    return;
  }

  const tabIssues = state.issues.filter((i) => i.type === state.activeTab);
  if (!tabIssues.length) {
    listEl.innerHTML = `<div class="py-12 text-center text-sm text-on-surface-variant">Không có mục nào trong tab này.</div>`;
    return;
  }

  listEl.innerHTML = tabIssues
    .map((issue) => {
      const isHigh = issue.severity === "HIGH";
      const isApplied = state.appliedIds.has(issue.id);
      const dismissReason = state.dismissed[issue.id] || "";
      const isDismissed = Boolean(dismissReason);
      const isActive = state.activeIssueId === issue.id;

      const sevBadge = isHigh
        ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700">Nghiêm trọng</span>`
        : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">Cảnh báo</span>`;
      const srcBadge =
        issue.source === "RULE"
          ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">Luật cứng</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-purple-50 text-purple-700 border border-purple-200">Gemini AI</span>`;

      const statusBanner = isApplied
        ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">✓ Đã áp dụng</span>`
        : isDismissed
          ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 text-slate-700">Đã bỏ qua</span>`
          : "";

      return `
        <article
          data-audit-card-id="${esc(issue.id)}"
          class="rounded-xl border ${isActive ? "ca-card-active border-primary" : isHigh && !isApplied && !isDismissed ? "border-red-200" : "border-outline-variant/60"} bg-white p-3.5 space-y-2.5 transition-all cursor-pointer ${isApplied || isDismissed ? "opacity-75" : ""}"
        >
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <div class="flex flex-wrap items-center gap-1.5">
              ${sevBadge}
              ${srcBadge}
            </div>
            ${statusBanner}
          </div>

          <div class="text-xs font-bold text-primary flex items-center gap-1">
            <span class="material-symbols-outlined text-[15px]">balance</span>
            <span>${esc(issue.law_citation)}</span>
          </div>

          <p class="text-xs text-on-surface leading-relaxed">${esc(issue.reason)}</p>

          ${
            issue.type === "REWRITE" && issue.exact_quote
              ? `<div class="rounded-lg bg-red-50/70 border border-red-200/70 px-2.5 py-2 text-xs text-red-900">
                   <div class="text-[10px] font-bold uppercase text-red-700 mb-0.5">Câu gốc</div>
                   <div class="line-through">${esc(issue.exact_quote)}</div>
                 </div>`
              : ""
          }

          <div class="rounded-lg bg-emerald-50/80 border border-emerald-200/80 px-2.5 py-2 text-xs text-emerald-950">
            <div class="text-[10px] font-bold uppercase text-emerald-700 mb-0.5">
              ${issue.type === "REWRITE" ? "Đề xuất viết lại đúng luật" : "Điều khoản mẫu đề xuất bổ sung"}
            </div>
            <div>${esc(issue.suggested_text)}</div>
          </div>

          ${
            isDismissed
              ? `<div class="text-xs text-slate-600 bg-slate-50 rounded px-2.5 py-1.5"><strong>Lý do bỏ qua:</strong> ${esc(dismissReason)}</div>`
              : ""
          }

          ${
            !isApplied && !isDismissed
              ? `<div class="pt-1 flex flex-wrap items-center gap-2">
                   <button type="button" data-ca-apply="${esc(issue.id)}" class="h-8 px-3 rounded-lg bg-primary text-on-primary text-xs font-semibold hover:opacity-95 inline-flex items-center gap-1">
                     <span class="material-symbols-outlined text-[15px]">check</span>
                     <span>Áp dụng</span>
                   </button>
                   <button type="button" data-ca-dismiss-toggle="${esc(issue.id)}" class="h-8 px-3 rounded-lg border border-outline-variant text-xs font-medium text-on-surface-variant hover:bg-surface-container">
                     Bỏ qua
                   </button>
                 </div>
                 <div data-ca-dismiss-box="${esc(issue.id)}" class="hidden pt-2 border-t border-outline-variant/40 space-y-2">
                   <input type="text" data-ca-dismiss-input="${esc(issue.id)}" placeholder="Nhập lý do bỏ qua cảnh báo này..." class="h-8 w-full px-2.5 rounded-lg border border-outline-variant text-xs bg-surface text-on-surface" />
                   <div class="flex justify-end gap-1.5">
                     <button type="button" data-ca-dismiss-cancel="${esc(issue.id)}" class="h-7 px-2.5 rounded border border-outline-variant text-xs">Hủy</button>
                     <button type="button" data-ca-dismiss-confirm="${esc(issue.id)}" class="h-7 px-2.5 rounded bg-slate-700 text-white text-xs font-semibold">Xác nhận bỏ qua</button>
                   </div>
                 </div>`
              : ""
          }
        </article>`;
    })
    .join("");

  // Bind card interactions
  listEl.querySelectorAll("[data-audit-card-id]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("button, input")) return;
      focusIssue(card.dataset.auditCardId, { scrollCard: false, scrollPreview: true });
    });
  });
  listEl.querySelectorAll("[data-ca-apply]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      applyIssue(btn.dataset.caApply);
    });
  });
  listEl.querySelectorAll("[data-ca-dismiss-toggle]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.caDismissToggle;
      const box = listEl.querySelector(`[data-ca-dismiss-box="${CSS.escape(id)}"]`);
      box?.classList.toggle("hidden");
      box?.querySelector("input")?.focus();
    });
  });
  listEl.querySelectorAll("[data-ca-dismiss-cancel]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.caDismissCancel;
      listEl.querySelector(`[data-ca-dismiss-box="${CSS.escape(id)}"]`)?.classList.add("hidden");
    });
  });
  listEl.querySelectorAll("[data-ca-dismiss-confirm]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.caDismissConfirm;
      const input = listEl.querySelector(`[data-ca-dismiss-input="${CSS.escape(id)}"]`);
      const reason = input?.value?.trim() || "";
      if (!reason) {
        toast("Vui lòng nhập lý do bỏ qua cảnh báo.", "warning");
        input?.focus();
        return;
      }
      state.dismissed[id] = reason;
      state.dirty = true;
      updateSummaryAndButtons();
      renderPreview();
      renderIssuesList();
    });
  });
};

const loadContractsList = async () => {
  try {
    const res = await api.get("/contract-audit/contracts");
    state.contracts = res.data?.data?.contracts || [];
    renderContractOptions(document.getElementById("caContractSearch")?.value || "");
  } catch (err) {
    toast(err?.response?.data?.message || "Không thể tải danh sách hợp đồng.", "error");
  }
};

const selectContract = async (contractId) => {
  const id = Number(contractId);
  if (!id) {
    state.selectedId = null;
    state.contract = null;
    state.originalHtml = "";
    state.currentHtml = "";
    state.issues = [];
    state.appliedIds.clear();
    state.dismissed = {};
    state.dirty = false;
    state.aiWarning = "";
    state.meta = null;
    updateSummaryAndButtons();
    renderPreview();
    renderIssuesList();
    return;
  }

  state.selectedId = id;
  const preview = document.getElementById("caPreviewContent");
  if (preview) {
    preview.innerHTML = `<div class="py-16 text-center text-sm text-on-surface-variant">Đang tải nội dung hợp đồng...</div>`;
  }
  try {
    const res = await api.get(`/contract-audit/${id}`);
    const data = res.data?.data;
    state.contract = data.contract;
    state.originalHtml = data.original_html || "";
    state.currentHtml = data.html || data.original_html || "";
    state.issues = Array.isArray(data.audit_result?.issues) ? data.audit_result.issues : [];
    state.meta = data.audit_result?.meta || null;
    state.aiWarning = data.audit_result?.meta?.ai_warning || "";
    state.appliedIds = new Set(
      Array.isArray(data.audit_result?.applied_ids) ? data.audit_result.applied_ids : [],
    );
    state.dismissed = data.dismissed_issues && typeof data.dismissed_issues === "object" ? data.dismissed_issues : {};
    state.workflow = data.workflow || { status: "DRAFT", changes: [] };
    state.dirty = false;
    state.activeIssueId = null;

    const metaEl = document.getElementById("caMetaStatus");
    if (metaEl) {
      metaEl.textContent = data.last_saved_at
        ? `Lần lưu gần nhất: ${data.last_saved_at}`
        : "";
    }

    updateSummaryAndButtons();
    renderPreview();
    renderTabs();
    renderIssuesList();
  } catch (err) {
    toast(err?.response?.data?.message || "Không thể tải nội dung hợp đồng.", "error");
  }
};

const runScan = async () => {
  if (!state.selectedId || state.scanning) return;
  state.scanning = true;
  state.aiWarning = "";
  updateSummaryAndButtons();
  const listEl = document.getElementById("caIssuesList");
  if (listEl) {
    listEl.innerHTML = `
      <div class="py-14 text-center space-y-2 text-sm text-on-surface-variant">
        <span class="material-symbols-outlined text-[32px] text-primary animate-spin">progress_activity</span>
        <p class="font-medium text-on-surface">Đang rà soát 2 lớp (BLLĐ 2019 + Gemini AI)...</p>
        <p class="text-xs">Dữ liệu cá nhân (CCCD, SĐT, Email, STK) đã được tự động ẩn danh trước khi gửi AI.</p>
      </div>`;
  }
  try {
    const res = await api.post(
      `/contract-audit/${state.selectedId}/scan`,
      { html: state.currentHtml },
      { timeout: 120000 },
    );
    const result = res.data?.data || {};
    state.issues = Array.isArray(result.issues) ? result.issues : [];
    state.meta = result.meta || null;
    state.aiWarning = result.meta?.ai_warning || "";
    state.appliedIds.clear();
    state.dismissed = {};
    state.activeIssueId = null;

    // Auto-select tab that has issues
    const hasRewrite = state.issues.some((i) => i.type === "REWRITE");
    const hasMissing = state.issues.some((i) => i.type === "MISSING");
    state.activeTab = hasRewrite ? "REWRITE" : hasMissing ? "MISSING" : "REWRITE";

    toast(
      `Hoàn tất rà soát: phát hiện ${state.issues.length} mục (Luật cứng: ${result.meta?.rule_count ?? 0}, AI: ${result.meta?.ai_count ?? 0}).`,
      state.issues.length ? "info" : "success",
    );
  } catch (err) {
    toast(err?.response?.data?.message || "Rà soát hợp đồng thất bại.", "error");
  } finally {
    state.scanning = false;
    updateSummaryAndButtons();
    renderPreview();
    renderTabs();
    renderIssuesList();
  }
};

const saveChanges = async () => {
  if (!state.selectedId || !state.dirty || state.saving) return;
  state.saving = true;
  updateSummaryAndButtons();
  try {
    const res = await api.put(`/contract-audit/${state.selectedId}/save`, {
      edited_html: state.currentHtml,
      audit_result: {
        summary: {
          total_issues: unresolvedIssues().length,
          high_count: unresolvedIssues().filter((i) => i.severity === "HIGH").length,
          medium_count: unresolvedIssues().filter((i) => i.severity !== "HIGH").length,
        },
        issues: state.issues,
        applied_ids: [...state.appliedIds],
        meta: state.meta,
      },
      dismissed_issues: state.dismissed,
      applied_count: state.appliedIds.size,
    });
    state.dirty = false;
    const metaEl = document.getElementById("caMetaStatus");
    if (metaEl) metaEl.textContent = "Đã lưu thay đổi vừa xong";
    toast(res.data?.message || "Đã lưu thay đổi hợp đồng thành công!", "success");
    void loadContractsList();
  } catch (err) {
    toast(err?.response?.data?.message || "Không thể lưu thay đổi.", "error");
  } finally {
    state.saving = false;
    updateSummaryAndButtons();
  }
};

const switchViewMode = (mode) => {
  const isBatch = mode === "batch";
  document.getElementById("caSinglePanel")?.classList.toggle("hidden", isBatch);
  document.getElementById("caBatchPanel")?.classList.toggle("hidden", !isBatch);

  const btnS = document.getElementById("caModeSingleBtn");
  const btnB = document.getElementById("caModeBatchBtn");
  const activeCls =
    "h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all bg-primary text-on-primary shadow-xs";
  const idleCls =
    "h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all text-on-surface-variant hover:bg-surface-container";
  if (btnS) btnS.className = isBatch ? idleCls : activeCls;
  if (btnB) btnB.className = isBatch ? activeCls : idleCls;
};

const runBatchScan = async () => {
  const btn = document.getElementById("caBatchScanBtn");
  const icon = document.getElementById("caBatchScanIcon");
  const label = document.getElementById("caBatchScanLabel");
  const wrap = document.getElementById("caBatchTableWrap");
  const note = document.getElementById("caBatchResultNote");
  const contractType = document.getElementById("caBatchType")?.value || "ALL";
  const mode = document.getElementById("caBatchMode")?.value || "RULE_ONLY";

  if (btn) btn.disabled = true;
  if (icon) {
    icon.textContent = "progress_activity";
    icon.classList.add("animate-spin");
  }
  if (label) label.textContent = "Đang quét hàng loạt...";
  if (wrap) {
    wrap.innerHTML = `<div class="py-12 text-center text-sm text-on-surface-variant">Đang quét hợp đồng từ cơ sở dữ liệu...</div>`;
  }

  try {
    const res = await api.post(
      "/contract-audit/scan-batch",
      { contract_type: contractType, mode },
      { timeout: 180000 },
    );
    const data = res.data?.data || {};
    const setT = (id, v) => {
      const e = document.getElementById(id);
      if (e) e.textContent = String(v);
    };
    setT("caBatchScanned", data.scanned_count ?? 0);
    setT("caBatchFlagged", data.flagged_count ?? 0);
    setT("caBatchClean", data.clean_count ?? 0);
    if (note) {
      const aiNote =
        data.ai_warnings_count > 0
          ? ` · Lưu ý: ${data.ai_warnings_count} HĐ Gemini AI tạm quá tải (đã tự động dùng Lớp 1)`
          : "";
      note.textContent = `Đã quét ${data.scanned_count ?? 0} HĐ · Phát hiện ${data.flagged_count ?? 0} HĐ có lỗi${aiNote}`;
    }

    const flagged = Array.isArray(data.flagged_contracts) ? data.flagged_contracts : [];
    if (!flagged.length) {
      if (wrap) {
        wrap.innerHTML = `
          <div class="py-12 text-center space-y-2">
            <span class="material-symbols-outlined text-[40px] text-emerald-600">verified</span>
            <p class="font-semibold text-emerald-800">Tất cả ${data.scanned_count ?? 0} hợp đồng đã quét đều đạt chuẩn BLLĐ 2019!</p>
          </div>`;
      }
      toast(res.data?.message || "Quét hàng loạt hoàn tất.", "success");
      return;
    }

    if (wrap) {
      wrap.innerHTML = `
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-outline-variant/50 text-xs uppercase text-on-surface-variant">
                <th class="py-2.5 px-3">Mã hợp đồng</th>
                <th class="py-2.5 px-3">Nhân viên / Phòng ban</th>
                <th class="py-2.5 px-3">Loại HĐ</th>
                <th class="py-2.5 px-3">Mức độ lỗi</th>
                <th class="py-2.5 px-3">Căn cứ luật chính</th>
                <th class="py-2.5 px-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-outline-variant/30">
              ${flagged
                .map((row) => {
                  const typeVi = CONTRACT_TYPE_VI[row.contract_type] || row.contract_type || "—";
                  const citations = (row.top_citations || [])
                    .map((c) => `<span class="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">${esc(c)}</span>`)
                    .join(" ");
                  return `
                    <tr class="hover:bg-surface-container-low/60">
                      <td class="py-2.5 px-3 font-semibold text-primary whitespace-nowrap">${esc(row.contract_code)}</td>
                      <td class="py-2.5 px-3">
                        <div class="font-semibold text-on-surface">${esc(row.full_name)} (${esc(row.employee_code)})</div>
                        <div class="text-xs text-on-surface-variant">${esc(row.department_name || "—")}</div>
                      </td>
                      <td class="py-2.5 px-3 whitespace-nowrap text-xs">${esc(typeVi)}</td>
                      <td class="py-2.5 px-3 whitespace-nowrap">
                        <div class="inline-flex items-center gap-1.5 text-xs font-bold">
                          ${row.high_count > 0 ? `<span class="px-2 py-0.5 rounded-full bg-red-100 text-red-700">${row.high_count} Đỏ</span>` : ""}
                          ${row.medium_count > 0 ? `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">${row.medium_count} Vàng</span>` : ""}
                        </div>
                      </td>
                      <td class="py-2.5 px-3"><div class="flex flex-wrap gap-1">${citations || "—"}</div></td>
                      <td class="py-2.5 px-3 text-right whitespace-nowrap">
                        <button type="button" data-batch-open="${row.id}" class="h-8 px-3 rounded-lg bg-primary text-on-primary text-xs font-semibold hover:opacity-95">
                          Mở rà soát &amp; Sửa
                        </button>
                      </td>
                    </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>`;

      wrap.querySelectorAll("[data-batch-open]").forEach((openBtn) => {
        openBtn.addEventListener("click", async () => {
          const cid = Number(openBtn.dataset.batchOpen);
          switchViewMode("single");
          const sel = document.getElementById("caContractSelect");
          if (sel) sel.value = String(cid);
          await selectContract(cid);
          if (!state.issues.length) {
            await runScan();
          }
        });
      });
    }
    toast(res.data?.message || `Phát hiện ${flagged.length} hợp đồng có lỗi.`, "info");
  } catch (err) {
    let msg = err?.response?.data?.message;
    if (!msg) {
      if (err?.code === "ECONNABORTED" || /timeout/i.test(String(err?.message || ""))) {
        msg = "Quét hàng loạt vượt quá thời gian chờ. Vui lòng thử lại hoặc lọc theo từng loại hợp đồng.";
      } else if (err?.response?.status) {
        msg = `Quét hàng loạt thất bại (HTTP ${err.response.status}).`;
      } else {
        msg = `Quét hàng loạt thất bại (${err?.message || "Lỗi kết nối máy chủ"}).`;
      }
    }
    if (wrap) wrap.innerHTML = `<div class="py-10 text-center text-sm text-error">${esc(msg)}</div>`;
    toast(msg, "error");
  } finally {
    if (btn) btn.disabled = false;
    if (icon) {
      icon.textContent = "radar";
      icon.classList.remove("animate-spin");
    }
    if (label) label.textContent = "Bắt đầu quét hàng loạt";
  }
};

export const initContractAudit = async (user = getCurrentUser()) => {
  if (!user) return;
  if (!window.__HRM_SPA__) setupShell(user);
  if (!mountView()) return;

  // Reset per-mount state
  Object.assign(state, {
    user,
    selectedId: null,
    contract: null,
    originalHtml: "",
    currentHtml: "",
    issues: [],
    appliedIds: new Set(),
    dismissed: {},
    workflow: { status: "DRAFT", changes: [] },
    activeTab: "REWRITE",
    activeIssueId: null,
    scanning: false,
    saving: false,
    sending: false,
    dirty: false,
    aiWarning: "",
    meta: null,
  });

  document.getElementById("caModeSingleBtn")?.addEventListener("click", () => switchViewMode("single"));
  document.getElementById("caModeBatchBtn")?.addEventListener("click", () => switchViewMode("batch"));
  document.getElementById("caBatchScanBtn")?.addEventListener("click", () => void runBatchScan());
  document.getElementById("caSendEmpBtn")?.addEventListener("click", () => void sendToEmployee());
  document.getElementById("caContractSearch")?.addEventListener("input", (e) => {
    renderContractOptions(e.target.value || "");
  });
  document.getElementById("caContractSelect")?.addEventListener("change", (e) => {
    void selectContract(e.target.value);
  });
  document.getElementById("caScanBtn")?.addEventListener("click", () => void runScan());
  document.getElementById("caSaveBtn")?.addEventListener("click", () => void saveChanges());
  document.getElementById("caResetBtn")?.addEventListener("click", () => {
    if (!state.originalHtml) return;
    state.currentHtml = state.originalHtml;
    state.appliedIds.clear();
    state.dirty = true;
    updateSummaryAndButtons();
    renderPreview();
    renderIssuesList();
    toast("Đã khôi phục nội dung hợp đồng gốc.", "info");
  });
  document.getElementById("caTabRewrite")?.addEventListener("click", () => {
    state.activeTab = "REWRITE";
    renderTabs();
    renderIssuesList();
  });
  document.getElementById("caTabMissing")?.addEventListener("click", () => {
    state.activeTab = "MISSING";
    renderTabs();
    renderIssuesList();
  });

  updateSummaryAndButtons();
  await loadContractsList();

  // Support optional ?contractId= query param
  const hash = window.location.hash || "";
  const idx = hash.indexOf("?");
  if (idx >= 0) {
    const cid = new URLSearchParams(hash.slice(idx + 1)).get("contractId");
    if (cid) {
      const sel = document.getElementById("caContractSelect");
      if (sel) sel.value = String(cid);
      await selectContract(cid);
    }
  }
};
