/**
 * Shared runtime constants for Check PQC.
 * In dev builds, localhost:8080 is used by default if present in manifest host_permissions.
 * scripts/build.mjs sets IS_RELEASE_BUILD = true and strips dev host_permissions for release.
 */

export const IS_RELEASE_BUILD = false;

export const PROD_SCANNER_BASE_URL = "https://check-pqc-scanner.onrender.com";
export const DEV_SCANNER_BASE_URL = "http://localhost:8080";

export const SCANNER_BASE_URL = IS_RELEASE_BUILD
  ? PROD_SCANNER_BASE_URL
  : DEV_SCANNER_BASE_URL;

export const MIN_CHROME_PQ_VERSION = 131;

export const SCAN_TIMEOUT_MS = 15_000;
export const RESCAN_THROTTLE_MS = 10_000;
export const CACHE_MAX_ENTRIES = 500;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/**
 * Cache TTLs by status per docs/03-EXTENSION-SPEC.md §5.
 */
export const CACHE_TTL_MS = Object.freeze({
  pq_hybrid: 24 * HOUR,
  classical: 6 * HOUR,
  no_tls: 1 * HOUR,
  unreachable: 5 * MINUTE,
  error: 5 * MINUTE,
  blocked: 1 * HOUR,
  unknown: 5 * MINUTE,
});

export const VALID_SCAN_STATUSES = Object.freeze([
  "pq_hybrid",
  "classical",
  "no_tls",
  "unreachable",
  "blocked",
  "error",
  "unknown",
]);
