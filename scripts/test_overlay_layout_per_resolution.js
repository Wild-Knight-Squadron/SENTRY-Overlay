// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.137 ticket 1008: per-resolution widget layout persistence.
// The overlay layout is keyed by the game-window resolution (optional
// display id + client-area width x height). Switching to a known
// resolution restores that key's layout; a new resolution starts from
// defaults (or the single-layout fallback) and never overwrites another
// key's stored layout. Item positions stay fractional inside the key.
// No name reader or IRIS changes.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const GameWindow = require("../src/main/game-window");
const Hud = require("../src/renderer/hud-layout");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const preloadShared = fs.readFileSync(path.join(root, "src/main/preload-shared.js"), "utf8");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const docs = fs.readFileSync(path.join(root, "docs/ui-split.md"), "utf8");

const HD_1080 = { width: 1920, height: 1080 };
const HD_ULTRAWIDE = { width: 3440, height: 1440 };

// ─── layoutKeyFromRect: display id + width x height, nothing else ───

{
  assert.strictEqual(
    GameWindow.layoutKeyFromRect({ width: 1920, height: 1080 }, null),
    "1920x1080",
    "key is width x height when no display id is known");
  assert.strictEqual(
    GameWindow.layoutKeyFromRect({ width: 1920, height: 1080 }, 3),
    "d3:1920x1080",
    "a known display id is part of the key");
  assert.strictEqual(
    GameWindow.layoutKeyFromRect({ width: 3440, height: 1440 }, 3),
    "d3:3440x1440",
    "the same resolution on another display is another key");
  assert.strictEqual(GameWindow.layoutKeyFromRect(null, 3), "",
    "no rect means no key");
  assert.strictEqual(GameWindow.layoutKeyFromRect({ width: 0, height: 0 }, null), "",
    "a zero-size rect means no key");
  assert.strictEqual(GameWindow.layoutKeyFromRect({ width: 1919.6, height: 1079.6 }, null),
    "1920x1080",
    "rect sizes are rounded into the key");
  assert.strictEqual(GameWindow.layoutKeyFromRect({ width: 1920, height: 1080 }, 0),
    "1920x1080",
    "a non-positive display id is ignored");
  // The key never contains position or identity data.
  const key = GameWindow.layoutKeyFromRect({ x: 100, y: -200, width: 1920, height: 1080 }, 7);
  assert.ok(!key.includes("100") && !key.includes("200"),
    "the key carries only the display id and the size");
}

// ─── layoutKeyFromPayload: client area preferred; detached has no key ───

{
  const attached = {
    attached: true,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    clientArea: { x: 0, y: 0, width: 2560, height: 1440 },
    displayId: 2,
  };
  assert.strictEqual(GameWindow.layoutKeyFromPayload(attached), "d2:2560x1440",
    "the client area (the game canvas) keys the layout");
  assert.strictEqual(
    GameWindow.layoutKeyFromPayload({ attached: true, bounds: attached.bounds }),
    "1920x1080",
    "without a client area the full window rect keys the layout");
  assert.strictEqual(GameWindow.layoutKeyFromPayload({ attached: false }), "",
    "a detached window has no layout key");
  assert.strictEqual(GameWindow.layoutKeyFromPayload(null), "");
}

// ─── the tracker carries displayId through normalizeFound ───

{
  const found = GameWindow.normalizeFound({
    hwnd: "1", x: 0, y: 0, width: 1920, height: 1080, displayId: 5,
  });
  assert.strictEqual(found.displayId, 5, "a positive display id is carried");
  const bad = GameWindow.normalizeFound({
    hwnd: "1", x: 0, y: 0, width: 1920, height: 1080, displayId: -2,
  });
  assert.strictEqual(bad.displayId, undefined, "a non-positive display id is dropped");
  const str = GameWindow.normalizeFound({
    hwnd: "1", x: 0, y: 0, width: 1920, height: 1080, displayId: "monitor-a",
  });
  assert.strictEqual(str.displayId, undefined,
    "a display id must be a small positive integer, never a name");
}

// ─── fractional positions are the in-key representation ───

