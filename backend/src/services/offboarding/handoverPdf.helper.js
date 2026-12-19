import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  CONTRACT_FILE_ROOT,
  resolveExistingPathWithinRoots,
  toStoredRelativePath,
} from "../contracts/contract-paths.js";
import { convertHtmlToA4PdfWithBrowser } from "../contracts/contract-pdf.service.js";

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const formatDateVn = (value) => {
  if (!value) return "—";
  const s = String(value).slice(0, 10);
  const parts = s.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : s;
};

const formatMoneyVn = (value) => {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return "0 ₫";
  return `${new Intl.NumberFormat("vi-VN").format(n)} ₫`;
};

const CONDITION_LABELS = {
  INTACT: "Nguyên vẹn",
  DAMAGED: "Hư hỏng",
  LOST: "Mất",
};

const TASK_STATUS_LABELS = {
  DONE: "Đã hoàn tất",
  IN_PROGRESS: "Đang thực hiện",
  PENDING: "Chờ xử lý",
};

export const buildWorkHandoverHtml = ({ handover, items = [] }) => {
  const today = new Date().toLocaleDateString("vi-VN");
  const rowsHtml = items.length
    ? items
        .map(
          (item, idx) => `
          <tr>
            <td style="border:1px solid #333;padding:6px;text-align:center;">${idx + 1}</td>
            <td style="border:1px solid #333;padding:6px;"><strong>${escapeHtml(item.task_title)}</strong>${item.task_description ? `<br/><span style="font-size:11pt;">${escapeHtml(item.task_description)}</span>` : ""}</td>
            <td style="border:1px solid #333;padding:6px;word-break:break-word;">${escapeHtml(item.document_links || "—")}</td>
            <td style="border:1px solid #333;padding:6px;">${escapeHtml(item.receiver_display_name || item.receiver_name || "—")}</td>
            <td style="border:1px solid #333;padding:6px;text-align:center;">${escapeHtml(TASK_STATUS_LABELS[String(item.completion_status || "").toUpperCase()] || item.completion_status || "—")}</td>
          </tr>`,
        )
        .join("")
    : `<tr><td colspan="5" style="border:1px solid #333;padding:8px;text-align:center;">Không có đầu việc chi tiết.</td></tr>`;

  return `
    <div style="text-align:center;margin-bottom:16px;">
      <p style="font-weight:bold;margin:0;">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</p>
      <p style="margin:2px 0 8px 0;">Độc lập - Tự do - Hạnh phúc</p>
      <p style="margin:0 0 12px 0;">---o0o---</p>
      <h2 style="margin:0;font-size:16pt;">BIÊN BẢN BÀN GIAO CÔNG VIỆC</h2>
      <p style="margin:4px 0 0 0;font-size:11pt;">Số: <strong>${escapeHtml(handover.handover_code)}</strong> · Ngày lập: ${escapeHtml(today)}</p>
    </div>

    <p><strong>Nhân viên bàn giao:</strong> ${escapeHtml(handover.employee_name || "—")} (${escapeHtml(handover.employee_code || "—")})</p>
    <p><strong>Phòng ban / Chức danh:</strong> ${escapeHtml(handover.department_name || "—")} — ${escapeHtml(handover.position_name || "—")}</p>
    <p><strong>Hợp đồng lao động:</strong> ${escapeHtml(handover.contract_code || "—")} (Kết thúc: ${escapeHtml(formatDateVn(handover.contract_end_date))})</p>
    <p><strong>Quản lý trực tiếp phê duyệt:</strong> ${escapeHtml(handover.reviewer_name || handover.manager_name || "—")}</p>
    ${handover.employee_note ? `<p><strong>Ghi chú của nhân viên:</strong> ${escapeHtml(handover.employee_note)}</p>` : ""}

    <h3 style="margin:14px 0 6px 0;font-size:13pt;">I. Danh mục công việc &amp; tài liệu bàn giao</h3>
    <table style="width:100%;border-collapse:collapse;font-size:11.5pt;">
      <thead>
        <tr style="background:#f3f4f6;">
          <th style="border:1px solid #333;padding:6px;width:36px;">STT</th>
          <th style="border:1px solid #333;padding:6px;">Đầu việc &amp; Mô tả</th>
          <th style="border:1px solid #333;padding:6px;width:22%;">Tài liệu / Link</th>
          <th style="border:1px solid #333;padding:6px;width:18%;">Người tiếp nhận</th>
          <th style="border:1px solid #333;padding:6px;width:14%;">Trạng thái</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    ${handover.manager_comment ? `<p style="margin-top:12px;"><strong>Nhận xét phê duyệt của Quản lý:</strong> ${escapeHtml(handover.manager_comment)}</p>` : ""}

    <table data-borderless="true" style="width:100%;margin-top:28px;text-align:center;">
      <tr>
        <td style="width:50%;">
          <p><strong>BÊN BÀN GIAO</strong></p>
          <p style="font-style:italic;font-size:11pt;">(Đã xác nhận nộp trên hệ thống)</p>
          <p style="margin-top:24px;"><strong>${escapeHtml(handover.employee_name || "")}</strong></p>
        </td>
        <td style="width:50%;">
          <p><strong>QUẢN LÝ TRỰC TIẾP PHÊ DUYỆT</strong></p>
          <p style="font-style:italic;font-size:11pt;">(Đã phê duyệt ngày ${escapeHtml(formatDateVn(handover.approved_at || new Date().toISOString()))})</p>
          <p style="margin-top:24px;"><strong>${escapeHtml(handover.reviewer_name || handover.manager_name || "")}</strong></p>
        </td>
      </tr>
    </table>
  `;
};

