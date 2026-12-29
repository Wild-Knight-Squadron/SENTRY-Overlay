// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// OPT-138-23 (ticket 1095): factory default back end acceptance tests.
// A fake user-data folder holds every allowlisted file plus unrelated
// entries; the plan lists only allowlisted items, runFactoryReset deletes
// exactly those, the refusal guards hold, the settings save is gated by the
// flag, the IPC confirm gate accepts only the exact string, and the relaunch
// options use APPIMAGE when set. No Electron, no real filesystem outside a
// temp directory.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const FR = require("../src/main/factory-reset");

const ALLOWLIST_RELS = FR.DELETABLE.map((row) => row.rel);

function makeFakeUserData(dir) {
  // Every allowlisted item, with some content.
  fs.mkdirSync(path.join(dir, "lookup-cache"), { recursive: true });
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ opacity: 0.9 }));
  fs.writeFileSync(path.join(dir, "contacts.json"), JSON.stringify({ players: [] }));
  fs.writeFileSync(path.join(dir, "gamelog-progress.json"), JSON.stringify({}));
  fs.writeFileSync(path.join(dir, "archive-progress.json"), JSON.stringify({}));
  fs.writeFileSync(path.join(dir, "debug-upload-queue.json"), JSON.stringify([]));
  fs.writeFileSync(path.join(dir, "lookup-cache", "lookups-anon.json"), JSON.stringify({ v: 1, entries: [] }));
  fs.writeFileSync(path.join(dir, "overlay-log.json"), JSON.stringify([]));
  fs.mkdirSync(path.join(dir, "parsepack"), { recursive: true });
  fs.writeFileSync(path.join(dir, "parsepack", "state.json"), JSON.stringify({ hashId: "seed" }));
  // Unrelated entries that must never be listed or deleted.
  fs.mkdirSync(path.join(dir, "unrelated-folder", "nested"), { recursive: true });
  fs.writeFileSync(path.join(dir, "unrelated-folder", "nested", "keep-me.txt"), "keep");
  fs.writeFileSync(path.join(dir, "unrelated-file.txt"), "keep");
}

// OPT-138-23 supervisor fix: an api-cache-shaped stub that recreates its
// lookup-cache file when flush() runs. During a factory reset canPersist
// returns false, so the flush must be a no-op and the folder must stay gone.
function makeDirtyCacheStub(dir, opts) {
  const o = opts || {};
  const canPersistFn = typeof o.canPersist === "function" ? o.canPersist : () => true;
  let dirty = o.dirty !== false;
  function flush() {
    if (!dirty) return;
    dirty = false;
    if (!canPersistFn()) return;
    fs.mkdirSync(path.join(dir, "lookup-cache"), { recursive: true });
    fs.writeFileSync(path.join(dir, "lookup-cache", "lookups-anon.json"), JSON.stringify({ v: 1, entries: [{ exp: 0 }] }));
  }
  return { flush, canPersist: canPersistFn };
}

// ─── plan lists only allowlisted items ───

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fr-plan-"));
  const dir = path.join(root, "userdata");
  fs.mkdirSync(dir);
  makeFakeUserData(dir);

  const plan = FR.planFactoryReset(dir);
  const rels = plan.delete.map((row) => row.rel).sort();
  assert.deepStrictEqual(rels, ALLOWLIST_RELS.slice().sort(),
    "the plan lists exactly the allowlisted items");
  for (const row of plan.delete) {
    assert.ok(typeof row.label === "string" && row.label.length > 0,
      "every planned item has a plain-language label");
    assert.ok(typeof row.bytes === "number" && row.bytes >= 0, "bytes is a number");
    assert.strictEqual(row.exists, true, "every allowlisted item exists in the fake folder");
    assert.ok(!row.rel.includes("/") && !row.rel.includes("\\"), "rel is a single segment");
  }
  // Unrelated entries are never listed.
  assert.ok(!rels.includes("unrelated-file.txt"), "unrelated file not listed");
  assert.ok(!rels.includes("unrelated-folder"), "unrelated folder not listed");
  // keep list is present and mentions the servers.
  assert.ok(Array.isArray(plan.keep) && plan.keep.length > 0, "keep list present");
  assert.ok(plan.keep.some((s) => /SENTRY servers/i.test(s)), "keep mentions the SENTRY servers");

  // A missing allowlisted item is listed with exists:false, bytes 0.
  const dir2 = path.join(root, "empty-userdata");
  fs.mkdirSync(dir2);
  const plan2 = FR.planFactoryReset(dir2);
  assert.strictEqual(plan2.delete.length, ALLOWLIST_RELS.length, "all items listed even when absent");
  for (const row of plan2.delete) {
    assert.strictEqual(row.exists, false, "absent item exists:false");
    assert.strictEqual(row.bytes, 0, "absent item bytes 0");
  }
  fs.rmSync(root, { recursive: true, force: true });
}

