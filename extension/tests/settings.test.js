import test from "node:test";
import assert from "node:assert/strict";
import { getSettings, migrateSettings, updateSettings } from "../src/background/settings.js";
import { DEFAULT_SETTINGS, MAX_HOST_LIST_LENGTH, SETTINGS_VERSION } from "../src/shared/storage-schema.js";

function makeMemoryStorage(initial = {}) {
  const store = { ...initial };
  return {
    async get(key) {
      return { [key]: store[key] };
    },
    async set(obj) {
      Object.assign(store, obj);
    },
  };
}

test("settings returns defaults, normalizes hosts, clamps enums, and rejects unknown keys", async () => {
  const storage = makeMemoryStorage();
  const initial = await getSettings(storage);
  assert.deepEqual(initial, DEFAULT_SETTINGS);

  await assert.rejects(
    () => updateSettings(storage, { bogusKey: true }),
    /Unknown settings key/
  );

  const updated = await updateSettings(storage, {
    sensitivity: "invalid_mode",
    ignoredHosts: ["Example.COM.", "example.com", "localhost", "127.0.0.1", "sub.example.org"],
    scannerBaseUrl: "http://localhost:8080/v1/scan",
  });
  assert.equal(updated.sensitivity, "balanced");
  assert.deepEqual(updated.ignoredHosts, ["example.com", "sub.example.org"]);
  assert.equal(updated.scannerBaseUrl, "http://localhost:8080");

  // Release build strips scannerBaseUrl override
  const rel = await getSettings(storage, { isRelease: true });
  assert.equal(rel.scannerBaseUrl, null);
});

test("settings caps host lists at MAX_HOST_LIST_LENGTH", async () => {
  const storage = makeMemoryStorage();
  const manyHosts = Array.from({ length: MAX_HOST_LIST_LENGTH + 50 }, (_, i) => `h${i}.example.com`);
  const updated = await updateSettings(storage, { ignoredHosts: manyHosts });
  assert.equal(updated.ignoredHosts.length, MAX_HOST_LIST_LENGTH);
});

test("migrateSettings upgrades v0 legacy schema to current version", () => {
  const migrated = migrateSettings({
    enabled: false,
    mutedHosts: ["Example.COM."],
  });
  assert.equal(migrated.version, SETTINGS_VERSION);
  assert.equal(migrated.enabled, false);
  assert.deepEqual(migrated.mutedWarningHosts, ["Example.COM."]);
});
