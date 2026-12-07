# 13 — Glossary and Approved Claims

## Glossary
- **PQC (post-quantum cryptography):** algorithms designed to resist attacks by large quantum computers.
- **Key exchange (key agreement):** how two parties agree on the secret that encrypts a session. Classical ECDH/RSA key exchange could be broken by a future quantum computer.
- **HNDL (harvest now, decrypt later):** recording encrypted traffic today to decrypt later.
- **ML-KEM:** the NIST-standardised post-quantum key-encapsulation mechanism (FIPS 203), derived from Kyber.
- **X25519MLKEM768:** a TLS 1.3 **hybrid** group combining classical X25519 with ML-KEM-768 (IANA code point `0x11EC`). Security holds if either component holds.
- **Hybrid:** classical + post-quantum combined.
- **TLS 1.3:** required for this hybrid group; TLS 1.2 servers cannot do it.
- **Classical-only:** the server negotiated only non-PQ groups (e.g. X25519, P-256).
- **Long-lived data:** data that must remain confidential for many years and can't realistically be rotated (IDs, financial, health, identity documents).
- **Scanner:** the Go service that probes a hostname's TLS capabilities.
- **Deep analysis:** opt-in local per-request inspection through `chrome.debugger`.

## Approved claim language
| Use | Example |
|---|---|
| Site support | "This site supports post-quantum key exchange (X25519MLKEM768)." |
| Absence | "No post-quantum key exchange yet." / "Classical key exchange only." |
| Scope | "Key exchange only. Certificates are not yet post-quantum anywhere." |
| Observation | "…as observed by our scanner on <date>." |
| Product role | "Check PQC shows you; it doesn't add encryption." |
| Warning | "Information you enter here could be recorded now and read later by a future quantum computer." |

## Product name
Full name: **Check PQC: Post-Quantum Site Check**. Short name: **Check PQC**. Use the full name in the store listing, README title, onboarding heading and manifest `name`; use the short name in running copy, badge tooltip and the popup. The name describes what the tool does (a check); it must never be paired with wording that implies protection or a safety guarantee (see below). Repo/package slug: `check-pqc`.

## Forbidden language (never in UI, docs, store listing, marketing, or report)
"quantum-safe", "quantum-proof", "quantum-secure", "unhackable", "military-grade", "guaranteed", "protects you from quantum computers", "makes your browsing PQ", "secure site / insecure site" (as a verdict on a site), "AI will break HTTPS" (the threat is quantum computers, not AI), any statement implying the extension encrypts or upgrades connections.

## Accuracy notes (keep current)
- Major browsers already negotiate hybrid PQ key exchange by default; the remaining gap is mostly servers. Verify the exact Chrome version at implementation time (see doc 03 §8).
- A scanner result describes the **server's capability from the scanner's vantage**, not the user's actual connection.
- NIST's published migration guidance targets deprecating classical public-key algorithms around 2030 and disallowing them around 2035 — verify the current wording before quoting any date.
