import * as svc from "../services/evaluation/evaluation.service.js";
import { db } from "../config/database.js";

const handle = (fn) => async (req, res) => {
  try {
    const data = await fn(req, res);
    return res.json({ success: true, data });
  } catch (err) {
    const status = Number(err?.status || 500);
    if (status >= 500) {
      console.error("[EvaluationController Error]", err);
    }
    return res.status(status).json({
      success: false,
      code: err?.code || "EVALUATION_ERROR",
      message: err?.message || "Lỗi hệ thống đánh giá nhân sự",
      ...(err?.details ? { details: err.details } : {}),
    });
  }
};

export const getBootstrapMeta = handle(async () => {
  const [[departments], [positions], [employees]] = await Promise.all([
    db.query("SELECT id, name FROM departments ORDER BY id ASC"),
    db.query("SELECT id, title, department_id FROM positions ORDER BY id ASC"),
    db.query(
      `SELECT id, employee_code, full_name, department_id, position_id
       FROM employees
       WHERE COALESCE(work_status, 'ACTIVE') NOT IN ('RESIGNED', 'TERMINATED', 'INACTIVE')
       ORDER BY employee_code ASC`,
    ),
  ]);
  return { departments, positions, employees };
});

// Templates
export const listTemplates = handle(async () => svc.listTemplates());
export const createTemplate = handle(async (req) => svc.createTemplate(req.user, req.body));
export const updateTemplate = handle(async (req) =>
  svc.updateTemplate(req.user, req.params.id, req.body),
);
export const lockTemplate = handle(async (req) =>
  svc.lockTemplate(req.user, req.params.id, req.body?.is_locked ?? true),
);

// Cycles & Department KPIs
export const listCycles = handle(async () => svc.listCycles());
export const createCycle = handle(async (req) => svc.createCycle(req.user, req.body));
export const upsertDepartmentKpi = handle(async (req) =>
  svc.upsertDepartmentKpi(req.user, req.params.cycleId, req.body),
);
export const initializeCycleRecords = handle(async (req) =>
  svc.initializeCycleRecords(req.user, req.params.cycleId),
);
export const transitionCycleStatus = handle(async (req) =>
  svc.transitionCycleStatus(req.user, req.params.cycleId, req.body?.status),
);

// Records, Goals, Self & Manager Review
export const listRecords = handle(async (req) => svc.listRecords(req.user, req.query));
export const getRecordDetail = handle(async (req) =>
  svc.getRecordDetail(req.user, req.params.recordId),
);
export const syncRecordSystemData = handle(async (req) =>
  svc.syncRecordSystemData(req.params.recordId),
);
export const upsertGoalItems = handle(async (req) =>
  svc.upsertGoalItems(req.user, req.params.recordId, req.body?.items || []),
);
export const requestGoalUnlock = handle(async (req) =>
  svc.requestGoalUnlock(req.user, req.params.recordId, req.body?.reason),
);
export const approveGoalUnlock = handle(async (req) =>
  svc.approveGoalUnlock(req.user, req.params.unlockId, req.body?.approve !== false),
);
export const submitSelfAssessment = handle(async (req) =>
  svc.submitSelfAssessment(req.user, req.params.recordId, req.body),
);
export const submitManagerDraft = handle(async (req) =>
  svc.submitManagerDraft(req.user, req.params.recordId, req.body),
);

// Calibration & Finalization
export const getCalibrationBoard = handle(async (req) =>
  svc.getCalibrationBoard(req.user, req.query),
);
export const calibrateRecord = handle(async (req) =>
  svc.calibrateRecord(req.user, req.params.recordId, req.body),
);
export const finalizeRecord = handle(async (req) =>
  svc.finalizeRecord(req.user, req.params.recordId),
);
export const finalizeCycle = handle(async (req) =>
  svc.finalizeCycle(req.user, req.params.cycleId),
);

// 360° Feedback
export const submit360Feedback = handle(async (req) =>
  svc.submit360Feedback(req.user, req.body),
);
export const get360Summary = handle(async (req) =>
  svc.get360Summary(req.query.cycle_id, req.params.employeeId),
);

// Rewards & Promotions (tách biệt)
export const getRewardProposals = handle(async (req) =>
  svc.getRewardProposals(req.params.cycleId),
);
export const getPromotionEligibility = handle(async (req) =>
  svc.getPromotionEligibility(req.params.cycleId),
);
export const createPromotionNomination = handle(async (req) =>
  svc.createPromotionNomination(req.user, req.body),
);
export const updatePromotionNomination = handle(async (req) =>
  svc.updatePromotionNomination(req.user, req.params.id, req.body),
);

// Projects & Tasks
export const listProjectsWithTasks = handle(async (req) =>
  svc.listProjectsWithTasks(req.user),
);
export const createProjectTask = handle(async (req) =>
  svc.createProjectTask(req.user, req.body),
);
export const verifyProjectTask = handle(async (req) =>
  svc.verifyProjectTask(req.user, req.params.taskId, req.body),
);
