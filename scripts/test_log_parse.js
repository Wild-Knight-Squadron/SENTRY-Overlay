// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const { parseLine, createParseContext, isFresh, distillLines, dropKnownUseless, MAX_AGE_MS } = require("../src/renderer/log-parse");

const login = parseLine("<2026-01-01T12:00:00.000Z> [Notice] <Legacy login response> [CIG-net] User Login Success - Handle[SynthPilotA] - Time[100000001]");
assert(login.some((e) => e.type === "local" && e.handle === "SynthPilotA"));

const comms = parseLine('<2026-01-01T12:01:00.000Z> SynthPilotC connected.: " [12] to queue.');
assert(comms.some((e) => e.type === "player" && e.handle === "SynthPilotC" && e.via === "comms"));

const noise = parseLine("<2026-01-01T12:00:30.000Z>   - Displays connected: yes");
assert.strictEqual(noise.length, 0);

const qt = parseLine('<2026-01-01T12:02:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Quantum Travel Calibration Started By SynthDelta: " [211]');
assert(qt.some((e) => e.type === "player" && e.handle === "SynthDelta"));

const party = parseLine("<2026-01-01T12:01:30.000Z> [Notice] <CPartyMarkerComponent RWES> Streamed in party marker id 900000000201. TrackedEntityId: 200000000003");
assert(party.some((e) => e.type === "party" && e.entityId === "200000000003"));

const ship = parseLine("<x> CVehicleMovementBase::ClearDriver: Local client node [211000000001] releasing control token for 'RSI_Perseus_900000000202' [900000000202]");
assert(ship.some((e) => e.type === "pilot" && e.shipId === "900000000202" && e.shipClass === "RSI_Perseus"));

const dead = parseLine("<2026-01-01T12:04:00.000Z> [ACTOR STATE][CSCActorControlStateDead::PrePhysicsUpdate] Actor 'SynthPilotC' [200000000003] ejected from zone 'ANVL_Hornet_F7CM_Mk2_900000000203' [900000000203]");
assert(dead.some((e) => e.type === "death" && e.handle === "SynthPilotC" && e.shipId === "900000000203"));

const tagged = parseLine("<2026-01-02T12:00:00.000Z> [Notice] <AttachmentReceived> Player[SynthPilotA] Attachment[PU_Protos_Head_900000000216, PU_Protos_Head, 900000000216]");
assert(tagged.some((e) => e.type === "player" && e.handle === "SynthPilotA" && e.via === "inventory"));

const channel = parseLine("<2026-01-02T12:01:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification \"You have joined channel 'Anvil Arrow : SynthPilotA'.");
assert(channel.some((e) => e.type === "player" && e.handle === "SynthPilotA" && e.via === "ship-channel" && e.shipClass === "Anvil_Arrow"));

const hull = parseLine("<2026-01-02T12:02:00.000Z> SPAWN BLOOPER: INVALID SPAWN LOCATION FOR DRAK_Ironclad_900000000204, reason: colliding with pent");
assert(hull.some((e) => e.type === "ship" && e.className === "DRAK_Ironclad" && e.entityId === "900000000204"));

const tube = parseLine("<2026-01-02T12:03:00.000Z> [Notice] <CSCItemDockingTube::OnSetTubeState> DRAK_Ironclad_Command_Module_DockingTube_900000000205 [900000000205] - Tube opened");
assert(!tube.some((e) => e.type === "ship" && e.entityId === "900000000205"));

const armistice = parseLine('<2026-01-02T12:10:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Entering Armistice Zone - Combat Prohibited: " [1] to queue. New queue size: 2, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]');
assert(armistice.some((e) => e.type === "hud" && e.kind === "armistice" && e.action === "enter"));

const armisticeLeave = parseLine('<2026-01-02T12:10:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Leaving Armistice Zone: " [1] to queue.');
assert(armisticeLeave.some((e) => e.type === "hud" && e.kind === "armistice" && e.action === "leave"));

const monitored = parseLine('<2026-01-02T12:10:01.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Entered Monitored Space: " [0] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]');
assert(monitored.some((e) => e.type === "hud" && e.kind === "monitored" && e.action === "enter"));

const juris = parseLine('<2026-01-02T12:11:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Entered microTech Jurisdiction: " [2] to queue. New queue size: 3, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]');
assert(juris.some((e) => e.type === "hud" && e.kind === "jurisdiction" && /microTech/i.test(e.text)));

