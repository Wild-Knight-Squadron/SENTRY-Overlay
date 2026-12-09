# SENTRY Overlay releases

Compiled SENTRY Overlay builds only. This repository has no application source and no source history.

Download and product docs: [SENTRY Overlay](https://sentry.wildknightsquadron.com/overlay.html)

## Channels

| Channel | Who it is for | How it is published |
| --- | --- | --- |
| **Stable** | Everyday use | A GitHub Release that is not marked prerelease. GitHub's "latest" release is always stable. Current stable is **0.1.137**. |
| **Test** | Trying a release candidate | A GitHub *prerelease*. These are never marked as the latest/stable release. Current test build is **0.1.137-rc2**. |

Manifests for each channel (URLs, SHA-256, notes) live in [`channels/stable.json`](channels/stable.json) and [`channels/test.json`](channels/test.json). Binaries are attached to [Releases](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/releases), not committed to git.

## Install

### Direct download

1. Open the [Releases](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/releases) page.
2. For everyday use, take the latest stable release. For a release candidate, take a prerelease.
3. Download the file for your platform (Linux AppImage, deb, rpm, or tar.gz; Windows zip) and the `SHA256SUMS` file from the same release.
4. Verify:

   ```bash
   sha256sum -c SHA256SUMS
   ```

   Confirm the line for the file you downloaded says OK.

5. Linux AppImage: `chmod +x sentry-overlay-*-linux-x64.AppImage` and run it. Deb and rpm install as `sentry-overlay`.

### Shelly on CachyOS (AppImage updates)

Shelly can follow this repository's GitHub Releases.

1. Install the AppImage once (from Releases, or drag it into Shelly).
2. Set the update source to the repository `Wild-Knight-Squadron/SENTRY-Overlay`.
3. **Stable:** leave prereleases off. Shelly uses the latest stable GitHub Release.
4. **Test:** turn prereleases on (Shelly's AppImage update setting, or `shelly sync appimage … --prerelease`). Shelly then follows the latest prerelease.

If you also use Overlay's own in-app updater, keep Shelly's metadata in sync after an in-app update (Shelly's AppImage sync).

AppImage `.zsync` files are attached to releases for tools that use them (0.1.137 has none; verify it with SHA256SUMS). The AppImages in 0.1.136, 0.1.137-rc2 and 0.1.137 do not yet have update information embedded inside the image; a later build can add `gh-releases-zsync` without changing this release layout.

### AUR (not published yet)

Draft PKGBUILDs for `sentry-overlay-bin` (stable) and `sentry-overlay-test-bin` (test) are under [`packaging/aur/`](packaging/aur/). They are not on the AUR yet. They would pull the Linux tarball from the matching GitHub Release and cannot both be installed at once.

## License

SENTRY Overlay is distributed under the MIT License. See [LICENSE](LICENSE). Copyright (c) 2026 Wild Knight Squadron.
