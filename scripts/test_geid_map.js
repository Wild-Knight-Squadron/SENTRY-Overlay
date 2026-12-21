// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.112 shard geid map. Party markers in Game.log carry only
// geids; players appear once their RSI handle is known (Game.log or shard map).
// Lines below are sanitized from a real Game.log (names and ids replaced).
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const LP = require("../src/renderer/log-parse");
const { createContactBook } = require("../src/main/contacts");
const { createGeidMap } = require("../src/main/geid-map");
const { laneForPath } = require("../src/main/api-backoff");

const SELF = "200000000011";
const M1 = "200000000002"; // party member, named later by the shard map
const M2 = "200000000003"; // party member nobody can name
const SHARD = "pub_use1b_12345678_100";
const LINES = [
  `<2026-10-15T14:15:20.000Z> [Notice] <Join PU> address[x] port[1] shard[${SHARD}] locationId[1] [Team_Network]`,
  `<2026-10-15T14:15:25.808Z> [Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 2 - geid ${SELF} - accountId 100001 - name SynthPilotE - state STATE_CURRENT [Team_GameServices][Login]`,
  `<2026-10-15T16:27:14.117Z> [Notice] <SHUDEvent_OnNotification> Added notification "Inviter_One`,
  `<2026-10-15T16:27:14.117Z> Party Invite Received: Accept Invitation?: " [100] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`,
  `<2026-10-15T16:27:16.134Z> [Notice] <Accept invitation> Client ${SELF} accept invitation 00000000-1111-2222-3333-444444444444 [Team_GameServices][Social]`,
  `<2026-10-15T16:27:16.229Z> [Notice] <SHUDEvent_OnNotification> Added notification "You have joined`,
  `<2026-10-15T16:27:16.229Z> party: " [101] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`,
  `<2026-10-15T16:27:16.382Z> [Notice] <CPartyMarkerComponent RWES> Streamed in party marker id 900000000001. TrackedEntityId: ${M1} [Team_GameServices][EntitySubscription]`,
  `<2026-10-15T16:27:16.382Z> [Notice] <CPartyMarkerComponent RWES> Streamed in party marker id 900000000002. TrackedEntityId: ${M2} [Team_GameServices][EntitySubscription]`,
  `<2026-10-15T16:27:16.493Z> [Notice] <CPartyMarkerComponent RWES> Streamed in party marker id 900000000003. TrackedEntityId: ${SELF} [Team_GameServices][EntitySubscription]`,
];

function setup(opts) {
  const ctx = LP.createParseContext();
  const book = createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "sentry-geid-")) });
  const calls = [];
  const server = { map: [], refuse: 0 };
  const state = { sharing: Boolean(opts && opts.sharing), signedIn: true };
  const gm = createGeidMap({
    validHandle: (h) => LP.isPlausibleHandle(h),
    enabled: () => state.sharing,
    signedIn: () => state.signedIn,
    getShard: () => (book.observer() || {}).shardId || "",
    api: {
      report: async (body) => { calls.push(["report", body]); return { ok: true }; },
      lookup: async (geids) => {
        calls.push(["lookup", geids.slice()]);
        if (server.refuse) return { status: server.refuse, retry_after: 120 };
        return { found: server.map.filter((r) => geids.includes(r.geid)) };
      },
    },
    onResolve: (g, h) => book.learnGeid(g, h),
  });
  const feed = (lines) => {
    for (const line of lines) {
      const c = LP.classifyLine(line, ctx);
      if (c.events && c.events.length) {
        book.ingest(c.events);
        gm.observe(c.events);
      }
    }
  };
  return { ctx, book, gm, calls, server, state, feed };
}
const rows = (book) => book.list(0).filter((r) => r.kind !== "ship");
// Other party members only; your own row (SynthPilotE) is in party too since .
const partyNames = (book) => rows(book).filter((r) => r.party && r.handle !== "SynthPilotE").map((r) => r.handle).sort();

