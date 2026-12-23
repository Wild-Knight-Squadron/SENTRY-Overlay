# SENTRY Overlay roadmap

This roadmap lists what is released now and what is planned. Plans can change;
items move to `CHANGELOG.md` when they ship.

## Released

| Version | Status | Highlights |
| --- | --- | --- |
| 0.1.137 | Latest stable | Control panel and in-game overlay split, per-screen widget layouts, steadier name reader. |
| 0.1.138 | Older pre-release (December 21, 2026) | First public GPL-3.0-only source release; IRIS 2.2 default name reader with a Tesseract fallback switch; Update channel (now labelled Stable / Development release); optional local-only Star Citizen telemetry; sign-out clears name tags and lookup caches. |
| 0.1.139 | Development release (December 22, 2026) | Compact roster, contact views, manual player and ship links, in-flight lists and name labels; reader startup fixes; [Game telemetry](GAME-TELEMETRY.md) installation detection, local connection status, one-use passphrase entry and persistent warning preferences; Development release channel rename with a note about early builds; download redirects with checksum verification. Linux AppImage and Windows zip only. |

See the [changelog](../CHANGELOG.md) for the details.

## Under review

Windows code signing and additional Conduct tags remain separate work. The proposed `spy` and `murderhobo` tags depend on the shared catalog and are outside 0.1.139.

## Suggesting changes

Open an issue in this repository with what you expected, what happened, and
your Overlay version. See `CONTRIBUTING.md` for how to contribute code.
