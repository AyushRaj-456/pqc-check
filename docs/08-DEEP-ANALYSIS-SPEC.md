# 08 — Deep Analysis (Developer Mode)

## 1. Purpose
Show the **actual** TLS key exchange group each request in a tab negotiated, using Chrome DevTools Protocol data exposed through `chrome.debugger`. This gives developers the per-origin, per-request truth (including third-party origins) **locally**, with no backend and no hostname leaving the device.

## 2. User flow
1. Popup → **Deep analysis** → short explainer: *"Chrome will show a 'debugging this browser' banner on this tab while analysis runs. Data stays on your device."* → **Start**.
2. If `debugger` is an optional permission, request it via `chrome.permissions.request` in response to the click. **Verify at implementation time that `debugger` may be declared optional**; if not, move it to `permissions` and record the decision in `DECISIONS.md` (the install warning will then be stronger — update onboarding/store text).
3. Attach to the **active tab only**, enable the `Network` domain, optionally offer **Reload page** to capture the initial load.
4. Live table and ranking update while the user browses/reloads; **Stop** detaches; analysis auto-stops after 10 minutes idle, on tab close, or if the user dismisses Chrome's banner (`onDetach`).

## 3. Data collected (in memory + `storage.session`, never persisted long-term)
From CDP events:
- `Network.requestWillBeSent` → `requestId`, `url` (reduce to **origin** immediately; do not retain paths/queries), resource type, initiator type (for first-party/third-party labelling).
- `Network.responseReceived` → `response.securityDetails`: `protocol` (e.g. `TLS 1.3`, `QUIC`), `keyExchangeGroup` (e.g. `X25519MLKEM768`, `X25519`, `P-256`), `cipher`, `subjectName`, `issuer`, `validTo`; plus `response.protocol` (`h2`, `h3`…), `response.fromDiskCache`, `fromServiceWorker`.
- `Network.loadingFinished` → `encodedDataLength` (bytes).
- Missing `securityDetails` ⇒ HTTP (no TLS), cached-without-handshake, data/blob URLs → classify accordingly (below).

## 4. Classification (pure function, unit-tested)
| Input | Result |
|---|---|
| `keyExchangeGroup` contains `MLKEM` (case-insensitive; includes `X25519MLKEM768`, `SecP256r1MLKEM768`, `MLKEM1024`…) | `pq` (record `hybrid` vs `pure`: hybrid if it also contains a classical component) |
| other non-empty group, protocol TLS/QUIC | `classical` |
| URL scheme `http`/`ws` | `no_tls` |
| `fromDiskCache`/memory cache without securityDetails, or `data:`/`blob:`/`chrome-extension:` | `n/a` (excluded from totals, counted separately) |
| anything else | `unknown` |
Do not hard-code the single group name; match on `MLKEM` so future groups classify correctly. Note in UI that some cached responses have no handshake data.

## 5. Aggregation
Group by **origin** (`scheme://host[:port]`). Per origin: request count, total bytes, TLS protocol(s), group(s) seen, classification (if mixed, `mixed` with counts), first/third-party flag (compare registrable domain with the tab's top-level host using a simple eTLD+1 heuristic; document its limits — a full Public Suffix List is a dev-time data file, not a runtime dependency; if bundled, record its license/source and update process).
Cap: ≤ 5000 stored request records; beyond that keep only aggregates.

## 6. UI
- **Summary strip:** "N origins · X PQ · Y classical · Z no TLS" and percentage by requests and by bytes.
- **Ranking table** (sortable): Origin · Party (1st/3rd) · Requests · Bytes · TLS · Key exchange · Status. Default sort: classical origins by bytes desc ("biggest offenders first").
- **Filters:** third-party only, classical only, search by origin.
- **Actions:** Reload page · Clear · Stop · Export ▾ (JSON / CSV / HTML).
- Empty/error states: "No requests captured yet", "Another debugger is attached to this tab (close DevTools or retry)", "Debugging was cancelled".

## 7. Export formats
**JSON**
```jsonc
{
  "tool": "Check PQC", "version": "1.0.0", "generatedAt": "ISO",
  "page": {"origin": "https://example.com", "title": null},   // title omitted by default (privacy)
  "summary": {"origins": 0, "requests": 0, "pq": 0, "classical": 0, "noTls": 0, "unknown": 0, "bytes": 0},
  "origins": [
    {"origin": "https://cdn.example.net", "party": "third", "requests": 12, "bytes": 48213,
     "tls": ["TLS 1.3"], "groups": ["X25519"], "status": "classical"}
  ],
  "notes": ["Observed from this browser; cached responses carry no handshake data."]
}
```
**CSV** columns: `origin,party,requests,bytes,tls,groups,status`. Escape per RFC 4180 and **neutralise spreadsheet formula injection** (prefix cells starting with `= + - @` with `'`).
**HTML**: a single self-contained, print-friendly page generated with escaped content (no scripts), suitable for "Save as PDF". Only origins are included, never full URLs.

## 8. Edge cases and errors
- Attach fails (`Another debugger is already attached`): show message; modern Chrome allows multiple clients, but handle the error anyway.
- `chrome.debugger.onDetach` reasons: `canceled_by_user`, `target_closed` → clean up state, update UI.
- Navigation: keep attached across same-tab navigations; label the capture by top-level origin at start, allow "Clear on navigation" toggle (default: keep).
- Service worker may be suspended: persist the capture in `storage.session` at intervals and rehydrate on wake; `chrome.debugger.onEvent` wakes the worker.
- Never attach to `chrome://` or Web Store pages (API disallows); show a friendly message.
- Only one analysis at a time (v1).

## 9. Acceptance criteria
- Starting analysis shows Chrome's banner and begins capturing; stopping removes it.
- Against a local test page that loads resources from two local HTTPS origins (one PQ-capable, one classical-only server), the table shows both with correct classification (requires Chrome's PQ default; otherwise document how to enable the flag for tests).
- Exports validate against the schema above; CSV opens in a spreadsheet without formula execution.
- No full URLs/paths/queries appear in memory snapshots, exports, or storage.
