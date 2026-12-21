// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 2026-10-18: rules added from the review of uploaded unknown Game.log lines.
// All sample lines are sanitized: player names, GEIDs, entity ids and mission ids are made up.
const assert = require("assert");
const LP = require("../src/renderer/log-parse");
const IntelStream = require("../src/renderer/intel-stream");
const Gate = require("../src/main/intel-gate");

const T = "<2026-10-01T01:00:00.000Z> ";
const L = {
  qtPeer: T + "[Error] <Trying to QT when not in Idle> Error: Quantum Drive State on this machine is not idle but the client that requested the QT is. Something has gone wrong on $$ with state $$ , Location: CSCItemQuantumDrive::PrepForQT, User: SynthWing42, Client: SynthPilotD, Current State: 10, Position_ZS: x: 1.0, y: 2.0, z: 3.0, HasAuthority: 0, Aligned Target: MISSION_QT_Quantum_Beacon_100000000001, Failure Reasons: 0 [Team_CGP4][QuantumTravel]",
  qtSelf: T + "[Error] <Trying to QT when not in Idle> Error: x, Location: CSCItemQuantumDrive::PrepForQT, User: SynthPilotD, Client: SynthPilotD, Current State: 10, [Team_CGP4][QuantumTravel]",
  qtOwnerId: T + "[Error] <Trying to QT when not in Idle> Error: x, Location: CSCItemQuantumDrive::PrepForQT, User: OwnerId, Client: SynthPilotD, Current State: 10, [Team_CGP4][QuantumTravel]",
  crime: T + "[Notice] <SHUDEvent_OnNotification> Added notification \"Crime Committed: Armistice Violation",
  crimeEcho: T + "[Notice] <UpdateNotificationItem> Notification \"Crime Committed: Armistice Violation",
  restricted: T + "[Notice] <SHUDEvent_OnNotification> Added notification \"Restricted Area",
  restrictedLeave: T + "   \"Leaving Restricted Area: \" [36]",
  leader: T + "[Notice] <SHUDEvent_OnNotification> Added notification \"New Party Leader",
  member: T + "[Notice] <SHUDEvent_OnNotification> Added notification \"New Member Joined",
  invite: T + "[Notice] <UpdateNotificationItem> Notification \"Invite Expired",
  hangar: T + "[Notice] <SHUDEvent_OnNotification> Added notification \"Joined hangar queue.",
  atc: T + "[Notice] <Connection Flow> CSCCommsComponent::DoEstablishCommunicationCommon: Update bubble created for communication connection '1' on channel '0' for SynthPilotD [200000000001] to track their communication partner AImodule_ATC_NewBabbageATC01_100000000002 [100000000002] [Team_CoreGameplayFeatures][Comms]",
  atcStop: T + "[Notice] <Connection Flow> CSCCommsComponent::DoStopCommunicationCommon: Update bubble removed for communication connection '1' on channel '0' for SynthPilotD [200000000001] to track their communication partner AImodule_ATC_NewBabbageATC01_100000000002 [100000000002] [Team_CoreGameplayFeatures][Comms]",
  asop: T + "[Notice] <CEntityComponentShipListProvider::SetVehicleSpawnedInformations> SetVehicleSpawnedInformations - VehicleEntityId: [100000000003], LandingATCId: [100000000004], LandingArea: Garage 01 [100000000005] [Team_GameServices][ASOP]",
  shared: T + "[Notice] <MissionShared> Received share push message: ownerId[200000000002] - missionId[11111111-2222-4333-8444-555555555555] [Team_GameServices][Missions]",
  joined: T + "[Notice] <PlayerJoined> Received PlayerJoined push message for: mission_id 11111111-2222-4333-8444-555555555555 - player_id 200000000003 [Team_GameServices][Missions]",
  left: T + "[Notice] <PlayerLeft> Received PlayerLeft push message for: mission_id 11111111-2222-4333-8444-555555555555 - player_id 200000000003 [Team_GameServices][Missions]",
  ended: T + "[Notice] <MissionEnded> Received MissionEnded push message for: mission_id 11111111-2222-4333-8444-555555555555 - mission_state MISSION_STATE_COMPLETED [Team_GameServices][Missions]",
  marker: T + "[Notice] <CLocalMissionPhaseMarker::CreateMarker> Creating objective marker: missionId [11111111-2222-4333-8444-555555555555], generator name [FoxwellEnforcement_Patrol], contract [FoxwellEnforcement_Patrol_Stanton_Medium_2], contractDefinitionId[x]",
};

function evs(line, ctx) { return LP.parseLine(line, ctx || LP.createParseContext()); }
function one(line, rid) {
  const got = evs(line).filter((e) => e.ruleId === rid);
  assert.strictEqual(got.length, 1, `${rid} once for: ${line.slice(0, 90)}`);
  return got[0];
}

// QT peer: other player's name; never yourself, never a field name.
const qt = one(L.qtPeer, "intel:qt-peer");
assert.deepStrictEqual([qt.type, qt.handle, qt.via], ["player", "SynthWing42", "qt-peer"]);
assert.ok(!evs(L.qtSelf).some((e) => e.ruleId === "intel:qt-peer"), "no event for your own QT");
assert.ok(!evs(L.qtOwnerId).some((e) => e.ruleId === "intel:qt-peer"), "OwnerId is not a player");

