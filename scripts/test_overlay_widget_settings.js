// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.137 ticket 1007: per-widget settings popover (opacity, size).
// In interact mode each widget has a settings button that opens a popover
// with opacity and size sliders. Values preview immediately and persist
// with the layout (settings ride on each item). Normal (play) mode has no
// popover or extra chrome and uses the configured lower opacity; interact
// mode raises opacity for editing without forgetting the saved value.
// No name reader or IRIS changes.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const Hud = require("../src/renderer/hud-layout");

const root = path.join(__dirname, "..");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const ingameHudHtml = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.html"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");

const HOST = { width: 1920, height: 1080 };

// ─── defaults: every widget starts at the configured lower opacity, size 100% ───

{
  const layout = Hud.withDefaults(null, HOST);
  for (const item of layout.items) {
    const s = Hud.widgetSettings(item);
    assert.strictEqual(s.opacity, Hud.DEFAULT_OPACITY, "default opacity is the play-mode value");
    assert.strictEqual(s.sizePct, 100, "default size is 100%");
  }
  assert.strictEqual(Hud.DEFAULT_OPACITY, 0.6,
    "default opacity matches the play-mode factor baseline");
}

// ─── write: per-widget opacity and size are stored on the item ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.setWidgetSettings(layout, "contacts", { opacity: 0.35, sizePct: 130 });
  const item = layout.items.find((row) => row.id === "contacts");
  assert.strictEqual(Hud.widgetSettings(item).opacity, 0.35);
  assert.strictEqual(Hud.widgetSettings(item).sizePct, 130);
  // Other widgets keep their own settings.
  const feed = layout.items.find((row) => row.id === "feed");
  assert.strictEqual(Hud.widgetSettings(feed).opacity, Hud.DEFAULT_OPACITY);
  assert.strictEqual(Hud.widgetSettings(feed).sizePct, 100);
}

// ─── write: partial patches keep the other value; clamping is safe ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.setWidgetSettings(layout, "feed", { opacity: 0.8 });
  assert.strictEqual(Hud.widgetSettings(layout.items.find((r) => r.id === "feed")).opacity, 0.8);
  layout = Hud.setWidgetSettings(layout, "feed", { sizePct: 75 });
  const s = Hud.widgetSettings(layout.items.find((r) => r.id === "feed"));
  assert.strictEqual(s.opacity, 0.8, "size change keeps opacity");
  assert.strictEqual(s.sizePct, 75);

  layout = Hud.setWidgetSettings(layout, "feed", { opacity: 9 });
  assert.strictEqual(Hud.widgetSettings(layout.items.find((r) => r.id === "feed")).opacity, Hud.MAX_OPACITY,
    "opacity clamps to 1");
  layout = Hud.setWidgetSettings(layout, "feed", { opacity: -3 });
  assert.strictEqual(Hud.widgetSettings(layout.items.find((r) => r.id === "feed")).opacity, Hud.MIN_OPACITY,
    "opacity clamps to the minimum");
  layout = Hud.setWidgetSettings(layout, "feed", { sizePct: 10 });
  assert.strictEqual(Hud.widgetSettings(layout.items.find((r) => r.id === "feed")).sizePct, Hud.MIN_SIZE_PCT,
    "size clamps to the minimum");
  layout = Hud.setWidgetSettings(layout, "feed", { sizePct: 900 });
  assert.strictEqual(Hud.widgetSettings(layout.items.find((r) => r.id === "feed")).sizePct, Hud.MAX_SIZE_PCT,
    "size clamps to the maximum");
  layout = Hud.setWidgetSettings(layout, "feed", { opacity: NaN, sizePct: 120 });
  assert.strictEqual(Hud.widgetSettings(layout.items.find((r) => r.id === "feed")).opacity, Hud.MIN_OPACITY,
    "NaN opacity keeps the previous value (the patch is ignored)");
  assert.strictEqual(Hud.widgetSettings(layout.items.find((r) => r.id === "feed")).sizePct, 120);
  layout = Hud.setWidgetSettings(layout, "no-such-widget", { opacity: 0.2 });
  assert.ok(layout.items.length === 2, "unknown widget ids are ignored");
}

