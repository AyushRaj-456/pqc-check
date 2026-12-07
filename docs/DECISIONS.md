# Decisions (ADR log)

Format: **ID — Title** · Status · Date · Context · Decision · Consequences. Agents append new decisions and any corrections to technical assumptions here.

## ADR-001 — Chrome-only, scanner-backed passive status
- **Status:** Accepted
- **Context:** Chrome's extension APIs do not expose TLS handshake details. Firefox exposes key exchange group locally, but the target is Chrome.
- **Decision:** Passive status comes from a small Go scanner (hostname-only). Real per-request data comes from opt-in Deep analysis via `chrome.debugger`.
- **Consequences:** Needs a hosted service; badge says "site supports…" not "your connection used…".

## ADR-002 — No tunnel/proxy
- **Status:** Accepted
- **Context:** A tunnel only protects the first hop, shifts trust to an exit server, overlaps with PQ VPNs, and requires a helper app.
- **Decision:** Out of scope permanently for this product.

## ADR-003 — Hostname-only data flow; no third-party hostnames to the scanner in v1
- **Status:** Accepted
- **Decision:** Only the top-level page hostname may be sent. Third-party analysis is local (Deep analysis).

## ADR-004 — Content script discovers hostname; minimal permissions
- **Status:** Accepted
- **Decision:** `storage` + scanner host + content scripts; `debugger` optional where allowed. Avoid `tabs`/`webNavigation`.

## ADR-005 — Warn on long-lived data, not passwords (default)
- **Status:** Accepted
- **Decision:** Warning targets government IDs, financial, health, ID-document uploads. Password warning is opt-in.

## ADR-006 — Go for the scanner; zero-dependency JS for the extension
- **Status:** Accepted
- **Decision:** Go standard library `crypto/tls` supports X25519MLKEM768 (Go 1.24+). Extension has no runtime dependencies.

## ADR-007 — Probe design
- **Status:** Accepted
- **Decision:** Probe A offers only X25519MLKEM768 (TLS 1.3); Probe B is a classical baseline. Certificate verification off for probes (capability measurement only).

## ADR-008 — Product name: "Check PQC: Post-Quantum Site Check"
- **Status:** Accepted
- **Context:** The working title was "PQ Lens". The owner chose a more descriptive name.
- **Decision:** Full name **Check PQC: Post-Quantum Site Check**; short name **Check PQC**; slug `check-pqc` (repo folder, release zip `check-pqc-<version>.zip`). Full name in manifest `name`, store listing, README title and onboarding heading; short name in running copy, badge tooltip and popup. Icon motif is a plain ring with a state glyph (no shield imagery).
- **Consequences:** All docs and prompts were updated from the old name. Any code, string, export (`"tool"` field), file name or policy text still saying "PQ Lens"/`pq-lens` is a bug. The name must not be combined with claims that imply protection (doc 13).

## Open items for the agent to resolve and record
- Final scanner host choice and its logging behaviour (doc 11 §2).

## ADR-009 — Public `pkg/guard` and `pkg/scan` packages for `report/` reuse
- **Status:** Accepted · **Date:** 2026-12-05
- **Context:** `docs/04-SCANNER-SPEC.md` §9 suggested `internal/{guard,scan}` inside `scanner/`, while `docs/02-ARCHITECTURE.md` and `docs/09-PUBLIC-SCAN-REPORT.md` require `report/` to reuse the `scan` and `guard` packages. In Go, `internal/` directories inside `scanner/` cannot be imported from outside `scanner/`.
- **Decision:** Keep `scanner/go.mod` in `scanner/` (preserving clean Docker builds from `scanner/`) and expose `scanner/pkg/guard` and `scanner/pkg/scan` as public packages, while keeping service-only packages under `scanner/internal/{api,cache,limit}`.
- **Consequences:** `report/` can import `github.com/check-pqc/check-pqc/scanner/pkg/guard` and `.../pkg/scan` directly via `go.work` or a local `replace` directive without duplicating SSRF or probe logic.