{
  let layout = Hud.withDefaults(null, HD_1080);
  layout = Hud.moveItem(layout, "contacts", { x: 400, y: 300, width: 320, height: 240 }, HD_1080);
  const serialized = Hud.serializeLayout(layout);
  const item = serialized.items.find((row) => row.id === "contacts");
  assert.ok(item.x > 0 && item.x < 1 && item.y > 0 && item.y < 1,
    "stored positions are fractions of the host");
  // The same fractional layout displayed on the ultrawide stays proportional.
  const onUw = Hud.itemToPixels(Hud.withDefaults(serialized, HD_ULTRAWIDE).items.find((r) => r.id === "contacts"), HD_ULTRAWIDE);
  assert.ok(onUw.width > 0 && onUw.x >= 0, "the fractional layout renders on any host size");
}

// ─── keying + restore + no-clobber, end to end against a small book ───

function keyOf(host, displayId) {
  return GameWindow.layoutKeyFromRect(host, displayId == null ? null : displayId);
}

{
  // The user arranges widgets at 1080p.
  let book = {};
  const k1080 = keyOf(HD_1080);
  let layout = Hud.withDefaults(null, HD_1080);
  layout = Hud.moveItem(layout, "contacts", { x: 400, y: 200, width: 320, height: 240 }, HD_1080);
  book[k1080] = Hud.serializeLayout(layout);

  // The user switches to an ultrawide and arranges those widgets too.
  const kUw = keyOf(HD_ULTRAWIDE);
  let uw = Hud.withDefaults(book[kUw] || null, HD_ULTRAWIDE); // first visit: defaults
  assert.deepStrictEqual(uw.items, Hud.withDefaults(null, HD_ULTRAWIDE).items,
    "a resolution never seen starts from the default layout");
  uw = Hud.moveItem(uw, "feed", { x: 200, y: 120, width: 400, height: 300 }, HD_ULTRAWIDE);
  book[kUw] = Hud.serializeLayout(uw);

  // Switch back to 1080p: the stored layout for that key is restored.
  const restored = Hud.withDefaults(book[k1080], HD_1080);
  const item = restored.items.find((row) => row.id === "contacts");
  const px = Hud.itemToPixels(item, HD_1080);
  assert.strictEqual(px.x, 400, "switching back restores the 1080p arrangement");
  assert.strictEqual(px.y, 200);

  // The ultrawide key was never touched by the round trip.
  assert.deepStrictEqual(book[kUw], Hud.serializeLayout(uw),
    "a new resolution does not clobber the previous key");
  assert.strictEqual(Object.keys(book).length, 2, "one entry per resolution");

  // A third resolution starts from defaults and adds its own key.
  const kQhd = keyOf({ width: 2560, height: 1440 });
  const qhdDefaults = Hud.serializeLayout(Hud.withDefaults(null, { width: 2560, height: 1440 }));
  book[kQhd] = qhdDefaults;
  assert.deepStrictEqual(book[kQhd], qhdDefaults,
    "the new resolution starts from defaults");
  assert.ok(book[k1080] && book[kUw], "the previous keys survive");
  assert.strictEqual(Object.keys(book).length, 3);
}

// ─── main's real normalizer: display-id keys must survive, junk must not ───

