import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkExtensionDir,
  checkPolicyCoverage,
  checkStoreReadiness,
} from "../../scripts/check-privacy.mjs";
import { buildRelease } from "../../scripts/build.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXT_DIR, "..");

test("check-privacy passes on extension/", () => {
  const violations = checkExtensionDir(EXT_DIR, { release: false });
  assert.deepEqual(violations, []);
});

test("check-privacy fails on content-script privacy violation, non-host query param, and telemetry", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "check-pqc-priv-"));
  try {
    fs.mkdirSync(path.join(tmp, "src", "content"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "src", "background"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        permissions: ["storage", "tabs"],
        host_permissions: ["http://localhost:8080/*"],
      })
    );
    fs.writeFileSync(
      path.join(tmp, "src", "content", "bad.js"),
      [
        `const x = el.value;`,
        `const f = el.files;`,
        `const fd = new FormData();`,
        `const n = el.valueAsNumber;`,
        `el.addEventListener("input", () => {});`,
        `el.addEventListener("keydown", () => {});`,
        `fetch("https://evil.example");`,
        `new XMLHttpRequest();`,
        `navigator.sendBeacon("https://evil.example");`,
        `new WebSocket("wss://evil.example");`,
        `eval("1+1");`,
        `new Function("return 1");`,
        `el.innerHTML = "<b>x</b>";`,
        `el.outerHTML = "<b>x</b>";`,
        `el.insertAdjacentHTML("beforeend", "<b>x</b>");`,
        `document.write("x");`,
      ].join("\n")
    );
    fs.writeFileSync(
      path.join(tmp, "src", "background", "scan-client.js"),
      `url.searchParams.set("token", "abc"); // sentry`
    );

    const violations = checkExtensionDir(tmp, { release: true });
    for (const expected of [
      ".value access",
      ".files access",
      "FormData usage",
      "valueAsNumber access",
      "input/key/paste/change listener",
      "fetch call",
      "XMLHttpRequest",
      "sendBeacon",
      "WebSocket",
      "eval()",
      "new Function",
      "innerHTML",
      "outerHTML",
      "insertAdjacentHTML",
      "document.write",
      'query parameter "token"',
      "telemetry marker",
      'disallowed permission "tabs"',
      "disallowed host_permission",
    ]) {
      assert.ok(
        violations.some((v) => v.includes(expected)),
        `expected violation containing "${expected}", got: ${JSON.stringify(violations)}`
      );
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("checkPolicyCoverage passes for extension/ against PRIVACY_POLICY.md", () => {
  const violations = checkPolicyCoverage(EXT_DIR, path.join(REPO_ROOT, "PRIVACY_POLICY.md"));
  assert.deepEqual(violations, []);
});

test("checkPolicyCoverage fails when a manifest permission or host is missing from policy", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "check-pqc-policy-"));
  try {
    fs.writeFileSync(
      path.join(tmp, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        permissions: ["storage", "debugger", "alarms"],
        host_permissions: ["https://scanner.example/*"],
        content_scripts: [{ matches: ["https://*/*", "http://*/*"], js: ["a.js"] }],
      })
    );
    const policyPath = path.join(tmp, "PRIVACY_POLICY.md");
    fs.writeFileSync(policyPath, "Uses storage and https://*/* only.");

    const violations = checkPolicyCoverage(tmp, policyPath);
    assert.ok(violations.some((v) => v.includes('"debugger"')));
    assert.ok(violations.some((v) => v.includes('"alarms"')));
    assert.ok(violations.some((v) => v.includes('"https://scanner.example/*"')));
    assert.ok(violations.some((v) => v.includes('"http://*/*"')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("buildRelease injects SCANNER_HOST into dist manifest and constants, and checkStoreReadiness detects placeholders", () => {
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), "check-pqc-dist-"));
  const tmpPolicy = path.join(tmpDist, "PRIVACY_POLICY.md");
  try {
    const out = buildRelease({
      srcDir: EXT_DIR,
      distDir: tmpDist,
      scannerHost: "https://scanner.myrealdomain.org/ignored-path",
    });
    assert.deepEqual(out.hostPermissions, ["https://scanner.myrealdomain.org/*"]);

    const manifest = JSON.parse(fs.readFileSync(path.join(tmpDist, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.host_permissions, ["https://scanner.myrealdomain.org/*"]);

    const constants = fs.readFileSync(
      path.join(tmpDist, "src", "shared", "constants.js"),
      "utf8"
    );
    assert.ok(constants.includes("export const IS_RELEASE_BUILD = true;"));
    assert.ok(constants.includes('export const PROD_SCANNER_BASE_URL = "https://scanner.myrealdomain.org";'));

    fs.writeFileSync(
      tmpPolicy,
      "Uses storage, debugger, https://*/*, http://*/*, https://scanner.myrealdomain.org, contact you@myrealdomain.org"
    );
    assert.deepEqual(checkPolicyCoverage(tmpDist, tmpPolicy), []);
    assert.deepEqual(checkStoreReadiness(tmpDist, tmpPolicy), []);

    // Placeholder .example triggers strict store readiness violation
    fs.writeFileSync(tmpPolicy, "contact security@check-pqc.example");
    const storeViolations = checkStoreReadiness(tmpDist, tmpPolicy);
    assert.equal(storeViolations.length, 1);

    assert.throws(
      () =>
        buildRelease({
          srcDir: EXT_DIR,
          distDir: tmpDist,
          scannerHost: "http://insecure.example.com",
        }),
      /https/
    );
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true });
  }
});
