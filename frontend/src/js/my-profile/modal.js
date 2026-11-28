import api from "../../services/api.js";
import { getCurrentUser } from "../../services/auth.service.js";
import {
  bindFaceEnrollModal,
  openFaceEnrollModal,
} from "../home.js";
import { fillContactForm, loadProfile } from "./account.js";
import { showToast } from "./format.js";

export const setModalTab = (tab) => {
  const modal = document.getElementById("modal-self-update");
  if (!modal) return;

  modal.querySelectorAll("[data-tab]").forEach((button) => {
    const active = button.getAttribute("data-tab") === tab;
    button.className = `h-9 px-space-md rounded font-label-lg text-label-lg transition-colors ${
      active
        ? "bg-primary text-on-primary"
        : "text-on-surface-variant hover:bg-surface-container-high"
    }`;
  });

  document
    .getElementById("contactForm")
    ?.classList.toggle("hidden", tab !== "contact");
  document
    .getElementById("contactForm")
    ?.classList.toggle("flex", tab === "contact");
  document
    .getElementById("passwordForm")
    ?.classList.toggle("hidden", tab !== "password");
  document
    .getElementById("passwordForm")
    ?.classList.toggle("flex", tab === "password");
};

export const openModal = (tab = "contact") => {
  const modal = document.getElementById("modal-self-update");
  if (!modal) return;

  if (tab === "contact") {
    fillContactForm();
  } else {
    document.getElementById("passwordForm")?.reset();
  }

  setModalTab(tab);
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};

export const closeModal = () => {
  const modal = document.getElementById("modal-self-update");
  if (!modal) return;

  modal.classList.add("hidden");
  modal.classList.remove("flex");
};

const withButtonLoading = async (button, loadingLabel, task) => {
  const original = button.innerHTML;
  button.disabled = true;
  button.classList.add("opacity-70", "cursor-not-allowed");
  button.textContent = loadingLabel;

  try {
    await task();
  } finally {
    button.disabled = false;
    button.classList.remove("opacity-70", "cursor-not-allowed");
    button.innerHTML = original;
  }
};

export const bindModal = () => {
  const modal = document.getElementById("modal-self-update");
  if (!modal) return;

  document
    .getElementById("btnEditContact")
    ?.addEventListener("click", () => openModal("contact"));
  document
    .getElementById("btnChangePassword")
    ?.addEventListener("click", () => openModal("password"));
  document.getElementById("btnUpdateFaceId")?.addEventListener("click", () => {
    const user = getCurrentUser();
    if (
      (user?.face_status ||
        (user?.has_face_descriptor ? "ACTIVE" : "UNREGISTERED")) === "ACTIVE"
    ) {
      showToast("FaceID đã kích hoạt. Liên hệ Admin/HR để đổi.", "error");
      return;
    }
    bindFaceEnrollModal();
    openFaceEnrollModal();
  });

  modal.querySelectorAll("[data-close-modal]").forEach((button) => {
    button.addEventListener("click", closeModal);
  });

  modal.querySelectorAll("[data-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      const tab = button.getAttribute("data-tab");
      if (tab === "contact") fillContactForm();
      setModalTab(tab);
    });
  });

  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeModal();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.classList.contains("hidden")) {
      closeModal();
    }
  });

  document
    .getElementById("contactForm")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();

      const button = document.getElementById("contactSubmit");
      const payload = {
        phone: document.getElementById("inputPhone").value.trim(),
        address: document.getElementById("inputAddress").value.trim(),
        bank_account: document.getElementById("inputBankAccount").value.trim(),
        bank_name: document.getElementById("inputBankName").value.trim(),
      };

      if (payload.phone && !/^[0-9+\-().\s]{8,20}$/.test(payload.phone)) {
        showToast("Số điện thoại không hợp lệ", "error");
        return;
      }

      await withButtonLoading(button, "Đang lưu...", async () => {
        try {
          const response = await api.put("/my-profile/contact", payload);
          closeModal();
          await loadProfile();
          showToast(response.data.message || "Cập nhật thông tin thành công");
        } catch (error) {
          showToast(
            error.response?.data?.message || "Không thể cập nhật thông tin",
            "error",
          );
        }
      });
    });

  document
    .getElementById("passwordForm")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();

      const button = document.getElementById("passwordSubmit");
      const currentPassword = document.getElementById("inputCurrentPassword").value;
      const newPassword = document.getElementById("inputNewPassword").value;
      const confirmPassword = document.getElementById("inputConfirmPassword").value;

      if (!currentPassword || !newPassword) {
        showToast(
          "Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới",
          "error",
        );
        return;
      }

      if (newPassword.length < 6) {
        showToast("Mật khẩu mới phải có tối thiểu 6 ký tự", "error");
        return;
      }

      if (newPassword !== confirmPassword) {
        showToast("Xác nhận mật khẩu mới không khớp", "error");
        return;
      }

      if (newPassword === currentPassword) {
        showToast("Mật khẩu mới phải khác mật khẩu hiện tại", "error");
        return;
      }

      await withButtonLoading(button, "Đang cập nhật...", async () => {
        try {
          const response = await api.put("/my-profile/password", {
            current_password: currentPassword,
            new_password: newPassword,
            confirm_password: confirmPassword,
          });
          document.getElementById("passwordForm").reset();
          closeModal();
          showToast(response.data.message || "Đổi mật khẩu thành công");
        } catch (error) {
          showToast(
            error.response?.data?.message || "Không thể đổi mật khẩu",
            "error",
          );
        }
      });
    });
};
