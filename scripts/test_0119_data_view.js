// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.119 Data view: provenance tags,
// per-source filters, Association origin, no re-sharing, org grouping/cascades,
// same-server default for new sharers, debug group off by default, Options 8 -> 5.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const root = path.join(__dirname, "..");
const CO = require("../src/renderer/contact-origin");
const IS = require("../src/renderer/intel-stream");
const SR = require("../src/renderer/sharer-rules");
const IG = require("../src/main/intel-gate");
const DS = require("../src/main/data-status");
const P = require("../src/main/privacy");
const DF = require("../src/renderer/data-flow");
const DV = require("../src/renderer/data-view");
const { createContactBook } = require("../src/main/contacts");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const S = "pub_use1b_1_1";

// 1) Association origin + tags.
{
  for (const kind of ["associate", "unmap", "party-ship", "hostile"]) assert.strictEqual(CO.originOf({ type: kind }), "association", kind);
  assert.ok(CO.ORIGINS.includes("association"));
  assert.strictEqual(CO.tag("association", "SynthPilotA"), "SynthPilotA:Association");
  assert.strictEqual(CO.tag("global_chat"), "Global Chat");
  assert.strictEqual(CO.tag("", "SynthBob"), "SynthBob:Unknown");
  const row = IS.normalizeOne({ type: "associate", handle: "SynthGeneric", entityId: "123", shardId: S, ts: Date.now(), source: "gamelog" });
  assert.deepStrictEqual(row.origins, ["association"]);
}

// 2) Filters: default migrated 1:1 from the 0.1.118 switches; per sender custom; local only.
{
  const old = { includeGlobalChatContacts: false, sharedOriginContacts: { party: false }, acceptUnknownSourceShared: false };
  const f = CO.defaultSharedFilter(old);
  assert.strictEqual(f.global_chat, false);
  assert.strictEqual(f.party, false);
  assert.strictEqual(f.unknown, false);
  assert.strictEqual(f.gamelog, true);
  assert.strictEqual(f.association, true);
  assert.strictEqual(CO.allowShared(["global_chat"], { includeGlobalChatContacts: true }), true);
  const s = { ...old, sharerFilters: { synthhoot: { global_chat: true, gamelog: false, party: false, hud: false, local_chat: false, nearby_ships: false, kill_feed: false, association: false, unknown: false } } };
  assert.strictEqual(CO.allowShared(["global_chat"], s, "SynthHoot"), true, "only SynthHoot's global chat");
  assert.strictEqual(CO.allowShared(["gamelog"], s, "SynthHoot"), false);
  assert.strictEqual(CO.allowShared(["gamelog"], s, "SynthAnn"), true, "others use the default");
  assert.strictEqual(CO.allowShared(["association"], s, "SynthHoot"), false, "receivers can filter Association");
  // 0.1.118 behavior kept for existing settings.
  assert.strictEqual(CO.allowShared([], {}), true);
}

// 3) No re-sharing: received items never leave, on every path.
{
  const recv = { type: "player", handle: "SynthX", source: "intel-stream", senderHandle: "synthbob", via: "intel-stream", shardId: S };
  assert.strictEqual(IG.isReceived(recv), true);
  assert.deepStrictEqual(IG.firstHandOnly([recv, { type: "player", handle: "SynthY", source: "gamelog" }]).map((e) => e.handle), ["SynthY"]);
  assert.strictEqual(IS.normalizeOne({ ...recv, source: "gamelog" }), null, "re-labelled shared item still refused");
  assert.strictEqual(IS.normalizeOne({ type: "player", handle: "SynthZ", via: "intel-stream-hud", shardId: S }), null);
  const posted = [];
  const up = IG.createIntelUploader({
    getSettings: () => ({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }),
    getShard: () => S,
    normalizeBatch: (evs, o) => IS.normalizeBatch(evs, o),
    post: (b) => { posted.push(b); return { ok: true }; },
    eager: true,
  });
  up.forward([recv, { type: "player", handle: "SynthMine", shardId: S, ts: Date.now(), logTs: Date.now() }], "gamelog");
  assert.deepStrictEqual(IG.eventsFromUploadBody(posted[0]).map((e) => e.handle), ["SynthMine"]);
  const main = read("src/main/main.js");
  assert.ok(/IntelGate\.firstHandOnly\(events\)/.test(main));
  assert.ok(/ManualIntel\.buildManualIntelEvent/.test(main), "manual intel uses the share-only builder");
}

