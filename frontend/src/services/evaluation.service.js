import api from "./api.js";

const BASE = "/evaluations";

const unwrap = (promise) =>
  promise
    .then((res) => res.data)
    .catch((err) => {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        "Không thể kết nối máy chủ đánh giá nhân sự";
      const e = new Error(msg);
      e.status = err?.response?.status || 500;
      e.code = err?.response?.data?.code || "EVALUATION_API_ERROR";
      throw e;
    });

export const evaluationApi = {
  getMeta: () => unwrap(api.get(`${BASE}/meta`)),

  // Templates
  listTemplates: () => unwrap(api.get(`${BASE}/templates`)),
  createTemplate: (payload) => unwrap(api.post(`${BASE}/templates`, payload)),
  updateTemplate: (id, payload) => unwrap(api.put(`${BASE}/templates/${id}`, payload)),
  lockTemplate: (id, is_locked = true) =>
    unwrap(api.patch(`${BASE}/templates/${id}/lock`, { is_locked })),

  // Cycles & Dept KPIs
  listCycles: () => unwrap(api.get(`${BASE}/cycles`)),
  createCycle: (payload) => unwrap(api.post(`${BASE}/cycles`, payload)),
  upsertDeptKpi: (cycleId, payload) =>
    unwrap(api.post(`${BASE}/cycles/${cycleId}/department-kpis`, payload)),
  initCycleRecords: (cycleId) =>
    unwrap(api.post(`${BASE}/cycles/${cycleId}/init-records`)),
  transitionCycleStatus: (cycleId, status) =>
    unwrap(api.patch(`${BASE}/cycles/${cycleId}/status`, { status })),
  finalizeCycle: (cycleId) => unwrap(api.post(`${BASE}/cycles/${cycleId}/finalize`)),

  // Records
  listRecords: (params = {}) => {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""),
    ).toString();
    return unwrap(api.get(`${BASE}/records${qs ? `?${qs}` : ""}`));
  },
  getRecordDetail: (recordId) => unwrap(api.get(`${BASE}/records/${recordId}`)),
  syncRecord: (recordId) => unwrap(api.post(`${BASE}/records/${recordId}/sync`)),
  upsertGoals: (recordId, items) =>
    unwrap(api.put(`${BASE}/records/${recordId}/goals`, { items })),
  requestGoalUnlock: (recordId, reason) =>
    unwrap(api.post(`${BASE}/records/${recordId}/goal-unlock-requests`, { reason })),
  submitSelfAssessment: (recordId, payload) =>
    unwrap(api.put(`${BASE}/records/${recordId}/self-assessment`, payload)),
  submitManagerDraft: (recordId, payload) =>
    unwrap(api.put(`${BASE}/records/${recordId}/manager-draft`, payload)),

  // Calibration
  getCalibrationBoard: (params = {}) => {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""),
    ).toString();
    return unwrap(api.get(`${BASE}/calibration-board${qs ? `?${qs}` : ""}`));
  },
  calibrateRecord: (recordId, payload) =>
    unwrap(api.patch(`${BASE}/records/${recordId}/calibrate`, payload)),
  finalizeRecord: (recordId) => unwrap(api.post(`${BASE}/records/${recordId}/finalize`)),

  // 360° Feedback
  submit360: (payload) => unwrap(api.post(`${BASE}/feedback-360`, payload)),
  get360Summary: (employeeId, cycleId) =>
    unwrap(api.get(`${BASE}/feedback-360/${employeeId}/summary?cycle_id=${cycleId}`)),

  // Rewards & Promotions
  getRewards: (cycleId) => unwrap(api.get(`${BASE}/cycles/${cycleId}/rewards`)),
  getPromotions: (cycleId) => unwrap(api.get(`${BASE}/cycles/${cycleId}/promotions`)),
  createPromotionNomination: (payload) =>
    unwrap(api.post(`${BASE}/promotions/nominations`, payload)),
  updatePromotionNomination: (id, payload) =>
    unwrap(api.patch(`${BASE}/promotions/nominations/${id}`, payload)),
};

export default evaluationApi;
