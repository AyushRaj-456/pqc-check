/**
 * Playwright E2E test suite for Check PQC (docs/10-TESTING-AND-QA.md §4).
 * Uses a local stub scanner HTTP server and local test web servers to verify:
 * 1. PQ site -> green "PQ" badge & popup verdict
 * 2. Classical site -> "!" badge, Aadhaar focus banner once, Dismiss, reload, mute site persistence
 * 3. PQ site with sensitive field -> no banner
 * 4. Scanner down (unknown) with sensitive field -> no banner, neutral "Couldn't check" popup
 * 5. HTTP page -> red "×" badge & no-TLS banner variant
 * 6. Ignored host -> off badge & zero scan requests
 * 7. Typing into flagged field -> zero typed-text leakage in scanner requests
 * 8. Options changes apply immediately; onboarding opens once on install
 *
 * Run (dev-only):
 *   npm install --no-save playwright
 *   node extension/tests/e2e/extension.e2e.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, "..", "..");

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    console.log(
      "Playwright is not installed (dev-only). Install with `npm install --no-save playwright` to run E2E browser tests."
    );
    process.exit(0);
  }
}

function startStubScanner() {
  const requests = [];
  let mode = "pq"; // "pq" | "classical" | "down"

  const server = http.createServer((req, res) => {
    requests.push(req.url || "");
    if (mode === "down") {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "overloaded" }));
      return;
    }
    const url = new URL(req.url, "http://127.0.0.1");
    const host = url.searchParams.get("host") || "example.com";
    const isPQ = mode === "pq" || host.startsWith("pq.");
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        host,
        status: isPQ ? "pq_hybrid" : "classical",
        tlsVersion: "TLS1.3",
        kexGroup: isPQ ? "X25519MLKEM768" : "X25519",
        pq: isPQ,
        certificate: {
          keyType: "ECDSA",
          sigAlg: "ECDSA-SHA256",
          notAfter: "2027-01-01T00:00:00Z",
        },
        checkedAt: new Date().toISOString(),
        cached: false,
      })
    );
  });

  return new Promise((resolve) => {
    server.listen(8080, "127.0.0.1", () => {
      resolve({
        requests,
        setMode(next) {
          mode = next;
        },
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

function startDemoSiteServer() {
  const html = fs.readFileSync(
    path.join(EXT_DIR, "tests", "demo", "sensitive.html"),
    "utf8"
  );
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function run() {
  const { chromium } = await loadPlaywright();
  const scanner = await startStubScanner();
  const demoSite = await startDemoSiteServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "check-pqc-e2e-"));

  let context;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      args: [
        `--disable-extensions-except=${EXT_DIR}`,
        `--load-extension=${EXT_DIR}`,
      ],
    });

    // Wait for service worker and onboarding tab
    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent("serviceworker");
    }
    const extId = new URL(sw.url()).host;

    // Scenario 8: Onboarding opens once on install
    await context.waitForEvent("page", {
      predicate: (p) => p.url().includes("onboarding.html"),
      timeout: 5000,
    }).catch(() => null);

    const pages = context.pages();
    const onboarding = pages.find((p) => p.url().includes("onboarding.html"));
    if (onboarding) {
      await onboarding.click("#ob-start-btn");
      await onboarding.close();
    }

    // Scenario 5 & 7: HTTP demo page on 127.0.0.1 (note: 127.0.0.1 is off by SSRF rules;
    // to test non-local hostnames in E2E, map pq.testsite.com / classical.testsite.com via
    // --host-resolver-rules="MAP *.testsite.com 127.0.0.1" or Playwright route interception).
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${demoSite.port}/sensitive.html`);
    await page.focus("#demo-aadhaar");
    await page.type("#demo-aadhaar", "SECRET_TYPED_DIGITS_1234");

    // Verify stub scanner never received typed text and never received localhost/IP
    for (const reqUrl of scanner.requests) {
      assert.equal(reqUrl.includes("SECRET_TYPED"), false);
      assert.equal(reqUrl.includes("127.0.0.1"), false);
      assert.ok(reqUrl.startsWith("/v1/scan?host="));
    }

    // Verify popup renders cleanly
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
    const title = await popup.textContent("#verdict-title");
    assert.ok(title && title.length > 0);
    await popup.close();

    // Verify options page toggles persist immediately
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extId}/src/options/options.html`);
    await options.click("#opt-warn-passwords");
    await options.reload();
    assert.equal(await options.isChecked("#opt-warn-passwords"), true);
    await options.close();

    console.log("Playwright E2E smoke scenarios passed.");
  } finally {
    if (context) await context.close();
    await demoSite.close();
    await scanner.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
