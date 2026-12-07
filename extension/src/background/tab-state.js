/**
 * Per-tab ephemeral state stored in chrome.storage.session.
 * Service workers may be suspended at any time, so no globals are used.
 */

import { TAB_SESSION_PREFIX } from "../shared/storage-schema.js";

function tabKey(tabId) {
  return `${TAB_SESSION_PREFIX}${tabId}`;
}

export async function getTabState(sessionStorage, tabId) {
  if (!Number.isInteger(tabId) || tabId < 0) return null;
  try {
    const key = tabKey(tabId);
    const data = await sessionStorage.get(key);
    return data?.[key] ?? null;
  } catch {
    return null;
  }
}

export async function setTabState(sessionStorage, tabId, state) {
  if (!Number.isInteger(tabId) || tabId < 0) return;
  const key = tabKey(tabId);
  await sessionStorage.set({ [key]: state });
}

export async function clearTabState(sessionStorage, tabId) {
  if (!Number.isInteger(tabId) || tabId < 0) return;
  try {
    await sessionStorage.remove(tabKey(tabId));
  } catch {
    // Best-effort cleanup on tab close
  }
}