(async () => {
  // 1. Before the map: party members are tracked silently, nobody is listed by geid.
  const a = setup({ sharing: true });
  a.feed(LINES);
  assert.strictEqual((a.book.observer() || {}).shardId, SHARD, "shard detected from Game.log");
  assert.deepStrictEqual(partyNames(a.book), [], "no unnamed party rows");
  assert.ok(rows(a.book).some((r) => r.handle === "SynthPilotE" && r.party), "you are in your party");
  assert.ok(!rows(a.book).some((r) => /^\d+$/.test(String(r.handle))), "no geid shown as a name");
  assert.strictEqual(a.book.partySummary().markers, 2);
  assert.strictEqual(a.gm.handleFor(SELF), "SynthPilotE", "own login line paired");

  // 2. Sharing on: own pair is reported once with the shard.
  await a.gm.step();
  const rep = a.calls.find((c) => c[0] === "report");
  assert.ok(rep, "reported");
  assert.strictEqual(rep[1].shard_id, SHARD);
  assert.deepStrictEqual(rep[1].pairs, [{ geid: SELF, handle: "SynthPilotE", via: "login" }]);
  // 0.1.115: no table. Only the unnamed geids seen in Game.log are asked about (SELF is known).
  const look1 = a.calls.find((c) => c[0] === "lookup");
  assert.ok(look1, "looked up unknown party geids");
  assert.deepStrictEqual(look1[1].sort(), [M1, M2].sort());
  assert.ok(!a.calls.some((c) => c[0] === "checkin" || c[0] === "updates"), "no table download");

  // 3. Server now knows M1: still cached-negative for 5 minutes -> no repeat ask.
  a.server.map.push({ geid: M1, handle: "SynthPilotTwo" });
  for (let i = 0; i < 3; i += 1) await a.gm.step();
  assert.strictEqual(a.calls.filter((c) => c[0] === "lookup").length, 1, "negative answers cached");
  assert.strictEqual(a.gm.stats().negative, 2);

  // 5. Shard change drops caches; a party geid seen there is asked again, and named.
  a.feed([`<2026-10-15T17:00:00.000Z> [Notice] <Join PU> address[x] port[1] shard[pub_euw1a_99999999_200] locationId[1] [Team_Network]`]);
  a.feed([`<2026-10-15T17:00:05.000Z> [Notice] <CPartyMarkerComponent RWES> Streamed in party marker id 900000000001. TrackedEntityId: ${M1} [Team_GameServices][EntitySubscription]`]);
  await a.gm.step();
  const look2 = a.calls.filter((c) => c[0] === "lookup").pop();
  assert.deepStrictEqual(look2[1], [M1]);
  assert.deepStrictEqual(partyNames(a.book), ["SynthPilotTwo"]);
  assert.strictEqual(a.gm.handleFor(M1), "SynthPilotTwo");
  // Found answers are cached (1 h): not asked again.
  await a.gm.step();
  assert.strictEqual(a.calls.filter((c) => c[0] === "lookup").length, 2);
  assert.strictEqual(a.book.observer().shardEvidence.via, "join-pu", "shard-join evidence recorded");
  // Later marker events for a named geid keep the name.
  a.feed([`<2026-10-15T17:01:41.308Z> [Notice] <CPartyMarkerComponent RWES> Streamed in party marker id 900000000001. TrackedEntityId: ${M1} [Team_GameServices][EntitySubscription]`]);
  assert.deepStrictEqual(partyNames(a.book), ["SynthPilotTwo"]);

  // 6. 0.1.113: geid map off is two-way: nothing reported AND nothing pulled.
  const b = setup({ sharing: false });
  b.server.map = [{ geid: M1, handle: "SynthPilotTwo" }];
  b.feed(LINES);
  for (let i = 0; i < 4; i += 1) await b.gm.step();
  assert.deepStrictEqual(b.calls, [], "geid map off: no report, no lookup");
  assert.deepStrictEqual(partyNames(b.book), [], "nothing pulled from the shard table");
  // Turning it off mid-session drops the queue and the cursor.
  a.state.sharing = false;
  const before = a.calls.length;
  a.feed(LINES);
  await a.gm.step();
  assert.strictEqual(a.calls.length, before, "off mid-session: no further calls");
  assert.strictEqual(a.gm.stats().pending, 0);
  assert.strictEqual(a.gm.stats().wanted, 0);

  // 7. Signed out: no network at all.
  const c = setup({ sharing: true });
  c.state.signedIn = false;
  c.feed(LINES);
  await c.gm.step();
  assert.deepStrictEqual(c.calls, []);

  // 8. Untrusted lines never produce pairs; server rows never override Game.log.
  const d = setup({ sharing: true });
  d.gm.observe([{ type: "player", handle: "SynthSomeone", playerGEID: M2, ruleId: "presence-handle-geid" }]);
  assert.strictEqual(d.gm.handleFor(M2), "");
  d.gm.learn(M2, "RealName", "gamelog");
  d.gm.learn(M2, "Spoofed", "shard");
  assert.strictEqual(d.gm.handleFor(M2), "RealName");
  assert.strictEqual(d.gm.learn("12", "Bad", "shard"), false);
  assert.strictEqual(d.gm.learn(M1, "ownerId", "shard"), false);

  // 8b. 0.1.113: no lookup crosses shards. A shard change drops the old table.
  const e = setup({ sharing: true });
  e.feed(LINES);
  await e.gm.step();
  e.gm.learn(M1, "SynthPilotTwo", "shard");
  assert.strictEqual(e.gm.handleFor(M1), "SynthPilotTwo");
  e.gm.observe([{ type: "shard", shardId: "pub_euw1a_99999999_200" }]);
  assert.strictEqual(e.gm.handleFor(M1), "", "geid from another shard is not reused");
  assert.strictEqual(e.gm.knownShard(), "pub_euw1a_99999999_200");

  // 8c. Client cache follows the server's 1-hour rule.
  const { createGeidMap: mk, PAIR_TTL_MS } = require("../src/main/geid-map");
  assert.strictEqual(PAIR_TTL_MS, 3600000);
  let clock = 1000;
  const f = mk({ enabled: () => true, signedIn: () => true, now: () => clock });
  f.learn(M1, "SynthPilotTwo", "shard");
  clock += 59 * 60 * 1000;
  f.learn(M1, "SynthPilotTwo", "shard"); // re-seen: refreshes
  clock += 30 * 60 * 1000;
  assert.strictEqual(f.handleFor(M1), "SynthPilotTwo", "refreshed pair kept");
  clock += 31 * 60 * 1000;
  assert.strictEqual(f.handleFor(M1), "", "pair not updated for 1 hour is dropped");

  // 9. Lane: geid-map traffic is core (heartbeat), never debug.
  assert.strictEqual(laneForPath("/api/v1/overlay/geid-map/report", "POST"), "heartbeat");
  assert.strictEqual(laneForPath("/api/v1/overlay/geid-map/lookup?geid=200000000002", "GET"), "heartbeat");

  // 10b. Pending reminder: a later answer arrives on the heartbeat for a geid we asked about.
  const h = setup({ sharing: true });
  h.feed(LINES);
  await h.gm.step(); // asks M1, M2 -> unknown
  assert.strictEqual(h.gm.deliver([{ geid: M2, handle: "SynthPilotSix" }, { geid: "200000000099", handle: "SynthNotAsked" }]), 1);
  assert.strictEqual(h.gm.handleFor(M2), "SynthPilotSix");
  assert.strictEqual(h.gm.handleFor("200000000099"), "", "answers we never asked for are ignored");
  h.state.sharing = false;
  assert.strictEqual(h.gm.deliver([{ geid: M1, handle: "SynthPilotTwo" }]), 0, "off: nothing learned");

  // 11. Batches never exceed 10; refusal (rate limit / unverified shard) backs off.
  const g = setup({ sharing: true });
  g.feed(LINES.slice(0, 2));
  for (let i = 0; i < 25; i += 1) g.gm.observe([{ type: "party", action: "in", entityId: String(300000000000 + i), ruleId: "party-in" }]);
  await g.gm.step();
  const gl = g.calls.filter((c) => c[0] === "lookup");
  assert.strictEqual(gl.length, 1);
  assert.strictEqual(gl[0][1].length, 10);
  g.server.refuse = 429;
  await g.gm.step();
  await g.gm.step();
  assert.strictEqual(g.calls.filter((c) => c[0] === "lookup").length, 2, "backs off after a refusal");

  // 10. The Entity ID column never shows a player's geid.
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "contacts.js"), "utf8");
  assert.ok(!src.includes('if (col.id === "entityId") return row.entityId || row.shipId || empty;'));

  console.log("geid map: silent tracking, two-way on/off, one-at-a-time lookup of unnamed party geids ok");
  console.log("# done test_geid_map.js");
})().catch((err) => { console.error(err); process.exit(1); });
