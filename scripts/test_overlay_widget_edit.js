// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.137 ticket 1006: overlay widget edit mode (interact mode only).
// Interact mode shows the grid, per-widget handles (move with snap, resize),
// remove buttons, and an add-widget palette (contacts + intel feed).
// In normal (play) mode none of that chrome is visible or clickable.
// Layout stays in host fractions on the 8 px grid. No settings popover here
// (ticket 07). No name reader or IRIS changes.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const Hud = require("../src/renderer/hud-layout");

const root = path.join(__dirname, "..");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const ingameHudHtml = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.html"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");

const HOST = { width: 1920, height: 1080 };

// ─── snap: 8 px grid for position and size ───

assert.strictEqual(Hud.snapPx(0), 0);
assert.strictEqual(Hud.snapPx(3), 0);
assert.strictEqual(Hud.snapPx(4), 8); // Math.round(0.5) rounds up
assert.strictEqual(Hud.snapPx(11), 8);
assert.strictEqual(Hud.snapPx(12), 16);
assert.strictEqual(Hud.snapPx(-4), 0); // -0.5 rounds to -0 -> 0
assert.strictEqual(Hud.snapPx(-12), -8); // -1.5 rounds to -1 (toward +inf)
assert.strictEqual(Hud.snapPx(100, 8), 96 + 8); // explicit grid matches default
assert.strictEqual(Hud.GRID_PX, 8);

// ─── move with snap: pixels stay on the grid and inside the host ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.moveItem(layout, "contacts", { x: 100, y: 133, width: 300, height: 250 }, HOST);
  const item = layout.items.find((row) => row.id === "contacts");
  const px = Hud.itemToPixels(item, HOST);
  assert.strictEqual(px.x % Hud.GRID_PX, 0, "x snaps to the 8 px grid");
  assert.strictEqual(px.y % Hud.GRID_PX, 0, "y snaps to the 8 px grid");
  assert.strictEqual(px.width % Hud.GRID_PX, 0, "width snaps to the 8 px grid");
  assert.strictEqual(px.height % Hud.GRID_PX, 0, "height snaps to the 8 px grid");
  assert.strictEqual(px.x, 96 + 8); // 100 -> 104
  assert.strictEqual(px.y, 128 + 8); // 133 -> 136
}

// ─── move clamps: negative offsets and past-the-edge offsets stay in host ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.moveItem(layout, "contacts", { x: -500, y: -500, width: 300, height: 200 }, HOST);
  let px = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  assert.ok(px.x >= 0 && px.y >= 0, "negative drag clamps to the host origin");

  layout = Hud.moveItem(layout, "contacts", { x: 5000, y: 5000, width: 300, height: 200 }, HOST);
  px = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  assert.ok(px.x + px.width <= HOST.width, "past-right drag clamps inside the host");
  assert.ok(px.y + px.height <= HOST.height, "past-bottom drag clamps inside the host");
  assert.strictEqual(px.x % Hud.GRID_PX, 0);
  assert.strictEqual(px.y % Hud.GRID_PX, 0);
}

// ─── clampBoxPx: snap-then-clamp keeps size on the grid ───

{
  const box = Hud.clampBoxPx({ x: 1890, y: 40, width: 200, height: 200 }, HOST);
  assert.ok(box.x + box.width <= HOST.width, "clamped box never spills past the right edge");
  assert.strictEqual(box.width % Hud.GRID_PX, 0, "clamped width stays on the grid");
  const tiny = Hud.clampBoxPx({ x: 0, y: 0, width: 2, height: 3 }, HOST);
  assert.ok(tiny.width >= Hud.GRID_PX && tiny.height >= Hud.GRID_PX, "boxes never shrink below one grid cell");
}

// ─── resize math: east/south and corner handles, via moveItem ───

{
  let layout = Hud.withDefaults(null, HOST);
  const before = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  layout = Hud.moveItem(layout, "contacts", {
    x: before.x, y: before.y, width: before.width + 64, height: before.height + 32,
  }, HOST);
  const after = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  assert.ok(after.width > before.width, "east handle grows width");
  assert.ok(after.height > before.height, "south handle grows height");
  assert.strictEqual(after.x, before.x, "east/south resize keeps the top-left corner");
  assert.strictEqual(after.y, before.y);
  assert.strictEqual(after.width % Hud.GRID_PX, 0);
  assert.strictEqual(after.height % Hud.GRID_PX, 0);

  // Corner resize: nw moves the origin and grows the box.
  layout = Hud.moveItem(layout, "contacts", {
    x: before.x - 24, y: before.y - 16, width: before.width + 24, height: before.height + 16,
  }, HOST);
  const corner = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  assert.strictEqual(corner.width % Hud.GRID_PX, 0, "corner-resized width stays on the grid");
  assert.strictEqual(corner.height % Hud.GRID_PX, 0, "corner-resized height stays on the grid");
  assert.ok(corner.x >= 0 && corner.y >= 0);
}

// ─── add/remove: palette adds supported types, feed once, contacts repeat ───

