import {
  bindCandidateEvents,
  loadCandidates,
  renderContractRenewalSection,
} from "./contract-renewals/candidates.js";
import {
  closeIntentForm,
  createRenewalCase,
  openIntentForm,
  submitIntentRequest,
} from "./contract-renewals/intent.js";
import {
  initContractRenewalEmployeeSection,
  renderContractRenewalEmployeeSection,
} from "./contract-renewals/employee.js";
import {
  initHrEvaluationSection,
  initManagerEvaluationSection,
} from "./contract-renewals/evaluations.js";
import {
  initHrProposalSection,
  resetHrProposalState,
} from "./contract-renewals/proposals.js";
import { initProposalReviewSections } from "./contract-renewals/proposal-review.js";
import { initContractDraftSection } from "./contract-renewals/contract-draft.js";
import { initCaseDetailSection } from "./contract-renewals/case-detail.js";
import {
  bindSourceEvents,
  openSourcePanel,
  resetSourcePanel,
} from "./contract-renewals/source.js";
import { renderManagerEvaluationSection } from "./contract-renewals/evaluation-templates.js";
import {
  setRenewalUiActions,
  setViewHandlers,
  state,
} from "./contract-renewals/state.js";
import { getCurrentUser, hasPermission } from "../services/auth.service.js";
import { canManageContractRenewals } from "./contract-renewals/permissions.js";

export { canManageContractRenewals };

setRenewalUiActions({
  loadCandidates,
  openIntentForm,
  createRenewalCase,
  startRenewalFromContract: createRenewalCase,
  submitIntentRequest,
  closeIntentForm,
  openSourcePanel,
});

export { renderContractRenewalSection };
export {
  initContractRenewalEmployeeSection,
  renderContractRenewalEmployeeSection,
};
export {
  initManagerEvaluationSection,
  renderManagerEvaluationSection,
};

const getRenewalMount = (mountId = "contractRenewalMount") =>
  document.getElementById(mountId);

const setRenewalSectionVisible = (visible, mountId = "contractRenewalMount") => {
  getRenewalMount(mountId)?.classList.toggle("hidden", !visible);
};

const ensureRenewalSectionMounted = (mountId = "contractRenewalMount") => {
  const mount = getRenewalMount(mountId);
  if (!mount) return false;
  if (mount.querySelector("#contractRenewalSection")) return true;
  mount.innerHTML = renderContractRenewalSection();
  return Boolean(mount.querySelector("#contractRenewalSection"));
};

export function initContractRenewalSection(
  handlers = {},
  mountId = "contractRenewalMount",
) {
  setViewHandlers(handlers);
  if (!ensureRenewalSectionMounted(mountId)) return;
  bindCandidateEvents();
  initHrEvaluationSection();
  initHrProposalSection();
  initProposalReviewSections();
  initContractDraftSection();
  initCaseDetailSection();
  bindSourceEvents();
}

export function hideContractRenewalSection(mountId = "contractRenewalMount") {
  setRenewalSectionVisible(false, mountId);
}

export async function showContractRenewalSection(
  mountId = "contractRenewalMount",
) {
  if (!ensureRenewalSectionMounted(mountId)) return;
  bindCandidateEvents();
  initHrEvaluationSection();
  initHrProposalSection();
  initProposalReviewSections();
  initContractDraftSection();
  initCaseDetailSection();
  bindSourceEvents();
  setRenewalSectionVisible(true, mountId);
  await loadCandidates();
}

export function resetContractRenewalSectionState() {
  state.mounted = false;
  state.loading = false;
  state.error = "";
  state.requestSeq += 1;
  state.selectedIntent = null;
  state.intentLoading = false;
  resetHrProposalState();
  closeIntentForm();
  resetSourcePanel();
}

const bindStandaloneRenewTrigger = () => {
  if (window.__HRM_SPA__) return;
  const button = document.getElementById("btnRenewContract");
  if (!button || !document.getElementById("contractRenewalMount")) return;
  const user = getCurrentUser();
  button.hidden = !(
    canManageContractRenewals(user) && hasPermission("HR.PROFILE_MANAGE", user)
  );
  if (button.dataset.renewalTriggerBound === "1") return;
  button.dataset.renewalTriggerBound = "1";
  button.addEventListener("click", showContractRenewalSection);
};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bindStandaloneRenewTrigger, {
    once: true,
  });
} else {
  bindStandaloneRenewTrigger();
}
