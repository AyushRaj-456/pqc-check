import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyNegotiatedConnection,
  classifyParty,
  extractOrigin,
  registrableDomain,
  sortAndFilterOrigins,
  summarizeCapture,
} from "../src/core/classification.js";

test("extractOrigin strips paths, queries, fragments, and special payloads", () => {
  assert.deepEqual(extractOrigin("https://cdn.example.com:8443/a/b?token=secret#frag"), {
    origin: "https://cdn.example.com:8443",
    scheme: "https",
    host: "cdn.example.com",
    isSpecial: false,
  });
  assert.equal(extractOrigin("data:text/plain;base64,SGVsbG8=").origin, "data:");
  assert.equal(extractOrigin("blob:https://example.com/1234-5678").origin, "blob:");
  assert.equal(extractOrigin("http://plain.example.com/login?u=1").origin, "http://plain.example.com");
});

test("classifyNegotiatedConnection classifies PQ hybrid/pure, classical, no_tls, cached n/a, and unknown", () => {
  assert.deepEqual(
    classifyNegotiatedConnection({
      url: "https://a.example.com/x",
      securityDetails: { protocol: "TLS 1.3", keyExchangeGroup: "X25519MLKEM768" },
    }),
    { status: "pq", variant: "hybrid" }
  );
  assert.deepEqual(
    classifyNegotiatedConnection({
      url: "https://a.example.com/x",
      securityDetails: { protocol: "TLS 1.3", keyExchangeGroup: "SecP256r1MLKEM768" },
    }),
    { status: "pq", variant: "hybrid" }
  );
  assert.deepEqual(
    classifyNegotiatedConnection({
      url: "https://a.example.com/x",
      securityDetails: { protocol: "TLS 1.3", keyExchangeGroup: "MLKEM1024" },
    }),
    { status: "pq", variant: "pure" }
  );
  assert.deepEqual(
    classifyNegotiatedConnection({
      url: "https://b.example.com/x",
      securityDetails: { protocol: "TLS 1.3", keyExchangeGroup: "X25519" },
    }),
    { status: "classical", variant: null }
  );
  assert.deepEqual(
    classifyNegotiatedConnection({
      url: "https://c.example.com/x",
      securityDetails: { protocol: "TLS 1.2", keyExchange: "ECDHE_RSA", cipher: "AES_128_GCM" },
    }),
    { status: "classical", variant: null }
  );
  assert.deepEqual(
    classifyNegotiatedConnection({ url: "http://d.example.com/a", securityDetails: null }),
    { status: "no_tls", variant: null }
  );
  assert.deepEqual(
    classifyNegotiatedConnection({ url: "ws://d.example.com/ws", securityDetails: null }),
    { status: "no_tls", variant: null }
  );
  assert.deepEqual(
    classifyNegotiatedConnection({
      url: "https://e.example.com/cached.js",
      securityDetails: null,
      fromDiskCache: true,
    }),
    { status: "n/a", variant: "cached" }
  );
  assert.deepEqual(
    classifyNegotiatedConnection({ url: "data:image/png;base64,AAA", securityDetails: null }),
    { status: "n/a", variant: "special_scheme" }
  );
  assert.deepEqual(
    classifyNegotiatedConnection({ url: "https://f.example.com/no-details", securityDetails: null }),
    { status: "unknown", variant: null }
  );
});

test("registrableDomain and classifyParty handle 1st vs 3rd party heuristic", () => {
  assert.equal(registrableDomain("static.app.example.com"), "example.com");
  assert.equal(registrableDomain("cdn.portal.gov.in"), "portal.gov.in");
  assert.equal(registrableDomain("127.0.0.1"), "127.0.0.1");

  assert.equal(classifyParty("api.example.com", "www.example.com"), "first");
  assert.equal(classifyParty("auth.sbi.co.in", "online.sbi.co.in"), "first");
  assert.equal(classifyParty("tracker.analytics.net", "www.example.com"), "third");
});

test("summarizeCapture and sortAndFilterOrigins rank classical offenders by bytes desc", () => {
  const { summary, origins } = summarizeCapture(
    {
      "https://www.example.com": {
        origin: "https://www.example.com",
        host: "www.example.com",
        bytes: 1000,
        pqBytes: 1000,
        tls: ["TLS 1.3"],
        groups: ["X25519MLKEM768"],
        statusCounts: { pq: 2, classical: 0, no_tls: 0, unknown: 0, "n/a": 1 },
      },
      "https://cdn.third.net": {
        origin: "https://cdn.third.net",
        host: "cdn.third.net",
        bytes: 50000,
        pqBytes: 0,
        tls: ["TLS 1.3"],
        groups: ["X25519"],
        statusCounts: { pq: 0, classical: 3, no_tls: 0, unknown: 0, "n/a": 0 },
      },
      "https://ads.third.net": {
        origin: "https://ads.third.net",
        host: "ads.third.net",
        bytes: 90000,
        pqBytes: 0,
        tls: ["TLS 1.3"],
        groups: ["X25519MLKEM768", "X25519"],
        statusCounts: { pq: 1, classical: 1, no_tls: 0, unknown: 0, "n/a": 0 },
      },
    },
    "https://www.example.com"
  );

  assert.equal(summary.origins, 3);
  assert.equal(summary.requests, 7);
  assert.equal(summary.na, 1);
  assert.equal(summary.pq, 3);
  assert.equal(summary.classical, 4);

  const defaultRanked = sortAndFilterOrigins(origins);
  // Both ads.third.net (mixed with classical, 90KB) and cdn.third.net (classical, 50KB) rank above PQ-only www.example.com
  assert.equal(defaultRanked[0].origin, "https://ads.third.net");
  assert.equal(defaultRanked[0].status, "mixed");
  assert.equal(defaultRanked[1].origin, "https://cdn.third.net");
  assert.equal(defaultRanked[2].origin, "https://www.example.com");

  const thirdClassical = sortAndFilterOrigins(origins, {
    thirdPartyOnly: true,
    classicalOnly: true,
    search: "cdn",
  });
  assert.equal(thirdClassical.length, 1);
  assert.equal(thirdClassical[0].origin, "https://cdn.third.net");
});
