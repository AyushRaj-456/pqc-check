/**
 * Pure TLS connection classification, eTLD+1 party heuristic, and per-origin
 * aggregation for Deep Analysis (docs/08-DEEP-ANALYSIS-SPEC.md §§4-6).
 * Never retains full URLs, paths, or query strings.
 */

const SPECIAL_SCHEMES = new Set([
  "data",
  "blob",
  "chrome-extension",
  "chrome",
  "devtools",
  "about",
  "javascript",
  "view-source",
]);

const NO_TLS_SCHEMES = new Set(["http", "ws"]);

// Common two-label public suffixes for lightweight eTLD+1 party labelling.
// Limits are documented in the Deep Analysis UI and docs/DECISIONS.md (ADR-018).
const TWO_PART_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk",
  "co.in", "gov.in", "nic.in", "ac.in", "edu.in", "org.in", "net.in", "firm.in", "gen.in", "ind.in",
  "com.au", "net.au", "org.au", "edu.au", "gov.au",
  "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp",
  "com.br", "org.br", "gov.br",
  "com.sg", "org.sg", "gov.sg",
  "com.cn", "net.cn", "org.cn", "gov.cn",
  "co.nz", "org.nz", "govt.nz",
  "co.za", "org.za", "gov.za",
  "com.mx", "com.tr", "co.kr", "or.kr",
]);

/**
 * Reduces any URL string immediately to its origin (scheme://host[:port]) or
 * scheme marker (e.g. "data:", "blob:") with path/query/fragment stripped.
 */
export function extractOrigin(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { origin: "", scheme: "", host: "", isSpecial: false };
  }
  try {
    const parsed = new URL(rawUrl);
    const scheme = parsed.protocol.replace(/:+$/, "").toLowerCase();
    if (SPECIAL_SCHEMES.has(scheme)) {
      if (scheme === "chrome-extension" && parsed.origin && parsed.origin !== "null") {
        return { origin: parsed.origin, scheme, host: parsed.hostname.toLowerCase(), isSpecial: true };
      }
      return { origin: `${scheme}:`, scheme, host: "", isSpecial: true };
    }
    const origin = parsed.origin && parsed.origin !== "null"
      ? parsed.origin
      : `${scheme}://${parsed.host}`;
    return {
      origin,
      scheme,
      host: parsed.hostname.toLowerCase(),
      isSpecial: false,
    };
  } catch {
    return { origin: "", scheme: "", host: "", isSpecial: false };
  }
}

/**
 * Classifies a request using CDP Network securityDetails and cache/scheme metadata.
 * Matches "MLKEM" / "ML-KEM" case-insensitively rather than hard-coding X25519MLKEM768.
 */
export function classifyNegotiatedConnection({
  url = "",
  securityDetails = null,
  fromDiskCache = false,
  fromMemoryCache = false,
} = {}) {
  const { scheme, isSpecial } = extractOrigin(url);

  if (isSpecial) {
    return { status: "n/a", variant: "special_scheme" };
  }
  if (NO_TLS_SCHEMES.has(scheme)) {
    return { status: "no_tls", variant: null };
  }
  if (!securityDetails && (fromDiskCache || fromMemoryCache)) {
    return { status: "n/a", variant: "cached" };
  }
  if (!securityDetails || typeof securityDetails !== "object") {
    return { status: "unknown", variant: null };
  }

  const group =
    typeof securityDetails.keyExchangeGroup === "string"
      ? securityDetails.keyExchangeGroup.trim()
      : "";
  const keyEx =
    typeof securityDetails.keyExchange === "string"
      ? securityDetails.keyExchange.trim()
      : "";
  const protocol =
    typeof securityDetails.protocol === "string"
      ? securityDetails.protocol.trim()
      : "";

  if (/ml-?kem/i.test(group)) {
    const isHybrid = /x25519|x448|secp|p-?256|p-?384|p-?521|ecdhe|ffdhe|rsa|\+/i.test(
      group
    );
    return { status: "pq", variant: isHybrid ? "hybrid" : "pure" };
  }

  if (
    group.length > 0 ||
    (protocol.length > 0 && (keyEx.length > 0 || Boolean(securityDetails.cipher)))
  ) {
    return { status: "classical", variant: null };
  }

  return { status: "unknown", variant: null };
}

