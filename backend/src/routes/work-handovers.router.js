import express from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import {
  downloadWorkHandoverPdfHandler,
  getWorkHandoverDetailHandler,
  listWorkHandoversHandler,
  rescheduleWorkHandoverHandler,
  reviewWorkHandoverHandler,
  saveWorkHandoverDraftHandler,
  submitWorkHandoverHandler,
} from "../controllers/offboarding/workHandovers.controller.js";

const routerWorkHandovers = express.Router();

routerWorkHandovers.use(verifyToken);

routerWorkHandovers.get("/", listWorkHandoversHandler);
routerWorkHandovers.get("/:id", getWorkHandoverDetailHandler);
routerWorkHandovers.get("/:id/pdf", downloadWorkHandoverPdfHandler);
routerWorkHandovers.put("/:id/draft", saveWorkHandoverDraftHandler);
routerWorkHandovers.post("/:id/submit", submitWorkHandoverHandler);
routerWorkHandovers.post("/:id/review", reviewWorkHandoverHandler);
routerWorkHandovers.patch("/:id/reschedule", rescheduleWorkHandoverHandler);

export default routerWorkHandovers;
