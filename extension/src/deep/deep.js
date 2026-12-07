/**
 * Deep Analysis developer page controller.
 * Captures per-origin TLS key exchange details locally via service-worker
 * chrome.debugger orchestration and exports JSON / CSV / printable HTML.
 */

import { MSG } from "../shared/messages.js";
import { STORAGE_KEYS } from "../shared/storage-schema.js";
import { sortAndFilterOrigins } from "../core/classification.js";
import { buildCsvExport, buildHtmlExport, buildJsonExport } from "../core/export.js";

function msg(key, subs) {
  if (typeof chrome !== "undefined" && chrome.i18n?.getMessage) {
    return chrome.i18n.getMessage(key, subs) || key;
  }
  return key;
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const el = {
  heading: document.getElementById("deep-heading"),
  subtitle: document.getElementById("deep-subtitle"),
  explainerHeading: document.getElementById("deep-explainer-heading"),
  bannerNotice: document.getElementById("deep-banner-notice"),
  limitsNote: document.getElementById("deep-limits-note"),
  btnStart: document.getElementById("btn-start"),
  btnStop: document.getElementById("btn-stop"),
  btnReload: document.getElementById("btn-reload"),
  btnClear: document.getElementById("btn-clear"),
  chkClearNav: document.getElementById("chk-clear-nav"),
  lblClearNav: document.getElementById("lbl-clear-nav"),
  statusMsg: document.getElementById("deep-status-msg"),
  errorMsg: document.getElementById("deep-error-msg"),
  summaryHeading: document.getElementById("summary-heading"),
  summaryCounts: document.getElementById("summary-counts"),
  summaryPcts: document.getElementById("summary-pcts"),
  summaryMeta: document.getElementById("summary-meta"),
  filterThird: document.getElementById("filter-third"),
  lblFilterThird: document.getElementById("lbl-filter-third"),
  filterClassical: document.getElementById("filter-classical"),
  lblFilterClassical: document.getElementById("lbl-filter-classical"),
  lblSearch: document.getElementById("lbl-search"),
  filterSearch: document.getElementById("filter-search"),
  lblExport: document.getElementById("lbl-export"),
  btnExportJson: document.getElementById("btn-export-json"),
  btnExportCsv: document.getElementById("btn-export-csv"),
  btnExportHtml: document.getElementById("btn-export-html"),
  tableHeading: document.getElementById("table-heading"),
  emptyState: document.getElementById("empty-state"),
  table: document.getElementById("origins-table"),
  tbody: document.getElementById("origins-tbody"),
  footer: document.getElementById("deep-footer"),
};

const params = new URLSearchParams(window.location.search);
const parsedTabId = Number.parseInt(params.get("tabId") || "", 10);
const targetTabId = Number.isInteger(parsedTabId) && parsedTabId >= 0 ? parsedTabId : undefined;

let latestState = null;
let sortBy = "default";
let sortDir = "desc";

function sendRuntimeMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (reply) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(reply || null);
    });
  });
}

function applyLabels() {
  document.title = msg("deep_page_title");
  el.heading.textContent = msg("deep_heading");
  el.subtitle.textContent = msg("deep_subtitle");
  el.explainerHeading.textContent = msg("deep_heading");
  el.bannerNotice.textContent = msg("deep_banner_notice");
  el.limitsNote.textContent = msg("deep_limits_note");
  el.btnStart.textContent = msg("deep_btn_start");
  el.btnStop.textContent = msg("deep_btn_stop");
  el.btnReload.textContent = msg("deep_btn_reload");
  el.btnClear.textContent = msg("deep_btn_clear");
  el.lblClearNav.textContent = msg("deep_clear_on_nav");
  el.summaryHeading.textContent = msg("deep_summary_heading");
  el.lblFilterThird.textContent = msg("deep_filter_third");
  el.lblFilterClassical.textContent = msg("deep_filter_classical");
  el.lblSearch.textContent = msg("deep_search_placeholder");
  el.filterSearch.placeholder = msg("deep_search_placeholder");
  el.lblExport.textContent = msg("deep_export_label");
  el.btnExportJson.textContent = "JSON";
  el.btnExportCsv.textContent = "CSV";
  el.btnExportHtml.textContent = "HTML";
  el.tableHeading.textContent = msg("deep_table_heading");
  el.footer.textContent = msg("footer_scope_note");

  const colMap = {
    origin: "deep_col_origin",
    party: "deep_col_party",
    requests: "deep_col_requests",
    bytes: "deep_col_bytes",
    tls: "deep_col_tls",
    groups: "deep_col_groups",
    status: "deep_col_status",
  };
  for (const btn of document.querySelectorAll(".sort-btn")) {
    const col = btn.dataset.col;
    if (colMap[col]) {
      btn.textContent = msg(colMap[col]);
    }
  }
}

