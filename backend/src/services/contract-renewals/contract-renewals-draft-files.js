import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fail, normalizeText } from "./contract-renewals-common.js";
import { fileGroupCode } from "./contract-renewals-draft-common.js";

const ALLOWED_EXTENSIONS = ["docx", "pdf"];
const MAX_FILE_SIZE = 10 * 1024 * 1024;

export const normalizeDraftFile = (file) => {
  if (!file?.buffer || !file.originalname) {
    throw fail("Vui lòng upload file hợp đồng dự thảo.", 400);
  }
  const extension = normalizeText(path.extname(file.originalname))
    .replace(/^\./, "")
    .toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    throw fail("Chỉ chấp nhận file hợp đồng định dạng .docx hoặc .pdf.", 400);
  }
  if (!Number(file.size || file.buffer.length) || file.size > MAX_FILE_SIZE) {
    throw fail("File hợp đồng không hợp lệ hoặc vượt quá 10 MB.", 400);
  }
  return {
    extension,
    originalName: normalizeText(file.originalname).slice(0, 255),
    mimeType: normalizeText(file.mimetype) || `application/${extension}`,
    size: Number(file.size || file.buffer.length),
    buffer: file.buffer,
  };
};

export const persistDraftFile = async (caseId, versionNo, file) => {
  const normalized = normalizeDraftFile(file);
  const year = String(new Date().getFullYear());
  const directory = path.resolve(
    process.cwd(),
    "uploads",
    "contract-renewals",
    year,
    String(caseId),
  );
  await fs.promises.mkdir(directory, { recursive: true });
  const storedName = `${Number(caseId)}_v${Number(versionNo)}_${crypto.randomUUID()}.${normalized.extension}`;
  const absolutePath = path.join(directory, storedName);
  await fs.promises.writeFile(absolutePath, normalized.buffer, { flag: "wx" });
  const relativePath = path
    .relative(process.cwd(), absolutePath)
    .split(path.sep)
    .join("/");
  return {
    absolutePath,
    relativePath,
    storedName,
    fileName: normalized.originalName,
    extension: normalized.extension,
    mimeType: normalized.mimeType,
    size: normalized.size,
    checksum: crypto
      .createHash("sha256")
      .update(normalized.buffer)
      .digest("hex"),
  };
};

export const removeDraftFile = async (absolutePath) => {
  if (!absolutePath) return;
  await fs.promises.unlink(absolutePath).catch(() => { });
};

export const loadDraftVersions = async (connection, caseId) => {
  const [rows] = await connection.query(
    `SELECT cf.id AS file_id,
            cf.version_no,
            cf.file_name,
            cf.stored_name,
            cf.file_path,
            cf.file_ext,
            cf.mime_type,
            cf.file_size,
            cf.is_current,
            cf.replaced_file_id,
            cf.checksum_sha256,
            cf.note,
            DATE_FORMAT(cf.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            COALESCE(e.full_name, u.username, CONCAT('ID ', cf.uploaded_by)) AS uploaded_by_name
       FROM contract_files cf
       LEFT JOIN employees e ON e.id = cf.uploaded_by
       LEFT JOIN users u ON u.id = cf.uploaded_by_user_id
      WHERE cf.renewal_case_id = ? AND cf.file_group_code = ?
      ORDER BY cf.version_no ASC, cf.id ASC`,
    [caseId, fileGroupCode(caseId)],
  );
  return rows.map((row) => ({
    ...row,
    file_id: Number(row.file_id),
    version_no: Number(row.version_no),
    file_size: Number(row.file_size || 0),
    is_current: Boolean(row.is_current),
    replaced_file_id: row.replaced_file_id ? Number(row.replaced_file_id) : null,
  }));
};

export const latestDraftVersion = async (connection, caseId) => {
  const versions = await loadDraftVersions(connection, caseId);
  return versions.length ? versions[versions.length - 1] : null;
};

