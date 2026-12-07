# 10 — Testing and QA

## 1. Strategy
Push logic into **pure functions** and test them heavily without a browser; keep DOM/Chrome glue thin and verify it with a small end-to-end layer and a manual checklist.

| Layer | Tooling | What |
|---|---|---|
| Go unit/integration | `go test -race ./...` | guard (IP/hostname tables), scan probes vs local TLS servers, cache/TTL/singleflight, rate limiter, API handlers |
| JS unit | `node --test` (built in) | `core/*` (hostrules, verdict, scoring, version, counters), `cache.js` with fake storage and clock, `scan-client.js` with mocked `fetch`, export builders |
| Privacy/static | `scripts/check-privacy.mjs` | forbidden patterns (doc 07 §4), manifest allow-list, policy-vs-permissions check |
| E2E (optional, dev-only) | Playwright with `--load-extension` (headless "new" or headed) | badge states, banner behaviour, popup rendering, onboarding, options persistence |
| Manual | checklist below | real Chrome, real sites, real scanner |

## 2. Go test matrix (scanner)
Local servers in tests (`httptest`/`tls.Listen` with generated self-signed certs):
| Server | Expected |
|---|---|
| TLS 1.3, default curves (PQ-capable on Go ≥ 1.24) | `pq_hybrid` |
| TLS 1.3, `CurvePreferences=[X25519]` | `classical` |
| TLS 1.2 only | `classical`, `tlsVersion=TLS1.2` |
| Plain TCP echo | `no_tls` |
| Closed port / blackhole | `unreachable` (timeout test uses short deadlines) |
| Server that sends a TLS alert | `error` (`tls_alert`) |
Guard tests: every blocked CIDR and name pattern; IPv4-mapped IPv6; decimal/hex/octal IP forms; unicode/IDN edge cases; trailing dots; uppercase; overlong labels; rebinding simulation (fake resolver returns public first, private second — must reject; dial must use pinned IP). API tests: 400/405/429/503 paths, headers (`nosniff`, no CORS), JSON shape, **no hostname in logs** (capture logger output).

## 3. JS test matrix (extension)
- `hostrules`: ≥ 40 cases (IPs, localhost, single label, schemes, punycode, trailing dot, ports).
- `verdict`: every status × settings × readiness combination yields the right keys and **no warning-capable verdict for unknown/error**.
- `scoring`: fixtures from doc 05 with precision/recall gate; negatives; thresholds; weak-signal corroboration.
- `cache`: TTL by status, eviction at cap, clock injection, corrupted storage tolerance.
- `scan-client`: success, malformed JSON, schema violations, timeout, retry-once, **only `host` param sent**, base-URL override ignored in release.
- `counters`: week boundaries (ISO week), pruning to 12 weeks, score rules (≥ 5 loads).
- `deep-analysis classification` and `export` (JSON schema, CSV escaping, formula neutralisation, HTML escaping).
- `settings`: validation, migration, size caps.

## 4. E2E scenarios (if Playwright is used)
Use local HTTPS test servers (PQ-capable and classical-only) and a stub scanner returning fixed results so tests are deterministic.
1. PQ site → green "PQ" badge; popup shows PQ title.
2. Classical site → "!" badge; focusing an Aadhaar-like field shows the banner once; Dismiss hides it; reload shows it again; "Don't warn on this site" persists across reload.
3. PQ site with an Aadhaar-like field → **no** banner.
4. Unknown (scanner down) with sensitive field → **no** banner; popup says "Couldn't check".
5. HTTP page → red "×"; banner variant for no-TLS.
6. Ignored host → badge `off`, no scan request observed.
7. Typing into a flagged field → assert extension made **no** network request containing the typed text (observe stub scanner receives only `host=`).
8. Options changes take effect immediately; onboarding shows once.

## 5. Manual QA checklist (before each release)
- [ ] Fresh profile install: onboarding appears once; permissions text matches.
- [ ] Badge correct on: a large CDN-backed site, a known classical-only site, an HTTP page, `chrome://` page (off), `file://` (off), a localhost page (off), an IP address page (off).
- [ ] Popup: all states, copy review against doc 06 and doc 13, light/dark, 200% zoom, keyboard-only, screen reader spot-check.
- [ ] Banner on real sites with Aadhaar/PAN/card/health/upload fields (use test/demo pages; do **not** enter real data).
- [ ] Banner does not break page layout, does not steal focus, works on SPA multi-step forms.
- [ ] Scanner down / slow (cold start) → "checking" then neutral "couldn't check"; no unhandled errors in the service worker console.
- [ ] Deep analysis: start/stop, banner appears/disappears, exports open correctly, no full URLs in exports.
- [ ] Network panel audit: only `GET <scanner>/v1/scan?host=…` leaves the extension.
- [ ] Memory/CPU: idle tab overhead negligible; no growth after 30 min on a busy page.
- [ ] Uninstall removes all data.

## 6. Performance targets
Badge update ≤ 2 s after load on cache miss (warm scanner), ≤ 50 ms on cache hit; content script work ≤ 20 ms on typical pages; popup first paint < 100 ms.

## 7. CI (GitHub Actions, free tier)
Jobs: `go` (vet, staticcheck if available, `govulncheck`, `go test -race`), `js` (`node --test`), `privacy` (`check-privacy.mjs`), `build` (package extension, verify manifest allow-list), `report-dry-run`. Pin actions by SHA. Fail on any job failure.

## 8. Bug triage severities
S1 privacy/security violation or wrong "PQ" claim → fix before anything else · S2 broken core flow · S3 degraded UX · S4 cosmetic.
