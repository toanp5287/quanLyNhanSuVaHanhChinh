import express from "express";
import {
  approveExplanation,
  createDelegationHandler,
  delegationCandidatesHandler,
  getEvidenceFile,
  getMy,
  getRules,
  hrQueue,
  hrVerify,
  listDelegationsHandler,
  monthlyStats,
  pendingApproval,
  revokeDelegationHandler,
  submitExplanation,
  uploadEvidence,
  uploadEvidenceFile,
} from "../controllers/late-explanation/lateExplanation.controller.js";
import {
  requireAnyPermission,
  requirePermission,
  verifyToken,
} from "../middlewares/auth.middleware.js";

const router = express.Router();
const delegationRouter = express.Router();

const uploadEvidenceSafe = (req, res, next) => {
  uploadEvidenceFile(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message || "Tệp minh chứng không hợp lệ",
      });
    }
    return next();
  });
};

router.use(verifyToken);

const selfPermissions = ["ESS.SELF_PROFILE", "ESS.LATE_EXPLAIN_CREATE", "ATT.LATE_EXPLAIN_SELF"];
const approvePermissions = ["ATT.LATE_EXPLAIN_APPROVE", "LEAVE.APPROVE", "ATT.VIEW", "ESS.SELF_PROFILE"];
const hrPermissions = ["ATT.LATE_EXPLAIN_HR_VERIFY", "HR.PROFILE_MANAGE", "ATT.VIEW", "LEAVE.APPROVE"];

router.get("/rules", getRules);
router.get("/my", requireAnyPermission(selfPermissions), getMy);
router.post("/evidence", requireAnyPermission(selfPermissions), uploadEvidenceSafe, uploadEvidence);
router.get("/evidence/:filename", getEvidenceFile);
router.post("/:id/submit", requireAnyPermission(selfPermissions), submitExplanation);
router.patch("/:id/submit", requireAnyPermission(selfPermissions), submitExplanation);

router.get(
  "/pending-approval",
  requireAnyPermission(approvePermissions),
  pendingApproval,
);
router.patch(
  "/:id/approve",
  requireAnyPermission(approvePermissions),
  approveExplanation,
);

router.get("/hr-queue", requireAnyPermission(hrPermissions), hrQueue);
router.patch("/:id/hr-verify", requireAnyPermission(hrPermissions), hrVerify);
router.get("/stats/monthly", requireAnyPermission(hrPermissions), monthlyStats);

delegationRouter.use(verifyToken);
delegationRouter.post(
  "/",
  requireAnyPermission(["ATT.LATE_EXPLAIN_APPROVE", "LEAVE.APPROVE", "ATT.SHIFT_OT_MANAGE", "ESS.SELF_PROFILE"]),
  createDelegationHandler,
);
delegationRouter.get("/my", listDelegationsHandler);
delegationRouter.get("/candidates", delegationCandidatesHandler);
delegationRouter.patch(
  "/:id/revoke",
  requireAnyPermission(["ATT.LATE_EXPLAIN_APPROVE", "LEAVE.APPROVE", "ATT.SHIFT_OT_MANAGE", "ESS.SELF_PROFILE"]),
  revokeDelegationHandler,
);

export { delegationRouter };
export default router;
