/**
 * Local scan result cache backed by chrome.storage.local.
 * Enforces status-based TTLs, entry cap eviction, injectable clock,
 * and resilience against corrupted storage payloads.
 */

import { CACHE_MAX_ENTRIES, CACHE_TTL_MS } from "../shared/constants.js";
import { STORAGE_KEYS } from "../shared/storage-schema.js";

function sanitizeCacheMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const clean = {};
  for (const [host, entry] of Object.entries(raw)) {
    if (
      typeof host === "string" &&
      entry &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      typeof entry.fetchedAt === "number" &&
      Number.isFinite(entry.fetchedAt) &&
      entry.result &&
      typeof entry.result === "object" &&
      typeof entry.result.status === "string"
    ) {
      clean[host] = entry;
    }
  }
  return clean;
}

export function createCache({
  storage,
  clock = () => Date.now(),
  maxEntries = CACHE_MAX_ENTRIES,
  ttlByStatus = CACHE_TTL_MS,
} = {}) {
  async function readMap() {
    try {
      const data = await storage.get(STORAGE_KEYS.SCAN_CACHE);
      return sanitizeCacheMap(data?.[STORAGE_KEYS.SCAN_CACHE]);
    } catch {
      return {};
    }
  }

  async function writeMap(map) {
    await storage.set({ [STORAGE_KEYS.SCAN_CACHE]: map });
  }

  function ttlFor(status) {
    const ttl = ttlByStatus[status];
    return typeof ttl === "number" && ttl > 0 ? ttl : ttlByStatus.unknown;
  }

  return {
    async get(host) {
      if (typeof host !== "string" || !host) return null;
      const map = await readMap();
      const entry = map[host];
      if (!entry) return null;

      const now = clock();
      const ttl = ttlFor(entry.result.status);
      if (now - entry.fetchedAt >= ttl) {
        delete map[host];
        try {
          await writeMap(map);
        } catch {
          // Non-fatal cleanup failure
        }
        return null;
      }

      return {
        ...entry.result,
        source: "cache",
      };
    },

    async set(host, result) {
      if (typeof host !== "string" || !host || !result || !result.status) {
        return;
      }
      const now = clock();
      const map = await readMap();

      // Prune expired entries first before enforcing capacity.
      for (const [k, ent] of Object.entries(map)) {
        if (now - ent.fetchedAt >= ttlFor(ent.result.status)) {
          delete map[k];
        }
      }

      map[host] = {
        result: { ...result },
        fetchedAt: now,
      };

      const keys = Object.keys(map);
      if (keys.length > maxEntries) {
        keys.sort((a, b) => map[a].fetchedAt - map[b].fetchedAt);
        const removeCount = keys.length - maxEntries;
        for (let i = 0; i < removeCount; i++) {
          delete map[keys[i]];
        }
      }

      await writeMap(map);
    },

    async clear() {
      await storage.remove(STORAGE_KEYS.SCAN_CACHE);
    },
  };
}
