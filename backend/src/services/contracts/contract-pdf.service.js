import crypto from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import jwt from "jsonwebtoken";
import puppeteer from "puppeteer-core";
import { PDFDocument, PDFName, StandardFonts, degrees, rgb } from "pdf-lib";
import { BACKEND_ROOT } from "./contract-paths.js";

const PDF_MAGIC = Buffer.from("%PDF-");
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const DEFAULT_ONLYOFFICE_URL = "http://localhost:8081";
const MAX_SIGNATURE_IMAGE_BYTES = 2 * 1024 * 1024;
const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const A4_TOLERANCE_PT = 2;
const ONLYOFFICE_UNAVAILABLE_COOLDOWN_MS = 2 * 60 * 1000;

let onlyOfficeUnavailableUntil = 0;
let browserPdfQueue = Promise.resolve();

const enqueueBrowserPdfTask = (fn) => {
  const run = browserPdfQueue.then(fn, fn);
  browserPdfQueue = run.catch(() => {});
  return run;
};

const normalizeBaseUrl = (value) =>
  String(value || "")
    .trim()
    .replace(/\/+$/, "");

const getOnlyOfficeConfig = () => {
  const baseUrl = normalizeBaseUrl(
    process.env.ONLYOFFICE_URL || DEFAULT_ONLYOFFICE_URL,
  );
  const jwtSecret = process.env.ONLYOFFICE_JWT_SECRET || "";
  if (!jwtSecret) {
    const error = new Error("Chưa cấu hình ONLYOFFICE_JWT_SECRET");
    error.code = "ONLYOFFICE_SECRET_MISSING";
    throw error;
  }
  return { baseUrl, jwtSecret };
};

export const isPdfBuffer = (buffer) =>
  Buffer.isBuffer(buffer) &&
  buffer.length >= PDF_MAGIC.length &&
  buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC);

export const readPdfBuffer = async (filePath) => {
  const buffer = await fs.readFile(filePath);
  if (!isPdfBuffer(buffer)) {
    const error = new Error("Invalid PDF file");
    error.code = "INVALID_PDF";
    throw error;
  }
  return buffer;
};

export const validateSignaturePlacement = (placement = {}) => {
  const page = Number(placement.page);
  const x = Number(placement.x);
  const y = Number(placement.y);
  const width = Number(placement.width);
  const height = Number(placement.height);
  const pageWidth = Number(placement.pageWidth);
  const pageHeight = Number(placement.pageHeight);

  const numbers = { page, x, y, width, height, pageWidth, pageHeight };
  if (Object.values(numbers).some((value) => !Number.isFinite(value))) {
    return { valid: false, error: "INVALID_PLACEMENT" };
  }
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    width <= 0 ||
    height <= 0 ||
    pageWidth <= 0 ||
    pageHeight <= 0 ||
    x < 0 ||
    y < 0 ||
    x + width > pageWidth ||
    y + height > pageHeight
  ) {
    return { valid: false, error: "INVALID_PLACEMENT" };
  }

  return {
    valid: true,
    value: { page, x, y, width, height, pageWidth, pageHeight },
  };
};

const isNear = (value, expected, tolerance = A4_TOLERANCE_PT) =>
  Math.abs(Number(value) - expected) <= tolerance;

export const validateA4PortraitPdf = async (pdfBuffer) => {
  if (!isPdfBuffer(pdfBuffer)) {
    const error = new Error("INVALID_PDF");
    error.code = "INVALID_PDF";
    throw error;
  }
  let pdfDoc;
  try {
    pdfDoc = await PDFDocument.load(pdfBuffer);
  } catch (err) {
    const error = new Error("INVALID_PDF");
    error.code = "INVALID_PDF";
    error.cause = err;
    throw error;
  }
  const pages = pdfDoc.getPages();
  if (!pages.length) {
    const error = new Error("UNSUPPORTED_PDF_PAGE_FORMAT");
    error.code = "UNSUPPORTED_PDF_PAGE_FORMAT";
    throw error;
  }
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    const width = Number(page.getWidth());
    const height = Number(page.getHeight());
    const rotation = ((Number(page.getRotation()?.angle || 0) % 360) + 360) % 360;
    const validA4Portrait =
      rotation === 0 &&
      width < height &&
      isNear(width, A4_WIDTH_PT) &&
      isNear(height, A4_HEIGHT_PT);
    if (!validA4Portrait) {
      const error = new Error("UNSUPPORTED_PDF_PAGE_FORMAT");
      error.code = "UNSUPPORTED_PDF_PAGE_FORMAT";
      error.details = { page: i + 1, width, height, rotation };
      throw error;
    }
  }
  return { pageCount: pages.length, width: A4_WIDTH_PT, height: A4_HEIGHT_PT };
};

