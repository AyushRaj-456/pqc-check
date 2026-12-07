/**
 * Weekly counter persistence backed by chrome.storage.local.
 * Stores ISO-week status counts only (never hostnames).
 */

import { STORAGE_KEYS } from "../shared/storage-schema.js";
import { recordLoad, sanitizeCounters, summarizeWeek } from "../core/counters.js";

export function createCountersStore({ storage, clock = () => Date.now() } = {}) {
  async function readAll() {
    try {
      const data = await storage.get(STORAGE_KEYS.WEEKLY_COUNTERS);
      return sanitizeCounters(data?.[STORAGE_KEYS.WEEKLY_COUNTERS]);
    } catch {
      return {};
    }
  }

  return {
    async recordPageLoad(status) {
      const current = await readAll();
      const updated = recordLoad(current, status, clock());
      await storage.set({ [STORAGE_KEYS.WEEKLY_COUNTERS]: updated });
      return updated;
    },

    async getSummary() {
      const current = await readAll();
      return summarizeWeek(current, clock());
    },

    async getAll() {
      return readAll();
    },

    async clear() {
      await storage.remove(STORAGE_KEYS.WEEKLY_COUNTERS);
    },
  };
}
