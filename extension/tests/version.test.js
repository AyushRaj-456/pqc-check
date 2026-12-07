import test from "node:test";
import assert from "node:assert/strict";
import { browserReadiness, parseChromeMajor } from "../src/core/version.js";

test("parseChromeMajor parses Chrome UAs and ignores forks/iOS", () => {
  assert.equal(
    parseChromeMajor(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.85 Safari/537.36"
    ),
    131
  );
  assert.equal(
    parseChromeMajor(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0"
    ),
    null
  );
  assert.equal(
    parseChromeMajor(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/116.0.0.0"
    ),
    null
  );
  assert.equal(
    parseChromeMajor(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1"
    ),
    null
  );
  assert.equal(
    parseChromeMajor("Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0"),
    null
  );
});

test("browserReadiness classifies Chrome 131+ ready, <131 outdated, non-Chrome unknown", () => {
  assert.deepEqual(browserReadiness(131), { status: "ready", major: 131 });
  assert.deepEqual(browserReadiness(135), { status: "ready", major: 135 });
  assert.deepEqual(browserReadiness(130), { status: "outdated", major: 130 });
  assert.deepEqual(browserReadiness(124), { status: "outdated", major: 124 });
  assert.deepEqual(browserReadiness(""), { status: "unknown", major: null });
  assert.deepEqual(
    browserReadiness(
      "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/132.0.0.0 Safari/537.36"
    ),
    { status: "ready", major: 132 }
  );
});
