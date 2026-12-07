/**
 * Pure aggregation, filtering, sorting, and SVG chart data builders for report/site/.
 */

export function computeCategoryStats(rows = []) {
  const map = new Map();
  for (const row of rows) {
    if (!row || !row.category) continue;
    let entry = map.get(row.category);
    if (!entry) {
      entry = {
        category: row.category,
        total: 0,
        pq: 0,
        classical: 0,
        inconsistent: 0,
        other: 0,
      };
      map.set(row.category, entry);
    }
    entry.total += 1;
    if (row.status === "pq_hybrid") entry.pq += 1;
    else if (row.status === "classical") entry.classical += 1;
    else if (row.status === "inconsistent") entry.inconsistent += 1;
    else entry.other += 1;
  }

  return Array.from(map.values())
    .sort((a, b) => a.category.localeCompare(b.category))
    .map((c) => ({
      ...c,
      pqPct: c.total > 0 ? Math.round((c.pq / c.total) * 100) : 0,
    }));
}

export function filterAndSortRows(
  rows = [],
  { category = "all", status = "all", search = "", sortBy = "category", sortDir = "asc" } = {}
) {
  const q = typeof search === "string" ? search.trim().toLowerCase() : "";
  const filtered = rows.filter((r) => {
    if (category !== "all" && r.category !== category) return false;
    if (status !== "all" && r.status !== status) return false;
    if (q) {
      const hay = `${r.name || ""} ${r.hostname || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = sortDir === "desc" ? -1 : 1;
  return [...filtered].sort((a, b) => {
    switch (sortBy) {
      case "name":
        return String(a.name || "").localeCompare(String(b.name || "")) * dir;
      case "hostname":
        return String(a.hostname || "").localeCompare(String(b.hostname || "")) * dir;
      case "status":
        return String(a.status || "").localeCompare(String(b.status || "")) * dir;
      case "tlsVersion":
        return String(a.tlsVersion || "").localeCompare(String(b.tlsVersion || "")) * dir;
      case "kexGroup":
        return String(a.kexGroup || "").localeCompare(String(b.kexGroup || "")) * dir;
      case "category":
      default: {
        const cmp = String(a.category || "").localeCompare(String(b.category || ""));
        if (cmp !== 0) return cmp * dir;
        return String(a.name || "").localeCompare(String(b.name || "")) * dir;
      }
    }
  });
}

/**
 * Builds an accessible inline SVG element (via createElementNS or pure SVG data model)
 * summarizing PQ support percentages per category.
 */
export function buildChartModel(stats = []) {
  const width = 640;
  const barHeight = 26;
  const rowGap = 14;
  const padTop = 16;
  const padBottom = 16;
  const labelWidth = 150;
  const chartWidth = 380;
  const height = Math.max(80, padTop + padBottom + stats.length * (barHeight + rowGap));

  const bars = stats.map((s, idx) => {
    const y = padTop + idx * (barHeight + rowGap);
    const fillWidth = Math.round((s.pqPct / 100) * chartWidth);
    return {
      category: s.category,
      total: s.total,
      pq: s.pq,
      pqPct: s.pqPct,
      y,
      barHeight,
      labelX: 0,
      barX: labelWidth,
      chartWidth,
      fillWidth,
      textX: labelWidth + chartWidth + 10,
    };
  });

  return { width, height, bars };
}
