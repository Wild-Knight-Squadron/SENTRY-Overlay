// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// Follow-up: QT peers are party members; Location column
// on by default; location fills from ATC comms and hangar retrieval. Sanitized data.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const LP = require("../src/renderer/log-parse");
const ContactModel = require("../src/renderer/contact-model");
const SD = require("../src/main/settings-defaults");
const { createContactBook } = require("../src/main/contacts");

const T = (s) => `<2026-10-01T01:00:${String(s).padStart(2, "0")}.000Z> `;
function book() {
  return createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "pr73-")) });
}
function feed(b, lines) {
  const ctx = LP.createParseContext();
  for (const line of lines) b.ingest(LP.parseLine(line, ctx).map((e) => ({ ...e, ts: Date.now() })));
}
const QT = T(2) + "[Error] <Trying to QT when not in Idle> Error: x, Location: CSCItemQuantumDrive::PrepForQT, User: SynthWing42, Client: SynthPilotD, Current State: 10, [Team_CGP4][QuantumTravel]";

// 1) QT peer -> party member, grouped under party.
{
  const b = book();
  b.ingest([{ type: "local", handle: "SynthPilotD", ts: Date.now() }]);
  feed(b, [QT]);
  const row = b.list(0).find((r) => r.handle === "SynthWing42");
  assert.ok(row, "QT peer is listed");
  assert.strictEqual(row.party, true, "QT peer is a party member");
  assert.strictEqual(b.list(0).find((r) => r.handle === "SynthPilotD").party, true, "quantum linked with a party member: you are in a party");
  // archived (historical) lines never set party
  const h = book();
  h.ingest(LP.parseLine(QT, LP.createParseContext()).map((e) => ({ ...e, history: true, archive: true, ts: Date.now() })));
  const hr = h.list(0).find((r) => r.handle === "SynthWing42");
  assert.ok(!hr || !hr.party, "history does not mark party");
}

// 2) Location column: split into "Last seen in-game" / "RSI location" on 2026-10-19.
// Covered by test_last_seen_ingame.js; the old one-time column migration is now a no-op.
{
  const s = { contactsColumns: ContactModel.normalize([]), shipColumns: ContactModel.normalize([], "ship") };
  SD.applyLocationColumnDefault(s, {});
  assert.ok(!s.contactsColumns.some((c) => c.id === "location"));
}

// 3) Location values: ATC comms -> your row; hangar retrieval -> the ship.
{
  const b = book();
  b.ingest([{ type: "local", handle: "SynthPilotD", ts: Date.now() }]);
  feed(b, [T(3) + "[Notice] <Connection Flow> CSCCommsComponent::DoEstablishCommunicationCommon: Update bubble created for communication connection '1' on channel '0' for SynthPilotD [200000000001] to track their communication partner AImodule_ATC_NewBabbageATC01_100000000002 [100000000002] [Team_CoreGameplayFeatures][Comms]"]);
  assert.strictEqual(b.list(0).find((r) => r.handle === "SynthPilotD").location, "New Babbage");
  // hangar retrieval before the ship is known, then the ship appears
  feed(b, [T(4) + "[Notice] <CEntityComponentShipListProvider::SetVehicleSpawnedInformations> SetVehicleSpawnedInformations - VehicleEntityId: [100000000003], LandingATCId: [100000000004], LandingArea: Garage 01 [100000000005] [Team_GameServices][ASOP]"]);
  b.ingest([{ type: "ship", entityId: "100000000003", className: "DRAK_Cutlass_Black", ts: Date.now() }]);
  assert.strictEqual(b.list(0).find((r) => r.kind === "ship" && r.entityId === "100000000003").location, "Garage 01");
  // ship already known, possessive own-name hangar is stripped
  b.ingest([{ type: "ship", entityId: "100000000006", className: "AEGS_Gladius", ts: Date.now() }]);
  b.ingest([{ type: "asop", action: "spawned", vehicleId: "100000000006", landingArea: "SynthPilotD's Hangar", ts: Date.now() }]);
  assert.strictEqual(b.list(0).find((r) => r.entityId === "100000000006").location, "Hangar");
  // a location event naming nobody from another source (HUD jurisdiction) does not move your row
  b.ingest([{ type: "location", location: "UEE jurisdiction", via: "hud-jurisdiction", ts: Date.now() }]);
  assert.strictEqual(b.list(0).find((r) => r.handle === "SynthPilotD").location, "New Babbage");
}
console.log("pr73 party + location ok");
console.log("# done test_party_location.js");
