/**
 * Popup controller for Check PQC.
 * Renders immediately from stored session state via GET_STATUS and uses
 * textContent exclusively (never innerHTML) for dynamic data.
 */

import { MSG } from "../shared/messages.js";
import { TAB_SESSION_PREFIX } from "../shared/storage-schema.js";

function msg(key, subs) {
  if (typeof chrome !== "undefined" && chrome.i18n?.getMessage) {
    return chrome.i18n.getMessage(key, subs) || key;
  }
  return key;
}

function formatRelativeTime(isoString) {
  if (!isoString) return msg("detail_none");
  const parsed = Date.parse(isoString);
  if (Number.isNaN(parsed)) return msg("detail_none");
  const diffMs = Math.max(0, Date.now() - parsed);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return msg("time_just_now");
  if (mins < 60) return msg("time_minutes_ago", [String(mins)]);
  const hours = Math.floor(mins / 60);
  return msg("time_hours_ago", [String(hours)]);
}

function formatSource(source) {
  switch (source) {
    case "scanner":
      return msg("source_scanner");
    case "cache":
      return msg("source_cache");
    case "local-no-tls":
      return msg("source_local_no_tls");
    default:
      return msg("detail_none");
  }
}

function formatCertificate(cert) {
  const base = msg("detail_cert_classical_label");
  if (!cert || !cert.keyType) return base;
  const datePart = typeof cert.notAfter === "string" ? cert.notAfter.slice(0, 10) : "";
  const extra = [cert.keyType, cert.sigAlg, datePart].filter(Boolean).join(" · ");
  return extra ? `${base} (${extra})` : base;
}

function formatBrowserRow(browser) {
  if (!browser || browser.status === "unknown" || !browser.major) {
    return msg("browser_unknown");
  }
  if (browser.status === "ready") {
    return msg("browser_ready", [String(browser.major)]);
  }
  return msg("browser_outdated", [String(browser.major)]);
}

const el = {
  stateIcon: document.getElementById("state-icon"),
  verdictTitle: document.getElementById("verdict-title"),
  hostName: document.getElementById("host-name"),
  statePill: document.getElementById("state-pill"),
  verdictBody: document.getElementById("verdict-body"),
  offReason: document.getElementById("off-reason"),
  rescanBtn: document.getElementById("rescan-btn"),
  ignoreBtn: document.getElementById("ignore-btn"),
  settingsBtn: document.getElementById("settings-btn"),
  actionNote: document.getElementById("action-note"),
  browserHeading: document.getElementById("browser-heading"),
  browserValue: document.getElementById("browser-value"),
  meaningSummary: document.getElementById("meaning-summary"),
  meaningDoesLabel: document.getElementById("meaning-does-label"),
  meaningDoesBody: document.getElementById("meaning-does-body"),
  meaningDoesntLabel: document.getElementById("meaning-doesnt-label"),
  meaningDoesntBody: document.getElementById("meaning-doesnt-body"),
  detailsSummary: document.getElementById("details-summary"),
  dtTls: document.getElementById("dt-tls"),
  ddTls: document.getElementById("dd-tls"),
  dtKex: document.getElementById("dt-kex"),
  ddKex: document.getElementById("dd-kex"),
  dtCert: document.getElementById("dt-cert"),
  ddCert: document.getElementById("dd-cert"),
  dtChecked: document.getElementById("dt-checked"),
  ddChecked: document.getElementById("dd-checked"),
  dtSource: document.getElementById("dt-source"),
  ddSource: document.getElementById("dd-source"),
  fixGuidesDetails: document.getElementById("fix-guides-details"),
  fixGuidesSummary: document.getElementById("fix-guides-summary"),
  fixGuideTabs: document.getElementById("fix-guide-tabs"),
  fixGuideTitle: document.getElementById("fix-guide-title"),
  fixGuideNote: document.getElementById("fix-guide-note"),
  fixGuideSnippet: document.getElementById("fix-guide-snippet"),
  fixCopyBtn: document.getElementById("fix-copy-btn"),
  fixCopyStatus: document.getElementById("fix-copy-status"),
  fixVerifyNote: document.getElementById("fix-verify-note"),
  weeklySection: document.getElementById("weekly-section"),
  weeklyHeading: document.getElementById("weekly-heading"),
  weeklyText: document.getElementById("weekly-text"),
  weeklyBar: document.getElementById("weekly-bar"),
  weeklyBarFill: document.getElementById("weekly-bar-fill"),
  weeklyBarAlt: document.getElementById("weekly-bar-alt"),
  deepBtn: document.getElementById("deep-btn"),
  footerPrivacyBtn: document.getElementById("footer-privacy-btn"),
  footerHelpBtn: document.getElementById("footer-help-btn"),
  footerVersion: document.getElementById("footer-version"),
};

