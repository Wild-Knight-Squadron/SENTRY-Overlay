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
const LogParse = require("../src/renderer/log-parse");
const WksGate = require("../src/renderer/wks-gate");
const { createParsepackClient } = require("../src/main/parsepack");

const src = fs.readFileSync(path.join(__dirname, "../src/renderer/log-parse.js"), "utf8");
assert.ok(!/\beval\s*\(/.test(src), "log-parse must not call eval");
assert.ok(!/\bnew Function\s*\(/.test(src), "log-parse must not use new Function");

const seed = LogParse.seedPack();
assert.strictEqual(seed.hashId, LogParse.SEED_HASH_ID);
const compiled = LogParse.compilePack(seed);
assert.ok(compiled.rules.some((r) => r.id === "native-core"));
assert.ok(compiled.ignore.includes("CPU Particle Limit"));

const jsonRule = LogParse.compileRule({
  id: "demo-handle",
  pattern: "Handle\\[([A-Za-z0-9_-]+)\\]",
  type: "local",
  fields: { handle: 1 },
});
assert.ok(jsonRule && jsonRule.re instanceof RegExp);
const fromJson = jsonRule.re.exec("User Login Success - Handle[SynthPilotA]");
assert.strictEqual(fromJson[1], "SynthPilotA");

const nativeLine = "<2026-01-01T12:00:00.000Z> [Notice] <Legacy login response> [CIG-net] User Login Success - Handle[SynthPilotA] - Time[227246513]";
const viaSeed = LogParse.parseLine(nativeLine);
const viaNative = LogParse.parseLineNative(nativeLine);
assert.ok(viaSeed.some((e) => e.type === "local" && e.handle === "SynthPilotA"));
assert.ok(viaNative.some((e) => e.type === "local" && e.handle === "SynthPilotA"));

const packOnly = LogParse.compilePack({
  hashId: "remote-test",
  chunks: [{
    id: "parse-core",
    kind: "parse",
    rules: [{ id: "only-handle", pattern: "Handle\\[([A-Za-z0-9_-]+)\\]", type: "local", fields: { handle: 1 } }],
  }],
});
assert.strictEqual(packOnly.hashId, "remote-test");
// native-core is always prepended to a served pack; find the served rule by id.
assert.ok(packOnly.rules.find((r) => r.id === "only-handle").re);

{
  const ctx = LogParse.createParseContext();
  const spawn = LogParse.parseLine(
    "<2026-01-05T12:00:00.000Z> [Notice] <SetVehicleSpawningInformations> VehicleEntityId[900000000215] classCrc[401928817] ownerGEID[211000000001]",
    ctx,
  );
  assert.ok(!spawn.some((e) => e.type === "ship"), "no ship emit without class");
  assert.ok(!LogParse.validId("401928817", "classCrc"));
  assert.ok(!LogParse.validId("4294967295"));
  assert.ok(!LogParse.validId("00000000-0000-0000-0000-000000000000"));
  const later = LogParse.parseLine(
    "<2026-01-05T12:01:00.000Z> ANVL_Hornet_F7CM_Mk2_900000000215[900000000215]",
    ctx,
  );
  assert.ok(
    later.some((e) => e.type === "ship" && e.className === "ANVL_Hornet_F7CM_Mk2" && e.entityId === "900000000215"),
    "Hornet delayed id 900000000215",
  );
  assert.ok(
    later.some((e) => e.playerGEID === "211000000001" && (e.type === "session" || e.type === "ship" || e.type === "player")),
    "held GEID fact emitted on delayed identify",
  );
}

{
  const ctx = LogParse.createParseContext();
  const early = LogParse.parseLine(nativeLine, ctx);
  assert.ok(early.some((e) => e.handle === "SynthPilotA"));
  assert.ok(!early.some((e) => e.shardId), "no shard stamp before Join PU");
  LogParse.parseLine(
    "<2026-01-02T12:08:00.000Z> [Notice] <Join PU> address[192.0.2.10] port[64338] shard[pub_use1b_12326004_070] locationId[900000000000001]",
    ctx,
  );
  const after = LogParse.parseLine(
    "<2026-01-02T12:10:02.000Z> [Notice] <InventoryManagementRequest> Attempting queuing of Request[1] Type[QueryInventory] for 'SynthPilotA' [211000000001].",
    ctx,
  );
  assert.ok(after.some((e) => e.shardId === "pub_use1b_12326004_070"));
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parsepack-"));
  const bodies = {
    manifest: {
      hashId: "abc123",
      chunks: [
        { id: "ignore-engine", kind: "ignore", hash: "h1" },
        { id: "parse-extra", kind: "parse", hash: "h2" },
      ],
    },
    "ignore-engine": { kind: "ignore", patterns: ["CPU Particle Limit", "XT_Fire"] },
    "parse-extra": { kind: "parse", rules: [{ id: "native-core", handler: "native" }] },
  };
  let fetches = [];
  const client = createParsepackClient({
    userData: dir,
    fetchJson: async (rawPath) => {
      // refresh() appends a cache-bust query (?_=<ms>); compare paths without it.
      const apiPath = String(rawPath).split("?")[0];
      fetches.push(apiPath);
      if (apiPath.endsWith("/manifest")) return bodies.manifest;
      const id = decodeURIComponent(apiPath.split("/").pop());
      return bodies[id];
    },
  });
  return client.refresh().then((first) => {
    assert.strictEqual(first.ok, true);
    assert.strictEqual(client.currentHashId(), "abc123");
    const firstChunkGets = fetches.filter((u) => u.includes("/chunks/")).length;
    fetches = [];
    return client.refresh().then((second) => {
      assert.strictEqual(second.ok, true);
      const secondChunkGets = fetches.filter((u) => u.includes("/chunks/")).length;
      assert.strictEqual(secondChunkGets, 0, "unchanged chunks must not re-download");
      assert.ok(firstChunkGets >= 2);
      bodies.manifest = {
        hashId: "abc124",
        chunks: [
          { id: "ignore-engine", kind: "ignore", hash: "h1" },
          { id: "parse-extra", kind: "parse", hash: "h2-changed" },
        ],
      };
      bodies["parse-extra"] = { kind: "parse", rules: [{ id: "native-core", handler: "native" }], extra: true };
      fetches = [];
      return client.refresh().then(() => {
        const third = fetches.filter((u) => u.includes("/chunks/"));
        assert.deepStrictEqual(third, ["/api/v1/overlay/parsepack/chunks/parse-extra"]);
      });
    });
  }).then(() => {
    assert.strictEqual(WksGate.WKS_ORG_SID, "WILDKNIGHT");
    assert.ok(WksGate.isWksMember({
      memberships: [{ organization_sid: "WILDKNIGHT", member_rank: "Commander", is_main: true, visibility: "visible" }],
    }));
    assert.ok(!WksGate.isWksMember({
      memberships: [{ organization_sid: "LUG", visibility: "visible" }],
    }));
    assert.ok(!WksGate.isWksMember({
      memberships: [{ organization_sid: "WILDKNIGHT", visibility: "hidden" }],
    }));
    const memberBrief = {
      memberships: [
        { organization_sid: "OTHERORG", is_main: false, visibility: "visible" },
        { organization_sid: "WILDKNIGHT", is_main: true, visibility: "visible" },
      ],
    };
    assert.ok(WksGate.isWksMember(memberBrief), "memberships still recognized");
    assert.ok(WksGate.isWksMember({ user: { orgs: [{ sid: "WILDKNIGHT" }] } }), "NAVCOM-ID user.orgs WILDKNIGHT");
    assert.ok(WksGate.isWksMember({ orgs: [{ sid: "WILDKNIGHT", organization_sid: "WILDKNIGHT" }] }));
    assert.ok(!WksGate.isWksMember({ orgs: [{ sid: "WKS" }] }), "WKS is not WILDKNIGHT");
    assert.ok(!WksGate.isWksMember({ user: { orgs: [{ sid: "WKS" }] } }));
    assert.ok(!WksGate.isWksMember({ user: { orgs: [{ sid: "WILDKNIGHT", visibility: "hidden" }] } }));
    const contactsJs = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.js"), "utf8");
    assert.ok(!/isDebugOperator/.test(contactsJs), "no client-side owner/staff gate");
    assert.ok(!/openOverlayDebug/.test(contactsJs), "debug window opener is gone");
    assert.ok(!/isWksMember\(brief/.test(contactsJs), "chrome must not use citizen brief");
    const stylesCss = fs.readFileSync(path.join(__dirname, "../src/renderer/styles.css"), "utf8");
    assert.ok(stylesCss.includes(".chip-btn[hidden]"), "hidden chips stay hidden");
    const settingsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
    assert.ok(settingsHtml.includes("Sister Overlay windows"), "Options copy keeps sister windows normal");
    const mainJsGate = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
    assert.ok(mainJsGate.includes("alwaysOnTop: false"), "classic windows are normal z-order");
    assert.ok(mainJsGate.includes("function applyHudLayerChrome"), "HUD layer owns always-on-top");
    assert.ok(mainJsGate.includes("function applyClassicWindowChrome"), "classic chrome is not always-on-top");

    client.noteHits({ "native-core": 4, "CPU Particle Limit": 2 });
    const snap = client.debugSnapshot();
    assert.ok(snap.hashId);
    assert.ok(Array.isArray(snap.rules));
    assert.ok(Array.isArray(snap.chunks));
    assert.ok(snap.rules.every((r) => r.id && r.kind && typeof r.hits === "number"));
    const nativeRule = snap.rules.find((r) => r.id === "native-core");
    assert.ok(nativeRule && nativeRule.kind === "parse" && nativeRule.hits === 4);
    const ignoreRule = snap.rules.find((r) => r.id === "CPU Particle Limit");
    assert.ok(ignoreRule && ignoreRule.kind === "ignore" && ignoreRule.hits === 2);
    const hitsDesc = snap.rules.map((r) => r.hits);
    assert.deepStrictEqual(hitsDesc, hitsDesc.slice().sort((a, b) => b - a));

    const parsepackSrc = fs.readFileSync(path.join(__dirname, "../src/main/parsepack.js"), "utf8");
    assert.ok(!/\beval\s*\(/.test(parsepackSrc), "parsepack must not call eval");
    assert.ok(!/\bnew Function\s*\(/.test(parsepackSrc), "parsepack must not use new Function");
    assert.ok(parsepackSrc.includes("debugSnapshot"));
    const preloadJs = fs.readFileSync(path.join(__dirname, "../src/main/preload.js"), "utf8");
    assert.ok(!preloadJs.includes("overlay-debug"));
    const contactsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.html"), "utf8");
    assert.ok(!contactsHtml.includes("btn-debug"), "Contacts titlebar has no staff debug chip");
    const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
    assert.ok(mainJs.includes("parsepack_hashId"));
    // 0.1.98: the pending intel queue moved into intel-gate.createIntelUploader.
    assert.ok(mainJs.includes("pendingIntel") || mainJs.includes("createIntelUploader"));
    assert.ok(!mainJs.includes("createOverlayDebugWindow"));
    const gamelogJs = fs.readFileSync(path.join(__dirname, "../src/main/gamelog.js"), "utf8");
    assert.ok(gamelogJs.includes("noteUnknown"));
    assert.ok(gamelogJs.includes("onUnknowns"));
    assert.ok(gamelogJs.includes("sessionHits"));
    assert.ok(gamelogJs.includes("getSessionHits"));


const overlaySrcRoots = [
  path.join(__dirname, "../src"),
  path.join(__dirname, "../docs"),
];
function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const fp = path.join(dir, name);
    const st = fs.statSync(fp);
    if (st.isDirectory()) {
      if (name === "node_modules" || name === ".git") continue;
      walk(fp, out);
    } else if (/\.(js|html|css|md|json|yml)$/.test(name) && name !== "package-lock.json") {
      out.push(fp);
    }
  }
  return out;
}
for (const root of overlaySrcRoots) {
  for (const fp of walk(root, [])) {
    const body = fs.readFileSync(fp, "utf8");
    assert.ok(!/litellm/i.test(body), "no LiteLLM in " + fp);
    assert.ok(!/\/v1\/chat\/completions/.test(body), "no OpenAI-style classify in " + fp);
  }
}

    const pkg = require("../package.json");
    // Version is bumped every release; only check it is a 0.1.x semver.
    assert.ok(/^0\.1\.\d+$/.test(pkg.version), pkg.version);

    console.log("test_parsepack ok");
    console.log("# done test_parsepack.js");
  });
}
