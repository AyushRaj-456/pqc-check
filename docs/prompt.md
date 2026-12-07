# prompt.md — Six Phase Prompts for the Agent

Paste **one phase at a time**, in order. Each prompt is self-contained: it tells the agent what to read, what to build, how to verify, and what "done" means. They state *what* and *why*; the agent chooses *how*.

**Tips**
- Let the agent produce a **plan first**, skim it, then let it implement.
- After each phase: run the tests yourself once, commit, and read the new entry in `docs/PROGRESS.md`.
- If the agent finds a doc is wrong about a browser/library fact, it should correct course and record it in `docs/DECISIONS.md` (this is expected).
- If your agent environment can drive a browser, ask it to load the unpacked extension and screenshot the results as evidence.

---

## Phase 1 — Repo scaffold + Go scanner service

~~~text

You are building "Check PQC: Post-Quantum Site Check" (short name: Check PQC), a Chrome (Manifest V3) extension plus a small Go scanner service. This is Phase 1 of 6.

FIRST read, in full: AGENTS.md, docs/01-PRD.md, docs/02-ARCHITECTURE.md, docs/04-SCANNER-SPEC.md, docs/07-SECURITY-AND-PRIVACY.md (sections 1-2 and 5), docs/13-GLOSSARY-AND-CLAIMS.md, docs/DECISIONS.md.
Then write a short plan and execute it.

GOAL
Create the repository skeleton and a production-quality scanner service that tells whether a hostname supports TLS 1.3 hybrid post-quantum key exchange X25519MLKEM768, with strong SSRF and abuse defences.

DO
1. Scaffold the repo layout from docs/02-ARCHITECTURE.md (empty folders may hold a short README). Add .gitignore, LICENSE (MIT unless told otherwise), CHANGELOG.md (Keep a Changelog format), SECURITY.md (contact + disclosure process), and a CI workflow (.github/workflows/ci.yml) with Go jobs (vet, test -race, govulncheck, staticcheck if available) and a placeholder JS job. Pin third-party actions by commit SHA.
2. Implement scanner/ exactly per docs/04-SCANNER-SPEC.md: GET /v1/scan, /healthz, /v1/version; the two-probe algorithm; guard package (hostname validation + resolved-IP filtering + IP pinning, 443 only); LRU+TTL cache with singleflight and per-host cooldown; per-client token-bucket rate limiter; global concurrency cap; env-var config; graceful shutdown; no logging of hostnames or client IPs; security headers; no CORS.
3. Make the scan package importable by a future report/ CLI (module layout!). Use injectable dialer/resolver/clock for tests.
4. Write the multi-stage Dockerfile (non-root, CGO off, minimal image) and scanner/deploy/ examples for two free hosts (see docs/11). Write scanner/README.md (run locally, env vars, API examples with curl).
5. Tests per docs/10 section 2: local TLS servers (PQ-capable, classical-only, TLS1.2-only, plain TCP, closed port, alert-sending), exhaustive guard tables including IPv4-mapped IPv6 and a DNS-rebinding simulation, rate limiter and concurrency tests with a fake clock, handler tests, and a test proving logs never contain hostnames/IPs.

ACCEPTANCE CRITERIA
- go vet and go test -race ./... pass; govulncheck is clean (or findings are documented in DECISIONS.md).
- Running the scanner locally and calling /v1/scan?host=... for a PQ-capable public site returns pq_hybrid, and for a classical-only test server returns classical. (If you cannot reach the internet, prove it with local servers and say so.)
- Requests for localhost, private IPs, IP literals, ports, schemes, and metadata addresses never produce an outbound connection (prove with tests).
- Returned JSON matches docs/04 exactly; unknown failures never leak raw network error text.
- docs/PROGRESS.md has a Phase 1 entry; any corrected assumptions (for example Go version/symbol names such as ConnectionState.CurveID) are in docs/DECISIONS.md.

DO NOT add telemetry, analytics, paid services, AI APIs, or persistent logs. Do not weaken the SSRF rules to make a test pass.
~~~

---

## Phase 2 — Extension core: badge, popup verdict, cache, browser readiness

~~~text
This is Phase 2 of 6 of Check PQC. Phase 1 (scanner) is complete.

