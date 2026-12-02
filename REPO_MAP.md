# REPO_MAP.md — SENTRY Overlay

> Last updated: 2026-12-02

## Purpose

Compiled SENTRY Overlay builds only. This repo has **no application source** and **no source history**. Source code lives in the `Wild-Knight-Squadron/SENTRY-Overlay-Source` repo.

## Layout

| Path | Description |
|------|-------------|
| `channels/stable.json` | Stable release manifest (version, URLs, SHA-256 hashes, notes). |
| `channels/test.json` | Test/release-candidate manifest. |
| `packaging/aur/sentry-overlay-bin/PKGBUILD` | AUR package build file (stable) — draft, not published on AUR. |
| `packaging/aur/sentry-overlay-test-bin/PKGBUILD` | AUR package build file (test/RC) — draft, not published on AUR. |
| `README.md` | Installation and usage documentation (Releases, channels, Shelly updates). |
| `LICENSE` | MIT License. |
| `.gitignore` | Ignores build artifacts. |

## Channels

| Channel | Type | Access |
|---------|------|---------|
| **Stable** | GitHub Release (not prerelease). `gh release list --limit 1` shows the latest stable. | Latest release page on GitHub. |
| **Test** | GitHub Prerelease | Preleases page on GitHub. |

## Testing / Build

No test commands exist in this repo — it contains only pre-built binaries (AppImage, deb, rpm, tar.gz, zip) and their manifests. Binaries are generated from the `SENTRY-Overlay-Source` repo and published via GitHub Releases.

## Releases

Binaries are attached to GitHub Releases, not committed to git. Each release provides a `SHA256SUMS` file for verification.

Current stable version: **0.1.136**. Current test version: **0.1.137-rc2**.

## CI

No CI workflow file present. Releases are created manually and uploaded via the GitHub web UI or `gh release` CLI.

## Conventions

- This repo is **build outputs only**. No source code, no source history.
- Release manifests in `channels/` use JSON with version, checksums, and update notes.
- AUR PKGBUILD files are draft and not published on the AUR.
- Use the source repo (`SENTRY-Overlay-Source`) for any source-level changes, builds, or commits.

## Do-not-touch

- **Never modify binaries** in this repo directly. Rebuild from the source repo instead.
- **Do not commit** source files, intermediate build products, or large archives.
- **Do not add** CI automation; releases are manual.
- **Do not edit** AUR PKGBUILD files for publication without review by the build owner.
