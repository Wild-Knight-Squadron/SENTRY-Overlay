// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// archived / history Game.log events must never change
// the current shard, location, party or session. Only the live Game.log may.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createContactBook } = require("../src/main/contacts");
const AR = require("../src/main/archive-reader");

const LIVE = "pub_use1b_12326004_150";
const OLD = "pub_euw1b_11111111_020";
const OLD2 = "pub_use1b_22222222_030";
const mk = () => createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "cb126-")) });
const now = Date.parse("2026-10-16T20:00:00Z");
const live = (o) => Object.assign({ ts: now - 1000 }, o);
const hist = (o) => Object.assign({ history: true }, o);
const arch = (o) => Object.assign({ history: true, archive: true }, o);

// 1) Live shard set, then archive events from another shard: current state unchanged.
{
  const cb = mk();
  cb.ingest([
    live({ type: "local", via: "legacy-login", handle: "synthpilota", playerGEID: "200000000011" }),
    live({ type: "shard", via: "join-pu", shardId: LIVE }),
    live({ type: "session", session: "live-session", handle: "synthpilota" }),
    live({ type: "location", location: "Stanton2_Orison", handle: "synthpilota" }),
    live({ type: "env", envSession: "live-env" }),
    live({ type: "party-state", action: "self-joined" }),
  ], now);
  const before = JSON.parse(JSON.stringify(cb.observer()));
  const partyBefore = JSON.stringify(cb.partySummary());
  const t0 = Date.parse("2026-10-01T10:00:00Z");
  cb.ingest([
    arch({ ts: t0, type: "shard", via: "join-pu", shardId: OLD }),
    arch({ ts: t0 + 1, type: "shard", via: "update", shardId: OLD }),
    arch({ ts: t0 + 2, type: "local", via: "legacy-login", handle: "SynthOtherAcct", playerGEID: "200000000099" }),
    arch({ ts: t0 + 3, type: "player", via: "handle-tag", handle: "SynthOldPilot", shardId: OLD }),
    arch({ ts: t0 + 4, type: "session", session: "old-session", handle: "SynthOldPilot" }),
    arch({ ts: t0 + 5, type: "location", location: "Pyro_Ruin", handle: "SynthOldPilot" }),
    arch({ ts: t0 + 6, type: "hud", kind: "armistice", action: "enter" }),
    arch({ ts: t0 + 7, type: "env", envSession: "old-env" }),
    arch({ ts: t0 + 8, type: "party-state", action: "leave" }),
    arch({ ts: t0 + 9, type: "party", action: "in", ruleId: "party-in", entityId: "300000000001", handle: "SynthOldMate" }),
    arch({ ts: t0 + 10, type: "party-ship", entityId: "9000001" }),
    arch({ ts: t0 + 11, type: "disconnect", handle: "synthpilota", session: "old-session" }),
    arch({ ts: t0 + 12, type: "shard", via: "session-start", clear: true }),
  ], now);
  const after = cb.observer();
  assert.strictEqual(after.shardId, LIVE, "archive must not change current shard");
  assert.deepStrictEqual(after.shardEvidence, before.shardEvidence, "shard evidence stays the live one");
  assert.strictEqual(after.session, before.session, "archive must not change session");
  assert.strictEqual(after.jurisdiction, before.jurisdiction, "archive must not change location");
  assert.strictEqual(after.armistice, before.armistice, "archive must not change HUD state");
  assert.strictEqual(after.ts, before.ts, "archive must not move observer time");
  assert.strictEqual(JSON.stringify(cb.partySummary()), partyBefore, "archive must not change party");
  assert.strictEqual(cb.snapshot().localHandle, "synthpilota", "archive must not change who you are");
  const rows = cb.list(0, now);
  const old = rows.find((r) => r.handle === "SynthOldPilot");
  assert.ok(old, "archive still produces history rows");
  assert.strictEqual(old.lastSeenAt, t0 + 5, "history rows keep their own timestamps");
  assert.strictEqual(old.shardId, OLD, "history rows carry the shard of THEIR log");
  assert.strictEqual(old.archiveOnly, true);
  const mate = rows.find((r) => r.handle === "SynthOldMate");
  assert.ok(!mate || !mate.party, "past party lines never mark a row as in your party");
}

