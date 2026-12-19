import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { fail, normalizeText } from "./contract-renewals-common.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_ROOT = path.resolve(__dirname, "../../../../uploads");
const SIGNATURES_DIR = path.join(UPLOADS_ROOT, "contract-signatures");
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;

export const parseDirectorSignatureData = (rawData) => {
  const value = normalizeText(rawData);
  if (!value) {
    throw fail("Vui lòng ký chữ ký điện tử trước khi xác nhận phê duyệt.", 400);
  }
  const match = value.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    throw fail("Định dạng chữ ký điện tử không hợp lệ (cần ảnh PNG/JPG).", 400);
  }
  const kind = match[1].toLowerCase() === "png" ? "png" : "jpg";
  const buffer = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (!buffer.length || buffer.length < 100) {
    throw fail("Chữ ký điện tử chưa có nét vẽ hợp lệ. Vui lòng ký lại.", 400);
  }
  if (buffer.length > MAX_SIGNATURE_BYTES) {
    throw fail("Dung lượng chữ ký điện tử vượt quá 2MB.", 400);
  }
  return {
    buffer,
    ext: kind,
    mimeType: kind === "png" ? "image/png" : "image/jpeg",
  };
};

export const saveDirectorSignatureFile = async ({ buffer, ext = "png", prefix = "director-sign" }) => {
  await fs.promises.mkdir(SIGNATURES_DIR, { recursive: true });
  const safePrefix = String(prefix || "director-sign").replace(/[^a-zA-Z0-9_-]/g, "_");
  const fileName = `${safePrefix}-${Date.now()}.${ext}`;
  const absolutePath = path.join(SIGNATURES_DIR, fileName);
  await fs.promises.writeFile(absolutePath, buffer);
  return {
    fileName,
    absolutePath,
    relativePath: `contract-signatures/${fileName}`,
  };
};
