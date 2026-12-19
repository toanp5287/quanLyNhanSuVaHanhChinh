import attendanceHtml from "../pages/cham-cong.html?raw";
import api from "../services/api.js";
import { getCurrentUser, hasPermission } from "../services/auth.service.js";

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const finiteNumber = value => { const parsed = Number(value ?? 0); return Number.isFinite(parsed) ? parsed : 0; };
const number = value => finiteNumber(value).toLocaleString("vi-VN", { maximumFractionDigits: 2 });
const money = value => finiteNumber(value).toLocaleString("vi-VN", { maximumFractionDigits: 0 });
const time = value => value ? String(value).slice(0, 5) : "—";
const fullTime = value => value ? String(value).slice(0, 8) : "—";
const scanTypeLabels = {
  CHECK_IN: "Vào ca",
  CHECK_OUT: "Tan ca",
  RAW_SCAN: "Ghi nhận / Điều chỉnh",
};
const explanationStatusLabels = {
  PENDING_SUBMIT: "Chờ gửi giải trình",
  SUBMITTED: "Đã gửi giải trình",
  OVERDUE: "Quá hạn giải trình",
  PENDING: "Chờ quản lý duyệt",
  APPROVED: "Đã duyệt giải trình",
  REJECTED: "Từ chối giải trình",
  EXPIRED: "Hết hạn duyệt",
  AUTO_SELF_DECLARED: "Tự khai báo",
  PENDING_HR: "Chờ HR xác nhận",
  RECORDED: "HR đã ghi nhận",
};
const renderLateFlag = (lateMinutes, penaltyAmount = 0) => {
  const mins = finiteNumber(lateMinutes);
  if (mins <= 0) return "";
  const fine = finiteNumber(penaltyAmount);
  const title = `Cảnh báo đi muộn ${number(mins)} phút${fine > 0 ? ` • Phạt tạm ${money(fine)}đ` : ""}`;
  return `<span title="${escapeHtml(title)}" class="inline-flex items-center gap-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 px-1.5 py-0.5 text-[11px] font-semibold align-middle"><span class="material-symbols-outlined text-[14px] leading-none" style="font-variation-settings:'FILL' 1">flag</span><span>Muộn ${number(mins)}p</span></span>`;
};
const renderMonthlyLateFlag = (lateCount, totalLateMinutes) => {
  const count = finiteNumber(lateCount);
  if (count <= 0) return "";
  const mins = finiteNumber(totalLateMinutes);
  const title = `Cảnh báo: đi muộn ${number(count)} lần (tổng ${number(mins)} phút)`;
  return `<span title="${escapeHtml(title)}" class="inline-flex items-center gap-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 px-1.5 py-0.5 text-[11px] font-semibold align-middle"><span class="material-symbols-outlined text-[14px] leading-none" style="font-variation-settings:'FILL' 1">flag</span><span>${number(count)} lần</span></span>`;
};
const apiErrorMessage = error => {
  if (error.response?.data?.message) return error.response.data.message;
  if (error.response?.status === 404) return "Máy chủ chưa có API chấm công này. Vui lòng khởi động lại backend để cập nhật phiên bản mới.";
  if (error.response?.status === 401) return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  if (error.response?.status === 403) return "Bạn không có quyền truy cập chức năng chấm công này.";
  if (error.code === "ECONNABORTED") return "Máy chủ phản hồi quá lâu. Vui lòng bấm Làm mới để thử lại.";
  if (error.response) return `Máy chủ không xử lý được yêu cầu chấm công (HTTP ${error.response.status}).`;
  return "Không thể kết nối máy chủ. Vui lòng kiểm tra backend đang chạy và địa chỉ API.";
};
const dailyStatus = row => {
  if (row.leave_paid != null && !row.check_in) return "LEAVE";
  if (!row.log_id) return "UNMARKED";
  if (row.raw_status === "IN_PROGRESS") return Number(row.late_minutes) > 0 ? "LATE" : "IN_PROGRESS";
  return row.status;
};
const labels = {
  VALID: "Hợp lệ",
  LATE: "Đi muộn",
  IN_PROGRESS: "Đang làm việc",
  ABSENT: "Vắng không phép",
  MISSING_CHECKOUT: "Thiếu giờ ra",
  EXPLAINED: "Đã giải trình",
  LEAVE: "Nghỉ phép đã duyệt",
  UNMARKED: "Chưa điểm danh",
  OPEN: "Đang mở",
  LOCKED: "Đã khóa",
};
const badge = status => `<span class="rounded px-2 py-1 text-xs font-semibold ${["VALID", "OPEN", "EXPLAINED"].includes(status) ? "bg-emerald-50 text-emerald-800" : status === "IN_PROGRESS" ? "bg-indigo-50 text-indigo-800" : ["ABSENT", "LOCKED"].includes(status) ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-900"}">${escapeHtml(labels[status] || status || "—")}</span>`;

const formatPunctualityCell = row => {
  if (!row.check_in) return "—";
  const late = finiteNumber(row.late_minutes);
  const earlyIn = finiteNumber(row.early_in_minutes);
  const graceLate = finiteNumber(row.grace_late_minutes);
  const earlyLeave = finiteNumber(row.early_leave_minutes);
  const parts = [];
  if (late > 0) parts.push(`<span class="text-error font-semibold">Muộn ${number(late)}p</span>`);
  else if (earlyIn > 0) parts.push(`<span class="text-emerald-700 font-semibold">Sớm ${number(earlyIn)}p</span>`);
  else if (graceLate > 0) parts.push(`<span class="text-on-surface-variant">Ân hạn +${number(graceLate)}p</span>`);
  else parts.push(`<span class="text-emerald-700">Đúng giờ</span>`);
  if (earlyLeave > 0) parts.push(`<span class="text-amber-800">Về sớm ${number(earlyLeave)}p</span>`);
  return parts.join('<div class="text-xs mt-0.5"></div>');
};

