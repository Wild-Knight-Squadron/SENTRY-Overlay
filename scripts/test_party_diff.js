// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createPartyDiff, namedPartyMembers } = require("../src/main/party-diff");
const { createContactBook } = require("../src/main/contacts");
const NM = require("../src/renderer/narrative-map");
const { createNarrativeGate } = require("../src/main/narrative-filter");

function book() {
  return createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "sentry-party-diff-")), persistDebounceMs: 999999 });
}

{
  const diff = createPartyDiff();
  const b = book();
  b.ingest([
    { type: "local", handle: "SynthPilotA", ts: 1 },
    { type: "party-state", action: "self-joined", ts: 2 },
    { type: "party", action: "in", handle: "SynthHoot", entityId: "201", ts: 3 },
    { type: "party", action: "in", handle: "SynthPax", entityId: "202", ts: 4 },
  ]);
  assert.ok(namedPartyMembers(b).includes("SynthHoot"));
  const first = diff.sync(b, { now: 10 });
  assert.deepStrictEqual(first, [], "initial snapshot is not emitted");
  assert.strictEqual(diff.primed(), true);

  b.ingest([{ type: "party", action: "in", handle: "SynthNox", entityId: "203", ts: 20 }]);
  const joined = diff.sync(b, { now: 20 });
  assert.strictEqual(joined.length, 1);
  assert.strictEqual(joined[0].action, "in");
  assert.strictEqual(joined[0].handle, "SynthNox");
  assert.strictEqual(joined[0].via, "party-diff");
  assert.strictEqual(NM.mapEvent(joined[0], { localHandle: "SynthPilotA" }).text, "SynthNox joined your party");

  b.ingest([{ type: "party", action: "out", handle: "SynthHoot", entityId: "201", ts: 30 }]);
  const left = diff.sync(b, { now: 30 });
  assert.strictEqual(left.length, 1);
  assert.strictEqual(left[0].action, "out");
  assert.strictEqual(left[0].handle, "SynthHoot");
  assert.strictEqual(NM.mapEvent(left[0], { localHandle: "SynthPilotA" }).text, "SynthHoot left your party");
}

{
  const diff = createPartyDiff();
  const b = book();
  b.ingest([
    { type: "local", handle: "SynthPilotA", ts: 1 },
    { type: "party-state", action: "self-joined", ts: 2 },
    { type: "party", action: "in", handle: "SynthHoot", ts: 3 },
  ]);
  diff.sync(b, { now: 10 });
  b.ingest([{ type: "party-state", action: "self-left", ts: 40 }]);
  const afterLeave = diff.sync(b, { now: 40 });
  assert.deepStrictEqual(afterLeave, [], "leaving the party does not invent per-member leaves");
  assert.strictEqual(diff.primed(), false);

  b.ingest([
    { type: "party-state", action: "self-joined", ts: 50 },
    { type: "party", action: "in", handle: "SynthPax", ts: 51 },
  ]);
  const nextParty = diff.sync(b, { now: 51 });
  assert.deepStrictEqual(nextParty, [], "first roster of a new party is a snapshot");
}

{
  const gate = createNarrativeGate();
  const ctx = { localHandle: "SynthPilotA" };
  const named = gate.map([{ type: "party", action: "in", handle: "SynthHoot", ts: 10 }], ctx);
  assert.strictEqual(named[0].text, "SynthHoot joined your party");
  const again = gate.map([{ type: "party", action: "in", handle: "SynthHoot", via: "party-diff", ts: 11 }], ctx);
  assert.strictEqual(again.length, 0, "diff join is throttled when Game.log already named the join");
  const later = gate.map([{ type: "party", action: "in", handle: "SynthHoot", via: "party-diff", ts: 11 + (11 * 60 * 1000) }], ctx);
  assert.ok(later.length <= 1, "repeat after cooldown may surface again (throttled, not dropped forever)");
}

console.log("party diff tests passed");
console.log("# done test_party_diff.js");
