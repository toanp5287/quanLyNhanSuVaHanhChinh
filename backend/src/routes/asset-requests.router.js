import express from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { canManageContracts } from "../services/contracts/contracts.service.js";
import {
  cancelAssetRequestHandler,
  getAssetRequestHandler,
  handoverAssetRequestHandler,
  listAssetRequestsHandler,
} from "../controllers/assets/assetRequests.controller.js";

const routerAssetRequests = express.Router();

const requireAssetAccess = (req, res, next) => {
  const role = String(req.user?.role_id || "").toUpperCase();
  const perms = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  if (
    ["SUPER_ADMIN", "HR_ADMIN", "OFFICE_ADMIN", "DIRECTOR"].includes(role) ||
    perms.includes("ASSET.ALLOCATE_MANAGE") ||
    canManageContracts(req.user)
  ) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: "Bạn không có quyền truy cập phân hệ Cấp phát thiết bị.",
  });
};

routerAssetRequests.use(verifyToken, requireAssetAccess);

routerAssetRequests.get("/", listAssetRequestsHandler);
routerAssetRequests.get("/:id", getAssetRequestHandler);
routerAssetRequests.post("/:id/handover", handoverAssetRequestHandler);
routerAssetRequests.patch("/:id/cancel", cancelAssetRequestHandler);

export default routerAssetRequests;
