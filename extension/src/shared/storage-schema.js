/**
 * Storage keys and versioned settings defaults per docs/03-EXTENSION-SPEC.md §6.
 */

export const STORAGE_KEYS = Object.freeze({
  SETTINGS: "settings",
  SCAN_CACHE: "scanCache",
  RESCAN_TIMESTAMPS: "rescanTimestamps",
  WEEKLY_COUNTERS: "weeklyCounters",
  DEEP_ANALYSIS: "deepAnalysisState",
});

export const TAB_SESSION_PREFIX = "tab:";

export const SETTINGS_VERSION = 1;

export const DEFAULT_SETTINGS = Object.freeze({
  version: SETTINGS_VERSION,
  enabled: true,
  showBadge: true,
  warnSensitive: true,
  warnOnPasswords: false,
  sensitivity: "balanced",
  ignoredHosts: [],
  mutedWarningHosts: [],
  onboardingDone: false,
  scannerBaseUrl: null,
});

export const VALID_SENSITIVITIES = Object.freeze(["strict", "balanced", "relaxed"]);
export const MAX_HOST_LIST_LENGTH = 1000;
