// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// Data view best-fit scaling: shrink to fit, never above 1,
// never below the readable minimum (11px text), scroll below that.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const F = require("../src/renderer/df-fit");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

// Never above 1, even in a huge window.
assert.strictEqual(F.fitScale({ width: 720, height: 500, containerWidth: 3000, containerHeight: 2000, baseFontPx: 16 }).scale, 1);
// Shrinks to fit the tighter axis.
{
  const r = F.fitScale({ width: 800, height: 600, containerWidth: 720, containerHeight: 900, baseFontPx: 16 });
  assert.strictEqual(r.scale, 0.9);
  assert.strictEqual(r.scrolls, false);
}
// Floor is the SMALLEST text: it never renders below 9.5px, then it scrolls.
{
  assert.strictEqual(F.MIN_FONT_PX, 9.5);
  const r = F.fitScale({ width: 800, height: 600, containerWidth: 200, containerHeight: 200, baseFontPx: 12 });
  assert.ok(Math.abs(r.scale - 9.5 / 12) < 1e-9);
  assert.ok(12 * r.scale >= 9.5 - 1e-9);
  assert.ok(16 * r.scale > 12.6); // 16px row names stay above ~11px
  assert.strictEqual(r.clamped, true);
  assert.strictEqual(r.scrolls, true);
}
// Smallest text already at or below 9.5px never shrinks (scale stays 1, scrolls).
assert.strictEqual(F.minScale(9.5), 1);
assert.strictEqual(F.minScale(9), 1);
assert.strictEqual(F.fitScale({ width: 800, height: 600, containerWidth: 100, containerHeight: 100, baseFontPx: 9 }).scale, 1);

// attach(): floor comes from the smallest rendered font; sizer/transform; ResizeObserver + resize.
function rig(fonts) {
  const mk = (extra) => Object.assign({ style: {}, dataset: {}, classList: { on: new Set(), toggle(c, v) { if (v) this.on.add(c); else this.on.delete(c); } } }, extra);
  const container = mk({ clientWidth: 380, clientHeight: 2000 });
  const kids = fonts.map((f) => ({ font: f, offsetParent: {}, childNodes: [{ nodeType: 3, textContent: "x" }] }));
  kids.push({ font: 4, offsetParent: null, childNodes: [{ nodeType: 3, textContent: "hidden" }] }); // hidden: ignored
  kids.push({ font: 3, offsetParent: {}, childNodes: [] }); // no own text: ignored
  const stage = mk({ offsetHeight: 400, querySelectorAll: () => kids });
  Object.defineProperty(stage, "offsetWidth", { get() { return parseFloat(stage.style.width); } });
  const sizer = mk({});
  const observed = [];
  const listeners = {};
  const win = {
    getComputedStyle: (el) => (el === container ? { paddingLeft: "10px", paddingRight: "10px", paddingTop: "0", paddingBottom: "0" } : { fontSize: `${el.font || 16}px` }),
    ResizeObserver: function () { this.observe = (el) => observed.push(el); this.disconnect = () => {}; },
    addEventListener: (n, f) => { listeners[n] = f; },
    removeEventListener: () => {},
  };
  return { container, stage, sizer, observed, listeners, fit: F.attach({ container, sizer, stage, window: win }) };
}
{
  // Smallest text 12px -> floor 9.5/12 = 0.7917.
  const k = 9.5 / 12;
  const t = rig([16, 13, 12]);
  assert.ok(t.observed.includes(t.container) && t.observed.includes(t.stage));
  assert.ok(t.listeners.resize);
  assert.strictEqual(t.stage.style.width, "720px");
  assert.strictEqual(t.fit.scale(), k);
  assert.strictEqual(t.stage.style.transform, `scale(${k})`);
  assert.strictEqual(t.sizer.style.width, `${Math.ceil(720 * k)}px`);
  assert.ok(t.container.classList.on.has("df-fit-scroll"));
  t.container.clientWidth = 1220;
  t.fit.refresh();
  assert.strictEqual(t.fit.scale(), 1);
  assert.strictEqual(t.stage.style.transform, "");
  assert.strictEqual(t.stage.style.width, "1200px");
  assert.ok(!t.container.classList.on.has("df-fit-scroll"));
}
{
  // A 9px label would pin the floor at 1 (no shrink, scroll).
  const t = rig([16, 11, 9]);
  assert.strictEqual(t.fit.scale(), 1);
  assert.strictEqual(t.stage.style.transform, "");
  assert.ok(t.container.classList.on.has("df-fit-scroll"));
}

// Data view CSS: no diagram text below 12px at full size.
{
  const css = read("src/renderer/data-view.css");
  const small = [...css.matchAll(/font(?:-size)?:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1])).filter((n) => n < 12);
  assert.deepStrictEqual(small, [], "Data view text below 12px");
  assert.ok(!/ctx\.font = "(?:[0-9]|1[01])px/.test(read("src/renderer/data-flow.js")));
}

// Wired into the Data view.
assert.ok(read("src/renderer/intel-streams.html").includes('id="df-stage"'));
assert.ok(read("src/renderer/intel-streams.html").includes("df-fit.js"));
assert.ok(read("src/renderer/data-view.js").includes("SentryDfFit.attach"));
console.log("df-fit tests passed");
console.log("# done test_df_fit.js");
