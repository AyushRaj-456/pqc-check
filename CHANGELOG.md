# Changelog

All notable changes to **Check PQC: Post-Quantum Site Check** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-06

### Added
- Repository skeleton matching `docs/02-ARCHITECTURE.md` (`scanner/`, `extension/`, `report/`, `scripts/`, `docs/`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`).
- Project documentation and governance files: `AGENTS.md`, `LICENSE` (MIT), `SECURITY.md`, `PRIVACY_POLICY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `README.md`, and `docs/store/LISTING.md`.
- Go scanner service (`scanner/`) implementing `GET /v1/scan`, `GET /healthz`, and `GET /v1/version`:
  - Two-probe TLS 1.3 `X25519MLKEM768` + classical baseline check (`scanner/pkg/scan`).
  - Strict SSRF guard with hostname validation, private/reserved CIDR filtering including IPv4-mapped IPv6, IP pinning, and port-443 enforcement (`scanner/pkg/guard`).
  - In-memory LRU+TTL cache with singleflight deduplication and 60s per-host cooldown (`scanner/internal/cache`).
  - Salted per-client token-bucket rate limiter and global concurrency cap (`scanner/internal/limit`).
  - HTTP server with security headers, no CORS, request size/timeout bounds, privacy-safe aggregate logging, and graceful shutdown (`scanner/internal/api`, `scanner/cmd/scanner`).
- Multi-stage `scanner/Dockerfile` (non-root, `CGO_ENABLED=0`, distroless) and `scanner/deploy/` examples for Render and Google Cloud Run.
- Chrome MV3 extension core (`extension/`):
  - `manifest.json` (`storage` and `debugger` permissions; dev vs release host-permission split) and `_locales/en/messages.json` copy.
  - Ring-motif SVG sources and 16/32/48/128 PNG state icons (`pq`, `classical`, `no_tls`, `unknown`, `off`).
  - Pure `core/` modules (`hostrules.js`, `version.js` checking Chrome 131+, `verdict.js`).
  - Stateless background service worker (`service-worker.js`, `scan-client.js`, `cache.js`, `tab-state.js`, `badge.js`, `settings.js`), top-frame `content.js`, and accessible light/dark `popup/`.
- Zero-dependency `scripts/check-privacy.mjs` (including `--check-policy` coverage), `scripts/build.mjs` (`dist/`), `scripts/package.mjs` (`release/`), `scripts/generate-icons.mjs`, `node:test` unit suite (`extension/tests/`), and CI/release workflows.
- Phase 3 sensitive-field warning:
  - Pure attribute-only scoring (`core/scoring-lib.js`, `core/scoring.js`) with India/global dictionaries, weak-signal corroboration, and 93 labelled fixtures passing the precision/recall gate.
  - Content-script `detector.js` (`focusin` + debounced `MutationObserver`, never reading values/inputs) and Shadow DOM `banner.js` (static i18n copy, `isTrusted` checks, Esc-to-dismiss, no focus stealing).
  - Service worker `DISMISS_BANNER` (`page` / `site` `mutedWarningHosts` persistence), extended `check-privacy.mjs` + `privacy-allowlist.json`, and non-shipped `extension/tests/demo/` test pages.
- Phase 4 UX, settings, onboarding, weekly score, and fix guides:
  - Options page (`src/options/`) with General, Warnings, Sites (ignore/mute lists), Data (clear cache/counters, local summary), and About, plus `SETTINGS_CHANGED` live tab re-evaluation and v0->v1 settings migration.
  - 3-step first-run Onboarding page (`src/onboarding/`) opened on fresh install.
  - Popup "Ignore this site" / "Turn on here" (`SET_HOST_IGNORED`), ISO-week local browsing score (`core/counters.js`, `>= 5` loads, 12-week retention, no hostnames), and verified site-owner fix guides (`data/fix-guides.json`) for `classical` sites.
  - Full accessibility & i18n pass (`_locales/en/messages.json`), `docs/13` copy audit test, and dev-only Playwright E2E suite (`extension/tests/e2e/`).
- Phase 5 Deep analysis (developer mode):
  - Pure `core/classification.js` (case-insensitive `MLKEM` hybrid/pure detection, `classical`/`no_tls`/`n/a`/`unknown`, eTLD+1 heuristic, classical-by-bytes-desc ranking) and `core/export.js` (JSON, formula-safe CSV, script-free printable HTML).
  - Stateless `background/deep-analysis.js` (`chrome.debugger` CDP `Network` capture, immediate origin-only URL reduction, 5,000-record cap, `storage.session` rehydration, 10-min idle auto-stop, `onDetach`/tab-close cleanup).
  - Dedicated Deep analysis UI (`src/deep/`) linked from the popup.
- Phase 6 Public scan report tooling & release readiness:
  - `report/` Go module (`report/cmd/report`, `report/internal/runner`) reusing `scanner/pkg/{scan,guard}`, politeness limits, `--dry-run`, `--resume`, multi-run `inconsistent` logic, `results.json`/`results.csv`/`SUMMARY.md` writers, `report/METHODOLOGY.md`, and `report/seeds/README.md` + `sample-test.csv`.
  - Zero-dependency static report site (`report/site/`) with inline SVG charts, text alternatives, sortable findings table, methodology/limitations/corrections, and unit tests (`extension/tests/report-site.test.js`).
