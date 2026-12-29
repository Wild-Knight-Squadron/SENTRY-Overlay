// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* DEV-NEXT-DBG-1: development builds default local debug logging and the
 * three SENTRY debug uploads on; a stored user choice (true or false) always
 * wins; stable stays off; effective defaults are never written into
 * settings.json as if the user chose them. Star Citizen telemetry defaults
 * are unchanged and never uploaded or shared. Synthetic fixtures only. */

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const DevDebug = require("../src/main/dev-debug-defaults");
const SettingsDefaults = require("../src/main/settings-defaults");
const { writeBuildInfo } = require("./write-build-info");

const KEYS = ["localDebugLogging", "gameLogDebugForward", "parsepackUnknownsForward", "forwardClientLogs"];
const TELEMETRY_KEYS = ["healthTelemetry", "telemetryExtra", "telemetrySessionCheck"];

/* ---- 1. build-info writer: channel development only with the env marker ---- */
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "devdbg-buildinfo-"));
  process.env.SENTRY_BUILD_CHANNEL = "development";
  writeBuildInfo(tmp);
  let info = JSON.parse(fs.readFileSync(path.join(tmp, "build-info.json"), "utf8"));
  assert.strictEqual(info.channel, "development", "env marker yields channel development");
  delete process.env.SENTRY_BUILD_CHANNEL;
  writeBuildInfo(tmp);
  info = JSON.parse(fs.readFileSync(path.join(tmp, "build-info.json"), "utf8"));
  assert.strictEqual(info.channel, "stable", "unset env keeps channel stable");
  process.env.SENTRY_BUILD_CHANNEL = "testing";
  writeBuildInfo(tmp);
  info = JSON.parse(fs.readFileSync(path.join(tmp, "build-info.json"), "utf8"));
  assert.strictEqual(info.channel, "stable", "any other env value keeps channel stable");
  delete process.env.SENTRY_BUILD_CHANNEL;
  fs.rmSync(tmp, { recursive: true });
}

/* ---- 2. effective default matrix ---- */
function effective(parsed, buildChannel, updateChannel) {
  return DevDebug.effectiveValues(parsed, DevDebug.isDevelopmentMode({ buildChannel, updateChannel }));
}
{
  // Development build -> on by default (channel selection irrelevant).
  const dev = effective({}, "development", "stable");
  for (const key of KEYS) assert.strictEqual(dev[key], true, `dev build: ${key} on by default`);

  // Development release channel on a stable build -> on by default.
  const testing = effective({}, "stable", "testing");
  for (const key of KEYS) assert.strictEqual(testing[key], true, `testing channel: ${key} on by default`);

  // Stable build on the Stable channel -> unchanged, all off.
  const stable = effective({}, "stable", "stable");
  for (const key of KEYS) assert.strictEqual(stable[key], false, `stable: ${key} off by default`);

  // Stored false wins in development mode.
  const storedFalse = { localDebugLogging: false, gameLogDebugForward: false, parsepackUnknownsForward: false, forwardClientLogs: false };
  const devStoredFalse = effective(storedFalse, "development", "testing");
  for (const key of KEYS) assert.strictEqual(devStoredFalse[key], false, `stored false wins: ${key} stays off`);

  // Stored true wins on stable.
  const storedTrue = { localDebugLogging: true, gameLogDebugForward: true, parsepackUnknownsForward: true, forwardClientLogs: true };
  const stableStoredTrue = effective(storedTrue, "stable", "stable");
  for (const key of KEYS) assert.strictEqual(stableStoredTrue[key], true, `stored true wins: ${key} stays on`);

  // Switching from Development release back to Stable: keys the user never
  // stored (absent from the file) go back to the stable defaults (off).
  const switchedBack = effective({}, "stable", "stable");
  for (const key of KEYS) assert.strictEqual(switchedBack[key], false, `testing -> stable: unstored ${key} back to off`);
}

