# SENTRY-Overlay / REPO_MAP.md

**Project:** `SENTRY-Overlay` — Electron desktop overlay for SENTRY intel ingestion, citizen info, telemetry, gameplay.
**GitHub:** `Wild-Knight-Squadron/SENTRY-Overlay` · **Branch:** `main` · **Clone:** `https://github.com/Wild-Knight-Squadron/SENTRY-Overlay.git`

## Layout

| Path | Type | Description |
|------|------|-------------|
| `REPO_MAP.md` | this file | Repository documentation map for indexing. |
| `.gitignore` | git config | Build artifact and IDE ignores. |
| `CHANGELOG.md` | changelog | Version history and release notes. |
| `CONTRIBUTING.md` | contribution guide | Guidelines for contributing. |
| `LICENSE` | license | MIT license. |
| `README.md` | readme | Project overview, installation, usage. |
| `electron-builder.yml` | build config | Electron builder packaging config. |
| `package-lock.json`, `package.json` | npm deps | Node.js dependencies; `"test": "node scripts/run-unit-tests.js"` script. |
| `icons/` | assets | App icons (favicon, Linux 16x16–512x512, Windows .ico). |
| `docs/EAC-AND-TOS.md` | legal docs | End User License / Terms of Service. |
| `docs/LINUX.md` | docs | Linux-specific installation/run instructions. |
| `docs/RELEASE.md` | docs | Release process documentation. |
| `docs/USAGE.md` | docs | User guide for overlay features. |
| `docs/gamelog-kb.md` | docs | Gameplay log knowledge base reference. |
| `packaging/aur/` | AUR packaging | Arch Linux AUR build files (PKGBUILD, .SRCINFO). |
| `packaging/linux/` | Linux packaging | Deb/rpm template files (after-install, after-remove .tpl). |
| `packaging/repo/` | apt/rpm repo | Scripts for building local apt/rpm repos. |
| `scripts/*.js` | test scripts | 64 test_*.js unit test files + run-unit-tests.js runner. |
| `scripts/*.py` | test scripts | Python test files (test_build_sc_names.py, test_api_smoke.py, verify_web.py). |
| `scripts/fixtures/` | test data | Test fixtures (JS snapshots, PNG screenshots). |
| `src/main/*.js` | main process | Electron main process source (55+ modules). |
| `src/renderer/*.js` | renderer UI | Renderer process source (80+ modules: hud, intel feed, ocr, narrative log, etc.). |

## How to run tests

Run test suite: `node scripts/run-unit-tests.js` (or `npm test`)
Discovers all `scripts/test_*.js` files. 64 test files in `scripts/` (63 passed, 1 requires missing git object `a0f6ad3` from upstream). Exit code 1 if any test fails. Python test files in `scripts/` require Python 3 but are not invoked by the JS test runner.

## Conventions

Electron desktop overlay application packaged with electron-builder. Renderer UI written in vanilla JavaScript (HTML/CSS/JS). Build outputs: AppImage, deb, rpm, tar.gz, zip via GitHub Releases with SHA256SUMS manifest. AUR packages (bin and test-bin) in `packaging/aur/`. Main process handles window management, game detection, NavCom authentication, and intel ingestion. Renderer handles HUD display, chat reading, OCR, and contact display. Changes proposed via PRs and reviewed before merging.

## Do-not-touch

No production credentials or secrets in code. Never write internal addresses of monitoring systems (Elastic SIEM, Splunk, OpenCTI) — use names only. Do not modify pre-built binaries. AUR package reviews follow Arch Linux policy.
