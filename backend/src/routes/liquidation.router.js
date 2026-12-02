import express from "express";
import {
  getLiquidationDetail,
  getLiquidations,
  postLiquidation,
  processLiquidation,
} from "../controllers/liquidation/liquidation.controller.js";
import {
  requireAnyPermission,
  verifyToken,
} from "../middlewares/auth.middleware.js";

const routerLiquidation = express.Router();

routerLiquidation.use(
  verifyToken,
  requireAnyPermission([
    "ESS.SELF_PROFILE",
    "ESS.PROFILE_VIEW",
    "ASSET.ALLOCATE_MANAGE",
    "ASSET.VIEW_OWN",
    "INS.MATERNITY_ACCIDENT",
    "LEAVE.APPROVE",
    "HR.PROFILE_MANAGE",
    "HR.CONTRACT_MANAGE",
  ]),
);

routerLiquidation.post("/", postLiquidation);
routerLiquidation.get("/", getLiquidations);
routerLiquidation.get("/:id", getLiquidationDetail);
routerLiquidation.post("/:id/process", processLiquidation);

export default routerLiquidation;