function errorMessageForCode(code) {
  switch (code) {
    case "already_attached":
      return msg("deep_err_already_attached");
    case "restricted_page":
      return msg("deep_err_restricted");
    case "already_running":
      return msg("deep_err_already_running");
    default:
      return msg("deep_err_attach_failed");
  }
}

function renderTable(origins) {
  const rows = sortAndFilterOrigins(origins, {
    sortBy,
    sortDir,
    thirdPartyOnly: el.filterThird.checked,
    classicalOnly: el.filterClassical.checked,
    search: el.filterSearch.value,
  });

  el.tbody.replaceChildren();
  if (rows.length === 0) {
    el.table.hidden = true;
    el.emptyState.hidden = false;
    el.emptyState.textContent = msg("deep_empty_state");
    return;
  }

  el.emptyState.hidden = true;
  el.table.hidden = false;

  for (const row of rows) {
    const tr = document.createElement("tr");

    const tdOrigin = document.createElement("td");
    const code = document.createElement("code");
    code.textContent = row.origin;
    tdOrigin.appendChild(code);

    const tdParty = document.createElement("td");
    tdParty.textContent =
      row.party === "first" ? msg("deep_party_first") : msg("deep_party_third");

    const tdReqs = document.createElement("td");
    tdReqs.textContent = String(row.requests);

    const tdBytes = document.createElement("td");
    tdBytes.textContent = formatBytes(row.bytes);

    const tdTls = document.createElement("td");
    tdTls.textContent = row.tls.length ? row.tls.join(", ") : msg("detail_none");

    const tdGroups = document.createElement("td");
    tdGroups.textContent = row.groups.length ? row.groups.join(", ") : msg("detail_none");

    const tdStatus = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = "status-pill";
    pill.dataset.status = row.status;
    pill.textContent = row.status;
    tdStatus.appendChild(pill);

    tr.append(tdOrigin, tdParty, tdReqs, tdBytes, tdTls, tdGroups, tdStatus);
    el.tbody.appendChild(tr);
  }
}

function render(state) {
  latestState = state;
  if (!state) return;

  el.btnStart.disabled = Boolean(state.active);
  el.btnStop.disabled = !state.active;
  el.btnReload.disabled = !state.active;
  el.chkClearNav.checked = Boolean(state.clearOnNavigation);

  if (state.active) {
    el.statusMsg.textContent = msg("deep_status_active", [
      state.pageOrigin || msg("detail_none"),
    ]);
    el.statusMsg.hidden = false;
  } else if (state.stoppedReason === "canceled_by_user") {
    el.statusMsg.textContent = msg("deep_status_cancelled");
    el.statusMsg.hidden = false;
  } else if (state.stoppedReason === "idle_timeout") {
    el.statusMsg.textContent = msg("deep_status_idle_stopped");
    el.statusMsg.hidden = false;
  } else {
    el.statusMsg.hidden = true;
  }

  const s = state.summary || {
    origins: 0,
    requests: 0,
    pq: 0,
    classical: 0,
    noTls: 0,
    na: 0,
    pqRequestPct: 0,
    pqBytesPct: 0,
  };
  el.summaryCounts.textContent = msg("deep_summary_counts", [
    String(s.origins),
    String(s.pq),
    String(s.classical),
    String(s.noTls),
  ]);
  el.summaryPcts.textContent = msg("deep_summary_pcts", [
    String(s.pqRequestPct),
    String(s.pqBytesPct),
    String(s.na),
  ]);
  el.summaryMeta.textContent = state.capped ? msg("deep_records_capped") : "";

  const hasRows = Array.isArray(state.origins) && state.origins.length > 0;
  el.btnExportJson.disabled = !hasRows;
  el.btnExportCsv.disabled = !hasRows;
  el.btnExportHtml.disabled = !hasRows;

  renderTable(state.origins || []);
}

