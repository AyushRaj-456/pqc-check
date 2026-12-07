/**
 * Versioned settings read/write/validation backed by chrome.storage.local.
 * Implements docs/03-EXTENSION-SPEC.md §6.
 */

import { IS_RELEASE_BUILD } from "../shared/constants.js";
import {
  DEFAULT_SETTINGS,
  MAX_HOST_LIST_LENGTH,
  SETTINGS_VERSION,
  STORAGE_KEYS,
  VALID_SENSITIVITIES,
} from "../shared/storage-schema.js";
import { normalizeHostEntry } from "../core/hostrules.js";

const ALLOWED_KEYS = new Set(Object.keys(DEFAULT_SETTINGS));

function sanitizeHostList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = normalizeHostEntry(item);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= MAX_HOST_LIST_LENGTH) break;
    }
  }
  return out;
}

function sanitizeScannerBaseUrl(val, isRelease) {
  if (isRelease || val === null || val === undefined || val === "") {
    return null;
  }
  if (typeof val !== "string") return null;
  try {
    const parsed = new URL(val.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Migrates older or unversioned settings payloads to SETTINGS_VERSION (1).
 */
export function migrateSettings(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_SETTINGS };
  }
  const srcVersion = typeof raw.version === "number" ? raw.version : 0;
  if (srcVersion === SETTINGS_VERSION) {
    return raw;
  }
  // v0 -> v1 migration: preserve known fields, rename any legacy keys if present.
  const migrated = { ...raw };
  if (
    migrated.mutedHosts !== undefined &&
    migrated.mutedWarningHosts === undefined
  ) {
    migrated.mutedWarningHosts = migrated.mutedHosts;
  }
  migrated.version = SETTINGS_VERSION;
  return migrated;
}

export function normalizeSettings(raw, { isRelease = IS_RELEASE_BUILD } = {}) {
  const src = migrateSettings(raw);
  const sensitivity = VALID_SENSITIVITIES.includes(src.sensitivity)
    ? src.sensitivity
    : DEFAULT_SETTINGS.sensitivity;

  return {
    version: SETTINGS_VERSION,
    enabled:
      typeof src.enabled === "boolean" ? src.enabled : DEFAULT_SETTINGS.enabled,
    showBadge:
      typeof src.showBadge === "boolean"
        ? src.showBadge
        : DEFAULT_SETTINGS.showBadge,
    warnSensitive:
      typeof src.warnSensitive === "boolean"
        ? src.warnSensitive
        : DEFAULT_SETTINGS.warnSensitive,
    warnOnPasswords:
      typeof src.warnOnPasswords === "boolean"
        ? src.warnOnPasswords
        : DEFAULT_SETTINGS.warnOnPasswords,
    sensitivity,
    ignoredHosts: sanitizeHostList(src.ignoredHosts),
    mutedWarningHosts: sanitizeHostList(src.mutedWarningHosts),
    onboardingDone:
      typeof src.onboardingDone === "boolean"
        ? src.onboardingDone
        : DEFAULT_SETTINGS.onboardingDone,
    scannerBaseUrl: sanitizeScannerBaseUrl(src.scannerBaseUrl, isRelease),
  };
}

export async function getSettings(
  localStorage,
  { isRelease = IS_RELEASE_BUILD } = {}
) {
  try {
    const stored = await localStorage.get(STORAGE_KEYS.SETTINGS);
    return normalizeSettings(stored?.[STORAGE_KEYS.SETTINGS], { isRelease });
  } catch {
    return normalizeSettings(DEFAULT_SETTINGS, { isRelease });
  }
}

export async function updateSettings(
  localStorage,
  patch,
  { isRelease = IS_RELEASE_BUILD } = {}
) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new Error("Invalid settings patch");
  }
  for (const key of Object.keys(patch)) {
    if (!ALLOWED_KEYS.has(key)) {
      throw new Error(`Unknown settings key: ${key}`);
    }
  }

  const current = await getSettings(localStorage, { isRelease });
  const merged = normalizeSettings(
    { ...current, ...patch, version: SETTINGS_VERSION },
    { isRelease }
  );
  await localStorage.set({ [STORAGE_KEYS.SETTINGS]: merged });
  return merged;
}
