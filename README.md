# SENTRY Overlay

SENTRY Overlay client source.

Always-on-top desktop overlay for [SENTRY](https://sentry.wildknightsquadron.com). Search Star Citizen citizens and organizations, pin a brief next to the game, and optionally read on-screen names through the OS capture API.

Download and docs: https://sentry.wildknightsquadron.com/overlay.html

Releases and auto-updates are published there (`/downloads/overlay-latest.json`), not via GitHub Releases. The npm package name is `sentry-overlay`.

## What this is

- A **separate desktop process** (Windows and Linux). It never injects into Star Citizen, never reads game memory, and never hooks DirectX.
- Public SENTRY data can be searched without signing in. **Sign in with NAVCOM-ID** to show private notes, tags, and reputation, and to use the optional name reader.
- Optional **in-game overlay** (beta, opt-in): a transparent composited window over the game. Play mode is always click-through and stays on top while the overlay is on. **Config mode** (hotkey **Ctrl+Shift+S**, or Options → Overlay Configuration → **Turn config mode on**) is how you arrange widgets. Exclusive fullscreen is unsupported. On Linux the overlay can be enabled; if the hotkey is not available, use the Options tab.
- Optional **name reader**: OS window capture (same class as OBS) + OCR. Toggling it off stops the media tracks and terminates the OCR worker.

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

## Safety

See `docs/EAC-AND-TOS.md`. The name reader is off by default and is experimental.

## License

This project is licensed under the GPL-3.0-only license, without any warranty; see the `LICENSE` file for the full text. The source and releases live in the existing public repository: https://github.com/Wild-Knight-Squadron/SENTRY-Overlay

Name reading is based on IRIS by Niteb1rd (GPL-3.0). IRIS is an independent project; its author is not affiliated with or endorsing SENTRY/NAVCOM.

SENTRY Overlay is an unofficial fan project and is not affiliated with Cloud Imperium Games or Roberts Space Industries. Star Citizen and Roberts Space Industries are trademarks of their owners.

Names, logos and branding are covered by `TRADEMARKS.md`.

## Building

See `BUILD.md` for the pinned build environment, build steps and packaging commands.