// 4) Provenance on contacts + share-only detection.
{
  const cb = createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "cb119-")) });
  const t0 = Date.now() - 60000;
  cb.ingest([{ type: "player", handle: "SynthShared", source: "intel-stream", senderHandle: "SynthPilotA", origins: ["gamelog"], via: "intel-stream", ts: t0, shardId: S }]);
  cb.seen([{ handle: "SynthShared", origin: "global_chat" }]);
  const rec = cb.list(0).find((r) => r.handle === "SynthShared");
  assert.ok(rec && rec.provenance, "provenance kept");
  assert.ok(rec.provenance["SynthPilotA:Game.log"] && rec.provenance["Global Chat"]);
  const sum = CO.provenanceSummary(rec.provenance, Date.now());
  assert.strictEqual(sum.last, "Global Chat");
  assert.strictEqual(sum.first, "SynthPilotA:Game.log");
  assert.strictEqual(sum.more, 1);
  assert.ok(/Last: Global Chat/.test(sum.tip) && /First: SynthPilotA:Game\.log/.test(sum.tip));
  cb.ingest([{ type: "player", handle: "SynthOnlyShared", source: "intel-stream", senderHandle: "SynthBob", origins: ["party"], via: "intel-stream", ts: t0, shardId: S }]);
  assert.strictEqual(cb.isShareOnly({ handle: "SynthOnlyShared" }), true);
  assert.strictEqual(cb.isShareOnly({ handle: "SynthShared" }), false, "seen first-hand too");
}

// 5) Sharer rules: same-server default on, other server unchanged, org cascades.
{
  const sources = [
    { handle: "SynthAnn", same_shard: true, you_subscribed: false },
    { handle: "SynthRook", same_shard: false, you_subscribed: false },
    { handle: "SynthKade", same_shard: true, you_subscribed: false },
  ];
  const plan = SR.decideNewSharers(sources, { knownSharers: { synthkade: 1 } }, 5);
  assert.deepStrictEqual(plan.subscribe, [{ handle: "synthann", on: true }], "only the new same-server sharer");
  assert.ok(plan.known.synthann && !plan.known.synthrook, "other server decided later");
  const again = SR.decideNewSharers(sources, { knownSharers: plan.known }, 6);
  assert.deepStrictEqual(again.subscribe, [], "never re-flipped after the first decision");
  // 0.1.138 (ticket 1172): the retired sharerOrgs book is ignored; inheritance
  // only ever reads the orgs whose grant reaches the viewer (on the presence row).
  const s = { sharerOrgs: { synthvex: ["SYNTHBGRS", "WILDKNIGHT"] }, orgCascades: { SYNTHBGRS: { valve: true }, WILDKNIGHT: { valve: false, filter: { ...Object.fromEntries(CO.FILTER_KEYS.map((k) => [k, false])), gamelog: true } } } };
  const vexRow = { handle: "SynthVex", same_shard: true, you_subscribed: false, via_routes: [{ entity_type: "organization", to: "SYNTHBGRS" }, { entity_type: "organization", to: "WILDKNIGHT" }] };
  const p2 = SR.decideNewSharers([vexRow], s, 1);
  assert.deepStrictEqual(p2.subscribe, []);
  assert.ok(p2.filters.synthvex && p2.filters.synthvex.gamelog === true && p2.filters.synthvex.party === false);
  // Mixed state + set-once cascade.
  const members = [{ handle: "SynthHoot", you_subscribed: true }, { handle: "synthkade", you_subscribed: false }];
  assert.strictEqual(SR.orgValveState(members).state, "mixed");
  assert.strictEqual(SR.nextOrgValve("mixed"), true, "mixed click turns all on");
  const c = SR.cascade("WKS", { valve: true }, members, {});
  assert.deepStrictEqual(c.subscribe, [{ handle: "synthkade", on: true }]);
  assert.strictEqual(c.patch.orgCascades.WKS.valve, true);
  // 0.1.138 (ticket 1172): grouping follows the grant routes. A sharer granted
  // through two orgs shows under both; the retired sharerOrgs book is ignored.
  const g = SR.groupByOrg(
    [{ handle: "SynthHoot", via_routes: [{ entity_type: "organization", to: "WKS" }, { entity_type: "organization", to: "SYNTHBGRS" }] }, { handle: "synthbob" }],
    { sharerOrgs: { synthhoot: ["WKS", "SYNTHBGRS", "NOTGRANTED"] } });
  assert.deepStrictEqual(g.orgs.map((o) => o.sid), ["SYNTHBGRS", "WKS"], "a sharer granted by two orgs shows under both");
  assert.deepStrictEqual(g.none.map((m) => m.handle), ["synthbob"]);
}

// 6) Debug outputs all off by default, health too; migration; separate unknowns switch.
{
  const main = read("src/main/main.js");
  for (const key of ["gameLogDebugForward", "parsepackUnknownsForward", "healthTelemetry", "telemetryExtra", "forwardClientLogs"]) {
    assert.ok(new RegExp(`\\n  ${key}: false,`).test(main), `${key} off by default`);
  }
  // 0.1.140 (READER-1, ticket 1422): readerDebug left the defaults.
  assert.ok(!/\n  readerDebug: false,/.test(main), "readerDebug is no longer a default");
  assert.ok(/intelStreamEnabled: false,/.test(main) && /geidMapEnabled: false,/.test(main), "sharing and full geid map stay opt-in");
  assert.strictEqual(P.migrateSettings0119({ healthTelemetry: true }).healthTelemetry, false);
  assert.strictEqual(DV.debugGroupState({}).state, "off");
  assert.strictEqual(DV.debugGroupState({ healthTelemetry: true }).state, "mixed");
  assert.strictEqual(DV.DEBUG_ROWS.length, 5);
}

