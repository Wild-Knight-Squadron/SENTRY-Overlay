// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// Debug window, staff debug APIs, and any client-side owner/staff gate are gone.
// Voluntary debug uploads stay available to everyone (off by default, per-type opt-in).
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const G = require("../src/renderer/wks-gate");
const R = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

assert.strictEqual(typeof G.isDebugOperator, "undefined", "no client-side owner/staff gate");
assert.ok(!Object.prototype.hasOwnProperty.call(G, "isDebugOperator"));

const contacts = R("src/renderer/contacts.js");
assert.ok(!contacts.includes("isDebugOperator"));
assert.ok(!contacts.includes("openOverlayDebug"));
assert.ok(!contacts.includes("btn-debug"));
assert.ok(!fs.existsSync(path.join(__dirname, "../src/renderer/debug-overlay.js")));
assert.ok(!fs.existsSync(path.join(__dirname, "../src/renderer/debug-overlay.html")));

const api = R("src/renderer/api.js");
assert.ok(!api.includes("isDebugOperator"));
assert.ok(!api.includes("/api/v1/overlay/debug/users"));
assert.ok(!api.includes("/api/v1/overlay/debug/events"));
assert.ok(!api.includes("/api/v1/overlay/debug/entities"));
assert.ok(!api.includes("/api/v1/overlay/debug/verbose-force"));
assert.ok(!api.includes("overlayVerboseForce"));
assert.ok(!api.includes("overlayDebugUsers"));

const main = R("src/main/main.js");
assert.ok(!main.includes("overlay-debug:open"));
assert.ok(!main.includes("createOverlayDebugWindow"));
assert.ok(!main.includes("debugOperatorCache"));
assert.ok(!main.includes("pollOverlayControl"));
assert.ok(!main.includes("/api/v1/overlay/control"));
assert.ok(!R("src/main/preload.js").includes("overlay-debug"));
assert.ok(!R("src/renderer/contacts.html").includes("btn-debug"));
assert.ok(!R("src/renderer/contacts.html").includes("hud-btn-debug"));

// Uploads: only the user's own opt-in.
assert.ok(/function verboseWanted\(\)[\s\S]{0,300}return settings\.gameLogDebugForward === true;/.test(main));
console.log("staff debug window and owner/staff client gate removed; debug uploads stay opt-in ok");
console.log("# done test_debug_operator_0115.js");
