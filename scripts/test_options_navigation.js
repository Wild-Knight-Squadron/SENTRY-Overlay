// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const V = require("../src/renderer/contact-views");
const read = (file) => fs.readFileSync(path.join(__dirname, "../src/renderer", file), "utf8");
const html = read("settings.html");

// Every navigation destination has exactly one live panel, including keyboard shortcuts.
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
assert.equal(new Set(ids).size, ids.length);
const tabs = [...html.matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1]);
for (const tab of tabs) {
  assert.ok(ids.includes("panel-" + tab));
  assert.ok(html.includes('aria-labelledby="tab-' + tab + '"'));
}
for (const [, jump] of html.matchAll(/data-jump="([^"]+)"/g)) assert.ok(tabs.includes(jump));
assert.ok(html.indexOf('src="contact-views.js') < html.indexOf('src="options.js'));
assert.ok(html.includes('id="options-search"'));
assert.ok(read("contacts-quickbar.js").includes('openSettings("table")'));
assert.ok(read("contacts.js").includes('workspace?.sync(next.contactWorkspace)'));

// Editing one rail while a view has custom rules must leave the view intact.
const saved = V.defaults();
saved.views[0].name = "SynthWing";
saved.views[0].filters = V.group("all", V.rule("party"), V.rule("rep", "lt", "30"));
const original = structuredClone(saved);
const normalizedDefaults = V.normalize(saved).views;
let state = V.applyPatch(saved, { selected: "party" });
for (const patch of [{ flight: "ships" }, { desktop: "split" }, { timeout: 300 }, { limit: 7 }, { links: false }, { main: false }]) {
  state = V.applyPatch(state, patch);
}
assert.deepEqual(state.views, normalizedDefaults);
assert.equal(state.selected, "party");
const updated = V.applyPatch(state, { visibility: { id: "party", show: true } });
assert.deepEqual(updated.views[0], { ...normalizedDefaults[0], show: true });
assert.deepEqual(updated.views.slice(1), normalizedDefaults.slice(1));
assert.deepEqual(V.applyPatch(updated, { visibility: { id: "deleted", show: true } }), updated);
assert.deepEqual(V.applyPatch(updated, { visibility: { id: "party", show: "false" } }), updated);
assert.deepEqual(saved, original);
assert.deepEqual(V.normalize(JSON.parse(JSON.stringify(updated))), updated);
assert.deepEqual([updated.flight, updated.desktop, updated.timeout, updated.limit, updated.links, updated.main],
  ["ships", "split", 300, 7, false, false]);
assert.equal(V.applyPatch(updated, { limit: 999 }).limit, V.defaults().limit);
assert.equal(V.applyPatch(updated, { selected: "deleted" }).selected, "");
console.log("# done test_options_navigation.js");
