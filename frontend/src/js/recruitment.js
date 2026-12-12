import recruitmentHtml from "../pages/recruitment.html?raw";
import api from "../services/api.js";
import { getCurrentUser, logout } from "../services/auth.service.js";
import { setupShell } from "./home.js";

const SAVED_BULK_STORAGE_KEY = "hrm_rec_saved_bulk_invite_ids";
const EXCLUDED_BULK_STORAGE_KEY = "hrm_rec_excluded_bulk_invite_ids";

const loadIdSetFromStorage = (storageKey) => {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0));
  } catch {
    return new Set();
  }
};

const persistIdSetToStorage = (storageKey, idSet) => {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify([...idSet]));
  } catch {
    // Ignore storage quota/privacy errors
  }
};

const state = {
  user: null,
  activeTab: "jobs",
  departments: [],
  jobPosts: [],
  candidates: [],
  offers: [],
  shortlisted: [],
  selectedCvFiles: [],
  isBatchUploading: false,
  isAutoParsingQueue: false,
  selectedCandidateIds: new Set(),
  isBatchEvaluating: false,
  savedBulkCandidateIds: loadIdSetFromStorage(SAVED_BULK_STORAGE_KEY),
  excludedBulkCandidateIds: loadIdSetFromStorage(EXCLUDED_BULK_STORAGE_KEY),
  bulkInviteSelectedIds: new Set(),
  isBulkInviting: false,
  cccdFiles: { front: null, back: null },
  cccdPreviewUrls: { front: null, back: null },
};

const JOB_STATUS_META = {
  draft: { label: "Bản nháp", cls: "bg-slate-100 text-slate-700" },
  open: { label: "Đang mở", cls: "bg-emerald-100 text-emerald-700" },
  closed: { label: "Đã đóng", cls: "bg-rose-100 text-rose-700" },
};

const CANDIDATE_STATUS_META = {
  new: { label: "Mới nộp", step: "Bước 1/5 · Chờ chấm AI", cls: "bg-slate-100 text-slate-700" },
  screening: { label: "Đang sàng lọc", step: "Bước 2/5 · Đã chấm AI", cls: "bg-blue-100 text-blue-700" },
  interviewing: { label: "Phỏng vấn", step: "Bước 3/5 · Đang phỏng vấn", cls: "bg-amber-100 text-amber-800" },
  offered: { label: "Đã Offer", step: "Bước 4/5 · Theo dõi ở tab Offer", cls: "bg-indigo-100 text-indigo-700" },
  hired: { label: "Đã tạo HĐ", step: "Bước 5/5 · Hoàn tất", cls: "bg-emerald-100 text-emerald-700" },
  rejected: { label: "Từ chối", step: "Đã kết thúc", cls: "bg-rose-100 text-rose-700" },
  cancelled: { label: "Đã hủy", step: "Đã kết thúc", cls: "bg-neutral-200 text-neutral-700" },
};

const OFFER_STATUS_META = {
  pending: { label: "Chờ xác nhận", cls: "bg-amber-100 text-amber-800" },
  accepted: { label: "Đã đồng ý", cls: "bg-emerald-100 text-emerald-700" },
  rejected: { label: "Từ chối", cls: "bg-rose-100 text-rose-700" },
  cancelled: { label: "Đã hủy", cls: "bg-neutral-200 text-neutral-700" },
};

const CONTRACT_TYPE_LABELS = {
  INTERNSHIP: "HĐ Thực tập",
  PROBATION: "HĐ Thử việc",
  FIXED_TERM: "HĐ XĐTH",
  FIXED_TERM_1Y: "HĐ XĐTH 12 tháng",
  FIXED_TERM_2Y: "HĐ XĐTH 24 tháng",
  FIXED_TERM_3Y: "HĐ XĐTH 36 tháng",
  INDEFINITE: "HĐ Không xác định thời hạn",
};

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const formatMoney = (val) => {
  if (val === null || val === undefined || val === "") return "—";
  const num = Number(val);
  if (!Number.isFinite(num)) return "—";
  return `${num.toLocaleString("vi-VN")} đ`;
};

const formatDate = (val) => {
  if (!val) return "—";
  const [y, m, d] = String(val).slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : esc(val);
};

const formatDateTime = (val) => {
  if (!val) return "—";
  const str = String(val).trim();
  const [datePart, timePart] = str.split(/[ T]/);
  const formattedDate = formatDate(datePart);
  const hhmm = timePart ? timePart.slice(0, 5) : "";
  return hhmm ? `${hhmm} · ${formattedDate}` : formattedDate;
};

const formatFileSize = (bytes) => {
  const num = Number(bytes || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
};

const showToast = (message, isError = false) => {
  document.getElementById("recToast")?.remove();
  const el = document.createElement("div");
  el.id = "recToast";
  el.className = `fixed bottom-5 right-5 z-[250] max-w-md px-4 py-3 rounded-xl shadow-xl text-sm font-medium text-white ${
    isError ? "bg-rose-600" : "bg-slate-900"
  }`;
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4200);
};

const openModal = (id) => {
  const m = document.getElementById(id);
  if (!m) return;
  m.classList.remove("hidden");
  m.classList.add("flex");
};

const closeModal = (id) => {
  const m = document.getElementById(id);
  if (!m) return;
  m.classList.add("hidden");
  m.classList.remove("flex");
  if (id === "modal-rec-candidate-detail" && state._cvPreviewUrl) {
    URL.revokeObjectURL(state._cvPreviewUrl);
    state._cvPreviewUrl = null;
  }
};

const ensureViewMounted = () => {
  if (!window.__HRM_SPA__) return;
  const main = document.querySelector("main");
  if (!main) return;

  const doc = new DOMParser().parseFromString(recruitmentHtml, "text/html");
  const view = doc.querySelector("main > div");
  if (!view) return;

  main.innerHTML = "";
  const modalIds = [
    "modal-rec-job",
    "modal-rec-cv",
    "modal-rec-candidate-detail",
    "modal-rec-offer",
    "modal-rec-interview",
    "modal-rec-bulk-interview",
  ];
  modalIds.forEach((id) => document.getElementById(id)?.remove());
  main.appendChild(document.importNode(view, true));
  modalIds.forEach((id) => {
    const modal = doc.getElementById(id);
    if (modal) document.body.appendChild(document.importNode(modal, true));
  });
};

const scoreBadgeClass = (score) => {
  if (score === null || score === undefined) return "bg-slate-100 text-slate-600";
  if (score >= 80) return "bg-emerald-100 text-emerald-800";
  if (score >= 60) return "bg-amber-100 text-amber-800";
  return "bg-rose-100 text-rose-700";
};

const updateKpis = () => {
  const openJobs = state.jobPosts.filter((j) => j.status === "open").length;
  const waiting = state.offers.filter(
    (o) => o.offer_status === "accepted" && o.contract_status === "waiting",
  ).length;
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  set("recKpiOpenJobs", openJobs);
  set("recKpiCandidates", state.candidates.length);
  set("recKpiOffers", state.offers.length);
  set("recKpiWaitingContract", waiting);
  set("recTabWaitingBadge", waiting);
};

// ==========================================
// DATA LOADERS (REAL API ONLY)
// ==========================================

const renderDepartmentSelectOptions = () => {
  const select = document.getElementById("recJobDepartmentSelect");
  if (!select) return;
  const current = select.value;
  select.innerHTML =
    `<option value="">-- Chọn phòng ban --</option>` +
    state.departments
      .map((d) => {
        const name = d.name || d.department_name || "";
        return `<option value="${Number(d.id)}" data-name="${esc(name)}">${esc(name)}</option>`;
      })
      .join("");
  if (current) select.value = current;
};

const loadDepartments = async () => {
  try {
    const res = await api.get("/api/recruitment/departments");
    const list = res.data?.data || [];
    state.departments = Array.isArray(list) ? list : [];
  } catch {
    try {
      const fallback = await api.get("/organization");
      const list = fallback.data?.departments || fallback.data?.data?.departments || [];
      state.departments = Array.isArray(list) ? list : [];
    } catch {
      state.departments = [];
    }
  }
  renderDepartmentSelectOptions();
};

const loadJobPosts = async () => {
  const search = document.getElementById("recJobSearch")?.value?.trim() || "";
  const status = document.getElementById("recJobStatusFilter")?.value || "";
  const container = document.getElementById("recJobsContainer");
  if (container) {
    container.innerHTML = `<div class="py-10 text-center text-sm text-on-surface-variant">Đang tải danh sách tin tuyển dụng...</div>`;
  }
  try {
    const res = await api.get("/api/recruitment/job-posts", {
      params: { ...(search ? { search } : {}), ...(status ? { status } : {}) },
    });
    state.jobPosts = Array.isArray(res.data?.data) ? res.data.data : [];
  } catch (err) {
    state.jobPosts = [];
    showToast(err?.response?.data?.message || "Không thể tải tin tuyển dụng.", true);
  }
  populateJobPostSelects();
  renderJobPosts();
  updateKpis();
};

const populateJobPostSelects = () => {
  const filterSel = document.getElementById("recCandJobFilter");
  const cvSel = document.getElementById("recCvJobPost");
  if (filterSel) {
    const current = filterSel.value;
    filterSel.innerHTML =
      `<option value="">Tất cả tin tuyển dụng</option>` +
      state.jobPosts
        .map((j) => `<option value="${j.id}">${esc(j.title)} (${esc(j.department)})</option>`)
        .join("");
    filterSel.value = current;
  }
  if (cvSel) {
    const current = cvSel.value;
    const openJobs = state.jobPosts.filter((j) => j.status === "open");
    cvSel.innerHTML = openJobs.length
      ? `<option value="">-- Chọn tin đang mở tuyển --</option>` +
        openJobs
          .map((j) => `<option value="${j.id}">${esc(j.title)} — ${esc(j.department)}</option>`)
          .join("")
      : `<option value="">-- Chưa có tin tuyển dụng nào đang mở --</option>`;
    if (openJobs.some((j) => String(j.id) === String(current))) {
      cvSel.value = current;
    }
  }
};

