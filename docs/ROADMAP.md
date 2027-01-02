# SENTRY Overlay roadmap

This roadmap lists what is released now and what is planned. Plans can change;
items move to `CHANGELOG.md` when they ship.

## Released

| Version | Status | Highlights |
| --- | --- | --- |
| 0.1.137 | Latest stable | Control panel and in-game overlay split, per-screen widget layouts, steadier name reader. |
| 0.1.138 | Pre-release (December 21, 2026), Testing channel | First public GPL-3.0-only source release; IRIS 2.2 default name reader with a Tesseract fallback switch; Update channel (Stable / Testing); optional local-only Star Citizen telemetry; sign-out clears name tags and lookup caches. |

## 0.1.143

Development release. Hardened pre-publish scanner, faster IRIS first detection with steady-frame retries, and an optional off-by-default name tag stance from nameplate colours. This development release ships a Linux AppImage and a Windows ZIP. See [release notes](release-notes/0.1.143.md).

## 0.1.142

Development release. Sharing pickers hide Share Groups you cannot share into, and the IRIS reader can read player names wrapped onto two lines as one handle. This development release ships a Linux AppImage and a Windows ZIP. See [release notes](release-notes/0.1.142.md).

## 0.1.141

Stable release of the 0.1.140 code.

- A compact roster, configurable contact views, manual player and ship links, in-flight lists and name labels.
- Reader startup fixes for IRIS and Tesseract. Choose the engine in **Options → Reader & inputs**.
- [Game telemetry](GAME-TELEMETRY.md) installation detection, local connection status, one-use passphrase entry and persistent warning preferences.
- Testing-channel download redirects with checksum verification.

See the [changelog](../CHANGELOG.md) for the details. Live game and desktop checks remain part of release verification.

## Under review

Windows code signing and additional Conduct tags remain separate work. The proposed `spy` and `murderhobo` tags depend on the shared catalog and are outside this release candidate.

## Suggesting changes

Open an issue in this repository with what you expected, what happened, and
your Overlay version. See `CONTRIBUTING.md` for how to contribute code.
