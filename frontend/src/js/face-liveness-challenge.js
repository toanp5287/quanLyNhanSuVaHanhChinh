export const VIRTUAL_CAMERA_KEYWORDS = Object.freeze([
  "obs",
  "virtual",
  "manycam",
  "droidcam",
  "iriun",
  "splitcam",
  "snap camera",
  "xsplit",
  "epoccam",
]);

export const VIRTUAL_CAMERA_ERROR_MESSAGE =
  "Không chấp nhận camera ảo. Vui lòng sử dụng webcam thật của thiết bị.";

export const isVirtualCameraLabel = (label = "") => {
  const normalized = String(label || "").toLowerCase();
  return VIRTUAL_CAMERA_KEYWORDS.some((keyword) => normalized.includes(keyword));
};

export const assertRealCameraStream = (stream) => {
  const label = stream?.getVideoTracks?.()?.[0]?.label || "";
  if (isVirtualCameraLabel(label)) {
    stream?.getTracks?.().forEach((track) => track.stop());
    const error = new Error(VIRTUAL_CAMERA_ERROR_MESSAGE);
    error.code = "VIRTUAL_CAMERA";
    error.state = "SPOOF_BLOCKED";
    throw error;
  }
  return label;
};

export const LIVENESS_STATES = Object.freeze({
  NEUTRAL_CHECK: "NEUTRAL_CHECK",
  CHALLENGE_1: "CHALLENGE_1",
  CAPTURE: "CAPTURE",
});

export const LIVENESS_CHALLENGE_TYPES = Object.freeze({
  TURN_LEFT: "TURN_LEFT",
  TURN_RIGHT: "TURN_RIGHT",
});

export const NEUTRAL_MAX_YAW = 0.15;
export const YAW_TURN_THRESHOLD = 0.28;
export const CHALLENGE_HOLD_FRAMES = 2;
export const CHALLENGE_STEP_TIMEOUT_MS = 6000;
export const ANTI_SWAP_MIN_SIMILARITY = 0.58;
export const CHALLENGE_MIN_LUMA = 75;
export const MAX_CONSECUTIVE_FAILS = 3;
export const LOCKOUT_DURATION_MS = 30000;

export const LIVENESS_CHALLENGE_MESSAGES = Object.freeze({
  NEUTRAL_BADGE: "Bước 1/2: Nhìn thẳng",
  NEUTRAL_HINT: "Bước 1/2: Nhìn thẳng vào camera",
  CAPTURE_BADGE: "Hoàn tất: Giữ yên nhìn thẳng",
  CAPTURE_HINT: "Xác thực thành công! Hãy nhìn thẳng vào camera",
  TIMEOUT: "Hết thời gian xác thực người thật, vui lòng thử lại",
  ANTI_SWAP_FAILED: "Phát hiện thay đổi khuôn mặt, vui lòng thực hiện lại",
  lockoutText: (seconds) =>
    `Xác thực thất bại nhiều lần. Vui lòng thử lại sau ${Math.max(1, Math.ceil(seconds))}s`,
});

export const createChallengeSequence = () => [
  Math.random() < 0.5
    ? LIVENESS_CHALLENGE_TYPES.TURN_LEFT
    : LIVENESS_CHALLENGE_TYPES.TURN_RIGHT,
];

export const getChallengeStepMeta = (_stepIndex, challengeType) => {
  if (challengeType === LIVENESS_CHALLENGE_TYPES.TURN_LEFT) {
    return {
      type: challengeType,
      badge: "Bước 2/2: ← Quay TRÁI",
      message: "Bước 2/2: Vui lòng quay nhẹ đầu sang TRÁI",
    };
  }
  return {
    type: challengeType,
    badge: "Bước 2/2: Quay PHẢI →",
    message: "Bước 2/2: Vui lòng quay nhẹ đầu sang PHẢI",
  };
};

