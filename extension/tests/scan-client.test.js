import test from "node:test";
import assert from "node:assert/strict";
import { createScanClient } from "../src/background/scan-client.js";
import { PROD_SCANNER_BASE_URL } from "../src/shared/constants.js";

test("scan-client sends ONLY GET /v1/scan?host= and validates response strictly", async () => {
  const seenUrls = [];
  const seenOpts = [];
  const client = createScanClient({
    baseUrl: "https://scanner.example.com",
    isRelease: false,
    clock: () => Date.UTC(2026, 11, 5, 10, 0, 0),
    fetchImpl: async (url, opts) => {
      seenUrls.push(url);
      seenOpts.push(opts);
      return new Response(
        JSON.stringify({
          host: "example.com",
          status: "pq_hybrid",
          tlsVersion: "TLS1.3",
          kexGroup: "X25519MLKEM768",
          pq: true,
          certificate: {
            keyType: "ECDSA",
            sigAlg: "ECDSA-SHA256",
            notAfter: "2027-01-01T00:00:00Z",
          },
          checkedAt: "2026-12-05T10:00:00Z",
          extraIgnoredField: "ignored",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
  });

  const res = await client.scan("example.com");
  assert.equal(seenUrls.length, 1);
  const parsed = new URL(seenUrls[0]);
  assert.equal(parsed.pathname, "/v1/scan");
  assert.deepEqual(Array.from(parsed.searchParams.entries()), [["host", "example.com"]]);
  assert.equal(seenOpts[0].method, "GET");
  assert.equal(seenOpts[0].credentials, "omit");

  assert.equal(res.status, "pq_hybrid");
  assert.equal(res.tlsVersion, "TLS1.3");
  assert.equal(res.kexGroup, "X25519MLKEM768");
  assert.equal(res.pq, true);
  assert.equal(res.source, "scanner");
  assert.equal("extraIgnoredField" in res, false);
});

test("scan-client retries once on network failure and handles timeouts", async () => {
  let calls = 0;
  const clientSuccessOnRetry = createScanClient({
    baseUrl: "https://scanner.example.com",
    fetchImpl: async () => {
      calls++;
      if (calls === 1) throw new TypeError("network reset");
      return new Response(
        JSON.stringify({
          host: "example.com",
          status: "classical",
          tlsVersion: "TLS1.3",
          kexGroup: "X25519",
          pq: false,
          certificate: null,
          checkedAt: "2026-12-05T10:00:00Z",
        }),
        { status: 200 }
      );
    },
  });
  const res1 = await clientSuccessOnRetry.scan("example.com");
  assert.equal(calls, 2);
  assert.equal(res1.status, "classical");

  // Timeout test with short timeoutMs
  let timeoutCalls = 0;
  const timeoutClient = createScanClient({
    baseUrl: "https://scanner.example.com",
    timeoutMs: 20,
    fetchImpl: async (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        timeoutCalls++;
        signal.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
  });
  const res2 = await timeoutClient.scan("example.com");
  assert.equal(timeoutCalls, 2);
  assert.equal(res2.status, "unreachable");
});

test("scan-client maps malformed JSON and schema violations to error without throwing", async () => {
  const badJsonClient = createScanClient({
    baseUrl: "https://scanner.example.com",
    fetchImpl: async () => new Response("not json{{{", { status: 200 }),
  });
  const r1 = await badJsonClient.scan("example.com");
  assert.equal(r1.status, "error");

  const badSchemaClient = createScanClient({
    baseUrl: "https://scanner.example.com",
    fetchImpl: async () =>
      new Response(JSON.stringify({ host: "example.com", status: "quantum_magic" }), {
        status: 200,
      }),
  });
  const r2 = await badSchemaClient.scan("example.com");
  assert.equal(r2.status, "error");
});

test("scan-client ignores scannerBaseUrl override in release builds", async () => {
  const seen = [];
  const releaseClient = createScanClient({
    baseUrl: "http://localhost:8080",
    isRelease: true,
    fetchImpl: async (url) => {
      seen.push(url);
      return new Response(JSON.stringify({ status: "pq_hybrid", pq: true }), { status: 200 });
    },
  });

  await releaseClient.scan("example.com", { overrideBaseUrl: "http://localhost:9999" });
  assert.ok(seen[0].startsWith(PROD_SCANNER_BASE_URL));
});