// Regression (supervisor review of hand-in 3475): the first key regex had
// no colon, so every "dN:WxH" key produced by layoutKeyFromRect was thrown
// away by main and all layout edits there were silently lost. These tests
// go through main's actual normalizer (the shared GameWindow helper the
// ipc handlers call), not just layoutKeyFromRect.
{
  const keyForDisplay = GameWindow.layoutKeyFromRect({ width: 1920, height: 1080 }, 2);
  assert.strictEqual(keyForDisplay, "d2:1920x1080");
  assert.strictEqual(GameWindow.normalizeHudLayoutKey(keyForDisplay), "d2:1920x1080",
    "a display-id key round-trips through the normalizer");
  assert.strictEqual(GameWindow.normalizeHudLayoutKey("1920x1080"), "1920x1080",
    "a plain size key round-trips through the normalizer");

  // Malformed keys are rejected.
  for (const bad of ["d0:1x1", "1920x", "abc", "", "  ", "d2:", ":1920x1080",
    "d-2:1920x1080", "d02:1920x1080", "0x1080", "1920x0",
    "1920 x1080"]
  ) {
    assert.strictEqual(GameWindow.normalizeHudLayoutKey(bad), "",
      `malformed key is rejected: ${JSON.stringify(bad)}`);
  }
  // Second correction (supervisor review of hand-in 3479): Electron
  // display ids are routinely 10+ digits on real installs, so the
  // display-id part allows up to 16 digits (cap raised to 32) and
  // layoutKeyFromRect must never emit a key the normalizer rejects.
  assert.strictEqual(GameWindow.normalizeHudLayoutKey("d2779098405:1920x1080"),
    "d2779098405:1920x1080",
    "a ten-digit display id (typical Windows monitor id) round-trips");
  assert.strictEqual(GameWindow.normalizeHudLayoutKey("d2147483647:3440x1440"),
    "d2147483647:3440x1440",
    "a 32-bit display id round-trips");
  // Beyond sixteen digits is rejected.
  assert.strictEqual(GameWindow.normalizeHudLayoutKey("d" + "1".repeat(17) + ":1920x1080"),
    "", "a display id beyond sixteen digits is rejected");
  assert.strictEqual(GameWindow.normalizeHudLayoutKey("1".repeat(24) + "x1"), "",
    "an over-length key is rejected");
  // Six-digit sizes stay inside the cap and are accepted.
  assert.strictEqual(GameWindow.normalizeHudLayoutKey("999999x999999"), "999999x999999",
    "a large but well-formed key is accepted");
  assert.strictEqual(GameWindow.normalizeHudLayoutKey(null), "",
    "a missing key is rejected");
  assert.strictEqual(GameWindow.normalizeHudLayoutKey("  d2:1920x1080  "), "d2:1920x1080",
    "surrounding whitespace is trimmed, never stored");

  // The same resolution with and without a display id are separate keys.
  assert.notStrictEqual(keyForDisplay, "1920x1080",
    "a display-id key and a plain key are different keys");
  const layoutA = Hud.serializeLayout(Hud.withDefaults(null, HD_1080));
  const layoutB = Hud.serializeLayout(Hud.moveItem(
    Hud.withDefaults(null, HD_1080), "contacts",
    { x: 300, y: 200, width: 320, height: 240 }, HD_1080));
  const book = GameWindow.normalizeHudLayoutByKey(
    { "1920x1080": layoutA, "d2:1920x1080": layoutB }, Hud);
  assert.deepStrictEqual(Object.keys(book).sort(), ["1920x1080", "d2:1920x1080"],
    "both keys survive book normalization side by side");
  assert.deepStrictEqual(book["1920x1080"], layoutA,
    "writing the display-id key does not clobber the plain key");
  assert.deepStrictEqual(book["d2:1920x1080"], layoutB,
    "the display-id key keeps its own layout");

  // Junk keys and layouts are dropped from the book.
  const junk = GameWindow.normalizeHudLayoutByKey({
    abc: layoutA, "d0:1x1": layoutA, "": layoutA,
    "1920x1080": { nope: true }, "3440x1440": null,
  }, Hud);
  assert.deepStrictEqual(Object.keys(junk), [],
    "malformed keys and layouts are dropped from the book");
}

// ─── layoutKeyFromRect never emits a key the normalizer rejects ───

// Property-style check (second correction): for the display-id values real
// trackers and the fallback-monitor setting can carry (including the
// 10+ digit ids Electron reports on Windows) and several client areas,
// the produced key must survive normalization unchanged.
{
  const ids = [1, 2, 65535, 2779098405, 2147483647];
  const rects = [HD_1080, HD_ULTRAWIDE,
    { width: 2560, height: 1440 }, { width: 3840, height: 2160 }];
  for (const id of ids) {
    for (const rect of rects) {
      const key = GameWindow.layoutKeyFromRect(rect, id);
      assert.ok(key, "a positive display id always yields a key");
      assert.strictEqual(GameWindow.normalizeHudLayoutKey(key), key,
        `a produced key round-trips through the normalizer: ${key}`);
    }
  }
}

// ─── main's real hudLayout:set handler, driven from its own source ───

