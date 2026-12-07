import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scoreDescriptor, tokenize } from "../src/core/scoring.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures", "descriptors.json"), "utf8")
);

test("tokenize splits camelCase, snake_case, hyphens, and letter-digit boundaries", () => {
  assert.deepEqual(tokenize("AadhaarNumber_v2"), ["aadhaar", "number", "v", "2"]);
  assert.deepEqual(tokenize("cc-number pan10Card"), ["cc", "number", "pan", "10", "card"]);
  assert.deepEqual(tokenize("user-id-search"), ["user", "id", "search"]);
});

test("fixtures satisfy docs/05 section 9 precision >= 0.95 and recall >= 0.85 gate at balanced", () => {
  const positives = FIXTURES.filter((f) => f.expected === true);
  const negatives = FIXTURES.filter((f) => f.expected === false);
  assert.ok(FIXTURES.length >= 80, `expected >= 80 fixtures, got ${FIXTURES.length}`);
  assert.ok(positives.length >= 40, `expected >= 40 positives, got ${positives.length}`);
  assert.ok(negatives.length >= 40, `expected >= 40 negatives, got ${negatives.length}`);

  let tp = 0;
  let fp = 0;
  let fn = 0;
  const misclassified = [];

  for (const item of FIXTURES) {
    const res = scoreDescriptor(item.descriptor, {
      sensitivity: "balanced",
      warnOnPasswords: false,
    });
    if (item.expected && res.flagged) tp++;
    else if (!item.expected && res.flagged) {
      fp++;
      misclassified.push({ id: item.id, expected: true === false, got: res });
    } else if (item.expected && !res.flagged) {
      fn++;
      misclassified.push({ id: item.id, expected: true, got: res });
    }
  }

  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);

  assert.ok(
    precision >= 0.95,
    `precision ${precision.toFixed(3)} < 0.95 (tp=${tp}, fp=${fp}, fn=${fn}, misclassified=${JSON.stringify(misclassified)})`
  );
  assert.ok(
    recall >= 0.85,
    `recall ${recall.toFixed(3)} < 0.85 (tp=${tp}, fp=${fp}, fn=${fn}, misclassified=${JSON.stringify(misclassified)})`
  );
});

test("thresholds strict/balanced/relaxed and warnOnPasswords behave as specified", () => {
  // Expiry autocomplete gives +6: flagged at strict (5), not balanced (8) or relaxed (10).
  const expField = { tag: "input", type: "text", autocomplete: "cc-exp", name: "exp" };
  assert.equal(scoreDescriptor(expField, { sensitivity: "strict" }).flagged, true);
  assert.equal(scoreDescriptor(expField, { sensitivity: "balanced" }).flagged, false);
  assert.equal(scoreDescriptor(expField, { sensitivity: "relaxed" }).flagged, false);

  // Password field is not flagged unless warnOnPasswords is enabled.
  const pwField = { tag: "input", type: "password", autocomplete: "current-password", name: "pw" };
  assert.equal(scoreDescriptor(pwField, { warnOnPasswords: false }).flagged, false);
  assert.equal(scoreDescriptor(pwField, { warnOnPasswords: true }).flagged, true);
});

test("weak signals require corroboration from a stronger gov_id or financial token", () => {
  const dobAlone = { tag: "input", type: "text", name: "dob", labelText: "Date of Birth" };
  assert.equal(scoreDescriptor(dobAlone, { sensitivity: "strict" }).scores.gov_id, 0);

  const dobWithGovForm = {
    tag: "input",
    type: "text",
    name: "dob",
    labelText: "Date of Birth",
    formHasGovOrFinSignal: true,
  };
  assert.equal(scoreDescriptor(dobWithGovForm, { sensitivity: "strict" }).scores.gov_id, 2);

  // Weak + PAN pattern (+6) + corroboration (+2) = 8 (passes balanced!)
  const idWithPanPattern = {
    tag: "input",
    type: "text",
    name: "id_number",
    pattern: "[A-Z]{5}[0-9]{4}[A-Z]",
  };
  const res = scoreDescriptor(idWithPanPattern, { sensitivity: "balanced" });
  assert.equal(res.flagged, true);
  assert.equal(res.category, "gov_id");
});
