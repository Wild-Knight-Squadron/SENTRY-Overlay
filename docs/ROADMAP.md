# SENTRY Overlay roadmap

This roadmap lists what is released now and what is planned. Plans can change;
items move to `CHANGELOG.md` when they ship.

## Released

| Version | Status | Highlights |
| --- | --- | --- |
| 0.1.137 | Latest stable | Control panel and in-game overlay split, per-screen widget layouts, steadier name reader. |
| 0.1.138 | Pre-release (December 21, 2026), Testing channel | First public GPL-3.0-only source release; IRIS 2.2 default name reader with a Tesseract fallback switch; Update channel (Stable / Testing); optional local-only Star Citizen telemetry; sign-out clears name tags and lookup caches. |

To try 0.1.138, download it from the
[GitHub Releases](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/releases)
page. From 0.1.138 on, Settings → Account & Updates → **Update channel** →
**Testing** follows pre-release builds.

## Planned for 0.1.139

- **UI overhaul.** Simplify and declutter the control panel, Options, and
  in-game overlay so the most-used actions are easy to find. This work is
  tracked through GitHub issues and pull requests in this repository. The
  control panel / in-game overlay split in `docs/ui-split.md` stays in place.
- **Planned Conduct tags (under review).** Two extra Conduct tags, `spy` and
  `murderhobo`, are planned. Matching SENTRY-API and SENTRY-Web work is still
  in open pull requests and has not been reviewed or shipped. Overlay would
  show catalog tags only after that work lands. This is not settled.
- **Signed Windows builds.** Sign the Windows release with the SignPath
  Foundation's free code signing for open-source projects, so Windows
  SmartScreen no longer warns about an unsigned build and the "More info → Run
  anyway" step is no longer needed.
- **IRIS 2.2 name reader improvements**, based on feedback from the 0.1.138
  pre-release.
- **Game telemetry fixes:**
  - A Star Citizen install-location setting, with automatic detection from the
    running Star Citizen process, so the Overlay can read the game's telemetry
    configuration and stop reporting "Not enabled in game" when telemetry is
    on ([#5](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/issues/5)).
  - Survival and ship warning checkboxes that can be unchecked and stay
    unchecked ([#6](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/issues/6)).
- **Testing channel update fix.** "Check for updates" on the Testing channel
  currently fails with "checksum verification failed"
  ([#7](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/issues/7)).

Game telemetry stays optional, off by default, read-only, and local to your
computer. It is never shared, uploaded, or streamed to any server, computer, or
other player.

## Suggesting changes

Open an issue in this repository with what you expected, what happened, and
your Overlay version. See `CONTRIBUTING.md` for how to contribute code.
