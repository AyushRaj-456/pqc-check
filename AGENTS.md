# Check PQC — Agent & Contributor Guidelines

Project: **Check PQC: Post-Quantum Site Check** (short name: **Check PQC**, slug: `check-pqc`).

## Required Reading
Before modifying code in any phase, read the relevant files in `docs/`:
- `docs/01-PRD.md` — goals, non-goals, feature priorities
- `docs/02-ARCHITECTURE.md` — component boundaries and repo layout
- `docs/04-SCANNER-SPEC.md` — Go scanner API, probes, SSRF guard, caching, rate limits
- `docs/07-SECURITY-AND-PRIVACY.md` — privacy invariants, threat model, hardening
- `docs/13-GLOSSARY-AND-CLAIMS.md` — approved wording and forbidden claims
- `docs/DECISIONS.md` and `docs/PROGRESS.md` — architectural decisions and phase log

## Non-Negotiable Rules
1. **Zero telemetry, analytics, or remote logging:** Never add tracking, crash reporting, cookies, or persistent logs containing hostnames, URLs, or client IPs.
2. **Free and zero-dependency runtime:** No paid services, no AI/LLM APIs. The Chrome extension must have zero runtime dependencies; the Go scanner keeps dependencies minimal (stdlib first).
3. **No proxy/VPN/traffic modification:** The extension only observes and informs; it never intercepts, modifies, or blocks traffic or form submissions in v1.
4. **SSRF & abuse defences first:** Never weaken hostname validation, CIDR filtering, IP pinning, port-443 enforcement, timeouts, rate limits, or concurrency caps in `scanner/`.
5. **Never read user input:** Extension content scripts must inspect attributes and label text only—never `.value`, `.files`, `FormData`, or key/input events.
6. **Honest claims only:** Follow `docs/13-GLOSSARY-AND-CLAIMS.md` strictly. Never use forbidden words (`quantum-safe`, `quantum-proof`, `quantum-secure`, `unhackable`, `guaranteed`, `secure/insecure site`, etc.). Always clarify that the check covers **key exchange only** (`X25519MLKEM768`) as observed by the scanner; certificates remain classical.
7. **Keep docs synchronized:** Record corrected technical assumptions and architectural decisions in `docs/DECISIONS.md` and append a factual phase summary to `docs/PROGRESS.md` after each phase.
