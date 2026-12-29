// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Exercise the production IPC handlers and renderer functions without starting
// Electron or attaching to a game. Only unrelated desktop services are stubbed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const TelemetryWarnings = require("../src/main/telemetry-warnings");
const toastUI = require("../src/renderer/warning-toasts");
const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
const ui = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.js"), "utf8");
const clone = (x) => JSON.parse(JSON.stringify(x));
function block(src, beginning, ending = "\n}") {
  const start = src.indexOf(beginning);
  const end = src.indexOf(ending, start);
  assert.ok(start >= 0 && end > start, beginning);
  return src.slice(start, end + (ending === "\n}" ? 2 : 0));
}
const none = () => null;
const passthrough = (value) => value;
function start(file) {
  const handlers = {};
  const sent = [];
  const receiver = { isDestroyed: () => false, send: (key, data) => sent.push([key, clone(data)]) };
  const settings = JSON.parse(fs.readFileSync(file, "utf8"));
  settings.gameTelemetryWarnings = TelemetryWarnings.normalizeWarnings(settings.gameTelemetryWarnings);
  const ctx = vm.createContext({
    process: { platform: "win32", env: {} },
    settings,
    TelemetryWarnings,
    TelemetrySettings: require("../src/main/telemetry-settings"),
    TelemetryDiscovery: require("../src/main/telemetry-discovery"),
    SettingsSecurity: require("../src/main/settings-security"),
    SettingsDefaults: require("../src/main/settings-defaults"),
    DevDebug: require("../src/main/dev-debug-defaults"),
    BUILD_CHANNEL: "stable",
    devDebugStoredKeys: new Set(),
    localDebug: () => {},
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
    getUpdateChannel: () => "stable",
    DEFAULT_SETTINGS: {},
    accountBinder: null,
    contactBook: null,
    controlWindow: null,
    settingsWindow: null,
    contactsWindow: null,
    feedWindow: null,
    BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: receiver }] },
    hudDrawerView: { webContents: receiver },
    ipcMain: {
      handle: (name, fn) => {
        handlers[name] = fn;
      },
    },
    gameTelemetrySession: { snapshot: () => ({ state: "off", info: null, challenge: null }) },
    gameTelemetryWarningMonitor: settings.gameTelemetryEnabled
      ? TelemetryWarnings.createWarningMonitor({ book: settings.gameTelemetryWarnings })
      : null,
    gameTelemetryDecoder: null,
    gameTelemetryState: null,
    createGameTelemetryDecoder: require("../src/main/sc-telemetry-wire").createDecoder,
    createTelemetryState: require("../src/main/telemetry-state").createTelemetryState,
    saveSettings: () => fs.writeFileSync(file, JSON.stringify(ctx.settings)),
  });
  for (const name of [
    "clamp",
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
    "linuxFallbackMonitorLabel",
    "updateApplySupported",
    "detectInstallType",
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
    "reloadOverlayChrome",
  ])
    ctx[name] = passthrough;
  for (const fn of [
    "rendererSettings",
    "broadcastSettings",
    "gameTelemetryStatusPayload",
    "gameTelemetryWarningsPayload",
    "myShipPanelStatePayload",
    "ensureGameTelemetryState",
    "onGameTelemetryFrame",
    "observeGameTelemetryWarnings",
    "ensureGameTelemetryWarningMonitor",
    "broadcastGameTelemetryWarnings",
    "broadcastMyShipState",
  ])
    vm.runInContext(block(main, "function " + fn + "("), ctx);
  vm.runInContext(block(main, 'ipcMain.handle("settings:get"', "\n"), ctx);
  vm.runInContext(block(main, 'ipcMain.handle("settings:set"', 'ipcMain.handle("settings:open"'), ctx);
  let change;
  const renderer = vm.createContext({
    state: { settings: clone(handlers["settings:get"]()) },
    window: { SentryWarningToasts: toastUI },
    $: () => ({
      addEventListener: (_, fn) => {
        change = fn;
      },
    }),
    native: {
      setSettings: async (patch) => {
        sent.length = 0;
        const result = clone(handlers["settings:set"]({}, patch));
        assert.equal(sent.length, 2);
        for (const [channel, data] of sent) {
          assert.equal(channel, "settings:changed");
          assert.deepEqual(data, result);
          renderer.state.settings = data;
        }
        assert.deepEqual(clone(handlers["settings:get"]()), result);
        return result;
      },
    },
  });
  for (const fn of [
    "async function persist(",
    "function warningsHelper(",
    "function warningPercent(",
    "function warningBook(",
    "function bindTelemetryWarnings(",
  ]) {
    vm.runInContext(block(ui, fn), renderer);
  }
  renderer.bindTelemetryWarnings();
  return { ctx, renderer, change, sent };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-warning-settings-"));
  const file = path.join(dir, "settings.json");
  try {
    for (const enabled of [false, true]) {
      fs.writeFileSync(
        file,
        JSON.stringify({
          gameTelemetryInstallPath: "",
          gameLogPath: "",
          gameTelemetryEnabled: enabled,
          uiPreviewHud: true,
        }),
      );
      const { ctx, renderer, change, sent } = start(file);
      const check = (id, checked) => change({ target: { dataset: { wtEnabled: id }, checked } });
      const threshold = (id, value) => change({ target: { dataset: { wtThreshold: id }, value } });
      assert.equal(renderer.warningPercent({ kind: "fraction" }, 0.29), 29);
      assert.equal(renderer.warningPercent({ kind: "percent" }, 37), 37);
      const pending = TelemetryWarnings.WARNINGS.map((w) => check(w.id, !w.defaultEnabled));
      await Promise.all([
        ...pending,
        threshold("lowOxygen", "0"),
        threshold("lowHunger", "15"),
        threshold("lowHydrogenFuel", "37"),
        threshold("lowThirst", "80"),
      ]);
      await check("hit", true);
      const expected = TelemetryWarnings.defaultWarnings();
      for (const entry of Object.values(expected)) entry.enabled = !entry.enabled;
      expected.hit.enabled = true;
      expected.lowOxygen.threshold = 0;
      expected.lowHunger.threshold = 0.15;
      expected.lowHydrogenFuel.threshold = 37;
      expected.lowThirst.threshold = 0.8;
      await renderer.native.setSettings({
        opacity: 0.8,
        gameTelemetryWarningState: { toasts: [] },
        gameTelemetryPassphrase: "fixture-ignored",
        gameTelemetryDiscovery: { folder: "fixture-ignored" },
      });
      assert.deepEqual(clone(renderer.warningBook()), expected);
      const disk = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.deepEqual(disk.gameTelemetryWarnings, expected);
      assert.equal("gameTelemetryWarningState" in disk, false);
      assert.ok(!JSON.stringify(disk).includes("fixture-ignored"));
      assert.ok(!JSON.stringify(sent).includes("fixture-ignored"));
      const restarted = start(file);
      assert.deepEqual(clone(restarted.renderer.warningBook()), expected);
      const snapshot = renderer.state.settings.gameTelemetryWarningState;
      if (enabled) assert.deepEqual(snapshot.book, expected);
      else assert.equal(snapshot, null);
      sent.length = 0;
      ctx.onGameTelemetryFrame(Buffer.alloc(0));
      if (enabled) {
        assert.equal(ctx.gameTelemetryDecoder.frameCount, 1);
        assert.ok(sent.some(([key]) => key === "game-telemetry:warnings"));
      } else assert.equal(ctx.gameTelemetryDecoder, null);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log("# done test_telemetry_warning_settings.js");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