export const logLivenessDebug = (state, yaw) => {
  console.debug("[LIVENESS]", {
    state,
    yaw: typeof yaw === "number" && Number.isFinite(yaw) ? Number(yaw.toFixed(3)) : null,
  });
};

export const isNeutralPoseMatched = (yaw) =>
  typeof yaw === "number" &&
  Number.isFinite(yaw) &&
  Math.abs(yaw) < NEUTRAL_MAX_YAW;

/**
 * Both camera views apply CSS `transform: scaleX(-1)` on `<video>` while passing
 * raw unmirrored frames to `@vladmandic/human`.
 * - User turning head to their LEFT produces negative yaw (`yaw <= -YAW_TURN_THRESHOLD`).
 * - User turning head to their RIGHT produces positive yaw (`yaw >= YAW_TURN_THRESHOLD`).
 */
export const isChallengeActionMatched = (challengeType, yaw) => {
  if (typeof yaw !== "number" || !Number.isFinite(yaw)) return false;
  if (challengeType === LIVENESS_CHALLENGE_TYPES.TURN_LEFT) {
    return yaw <= -YAW_TURN_THRESHOLD;
  }
  if (challengeType === LIVENESS_CHALLENGE_TYPES.TURN_RIGHT) {
    return yaw >= YAW_TURN_THRESHOLD;
  }
  return false;
};

export const cosineSimilarity = (vecA, vecB) => {
  if (!vecA || !vecB || vecA.length !== vecB.length || vecA.length === 0) return -1;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i];
    const b = vecB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA * normB);
  return denom > 1e-10 ? dot / denom : -1;
};

export const computeL2Centroid = (embeddings) => {
  if (!Array.isArray(embeddings) || embeddings.length === 0) return null;
  const dim = embeddings[0]?.length || 0;
  if (!dim) return null;
  const sum = new Array(dim).fill(0);
  for (const vec of embeddings) {
    if (!vec || vec.length !== dim) return null;
    for (let i = 0; i < dim; i++) {
      sum[i] += vec[i];
    }
  }
  let normSq = 0;
  for (let i = 0; i < dim; i++) {
    sum[i] /= embeddings.length;
    normSq += sum[i] * sum[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm <= 1e-10) return null;
  for (let i = 0; i < dim; i++) {
    sum[i] /= norm;
  }
  return sum;
};

export const verifyAntiSwapEmbeddings = (finalCentroid, referenceEmbeddings = []) => {
  if (!finalCentroid || !referenceEmbeddings.length) {
    return { passed: false, minSimilarity: -1 };
  }
  let minSimilarity = 1;
  for (const ref of referenceEmbeddings) {
    const sim = cosineSimilarity(finalCentroid, ref);
    if (sim < minSimilarity) minSimilarity = sim;
  }
  return {
    passed: minSimilarity >= ANTI_SWAP_MIN_SIMILARITY,
    minSimilarity,
  };
};

const lockoutStore = new Map();

export const getLivenessLockoutTracker = (key) => {
  if (!lockoutStore.has(key)) {
    lockoutStore.set(key, { failCount: 0, lockedUntil: 0 });
  }
  const record = lockoutStore.get(key);
  return {
    getRemainingSeconds() {
      const remainingMs = record.lockedUntil - Date.now();
      if (remainingMs <= 0) {
        if (record.lockedUntil > 0) {
          record.lockedUntil = 0;
          record.failCount = 0;
        }
        return 0;
      }
      return Math.ceil(remainingMs / 1000);
    },
    isLocked() {
      return this.getRemainingSeconds() > 0;
    },
    recordFailure() {
      record.failCount += 1;
      if (record.failCount >= MAX_CONSECUTIVE_FAILS) {
        record.lockedUntil = Date.now() + LOCKOUT_DURATION_MS;
        return {
          locked: true,
          failCount: record.failCount,
          lockSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
        };
      }
      return {
        locked: false,
        failCount: record.failCount,
        lockSeconds: 0,
      };
    },
    reset() {
      record.failCount = 0;
      record.lockedUntil = 0;
    },
  };
};
