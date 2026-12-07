import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildChartModel,
  computeCategoryStats,
  filterAndSortRows,
} from "../../report/site/render.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_DIR = path.resolve(__dirname, "..", "..", "report", "site");

test("report/site render helpers compute category stats, filter/sort, and SVG chart model from sample data", () => {
  const sample = JSON.parse(
    fs.readFileSync(path.join(SITE_DIR, "sample-results.json"), "utf8")
  );
  const stats = computeCategoryStats(sample.rows);
  assert.equal(stats.length, 1);
  assert.equal(stats[0].category, "sample_test");
  assert.equal(stats[0].total, 3);
  assert.equal(stats[0].pq, 1);
  assert.equal(stats[0].classical, 1);
  assert.equal(stats[0].inconsistent, 1);
  assert.equal(stats[0].pqPct, 33);

  const chart = buildChartModel(stats);
  assert.equal(chart.bars.length, 1);
  assert.ok(chart.bars[0].fillWidth > 0);

  const onlyInconsistent = filterAndSortRows(sample.rows, {
    status: "inconsistent",
  });
  assert.equal(onlyInconsistent.length, 1);
  assert.equal(onlyInconsistent[0].hostname, "iana.org");
});
