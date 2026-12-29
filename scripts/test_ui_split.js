// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const note = read("docs/ui-split.md");
for (const phrase of [
  "control panel",
  "second monitor",
  "Dedicated game overlay",
  "Unlock",
  "Drag and snap",
  "Lock",
  "Per-widget opacity",
  "per monitor and resolution",
  "Wayland",
  "Windows",
]) {
  assert.ok(note.toLowerCase().includes(phrase.toLowerCase()), `docs/ui-split.md missing: ${phrase}`);
}
assert.ok(/name[- ]reader/i.test(note), "design note must mention the name reader");

const contactsHtml = read("src/renderer/contacts.html");
assert.ok(contactsHtml.includes("Control panel"), "main chrome names the control panel");
assert.ok(contactsHtml.includes("id=\"hud-overlay-chip\""));
assert.ok(contactsHtml.includes("aria-label=\"Game overlay disabled\""), "accessible Overlay chip label kept");
assert.ok(contactsHtml.includes("SENTRY Overlay — Control panel"));

const contactsJs = read("src/renderer/contacts.js");
assert.ok(contactsJs.includes("this window stays visible"), "Overlay chip tooltip distinguishes the game overlay from this window");
// 0.1.137 (ticket 1004): the chip has a third waiting state; the enabled and
// disabled accessible names are unchanged and the waiting name is included.
assert.ok(contactsJs.includes("ariaLabel: \"Game overlay enabled\""), "accessible names unchanged");
assert.ok(contactsJs.includes("ariaLabel: \"Game overlay disabled\""), "accessible names unchanged");
assert.ok(contactsJs.includes("Waiting for Star Citizen"), "waiting accessible name added");

const settingsHtml = read("src/renderer/settings.html");
assert.ok(settingsHtml.includes(">Keep control panel on top<"), "Options label is Keep control panel on top");
assert.ok(settingsHtml.includes("second monitor"));
assert.ok(settingsHtml.includes("away from the game"));
assert.ok(!settingsHtml.includes("Keep the Overlay window always on top"));

const usage = read("docs/USAGE.md");
assert.ok(usage.includes("docs/ui-split.md"));
assert.ok(usage.includes("control panel"));
assert.ok(!usage.includes("Opt-in, off by default, **Windows-only**."), "USAGE no longer calls the in-game overlay Windows-only");

const linux = read("docs/LINUX.md");
assert.ok(linux.includes("docs/ui-split.md"));
assert.ok(linux.includes("HWND attach") && linux.includes("Windows-only"));

console.log("ok test_ui_split.js");
console.log("# done test_ui_split.js");
