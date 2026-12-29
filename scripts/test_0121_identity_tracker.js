// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// 0.1.121 Data view: Identity tracker with nested Players/Ships, Global Identity
// Mapping tile, no uploads roll-up, no separate own-name switch.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const DS = require("../src/main/data-status");
const DV = require("../src/renderer/data-view");

// Hub counters: per kind, per source, ev/min over the last 60 s.
let t = 1000000;
const st = DS.createStore(() => t);
DS.noteHub(st, "players", "gamelog", 3);
DS.noteHub(st, "players", "global_chat", 2);
DS.noteHub(st, "ships", "nearby_ships", 1);
t += 61000;
DS.noteHub(st, "players", "shared", 1);
const r = DS.hubRates(st);
assert.strictEqual(r.players.perMin, 1, "old events age out of ev/min");
assert.strictEqual(r.players.total, 6);
assert.deepStrictEqual(r.players.bySource, { gamelog: 3, global_chat: 2, shared: 1 });
assert.strictEqual(r.ships.perMin, 0);
assert.strictEqual(DS.hubKind({ type: "ship-nearby" }), "ships");
assert.strictEqual(DS.hubKind({ type: "kill" }), "players");

// Geid map counters.
DS.noteGeidMap(st, "pushed", 4);
DS.noteGeidMap(st, "received", 0);
DS.noteGeidMap(st, "received", 2);
assert.deepStrictEqual([st.geidMap.pushed, st.geidMap.received], [4, 2]);
assert.ok(st.geidMap.pushedAt && st.geidMap.receivedAt);

// Tracker model.
const m = DV.trackerModel({}, { hub: r, identity: { noHandle: 3 } }, { players: 5, ships: 2 });
assert.strictEqual(m.entities, 10, "entities include game-ID-only players");
assert.strictEqual(m.noHandle, 3);
assert.strictEqual(m.perMin, 1);
assert.strictEqual(m.players.sources[0].id, "gamelog");
assert.strictEqual(m.players.sources.find((x) => x.id === "shared").perMin, 1);
assert.strictEqual(DV.trackerModel({ listValves: { ships: false } }, {}, {}).ships.on, false);

// Global Identity Mapping: off by default, real counts only.
assert.strictEqual(DV.GEID_TEXT.map.label, "Global Identity Mapping");
assert.ok(!DV.GEID_TEXT.self, "own-name output removed");
// 0.1.122: GIM tile models moved to gimModel (see test_0122).

// Upload status now lives on destinations.
assert.deepStrictEqual(DV.uploadStatus({}, { uploads: { state: "error", queued: 4 } }), { on: false, error: "", queued: 0, fix: "", last: 0 });
const us = DV.uploadStatus({ intelStreamEnabled: true }, { uploads: { state: "error", reason: "x", queued: 4 } });
assert.strictEqual(us.error, "x");
assert.strictEqual(us.queued, 4);
assert.strictEqual(us.fix, "retry-uploads");
assert.ok(!DV.uploadsRow, "uploads roll-up removed");

// HTML: tracker hub lives inside the core; no lists/uploads tiles; GIM at the bottom.
const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "intel-streams.html"), "utf8");
const core = html.slice(html.indexOf('id="df-core"'), html.indexOf('aria-label="Outputs"'));
assert.ok(/IDENTITY TRACKER/.test(core) && /id="df-hub"/.test(core));
assert.ok(!/df-lists/.test(html));
const dvSrc = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "data-view.js"), "utf8");
assert.ok(!/Intel sharing · SENTRY uploads/.test(dvSrc));
assert.ok(!/"geid:self"/.test(dvSrc));
assert.ok(/confirmOnce\("Turn on intel sharing\?/.test(dvSrc), "sharing still needs a confirm");
console.log("test_0121_identity_tracker OK");

// Item 5: ev/min per tile from real deltas; "off" when the valve is off; lookups session total.
{
  const DV2 = require("../src/renderer/data-view");
  let w = DV2.updateRates({}, { gamelog: 10, lookups: 2 }, 0);
  assert.strictEqual(DV2.rateOf(w, "gamelog"), 0, "first sample is a baseline, not activity");
  w = DV2.updateRates(w, { gamelog: 15, lookups: 2 }, 1000);
  assert.strictEqual(DV2.rateOf(w, "gamelog"), 5);
  assert.strictEqual(DV2.epmText({ id: "lookups", valve: false }, w), "0 ev/min", "idle = 0");
  assert.strictEqual(DV2.epmText({ id: "gamelog", on: false }, w), "off");
  assert.strictEqual(DV2.epmText({ id: "dest:group:x", on: true, state: "idle" }, DV2.updateRates({ "dest:group:x": { prev: 0, ev: [] } }, { "dest:group:x": 4 }, 1)), "0 ev/min", "offline destination gets 0");
  w = DV2.updateRates(w, { gamelog: 15 }, 62000);
  assert.strictEqual(DV2.rateOf(w, "gamelog"), 0, "ages out after a minute");
  // 0.1.140 (READER-1, ticket 1422): the readerDebug row is gone; the debug
  // counter bookkeeping is exercised through a remaining debug key.
  const c = DV2.rateCounters({ lookups: { total: 7 }, uploads: { today: 3 }, debug: { healthTelemetry: { sent: 2 } }, geidMap: { pushed: 1, received: 1 } },
    { destinations: [{ entity_type: "organization", id: "WKS" }] });
  assert.deepStrictEqual([c.lookups, c["dest:organization:WKS"], c["debug:all"], c["geid:map"]], [7, 3, 2, 2]);
  const ds = DS.createStore(() => 5);
  DS.noteLookup(ds); DS.noteLookup(ds);
  assert.deepStrictEqual(ds.lookups, { total: 2, last: 5 });
  console.log("test_0121 item 5 OK");
}

// Items 6 + 7: no Local chat input; Name reader is the parent of its screen sources.
{
  const CO = require("../src/renderer/contact-origin");
  const NP = require("../src/renderer/name-parse");
  const DV3 = require("../src/renderer/data-view");
  assert.ok(!CO.ORIGINS.includes("local_chat"));
  assert.deepStrictEqual(CO.clean(["local_chat"]), ["hud"], "old clients' local_chat is tolerated as hud");
  assert.strictEqual(CO.originOf({ source: "reader", channel: "party" }), "hud");
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "data-view.js"), "utf8");
  assert.ok(!/local_chat|Local chat/.test(src));
  assert.ok(!/LOCAL\b/.test(fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "name-parse.js"), "utf8")));
  void NP;
  const off = { scannerEnabled: false, includeGlobalChatContacts: true };
  const kid = DV3.localInputRow("global_chat", off, {});
  assert.strictEqual(kid.state, "off"); assert.strictEqual(kid.locked, true, "parent off turns children off");
  assert.strictEqual(DV3.localInputRow("hud", off, {}).state, "off");
  const on = { scannerEnabled: true, includeGlobalChatContacts: true, localSourceValves: { hud: false } };
  assert.strictEqual(DV3.localInputRow("global_chat", on, {}).state, "ok");
  assert.strictEqual(DV3.localInputRow("hud", on, {}).on, false, "child keeps its own valve");
  const par = DV3.localInputRow("reader", on, { inputs: { global_chat: { today: 3 }, hud: { today: 2 } } });
  assert.strictEqual(par.today, 5);
  assert.strictEqual(DV3.rateCounters({ inputs: { global_chat: { today: 3 }, hud: { today: 2 } } }).reader, 5);
  console.log("test_0121 items 6+7 OK");
  console.log("# done test_0121_identity_tracker.js");
}
