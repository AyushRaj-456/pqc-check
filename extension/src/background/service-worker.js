/**
 * MV3 background service worker for Check PQC.
 * Stateless across restarts: all tab/cache/throttle state lives in chrome.storage.
 */

import { RESCAN_THROTTLE_MS } from "../shared/constants.js";
import {
  MSG,
  isTrustedSender,
  isValidDismissBannerPayload,
  isValidPageHostPayload,
  isValidSetHostIgnoredPayload,
  isValidTabActionPayload,
} from "../shared/messages.js";
import { STORAGE_KEYS, TAB_SESSION_PREFIX } from "../shared/storage-schema.js";
import { classifyHost, normalizeHostEntry } from "../core/hostrules.js";
import { buildVerdict } from "../core/verdict.js";
import { browserReadiness } from "../core/version.js";
import { getSettings, updateSettings } from "./settings.js";
import { createCache } from "./cache.js";
import { createCountersStore } from "./counters.js";
import { createDeepAnalysisController } from "./deep-analysis.js";
import { clearTabState, getTabState, setTabState } from "./tab-state.js";
import { createScanClient } from "./scan-client.js";
import { applyTabBadge } from "./badge.js";

function contentSettingsSubset(settings) {
  return {
    enabled: settings.enabled,
    warnSensitive: settings.warnSensitive,
    warnOnPasswords: settings.warnOnPasswords,
    sensitivity: settings.sensitivity,
  };
}

function getBrowserInfo() {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  return browserReadiness(ua);
}

async function resolveActiveTab(tabsApi) {
  if (!tabsApi?.query) return null;
  const [tab] = await tabsApi.query({ active: true, currentWindow: true });
  return tab ?? null;
}

async function checkAndRecordRescanThrottle(sessionStorage, host, now, throttleMs) {
  let map = {};
  try {
    const data = await sessionStorage.get(STORAGE_KEYS.RESCAN_TIMESTAMPS);
    if (
      data?.[STORAGE_KEYS.RESCAN_TIMESTAMPS] &&
      typeof data[STORAGE_KEYS.RESCAN_TIMESTAMPS] === "object"
    ) {
      map = { ...data[STORAGE_KEYS.RESCAN_TIMESTAMPS] };
    }
  } catch {
    map = {};
  }

  const last = map[host];
  if (typeof last === "number" && now - last < throttleMs) {
    return { throttled: true, retryAfterMs: throttleMs - (now - last) };
  }

  map[host] = now;
  // Prune old entries so session map stays bounded.
  for (const [k, ts] of Object.entries(map)) {
    if (now - ts > throttleMs * 6) {
      delete map[k];
    }
  }
  await sessionStorage.set({ [STORAGE_KEYS.RESCAN_TIMESTAMPS]: map });
  return { throttled: false, retryAfterMs: 0 };
}

