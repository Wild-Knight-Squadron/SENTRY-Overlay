// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// 0.1.123 fast share-destination picker.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const TA = require("../src/renderer/typeahead");
const DV = require("../src/renderer/data-view");
const R = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");

// Instant local pass: recent, groups, orgs, people; prefix/word matches first; no dupes.
const src = {
  recent: [{ type: "citizen", id: "SynthJoe_Bloggs", label: "Synth Joe Bloggs" }],
  groups: [{ id: 7, name: "Joint Task Force: Aegis" }],
  orgs: [{ sid: "WKS", name: "Wild Knight Squadron" }],
  people: [{ handle: "SynthBloggs" }, { handle: "SynthBanjoe" }],
};
const jo = DV.localSuggest("jo", src);
assert.deepStrictEqual(jo.map((r) => `${r.type}:${r.id}`), ["citizen:SynthJoe_Bloggs", "group:7", "citizen:SynthBanjoe"]);
assert.ok(jo.every((r) => r.local));
assert.deepStrictEqual(DV.localSuggest("knight", src).map((r) => r.id), ["WKS"]);
assert.deepStrictEqual(DV.localSuggest("", src), []);

// Merge: local first, server rows added without duplicates.
const merged = TA.mergeRows(jo, [{ type: "citizen", id: "SynthBloggs" }, { type: "organization", id: "JOE" }]);
assert.deepStrictEqual(merged.map((r) => r.id), ["SynthJoe_Bloggs", "7", "SynthBanjoe", "SynthBloggs", "JOE"]);

// Wiring: 120 ms debounce, instant pass, parallel picker, cancellable suggest.
// Avatars are data: URLs (CSP); decode sync so they paint without a remote fetch.
const dv = R("renderer/data-view.js");
assert.ok(/debounceMs: 120, instant:/.test(dv));
assert.ok(/Promise\.all\(\[/.test(dv) && /intelSuggest\(q, undefined, \{ abortKey: "dest-picker" \}\)/.test(dv));
assert.ok(/decoding="sync"/.test(dv));
const ta = R("renderer/typeahead.js");
assert.ok(/opts\.instant\(q\)/.test(ta) && /mergeRows\(local, rows\)/.test(ta));
const main = R("main/main.js");
assert.ok(/apiAbortByKey/.test(main) && /signal: abortCtl\.signal/.test(main) && /status: 499, error: "superseded"/.test(main));
assert.ok(/abortKey: String\(opts\.abortKey\)/.test(R("renderer/api.js")));
console.log("test_0123_fast_picker OK");
console.log("# done test_0123_fast_picker.js");
