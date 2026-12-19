import timesheetHtml from "../pages/tong-hop-chot-cong.html?raw";
import api from "../services/api.js";
import { getCurrentUser } from "../services/auth.service.js";
import { getUiAccess } from "../utils/uiAccess.js";
import {
  openMySalaryDetailDrawer,
  openSalaryDetailDrawer,
} from "./salary-detail-drawer.js";

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char],
  );
const finiteNumber = (value) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const money = (value) => finiteNumber(value).toLocaleString("vi-VN");
const num = (value) => finiteNumber(value).toLocaleString("vi-VN");
const apiErrorMessage = (error) => {
  if (error.response?.data?.message) return error.response.data.message;
  if (error.response?.status === 403) return "Bạn không có quyền thực hiện thao tác này.";
  if (error.response?.status === 404) return "Chưa có đối phiếu lương cho kỳ này.";
  if (error.response?.status === 409) return "Kỳ công có đơn chờ xử lý hoặc đã bị khóa.";
  if (error.response) return `Máy chủ báo lỗi (HTTP ${error.response.status}).`;
  return "Không thể kết nối máy chủ.";
};
const currentMonth = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
};
const statusLabel = {
  OPEN: "Chưa tổng hợp",
  DRAFT: "Dự thảo",
  LOCKED: "Đã khóa",
  PAID: "Đã thanh toán",
};

