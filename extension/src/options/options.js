/**
 * Options page controller for Check PQC.
 * Persists validated settings immediately and notifies the service worker
 * via SETTINGS_CHANGED so open tabs re-evaluate.
 */

import { MSG } from "../shared/messages.js";
import { MAX_HOST_LIST_LENGTH } from "../shared/storage-schema.js";
import { normalizeHostEntry } from "../core/hostrules.js";
import { getSettings, updateSettings } from "../background/settings.js";

function msg(key, subs) {
  if (typeof chrome !== "undefined" && chrome.i18n?.getMessage) {
    return chrome.i18n.getMessage(key, subs) || key;
  }
  return key;
}

const el = {
  heading: document.getElementById("opt-heading"),
  subheading: document.getElementById("opt-subheading"),
  statusBanner: document.getElementById("status-banner"),
  secGeneral: document.getElementById("sec-general"),
  enabled: document.getElementById("opt-enabled"),
  lblEnabled: document.getElementById("lbl-enabled"),
  badge: document.getElementById("opt-badge"),
  lblBadge: document.getElementById("lbl-badge"),
  secWarnings: document.getElementById("sec-warnings"),
  warnSensitive: document.getElementById("opt-warn-sensitive"),
  lblWarnSensitive: document.getElementById("lbl-warn-sensitive"),
  lblSensitivity: document.getElementById("lbl-sensitivity"),
  sensitivity: document.getElementById("opt-sensitivity"),
  optSensStrict: document.getElementById("opt-sens-strict"),
  optSensBalanced: document.getElementById("opt-sens-balanced"),
  optSensRelaxed: document.getElementById("opt-sens-relaxed"),
  warnPasswords: document.getElementById("opt-warn-passwords"),
  lblWarnPasswords: document.getElementById("lbl-warn-passwords"),
  secSites: document.getElementById("sec-sites"),
  subIgnored: document.getElementById("sub-ignored"),
  descIgnored: document.getElementById("desc-ignored"),
  lblAddIgnored: document.getElementById("lbl-add-ignored"),
  inputIgnored: document.getElementById("input-ignored"),
  btnAddIgnored: document.getElementById("btn-add-ignored"),
  formIgnored: document.getElementById("form-ignored"),
  errIgnored: document.getElementById("err-ignored"),
  listIgnored: document.getElementById("list-ignored"),
  emptyIgnored: document.getElementById("empty-ignored"),
  subMuted: document.getElementById("sub-muted"),
  descMuted: document.getElementById("desc-muted"),
  lblAddMuted: document.getElementById("lbl-add-muted"),
  inputMuted: document.getElementById("input-muted"),
  btnAddMuted: document.getElementById("btn-add-muted"),
  formMuted: document.getElementById("form-muted"),
  errMuted: document.getElementById("err-muted"),
  listMuted: document.getElementById("list-muted"),
  emptyMuted: document.getElementById("empty-muted"),
  secData: document.getElementById("sec-data"),
  dataSummary: document.getElementById("data-summary"),
  dataPrivacyNote: document.getElementById("data-privacy-note"),
  btnClearCache: document.getElementById("btn-clear-cache"),
  btnClearCounters: document.getElementById("btn-clear-counters"),
  secAbout: document.getElementById("sec-about"),
  aboutVersion: document.getElementById("about-version"),
  aboutPrivacy: document.getElementById("about-privacy"),
  btnOpenOnboarding: document.getElementById("btn-open-onboarding"),
  optFooter: document.getElementById("opt-footer"),
};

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

function showStatus(text) {
  el.statusBanner.textContent = text;
  el.statusBanner.hidden = false;
}

function applyLabels() {
  document.title = msg("options_page_title");
  el.heading.textContent = msg("options_heading");
  el.subheading.textContent = msg("options_subheading");
  el.secGeneral.textContent = msg("options_sec_general");
  el.lblEnabled.textContent = msg("options_enable_ext");
  el.lblBadge.textContent = msg("options_show_badge");
  el.secWarnings.textContent = msg("options_sec_warnings");
  el.lblWarnSensitive.textContent = msg("options_warn_sensitive");
  el.lblSensitivity.textContent = msg("options_sensitivity_label");
  el.optSensStrict.textContent = msg("options_sensitivity_strict");
  el.optSensBalanced.textContent = msg("options_sensitivity_balanced");
  el.optSensRelaxed.textContent = msg("options_sensitivity_relaxed");
  el.lblWarnPasswords.textContent = msg("options_warn_passwords");
  el.secSites.textContent = msg("options_sec_sites");
  el.subIgnored.textContent = msg("options_ignored_heading");
  el.descIgnored.textContent = msg("options_ignored_desc");
  el.lblAddIgnored.textContent = msg("options_host_placeholder");
  el.inputIgnored.placeholder = msg("options_host_placeholder");
  el.btnAddIgnored.textContent = msg("action_add");
  el.emptyIgnored.textContent = msg("options_list_empty");
  el.subMuted.textContent = msg("options_muted_heading");
  el.descMuted.textContent = msg("options_muted_desc");
  el.lblAddMuted.textContent = msg("options_host_placeholder");
  el.inputMuted.placeholder = msg("options_host_placeholder");
  el.btnAddMuted.textContent = msg("action_add");
  el.emptyMuted.textContent = msg("options_list_empty");
  el.secData.textContent = msg("options_sec_data");
  el.dataPrivacyNote.textContent = msg("options_data_privacy_note");
  el.btnClearCache.textContent = msg("options_clear_cache");
  el.btnClearCounters.textContent = msg("options_clear_counters");
  el.secAbout.textContent = msg("options_sec_about");
  const version = chrome.runtime?.getManifest?.().version || "0.1.0";
  el.aboutVersion.textContent = msg("options_about_version", [version]);
  el.aboutPrivacy.textContent = msg("options_about_privacy");
  el.btnOpenOnboarding.textContent = msg("options_open_onboarding");
  el.optFooter.textContent = msg("footer_scope_note");
}

