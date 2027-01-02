// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// review round 3, finding 1: integration test over the REAL persistence
// and new-monitor functions. The renderer's persistLayout/syncLayoutBook/
// layoutForCurrentKey are sliced from src/renderer/ingame-hud.js and run
// against stubbed native writes; main.js's real hudLayout:set handler body
// is sliced from src/main/main.js and run in a vm with the real GameWindow
// normalizers. Together they prove: a structural change (add, remove,
// rebind, rename - including removing every widget) updates the fallback
// hudLayout AND every keyed layout while each key keeps its own boxes, and
// a newly seen monitor receives the current widget set with every binding,
// custom name and setting intact (only boxes are re-computed).

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const GameWindow = require("../src/main/game-window");
const Hud = require("../src/renderer/hud-layout");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");

const HOST_A = { width: 1920, height: 1080 };
const HOST_B = { width: 2560, height: 1440 };
const HOST_UHD = { width: 3840, height: 2160 };
const KEY_A = GameWindow.layoutKeyFromRect(HOST_A, null);
const KEY_B = GameWindow.layoutKeyFromRect(HOST_B, null);
const KEY_UHD = GameWindow.layoutKeyFromRect(HOST_UHD, null);

// ─── sandbox helpers ───

function sliceFn(name) {
  // Line-based slicing: find the declaration line (async or sync), walk the
  // slice back over its contiguous leading comment block, and end at the
  // next top-level declaration line.
  const lines = ingameHudJs.split("\n");
  const declRe = new RegExp(`^(async\\s+)?function\\s+${name}\\(`);
  let decl = -1;
  for (let k = 0; k < lines.length; k++) {
    if (declRe.test(lines[k])) { decl = k; break; }
  }
  assert.ok(decl !== -1, `${name} exists in ingame-hud.js`);
  let first = decl;
  while (first > 0 && /^\/\//.test(lines[first - 1])) first--;
  // Brace-balance from the declaration line to find the true end (a naive
  // "next top-level declaration" anchor would cut inside the body at the
  // first const/let line).
  let depth = 0;
  let end = lines.length;
  for (let k = decl; k < lines.length; k++) {
    for (const ch of lines[k]) {
      if (ch === "{") depth++;
      if (ch === "}") depth--;
    }
    if (depth === 0 && k > decl) { end = k + 1; break; }
    if (depth === 0 && k === decl && /\{\s*\}\s*$/.test(lines[k])) { end = k + 1; break; }
  }
  return lines.slice(first, end).join("\n");
}

// Drop leading comment lines from a sliced function (they would sit between
// an opening paren and the keyword when the slice is wrapped as an
// expression). The function keyword itself is always the first code line.
function stripLeadingComments(src) {
  const lines = src.split("\n");
  let i = 0;
  while (i < lines.length && (/^\s*\/\//.test(lines[i]) || /^\s*$/.test(lines[i]))) i++;
  return lines.slice(i).join("\n");
}

function sliceHandler(marker) {
  const start = mainJs.indexOf(marker);
  assert.ok(start !== -1, `main.js has ${marker}`);
  // The marker ends at the closing quote of the channel string
  // (ipcMain.handle("hudLayout:set"). The comma after it separates the
  // channel from the arrow callback. Find that comma, then the arrow params
  // in parens, then =>, then a brace body.
  const comma = mainJs.indexOf(",", start + marker.length);
  assert.ok(comma !== -1, `${marker} has a comma after the channel`);
  const paramsOpen = mainJs.indexOf("(", comma);
  assert.ok(paramsOpen !== -1, `${marker} has arrow params`);
  let depth = 0;
  let paramsEnd = -1;
  for (let i = paramsOpen; i < mainJs.length; i++) {
    if (mainJs[i] === "(") depth++;
    if (mainJs[i] === ")") depth--;
    if (depth === 0 && i > paramsOpen) { paramsEnd = i; break; }
  }
  assert.ok(paramsEnd !== -1, `${marker} arrow params close`);
  const afterParams = mainJs.slice(paramsEnd + 1, paramsEnd + 4);
  assert.ok(/^\s*=>/.test(afterParams), `${marker} has an arrow after params`);
  const bodyOpen = mainJs.indexOf("{", paramsEnd + 1);
  assert.ok(bodyOpen !== -1, `${marker} has a brace body`);
  depth = 0;
  let end = -1;
  for (let i = bodyOpen; i < mainJs.length; i++) {
    if (mainJs[i] === "{") depth++;
    if (mainJs[i] === "}") depth--;
    if (depth === 0 && i > bodyOpen) { end = i + 1; break; }
  }
  assert.ok(end !== -1, `${marker} callback body closes`);
  return mainJs.slice(paramsOpen, end);
}

// A main-process stand-in: the real hudLayout:set handler body plus the
// real GameWindow normalizers, recording every write.
function makeMain(settings) {
  const sandbox = {
    GameWindow,
    HudLayout: Hud,
    settings,
    normalizeHudLayoutKey: (key) => GameWindow.normalizeHudLayoutKey(key),
    normalizeHudLayoutByKey: (book) => GameWindow.normalizeHudLayoutByKey(book, Hud),
    saveSettings: () => { sandbox.__saves++; },
    broadcastSettings: () => { sandbox.__broadcasts++; },
    BrowserWindow: { getAllWindows: () => [] },
  };
  sandbox.__saves = 0;
  sandbox.__broadcasts = 0;
  vm.createContext(sandbox);
  sandbox.ipcMain = { handle: () => {} };
  const handlerSrc = sliceHandler("ipcMain.handle(\"hudLayout:set\"");
  const handler = vm.runInContext(`(${handlerSrc})`, sandbox);
  const writes = [];
  return {
    writes,
    saves: () => sandbox.__saves,
    broadcasts: () => sandbox.__broadcasts,
    settings: () => settings,
    set: (key, layout, structural) => {
      writes.push(["key", key, layout]);
      return handler(null, { key, layout, structural: Boolean(structural) });
    },
  };
}

// The renderer's real persistence + new-monitor functions over a stub native
// surface that records what a real install would persist.
function makeRenderer(main, settings, book, layoutKey, bounds) {
  const sandbox = {
    Hud,
    state: {
      settings,
      layoutBook: book,
      layoutKey,
      bounds,
      layout: null,
    },
    native: {
      setSettings: (patch) => {
        sandbox.__writes.push(["settings", patch]);
        main.writes.push(["settings", patch]);
        if (patch && patch.hudLayout) settings.hudLayout = patch.hudLayout;
        return Promise.resolve();
      },
      // Mirrors the real preload bridge: the structural flag travels inside
      // the hudLayout:set operation, so a key-less structural write updates
      // the fallback in the main process (main.set with an empty key is
      // rejected there; the real handler requires a valid key).
      setHudLayoutFor: (key, layout, opts) => {
        sandbox.__writes.push(["key", key, layout]);
        const structural = Boolean(opts && opts.structural);
        if (!key) {
          sandbox.__writes.push(["settings", { hudLayout: layout }]);
          main.writes.push(["settings", { hudLayout: layout }]);
          if (layout && Array.isArray(layout.items)) settings.hudLayout = layout;
          return Promise.resolve(true);
        }
        return main.set(key, layout, structural);
      },
    },
    hostBox: () => bounds,
  };
  sandbox.__writes = [];
  vm.createContext(sandbox);
  // persistLayout/syncLayoutBook are async function declarations: wrap each
  // slice in an expression so the vm evaluates it as a function expression.
  // Leading comment lines are stripped first (a comment between "(" and the
  // "async" keyword would be a syntax error).
  const fnExpr = (name) => `globalThis.${name} = (${stripLeadingComments(sliceFn(name))});`;
  vm.runInContext(fnExpr("persistLayout"), sandbox);
  vm.runInContext(fnExpr("syncLayoutBook"), sandbox, { filename: "t376-slice-syncLayoutBook" });
  vm.runInContext(fnExpr("layoutForCurrentKey"), sandbox);
  return {
    writes: sandbox.__writes,
    persist: async (opts) => {
      await vm.runInContext(`persistLayout(${opts ? `{ structural: ${Boolean(opts.structural)} }` : "undefined"})`, sandbox);
    },
    layoutFor: () => vm.runInContext("layoutForCurrentKey()", sandbox),
    state: () => sandbox.state,
  };
}

const idsOf = (layout) => Array.from(layout.items || []).map((row) => row.id);
const boxOf = (layout, id) => {
  const item = Array.from(layout.items || []).find((row) => row.id === id);
  return item ? [item.x, item.y, item.w, item.h] : null;
};

// A 0.1.141-shaped starting point: saved fallback + two monitor layouts,
// each holding the main list and the feed with its own boxes.
function seedSettings() {
  const fallback = {
    host: HOST_A,
    items: [
      { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32, settings: { opacity: 0.6, sizePct: 100 } },
      { id: "feed", type: "feed", x: 0.78, y: 0.07, w: 0.2, h: 0.38, settings: { opacity: 0.6, sizePct: 100 } },
    ],
  };
  const keyA = {
    host: HOST_A,
    items: fallback.items.map((row) => ({ ...row })),
  };
  const keyB = {
    host: HOST_B,
    items: [
      { id: "contacts", type: "contacts", x: 0.02, y: 0.05, w: 0.16, h: 0.3, settings: { opacity: 0.6, sizePct: 100 } },
      { id: "feed", type: "feed", x: 0.8, y: 0.05, w: 0.18, h: 0.34, settings: { opacity: 0.6, sizePct: 100 } },
    ],
  };
  return {
    settings: { hudLayout: Hud.serializeLayout(fallback), hudLayoutByKey: {} },
    book: { [KEY_A]: Hud.serializeLayout(keyA), [KEY_B]: Hud.serializeLayout(keyB) },
  };
}

// ─── 1. convert (add) a view widget: fallback + every key gain it ───

(async () => {
  {
    const seed = seedSettings();
    const main = makeMain(seed.settings);
    const renderer = makeRenderer(main, seed.settings, seed.book, KEY_A, HOST_A);
    // Convert the "party" saved view into an independent widget on monitor A.
    let layout = renderer.layoutFor();
    const converted = Hud.convertViewToWidget(layout, "party", HOST_A);
    assert.ok(converted, "the party view converts to a widget");
    renderer.state().layout = converted.layout;
    await renderer.persist({ structural: true });
    // round 4: the fallback write is part of the structural
    // hudLayout:set operation in the main process, so it lands on the
    // settings store itself rather than a separate renderer write.
    assert.deepStrictEqual(idsOf(seed.settings.hudLayout).sort(),
      ["contacts", "feed", "view-party"],
      "the fallback hudLayout gains the converted widget (same main-process operation)");
    assert.deepStrictEqual(idsOf(main.writes.find((w) => w[0] === "key" && w[1] === KEY_B)[2]).sort(),
      ["contacts", "feed", "view-party"],
      "the other monitor's layout gains the converted widget");
    assert.deepStrictEqual(idsOf(main.writes.find((w) => w[0] === "key" && w[1] === KEY_A)[2]).sort(),
      ["contacts", "feed", "view-party"],
      "the current monitor's layout carries it too");
    // Each key keeps its own boxes: A's contacts box is A's, B's stays B's.
    assert.deepStrictEqual(boxOf(main.writes.find((w) => w[0] === "key" && w[1] === KEY_A)[2], "contacts"),
      boxOf(Hud.serializeLayout(seed.book[KEY_A]), "contacts"),
      "monitor A keeps its own contacts box");
    assert.deepStrictEqual(boxOf(main.writes.find((w) => w[0] === "key" && w[1] === KEY_B)[2], "contacts"),
      boxOf(Hud.serializeLayout(seed.book[KEY_B]), "contacts"),
      "monitor B keeps its own contacts box");
    assert.strictEqual(main.broadcasts() >= 1, true,
      "the structural write broadcasts the settings so windows stay in sync");
  }

  // ─── 2. a newly seen monitor (3840x2160) receives every widget ───

  {
    const seed = seedSettings();
    const main = makeMain(seed.settings);
    const renderer = makeRenderer(main, seed.settings, seed.book, KEY_A, HOST_A);
    let layout = renderer.layoutFor();
    layout = Hud.convertViewToWidget(layout, "party", HOST_A).layout;
    layout = Hud.setWidgetSettings(layout, "contacts", { name: "Squad" });
    renderer.state().layout = layout;
    await renderer.persist({ structural: true });
    // A new monitor at UHD: no stored key yet.
    // Rebuild the renderer with the CURRENT stored book and settings (what
    // a real boot would read from hudLayout:get).
    const bookNow = {};
    for (const w of main.writes) {
      if (w[0] === "key") bookNow[w[1]] = w[2];
    }
    const freshRenderer = makeRenderer(main, seed.settings, bookNow, "", HOST_UHD);
    const picked = freshRenderer.layoutFor();
    assert.deepStrictEqual(idsOf(picked).sort(), ["contacts", "feed", "view-party"],
      "a newly seen monitor receives every widget of the current set");
    assert.strictEqual(picked.items.find((row) => row.id === "contacts").name, "Squad",
      "the custom name survives onto the new monitor");
    assert.strictEqual(picked.items.find((row) => row.id === "view-party").viewId, "party",
      "the view binding survives onto the new monitor");
    const px = Hud.itemToPixels(picked.items.find((row) => row.id === "contacts"), HOST_UHD);
    assert.ok(px.width > 0 && px.x >= 0, "the new monitor's widget gets a box on its own host");
  }

  // ─── 3. rename and rebind propagate to the fallback and every key ───

  {
    const seed = seedSettings();
    const main = makeMain(seed.settings);
    const renderer = makeRenderer(main, seed.settings, seed.book, KEY_A, HOST_A);
    let layout = renderer.layoutFor();
    layout = Hud.convertViewToWidget(layout, "party", HOST_A).layout;
    renderer.state().layout = layout;
    await renderer.persist({ structural: true });
    // Rename the main widget and rebind the converted widget to another view.
    layout = Hud.setWidgetSettings(layout, "contacts", { name: "Squad" });
    layout = Hud.setWidgetSettings(layout, "view-party", { viewId: "watch" });
    renderer.state().layout = layout;
    await renderer.persist({ structural: true });
    const fallback = seed.settings.hudLayout;
    assert.ok(main.broadcasts() >= 2,
      "both structural operations broadcast the settings so windows stay in sync");
    assert.strictEqual(fallback.items.find((row) => row.id === "contacts").name, "Squad",
      "the rename lands on the fallback hudLayout");
    assert.strictEqual(fallback.items.find((row) => row.id === "view-party").viewId, "watch",
      "the rebind lands on the fallback hudLayout");
    for (const key of [KEY_A, KEY_B]) {
      const write = main.writes.filter((w) => w[0] === "key" && w[1] === key).pop();
      assert.ok(write, `monitor ${key} was written`);
      assert.strictEqual(write[2].items.find((row) => row.id === "contacts").name, "Squad",
        `the rename reaches monitor ${key}`);
      assert.strictEqual(write[2].items.find((row) => row.id === "view-party").viewId, "watch",
        `the rebind reaches monitor ${key}`);
    }
  }

  // ─── 4. removing every widget empties the fallback and every key ───

  {
    const seed = seedSettings();
    const main = makeMain(seed.settings);
    const renderer = makeRenderer(main, seed.settings, seed.book, KEY_A, HOST_A);
    let layout = renderer.layoutFor();
    layout = Hud.removeItem(layout, "contacts");
    layout = Hud.removeItem(layout, "feed");
    renderer.state().layout = layout;
    await renderer.persist({ structural: true });
    assert.deepStrictEqual(idsOf(seed.settings.hudLayout), [],
      "removing every widget empties the fallback (an intentional empty stays empty)");
    for (const key of [KEY_A, KEY_B]) {
      const write = main.writes.filter((w) => w[0] === "key" && w[1] === key).pop();
      assert.deepStrictEqual(idsOf(write[2]), [],
        `removing every widget empties monitor ${key} too`);
    }
    // A newly seen monitor of a now-empty install starts empty, not defaults.
    const bookNow = {};
    for (const w of main.writes) {
      if (w[0] === "key") bookNow[w[1]] = w[2];
    }
    const fresh = makeRenderer(main, seed.settings, bookNow, "", HOST_UHD);
    assert.deepStrictEqual(idsOf(fresh.layoutFor()), [],
      "a newly seen monitor of an emptied install stays empty");
  }

  // ─── 5. a plain (non-structural) move never touches the fallback ───

  {
    const seed = seedSettings();
    const main = makeMain(seed.settings);
    const renderer = makeRenderer(main, seed.settings, seed.book, KEY_A, HOST_A);
    let layout = renderer.layoutFor();
    layout = Hud.moveItem(layout, "contacts", { x: 400, y: 300, width: 320, height: 240 }, HOST_A);
    renderer.state().layout = layout;
    await renderer.persist();
    assert.deepStrictEqual(idsOf(seed.settings.hudLayout), ["contacts", "feed"],
      "a plain move leaves the fallback widget set untouched");
    assert.deepStrictEqual(boxOf(seed.settings.hudLayout, "contacts"),
      boxOf(Hud.serializeLayout(seed.book[KEY_A]), "contacts"),
      "a plain move does not rewrite the fallback boxes either");
    const writeA = main.writes.filter((w) => w[0] === "key" && w[1] === KEY_A).pop();
    assert.notDeepStrictEqual(boxOf(writeA[2], "contacts"),
      boxOf(Hud.serializeLayout(seed.book[KEY_A]), "contacts"),
      "the moved widget's new box is stored under its own key");
  }

  console.log("t376 persistence integration tests passed");
  console.log("# done test_t376_persistence_integration.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
