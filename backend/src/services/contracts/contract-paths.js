import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const CONTRACTS_SERVICE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_ROOT = path.resolve(CONTRACTS_SERVICE_DIR, "../../../");
export const UPLOADS_ROOT = path.resolve(BACKEND_ROOT, "uploads");
export const LEGACY_UPLOADS_ROOT = path.resolve(BACKEND_ROOT, "..", "uploads");
export const CONTRACT_FILE_ROOT = path.resolve(UPLOADS_ROOT, "contracts");
export const CONTRACT_OFFICIAL_ROOT = path.resolve(UPLOADS_ROOT, "officials");
export const CONTRACT_SIGN_PREVIEW_ROOT = path.resolve(UPLOADS_ROOT, "sign-previews");
export const CONTRACT_TEMPLATE_ROOT = path.resolve(UPLOADS_ROOT, "templates");
export const CONTRACT_BUILTIN_TEMPLATE_ROOT = path.resolve(
  BACKEND_ROOT,
  "src",
  "templates",
  "contracts",
);
export const CONTRACT_DRAFT_ROOT = path.resolve(UPLOADS_ROOT, "drafts");

export const resolvePathWithinRoot = (rootDir, storedPath) => {
  if (!storedPath) return null;
  const absolutePath = path.isAbsolute(storedPath)
    ? path.resolve(storedPath)
    : path.resolve(BACKEND_ROOT, storedPath);
  const relativePath = path.relative(path.resolve(rootDir), absolutePath);
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) return null;
  return absolutePath;
};

export const resolveExistingPathWithinRoots = (primaryRoot, storedPath) => {
  if (!storedPath) return null;
  const raw = String(storedPath).trim();
  const normalizedCandidates = [raw];
  const strippedLeadingSlash = raw.replace(/^[/\\]+/, "");
  if (strippedLeadingSlash !== raw) normalizedCandidates.push(strippedLeadingSlash);
  const strippedBackendPrefix = strippedLeadingSlash.replace(/^backend[/\\]+/i, "");
  if (strippedBackendPrefix !== strippedLeadingSlash) {
    normalizedCandidates.push(strippedBackendPrefix);
  }

  const legacyRoot = path.resolve(
    LEGACY_UPLOADS_ROOT,
    path.relative(UPLOADS_ROOT, primaryRoot),
  );

  let firstPrimary = null;
  for (const candidate of normalizedCandidates) {
    const primary = resolvePathWithinRoot(primaryRoot, candidate);
    if (primary) {
      if (!firstPrimary) firstPrimary = primary;
      if (fs.existsSync(primary)) return primary;
    }
    const legacy = resolvePathWithinRoot(legacyRoot, candidate);
    if (legacy && fs.existsSync(legacy)) return legacy;
  }

  return firstPrimary;
};

export const toStoredRelativePath = (absolutePath) =>
  path.relative(BACKEND_ROOT, absolutePath).split(path.sep).join("/");
