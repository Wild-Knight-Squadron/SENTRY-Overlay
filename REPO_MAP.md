# SENTRY-Overlay / REPO_MAP.md

Compiled Electron desktop overlay builds (binaries, manifests, AUR packaging). No application source; source lives in the separate SENTRY-Overlay-Source repository.

## Layout

- `REPO_MAP.md` — this file: repository documentation map for indexing
- `.gitignore` — compiled release artifact ignores
- `LICENSE` — MIT license
- `README.md` — project overview, install, channels
- `channels/stable.json` — stable release manifest (url, sha256, notes)
- `channels/test.json` — test/release-candidate manifest
- `packaging/aur/sentry-overlay-bin/PKGBUILD` — draft stable AUR build (not published)
- `packaging/aur/sentry-overlay-test-bin/PKGBUILD` — draft test AUR build (not published)

## How to run tests

No test commands. This repository contains only pre-built binaries (AppImage, deb, rpm, tar.gz, zip) and release manifests. Binaries are attached to GitHub Releases, not committed to git. Runners that would execute compiled code require the binary itself — not feasible here.

## Conventions

- Compiled releases only. Source code lives in the separate SENTRY-Overlay-Source repository.
- Manifest files (`channels/*.json`) carry the channel name, version, release tag, download URL, SHA-256 hash, and human-readable release notes.
- Linux formats: AppImage, deb, rpm, tar.gz; Windows: zip. Each release includes a `SHA256SUMS` file for verification (`sha256sum -c SHA256SUMS`).
- AUR packages are draft PKGBUILDs, not yet published to the Arch User Repository.
- Changes proposed via PRs and reviewed before merging.

## Do-not-touch

No production credentials or secrets in code. Never write internal addresses of monitoring systems (Elastic SIEM, Splunk, OpenCTI) — use names only. Do not modify pre-built binaries. AUR package reviews follow Arch Linux policy.
