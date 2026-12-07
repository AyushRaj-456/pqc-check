/**
 * Scanner HTTP client.
 * Privacy invariant: the ONLY outbound call is GET <scanner>/v1/scan?host=<hostname>.
 * Enforces timeout, one retry on transient failure, strict schema validation,
 * and ignores base URL overrides in release builds.
 */

import {
  IS_RELEASE_BUILD,
  PROD_SCANNER_BASE_URL,
  SCANNER_BASE_URL,
  SCAN_TIMEOUT_MS,
  VALID_SCAN_STATUSES,
} from "../shared/constants.js";

const VALID_TLS_VERSIONS = new Set(["TLS1.3", "TLS1.2"]);

function resolveBaseUrl(defaultBaseUrl, overrideBaseUrl, isRelease) {
  if (isRelease) {
    return PROD_SCANNER_BASE_URL;
  }
  if (typeof overrideBaseUrl === "string" && overrideBaseUrl.trim()) {
    try {
      const parsed = new URL(overrideBaseUrl.trim());
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {
      // Fall back to default
    }
  }
  return defaultBaseUrl || SCANNER_BASE_URL;
}

function buildScanUrl(baseUrl, host) {
  const url = new URL("/v1/scan", baseUrl);
  url.search = "";
  url.searchParams.set("host", host);
  // Enforce invariant: only "host" query parameter may ever be sent.
  const keys = Array.from(url.searchParams.keys());
  if (keys.length !== 1 || keys[0] !== "host") {
    throw new Error("Invalid scanner query parameters");
  }
  return url.toString();
}

function sanitizeCertificate(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  if (
    typeof raw.keyType !== "string" ||
    typeof raw.sigAlg !== "string" ||
    typeof raw.notAfter !== "string"
  ) {
    return null;
  }
  return {
    keyType: raw.keyType.slice(0, 32),
    sigAlg: raw.sigAlg.slice(0, 64),
    notAfter: raw.notAfter.slice(0, 40),
  };
}

export function validateScannerResponse(raw, expectedHost, nowIso) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      host: expectedHost,
      status: "error",
      tlsVersion: null,
      kexGroup: null,
      pq: null,
      certificate: null,
      checkedAt: nowIso,
      source: "scanner",
    };
  }

  const status = VALID_SCAN_STATUSES.includes(raw.status) ? raw.status : "error";
  if (status === "error" && !VALID_SCAN_STATUSES.includes(raw.status)) {
    return {
      host: expectedHost,
      status: "error",
      tlsVersion: null,
      kexGroup: null,
      pq: null,
      certificate: null,
      checkedAt: nowIso,
      source: "scanner",
    };
  }

  const tlsVersion =
    typeof raw.tlsVersion === "string" && VALID_TLS_VERSIONS.has(raw.tlsVersion)
      ? raw.tlsVersion
      : null;

  const kexGroup =
    typeof raw.kexGroup === "string" && raw.kexGroup.length <= 64
      ? raw.kexGroup
      : null;

  const pq = typeof raw.pq === "boolean" ? raw.pq : null;

  const checkedAt =
    typeof raw.checkedAt === "string" &&
    !Number.isNaN(Date.parse(raw.checkedAt))
      ? raw.checkedAt
      : nowIso;

  return {
    host: expectedHost,
    status,
    tlsVersion,
    kexGroup,
    pq,
    certificate: sanitizeCertificate(raw.certificate),
    checkedAt,
    source: "scanner",
  };
}

export function createScanClient({
  fetchImpl = (...args) => fetch(...args),
  baseUrl = SCANNER_BASE_URL,
  isRelease = IS_RELEASE_BUILD,
  timeoutMs = SCAN_TIMEOUT_MS,
  clock = () => Date.now(),
} = {}) {
  async function attemptFetch(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(url, {
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      });
      return resp;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async scan(host, { overrideBaseUrl = null } = {}) {
      const nowIso = new Date(clock()).toISOString();
      const effectiveBase = resolveBaseUrl(baseUrl, overrideBaseUrl, isRelease);
      const url = buildScanUrl(effectiveBase, host);

      let lastFailureStatus = "unreachable";

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const resp = await attemptFetch(url);
          if (resp.status === 400) {
            return {
              host,
              status: "blocked",
              tlsVersion: null,
              kexGroup: null,
              pq: null,
              certificate: null,
              checkedAt: nowIso,
              source: "scanner",
            };
          }
          if (resp.status >= 500 || resp.status === 429) {
            lastFailureStatus = "error";
            if (attempt === 0 && resp.status >= 500) {
              continue; // Retry once on 5xx
            }
            return {
              host,
              status: lastFailureStatus,
              tlsVersion: null,
              kexGroup: null,
              pq: null,
              certificate: null,
              checkedAt: nowIso,
              source: "scanner",
            };
          }
          if (!resp.ok) {
            return {
              host,
              status: "error",
              tlsVersion: null,
              kexGroup: null,
              pq: null,
              certificate: null,
              checkedAt: nowIso,
              source: "scanner",
            };
          }

          const json = await resp.json();
          return validateScannerResponse(json, host, nowIso);
        } catch (err) {
          // SyntaxError from resp.json() means malformed JSON -> do not retry as network error.
          if (err && err.name === "SyntaxError") {
            return {
              host,
              status: "error",
              tlsVersion: null,
              kexGroup: null,
              pq: null,
              certificate: null,
              checkedAt: nowIso,
              source: "scanner",
            };
          }
          lastFailureStatus = "unreachable";
          if (attempt === 0) {
            continue; // One retry on network/timeout failure
          }
        }
      }

      return {
        host,
        status: lastFailureStatus,
        tlsVersion: null,
        kexGroup: null,
        pq: null,
        certificate: null,
        checkedAt: nowIso,
        source: "scanner",
      };
    },
  };
}
