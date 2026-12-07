/**
 * Shadow DOM non-blocking warning banner.
 * Uses static i18n strings only (never page-provided text), textContent only,
 * role="status" + aria-live="polite", Esc to dismiss, isTrusted button checks,
 * and does not steal focus from the user's active field.
 */
(() => {
  function getMsg(key) {
    if (typeof chrome !== "undefined" && chrome.i18n?.getMessage) {
      return chrome.i18n.getMessage(key) || key;
    }
    return key;
  }

  const BANNER_CSS = `
:host {
  all: initial;
  position: fixed;
  inset-block-start: 16px;
  inset-inline-end: 16px;
  z-index: 2147483647;
  max-inline-size: min(380px, calc(100vw - 32px));
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 14px;
  line-height: 1.45;
  color-scheme: light dark;
}

.card {
  box-sizing: border-box;
  background: #ffffff;
  color: #0f172a;
  border: 1px solid #d97706;
  border-inline-start-width: 5px;
  border-radius: 10px;
  padding: 14px 16px;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.18);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.card[data-variant="no_tls"] {
  border-color: #dc2626;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-inline-size: 22px;
  block-size: 22px;
  padding-inline: 5px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  background: #fef3c7;
  color: #78350f;
}

.card[data-variant="no_tls"] .badge {
  background: #fee2e2;
  color: #7f1d1d;
}

.title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: inherit;
}

.body,
.why-text {
  margin: 0;
  font-size: 13px;
  color: #334155;
}

.why-panel {
  padding: 8px 10px;
  border-radius: 6px;
  background: #f8fafc;
  border: 1px solid #cbd5e1;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-block-start: 2px;
}

button {
  appearance: none;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  min-block-size: 32px;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #0f172a;
  cursor: pointer;
}

button:hover {
  background: #e2e8f0;
}

button:focus-visible {
  outline: 2px solid #0f766e;
  outline-offset: 2px;
}

button.primary {
  background: #0f172a;
  color: #ffffff;
  border-color: #0f172a;
}

button.primary:hover {
  background: #1e293b;
}

@media (prefers-color-scheme: dark) {
  .card {
    background: #0f172a;
    color: #f8fafc;
    border-color: #f59e0b;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
  }
  .card[data-variant="no_tls"] {
    border-color: #ef4444;
  }
  .badge {
    background: #78350f;
    color: #fef3c7;
  }
  .card[data-variant="no_tls"] .badge {
    background: #7f1d1d;
    color: #fee2e2;
  }
  .body,
  .why-text {
    color: #cbd5e1;
  }
  .why-panel {
    background: #1e293b;
    border-color: #334155;
  }
  button {
    background: #1e293b;
    color: #f8fafc;
    border-color: #475569;
  }
  button:hover {
    background: #334155;
  }
  button.primary {
    background: #f8fafc;
    color: #0f172a;
    border-color: #f8fafc;
  }
  button.primary:hover {
    background: #e2e8f0;
  }
}

@media (prefers-reduced-motion: reduce) {
  * {
    transition: none !important;
    animation: none !important;
  }
}
`;

  function createBanner({ onDismiss } = {}) {
    let hostEl = null;
    let escBound = false;

    function remove() {
      if (escBound) {
        document.removeEventListener("keydown", onEscKey, true);
        escBound = false;
      }
      if (hostEl && hostEl.parentNode) {
        hostEl.parentNode.removeChild(hostEl);
      }
      hostEl = null;
    }

    function dismiss(scope) {
      remove();
      if (typeof onDismiss === "function") {
        onDismiss(scope);
      }
    }

    function onEscKey(event) {
      if (event.isTrusted && event.key === "Escape") {
        dismiss("page");
      }
    }

    function show(variant) {
      if (hostEl || !document.documentElement) return false;
      const isNoTls = variant === "no_tls";

      hostEl = document.createElement("div");
      hostEl.setAttribute("data-check-pqc-banner", "1");
      const shadow = hostEl.attachShadow({ mode: "closed" });

      const style = document.createElement("style");
      style.textContent = BANNER_CSS;

      const card = document.createElement("div");
      card.className = "card";
      card.setAttribute("role", "status");
      card.setAttribute("aria-live", "polite");
      card.setAttribute("data-variant", isNoTls ? "no_tls" : "classical");

      const titleRow = document.createElement("div");
      titleRow.className = "title-row";

      const badge = document.createElement("span");
      badge.className = "badge";
      badge.setAttribute("aria-hidden", "true");
      badge.textContent = isNoTls ? "×" : "!";

      const title = document.createElement("p");
      title.className = "title";
      title.textContent = getMsg(
        isNoTls ? "banner_no_tls_title" : "banner_classical_title"
      );

      titleRow.append(badge, title);

      const body = document.createElement("p");
      body.className = "body";
      body.textContent = getMsg(
        isNoTls ? "banner_no_tls_body" : "banner_classical_body"
      );

      const whyPanel = document.createElement("div");
      whyPanel.className = "why-panel";
      whyPanel.hidden = true;

      const whyText = document.createElement("p");
      whyText.className = "why-text";
      whyText.textContent = getMsg("banner_why_body");
      whyPanel.appendChild(whyText);

      const actions = document.createElement("div");
      actions.className = "actions";

      const dismissBtn = document.createElement("button");
      dismissBtn.type = "button";
      dismissBtn.className = "primary";
      dismissBtn.textContent = getMsg("banner_btn_dismiss");
      dismissBtn.addEventListener("click", (event) => {
        if (!event.isTrusted) return;
        dismiss("page");
      });

      const muteBtn = document.createElement("button");
      muteBtn.type = "button";
      muteBtn.textContent = getMsg("banner_btn_mute_site");
      muteBtn.addEventListener("click", (event) => {
        if (!event.isTrusted) return;
        dismiss("site");
      });

      const whyBtn = document.createElement("button");
      whyBtn.type = "button";
      whyBtn.setAttribute("aria-expanded", "false");
      whyBtn.textContent = getMsg("banner_btn_why");
      whyBtn.addEventListener("click", (event) => {
        if (!event.isTrusted) return;
        const expanded = whyPanel.hidden;
        whyPanel.hidden = !expanded;
        whyBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
      });

      actions.append(dismissBtn, muteBtn, whyBtn);
      card.append(titleRow, body, whyPanel, actions);
      shadow.append(style, card);
      document.documentElement.appendChild(hostEl);

      document.addEventListener("keydown", onEscKey, true);
      escBound = true;
      return true;
    }

    return { show, remove };
  }

  if (typeof globalThis !== "undefined") {
    globalThis.__checkPqcBanner = Object.freeze({ createBanner });
  }
})();
