import assert from "node:assert/strict";
import test from "node:test";
import {
  FACE_ENROLLMENT_CONFIG,
  cosineSimilarity,
  evaluateEnrollmentDuplicate,
  evaluateFullSetMatch,
  l2Normalize,
} from "../src/services/diem-danh-nhat-ky-quet-the-phan-ca/diemDanhNhatKyQuetThePhanCa.service.js";
import {
  normalizeEnrollmentSamples,
  updateSelfFaceDescriptor,
} from "../src/services/my-profile/myProfile.service.js";

const makeUnitVector = (seed, dim = 1024) => {
  const vec = new Array(dim);
  for (let i = 0; i < dim; i++) {
    vec[i] = Math.sin((i + 1) * (seed + 1) * 0.137) + Math.cos((i + 3) * (seed + 2) * 0.071);
  }
  return l2Normalize(vec);
};

// Tạo vector mới có cosine similarity xấp xỉ targetSim với base (với orthogonal vuông góc base)
const blendWithSimilarity = (base, orthogonal, targetSim) => {
  const perp = Math.sqrt(Math.max(0, 1 - targetSim * targetSim));
  const mixed = base.map((val, idx) => val * targetSim + orthogonal[idx] * perp);
  return l2Normalize(mixed);
};

const makeOrthogonal = (base, seed) => {
  const raw = makeUnitVector(seed, base.length);
  const dot = raw.reduce((sum, val, idx) => sum + val * base[idx], 0);
  return l2Normalize(raw.map((val, idx) => val - dot * base[idx]));
};

test("FACE_ENROLLMENT_CONFIG - đúng chuẩn 3 frame, intraMin 0.82 và ngưỡng chống trùng 0.64", () => {
  assert.equal(FACE_ENROLLMENT_CONFIG.sampleCount, 3);
  assert.equal(FACE_ENROLLMENT_CONFIG.vectorDimension, 1024);
  assert.equal(FACE_ENROLLMENT_CONFIG.intraMin, 0.82);
  assert.equal(FACE_ENROLLMENT_CONFIG.duplicateThreshold, 0.64);
  assert.equal(FACE_ENROLLMENT_CONFIG.minFaceScore, 0.85);
  assert.equal(FACE_ENROLLMENT_CONFIG.maxPoseRad, 0.25);
  assert.equal(FACE_ENROLLMENT_CONFIG.minAvgLuma, 75);
});