const loadCandidates = async () => {
  const search = document.getElementById("recCandSearch")?.value?.trim() || "";
  const job_post_id = document.getElementById("recCandJobFilter")?.value || "";
  const status = document.getElementById("recCandStatusFilter")?.value || "";
  const container = document.getElementById("recCandidatesContainer");
  if (container) {
    container.innerHTML = `<div class="py-10 text-center text-sm text-on-surface-variant">Đang tải danh sách ứng viên...</div>`;
  }
  try {
    const res = await api.get("/api/recruitment/candidates", {
      params: {
        ...(search ? { search } : {}),
        ...(job_post_id ? { job_post_id } : {}),
        ...(status ? { status } : {}),
      },
    });
    state.candidates = Array.isArray(res.data?.data) ? res.data.data : [];
  } catch (err) {
    state.candidates = [];
    showToast(err?.response?.data?.message || "Không thể tải danh sách ứng viên.", true);
  }
  renderCandidates();
  updateBatchEvalButtons();
  updateKpis();
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isValidEmail = (email) => EMAIL_REGEX.test(String(email || "").trim());

const isEligibleForAiEval = (c) => c && (c.status === "new" || c.status === "screening");

const getEligibleAiCandidates = () => state.candidates.filter(isEligibleForAiEval);

const isAutoOver80Candidate = (c) =>
  Boolean(
    c &&
      c.status === "screening" &&
      c.ai_score !== null &&
      c.ai_score !== undefined &&
      Number(c.ai_score) > 80,
  );

const isCandidateInBulkEmailQueue = (c) => {
  if (!c || c.status !== "screening") return false;
  if (isAutoOver80Candidate(c)) {
    return !state.excludedBulkCandidateIds.has(c.id);
  }
  return state.savedBulkCandidateIds.has(c.id);
};

const getBulkInviteQueueCandidates = () => state.candidates.filter(isCandidateInBulkEmailQueue);

const cleanupBulkQueueIds = (ids = []) => {
  let savedChanged = false;
  let excludedChanged = false;
  ids.forEach((rawId) => {
    const id = Number(rawId);
    if (state.savedBulkCandidateIds.delete(id)) savedChanged = true;
    if (state.excludedBulkCandidateIds.delete(id)) excludedChanged = true;
  });
  if (savedChanged) persistIdSetToStorage(SAVED_BULK_STORAGE_KEY, state.savedBulkCandidateIds);
  if (excludedChanged) persistIdSetToStorage(EXCLUDED_BULK_STORAGE_KEY, state.excludedBulkCandidateIds);
};

const toggleCandidateInBulkEmailQueue = (candidate) => {
  if (!candidate || candidate.status !== "screening") return false;
  const id = Number(candidate.id);
  const currentlyInQueue = isCandidateInBulkEmailQueue(candidate);
  const isOver80 = isAutoOver80Candidate(candidate);

  if (currentlyInQueue) {
    if (isOver80) {
      state.excludedBulkCandidateIds.add(id);
    }
    state.savedBulkCandidateIds.delete(id);
  } else {
    if (isOver80) {
      state.excludedBulkCandidateIds.delete(id);
    } else {
      state.savedBulkCandidateIds.add(id);
    }
  }

  persistIdSetToStorage(SAVED_BULK_STORAGE_KEY, state.savedBulkCandidateIds);
  persistIdSetToStorage(EXCLUDED_BULK_STORAGE_KEY, state.excludedBulkCandidateIds);
  renderCandidates();
  updateBatchEvalButtons();
  return !currentlyInQueue;
};

const getUnscoredCandidates = () =>
  state.candidates.filter(
    (c) => c.status === "new" || (c.status === "screening" && (c.ai_score === null || c.ai_score === undefined)),
  );

const updateBatchEvalButtons = () => {
  const eligible = getEligibleAiCandidates();
  const eligibleIdSet = new Set(eligible.map((c) => c.id));
  for (const id of [...state.selectedCandidateIds]) {
    if (!eligibleIdSet.has(id)) state.selectedCandidateIds.delete(id);
  }

  const selectedCount = state.selectedCandidateIds.size;
  const unscoredCount = getUnscoredCandidates().length;
  const eligibleCount = eligible.length;

  const bulkQueue = getBulkInviteQueueCandidates();
  const bulkValidCount = bulkQueue.filter((c) => isValidEmail(c.email)).length;
  const bulkBtn = document.getElementById("btnRecBulkInviteOver80");
  const bulkLabel = document.getElementById("recBulkInviteOver80Label");
  if (bulkBtn && bulkLabel) {
    bulkLabel.textContent = `Gửi email hàng loạt (${bulkValidCount})`;
    bulkBtn.disabled = state.isBulkInviting;
    bulkBtn.classList.toggle("opacity-60", bulkQueue.length === 0);
  }

  const selBtn = document.getElementById("btnRecEvalSelectedAi");
  const selLabel = document.getElementById("recEvalSelectedAiLabel");
  if (selBtn && selLabel) {
    selLabel.textContent = `Chấm lại đã chọn (${selectedCount})`;
    selBtn.classList.toggle("hidden", selectedCount === 0);
    selBtn.disabled = state.isBatchEvaluating;
  }

  const unsBtn = document.getElementById("btnRecBatchEvalAi");
  const unsLabel = document.getElementById("recBatchEvalAiLabel");
  if (unsBtn && unsLabel) {
    unsLabel.textContent = `Chấm chưa chấm (${unscoredCount})`;
    unsBtn.classList.toggle("hidden", unscoredCount === 0);
    unsBtn.disabled = state.isBatchEvaluating;
  }

  const allBtn = document.getElementById("btnRecReEvalAllAi");
  const allLabel = document.getElementById("recReEvalAllAiLabel");
  if (allBtn && allLabel) {
    allLabel.textContent = `Chấm lại toàn bộ (${eligibleCount})`;
    allBtn.classList.toggle("hidden", eligibleCount === 0);
    allBtn.disabled = state.isBatchEvaluating;
  }

  const selectAllEl = document.getElementById("recCandSelectAll");
  if (selectAllEl) {
    selectAllEl.checked = eligibleCount > 0 && selectedCount === eligibleCount;
    selectAllEl.indeterminate = selectedCount > 0 && selectedCount < eligibleCount;
  }
};

const loadOffers = async () => {
  const search = document.getElementById("recOfferSearch")?.value?.trim() || "";
  const offer_status = document.getElementById("recOfferStatusFilter")?.value || "";
  const container = document.getElementById("recOffersContainer");
  if (container) {
    container.innerHTML = `<div class="py-10 text-center text-sm text-on-surface-variant">Đang tải danh sách Offer...</div>`;
  }
  try {
    const res = await api.get("/api/recruitment/offers", {
      params: {
        ...(search ? { search } : {}),
        ...(offer_status ? { offer_status } : {}),
      },
    });
    state.offers = Array.isArray(res.data?.data) ? res.data.data : [];
  } catch (err) {
    state.offers = [];
    showToast(err?.response?.data?.message || "Không thể tải danh sách Offer.", true);
  }
  renderOffers();
  renderShortlisted();
  updateKpis();
};

// ==========================================
// RENDERERS (WITH REAL EMPTY STATES)
// ==========================================

const renderJobPosts = () => {
  const container = document.getElementById("recJobsContainer");
  if (!container) return;

  if (!state.jobPosts.length) {
    container.innerHTML = `
      <div class="py-12 px-4 text-center border border-dashed border-outline-variant rounded-xl">
        <span class="material-symbols-outlined text-4xl text-outline">work_outline</span>
        <p class="mt-2 font-semibold text-on-surface">Chưa có tin tuyển dụng nào trong hệ thống</p>
        <p class="text-sm text-on-surface-variant mt-1">Bắt đầu bằng cách tạo tin tuyển dụng kèm JD và gói thiết bị mặc định.</p>
        <button type="button" data-empty-new-job class="mt-4 h-9 px-4 rounded-lg bg-primary text-on-primary text-sm font-semibold inline-flex items-center gap-1.5">
          <span class="material-symbols-outlined text-[18px]">post_add</span>
          <span>Tạo tin tuyển dụng đầu tiên</span>
        </button>
      </div>`;
    container.querySelector("[data-empty-new-job]")?.addEventListener("click", () => openJobModal());
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-sm text-left border-collapse">
        <thead>
          <tr class="border-b border-outline-variant/50 text-xs uppercase text-on-surface-variant bg-surface-container-low/50">
            <th class="py-3 px-3">Vị trí / Phòng ban</th>
            <th class="py-3 px-3">Chỉ tiêu</th>
            <th class="py-3 px-3">Mức lương</th>
            <th class="py-3 px-3">Gói thiết bị mặc định</th>
            <th class="py-3 px-3">Trạng thái</th>
            <th class="py-3 px-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant/30">
          ${state.jobPosts
            .map((job) => {
              const st = JOB_STATUS_META[job.status] || JOB_STATUS_META.draft;
              const kit = Array.isArray(job.device_kit_json) ? job.device_kit_json : [];
              const salaryText =
                job.salary_min || job.salary_max
                  ? `${formatMoney(job.salary_min)} – ${formatMoney(job.salary_max)}`
                  : "Thỏa thuận";
              return `
                <tr class="hover:bg-primary/5 align-top">
                  <td class="py-3 px-3">
                    <div class="font-semibold text-on-surface">${esc(job.title)}</div>
                    <div class="text-xs text-on-surface-variant">${esc(job.department)} · ${job.candidates_count || 0} ứng viên</div>
                  </td>
                  <td class="py-3 px-3 whitespace-nowrap">
                    <span class="font-semibold text-on-surface">${job.hired_count || 0} / ${job.headcount}</span>
                    <div class="text-xs text-on-surface-variant">Còn lại: ${job.remaining_headcount}</div>
                  </td>
                  <td class="py-3 px-3 whitespace-nowrap text-xs font-medium">${esc(salaryText)}</td>
                  <td class="py-3 px-3">
                    ${
                      kit.length
                        ? `<div class="flex flex-wrap gap-1">${kit
                            .map(
                              (k) =>
                                `<span class="px-2 py-0.5 rounded bg-surface-container-high text-xs">${esc(k.name || k)}</span>`,
                            )
                            .join("")}</div>`
                        : `<span class="text-xs text-outline">Chưa cấu hình</span>`
                    }
                  </td>
                  <td class="py-3 px-3 whitespace-nowrap">
                    <span class="px-2.5 py-1 rounded-full text-xs font-semibold ${st.cls}">${st.label}</span>
                  </td>
                  <td class="py-3 px-3 text-right whitespace-nowrap space-x-1">
                    ${
                      job.status !== "closed"
                        ? `<button type="button" data-job-edit="${job.id}" class="h-8 px-2.5 rounded-lg border border-outline-variant hover:bg-surface-container-low text-xs font-medium">Sửa</button>`
                        : `<span class="text-xs text-outline italic mr-1">Đã kết thúc</span>`
                    }
                    ${
                      job.status === "draft"
                        ? `<button type="button" data-job-status="${job.id}" data-next="open" class="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-xs font-medium">Mở tin</button>`
                        : job.status === "open"
                          ? `<button type="button" data-job-status="${job.id}" data-next="closed" class="h-8 px-2.5 rounded-lg bg-amber-600 text-white text-xs font-medium">Đóng tin</button>`
                          : ""
                    }
                    <button type="button" data-job-delete="${job.id}" class="h-8 px-2.5 rounded-lg text-rose-600 hover:bg-rose-50 text-xs font-medium">Xóa</button>
                  </td>
                </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;

  container.querySelectorAll("[data-job-edit]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const job = state.jobPosts.find((j) => j.id === Number(btn.dataset.jobEdit));
      if (job) openJobModal(job);
    }),
  );
  container.querySelectorAll("[data-job-status]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const next = btn.dataset.next;
      if (
        next === "closed" &&
        !window.confirm("Xác nhận đóng tin tuyển dụng này? Sau khi đóng sẽ không thể mở lại hoặc nhận thêm CV.")
      ) {
        return;
      }
      try {
        await api.patch(`/api/recruitment/job-posts/${btn.dataset.jobStatus}/status`, {
          status: next,
        });
        showToast(next === "open" ? "Đã mở tin tuyển dụng." : "Đã đóng tin tuyển dụng.");
        await loadJobPosts();
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể đổi trạng thái.", true);
      }
    }),
  );
  container.querySelectorAll("[data-job-delete]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (!window.confirm("Bạn chắc chắn muốn xóa tin tuyển dụng này?")) return;
      try {
        await api.delete(`/api/recruitment/job-posts/${btn.dataset.jobDelete}`);
        showToast("Đã xóa tin tuyển dụng.");
        await Promise.all([loadJobPosts(), loadCandidates()]);
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể xóa tin tuyển dụng.", true);
      }
    }),
  );
};

const renderCandidates = () => {
  const container = document.getElementById("recCandidatesContainer");
  if (!container) return;

  if (!state.candidates.length) {
    container.innerHTML = `
      <div class="py-12 px-4 text-center border border-dashed border-outline-variant rounded-xl">
        <span class="material-symbols-outlined text-4xl text-outline">person_add</span>
        <p class="mt-2 font-semibold text-on-surface">Chưa có hồ sơ ứng viên nào</p>
        <p class="text-sm text-on-surface-variant mt-1">Tải lên file CV thật để Gemini AI tự động đọc, chấm điểm 0–100 và gợi ý câu hỏi phỏng vấn.</p>
        <button type="button" data-empty-upload-cv class="mt-4 h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-semibold inline-flex items-center gap-1.5">
          <span class="material-symbols-outlined text-[18px]">upload_file</span>
          <span>Nộp / Upload CV ngay</span>
        </button>
      </div>`;
    container.querySelector("[data-empty-upload-cv]")?.addEventListener("click", () => openCvModal());
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-sm text-left border-collapse">
        <thead>
          <tr class="border-b border-outline-variant/50 text-xs uppercase text-on-surface-variant bg-surface-container-low/50">
            <th class="py-3 px-3 w-10 text-center">
              <input id="recCandSelectAll" type="checkbox" title="Chọn tất cả hồ sơ có thể chấm AI" class="w-4 h-4 accent-primary rounded cursor-pointer" />
            </th>
            <th class="py-3 px-3">Ứng viên</th>
            <th class="py-3 px-3">Vị trí ứng tuyển</th>
            <th class="py-3 px-3">Điểm AI</th>
            <th class="py-3 px-3">Kỹ năng AI trích xuất</th>
            <th class="py-3 px-3">Trạng thái</th>
            <th class="py-3 px-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant/30">
          ${state.candidates
            .map((c) => {
              const st = CANDIDATE_STATUS_META[c.status] || CANDIDATE_STATUS_META.new;
              const skills = Array.isArray(c.ai_skills_json) ? c.ai_skills_json : [];
              const canSelectForAi = isEligibleForAiEval(c);
              const isChecked = canSelectForAi && state.selectedCandidateIds.has(c.id);
              const isManualAddedBulk =
                c.status === "screening" && !isAutoOver80Candidate(c) && state.savedBulkCandidateIds.has(c.id);
              const isExcludedFromBulk =
                isAutoOver80Candidate(c) && state.excludedBulkCandidateIds.has(c.id);
              return `
                <tr data-cand-row="${c.id}" class="hover:bg-primary/5 align-top cursor-pointer transition-colors ${isChecked ? "bg-indigo-50/40" : ""}">
                  <td class="py-3 px-3 text-center">
                    <input
                      type="checkbox"
                      data-cand-check="${c.id}"
                      ${isChecked ? "checked" : ""}
                      ${canSelectForAi ? "" : "disabled"}
                      title="${canSelectForAi ? "Chọn để chấm lại AI" : "Chỉ chấm AI cho hồ sơ ở bước Mới nộp hoặc Đang sàng lọc"}"
                      class="w-4 h-4 accent-primary rounded ${canSelectForAi ? "cursor-pointer" : "opacity-35 cursor-not-allowed"}"
                    />
                  </td>
                  <td class="py-3 px-3">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="font-semibold text-on-surface hover:text-primary transition-colors">${esc(c.full_name)}</span>
                      ${
                        isManualAddedBulk
                          ? `<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-teal-100 text-teal-800 text-[10px] font-bold" title="Đã thêm vào danh sách gửi email hàng loạt">
                               <span class="material-symbols-outlined text-[12px]">playlist_add_check</span>
                               <span>Đã thêm gửi email</span>
                             </span>`
                          : isExcludedFromBulk
                            ? `<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold" title="Đã loại bỏ khỏi danh sách gửi email hàng loạt">
                                 <span class="material-symbols-outlined text-[12px]">playlist_remove</span>
                                 <span>Loại khỏi gửi email</span>
                               </span>`
                            : ""
                      }
                    </div>
                    <div class="text-xs text-on-surface-variant">${esc(c.phone || "—")} · ${esc(c.email || "—")}</div>
                  </td>
                  <td class="py-3 px-3">
                    <div class="font-medium">${esc(c.job_title)}</div>
                    <div class="text-xs text-on-surface-variant">${esc(c.job_department)}</div>
                  </td>
                  <td class="py-3 px-3 whitespace-nowrap">
                    <span class="px-2.5 py-1 rounded-full text-xs font-bold ${scoreBadgeClass(c.ai_score)}">
                      ${c.ai_score !== null && c.ai_score !== undefined ? `${c.ai_score}/100` : "Chưa chấm"}
                    </span>
                  </td>
                  <td class="py-3 px-3 max-w-xs">
                    ${
                      skills.length
                        ? `<div class="flex flex-wrap gap-1">${skills
                            .slice(0, 5)
                            .map(
                              (s) =>
                                `<span class="px-2 py-0.5 rounded bg-primary/10 text-primary text-xs">${esc(s)}</span>`,
                            )
                            .join("")}</div>`
                        : `<span class="text-xs text-outline">—</span>`
                    }
                  </td>
                  <td class="py-3 px-3 whitespace-nowrap">
                    <div>
                      <span class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${st.cls}">
                        ${st.label}
                      </span>
                    </div>
                    <div class="text-[11px] text-on-surface-variant mt-0.5">${st.step || ""}</div>
                    ${
                      c.interview_at
                        ? `<div class="text-[11px] text-amber-800 mt-0.5 font-medium" title="${esc(c.interview_location || "")}">
                             Lịch PV: ${formatDateTime(c.interview_at)}
                           </div>`
                        : ""
                    }
                  </td>
                  <td class="py-3 px-3 text-right whitespace-nowrap space-x-1">
                    <button type="button" data-cand-detail="${c.id}" class="h-8 px-2.5 rounded-lg border border-outline-variant hover:bg-surface-container-low text-xs font-medium">Chi tiết AI</button>
                    ${
                      c.status === "new"
                        ? `<button type="button" data-cand-eval="${c.id}" class="h-8 px-2.5 rounded-lg bg-primary text-on-primary hover:opacity-95 text-xs font-semibold">Chấm AI</button>
                           <button type="button" data-cand-step="${c.id}" data-next="rejected" class="h-8 px-2.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium">Từ chối</button>`
                        : c.status === "screening"
                          ? `<button type="button" data-cand-eval="${c.id}" class="h-8 px-2.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 text-xs font-semibold">Chấm lại AI</button>
                             <button type="button" data-cand-invite="${c.id}" class="h-8 px-2.5 rounded-lg bg-amber-600 text-white hover:bg-amber-700 text-xs font-semibold">Mời phỏng vấn</button>
                             <button type="button" data-cand-step="${c.id}" data-next="rejected" class="h-8 px-2.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium">Từ chối</button>`
                          : c.status === "interviewing"
                            ? `<button type="button" data-cand-offer="${c.id}" class="h-8 px-2.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 text-xs font-semibold">Tạo Offer</button>
                               <button type="button" data-cand-step="${c.id}" data-next="rejected" class="h-8 px-2.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium">Từ chối</button>
                               <button type="button" data-cand-step="${c.id}" data-next="cancelled" class="h-8 px-2.5 rounded-lg border border-outline-variant text-on-surface-variant hover:bg-surface-container-low text-xs font-medium">Hủy</button>`
                            : c.status === "offered"
                              ? `<button type="button" data-cand-view-offer="${c.id}" class="h-8 px-2.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 text-xs font-semibold">Xem Offer</button>`
                              : ""
                    }
                  </td>
                </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;

  container.querySelector("#recCandSelectAll")?.addEventListener("change", (e) => {
    const checked = e.target.checked;
    const eligible = getEligibleAiCandidates();
    if (checked) {
      eligible.forEach((c) => state.selectedCandidateIds.add(c.id));
    } else {
      state.selectedCandidateIds.clear();
    }
    container.querySelectorAll("[data-cand-check]:not(:disabled)").forEach((cb) => {
      cb.checked = checked;
      cb.closest("tr")?.classList.toggle("bg-indigo-50/40", checked);
    });
    updateBatchEvalButtons();
  });

  container.querySelectorAll("[data-cand-check]").forEach((cb) =>
    cb.addEventListener("change", () => {
      const id = Number(cb.dataset.candCheck);
      if (cb.checked) {
        state.selectedCandidateIds.add(id);
      } else {
        state.selectedCandidateIds.delete(id);
      }
      cb.closest("tr")?.classList.toggle("bg-indigo-50/40", cb.checked);
      updateBatchEvalButtons();
    }),
  );

  container.querySelectorAll("[data-cand-row]").forEach((row) =>
    row.addEventListener("click", (e) => {
      if (e.target.closest("button, input, a, select, label")) return;
      const c = state.candidates.find((x) => x.id === Number(row.dataset.candRow));
      if (c) openCandidateDetailModal(c);
    }),
  );

  container.querySelectorAll("[data-cand-invite]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const c = state.candidates.find((x) => x.id === Number(btn.dataset.candInvite));
      if (c) openInterviewModal(c);
    }),
  );

  container.querySelectorAll("[data-cand-step]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const next = btn.dataset.next;
      const confirmMessages = {
        rejected: "Xác nhận từ chối ứng viên này? Hồ sơ sẽ kết thúc quy trình và không thể khôi phục.",
        cancelled: "Xác nhận hủy hồ sơ ứng viên này? Hồ sơ sẽ kết thúc quy trình và không thể khôi phục.",
      };
      if (confirmMessages[next] && !window.confirm(confirmMessages[next])) return;
      try {
        await api.patch(`/api/recruitment/candidates/${btn.dataset.candStep}/status`, {
          status: next,
        });
        showToast(
          next === "rejected" ? "Đã từ chối hồ sơ ứng viên." : "Đã hủy hồ sơ ứng viên.",
        );
        await loadCandidates();
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể chuyển bước quy trình ứng viên.", true);
      }
    }),
  );

  container.querySelectorAll("[data-cand-view-offer]").forEach((btn) =>
    btn.addEventListener("click", () => {
      switchTab("offers");
    }),
  );

  container.querySelectorAll("[data-cand-detail]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const c = state.candidates.find((x) => x.id === Number(btn.dataset.candDetail));
      if (c) openCandidateDetailModal(c);
    }),
  );

  container.querySelectorAll("[data-cand-eval]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = "Đang chấm...";
      try {
        await api.post(`/api/recruitment/candidates/${btn.dataset.candEval}/evaluate-ai`);
        showToast("Gemini AI đã chấm điểm CV thành công!");
        await loadCandidates();
      } catch (err) {
        showToast(err?.response?.data?.message || "Lỗi gọi Gemini AI.", true);
      } finally {
        btn.disabled = false;
        btn.textContent = "Chấm AI";
      }
    }),
  );

  container.querySelectorAll("[data-cand-offer]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const c = state.candidates.find((x) => x.id === Number(btn.dataset.candOffer));
      if (c) openOfferModal({ candidate: c });
    }),
  );
};

