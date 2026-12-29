// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.139 (join of REP-139-35 name tags and REP-139-37
// Contacts tiles / citizen brief): the two branches each wired their own
// reputation:lookup handler and their own preload reputationLookup key with
// DIFFERENT payload shapes. A naive git merge auto-resolves main.js,
// preload.js and preload-shared.js with "no conflict" but the result is
// broken: two ipcMain.handle registrations on the same channel (the second
// throws at startup) and two reputationLookup keys per preload (the later
// one silently wins and sends the other shape).

// This test pins the reconciled state:
// 1. EXACTLY ONE reputation:lookup registration in main.js (source gate);
// 2. EXACTLY ONE reputationLookup key in EACH preload (source gate), and
// both preloads expose the same API surface (parity);
// 3. the single handler accepts BOTH payload shapes - the reader's
// { handles: ["SynthPilotA", ...] } and the Contacts/brief array of
// { type, id } targets - and both resolve to the same lowercase-id map
// (behavioral, through the real client against a stub server);
// 4. the single preload bridge key always sends a canonical array of
// { type, id } targets the handler understands, for either caller
// shape (behavioral, with a recording ipcRenderer).

// Synthetic fixtures only (SynthPilotA/SynthPilotB); no network, no player
// data.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const Module = require("module");

const { createReputationClient } = require("../src/main/reputation-client");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const mainJs = read("src/main/main.js");
const preloadSrc = read("src/main/preload.js");
const preloadSharedSrc = read("src/main/preload-shared.js");

// ─── 1. exactly ONE reputation:lookup registration in main.js ───

{
  const registrations = mainJs.match(/ipcMain\.handle\(\s*"reputation:lookup"/g) || [];
  assert.strictEqual(registrations.length, 1,
    `main.js registers reputation:lookup exactly once (found ${registrations.length})`);
}

// ─── 2. exactly ONE reputationLookup key in each preload ───

{
  const inlineKeys = preloadSrc.match(/reputationLookup:/g) || [];
  const sharedKeys = preloadSharedSrc.match(/reputationLookup:/g) || [];
  assert.strictEqual(inlineKeys.length, 1,
    `preload.js exposes reputationLookup exactly once (found ${inlineKeys.length})`);
  assert.strictEqual(sharedKeys.length, 1,
    `preload-shared.js exposes reputationLookup exactly once (found ${sharedKeys.length})`);
}

// API-surface parity (the sandbox test pins the key sets; this keeps the
// duplicate-key fix from drifting the two files apart).
{
  const PRELOAD = path.join(root, "src", "main", "preload.js");
  const shared = require("../src/main/preload-shared").createSentryOverlayApi(
    { invoke: () => null, on: () => {}, removeListener: () => {} });
  let exposed = null;
  const fakeElectron = {
    contextBridge: { exposeInMainWorld: (_n, obj) => { exposed = obj; } },
    ipcRenderer: { invoke: () => Promise.resolve(null), on: () => {}, removeListener: () => {} },
  };
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === "electron") return fakeElectron;
    if (request === "./install-type") return { detectInstallType: () => "", updateApplySupported: () => false };
    return origLoad.apply(this, arguments);
  };
  // Sandbox guard: preload.js's local requires only run when process.sandboxed
  // is falsy, so run non-sandboxed to avoid the install-type require.
  const prev = process.sandboxed;
  process.sandboxed = false;
  try {
    const m = new Module(PRELOAD, null);
    m.filename = PRELOAD;
    m.paths = Module._nodeModulePaths(path.dirname(PRELOAD));
    m._compile(preloadSrc, PRELOAD);
  } finally {
    process.sandboxed = prev;
    Module._load = origLoad;
  }
  assert.ok(exposed, "preload.js exposes the bridge");
  assert.deepStrictEqual(Object.keys(exposed).sort(), Object.keys(shared).sort(),
    "preload.js and preload-shared.js expose the same API surface");
}

// ─── 3. the single handler accepts BOTH payload shapes ───

// Fictional reputation result ( client shape).
function pubResult(id) {
  return {
    schema: "sentry.reputation.public.v1",
    target: { type: "citizen", id },
    reputation: {
      score: 72, confidence: "medium", quorum_met: true, sample_size: 14,
      attributed_count: 11, anonymous_count: 3, org_diversity: 8,
      calculated_at: "2026-12-20T10:00:00Z",
    },
    tags: {
      playstyle: [{ tag_id: "pvp", label: "PvP", count: 9 }],
      conduct: [{ tag_id: "honorable", label: "Honorable", polarity: "positive", count: 6 }],
    },
    summary: "fictional",
    notice: "community-reported disclaimer",
  };
}

// Stub server: answers every batch target with the fictional result.
function makeStubServer() {
  const state = { requests: [] };
  state.request = async (spec) => {
    state.requests.push({ method: spec.method, path: spec.path, body: spec.body });
    if (spec.method === "POST" && spec.path === "/api/v1/public/reputation/batch") {
      const targets = (spec.body && spec.body.targets) || [];
      return {
        ok: true, status: 200, headers: {},
        data: { results: targets.map((t) => pubResult(String(t.id || ""))), missing: [] },
      };
    }
    return { ok: false, status: 404, data: {}, headers: {} };
  };
  return state;
}

