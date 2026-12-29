// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.117: shared intel populates contacts with no local Game.log,
// share search explains empty results, Share window headers, Game.log watchdog.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const root = path.join(__dirname, "..");
const { createContactBook } = require("../src/main/contacts");
const IS = require("../src/renderer/intel-stream");
const { laneForPath, createBackoffLanes } = require("../src/main/api-backoff");
const WD = require("../src/main/gamelog-watchdog");

// 1) Receiver with NO Game.log (empty shard, no local handle) gets the sender's lists.
{
  const cb = createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "cb117-")) });
  const now = Date.now();
  const S = "pub_use1b_1_1";
  const mk = (k, o) => ({ sender_handle: "SynthSender1", shard_id: S, event_kind: k, event: Object.assign({
    schema: "sentry.overlay.intel-event.v1", source: "gamelog", event_kind: k, shard_id: S,
    observed_at: new Date(now - 1000).toISOString(), sender_handle: "SynthSender1", associated_ships: [], associated_handles: [],
    handle: "", player_geid: "", ship_id: "", entity_id: "", ship_class: "", zone: "", location: "",
  }, o) });
  cb.ingest(IS.toContactEvents([
    mk("local", { via: "tail-keep", handle: "SynthSenderSelf", player_geid: "200000000001" }),
    mk("player", { via: "inventory", handle: "SynthPilotE", player_geid: "200000000002" }),
    mk("hud", { via: "shud-added", handle: "SynthPilotTwo", extra: { action: "added" } }),
    mk("ship", { ship_class: "MISC_Hull_B", ship_id: "9000001", entity_id: "9000001" }),
    mk("ship-nearby", { via: "atc", ship_class: "ANVL_Pisces_Expedition", ship_id: "9000002", entity_id: "9000002" }),
  ]), now);
  const snap = cb.snapshot();
  assert.strictEqual(snap.localHandle, "", "sender's own player must not become the receiver");
  assert.strictEqual(snap.shardId, "", "shared events must not set the receiver's shard");
  const shown = cb.shownList(10 * 60 * 1000, now, {}).map((r) => (r.handle || r.entityId));
  for (const want of ["SynthSenderSelf", "SynthPilotE", "SynthPilotTwo", "9000001", "9000002"]) assert.ok(shown.includes(want), `${want} shown: ${shown}`);
}

// 2) Search lane + empty reasons.
assert.strictEqual(laneForPath("/api/v1/intel/suggest?q=x", "GET"), "interactive");
assert.strictEqual(laneForPath("/api/v1/citizens/x", "GET"), "lookup");
{
  const lanes = createBackoffLanes({ now: () => 1000, random: () => 0.5 });
  lanes.note("lookup", 503, "");
  assert.strictEqual(lanes.canSend("interactive"), true);
}
const api = fs.readFileSync(path.join(root, "src/renderer/api.js"), "utf8");
assert.ok(/Sign in with NAVCOM-ID to search/.test(api) && /SENTRY is busy right now/.test(api));
const ta = fs.readFileSync(path.join(root, "src/renderer/typeahead.js"), "utf8");
assert.ok(/emptyReason/.test(ta));

// 3) Share window column headers stay visible in the HUD style, with tooltips.
const html = fs.readFileSync(path.join(root, "src/renderer/intel-streams.html"), "utf8");
// 0.1.119: the Share window became the Data view; every row has a hover tooltip.
assert.ok(/class="contacts-window share-window data-window"/.test(html));
const dv = fs.readFileSync(path.join(root, "src/renderer/data-view.js"), "utf8");
// (SPLIT-07J): the popover/filter engine moved verbatim to
// data-view-popovers.js; the "Remove destination" row lives there now.
const dvp = fs.readFileSync(path.join(root, "src/renderer/data-view-popovers.js"), "utf8");
assert.ok(/data-tip=/.test(dv) && /same server/.test(dv) && /Remove destination/.test(dvp));
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");
assert.ok(/body\.hud-preview\.share-window \.contacts-table thead \{ display: table-header-group; \}/.test(css));

// 4) Game.log watchdog.
const M = 60 * 1000;
const base = { sharingOn: true, signedIn: true, tailEnabled: true, startedAt: 0, now: 10 * M };
assert.strictEqual(WD.evaluate({ ...base, sharingOn: false, tailEnabled: false }), "");
assert.ok(/Not reading Game\.log: check path in Options/.test(WD.evaluate({ ...base, tailEnabled: false })));
assert.ok(/Not reading Game\.log/.test(WD.evaluate({ ...base, tailError: "Game.log not found" })));
assert.ok(/Not reading Game\.log/.test(WD.evaluate({ ...base, lastLineAt: 1 * M, lastRemoteIntelAt: 9.5 * M })));
assert.strictEqual(WD.evaluate({ ...base, lastLineAt: 9.5 * M }), "", "recent lines = fine");
assert.strictEqual(WD.evaluate({ ...base, lastLineAt: 1 * M }), "", "quiet and no sign of a game = fine");
assert.strictEqual(WD.evaluate({ ...base, tailEnabled: false, now: 1 * M }), "", "grace period after start");
{
  let t = 0;
  const w = WD.createGameLogWatchdog({ now: () => t });
  t = 3 * M;
  let r = w.tick({ sharingOn: true, signedIn: true, tail: { enabled: false } });
  assert.ok(r.warning && r.changed);
  r = w.tick({ sharingOn: true, signedIn: true, tail: { enabled: false } });
  assert.ok(r.warning && !r.changed);
}
const main = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
assert.ok(/gameLogWatchdog\.noteLines\(\)/.test(main) && /gameLogWatchdog\.noteRemoteIntel\(\)/.test(main) && /overlayLogs\.push\("warn", "gamelog"/.test(main));
console.log("0.1.117 share fixes ok");
console.log("# done test_0117_share_fixes.js");
