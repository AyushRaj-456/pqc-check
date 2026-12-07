# Progress Log

The agent appends an entry after each phase. Keep entries factual.

## Template
### Phase N — <title> — <date>
- **Done:** …
- **Verified (how):** …
- **Decisions/deviations (also in DECISIONS.md):** …
- **Known gaps / follow-ups:** …
- **Next phase prerequisites:** …

## Entries

### Phase 1 — Repo scaffold + Go scanner service — 2026-12-05
- **Done:**
  - Copied specification pack into `docs/` (keeping `check-pqc-docs/` intact) and created `AGENTS.md`, `README.md`, `.gitignore`, `LICENSE` (MIT), `CHANGELOG.md`, `SECURITY.md`, `.github/workflows/ci.yml` (actions pinned by commit SHA), and placeholder directories (`extension/`, `report/`, `scripts/`) with READMEs.
  - Implemented `scanner/` Go module (`github.com/check-pqc/check-pqc/scanner`, zero external dependencies):
    - `pkg/guard`: strict DNS hostname validation, reserved/private/special-use CIDR filtering including IPv4-mapped IPv6 (`::ffff:0:0/96`), single-shot DNS lookup, and port-443 IP pinning.
    - `pkg/scan`: two-probe TLS handshake (`Probe A` TLS 1.3 `X25519MLKEM768` only; `Probe B` classical `X25519`/`P-256` baseline), leaf cert summary, failure classification without raw network error leaks, and injectable resolver/dialer/clock.
    - `internal/cache`: in-memory LRU+TTL cache (6h/1h/30m/2m/1h), singleflight deduplication, and 60s per-host cooldown.
    - `internal/limit`: HMAC-SHA256 salted per-client token-bucket rate limiter (with idle cleanup and `TRUSTED_PROXY` right-most `X-Forwarded-For` parsing) and non-blocking global concurrency semaphore.
    - `internal/api` and `cmd/scanner`: `GET /v1/scan`, `/healthz`, `/v1/version`, `/metrics` (aggregate counters only), `nosniff` + `Cache-Control` headers, no CORS, request size/timeout bounds, `-healthcheck` flag, and graceful `SIGINT`/`SIGTERM` shutdown.
  - Added multi-stage `scanner/Dockerfile` (`golang:1.27-alpine` -> `gcr.io/distroless/static-debian12:nonroot`, `CGO_ENABLED=0`), `scanner/deploy/` examples (`render.yaml`, `cloudrun.yaml`, `README.md`), and `scanner/README.md`.
- **Verified (how):**
  - `go vet ./...`, `go test -race -count=1 ./...`, `staticcheck ./...`, and `govulncheck ./...` all passed with 0 errors and 0 vulnerabilities across `cmd/scanner`, `internal/api`, `internal/cache`, `internal/limit`, `pkg/guard`, and `pkg/scan` (Go 1.27.4, WinLibs MinGW-W64 GCC 16.2.0).
  - Local test servers verified `pq_hybrid`, `classical` (TLS 1.3 `X25519` and TLS 1.2), `no_tls` (plain TCP echo and HTTP banner), `unreachable` (closed port and timeout), and `error` (`tls_alert`), plus guard CIDR/name tables, IPv4-mapped IPv6, DNS rebinding simulation, fake-clock cache/rate-limit/concurrency tests, and privacy test proving logs/metrics never contain hostnames or client IPs.
  - Live local binary probe: `/healthz` (`200 {"ok":true}`), `/v1/version`, `/v1/scan?host=cloudflare.com` (`200`, `pq_hybrid`, `X25519MLKEM768`), `/v1/scan?host=127.0.0.1` (`400 {"error":"invalid_host"}`), `/v1/scan?host=localhost` (`200`, `blocked`, `guard_rejected`).
- **Decisions/deviations (also in DECISIONS.md):**
  - ADR-009: Placed `guard` and `scan` under `scanner/pkg/` instead of `scanner/internal/` so `report/` can import them while keeping `scanner/go.mod` in `scanner/`.
  - ADR-010: Set `go 1.25` in `scanner/go.mod` (`tls.ConnectionState.CurveID` requires Go 1.25+), and classified `*net.OpError{Op: "remote error"}` + `tls.AlertError` as `tls_alert` and echoed-ClientHello `unexpected handshake message` as `no_tls`.
  - ADR-011: Zero external Go dependencies in `scanner/`.
