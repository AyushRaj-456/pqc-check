# Extension E2E Tests (Playwright, Dev-Only)

These end-to-end tests are **dev-only** and are never shipped in `dist/` (the shipped Chrome extension has zero dependencies).

## Running Locally

```sh
# Install Playwright temporarily (without modifying shipped dependencies)
npm install --no-save playwright

# Run E2E suite (requires a graphical display / Xvfb for MV3 extensions)
node extension/tests/e2e/extension.e2e.mjs
```

For full HTTPS/PQ/classical hostname scenarios in Chromium without modifying OS hosts files, launch Chromium with `--host-resolver-rules="MAP *.checkpqc.invalid 127.0.0.1"` or use local TLS servers wired to test domains alongside the stub scanner in `extension.e2e.mjs`.
