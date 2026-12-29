// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.

"use strict";

// 0.1.140 ticket 1404 (DEV-NEXT-WGT-1): the per-widget Size slider scales
// the widget's TEXT and ITEMS, and edge/corner resize becomes discoverable.
// One CSS variable (--widget-scale = sizePct/100) is set inline by
// ingame-hud.js on both play-mode containers (.flight-main / .flight-feed)
// and the Config-mode .ingame-panel; the widget text rules in
// flight-views.css and styles.css multiply their base sizes with it.
// Chrome (settings/remove buttons, the settings popover, resize handles)
// keeps fixed sizes. Edge handles grow to 8 px, corners to 14 px.
// Synthetic fixtures only. No name reader or IRIS changes.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Hud = require("../src/renderer/hud-layout");

const root = path.join(__dirname, "..");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");
const flightCss = fs.readFileSync(path.join(root, "src/renderer/flight-views.css"), "utf8");

const HOST = { width: 1920, height: 1080 };

// ─── the slider is labeled as the text/item size control ───

assert.ok(ingameHudJs.includes("Text and item size"),
  "the Size slider is labeled Text and item size");
assert.ok(ingameHudJs.includes("data-setting=\"sizePct\""),
  "the slider still writes the sizePct setting");
assert.ok(ingameHudJs.includes("Drag an edge or corner to resize this window"),
  "the popover carries the short resize hint");

// ─── renderer: both widget roots carry --widget-scale = sizePct/100 ───

assert.ok(ingameHudJs.includes("const scale = Hud.widgetSizePct(item) / 100;"),
  "the play-mode container and the config panel derive scale from widgetSizePct");
assert.ok(ingameHudJs.includes("--widget-scale:${scale}"),
  "both widget roots set --widget-scale inline");
assert.ok(!ingameHudJs.includes("font-size:${font}px"),
  "the play container no longer bakes a computed px font into the inline style");
assert.ok(ingameHudJs.includes("panel.style.setProperty(\"--widget-scale\""),
  "the slider input patches --widget-scale in place (no re-render mid-drag)");

// ─── behavior: a real render() at sizePct 150 scales both modes ───

function runRender(editor) {
  const start = ingameHudJs.indexOf("function render()");
  const end = ingameHudJs.indexOf("\nfunction paintNames", start);
  assert.ok(start !== -1 && end !== -1, "render() block found");
  const source = ingameHudJs.slice(start, end);
  const layout = Hud.setWidgetSettings(Hud.withDefaults(null, HOST), "contacts", { sizePct: 150 });
  const layout2 = Hud.setWidgetSettings(layout, "feed", { sizePct: 120 });
  let html = "";
  const stage = {
    innerHTML: "",
    querySelector: () => null,
    appendChild: () => {},
    querySelectorAll: () => [],
  };
  Object.defineProperty(stage, "innerHTML", {
    get: () => html,
    set: (v) => { html = v; },
  });
  const sandbox = {
    state: {
      editor,
      layout: layout2,
      settings: { hudEnabled: true, hudFeedTtlMs: 60000 },
      contacts: [],
      feed: [],
      attached: true,
      popover: null,
      overlayConfig: null,
      seenAt: null,
    },
    stage,
    Hud,
    window: {},
    console,
    escapeHtml: (s) => String(s).replace(/[&<>"']/g, (c) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]
    )),
    hostBox: () => HOST,
    itemInner: () => "<p>synthetic body</p>",
    widgetPopover: () => "",
    paintNames: () => {},
    paintSamples: () => {},
    paintWarnings: () => {},
    __getHtml: () => html,
  };
  vm.createContext(sandbox);
  vm.runInContext(source + "\nrender();", sandbox, { filename: "ingame-hud-render-test" });
  return sandbox.__getHtml();
}

