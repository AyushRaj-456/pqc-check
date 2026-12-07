# Contributing to Check PQC

Thank you for helping improve **Check PQC: Post-Quantum Site Check**.

## Prerequisites

- **Go 1.25+** (tested with Go 1.27.4) for `scanner/` and `report/`
- **Node.js 22+** (built-in `node:test`, zero npm runtime dependencies)

## Repository Layout

- `scanner/` — Stateless Go TLS scanner service (`pkg/guard`, `pkg/scan`, `internal/*`, `cmd/scanner`)
- `extension/` — Chrome Manifest V3 extension (zero runtime dependencies)
- `report/` — Offline public scan report Go CLI (`cmd/report`) and static report site (`site/`)
- `scripts/` — Build, packaging, icon generation, and privacy/policy checks
- `docs/` — Product requirements, architecture, specs, decisions (`DECISIONS.md`), and phase log (`PROGRESS.md`)

## Running Checks Locally

```sh
# Go scanner checks
cd scanner
go vet ./...
go test -race ./...

# Report CLI checks
cd ../report
go vet ./...
go test -race ./...
go run ./cmd/report --dry-run --seeds seeds/sample-test.csv

# Extension unit tests, privacy/policy checks, and release packaging
cd ..
node --test extension/tests/*.test.js
node scripts/check-privacy.mjs --dir extension --check-policy
node scripts/build.mjs
node scripts/package.mjs
```

## Non-Negotiable Rules

1. **Zero telemetry or analytics:** Never add tracking, cookies, crash reporting, or persistent hostname/IP logs.
2. **Zero shipped dependencies in `extension/`:** Keep the Chrome extension and `scripts/` dependency-free.
3. **Never weaken SSRF defences in `scanner/pkg/guard`.**
4. **Never read user input in `extension/src/content/`.**
5. **Follow `docs/13-GLOSSARY-AND-CLAIMS.md`:** Never use forbidden words (`quantum-safe`, `quantum-proof`, `unhackable`, `guaranteed`, `secure/insecure site`, etc.). Always clarify that checks cover **key exchange only (`X25519MLKEM768`)** as observed from the scanner; certificates remain classical today.
6. Update `docs/DECISIONS.md` and `CHANGELOG.md` for architectural or user-facing changes.
