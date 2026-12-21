# Overlay release batching

## Release channels and GitHub Releases

SENTRY Overlay releases are published as GitHub Releases in this repository.

- A **full release** is marked Latest on GitHub. The **Stable** update channel (the default) follows the newest full release.
- A **pre-release** is marked as a pre-release on GitHub, so the previous full release stays Latest. The **Testing** update channel also follows pre-releases.
- `channels/stable.json` and `channels/test.json` in this repository record which version each channel points to. Update them together with the release.
- Every release publishes the Windows zip, the Linux AppImage, `.deb`, `.rpm`, and `.tar.gz` (the Linux binary package), and `SHA256SUMS`.
- Source for a tagged release is this repository, plus GitHub's automatic **Source code (zip)** and **Source code (tar.gz)** archives on the release page. Those archives are not separately uploaded assets.
- Every download is checked against its SHA-256 before the Overlay installs it.


When shipping a SENTRY Overlay update, fold every open overlay bug and feature ticket into that version. Do not publish a zip that only contains one ticket if other overlay tickets are still pending.

Ship the batch when:

- The freeze/update bug (or whichever ticket triggered the build) is fixed, and
- Every other open overlay ticket that can be implemented without a human blocker is included, or
- There are no further pending overlay bugs, features, or changes.

Non-overlay SENTRY work (web-only, hosting, NAVCOM-ID sprints) stays on its own tickets and must not force an overlay version bump.

Publish one `overlay-latest.json` + Windows zip + Linux AppImage / deb / rpm / tar.gz per version. Keep the existing top-level Windows `url` / `sha256` fields (the Windows auto-updater payload). Add a `linux` object with `appimage`, `deb`, `rpm`, and `tarball` `{url,sha256}` entries — do not point the top-level Windows `url` at an AppImage. Also publish apt/rpm repo trees from `packaging/repo/` when those channels should update. Bump `package.json`, overlay-app cache-bust query strings, `overlay.html`, and this changelog together. Dual-platform pack notes: `docs/LINUX.md`.

## Source for each release

This repository is the public Overlay source. On each GitHub release, GitHub also adds automatic **Source code (zip)** and **Source code (tar.gz)** archives for that tag. 0.1.138 (and 0.1.137) do not attach a separately named `sentry-overlay-<version>-source.tar.gz` asset, and that file is not listed in `SHA256SUMS`.

**Build info:** `scripts/write-build-info.js` writes `resources/build-info.json` (version, source commit from `SOURCE_COMMIT`, electron/node/rustc versions, build date). Called by `scripts/after-pack.js` during build.

A helper script `scripts/make-source-tarball.sh <tag>` can build a named source tarball from a tag (it verifies HEAD is at the tag and refuses a dirty tree). That file is optional maintainer tooling; it is not a shipped 0.1.138 release asset.
