# Check PQC Chrome Extension (Manifest V3)

This directory will hold the Chrome Manifest V3 extension implemented in Phases 2–5:

- `src/background/` — service worker, scanner client, cache, badge, settings, tab state, counters, deep analysis
- `src/content/` — hostname discovery, attribute-only sensitive field detector, Shadow DOM warning banner
- `src/core/` — pure logic modules (`hostrules`, `verdict`, `scoring`, `version`, `counters`)
- `src/popup/`, `src/options/`, `src/onboarding/`, `src/shared/`
- `assets/icons/`, `data/`, `_locales/en/`, `tests/`

See `docs/03-EXTENSION-SPEC.md` for the full specification.