// ─── read: settings survive serialize/normalize round-trips ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.setWidgetSettings(layout, "contacts", { opacity: 0.4, sizePct: 150 });
  const serialized = Hud.serializeLayout(layout);
  const restored = Hud.withDefaults(serialized, HOST);
  const item = restored.items.find((row) => row.id === "contacts");
  assert.strictEqual(Hud.widgetSettings(item).opacity, 0.4, "opacity round-trips");
  assert.strictEqual(Hud.widgetSettings(item).sizePct, 150, "size round-trips");
  const again = Hud.serializeLayout(restored);
  const againItem = again.items.find((row) => row.id === "contacts");
  assert.strictEqual(againItem.settings.opacity, 0.4, "re-serialize keeps settings");
  assert.strictEqual(againItem.settings.sizePct, 150);
}

// ─── read: corrupt or missing settings fall back to defaults ───

{
  const layout = Hud.withDefaults({
    items: [{ id: "contacts", type: "contacts", x: 0.1, y: 0.1, w: 0.2, h: 0.3, settings: "nope" }],
  }, HOST);
  const item = layout.items[0];
  assert.strictEqual(Hud.widgetSettings(item).opacity, Hud.DEFAULT_OPACITY);
  assert.strictEqual(Hud.widgetSettings(item).sizePct, 100);
}

// ─── drag/resize keeps the widget's settings ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.setWidgetSettings(layout, "feed", { opacity: 0.3, sizePct: 120 });
  layout = Hud.moveItem(layout, "feed", { x: 200, y: 200, width: 300, height: 250 }, HOST);
  const s = Hud.widgetSettings(layout.items.find((row) => row.id === "feed"));
  assert.strictEqual(s.opacity, 0.3, "moving keeps opacity");
  assert.strictEqual(s.sizePct, 120, "resizing keeps size");
}

// ─── regression: dragging a scaled widget never bakes the display size ───

// Supervisor review of 2c0069f: with sizePct 150 a zero-delta move wrote the
// displayed (scaled) box back through pixelsToItem, so the stored base grew
// by the scale factor and the display scaled it again on every drag.
// A plain move must change only the stored position (by the pointer delta);
// a handle resize must change the stored base box so the displayed box
// follows the pointer; size stays only in settings.sizePct.
// Supervisor review of 49ee14a (second FAIL): the pointer delta is
// cumulative from the gesture start, so it must be applied to the stored
// drag origin (the base box captured at pointerdown), never to the current
// stored position, or a multi-event gesture compounds and the widget runs
// ahead of the pointer. And the base-size cap must be bounds / pct, not
// bounds * pct: the displayed box is base * pct, so the base may reach the
// host divided by pct without the display spilling past the host.

// Simulates one pointer gesture against the real renderer wiring: pointerdown
// stores the base box as the origin, each pointermove recomputes the
// cumulative delta from the gesture start and passes origin + delta to
// moveItem (the exact code path in ingame-hud.js onPointerMove).
function simulateMoveGesture(layout, id, deltas, host) {
  const item = layout.items.find((row) => row.id === id);
  const origin = Hud.itemToPixels(item, host);
  let current = layout;
  for (const [dx, dy] of deltas) {
    current = Hud.moveItem(current, id, {
      x: origin.x + dx,
      y: origin.y + dy,
      width: origin.width,
      height: origin.height,
    }, host);
  }
  return Hud.itemToPixels(current.items.find((row) => row.id === id), host);
}

