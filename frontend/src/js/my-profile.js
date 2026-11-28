import {
  getCurrentUser,
  hasPermission,
} from "../services/auth.service.js";
import { bindFaceEnrollModal, setupShell } from "./home.js";
import {
  initContractRenewalEmployeeSection,
  initManagerEvaluationSection,
  renderContractRenewalEmployeeSection,
  renderManagerEvaluationSection,
} from "./contract-renewals-ui.js";
import { bindModal } from "./my-profile/modal.js";
import { loadMyContracts, bindMyContracts } from "./my-profile/contracts-list.js";
import { loadProfile } from "./my-profile/account.js";
import { ensureViewMounted } from "./my-profile/mount.js";
import { PROFILE_PERMISSION, setProfileUiActions } from "./my-profile/constants.js";
import { showNotice } from "./my-profile/format.js";
import {
  renderRoleBadge,
  updateFaceButtonState,
} from "./my-profile/security.js";

setProfileUiActions({ loadMyContracts, updateFaceButtonState });

export const initMyProfile = (providedUser) => {
  const user = providedUser || getCurrentUser();
  if (!user) return;

  if (window.__HRM_SPA__ && !ensureViewMounted()) return;

  setupShell(user);

  const root = document.getElementById("myProfileRoot");
  if (!root || root.dataset.bound === "1") return;
  root.dataset.bound = "1";

  renderRoleBadge(user);

  if (!hasPermission(PROFILE_PERMISSION, user)) {
    document.getElementById("profileActions")?.classList.add("hidden");
    showNotice("Bạn không có quyền ESS.SELF_PROFILE để truy cập trang này.");
    return;
  }

  bindModal();
  bindMyContracts();
  const renewalMount = document.getElementById("contractRenewalEmployeeMount");
  if (renewalMount) {
    renewalMount.innerHTML =
      renderContractRenewalEmployeeSection() +
      (hasPermission("contract_renewal.evaluate", user)
        ? renderManagerEvaluationSection()
        : "");
    initContractRenewalEmployeeSection();
    if (hasPermission("contract_renewal.evaluate", user)) {
      initManagerEvaluationSection();
    }
  }
  bindFaceEnrollModal();
  updateFaceButtonState(user);
  loadProfile();
};

if (!window.__HRM_SPA__ && document.getElementById("myProfileRoot")) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => initMyProfile());
  } else {
    initMyProfile();
  }
}