const renderOffers = () => {
  const container = document.getElementById("recOffersContainer");
  if (!container) return;

  if (!state.offers.length) {
    container.innerHTML = `
      <div class="py-12 px-4 text-center border border-dashed border-outline-variant rounded-xl">
        <span class="material-symbols-outlined text-4xl text-outline">badge</span>
        <p class="mt-2 font-semibold text-on-surface">Chưa có Offer nào được tạo</p>
        <p class="text-sm text-on-surface-variant mt-1">Chọn ứng viên đạt phỏng vấn để tạo Offer và quét CCCD bằng Gemini Vision.</p>
        <button type="button" data-empty-new-offer class="mt-4 h-9 px-4 rounded-lg bg-indigo-600 text-white text-sm font-semibold inline-flex items-center gap-1.5">
          <span class="material-symbols-outlined text-[18px]">add_card</span>
          <span>Tạo Offer mới</span>
        </button>
      </div>`;
    container.querySelector("[data-empty-new-offer]")?.addEventListener("click", () => openOfferModal());
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-sm text-left border-collapse">
        <thead>
          <tr class="border-b border-outline-variant/50 text-xs uppercase text-on-surface-variant bg-surface-container-low/50">
            <th class="py-3 px-3">Ứng viên / Vị trí</th>
            <th class="py-3 px-3">Lương &amp; Loại HĐ</th>
            <th class="py-3 px-3">Hồ sơ pháp lý (CCCD / STK)</th>
            <th class="py-3 px-3">Trạng thái</th>
            <th class="py-3 px-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant/30">
          ${state.offers
            .map((o) => {
              const st = OFFER_STATUS_META[o.offer_status] || OFFER_STATUS_META.pending;
              const isContractCreated = o.contract_status === "created";
              const isTerminal =
                isContractCreated || o.offer_status === "rejected" || o.offer_status === "cancelled";
              return `
                <tr data-offer-cand-row="${o.candidate_id}" class="hover:bg-primary/5 align-top cursor-pointer transition-colors">
                  <td class="py-3 px-3">
                    <div class="font-semibold text-on-surface hover:text-primary transition-colors">${esc(o.full_name)}</div>
                    <div class="text-xs text-on-surface-variant">${esc(o.position_name)} · ${esc(o.department_name)}</div>
                    <div class="text-xs text-outline">Nhận việc: ${formatDate(o.start_date)}</div>
                  </td>
                  <td class="py-3 px-3 whitespace-nowrap">
                    <div class="font-semibold text-primary">${formatMoney(o.salary)}</div>
                    <div class="text-xs text-on-surface-variant">${esc(CONTRACT_TYPE_LABELS[o.contract_type] || o.contract_type)}</div>
                  </td>
                  <td class="py-3 px-3 text-xs space-y-0.5">
                    <div><strong>CCCD:</strong> ${esc(o.id_card_number || "Chưa có")} ${o.id_card_issue_date ? `(${formatDate(o.id_card_issue_date)})` : ""}</div>
                    <div><strong>STK:</strong> ${esc(o.bank_account || "—")} ${o.bank_name ? `(${esc(o.bank_name)})` : ""}</div>
                    <div class="text-on-surface-variant truncate max-w-xs">${esc(o.permanent_address || "Chưa có địa chỉ")}</div>
                  </td>
                  <td class="py-3 px-3 whitespace-nowrap space-y-1">
                    <div><span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${st.cls}">${st.label}</span></div>
                    ${
                      isContractCreated
                        ? `<div><span class="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Đã tạo HĐ ${o.contract_code ? `(${esc(o.contract_code)})` : ""}</span></div>`
                        : ""
                    }
                  </td>
                  <td class="py-3 px-3 text-right whitespace-nowrap space-x-1">
                    ${
                      !isTerminal
                        ? `<button type="button" data-offer-edit="${o.id}" class="h-8 px-2.5 rounded-lg border border-outline-variant text-xs font-medium hover:bg-surface-container-low">Sửa / Quét CCCD</button>`
                        : !isContractCreated
                          ? `<span class="text-xs text-outline italic">Đã kết thúc</span>`
                          : ""
                    }
                    ${
                      !isTerminal && o.offer_status === "pending"
                        ? `<button type="button" data-offer-accept="${o.id}" class="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold">Xác nhận đồng ý</button>
                           <button type="button" data-offer-reject="${o.id}" class="h-8 px-2.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium">Từ chối</button>
                           <button type="button" data-offer-cancel="${o.id}" class="h-8 px-2.5 rounded-lg border border-outline-variant text-on-surface-variant hover:bg-surface-container-low text-xs font-medium">Hủy Offer</button>`
                        : ""
                    }
                    ${
                      !isTerminal && o.offer_status === "accepted"
                        ? `<button type="button" data-offer-contract="${o.id}" class="h-8 px-2.5 rounded-lg bg-primary text-on-primary text-xs font-semibold">Tạo hợp đồng</button>
                           <button type="button" data-offer-cancel="${o.id}" class="h-8 px-2.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium">Hủy trúng tuyển</button>`
                        : ""
                    }
                  </td>
                </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;

  container.querySelectorAll("[data-offer-cand-row]").forEach((row) =>
    row.addEventListener("click", (e) => {
      if (e.target.closest("button, input, a, select, label")) return;
      void openCandidateDetailById(Number(row.dataset.offerCandRow));
    }),
  );

  container.querySelectorAll("[data-offer-edit]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const offer = state.offers.find((x) => x.id === Number(btn.dataset.offerEdit));
      if (offer) openOfferModal({ offer });
    }),
  );
  container.querySelectorAll("[data-offer-accept]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      try {
        await api.patch(`/api/recruitment/offers/${btn.dataset.offerAccept}/status`, {
          offer_status: "accepted",
        });
        showToast("Đã xác nhận ứng viên đồng ý Offer! Ứng viên đã chuyển sang Danh sách trúng tuyển chờ tạo HĐ.");
        await Promise.all([loadOffers(), loadCandidates()]);
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể xác nhận Offer.", true);
      }
    }),
  );
  container.querySelectorAll("[data-offer-reject]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (!window.confirm("Xác nhận ứng viên từ chối Offer này? Offer và hồ sơ ứng viên sẽ kết thúc quy trình.")) return;
      try {
        await api.patch(`/api/recruitment/offers/${btn.dataset.offerReject}/status`, {
          offer_status: "rejected",
        });
        showToast("Đã cập nhật: Ứng viên từ chối Offer.");
        await Promise.all([loadOffers(), loadCandidates()]);
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể cập nhật trạng thái Offer.", true);
      }
    }),
  );
  container.querySelectorAll("[data-offer-cancel]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (!window.confirm("Xác nhận hủy Offer này? Offer và hồ sơ ứng viên sẽ kết thúc quy trình.")) return;
      try {
        await api.patch(`/api/recruitment/offers/${btn.dataset.offerCancel}/status`, {
          offer_status: "cancelled",
        });
        showToast("Đã hủy Offer.");
        await Promise.all([loadOffers(), loadCandidates()]);
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể hủy Offer.", true);
      }
    }),
  );
  container.querySelectorAll("[data-offer-contract]").forEach((btn) =>
    btn.addEventListener("click", () => {
      window.location.hash = `#/hop-dong?offer_id=${btn.dataset.offerContract}`;
    }),
  );
};

