/**
 * Zero-dependency privacy, security, and forbidden-claims static checker.
 * Implements docs/07-SECURITY-AND-PRIVACY.md §4 and docs/13-GLOSSARY-AND-CLAIMS.md.
 *
 * Usage:
 *   node scripts/check-privacy.mjs [--dir extension|dist] [--release]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DEFAULT_ALLOWLIST_PATH = path.join(__dirname, "privacy-allowlist.json");

function loadAllowlist(allowlistPath = DEFAULT_ALLOWLIST_PATH) {
  if (!fs.existsSync(allowlistPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(allowlistPath, "utf8"));
    return Array.isArray(parsed?.exceptions) ? parsed.exceptions : [];
  } catch {
    return [];
  }
}

function isRuleAllowlisted(rel, ruleName, code, allowlist) {
  const entry = allowlist.find((e) => e.file === rel && e.rule === ruleName);
  if (!entry) return false;
  if (entry.requiredCodePattern) {
    const reqRe = new RegExp(entry.requiredCodePattern);
    if (!reqRe.test(code)) return false;
  }
  return true;
}

const CONTENT_FORBIDDEN = [
  { name: ".value access", re: /\.value\b/ },
  { name: ".files access", re: /\.files\b/ },
  { name: "FormData usage", re: /\bFormData\b/ },
  { name: "valueAsNumber access", re: /\bvalueAsNumber\b/ },
  {
    name: "input/key/paste/change listener",
    re: /addEventListener\(\s*['"](?:input|keydown|keyup|keypress|paste|change)['"]/,
  },
  { name: "fetch call", re: /\bfetch\s*\(/ },
  { name: "XMLHttpRequest", re: /\bXMLHttpRequest\b/ },
  { name: "sendBeacon", re: /\bsendBeacon\b/ },
  { name: "WebSocket", re: /\bWebSocket\b/ },
  { name: "eval()", re: /\beval\s*\(/ },
  { name: "new Function", re: /\bnew\s+Function\b/ },
  { name: "innerHTML", re: /\binnerHTML\b/ },
  { name: "outerHTML", re: /\bouterHTML\b/ },
  { name: "insertAdjacentHTML", re: /\binsertAdjacentHTML\b/ },
  { name: "document.write", re: /\bdocument\.write\b/ },
];

const SRC_NETWORK_AND_DOM_FORBIDDEN = [
  { name: "XMLHttpRequest", re: /\bXMLHttpRequest\b/ },
  { name: "WebSocket", re: /\bWebSocket\b/ },
  { name: "sendBeacon", re: /\bsendBeacon\b/ },
  { name: "eval()", re: /\beval\s*\(/ },
  { name: "new Function", re: /\bnew\s+Function\b/ },
  { name: "innerHTML", re: /\binnerHTML\b/ },
  { name: "outerHTML", re: /\bouterHTML\b/ },
  { name: "insertAdjacentHTML", re: /\binsertAdjacentHTML\b/ },
  { name: "document.write", re: /\bdocument\.write\b/ },
];

const TELEMETRY_MARKERS = [
  "google-analytics",
  "gtag(",
  "sentry",
  "mixpanel",
  "segment.",
  "amplitude",
];

const FORBIDDEN_CLAIMS = [
  "quantum-safe",
  "quantum-proof",
  "quantum-secure",
  "unhackable",
  "military-grade",
  "guaranteed",
  "protects you from quantum computers",
  "makes your browsing pq",
  "secure site",
  "insecure site",
  "ai will break https",
];

const ALLOWED_PERMISSIONS = new Set(["storage", "debugger"]);
const ALLOWED_OPTIONAL_PERMISSIONS = new Set([]);

function walkFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function toPosixRel(base, file) {
  return path.relative(base, file).split(path.sep).join("/");
}

function stripComments(source) {
  // Remove block and line comments for cleaner static matching while preserving string literals.
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

export function checkExtensionDir(
  extDir,
  { release = false, allowlistPath = DEFAULT_ALLOWLIST_PATH } = {}
) {
  const violations = [];
  if (!fs.existsSync(extDir)) {
    return [`Extension directory does not exist: ${extDir}`];
  }
  const allowlist = loadAllowlist(allowlistPath);

  const srcDir = path.join(extDir, "src");
  const srcFiles = walkFiles(srcDir);

  for (const file of srcFiles) {
    const rel = toPosixRel(extDir, file);
    const raw = fs.readFileSync(file, "utf8");
    const code = stripComments(raw);

    if (rel.startsWith("src/content/")) {
      for (const rule of CONTENT_FORBIDDEN) {
        const globalRe = new RegExp(rule.re.source, "g");
        const matches = [...code.matchAll(globalRe)];
        if (matches.length > 0) {
          const entry = allowlist.find((e) => e.file === rel && e.rule === rule.name);
          const maxOcc = typeof entry?.maxOccurrences === "number" ? entry.maxOccurrences : 1;
          if (
            isRuleAllowlisted(rel, rule.name, code, allowlist) &&
            matches.length <= maxOcc
          ) {
            continue;
          }
          violations.push(`${rel}: forbidden in content script (${rule.name})`);
        }
      }
    }

    if (rel !== "src/background/scan-client.js" && /\bfetch\s*\(/.test(code)) {
      const matches = [...code.matchAll(/\bfetch\s*\(/g)];
      const entry = allowlist.find((e) => e.file === rel && e.rule === "fetch call");
      const maxOcc = typeof entry?.maxOccurrences === "number" ? entry.maxOccurrences : 1;
      if (
        !(isRuleAllowlisted(rel, "fetch call", code, allowlist) && matches.length <= maxOcc)
      ) {
        violations.push(`${rel}: fetch() is only permitted in src/background/scan-client.js`);
      }
    }

    for (const rule of SRC_NETWORK_AND_DOM_FORBIDDEN) {
      if (rule.re.test(code)) {
        violations.push(`${rel}: forbidden API (${rule.name})`);
      }
    }

    if (rel === "src/background/scan-client.js") {
      const paramCalls = [...code.matchAll(/searchParams\.(?:set|append)\(\s*['"]([^'"]+)['"]/g)];
      for (const match of paramCalls) {
        if (match[1] !== "host") {
          violations.push(`${rel}: query parameter "${match[1]}" is forbidden (only "host" allowed)`);
        }
      }
    }
  }

  // Telemetry & forbidden claims check across shipped files (excluding tests/).
  const allFiles = walkFiles(extDir).filter((f) => {
    const rel = toPosixRel(extDir, f);
    return (
      !rel.startsWith("tests/") &&
      /\.(js|mjs|html|css|json)$/i.test(rel)
    );
  });

  for (const file of allFiles) {
    const rel = toPosixRel(extDir, file);
    const lower = fs.readFileSync(file, "utf8").toLowerCase();

    for (const marker of TELEMETRY_MARKERS) {
      if (lower.includes(marker)) {
        violations.push(`${rel}: telemetry marker detected (${marker})`);
      }
    }
    for (const phrase of FORBIDDEN_CLAIMS) {
      if (lower.includes(phrase)) {
        violations.push(`${rel}: forbidden claim phrase detected ("${phrase}")`);
      }
    }
  }

  // Manifest allow-list check
  const manifestPath = path.join(extDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    violations.push("manifest.json: missing");
  } else {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      for (const perm of manifest.permissions || []) {
        if (!ALLOWED_PERMISSIONS.has(perm)) {
          violations.push(`manifest.json: disallowed permission "${perm}"`);
        }
      }
      for (const perm of manifest.optional_permissions || []) {
        if (!ALLOWED_OPTIONAL_PERMISSIONS.has(perm)) {
          violations.push(`manifest.json: disallowed optional permission "${perm}"`);
        }
      }
      if (manifest.externally_connectable) {
        violations.push("manifest.json: externally_connectable must not be set");
      }

      const hostPerms = manifest.host_permissions || [];
      if (release) {
        if (hostPerms.length !== 1) {
          violations.push(
            `manifest.json (release): expected exactly 1 host_permission, found ${hostPerms.length}`
          );
        }
        for (const hp of hostPerms) {
          if (!hp.startsWith("https://") || hp.includes("localhost") || hp === "https://*/*") {
            violations.push(`manifest.json (release): disallowed host_permission "${hp}"`);
          }
        }
      } else {
        for (const hp of hostPerms) {
          const ok =
            (hp.startsWith("https://") && hp !== "https://*/*") ||
            hp === "http://localhost:8080/*";
          if (!ok) {
            violations.push(`manifest.json (dev): disallowed host_permission "${hp}"`);
          }
        }
      }
    } catch (err) {
      violations.push(`manifest.json: invalid JSON (${err.message})`);
    }
  }

  return violations;
}

