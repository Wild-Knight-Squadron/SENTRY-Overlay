// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const PAGES = [
  "index.html",
  "contact-window.html",
  "feed-window.html",
  "battle-track.html",
  "ingame-hud.html",
  "reader.html",
];

for (const name of PAGES) {
  const html = fs.readFileSync(path.join(__dirname, "../src/renderer", name), "utf8");
  const proxyAt = html.indexOf("avatar-proxy.js");
  const mentionAt = html.indexOf("mention.js");
  assert.ok(proxyAt > 0, `${name} loads avatar-proxy.js`);
  assert.ok(mentionAt > proxyAt, `${name} loads avatar-proxy before mention.js`);
  if (/Content-Security-Policy/.test(html)) {
    assert.ok(/img-src 'self' data:/.test(html), `${name} CSP img-src stays self+data`);
    assert.ok(!/img-src[^;]*https/.test(html), `${name} CSP img-src not widened`);
  }
}

const had = Object.prototype.hasOwnProperty.call(global, "AvatarProxy");
const prev = global.AvatarProxy;
global.AvatarProxy = null;
delete require.cache[require.resolve("../src/renderer/mention")];
const Mentions = require("../src/renderer/mention");
assert.strictEqual(Mentions.avatarImg("https://cdn.robertsspaceindustries.com/a.png", "Pax"), "", "no proxy: https dropped");
assert.ok(Mentions.avatarImg("data:image/png;base64,eA==", "Pax").includes("data:image/png"), "no proxy: safe data URL kept");
assert.strictEqual(Mentions.avatarImg("data:image/svg+xml;base64,eA==", "Pax"), "", "no proxy: svg dropped");
if (had) global.AvatarProxy = prev;
else delete global.AvatarProxy;
delete require.cache[require.resolve("../src/renderer/mention")];

console.log("mention pages load avatar-proxy ok");
console.log("# done test_mention_pages.js");
