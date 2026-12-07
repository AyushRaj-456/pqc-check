import test from "node:test";
import assert from "node:assert/strict";
import { createServiceWorkerController } from "../src/background/service-worker.js";
import { MSG } from "../src/shared/messages.js";

function makeMemoryStorage() {
  const store = {};
  return {
    async get(key) {
      if (typeof key === "string") return { [key]: store[key] };
      return { ...store };
    },
    async set(obj) {
      Object.assign(store, obj);
    },
    async remove(key) {
      delete store[key];
    },
  };
}

function makeFakeAction() {
  const calls = [];
  return {
    calls,
    async setIcon(arg) {
      calls.push(["setIcon", arg]);
    },
    async setBadgeText(arg) {
      calls.push(["setBadgeText", arg]);
    },
    async setBadgeBackgroundColor(arg) {
      calls.push(["setBadgeBackgroundColor", arg]);
    },
    async setBadgeTextColor(arg) {
      calls.push(["setBadgeTextColor", arg]);
    },
    async setTitle(arg) {
      calls.push(["setTitle", arg]);
    },
  };
}

test("service-worker routes PAGE_HOST, GET_STATUS, and throttled RESCAN without globals", async () => {
  let now = 50_000;
  let scanCalls = 0;
  const storageLocal = makeMemoryStorage();
  const storageSession = makeMemoryStorage();
  const actionApi = makeFakeAction();

  const sw = createServiceWorkerController({
    storageLocal,
    storageSession,
    actionApi,
    tabsApi: {
      async query() {
        return [{ id: 7, active: true }];
      },
    },
    runtimeId: "ext-id-1",
    getMessage: (k, subs) => (subs ? `${k}:${subs.join(",")}` : k),
    clock: () => now,
    scanClient: {
      async scan(host) {
        scanCalls++;
        return {
          host,
          status: "pq_hybrid",
          tlsVersion: "TLS1.3",
          kexGroup: "X25519MLKEM768",
          pq: true,
          certificate: null,
          checkedAt: new Date(now).toISOString(),
          source: "scanner",
        };
      },
    },
  });

  // Untrusted sender rejected
  const badSender = await sw.handleMessage(
    { type: MSG.PAGE_HOST, host: "example.com", scheme: "https:" },
    { id: "other-ext", tab: { id: 7 } }
  );
  assert.equal(badSender.error, "untrusted_sender");

  // Eligible HTTPS page triggers 1 scan and sets PQ badge
  const res1 = await sw.handleMessage(
    { type: MSG.PAGE_HOST, host: "example.com", scheme: "https:" },
    { id: "ext-id-1", tab: { id: 7 } }
  );
  assert.equal(res1.status, "pq_hybrid");
  assert.equal(res1.verdict.badgeText, "PQ");
  assert.equal(scanCalls, 1);

  // HTTP page produces no_tls locally with zero scanner call
  const httpRes = await sw.handleMessage(
    { type: MSG.PAGE_HOST, host: "plain.example.com", scheme: "http:" },
    { id: "ext-id-1", tab: { id: 8 } }
  );
  assert.equal(httpRes.status, "no_tls");
  assert.equal(httpRes.verdict.badgeText, "×");
  assert.equal(scanCalls, 1);

  // Localhost produces off state with zero scanner call
  const localRes = await sw.handleMessage(
    { type: MSG.PAGE_HOST, host: "localhost", scheme: "http:" },
    { id: "ext-id-1", tab: { id: 9 } }
  );
  assert.equal(localRes.status, "off");
  assert.equal(scanCalls, 1);

  // GET_STATUS reads stored session state for tab 7
  const statusReply = await sw.handleMessage({ type: MSG.GET_STATUS }, { id: "ext-id-1" });
  assert.equal(statusReply.host, "example.com");
  assert.equal(statusReply.verdict.state, "pq");

  // RESCAN runs once, then throttles within 10s
  const r1 = await sw.handleMessage({ type: MSG.RESCAN, tabId: 7 }, { id: "ext-id-1" });
  assert.equal(r1.ok, true);
  assert.equal(r1.throttled, false);
  assert.equal(scanCalls, 2);

  now += 3000;
  const r2 = await sw.handleMessage({ type: MSG.RESCAN, tabId: 7 }, { id: "ext-id-1" });
  assert.equal(r2.ok, false);
  assert.equal(r2.throttled, true);
  assert.equal(scanCalls, 2);

  now += 8000;
  const r3 = await sw.handleMessage({ type: MSG.RESCAN, tabId: 7 }, { id: "ext-id-1" });
  assert.equal(r3.ok, true);
  assert.equal(scanCalls, 3);
});

