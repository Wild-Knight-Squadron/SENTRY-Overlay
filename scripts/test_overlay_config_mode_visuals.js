// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 ticket 1077 (OPT-138-05): config mode makes the overlay widgets
// 20% more opaque (saved x 1.2, capped at 1), shows the item grid and shows
// a small 'Config mode' badge. Play mode shows neither the grid nor the
// badge and uses the saved opacity. The saved per-widget opacity is never
// overwritten by the raise.
// No name reader or IRIS changes.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Hud = require("../src/renderer/hud-layout");
const WindowPolicy = require("../src/main/window-policy");

const root = path.join(__dirname, "..");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const ingameHudHtml = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.html"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");

const HOST = { width: 1920, height: 1080 };

// ─── itemOpacity: saved 0.6 gives 0.6 in play and 0.72 in config ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.setWidgetSettings(layout, "contacts", { opacity: 0.6 });
  const item = layout.items.find((row) => row.id === "contacts");
  assert.strictEqual(Hud.itemOpacity(item, "play"), 0.6,
    "play mode draws the saved opacity unchanged");
  assert.strictEqual(Hud.itemOpacity(item, "config"), 0.72,
    "config mode draws the saved opacity 20% higher (0.6 x 1.2)");
  assert.strictEqual(Hud.itemOpacity(item, "interact"), 0.72,
    "the old interact mode string is the same raise");
}

// ─── itemOpacity: saved 0.9 gives 0.9 in play and 1.0 in config (capped) ───

{
  let layout = Hud.withDefaults(null, HOST);
  layout = Hud.setWidgetSettings(layout, "feed", { opacity: 0.9 });
  const item = layout.items.find((row) => row.id === "feed");
  assert.strictEqual(Hud.itemOpacity(item, "play"), 0.9,
    "play mode never lowers a saved 0.9");
  assert.strictEqual(Hud.itemOpacity(item, "config"), 1,
    "config mode caps at the maximum opacity (0.9 x 1.2 > 1)");
  assert.strictEqual(Hud.widgetSettings(item).opacity, 0.9,
    "the raise never overwrites the saved opacity");
}

// ─── window-policy: config 0.72, play 0.6, alias agrees ───

assert.strictEqual(WindowPolicy.overlayConfigModeOpacity("config"), 0.72,
  "policy: config mode is the saved default raised 20% relative");
assert.strictEqual(WindowPolicy.overlayConfigModeOpacity("play"), 0.6,
  "policy: play mode keeps the configured lower opacity");
assert.strictEqual(WindowPolicy.overlayWidgetOpacity("interact"), 0.72,
  "policy: the old interact alias raises the same amount");
assert.ok(Hud.EDIT_OPACITY_FACTOR === 1.2,
  "the layout model uses a 1.2 relative raise factor");

// ─── markup: the badge exists, hidden by default, chrome-tagged ───

assert.ok(ingameHudHtml.includes("id=\"hud-mode-badge\""),
  "the mode badge element exists in the markup");
assert.ok(ingameHudHtml.includes(">Config mode</div>"),
  "the badge reads Config mode");
assert.ok(/id="hud-mode-badge"[^>]*data-overlay-chrome/.test(ingameHudHtml),
  "the badge carries the overlay-chrome attribute");
assert.ok(/id="hud-mode-badge"[^>]*hidden/.test(ingameHudHtml),
  "the badge starts hidden (play mode is the default)");

// ─── badge + grid wiring: shown only in config mode ───

assert.ok(ingameHudJs.includes("const modeBadge = document.getElementById(\"hud-mode-badge\")"),
  "the renderer looks up the badge element");
assert.ok(ingameHudJs.includes("modeBadge.hidden = !state.editor"),
  "the badge follows the config-mode state");
assert.ok(ingameHudJs.includes("grid.hidden = !state.editor"),
  "the grid follows the config-mode state");

// ─── behavior: applyMode over a DOM stub, play then config then play ───

{
  const gridStub = { hidden: false };
  const badgeStub = { hidden: false };
  const configWindowStub = { hidden: false };
  const statusStub = { textContent: "" };
  const body = { dataset: {}, classList: { toggled: null, toggle(name, on) { this.toggled = [name, on]; } } };
  const start = ingameHudJs.indexOf("function applyMode");
  const end = ingameHudJs.indexOf("\nfunction ", start + 10);
  const source = ingameHudJs.slice(start, end === -1 ? undefined : end);
  const sandbox = {
    state: { editor: false, popover: null, attached: false, layout: { items: [] } },
    document: {
      body,
      getElementById: (id) => {
        if (id === "hud-done") return { disabled: false };
        return null;
      },
    },
    grid: gridStub,
    modeBadge: badgeStub,
    configWindow: configWindowStub,
    statusEl: statusStub,
    hostBox: () => HOST,
    paintConfigWindow: () => {},
    ensureConfigWindow: () => {},
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: "ingame-hud-applyMode-test" });

  // Play mode first: grid, badge and the config window hidden, data-mode play.
  vm.runInContext("state.editor = false; applyMode();", sandbox);
  assert.strictEqual(body.dataset.mode, "play", "play mode sets data-mode play");
  assert.strictEqual(gridStub.hidden, true, "play mode hides the grid");
  assert.strictEqual(badgeStub.hidden, true, "play mode hides the Config mode badge");
  assert.strictEqual(configWindowStub.hidden, true, "play mode hides the config window");

  // Config mode: everything shown, badge visible.
  vm.runInContext("state.editor = true; applyMode();", sandbox);
  assert.strictEqual(body.dataset.mode, "config", "config mode sets data-mode config");
  assert.strictEqual(gridStub.hidden, false, "config mode shows the grid");
  assert.strictEqual(badgeStub.hidden, false, "config mode shows the Config mode badge");
  assert.strictEqual(configWindowStub.hidden, false, "config mode shows the config window");

  // Leaving config mode removes all three again.
  vm.runInContext("state.editor = false; applyMode();", sandbox);
  assert.strictEqual(gridStub.hidden, true, "leaving config mode hides the grid again");
  assert.strictEqual(badgeStub.hidden, true, "leaving config mode hides the badge again");
}

// ─── styles: badge styled in the grid cyan, panel fallback 0.72 ───

assert.ok(css.includes(".ingame-hud-mode-badge"), "badge style rule exists");
assert.ok(css.includes("color: #00b4d8"), "badge text is the grid cyan");
assert.ok(css.includes("opacity: 0.72"),
  "the config-mode panel fallback is the 20%-raised value");
assert.ok(!/data-mode="config"\] \.ingame-panel,\n\.ingame-hud-root\[data-mode="editor"\] \.ingame-panel \{\n  opacity: 0\.92/.test(css),
  "the old fixed 0.92 config fallback is gone");

console.log("overlay config-mode visuals tests passed");
console.log("# done test_overlay_config_mode_visuals.js");
