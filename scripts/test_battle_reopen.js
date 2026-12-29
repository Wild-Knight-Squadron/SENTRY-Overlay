// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const path = require("path");

const root = path.join(__dirname, "..");
const now = Date.now();
const closedAt = new Date(now - 90 * 60 * 1000).toISOString();
const startedAt = new Date(now - 3 * 60 * 60 * 1000).toISOString();

const closedTrack = {
  public_id: "BT-CLSD-1",
  location: "Area18",
  live: false,
  status: "closed",
  started_at: startedAt,
  created_at: startedAt,
  last_mark_at: closedAt,
  closed_at: closedAt,
  can_write: false,
  can_reopen: true,
  friendly_players: ["SynthPilotA", "SynthPax"],
  enemy_players: ["SynthNox"],
  friendly_ships: [{ name: "Gladius" }],
  enemy_ships: [{ name: "Cutlass Black" }],
  events: [
    {
      kind: "comment",
      text: "Holding the pad.",
      author_handle: "SynthPilotA",
      created_at: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
    },
  ],
};

const liveTrack = {
  public_id: "BT-LIVE-1",
  location: "Grim HEX",
  live: true,
  status: "active",
  started_at: new Date(now - 20 * 60 * 1000).toISOString(),
  last_mark_at: new Date(now - 2 * 60 * 1000).toISOString(),
  can_write: true,
  can_reopen: false,
  friendly_players: ["SynthPilotA"],
  enemy_players: ["SynthVela"],
};

global.window = global;
global.SentryBattleTrack = require(path.join(root, "src/renderer/battle-track.js"));

const calls = { get: [], reopen: [] };
global.SentryApi = {
  baseUrl() { return "https://sentry.example.test"; },
  async listBattleTracks() { return { tracks: [liveTrack, closedTrack] }; },
  async getBattleTrack(id) {
    calls.get.push(id);
    if (id === liveTrack.public_id) return liveTrack;
    return Object.assign({}, closedTrack);
  },
  async reopenBattleTrack(id) {
    calls.reopen.push(id);
    return Object.assign({}, closedTrack, { live: true, status: "active", can_reopen: false });
  },
};

const BTW = require(path.join(root, "src/renderer/battle-track-window.js"));

function makeDom() {
  const status = { textContent: "" };
  const root = {
    innerHTML: "",
    listeners: {},
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    querySelector(sel) {
      if (sel === "[data-bt-status]") return status;
      if (sel === ".bt-track") return String(this.innerHTML).includes("class=\"bt-track\"") || String(this.innerHTML).includes("class='bt-track'") || String(this.innerHTML).includes("bt-track")
        ? { className: "bt-track" }
        : null;
      return null;
    },
  };
  const document = {
    getElementById(id) {
      if (id === "battle-root") return root;
      return null;
    },
    querySelector(sel) { return root.querySelector(sel); },
  };
  return { root, status, document };
}

async function click(root, act, id) {
  const btn = {
    getAttribute(name) {
      if (name === "data-bt") return act;
      if (name === "data-id") return id || "";
      return null;
    },
    closest(sel) { return sel === "[data-bt]" ? this : null; },
  };
  const ev = { target: btn, preventDefault() {} };
  for (const fn of root.listeners.click || []) await fn(ev);
}

{
  const html = BTW.listMarkup({ active: [liveTrack], inactive: [closedTrack] });
  assert.ok(html.includes('data-bt="open"'), "list rows open a track");
  assert.ok(!html.includes('data-bt="reopen"'), "list rows never reopen");
  const inactive = html.split("Inactive")[1] || "";
  assert.ok(inactive.includes("BT-CLSD-1"), "inactive list includes the closed track");
  assert.ok(inactive.includes('data-bt="open"'), "inactive list click is open (GET)");
  assert.ok(!inactive.includes('data-bt="reopen"'), "inactive list click is not reopen");
}

