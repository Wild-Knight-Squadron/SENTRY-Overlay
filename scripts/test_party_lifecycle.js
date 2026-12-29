// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.98 party lifecycle: the party view resets when you leave or
// switch parties, shows only current members, and never counts you as a member.

// Part 1 replays a synthetic session (no real player data).
// Part 2 (optional) replays real Game.log files kept OFF the repo:
// SENTRY_PARTY_REPLAY_PACK=/path/pack.json SENTRY_PARTY_REPLAY_LOGS=/a/Game.log:/b/Game.log node scripts/test_party_lifecycle.js
// and checks the final party state against counts derived straight from the raw log.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const LP = require("../src/renderer/log-parse");
const { createContactBook } = require("../src/main/contacts");

function replay(lines, pack, onLine) {
  const ctx = LP.createParseContext();
  if (pack) ctx.pack = pack;
  const book = createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "sentry-party-")) });
  lines.forEach((line, i) => {
    if (line) {
      const c = LP.classifyLine(line, ctx, pack ? pack.ignore : undefined);
      if (c.events && c.events.length) book.ingest(c.events);
    }
    if (onLine) onLine(i + 1, book, ctx);
  });
  return { book, ctx };
}
const partyRows = (book) => book.list(0).filter((r) => r.kind !== "ship" && r.party);

// ---------- Part 1: synthetic session ----------
// Party notice rules exactly as served by parsepack 2026.10.10-1 (subset).
const PARTY_RULES = [
  {
    "id": "parse:party-member-join",
    "kind": "parse",
    "mode": "regex",
    "regex": "(?:^|>)\\s*([A-Za-z][A-Za-z0-9_-]{1,31})\\s+has joined the party\\.: \" \\[(\\d+)\\] to queue\\.",
    "type": "party",
    "via": "party",
    "fields": {
      "handle": 1,
      "notificationId": 2,
      "action": "in"
    }
  },
  {
    "id": "parse:party-member-leave",
    "kind": "parse",
    "mode": "regex",
    "regex": "(?:^|>)\\s*([A-Za-z][A-Za-z0-9_-]{1,31})\\s+has left the party\\.: \" \\[(\\d+)\\] to queue\\.",
    "type": "party",
    "via": "party leave",
    "fields": {
      "handle": 1,
      "displayName": 1,
      "notificationId": 2,
      "action": "out",
      "nameKind": "display-or-handle"
    }
  },
  {
    "id": "intel:party-leader",
    "regex": "(?:^|>)\\s*([A-Za-z][A-Za-z0-9_-]{1,31})\\s+is now party leader\\.: \" \\[(\\d+)\\] to queue\\.",
    "type": "party",
    "via": "party-leader",
    "fields": {
      "handle": 1,
      "notificationId": 2,
      "action": "leader"
    },
    "kind": "parse",
    "mode": "regex"
  }
];
const PARTY_PACK = LP.compilePack({ hashId: "test-party", chunks: [{ id: "parse", kind: "parse", rules: PARTY_RULES }] });
const SELF = "200000000077";
const t = (s) => `<2026-10-10T01:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000Z>`;
const marker = (s, dir, geid, id) => `${t(s)} [Notice] <CPartyMarkerComponent ${dir === "in" ? "RWES" : "UFES"}> ${dir === "in" ? "Streamed in" : "Streaming out"} party marker id ${id}. TrackedEntityId: ${geid} [Team_CoreGameplayFeatures][Social]`;
const actor = (s, h, geid) => `${t(s)} [Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid ${geid} - accountId 1 - name ${h} - state STATE_CURRENT [Team_GameServices][Login]`;
const S = [
  actor(0, "SynthSelf", SELF),
  `${t(1)} [Notice] <Expect Incoming Connection> Player[SynthSelf] geid ${SELF} [Team_Network]`,
  marker(2, "in", SELF, 9001),
  marker(3, "in", "200000000101", 9101),
  marker(3, "in", "200000000102", 9102),
  `${t(4)} [Notice] <SHUDEvent_OnNotification> Added notification "New Member Joined`,
  `${t(4)} SynthMemberA has joined the party.: " [1] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`,
  `${t(5)} SynthMemberB has joined the party.: " [2] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`,
  `${t(5)} SynthMemberB has joined the party.: " [2], Action: Next [Team_CoreGameplayFeatures][Missions][Comms]`,
  // ...party 1 continues, then we leave it
  `${t(100)} [Notice] <Leave group> Client ${SELF} leave group 11111111-1111-4111-8111-111111111111 [Team_CoreGameplayFeatures][Social]`,
  `${t(100)} [Notice] <SHUDEvent_OnNotification> Added notification "You have left the party.`,
  `${t(100)} : " [3] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`,
  marker(101, "out", SELF, 9001),
];
const CHECK_AFTER_LEAVE = S.length;
S.push(
  // party 2: accept an invite, join, the old party's disband notice arrives late
  `${t(200)} [Notice] <Accept invitation> Client ${SELF} accept invitation 22222222-2222-4222-8222-222222222222 [Team_CoreGameplayFeatures][Social]`,
  `${t(201)} [Notice] <SHUDEvent_OnNotification> Added notification "You have joined`,
  `${t(201)} party: " [4] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`,
  `${t(201)} [Notice] <SHUDEvent_OnNotification> Added notification "Party Disbanded`,
  `${t(201)} The party has been disbanded.: " [5] to queue. New queue size: 2, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`,
  marker(202, "out", "200000000101", 9101),
  marker(202, "in", "200000000201", 9201),
  marker(202, "in", "200000000202", 9202),
  marker(202, "in", SELF, 9002),
  marker(210, "in", "200000000203", 9203),
  `${t(211)} [Notice] <SHUDEvent_OnNotification> Added notification "New Party Leader`,
  `${t(211)} SynthLeaderC is now party leader.: " [6] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`,
  marker(300, "out", "200000000203", 9203),
);
{
  let afterLeave = null;
  let duringParty1 = null;
  const { book, ctx } = replay(S, PARTY_PACK, (n, b) => {
    if (n === 8) duringParty1 = b.partySummary();
    if (n === CHECK_AFTER_LEAVE) afterLeave = { s: b.partySummary(), rows: partyRows(b).length };
  });
  assert.strictEqual(ctx.localGEID, SELF);
  assert.strictEqual(duringParty1.active, true);
  assert.strictEqual(duringParty1.markers, 2, "party 1: two other members (you are not a member)");
  assert.strictEqual(afterLeave.s.active, false, "left party: not in a party");
  assert.strictEqual(afterLeave.s.members, 0);
  assert.strictEqual(afterLeave.rows, 0, "left party: no contact (and not you) still flagged as party");
  const end = book.partySummary();
  assert.strictEqual(end.active, true, "late disband of the old party does not end the new one");
  assert.strictEqual(end.markers, 2, "party 2: two current members after one streamed out");
  const rows = partyRows(book).map((r) => r.handle);
  // your own row shows as in party while you are in one.
  assert.deepStrictEqual(rows.sort(), ["SynthLeaderC", "SynthSelf"], "only current members (and you) are flagged; party 1 names are cleared");
  assert.strictEqual(end.leader, "SynthLeaderC");
}

