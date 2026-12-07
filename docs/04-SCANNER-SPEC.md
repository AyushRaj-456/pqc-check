# 04 — Scanner Service Specification (Go)

## 1. Purpose
A small stateless HTTP service that, given a hostname, determines whether the server accepts a TLS 1.3 handshake using the hybrid post-quantum group **X25519MLKEM768** (IANA group `0x11EC`), and otherwise whether it supports classical TLS.

Because the scanner connects to arbitrary internet hosts on request, it is a security-sensitive component. **Treat SSRF and abuse prevention as first-class requirements.**

## 2. API
### `GET /v1/scan?host=<hostname>`
- `host`: a DNS hostname only. No scheme, port, path, userinfo, IP literal, or whitespace.
- Always returns `200` with a JSON body for valid requests (scan failures are expressed in `status`), except:
  - `400` malformed/invalid `host` parameter (body `{"error":"invalid_host"}`),
  - `405` wrong method, `429` rate limited (with `Retry-After`), `503` overloaded (concurrency cap).
- Headers: `Content-Type: application/json`, `Cache-Control: public, max-age=300`, `X-Content-Type-Options: nosniff`. **No CORS headers.**

Response:
```json
{
  "host": "example.com",
  "status": "pq_hybrid",
  "tlsVersion": "TLS1.3",
  "kexGroup": "X25519MLKEM768",
  "pq": true,
  "certificate": {"keyType":"ECDSA","sigAlg":"ECDSA-SHA256","notAfter":"2027-01-01T00:00:00Z"},
  "checkedAt": "2026-12-05T10:00:00Z",
  "cached": false
}
```
`status` ∈ `pq_hybrid | classical | no_tls | unreachable | blocked | error` (same semantics as doc 03). Optional `detail` string (short machine-readable reason such as `dns_failed`, `connect_timeout`, `tls_alert`, `not_tls`, `guard_rejected`). **Never** include raw error strings from the network stack.

### `GET /healthz` → `200 {"ok":true}`; `GET /v1/version` → `{"version":"…","go":"…"}`.

## 3. Scan algorithm
Input: validated hostname `h`.
1. **Guard** (section 4): validate name; resolve DNS; reject if any resolved address is non-public. Pick one public IP (prefer IPv4, fall back IPv6) and **dial that IP directly** (pinning) with `ServerName = h`, port **443 only**.
2. **Probe A — PQ-only offer.** TLS config: `MinVersion = TLS13`, `CurvePreferences = [X25519MLKEM768]`, `ServerName = h`, `NextProtos = ["h2","http/1.1"]`, certificate verification **disabled** (`InsecureSkipVerify`, with an explanatory comment: we measure key-exchange support, not trust; peer certificate info is informational only). Handshake succeeds ⇒ server selected X25519MLKEM768 (the only group offered) ⇒ `pq_hybrid`. If the Go version exposes `ConnectionState.CurveID`, additionally assert it equals X25519MLKEM768 and record it.
3. **Probe B — classical baseline** (only if A failed): `MinVersion = TLS12`, `CurvePreferences = [X25519, P-256]`. Success ⇒ `classical` (record negotiated TLS version; TLS 1.2 ⇒ cannot do PQ). Failure classification:
   - TCP connect failed / timeout ⇒ `unreachable` (`connect_timeout|connect_refused`).
   - Connected but the server did not speak TLS (record-layer error) ⇒ `no_tls` (`not_tls`).
   - Handshake alert on both ⇒ `classical` is **not** assumed; return `error` (`tls_alert`).
4. Extract informational certificate fields from the peer leaf certificate (key type, signature algorithm, `NotAfter`). These are classical today; show for education only.
5. Close connections immediately; never send application data.

Timeouts: DNS 3 s, dial 4 s, each handshake 4 s, overall request 10 s (context-bound). Use `context` everywhere.

Notes:
- Behaviour can differ by network vantage (CDN edges, geo). The result is "as observed from the scanner". Document in the UI copy ("Site supports…", not "Your connection used…").
- Only the single `X25519MLKEM768` group is probed in v1. Other hybrids/pure ML-KEM groups are backlog (doc 12).

