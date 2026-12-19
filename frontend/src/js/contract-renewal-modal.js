import { getCurrentUser } from "../services/auth.service.js";
import { initContractRenewalPage } from "./contract-renewal-page.js";
import {
  canManageContractRenewals,
  showContractRenewalSection,
} from "./contract-renewals-ui.js";
import { canAccessContractRenewals } from "./contract-renewals/permissions.js";
import { armRenewalAutoStart } from "./contract-renewals/navigation.js";

const OVERLAY_ID = "contractRenewalModal";
const MOUNT_ID = "crModalMount";

const onKeydown = (event) => {
  if (event.key !== "Escape") return;
  if (!document.getElementById(OVERLAY_ID)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  closeContractRenewalModal();
};

export const closeContractRenewalModal = () => {
  document.removeEventListener("keydown", onKeydown, true);
  document.getElementById(OVERLAY_ID)?.remove();
  document.body.classList.remove("overflow-hidden");
  document.documentElement.classList.remove("overflow-hidden");
};

const createOverlay = (title, subtitle) => {
  closeContractRenewalModal();
  const overlay = document.createElement("div");
  overlay.id = OVERLAY_ID;
  overlay.className =
    "fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-2 sm:p-4";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", title);
  overlay.innerHTML = `
    <div class="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-surface-container-lowest shadow-2xl sm:max-h-[90vh]" data-cr-modal-panel>
      <div class="flex shrink-0 items-start justify-between gap-space-md border-b border-outline-variant px-space-lg py-space-md">
        <div class="min-w-0">
          <h2 class="truncate font-headline-md text-headline-md text-on-surface">${title}</h2>
          <p class="mt-1 truncate font-body-sm text-body-sm text-on-surface-variant">${subtitle}</p>
        </div>
        <button id="crModalClose" type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high" aria-label="Đóng">
          <span class="material-symbols-outlined">close</span>
        </button>
      </div>
      <div id="${MOUNT_ID}" class="min-h-0 flex-1 overflow-y-auto px-space-lg py-space-md"></div>
    </div>`;
  const app = document.getElementById("app");
  if (app) app.before(overlay);
  else document.body.prepend(overlay);
  document.body.classList.add("overflow-hidden");
  document.documentElement.classList.add("overflow-hidden");
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target.closest("#crModalClose")) {
      event.preventDefault();
      event.stopPropagation();
      closeContractRenewalModal();
      return;
    }
    if (event.target.closest("#crpBack")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeContractRenewalModal();
      return;
    }
    const renewalAction = event.target.closest("[data-action]");
    if (
      renewalAction &&
      renewalAction.closest("#contractRenewalSection") &&
      !renewalAction.closest("#crpContent") &&
      ["send-intent", "start-renewal", "create-case"].includes(
        renewalAction.getAttribute("data-action"),
      )
    ) {
      const targetContractId = renewalAction.getAttribute("data-contract-id");
      if (!targetContractId) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const caseId = renewalAction.getAttribute("data-case-id");
      openRenewalModal(targetContractId, {
        caseId: caseId ? Number(caseId) : null,
      });
    }
  });
  document.addEventListener("keydown", onKeydown, true);
  return overlay;
};

const canManageRenewals = () => canAccessContractRenewals();

export const openRenewalListModal = async () => {
  if (!canManageRenewals()) return;
  createOverlay(
    "Gia hạn / Tái ký hợp đồng",
    "Chọn hợp đồng đủ điều kiện để bắt đầu quy trình tái ký",
  );
  await showContractRenewalSection(MOUNT_ID);
};

export const openRenewalModal = async (contractId, options = {}) => {
  if (!canManageRenewals()) return;
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) {
    window.showToast?.("Không tìm thấy thông tin hợp đồng để tái ký.", "warning");
    return;
  }
  armRenewalAutoStart(id);
  createOverlay(
    "Gia hạn / Tái ký hợp đồng",
    "Xem thông tin và thực hiện quy trình tái ký",
  );
  await initContractRenewalPage(getCurrentUser(), id, options);
};
