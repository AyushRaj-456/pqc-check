/**
 * On-demand local Deep Analysis controller using chrome.debugger (CDP Network).
 * Persists state in chrome.storage.session so service worker restarts rehydrate cleanly.
 * Reduces all URLs to origins immediately; never stores paths, queries, or full URLs.
 */

import { STORAGE_KEYS } from "../shared/storage-schema.js";
import {
  classifyNegotiatedConnection,
  extractOrigin,
  summarizeCapture,
} from "../core/classification.js";

export const MAX_DEEP_RECORDS = 5000;
export const DEEP_IDLE_TIMEOUT_MS = 10 * 60 * 1000;

const RESTRICTED_PREFIXES = [
  "chrome://",
  "chrome-extension://",
  "devtools://",
  "edge://",
  "about:",
  "https://chromewebstore.google.com",
  "https://chrome.google.com/webstore",
];

function isRestrictedUrl(url) {
  if (typeof url !== "string" || !url) return false;
  const lower = url.toLowerCase();
  return RESTRICTED_PREFIXES.some((p) => lower.startsWith(p));
}

function classifyAttachError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  if (msg.includes("another debugger") || msg.includes("already attached")) {
    return "already_attached";
  }
  if (
    msg.includes("cannot access") ||
    msg.includes("cannot attach") ||
    msg.includes("restricted") ||
    msg.includes("chrome://") ||
    msg.includes("extensions gallery")
  ) {
    return "restricted_page";
  }
  return "attach_failed";
}

function emptyState() {
  return {
    active: false,
    tabId: null,
    pageOrigin: "",
    startedAt: null,
    lastActivityAt: null,
    stoppedReason: null,
    clearOnNavigation: false,
    recordsCount: 0,
    capped: false,
    pending: {},
    aggregates: {},
  };
}

