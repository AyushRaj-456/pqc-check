# Check PQC: Post-Quantum Site Check

**Check PQC** shows whether a website's server supports **TLS 1.3 post-quantum hybrid key exchange (`X25519MLKEM768`)** and alerts you just before sharing long-term sensitive data on sites that don't.

> **Honest scope:** Check PQC shows what a site's server supports as observed by the scanner. It does **not** add encryption, upgrade your connection, or make a site safe. It checks **key exchange only** — certificates are still classical everywhere today.

## Features

- **Per-tab toolbar badge & instant popup verdict:** Distinct text + ring-motif icon + colour (`PQ` / `!` / `×` / `?` / `…` / off), browser readiness check (Chrome 131+), connection details, local cache, and **Ignore this site** / **Turn on here** controls.
- **Just-in-time sensitive-data warning:** Inspects field **attributes and visible labels only** (never reads typed values, files, or keystrokes) and shows one calm, non-blocking Shadow DOM banner when focusing a government ID, financial, health, or ID-upload field on a `classical` or `no_tls` site.
- **Local weekly score & site-owner fix guides:** Tracks aggregate ISO-week status counts locally (no hostnames) and offers verified nginx (OpenSSL 3.5+), Apache, Caddy/Go, and CDN snippets on classical sites.
- **Deep analysis (developer mode):** Opt-in, on-demand per-tab `chrome.debugger` inspection showing the real negotiated key-exchange group per origin, first/third-party ranking, and JSON/CSV/printable-HTML exports — all processed locally.
- **Public scan report tooling (`report/`):** Polite, rate-limited Go CLI and static report site for measuring public domain lists across repeated runs.

## Screenshots

- _Popup verdict (PQ supported / Classical only)_ — `docs/store/screenshots/01-popup.png` *(placeholder — capture before store upload)*
- _Just-in-time sensitive-data warning banner_ — `docs/store/screenshots/02-banner.png` *(placeholder)*
- _Deep analysis per-origin ranking table_ — `docs/store/screenshots/03-deep-analysis.png` *(placeholder)*
- _Options & local weekly score_ — `docs/store/screenshots/04-options.png` *(placeholder)*

## Installing the Extension

- **Chrome Web Store:** _(Link pending submission — see [`docs/store/LISTING.md`](docs/store/LISTING.md))._
- **From GitHub Releases / Unpacked (Developer Mode):**
  1. Download `check-pqc-<version>.zip` from GitHub Releases and unzip it (or run `node scripts/build.mjs` locally to build `dist/`).
  2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the unzipped `dist/` folder (or `extension/` when testing against a local scanner on `http://localhost:8080`).

## Privacy Summary

- Only the hostname of eligible `https://` top-level pages is sent to the scanner (`GET /v1/scan?host=<hostname>`).
- `http://`, `chrome://`, `file://`, `localhost`, private networks, IP addresses, and ignored sites never trigger scanner requests.
- Nothing you type is ever read, stored, or transmitted; zero analytics, telemetry, or cookies.
- See the full [`PRIVACY_POLICY.md`](PRIVACY_POLICY.md).

## How the Scanner Works & Self-Hosting

The stateless Go scanner ([`scanner/`](scanner/README.md)) enforces strict SSRF defences (`pkg/guard`: DNS hostname validation, non-public CIDR filtering including IPv4-mapped IPv6, single-shot DNS + IP pinning, port 443 only) and performs two TLS handshakes (`pkg/scan`):

1. **Probe A:** TLS 1.3 offering `X25519MLKEM768` only (`pq_hybrid` if accepted).
2. **Probe B:** Classical TLS 1.2+ baseline (`X25519` / `P-256`) if Probe A fails (`classical`, `no_tls`, `unreachable`, or `error`).

See [`scanner/README.md`](scanner/README.md) and [`scanner/deploy/README.md`](scanner/deploy/README.md) for local startup, Docker build (`scanner/Dockerfile`), and Render / Google Cloud Run examples.

## Public Scan Report

See [`report/METHODOLOGY.md`](report/METHODOLOGY.md), [`report/seeds/README.md`](report/seeds/README.md), and [`report/site/index.html`](report/site/index.html) for the reproducible batch scanner CLI and static report viewer.

## Security & License

- Security vulnerability reporting: [`SECURITY.md`](SECURITY.md)
- Contributing guide: [`CONTRIBUTING.md`](CONTRIBUTING.md)
- License: [MIT](LICENSE)