const renderShortlisted = () => {
  const container = document.getElementById("recShortlistContainer");
  if (!container) return;

  const search = (document.getElementById("recShortlistSearch")?.value || "").trim().toLowerCase();
  const cFilter = document.getElementById("recShortlistContractFilter")?.value || "";

  const list = state.offers.filter((o) => {
    if (o.offer_status !== "accepted") return false;
    if (cFilter && o.contract_status !== cFilter) return false;
    if (search) {
      const hay = `${o.full_name} ${o.id_card_number || ""} ${o.position_name} ${o.department_name}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  if (!list.length) {
    container.innerHTML = `
      <div class="py-12 px-4 text-center border border-dashed border-outline-variant rounded-xl">
        <span class="material-symbols-outlined text-4xl text-outline">how_to_reg</span>
        <p class="mt-2 font-semibold text-on-surface">Chưa có ứng viên trúng tuyển nào phù hợp bộ lọc</p>
        <p class="text-sm text-on-surface-variant mt-1">Khi ứng viên đồng ý Offer (offer_status = accepted), họ sẽ tự động xuất hiện tại đây để tạo hợp đồng.</p>
      </div>`;
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-sm text-left border-collapse">
        <thead>
          <tr class="border-b border-outline-variant/50 text-xs uppercase text-on-surface-variant bg-surface-container-low/50">
            <th class="py-3 px-3">Ứng viên trúng tuyển</th>
            <th class="py-3 px-3">Vị trí / Phòng ban</th>
            <th class="py-3 px-3">CCCD &amp; Địa chỉ</th>
            <th class="py-3 px-3">Lương / Ngày nhận việc</th>
            <th class="py-3 px-3">Trạng thái HĐ</th>
            <th class="py-3 px-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant/30">
          ${list
            .map((o) => {
              const isCreated = o.contract_status === "created";
              return `
                <tr data-shortlist-cand-row="${o.candidate_id}" class="hover:bg-primary/5 align-top cursor-pointer transition-colors">
                  <td class="py-3 px-3">
                    <div class="font-semibold text-on-surface hover:text-primary transition-colors">${esc(o.full_name)}</div>
                    <div class="text-xs text-on-surface-variant">${esc(o.phone || "—")} · ${esc(o.email || "—")}</div>
                  </td>
                  <td class="py-3 px-3">
                    <div class="font-medium">${esc(o.position_name)}</div>
                    <div class="text-xs text-on-surface-variant">${esc(o.department_name)}</div>
                  </td>
                  <td class="py-3 px-3 text-xs">
                    <div class="font-mono font-semibold">${esc(o.id_card_number || "—")}</div>
                    <div class="text-on-surface-variant truncate max-w-xs">${esc(o.permanent_address || "—")}</div>
                  </td>
                  <td class="py-3 px-3 whitespace-nowrap">
                    <div class="font-semibold text-primary">${formatMoney(o.salary)}</div>
                    <div class="text-xs text-on-surface-variant">${formatDate(o.start_date)} · ${esc(CONTRACT_TYPE_LABELS[o.contract_type] || o.contract_type)}</div>
                  </td>
                  <td class="py-3 px-3 whitespace-nowrap">
                    ${
                      isCreated
                        ? `<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700">Đã tạo HĐ ${o.contract_code ? `(${esc(o.contract_code)})` : ""}</span>`
                        : `<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">Chờ tạo hợp đồng</span>`
                    }
                  </td>
                  <td class="py-3 px-3 text-right whitespace-nowrap space-x-1">
                    ${
                      isCreated
                        ? `<button type="button" disabled class="h-8 px-3 rounded-lg bg-slate-100 text-slate-500 text-xs font-semibold cursor-not-allowed">Đã tạo hợp đồng</button>`
                        : `<button type="button" data-shortlist-create="${o.id}" class="h-8 px-3 rounded-lg bg-primary text-on-primary hover:opacity-95 text-xs font-semibold inline-flex items-center gap-1">
                             <span class="material-symbols-outlined text-[15px]">description</span>
                             <span>Tạo hợp đồng</span>
                           </button>
                           <button type="button" data-shortlist-cancel="${o.id}" class="h-8 px-2.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold">Hủy trúng tuyển</button>`
                    }
                  </td>
                </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;

  container.querySelectorAll("[data-shortlist-cand-row]").forEach((row) =>
    row.addEventListener("click", (e) => {
      if (e.target.closest("button, input, a, select, label")) return;
      void openCandidateDetailById(Number(row.dataset.shortlistCandRow));
    }),
  );

  container.querySelectorAll("[data-shortlist-create]").forEach((btn) =>
    btn.addEventListener("click", () => {
      window.location.hash = `#/hop-dong?offer_id=${btn.dataset.shortlistCreate}`;
    }),
  );

  container.querySelectorAll("[data-shortlist-cancel]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (!window.confirm("Xác nhận hủy trúng tuyển ứng viên này? Ứng viên sẽ bị loại khỏi danh sách chờ tạo hợp đồng.")) return;
      try {
        await api.patch(`/api/recruitment/offers/${btn.dataset.shortlistCancel}/status`, {
          offer_status: "cancelled",
        });
        showToast("Đã hủy trúng tuyển ứng viên.");
        await Promise.all([loadOffers(), loadCandidates()]);
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể hủy trúng tuyển.", true);
      }
    }),
  );
};

// ==========================================
// MODALS
// ==========================================

const openJobModal = (job = null) => {
  document.getElementById("recJobError")?.classList.add("hidden");
  renderDepartmentSelectOptions();
  if (!state.departments.length) {
    void loadDepartments();
  }
  document.getElementById("recJobModalTitle").textContent = job
    ? "Chỉnh sửa tin tuyển dụng"
    : "Tạo tin tuyển dụng mới";
  document.getElementById("recJobId").value = job ? String(job.id) : "";
  document.getElementById("recJobTitle").value = job?.title || "";
  document.getElementById("recJobDepartmentSelect").value = job?.department_id ? String(job.department_id) : "";
  document.getElementById("recJobDepartmentText").value = job?.department || "";
  document.getElementById("recJobHeadcount").value = job?.headcount || 1;
  document.getElementById("recJobSalaryMin").value = job?.salary_min ?? "";
  document.getElementById("recJobSalaryMax").value = job?.salary_max ?? "";
  const statusSel = document.getElementById("recJobStatus");
  const statusHint = document.getElementById("recJobStatusHint");
  statusSel.value = job?.status && job.status !== "closed" ? job.status : "open";
  statusSel.disabled = Boolean(job);
  statusHint?.classList.toggle("hidden", !job);
  document.getElementById("recJobJd").value = job?.jd_description || "";
  const kitLines = (Array.isArray(job?.device_kit_json) ? job.device_kit_json : [])
    .map((k) => (typeof k === "string" ? k : k.name))
    .filter(Boolean)
    .join("\n");
  document.getElementById("recJobDeviceKit").value = kitLines;
  openModal("modal-rec-job");
};

const ALLOWED_CV_EXTS = [".pdf", ".docx", ".txt", ".png", ".jpg", ".jpeg", ".webp"];
const MAX_CV_FILE_BYTES = 10 * 1024 * 1024;

const renderCvFileQueue = () => {
  const listEl = document.getElementById("recCvFileList");
  const clearBtn = document.getElementById("btnRecClearCvFiles");
  const reparseBtn = document.getElementById("btnRecReparseCv");
  const singleFields = document.getElementById("recCvSingleFields");
  const countBadge = document.getElementById("recCvSelectedCountBadge");
  const modeHint = document.getElementById("recCvModeHint");
  const saveBtn = document.getElementById("btnSaveRecCv");

  const files = state.selectedCvFiles;
  const count = files.length;
  const isBatch = count > 1;
  const validCount = files.filter((f) => f.parseStatus !== "not_cv").length;

  clearBtn?.classList.toggle("hidden", count === 0 || state.isBatchUploading);
  reparseBtn?.classList.toggle("hidden", count === 0 || state.isBatchUploading);
  singleFields?.classList.toggle("hidden", isBatch);

  if (countBadge) {
    countBadge.textContent = `${count} file`;
    countBadge.classList.toggle("hidden", count === 0);
  }
  if (modeHint) {
    modeHint.textContent = isBatch
      ? `Chế độ nhiều CV (${count} file): Gemini AI đang/sẽ tự đọc và điền form liên tục từng ứng viên bên dưới. Bạn có thể chỉnh sửa trực tiếp rồi bấm Lưu & Chấm AI hàng loạt.`
      : "Chọn 1 hoặc nhiều file CV để Gemini AI tự động đọc & điền thông tin liên tục, phát hiện file không phải CV và chấm điểm chi tiết.";
  }
  if (saveBtn && !state.isBatchUploading) {
    saveBtn.innerHTML = isBatch
      ? `<span class="material-symbols-outlined text-[17px]">auto_awesome</span><span>Upload &amp; Chấm AI hàng loạt (${validCount} CV hợp lệ)</span>`
      : `<span class="material-symbols-outlined text-[17px]">auto_awesome</span><span>Lưu &amp; Phân tích AI</span>`;
  }

  if (!listEl) return;
  if (!count) {
    listEl.classList.add("hidden");
    listEl.innerHTML = "";
    return;
  }

  const statusBadge = (item) => {
    if (item.status === "processing") {
      return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-100 text-blue-700"><span class="w-2.5 h-2.5 rounded-full border-2 border-blue-600 border-t-transparent animate-spin"></span>Đang chấm AI...</span>`;
    }
    if (item.status === "done") {
      return `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700">${esc(item.detail || "Hoàn tất")}</span>`;
    }
    if (item.status === "warning") {
      return `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">${esc(item.detail || "Đã lưu (Cảnh báo AI)")}</span>`;
    }
    if (item.status === "error") {
      return `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-700 max-w-[260px] truncate" title="${esc(item.detail || "Lỗi")}">${esc(item.detail || "Lỗi")}</span>`;
    }
    if (item.parseStatus === "parsing") {
      return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 text-sky-700"><span class="w-2.5 h-2.5 rounded-full border-2 border-sky-600 border-t-transparent animate-spin"></span>AI đang đọc form...</span>`;
    }
    if (item.parseStatus === "not_cv") {
      return `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-700 max-w-[280px] truncate" title="${esc(item.parseMessage || "Không phải CV")}">⛔ Không phải CV</span>`;
    }
    if (item.parseStatus === "parsed") {
      return `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">✓ AI đã điền form</span>`;
    }
    if (item.parseStatus === "parse_error") {
      return `<span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200" title="${esc(item.parseMessage || "")}">Chưa tự điền</span>`;
    }
    return `<span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">Chờ AI đọc...</span>`;
  };

  listEl.classList.remove("hidden");
  listEl.innerHTML = files
    .map((item, idx) => {
      const f = item.form || {};
      const isNotCv = item.parseStatus === "not_cv";
      const inlineFormHtml = isBatch
        ? isNotCv
          ? `<div class="mt-2 p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-700 font-medium">${esc(item.parseMessage || "File này không phải là CV / hồ sơ ứng tuyển và sẽ bị bỏ qua.")}</div>`
          : `<div class="mt-2 pt-2 border-t border-outline-variant/40 grid grid-cols-1 sm:grid-cols-3 gap-2">
               <input type="text" data-cv-field="full_name" data-cv-idx="${idx}" value="${esc(f.full_name || "")}" placeholder="Họ tên ứng viên" ${state.isBatchUploading ? "disabled" : ""} class="h-8 px-2.5 rounded-md border border-outline-variant bg-surface-container-lowest text-xs" />
               <input type="text" data-cv-field="phone" data-cv-idx="${idx}" value="${esc(f.phone || "")}" placeholder="Số điện thoại" ${state.isBatchUploading ? "disabled" : ""} class="h-8 px-2.5 rounded-md border border-outline-variant bg-surface-container-lowest text-xs" />
               <input type="email" data-cv-field="email" data-cv-idx="${idx}" value="${esc(f.email || "")}" placeholder="Email" ${state.isBatchUploading ? "disabled" : ""} class="h-8 px-2.5 rounded-md border border-outline-variant bg-surface-container-lowest text-xs" />
               <input type="number" min="0" step="500000" data-cv-field="expected_salary" data-cv-idx="${idx}" value="${esc(f.expected_salary ?? "")}" placeholder="Lương mong muốn (VNĐ)" ${state.isBatchUploading ? "disabled" : ""} class="h-8 px-2.5 rounded-md border border-outline-variant bg-surface-container-lowest text-xs" />
               <input type="date" data-cv-field="available_date" data-cv-idx="${idx}" value="${esc(f.available_date || "")}" title="Ngày có thể nhận việc" ${state.isBatchUploading ? "disabled" : ""} class="h-8 px-2.5 rounded-md border border-outline-variant bg-surface-container-lowest text-xs sm:col-span-2" />
             </div>`
        : "";

      return `
        <div class="px-3 py-2.5 rounded-xl border ${isNotCv ? "border-rose-300 bg-rose-50/40" : "border-outline-variant/60 bg-surface-container-low/40"} text-xs">
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="font-semibold text-on-surface truncate" title="${esc(item.file.name)}">${idx + 1}. ${esc(item.file.name)}</div>
              <div class="text-[11px] text-on-surface-variant">${formatFileSize(item.file.size)}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              ${statusBadge(item)}
              ${
                !state.isBatchUploading
                  ? `<button type="button" data-remove-cv-idx="${idx}" title="Bỏ file này" class="p-1 rounded hover:bg-rose-50 text-on-surface-variant hover:text-rose-600"><span class="material-symbols-outlined text-[16px]">close</span></button>`
                  : ""
              }
            </div>
          </div>
          ${inlineFormHtml}
        </div>`;
    })
    .join("");

  listEl.querySelectorAll("[data-cv-field]").forEach((input) =>
    input.addEventListener("input", () => {
      const idx = Number(input.dataset.cvIdx);
      const field = input.dataset.cvField;
      if (state.selectedCvFiles[idx]?.form && field) {
        state.selectedCvFiles[idx].form[field] = input.value;
      }
    }),
  );

  listEl.querySelectorAll("[data-remove-cv-idx]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.removeCvIdx);
      if (Number.isInteger(idx) && idx >= 0 && idx < state.selectedCvFiles.length) {
        state.selectedCvFiles.splice(idx, 1);
        if (state.selectedCvFiles.length === 1) {
          const f = state.selectedCvFiles[0].form || {};
          document.getElementById("recCvFullName").value = f.full_name || "";
          document.getElementById("recCvPhone").value = f.phone || "";
          document.getElementById("recCvEmail").value = f.email || "";
          document.getElementById("recCvSalary").value = f.expected_salary ?? "";
          document.getElementById("recCvAvailableDate").value = f.available_date || "";
        } else if (state.selectedCvFiles.length === 0) {
          document.getElementById("recCvParseStatus")?.classList.add("hidden");
        }
        renderCvFileQueue();
      }
    }),
  );
};

const openCvModal = () => {
  state.selectedCvFiles = [];
  state.isBatchUploading = false;
  state.isAutoParsingQueue = false;
  document.getElementById("recCvError")?.classList.add("hidden");
  document.getElementById("recCvParseStatus")?.classList.add("hidden");
  document.getElementById("recCvBatchProgress")?.classList.add("hidden");
  document.getElementById("btnRecReparseCv")?.classList.add("hidden");
  document.getElementById("recCvForm")?.reset();
  document.getElementById("recCvAutoAi").checked = true;
  populateJobPostSelects();
  renderCvFileQueue();
  openModal("modal-rec-cv");
};

const loadCandidateCvPreview = async (candidate, previewEl, openNewTabBtn) => {
  if (!previewEl || !candidate?.cv_file_url) return;
  if (state._cvPreviewUrl) {
    URL.revokeObjectURL(state._cvPreviewUrl);
    state._cvPreviewUrl = null;
  }

  previewEl.innerHTML = `
    <div class="h-full min-h-[380px] flex flex-col items-center justify-center gap-2 text-sm text-on-surface-variant">
      <span class="w-6 h-6 rounded-full border-2 border-primary border-t-transparent animate-spin"></span>
      <span>Đang tải bản xem trước CV...</span>
    </div>`;

  try {
    const res = await api.get(`/api/recruitment/candidates/${candidate.id}/cv`, { responseType: "blob" });
    const rawBlob = res.data;
    const fileName = String(candidate.cv_original_name || candidate.cv_file_url || "").toLowerCase();
    const ext = fileName.includes(".") ? `.${fileName.split(".").pop()}` : "";

    const mimeMap = {
      ".pdf": "application/pdf",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".txt": "text/plain; charset=utf-8",
    };
    const typedBlob =
      mimeMap[ext] && rawBlob.type !== mimeMap[ext]
        ? new Blob([rawBlob], { type: mimeMap[ext] })
        : rawBlob;

    const blobUrl = URL.createObjectURL(typedBlob);
    state._cvPreviewUrl = blobUrl;

    if (openNewTabBtn) {
      openNewTabBtn.classList.remove("hidden");
      openNewTabBtn.onclick = () => window.open(blobUrl, "_blank", "noopener");
    }

    if (ext === ".pdf" || typedBlob.type === "application/pdf") {
      previewEl.innerHTML = `<iframe src="${blobUrl}" title="Xem CV PDF" class="w-full h-[540px] rounded-lg border border-outline-variant/40 bg-white"></iframe>`;
    } else if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext) || typedBlob.type.startsWith("image/")) {
      previewEl.innerHTML = `<div class="max-h-[540px] overflow-auto rounded-lg border border-outline-variant/40 bg-slate-50 p-2 flex justify-center"><img src="${blobUrl}" alt="CV ứng viên" class="max-w-full h-auto rounded shadow-sm" /></div>`;
    } else if (ext === ".txt" || typedBlob.type.startsWith("text/")) {
      const text = await typedBlob.text();
      previewEl.innerHTML = `<pre class="max-h-[540px] overflow-auto p-4 rounded-lg border border-outline-variant/40 bg-white text-xs text-on-surface whitespace-pre-wrap leading-relaxed font-sans">${esc(text)}</pre>`;
    } else if (ext === ".docx") {
      previewEl.innerHTML = `<div id="recDocxPreviewHost" class="max-h-[540px] overflow-auto rounded-lg border border-outline-variant/40 bg-white p-3"></div>`;
      const host = previewEl.querySelector("#recDocxPreviewHost");
      try {
        const { renderAsync } = await import("docx-preview");
        const buf = await rawBlob.arrayBuffer();
        await renderAsync(buf, host, null, { inWrapper: false, ignoreWidth: true });
      } catch {
        previewEl.innerHTML = `<div class="p-6 text-center text-sm text-on-surface-variant">Không thể hiển thị trực tiếp file DOCX này. Vui lòng bấm <strong>Tải file CV</strong> để xem đầy đủ.</div>`;
      }
    } else {
      previewEl.innerHTML = `<div class="p-6 text-center text-sm text-on-surface-variant">Định dạng file chưa hỗ trợ xem trực tiếp. Vui lòng bấm <strong>Tải file CV</strong> để mở file.</div>`;
    }
  } catch {
    previewEl.innerHTML = `<div class="p-6 text-center text-sm text-rose-600">Không thể tải file CV từ máy chủ.</div>`;
  }
};

const openCandidateDetailById = async (candidateId) => {
  if (!candidateId) return;
  const cached = state.candidates.find((x) => x.id === Number(candidateId));
  if (cached) {
    openCandidateDetailModal(cached);
    return;
  }
  try {
    const res = await api.get(`/api/recruitment/candidates/${candidateId}`);
    if (res.data?.data) {
      openCandidateDetailModal(res.data.data);
    }
  } catch {
    showToast("Không thể tải thông tin CV chi tiết của ứng viên.", true);
  }
};

