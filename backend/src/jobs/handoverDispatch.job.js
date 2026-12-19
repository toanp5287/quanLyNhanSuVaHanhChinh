import cron from "node-cron";
import { ensureOffboardingHandoverSchema } from "../services/offboarding/offboardingSchema.js";
import { dispatchScheduledWorkHandovers } from "../services/offboarding/workHandovers.service.js";
import { dispatchScheduledAssetHandovers } from "../services/offboarding/assetHandovers.service.js";

let started = false;
let running = false;
let tasks = [];

export const runHandoverDispatchJob = async () => {
  if (running) return { skipped: true, work: 0, asset: 0 };
  running = true;
  try {
    await ensureOffboardingHandoverSchema();
    const [workCount, assetCount] = await Promise.all([
      dispatchScheduledWorkHandovers(),
      dispatchScheduledAssetHandovers(),
    ]);
    if (workCount > 0 || assetCount > 0) {
      console.log(
        `[handover-dispatch] Đã tự động gửi ${workCount} phiếu bàn giao công việc và ${assetCount} phiếu bàn giao tài sản đến hạn.`,
      );
    }
    return { skipped: false, work: workCount, asset: assetCount };
  } catch (error) {
    console.error("[handover-dispatch] Lỗi quét phiếu bàn giao hẹn gửi:", error?.message || error);
    return { skipped: false, work: 0, asset: 0, error: error?.message || String(error) };
  } finally {
    running = false;
  }
};

export const startHandoverDispatchJobs = () => {
  if (started) return tasks;
  started = true;
  // Chạy hàng ngày lúc 08:00 (giờ VN) và quét bù mỗi 30 phút để không lỡ phiếu nếu server restart
  tasks = [
    cron.schedule("0 8 * * *", () => void runHandoverDispatchJob(), {
      timezone: "Asia/Ho_Chi_Minh",
    }),
    cron.schedule("*/30 * * * *", () => void runHandoverDispatchJob(), {
      timezone: "Asia/Ho_Chi_Minh",
    }),
  ];
  // Quét 1 lần ngay khi khởi động server (sau 5 giây để DB ổn định)
  setTimeout(() => void runHandoverDispatchJob(), 5000).unref();
  return tasks;
};

export const stopHandoverDispatchJobs = async () => {
  for (const task of tasks) {
    await task.stop();
  }
  tasks = [];
  started = false;
};
