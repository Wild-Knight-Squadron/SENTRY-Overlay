// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// This preload runs in sandboxed windows (the Data Flow pop-out and the
// sub-group pop-out use sandbox: true). A sandboxed preload cannot require
// local files, so the shared bridge is inlined here instead of loading
// ./preload-shared. Keep this file's API surface in sync with
// preload-shared.js; scripts/test_data_flow_popout_sandbox.js asserts the two
// expose the same API surface.

const { contextBridge, ipcRenderer } = require("electron");

function installTypeInfo() {
  if (process.sandboxed) {
    return { installType: "", updateApplySupportedFn: () => false };
  }
  const InstallType = require("./install-type");
  return {
    installType: InstallType.detectInstallType(),
    updateApplySupportedFn: InstallType.updateApplySupported,
  };
}

function createSentryOverlayApi() {
  const { installType, updateApplySupportedFn } = installTypeInfo();
  return {
    platform: process.platform,
    installType,
    hudAttachSupported: process.platform === "win32",
    updateApplySupported: updateApplySupportedFn(undefined, installType),
    getSettings: () => ipcRenderer.invoke("settings:get"),
    setSettings: (patch) => ipcRenderer.invoke("settings:set", patch),
    // 0.1.138 (OPT-138-06): the shared overlay-settings model.
    getOverlayConfig: () => ipcRenderer.invoke("overlayConfig:get"),
    patchOverlayConfig: (patch) => ipcRenderer.invoke("overlayConfig:patch", patch),
    // 0.1.139 (REP-139-35 + REP-139-37, joined in ): community reputation
    // lookup. ONE key (a later duplicate would silently win and send the
    // other shape). Accepts an array of { type, id } targets (Contacts tiles /
    // citizen brief, REP-139-37) or bare handle strings (reader name tags,
    // REP-139-35) and always sends the canonical array of { type, id } the
    // single reputation:lookup handler understands. One batch call per pass
    // or per visible page; inert while the feature is off (the main-process
    // client answers every target unavailable).
    reputationLookup: (input) => {
      const raw = Array.isArray(input) ? input : [];
      const targets = [];
      for (const item of raw) {
        if (typeof item === "string" || typeof item === "number") {
          targets.push({ type: "citizen", id: item });
        } else if (item && typeof item === "object" && item.id != null && String(item.id).trim()) {
          targets.push({ type: item.type === "org" ? "org" : (item.type || "citizen"), id: item.id });
        }
      }
      return ipcRenderer.invoke("reputation:lookup", targets);
    },
    onOverlayConfig: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("overlayConfig:changed", wrapped);
      return () => ipcRenderer.removeListener("overlayConfig:changed", wrapped);
    },
    openSettings: (tab) => ipcRenderer.invoke("settings:open", tab),
    onSettingsTab: (handler) => {
      const wrapped = (_event, tab) => handler(tab);
      ipcRenderer.on("settings:tab", wrapped);
      return () => ipcRenderer.removeListener("settings:tab", wrapped);
    },
    closeSettings: () => ipcRenderer.invoke("settings:close"),
    openNotices: () => ipcRenderer.invoke("about:open-notices"),
    fitSettings: (size) => ipcRenderer.invoke("settings:fit", size),
    openSearch: () => ipcRenderer.invoke("search:open"),
    closeSearch: () => ipcRenderer.invoke("search:close"),
    uiWindows: () => ipcRenderer.invoke("ui:windows"),
    onUiWindows: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("ui:windows", wrapped);
      return () => ipcRenderer.removeListener("ui:windows", wrapped);
    },
    closeHudDrawer: () => ipcRenderer.invoke("hud:drawer-close"),
    fitCtxMenu: (spec) => ipcRenderer.invoke("hud:menu-fit", spec || {}),
    unfitCtxMenu: () => ipcRenderer.invoke("hud:menu-unfit"),
    onHudDrawer: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("hud:drawer", wrapped);
      return () => ipcRenderer.removeListener("hud:drawer", wrapped);
    },
    openContacts: () => ipcRenderer.invoke("contacts:open"),
    closeContacts: () => ipcRenderer.invoke("contacts:close"),
    listContacts: () => ipcRenderer.invoke("contacts:list"),
    areaIntel: () => ipcRenderer.invoke("contacts:area"),
    dataStatus: () => ipcRenderer.invoke("data:status"),
    findGameLog: () => ipcRenderer.invoke("data:find-gamelog"),
    retryUploads: () => ipcRenderer.invoke("data:retry-uploads"),
    retrySentry: () => ipcRenderer.invoke("data:retry-sentry"),
    copyDebugInfo: () => ipcRenderer.invoke("data:debug-info"),
    recordContacts: (handles) => ipcRenderer.invoke("contacts:seen", handles),
    // : local-only plate-stance bookkeeping for the contact rows.
    // recordStances([]) clears the lookup when the reader stops.
    recordStances: (items) => ipcRenderer.invoke("contacts:stances", items),
    clearContacts: () => ipcRenderer.invoke("contacts:clear"),
    clearParty: () => ipcRenderer.invoke("contacts:clear-party"),
    ignoreContact: (row) => ipcRenderer.invoke("contacts:ignore", row),
    falsePositiveContact: (row) => ipcRenderer.invoke("contacts:false-positive", row),
    pinContact: (row) => ipcRenderer.invoke("contacts:pin", row),
    quickbarAction: (name, value) => ipcRenderer.invoke("quickbar:action", { name, value }),
    onQuickbarAction: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("quickbar:action", wrapped);
      return () => ipcRenderer.removeListener("quickbar:action", wrapped);
    },
    associateContact: (handle, entityId, extraAssoc) => ipcRenderer.invoke("contacts:associate", { handle, entityId, ...(extraAssoc && typeof extraAssoc === "object" ? extraAssoc : {}) }),
    setAssocColor: (payload) => ipcRenderer.invoke("contacts:assoc-color", payload || {}),
    unmapContact: (payload) => ipcRenderer.invoke("contacts:unmap", payload || {}),
    togglePartyShip: (row) => ipcRenderer.invoke("contacts:toggle-party-ship", row || {}),
    toggleHostile: (row) => ipcRenderer.invoke("contacts:toggle-hostile", row || {}),
    addContactDebug: (payload) => ipcRenderer.invoke("contacts:debug-note", payload),
    openContactBrief: (handle, type) => ipcRenderer.invoke(
      "contacts:open-brief",
      handle && typeof handle === "object" ? handle : { handle, type },
    ),
    openContactReport: (opts) => ipcRenderer.invoke("reports:open", opts || {}),
    openIntelStreams: () => ipcRenderer.invoke("intel-stream:open"),
    closeIntelStreams: () => ipcRenderer.invoke("intel-stream:close"),
    openDataFlowPopout: () => ipcRenderer.invoke("data-flow:popout"),
    dockDataFlow: () => ipcRenderer.invoke("data-flow:dock"),
    dataFlowPopoutOpen: () => ipcRenderer.invoke("data-flow:is-popout"),
    openNarrative: () => ipcRenderer.invoke("narrative:open"),
    closeNarrative: () => ipcRenderer.invoke("narrative:close"),
    listNarrative: (filter) => ipcRenderer.invoke("narrative:list", filter || {}),
    onNarrative: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("narrative:updated", wrapped);
      return () => ipcRenderer.removeListener("narrative:updated", wrapped);
    },
    fetchOrgAvatar: (spec) => ipcRenderer.invoke("org-avatar:get", spec || {}),
    openBattleTrack: (opts) => ipcRenderer.invoke("battle:open", opts || {}),
    closeBattleTrack: () => ipcRenderer.invoke("battle:close"),
    openFeed: () => ipcRenderer.invoke("feed:open"),
    closeFeed: () => ipcRenderer.invoke("feed:close"),
    feedIsOpen: () => ipcRenderer.invoke("feed:is-open"),
    onFeedOpenChanged: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("feed:open-changed", wrapped);
      return () => ipcRenderer.removeListener("feed:open-changed", wrapped);
    },
    pickGameLog: () => ipcRenderer.invoke("gamelog:pick"),
    onGameLogStatus: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("gamelog:status", wrapped);
      return () => ipcRenderer.removeListener("gamelog:status", wrapped);
    },
    startMove: () => ipcRenderer.invoke("window:start-move"),
    endMove: () => ipcRenderer.invoke("window:end-move"),
    setIgnoreMouseEvents: (ignore, opts) => ipcRenderer.invoke("window:ignore-mouse", {
      ignore: Boolean(ignore),
      forward: !opts || opts.forward !== false,
    }),
    minimize: () => ipcRenderer.invoke("window:minimize"),
    close: () => ipcRenderer.invoke("window:close"),
    togglePin: () => ipcRenderer.invoke("window:toggle-pin"),
    setOpacity: (opacity) => ipcRenderer.invoke("window:set-opacity", opacity),
    setSize: (size) => ipcRenderer.invoke("window:set-size", size),
    openExternal: (url) => ipcRenderer.invoke("shell:open-external", url),
    clipboardWriteText: (text) => ipcRenderer.invoke("clipboard:write-text", text),
    listSources: (opts) => ipcRenderer.invoke("capture:list-sources", opts || {}),
    captureIsWayland: () => ipcRenderer.invoke("capture:is-wayland"),
    // 0.1.138 (ticket 1070): the name reader on Wayland checks whether the
    // game is running before opening a capture (portal session = share dialog).
    // Unknown (no window tracking possible) reports running: true.
    gameRunning: () => ipcRenderer.invoke("capture:game-running"),
    onGameRunning: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("game:running", wrapped);
      return () => ipcRenderer.removeListener("game:running", wrapped);
    },
    chromeRects: (sourceId) => ipcRenderer.invoke("capture:chrome-rects", sourceId),
    sourceFocused: () => ipcRenderer.invoke("capture:source-focused"),
    setHudEnabled: (enabled, opts) => ipcRenderer.invoke("hud:set-enabled", enabled, opts || {}),
    updateHud: (payload) => ipcRenderer.invoke("hud:update", payload),
    hudState: () => ipcRenderer.invoke("hud:state"),
    // 0.1.137 (ticket 1008): per-resolution widget layout book. The overlay
    // reads the layout for its current key and writes edits under that key
    // only; opts.structural (an add/remove/bind/convert/rename) also updates
    // the fallback hudLayout in the same main-process operation ().
    // hudLayoutByKeyEvent pushes the book so open windows stay in sync.
    hudLayoutState: () => ipcRenderer.invoke("hudLayout:get"),
    setHudLayoutFor: (key, layout, opts) => ipcRenderer.invoke("hudLayout:set", { key, layout, structural: Boolean(opts && opts.structural) }),
    onHudLayoutByKeyEvent: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("hudLayout:by-key", wrapped);
      return () => ipcRenderer.removeListener("hudLayout:by-key", wrapped);
    },
    setHudEditor: (enabled) => ipcRenderer.invoke("hud:set-editor", enabled),
    setHudInteract: (enabled) => ipcRenderer.invoke("hud:interact", enabled),
    // 0.1.138 (ticket 1073): config mode is the new name for the overlay's
    // edit mode. hud:interact / hud:set-editor stay as aliases.
    setConfigMode: (enabled) => ipcRenderer.invoke("hud:config-mode", enabled),
    setHudMockGame: (rect) => ipcRenderer.invoke("hud:mock-game", rect),
    navcomStatus: () => ipcRenderer.invoke("navcom:status"),
    // OPT-138-23 (ticket 1095): factory default back end. plan() reports
    // exactly what the wipe deletes; run(confirm) wipes and restarts and
    // requires the exact confirm string.
    factoryResetPlan: () => ipcRenderer.invoke("factoryReset:plan"),
    factoryResetRun: (confirm) => ipcRenderer.invoke("factoryReset:run", { confirm }),
    navcomLogin: () => ipcRenderer.invoke("navcom:login"),
    navcomLogout: () => ipcRenderer.invoke("navcom:logout"),
    apiRequest: (spec) => ipcRenderer.invoke("api:request", spec || {}),
    // (reputationLookup lives once near the top of this object: one key
    // serves BOTH the {type,id} and bare-handle caller shapes and always
    // sends the canonical array; . A duplicate key here would silently
    // win and send the wrong shape.)
    // 0.1.139 (REP-139-38, ): the 'why this score?' breakdown for ONE
    // target (the detail view). Parity with preload-shared.js;
    // test_data_flow_popout_sandbox.js pins the surface.
    reputationBreakdown: (target, view) => ipcRenderer.invoke("reputation:breakdown",
      target && typeof target === "object" ? target : {}, String(view || "public")),
    getUpdate: () => ipcRenderer.invoke("update:get"),
    checkUpdate: () => ipcRenderer.invoke("update:check"),
    // : release picker (Options > Account & Updates).
    listReleases: (opts) => ipcRenderer.invoke("update:list-releases", opts || {}),
    selectRelease: (tag) => ipcRenderer.invoke("update:select-release", { tag: tag || "" }),
    acceptUpdateDowngrade: () => ipcRenderer.invoke("update:accept-downgrade"),
    applyUpdate: () => ipcRenderer.invoke("update:apply"),
    appendLog: (entry) => ipcRenderer.invoke("logs:append", entry),
    sendLogs: (extra) => ipcRenderer.invoke("logs:send", extra),
    // 0.1.138 (ticket 1038): dev-only same-session diagnostic; off by default.
    telemetrySessionCheck: () => ipcRenderer.invoke("telemetry:session-check"),
    // GPL-19B: one narrow read-only bridge for the IRIS reader wasm bytes.
    // No arguments, returns only the packaged iris.wasm (Uint8Array over IPC).
    getIrisWasm: () => ipcRenderer.invoke("iris:wasm"),
    readerHostState: () => ipcRenderer.invoke("reader:host-state"),
    reportReaderHostState: (st) => ipcRenderer.invoke("reader:host-report", st),
    onSettings: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("settings:changed", wrapped);
      return () => ipcRenderer.removeListener("settings:changed", wrapped);
    },
    // TEL-138-05 (): local My Ship panel state (null while off).
    getMyShipState: () => ipcRenderer.invoke("game-telemetry:state:get"),
    onMyShipState: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("game-telemetry:state", wrapped);
      return () => ipcRenderer.removeListener("game-telemetry:state", wrapped);
    },
    // TEL-138-06 (): local survival/ship warning pop-ups.
    getGameTelemetryWarnings: () => ipcRenderer.invoke("game-telemetry:warnings:get"),
    onGameTelemetryWarnings: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("game-telemetry:warnings", wrapped);
      return () => ipcRenderer.removeListener("game-telemetry:warnings", wrapped);
    },
    onUpdate: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("update:state", wrapped);
      return () => ipcRenderer.removeListener("update:state", wrapped);
    },
    publishContactDetails: (rows) => ipcRenderer.send("contacts:projection", rows),
    onContactDetails: (handler) => {
      const wrapped = (_event, rows) => handler(rows);
      ipcRenderer.on("contacts:projection", wrapped);
      return () => ipcRenderer.removeListener("contacts:projection", wrapped);
    },
    onHudTags: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("hud:tags", wrapped);
      return () => ipcRenderer.removeListener("hud:tags", wrapped);
    },
    onHudState: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("hud:state", wrapped);
      return () => ipcRenderer.removeListener("hud:state", wrapped);
    },
    onSharedLookupOnly: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("contacts:lookup-only", wrapped);
      return () => ipcRenderer.removeListener("contacts:lookup-only", wrapped);
    },
    onContacts: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("contacts:updated", wrapped);
      return () => ipcRenderer.removeListener("contacts:updated", wrapped);
    },
    onOpenBrief: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      ipcRenderer.on("brief:open", wrapped);
      return () => ipcRenderer.removeListener("brief:open", wrapped);
    },
  };
}

contextBridge.exposeInMainWorld("sentryOverlay", createSentryOverlayApi());