// 7) Status model + resolve buttons.
{
  assert.strictEqual(DS.gameLogState({ enabled: false }).fix, "turn-on");
  assert.strictEqual(DS.gameLogState({ enabled: true, error: "ENOENT: not found", path: "C:\\x" }).fix, "find-gamelog");
  assert.strictEqual(DS.gameLogState({ enabled: true, now: 1 }).fix, "show-how");
  assert.strictEqual(DS.gameLogState({ enabled: true, now: 1, shard: S }).state, "ok");
  assert.strictEqual(DS.uploadsState({ sharingOn: false }).fix, "show-sharing-switch", "never turns sharing on");
  assert.strictEqual(DS.uploadsState({ sharingOn: true, signedIn: true, today: 0, gameLog: { state: "error" }, destinations: 1 }).fix, "go-gamelog", "cascade to Game.log");
  const st = DS.createStore(() => 1000);
  DS.noteShared(st, "SynthHoot", false, ["gamelog"]);
  DS.noteShared(st, "SynthHoot", true, ["global_chat"]);
  assert.deepStrictEqual([st.shared.synthhoot.shown, st.shared.synthhoot.filtered], [1, 1]);
  const gc = DV.localInputRow("global_chat", { includeGlobalChatContacts: false }, {}, 0);
  assert.ok(gc.state === "off" && /lookups still run/.test(gc.reason), "global chat lookups always run");
  const sharer = DV.sharerRow({ handle: "SynthRook", you_subscribed: true, receive_locked: true }, {}, {});
  assert.strictEqual(sharer.fix, "force-receive");
}

// 8) Animation rules.
{
  assert.strictEqual(DF.MAX_PARTICLES, 150);
  assert.ok(DF.FRAME_MS >= 1000 / 30 - 0.01, "<= 30 fps");
  assert.strictEqual(DF.burstSize(0), 0);
  assert.ok(DF.burstSize(1000) <= 4, "bursts batched");
  assert.strictEqual(DF.reducedMotion({ reduceAnimation: true }, null), true);
  const flow = read("src/renderer/data-flow.js");
  assert.ok(/doc\.hidden/.test(flow) && /prefers-reduced-motion/.test(flow));
}

// 9) UI surfaces: Data tab, no Share/Intel tabs, grouped Options, no first-run tutorial.
{
  const contacts = read("src/renderer/contacts.html");
  assert.ok(/nav-label">Data</.test(contacts) && !/nav-label">Share</.test(contacts) && !/nav-label">Intel</.test(contacts));
  const settings = read("src/renderer/settings.html");
  assert.strictEqual((settings.match(/role="tab"/g) || []).length, 13);
  for (const t of ["about", "appearance", "windows", "overlayconfig", "telemetry", "brief", "account", "privacy", "inputs", "contacts", "table", "flight", "updates"]) assert.ok(settings.includes(`data-tab="${t}"`), t);
  assert.ok(settings.includes('id="reduce-animation"'));
  assert.ok(!/data-shared-origin=/.test(settings) && !/id="accept-unknown-shared"/.test(settings), "absorbed into filters");
  const dv = read("src/renderer/data-view.js") + read("src/renderer/intel-streams.html");
  assert.ok(!/tutorial|onboarding|first-run/i.test(dv));
}

{
  const https = "https://cdn.robertsspaceindustries.com/static/images/account/avatar_default_big.jpg";
  assert.ok(!DV.avatarImg(https).includes("https:"), "Data avatars never use remote img src");
  const AP = require("../src/renderer/avatar-proxy");
  AP.remember(https, "data:image/png;base64,eA==");
  assert.ok(DV.avatarImg(https).includes("data:image/png;base64,eA=="), "cached data URL is shown");
  const Mentions = require("../src/renderer/mention");
  assert.ok(!Mentions.avatarImg(https, "SynthPilotB").includes("https:"), "mention avatars never use remote img src");
  assert.ok(Mentions.avatarImg(https, "SynthPilotB").includes("data:image/png"), "mention uses proxied data URL");
  assert.strictEqual(Mentions.avatarImg("data:image/svg+xml;base64,eA==", "x"), "", "svg data avatars dropped");
  const streams = read("src/renderer/intel-streams.html");
  assert.ok(streams.includes("avatar-proxy.js"), "Data page loads avatar proxy");
  assert.ok(/img-src 'self' data:/.test(streams), "CSP img-src stays self+data");
  DV.applyFixturePresence();
  const destAv = DV.state.presence.destinations[0].avatar_url;
  assert.ok(String(destAv).startsWith("data:image/"), "fixture dest avatar is a data URL (no RSI fetch)");
  assert.ok(DV.avatarImg(destAv).includes("data:image/png"), "fixture dest paints as data: img");
}

console.log("test_0119_data_view: ok");
console.log("# done test_0119_data_view.js");