const fade = parseLine('<2026-01-02T12:12:00.000Z> [Notice] <UpdateNotificationItem> Notification "Entered Monitored Space: " [0], Action: Remove [Team_CoreGameplayFeatures][Missions][Comms]');
assert(fade.some((e) => e.type === "hud" && e.kind === "monitored" && e.commArray === true && e.via === "update-remove"));

const invReq = parseLine("<2026-01-02T12:10:02.000Z> [Notice] <InventoryManagementRequest> Attempting queuing of Request[1] Type[QueryInventory] for 'SynthPilotA' [211000000001].");
assert(invReq.some((e) => e.type === "inventory" && e.handle === "SynthPilotA" && e.playerGEID === "211000000001" && e.requestType === "QueryInventory"));

const invTok = parseLine("<2026-01-03T12:00:00.000Z> [Notice] <Inventory Token Flow> Requesting access token for User[SynthPilotA, 211000000001] on Inventory[nvs_pilot_flightsuit_01_01_02_900000000206, 900000000206]");
assert(invTok.some((e) => e.type === "inventory" && e.handle === "SynthPilotA" && e.entityId === "900000000206"));

const invRel = parseLine("<2026-01-03T12:01:00.000Z> [Notice] <Inventory Token Flow> Relinquishing access token[granted: 1] for User[211000000001] on Entity[nvs_pilot_flightsuit_01_01_02_900000000206, 900000000206]");
assert(invRel.some((e) => e.type === "inventory" && e.playerGEID === "211000000001" && e.action === "relinquishing"));

const ccc = parseLine('<2026-01-03T11:59:00.000Z> [Notice] <Channel Connection Complete> map="megamap" gamerules="SC_Frontend" hostType="GameClient" session=aabbccddeeff00112233445566778899 nickname="SynthPilotA" playerGEID=211000000001');
assert(ccc.some((e) => e.type === "session" && e.handle === "SynthPilotA" && e.hostType === "GameClient" && e.session === "aabbccddeeff00112233445566778899"));

const ctx = parseLine('<2026-01-02T12:09:00.000Z> [Notice] <ContextEstablisher Send State Change> node_id=11111111-2222-4333-8444-555555555555 playerGEID=211000000001 sessionId="aabbccddeeff00112233445566778899"');
assert(ctx.some((e) => e.type === "session" && e.nodeId === "11111111-2222-4333-8444-555555555555" && e.playerGEID === "211000000001"));

const ctxRemote = parseLine('<2026-01-04T12:00:00.000Z> [Notice] <ContextEstablisher Remote Change State Success> Remote host changed state. newState=3 localState=3 remoteState=0 modelState=0ViewName="Replicant 192.0.2.11:64354" connection={3, 0} node_id=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee playerGEID=211000000002 sessionId="11223344556677889900aabbccddeeff" [Team_Network][Network][Replication][Loading][Protocol][Receive');
assert(ctxRemote.some((e) => e.type === "session" && e.via === "ctx-remote" && e.playerGEID === "211000000002" && e.nodeId === "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" && e.session === "11223344556677889900aabbccddeeff"));

const fetchVeh = parseLine("<2026-01-04T12:01:00.000Z> [Notice] <OnRequestFetchVehicles> Querying location inventory for player [211000000002] at location [9000000207] [Team_GameServices][ASOP][Entitlement][Insurance]");
assert(fetchVeh.some((e) => e.type === "vehicles" && e.playerGEID === "211000000002" && e.locationId === "9000000207"));

const fetchVehBare = parseLine("<2026-01-04T12:01:01.000Z> [Notice] <OnRequestFetchVehicles> Fetching player vehicle list [Team_GameServices][ASOP][Entitlement][Insurance]");
assert.strictEqual(fetchVehBare.length, 0);

const invHandle = parseLine("<2026-01-04T12:00:30.000Z> [Notice] <Inventory Mgmt Request Handle> Attempting queuing of Request[1] Type[QueryInventory] for 'SynthPilotB'[211000000002]. [Team_CoreGameplayFeatures][Inventory]");
assert(invHandle.some((e) => e.type === "inventory" && e.via === "mgmt-handle" && e.handle === "SynthPilotB" && e.playerGEID === "211000000002" && e.requestType === "QueryInventory"));

