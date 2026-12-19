import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import routerAuth from "./src/routes/auth.router.js"; // luu ý dự án dử dụng module nên import đuỗi phải có .js
import routerPermissions from "./src/routes/permissions.router.js";
import routerEmployees from "./src/routes/employees.router.js";
import routerOrganization from "./src/routes/organization.router.js";
import routerContracts from "./src/routes/contracts.router.js";
import routerContractRenewals from "./src/routes/contract-renewals.router.js";
import routerContractAppendices from "./src/routes/contract-appendices.router.js";
import routerContractTerminations from "./src/routes/contract-terminations.router.js";
import { activateDueSignedAppendices } from "./src/services/contract-appendices/contractAppendices.service.js";
import routerRewardsDiscipline from "./src/routes/rewardsDiscipline.router.js";
import routerTongHopChotCong from "./src/routes/tongHopChotCong.router.js";
import routerPayroll from "./src/routes/payroll.routes.js";
import routerDiemDanhNhatKyQuetThePhanCa from "./src/routes/diemDanhNhatKyQuetThePhanCa.router.js";
import routerQuanLyLamThemGio from "./src/routes/quanLyLamThemGio.router.js";
import routerQuanLyNghiPhepVaQuyPhepNam from "./src/routes/quan-ly-nghi-phep-va-quy-phep-nam.service.js";
import routerMyProfile from "./src/routes/myProfile.router.js";
import routerEmployeeRequests from "./src/routes/employeeRequests.router.js";
import routerLiquidation from "./src/routes/liquidation.router.js";
import routerDocuments from "./src/routes/documents.router.js";
import routerSignatures from "./src/routes/signatures.router.js";
import routerNotifications from "./src/routes/notifications.router.js";
import routerDevices from "./src/routes/deviceSecurity.router.js";
import routerAdminDevices from "./src/routes/adminDevices.router.js";
import routerLateExplanation, {
  delegationRouter,
} from "./src/routes/lateExplanation.routes.js";
import routerEvaluation from "./src/routes/evaluation.router.js";
import routerWorkProjects from "./src/routes/work-projects.router.js";
import routerHiredCandidates from "./src/routes/hired-candidates.router.js";
import routerRecruitment from "./src/routes/recruitment.router.js";
import routerAssetRequests from "./src/routes/asset-requests.router.js";
import routerWorkHandovers from "./src/routes/work-handovers.router.js";
import routerAssetHandovers from "./src/routes/asset-handovers.router.js";
import routerContractAudit from "./src/routes/contract-audit.router.js";
import { ensureRecruitmentAssetSchema } from "./src/services/recruitment/schema.js";
import { ensureOffboardingHandoverSchema } from "./src/services/offboarding/offboardingSchema.js";
import { startLateExplanationSlaJobs } from "./src/jobs/lateExplanationSla.job.js";
import { startHandoverDispatchJobs } from "./src/jobs/handoverDispatch.job.js";
import connectMysql from "./src/config/database.js";
import { ensureAttendancePayrollMonthSchema } from "./src/utils/monthLock.js";
import { cleanupUnverifiedSeedAttendance } from "./src/services/diem-danh-nhat-ky-quet-the-phan-ca/diemDanhNhatKyQuetThePhanCa.service.js";
import { ensureRbacSchema } from "./src/services/permissions/permissions.service.js";
import { ensureContractWorkflowSchema } from "./src/services/contracts/contracts.service.js";
import { ensureNotificationSchema } from "./src/services/notifications/notification.service.js";
import { closeAllNotificationStreams } from "./src/services/notifications/notification.service.js";

dotenv.config();

const app = express();
app.set("trust proxy", 1);

