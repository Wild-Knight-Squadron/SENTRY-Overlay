// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.120: Sources field, org activity chips, picker, share history, idle outputs,
// geid wording, collapse, per-card pop-outs, debug counts.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
global.window = undefined;
const DV = require("../src/renderer/data-view.js");
const OA = require("../src/renderer/org-activities.js");
const DS = require("../src/main/data-status.js");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

// 1. Source chip is a field, never prepended to handle / ship name.
const contacts = read("src/renderer/contacts.js");
const contactsHud = read("src/renderer/contacts-hud.js");
assert.ok(!/\$\{row\.provChip \|\| ""\}(<strong>|\$\{playerAvatarHtml|\$\{escapeHtml\(row\.shipClass)/.test(contacts + contactsHud), "no chip before name");
assert.ok(/col\.id === "sources"\) return `<td class="cell-sources">/.test(contacts), "Sources column renders chip");
assert.ok(/if \(col\.id === "sources"\) \{ const chip = sourcesCellHtml/.test(contactsHud), "HUD follows field order");

// 2. Activity colors: unique, reds/greens/blues.
const colors = Object.values(OA.ACTIVITIES).map((a) => a.color);
assert.strictEqual(new Set(colors).size, colors.length, "unique colors");
assert.strictEqual(OA.ACTIVITIES.Piracy.tone, "bad");
assert.strictEqual(OA.ACTIVITIES.Medical.tone, "good");
assert.strictEqual(OA.ACTIVITIES.Trading.tone, "neutral");
assert.deepStrictEqual(OA.fromRecord({ activities: ["Piracy", "bounty_hunting"] }), ["Piracy", "Bounty Hunting"]);
assert.deepStrictEqual(OA.fromRecord({ profile: { primary_activity: "Medical", secondary_activity: "Security" } }), ["Medical", "Security"]);
assert.ok(OA.chipsHtml(["Piracy"]).includes("act-bad"));
assert.strictEqual(Object.keys(OA.ACTIVITIES).length, 14);

// 4. Picker: groups go by name, duplicates detected.
assert.deepStrictEqual(DV.allowTarget({ type: "group", id: "12", label: "Joint Task Force: Aegis" }), { type: "group", ident: "Joint Task Force: Aegis", label: "Joint Task Force: Aegis" });
assert.strictEqual(DV.allowTarget({ type: "organization", id: "WKS", label: "Wild Knight Squadron" }).ident, "WKS");
assert.ok(DV.hasDestination([{ entity_type: "group", handle: "Joint_Task_Force:_Aegis" }], "group", "Joint Task Force: Aegis"));
assert.ok(!DV.hasDestination([{ entity_type: "citizen", handle: "synthbob" }], "organization", "synthbob"));
assert.ok(DV.kindMark("group").includes("group") && DV.kindMark("organization").includes("org"));

// 5. Share history merged, online first then A-Z.
const merged = DV.mergeSharers([{ handle: "SynthZed", overlay_active: false, you_subscribed: true }], [{ handle: "SynthAmy", online: true }, { handle: "synthbob", online: false }, { handle: "synthzed", online: false }]);
assert.deepStrictEqual(merged.map((m) => m.handle.toLowerCase()), ["synthamy", "synthbob", "synthzed"]);
assert.ok(merged[0].historyOnly && !merged[2].historyOnly);

// 6. Idle when nobody would receive.
const dests = [{ entity_type: "organization", allowed: true, overlay_active_count: 0, same_shard_count: 0 }];
// 0.1.121: the uploads roll-up tile is gone; status moved to destinations (see test_0121).
void dests;

// 7. geid wording is plain.
assert.ok(!/geid/i.test(DV.GEID_TEXT.map.label));
assert.ok(/game ID/.test(DV.GEID_TEXT.map.tip));

// 9. Pop-outs only where there is something beyond the valve.
// 0.1.138 (ticket 1170): kill_feed is not a local input row any more.
for (const id of ["hud", "nearby_ships"]) assert.ok(!DV.hasOptions(id), id);
for (const id of ["gamelog", "reader", "global_chat", "party"]) assert.ok(DV.hasOptions(id), id);
assert.deepStrictEqual(DV.popSections("geid:self", {}, {}), []);
assert.deepStrictEqual(DV.popSections("lookups", {}, {}), []);
assert.ok(DV.popSections("sharer:synthbob", {}, { sources: [{ handle: "synthbob", same_shard: false }] }).includes("force"));
assert.ok(!DV.popSections("sharer:synthbob", {}, { sources: [{ handle: "synthbob", same_shard: true }] }).includes("force"));
assert.ok(DV.popSections("org:WKS", {}, {}).includes("filters"));
assert.deepStrictEqual(DV.popSections("uploads", {}, {}), []);
assert.ok(DV.popSections("debug:all", {}, {}).includes("debug-types"));

// 10. Debug rows: real counts; off shows no counts.
// 0.1.140 (READER-1, ticket 1422): the readerDebug row is gone; the generic
// debug-row bookkeeping is exercised through a remaining debug key.
const st = DS.createStore(() => 1000);
DS.noteDebug(st, "healthTelemetry", { sent: 4 });
DS.noteDebug(st, "healthTelemetry", { error: "HTTP 500" });
const row = DS.debugRowState(true, st.debug.healthTelemetry, 2);
assert.deepStrictEqual([row.sent, row.errors, row.queued, row.state], [4, 1, 2, "warn"]);
assert.deepStrictEqual(DS.debugRowState(false, st.debug.healthTelemetry, 9), { on: false, state: "off" });
const off = DV.debugMeta("healthTelemetry", { healthTelemetry: false }, { debug: { healthTelemetry: row } });
assert.deepStrictEqual(off, { state: "off", meta: "off", reason: "" });
assert.ok(/4 sent this session · last .* · 2 queued · 1 error/.test(DV.debugMeta("healthTelemetry", { healthTelemetry: true }, { debug: { healthTelemetry: row } }).meta));

// 8. Collapse: debug group expanded by default, state remembered (setting).
DV.state.settings = { dataCollapsed: {} };
const main = read("src/main/main.js");
assert.ok(/dataCollapsed: \{\}/.test(main) && /function normalizeCollapsed/.test(main));
console.log("0.1.120 data fixes ok");
console.log("# done test_0120_data_fixes.js");
