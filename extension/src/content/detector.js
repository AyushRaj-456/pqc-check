/**
 * Attribute-and-label-only sensitive field detector.
 * Inspects element attributes and label/heading text only — never reads
 * user input values, files, or keystrokes, and uses only focusin + MutationObserver.
 */
(() => {
  const MAX_TEXT_LEN = 120;
  const DEBOUNCE_MS = 280;
  const QUIET_STOP_MS = 30_000;

  const SKIP_INPUT_TYPES = new Set([
    "hidden",
    "search",
    "email",
    "url",
    "submit",
    "button",
    "reset",
    "checkbox",
    "radio",
    "range",
    "color",
    "image",
    "date",
    "time",
    "datetime-local",
    "month",
    "week",
  ]);

  const CONTROL_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);

  function truncateCleanText(str) {
    if (typeof str !== "string") return "";
    const collapsed = str.replace(/\s+/g, " ").trim();
    return collapsed.length > MAX_TEXT_LEN
      ? collapsed.slice(0, MAX_TEXT_LEN)
      : collapsed;
  }

  function extractLabelTextOnly(node) {
    if (!node) return "";
    const parts = [];
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
      acceptNode(textNode) {
        const parent = textNode.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (
          CONTROL_TAGS.has(parent.tagName) ||
          parent.tagName === "SCRIPT" ||
          parent.tagName === "STYLE"
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let cur = walker.nextNode();
    let totalLen = 0;
    while (cur && totalLen < MAX_TEXT_LEN + 32) {
      const txt = cur.nodeValue;
      if (txt) {
        parts.push(txt);
        totalLen += txt.length;
      }
      cur = walker.nextNode();
    }
    return truncateCleanText(parts.join(" "));
  }

  function resolveIdRefsText(attrValue) {
    if (typeof attrValue !== "string" || !attrValue.trim()) return "";
    const ids = attrValue.trim().split(/\s+/).slice(0, 5);
    const texts = [];
    for (const id of ids) {
      const target = document.getElementById(id);
      if (target) {
        const t = extractLabelTextOnly(target);
        if (t) texts.push(t);
      }
    }
    return truncateCleanText(texts.join(" "));
  }

  function resolveLabelText(el) {
    const pieces = [];
    const id = el.getAttribute("id");
    if (id && typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      const explicitLabels = document.querySelectorAll(`label[for="${CSS.escape(id)}"]`);
      for (const lbl of explicitLabels) {
        const t = extractLabelTextOnly(lbl);
        if (t) pieces.push(t);
      }
    }
    const wrapping = el.closest("label");
    if (wrapping) {
      const t = extractLabelTextOnly(wrapping);
      if (t) pieces.push(t);
    }
    const labelledBy = resolveIdRefsText(el.getAttribute("aria-labelledby"));
    if (labelledBy) pieces.push(labelledBy);

    return truncateCleanText(pieces.join(" "));
  }

  function resolveGroupText(el) {
    const fieldset = el.closest("fieldset");
    if (fieldset) {
      const legend = fieldset.querySelector("legend");
      if (legend) {
        const t = extractLabelTextOnly(legend);
        if (t) return t;
      }
    }
    const container = el.closest("form, section, [role='dialog'], main") || el.parentElement;
    if (container) {
      const heading = container.querySelector("h1, h2, h3, h4, h5, h6");
      if (heading) {
        const t = extractLabelTextOnly(heading);
        if (t) return t;
      }
    }
    return "";
  }

  function getFieldType(el) {
    if (el.tagName !== "INPUT") return el.tagName.toLowerCase();
    const raw = el.getAttribute("type");
    return raw ? raw.toLowerCase().trim() : "text";
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden || el.disabled || el.readOnly) return false;
    if (el.hasAttribute("hidden") || el.hasAttribute("disabled")) return false;
    if (el.closest('[aria-hidden="true"]')) return false;

    const type = getFieldType(el);
    if (el.tagName === "INPUT" && SKIP_INPUT_TYPES.has(type)) return false;

    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return false;
    if (rect.right < -2000 || rect.bottom < -2000 || rect.left > 20000) {
      return false;
    }
    return true;
  }

  function buildDescriptor(el) {
    return {
      tag: el.tagName.toLowerCase(),
      type: getFieldType(el),
      name: el.getAttribute("name") || "",
      id: el.getAttribute("id") || "",
      autocomplete: el.getAttribute("autocomplete") || "",
      placeholder: truncateCleanText(el.getAttribute("placeholder") || ""),
      ariaLabel: truncateCleanText(el.getAttribute("aria-label") || ""),
      title: truncateCleanText(el.getAttribute("title") || ""),
      inputmode: el.getAttribute("inputmode") || "",
      maxlength: el.getAttribute("maxlength") || "",
      pattern: el.getAttribute("pattern") || "",
      accept: el.getAttribute("accept") || "",
      labelText: resolveLabelText(el),
      hintText: resolveIdRefsText(el.getAttribute("aria-describedby")),
      groupText: resolveGroupText(el),
    };
  }

  function createDetector({ scoring, onFlaggedFocus, initialOptions = {} }) {
    let options = {
      sensitivity: initialOptions.sensitivity || "balanced",
      warnOnPasswords: Boolean(initialOptions.warnOnPasswords),
    };
    const flaggedFields = new WeakSet();
    let observer = null;
    let debounceTimer = null;
    let quietTimer = null;
    let foundFormOrField = false;
    let stopped = false;

    function scanRoot(root) {
      if (stopped || !root || typeof root.querySelectorAll !== "function") return;
      const elements = root.querySelectorAll("input, textarea, select");
      if (elements.length > 0) {
        foundFormOrField = true;
      }

      const candidates = [];
      for (const el of elements) {
        if (!isElementVisible(el)) continue;
        const descriptor = buildDescriptor(el);
        const firstPass = scoring.scoreDescriptor(descriptor, options);
        candidates.push({ el, descriptor, firstPass });
      }

      // Check per-form corroboration for weak signals (e.g. DOB in a gov_id/financial form).
      const formSignals = new WeakMap();
      let docHasGovOrFin = false;
      for (const item of candidates) {
        const strong =
          item.firstPass.scores.gov_id >= 4 || item.firstPass.scores.financial >= 4;
        if (!strong) continue;
        const form = item.el.closest("form");
        if (form) {
          formSignals.set(form, true);
        } else {
          docHasGovOrFin = true;
        }
      }

      for (const item of candidates) {
        const form = item.el.closest("form");
        const hasCorroboration = form ? Boolean(formSignals.get(form)) : docHasGovOrFin;
        let finalRes = item.firstPass;
        if (hasCorroboration && !item.firstPass.flagged) {
          item.descriptor.formHasGovOrFinSignal = true;
          finalRes = scoring.scoreDescriptor(item.descriptor, options);
        }
        if (finalRes.flagged) {
          flaggedFields.add(item.el);
        }
      }
    }

    function resetQuietTimer() {
      if (quietTimer) clearTimeout(quietTimer);
      if (foundFormOrField || stopped) return;
      quietTimer = setTimeout(() => {
        if (!foundFormOrField && observer) {
          observer.disconnect();
        }
      }, QUIET_STOP_MS);
    }

    function scheduleRescan() {
      if (stopped) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (!stopped && document.documentElement) {
          scanRoot(document);
          resetQuietTimer();
        }
      }, DEBOUNCE_MS);
    }

    function onFocusIn(event) {
      if (stopped) return;
      const target = event.target;
      if (!target || typeof target !== "object") return;
      if (!flaggedFields.has(target)) return;
      if (typeof onFlaggedFocus === "function") {
        onFlaggedFocus(target);
      }
    }

    function start() {
      if (stopped) return;
      if (document.forms && document.forms.length > 0) {
        foundFormOrField = true;
      }
      scanRoot(document);
      document.addEventListener("focusin", onFocusIn, true);

      if (typeof MutationObserver === "function" && document.documentElement) {
        observer = new MutationObserver((mutations) => {
          for (const m of mutations) {
            if (m.type === "childList" && m.addedNodes.length > 0) {
              scheduleRescan();
              return;
            }
          }
        });
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
        });
        resetQuietTimer();
      }
    }

    function updateOptions(nextOptions = {}) {
      const nextSensitivity = nextOptions.sensitivity || options.sensitivity;
      const nextWarnPw =
        typeof nextOptions.warnOnPasswords === "boolean"
          ? nextOptions.warnOnPasswords
          : options.warnOnPasswords;
      if (
        nextSensitivity === options.sensitivity &&
        nextWarnPw === options.warnOnPasswords
      ) {
        return;
      }
      options = {
        sensitivity: nextSensitivity,
        warnOnPasswords: nextWarnPw,
      };
      if (!stopped) {
        scanRoot(document);
      }
    }

    function stop() {
      stopped = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (quietTimer) clearTimeout(quietTimer);
      if (observer) observer.disconnect();
      document.removeEventListener("focusin", onFocusIn, true);
    }

    return { start, stop, updateOptions, rescan: () => scanRoot(document) };
  }

  if (typeof globalThis !== "undefined") {
    globalThis.__checkPqcDetector = Object.freeze({ createDetector });
  }
})();