// Open (multi-line) HUD notices.
const crime = one(L.crime, "intel:hud-notice-open");
assert.deepStrictEqual([crime.type, crime.kind, crime.action], ["hud", "crime", "committed"]);
assert.strictEqual(one(L.crimeEcho, "intel:hud-notice-open").via, "update-open");
assert.strictEqual(one(L.restricted, "intel:hud-notice-open").kind, "restricted");
const rl = one(L.restrictedLeave, "intel:hud-restricted");
assert.deepStrictEqual([rl.kind, rl.action], ["restricted", "leave"]);
assert.strictEqual(one(L.leader, "intel:hud-notice-open").action, "leader-changed");
assert.strictEqual(one(L.member, "intel:hud-notice-open").action, "member-joined");
assert.strictEqual(one(L.invite, "intel:hud-notice-open").action, "invite-expired");
assert.strictEqual(one(L.hangar, "intel:hud-notice-open").kind, "hangar");
// Closed notices are still handled only by the existing rule (no double event).
const closed = evs(T + "[Notice] <SHUDEvent_OnNotification> Added notification \"Entering Armistice Zone - Combat Prohibited: \" [18] to queue.");
assert.ok(!closed.some((e) => e.ruleId === "intel:hud-notice-open"));

// ATC comms -> location (establish only).
const atc = one(L.atc, "intel:comms-atc");
assert.deepStrictEqual([atc.type, atc.location], ["location", "NewBabbage"]);
assert.ok(!evs(L.atcStop).some((e) => e.ruleId === "intel:comms-atc"));

// ASOP and missions: local-only kinds.
const asop = one(L.asop, "intel:asop-spawned");
assert.deepStrictEqual([asop.type, asop.vehicleId, asop.landingArea], ["asop", "100000000003", "Garage 01"]);
const sh = one(L.shared, "intel:mission-shared");
assert.strictEqual(sh.ownerGEID, "200000000002");
assert.ok(!sh.handle, "ownerId never becomes a handle");
const mj = one(L.joined, "intel:mission-member");
assert.deepStrictEqual([mj.type, mj.action, mj.playerGEID], ["mission-member", "join", "200000000003"]);
assert.strictEqual(one(L.left, "intel:mission-member").action, "leave");
assert.strictEqual(one(L.ended, "intel:mission-ended").state, "completed");
assert.strictEqual(one(L.marker, "intel:mission-contract").contract, "FoxwellEnforcement_Patrol_Stanton_Medium_2");

// Every sample is now "parsed", not unknown.
for (const [k, line] of Object.entries(L)) {
  if (k === "qtSelf" || k === "qtOwnerId" || k === "atcStop") continue;
  assert.strictEqual(LP.classifyLine(line, LP.createParseContext()).status, "parsed", k);
}

// No new rule touches the shard (archive/logbackup lines can never move it).
{
  const ctx = LP.createParseContext();
  ctx.shardId = "pub_test_10000001_1";
  for (const line of Object.values(L)) {
    const out = LP.parseLine(line, ctx);
    assert.ok(!out.some((e) => e.type === "shard"), "no shard events");
  }
  assert.strictEqual(ctx.shardId, "pub_test_10000001_1");
}

// A served pack (no intel-extra in it) still runs the bundled rules.
{
  const pack = LP.compilePack({ hashId: "served", chunks: [{ id: "p", kind: "parse", rules: [{ id: "x", pattern: "zzz", type: "hud" }] }] });
  const ctx = LP.createParseContext();
  ctx.pack = pack;
  assert.ok(LP.parseLine(L.qtPeer, ctx).some((e) => e.ruleId === "intel:qt-peer"));
}

// Off-device: missions and ASOP never normalize for upload; the rest only with sharing on.
{
  const all = Object.values(L).flatMap((line) => evs(line)).map((e) => ({ ...e, shardId: "pub_test_10000001_1" }));
  const rows = IntelStream.normalizeBatch(all, { source: "gamelog", shardId: "pub_test_10000001_1", validHandle: LP.isPlausibleHandle });
  assert.ok(!rows.some((r) => r.event_kind === "mission" || r.event_kind === "asop"), "mission/asop stay local");
  // mission-member is shared ; the mission id never is.
  const mm = rows.filter((r) => r.event_kind === "mission-member");
  assert.strictEqual(mm.length, 2);
  assert.ok(!JSON.stringify(mm).includes("11111111-2222"), "mission id stays on the PC");
  assert.ok(rows.some((r) => r.event_kind === "player" && r.handle === "SynthWing42"));
  const hits = { "intel:qt-peer": 1, "intel:mission-shared": 1 };
  void hits;
  assert.deepStrictEqual(Gate.filterHitsForSharing(hits, { intelStreamEnabled: false }), {});
  assert.deepStrictEqual(Object.keys(Gate.filterHitsForSharing(hits, { intelStreamEnabled: true, sessionToken: "t" })).length, 2);
  let posted = 0;
  const up = Gate.createIntelUploader({
    getSettings: () => ({ intelStreamEnabled: false, gameLogEnabled: true }),
    getShard: () => "pub_test_10000001_1",
    normalizeBatch: (b, o) => IntelStream.normalizeBatch(b, o),
    post: () => { posted += 1; return Promise.resolve({}); },
  });
  up.forward(all.map((e) => ({ ...e, ts: Date.now() })), "gamelog");
  assert.strictEqual(posted, 0, "sharing off by default: nothing posted");
}

console.log("parsepack unknown-review rules ok");
console.log("# done test_parsepack_unknown_review.js");
