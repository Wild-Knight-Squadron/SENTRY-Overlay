#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.

"use strict";

/**
 * test_capture_source_windows.js — / GitHub (Windows):
 * the Overlay capture outline appeared on Discord instead of Star Citizen.
 *
 * Root cause: when no saved capture source matched, the pickers fell back
 * to sources[0] (the first listed window — Discord on the reporter's
 * machine), and Options auto-persisted that first window as the saved
 * source.
 *
 * These synthetic-only tests pin the selection rules in BOTH production
 * pickers (extracted from the real files and run in a sandbox), mirrored in
 * settings.js refreshSources:
 * - a saved id is trusted only while that window's name still matches the
 * saved name (a reused window handle is a different window, e.g. Discord)
 * - a saved source for another app does not keep capture on that app while
 * Star Citizen is listed (an old auto-saved source cannot be told apart
 * from an explicit choice)
 * - otherwise Star Citizen; otherwise NO source (never the first window)
 * - an explicit saved choice is honored while Star Citizen is not listed
 * - Wayland: the portal share-dialog placeholder (a synthetic id, never a
 * real window) is selected and persisted in refreshSources when nothing
 * is saved, kept when saved, and honored by both pickers when it is the
 * only row — the single share dialog still works on a fresh install
 * plus static checks that the first-listed-window fallbacks and the
 * unconditional saved-id trust are gone, and that the reader start() skips
 * the capture (with a pick-a-source error) when nothing resolves.
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

let failCount = 0;
function fail(msg) { console.error(`FAIL: ${msg}`); failCount += 1; }
function ok(msg) { console.log(`ok: ${msg}`); }
function assert(cond, msg) {
  if (cond) ok(msg);
  else fail(msg);
}

function readRepo(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

// Extract a function's source text by brace counting from its declaration
// anchor. The two functions under test contain no unbalanced braces inside
// strings or comments, so this is exact.
function extractFunction(source, anchor, label) {
  const start = source.indexOf(anchor);
  if (start === -1) {
    fail(`${label}: anchor not found: ${anchor}`);
    return null;
  }
  const brace = source.indexOf("{", start);
  if (brace === -1) {
    fail(`${label}: no opening brace after anchor`);
    return null;
  }
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  fail(`${label}: unbalanced braces in extracted function`);
  return null;
}

// Synthetic source list (names per the ticket). Discord is first so the old
// sources[0] fallback would have picked it. PORTAL is the Wayland
// share-dialog placeholder (synthetic id, never a real window).
const SC = { id: "window:1001:sc", name: "Star Citizen" };
const DISCORD = { id: "window:101:discord", name: "Discord" };
const BROWSER = { id: "window:202:synth", name: "Synth Browser" };
const STALE_ID = "window:999:old-sc";
const PORTAL = { id: "window:portal:0", name: "Window picked in share dialog" };

// ---------------------------------------------------------------------------
// main.js pickCaptureSource (Electron display-media request handler)
// ---------------------------------------------------------------------------
const mainSrc = readRepo("src/main/main.js");
const pickFnText = extractFunction(
  mainSrc,
  "function pickCaptureSource(sources) {",
  "main.js pickCaptureSource",
);

function buildPicker(settings) {
  if (!pickFnText) return null;
  const sandbox = { settings, WAYLAND_PICK_ID: "window:portal:0" };
  vm.createContext(sandbox);
  return vm.runInContext(
    `(function () { ${pickFnText}; return pickCaptureSource; })()`,
    sandbox,
    { filename: "pickCaptureSource.js" },
  );
}

const picker = buildPicker({ captureSourceId: "", captureSourceName: "" });
assert(typeof picker === "function", "main.js pickCaptureSource extracted and callable");

// 1. Saved id matches Star Citizen: picks it.
if (picker) {
  const p1 = buildPicker({ captureSourceId: SC.id, captureSourceName: "Star Citizen" });
  const r1 = p1([DISCORD, SC, BROWSER]);
  assert(r1 && r1.id === SC.id, "pick: saved id matches Star Citizen -> picks Star Citizen");
}

// 2. Saved name matches Star Citizen: picks it.
if (picker) {
  // Stale id on purpose: the saved NAME (Star Citizen) must win over the
  // first-listed Discord window.
  const p2 = buildPicker({ captureSourceId: STALE_ID, captureSourceName: "Star Citizen" });
  const r2 = p2([DISCORD, SC, BROWSER]);
  assert(r2 && r2.id === SC.id, "pick: saved name matches Star Citizen -> picks Star Citizen");
}

// 3. No saved source, Star Citizen present (Discord first): picks Star Citizen.
if (picker) {
  const r3 = picker([DISCORD, SC, BROWSER]);
  assert(r3 && r3.id === SC.id, "pick: no saved source, SC present, Discord first -> picks Star Citizen");
}

// 4. No saved source, Star Citizen absent, Discord first: NO source.
if (picker) {
  const r4 = picker([DISCORD, BROWSER]);
  assert(r4 === null, "pick: no saved source, SC absent, Discord first -> no source (not Discord)");
}

// 5. Stale saved id not in list: SC present -> SC; SC absent -> no source.
if (picker) {
  const p5 = buildPicker({ captureSourceId: STALE_ID, captureSourceName: "Star Citizen" });
  const r5a = p5([DISCORD, SC, BROWSER]);
  assert(r5a && r5a.id === SC.id, "pick: stale saved id, SC present -> picks Star Citizen");
  const p5b = buildPicker({ captureSourceId: STALE_ID, captureSourceName: "" });
  const r5b = p5b([DISCORD, BROWSER]);
  assert(r5b === null, "pick: stale saved id, SC absent -> no source (not Discord)");
}

// 6. (Review correction) Saved id is Discord's current window id, saved name
// is still "Star Citizen", Star Citizen listed: the id's window name does
// not match the saved name, so the id is stale/mismatched — Star Citizen
// wins, never Discord.
if (picker) {
  const p6 = buildPicker({ captureSourceId: DISCORD.id, captureSourceName: "Star Citizen" });
  const r6 = p6([DISCORD, SC, BROWSER]);
  assert(r6 && r6.id === SC.id,
    "pick: saved id reused by Discord, saved name Star Citizen, SC listed -> Star Citizen");
}

// 7. (Review correction) Saved Discord id/name still live while Star Citizen
// is listed: Star Citizen wins (an old auto-saved Discord is not an
// explicit choice and must not keep capture on Discord).
if (picker) {
  const p7a = buildPicker({ captureSourceId: DISCORD.id, captureSourceName: "Discord" });
  const r7a = p7a([DISCORD, SC, BROWSER]);
  assert(r7a && r7a.id === SC.id,
    "pick: saved Discord id/name live, SC listed -> Star Citizen (not Discord)");
  const p7b = buildPicker({ captureSourceId: STALE_ID, captureSourceName: "Discord" });
  const r7b = p7b([DISCORD, SC, BROWSER]);
  assert(r7b && r7b.id === SC.id,
    "pick: saved name Discord (stale id), SC listed -> Star Citizen (not Discord)");
}

// 8. (Wayland correction) The portal share-dialog placeholder is a synthetic
// id, never a real window: with it as the only row it is honored (fresh
// install), and a saved placeholder is kept.
if (picker) {
  const r8a = picker([PORTAL]);
  assert(r8a && r8a.id === PORTAL.id,
    "pick: no saved source, Wayland placeholder only -> placeholder (share dialog kept)");
  const p8b = buildPicker({ captureSourceId: PORTAL.id, captureSourceName: PORTAL.name });
  const r8b = p8b([PORTAL]);
  assert(r8b && r8b.id === PORTAL.id,
    "pick: saved Wayland placeholder still listed -> kept");
}

// 9. (Wayland correction guard) The placeholder exemption never revives a
// first-window fallback: with real windows and no saved source, no Star
// Citizen, there is still NO source.
if (picker) {
  const r9 = picker([DISCORD, BROWSER]);
  assert(r9 === null,
    "pick: real windows only, no saved source, no SC -> still no source");
}

// ---------------------------------------------------------------------------
// ocr.js resolveSourceId (renderer reader start) — same rules
// ---------------------------------------------------------------------------
const ocrSrc = readRepo("src/renderer/ocr.js");
const resolveFnText = extractFunction(
  ocrSrc,
  "async function resolveSourceId(sourceId, sourceName) {",
  "ocr.js resolveSourceId",
);
assert(typeof resolveFnText === "string" && resolveFnText.length > 0, "ocr.js resolveSourceId extracted");

async function buildResolver(sources, listSourcesThrows) {
  const sandbox = {
    window: {
      sentryOverlay: {
        listSources: async () => {
          if (listSourcesThrows) throw new Error("listSources failed (synthetic)");
          return sources;
        },
      },
    },
    rlog: () => {},
  };
  vm.createContext(sandbox);
  return vm.runInContext(
    `(function () { ${resolveFnText}; return resolveSourceId; })()`,
    sandbox,
    { filename: "resolveSourceId.js" },
  );
}

function checkResolve(label, resolver, expectedId) {
  const got = resolver;
  if (got === expectedId) ok(`resolve: ${label}`);
  else fail(`resolve: ${label} (expected ${JSON.stringify(expectedId)}, got ${JSON.stringify(got)})`);
}

(async () => {
  if (resolveFnText) {
    const res = (sourceId, sourceName, sources) =>
      buildResolver(sources, false).then((fn) => fn(sourceId, sourceName));

    // 1. Saved id matches Star Citizen.
    await checkResolve("saved id matches Star Citizen -> its id",
      await res(SC.id, "Star Citizen", [DISCORD, SC, BROWSER]), SC.id);

    // 2. Saved name matches Star Citizen.
    await checkResolve("saved name matches Star Citizen -> its id",
      await res(STALE_ID, "Star Citizen", [DISCORD, SC, BROWSER]), SC.id);

    // 3. No saved source, Star Citizen present (Discord first).
    await checkResolve("no saved source, SC present, Discord first -> SC id",
      await res("", "", [DISCORD, SC, BROWSER]), SC.id);

    // 4. No saved source, Star Citizen absent, Discord first: no source (""),
    // never the Discord id.
    await checkResolve("no saved source, SC absent, Discord first -> empty (not Discord)",
      await res("", "", [DISCORD, BROWSER]), "");

    // 5. Stale saved id, SC present -> SC; SC absent -> empty.
    await checkResolve("stale saved id, SC present -> SC id",
      await res(STALE_ID, "Star Citizen", [DISCORD, SC, BROWSER]), SC.id);
    await checkResolve("stale saved id, SC absent -> empty (not Discord)",
      await res(STALE_ID, "", [DISCORD, BROWSER]), "");

    // 6. (Review correction) Saved id reused by Discord, saved name Star
    // Citizen, SC listed -> SC, never Discord.
    await checkResolve("saved id reused by Discord, saved name Star Citizen, SC listed -> SC id",
      await res(DISCORD.id, "Star Citizen", [DISCORD, SC, BROWSER]), SC.id);

    // 7. (Review correction) Saved Discord id/name live, SC listed -> SC;
    // saved name Discord (stale id), SC listed -> SC.
    await checkResolve("saved Discord id/name live, SC listed -> SC id (not Discord)",
      await res(DISCORD.id, "Discord", [DISCORD, SC, BROWSER]), SC.id);
    await checkResolve("saved name Discord (stale id), SC listed -> SC id (not Discord)",
      await res(STALE_ID, "Discord", [DISCORD, SC, BROWSER]), SC.id);

    // 8. Explicit saved choice honored while Star Citizen is not listed.
    await checkResolve("saved Discord id/name live, SC absent -> Discord id (explicit choice)",
      await res(DISCORD.id, "Discord", [DISCORD, BROWSER]), DISCORD.id);

    // listSources failing keeps the saved id (unchanged behavior; the capture
    // attempt itself then fails and the caller reports the status).
    const keep = await buildResolver([], true)
      .then((fn) => fn(STALE_ID, "Star Citizen"));
    await checkResolve("listSources failed -> keeps saved id", keep, STALE_ID);

    // 9. (Wayland correction) The portal share-dialog placeholder is a
    // synthetic id, never a real window: with it as the only row it is
    // resolved (fresh install), and a saved placeholder is kept.
    await checkResolve("no saved source, Wayland placeholder only -> placeholder id",
      await res("", "", [PORTAL]), PORTAL.id);
    await checkResolve("saved Wayland placeholder still listed -> kept",
      await res(PORTAL.id, PORTAL.name, [PORTAL]), PORTAL.id);

    // 10. (Wayland correction guard) The placeholder exemption never revives
    // a first-window fallback: real windows only, no saved source, no
    // Star Citizen -> still empty.
    await checkResolve("real windows only, no saved source, no SC -> empty",
      await res("", "", [DISCORD, BROWSER]), "");
  }

  // ---------------------------------------------------------------------------
  // Static regression guards
  // ---------------------------------------------------------------------------
  if (pickFnText) {
    assert(!/sources\[0\]/.test(pickFnText),
      "main.js pickCaptureSource has no first-listed-window fallback");
    assert(!/if \(byId\) return byId;/.test(pickFnText),
      "main.js pickCaptureSource no longer returns the saved id unconditionally");
  }
  if (resolveFnText) {
    assert(!/sources\[0\]/.test(resolveFnText),
      "ocr.js resolveSourceId has no first-listed-window fallback");
    assert(!/if \(byId\) return byId/.test(resolveFnText),
      "ocr.js resolveSourceId no longer returns the saved id unconditionally");
  }

  const settingsSrc = readRepo("src/renderer/settings.js");
  const noFirstWindowFallback = !settingsSrc.includes("test(s.name)) || sources[0]");
  assert(noFirstWindowFallback, "settings.js no longer auto-picks (and persists) the first listed window");
  assert(/byId && nameHit\(byId\)/.test(settingsSrc),
    "settings.js refreshSources trusts the saved id only while its name matches the saved name");
  assert(/preferred \|\| byId/.test(settingsSrc) && /preferred \|\| byName/.test(settingsSrc),
    "settings.js refreshSources: a saved other-app source does not beat Star Citizen while it is listed");

  assert(/if \(!wayland && !liveId\)/.test(ocrSrc),
    "ocr.js start() skips the capture when no source resolves");
  assert(/no capture source found — pick one in Options \(Star Citizen, borderless\)/.test(ocrSrc),
    "ocr.js start() throws the pick-a-source status message");

  // Explicit user choice is still honored: while Star Citizen is NOT listed,
  // a saved non-Star-Citizen source in the list is kept (e.g. a user who
  // deliberately captures a second window). While Star Citizen IS listed it
  // wins, because an old auto-saved Discord source cannot be told apart from
  // an explicit choice (review correction, ticket 1411).
  if (picker) {
    const explicit = buildPicker({ captureSourceId: DISCORD.id, captureSourceName: "Discord" });
    const re = explicit([DISCORD, BROWSER]);
    assert(re && re.id === DISCORD.id,
      "pick: explicit saved choice still honored while Star Citizen is not listed");
  }

  // ---------------------------------------------------------------------------
  // settings.js refreshSources (behavioral, Wayland correction)
  // ---------------------------------------------------------------------------
  const settingsFnText = extractFunction(
    settingsSrc,
    "async function refreshSources(opts) {",
    "settings.js refreshSources",
  );
  assert(typeof settingsFnText === "string" && settingsFnText.length > 0,
    "settings.js refreshSources extracted");

  function makeFakeSelect() {
    let inner = "";
    const select = { __value: "" };
    Object.defineProperty(select, "value", {
      get: () => select.__value,
      set: (v) => { select.__value = v; },
    });
    Object.defineProperty(select, "innerHTML", {
      get: () => inner,
      set: (v) => { inner = String(v); },
    });
    Object.defineProperty(select, "selectedOptions", {
      get: () => {
        const opts = [];
        const re = /<option value="([^"]*)">([^<]*)<\/option>/g;
        let m;
        while ((m = re.exec(inner)) !== null) opts.push({ value: m[1], textContent: m[2] });
        const cur = opts.find((o) => o.value === select.__value) || opts[0];
        return cur ? [cur] : [];
      },
    });
    return select;
  }

  async function runRefresh(sources, saved) {
    if (!settingsFnText) return null;
    const persisted = [];
    const state = { settings: { captureSourceId: saved.id, captureSourceName: saved.name } };
    const select = makeFakeSelect();
    const sandbox = {
      $: (id) => (id === "source" ? select : null),
      native: { listSources: async () => sources },
      state,
      persist: async (patch) => { persisted.push(patch); Object.assign(state.settings, patch); },
      isLinuxPlatform: () => true,
      escapeHtml: (s) => String(s),
      paintLinuxSourcePlaceholder: () => {},
      captureSourcesPending: null,
      captureSourcesListed: false,
    };
    vm.createContext(sandbox);
    const fn = vm.runInContext(
      `(function () { ${settingsFnText}; return refreshSources; })()`,
      sandbox,
      { filename: "refreshSources.js" },
    );
    await fn();
    return { select, persisted };
  }

  if (settingsFnText) {
    // W1. Wayland placeholder only, nothing saved: the placeholder must be
    // selected AND persisted (old behavior kept — a fresh Wayland install
    // otherwise has no capture source and the reader refuses to start).
    const w1 = await runRefresh([PORTAL], { id: "", name: "" });
    assert(w1.select.value === PORTAL.id,
      "refreshSources: Wayland placeholder only, nothing saved -> placeholder selected");
    assert(w1.persisted.length === 1
      && w1.persisted[0].captureSourceId === PORTAL.id
      && w1.persisted[0].captureSourceName === PORTAL.name,
      "refreshSources: Wayland placeholder only, nothing saved -> placeholder persisted");

    // W2. Saved placeholder kept (no re-persist of a different value).
    const w2 = await runRefresh([PORTAL], { id: PORTAL.id, name: PORTAL.name });
    assert(w2.select.value === PORTAL.id,
      "refreshSources: saved Wayland placeholder -> kept");
    assert(!w2.persisted.some((p) => p.captureSourceId !== PORTAL.id),
      "refreshSources: saved Wayland placeholder -> nothing else persisted");

    // W3. Real windows (no placeholder), explicit saved Discord honored while
    // Star Citizen is not listed.
    const w3 = await runRefresh([DISCORD, BROWSER], { id: DISCORD.id, name: "Discord" });
    assert(w3.select.value === DISCORD.id,
      "refreshSources: saved Discord, SC absent -> explicit choice kept");

    // W4. Real windows (no placeholder), nothing saved: no selection and no
    // persist — the first-window auto-save stays gone on Windows/X11.
    const w4 = await runRefresh([DISCORD, BROWSER], { id: "", name: "" });
    assert(w4.select.value === "",
      "refreshSources: real windows, nothing saved -> no selection (no first-window auto-pick)");
    assert(w4.persisted.length === 0,
      "refreshSources: real windows, nothing saved -> nothing persisted");

    // W5. Real windows (no placeholder), saved Discord, Star Citizen listed:
    // Star Citizen selected and persisted (review correction, unchanged
    // by the Wayland fix).
    const w5 = await runRefresh([DISCORD, SC, BROWSER], { id: DISCORD.id, name: "Discord" });
    assert(w5.select.value === SC.id,
      "refreshSources: saved Discord, SC listed -> Star Citizen selected");
    assert(w5.persisted.length === 1 && w5.persisted[0].captureSourceId === SC.id
      && w5.persisted[0].captureSourceName === "Star Citizen",
      "refreshSources: saved Discord, SC listed -> Star Citizen persisted");
  }

  if (failCount) {
    console.error(`${failCount} failure(s) in test_capture_source_windows.js`);
    process.exit(1);
  }
  console.log("# done test_capture_source_windows.js");
})().catch((err) => {
  console.error(`FAIL: unhandled error: ${err && (err.stack || err.message)}`);
  process.exit(1);
});
