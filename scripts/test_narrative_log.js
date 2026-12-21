// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const NM = require("../src/renderer/narrative-map");
const { createNarrativeBuffer, eventIdentity } = require("../src/main/narrative-buffer");
const { createNarrativeGate, SIGHTING_COOLDOWN_MS, COLLISION_COLLAPSE_MS, STATE_CAP, SHARED_PER_SENDER_CAP } = require("../src/main/narrative-filter");
const IntelGate = require("../src/main/intel-gate");
const IntelStream = require("../src/renderer/intel-stream");
const SD = require("../src/main/settings-defaults");
const UiFixture = require("../src/main/ui-fixture");

const ctx = { localHandle: "SynthPilotA" };

{
  assert.strictEqual(NM.mapEvent({ type: "local", handle: "SynthPilotA", ts: 1, ruleId: "account-login-character" }, ctx), null, "login is not in-game");
  assert.strictEqual(NM.mapEvent({ type: "session", handle: "SynthPilotA", ts: 2 }, ctx), null, "session connected is not in-game");
  assert.strictEqual(NM.mapEvent({ type: "player", handle: "SynthBob", via: "comms", ts: 3 }, ctx), null, "comms connected is dropped");
  assert.strictEqual(NM.mapEvent({ type: "reader", handle: "SynthBob", ts: 4 }, ctx), null, "name reader is our tool");
  assert.strictEqual(NM.mapEvent({ type: "loot", handle: "SynthPilotA", ts: 5 }, ctx), null, "loot marker is internal");
  assert.strictEqual(NM.mapEvent({ type: "player", handle: "SynthPilotA", via: "channel-join", ts: 6 }, ctx), null, "You are nearby is dropped");
  assert.strictEqual(NM.mapEvent({ type: "location", handle: "SynthPilotA", ts: 7 }, ctx), null, "location update with no place is dropped");
  assert.strictEqual(NM.mapEvent({ type: "mission", ts: 8 }, ctx), null, "mission with no title is dropped");
}

{
  const keep = { type: "local", handle: "SynthPilotA", ts: Date.now(), logTs: Date.now(), via: "tail-keep", ruleId: "local-keep" };
  assert.ok(NM.isKeepAlive(keep), "tail-keep is a contact heartbeat");
  assert.ok(NM.skip(keep), "keep-alive is not a narrative event");
  assert.strictEqual(NM.mapEvent(keep, ctx), null, "keep-alive is not a Login row");
  assert.deepStrictEqual(NM.mapEvents([keep, { type: "local", handle: "SynthPilotA", ts: 1, ruleId: "account-login-character" }], ctx), []);
}

{
  const party = NM.mapEvent({ type: "party", action: "in", handle: "SynthBob", ts: 2 }, ctx);
  assert.strictEqual(party.text, "SynthBob joined your party");
  assert.strictEqual(party.type, "party");
  assert.strictEqual(party.typeLabel, "Party join");
  assert.strictEqual(party.sourceLabel, "SynthPilotA");
}

{
  const qt = NM.mapEvent({ type: "location", via: "qt-route", handle: "SynthPilotA", location: "Hurston", ts: 3 }, ctx);
  assert.strictEqual(qt.text, "You quantum traveled to Hurston");
  assert.strictEqual(qt.type, "travel");
  assert.strictEqual(qt.typeLabel, "Quantum travel");
}

{
  const hangar = NM.mapEvent({ type: "player", via: "hangar-exit", handle: "SynthPilotA", ts: 4 }, ctx);
  assert.ok(/exiting hangar|left a hangar/i.test(hangar.text), hangar.text);
  assert.strictEqual(hangar.typeLabel, "Hangar exit");
}

{
  const ship = NM.mapEvent({
    type: "player", handle: "SynthAlice", shipClass: "DRAK_Cutlass", location: "PortOlisar", ts: 5,
  }, ctx);
  assert.ok(/SynthAlice/.test(ship.text) && /Cutlass/.test(ship.text) && /Port Olisar/.test(ship.text), ship.text);
}

