# 02 — Architecture

## 1. Components
```
┌────────────────────────── Chrome ──────────────────────────┐
│  Web page (any http/https site)                            │
│    └─ Content script (top frame only)                      │
│         • sends hostname to service worker                 │
│         • detects sensitive fields (attributes only)       │
│         • shows warning banner (Shadow DOM)                │
│                │  chrome.runtime messages                  │
│  Service worker (background)                               │
│    • per-tab status state (chrome.storage.session)         │
│    • local cache + settings (chrome.storage.local)         │
│    • scan client → Scanner API (hostname only)             │
│    • badge/icon updates, weekly counters                   │
│    • Deep analysis controller (chrome.debugger, on demand) │
│  Popup / Options / Onboarding pages                        │
└───────────────────────────┬────────────────────────────────┘
                            │ HTTPS GET /v1/scan?host=…
                   ┌────────▼─────────┐
                   │  Go scanner      │  TLS handshake probes to host:443
                   │  (stateless,     │  • PQ-only probe (X25519MLKEM768)
                   │   in-mem cache)  │  • classical baseline probe
                   └──────────────────┘
        ┌────────────────────────────────┐
        │ report/ CLI (offline batch)    │ reuses scanner's scan package
        └────────────────────────────────┘
```

## 2. Key design decisions (see `DECISIONS.md`)
- **Chrome extensions cannot read TLS handshake details** through normal APIs, so passive status comes from a **scanner service**; the real negotiated group is available only via opt-in **Deep analysis** (`chrome.debugger`).
- **Hostname-only** data flow; **no third-party hostnames** are sent to the scanner in v1 (third-party analysis happens locally through Deep analysis).
- **Content script drives hostname discovery** (not `tabs`/`webNavigation`) to avoid extra permission warnings and keep the permission set small.
- **Service worker is ephemeral:** all state lives in `chrome.storage`; no reliance on globals.

## 3. Sequence: page load → badge
1. Content script runs at `document_idle` in the top frame; sends `{type:"PAGE_HOST", host, scheme}` to the service worker.
2. Service worker decides: skip (non-http(s), private/local host, ignored, disabled) → set `off`/`unknown` and stop; or continue.
3. For `http:` pages: status `no_tls` immediately, no scan.
4. For `https:` pages: look up local cache. Fresh hit → use it. Miss/stale → set badge `checking`, call scanner.
5. Store result in cache and in `storage.session[tabId]`; update badge/icon; reply to content script with the status.
6. Popup reads `storage.session[tabId]` when opened; "Rescan" bypasses cache.

## 4. Sequence: sensitive field warning
1. Content script scans the DOM for candidate fields (debounced, with a `MutationObserver` for dynamic forms) using **attributes/labels only**.
2. On first `focusin` of a flagged field: asks service worker for status (`GET_STATUS`).
3. If status ∈ {`classical`, `no_tls`} and site not ignored and settings allow: render banner once.
4. Dismiss / "don't warn here" messages go to the service worker to persist.

## 5. Sequence: Deep analysis
1. User clicks "Start deep analysis" in the popup (explicit gesture) → request `debugger` permission if optional → `chrome.debugger.attach` to that tab → `Network.enable`.
2. Collect `Network.responseReceived` (security details) and `Network.loadingFinished` (bytes); aggregate per origin.
3. Popup shows live table; user can export or stop (detach). Auto-detach on idle timeout and when tab closes.

## 6. Repository layout
```
check-pqc/
├─ AGENTS.md
├─ README.md
├─ PRIVACY_POLICY.md
├─ docs/                      (this pack)
├─ extension/
│  ├─ manifest.json
│  ├─ assets/icons/           (16/32/48/128 per state + SVG sources)
│  ├─ data/fix-guides.json    (site-owner snippets; data, not code)
│  ├─ _locales/en/messages.json  (i18n-ready strings)
│  ├─ src/
│  │  ├─ background/          service-worker.js, scan-client.js, cache.js, badge.js,
│  │  │                       settings.js, tab-state.js, counters.js, deep-analysis.js
│  │  ├─ content/             content.js, detector.js (DOM→descriptors), banner.js
│  │  ├─ core/                pure logic: verdict.js, scoring.js, hostrules.js, version.js
│  │  ├─ popup/               popup.html/.css/.js
│  │  ├─ options/             options.html/.css/.js
│  │  ├─ onboarding/          onboarding.html/.css/.js
│  │  └─ shared/              constants.js, messages.js, storage-schema.js
│  └─ tests/                  node:test unit tests for core/ and background logic
├─ scanner/
│  ├─ go.mod
│  ├─ cmd/scanner/main.go
│  ├─ internal/{api,scan,guard,cache,limit}/
│  ├─ Dockerfile
│  └─ deploy/                 free-host config examples
├─ report/
│  ├─ cmd/report/main.go
│  ├─ seeds/                  CSV input format + README (no hard-coded claims)
│  ├─ site/                   static summary page (GitHub Pages)
│  └─ METHODOLOGY.md
├─ scripts/                   build.mjs, package.mjs, check-privacy.mjs
└─ .github/workflows/         ci.yml, release.yml
```

## 7. Cross-cutting concerns
- **Error handling:** every failure maps to a user-visible *neutral* state ("couldn't check"), never to a security claim.
- **Time:** all TTLs in constants; clock via injectable function for tests.
- **Configuration:** scanner base URL in `shared/constants.js`; `scripts/build.mjs` strips dev-only host permissions from the production manifest.
- **Observability:** none beyond local console debug (gated by a dev flag). No remote logging.
