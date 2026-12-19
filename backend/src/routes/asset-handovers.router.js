import express from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import {
  downloadAssetHandoverPdfHandler,
  getAssetHandoverDetailHandler,
  listAssetHandoversHandler,
  rescheduleAssetHandoverHandler,
  reviewAssetHandoverHandler,
  submitAssetHandoverHandler,
  updateAssetHandoverItemsHandler,
} from "../controllers/offboarding/assetHandovers.controller.js";

const routerAssetHandovers = express.Router();

routerAssetHandovers.use(verifyToken);

routerAssetHandovers.get("/", listAssetHandoversHandler);
routerAssetHandovers.get("/:id", getAssetHandoverDetailHandler);
routerAssetHandovers.get("/:id/pdf", downloadAssetHandoverPdfHandler);
routerAssetHandovers.put("/:id", updateAssetHandoverItemsHandler);
routerAssetHandovers.post("/:id/submit", submitAssetHandoverHandler);
routerAssetHandovers.post("/:id/review", reviewAssetHandoverHandler);
routerAssetHandovers.patch("/:id/reschedule", rescheduleAssetHandoverHandler);

export default routerAssetHandovers;