FIRST read: AGENTS.md, docs/PROGRESS.md, docs/01-PRD.md, docs/02-ARCHITECTURE.md, docs/03-EXTENSION-SPEC.md, docs/06-UX-AND-COPY.md (sections 1-3, 8-10), docs/07-SECURITY-AND-PRIVACY.md, docs/13-GLOSSARY-AND-CLAIMS.md, docs/DECISIONS.md. Write a short plan, then execute.

GOAL
A working Chrome MV3 extension (loadable unpacked) that shows a per-tab status badge and a clear popup verdict using the Phase 1 scanner, with a local cache and graceful failure behaviour.

DO
1. extension/manifest.json per docs/03 section 1 (name "Check PQC: Post-Quantum Site Check", short_name "Check PQC", both via _locales; permissions: storage only; host permission for the scanner; dev manifest may add http://localhost:8080/*, release builds must not). Provide the _locales/en/messages.json with all UI strings used so far (keys per docs/06).
2. Pure modules with unit tests (node:test): core/hostrules.js, core/verdict.js, core/version.js (browser readiness; verify the minimum Chrome version for default hybrid ML-KEM against official release notes and record it in docs/DECISIONS.md).
3. Background: scan-client.js (timeout, one retry, strict response validation, sends ONLY ?host=), cache.js (TTLs by status, cap, injectable clock), tab-state.js (storage.session), badge.js (per-tab icon + badge text + title; colour is never the only signal), settings.js (defaults, validation, versioned schema; just the fields needed now), service-worker.js (message router; no reliance on in-memory globals).
4. Content script (minimal for now): at document_idle in the top frame, send {host, scheme} to the service worker and receive status. No field inspection yet.
5. Popup (plain HTML/CSS/JS): renders instantly from stored state; shows verdict title/body, "What this does and doesn't mean", Browser check row, details (TLS version, group, certificate type labelled "classical - expected today", last checked), Rescan (throttled), and an "off" explanation when ineligible. Light/dark, keyboard accessible.
6. Icons: create SVG sources and PNG sizes (16/32/48/128) for the states pq, classical, no_tls, unknown/checking, off. You may use any free dev-time tool to rasterise; do not ship tool dependencies. Avoid shield imagery (it implies protection); use a ring motif.
7. scripts/check-privacy.mjs (zero-dependency) implementing the rules in docs/07 section 4 that apply so far; wire it into CI together with `node --test`.
8. scripts/build.mjs that produces dist/ with the dev-only host permission stripped and validates the manifest allow-list.

ACCEPTANCE CRITERIA
- Load extension/ (or dist/) unpacked in Chrome: visiting a PQ-supporting HTTPS site shows the green "PQ" badge; a classical-only site shows "!"; an http:// page shows the red "x" state; chrome://, file://, localhost and IP-address pages show the off state with NO scan request.
- Scanner down or slow: badge goes "checking" then neutral "couldn't check"; never an alarming state; no unhandled errors in the service worker.
- The only network call the extension makes is GET <scanner>/v1/scan?host=<hostname> (verify in the Network panel and with a unit test).
- All unit tests and the privacy check pass in CI. docs/PROGRESS.md and docs/DECISIONS.md updated.

DO NOT use innerHTML with dynamic data, inline scripts/handlers, remote code, analytics, or any dependency in the shipped extension. Wording must follow docs/13 (never "quantum-safe").
~~~

---

## Phase 3 — Just-in-time sensitive-data warning

~~~text
This is Phase 3 of 6 of Check PQC. Phases 1-2 are complete.

FIRST read: AGENTS.md, docs/PROGRESS.md, docs/05-SENSITIVE-FORM-DETECTION.md (all), docs/06-UX-AND-COPY.md (sections 1, 4, 8, 9), docs/07-SECURITY-AND-PRIVACY.md (sections 2-4), docs/03-EXTENSION-SPEC.md (messages, settings). Write a short plan, then execute.

GOAL
When a user focuses a field that likely collects long-lived sensitive data (government ID, financial, health, ID-document upload) on a site WITHOUT post-quantum key exchange (or without TLS), show one calm, non-blocking, accessible banner. Never read what the user types.

DO
1. core/scoring.js (pure): tokenisation, dictionaries (data module, easy to extend, India-specific and global terms from docs/05), weights, negative signals, corroboration rule for weak signals, thresholds for strict/balanced/relaxed. Tests against fixtures.
2. extension/tests/fixtures/descriptors.json with at least 80 labelled descriptors (40+ positive, 40+ negative, tricky look-alikes such as "business card", "order id", "search id", OTP, coupon). Add the precision/recall gate from docs/05 section 9 as a test (balanced: precision >= 0.95, recall >= 0.85). Tune dictionaries/weights until it passes honestly; record any threshold changes in docs/DECISIONS.md.
3. content/detector.js: builds descriptors from ATTRIBUTES AND LABEL TEXT ONLY (label[for], wrapping label, aria-labelledby/describedby, legend/heading) with truncation; skips hidden/disabled/off-screen fields; debounced MutationObserver for SPAs and multi-step forms; WeakSet of flagged fields; uses only focusin (no input/keydown/paste listeners).
4. content/banner.js: Shadow DOM banner per docs/06 section 4: static i18n strings only (never page-provided text), role=status + aria-live polite, Esc to dismiss, does not steal focus, respects reduced motion, buttons: Dismiss, Don't warn on this site, Why am I seeing this? Use isTrusted checks on button events. Shown at most once per page load; waits up to 3 s if status is still "checking".
5. Service worker: handle DISMISS_BANNER (page/site scope), persist mutedWarningHosts, honour settings.warnSensitive and warnOnPasswords (default off), return the settings subset needed by the content script.
6. Extend scripts/check-privacy.mjs with the content-script rules from docs/07 section 4 and make it fail on violations (add a test that proves it fails on a deliberately bad sample).
7. Create a local demo page set under extension/tests/demo/ (not shipped): sensitive-looking forms (use fake labels only), a normal login form, a newsletter form, a multi-step SPA form, a file upload "ID proof" form.

ACCEPTANCE CRITERIA
- On a classical-only or HTTP site, focusing an Aadhaar-like / card / health / ID-upload field shows the banner exactly once per page load; Dismiss hides it; "Don't warn on this site" persists across reloads; Esc works; focus stays in the field.
- On a PQ-supporting site: never a banner. When status is unknown/unreachable/error/blocked: never a banner.
- A password field alone does not trigger a banner unless warnOnPasswords is enabled.
- Static check proves the content script contains no .value/.files/FormData/input-listener/fetch/innerHTML usage. A test or manual check confirms that typing into a flagged field produces no extension network traffic.
- Fixture metrics gate passes in CI. docs/PROGRESS.md updated.

DO NOT read, store, or transmit field values or descriptors. DO NOT block typing or form submission.
~~~

---

## Phase 4 — Settings, onboarding, weekly score, fix guides, accessibility, i18n, polish

~~~text
This is Phase 4 of 6 of Check PQC. Phases 1-3 are complete.

FIRST read: AGENTS.md, docs/PROGRESS.md, docs/01-PRD.md (features F7, F9, F10, F11, F16), docs/03-EXTENSION-SPEC.md (settings, counters), docs/06-UX-AND-COPY.md (all), docs/13-GLOSSARY-AND-CLAIMS.md. Write a short plan, then execute.

GOAL
Turn the working core into a polished, accessible, user-friendly product: full settings, first-run onboarding, a local weekly score, site-owner fix guides, and complete i18n/accessibility.

DO
1. Options page (docs/06 section 6): General (enable, badge), Warnings (enable, sensitivity strict/balanced/relaxed, include password fields), Sites (ignore list and muted-warning list with add/remove, hostname normalisation/validation, size caps), Data (clear cache, clear counters, "what's stored" summary), About (version, privacy, help). Changes apply immediately via SETTINGS_CHANGED; the service worker re-evaluates open tabs. Validate settings on write; migrate versioned schema.
2. Onboarding page (3 steps per docs/06 section 5), opened once on install; explains the broad content-script permission in one clear sentence; quick settings; "Start".
3. "Ignore this site" and "Turn on here" actions in the popup; ignored hosts produce the off state and make NO scan request.
4. Weekly counters (core + background): per-ISO-week counts per status, no hostnames, keep 12 weeks, score shown only when total >= 5, text alternative for the bar. Pure functions with tests including week boundaries.
5. Site-owner fix guides: extension/data/fix-guides.json (nginx with OpenSSL 3.5+, Apache, Caddy/Go, CDN note) rendered in a collapsed popup section for classical sites, each snippet with a Copy button and a "verify against your server's current docs" note. Verify each snippet against official documentation before including it; omit anything you cannot verify and record that in docs/DECISIONS.md.
6. Accessibility and i18n pass over every page: semantic landmarks, one h1, visible focus, AA contrast in light/dark, 200% zoom, no colour-only signals, reduced motion, RTL-safe logical CSS; every user-visible string via chrome.i18n (no hard-coded English in JS/HTML except developer-mode strings that are also in messages.json).
7. Add Playwright (dev-only, documented in DECISIONS.md) E2E tests with a stub scanner and local HTTPS test servers for the scenarios in docs/10 section 4. If Playwright cannot run in your environment, write the tests anyway and document how to run them, and do the manual checklist instead.
8. Copy review: re-read every string against docs/13 forbidden language and docs/06 tone; fix any violation.

ACCEPTANCE CRITERIA
- Every setting works and persists; ignore/mute lists behave exactly as specified; onboarding appears once on fresh install only.
- Weekly score appears only with >= 5 loads and never stores or shows hostnames.
- Fix guide snippets render, copy correctly, and appear only for classical-status sites.
- Keyboard-only walkthrough of popup, options, onboarding, and banner succeeds; no contrast failures; no unlocalised strings.
- Unit, privacy, and (if runnable) E2E tests pass in CI. docs/PROGRESS.md updated.
~~~

---

## Phase 5 — Deep analysis (developer mode) + third-party ranking + exports

~~~text

This is Phase 5 of 6 of Check PQC. Phases 1-4 are complete.

FIRST read: AGENTS.md, docs/PROGRESS.md, docs/08-DEEP-ANALYSIS-SPEC.md (all), docs/07-SECURITY-AND-PRIVACY.md, docs/06-UX-AND-COPY.md (section 7), docs/DECISIONS.md. Write a short plan, then execute.

GOAL
An opt-in, on-demand developer mode that uses chrome.debugger (Chrome DevTools Protocol, Network domain) on the ACTIVE tab to show the real negotiated key exchange group per origin, rank third-party origins, and export the result. All processing is local.

DO
1. Verify against current Chrome documentation whether `debugger` can be declared in optional_permissions and requested at runtime on a user click. If yes, do that; if not, declare it as a required permission and update onboarding, popup text, store-listing notes, and docs/DECISIONS.md accordingly.
2. background/deep-analysis.js: attach/detach, Network.enable, handle requestWillBeSent / responseReceived (securityDetails) / loadingFinished; reduce URLs to ORIGINS immediately (never keep paths/queries); aggregate per origin; cap stored records; persist capture to storage.session and rehydrate if the service worker restarts; auto-stop after 10 minutes idle, on tab close, and on onDetach (canceled_by_user, target_closed); only one analysis at a time; friendly errors (another debugger attached, restricted pages).
3. core/classification (pure, tested): classify by keyExchangeGroup containing "MLKEM" (case-insensitive) => pq (hybrid vs pure), other groups => classical, http/ws => no_tls, cached/no-handshake or data/blob => n/a, else unknown. Do not hard-code only X25519MLKEM768.
4. Party labelling (first vs third party) with a simple, documented registrable-domain heuristic; if you bundle a Public Suffix List snapshot, record its source/licence/update process in DECISIONS.md; otherwise document heuristic limits in the UI help.
5. UI (popup view or dedicated extension page): explainer + Start, live summary strip, sortable/filterable ranking table (default: classical origins by bytes desc), Reload page, Clear, Stop, Export menu. Clear text about Chrome's "debugging this browser" banner and that data stays on the device.
6. Exports (pure builders, tested): JSON per docs/08 schema, CSV (RFC 4180 escaping AND spreadsheet formula-injection neutralisation), self-contained printable HTML (all content escaped, no scripts, origins only). Download via Blob/URL.createObjectURL from an extension page.
7. Tests: classification table, aggregation, export schema/escaping/injection cases, state machine for attach/detach events with a fake chrome.debugger. E2E or manual: a local page loading resources from one PQ-capable and one classical-only local HTTPS server shows both correctly (document any Chrome flag needed).

ACCEPTANCE CRITERIA
- Start shows Chrome's banner and live data; Stop removes it; closing the tab or dismissing the banner cleans up state.
- No full URLs/paths/queries appear anywhere (memory snapshots, storage, exports).
- Exports open in a spreadsheet without executing formulas; HTML export is print-friendly and script-free.
- Privacy check still passes; no new network destinations; docs/PROGRESS.md updated.
~~~

---

## Phase 6 — Public scan report tooling + release readiness

~~~text

This is Phase 6 of 6 of Check PQC. Phases 1-5 are complete.

FIRST read: AGENTS.md, docs/PROGRESS.md, docs/09-PUBLIC-SCAN-REPORT.md, docs/11-DEPLOYMENT-AND-RELEASE.md, docs/10-TESTING-AND-QA.md, docs/07-SECURITY-AND-PRIVACY.md (sections 4-7), docs/13-GLOSSARY-AND-CLAIMS.md, PRIVACY_POLICY.md. Write a short plan, then execute.

GOAL
(A) Build the tooling that produces the public scan report, and (B) make the whole project release-ready: packaged, documented, checked by CI, and ready for the Chrome Web Store or GitHub Releases.

DO - PART A (report)
1. report/cmd/report (Go): reads seed CSVs (category,name,hostname,source_url,retrieved_on); validates (dry-run mode); scans via the shared scan+guard packages with the politeness rules in docs/09 section 3 (concurrency <= 4, per-domain spacing, global rate cap, TLS handshake only on 443); supports --resume, deterministic ordering, repeated runs on different days with an `inconsistent` outcome, and run metadata (date, scanner/Go version, vantage description). Outputs results.csv, results.json, SUMMARY.md.
2. report/site/: zero-dependency static page that renders results.json: per-category percentages, sortable accessible table, methodology, limitations, correction process, download links, install link; charts as inline SVG with text alternatives.
3. report/METHODOLOGY.md matching the implemented behaviour exactly; report/seeds/README.md explaining how to source lists from the official public sources named in docs/09 (do NOT invent domains; include a tiny clearly-labelled sample CSV for tests only).
4. Tests: seed validation, politeness/rate limiting with a fake clock, resume, inconsistent-run logic, summary generation, static page renders sample data.

DO - PART B (release)
5. scripts/package.mjs and the release workflow (.github/workflows/release.yml): on tag vX.Y.Z run all checks, build dist/, validate manifest allow-list, create release/check-pqc-<version>.zip, attach to a GitHub Release.
6. Documentation: top-level README.md (what it is, honest limitations, screenshots placeholders, install from Web Store/unpacked, privacy summary, how the scanner works, how to self-host, link to the report), CONTRIBUTING.md, finalise CHANGELOG.md, SECURITY.md. Make sure PRIVACY_POLICY.md matches the real behaviour and the manifest permissions; add a CI check that every manifest permission is mentioned in the policy.
7. Store assets pack in docs/store/: listing short/long text (honest, with limitations and the required disclaimer), permission justifications, single-purpose statement, reviewer test instructions with demo pages, screenshot shot-list, promo tile brief.
8. Full QA pass using docs/10 section 5; fix every S1/S2 issue; record results and any residual risks in docs/PROGRESS.md. Run a final claims audit: search the whole repo for forbidden phrases from docs/13 and fix every occurrence.
9. Hardening review of the scanner against docs/07 section 5 (container user, read-only FS, timeouts, govulncheck) and confirm the final scanner base URL and its logging/retention behaviour are accurately reflected in the privacy policy (record the decision in DECISIONS.md).

ACCEPTANCE CRITERIA
- `report --dry-run` validates seeds; a sample run produces all outputs and the static page renders them.
- `node scripts/build.mjs && node scripts/package.mjs` produce a clean zip with no dev-only permissions, no test/demo files, and the privacy check passing.
- CI is green on all jobs; a tagged dry-run release produces the artifact.
- README, privacy policy, store pack, and manifest are mutually consistent; forbidden-claims search is clean.
- docs/PROGRESS.md contains a final "release readiness" summary with open risks and the post-release checklist from docs/11 section 6.
~~~

---

## Optional follow-up prompts (use after Phase 6)

~~~text
Run the public report for the real seed lists I provide, three runs on different days, then generate the summary and prepare a short factual announcement draft that follows docs/09 section 6 wording rules.
~~~

~~~text
Review the repository as a skeptical security reviewer: attempt to find privacy invariant violations, SSRF bypasses in the scanner guard, XSS in extension pages, and any over-claiming in copy. Report findings with severity and fix S1/S2 issues.
~~~