function renderHostList(listEl, emptyEl, hosts, onRemove) {
  listEl.replaceChildren();
  if (!hosts.length) {
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;
  for (const host of hosts) {
    const li = document.createElement("li");
    li.className = "host-item";

    const code = document.createElement("code");
    code.textContent = host;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-secondary";
    btn.textContent = msg("action_remove");
    btn.setAttribute("aria-label", `${msg("action_remove")} ${host}`);
    btn.addEventListener("click", () => onRemove(host));

    li.append(code, btn);
    listEl.appendChild(li);
  }
}

async function applyPatch(patch) {
  const updated = await updateSettings(chrome.storage.local, patch);
  await sendRuntimeMessage({ type: MSG.SETTINGS_CHANGED });
  renderSettings(updated);
  showStatus(msg("options_saved"));
  return updated;
}

function renderSettings(settings) {
  el.enabled.checked = settings.enabled;
  el.badge.checked = settings.showBadge;
  el.warnSensitive.checked = settings.warnSensitive;
  el.sensitivity.value = settings.sensitivity;
  el.warnPasswords.checked = settings.warnOnPasswords;

  renderHostList(
    el.listIgnored,
    el.emptyIgnored,
    settings.ignoredHosts,
    async (host) => {
      const cur = await getSettings(chrome.storage.local);
      await applyPatch({
        ignoredHosts: cur.ignoredHosts.filter((h) => h !== host),
      });
    }
  );

  renderHostList(
    el.listMuted,
    el.emptyMuted,
    settings.mutedWarningHosts,
    async (host) => {
      const cur = await getSettings(chrome.storage.local);
      await applyPatch({
        mutedWarningHosts: cur.mutedWarningHosts.filter((h) => h !== host),
      });
    }
  );
}

async function refreshDataSummary() {
  const summary = await sendRuntimeMessage({ type: MSG.GET_DATA_SUMMARY });
  if (!summary) return;
  el.dataSummary.textContent = msg("options_data_summary", [
    String(summary.cacheEntries ?? 0),
    String(summary.counterWeeks ?? 0),
    String(summary.ignoredCount ?? 0),
    String(summary.mutedCount ?? 0),
  ]);
}

async function handleAddHost(inputEl, errEl, listKey) {
  errEl.hidden = true;
  errEl.textContent = "";

  const normalized = normalizeHostEntry(inputEl.value);
  if (!normalized) {
    errEl.textContent = msg("options_invalid_host");
    errEl.hidden = false;
    return;
  }

  const cur = await getSettings(chrome.storage.local);
  const existing = cur[listKey] || [];
  if (existing.includes(normalized)) {
    inputEl.value = "";
    return;
  }
  if (existing.length >= MAX_HOST_LIST_LENGTH) {
    errEl.textContent = msg("options_list_full");
    errEl.hidden = false;
    return;
  }

  inputEl.value = "";
  await applyPatch({ [listKey]: [...existing, normalized] });
  await refreshDataSummary();
}

el.enabled.addEventListener("change", () =>
  applyPatch({ enabled: el.enabled.checked })
);
el.badge.addEventListener("change", () =>
  applyPatch({ showBadge: el.badge.checked })
);
el.warnSensitive.addEventListener("change", () =>
  applyPatch({ warnSensitive: el.warnSensitive.checked })
);
el.sensitivity.addEventListener("change", () =>
  applyPatch({ sensitivity: el.sensitivity.value })
);
el.warnPasswords.addEventListener("change", () =>
  applyPatch({ warnOnPasswords: el.warnPasswords.checked })
);

el.formIgnored.addEventListener("submit", (e) => {
  e.preventDefault();
  void handleAddHost(el.inputIgnored, el.errIgnored, "ignoredHosts");
});
el.formMuted.addEventListener("submit", (e) => {
  e.preventDefault();
  void handleAddHost(el.inputMuted, el.errMuted, "mutedWarningHosts");
});

el.btnClearCache.addEventListener("click", async () => {
  await sendRuntimeMessage({ type: MSG.CLEAR_CACHE });
  await refreshDataSummary();
  showStatus(msg("options_cache_cleared"));
});

el.btnClearCounters.addEventListener("click", async () => {
  await sendRuntimeMessage({ type: MSG.CLEAR_COUNTERS });
  await refreshDataSummary();
  showStatus(msg("options_counters_cleared"));
});

el.btnOpenOnboarding.addEventListener("click", () => {
  chrome.tabs?.create({ url: chrome.runtime.getURL("src/onboarding/onboarding.html") });
});

async function init() {
  applyLabels();
  const settings = await getSettings(chrome.storage.local);
  renderSettings(settings);
  await refreshDataSummary();
}

void init();
