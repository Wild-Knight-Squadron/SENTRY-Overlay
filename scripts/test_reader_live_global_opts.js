// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Global chat options must reach a running reader (no restart needed).
// Before: toggling the global chat valve / "Show tags on global chat" only
// took effect after the reader was restarted, so global chat names were
// looked up but never added to Contacts or tagged.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const src = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr.js"), "utf8");
const ctx = { window: {}, console, setTimeout, clearTimeout, Date, Math, JSON, Promise };
vm.createContext(ctx);
vm.runInContext(`${src}\nthis.NameReader = NameReader;`, ctx);
const NR = ctx.NameReader;
assert.strictEqual(typeof NR.updateOptions, "function", "NameReader.updateOptions exported");
assert.doesNotThrow(() => NR.updateOptions({ includeGlobalTags: true, includeGlobalContacts: true }));
assert.doesNotThrow(() => NR.updateOptions(null));
// Chat passes read the live readerOpts object for these two keys.
assert.ok(/includeGlobalContacts:\s*readerOpts\.includeGlobalContacts !== false/.test(src), "chat pass reads live readerOpts");

// 0.1.138 (OPT-138-14): the tags option comes from the shared overlay model,
// not from the settings key includeGlobalChatTags.
const app = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
const fn = app.slice(app.indexOf("async function applyRemoteSettings"), app.indexOf("function rememberUnknown"));
assert.ok(/globalTagsWas/.test(fn) && /NameReader\.updateOptions\(/.test(fn), "settings change pushes global chat options to the running reader");
assert.ok(/includeGlobalChatContacts/.test(fn) && /overlayGlobalTagsEnabled\(\)/.test(fn), "both options tracked, tags from the shared model");

console.log("reader live global chat options OK");
console.log("# done test_reader_live_global_opts.js");
