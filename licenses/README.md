# Third-party license texts

This folder holds the license texts of the third-party components that ship
with SENTRY Overlay. Each file is a verbatim copy of the license text from the
component's own package (file names start with the package name and version;
nested packages use `__` in place of `/`).

- `../LICENSE` - the GPL-3.0-only license of SENTRY Overlay itself. It also
  covers the IRIS name reader (`iris-wasm` and its model files), which is
  GPL-3.0-only.
- `../NOTICE` - attribution and copyright notices.
- `../THIRD-PARTY-NOTICES.md` - the full table of bundled components, their
  SPDX license identifiers, and the standard license texts.
- `fonts-OFL.txt`, `fonts-Rajdhani-OFL.txt` - SIL Open Font License 1.1 texts
  for the bundled Share Tech Mono and Rajdhani fonts.
- `tesseract.js-*` - Apache-2.0 texts for Tesseract.js and its core, including
  the copies vendored under `src/renderer/vendor/tesseract/`.
- `rust__*` - license texts of the Rust crates compiled into the IRIS
  `iris.wasm` module.

Some packages ship no separate license file. Their texts here come from:

- `assert-plus`, `isarray` - the MIT license reproduced in the package README.
- `emoji-regex`, `is-url`, `punycode` - the package's `LICENSE-MIT` file.
- `tr46` - the MIT license from the upstream tr46 repository (the published
  0.0.3 package carries no license file).
- `@tesseract.js-data/eng` - the Apache-2.0 license from the upstream
  naptha/tessdata repository (the published package carries no license file).

Electron and Chromium ship their own notices next to the application
executable (`LICENSE.electron.txt`, `LICENSES.chromium.html`).
