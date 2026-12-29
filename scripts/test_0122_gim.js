// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// 0.1.122 Global Identity Mapping: input / center / output tiles, one switch, direct links.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const DV = require("../src/renderer/data-view");

const off = DV.gimModel({}, { geidMap: { pushed: 9, received: 3 } }, { entities: 7, noHandle: 2 });
assert.strictEqual(off.input.state, "off");
assert.strictEqual(off.center.state, "off");
assert.strictEqual(off.output.state, "off");
assert.strictEqual(off.input.meta, "off by default");
assert.ok(/7 entities tracked · 2 no handle yet/.test(off.center.meta), "entities live on the center GIM tile");

const on = DV.gimModel({ geidMapEnabled: true }, { geidMap: { pushed: 4, received: 2, pushedAt: Date.now(), receivedAt: Date.now() } }, { entities: 5, noHandle: 0 });
assert.ok(/^2 names received/.test(on.input.meta), "received on the input tile");
assert.ok(/^4 pairs pushed/.test(on.output.meta), "pushed on the output tile");
assert.ok(!/pushed/.test(on.input.meta) && !/received/.test(on.output.meta));
assert.strictEqual(on.center.meta, "5 entities tracked");
assert.strictEqual(DV.gimModel({ geidMapEnabled: true }, {}, {}).input.state, "idle");

// Per-tile ev/min counters.
const c = DV.rateCounters({ geidMap: { pushed: 4, received: 2 } });
assert.deepStrictEqual([c["gim:in"], c["gim:out"]], [2, 4]);

// One switch: every GIM tile persists geidMapEnabled.
const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "data-view.js"), "utf8");
assert.ok(/id === "geid:map" \|\| id === "gim:in" \|\| id === "gim:out"\) \{[\s\S]{0,400}persist\(\{ geidMapEnabled: next \}\)/.test(src));
assert.ok(/kind: "in", target/.test(src) && /kind: "out", target: gimC/.test(src), "direct links");

// Layout: center tile inside the tracker; input and output tiles in their columns; no bottom tile.
const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "intel-streams.html"), "utf8");
assert.ok(!/df-gim"|df-geid|df-core-ents/.test(html));
const inCol = html.slice(html.indexOf('aria-label="Inputs"'), html.indexOf('aria-label="Overlay"'));
const outCol = html.slice(html.indexOf('aria-label="Outputs"'));
assert.ok(/id="df-gim-in"/.test(inCol) && /id="df-gim-out"/.test(outCol));
assert.ok(/gimCenterHtml\(m\)/.test(src));
const flow = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "data-flow.js"), "utf8");
assert.ok(/link\.target \|\| core/.test(flow));
console.log("test_0122_gim OK");
console.log("# done test_0122_gim.js");