function isIPAddress(host) {
  if (!host) return false;
  if (host.includes(":") || host.startsWith("[")) return true;
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

/**
 * Heuristic registrable domain (eTLD+1) extraction.
 */
export function registrableDomain(rawHost) {
  if (typeof rawHost !== "string" || !rawHost.trim()) return "";
  const host = rawHost.trim().toLowerCase().replace(/\.+$/, "");
  if (isIPAddress(host) || !host.includes(".")) return host;

  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");

  const lastTwo = `${labels[labels.length - 2]}.${labels[labels.length - 1]}`;
  if (TWO_PART_SUFFIXES.has(lastTwo) && labels.length >= 3) {
    return labels.slice(-3).join(".");
  }
  return lastTwo;
}

export function classifyParty(originHost, pageHost) {
  if (!originHost || !pageHost) return "third";
  return registrableDomain(originHost) === registrableDomain(pageHost)
    ? "first"
    : "third";
}

export function resolveOriginStatus(statusCounts) {
  const nonNa = ["pq", "classical", "no_tls", "unknown"].filter(
    (s) => (statusCounts[s] || 0) > 0
  );
  if (nonNa.length === 0) {
    return (statusCounts["n/a"] || 0) > 0 ? "n/a" : "unknown";
  }
  if (nonNa.length === 1) return nonNa[0];
  return "mixed";
}

/**
 * Computes summary counters and normalized origin rows from an aggregate map.
 */
export function summarizeCapture(aggregatesMap, pageOrigin = "") {
  const pageHost = extractOrigin(pageOrigin).host;
  const origins = [];

  let totalRequests = 0;
  let pqReqs = 0;
  let classicalReqs = 0;
  let noTlsReqs = 0;
  let unknownReqs = 0;
  let naReqs = 0;
  let totalBytes = 0;
  let pqBytes = 0;

  let pqOrigins = 0;
  let classicalOrigins = 0;
  let noTlsOrigins = 0;

  for (const raw of Object.values(aggregatesMap || {})) {
    if (!raw || !raw.origin) continue;
    const counts = raw.statusCounts || {};
    const status = resolveOriginStatus(counts);
    const reqCount =
      (counts.pq || 0) +
      (counts.classical || 0) +
      (counts.no_tls || 0) +
      (counts.unknown || 0);
    const naCount = counts["n/a"] || 0;
    const bytes = Number(raw.bytes) || 0;

    totalRequests += reqCount;
    pqReqs += counts.pq || 0;
    classicalReqs += counts.classical || 0;
    noTlsReqs += counts.no_tls || 0;
    unknownReqs += counts.unknown || 0;
    naReqs += naCount;
    totalBytes += bytes;
    pqBytes += Number(raw.pqBytes) || 0;

    if (status === "pq") pqOrigins++;
    else if (status === "classical" || (status === "mixed" && (counts.classical || 0) > 0)) {
      classicalOrigins++;
    } else if (status === "no_tls") noTlsOrigins++;

    const host = raw.host || extractOrigin(raw.origin).host;
    origins.push({
      origin: raw.origin,
      host,
      party: classifyParty(host, pageHost),
      requests: reqCount + naCount,
      tlsRequests: reqCount,
      naRequests: naCount,
      bytes,
      tls: Array.isArray(raw.tls) ? [...raw.tls].sort() : [],
      groups: Array.isArray(raw.groups) ? [...raw.groups].sort() : [],
      status,
      statusCounts: { ...counts },
    });
  }

  const summary = {
    origins: origins.length,
    requests: totalRequests,
    pq: pqReqs,
    classical: classicalReqs,
    noTls: noTlsReqs,
    unknown: unknownReqs,
    na: naReqs,
    bytes: totalBytes,
    pqRequestPct: totalRequests > 0 ? Math.round((pqReqs / totalRequests) * 100) : 0,
    pqBytesPct: totalBytes > 0 ? Math.round((pqBytes / totalBytes) * 100) : 0,
    pqOrigins,
    classicalOrigins,
    noTlsOrigins,
  };

  return { summary, origins };
}

function isClassicalOffender(row) {
  return (
    row.status === "classical" ||
    (row.status === "mixed" && (row.statusCounts?.classical || 0) > 0)
  );
}

/**
 * Filters and sorts aggregated origin rows.
 * Default ranking puts classical origins first, ordered by bytes descending.
 */
export function sortAndFilterOrigins(
  origins,
  {
    sortBy = "default",
    sortDir = "desc",
    thirdPartyOnly = false,
    classicalOnly = false,
    search = "",
  } = {}
) {
  const q = typeof search === "string" ? search.trim().toLowerCase() : "";
  const filtered = origins.filter((row) => {
    if (thirdPartyOnly && row.party !== "third") return false;
    if (classicalOnly && !isClassicalOffender(row)) return false;
    if (q && !row.origin.toLowerCase().includes(q)) return false;
    return true;
  });

  const dir = sortDir === "asc" ? 1 : -1;
  return [...filtered].sort((a, b) => {
    if (sortBy === "default") {
      const aOff = isClassicalOffender(a) ? 1 : 0;
      const bOff = isClassicalOffender(b) ? 1 : 0;
      if (aOff !== bOff) return bOff - aOff;
      if (a.bytes !== b.bytes) return b.bytes - a.bytes;
      return b.requests - a.requests;
    }
    switch (sortBy) {
      case "origin":
        return a.origin.localeCompare(b.origin) * dir;
      case "party":
        return a.party.localeCompare(b.party) * dir;
      case "requests":
        return (a.requests - b.requests) * dir;
      case "bytes":
        return (a.bytes - b.bytes) * dir;
      case "tls":
        return a.tls.join(",").localeCompare(b.tls.join(",")) * dir;
      case "groups":
        return a.groups.join(",").localeCompare(b.groups.join(",")) * dir;
      case "status":
        return a.status.localeCompare(b.status) * dir;
      default:
        return (a.bytes - b.bytes) * dir;
    }
  });
}
