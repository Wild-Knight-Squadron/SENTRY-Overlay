# SENTRY Overlay

SENTRY Overlay is a desktop companion for Star Citizen. Track players and ships in the control panel and keep only the information you need over the game.

## 0.1.139 (Development release)

**0.1.139** is published on GitHub as a Development release (22 December 2026). Open **Releases** in this repository to download it. It ships a Windows zip, a Linux AppImage and `SHA256SUMS`. **0.1.137** remains the stable release. **0.1.138** is an older pre-release.

**Stable** follows full releases. **Development release** in Options → Updates also offers GitHub development releases (published as pre-releases). Development releases are early builds for rapid iteration and bug fixing and may be unfinished or less stable than the Stable release.

- **Contacts** opens the Roster. Choose Views for fields and filters, Manual links to connect players and ships, In flight for HUD lists, or Table for the detailed grid.
- **Options** has a setting finder (**Ctrl+F**). Choose **Roster & ships** for desktop contacts, **In-flight lists** for the HUD or **Contact table** for grid columns.
- **Options → Reader & inputs** contains the optional name reader. Sign in with NAVCOM-ID, select the game window and choose **Enable name reader**. IRIS 2.2 is the default. **Name reader engine** also offers **Tesseract (fallback)**. Use **Name labels** to set fields and placement.
- **Options → Game telemetry** can detect the game on Windows or Linux with Wine or Proton. You can also choose a channel folder. Authentication uses a one-use passphrase when requested. Warning settings persist even when the reader is off. Telemetry is off by default, read-only and never shared, uploaded or streamed elsewhere.
- **Options → Updates** controls the update channel. Development release follows download redirects while keeping checksum verification.

See the [usage guide](docs/USAGE.md), [telemetry guide](docs/GAME-TELEMETRY.md) and [changelog](CHANGELOG.md).

## What this is

- A **separate desktop process** (Windows and Linux). It never injects into Star Citizen, never reads game memory, and never hooks DirectX.
- Public SENTRY data can be searched without signing in. **Sign in with NAVCOM-ID** to show private notes, tags, and reputation, and to use the optional name reader.
- Optional **in-game overlay** (beta, opt-in): a transparent composited window over the game. Play mode is always click-through and stays on top while the overlay is on. **Config mode** (hotkey **Ctrl+Shift+S**, or Options → Overlay Configuration → **Turn config mode on**) is how you arrange widgets. Exclusive fullscreen is unsupported. On Linux the overlay can be enabled; if the hotkey is not available, use the Options tab.
- Optional **name reader**: OS window capture (same class as OBS) + OCR, using IRIS 2.2 by default or Tesseract. Toggling it off stops the media tracks and terminates the OCR worker.
- Optional **local Star Citizen telemetry reader** (off by default): reads the game's own local telemetry stream on your computer only.

Star Citizen must run in **borderless windowed** (or windowed). Exclusive fullscreen will cover any non-injected overlay.

## Develop

```bash
npm ci
npm run build:iris-wasm
npm start
npm test
```

`npm test` runs every `scripts/test_*.js` file and keeps going after a failure. The Events upload-parity check compares intel-stream upload rows against the vendored 0.1.133 parser at `scripts/fixtures/log-parse-0.1.133.js`. This repository has no GitHub Actions workflow of its own. See `CONTRIBUTING.md`.

Build the Windows updater ZIP on Linux or Windows.

```bash
npm run pack:win -- --publish never
```

Artifact: `dist/sentry-overlay-0.1.139-win-x64.zip`

Linux x64 AppImage, deb, rpm, and tar.gz (maintain alongside Windows):

```bash
npm run pack:linux -- --publish never
```

Artifacts: `dist/sentry-overlay-0.1.139-linux-x64.AppImage`, `.deb`, `.rpm`, and `.tar.gz`. Protocol `sentry-overlay://` is registered on both platforms. See `docs/LINUX.md`.

## Documentation

| Document | What it covers |
| --- | --- |
| `docs/USAGE.md` | Installing and using the Overlay, Settings, update channels, name reader, Game telemetry, privacy |
| [Game telemetry and warnings](docs/GAME-TELEMETRY.md) | Finding the game, local connection status, one-use passphrase, and warning preferences |
| `docs/EAC-AND-TOS.md` | How the Overlay stays outside the game process, Easy Anti-Cheat notes, local telemetry boundaries |
| `docs/LINUX.md` | Linux packages, apt/rpm/AUR channels, Wayland notes |
| `docs/ARCHITECTURE.md` | Developer and UI guide: process layout, windows, IPC bridge, UI entry points, tests, API and sign-in |
| `docs/BUILD.md` | Pinned build environment, build steps and packaging commands |
| `docs/RELEASE.md` | Release batching, channels and source archives |
| `docs/ROADMAP.md` | What 0.1.139 shipped, and what is planned next |
| `docs/ui-split.md` | Design note: control panel vs in-game overlay |
| `CONTRIBUTING.md` | How to contribute, run checks, and sign off commits |

## Safety

See `docs/EAC-AND-TOS.md`. The name reader is off by default and is experimental.

## License

This project is licensed under the GPL-3.0-only license, without any warranty; see the `LICENSE` file for the full text.

Name reading is based on IRIS by Niteb1rd (GPL-3.0). IRIS is an independent project; its author is not affiliated with or endorsing SENTRY/NAVCOM.

SENTRY Overlay is an unofficial fan project and is not affiliated with Cloud Imperium Games or Roberts Space Industries. Star Citizen and Roberts Space Industries are trademarks of their owners.

Names, logos and branding are covered by `TRADEMARKS.md`.

## Building

See `docs/BUILD.md` for the pinned build environment, build steps and packaging commands.
