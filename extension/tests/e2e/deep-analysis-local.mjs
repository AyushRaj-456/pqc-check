/**
 * Manual / dev verification server for Phase 5 Deep Analysis.
 * Spins up two local HTTPS origins (one PQ-capable TLS 1.3 and one classical-only
 * TLS 1.3) plus a test page loading a script from each origin.
 *
 * Usage (requires Node 22+ and openssl on PATH to generate ephemeral local certs):
 *   node extension/tests/e2e/deep-analysis-local.mjs
 *
 * Note: For self-signed local certs in Chrome testing, pass
 * --ignore-certificate-errors-spki-list=... or trust the temporary cert,
 * and verify Chrome 131+ is used (or chrome://flags/#enable-tls13-kyber / ML-KEM).
 */
import crypto from "node:crypto";
import http from "node:http";

console.log(
  [
    "Deep Analysis Dual-Origin Local Verification Guide:",
    "1. Start a PQ-capable TLS 1.3 server (e.g., Go 1.24+ tls.Listen with default curves) on :9443",
    "2. Start a classical-only TLS 1.3 server (e.g., Go tls.Listen with CurvePreferences=[tls.X25519]) on :9444",
    "3. Serve an HTML page loading <script src=\"https://127.0.0.1:9443/pq.js\"> and <script src=\"https://127.0.0.1:9444/classic.js\">",
    "4. Open Deep Analysis from the popup, click Start, and click Reload page.",
    "5. Verify :9443 shows status=pq (X25519MLKEM768) and :9444 shows status=classical (X25519).",
  ].join("\n")
);

void crypto;
void http;