export const buildAssetHandoverHtml = ({ handover, items = [] }) => {
  const today = new Date().toLocaleDateString("vi-VN");
  const rowsHtml = items.length
    ? items
        .map(
          (item, idx) => `
          <tr>
            <td style="border:1px solid #333;padding:6px;text-align:center;">${idx + 1}</td>
            <td style="border:1px solid #333;padding:6px;"><strong>${escapeHtml(item.asset_name || item.name || "—")}</strong></td>
            <td style="border:1px solid #333;padding:6px;">${escapeHtml(item.serial_number || "—")}</td>
            <td style="border:1px solid #333;padding:6px;text-align:center;">${escapeHtml(item.quantity ?? 1)}</td>
            <td style="border:1px solid #333;padding:6px;text-align:center;">${escapeHtml(CONDITION_LABELS[String(item.condition || "INTACT").toUpperCase()] || item.condition || "Nguyên vẹn")}</td>
            <td style="border:1px solid #333;padding:6px;text-align:right;">${escapeHtml(formatMoneyVn(item.deduction_amount || 0))}</td>
            <td style="border:1px solid #333;padding:6px;">${escapeHtml(item.note || "—")}</td>
          </tr>`,
        )
        .join("")
    : `<tr><td colspan="7" style="border:1px solid #333;padding:8px;text-align:center;">Nhân viên không có tài sản/thiết bị cần thu hồi.</td></tr>`;

  return `
    <div style="text-align:center;margin-bottom:16px;">
      <p style="font-weight:bold;margin:0;">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</p>
      <p style="margin:2px 0 8px 0;">Độc lập - Tự do - Hạnh phúc</p>
      <p style="margin:0 0 12px 0;">---o0o---</p>
      <h2 style="margin:0;font-size:16pt;">BIÊN BẢN BÀN GIAO / THANH LÝ TÀI SẢN</h2>
      <p style="margin:4px 0 0 0;font-size:11pt;">Số: <strong>${escapeHtml(handover.handover_code)}</strong> · Ngày lập: ${escapeHtml(today)}</p>
    </div>

    <p><strong>Nhân viên bàn giao:</strong> ${escapeHtml(handover.employee_name || "—")} (${escapeHtml(handover.employee_code || "—")})</p>
    <p><strong>Phòng ban / Chức danh:</strong> ${escapeHtml(handover.department_name || "—")} — ${escapeHtml(handover.position_name || "—")}</p>
    <p><strong>Hợp đồng lao động:</strong> ${escapeHtml(handover.contract_code || "—")} (Kết thúc: ${escapeHtml(formatDateVn(handover.contract_end_date))})</p>
    <p><strong>Người kiểm kê &amp; phê duyệt:</strong> ${escapeHtml(handover.reviewer_name || "—")}</p>
    ${handover.employee_note ? `<p><strong>Ghi chú của nhân viên:</strong> ${escapeHtml(handover.employee_note)}</p>` : ""}

    <h3 style="margin:14px 0 6px 0;font-size:13pt;">I. Kết quả kiểm kê thu hồi tài sản</h3>
    <table style="width:100%;border-collapse:collapse;font-size:11pt;">
      <thead>
        <tr style="background:#f3f4f6;">
          <th style="border:1px solid #333;padding:6px;width:32px;">STT</th>
          <th style="border:1px solid #333;padding:6px;">Tên tài sản / Thiết bị</th>
          <th style="border:1px solid #333;padding:6px;width:15%;">Serial / Mã TS</th>
          <th style="border:1px solid #333;padding:6px;width:40px;">SL</th>
          <th style="border:1px solid #333;padding:6px;width:14%;">Tình trạng</th>
          <th style="border:1px solid #333;padding:6px;width:15%;">Khấu trừ</th>
          <th style="border:1px solid #333;padding:6px;width:16%;">Ghi chú</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <p style="margin-top:10px;text-align:right;font-size:12.5pt;">
      <strong>Tổng tiền khấu trừ tài sản: ${escapeHtml(formatMoneyVn(handover.total_deduction_amount || 0))}</strong>
    </p>
    ${handover.reviewer_note ? `<p><strong>Ghi chú bộ phận Hành chính / Nhân sự:</strong> ${escapeHtml(handover.reviewer_note)}</p>` : ""}

    <table data-borderless="true" style="width:100%;margin-top:28px;text-align:center;">
      <tr>
        <td style="width:50%;">
          <p><strong>BÊN BÀN GIAO</strong></p>
          <p style="font-style:italic;font-size:11pt;">(Đã xác nhận bàn giao trên hệ thống)</p>
          <p style="margin-top:24px;"><strong>${escapeHtml(handover.employee_name || "")}</strong></p>
        </td>
        <td style="width:50%;">
          <p><strong>ĐẠI DIỆN TIẾP NHẬN &amp; KIỂM KÊ</strong></p>
          <p style="font-style:italic;font-size:11pt;">(Đã phê duyệt ngày ${escapeHtml(formatDateVn(handover.approved_at || new Date().toISOString()))})</p>
          <p style="margin-top:24px;"><strong>${escapeHtml(handover.reviewer_name || "")}</strong></p>
        </td>
      </tr>
    </table>
  `;
};

