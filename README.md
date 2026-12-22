# SENTRY Overlay

SENTRY Overlay client source. Licensed under **GPL-3.0-only**; `v0.1.138` (December 21, 2026) is the first public source release and is published as a GitHub **pre-release** for testing. `v0.1.137` remains the latest stable release.

Always-on-top desktop overlay for [SENTRY](https://sentry.wildknightsquadron.com). Search Star Citizen citizens and organizations, pin a brief next to the game, and optionally read on-screen names through the OS capture API.

Download and docs: https://sentry.wildknightsquadron.com/overlay.html

Releases are published as [GitHub Releases](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/releases) in this repository and on the Overlay download page. Stable builds are also listed in `/downloads/overlay-latest.json` on the SENTRY site. The npm package name is `sentry-overlay`.

## Current release: 0.1.138 (pre-release)

- **Open source under GPL-3.0-only**, with `LICENSE`, `NOTICE`, and third-party license texts in `licenses/` and `docs/THIRD-PARTY-NOTICES.md`.
- **IRIS 2.2 is the default name reader.** Settings → **Name reader engine** switches between **IRIS (default)** and **Tesseract (fallback)**.
- **Update channel** (Settings → Account & Updates): **Stable** (default) follows verified full releases; **Testing** also follows GitHub pre-releases.
- **Optional local Star Citizen telemetry** (off by default): read-only and decode-only, read only on your own computer, and never shared, uploaded, or streamed to any server, computer, or other player.
- **Sign-out cleanup:** signing out clears the name tags from the screen and the local lookup caches.

See `CHANGELOG.md` for the full list and `docs/USAGE.md` for how to use each feature.

## What this is

- A **separate desktop process** (Windows and Linux). It never injects into Star Citizen, never reads game memory, and never hooks DirectX.
- Public SENTRY data can be searched without signing in. **Sign in with NAVCOM-ID** to show private notes, tags, and reputation, and to use the optional name reader.
- Optional **in-game overlay** (beta, opt-in): a transparent composited window over the game. Play mode is always click-through and stays on top while the overlay is on. **Config mode** (hotkey **Ctrl+Shift+S**, or Options → Overlay Configuration → **Turn config mode on**) is how you arrange widgets. Exclusive fullscreen is unsupported. On Linux the overlay can be enabled; if the hotkey is not available, use the Options tab.
- Optional **name reader**: OS window capture (same class as OBS) + OCR, using IRIS 2.2 by default or Tesseract. Toggling it off stops the media tracks and terminates the OCR worker.
- Optional **local Star Citizen telemetry reader** (off by default): reads the game's own local telemetry stream on your computer only.

Star Citizen must run in **borderless windowed** (or windowed). Exclusive fullscreen will cover any non-injected overlay.

## Develop

```bash
npm install
npm start
npm test
```

`npm test` runs every `scripts/test_*.js` file and keeps going after a failure. The Events upload-parity check compares intel-stream upload rows against the vendored 0.1.133 parser at `scripts/fixtures/log-parse-0.1.133.js`. This repository has no GitHub Actions workflow of its own. See `CONTRIBUTING.md`.

Windows zip (from Linux or Windows) — this is the auto-updater payload:

```bash
npm run pack:win
```

Artifact: `dist/sentry-overlay-0.1.138-win-x64.zip`

Linux x64 AppImage, deb, rpm, and tar.gz (maintain alongside Windows):

```bash
npm run pack:linux
```

Artifacts: `dist/sentry-overlay-0.1.138-linux-x64.AppImage`, `.deb`, `.rpm`, and `.tar.gz`. Protocol `sentry-overlay://` is registered on both platforms. See `docs/LINUX.md`.

## Documentation

| Document | What it covers |
| --- | --- |
| `docs/USAGE.md` | Installing and using the Overlay, Settings, update channels, name reader, Game telemetry, privacy |
| [Game telemetry and warnings](docs/GAME-TELEMETRY.md) | Installation detection, local connection status, passphrase setup, warning preferences and verification for #5 and #6 |
| `docs/EAC-AND-TOS.md` | How the Overlay stays outside the game process, Easy Anti-Cheat notes, local telemetry boundaries |
| `docs/LINUX.md` | Linux packages, apt/rpm/AUR channels, Wayland notes |
| `docs/ARCHITECTURE.md` | Developer and UI guide: process layout, windows, IPC bridge, UI entry points, tests, API and sign-in |
| `docs/BUILD.md` | Pinned build environment, build steps and packaging commands |
| `docs/RELEASE.md` | Release batching, channels, and the source tarball |
| `docs/ROADMAP.md` | Planned features for 0.1.139 and later |
| `docs/ui-split.md` | Design note: control panel vs in-game overlay |
| `CONTRIBUTING.md` | How to contribute, run checks, and sign off commits |

## Safety

See `docs/EAC-AND-TOS.md`. The name reader is off by default and is experimental.

## License

This project is licensed under the GPL-3.0-only license, without any warranty; see the `LICENSE` file for the full text. The source and releases live in the existing public repository: https://github.com/Wild-Knight-Squadron/SENTRY-Overlay

Name reading is based on IRIS by Niteb1rd (GPL-3.0). IRIS is an independent project; its author is not affiliated with or endorsing SENTRY/NAVCOM.

SENTRY Overlay is an unofficial fan project and is not affiliated with Cloud Imperium Games or Roberts Space Industries. Star Citizen and Roberts Space Industries are trademarks of their owners.

Names, logos and branding are covered by `TRADEMARKS.md`.

## Building

See `docs/BUILD.md` for the pinned build environment, build steps and packaging commands.
