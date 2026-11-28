export const STATUS_META = {
  ACTIVE: { label: "Hiện hành", badge: "bg-emerald-50 text-emerald-700" },
  EXPIRING_SOON: { label: "Sắp hết hạn", badge: "bg-amber-50 text-amber-700" },
  EXPIRED: { label: "Quá hạn", badge: "bg-red-50 text-red-700" },
};

export const state = {
  mounted: false,
  loading: false,
  keyword: "",
  departmentId: "",
  contractType: "",
  status: "ALL",
  expiringWithinDays: 90,
  page: 1,
  limit: 10,
  total: 0,
  totalPages: 0,
  candidates: [],
  error: "",
  requestSeq: 0,
  selectedIntent: null,
  intentLoading: false,
  selectedSource: null,
  sourceLoading: false,
};

export const employeeState = {
  loading: false,
  error: "",
  requests: [],
};

export const viewHandlers = {};

export const renewalUiActions = {
  loadCandidates: null,
  openIntentForm: null,
  createRenewalCase: null,
  submitIntentRequest: null,
  closeIntentForm: null,
};

export const setRenewalUiActions = (actions) => {
  Object.assign(renewalUiActions, actions || {});
};

export const setViewHandlers = (handlers) => {
  Object.keys(viewHandlers).forEach((key) => delete viewHandlers[key]);
  Object.assign(viewHandlers, handlers || {});
};
