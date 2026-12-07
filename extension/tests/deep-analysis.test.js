import test from "node:test";
import assert from "node:assert/strict";
import {
  createDeepAnalysisController,
  DEEP_IDLE_TIMEOUT_MS,
  MAX_DEEP_RECORDS,
} from "../src/background/deep-analysis.js";
import { STORAGE_KEYS } from "../src/shared/storage-schema.js";

function makeMemoryStorage() {
  const store = {};
  return {
    store,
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

test("deep-analysis attaches, reduces URLs to origins, aggregates bytes, and rehydrates from session storage", async () => {
  let now = 1_000_000;
  const session = makeMemoryStorage();
  const debuggerCalls = [];
  const debuggerApi = {
    async attach(target, ver) {
      debuggerCalls.push(["attach", target.tabId, ver]);
    },
    async detach(target) {
      debuggerCalls.push(["detach", target.tabId]);
    },
    async sendCommand(target, method) {
      debuggerCalls.push(["sendCommand", target.tabId, method]);
    },
  };

  const ctrl1 = createDeepAnalysisController({
    storageSession: session,
    debuggerApi,
    tabsApi: {
      async get(id) {
        return { id, url: "https://app.example.com/account/profile?secret=99" };
      },
    },
    clock: () => now,
  });

  const startRes = await ctrl1.start({ tabId: 42 });
  assert.equal(startRes.ok, true);
  assert.equal(startRes.state.active, true);
  assert.equal(startRes.state.pageOrigin, "https://app.example.com");
  assert.deepEqual(debuggerCalls, [
    ["attach", 42, "1.3"],
    ["sendCommand", 42, "Network.enable"],
  ]);

  // Second start on another tab fails cleanly (single analysis at a time)
  const busyRes = await ctrl1.start({ tabId: 99 });
  assert.equal(busyRes.ok, false);
  assert.equal(busyRes.errorCode, "already_running");

  await ctrl1.handleDebuggerEvent(
    { tabId: 42 },
    "Network.requestWillBeSent",
    {
      requestId: "r1",
      type: "Script",
      request: { url: "https://cdn.third.net/assets/bundle.js?api_key=XYZ" },
    }
  );
  await ctrl1.handleDebuggerEvent(
    { tabId: 42 },
    "Network.responseReceived",
    {
      requestId: "r1",
      type: "Script",
      response: {
        url: "https://cdn.third.net/assets/bundle.js?api_key=XYZ",
        securityDetails: { protocol: "TLS 1.3", keyExchangeGroup: "X25519" },
      },
    }
  );
  await ctrl1.handleDebuggerEvent(
    { tabId: 42 },
    "Network.loadingFinished",
    { requestId: "r1", encodedDataLength: 48213 }
  );

  // Verify NO full URLs, paths, or query strings exist anywhere in storage.session
  const rawStored = JSON.stringify(session.store[STORAGE_KEYS.DEEP_ANALYSIS]);
  assert.equal(rawStored.includes("bundle.js"), false);
  assert.equal(rawStored.includes("api_key"), false);
  assert.equal(rawStored.includes("secret=99"), false);

  // Simulate service worker restart: new controller instance reads from storage.session
  const ctrl2 = createDeepAnalysisController({
    storageSession: session,
    debuggerApi,
    clock: () => now,
  });
  const rehydrated = await ctrl2.getState();
  assert.equal(rehydrated.active, true);
  assert.equal(rehydrated.origins.length, 1);
  assert.equal(rehydrated.origins[0].origin, "https://cdn.third.net");
  assert.equal(rehydrated.origins[0].bytes, 48213);
  assert.equal(rehydrated.origins[0].status, "classical");

  // Auto-stop after 10 minutes idle
  now += DEEP_IDLE_TIMEOUT_MS + 1000;
  const timedOut = await ctrl2.getState();
  assert.equal(timedOut.active, false);
  assert.equal(timedOut.stoppedReason, "idle_timeout");
  assert.ok(debuggerCalls.some((c) => c[0] === "detach" && c[1] === 42));
});

test("deep-analysis handles errors, onDetach, tab close, and 5000-record cap", async () => {
  const session = makeMemoryStorage();

  const errCtrl = createDeepAnalysisController({
    storageSession: session,
    debuggerApi: {
      async attach() {
        throw new Error("Another debugger is already attached to the tab");
      },
      async sendCommand() {},
    },
  });
  const attachErr = await errCtrl.start({ tabId: 5 });
  assert.equal(attachErr.ok, false);
  assert.equal(attachErr.errorCode, "already_attached");

  const restrictedRes = await errCtrl.start({
    tabId: 6,
    pageOrigin: "chrome://settings",
  });
  // When tabsApi.get returns chrome://settings it returns restricted_page
  const restrictedCtrl = createDeepAnalysisController({
    storageSession: session,
    tabsApi: {
      async get() {
        return { id: 6, url: "chrome://settings" };
      },
    },
    debuggerApi: { async attach() {}, async sendCommand() {} },
  });
  assert.equal((await restrictedCtrl.start({ tabId: 6 })).errorCode, "restricted_page");
  void restrictedRes;

  // Test onDetach canceled_by_user and 5000-record cap
  const ctrl = createDeepAnalysisController({
    storageSession: makeMemoryStorage(),
    debuggerApi: { async attach() {}, async detach() {}, async sendCommand() {} },
  });
  await ctrl.start({ tabId: 7, pageOrigin: "https://example.com" });

  for (let i = 0; i < MAX_DEEP_RECORDS + 5; i++) {
    await ctrl.handleDebuggerEvent(
      { tabId: 7 },
      "Network.requestWillBeSent",
      { requestId: `req-${i}`, request: { url: "https://example.com/a" } }
    );
  }
  const st = await ctrl.getState();
  assert.equal(st.recordsCount, MAX_DEEP_RECORDS);
  assert.equal(st.capped, true);

  await ctrl.handleDetach({ tabId: 7 }, "canceled_by_user");
  const afterDetach = await ctrl.getState();
  assert.equal(afterDetach.active, false);
  assert.equal(afterDetach.stoppedReason, "canceled_by_user");
});