## ADR-010 — Minimum Go 1.25 for `tls.ConnectionState.CurveID` and `crypto/tls` error classification
- **Status:** Accepted · **Date:** 2026-12-05
- **Context:** ADR-006 listed Go 1.24+ for `X25519MLKEM768`. Compiling with Go 1.27.4 showed `tls.ConnectionState.CurveID` requires `go 1.25` or later in `go.mod`. In addition, Go's `crypto/tls` returns peer-sent TLS alerts over TCP as `*net.OpError{Op: "remote error"}` (`tls.AlertError` is only wrapped for QUIC), and a plain TCP echo server echoing the ClientHello triggers `"tls: received unexpected handshake message of type *tls.clientHelloMsg..."`.
- **Decision:** Set `go 1.25` in `scanner/go.mod` and pin Go `1.27.4` in `.github/workflows/ci.yml` (`golang:1.27-alpine` in `scanner/Dockerfile`). Classify both `tls.AlertError` and `*net.OpError{Op: "remote error"}` as `error` (`tls_alert`), and `tls.RecordHeaderError`, `io.EOF`/`io.ErrUnexpectedEOF`, and unexpected-handshake-message echo failures as `no_tls` (`not_tls`).
- **Consequences:** Probe classification matches all local server cases in `docs/10-TESTING-AND-QA.md` §2 without heuristic guesswork.

## ADR-011 — Zero third-party Go dependencies in `scanner/`
- **Status:** Accepted · **Date:** 2026-12-05
- **Context:** `docs/07-SECURITY-AND-PRIVACY.md` §5 requires keeping dependency count near zero.
- **Decision:** Implemented LRU+TTL+singleflight (`internal/cache`), salted HMAC token-bucket rate limiting and semaphore (`internal/limit`), and HTTP API (`internal/api`) using the Go standard library exclusively.
- **Consequences:** Zero external dependencies in `scanner/go.mod`, no `go.sum` supply-chain surface, and clean `govulncheck`.

## ADR-012 — Chrome 131 verified for default X25519MLKEM768; manifest floor Chrome 102
- **Status:** Accepted · **Date:** 2026-12-05
- **Context:** `docs/03-EXTENSION-SPEC.md` §8 noted Chrome 131 as believed minimum for default hybrid ML-KEM (`X25519MLKEM768`, codepoint `0x11EC`) and requested verification against official release notes. Google Security Blog ("A new path for Kyber on the web", 2024-09-13) and Chrome Status confirm Chrome 131 switched default PQ key agreement from draft Kyber (`0x6399`) to standardized `X25519MLKEM768` (`0x11EC`).
- **Decision:** Set `MIN_CHROME_PQ_VERSION = 131` in `extension/src/core/version.js` (non-Chrome forks and iOS `CriOS/` report `"unknown"`). Set `minimum_chrome_version: "102"` in `extension/manifest.json` (minimum for `chrome.storage.session`) so users on older Chrome versions can still install the extension and see the "may be out of date — update Chrome" browser check row.
- **Consequences:** Browser readiness accurately reflects `X25519MLKEM768` support without blocking older Chrome users from seeing the upgrade guidance.

## ADR-013 — Placeholder production scanner origin until deployment
- **Status:** Proposed · **Date:** 2026-12-05
- **Context:** The scanner service has not yet been deployed to a public HTTPS host (`docs/11-DEPLOYMENT-AND-RELEASE.md`).
- **Decision:** Set `PROD_SCANNER_BASE_URL` to `https://scanner.check-pqc.example` in `extension/src/shared/constants.js` and `extension/manifest.json`, while dev `extension/` defaults to `http://localhost:8080` (`IS_RELEASE_BUILD = false`) and `scripts/build.mjs` strips `http://localhost:8080/*` and sets `IS_RELEASE_BUILD = true` in `dist/`.
- **Consequences:** Local unpacked development works out of the box against `go run ./cmd/scanner`; `PROD_SCANNER_BASE_URL` and `manifest.json` must be updated to the deployed HTTPS origin in Phase 6 before Web Store submission.