export const insertDraftVersion = async (connection, context) => {
  const [existingRows] = await connection.query(
    `SELECT id, version_no
       FROM contract_files
      WHERE renewal_case_id = ? AND file_group_code = ?
      ORDER BY version_no DESC, id DESC
      LIMIT 1 FOR UPDATE`,
    [context.caseId, fileGroupCode(context.caseId)],
  );
  const previous = existingRows[0] || null;
  const versionNo = Number(previous?.version_no || 0) + 1;
  const file = await persistDraftFile(context.caseId, versionNo, context.file);
  if (previous) {
    await connection.query(
      "UPDATE contract_files SET is_current = 0 WHERE renewal_case_id = ? AND file_group_code = ? AND is_current = 1",
      [context.caseId, fileGroupCode(context.caseId)],
    );
  }
  const [result] = await connection.query(
    `INSERT INTO contract_files
       (contract_id, version_no, file_name, stored_name, file_path, file_ext,
        mime_type, file_size, uploaded_by, renewal_case_id, file_category,
        file_group_code, is_current, replaced_file_id, checksum_sha256,
        uploaded_by_user_id, storage_provider, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RENEWAL_DRAFT', ?, 1, ?, ?, ?, 'LOCAL', ?, NOW())`,
    [
      context.oldContractId,
      versionNo,
      file.fileName,
      file.storedName,
      file.relativePath,
      file.extension,
      file.mimeType,
      file.size,
      context.actorEmployeeId || context.actorUserId,
      context.caseId,
      fileGroupCode(context.caseId),
      previous ? Number(previous.id) : null,
      file.checksum,
      context.actorUserId,
      normalizeText(context.changeNote).slice(0, 1000) || null,
    ],
  );
  return {
    file_id: Number(result.insertId),
    version_no: versionNo,
    replaced_file_id: previous ? Number(previous.id) : null,
    file_name: file.fileName,
    file_path: file.relativePath,
    checksum_sha256: file.checksum,
    absolute_path: file.absolutePath,
  };
};

export const insertSignedContractFile = async (connection, context) => {
  const groupCode = `RENEWAL_SIGNED_${Number(context.caseId)}`;
  const [existingRows] = await connection.query(
    `SELECT id, version_no
       FROM contract_files
      WHERE contract_id = ? AND file_group_code = ?
      ORDER BY version_no DESC, id DESC
      LIMIT 1 FOR UPDATE`,
    [context.newContractId, groupCode],
  );
  const previous = existingRows[0] || null;
  const versionNo = Number(previous?.version_no || 0) + 1;
  const file = await persistDraftFile(context.caseId, `signed_v${versionNo}`, context.file);
  if (previous) {
    await connection.query(
      "UPDATE contract_files SET is_current = 0 WHERE contract_id = ? AND file_group_code = ? AND is_current = 1",
      [context.newContractId, groupCode],
    );
  }
  const [result] = await connection.query(
    `INSERT INTO contract_files
       (contract_id, version_no, file_name, stored_name, file_path, file_ext,
        mime_type, file_size, uploaded_by, renewal_case_id, file_category,
        file_group_code, is_current, replaced_file_id, checksum_sha256,
        uploaded_by_user_id, storage_provider, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RENEWAL_SIGNED', ?, 1, ?, ?, ?, 'LOCAL', ?, NOW())`,
    [
      context.newContractId,
      versionNo,
      file.fileName,
      file.storedName,
      file.relativePath,
      file.extension,
      file.mimeType,
      file.size,
      context.actorEmployeeId || context.actorUserId,
      context.caseId,
      groupCode,
      previous ? Number(previous.id) : null,
      file.checksum,
      context.actorUserId,
      normalizeText(context.note).slice(0, 1000) || "Bản hợp đồng tái ký đã hoàn tất ký kết.",
    ],
  );
  return {
    file_id: Number(result.insertId),
    version_no: versionNo,
    file_name: file.fileName,
    file_path: file.relativePath,
    checksum_sha256: file.checksum,
    absolute_path: file.absolutePath,
  };
};