// ─── runFactoryReset deletes exactly the planned items ───

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fr-run-"));
  const dir = path.join(root, "userdata");
  fs.mkdirSync(dir);
  makeFakeUserData(dir);

  const plan = FR.planFactoryReset(dir);
  const calls = { relaunch: 0, exit: 0, clearStorage: 0, loginOff: 0 };
  const result = FR.runFactoryReset(plan, {
    userDataDir: dir,
    homeDir: path.join(root, "home"),
    tempRoot: root,
    relaunch: () => { calls.relaunch += 1; },
    exit: () => { calls.exit += 1; },
    clearStorage: () => { calls.clearStorage += 1; },
    setLoginItemOff: () => { calls.loginOff += 1; },
  });

  assert.strictEqual(result.ok, true, "run reports ok");
  assert.deepStrictEqual(result.deleted.sort(), ALLOWLIST_RELS.slice().sort(),
    "exactly the planned items were deleted");
  assert.deepStrictEqual(result.failed, [], "nothing failed");
  assert.strictEqual(calls.relaunch, 1, "relaunch called once");
  assert.strictEqual(calls.exit, 1, "exit called once");
  assert.strictEqual(calls.clearStorage, 1, "session storage cleared once");
  assert.strictEqual(calls.loginOff, 1, "login item turned off once");

  // The allowlisted items are gone.
  for (const rel of ALLOWLIST_RELS) {
    assert.strictEqual(fs.existsSync(path.join(dir, rel)), false,
      "deleted item is gone: " + rel);
  }
  // Unrelated entries survive.
  assert.ok(fs.existsSync(path.join(dir, "unrelated-file.txt")), "unrelated file survives");
  assert.ok(fs.existsSync(path.join(dir, "unrelated-folder", "nested", "keep-me.txt")),
    "unrelated nested file survives");
  fs.rmSync(root, { recursive: true, force: true });
}

// ─── refusal guards ───

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fr-refuse-"));
  const fakeHome = path.join(root, "home");
  fs.mkdirSync(fakeHome);

  // Empty string, filesystem root, home folder, outside the temp root.
  assert.ok(FR.resetSafetyError("", {}), "empty path refused");
  assert.ok(FR.resetSafetyError("/", {}), "filesystem root refused");
  assert.ok(FR.resetSafetyError(fakeHome, { homeDir: fakeHome }), "home folder refused");
  const outside = path.join(os.tmpdir(), "fr-outside-" + Date.now());
  assert.ok(FR.resetSafetyError(outside, { tempRoot: root }), "path outside temp root refused");

  // runFactoryReset refuses the same cases and deletes nothing.
  const calls = { relaunch: 0, exit: 0 };
  const stubDeps = {
    relaunch: () => { calls.relaunch += 1; },
    exit: () => { calls.exit += 1; },
  };
  const r1 = FR.runFactoryReset({ delete: [] }, { ...stubDeps, userDataDir: "", homeDir: fakeHome, tempRoot: root });
  assert.strictEqual(r1.ok, false, "empty path refused by run");
  const r2 = FR.runFactoryReset({ delete: [] }, { ...stubDeps, userDataDir: fakeHome, homeDir: fakeHome, tempRoot: root });
  assert.strictEqual(r2.ok, false, "home folder refused by run");
  assert.strictEqual(calls.relaunch, 0, "no relaunch on refusal");
  assert.strictEqual(calls.exit, 0, "no exit on refusal");
  fs.rmSync(root, { recursive: true, force: true });
}

