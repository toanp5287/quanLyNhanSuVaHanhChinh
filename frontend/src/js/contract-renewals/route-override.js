import homeHtml from "../../pages/home.html?raw";
import { getToken, getCurrentUser } from "../../services/auth.service.js";
import { setupShell } from "../home.js";
import { mountBell } from "../notifications.js";
import { initContractRenewalPage } from "../contract-renewal-page.js";
import { initContractRenewalViewPage } from "../contract-renewal-view-page.js";
import {
  openRenewalListModal,
  openRenewalModal,
} from "../contract-renewal-modal.js";
import { getContractRenewalRoute } from "./route.js";
import { canManageContractRenewals } from "../contract-renewals-ui.js";

let lastHandledHash = "";
let lastContractId = null;

const mountShell = () => {
  const app = document.querySelector("#app");
  if (!app) return false;
  const doc = new DOMParser().parseFromString(homeHtml, "text/html");
  if (window.__HRM_DOCUMENT_EDITOR__ && !window.__HRM_DOCUMENT_EDITOR__.isDestroyed) {
    window.__HRM_DOCUMENT_EDITOR__.destroy();
  }
  window.__HRM_DOCUMENT_EDITOR__ = null;
  document.body.className = doc.body.className;
  app.innerHTML = doc.body.innerHTML;
  app.classList.add("hrm-fade-in");
  return true;
};

const handleRenewalRoute = (route, force = false) => {
  const hash = window.location.hash;
  if (!force && lastHandledHash === hash) return;
  lastHandledHash = hash;
  const user = getCurrentUser();
  if (!canManageContractRenewals(user)) {
    window.location.hash = user?.data_scope === "SELF" ? "#/ho-so-ca-nhan" : "#/hop-dong";
    return;
  }
  if (!mountShell()) return;
  setupShell(user);
  mountBell();
  if (route.view === "detail") {
    initContractRenewalPage(user, route.contractId, route);
    return;
  }
  initContractRenewalViewPage(user, route.contractId, route.view, route);
};

window.addEventListener(
  "hashchange",
  (event) => {
    const route = getContractRenewalRoute(window.location.hash);
    if (!route) {
      lastHandledHash = "";
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    handleRenewalRoute(route);
  },
  true,
);

window.addEventListener("hrm:renewal-route-refresh", () => {
  const route = getContractRenewalRoute(window.location.hash);
  if (route) handleRenewalRoute(route, true);
});

window.addEventListener(
  "hrm:open-contract",
  (event) => {
    const id = Number(event.detail?.contractId);
    if (id) lastContractId = id;
  },
  true,
);

document.addEventListener(
  "click",
  (event) => {
    const row = event.target.closest("tr[data-contract-id]");
    if (row) lastContractId = row.getAttribute("data-contract-id");

    if (event.target.closest("#btnRenewContract")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      openRenewalListModal();
      return;
    }

    const detailRenew = event.target.closest("#contractDetailRenew");
    const rowRenew = event.target.closest('[data-contract-action="renew"]');
    if (!detailRenew && !rowRenew) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    const contractId =
      rowRenew?.getAttribute("data-contract-id") ||
      rowRenew?.closest("tr[data-contract-id]")?.getAttribute("data-contract-id") ||
      lastContractId;
    openRenewalModal(contractId);
  },
  true,
);

const handleInitialRoute = () => {
  const route = getContractRenewalRoute(window.location.hash);
  if (!route || !getToken()) return;

  let attempts = 0;
  const waitForUser = () => {
    const user = getCurrentUser();
    if (user) {
      window.setTimeout(() => handleRenewalRoute(route), 350);
      return;
    }
    if (attempts < 60) {
      attempts += 1;
      window.setTimeout(waitForUser, 50);
    }
  };
  waitForUser();
};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", handleInitialRoute, { once: true });
} else {
  handleInitialRoute();
}