export const normalizePdfPagesToA4Portrait = async (pdfBuffer) => {
  let source;
  try {
    source = await PDFDocument.load(pdfBuffer);
  } catch (err) {
    const error = new Error("INVALID_PDF");
    error.code = "INVALID_PDF";
    error.cause = err;
    throw error;
  }
  const sourcePages = source.getPages();
  if (!sourcePages.length) {
    const error = new Error("UNSUPPORTED_PDF_PAGE_FORMAT");
    error.code = "UNSUPPORTED_PDF_PAGE_FORMAT";
    throw error;
  }
  const target = await PDFDocument.create();
  for (const sourcePage of sourcePages) {
    const page = target.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
    if (!sourcePage.node.has(PDFName.of("Contents"))) continue;
    try {
      const embedded = await target.embedPage(sourcePage);
      const scale = Math.min(
        A4_WIDTH_PT / Number(embedded.width || A4_WIDTH_PT),
        A4_HEIGHT_PT / Number(embedded.height || A4_HEIGHT_PT),
      );
      const width = Number(embedded.width) * scale;
      const height = Number(embedded.height) * scale;
      page.drawPage(embedded, {
        x: (A4_WIDTH_PT - width) / 2,
        y: (A4_HEIGHT_PT - height) / 2,
        width,
        height,
      });
    } catch (err) {
      if (!String(err?.message || "").includes("missing Contents")) throw err;
    }
  }
  return Buffer.from(await target.save({ useObjectStreams: false }));
};

export const stampSignatureOnPdf = async ({
  pdfBuffer,
  signatureBuffer,
  placement,
  signedDateText = "",
} = {}) => {
  await validateA4PortraitPdf(pdfBuffer);
  const placementCheck = validateSignaturePlacement(placement);
  if (!placementCheck.valid) {
    const error = new Error("INVALID_PLACEMENT");
    error.code = "INVALID_PLACEMENT";
    throw error;
  }
  const p = placementCheck.value;
  const pdfDoc = await PDFDocument.load(pdfBuffer);
  const pages = pdfDoc.getPages();
  if (p.page > pages.length) {
    const error = new Error("INVALID_PLACEMENT");
    error.code = "INVALID_PLACEMENT";
    throw error;
  }
  const page = pages[p.page - 1];
  const pageWidth = Number(page.getWidth());
  const pageHeight = Number(page.getHeight());
  if (!isNear(pageWidth, p.pageWidth) || !isNear(pageHeight, p.pageHeight)) {
    const error = new Error("INVALID_PLACEMENT");
    error.code = "INVALID_PLACEMENT";
    throw error;
  }
  if (p.x + p.width > p.pageWidth || p.y + p.height > p.pageHeight) {
    const error = new Error("INVALID_PLACEMENT");
    error.code = "INVALID_PLACEMENT";
    throw error;
  }

  if (!Buffer.isBuffer(signatureBuffer) || signatureBuffer.length === 0 || signatureBuffer.length > MAX_SIGNATURE_IMAGE_BYTES) {
    const error = new Error("INVALID_SIGNATURE_IMAGE");
    error.code = "INVALID_SIGNATURE_IMAGE";
    throw error;
  }
  if (signatureBuffer.length < 24 || !signatureBuffer.subarray(0, 8).equals(PNG_MAGIC)) {
    const error = new Error("INVALID_SIGNATURE_IMAGE");
    error.code = "INVALID_SIGNATURE_IMAGE";
    throw error;
  }

  const png = await pdfDoc.embedPng(signatureBuffer);
  const drawX = p.x;
  const drawY = pageHeight - p.y - p.height;
  const dateLabel = String(signedDateText || "").trim();
  const dateBlockH = dateLabel ? 13 : 0;
  // Phủ nền trắng gọn vùng đặt chữ ký để thay thế sạch dòng "(Chờ phê duyệt / Ký xác nhận)" bên dưới
  const maskPad = 2;
  const maskX = Math.max(0, drawX - maskPad);
  const maskY = Math.max(0, drawY - maskPad - (dateLabel ? 4 : 0));
  const maskW = Math.min(pageWidth - maskX, p.width + maskPad * 2);
  const maskH = Math.min(pageHeight - maskY, p.height + maskPad * 2 + (dateLabel ? 4 : 0));
  page.drawRectangle({
    x: maskX,
    y: maskY,
    width: maskW,
    height: maskH,
    color: rgb(1, 1, 1),
    opacity: 1,
  });
  const imgHeight = Math.max(16, p.height - dateBlockH);
  const imgDrawY = drawY + dateBlockH;
  page.drawImage(png, { x: drawX, y: imgDrawY, width: p.width, height: imgHeight, opacity: 1 });
  if (dateLabel) {
    try {
      const font = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
      const fontSize = 8.5;
      const textWidth = font.widthOfTextAtSize(dateLabel, fontSize);
      const textX = Math.max(
        maskX + 2,
        Math.min(pageWidth - textWidth - 4, drawX + (p.width - textWidth) / 2),
      );
      const textY = Math.max(4, drawY + 2);
      page.drawText(dateLabel, {
        x: textX,
        y: textY,
        size: fontSize,
        font,
        color: rgb(0.2, 0.25, 0.33),
      });
    } catch {
      // Bỏ qua nếu font không vẽ được ký tự đặc biệt
    }
  }
  const output = await pdfDoc.save({ useObjectStreams: false });
  return Buffer.from(output);
};

