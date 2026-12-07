# 05 — Sensitive Field Detection

## 1. Goal
Decide, **without reading anything the user types**, whether a form field is likely to collect **long-lived sensitive data**, so the extension can warn *just before* the user enters it on a site without PQ key exchange.

"Long-lived" = still sensitive in 10+ years and not realistically rotatable: government identity numbers, financial account/card details, health/insurance identifiers, and identity/KYC document uploads. Passwords are **excluded by default** (rotatable) and opt-in via `warnOnPasswords`.

## 2. Hard privacy rules (enforced by tests and `scripts/check-privacy.mjs`)
- Never read `.value`, `.files`, `.valueAsNumber`, `FormData`, `selectionStart/End`, clipboard, or key events' content.
- Do not attach `input`/`keydown`/`keyup`/`paste` listeners to fields. Use only `focusin` (target identity, not content) and `MutationObserver` for structure.
- Never transmit or persist field names/labels/descriptors anywhere. They exist only in memory during scoring.
- The banner never echoes page-provided strings (build it from extension i18n strings only).

## 3. Pipeline
1. `detector.js` collects candidate elements: `input` (types: text, tel, number, search excluded, email excluded, password only if enabled, file), `textarea`, `select`.
2. For each candidate, build a **descriptor** from attributes and nearby label text only:
```js
{
  tag: "input", type: "text",
  name, id, autocomplete, placeholder, ariaLabel, title, inputmode,
  maxlength, pattern, accept,          // pattern/accept are *attribute strings*, not user input
  labelText,                           // <label for>, wrapping <label>, aria-labelledby targets (textContent, truncated to 120 chars)
  hintText,                            // aria-describedby targets (truncated to 120)
  groupText                            // nearest fieldset legend / heading text (truncated to 120)
}
```
3. `core/scoring.js` (pure) tokenizes strings (split on non-alphanumerics, camelCase, digits↔letters), lowercases, and scores per category.
4. A field is **flagged** for category *C* if `score(C) ≥ threshold(sensitivity)`.
5. Flagged fields are remembered in a `WeakSet`; on first `focusin` of any flagged field (per page load) the content script requests status and may show the banner.
6. A debounced `MutationObserver` (≥ 250 ms) rescans added subtrees (SPAs, modals, multi-step forms). Skip invisible elements (`hidden`, `disabled`, `display:none`, zero-size, `aria-hidden` ancestors) and obvious honeypots (positioned far off-screen).

## 4. Categories
| Category | Meaning | Default on |
|---|---|---|
| `gov_id` | National/tax/ID numbers, passport, licence, voter ID | yes |
| `financial` | Card, bank account, routing/IFSC, UPI, IBAN | yes |
| `health` | Patient/medical/insurance identifiers, diagnoses | yes |
| `id_document_upload` | File inputs that collect ID/KYC/proof documents | yes |
| `credential` | Password fields | **no** (`warnOnPasswords`) |

## 5. Signals and weights (starting point; tune with fixtures)
Strings are matched against **token sets/phrases** in the fields below. Weight applies once per signal source per category (take the max across sources, then add a small bonus for corroborating sources).

**Strong structured signals (autocomplete tokens)**
- `cc-number`, `cc-csc`, `cc-exp`, `cc-exp-month`, `cc-exp-year`, `cc-name`(low=2), `cc-type`(low=2) → `financial` +10 (cc-number/cc-csc), +6 (exp), +2 (name/type).
- `new-password`/`current-password` → `credential` +10.

**Phrase/token dictionaries** (`name`, `id`, `placeholder`, `ariaLabel`, `labelText`, `title`, `hintText`, `groupText`). Weights: field-identity attributes (`name`,`id`,`autocomplete`) ×1.0 · label/aria/placeholder ×1.0 · hint/group ×0.5.

