import express from "express";
import {
  getSignatureMe,
  putSignatureMe,
} from "../controllers/signatures/signature.controller.js";
import { verifyToken } from "../middlewares/auth.middleware.js";

const routerSignatures = express.Router();

routerSignatures.use(verifyToken);
routerSignatures.get("/me", getSignatureMe);
routerSignatures.put("/me", putSignatureMe);

export default routerSignatures;