## ADR-014 — Shared classic/ESM scoring module and reviewed Esc-key privacy allow-list entry
- **Status:** Accepted · **Date:** 2026-12-05
- **Context:** Chrome MV3 manifest `content_scripts` execute as classic scripts (cannot use static `import`/`export` without `web_accessible_resources` or a bundler), while `node --test` imports `core/scoring.js` as an ES module. Additionally, `banner.js` needs an `Escape` key handler on `document` while open so keyboard users can dismiss the banner without moving focus out of the active field, whereas `docs/07-SECURITY-AND-PRIVACY.md` §4 flags `addEventListener('keydown', ...)` unless explicitly allow-listed.
- **Decision:** Keep all pure scoring logic in `extension/src/core/scoring-lib.js` (loaded as a classic content script in `manifest.json` and immediately cleaned off `globalThis` by `content.js`) and re-export it via `extension/src/core/scoring.js` for ESM consumers/tests. Add one reviewed entry in `scripts/privacy-allowlist.json` for `src/content/banner.js` requiring `event.isTrusted && event.key === "Escape"` and `maxOccurrences: 1`. Kept `docs/05` thresholds (`strict: 5`, `balanced: 8`, `relaxed: 10`) unchanged as the fixture gate passed directly.
- **Consequences:** Zero code duplication, zero `web_accessible_resources`, and strict enforcement against any unallowlisted key/input listener in `src/content/**`.

## ADR-015 — Verified fix-guide directives and bundled JSON loading
- **Status:** Accepted · **Date:** 2026-12-05
- **Context:** Phase 4 requires `extension/data/fix-guides.json` with snippets verified against official documentation for nginx (OpenSSL 3.5+), Apache (`mod_ssl`), Caddy/Go, and CDNs, plus reading `fix-guides.json` from the popup across Chrome 102+.
- **Decision:** Verified `ssl_ecdh_curve X25519MLKEM768:X25519:prime256v1` against `nginx.org` (`ngx_http_ssl_module`), `SSLOpenSSLConfCmd Groups X25519MLKEM768:X25519:prime256v1` against `httpd.apache.org` (`mod_ssl`), `tls { curves x25519mlkem768 x25519 secp256r1 }` against `caddyserver.com`, and Go 1.24+ `crypto/tls.X25519MLKEM768` against Go stdlib. Added a strict allow-list entry in `scripts/privacy-allowlist.json` for `src/popup/popup.js` permitting `fetch(chrome.runtime.getURL("data/fix-guides.json"))` only (local bundle read, zero network requests).
- **Consequences:** Works on Chrome 102+ without requiring newer JSON module import attributes while preserving `check-privacy.mjs` enforcement against arbitrary `fetch()` calls.

## ADR-016 — Dev-only Playwright E2E suite
- **Status:** Accepted · **Date:** 2026-12-05
- **Context:** `docs/10-TESTING-AND-QA.md` §4 specifies Playwright E2E scenarios for the unpacked extension, while `AGENTS.md` forbids shipping runtime dependencies.
- **Decision:** Keep Playwright out of `package.json` runtime/shipped dependencies and provide a standalone dev-only runner at `extension/tests/e2e/extension.e2e.mjs` (excluded from `dist/` by `scripts/build.mjs`), runnable on demand via `npm install --no-save playwright && node extension/tests/e2e/extension.e2e.mjs`.
- **Consequences:** Zero shipped or lockfile dependency bloat while keeping repeatable E2E scenarios ready for interactive/CI-headed runs.

## ADR-017 — `debugger` declared as a required permission (not optional)
- **Status:** Accepted · **Date:** 2026-12-05
- **Context:** `docs/08-DEEP-ANALYSIS-SPEC.md` §2 requested verifying whether `debugger` may be declared in `optional_permissions`. Official Chrome Extensions documentation (`developer.chrome.com/docs/extensions/reference/api/permissions`) explicitly lists `"debugger"` under *"Permissions that cannot be specified as optional"*.
- **Decision:** Declare `"debugger"` in `"permissions"` alongside `"storage"` in `extension/manifest.json` (`permissions: ["storage", "debugger"]`). Keep `chrome.debugger.attach()` strictly opt-in on explicit user gesture in Deep analysis, and document both permissions honestly in onboarding, options, and store-listing notes.
- **Consequences:** Chrome displays the `debugger` permission warning at install time rather than at runtime; no code ever attaches the debugger without an explicit Start click.