{
  let layout = Hud.withDefaults(null, HOST);
  // Put the widget mid-host so edge clamping cannot mask the math.
  const base0 = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  layout = Hud.moveItem(layout, "contacts", {
    x: (HOST.width - base0.width) / 2, y: (HOST.height - base0.height) / 2, width: base0.width, height: base0.height,
  }, HOST);
  layout = Hud.setWidgetSettings(layout, "contacts", { sizePct: 150 });
  const stored0 = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  const shown0 = Hud.itemDisplayPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  assert.ok(Math.abs(shown0.width - stored0.width * 1.5) <= Hud.GRID_PX,
    "the displayed width is the stored base scaled by sizePct (grid-snapped)");
  assert.ok(Math.abs(shown0.height - stored0.height * 1.5) <= Hud.GRID_PX,
    "the displayed height is the stored base scaled by sizePct (grid-snapped)");

  // (a1) Zero-delta move: stored base size unchanged, displayed box unchanged.
  let moved = Hud.moveItem(layout, "contacts", { ...stored0 }, HOST);
  let stored = Hud.itemToPixels(moved.items.find((row) => row.id === "contacts"), HOST);
  let shown = Hud.itemDisplayPixels(moved.items.find((row) => row.id === "contacts"), HOST);
  assert.deepStrictEqual(stored, stored0, "a zero-delta move leaves the stored base box untouched");
  assert.deepStrictEqual(shown, shown0, "a zero-delta move leaves the displayed box untouched");

  // (a2) Small move: the displayed box moves by exactly the pointer delta;
  // the stored base keeps its size.
  moved = Hud.moveItem(layout, "contacts", {
    x: stored0.x + 24, y: stored0.y - 16, width: stored0.width, height: stored0.height,
  }, HOST);
  stored = Hud.itemToPixels(moved.items.find((row) => row.id === "contacts"), HOST);
  shown = Hud.itemDisplayPixels(moved.items.find((row) => row.id === "contacts"), HOST);
  assert.strictEqual(stored.width, stored0.width, "a move never changes the stored base width");
  assert.strictEqual(stored.height, stored0.height, "a move never changes the stored base height");
  assert.strictEqual(stored.x, stored0.x + 24, "the stored position follows the pointer delta x");
  assert.strictEqual(stored.y, stored0.y - 16, "the stored position follows the pointer delta y");
  assert.strictEqual(shown.x, shown0.x + 24, "the displayed box moves by exactly the pointer delta x");
  assert.strictEqual(shown.y, shown0.y - 16, "the displayed box moves by exactly the pointer delta y");
  assert.strictEqual(shown.width, shown0.width, "the displayed size is unchanged by a move");
  assert.strictEqual(shown.height, shown0.height, "the displayed size is unchanged by a move");
  assert.strictEqual(Hud.widgetSettings(moved.items.find((row) => row.id === "contacts")).sizePct, 150,
    "size stays only in settings.sizePct after a drag");

  // (a3) Handle resize: the renderer passes the new base box (pointer delta
  // divided by sizePct/100). The stored base grows by that amount and the
  // displayed box grows by the full pointer delta, centered.
  const pct = 1.5;
  const ddx = 30;
  const ddy = 18;
  const resized = Hud.moveItem(moved, "contacts", {
    x: stored.x, y: stored.y,
    width: stored.width + ddx / pct, height: stored.height + ddy / pct,
  }, HOST);
  const rStored = Hud.itemToPixels(resized.items.find((row) => row.id === "contacts"), HOST);
  const rShown = Hud.itemDisplayPixels(resized.items.find((row) => row.id === "contacts"), HOST);
  assert.ok(rStored.width >= stored.width + Math.floor(ddx / pct / Hud.GRID_PX) * Hud.GRID_PX,
    "the stored base width grows by the unscaled pointer delta");
  assert.ok(rStored.width <= stored.width + Math.ceil(ddx / pct / Hud.GRID_PX) * Hud.GRID_PX + Hud.GRID_PX,
    "the stored base width stays within one grid step of the unscaled delta");
  assert.ok(rShown.width - shown.width >= ddx - Hud.GRID_PX,
    "the displayed width grows by about the full pointer delta");
  assert.ok(rShown.width - shown.width <= ddx + Hud.GRID_PX,
    "the displayed width does not overshoot the pointer delta by more than a grid step");
  assert.strictEqual(Hud.widgetSettings(resized.items.find((row) => row.id === "contacts")).sizePct, 150,
    "a resize never rewrites sizePct");

  // (a4) The old failure mode is gone: storing a displayed-size box through
  // moveItem can no longer happen, because moveItem only accepts an
  // already-unscaled base box; re-displaying stays one scale factor.
  const again = Hud.itemDisplayPixels(resized.items.find((row) => row.id === "contacts"), HOST);
  assert.ok(again.width <= HOST.width && again.height <= HOST.height,
    "re-displaying after a resize stays inside the host (no double scaling)");
}

// ─── regression: a multi-event gesture applies the cumulative delta once ───

// Supervisor review of 49ee14a: onPointerMove computes dx/dy from the drag
// start (cumulative), but the {dx, dy} path added that delta to the current
// stored position, which the previous pointermove already moved. At 150%
// with three pointermove calls (cumulative deltas 16, 32, 48) the base x ran
// to 496 instead of 448. The delta must be applied to the stored drag
// origin, so the final position moves by exactly the last cumulative delta.

