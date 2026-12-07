/**
 * Pure sensitive-field scoring engine and extensible dictionaries.
 * Implements docs/05-SENSITIVE-FORM-DETECTION.md without reading any user input.
 *
 * Loaded both as a classic content script (in Chrome's isolated world) and
 * re-exported by core/scoring.js for ESM unit tests.
 */
(() => {
  const THRESHOLDS = Object.freeze({
    strict: 5,
    balanced: 8,
    relaxed: 10,
  });

  const DICTIONARIES = Object.freeze({
    autocomplete: Object.freeze({
      financial: Object.freeze({
        "cc-number": 10,
        "cc-csc": 10,
        "cc-exp": 6,
        "cc-exp-month": 6,
        "cc-exp-year": 6,
        "cc-name": 2,
        "cc-type": 2,
      }),
      credential: Object.freeze({
        "new-password": 10,
        "current-password": 10,
      }),
    }),

    gov_id: Object.freeze([
      // India-specific
      { phrase: "aadhaar", weight: 8 },
      { phrase: "aadhar", weight: 8 },
      { phrase: "uidai", weight: 8 },
      { phrase: "uid number", weight: 8 },
      { phrase: "uid no", weight: 8 },
      { phrase: "pan number", weight: 8 },
      { phrase: "pan no", weight: 8 },
      { phrase: "pan card", weight: 8 },
      { phrase: "permanent account number", weight: 8 },
      { phrase: "voter id", weight: 8 },
      { phrase: "epic number", weight: 8 },
      { phrase: "epic no", weight: 8 },
      { phrase: "epic", weight: 8 },
      { phrase: "driving licence", weight: 8 },
      { phrase: "driving license", weight: 8 },
      { phrase: "driver license", weight: 8 },
      { phrase: "driver licence", weight: 8 },
      { phrase: "dl number", weight: 8 },
      { phrase: "ration card", weight: 8 },
      { phrase: "abha", weight: 8 },
      // Global
      { phrase: "ssn", weight: 8 },
      { phrase: "social security", weight: 8 },
      { phrase: "national id", weight: 8 },
      { phrase: "tax id", weight: 8 },
      { phrase: "taxpayer id", weight: 8 },
      { phrase: "tin", weight: 8 },
      { phrase: "itin", weight: 8 },
      { phrase: "ein", weight: 8 },
      { phrase: "nino", weight: 8 },
      { phrase: "national insurance", weight: 8 },
      { phrase: "passport number", weight: 8 },
      { phrase: "passport no", weight: 8 },
      { phrase: "identity card number", weight: 8 },
      { phrase: "id card number", weight: 8 },
      { phrase: "nric", weight: 8 },
      { phrase: "curp", weight: 8 },
      { phrase: "cpf", weight: 8 },
      { phrase: "sin number", weight: 8 },
      { phrase: "government id", weight: 8 },
      { phrase: "gov id", weight: 8 },
    ]),

    // Weak gov_id signals: only count (+2) if corroborated by another gov_id/financial signal.
    gov_id_weak: Object.freeze([
      { phrase: "id number", weight: 2 },
      { phrase: "date of birth", weight: 2 },
      { phrase: "dob", weight: 2 },
      { phrase: "birthdate", weight: 2 },
    ]),

    financial: Object.freeze([
      { phrase: "cvv", weight: 10 },
      { phrase: "cvc", weight: 10 },
      { phrase: "cvn", weight: 10 },
      { phrase: "security code", weight: 10 },
      { phrase: "card number", weight: 8 },
      { phrase: "card no", weight: 8 },
      { phrase: "credit card", weight: 8 },
      { phrase: "debit card", weight: 8 },
      { phrase: "cardholder", weight: 8 },
      { phrase: "account number", weight: 8 },
      { phrase: "account no", weight: 8 },
      { phrase: "bank account", weight: 8 },
      { phrase: "ifsc", weight: 8 },
      { phrase: "routing number", weight: 8 },
      { phrase: "sort code", weight: 8 },
      { phrase: "iban", weight: 8 },
      { phrase: "swift code", weight: 8 },
      { phrase: "swift", weight: 8 },
      { phrase: "upi id", weight: 8 },
      { phrase: "upi", weight: 8 },
      { phrase: "vpa", weight: 8 },
      { phrase: "net banking", weight: 8 },
      { phrase: "netbanking", weight: 8 },
      { phrase: "expiry date", weight: 6 },
      { phrase: "expiration date", weight: 6 },
    ]),

    health: Object.freeze([
      { phrase: "patient id", weight: 8 },
      { phrase: "medical record", weight: 8 },
      { phrase: "mrn", weight: 8 },
      { phrase: "diagnosis", weight: 8 },
      { phrase: "prescription", weight: 8 },
      { phrase: "health id", weight: 8 },
      { phrase: "insurance policy", weight: 8 },
      { phrase: "policy number", weight: 8 },
      { phrase: "policy no", weight: 8 },
      { phrase: "member id", weight: 8 },
      { phrase: "symptoms", weight: 8 },
      { phrase: "medical history", weight: 8 },
      { phrase: "health insurance", weight: 8 },
      { phrase: "claim number", weight: 8 },
      { phrase: "blood group", weight: 6 },
    ]),

    id_document_upload: Object.freeze([
      { phrase: "id proof", weight: 8 },
      { phrase: "address proof", weight: 8 },
      { phrase: "kyc", weight: 8 },
      { phrase: "identity document", weight: 8 },
      { phrase: "photo id", weight: 8 },
      { phrase: "proof of identity", weight: 8 },
      { phrase: "upload aadhaar", weight: 8 },
      { phrase: "upload aadhar", weight: 8 },
      { phrase: "upload pan", weight: 8 },
      { phrase: "upload passport", weight: 8 },
      { phrase: "upload licence", weight: 8 },
      { phrase: "upload license", weight: 8 },
      { phrase: "aadhaar card", weight: 8 },
      { phrase: "aadhar card", weight: 8 },
      { phrase: "pan card", weight: 8 },
      { phrase: "passport copy", weight: 8 },
      { phrase: "driving licence", weight: 8 },
      { phrase: "driving license", weight: 8 },
      { phrase: "voter id", weight: 8 },
    ]),

    negatives: Object.freeze([
      "search",
      "coupon",
      "promo",
      "newsletter",
      "captcha",
      "otp",
      "one time password",
      "verification code",
      "zip",
      "postal",
      "pin code",
      "pincode",
      "username",
      "first name",
      "last name",
      "order id",
      "order number",
      "order no",
      "ticket number",
      "ticket id",
      "tracking id",
      "tracking number",
      "business card",
      "card title",
      "gift card",
      "marksheet",
      "resume",
      "avatar",
      "profile photo",
      "comment",
    ]),
  });

  const IGNORED_INPUT_TYPES = new Set([
    "hidden",
    "submit",
    "button",
    "reset",
    "checkbox",
    "radio",
    "range",
    "color",
    "image",
  ]);

  const NEGATIVE_INPUT_TYPES = new Set(["search", "email", "url"]);

  function tokenize(str) {
    if (typeof str !== "string" || !str) return [];
    const spaced = str
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .replace(/([a-zA-Z])(\d)/g, "$1 $2")
      .replace(/(\d)([a-zA-Z])/g, "$1 $2")
      .toLowerCase();
    return spaced.split(/[^a-z0-9]+/).filter(Boolean);
  }

  function makeMatcher(str) {
    const tokens = tokenize(str);
    return {
      tokens,
      tokenSet: new Set(tokens),
      joined: tokens.length ? ` ${tokens.join(" ")} ` : "",
    };
  }

  function matchPhrase(matcher, phrase) {
    if (!matcher.joined) return false;
    if (phrase.includes(" ")) {
      return matcher.joined.includes(` ${phrase} `);
    }
    return matcher.tokenSet.has(phrase);
  }

  function maxDictionaryWeight(matcher, entries) {
    let best = 0;
    for (const entry of entries) {
      if (matchPhrase(matcher, entry.phrase)) {
        if (entry.weight > best) best = entry.weight;
      }
    }
    return best;
  }

  function acceptAllowsIdDocument(accept) {
    if (typeof accept !== "string" || !accept.trim()) return true;
    const lower = accept.toLowerCase();
    return (
      lower.includes("pdf") ||
      lower.includes("image") ||
      lower.includes("jpg") ||
      lower.includes("jpeg") ||
      lower.includes("png") ||
      lower.includes("*/*")
    );
  }

  function scoreCategoryFromBuckets(buckets, entries) {
    const bucketWeights = [];
    for (const bucket of buckets) {
      const raw = maxDictionaryWeight(bucket.matcher, entries);
      if (raw > 0) {
        bucketWeights.push(raw * bucket.multiplier);
      }
    }
    if (bucketWeights.length === 0) return 0;
    const base = Math.max(...bucketWeights);
    const bonus = bucketWeights.length >= 2 ? 2 : 0;
    return base + bonus;
  }

  /**
   * Scores a field descriptor and determines whether it is flagged at the given sensitivity.
   * Descriptor fields are strictly attribute/label metadata (never user values).
   */
  function scoreDescriptor(descriptor, options = {}) {
    const sensitivity = THRESHOLDS[options.sensitivity] ? options.sensitivity : "balanced";
    const threshold = THRESHOLDS[sensitivity];
    const warnOnPasswords = Boolean(options.warnOnPasswords);

    const emptyResult = {
      flagged: false,
      category: null,
      score: 0,
      threshold,
      scores: {
        gov_id: 0,
        financial: 0,
        health: 0,
        id_document_upload: 0,
        credential: 0,
      },
    };

    if (!descriptor || typeof descriptor !== "object") {
      return emptyResult;
    }

    const type = typeof descriptor.type === "string" ? descriptor.type.toLowerCase().trim() : "text";
    const tag = typeof descriptor.tag === "string" ? descriptor.tag.toLowerCase().trim() : "input";

    if (tag === "input" && IGNORED_INPUT_TYPES.has(type)) {
      return emptyResult;
    }

    const identityStr = [descriptor.name, descriptor.id, descriptor.autocomplete]
      .filter((s) => typeof s === "string" && s.trim())
      .join(" ");
    const labelStr = [
      descriptor.labelText,
      descriptor.ariaLabel,
      descriptor.placeholder,
      descriptor.title,
    ]
      .filter((s) => typeof s === "string" && s.trim())
      .join(" ");
    const contextStr = [descriptor.hintText, descriptor.groupText]
      .filter((s) => typeof s === "string" && s.trim())
      .join(" ");

    const identityMatcher = makeMatcher(identityStr);
    const labelMatcher = makeMatcher(labelStr);
    const contextMatcher = makeMatcher(contextStr);
    const allMatcher = makeMatcher(`${identityStr} ${labelStr} ${contextStr}`);

    const buckets = [
      { matcher: identityMatcher, multiplier: 1.0 },
      { matcher: labelMatcher, multiplier: 1.0 },
      { matcher: contextMatcher, multiplier: 0.5 },
    ];

    const scores = {
      gov_id: scoreCategoryFromBuckets(buckets, DICTIONARIES.gov_id),
      financial: scoreCategoryFromBuckets(buckets, DICTIONARIES.financial),
      health: scoreCategoryFromBuckets(buckets, DICTIONARIES.health),
      id_document_upload: 0,
      credential: 0,
    };

    // Structured autocomplete tokens (strong signals)
    const acTokens = tokenize(descriptor.autocomplete || "").length
      ? String(descriptor.autocomplete)
          .toLowerCase()
          .trim()
          .split(/\s+/)
      : [];
    for (const token of acTokens) {
      if (DICTIONARIES.autocomplete.financial[token] !== undefined) {
        scores.financial = Math.max(
          scores.financial,
          DICTIONARIES.autocomplete.financial[token]
        );
      }
      if (DICTIONARIES.autocomplete.credential[token] !== undefined) {
        scores.credential = Math.max(
          scores.credential,
          DICTIONARIES.autocomplete.credential[token]
        );
      }
    }

    // Password input type
    if (tag === "input" && type === "password") {
      scores.credential = Math.max(scores.credential, 10);
    }

    // File upload for ID/KYC documents
    if (tag === "input" && type === "file" && acceptAllowsIdDocument(descriptor.accept)) {
      scores.id_document_upload = scoreCategoryFromBuckets(
        buckets,
        DICTIONARIES.id_document_upload
      );
      if (
        scores.id_document_upload === 0 &&
        (matchPhrase(allMatcher, "upload") ||
          matchPhrase(allMatcher, "attach") ||
          matchPhrase(allMatcher, "document")) &&
        (scores.gov_id >= 4 || matchPhrase(allMatcher, "pan") || matchPhrase(allMatcher, "aadhaar"))
      ) {
        scores.id_document_upload = 8;
      }
    }

    // Format hints (attributes only, never user values)
    const maxLen = Number.parseInt(String(descriptor.maxlength ?? ""), 10);
    const inputMode =
      typeof descriptor.inputmode === "string" ? descriptor.inputmode.toLowerCase().trim() : "";
    const pattern = typeof descriptor.pattern === "string" ? descriptor.pattern : "";

    if (maxLen === 12 && inputMode === "numeric" && (scores.gov_id > 0 || matchPhrase(allMatcher, "uid") || matchPhrase(allMatcher, "id"))) {
      scores.gov_id += 2;
    }
    if (
      maxLen >= 15 &&
      maxLen <= 19 &&
      inputMode === "numeric" &&
      (scores.financial > 0 || matchPhrase(allMatcher, "card"))
    ) {
      scores.financial += 2;
    }
    if (pattern && /\[a-z\]\{5\}\[0-9\]\{4\}\[a-z\]/i.test(pattern)) {
      scores.gov_id += 6;
    }

    // Weak gov_id signals (e.g. "id number", "dob") count (+2) only when corroborated
    // by a stronger gov_id or financial signal in the field or surrounding form.
    const hasWeakGovSignal = maxDictionaryWeight(allMatcher, DICTIONARIES.gov_id_weak) > 0;
    const hasCorroboratingGovOrFin =
      Boolean(descriptor.formHasGovOrFinSignal) ||
      scores.gov_id >= 4 ||
      scores.financial >= 4;
    if (hasWeakGovSignal && hasCorroboratingGovOrFin) {
      scores.gov_id += 2;
    }

    // Negative signals
    let penalty = 0;
    if (tag === "input" && NEGATIVE_INPUT_TYPES.has(type)) {
      penalty += 6;
    }
    const negCheckMatcher = makeMatcher(`${identityStr} ${labelStr}`);
    for (const neg of DICTIONARIES.negatives) {
      if (matchPhrase(negCheckMatcher, neg)) {
        penalty += 6;
      }
    }
    // Also check strong non-sensitive form context negatives on groupText/hintText.
    for (const ctxNeg of ["search", "coupon", "promo", "newsletter", "captcha", "otp"]) {
      if (matchPhrase(contextMatcher, ctxNeg)) {
        penalty += 6;
      }
    }

    if (penalty > 0) {
      for (const cat of Object.keys(scores)) {
        scores[cat] = Math.max(0, scores[cat] - penalty);
      }
    }

    // Pick highest-scoring eligible category
    const activeCategories = ["gov_id", "financial", "health", "id_document_upload"];
    if (warnOnPasswords) {
      activeCategories.push("credential");
    }

    let bestCategory = null;
    let bestScore = 0;
    for (const cat of activeCategories) {
      if (scores[cat] > bestScore) {
        bestScore = scores[cat];
        bestCategory = cat;
      }
    }

    const flagged = bestScore >= threshold;
    return {
      flagged,
      category: flagged ? bestCategory : null,
      score: bestScore,
      threshold,
      scores,
    };
  }

  const exported = Object.freeze({
    THRESHOLDS,
    DICTIONARIES,
    tokenize,
    scoreDescriptor,
  });

  if (typeof globalThis !== "undefined") {
    globalThis.__checkPqcScoring = exported;
  }
})();
