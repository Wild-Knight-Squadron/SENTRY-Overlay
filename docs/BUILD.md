# Building SENTRY Overlay 0.1.139

Use the staged checkout for a candidate build. For an existing release, use its exact revision or the automatic source archive on the release page. See [Release preparation](RELEASE.md).

## Build environment

| Tool | Version | Source or requirement |
|------|---------|--------------------|
| Node.js | 24.x (probe: `node --version`) | resolved toolchain probe, this release |
| npm | 11.x (probe: `npm --version`) | resolved toolchain probe, this release |
| Electron | **31.7.7** (exact) | `package.json` `devDependencies.electron`, `package-lock.json` |
| electron-builder | **25.1.8** (resolved from `^25.1.8`) | `package-lock.json` |
| Rust (host + wasm) | `rustc 1.89.0` used for staging via `rustup` | Staging check |
| Rust target | `wasm32-unknown-unknown` (`rustup target add wasm32-unknown-unknown`) | IRIS wasm crate |
| fakeroot | any current | Linux pack host (`docs/LINUX.md`) |
| dpkg-deb | any current | Linux pack host (`docs/LINUX.md`) |
| rpmbuild | any current | Linux pack host (`docs/LINUX.md`) |
| fpm | **≥ 1.16** (system fpm, not the electron-builder bundle) | Linux pack host when rpmbuild ≥ 4.20 (`docs/LINUX.md`) |

Exact versions are taken from `package.json` / `package-lock.json` in the tree; do not bump
Electron independently — the builder and the packaged ABI must match the lockfile.

## Build commands, in order

```bash
# Run in the checkout root. For an extracted archive, set SOURCE_COMMIT
# to the corresponding full commit ID before running this block.
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  export SOURCE_COMMIT="$(git rev-parse HEAD)"
fi
export RUSTC_VERSION="$(rustc --version)"
npm ci
npm run build:iris-wasm
npm test
npm run pack:win -- --publish never
npm run pack:linux -- --publish never
```

On a Linux pack host with rpmbuild ≥ 4.20 the bundled fpm cannot build rpms; install a system
fpm ≥ 1.16 and run `USE_SYSTEM_FPM=true npm run pack:linux` (details in `docs/LINUX.md`).

`scripts/write-build-info.js` runs as part of the build and embeds `SOURCE_COMMIT` into
`resources/build-info.json`.

## Verifying a build

- `resources/build-info.json` (in the unpacked build) records the source commit, build tool
  versions and build date. Compare finished artifacts with the published checksums separately.
- `SHA256SUMS` next to the published artifacts: verify every download with
  `sha256sum -c SHA256SUMS` before installing.
- Model file hashes: `native/iris-wasm/models/MODELS.md` lists the unmodified IRIS 2.2.0 model
  files with sizes and SHA-256 digests. Compare after extraction.
- The wasm module is built locally, not committed: a build that did not run
  `npm run build:iris-wasm` is not a valid build.
- For deb/rpm installs the system package manager owns the files; use `apt`/`dnf` to upgrade,
  never unpack over `/opt`.

## Licenses

License and third-party texts ship inside every package:

- `LICENSE` — GPL-3.0-only terms.
- `NOTICE` — attribution and copyright notices.
- `THIRD-PARTY-NOTICES.md` — bundled dependency notices.

The build fails if any of these are missing from the packaged output.
