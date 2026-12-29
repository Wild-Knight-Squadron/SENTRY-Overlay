// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const IntelStream = require("../src/renderer/intel-stream");

const none = IntelStream.normalizeOne({ type: "player", handle: "SynthPilotA" });
assert.strictEqual(none, null, "shard required");

const row = IntelStream.normalizeOne({
  type: "player",
  handle: "SynthPilotA",
  shardId: "pub_use1b_12326004_070",
  via: "inventory",
  ts: Date.parse("2026-08-26T12:00:00Z"),
});
assert.strictEqual(row.schema, IntelStream.SCHEMA);
assert.strictEqual(row.event_kind, "player");
assert.strictEqual(row.shard_id, "pub_use1b_12326004_070");
assert.strictEqual(row.handle, "SynthPilotA");
assert.strictEqual(row.source, "gamelog");

const batch = IntelStream.normalizeBatch(
  [
    { type: "nope", shardId: "x" },
    { type: "ship", className: "Origin_400i", entityId: "123456789012", shardId: "s1" },
  ],
  { source: "reader" },
);
assert.strictEqual(batch.length, 1);
assert.strictEqual(batch[0].source, "reader");
assert.strictEqual(batch[0].ship_id, "123456789012");
assert.strictEqual(batch[0].ship_class, "Origin_400i");

const shipped = IntelStream.toContactEvents([{ sender_handle: "SynthMagos", event: batch[0] }]);
assert.strictEqual(shipped[0].entityId, "123456789012");
assert.strictEqual(shipped[0].senderHandle, "SynthMagos");

const contacts = IntelStream.toContactEvents([
  { sender_handle: "SynthAlice", event: row },
]);
assert.strictEqual(contacts[0].type, "player");
assert.strictEqual(contacts[0].shardId, row.shard_id);
assert.strictEqual(contacts[0].senderHandle, "SynthAlice");

const { destRowHtml, sourceRowHtml, kindLabel, optionMarkup } = require("../src/renderer/intel-streams");
assert.strictEqual(kindLabel("organization"), "org");
assert.strictEqual(kindLabel("group"), "share group");
const destHtml = destRowHtml({
  handle: "SynthPilotA",
  entity_type: "citizen",
  label: "SynthPilotA",
  avatar_url: "https://example.test/a.png",
  overlay_active: true,
  same_shard: false,
});
assert.ok(destHtml.includes("data-remove=\"SynthPilotA\""));
assert.ok(destHtml.includes(">citizen<"));
assert.ok(destHtml.includes("dest-remove"));
assert.ok(optionMarkup({ type: "organization", id: "SynthWK", label: "Wild Knight", avatar_url: "" }).includes("data-type=\"organization\""));
const orgHtml = destRowHtml({
  handle: "SynthWK",
  entity_type: "organization",
  overlay_active_count: 4,
  same_shard_count: 2,
});
assert.ok(orgHtml.includes(">4<"));
assert.ok(orgHtml.includes(">2<"));
const src = sourceRowHtml({
  handle: "SynthAlice",
  overlay_active: true,
  same_shard: false,
  you_subscribed: false,
  receive_locked: true,
});
assert.ok(src.includes("data-source=\"SynthAlice\""));
const counted = sourceRowHtml({ handle: "synthbob", overlay_active: true, same_shard: true, event_count: 12, you_subscribed: true });
assert.ok(counted.includes(">12<"));
assert.ok(src.includes("disabled"));
assert.ok(src.includes("data-locked=\"1\""));

const emptySources = { destRowHtml, sourceRowHtml };
assert.ok(typeof emptySources.sourceRowHtml === "function");


const inv = IntelStream.normalizeOne({
  type: "inventory",
  handle: "SynthPilotA",
  playerGEID: "200000000001",
  shardId: "pub_use1b_12326004_070",
  requestType: "QueryInventory",
});
assert.strictEqual(inv.event_kind, "inventory");
assert.strictEqual(inv.player_geid, "200000000001");

