// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// : every Data & Privacy section heading must render exactly once.
// The renderer used to draw the title twice (once as the card title, once as
// the toggle label or a second <strong>). Slice dpTypeCard + dpEl out of
// settings-dataprivacy.js (moved out of settings.js by SPLIT-07E) and run them
// in a vm with a minimal DOM stub, then count how
// many times the title text appears for every CORE and DEBUG_CARDS entry.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const DP = require("../src/renderer/data-privacy");

const src = fs.readFileSync(path.join(__dirname, "..", "src/renderer/settings-dataprivacy.js"), "utf8");

function sliceFn(name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start > 0, `function ${name} not found`);
  const next = src.indexOf("\nfunction ", start + 1);
  return src.slice(start, next > 0 ? next : src.length);
}

function makeEl(tag) {
  return {
    tagName: tag,
    children: [],
    dataset: {},
    className: "",
    textContent: "",
    addEventListener() {},
    closest() { return null; },
    querySelector() { return null; },
    insertBefore() {},
    nextSibling: null,
    parentNode: null,
    appendChild(child) { this.children.push(child); return child; },
  };
}

function textsOf(el) {
  const out = [];
  if (el.textContent) out.push(el.textContent);
  for (const c of el.children) out.push(...textsOf(c));
  return out;
}

const sandbox = {
  document: { createElement: (tag) => makeEl(tag) },
};
vm.createContext(sandbox);
vm.runInContext(sliceFn("dpEl") + "\n" + sliceFn("dpTypeCard"), sandbox);

function countTitle(item, text) {
  const card = sandbox.dpTypeCard(item.type || "", item.title, item.text || item.what,
    item.setting || null, { core: true, toggleLabel: item.toggleLabel });
  const all = textsOf(card);
  // Exact duplicate of the heading text = the doubled-heading bug. A toggle
  // label may append " (off by default)", which is fine and must not count.
  const dup = all.filter((t) => t === text).length;
  return { dup, all };
}

for (const item of DP.CORE) {
  const { dup, all } = countTitle(item, item.title);
  assert.strictEqual(dup, 1, `core "${item.title}" must appear exactly once, got ${dup}: ${JSON.stringify(all)}`);
}
for (const item of DP.DEBUG_CARDS) {
  // Debug cards have no standalone heading (title lives in the toggle label with
  // an " (off by default)" suffix), so an exact duplicate is what matters.
  const { dup, all } = countTitle(item, item.title);
  assert.ok(dup <= 1, `debug "${item.title}" must not repeat, got ${dup}: ${JSON.stringify(all)}`);
}

// The Intel card keeps its toggle with a distinct label; the no-setting cards
// (Lookups, Players list, own game ID) keep a single title and no toggle.
{
  const intel = DP.CORE.find((c) => c.id === "intel");
  const card = sandbox.dpTypeCard(intel.type || "", intel.title, intel.text, intel.setting,
    { core: true, toggleLabel: intel.toggleLabel });
  const label = card.children.find((c) => c.tagName === "label");
  assert.ok(label, "intel card keeps its toggle");
  assert.strictEqual(label.children.length, 2, "toggle = checkbox + one span label");
  const span = label.children[1];
  assert.strictEqual(span.textContent, intel.toggleLabel);
  assert.strictEqual(textsOf(card).filter((t) => t === intel.title).length, 1);

  const lookups = DP.CORE.find((c) => c.id === "lookups");
  const plain = sandbox.dpTypeCard(lookups.type || "", lookups.title, lookups.text, null, { core: true });
  assert.strictEqual(plain.children.filter((c) => c.tagName === "label").length, 0, "no toggle on Lookups");
  assert.strictEqual(textsOf(plain).filter((t) => t === lookups.title).length, 1);
}

console.log("data & privacy headings render exactly once (t1024)");
console.log("# done test_dp_heading_once.js");