test("normalizeEnrollmentSamples - yêu cầu đúng 3 mẫu 1024 chiều, intraMin >= 0.82 và tính L2 centroid chuẩn", () => {
  const base = makeUnitVector(1);
  const orthoA = makeOrthogonal(base, 11);
  const orthoB = makeOrthogonal(base, 29);

  // Sai số lượng mẫu (2 hoặc 5) -> từ chối
  assert.throws(
    () => normalizeEnrollmentSamples([base, base], false, null),
    (err) => err.status === 400 && err.error_code === "INVALID_FACE_SAMPLES",
  );
  assert.throws(
    () => normalizeEnrollmentSamples([base, base, base, base, base], false, null),
    (err) => err.status === 400 && err.error_code === "INVALID_FACE_SAMPLES",
  );

  // 3 vector đồng nhất (cosine >= 0.90) -> hợp lệ & L2-normalized centroid
  const v1 = blendWithSimilarity(base, orthoA, 0.96);
  const v2 = blendWithSimilarity(base, orthoB, 0.95);
  const v3 = blendWithSimilarity(base, orthoA, 0.94);

  const prepared = normalizeEnrollmentSamples([v1, v2, v3], false, {
    samples: 3,
    quality: {
      min_score: 0.92,
      avg_luma_min: 112,
      max_yaw_rad: 0.11,
      max_pitch_rad: 0.08,
      max_roll_rad: 0.05,
    },
  });

  assert.equal(prepared.samples.length, 3);
  assert.equal(prepared.centroid.length, 1024);
  assert.ok(prepared.quality.intraMin >= 0.82);
  const centroidNorm = Math.sqrt(
    prepared.centroid.reduce((sum, value) => sum + value * value, 0),
  );
  assert.ok(Math.abs(centroidNorm - 1) < 1e-4, `centroid norm phải ~1, nhận ${centroidNorm}`);

  // Tương thích ngược hoàn toàn với evaluateFullSetMatch của camera điểm danh
  const storedJson = JSON.stringify({
    centroid: prepared.centroid,
    samples: prepared.samples,
  });
  const match = evaluateFullSetMatch([v1, v2, v3], storedJson, 0.76);
  assert.equal(match.isMatch, true);
  assert.ok(match.avgScore > 0.9);

  // 3 vector không đồng nhất (cặp thấp nhất < 0.82) -> từ chối INCONSISTENT_SAMPLES
  const outlier = blendWithSimilarity(base, orthoB, 0.65);
  assert.throws(
    () => normalizeEnrollmentSamples([v1, v2, outlier], false, null),
    (err) => err.status === 400 && err.error_code === "INCONSISTENT_SAMPLES",
  );

  // Metadata vi phạm Quality Gate (faceScore < 0.85, avgLuma < 75, pose > 0.25) -> từ chối
  assert.throws(
    () =>
      normalizeEnrollmentSamples([v1, v2, v3], false, {
        samples: 3,
        quality: { min_score: 0.8, avg_luma_min: 100 },
      }),
    (err) => err.status === 400 && err.error_code === "LOW_FACE_QUALITY",
  );
  assert.throws(
    () =>
      normalizeEnrollmentSamples([v1, v2, v3], false, {
        samples: 3,
        quality: { min_score: 0.9, avg_luma_min: 60 },
      }),
    (err) => err.status === 400 && err.error_code === "LOW_FACE_QUALITY",
  );
  assert.throws(
    () =>
      normalizeEnrollmentSamples([v1, v2, v3], false, {
        samples: 3,
        quality: { min_score: 0.9, avg_luma_min: 100, max_yaw_rad: 0.3 },
      }),
    (err) => err.status === 400 && err.error_code === "LOW_FACE_QUALITY",
  );
});

test("evaluateEnrollmentDuplicate - phát hiện trùng lặp toàn bộ nhân viên ACTIVE với ngưỡng 0.64", () => {
  const empA = makeUnitVector(7);
  const ortho = makeOrthogonal(empA, 42);
  const activeEmployees = [
    {
      id: 101,
      employee_code: "NV101",
      full_name: "Nguyen Van A",
      face_descriptor: JSON.stringify({ centroid: empA, samples: [empA] }),
    },
  ];

  // Similarity = 0.66 >= 0.64 -> isDuplicate = true
  const nearDup = blendWithSimilarity(empA, ortho, 0.66);
  const dupResult = evaluateEnrollmentDuplicate(nearDup, [nearDup], activeEmployees);
  assert.equal(dupResult.isDuplicate, true);
  assert.equal(dupResult.status, "DUPLICATE_FACE_DETECTED");
  assert.equal(dupResult.matchedEmployeeId, 101);
  assert.equal(dupResult.thresholdUsed, 0.64);
  assert.ok(dupResult.bestMatchScore >= 0.64);

  // Similarity = 0.60 < 0.64 -> isDuplicate = false
  const distinct = blendWithSimilarity(empA, ortho, 0.6);
  assert.ok(cosineSimilarity(distinct, empA) < 0.64);
  const okResult = evaluateEnrollmentDuplicate(distinct, [distinct], activeEmployees);
  assert.equal(okResult.isDuplicate, false);
  assert.equal(okResult.status, "OK");
  assert.equal(okResult.thresholdUsed, 0.64);
});

test("updateSelfFaceDescriptor - bắt buộc có mật khẩu tài khoản hiện tại trước khi xử lý lưu FaceID", async () => {
  const base = makeUnitVector(3);
  await assert.rejects(
    () => updateSelfFaceDescriptor(1, [base, base, base], "", false, null),
    (err) => err.status === 400 && err.error_code === "PASSWORD_REQUIRED",
  );
  await assert.rejects(
    () => updateSelfFaceDescriptor(1, [base, base, base], null, false, null),
    (err) => err.status === 400 && err.error_code === "PASSWORD_REQUIRED",
  );
});
