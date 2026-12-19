import lifecycleHtml from "../pages/contract-lifecycle.html?raw";
import api from "../services/api.js";
import { getCurrentUser, logout } from "../services/auth.service.js";
import { setupShell } from "./home.js";

const APPENDIX_TYPE_META = {
  SALARY_CHANGE: { label: "Lương", icon: "payments", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  POSITION_CHANGE: { label: "Chức danh", icon: "badge", cls: "bg-blue-500/15 text-blue-600 dark:text-blue-400" },
  DEPARTMENT_CHANGE: { label: "Phòng ban", icon: "apartment", cls: "bg-purple-500/15 text-purple-600 dark:text-purple-400" },
  OTHER: { label: "Khác", icon: "article", cls: "bg-slate-500/15 text-slate-600 dark:text-slate-300" },
};

const APPENDIX_STATUS_META = {
  DRAFT: { label: "Nháp", cls: "bg-slate-500/15 text-slate-600 dark:text-slate-300" },
  PENDING_APPROVAL: { label: "Chờ duyệt", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  APPROVED: { label: "Đã duyệt", cls: "bg-blue-500/15 text-blue-600 dark:text-blue-400" },
  SIGNED: { label: "Đã ký", cls: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400" },
  ACTIVE: { label: "Hiệu lực", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  REJECTED: { label: "Từ chối", cls: "bg-red-500/15 text-red-600 dark:text-red-400" },
  CANCELLED: { label: "Đã hủy", cls: "bg-slate-500/20 text-slate-500" },
};

const TERM_TYPE_META = {
  RESIGNATION: { label: "Xin nghỉ", cls: "bg-blue-500/15 text-blue-600 dark:text-blue-400" },
  EXPIRED_NO_RENEW: { label: "Hết hạn - Không tái ký", cls: "bg-slate-500/15 text-slate-600 dark:text-slate-300" },
  MUTUAL_AGREEMENT: { label: "Thỏa thuận", cls: "bg-purple-500/15 text-purple-600 dark:text-purple-400" },
  DISMISSAL: { label: "Sa thải / KL", cls: "bg-red-500/15 text-red-600 dark:text-red-400" },
};

const GATE_STATUS_META = {
  SCHEDULED: { label: "Hẹn gửi", cls: "bg-slate-200 text-slate-700" },
  SENT: { label: "Đã gửi NV", cls: "bg-amber-100 text-amber-800" },
  SUBMITTED: { label: "Chờ duyệt", cls: "bg-blue-100 text-blue-800" },
  REVISION_REQUIRED: { label: "Yêu cầu bổ sung", cls: "bg-rose-100 text-rose-800" },
  APPROVED: { label: "Đã phê duyệt", cls: "bg-emerald-100 text-emerald-700" },
  CANCELLED: { label: "Đã hủy", cls: "bg-neutral-200 text-neutral-700" },
};

const TERM_STATUS_META = {
  DRAFT: { label: "Nháp", cls: "bg-slate-500/15 text-slate-600 dark:text-slate-300" },
  PENDING_APPROVAL: { label: "Chờ duyệt", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  HANDOVER_IN_PROGRESS: { label: "Bàn giao", cls: "bg-blue-500/15 text-blue-600 dark:text-blue-400" },
  READY_TO_SIGN: { label: "Sẵn sàng ký", cls: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400" },
  COMPLETED: { label: "Hoàn tất", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  CANCELLED: { label: "Đã hủy", cls: "bg-slate-500/20 text-slate-500" },
};

const TERM_STEPS = [
  { key: "DRAFT", label: "1. Nháp" },
  { key: "PENDING_APPROVAL", label: "2. Chờ duyệt" },
  { key: "HANDOVER_IN_PROGRESS", label: "3. Bàn giao" },
  { key: "READY_TO_SIGN", label: "4. Sẵn sàng ký" },
  { key: "COMPLETED", label: "5. Hoàn tất" },
];

const state = {
  user: null,
  tab: "appendices",
  appendices: [],
  terminations: [],
  contracts: [],
  departments: [],
  positions: [],
  currentTermDetail: null,
  uploadContext: null,
  searchTimer: null,
};

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const fmtDate = (v) => {
  if (!v) return "—";
  const [y, m, d] = String(v).slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : esc(v);
};

const fmtMoney = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  return `${n.toLocaleString("vi-VN")} ₫`;
};

const canManage = (user) => {
  const role = String(user?.role_id || "").toUpperCase();
  const perms = Array.isArray(user?.permissions) ? user.permissions : [];
  return (
    ["SUPER_ADMIN", "HR_ADMIN", "DIRECTOR"].includes(role) ||
    perms.includes("HR.CONTRACT_MANAGE")
  );
};

const isDirector = (user) =>
  ["DIRECTOR", "SUPER_ADMIN"].includes(String(user?.role_id || "").toUpperCase());

const showNotice = (message, tone = "info") => {
  if (!message) return;
  window.showToast?.(message, tone);
};

const openModal = (id) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove("hidden");
  el.classList.add("flex");
};

const closeModal = (id) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add("hidden");
  el.classList.remove("flex");
};

const parseHashParams = () => {
  const hash = window.location.hash || "";
  const idx = hash.indexOf("?");
  if (idx === -1) return new URLSearchParams();
  return new URLSearchParams(hash.slice(idx + 1));
};

const loadReferenceData = async () => {
  const [contractsRes, orgRes] = await Promise.allSettled([
    api.get("/contracts"),
    api.get("/organization"),
  ]);
  if (contractsRes.status === "fulfilled") {
    const payload = contractsRes.value?.data;
    const raw = payload?.data;
    state.contracts = Array.isArray(payload?.contracts)
      ? payload.contracts
      : Array.isArray(raw)
        ? raw
        : Array.isArray(raw?.contracts)
          ? raw.contracts
          : [];
  }
  if (orgRes.status === "fulfilled") {
    const data = orgRes.value?.data?.data || {};
    state.departments = data.departments || [];
    state.positions = data.positions || [];
  }
};

const renderDiffText = (row) => {
  const ov = row.old_values || {};
  const nv = row.new_values || {};
  if (row.appendix_type === "SALARY_CHANGE") {
    const oldVal = ov.signed_salary ?? ov.base_salary;
    const newVal = nv.signed_salary ?? nv.base_salary;
    return `<span class="text-on-surface-variant">${fmtMoney(oldVal)}</span> <span class="text-primary font-bold">→</span> <span class="font-semibold text-emerald-600 dark:text-emerald-400">${fmtMoney(newVal)}</span>`;
  }
  if (row.appendix_type === "POSITION_CHANGE") {
    return `<span class="text-on-surface-variant">${esc(ov.position_name || "—")}</span> <span class="text-primary font-bold">→</span> <span class="font-semibold text-on-surface">${esc(nv.position_name || "—")}</span>`;
  }
  if (row.appendix_type === "DEPARTMENT_CHANGE") {
    return `<span class="text-on-surface-variant">${esc(ov.department_name || "—")}</span> <span class="text-primary font-bold">→</span> <span class="font-semibold text-on-surface">${esc(nv.department_name || "—")}</span>`;
  }
  return `<span class="text-on-surface">${esc(nv.summary || row.reason || "—")}</span>`;
};

const loadAppendices = async () => {
  const params = {};
  const q = document.getElementById("appSearch")?.value?.trim();
  const type = document.getElementById("appTypeFilter")?.value;
  const status = document.getElementById("appStatusFilter")?.value;
  if (q) params.keyword = q;
  if (type && type !== "ALL") params.appendix_type = type;
  if (status && status !== "ALL") params.status = status;

  const tbody = document.getElementById("appTableBody");
  try {
    const res = await api.get("/contract-appendices", { params });
    const data = res.data?.data || { items: [], summary: {} };
    state.appendices = data.items || [];
    const s = data.summary || {};
    document.getElementById("appStatTotal").textContent = String(s.total ?? 0);
    document.getElementById("appStatDraft").textContent = String(s.draft ?? 0);
    document.getElementById("appStatPending").textContent = String(s.pending ?? 0);
    document.getElementById("appStatActive").textContent = String(s.active ?? 0);

    if (!state.appendices.length) {
      tbody.innerHTML = `<tr><td class="px-3 py-8 text-center text-on-surface-variant" colspan="8">Chưa có phụ lục hợp đồng nào.</td></tr>`;
      return;
    }

    const mgr = canManage(state.user);
    const dir = isDirector(state.user);
    const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

    tbody.innerHTML = state.appendices
      .map((row) => {
        const tm = APPENDIX_TYPE_META[row.appendix_type] || APPENDIX_TYPE_META.OTHER;
        const sm = APPENDIX_STATUS_META[row.status] || APPENDIX_STATUS_META.DRAFT;
        const actions = [];

        if (mgr && (row.status === "DRAFT" || row.status === "REJECTED")) {
          actions.push(`<button class="w-7 h-7 rounded-md hover:bg-surface-container-high inline-flex items-center justify-center text-on-surface-variant" data-app-action="edit" data-id="${row.id}" title="Chỉnh sửa"><span class="material-symbols-outlined text-[17px]">edit</span></button>`);
          actions.push(`<button class="w-7 h-7 rounded-md hover:bg-primary/15 inline-flex items-center justify-center text-primary" data-app-action="submit" data-id="${row.id}" title="Trình duyệt"><span class="material-symbols-outlined text-[17px]">send</span></button>`);
        }
        if (dir && row.status === "PENDING_APPROVAL") {
          actions.push(`<button class="w-7 h-7 rounded-md hover:bg-emerald-500/15 inline-flex items-center justify-center text-emerald-600" data-app-action="approve" data-id="${row.id}" title="Phê duyệt"><span class="material-symbols-outlined text-[17px]">check_circle</span></button>`);
          actions.push(`<button class="w-7 h-7 rounded-md hover:bg-red-500/15 inline-flex items-center justify-center text-red-500" data-app-action="reject" data-id="${row.id}" title="Từ chối"><span class="material-symbols-outlined text-[17px]">cancel</span></button>`);
        }
        if (mgr && row.status === "APPROVED") {
          actions.push(`<button class="w-7 h-7 rounded-md hover:bg-indigo-500/15 inline-flex items-center justify-center text-indigo-500" data-app-action="sign" data-id="${row.id}" title="Xác nhận ký"><span class="material-symbols-outlined text-[17px]">draw</span></button>`);
        }
        if (mgr && row.status === "SIGNED" && row.effective_date <= today) {
          actions.push(`<button class="w-7 h-7 rounded-md hover:bg-emerald-500/15 inline-flex items-center justify-center text-emerald-600" data-app-action="activate" data-id="${row.id}" title="Kích hoạt hiệu lực"><span class="material-symbols-outlined text-[17px]">bolt</span></button>`);
        }
        if (mgr && !["ACTIVE", "CANCELLED"].includes(row.status)) {
          actions.push(`<button class="w-7 h-7 rounded-md hover:bg-red-500/15 inline-flex items-center justify-center text-on-surface-variant hover:text-red-500" data-app-action="cancel" data-id="${row.id}" title="Hủy phụ lục"><span class="material-symbols-outlined text-[17px]">block</span></button>`);
        }

        const fileCell = row.file_id
          ? `<div class="inline-flex items-center gap-1">
               <button class="w-7 h-7 rounded-md hover:bg-primary/15 text-primary inline-flex items-center justify-center" data-app-action="download" data-id="${row.id}" title="Tải: ${esc(row.file_name)}"><span class="material-symbols-outlined text-[17px]">download</span></button>
               ${mgr && row.status !== "CANCELLED" ? `<button class="w-7 h-7 rounded-md hover:bg-surface-container-high text-on-surface-variant inline-flex items-center justify-center" data-app-action="upload" data-id="${row.id}" title="Thay file"><span class="material-symbols-outlined text-[16px]">upload_file</span></button>` : ""}
             </div>`
          : mgr && row.status !== "CANCELLED"
            ? `<button class="h-7 px-2 rounded-md border border-dashed border-surface-variant hover:border-primary text-label-sm text-on-surface-variant hover:text-primary inline-flex items-center gap-1" data-app-action="upload" data-id="${row.id}"><span class="material-symbols-outlined text-[15px]">upload_file</span><span>Đính kèm</span></button>`
            : `<span class="text-outline">—</span>`;

        return `<tr class="hover:bg-surface-container-low/60 transition-colors">
          <td class="px-3 py-2.5 font-semibold text-primary whitespace-nowrap">${esc(row.appendix_code)}</td>
          <td class="px-3 py-2.5">
            <div class="font-semibold text-on-surface">${esc(row.employee_name)}</div>
            <div class="text-label-sm text-on-surface-variant">${esc(row.contract_code)} · ${esc(row.employee_code || "")}</div>
          </td>
          <td class="px-3 py-2.5 whitespace-nowrap">
            <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-label-sm font-medium ${tm.cls}">
              <span class="material-symbols-outlined text-[14px]">${tm.icon}</span>${tm.label}
            </span>
          </td>
          <td class="px-3 py-2.5 max-w-[260px]">${renderDiffText(row)}</td>
          <td class="px-3 py-2.5 whitespace-nowrap">${fmtDate(row.effective_date)}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">${fileCell}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">
            <span class="inline-flex px-2 py-0.5 rounded-full text-label-sm font-semibold ${sm.cls}" title="${esc(row.reject_reason || "")}">${sm.label}</span>
          </td>
          <td class="px-3 py-2.5 text-right whitespace-nowrap">${actions.join("") || "—"}</td>
        </tr>`;
      })
      .join("");
  } catch (error) {
    tbody.innerHTML = `<tr><td class="px-3 py-6 text-center text-error" colspan="8">${esc(error?.response?.data?.message || "Không thể tải danh sách phụ lục")}</td></tr>`;
  }
};

const loadTerminations = async () => {
  const params = {};
  const q = document.getElementById("termSearch")?.value?.trim();
  const type = document.getElementById("termTypeFilter")?.value;
  const status = document.getElementById("termStatusFilter")?.value;
  if (q) params.keyword = q;
  if (type && type !== "ALL") params.termination_type = type;
  if (status && status !== "ALL") params.status = status;

  const tbody = document.getElementById("termTableBody");
  try {
    const res = await api.get("/contract-terminations", { params });
    const data = res.data?.data || { items: [], summary: {} };
    state.terminations = data.items || [];
    const s = data.summary || {};
    document.getElementById("termStatTotal").textContent = String(s.total ?? 0);
    document.getElementById("termStatInProgress").textContent = String(s.in_progress ?? 0);
    document.getElementById("termStatCompleted").textContent = String(s.completed ?? 0);
    document.getElementById("termStatCancelled").textContent = String(s.cancelled ?? 0);

    if (!state.terminations.length) {
      tbody.innerHTML = `<tr><td class="px-3 py-8 text-center text-on-surface-variant" colspan="8">Chưa có phiếu thanh lý hợp đồng nào.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.terminations
      .map((row) => {
        const tm = TERM_TYPE_META[row.termination_type] || TERM_TYPE_META.RESIGNATION;
        const sm = TERM_STATUS_META[row.status] || TERM_STATUS_META.DRAFT;
        const prog = row.handover_progress || { required_done: 0, required_total: 0, all_required_done: false };
        const progCls = prog.all_required_done
          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
          : "bg-amber-500/15 text-amber-600 dark:text-amber-400";

        return `<tr class="hover:bg-surface-container-low/60 transition-colors">
          <td class="px-3 py-2.5 font-semibold text-primary whitespace-nowrap">${esc(row.termination_code)}</td>
          <td class="px-3 py-2.5">
            <div class="font-semibold text-on-surface">${esc(row.employee_name)}</div>
            <div class="text-label-sm text-on-surface-variant">${esc(row.contract_code)} · ${esc(row.department_name || "—")}</div>
          </td>
          <td class="px-3 py-2.5 whitespace-nowrap"><span class="inline-flex px-2 py-0.5 rounded-full text-label-sm font-medium ${tm.cls}">${tm.label}</span></td>
          <td class="px-3 py-2.5 whitespace-nowrap">${fmtDate(row.effective_date)}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">
            <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-label-sm font-semibold ${progCls}">
              <span class="material-symbols-outlined text-[14px]">checklist</span>${prog.required_done}/${prog.required_total}
            </span>
          </td>
          <td class="px-3 py-2.5 text-right font-medium whitespace-nowrap">${fmtMoney(row.final_settlement_amount)}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap"><span class="inline-flex px-2 py-0.5 rounded-full text-label-sm font-semibold ${sm.cls}">${sm.label}</span></td>
          <td class="px-3 py-2.5 text-right whitespace-nowrap">
            <button class="h-7 px-2.5 rounded-md border border-primary/40 text-primary hover:bg-primary/10 text-label-sm font-semibold inline-flex items-center gap-1" data-term-open="${row.id}" type="button">
              <span class="material-symbols-outlined text-[15px]">open_in_new</span><span>Xử lý</span>
            </button>
          </td>
        </tr>`;
      })
      .join("");
  } catch (error) {
    tbody.innerHTML = `<tr><td class="px-3 py-6 text-center text-error" colspan="8">${esc(error?.response?.data?.message || "Không thể tải danh sách thanh lý")}</td></tr>`;
  }
};

const syncAppendixTypeFields = () => {
  const type = document.getElementById("appType")?.value || "SALARY_CHANGE";
  const map = {
    SALARY_CHANGE: "appFieldSalary",
    POSITION_CHANGE: "appFieldPosition",
    DEPARTMENT_CHANGE: "appFieldDepartment",
    OTHER: "appFieldOther",
  };
  Object.entries(map).forEach(([key, elId]) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.classList.toggle("hidden", key !== type);
    el.classList.toggle("flex", key === type);
  });
};

const renderContractSnapshot = (contractId) => {
  const box = document.getElementById("appCurrentSnapshot");
  const c = state.contracts.find((item) => String(item.id) === String(contractId));
  if (!box || !c) {
    if (box) box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  box.innerHTML = `
    <div><span class="text-label-sm opacity-70 block">Lương hiện tại</span><strong class="text-on-surface">${fmtMoney(c.signed_salary)}</strong></div>
    <div><span class="text-label-sm opacity-70 block">Phòng ban</span><strong class="text-on-surface">${esc(c.department_name || "—")}</strong></div>
    <div><span class="text-label-sm opacity-70 block">Chức danh</span><strong class="text-on-surface">${esc(c.position_name || "—")}</strong></div>
  `;
};

const openAppendixModal = (existing = null, preselectContractId = null) => {
  const form = document.getElementById("appendixForm");
  form?.reset();
  document.getElementById("appFormError")?.classList.add("hidden");
  document.getElementById("appFormId").value = existing ? String(existing.id) : "";
  document.getElementById("appModalTitle").innerHTML = existing
    ? `<span class="material-symbols-outlined text-primary text-[20px]">edit</span><span>Sửa phụ lục ${esc(existing.appendix_code)}</span>`
    : `<span class="material-symbols-outlined text-primary text-[20px]">post_add</span><span>Tạo phụ lục hợp đồng</span>`;

  const activeContracts = state.contracts.filter(
    (c) => String(c.status || "").toUpperCase() === "ACTIVE",
  );
  const cSelect = document.getElementById("appContractId");
  cSelect.innerHTML =
    `<option value="">-- Chọn hợp đồng ACTIVE --</option>` +
    activeContracts
      .map(
        (c) =>
          `<option value="${c.id}">${esc(c.contract_code)} — ${esc(c.employee_name || c.full_name)} (${fmtMoney(c.signed_salary)})</option>`,
      )
      .join("");
  cSelect.disabled = Boolean(existing);

  const posSelect = document.getElementById("appNewPosition");
  posSelect.innerHTML =
    `<option value="">-- Chọn chức danh --</option>` +
    state.positions
      .map((p) => `<option value="${p.id}">${esc(p.position_name || p.name || p.title)}</option>`)
      .join("");

  const deptSelect = document.getElementById("appNewDepartment");
  deptSelect.innerHTML =
    `<option value="">-- Chọn phòng ban --</option>` +
    state.departments
      .map((d) => `<option value="${d.id}">${esc(d.department_name || d.name)}</option>`)
      .join("");

  if (existing) {
    cSelect.value = String(existing.contract_id);
    document.getElementById("appType").value = existing.appendix_type;
    document.getElementById("appEffectiveDate").value = existing.effective_date || "";
    document.getElementById("appReason").value = existing.reason || "";
    const nv = existing.new_values || {};
    if (existing.appendix_type === "SALARY_CHANGE") {
      document.getElementById("appNewSalary").value = nv.signed_salary ?? nv.base_salary ?? "";
    } else if (existing.appendix_type === "POSITION_CHANGE") {
      posSelect.value = String(nv.position_id || "");
    } else if (existing.appendix_type === "DEPARTMENT_CHANGE") {
      deptSelect.value = String(nv.department_id || "");
    } else {
      document.getElementById("appNewOther").value = nv.summary || "";
    }
    renderContractSnapshot(existing.contract_id);
  } else {
    const targetId = preselectContractId || "";
    if (targetId) cSelect.value = String(targetId);
    document.getElementById("appEffectiveDate").value = new Date(Date.now() + 7 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    renderContractSnapshot(targetId);
  }

  syncAppendixTypeFields();
  openModal("modalAppendixForm");
};

const checkConflictForTermination = async (contractId) => {
  const box = document.getElementById("termRenewalConflictBox");
  const check = document.getElementById("termCancelConflictCheck");
  const text = document.getElementById("termRenewalConflictText");
  if (!box || !check) return;
  box.classList.add("hidden");
  check.checked = false;
  if (!contractId) return;

  try {
    const res = await api.get(`/contract-terminations/check-renewal-conflict/${contractId}`);
    const data = res.data?.data;
    if (data?.has_conflict && data.renewals?.length) {
      const r = data.renewals[0];
      text.textContent = `Xung đột tái ký: Hợp đồng đang có phiếu tái ký ${r.case_code} (${r.status}) chưa đóng.`;
      box.classList.remove("hidden");
    }
  } catch {
    // Ignore check errors, server will still enforce on POST
  }
};

const openTerminationCreateModal = async (preselectContractId = null) => {
  const form = document.getElementById("terminationCreateForm");
  form?.reset();
  document.getElementById("termFormError")?.classList.add("hidden");
  document.getElementById("termRenewalConflictBox")?.classList.add("hidden");

  const eligible = state.contracts.filter(
    (c) => String(c.status || "").toUpperCase() !== "TERMINATED",
  );
  const select = document.getElementById("termContractId");
  select.innerHTML =
    `<option value="">-- Chọn hợp đồng --</option>` +
    eligible
      .map(
        (c) =>
          `<option value="${c.id}">${esc(c.contract_code)} — ${esc(c.employee_name || c.full_name)} [${esc(c.status)}]</option>`,
      )
      .join("");

  const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  document.getElementById("termNoticeDate").value = today;
  document.getElementById("termEffectiveDate").value = today;

  if (preselectContractId) {
    select.value = String(preselectContractId);
    await checkConflictForTermination(preselectContractId);
  }
  openModal("modalTerminationCreate");
};

const renderTerminationDetailModal = (detail) => {
  state.currentTermDetail = detail;
  const sm = TERM_STATUS_META[detail.status] || TERM_STATUS_META.DRAFT;
  const tm = TERM_TYPE_META[detail.termination_type] || TERM_TYPE_META.RESIGNATION;
  const isLocked = ["COMPLETED", "CANCELLED"].includes(detail.status);
  const mgr = canManage(state.user);
  const dir = isDirector(state.user);

  document.getElementById("termDetailTitle").textContent = `${detail.termination_code} — ${detail.employee_name}`;
  const badge = document.getElementById("termDetailBadge");
  badge.textContent = sm.label;
  badge.className = `px-2 py-0.5 rounded-full text-label-sm font-semibold ${sm.cls}`;

  // Stepper
  const stepIdx = TERM_STEPS.findIndex((s) => s.key === detail.status);
  document.getElementById("termDetailStepper").innerHTML = TERM_STEPS.map((s, idx) => {
    const done = detail.status !== "CANCELLED" && stepIdx > idx;
    const active = detail.status !== "CANCELLED" && stepIdx === idx;
    const cls = done
      ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
      : active
        ? "bg-primary/15 border-primary text-primary font-bold"
        : "bg-surface-container-low border-surface-variant/60 text-on-surface-variant";
    return `<div class="rounded-lg border px-2 py-1.5 text-center text-label-sm truncate ${cls}">${s.label}</div>`;
  }).join("");

  // Meta
  const noPenaltyBadge =
    detail.no_notice_penalty || detail.termination_type === "EXPIRED_NO_RENEW"
      ? `<span class="ml-1.5 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800">Không tính phạt báo trước</span>`
      : "";
  document.getElementById("termDetailMeta").innerHTML = `
    <div><span class="text-label-sm text-on-surface-variant block">Hợp đồng</span><strong>${esc(detail.contract_code)}</strong></div>
    <div><span class="text-label-sm text-on-surface-variant block">Phân loại</span><strong>${tm.label}</strong>${noPenaltyBadge}</div>
    <div><span class="text-label-sm text-on-surface-variant block">Ngày báo nghỉ</span><strong>${fmtDate(detail.notice_date)}</strong></div>
    <div><span class="text-label-sm text-on-surface-variant block">Ngày nghỉ chính thức</span><strong>${fmtDate(detail.effective_date)}</strong></div>
    <div class="col-span-2 sm:col-span-4 pt-1 border-t border-surface-variant/40">
      <span class="text-label-sm text-on-surface-variant">Lý do: </span>
      <span class="text-on-surface">${esc(detail.reason)}</span>
    </div>
  `;

  // Handover Gate (Chỉ hiển thị khi có work_handover_id hoặc asset_handover_id)
  const gate = detail.handover_gate || { has_gate: false, gate_passed: true };
  const gateBox = document.getElementById("termHandoverGateBox");
  if (gateBox) {
    if (gate.has_gate) {
      gateBox.classList.remove("hidden");
      const renderGateCard = (title, icon, item, openHash, pdfCategory, extraHtml = "") => {
        if (!item) {
          return `<div class="rounded-lg border border-surface-variant/60 bg-surface-container-lowest p-3 text-xs text-on-surface-variant">${title}: Không áp dụng</div>`;
        }
        const gsm = GATE_STATUS_META[item.status] || { label: item.status || "—", cls: "bg-slate-100 text-slate-700" };
        return `
          <div class="rounded-lg border ${item.approved ? "border-emerald-300 bg-emerald-50/50" : "border-amber-300/80 bg-surface-container-lowest"} p-3 flex flex-col gap-2">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 font-semibold text-sm text-on-surface">
                <span class="material-symbols-outlined text-[18px] ${item.approved ? "text-emerald-600" : "text-primary"}">${icon}</span>
                <span>${title}</span>
              </div>
              <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${gsm.cls}">${gsm.label}</span>
            </div>
            <div class="text-xs text-on-surface-variant space-y-0.5">
              <div>Mã phiếu: <strong class="font-mono text-on-surface">${esc(item.handover_code || `#${item.id}`)}</strong></div>
              ${item.status === "SCHEDULED" && item.scheduled_send_at ? `<div>Hẹn gửi: <strong>${esc(item.scheduled_send_at)}</strong></div>` : ""}
              ${item.approved_at ? `<div class="text-emerald-700">Đã duyệt: ${esc(item.approved_at)}</div>` : ""}
              ${extraHtml}
            </div>
            <div class="flex items-center gap-1.5 pt-1">
              <button type="button" data-gate-navigate="${esc(openHash)}" class="h-7 px-2.5 rounded-md border border-outline-variant hover:bg-surface-container text-xs font-medium inline-flex items-center gap-1">
                <span class="material-symbols-outlined text-[14px]">open_in_new</span>
                <span>Mở phiếu</span>
              </button>
              ${
                item.pdf_file_id
                  ? `<button type="button" data-term-file-download="${pdfCategory}" class="h-7 px-2.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold inline-flex items-center gap-1">
                       <span class="material-symbols-outlined text-[14px]">picture_as_pdf</span>
                       <span>Tải PDF</span>
                     </button>`
                  : ""
              }
            </div>
          </div>`;
      };
      const assetExtra =
        gate.asset && Number(gate.asset.total_deduction_amount || 0) > 0
          ? `<div class="text-rose-700 font-semibold">Khấu trừ tài sản: ${fmtMoney(gate.asset.total_deduction_amount)}</div>`
          : "";
      gateBox.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="font-label-md text-label-md font-bold text-on-surface flex items-center gap-1.5">
            <span class="material-symbols-outlined text-primary text-[18px]">verified_user</span>
            <span>Cổng kiểm tra bàn giao (Handover Gate)</span>
          </h3>
          <span class="px-2.5 py-0.5 rounded-full text-xs font-bold ${gate.gate_passed ? "bg-emerald-600 text-white" : "bg-amber-500 text-white"}">
            ${gate.gate_passed ? "Đạt điều kiện hoàn tất" : "Chưa đủ 2 phiếu APPROVED"}
          </span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          ${renderGateCard(
            "Bàn giao công việc",
            "assignment_turned_in",
            gate.work,
            gate.work ? `#/ban-giao-cong-viec?workHandoverId=${gate.work.id}` : "#/ban-giao-cong-viec",
            "WORK_HANDOVER",
          )}
          ${renderGateCard(
            "Bàn giao tài sản",
            "inventory_2",
            gate.asset,
            gate.asset ? `#/cap-phat-thiet-bi?tab=returns&assetHandoverId=${gate.asset.id}` : "#/cap-phat-thiet-bi?tab=returns",
            "ASSET_HANDOVER",
            assetExtra,
          )}
        </div>
        ${
          gate.override_used
            ? `<div class="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"><strong>Đã hoàn tất theo ngoại lệ HR:</strong> ${esc(gate.override_note || "—")}</div>`
            : ""
        }
      `;
    } else {
      gateBox.classList.add("hidden");
      gateBox.innerHTML = "";
    }
  }

  // Checklist
  const checklist = Array.isArray(detail.handover_checklist) ? detail.handover_checklist : [];
  const prog = detail.handover_progress || {};
  document.getElementById("termChecklistCounter").textContent = `(${prog.required_done || 0}/${prog.required_total || 0} bắt buộc)`;
  document.getElementById("termChecklistHeaderBtns").classList.toggle("hidden", isLocked || !mgr);

  const container = document.getElementById("termChecklistContainer");
  container.innerHTML = checklist
    .map(
      (item, idx) => `
      <div class="flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg bg-surface-container-low/70 border border-surface-variant/60 px-2.5 py-2" data-checklist-idx="${idx}">
        <label class="flex items-center gap-2 flex-1 cursor-pointer min-w-0">
          <input class="w-4 h-4 accent-primary shrink-0 cl-check-done" type="checkbox" ${item.done ? "checked" : ""} ${isLocked || !mgr ? "disabled" : ""} />
          <span class="text-body-sm text-on-surface ${item.done ? "line-through opacity-70" : ""}">${esc(item.item)}</span>
          ${item.required ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">Bắt buộc</span>` : ""}
        </label>
        <input class="h-8 px-2 rounded border border-surface-variant bg-surface-container-lowest text-label-sm text-on-surface w-full sm:w-48 cl-check-note" value="${esc(item.note || "")}" placeholder="Ghi chú..." ${isLocked || !mgr ? "disabled" : ""} />
      </div>`,
    )
    .join("");

  const settleInput = document.getElementById("termDetailSettlementInput");
  const settleNote = document.getElementById("termDetailSettlementNote");
  settleInput.value = String(detail.final_settlement_amount ?? 0);
  settleNote.value = detail.settlement_note || "";
  settleInput.disabled = isLocked || !mgr;
  settleNote.disabled = isLocked || !mgr;

  // Files
  document.getElementById("termDecisionFileName").textContent = detail.decision_file_name || "Chưa tải lên";
  document.getElementById("termLiquidationFileName").textContent = detail.liquidation_file_name || "Chưa tải lên";

  const renderFileBtns = (hasFile, category) => {
    const btns = [];
    if (hasFile) {
      btns.push(`<button class="w-8 h-8 rounded-lg hover:bg-primary/15 text-primary inline-flex items-center justify-center" data-term-file-download="${category}" title="Tải xuống" type="button"><span class="material-symbols-outlined text-[18px]">download</span></button>`);
    }
    if (!isLocked && mgr) {
      btns.push(`<button class="h-8 px-2.5 rounded-lg border border-surface-variant hover:border-primary text-label-sm text-on-surface inline-flex items-center gap-1" data-term-file-upload="${category}" type="button"><span class="material-symbols-outlined text-[16px]">upload_file</span><span>${hasFile ? "Thay" : "Tải lên"}</span></button>`);
    }
    return btns.join("");
  };
  document.getElementById("termDecisionFileActions").innerHTML = renderFileBtns(Boolean(detail.decision_file_id), "TERMINATION_DECISION");
  document.getElementById("termLiquidationFileActions").innerHTML = renderFileBtns(Boolean(detail.liquidation_file_id), "LIQUIDATION_MINUTES");

  // 2 dòng file PDF bàn giao (WORK_HANDOVER & ASSET_HANDOVER)
  const whFileCard = document.getElementById("termWorkHandoverFileCard");
  const ahFileCard = document.getElementById("termAssetHandoverFileCard");
  const whFileId = detail.work_handover_file_id || gate.work?.pdf_file_id || null;
  const ahFileId = detail.asset_handover_file_id || gate.asset?.pdf_file_id || null;
  if (whFileCard) {
    const showWh = Boolean(gate.work || whFileId);
    whFileCard.classList.toggle("hidden", !showWh);
    whFileCard.classList.toggle("flex", showWh);
    document.getElementById("termWorkHandoverFileName").textContent =
      detail.work_handover_file_name || gate.work?.file_name || (whFileId ? "Biên bản bàn giao công việc.pdf" : "Chưa xuất PDF");
    document.getElementById("termWorkHandoverFileActions").innerHTML = whFileId
      ? `<button class="w-8 h-8 rounded-lg hover:bg-primary/15 text-primary inline-flex items-center justify-center" data-term-file-download="WORK_HANDOVER" title="Tải xuống PDF" type="button"><span class="material-symbols-outlined text-[18px]">download</span></button>`
      : "";
  }
  if (ahFileCard) {
    const showAh = Boolean(gate.asset || ahFileId);
    ahFileCard.classList.toggle("hidden", !showAh);
    ahFileCard.classList.toggle("flex", showAh);
    document.getElementById("termAssetHandoverFileName").textContent =
      detail.asset_handover_file_name || gate.asset?.file_name || (ahFileId ? "Biên bản bàn giao tài sản.pdf" : "Chưa xuất PDF");
    document.getElementById("termAssetHandoverFileActions").innerHTML = ahFileId
      ? `<button class="w-8 h-8 rounded-lg hover:bg-primary/15 text-primary inline-flex items-center justify-center" data-term-file-download="ASSET_HANDOVER" title="Tải xuống PDF" type="button"><span class="material-symbols-outlined text-[18px]">download</span></button>`
      : "";
  }

  // Override Gate box (chỉ hiện khi READY_TO_SIGN, có Gate và chưa đạt)
  const overrideBox = document.getElementById("termOverrideGateBox");
  const needsOverride = mgr && detail.status === "READY_TO_SIGN" && gate.has_gate && !gate.gate_passed;
  if (overrideBox) {
    if (needsOverride) {
      overrideBox.classList.remove("hidden");
      overrideBox.innerHTML = `
        <div class="font-semibold text-amber-900 flex items-center gap-1.5">
          <span class="material-symbols-outlined text-[18px] text-amber-600">warning</span>
          <span>Chưa hoàn tất cả 2 phiếu bàn giao (Công việc &amp; Tài sản)</span>
        </div>
        <label class="flex items-center gap-2 cursor-pointer text-xs text-amber-950 font-medium">
          <input id="termOverrideGateCheck" type="checkbox" class="w-4 h-4 accent-amber-600" />
          <span>HR xác nhận hoàn tất ngoại lệ (bỏ qua cổng kiểm tra bàn giao)</span>
        </label>
        <div id="termOverrideNoteWrap" class="hidden">
          <textarea id="termOverrideGateNote" rows="2" placeholder="Nhập lý do bắt buộc khi hoàn tất ngoại lệ..." class="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-on-surface"></textarea>
        </div>
      `;
    } else {
      overrideBox.classList.add("hidden");
      overrideBox.innerHTML = "";
    }
  }

  // Stage action buttons
  const actBtns = [];
  if (mgr && detail.status === "DRAFT") {
    actBtns.push(`<button class="h-9 px-3.5 rounded-lg bg-primary text-on-primary text-label-md font-semibold flex items-center gap-1" data-term-action="submit" type="button"><span class="material-symbols-outlined text-[17px]">send</span><span>Trình duyệt</span></button>`);
  }
  if (dir && detail.status === "PENDING_APPROVAL") {
    actBtns.push(`<button class="h-9 px-3 rounded-lg border border-error/40 text-error hover:bg-error/10 text-label-md flex items-center gap-1" data-term-action="reject" type="button"><span class="material-symbols-outlined text-[17px]">undo</span><span>Trả về nháp</span></button>`);
    actBtns.push(`<button class="h-9 px-3.5 rounded-lg bg-emerald-600 text-white text-label-md font-semibold flex items-center gap-1" data-term-action="approve" type="button"><span class="material-symbols-outlined text-[17px]">check_circle</span><span>Duyệt sang bàn giao</span></button>`);
  }
  if (mgr && detail.status === "HANDOVER_IN_PROGRESS") {
    const disabledAttr = prog.all_required_done ? "" : "disabled title='Cần hoàn tất toàn bộ mục bàn giao bắt buộc'";
    actBtns.push(`<button class="h-9 px-3.5 rounded-lg bg-indigo-600 text-white text-label-md font-semibold flex items-center gap-1 disabled:opacity-40" data-term-action="ready-to-sign" type="button" ${disabledAttr}><span class="material-symbols-outlined text-[17px]">fact_check</span><span>Chốt bàn giao → Sẵn sàng ký</span></button>`);
  }
  if (mgr && detail.status === "READY_TO_SIGN") {
    const canCompleteBase =
      Boolean(detail.liquidation_file_id) &&
      (gate.has_gate ? gate.gate_passed && prog.all_required_done : prog.all_required_done);
    const tip = !detail.liquidation_file_id
      ? "Bắt buộc tải lên file Biên bản thanh lý trước khi hoàn tất"
      : gate.has_gate && !gate.gate_passed
        ? "Chưa hoàn tất 2 phiếu bàn giao (Công việc & Tài sản). Tick xác nhận ngoại lệ và nhập lý do để mở khóa."
        : !prog.all_required_done
          ? "Chưa hoàn tất mục bàn giao bắt buộc"
          : "";
    actBtns.push(`<button id="btnTermCompleteFinal" class="h-9 px-3.5 rounded-lg bg-emerald-600 text-white text-label-md font-semibold flex items-center gap-1 disabled:opacity-40" data-term-action="complete" type="button" ${canCompleteBase ? "" : `disabled title="${esc(tip)}"`}><span class="material-symbols-outlined text-[17px]">verified</span><span>Hoàn tất thanh lý</span></button>`);
  }
  if (mgr && !isLocked) {
    actBtns.unshift(`<button class="h-9 px-3 rounded-lg border border-surface-variant text-on-surface-variant hover:text-error hover:border-error/40 text-label-md flex items-center gap-1 mr-auto" data-term-action="cancel" type="button"><span class="material-symbols-outlined text-[17px]">cancel</span><span>Hủy phiếu</span></button>`);
  }
  document.getElementById("termDetailActions").innerHTML = actBtns.join("");

  // Logs
  const logs = detail.logs || [];
  document.getElementById("termDetailLogs").innerHTML = logs.length
    ? logs
        .map(
          (l) => `<div class="flex items-center justify-between gap-2 py-1 border-b border-surface-variant/30 last:border-0">
            <span><strong>${esc(l.actor_name || "Hệ thống")}</strong> · ${esc(l.note || l.action)}</span>
            <span class="text-label-sm text-on-surface-variant whitespace-nowrap">${l.created_at ? new Date(String(l.created_at).replace(" ", "T")).toLocaleString("vi-VN") : ""}</span>
          </div>`,
        )
        .join("")
    : `<span class="text-on-surface-variant">Chưa có nhật ký.</span>`;

  openModal("modalTerminationDetail");
};

const collectChecklistFromDom = () => {
  const base = state.currentTermDetail?.handover_checklist || [];
  const rows = document.querySelectorAll("#termChecklistContainer [data-checklist-idx]");
  return Array.from(rows).map((el, i) => ({
    item: base[i]?.item || "",
    required: Boolean(base[i]?.required),
    done: Boolean(el.querySelector(".cl-check-done")?.checked),
    note: el.querySelector(".cl-check-note")?.value?.trim() || "",
  }));
};

const downloadAuthedFile = async (url, fallbackName) => {
  const res = await api.get(url, { responseType: "blob" });
  const blobUrl = URL.createObjectURL(res.data);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = fallbackName || "document";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
};

const switchTab = async (tab) => {
  state.tab = tab === "terminations" ? "terminations" : "appendices";
  const isApp = state.tab === "appendices";

  document.getElementById("panelAppendices")?.classList.toggle("hidden", !isApp);
  document.getElementById("panelAppendices")?.classList.toggle("flex", isApp);
  document.getElementById("panelTerminations")?.classList.toggle("hidden", isApp);
  document.getElementById("panelTerminations")?.classList.toggle("flex", !isApp);

  const btnA = document.getElementById("btnTabAppendices");
  const btnT = document.getElementById("btnTabTerminations");
  if (!btnA || !btnT) return;
  const activeCls = "bg-primary text-on-primary shadow-xs font-semibold";
  const idleCls = "text-on-surface-variant hover:text-on-surface";
  btnA.className = `h-8 px-3 rounded-md font-label-md text-label-md flex items-center gap-1.5 transition-all ${isApp ? activeCls : idleCls}`;
  btnT.className = `h-8 px-3 rounded-md font-label-md text-label-md flex items-center gap-1.5 transition-all ${!isApp ? activeCls : idleCls}`;

  const createLabel = document.getElementById("btnClCreateLabel");
  if (createLabel) createLabel.textContent = isApp ? "Tạo phụ lục" : "Tạo thanh lý";
  const breadcrumb = document.getElementById("clBreadcrumb");
  if (breadcrumb) breadcrumb.textContent = isApp ? "Phụ lục hợp đồng" : "Thanh lý hợp đồng";
  const title = document.getElementById("clTitle");
  if (title) title.textContent = isApp ? "Phụ lục hợp đồng" : "Thanh lý hợp đồng";
  const titleIcon = document.getElementById("clTitleIcon");
  if (titleIcon) titleIcon.textContent = isApp ? "post_add" : "contract_delete";

  if (isApp) await loadAppendices();
  else await loadTerminations();
};

const bindEvents = () => {
  document.getElementById("btnTabAppendices")?.addEventListener("click", () => {
    if (!window.location.hash.startsWith("#/phu-luc-hop-dong")) {
      window.location.hash = "#/phu-luc-hop-dong";
    } else {
      switchTab("appendices");
    }
  });
  document.getElementById("btnTabTerminations")?.addEventListener("click", () => {
    if (!window.location.hash.startsWith("#/cham-dut-hop-dong")) {
      window.location.hash = "#/cham-dut-hop-dong";
    } else {
      switchTab("terminations");
    }
  });

  document.getElementById("btnClRefresh")?.addEventListener("click", () => {
    if (state.tab === "appendices") loadAppendices();
    else loadTerminations();
  });

  document.getElementById("btnClCreate")?.addEventListener("click", () => {
    if (state.tab === "appendices") openAppendixModal(null);
    else openTerminationCreateModal(null);
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  // Filters
  const debounce = (fn) => () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(fn, 250);
  };
  document.getElementById("appSearch")?.addEventListener("input", debounce(loadAppendices));
  document.getElementById("appTypeFilter")?.addEventListener("change", loadAppendices);
  document.getElementById("appStatusFilter")?.addEventListener("change", loadAppendices);

  document.getElementById("termSearch")?.addEventListener("input", debounce(loadTerminations));
  document.getElementById("termTypeFilter")?.addEventListener("change", loadTerminations);
  document.getElementById("termStatusFilter")?.addEventListener("change", loadTerminations);

  // Appendix modal fields
  document.getElementById("appType")?.addEventListener("change", syncAppendixTypeFields);
  document.getElementById("appContractId")?.addEventListener("change", (e) => {
    renderContractSnapshot(e.target.value);
  });

  // Appendix form submit
  document.getElementById("appendixForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("appFormError");
    errBox.classList.add("hidden");
    const editId = document.getElementById("appFormId").value;
    const type = document.getElementById("appType").value;
    const newValues = {};
    if (type === "SALARY_CHANGE") {
      newValues.signed_salary = Number(document.getElementById("appNewSalary").value);
    } else if (type === "POSITION_CHANGE") {
      newValues.position_id = Number(document.getElementById("appNewPosition").value);
    } else if (type === "DEPARTMENT_CHANGE") {
      newValues.department_id = Number(document.getElementById("appNewDepartment").value);
    } else {
      newValues.summary = document.getElementById("appNewOther").value.trim();
    }

    const payload = {
      contract_id: Number(document.getElementById("appContractId").value),
      appendix_type: type,
      effective_date: document.getElementById("appEffectiveDate").value,
      reason: document.getElementById("appReason").value.trim(),
      new_values: newValues,
    };

    try {
      if (editId) {
        await api.put(`/contract-appendices/${editId}`, payload);
        showNotice("Đã cập nhật phụ lục hợp đồng.", "success");
      } else {
        await api.post("/contract-appendices", payload);
        showNotice("Đã tạo phụ lục hợp đồng ở trạng thái Nháp.", "success");
      }
      closeModal("modalAppendixForm");
      await loadAppendices();
    } catch (error) {
      errBox.textContent = error?.response?.data?.message || "Không thể lưu phụ lục";
      errBox.classList.remove("hidden");
    }
  });

  // Appendix table actions
  document.getElementById("appTableBody")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-app-action]");
    if (!btn) return;
    const action = btn.dataset.appAction;
    const id = Number(btn.dataset.id);
    const row = state.appendices.find((r) => Number(r.id) === id);
    if (!row) return;

    try {
      if (action === "edit") {
        openAppendixModal(row);
        return;
      }
      if (action === "upload") {
        state.uploadContext = { kind: "appendix", id };
        const input = document.getElementById("clHiddenFileInput");
        input.value = "";
        input.click();
        return;
      }
      if (action === "download") {
        await downloadAuthedFile(`/contract-appendices/${id}/file`, row.file_name);
        return;
      }
      if (action === "submit") {
        await api.post(`/contract-appendices/${id}/submit`);
        showNotice("Đã trình duyệt phụ lục.", "success");
      } else if (action === "approve") {
        await api.post(`/contract-appendices/${id}/approve`);
        showNotice("Đã phê duyệt phụ lục.", "success");
      } else if (action === "reject") {
        const reason = window.prompt("Nhập lý do từ chối phụ lục:");
        if (!reason || !reason.trim()) return;
        await api.post(`/contract-appendices/${id}/reject`, { reject_reason: reason.trim() });
        showNotice("Đã từ chối phụ lục và trả về nháp.", "info");
      } else if (action === "sign") {
        const res = await api.post(`/contract-appendices/${id}/sign`);
        const auto = res.data?.data?.auto_activated;
        showNotice(
          auto
            ? "Đã ký và tự động kích hoạt hiệu lực phụ lục (đồng bộ hồ sơ nhân sự)."
            : "Đã ký phụ lục. Phụ lục sẽ kích hoạt khi đến ngày hiệu lực.",
          "success",
        );
      } else if (action === "activate") {
        await api.post(`/contract-appendices/${id}/activate`);
        showNotice("Đã kích hoạt phụ lục và cập nhật hồ sơ nhân sự.", "success");
      } else if (action === "cancel") {
        if (!window.confirm(`Hủy phụ lục ${row.appendix_code}?`)) return;
        await api.post(`/contract-appendices/${id}/cancel`);
        showNotice("Đã hủy phụ lục.", "info");
      }
      await loadAppendices();
    } catch (error) {
      showNotice(error?.response?.data?.message || "Thao tác thất bại", "error");
    }
  });

  // Termination create modal
  document.getElementById("termContractId")?.addEventListener("change", (e) => {
    checkConflictForTermination(e.target.value);
  });

  document.getElementById("terminationCreateForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("termFormError");
    errBox.classList.add("hidden");

    const payload = {
      contract_id: Number(document.getElementById("termContractId").value),
      termination_type: document.getElementById("termType").value,
      notice_date: document.getElementById("termNoticeDate").value || null,
      effective_date: document.getElementById("termEffectiveDate").value,
      reason: document.getElementById("termReason").value.trim(),
      final_settlement_amount: Number(document.getElementById("termSettlementAmount").value || 0),
      cancel_conflicting_renewal: Boolean(document.getElementById("termCancelConflictCheck")?.checked),
    };

    try {
      const res = await api.post("/contract-terminations", payload);
      closeModal("modalTerminationCreate");
      showNotice("Đã tạo phiếu thanh lý hợp đồng.", "success");
      await loadTerminations();
      if (res.data?.data) renderTerminationDetailModal(res.data.data);
    } catch (error) {
      const data = error?.response?.data;
      if (data?.code === "RENEWAL_CONFLICT" && data.renewals?.length) {
        const box = document.getElementById("termRenewalConflictBox");
        document.getElementById("termRenewalConflictText").textContent = data.message;
        box.classList.remove("hidden");
      }
      errBox.textContent = data?.message || "Không thể tạo phiếu thanh lý";
      errBox.classList.remove("hidden");
    }
  });

  // Open termination detail
  document.getElementById("termTableBody")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-term-open]");
    if (!btn) return;
    try {
      const res = await api.get(`/contract-terminations/${btn.dataset.termOpen}`);
      renderTerminationDetailModal(res.data.data);
    } catch (error) {
      showNotice(error?.response?.data?.message || "Không thể mở chi tiết thanh lý", "error");
    }
  });

  // Add checklist item
  document.getElementById("btnAddChecklistItem")?.addEventListener("click", () => {
    const label = window.prompt("Nhập tên đầu mục bàn giao mới:");
    if (!label || !label.trim() || !state.currentTermDetail) return;
    const required = window.confirm("Đầu mục này có bắt buộc hoàn tất trước khi thanh lý không?");
    const currentList = collectChecklistFromDom();
    currentList.push({ item: label.trim(), required, done: false, note: "" });
    state.currentTermDetail.handover_checklist = currentList;
    renderTerminationDetailModal(state.currentTermDetail);
  });

  // Save checklist & settlement
  document.getElementById("btnSaveChecklist")?.addEventListener("click", async () => {
    if (!state.currentTermDetail) return;
    try {
      const checklist = collectChecklistFromDom();
      const res = await api.put(`/contract-terminations/${state.currentTermDetail.id}`, {
        handover_checklist: checklist,
        final_settlement_amount: Number(document.getElementById("termDetailSettlementInput").value || 0),
        settlement_note: document.getElementById("termDetailSettlementNote").value.trim(),
      });
      renderTerminationDetailModal(res.data.data);
      await loadTerminations();
      showNotice("Đã lưu checklist bàn giao & thông tin tất toán.", "success");
    } catch (error) {
      showNotice(error?.response?.data?.message || "Không thể lưu bàn giao", "error");
    }
  });

  // Override Gate live toggle inside modalTerminationDetail
  const syncOverrideCompleteBtn = () => {
    const detail = state.currentTermDetail;
    const btn = document.getElementById("btnTermCompleteFinal");
    const check = document.getElementById("termOverrideGateCheck");
    const noteWrap = document.getElementById("termOverrideNoteWrap");
    const noteEl = document.getElementById("termOverrideGateNote");
    if (!detail || !btn || !check) return;
    if (noteWrap) noteWrap.classList.toggle("hidden", !check.checked);
    const hasLiqFile = Boolean(detail.liquidation_file_id);
    const noteOk = Boolean(noteEl?.value?.trim());
    btn.disabled = !(hasLiqFile && check.checked && noteOk);
  };
  document.getElementById("modalTerminationDetail")?.addEventListener("change", (e) => {
    if (e.target?.id === "termOverrideGateCheck") syncOverrideCompleteBtn();
  });
  document.getElementById("modalTerminationDetail")?.addEventListener("input", (e) => {
    if (e.target?.id === "termOverrideGateNote") syncOverrideCompleteBtn();
  });

  // Termination detail files & stage actions
  document.getElementById("modalTerminationDetail")?.addEventListener("click", async (e) => {
    const navBtn = e.target.closest("[data-gate-navigate]");
    if (navBtn) {
      closeModal("modalTerminationDetail");
      window.location.hash = navBtn.dataset.gateNavigate;
      return;
    }
    const upBtn = e.target.closest("[data-term-file-upload]");
    if (upBtn && state.currentTermDetail) {
      state.uploadContext = {
        kind: "termination",
        id: state.currentTermDetail.id,
        category: upBtn.dataset.termFileUpload,
      };
      const input = document.getElementById("clHiddenFileInput");
      input.value = "";
      input.click();
      return;
    }
    const dlBtn = e.target.closest("[data-term-file-download]");
    if (dlBtn && state.currentTermDetail) {
      const cat = dlBtn.dataset.termFileDownload;
      const fname =
        cat === "TERMINATION_DECISION"
          ? state.currentTermDetail.decision_file_name
          : cat === "WORK_HANDOVER"
            ? state.currentTermDetail.work_handover_file_name || "bien-ban-ban-giao-cong-viec.pdf"
            : cat === "ASSET_HANDOVER"
              ? state.currentTermDetail.asset_handover_file_name || "bien-ban-ban-giao-tai-san.pdf"
              : state.currentTermDetail.liquidation_file_name;
      try {
        await downloadAuthedFile(`/contract-terminations/${state.currentTermDetail.id}/files/${cat}`, fname);
      } catch (error) {
        showNotice(error?.response?.data?.message || "Không thể tải file", "error");
      }
      return;
    }

    const actBtn = e.target.closest("[data-term-action]");
    if (!actBtn || !state.currentTermDetail) return;
    const action = actBtn.dataset.termAction;
    const id = state.currentTermDetail.id;

    try {
      let res;
      if (action === "submit") {
        res = await api.post(`/contract-terminations/${id}/submit`);
        showNotice("Đã trình duyệt phiếu thanh lý.", "success");
      } else if (action === "approve") {
        res = await api.post(`/contract-terminations/${id}/approve`);
        showNotice("Đã phê duyệt, chuyển sang bước bàn giao.", "success");
      } else if (action === "reject") {
        const reason = window.prompt("Nhập lý do trả về nháp:");
        if (!reason || !reason.trim()) return;
        res = await api.post(`/contract-terminations/${id}/reject`, { reason: reason.trim() });
        showNotice("Đã trả phiếu về nháp.", "info");
      } else if (action === "ready-to-sign") {
        const checklist = collectChecklistFromDom();
        res = await api.post(`/contract-terminations/${id}/ready-to-sign`, {
          handover_checklist: checklist,
          final_settlement_amount: Number(document.getElementById("termDetailSettlementInput").value || 0),
        });
        showNotice("Đã chốt bàn giao, sẵn sàng ký biên bản thanh lý.", "success");
      } else if (action === "complete") {
        const overrideCheck = document.getElementById("termOverrideGateCheck");
        const overrideNote = document.getElementById("termOverrideGateNote")?.value?.trim() || "";
        const isOverride = Boolean(overrideCheck?.checked);
        if (isOverride && !overrideNote) {
          showNotice("Vui lòng nhập lý do bắt buộc khi xác nhận hoàn tất ngoại lệ.", "error");
          return;
        }
        const ok = window.confirm(
          `Xác nhận HOÀN TẤT THANH LÝ${isOverride ? " (NGOẠI LỆ BỎ QUA CỔNG BÀN GIAO)" : ""}?\nHệ thống sẽ tự động:\n1. Khóa hợp đồng (TERMINATED)\n2. Chuyển nhân viên sang trạng thái nghỉ việc (RESIGNED)\n3. Khóa tài khoản đăng nhập (users.is_active = 0)`,
        );
        if (!ok) return;
        res = await api.post(
          `/contract-terminations/${id}/complete`,
          isOverride
            ? { override_handover_gate: true, override_gate_note: overrideNote }
            : {},
        );
        showNotice("Đã hoàn tất thanh lý hợp đồng và đồng bộ khóa hồ sơ/tài khoản.", "success");
      } else if (action === "cancel") {
        const reason = window.prompt("Lý do hủy phiếu thanh lý (rút đơn):");
        if (reason === null) return;
        res = await api.post(`/contract-terminations/${id}/cancel`, { cancel_reason: reason.trim() });
        showNotice("Đã hủy phiếu thanh lý.", "info");
      }
      if (res?.data?.data) renderTerminationDetailModal(res.data.data);
      await loadTerminations();
    } catch (error) {
      showNotice(error?.response?.data?.message || "Không thể thực hiện thao tác", "error");
    }
  });

  // Hidden file input upload handler
  document.getElementById("clHiddenFileInput")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file || !state.uploadContext) return;
    const ctx = state.uploadContext;
    const fd = new FormData();
    fd.append("file", file);

    try {
      if (ctx.kind === "appendix") {
        await api.post(`/contract-appendices/${ctx.id}/file`, fd);
        showNotice("Đã tải lên file phụ lục hợp đồng.", "success");
        await loadAppendices();
      } else if (ctx.kind === "termination") {
        fd.append("file_category", ctx.category);
        const res = await api.post(`/contract-terminations/${ctx.id}/files`, fd);
        showNotice("Đã tải lên tài liệu thanh lý.", "success");
        if (res.data?.data) renderTerminationDetailModal(res.data.data);
        await loadTerminations();
      }
    } catch (error) {
      showNotice(error?.response?.data?.message || "Tải file thất bại", "error");
    } finally {
      state.uploadContext = null;
    }
  });
};

const ensureViewMounted = () => {
  const main = document.querySelector("main");
  const doc = new DOMParser().parseFromString(lifecycleHtml, "text/html");
  const view = doc.querySelector("main > div");
  if (!main || !view) return;

  main.innerHTML = "";
  [
    "clHiddenFileInput",
    "modalAppendixForm",
    "modalTerminationCreate",
    "modalTerminationDetail",
  ].forEach((id) => document.getElementById(id)?.remove());

  main.appendChild(document.importNode(view, true));
  [
    "clHiddenFileInput",
    "modalAppendixForm",
    "modalTerminationCreate",
    "modalTerminationDetail",
  ].forEach((id) => {
    const node = doc.getElementById(id);
    if (node) document.body.appendChild(document.importNode(node, true));
  });
};

export async function initContractLifecycle(user, initialTab = "appendices") {
  const activeUser = user || getCurrentUser();
  if (!activeUser) {
    logout();
    return;
  }
  state.user = activeUser;

  ensureViewMounted();
  if (!window.__HRM_SPA__) setupShell(activeUser);

  const btnCreate = document.getElementById("btnClCreate");
  if (btnCreate && !canManage(activeUser)) btnCreate.classList.add("hidden");

  bindEvents();
  const resolvedTab = window.location.hash.startsWith("#/cham-dut-hop-dong")
    ? "terminations"
    : initialTab;
  await loadReferenceData();
  await switchTab(resolvedTab);

  // Handle query params from contracts.js (e.g. #/cham-dut-hop-dong?contract_id=12&create=1)
  const params = parseHashParams();
  const contractId = params.get("contract_id");
  const shouldCreate = params.get("create") === "1";
  if (shouldCreate && canManage(activeUser)) {
    if (state.tab === "terminations") {
      await openTerminationCreateModal(contractId);
    } else {
      openAppendixModal(null, contractId);
    }
  }
}
