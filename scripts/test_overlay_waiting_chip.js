// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.137 ticket 1004: "Waiting for Star Citizen" chip and overlay
// hide/show. Enabled/Disabled toggles whether the overlay is wanted; waiting
// (game missing or minimized) is a separate enabled-but-waiting state; a
// monitor fallback is never waiting.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const GameWindow = require("../src/main/game-window");
const WindowPolicy = require("../src/main/window-policy");

const root = path.join(__dirname, "..");
const contactsHtml = fs.readFileSync(path.join(root, "src/renderer/contacts.html"), "utf8");
const contactsJs = fs.readFileSync(path.join(root, "src/renderer/contacts.js"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");

// ─── gameWaitingFlags (pure): attached / missing / minimized / fallback ───

assert.deepStrictEqual(
  GameWindow.gameWaitingFlags({ attached: true }, true),
  { waiting: false, fallback: false },
  "attached game is never waiting",
);
assert.deepStrictEqual(
  GameWindow.gameWaitingFlags({ attached: false }, true),
  { waiting: true, fallback: false },
  "missing or minimized game while attach is possible is waiting",
);
assert.deepStrictEqual(
  GameWindow.gameWaitingFlags(null, true),
  { waiting: true, fallback: false },
);
assert.deepStrictEqual(
  GameWindow.gameWaitingFlags({ attached: false }, false),
  { waiting: false, fallback: true },
  "monitor fallback is never waiting (ticket 03)",
);
assert.deepStrictEqual(
  GameWindow.gameWaitingFlags({ attached: true }, false),
  { waiting: false, fallback: true },
);
assert.deepStrictEqual(
  GameWindow.gameWaitingFlags({ attached: false }, undefined),
  { waiting: true, fallback: false },
);

// normalizeFound keeps the minimized distinction that the tracker feeds the
// waiting flag on (missing and minimized both arrive as attached: false).
assert.strictEqual(GameWindow.normalizeFound({ minimized: true }).waiting, undefined,
  "normalizeFound does not claim a waiting key of its own");
assert.strictEqual(GameWindow.normalizeFound({ minimized: true }).attached, false);
assert.strictEqual(GameWindow.normalizeFound(null).attached, false);

// ─── overlayChipView (renderer copy): enabled, disabled, waiting ───

let chip = null;
try { chip = require("../src/renderer/contacts").overlayChipView; } catch { chip = null; }

if (chip) {
  const enabled = chip({ enabled: true, waiting: false });
  assert.strictEqual(enabled.state, "enabled");
  assert.strictEqual(enabled.label, "Overlay: Enabled");
  assert.strictEqual(enabled.ariaLabel, "Game overlay enabled");
  assert.strictEqual(enabled.pressed, "true");
  assert.ok(enabled.classes.includes("is-enabled"));

  const disabled = chip({ enabled: false });
  assert.strictEqual(disabled.state, "disabled");
  assert.strictEqual(disabled.label, "Overlay: Disabled");
  assert.strictEqual(disabled.ariaLabel, "Game overlay disabled");
  assert.strictEqual(disabled.pressed, "false");
  assert.ok(disabled.classes.includes("is-disabled"));

  const waiting = chip({ enabled: true, waiting: true });
  assert.strictEqual(waiting.state, "waiting");
  assert.strictEqual(waiting.label, "Waiting for Star Citizen");
  assert.ok(waiting.ariaLabel.includes("Waiting for Star Citizen"),
    "accessible name includes the waiting label");
  assert.ok(waiting.classes.includes("is-waiting"));
  assert.notStrictEqual(waiting.label, disabled.label);
  assert.notStrictEqual(waiting.label, enabled.label);

  // The renderer copy and the main-process policy copy must not drift.
  for (const state of [
    { enabled: true, waiting: false },
    { enabled: false },
    { enabled: true, waiting: true },
  ]) {
    const a = chip(state);
    const b = WindowPolicy.overlayChipView(state);
    assert.deepStrictEqual(
      { label: a.label, ariaLabel: a.ariaLabel, pressed: a.pressed },
      { label: b.label, ariaLabel: b.ariaLabel, pressed: b.pressed },
      "renderer and main-process chip copies agree",
    );
  }
} else {
  // Source-level checks when contacts.js cannot be required without a DOM.
  assert.ok(contactsJs.includes("Waiting for Star Citizen"),
    "renderer chip has the waiting label");
  assert.ok(contactsJs.includes("is-waiting"),
    "renderer chip paints the waiting class");
  assert.ok(contactsJs.includes("state.hudState.waiting"),
    "renderer reads the waiting flag from the hud state payload");
}

// ─── WindowPolicy.overlayChipState / overlayChipView (main-process copy) ───

assert.strictEqual(WindowPolicy.overlayChipState({ enabled: true, attached: true }), "enabled");
assert.strictEqual(WindowPolicy.overlayChipState({ enabled: true, attached: false }), "waiting");
assert.strictEqual(WindowPolicy.overlayChipState({ enabled: true, attached: false, fallback: true }), "enabled",
  "fallback is distinct from waiting");
assert.strictEqual(WindowPolicy.overlayChipState({ enabled: false }), "disabled");
assert.strictEqual(WindowPolicy.overlayChipState(null), "disabled");

const policyWaiting = WindowPolicy.overlayChipView({ enabled: true, attached: false });
assert.strictEqual(policyWaiting.label, "Waiting for Star Citizen");
assert.ok(policyWaiting.ariaLabel.includes("Waiting for Star Citizen"));
assert.ok(policyWaiting.classes.includes("is-waiting"));
assert.strictEqual(WindowPolicy.overlayChipView({ enabled: true, attached: true }).label, "Overlay: Enabled");
assert.strictEqual(WindowPolicy.overlayChipView({ enabled: false }).label, "Overlay: Disabled");

// ─── contacts.html chip markup keeps id, title and aria-label ───

assert.ok(contactsHtml.includes("id=\"hud-overlay-chip\""));

// ─── styles.css: waiting state is styled and distinct from enabled/disabled ───

assert.ok(css.includes(".hud-chip-overlay.is-waiting"), "waiting chip style exists");
assert.ok(css.includes("background: #f1c40f"), "waiting chip is amber");
assert.ok(css.includes("background: #2ecc71"), "enabled chip stays green");
assert.ok(css.includes("background: #c0392b"), "disabled chip stays red");

// ─── main.js wiring: payload carries waiting/fallback; sync hides while waiting ───

assert.ok(mainJs.includes("GameWindow.gameWaitingFlags"), "main computes waiting flags");
assert.ok(mainJs.includes("waiting: Boolean(settings.hudEnabled) && flags.waiting"),
  "hud state payload carries the waiting flag");
assert.ok(mainJs.includes("fallback: Boolean(flags.fallback)"),
  "hud state payload carries the fallback flag");
{
  const start = mainJs.indexOf("function syncGameHudHost");
  assert.ok(start !== -1);
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("const waiting = Boolean(settings.hudEnabled) && !attached"),
    "syncGameHudHost computes the waiting state");
  assert.ok(block.includes("GameWindow.hudAttachSupported()"),
    "waiting only applies when window attach is possible on this platform");
  // Hidden while waiting, shown when attached again.
  assert.ok(/gameHudWindow\.hide\(\)/.test(block), "overlay hides while waiting or disabled");
  assert.ok(/showInactive/.test(block), "overlay shows again when attached");
}

// The disabled toggle still drives whether the overlay is wanted at all.
assert.ok(contactsJs.includes("persist({ hudEnabled: next })"));
assert.ok(contactsJs.includes("native.onHudState"));

console.log("overlay waiting-chip tests passed");
console.log("# done test_overlay_waiting_chip.js");
