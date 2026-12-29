# Contributing

## Tests

`npm test` runs every `scripts/test_*.js` file.

The Events upload-parity check in `scripts/test_events_security.js` compares intel-stream upload rows against the vendored 0.1.133 parser at `scripts/fixtures/log-parse-0.1.133.js`. `npm test` keeps running the remaining `scripts/test_*.js` files after a failure. This repository has no GitHub Actions workflow of its own.

See `scripts/README.md`.

## License of contributions

Contributions are accepted under the GPL-3.0-only license, the same license as the
project.

Every commit must include a `Signed-off-by` line with your real name and email. This is
the Developer Certificate of Origin (DCO): by signing off you certify that you wrote the
contribution or have the right to submit it under the project's license.

If a contribution contains code from another project, name that project's license in the
pull request so the maintainers can check compatibility.

## Developer quick start

New contributors, including anyone working on the user interface, should start with
`docs/ARCHITECTURE.md`. It maps the Electron main process (`src/main/`) and the UI
(`src/renderer/`), explains how the control panel, Options, and in-game overlay windows
talk to the main process through the preload bridge, lists the HTML, CSS, and JavaScript
entry points for UI work, and links the public SENTRY API documentation and the
NAVCOM-ID sign-in flow the Overlay uses.

```bash
npm install                          # install dependencies (npm ci for an exact lockfile install)
npm start                            # run the Overlay locally
npm test                             # run every scripts/test_*.js file
node scripts/license-headers.js --check .   # every source file carries its GPL-3.0-only header
node scripts/gen-notice.js --check   # NOTICE matches the third-party license table
```

The project has no separate lint script; `npm test` includes syntax checks for the
renderer files. Planned work is listed in `docs/ROADMAP.md`. Please open an issue before
starting a large change, and keep UI changes consistent with the control panel /
in-game overlay split described in `docs/ui-split.md`.