// main.js is not loadable outside Electron, so the handler body is executed
// here in a vm with the real GameWindow normalizer and a stubbed settings
// book. This exercises the exact code the ipc channel runs: a "dN:WxH" key
// must be accepted and stored under its own key, and a plain key must not
// clobber it.
{
  const start = mainJs.indexOf("ipcMain.handle(\"hudLayout:set\"");
  assert.ok(start !== -1, "main exposes hudLayout:set");
  const argStart = mainJs.indexOf("(", start);
  let depth = 0;
  let end = -1;
  for (let i = argStart; i < mainJs.length; i++) {
    if (mainJs[i] === "(") depth++;
    if (mainJs[i] === ")") depth--;
    if (depth === 0 && i > argStart) { end = i + 1; break; }
  }
  assert.ok(end > argStart, "the hudLayout:set handler block is found");
  const handlerSrc = `(${mainJs.slice(start, end)})`;

  const settings = { hudLayoutByKey: {} };
  let saves = 0;
  const broadcasts = [];
  const sandbox = {
    GameWindow,
    HudLayout: Hud,
    settings,
    // main.js-local wrappers around the shared normalizers (same names).
    normalizeHudLayoutKey: (key) => GameWindow.normalizeHudLayoutKey(key),
    normalizeHudLayoutByKey: (book) => GameWindow.normalizeHudLayoutByKey(book, Hud),
    saveSettings: () => { saves++; },
    BrowserWindow: { getAllWindows: () => [] },
  };
  vm.createContext(sandbox);
  sandbox.ipcMain = { handle: (_name, fn) => fn };
  const handler = vm.runInContext(handlerSrc, sandbox);

  const layoutA = Hud.serializeLayout(Hud.withDefaults(null, HD_1080));
  const layoutB = Hud.serializeLayout(Hud.moveItem(
    Hud.withDefaults(null, HD_1080), "contacts",
    { x: 300, y: 200, width: 320, height: 240 }, HD_1080));

  // (a) a display-id key round-trips through the real handler.
  assert.strictEqual(handler(null, { key: "d2:1920x1080", layout: layoutB }), true,
    "hudLayout:set accepts a display-id key");
  assert.ok(settings.hudLayoutByKey["d2:1920x1080"],
    "the display-id entry is stored under its own key");
  assert.strictEqual(saves, 1, "the book is persisted");

  // (b) a plain key is a separate entry: no clobber in either direction.
  assert.strictEqual(handler(null, { key: "1920x1080", layout: layoutA }), true,
    "hudLayout:set accepts a plain key");
  assert.deepStrictEqual(settings.hudLayoutByKey["d2:1920x1080"], layoutB,
    "writing the plain key does not clobber the display-id key");
  assert.deepStrictEqual(settings.hudLayoutByKey["1920x1080"], layoutA,
    "the plain key keeps its own layout");

  // Second correction (supervisor review of hand-in 3479): a ten-digit
  // display id, as Electron reports real Windows monitor ids, round-trips
  // through the real handler and is stored under its own key.
  const bigKey = GameWindow.layoutKeyFromRect(HD_1080, 2779098405);
  assert.strictEqual(bigKey, "d2779098405:1920x1080",
    "layoutKeyFromRect emits the ten-digit display-id key");
  assert.strictEqual(handler(null, { key: bigKey, layout: layoutB }), true,
    "hudLayout:set accepts a ten-digit display id key");
  assert.deepStrictEqual(settings.hudLayoutByKey[bigKey], layoutB,
    "the ten-digit display-id entry is stored under its own key");
  assert.deepStrictEqual(settings.hudLayoutByKey["1920x1080"], layoutA,
    "the ten-digit key does not clobber the plain key");

  // (c) malformed keys are rejected without touching the book.
  const before = JSON.stringify(settings.hudLayoutByKey);
  assert.strictEqual(handler(null, { key: "d0:1x1", layout: layoutA }), false,
    "hudLayout:set rejects a malformed display id");
  assert.strictEqual(handler(null, { key: "1920x", layout: layoutA }), false,
    "hudLayout:set rejects a half key");
  assert.strictEqual(handler(null, { key: "abc", layout: layoutA }), false,
    "hudLayout:set rejects a junk key");
  assert.strictEqual(handler(null, { key: "1".repeat(24) + "x1", layout: layoutA }), false,
    "hudLayout:set rejects an over-length key");
  assert.strictEqual(JSON.stringify(settings.hudLayoutByKey), before,
    "a rejected write leaves the book untouched");

  // The restore side: the stored book re-normalizes to the same entries.
  const renormalized = GameWindow.normalizeHudLayoutByKey(settings.hudLayoutByKey, Hud);
  assert.deepStrictEqual(renormalized["d2:1920x1080"], layoutB,
    "the stored display-id entry survives re-normalization");
  assert.deepStrictEqual(renormalized["1920x1080"], layoutA,
    "the stored plain entry survives re-normalization");
  assert.deepStrictEqual(renormalized[bigKey], layoutB,
    "the stored ten-digit display-id entry survives re-normalization");
}

