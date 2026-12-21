# BUILD.md — rebuilding the shipped binary from the source tarball

This document is the single rebuild reference for SENTRY Overlay 0.1.137. Anyone holding the
source tarball (`sentry-overlay-<version>-source.tar.gz`, produced by
`scripts/make-source-tarball.sh <tag>`) must be able to reproduce the shipped binary from it.
The source tarball contains no `.git` directory and no `node_modules`; everything below works
from the extracted tree.

Stacked-PR note: this branch is stacked on the source-tarball/build-info work (draft PR #113);
the `build:iris-wasm` script it references lands with the IRIS wasm port tickets.

## Toolchain (pinned versions)

| Tool | Version | Where it is pinned |
|------|---------|--------------------|
| Node.js | 24.x (probe: `node --version`) | resolved toolchain probe, this release |
| npm | 11.x (probe: `npm --version`) | resolved toolchain probe, this release |
| Electron | **31.7.7** (exact) | `package.json` `devDependencies.electron`, `package-lock.json` |
| electron-builder | **25.1.8** (resolved from `^25.1.8`) | `package-lock.json` |
| Rust (host + wasm) | `rustc 1.100.1`, toolchain via `rustup` | IRIS wasm crate |
| Rust target | `wasm32-unknown-unknown` (`rustup target add wasm32-unknown-unknown`) | IRIS wasm crate |
| fakeroot | any current | Linux pack host (`docs/LINUX.md`) |
| dpkg-deb | any current | Linux pack host (`docs/LINUX.md`) |
| rpmbuild | any current | Linux pack host (`docs/LINUX.md`) |
| fpm | **≥ 1.16** (system fpm, not the electron-builder bundle) | Linux pack host when rpmbuild ≥ 4.20 (`docs/LINUX.md`) |

Exact versions are taken from `package.json` / `package-lock.json` in the tree; do not bump
Electron independently — the builder and the packaged ABI must match the lockfile.

## Build commands, in order

```bash
# 0. From the source tarball (no .git):
tar xzf sentry-overlay-<version>-source.tar.gz
cd sentry-overlay-<version>

# 1. Install dependencies exactly as locked:
npm ci

# 2. Build the IRIS WASM reader (Rust -> wasm32-unknown-unknown).
#    The wasm artifact is BUILT here, never committed to the repo.
SOURCE_COMMIT=$(git -C .. rev-parse HEAD 2>/dev/null || echo unknown) npm run build:iris-wasm
#    From a tarball there is no git metadata; pass SOURCE_COMMIT explicitly:
SOURCE_COMMIT=<commit-sha-of-the-release-tag> npm run build:iris-wasm

# 3a. Windows zip (auto-updater payload):
npm run pack:win      # -> dist/sentry-overlay-<ver>-win-x64.zip

# 3b. Linux packages (AppImage, deb, rpm, tar.gz):
npm run pack:linux    # -> dist/sentry-overlay-<ver>-linux-x64.{AppImage,deb,rpm,tar.gz}
```

On a Linux pack host with rpmbuild ≥ 4.20 the bundled fpm cannot build rpms; install a system
fpm ≥ 1.16 and run `USE_SYSTEM_FPM=true npm run pack:linux` (details in `docs/LINUX.md`).

`scripts/write-build-info.js` runs as part of the build and embeds `SOURCE_COMMIT` into
`resources/build-info.json`.

## Verifying a build

- `resources/build-info.json` (in the unpacked build) records the source commit, build tool
  versions and the artifact SHA-256 digests.
- `SHA256SUMS` next to the published artifacts: verify every download with
  `sha256sum -c SHA256SUMS` before installing.
- Model file hashes: `native/iris-wasm/models/MODELS.md` lists the unmodified IRIS 2.2.0 model
  files with sizes and SHA-256 digests. Compare after extraction.
- The wasm module is built (step 2 above), not committed: a build that did not run
  `npm run build:iris-wasm` is not a valid build.
- For deb/rpm installs the system package manager owns the files; use `apt`/`dnf` to upgrade,
  never unpack over `/opt`.

## Licenses

License and third-party texts ship inside every package:

- `LICENSE` — GPL-3.0-only terms.
- `NOTICE` — attribution and copyright notices.
- `THIRD-PARTY-NOTICES.md` — bundled dependency notices.

The build fails if any of these are missing from the packaged output.
