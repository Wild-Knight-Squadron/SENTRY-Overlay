# Overlay release batching

## Release channels and GitHub Releases

SENTRY Overlay releases are published as GitHub Releases in this repository.

- A **full release** is marked Latest on GitHub. The **Stable** update channel (the default) follows the newest full release.
- A **pre-release** is marked as a pre-release on GitHub, so the previous full release stays Latest. The **Testing** update channel also follows pre-releases.
- `channels/stable.json` and `channels/test.json` in this repository record which version each channel points to. Update them together with the release.
- Every release publishes the Windows zip, the Linux AppImage, `.deb`, `.rpm`, and `.tar.gz`, the source tarball, and `SHA256SUMS`.
- Every download is checked against its SHA-256 before the Overlay installs it.


When shipping a SENTRY Overlay update, fold every open overlay bug and feature ticket into that version. Do not publish a zip that only contains one ticket if other overlay tickets are still pending.

Ship the batch when:

- The freeze/update bug (or whichever ticket triggered the build) is fixed, and
- Every other open overlay ticket that can be implemented without a human blocker is included, or
- There are no further pending overlay bugs, features, or changes.

Non-overlay SENTRY work (web-only, hosting, NAVCOM-ID sprints) stays on its own tickets and must not force an overlay version bump.

Publish one `overlay-latest.json` + Windows zip + Linux AppImage / deb / rpm / tar.gz per version. Keep the existing top-level Windows `url` / `sha256` fields (the Windows auto-updater payload). Add a `linux` object with `appimage`, `deb`, `rpm`, and `tarball` `{url,sha256}` entries — do not point the top-level Windows `url` at an AppImage. Also publish apt/rpm repo trees from `packaging/repo/` when those channels should update. Bump `package.json`, overlay-app cache-bust query strings, `overlay.html`, and this changelog together. Dual-platform pack notes: `docs/LINUX.md`.

## Source tarball on every release

Every release tag creates a source tarball that is attached to the GitHub release and listed in SHA256SUMS.

**Generate:** `scripts/make-source-tarball.sh <tag>` — verifies HEAD is at the tag, refuses a dirty tree, produces `sentry-overlay-<version>-source.tar.gz` and `.sha256`.

**Build info:** `scripts/write-build-info.js` writes `resources/build-info.json` (version, source commit from `SOURCE_COMMIT`, electron/node/rustc versions, build date). Called by `scripts/after-pack.js` during build.

**Release process:**
1. Tag the release (e.g. `v0.1.138`).
2. Run the build to produce binaries and `build-info.json`.
3. Run `scripts/make-source-tarball.sh v0.1.138`.
4. Attach the tarball to the GitHub release.
5. Add the tarball SHA256 to SHA256SUMS.
6. Copy the tarball next to the apt and rpm repo trees.
7. Update the PKGBUILD to reference the new source tarball.
