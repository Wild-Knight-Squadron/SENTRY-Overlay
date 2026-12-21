// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// Ticket 1170 [BUG-138-07]: remove the Kill feed option from the Data Flow diagram.
// Regression tests:
// - LOCAL_INPUTS / localInputRow / pop-out sections carry no kill_feed row.
// - animateDeltas pulse list and onValve persist branches no longer mention kill_feed.
// - A stored localSourceValves.kill_feed = false still loads (old settings files keep working)
// but never hides kill events: kill events are NOT filtered by that stored value,
// while nearby_ships and hud valves still behave as before.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const DV = require("../src/renderer/data-view");
const CO = require("../src/renderer/contact-origin");
const main = read("src/main/main.js");

// 1. No kill_feed input row anywhere in the Data Flow diagram list.
assert.ok(!DV.LOCAL_INPUTS.some((d) => d.id === "kill_feed"), "LOCAL_INPUTS has no kill_feed entry");
assert.ok(!/id:\s*"kill_feed"/.test(main), "no kill_feed row definition left");
for (const id of ["gamelog", "party", "reader", "global_chat", "hud", "nearby_ships"]) {
  assert.ok(DV.LOCAL_INPUTS.some((d) => d.id === id), `${id} row kept`);
}
// The valve row model must never emit a kill_feed tile: a stale stored valve is ignored.
const staleRow = DV.localInputRow("kill_feed", { localSourceValves: { kill_feed: false } }, {}, 1000);
assert.ok(staleRow.on === true, "stale kill_feed valve never shows an off tile");
assert.ok(!/Off: not added to your lists/.test(staleRow.reason), "stale valve never reports an off reason");

// 2. The removed tile leaves no pipe, pulse or valve handler behind.
{
  const dv = read("src/renderer/data-view.js");
  // animateDeltas loop list.
  assert.ok(!/"kill_feed"/.test(dv.split("function animateDeltas")[1].split("function ")[0]), "animateDeltas does not pulse kill_feed");
  // onValve persistence branch keeps nearby_ships only.
  const onValve = dv.split("async function onValve")[1].split("\nfunction ")[0];
  assert.ok(!/kill_feed/.test(onValve), "onValve has no kill_feed branch");
  assert.ok(onValve.includes("nearby_ships"), "nearby_ships valve branch kept");
  // wireFlow builds links from rendered rows only: no separate edge list for kill_feed.
  assert.ok(!/kill_feed/.test(dv.split("function wireFlow")[1].split("function animateDeltas")[0]), "wireFlow has no kill_feed reference");
}

// 3. The valve normalizer in main.js drops the retired kill_feed key on load and save,
// but still accepts the key in saved files (normalizeValves copies only false).
{
  const fn = main.split("function normalizeValves(raw, keys) {")[1].split("\n}")[0];
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(`var out = (function normalizeValves(raw, keys) {${fn}\n});`, sandbox);
  const norm = sandbox.out;
  // vm-created objects have a different realm prototype: compare via join.
  const shape = (o) => Object.keys(o).sort().map((k) => `${k}:${o[k]}`).join(",");
  assert.strictEqual(shape(norm({ hud: false, nearby_ships: false, kill_feed: false }, ["hud", "nearby_ships"])),
    "hud:false,nearby_ships:false", "stored kill_feed key is dropped, others survive");
  assert.strictEqual(shape(norm({ kill_feed: false }, ["hud", "nearby_ships"])), "", "old file with only kill_feed loads clean");
  assert.strictEqual(shape(norm(null, ["hud"])), "", "missing book is fine");
}
// Load and save both normalize with the reduced key list.
assert.strictEqual((main.match(/normalizeValves\(settings\.localSourceValves, \["hud", "nearby_ships"\]/g) || []).length, 1, "load path uses hud + nearby_ships only");
assert.strictEqual((main.match(/normalizeValves\(next\.localSourceValves, \["hud", "nearby_ships"\]/g) || []).length, 1, "save path uses hud + nearby_ships only");
assert.ok(!main.includes('"hud", "nearby_ships", "kill_feed"'), "no kill_feed in either normalizeValves call");

// 4. The ingest filter: a stored kill_feed = false no longer hides kill events.
// localValveOn is sliced from main.js and driven with the real contact-origin mapper.
{
  const fn = main.split("function localValveOn(origin) {")[1].split("\n}")[0];
  const sandbox = { settings: { localSourceValves: { hud: false, kill_feed: false, nearby_ships: false } } };
  vm.createContext(sandbox);
  vm.runInContext(`var on = (function localValveOn(origin) {${fn}\n});`, sandbox);
  const on = sandbox.on;
  assert.strictEqual(on("kill_feed"), true, "kill events are no longer hidden by the retired valve");
  assert.strictEqual(on("hud"), false, "hud valve still hides hud events");
  assert.strictEqual(on("nearby_ships"), false, "nearby ships valve still hides nearby ships");
  assert.strictEqual(on("party"), true, "party valve untouched");
  // The events a user actually sees map through originOf before the valve check.
  assert.strictEqual(CO.originOf({ type: "kill", handle: "SynthPilotA" }), "kill_feed");
  assert.strictEqual(on(CO.originOf({ type: "kill", handle: "SynthPilotA" })), true, "SynthPilotA kill survives a stale stored kill_feed = false");
  assert.strictEqual(CO.originOf({ type: "ship-nearby", handle: "Synth001", origins: ["nearby_ships"] }), "nearby_ships");
  assert.strictEqual(on(CO.originOf({ type: "ship-nearby", handle: "Synth001", origins: ["nearby_ships"] })), false, "nearby ships valve still filters");
  sandbox.settings = {};
  assert.strictEqual(on("kill_feed"), true, "default is on with an empty book");
}

console.log("test_1170_remove_kill_feed: ok");
console.log("# done test_1170_remove_kill_feed.js");