let currentTabId = null;
let currentHost = "";
let currentIgnored = false;
let fixGuidesData = null;
let selectedGuideId = "nginx";

function applyStaticLabels() {
  el.settingsBtn.textContent = msg("action_settings");
  el.browserHeading.textContent = msg("browser_heading");
  el.meaningSummary.textContent = msg("meaning_summary");
  el.meaningDoesLabel.textContent = msg("meaning_does_label");
  el.meaningDoesntLabel.textContent = msg("meaning_doesnt_label");
  el.meaningDoesntBody.textContent = msg("meaning_doesnt_body");
  el.detailsSummary.textContent = msg("details_summary");
  el.dtTls.textContent = msg("detail_tls_version");
  el.dtKex.textContent = msg("detail_kex_group");
  el.dtCert.textContent = msg("detail_certificate");
  el.dtChecked.textContent = msg("detail_last_checked");
  el.dtSource.textContent = msg("detail_source");
  el.fixGuidesSummary.textContent = msg("fix_guides_summary");
  el.fixCopyBtn.textContent = msg("action_copy");
  el.weeklyHeading.textContent = msg("weekly_heading");
  el.deepBtn.textContent = msg("action_deep_analysis");
  el.footerPrivacyBtn.textContent = msg("footer_privacy");
  el.footerHelpBtn.textContent = msg("footer_help");
  const version = chrome.runtime?.getManifest?.().version || "0.1.0";
  el.footerVersion.textContent = `v${version}`;
}

async function ensureFixGuidesLoaded() {
  if (fixGuidesData) return fixGuidesData;
  try {
    const resp = await fetch(chrome.runtime.getURL("data/fix-guides.json"));
    if (resp.ok) {
      fixGuidesData = await resp.json();
    }
  } catch {
    fixGuidesData = null;
  }
  return fixGuidesData;
}

function renderSelectedGuide() {
  if (!fixGuidesData?.guides?.length) return;
  const guides = fixGuidesData.guides;
  const active = guides.find((g) => g.id === selectedGuideId) || guides[0];
  selectedGuideId = active.id;

  el.fixGuideTabs.replaceChildren();
  for (const g of guides) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "guide-tab";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", g.id === active.id ? "true" : "false");
    btn.textContent = g.label;
    btn.addEventListener("click", () => {
      selectedGuideId = g.id;
      el.fixCopyStatus.hidden = true;
      renderSelectedGuide();
    });
    el.fixGuideTabs.appendChild(btn);
  }

  el.fixGuideTitle.textContent = active.title;
  el.fixGuideNote.textContent = active.note;
  el.fixGuideSnippet.textContent = active.snippet;
  el.fixVerifyNote.textContent = msg("fix_guides_verify_note");
}

async function updateFixGuidesVisibility(verdictState) {
  if (verdictState !== "classical") {
    el.fixGuidesDetails.hidden = true;
    return;
  }
  const data = await ensureFixGuidesLoaded();
  if (!data?.guides?.length) {
    el.fixGuidesDetails.hidden = true;
    return;
  }
  renderSelectedGuide();
  el.fixGuidesDetails.hidden = false;
}

function renderWeeklySummary(weeklySummary) {
  if (!weeklySummary || !weeklySummary.show || weeklySummary.percentage === null) {
    el.weeklySection.hidden = true;
    return;
  }
  const pct = String(weeklySummary.percentage);
  el.weeklyText.textContent = msg("weekly_summary_text", [pct]);
  el.weeklyBar.setAttribute("aria-valuenow", pct);
  el.weeklyBar.setAttribute("aria-label", msg("weekly_bar_alt", [pct, String(weeklySummary.knownTotal)]));
  el.weeklyBarFill.style.inlineSize = `${pct}%`;
  el.weeklyBarAlt.textContent = msg("weekly_bar_alt", [pct, String(weeklySummary.knownTotal)]);
  el.weeklySection.hidden = false;
}

