import test from "node:test";
import assert from "node:assert/strict";
import { createCache } from "../src/background/cache.js";

function makeMemoryStorage(initial = {}) {
  const store = { ...initial };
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

test("cache enforces status-based TTLs using injectable clock", async () => {
  let now = 1_000_000;
  const storage = makeMemoryStorage();
  const cache = createCache({ storage, clock: () => now, maxEntries: 10 });

  await cache.set("pq.example.com", { host: "pq.example.com", status: "pq_hybrid" });
  await cache.set("err.example.com", { host: "err.example.com", status: "error" });

  // After 4 minutes: both still cached
  now += 4 * 60 * 1000;
  assert.equal((await cache.get("err.example.com"))?.status, "error");
  assert.equal((await cache.get("err.example.com"))?.source, "cache");
  assert.equal((await cache.get("pq.example.com"))?.status, "pq_hybrid");

  // After 6 minutes: error (5m TTL) expired, pq_hybrid (24h TTL) still fresh
  now += 2 * 60 * 1000;
  assert.equal(await cache.get("err.example.com"), null);
  assert.equal((await cache.get("pq.example.com"))?.status, "pq_hybrid");

  // After 24 hours: pq_hybrid expired
  now += 24 * 60 * 60 * 1000;
  assert.equal(await cache.get("pq.example.com"), null);
});

test("cache evicts oldest entries at maxEntries cap and tolerates corrupted storage", async () => {
  let now = 1000;
  const storage = makeMemoryStorage({ scanCache: "corrupted-string" });
  const cache = createCache({ storage, clock: () => now, maxEntries: 2 });

  // Corrupted storage returns null cleanly
  assert.equal(await cache.get("a.example.com"), null);

  await cache.set("a.example.com", { host: "a.example.com", status: "pq_hybrid" });
  now += 10;
  await cache.set("b.example.com", { host: "b.example.com", status: "classical" });
  now += 10;
  await cache.set("c.example.com", { host: "c.example.com", status: "pq_hybrid" });

  assert.equal(await cache.get("a.example.com"), null);
  assert.equal((await cache.get("b.example.com"))?.status, "classical");
  assert.equal((await cache.get("c.example.com"))?.status, "pq_hybrid");
});
