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

const showToast = (message, isError = false) => {
  document.getElementById("assetToast")?.remove();
  const el = document.createElement("div");
  el.id = "assetToast";
  el.className = `fixed bottom-5 right-5 z-[250] max-w-md px-4 py-3 rounded-xl shadow-xl text-sm font-medium text-white ${
    isError ? "bg-rose-600" : "bg-slate-900"
  }`;
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4000);
};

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
  main.appendChild(document.importNode(view, true));
  const modal = doc.getElementById("modal-asset-handover");
  if (modal) document.body.appendChild(document.importNode(modal, true));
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
  row.querySelector("[data-remove-row]")?.addEventListener("click", () => row.remove());
  container.appendChild(row);
};

const openHandoverModal = (reqItem) => {
  document.getElementById("handoverError")?.classList.add("hidden");
  document.getElementById("handoverRequestId").value = String(reqItem.id);
  document.getElementById("handoverNoteInput").value = reqItem.handover_note || "";

  document.getElementById("handoverEmployeeSummary").innerHTML = `
    <div class="font-bold text-on-surface">${esc(reqItem.employee_name)} ${reqItem.employee_code ? `(${esc(reqItem.employee_code)})` : ""}</div>
    <div class="text-xs text-on-surface-variant">
      Hợp đồng: <strong class="font-mono">${esc(reqItem.contract_code)}</strong> · Phòng ban: ${esc(reqItem.department || "—")} · Ngày nhận việc: ${formatDate(reqItem.start_date)}
    </div>`;

  const rowsWrap = document.getElementById("handoverAssetRows");
  rowsWrap.innerHTML = "";
  const recommended = Array.isArray(reqItem.recommended_kit_json) ? reqItem.recommended_kit_json : [];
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
  const handed = state.requests.filter((r) => r.status === "handed_over").length;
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
              const recKit = Array.isArray(r.recommended_kit_json) ? r.recommended_kit_json : [];
              const assigned = Array.isArray(r.assigned_assets_json) ? r.assigned_assets_json : [];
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
                            .map((k) => `<span class="px-2 py-0.5 rounded bg-surface-container-high text-xs">${esc(k.name || k)}</span>`)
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
      const item = state.requests.find((x) => x.id === Number(btn.dataset.assetHandover));
      if (item) openHandoverModal(item);
    }),
  );

  container.querySelectorAll("[data-asset-cancel]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (!window.confirm("Bạn có chắc muốn hủy phiếu cấp phát thiết bị này?")) return;
      try {
        await api.patch(`/api/asset-requests/${btn.dataset.assetCancel}/cancel`, {});
        showToast("Đã hủy phiếu cấp phát thiết bị.");
        await loadAssetRequests();
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể hủy phiếu cấp phát.", true);
      }
    }),
  );
};

const loadAssetRequests = async () => {
  const search = document.getElementById("assetSearchInput")?.value?.trim() || "";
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
    showToast(err?.response?.data?.message || "Không thể tải danh sách cấp phát thiết bị.", true);
  }
  renderRequests();
  updateKpis();
};

const bindEvents = () => {
  document.getElementById("btnAssetRefresh")?.addEventListener("click", loadAssetRequests);
  document.getElementById("btnAssetGoContracts")?.addEventListener("click", () => {
    window.location.hash = "#/hop-dong";
  });
  document.getElementById("assetStatusFilter")?.addEventListener("change", loadAssetRequests);
  document.getElementById("assetSearchInput")?.addEventListener("input", () => {
    clearTimeout(state._timer);
    state._timer = setTimeout(loadAssetRequests, 250);
  });

  document.querySelectorAll("[data-close-asset-modal]").forEach((b) =>
    b.addEventListener("click", closeModal),
  );
  document.getElementById("btnAddAssetRow")?.addEventListener("click", () =>
    appendAssetRow({ name: "", serial_number: "", condition: "Mới / Tốt" }),
  );

  document.getElementById("assetHandoverForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("handoverError");
    errBox.classList.add("hidden");

    const id = document.getElementById("handoverRequestId").value;
    const rows = Array.from(document.querySelectorAll("#handoverAssetRows .handover-asset-row"));
    const assigned = rows
      .map((row) => ({
        name: row.querySelector('[data-field="name"]')?.value?.trim() || "",
        serial_number: row.querySelector('[data-field="serial_number"]')?.value?.trim() || "",
        condition: row.querySelector('[data-field="condition"]')?.value?.trim() || "Mới / Tốt",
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
        handover_note: document.getElementById("handoverNoteInput").value.trim(),
      });
      closeModal();
      showToast("Đã hoàn tất bàn giao thiết bị!");
      await loadAssetRequests();
    } catch (err) {
      errBox.textContent = err?.response?.data?.message || "Không thể hoàn tất bàn giao.";
      errBox.classList.remove("hidden");
    } finally {
      btn.disabled = false;
    }
  });
};

export const initAssetRequests = async (user = getCurrentUser()) => {
  if (!user) {
    logout();
    return;
  }
  state.user = user;
  ensureViewMounted();
  if (!window.__HRM_SPA__) setupShell(user);
  bindEvents();
  await loadAssetRequests();
};