export function createServiceWorkerController({
  storageLocal,
  storageSession,
  actionApi,
  tabsApi,
  debuggerApi = null,
  runtimeId,
  getUrl = (p) => chrome.runtime.getURL(p),
  getMessage = (k, subs) => chrome.i18n.getMessage(k, subs),
  scanClient = createScanClient(),
  clock = () => Date.now(),
  throttleMs = RESCAN_THROTTLE_MS,
} = {}) {
  const cache = createCache({ storage: storageLocal, clock });
  const counters = createCountersStore({ storage: storageLocal, clock });
  const deep = createDeepAnalysisController({
    storageSession,
    debuggerApi,
    tabsApi,
    clock,
  });

  async function queryTabHost(tabId) {
    if (!Number.isInteger(tabId) || tabId < 0 || !tabsApi?.sendMessage) {
      return null;
    }
    try {
      const reply = await tabsApi.sendMessage(tabId, { type: MSG.QUERY_PAGE_HOST });
      if (
        reply &&
        typeof reply.host === "string" &&
        typeof reply.scheme === "string" &&
        (reply.host || reply.scheme)
      ) {
        return {
          host: reply.host,
          scheme: reply.scheme,
          port: typeof reply.port === "string" ? reply.port : "",
        };
      }
    } catch {
      // Restricted pages (chrome://, Web Store) or tabs open before install have no content script.
    }
    return null;
  }

  async function evaluateAndStoreTab(
    tabId,
    { host, scheme, port = "" },
    { bypassCache = false, recordCounter = false, preserveDismissed = false } = {}
  ) {
    const settings = await getSettings(storageLocal);
    const browser = getBrowserInfo();
    const classification = classifyHost({ host, scheme, port });
    const existingState = preserveDismissed
      ? await getTabState(storageSession, tabId)
      : null;
    const bannerDismissed = Boolean(existingState?.bannerDismissed);

    // Disabled, ineligible, or ignored => off (no scanner request).
    if (
      !settings.enabled ||
      !classification.eligible ||
      settings.ignoredHosts.includes(classification.host)
    ) {
      const verdict = buildVerdict({
        hostClassification: classification,
        settings,
        browser,
      });
      const state = {
        host: classification.host || host || "",
        scheme: classification.scheme,
        scanResult: null,
        verdict,
        checkedAt: null,
        bannerDismissed,
      };
      await setTabState(storageSession, tabId, state);
      await applyTabBadge(actionApi, tabId, verdict, {
        showBadge: settings.showBadge,
        getMessage,
      });
      return state;
    }

    // Plain HTTP => local no_tls verdict immediately (no scanner request).
    if (classification.scheme === "http") {
      const nowIso = new Date(clock()).toISOString();
      const scanResult = {
        host: classification.host,
        status: "no_tls",
        tlsVersion: null,
        kexGroup: null,
        pq: false,
        certificate: null,
        checkedAt: nowIso,
        source: "local-no-tls",
      };
      const verdict = buildVerdict({
        scanResult,
        hostClassification: classification,
        settings,
        browser,
      });
      const state = {
        host: classification.host,
        scheme: classification.scheme,
        scanResult,
        verdict,
        checkedAt: nowIso,
        bannerDismissed,
      };
      await setTabState(storageSession, tabId, state);
      await applyTabBadge(actionApi, tabId, verdict, {
        showBadge: settings.showBadge,
        getMessage,
      });
      if (recordCounter) {
        await counters.recordPageLoad("no_tls");
      }
      return state;
    }

    // HTTPS eligible host: check local cache unless rescanning.
    if (!bypassCache) {
      const cached = await cache.get(classification.host);
      if (cached) {
        const verdict = buildVerdict({
          scanResult: cached,
          hostClassification: classification,
          settings,
          browser,
        });
        const state = {
          host: classification.host,
          scheme: classification.scheme,
          scanResult: cached,
          verdict,
          checkedAt: cached.checkedAt,
          bannerDismissed,
        };
        await setTabState(storageSession, tabId, state);
        await applyTabBadge(actionApi, tabId, verdict, {
          showBadge: settings.showBadge,
          getMessage,
        });
        if (recordCounter) {
          await counters.recordPageLoad(cached.status);
        }
        return state;
      }
    }

    // Cache miss or forced rescan: set "checking" state first so popup/badge update immediately.
    const checkingVerdict = buildVerdict({
      hostClassification: classification,
      settings,
      browser,
      isChecking: true,
    });
    const checkingState = {
      host: classification.host,
      scheme: classification.scheme,
      scanResult: null,
      verdict: checkingVerdict,
      checkedAt: null,
      bannerDismissed,
    };
    await setTabState(storageSession, tabId, checkingState);
    await applyTabBadge(actionApi, tabId, checkingVerdict, {
      showBadge: settings.showBadge,
      getMessage,
    });

    const scanResult = await scanClient.scan(classification.host, {
      overrideBaseUrl: settings.scannerBaseUrl,
    });
    await cache.set(classification.host, scanResult);

    const finalVerdict = buildVerdict({
      scanResult,
      hostClassification: classification,
      settings,
      browser,
    });
    const finalState = {
      host: classification.host,
      scheme: classification.scheme,
      scanResult,
      verdict: finalVerdict,
      checkedAt: scanResult.checkedAt,
      bannerDismissed,
    };
    await setTabState(storageSession, tabId, finalState);
    await applyTabBadge(actionApi, tabId, finalVerdict, {
      showBadge: settings.showBadge,
      getMessage,
    });
    if (recordCounter) {
      await counters.recordPageLoad(scanResult.status);
    }
    return finalState;
  }

  async function handleGetStatus(msg, sender) {
    let tabId = msg.tabId;
    let activeTab = null;
    if (tabId === undefined) {
      if (sender?.tab?.id !== undefined) {
        tabId = sender.tab.id;
      } else {
        activeTab = await resolveActiveTab(tabsApi);
        tabId = activeTab?.id;
      }
    } else if (tabsApi?.get) {
      try {
        activeTab = await tabsApi.get(tabId);
      } catch {
        activeTab = null;
      }
    }

    const settings = await getSettings(storageLocal);
    const browser = getBrowserInfo();
    let tabState = Number.isInteger(tabId)
      ? await getTabState(storageSession, tabId)
      : null;

    // Fallback if popup opens on a non-http(s) page (e.g. chrome://) or before content script ran.
    if (!tabState && activeTab?.url) {
      const classification = classifyHost(activeTab.url);
      if (!settings.enabled || !classification.eligible) {
        const verdict = buildVerdict({
          hostClassification: classification,
          settings,
          browser,
        });
        tabState = {
          host: classification.host || "",
          scheme: classification.scheme,
          scanResult: null,
          verdict,
          checkedAt: null,
        };
      } else if (classification.scheme === "http" || classification.scheme === "https") {
        // Content script hasn't fired yet or page was pre-open before extension load: evaluate now.
        const parsed = new URL(activeTab.url);
        tabState = await evaluateAndStoreTab(tabId, {
          host: parsed.hostname,
          scheme: parsed.protocol,
          port: parsed.port,
        });
      }
    }

    if (!tabState && Number.isInteger(tabId) && tabId >= 0) {
      const queried = await queryTabHost(tabId);
      if (queried) {
        tabState = await evaluateAndStoreTab(tabId, queried);
      }
    }

    if (!tabState) {
      // No PAGE_HOST received for this tab (e.g. chrome://, file://, about:blank, or disabled).
      const verdict = buildVerdict({
        hostClassification: {
          eligible: false,
          reason: "not_web",
          host: "",
          scheme: "",
        },
        settings,
        browser,
      });
      tabState = {
        host: "",
        scheme: "",
        scanResult: null,
        verdict,
        checkedAt: null,
      };
    }

    const weeklySummary = await counters.getSummary();
    const canIgnoreHost = Boolean(
      tabState.host &&
        classifyHost({ host: tabState.host, scheme: tabState.scheme || "https:" }).eligible
    );

    return {
      tabId,
      status: tabState.verdict.scanStatus || tabState.verdict.state,
      verdict: tabState.verdict,
      scanResult: tabState.scanResult,
      checkedAt: tabState.checkedAt,
      host: tabState.host,
      bannerDismissed: Boolean(tabState.bannerDismissed),
      canIgnoreHost,
      weeklySummary,
      browser,
      settings: contentSettingsSubset(settings),
    };
  }

  async function handleRescan(msg) {
    let tabId = msg.tabId;
    let tab = null;
    if (tabId === undefined) {
      tab = await resolveActiveTab(tabsApi);
      tabId = tab?.id;
    } else if (tabsApi?.get) {
      try {
        tab = await tabsApi.get(tabId);
      } catch {
        tab = null;
      }
    }

    if (!Number.isInteger(tabId) || tabId < 0) {
      return { ok: false, throttled: false };
    }

    const existing = await getTabState(storageSession, tabId);
    let host = existing?.host || "";
    let scheme = existing?.scheme || "";
    let port = "";
    if ((!host || !scheme) && tab?.url) {
      try {
        const parsed = new URL(tab.url);
        host = parsed.hostname;
        scheme = parsed.protocol;
        port = parsed.port;
      } catch {
        // Ignore unparseable tab URL
      }
    }
    if (!host || !scheme) {
      const queried = await queryTabHost(tabId);
      if (queried) {
        host = queried.host;
        scheme = queried.scheme;
        port = queried.port;
      }
    }

    const classification = classifyHost({ host, scheme, port });
    if (!classification.eligible || classification.scheme !== "https") {
      const state = await evaluateAndStoreTab(tabId, { host, scheme, port });
      return {
        ok: true,
        throttled: false,
        status: state.verdict.scanStatus || state.verdict.state,
        verdict: state.verdict,
        scanResult: state.scanResult,
      };
    }

    const throttle = await checkAndRecordRescanThrottle(
      storageSession,
      classification.host,
      clock(),
      throttleMs
    );
    if (throttle.throttled) {
      return {
        ok: false,
        throttled: true,
        retryAfterMs: throttle.retryAfterMs,
        verdict: existing?.verdict ?? null,
        scanResult: existing?.scanResult ?? null,
      };
    }

    const state = await evaluateAndStoreTab(
      tabId,
      { host: classification.host, scheme: classification.scheme },
      { bypassCache: true }
    );
    return {
      ok: true,
      throttled: false,
      status: state.verdict.scanStatus || state.verdict.state,
      verdict: state.verdict,
      scanResult: state.scanResult,
    };
  }

  async function reevaluateOpenTabs() {
    let allSession = {};
    try {
      allSession = (await storageSession.get(null)) || {};
    } catch {
      return;
    }
    for (const [key, state] of Object.entries(allSession)) {
      if (!key.startsWith(TAB_SESSION_PREFIX) || !state) continue;
      const tabId = Number.parseInt(key.slice(TAB_SESSION_PREFIX.length), 10);
      if (!Number.isInteger(tabId) || tabId < 0) continue;
      await evaluateAndStoreTab(
        tabId,
        { host: state.host || "", scheme: state.scheme || "" },
        { preserveDismissed: true }
      );
    }
  }

  return {
    async handleMessage(msg, sender) {
      if (!isTrustedSender(sender, runtimeId)) {
        return { error: "untrusted_sender" };
      }
      if (!msg || typeof msg !== "object" || typeof msg.type !== "string") {
        return { error: "invalid_message" };
      }

      switch (msg.type) {
        case MSG.PAGE_HOST: {
          if (
            !isTrustedSender(sender, runtimeId, { requireTab: true }) ||
            !isValidPageHostPayload(msg)
          ) {
            return { error: "invalid_payload" };
          }
          const state = await evaluateAndStoreTab(
            sender.tab.id,
            {
              host: msg.host,
              scheme: msg.scheme,
            },
            { recordCounter: true }
          );
          const settings = await getSettings(storageLocal);
          return {
            status: state.verdict.scanStatus || state.verdict.state,
            verdict: state.verdict,
            bannerDismissed: Boolean(state.bannerDismissed),
            settings: contentSettingsSubset(settings),
          };
        }
        case MSG.DISMISS_BANNER: {
          if (
            !isTrustedSender(sender, runtimeId, { requireTab: true }) ||
            !isValidDismissBannerPayload(msg)
          ) {
            return { error: "invalid_payload" };
          }
          const tabId = sender.tab.id;
          const tabState = await getTabState(storageSession, tabId);
          if (msg.scope === "site") {
            const cleanHost =
              normalizeHostEntry(msg.host) || normalizeHostEntry(tabState?.host || "");
            if (cleanHost) {
              const current = await getSettings(storageLocal);
              if (!current.mutedWarningHosts.includes(cleanHost)) {
                const next = await updateSettings(storageLocal, {
                  mutedWarningHosts: [...current.mutedWarningHosts, cleanHost],
                });
                if (tabState) {
                  const updatedVerdict = buildVerdict({
                    scanResult: tabState.scanResult,
                    hostClassification: {
                      eligible: true,
                      reason: null,
                      host: cleanHost,
                      scheme: tabState.scheme || "https",
                    },
                    settings: next,
                    browser: getBrowserInfo(),
                  });
                  await setTabState(storageSession, tabId, {
                    ...tabState,
                    bannerDismissed: true,
                    verdict: updatedVerdict,
                  });
                }
              } else if (tabState) {
                await setTabState(storageSession, tabId, {
                  ...tabState,
                  bannerDismissed: true,
                });
              }
            }
          } else if (tabState) {
            await setTabState(storageSession, tabId, {
              ...tabState,
              bannerDismissed: true,
            });
          }
          return { ok: true };
        }
        case MSG.GET_STATUS: {
          if (!isValidTabActionPayload(msg, MSG.GET_STATUS)) {
            return { error: "invalid_payload" };
          }
          return handleGetStatus(msg, sender);
        }
        case MSG.RESCAN: {
          if (!isValidTabActionPayload(msg, MSG.RESCAN)) {
            return { error: "invalid_payload" };
          }
          return handleRescan(msg);
        }
        case MSG.SET_HOST_IGNORED: {
          if (!isValidSetHostIgnoredPayload(msg)) {
            return { error: "invalid_payload" };
          }
          const cleanHost = normalizeHostEntry(msg.host);
          if (!cleanHost) {
            return { error: "invalid_host" };
          }
          const current = await getSettings(storageLocal);
          let nextList = current.ignoredHosts;
          if (msg.ignored && !nextList.includes(cleanHost)) {
            nextList = [...nextList, cleanHost];
          } else if (!msg.ignored) {
            nextList = nextList.filter((h) => h !== cleanHost);
          }
          await updateSettings(storageLocal, { ignoredHosts: nextList });
          if (Number.isInteger(msg.tabId) && msg.tabId >= 0) {
            const existing = await getTabState(storageSession, msg.tabId);
            await evaluateAndStoreTab(
              msg.tabId,
              { host: cleanHost, scheme: existing?.scheme || "https" },
              { preserveDismissed: true }
            );
          } else {
            await reevaluateOpenTabs();
          }
          return { ok: true };
        }
        case MSG.SETTINGS_CHANGED: {
          await reevaluateOpenTabs();
          return { ok: true };
        }
        case MSG.CLEAR_CACHE: {
          await cache.clear();
          return { ok: true };
        }
        case MSG.CLEAR_COUNTERS: {
          await counters.clear();
          return { ok: true };
        }
        case MSG.GET_DATA_SUMMARY: {
          const settings = await getSettings(storageLocal);
          let cacheEntries = 0;
          try {
            const rawCache = await storageLocal.get(STORAGE_KEYS.SCAN_CACHE);
            const map = rawCache?.[STORAGE_KEYS.SCAN_CACHE];
            if (map && typeof map === "object") {
              cacheEntries = Object.keys(map).length;
            }
          } catch {
            cacheEntries = 0;
          }
          const weeks = await counters.getAll();
          return {
            cacheEntries,
            counterWeeks: Object.keys(weeks).length,
            ignoredCount: settings.ignoredHosts.length,
            mutedCount: settings.mutedWarningHosts.length,
          };
        }
        case MSG.DEEP_START: {
          return deep.start({
            tabId: msg.tabId,
            pageOrigin: msg.pageOrigin,
            clearOnNavigation: msg.clearOnNavigation,
          });
        }
        case MSG.DEEP_STOP: {
          return deep.stop("stopped");
        }
        case MSG.DEEP_GET: {
          return deep.getState();
        }
        case MSG.DEEP_CLEAR: {
          return deep.clear();
        }
        case MSG.DEEP_RELOAD: {
          return deep.reload();
        }
        case MSG.DEEP_SET_OPTIONS: {
          return deep.setOptions({ clearOnNavigation: msg.clearOnNavigation });
        }
        default:
          return { error: "unknown_type" };
      }
    },

    async handleInstalled(details) {
      if (details?.reason !== "install") return false;
      const settings = await getSettings(storageLocal);
      if (settings.onboardingDone) return false;
      if (tabsApi?.create) {
        await tabsApi.create({ url: getUrl("src/onboarding/onboarding.html") });
        return true;
      }
      return false;
    },

    async handleTabRemoved(tabId) {
      await clearTabState(storageSession, tabId);
      await deep.handleTabRemoved(tabId);
    },

    async handleDebuggerEvent(source, method, params) {
      await deep.handleDebuggerEvent(source, method, params);
    },

    async handleDebuggerDetach(source, reason) {
      await deep.handleDetach(source, reason);
    },

    async handleTabLoading(tabId) {
      await clearTabState(storageSession, tabId);
      const settings = await getSettings(storageLocal);
      const offVerdict = buildVerdict({
        hostClassification: {
          eligible: false,
          reason: "not_web",
          host: "",
          scheme: "",
        },
        settings,
        browser: getBrowserInfo(),
      });
      await applyTabBadge(actionApi, tabId, offVerdict, {
        showBadge: settings.showBadge,
        getMessage,
      });
    },

    async handleTabComplete(tabId) {
      if (!Number.isInteger(tabId) || tabId < 0) return null;
      const existing = await getTabState(storageSession, tabId);
      if (existing) return existing;
      const queried = await queryTabHost(tabId);
      if (!queried) return null;
      return evaluateAndStoreTab(tabId, queried);
    },
  };
}

