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
