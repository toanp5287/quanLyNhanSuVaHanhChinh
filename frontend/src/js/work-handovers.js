import workHandoversHtml from "../pages/work-handovers.html?raw";
import api from "../services/api.js";
import { getCurrentUser, logout } from "../services/auth.service.js";
import { setupShell } from "./home.js";

const STATUS_META = {
  SCHEDULED: { label: "Hẹn gửi", cls: "bg-slate-100 text-slate-700 border border-slate-300" },
  SENT: { label: "Đã gửi NV", cls: "bg-amber-100 text-amber-800" },
  SUBMITTED: { label: "Chờ QL duyệt", cls: "bg-blue-100 text-blue-800" },
  REVISION_REQUIRED: { label: "Yêu cầu bổ sung", cls: "bg-rose-100 text-rose-800" },
  APPROVED: { label: "Đã phê duyệt", cls: "bg-emerald-100 text-emerald-700" },
  CANCELLED: { label: "Đã hủy", cls: "bg-neutral-200 text-neutral-700" },
};

const TASK_STATUS_OPTIONS = [
  { value: "DONE", label: "Đã hoàn tất" },
  { value: "IN_PROGRESS", label: "Đang thực hiện" },
  { value: "PENDING", label: "Chờ xử lý" },
];

const state = {
  user: null,
  items: [],
  currentDetail: null,
  rescheduleTarget: null,
  searchTimer: null,
};

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const fmtDate = (val) => {
  if (!val) return "—";
  const [y, m, d] = String(val).slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : esc(val);
};

