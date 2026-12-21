// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
assert.ok(main.includes("SENTRY_OVERLAY_UI_FIXTURE === \"1\" && settings && settings.uiFixture"), "resolveOrgAvatar honors uiFixture only with env");
assert.ok(main.includes("delete next.uiFixture"), "settings:set strips uiFixture from the renderer patch");
assert.ok(main.includes("delete settings.uiFixture"), "loadSettings drops uiFixture without the env");
assert.ok(main.includes("delete out.uiFixture"), "uiFixture is not written to disk");
assert.ok(main.includes("process.env.SENTRY_OVERLAY_UI_FIXTURE !== \"1\""), "fixture module stays env-gated");

const fixture = fs.readFileSync(path.join(__dirname, "../src/main/ui-fixture.js"), "utf8");
assert.ok(fixture.includes("settings.uiFixture = true"));
assert.ok(fixture.includes("SENTRY_OVERLAY_UI_FIXTURE"));

console.log("fixture gate tests ok");
console.log("# done test_fixture_gate.js");
