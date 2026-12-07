/**
 * Pure export builders (JSON, RFC 4180 CSV with formula-injection neutralisation,
 * and self-contained script-free printable HTML) per docs/08-DEEP-ANALYSIS-SPEC.md §7.
 * All URLs are strictly reduced to origins; full paths and queries are never emitted.
 */

import { extractOrigin } from "./classification.js";

function sanitizeOriginField(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  const { origin } = extractOrigin(value);
  return origin || value.split("/").slice(0, 3).join("/");
}

/**
 * Builds the JSON export object matching docs/08-DEEP-ANALYSIS-SPEC.md §7.
 */
export function buildJsonExport({
  pageOrigin = "",
  summary = {},
  origins = [],
  version = "0.1.0",
  generatedAt = new Date().toISOString(),
} = {}) {
  const safePageOrigin = sanitizeOriginField(pageOrigin);
  return {
    tool: "Check PQC",
    version: String(version),
    generatedAt,
    page: {
      origin: safePageOrigin,
      title: null,
    },
    summary: {
      origins: Number(summary.origins) || 0,
      requests: Number(summary.requests) || 0,
      pq: Number(summary.pq) || 0,
      classical: Number(summary.classical) || 0,
      noTls: Number(summary.noTls) || 0,
      unknown: Number(summary.unknown) || 0,
      na: Number(summary.na) || 0,
      bytes: Number(summary.bytes) || 0,
    },
    origins: origins.map((row) => ({
      origin: sanitizeOriginField(row.origin),
      party: row.party === "first" ? "first" : "third",
      requests: Number(row.requests) || 0,
      bytes: Number(row.bytes) || 0,
      tls: Array.isArray(row.tls) ? row.tls.map(String) : [],
      groups: Array.isArray(row.groups) ? row.groups.map(String) : [],
      status: String(row.status || "unknown"),
    })),
    notes: [
      "Observed locally from this browser; cached responses carry no handshake data.",
      "Origins only; no full URLs, paths, or query parameters are included.",
    ],
  };
}

/**
 * Neutralises spreadsheet formula injection (=, +, -, @, tab, CR) and
 * applies RFC 4180 CSV escaping.
 */
export function escapeCsvCell(value) {
  let str = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(str) || /^\s+[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvExport(origins = []) {
  const header = ["origin", "party", "requests", "bytes", "tls", "groups", "status"].join(",");
  const rows = origins.map((row) => {
    const safeOrigin = sanitizeOriginField(row.origin);
    const tlsStr = Array.isArray(row.tls) ? row.tls.join(";") : "";
    const groupsStr = Array.isArray(row.groups) ? row.groups.join(";") : "";
    return [
      escapeCsvCell(safeOrigin),
      escapeCsvCell(row.party === "first" ? "first" : "third"),
      escapeCsvCell(Number(row.requests) || 0),
      escapeCsvCell(Number(row.bytes) || 0),
      escapeCsvCell(tlsStr),
      escapeCsvCell(groupsStr),
      escapeCsvCell(row.status || "unknown"),
    ].join(",");
  });
  return [header, ...rows].join("\r\n") + "\r\n";
}

export function escapeHtml(value) {
  const str = value === null || value === undefined ? "" : String(value);
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Builds a self-contained, script-free, print-friendly HTML report (origins only).
 */
export function buildHtmlExport({
  pageOrigin = "",
  summary = {},
  origins = [],
  version = "0.1.0",
  generatedAt = new Date().toISOString(),
} = {}) {
  const safePageOrigin = sanitizeOriginField(pageOrigin);
  const rowsHtml = origins
    .map((row) => {
      const origin = escapeHtml(sanitizeOriginField(row.origin));
      const party = escapeHtml(row.party === "first" ? "first" : "third");
      const reqs = escapeHtml(Number(row.requests) || 0);
      const bytes = escapeHtml(Number(row.bytes) || 0);
      const tls = escapeHtml(Array.isArray(row.tls) ? row.tls.join(", ") : "");
      const groups = escapeHtml(Array.isArray(row.groups) ? row.groups.join(", ") : "");
      const status = escapeHtml(row.status || "unknown");
      return `<tr><td><code>${origin}</code></td><td>${party}</td><td>${reqs}</td><td>${bytes}</td><td>${tls || "—"}</td><td>${groups || "—"}</td><td>${status}</td></tr>`;
    })
    .join("\n      ");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Check PQC Deep Analysis Report — ${escapeHtml(safePageOrigin || "Capture")}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 24px; line-height: 1.45; }
    h1 { font-size: 20px; margin: 0 0 6px; }
    .meta { color: #475569; font-size: 13px; margin: 0 0 16px; }
    .summary { display: flex; flex-wrap: wrap; gap: 16px; padding: 12px; border: 1px solid #cbd5e1; border-radius: 6px; margin-bottom: 16px; font-size: 14px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; }
    code { font-family: ui-monospace, Menlo, Consolas, monospace; word-break: break-all; }
    .note { margin-top: 16px; font-size: 12.5px; color: #475569; }
    @media print { body { margin: 8mm; } }
  </style>
</head>
<body>
  <h1>Check PQC: Deep Analysis Report</h1>
  <p class="meta">Page origin: <code>${escapeHtml(safePageOrigin || "—")}</code> · Generated: ${escapeHtml(generatedAt)} · Version: ${escapeHtml(version)}</p>
  <div class="summary">
    <span><strong>Origins:</strong> ${escapeHtml(Number(summary.origins) || 0)}</span>
    <span><strong>Requests (with TLS check):</strong> ${escapeHtml(Number(summary.requests) || 0)}</span>
    <span><strong>PQ:</strong> ${escapeHtml(Number(summary.pq) || 0)}</span>
    <span><strong>Classical:</strong> ${escapeHtml(Number(summary.classical) || 0)}</span>
    <span><strong>No TLS:</strong> ${escapeHtml(Number(summary.noTls) || 0)}</span>
    <span><strong>Cached / N/A:</strong> ${escapeHtml(Number(summary.na) || 0)}</span>
    <span><strong>Bytes:</strong> ${escapeHtml(Number(summary.bytes) || 0)}</span>
  </div>
  <table>
    <thead>
      <tr>
        <th>Origin</th>
        <th>Party</th>
        <th>Requests</th>
        <th>Bytes</th>
        <th>TLS</th>
        <th>Key exchange</th>
        <th>Status</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
  <p class="note">Observed locally from Chrome DevTools Protocol Network events. Cached responses carry no handshake data. Only origins are recorded; full URLs, paths, and queries are omitted.</p>
</body>
</html>
`;
}
