# 09 — Public Scan Report (Launch Asset)

## 1. Purpose
Publish a transparent, reproducible measurement of post-quantum key exchange support across important Indian websites (banks, government, universities, and optionally major services). It earns credibility, gives people something to share, and drives installs. It must be **accurate, fair, and non-sensational**.

## 2. Scope and sources (build the list from public, citable sources)
Categories and where to source them (record the source and retrieval date for each list):
- **Banks and payment providers:** list of scheduled commercial banks from the Reserve Bank of India's public lists; major payment/UPI apps' web domains.
- **Government:** national portals and well-known ministry/department sites from the official National Portal directory; state portals. Prefer domains ending in `gov.in` / `nic.in`.
- **Universities:** a ranked list from the National Institutional Ranking Framework (NIRF) public rankings; IITs/NITs/IISc and central universities.
- **Optional:** top consumer web services used in India.
Do **not** invent or guess domains. Each row must have a verified source URL. Keep seeds in `report/seeds/*.csv`.

CSV format: `category,name,hostname,source_url,retrieved_on` (hostname only, no scheme/path).

## 3. Tool: `report/cmd/report`
- Input: one or more seed CSVs. Output: `report/out/results.csv`, `results.json`, and a generated `report/out/SUMMARY.md`.
- Reuses the scanner's `scan` and `guard` packages (same code path as production, including SSRF guard).
- **Politeness:** concurrency ≤ 4; ≤ 1 handshake pair per host; ≥ 500 ms spacing per host's registrable domain; global rate ≤ 5 hosts/s; **TLS handshake only on port 443**; no HTTP requests, no vulnerability probing, no banner grabbing beyond the handshake.
- **Repeat runs:** run each host **3 times on different days** (or at least 3 times ≥ 1 h apart) and report `pq` only if consistent; otherwise `inconsistent` (CDN edge variance). Record scan date, scanner version, Go version, and the network vantage (country/ISP type) in the output metadata.
- `--resume` support; deterministic ordering; a dry-run mode that only validates the seed files.

## 4. Output schema (`results.json`)
```jsonc
{
  "meta": {"generatedAt":"ISO","scannerVersion":"x","goVersion":"x","vantage":"description","runs":3},
  "rows": [
    {"category":"banks","name":"…","hostname":"…","status":"pq_hybrid|classical|no_tls|unreachable|error|inconsistent",
     "tlsVersion":"TLS1.3","kexGroup":"…","runs":[{"at":"ISO","status":"…"}],"source_url":"…"}
  ]
}
```

## 5. Static summary page (`report/site/`)
Zero-dependency static HTML/CSS/JS reading `results.json`: headline numbers per category (percentage supporting PQ key exchange), a sortable table, methodology section, download links (CSV/JSON), date and vantage disclosure, and a link to install the extension. Deployable to GitHub Pages (free). Accessible (tables with headers, text alternatives for charts). Charts drawn in inline SVG.

## 6. Wording rules (must follow)
- Say **"supports X25519MLKEM768 key exchange, as observed from our scanner on <date>"** — not "secure/insecure", "safe/unsafe", "vulnerable".
- Include explicit limitations: key exchange only; certificates are classical everywhere; observed from one vantage; results can change as sites upgrade; absence of support is common and not a defect on its own.
- Name the sites factually in tables; avoid editorialising about individual institutions in headlines.
- Offer **right of correction**: contact email and a short process (rescan and update on request).
- Provide a short **"for site owners"** section linking to fix guides and encouraging them to rescan.

## 7. Ethics and risk checklist
- [ ] Only public hosts, only TLS handshakes, rate-limited.
- [ ] No claims of vulnerability or exploitability.
- [ ] Methodology and code public; results reproducible.
- [ ] Contact + correction process published before sharing widely.
- [ ] Notify (optionally) maintainers of notable institutions a week before publishing, if contact info is public.
- [ ] Date-stamp everything; plan a re-run (for example quarterly) to show progress.

## 8. Launch plan notes
Post the report with a short, factual summary (3 headline numbers), the methodology link, and the extension link. Suggested channels: LinkedIn, relevant subreddits (follow each community's self-promotion rules), Hacker News "Show HN", college groups, security Telegram/Discord communities. Respond to corrections quickly.

## 9. Acceptance criteria
- `report --dry-run` validates seeds and reports malformed rows.
- A full run on a small sample produces CSV/JSON/SUMMARY.md and the static page renders it.
- Methodology doc (`report/METHODOLOGY.md`) matches the implemented behaviour exactly (rates, runs, vantage disclosure).