- **Known gaps / follow-ups:**
  - `scanner/Dockerfile` was not built/run locally (no Docker daemon checked/used here); verify container build in CI/Docker environment.
  - `extension/` JS tests and `scripts/check-privacy.mjs` are placeholders until Phase 2.
- **Next phase prerequisites:**
  - Phase 2 implements the Chrome MV3 extension (`extension/`) and `scripts/check-privacy.mjs` + `scripts/build.mjs`, consuming `GET /v1/scan?host=<hostname>` from this scanner.

### Phase 2 — Extension core: badge, popup verdict, cache, browser readiness — 2026-12-05
- **Done:**
  - Created `extension/manifest.json` (MV3, `storage` permission only, `minimum_chrome_version: "102"`, strict CSP, `__MSG_*__` naming) and `extension/_locales/en/messages.json` adhering to `docs/13-GLOSSARY-AND-CLAIMS.md`.
  - Generated ring-motif SVG sources and 16/32/48/128 PNG icons for `pq`, `classical`, `no_tls`, `unknown`, and `off` (`extension/assets/icons/`, via dev-time `scripts/generate-icons.mjs`).
  - Implemented pure core modules (`extension/src/core/hostrules.js`, `version.js`, `verdict.js`) and shared constants/messages/schema (`extension/src/shared/`).
  - Implemented stateless background modules (`extension/src/background/settings.js`, `cache.js`, `tab-state.js`, `scan-client.js`, `badge.js`, `service-worker.js`) with `chrome.storage.session` / `local` persistence, 15s scan timeout + 1 retry, strict response validation, `?host=`-only invariant, and 10s per-host rescan throttle.
  - Implemented minimal top-frame `extension/src/content/content.js` (`PAGE_HOST` only, no input/DOM inspection) and accessible light/dark popup UI (`extension/src/popup/popup.html`, `.css`, `.js`) rendering from stored session state with `textContent` only.
  - Implemented zero-dependency `scripts/check-privacy.mjs` and `scripts/build.mjs` (producing release `dist/` with `http://localhost:8080/*` stripped and `IS_RELEASE_BUILD = true`) and wired `node --test`, `check-privacy.mjs`, and `build.mjs` into `.github/workflows/ci.yml`.
- **Verified (how):**
  - `node --test extension/tests/*.test.js` — all 17 tests passed across `hostrules` (45+ host cases), `version` (Chrome 131 readiness), `verdict`, `scan-client` (URL/query invariant, timeout, retry, schema validation, release override ignore), `cache` (TTL by status, cap eviction, corrupted storage), `settings` (validation, unknown key rejection, caps), `service-worker` (routing, HTTP `no_tls`, localhost `off`, throttled `RESCAN`), and `privacy-check` (passes on `extension/` and fails on synthetic violating fixtures).
  - `node scripts/check-privacy.mjs --dir extension` passed.
  - `node scripts/build.mjs` produced `dist/` and passed `check-privacy.mjs` in `--release` mode (`host_permissions: ["https://scanner.check-pqc.example/*"]`).
- **Decisions/deviations (also in DECISIONS.md):**
  - ADR-012: Confirmed Chrome 131 for default `X25519MLKEM768` (`0x11EC`); kept `minimum_chrome_version: "102"` for `chrome.storage.session` compatibility while flagging `< 131` in the popup Browser check row.
  - ADR-013: Placeholder `https://scanner.check-pqc.example` production URL in release `dist/`; dev `extension/` defaults to `http://localhost:8080`.
- **Known gaps / follow-ups:**
  - Unpacked Chrome interactive loading was not executed in a live browser UI in this session; verified extension logic, message routing, and release build via unit tests and static privacy checks.
  - Production scanner origin must be updated from `scanner.check-pqc.example` once deployed.
- **Next phase prerequisites:**
  - Phase 3 adds attribute-only sensitive field detection (`core/scoring.js`, `content/detector.js`, `content/banner.js`), fixture precision/recall gate, and `DISMISS_BANNER` handling.

