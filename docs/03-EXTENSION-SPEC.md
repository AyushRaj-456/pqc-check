# 03 — Extension Specification (Manifest V3)

## 1. Manifest requirements
- `manifest_version: 3`; `minimum_chrome_version` set to a version that supports every API used (verify at build time).
- `background.service_worker` with `"type": "module"`.
- `action` with default icon and popup; per-tab icon/badge changes at runtime.
- `content_scripts`: one entry, `matches: ["https://*/*","http://*/*"]`, `run_at: "document_idle"`, `all_frames: false`, `match_about_blank: false`.
- `host_permissions`: **only** the production scanner origin (plus `http://localhost:8080/*` in the *dev* manifest only; `scripts/build.mjs` removes it for release).
- `permissions`: `storage`, `debugger` (`debugger` cannot be `optional_permissions` in Chrome MV3 — see ADR-017; attached only on explicit Deep analysis user click).
- `options_page`/`options_ui`, icons 16/32/48/128, `default_locale: "en"`, `name`/`short_name`/`description` via `__MSG_*__`. **Name:** `name` = `Check PQC: Post-Quantum Site Check` (34 chars; within Chrome's 45-char manifest guidance and the Web Store limit); `short_name` = `Check PQC`; the toolbar `action.default_title` starts with `Check PQC`. Keep the strings in `_locales/en/messages.json` (`ext_name`, `ext_short_name`, `ext_description`).
- `content_security_policy.extension_pages`: `script-src 'self'; object-src 'self'` (default is fine; do not loosen).
- No `web_accessible_resources` unless strictly needed.

### Permission rationale (must appear in store listing and onboarding)
| Permission | Why |
|---|---|
| Content script on all http/https pages | Needed to learn the current site's hostname and to detect sensitive form fields *before* you type. It never reads what you type. |
| `storage` | Settings, ignore list, cache, weekly counters — all local. |
| Scanner host | Hostname-only lookup of a site's TLS capabilities. |
| `debugger` (on-demand) | Declared as a required MV3 permission (Chrome does not allow it in `optional_permissions`), but only attached when you explicitly click Start in Deep analysis. |

## 2. Modules (responsibilities)
| Module | Responsibility |
|---|---|
| `core/hostrules.js` | **Pure.** `classifyHost(urlParts)` → `{eligible, reason}`. Rejects non-http(s), `localhost`, IP literals (v4/v6), single-label names, `.local/.lan/.internal/.home.arpa/.corp/.test/.invalid/.example`, `chrome-extension:` etc. Normalises (lowercase, strip trailing dot, punycode as given by `URL`). |
| `core/verdict.js` | **Pure.** Maps scan result + browser readiness + settings → a `Verdict` object (state, title, body key, severity, icon key). Single source of truth for wording keys. |
| `core/scoring.js` | **Pure.** Field-descriptor → category scores (doc 05). |
| `core/version.js` | **Pure.** Parse Chrome major version; `browserReadiness(major)`. |
| `background/scan-client.js` | `fetch` to scanner with timeout (15 s for first call to tolerate cold start), 1 retry on network error, strict response validation (schema check; unknown fields ignored; invalid → `error`). Never sends anything but `host`. |
| `background/cache.js` | `chrome.storage.local` cache `{[host]: {result, fetchedAt}}`, TTL by status, max entries (e.g. 500) with LRU-ish eviction, injectable clock. |
| `background/tab-state.js` | `chrome.storage.session` per-tab `{host, scheme, status, verdict, checkedAt}`; clear on tab removal. |
| `background/badge.js` | Per-tab `setIcon` + `setBadgeText` + `setBadgeBackgroundColor` + `setTitle` from a verdict. Text fallback so state is not colour-only. |
| `background/settings.js` | Read/write/validate settings with defaults and migrations. |
| `background/counters.js` | Weekly counts per status (ISO week key); no hostnames. |
| `background/deep-analysis.js` | Doc 08. |
| `background/service-worker.js` | Wiring: message router, lifecycle events (`runtime.onInstalled` → open onboarding), `tabs.onRemoved` cleanup. |
| `content/content.js` | Boot; send host; own the field watcher and banner lifecycle. |
| `content/detector.js` | The only DOM-reading code: builds **field descriptors** from attributes/labels (never values). |
| `content/banner.js` | Shadow-DOM banner rendering, focus management, dismiss logic. |

## 3. Messages (`shared/messages.js`)
All messages: `{type: string, ...payload}`, validated on receipt (ignore unknown types; never trust `sender` blindly — check `sender.id === chrome.runtime.id` and that content-script messages carry `sender.tab`).
| Type | From → To | Payload | Reply |
|---|---|---|---|
| `PAGE_HOST` | content → SW | `{host, scheme}` | `{status, verdict}` |
| `GET_STATUS` | content/popup → SW | `{tabId?}` | `{status, verdict, settings: {...subset}}` |
| `RESCAN` | popup → SW | `{tabId}` | `{status, verdict}` |
| `DISMISS_BANNER` | content → SW | `{host, scope: "page"|"site"}` | `{ok}` |
| `SETTINGS_CHANGED` | options → SW | `{}` | `{ok}` (SW re-evaluates active tabs) |
| `DEEP_START/STOP/GET/EXPORT` | popup → SW | doc 08 | doc 08 |

## 4. Scan result model (client side)
```jsonc
{
  "host": "example.com",
  "status": "pq_hybrid | classical | no_tls | unreachable | blocked | error | unknown",
  "tlsVersion": "TLS1.3" | "TLS1.2" | null,
  "kexGroup": "X25519MLKEM768" | "X25519" | "P-256" | null,   // may be inferred; see doc 04
  "pq": true | false | null,
  "certificate": { "keyType": "ECDSA|RSA|Ed25519|…", "sigAlg": "…", "notAfter": "ISO" } | null,
  "checkedAt": "ISO-8601",
  "source": "scanner | local-no-tls | cache"
}
```
Status semantics:
- `pq_hybrid` — server accepted a PQ-only-offer handshake with X25519MLKEM768.
- `classical` — TLS works but PQ offer failed (including TLS 1.2-only servers).
- `no_tls` — page loaded over `http:` or port 443 doesn't speak TLS.
- `unreachable` — DNS/connect/timeout; `error` — unexpected scanner error; `blocked` — host rejected by guard; `unknown` — not yet checked.
`unreachable`, `error`, `blocked`, `unknown` all render as **neutral "couldn't check"** and **never** trigger sensitive-data warnings.

## 5. Cache TTLs (constants, injectable)
| Status | TTL |
|---|---|
| `pq_hybrid` | 24 h |
| `classical` | 6 h (sites may upgrade) |
| `no_tls` (scanner-derived) | 1 h |
| `unreachable`/`error` | 5 min (do not cache `blocked` beyond 1 h) |
Manual "Rescan" bypasses cache but is client-throttled (min 10 s between rescans per host).

## 6. Settings schema (`chrome.storage.local.settings`, versioned)
```jsonc
{
  "version": 1,
  "enabled": true,
  "showBadge": true,
  "warnSensitive": true,
  "warnOnPasswords": false,          // default OFF (rotatable credential; see PRD)
  "sensitivity": "balanced",         // "strict" | "balanced" | "relaxed" → score thresholds (doc 05)
  "ignoredHosts": [],                // exact hostnames; "don't check or warn here"
  "mutedWarningHosts": [],           // keep badge, suppress banner
  "onboardingDone": false,
  "scannerBaseUrl": null             // null = built-in; override only in dev builds
}
```
Validation: reject unknown keys on write, clamp enums, cap list sizes (e.g. 1000), normalise hostnames.

## 7. Weekly counters
`counters[isoWeek] = {pq_hybrid: n, classical: n, no_tls: n, unknown: n}` incremented once per **top-level page load**. Keep the last 12 weeks. Score = `pq / (pq + classical + no_tls)` (exclude unknown); show only if total ≥ 5. Pure function in `core/`.

## 8. Browser readiness (F6)
`browserReadiness(userAgentMajor)` returns `ready | outdated | unknown`. Chrome's default hybrid ML-KEM key exchange arrived in a specific release (believed Chrome 131 — **verify against Chrome release notes at implementation time and record in DECISIONS.md**). Non-Chrome Chromium browsers → `unknown` (don't claim). Show in popup as an info row; do not alter site status.

## 9. Icons and badge
States: `pq` (green, text "PQ"), `classical` (amber, text "!"), `no_tls` (red, text "×"), `unknown` (grey, text "?"), `checking` (grey, text "…"), `off` (grey, no text). Each has distinct **shape** as well as colour. Generate PNGs (16/32/48/128) from SVG sources at dev time; commit both.

## 10. Lifecycle and robustness
- On `runtime.onInstalled` (`reason: "install"`) open onboarding once.
- On service-worker wake, never assume memory; read from storage.
- Tab navigation: content script re-sends `PAGE_HOST` per full page load; same-host SPA route changes need no re-scan.
- Handle `chrome.runtime.lastError` and rejected promises everywhere; no unhandled rejections.
- Content script must not throw on any page (wrap boot in try/catch; fail closed = do nothing).

## 11. Performance budget
- Content script bundle < 25 KB; idle CPU negligible; observers debounced ≥ 250 ms; stop observing after 30 s of DOM quiet unless a form was found (then keep a low-cost observer).
- Popup opens < 100 ms from stored state (never wait on network to render).
