/**
 * Pure weekly browsing score counters per docs/03-EXTENSION-SPEC.md §7.
 * Stores counts per ISO week only — never hostnames or URLs.
 */

export const MAX_COUNTER_WEEKS = 12;
export const MIN_SCORE_TOTAL = 5;

const BUCKETS = new Set(["pq_hybrid", "classical", "no_tls", "unknown"]);

/**
 * Computes the ISO 8601 week key ("YYYY-Www") in UTC for a Date or timestamp.
 */
export function isoWeekKey(dateInput = new Date()) {
  const src = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const d = new Date(
    Date.UTC(src.getUTCFullYear(), src.getUTCMonth(), src.getUTCDate())
  );
  const dayNum = d.getUTCDay() || 7; // Mon=1 .. Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86_400_000 + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, "0")}`;
}

export function mapStatusToCounterBucket(status) {
  switch (status) {
    case "pq_hybrid":
      return "pq_hybrid";
    case "classical":
      return "classical";
    case "no_tls":
      return "no_tls";
    case "unreachable":
    case "blocked":
    case "error":
    case "unknown":
      return "unknown";
    default:
      return null;
  }
}

function emptyWeek() {
  return { pq_hybrid: 0, classical: 0, no_tls: 0, unknown: 0 };
}

export function sanitizeCounters(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const clean = {};
  for (const [week, counts] of Object.entries(raw)) {
    if (!/^\d{4}-W\d{2}$/.test(week)) continue;
    if (!counts || typeof counts !== "object" || Array.isArray(counts)) continue;
    const entry = emptyWeek();
    for (const k of BUCKETS) {
      const v = counts[k];
      entry[k] = Number.isInteger(v) && v >= 0 ? v : 0;
    }
    clean[week] = entry;
  }
  return pruneWeeks(clean, MAX_COUNTER_WEEKS);
}

export function pruneWeeks(counters, maxWeeks = MAX_COUNTER_WEEKS) {
  const keys = Object.keys(counters).sort((a, b) => b.localeCompare(a));
  const kept = {};
  for (const key of keys.slice(0, maxWeeks)) {
    kept[key] = counters[key];
  }
  return kept;
}

/**
 * Returns a new counters map with the bucket for status incremented for weekKey.
 * Keeps only the most recent 12 ISO weeks.
 */
export function recordLoad(counters, status, dateInput = new Date()) {
  const bucket = mapStatusToCounterBucket(status);
  if (!bucket) return sanitizeCounters(counters);

  const next = sanitizeCounters(counters);
  const week = isoWeekKey(dateInput);
  const cur = next[week] ? { ...next[week] } : emptyWeek();
  cur[bucket] += 1;
  next[week] = cur;
  return pruneWeeks(next, MAX_COUNTER_WEEKS);
}

/**
 * Computes weekly summary for the given ISO week.
 * Score excludes "unknown" and is shown only when (pq_hybrid + classical + no_tls) >= 5.
 */
export function summarizeWeek(counters, dateInput = new Date()) {
  const clean = sanitizeCounters(counters);
  const week = isoWeekKey(dateInput);
  const cur = clean[week] || emptyWeek();
  const knownTotal = cur.pq_hybrid + cur.classical + cur.no_tls;
  const show = knownTotal >= MIN_SCORE_TOTAL;
  const percentage = show ? Math.round((cur.pq_hybrid / knownTotal) * 100) : null;

  return {
    week,
    counts: cur,
    knownTotal,
    show,
    percentage,
  };
}