const openCandidateDetailModal = (c) => {
  const body = document.getElementById("recCandidateDetailBody");
  if (!body) return;
  const skills = Array.isArray(c.ai_skills_json) ? c.ai_skills_json : [];
  const questions = Array.isArray(c.ai_questions_json) ? c.ai_questions_json : [];
  const st = CANDIDATE_STATUS_META[c.status] || CANDIDATE_STATUS_META.new;

  body.innerHTML = `
    <div class="flex flex-wrap items-start justify-between gap-3 bg-surface-container-low/60 p-4 rounded-xl border border-outline-variant/30">
      <div class="space-y-1">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="text-lg font-bold text-on-surface">${esc(c.full_name)}</h3>
          <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${st.cls}">${st.label}</span>
        </div>
        <p class="text-sm font-medium text-on-surface-variant">${esc(c.job_title)} · ${esc(c.job_department)}</p>
        <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-on-surface-variant pt-1">
          <span><strong>SĐT:</strong> ${esc(c.phone || "—")}</span>
          <span><strong>Email:</strong> ${esc(c.email || "—")}</span>
          <span><strong>Lương mong muốn:</strong> ${formatMoney(c.expected_salary)}</span>
          <span><strong>Có thể nhận việc:</strong> ${formatDate(c.available_date)}</span>
          <span><strong>Ngày nộp:</strong> ${formatDateTime(c.created_at)}</span>
        </div>
      </div>
      <div class="text-right shrink-0">
        <div class="text-xs uppercase font-semibold text-on-surface-variant">Điểm Gemini AI</div>
        <div class="mt-1 inline-block px-3.5 py-1 rounded-full text-base font-bold ${scoreBadgeClass(c.ai_score)}">
          ${c.ai_score !== null && c.ai_score !== undefined ? `${c.ai_score} / 100` : "Chưa chấm"}
        </div>
      </div>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      <!-- LEFT: LIVE CV VIEWER -->
      <div class="lg:col-span-6 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <h4 class="text-xs uppercase font-bold text-on-surface-variant">
            File CV gốc ${c.cv_original_name ? `· <span class="normal-case font-medium text-on-surface">${esc(c.cv_original_name)}</span>` : ""}
          </h4>
          <div class="flex items-center gap-1.5">
            <button type="button" id="btnOpenCvNewTab" class="hidden h-7 px-2.5 rounded-lg border border-outline-variant text-xs font-medium hover:bg-surface-container-low inline-flex items-center gap-1">
              <span class="material-symbols-outlined text-[14px]">open_in_new</span>
              <span>Mở tab mới</span>
            </button>
            ${
              c.cv_file_url
                ? `<button type="button" id="btnDownloadCandCvTop" class="h-7 px-2.5 rounded-lg border border-outline-variant text-xs font-medium hover:bg-surface-container-low inline-flex items-center gap-1">
                     <span class="material-symbols-outlined text-[14px]">download</span>
                     <span>Tải CV</span>
                   </button>`
                : ""
            }
          </div>
        </div>
        <div id="recCandCvPreviewBox" class="rounded-xl bg-surface-container-low/40 border border-outline-variant/40 p-2 min-h-[380px]">
          ${
            c.cv_file_url
              ? ""
              : `<div class="h-[380px] flex flex-col items-center justify-center text-center text-sm text-on-surface-variant gap-2">
                   <span class="material-symbols-outlined text-4xl text-outline">description</span>
                   <span>Ứng viên này chưa có file CV đính kèm trên hệ thống.</span>
                 </div>`
          }
        </div>
      </div>

      <!-- RIGHT: DETAILED AI ANALYSIS & INTERVIEW -->
      <div class="lg:col-span-6 space-y-4">
        <div>
          <h4 class="text-xs uppercase font-bold text-on-surface-variant mb-1.5">Phân tích &amp; Chấm điểm chi tiết (Gemini AI)</h4>
          <div class="text-sm text-on-surface bg-surface-container-low/50 border border-outline-variant/40 p-4 rounded-xl whitespace-pre-line leading-relaxed max-h-[320px] overflow-y-auto">${esc(c.ai_summary || "Chưa có phân tích từ Gemini AI.")}</div>
        </div>
        <div>
          <h4 class="text-xs uppercase font-bold text-on-surface-variant mb-1.5">Kỹ năng trích xuất từ CV</h4>
          ${
            skills.length
              ? `<div class="flex flex-wrap gap-1.5">${skills.map((s) => `<span class="px-2.5 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">${esc(s)}</span>`).join("")}</div>`
              : `<p class="text-xs text-outline">Chưa có dữ liệu kỹ năng.</p>`
          }
        </div>
        <div>
          <h4 class="text-xs uppercase font-bold text-on-surface-variant mb-1.5">Câu hỏi phỏng vấn gợi ý</h4>
          ${
            questions.length
              ? `<ol class="list-decimal list-inside space-y-1.5 text-sm text-on-surface bg-amber-50/60 border border-amber-200/70 p-3.5 rounded-lg">${questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ol>`
              : `<p class="text-xs text-outline">Chưa có câu hỏi gợi ý.</p>`
          }
        </div>
        ${
          c.interview_at
            ? `<div class="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 text-sm space-y-1">
                 <div class="text-xs uppercase font-bold text-amber-900">Lịch hẹn phỏng vấn đã gửi email</div>
                 <div><strong>Thời gian:</strong> ${formatDateTime(c.interview_at)} (${c.interview_mode === "online" ? "Trực tuyến" : "Trực tiếp"})</div>
                 <div><strong>${c.interview_mode === "online" ? "Link phỏng vấn" : "Địa điểm"}:</strong> ${esc(c.interview_location || "—")}</div>
                 ${c.interview_interviewer ? `<div><strong>Người liên hệ / PV:</strong> ${esc(c.interview_interviewer)}</div>` : ""}
                 ${c.interview_note ? `<div class="whitespace-pre-line"><strong>Ghi chú:</strong> ${esc(c.interview_note)}</div>` : ""}
               </div>`
            : ""
        }
      </div>
    </div>

    <div class="flex flex-wrap justify-between items-center gap-2 pt-3 border-t border-outline-variant/40">
      <div>
        ${
          c.cv_file_url
            ? `<button type="button" id="btnDownloadCandCv" class="h-9 px-3 rounded-lg border border-outline-variant text-sm inline-flex items-center gap-1.5 hover:bg-surface-container-low"><span class="material-symbols-outlined text-[17px]">download</span><span>Tải file CV</span></button>`
            : ""
        }
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" data-close-modal="modal-rec-candidate-detail" class="h-9 px-4 rounded-lg border border-outline-variant text-sm">Đóng</button>
        ${
          c.status === "screening"
            ? `<button
                 type="button"
                 id="btnDetailToggleSaveBulk"
                 class="h-9 px-3.5 rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 transition-colors ${
                   isCandidateInBulkEmailQueue(c)
                     ? "border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                     : "border border-teal-500 bg-teal-50 text-teal-700 hover:bg-teal-100"
                 }"
               >
                 <span class="material-symbols-outlined text-[17px]">${
                   isCandidateInBulkEmailQueue(c) ? "playlist_remove" : "playlist_add"
                 }</span>
                 <span>${
                   isCandidateInBulkEmailQueue(c)
                     ? "Loại bỏ khỏi gửi email"
                     : "Thêm vào gửi email hàng loạt"
                 }</span>
               </button>
               <button type="button" id="btnDetailInviteInterview" class="h-9 px-4 rounded-lg bg-amber-600 text-white hover:bg-amber-700 text-sm font-semibold">Mời phỏng vấn</button>`
            : c.status === "interviewing"
              ? `<button type="button" id="btnDetailMakeOffer" class="h-9 px-4 rounded-lg bg-indigo-600 text-white text-sm font-semibold">Tạo Offer cho ứng viên này</button>`
              : ""
        }
      </div>
    </div>`;

  const triggerDownloadCv = async () => {
    try {
      const res = await api.get(`/api/recruitment/candidates/${c.id}/cv`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = c.cv_original_name || `cv-${c.id}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      showToast("Không thể tải file CV.", true);
    }
  };

  body.querySelector("#btnDownloadCandCv")?.addEventListener("click", triggerDownloadCv);
  body.querySelector("#btnDownloadCandCvTop")?.addEventListener("click", triggerDownloadCv);

  body.querySelector("#btnDetailToggleSaveBulk")?.addEventListener("click", (e) => {
    const btn = e.currentTarget;
    const isNowInQueue = toggleCandidateInBulkEmailQueue(c);
    btn.className = `h-9 px-3.5 rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 transition-colors ${
      isNowInQueue
        ? "border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
        : "border border-teal-500 bg-teal-50 text-teal-700 hover:bg-teal-100"
    }`;
    btn.innerHTML = `<span class="material-symbols-outlined text-[17px]">${
      isNowInQueue ? "playlist_remove" : "playlist_add"
    }</span><span>${
      isNowInQueue ? "Loại bỏ khỏi gửi email" : "Thêm vào gửi email hàng loạt"
    }</span>`;
    showToast(
      isNowInQueue
        ? `Đã thêm "${c.full_name}" vào danh sách gửi email hàng loạt.`
        : `Đã loại bỏ "${c.full_name}" khỏi danh sách gửi email hàng loạt.`,
    );
  });

  body.querySelector("#btnDetailInviteInterview")?.addEventListener("click", () => {
    closeModal("modal-rec-candidate-detail");
    openInterviewModal(c);
  });

  if (c.cv_file_url) {
    void loadCandidateCvPreview(
      c,
      body.querySelector("#recCandCvPreviewBox"),
      body.querySelector("#btnOpenCvNewTab"),
    );
  }

  body.querySelector("#btnDetailMakeOffer")?.addEventListener("click", () => {
    closeModal("modal-rec-candidate-detail");
    openOfferModal({ candidate: c });
  });
  body.querySelectorAll("[data-close-modal]").forEach((b) =>
    b.addEventListener("click", () => closeModal(b.dataset.closeModal)),
  );
  openModal("modal-rec-candidate-detail");
};

const updateInterviewLocationUi = () => {
  const mode = document.getElementById("recIntMode")?.value || "offline";
  const label = document.getElementById("recIntLocationLabel");
  const input = document.getElementById("recIntLocation");
  if (!label || !input) return;
  if (mode === "online") {
    label.textContent = "Đường dẫn (Link) phỏng vấn trực tuyến *";
    input.placeholder = "VD: https://meet.google.com/xxx-xxxx-xxx";
  } else {
    label.textContent = "Địa điểm đến phỏng vấn *";
    input.placeholder = "VD: Phòng họp tầng 5, Tòa nhà ABC, 123 Nguyễn Huệ, Q.1, TP.HCM";
  }
};

const openInterviewModal = (candidate) => {
  if (!candidate) return;
  document.getElementById("recIntError")?.classList.add("hidden");
  document.getElementById("recInterviewForm")?.reset();

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowIso = tomorrow.toISOString().slice(0, 10);

  document.getElementById("recIntCandidateId").value = String(candidate.id);
  document.getElementById("recIntCandidateName").textContent = candidate.full_name || "—";
  document.getElementById("recIntCandidateJob").textContent = `${candidate.job_title || "—"} · ${candidate.job_department || "—"}`;
  document.getElementById("recIntEmail").value = candidate.email || "";
  document.getElementById("recIntDate").value = tomorrowIso;
  document.getElementById("recIntTime").value = "09:00";
  document.getElementById("recIntMode").value = "offline";
  document.getElementById("recIntLocation").value = "";
  document.getElementById("recIntInterviewer").value = state.user?.full_name || "";
  document.getElementById("recIntNote").value = "";
  updateInterviewLocationUi();

  openModal("modal-rec-interview");
};

const updateBulkInterviewLocationUi = () => {
  const mode = document.getElementById("recBulkIntMode")?.value || "offline";
  const label = document.getElementById("recBulkIntLocationLabel");
  const input = document.getElementById("recBulkIntLocation");
  if (!label || !input) return;
  if (mode === "online") {
    label.textContent = "Đường dẫn (Link) phỏng vấn trực tuyến *";
    input.placeholder = "VD: https://meet.google.com/xxx-xxxx-xxx";
  } else {
    label.textContent = "Địa điểm đến phỏng vấn *";
    input.placeholder = "VD: Phòng họp tầng 5, Tòa nhà ABC, 123 Nguyễn Huệ, Q.1, TP.HCM";
  }
};

const updateBulkInterviewSelectionSummary = (candidates) => {
  const validCandidates = candidates.filter((c) => isValidEmail(c.email));
  const selectedCount = validCandidates.filter((c) => state.bulkInviteSelectedIds.has(c.id)).length;

  const countEl = document.getElementById("recBulkIntSelectedCount");
  if (countEl) {
    countEl.textContent = `${selectedCount}/${validCandidates.length} ứng viên được chọn`;
  }

  const selectAllEl = document.getElementById("recBulkIntSelectAll");
  if (selectAllEl) {
    selectAllEl.checked = validCandidates.length > 0 && selectedCount === validCandidates.length;
    selectAllEl.indeterminate = selectedCount > 0 && selectedCount < validCandidates.length;
    selectAllEl.disabled = validCandidates.length === 0;
  }

  const submitLabel = document.getElementById("recBulkIntSubmitLabel");
  if (submitLabel) {
    submitLabel.textContent =
      selectedCount > 0 ? `Gửi email hàng loạt (${selectedCount})` : "Gửi email hàng loạt";
  }
};

const renderBulkInterviewCandidateList = (candidates) => {
  const listEl = document.getElementById("recBulkIntCandidateList");
  if (!listEl) return;

  if (!candidates.length) {
    listEl.innerHTML = `<div class="p-4 text-center text-xs text-on-surface-variant">Không có ứng viên nào trong danh sách gửi email.</div>`;
    updateBulkInterviewSelectionSummary(candidates);
    return;
  }

  listEl.innerHTML = candidates
    .map((c) => {
      const hasEmail = isValidEmail(c.email);
      const checked = hasEmail && state.bulkInviteSelectedIds.has(c.id);
      const isManualAdded = !isAutoOver80Candidate(c);
      const scoreText =
        c.ai_score !== null && c.ai_score !== undefined ? `${c.ai_score}/100` : "Chưa chấm";
      return `
        <div class="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm ${
          hasEmail ? "hover:bg-amber-50/40" : "bg-slate-50/80 opacity-75"
        }">
          <label class="flex items-center gap-2.5 min-w-0 flex-1 ${
            hasEmail ? "cursor-pointer" : "cursor-not-allowed"
          }">
            <input
              type="checkbox"
              data-bulk-int-check="${c.id}"
              ${checked ? "checked" : ""}
              ${hasEmail ? "" : "disabled"}
              class="w-4 h-4 accent-amber-600 rounded shrink-0 ${hasEmail ? "cursor-pointer" : "cursor-not-allowed"}"
            />
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="font-semibold text-on-surface truncate">${esc(c.full_name)}</span>
                ${
                  isManualAdded
                    ? `<span class="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 text-[10px] font-bold shrink-0">Thêm thủ công</span>`
                    : ""
                }
              </div>
              <div class="text-xs text-on-surface-variant truncate">
                ${esc(c.job_title || "—")} · ${
                  hasEmail
                    ? `<span class="text-on-surface">${esc(c.email)}</span>`
                    : `<span class="text-rose-600 font-medium">Thiếu hoặc sai định dạng email (bỏ qua)</span>`
                }
              </div>
            </div>
          </label>
          <div class="flex items-center gap-2 shrink-0">
            <span class="px-2 py-0.5 rounded-full text-xs font-bold ${scoreBadgeClass(c.ai_score)}">
              ${scoreText}
            </span>
            <button
              type="button"
              data-bulk-remove-item="${c.id}"
              class="p-1 rounded hover:bg-rose-50 text-on-surface-variant hover:text-rose-600 transition-colors"
              title="Loại bỏ khỏi danh sách gửi email"
            >
              <span class="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </div>`;
    })
    .join("");

  listEl.querySelectorAll("[data-bulk-int-check]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = Number(cb.dataset.bulkIntCheck);
      if (cb.checked) {
        state.bulkInviteSelectedIds.add(id);
      } else {
        state.bulkInviteSelectedIds.delete(id);
      }
      updateBulkInterviewSelectionSummary(candidates);
    });
  });

  listEl.querySelectorAll("[data-bulk-remove-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.bulkRemoveItem);
      const cand = candidates.find((x) => x.id === id);
      if (cand) {
        toggleCandidateInBulkEmailQueue(cand);
      }
      state.bulkInviteSelectedIds.delete(id);
      const remaining = getBulkInviteQueueCandidates();
      updateBulkInterviewSummaryBanner(remaining);
      renderBulkInterviewCandidateList(remaining);
    });
  });

  updateBulkInterviewSelectionSummary(candidates);
};

