import { db } from "../../config/database.js";

const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

export const SIGNATURE_DATA_PATTERN =
  /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

const assertAuthenticatedUser = (user) => {
  const userId = Number(user?.user_id);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw fail("Thông tin người dùng không hợp lệ", 403);
  }
  return userId;
};

export const validateSignatureData = (value) => {
  const data = String(value ?? "").trim();
  if (!SIGNATURE_DATA_PATTERN.test(data) || data.length > 2000000) {
    throw fail("Dữ liệu chữ ký không hợp lệ");
  }
  return data;
};

export const upsertUserSignature = async (executor, userId, signatureData) => {
  const valid = validateSignatureData(signatureData);
  await executor.query(
    `INSERT INTO user_signatures (user_id, signature_data, updated_at)
     VALUES (?, ?, NOW())
     ON DUPLICATE KEY UPDATE signature_data = VALUES(signature_data), updated_at = NOW()`,
    [userId, valid],
  );
  return valid;
};

export const getMySignature = async (user) => {
  const userId = assertAuthenticatedUser(user);
  const [rows] = await db.query(
    "SELECT signature_data, updated_at FROM user_signatures WHERE user_id = ? LIMIT 1",
    [userId],
  );
  return rows[0] || null;
};

export const saveMySignature = async (user, payload = {}) => {
  const userId = assertAuthenticatedUser(user);
  await upsertUserSignature(db, userId, payload.signature_data);
  return getMySignature(user);
};
