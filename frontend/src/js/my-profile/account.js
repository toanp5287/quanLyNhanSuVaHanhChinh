import api from "../../services/api.js";
import { getCurrentUser, updateCurrentUser } from "../../services/auth.service.js";
import { profileUiActions, state } from "./constants.js";
import { hideNotice, showNotice, showToast } from "./format.js";
import { renderProfile } from "./profile.js";

export const loadAttendanceStatus = async () => {
  const el = document.getElementById("attendanceStatus");
  if (!el) return;
  try {
    const res = await api.get("/attendance/today");
    const log = res.data?.data?.log;
    if (!log) {
      el.textContent = "Trạng thái chấm công hôm nay: Chưa chấm công";
      return;
    }
    const checkIn = log.check_in ? String(log.check_in).slice(0, 5) : "—";
    const checkOut = log.check_out ? String(log.check_out).slice(0, 5) : "—";
    el.textContent = `Trạng thái chấm công hôm nay: Vào ${checkIn} - Ra ${checkOut} (${log.status || ""})`;
  } catch {
    el.textContent = "Trạng thái chấm công hôm nay: —";
  }
};

export const loadProfile = async () => {
  hideNotice();

  try {
    const response = await api.get("/my-profile");
    renderProfile(response.data.data);
    await profileUiActions.loadMyContracts();
    const employee = response.data.data?.employee || {};
    const faceStatus =
      employee.face_status ||
      (employee.has_face_descriptor ? "ACTIVE" : "UNREGISTERED");
    updateCurrentUser({
      has_face_descriptor: Boolean(employee.has_face_descriptor),
      face_status: faceStatus,
      face_enrolled_at: employee.face_enrolled_at || null,
    });
    profileUiActions.updateFaceButtonState(getCurrentUser());
  } catch (error) {
    const message =
      error.response?.data?.message ||
      "Không thể tải hồ sơ cá nhân, vui lòng thử lại";
    showNotice(message);
    showToast(message, "error");
  }
};

export const fillContactForm = () => {
  const employee = state.profile?.employee || {};

  document.getElementById("inputPhone").value = employee.phone || "";
  document.getElementById("inputAddress").value = employee.address || "";
  document.getElementById("inputBankAccount").value =
    employee.bank_account || "";
  document.getElementById("inputBankName").value = employee.bank_name || "";
};