{
  const shared = NM.mapEvent({
    type: "player", handle: "SynthAlice", location: "Area18", source: "intel-stream",
    senderHandle: "SynthRook", senderOrg: "SYNTHNITE", ts: 6,
  }, ctx);
  assert.strictEqual(shared.source, "shared");
  assert.strictEqual(shared.sourceLabel, "SynthRook");
  assert.strictEqual(shared.sourceSecondary, "SYNTHNITE");
  assert.ok(!/^shared$/i.test(shared.sourceLabel));
  assert.ok(!/shared by/i.test(shared.sourceLabel));
  assert.ok(/SynthAlice/.test(shared.text) && /Area18/.test(shared.text), shared.text);
}

// 0.1.138 (ticket 1172): a shared event only names an org when the event itself
// carries one (the grant's org); the retired sharerOrgs ctx fallback is gone.
{
  const sharedOrg = NM.mapEvent({
    type: "player", handle: "SynthNoxX", location: "Lorville", source: "intel-stream",
    senderHandle: "SynthRook", ts: 7,
  }, ctx);
  assert.strictEqual(sharedOrg.sourceLabel, "SynthRook");
  assert.strictEqual(sharedOrg.sourceSecondary, "", "no org from the sender's public orgs");
}

{
  const hud = NM.mapEvent({ type: "hud", kind: "hangar", action: "queued", ts: 7 }, ctx);
  assert.strictEqual(hud.text, "You joined the hangar queue");
  assert.strictEqual(hud.typeLabel, "Hangar queue");
}

