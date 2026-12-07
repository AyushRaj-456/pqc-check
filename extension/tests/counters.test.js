import test from "node:test";
import assert from "node:assert/strict";
import {
  isoWeekKey,
  pruneWeeks,
  recordLoad,
  summarizeWeek,
} from "../src/core/counters.js";

test("isoWeekKey handles year boundaries per ISO 8601", () => {
  assert.equal(isoWeekKey(new Date("2024-12-30T12:00:00Z")), "2025-W01");
  assert.equal(isoWeekKey(new Date("2023-01-01T12:00:00Z")), "2022-W52");
  assert.equal(isoWeekKey(new Date("2021-01-01T12:00:00Z")), "2020-W53");
  assert.equal(isoWeekKey(new Date("2026-12-05T12:00:00Z")), "2026-W49");
});

test("summarizeWeek hides score when knownTotal < 5 and excludes unknown from denominator", () => {
  const date = new Date("2026-12-05T12:00:00Z");
  let counters = {};

  // 4 known loads + 3 unknown loads => knownTotal=4 (<5), score hidden
  for (let i = 0; i < 3; i++) counters = recordLoad(counters, "pq_hybrid", date);
  counters = recordLoad(counters, "classical", date);
  for (let i = 0; i < 3; i++) counters = recordLoad(counters, "unreachable", date);

  const s1 = summarizeWeek(counters, date);
  assert.equal(s1.knownTotal, 4);
  assert.equal(s1.counts.unknown, 3);
  assert.equal(s1.show, false);
  assert.equal(s1.percentage, null);

  // 5th known load (no_tls) => 3 / 5 = 60%
  counters = recordLoad(counters, "no_tls", date);
  const s2 = summarizeWeek(counters, date);
  assert.equal(s2.knownTotal, 5);
  assert.equal(s2.show, true);
  assert.equal(s2.percentage, 60);

  // Verify no hostnames or arbitrary keys survive
  assert.deepEqual(Object.keys(s2.counts).sort(), [
    "classical",
    "no_tls",
    "pq_hybrid",
    "unknown",
  ]);
});

test("pruneWeeks retains only the 12 most recent ISO weeks", () => {
  let counters = {};
  const start = Date.UTC(2026, 0, 5, 12, 0, 0); // 2026-W02
  for (let w = 0; w < 15; w++) {
    counters = recordLoad(counters, "pq_hybrid", new Date(start + w * 7 * 86_400_000));
  }
  const pruned = pruneWeeks(counters, 12);
  const keys = Object.keys(pruned).sort();
  assert.equal(keys.length, 12);
  assert.equal(keys[0], "2026-W05");
  assert.equal(keys[11], "2026-W16");
});