function triggerDownload(filename, mimeType, content) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function refresh() {
  const state = await sendRuntimeMessage({ type: MSG.DEEP_GET });
  if (state) render(state);
}

el.btnStart.addEventListener("click", async () => {
  el.errorMsg.hidden = true;
  const reply = await sendRuntimeMessage({
    type: MSG.DEEP_START,
    ...(targetTabId !== undefined ? { tabId: targetTabId } : {}),
    clearOnNavigation: el.chkClearNav.checked,
  });
  if (!reply?.ok) {
    el.errorMsg.textContent = errorMessageForCode(reply?.errorCode);
    el.errorMsg.hidden = false;
    return;
  }
  render(reply.state);
});

el.btnStop.addEventListener("click", async () => {
  const reply = await sendRuntimeMessage({ type: MSG.DEEP_STOP });
  if (reply?.state) render(reply.state);
});

el.btnReload.addEventListener("click", async () => {
  await sendRuntimeMessage({ type: MSG.DEEP_RELOAD });
});

el.btnClear.addEventListener("click", async () => {
  const reply = await sendRuntimeMessage({ type: MSG.DEEP_CLEAR });
  if (reply?.state) render(reply.state);
});

el.chkClearNav.addEventListener("change", async () => {
  const reply = await sendRuntimeMessage({
    type: MSG.DEEP_SET_OPTIONS,
    clearOnNavigation: el.chkClearNav.checked,
  });
  if (reply?.state) render(reply.state);
});

for (const filterEl of [el.filterThird, el.filterClassical, el.filterSearch]) {
  filterEl.addEventListener("input", () => {
    if (latestState) renderTable(latestState.origins || []);
  });
}

for (const th of document.querySelectorAll("th[data-sort]")) {
  const btn = th.querySelector(".sort-btn");
  btn.addEventListener("click", () => {
    const col = btn.dataset.col;
    if (sortBy === col) {
      sortDir = sortDir === "desc" ? "asc" : "desc";
    } else {
      sortBy = col;
      sortDir = col === "origin" || col === "party" ? "asc" : "desc";
    }
    for (const h of document.querySelectorAll("th[data-sort]")) {
      h.setAttribute(
        "aria-sort",
        h.dataset.sort === sortBy
          ? sortDir === "asc"
            ? "ascending"
            : "descending"
          : "none"
      );
    }
    if (latestState) renderTable(latestState.origins || []);
  });
}

el.btnExportJson.addEventListener("click", () => {
  if (!latestState) return;
  const version = chrome.runtime?.getManifest?.().version || "0.1.0";
  const rows = sortAndFilterOrigins(latestState.origins || [], { sortBy, sortDir });
  const jsonObj = buildJsonExport({
    pageOrigin: latestState.pageOrigin,
    summary: latestState.summary,
    origins: rows,
    version,
  });
  triggerDownload("check-pqc-deep-analysis.json", "application/json", JSON.stringify(jsonObj, null, 2));
});

el.btnExportCsv.addEventListener("click", () => {
  if (!latestState) return;
  const rows = sortAndFilterOrigins(latestState.origins || [], { sortBy, sortDir });
  const csv = buildCsvExport(rows);
  triggerDownload("check-pqc-deep-analysis.csv", "text/csv;charset=utf-8", csv);
});

el.btnExportHtml.addEventListener("click", () => {
  if (!latestState) return;
  const version = chrome.runtime?.getManifest?.().version || "0.1.0";
  const rows = sortAndFilterOrigins(latestState.origins || [], { sortBy, sortDir });
  const html = buildHtmlExport({
    pageOrigin: latestState.pageOrigin,
    summary: latestState.summary,
    origins: rows,
    version,
  });
  triggerDownload("check-pqc-deep-analysis.html", "text/html;charset=utf-8", html);
});

if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "session" && changes[STORAGE_KEYS.DEEP_ANALYSIS]) {
      void refresh();
    }
  });
}

applyLabels();
void refresh();