export function createDeepAnalysisController({
  storageSession,
  debuggerApi,
  tabsApi,
  clock = () => Date.now(),
  idleTimeoutMs = DEEP_IDLE_TIMEOUT_MS,
} = {}) {
  let stateCache = null;
  let idleTimer = null;

  async function loadState() {
    if (stateCache) return stateCache;
    try {
      const stored = await storageSession.get(STORAGE_KEYS.DEEP_ANALYSIS);
      const raw = stored?.[STORAGE_KEYS.DEEP_ANALYSIS];
      if (raw && typeof raw === "object") {
        stateCache = {
          ...emptyState(),
          ...raw,
          pending: raw.pending && typeof raw.pending === "object" ? raw.pending : {},
          aggregates:
            raw.aggregates && typeof raw.aggregates === "object" ? raw.aggregates : {},
        };
        return stateCache;
      }
    } catch {
      // Ignore corrupted session entry
    }
    stateCache = emptyState();
    return stateCache;
  }

  async function saveState(next) {
    stateCache = next;
    try {
      await storageSession.set({ [STORAGE_KEYS.DEEP_ANALYSIS]: next });
    } catch {
      // Best-effort persistence in session storage
    }
  }

  function scheduleIdleCheck() {
    clearIdleCheck();
    if (typeof setTimeout === "function") {
      idleTimer = setTimeout(() => {
        void handleIdleCheckInternal();
      }, Math.min(idleTimeoutMs, 60_000));
      if (typeof idleTimer?.unref === "function") {
        idleTimer.unref();
      }
    }
  }

  function clearIdleCheck() {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  async function handleIdleCheckInternal() {
    const st = await loadState();
    if (!st.active) {
      clearIdleCheck();
      return false;
    }
    if (st.lastActivityAt && clock() - st.lastActivityAt >= idleTimeoutMs) {
      await stopInternal("idle_timeout");
      return true;
    }
    scheduleIdleCheck();
    return false;
  }

  function viewForUI(st) {
    const { summary, origins } = summarizeCapture(st.aggregates, st.pageOrigin);
    return {
      active: st.active,
      tabId: st.tabId,
      pageOrigin: st.pageOrigin,
      startedAt: st.startedAt,
      lastActivityAt: st.lastActivityAt,
      stoppedReason: st.stoppedReason,
      clearOnNavigation: st.clearOnNavigation,
      recordsCount: st.recordsCount,
      capped: st.capped,
      summary,
      origins,
    };
  }

  async function detachQuietly(tabId) {
    if (!debuggerApi?.detach || !Number.isInteger(tabId) || tabId < 0) return;
    try {
      await debuggerApi.detach({ tabId });
    } catch {
      // Already detached or tab closed
    }
  }

  async function stopInternal(reason = "stopped") {
    const st = await loadState();
    const tabId = st.tabId;
    const wasActive = st.active;

    clearIdleCheck();
    if (wasActive && Number.isInteger(tabId)) {
      await detachQuietly(tabId);
    }

    const next = {
      ...st,
      active: false,
      stoppedReason: reason,
      pending: {},
    };
    await saveState(next);
    return { ok: true, state: viewForUI(next) };
  }

  return {
    async start({ tabId, pageOrigin = "", clearOnNavigation } = {}) {
      if (!debuggerApi?.attach || !debuggerApi?.sendCommand) {
        return { ok: false, errorCode: "debugger_unavailable" };
      }

      const cur = await loadState();
      if (cur.active) {
        if (cur.tabId === tabId) {
          return { ok: true, state: viewForUI(cur) };
        }
        return { ok: false, errorCode: "already_running" };
      }

      let targetTabId = tabId;
      let resolvedOrigin = extractOrigin(pageOrigin).origin;
      if (!Number.isInteger(targetTabId) || targetTabId < 0) {
        if (tabsApi?.query) {
          const [activeTab] = await tabsApi.query({ active: true, currentWindow: true });
          if (activeTab) {
            targetTabId = activeTab.id;
            if (!resolvedOrigin && activeTab.url) {
              if (isRestrictedUrl(activeTab.url)) {
                return { ok: false, errorCode: "restricted_page" };
              }
              resolvedOrigin = extractOrigin(activeTab.url).origin;
            }
          }
        }
      } else if (tabsApi?.get) {
        try {
          const tab = await tabsApi.get(targetTabId);
          if (tab?.url) {
            if (isRestrictedUrl(tab.url)) {
              return { ok: false, errorCode: "restricted_page" };
            }
            if (!resolvedOrigin) {
              resolvedOrigin = extractOrigin(tab.url).origin;
            }
          }
        } catch {
          // Tab might have closed
        }
      }

      if (!Number.isInteger(targetTabId) || targetTabId < 0) {
        return { ok: false, errorCode: "no_active_tab" };
      }

      try {
        await debuggerApi.attach({ tabId: targetTabId }, "1.3");
      } catch (err) {
        return { ok: false, errorCode: classifyAttachError(err) };
      }

      try {
        await debuggerApi.sendCommand({ tabId: targetTabId }, "Network.enable", {});
      } catch (err) {
        await detachQuietly(targetTabId);
        return { ok: false, errorCode: classifyAttachError(err) };
      }

      const now = clock();
      const next = {
        ...emptyState(),
        active: true,
        tabId: targetTabId,
        pageOrigin: resolvedOrigin,
        startedAt: new Date(now).toISOString(),
        lastActivityAt: now,
        clearOnNavigation:
          typeof clearOnNavigation === "boolean"
            ? clearOnNavigation
            : cur.clearOnNavigation,
      };
      await saveState(next);
      scheduleIdleCheck();
      return { ok: true, state: viewForUI(next) };
    },

    async stop(reason = "stopped") {
      return stopInternal(reason);
    },

    async clear() {
      const st = await loadState();
      const next = {
        ...st,
        recordsCount: 0,
        capped: false,
        pending: {},
        aggregates: {},
      };
      await saveState(next);
      return { ok: true, state: viewForUI(next) };
    },

    async reload() {
      const st = await loadState();
      if (!st.active || !Number.isInteger(st.tabId) || !tabsApi?.reload) {
        return { ok: false };
      }
      await tabsApi.reload(st.tabId, { bypassCache: false });
      return { ok: true };
    },

    async setOptions({ clearOnNavigation } = {}) {
      const st = await loadState();
      const next = {
        ...st,
        clearOnNavigation:
          typeof clearOnNavigation === "boolean"
            ? clearOnNavigation
            : st.clearOnNavigation,
      };
      await saveState(next);
      return { ok: true, state: viewForUI(next) };
    },

    async getState() {
      const st = await loadState();
      if (st.active && st.lastActivityAt && clock() - st.lastActivityAt >= idleTimeoutMs) {
        return (await stopInternal("idle_timeout")).state;
      }
      return viewForUI(st);
    },

    async handleDebuggerEvent(source, method, params) {
      const st = await loadState();
      if (!st.active || !source || source.tabId !== st.tabId) return;

      const now = clock();
      st.lastActivityAt = now;

      if (method === "Network.requestWillBeSent" && params?.request?.url) {
        const { origin, host } = extractOrigin(params.request.url);
        if (!origin) return;

        // If clearOnNavigation is enabled and a top-level document navigation starts, reset aggregates.
        if (
          params.type === "Document" &&
          !params.redirectResponse &&
          params.frameId &&
          !params.initiator?.url
        ) {
          if (st.clearOnNavigation) {
            st.aggregates = {};
            st.pending = {};
            st.recordsCount = 0;
            st.capped = false;
            st.pageOrigin = origin;
          } else if (!st.pageOrigin) {
            st.pageOrigin = origin;
          }
        }

        if (st.recordsCount < MAX_DEEP_RECORDS) {
          st.pending[params.requestId] = { origin, host, status: null };
          st.recordsCount += 1;
        } else {
          st.capped = true;
        }
        await saveState(st);
        return;
      }

      if (method === "Network.responseReceived" && params?.response?.url) {
        const resp = params.response;
        const { origin, host } = extractOrigin(resp.url);
        if (!origin) return;

        if (params.type === "Document" && !st.pageOrigin) {
          st.pageOrigin = origin;
        }

        const classified = classifyNegotiatedConnection({
          url: resp.url,
          securityDetails: resp.securityDetails || null,
          fromDiskCache: Boolean(resp.fromDiskCache),
          fromMemoryCache: Boolean(resp.fromMemoryCache),
        });

        let agg = st.aggregates[origin];
        if (!agg) {
          agg = {
            origin,
            host,
            bytes: 0,
            pqBytes: 0,
            tls: [],
            groups: [],
            statusCounts: { pq: 0, classical: 0, no_tls: 0, unknown: 0, "n/a": 0 },
          };
          st.aggregates[origin] = agg;
        }

        agg.statusCounts[classified.status] =
          (agg.statusCounts[classified.status] || 0) + 1;

        const proto =
          typeof resp.securityDetails?.protocol === "string"
            ? resp.securityDetails.protocol.trim()
            : "";
        if (proto && !agg.tls.includes(proto)) {
          agg.tls.push(proto);
        }

        const group =
          typeof resp.securityDetails?.keyExchangeGroup === "string"
            ? resp.securityDetails.keyExchangeGroup.trim()
            : "";
        if (group && !agg.groups.includes(group)) {
          agg.groups.push(group);
        }

        if (st.pending[params.requestId]) {
          st.pending[params.requestId].origin = origin;
          st.pending[params.requestId].status = classified.status;
        }
        await saveState(st);
        return;
      }

      if (method === "Network.loadingFinished" && params?.requestId) {
        const entry = st.pending[params.requestId];
        if (entry) {
          const bytes =
            typeof params.encodedDataLength === "number" && params.encodedDataLength > 0
              ? params.encodedDataLength
              : 0;
          const agg = st.aggregates[entry.origin];
          if (agg) {
            agg.bytes += bytes;
            if (entry.status === "pq") {
              agg.pqBytes += bytes;
            }
          }
          delete st.pending[params.requestId];
          await saveState(st);
        }
      }
    },

    async handleDetach(source, reason) {
      const st = await loadState();
      if (!st.active || !source || source.tabId !== st.tabId) return;
      clearIdleCheck();
      const next = {
        ...st,
        active: false,
        stoppedReason: reason || "detached",
        pending: {},
      };
      await saveState(next);
    },

    async handleTabRemoved(tabId) {
      const st = await loadState();
      if (st.active && st.tabId === tabId) {
        await stopInternal("target_closed");
      }
    },

    async handleIdleCheck() {
      return handleIdleCheckInternal();
    },
  };
}