test("service-worker handles DISMISS_BANNER page and site scope with mutedWarningHosts persistence", async () => {
  let now = 100_000;
  const storageLocal = makeMemoryStorage();
  const storageSession = makeMemoryStorage();
  const actionApi = makeFakeAction();

  const sw = createServiceWorkerController({
    storageLocal,
    storageSession,
    actionApi,
    runtimeId: "ext-id-1",
    getMessage: (k) => k,
    clock: () => now,
    scanClient: {
      async scan(host) {
        return {
          host,
          status: "classical",
          tlsVersion: "TLS1.3",
          kexGroup: "X25519",
          pq: false,
          certificate: null,
          checkedAt: new Date(now).toISOString(),
          source: "scanner",
        };
      },
    },
  });

  // Initial load on classical site: warning allowed
  const load1 = await sw.handleMessage(
    { type: MSG.PAGE_HOST, host: "legacy.example.com", scheme: "https:" },
    { id: "ext-id-1", tab: { id: 10 } }
  );
  assert.equal(load1.verdict.canWarn, true);
  assert.equal(load1.settings.warnOnPasswords, false);

  // Page-scope dismiss marks session bannerDismissed only
  const dPage = await sw.handleMessage(
    { type: MSG.DISMISS_BANNER, host: "legacy.example.com", scope: "page" },
    { id: "ext-id-1", tab: { id: 10 } }
  );
  assert.equal(dPage.ok, true);
  const statusAfterPage = await sw.handleMessage(
    { type: MSG.GET_STATUS, tabId: 10 },
    { id: "ext-id-1" }
  );
  assert.equal(statusAfterPage.bannerDismissed, true);
  assert.equal(statusAfterPage.verdict.canWarn, true);

  // Reload clears page dismissal
  const load2 = await sw.handleMessage(
    { type: MSG.PAGE_HOST, host: "legacy.example.com", scheme: "https:" },
    { id: "ext-id-1", tab: { id: 10 } }
  );
  assert.equal(load2.bannerDismissed, false);
  assert.equal(load2.verdict.canWarn, true);

  // Site-scope dismiss persists mutedWarningHosts across reloads
  const dSite = await sw.handleMessage(
    { type: MSG.DISMISS_BANNER, host: "legacy.example.com", scope: "site" },
    { id: "ext-id-1", tab: { id: 10 } }
  );
  assert.equal(dSite.ok, true);

  const load3 = await sw.handleMessage(
    { type: MSG.PAGE_HOST, host: "legacy.example.com", scheme: "https:" },
    { id: "ext-id-1", tab: { id: 10 } }
  );
  assert.equal(load3.verdict.state, "classical");
  assert.equal(load3.verdict.canWarn, false);
});

test("service-worker handles SET_HOST_IGNORED, SETTINGS_CHANGED, CLEAR_CACHE/COUNTERS, and onboarding on install", async () => {
  let now = Date.UTC(2026, 11, 5, 10, 0, 0);
  let scanCalls = 0;
  const createdUrls = [];
  const storageLocal = makeMemoryStorage();
  const storageSession = makeMemoryStorage();
  const actionApi = makeFakeAction();

  const sw = createServiceWorkerController({
    storageLocal,
    storageSession,
    actionApi,
    tabsApi: {
      async create({ url }) {
        createdUrls.push(url);
      },
    },
    getUrl: (p) => `chrome-extension://ext-id-1/${p}`,
    runtimeId: "ext-id-1",
    getMessage: (k) => k,
    clock: () => now,
    scanClient: {
      async scan(host) {
        scanCalls++;
        return {
          host,
          status: "classical",
          tlsVersion: "TLS1.3",
          kexGroup: "X25519",
          pq: false,
          certificate: null,
          checkedAt: new Date(now).toISOString(),
          source: "scanner",
        };
      },
    },
  });

  // Fresh install opens onboarding once; update does not
  assert.equal(await sw.handleInstalled({ reason: "update" }), false);
  assert.equal(await sw.handleInstalled({ reason: "install" }), true);
  assert.equal(createdUrls.length, 1);
  assert.ok(createdUrls[0].endsWith("src/onboarding/onboarding.html"));

  // Load 5 pages so weeklySummary becomes visible
  for (let i = 0; i < 5; i++) {
    await sw.handleMessage(
      { type: MSG.PAGE_HOST, host: `site${i}.example.com`, scheme: "https:" },
      { id: "ext-id-1", tab: { id: 20 + i } }
    );
  }
  const s1 = await sw.handleMessage({ type: MSG.GET_STATUS, tabId: 20 }, { id: "ext-id-1" });
  assert.equal(s1.weeklySummary.show, true);
  assert.equal(s1.weeklySummary.knownTotal, 5);
  assert.equal(s1.canIgnoreHost, true);

  // Ignore host -> off immediately with NO extra scan
  const callsBeforeIgnore = scanCalls;
  await sw.handleMessage(
    { type: MSG.SET_HOST_IGNORED, host: "site0.example.com", ignored: true, tabId: 20 },
    { id: "ext-id-1" }
  );
  assert.equal(scanCalls, callsBeforeIgnore);
  const sIgnored = await sw.handleMessage({ type: MSG.GET_STATUS, tabId: 20 }, { id: "ext-id-1" });
  assert.equal(sIgnored.verdict.state, "off");
  assert.equal(sIgnored.verdict.offReasonKey, "off_reason_ignored");

  // Reload ignored host -> still no scan request
  await sw.handleMessage(
    { type: MSG.PAGE_HOST, host: "site0.example.com", scheme: "https:" },
    { id: "ext-id-1", tab: { id: 20 } }
  );
  assert.equal(scanCalls, callsBeforeIgnore);

  // Turn on here -> un-ignores and re-evaluates
  await sw.handleMessage(
    { type: MSG.SET_HOST_IGNORED, host: "site0.example.com", ignored: false, tabId: 20 },
    { id: "ext-id-1" }
  );
  const sUnignored = await sw.handleMessage({ type: MSG.GET_STATUS, tabId: 20 }, { id: "ext-id-1" });
  assert.equal(sUnignored.verdict.state, "classical");

  // Data summary + clear cache + clear counters
  const summary1 = await sw.handleMessage({ type: MSG.GET_DATA_SUMMARY }, { id: "ext-id-1" });
  assert.equal(summary1.cacheEntries, 5);
  assert.equal(summary1.counterWeeks, 1);

  await sw.handleMessage({ type: MSG.CLEAR_CACHE }, { id: "ext-id-1" });
  await sw.handleMessage({ type: MSG.CLEAR_COUNTERS }, { id: "ext-id-1" });
  const summary2 = await sw.handleMessage({ type: MSG.GET_DATA_SUMMARY }, { id: "ext-id-1" });
  assert.equal(summary2.cacheEntries, 0);
  assert.equal(summary2.counterWeeks, 0);
});