/**
 * Sinh file PDF từ HTML và lưu vào kho hồ sơ hợp đồng (contract_files).
 * Nếu môi trường không có Chrome/Edge (BROWSER_PDF_UNAVAILABLE), trả về null để không làm treo quy trình duyệt.
 */
export const generateAndStoreHandoverPdf = async (
  connection,
  {
    contractId,
    fileCategory,
    handoverId,
    handoverCode,
    title,
    html,
    uploadedByUserId = null,
    uploadedByEmployeeId = null,
  },
) => {
  let pdfResult;
  try {
    pdfResult = await convertHtmlToA4PdfWithBrowser({ html, title });
  } catch (err) {
    console.warn(
      `[handoverPdf] Không thể sinh PDF tự động cho ${handoverCode}:`,
      err?.message || err,
    );
    return null;
  }

  const buffer = pdfResult?.buffer;
  if (!buffer || !buffer.length) return null;

  const year = String(new Date().getFullYear());
  const dir = path.resolve(CONTRACT_FILE_ROOT, year);
  fs.mkdirSync(dir, { recursive: true });

  const safeCode = String(handoverCode || `HO-${handoverId}`).replace(/[^A-Za-z0-9_-]/g, "_");
  const storedName = `${fileCategory.toLowerCase()}-${safeCode}-${crypto.randomUUID().slice(0, 8)}.pdf`;
  const absPath = path.resolve(dir, storedName);
  fs.writeFileSync(absPath, buffer);

  const relativePath = toStoredRelativePath(absPath);
  const checksum = crypto.createHash("sha256").update(buffer).digest("hex");
  const groupCode = `${fileCategory}_${handoverId}`;
  const displayName = `${safeCode}.pdf`;

  const [existing] = await connection.query(
    `SELECT id, version_no
       FROM contract_files
      WHERE contract_id = ? AND file_group_code = ?
      ORDER BY version_no DESC, id DESC
      LIMIT 1`,
    [Number(contractId), groupCode],
  );
  const prev = existing[0] || null;
  const nextVersion = Number(prev?.version_no || 0) + 1;

  await connection.query(
    `UPDATE contract_files
        SET is_current = 0
      WHERE contract_id = ? AND file_group_code = ? AND is_current = 1`,
    [Number(contractId), groupCode],
  );

  const [ins] = await connection.query(
    `INSERT INTO contract_files
       (contract_id, version_no, file_name, stored_name, file_path, file_ext,
        mime_type, file_size, uploaded_by, file_category, file_group_code,
        is_current, replaced_file_id, checksum_sha256, uploaded_by_user_id,
        storage_provider, note, created_at)
     VALUES (?, ?, ?, ?, ?, 'pdf', 'application/pdf', ?, ?, ?, ?, 1, ?, ?, ?, 'LOCAL', ?, NOW())`,
    [
      Number(contractId),
      nextVersion,
      displayName,
      storedName,
      relativePath,
      buffer.length,
      uploadedByEmployeeId ? Number(uploadedByEmployeeId) : null,
      fileCategory,
      groupCode,
      prev ? Number(prev.id) : null,
      checksum,
      uploadedByUserId ? Number(uploadedByUserId) : null,
      `Biên bản ${fileCategory} (${handoverCode}) sinh tự động khi phê duyệt`,
    ],
  );

  return {
    file_id: Number(ins.insertId),
    file_name: displayName,
    file_path: relativePath,
  };
};

export const resolveStoredContractFile = async (db, fileId) => {
  const id = Number(fileId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const [[row]] = await db.query(
    `SELECT id, file_name, file_path, mime_type
       FROM contract_files
      WHERE id = ? LIMIT 1`,
    [id],
  );
  if (!row) return null;
  const fullPath = resolveExistingPathWithinRoots(CONTRACT_FILE_ROOT, row.file_path);
  if (!fullPath || !fs.existsSync(fullPath)) return null;
  return {
    fullPath,
    fileName: row.file_name,
    mimeType: row.mime_type || "application/pdf",
  };
};