export function initTongHopChotCong(user = getCurrentUser()) {
  const main = document.querySelector("main");
  if (!main) return;
  const doc = new DOMParser().parseFromString(timesheetHtml, "text/html");
  main.replaceChildren(doc.getElementById("timesheetWorkspace"));
  const root = document.getElementById("timesheetWorkspace");
  if (!root) return;
  const q = (selector) => root.querySelector(selector);

  const access = getUiAccess(user);
  const canPayroll = access.canRunPayroll;
  const canReopen = ["HR_ADMIN", "SUPER_ADMIN"].includes(user?.role_id);
  const state = { month: currentMonth(), rows: [], standardDays: 0, my: null, busy: false };

  const setNotice = (message = "", type = "info") => {
    const box = q("#tsNotice");
    if (!box) return;
    if (!message) {
      box.className = "hidden rounded p-3 text-sm";
      box.textContent = "";
      return;
    }
    box.className = `rounded p-3 text-sm ${
      type === "error"
        ? "bg-red-50 text-red-700 border border-red-200"
        : type === "success"
          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
          : "bg-sky-50 text-sky-800 border border-sky-200"
    }`;
    box.textContent = message;
  };

  const setBusy = (busy) => {
    state.busy = busy;
    root.querySelectorAll("button, input, select").forEach((el) => {
      el.disabled = busy;
    });
  };

  const renderSummary = () => {
    const rows = state.rows;
    const totalActual = rows.reduce((sum, row) => sum + Number(row.actual_work_days || 0), 0);
    const totalPenalty = rows.reduce((sum, row) => sum + Number(row.total_late_penalty || 0), 0);
    const totalSalary = rows.reduce((sum, row) => sum + Number(row.estimated_net_salary || 0), 0);
    const draft = rows.filter((row) => row.status === "DRAFT").length;
    q("#tsSummary").innerHTML = [
      ["Nhân viên tính công", `${rows.length} người`],
      ["Công thực", `${num(Math.round(totalActual * 100) / 100)} công`],
      ["Tổng phạt muộn", `${money(totalPenalty)}đ`],
      ["Lương dự kiến", `${money(totalSalary)}đ`],
    ]
      .map(
        ([label, value]) =>
          `<div class="rounded-xl bg-white p-4 shadow-sm"><p class="text-xs text-on-surface-variant">${escapeHtml(label)}</p><p class="text-lg font-bold text-primary mt-1">${escapeHtml(value)}</p></div>`,
      )
      .join("");
    q("#tsRoleBadge").textContent = `${state.month} · ${draft} kỳ dự thảo`;
  };

  const renderTable = () => {
    const body = q("#tsTableBody");
    const rows = state.rows;
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="9" class="px-4 py-8 text-center text-on-surface-variant">Chưa có dữ liệu công cho kỳ này.</td></tr>';
      return;
    }
    body.innerHTML = rows
      .map((row) => {
        const locked = ["LOCKED", "PAID"].includes(row.status);
        const confirm = row.confirm_status || "PENDING";
        const confirmLabel = {
          PENDING: "Chờ xác nhận",
          CONFIRMED: "Đã xác nhận",
          AUTO_CONFIRMED: "Tự động xác nhận",
          DISPUTED: "Khiếu nại",
        }[confirm] || confirm;
        const confirmClass =
          confirm === "DISPUTED"
            ? "bg-rose-100 text-rose-800"
            : confirm === "PENDING"
              ? "bg-amber-100 text-amber-800"
              : "bg-emerald-100 text-emerald-800";
        return `<tr class="hover:bg-surface-container-low/60">
          <td class="px-4 py-3"><div class="font-semibold">${escapeHtml(row.full_name)}</div><div class="text-xs text-on-surface-variant">${escapeHtml(row.employee_code)} · ${escapeHtml(row.department_name || "")}</div></td>
          <td class="px-3 py-3 text-right">${num(row.standard_days)}</td>
          <td class="px-3 py-3 text-right">${num(row.actual_work_days)}</td>
          <td class="px-3 py-3 text-right">${num(row.total_payable_days)}</td>
          <td class="px-3 py-3 text-right text-error font-semibold">${money(row.total_late_penalty)}đ</td>
          <td class="px-3 py-3 text-right font-bold text-primary">${money(row.estimated_net_salary)}đ</td>
          <td class="px-3 py-3"><span class="rounded px-2 py-1 text-xs font-semibold ${confirmClass}">${escapeHtml(confirmLabel)}</span>${row.dispute_note ? `<div class="text-xs text-error mt-1">${escapeHtml(row.dispute_note.slice(0, 40))}</div>` : ""}</td>
          <td class="px-3 py-3"><span class="rounded px-2 py-1 text-xs font-semibold ${locked ? "bg-slate-200 text-slate-700" : "bg-sky-100 text-sky-800"}">${escapeHtml(statusLabel[row.status] || row.status)}</span></td>
          <td class="px-3 py-3 text-right whitespace-nowrap">
            <button type="button" data-salary="${row.id}" class="text-primary hover:underline text-sm">Chi tiết lương</button>
            ${canReopen && locked && row.status !== "PAID" ? `<button type="button" data-reopen="${row.id}" class="ml-3 text-amber-700 hover:underline text-sm">Mở khóa</button>` : ""}
          </td>
        </tr>`;
      })
      .join("");
  };

  const renderMy = () => {
    const my = state.my;
    const content = q("#tsMyContent");
    const confirmBtn = q("#tsMyConfirm");
    const disputeBtn = q("#tsMyDispute");
    const detailBtn = q("#tsMyDetail");
    const note = q("#tsMyNote");
    if (!my) {
      content.innerHTML = '<p class="text-sm text-on-surface-variant col-span-full">Kỳ công này chưa được tổng hợp.</p>';
      confirmBtn.disabled = true;
      disputeBtn.disabled = true;
      detailBtn.disabled = true;
      note.disabled = true;
      q("#tsMyDeadline").textContent = `${state.month} · Chưa có đối phiếu`;
      return;
    }
    const locked = ["LOCKED", "PAID"].includes(my.status);
    const confirmLabel = {
      PENDING: "Chờ xác nhận",
      CONFIRMED: "Đã xác nhận",
      AUTO_CONFIRMED: "Tự động xác nhận",
      DISPUTED: "Đã báo sai sót",
    }[my.confirm_status] || my.confirm_status;
    q("#tsMyDeadline").textContent = `${my.month_year} · ${statusLabel[my.status] || my.status}${my.confirm_deadline ? ` · Hạn đối chiếu: ${my.confirm_deadline}` : ""}`;
    content.innerHTML = [
      ["Công thực", `${num(my.actual_work_days)} công`],
      ["Phạt đi muộn", `${money(my.total_late_penalty)}đ`],
      ["Lương dự kiến", `${money(my.estimated_net_salary)}đ`],
      ["Xác nhận", confirmLabel],
    ]
      .map(
        ([label, value]) =>
          `<div class="rounded-lg bg-surface-container-low p-3"><p class="text-xs text-on-surface-variant">${escapeHtml(label)}</p><p class="font-bold mt-1">${escapeHtml(value)}</p></div>`,
      )
      .join("");
    if (note.value) note.value = my.dispute_note || "";
    confirmBtn.disabled = locked || my.confirm_status === "CONFIRMED";
    disputeBtn.disabled = locked || my.confirm_status === "CONFIRMED";
    detailBtn.disabled = false;
    note.disabled = locked;
  };

  const loadBatch = async () => {
    const res = await api.get("/timesheets", { params: { month: state.month } });
    state.rows = res.data?.data?.rows || [];
    state.standardDays = res.data?.data?.standard_days || 0;
    renderSummary();
    renderTable();
  };

  const loadMy = async () => {
    const res = await api.get("/timesheets/my", { params: { month: state.month } });
    state.my = res.data?.data || null;
    renderMy();
  };

  const reload = () => (canPayroll ? loadBatch() : loadMy());

  const run = async (task) => {
    if (state.busy) return;
    setBusy(true);
    setNotice("");
    try {
      const message = await task();
      setNotice(message || "Hoàn tất thao tác.", "success");
    } catch (error) {
      setNotice(apiErrorMessage(error), "error");
    } finally {
      setBusy(false);
      await reload();
    }
  };

  q("#tsMonth").value = state.month;
  q("#tsMonth").addEventListener("change", (event) => {
    state.month = event.target.value || currentMonth();
    void run(reload);
  });
  q("#tsRefresh")?.addEventListener("click", () => void run(reload));

  q("#btnTsPreCheck")?.addEventListener("click", () =>
    void run(async () => {
      const res = await api.get("/timesheets/pre-check", { params: { month: state.month } });
      const data = res.data?.data || {};
      const pending = data.pending_requests || {};
      const box = q("#tsPreCheckResult");
      box.classList.remove("hidden");
      box.innerHTML = `
        <p class="font-semibold">Kiểm tra trước khi chốt công · ${escapeHtml(data.month)}</p>
        <p class="mt-1">Đơn chờ: nghỉ phép ${num(pending.leave)}, đơn từ ${num(pending.employee_requests)}, giải trình ${num(pending.late_explanations)}, làm thêm giờ ${num(pending.overtime)}.</p>
        <p class="mt-1">Thiếu giờ ra: ${num(data.missing_checkouts?.length)} lượt.</p>
        ${data.missing_checkouts?.length ? `<ul class="mt-2 list-disc pl-5">${data.missing_checkouts.slice(0, 8).map((item) => `<li>${escapeHtml(item.work_date)} · ${escapeHtml(item.employee_code)} ${escapeHtml(item.full_name)}</li>`).join("")}</ul>` : ""}`;
      return "Đã kiểm tra dữ liệu trước khi chốt.";
    }),
  );

  q("#tsCalculate")?.addEventListener("click", () =>
    void run(async () => {
      const res = await api.post(
        "/timesheets/calculate",
        { month: state.month },
        { timeout: 60000 },
      );
      return `Đã tính lại ${res.data?.data?.count ?? 0} kỳ công.`;
    }),
  );

  q("#tsSendReview")?.addEventListener("click", () =>
    void run(async () => {
      const res = await api.post("/timesheets/send-review", {
        month: state.month,
        deadline_hours: Number(q("#tsDeadline").value || 48),
      });
      const sent = res.data?.data?.sent ?? 0;
      return `Đã gửi ${sent} đối phiếu lương cho nhân viên đối chiếu.`;
    }),
  );

  q("#tsLock")?.addEventListener("click", () =>
    void run(async () => {
      try {
        const res = await api.post("/timesheets/lock", { month: state.month, force: false });
        return `Đã chốt cứng ${res.data?.data?.count ?? 0} kỳ công.`;
       } catch (error) {
         const code = error.response?.data?.code;
         if (error.response?.status !== 409 || code === "TIMESHEET_DISPUTED") throw error;
         if (!window.confirm("Vẫn còn đơn chờ duyệt. Vẫn chốt cứng bảng công?")) return "Đã hủy thao tác chốt công.";
         const res = await api.post("/timesheets/lock", { month: state.month, force: true });
         return `Đã chốt cứng ${res.data?.data?.count ?? 0} kỳ công.`;
       }

    }),
  );

  q("#tsTableBody")?.addEventListener("click", (event) => {
    const salary = event.target.closest("[data-salary]");
    const reopen = event.target.closest("[data-reopen]");
    if (salary) {
      void openSalaryDetailDrawer(salary.dataset.salary)
        .then(() => setNotice("Đã tải chi tiết lương.", "success"))
        .catch((error) => setNotice(apiErrorMessage(error), "error"));
    }
    if (reopen) {
      const reason = window.prompt("Lý do mở khóa kỳ công (bắt buộc):");
      if (!reason?.trim()) return;
      void run(async () => {
        await api.post(`/timesheets/${reopen.dataset.reopen}/reopen`, { reason: reason.trim() });
        return "Đã mở khóa kỳ công.";
      });
    }
  });

  q("#tsMyConfirm")?.addEventListener("click", () =>
    void run(async () => {
      if (!state.my?.id) return "Chưa có đối phiếu để xác nhận.";
      await api.post(`/timesheets/${state.my.id}/confirm`, {});
      return "Đã xác nhận đối phiếu lương.";
    }),
  );

  q("#tsMyDispute")?.addEventListener("click", () =>
    void run(async () => {
      const note = q("#tsMyNote").value.trim();
      if (!state.my?.id) return "Chưa có đối phiếu để báo sai sót.";
      if (!note) {
        setNotice("Bắt buộc nhập lý do báo sai sót.", "error");
        return "";
      }
      await api.post(`/timesheets/${state.my.id}/dispute`, { note });
      return "Đã gửi báo sai sót tới nhân sự.";
    }),
  );

  q("#tsMyDetail")?.addEventListener("click", () => {
    void openMySalaryDetailDrawer(state.month)
      .then(() => setNotice("Đã tải đối phiếu lương của bạn.", "success"))
      .catch((error) => setNotice(apiErrorMessage(error), "error"));
  });

  if (canPayroll) {
    q("#tsMyPanel")?.classList.add("hidden");
    q("#tsPayrollLink")?.classList.remove("hidden");
  } else {
    q("#tsBatchToolbar")?.classList.add("hidden");
    q("#tsSummary")?.classList.add("hidden");
    q("#tsPreCheckResult")?.classList.add("hidden");
    q("#tsPayrollPanel")?.classList.add("hidden");
    q("#tsPayrollLink")?.classList.add("hidden");
    q("#tsMyPanel")?.classList.remove("hidden");
    q("#tsRoleBadge").textContent = `${state.month} · Đối phiếu của tôi`;
  }

  void reload();
}