test("service-worker recovers host via QUERY_PAGE_HOST after SPA tabs.onUpdated loading clear", async () => {
  const storageLocal = makeMemoryStorage();
  const storageSession = makeMemoryStorage();
  const actionApi = makeFakeAction();
  let scanCalls = 0;

  const sw = createServiceWorkerController({
    storageLocal,
    storageSession,
    actionApi,
    tabsApi: {
      // Simulate Chrome without "tabs" permission: Tab objects have id, no url.
      async query() {
        return [{ id: 42, active: true }];
      },
      async sendMessage(tabId, message) {
        if (tabId === 42 && message?.type === MSG.QUERY_PAGE_HOST) {
          return { host: "www.google.com", scheme: "https:", port: "" };
        }
        throw new Error("Receiving end does not exist");
      },
    },
    runtimeId: "ext-id-1",
    getMessage: (k) => k,
    scanClient: {
      async scan(host) {
        scanCalls++;
        return {
          host,
          status: "pq_hybrid",
          tlsVersion: "TLS1.3",
          kexGroup: "X25519MLKEM768",
          pq: true,
          certificate: null,
          checkedAt: "2026-12-06T12:00:00.000Z",
          source: "scanner",
        };
      },
    },
  });

  // SPA status=loading clears tab state; status=complete recovers via QUERY_PAGE_HOST.
  await sw.handleTabLoading(42);
  const completed = await sw.handleTabComplete(42);
  assert.equal(completed.host, "www.google.com");
  assert.equal(completed.verdict.state, "pq");
  assert.equal(scanCalls, 1);

  // Even if GET_STATUS runs right after loading cleared state, it queries the active tab.
  await sw.handleTabLoading(42);
  const status = await sw.handleMessage({ type: MSG.GET_STATUS }, { id: "ext-id-1" });
  assert.equal(status.host, "www.google.com");
  assert.equal(status.verdict.state, "pq");

  // On a chrome:// tab where sendMessage fails, GET_STATUS stays off with not_web.
  const swRestricted = createServiceWorkerController({
    storageLocal: makeMemoryStorage(),
    storageSession: makeMemoryStorage(),
    actionApi: makeFakeAction(),
    tabsApi: {
      async query() {
        return [{ id: 99, active: true }];
      },
      async sendMessage() {
        throw new Error("Receiving end does not exist");
      },
    },
    runtimeId: "ext-id-1",
    getMessage: (k) => k,
  });
  const restricted = await swRestricted.handleMessage({ type: MSG.GET_STATUS }, { id: "ext-id-1" });
  assert.equal(restricted.verdict.state, "off");
  assert.equal(restricted.verdict.offReasonKey, "off_reason_not_web");
});