{
  let layout = Hud.withDefaults(null, HOST);
  const base0 = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  // Base x = 400, mid-host, so no edge clamp can mask the compounding.
  layout = Hud.moveItem(layout, "contacts", {
    x: 400, y: (HOST.height - base0.height) / 2, width: base0.width, height: base0.height,
  }, HOST);
  layout = Hud.setWidgetSettings(layout, "contacts", { sizePct: 150 });
  const stored0 = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  assert.strictEqual(stored0.x, 400, "the gesture starts at base x = 400");

  // Three pointermove events in one gesture, cumulative deltas 16, 32, 48.
  const after = simulateMoveGesture(layout, "contacts", [[16, 0], [32, 0], [48, 0]], HOST);
  assert.strictEqual(after.x, stored0.x + 48,
    "a multi-event gesture moves the base by exactly the last cumulative delta (no compounding)");
  assert.strictEqual(after.width, stored0.width, "the gesture never changes the stored base width");
  assert.strictEqual(after.height, stored0.height, "the gesture never changes the stored base height");
  const shown = Hud.itemDisplayPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  const shownAfter = Hud.itemDisplayPixels(
    Hud.moveItem(layout, "contacts", { x: after.x, y: after.y, width: after.width, height: after.height }, HOST)
      .items.find((row) => row.id === "contacts"), HOST);
  assert.strictEqual(shownAfter.x - shown.x, 48, "the displayed box moves by exactly the cumulative delta");
}

// ─── regression: the base-size cap is bounds / pct, not bounds * pct ───

// Supervisor review of 49ee14a: moveItem capped the base at bounds * pct.
// The displayed box is base * pct, so to keep it inside the host the cap
// must be bounds / pct. At 50% the old cap made a widget never wider than a
// quarter of the host; at 150% it allowed a base of 2880 wide on a 1920
// host, which only the display clamp hid.

{
  // (b1) At sizePct 50 a resize can reach a displayed width equal to the
  // host width (the base may be up to twice the host).
  let layout = Hud.withDefaults(null, HOST);
  const base0 = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  layout = Hud.moveItem(layout, "contacts", {
    x: 0, y: (HOST.height - base0.height) / 2, width: base0.width, height: base0.height,
  }, HOST);
  layout = Hud.setWidgetSettings(layout, "contacts", { sizePct: Hud.MIN_SIZE_PCT });
  const wide = Hud.moveItem(layout, "contacts", {
    x: 0, y: 0, width: HOST.width * 2, height: HOST.height * 2,
  }, HOST);
  const wStored = Hud.itemToPixels(wide.items.find((row) => row.id === "contacts"), HOST);
  const wShown = Hud.itemDisplayPixels(wide.items.find((row) => row.id === "contacts"), HOST);
  assert.ok(wStored.width >= Math.floor(HOST.width * 2 / Hud.GRID_PX) * Hud.GRID_PX - Hud.GRID_PX,
    "at 50% the base can grow to about twice the host width");
  assert.ok(wStored.width <= HOST.width * 2 + Hud.GRID_PX,
    "at 50% the base never exceeds twice the host width (display stays inside)");
  assert.strictEqual(wShown.width, HOST.width,
    "at 50% a resize reaches a displayed width equal to the host width");
  assert.ok(wShown.x >= 0 && wShown.x + wShown.width <= HOST.width,
    "the displayed box stays inside the host at full width");

  // (b2) At sizePct 150 the stored base never exceeds host / 1.5.
  let big = Hud.withDefaults(null, HOST);
  const bigBase = Hud.itemToPixels(big.items.find((row) => row.id === "feed"), HOST);
  big = Hud.moveItem(big, "feed", {
    x: 0, y: (HOST.height - bigBase.height) / 2, width: bigBase.width, height: bigBase.height,
  }, HOST);
  big = Hud.setWidgetSettings(big, "feed", { sizePct: 150 });
  const capped = Hud.moveItem(big, "feed", {
    x: 0, y: 0, width: HOST.width * 2, height: HOST.height * 2,
  }, HOST);
  const cStored = Hud.itemToPixels(capped.items.find((row) => row.id === "feed"), HOST);
  const cShown = Hud.itemDisplayPixels(capped.items.find((row) => row.id === "feed"), HOST);
  assert.ok(cStored.width <= Math.floor(HOST.width / 1.5 / Hud.GRID_PX) * Hud.GRID_PX,
    "at 150% the stored base width never exceeds host / 1.5");
  assert.ok(cStored.height <= Math.floor(HOST.height / 1.5 / Hud.GRID_PX) * Hud.GRID_PX,
    "at 150% the stored base height never exceeds host / 1.5");
  assert.ok(cShown.width <= HOST.width && cShown.height <= HOST.height,
    "the displayed box stays inside the host at 150%");
}

