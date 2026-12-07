import {
  buildChartModel,
  computeCategoryStats,
  filterAndSortRows,
} from "./render.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const el = {
  metaLine: document.getElementById("meta-line"),
  sampleNotice: document.getElementById("sample-notice"),
  categoryCards: document.getElementById("category-cards"),
  chartContainer: document.getElementById("chart-container"),
  chartAltTbody: document.getElementById("chart-alt-tbody"),
  filterCategory: document.getElementById("filter-category"),
  filterStatus: document.getElementById("filter-status"),
  filterSearch: document.getElementById("filter-search"),
  resultsTbody: document.getElementById("results-tbody"),
  dlJson: document.getElementById("dl-json"),
};

let reportData = null;
let sortBy = "category";
let sortDir = "asc";

function renderSvgChart(stats) {
  el.chartContainer.replaceChildren();
  el.chartAltTbody.replaceChildren();
  if (!stats.length) return;

  const model = buildChartModel(stats);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${model.width} ${model.height}`);
  svg.setAttribute("width", String(model.width));
  svg.setAttribute("height", String(model.height));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-labelledby", "svg-chart-title svg-chart-desc");

  const title = document.createElementNS(SVG_NS, "title");
  title.id = "svg-chart-title";
  title.textContent = "X25519MLKEM768 support by category";

  const desc = document.createElementNS(SVG_NS, "desc");
  desc.id = "svg-chart-desc";
  desc.textContent = stats
    .map((s) => `${s.category}: ${s.pq} of ${s.total} (${s.pqPct}%)`)
    .join("; ");

  svg.append(title, desc);

  for (const bar of model.bars) {
    const label = document.createElementNS(SVG_NS, "text");
    label.setAttribute("x", String(bar.labelX));
    label.setAttribute("y", String(bar.y + 18));
    label.setAttribute("fill", "currentColor");
    label.setAttribute("font-size", "13");
    label.textContent = bar.category;

    const track = document.createElementNS(SVG_NS, "rect");
    track.setAttribute("x", String(bar.barX));
    track.setAttribute("y", String(bar.y));
    track.setAttribute("width", String(bar.chartWidth));
    track.setAttribute("height", String(bar.barHeight));
    track.setAttribute("rx", "6");
    track.setAttribute("fill", "currentColor");
    track.setAttribute("fill-opacity", "0.14");

    const fill = document.createElementNS(SVG_NS, "rect");
    fill.setAttribute("x", String(bar.barX));
    fill.setAttribute("y", String(bar.y));
    fill.setAttribute("width", String(Math.max(0, bar.fillWidth)));
    fill.setAttribute("height", String(bar.barHeight));
    fill.setAttribute("rx", "6");
    fill.setAttribute("fill", "#0f766e");

    const pctText = document.createElementNS(SVG_NS, "text");
    pctText.setAttribute("x", String(bar.textX));
    pctText.setAttribute("y", String(bar.y + 18));
    pctText.setAttribute("fill", "currentColor");
    pctText.setAttribute("font-size", "13");
    pctText.textContent = `${bar.pqPct}% (${bar.pq}/${bar.total})`;

    svg.append(label, track, fill, pctText);

    const tr = document.createElement("tr");
    const tdCat = document.createElement("td");
    tdCat.textContent = bar.category;
    const tdPq = document.createElement("td");
    tdPq.textContent = String(bar.pq);
    const tdTotal = document.createElement("td");
    tdTotal.textContent = String(bar.total);
    const tdPct = document.createElement("td");
    tdPct.textContent = `${bar.pqPct}%`;
    tr.append(tdCat, tdPq, tdTotal, tdPct);
    el.chartAltTbody.appendChild(tr);
  }

  el.chartContainer.appendChild(svg);
}

function renderSummary(stats) {
  el.categoryCards.replaceChildren();
  for (const s of stats) {
    const card = document.createElement("div");
    card.className = "cat-box";

    const name = document.createElement("div");
    name.className = "cat-name";
    name.textContent = s.category.replace(/_/g, " ");

    const pct = document.createElement("div");
    pct.className = "cat-pct";
    pct.textContent = `${s.pqPct}%`;

    const sub = document.createElement("div");
    sub.className = "cat-sub";
    sub.textContent = `${s.pq} / ${s.total} support X25519MLKEM768`;

    card.append(name, pct, sub);
    el.categoryCards.appendChild(card);
  }
  renderSvgChart(stats);
}

function renderTable() {
  if (!reportData) return;
  const rows = filterAndSortRows(reportData.rows, {
    category: el.filterCategory.value,
    status: el.filterStatus.value,
    search: el.filterSearch.value,
    sortBy,
    sortDir,
  });

  el.resultsTbody.replaceChildren();
  for (const row of rows) {
    const tr = document.createElement("tr");

    const tdCat = document.createElement("td");
    tdCat.textContent = row.category;

    const tdName = document.createElement("td");
    tdName.textContent = row.name;

    const tdHost = document.createElement("td");
    const code = document.createElement("code");
    code.textContent = row.hostname;
    tdHost.appendChild(code);

    const tdStatus = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = "pill";
    pill.dataset.status = row.status;
    pill.textContent = row.status;
    tdStatus.appendChild(pill);

    const tdTls = document.createElement("td");
    tdTls.textContent = row.tlsVersion || "—";

    const tdKex = document.createElement("td");
    tdKex.textContent = row.kexGroup || "—";

    const tdRuns = document.createElement("td");
    tdRuns.textContent = String(Array.isArray(row.runs) ? row.runs.length : 0);

    const tdSrc = document.createElement("td");
    if (row.source_url && /^https?:\/\//i.test(row.source_url)) {
      const a = document.createElement("a");
      a.href = row.source_url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = "Source";
      tdSrc.appendChild(a);
    } else {
      tdSrc.textContent = "—";
    }

    tr.append(tdCat, tdName, tdHost, tdStatus, tdTls, tdKex, tdRuns, tdSrc);
    el.resultsTbody.appendChild(tr);
  }
}

async function loadData() {
  let isSample = false;
  let data = null;
  try {
    const resp = await fetch("results.json");
    if (resp.ok) {
      data = await resp.json();
    }
  } catch {
    data = null;
  }

  if (!data) {
    isSample = true;
    const sampleResp = await fetch("sample-results.json");
    data = await sampleResp.json();
    el.dlJson.href = "sample-results.json";
  }

  reportData = data;
  el.sampleNotice.hidden = !isSample;
  const m = data.meta || {};
  el.metaLine.textContent = `Generated: ${m.generatedAt || "—"} · Vantage: ${m.vantage || "—"} · Scanner: ${m.scannerVersion || "—"} · Go: ${m.goVersion || "—"} · Target runs: ${m.runs || 3}`;

  const stats = computeCategoryStats(data.rows || []);
  for (const s of stats) {
    const opt = document.createElement("option");
    opt.value = s.category;
    opt.textContent = s.category;
    el.filterCategory.appendChild(opt);
  }

  renderSummary(stats);
  renderTable();
}

for (const ctrl of [el.filterCategory, el.filterStatus, el.filterSearch]) {
  ctrl.addEventListener("input", renderTable);
}

for (const th of document.querySelectorAll("th[data-sort]")) {
  const btn = th.querySelector(".sort-btn");
  btn.addEventListener("click", () => {
    const col = btn.dataset.col;
    if (sortBy === col) {
      sortDir = sortDir === "asc" ? "desc" : "asc";
    } else {
      sortBy = col;
      sortDir = "asc";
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
    renderTable();
  });
}

void loadData();