const updateBulkInterviewSummaryBanner = (candidates) => {
  const validCandidates = candidates.filter((c) => isValidEmail(c.email));
  const missingEmailCount = candidates.length - validCandidates.length;
  const over80Count = candidates.filter(isAutoOver80Candidate).length;
  const manualCount = candidates.length - over80Count;

  const summaryEl = document.getElementById("recBulkIntSummary");
  if (!summaryEl) return;

  summaryEl.className = "p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 text-sm text-on-surface";
  const breakdownParts = [];
  if (over80Count) breakdownParts.push(`${over80Count} ứng viên điểm AI > 80`);
  if (manualCount) breakdownParts.push(`${manualCount} ứng viên thêm thủ công`);

  summaryEl.innerHTML = `
    <div class="font-bold text-on-surface">
      Danh sách gửi email hàng loạt: ${candidates.length} ứng viên${
        breakdownParts.length ? ` (${breakdownParts.join(" + ")})` : ""
      }
    </div>
    <div class="text-xs text-on-surface-variant mt-0.5">
      Có <strong>${validCandidates.length}</strong> ứng viên có email hợp lệ sẵn sàng nhận thư mời${
        missingEmailCount
          ? ` · <span class="text-rose-600 font-semibold">${missingEmailCount} ứng viên thiếu email sẽ bị bỏ qua</span>`
          : ""
      }.
    </div>`;
};

const openBulkInterviewModal = () => {
  const candidates = getBulkInviteQueueCandidates();

  if (!candidates.length) {
    showToast(
      'Chưa có ứng viên nào trong danh sách gửi email (mặc định gồm ứng viên Đang sàng lọc có điểm AI > 80 hoặc được thêm thủ công).',
      true,
    );
    return;
  }

  document.getElementById("recBulkIntError")?.classList.add("hidden");
  document.getElementById("recBulkIntResult")?.classList.add("hidden");
  document.getElementById("recBulkInterviewForm")?.reset();

  const validCandidates = candidates.filter((c) => isValidEmail(c.email));
  state.bulkInviteSelectedIds = new Set(validCandidates.map((c) => c.id));
  updateBulkInterviewSummaryBanner(candidates);

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowIso = tomorrow.toISOString().slice(0, 10);

  document.getElementById("recBulkIntDate").value = tomorrowIso;
  document.getElementById("recBulkIntTime").value = "09:00";
  document.getElementById("recBulkIntMode").value = "offline";
  document.getElementById("recBulkIntLocation").value = "";
  document.getElementById("recBulkIntInterviewer").value = state.user?.full_name || "";
  document.getElementById("recBulkIntNote").value = "";
  updateBulkInterviewLocationUi();
  renderBulkInterviewCandidateList(candidates);

  openModal("modal-rec-bulk-interview");
};

const resetCccdScanSlots = () => {
  ["front", "back"].forEach((side) => {
    if (state.cccdPreviewUrls?.[side]) {
      URL.revokeObjectURL(state.cccdPreviewUrls[side]);
      state.cccdPreviewUrls[side] = null;
    }
    state.cccdFiles[side] = null;
  });
  const frontImg = document.getElementById("recCccdFrontPreview");
  const backImg = document.getElementById("recCccdBackPreview");
  frontImg?.classList.add("hidden");
  backImg?.classList.add("hidden");
  if (frontImg) frontImg.src = "";
  if (backImg) backImg.src = "";
  document.getElementById("recCccdFrontPlaceholder")?.classList.remove("hidden");
  document.getElementById("recCccdBackPlaceholder")?.classList.remove("hidden");
  document.getElementById("btnRecRunScanCccd")?.classList.add("hidden");
};

const renderCccdSlotPreview = (side, file) => {
  if (state.cccdPreviewUrls?.[side]) {
    URL.revokeObjectURL(state.cccdPreviewUrls[side]);
    state.cccdPreviewUrls[side] = null;
  }
  state.cccdFiles[side] = file || null;
  const img = document.getElementById(side === "front" ? "recCccdFrontPreview" : "recCccdBackPreview");
  const placeholder = document.getElementById(
    side === "front" ? "recCccdFrontPlaceholder" : "recCccdBackPlaceholder",
  );
  if (file && img) {
    const url = URL.createObjectURL(file);
    state.cccdPreviewUrls[side] = url;
    img.src = url;
    img.classList.remove("hidden");
    placeholder?.classList.add("hidden");
  } else {
    img?.classList.add("hidden");
    if (img) img.src = "";
    placeholder?.classList.remove("hidden");
  }
  const hasAny = Boolean(state.cccdFiles.front || state.cccdFiles.back);
  document.getElementById("btnRecRunScanCccd")?.classList.toggle("hidden", !hasAny);
};

const openOfferModal = ({ offer = null, candidate = null } = {}) => {
  document.getElementById("recOfferError")?.classList.add("hidden");
  document.getElementById("recOfferForm")?.reset();
  resetCccdScanSlots();
  document.getElementById("recOfferModalTitle").textContent = offer
    ? "Cập nhật Offer & Hồ sơ pháp lý"
    : "Chốt Offer & Bổ sung hồ sơ pháp lý";

  const candSelect = document.getElementById("recOfferCandidate");
  const eligibleCandidates = offer
    ? state.candidates.filter((c) => c.id === offer.candidate_id)
    : state.candidates.filter((c) => c.status === "interviewing");
  candSelect.innerHTML = eligibleCandidates.length
    ? `<option value="">-- Chọn ứng viên đang phỏng vấn --</option>` +
      eligibleCandidates
        .map((c) => `<option value="${c.id}">${esc(c.full_name)} — ${esc(c.job_title)}</option>`)
        .join("")
    : `<option value="">-- Chưa có ứng viên nào ở bước Phỏng vấn --</option>`;

  document.getElementById("recOfferId").value = offer ? String(offer.id) : "";
  candSelect.value = offer
    ? String(offer.candidate_id)
    : candidate && candidate.status === "interviewing"
      ? String(candidate.id)
      : "";
  candSelect.disabled = Boolean(offer);

  document.getElementById("recOfferSalary").value =
    offer?.salary ?? candidate?.expected_salary ?? "";
  document.getElementById("recOfferStartDate").value =
    offer?.start_date || candidate?.available_date || new Date().toISOString().slice(0, 10);
  document.getElementById("recOfferContractType").value = offer?.contract_type || "PROBATION";
  const statusDisplay = document.getElementById("recOfferStatusDisplay");
  if (statusDisplay) {
    const stMeta = OFFER_STATUS_META[offer?.offer_status || "pending"] || OFFER_STATUS_META.pending;
    statusDisplay.textContent = stMeta.label;
    statusDisplay.className = `h-10 px-3 rounded-lg border border-outline-variant flex items-center text-sm font-semibold ${stMeta.cls}`;
  }
  document.getElementById("recOfferIdCard").value = offer?.id_card_number || "";
  document.getElementById("recOfferIdIssueDate").value = offer?.id_card_issue_date || "";
  document.getElementById("recOfferIdPlace").value = offer?.id_card_place || "";
  document.getElementById("recOfferAddress").value = offer?.permanent_address || "";
  document.getElementById("recOfferBankAccount").value = offer?.bank_account || "";
  document.getElementById("recOfferBankName").value = offer?.bank_name || "";
  document.getElementById("recOfferTaxCode").value = offer?.tax_code || "";
  document.getElementById("recCccdScanHint").textContent =
    "Tải lên ảnh mặt trước/sau CCCD (JPG/PNG) để AI tự động điền Số CCCD, Ngày cấp, Nơi cấp, Địa chỉ thường trú.";

  openModal("modal-rec-offer");
};

const switchTab = (tabName) => {
  state.activeTab = tabName;
  document.querySelectorAll(".rec-tab-btn").forEach((btn) => {
    const active = btn.dataset.recTab === tabName;
    btn.classList.toggle("border-primary", active);
    btn.classList.toggle("text-primary", active);
    btn.classList.toggle("border-transparent", !active);
    btn.classList.toggle("text-on-surface-variant", !active);
  });
  document.getElementById("recPanelJobs")?.classList.toggle("hidden", tabName !== "jobs");
  document.getElementById("recPanelCandidates")?.classList.toggle("hidden", tabName !== "candidates");
  document.getElementById("recPanelOffers")?.classList.toggle("hidden", tabName !== "offers");
  document.getElementById("recPanelShortlisted")?.classList.toggle("hidden", tabName !== "shortlisted");
};

// ==========================================
// EVENTS
// ==========================================

