// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const OG = require("../src/renderer/org-group-avatar");
const Cache = require("../src/main/org-avatar-cache");
const SD = require("../src/main/settings-defaults");

assert.strictEqual(OG.orgSidFromGroup({ id: "org:WKS", label: "WKS" }), "WKS");
assert.strictEqual(OG.orgSidFromGroup({ id: "org:", label: "No org" }), "");
assert.strictEqual(OG.orgSidFromGroup({ id: "org:", label: "Unknown" }), "");
assert.strictEqual(OG.letterFor("wks"), "W");
assert.strictEqual(OG.shouldShowOrgGroupAvatar({ showOrgGroupAvatars: true }, "org"), true);
assert.strictEqual(OG.shouldShowOrgGroupAvatar({ showOrgGroupAvatars: false }, "org"), false);
assert.strictEqual(OG.shouldShowOrgGroupAvatar({}, "rep"), false);
assert.strictEqual(OG.shouldShowOrgGroupAvatar({}, "org"), true);
assert.strictEqual(OG.avatarFromRows([{ org_avatar_url: "https://example/a.png" }]), "https://example/a.png");
assert.deepStrictEqual(OG.uniqueOrgSids([
  { id: "org:WKS" }, { id: "org:wks" }, { id: "org:" }, { id: "org:TEST" },
]), ["WKS", "TEST"]);

const map = new Map();
map.set("wks", { at: Date.now(), dataUrl: "data:image/png;base64,xx" });
assert.ok(OG.cachedDisplayUrl(map, "WKS", Date.now()));
for (let i = 0; i < 210; i += 1) map.set(`k${i}`, { at: 1, dataUrl: "x" });
assert.ok(OG.capCache(map, 200) > 0);
assert.ok(map.size <= 200);

assert.strictEqual(Cache.isSafeOrgSid("SYNTHNITE"), true);
assert.strictEqual(Cache.isSafeOrgSid("SynthHoot_1"), true);
assert.strictEqual(Cache.isSafeOrgSid("."), false);
assert.strictEqual(Cache.isSafeOrgSid(".."), false);
assert.strictEqual(Cache.isSafeOrgSid("../x"), false);
assert.strictEqual(Cache.isSafeOrgSid("a/b"), false);
assert.strictEqual(Cache.isSafeOrgSid("bad sid"), false);
assert.strictEqual(Cache.isSafeOrgSid("x".repeat(33)), false);
assert.strictEqual(OG.isSafeOrgSid(".."), false);
assert.strictEqual(OG.isSafeOrgSid("SYNTHNITE"), true);
assert.deepStrictEqual(OG.uniqueOrgSids([{ id: "org:.." }, { id: "org:a/b" }, { id: "org:SYNTHNITE" }]), ["SYNTHNITE"]);

assert.strictEqual(Cache.isAllowedAvatarUrl("https://cdn.robertsspaceindustries.com/org/a.png"), true);
assert.strictEqual(Cache.isAllowedAvatarUrl("https://robertsspaceindustries.com/media/a.png"), true);
assert.strictEqual(Cache.isAllowedAvatarUrl("https://sentry.wildknightsquadron.com/media/a.png"), true);
assert.strictEqual(Cache.isAllowedAvatarUrl("https://sentry.wildknightsquadron.com/static/a.png"), true);
assert.strictEqual(Cache.isAllowedAvatarUrl("https://sentry.wildknightsquadron.com/api/v1/media/a.png"), true);
assert.strictEqual(Cache.isAllowedAvatarUrl("https://sentry.wildknightsquadron.com/a.png"), false);
assert.strictEqual(Cache.isAllowedAvatarUrl("https://sentry.wildknightsquadron.com/oauth/login"), false);
assert.strictEqual(Cache.isAllowedAvatarUrl("https://sentry.wildknightsquadron.com/downloads/x.zip"), false);
assert.strictEqual(Cache.isAllowedAvatarUrl("http://cdn.robertsspaceindustries.com/a.png"), false);
assert.strictEqual(Cache.isAllowedAvatarUrl("https://evil.example/a.png"), false);
assert.strictEqual(Cache.contentTypeOk("image/png"), true);
assert.strictEqual(Cache.contentTypeOk("image/svg+xml"), false);
assert.strictEqual(Cache.isSafeDataAvatar("data:image/png;base64,eA=="), true);
assert.strictEqual(Cache.isSafeDataAvatar("data:image/svg+xml;base64,eA=="), false);
assert.strictEqual(Cache.isSafeDataAvatar("data:text/html;base64,eA=="), false);
assert.strictEqual(Cache.isSafeDataAvatar("data:image/png;base64,xx"), false);