| Category | Examples (non-exhaustive; keep in a data module, easy to extend) | Weight |
|---|---|---|
| `gov_id` (India) | aadhaar, aadhar, uidai, "uid number", "pan number", "permanent account number", "voter id", epic, "driving licence/license", "ration card", abha | 8 |
| `gov_id` (global) | ssn, "social security", "national id", "tax id", tin, nino, "national insurance", "passport number", "identity card number", nric, curp, cpf, sin | 8 |
| `gov_id` (weak) | "id number", "date of birth"/dob/birthdate (only counts if another `gov_id`/`financial` token co-occurs in the same form) | 2 |
| `financial` | "card number", "credit card", "debit card", cvv, cvc, cvn, "security code", "account number", "bank account", ifsc, "routing number", "sort code", iban, swift, "upi id", vpa, "net banking" | 8 (cvv/cvc 10) |
| `health` | "patient id", "medical record", mrn, diagnosis, prescription, "health id", "insurance policy", "policy number", "member id", symptoms, "medical history" | 7 |
| `id_document_upload` | `type=file` AND (accept contains pdf/image OR no accept) AND label/name/group matches: "id proof", "address proof", kyc, "upload aadhaar/pan/passport/licence", "identity document", "photo id", "proof of identity", marksheet?(no — excluded) | 8 |

**Format hints (attribute-only):** `maxlength=12` with `inputmode=numeric` and a `gov_id`-ish token +2; `maxlength` 15–19 with numeric and card tokens +2; `pattern` attribute containing `[A-Z]{5}[0-9]{4}[A-Z]` (PAN) +6. These read the *attribute*, never user input.

**Negative signals (subtract):** type `search`/`email`/`url`; tokens `search`, `coupon`, `promo`, `newsletter`, `captcha`, `otp` (one-time codes are short-lived — exclude), `zip`/`postal`/`pin code` (not sensitive here), `username`, `first/last name`: −6 each (min total 0). `type=hidden`: ignore entirely.

## 6. Thresholds by sensitivity setting
| Setting | Threshold | Intent |
|---|---|---|
| `strict` | 5 | Warn on weaker evidence; more false positives |
| `balanced` (default) | 8 | Warn only on a clear match |
| `relaxed` | 10 | Only very clear (autocomplete-token or phrase + corroboration) |
(Adjust numbers if fixtures show better separation; record changes in `DECISIONS.md`.)

## 7. When to show the banner
All must hold:
1. `settings.enabled && settings.warnSensitive`.
2. Host not in `ignoredHosts` or `mutedWarningHosts`.
3. Status is `classical` or `no_tls`. **Never** for `pq_hybrid`, and **never** for unknown/unreachable/error/blocked/checking (we do not guess; optionally show the neutral "couldn't verify" variant — default off).
4. A flagged field received `focusin` and no banner has been shown on this page load.
5. If status is still `checking`, wait up to 3 s for it to resolve, then decide; if still unresolved, show nothing.
The banner is **non-blocking**: it never prevents typing or submitting in v1.

## 8. Banner behaviour
Shadow DOM host appended to `document.documentElement`, positioned fixed (top-right on LTR; mirrored on RTL), `z-index: 2147483647`, `all: initial` inside the shadow root to resist page CSS. Keyboard accessible (Esc dismisses; focus is **not** stolen from the field; `role="status"`/`aria-live="polite"`). Buttons: **Dismiss** (this page), **Don't warn on this site** (persist), **Learn more** (opens the popup-equivalent explainer page in a new tab). Respect `prefers-reduced-motion`. Copy in doc 06.

## 9. Fixtures and tests (required)
Create `extension/tests/fixtures/descriptors.json` with ≥ 80 labelled descriptors:
- **Positives** (≥ 40): Aadhaar/PAN/card/CVV/IFSC/UPI/SSN/passport/health/insurance fields in varied naming styles (`aadhaar_no`, `AadhaarNumber`, `data-testid` ignored, labels like "Enter your 12-digit Aadhaar"), autocomplete tokens, ID upload inputs.
- **Negatives** (≥ 40): search boxes, newsletter email, coupon codes, OTP, username, postal code, "order id", "ticket number", comment textarea, "card title" (Trello-style), "business card", "ID" attribute noise like `id="user-id-search"`.
- Metrics gate: with `balanced`, precision ≥ 0.95 and recall ≥ 0.85 on the fixtures; test fails if not met.
- Unit tests for tokenization, negatives, thresholds, and the "weak signals need corroboration" rule.
- A static check (`scripts/check-privacy.mjs`) fails the build if `extension/src/content/**` contains forbidden patterns (doc 07 §4).

## 10. Known limitations (document in README/popup help)
- Top frame only: fields inside cross-origin iframes (for example hosted payment fields) are not inspected in v1.
- Non-English labels are not matched beyond the included dictionaries (i18n of dictionaries is backlog).
- Fields with no meaningful attributes or labels cannot be detected.