const fmtDateTime = (val) => {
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

const showToast = (msg, isError = false) =>
  window.showToast?.(msg, isError ? "error" : "success");

const isHrOrAdmin = (user) => {
  const role = String(user?.role_id || "").toUpperCase();
  const perms = Array.isArray(user?.permissions) ? user.permissions : [];
  return (
    ["SUPER_ADMIN", "HR_ADMIN", "DIRECTOR"].includes(role) ||
    perms.includes("HR.CONTRACT_MANAGE") ||
    perms.includes("ADMIN.FULL")
  );
};

const isStaffRole = (user) => {
  const role = String(user?.role_id || "").toUpperCase();
  return isHrOrAdmin(user) || role === "MANAGER";
};

const parseHashParam = (key) => {
  const hash = window.location.hash || "";
  const qIdx = hash.indexOf("?");
  if (qIdx < 0) return null;
  return new URLSearchParams(hash.slice(qIdx + 1)).get(key);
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
};

const ensureViewMounted = () => {
  if (!window.__HRM_SPA__) return;
  const main = document.querySelector("main");
  if (!main) return;
  const doc = new DOMParser().parseFromString(workHandoversHtml, "text/html");
  const view = doc.querySelector("main > div");
  if (!view) return;
  main.innerHTML = "";
  ["modal-work-handover-detail", "modal-wh-reschedule"].forEach((id) =>
    document.getElementById(id)?.remove(),
  );
  main.appendChild(document.importNode(view, true));
  ["modal-work-handover-detail", "modal-wh-reschedule"].forEach((id) => {
    const m = doc.getElementById(id);
    if (m) document.body.appendChild(document.importNode(m, true));
  });
};

const openPdfBlob = async (id, fileName = "bien-ban-ban-giao-cong-viec.pdf") => {
  try {
    const res = await api.get(`/api/work-handovers/${id}/pdf`, { responseType: "blob" });
    const blobUrl = URL.createObjectURL(res.data);
    const win = window.open(blobUrl, "_blank", "noopener");
    if (!win) {
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
  } catch (err) {
    showToast(err?.response?.data?.message || "Không thể tải biên bản PDF.", true);
  }
};

const updateKpis = () => {
  const list = state.items || [];
  const pending = list.filter((x) => ["SENT", "REVISION_REQUIRED", "SCHEDULED"].includes(x.status)).length;
  const submitted = list.filter((x) => x.status === "SUBMITTED").length;
  const approved = list.filter((x) => x.status === "APPROVED").length;
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(v);
  };
  set("whKpiPending", pending);
  set("whKpiSubmitted", submitted);
  set("whKpiApproved", approved);
  set("whKpiTotal", list.length);
};

const renderTable = () => {
  const container = document.getElementById("whTableContainer");
  if (!container) return;

  if (!state.items.length) {
    container.innerHTML = `
      <div class="py-12 px-4 text-center border border-dashed border-outline-variant rounded-xl">
        <span class="material-symbols-outlined text-4xl text-outline">assignment_turned_in</span>
        <p class="mt-2 font-semibold text-on-surface">Chưa có phiếu bàn giao công việc nào</p>
        <p class="text-sm text-on-surface-variant mt-1">Phiếu sẽ tự động xuất hiện khi HR xác nhận chấm dứt hợp đồng khi hết hạn và đến lịch gửi.</p>
      </div>`;
    return;
  }

  const hrAdmin = isHrOrAdmin(state.user);
  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-sm text-left border-collapse">
        <thead>
          <tr class="border-b border-outline-variant/50 text-xs uppercase text-on-surface-variant bg-surface-container-low/50">
            <th class="py-3 px-3">Mã phiếu / HĐ</th>
            <th class="py-3 px-3">Nhân viên</th>
            <th class="py-3 px-3">Quản lý duyệt</th>
            <th class="py-3 px-3 text-center">Số đầu việc</th>
            <th class="py-3 px-3">Trạng thái &amp; Lịch gửi</th>
            <th class="py-3 px-3 text-right">Thao tác</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant/30">
          ${state.items
            .map((item) => {
              const sm = STATUS_META[item.status] || STATUS_META.SENT;
              const isRev = item.status === "REVISION_REQUIRED";
              return `
                <tr class="hover:bg-primary/5 align-top ${isRev ? "bg-rose-50/50" : ""}">
                  <td class="py-3 px-3">
                    <div class="font-mono font-semibold text-primary">${esc(item.handover_code)}</div>
                    <div class="text-xs text-on-surface-variant">HĐ: <span class="font-mono">${esc(item.contract_code)}</span> · Hết hạn: ${fmtDate(item.contract_end_date)}</div>
                  </td>
                  <td class="py-3 px-3">
                    <div class="font-semibold text-on-surface">${esc(item.employee_name)}</div>
                    <div class="text-xs text-on-surface-variant">${esc(item.employee_code || "—")} · ${esc(item.department_name || "—")}</div>
                  </td>
                  <td class="py-3 px-3 text-on-surface-variant">
                    ${esc(item.manager_name || "Chưa gắn quản lý")}
                  </td>
                  <td class="py-3 px-3 text-center font-semibold">${esc(item.item_count ?? 0)}</td>
                  <td class="py-3 px-3 whitespace-nowrap">
                    <span class="inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${sm.cls}">${sm.label}</span>
                    ${
                      item.status === "SCHEDULED" && item.scheduled_send_at
                        ? `<div class="text-[11px] text-on-surface-variant mt-1">Hẹn gửi: ${fmtDateTime(item.scheduled_send_at)}</div>`
                        : item.approved_at
                          ? `<div class="text-[11px] text-emerald-700 mt-1">Duyệt: ${fmtDateTime(item.approved_at)}</div>`
                          : item.sent_at
                            ? `<div class="text-[11px] text-on-surface-variant mt-1">Gửi: ${fmtDateTime(item.sent_at)}</div>`
                            : ""
                    }
                  </td>
                  <td class="py-3 px-3 text-right whitespace-nowrap space-x-1">
                    <button type="button" data-wh-open="${item.id}" class="h-8 px-3 rounded-lg bg-primary text-on-primary hover:opacity-90 text-xs font-semibold">Mở phiếu</button>
                    ${
                      hrAdmin && item.status === "SCHEDULED"
                        ? `<button type="button" data-wh-reschedule="${item.id}" class="h-8 px-2.5 rounded-lg border border-outline-variant hover:bg-surface-container text-xs font-medium">Đổi lịch / Gửi ngay</button>`
                        : ""
                    }
                    ${
                      item.status === "APPROVED" && item.pdf_file_id
                        ? `<button type="button" data-wh-pdf="${item.id}" data-wh-pdf-name="${esc(item.pdf_file_name || `${item.handover_code}.pdf`)}" class="h-8 px-2.5 rounded-lg border border-emerald-600 text-emerald-700 hover:bg-emerald-50 text-xs font-semibold">PDF</button>`
                        : ""
                    }
                  </td>
                </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;
};

const loadWorkHandovers = async () => {
  const container = document.getElementById("whTableContainer");
  if (container) {
    container.innerHTML = `<div class="py-10 text-center text-sm text-on-surface-variant">Đang tải danh sách bàn giao công việc...</div>`;
  }
  const keyword = document.getElementById("whSearchInput")?.value?.trim() || "";
  const status = document.getElementById("whStatusFilter")?.value || "ALL";
  try {
    const res = await api.get("/api/work-handovers", {
      params: {
        ...(keyword ? { keyword } : {}),
        ...(status && status !== "ALL" ? { status } : {}),
      },
    });
    state.items = Array.isArray(res.data?.data?.items) ? res.data.data.items : [];
  } catch (err) {
    state.items = [];
    showToast(err?.response?.data?.message || "Không thể tải danh sách bàn giao công việc.", true);
  }
  renderTable();
  updateKpis();
};

const buildWorkItemRowHtml = (item = {}, editable = false) => {
  if (!editable) {
    const statusLabel =
      TASK_STATUS_OPTIONS.find((o) => o.value === String(item.completion_status || "").toUpperCase())
        ?.label ||
      item.completion_status ||
      "—";
    return `
      <tr class="border-b border-outline-variant/30 align-top">
        <td class="py-2.5 px-2.5">
          <div class="font-semibold text-on-surface">${esc(item.task_title || "—")}</div>
          ${item.task_description ? `<div class="text-xs text-on-surface-variant mt-0.5 whitespace-pre-line">${esc(item.task_description)}</div>` : ""}
        </td>
        <td class="py-2.5 px-2.5 text-xs break-all text-primary">${esc(item.document_links || "—")}</td>
        <td class="py-2.5 px-2.5 text-xs">${esc(item.receiver_display_name || item.receiver_name || "—")}</td>
        <td class="py-2.5 px-2.5 text-xs whitespace-nowrap">${esc(statusLabel)}</td>
      </tr>`;
  }

  return `
    <tr class="wh-edit-row border-b border-outline-variant/30 align-top">
      <td class="py-2 px-1.5 space-y-1.5">
        <input type="text" data-wh-field="task_title" required placeholder="Tên đầu việc *" value="${esc(item.task_title || "")}" class="w-full h-8 px-2 rounded border border-outline-variant bg-surface-container-lowest text-xs font-medium" />
        <textarea data-wh-field="task_description" rows="2" placeholder="Mô tả tiến độ, lưu ý bàn giao..." class="w-full px-2 py-1 rounded border border-outline-variant bg-surface-container-lowest text-xs">${esc(item.task_description || "")}</textarea>
      </td>
      <td class="py-2 px-1.5">
        <textarea data-wh-field="document_links" rows="3" placeholder="Link Google Drive, Jira, tài liệu..." class="w-full px-2 py-1 rounded border border-outline-variant bg-surface-container-lowest text-xs">${esc(item.document_links || "")}</textarea>
      </td>
      <td class="py-2 px-1.5">
        <input type="text" data-wh-field="receiver_name" placeholder="Tên người tiếp nhận" value="${esc(item.receiver_display_name || item.receiver_name || "")}" class="w-full h-8 px-2 rounded border border-outline-variant bg-surface-container-lowest text-xs" />
        <input type="hidden" data-wh-field="receiver_employee_id" value="${esc(item.receiver_employee_id || "")}" />
      </td>
      <td class="py-2 px-1.5">
        <select data-wh-field="completion_status" class="w-full h-8 px-1.5 rounded border border-outline-variant bg-surface-container-lowest text-xs">
          ${TASK_STATUS_OPTIONS.map(
            (opt) =>
              `<option value="${opt.value}" ${String(item.completion_status || "IN_PROGRESS").toUpperCase() === opt.value ? "selected" : ""}>${opt.label}</option>`,
          ).join("")}
        </select>
      </td>
      <td class="py-2 px-1 text-center">
        <button type="button" data-wh-remove-row class="w-7 h-7 rounded text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center" title="Xóa dòng">
          <span class="material-symbols-outlined text-[17px]">delete</span>
        </button>
      </td>
    </tr>`;
};

const collectWorkItemsFromDom = () => {
  const rows = Array.from(document.querySelectorAll("#whItemsTbody .wh-edit-row"));
  return rows
    .map((tr, idx) => ({
      task_title: tr.querySelector('[data-wh-field="task_title"]')?.value?.trim() || "",
      task_description: tr.querySelector('[data-wh-field="task_description"]')?.value?.trim() || "",
      document_links: tr.querySelector('[data-wh-field="document_links"]')?.value?.trim() || "",
      receiver_name: tr.querySelector('[data-wh-field="receiver_name"]')?.value?.trim() || "",
      receiver_employee_id:
        Number(tr.querySelector('[data-wh-field="receiver_employee_id"]')?.value || 0) || null,
      completion_status: tr.querySelector('[data-wh-field="completion_status"]')?.value || "IN_PROGRESS",
      sort_order: idx + 1,
    }))
    .filter((item) => item.task_title);
};

const renderDetailModal = (detail) => {
  state.currentDetail = detail;
  const sm = STATUS_META[detail.status] || STATUS_META.SENT;
  const canEdit = Boolean(detail.permissions?.canEdit);
  const canReview = Boolean(detail.permissions?.canReview) && detail.status === "SUBMITTED";
  const hrAdmin = isHrOrAdmin(state.user);

  document.getElementById("whDetailTitle").textContent = `${detail.handover_code} — ${detail.employee_name}`;
  const badge = document.getElementById("whDetailBadge");
  badge.textContent = sm.label;
  badge.className = `px-2.5 py-0.5 rounded-full text-xs font-semibold ${sm.cls}`;

  const revisionBox =
    detail.status === "REVISION_REQUIRED" && detail.manager_comment
      ? `<div class="rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-sm text-rose-900">
           <div class="font-bold flex items-center gap-1.5">
             <span class="material-symbols-outlined text-[18px] text-rose-600">warning</span>
             <span>Quản lý yêu cầu bổ sung bàn giao</span>
           </div>
           <p class="mt-1 whitespace-pre-line">${esc(detail.manager_comment)}</p>
         </div>`
      : "";

  const approvedBox =
    detail.status === "APPROVED"
      ? `<div class="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-sm text-emerald-900 flex flex-wrap items-center justify-between gap-2">
           <div>
             <div class="font-bold">Đã phê duyệt bàn giao công việc (${fmtDateTime(detail.approved_at)})</div>
             ${detail.manager_comment ? `<div class="text-xs mt-0.5">Nhận xét: ${esc(detail.manager_comment)}</div>` : ""}
           </div>
           ${
             detail.pdf_file_id
               ? `<button type="button" id="btnWhDetailDownloadPdf" class="h-8 px-3 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold inline-flex items-center gap-1">
                    <span class="material-symbols-outlined text-[16px]">picture_as_pdf</span>
                    <span>Xem / Tải Biên bản PDF</span>
                  </button>`
               : ""
           }
         </div>`
      : "";

  const itemsList = Array.isArray(detail.items) ? detail.items : [];
  const rowsHtml = canEdit
    ? (itemsList.length ? itemsList : [{}]).map((it) => buildWorkItemRowHtml(it, true)).join("")
    : itemsList.length
      ? itemsList.map((it) => buildWorkItemRowHtml(it, false)).join("")
      : `<tr><td colspan="4" class="py-6 text-center text-xs text-on-surface-variant">Chưa có đầu việc bàn giao nào được nhập.</td></tr>`;

  const body = document.getElementById("whDetailBody");
  body.innerHTML = `
    ${revisionBox}
    ${approvedBox}
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-surface-container-low/70 border border-outline-variant/40 p-3.5 text-xs">
      <div><span class="text-on-surface-variant block">Nhân viên</span><strong class="text-on-surface">${esc(detail.employee_name)} (${esc(detail.employee_code || "—")})</strong></div>
      <div><span class="text-on-surface-variant block">Phòng ban</span><strong class="text-on-surface">${esc(detail.department_name || "—")}</strong></div>
      <div><span class="text-on-surface-variant block">Hợp đồng &amp; Hết hạn</span><strong class="font-mono text-primary">${esc(detail.contract_code)}</strong> (${fmtDate(detail.contract_end_date)})</div>
      <div><span class="text-on-surface-variant block">Quản lý trực tiếp</span><strong class="text-on-surface">${esc(detail.manager_name || "Chưa gắn")}</strong></div>
    </div>

    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-bold uppercase tracking-wide text-on-surface-variant">Danh mục đầu việc &amp; tài liệu bàn giao</h3>
        ${
          canEdit
            ? `<button type="button" id="btnWhAddRow" class="h-7 px-2.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 text-xs font-semibold inline-flex items-center gap-1">
                 <span class="material-symbols-outlined text-[15px]">add</span>
                 <span>Thêm đầu việc</span>
               </button>`
            : ""
        }
      </div>
      <div class="overflow-x-auto rounded-lg border border-outline-variant/40">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="bg-surface-container-low text-xs uppercase text-on-surface-variant border-b border-outline-variant/40">
              <th class="py-2 px-2.5 w-[35%]">Đầu việc &amp; Mô tả</th>
              <th class="py-2 px-2.5 w-[25%]">Tài liệu / Link</th>
              <th class="py-2 px-2.5 w-[20%]">Người tiếp nhận</th>
              <th class="py-2 px-2.5 w-[15%]">Trạng thái</th>
              ${canEdit ? `<th class="py-2 px-1 w-[5%]"></th>` : ""}
            </tr>
          </thead>
          <tbody id="whItemsTbody">${rowsHtml}</tbody>
        </table>
      </div>
    </div>

    <div>
      <label class="block text-xs font-semibold text-on-surface-variant mb-1">Ghi chú của nhân viên</label>
      ${
        canEdit
          ? `<textarea id="whEmployeeNote" rows="2" placeholder="Ghi chú thêm về bàn giao tài khoản, mật khẩu, lịch họp..." class="w-full rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 text-sm">${esc(detail.employee_note || "")}</textarea>`
          : `<div class="rounded-lg bg-surface-container-low/60 border border-outline-variant/30 px-3 py-2 text-sm text-on-surface whitespace-pre-line">${esc(detail.employee_note || "Không có ghi chú")}</div>`
      }
    </div>

    ${
      canReview
        ? `<div class="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 space-y-2">
             <label class="block text-xs font-bold uppercase text-blue-900" for="whManagerReviewComment">Nhận xét của Quản lý (bắt buộc nếu Yêu cầu bổ sung)</label>
             <textarea id="whManagerReviewComment" rows="2" placeholder="Nhập nhận xét phê duyệt hoặc các mục cần nhân viên bổ sung..." class="w-full rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm"></textarea>
           </div>`
        : ""
    }
  `;

  const footer = document.getElementById("whDetailFooter");
  const btns = [];
  btns.push(`<button type="button" data-close-wh-modal class="h-9 px-4 rounded-lg border border-outline-variant text-sm hover:bg-surface-container">Đóng</button>`);
  if (hrAdmin && detail.status === "SCHEDULED") {
    btns.push(`<button type="button" id="btnWhDetailReschedule" class="h-9 px-4 rounded-lg bg-amber-600 text-white hover:bg-amber-700 text-sm font-semibold">Đổi lịch / Gửi ngay</button>`);
  }
  if (canEdit) {
    btns.push(`<button type="button" id="btnWhSaveDraft" class="h-9 px-4 rounded-lg border border-primary text-primary hover:bg-primary/10 text-sm font-semibold">Lưu nháp</button>`);
    btns.push(`<button type="button" id="btnWhSubmit" class="h-9 px-4 rounded-lg bg-primary text-on-primary hover:opacity-90 text-sm font-semibold">Gửi Quản lý duyệt</button>`);
  }
  if (canReview) {
    btns.push(`<button type="button" id="btnWhRequestRevision" class="h-9 px-4 rounded-lg border border-rose-500 text-rose-700 hover:bg-rose-50 text-sm font-semibold">Yêu cầu bổ sung</button>`);
    btns.push(`<button type="button" id="btnWhApprove" class="h-9 px-4 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-sm font-semibold">Phê duyệt &amp; Xuất PDF</button>`);
  }
  footer.innerHTML = btns.join("");

  openModal("modal-work-handover-detail");
};

const openWorkHandoverDetail = async (id) => {
  try {
    const res = await api.get(`/api/work-handovers/${id}`);
    if (res.data?.data) renderDetailModal(res.data.data);
  } catch (err) {
    showToast(err?.response?.data?.message || "Không thể tải chi tiết phiếu bàn giao.", true);
  }
};

const openRescheduleModal = (item) => {
  state.rescheduleTarget = item;
  const info = document.getElementById("whRescheduleInfo");
  if (info) {
    info.innerHTML = `Phiếu <strong class="font-mono">${esc(item.handover_code)}</strong> · Nhân viên <strong>${esc(item.employee_name)}</strong> · Lịch hiện tại: <strong>${fmtDateTime(item.scheduled_send_at)}</strong>`;
  }
  const dateInput = document.getElementById("whRescheduleDate");
  if (dateInput) {
    dateInput.value = item.scheduled_send_at ? String(item.scheduled_send_at).slice(0, 10) : "";
  }
  openModal("modal-wh-reschedule");
};

const bindEvents = () => {
  const root = document.getElementById("workHandoversRoot");
  if (!root) return;

  document.getElementById("btnWhRefresh")?.addEventListener("click", loadWorkHandovers);
  document.getElementById("btnWhGoAssetReturns")?.addEventListener("click", () => {
    window.location.hash = "#/cap-phat-thiet-bi?tab=returns";
  });
  document.getElementById("whStatusFilter")?.addEventListener("change", loadWorkHandovers);
  document.getElementById("whSearchInput")?.addEventListener("input", () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(loadWorkHandovers, 250);
  });

  document.getElementById("whTableContainer")?.addEventListener("click", (e) => {
    const openBtn = e.target.closest("[data-wh-open]");
    if (openBtn) {
      openWorkHandoverDetail(Number(openBtn.dataset.whOpen));
      return;
    }
    const reschedBtn = e.target.closest("[data-wh-reschedule]");
    if (reschedBtn) {
      const found = state.items.find((x) => x.id === Number(reschedBtn.dataset.whReschedule));
      if (found) openRescheduleModal(found);
      return;
    }
    const pdfBtn = e.target.closest("[data-wh-pdf]");
    if (pdfBtn) {
      openPdfBlob(Number(pdfBtn.dataset.whPdf), pdfBtn.dataset.whPdfName);
    }
  });

  document.getElementById("modal-work-handover-detail")?.addEventListener("click", async (e) => {
    if (e.target.closest("[data-close-wh-modal]")) {
      closeModal("modal-work-handover-detail");
      return;
    }
    if (e.target.closest("#btnWhAddRow")) {
      const tbody = document.getElementById("whItemsTbody");
      if (tbody) tbody.insertAdjacentHTML("beforeend", buildWorkItemRowHtml({}, true));
      return;
    }
    const rmBtn = e.target.closest("[data-wh-remove-row]");
    if (rmBtn) {
      rmBtn.closest("tr")?.remove();
      return;
    }
    if (e.target.closest("#btnWhDetailDownloadPdf") && state.currentDetail) {
      openPdfBlob(
        state.currentDetail.id,
        state.currentDetail.pdf_file_name || `${state.currentDetail.handover_code}.pdf`,
      );
      return;
    }
    if (e.target.closest("#btnWhDetailReschedule") && state.currentDetail) {
      openRescheduleModal(state.currentDetail);
      return;
    }
    if (e.target.closest("#btnWhSaveDraft") && state.currentDetail) {
      const items = collectWorkItemsFromDom();
      const employee_note = document.getElementById("whEmployeeNote")?.value?.trim() || "";
      try {
        const res = await api.put(`/api/work-handovers/${state.currentDetail.id}/draft`, {
          items,
          employee_note,
        });
        showToast("Đã lưu nháp bàn giao công việc.");
        if (res.data?.data) renderDetailModal(res.data.data);
        await loadWorkHandovers();
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể lưu nháp.", true);
      }
      return;
    }
    if (e.target.closest("#btnWhSubmit") && state.currentDetail) {
      const items = collectWorkItemsFromDom();
      if (!items.length) {
        showToast("Vui lòng nhập ít nhất 1 đầu việc bàn giao trước khi gửi duyệt.", true);
        return;
      }
      const employee_note = document.getElementById("whEmployeeNote")?.value?.trim() || "";
      try {
        const res = await api.post(`/api/work-handovers/${state.currentDetail.id}/submit`, {
          items,
          employee_note,
        });
        showToast("Đã gửi phiếu bàn giao công việc cho Quản lý duyệt!");
        if (res.data?.data) renderDetailModal(res.data.data);
        await loadWorkHandovers();
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể gửi duyệt.", true);
      }
      return;
    }
    if (e.target.closest("#btnWhRequestRevision") && state.currentDetail) {
      const comment = document.getElementById("whManagerReviewComment")?.value?.trim() || "";
      if (!comment) {
        showToast("Vui lòng nhập nội dung cần nhân viên bổ sung.", true);
        return;
      }
      try {
        const res = await api.post(`/api/work-handovers/${state.currentDetail.id}/review`, {
          decision: "REVISION_REQUIRED",
          comment,
        });
        showToast("Đã gửi yêu cầu bổ sung bàn giao cho nhân viên.");
        if (res.data?.data) renderDetailModal(res.data.data);
        await loadWorkHandovers();
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể yêu cầu bổ sung.", true);
      }
      return;
    }
    if (e.target.closest("#btnWhApprove") && state.currentDetail) {
      if (!window.confirm("Phê duyệt phiếu bàn giao công việc này và xuất biên bản PDF lưu vào hồ sơ hợp đồng?")) {
        return;
      }
      const comment = document.getElementById("whManagerReviewComment")?.value?.trim() || "";
      try {
        const res = await api.post(`/api/work-handovers/${state.currentDetail.id}/review`, {
          decision: "APPROVED",
          comment,
        });
        showToast("Đã phê duyệt bàn giao công việc và lưu biên bản PDF!");
        if (res.data?.data) renderDetailModal(res.data.data);
        await loadWorkHandovers();
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể phê duyệt.", true);
      }
    }
  });

  document.getElementById("modal-wh-reschedule")?.addEventListener("click", async (e) => {
    if (e.target.closest("[data-close-wh-reschedule]")) {
      closeModal("modal-wh-reschedule");
      return;
    }
    if (e.target.closest("#btnWhRescheduleSave") && state.rescheduleTarget) {
      const scheduled_send_at = document.getElementById("whRescheduleDate")?.value?.trim() || "";
      if (!scheduled_send_at) {
        showToast("Vui lòng chọn ngày hẹn gửi mới.", true);
        return;
      }
      try {
        const res = await api.patch(`/api/work-handovers/${state.rescheduleTarget.id}/reschedule`, {
          scheduled_send_at,
        });
        closeModal("modal-wh-reschedule");
        showToast("Đã cập nhật lịch hẹn gửi phiếu bàn giao công việc.");
        if (state.currentDetail?.id === state.rescheduleTarget.id && res.data?.data) {
          renderDetailModal(res.data.data);
        }
        await loadWorkHandovers();
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể đổi lịch gửi.", true);
      }
      return;
    }
    if (e.target.closest("#btnWhRescheduleSendNow") && state.rescheduleTarget) {
      if (!window.confirm("Gửi ngay phiếu bàn giao công việc này cho nhân viên?")) return;
      try {
        const res = await api.patch(`/api/work-handovers/${state.rescheduleTarget.id}/reschedule`, {
          send_now: true,
        });
        closeModal("modal-wh-reschedule");
        showToast("Đã gửi ngay phiếu bàn giao công việc cho nhân viên!");
        if (state.currentDetail?.id === state.rescheduleTarget.id && res.data?.data) {
          renderDetailModal(res.data.data);
        }
        await loadWorkHandovers();
      } catch (err) {
        showToast(err?.response?.data?.message || "Không thể gửi ngay.", true);
      }
    }
  });
};

export const initWorkHandovers = async (user = getCurrentUser()) => {
  if (!user) {
    logout();
    return;
  }
  state.user = user;
  ensureViewMounted();
  if (!window.__HRM_SPA__) setupShell(user);

  // Ẩn option SCHEDULED với nhân viên thường
  if (!isStaffRole(user)) {
    document.querySelectorAll("[data-wh-staff-only]").forEach((el) => el.remove());
  }

  bindEvents();
  await loadWorkHandovers();

  const deepId = Number(parseHashParam("workHandoverId") || 0);
  if (deepId > 0) {
    await openWorkHandoverDetail(deepId);
  }
};
