/**
 * Per-tab badge & icon updates.
 * Colour is never the only signal: badge text + icon shape + tooltip title all change.
 */

function iconPathMap(iconKey) {
  const key = iconKey || "unknown";
  return {
    16: `/assets/icons/${key}-16.png`,
    32: `/assets/icons/${key}-32.png`,
    48: `/assets/icons/${key}-48.png`,
    128: `/assets/icons/${key}-128.png`,
  };
}

export async function applyTabBadge(
  actionApi,
  tabId,
  verdict,
  { showBadge = true, getMessage = (k, subs) => chrome.i18n.getMessage(k, subs) } = {}
) {
  if (!actionApi || !Number.isInteger(tabId) || tabId < 0) return;

  try {
    if (!showBadge) {
      await actionApi.setIcon({ tabId, path: iconPathMap("off") });
      await actionApi.setBadgeText({ tabId, text: "" });
      const offTitle = getMessage("badge_tooltip_off") || "Check PQC: Off";
      await actionApi.setTitle({ tabId, title: offTitle });
      return;
    }

    await actionApi.setIcon({ tabId, path: iconPathMap(verdict.iconKey) });
    await actionApi.setBadgeText({ tabId, text: verdict.badgeText || "" });
    if (verdict.badgeColor) {
      await actionApi.setBadgeBackgroundColor({
        tabId,
        color: verdict.badgeColor,
      });
    }
    if (typeof actionApi.setBadgeTextColor === "function") {
      await actionApi.setBadgeTextColor({ tabId, color: "#FFFFFF" });
    }

    const title =
      getMessage(
        verdict.tooltipKey,
        verdict.host ? [verdict.host] : undefined
      ) || "Check PQC";
    await actionApi.setTitle({ tabId, title });
  } catch {
    // Tab may have closed mid-update; ignore gracefully.
  }
}