export const resolveSafePdfPath = (rootDir, storedPath) => {
  if (!storedPath) return null;
  const absolutePath = path.isAbsolute(storedPath)
    ? path.resolve(storedPath)
    : path.resolve(BACKEND_ROOT, storedPath);
  const relativePath = path.relative(path.resolve(rootDir), absolutePath);
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) return null;
  return absolutePath;
};

const buildOnlyOfficeHeaders = (payload, jwtSecret) => {
  if (!jwtSecret) {
    const error = new Error("Chưa cấu hình ONLYOFFICE_JWT_SECRET");
    error.code = "ONLYOFFICE_SECRET_MISSING";
    throw error;
  }
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    Authorization: `Bearer ${jwt.sign(payload, jwtSecret, { noTimestamp: true })}`,
  };
};

const parseConversionResponse = async (response) => {
  const contentType = String(response.headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("application/json")) {
    return response.json();
  }
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
};

export const convertDocxToPdfWithOnlyOffice = async ({
  sourceUrl,
  key,
  filetype = "docx",
  outputtype = "pdf",
  title,
  password,
  async = false,
} = {}) => {
  if (!sourceUrl) {
    const error = new Error("Missing sourceUrl for ONLYOFFICE conversion");
    error.code = "MISSING_SOURCE_URL";
    throw error;
  }

  if (Date.now() < onlyOfficeUnavailableUntil) {
    const error = new Error("ONLYOFFICE conversion temporarily unavailable (cooldown)");
    error.code = "ONLYOFFICE_TEMP_UNAVAILABLE";
    throw error;
  }

  const { baseUrl, jwtSecret } = getOnlyOfficeConfig();
  const payload = {
    ...(async !== undefined ? { async: Boolean(async) } : {}),
    filetype,
    key: key || String(Date.now()),
    outputtype,
    title: title || `contract.${filetype}`,
    url: sourceUrl,
    ...(password ? { password } : {}),
  };

  let response;
  try {
    response = await fetch(`${baseUrl}/converter`, {
      method: "POST",
      headers: buildOnlyOfficeHeaders(payload, jwtSecret),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    const errCode = err?.cause?.code || err?.code || "";
    const isNetworkOrTimeout =
      err?.name === "AbortError" ||
      err?.name === "TimeoutError" ||
      err instanceof TypeError ||
      ["ECONNREFUSED", "ETIMEDOUT", "ECONNRESET", "ENOTFOUND", "EHOSTUNREACH"].includes(errCode);
    if (isNetworkOrTimeout) {
      onlyOfficeUnavailableUntil = Date.now() + ONLYOFFICE_UNAVAILABLE_COOLDOWN_MS;
    }
    throw err;
  }

  if (!response.ok) {
    const error = new Error(`ONLYOFFICE conversion request failed: ${response.status}`);
    error.code = "ONLYOFFICE_CONVERT_HTTP_ERROR";
    error.status = response.status;
    throw error;
  }

  onlyOfficeUnavailableUntil = 0;

  const data = await parseConversionResponse(response);
  if (data?.error !== undefined && data?.error !== 0) {
    const error = new Error(`ONLYOFFICE conversion error: ${data.error}`);
    error.code = "ONLYOFFICE_CONVERT_ERROR";
    error.details = data;
    throw error;
  }

  const fileUrl = data?.fileUrl || data?.url;
  if (data?.endConvert === false || (!fileUrl && data?.percent !== undefined)) {
    const error = new Error("ONLYOFFICE async conversion is not supported by this minimal implementation");
    error.code = "ONLYOFFICE_CONVERT_ASYNC_UNSUPPORTED";
    error.details = data;
    throw error;
  }
  if (!fileUrl) {
    const error = new Error("ONLYOFFICE conversion did not return fileUrl");
    error.code = "ONLYOFFICE_CONVERT_NO_FILE";
    error.details = data;
    throw error;
  }

  const fileResponse = await fetch(fileUrl, { signal: AbortSignal.timeout(30000) });
  if (!fileResponse.ok) {
    const error = new Error(`Failed to download converted PDF: ${fileResponse.status}`);
    error.code = "ONLYOFFICE_CONVERT_DOWNLOAD_ERROR";
    error.status = fileResponse.status;
    throw error;
  }

  const buffer = Buffer.from(await fileResponse.arrayBuffer());
  if (!isPdfBuffer(buffer)) {
    const error = new Error("Converted file is not a valid PDF");
    error.code = "INVALID_CONVERTED_PDF";
    throw error;
  }

  return {
    buffer,
    fileType: outputtype,
    fileUrl,
    data,
  };
};

const resolveLocalBrowserPath = () =>
  [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ]
    .filter(Boolean)
    .find((candidate) => existsSync(candidate));

const escapePdfTitle = (value) =>
  String(value || "Hợp đồng lao động")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const convertHtmlToA4PdfWithBrowser = async ({ html = "", title = "Hợp đồng lao động" } = {}) => {
  const executablePath = resolveLocalBrowserPath();
  if (!executablePath) {
    const error = new Error("Không tìm thấy trình duyệt Chrome/Edge để tạo PDF xem trước");
    error.code = "BROWSER_PDF_UNAVAILABLE";
    throw error;
  }

  const documentHtml = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<title>${escapePdfTitle(title)}</title>
<style>
  @page { size: A4 portrait; margin: 20mm 18mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #111827;
    font-family: "Times New Roman", Times, serif;
    font-size: 13pt;
    line-height: 1.5;
  }
  p { margin: 0 0 6pt 0; }
  table { width: 100%; border-collapse: collapse; margin: 8pt 0; }
  td, th { padding: 4pt 6pt; vertical-align: top; }
  table[data-borderless="true"],
  table[data-borderless="true"] td,
  table[data-borderless="true"] th { border: none !important; }
  tr { page-break-inside: avoid; }
</style>
</head>
<body>${html || "<p></p>"}</body>
</html>`;

  return enqueueBrowserPdfTask(async () => {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const userDataDir = path.join(
        os.tmpdir(),
        `hrm-pdf-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
      );
      const browser = await puppeteer.launch({
        executablePath,
        headless: true,
        userDataDir,
        timeout: 30000,
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
          "--disable-extensions",
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-background-networking",
          "--disable-sync",
          "--mute-audio",
        ],
      });

      try {
        const page = await browser.newPage();
        await page.setContent(documentHtml, { waitUntil: "domcontentloaded", timeout: 20000 });
        const pdfBytes = await page.pdf({
          format: "A4",
          printBackground: true,
          preferCSSPageSize: true,
          timeout: 30000,
        });
        const buffer = Buffer.from(pdfBytes);
        if (!isPdfBuffer(buffer)) {
          const error = new Error("INVALID_PDF");
          error.code = "INVALID_PDF";
          throw error;
        }
        return { buffer, fileType: "pdf", source: "browser" };
      } catch (err) {
        if (
          attempt >= 2 ||
          err?.code === "BROWSER_PDF_UNAVAILABLE" ||
          err?.code === "INVALID_PDF"
        ) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 300));
      } finally {
        await browser.close().catch(() => {});
        await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  });
};