const allowedOrigins = String(
  process.env.CORS_ORIGIN || process.env.FRONTEND_ORIGIN || "http://localhost:5173",
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const corsOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173,http://localhost:4173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const allowAllOrigins = corsOrigins.includes("*");

app.use(
  cors({
    origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    exposedHeaders: [
      "X-Sign-Preview-Hash",
      "X-Sign-Preview-Path",
      "X-Sign-Preview-Token",
      "Content-Disposition",
    ],
    credentials: true,
  }),
);
const port = process.env.PORT || 8080;
app.use(express.json({ limit: "10mb" }));
app.use(cookieParser());
app.use("/auth", routerAuth);
app.use("/api/auth", routerAuth);
app.use("/api/v1/auth", routerAuth);
app.use("/permissions", routerPermissions);
app.use("/rbac", routerPermissions);
app.use("/api/rbac", routerPermissions);
app.use("/api/v1/rbac", routerPermissions);
app.use("/employees", routerEmployees);
app.use("/organization", routerOrganization);
app.use("/contracts", routerContracts);
app.use("/contract-renewals", routerContractRenewals);
app.use("/contract-appendices", routerContractAppendices);
app.use("/api/contract-appendices", routerContractAppendices);
app.use("/contract-terminations", routerContractTerminations);
app.use("/api/contract-terminations", routerContractTerminations);
app.use("/my-profile", routerMyProfile);
app.use("/employee-requests", routerEmployeeRequests);
app.use("/liquidation-requests", routerLiquidation);
app.use("/signatures", routerSignatures);
app.use("/documents", routerDocuments);
app.use("/notifications", routerNotifications);
app.use("/attendance", routerDiemDanhNhatKyQuetThePhanCa);
app.use("/timesheets", routerTongHopChotCong);
app.use("/api/payroll", routerPayroll);
app.use("/payroll", routerPayroll);
app.use("/overtime", routerQuanLyLamThemGio);
app.use("/api/v1/overtime-requests", routerQuanLyLamThemGio);
app.use("/leave", routerQuanLyNghiPhepVaQuyPhepNam);
app.use("/notifications", routerNotifications);
app.use("/api/v1/notifications", routerNotifications);
app.use("/api/devices", routerDevices);
app.use("/api/admin", routerAdminDevices);
app.use("/attendance-late-explanations", routerLateExplanation);
app.use("/approval-delegations", delegationRouter);
app.use("/api/attendance-late-explanations", routerLateExplanation);
app.use("/api/approval-delegations", delegationRouter);
app.use("/evaluations", routerEvaluation);
app.use("/api/evaluations", routerEvaluation);
app.use("/work-projects", routerWorkProjects);
app.use("/api/work-projects", routerWorkProjects);
app.use("/hired-candidates", routerHiredCandidates);
app.use("/api/hired-candidates", routerHiredCandidates);
app.use("/recruitment", routerRecruitment);
app.use("/api/recruitment", routerRecruitment);
app.use("/asset-requests", routerAssetRequests);
app.use("/api/asset-requests", routerAssetRequests);
app.use("/work-handovers", routerWorkHandovers);
app.use("/api/work-handovers", routerWorkHandovers);
app.use("/asset-handovers", routerAssetHandovers);
app.use("/api/asset-handovers", routerAssetHandovers);
app.use("/contract-audit", routerContractAudit);
app.use("/api/contract-audit", routerContractAudit);

let server;
let shuttingDown = false;

const startServer = async () => {
  server = app.listen(port, () => {
    console.log(`Server đang chạy ở http://localhost:${port}`);
  });

  try {
    await connectMysql();
  } catch (error) {
    console.warn("Cảnh báo connectMysql khi khởi động:", error?.message || error);
  }
  try {
    await ensureAttendancePayrollMonthSchema();
  } catch (error) {
    console.warn("Cảnh báo ensureAttendancePayrollMonthSchema:", error?.message || error);
  }
  try {
    const cleanupResult = await cleanupUnverifiedSeedAttendance();
    if (cleanupResult?.cleaned) {
      console.log(`Đã dọn ${cleanupResult.cleaned} bản ghi chấm công seed giả cho ngày hôm nay/tương lai.`);
    }
  } catch (error) {
    console.warn("Cảnh báo cleanupUnverifiedSeedAttendance:", error?.message || error);
  }
  try {
    await ensureRbacSchema();
  } catch (error) {
    console.warn("Cảnh báo ensureRbacSchema:", error?.message || error);
  }
  try {
    await ensureContractWorkflowSchema();
  } catch (error) {
    console.warn("Cảnh báo ensureContractWorkflowSchema:", error?.message || error);
  }
  try {
    await ensureNotificationSchema();
  } catch (error) {
    console.warn("Cảnh báo ensureNotificationSchema:", error?.message || error);
  }
  try {
    await ensureRecruitmentAssetSchema();
  } catch (error) {
    console.warn("Cảnh báo ensureRecruitmentAssetSchema:", error?.message || error);
  }
  try {
    await ensureOffboardingHandoverSchema();
  } catch (error) {
    console.warn("Cảnh báo ensureOffboardingHandoverSchema:", error?.message || error);
  }
  try {
    startLateExplanationSlaJobs();
  } catch (error) {
    console.warn("Cảnh báo startLateExplanationSlaJobs:", error?.message || error);
  }
  try {
    startHandoverDispatchJobs();
  } catch (error) {
    console.warn("Cảnh báo startHandoverDispatchJobs:", error?.message || error);
  }
  try {
    await activateDueSignedAppendices();
    setInterval(() => {
      activateDueSignedAppendices().catch((err) =>
        console.warn("Cảnh báo auto-activate phụ lục:", err?.message || err),
      );
    }, 60 * 60 * 1000).unref();
  } catch (error) {
    console.warn("Cảnh báo activateDueSignedAppendices:", error?.message || error);
  }
};

const shutdown = (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Nhận ${signal}, đang đóng kết nối SSE...`);
  closeAllNotificationStreams();
  if (!server) {
    process.exit(0);
    return;
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGUSR2", () => shutdown("SIGUSR2"));
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled Rejection:", reason);
});

startServer();
