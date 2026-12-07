# 11 — Deployment and Release

_Pricing and free-tier terms change. Verify current terms before relying on any host._

## 1. Cost reality check
- Building and running everything in this pack can be **free**: Go, Node, GitHub (repo, Actions, Pages, Releases), and a free-tier host for the scanner.
- **Chrome Web Store** charges a **one-time developer registration fee** (about US$5 at the time of writing — verify). If that is unacceptable, distribute via **GitHub Releases** as a zip that users load unpacked (developer mode); simpler and free, but with a smaller reach.
- No other paid service is required or permitted by `AGENTS.md`.

## 2. Free hosting options for the scanner
| Option | Notes |
|---|---|
| **Render (free web service)** | Docker deploy from GitHub; service sleeps after inactivity ⇒ **cold start** (can take tens of seconds). Fine with the extension's timeouts and "checking" state. |
| **Google Cloud Run** | Generous free tier, scale-to-zero, container-native; typically requires a billing account on file (verify) and care to stay within free limits. |
| **Fly.io / similar** | Free allowances change; verify. |
| **Your own always-on machine** (home server / Raspberry Pi / free VM) + a free tunnel or dynamic DNS | Full control; mind your upstream bandwidth, uptime, and that the machine will make outbound connections to arbitrary sites on request. |
Requirements for any host: HTTPS endpoint with a valid certificate, outbound TCP/443 allowed, ability to set env vars, no request-body logging of query strings (disable platform access logs that include query strings if the host allows; otherwise note the limitation honestly in the privacy policy).

Important: many platforms log request URLs (including `?host=`) at the edge. Choose a host where that can be disabled, or document the retention in `PRIVACY_POLICY.md`. This is a privacy-relevant decision; record it in `DECISIONS.md`.

## 3. Scanner deployment steps (generic)
1. Build the image from `scanner/Dockerfile`.
2. Set env vars (doc 04 §8); set `TRUSTED_PROXY=true` only if the platform's proxy header is trustworthy.
3. Health check path `/healthz`.
4. Put the final HTTPS origin in `extension/src/shared/constants.js` (`SCANNER_BASE_URL`) and in the **production** manifest `host_permissions`.
5. Smoke test: `GET /v1/scan?host=<a PQ-capable site>`, `<a classical site>`, invalid host (400), private host (blocked).

## 4. Build and package (zero-dependency scripts)
- `scripts/build.mjs`: copy `extension/` → `dist/`, strip dev-only host permissions, inject version, validate manifest against allow-list, run `check-privacy.mjs`.
- `scripts/package.mjs`: zip `dist/` → `release/check-pqc-<version>.zip` (use Node's built-in capabilities or a dev-time zip utility; the zip tool must not be a runtime dependency).
- Semantic versioning; `CHANGELOG.md`; Git tag `vX.Y.Z` triggers `release.yml` that runs all checks and uploads the zip as a GitHub Release asset.

## 5. Chrome Web Store release checklist
- [ ] Developer account registered (2-step verification on).
- [ ] **Single purpose** text (doc 07 §7).
- [ ] Listing: name (**Check PQC: Post-Quantum Site Check**; short name **Check PQC**), short description (≤ 132 chars), detailed description (honest, with limitations), category (Privacy & Security / Developer Tools), language.
- [ ] Screenshots (1280×800 or 640×400): PQ state, classical state, banner, deep analysis, options; promo tile. Use only neutral/example sites.
- [ ] Permission justifications (doc 03 table) and **privacy practices** form completed accurately.
- [ ] Privacy policy URL (host `PRIVACY_POLICY.md` via GitHub Pages) with real contact and date.
- [ ] Remote code: **No**. Data sale/transfer: **No**.
- [ ] Test instructions for reviewers (how to see each state, link to a PQ and a classical test host, how to trigger the banner on a demo page you host).
- [ ] Version/manifest checks pass; zip size small.
- [ ] After approval: monitor reviews, respond, schedule the quarterly report re-run.

### Listing copy starter (edit freely)
**Short:** See whether a site supports post-quantum key exchange, and get a heads-up before sharing long-term sensitive data where it doesn't.
**Disclaimer paragraph (required):** Check PQC shows what a site's server supports; it doesn't add encryption or make a site safe. It checks key exchange only — certificates are not yet post-quantum anywhere.

## 6. Post-release
Quarterly: re-run the public report; review dependency/toolchain updates; re-verify the Chrome version assumption for browser readiness; review `fix-guides.json` against current server docs.
