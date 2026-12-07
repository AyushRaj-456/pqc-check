import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCsvExport,
  buildHtmlExport,
  buildJsonExport,
  escapeCsvCell,
  escapeHtml,
} from "../src/core/export.js";

test("buildJsonExport adheres to docs/08 schema and strips full URLs", () => {
  const out = buildJsonExport({
    pageOrigin: "https://example.com/secret/page?token=abc",
    summary: { origins: 1, requests: 2, pq: 0, classical: 2, noTls: 0, unknown: 0, na: 0, bytes: 2048 },
    origins: [
      {
        origin: "https://cdn.example.net/script.js?key=123",
        party: "third",
        requests: 2,
        bytes: 2048,
        tls: ["TLS 1.3"],
        groups: ["X25519"],
        status: "classical",
      },
    ],
    version: "0.1.0",
    generatedAt: "2026-12-05T10:00:00Z",
  });

  assert.equal(out.tool, "Check PQC");
  assert.equal(out.page.origin, "https://example.com");
  assert.equal(out.page.title, null);
  assert.equal(out.origins[0].origin, "https://cdn.example.net");
  const serialized = JSON.stringify(out);
  assert.equal(serialized.includes("secret"), false);
  assert.equal(serialized.includes("token=abc"), false);
  assert.equal(serialized.includes("key=123"), false);
});

test("escapeCsvCell neutralises formula injection and applies RFC 4180 quoting", () => {
  assert.equal(escapeCsvCell("=cmd|' /C calc'!A0"), "'=cmd|' /C calc'!A0");
  assert.equal(escapeCsvCell("+1+1"), "'+1+1");
  assert.equal(escapeCsvCell("-2+3"), "'-2+3");
  assert.equal(escapeCsvCell("@SUM(A1:A2)"), "'@SUM(A1:A2)");
  assert.equal(escapeCsvCell("\t=1"), "'\t=1");
  assert.equal(escapeCsvCell(`a,"b",c`), `"a,""b"",c"`);

  const csv = buildCsvExport([
    {
      origin: "https://evil.example/path?q=1",
      party: "third",
      requests: 1,
      bytes: 100,
      tls: ["TLS 1.3"],
      groups: ["=HYPERLINK(\"http://bad\")"],
      status: "classical",
    },
  ]);
  assert.ok(csv.startsWith("origin,party,requests,bytes,tls,groups,status\r\n"));
  assert.ok(csv.includes(`"'=HYPERLINK(""http://bad"")"`));
  assert.equal(csv.includes("/path?q=1"), false);
});

test("buildHtmlExport escapes HTML and contains zero script tags or full URLs", () => {
  assert.equal(escapeHtml(`<script>alert("x")</script>`), "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");

  const html = buildHtmlExport({
    pageOrigin: "https://example.com/private?auth=1",
    summary: { origins: 1, requests: 1, pq: 0, classical: 1, noTls: 0, na: 0, bytes: 512 },
    origins: [
      {
        origin: "https://cdn.example.net/a/b?c=d",
        party: "third",
        requests: 1,
        bytes: 512,
        tls: ["TLS 1.3"],
        groups: ["<img src=x onerror=alert(1)>"],
        status: "classical",
      },
    ],
    version: "0.1.0",
  });

  assert.equal(/<script\b/i.test(html), false);
  assert.equal(html.includes("<img src=x"), false);
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.equal(html.includes("auth=1"), false);
  assert.equal(html.includes("/a/b?c=d"), false);
});