export function checkPolicyCoverage(extDir, policyPath = path.join(ROOT, "PRIVACY_POLICY.md")) {
  const violations = [];
  const manifestPath = path.join(extDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    return ["manifest.json: missing (cannot check PRIVACY_POLICY.md coverage)"];
  }
  if (!fs.existsSync(policyPath)) {
    return [`${path.basename(policyPath)}: missing`];
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    return [`manifest.json: invalid JSON (${err.message})`];
  }

  const policyText = fs.readFileSync(policyPath, "utf8");
  const policyLower = policyText.toLowerCase();

  const allPerms = [
    ...(manifest.permissions || []),
    ...(manifest.optional_permissions || []),
  ];
  for (const perm of allPerms) {
    const tokenRe = new RegExp(`(?:\\\`|\\b)${escapeRegExp(perm.toLowerCase())}(?:\\\`|\\b)`);
    if (!tokenRe.test(policyLower)) {
      violations.push(`PRIVACY_POLICY.md: missing mention of manifest permission "${perm}"`);
    }
  }

  for (const hp of manifest.host_permissions || []) {
    const origin = String(hp).replace(/\/\*$/, "").toLowerCase();
    if (origin && !policyLower.includes(origin)) {
      violations.push(`PRIVACY_POLICY.md: missing mention of host_permission "${hp}"`);
    }
  }

  for (const cs of manifest.content_scripts || []) {
    for (const matchPattern of cs.matches || []) {
      const normalized = String(matchPattern).toLowerCase();
      if (normalized && !policyLower.includes(normalized)) {
        violations.push(
          `PRIVACY_POLICY.md: missing mention of content_script match "${matchPattern}"`
        );
      }
    }
  }

  return violations;
}

