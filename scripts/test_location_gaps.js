// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// location-tracking gaps. Sanitized names and ids only.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const LP = require("../src/renderer/log-parse");
const LN = require("../src/renderer/location-names");
const IntelStream = require("../src/renderer/intel-stream");
const { createContactBook } = require("../src/main/contacts");

const book = () => createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "pr73loc-")) });
const row = (b, h) => b.list(0).find((r) => (r.handle || "").toLowerCase() === h.toLowerCase());
const ship = (b, id) => b.list(0).find((r) => r.kind === "ship" && r.entityId === id);
let clock = Date.now() - 60000;
const t = () => (clock += 1000);
function setup() {
  const b = book();
  b.ingest([{ type: "local", handle: "SynthPilotD", playerGEID: "200000000001", ts: t() }]);
  b.ingest([{ type: "player", handle: "SynthWing42", via: "presence-handle", ts: t() }]);
  b.ingest([{ type: "ship", entityId: "100000000010", className: "DRAK_Cutlass_Black", ts: t() }]);
  const at = t();
  b.ingest([
    { type: "pilot", actorId: "200000000001", playerGEID: "200000000001", shipClass: "DRAK_Cutlass_Black", shipId: "100000000010", action: "enter", via: "pilot", ts: at },
    { type: "ship", entityId: "100000000010", className: "DRAK_Cutlass_Black", playerGEID: "200000000001", via: "vehicle-control", ts: at },
  ]);
  return b;
}

// (4) friendly names: map + camel-case fallback.
assert.strictEqual(LN.friendly("NewBabbage"), "New Babbage");
assert.strictEqual(LN.friendly("OOC_Stanton_2_Crusader"), "Crusader");
assert.strictEqual(LN.friendly("Stanton1_Lorville"), "Lorville");
assert.strictEqual(LN.friendly("ShubinMiningFacility_SCD1"), "Shubin Mining Facility SCD1");
assert.strictEqual(LN.friendly(""), "");

// (1) other players get their own location; a newer own location beats the linked ship's.
{
  const b = setup();
  b.ingest([{ type: "location", handle: "SynthWing42", location: "Stanton1_Lorville", via: "location-inventory", ts: t() }]);
  assert.strictEqual(row(b, "SynthWing42").location, "Lorville");
  // by game id only (named earlier in Game.log)
  b.ingest([{ type: "actor", handle: "SynthWing42", entityId: "200000000042", ts: t() }]);
  b.ingest([{ type: "location", playerGEID: "200000000042", location: "NewBabbage", via: "query-inventory", ts: t() }]);
  assert.strictEqual(row(b, "SynthWing42").location, "New Babbage");
  // empty location never wipes it
  b.ingest([{ type: "player", handle: "SynthWing42", via: "presence-handle", location: "", ts: t() }]);
  assert.strictEqual(row(b, "SynthWing42").location, "New Babbage");
}

// (2) kill and ship destruction zones.
{
  const b = setup();
  b.ingest([{ type: "kill", victim: "SynthWing42", killer: "SynthPilotD", zone: "OOC_Stanton_2c_Yela", ts: t() }]);
  assert.strictEqual(row(b, "SynthWing42").location, "Yela");
  b.ingest([{ type: "kill", victim: "SynthWing42", killer: "SynthPilotD", zone: "DRAK_Cutlass_Black_100000000010", ts: t() }]);
  assert.strictEqual(row(b, "SynthWing42").location, "Aboard Drake Cutlass Black");
  b.ingest([{ type: "vehicle-destruction", vehicleId: "100000000010", zone: "OOC_Stanton_3_ArcCorp", driver: "SynthPilotD", causer: "SynthWing42", ts: t() }]);
  assert.strictEqual(ship(b, "100000000010").location, "ArcCorp");
  assert.strictEqual(row(b, "SynthWing42").location, "ArcCorp");
  assert.ok(!b.list(0).some((r) => r.handle === "SynthStranger"), "kill lines never create rows");
  b.ingest([{ type: "kill", victim: "SynthStranger", killer: "SynthPilotD", zone: "Yela", ts: t() }]);
  assert.ok(!b.list(0).some((r) => r.handle === "SynthStranger"));
}