// ─── opacity model: play shows the saved value; config raises it 20%, saved kept ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.setWidgetSettings(layout, "contacts", { opacity: 0.6 });
  const item = layout.items.find((row) => row.id === "contacts");
  assert.strictEqual(Hud.itemOpacity(item, "play"), 0.6,
    "play mode uses the configured opacity");
  assert.strictEqual(Hud.itemOpacity(item, "config"), 0.72,
    "config mode raises a 0.6 widget by 20% relative (0.72)");
  assert.strictEqual(Hud.itemOpacity(item, "interact"), 0.72,
    "the old interact mode string raises the same amount");
  assert.strictEqual(Hud.widgetSettings(item).opacity, 0.6,
    "the config raise does not forget the saved value");
  // A widget saved at 0.9 caps at 1.0 in config mode and is untouched in play.
  layout = Hud.setWidgetSettings(layout, "feed", { opacity: 0.9 });
  const high = layout.items.find((row) => row.id === "feed");
  assert.strictEqual(Hud.itemOpacity(high, "play"), 0.9,
    "play mode never lowers a saved 0.9");
  assert.strictEqual(Hud.itemOpacity(high, "config"), 1,
    "saved 0.9 x 1.2 caps at the maximum opacity");
  assert.strictEqual(Hud.widgetSettings(high).opacity, 0.9,
    "the capped raise does not overwrite the saved value");
  // A widget saved at full opacity stays at full opacity in both modes.
  layout = Hud.setWidgetSettings(layout, "feed", { opacity: 1 });
  const full = layout.items.find((row) => row.id === "feed");
  assert.strictEqual(Hud.itemOpacity(full, "config"), 1, "full opacity is not clipped past 1");
}

// ─── size model: display box scales around the center, stays on the grid ───

{
  let layout = Hud.withDefaults(null, HOST);
  // Put the widget mid-host first so center-keeping is not clamped by an edge.
  const base0 = Hud.itemToPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  layout = Hud.moveItem(layout, "contacts", {
    x: (HOST.width - base0.width) / 2, y: (HOST.height - base0.height) / 2, width: base0.width, height: base0.height,
  }, HOST);
  const item = layout.items.find((row) => row.id === "contacts");
  const base = Hud.itemToPixels(item, HOST);
  const plain = Hud.itemDisplayPixels(item, HOST);
  assert.deepStrictEqual(plain, base, "100% size draws the placed box");

  layout = Hud.setWidgetSettings(layout, "contacts", { sizePct: 150 });
  const big = Hud.itemDisplayPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  assert.ok(big.width > base.width, "150% widens the drawn box");
  assert.ok(big.height > base.height, "150% heightens the drawn box");
  assert.strictEqual(big.width % Hud.GRID_PX, 0, "scaled width stays on the grid");
  assert.strictEqual(big.height % Hud.GRID_PX, 0, "scaled height stays on the grid");
  const cx = base.x + base.width / 2;
  const cy = base.y + base.height / 2;
  assert.ok(Math.abs((big.x + big.width / 2) - cx) <= Hud.GRID_PX, "scaling keeps the center x");
  assert.ok(Math.abs((big.y + big.height / 2) - cy) <= Hud.GRID_PX, "scaling keeps the center y");

  layout = Hud.setWidgetSettings(layout, "contacts", { sizePct: 50 });
  const small = Hud.itemDisplayPixels(layout.items.find((row) => row.id === "contacts"), HOST);
  assert.ok(small.width < base.width, "50% narrows the drawn box");
  assert.ok(small.x >= 0 && small.y >= 0, "scaled box stays inside the host");
  assert.ok(small.x + small.width <= HOST.width && small.y + small.height <= HOST.height);

  // Extreme scales clamp inside the host without spilling.
  layout = Hud.setWidgetSettings(layout, "feed", { sizePct: Hud.MAX_SIZE_PCT });
  const edge = Hud.itemDisplayPixels(layout.items.find((row) => row.id === "feed"), HOST);
  assert.ok(edge.x >= 0 && edge.y >= 0, "max-size box stays inside the host");
  assert.ok(edge.x + edge.width <= HOST.width && edge.y + edge.height <= HOST.height,
    "max-size box never spills past the host edge");
}

