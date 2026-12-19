import assetRequestsHtml from "../pages/asset-requests.html?raw";
import api from "../services/api.js";
import { getCurrentUser, logout } from "../services/auth.service.js";
import { setupShell } from "./home.js";

const state = {
  user: null,
  requests: [],
};

const STATUS_META = {
  pending: { label: "Chờ bàn giao", cls: "bg-amber-100 text-amber-800" },
  handed_over: { label: "Đã bàn giao", cls: "bg-emerald-100 text-emerald-700" },
  cancelled: { label: "Đã hủy", cls: "bg-neutral-200 text-neutral-700" },
};

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const formatDate = (val) => {
  if (!val) return "—";
  const [y, m, d] = String(val).slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : esc(val);
};

const formatDateTime = (val) => {
  if (!val) return "—";
  const dt = new Date(String(val).replace(" ", "T"));
  if (Number.isNaN(dt.getTime())) return esc(val);
  return dt.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const showToast = (message, isError = false) =>
  window.showToast?.(message, isError ? "error" : "success");

const openModal = () => {
  const m = document.getElementById("modal-asset-handover");
  if (!m) return;
  m.classList.remove("hidden");
  m.classList.add("flex");
};

const closeModal = () => {
  const m = document.getElementById("modal-asset-handover");
  if (!m) return;
  m.classList.add("hidden");
  m.classList.remove("flex");
};

const ensureViewMounted = () => {
  if (!window.__HRM_SPA__) return;
  const main = document.querySelector("main");
  if (!main) return;

  const doc = new DOMParser().parseFromString(assetRequestsHtml, "text/html");
  const view = doc.querySelector("main > div");
  if (!view) return;

  main.innerHTML = "";
  document.getElementById("modal-asset-handover")?.remove();
  document.getElementById("modal-asset-return-detail")?.remove();
  main.appendChild(document.importNode(view, true));
  const modal = doc.getElementById("modal-asset-handover");
  if (modal) document.body.appendChild(document.importNode(modal, true));
  const returnModal = doc.getElementById("modal-asset-return-detail");
  if (returnModal) document.body.appendChild(document.importNode(returnModal, true));
};

const appendAssetRow = (item = {}) => {
  const container = document.getElementById("handoverAssetRows");
  if (!container) return;
  const row = document.createElement("div");
  row.className = "handover-asset-row grid grid-cols-12 gap-2 items-center";
  row.innerHTML = `
    <input type="text" data-field="name" required placeholder="Tên thiết bị (VD: Laptop MacBook Pro)" value="${esc(item.name || "")}" class="col-span-5 h-9 px-2.5 rounded-lg border border-outline-variant text-sm" />
    <input type="text" data-field="serial_number" placeholder="Serial / Mã tài sản" value="${esc(item.serial_number || "")}" class="col-span-3 h-9 px-2.5 rounded-lg border border-outline-variant text-sm" />
    <input type="text" data-field="condition" placeholder="Tình trạng" value="${esc(item.condition || "Mới / Tốt")}" class="col-span-3 h-9 px-2.5 rounded-lg border border-outline-variant text-sm" />
    <button type="button" data-remove-row class="col-span-1 h-9 rounded-lg text-rose-600 hover:bg-rose-50 flex items-center justify-center" title="Xóa dòng">
      <span class="material-symbols-outlined text-[18px]">delete</span>
    </button>`;
  row
    .querySelector("[data-remove-row]")
    ?.addEventListener("click", () => row.remove());
  container.appendChild(row);
};

const openHandoverModal = (reqItem) => {
  document.getElementById("handoverError")?.classList.add("hidden");
  document.getElementById("handoverRequestId").value = String(reqItem.id);
  document.getElementById("handoverNoteInput").value =
    reqItem.handover_note || "";

  document.getElementById("handoverEmployeeSummary").innerHTML = `
    <div class="font-bold text-on-surface">${esc(reqItem.employee_name)} ${reqItem.employee_code ? `(${esc(reqItem.employee_code)})` : ""}</div>
    <div class="text-xs text-on-surface-variant">
      Hợp đồng: <strong class="font-mono">${esc(reqItem.contract_code)}</strong> · Phòng ban: ${esc(reqItem.department || "—")} · Ngày nhận việc: ${formatDate(reqItem.start_date)}
    </div>`;

  const rowsWrap = document.getElementById("handoverAssetRows");
  rowsWrap.innerHTML = "";
  const recommended = Array.isArray(reqItem.recommended_kit_json)
    ? reqItem.recommended_kit_json
    : [];
  if (recommended.length) {
    recommended.forEach((k) =>
      appendAssetRow({
        name: typeof k === "string" ? k : k.name,
        serial_number: "",
        condition: "Mới / Tốt",
      }),
    );
  } else {
    appendAssetRow({ name: "", serial_number: "", condition: "Mới / Tốt" });
  }
  openModal();
};

const updateKpis = () => {
  const pending = state.requests.filter((r) => r.status === "pending").length;
  const handed = state.requests.filter(
    (r) => r.status === "handed_over",
  ).length;
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(v);
  };
  set("assetKpiPending", pending);
  set("assetKpiHandedOver", handed);
  set("assetKpiTotal", state.requests.length);
};

