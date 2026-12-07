import test from "node:test";
import assert from "node:assert/strict";
import { buildVerdict } from "../src/core/verdict.js";

const eligibleClass = { eligible: true, reason: null, host: "example.com", scheme: "https" };
const defaultSettings = {
  enabled: true,
  warnSensitive: true,
  ignoredHosts: [],
  mutedWarningHosts: [],
};
const readyBrowser = { status: "ready", major: 131 };

test("buildVerdict maps every status and never marks unknown/error/blocked/checking/off as warn-capable", () => {
  const pq = buildVerdict({
    scanResult: { status: "pq_hybrid", host: "example.com" },
    hostClassification: eligibleClass,
    settings: defaultSettings,
    browser: readyBrowser,
  });
  assert.equal(pq.state, "pq");
  assert.equal(pq.badgeText, "PQ");
  assert.equal(pq.canWarn, false);
  assert.equal(pq.titleKey, "verdict_pq_title");

  const classical = buildVerdict({
    scanResult: { status: "classical", host: "example.com" },
    hostClassification: eligibleClass,
    settings: defaultSettings,
    browser: readyBrowser,
  });
  assert.equal(classical.state, "classical");
  assert.equal(classical.badgeText, "!");
  assert.equal(classical.canWarn, true);

  const classicalMuted = buildVerdict({
    scanResult: { status: "classical", host: "example.com" },
    hostClassification: eligibleClass,
    settings: { ...defaultSettings, mutedWarningHosts: ["example.com"] },
    browser: readyBrowser,
  });
  assert.equal(classicalMuted.state, "classical");
  assert.equal(classicalMuted.canWarn, false);

  const noTls = buildVerdict({
    scanResult: { status: "no_tls", host: "example.com" },
    hostClassification: { ...eligibleClass, scheme: "http" },
    settings: defaultSettings,
    browser: readyBrowser,
  });
  assert.equal(noTls.state, "no_tls");
  assert.equal(noTls.badgeText, "×");
  assert.equal(noTls.canWarn, true);

  const checking = buildVerdict({
    hostClassification: eligibleClass,
    settings: defaultSettings,
    browser: readyBrowser,
    isChecking: true,
  });
  assert.equal(checking.state, "checking");
  assert.equal(checking.badgeText, "…");
  assert.equal(checking.canWarn, false);

  for (const status of ["unreachable", "blocked", "error", "unknown"]) {
    const unk = buildVerdict({
      scanResult: { status, host: "example.com" },
      hostClassification: eligibleClass,
      settings: defaultSettings,
      browser: { status: "outdated", major: 129 },
    });
    assert.equal(unk.state, "unknown");
    assert.equal(unk.badgeText, "?");
    assert.equal(unk.canWarn, false, `status ${status} must never allow warning`);
    assert.equal(unk.browserStatus, "outdated");
  }
});

test("buildVerdict handles disabled, ignored, and ineligible off states", () => {
  const disabled = buildVerdict({
    scanResult: { status: "classical", host: "example.com" },
    hostClassification: eligibleClass,
    settings: { ...defaultSettings, enabled: false },
    browser: readyBrowser,
  });
  assert.equal(disabled.state, "off");
  assert.equal(disabled.offReasonKey, "off_reason_disabled");
  assert.equal(disabled.badgeText, "");
  assert.equal(disabled.canWarn, false);

  const ignored = buildVerdict({
    hostClassification: eligibleClass,
    settings: { ...defaultSettings, ignoredHosts: ["example.com"] },
    browser: readyBrowser,
  });
  assert.equal(ignored.state, "off");
  assert.equal(ignored.offReasonKey, "off_reason_ignored");
  assert.equal(ignored.canWarn, false);

  const notWeb = buildVerdict({
    hostClassification: { eligible: false, reason: "not_web", host: "", scheme: "chrome" },
    settings: defaultSettings,
    browser: readyBrowser,
  });
  assert.equal(notWeb.state, "off");
  assert.equal(notWeb.offReasonKey, "off_reason_not_web");

  const localHost = buildVerdict({
    hostClassification: { eligible: false, reason: "local_or_private", host: "", scheme: "http" },
    settings: defaultSettings,
    browser: readyBrowser,
  });
  assert.equal(localHost.state, "off");
  assert.equal(localHost.offReasonKey, "off_reason_local_or_private");
});
