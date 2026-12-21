// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.114 self-only geid mode + left-shard heartbeat.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { createGeidSelf, PROBE_EVERY_MS, REFRESH_EVERY_MS } = require("../src/main/geid-self");

const SHARD = "pub_use1b_12881860_180";
let t = 1_000_000;
let shard = SHARD;
let on = true;
let signed = true;
const resolved = [];
let sharedCalls = 0;
const gs = createGeidSelf({
  enabled: () => on,
  signedIn: () => signed,
  getShard: () => shard,
  now: () => t,
  fetchShared: async (s) => { sharedCalls += 1; return { shard_id: s, map: [{ geid: "200000000002", handle: "SynthPilotTwo" }, { geid: "x", handle: "bad" }] }; },
  onResolve: (g, h) => resolved.push([g, h]),
});

(async () => {
  // Other players' pairs and placeholder geids are ignored; only the local login line counts.
  gs.observe([
    { type: "player", handle: "SynthPilotTwo", playerGEID: "200000000002", ruleId: "expect-incoming" },
    { type: "local", handle: "SynthPilotE", playerGEID: "abc", ruleId: "account-login-character" },
  ]);
  assert.strictEqual(gs.state().ownGeid, "");
  gs.observe([{ type: "local", handle: "SynthPilotE", playerGEID: "200000000001", ruleId: "account-login-character" }]);
  assert.strictEqual(gs.state().ownGeid, "200000000001");

  // Not active yet: only a probe (no data), then nothing until the probe interval.
  assert.deepStrictEqual(gs.heartbeatFields(), { geid_self_probe: true });
  assert.deepStrictEqual(gs.heartbeatFields(), {});
  gs.onHeartbeat({ shard_id: SHARD, geid_self: { enabled: true, active: false, reason: "no_shares" } });
  t += PROBE_EVERY_MS;
  assert.deepStrictEqual(gs.heartbeatFields(), { geid_self_probe: true });

  // Server says a share is active -> next beat carries ONLY our own pair.
  gs.onHeartbeat({ shard_id: SHARD, geid_self: { enabled: true, active: true } });
  assert.deepStrictEqual(gs.heartbeatFields(), { self_geid: "200000000001", self_handle: "SynthPilotE" });
  gs.onHeartbeat({ shard_id: SHARD, geid_self: { enabled: true, active: true, stored: true } });
  assert.deepStrictEqual(gs.heartbeatFields(), {}); // refreshed, nothing to send
  t += REFRESH_EVERY_MS;
  assert.ok(gs.heartbeatFields().self_geid, "refresh before the 1 h expiry");
  gs.onHeartbeat({ shard_id: SHARD, geid_self: { enabled: true, active: true, stored: true } });

  // Shard change -> resend at once.
  shard = "pub_euw1a_22222222_040";
  assert.ok(gs.heartbeatFields().self_geid, "shard change resends");
  gs.onHeartbeat({ shard_id: shard, geid_self: { enabled: true, active: true, stored: true } });

  // Names from people who share with us (bad rows dropped), at most once a minute per shard.
  assert.strictEqual(await gs.pullShared(), 1);
  assert.deepStrictEqual(resolved, [["200000000002", "SynthPilotTwo"]]);
  assert.strictEqual(await gs.pullShared(), 0);
  assert.strictEqual(sharedCalls, 1);

  // Shares end -> sending stops; only probes again.
  gs.onHeartbeat({ shard_id: shard, geid_self: { enabled: true, active: false, stored: false, reason: "no_shares" } });
  t += 1;
  const f = gs.heartbeatFields();
  assert.ok(!f.self_geid, "no data once there are no shares");
  assert.strictEqual(await gs.pullShared(), 0);

  // No shard known -> nothing; mode off or signed out -> nothing at all.
  shard = "";
  assert.deepStrictEqual(gs.heartbeatFields(), {});
  shard = SHARD;
  on = false;
  t += PROBE_EVERY_MS;
  assert.deepStrictEqual(gs.heartbeatFields(), {});
  on = true;
  signed = false;
  assert.deepStrictEqual(gs.heartbeatFields(), {});

  // main.js wiring: setting on by default, own-pair fields + explicit left_shard on the heartbeat.
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.ok(/geidSelfMode: true,/.test(main), "on by default");
  // 0.1.121: always on while sharing; no switch, server told enabled: true.
  assert.ok(/settings\.geidSelfMode = true;/.test(main));
  assert.ok(/body: \{ enabled: true \}/.test(main));
  assert.ok(!/geidSelfMode !== false/.test(main), "no separate switch");
  assert.ok(/\.\.\.geidSelf\.heartbeatFields\(\)/.test(main));
  assert.ok(/if \(!shardId && intelBeatShard\) beat\.left_shard = true;/.test(main), "explicit left_shard");
  assert.ok(/IntelGate\.intelSharingOn\(settings\)/.test(main.slice(main.indexOf("createGeidSelf({"), main.indexOf("createGeidSelf({") + 200)),
    "self mode only runs while intel sharing is on");
  assert.ok(/\/api\/v1\/overlay\/my-data\/geid-self/.test(main));
  console.log("test_geid_self OK");
  console.log("# done test_geid_self.js");
})().catch((err) => { console.error(err); process.exit(1); });