const invProc = parseLine("<2026-01-04T12:00:31.000Z> [Notice] <Inventory Mgmt Request Process> Processing Request[1] Type[QueryInventory] for 'SynthPilotB' [211000000002] Source Inventory[INVALID] Target Inventory[INVALID] CanLockQueue[No] DependentRequest[4294967295] [Team_CoreGameplayFeatures][Inventory]");
assert(invProc.some((e) => e.type === "inventory" && e.via === "mgmt-process" && e.handle === "SynthPilotB" && e.playerGEID === "211000000002"));

const partyOut = parseLine("<2026-01-04T12:05:00.000Z> [Notice] <CPartyMarkerComponent UFES> Streaming out party marker id 900000000208. TrackedEntityId: 211000000002 [Team_GameServices][EntitySubscription]");
assert(partyOut.some((e) => e.type === "party" && e.action === "out" && e.entityId === "211000000002"));

const lootLost = parseLine("<2026-01-04T12:06:00.000Z> [Notice] <Update Access To External> Player [SynthPilotB] [211000000002] lost lootable access to [SynthPilotA]. [Team_CoreGameplayFeatures][Inventory]");
assert(lootLost.some((e) => e.type === "loot" && e.handle === "SynthPilotB" && e.targetHandle === "SynthPilotA" && e.action === "lost" && e.playerGEID === "211000000002"));

const wepHand = parseLine("<2026-01-04T12:05:30.000Z> [Notice] <AttachmentReceived> Player[SynthPilotB] Attachment[klwe_pistol_energy_01_900000000209, klwe_pistol_energy_01, 900000000209] Status[persistent] Port[weapon_attach_hand_right] Elapsed[73.524902] [Team_CoreGameplayFeatures][Inventory]");
assert(wepHand.some((e) => e.type === "equipment" && e.via === "weapon-attach" && e.handle === "SynthPilotB" && e.className === "klwe_pistol_energy_01" && e.port === "weapon_attach_hand_right"));

const partyInvite = parseLine("<2026-01-04T12:03:00.000Z> Party Invite Received: Accept Invitation?: \" [2] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]");
assert(partyInvite.some((e) => e.type === "hud" && e.kind === "party" && e.action === "invite"));

const shudName = parseLine('<2026-01-04T12:03:01.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "SynthPilotA: " [211] to queue.');
assert(shudName.some((e) => e.type === "player" && e.handle === "SynthPilotA" && e.via === "shud-name"));
// 0.1.98: a name-only toast (often an invite/friend sender) no longer marks party membership.
assert(!shudName.some((e) => e.type === "party"));

const partyJoinHud = parseLine('<2026-01-04T12:03:02.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "You have joined');
assert(partyJoinHud.some((e) => e.type === "hud" && e.kind === "party" && e.action === "join"));

const dock = parseLine("<2026-01-02T12:13:00.000Z> [Notice] <CSCItemDockingTube::OnSetTubeState> DRAK_Ironclad_Command_Module_DockingTube_900000000210 [900000000210] - Tube opened: no valid reserved vehicle - NOT sending OnShipCanDock (reserved vehicle [900000000211]) [Team_CGP4][ATC][Vehicle]");
assert(dock.some((e) => e.type === "dock" && e.className === "DRAK_Ironclad" && e.vehicleId === "900000000211"));
assert(!dock.some((e) => e.type === "ship" && e.entityId === "900000000210"));

const touch = parseLine("<2026-01-02T12:14:00.000Z> [Notice] <CEntity::OnOwnerRemoved - entity attachment> Force detaching ENTITY ATTACHMENT id = 900000000212 name = 70s to unblock removal of parent id = 900000000213 name = Bed_Single_Front_Spawnpoint_No_Persistent_Hab-001 [Team_EntitySystemTech][Entity][EntitySystem][Network]");
assert(touch.some((e) => e.type === "entity-touch" && e.entityIds.includes("900000000213")));

const disc = parseLine('<2026-01-02T12:15:00.000Z> [Notice] <Channel Disconnected> cause=30016 reason="Remote Disconnect - Player requested disconnect" frame=17389 isRemote=1 viewState=eCVS_InGame map="megamap" gamerules="SC_Default" hostType="Replicant" remoteAddr=192.0.2.10:64338 localAddr=0.0.0.0:64090 connection={3, 0} session=aabbccddeeff00112233445566778899 node_id=11111111-2222-4333-8444-555555555555 nickname="SynthPilotA" playerGEID=211000000001 uptime_secs=268.060486 [Team_Network][Network][Gateway][Disconnection]');
assert(disc.some((e) => e.type === "disconnect" && e.handle === "SynthPilotA" && e.playerGEID === "211000000001"));

