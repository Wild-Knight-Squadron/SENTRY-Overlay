# Overlay unit tests

`npm test` runs every `scripts/test_*.js` file.

`scripts/test_events_security.js` compares intel-stream upload rows against the vendored 0.1.133 parser snapshot `scripts/fixtures/log-parse-0.1.133.js`. This repository has no GitHub Actions workflow of its own. See `CONTRIBUTING.md`.

Live smoke (`scripts/test_api_smoke.py`, `scripts/verify_web.py`) does nothing unless `SENTRY_SMOKE_HANDLE` is set to a citizen that exists on the public API.
