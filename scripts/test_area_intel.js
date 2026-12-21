// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createAreaIntel } = require("../src/main/area-intel");
const { createContactBook } = require("../src/main/contacts");

const a = createAreaIntel();
a.note({ type: "ship-nearby", className: "RSI_Polaris", atcEntityId: "1", ts: 1 });
a.note({ type: "ship-nearby", className: "RSI_Polaris", atcEntityId: "1", ts: 2 }); // same ATC: counted once
a.note({ type: "ship-nearby", className: "RSI_Polaris", atcEntityId: "2", ts: 3 });
a.note({ type: "party", displayName: "Some Pilot", nameTag: "TAG1", action: "leader", ts: 4 });
a.note({ type: "location", via: "qt-route-plan", location: "Port Tressler", destination: "Stanton2_Orison", ts: 5 });
a.note({ type: "kill", killer: "SynthPlayerB", victim: "SynthPlayerA", weapon: "GUN_1", ts: 6 });
const s = a.snapshot();
assert.strictEqual(s.ships[0].className, "RSI_Polaris");
assert.strictEqual(s.ships[0].label, "RSI Polaris", "nearby ships carry a readable derived label");
assert.strictEqual(s.ships[0].count, 2);
assert.strictEqual(s.names[0].nameTag, "TAG1");
assert.strictEqual(s.route.destination, "Stanton2_Orison");
assert.strictEqual(s.hostile[0].actor, "SynthPlayerB");

// Wired into the contact book, local only (not written to contacts.json).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-area-"));
const book = createContactBook({ userData: dir });
book.ingest([{ type: "ship-nearby", className: "AEGS_Idris", atcEntityId: "9", ts: 1 }, { type: "mission", stage: "Contract Accepted", ts: 2 }]);
assert.strictEqual(book.areaIntel().ships[0].className, "AEGS_Idris");
const saved = fs.existsSync(path.join(dir, "contacts.json")) ? fs.readFileSync(path.join(dir, "contacts.json"), "utf8") : "";
assert(!saved.includes("AEGS_Idris"), "area intel is not persisted");
book.clear();
assert.strictEqual(book.areaIntel().ships.length, 0);
console.log("test_area_intel ok");
console.log("# done test_area_intel.js");