## 4. SSRF defences (must implement all)
1. **Hostname validation:** lowercase, ≤ 253 chars, labels 1–63 chars of `[a-z0-9-]` (punycode allowed), no leading/trailing hyphen, at least two labels, reject IP literals (incl. IPv6, decimal/octal/hex forms), reject any of `localhost`, `*.localhost`, `*.local`, `*.lan`, `*.internal`, `*.home.arpa`, `*.corp`, `*.intranet`, `*.test`, `*.invalid`, `*.example`, `*.onion`.
2. **Resolved-address filtering:** after resolution, reject if **any** address is in: `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16` (incl. cloud metadata `169.254.169.254`), `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4`, IPv6 `::/128`, `::1/128`, `::ffff:0:0/96` (IPv4-mapped — evaluate the mapped v4), `64:ff9b::/96`, `100::/64`, `2001:db8::/32`, `fc00::/7`, `fe80::/10`, `ff00::/8`. Use the standard library predicates plus explicit CIDR tables; unit-test every range.
3. **DNS rebinding:** resolve once, validate, then dial the **validated IP** (custom `DialContext`/`net.Dialer`), not the name again.
4. **Port:** fixed 443. Ignore any port in input (reject it).
5. **No redirects, no HTTP**: TLS handshake only. No outbound HTTP client usage at all.
6. **Resource limits:** per-scan deadline, global concurrency semaphore (default 32; excess ⇒ `503`), no unbounded goroutines.
7. **Response hygiene:** never reflect raw input in error messages; JSON-encode only.

## 5. Caching and de-duplication
- In-memory LRU (default 10 000 entries), TTL: `pq_hybrid` 6 h, `classical` 1 h, `no_tls` 30 min, `unreachable|error` 2 min, `blocked` 1 h.
- `singleflight` per hostname so concurrent requests share one scan.
- Per-host cooldown: at most one **fresh** scan per host per 60 s regardless of callers (serve cache).
- No disk persistence. Restart = empty cache (acceptable).

## 6. Rate limiting and abuse resistance
- Per-client token bucket (default **30 requests/min, burst 10**) keyed by client IP (from `X-Forwarded-For` **only** when `TRUSTED_PROXY=true`, taking the right-most trusted hop; otherwise `RemoteAddr`). Keys held **in memory only**, hashed with a per-process random salt, expired after inactivity.
- Global concurrency cap and request body/URL size limits (`http.MaxBytesReader`, header limits, `ReadHeaderTimeout`, `IdleTimeout`).
- `429` carries `Retry-After`.

## 7. Privacy requirements for the service
- No access log lines containing hostname, IP, or query. Log only startup/shutdown and aggregate counters (requests, cache hits, status counts) at an interval, or expose them at `/metrics`-style plain text **without** per-host labels.
- No cookies, no identifiers, no third-party calls, no telemetry.

## 8. Configuration (environment variables)
| Var | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | Listen port |
| `RATE_PER_MIN` | `30` | Tokens/min per client |
| `RATE_BURST` | `10` | Burst |
| `MAX_CONCURRENT_SCANS` | `32` | Global concurrency |
| `CACHE_ENTRIES` | `10000` | LRU size |
| `TRUSTED_PROXY` | `false` | Use `X-Forwarded-For` |
| `SCAN_TIMEOUT_SECONDS` | `10` | Overall per-scan deadline |

## 9. Code structure (suggested)
`internal/guard` (validation + IP filtering, pure & table-tested) · `internal/scan` (probes; takes an injectable dialer/resolver for tests) · `internal/cache` (LRU+TTL+singleflight) · `internal/limit` (token bucket) · `internal/api` (handlers, JSON, middleware) · `cmd/scanner/main.go` (wiring, graceful shutdown on SIGTERM).
The `scan` package must be importable by `report/` (module layout must allow it).

## 10. Container
Multi-stage `Dockerfile` (build on official Go image, run on `gcr.io/distroless/static` or `scratch` with CA certs not required since verification is off), non-root user, `HEALTHCHECK` via the binary or platform probe, `CGO_ENABLED=0`, small image. Provide `deploy/` examples for at least two free hosts (doc 11).

## 11. Acceptance criteria
- Local test servers prove: PQ-capable ⇒ `pq_hybrid`; classical-only (`CurvePreferences=[X25519]`) ⇒ `classical`; TLS1.2-only ⇒ `classical` with `tlsVersion: TLS1.2`; plain TCP echo ⇒ `no_tls`; closed port ⇒ `unreachable`.
- Guard rejects every blocked range/name in section 4 (table tests), including IPv4-mapped IPv6 and rebinding simulation (resolver returns public then private).
- Rate limit and concurrency cap behave as specified (tests with fake clock).
- `go vet`, `staticcheck` (if available), `go test -race ./...` pass.