for (const kind of ["session", "loot", "equipment", "vehicles", "location"]) {
  const row = IntelStream.normalizeOne({ type: kind, handle: "SynthPilotA", shardId: "s1", location: "Hurston" });
  assert.ok(row, kind + " must normalize");
  assert.strictEqual(row.event_kind, kind);
}

assert.ok(IntelStream.KINDS.inventory && IntelStream.KINDS.session && IntelStream.KINDS.loot);
assert.ok(!IntelStream.API_ALLOWED_KINDS.inventory, "document API gap: inventory not yet on live schema");

// Poll cursor: advances even when the page came back empty (all rows were for
// other shards); unusable responses keep the old cursor.
assert.strictEqual(IntelStream.nextSinceId({ events: [], since_id: 480 }, 400), 480, "empty page still advances cursor");
assert.strictEqual(IntelStream.nextSinceId({ events: [{}], since_id: "512" }, 480), 512, "string cursor accepted");
assert.strictEqual(IntelStream.nextSinceId({ events: [], since_id: 0 }, 480), 480, "zero keeps current");
assert.strictEqual(IntelStream.nextSinceId({ events: [] }, 480), 480, "missing since_id keeps current");
assert.strictEqual(IntelStream.nextSinceId({ events: null, since_id: 999 }, 480), null, "events not an array: guard");
assert.strictEqual(IntelStream.nextSinceId({ since_id: 999 }, 480), null, "no events field: guard");
assert.strictEqual(IntelStream.nextSinceId(null, 480), null, "no data: guard");

const mainSrc = require("fs").readFileSync(require("path").join(__dirname, "../src/main/main.js"), "utf8");
const pollSrc = mainSrc.slice(mainSrc.indexOf("async function pollIntelStreamOnce"));
assert.ok(pollSrc.includes("IntelGate.applySharedPollResult"), "poll uses applySharedPollResult");

{
  const Gate = require("../src/main/intel-gate");
  const ingested = [];
  const advanced = [];
  let sharing = true;
  const pending = new Promise((resolve) => {
    setTimeout(() => {
      sharing = false;
      resolve({
        events: [{ sender_handle: "SynthRookShare", event: row }],
        since_id: 99,
      });
    }, 15);
  });
  pending.then((data) => {
    const result = Gate.applySharedPollResult(data, {
      sharingOn: () => sharing,
      sinceId: 1,
      nextSinceId: IntelStream.nextSinceId,
      advanceCursor: (id) => advanced.push(id),
      toContactEvents: IntelStream.toContactEvents,
      allowShared: () => true,
      noteNarrative: (rows) => ingested.push(...rows),
      ingestContacts: (rows) => ingested.push(...rows),
    });
    assert.strictEqual(result.skipped, "sharing-off");
    assert.strictEqual(result.ingested, 0);
    assert.deepStrictEqual(ingested, []);
    assert.deepStrictEqual(advanced, []);
    let cursor = 400;
    const empty = Gate.applySharedPollResult({ events: [], since_id: 480 }, {
      sharingOn: () => true,
      sinceId: 400,
      nextSinceId: IntelStream.nextSinceId,
      advanceCursor: (id) => { cursor = id; },
    });
    assert.strictEqual(empty.ingested, 0);
    assert.strictEqual(cursor, 480, "empty page still advances cursor when sharing is on");
  }).then(() => {
    const on = Gate.applySharedPollResult(
      { events: [{ sender_handle: "SynthRookShare", event: row }], since_id: 12 },
      {
        sharingOn: () => true,
        sinceId: 1,
        nextSinceId: IntelStream.nextSinceId,
        advanceCursor: (id) => advanced.push(id),
        toContactEvents: IntelStream.toContactEvents,
        allowShared: () => true,
        noteNarrative: (rows) => ingested.push("n", rows.length),
        ingestContacts: (rows) => ingested.push("c", rows.length),
      },
    );
    assert.strictEqual(on.ingested, 1);
    assert.ok(advanced.includes(12));
    assert.deepStrictEqual(ingested, ["c", 1, "n", 1]);
    console.log("intel-stream tests ok");
    console.log("# done test_intel_stream.js");
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
