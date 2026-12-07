import test from "node:test";
import assert from "node:assert/strict";
import { classifyHost, normalizeHostEntry } from "../src/core/hostrules.js";

test("classifyHost handles 45+ eligible and ineligible host cases", () => {
  const cases = [
    // Eligible HTTPS/HTTP public hosts
    { input: { host: "example.com", scheme: "https:" }, eligible: true, host: "example.com", scheme: "https" },
    { input: { host: "SUB.Example.COM", scheme: "https:" }, eligible: true, host: "sub.example.com", scheme: "https" },
    { input: { host: "example.com.", scheme: "https:" }, eligible: true, host: "example.com", scheme: "https" },
    { input: { host: "example.org", scheme: "http:" }, eligible: true, host: "example.org", scheme: "http" },
    { input: { host: "xn--bcher-kva.de", scheme: "https:" }, eligible: true, host: "xn--bcher-kva.de", scheme: "https" },
    { input: { host: "bücher.de", scheme: "https:" }, eligible: true, host: "xn--bcher-kva.de", scheme: "https" },
    { input: { host: "my-bank-01.co.in", scheme: "https:" }, eligible: true, host: "my-bank-01.co.in", scheme: "https" },
    { input: "https://cloudflare.com/cdn-cgi/trace", eligible: true, host: "cloudflare.com", scheme: "https" },
    { input: "https://example.com:443/path", eligible: true, host: "example.com", scheme: "https" },
    { input: "http://example.com:80/", eligible: true, host: "example.com", scheme: "http" },

    // Non-http(s) schemes
    { input: { host: "settings", scheme: "chrome:" }, eligible: false, reason: "not_web" },
    { input: "chrome://extensions", eligible: false, reason: "not_web" },
    { input: "chrome-extension://abcdef/popup.html", eligible: false, reason: "not_web" },
    { input: "file:///C:/Users/test/index.html", eligible: false, reason: "not_web" },
    { input: "about:blank", eligible: false, reason: "not_web" },
    { input: "data:text/html,hi", eligible: false, reason: "not_web" },
    { input: "blob:https://example.com/123", eligible: false, reason: "not_web" },
    { input: "ftp://files.example.com", eligible: false, reason: "not_web" },
    { input: "edge://settings", eligible: false, reason: "not_web" },

    // IPv4 / IPv6 / decimal / hex / octal literals
    { input: { host: "127.0.0.1", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "127.0.0.1", scheme: "http:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "10.0.0.1", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "172.16.0.1", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "192.168.1.1", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "169.254.169.254", scheme: "http:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "1.1.1.1", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "8.8.8.8", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "[::1]", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "::1", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "[2606:4700:4700::1111]", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "2130706433", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "0x7f.0.0.1", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "0177.0.0.1", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "127.1", scheme: "https:" }, eligible: false, reason: "local_or_private" },

    // Local / reserved / single-label names
    { input: { host: "localhost", scheme: "http:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "localhost.", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "app.localhost", scheme: "http:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "printer.local", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "router.lan", scheme: "http:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "api.internal", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "nas.home.arpa", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "sso.corp", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "portal.intranet", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "staging.test", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "bad.invalid", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "site.example", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "hidden.onion", scheme: "https:" }, eligible: false, reason: "local_or_private" },
    { input: { host: "myserver", scheme: "https:" }, eligible: false, reason: "local_or_private" },

    // Non-standard ports, malformed syntax, empty
    { input: "https://example.com:8443/app", eligible: false, reason: "ineligible" },
    { input: { host: "example.com:8080", scheme: "http:" }, eligible: false, reason: "ineligible" },
    { input: { host: "example.com", scheme: "https:", port: "8443" }, eligible: false, reason: "ineligible" },
    { input: "https://user:pass@example.com/", eligible: false, reason: "ineligible" },
    { input: { host: "-bad.example.com", scheme: "https:" }, eligible: false, reason: "ineligible" },
    { input: { host: "bad..example.com", scheme: "https:" }, eligible: false, reason: "ineligible" },
    { input: { host: "", scheme: "https:" }, eligible: false, reason: "ineligible" },
    { input: "", eligible: false, reason: "ineligible" },
  ];

  assert.ok(cases.length >= 45);
  for (const tc of cases) {
    const got = classifyHost(tc.input);
    assert.equal(got.eligible, tc.eligible, `input=${JSON.stringify(tc.input)}`);
    if (tc.eligible) {
      assert.equal(got.host, tc.host);
      assert.equal(got.scheme, tc.scheme);
    } else {
      assert.equal(got.reason, tc.reason, `input=${JSON.stringify(tc.input)}`);
    }
  }
});

test("normalizeHostEntry strips trailing dot and rejects invalid entries", () => {
  assert.equal(normalizeHostEntry("  Example.COM. "), "example.com");
  assert.equal(normalizeHostEntry("localhost"), null);
  assert.equal(normalizeHostEntry("127.0.0.1"), null);
  assert.equal(normalizeHostEntry("bad host"), null);
});