// ─── migrateHudSettings passes the book through and keeps the fallback ───

{
  const fresh = GameWindow.migrateHudSettings({});
  assert.strictEqual(fresh.hudLayoutByKey, null, "no book in a fresh install");
  const withBook = GameWindow.migrateHudSettings({
    hudLayout: { items: [{ id: "contacts", type: "contacts", x: 0.1, y: 0.1, w: 0.2, h: 0.3 }] },
    hudLayoutByKey: { "1920x1080": { items: [{ id: "feed", type: "feed", x: 0.5, y: 0.5, w: 0.2, h: 0.3 }] } },
  });
  assert.ok(withBook.hudLayoutByKey && withBook.hudLayoutByKey["1920x1080"],
    "the stored book survives the migration");
  assert.ok(withBook.hudLayout && withBook.hudLayout.items.length,
    "the single fractional layout stays as the fallback");
  const corrupt = GameWindow.migrateHudSettings({ hudLayoutByKey: "nope" });
  assert.strictEqual(corrupt.hudLayoutByKey, null, "a corrupt book is dropped");
}

// ─── main.js wiring ───

// The payload carries the current layout key and display id.
assert.ok(mainJs.includes("layoutKey: currentHudLayoutKey(last)"),
  "the hud state payload carries the current layout key");
assert.ok(mainJs.includes("displayId: last && Number.isInteger(last.displayId) && last.displayId > 0 ? last.displayId : null"),
  "the hud state payload carries the tracker display id");

// The book is normalized, persisted under its own channel, and never
// rewritten through the generic settings patch.
assert.ok(mainJs.includes("GameWindow.normalizeHudLayoutKey"),
  "main validates layout keys with the shared normalizer");
assert.ok(mainJs.includes("GameWindow.normalizeHudLayoutByKey"),
  "main validates the layout book with the shared normalizer");
assert.ok(GameWindow.normalizeHudLayoutKey && GameWindow.normalizeHudLayoutByKey,
  "the shared normalizers are exported from game-window.js");
assert.ok(mainJs.includes("ipcMain.handle(\"hudLayout:get\""),
  "main exposes hudLayout:get");
assert.ok(mainJs.includes("ipcMain.handle(\"hudLayout:set\""),
  "main exposes hudLayout:set");
{
  const start = mainJs.indexOf("ipcMain.handle(\"hudLayout:set\"");
  const end = mainJs.indexOf("\n  ipcMain.handle(", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("normalizeHudLayoutKey(src.key)"),
    "hudLayout:set validates the key");
  assert.ok(block.includes("saveSettings()"),
    "hudLayout:set persists the book");
  assert.ok(block.includes("hudLayout:by-key"),
    "hudLayout:set broadcasts the new book");
}
{
  const start = mainJs.indexOf("ipcMain.handle(\"settings:set\"");
  const end = mainJs.indexOf("\n  ipcMain.handle(", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("delete next.hudLayoutByKey"),
    "the generic settings patch cannot clobber the keyed book");
}

// The migration seeds a keyed entry from the legacy single layout so old
// installs keep their arrangement under a resolution key.
{
  const start = mainJs.indexOf("settings.hudLayoutByKey = normalizeHudLayoutByKey");
  const end = mainJs.indexOf("\n  settings.", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("layoutKeyFromRect"),
    "the legacy layout is seeded under its resolution key");
  assert.ok(block.includes("hudMigrated.hudLayout"),
    "the seed comes from the migrated single layout");
}

// ─── preload exposes the layout channels ───

assert.ok(preloadShared.includes("ipcRenderer.invoke(\"hudLayout:get\")"),
  "preload exposes hudLayoutState");
assert.ok(preloadShared.includes("ipcRenderer.invoke(\"hudLayout:set\", { key, layout, structural: Boolean(opts && opts.structural) })"),
  "preload exposes setHudLayoutFor and forwards the structural flag (#376 round 4)");
assert.ok(preloadShared.includes("ipcRenderer.on(\"hudLayout:by-key\", wrapped)"),
  "preload exposes the book update event");

