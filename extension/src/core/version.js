/**
 * Pure browser readiness check (F6) per docs/03-EXTENSION-SPEC.md §8.
 * Chrome 131 switched default TLS hybrid PQ key exchange to X25519MLKEM768 (0x11EC).
 */

import { MIN_CHROME_PQ_VERSION } from "../shared/constants.js";

const FORK_MARKERS = [
  "Edg/",
  "EdgA/",
  "EdgiOS/",
  "OPR/",
  "Opera/",
  "Vivaldi/",
  "SamsungBrowser/",
  "YaBrowser/",
  "Whale/",
  "UCBrowser/",
  "CriOS/",
  "Firefox/",
];

/**
 * Extracts the major version of desktop/Android Chrome from a User-Agent string.
 * Returns null for non-Chrome browsers, iOS Chrome (WebKit), and Chromium forks.
 */
export function parseChromeMajor(userAgent) {
  if (typeof userAgent !== "string" || !userAgent) return null;
  for (const marker of FORK_MARKERS) {
    if (userAgent.includes(marker)) return null;
  }
  const match = userAgent.match(/(?:Chrome|HeadlessChrome)\/(\d+)\./);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  return Number.isFinite(major) && major > 0 ? major : null;
}

/**
 * Returns browser readiness for offering X25519MLKEM768 by default:
 * { status: "ready" | "outdated" | "unknown", major: number | null }.
 */
export function browserReadiness(userAgentOrMajor) {
  let major = null;
  if (typeof userAgentOrMajor === "number") {
    major =
      Number.isInteger(userAgentOrMajor) && userAgentOrMajor > 0
        ? userAgentOrMajor
        : null;
  } else if (typeof userAgentOrMajor === "string") {
    major = parseChromeMajor(userAgentOrMajor);
  }

  if (major === null) {
    return { status: "unknown", major: null };
  }
  if (major >= MIN_CHROME_PQ_VERSION) {
    return { status: "ready", major };
  }
  return { status: "outdated", major };
}
