import { getCurrentUser } from "../../services/auth.service.js";
import { ROLE_LABELS } from "./constants.js";
import { formatDate, formatDateTime } from "./format.js";

export const renderRoleBadge = (user) => {
  const badge = document.getElementById("profileRoleBadge");
  if (!badge) return;

  const roleLabel = ROLE_LABELS[user.role_id] || user.role_name || user.role_id;
  badge.textContent = roleLabel ? `Vai trò: ${roleLabel}` : "—";
};

export const updateFaceButtonState = (user = getCurrentUser()) => {
  const btn = document.getElementById("btnUpdateFaceId");
  const label = document.getElementById("btnUpdateFaceIdLabel");
  const badge = document.getElementById("faceStatusBadge");
  if (!btn) return;
  const active =
    (user?.face_status ||
      (user?.has_face_descriptor ? "ACTIVE" : "UNREGISTERED")) === "ACTIVE";
  if (label) label.textContent = active ? "Đã kích hoạt" : "Đăng ký FaceID";
  btn.disabled = active;
  btn.classList.toggle("opacity-60", active);
  btn.classList.toggle("cursor-not-allowed", active);
  btn.classList.toggle("bg-amber-500", !active);
  btn.classList.toggle("hover:bg-amber-600", !active);
  btn.classList.toggle("bg-emerald-600", active);
  btn.classList.toggle("hover:bg-emerald-700", active);
  btn.classList.toggle("ring-2", !active);
  btn.classList.toggle("ring-amber-300", !active);
  btn.title = active
    ? `Kích hoạt ${formatDateTime(user?.face_enrolled_at)}. Muốn đổi liên hệ Admin/HR.`
    : "Đăng ký để điểm danh";
  if (badge) {
    badge.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded font-label-sm text-label-sm font-semibold ${
      active
        ? "bg-emerald-50 text-emerald-800"
        : "bg-surface-container-high text-on-surface-variant"
    }`;
    badge.innerHTML = active
      ? `<span class="material-symbols-outlined text-[14px]">verified</span>FaceID · ${formatDate(user?.face_enrolled_at)}`
      : `<span class="material-symbols-outlined text-[14px]">face_retouching_natural</span>FaceID: chưa đăng ký`;
  }
};

window.addEventListener("hrm:face-updated", () => updateFaceButtonState());
