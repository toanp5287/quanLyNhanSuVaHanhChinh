export const HUMAN_MODEL_BASE_PATH =
  "https://cdn.jsdelivr.net/npm/@vladmandic/human/models/";

export const MIN_ANTISPOOF_SCORE = 0.55;
export const MIN_LIVENESS_SCORE = 0.50;

export const CHECKIN_SPOOF_WARNING =
  "Phát hiện ảnh/màn hình. Vui lòng dùng khuôn mặt thật.";

export const ENROLL_SPOOF_WARNING =
  "Không thể kích hoạt bằng ảnh chụp hoặc màn hình. Vui lòng đưa mặt thật vào camera.";

export const createHumanLivenessFaceConfig = () => ({
  antispoof: {
    enabled: true,
    modelPath: "antispoof.json",
    skipFrames: 0,
    skipTime: 0,
  },
  liveness: {
    enabled: true,
    modelPath: "liveness.json",
    skipFrames: 0,
    skipTime: 0,
  },
});

export const checkFaceLiveness = (face) => {
  const real = face?.real ?? 0;
  const live = face?.live ?? 0;
  console.debug("[LIVENESS]", { real, live });
  return {
    real,
    live,
    passed: real >= MIN_ANTISPOOF_SCORE && live >= MIN_LIVENESS_SCORE,
  };
};