export function checkStoreReadiness(extDir, policyPath = path.join(ROOT, "PRIVACY_POLICY.md")) {
  const violations = [];
  const manifestPath = path.join(extDir, "manifest.json");
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      for (const hp of manifest.host_permissions || []) {
        if (/\.example(?:[:/]|$)/i.test(String(hp))) {
          violations.push(
            `manifest.json (store): placeholder ".example" domain in host_permission "${hp}" — deploy scanner and build with SCANNER_HOST=https://...`
          );
        }
      }
    } catch {
      // Handled by checkExtensionDir
    }
  }
  if (fs.existsSync(policyPath)) {
    const policyText = fs.readFileSync(policyPath, "utf8");
    if (/check-pqc\.example/i.test(policyText)) {
      violations.push(
        `PRIVACY_POLICY.md (store): placeholder ".example" host or email still present — replace with live scanner origin and maintainer email`
      );
    }
  }
  return violations;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseArgs(argv) {
  let dir = path.join(ROOT, "extension");
  let release = false;
  let checkPolicy = false;
  let strictStore = false;
  let policyPath = path.join(ROOT, "PRIVACY_POLICY.md");
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dir" && argv[i + 1]) {
      dir = path.resolve(ROOT, argv[i + 1]);
      i++;
    } else if (argv[i] === "--release") {
      release = true;
    } else if (argv[i] === "--check-policy") {
      checkPolicy = true;
    } else if (argv[i] === "--strict-store") {
      strictStore = true;
      checkPolicy = true;
    } else if (argv[i] === "--policy" && argv[i + 1]) {
      policyPath = path.resolve(ROOT, argv[i + 1]);
      checkPolicy = true;
      i++;
    }
  }
  return { dir, release, checkPolicy, strictStore, policyPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { dir, release, checkPolicy, strictStore, policyPath } = parseArgs(process.argv.slice(2));
  const violations = checkExtensionDir(dir, { release });
  if (checkPolicy) {
    violations.push(...checkPolicyCoverage(dir, policyPath));
  }
  if (strictStore) {
    violations.push(...checkStoreReadiness(dir, policyPath));
  }
  if (violations.length > 0) {
    console.error("Privacy/manifest check FAILED:");
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }
  console.log(
    `Privacy/manifest check passed (${path.relative(ROOT, dir) || "."}${
      release ? ", release mode" : ""
    }${checkPolicy ? ", policy verified" : ""}${strictStore ? ", store ready" : ""}).`
  );
}