{
  let layout = Hud.withDefaults({ items: [] }, HOST);
  assert.strictEqual(layout.items.length, 0);
  layout = Hud.addItem(layout, "contacts", HOST);
  layout = Hud.addItem(layout, "feed", HOST);
  assert.strictEqual(layout.items.length, 2);
  // : contact widgets repeat only when bound to a saved view; a second
  // UNBOUND contacts widget is refused (it would duplicate the main list,
  // review finding 6). The feed never duplicates.
  layout = Hud.addItem(layout, "contacts", HOST, { viewId: "party" });
  layout = Hud.addItem(layout, "feed", HOST);
  assert.strictEqual(layout.items.length, 3, "view-bound contacts repeat, feed never duplicates");
  layout = Hud.addItem(layout, "contacts", HOST);
  assert.strictEqual(layout.items.length, 3, "a second unbound contacts widget is refused");
  layout = Hud.addItem(layout, "bogus-widget", HOST);
  assert.strictEqual(layout.items.length, 3, "unknown types are never added");
  layout = Hud.removeItem(layout, "contacts");
  assert.deepStrictEqual(layout.items.map((row) => row.type), ["feed", "contacts"],
    "remove drops one widget at a time");
  layout = Hud.addItem(layout, "contacts", HOST, { viewId: "watch" });
  assert.strictEqual(layout.items.length, 3, "removed widget can be added back");
}

// ─── layout survives resolution changes: fractions of the host ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.moveItem(layout, "feed", { x: 600, y: 120, width: 400, height: 300 }, HOST);
  const serialized = Hud.serializeLayout(layout);
  const small = Hud.itemToPixels(serialized.items.find((row) => row.id === "feed"), { width: 1280, height: 720 });
  assert.ok(small.x >= 0 && small.x < 1280, "layout maps into a smaller host");
  assert.ok(small.width <= 1280 && small.height <= 720, "sizes scale down with the host");
  assert.strictEqual(small.x % Hud.GRID_PX, 0, "re-projected pixels still snap");
}

// ─── serializer keeps host fractions (ticket 08 persistence keys) ───

{
  const serialized = Hud.serializeLayout(Hud.withDefaults(null, HOST));
  for (const item of serialized.items) {
    assert.ok(item.x >= 0 && item.x <= 1, "x stays a fraction");
    assert.ok(item.y >= 0 && item.y <= 1, "y stays a fraction");
    assert.ok(item.w > 0 && item.w <= 1, "w stays a fraction");
    assert.ok(item.h > 0 && item.h <= 1, "h stays a fraction");
    assert.strictEqual(item.x, Number(item.x.toFixed(4)), "4-decimal coordinates");
  }
}

// ─── renderer wiring: chrome only in editor mode ───

assert.ok(ingameHudJs.includes("grid.hidden = !state.editor"),
  "grid overlay is hidden outside interact mode");
assert.ok(ingameHudJs.includes("configWindow.hidden = !state.editor"),
  "the Overlay Configuration window is hidden outside config mode");
assert.ok(ingameHudJs.includes("? `<button type=\"button\" class=\"ingame-settings\""),
  "chrome renders only in interact mode (settings button leads the chrome)");
assert.ok(ingameHudJs.includes("class=\"ingame-remove\" data-remove="),
  "remove buttons still render in interact mode");
assert.ok(ingameHudJs.includes("function isEditorChrome"),
  "renderer knows which nodes are editor chrome");
assert.ok(ingameHudJs.includes("if (!state.editor) return"),
  "pointer handling bails outside interact mode");
assert.ok(ingameHudJs.includes("if (!state.editor) return;\n  if (state.drag)"),
  "mouse passthrough sync only runs in interact mode");

// ─── pointer capture during drag/resize ───

assert.ok(ingameHudJs.includes("setPointerCapture(event.pointerId)"),
  "drag/resize captures the pointer so the gesture is not lost");
assert.ok(ingameHudJs.includes("pointerId: event.pointerId"),
  "drag tracks the captured pointer id");
assert.ok(ingameHudJs.includes("event.pointerId !== state.drag.pointerId"),
  "moves and ups from other pointers are ignored mid-drag");

// ─── Done control returns to play mode (besides Esc / hotkey) ───

assert.ok(ingameHudHtml.includes("id=\"hud-done\""), "the config window has a Done control");
assert.ok(ingameHudJs.includes("native.setHudEditor(false)"),
  "Done leaves interact mode through the editor channel");

// ─── widget add/remove now lives in the shared panel's Widgets section ───
// (ticket 1084): the old catalog palette buttons are gone; the panel's
// add/remove callbacks drive the same layout functions.

assert.ok(!ingameHudHtml.includes("id=\"hud-catalog\""), "the old catalog aside is gone");
assert.ok(!ingameHudHtml.includes("id=\"add-contacts\""), "the old add-contacts button is gone");
assert.ok(!ingameHudHtml.includes("id=\"add-feed\""), "the old add-feed button is gone");
assert.ok(ingameHudJs.includes("onAddWidget: (type, opts) => addType(type, opts)"),
  "the panel add callback drives addType with options");
assert.ok(ingameHudJs.includes("onRemoveWidget: (type) => removeType(type)"),
  "the panel remove callback drives removeType");
assert.ok(ingameHudJs.includes("function removeType(type)"),
  "removeType mirrors the old palette remove through the layout");
assert.ok(!/id="add-weather"/.test(ingameHudHtml), "no invented widget catalog");

// ─── styles: grid + handles styled, chrome click-through outside config mode ───

assert.ok(css.includes(".ingame-hud-grid"), "grid overlay style exists");
assert.ok(css.includes(".ingame-hud-root[data-mode=\"config\"] .ingame-panel"),
  "config-mode panel rule exists");
assert.ok(css.includes(".ingame-handle[data-handle=\"nw\"]"), "corner handles styled");
assert.ok(css.includes(".ingame-remove"), "remove button styled");

console.log("overlay widget-edit tests passed");
console.log("# done test_overlay_widget_edit.js");