## ADR-018 — Registrable-domain heuristic for Deep analysis party labelling
- **Status:** Accepted · **Date:** 2026-12-05
- **Context:** `docs/08-DEEP-ANALYSIS-SPEC.md` §5 requires labelling origins as first-party vs third-party without adding runtime dependencies or bloating the bundle with a full Public Suffix List unless warranted.
- **Decision:** Implemented a lightweight, deterministic eTLD+1 heuristic in `extension/src/core/classification.js` (handling IPv4/IPv6/localhost as exact hosts, common two-level public suffixes such as `.co.in`, `.gov.in`, `.nic.in`, `.ac.in`, `.co.uk`, `.org.uk`, `.gov.uk`, `.com.au`, `.co.jp`, `.com.br`, `.com.sg`, `.com.cn`, and standard 2-label domains otherwise) and documented its limitations in the Deep analysis UI help note.
- **Consequences:** Zero bundle bloat and zero external dependencies; multi-level regional suffixes outside the built-in table are treated as 2-label suffixes, which is clearly disclosed to developers.

## ADR-019 — Public scanner host origin & hosting-log disclosure
- **Status:** Accepted (pending live deployment URL override) · **Date:** 2026-12-06
- **Context:** Release builds require a fixed single `https://` scanner origin in `dist/manifest.json` (`docs/11-DEPLOYMENT-AND-RELEASE.md` §2), and `PRIVACY_POLICY.md` must honestly describe both scanner application memory behaviour and PaaS edge logs (`docs/07-SECURITY-AND-PRIVACY.md` §6).
- **Decision:** Keep `https://scanner.check-pqc.example` as the release build default in `extension/manifest.json` and `scripts/build.mjs` (overridable via `SCANNER_HOST=https://...` at release build time without modifying tracked defaults). Document in `PRIVACY_POLICY.md` §5 and `scanner/deploy/README.md` that the Go scanner writes zero hostnames or client IPs to disk or application logs (`ErrorLog: io.Discard`, in-memory LRU cache <= 6h, salted in-memory rate-limit hashes), while any PaaS edge proxy (Render or Google Cloud Run) logs metadata outside the container according to that host's retention settings and must be pinned in `PRIVACY_POLICY.md` when deployed.
- **Consequences:** Prevents accidental release of an extension pointing to an unreviewed endpoint; `scripts/check-privacy.mjs --dir dist --release --check-policy` enforces that `dist/manifest.json`'s `host_permissions` origin matches `PRIVACY_POLICY.md`.

## ADR-020 — Report runner politeness & zero-dependency ZIP packager
- **Status:** Accepted · **Date:** 2026-12-06
- **Context:** Phase 6 requires both a public batch scan CLI (`report/`) reusing `scanner/pkg/{scan,guard}` and reproducible extension release `.zip` packaging (`scripts/package.mjs`) without adding external dependencies.
- **Decision:** Created `report/` as a separate Go module referencing `../scanner` via a local `replace` directive, implementing bounded concurrency (`<= 4`), per-registrable-domain spacing (`>= 500ms`), global rate cap (`<= 5 hosts/s`), atomic JSONL checkpointing (`--resume`), 3-run `inconsistent` reconciliation, and synthetic-tested outputs (`results.json`, `results.csv`, `SUMMARY.md`). Implemented `scripts/package.mjs` using pure Node.js (`zlib.deflateRawSync` + CRC32 + central directory) to write `release/check-pqc-<version>.zip` from `dist/` with POSIX forward slashes.
- **Consequences:** Zero npm/Go dependency bloat; Windows and Linux CI produce store-compatible ZIP archives reproducibly using only Node 22.