function render(payload) {
  if (!payload || !payload.verdict) return;
  const { verdict, scanResult, host, checkedAt, browser, weeklySummary, canIgnoreHost } =
    payload;

  if (typeof payload.tabId === "number") {
    currentTabId = payload.tabId;
  }

  const displayHost = host || verdict.host || "";
  currentHost = displayHost;
  currentIgnored =
    verdict.state === "off" && verdict.offReasonKey === "off_reason_ignored";

  const iconKey = verdict.iconKey || "off";
  el.stateIcon.src = `../../assets/icons/${iconKey}-48.png`;
  el.verdictTitle.textContent = msg(verdict.titleKey);
  el.verdictBody.textContent = msg(verdict.bodyKey);

  if (displayHost) {
    el.hostName.textContent = displayHost;
    el.hostName.title = displayHost;
    el.hostName.hidden = false;
  } else {
    el.hostName.textContent = "";
    el.hostName.hidden = true;
  }

  if (verdict.badgeText) {
    el.statePill.textContent = verdict.badgeText;
    el.statePill.dataset.severity = verdict.severity || "neutral";
    el.statePill.hidden = false;
  } else {
    el.statePill.textContent = "";
    el.statePill.hidden = true;
  }

  if (verdict.state === "off" && verdict.offReasonKey) {
    el.offReason.textContent = msg(verdict.offReasonKey);
    el.offReason.hidden = false;
  } else {
    el.offReason.textContent = "";
    el.offReason.hidden = true;
  }

  el.meaningDoesBody.textContent = msg(verdict.meaningKey);
  el.browserValue.textContent = formatBrowserRow(browser);

  const isActionable = verdict.state !== "off" && verdict.state !== "checking";
  el.rescanBtn.disabled = !isActionable;
  el.rescanBtn.textContent =
    verdict.state === "unknown" ? msg("action_try_again") : msg("action_rescan");

  if (currentIgnored && displayHost) {
    el.ignoreBtn.textContent = msg("action_turn_on_here");
    el.ignoreBtn.hidden = false;
  } else if (canIgnoreHost && displayHost && verdict.state !== "off") {
    el.ignoreBtn.textContent = msg("action_ignore_site");
    el.ignoreBtn.hidden = false;
  } else {
    el.ignoreBtn.hidden = true;
  }

  const none = msg("detail_none");
  el.ddTls.textContent = scanResult?.tlsVersion || none;
  el.ddKex.textContent = scanResult?.kexGroup || none;
  el.ddCert.textContent = scanResult ? formatCertificate(scanResult.certificate) : none;
  el.ddChecked.textContent = formatRelativeTime(checkedAt || scanResult?.checkedAt);
  el.ddSource.textContent = formatSource(scanResult?.source);

  renderWeeklySummary(weeklySummary);
  void updateFixGuidesVisibility(verdict.state);
}

function sendRuntimeMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(response || null);
    });
  });
}

async function refreshStatus() {
  const payload = await sendRuntimeMessage({ type: MSG.GET_STATUS });
  if (payload) {
    render(payload);
  }
}

el.rescanBtn.addEventListener("click", async () => {
  el.actionNote.hidden = true;
  el.actionNote.textContent = "";
  el.rescanBtn.disabled = true;

  const reply = await sendRuntimeMessage({
    type: MSG.RESCAN,
    ...(Number.isInteger(currentTabId) ? { tabId: currentTabId } : {}),
  });

  if (reply?.throttled) {
    el.actionNote.textContent = msg("rescan_throttled");
    el.actionNote.hidden = false;
    el.rescanBtn.disabled = false;
    return;
  }

  await refreshStatus();
});

el.ignoreBtn.addEventListener("click", async () => {
  if (!currentHost) return;
  el.ignoreBtn.disabled = true;
  await sendRuntimeMessage({
    type: MSG.SET_HOST_IGNORED,
    host: currentHost,
    ignored: !currentIgnored,
    ...(Number.isInteger(currentTabId) ? { tabId: currentTabId } : {}),
  });
  el.ignoreBtn.disabled = false;
  await refreshStatus();
});

el.settingsBtn.addEventListener("click", () => {
  if (chrome.runtime?.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  }
});

el.fixCopyBtn.addEventListener("click", async () => {
  const snippet = el.fixGuideSnippet.textContent || "";
  if (!snippet || !navigator.clipboard?.writeText) return;
  try {
    await navigator.clipboard.writeText(snippet);
    el.fixCopyStatus.textContent = msg("action_copied");
    el.fixCopyStatus.hidden = false;
  } catch {
    el.fixCopyStatus.textContent = msg("action_copy_failed");
    el.fixCopyStatus.hidden = false;
  }
});

el.deepBtn.addEventListener("click", () => {
  const qs = Number.isInteger(currentTabId) ? `?tabId=${currentTabId}` : "";
  chrome.tabs?.create({ url: chrome.runtime.getURL(`src/deep/deep.html${qs}`) });
});

el.footerPrivacyBtn.addEventListener("click", () => {
  chrome.tabs?.create({ url: chrome.runtime.getURL("src/options/options.html#about") });
});

el.footerHelpBtn.addEventListener("click", () => {
  chrome.tabs?.create({ url: chrome.runtime.getURL("src/onboarding/onboarding.html") });
});

if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "session" || !Number.isInteger(currentTabId)) return;
    const key = `${TAB_SESSION_PREFIX}${currentTabId}`;
    if (changes[key]) {
      refreshStatus();
    }
  });
}

applyStaticLabels();
refreshStatus();