// ─── serializer keeps the 4-decimal fraction contract with settings ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.setWidgetSettings(layout, "contacts", { opacity: 0.45, sizePct: 110 });
  const serialized = Hud.serializeLayout(layout);
  for (const item of serialized.items) {
    assert.ok(item.x >= 0 && item.x <= 1 && item.y >= 0 && item.y <= 1);
    assert.ok(item.w > 0 && item.w <= 1 && item.h > 0 && item.h <= 1);
    assert.ok(item.settings, "serialized item carries settings");
    assert.strictEqual(item.settings.opacity, Number(item.settings.opacity.toFixed(2)),
      "opacity stays a short decimal");
    assert.strictEqual(item.settings.sizePct, Math.round(item.settings.sizePct),
      "size stays a whole percent");
  }
}

// ─── popover markup exists only as interact-mode UI ───

assert.ok(ingameHudJs.includes("data-settings="),
  "widgets render a settings control");
assert.ok(ingameHudJs.includes("? `<button type=\"button\" class=\"ingame-settings\""),
  "settings button renders only in interact mode");
assert.ok(ingameHudJs.includes("${state.editor ? widgetPopover(item) : \"\"}"),
  "popover renders only in interact mode");
assert.ok(ingameHudJs.includes("if (!state.editor) state.popover = null"),
  "leaving interact mode closes any open popover");
assert.ok(ingameHudJs.includes("function onWidgetSetting"),
  "renderer handles popover input");
assert.ok(ingameHudJs.includes("state.layout = Hud.setWidgetSettings(state.layout, id, { [key]: value })"),
  "slider input writes through the layout model");
assert.ok(ingameHudJs.includes("Hud.itemOpacity(item, state.editor ? \"interact\" : \"play\")"),
  "panel opacity comes from the per-widget model");
assert.ok(ingameHudJs.includes("Hud.itemDisplayPixels(item, host)"),
  "panel geometry comes from the per-widget size model");

// ─── slider drag stays alive: input patches in place, never re-renders ───

{
  const start = ingameHudJs.indexOf("function onWidgetSetting");
  const end = ingameHudJs.indexOf("\nfunction ", start + 10);
  const block = ingameHudJs.slice(start, end === -1 ? undefined : end);
  assert.ok(!block.includes("render()"),
    "a slider input never re-renders (that would destroy the range input mid-drag)");
  assert.ok(!block.includes("stage.innerHTML"),
    "a slider input never rewrites stage.innerHTML while the slider is dragged");
  assert.ok(block.includes("panel.style.left") && block.includes("panel.style.width"),
    "the panel geometry is patched in place on input");
  assert.ok(block.includes("panel.style.opacity"),
    "the panel opacity is patched in place on input");
  assert.ok(block.includes("out.textContent"),
    "the slider output label is updated in place");
}

// ─── drag/resize uses the stored base box, not the displayed (scaled) box ───

assert.ok(ingameHudJs.includes("origin: Hud.itemToPixels(item, hostBox())"),
  "the drag origin is the stored base box (100% size), not the displayed box");
assert.ok(!ingameHudJs.includes("origin: Hud.itemDisplayPixels"),
  "the drag origin is never the size-scaled displayed box");
assert.ok(ingameHudJs.includes("const o = d.origin;"),
  "the move path applies the cumulative delta to the stored drag origin");
assert.ok(ingameHudJs.includes("x: o.x + dx,"),
  "a plain move passes origin + cumulative delta (never the current position, which would compound)");
assert.ok(ingameHudJs.includes("const pct = Hud.widgetSizePct(item) / 100"),
  "a handle resize undoes the size scale on the pointer delta");
assert.ok(ingameHudJs.includes("next.width = o.width + dx / pct"),
  "the resize divides the displayed delta by sizePct/100 so the base follows the pointer");

// ─── renderer wiring: values preview immediately and save with the layout ───