// ─── the flag gates saveSettings: settings.json is not rewritten ───

{
  // Slice saveSettings out of main.js and run it in a vm with a stubbed fs,
  // proving the factoryResetting flag makes it a no-op.
  const mainJs = fs.readFileSync(path.join(__dirname, "..", "src/main/main.js"), "utf8");
  const start = mainJs.indexOf("function saveSettings() {");
  assert.ok(start >= 0, "saveSettings found in main.js");
  const end = mainJs.indexOf("\nfunction ", start + 1);
  assert.ok(end > start, "end of saveSettings found");
  const slice = mainJs.slice(start, end);
  assert.ok(/factoryResetting/.test(slice), "saveSettings checks the factoryResetting flag");

  const writes = [];
  const sandbox = {
    factoryResetting: false,
    settings: { opacity: 0.9 },
    fs: {
      mkdirSync: () => {},
      writeFileSync: (p, data) => { writes.push(String(p)); },
    },
    app: { getPath: () => "/fake/userdata" },
    path: { join: (a, b) => path.join(a, b) },
    console: { error: () => {} },
    persistableSettings: () => ({ opacity: 0.9 }),
    settingsPath: () => "/fake/userdata/settings.json",
  };
  vm.createContext(sandbox);
  vm.runInContext(slice + "\nthis.saveSettings = saveSettings;", sandbox);
  sandbox.saveSettings();
  assert.strictEqual(writes.length, 1, "normal save writes settings.json");
  sandbox.factoryResetting = true;
  sandbox.saveSettings();
  assert.strictEqual(writes.length, 1, "flagged save writes nothing (settings.json not recreated)");
}

// ─── IPC confirm gate: only the exact string ───

{
  const mainJs = fs.readFileSync(path.join(__dirname, "..", "src/main/main.js"), "utf8");
  assert.ok(/factoryReset:plan/.test(mainJs), "factoryReset:plan handler registered");
  assert.ok(/factoryReset:run/.test(mainJs), "factoryReset:run handler registered");

  // Slice the runFactoryReset wrapper out of main.js and drive it.
  const start = mainJs.indexOf("function runFactoryReset(args) {");
  assert.ok(start >= 0, "runFactoryReset wrapper found");
  const end = mainJs.indexOf("\nfunction ", start + 1);
  const slice = mainJs.slice(start, end);

  const appPath = path.join(os.tmpdir(), "fr-ipc-" + Date.now());
  const userdata = path.join(appPath, "userdata");
  fs.mkdirSync(userdata, { recursive: true });
  makeFakeUserData(userdata);

  const relaunchCalls = [];
  const sandbox = {
    app: {
      getPath: (name) => (name === "userData" ? userdata : path.join(appPath, "home")),
      relaunch: (opts) => { relaunchCalls.push(opts); },
      exit: () => {},
      setLoginItemSettings: () => {},
    },
    FactoryReset: FR,
    fs,
    path,
    session: { defaultSession: { clearStorageData: () => {} } },
    overlayLogs: { setPersistAllowed: () => {} },
    apiCache: { flush: () => {} },
    contactBook: null,
    console: { error: () => {} },
    process: { env: {}, argv: [] },
  };
  vm.createContext(sandbox);
  vm.runInContext(slice + "\nthis.runFactoryReset = runFactoryReset;", sandbox);

  // Wrong or missing confirm: rejected, nothing deleted.
  const bad1 = sandbox.runFactoryReset({});
  assert.strictEqual(bad1.ok, false, "missing confirm rejected");
  const bad2 = sandbox.runFactoryReset({ confirm: "factory default" });
  assert.strictEqual(bad2.ok, false, "lowercase confirm rejected");
  const bad3 = sandbox.runFactoryReset({ confirm: " FACTORY DEFAULT " });
  assert.strictEqual(bad3.ok, false, "padded confirm rejected");
  assert.ok(fs.existsSync(path.join(userdata, "settings.json")), "nothing deleted on a bad confirm");

  // Exact confirm: accepted, items deleted.
  const good = sandbox.runFactoryReset({ confirm: FR.CONFIRM_STRING });
  assert.strictEqual(good.ok, true, "exact confirm accepted");
  assert.deepStrictEqual(good.deleted.sort(), ALLOWLIST_RELS.slice().sort(),
    "exact confirm deletes the planned items");
  assert.strictEqual(fs.existsSync(path.join(userdata, "settings.json")), false,
    "settings.json deleted after the wipe");
  fs.rmSync(appPath, { recursive: true, force: true });
}

