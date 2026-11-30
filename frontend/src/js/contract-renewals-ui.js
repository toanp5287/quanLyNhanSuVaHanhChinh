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

const setRenewalSectionVisible = (visible) => {
  const mount = document.getElementById("contractRenewalMount");
  mount?.classList.toggle("hidden", !visible);
};

const ensureRenewalSectionMounted = () => {
  if (document.getElementById("contractRenewalSection")) return true;
  const mount = document.getElementById("contractRenewalMount");
  if (!mount) return false;
  mount.innerHTML = renderContractRenewalSection();
  return Boolean(document.getElementById("contractRenewalSection"));
};

export function initContractRenewalSection(handlers = {}) {
  setViewHandlers(handlers);
  if (!ensureRenewalSectionMounted()) return;
  bindCandidateEvents();
  initHrEvaluationSection();
  initHrProposalSection();
  initProposalReviewSections();
  initContractDraftSection();
  initCaseDetailSection();
  bindSourceEvents();
}

export function hideContractRenewalSection() {
  setRenewalSectionVisible(false);
}

export async function showContractRenewalSection() {
  if (!ensureRenewalSectionMounted()) return;
  bindCandidateEvents();
  initHrEvaluationSection();
  initHrProposalSection();
  initProposalReviewSections();
  initContractDraftSection();
  initCaseDetailSection();
  bindSourceEvents();
  const section = document.getElementById("contractRenewalSection");
  setRenewalSectionVisible(true);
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
    user &&
    hasPermission("HR.CONTRACT_MANAGE", user) &&
    hasPermission("HR.PROFILE_MANAGE", user)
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