// ---------- Part 2: optional replay of real logs (kept off the repo) ----------
function truthFromRaw(lines, uptoLine) {
  // Independent of the Overlay parser: party epochs from <Leave group>/<Accept invitation>,
  // members from other players' party markers.
  let self = "";
  let active = false;
  const members = new Set();
  for (let i = 0; i < uptoLine; i += 1) {
    const l = lines[i] || "";
    const login = l.match(/<AccountLoginCharacterStatus_Character>.*\bgeid (\d+)/);
    if (login) self = login[1];
    const c = l.match(/<(Leave group|Accept invitation)> Client (\d+)/);
    if (c) {
      self = c[2];
      members.clear();
      active = c[1] === "Accept invitation";
      continue;
    }
    const m = l.match(/(Streamed in|Streaming out) party marker id \d+\. TrackedEntityId: (\d+)/);
    if (!m) continue;
    if (m[1] === "Streamed in") active = true;
    if (self && m[2] === self) continue;
    if (m[1] === "Streamed in") members.add(m[2]);
    else members.delete(m[2]);
  }
  if (!self) { // no structured line yet: learn our GEID from a later line, then drop it
    const all = lines.join("\n").match(/<(?:Leave group|Accept invitation)> Client (\d+)/);
    if (all) members.delete(all[1]);
  }
  return { active, members: members.size };
}

const replayLogs = (process.env.SENTRY_PARTY_REPLAY_LOGS || "").split(":").filter(Boolean);
if (replayLogs.length && process.env.SENTRY_PARTY_REPLAY_PACK) {
  const pack = LP.compilePack(JSON.parse(fs.readFileSync(process.env.SENTRY_PARTY_REPLAY_PACK, "utf8")));
  for (const file of replayLogs) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    const checkpoints = new Map();
    lines.forEach((l, i) => {
      if (/<Leave group>/.test(l)) checkpoints.set(i + 1, "after-leave");
      if (/<Accept invitation>/.test(l) && i > 0) checkpoints.set(i, "before-switch");
    });
    checkpoints.set(lines.length, "end");
    const results = [];
    replay(lines, pack, (n, book) => {
      if (!checkpoints.has(n)) return;
      const want = truthFromRaw(lines, n);
      const got = book.partySummary();
      const label = `${path.basename(file)}@${checkpoints.get(n)}`;
      assert.strictEqual(got.active, want.active, `${label}: in a party`);
      assert.strictEqual(got.markers, want.members, `${label}: current member count`);
      if (!want.active) assert.strictEqual(partyRows(book).length, 0, `${label}: no stale party rows`);
      results.push(`${label}: active=${got.active} members=${got.markers} named=${got.named}`);
    });
    for (const r of results) console.log("  replay", r);
  }
}

console.log("test_party_lifecycle ok");
console.log("# done test_party_lifecycle.js");
