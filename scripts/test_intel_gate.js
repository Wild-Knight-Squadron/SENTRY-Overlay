// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.98: Game.log-derived intel leaves the PC only with intel sharing on.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const LP = require("../src/renderer/log-parse");
const IntelStream = require("../src/renderer/intel-stream");
const Gate = require("../src/main/intel-gate");

// Rules exactly as served by parsepack 2026.10.10-1 (subset).
const RULES = [
  {
    "id": "intel:ship-nearby-atc",
    "regex": "<ATC_Reset_VehiclesBeingStoredCleared> ATC '([A-Z]{3,5}_[A-Za-z0-9_]+?)_(?:Ship)?ATCDataManager_\\d+' \\[(\\d+)\\]",
    "type": "ship-nearby",
    "via": "atc",
    "fields": {
      "className": 1,
      "atcEntityId": 2
    },
    "kind": "parse",
    "mode": "regex"
  },
  {
    "id": "intel:qt-route-plan",
    "regex": "<Calculate Route>.*Projected Start Location is (.+?) for route to destination ([A-Za-z0-9_-]+)",
    "type": "location",
    "via": "qt-route-plan",
    "fields": {
      "location": 1,
      "destination": 2
    },
    "kind": "parse",
    "mode": "regex"
  },
  {
    "id": "intel:party-leader-tagged-name",
    "regex": "(?:^|>)\\s*\\[([A-Za-z0-9]{1,10})\\]\\s+([A-Za-z0-9_-]{1,32}(?: [A-Za-z0-9_-]{1,32}){0,3})\\s+is now party leader\\.: \" \\[(\\d+)\\] to queue\\.",
    "type": "party",
    "via": "party-leader",
    "fields": {
      "nameTag": 1,
      "displayName": 2,
      "notificationId": 3,
      "action": "leader",
      "nameKind": "display"
    },
    "kind": "parse",
    "mode": "regex"
  },
  {
    "id": "intel:legacy-actor-kill",
    "regex": "CActor::Kill: '([^']+)' \\[(\\d+)\\] in zone '([^']+)' killed by '([^']+)' \\[(\\d+)\\] using '([^']+)' \\[Class ([^\\]]+)\\] with damage type '([^']+)'",
    "type": "kill",
    "via": "actor-death",
    "fields": {
      "victim": 1,
      "victimGEID": 2,
      "zone": 3,
      "killer": 4,
      "killerGEID": 5,
      "weapon": 6,
      "weaponClass": 7,
      "damageType": 8
    },
    "kind": "parse",
    "mode": "regex"
  },
  {
    "id": "intel:mission-notice",
    "regex": "Added notification \\\"(Contract Accepted|Contract Complete|Contract Failed|Contract Available|New Objective|Objective Complete|Objective Failed):\\s*(.+?): \\\" \\[(\\d+)\\] to queue",
    "type": "mission",
    "via": "mission-hud",
    "fields": {
      "stage": 1,
      "title": 2,
      "notificationId": 3
    },
    "kind": "parse",
    "mode": "regex"
  },
  {
    "id": "intel:friend-request",
    "regex": "(?:^|>)\\s*Friend Request: Add to Friends\\?: \" \\[(\\d+)\\] to queue\\.",
    "type": "social",
    "via": "friend-request",
    "fields": {
      "notificationId": 1,
      "action": "friend-request"
    },
    "kind": "parse",
    "mode": "regex"
  }
];
const pack = LP.compilePack({ hashId: "test-gate", chunks: [{ id: "parse", kind: "parse", rules: RULES }] });
const ctx = LP.createParseContext();
ctx.pack = pack;
const SHARD = "pub_test_10000001_1";
const LINES = [
  "<2026-10-10T01:00:00.000Z> [Notice] <ATC_Reset_VehiclesBeingStoredCleared> ATC 'RSI_Polaris_ShipATCDataManager_1' [860000000001] reset",
  "<2026-10-10T01:00:01.000Z> [Notice] <Calculate Route> Projected Start Location is Port Tressler for route to destination Stanton2_Orison",
  "<2026-10-10T01:00:02.000Z> [TAG1] Some Pilot is now party leader.: \" [7] to queue. New queue size: 1",
  "<2026-10-10T01:00:03.000Z> [Notice] <Actor Death> CActor::Kill: 'SynthPlayerA' [200000000111] in zone 'OOC_Stanton_2' killed by 'SynthPlayerB' [200000000222] using 'GUN_1' [Class GUN] with damage type 'Bullet'",
  "<2026-10-10T01:00:04.000Z> [Notice] <SHUDEvent_OnNotification> Added notification \"Contract Accepted: Deliver Cargo: \" [8] to queue.",
  "<2026-10-10T01:00:05.000Z> Friend Request: Add to Friends?: \" [9] to queue. New queue size: 1",
];
const events = [];
for (const line of LINES) {
  const c = LP.classifyLine(line, ctx, pack.ignore);
  // 0.1.124: only entries under 20 minutes old (by log time) are shared, so the
  // fixture lines are re-stamped as just written.
  for (const e of c.events || []) events.push({ ...e, shardId: SHARD, ts: Date.now(), logTs: Date.now() });
}
const kinds = new Set(events.map((e) => e.type));
for (const k of ["ship-nearby", "location", "party", "kill", "mission", "social"]) assert(kinds.has(k), `fixture emits ${k}`);