### Phase 3 — Just-in-time sensitive-data warning — 2026-12-05
- **Done:**
  - Implemented pure sensitive-field scoring engine (`extension/src/core/scoring-lib.js` + ESM wrapper `extension/src/core/scoring.js`): camelCase/digit-letter tokenization, India-specific and global dictionaries (`gov_id`, `financial`, `health`, `id_document_upload`, `credential`), source multipliers, format attribute hints, negative look-alike penalties, weak-signal corroboration, and `strict`/`balanced`/`relaxed` thresholds (`5`/`8`/`10`).
  - Created `extension/tests/fixtures/descriptors.json` (93 labelled descriptors: 48 positives, 45 negatives including look-alikes such as `business card`, `card title`, `order id`, `ticket number`, `user-id-search`, `OTP`, `coupon`, `dob` alone, and `password` with `warnOnPasswords=false`) and `extension/tests/scoring.test.js` with the `precision >= 0.95` and `recall >= 0.85` gate.
  - Implemented `extension/src/content/detector.js` (attribute/label-only descriptor builder truncated to 120 chars, visibility/honeypot filtering, debounced `MutationObserver` with 30 s quiet cutoff, `WeakSet` of flagged fields, `focusin`-only listener) and `extension/src/content/banner.js` (closed Shadow DOM, `role="status"`/`aria-live="polite"`, static i18n copy, `textContent` only, `isTrusted` button checks, Esc-to-dismiss, reduced-motion & light/dark styles, no focus stealing).
  - Updated `extension/src/content/content.js`, `extension/manifest.json`, `extension/_locales/en/messages.json`, `extension/src/shared/messages.js`, and `extension/src/background/service-worker.js` to wait up to 3 s if status is `checking`, show at most one banner per load on `classical`/`no_tls`, and handle `DISMISS_BANNER` (`page` and `site` scopes persisting `mutedWarningHosts`).
  - Extended `scripts/check-privacy.mjs` with `scripts/privacy-allowlist.json` (single reviewed Esc-key entry in `banner.js`) and negative tests in `extension/tests/privacy-check.test.js` covering all `docs/07` §4 content-script rules.
  - Added non-shipped local demo pages under `extension/tests/demo/` (`index.html`, `sensitive.html`, `login.html`, `newsletter.html`, `spa-multistep.html` + `spa.js`, `upload-kyc.html`).
- **Verified (how):**
  - `node --test extension/tests/*.test.js` — all 22 tests passed (including the 93-fixture precision/recall gate, `DISMISS_BANNER` page/site persistence tests, and `check-privacy` negative violation tests).
  - `node scripts/check-privacy.mjs --dir extension` passed.
  - `node scripts/build.mjs` built `dist/` (confirmed `dist/tests` does not exist) and passed `check-privacy.mjs` in `--release` mode.
- **Decisions/deviations (also in DECISIONS.md):**
  - ADR-014: Shared `core/scoring-lib.js` across Chrome classic content scripts and Node ESM `core/scoring.js`; added `scripts/privacy-allowlist.json` for `banner.js` Esc-key dismissal. Kept `docs/05` scoring thresholds (`5`/`8`/`10`) unchanged.
- **Known gaps / follow-ups:**
  - Live interactive Chrome testing against `extension/tests/demo/` was not run in this session (verified via unit suites, fixture precision/recall gate, and static privacy checks).
- **Next phase prerequisites:**
  - Phase 4 builds the Options page, Onboarding flow, popup "Ignore this site" / "Turn on here" actions, weekly local counters, `fix-guides.json`, and full accessibility/i18n polish.