// 2) Current Game.log history: never moves the shard while read; seeds once at the end
// only when live lines named none. Archive never seeds.
{
  const cb = mk();
  cb.ingest([arch({ ts: now - 900000, type: "shard", via: "join-pu", shardId: OLD2 })], now);
  assert.strictEqual(cb.seedShardFromLiveHistory(), false, "archive shard is never a seed");
  cb.ingest([
    hist({ ts: now - 600000, type: "shard", via: "join-pu", shardId: OLD }),
    hist({ ts: now - 500000, type: "shard", via: "session-start", clear: true }),
    hist({ ts: now - 400000, type: "shard", via: "join-pu", shardId: LIVE }),
  ], now);
  assert.strictEqual(cb.snapshot().shardId, "", "history must not set the shard while it is read");
  assert.strictEqual(cb.seedShardFromLiveHistory(), true);
  assert.strictEqual(cb.snapshot().shardId, LIVE, "latest same-session shard of the live Game.log");
  assert.strictEqual(cb.observer().shardEvidence.fromHistory, true);
  assert.strictEqual(cb.seedShardFromLiveHistory(), false, "seed only once / never over a known shard");
}
{
  const cb = mk();
  cb.ingest([live({ type: "shard", via: "join-pu", shardId: LIVE })], now);
  cb.ingest([hist({ ts: now - 400000, type: "shard", via: "join-pu", shardId: OLD })], now);
  assert.strictEqual(cb.seedShardFromLiveHistory(), false);
  assert.strictEqual(cb.snapshot().shardId, LIVE, "live shard wins over the file's older part");
}
{
  // history ended in a disconnect/new session: nothing to seed.
  const cb = mk();
  cb.ingest([live({ type: "local", via: "legacy-login", handle: "synthpilota" })], now);
  cb.ingest([
    hist({ ts: now - 400000, type: "shard", via: "join-pu", shardId: OLD }),
    hist({ ts: now - 300000, type: "disconnect", handle: "synthpilota" }),
  ], now);
  assert.strictEqual(cb.seedShardFromLiveHistory(), false);
}

// 3) Live lines still set and switch the shard (regression).
{
  const cb = mk();
  cb.ingest([live({ type: "shard", via: "join-pu", shardId: OLD })], now);
  cb.ingest([live({ type: "shard", via: "update", shardId: LIVE })], now);
  assert.strictEqual(cb.snapshot().shardId, LIVE);
}

// 4) Rows known only from archives are not stamped with the current shard later.
{
  const cb = mk();
  cb.ingest([arch({ ts: now - 9e8, type: "player", via: "handle-tag", handle: "SynthGhost" })], now);
  cb.ingest([live({ type: "shard", via: "join-pu", shardId: LIVE })], now);
  const g = cb.list(0, now).find((r) => r.handle === "SynthGhost");
  assert.ok(g && g.shardId !== LIVE, "archive-only row keeps no/its own shard");
}

// 5) End to end: real logbackups file through the archive reader into the book.
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ar126-"));
  const bk = path.join(dir, "logbackups");
  fs.mkdirSync(bk);
  const gameLog = path.join(dir, "Game.log");
  fs.writeFileSync(gameLog, "");
  fs.writeFileSync(path.join(bk, "Game Build(1) 01 Oct 26 (10 00 00).log"), [
    "<2026-10-01T10:00:00.000Z> [Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 2 - geid 200000000099 - accountId 100009 - name SynthOtherAcct - state STATE_CURRENT [Team_GameServices][Login]",
    `<2026-10-01T10:00:05.000Z> [Notice] <Join PU> address[192.0.2.10] port[1] shard[${OLD}] locationId[1] [Team_GameServices][GIM][Matchmaking]`,
    `<2026-10-01T10:00:06.000Z> [SessionIDManager] shard id: ${OLD}`,
    "",
  ].join("\n"));
  const cb = mk();
  cb.ingest([
    live({ type: "local", via: "legacy-login", handle: "synthpilota" }),
    live({ type: "shard", via: "join-pu", shardId: LIVE }),
  ], now);
  const got = [];
  const r = AR.createArchiveReader({
    progressPath: path.join(dir, "p.json"), busy: () => false, pauseMs: 0,
    onEvents: (evs) => { got.push(...evs); cb.ingest(evs); },
  });
  r.start(gameLog, 3);
  for (let i = 0; i < 200 && r.status().state !== "done"; i++) await new Promise((res) => setTimeout(res, 10));
  assert.strictEqual(r.status().state, "done");
  assert.ok(got.some((e) => e.type === "shard" && e.shardId === OLD), "fixture produced an archived shard event");
  assert.ok(got.every((e) => e.archive === true && e.history === true && Number.isFinite(e.ts)), "archive events carry flags and own timestamps");
  assert.strictEqual(cb.snapshot().shardId, LIVE, "archive reader must not change current shard");
  assert.strictEqual(cb.snapshot().localHandle, "synthpilota");
  console.log("test_0126_archive_shard: ok");
  console.log("# done test_0126_archive_shard.js");
})().catch((e) => { console.error(e); process.exit(1); });
