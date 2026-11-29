import express from "express";
import {
  getSignatureMe,
  putSignatureMe,
} from "../controllers/signatures/signature.controller.js";
import {
  requireRole,
  verifyToken,
} from "../middlewares/auth.middleware.js";

const routerSignatures = express.Router();

routerSignatures.use(verifyToken, requireRole("DIRECTOR"));
routerSignatures.get("/me", getSignatureMe);
routerSignatures.put("/me", putSignatureMe);

export default routerSignatures;