### Phase 4 — Settings, onboarding, weekly score, fix guides, accessibility, i18n, polish — 2026-12-05
- **Done:**
  - Implemented Options page (`extension/src/options/options.html`, `.css`, `.js`) and wired `options_ui` in `extension/manifest.json`: General (`enabled`, `showBadge`), Warnings (`warnSensitive`, `sensitivity`, `warnOnPasswords`), Sites (`ignoredHosts` & `mutedWarningHosts` with `normalizeHostEntry` validation and 1000-entry cap), Data (clear cache, clear counters, local counts summary), and About (version, privacy, reopen onboarding). Immediate application via `SETTINGS_CHANGED` re-evaluating open tabs, plus `migrateSettings` v0->v1 schema migration.
  - Implemented 3-step Onboarding page (`extension/src/onboarding/onboarding.html`, `.css`, `.js`), opened once on fresh install (`chrome.runtime.onInstalled` `reason === "install"` when `!onboardingDone`), explaining the all-sites content-script permission in one clear sentence and providing quick settings + **Start**.
  - Added **"Ignore this site"** / **"Turn on here"** (`SET_HOST_IGNORED`), **"Settings"**, **"This week"** score card (shown only when `knownTotal >= 5`, excluding `unknown`, with accessible progress bar + text alternative), and collapsed **"For site owners"** section (`classical` status only) to `extension/src/popup/`.
  - Implemented pure weekly counters (`extension/src/core/counters.js`, `background/counters.js`) keeping 12 ISO weeks of status counts only (never hostnames), incremented once per top-level `PAGE_HOST` load.
  - Created `extension/data/fix-guides.json` with verified snippets for `nginx` (OpenSSL 3.5+), `Apache` (`mod_ssl`), `Caddy / Go`, and `CDN / Proxy`, each with Copy button and verification note.
  - Completed accessibility/i18n/copy pass across popup, options, onboarding, banner, and `_locales/en/messages.json` (semantic landmarks, one `h1`, `:focus-visible`, light/dark AA contrast, reduced motion, RTL-safe logical CSS, `chrome.i18n` throughout, zero `docs/13` forbidden phrases).
  - Added dev-only Playwright E2E suite (`extension/tests/e2e/extension.e2e.mjs` + `README.md`) covering `docs/10` §4 scenarios.
- **Verified (how):**
  - `node --test extension/tests/*.test.js` — all 29 tests passed, including `counters.test.js` (ISO year-boundary week keys, `>= 5` threshold, 12-week pruning), `fix-guides.test.js` (verified snippets + automated `docs/13` forbidden-claims scan across all `_locales/en/messages.json` and `fix-guides.json`), `settings.test.js` (`migrateSettings`), and `service-worker.test.js` (`SET_HOST_IGNORED`, `SETTINGS_CHANGED`, `CLEAR_CACHE`/`CLEAR_COUNTERS`, `GET_DATA_SUMMARY`, `handleInstalled`).
  - `node scripts/check-privacy.mjs --dir extension` passed.
  - `node scripts/build.mjs` built `dist/` and passed `check-privacy.mjs --release`.
- **Decisions/deviations (also in DECISIONS.md):**
  - ADR-015: Verified server config directives against nginx/Apache/Caddy/Go docs; added `privacy-allowlist.json` exception for `popup.js` reading bundled `data/fix-guides.json` via `chrome.runtime.getURL`.
  - ADR-016: Kept Playwright dev-only (`npm install --no-save playwright`) so shipped extension and repo lockfile stay zero-dependency.
- **Known gaps / follow-ups:**
  - Playwright is not installed in this environment, so live headed Chrome E2E execution was deferred; run via `npm install --no-save playwright && node extension/tests/e2e/extension.e2e.mjs` in an environment with display/Xvfb.
- **Next phase prerequisites:**
  - Phase 5 adds opt-in Deep analysis (`background/deep-analysis.js`, `chrome.debugger` Network capture, origin aggregation, first/third-party labelling, and JSON/CSV/HTML exports).

