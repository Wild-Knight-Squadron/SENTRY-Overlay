// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const AP = require("../src/renderer/avatar-proxy");
const Cache = require("../src/main/org-avatar-cache");

assert.strictEqual(AP.MAX_ENTRIES, Cache.DEFAULTS.maxEntries, "renderer cap matches main entries");
assert.strictEqual(AP.MAX_BYTES, Cache.DEFAULTS.maxBytes, "renderer cap matches main bytes");

assert.strictEqual(AP.isSafeDataAvatar("data:image/png;base64,eA=="), true);
assert.strictEqual(AP.isSafeDataAvatar("data:image/jpeg;base64,eA=="), true);
assert.strictEqual(AP.isSafeDataAvatar("data:image/webp;base64,eA=="), true);
assert.strictEqual(AP.isSafeDataAvatar("data:image/gif;base64,eA=="), true);
assert.strictEqual(AP.isSafeDataAvatar("data:image/svg+xml;base64,eA=="), false);
assert.strictEqual(AP.isSafeDataAvatar("data:text/html;base64,eA=="), false);
assert.strictEqual(AP.isSafeDataAvatar("data:image/png;base64,xx"), false);
assert.strictEqual(AP.isSafeDataAvatar("https://cdn.robertsspaceindustries.com/a.png"), false);

const https = "https://cdn.robertsspaceindustries.com/static/images/account/avatar_default_big.jpg";
AP.remember(https, "data:image/svg+xml;base64,eA==");
assert.strictEqual(AP.displayUrl(https), "", "svg data URLs are not stored");
AP.remember(https, "data:image/png;base64,eA==");
assert.strictEqual(AP.displayUrl(https), "data:image/png;base64,eA==");
assert.ok(!AP.img(https).includes("https:"));

for (let i = 0; i < AP.MAX_ENTRIES + 5; i += 1) {
  AP.remember(`https://cdn.robertsspaceindustries.com/${i}.png`, "data:image/png;base64,eA==");
}
assert.ok(AP._cache.size <= AP.MAX_ENTRIES, "LRU drops oldest entries");
assert.ok(!AP._cache.has("https://cdn.robertsspaceindustries.com/0.png"), "oldest evicted");
assert.ok(AP._cache.has(`https://cdn.robertsspaceindustries.com/${AP.MAX_ENTRIES + 4}.png`), "newest kept");

console.log("avatar-proxy tests ok");
console.log("# done test_avatar_proxy.js");