// (3) hangar line split over two log lines.
{
  const ctx = LP.createParseContext();
  const ts = "<2026-09-02T01:40:18.149Z> ";
  const head = ts + "[Notice] <CEntityComponentShipListProvider::SetVehicleSpawnedInformations> SetVehicleSpawnedInformations - VehicleEntityId: [100000000010], LandingATCId: [100000000004], LandingArea: SynthPilotD's";
  const tail = ts + "XL Hangar [100000000005] [Team_GameServices][ASOP]";
  assert.strictEqual(LP.classifyLine(head, LP.createParseContext()).status, "parsed", "head is not unknown");
  LP.parseLine(head, ctx);
  const ev = LP.parseLine(tail, ctx).find((e) => e.type === "asop" && e.landingArea);
  assert.ok(ev, "joined");
  assert.deepStrictEqual([ev.vehicleId, ev.landingArea, ev.landingAreaId], ["100000000010", "SynthPilotD's XL Hangar", "100000000005"]);
  // tail without id (seen in samples)
  LP.parseLine(head, ctx);
  assert.strictEqual(LP.parseLine(ts + "Small Hangar [Team_GameServices][ASOP]", ctx).find((e) => e.landingArea).landingArea, "SynthPilotD's Small Hangar");
  // an unrelated next line drops the pending head
  LP.parseLine(head, ctx);
  LP.parseLine(ts + "[Notice] <Query Inventory> x", ctx);
  assert.ok(!LP.parseLine(tail, ctx).some((e) => e.landingArea));
  const b = setup();
  LP.parseLine(head, ctx);
  b.ingest(LP.parseLine(tail, ctx).map((e) => ({ ...e, ts: t() })));
  assert.strictEqual(ship(b, "100000000010").location, "XL Hangar");
}

// (4b) ATC comms update your row and your current ship.
{
  const b = setup();
  b.ingest([{ type: "location", location: "NewBabbage", via: "comms-atc", ts: t() }]);
  assert.strictEqual(row(b, "SynthPilotD").location, "New Babbage");
  assert.strictEqual(ship(b, "100000000010").location, "New Babbage");
}

// (5) quantum start marks you and your ship in quantum; arrival sets the place.
{
  const b = setup();
  b.ingest([{ type: "location", location: "NewBabbage", via: "comms-atc", ts: t() }]);
  b.ingest([{ type: "location", location: "NewBabbage", destination: "OrisonL", via: "qt-route-plan", ts: t() }]);
  const me = row(b, "SynthPilotD");
  assert.ok(me.locationStale);
  assert.strictEqual(LN.display(me, Date.now()), "In quantum to Orison L");
  assert.strictEqual(LN.display(ship(b, "100000000010"), Date.now()), "In quantum to Orison L");
  b.ingest([{ type: "location", location: "Orison", via: "qt-arrived", ts: t() }]);
  assert.strictEqual(LN.display(row(b, "SynthPilotD"), Date.now()), "Orison");
  // last-known with age
  assert.strictEqual(LN.display({ location: "Yela", locationAt: Date.now() - 12 * 60000 }, Date.now()), "Last known: Yela (12m ago)");
  // QT peer: in quantum with you
  const ctx = LP.createParseContext();
  b.ingest(LP.parseLine("<2026-10-01T01:00:02.000Z> [Error] <Trying to QT when not in Idle> Error: x, Location: CSCItemQuantumDrive::PrepForQT, User: SynthWing42, Client: SynthPilotD, Current State: 10, [Team_CGP4][QuantumTravel]", ctx).map((e) => ({ ...e, ts: t() })));
  assert.strictEqual(LN.display(row(b, "SynthWing42"), Date.now()), "In quantum");
}

// Archive lines: never change the shard, never mark you in quantum, never wipe a newer place.
{
  const b = setup();
  b.ingest([{ type: "shard", shardId: "pub_test_10000001_1", via: "join-pu", ts: t() }]);
  const before = b.observer().shardId;
  b.ingest([{ type: "location", location: "NewBabbage", via: "comms-atc", ts: t() }]);
  b.ingest([{ type: "location", location: "Lorville", destination: "Yela", via: "qt-route-plan", archive: true, history: true, ts: clock - 3600000 }]);
  b.ingest([{ type: "kill", victim: "SynthWing42", killer: "SynthPilotD", zone: "Yela", archive: true, history: true, ts: clock - 3600000 }]);
  assert.strictEqual(LN.display(row(b, "SynthPilotD"), Date.now()), "New Babbage");
  assert.strictEqual(b.observer().shardId, before);
}

// Off-device: contact-row location fields are local; shared rows are unchanged kinds.
{
  const rows = IntelStream.normalizeBatch([{ type: "location", location: "NewBabbage", via: "comms-atc", shardId: "s", ts: Date.now() }], { source: "gamelog", shardId: "s" });
  assert.strictEqual(rows.length, 1);
  assert.ok(!("location_note" in rows[0]) && !JSON.stringify(rows[0]).includes("In quantum"));
}
console.log("pr73 location gaps ok");
console.log("# done test_location_gaps.js");