const bindEvents = () => {
  document.querySelectorAll(".rec-tab-btn").forEach((btn) =>
    btn.addEventListener("click", () => switchTab(btn.dataset.recTab)),
  );
  document.querySelectorAll("[data-close-modal]").forEach((btn) =>
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal)),
  );

  document.getElementById("btnRecNewJob")?.addEventListener("click", () => openJobModal());
  document.getElementById("btnRecUploadCv")?.addEventListener("click", () => openCvModal());
  document.getElementById("btnRecNewOffer")?.addEventListener("click", () => openOfferModal());
  document.getElementById("btnRecGoContracts")?.addEventListener("click", () => {
    window.location.hash = "#/hop-dong";
  });

  document.getElementById("btnRecRefreshJobs")?.addEventListener("click", loadJobPosts);
  document.getElementById("recJobStatusFilter")?.addEventListener("change", loadJobPosts);
  document.getElementById("recJobSearch")?.addEventListener("input", () => {
    clearTimeout(state._jobTimer);
    state._jobTimer = setTimeout(loadJobPosts, 250);
  });

  document.getElementById("btnRecRefreshCandidates")?.addEventListener("click", loadCandidates);
  document.getElementById("btnCloseCandBatchProgress")?.addEventListener("click", () => {
    document.getElementById("recCandBatchProgress")?.classList.add("hidden");
  });

  const runBatchCandidateAiEvaluation = async (targetCandidates, modeLabel = "chấm điểm AI hàng loạt") => {
    if (state.isBatchEvaluating) return;
    if (!targetCandidates.length) {
      showToast("Không có ứng viên phù hợp để chấm điểm AI.");
      return;
    }

    state.isBatchEvaluating = true;
    updateBatchEvalButtons();

    const progBox = document.getElementById("recCandBatchProgress");
    const progText = document.getElementById("recCandBatchProgressText");
    const progPct = document.getElementById("recCandBatchProgressPct");
    const progBar = document.getElementById("recCandBatchProgressBar");
    const progStats = document.getElementById("recCandBatchProgressStats");
    const progSpinner = document.getElementById("recCandBatchSpinner");
    const progClose = document.getElementById("btnCloseCandBatchProgress");

    progBox?.classList.remove("hidden");
    progSpinner?.classList.remove("hidden");
    progClose?.classList.add("hidden");

    const total = targetCandidates.length;
    let completed = 0;
    let succeeded = 0;
    let notCvCount = 0;
    let failed = 0;
    const activeNames = new Set();

    const renderBatchProgress = (isFinished = false) => {
      const pct = total ? Math.round((completed / total) * 100) : 0;
      if (progBar) progBar.style.width = `${pct}%`;
      if (progPct) progPct.textContent = `${pct}%`;
      if (progText) {
        if (isFinished) {
          progText.textContent = `Hoàn tất ${modeLabel} (${completed}/${total} hồ sơ).`;
        } else {
          const currentLabel = activeNames.size ? ` · Đang đọc: ${[...activeNames].join(", ")}` : "";
          progText.textContent = `Đang ${modeLabel} (${completed}/${total})${currentLabel}`;
        }
      }
      if (progStats) {
        progStats.innerHTML = [
          `<span class="font-semibold text-emerald-700">Thành công: ${succeeded}</span>`,
          notCvCount ? `<span class="font-semibold text-rose-700">Không phải CV: ${notCvCount}</span>` : "",
          failed ? `<span class="font-semibold text-amber-800">Lỗi khác: ${failed}</span>` : "",
          `<span>Còn lại: ${Math.max(0, total - completed)}</span>`,
        ]
          .filter(Boolean)
          .join(" · ");
      }
    };

    renderBatchProgress(false);

    const queue = [...targetCandidates];
    const concurrency = Math.min(2, queue.length);

    const worker = async () => {
      while (queue.length) {
        const cand = queue.shift();
        if (!cand) break;
        activeNames.add(cand.full_name);
        renderBatchProgress(false);
        try {
          await api.post(`/api/recruitment/candidates/${cand.id}/evaluate-ai`, {}, { timeout: 120000 });
          succeeded += 1;
        } catch (err) {
          if (err?.response?.status === 422) {
            notCvCount += 1;
            showToast(`${cand.full_name}: ${err?.response?.data?.message || "File không phải CV."}`, true);
          } else {
            failed += 1;
          }
        } finally {
          activeNames.delete(cand.full_name);
          completed += 1;
          renderBatchProgress(false);
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: concurrency }, worker));
      renderBatchProgress(true);
      progSpinner?.classList.add("hidden");
      progClose?.classList.remove("hidden");
      const summary = `Hoàn tất ${modeLabel}: ${succeeded}/${total} đạt${notCvCount ? `, ${notCvCount} không phải CV` : ""}${failed ? `, ${failed} lỗi` : ""}.`;
      showToast(summary, (notCvCount + failed) > 0 && succeeded === 0);
      state.selectedCandidateIds.clear();
      await loadCandidates();
    } finally {
      state.isBatchEvaluating = false;
      updateBatchEvalButtons();
    }
  };

  document.getElementById("btnRecEvalSelectedAi")?.addEventListener("click", () => {
    const selected = state.candidates.filter(
      (c) => isEligibleForAiEval(c) && state.selectedCandidateIds.has(c.id),
    );
    if (!selected.length) {
      showToast("Vui lòng tích chọn ít nhất 1 CV để chấm lại AI.", true);
      return;
    }
    void runBatchCandidateAiEvaluation(selected, "chấm lại AI các CV đã chọn");
  });

  document.getElementById("btnRecBatchEvalAi")?.addEventListener("click", () => {
    const pending = getUnscoredCandidates();
    void runBatchCandidateAiEvaluation(pending, "chấm AI các CV chưa chấm");
  });

  document.getElementById("btnRecReEvalAllAi")?.addEventListener("click", () => {
    const allEligible = getEligibleAiCandidates();
    if (!allEligible.length) {
      showToast("Không có hồ sơ nào ở bước Mới nộp / Đang sàng lọc để chấm lại AI.");
      return;
    }
    if (
      !window.confirm(
        `Xác nhận chấm điểm AI lại toàn bộ ${allEligible.length} hồ sơ ứng viên đang ở bước Mới nộp / Đang sàng lọc?`,
      )
    ) {
      return;
    }
    void runBatchCandidateAiEvaluation(allEligible, "chấm lại AI toàn bộ");
  });
  document.getElementById("recCandJobFilter")?.addEventListener("change", loadCandidates);
  document.getElementById("recCandStatusFilter")?.addEventListener("change", loadCandidates);
  document.getElementById("recCandSearch")?.addEventListener("input", () => {
    clearTimeout(state._candTimer);
    state._candTimer = setTimeout(loadCandidates, 250);
  });

  document.getElementById("recOfferStatusFilter")?.addEventListener("change", loadOffers);
  document.getElementById("recOfferSearch")?.addEventListener("input", () => {
    clearTimeout(state._offerTimer);
    state._offerTimer = setTimeout(loadOffers, 250);
  });

  document.getElementById("recShortlistSearch")?.addEventListener("input", renderShortlisted);
  document.getElementById("recShortlistContractFilter")?.addEventListener("change", renderShortlisted);

  document.getElementById("recJobDepartmentSelect")?.addEventListener("change", (e) => {
    const opt = e.target.selectedOptions?.[0];
    if (opt?.dataset?.name) {
      document.getElementById("recJobDepartmentText").value = opt.dataset.name;
    }
  });

  // Submit Job Post
  document.getElementById("recJobForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("recJobError");
    errBox.classList.add("hidden");

    const id = document.getElementById("recJobId").value;
    const deptSelect = document.getElementById("recJobDepartmentSelect");
    const payload = {
      title: document.getElementById("recJobTitle").value.trim(),
      department_id: deptSelect.value ? Number(deptSelect.value) : null,
      department: document.getElementById("recJobDepartmentText").value.trim(),
      headcount: Number(document.getElementById("recJobHeadcount").value || 1),
      salary_min: document.getElementById("recJobSalaryMin").value || null,
      salary_max: document.getElementById("recJobSalaryMax").value || null,
      ...(id ? {} : { status: document.getElementById("recJobStatus").value }),
      jd_description: document.getElementById("recJobJd").value.trim(),
      device_kit_json: document
        .getElementById("recJobDeviceKit")
        .value.split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    };

    if (!payload.title || (!payload.department && !payload.department_id) || !payload.jd_description) {
      errBox.textContent = "Vui lòng nhập đầy đủ Tiêu đề, Phòng ban và Mô tả công việc (JD).";
      errBox.classList.remove("hidden");
      return;
    }

    const btn = document.getElementById("btnSaveRecJob");
    btn.disabled = true;
    try {
      if (id) {
        await api.put(`/api/recruitment/job-posts/${id}`, payload);
        showToast("Đã cập nhật tin tuyển dụng.");
      } else {
        await api.post("/api/recruitment/job-posts", payload);
        showToast("Đã tạo tin tuyển dụng mới.");
      }
      closeModal("modal-rec-job");
      await loadJobPosts();
    } catch (err) {
      errBox.textContent = err?.response?.data?.message || "Không thể lưu tin tuyển dụng.";
      errBox.classList.remove("hidden");
    } finally {
      btn.disabled = false;
    }
  });

  // Continuous auto-parse CV queue: Gemini AI reads each uploaded CV and auto-fills its form continuously
  const runContinuousAutoParse = async (forceAll = false) => {
    if (state.isAutoParsingQueue || state.isBatchUploading) return;
    if (forceAll) {
      state.selectedCvFiles.forEach((item) => {
        if (item.status !== "done") {
          item.parseStatus = "pending";
          item.parseMessage = "";
        }
      });
    }

    const statusBox = document.getElementById("recCvParseStatus");
    const reparseBtn = document.getElementById("btnRecReparseCv");
    const errBox = document.getElementById("recCvError");

    if (!state.selectedCvFiles.some((x) => x.parseStatus === "pending")) return;

    state.isAutoParsingQueue = true;
    errBox?.classList.add("hidden");
    if (reparseBtn) reparseBtn.disabled = true;

    let parsedOk = 0;
    let notCvTotal = 0;
    let failedTotal = 0;

    try {
      while (true) {
        const nextIdx = state.selectedCvFiles.findIndex((x) => x.parseStatus === "pending");
        if (nextIdx === -1) break;
        const item = state.selectedCvFiles[nextIdx];
        const totalFiles = state.selectedCvFiles.length;
        const currentPos = nextIdx + 1;

        item.parseStatus = "parsing";
        item.parseMessage = "";
        renderCvFileQueue();

        if (statusBox) {
          statusBox.className =
            "mt-2 p-2.5 rounded-lg text-xs font-medium border bg-blue-50 text-blue-700 border-blue-200 flex items-center gap-2";
          statusBox.innerHTML = `<span class="w-3.5 h-3.5 rounded-full border-2 border-blue-600 border-t-transparent animate-spin shrink-0"></span><span>Gemini AI đang đọc &amp; tự điền form CV ${currentPos}/${totalFiles}: ${esc(item.file.name)}...</span>`;
          statusBox.classList.remove("hidden");
        }

        const fd = new FormData();
        fd.append("cv_file", item.file);

        try {
          const res = await api.post("/api/recruitment/candidates/parse-cv", fd, {
            headers: { "Content-Type": undefined },
            timeout: 120000,
          });
          const d = res.data?.data || {};
          item.form = {
            full_name: d.full_name || "",
            phone: d.phone || "",
            email: d.email || "",
            expected_salary:
              d.expected_salary !== null && d.expected_salary !== undefined ? String(d.expected_salary) : "",
            available_date: d.available_date || "",
          };
          item.parseStatus = "parsed";
          parsedOk += 1;

          // Đồng bộ vào form đơn nếu đang ở chế độ 1 file
          if (state.selectedCvFiles.length === 1 && state.selectedCvFiles[0]?.key === item.key) {
            document.getElementById("recCvFullName").value = item.form.full_name;
            document.getElementById("recCvPhone").value = item.form.phone;
            document.getElementById("recCvEmail").value = item.form.email;
            document.getElementById("recCvSalary").value = item.form.expected_salary;
            document.getElementById("recCvAvailableDate").value = item.form.available_date;
          }
        } catch (err) {
          const isNotCv = err?.response?.status === 422;
          const errMsg =
            err?.response?.data?.message ||
            "Không thể tự đọc CV bằng Gemini AI. Bạn vẫn có thể nhập tay hoặc bấm Lưu.";
          item.parseStatus = isNotCv ? "not_cv" : "parse_error";
          item.parseMessage = errMsg;
          if (isNotCv) {
            notCvTotal += 1;
            showToast(`${item.file.name}: ${errMsg}`, true);
          } else {
            failedTotal += 1;
          }
        } finally {
          renderCvFileQueue();
        }
      }

      if (statusBox && state.selectedCvFiles.length > 0) {
        if (notCvTotal > 0 && parsedOk === 0) {
          const firstMsg =
            state.selectedCvFiles.find((x) => x.parseStatus === "not_cv")?.parseMessage ||
            "File tải lên không phải là CV / hồ sơ ứng tuyển.";
          statusBox.className =
            "mt-2 p-2.5 rounded-lg text-xs font-semibold border bg-rose-50 text-rose-700 border-rose-200";
          statusBox.textContent = `⛔ ${firstMsg}`;
        } else if (parsedOk > 0) {
          statusBox.className =
            "mt-2 p-2.5 rounded-lg text-xs font-medium border bg-emerald-50 text-emerald-700 border-emerald-200";
          statusBox.textContent = `✅ Gemini AI đã đọc & tự điền form xong ${parsedOk} CV${notCvTotal ? ` (phát hiện ${notCvTotal} file không phải CV sẽ bỏ qua)` : ""}${failedTotal ? `, ${failedTotal} file cần nhập tay` : ""}.`;
        } else if (failedTotal > 0) {
          statusBox.className =
            "mt-2 p-2.5 rounded-lg text-xs font-medium border bg-amber-50 text-amber-800 border-amber-200";
          statusBox.textContent = "⚠️ Không thể tự đọc CV bằng Gemini AI. Bạn vẫn có thể nhập tay hoặc bấm Lưu.";
        }
      }
    } finally {
      state.isAutoParsingQueue = false;
      if (reparseBtn) reparseBtn.disabled = false;
      renderCvFileQueue();
    }
  };

  const addCvFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;

    const errBox = document.getElementById("recCvError");
    errBox?.classList.add("hidden");
    const rejected = [];

    for (const file of incoming) {
      const ext = `.${String(file.name.split(".").pop() || "").toLowerCase()}`;
      if (!ALLOWED_CV_EXTS.includes(ext)) {
        rejected.push(`${file.name} (định dạng không hỗ trợ)`);
        continue;
      }
      if (file.size > MAX_CV_FILE_BYTES) {
        rejected.push(`${file.name} (vượt quá 10MB)`);
        continue;
      }
      const key = `${file.name}__${file.size}__${file.lastModified}`;
      if (!state.selectedCvFiles.some((x) => x.key === key)) {
        state.selectedCvFiles.push({
          key,
          file,
          parseStatus: "pending",
          parseMessage: "",
          status: "pending",
          detail: "",
          form: {
            full_name: "",
            phone: "",
            email: "",
            expected_salary: "",
            available_date: "",
          },
        });
      }
    }

    if (rejected.length && errBox) {
      errBox.textContent = `Bỏ qua ${rejected.length} file không hợp lệ: ${rejected.slice(0, 3).join(", ")}${rejected.length > 3 ? "..." : ""}`;
      errBox.classList.remove("hidden");
    }

    renderCvFileQueue();
    void runContinuousAutoParse(false);
  };

  document.getElementById("recCvFile")?.addEventListener("change", (e) => {
    addCvFiles(e.target.files);
    e.target.value = "";
  });

  const dropzone = document.getElementById("recCvDropzone");
  if (dropzone) {
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("border-primary", "bg-primary/5");
    });
    dropzone.addEventListener("dragleave", () => {
      dropzone.classList.remove("border-primary", "bg-primary/5");
    });
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("border-primary", "bg-primary/5");
      if (!state.isBatchUploading && e.dataTransfer?.files?.length) {
        addCvFiles(e.dataTransfer.files);
      }
    });
  }

  document.getElementById("btnRecClearCvFiles")?.addEventListener("click", () => {
    if (state.isBatchUploading) return;
    state.selectedCvFiles = [];
    document.getElementById("recCvParseStatus")?.classList.add("hidden");
    document.getElementById("recCvBatchProgress")?.classList.add("hidden");
    renderCvFileQueue();
  });

  document.getElementById("btnRecReparseCv")?.addEventListener("click", () => {
    void runContinuousAutoParse(true);
  });

  // Submit CV Upload & AI (supports single CV and multi-file batch AI scoring)
  document.getElementById("recCvForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.isBatchUploading) return;

    const errBox = document.getElementById("recCvError");
    errBox.classList.add("hidden");

    const jobPostId = document.getElementById("recCvJobPost").value;
    const autoEvaluate = document.getElementById("recCvAutoAi").checked;
    const filesCount = state.selectedCvFiles.length;

    if (!jobPostId) {
      errBox.textContent = "Vui lòng chọn tin tuyển dụng.";
      errBox.classList.remove("hidden");
      return;
    }

    // BATCH MODE: 2+ CV files
    if (filesCount > 1) {
      const toProcess = state.selectedCvFiles.filter(
        (item) => item.status !== "done" && item.parseStatus !== "not_cv",
      );
      if (!toProcess.length) {
        const msg = "Không có file CV hợp lệ nào để tải lên (tất cả file đều không phải CV hoặc đã xử lý).";
        errBox.textContent = msg;
        errBox.classList.remove("hidden");
        showToast(msg, true);
        return;
      }

      state.isBatchUploading = true;
      const btn = document.getElementById("btnSaveRecCv");
      const progressBox = document.getElementById("recCvBatchProgress");
      const progressText = document.getElementById("recCvBatchProgressText");
      const progressPct = document.getElementById("recCvBatchProgressPct");
      const progressBar = document.getElementById("recCvBatchProgressBar");

      btn.disabled = true;
      btn.innerHTML = `<span class="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin"></span><span>Đang upload &amp; chấm AI hàng loạt...</span>`;
      progressBox?.classList.remove("hidden");

      const updateProgress = (done, total) => {
        const pct = total ? Math.round((done / total) * 100) : 0;
        if (progressText) progressText.textContent = `Đã xử lý ${done} / ${total} CV...`;
        if (progressPct) progressPct.textContent = `${pct}%`;
        if (progressBar) progressBar.style.width = `${pct}%`;
      };

      toProcess.forEach((item) => {
        item.status = "pending";
        item.detail = "";
      });
      const total = toProcess.length;
      let completed = 0;
      let succeeded = 0;
      let warned = 0;
      let failed = 0;

      updateProgress(0, total);
      renderCvFileQueue();

      const queue = [...toProcess];
      const concurrency = Math.min(2, queue.length);

      const worker = async () => {
        while (queue.length) {
          const item = queue.shift();
          if (!item) break;
          item.status = "processing";
          item.detail = "";
          renderCvFileQueue();

          const f = item.form || {};
          const fd = new FormData();
          fd.append("job_post_id", jobPostId);
          if (f.full_name) fd.append("full_name", String(f.full_name).trim());
          if (f.phone) fd.append("phone", String(f.phone).trim());
          if (f.email) fd.append("email", String(f.email).trim());
          if (f.expected_salary) fd.append("expected_salary", String(f.expected_salary).trim());
          if (f.available_date) fd.append("available_date", String(f.available_date).trim());
          fd.append("auto_evaluate", autoEvaluate ? "true" : "false");
          fd.append("cv_file", item.file);

          try {
            const res = await api.post("/api/recruitment/candidates", fd, {
              headers: { "Content-Type": undefined },
              timeout: 120000,
            });
            const cand = res.data?.data;
            if (res.data?.ai_warning) {
              item.status = "warning";
              item.detail = `${cand?.full_name || "Đã lưu"} · Chưa chấm AI`;
              warned += 1;
            } else {
              item.status = "done";
              const scoreLabel =
                cand?.ai_score !== null && cand?.ai_score !== undefined
                  ? `${cand.ai_score}/100`
                  : "Đã lưu";
              item.detail = `${scoreLabel} · ${cand?.full_name || "Ứng viên"}`;
              succeeded += 1;
            }
          } catch (err) {
            item.status = "error";
            item.detail = err?.response?.data?.message || "Lỗi tải lên";
            failed += 1;
          } finally {
            completed += 1;
            updateProgress(completed, total);
            renderCvFileQueue();
          }
        }
      };

      try {
        await Promise.all(Array.from({ length: concurrency }, worker));
        switchTab("candidates");
        await Promise.all([loadCandidates(), loadJobPosts()]);

        const skippedNonCv = state.selectedCvFiles.filter((x) => x.parseStatus === "not_cv").length;
        const summary = `Hoàn tất ${succeeded + warned}/${total} CV${warned ? ` (${warned} cảnh báo AI)` : ""}${skippedNonCv ? `, bỏ qua ${skippedNonCv} file không phải CV` : ""}${failed ? `, ${failed} lỗi` : ""}.`;
        showToast(summary, failed > 0 && succeeded + warned === 0);

        if (failed === 0 && skippedNonCv === 0) {
          closeModal("modal-rec-cv");
        } else {
          errBox.textContent = `${summary} Bạn có thể đóng hộp thoại hoặc xử lý các file còn lại.`;
          errBox.classList.remove("hidden");
        }
      } finally {
        state.isBatchUploading = false;
        btn.disabled = false;
        renderCvFileQueue();
      }
      return;
    }

    // SINGLE MODE: 0 or 1 CV file
    const singleItem = state.selectedCvFiles[0] || null;
    if (singleItem?.parseStatus === "not_cv") {
      const msg = singleItem.parseMessage || "File tải lên không phải là CV / hồ sơ ứng tuyển.";
      errBox.textContent = msg;
      errBox.classList.remove("hidden");
      showToast(msg, true);
      return;
    }
    const file = singleItem?.file || null;
    const fullName = document.getElementById("recCvFullName").value.trim();
    const cvText = document.getElementById("recCvText").value.trim();

    if (!file && !fullName && !cvText) {
      errBox.textContent = "Vui lòng chọn file CV hoặc nhập thông tin ứng viên.";
      errBox.classList.remove("hidden");
      return;
    }

    const fd = new FormData();
    fd.append("job_post_id", jobPostId);
    fd.append("full_name", fullName);
    fd.append("phone", document.getElementById("recCvPhone").value.trim());
    fd.append("email", document.getElementById("recCvEmail").value.trim());
    fd.append("expected_salary", document.getElementById("recCvSalary").value.trim());
    fd.append("available_date", document.getElementById("recCvAvailableDate").value);
    fd.append("cv_text", cvText);
    fd.append("auto_evaluate", autoEvaluate ? "true" : "false");
    if (file) fd.append("cv_file", file);

    const btn = document.getElementById("btnSaveRecCv");
    btn.disabled = true;
    const oldHtml = btn.innerHTML;
    btn.innerHTML = `<span class="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin"></span><span>Gemini AI đang phân tích...</span>`;
    try {
      const res = await api.post("/api/recruitment/candidates", fd, {
        headers: { "Content-Type": undefined },
        timeout: 120000,
      });
      closeModal("modal-rec-cv");
      showToast(res.data?.message || "Đã lưu hồ sơ ứng viên.", Boolean(res.data?.ai_warning));
      switchTab("candidates");
      await Promise.all([loadCandidates(), loadJobPosts()]);
    } catch (err) {
      const msg = err?.response?.data?.message || "Không thể tải lên CV.";
      errBox.textContent = msg;
      errBox.classList.remove("hidden");
      showToast(msg, true);
    } finally {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  });

  // Gemini Vision CCCD Scan (hỗ trợ 1 hoặc 2 ảnh: mặt trước & mặt sau)
  const runScanCccd = async () => {
    const files = [state.cccdFiles.front, state.cccdFiles.back].filter(Boolean);
    if (!files.length) return;

    const btn = document.getElementById("btnRecRunScanCccd");
    const label = document.getElementById("recCccdScanLabel");
    const hint = document.getElementById("recCccdScanHint");
    const errBox = document.getElementById("recOfferError");
    errBox?.classList.add("hidden");

    if (btn) btn.disabled = true;
    if (label) label.textContent = "Đang quét Gemini Vision...";
    if (hint) {
      hint.textContent = `Đang gửi ${files.length} ảnh CCCD lên Gemini Vision để trích xuất thông tin...`;
    }

    const fd = new FormData();
    files.forEach((f) => fd.append("cccd_images", f));
    try {
      const res = await api.post("/api/recruitment/offers/scan-cccd", fd, {
        headers: { "Content-Type": undefined },
        timeout: 120000,
      });
      const d = res.data?.data || {};
      if (d.id_card_number) document.getElementById("recOfferIdCard").value = d.id_card_number;
      if (d.id_card_issue_date) document.getElementById("recOfferIdIssueDate").value = d.id_card_issue_date;
      if (d.id_card_place) document.getElementById("recOfferIdPlace").value = d.id_card_place;
      if (d.permanent_address) document.getElementById("recOfferAddress").value = d.permanent_address;
      if (hint) {
        hint.textContent = `✅ Đã tự động điền thông tin từ ${files.length} ảnh CCCD. Vui lòng kiểm tra lại trước khi lưu.`;
      }
      showToast(res.data?.message || "Quét CCCD bằng Gemini Vision thành công!");
    } catch (err) {
      if (hint) {
        hint.textContent = "⚠️ Quét CCCD thất bại. Bạn vẫn có thể nhập thủ công các trường bên dưới.";
      }
      const msg = err?.response?.data?.message || "Lỗi gọi Gemini Vision.";
      if (errBox) {
        errBox.textContent = msg;
        errBox.classList.remove("hidden");
      }
      showToast(msg, true);
    } finally {
      if (btn) btn.disabled = false;
      if (label) label.textContent = "Quét CCCD bằng AI";
    }
  };

  document.getElementById("recCccdFileInput")?.addEventListener("change", (e) => {
    const picked = Array.from(e.target.files || []).filter((f) => f.type.startsWith("image/")).slice(0, 2);
    e.target.value = "";
    if (!picked.length) return;
    if (picked.length === 2) {
      renderCccdSlotPreview("front", picked[0]);
      renderCccdSlotPreview("back", picked[1]);
    } else if (!state.cccdFiles.front) {
      renderCccdSlotPreview("front", picked[0]);
    } else {
      renderCccdSlotPreview("back", picked[0]);
    }
    void runScanCccd();
  });

  document.getElementById("recCccdFrontInput")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    renderCccdSlotPreview("front", file);
    if (state.cccdFiles.front && state.cccdFiles.back) {
      void runScanCccd();
    } else {
      const hint = document.getElementById("recCccdScanHint");
      if (hint) hint.textContent = "Đã chọn ảnh mặt trước. Chọn thêm ảnh mặt sau để tự động quét cả 2 mặt, hoặc bấm 'Quét CCCD bằng AI'.";
    }
  });

  document.getElementById("recCccdBackInput")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    renderCccdSlotPreview("back", file);
    if (state.cccdFiles.front && state.cccdFiles.back) {
      void runScanCccd();
    } else {
      const hint = document.getElementById("recCccdScanHint");
      if (hint) hint.textContent = "Đã chọn ảnh mặt sau. Chọn thêm ảnh mặt trước để tự động quét cả 2 mặt, hoặc bấm 'Quét CCCD bằng AI'.";
    }
  });

  document.getElementById("btnRecRunScanCccd")?.addEventListener("click", () => {
    void runScanCccd();
  });

  // Submit Offer
  document.getElementById("recOfferForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("recOfferError");
    errBox.classList.add("hidden");

    const id = document.getElementById("recOfferId").value;
    const payload = {
      candidate_id: Number(document.getElementById("recOfferCandidate").value),
      salary: Number(document.getElementById("recOfferSalary").value),
      start_date: document.getElementById("recOfferStartDate").value,
      contract_type: document.getElementById("recOfferContractType").value,
      id_card_number: document.getElementById("recOfferIdCard").value.trim(),
      id_card_issue_date: document.getElementById("recOfferIdIssueDate").value || null,
      id_card_place: document.getElementById("recOfferIdPlace").value.trim(),
      permanent_address: document.getElementById("recOfferAddress").value.trim(),
      bank_account: document.getElementById("recOfferBankAccount").value.trim(),
      bank_name: document.getElementById("recOfferBankName").value.trim(),
      tax_code: document.getElementById("recOfferTaxCode").value.trim(),
    };

    if (!payload.candidate_id || !payload.salary || !payload.start_date) {
      errBox.textContent = "Vui lòng nhập đầy đủ Ứng viên, Mức lương và Ngày nhận việc.";
      errBox.classList.remove("hidden");
      return;
    }

    const btn = document.getElementById("btnSaveRecOffer");
    btn.disabled = true;
    try {
      if (id) {
        await api.put(`/api/recruitment/offers/${id}`, payload);
        showToast("Đã cập nhật thông tin Offer.");
      } else {
        await api.post("/api/recruitment/offers", payload);
        showToast("Đã tạo Offer (Chờ ứng viên xác nhận). Vui lòng xác nhận đồng ý khi ứng viên chấp thuận.");
      }
      closeModal("modal-rec-offer");
      await Promise.all([loadOffers(), loadCandidates()]);
      if (!id) {
        switchTab("offers");
      }
    } catch (err) {
      errBox.textContent = err?.response?.data?.message || "Không thể lưu Offer.";
      errBox.classList.remove("hidden");
    } finally {
      btn.disabled = false;
    }
  });

  // Interview mode toggle
  document.getElementById("recIntMode")?.addEventListener("change", updateInterviewLocationUi);

  // Submit Interview Invitation & Send Email
  const handleInterviewSubmit = async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("recIntError");
    const showInterviewError = (msg) => {
      if (errBox) {
        errBox.textContent = msg;
        errBox.classList.remove("hidden");
        errBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      showToast(msg, true);
    };

    errBox?.classList.add("hidden");

    const candidateId = document.getElementById("recIntCandidateId")?.value;
    const payload = {
      email: document.getElementById("recIntEmail")?.value.trim() || "",
      interview_date: document.getElementById("recIntDate")?.value || "",
      interview_time: document.getElementById("recIntTime")?.value || "",
      interview_mode: document.getElementById("recIntMode")?.value || "offline",
      interview_location: document.getElementById("recIntLocation")?.value.trim() || "",
      interviewer: document.getElementById("recIntInterviewer")?.value.trim() || "",
      note: document.getElementById("recIntNote")?.value.trim() || "",
    };

    if (!candidateId) {
      showInterviewError("Không xác định được ứng viên cần mời phỏng vấn. Vui lòng đóng và mở lại.");
      return;
    }
    if (!payload.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
      showInterviewError("Vui lòng nhập địa chỉ email ứng viên hợp lệ.");
      return;
    }
    if (!payload.interview_date || !payload.interview_time) {
      showInterviewError("Vui lòng chọn đầy đủ Ngày và Giờ phỏng vấn.");
      return;
    }
    if (!payload.interview_location) {
      showInterviewError(
        payload.interview_mode === "online"
          ? "Vui lòng nhập Link phỏng vấn trực tuyến."
          : "Vui lòng nhập Địa điểm đến phỏng vấn.",
      );
      return;
    }

    const btn = document.getElementById("btnSendRecInterview");
    if (btn) btn.disabled = true;
    const oldHtml = btn ? btn.innerHTML : "";
    if (btn) {
      btn.innerHTML = `<span class="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin"></span><span>Đang gửi email...</span>`;
    }
    try {
      const res = await api.post(`/api/recruitment/candidates/${candidateId}/invite-interview`, payload);
      cleanupBulkQueueIds([Number(candidateId)]);
      closeModal("modal-rec-interview");
      showToast(res.data?.message || "Đã gửi email mời phỏng vấn thành công.");
      await loadCandidates();
    } catch (err) {
      console.error("Lỗi gửi email mời phỏng vấn:", err);
      const status = err?.response?.status;
      const msg =
        err?.response?.data?.message ||
        (status === 404
          ? "Không tìm thấy API gửi email mời phỏng vấn (404). Vui lòng khởi động lại server backend."
          : err?.message || "Không thể gửi email mời phỏng vấn.");
      showInterviewError(msg);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = oldHtml;
      }
    }
  };

  document.getElementById("recInterviewForm")?.addEventListener("submit", handleInterviewSubmit);

  // Bulk Interview Invitation (Unified Queue: AI > 80 + manual additions - exclusions)
  document.getElementById("btnRecBulkInviteOver80")?.addEventListener("click", openBulkInterviewModal);
  document.getElementById("recBulkIntMode")?.addEventListener("change", updateBulkInterviewLocationUi);

  document.getElementById("recBulkIntSelectAll")?.addEventListener("change", (e) => {
    const candidates = getBulkInviteQueueCandidates();
    const validCandidates = candidates.filter((c) => isValidEmail(c.email));
    if (e.target.checked) {
      validCandidates.forEach((c) => state.bulkInviteSelectedIds.add(c.id));
    } else {
      state.bulkInviteSelectedIds.clear();
    }
    renderBulkInterviewCandidateList(candidates);
  });

  document.getElementById("recBulkInterviewForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.isBulkInviting) return;

    const errBox = document.getElementById("recBulkIntError");
    const resBox = document.getElementById("recBulkIntResult");
    const showBulkError = (msg) => {
      if (errBox) {
        errBox.textContent = msg;
        errBox.classList.remove("hidden");
        errBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      showToast(msg, true);
    };

    errBox?.classList.add("hidden");
    resBox?.classList.add("hidden");

    const selectedIds = [...state.bulkInviteSelectedIds];
    if (!selectedIds.length) {
      showBulkError("Vui lòng chọn ít nhất 1 ứng viên có email hợp lệ để gửi thư mời phỏng vấn.");
      return;
    }

    const payload = {
      skip_score_filter: true,
      candidate_ids: selectedIds,
      interview_date: document.getElementById("recBulkIntDate")?.value || "",
      interview_time: document.getElementById("recBulkIntTime")?.value || "",
      interview_mode: document.getElementById("recBulkIntMode")?.value || "offline",
      interview_location: document.getElementById("recBulkIntLocation")?.value.trim() || "",
      interviewer: document.getElementById("recBulkIntInterviewer")?.value.trim() || "",
      note: document.getElementById("recBulkIntNote")?.value.trim() || "",
    };

    if (!payload.interview_date || !payload.interview_time) {
      showBulkError("Vui lòng chọn đầy đủ Ngày và Giờ phỏng vấn.");
      return;
    }
    if (!payload.interview_location) {
      showBulkError(
        payload.interview_mode === "online"
          ? "Vui lòng nhập Link phỏng vấn trực tuyến."
          : "Vui lòng nhập Địa điểm đến phỏng vấn.",
      );
      return;
    }

    state.isBulkInviting = true;
    updateBatchEvalButtons();
    const btn = document.getElementById("btnSendRecBulkInterview");
    if (btn) btn.disabled = true;
    const oldHtml = btn ? btn.innerHTML : "";
    if (btn) {
      btn.innerHTML = `<span class="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin"></span><span>Đang gửi ${selectedIds.length} email...</span>`;
    }

    try {
      const res = await api.post("/api/recruitment/candidates/bulk-invite-interview", payload, {
        timeout: 180000,
      });
      const summary = res.data?.summary || {};
      const sent = Array.isArray(res.data?.sent) ? res.data.sent : [];
      const skipped = Array.isArray(res.data?.skipped) ? res.data.skipped : [];
      const failed = Array.isArray(res.data?.failed) ? res.data.failed : [];

      if (sent.length) {
        cleanupBulkQueueIds(sent.map((x) => x.id));
      }

      showToast(
        res.data?.message || `Đã gửi email mời phỏng vấn cho ${sent.length} ứng viên.`,
        failed.length > 0 && sent.length === 0,
      );

      await loadCandidates();

      if (failed.length === 0 && skipped.length === 0) {
        closeModal("modal-rec-bulk-interview");
      } else if (resBox) {
        const lines = [
          `<div class="font-bold">Kết quả gửi email hàng loạt: Thành công ${summary.sent_count || sent.length}/${summary.eligible_count || selectedIds.length}</div>`,
        ];
        if (skipped.length) {
          lines.push(
            `<div class="text-amber-800"><strong>Bỏ qua (${skipped.length}):</strong> ${skipped
              .map((x) => `${esc(x.full_name)} (${esc(x.reason)})`)
              .join("; ")}</div>`,
          );
        }
        if (failed.length) {
          lines.push(
            `<div class="text-rose-700"><strong>Gửi lỗi (${failed.length}):</strong> ${failed
              .map((x) => `${esc(x.full_name)}: ${esc(x.reason)}`)
              .join("; ")}</div>`,
          );
        }
        resBox.innerHTML = lines.join("");
        resBox.classList.remove("hidden");

        const remaining = getBulkInviteQueueCandidates();
        state.bulkInviteSelectedIds = new Set(
          remaining.filter((c) => isValidEmail(c.email)).map((c) => c.id),
        );
        updateBulkInterviewSummaryBanner(remaining);
        renderBulkInterviewCandidateList(remaining);
      }
    } catch (err) {
      console.error("Lỗi gửi email mời phỏng vấn hàng loạt:", err);
      const status = err?.response?.status;
      const msg =
        err?.response?.data?.message ||
        (status === 404
          ? "Không tìm thấy API gửi email hàng loạt (404). Vui lòng khởi động lại server backend."
          : err?.message || "Không thể gửi email mời phỏng vấn hàng loạt.");
      showBulkError(msg);
    } finally {
      state.isBulkInviting = false;
      updateBatchEvalButtons();
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = oldHtml;
      }
    }
  });
};

export const initRecruitment = async (user = getCurrentUser(), initialTab = "jobs") => {
  if (!user) {
    logout();
    return;
  }
  state.user = user;
  ensureViewMounted();
  if (!window.__HRM_SPA__) setupShell(user);
  bindEvents();
  switchTab(["jobs", "candidates", "offers", "shortlisted"].includes(initialTab) ? initialTab : "jobs");
  await Promise.all([loadDepartments(), loadJobPosts(), loadCandidates(), loadOffers()]);
};