// Slice the single handler out of main.js and run it in a vm against a
// client wired to the stub server (same slicing pattern as the
// hud:update sender test).
function makeHandlerHarness(stub) {
  const start = mainJs.indexOf('ipcMain.handle("reputation:lookup"');
  assert.ok(start >= 0, "the reputation:lookup handler exists");
  const end = mainJs.indexOf("\n  });", start);
  assert.ok(end > start, "the handler block closes");
  const block = mainJs.slice(start, end + 6);
  let handler = null;
  const client = createReputationClient({
    request: stub.request,
    isEnabled: () => true,
    sleep: async () => {},
  });
  const sandbox = {
    ipcMain: { handle: (_ch, fn) => { handler = fn; } },
    reputationClient: client,
    Set, Map, Promise, Array, Object, String, Number, Boolean, JSON, console,
  };
  vm.runInNewContext(block, sandbox);
  assert.strictEqual(typeof handler, "function", "extracted the reputation:lookup handler");
  return { handler, client };
}

(async () => {
  // Reader shape: { handles: [...] } (REP-139-35, ).
  {
    const stub = makeStubServer();
    const { handler } = makeHandlerHarness(stub);
    const out = await handler(null, { handles: ["SynthPilotA", "synthpilotb", "SynthPilotA"] });
    assert.strictEqual(stub.requests.length, 1, "one batch call for the reader shape");
    const sentIds = stub.requests[0].body.targets.map((t) => t.id);
    assert.deepStrictEqual(sentIds, ["SynthPilotA", "synthpilotb"],
      "bare handles become citizen targets, de-duplicated");
    assert.ok(stub.requests[0].body.targets.every((t) => t.type === "citizen"),
      "bare handles are citizen targets");
    assert.deepStrictEqual(Object.keys(out).sort(), ["synthpilota", "synthpilotb"],
      "reader shape resolves to the lowercase-id map");
    assert.strictEqual(out["synthpilota"].status, "available", "the entry is available");
    assert.strictEqual(out["synthpilota"].result.reputation.score, 72, "the entry carries the client result");
  }

  // Contacts/brief shape: an array of { type, id } (REP-139-37, ).
  {
    const stub = makeStubServer();
    const { handler } = makeHandlerHarness(stub);
    const out = await handler(null, [
      { type: "citizen", id: "SynthPilotA" },
      { type: "citizen", id: "SynthPilotB" },
    ]);
    assert.strictEqual(stub.requests.length, 1, "one batch call for the targets shape");
    assert.strictEqual(stub.requests[0].body.targets.length, 2, "both targets are sent");
    assert.deepStrictEqual(Object.keys(out).sort(), ["synthpilota", "synthpilotb"],
      "targets shape resolves to the lowercase-id map");
    assert.strictEqual(out["synthpilotb"].status, "available", "the entry is available");
    assert.strictEqual(out["synthpilotb"].result.reputation.score, 72, "the entry carries the client result");
  }

  // Junk never throws and never requests: empty and unknown shapes answer {}.
  {
    const stub = makeStubServer();
    const { handler } = makeHandlerHarness(stub);
    assert.deepStrictEqual(Object.keys(await handler(null, {})), [], "empty payload answers {}");
    assert.deepStrictEqual(Object.keys(await handler(null, null)), [], "null payload answers {}");
    assert.deepStrictEqual(Object.keys(await handler(null, [])), [], "empty array answers {}");
    assert.deepStrictEqual(Object.keys(await handler(null, "junk")), [], "junk payload answers {}");
    assert.strictEqual(stub.requests.length, 0, "junk shapes never reach the client");
  }

  // ─── 4. the single preload bridge key sends a shape the handler understands ───

  // Both preloads: either caller shape (handles or targets) is normalized to
  // a canonical array of { type, id } on the wire, and the result is whatever
  // the handler resolves.
  {
    const calls = [];
    const recorder = {
      invoke: (channel, payload) => {
        calls.push({ channel, payload });
        return Promise.resolve({ synthpilota: { status: "available" } });
      },
      on: () => {}, removeListener: () => {},
    };
    const shared = require("../src/main/preload-shared").createSentryOverlayApi(recorder);

    // Caller shape A: bare handles (the reader passes lower-cased handles).
    await shared.reputationLookup(["synthpilota"]);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].channel, "reputation:lookup");
    assert.deepStrictEqual(calls[0].payload, [{ type: "citizen", id: "synthpilota" }],
      "bare handles go out as canonical citizen targets");

    // Caller shape B: { type, id } targets (Contacts tiles / brief).
    await shared.reputationLookup([{ type: "citizen", id: "SynthPilotA" }]);
    assert.strictEqual(calls.length, 2);
    assert.deepStrictEqual(calls[0 + 1].payload, [{ type: "citizen", id: "SynthPilotA" }],
      "targets go out unchanged as the canonical array");

    // Junk input never sends garbage.
    await shared.reputationLookup(null);
    assert.deepStrictEqual(calls[calls.length - 1].payload, [], "null input sends an empty array");
    await shared.reputationLookup("junk");
    assert.deepStrictEqual(calls[calls.length - 1].payload, [], "junk input sends an empty array");

    // The bridge result is the handler's map, untouched.
    const res = await shared.reputationLookup(["synthpilota"]);
    assert.deepStrictEqual(res, { synthpilota: { status: "available" } },
      "the bridge resolves the handler map unchanged");
  }

  console.log("# done test_reputation_lookup_join.js");
})().catch((err) => { console.error(err); process.exit(1); });