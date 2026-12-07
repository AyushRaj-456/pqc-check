# 06 — UX, Copy, and Accessibility

## 1. Principles
1. **Calm, specific, non-alarmist.** Explain the risk once, clearly; never use fear language.
2. **Say exactly what was checked.** "Site supports…", never "this site is safe/secure".
3. **Never guess.** If we couldn't check, say so neutrally and do not warn.
4. **Colour is never the only signal:** every state also has distinct text and icon shape.
5. **Fast and offline-tolerant:** the popup renders from stored state instantly.
6. Reading level ≈ grade 8; plain words first, jargon in an expandable "Details".

## 2. States (badge + popup verdict)
| State | Badge | Popup title | Popup body (short) |
|---|---|---|---|
| `pq_hybrid` | green "PQ" | This site supports post-quantum key exchange | Recorded traffic to this site is protected against future quantum decryption of the key exchange (when your browser also supports it). |
| `classical` | amber "!" | No post-quantum key exchange yet | This site uses classical key exchange only. That's normal today, but anything you send could be recorded now and decrypted by a future quantum computer. Avoid entering long-term sensitive data (ID numbers, financial or health details) here if you can. |
| `no_tls` | red "×" | This page isn't encrypted | This page loads over plain HTTP, so anything you send can be read by others on the network. Don't enter sensitive information. |
| `checking` | grey "…" | Checking this site… | — |
| `unreachable`/`error`/`blocked`/`unknown` | grey "?" | Couldn't check this site | We couldn't complete the check. This doesn't mean the site is unsafe. [Try again] |
| `off` (disabled/ignored/ineligible page) | grey (no text) | Check PQC is off here | Reason: disabled / site ignored / not a web page. |

### "What this does and doesn't mean" (collapsible, always available)
- **Means:** the site's server accepted a connection offering only the hybrid post-quantum group X25519MLKEM768, as observed by our scanner just now.
- **Doesn't mean:** the site is trustworthy, that your data is stored safely, that the site's certificate is post-quantum (certificates are still classical everywhere today), or that your own connection used it (that also needs an up-to-date browser — see Browser check).

## 3. Popup layout (top → bottom, ~360 px wide)
1. **Header:** state icon + title (h1) + hostname (text, monospace, truncated with title attr).
2. **Body text** from the table above.
3. **Primary actions** (state-dependent): `Rescan` (all) · `Don't warn on this site` / `Turn on here` · `Settings`.
4. **Browser check row:** "Your browser: Chrome NNN — ready for PQ key exchange" / "may be out of date — update Chrome" / "can't tell" (non-Chrome).
5. **Details (collapsed):** TLS version, key exchange group, certificate type (labelled "classical — expected today"), last checked (relative time), source (scanner/cache).
6. **For site owners** (shown for `classical` only; collapsed): fix guide tabs (nginx, Apache, Caddy/Go, CDN note) loaded from `data/fix-guides.json`, each with a **Copy** button and a "verify against your server's docs" note.
7. **This week** (shown when ≥ 5 loads): "72% of your page loads this week were on sites supporting PQ key exchange" + tiny bar (with text alternative).
8. **Developer:** `Deep analysis` button (explains the debugging banner Chrome will show).
9. **Footer:** Privacy · Help · version.

## 4. Warning banner
- Title: **Long-term sensitive data ahead**
- Body: *This site doesn't support post-quantum key exchange yet. Information you enter here could be recorded now and read later by a future quantum computer. If this is an ID number, card, health, or identity-document detail, consider whether you need to share it here.*
- No-TLS variant title: **This page isn't encrypted**; body: *Anything you enter here can be read by others on the network.*
- Buttons: **Dismiss** · **Don't warn on this site** · **Why am I seeing this?** (opens explainer page).
- Appears at most once per page load; non-modal; does not move focus.

## 5. Onboarding (first run, 3 steps, single page)
1. **What Check PQC does:** shows whether sites support post-quantum key exchange and warns before long-term sensitive data is entered on sites that don't. *It doesn't add encryption or block anything.*
2. **What it sees and sends:** only the site name (hostname) is sent for a lookup; nothing you type is ever read or sent; no tracking. Explain why "read and change data on all sites" appears (content script) in one sentence.
3. **Quick settings:** warnings on/off, sensitivity (balanced default), include password fields (off). Button: **Start**.

## 6. Options page
Sections: General (enable, badge), Warnings (enable, sensitivity, passwords), Sites (ignore list with add/remove, muted-warning list), Data (clear cache, clear counters, "what's stored" summary), About (version, links, privacy). All changes apply immediately (`SETTINGS_CHANGED`).

## 7. Deep analysis UI (doc 08)
A separate popup view/tab: status strip, live table, ranking, Export buttons, Stop. Clear text that Chrome shows a "debugging" banner while active.

## 8. Accessibility checklist (all pages)
- Semantic HTML, one `h1`, landmark regions, labelled controls, visible focus rings, tab order = visual order.
- Contrast ≥ 4.5:1 for text, ≥ 3:1 for UI components, in light and dark (`prefers-color-scheme`).
- State conveyed by text + icon shape + colour. Badge text values: `PQ`, `!`, `×`, `…`, `?`.
- Banner: `role="status"`, `aria-live="polite"`, Esc to dismiss, buttons ≥ 32 px target, respects `prefers-reduced-motion`.
- Screen reader strings for the weekly bar and icons.
- Works at 200% zoom; no horizontal scroll in popup.

## 9. Internationalisation
All user-visible strings in `_locales/en/messages.json` using `chrome.i18n.getMessage` (key naming: `verdict_pq_title`, `verdict_pq_body`, `banner_title`, …). No string concatenation that assumes English word order; use placeholders. RTL-safe layout (logical CSS properties).

## 10. Visual design
Clean, neutral, trustworthy. System font stack; 8-px spacing scale; two accent colours at most plus the four status colours (green/amber/red/grey) defined as CSS variables with AA-safe dark-mode variants. No gratuitous animation. Icons: simple shield-less shapes (avoid shield imagery that implies protection) — e.g. a ring with a state glyph inside.