{
  const start = ingameHudJs.indexOf("function onWidgetSetting");
  const end = ingameHudJs.indexOf("\nfunction ", start + 10);
  const block = ingameHudJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("persistLayout()"),
    "changing a setting persists the layout right away");
  assert.ok(block.includes("panel.style.left"),
    "changing a setting previews immediately by patching the panel in place");
  assert.ok(block.includes("if (!state.editor) return"),
    "popover input is ignored outside interact mode");
}

// ─── popover controls never start a drag ───

assert.ok(ingameHudJs.includes("event.target.closest(\".ingame-popover\")"),
  "pointer-down inside the popover does not drag the panel");
assert.ok(ingameHudJs.includes(".ingame-popover, button"),
  "popover counts as editor chrome for mouse passthrough");

// ─── config-window copy points at the per-widget settings ───
// (ticket 1084 replaced the old catalog hint with the shared panel.)

assert.ok(ingameHudHtml.includes("Overlay Configuration"),
  "the config window header names the window");
assert.ok(ingameHudHtml.includes("id=\"hud-done\""),
  "the config window keeps a Done control");

// ─── styles: popover, settings button, and mode fallbacks ───

assert.ok(css.includes(".ingame-settings"), "settings button styled");
assert.ok(css.includes(".ingame-popover"), "popover styled");
assert.ok(css.includes(".ingame-popover-row"), "popover slider rows styled");
assert.ok(css.includes(".ingame-hud-root[data-mode=\"play\"] .ingame-panel"),
  "play-mode widget opacity fallback exists");
assert.ok(css.includes(".ingame-hud-root[data-mode=\"config\"] .ingame-panel"),
  "config-mode widget opacity fallback exists");

// ─── regression: a slider input never replaces the slider element ───

// Supervisor review of 2c0069f: onWidgetSetting called render(), which
// rewrote the stage markup and destroyed the range input being dragged, so
// the drag stopped after the first step. The handler is now run against a
// stub DOM below: no re-render may happen and the slider element must
// survive an input event untouched.

{
  const vm = require("vm");
  const start = ingameHudJs.indexOf("function onWidgetSetting");
  const end = ingameHudJs.indexOf("\nfunction ", start + 10);
  const source = ingameHudJs.slice(start, end === -1 ? undefined : end);

  let renderCalls = 0;
  const panelStyle = { setProperty: () => {} };
  const slider = { value: "0.8", getAttribute: (name) => (name === "data-setting" ? "opacity" : "contacts") };
  const out = { textContent: "" };
  const panel = { style: panelStyle };
  const stageStub = {
    querySelector: (sel) => {
      if (sel.indexOf(".ingame-panel") === 0) return panel;
      if (sel.indexOf("[data-setting-out") === 0) return out;
      return null;
    },
  };
  const sandbox = {
    state: {
      editor: true,
      layout: Hud.setWidgetSettings(Hud.withDefaults(null, HOST), "contacts", { opacity: 0.6, sizePct: 100 }),
    },
    stage: stageStub,
    document: { querySelector: () => null },
    Hud,
    hostBox: () => HOST,
    persistCalls: 0,
    persistLayout: () => { sandbox.persistCalls += 1; },
    render: () => { renderCalls += 1; },
    __slider: slider,
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(source + "\nonWidgetSetting({ target: { closest: () => __slider } });", sandbox, {
    filename: "ingame-hud-onWidgetSetting-test",
  });

  assert.strictEqual(renderCalls, 0,
    "an input event never re-renders (the slider element would be destroyed)");
  assert.strictEqual(sandbox.persistCalls, 1, "the change still persists with the layout");
  const saved = Hud.widgetSettings(sandbox.state.layout.items.find((row) => row.id === "contacts"));
  assert.strictEqual(saved.opacity, 0.8, "the slider value is written through to the layout");
  assert.strictEqual(out.textContent, "80%", "the output label updates in place");
  assert.ok(panelStyle.opacity, "the panel opacity is patched in place");
  assert.ok(panelStyle.width && panelStyle.height, "the panel geometry is patched in place");
  // The dragged slider element is untouched: nothing replaced it.
  assert.strictEqual(slider.value, "0.8", "the dragged slider element survives the input event");
}

console.log("overlay widget-settings tests passed");
console.log("# done test_overlay_widget_settings.js");