/* ---- 3. Star Citizen telemetry defaults unchanged ---- */
{
  for (const key of TELEMETRY_KEYS) {
    assert.ok(!DevDebug.DEV_DEBUG_KEYS.includes(key), `${key} is not a dev-debug key`);
  }
  for (const [parsed, bc, uc] of [[{}, "development", "testing"], [{ localDebugLogging: false }, "stable", "stable"]]) {
    const vals = effective(parsed, bc, uc);
    for (const key of TELEMETRY_KEYS) assert.ok(!(key in vals), `${key} never touched by the dev-debug defaults`);
  }
  const mainJs = read("src/main/main.js");
  for (const key of TELEMETRY_KEYS) {
    assert.ok(new RegExp(`^\\s+${key}: false,`, "m").test(mainJs), `main.js DEFAULT_SETTINGS keeps ${key} off`);
  }
  const stayOff = SettingsDefaults.STAY_OFF;
  for (const key of TELEMETRY_KEYS) assert.ok(stayOff.includes(key), `settings-defaults STAY_OFF still lists ${key}`);
  const moduleExports = Object.keys(DevDebug);
  for (const key of TELEMETRY_KEYS) assert.ok(!moduleExports.includes(key), `module does not export a default for ${key}`);
}

/* ---- 4. effective defaults are never persisted as user choices ---- */
{
  // Dev mode, fresh file: settings go on, but the persisted copy drops them.
  const settings = {};
  const applied = DevDebug.applyDefaults(settings, {}, true);
  assert.deepStrictEqual(applied.slice().sort(), KEYS.slice().sort(), "fresh dev file: all four take the on default");
  for (const key of KEYS) assert.strictEqual(settings[key], true);
  const out = { ...settings };
  DevDebug.stripUnstored(out, DevDebug.storedKeys({}));
  for (const key of KEYS) assert.ok(!(key in out), `unstorable ${key} is not written into the settings file`);

  // Stored false stays a stored choice and is persisted.
  const parsed = { localDebugLogging: false };
  const settings2 = {};
  DevDebug.applyDefaults(settings2, parsed, true);
  assert.strictEqual(settings2.localDebugLogging, false, "stored false wins over the dev default");
  const out2 = { ...settings2 };
  DevDebug.stripUnstored(out2, DevDebug.storedKeys(parsed));
  assert.strictEqual(out2.localDebugLogging, false, "stored choice stays in the settings file");
  for (const key of KEYS) {
    if (key === "localDebugLogging") continue;
    assert.ok(!(key in out2), `unstorable ${key} still not written`);
  }

  // main.js wiring: persistableSettings strips, settings:set marks explicit patches.
  const mainJs = read("src/main/main.js");
  assert.ok(/const DevDebug = require\("\.\/dev-debug-defaults"\)/.test(mainJs), "main.js loads the dev-debug defaults module");
  assert.ok(/DevDebug\.readBuildChannel\(/.test(mainJs), "main.js reads the build channel from build-info.json");
  assert.ok(/devDebugStoredKeys = DevDebug\.storedKeys\(parsed\);/.test(mainJs), "loadSettings records the stored keys from the file");
  assert.ok(/DevDebug\.applyDefaults\(settings, parsed, DevDebug\.isDevelopmentMode\(/.test(mainJs), "loadSettings applies the effective defaults");
  assert.ok(/DevDebug\.stripUnstored\(out, devDebugStoredKeys\);/.test(mainJs), "persistableSettings never writes unstored defaults");
  assert.ok(/devDebugStoredKeys\.add\(key\)/.test(mainJs), "settings:set marks explicitly patched keys as user choices");
  assert.ok(/function localDebug\(source, message\)/.test(mainJs), "main.js has the localDebug helper");
  assert.ok(/localDebug\("reader",/.test(mainJs), "reader passes are debug-logged");
  assert.ok(/localDebug\("settings",/.test(mainJs), "settings changes are debug-logged");
  assert.ok(/localDebug\("window",/.test(mainJs), "window lifecycle is debug-logged");
  assert.ok(/updater\.onDebug = \(message\) => localDebug\("updater", message\);/.test(mainJs), "updater decisions are debug-logged through localDebug");
  const updaterJs = read("src/main/updater.js");
  assert.ok(/this\.onDebug = null;/.test(updaterJs), "updater exposes the optional onDebug hook");
  assert.ok(/this\.debug\("update check started"\)/.test(updaterJs), "updater check start is debug-logged");
  assert.ok(/auto-apply decision:/.test(updaterJs), "updater apply decision is debug-logged");
}

/* ---- 5. disclosure in the warning, docs and changelog ---- */
{
  const html = read("src/renderer/settings.html");
  const warnTag = html.match(/<p[^>]*id="dev-release-warning"[^>]*>[\s\S]*?<\/p>/);
  assert.ok(warnTag, "development release warning element exists");
  const text = warnTag[0];
  assert.ok(/may not be stable or have passed a complete security or legal review/.test(text), "warning keeps the stability, security and legal sentence");
  assert.ok(/local debug logging/i.test(text), "warning discloses local debug logging");
  assert.ok(/debug uploads to SENTRY/i.test(text), "warning discloses debug uploads to SENTRY");
  assert.ok(/Options/i.test(text), "warning points to Options for turning them off");

  const usage = read("docs/USAGE.md");
  assert.ok(/local debug logging/i.test(usage), "USAGE.md mentions local debug logging");
  assert.ok(/debug uploads/i.test(usage), "USAGE.md mentions debug uploads");

  const changelog = read("CHANGELOG.md");
  const top = changelog.slice(0, changelog.indexOf("## 0.1.138"));
  assert.ok(top, "changelog top section (0.1.139) present");
  assert.ok(/local debug logging/i.test(top), "changelog top section discloses local debug logging");
  assert.ok(/debug uploads/i.test(top), "changelog top section discloses debug uploads");

  const privacy = require("../src/renderer/data-privacy.js");
  const row = privacy.DEBUG_CARDS.find((c) => c.setting === "localDebugLogging");
  assert.ok(row, "Data & Privacy has a localDebugLogging toggle row");
  assert.ok(row.title && row.what, "localDebugLogging row has title and text");
}

/* ---- 6. the debug-log gate and the local log accept debug lines ---- */
{
  assert.strictEqual(DevDebug.shouldDebugLog({ localDebugLogging: true }), true, "gate open for stored true");
  assert.strictEqual(DevDebug.shouldDebugLog({ localDebugLogging: false }), false, "gate closed for stored false");
  assert.strictEqual(DevDebug.shouldDebugLog({}), false, "gate closed when unset");
  assert.strictEqual(DevDebug.shouldDebugLog(null), false, "gate closed for null");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "devdbg-logs-"));
  const origLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "electron") {
      return { app: { getVersion: () => "0.0.0-test", getPath: () => tmp, quit: () => {} } };
    }
    return origLoad.apply(this, arguments);
  };
  const overlayLogs = require("../src/main/logs");
  Module._load = origLoad;
  overlayLogs.push("debug", "reader", "local debug line (synthetic)");
  const line = overlayLogs.snapshot().slice(-1)[0];
  assert.strictEqual(line.level, "debug", "local log stores the debug level");
  assert.strictEqual(line.source, "reader");
  fs.rmSync(tmp, { recursive: true });
}

/* ---- 8. live settings:set channel switch on a stable build (supervisor
 * review of hand-in 4839): the in-memory dev-debug keys must follow an
 * updateChannel flip without a restart, stored user choices stay untouched,
 * and unstored keys are still never written into the settings file. ---- */
{
  const mainJs = read("src/main/main.js");
  const vm = require("vm");
  const { getUpdateChannel } = require("../src/main/updater-lib");
  const passthrough = (v) => v;
  const none = () => null;

  function sliceBlock(beginning, ending) {
    const start = mainJs.indexOf(beginning);
    assert.ok(start >= 0, `block anchor found: ${beginning}`);
    const end = mainJs.indexOf(ending, start);
    assert.ok(end > start, `block end found for ${beginning}`);
    return mainJs.slice(start, end);
  }

  // The real production handlers (settings:set + persistableSettings), the
  // same way test_telemetry_warning_settings.js drives them.
  function harness(buildChannel) {
    const handlers = {};
    const savedFiles = [];
    const ctx = {
      settings: {},
      process: { env: {} },
      DevDebug,
      BUILD_CHANNEL: buildChannel,
      devDebugStoredKeys: new Set(),
      localDebug: () => {},
      getUpdateChannel,
      SettingsSecurity: require("../src/main/settings-security"),
      SettingsDefaults: require("../src/main/settings-defaults"),
      TelemetryWarnings: require("../src/main/telemetry-warnings"),
      TelemetrySettings: require("../src/main/telemetry-settings"),
      TelemetryDiscovery: require("../src/main/telemetry-discovery"),
      IntelGate: require("../src/main/intel-gate"),
      ContactModel: require("../src/renderer/contact-model"),
      ContactViews: require("../src/renderer/contact-views"),
      BriefFields: require("../src/renderer/brief-fields"),
      HudLayout: require("../src/renderer/hud-layout"),
      WindowPolicy: require("../src/main/window-policy"),
      ArchiveReader: { clampWeeks: passthrough },
      GameWindow: {
        clampHudEnabled: passthrough,
        clampFeedTtl: passthrough,
        hudAttachSupported: none,
        hudOverlaySupported: none,
        hudAttachHint: none,
      },
      DEFAULT_SETTINGS: {},
      accountBinder: null,
      contactBook: null,
      controlWindow: null,
      settingsWindow: null,
      contactsWindow: null,
      feedWindow: null,
      hudDrawerView: null,
      BrowserWindow: { getAllWindows: () => [] },
      ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
      saveSettings: () => { savedFiles.push(ctx.persistableSettings()); },
      gameTelemetrySession: { snapshot: () => ({ state: "off", info: null, challenge: null }) },
      gameTelemetryWarningMonitor: null,
      gameTelemetryDecoder: null,
      gameTelemetryState: null,
    };
    for (const name of [
      "clamp",
      "linuxFallbackMonitorLabel",
      "updateApplySupported",
      "detectInstallType",
      "normalizeSharedOrigins",
      "normalizeSharerFilters",
      "normalizeOrgCascades",
      "normalizeKnownSharers",
      "normalizeCollapsed",
      "normalizeValves",
      "normalizeChatRegion",
      "normalizeSlots",
      "clampMaxInflight",
      "normalizeDrawerSide",
      "applyPrivacyOptOuts",
      "syncArchiveReader",
      "applyClickThrough",
      "applyAlwaysOnTopAll",
      "applyLoginItem",
      "applyGameLogTail",
      "applyIntelStreamLoop",
      "registerOverlayHotkeys",
      "applyGameTelemetrySwitch",
      "applyGameHudEnabled",
      "broadcastOverlayConfig",
      "broadcastContacts",
      "broadcastSettings",
      "reloadOverlayChrome",
      "refreshGameTelemetryPath",
      "ensureDrawerFits",
      "layoutHudDrawer",
      "rendererSettings",
    ]) ctx[name] = passthrough;
    ctx.hudDrawerName = "";
    // persistableSettings is sliced so the persistence guard is exercised.
    const persistStart = mainJs.indexOf("function persistableSettings() {");
    assert.ok(persistStart >= 0, "persistableSettings block found");
    let depth = 0;
    let persistEnd = -1;
    for (let i = mainJs.indexOf("{", persistStart); i < mainJs.length; i++) {
      if (mainJs[i] === "{") depth++;
      if (mainJs[i] === "}") depth--;
      if (depth === 0) { persistEnd = i + 1; break; }
    }
    assert.ok(persistEnd > persistStart, "persistableSettings block closes");
    vm.createContext(ctx);
    vm.runInContext(mainJs.slice(persistStart, persistEnd), ctx);
    vm.runInContext(sliceBlock('ipcMain.handle("settings:set"', 'ipcMain.handle("settings:open"'), ctx);
    const set = handlers["settings:set"];
    assert.ok(typeof set === "function", "settings:set handler registered");
    return { ctx, set, savedFiles };
  }

  // Stable build, nothing stored: start on Stable.
  const h = harness("stable");

  // Stable -> Development release: unstored keys turn ON live.
  h.set({}, { updateChannel: "testing" });
  for (const key of KEYS) {
    assert.strictEqual(h.ctx.settings[key], true, `stable -> testing: ${key} on without a restart`);
  }
  const savedAfterOn = h.savedFiles[h.savedFiles.length - 1];
  for (const key of KEYS) assert.ok(!(key in savedAfterOn), `persisted copy omits unstored ${key}`);

  // An explicit stored choice wins across both flips.
  h.set({}, { localDebugLogging: false, forwardClientLogs: true });
  assert.strictEqual(h.ctx.devDebugStoredKeys.has("localDebugLogging"), true, "stored localDebugLogging tracked");
  assert.strictEqual(h.ctx.devDebugStoredKeys.has("forwardClientLogs"), true, "stored forwardClientLogs tracked");
  h.set({}, { updateChannel: "stable" });
  assert.strictEqual(h.ctx.settings.localDebugLogging, false, "stored false survives the switch back to Stable");
  assert.strictEqual(h.ctx.settings.forwardClientLogs, true, "stored true survives the switch back to Stable");
  for (const key of KEYS) {
    if (key === "localDebugLogging" || key === "forwardClientLogs") continue;
    assert.strictEqual(h.ctx.settings[key], false, `testing -> stable: unstored ${key} back to off`);
  }

  // Development release -> Stable again with the stored choices present.
  h.set({}, { updateChannel: "testing" });
  assert.strictEqual(h.ctx.settings.localDebugLogging, false, "stored false stays off in development mode");
  assert.strictEqual(h.ctx.settings.forwardClientLogs, true, "stored true stays on in development mode");
  h.set({}, { updateChannel: "stable" });
  assert.strictEqual(h.ctx.settings.localDebugLogging, false, "stored false stays off on Stable");
  assert.strictEqual(h.ctx.settings.forwardClientLogs, true, "stored true stays on on Stable");

  // The persisted copy after the last save still omits every unstored key.
  const lastSaved = h.savedFiles[h.savedFiles.length - 1];
  assert.strictEqual(lastSaved.localDebugLogging, false, "stored choice is persisted");
  assert.strictEqual(lastSaved.forwardClientLogs, true, "stored choice is persisted");
  for (const key of KEYS) {
    if (key === "localDebugLogging" || key === "forwardClientLogs") continue;
    assert.ok(!(key in lastSaved), `unstored ${key} never reaches the settings file`);
  }

  // A development build ignores the channel: keys stay on regardless.
  const hd = harness("development");
  hd.set({}, { updateChannel: "stable" });
  for (const key of KEYS) {
    assert.strictEqual(hd.ctx.settings[key], true, `dev build: ${key} on even on the Stable channel`);
  }

  // Star Citizen telemetry keys are never touched by the live switch. The
  // generic settings normalizer writes every boolean key into settings,
  // so assert the value stays at its off default (never ON through the
  // switch) and that the persisted copy still carries it only as a plain
  // off default - it is not a dev-debug key.
  for (const key of TELEMETRY_KEYS) {
    assert.strictEqual(h.ctx.settings[key], false, `${key} keeps its off default through the live switch`);
  }
}


/* ---- 7. build channel reader ---- */
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "devdbg-ch-"));
  const devFile = path.join(tmp, "dev.json");
  fs.writeFileSync(devFile, JSON.stringify({ channel: "development" }), "utf8");
  const stableFile = path.join(tmp, "stable.json");
  fs.writeFileSync(stableFile, JSON.stringify({ channel: "stable" }), "utf8");
  const junkFile = path.join(tmp, "junk.json");
  fs.writeFileSync(junkFile, "not json", "utf8");

  assert.strictEqual(DevDebug.readBuildChannel([devFile]), "development", "development marker reads development");
  assert.strictEqual(DevDebug.readBuildChannel([stableFile]), "stable", "stable marker reads stable");
  assert.strictEqual(DevDebug.readBuildChannel([junkFile, devFile]), "development", "unreadable file falls through to the next candidate");
  assert.strictEqual(DevDebug.readBuildChannel([path.join(tmp, "missing.json")]), "stable", "missing file keeps the safe stable default");
  assert.strictEqual(DevDebug.readBuildChannel([]), "stable", "no candidates keep the safe stable default");
  fs.rmSync(tmp, { recursive: true });
}

console.log("dev build debug defaults: build-info marker, matrix, telemetry unchanged, persistence guard, disclosure, wiring ok");
console.log("# done test_dev_build_debug_logging.js");