export function initChamCong(user = getCurrentUser(), initialTab = "daily") {
  const main = document.querySelector("main");
  if (!main) return;
  const doc = new DOMParser().parseFromString(attendanceHtml, "text/html");
  main.replaceChildren(doc.getElementById("attendanceWorkspace"));
  const root = document.getElementById("attendanceWorkspace");
  const el = id => root.querySelector(`#attendance${id}`);
  const state = { tab: initialTab, rows: [], shifts: [], page: 1, loading: false, busy: false, request: 0, failed: false, detailRequest: 0, detailEmployeeId: null };
  const canManage = hasPermission("ATT.SHIFT_OT_MANAGE", user) && ["ALL", "DEPARTMENT"].includes(user?.data_scope);
  const canMark = canManage && ["MANAGER", "CB_PAYROLL", "HR_ADMIN", "SUPER_ADMIN"].includes(user?.role_id);
  const canViewMonthly =
    hasPermission("PAY.RUN_PAYROLL", user) ||
    ["HR_ADMIN", "CB_PAYROLL", "SUPER_ADMIN", "DIRECTOR"].includes(
      String(user?.role_id || "").toUpperCase(),
    );
  const monthlyTabBtn = root.querySelector('[data-tab="monthly"]');
  if (monthlyTabBtn && !canViewMonthly) {
    monthlyTabBtn.remove();
  }
  if (!canViewMonthly && state.tab === "monthly") {
    state.tab = "daily";
  }
  el("Date").value = today();
  el("Month").value = today().slice(0, 7);
  el("Scope").textContent = ({ ALL: "Phạm vi dữ liệu: Toàn công ty", DEPARTMENT: "Phạm vi dữ liệu: Phòng ban của bạn", SELF: "Phạm vi dữ liệu: Cá nhân" })[user?.data_scope] || "";

  async function loadShifts() {
    if (!canMark || state.shifts.length) return;
    try {
      const response = await api.get("/attendance/shifts");
      state.shifts = Array.isArray(response.data?.data) ? response.data.data : [];
    } catch {
      state.shifts = [];
    }
  }

  function renderDetailModalContent(data, fallbackRow) {
    const att = data?.attendance || null;
    const shift = data?.shift || null;
    const emp = data?.employee || fallbackRow || {};
    const scans = Array.isArray(data?.scans) ? data.scans : [];
    const leaves = Array.isArray(data?.leaves) ? data.leaves : [];
    const overtimes = Array.isArray(data?.overtimes) ? data.overtimes : [];
    const lateExp = data?.late_explanation || null;

    const lateMinutes = finiteNumber(att?.late_minutes ?? fallbackRow?.late_minutes);
    const earlyInMinutes = finiteNumber(att?.early_in_minutes ?? fallbackRow?.early_in_minutes);
    const graceLateMinutes = finiteNumber(att?.grace_late_minutes ?? fallbackRow?.grace_late_minutes);
    const earlyLeaveMinutes = finiteNumber(att?.early_leave_minutes ?? fallbackRow?.early_leave_minutes);
    const penaltyAmount = finiteNumber(att?.penalty_amount ?? fallbackRow?.penalty_amount);
    const penaltyNote = att?.penalty_note || fallbackRow?.penalty_note || "";
    const statusKey = att
      ? (att.raw_status === "IN_PROGRESS" && lateMinutes > 0 ? "LATE" : att.status || att.raw_status)
      : (leaves.length ? "LEAVE" : "UNMARKED");

    const flagEl = el("DetailLateFlag");
    if (flagEl) {
      if (lateMinutes > 0) {
        flagEl.classList.remove("hidden");
        el("DetailLateFlagText").textContent = `Cảnh báo đi muộn ${number(lateMinutes)} phút${penaltyAmount > 0 ? ` • Phạt ${money(penaltyAmount)}đ` : ""}`;
      } else {
        flagEl.classList.add("hidden");
      }
    }

    const editBtn = el("DetailEditBtn");
    if (editBtn) {
      const allowEdit = canMark && data?.editable !== false && el("Date").value <= today();
      editBtn.classList.toggle("hidden", !allowEdit);
    }

    const shiftCode = shift?.code || att?.shift_code || fallbackRow?.shift_code || "—";
    const shiftName = shift?.name || att?.shift_name || fallbackRow?.shift_name || "";
    const shiftStart = shift?.start_time || att?.start_time || fallbackRow?.start_time;
    const shiftEnd = shift?.end_time || att?.end_time || fallbackRow?.end_time;
    const breakStart = shift?.break_start || att?.break_start;
    const breakEnd = shift?.break_end || att?.break_end;
    const graceMin = finiteNumber(shift?.grace_period_minutes ?? shift?.grace_period ?? att?.grace_period_minutes ?? fallbackRow?.grace_period_minutes);
    const allowedLimit = shift?.allowed_limit_time || att?.allowed_limit_time || fallbackRow?.allowed_limit_time;

    const baseWorkday = att?.base_workday ?? att?.total_workday ?? 0;
    const finalWorkday = att?.final_workday ?? att?.work_day ?? baseWorkday;
    const netWorkMinutes = finiteNumber(att?.net_work_minutes);
    const actualHours = att?.actual_work_hours != null ? number(att.actual_work_hours) : (netWorkMinutes > 0 ? number(netWorkMinutes / 60) : "0");

    const punctualityText = !att?.check_in
      ? "Chưa có giờ vào"
      : lateMinutes > 0
        ? `<span class="text-red-700 font-semibold">Đi muộn ${number(lateMinutes)} phút</span>`
        : earlyInMinutes > 0
          ? `<span class="text-emerald-700 font-semibold">Đi sớm ${number(earlyInMinutes)} phút</span>`
          : graceLateMinutes > 0
            ? `<span class="text-amber-800 font-medium">Trong ân hạn (+${number(graceLateMinutes)} phút)</span>`
            : `<span class="text-emerald-700 font-semibold">Đúng giờ</span>`;

    const lateExpHtml = lateExp
      ? `<div class="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-1">
          <div class="flex items-center justify-between gap-2">
            <span class="font-semibold text-amber-900">Giải trình đi muộn</span>
            <span class="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-amber-900 border border-amber-200">${escapeHtml(explanationStatusLabels[lateExp.approval_status] || lateExp.approval_status || "—")}</span>
          </div>
          <p class="text-xs text-amber-900/80">Nộp đơn: <strong>${escapeHtml(explanationStatusLabels[lateExp.submission_status] || lateExp.submission_status || "—")}</strong> • HR: <strong>${escapeHtml(explanationStatusLabels[lateExp.hr_status] || lateExp.hr_status || "—")}</strong></p>
          ${lateExp.reason_detail || lateExp.reason_category ? `<p class="text-xs text-on-surface">Lý do: ${escapeHtml(lateExp.reason_detail || lateExp.reason_category)}</p>` : ""}
          ${lateExp.hr_note ? `<p class="text-xs text-on-surface-variant">Ghi chú HR: ${escapeHtml(lateExp.hr_note)}</p>` : ""}
        </div>`
      : "";

    const scansHtml = scans.length
      ? `<div class="overflow-x-auto rounded-lg border">
          <table class="w-full text-xs text-left">
            <thead class="bg-surface-container-low text-on-surface-variant">
              <tr>
                <th class="px-3 py-2 font-semibold">Thời gian quét</th>
                <th class="px-3 py-2 font-semibold">Loại</th>
                <th class="px-3 py-2 font-semibold">FaceID</th>
                <th class="px-3 py-2 font-semibold">Thiết bị / IP</th>
                <th class="px-3 py-2 font-semibold">Kết quả</th>
              </tr>
            </thead>
            <tbody class="divide-y">
              ${scans.map(scan => `
                <tr>
                  <td class="px-3 py-2 font-mono font-semibold text-on-surface">${escapeHtml(String(scan.scan_time || "—").slice(11, 19) || scan.scan_time || "—")}</td>
                  <td class="px-3 py-2">${escapeHtml(scanTypeLabels[scan.scan_type] || scan.scan_type || "—")}</td>
                  <td class="px-3 py-2">${scan.face_score != null ? `${number(Number(scan.face_score) * 100)}%` : "—"}</td>
                  <td class="px-3 py-2 text-on-surface-variant">${escapeHtml([scan.device_info, scan.ip_address].filter(Boolean).join(" • ") || "—")}</td>
                  <td class="px-3 py-2">${Number(scan.is_valid) === 0 ? `<span class="text-red-700 font-semibold">Từ chối${scan.reject_reason ? ` (${escapeHtml(scan.reject_reason)})` : ""}</span>` : `<span class="text-emerald-700 font-semibold">Hợp lệ</span>`}</td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>`
      : `<p class="text-xs text-on-surface-variant rounded-lg bg-surface-container-low/60 px-3 py-2.5">Không có lượt quét sinh trắc học/máy chấm công trong ngày này${att?.source === "MANUAL_ADJUST" ? " (được ghi nhận thủ công)" : ""}.</p>`;

    const leavesHtml = leaves.length
      ? `<div class="rounded-xl border border-sky-200 bg-sky-50/60 p-3.5 space-y-1">
          <p class="font-semibold text-sky-900">Đơn nghỉ phép đã duyệt (${leaves.length})</p>
          ${leaves.map(l => `<p class="text-xs text-sky-900">• ${escapeHtml(l.leave_type || "Nghỉ phép")} — Công hưởng lương: <strong>${number(l.paid_workday)}</strong>${l.exempt_minutes ? ` • Miễn trừ ${number(l.exempt_minutes)}p` : ""}${l.reason ? ` • ${escapeHtml(l.reason)}` : ""}</p>`).join("")}
        </div>`
      : "";

    const otHtml = overtimes.length
      ? `<div class="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 space-y-1">
          <p class="font-semibold text-indigo-900">Đăng ký làm thêm giờ (OT) đã duyệt (${overtimes.length})</p>
          ${overtimes.map(ot => `<p class="text-xs text-indigo-900">• ${time(ot.start_time)} – ${time(ot.end_time)} (${escapeHtml(ot.ot_type || "OT")} • hệ số ${number(ot.ot_rate)}x)${ot.reason ? ` • ${escapeHtml(ot.reason)}` : ""}</p>`).join("")}
        </div>`
      : "";

    el("DetailBody").innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div class="rounded-xl border bg-surface-container-low/40 p-3.5 space-y-1.5">
          <p class="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">Ca làm việc quy định</p>
          <p class="font-semibold text-on-surface">${escapeHtml(shiftCode)}${shiftName ? ` — ${escapeHtml(shiftName)}` : ""}</p>
          <p class="text-xs text-on-surface-variant">Giờ ca: <strong class="text-on-surface">${time(shiftStart)} – ${time(shiftEnd)}</strong></p>
          <p class="text-xs text-on-surface-variant">Nghỉ trưa: <strong class="text-on-surface">${breakStart && breakEnd ? `${time(breakStart)} – ${time(breakEnd)}` : "Không"}</strong></p>
          <p class="text-xs text-on-surface-variant">Ân hạn đi muộn: <strong class="text-on-surface">${number(graceMin)} phút</strong>${allowedLimit ? ` (hạn vào ${time(allowedLimit)})` : ""}</p>
        </div>
        <div class="rounded-xl border bg-surface-container-low/40 p-3.5 space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">Giờ chấm công thực tế</p>
            ${badge(statusKey)}
          </div>
          <div class="grid grid-cols-2 gap-2 pt-1">
            <div class="rounded-lg bg-white border px-3 py-2">
              <p class="text-[11px] text-on-surface-variant">Giờ vào</p>
              <p class="text-base font-bold font-mono ${lateMinutes > 0 ? "text-red-700" : "text-emerald-700"}">${fullTime(att?.check_in)}</p>
            </div>
            <div class="rounded-lg bg-white border px-3 py-2">
              <p class="text-[11px] text-on-surface-variant">Giờ ra</p>
              <p class="text-base font-bold font-mono text-on-surface">${fullTime(att?.check_out)}</p>
            </div>
          </div>
          <p class="text-xs text-on-surface-variant">Đánh giá vào ca: ${punctualityText}${earlyLeaveMinutes > 0 ? ` • <span class="text-amber-800 font-semibold">Về sớm ${number(earlyLeaveMinutes)} phút</span>` : ""}</p>
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div class="rounded-xl border p-3">
          <p class="text-[11px] text-on-surface-variant">Giờ làm thực</p>
          <p class="text-base font-bold text-on-surface mt-0.5">${actualHours}h</p>
          <p class="text-[11px] text-on-surface-variant">${number(netWorkMinutes)} phút</p>
        </div>
        <div class="rounded-xl border p-3">
          <p class="text-[11px] text-on-surface-variant">Công thực nhận</p>
          <p class="text-base font-bold ${Number(finalWorkday) < Number(baseWorkday) ? "text-red-700" : "text-primary"} mt-0.5">${att ? number(finalWorkday) : "—"}</p>
          <p class="text-[11px] text-on-surface-variant">Công gốc: ${att ? number(baseWorkday) : "—"}</p>
        </div>
        <div class="rounded-xl border p-3 ${penaltyAmount > 0 ? "border-red-200 bg-red-50/40" : ""}">
          <p class="text-[11px] text-on-surface-variant">Tiền phạt tạm</p>
          <p class="text-base font-bold ${penaltyAmount > 0 ? "text-red-700" : "text-on-surface"} mt-0.5">${money(penaltyAmount)}đ</p>
          <p class="text-[11px] text-on-surface-variant">${penaltyAmount > 0 ? "Trừ vào lương tháng" : "Không bị phạt"}</p>
        </div>
        <div class="rounded-xl border p-3">
          <p class="text-[11px] text-on-surface-variant">Nguồn ghi nhận</p>
          <p class="text-sm font-bold text-on-surface mt-1">${escapeHtml(att?.source || (leaves.length ? "LEAVE_SYNC" : "—"))}</p>
          <p class="text-[11px] text-on-surface-variant">${emp?.department_name ? escapeHtml(emp.department_name) : ""}</p>
        </div>
      </div>

      ${penaltyNote ? `<div class="rounded-xl border ${penaltyAmount > 0 ? "border-red-200 bg-red-50/50 text-red-900" : "border-surface-variant bg-surface-container-low/50 text-on-surface"} px-3.5 py-2.5 text-xs"><strong>Chi tiết áp dụng phạt:</strong> ${escapeHtml(penaltyNote)}</div>` : ""}
      ${att?.note && !String(att.note).startsWith("[EXPLAIN_JSON]") ? `<div class="rounded-xl border bg-surface-container-low/40 px-3.5 py-2.5 text-xs"><strong>Ghi chú chấm công:</strong> ${escapeHtml(att.note)}</div>` : ""}
      ${lateExpHtml}
      ${leavesHtml}
      ${otHtml}

      <div class="space-y-2">
        <p class="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">Lịch sử lượt chấm công trong ngày (${scans.length})</p>
        ${scansHtml}
      </div>
    `;
  }

  function renderMonthlyDetailModalContent(data, fallbackRow) {
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    const leaves = Array.isArray(data?.leaves) ? data.leaves : [];
    const month = data?.month || el("Month").value;
    const empId = Number(data?.employee?.id ?? fallbackRow?.employee_id);
    const lateCount = finiteNumber(fallbackRow?.late_count ?? rows.filter(r => finiteNumber(r.late_minutes) > 0).length);
    const totalLateMinutes = finiteNumber(fallbackRow?.total_late_minutes ?? rows.reduce((s, r) => s + finiteNumber(r.late_minutes), 0));

    const flagEl = el("DetailLateFlag");
    if (flagEl) {
      if (lateCount > 0) {
        flagEl.classList.remove("hidden");
        el("DetailLateFlagText").textContent = `Đi muộn ${number(lateCount)} lần (${number(totalLateMinutes)} phút)`;
      } else {
        flagEl.classList.add("hidden");
      }
    }
    el("DetailEditBtn")?.classList.add("hidden");

    const byDate = new Map(rows.map(item => [item.work_date, item]));
    const leaveDates = new Set(leaves.map(item => item.work_date));
    const [yearNum, monthNum] = String(month).split("-").map(Number);
    const totalDays = Number.isFinite(yearNum) && Number.isFinite(monthNum)
      ? new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate()
      : 31;

    const dayButtons = Array.from({ length: totalDays }, (_, idx) => {
      const dayStr = String(idx + 1).padStart(2, "0");
      const isoDate = `${month}-${dayStr}`;
      const rec = byDate.get(isoDate);
      const hasLeave = leaveDates.has(isoDate);
      const isLate = rec && finiteNumber(rec.late_minutes) > 0;
      const isAbsent = rec?.status === "ABSENT";
      const isMissing = rec?.status === "MISSING_CHECKOUT";
      const cls = isLate || isAbsent
        ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
        : isMissing
          ? "border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100"
          : rec?.check_in
            ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
            : hasLeave
              ? "border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100"
              : "border-surface-variant bg-surface-container-low/50 text-on-surface-variant hover:bg-surface-container";
      return `<button type="button" data-pick-day="${escapeHtml(isoDate)}" data-pick-day-employee="${empId}" class="rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors ${cls}" title="Xem chi tiết ngày ${escapeHtml(isoDate)}">${dayStr}</button>`;
    }).join("");

    el("DetailBody").innerHTML = `
      <div class="space-y-2.5">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <p class="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">Chọn ngày trong tháng ${escapeHtml(month)}</p>
          <div class="flex items-center gap-2 text-[11px] text-on-surface-variant">
            <span><span class="inline-block w-2 h-2 rounded-full bg-emerald-500 mr-1"></span>Đủ công</span>
            <span><span class="inline-block w-2 h-2 rounded-full bg-red-500 mr-1"></span>Đi muộn/Vắng</span>
            <span><span class="inline-block w-2 h-2 rounded-full bg-amber-500 mr-1"></span>Thiếu ra</span>
            <span><span class="inline-block w-2 h-2 rounded-full bg-sky-500 mr-1"></span>Nghỉ phép</span>
          </div>
        </div>
        <div class="grid grid-cols-7 sm:grid-cols-10 gap-1.5">${dayButtons}</div>
      </div>
      <div id="attendanceMonthlyDayDetail" class="rounded-xl border border-dashed border-outline-variant/70 bg-surface-container-low/40 p-4 text-center text-xs text-on-surface-variant">
        Click vào một ngày ở trên để xem chi tiết chấm công của ngày đó.
      </div>
    `;
  }

  async function loadPickedDayDetail(employeeId, workDate) {
    const container = el("DetailBody")?.querySelector("#attendanceMonthlyDayDetail");
    if (!container) return;
    el("DetailBody").querySelectorAll("[data-pick-day]").forEach(btn => {
      const selected = btn.dataset.pickDay === workDate;
      btn.classList.toggle("ring-2", selected);
      btn.classList.toggle("ring-primary", selected);
    });
    const reqId = ++state.detailRequest;
    container.className = "space-y-3";
    container.innerHTML = `<div class="py-6 text-center text-xs text-on-surface-variant">Đang tải chi tiết ngày ${escapeHtml(workDate)}…</div>`;
    try {
      const response = await api.get("/attendance/detail", { params: { employee_id: employeeId, date: workDate } });
      if (!root.isConnected || reqId !== state.detailRequest) return;
      const data = response.data?.data;
      const att = data?.attendance || null;
      const shift = data?.shift || null;
      const scans = Array.isArray(data?.scans) ? data.scans : [];
      const leaves = Array.isArray(data?.leaves) ? data.leaves : [];
      const lateMinutes = finiteNumber(att?.late_minutes);
      const earlyInMinutes = finiteNumber(att?.early_in_minutes);
      const earlyLeaveMinutes = finiteNumber(att?.early_leave_minutes);
      const penaltyAmount = finiteNumber(att?.penalty_amount);
      const finalWorkday = att?.final_workday ?? att?.work_day ?? att?.base_workday ?? 0;
      const statusKey = att
        ? (att.raw_status === "IN_PROGRESS" && lateMinutes > 0 ? "LATE" : att.status || att.raw_status)
        : (leaves.length ? "LEAVE" : "UNMARKED");

      container.innerHTML = `
        <div class="rounded-xl border bg-white p-4 space-y-3">
          <div class="flex items-center justify-between gap-2 flex-wrap border-b pb-2.5">
            <div>
              <p class="text-sm font-bold text-on-surface">Chi tiết ngày ${escapeHtml(workDate)}</p>
              <p class="text-xs text-on-surface-variant">${shift?.code ? `Ca ${escapeHtml(shift.code)} (${time(shift.start_time)} – ${time(shift.end_time)})` : "Chưa gán ca"}</p>
            </div>
            ${badge(statusKey)}
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div class="rounded-lg bg-surface-container-low/60 px-3 py-2">
              <p class="text-on-surface-variant">Giờ vào</p>
              <p class="text-sm font-bold font-mono ${lateMinutes > 0 ? "text-red-700" : "text-emerald-700"}">${fullTime(att?.check_in)}</p>
            </div>
            <div class="rounded-lg bg-surface-container-low/60 px-3 py-2">
              <p class="text-on-surface-variant">Giờ ra</p>
              <p class="text-sm font-bold font-mono text-on-surface">${fullTime(att?.check_out)}</p>
            </div>
            <div class="rounded-lg bg-surface-container-low/60 px-3 py-2">
              <p class="text-on-surface-variant">Công thực nhận</p>
              <p class="text-sm font-bold text-primary">${att ? number(finalWorkday) : "—"}</p>
            </div>
            <div class="rounded-lg bg-surface-container-low/60 px-3 py-2">
              <p class="text-on-surface-variant">Tiền phạt</p>
              <p class="text-sm font-bold ${penaltyAmount > 0 ? "text-red-700" : "text-on-surface"}">${money(penaltyAmount)}đ</p>
            </div>
          </div>
          <p class="text-xs text-on-surface-variant">
            Đi sớm: <strong>${number(earlyInMinutes)}p</strong> • Đi muộn: <strong class="${lateMinutes > 0 ? "text-red-700" : ""}">${number(lateMinutes)}p</strong> • Về sớm: <strong>${number(earlyLeaveMinutes)}p</strong>${att?.source ? ` • Nguồn: <strong>${escapeHtml(att.source)}</strong>` : ""}
          </p>
          ${att?.penalty_note ? `<p class="text-xs text-red-800 bg-red-50 rounded-lg px-3 py-2"><strong>Ghi chú phạt:</strong> ${escapeHtml(att.penalty_note)}</p>` : ""}
          ${leaves.length ? `<p class="text-xs text-sky-900 bg-sky-50 rounded-lg px-3 py-2"><strong>Nghỉ phép:</strong> ${leaves.map(l => `${escapeHtml(l.leave_type || "Nghỉ phép")}${l.reason ? ` (${escapeHtml(l.reason)})` : ""}`).join(", ")}</p>` : ""}
          ${scans.length ? `<div class="text-xs text-on-surface-variant space-y-1 pt-1 border-t"><p class="font-semibold text-on-surface">Lượt quét (${scans.length}):</p>${scans.map(s => `<p>• <span class="font-mono font-semibold">${escapeHtml(String(s.scan_time || "—").slice(11, 19) || s.scan_time || "—")}</span> — ${escapeHtml(scanTypeLabels[s.scan_type] || s.scan_type || "—")}${s.face_score != null ? ` (${number(Number(s.face_score) * 100)}%)` : ""}</p>`).join("")}</div>` : ""}
        </div>
      `;
    } catch (error) {
      if (!root.isConnected || reqId !== state.detailRequest) return;
      container.innerHTML = `<div class="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">${escapeHtml(apiErrorMessage(error))}</div>`;
    }
  }

  async function openMonthlyDetailDialog(employeeId) {
    const dialog = el("DetailDialog");
    if (!dialog) return;
    const row = state.rows.find(item => Number(item.employee_id) === Number(employeeId));
    const month = el("Month").value;
    state.detailEmployeeId = Number(employeeId);
    const reqId = ++state.detailRequest;

    el("DetailTitle").textContent = row ? `${row.full_name}` : "Chi tiết chấm công tháng";
    el("DetailSubtitle").textContent = row
      ? `${row.employee_code} • ${row.department_name || "Chưa có phòng ban"} • Kỳ công ${month}`
      : `Kỳ công ${month}`;
    el("DetailLateFlag")?.classList.add("hidden");
    el("DetailEditBtn")?.classList.add("hidden");
    el("DetailBody").innerHTML = `<div class="py-10 text-center text-on-surface-variant">Đang tải chi tiết chấm công tháng…</div>`;
    if (!dialog.open) dialog.showModal();

    try {
      const response = await api.get("/attendance/monthly-detail", { params: { employee_id: employeeId, month } });
      if (!root.isConnected || reqId !== state.detailRequest) return;
      renderMonthlyDetailModalContent(response.data?.data, row);
    } catch (error) {
      if (!root.isConnected || reqId !== state.detailRequest) return;
      el("DetailBody").innerHTML = `<div class="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">${escapeHtml(apiErrorMessage(error))}</div>`;
    }
  }

  async function openDetailDialog(employeeId, dateOverride = null) {
    const dialog = el("DetailDialog");
    if (!dialog) return;
    const row = state.rows.find(item => Number(item.employee_id) === Number(employeeId));
    const date = dateOverride || el("Date").value;
    state.detailEmployeeId = Number(employeeId);
    const reqId = ++state.detailRequest;

    el("DetailTitle").textContent = row ? `${row.full_name}` : "Chi tiết giờ chấm công";
    el("DetailSubtitle").textContent = row
      ? `${row.employee_code} • ${row.department_name || "Chưa có phòng ban"} • Ngày ${date}`
      : `Ngày ${date}`;
    const flagEl = el("DetailLateFlag");
    if (flagEl) {
      if (!dateOverride && row && finiteNumber(row.late_minutes) > 0) {
        flagEl.classList.remove("hidden");
        el("DetailLateFlagText").textContent = `Cảnh báo đi muộn ${number(row.late_minutes)} phút`;
      } else {
        flagEl.classList.add("hidden");
      }
    }
    el("DetailEditBtn")?.classList.add("hidden");
    el("DetailBody").innerHTML = `<div class="py-10 text-center text-on-surface-variant">Đang tải chi tiết giờ chấm công…</div>`;
    if (!dialog.open) dialog.showModal();

    try {
      const response = await api.get("/attendance/detail", { params: { employee_id: employeeId, date } });
      if (!root.isConnected || reqId !== state.detailRequest) return;
      renderDetailModalContent(response.data?.data, dateOverride ? null : row);
      if (dateOverride && state.tab === "monthly") {
        el("DetailBody").insertAdjacentHTML(
          "afterbegin",
          `<button type="button" data-back-monthly-detail="${Number(employeeId)}" class="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"><span class="material-symbols-outlined text-[16px]">arrow_back</span>Quay lại chi tiết tháng ${escapeHtml(el("Month").value)}</button>`,
        );
      }
    } catch (error) {
      if (!root.isConnected || reqId !== state.detailRequest) return;
      el("DetailBody").innerHTML = `<div class="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">${escapeHtml(apiErrorMessage(error))}</div>`;
    }
  }

  function openEditDialog(employeeId) {
    const row = state.rows.find(item => Number(item.employee_id) === Number(employeeId));
    if (!row) return;
    const dialog = el("EditDialog");
    if (!dialog) return;
    el("EditEmployeeId").value = String(row.employee_id);
    const shiftSchedule = row.start_time && row.end_time ? ` • Ca ${row.shift_code || ""} (${time(row.start_time)}–${time(row.end_time)})` : "";
    el("EditMeta").textContent = `${row.employee_code} • ${row.full_name} • Ngày ${el("Date").value}${shiftSchedule}`;
    const shiftSelect = el("EditShift");
    if (shiftSelect) {
      const activeShifts = state.shifts.filter(s => Number(s.is_active) || String(s.id) === String(row.shift_id));
      shiftSelect.innerHTML = (activeShifts.length
        ? activeShifts.map(s => `<option value="${s.id}">${escapeHtml(s.code)} - ${escapeHtml(s.name)} (${time(s.start_time)}–${time(s.end_time)})</option>`).join("")
        : `<option value="${escapeHtml(row.shift_id || "")}">${escapeHtml(row.shift_code || "Ca mặc định")}${row.start_time ? ` (${time(row.start_time)}–${time(row.end_time)})` : ""}</option>`);
      if (row.shift_id) shiftSelect.value = String(row.shift_id);
    }
    el("EditCheckIn").value = row.check_in ? String(row.check_in).slice(0, 5) : "";
    el("EditCheckOut").value = row.check_out ? String(row.check_out).slice(0, 5) : "";
    el("EditNote").value = row.note && !String(row.note).startsWith("[EXPLAIN_JSON]") ? row.note : "";
    dialog.showModal();
  }

  function notice(message, error = false) {
    el("Notice").textContent = message;
    el("Notice").className = message ? `rounded p-3 text-sm ${error ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}` : "hidden";
  }
  const filtered = () => {
    const search = el("Search").value.trim().toLocaleLowerCase("vi");
    return state.rows.filter(row => (!search || `${row.employee_code} ${row.full_name}`.toLocaleLowerCase("vi").includes(search))
      && (!el("Department").value || String(row.department_id) === el("Department").value)
      && (!el("Status").value || (state.tab === "daily" ? dailyStatus(row) : row.status) === el("Status").value));
  };
  function render() {
    const daily = state.tab === "daily";
    const rows = filtered();
    const size = Number(el("PageSize").value);
    const pages = Math.max(1, Math.ceil(rows.length / size));
    state.page = Math.min(state.page, pages);
    el("DateLabel").classList.toggle("hidden", !daily);
    el("MonthLabel").classList.toggle("hidden", daily);
    root.querySelectorAll("[data-tab]").forEach(button => {
      const active = button.dataset.tab === state.tab;
      button.className = `rounded px-4 py-2 text-sm font-semibold ${active ? "bg-primary text-white" : "bg-white text-on-surface-variant"}`;
      button.setAttribute("aria-selected", String(active));
    });
    el("TableTitle").textContent = daily ? `Bảng điểm danh ngày ${el("Date").value}` : `Tổng hợp công tháng ${el("Month").value}`;
    const metrics = daily ? [
      ["Nhân sự", rows.length], ["Có mặt", rows.filter(row => row.log_id && (row.check_in || Number(row.work_unit) > 0) && row.raw_status !== "ABSENT" && row.source !== "LEAVE_SYNC").length],
      ["Đi muộn", rows.filter(row => Number(row.late_minutes) > 0).length], ["Tiền phạt tạm", `${money(rows.reduce((sum, row) => sum + Number(row.penalty_amount || 0), 0))}đ`], ["Chưa điểm danh", rows.filter(row => dailyStatus(row) === "UNMARKED").length],
    ] : [["Nhân sự", rows.length], ["Công thực tế", rows.reduce((sum, row) => sum + Number(row.actual_work_days || 0), 0)],
    ["Công tính lương", rows.reduce((sum, row) => sum + Number(row.total_payable_days || 0), 0)], ["Tổng phạt muộn", `${money(rows.reduce((sum, row) => sum + Number(row.total_late_penalty || 0), 0))}đ`], ["Đã khóa", rows.filter(row => row.status === "LOCKED").length]];
    el("Metrics").innerHTML = metrics.map(([label, value]) => `<div class="bg-white rounded-xl p-4 shadow-sm"><p class="text-sm text-on-surface-variant">${label}</p><p class="text-2xl font-bold text-primary mt-2">${state.loading || state.failed ? "—" : typeof value === "number" ? number(value) : escapeHtml(value)}</p></div>`).join("");
    const columns = daily ? ["Mã NV", "Họ tên", "Phòng ban", "Ca / Giờ vào – ra", "Sớm / Muộn · Về sớm", "Công thực nhận", "Tiền phạt tạm", "Ghi chú phạt", "Trạng thái", "Nguồn", "Thao tác"]
      : ["Mã NV", "Họ tên", "Phòng ban", "Công chuẩn", "Thực tế", "Nghỉ có lương", "Nghỉ không lương", "Công tính lương", "Muộn (lần / phút)", "Tổng phạt muộn", "OT 150% / 200% / 300%", "Trạng thái"];
    el("Head").innerHTML = `<tr>${columns.map(label => `<th class="px-4 py-3 font-semibold">${label}</th>`).join("")}</tr>`;
    el("Body").innerHTML = state.loading || state.failed || !rows.length ? `<tr><td colspan="${columns.length}" class="p-10 text-center text-on-surface-variant">${state.loading ? "Đang tải dữ liệu…" : state.failed ? "Không thể tải dữ liệu. Bấm Làm mới để thử lại." : "Không có dữ liệu phù hợp với bộ lọc."}</td></tr>` : rows.slice((state.page - 1) * size, state.page * size).map(row => {
      const isLateDaily = daily && (finiteNumber(row.late_minutes) > 0 || dailyStatus(row) === "LATE");
      const nameFlag = daily
        ? renderLateFlag(row.late_minutes, row.penalty_amount)
        : renderMonthlyLateFlag(row.late_count, row.total_late_minutes);
      const nameCell = `<div class="flex items-center gap-2"><span class="font-semibold text-primary hover:underline">${escapeHtml(row.full_name)}</span>${nameFlag}</div>`;
      let cells = [escapeHtml(row.employee_code), nameCell, escapeHtml(row.department_name || "—")];
      if (daily) {
        const status = dailyStatus(row);
        const editable = canMark && row.month_status !== "LOCKED" && el("Date").value <= today();
        const quickButtons = editable && status === "UNMARKED"
          ? [["PRESENT", "Đủ công"], ["HALF", "Nửa ngày"], ["ABSENT", "Vắng"]].map(([type, label]) => `<button data-mark="${type}" data-employee="${Number(row.employee_id)}" class="border rounded px-2 py-1 mr-1 hover:bg-surface-container-low">${label}</button>`).join("")
          : "";
        const editButton = editable
          ? `<button data-edit-time="${Number(row.employee_id)}" class="border border-primary/40 text-primary rounded px-2 py-1 mr-1 hover:bg-primary/5">Sửa giờ</button>`
          : "";
        const clearButton = editable && row.log_id
          ? `<button data-clear-time="${Number(row.employee_id)}" class="border border-error/40 text-error rounded px-2 py-1 hover:bg-red-50">Xóa</button>`
          : "";
        const actions = editable
          ? `${quickButtons}${editButton}${clearButton}`
          : row.month_status === "LOCKED" ? badge("LOCKED") : "—";
        const finalWorkday = row.final_workday ?? row.work_unit ?? row.work_day;
        const baseWorkday = row.base_workday ?? row.total_workday ?? finalWorkday;
        const workdayCell = row.log_id
          ? `<span title="${escapeHtml(`Công gốc ${number(baseWorkday)} → công thực nhận ${number(finalWorkday)}`)}" class="${Number(finalWorkday) < Number(baseWorkday) ? "text-error font-semibold" : ""}">${number(finalWorkday)}</span>`
          : "—";
        const penaltyCell = Number(row.penalty_amount) > 0
          ? `<span class="text-error font-semibold">${money(row.penalty_amount)}đ</span>`
          : row.log_id ? "0đ" : "—";
        const shiftWindow = row.start_time && row.end_time ? ` (${time(row.start_time)}–${time(row.end_time)})` : "";
        cells.push(
          `<div><span class="font-medium">${escapeHtml(row.shift_code || "—")}</span><span class="text-xs text-on-surface-variant">${escapeHtml(shiftWindow)}</span></div><div class="text-xs text-on-surface-variant mt-1">Thực tế: <span class="font-semibold text-on-surface">${time(row.check_in)} – ${time(row.check_out)}</span></div>`,
          formatPunctualityCell(row),
          workdayCell,
          penaltyCell,
          row.penalty_note ? `<span title="${escapeHtml(row.penalty_note)}" class="text-xs">${escapeHtml(String(row.penalty_note).slice(0, 40))}${String(row.penalty_note).length > 40 ? "…" : ""}</span>` : "—",
          status === "LEAVE" ? `<span class="bg-sky-50 text-sky-800 rounded px-2 py-1 text-xs">${Number(row.leave_paid) ? "Nghỉ phép có lương" : "Nghỉ không lương"}</span>` : badge(status), escapeHtml(row.source || (status === "LEAVE" ? "LEAVE_SYNC" : "—")), actions);
      } else {
        cells.push(row.id ? number(row.standard_days) : number(state.standardDays), ...["actual_work_days", "paid_leave_days", "unpaid_leave_days", "total_payable_days"].map(key => row.id ? number(row[key]) : "—"), `${number(row.late_count)} / ${number(row.total_late_minutes)}`, row.id ? `<span class="font-semibold">${money(row.total_late_penalty)}đ</span>` : "—", `${number(row.ot_hours_150)} / ${number(row.ot_hours_200)} / ${number(row.ot_hours_300)}`, `${badge(row.status)}${!row.id ? '<div class="text-xs mt-1 text-on-surface-variant">Chưa tổng hợp</div>' : ""}`);
      }
      const rowClasses = daily
        ? `cursor-pointer transition-colors ${isLateDaily ? "bg-red-50/40 hover:bg-red-50/80 border-l-4 border-l-red-500" : "hover:bg-surface-container-low/60"}`
        : "cursor-pointer transition-colors hover:bg-surface-container-low/60";
      const rowAttrs = `data-detail-employee="${Number(row.employee_id)}" title="${daily ? "Bấm để xem chi tiết giờ chấm công" : "Bấm để xem chi tiết chấm công tháng"}"`;
      return `<tr class="${rowClasses}" ${rowAttrs}>${cells.map(cell => `<td class="px-4 py-3">${cell}</td>`).join("")}</tr>`;
    }).join("");
    el("Actions").innerHTML = daily ? canMark ? '<button data-action="mark-all" class="bg-primary text-white rounded px-3 py-2 text-sm">Điểm danh tất cả người chưa chấm</button>' : ""
      : canManage ? '<button data-action="recalculate" class="border rounded px-3 py-2 text-sm">Tính & tổng hợp lại</button><button data-action="lock" class="bg-primary text-white rounded px-3 py-2 text-sm">Chốt & khóa bảng công</button>' : "";
    el("Count").textContent = `${rows.length ? (state.page - 1) * size + 1 : 0}–${Math.min(state.page * size, rows.length)} / ${rows.length} nhân viên`;
    el("Page").textContent = `${state.page} / ${pages}`;
    root.querySelector('[data-action="previous"]').disabled = state.page <= 1;
    root.querySelector('[data-action="next"]').disabled = state.page >= pages;
    root.querySelectorAll("[data-mark], [data-edit-time], [data-clear-time], #attendanceActions button, [data-action='export']").forEach(button => { button.disabled = state.busy || state.loading || state.failed; button.classList.toggle("opacity-50", button.disabled); });
    root.querySelectorAll("input, select, [data-tab], [data-action='refresh'], [data-action='reset']").forEach(control => { control.disabled = state.busy; });
  }
  async function load() {
    const request = ++state.request;
    state.loading = true; state.failed = false; state.rows = []; render();
    try {
      const daily = state.tab === "daily";
      if (daily && !el("Date").value) el("Date").value = today();
      if (!daily && !el("Month").value) el("Month").value = today().slice(0, 7);
      const response = await api.get(daily ? "/attendance/logs" : "/timesheets", { params: daily ? { date: el("Date").value } : { month: el("Month").value } });
      if (!root.isConnected || request !== state.request) return;
      state.rows = response.data.data.rows; state.standardDays = response.data.data.standard_days;
      const selected = el("Department").value;
      const departments = new Map(state.rows.filter(row => row.department_id).map(row => [String(row.department_id), row.department_name]));
      el("Department").innerHTML = '<option value="">Tất cả phòng ban</option>' + [...departments].map(([id, name]) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join("");
      if (departments.has(selected)) el("Department").value = selected;
      el("Updated").textContent = `Cập nhật lúc ${new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false })} • ${daily ? "Giờ vào/ra theo máy chủ (UTC+7) • Bấm vào từng dòng nhân viên để xem chi tiết chấm công" : "Bấm vào từng dòng nhân viên để xem chi tiết chấm công từng ngày trong tháng"}`;
    } catch (error) { if (request === state.request && root.isConnected) { state.failed = true; notice(apiErrorMessage(error), true); } }
    finally { if (request === state.request && root.isConnected) { state.loading = false; render(); } }
  }
  function setTab(tab) {
    if (state.busy) return;
    if (tab === "monthly" && !canViewMonthly) tab = "daily";
    state.tab = tab; state.page = 1;
    const values = tab === "daily" ? ["UNMARKED", "IN_PROGRESS", "VALID", "LATE", "ABSENT", "LEAVE", "MISSING_CHECKOUT", "EXPLAINED"] : ["OPEN", "LOCKED"];
    el("Status").innerHTML = '<option value="">Tất cả trạng thái</option>' + values.map(value => `<option value="${value}">${labels[value]}</option>`).join("");
    notice(""); load();
  }
  async function confirmAction(message) {
    const dialog = el("Confirm");
    el("ConfirmText").textContent = message;
    dialog.returnValue = "cancel";
    return new Promise(resolve => { dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true }); dialog.showModal(); });
  }
  async function mutate(action, employeeId, type) {
    if (state.busy || state.loading || state.failed) return;
    state.busy = true; render();
    const date = el("Date").value, month = el("Month").value, department = el("Department").value;
    try {
      const message = action === "lock" ? `Khóa bảng công ${month} cho ${department ? "phòng ban đang chọn" : "toàn bộ phạm vi quản lý"}? Sau khi khóa, không thể sửa công trong kỳ.`
        : action === "mark-all" ? `Ghi nhận đủ công ngày ${date} cho tất cả nhân viên chưa chấm thuộc ${department ? "phòng ban đang chọn" : "phạm vi quản lý"}? Thao tác áp dụng cả nhân viên ngoài trang hiện tại; bỏ qua người có đơn nghỉ đã duyệt.`
          : action === "mark" ? `Điểm danh ${type === "PRESENT" ? "đủ công" : type === "HALF" ? "nửa ngày" : "vắng không phép"} ngày ${date} cho ${state.rows.find(row => Number(row.employee_id) === employeeId)?.full_name || "nhân viên"}?`
            : `Tổng hợp lại công, nghỉ phép và OT tháng ${month}?`;
      if (!await confirmAction(message) || !root.isConnected) return;
      const path = action === "mark" ? "/attendance/quick-mark" : action === "mark-all" ? "/attendance/quick-mark-all" : `/timesheets/${action}`;
      const response = await api.post(path, { date, month, department_id: department || null, employee_id: employeeId, type });
      notice(`${response.data.message} (${response.data.data?.count || 0} nhân viên).`);
      await load();
    } catch (error) { notice(apiErrorMessage(error), true); }
    finally { state.busy = false; if (root.isConnected) render(); }
  }
  function exportCsv() {
    const daily = state.tab === "daily";
    const fields = daily ? ["employee_code", "full_name", "department_name", "shift_code", "start_time", "end_time", "check_in", "check_out", "early_in_minutes", "late_minutes", "early_leave_minutes", "final_workday", "base_workday", "penalty_amount", "penalty_note", "status", "source"]
      : ["employee_code", "full_name", "department_name", "standard_days", "actual_work_days", "paid_leave_days", "unpaid_leave_days", "total_payable_days", "late_count", "total_late_minutes", "total_late_penalty", "ot_hours_150", "ot_hours_200", "ot_hours_300", "status"];
    const headers = daily ? ["Mã NV", "Họ tên", "Phòng ban", "Mã ca", "Giờ bắt đầu ca", "Giờ kết thúc ca", "Giờ vào", "Giờ ra", "Phút đi sớm", "Phút muộn", "Phút về sớm", "Công thực nhận", "Công gốc", "Tiền phạt tạm", "Ghi chú phạt", "Trạng thái", "Nguồn"] : ["Mã NV", "Họ tên", "Phòng ban", "Công chuẩn", "Công thực tế", "Nghỉ có lương", "Nghỉ không lương", "Công tính lương", "Lần muộn", "Phút muộn", "Tổng phạt muộn", "OT 150%", "OT 200%", "OT 300%", "Trạng thái"];
    const quote = value => `"${String(value ?? "").replace(/^[=+@-]/, "'$&").replace(/"/g, '""')}"`;
    const records = filtered().map(row => fields.map(field => field === "status" ? labels[daily ? dailyStatus(row) : row.status] : row[field]));
    const url = URL.createObjectURL(new Blob(["\uFEFF", [headers, ...records].map(row => row.map(quote).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `cham-cong-${daily ? el("Date").value : el("Month").value}.csv`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  el("DetailClose")?.addEventListener("click", () => el("DetailDialog")?.close());
  el("DetailCloseBtn")?.addEventListener("click", () => el("DetailDialog")?.close());
  el("DetailDialog")?.addEventListener("click", event => {
    if (event.target === el("DetailDialog")) el("DetailDialog")?.close();
  });
  el("DetailEditBtn")?.addEventListener("click", () => {
    const empId = state.detailEmployeeId;
    el("DetailDialog")?.close();
    if (empId) void loadShifts().then(() => openEditDialog(empId));
  });
  el("EditClose")?.addEventListener("click", () => el("EditDialog")?.close());
  el("EditCancel")?.addEventListener("click", () => el("EditDialog")?.close());
  el("EditForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    if (state.busy) return;
    state.busy = true;
    render();
    try {
      const payload = {
        employee_id: Number(el("EditEmployeeId").value),
        date: el("Date").value,
        shift_id: el("EditShift")?.value ? Number(el("EditShift").value) : null,
        check_in: el("EditCheckIn").value || null,
        check_out: el("EditCheckOut").value || null,
        note: el("EditNote").value.trim() || null,
      };
      const response = await api.put("/attendance/manual", payload);
      el("EditDialog")?.close();
      notice(response.data?.message || "Đã cập nhật giờ chấm công và tính lại công.");
      await load();
    } catch (error) {
      notice(apiErrorMessage(error), true);
    } finally {
      state.busy = false;
      if (root.isConnected) render();
    }
  });
  async function clearDailyAttendance(employeeId) {
    if (state.busy || state.loading || state.failed) return;
    const row = state.rows.find(item => Number(item.employee_id) === Number(employeeId));
    const date = el("Date").value;
    if (!await confirmAction(`Xóa bản ghi chấm công ngày ${date} của ${row?.full_name || "nhân viên"} để có thể chấm công vào lại từ đầu?`) || !root.isConnected) return;
    state.busy = true;
    render();
    try {
      const response = await api.delete("/attendance/manual", { params: { employee_id: employeeId, date } });
      notice(response.data?.message || "Đã xóa bản ghi chấm công trong ngày.");
      await load();
    } catch (error) {
      notice(apiErrorMessage(error), true);
    } finally {
      state.busy = false;
      if (root.isConnected) render();
    }
  }
  el("DetailBody")?.addEventListener("click", event => {
    const pickDayBtn = event.target.closest("[data-pick-day]");
    if (pickDayBtn) {
      void loadPickedDayDetail(Number(pickDayBtn.dataset.pickDayEmployee), pickDayBtn.dataset.pickDay);
      return;
    }
    const backBtn = event.target.closest("[data-back-monthly-detail]");
    if (backBtn) {
      void openMonthlyDetailDialog(Number(backBtn.dataset.backMonthlyDetail));
      return;
    }
    const dayRow = event.target.closest("tr[data-detail-day]");
    if (dayRow) {
      void openDetailDialog(Number(dayRow.dataset.detailDayEmployee), dayRow.dataset.detailDay);
    }
  });
  root.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (button) {
      if (button.disabled) return;
      if (button.dataset.tab) { if (button.dataset.tab !== state.tab) setTab(button.dataset.tab); return; }
      if (button.dataset.mark) { mutate("mark", Number(button.dataset.employee), button.dataset.mark); return; }
      if (button.dataset.editTime) { void loadShifts().then(() => openEditDialog(Number(button.dataset.editTime))); return; }
      if (button.dataset.clearTime) { void clearDailyAttendance(Number(button.dataset.clearTime)); return; }
      const action = button.dataset.action;
      if (["mark-all", "recalculate", "lock"].includes(action)) mutate(action);
      if (action === "refresh" && !state.busy) { notice(""); load(); }
      if (action === "export") exportCsv();
      if (action === "previous" || action === "next") { state.page += action === "previous" ? -1 : 1; render(); }
      if (action === "reset") { el("Search").value = ""; el("Department").value = ""; el("Status").value = ""; state.page = 1; render(); }
      return;
    }
    const detailRow = event.target.closest("tr[data-detail-employee]");
    if (detailRow && !event.target.closest("a, input, select")) {
      const empId = Number(detailRow.dataset.detailEmployee);
      if (state.tab === "monthly") {
        void openMonthlyDetailDialog(empId);
      } else {
        void openDetailDialog(empId);
      }
    }
  });
  for (const id of ["Search", "Department", "Status", "PageSize"]) el(id).addEventListener(id === "Search" ? "input" : "change", () => { state.page = 1; render(); });
  for (const id of ["Date", "Month"]) el(id).addEventListener("change", () => { state.page = 1; notice(""); load(); });
  void loadShifts();
  setTab(canViewMonthly ? initialTab : "daily");
}
