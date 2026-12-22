# SENTRY Overlay release preparation

## 0.1.139 staging

The source version is 0.1.139. App metadata, both lockfile version entries and versioned renderer assets must agree. The staging branch does not change channel manifests, package feeds, artifact checksums or tags. Stable follows full releases. Testing also offers pre-releases. Checksum verification still applies after a redirect.

## Local checks

1. Follow [Build](BUILD.md) to install dependencies and compile IRIS. Run `npm test`, `node scripts/license-headers.js --check .`, `node scripts/gen-notice.js --check` and `git diff --check`.
2. Use `npm run pack:win -- --publish never` for a local Windows ZIP. For a Linux archive check, use `./node_modules/.bin/electron-builder --linux tar.gz --x64 --publish never`. The complete Linux package set uses `npm run pack:linux -- --publish never`.
3. Verify the packaged version, build information, notices, reader assets and both name reader engines. Check all Options tabs, saved views, manual links, the in-flight HUD and the [local telemetry checklist](GAME-TELEMETRY.md#live-verification-checklist).
4. Test on Windows and Linux with Wine or Proton. Check the system window picker, config mode, sign-out cleanup and the Testing channel with a verified published build.

## Published assets and source

A release normally includes the Windows ZIP, Linux AppImage, DEB, RPM, Linux binary tarball and `SHA256SUMS`. The updater uses the Windows ZIP and the matching Linux artifact for the install type. The top-level manifest URL and checksum describe Windows. Linux entries are grouped under `linux`.

The public SENTRY-Overlay repository holds the source. GitHub provides automatic **Source code (zip)** and **Source code (tar.gz)** archives for a release tag. These are separate from the Linux binary tarball. Releases 0.1.137 and 0.1.138 did not include a separately uploaded named source archive in their checksum lists.

The optional maintainer helper `scripts/make-source-tarball.sh` requires an existing matching tag and a clean checkout. It is outside the staging workflow. Only update channel manifests, checksums and distribution feeds as part of an approved publication using the actual verified assets.
