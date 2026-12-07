/**
 * Zero-dependency build script for Check PQC Chrome extension.
 * Copies extension/ -> dist/ (excluding tests/ and README.md),
 * strips dev-only host_permissions, flips IS_RELEASE_BUILD = true,
 * validates manifest allow-list, and runs scripts/check-privacy.mjs in release mode.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkExtensionDir } from "./check-privacy.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(ROOT, "extension");
const DIST_DIR = path.join(ROOT, "dist");

const SKIP_TOP_LEVEL = new Set(["tests", "README.md"]);

function copyDir(src, dst, isRoot = false) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (isRoot && SKIP_TOP_LEVEL.has(entry.name)) {
      continue;
    }
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, dstPath, false);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function normalizeScannerOrigin(raw) {
  if (!raw || typeof raw !== "string" || !raw.trim()) return null;
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error(`Invalid SCANNER_HOST URL: "${raw}"`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`SCANNER_HOST must use https:// (got "${parsed.protocol}")`);
  }
  if (parsed.hostname === "localhost" || parsed.hostname.endsWith(".localhost")) {
    throw new Error(`SCANNER_HOST cannot point to localhost ("${parsed.hostname}")`);
  }
  return parsed.origin;
}

export function buildRelease({
  srcDir = SRC_DIR,
  distDir = DIST_DIR,
  scannerHost = process.env.SCANNER_HOST || "",
} = {}) {
  fs.rmSync(distDir, { recursive: true, force: true });
  copyDir(srcDir, distDir, true);

  const overrideOrigin = normalizeScannerOrigin(scannerHost);

  // Strip dev-only localhost host_permission from dist/manifest.json.
  const manifestPath = path.join(distDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (overrideOrigin) {
    manifest.host_permissions = [`${overrideOrigin}/*`];
  } else {
    manifest.host_permissions = (manifest.host_permissions || []).filter(
      (perm) => !perm.includes("localhost") && !perm.startsWith("http://")
    );
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  // Flip IS_RELEASE_BUILD to true (and inject SCANNER_HOST if set) in dist/src/shared/constants.js.
  const constantsPath = path.join(distDir, "src", "shared", "constants.js");
  const constantsSrc = fs.readFileSync(constantsPath, "utf8");
  let updatedConstants = constantsSrc.replace(
    "export const IS_RELEASE_BUILD = false;",
    "export const IS_RELEASE_BUILD = true;"
  );
  if (updatedConstants === constantsSrc) {
    throw new Error("Could not locate IS_RELEASE_BUILD flag in shared/constants.js");
  }
  if (overrideOrigin) {
    const nextWithHost = updatedConstants.replace(
      /export const PROD_SCANNER_BASE_URL = "[^"]+";/,
      `export const PROD_SCANNER_BASE_URL = ${JSON.stringify(overrideOrigin)};`
    );
    if (nextWithHost === updatedConstants) {
      throw new Error("Could not locate PROD_SCANNER_BASE_URL in shared/constants.js");
    }
    updatedConstants = nextWithHost;
  }
  fs.writeFileSync(constantsPath, updatedConstants, "utf8");

  const violations = checkExtensionDir(distDir, { release: true });
  if (violations.length > 0) {
    throw new Error(`Release privacy/manifest validation failed:\n${violations.join("\n")}`);
  }
  return { distDir, hostPermissions: manifest.host_permissions };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = buildRelease();
  console.log(
    `Built release extension at ${path.relative(ROOT, result.distDir)} (host_permissions: ${result.hostPermissions.join(", ")})`
  );
}
