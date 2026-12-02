import express from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import * as ctrl from "../controllers/evaluation.controller.js";

const router = express.Router();

router.use(verifyToken);

// Metadata
router.get("/meta", ctrl.getBootstrapMeta);

// Templates & 5-pillar weights
router.get("/templates", ctrl.listTemplates);
router.post("/templates", ctrl.createTemplate);
router.put("/templates/:id", ctrl.updateTemplate);
router.patch("/templates/:id/lock", ctrl.lockTemplate);

// Cycles & Department KPIs
router.get("/cycles", ctrl.listCycles);
router.post("/cycles", ctrl.createCycle);
router.post("/cycles/:cycleId/department-kpis", ctrl.upsertDepartmentKpi);
router.post("/cycles/:cycleId/init-records", ctrl.initializeCycleRecords);
router.patch("/cycles/:cycleId/status", ctrl.transitionCycleStatus);
router.post("/cycles/:cycleId/finalize", ctrl.finalizeCycle);

// Records, Goals, Self & Manager Blind Review
router.get("/records", ctrl.listRecords);
router.get("/records/:recordId", ctrl.getRecordDetail);
router.post("/records/:recordId/sync", ctrl.syncRecordSystemData);
router.put("/records/:recordId/goals", ctrl.upsertGoalItems);
router.post("/records/:recordId/goal-unlock-requests", ctrl.requestGoalUnlock);
router.patch("/goal-unlock-requests/:unlockId", ctrl.approveGoalUnlock);
router.put("/records/:recordId/self-assessment", ctrl.submitSelfAssessment);
router.put("/records/:recordId/manager-draft", ctrl.submitManagerDraft);

// Calibration & Immutability
router.get("/calibration-board", ctrl.getCalibrationBoard);
router.patch("/records/:recordId/calibrate", ctrl.calibrateRecord);
router.post("/records/:recordId/finalize", ctrl.finalizeRecord);

// 360° Feedback (tách biệt điểm thưởng)
router.post("/feedback-360", ctrl.submit360Feedback);
router.get("/feedback-360/:employeeId/summary", ctrl.get360Summary);

// Rewards & Promotions (2 luồng độc lập)
router.get("/cycles/:cycleId/rewards", ctrl.getRewardProposals);
router.get("/cycles/:cycleId/promotions", ctrl.getPromotionEligibility);
router.post("/promotions/nominations", ctrl.createPromotionNomination);
router.patch("/promotions/nominations/:id", ctrl.updatePromotionNomination);

// Projects & Tasks (nguồn dữ liệu cứng chống lách)
router.get("/projects", ctrl.listProjectsWithTasks);
router.post("/project-tasks", ctrl.createProjectTask);
router.patch("/project-tasks/:taskId/verify", ctrl.verifyProjectTask);

export default router;