const shard = parseLine("<2026-01-02T12:08:00.000Z> [Notice] <Join PU> address[192.0.2.10] port[64338] shard[pub_use1b_12326004_070] locationId[900000000000001] [Team_GameServices][GIM][Matchmaking]");
assert(shard.some((e) => e.type === "shard" && e.shardId === "pub_use1b_12326004_070"));

const shardCtx = createParseContext();
parseLine("<2026-01-02T12:08:00.000Z> [Notice] <Join PU> address[192.0.2.10] port[64338] shard[pub_use1b_12326004_070] locationId[900000000000001]", shardCtx);
const afterShard = parseLine("<2026-01-02T12:10:02.000Z> [Notice] <InventoryManagementRequest> Attempting queuing of Request[1] Type[QueryInventory] for 'SynthPilotA' [211000000001].", shardCtx);
assert(afterShard.some((e) => e.type === "inventory" && e.shardId === "pub_use1b_12326004_070"));
parseLine("<2026-01-03T11:59:30.000Z> [Notice] <Join PU> address[192.0.2.1] port[1] shard[pub_use1b_12326004_150] locationId[1]", shardCtx);
const afterUpdate = parseLine("<2026-01-03T12:00:00.000Z> [Notice] <Inventory Token Flow> Requesting access token for User[SynthPilotA, 211000000001] on Inventory[nvs_pilot_flightsuit_01_01_02_900000000206, 900000000206]", shardCtx);
assert(afterUpdate.some((e) => e.shardId === "pub_use1b_12326004_150"));

const now = Date.now();
assert.strictEqual(isFresh(now - MAX_AGE_MS - 1000, now), false);
assert.strictEqual(isFresh(now - 60 * 1000, now), true);

const distilled = distillLines(
  "<2026-01-01T12:00:30.000Z>   - Displays connected: yes\n" +
    "<2026-01-01T12:00:00.000Z> [Notice] <Legacy login response> [CIG-net] User Login Success - Handle[SynthPilotA] - Time[100000001]\n" +
    "<2026-01-01T12:00:30.000Z> noise with no datapoint\n",
);
assert(distilled.includes("Handle[SynthPilotA]"));
assert(!distilled.includes("Displays connected"));
assert(!distilled.includes("noise with no datapoint"));

const dropped = dropKnownUseless(
  "<2026-01-06T12:00:00.000Z> [Notice] <CSCItemRadarComponent::EnableRadarByScript> ping\n" +
    "<2026-01-06T12:00:00.000Z> [Notice] <BrandNewEngineChannelWeHaveNeverSeen> hello\n" +
    "<2026-01-01T12:00:00.000Z> [Notice] <Legacy login response> [CIG-net] User Login Success - Handle[SynthPilotA] - Time[100000001]\n",
);
assert(!dropped.includes("EnableRadarByScript"));
assert(dropped.includes("BrandNewEngineChannelWeHaveNeverSeen"));
assert(dropped.includes("Handle[SynthPilotA]"));

console.log("test_log_parse ok");

const loginChar = parseLine("<2026-01-01T00:00:00.000Z> [Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 1700000000000 - updatedAt 1700000001000 - geid 211000000004 - accountId 100001 - name SynthEcho - state STATE_CURRENT - sex SEX_MALE");
assert(loginChar.some((e) => e.type === "local" && e.handle === "SynthEcho" && e.playerGEID === "211000000004"));

const expectConn = parseLine('<2026-01-01T00:00:02.000Z> [Notice] <Expect Incoming Connection> session=aabbccddeeff00112233445566778800 node_id=00000000-0000-0000-0000-000000000001 nickname="SynthEcho" playerGEID=211000000004');
assert(expectConn.some((e) => e.type === "session" && e.handle === "SynthEcho" && e.playerGEID === "211000000004" && !e.nodeId));

const inst = parseLine("<2026-01-05T12:00:00.000Z> [Notice] <Get player instance info> Player[SynthPilotA] playerGEID=211000000001");
assert(inst.some((e) => e.via === "player-instance" && e.handle === "SynthPilotA" && e.playerGEID === "211000000001"));

const carriage = parseLine("<2026-01-05T12:00:00.000Z> [Notice] Player entered carriage Player[SynthPilotA] carriage[Orison_Tram_A]");
assert(carriage.some((e) => e.type === "location" && e.handle === "SynthPilotA" && e.via === "carriage"));

