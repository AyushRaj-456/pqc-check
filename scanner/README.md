# Check PQC Scanner Service

Stateless Go service that checks whether a hostname supports **TLS 1.3 hybrid post-quantum key exchange (`X25519MLKEM768`)** on port `443`, with strict SSRF and abuse defences.

> **Scope note:** The scanner measures server key-exchange support as observed from the scanner's network vantage. It disables certificate verification during probes (`InsecureSkipVerify: true`) because it checks key-exchange capability only, not PKI trust. No application data is ever sent.

## Running Locally

Requires **Go 1.25+** (Go 1.25+ provides `crypto/tls.ConnectionState.CurveID`; `X25519MLKEM768` was added in Go 1.24).

```sh
cd scanner
go run ./cmd/scanner
```

Run tests and checks:

```sh
go vet ./...
go test -race ./...
```

Build and run with Docker (read-only root filesystem, non-root user, zero capabilities):

```sh
docker build -t check-pqc-scanner ./scanner
docker run --rm -p 8080:8080 --read-only --cap-drop=ALL check-pqc-scanner
```

## Configuration (Environment Variables)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | HTTP listen port |
| `RATE_PER_MIN` | `30` | Token-bucket refill rate per client IP per minute |
| `RATE_BURST` | `10` | Per-client burst capacity |
| `MAX_CONCURRENT_SCANS` | `32` | Global concurrent scan cap (`503` when exceeded) |
| `CACHE_ENTRIES` | `10000` | Maximum in-memory LRU cache entries |
| `TRUSTED_PROXY` | `false` | Trust right-most valid IP in `X-Forwarded-For` |
| `SCAN_TIMEOUT_SECONDS` | `10` | Overall per-scan context deadline |

## API Examples

### Health check

```sh
curl -i http://localhost:8080/healthz
# HTTP/1.1 200 OK
# {"ok":true}
```

### Version

```sh
curl -s http://localhost:8080/v1/version
# {"go":"go1.27.4","version":"0.1.0-dev"}
```

### Scan a hostname

```sh
curl -s "http://localhost:8080/v1/scan?host=cloudflare.com"
```

Example response (`pq_hybrid`):

```json
{
  "host": "cloudflare.com",
  "status": "pq_hybrid",
  "tlsVersion": "TLS1.3",
  "kexGroup": "X25519MLKEM768",
  "pq": true,
  "certificate": {
    "keyType": "ECDSA",
    "sigAlg": "ECDSA-SHA256",
    "notAfter": "2027-01-01T00:00:00Z"
  },
  "checkedAt": "2026-12-05T10:00:00Z",
  "cached": false
}
```

Invalid host syntax (`400`) and blocked private/reserved names (`200` with `status: "blocked"`):

```sh
curl -i "http://localhost:8080/v1/scan?host=127.0.0.1"
# HTTP/1.1 400 Bad Request
# {"error":"invalid_host"}

curl -s "http://localhost:8080/v1/scan?host=localhost"
# {"host":"localhost","status":"blocked","tlsVersion":null,"kexGroup":null,"pq":null,"certificate":null,"checkedAt":"...","cached":false,"detail":"guard_rejected"}
```

Aggregate counters (no hostnames or client IPs):

```sh
curl -s http://localhost:8080/metrics
```

## Architecture & Packages

- `pkg/guard` — DNS hostname validation, CIDR/non-public IP filtering (including IPv4-mapped IPv6), single-shot DNS resolution, and port-443 IP pinning (importable by `report/`).
- `pkg/scan` — Two-probe TLS scanner (`Probe A`: PQ-only `X25519MLKEM768`, `Probe B`: classical baseline `X25519`/`P-256`) with injectable resolver, dialer, and clock (importable by `report/`).
- `internal/cache` — In-memory LRU+TTL cache with singleflight deduplication and 60 s per-host cooldown.
- `internal/limit` — Salted in-memory per-client token bucket and global concurrency semaphore.
- `internal/api` — HTTP handlers, security headers (no CORS), request bounds, and aggregate counters.
- `cmd/scanner` — Binary entrypoint with env config, HTTP timeouts, `-healthcheck` mode, and graceful `SIGINT`/`SIGTERM` shutdown.
