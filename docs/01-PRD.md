# 01 — Product Requirements Document (PRD)

## 1. Summary
**Check PQC: Post-Quantum Site Check** (short name: **Check PQC**) makes an invisible property of the web visible: whether a site's TLS connection can use **post-quantum hybrid key exchange (X25519MLKEM768)**. It gives a plain-language verdict per site and warns people just-in-time before they submit **long-lived sensitive data** to a site that does not support it.

## 2. Background and honest problem statement
- **Threat:** "Harvest now, decrypt later" (HNDL). An adversary records encrypted traffic today and decrypts it if/when a large quantum computer can break the classical key exchange (ECDH/RSA). Bulk encryption (AES) is not the weak point; the key exchange is.
- **Why only long-lived data matters most:** a password can be rotated; a government ID number, medical record, or identity document scan cannot. HNDL risk is highest for data that must stay secret for 10+ years.
- **Current state:** major browsers already offer hybrid PQ key exchange by default and large providers support it, so the gap is **servers that have not upgraded**. A user cannot fix that, but can decide what to share with them.
- **What this product is not:** it does not add encryption, does not "upgrade" connections, and cannot make a classical-only site safe. It provides **visibility and a just-in-time warning**.

## 3. Goals
| ID | Goal |
|---|---|
| G1 | Anyone can tell in two seconds whether the current site supports PQ key exchange. |
| G2 | Users get a clear, non-alarmist warning right before typing long-lived sensitive data on a site that lacks it. |
| G3 | Developers and site owners can inspect, export, and act on the data (deep analysis, fix guides). |
| G4 | The product is trustworthy: minimal permissions explained, no tracking, claims never overstated. |
| G5 | The public scan report gives the project a credible launch and a reason for people to share it. |

## 4. Non-goals (v1)
- Proxy/VPN/tunnel functionality of any kind.
- Modifying, intercepting, or blocking page traffic or form submission (v1 warns only).
- Certificate/PKI validation or post-quantum *signature* assessment (certificates are classical today; shown as information only).
- Firefox/Safari support. Chrome (and Chromium browsers that support the same APIs) only.
- Any AI/LLM feature, account system, or telemetry.

## 5. Personas
1. **Everyday privacy-aware user ("Asha").** Not technical. Wants: "is this site OK for my Aadhaar/bank details?" Needs plain words, no jargon.
2. **Developer / sysadmin ("Ravi").** Wants: per-request TLS group, third-party breakdown, exportable report, copy-paste server config.
3. **Student / security enthusiast ("Meera").** Wants to learn and check sites; likely to share results.

## 6. Feature list
Priority: **P0** = must ship in v1 · **P1** = ships in v1 if P0 is solid (planned in phases) · **P2** = later.

| ID | Feature | Priority | Phase | Spec |
|---|---|---|---|---|
| F1 | Toolbar badge/icon showing per-tab status (PQ supported / classical only / no HTTPS / unknown / checking / off) | P0 | 2 | 03, 06 |
| F2 | Popup with plain-language verdict, "what this means / does not mean", last-checked time, rescan | P0 | 2 | 06 |
| F3 | Go scanner service (single-host scan, SSRF-safe, cached, rate-limited) | P0 | 1 | 04 |
| F4 | Local result cache with TTLs; graceful offline/scanner-down behaviour | P0 | 2 | 03 |
| F5 | Just-in-time sensitive-data warning banner on classical-only / no-TLS sites | P0 | 3 | 05, 06 |
| F6 | Browser readiness check (is this Chrome version able to offer PQ key exchange?) | P0 | 2 | 03 |
| F7 | Settings: enable/disable, ignore list, "also warn on passwords" toggle (default off), warning sensitivity | P0 | 4 | 03 |
| F8 | Privacy guarantees enforced by design and by tests (hostname-only, no value reads, no telemetry) | P0 | all | 07 |
| F9 | Onboarding (first-run) explaining what is and is not checked, and permission rationale | P1 | 4 | 06 |
| F10 | Weekly local "PQ browsing score" (counts only, no hostnames) | P1 | 4 | 03, 06 |
| F11 | Site-owner fix guide shown for classical-only sites (copy-paste config from a data file) | P1 | 4 | 06 |
| F12 | Deep analysis (developer mode): per-request TLS details via `chrome.debugger`, on demand | P1 | 5 | 08 |
| F13 | Third-party offender ranking (which origins are classical, by count and bytes) | P1 | 5 | 08 |
| F14 | Export report as JSON and CSV (and printable HTML) | P1 | 5 | 08 |
| F15 | Public scan report tooling (batch scanner CLI, methodology, static summary page) | P1 | 6 | 09 |
| F16 | Accessibility (keyboard, screen reader, no colour-only signals) and i18n-ready strings | P1 | 4 | 06 |
| F17 | Store-ready packaging, privacy policy, listing, CI | P0 | 6 | 11 |
| F18 | Optional "confirm before submit" mode | P2 | — | 12 |

## 7. User stories and acceptance criteria (key ones)
- **US-1 (F1/F2)** As a user, when I open an HTTPS page, I see a badge within ~2 seconds of load that reflects the scan result, and clicking it explains the result in plain words.
  - AC: states render correctly for pq / classical / no-tls / unknown / checking / disabled; color is never the only signal (text/shape differs).
- **US-2 (F5)** As a user, when I focus an Aadhaar/PAN/card/health/document-upload field on a classical-only site, I see one non-blocking banner explaining the risk and what I can do.
  - AC: banner appears on first focus of a flagged field, once per page load; dismissible; "don't warn on this site" works and persists; never appears on PQ-supporting sites; never appears when status is unknown (we do not guess).
- **US-3 (F6)** As a user with an outdated browser, I'm told that my browser may not offer PQ key exchange and to update.
- **US-4 (F12–F14)** As a developer, I can start Deep analysis for the current tab, load the page, and see every origin with its TLS group, ranked, and export the result.
- **US-5 (F15)** As the project owner, I can run one command to scan a CSV of hostnames and produce results plus a publishable summary.

## 8. Success measures (no telemetry)
Measured only through public/external channels: Chrome Web Store dashboard (installs, retention), GitHub stars/issues, and engagement with the published scan report. There is deliberately **no in-product analytics**.

## 9. Risks and mitigations
| Risk | Mitigation |
|---|---|
| Users read the badge as "this site is safe" | Verdict copy states precisely what is and is not covered; forbidden-claims list (doc 13) |
| Scanner result differs from the user's real connection | Label as "site supports…"; Deep analysis shows the real negotiated group |
| Scanner abused as a port scanner / DoS tool | 443-only, SSRF guard, rate limits, per-host dedupe, concurrency caps (doc 04) |
| Hostname leakage concerns | Hostname-only, ignore list, off switch, clear policy, no logs, local cache |
| Free hosting cold starts | Client timeouts and "couldn't check" state; never alarm on failure |
| Broad content-script permission scares users | Onboarding rationale, minimal permission set, honest store listing |
| Narrow audience | Treated as a credibility/portfolio-grade tool; launch via the scan report |