// Wire Chrome extension listeners when running in the MV3 service worker environment.
if (typeof chrome !== "undefined" && chrome.runtime && chrome.storage) {
  const controller = createServiceWorkerController({
    storageLocal: chrome.storage.local,
    storageSession: chrome.storage.session,
    actionApi: chrome.action,
    tabsApi: chrome.tabs,
    debuggerApi: chrome.debugger,
    runtimeId: chrome.runtime.id,
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    controller
      .handleMessage(msg, sender)
      .then(sendResponse)
      .catch(() => sendResponse({ error: "internal_error" }));
    return true;
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    controller.handleTabRemoved(tabId);
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo && changeInfo.status === "loading") {
      controller.handleTabLoading(tabId);
    } else if (changeInfo && changeInfo.status === "complete") {
      controller.handleTabComplete(tabId);
    }
  });

  chrome.runtime.onInstalled.addListener((details) => {
    controller.handleInstalled(details);
  });

  if (chrome.debugger?.onEvent) {
    chrome.debugger.onEvent.addListener((source, method, params) => {
      controller.handleDebuggerEvent(source, method, params);
    });
  }

  if (chrome.debugger?.onDetach) {
    chrome.debugger.onDetach.addListener((source, reason) => {
      controller.handleDebuggerDetach(source, reason);
    });
  }
}
