// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// Stale party flags: a party flag saved in contacts.json must not outlive the party.
// Covers restart (load), game restart (session-start), self row, and manual clear.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createContactBook } = require("../src/main/contacts");

const DAY = 24 * 3600 * 1000;
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "party-stale-"));
const row = (b, h) => b.list(0).find((r) => r.kind !== "ship" && String(r.handle || "").toLowerCase() === h.toLowerCase());
const now = Date.now();
const ME = "SynthPilotD";

// 1) Restart: a party flag from three days ago is gone after load, a fresh one stays.
{
  const d = dir();
  const a = createContactBook({ userData: d });
  a.ingest([{ type: "local", handle: ME, playerGEID: "200000000001", ts: now - 3 * DAY }]);
  a.ingest([{ type: "party", action: "in", handle: "SynthOldMate", entityId: "300000000001", ruleId: "party-in", ts: now - 3 * DAY }]);
  a.ingest([{ type: "party", action: "in", handle: "SynthFreshMate", entityId: "300000000002", ruleId: "party-in", ts: now - 60 * 1000 }]);
  assert.strictEqual(row(a, "SynthOldMate").party, true, "setup: flagged in the first run");
  const b = createContactBook({ userData: d });
  assert.strictEqual(Boolean(row(b, "SynthOldMate").party), false, "3-day-old party flag expires on load");
  assert.strictEqual(row(b, "SynthFreshMate").party, true, "fresh party flag survives a quick restart");
}

// 2) Self row is not "in party" because of stale rows.
{
  const d = dir();
  const a = createContactBook({ userData: d });
  a.ingest([{ type: "local", handle: ME, playerGEID: "200000000001", ts: now - 3 * DAY }]);
  // Name-only HUD toast three days ago: flagged party, but no party is active.
  a.ingest([{ type: "player", handle: "SynthOldMate", via: "shud-name", ts: now - 3 * DAY }]);
  assert.strictEqual(row(a, "SynthOldMate").party, true, "setup: stale flag present");
  a.ingest([{ type: "player", handle: "SynthSomeone", via: "presence-handle", ts: now }]); // runs syncSelfParty
  assert.strictEqual(Boolean(row(a, ME).party), false, "stale member alone does not put you in a party");
}

// 3) New game session (Log started) ends the previous party.
{
  const a = createContactBook({ userData: dir() });
  a.ingest([{ type: "local", handle: ME, playerGEID: "200000000001", ts: now - 5000 }]);
  a.ingest([{ type: "party-state", action: "self-joined", ts: now - 4000 }]);
  a.ingest([{ type: "party", action: "in", handle: "SynthMate", entityId: "300000000001", ruleId: "party-in", ts: now - 3000 }]);
  assert.strictEqual(row(a, "SynthMate").party, true);
  assert.strictEqual(a.partySummary().active, true);
  a.ingest([{ type: "shard", shardId: "", via: "session-start", clear: true, ts: now - 1000 }]);
  assert.strictEqual(Boolean(row(a, "SynthMate").party), false, "session start clears members");
  assert.strictEqual(a.partySummary().active, false, "session start ends the party");
  assert.strictEqual(Boolean(row(a, ME).party), false, "and you are solo");
  // history/archive session-start never touch the live party
  a.ingest([{ type: "party-state", action: "self-joined", ts: now - 500 }]);
  a.ingest([{ type: "shard", shardId: "", via: "session-start", clear: true, history: true, ts: now - 400 }]);
  assert.strictEqual(a.partySummary().active, true, "history session-start leaves the live party alone");
}

// 4) Manual clear.
{
  const d = dir();
  const a = createContactBook({ userData: d });
  a.ingest([{ type: "local", handle: ME, playerGEID: "200000000001", ts: now - 3000 }]);
  a.ingest([{ type: "party-state", action: "self-joined", ts: now - 2000 }]);
  a.ingest([{ type: "party", action: "in", handle: "SynthMate", entityId: "300000000001", ruleId: "party-in", ts: now - 1000 }]);
  a.clearParty();
  assert.strictEqual(Boolean(row(a, "SynthMate").party), false);
  assert.strictEqual(Boolean(row(a, ME).party), false);
  assert.ok(row(a, "SynthMate"), "the contact itself stays");
  assert.strictEqual(a.partySummary().active, false);
  const b = createContactBook({ userData: d });
  assert.strictEqual(Boolean(row(b, "SynthMate").party), false, "cleared party is saved");
}

console.log("party stale ok");
console.log("# done test_party_stale.js");