const cols = SD.normalizeEventLogColumns([{ id: "source", enabled: true }, { id: "bogus", enabled: true }]);
assert.deepStrictEqual(cols.map((c) => c.id), ["source", "type", "time", "observed"]);
assert.strictEqual(cols[0].enabled, true);
assert.strictEqual(cols[1].enabled, false);
assert.strictEqual(cols[2].enabled, true);
assert.strictEqual(cols[3].enabled, false);

const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
assert.ok(main.includes("showOrgGroupAvatars: true"), "default on");
assert.ok(main.includes("showOrgGroupAvatars !== false"), "loadSettings keeps explicit off");
assert.ok(main.includes("ipcMain.handle(\"org-avatar:get\""), "avatar IPC");
assert.ok(main.includes("createOrgAvatarCache"), "main process cache");

const contacts = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.js"), "utf8");
assert.ok(contacts.includes("groupOrgAvatarHtml"), "header helper");
assert.ok(contacts.includes("ensureGroupOrgAvatars"), "lazy fill");
assert.ok(contacts.includes("fetchOrgAvatar"), "uses main-process fetch");
assert.ok(contacts.includes("qb-group-av"), "header avatar class");

const settingsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
assert.ok(settingsHtml.includes("id=\"show-org-group-avatars\""), "Options toggle");
assert.ok(/held in memory for this session only|not cached on disk/i.test(settingsHtml), "avatars are session memory only");
const usage = fs.readFileSync(path.join(__dirname, "../docs/USAGE.md"), "utf8");
assert.ok(/held in memory for the app\s+session only \(not cached on disk\)/i.test(usage), "USAGE says session memory");
const log = fs.readFileSync(path.join(__dirname, "../CHANGELOG.md"), "utf8");
assert.ok(log.includes("## 0.1.132"), "changelog versioned");
assert.ok(/held in memory for the app session only \(not cached on disk\)/.test(log), "changelog says session memory");
assert.ok(!log.includes("## Unreleased (next release)"));
assert.ok(main.includes("isSafeOrgSid(sid)"), "API lookup rejects bad org ids");

async function runAsync() {
  let calls = 0;
  const cache = Cache.createOrgAvatarCache({
    fetchImage: async () => {
      calls += 1;
      return { status: 200, headers: { "content-type": "image/png" }, body: Buffer.from("png") };
    },
  });
  const a = await cache.get("https://cdn.robertsspaceindustries.com/a.png");
  const b = await cache.get("https://cdn.robertsspaceindustries.com/a.png");
  assert.ok(String(a).startsWith("data:image/png;base64,"));
  assert.strictEqual(a, b);
  assert.strictEqual(calls, 1, "second get is cached");

  let now = 0;
  const limited = Cache.createOrgAvatarCache({
    now: () => now,
    fetchImage: async () => ({ status: 429, headers: { "retry-after": "2" }, body: Buffer.from("") }),
  });
  assert.strictEqual(await limited.get("https://cdn.robertsspaceindustries.com/b.png"), "");
  now = 5;
  assert.ok(limited.blocked());
  assert.strictEqual(await limited.get("https://cdn.robertsspaceindustries.com/c.png"), "", "429 blocks later fetches");

  const hops = [];
  const redirected = Cache.createOrgAvatarCache({
    fetchImage: async (url) => {
      hops.push(url);
      if (/from\.png$/.test(url)) {
        return { status: 302, headers: { location: "https://sentry.wildknightsquadron.com/x.png" }, body: Buffer.from("") };
      }
      return { status: 200, headers: { "content-type": "image/png" }, body: Buffer.from("png") };
    },
  });
  assert.strictEqual(await redirected.get("https://cdn.robertsspaceindustries.com/from.png"), "");
  assert.deepStrictEqual(hops, ["https://cdn.robertsspaceindustries.com/from.png"], "no cross-host redirect");
}

runAsync().then(() => {
  console.log("org group avatar tests passed");
  console.log("# done test_org_group_avatars.js");
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
