# Public Scan Report Methodology

This document describes the exact behaviour of `report/cmd/report` (`report/internal/runner`).

## 1. What Is Measured

For each hostname in the verified seed CSVs, the CLI runs the same `guard` and `scan` Go packages used by the Check PQC scanner service:

1. **SSRF & Syntax Guard (`scanner/pkg/guard`):** validates hostname syntax, resolves DNS once, rejects any hostname whose resolved addresses include loopback, private, link-local, metadata, or reserved CIDR ranges, and pins the connection to one public IP on **TCP port 443**.
2. **Probe A (PQ-only offer):** opens a TLS 1.3 handshake to `ip:443` with `ServerName = hostname` and `CurvePreferences = [tls.X25519MLKEM768]`. If the handshake completes with TLS 1.3 and `ConnectionState.CurveID == tls.X25519MLKEM768`, the run status is **`pq_hybrid`**.
3. **Probe B (classical baseline):** if Probe A fails, opens a second TLS handshake with `MinVersion = TLS1.2` and `CurvePreferences = [tls.X25519, tls.CurveP256]`. Success yields **`classical`** (recording negotiated TLS version and key-exchange group). Otherwise failures are classified as `no_tls`, `unreachable`, or `error`.

No HTTP requests, vulnerability probes, or application data are ever sent; connections close immediately after `HandshakeContext`.

## 2. Politeness and Rate Limits

Enforced in `report/internal/runner/runner.go`:

- **Concurrency:** capped at `<= 4` concurrent scans (`MaxConcurrency = 4`).
- **Per-domain spacing:** at least **`500 ms`** between scan starts sharing the same registrable domain (`MinDomainSpacing = 500ms`).
- **Global rate cap:** at most **`5` hosts per second** globally (`>= 200 ms` between scan starts).
- **Port & transport:** TLS handshakes on TCP port `443` only.

## 3. Repeated Runs & `inconsistent` Outcome

- Target runs default to **`3`** (`--runs 3`), spaced by at least `--min-run-gap` (default **`1h`**, recommended across 3 different days using `--resume`).
- Outcomes across runs are aggregated deterministically:
  - If all recorded runs for a hostname agree on the same status (e.g. all `pq_hybrid`), that status is reported.
  - If repeated runs yield differing outcomes (for example `pq_hybrid` on one run and `classical` on another, typical of mixed CDN edge rollouts), the reported status is **`inconsistent`**.

## 4. Seed Sourcing & Deterministic Output

- Seed CSVs (`category,name,hostname,source_url,retrieved_on`) are sourced only from public, citable directories (`docs/09-PUBLIC-SCAN-REPORT.md` §2).
- Rows are sorted deterministically by `(category, name, hostname)`.
- Outputs written to `--out`: `results.json` (with `meta.generatedAt`, `scannerVersion`, `goVersion`, `vantage`, `runs`), `results.csv` (RFC 4180 escaped with formula-injection neutralisation), and `SUMMARY.md`.

## 5. Limitations

- **Key exchange only:** Certificates remain classical everywhere today and are not evaluated for PQ signatures.
- **Single vantage:** Measurements reflect the scanner's network vantage and date; geo-distributed CDN edges may behave differently.
- **Not a vulnerability claim:** Absence of `X25519MLKEM768` support is common today and is not a defect on its own.
