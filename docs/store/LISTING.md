# Chrome Web Store Listing & Assets Pack

All copy follows `docs/13-GLOSSARY-AND-CLAIMS.md` and `docs/11-DEPLOYMENT-AND-RELEASE.md` §5.

## 1. Store Listing Copy

- **Name:** `Check PQC: Post-Quantum Site Check`
- **Short name:** `Check PQC`
- **Category:** Privacy & Security (secondary: Developer Tools)
- **Language:** English
- **Privacy Policy URL (for Store Dashboard):** `https://github.com/AyushRaj-456/pqc-check/blob/main/PRIVACY_POLICY.md`
- **Support / Homepage URL:** `https://github.com/AyushRaj-456/pqc-check`
- **Maintainer Contact Email:** `ayushraj040506@gmail.com`
- **Store Icon (`128×128`):** `docs/store/assets/icon-128.png`

### Short Description (127 / 132 chars)
> See whether a site supports post-quantum key exchange, and get a heads-up before sharing long-term sensitive data where it doesn't.

### Detailed Description
Check PQC: Post-Quantum Site Check shows whether websites you visit support **TLS 1.3 post-quantum hybrid key exchange (`X25519MLKEM768`)** and warns you before you enter long-term sensitive data (government IDs, financial details, health identifiers, or identity-document uploads) on sites that use classical key exchange only or plain HTTP.

**Important scope and limitations:**
Check PQC shows what a site's server supports as observed by our scanner; **it does not add encryption, upgrade your connection, or make a site safe.** It checks **key exchange only** — certificates are not yet post-quantum anywhere today. Your own connection also depends on using an up-to-date browser (Chrome 131+ offers `X25519MLKEM768` by default).

**Features:**
- Instant per-tab status badge (`PQ`, `!`, `×`, `?`, or off) with distinct icon shapes and accessible contrast
- Plain-language verdict popup with "What this does and doesn't mean", browser readiness check, and site-owner server snippets (nginx, Apache, Caddy/Go, CDN)
- Non-blocking warning banner when focusing long-term sensitive form fields on classical or unencrypted sites — inspects attributes and labels locally only, **never** reads what you type
- Opt-in **Deep analysis** developer mode using `chrome.debugger` to inspect the actual negotiated key exchange group per origin (including third-party resources) and export JSON, CSV, or printable HTML locally
- Zero telemetry, zero ads, zero tracking, and an open-source codebase

## 2. Single Purpose Statement (`docs/07` §7)
> Show whether websites support post-quantum key exchange and warn before sensitive data is entered on sites that don't.

## 3. Permission Justifications

| Permission | Justification for Chrome Web Store Review |
|---|---|
| Content script (`https://*/*`, `http://*/*`) | Needed to read the top-level hostname of the active page, inspect form field attributes and visible labels locally before the user types, and show a non-blocking warning banner when applicable. Typed values, files, and keystrokes are never read or transmitted. |
| `storage` | Stores user preferences, ignore/mute lists, local scan cache, weekly aggregate counts (no hostnames), and ephemeral tab/deep-analysis session state locally on the user's device. |
| `debugger` | Declared as a required permission because Chrome MV3 does not allow `"debugger"` in `optional_permissions`. Never attached automatically; used **only** when a developer explicitly clicks **Start** in Deep analysis to read CDP `Network` `securityDetails` on the active tab locally. |
| Scanner host permission (`https://check-pqc-scanner.onrender.com/*`) | Sends only `GET /v1/scan?host=<hostname>` for eligible `https://` top-level hostnames because Chrome extension APIs do not expose TLS handshake key-exchange groups passively. |

## 4. Privacy Practices Tab Answers

- **Data handled:** Website hostnames (web-history-adjacent: only eligible `https://` top-level hostnames sent to the scanner; never full URLs, paths, or form data).
- **Sale/transfer to third parties:** No.
- **Use unrelated to single purpose:** No.
- **Creditworthiness / advertising:** No.
- **Remote code:** No (all JS/HTML/CSS/JSON is bundled inside the extension package).

## 5. Reviewer Test Instructions

1. **Before testing:** Load the unpacked extension (or install the package). Onboarding opens once on install; complete Step 3 by clicking **Start**.
2. **PQ-supporting site:** Visit `https://cloudflare.com` (or another `X25519MLKEM768`-capable HTTPS site). Badge updates to green **`PQ`**; open the popup to view the verdict, connection details, and browser readiness row.
3. **Classical-only site & warning banner:** Visit a classical-only HTTPS test site or serve the local non-shipped demo page `extension/tests/demo/sensitive.html` over HTTP (for `no_tls` red **`×`** badge) or a classical-only HTTPS host. Focus the **12-digit Aadhaar Number** field (`fake test field`). Confirm the non-blocking warning banner appears once, focus remains in the input, **Dismiss** hides it, and **Don't warn on this site** suppresses it across reloads.
4. **Password default-off check:** Visit `extension/tests/demo/login.html` and focus the password field; confirm no banner appears unless **"Also warn on password fields"** is enabled in Settings.
5. **Ineligible hosts (`off`):** Open `chrome://settings`, `http://localhost`, or `http://127.0.0.1` and confirm the badge stays `off` with zero outbound scanner requests in the service worker Network panel.
6. **Deep analysis:** Click **Deep analysis** in the popup, click **Start** (Chrome displays its `"debugging this browser"` banner), click **Reload page**, inspect the per-origin ranking table, and click **Stop**.

## 6. Screenshot Shot-List (1280×800) & Promo Tile Brief

| Asset | Dimensions | Content |
|---|---|---|
| `01-popup-pq.png` | 1280×800 | Browser tab on `https://example.org` or `cloudflare.com` with popup open showing `PQ` verdict and "What this does and doesn't mean". |
| `02-popup-classical-guides.png` | 1280×800 | Popup on a classical-only site with "For site owners" expanded showing nginx/Caddy snippet. |
| `03-warning-banner.png` | 1280×800 | Demo sensitive form (`extension/tests/demo/sensitive.html`) with calm Shadow DOM banner visible and input focus intact. |
| `04-deep-analysis.png` | 1280×800 | Deep analysis page showing summary strip, first/third-party origins ranked by bytes, and Export buttons. |
| `05-options.png` | 1280×800 | Options page showing General, Warnings sensitivity, Sites lists, and local-only Data summary. |
| `promo-small.png` | 440×280 | Minimal light-background promo tile using the Check PQC green ring icon, title **Check PQC: Post-Quantum Site Check**, and subtitle *"Check TLS 1.3 X25519MLKEM768 support"* (no shield imagery, no forbidden safety claims). |