{
  const play = runRender(false);
  assert.ok(play.includes("--widget-scale:1.5"),
    "the play-mode contacts container carries scale 1.5 at sizePct 150");
  assert.ok(play.includes("--widget-scale:1.2"),
    "the play-mode feed container carries scale 1.2 at sizePct 120");
}
{
  const config = runRender(true);
  assert.ok(config.includes("--widget-scale:1.5"),
    "the config-mode contacts panel carries scale 1.5 at sizePct 150");
  assert.ok(config.includes("--widget-scale:1.2"),
    "the config-mode feed panel carries scale 1.2 at sizePct 120");
}
{
  // 100% keeps the base look: scale exactly 1, no baked font-size.
  const start = ingameHudJs.indexOf("function render()");
  const end = ingameHudJs.indexOf("\nfunction paintNames", start);
  const source = ingameHudJs.slice(start, end);
  const layout = Hud.withDefaults(null, HOST);
  let html = "";
  const stage = {
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  Object.defineProperty(stage, "innerHTML", {
    get: () => html,
    set: (v) => { html = v; },
  });
  const sandbox = {
    state: {
      editor: false,
      layout,
      settings: { hudEnabled: true, hudFeedTtlMs: 60000 },
      contacts: [],
      feed: [],
      attached: true,
      popover: null,
      overlayConfig: null,
      seenAt: null,
    },
    stage,
    Hud,
    window: {},
    console,
    escapeHtml: (s) => String(s),
    hostBox: () => HOST,
    itemInner: () => "",
    widgetPopover: () => "",
    paintNames: () => {},
    paintSamples: () => {},
    paintWarnings: () => {},
    __getHtml: () => html,
  };
  vm.createContext(sandbox);
  vm.runInContext(source + "\nrender();", sandbox, { filename: "ingame-hud-render-100-test" });
  html = sandbox.__getHtml();
  // Contacts is empty in play mode, so only the feed container renders;
  // at 100% its scale is exactly 1 and no fixed px font-size is baked.
  assert.ok(html.includes("--widget-scale:1"),
    "at sizePct 100 the widget scale is exactly 1");
  assert.ok(!html.includes("font-size:"),
    "no widget root bakes a fixed px font-size into its inline style");
}

// ─── flight-views.css: widget text rules scale with the variable ───

assert.ok(flightCss.includes("calc(13px * var(--widget-scale, 1))"),
  "the flight base font scales with --widget-scale");
assert.ok(flightCss.includes("calc(12px * var(--widget-scale, 1))"),
  "the rail header and feed toast copy scale with --widget-scale");
assert.ok(!/font:\s*\n?\s*13px\//.test(flightCss),
  "no fixed 13px base font remains in flight-views.css");
assert.ok(!/font-size:\s*12px;/.test(flightCss),
  "no fixed 12px font-size remains in flight-views.css");

// ─── styles.css: config-mode widget text rules scale; chrome does not ───

assert.ok(css.includes("font-size: calc(11px * var(--widget-scale, 1));"),
  "chip handle text scales");
assert.ok(css.includes("font-size: calc(9px * var(--widget-scale, 1));"),
  "chip meta / toast who / panel head scale");
assert.ok(css.includes("font-size: calc(10px * var(--widget-scale, 1));"),
  "empty-state text scales");
assert.ok(css.includes("padding: calc(3px * var(--widget-scale, 1)) calc(6px * var(--widget-scale, 1));"),
  "chip padding grows with the text");
assert.ok(css.includes("padding: calc(4px * var(--widget-scale, 1)) calc(6px * var(--widget-scale, 1));"),
  "toast padding grows with the text");
assert.ok(css.includes("--widget-scale: 1;"),
  "the panel declares a scale-1 base so 100% is unchanged");
// Chrome stays fixed: popover rows, settings/remove buttons, popover head.
assert.ok(css.includes(".ingame-popover-head {\n  display: flex;\n  align-items: center;\n  gap: 4px;\n  font-size: 10px;"),
  "popover head text stays fixed size (chrome)");
assert.ok(!css.includes(".ingame-popover-row {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  font-size: calc("),
  "popover slider rows stay fixed size (chrome)");

// ─── config-mode markup keeps all 8 handles; hit areas are big enough ───

{
  const start = ingameHudJs.indexOf("function render()");
  const end = ingameHudJs.indexOf("\nfunction paintNames", start);
  const source = ingameHudJs.slice(start, end);
  assert.ok(source.includes("const handles = [\"nw\", \"ne\", \"sw\", \"se\", \"n\", \"s\", \"e\", \"w\"];"),
    "all 8 edge/corner handles are still built");
  assert.ok(source.includes("data-handle=\"${h}\""),
    "each handle renders with its data-handle attribute");
}
{
  const edge = css.match(/\.ingame-handle\[data-handle="n"\], \.ingame-handle\[data-handle="s"\] \{\s*\n\s*left: 14px; right: 14px; height: 8px;/);
  assert.ok(edge, "edge strips are 8 px thick (suggested minimum)");
  const edgeV = css.match(/\.ingame-handle\[data-handle="e"\], \.ingame-handle\[data-handle="w"\] \{\s*\n\s*top: 14px; bottom: 14px; width: 8px;/);
  assert.ok(edgeV, "vertical edge strips are 8 px thick");
  const corner = css.match(/\.ingame-handle\[data-handle="nw"\], \.ingame-handle\[data-handle="ne"\],\n\.ingame-handle\[data-handle="sw"\], \.ingame-handle\[data-handle="se"\] \{\s*\n\s*width: 14px; height: 14px;/);
  assert.ok(corner, "corners are 14 px (suggested minimum)");
  for (const [h, cursor] of [["nw", "nwse-resize"], ["ne", "nesw-resize"], ["sw", "nesw-resize"], ["se", "nwse-resize"], ["n", "ns-resize"], ["s", "ns-resize"], ["e", "ew-resize"], ["w", "ew-resize"]]) {
    assert.ok(css.includes(`cursor: ${cursor};`), `handle ${h} keeps the ${cursor} cursor`);
  }
  assert.ok(css.includes(".ingame-panel:hover .ingame-handle"),
    "handles become visible on panel hover (editor/config mode)");
}

// ─── Remove/settings stay clickable above the corner handles ───
// The 14 px northeast handle (top:0; right:0) covers the Remove button's
// center point, and the settings button sits next to it, so the chrome
// buttons must stack ABOVE the handles or their clicks would start a
// corner resize (regression check for the 0.1.140 hand-in FAIL).

{
  function ruleZIndex(selector, what) {
    const idx = css.indexOf(selector + " {");
    assert.ok(idx !== -1, "found rule: " + selector);
    const close = css.indexOf("}", idx);
    const m = css.slice(idx, close).match(/z-index:\s*(\d+)/);
    assert.ok(m, what + " declares a z-index");
    return parseInt(m[1], 10);
  }
  const handleZ = ruleZIndex(".ingame-handle", "the resize handle");
  const removeZ = ruleZIndex(".ingame-remove", "the Remove button");
  const settingsZ = ruleZIndex(".ingame-settings", "the settings button");
  assert.ok(removeZ > handleZ,
    "the Remove button stacks above the resize handles (ne corner cannot steal its click)");
  assert.ok(settingsZ > handleZ,
    "the settings button stacks above the resize handles");
  assert.ok(css.includes('.ingame-handle[data-handle="ne"] { top: 0; right: 0;'),
    "the northeast handle still sits over the top-right corner");
}

// ─── drag-to-move is untouched: a handle never starts a move ───

assert.ok(ingameHudJs.includes("handle: handle ? handle.getAttribute(\"data-handle\") : \"move\","),
  "pointerdown on a handle records the handle, not move");
assert.ok(ingameHudJs.includes("if (d.handle === \"move\") {"),
  "only the move path moves the widget");

console.log("overlay widget text-scale tests passed");
console.log("# done test_widget_text_scale.js");
