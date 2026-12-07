# 07 — Security and Privacy

_This is engineering guidance, not legal advice. Hostnames combined with IP addresses can count as personal data under laws such as India's DPDP Act or the GDPR; the design below minimises this by not logging and by sending hostnames only._

## 1. Data inventory
| Data | Where it lives | Leaves device? | Retention |
|---|---|---|---|
| Current page hostname | Extension memory/session storage | **Yes**, to scanner (https pages, eligible hosts only, not ignored) | Session storage until tab closes |
| Scan result cache (`host → result`) | `chrome.storage.local` | No | TTL 5 min–24 h, max ~500 entries |
| Settings, ignore list | `chrome.storage.local` | No | Until changed/uninstalled |
| Weekly counters (counts only) | `chrome.storage.local` | No | 12 weeks |
| Form field attributes/labels | Content-script memory | **No** | Page lifetime |
| Typed values / files | **Never read** | No | n/a |
| Deep-analysis TLS records | Service-worker memory + session storage | No (user may export a file) | Until stopped/tab closed |
| Client IP at scanner | Transient, in-memory rate-limit key (salted hash) | n/a | Minutes |
| Hostname at scanner | In-memory LRU cache | n/a | ≤ 6 h; lost on restart |

## 2. Privacy invariants (testable)
1. Only `host=<hostname>` is ever sent off-device by the extension.
2. No request to any origin other than the configured scanner base URL (plus none in content scripts).
3. Content scripts make **no** network requests.
4. No code reads input values/files; no listeners on `input`/`keydown`/`keyup`/`paste`/`change` for fields.
5. No telemetry, analytics, crash reporting, or remote logging anywhere.
6. No persistent logs with hostnames/IPs on the scanner.
7. Page-provided strings are never rendered into the banner or popup as HTML (use `textContent`; the banner uses only i18n strings).

## 3. Threat model (summary)
| Threat | Impact | Mitigation |
|---|---|---|
| **SSRF / internal network probing via scanner** | Attacker maps internal services or hits cloud metadata | Doc 04 §4: hostname rules, resolved-IP filtering, IP pinning, 443-only, no HTTP, no redirects |
| **Scanner abused as DoS/port-scan relay** | Reputation, cost | Rate limits, concurrency cap, per-host cooldown, 443-only |
| **Scanner outage / compromise** | Wrong or missing badges | Neutral "couldn't check"; strict response schema validation; no code from scanner executed; no secrets on scanner |
| **Malicious/misleading scanner response** (e.g. compromised server) | False "PQ supported" | Validate schema; content is data only; version pinning in URL; HTTPS only; document trust model; allow user to see "source" |
| **Hostile page tampers with banner** | Spoofing/hiding | Shadow DOM, `isTrusted` event checks on banner buttons; banner text is static i18n; hiding the banner only harms the page's own user, not a privilege escalation |
| **Page tries to message the extension** | Settings tampering | Pages cannot call `chrome.runtime.sendMessage` to the extension unless `externally_connectable` is set (do not set it). Validate `sender.id` and `sender.tab` for content-script messages |
| **XSS in extension pages** | Extension compromise | No `innerHTML` with dynamic data; strict CSP; no inline handlers; no remote code |
| **Privacy leak via cache/fetch patterns** | Browsing-history inference | Hostname-only; ignore list; off switch; cache reduces repeat requests; doc the leak honestly |
| **Supply chain** | Malicious code shipped | Zero runtime deps; dev deps pinned with lockfile; CI actions pinned by commit SHA; 2FA on GitHub and store accounts; release builds from tagged commits |
| **Over-claiming** | User harm via false assurance | Doc 13 claim rules; verdict copy review in tests |

## 4. Enforcement: `scripts/check-privacy.mjs`
A zero-dependency Node script run in CI and pre-release. It must fail the build if:
- Files under `extension/src/content/**` match any of: `\.value\b`, `\.files\b`, `FormData`, `valueAsNumber`, `addEventListener\(\s*['"](input|keydown|keyup|keypress|paste|change)['"]`, `fetch\(`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `eval\(`, `new Function`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`.
- Any file under `extension/src/**` (except `background/scan-client.js`) calls `fetch(` or constructs a `WebSocket`/`XMLHttpRequest`.
- `scan-client.js` builds a URL with any query parameter other than `host`.
- Any file contains analytics/telemetry SDK markers (`google-analytics`, `gtag(`, `sentry`, `mixpanel`, `segment.`, `amplitude`).
- `manifest.json` (release) contains a permission not on the allow-list: `storage`, `debugger` (used on-demand only), the scanner host.
Allow explicit, commented exceptions through a small allow-list file reviewed in PRs.

## 5. Scanner hardening
Non-root container, read-only root filesystem, no secrets, drop capabilities, minimal image, `ReadHeaderTimeout`/`IdleTimeout`, `MaxBytesReader`, `go vet`/`staticcheck`/`govulncheck` in CI, dependency count kept near zero, graceful shutdown. Pin the Go toolchain version in CI.

## 6. Disclosure and maintenance
- `SECURITY.md` with a contact and a plain disclosure process (acknowledge within 7 days).
- Keep a public `CHANGELOG.md`. Bump the version for every release.
- Review store listing and privacy policy whenever behaviour changes; **the policy must match the code** (CI check: `PRIVACY_POLICY.md` mentions every permission in the manifest).

## 7. Chrome Web Store policy alignment
Disclose the data handled (website hostnames → "web history"-adjacent) accurately in the privacy practices tab; certify no sale/transfer, no use outside the single purpose, no creditworthiness/ads use. Single purpose statement: *"Show whether websites support post-quantum key exchange and warn before sensitive data is entered on sites that don't."* Justify the broad content-script match in the listing.
