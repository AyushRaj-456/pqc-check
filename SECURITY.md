# Security Policy

## Reporting a Vulnerability

If you discover a security or privacy vulnerability in **Check PQC: Post-Quantum Site Check** (for example, an SSRF bypass in the Go scanner, a privacy invariant violation, or an XSS issue in the extension), please report it privately rather than opening a public issue.

- **Contact:** Use GitHub Security Advisories ("Report a vulnerability" on the repository Security tab) or email the maintainers at `security@check-pqc.example` *(replace with the active maintainer contact before public launch)*.
- **Acknowledgement:** We aim to acknowledge reports within **7 days** and provide an assessment or remediation timeline shortly after.
- **Disclosure:** Please allow reasonable time for a fix and release before public disclosure.

Please include:
- A clear description of the issue and potential impact.
- Minimal reproduction steps or a proof of concept.
- Affected component (`scanner/`, `extension/`, `report/`) and version or commit SHA.

## Scope Notes

- The Go scanner intentionally performs outbound TLS handshakes to **public hostnames on TCP port 443 only**. Finding that the scanner connects to public port 443 for a valid public hostname is expected behaviour.
- Bypassing hostname validation, private/reserved IP filtering (including DNS rebinding or IPv4-mapped IPv6), port-443 enforcement, rate limits, or logging privacy invariants (never logging hostnames or client IPs) **is in scope**.
- No telemetry, accounts, or secrets are stored on the scanner.

## Supported Versions

Only the latest release on the `main` branch is actively supported with security updates.