{
  const can = BTW.trackMarkup(closedTrack);
  assert.ok(can.includes('data-bt="reopen"'), "Reopen shows when can_reopen is true");
  assert.ok(can.includes("Reopen"), "Reopen label is present");
  assert.ok(can.includes('data-bt="open-web"'), "Open SENTRY-Web stays on a closed track");
  assert.ok(can.includes("Open SENTRY-Web"), "Open SENTRY-Web label is present");
  assert.ok(!can.includes("Close battle"), "closed track has no Close battle");

  const denied = BTW.trackMarkup(Object.assign({}, closedTrack, { can_reopen: false }));
  assert.ok(!denied.includes('data-bt="reopen"'), "Reopen hidden when can_reopen is false");
  assert.ok(denied.includes('data-bt="open-web"'), "Open SENTRY-Web stays when reopen is denied");

  const omitted = BTW.trackMarkup(Object.assign({}, closedTrack, { can_reopen: undefined }));
  assert.ok(!omitted.includes('data-bt="reopen"'), "Reopen hidden unless can_reopen is true");
  assert.ok(omitted.includes("Open SENTRY-Web"), "Open SENTRY-Web stays when can_reopen is omitted");

  const live = BTW.trackMarkup(liveTrack);
  assert.ok(!live.includes('data-bt="reopen"'), "live track has no Reopen");
}

{
  assert.strictEqual(
    BTW.reopenErrorMessage({ message: "Reopen cap reached (4/hour, 12 lifetime)." }),
    "Reopen cap reached (4/hour, 12 lifetime).",
  );
  assert.strictEqual(BTW.reopenErrorMessage({ message: "SENTRY 429" }), "Could not reopen: SENTRY 429");
  assert.strictEqual(BTW.reopenErrorMessage(null), "Could not reopen this track.");
}

(async () => {
  const { root, status, document } = makeDom();
  global.document = document;
  BTW.bindRoot(root);

  calls.get.length = 0;
  calls.reopen.length = 0;
  await click(root, "open", closedTrack.public_id);
  assert.deepStrictEqual(calls.get, [closedTrack.public_id], "list-click GETs the track");
  assert.deepStrictEqual(calls.reopen, [], "list-click does not call reopen");
  assert.ok(String(root.innerHTML).includes("bt-track"), "list-click shows the track view");
  assert.ok(String(root.innerHTML).includes("Open SENTRY-Web"), "closed track keeps Open SENTRY-Web");
  assert.ok(String(root.innerHTML).includes('data-bt="reopen"'), "closed track shows Reopen");

  calls.get.length = 0;
  calls.reopen.length = 0;
  await click(root, "reopen", closedTrack.public_id);
  assert.deepStrictEqual(calls.reopen, [closedTrack.public_id], "Reopen button POSTs reopen");
  assert.ok(calls.get.includes(closedTrack.public_id), "successful Reopen then GETs the track");

  const cap = new Error("Reopen cap reached (4/hour, 12 lifetime).");
  cap.status = 429;
  global.SentryApi.reopenBattleTrack = async (id) => {
    calls.reopen.push(id);
    throw cap;
  };
  calls.get.length = 0;
  calls.reopen.length = 0;
  await click(root, "reopen", closedTrack.public_id);
  assert.deepStrictEqual(calls.reopen, [closedTrack.public_id], "capped Reopen still calls reopen");
  assert.deepStrictEqual(calls.get, [], "already-open track is not reloaded on cap error");
  assert.ok(String(root.innerHTML).includes("bt-track"), "cap error leaves the track viewable");
  assert.ok(String(root.innerHTML).includes("Open SENTRY-Web"), "cap error keeps Open SENTRY-Web");
  assert.strictEqual(status.textContent, "Reopen cap reached (4/hour, 12 lifetime).");

  console.log("battle reopen: list-click is read-only; Reopen is explicit; cap error stays on the view");
  console.log("# done test_battle_reopen.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