const renderRequests = () => {
  const container = document.getElementById("assetRequestsContainer");
  if (!container) return;

  if (!state.requests.length) {
    container.innerHTML = `
      <div class="py-12 px-4 text-center border border-dashed border-outline-variant rounded-xl">
        <span class="material-symbols-outlined text-4xl text-outline">inventory_2</span>
        <p class="mt-2 font-semibold text-on-surface">Chưa có phiếu cấp phát thiết bị nào</p>
        <p class="text-sm text-on-surface-variant mt-1">Phiếu cấp phát sẽ tự động xuất hiện tại đây ngay khi một Hợp đồng lao động được ký chính thức ("Đã ký").</p>
      </div>`;
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-sm text-left border-collapse">
        <thead>
          <tr class="border-b border-outline-variant/50 text-xs uppercase text-on-surface-variant bg-surface-container-low/50">
            <th class="py-3 px-3">Nhân viên / Hợp đồng</th>
            <th class="py-3 px-3">Phòng ban &amp; Ngày nhận việc</th>
            <th class="py-3 px-3">Gói thiết bị khuyến nghị</th>
            <th class="py-3 px-3">Thiết bị đã bàn giao</th>
            <th class="py-3 px-3">Trạng thái</th>
            <th class="py-3 px-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant/30">
          ${state.requests
            .map((r) => {
              const st = STATUS_META[r.status] || STATUS_META.pending;
              const recKit = Array.isArray(r.recommended_kit_json)
                ? r.recommended_kit_json
                : [];
              const assigned = Array.isArray(r.assigned_assets_json)
                ? r.assigned_assets_json
                : [];
              return `
                <tr class="hover:bg-primary/5 align-top">
                  <td class="py-3 px-3">
                    <div class="font-semibold text-on-surface">${esc(r.employee_name)}</div>
                    <div class="text-xs font-mono text-primary">${esc(r.contract_code)}</div>
                  </td>
                  <td class="py-3 px-3">
                    <div class="font-medium">${esc(r.department || "—")}</div>
                    <div class="text-xs text-on-surface-variant">Nhận việc: ${formatDate(r.start_date)}</div>
                  </td>
                  <td class="py-3 px-3">
                    ${
                      recKit.length
                        ? `<div class="flex flex-wrap gap-1">${recKit
                            .map(
                              (k) =>
                                `<span class="px-2 py-0.5 rounded bg-surface-container-high text-xs">${esc(k.name || k)}</span>`,
                            )
                            .join("")}</div>`
                        : `<span class="text-xs text-outline">Không có gói mặc định</span>`
                    }
                  </td>
                  <td class="py-3 px-3 text-xs space-y-1">
                    ${
                      assigned.length
                        ? assigned
                            .map(
                              (a) =>
                                `<div><strong>${esc(a.name)}</strong>${a.serial_number ? ` · SN: <span class="font-mono">${esc(a.serial_number)}</span>` : ""} (${esc(a.condition || "Tốt")})</div>`,
                            )
                            .join("")
                        : `<span class="text-outline">Chưa bàn giao</span>`
                    }
                    ${r.handover_note ? `<div class="text-on-surface-variant italic">Ghi chú: ${esc(r.handover_note)}</div>` : ""}
                  </td>
                  <td class="py-3 px-3 whitespace-nowrap">
                    <div><span class="px-2.5 py-1 rounded-full text-xs font-semibold ${st.cls}">${st.label}</span></div>
                    ${r.handed_over_at ? `<div class="text-[11px] text-on-surface-variant mt-1">${formatDateTime(r.handed_over_at)}</div>` : ""}
                  </td>
                  <td class="py-3 px-3 text-right whitespace-nowrap space-x-1">
                    ${
                      r.status === "pending"
                        ? `<button type="button" data-asset-handover="${r.id}" class="h-8 px-3 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold">Bàn giao thiết bị</button>
                           <button type="button" data-asset-cancel="${r.id}" class="h-8 px-2.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium">Hủy</button>`
                        : `<span class="text-xs text-outline">—</span>`
                    }
                  </td>
                </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;

  container.querySelectorAll("[data-asset-handover]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const item = state.requests.find(
        (x) => x.id === Number(btn.dataset.assetHandover),
      );
      if (item) openHandoverModal(item);
    }),
  );

  container.querySelectorAll("[data-asset-cancel]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (!window.confirm("Bạn có chắc muốn hủy phiếu cấp phát thiết bị này?"))
        return;
      try {
        await api.patch(
          `/api/asset-requests/${btn.dataset.assetCancel}/cancel`,
          {},
        );
        showToast("Đã hủy phiếu cấp phát thiết bị.");
        await loadAssetRequests();
      } catch (err) {
        showToast(
          err?.response?.data?.message || "Không thể hủy phiếu cấp phát.",
          true,
        );
      }
    }),
  );
};

const loadAssetRequests = async () => {
  const search =
    document.getElementById("assetSearchInput")?.value?.trim() || "";
  const status = document.getElementById("assetStatusFilter")?.value || "";
  const container = document.getElementById("assetRequestsContainer");
  if (container) {
    container.innerHTML = `<div class="py-10 text-center text-sm text-on-surface-variant">Đang tải danh sách phiếu cấp phát...</div>`;
  }
  try {
    const res = await api.get("/api/asset-requests", {
      params: { ...(search ? { search } : {}), ...(status ? { status } : {}) },
    });
    state.requests = Array.isArray(res.data?.data) ? res.data.data : [];
  } catch (err) {
    state.requests = [];
    showToast(
      err?.response?.data?.message ||
        "Không thể tải danh sách cấp phát thiết bị.",
      true,
    );
  }
  renderRequests();
  updateKpis();
};

const bindEvents = () => {
  document
    .getElementById("btnAssetRefresh")
    ?.addEventListener("click", loadAssetRequests);
  document
    .getElementById("btnAssetGoContracts")
    ?.addEventListener("click", () => {
      window.location.hash = "#/hop-dong";
    });
  document
    .getElementById("assetStatusFilter")
    ?.addEventListener("change", loadAssetRequests);
  document.getElementById("assetSearchInput")?.addEventListener("input", () => {
    clearTimeout(state._timer);
    state._timer = setTimeout(loadAssetRequests, 250);
  });

  document
    .querySelectorAll("[data-close-asset-modal]")
    .forEach((b) => b.addEventListener("click", closeModal));
  document
    .getElementById("btnAddAssetRow")
    ?.addEventListener("click", () =>
      appendAssetRow({ name: "", serial_number: "", condition: "Mới / Tốt" }),
    );

  document
    .getElementById("assetHandoverForm")
    ?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("handoverError");
      errBox.classList.add("hidden");

      const id = document.getElementById("handoverRequestId").value;
      const rows = Array.from(
        document.querySelectorAll("#handoverAssetRows .handover-asset-row"),
      );
      const assigned = rows
        .map((row) => ({
          name: row.querySelector('[data-field="name"]')?.value?.trim() || "",
          serial_number:
            row.querySelector('[data-field="serial_number"]')?.value?.trim() ||
            "",
          condition:
            row.querySelector('[data-field="condition"]')?.value?.trim() ||
            "Mới / Tốt",
          quantity: 1,
        }))
        .filter((x) => x.name);

      if (!assigned.length) {
        errBox.textContent = "Vui lòng nhập ít nhất 1 thiết bị bàn giao.";
        errBox.classList.remove("hidden");
        return;
      }

      const btn = document.getElementById("btnConfirmHandover");
      btn.disabled = true;
      try {
        await api.post(`/api/asset-requests/${id}/handover`, {
          assigned_assets_json: assigned,
          handover_note: document
            .getElementById("handoverNoteInput")
            .value.trim(),
        });
        closeModal();
        showToast("Đã hoàn tất bàn giao thiết bị!");
        await loadAssetRequests();
      } catch (err) {
        errBox.textContent =
          err?.response?.data?.message || "Không thể hoàn tất bàn giao.";
        errBox.classList.remove("hidden");
      } finally {
        btn.disabled = false;
      }
    });
};

// ==================== TAB 2: OFFBOARDING ASSET HANDOVERS ====================
const AR_STATUS_META = {
  SCHEDULED: { label: "Hẹn gửi", cls: "bg-slate-100 text-slate-700" },
  SENT: { label: "Đã gửi NV", cls: "bg-amber-100 text-amber-800" },
  SUBMITTED: { label: "Chờ kiểm kê duyệt", cls: "bg-blue-100 text-blue-800" },
  REVISION_REQUIRED: { label: "Yêu cầu bổ sung", cls: "bg-rose-100 text-rose-800" },
  APPROVED: { label: "Đã phê duyệt", cls: "bg-emerald-100 text-emerald-700" },
  CANCELLED: { label: "Đã hủy", cls: "bg-neutral-200 text-neutral-700" },
};

const arState = {
  tab: "onboarding",
  items: [],
  current: null,
};

const fmtMoney = (v) => `${Number(v || 0).toLocaleString("vi-VN")} ₫`;

const parseHashQuery = () => {
  const hash = window.location.hash || "";
  const idx = hash.indexOf("?");
  return idx >= 0 ? new URLSearchParams(hash.slice(idx + 1)) : new URLSearchParams();
};

const closeReturnModal = () => {
  const m = document.getElementById("modal-asset-return-detail");
  if (!m) return;
  m.classList.add("hidden");
  m.classList.remove("flex");
  arState.current = null;
};

const switchAssetTab = async (tab) => {
  arState.tab = tab === "returns" ? "returns" : "onboarding";
  const isReturns = arState.tab === "returns";
  document.getElementById("assetOnboardingPanel")?.classList.toggle("hidden", isReturns);
  document.getElementById("assetReturnsPanel")?.classList.toggle("hidden", !isReturns);

  const btnOn = document.getElementById("btnAssetTabOnboarding");
  const btnRet = document.getElementById("btnAssetTabReturns");
  const activeCls = "h-9 px-4 rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 transition-all bg-primary text-on-primary shadow-sm";
  const idleCls = "h-9 px-4 rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 transition-all text-on-surface-variant hover:bg-surface-container";
  if (btnOn) btnOn.className = isReturns ? idleCls : activeCls;
  if (btnRet) btnRet.className = isReturns ? activeCls : idleCls;

  if (isReturns) await loadAssetReturns();
  else await loadAssetRequests();
};

const renderAssetReturns = () => {
  const container = document.getElementById("assetReturnsContainer");
  if (!container) return;
  const keyword = (document.getElementById("arSearchInput")?.value || "").trim().toLowerCase();
  const statusFilter = document.getElementById("arStatusFilter")?.value || "ALL";

  const pending = arState.items.filter((x) => ["SCHEDULED", "SENT", "REVISION_REQUIRED"].includes(x.status)).length;
  const submitted = arState.items.filter((x) => x.status === "SUBMITTED").length;
  const approved = arState.items.filter((x) => x.status === "APPROVED").length;
  const deduction = arState.items.reduce((s, x) => s + Number(x.total_deduction_amount || 0), 0);

  const setT = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = String(v); };
  setT("arKpiPending", pending);
  setT("arKpiSubmitted", submitted);
  setT("arKpiApproved", approved);
  setT("arKpiDeduction", fmtMoney(deduction));

  const filtered = arState.items.filter((row) => {
    if (statusFilter !== "ALL" && row.status !== statusFilter) return false;
    if (!keyword) return true;
    return [row.handover_code, row.contract_code, row.employee_code, row.employee_name, row.department_name]
      .some((v) => String(v || "").toLowerCase().includes(keyword));
  });

  if (!filtered.length) {
    container.innerHTML = `<div class="py-10 text-center text-sm text-on-surface-variant">Chưa có phiếu thu hồi / thanh lý tài sản nào.</div>`;
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-left border-collapse text-sm">
        <thead>
          <tr class="border-b border-outline-variant/50 text-xs uppercase text-on-surface-variant">
            <th class="py-2.5 px-3">Mã phiếu</th>
            <th class="py-2.5 px-3">Nhân viên / HĐ</th>
            <th class="py-2.5 px-3">Số tài sản</th>
            <th class="py-2.5 px-3 text-right">Khấu trừ</th>
            <th class="py-2.5 px-3">Trạng thái</th>
            <th class="py-2.5 px-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant/30">
          ${filtered.map((row) => {
            const sm = AR_STATUS_META[row.status] || { label: row.status, cls: "bg-slate-100 text-slate-700" };
            const itemCount = Array.isArray(row.items) ? row.items.length : Number(row.item_count || 0);
            return `
              <tr class="hover:bg-surface-container-low/60">
                <td class="py-2.5 px-3 font-semibold text-primary whitespace-nowrap">${esc(row.handover_code)}</td>
                <td class="py-2.5 px-3">
                  <div class="font-semibold text-on-surface">${esc(row.employee_name || "—")} (${esc(row.employee_code || "—")})</div>
                  <div class="text-xs text-on-surface-variant">${esc(row.contract_code || "—")}${row.department_name ? ` · ${esc(row.department_name)}` : ""}</div>
                </td>
                <td class="py-2.5 px-3">${itemCount} thiết bị</td>
                <td class="py-2.5 px-3 text-right font-semibold ${Number(row.total_deduction_amount || 0) > 0 ? "text-rose-700" : "text-on-surface"}">${fmtMoney(row.total_deduction_amount)}</td>
                <td class="py-2.5 px-3 whitespace-nowrap"><span class="px-2 py-0.5 rounded-full text-xs font-semibold ${sm.cls}">${esc(sm.label)}</span></td>
                <td class="py-2.5 px-3 text-right whitespace-nowrap">
                  <button type="button" data-open-ar="${row.id}" class="h-8 px-3 rounded-lg bg-primary text-on-primary text-xs font-semibold hover:opacity-90">Xem / Xử lý</button>
                </td>
              </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>`;

  container.querySelectorAll("[data-open-ar]").forEach((btn) => {
    btn.addEventListener("click", () => void openAssetReturnDetail(Number(btn.dataset.openAr)));
  });
};

const loadAssetReturns = async () => {
  const container = document.getElementById("assetReturnsContainer");
  if (container) container.innerHTML = `<div class="py-8 text-center text-sm text-on-surface-variant">Đang tải danh sách phiếu thu hồi tài sản...</div>`;
  try {
    const res = await api.get("/asset-handovers");
    arState.items = res.data?.data?.items || res.data?.items || [];
    renderAssetReturns();
  } catch (err) {
    if (container) {
      container.innerHTML = `<div class="py-8 text-center text-sm text-error">${esc(err?.response?.data?.message || "Không thể tải danh sách phiếu thu hồi tài sản.")}</div>`;
    }
  }
};

const openAssetReturnDetail = async (id) => {
  const modal = document.getElementById("modal-asset-return-detail");
  if (!modal || !id) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  const body = document.getElementById("arDetailBody");
  const footer = document.getElementById("arDetailFooter");
  if (body) body.innerHTML = `<div class="py-8 text-center text-sm text-on-surface-variant">Đang tải chi tiết phiếu...</div>`;
  if (footer) footer.innerHTML = "";
  try {
    const res = await api.get(`/asset-handovers/${id}`);
    const detail = res.data?.data || res.data;
    arState.current = detail;
    const sm = AR_STATUS_META[detail.status] || { label: detail.status, cls: "bg-slate-100 text-slate-700" };
    const titleEl = document.getElementById("arDetailTitle");
    const badgeEl = document.getElementById("arDetailBadge");
    if (titleEl) titleEl.textContent = `Phiếu thu hồi tài sản ${detail.handover_code || `#${id}`}`;
    if (badgeEl) {
      badgeEl.textContent = sm.label;
      badgeEl.className = `px-2.5 py-0.5 rounded-full text-xs font-semibold ${sm.cls}`;
    }

    const perms = detail.permissions || {};
    const items = Array.isArray(detail.items) ? detail.items : [];
    const canInspect = Boolean(perms.canReview && ["SUBMITTED", "SENT", "REVISION_REQUIRED"].includes(detail.status));
    const canSubmit = Boolean(perms.canSubmit && ["SENT", "REVISION_REQUIRED"].includes(detail.status));

    const itemsHtml = items.length
      ? `<div class="overflow-x-auto border border-outline-variant/40 rounded-lg">
          <table class="w-full text-left text-xs border-collapse">
            <thead class="bg-surface-container-low text-on-surface-variant uppercase">
              <tr>
                <th class="py-2 px-2.5">Tài sản</th>
                <th class="py-2 px-2.5">Serial / Mã TS</th>
                <th class="py-2 px-2.5">Tình trạng</th>
                <th class="py-2 px-2.5 text-right">Khấu trừ (VNĐ)</th>
                <th class="py-2 px-2.5">Ghi chú</th>
              </tr>
            </thead>
            <tbody id="arItemsTbody" class="divide-y divide-outline-variant/30">
              ${items.map((it, idx) => `
                <tr data-ar-item-idx="${idx}">
                  <td class="py-2 px-2.5 font-medium">${esc(it.asset_name || it.name || "—")}</td>
                  <td class="py-2 px-2.5">${esc(it.serial_number || "—")}</td>
                  <td class="py-2 px-2.5">
                    ${canInspect
                      ? `<select data-ar-cond class="h-8 px-2 rounded border border-outline-variant bg-surface-container-lowest text-xs">
                           <option value="INTACT" ${it.return_condition === "INTACT" || !it.return_condition ? "selected" : ""}>Nguyên vẹn</option>
                           <option value="DAMAGED" ${it.return_condition === "DAMAGED" ? "selected" : ""}>Hỏng hóc</option>
                           <option value="LOST" ${it.return_condition === "LOST" ? "selected" : ""}>Mất</option>
                         </select>`
                      : esc(it.return_condition || "INTACT")}
                  </td>
                  <td class="py-2 px-2.5 text-right">
                    ${canInspect
                      ? `<input type="number" min="0" step="1000" data-ar-deduct value="${Number(it.deduction_amount || 0)}" class="h-8 w-28 px-2 rounded border border-outline-variant text-right bg-surface-container-lowest text-xs" />`
                      : fmtMoney(it.deduction_amount)}
                  </td>
                  <td class="py-2 px-2.5">
                    ${canInspect
                      ? `<input type="text" data-ar-note value="${esc(it.note || "")}" class="h-8 w-full px-2 rounded border border-outline-variant bg-surface-container-lowest text-xs" />`
                      : esc(it.note || "—")}
                  </td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>`
      : `<div class="rounded-lg border border-dashed border-outline-variant/60 p-4 text-center text-sm text-on-surface-variant">Không có thiết bị nào cần thu hồi.</div>`;

    if (body) {
      body.innerHTML = `
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg bg-surface-container-low p-3 text-sm">
          <div><span class="text-xs text-on-surface-variant">Nhân viên:</span><div class="font-semibold">${esc(detail.employee_name)} (${esc(detail.employee_code || "—")})</div></div>
          <div><span class="text-xs text-on-surface-variant">Hợp đồng:</span><div class="font-semibold">${esc(detail.contract_code || "—")}</div></div>
          <div><span class="text-xs text-on-surface-variant">Tổng khấu trừ:</span><div id="arDetailTotalDeduct" class="font-bold text-rose-700">${fmtMoney(detail.total_deduction_amount)}</div></div>
        </div>
        ${itemsHtml}
        ${canSubmit ? `<div><label class="block text-xs font-semibold text-on-surface-variant mb-1">Ghi chú của nhân viên</label><textarea id="arEmpNoteInput" rows="2" class="w-full rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 text-sm">${esc(detail.employee_note || "")}</textarea></div>` : detail.employee_note ? `<div class="text-sm"><span class="font-semibold">Ghi chú nhân viên:</span> ${esc(detail.employee_note)}</div>` : ""}
        ${canInspect ? `<div><label class="block text-xs font-semibold text-on-surface-variant mb-1">Ghi chú kiểm kê / phê duyệt</label><textarea id="arRevNoteInput" rows="2" class="w-full rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 text-sm">${esc(detail.reviewer_note || "")}</textarea></div>` : detail.reviewer_note ? `<div class="text-sm"><span class="font-semibold">Ghi chú kiểm kê:</span> ${esc(detail.reviewer_note)}</div>` : ""}
      `;
    }

    const collectItems = () =>
      items.map((it, idx) => {
        const tr = document.querySelector(`#arItemsTbody tr[data-ar-item-idx="${idx}"]`);
        if (!tr) return it;
        return {
          ...it,
          return_condition: tr.querySelector("[data-ar-cond]")?.value || it.return_condition || "INTACT",
          deduction_amount: Number(tr.querySelector("[data-ar-deduct]")?.value || 0),
          note: tr.querySelector("[data-ar-note]")?.value?.trim() || "",
        };
      });

    document.querySelectorAll("#arItemsTbody [data-ar-deduct]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const sum = collectItems().reduce((s, x) => s + Number(x.deduction_amount || 0), 0);
        const el = document.getElementById("arDetailTotalDeduct");
        if (el) el.textContent = fmtMoney(sum);
      });
    });

    if (footer) {
      const btns = [];
      if (detail.pdf_file_id) {
        btns.push(`<button type="button" id="btnArDownloadPdf" class="h-9 px-3.5 rounded-lg border border-primary text-primary text-sm font-semibold hover:bg-primary/5">Tải Biên bản PDF</button>`);
      }
      if (canSubmit) {
        btns.push(`<button type="button" id="btnArEmpSubmit" class="h-9 px-4 rounded-lg bg-primary text-on-primary text-sm font-semibold hover:opacity-90">Xác nhận bàn giao tài sản</button>`);
      }
      if (canInspect) {
        btns.push(`<button type="button" id="btnArReject" class="h-9 px-3.5 rounded-lg border border-rose-500 text-rose-700 text-sm font-semibold hover:bg-rose-50">Yêu cầu bổ sung</button>`);
        btns.push(`<button type="button" id="btnArApprove" class="h-9 px-4 rounded-lg bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800">Duyệt &amp; Xuất Biên bản PDF</button>`);
      }
      btns.push(`<button type="button" data-close-ar-modal class="h-9 px-3.5 rounded-lg border border-outline-variant text-sm">Đóng</button>`);
      footer.innerHTML = btns.join("");

      footer.querySelectorAll("[data-close-ar-modal]").forEach((b) => b.addEventListener("click", closeReturnModal));
      document.getElementById("btnArDownloadPdf")?.addEventListener("click", async () => {
        try {
          const pdfRes = await api.get(`/asset-handovers/${id}/pdf`, { responseType: "blob" });
          const url = URL.createObjectURL(pdfRes.data);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${detail.handover_code || `BGTS-${id}`}.pdf`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
        } catch (e) {
          showToast(e?.response?.data?.message || "Không thể tải biên bản PDF.", true);
        }
      });
      document.getElementById("btnArEmpSubmit")?.addEventListener("click", async () => {
        try {
          await api.post(`/asset-handovers/${id}/submit`, {
            employee_note: document.getElementById("arEmpNoteInput")?.value?.trim() || "",
          });
          showToast("Đã gửi xác nhận bàn giao tài sản!");
          closeReturnModal();
          await loadAssetReturns();
        } catch (e) {
          showToast(e?.response?.data?.message || "Không thể gửi xác nhận.", true);
        }
      });
      document.getElementById("btnArApprove")?.addEventListener("click", async () => {
        if (!window.confirm("Xác nhận duyệt thu hồi tài sản và xuất biên bản PDF?")) return;
        try {
          await api.post(`/asset-handovers/${id}/review`, {
            decision: "APPROVED",
            items: collectItems(),
            reviewer_note: document.getElementById("arRevNoteInput")?.value?.trim() || "",
          });
          showToast("Đã duyệt biên bản thu hồi tài sản & xuất PDF!");
          closeReturnModal();
          await loadAssetReturns();
        } catch (e) {
          showToast(e?.response?.data?.message || "Không thể phê duyệt.", true);
        }
      });
      document.getElementById("btnArReject")?.addEventListener("click", async () => {
        const note = document.getElementById("arRevNoteInput")?.value?.trim() || "";
        if (!note) return showToast("Vui lòng nhập lý do yêu cầu bổ sung.", true);
        try {
          await api.post(`/asset-handovers/${id}/review`, {
            decision: "REVISION_REQUIRED",
            items: collectItems(),
            reviewer_note: note,
          });
          showToast("Đã gửi yêu cầu bổ sung bàn giao tài sản.");
          closeReturnModal();
          await loadAssetReturns();
        } catch (e) {
          showToast(e?.response?.data?.message || "Không thể gửi yêu cầu bổ sung.", true);
        }
      });
    }
  } catch (err) {
    if (body) body.innerHTML = `<div class="py-8 text-center text-sm text-error">${esc(err?.response?.data?.message || "Không thể tải chi tiết phiếu.")}</div>`;
  }
};

const bindReturnTabEvents = () => {
  document.getElementById("btnAssetTabOnboarding")?.addEventListener("click", () => void switchAssetTab("onboarding"));
  document.getElementById("btnAssetTabReturns")?.addEventListener("click", () => void switchAssetTab("returns"));
  document.getElementById("arSearchInput")?.addEventListener("input", renderAssetReturns);
  document.getElementById("arStatusFilter")?.addEventListener("change", renderAssetReturns);
  document.querySelectorAll("#modal-asset-return-detail [data-close-ar-modal]").forEach((b) => {
    b.addEventListener("click", closeReturnModal);
  });
};

export const initAssetRequests = async (user = getCurrentUser(), options = {}) => {
  if (!user) {
    logout();
    return;
  }
  state.user = user;
  ensureViewMounted();
  if (!window.__HRM_SPA__) setupShell(user);
  bindEvents();
  bindReturnTabEvents();

  const params = parseHashQuery();
  const deepId = Number(params.get("assetHandoverId") || 0);
  const startReturns =
    options?.initialTab === "returns" ||
    params.get("tab") === "returns" ||
    deepId > 0;
  await switchAssetTab(startReturns ? "returns" : "onboarding");
  if (deepId > 0) {
    await openAssetReturnDetail(deepId);
  }
};
