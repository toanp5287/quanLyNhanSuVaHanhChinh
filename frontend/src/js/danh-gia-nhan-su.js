import evaluationApi from "../services/evaluation.service.js";
import { getCurrentUser } from "../services/auth.service.js";
import { getEffectiveUser } from "../utils/rbac.js";

const PILLARS = [
  { key: "BAU", label: "Vận hành (BAU)", icon: "work_history" },
  { key: "PROJECT_OKR", label: "Dự án & OKR", icon: "rocket_launch" },
  { key: "BUSINESS_OUTPUT", label: "Đầu ra / Doanh số", icon: "trending_up" },
  { key: "DISCIPLINE", label: "Kỷ luật & Chuyên cần", icon: "verified_user" },
  { key: "COMPETENCY", label: "Năng lực (BARS)", icon: "psychology" },
];

const STATUS_BADGES = {
  GOAL_SETTING: { label: "Thiết lập mục tiêu", cls: "bg-slate-100 text-slate-700 border-slate-200" },
  GOAL_LOCKED: { label: "Đã khóa mục tiêu", cls: "bg-blue-50 text-blue-700 border-blue-200" },
  SELF_SUBMITTED: { label: "Đã tự đánh giá", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  MANAGER_DRAFT: { label: "QL đã chấm nháp", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  IN_CALIBRATION: { label: "Đang hiệu chuẩn", cls: "bg-purple-50 text-purple-700 border-purple-200" },
  FINALIZED: { label: "Đã chốt sổ", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
};

const GRADE_BADGES = {
  S: "bg-emerald-600 text-white",
  A: "bg-primary text-white",
  B: "bg-sky-100 text-sky-800",
  C: "bg-amber-100 text-amber-800",
  D: "bg-error-container text-on-error-container",
};

const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const toast = (message, type = "info") => {
  const existing = document.getElementById("eval-toast");
  if (existing) existing.remove();
  const colors = {
    success: "bg-emerald-600 text-white",
    error: "bg-red-600 text-white",
    info: "bg-slate-800 text-white",
  };
  const el = document.createElement("div");
  el.id = "eval-toast";
  el.className = `fixed bottom-6 right-6 z-[300] max-w-md px-4 py-3 rounded-xl shadow-xl text-sm font-medium flex items-center gap-2 ${colors[type] || colors.info}`;
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4200);
};

export function initDanhGiaNhanSu(rawUser) {
  const user = getEffectiveUser(rawUser || getCurrentUser());
  const main = document.querySelector("main");
  if (!main || !user) return;

  const roleId = String(user.role_id || "").toUpperCase();
  const isCalibrator = ["HR_ADMIN", "DIRECTOR", "SUPER_ADMIN"].includes(roleId);
  const isManager = ["MANAGER", "HR_ADMIN", "DIRECTOR", "SUPER_ADMIN"].includes(roleId);

  const state = {
    activeTab: isCalibrator ? "calibration" : isManager ? "manager" : "personal",
    rewardSubTab: "rewards",
    meta: { departments: [], positions: [], employees: [] },
    templates: [],
    cycles: [],
    selectedCycleId: null,
    selectedDeptFilter: "",
    onlyAnomalies: false,
    records: [],
    selectedRecordId: null,
    recordDetail: null,
    calibrationBoard: null,
    rewards: [],
    promotions: [],
  };

  const renderTabs = () => {
    const tabs = [
      { id: "personal", label: "Phiếu cá nhân & 360°", icon: "assignment_ind", show: true },
      { id: "manager", label: "Chấm nháp Quản lý", icon: "fact_check", show: isManager },
      { id: "calibration", label: "Hiệu chuẩn & Cờ bất thường", icon: "tune", show: isCalibrator },
      { id: "rewards_promo", label: "Khen thưởng & Thăng chức", icon: "military_tech", show: isManager },
      { id: "config", label: "Cấu hình Template & Kỳ", icon: "settings", show: isCalibrator },
    ].filter((t) => t.show);

    return tabs
      .map((t) => {
        const active = state.activeTab === t.id;
        return `
          <button
            data-eval-tab="${t.id}"
            class="px-4 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition-all ${
              active
                ? "bg-primary text-white shadow-sm"
                : "bg-white text-on-surface-variant border border-outline-variant/60 hover:bg-surface-container-low"
            }"
          >
            <span class="material-symbols-outlined text-[18px]">${t.icon}</span>
            <span>${t.label}</span>
          </button>`;
      })
      .join("");
  };

  const renderShell = () => {
    const cycleOptions = state.cycles
      .map(
        (c) =>
          `<option value="${c.id}" ${Number(state.selectedCycleId) === Number(c.id) ? "selected" : ""}>${esc(c.cycle_code)} — ${esc(c.name)} (${esc(c.status)})</option>`,
      )
      .join("");

    main.innerHTML = `
      <div class="max-w-[1440px] mx-auto px-4 md:px-6 py-6 space-y-5">
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white rounded-2xl border border-outline-variant/60 p-5 shadow-xs">
          <div>
            <div class="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary bg-primary/10 px-3 py-1 rounded-full mb-2">
              <span class="material-symbols-outlined text-[15px]">shield</span>
              Anti-Gaming Evaluation Engine
            </div>
            <h1 class="text-xl md:text-2xl font-bold text-on-surface">Đánh giá nhân sự, Khen thưởng & Thăng chức</h1>
            <p class="text-sm text-on-surface-variant mt-0.5">
              Dữ liệu kỷ luật & dự án kéo tự động (read-only), Blind Review, chốt chặn Hard Gate và hiệu chuẩn có giải trình.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <select id="evalCycleSelect" class="rounded-xl border border-outline-variant px-3.5 py-2 text-sm bg-surface-container-lowest min-w-[260px]">
              ${cycleOptions || '<option value="">Chưa có kỳ đánh giá</option>'}
            </select>
            <button id="evalRefreshBtn" class="px-3.5 py-2 rounded-xl border border-outline-variant bg-white hover:bg-surface-container-low text-sm font-medium inline-flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[18px]">refresh</span> Làm mới
            </button>
          </div>
        </div>

        <div class="flex flex-wrap gap-2">${renderTabs()}</div>
        <div id="evalTabContent" class="space-y-5"></div>
      </div>

      <div id="evalModalRoot"></div>
    `;

    main.querySelectorAll("[data-eval-tab]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.activeTab = btn.dataset.evalTab;
        renderShell();
        await loadActiveTab();
      });
    });

    const cycleSel = document.getElementById("evalCycleSelect");
    cycleSel?.addEventListener("change", async (e) => {
      state.selectedCycleId = e.target.value ? Number(e.target.value) : null;
      state.selectedRecordId = null;
      state.recordDetail = null;
      await loadActiveTab();
    });

    document.getElementById("evalRefreshBtn")?.addEventListener("click", () => loadAll());
  };

  /* --------------------------------------------------------------------------
   * TAB 1: PHIẾU CÁ NHÂN & 360° (EMPLOYEE / SELF)
   * -------------------------------------------------------------------------- */
  const renderPersonalTab = () => {
    const root = document.getElementById("evalTabContent");
    if (!root) return;

    const myRecord = state.records.find(
      (r) => Number(r.employee_id) === Number(user.employee_id),
    );
    const detail = state.recordDetail;

    if (!myRecord) {
      root.innerHTML = `
        <div class="bg-white rounded-2xl border border-outline-variant/60 p-8 text-center">
          <span class="material-symbols-outlined text-4xl text-outline">assignment_late</span>
          <p class="mt-2 font-semibold text-on-surface">Chưa có phiếu đánh giá của bạn trong kỳ này.</p>
          <p class="text-sm text-on-surface-variant mt-1">Vui lòng chọn kỳ đánh giá khác hoặc liên hệ HR khởi tạo kỳ.</p>
        </div>`;
      return;
    }

    const rec = detail?.record || myRecord;
    const items = detail?.items || [];
    const sys = rec.system_metrics || {};
    const disc = sys.discipline || {};
    const proj = sys.project || {};
    const fb360 = detail?.feedback360 || {};
    const threshold = Number(rec.evidence_score_threshold || 85);
    const isFinalized = rec.status === "FINALIZED" || rec.is_payout_locked;
    const stBadge = STATUS_BADGES[rec.status] || { label: rec.status, cls: "bg-slate-100 text-slate-700" };

    const editableItems = items.filter((i) => !i.is_system_pulled);
    const empOptions = state.meta.employees
      .filter((e) => Number(e.id) !== Number(user.employee_id))
      .map((e) => `<option value="${e.id}">${esc(e.employee_code)} - ${esc(e.full_name)}</option>`)
      .join("");

    root.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold uppercase text-on-surface-variant">Trạng thái phiếu</span>
            <span class="px-2.5 py-1 rounded-full text-xs font-semibold border ${stBadge.cls}">${stBadge.label}</span>
          </div>
          <div class="flex items-baseline gap-3 pt-1">
            <span class="text-3xl font-bold text-primary">${rec.calibrated_score ?? rec.raw_total_score ?? 0}</span>
            <span class="text-sm text-on-surface-variant">/ 100 điểm</span>
            ${rec.final_grade ? `<span class="ml-auto px-3 py-1 rounded-lg text-sm font-bold ${GRADE_BADGES[rec.final_grade] || "bg-slate-200"}">Hạng ${rec.final_grade}</span>` : ""}
          </div>
          ${rec.hard_gate_capped_grade ? `<div class="mt-2 p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">🔒 Hard Gate khóa trần hạng ${rec.hard_gate_capped_grade}: ${esc(rec.hard_gate_reason)}</div>` : ""}
        </div>

        <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold uppercase text-on-surface-variant">Kỷ luật & Chuyên cần (Read-only)</span>
            <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700">Hệ thống kéo tự động</span>
          </div>
          <div class="text-2xl font-bold ${Number(rec.discipline_score) < 75 ? "text-red-600" : "text-emerald-700"}">${rec.discipline_score} / 100</div>
          <div class="text-xs text-on-surface-variant grid grid-cols-2 gap-1">
            <span>Đi muộn: <b>${disc.lateCount ?? 0}</b> lần</span>
            <span>Nghỉ KP: <b>${disc.absentDays ?? 0}</b> ngày</span>
            <span>Kỷ luật nhẹ: <b>${disc.minorDisciplineCount ?? 0}</b></span>
            <span>Kỷ luật nặng: <b class="${disc.severeDisciplineCount ? "text-red-600" : ""}">${disc.severeDisciplineCount ?? 0}</b></span>
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold uppercase text-on-surface-variant">Chỉ số Dự án VERIFIED_DONE (Read-only)</span>
            <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700">Chống lách hạn gốc</span>
          </div>
          <div class="text-2xl font-bold text-on-surface">${proj.verifiedCount ?? 0} task <span class="text-sm font-medium text-on-surface-variant">(${proj.totalDifficultyPoints ?? 0} điểm khó)</span></div>
          <div class="text-xs text-on-surface-variant grid grid-cols-2 gap-1">
            <span>Đúng hạn gốc: <b>${Math.round((proj.onTimeRate ?? 0) * 100)}%</b></span>
            <span>Tỷ lệ Rework: <b class="${(proj.reworkRate ?? 0) > 0.25 ? "text-red-600" : ""}">${Math.round((proj.reworkRate ?? 0) * 100)}%</b></span>
            <span>Task khó (≥5đ): <b>${proj.highDifficultyCount ?? 0}</b></span>
            <span>Điểm gợi ý HT: <b>${proj.systemSuggestedScore ?? "—"}</b></span>
          </div>
        </div>
      </div>

      <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-base font-bold text-on-surface">Tự đánh giá các mục tiêu & Đính kèm bằng chứng</h2>
            <p class="text-xs text-on-surface-variant">Quy tắc Evidence Guard: Mục nào chấm từ <b>${threshold} điểm trở lên</b> BẮT BUỘC phải gắn ít nhất 1 link bằng chứng.</p>
          </div>
          <button id="btnSyncMyRecord" class="px-3 py-1.5 rounded-xl border border-outline-variant text-xs font-semibold hover:bg-surface-container-low">Đồng bộ lại dữ liệu hệ thống</button>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-sm border-collapse">
            <thead>
              <tr class="border-b border-outline-variant/60 text-left text-xs uppercase text-on-surface-variant">
                <th class="py-2.5 pr-3">Trụ cột & Mục tiêu</th>
                <th class="py-2.5 px-2 text-center">Hệ số khó</th>
                <th class="py-2.5 px-2 w-28">Tự chấm</th>
                <th class="py-2.5 px-2">Link bằng chứng (mỗi dòng 1 URL)</th>
                <th class="py-2.5 pl-2">Nhận xét</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-outline-variant/40">
              ${editableItems
                .map((it) => {
                  const urls = (it.evidence_urls || []).join("\n");
                  const needEv = Number(it.self_score || 0) >= threshold && !urls.trim();
                  return `
                  <tr data-self-item-id="${it.id}">
                    <td class="py-3 pr-3 align-top">
                      <span class="inline-block text-[11px] font-semibold px-2 py-0.5 rounded bg-primary/10 text-primary mb-1">${esc(it.pillar_type)}</span>
                      <div class="font-semibold text-on-surface">${esc(it.title)}</div>
                      <div class="text-xs text-on-surface-variant">${esc(it.description || "")}</div>
                    </td>
                    <td class="py-3 px-2 text-center align-top font-mono font-semibold">${it.difficulty_weight}x</td>
                    <td class="py-3 px-2 align-top">
                      <input type="number" min="0" max="100" step="0.5" data-field="self_score" value="${it.self_score ?? ""}" ${isFinalized ? "disabled" : ""}
                        class="w-24 rounded-lg border border-outline-variant px-2.5 py-1.5 text-sm font-semibold" />
                      <div data-ev-warn class="text-[11px] text-red-600 mt-1 ${needEv ? "" : "hidden"}">Cần bằng chứng!</div>
                    </td>
                    <td class="py-3 px-2 align-top">
                      <textarea rows="2" data-field="evidence_urls" ${isFinalized ? "disabled" : ""} placeholder="https://jira.../TASK-01"
                        class="w-full min-w-[220px] rounded-lg border border-outline-variant px-2.5 py-1.5 text-xs">${esc(urls)}</textarea>
                    </td>
                    <td class="py-3 pl-2 align-top">
                      <textarea rows="2" data-field="self_comment" ${isFinalized ? "disabled" : ""} placeholder="Kết quả đạt được..."
                        class="w-full min-w-[180px] rounded-lg border border-outline-variant px-2.5 py-1.5 text-xs">${esc(it.self_comment || "")}</textarea>
                    </td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>

        <div class="flex flex-col md:flex-row gap-3 items-end justify-between pt-2">
          <div class="flex-1 w-full">
            <label class="block text-xs font-semibold text-on-surface-variant mb-1">Tóm tắt tự đánh giá kỳ này</label>
            <textarea id="selfSummaryInput" rows="2" ${isFinalized ? "disabled" : ""} class="w-full rounded-xl border border-outline-variant px-3 py-2 text-sm">${esc(rec.self_summary || "")}</textarea>
          </div>
          <button id="btnSubmitSelf" ${isFinalized ? "disabled" : ""} class="px-5 py-2.5 rounded-xl bg-primary text-white font-semibold text-sm hover:opacity-95 disabled:opacity-50">
            Nộp tự đánh giá
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-3">
          <h3 class="text-base font-bold text-on-surface">Ghi nhận đồng nghiệp (360° — Tách khỏi điểm thưởng)</h3>
          <p class="text-xs text-on-surface-variant">Phản hồi 360° được ẩn danh và chỉ phục vụ phát triển năng lực / xét thăng chức quản lý.</p>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <select id="fb360Target" class="rounded-xl border border-outline-variant px-3 py-2 text-sm">${empOptions}</select>
            <select id="fb360Type" class="rounded-xl border border-outline-variant px-3 py-2 text-sm">
              <option value="PEER_RECOGNITION">Ghi nhận hỗ trợ (PEER_RECOGNITION)</option>
              <option value="LEADERSHIP_READINESS">Sẵn sàng lãnh đạo (LEADERSHIP_READINESS)</option>
              <option value="SLA_ISSUE">Phản hồi bàn giao (SLA_ISSUE)</option>
            </select>
            <input id="fb360TaskCode" placeholder="Mã công việc (vd: TASK-101)" class="rounded-xl border border-outline-variant px-3 py-2 text-sm" />
            <input id="fb360Score" type="number" min="0" max="100" value="90" placeholder="Điểm (0-100)" class="rounded-xl border border-outline-variant px-3 py-2 text-sm" />
          </div>
          <textarea id="fb360Comment" rows="2" placeholder="Mô tả ngắn gọn tình huống phối hợp..." class="w-full rounded-xl border border-outline-variant px-3 py-2 text-sm"></textarea>
          <button id="btnSubmit360" class="px-4 py-2 rounded-xl bg-secondary text-white text-sm font-semibold">Gửi phản hồi 360°</button>
        </div>

        <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-3">
          <h3 class="text-base font-bold text-on-surface">Tổng hợp 360° của bạn (Ẩn danh)</h3>
          ${
            fb360.threshold_met
              ? `<div class="text-2xl font-bold text-primary">${fb360.overall_avg} / 100 <span class="text-xs font-medium text-on-surface-variant">(${fb360.total_reviewers} lượt đánh giá ẩn danh)</span></div>
                 <div class="space-y-1.5 text-xs">${(fb360.anonymous_comments || []).map((c) => `<div class="p-2.5 rounded-xl bg-surface-container-low"><b>${esc(c.feedback_type)}</b> ${c.reference_task_code ? `(${esc(c.reference_task_code)})` : ""}: ${esc(c.comment)}</div>`).join("")}</div>`
              : `<div class="p-4 rounded-xl bg-surface-container-low text-sm text-on-surface-variant">${esc(fb360.note || "Cần tối thiểu 4 lượt đánh giá để hiển thị tổng hợp ẩn danh.")}</div>`
          }
        </div>
      </div>
    `;

    // Realtime Evidence Guard hint
    root.querySelectorAll("[data-self-item-id]").forEach((row) => {
      const scoreEl = row.querySelector('[data-field="self_score"]');
      const evEl = row.querySelector('[data-field="evidence_urls"]');
      const warnEl = row.querySelector("[data-ev-warn]");
      const check = () => {
        const show = Number(scoreEl.value || 0) >= threshold && !evEl.value.trim();
        warnEl.classList.toggle("hidden", !show);
      };
      scoreEl?.addEventListener("input", check);
      evEl?.addEventListener("input", check);
    });

    document.getElementById("btnSyncMyRecord")?.addEventListener("click", async () => {
      try {
        await evaluationApi.syncRecord(rec.id);
        toast("Đã đồng bộ dữ liệu chấm công & dự án mới nhất", "success");
        await loadRecordDetail(rec.id);
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("btnSubmitSelf")?.addEventListener("click", async () => {
      const payloadItems = Array.from(root.querySelectorAll("[data-self-item-id]")).map((row) => ({
        id: Number(row.dataset.selfItemId),
        self_score: row.querySelector('[data-field="self_score"]').value === "" ? null : Number(row.querySelector('[data-field="self_score"]').value),
        evidence_urls: row
          .querySelector('[data-field="evidence_urls"]')
          .value.split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        self_comment: row.querySelector('[data-field="self_comment"]').value,
      }));
      try {
        await evaluationApi.submitSelfAssessment(rec.id, {
          items: payloadItems,
          self_summary: document.getElementById("selfSummaryInput")?.value || "",
        });
        toast("Đã nộp tự đánh giá thành công!", "success");
        await loadActiveTab();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("btnSubmit360")?.addEventListener("click", async () => {
      try {
        await evaluationApi.submit360({
          cycle_id: state.selectedCycleId,
          target_employee_id: Number(document.getElementById("fb360Target").value),
          feedback_type: document.getElementById("fb360Type").value,
          reference_task_code: document.getElementById("fb360TaskCode").value.trim() || null,
          score: Number(document.getElementById("fb360Score").value || 85),
          comment: document.getElementById("fb360Comment").value.trim(),
        });
        toast("Đã gửi phản hồi 360° ẩn danh!", "success");
        document.getElementById("fb360Comment").value = "";
      } catch (err) {
        toast(err.message, "error");
      }
    });
  };

  /* --------------------------------------------------------------------------
   * TAB 2: CHẤM NHÁP QUẢN LÝ (BLIND REVIEW)
   * -------------------------------------------------------------------------- */
  const renderManagerTab = () => {
    const root = document.getElementById("evalTabContent");
    if (!root) return;

    const list = state.records.filter((r) => Number(r.employee_id) !== Number(user.employee_id) || isCalibrator);
    const detail = state.recordDetail;
    const rec = detail?.record;
    const threshold = Number(rec?.evidence_score_threshold || 85);

    root.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-4 bg-white rounded-2xl border border-outline-variant/60 p-4 space-y-2 max-h-[680px] overflow-y-auto">
          <h2 class="text-sm font-bold text-on-surface px-1">Danh sách nhân sự cần chấm (${list.length})</h2>
          ${
            list.length === 0
              ? '<p class="text-sm text-on-surface-variant p-3">Không có phiếu nào trong phạm vi quản lý.</p>'
              : list
                  .map((r) => {
                    const active = Number(state.selectedRecordId) === Number(r.id);
                    const st = STATUS_BADGES[r.status] || { label: r.status, cls: "bg-slate-100" };
                    return `
                    <button data-select-rec="${r.id}" class="w-full text-left p-3 rounded-xl border transition-all ${
                      active ? "border-primary bg-primary/5" : "border-outline-variant/50 hover:bg-surface-container-low"
                    }">
                      <div class="flex items-center justify-between gap-2">
                        <span class="font-semibold text-sm text-on-surface">${esc(r.employee_code)} — ${esc(r.employee_name)}</span>
                        ${r.final_grade ? `<span class="px-2 py-0.5 rounded text-xs font-bold ${GRADE_BADGES[r.final_grade] || ""}">${r.final_grade}</span>` : ""}
                      </div>
                      <div class="text-xs text-on-surface-variant mt-0.5">${esc(r.department_name || "")}</div>
                      <div class="flex items-center justify-between mt-2">
                        <span class="px-2 py-0.5 rounded-full text-[11px] font-medium border ${st.cls}">${st.label}</span>
                        ${r.blind_review_active ? '<span class="text-[11px] font-semibold text-indigo-700">👁️ Blind Review</span>' : `<span class="text-xs font-semibold">${r.calibrated_score ?? r.raw_total_score}đ</span>`}
                      </div>
                    </button>`;
                  })
                  .join("")
          }
        </div>

        <div class="lg:col-span-8 bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-4">
          ${
            !rec
              ? '<div class="py-12 text-center text-sm text-on-surface-variant">Chọn một nhân sự ở danh sách bên trái để chấm điểm độc lập.</div>'
              : `
              <div class="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant/50 pb-3">
                <div>
                  <h2 class="text-lg font-bold text-on-surface">${esc(rec.employee_code)} — ${esc(rec.employee_name)}</h2>
                  <p class="text-xs text-on-surface-variant">${esc(rec.department_name || "")} · ${esc(rec.position_title || "")}</p>
                </div>
                ${
                  detail.blind_review_active
                    ? '<span class="px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-semibold">🔒 Blind Review: Đang ẩn điểm tự chấm & 360° cho đến khi nộp nháp</span>'
                    : '<span class="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">✓ Đã mở đối chiếu điểm tự chấm</span>'
                }
              </div>

              <div class="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div class="p-3 rounded-xl bg-surface-container-low">
                  <div class="text-on-surface-variant">Kỷ luật (Hệ thống)</div>
                  <div class="text-lg font-bold ${rec.discipline_score < 75 ? "text-red-600" : "text-emerald-700"}">${rec.discipline_score}</div>
                </div>
                <div class="p-3 rounded-xl bg-surface-container-low">
                  <div class="text-on-surface-variant">Task VERIFIED_DONE</div>
                  <div class="text-lg font-bold">${rec.system_metrics?.project?.verifiedCount ?? 0}</div>
                </div>
                <div class="p-3 rounded-xl bg-surface-container-low">
                  <div class="text-on-surface-variant">Tỷ lệ Rework</div>
                  <div class="text-lg font-bold">${Math.round((rec.system_metrics?.project?.reworkRate ?? 0) * 100)}%</div>
                </div>
                <div class="p-3 rounded-xl bg-surface-container-low">
                  <div class="text-on-surface-variant">Điểm tự chấm</div>
                  <div class="text-lg font-bold">${detail.blind_review_active ? "Ẩn" : (rec.self_total_score ?? "—")}</div>
                </div>
              </div>

              <div class="overflow-x-auto">
                <table class="w-full text-sm border-collapse">
                  <thead>
                    <tr class="border-b border-outline-variant/60 text-left text-xs uppercase text-on-surface-variant">
                      <th class="py-2 pr-2">Đầu mục</th>
                      <th class="py-2 px-2 text-center">Tự chấm</th>
                      <th class="py-2 px-2 w-28">QL chấm</th>
                      <th class="py-2 px-2">Bằng chứng</th>
                      <th class="py-2 pl-2">Nhận xét QL</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-outline-variant/40">
                    ${detail.items
                      .filter((i) => !i.is_system_pulled)
                      .map((it) => {
                        const urls = (it.evidence_urls || []).join("\n");
                        const disabled = rec.status === "FINALIZED" || rec.is_payout_locked;
                        return `
                        <tr data-mgr-item-id="${it.id}">
                          <td class="py-2.5 pr-2 align-top">
                            <span class="text-[11px] font-semibold text-primary">${esc(it.pillar_type)}</span>
                            <div class="font-semibold">${esc(it.title)}</div>
                          </td>
                          <td class="py-2.5 px-2 text-center align-top font-semibold text-on-surface-variant">
                            ${detail.blind_review_active ? '<span class="italic text-xs">Ẩn</span>' : (it.self_score ?? "—")}
                          </td>
                          <td class="py-2.5 px-2 align-top">
                            <input type="number" min="0" max="100" step="0.5" data-field="manager_score" value="${it.manager_score ?? ""}" ${disabled ? "disabled" : ""}
                              class="w-24 rounded-lg border border-outline-variant px-2 py-1 text-sm font-semibold" />
                            <div data-mgr-ev-warn class="text-[11px] text-red-600 mt-1 hidden">Thiếu bằng chứng!</div>
                          </td>
                          <td class="py-2.5 px-2 align-top">
                            <textarea rows="2" data-field="evidence_urls" ${disabled ? "disabled" : ""} class="w-full min-w-[180px] rounded-lg border border-outline-variant px-2 py-1 text-xs">${esc(urls)}</textarea>
                          </td>
                          <td class="py-2.5 pl-2 align-top">
                            <textarea rows="2" data-field="manager_comment" ${disabled ? "disabled" : ""} class="w-full min-w-[160px] rounded-lg border border-outline-variant px-2 py-1 text-xs">${esc(it.manager_comment || "")}</textarea>
                          </td>
                        </tr>`;
                      })
                      .join("")}
                  </tbody>
                </table>
              </div>

              <div class="flex flex-col md:flex-row gap-3 items-end justify-between">
                <textarea id="mgrSummaryInput" rows="2" placeholder="Nhận xét tổng quan của Quản lý..." ${rec.status === "FINALIZED" ? "disabled" : ""} class="flex-1 w-full rounded-xl border border-outline-variant px-3 py-2 text-sm">${esc(rec.manager_summary || "")}</textarea>
                <button id="btnSubmitMgrDraft" ${rec.status === "FINALIZED" ? "disabled" : ""} class="px-5 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold disabled:opacity-50">
                  Nộp bản chấm nháp
                </button>
              </div>
              `
          }
        </div>
      </div>
    `;

    root.querySelectorAll("[data-select-rec]").forEach((btn) => {
      btn.addEventListener("click", () => loadRecordDetail(Number(btn.dataset.selectRec)));
    });

    root.querySelectorAll("[data-mgr-item-id]").forEach((row) => {
      const sc = row.querySelector('[data-field="manager_score"]');
      const ev = row.querySelector('[data-field="evidence_urls"]');
      const warn = row.querySelector("[data-mgr-ev-warn]");
      const check = () => warn.classList.toggle("hidden", !(Number(sc.value || 0) >= threshold && !ev.value.trim()));
      sc?.addEventListener("input", check);
      ev?.addEventListener("input", check);
    });

    document.getElementById("btnSubmitMgrDraft")?.addEventListener("click", async () => {
      const itemsPayload = Array.from(root.querySelectorAll("[data-mgr-item-id]")).map((row) => ({
        id: Number(row.dataset.mgrItemId),
        manager_score: row.querySelector('[data-field="manager_score"]').value === "" ? null : Number(row.querySelector('[data-field="manager_score"]').value),
        evidence_urls: row
          .querySelector('[data-field="evidence_urls"]')
          .value.split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        manager_comment: row.querySelector('[data-field="manager_comment"]').value,
      }));
      try {
        await evaluationApi.submitManagerDraft(rec.id, {
          items: itemsPayload,
          manager_summary: document.getElementById("mgrSummaryInput")?.value || "",
        });
        toast("Đã nộp bản chấm nháp Quản lý!", "success");
        await loadActiveTab();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  };

  /* --------------------------------------------------------------------------
   * TAB 3: BẢNG HIỆU CHUẨN & SOI CỜ BẤT THƯỜNG (CALIBRATION BOARD)
   * -------------------------------------------------------------------------- */
  const renderCalibrationTab = () => {
    const root = document.getElementById("evalTabContent");
    if (!root) return;
    const board = state.calibrationBoard;
    if (!board) {
      root.innerHTML = '<div class="bg-white rounded-2xl p-6 text-sm text-on-surface-variant">Đang tải bảng hiệu chuẩn...</div>';
      return;
    }

    const filtered = board.records.filter((r) => {
      if (state.selectedDeptFilter && String(r.department_id) !== String(state.selectedDeptFilter)) return false;
      if (state.onlyAnomalies && (!r.anomaly_flags || r.anomaly_flags.length === 0)) return false;
      return true;
    });

    root.innerHTML = `
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        ${board.department_summaries
          .map(
            (d) => `
          <div class="bg-white rounded-2xl border p-4 ${d.inflated ? "border-red-300 bg-red-50/40" : "border-outline-variant/60"}">
            <div class="flex items-center justify-between">
              <span class="font-bold text-sm text-on-surface">${esc(d.department_name)}</span>
              ${d.inflated ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-600 text-white">Cờ lạm phát >15đ</span>' : '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700">Bình thường</span>'}
            </div>
            <div class="mt-2 flex items-center gap-6 text-xs">
              <div>KPI Phòng: <b class="text-base">${d.kpiAchieved ?? "—"}%</b></div>
              <div>Điểm TB Phòng: <b class="text-base ${d.inflated ? "text-red-600" : "text-primary"}">${d.deptAvgScore ?? "—"}</b></div>
            </div>
          </div>`,
          )
          .join("")}
      </div>

      <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-3">
            <select id="calDeptFilter" class="rounded-xl border border-outline-variant px-3 py-2 text-sm">
              <option value="">Tất cả phòng ban</option>
              ${state.meta.departments.map((d) => `<option value="${d.id}" ${String(state.selectedDeptFilter) === String(d.id) ? "selected" : ""}>${esc(d.name)}</option>`).join("")}
            </select>
            <label class="inline-flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input id="calOnlyAnomalies" type="checkbox" ${state.onlyAnomalies ? "checked" : ""} class="rounded" />
              Chỉ hiện phiếu có cờ bất thường (${board.anomaly_count})
            </label>
          </div>
          <button id="btnFinalizeCycle" class="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700">
            Chốt sổ toàn kỳ (FINALIZE)
          </button>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-sm border-collapse">
            <thead>
              <tr class="border-b border-outline-variant/60 text-left text-xs uppercase text-on-surface-variant">
                <th class="py-2.5 pr-2">Nhân viên</th>
                <th class="py-2.5 px-2 text-center">Kỷ luật</th>
                <th class="py-2.5 px-2 text-center">Điểm gốc</th>
                <th class="py-2.5 px-2 text-center">Hiệu chuẩn</th>
                <th class="py-2.5 px-2 text-center">Xếp loại</th>
                <th class="py-2.5 px-2">Cờ bất thường & Hard Gate</th>
                <th class="py-2.5 pl-2 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-outline-variant/40">
              ${filtered
                .map((r) => {
                  const hasFlag = r.anomaly_flags && r.anomaly_flags.length > 0;
                  return `
                  <tr class="${hasFlag ? "bg-red-50/40" : ""}">
                    <td class="py-3 pr-2">
                      <div class="font-semibold">${esc(r.employee_code)} — ${esc(r.employee_name)}</div>
                      <div class="text-xs text-on-surface-variant">${esc(r.department_name || "")} · ${esc(r.status)}</div>
                    </td>
                    <td class="py-3 px-2 text-center font-semibold ${r.discipline_score < 75 ? "text-red-600" : ""}">${r.discipline_score}</td>
                    <td class="py-3 px-2 text-center font-semibold">${r.raw_total_score}</td>
                    <td class="py-3 px-2 text-center font-bold text-primary">${r.calibrated_score ?? "—"}</td>
                    <td class="py-3 px-2 text-center">
                      ${r.final_grade ? `<span class="px-2.5 py-0.5 rounded-lg text-xs font-bold ${GRADE_BADGES[r.final_grade] || ""}">${r.final_grade}</span>` : "—"}
                    </td>
                    <td class="py-3 px-2 space-y-1 max-w-md">
                      ${r.hard_gate_capped_grade ? `<div class="text-xs font-semibold text-red-700">🔒 Hard Gate trần ${r.hard_gate_capped_grade}: ${esc(r.hard_gate_reason)}</div>` : ""}
                      ${(r.anomaly_flags || []).map((f) => `<div class="text-xs px-2 py-1 rounded bg-red-100 text-red-800 font-medium">🚩 ${esc(f.message)}</div>`).join("") || (!r.hard_gate_capped_grade ? '<span class="text-xs text-emerald-700">Không có bất thường</span>' : "")}
                    </td>
                    <td class="py-3 pl-2 text-right whitespace-nowrap space-x-1.5">
                      <button data-open-cal="${r.id}" ${r.status === "FINALIZED" ? "disabled" : ""} class="px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-semibold disabled:opacity-40">Hiệu chuẩn</button>
                      <button data-finalize-rec="${r.id}" ${r.status === "FINALIZED" ? "disabled" : ""} class="px-3 py-1.5 rounded-lg border border-emerald-600 text-emerald-700 text-xs font-semibold disabled:opacity-40">Chốt</button>
                    </td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>

      <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-3">
        <h3 class="text-sm font-bold text-on-surface">Nhật ký truy vết Hiệu chuẩn (Calibration Audit Logs)</h3>
        ${
          board.calibration_logs.length === 0
            ? '<p class="text-xs text-on-surface-variant">Chưa có lượt hiệu chuẩn nào trong kỳ này.</p>'
            : `<div class="space-y-2">${board.calibration_logs
                .map(
                  (l) => `
                <div class="p-3 rounded-xl bg-surface-container-low text-xs flex flex-col md:flex-row md:items-center justify-between gap-2">
                  <div>
                    <b>${esc(l.employee_code)} — ${esc(l.employee_name)}</b>:
                    ${l.old_score} (${l.old_grade || "—"}) → <b class="text-primary">${l.new_score} (${l.new_grade || "—"})</b>
                    <div class="text-on-surface-variant mt-0.5">Lý do: ${esc(l.reason)}</div>
                  </div>
                  <div class="text-on-surface-variant shrink-0">Bởi <b>${esc(l.actor_username)}</b></div>
                </div>`,
                )
                .join("")}</div>`
        }
      </div>
    `;

    document.getElementById("calDeptFilter")?.addEventListener("change", (e) => {
      state.selectedDeptFilter = e.target.value;
      renderCalibrationTab();
    });
    document.getElementById("calOnlyAnomalies")?.addEventListener("change", (e) => {
      state.onlyAnomalies = e.target.checked;
      renderCalibrationTab();
    });
    document.getElementById("btnFinalizeCycle")?.addEventListener("click", async () => {
      if (!confirm("Chốt sổ toàn kỳ đánh giá (FINALIZED)? Sau khi chốt sẽ khóa cứng toàn bộ phiếu và không thể sửa!")) return;
      try {
        await evaluationApi.finalizeCycle(state.selectedCycleId);
        toast("Đã chốt sổ toàn kỳ thành công!", "success");
        await loadAll();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    root.querySelectorAll("[data-open-cal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rec = board.records.find((r) => Number(r.id) === Number(btn.dataset.openCal));
        if (rec) openCalibrationModal(rec);
      });
    });

    root.querySelectorAll("[data-finalize-rec]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await evaluationApi.finalizeRecord(Number(btn.dataset.finalizeRec));
          toast("Đã chốt sổ phiếu đánh giá (khóa bất biến)!", "success");
          await loadActiveTab();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
  };

  const openCalibrationModal = (rec) => {
    const modalRoot = document.getElementById("evalModalRoot");
    if (!modalRoot) return;
    modalRoot.innerHTML = `
      <div class="fixed inset-0 z-[250] bg-slate-900/50 flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
          <div class="flex items-center justify-between">
            <h3 class="text-base font-bold">Hiệu chuẩn điểm — ${esc(rec.employee_code)} ${esc(rec.employee_name)}</h3>
            <button id="closeCalModal" class="text-on-surface-variant hover:text-on-surface">✕</button>
          </div>
          <div class="text-xs text-on-surface-variant">Điểm hiện tại: <b>${rec.calibrated_score ?? rec.raw_total_score}</b> (Hạng ${rec.final_grade || "—"})</div>
          <div>
            <label class="block text-xs font-semibold mb-1">Điểm sau hiệu chuẩn (0–100)</label>
            <input id="calNewScore" type="number" min="0" max="100" step="0.5" value="${rec.calibrated_score ?? rec.raw_total_score}" class="w-full rounded-xl border border-outline-variant px-3 py-2 text-sm font-bold" />
          </div>
          <div>
            <label class="block text-xs font-semibold mb-1">Lý do giải trình (Bắt buộc tối thiểu 50 ký tự)</label>
            <textarea id="calReason" rows="3" placeholder="Nêu rõ căn cứ hiệu chuẩn dựa trên bằng chứng/KPI phòng..." class="w-full rounded-xl border border-outline-variant px-3 py-2 text-sm"></textarea>
            <div id="calReasonCounter" class="text-xs text-red-600 mt-1">0 / 50 ký tự tối thiểu</div>
          </div>
          <div class="flex justify-end gap-2">
            <button id="cancelCalModal" class="px-4 py-2 rounded-xl border border-outline-variant text-sm font-semibold">Hủy</button>
            <button id="submitCalModal" class="px-4 py-2 rounded-xl bg-primary text-white text-sm font-semibold">Lưu hiệu chuẩn</button>
          </div>
        </div>
      </div>
    `;
    const close = () => { modalRoot.innerHTML = ""; };
    document.getElementById("closeCalModal")?.addEventListener("click", close);
    document.getElementById("cancelCalModal")?.addEventListener("click", close);
    const reasonEl = document.getElementById("calReason");
    const counterEl = document.getElementById("calReasonCounter");
    reasonEl?.addEventListener("input", () => {
      const len = reasonEl.value.trim().length;
      counterEl.textContent = `${len} / 50 ký tự tối thiểu`;
      counterEl.className = `text-xs mt-1 ${len >= 50 ? "text-emerald-700" : "text-red-600"}`;
    });
    document.getElementById("submitCalModal")?.addEventListener("click", async () => {
      try {
        await evaluationApi.calibrateRecord(rec.id, {
          calibrated_score: Number(document.getElementById("calNewScore").value),
          reason: reasonEl.value,
        });
        toast("Đã hiệu chuẩn điểm và ghi Audit Log!", "success");
        close();
        await loadActiveTab();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  };

  /* --------------------------------------------------------------------------
   * TAB 4: KHEN THƯỞNG & LỘ TRÌNH THĂNG CHỨC (TÁCH 2 SUB-TAB)
   * -------------------------------------------------------------------------- */
  const renderRewardsPromoTab = () => {
    const root = document.getElementById("evalTabContent");
    if (!root) return;

    root.innerHTML = `
      <div class="flex gap-2">
        <button data-rp-sub="rewards" class="px-4 py-2 rounded-xl text-sm font-semibold ${state.rewardSubTab === "rewards" ? "bg-emerald-600 text-white" : "bg-white border border-outline-variant"}">Đề xuất Khen thưởng kỳ này</button>
        <button data-rp-sub="promotions" class="px-4 py-2 rounded-xl text-sm font-semibold ${state.rewardSubTab === "promotions" ? "bg-indigo-600 text-white" : "bg-white border border-outline-variant"}">Điều kiện & Lộ trình Thăng chức</button>
      </div>

      <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 overflow-x-auto">
        ${
          state.rewardSubTab === "rewards"
            ? `
            <table class="w-full text-sm border-collapse">
              <thead>
                <tr class="border-b border-outline-variant/60 text-left text-xs uppercase text-on-surface-variant">
                  <th class="py-2 pr-2">Nhân viên</th>
                  <th class="py-2 px-2 text-center">Điểm hiệu chuẩn</th>
                  <th class="py-2 px-2 text-center">Xếp loại</th>
                  <th class="py-2 px-2 text-center">Trạng thái khen thưởng</th>
                  <th class="py-2 pl-2">Ghi chú / Hard Gate</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-outline-variant/40">
                ${state.rewards
                  .map(
                    (r) => `
                  <tr>
                    <td class="py-2.5 pr-2"><div class="font-semibold">${esc(r.employee_code)} — ${esc(r.full_name)}</div><div class="text-xs text-on-surface-variant">${esc(r.department_name || "")}</div></td>
                    <td class="py-2.5 px-2 text-center font-bold">${r.effective_score}</td>
                    <td class="py-2.5 px-2 text-center">${r.final_grade ? `<span class="px-2 py-0.5 rounded text-xs font-bold ${GRADE_BADGES[r.final_grade] || ""}">${r.final_grade}</span>` : "—"}</td>
                    <td class="py-2.5 px-2 text-center">
                      ${r.eligible_for_reward ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700">✓ Đủ điều kiện (${esc(r.suggested_reward_tier)})</span>` : '<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600">Không đề xuất</span>'}
                    </td>
                    <td class="py-2.5 pl-2 text-xs ${r.blocked_by_hard_gate ? "text-red-600 font-semibold" : "text-on-surface-variant"}">${esc(r.reason)}</td>
                  </tr>`,
                  )
                  .join("")}
              </tbody>
            </table>`
            : `
            <table class="w-full text-sm border-collapse">
              <thead>
                <tr class="border-b border-outline-variant/60 text-left text-xs uppercase text-on-surface-variant">
                  <th class="py-2 pr-2">Nhân viên</th>
                  <th class="py-2 px-2 text-center">≥2 kỳ A/S</th>
                  <th class="py-2 px-2 text-center">Năng lực ≥80</th>
                  <th class="py-2 px-2 text-center">Không Hard Gate</th>
                  <th class="py-2 px-2 text-center">Không Cờ đỏ</th>
                  <th class="py-2 px-2 text-center">360° Quản lý (≥4 lượt)</th>
                  <th class="py-2 pl-2 text-right">Kết luận</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-outline-variant/40">
                ${state.promotions
                  .map((p) => {
                    const ok = (v) => (v ? '<span class="text-emerald-600 font-bold">✓</span>' : '<span class="text-red-500 font-bold">✕</span>');
                    return `
                    <tr>
                      <td class="py-2.5 pr-2"><div class="font-semibold">${esc(p.employee_code)} — ${esc(p.full_name)}</div><div class="text-xs text-on-surface-variant">${esc(p.current_position || "")}</div></td>
                      <td class="py-2.5 px-2 text-center">${ok(p.checks.consecutive_high_ok)} (${p.consecutive_high_periods})</td>
                      <td class="py-2.5 px-2 text-center">${ok(p.checks.competency_ok)} (${p.competency_score})</td>
                      <td class="py-2.5 px-2 text-center">${ok(p.checks.no_hard_gate)}</td>
                      <td class="py-2.5 px-2 text-center">${ok(p.checks.no_anomaly_flags)} (${p.anomaly_count})</td>
                      <td class="py-2.5 px-2 text-center">${ok(p.checks.leadership_360_ready)} (${p.feedback_360_summary?.total_reviewers ?? 0} lượt)</td>
                      <td class="py-2.5 pl-2 text-right">
                        ${
                          p.eligible_for_promotion
                            ? `<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700">${p.eligible_for_management_promotion ? "Đủ ĐK lên Quản lý" : "Đủ ĐK Thăng bậc"}</span>`
                            : '<span class="text-xs text-on-surface-variant">Chưa đủ điều kiện</span>'
                        }
                      </td>
                    </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>`
        }
      </div>
    `;

    root.querySelectorAll("[data-rp-sub]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.rewardSubTab = btn.dataset.rpSub;
        renderRewardsPromoTab();
      });
    });
  };

  /* --------------------------------------------------------------------------
   * TAB 5: CẤU HÌNH TEMPLATE & KỲ ĐÁNH GIÁ (HR / ADMIN)
   * -------------------------------------------------------------------------- */
  const renderConfigTab = () => {
    const root = document.getElementById("evalTabContent");
    if (!root) return;
    const deptOptions = state.meta.departments
      .map((d) => `<option value="${d.id}">${esc(d.name)}</option>`)
      .join("");
    const activeCycle = state.cycles.find((c) => Number(c.id) === Number(state.selectedCycleId));

    root.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-4">
          <h2 class="text-base font-bold">Tạo bộ trọng số 5 trụ cột (Tổng = 100%)</h2>
          <div class="grid grid-cols-2 gap-3">
            <input id="tplCode" placeholder="Mã mẫu (vd: TPL_ENG_2026)" class="rounded-xl border border-outline-variant px-3 py-2 text-sm" />
            <input id="tplName" placeholder="Tên mẫu đánh giá" class="rounded-xl border border-outline-variant px-3 py-2 text-sm" />
            <select id="tplDept" class="rounded-xl border border-outline-variant px-3 py-2 text-sm">
              <option value="">Áp dụng chung toàn công ty</option>
              ${deptOptions}
            </select>
            <input id="tplMinDisc" type="number" value="75" placeholder="Ngưỡng Hard Gate Kỷ luật" class="rounded-xl border border-outline-variant px-3 py-2 text-sm" />
          </div>
          <div class="space-y-2">
            ${PILLARS.map(
              (p, idx) => `
              <div class="flex items-center justify-between gap-3">
                <label class="text-sm font-medium">${p.label}</label>
                <div class="flex items-center gap-1">
                  <input data-tpl-weight="${p.key}" type="number" min="0" max="100" value="${[30, 25, 15, 15, 15][idx]}" class="w-20 rounded-lg border border-outline-variant px-2 py-1 text-sm text-right font-semibold" />
                  <span class="text-xs">%</span>
                </div>
              </div>`,
            ).join("")}
            <div class="flex items-center justify-between pt-2 border-t border-outline-variant/60 font-bold text-sm">
              <span>Tổng trọng số</span>
              <span id="tplWeightSum" class="text-emerald-700">100%</span>
            </div>
          </div>
          <button id="btnCreateTemplate" class="px-4 py-2 rounded-xl bg-primary text-white text-sm font-semibold">Lưu Template</button>

          <div class="pt-3 border-t border-outline-variant/50 space-y-2">
            <h3 class="text-xs font-bold uppercase text-on-surface-variant">Template hiện có (${state.templates.length})</h3>
            ${state.templates
              .map(
                (t) => `
              <div class="p-3 rounded-xl bg-surface-container-low text-xs flex items-center justify-between gap-2">
                <div>
                  <b>${esc(t.template_code)}</b> — ${esc(t.name)} ${t.is_locked ? '<span class="text-amber-700 font-semibold">(🔒 Đã khóa)</span>' : ""}
                  <div class="text-on-surface-variant mt-0.5">${(t.weights || []).map((w) => `${w.pillar_type}:${w.weight_percent}%`).join(" · ")}</div>
                </div>
              </div>`,
              )
              .join("")}
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-outline-variant/60 p-5 space-y-4">
          <h2 class="text-base font-bold">Quản lý Kỳ đánh giá & KPI Phòng ban</h2>
          ${
            activeCycle
              ? `
              <div class="p-3.5 rounded-xl bg-primary/5 border border-primary/20 space-y-2">
                <div class="flex items-center justify-between">
                  <span class="font-bold text-sm">${esc(activeCycle.cycle_code)} — ${esc(activeCycle.name)}</span>
                  <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-primary text-white">${esc(activeCycle.status)}</span>
                </div>
                <div class="flex flex-wrap gap-2 pt-1">
                  <button id="btnInitRecs" class="px-3 py-1.5 rounded-lg bg-white border border-outline-variant text-xs font-semibold">Khởi tạo phiếu NV</button>
                  <button data-cycle-step="GOAL_LOCKED" class="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold">Khóa mục tiêu</button>
                  <button data-cycle-step="REVIEWING" class="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold">Mở chấm điểm</button>
                  <button data-cycle-step="CALIBRATION" class="px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-semibold">Chuyển Hiệu chuẩn</button>
                </div>
              </div>

              <div class="space-y-2">
                <h3 class="text-xs font-bold uppercase text-on-surface-variant">Cập nhật KPI Phòng ban (Mốc chống lạm phát điểm)</h3>
                <div class="flex flex-wrap gap-2">
                  <select id="kpiDeptSel" class="flex-1 rounded-xl border border-outline-variant px-3 py-2 text-sm">${deptOptions}</select>
                  <input id="kpiAchievedInput" type="number" min="0" max="150" value="85" placeholder="% đạt" class="w-24 rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold" />
                  <button id="btnSaveDeptKpi" class="px-4 py-2 rounded-xl bg-secondary text-white text-sm font-semibold">Lưu KPI</button>
                </div>
                <div class="space-y-1 text-xs">
                  ${(activeCycle.department_kpis || []).map((k) => `<div class="flex justify-between p-2 rounded-lg bg-surface-container-low"><span>${esc(k.department_name)}</span><b>Đạt ${k.kpi_achieved_percent}%</b></div>`).join("")}
                </div>
              </div>`
              : ""
          }

          <div class="pt-3 border-t border-outline-variant/50 space-y-2">
            <h3 class="text-xs font-bold uppercase text-on-surface-variant">Tạo kỳ đánh giá mới</h3>
            <div class="grid grid-cols-2 gap-2">
              <input id="cycCode" placeholder="Mã kỳ (vd: 2026-Q4)" class="rounded-xl border border-outline-variant px-3 py-2 text-sm" />
              <input id="cycName" placeholder="Tên kỳ đánh giá" class="rounded-xl border border-outline-variant px-3 py-2 text-sm" />
              <input id="cycStart" type="date" value="2026-10-01" class="rounded-xl border border-outline-variant px-3 py-2 text-sm" />
              <input id="cycEnd" type="date" value="2026-12-31" class="rounded-xl border border-outline-variant px-3 py-2 text-sm" />
            </div>
            <button id="btnCreateCycle" class="px-4 py-2 rounded-xl bg-primary text-white text-sm font-semibold">Tạo kỳ mới</button>
          </div>
        </div>
      </div>
    `;

    const updateSum = () => {
      const sum = Array.from(root.querySelectorAll("[data-tpl-weight]")).reduce(
        (s, el) => s + Number(el.value || 0),
        0,
      );
      const el = document.getElementById("tplWeightSum");
      if (el) {
        el.textContent = `${sum}%`;
        el.className = Math.abs(sum - 100) < 0.01 ? "text-emerald-700" : "text-red-600";
      }
    };
    root.querySelectorAll("[data-tpl-weight]").forEach((i) => i.addEventListener("input", updateSum));

    document.getElementById("btnCreateTemplate")?.addEventListener("click", async () => {
      try {
        const weights = Array.from(root.querySelectorAll("[data-tpl-weight]")).map((el) => ({
          pillar_type: el.dataset.tplWeight,
          weight_percent: Number(el.value || 0),
        }));
        await evaluationApi.createTemplate({
          template_code: document.getElementById("tplCode").value,
          name: document.getElementById("tplName").value,
          department_id: document.getElementById("tplDept").value ? Number(document.getElementById("tplDept").value) : null,
          hard_gate_min_discipline: Number(document.getElementById("tplMinDisc").value || 75),
          weights,
        });
        toast("Đã tạo bộ mẫu trọng số mới!", "success");
        await loadAll();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("btnInitRecs")?.addEventListener("click", async () => {
      try {
        const res = await evaluationApi.initCycleRecords(state.selectedCycleId);
        toast(`Đã khởi tạo ${res.data?.newly_created ?? 0} phiếu đánh giá mới!`, "success");
        await loadAll();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    root.querySelectorAll("[data-cycle-step]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await evaluationApi.transitionCycleStatus(state.selectedCycleId, btn.dataset.cycleStep);
          toast(`Đã chuyển trạng thái kỳ sang ${btn.dataset.cycleStep}`, "success");
          await loadAll();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });

    document.getElementById("btnSaveDeptKpi")?.addEventListener("click", async () => {
      try {
        await evaluationApi.upsertDeptKpi(state.selectedCycleId, {
          department_id: Number(document.getElementById("kpiDeptSel").value),
          kpi_achieved_percent: Number(document.getElementById("kpiAchievedInput").value),
        });
        toast("Đã lưu KPI phòng và cập nhật cờ lạm phát!", "success");
        await loadAll();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("btnCreateCycle")?.addEventListener("click", async () => {
      try {
        await evaluationApi.createCycle({
          cycle_code: document.getElementById("cycCode").value,
          name: document.getElementById("cycName").value,
          start_date: document.getElementById("cycStart").value,
          end_date: document.getElementById("cycEnd").value,
        });
        toast("Đã tạo kỳ đánh giá mới!", "success");
        await loadAll();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  };

  /* --------------------------------------------------------------------------
   * DATA LOADERS
   * -------------------------------------------------------------------------- */
  const loadRecordDetail = async (recordId) => {
    state.selectedRecordId = recordId;
    const res = await evaluationApi.getRecordDetail(recordId);
    state.recordDetail = res.data;
    if (state.activeTab === "personal") renderPersonalTab();
    if (state.activeTab === "manager") renderManagerTab();
  };

  const loadActiveTab = async () => {
    if (!state.selectedCycleId) {
      if (state.activeTab === "config") renderConfigTab();
      return;
    }

    if (state.activeTab === "personal" || state.activeTab === "manager") {
      const res = await evaluationApi.listRecords({ cycle_id: state.selectedCycleId });
      state.records = res.data || [];
      if (state.activeTab === "personal") {
        const mine = state.records.find((r) => Number(r.employee_id) === Number(user.employee_id));
        if (mine) {
          await loadRecordDetail(mine.id);
          return;
        }
        renderPersonalTab();
      } else {
        const firstOther = state.records.find((r) => Number(r.employee_id) !== Number(user.employee_id)) || state.records[0];
        if (state.selectedRecordId && state.records.some((r) => Number(r.id) === Number(state.selectedRecordId))) {
          await loadRecordDetail(state.selectedRecordId);
          return;
        }
        if (firstOther) {
          await loadRecordDetail(firstOther.id);
          return;
        }
        renderManagerTab();
      }
    } else if (state.activeTab === "calibration") {
      const res = await evaluationApi.getCalibrationBoard({ cycle_id: state.selectedCycleId });
      state.calibrationBoard = res.data;
      renderCalibrationTab();
    } else if (state.activeTab === "rewards_promo") {
      const [rew, pro] = await Promise.all([
        evaluationApi.getRewards(state.selectedCycleId),
        evaluationApi.getPromotions(state.selectedCycleId),
      ]);
      state.rewards = rew.data || [];
      state.promotions = pro.data || [];
      renderRewardsPromoTab();
    } else if (state.activeTab === "config") {
      renderConfigTab();
    }
  };

  const loadAll = async () => {
    try {
      const [metaRes, tplRes, cycRes] = await Promise.all([
        evaluationApi.getMeta(),
        evaluationApi.listTemplates(),
        evaluationApi.listCycles(),
      ]);
      state.meta = metaRes?.data || { departments: [], positions: [], employees: [] };
      state.templates = Array.isArray(tplRes?.data) ? tplRes.data : [];
      state.cycles = Array.isArray(cycRes?.data) ? cycRes.data : [];
      if (!state.selectedCycleId && state.cycles.length > 0) {
        state.selectedCycleId = state.cycles[0].id;
      }
      renderShell();
      await loadActiveTab();
    } catch (err) {
      toast(err.message || "Không thể tải dữ liệu Đánh giá nhân sự", "error");
    }
  };

  loadAll();
}