{
  const unk = NM.mapEvent({ type: "weird-new-kind", handle: "SynthPat", location: "Lorville", ts: 8 }, ctx);
  assert.ok(unk, "unknown events get a fallback");
  assert.ok(/SynthPat/.test(unk.text), unk.text);
  assert.ok(!/sourceLine|Handle\[|</.test(unk.text), "no raw dump");
}

assert.strictEqual(NM.mapEvent({ type: "inventory", handle: "SynthPilotA" }, ctx), null, "inventory is noise");

{
  const now = Date.parse("2026-10-24T21:18:00");
  assert.strictEqual(NM.formatRelativeTime(now - (9 * 60 * 1000), now), "9 minutes ago");
  assert.strictEqual(NM.formatRelativeTime(now - 1000, now), "just now");
  assert.strictEqual(NM.formatRelativeTime(now - (2 * 60 * 60 * 1000), now), "2 hours ago");
  const exact = NM.formatExactTime(Date.parse("2026-10-24T21:09:00"));
  assert.ok(/^\d{2}:\d{2}$/.test(exact), exact);
}

{
  const buf = createNarrativeBuffer({ cap: 3, dedupeMs: 2000 });
  buf.push(NM.mapEvents([
    { type: "party", action: "in", handle: "SynthA", ts: 10 },
    { type: "party", action: "in", handle: "SynthA", ts: 11 },
    { type: "party", action: "in", handle: "SynthB", ts: 12 },
    { type: "party", action: "out", handle: "SynthC", ts: 13 },
    { type: "location", via: "qt-arrived", handle: "SynthPilotA", location: "Hurston", ts: 14 },
  ], ctx));
  assert.strictEqual(buf.size(), 3, "cap drops oldest");
  const party = buf.list({ type: "party" });
  assert.ok(party.every((r) => r.type === "party"));
  assert.ok(!JSON.stringify(buf.list()).toLowerCase().includes("hostile"));
}

{
  const { compareNarrativeRows } = require("../src/main/narrative-buffer");
  const buf = createNarrativeBuffer({ cap: 20, dedupeMs: 0 });
  buf.push([
    { text: "newest arrives first", type: "other", typeLabel: "Activity", ts: 50 },
    { text: "oldest arrives second", type: "other", typeLabel: "Activity", ts: 10 },
    { text: "middle", type: "other", typeLabel: "Activity", ts: 30 },
  ]);
  buf.push([
    { text: "late shared older line", type: "other", typeLabel: "Activity", ts: 20, source: "shared", sourceLabel: "SynthRookShare", sourceSecondary: "SYNTHNITE" },
  ]);
  const listed = buf.list();
  assert.deepStrictEqual(listed.map((r) => r.ts), [50, 30, 20, 10], "out-of-order inputs sort newest-first by event ts");
  assert.strictEqual(listed[2].sourceLabel, "SynthRookShare");
  assert.strictEqual(listed[2].sourceSecondary, "SYNTHNITE");
  const a = { ts: 20, seq: 2, id: "n2" };
  const b = { ts: 20, seq: 1, id: "n1" };
  assert.ok(compareNarrativeRows(a, b) < 0, "equal ts uses later seq first");
}

{
  const buf = createNarrativeBuffer({ cap: 20, dedupeMs: 0 });
  buf.push([
    { text: "local login", type: "other", typeLabel: "Login", ts: 10, source: "gamelog", sourceLabel: "SynthPilotA" },
    { text: "shared late", type: "other", typeLabel: "Activity", ts: 20, source: "shared", sourceLabel: "SynthRookShare" },
  ]);
  assert.strictEqual(buf.removeShared(), 1);
  assert.deepStrictEqual(buf.list().map((r) => r.source), ["gamelog"]);
  assert.strictEqual(buf.removeShared(), 0);
}

function noteLikeMain(buf, gate, events, mapCtx) {
  buf.push(gate.map(events, mapCtx));
}

{
  const gate = createNarrativeGate();
  const buf = createNarrativeBuffer({ cap: 80, dedupeMs: 0 });
  const t0 = Date.parse("2026-10-24T12:00:00Z");
  const feed = (events) => noteLikeMain(buf, gate, events, ctx);

  feed([{ type: "local", handle: "SynthPilotA", ts: t0, ruleId: "account-login-character" }]);
  feed([{ type: "session", ts: t0 + 1 }]);
  feed([{ type: "reader", handle: "SynthBob", ts: t0 + 2 }]);
  feed([{ type: "loot", handle: "SynthPilotA", ts: t0 + 3 }]);
  feed([{ type: "player", handle: "SynthPilotA", via: "channel-join", ts: t0 + 4 }]);
  feed([{ type: "player", handle: "SynthBob", via: "comms", ts: t0 + 5 }]);
  feed([{ type: "mission", ts: t0 + 6 }]);
  for (let i = 1; i <= 5; i += 1) {
    feed([{ type: "local", handle: "SynthPilotA", ts: t0 + (i * 30000), via: "tail-keep", ruleId: "local-keep" }]);
  }
  for (let i = 0; i < 6; i += 1) {
    feed([{ type: "player", handle: "SynthAlice", location: "Area18", ts: t0 + 1000 + i }]);
  }
  feed([{ type: "player", handle: "SynthAlice", location: "Lorville", ts: t0 + 20000 }]);
  feed([{ type: "player", handle: "SynthAlice", location: "Lorville", ts: t0 + 25000 }]);
  feed([{ type: "player", handle: "SynthAlice", location: "Lorville", ts: t0 + SIGHTING_COOLDOWN_MS + 30000 }]);
  for (let i = 0; i < 4; i += 1) {
    feed([{ type: "collision", className: "DRAK_Cutlass", location: "Area18", ts: t0 + 40000 + (i * 1000) }]);
  }
  feed([
    { type: "party-state", action: "self-joined", ts: t0 + 50000 },
    { type: "party-state", action: "self-joined", ts: t0 + 50010 },
    { type: "party", action: "in", handle: "SynthBob", ts: t0 + 50020 },
    { type: "party", action: "in", handle: "SynthBob", ts: t0 + 50030 },
    { type: "party", action: "leader", handle: "SynthBob", ts: t0 + 50040 },
    { type: "party", action: "leader", handle: "SynthBob", ts: t0 + 50050 },
  ]);
  feed([
    { type: "shard", shardId: "pub_a", ts: t0 + 60000 },
    { type: "shard", shardId: "pub_a", ts: t0 + 61000 },
    { type: "shard", clear: true, ts: t0 + 62000 },
    { type: "shard", clear: true, ts: t0 + 63000 },
  ]);
  feed([{ type: "location", via: "qt-route", handle: "SynthPilotA", location: "Hurston", ts: t0 + 70000 }]);
  feed([{ type: "player", handle: "SynthPax", via: "hangar-exit", ts: t0 + 71000 }]);
  feed([{ type: "pilot", handle: "SynthPilotA", shipClass: "DRAK_Cutlass", ts: t0 + 72000 }]);
  feed([{ type: "stow", handle: "SynthPilotA", ts: t0 + 73000 }]);
  feed([{ type: "asop", handle: "SynthPilotA", landingArea: "Pad 4", ts: t0 + 74000 }]);
  feed([{ type: "kill", handle: "SynthPilotA", killer: "SynthPilotA", victim: "SynthBandit", ts: t0 + 75000 }]);
  feed([{ type: "mission", title: "Bounty: SynthBandit", action: "shared", ts: t0 + 76000 }]);
  feed([{ type: "associate", handle: "SynthPax", entityId: "9", ts: t0 + 77000 }]);

  const texts = buf.list().map((r) => r.text);
  assert.ok(!texts.some((t) => /logged in|session connected|read from the screen|lootable|You are nearby|You were seen|Mission updated$/i.test(t)), texts.join(" | "));
  assert.strictEqual(texts.filter((t) => /SynthAlice nearby at Area\s*18/i.test(t)).length, 1, "first SynthAlice sighting only");
  assert.strictEqual(texts.filter((t) => /SynthAlice nearby at Lorville/i.test(t)).length, 2, "SynthAlice again on place change and after cooldown");
  const collisions = buf.list().filter((r) => /collision/i.test(r.text));
  assert.strictEqual(collisions.length, 1, "collision burst is one row");
  assert.ok(/\(x4\)/.test(collisions[0].text), collisions[0].text);
  assert.ok(collisions[0].count === 4);
  assert.strictEqual(texts.filter((t) => /joined your party/i.test(t)).length, 1, "known party members are not re-emitted");
  assert.strictEqual(texts.filter((t) => /joined a party|You joined/i.test(t)).length, 1);
  assert.strictEqual(texts.filter((t) => /is now party leader/i.test(t)).length, 1);
  assert.strictEqual(texts.filter((t) => /Joined server pub_a/i.test(t)).length, 1);
  assert.strictEqual(texts.filter((t) => /New game session/i.test(t)).length, 1);
  assert.ok(texts.some((t) => /quantum traveled to Hurston/i.test(t)));
  assert.ok(texts.some((t) => /exiting hangar|left a hangar/i.test(t)));
  assert.ok(texts.some((t) => /entered a Drake Cutlass/i.test(t)));
  assert.ok(texts.some((t) => /stowed/i.test(t)));
  assert.ok(texts.some((t) => /retrieved to Pad 4/i.test(t)));
  assert.ok(texts.some((t) => /killed SynthBandit/i.test(t)));
  assert.ok(texts.some((t) => /Mission shared: Bounty/i.test(t)));
  assert.ok(texts.some((t) => /You linked SynthPax to a ship/i.test(t)));
  assert.ok(SIGHTING_COOLDOWN_MS === 10 * 60 * 1000);
  assert.ok(COLLISION_COLLAPSE_MS === 60 * 1000);
}

{
  const buf = createNarrativeBuffer({ cap: 20, dedupeMs: 0 });
  const first = NM.mapEvent({ type: "player", handle: "SynthAlice", location: "Area18", ts: 100, logTs: 100 }, ctx);
  const again = NM.mapEvent({ type: "player", handle: "SynthAlice", location: "Area18", ts: 100, logTs: 100 }, ctx);
  assert.ok(/SynthAlice nearby at Area\s*18/i.test(first.text), first.text);
  buf.push([first, again]);
  assert.strictEqual(buf.size(), 1, "same nearby identity is stored once");
  const byId = createNarrativeBuffer({ cap: 10, dedupeMs: 0 });
  byId.push([
    { text: "SynthAlice nearby", type: "player", source: "shared", ts: 10, eventId: "srv-9" },
    { text: "SynthAlice nearby", type: "player", source: "shared", ts: 99, eventId: "srv-9" },
  ]);
  assert.strictEqual(byId.size(), 1, "same server event id is stored once");
  assert.ok(eventIdentity({ source: "gamelog", type: "player", logTs: 1, text: "SynthAlice nearby" }).includes("ts:1"));
}

{
  const shard = "pub_use1b_1_1";
  const uploaded = IntelStream.normalizeOne({
    type: "associate",
    handle: "SynthPax",
    entityId: "900000000001",
    shardId: shard,
    ts: Date.parse("2026-10-24T12:10:00Z"),
    source: "gamelog",
  });
  assert.ok(uploaded, "associate is on the Overlay intel-stream schema");
  assert.strictEqual(uploaded.event_kind, "associate");
  assert.strictEqual(uploaded.ship_id, "900000000001");
  const wrap = { sender_handle: "SynthKite", sender_org: "SYNTHOOT", event: uploaded };
  const converted = IntelStream.toContactEvents([wrap]);
  assert.strictEqual(converted[0].type, "associate");
  assert.strictEqual(converted[0].senderHandle, "SynthKite");
  assert.strictEqual(converted[0].entityId, "900000000001");

  const os = require("os");
  const { createContactBook } = require("../src/main/contacts");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-shared-assoc-"));
  const book = createContactBook({ userData: tmp, persistDebounceMs: 999999 });
  const gate = createNarrativeGate();
  const buf = createNarrativeBuffer({ cap: 20, dedupeMs: 0 });
  const noted = [];
  const ingested = [];
  const applied = IntelGate.applySharedPollResult({ events: [wrap], since_id: 4 }, {
    sharingOn: () => true,
    sinceId: 0,
    nextSinceId: () => 4,
    advanceCursor: () => {},
    toContactEvents: IntelStream.toContactEvents,
    allowShared: () => true,
    noteNarrative: (rows) => {
      noted.push(...rows);
      buf.push(gate.map(rows, ctx));
    },
    ingestContacts: (rows) => {
      ingested.push(...rows);
      book.ingest(rows);
    },
  });
  assert.strictEqual(applied.ingested, 1);
  assert.strictEqual(noted.length, 1);
  const pax = book.list(0).find((r) => String(r.handle || "") === "SynthPax");
  assert.ok(pax, "shared associate creates the player");
  const ships = pax.associatedShipIds || (pax.associatedShipId ? [pax.associatedShipId] : []);
  assert.ok(ships.map(String).includes("900000000001"), JSON.stringify(pax));
  assert.ok(pax.sources && pax.sources.synthkite, "association is attributed to SynthKite");
  const row = buf.list().find((r) => /SynthKite linked SynthPax to a ship/i.test(r.text));
  assert.ok(row, "Events lists the shared link");
  assert.strictEqual(row.source, "shared");
  assert.strictEqual(row.sourceLabel, "SynthKite");

  const blocked = [];
  const off = IntelGate.applySharedPollResult({ events: [wrap], since_id: 5 }, {
    sharingOn: () => false,
    toContactEvents: IntelStream.toContactEvents,
    noteNarrative: (rows) => blocked.push(...rows),
    ingestContacts: (rows) => blocked.push(...rows),
  });
  assert.strictEqual(off.skipped, "sharing-off");
  assert.strictEqual(blocked.length, 0, "sharing-off poll does not ingest associate");
}

assert.ok(SD.eventLogColumnOn([], "time"));
assert.ok(!SD.eventLogColumnOn([], "source"));
assert.ok(!SD.eventLogColumnOn([], "observed"));
assert.strictEqual(SD.normalizeEventLogTimeMode(""), "relative");
assert.strictEqual(SD.normalizeEventLogTimeMode("exact"), "exact");
assert.strictEqual(SD.normalizeEventLogTimeMode("bogus"), "relative");
assert.deepStrictEqual(SD.normalizeEventLogColumnFilters({
  source: ["SynthPilotA", "SynthPilotA", ""],
  type: ["Party join"],
  observed: ["SynthHoot", "Anvil Arrow-4821"],
  extra: ["no"],
}).source, ["SynthPilotA"]);
assert.deepStrictEqual(SD.normalizeEventLogColumnFilters(null), { source: [], type: [], observed: [] });

const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
assert.ok(main.includes("narrativeBuffer.removeShared()"), "sharing off drops shared rows");
assert.ok(main.includes("loadUiFixture"), "fixture is not a hard require");
assert.ok(main.includes("noteNarrative(allEvents)"), "live Game.log feeds the log");
assert.ok(main.includes("createNarrativeGate"), "Events ingest uses the in-game gate");
assert.ok(main.includes("narrativeGate.map"), "live path maps through the gate");
assert.ok(main.includes("IntelGate.applySharedPollResult"), "shared intel feeds the log");
assert.ok(/noteNarrative,\n    ingestContacts:/.test(main), "shared poll still notes Events and ingests contacts");
assert.ok(main.includes("noteNarrative([ev])"), "local associate/unmap also notes Events");
const gamelog = fs.readFileSync(path.join(__dirname, "../src/main/gamelog.js"), "utf8");
assert.ok(gamelog.includes("function emitLocalKeep"), "30s Game.log keep-alive still refreshes contacts");
assert.ok(gamelog.includes("via: \"tail-keep\"") && gamelog.includes("ruleId: \"local-keep\""));
assert.ok(main.includes("ipcMain.handle(\"narrative:list\""), "list IPC");
assert.ok(main.includes("openHudDrawer(\"events\", \"narrative-log.html\")"), "Events drawer");
assert.ok(!/narrativeBuffer[\s\S]{0,80}writeFile|saveNarrative|event-log\.json/.test(main), "log is not persisted");
assert.ok(main.includes("forwardIntelEvents(shareable"), "sharing path unchanged");
assert.ok(main.includes("eventLogTimeMode"), "timestamp mode is stored");
assert.ok(main.includes("eventLogColumnFilters"), "Events filters persist in settings");

const preload = fs.readFileSync(path.join(__dirname, "../src/main/preload-shared.js"), "utf8");
assert.ok(preload.includes("listNarrative") && preload.includes("onNarrative"));

const html = fs.readFileSync(path.join(__dirname, "../src/renderer/narrative-log.html"), "utf8");
assert.ok(html.includes("id=\"filter-source\"") && html.includes("id=\"filter-type\"") && html.includes("id=\"filter-observed\""));
assert.ok(html.includes("id=\"events-filter-menu\"") && html.includes("id=\"events-filter-search\"") && html.includes("id=\"events-filter-options\""));
assert.ok(html.includes("Clear filters") && html.includes("id=\"events-clear-filters\""), "visible Clear filters button");
assert.ok(html.includes("ctx-menu") && html.includes("qb-menu") && html.includes("ctx-search"), "filter menu reuses existing chrome");
assert.ok(html.includes('class="ctx-search"'), "filter search matches Overlay ctx-search inputs");
assert.ok(/#events-filter-menu button\[role="option"\][\s\S]*font-size:\s*12px/.test(html), "option rows use Overlay list size");
assert.ok(/#events-filter-menu \.ctx-search[\s\S]*font-size:\s*12px/.test(html), "search input uses Overlay input size");
assert.ok(/id="events-count"[\s\S]*0 events/.test(html), "event count is labeled, not a bare number");
assert.ok(html.indexOf('id="events-count"') < html.indexOf('id="col-source"'), "count sits before column toggles");
assert.ok(NM.eventsCountLabel(0) === "0 events" && NM.eventsCountLabel(1) === "1 event" && NM.eventsCountLabel(5) === "5 events");
assert.ok(!/<select[^>]*multiple/i.test(html), "native multi-selects are gone");
assert.ok(html.includes("id=\"col-source\"") && html.includes("id=\"col-type\"") && html.includes("id=\"col-time\"") && html.includes("id=\"col-observed\""));
assert.ok(html.includes("Event type") && html.includes("Timestamp") && html.includes("Observed") && html.includes("Narrative"));
assert.ok(/<th class="col-time"[\s\S]*<th class="col-source"[\s\S]*<th class="col-type"[\s\S]*<th class="col-observed"[\s\S]*<th class="col-text">/.test(html), "timestamp then source/type/observed");
assert.ok(html.includes("id=\"events-new\""), "new-events hint");
assert.ok(html.includes("quick-bar") && html.includes("contacts-table"), "reuses existing chrome");
assert.ok(!html.includes("events-toolbar"), "no custom Events restyle");
assert.ok(/\.contacts-table \{ table-layout: auto;/.test(html), "Events overrides global fixed table layout");
assert.ok(html.includes("Content-Security-Policy"), "Events page CSP");
assert.ok(html.includes("default-src 'self'"), "CSP default-src self");
assert.ok(html.includes("style-src 'self' 'unsafe-inline'"), "CSP allows Events page-local styles");
assert.ok(html.includes("word-break: break-word") && html.includes("white-space: normal"), "narrative wraps in remaining width");
assert.ok(html.includes("min-width: auto") && html.includes("width: max-content"), "optional columns size to content");
assert.ok(html.includes("background: #152033"), "Events thead keeps the existing header fill");

const js = fs.readFileSync(path.join(__dirname, "../src/renderer/narrative-log.js"), "utf8");
assert.ok(js.includes("state.pinned"), "auto-scroll pause");
assert.ok(js.includes("nearTop"), "pin when scrolled away from latest");
assert.ok(js.includes("restoreScrollAfterPrepend") || js.includes("scrollHeight - prevHeight"), "scrolled view stays put");
assert.ok(js.includes("eventLogTimeMode") && js.includes("title="), "hover shows the other time");
assert.ok(js.includes("list.sort(compareRows)"), "view sorts by event timestamp");
assert.ok(js.includes("tb - ta") || js.includes("return tb - ta"), "view is newest-first");
assert.ok(js.includes("${time}${source}${type}${observed}"), "row cells are timestamp, source, type, observed, narrative");
assert.ok(js.includes("eventLogColumnFilters"), "column filters persist in settings");
assert.ok(js.includes("rowMatchesFilters"), "view uses shared filter logic");
assert.ok(js.includes("filterMenuModel") && js.includes("toggleFilterOption"), "custom filter menu");
assert.ok(js.includes("Escape") && js.includes("ArrowDown"), "filter menu is keyboard accessible");
assert.ok(!/intelStreamAllow|forwardIntel|apiRequest/.test(js), "view does not upload");

const contacts = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.html"), "utf8");
assert.ok(contacts.includes('data-hud-panel="events"'), "Events nav");

const settingsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
assert.ok(settingsHtml.includes("id=\"event-log-time-mode\""), "timestamp setting");
assert.ok(settingsHtml.includes("Search, Data, Options, Events, and Battle open as a drawer"), "drawer hint lists remaining panes");

const css = fs.readFileSync(path.join(__dirname, "../src/renderer/styles.css"), "utf8");
assert.ok(!css.includes(".events-toolbar") && !css.includes(".events-app"), "no Events restyle in styles.css");

{
  const evs = UiFixture.contactEvents(Date.now());
  assert.ok(evs.every((ev) => !/game\.log/i.test(JSON.stringify(ev))));
  assert.ok(evs.some((ev) => ev.handle === "SynthPilotA"));
  assert.ok(evs.some((ev) => ev.senderHandle === "SynthRookShare"));
  assert.ok(evs.some((ev) => ev.type === "associate" && ev.senderHandle === "SynthKite"));
  const fixtureSettings = UiFixture.applySettings({ intelStreamEnabled: false, sessionToken: "" });
  assert.strictEqual(fixtureSettings.intelStreamEnabled, true, "fixture keeps shared Events seed");
  const { createContactBook } = require("../src/main/contacts");
  const os = require("os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-fixture-book-"));
  const book = createContactBook({ userData: tmp, persistDebounceMs: 999999 });
  book.ingest(evs, Date.now());
  const listed = book.list(0);
  const players = listed.filter((r) => (r.kind || "player") === "player");
  const handles = players.map((r) => r.handle).sort();
  assert.ok(handles.includes("SynthPilotA") && handles.includes("SynthPilotB") && handles.includes("SynthNox") && handles.includes("SynthVela"), String(handles));
}

{
  const gate = createNarrativeGate();
  const flood = [];
  for (let i = 0; i < 20000; i += 1) {
    flood.push({
      type: "player",
      handle: `SynthHost${i}`,
      location: "Area18",
      source: "intel-stream",
      senderHandle: "SynthKite",
      ts: 1_000 + i,
    });
  }
  gate.map(flood, ctx);
  const sizes = gate.sizes();
  assert.ok(sizes.sightings <= STATE_CAP, `sightings ${sizes.sightings} over cap ${STATE_CAP}`);
  assert.ok(sizes.lastIdentical <= STATE_CAP, `lastIdentical ${sizes.lastIdentical} over cap ${STATE_CAP}`);
  assert.ok(sizes.partyMembers <= STATE_CAP, `partyMembers ${sizes.partyMembers} over cap ${STATE_CAP}`);
  assert.strictEqual(gate.cap, STATE_CAP);
}

{
  const gate = createNarrativeGate();
  const sharedJoin = gate.map([{
    type: "party", action: "in", handle: "SynthBob", ts: 10,
    source: "intel-stream", senderHandle: "SynthKite",
  }], ctx);
  assert.strictEqual(sharedJoin.length, 1, "shared party join is still listed");
  const localJoin = gate.map([{ type: "party", action: "in", handle: "SynthBob", ts: 20 }], ctx);
  assert.strictEqual(localJoin.length, 1, "shared party join must not suppress a later local join");
  const sharedShard = gate.map([{
    type: "shard", shardId: "pub_hostile", ts: 30,
    source: "intel-stream", senderHandle: "SynthKite",
  }], ctx);
  assert.strictEqual(sharedShard.length, 0, "shared shard events produce no Events row");
  const localShard = gate.map([{ type: "shard", shardId: "pub_hostile", ts: 40 }], ctx);
  assert.strictEqual(localShard.length, 1, "local shard join is not poisoned by a shared shard");
  assert.ok(/Joined server/i.test(localShard[0].text), localShard[0].text);
}

{
  const gate = createNarrativeGate();
  const flood = [];
  for (let i = 0; i < 2500; i += 1) {
    flood.push({
      type: "player",
      handle: `SynthHost${i}`,
      location: "Area18",
      source: "intel-stream",
      senderHandle: "SynthKite",
      ts: 1_000 + i,
    });
  }
  gate.map(flood, ctx);
  const afterFlood = gate.sizes();
  assert.ok(afterFlood.sharedSightings <= SHARED_PER_SENDER_CAP, `per-sender shared ${afterFlood.sharedSightings}`);
  assert.ok(afterFlood.localSightings === 0);
  const first = gate.map([{ type: "player", handle: "SynthAlice", location: "Area18", ts: 9e12 }], ctx);
  const second = gate.map([{ type: "player", handle: "SynthBob", location: "Lorville", ts: 9e12 + 1 }], ctx);
  assert.strictEqual(first.length, 1, "local sighting is not evicted by a shared flood");
  assert.strictEqual(second.length, 1, "a second local sighting still lands");
  const afterLocal = gate.sizes();
  assert.ok(afterLocal.localSightings >= 2, `localSightings ${afterLocal.localSightings}`);
}

{
  assert.strictEqual(NM.nearTop(0), true);
  assert.strictEqual(NM.nearTop(12), true);
  assert.strictEqual(NM.nearTop(80), false);
  assert.strictEqual(NM.restoreScrollAfterPrepend(0, 400, 480, true), 0, "at top stays at top");
  assert.strictEqual(NM.restoreScrollAfterPrepend(120, 400, 480, false), 200, "prepend keeps the same rows in view");
}

assert.ok(NM.shipName("ANVL_Arrow") === "Anvil Arrow", "narratives reuse ScNames");
assert.ok(NM.shipName("900000000001") === "", "raw ids are omitted");

console.log("narrative log tests passed");
console.log("# done test_narrative_log.js");