// Default: intel sharing is OFF in a fresh install.
const mainSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
assert(/\n\s*intelStreamEnabled:\s*false,/.test(mainSrc), "DEFAULT_SETTINGS.intelStreamEnabled must stay false");
assert.strictEqual(Gate.intelSharingOn({}), false);
assert.strictEqual(Gate.intelSharingOn({ intelStreamEnabled: false, sessionToken: "t" }), false);
assert.strictEqual(Gate.intelSharingOn({ intelStreamEnabled: true, sessionToken: "" }), false, "signed out = off");
assert.strictEqual(Gate.intelSharingOn({ intelStreamEnabled: "true", sessionToken: "t" }), false, "only a real true");
assert.strictEqual(Gate.intelSharingOn({ intelStreamEnabled: true, sessionToken: "t" }), true);

function harness(settings, shard) {
  const posts = [];
  const up = Gate.createIntelUploader({
    getSettings: () => settings,
    getShard: () => shard.value,
    normalizeBatch: (evs, opts) => IntelStream.normalizeBatch(evs, opts),
    post: (body) => { posts.push(body); return { ok: true }; },
    eager: true,
  });
  return { up, posts };
}

// 1) Sharing OFF (signed in, Game.log tail on): nothing is posted, nothing is queued.
{
  const settings = { intelStreamEnabled: false, sessionToken: "tok", gameLogEnabled: true };
  const shard = { value: SHARD };
  const { up, posts } = harness(settings, shard);
  up.forward(events, "gamelog");
  up.forward([{ type: "hostile", entityId: "1", shardId: SHARD }], "gamelog");
  up.flushPending();
  shard.value = "";
  up.forward(events, "gamelog");
  assert.strictEqual(posts.length, 0, "sharing off: no upload");
  assert.strictEqual(up.pendingCount(), 0, "sharing off: nothing queued for later");
}

// 2) Sharing ON: new kinds go out, local-only kinds never do.
{
  const settings = { intelStreamEnabled: true, sessionToken: "tok", gameLogEnabled: true };
  const { up, posts } = harness(settings, { value: SHARD });
  up.forward(events, "gamelog");
  assert.strictEqual(posts.length, 1);
  const sent = Gate.eventsFromUploadBody(posts[0]);
  const sentKinds = new Set(sent.map((e) => e.event_kind));
  for (const k of ["ship-nearby", "location", "party", "kill"]) assert(sentKinds.has(k), `sharing on sends ${k}`);
  assert(!sentKinds.has("mission") && !sentKinds.has("social"), "missions/friends stay on the PC");
  const ship = sent.find((e) => e.event_kind === "ship-nearby");
  assert.strictEqual(ship.ship_class, "RSI_Polaris");
  assert.strictEqual(ship.extra.atc_entity_id, "860000000001");
  const route = sent.find((e) => e.event_kind === "location" && e.extra && e.extra.destination);
  assert.strictEqual(route.extra.destination, "Stanton2_Orison");
  const lead = sent.find((e) => e.event_kind === "party");
  assert.strictEqual(lead.extra.name_tag, "TAG1");
  assert.strictEqual(lead.extra.display_name, "Some Pilot");
  const kill = sent.find((e) => e.event_kind === "kill");
  assert.strictEqual(kill.extra.killer, "SynthPlayerB");
  assert.strictEqual(kill.extra.victim, "SynthPlayerA");
  // No OS paths or machine names in the wire payload.
  assert(!/[A-Za-z]:\\\\Users\\\\|\/home\//.test(JSON.stringify(sent)));
}

// 3) Queued while shard unknown, then sharing turned OFF: the queue is dropped, never sent.
{
  const settings = { intelStreamEnabled: true, sessionToken: "tok", gameLogEnabled: false };
  const shard = { value: "" };
  const { up, posts } = harness(settings, shard);
  up.forward(events, "gamelog");
  assert.strictEqual(posts.length, 0);
  assert(up.pendingCount() > 0);
  settings.intelStreamEnabled = false;
  shard.value = SHARD;
  up.forward([], "gamelog");
  up.flushPending();
  settings.intelStreamEnabled = true;
  up.forward([], "gamelog");
  assert.strictEqual(posts.length, 0, "events queued before sharing went off are never sent");
}

// 4) Parsepack rule-hit counts for intel:* rules stay local with sharing off.
{
  const hits = { "intel:ship-nearby-atc": 3, "parse:party-member-join": 1 };
  assert.deepStrictEqual(Gate.filterHitsForSharing(hits, { intelStreamEnabled: false, sessionToken: "t" }), { "parse:party-member-join": 1 });
  assert.deepStrictEqual(Gate.filterHitsForSharing(hits, { intelStreamEnabled: true, sessionToken: "t" }), hits);
}

// 5) main.js wiring: the only intel-stream event POST is the gated uploader, and hits are filtered.
{
  const uploadSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "intel-upload.js"), "utf8");
  const posts = uploadSrc.match(/intel-stream\/events\/batch/g) || [];
  assert.strictEqual(posts.length, 1, "exactly one intel-stream batch POST site");
  assert.ok(mainSrc.includes("IntelUpload.intelUploadFetch"), "main.js calls IntelUpload.intelUploadFetch");
  assert.ok(mainSrc.includes("function intelUploadFetch"), "wrapper keeps the intelUploadFetch name");
  assert.ok(mainSrc.includes("IntelGate.createIntelUploader("), "uploader is wired in main.js");
  assert(mainSrc.includes("IntelGate.intelSharingOn(settings)"));
  assert(uploadSrc.includes(".acquire()"), "slot acquire lives on the upload path");
  assert(/function forwardIntelEvents\(events, source\) \{\n  if \(!IntelGate\.intelSharingOn\(settings\)\)/.test(mainSrc));
  assert(/IntelGate\.filterHitsForSharing\(hits, settings\)/.test(mainSrc), "onHits filters intel:* counts");
}

console.log("test_intel_gate ok — nothing leaves the PC with intel sharing off (default off)");
console.log("# done test_intel_gate.js");
