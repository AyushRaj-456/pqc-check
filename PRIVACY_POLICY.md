# Privacy Policy — Check PQC: Post-Quantum Site Check

**Effective date:** 2026-12-07  
**Contact:** `ayushraj040506@gmail.com`  
**Repository:** `https://github.com/AyushRaj-456/pqc-check`

Check PQC: Post-Quantum Site Check ("Check PQC") is built around **local-first processing, zero telemetry, and minimal data collection**.

## 1. What Data Leaves Your Device

- **Eligible HTTPS page hostnames only:** When you visit an `https://` website that is not on your ignore list (and when the extension is enabled), the extension sends **only the hostname** (`GET /v1/scan?host=<hostname>`) to the configured scanner service (`https://check-pqc-scanner.onrender.com` in release builds; `http://localhost:8080` in local development builds).
- **What is never sent:** Full URLs, paths, query strings, cookies, page contents, form field labels, typed input values, uploaded files, and third-party subresource hostnames are **never** sent to the scanner.
- **Skipped automatically without network requests:** `http://` pages (checked locally as unencrypted), `chrome://`, `file://`, `about:`, `localhost`, local/private network names (`.local`, `.lan`, `.internal`, `.home.arpa`), IP addresses, and sites in your ignore list.

## 2. What Data Is Stored Locally in Chrome

Using the Chrome `storage` permission (`chrome.storage.local` and `chrome.storage.session`):

- **Scan result cache (`chrome.storage.local`):** Caches `host -> status` locally (TTL 5 minutes to 24 hours, capped at 500 entries) to reduce repeat lookups. You can clear this at any time in Settings.
- **Settings (`chrome.storage.local`):** Your toggles, sensitivity level, ignore list, and muted-warning list.
- **Weekly counters (`chrome.storage.local`):** Aggregate per-ISO-week status counts (`pq_hybrid`, `classical`, `no_tls`, `unknown`) retained for 12 weeks. **No hostnames or URLs are stored in counters.**
- **Tab state & Deep analysis (`chrome.storage.session`):** Per-tab status and (if you start Deep analysis) per-origin TLS summaries are kept in session memory only and cleared when the tab or browser closes.

## 3. Sensitive-Field Detection (Never Reads User Input)

The content script runs on `https://*/*` and `http://*/*` pages solely to read the top-frame hostname, inspect form field **attributes and visible label text** locally in memory, and display a non-blocking warning banner when appropriate. It **never** reads `.value`, `.files`, `FormData`, clipboard contents, or keystrokes, and makes **no** network requests.

## 4. Deep Analysis (`debugger` Permission)

Check PQC declares the Chrome `debugger` permission (`chrome.debugger` cannot be declared optional in Chrome MV3). It is **never attached automatically**. Only when you explicitly click **Start** in Deep analysis does Chrome attach to the active tab and display its `"debugging this browser"` banner. Captured requests are reduced to **origins only** (`scheme://host[:port]`) locally in session storage; exported JSON, CSV, and HTML files are saved only to your device when you click Export.

## 5. Scanner Service Data Handling

- **Zero persistent logs:** The Go scanner service does not write hostnames, client IP addresses, or query strings to application logs or disk.
- **In-memory only:** Host scan results are cached in memory for up to 6 hours; per-client rate limiting hashes client IPs in memory using a per-process random salt. All scanner memory is cleared on restart.
- **Hosting provider edge logs:** The public scanner (`https://check-pqc-scanner.onrender.com`) is hosted on Render as a free web service. While the `check-pqc-scanner` container writes zero hostnames, query strings, or client IPs to application logs or disk, Render's platform edge proxy sits in front of the container and may temporarily record standard HTTP request metadata outside our container under Render's platform log-retention policy.

## 6. No Telemetry, Analytics, or Data Sale

Check PQC contains **no** analytics, crash reporting, tracking cookies, ads, or third-party data sharing, and we do not sell or transfer user data.
