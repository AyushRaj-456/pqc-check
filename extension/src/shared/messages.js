/**
 * Message types and sender/payload validators per docs/03-EXTENSION-SPEC.md §3.
 */

export const MSG = Object.freeze({
  PAGE_HOST: "PAGE_HOST",
  QUERY_PAGE_HOST: "QUERY_PAGE_HOST",
  GET_STATUS: "GET_STATUS",
  RESCAN: "RESCAN",
  DISMISS_BANNER: "DISMISS_BANNER",
  SETTINGS_CHANGED: "SETTINGS_CHANGED",
  SET_HOST_IGNORED: "SET_HOST_IGNORED",
  CLEAR_CACHE: "CLEAR_CACHE",
  CLEAR_COUNTERS: "CLEAR_COUNTERS",
  GET_DATA_SUMMARY: "GET_DATA_SUMMARY",
  DEEP_START: "DEEP_START",
  DEEP_STOP: "DEEP_STOP",
  DEEP_GET: "DEEP_GET",
  DEEP_CLEAR: "DEEP_CLEAR",
  DEEP_RELOAD: "DEEP_RELOAD",
  DEEP_SET_OPTIONS: "DEEP_SET_OPTIONS",
});

/**
 * Verifies a runtime message came from this extension (never external pages).
 */
export function isTrustedSender(sender, runtimeId, { requireTab = false } = {}) {
  if (!sender || typeof sender !== "object") return false;
  if (runtimeId && sender.id !== runtimeId) return false;
  if (requireTab && (!sender.tab || typeof sender.tab.id !== "number" || sender.tab.id < 0)) {
    return false;
  }
  return true;
}

export function isValidPageHostPayload(msg) {
  return (
    msg &&
    typeof msg === "object" &&
    msg.type === MSG.PAGE_HOST &&
    typeof msg.host === "string" &&
    msg.host.length <= 512 &&
    typeof msg.scheme === "string" &&
    msg.scheme.length <= 32
  );
}

export function isValidTabActionPayload(msg, expectedType) {
  if (!msg || typeof msg !== "object" || msg.type !== expectedType) return false;
  if (msg.tabId !== undefined && (!Number.isInteger(msg.tabId) || msg.tabId < 0)) {
    return false;
  }
  return true;
}

export function isValidDismissBannerPayload(msg) {
  return (
    msg &&
    typeof msg === "object" &&
    msg.type === MSG.DISMISS_BANNER &&
    typeof msg.host === "string" &&
    msg.host.length <= 512 &&
    (msg.scope === "page" || msg.scope === "site")
  );
}

export function isValidSetHostIgnoredPayload(msg) {
  return (
    msg &&
    typeof msg === "object" &&
    msg.type === MSG.SET_HOST_IGNORED &&
    typeof msg.host === "string" &&
    msg.host.length <= 512 &&
    typeof msg.ignored === "boolean"
  );
}
