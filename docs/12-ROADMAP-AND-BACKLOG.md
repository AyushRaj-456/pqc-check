# 12 — Roadmap and Backlog

## v1.0 (this pack)
Phases 1–6 in `prompt.md`: scanner, badge/popup, sensitive-data warning, settings/onboarding/polish, deep analysis, public report and release.

## Explicit non-goals (still)
Proxy/VPN/tunnel · traffic modification or blocking · telemetry · accounts · AI features · claiming protection.

## Backlog (not scheduled)
| ID | Idea | Notes |
|---|---|---|
| B1 | Optional **confirm-before-submit** mode (F18) | Opt-in; intercepting submit is invasive — design carefully |
| B2 | Probe additional groups (pure ML-KEM, other hybrids) | Extend scanner; update copy |
| B3 | Post-quantum **signature/certificate** readiness indicator | When PQ certs appear on the web |
| B4 | Inspect cross-origin iframes (payment fields) | Needs `all_frames` and careful privacy review |
| B5 | Localised dictionaries/strings (Hindi, Kannada, etc.) | Detection dictionaries and UI |
| B6 | Domain-level "site owner" report page | Shareable rescan link without storing history |
| B7 | Enterprise policy support (managed settings, allow-listed scanner URL) | For IT teams |
| B8 | Self-host scanner mode / user-supplied scanner URL | Guard against misconfiguration |
| B9 | Firefox port | Can read `keaGroupName` locally via `webRequest.getSecurityInfo()`; no scanner needed. Competes with existing tools |
| B10 | Edge/Brave verification | Chromium forks may differ on APIs |
| B11 | Weekly digest notification (local) | Opt-in |
| B12 | Public Suffix List bundling for accurate first/third-party | License and update process |
| B13 | Expand report: quarterly trend charts | Needs stored history of results |

## Ideas that were rejected (and why)
- **PQC tunnel/proxy:** only protects the first hop; brings trust and hosting burden; overlaps with existing PQ-enabled VPNs.
- **"Upgrade HTTPS to PQ" extension:** impossible from an extension; both ends must support it.