// ─── renderer wiring ───

// Edits persist under the current key; structural changes ( review
// finding 1) also sync the widget set into every other known key through
// syncLayoutBook. The generic settings patch is not used while a key is
// known.
{
  const start = ingameHudJs.indexOf("async function persistLayout");
  assert.ok(start !== -1, "persistLayout exists");
  const end = ingameHudJs.indexOf("\nasync function syncLayoutBook", start + 10);
  const block = ingameHudJs.slice(start, end === -1 ? undefined : end);
  const persistBlock = block;
  assert.ok(block.includes("syncLayoutBook(state.layout, { structural })"),
    "persistLayout writes through syncLayoutBook");
  const syncStart = ingameHudJs.indexOf("async function syncLayoutBook");
  const syncEnd = ingameHudJs.indexOf("\nfunction ", syncStart + 10);
  const syncBlock = ingameHudJs.slice(syncStart, syncEnd === -1 ? undefined : syncEnd);
  assert.ok(syncBlock.includes("native.setHudLayoutFor(state.layoutKey, layout, { structural })"),
    "edits are written under the current resolution key with the structural flag");
  assert.ok(syncBlock.includes("Hud.syncWidgetSet(stored, layout, hostBox())"),
    "structural changes sync the widget set into other keys");
  assert.ok(syncBlock.indexOf("key === state.layoutKey") >= 0,
    "the current key is skipped by the cross-monitor sync");
  // round 4: the fallback hudLayout is written by the main process
  // inside the structural hudLayout:set operation (the preload forwards the
  // flag), not by a separate renderer settings write.
  assert.ok(!syncBlock.includes("native.setSettings({ hudLayout: layout })"),
    "no separate renderer settings write for the fallback (#376 round 4)");
  assert.ok(persistBlock.includes("native.setHudLayoutFor(\"\", state.layout, { structural })"),
    "a key-less structural write routes through hudLayout:set with the flag (#376 round 4)");
}

// A new key restores that key's layout; an unknown key starts from the
// current widget set (Hud.pickWidgetLayout over the fallback and every
// stored key, newest first - review finding 1 round 3), or the default
// layout when nothing is known anywhere.
{
  const start = ingameHudJs.indexOf("function layoutForCurrentKey");
  const end = ingameHudJs.indexOf("\nfunction ", start + 10);
  const block = ingameHudJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("book[state.layoutKey]"),
    "a known key restores its stored layout");
  assert.ok(block.includes("Hud.pickWidgetLayout(candidates, host)"),
    "an unknown key picks the current widget set from the known stores");
  assert.ok(block.includes("state.settings.hudLayout"),
    "the saved fallback is one candidate of the widget set");
  assert.ok(block.includes("Hud.withDefaults(null, host)"),
    "an unknown key with nothing known starts from the default layout");
}

// The hud state handler switches the layout when the key changes, and only
// while attached (a detached or minimized window must not discard the
// arrangement).
{
  const start = ingameHudJs.indexOf("if (native.onHudState)");
  const end = ingameHudJs.indexOf("\n  if (native.hudState)", start + 10);
  const block = ingameHudJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("payload.layoutKey"),
    "the hud state handler reads the layout key");
  assert.ok(block.includes("payload.attached && payload.layoutKey"),
    "the key is only taken while attached");
  assert.ok(block.includes("nextKey !== state.layoutKey"),
    "the layout switches only when the key changes");
  assert.ok(block.includes("layoutForCurrentKey()"),
    "a key change restores or starts the layout for that key");
}

// The book is read at boot and kept in sync by the broadcast event.
assert.ok(ingameHudJs.includes("native.hudLayoutState()"),
  "boot reads the layout book");
assert.ok(ingameHudJs.includes("native.onHudLayoutByKeyEvent"),
  "the renderer follows book updates");

// ─── docs note ───

assert.ok(docs.includes("per monitor and resolution"),
  "docs/ui-split.md says the layout is keyed per monitor and resolution");
assert.ok(docs.includes("keyed **per monitor and resolution**"),
  "the persistence note states the keying");
assert.ok(!docs.includes("- Layout persistence keyed per monitor and resolution."),
  "the persistence item is no longer listed as left for later");

console.log("overlay layout-per-resolution tests passed");
console.log("# done test_overlay_layout_per_resolution.js");
