// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.113: shard from <Update Shard Id> / <Join PU>; never local_shard; earlier rows get it retroactively.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const LP = require("../src/renderer/log-parse");
const { createContactBook } = require("../src/main/contacts");

const SHARD = "pub_use1b_12881860_180";
const LINES = [
  "<2026-10-15T14:00:00.000Z> [Notice] <Join PU> address[x] port[1] shard[local_shard] locationId[1] [Team_Network]",
  "<2026-10-15T14:00:00.100Z> [Notice] <Update Shard Id> New Shard Id: local_shard. [Team_Network]",
  "<2026-10-15T14:00:01.000Z> [Notice] <Seed> shardId[local_shard] [Team_Network]",
  "<2026-10-15T14:15:25.808Z> [Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 2 - geid 200000000011 - accountId 100001 - name synthpilota - state STATE_CURRENT [Team_GameServices][Login]",
  `<2026-10-15T14:16:00.000Z> [Notice] <Update Shard Id> New Shard Id: ${SHARD}. [Team_Network]`,
  `<2026-10-15T14:16:01.000Z> [Notice] <Join PU> address[x] port[1] shard[${SHARD}] locationId[1] [Team_Network]`,
];
const ctx = LP.createParseContext();
const book = createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "sentry-shard-")) });
const shards = [];
for (const line of LINES) {
  const c = LP.classifyLine(line, ctx);
  for (const ev of c.events || []) if (ev.type === "shard") shards.push(ev.shardId);
  if (c.events && c.events.length) book.ingest(c.events);
}
assert.deepStrictEqual(shards, [SHARD, SHARD], "local_shard never emitted; trailing period stripped");
assert.strictEqual(book.observer().shardId, SHARD);
const me = book.list(0).find((r) => r.handle === "synthpilota");
assert.ok(me, "login row");
assert.strictEqual(me.shardId, SHARD, "login row seen before the shard gets it retroactively");
console.log("shard detect: update/join parsed, local_shard ignored, retroactive attach ok");
console.log("# done test_shard_detect.js");
