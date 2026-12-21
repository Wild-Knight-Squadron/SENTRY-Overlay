// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// Data view: "Show inputs from all shards" (display filter only, off by default).
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const DV = require("../src/renderer/data-view");
const DS = require("../src/main/data-status");

const src = (handle, same, extra) => ({ handle, you_subscribed: true, overlay_active: true, same_shard: same, ...(extra || {}) });
const sources = [src("SynthAlice", true), src("SynthBob", false), src("SynthCara", true, { overlay_active: false }), src("SynthDan", false, { force_enable: true })];
const history = [{ handle: "SynthOld", online: false }, { handle: "SynthAlice", online: true }];
const merged = DV.mergeSharers(sources, history);
const names = (rows) => rows.map((r) => r.handle).sort();

// Off (default): same-server senders only. History-only rows have no server info -> hidden.
{
  const f = DV.filterSharersByShard(merged, { showAll: false, shardKnown: true });
  assert.deepStrictEqual(names(f.rows), ["SynthAlice", "SynthCara"]);
  assert.strictEqual(f.hidden, 3, "SynthBob, SynthDan (force receive) and the history-only row");
}
// On: everything, nothing hidden.
{
  const f = DV.filterSharersByShard(merged, { showAll: true, shardKnown: true });
  assert.strictEqual(f.rows.length, merged.length);
  assert.strictEqual(f.hidden, 0);
}
// Own server not known yet: nothing to compare against, so nothing is hidden.
assert.strictEqual(DV.filterSharersByShard(merged, { showAll: false, shardKnown: false }).rows.length, merged.length);
// A source with no same_shard field (older API) is kept.
assert.deepStrictEqual(DV.filterSharersByShard([{ handle: "SynthX" }], { showAll: false, shardKnown: true }).rows.length, 1);
// Missing options default to the filtered view; bad input is safe.
assert.deepStrictEqual(DV.filterSharersByShard(null).rows, []);
assert.strictEqual(DV.filterSharersByShard(merged).rows.length, 2);
// Input list is not modified.
assert.strictEqual(merged.length, 5);

// Rendered Inputs list (sharedHtml) follows the setting, and the empty state explains itself.
{
  const st = DV.state;
  st.settings = { signedIn: true, intelStreamEnabled: true, groupSharersByOrg: false, sharersOnlineOnly: false };
  st.presence = { sources, destinations: [], me: { handle: "SynthPilotA", shard_id: "pub_use1b_1_1" } };
  st.history = { shared_from: history, shared_to: [] };
  st.status = { shared: {}, inputs: {} };
  const off = DV.sharedHtml();
  assert.ok(off.includes("sharer:synthalice") && off.includes("sharer:synthcara"), "same-server rows listed");
  assert.ok(!off.includes("sharer:synthbob") && !off.includes("sharer:synthdan") && !off.includes("sharer:synthold"), "other-server rows hidden by default");
  st.settings.showAllShardInputs = true;
  const on = DV.sharedHtml();
  for (const h of ["synthalice", "synthbob", "synthcara", "synthdan", "synthold"]) assert.ok(on.includes(`sharer:${h}`), `${h} listed when all shards shown`);
  // Everyone is on another server: say so instead of "No one shares with you yet."
  st.settings.showAllShardInputs = false;
  st.presence.sources = [src("SynthBob", false)];
  st.history.shared_from = [];
  const empty = DV.sharedHtml();
  assert.ok(empty.includes("No one on your server shares with you right now"), "empty state names the filter");
  assert.ok(empty.includes("Show inputs from all shards"), "empty state points at the checkbox");
  assert.strictEqual(DV.presenceView().hidden, 1);
  // Online only still combines with the server filter.
  st.presence.sources = [src("SynthAlice", true, { overlay_active: false }), src("SynthZed", true)];
  st.settings.sharersOnlineOnly = true;
  assert.deepStrictEqual(names(DV.presenceView().rows), ["SynthZed"]);
  // Shard not known yet: nothing hidden.
  st.presence = { sources: [src("SynthBob", false)], destinations: [], me: {} };
  st.settings.sharersOnlineOnly = false;
  assert.strictEqual(DV.presenceView().rows.length, 1);
}

// Counters are not touched by the display filter: events from a hidden sender still count.
{
  const store = DS.createStore();
  DS.noteShared(store, "SynthBob", true, ["gamelog"]);
  DS.noteShared(store, "SynthBob", false, ["gamelog"]);
  assert.strictEqual(store.shared.synthbob.today, 2);
  assert.strictEqual(store.shared.synthbob.shown, 1);
  assert.strictEqual(store.shared.synthbob.filtered, 1);
}

// Setting: off by default, persisted and normalized with the other Data view prefs.
{
  const main = read("src/main/main.js");
  assert.ok(/showAllShardInputs: false,/.test(main), "default off");
  assert.ok(main.includes("settings.showAllShardInputs = settings.showAllShardInputs === true;"), "normalized on load");
  assert.ok(main.includes("next.showAllShardInputs = next.showAllShardInputs === true;"), "normalized on save");
  const html = read("src/renderer/intel-streams.html");
  assert.ok(html.includes('id="df-all-shards"') && html.includes("Show inputs from all shards"), "checkbox in Inputs");
  assert.ok(html.indexOf('id="df-all-shards"') < html.indexOf('id="df-shared"'), "above the shared list");
  assert.ok(!/id="df-all-shards"[^>]*checked/.test(html), "unchecked in markup");
  const js = read("src/renderer/data-view.js");
  assert.ok(js.includes("persist({ showAllShardInputs: e.target.checked })"), "checkbox saves the setting");
}

console.log("data view shard inputs ok");
console.log("# done test_data_view_shard_inputs.js");
