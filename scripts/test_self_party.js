// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// your own row shows as in party whenever you are in one, never when solo.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const LP = require("../src/renderer/log-parse");
const { createContactBook } = require("../src/main/contacts");

const book = () => createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "selfparty-")) });
const row = (b, h) => b.list(0).find((r) => r.kind !== "ship" && String(r.handle || "").toLowerCase() === h.toLowerCase());
let clock = Date.now() - 10 * 60000;
const t = () => (clock += 1000);
const ME = "SynthPilotD";
const MY_GEID = "200000000001";
function setup() {
  const b = book();
  b.ingest([{ type: "local", handle: ME, playerGEID: MY_GEID, ts: t() }]);
  b.ingest([{ type: "player", handle: "SynthWing42", via: "presence-handle", ts: t() }]);
  return b;
}

// Solo: not in party.
{
  const b = setup();
  assert.ok(row(b, ME), "self row exists");
  assert.strictEqual(Boolean(row(b, ME).party), false, "solo: not in party");
}

// Accepting an invite / "You have joined": in party (even before other members are named).
for (const action of ["accept", "self-joined"]) {
  const b = setup();
  b.ingest([{ type: "party-state", action, clientGEID: MY_GEID, ts: t() }]);
  assert.strictEqual(row(b, ME).party, true, `${action}: self in party`);
  // Leaving: back to solo.
  b.ingest([{ type: "party-state", action: "self-left", ts: t() }]);
  assert.strictEqual(row(b, ME).party, false, "left: self not in party");
}

// Own party marker streamed in (Game.log party-in with your GEID): in party.
{
  const b = setup();
  b.ingest([{ type: "party-state", action: "self-marker-in", ts: t() }]);
  assert.strictEqual(row(b, ME).party, true);
  clock += 60000; // past the settle window
  b.ingest([{ type: "party-state", action: "disband", ts: t() }]);
  assert.strictEqual(row(b, ME).party, false, "disband: solo");
}

// Another member in the party (party marker / named member): you are too.
{
  const b = setup();
  b.ingest([{ type: "party", action: "in", entityId: "200000000042", handle: "SynthWing42", ruleId: "party-in", ts: t() }]);
  assert.strictEqual(row(b, "SynthWing42").party, true);
  assert.strictEqual(row(b, ME).party, true, "member present: self in party");
}

// Quantum-link rule: a QT peer is a party member, so you are in a party too.
{
  const b = setup();
  b.ingest([{ type: "player", handle: "SynthWing42", via: "qt-peer", ruleId: "intel:qt-peer", ts: t() }]);
  assert.strictEqual(row(b, "SynthWing42").party, true);
  assert.strictEqual(row(b, ME).party, true, "qt link: self in party");
}

// A party line that names you (e.g. leader) no longer leaves your row out; handle casing does not matter.
{
  const b = setup();
  b.ingest([{ type: "party", action: "leader", handle: ME.toUpperCase(), ts: t() }]);
  assert.strictEqual(row(b, ME).party, true, "party line naming you (any casing)");
}

// Switching parties: accept a new invite, old roster cleared, you stay in party.
{
  const b = setup();
  b.ingest([{ type: "party", action: "in", entityId: "200000000042", handle: "SynthWing42", ruleId: "party-in", ts: t() }]);
  clock += 60000;
  b.ingest([{ type: "party-state", action: "accept", clientGEID: MY_GEID, ts: t() }]);
  assert.strictEqual(row(b, "SynthWing42").party, false, "old party member cleared");
  assert.strictEqual(row(b, ME).party, true, "switched: still in a party");
}

// Archived / history party lines never put you in a party.
{
  const b = setup();
  b.ingest([{ type: "party-state", action: "self-joined", ts: t(), archive: true, historical: true }]);
  b.ingest([{ type: "party", action: "in", entityId: "200000000042", handle: "SynthWing42", ruleId: "party-in", ts: t(), archive: true, historical: true }]);
  assert.strictEqual(Boolean(row(b, ME).party), false, "history: solo");
}

// Real Game.log lines end to end (own marker becomes self-marker-in).
{
  const b = book();
  const ctx = {};
  const lines = [
    `<2026-10-21T02:29:00.000Z> [Notice] <Accept invitation> Client ${MY_GEID} accept invitation 11111111-2222-3333-4444-555555555555`,
  ];
  b.ingest([{ type: "local", handle: ME, playerGEID: MY_GEID, ts: t() }]);
  for (const line of lines) {
    const evs = (LP.parseLines ? LP.parseLines([line], ctx) : LP.parseLine(line, ctx)) || [];
    b.ingest(Array.isArray(evs) ? evs : [evs]);
  }
  assert.strictEqual(row(b, ME).party, true, "Accept invitation line: self in party");
}

console.log("self party ok");
console.log("# done test_self_party.js");