### Phase 5 — Deep analysis (developer mode) + third-party ranking + exports — 2026-12-05
- **Done:**
  - Verified against `developer.chrome.com/docs/extensions/reference/api/permissions` that `"debugger"` cannot be declared in `optional_permissions`; declared `"debugger"` in `permissions` in `extension/manifest.json` and updated onboarding permission text, `scripts/check-privacy.mjs`, `docs/03-EXTENSION-SPEC.md`, `docs/07-SECURITY-AND-PRIVACY.md`, and `docs/DECISIONS.md` (`ADR-017`).
  - Implemented pure classification, eTLD+1 party labelling heuristic, aggregation, and ranking (`extension/src/core/classification.js`): matches `MLKEM`/`ML-KEM` case-insensitively (`hybrid` vs `pure`), classifies classical TLS/QUIC, `http`/`ws` (`no_tls`), cached/special schemes (`n/a`), and `unknown`, and defaults to classical offenders sorted by bytes descending.
  - Implemented pure export builders (`extension/src/core/export.js`): JSON (`docs/08` §7 schema), RFC 4180 CSV with spreadsheet formula-injection neutralisation (`=`, `+`, `-`, `@`, `\t`, `\r`), and script-free printable HTML with all values escaped and all URLs reduced to origins.
  - Implemented `extension/src/background/deep-analysis.js` and wired `DEEP_START`/`STOP`/`GET`/`CLEAR`/`RELOAD`/`SET_OPTIONS` into `service-worker.js`: single active capture, `Network.enable`, immediate origin-only URL reduction, 5,000-record cap, `storage.session` persistence/rehydration across SW restarts, 10-minute idle auto-stop, `onDetach` & `tabs.onRemoved` cleanup, and friendly error codes (`already_attached`, `restricted_page`).
  - Created `extension/src/deep/deep.html`, `.css`, `.js` (explainer about Chrome's `"debugging this browser"` banner, live summary strip, filters, sortable table, Blob downloads) and wired the **Deep analysis** button from `popup/`.
- **Verified (how):**
  - `node --test extension/tests/*.test.js` — all 38 tests passed, including `classification.test.js`, `export.test.js` (JSON schema, CSV formula injection, script-free HTML escaping, zero full URLs), and `deep-analysis.test.js` (fake `chrome.debugger` attach/events/bytes aggregation, session rehydration, 5,000-record cap, 10-min idle auto-stop, `onDetach` `canceled_by_user`, error codes).
  - `node scripts/check-privacy.mjs --dir extension` passed.
  - `node scripts/build.mjs` built `dist/` and passed `check-privacy.mjs --release`.
- **Decisions/deviations (also in DECISIONS.md):**
  - ADR-017: Declared `"debugger"` in required `permissions` (Chrome disallows it in `optional_permissions`).
  - ADR-018: Used a lightweight documented eTLD+1 heuristic in `core/classification.js` with limits disclosed in the Deep analysis UI.
- **Known gaps / follow-ups:**
  - Dual local-HTTPS-server live Chrome capture was documented (`extension/tests/e2e/deep-analysis-local.mjs`) rather than executed interactively in Chrome here.
- **Next phase prerequisites:**
  - Phase 6 implements `report/` batch CLI + static report site (`report/site/`), `scripts/package.mjs` + `.github/workflows/release.yml`, final `PRIVACY_POLICY.md` + store pack, and full QA/claims audit.

### Phase 6 — Public scan report tooling & release readiness — 2026-12-06
- **Done:**
  - Implemented `report/` Go CLI & library (`report/go.mod`, `report/internal/runner/runner.go`, `report/cmd/report/main.go`) reusing `scanner/pkg/{scan,guard}` directly, with seed CSV validation, strict politeness limits (`<= 4` concurrent workers, `>= 500ms` per-registrable-domain spacing, `<= 5` hosts/s global rate), `--dry-run`, `--resume` atomic JSONL checkpointing, 3-run `inconsistent` reconciliation, and `results.json` / `results.csv` / `SUMMARY.md` outputs.
  - Added `report/METHODOLOGY.md`, `report/seeds/README.md`, and `report/seeds/sample-test.csv` (clearly marked test-only).
  - Built zero-dependency static report viewer at `report/site/` (`index.html`, `site.css`, `site.js`, `render.js`, `sample-results.json`) featuring inline SVG horizontal bar chart with accessible table/text alternative, methodology/limitations/corrections sections, downloadable JSON/CSV, and sortable category-filtered findings table.
  - Added pure Node.js ZIP packager `scripts/package.mjs` (`"package"` script in `package.json`), extended `scripts/check-privacy.mjs` with `--check-policy` verifying `PRIVACY_POLICY.md` covers every `manifest.json` permission, host permission, and content script match pattern, and added `.github/workflows/release.yml` + `go-report` / packaging checks in `.github/workflows/ci.yml` (all actions SHA-pinned).
  - Authored/updated governance & Chrome Web Store release pack: `PRIVACY_POLICY.md`, `CONTRIBUTING.md`, `README.md`, `CHANGELOG.md` (`[0.1.0] - 2026-12-06`), and `docs/store/LISTING.md`.
  - Audited scanner hardening (`docs/07` §5: distroless non-root image, `CGO_ENABLED=0`, HTTP timeouts, `MaxBytesReader`, `ErrorLog: io.Discard`, security headers, no CORS) and ran repo-wide forbidden-claims check (`docs/13`).
- **Verified (how):**
  - `scanner/`: `go vet ./...`, `go test -race -count=1 ./...` (all 6 packages passed), `staticcheck ./...`, `govulncheck ./...` ("No vulnerabilities found.") — ran outside Windows sandbox so loopback `127.0.0.1` probe tests can bind/dial locally.
  - `report/`: `go vet ./...`, `go test -race -count=1 ./...` (`runner` tests: seed validation, fake-clock politeness limits, `--resume` + `inconsistent` + CSV/JSON/Markdown writers), and `go run ./cmd/report --dry-run --seeds seeds/sample-test.csv` ("dry-run ok: validated 3 seed row(s) across 1 file(s)").
  - `extension/` & `scripts/`: `node --test extension/tests/*.test.js` (41/41 tests passed, including `report-site.test.js` and `privacy-check.test.js` policy coverage), `node scripts/check-privacy.mjs --dir extension --check-policy`, `node scripts/build.mjs`, `node scripts/check-privacy.mjs --dir dist --release --check-policy`, `node scripts/package.mjs` (`release/check-pqc-0.1.0.zip`, 62 files, 93,924 bytes).
  - Repo-wide `docs/13` forbidden-claims scan across code, UI locales, report site, README, store listing, and policies returned zero violations (only meta-references in `CONTRIBUTING.md` and `runner_test.go` test assertions).
- **Decisions/deviations (also in DECISIONS.md):**
  - ADR-019: Retained `https://scanner.check-pqc.example` as release default (`SCANNER_HOST` override supported at build time) with explicit PaaS edge-log disclosure caveat in `PRIVACY_POLICY.md` §5.
  - ADR-020: Kept `report/` as a sibling Go module reusing `scanner/pkg/{scan,guard}` and built `scripts/package.mjs` in zero-dependency Node.js.
- **Release Readiness Summary (`docs/10` §5, `docs/11` §6, open risks):**
  - **Automated checks:** Green across Go scanner (`vet`, `-race`, `staticcheck`, `govulncheck`), Go report (`vet`, `-race`, `--dry-run`), Node unit suite (41/41), privacy/policy check (dev & release), and release ZIP build (`release/check-pqc-0.1.0.zip`).
  - **Known open items before Chrome Web Store upload (`docs/11` §2 & §6):**
    1. ~~Deploy `scanner/` to Render or Cloud Run~~ — **Done (`2026-12-07`):** deployed `check-pqc-scanner` on Render (`https://check-pqc-scanner.onrender.com`), updated `extension/manifest.json`, `extension/src/shared/constants.js`, `PRIVACY_POLICY.md`, `SECURITY.md`, `docs/store/LISTING.md`, and `docs/DECISIONS.md` (`ADR-019`), and rebuilt `dist/` + `release/check-pqc-0.1.0.zip` passing `--strict-store`.
    2. ~~Replace placeholder maintainer contact email~~ — **Done (`2026-12-07`):** updated to `ayushraj040506@gmail.com` across `SECURITY.md`, `PRIVACY_POLICY.md`, and `docs/store/LISTING.md`.
    3. Commit & push the updated release files to GitHub (`https://github.com/AyushRaj-456/pqc-check`) so `PRIVACY_POLICY.md` reflects the live scanner URL and contact email, capture the `1280×800` screenshots + `440×280` promo tile from Chrome (`docs/store/LISTING.md` §6), and run one quick smoke-test loading `dist/` unpacked against `https://check-pqc-scanner.onrender.com` before uploading `release/check-pqc-0.1.0.zip` to the Chrome Web Store.
  - **Post-release checklist (`docs/11` §6):**
    - Monitor scanner `/healthz` and `/metrics` aggregate counters (ensure rate-limit/429s stay healthy without unexpected spikes).
    - Verify `PRIVACY_POLICY.md` URL remains reachable without login for Chrome Web Store compliance.
    - Schedule periodic re-runs of `report/cmd/report` (with a human-reviewed seed CSV) to publish updated snapshots in `report/site/`.
    - Track Chrome releases and update `MIN_READY_CHROME_MAJOR` / `fix-guides.json` only after verifying official upstream docs.
