import fs from "node:fs/promises";
import path from "node:path";

const PDF_MAGIC = Buffer.from("%PDF-");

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

export const stampSignatureOnPdf = async () => {
  const error = new Error(
    "PDF signing is not implemented. Add a PDF stamping dependency and implementation before enabling this flow.",
  );
  error.code = "PDF_SIGN_NOT_IMPLEMENTED";
  throw error;
};

export const resolveSafePdfPath = (rootDir, storedPath) => {
  if (!storedPath) return null;
  const absolutePath = path.isAbsolute(storedPath)
    ? path.resolve(storedPath)
    : path.resolve(process.cwd(), storedPath);
  const relativePath = path.relative(path.resolve(rootDir), absolutePath);
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) return null;
  return absolutePath;
};
