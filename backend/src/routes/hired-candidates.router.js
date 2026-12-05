import express from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { canManageContracts } from "../services/contracts/contracts.service.js";
import {
  getHiredCandidateDetailHandler,
  listHiredCandidatesHandler,
} from "../controllers/hired-candidates/hiredCandidates.controller.js";

const routerHiredCandidates = express.Router();

const requireContractManager = (req, res, next) => {
  if (canManageContracts(req.user)) return next();
  return res.status(403).json({
    success: false,
    message: "Bạn không có quyền truy cập danh sách người trúng tuyển",
  });
};

routerHiredCandidates.get(
  "/",
  verifyToken,
  requireContractManager,
  listHiredCandidatesHandler,
);

routerHiredCandidates.get(
  "/:id",
  verifyToken,
  requireContractManager,
  getHiredCandidateDetailHandler,
);

export default routerHiredCandidates;
