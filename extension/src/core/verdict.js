/**
 * Pure verdict mapping per docs/03-EXTENSION-SPEC.md §2 and docs/06-UX-AND-COPY.md §2.
 * Single source of truth for state, copy keys, badge text/color, icon key, and warning eligibility.
 */

export const BADGE_STYLE = Object.freeze({
  pq: { text: "PQ", color: "#15803D", iconKey: "pq", severity: "good" },
  classical: {
    text: "!",
    color: "#B45309",
    iconKey: "classical",
    severity: "warn",
  },
  no_tls: { text: "×", color: "#B91C1C", iconKey: "no_tls", severity: "danger" },
  checking: {
    text: "…",
    color: "#475569",
    iconKey: "unknown",
    severity: "neutral",
  },
  unknown: {
    text: "?",
    color: "#475569",
    iconKey: "unknown",
    severity: "neutral",
  },
  off: { text: "", color: "#64748B", iconKey: "off", severity: "off" },
});

function offReasonKeyFromClassification(reason) {
  switch (reason) {
    case "not_web":
      return "off_reason_not_web";
    case "local_or_private":
      return "off_reason_local_or_private";
    default:
      return "off_reason_ineligible";
  }
}

/**
 * Maps scan result + host classification + settings + browser readiness into a Verdict object.
 */
export function buildVerdict({
  scanResult = null,
  hostClassification = null,
  settings = null,
  browser = null,
  isChecking = false,
} = {}) {
  const browserStatus = browser?.status ?? "unknown";
  const browserMajor = browser?.major ?? null;
  const enabled = settings?.enabled !== false;
  const warnSensitive = settings?.warnSensitive !== false;

  const host =
    hostClassification?.host ||
    (typeof scanResult?.host === "string" ? scanResult.host : "");

  const ignoredHosts = Array.isArray(settings?.ignoredHosts)
    ? settings.ignoredHosts
    : [];
  const mutedHosts = Array.isArray(settings?.mutedWarningHosts)
    ? settings.mutedWarningHosts
    : [];

  const isIgnored = Boolean(host && ignoredHosts.includes(host));
  const isMuted = Boolean(host && mutedHosts.includes(host));

  const makeOff = (offReasonKey) => ({
    state: "off",
    scanStatus: null,
    host,
    titleKey: "verdict_off_title",
    bodyKey: "verdict_off_body",
    meaningKey: "meaning_does_off",
    offReasonKey,
    tooltipKey: "badge_tooltip_off",
    ...BADGE_STYLE.off,
    badgeText: BADGE_STYLE.off.text,
    badgeColor: BADGE_STYLE.off.color,
    canWarn: false,
    browserStatus,
    browserMajor,
  });

  if (!enabled) {
    return makeOff("off_reason_disabled");
  }
  if (hostClassification && !hostClassification.eligible) {
    return makeOff(offReasonKeyFromClassification(hostClassification.reason));
  }
  if (isIgnored) {
    return makeOff("off_reason_ignored");
  }

  if (isChecking) {
    return {
      state: "checking",
      scanStatus: "checking",
      host,
      titleKey: "verdict_checking_title",
      bodyKey: "verdict_checking_body",
      meaningKey: "meaning_does_unknown",
      offReasonKey: null,
      tooltipKey: "badge_tooltip_checking",
      ...BADGE_STYLE.checking,
      badgeText: BADGE_STYLE.checking.text,
      badgeColor: BADGE_STYLE.checking.color,
      canWarn: false,
      browserStatus,
      browserMajor,
    };
  }

  const status = scanResult?.status ?? "unknown";
  switch (status) {
    case "pq_hybrid":
      return {
        state: "pq",
        scanStatus: "pq_hybrid",
        host,
        titleKey: "verdict_pq_title",
        bodyKey: "verdict_pq_body",
        meaningKey: "meaning_does_pq",
        offReasonKey: null,
        tooltipKey: "badge_tooltip_pq",
        ...BADGE_STYLE.pq,
        badgeText: BADGE_STYLE.pq.text,
        badgeColor: BADGE_STYLE.pq.color,
        canWarn: false,
        browserStatus,
        browserMajor,
      };
    case "classical":
      return {
        state: "classical",
        scanStatus: "classical",
        host,
        titleKey: "verdict_classical_title",
        bodyKey: "verdict_classical_body",
        meaningKey: "meaning_does_classical",
        offReasonKey: null,
        tooltipKey: "badge_tooltip_classical",
        ...BADGE_STYLE.classical,
        badgeText: BADGE_STYLE.classical.text,
        badgeColor: BADGE_STYLE.classical.color,
        canWarn: warnSensitive && !isMuted,
        browserStatus,
        browserMajor,
      };
    case "no_tls":
      return {
        state: "no_tls",
        scanStatus: "no_tls",
        host,
        titleKey: "verdict_no_tls_title",
        bodyKey: "verdict_no_tls_body",
        meaningKey: "meaning_does_no_tls",
        offReasonKey: null,
        tooltipKey: "badge_tooltip_no_tls",
        ...BADGE_STYLE.no_tls,
        badgeText: BADGE_STYLE.no_tls.text,
        badgeColor: BADGE_STYLE.no_tls.color,
        canWarn: warnSensitive && !isMuted,
        browserStatus,
        browserMajor,
      };
    case "unreachable":
    case "blocked":
    case "error":
    case "unknown":
    default:
      return {
        state: "unknown",
        scanStatus: status,
        host,
        titleKey: "verdict_unknown_title",
        bodyKey: "verdict_unknown_body",
        meaningKey: "meaning_does_unknown",
        offReasonKey: null,
        tooltipKey: "badge_tooltip_unknown",
        ...BADGE_STYLE.unknown,
        badgeText: BADGE_STYLE.unknown.text,
        badgeColor: BADGE_STYLE.unknown.color,
        canWarn: false,
        browserStatus,
        browserMajor,
      };
  }
}
