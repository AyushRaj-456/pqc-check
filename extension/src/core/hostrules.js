/**
 * Pure hostname eligibility and normalization rules per docs/03-EXTENSION-SPEC.md §2
 * and docs/04-SCANNER-SPEC.md §4.
 */

const BLOCKED_SUFFIXES = [
  "localhost",
  "local",
  "lan",
  "internal",
  "home.arpa",
  "corp",
  "intranet",
  "test",
  "invalid",
  "example",
  "onion",
];

function isValidIPv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    if (n < 0 || n > 255) return false;
  }
  return true;
}

function isNumericOrHexLabel(lbl) {
  if (!lbl) return false;
  if (/^0x[0-9a-f]+$/i.test(lbl)) return true;
  return /^\d+$/.test(lbl);
}

function isNonStandardIPLiteral(labels) {
  if (labels.length === 0 || labels.length > 4) return false;
  return labels.every((lbl) => isNumericOrHexLabel(lbl));
}

function isValidDnsLabel(lbl) {
  if (lbl.length < 1 || lbl.length > 63) return false;
  if (lbl.startsWith("-") || lbl.endsWith("-")) return false;
  return /^[a-z0-9-]+$/.test(lbl);
}

function normalizeScheme(rawScheme) {
  if (typeof rawScheme !== "string") return "";
  return rawScheme.trim().toLowerCase().replace(/:+$/, "");
}

/**
 * Classifies a URL string or { host, scheme, port? } descriptor.
 * Returns { eligible: boolean, reason: string | null, host: string, scheme: string }.
 */
export function classifyHost(input) {
  let rawHost = "";
  let rawScheme = "";
  let rawPort = "";

  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) {
      return { eligible: false, reason: "ineligible", host: "", scheme: "" };
    }
    try {
      const parsed = new URL(trimmed);
      rawScheme = parsed.protocol;
      rawHost = parsed.hostname;
      rawPort = parsed.port;
      if (parsed.username || parsed.password) {
        return {
          eligible: false,
          reason: "ineligible",
          host: "",
          scheme: normalizeScheme(rawScheme),
        };
      }
    } catch {
      return { eligible: false, reason: "ineligible", host: "", scheme: "" };
    }
  } else if (input && typeof input === "object") {
    rawHost = typeof input.host === "string" ? input.host : "";
    rawScheme = typeof input.scheme === "string" ? input.scheme : "";
    rawPort = typeof input.port === "string" ? input.port : "";
  } else {
    return { eligible: false, reason: "ineligible", host: "", scheme: "" };
  }

  const scheme = normalizeScheme(rawScheme);
  if (scheme !== "https" && scheme !== "http") {
    return { eligible: false, reason: "not_web", host: "", scheme };
  }

  let candidate = rawHost.trim();
  if (!candidate || /[\s/?#@\\]/.test(candidate)) {
    return { eligible: false, reason: "ineligible", host: "", scheme };
  }

  // Reject bracketed or bare IPv6 literals.
  if (candidate.includes(":")) {
    const bracketed = candidate.startsWith("[") && candidate.includes("]");
    if (bracketed || candidate.indexOf(":") !== candidate.lastIndexOf(":")) {
      return { eligible: false, reason: "local_or_private", host: "", scheme };
    }
    // Single colon: host:port form
    const colonIdx = candidate.indexOf(":");
    const maybePort = candidate.slice(colonIdx + 1);
    candidate = candidate.slice(0, colonIdx);
    if (!/^\d+$/.test(maybePort)) {
      return { eligible: false, reason: "ineligible", host: "", scheme };
    }
    rawPort = rawPort || maybePort;
  }

  // Scanner connects to port 443 only; non-default ports are ineligible.
  if (rawPort) {
    const isDefaultPort =
      (scheme === "https" && rawPort === "443") ||
      (scheme === "http" && rawPort === "80");
    if (!isDefaultPort) {
      return { eligible: false, reason: "ineligible", host: "", scheme };
    }
  }

  // Normalize Unicode IDN to ASCII punycode via URL when possible.
  let normalized = candidate.toLowerCase();
  if (/[^\x20-\x7e]/.test(normalized)) {
    try {
      normalized = new URL(`${scheme}://${normalized}`).hostname.toLowerCase();
    } catch {
      return { eligible: false, reason: "ineligible", host: "", scheme };
    }
  }

  // Strip at most one trailing dot (FQDN form).
  if (normalized.endsWith(".")) {
    normalized = normalized.slice(0, -1);
  }
  if (!normalized || normalized.endsWith(".") || normalized.length > 253) {
    return { eligible: false, reason: "ineligible", host: "", scheme };
  }

  if (isValidIPv4(normalized)) {
    return { eligible: false, reason: "local_or_private", host: "", scheme };
  }

  const labels = normalized.split(".");
  if (labels.some((lbl) => !isValidDnsLabel(lbl))) {
    return { eligible: false, reason: "ineligible", host: "", scheme };
  }

  const tld = labels[labels.length - 1];
  if (isNonStandardIPLiteral(labels) || isNumericOrHexLabel(tld)) {
    return { eligible: false, reason: "local_or_private", host: "", scheme };
  }

  if (labels.length === 1) {
    return { eligible: false, reason: "local_or_private", host: "", scheme };
  }

  for (const suffix of BLOCKED_SUFFIXES) {
    if (normalized === suffix || normalized.endsWith(`.${suffix}`)) {
      return { eligible: false, reason: "local_or_private", host: "", scheme };
    }
  }

  return { eligible: true, reason: null, host: normalized, scheme };
}

/**
 * Normalizes a host entry for ignore/mute lists (returns null if unusable).
 */
export function normalizeHostEntry(rawHost) {
  if (typeof rawHost !== "string") return null;
  const trimmed = rawHost.trim();
  if (!trimmed) return null;
  const res = classifyHost({ host: trimmed, scheme: "https:" });
  return res.eligible ? res.host : null;
}
