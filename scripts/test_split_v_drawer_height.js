// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Split-vertical + left/right drawer: the contact list must fill leftover
 * height. `flex: 0 0 42%` on a column parent pins HEIGHT, which is the bug.
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const css = fs.readFileSync(path.join(__dirname, "../src/renderer/styles.css"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.html"), "utf8");

function ruleBody(selector) {
  const idx = css.indexOf(selector);
  assert.ok(idx >= 0, `missing ${selector}`);
  const start = css.indexOf("{", idx);
  const end = css.indexOf("}", start);
  assert.ok(start > 0 && end > start, `unclosed ${selector}`);
  return css.slice(start, end + 1);
}

{
  const right = ruleBody('body.hud-drawer-open[data-drawer-side="right"] .contacts-panes');
  const left = ruleBody('body.hud-drawer-open[data-drawer-side="left"] .contacts-panes');
  const bottom = ruleBody('body.hud-drawer-open[data-drawer-side="bottom"] .contacts-panes');
  for (const [side, body] of [["right", right], ["left", left]]) {
    assert.ok(/width:\s*42%/.test(body), `${side} drawer keeps 42% width`);
    assert.ok(/flex:\s*1 1 auto/.test(body), `${side} drawer panes grow in the column`);
    assert.ok(!/flex:\s*0 0 42%/.test(body), `${side} drawer must not use 42% as flex-basis`);
  }
  assert.ok(/flex:\s*0 0 48%/.test(bottom), "bottom drawer still pins 48% height");
  assert.ok(/\.contacts-app \{ display: flex; flex-direction: column; height: 100%; \}/.test(css)
    || /\.contacts-app\s*\{[^}]*flex-direction:\s*column/.test(css), "contacts-app is a column");
  assert.ok(/\.hud-caption\s*\{[^}]*flex:\s*0 0 auto/.test(css), "caption stays at the bottom");
}

{
  const app = html.indexOf('class="app contacts-app"');
  const panes = html.indexOf('id="contacts-panes"', app);
  const cap = html.indexOf('id="hud-caption"', panes);
  assert.ok(app >= 0 && panes > app && cap > panes, "caption is after panes inside contacts-app");
}

{
  const overlayStart = html.indexOf('id="hud-contacts-view"');
  const overlay = html.slice(overlayStart, html.indexOf("</select>", overlayStart));
  assert.ok(overlay.includes('value="combined"'), "Combined stays the stored value");
  assert.ok(overlay.includes(">Combined<"), "Overlay View label is Combined");
  assert.ok(!overlay.includes("windows"), "A window for each is gone");
  assert.ok(!/Players \+ ships/i.test(overlay), "old Players + ships label is gone");
}

console.log("split-v drawer height tests passed");
console.log("# done test_split_v_drawer_height.js");
