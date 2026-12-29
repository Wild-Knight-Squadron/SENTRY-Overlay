// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// mission-member join/leave is shared behind the intel sharing
// switch (off by default). Game ids are named from the geid/name map when known.
const assert = require("assert");
const LP = require("../src/renderer/log-parse");
const IntelStream = require("../src/renderer/intel-stream");
const Gate = require("../src/main/intel-gate");
const SD = require("../src/main/settings-defaults");

const SHARD = "pub_test_10000001_1";
const iso = (ms) => new Date(ms).toISOString();
const line = (ms, kind, geid) => `<${iso(ms)}> [Notice] <${kind}> Received ${kind} push message for: mission_id 11111111-2222-4333-8444-555555555555 - player_id ${geid} [Team_GameServices][Missions]`;
const now = Date.now();
const events = (extra) => [
  ...LP.parseLine(line(now - 1000, "PlayerJoined", "200000000003"), LP.createParseContext()),
  ...LP.parseLine(line(now - 500, "PlayerLeft", "200000000004"), LP.createParseContext()),
].map((e) => ({ ...e, ...(extra || {}) }));
const names = { "200000000003": "SynthWing42" };
const lookup = (g) => names[g] || "";

function run(settings, evs) {
  const posts = [];
  const up = Gate.createIntelUploader({
    getSettings: () => settings,
    getShard: () => SHARD,
    normalizeBatch: (b, o) => IntelStream.normalizeBatch(b, { ...o, validHandle: LP.isPlausibleHandle }),
    post: (batch) => { posts.push(...Gate.eventsFromUploadBody(batch)); return { ok: true }; },
    eager: true,
  });
  up.forward(Gate.resolveMissionMembers(Gate.firstHandOnly(evs), lookup), "gamelog");
  return posts;
}

// Off by default.
assert.ok(SD.STAY_OFF.includes("intelStreamEnabled"));
assert.strictEqual(run({ gameLogEnabled: true }, events()).length, 0, "nothing sent with sharing off");
assert.strictEqual(run({ intelStreamEnabled: false, sessionToken: "t" }, events()).length, 0);

// On: shared, named where the map knows the game id, otherwise the game id only.
const sent = run({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }, events());
const rows = sent.filter((r) => r && r.event_kind === "mission-member");
assert.strictEqual(rows.length, 2);
const join = rows.find((r) => r.extra && r.extra.action === "join");
const leave = rows.find((r) => r.extra && r.extra.action === "leave");
assert.deepStrictEqual([join.handle, join.player_geid], ["SynthWing42", "200000000003"]);
assert.deepStrictEqual([leave.handle, leave.player_geid], ["", "200000000004"]);
assert.ok(!JSON.stringify(rows).includes("11111111-2222"), "mission id never leaves the PC");

// Archive / history lines are never shared live, even with a fresh time.
assert.strictEqual(run({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }, events({ archive: true, history: true })).length, 0);
assert.strictEqual(run({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }, events({ history: true })).length, 0);
// Old lines (over 20 minutes) are not shared.
const old = events().map((e) => ({ ...e, ts: now - 30 * 60 * 1000 }));
assert.strictEqual(run({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }, old).length, 0);

// The name map never invents a handle from a field name.
assert.deepStrictEqual(Gate.resolveMissionMembers([{ type: "mission-member", playerGEID: "1" }], () => "")[0].handle, undefined);
console.log("mission-member sharing ok");
console.log("# done test_mission_member_share.js");
