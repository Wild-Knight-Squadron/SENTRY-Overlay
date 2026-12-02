# SENTRY-Overlay / REPO_MAP.md

**Project:** `SENTRY-Overlay` — Compiled Electron desktop overlay builds (binaries, manifests, AUR packaging). No application source; source lives in [SENTRY-Overlay-Source](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay-Source).
**GitHub:** `Wild-Knight-Squadron/SENTRY-Overlay` · **Branch:** `main` · **Clone:** `https://github.com/Wild-Knight-Squadron/SENTRY-Overlay.git`

## Layout

| Path | Type | Description |
|------|------|-------------|
| `REPO_MAP.md` | this file | Repository documentation map for indexing. |
| `.gitignore` | git config | Compiled release artifact ignores. |
| `LICENSE` | license | MIT license. |
| `README.md` | readme | Project overview, install, channels. |
| `channels/stable.json` | manifest | Stable release manifest (url, sha256, notes). |
| `channels/test.json` | manifest | Test/release-candidate manifest. |
| `packaging/aur/sentry-overlay-bin/PKGBUILD` | AUR build file | Draft stable AUR build (not published). |
| `packaging/aur/sentry-overlay-test-bin/PKGBUILD` | AUR build file | Draft test AUR build (not published). |

## Testing

No test commands. This repository contains only pre-built binaries (AppImage, deb, rpm, tar.gz, zip) and release manifests. Binaries are attached to GitHub Releases, not committed to git. Runners that would execute compiled code require the binary itself — not feasible here.

## Conventions

- Compiled releases only. Source code lives in the separate [SENTRY-Overlay-Source](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay-Source) repository.
- Manifest files (`channels/*.json`) carry the channel name, version, release tag, download URL, SHA-256 hash, and human-readable release notes.
- Linux formats: AppImage, deb, rpm, tar.gz; Windows: zip. Each release includes a `SHA256SUMS` file for verification (`sha256sum -c SHA256SUMS`).
- AUR packages are draft PKGBUILDs, not yet published to the Arch User Repository.
- Changes proposed via PRs and reviewed before merging.

## Do-not-touch

No production credentials or secrets in code. Never write internal addresses of monitoring systems (Elastic SIEM, Splunk, OpenCTI) — use names only. Do not modify pre-built binaries. AUR package reviews follow Arch Linux policy.