const route = parseLine("<2026-01-05T12:00:00.000Z> [Notice] <Calculate Route> destination[Hurston]");
assert(route.some((e) => e.type === "location" && e.via === "qt-route" && /Hurston/i.test(e.location)));

const arrived = parseLine("<2026-01-05T12:00:00.000Z> [Notice] Quantum Drive Arrived at Hurston");
assert(arrived.some((e) => e.type === "location" && e.via === "qt-arrived" && /Hurston/i.test(e.location)));

{
  const rawQt = "<2026-10-25T12:00:00.000Z> [Item Navigation][CL][25376] | NOT AUTH | DRAK Ironclad Assault 900000000214[900000000214]|CSCItem Navigation::On Quantum Drive Arrived|Quantum Drive has arrived at final destination [Team CGP4][Quantum Travel]";
  const evs = parseLine(rawQt, createParseContext());
  const ev = evs.find((e) => e.via === "qt-arrived");
  assert(ev, "item-navigation quantum arrival");
  assert.strictEqual(ev.authority, false);
  assert.strictEqual(ev.entityId, "900000000214");
  assert.strictEqual(ev.shipClass, "DRAK_Ironclad_Assault");
  assert.ok(!ev.location, "generic final destination is dropped");
}

const jurisLoc = parseLine('<2026-01-02T12:11:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Entered microTech Jurisdiction: " [2] to queue.');
assert(jurisLoc.some((e) => e.type === "location" && e.via === "hud-jurisdiction"));

const sessMgr = parseLine("<2026-08-19T21:57:00.000Z> [SessionIDManager] shard id: pub_use1b_12326004_070");
assert(sessMgr.some((e) => e.type === "shard" && e.shardId === "pub_use1b_12326004_070"));
const sessLocal = parseLine("<2026-08-19T21:57:00.000Z> [SessionIDManager] shard id: local_shard");
assert(!sessLocal.some((e) => e.type === "shard"));

const dropNew = dropKnownUseless(
  "<x> CPU Particle Limit exceeded\n" +
    "<x> Gateway Schedule Unretrievable\n" +
    "<x> CreationRefusedEntity foo\n" +
    "<x> DuplicatedItemPorts bar\n" +
    "<x> XT_Fire noise\n" +
    "<x> CObjectiveMarkerComponent::RemoveFromPlayerDataBank\n" +
    "<x> BuildingBlocks error\n" +
    "<x> Subsumption Error: failed\n" +
    "<x> [Notice] <BrandNewEngineChannelWeHaveNeverSeen> hello\n",
);
assert(!dropNew.includes("CPU Particle Limit"));
assert(!dropNew.includes("Gateway Schedule Unretrievable"));
assert(dropNew.includes("BrandNewEngineChannelWeHaveNeverSeen"));

// FP report : radar display in a Mantis pilot seat is not a ship.
{
  const LP = require("../src/renderer/log-parse");
  const fp4 = "<2026-01-06T12:00:00.000Z> [Error] <Failed to attach to itemport, destroying entity> Entity: RADR_Display_900000000301(900000000301); Class: RADR_Display; Parent: RSI_Mantis_Seat_Pilot_900000000300(900000000300); ParentClass: RSI_Mantis_Seat_Pilot; ItemportId: 1000000001; Socpak: Unknown [Team_CoreGameplayFeatures][Itemports]";
  const ev4 = LP.parseLine(fp4, LP.createParseContext());
  assert(!ev4.some((e) => e.type === "ship"), "itemport component must not become a ship: " + JSON.stringify(ev4));
  for (const cls of ["RADR_Display", "RSI_Mantis_Seat_Pilot", "AEGS_Gladius_MFD_Left", "SCItem_Seat_Pilot", "ANVL_Hornet_Turret_Top", "DockingTube_Fore"]) {
    assert(LP.isShipComponentClass(cls), cls + " should be a component");
  }
  for (const cls of ["RSI_Mantis", "RSI_Perseus", "ANVL_Hornet_F7CM_Mk2", "ANVL_Lightning_F8C", "ESPR_Talon", "DRAK_Cutlass_Black", "AEGS_Gladius"]) {
    assert(!LP.isShipComponentClass(cls), cls + " should be a hull");
  }
  const hullOk = LP.parseLine("<x> [Notice] something RSI_Mantis_900000000300 spawned", LP.createParseContext());
  assert(hullOk.some((e) => e.type === "ship" && e.entityId === "900000000300"), "real hull still detected");
}
console.log("fp4 ship-component ok");
console.log("# done test_log_parse.js");