// ─── OPT-138-23 supervisor fix: lookup-cache stays gone after the wipe ───

// The defect: runFactoryReset deleted lookup-cache, then beforeRestart called
// apiCache.flush(), which recreated lookup-cache/<user>.json when the cache
// was dirty, so the wipe was not complete. The fix gives createApiCache a
// canPersist hook (main.js wires canPersist: () => !factoryResetting) and the
// reset sets the flag BEFORE deleting. This test drives the real runFactoryReset
// wrapper with a dirty-cache stub whose flush is gated by the same flag, then
// asserts lookup-cache does not exist afterwards - including after the restart
// hooks (beforeRestart, clearStorage, setLoginItemOff, relaunch, exit) run.

{
  const mainJs = fs.readFileSync(path.join(__dirname, "..", "src/main/main.js"), "utf8");

  // The real wiring: main.js creates apiCache with canPersist: () => !factoryResetting.
  assert.ok(/canPersist:\s*\(\)\s*=>\s*!factoryResetting/.test(mainJs),
    "main.js wires apiCache canPersist to the factoryResetting flag");

  // The reset module runs onResetStart BEFORE deleting.
  const frSrc = fs.readFileSync(path.join(__dirname, "..", "src/main/factory-reset.js"), "utf8");
  assert.ok(/onResetStart/.test(frSrc), "factory-reset.js has an onResetStart hook");
  const onResetStartIdx = frSrc.indexOf("onResetStart");
  const deleteLoopIdx = frSrc.indexOf("for (const item of items)");
  assert.ok(onResetStartIdx >= 0 && deleteLoopIdx > onResetStartIdx,
    "onResetStart runs before the delete loop");

  // main.js sets the flag before calling FactoryReset.runFactoryReset.
  const wrapperStart = mainJs.indexOf("function runFactoryReset(args) {");
  assert.ok(wrapperStart >= 0, "runFactoryReset wrapper found");
  const wrapperSlice = mainJs.slice(wrapperStart);
  const flagIdx = wrapperSlice.indexOf("factoryResetting = true");
  const runIdx = wrapperSlice.indexOf("FactoryReset.runFactoryReset");
  assert.ok(flagIdx >= 0 && runIdx > flagIdx,
    "main.js sets factoryResetting before calling runFactoryReset");

  // Drive the wrapper with a dirty-cache stub gated by the flag.
  const appPath = path.join(os.tmpdir(), "fr-cache-" + Date.now());
  const userdata = path.join(appPath, "userdata");
  fs.mkdirSync(userdata, { recursive: true });
  makeFakeUserData(userdata);

  // A flag that the stub reads; main.js's wrapper sets it via onResetStart.
  let resetFlag = false;
  const dirtyCache = makeDirtyCacheStub(userdata, {
    dirty: true,
    canPersist: () => !resetFlag,
  });

  const relaunchCalls = [];
  const beforeRestartCalls = [];
  const sandbox = {
    app: {
      getPath: (name) => (name === "userData" ? userdata : path.join(appPath, "home")),
      relaunch: (opts) => { relaunchCalls.push(opts); },
      exit: () => {},
      setLoginItemSettings: () => {},
    },
    FactoryReset: FR,
    fs,
    path,
    session: { defaultSession: { clearStorageData: () => {} } },
    overlayLogs: { setPersistAllowed: (allowed) => { if (!allowed) resetFlag = true; } },
    apiCache: dirtyCache,
    contactBook: null,
    console: { error: () => {} },
    process: { env: {}, argv: [] },
  };
  vm.createContext(sandbox);
  // Inject the flag into the sliced wrapper's scope. The wrapper slice must
  // stop before the next top-level function so it does not drag in unrelated
  // code (createHistoryLane etc.) that the sandbox does not stub.
  vm.runInContext("var factoryResetting = false;", sandbox);
  const wrapperEnd = mainJs.indexOf("\nfunction ", wrapperStart + 1);
  assert.ok(wrapperEnd > wrapperStart, "end of runFactoryReset wrapper found");
  const wrapperBody = mainJs.slice(wrapperStart, wrapperEnd);
  vm.runInContext(wrapperBody + "\nthis.runFactoryReset = runFactoryReset;", sandbox);

  // The stub starts dirty; flush would recreate lookup-cache if allowed.
  assert.ok(fs.existsSync(path.join(userdata, "lookup-cache")), "lookup-cache exists before the wipe");

  const good = sandbox.runFactoryReset({ confirm: FR.CONFIRM_STRING });
  assert.strictEqual(good.ok, true, "wipe accepted");

  // The flag is set (overlayLogs.setPersistAllowed(false) ran).
  assert.strictEqual(resetFlag, true, "reset flag set before the wipe");

  // lookup-cache does not exist after the wipe and the restart hooks.
  assert.strictEqual(fs.existsSync(path.join(userdata, "lookup-cache")), false,
    "lookup-cache does not exist after runFactoryReset plus the restart hooks");

  // The flush was called but did not recreate the folder (canPersist vetoed it).
  // Simulate the will-quit hook calling flush again.
  dirtyCache.flush();
  assert.strictEqual(fs.existsSync(path.join(userdata, "lookup-cache")), false,
    "a later flush still does not recreate lookup-cache during a reset");

  fs.rmSync(appPath, { recursive: true, force: true });
}

