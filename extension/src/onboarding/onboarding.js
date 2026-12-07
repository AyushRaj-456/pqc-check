/**
 * Onboarding controller (first-run 3-step guide).
 */

import { MSG } from "../shared/messages.js";
import { getSettings, updateSettings } from "../background/settings.js";

function msg(key, subs) {
  if (typeof chrome !== "undefined" && chrome.i18n?.getMessage) {
    return chrome.i18n.getMessage(key, subs) || key;
  }
  return key;
}

const el = {
  title: document.getElementById("ob-title"),
  subtitle: document.getElementById("ob-subtitle"),
  step1Title: document.getElementById("step1-title"),
  step1Body: document.getElementById("step1-body"),
  step1Note: document.getElementById("step1-note"),
  step2Title: document.getElementById("step2-title"),
  step2Body: document.getElementById("step2-body"),
  step2Perm: document.getElementById("step2-perm"),
  step3Title: document.getElementById("step3-title"),
  warnSensitive: document.getElementById("ob-warn-sensitive"),
  lblWarn: document.getElementById("ob-lbl-warn"),
  lblSens: document.getElementById("ob-lbl-sens"),
  sensitivity: document.getElementById("ob-sensitivity"),
  sensStrict: document.getElementById("ob-sens-strict"),
  sensBalanced: document.getElementById("ob-sens-balanced"),
  sensRelaxed: document.getElementById("ob-sens-relaxed"),
  warnPasswords: document.getElementById("ob-warn-passwords"),
  lblPasswords: document.getElementById("ob-lbl-passwords"),
  startBtn: document.getElementById("ob-start-btn"),
  status: document.getElementById("ob-status"),
  footer: document.getElementById("ob-footer"),
};

function applyLabels() {
  document.title = msg("onboarding_page_title");
  el.title.textContent = msg("ext_name");
  el.subtitle.textContent = msg("onboarding_subtitle");
  el.step1Title.textContent = msg("onboarding_step1_title");
  el.step1Body.textContent = msg("onboarding_step1_body");
  el.step1Note.textContent = msg("onboarding_step1_note");
  el.step2Title.textContent = msg("onboarding_step2_title");
  el.step2Body.textContent = msg("onboarding_step2_body");
  el.step2Perm.textContent = msg("onboarding_step2_perm");
  el.step3Title.textContent = msg("onboarding_step3_title");
  el.lblWarn.textContent = msg("options_warn_sensitive");
  el.lblSens.textContent = msg("options_sensitivity_label");
  el.sensStrict.textContent = msg("options_sensitivity_strict");
  el.sensBalanced.textContent = msg("options_sensitivity_balanced");
  el.sensRelaxed.textContent = msg("options_sensitivity_relaxed");
  el.lblPasswords.textContent = msg("options_warn_passwords");
  el.startBtn.textContent = msg("onboarding_start_btn");
  el.footer.textContent = msg("footer_scope_note");
}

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

el.startBtn.addEventListener("click", async () => {
  el.startBtn.disabled = true;
  await updateSettings(chrome.storage.local, {
    warnSensitive: el.warnSensitive.checked,
    sensitivity: el.sensitivity.value,
    warnOnPasswords: el.warnPasswords.checked,
    onboardingDone: true,
  });
  await sendRuntimeMessage({ type: MSG.SETTINGS_CHANGED });
  el.status.textContent = msg("onboarding_done_msg");
  el.status.hidden = false;
  el.startBtn.disabled = false;
});

async function init() {
  applyLabels();
  const settings = await getSettings(chrome.storage.local);
  el.warnSensitive.checked = settings.warnSensitive;
  el.sensitivity.value = settings.sensitivity;
  el.warnPasswords.checked = settings.warnOnPasswords;
}

void init();
