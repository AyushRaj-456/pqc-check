/**
 * Content script coordinator (top frame only, document_idle).
 * Sends { host, scheme } to the service worker, wires the attribute-only field
 * detector, and displays the non-blocking Shadow DOM banner at most once per
 * page load when a sensitive field is focused on a classical/no_tls site.
 */
(() => {
  const CHECKING_WAIT_MS = 3000;
  const POLL_INTERVAL_MS = 250;

  try {
    if (window !== window.top) return;
    if (!window.location || !chrome?.runtime?.sendMessage) return;

    const scoring = globalThis.__checkPqcScoring;
    const detectorApi = globalThis.__checkPqcDetector;
    const bannerApi = globalThis.__checkPqcBanner;
    delete globalThis.__checkPqcScoring;
    delete globalThis.__checkPqcDetector;
    delete globalThis.__checkPqcBanner;

    const host =
      typeof window.location.hostname === "string" ? window.location.hostname : "";
    const scheme =
      typeof window.location.protocol === "string" ? window.location.protocol : "";
    const port =
      typeof window.location.port === "string" ? window.location.port : "";

    let latestState = null;
    let bannerShownThisLoad = false;
    let checkingFocusInFlight = false;

    function sendMessage(payload) {
      return new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage(payload, (reply) => {
            if (chrome.runtime.lastError) {
              resolve(null);
              return;
            }
            resolve(reply || null);
          });
        } catch {
          resolve(null);
        }
      });
    }

    const banner = bannerApi
      ? bannerApi.createBanner({
          onDismiss(scope) {
            sendMessage({
              type: "DISMISS_BANNER",
              host,
              scope,
            });
          },
        })
      : null;

    const detector =
      scoring && detectorApi
        ? detectorApi.createDetector({
            scoring,
            onFlaggedFocus() {
              void handleFlaggedFocus();
            },
          })
        : null;

    function applySettingsFromReply(reply) {
      if (!reply || !detector) return;
      if (reply.settings) {
        detector.updateOptions({
          sensitivity: reply.settings.sensitivity,
          warnOnPasswords: reply.settings.warnOnPasswords,
        });
      }
    }

    function reportPageHost() {
      return sendMessage({
        type: "PAGE_HOST",
        host,
        scheme,
        port,
      }).then((reply) => {
        if (reply) {
          latestState = reply;
          applySettingsFromReply(reply);
        }
        return reply;
      });
    }

    const initialHostPromise = reportPageHost();

    // If the document started in a prerendered tab (e.g. Google Search), re-send
    // once activated so the visible tab receives its status and badge.
    if (document.prerendering) {
      document.addEventListener(
        "prerenderingchange",
        () => {
          void reportPageHost();
        },
        { once: true }
      );
    }

    // Re-report host when restored from Back/Forward cache.
    window.addEventListener("pageshow", (event) => {
      if (event?.persisted) {
        void reportPageHost();
      }
    });

    // Allow the service worker to query host/scheme on demand (e.g. after an SPA
    // navigation or tabs.onUpdated loading flicker).
    if (chrome.runtime?.onMessage?.addListener) {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message && message.type === "QUERY_PAGE_HOST") {
          sendResponse({
            host: typeof window.location.hostname === "string" ? window.location.hostname : host,
            scheme: typeof window.location.protocol === "string" ? window.location.protocol : scheme,
            port: typeof window.location.port === "string" ? window.location.port : port,
          });
        }
      });
    }

    async function resolveCurrentStateWaitingIfChecking() {
      if (!latestState) {
        await initialHostPromise;
      }
      let state = latestState || (await sendMessage({ type: "GET_STATUS" }));
      if (state) applySettingsFromReply(state);

      const deadline = Date.now() + CHECKING_WAIT_MS;
      while (
        state &&
        (state.status === "checking" || state.verdict?.state === "checking") &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
        const refreshed = await sendMessage({ type: "GET_STATUS" });
        if (refreshed) {
          state = refreshed;
          latestState = refreshed;
          applySettingsFromReply(refreshed);
        }
      }
      return state;
    }

    async function handleFlaggedFocus() {
      if (bannerShownThisLoad || checkingFocusInFlight || !banner) return;
      checkingFocusInFlight = true;
      try {
        const state = await resolveCurrentStateWaitingIfChecking();
        if (!state || bannerShownThisLoad) return;

        const verdictState = state.verdict?.state;
        const canWarn = Boolean(state.verdict?.canWarn);
        const alreadyDismissed = Boolean(state.bannerDismissed);
        if (
          canWarn &&
          !alreadyDismissed &&
          (verdictState === "classical" || verdictState === "no_tls")
        ) {
          bannerShownThisLoad = banner.show(verdictState);
        }
      } finally {
        checkingFocusInFlight = false;
      }
    }

    if (detector) {
      detector.start();
    }
  } catch {
    // Fail closed: never break page execution.
  }
})();