// ─── createApiCache canPersist hook (api-cache.js unit) ───

{
  const { createApiCache } = require("../src/main/api-cache");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fr-cache-unit-"));
  const dir = path.join(root, "lookup-cache");
  fs.mkdirSync(dir);

  // With canPersist false, put() marks dirty but saveNow() refuses to write.
  let allowed = false;
  const cache = createApiCache({ dir, canPersist: () => allowed, publicTtlMs: 60000 });
  cache.put("/api/v1/citizens/abc", { ok: true, status: 200, data: { name: "SynthPilotA" } });
  cache.flush();
  assert.strictEqual(fs.readdirSync(dir).length, 0, "canPersist false blocks the save");

  // With canPersist true, the save goes through.
  allowed = true;
  cache.put("/api/v1/citizens/abc", { ok: true, status: 200, data: { name: "SynthPilotA" } });
  cache.flush();
  assert.ok(fs.readdirSync(dir).length > 0, "canPersist true allows the save");

  fs.rmSync(root, { recursive: true, force: true });
}

// ─── relaunch options use APPIMAGE when set ───

{
  const withImage = FR.relaunchOptions({ APPIMAGE: "/opt/sentry-overlay.AppImage" }, ["/opt/sentry-overlay.AppImage", "--flag"]);
  assert.strictEqual(withImage.execPath, "/opt/sentry-overlay.AppImage", "AppImage execPath used");
  assert.deepStrictEqual(withImage.args, ["--flag"], "AppImage args are argv.slice(1)");

  const without = FR.relaunchOptions({}, ["/usr/bin/sentry-overlay"]);
  assert.deepStrictEqual(without, {}, "no APPIMAGE means default relaunch options");

  const relative = FR.relaunchOptions({ APPIMAGE: "relative/path" }, []);
  assert.deepStrictEqual(relative, {}, "a non-absolute APPIMAGE is ignored");
}

console.log("# done test_factory_reset.js");
