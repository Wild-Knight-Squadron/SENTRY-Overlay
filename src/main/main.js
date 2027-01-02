// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const { app, BrowserWindow, BrowserView, ipcMain, desktopCapturer, screen, shell, clipboard, globalShortcut, Tray, Menu, dialog, safeStorage, session, protocol } = require("electron");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { OverlayUpdater } = require("./updater");
const { updateApplySupported, detectInstallType, getUpdateChannel, listReleaseChoices } = require("./updater-lib");
const {
  clampRectToWorkArea,
  placeBesideParent,
  normalizeOverlayRects,
  isOverlaySelfCapture,
  normalizeDrawerSide,
  drawerMinSize,
  drawerNeededSize,
  drawerOpenBounds,
  drawerViewBounds,
  drawerRestorePlan,
  snapRectToWorkArea,
  snapDuringDrag,
  menuFitPlan,
} = require("./geometry");
const winDrag = require("./win-drag");
const overlayLogs = require("./logs");
const BriefFields = require("../renderer/brief-fields");
const ContactModel = require("../renderer/contact-model");
const ContactViews = require("../renderer/contact-views");
const { createContactBook } = require("./contacts");
const { createGameLogTailer } = require("./gamelog");
const { createGameLogWatchdog } = require("./gamelog-watchdog");
const { createVerboseForwarder, isWksMemberFromMe, redactSecrets, redactContactDebugPackage } = require("./verbose-tail");
const { setProtectedNames: setRedactProtectedNames } = require("./redact-identity");
const { fetchWithRetry, isTransientHttp } = require("./http-retry");
const { createOutboundQueue } = require("./outbound-queue");
const { createBackoffLanes, laneForPath, createUnknownsBatcher, createDebugSpool } = require("./api-backoff");
const { createHostLimiter, clampMaxInflight } = require("./host-limiter");
const IntelUpload = require("./intel-upload");
const { createHistoryLane } = require("./history-lane");
const { createApiCache } = require("./api-cache");
const ArchiveReader = require("./archive-reader");
// 0.1.138 (ticket 1038): local same-session diagnostic between the live
// telemetry stream and the current Game.log. Dev-only, off by default.
const SessionCheck = require("./telemetry-session-check");
// 0.1.110: one backoff lane per kind of traffic (lookup, upload, post,
// heartbeat, debug). Upload/post failures never pause lookups; debug uploads
// are lowest priority and pause whenever any other lane is backing off.
const sentryLanes = createBackoffLanes({
  log: (level, msg) => {
    try { overlayLogs.push(level, "api", `[api] ${msg}`); } catch { try { console.info(`[api] ${msg}`); } catch {} }
  },
});
// 0.1.133: one per-host semaphore + full-jitter backoff for every SENTRY call
// (intel-stream uploads, comments, lookups). Caps in-flight at 4 (configurable).
const apiHostLimiter = createHostLimiter({
  maxInflight: () => clampMaxInflight(settings && settings.apiMaxInflight),
  baseMs: 1000,
  maxMs: 60000,
  circuitAfter: 5,
});
const { createOverlayTelemetry, createTelemetrySpoolSender, osFamily, TELEMETRY_PATH } = require("./overlay-telemetry");
const LogParse = require("../renderer/log-parse");
const { distillLines, dropKnownUseless } = LogParse;
const IntelStream = require("../renderer/intel-stream");
const ContactOrigin = require("../renderer/contact-origin");
const IntelGate = require("./intel-gate");
const SessionAccount = require("./session-account");
const { createGeidMap } = require("./geid-map");
const { createGeidSelf } = require("./geid-self");
const Privacy = require("./privacy");
const DataStatus = require("./data-status");
const { teardownBrowserView, sweepBrowserViews } = require("./view-teardown");
const { createResourceSampler } = require("./resource-sampler");
const SharerRules = require("../renderer/sharer-rules");
const { createParsepackClient } = require("./parsepack");
const osHotkey = require("./os-hotkey");
// 0.1.138 (ticket 1071): Linux hotkey backend policy (portal vs X11 grab).
const LinuxHotkey = require("./linux-hotkey");
const GameWindow = require("./game-window");
const { createWin32Finder } = require("./win32-game");
const LinuxGameWindow = process.platform === "linux" ? require("./linux-game-window") : null;
const GameProcess = require("./game-process");
const HudLayout = require("../renderer/hud-layout");
const WindowPolicy = require("./window-policy");
const NavcomLogin = require("./navcom-login");
const LinuxAuthHandoff = require("./linux-auth-handoff");
const DeviceLogin = require("./device-login");
const SettingsSecurity = require("./settings-security");
const OverlayConfig = require("./overlay-config");
const { createReputationClient } = require("./reputation-client");
const { createOrgAvatarCache, isAllowedAvatarUrl, isSafeOrgSid } = require("./org-avatar-cache");
const { createNarrativeBuffer } = require("./narrative-buffer");
const { createNarrativeGate } = require("./narrative-filter");
const { createPartyDiff } = require("./party-diff");
const PartyDiffNote = require("./party-diff-note");
const ManualIntel = require("./manual-intel");
const NarrativeMap = require("../renderer/narrative-map");
// TEL-138-04 (): local game telemetry (Options switch, off by default).
const TelemetrySettings = require("./telemetry-settings");
const TelemetryDiscovery = require("./telemetry-discovery");
const { createSession: createGameTelemetrySession } = require("./telemetry-session");
// TEL-138-05 (): local "My Ship" panel state (pure; frames in, state out).
const { createDecoder: createGameTelemetryDecoder } = require("./sc-telemetry-wire");
const { createTelemetryState } = require("./telemetry-state");
// TEL-138-06 (): local survival/ship warnings (pure; state in, toasts out).
const TelemetryWarnings = require("./telemetry-warnings");
function loadUiFixture() {
  if (process.env.SENTRY_OVERLAY_UI_FIXTURE !== "1") {
    return {
      enabled: () => false,
      prepareApp() {},
      applySettings(s) { return s; },
      seed() {},
      capture() { return Promise.resolve([]); },
      captureDir() { return ""; },
    };
  }
  try {
    return require("./ui-fixture");
  } catch {
    return {
      enabled: () => false,
      prepareApp() {},
      applySettings(s) { return s; },
      seed() {},
      capture() { return Promise.resolve([]); },
      captureDir() { return ""; },
    };
  }
}
const UiFixture = loadUiFixture();
const https = require("https");
const OVERLAY_VERSION = require("../../package.json").version;

try {
  NavcomLogin.registerPrivilegedDiscordSchemes(protocol);
} catch {
  /* must run before app ready; ignore if Electron already started */
}

const SettingsDefaults = require("./settings-defaults");
// DEV-NEXT-DBG-1: development-build debug defaults (pure module; see its file).
const DevDebug = require("./dev-debug-defaults");
// OPT-138-23 (ticket 1095): factory default back end. Pure module; the IPC
// handlers at the bottom of this file are its only callers.
const FactoryReset = require("./factory-reset");

const DEFAULT_SETTINGS = {
  opacity: 0.92,
  width: 400,
  height: 640,
  apiBase: SettingsSecurity.PRODUCTION_API_BASE,
  scannerEnabled: false,
  captureSourceId: "",
  captureSourceName: "",
  scanIntervalMs: 1600,
  tagPlacement: "below",
  nameReaderEngine: SettingsDefaults.normalizeNameReaderEngine("iris"),
  muteUpdateNotifications: false,
  autoApplyUpdates: true,
  // : update channel. "stable" (default) follows GitHub releases/latest
  // with the website manifest as fallback; "testing" also follows prereleases.
  updateChannel: "stable",
  // : release picker target. null (default) = follow the channel;
  // { tag } pins the offered update to that listed release.
  updateTarget: null,
  density: "standard",
  searchCitizensOnly: true,
  collapseResultsOnSelect: true,
  shrinkResultsToFit: false,
  showPendingResults: false,
  lastQuery: "",
  lastBriefType: "",
  lastBriefId: "",
  sessionToken: "",
  sessionAccountId: "",
  citizenBriefFields: BriefFields.defaults("citizen"),
  orgBriefFields: BriefFields.defaults("organization"),
  contactsFalloffMs: ContactModel.DEFAULT_FALLOFF_MS,
  contactsAutoOpen: true,
  contactsColumns: ContactModel.defaults(),
  shipColumns: ContactModel.defaults("ship"),
  contactsFilters: [],
  contactWorkspace: null,
  contactsWidth: 860,
  contactsHeight: 520,
  contactsTextScale: 1,
  // 0.1.137: pin is opt-in by default (off). Previously pinned every new install.
  alwaysOnTop: false,
  hudEnabled: false,
  hudEditorHotkey: GameWindow.HUD_EDITOR_HOTKEY,
  hudFeedTtlMs: GameWindow.DEFAULT_FEED_TTL_MS,
  hudLayout: { items: [] },
  // 0.1.138 (OPT-138-06): one shared overlay-settings model (see
  // src/main/overlay-config.js). Saved in settings.json; normalized on load.
  overlayConfig: OverlayConfig.DEFAULTS,
  // 0.1.137 (ticket 1008): widget layout keyed by game-window resolution
  // (optional display id + client-area width x height). hudLayout above is
  // the single fractional fallback; see docs/ui-split.md.
  hudLayoutByKey: {},
  // 0.1.138 spike (ticket 1039): hidden dev setting. On a Wayland session it
  // enables the spike diagnostics (session + stacking log) and the explicit
  // always-on-top re-apply after game restore/refocus. It does NOT switch the
  // ozone platform: Electron 31 picks the platform before the JS entry point
  // runs, so --ozone-platform=x11 would have to come from the launcher or the
  // .desktop file (docs/LINUX.md). Default false: no behavior change.
  overlayWaylandXwayland: false,
  includeGlobalChatTags: true,
  includeGlobalChatContacts: false,
  // 0.1.118 shared intel sources (receiver side). Global chat uses
  // includeGlobalChatContacts; untagged items from older clients use
  // acceptUnknownSourceShared.
  sharedOriginContacts: {},
  acceptUnknownSourceShared: true,
  // 0.1.119 Data view: per-sharer filters (local only, "custom" when set),
  // org grouping (display only) and the last org cascade per org sid.
  sharerFilters: {},
  groupSharersByOrg: true,
  orgCascades: {},
  // Sharers already seen once; a NEW sharer on your server starts receiving.
  knownSharers: {},
  // Retired in 0.1.138 (ticket 1172): org grouping now reads the share grants
  // that reach you. An old settings file may still hold this book; it is cleared
  // once on load and ignored everywhere.
  sharerOrgs: {},
  reduceAnimation: false,
  // 0.1.120: org activity chips on contact rows and brief cards (Appearance).
  showOrgActivities: true,
  // 0.1.120 Data view: list only sharers whose Overlay is online; collapsed groups (by id).
  sharersOnlineOnly: false,
  // 0.1.129 Data view: false = Inputs list only senders on your own server; true = all servers.
  showAllShardInputs: false,
  // Org avatars on Contacts group headers when Group by is Org.
  showOrgGroupAvatars: true,
  // Events view: optional columns and type filter (display only).
  eventLogColumns: SettingsDefaults.normalizeEventLogColumns([]),
  eventLogFilter: "all",
  eventLogColumnFilters: SettingsDefaults.normalizeEventLogColumnFilters({}),
  eventLogTimeMode: "relative",
  dataCollapsed: {},
  // Local input valves (only your own lists; nothing is sent) and list outputs.
  localSourceValves: {},
  listValves: {},
  readerChatRegion: null,
  autoOpenTargeted: true,
  readerSlots: { top: "org", right: "tags", bottom: "reputation", left: "" },
  openAtLogin: false,
  // 0.1.126: on by default for installs that never stored it (local only).
  gameLogEnabled: true,
  gameLogPath: "",
  // Game.log debug forwarding is opt-in only (off by default).
  // Replaces the old verboseLogForward key, which WKS membership switched on
  // automatically; that stored value is discarded on load.
  gameLogDebugForward: false,
  // 0.1.119: parsepack unknowns have their own switch (was gameLogDebugForward).
  parsepackUnknownsForward: false,
  // 0.1.113 Data & Privacy tab. geid map is two-way and OFF by default (pairs
  // carry the shard); 0.1.112 installs never
  // stored a value, so they start off too. Debug opt-ins are off by default.
  geidMapEnabled: false,
  // 0.1.125: opt-in reading of archived Game.logs (LIVE\\logbackups), local only.
  archiveLogsEnabled: false,
  archiveLogsWeeks: 3,
  // 0.1.114 self-only geid mode: own geid/handle/shard only while you share intel. On by default.
  geidSelfMode: true,
  // 0.1.119: ALL debug outputs off by default, health too.
  healthTelemetry: false,
  telemetryExtra: false,
  // 0.1.138 (ticket 1038): dev-only same-session check between telemetry
  // and Game.log. Off by default; enablement in a release waits for Legal.
  telemetrySessionCheck: false,
  forwardClientLogs: false,
  // DEV-NEXT-DBG-1: local-only debug logging switch. Effective default ON in
  // development mode (development build or Development release channel), OFF
  // otherwise, unless the user explicitly stored a value. Writes extra detail
  // to the local overlay log only: never uploaded, never shared, and Star
  // Citizen telemetry is never written into it.
  localDebugLogging: false,
  showUnnamedShips: false,
  hidePartyContacts: false,
  partyOnlyContacts: false,
  hideStowedShips: true,
  stowRemovesShips: true,
  contactsLayout: "combined",
  contactsDisplayMode: "combined",
  contactsDisplayModeClassic: "combined",
  contactsDisplayModeOverlay: "combined",
  intelStreamEnabled: false,
  // TEL-138-04 (): local game telemetry reader. Off by default; strictly
  // boolean (any stored junk reads as off).
  gameTelemetryEnabled: false,
  gameTelemetryInstallPath: "",
  // TEL-138-06 (): local warning pop-ups (on/off + threshold per
  // warning). normalizeWarnings fills any missing key with its default.
  gameTelemetryWarnings: null,
  // 0.1.133: max SENTRY requests in flight at once (intel uploads + comments share this).
  apiMaxInflight: 4,
  streamsShowOnlyActive: true,
  uiWindows: {},
  uiPreviewHud: true,
  colorByReputation: true,
  drawerSide: "right",
  // 0.1.126 quick bar (see settings-defaults.js).
  ...SettingsDefaults.QUICKBAR_DEFAULTS,
};

let controlWindow = null;
let gameHudWindow = null;
let gameHudEditor = false;
let gameHudHotkeyOk = false; // 0.1.138 (ticket 1071): last globalShortcut/osHotkey registration result
let gameHudHotkeyHint = "";  // 0.1.138 (ticket 1071): one-line Linux hint when the desktop hotkey cannot work
let gameHudTracker = null;
let win32Finder = null;
let linuxFinder = null;
let lastGameHudBounds = null;
// 0.1.138 (ticket 1072): tool-independent game-presence helper. On Linux a
// StarCitizen process scan (/proc) drives hide/show even when X11 window
// tracking is unavailable; one helper, shared with the capture restart logic
// (ticket 1070 owner: reuse this module, do not duplicate the scan).
let gamePresence = null;
let linuxGamePresenceLast = null;
let settingsWindow = null;
let contactsWindow = null;
let reportWindow = null;
let feedWindow = null;
let dataFlowWindow = null;
let dataFlowSkipDock = false;
let intelStreamWindow = null;
let searchWindow = null;
let noticesWindow = null;
let hudDrawerView = null;
let hudDrawerName = "";
let drawerRemembered = null;
let drawerExpanded = null;
let drawerResizing = false;
let drawerCycle = false;
let contactBook = null;
let intelStreamSinceId = 0;
let intelStreamTimer = null;
let parsepackClient = null;
let tray = null;
let quitting = false;
// OPT-138-23: set once a factory reset is planned to run. While true, the
// settings save, the contact-book persist and the log flush do nothing, so
// the wipe is never rewritten during shutdown.
let factoryResetting = false;
let pendingExternalLoginUrl = "";
let externalLoginHandler = null;
UiFixture.prepareApp(app);
const isPrimaryOverlay = app.requestSingleInstanceLock();
if (!isPrimaryOverlay) {
  // 0.1.109: a second launch hands off to the running Overlay (it gets
  // "second-instance" and focuses its window) and exits right away, before
  // any timers or network calls can start.
  app.exit(0);
} else {
  app.on("second-instance", (_event, argv) => {
    // 0.1.138 (ticket 1071): external trigger for interact mode. Any desktop
    // (KDE Wayland included) can bind a custom shortcut to
    // `sentry-overlay --toggle-config-mode`; the flag toggles the mode exactly
    // once and unknown arguments are ignored.
    if (LinuxHotkey.toggleArgFromArgv(argv) && process.platform === "linux") {
      try { overlayLogs.push("info", "hud", "[interact] external toggle requested (--toggle-config-mode)"); } catch { /* ignore */ }
      setGameHudInteract(!gameHudEditor);
    }
    deliverExternalLoginUrl(NavcomLogin.urlFromArgv(argv));
    focusOverlayShell();
  });
  app.on("open-url", (event, url) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    deliverExternalLoginUrl(url);
    focusOverlayShell();
  });
}

function focusOverlayShell() {
  const win = (controlWindow && !controlWindow.isDestroyed() && controlWindow);
  if (!win) return;
  try { if (typeof win.isMinimized === "function" && win.isMinimized()) win.restore(); } catch { /* ignore */ }
  try { win.show(); win.focus(); } catch { /* ignore */ }
}

function deliverExternalLoginUrl(url) {
  const href = String(url || "").trim();
  if (!href) return false;
  if (typeof externalLoginHandler === "function") {
    try { return Boolean(externalLoginHandler(href)); } catch { return false; }
  }
  pendingExternalLoginUrl = href;
  return false;
}

function installLoginSessionProtocolHandlers(loginSession, onBlocked) {
  const target = loginSession && loginSession.protocol;
  if (!target) return () => {};
  return NavcomLogin.installDiscordProtocolHandlers(target, onBlocked);
}
let settings = { ...DEFAULT_SETTINGS };
// DEV-NEXT-DBG-1: build channel marker (development build or stable). Read
// from build-info.json when present; the safe default is stable.
const BUILD_CHANNEL = DevDebug.readBuildChannel([
  (typeof process !== "undefined" && process.resourcesPath)
    ? path.join(process.resourcesPath, "build-info.json")
    : "",
  path.join(__dirname, "..", "..", "resources", "build-info.json"),
]);
// DEV-NEXT-DBG-1: the dev-debug keys the user explicitly stored (from the
// settings file at load, plus keys explicitly patched this session). Effective
// defaults for the other keys are never written back into settings.json.
let devDebugStoredKeys = new Set();
// 0.1.100: token kept only while the background sign-out telemetry flush runs.
let telemetryLogoutToken = "";
const updater = new OverlayUpdater();
const overlayTelemetry = createOverlayTelemetry({
  isSignedIn: () => Boolean(settings.sessionToken || telemetryLogoutToken),
  // 0.1.113: health reports (on unless turned off) vs usage/performance extras (opt-in).
  allowKind: (kind) => Privacy.telemetryKindAllowed(kind, settings),
  getMeta: () => ({
    app_version: String(OVERLAY_VERSION || "").slice(0, 32),
    os: osFamily(process.platform),
  }),
  postEvents: (payload) => sentryPostOnce(TELEMETRY_PATH, payload),
});
const resourceSampler = createResourceSampler({
  allowed: () => Privacy.telemetryKindAllowed("perf.resource", settings),
  record: (kind, spec) => overlayTelemetry.record(kind, spec),
  intervalMs: 60000,
});
let telemetryQuitStarted = false;
// TEL-138-04 (): local game telemetry reader. Created lazily when the
// Options switch turns on; frames are never stored or sent anywhere.
const gameTelemetrySession = createGameTelemetrySession({
  onFrame: onGameTelemetryFrame,
  onReset: resetGameTelemetryState,
  onChange: broadcastSettings,
});
// TEL-138-05 (): decode + state layer for the local My Ship panel.
// Frames are decoded in the main process and only the exported state (no
// balance, no raw ids) is broadcast to renderers.
let gameTelemetryDecoder = null;
let gameTelemetryState = null;
function ensureGameTelemetryState() {
  if (!gameTelemetryDecoder) gameTelemetryDecoder = createGameTelemetryDecoder();
  if (!gameTelemetryState) {
    gameTelemetryState = createTelemetryState({
      onState: () => { try { broadcastMyShipState(); } catch { /* ignore */ } },
    });
  }
  return gameTelemetryState;
}
// TEL-138-06 (): local warning engine. The monitor is created lazily
// with the current settings book; every state snapshot is observed and the
// fired toasts are broadcast to all windows. Local only: no data leaves the
// PC (the exported state carries no balance and no raw ids).
let gameTelemetryWarningMonitor = null;
function ensureGameTelemetryWarningMonitor() {
  if (!gameTelemetryWarningMonitor) {
    gameTelemetryWarningMonitor = TelemetryWarnings.createWarningMonitor({
      book: settings.gameTelemetryWarnings,
    });
  }
  return gameTelemetryWarningMonitor;
}
function observeGameTelemetryWarnings(state, events) {
  if (settings.gameTelemetryEnabled !== true) return;
  try {
    const monitor = ensureGameTelemetryWarningMonitor();
    const result = monitor.observe(state, events || []);
    broadcastGameTelemetryWarnings(result);
  } catch { /* a bad snapshot never breaks the reader */ }
}
function gameTelemetryWarningsPayload() {
  // Local only: warning ids, labels, thresholds and fire times. Null while
  // telemetry is off (renderers hide the pop-up layer).
  if (settings.gameTelemetryEnabled !== true) return { gameTelemetryWarnings: null };
  try {
    const monitor = gameTelemetryWarningMonitor;
    const book = monitor ? monitor.getBook() : TelemetryWarnings.normalizeWarnings(settings.gameTelemetryWarnings);
    const active = monitor ? monitor.activeToasts() : [];
    return {
      gameTelemetryWarnings: {
        book,
        toasts: active,
        enabled: true,
      },
    };
  } catch { return { gameTelemetryWarnings: null }; }
}
function broadcastGameTelemetryWarnings(result) {
  const payload = result && typeof result === "object" ? result : {};
  const out = {
    gameTelemetryWarnings: {
      active: Array.isArray(payload.active) ? payload.active : [],
      toasts: gameTelemetryWarningMonitor ? gameTelemetryWarningMonitor.activeToasts() : [],
      book: gameTelemetryWarningMonitor ? gameTelemetryWarningMonitor.getBook() : TelemetryWarnings.normalizeWarnings(null),
      enabled: settings.gameTelemetryEnabled === true,
    },
  };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("game-telemetry:warnings", out);
  }
}
function onGameTelemetryFrame(frame) {
  if (settings.gameTelemetryEnabled !== true) return;
  try {
    const state = ensureGameTelemetryState();
    const decoded = gameTelemetryDecoder.decode(frame);
    if (!decoded) return;
    const emitted = state.feed(decoded);
    // TEL-138-06 (): the discrete events (downed/death/respawn) plus
    // the current state feed the local warning monitor on every frame.
    const st = gameTelemetryState ? gameTelemetryState.getState() : null;
    if (st) observeGameTelemetryWarnings(st, emitted);
  } catch { /* a bad frame never breaks the reader */ }
}
function resetGameTelemetryState() {
  gameTelemetryDecoder = null;
  gameTelemetryState = null;
  try { broadcastMyShipState(); } catch { /* ignore */ }
  // TEL-138-06 (): telemetry off (or a restart) clears the warnings:
  // a fresh monitor and an empty broadcast so no stale pop-ups remain.
  try { gameTelemetryWarningMonitor = null; } catch { /* ignore */ }
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("game-telemetry:warnings", { gameTelemetryWarnings: null });
    }
  } catch { /* ignore */ }
}
function myShipPanelStatePayload() {
  // Local only: the exported state never carries uec_balance or raw entity
  // ids (the state layer strips them), and it is null while telemetry is off.
  if (settings.gameTelemetryEnabled !== true) return { myShipState: null };
  try {
    return { myShipState: gameTelemetryState ? gameTelemetryState.getState() : null };
  } catch { return { myShipState: null }; }
}
function broadcastMyShipState() {
  const payload = myShipPanelStatePayload();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("game-telemetry:state", payload);
  }
}
function applyGameTelemetrySwitch(action) {
  gameTelemetrySession.stop();
  if (action === "start") void gameTelemetrySession.refresh(settings);
}

function refreshGameTelemetryPath() {
  applyGameTelemetrySwitch(settings.gameTelemetryEnabled ? "start" : "stop");
}

function gameTelemetryStatusPayload() {
  const { state, info, challenge } = gameTelemetrySession.snapshot();
  const status = TelemetrySettings.statusFor(settings.gameTelemetryEnabled, state, info || {});
  return {
    gameTelemetryStatus: status,
    gameTelemetryStatusLabel: TelemetrySettings.statusLabel(status),
    gameTelemetryDiscovery: info,
    gameTelemetryChallenge: challenge,
  };
}

// 0.1.117: warn when sharing is on but no Game.log lines are read (SynthHoot case).
const gameLogWatchdog = createGameLogWatchdog();
// 0.1.119 Data view: local live status of every input/output (never sent).
const dataStatus = DataStatus.createStore();
let lastGameLogStatus = {};
let lastUploadError = "";
// 0.1.124: history (Game.log before the launch end offset) is local context only:
// contacts and identity, never uploads, GIM pushes or live counters. The UI is
// refreshed at most once a second while it is read.
let historyBroadcastTimer = null;
function ingestHistoryEvents(events) {
  if (!contactBook) return;
  const local = (Array.isArray(events) ? events : []).filter((ev) => localValveOn(ContactOrigin.originOf(ev)));
  if (!local.length) return;
  try { contactBook.ingest(local); } catch { /* history is best effort */ }
  if (!historyBroadcastTimer) {
    historyBroadcastTimer = setTimeout(() => { historyBroadcastTimer = null; broadcastContacts(); }, 1000);
  }
}
const orgAvatarCache = createOrgAvatarCache({ fetchImage: fetchAvatarImage });
// 16×16 cyan PNG used only when settings.uiFixture (screenshot capture; no RSI).
const FIXTURE_AVATAR_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFUlEQVR4nGNgePqfNDSqYVTD8NUAAE9s5BAAzGe1AAAAAElFTkSuQmCC";
const narrativeBuffer = createNarrativeBuffer({ cap: 500 });
const narrativeGate = createNarrativeGate();
let narrativeBroadcastTimer = null;

function fetchAvatarImage(url) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    let req;
    try {
      req = https.get(url, { timeout: 8000 }, (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 256 * 1024) {
            try { res.destroy(); } catch { /* ignore */ }
            done({ status: 0, headers: {}, body: null });
          } else chunks.push(chunk);
        });
        res.on("end", () => {
          done({
            status: Number(res.statusCode) || 0,
            headers: res.headers || {},
            body: Buffer.concat(chunks),
          });
        });
        res.on("error", () => done({ status: 0, headers: {}, body: null }));
      });
    } catch {
      done({ status: 0, headers: {}, body: null });
      return;
    }
    req.on("error", () => done({ status: 0, headers: {}, body: null }));
    req.on("timeout", () => { try { req.destroy(); } catch { /* ignore */ } done({ status: 0, headers: {}, body: null }); });
  });
}

const partyDiff = createPartyDiff();

function narrativeCtx() {
  const facts = contactBook && typeof contactBook.narrativeFacts === "function"
    ? contactBook.narrativeFacts()
    : {};
  const snap = contactBook && typeof contactBook.snapshot === "function" ? contactBook.snapshot() : {};
  return {
    localHandle: facts.localHandle || (snap && snap.localHandle) || "",
    shardId: facts.shardId || (snap && snap.shardId) || "",
    lastPlace: facts.lastPlace || "",
    ships: facts.ships || {},
    players: facts.players || {},
  };
}

function notePartyDiff(now) {
  PartyDiffNote.notePartyDiff({ contactBook, partyDiff, noteNarrative }, now);
}

function sendToUi(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
  try {
    if (hudDrawerView && hudDrawerView.webContents && !hudDrawerView.webContents.isDestroyed()) {
      hudDrawerView.webContents.send(channel, payload);
    }
  } catch { /* ignore */ }
}

function scheduleNarrativeBroadcast() {
  if (narrativeBroadcastTimer) return;
  narrativeBroadcastTimer = setTimeout(() => {
    narrativeBroadcastTimer = null;
    sendToUi("narrative:updated", { items: narrativeBuffer.list(), types: narrativeBuffer.types() });
  }, 80);
}

function noteNarrative(events) {
  const list = Array.isArray(events) ? events : [];
  const rows = narrativeGate.map(list, narrativeCtx());
  if (!rows.length) return;
  narrativeBuffer.push(rows);
  scheduleNarrativeBroadcast();
}

const gameLogTailer = createGameLogTailer({
  progressPath: () => path.join(app.getPath("userData"), "gamelog-progress.json"),
  onEvents: (events, meta) => {
    if (meta && meta.history) {
      ingestHistoryEvents(events);
      return;
    }
    gameLogWatchdog.noteLines();
    for (const ev of Array.isArray(events) ? events : []) {
      const origin = ContactOrigin.originOf(ev);
      DataStatus.noteInput(dataStatus, origin, 1);
      if (localValveOn(origin)) DataStatus.noteHub(dataStatus, DataStatus.hubKind(ev), origin, 1);
    }
    DataStatus.noteInput(dataStatus, "gamelog_lines", Array.isArray(events) ? events.length : 1);
    if (!contactBook) return;
    const allEvents = events;
    noteNarrative(allEvents);
    pruneObservedFilterSelections();
    // 0.1.124: only entries whose own log time is under 20 minutes old may leave the PC.
    const shareable = IntelGate.freshForSharing(allEvents, Date.now());
    events = (Array.isArray(events) ? events : []).filter((ev) => localValveOn(ContactOrigin.originOf(ev)));
    const explained = typeof contactBook.ingestAndExplain === "function"
      ? contactBook.ingestAndExplain(events, {
        falloffMs: settings.contactsFalloffMs,
        partyOnly: settings.partyOnlyContacts,
        hideParty: settings.hidePartyContacts,
        hideStowed: settings.hideStowedShips,
        now: Date.now(),
      })
      : { snapshot: null, skips: (contactBook.ingest(events), []) };
    if (explained && (explained.snapshot || (explained.skips && explained.skips.length))) {
      verboseForwarder.pushContacts(explained.snapshot, explained.skips);
    }
    notePartyDiff(Date.now());
    overlayTelemetry.noteUsage("gamelog", Array.isArray(events) ? events.length : 1);
    // geid -> handle pairs (silent; reported and read only while the geid map is on).
    if (geidMap) geidMap.observe(shareable);
    geidSelf.observe(shareable);
    broadcastContacts();
    forwardIntelEvents(shareable, "gamelog");
  },
  onStatus: (payload) => {
    // history never moves the current shard while it is read. Once the
    // current Game.log's pre-launch part is done, use its last shard only if the
    // live lines have not named one yet (same session, same file).
    if (payload && payload.history && payload.history.state === "done" && contactBook
      && typeof contactBook.seedShardFromLiveHistory === "function") {
      try { if (contactBook.seedShardFromLiveHistory()) broadcastContacts(); } catch { /* best effort */ }
    }
    gameLogWatchdog.noteStatus(payload);
    if (payload && !payload.watchdog) lastGameLogStatus = { ...payload, at: Date.now() };
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("gamelog:status", payload || {});
    }
  },
  onUnknowns: (rows) => {
    // Game.log samples leave the PC only when the
    // user opted into debug forwarding. Local Tail Game.log must not phone home.
    if (!unknownsWanted()) return;
    const hashId = parsepackClient ? parsepackClient.currentHashId() : "seed-0.1.54";
    // 0.1.109: merged by fingerprint, capped, and sent as one batch on a timer.
    syncRedactProtectedNames();
    unknownsBatcher.add((rows || []).map((row) => ({
      fingerprint: row.fingerprint,
      count: row.count,
      samples: (row.samples || []).slice(0, 3).map((s) => redactSecrets(String(s)).slice(0, 500)),
    })), hashId);
  },
  onHits: (hits) => {
    if (parsepackClient && typeof parsepackClient.noteHits === "function") {
      parsepackClient.noteHits(hits);
    }
    const hashId = parsepackClient ? parsepackClient.currentHashId() : "seed-0.1.54";
    // 0.1.98: intel:* rule counts only leave the PC with intel sharing on.
    const shareHits = IntelGate.filterHitsForSharing(hits, settings);
    if (!Object.keys(shareHits).length) return;
    intelStreamFetch("/api/v1/overlay/parsepack/hits", {
      method: "POST",
      body: { hashId, hits: shareHits },
    }).catch(() => {});
  },
  getDropPatterns: () => (parsepackClient ? parsepackClient.ignorePatterns() : null),
  onRawLines: (lines, hits) => {
    verboseForwarder.pushLines(lines, hits);
  },
});

// 0.1.125: archived Game.logs (opt-in). Local context only, after live and history.
const archiveReader = ArchiveReader.createArchiveReader({
  progressPath: () => path.join(app.getPath("userData"), "archive-progress.json"),
  busy: () => gameLogTailer.isBusy(),
  onEvents: (events) => ingestHistoryEvents(events),
});
function syncArchiveReader() {
  const tailPath = (() => { try { return gameLogTailer.getTailState().path || ""; } catch { return ""; } })();
  const want = settings.archiveLogsEnabled === true && settings.gameLogEnabled === true && Boolean(tailPath || settings.gameLogPath);
  if (!want) { archiveReader.stop(); return; }
  archiveReader.start(tailPath || settings.gameLogPath, settings.archiveLogsWeeks);
}

let wksMemberCache = false;
let wksCheckAt = 0;

function verboseWanted() {
  // Only the user's own opt-in turns debug forwarding on.
  if (!settings.sessionToken) return false;
  return settings.gameLogDebugForward === true;
}

// 0.1.119: parsepack unknowns (lines no rule matched) are their own opt-in.
function unknownsWanted() {
  if (!settings.sessionToken) return false;
  return settings.parsepackUnknownsForward === true;
}

function applyVerboseState() {
  const on = verboseWanted();
  verboseForwarder.setEnabled(on);
  if (settings.gameLogEnabled || on || unknownsWanted()) gameLogTailer.start(settings.gameLogPath);
  else gameLogTailer.stop();
  syncArchiveReader();
}

let lastVerboseDropped = 0;
function publishVerboseDropped() {
  if (!verboseForwarder || typeof verboseForwarder.stats !== "function") return;
  const current = Number(verboseForwarder.stats().dropped) || 0;
  const delta = current - lastVerboseDropped;
  lastVerboseDropped = current;
  if (delta > 0) overlayTelemetry.noteUpload("verbose", { dropped: delta });
}

function emitTelemetryConfig() {
  overlayTelemetry.noteConfig({
    hud: settings.hudEnabled,
    reader: settings.scannerEnabled,
    gamelog: settings.gameLogEnabled,
    debug_forward: settings.gameLogDebugForward,
    debug_unknowns: settings.parsepackUnknownsForward,
    intel: settings.intelStreamEnabled,
    contacts: settings.contactsAutoOpen,
  });
}

// 0.1.113 Data & Privacy: an opt-out stops new items and purges the local queue
// of that type (see privacy.js spoolPruner for why we purge rather than keep).
function applyPrivacyOptOuts(prev) {
  const off = Privacy.optOutsTurnedOff(prev, settings);
  if (off.length) {
    let dropped = 0;
    try { dropped = getDebugSpool().prune(Privacy.spoolPruner(settings)); } catch { /* ignore */ }
    if (off.includes("debug_gamelog")) {
      try { verboseForwarder.setEnabled(false); } catch { /* ignore */ }
    }
    if (off.includes("client_logs")) clientLogAutoForward.reset();
    overlayLogs.push("info", "privacy", `opted out of ${off.join(", ")}; ${dropped} queued item(s) purged locally`);
  }
  if (Boolean(prev && prev.geidMapEnabled === true) !== (settings.geidMapEnabled === true)) {
    applyGeidMapSetting();
  }
  // 0.1.121: own game ID is part of sharing; when sharing turns on, make sure the
  // server preference is on too (clears an old pre-0.1.121 "off").
  if (!(prev && prev.intelStreamEnabled === true) && settings.intelStreamEnabled === true) {
    applyGeidSelfSetting();
  }
}

// Self-only geid mode is on unless the user turned it off; the server agrees
// (missing preference = on), so only an explicit change is mirrored. Off makes
// SENTRY delete the stored row at once.
async function pushGeidSelfSetting() {
  if (!settings.sessionToken) return false;
  const res = await intelStreamFetch("/api/v1/overlay/my-data/geid-self", {
    method: "PUT",
    body: { enabled: true },
  });
  return Boolean(res);
}

function applyGeidSelfSetting() {
  geidSelf.reset();
  pushGeidSelfSetting().catch(() => {});
}

// Mirror the geid map choice to SENTRY. The server treats "never chose" as off,
// so we only send a choice the user actually made (on change, and once per
// sign-in after they have chosen).
let geidSettingSyncedFor = "";
async function pushGeidMapSetting() {
  if (!settings.sessionToken) return false;
  const res = await intelStreamFetch("/api/v1/overlay/my-data/geid-map", {
    method: "PUT",
    body: { enabled: settings.geidMapEnabled === true },
  });
  if (res) geidSettingSyncedFor = String(settings.sessionToken).slice(-12);
  return Boolean(res);
}

function applyGeidMapSetting() {
  if (geidMap && settings.geidMapEnabled !== true) geidMap.reset();
  pushGeidMapSetting().catch(() => {});
}

// Forward Overlay client logs automatically after a crash or error (opt-in, off
// by default; at most once per 30 minutes). The manual button is separate.
const clientLogAutoForward = Privacy.createAutoForward({
  enabled: () => Boolean(settings.forwardClientLogs && settings.sessionToken),
});
function maybeAutoForwardClientLogs(reason) {
  if (!clientLogAutoForward.shouldSend()) return;
  setTimeout(() => {
    overlayLogs.send(settings.apiBase, {
      note: `auto-forward:${String(reason || "error").slice(0, 40)}`,
      token: settings.sessionToken || "",
      tail: buildOverlayTail(),
    }).then(() => DataStatus.noteDebug(dataStatus, "forwardClientLogs", { sent: 1 }))
      .catch((err) => DataStatus.noteDebug(dataStatus, "forwardClientLogs", { error: (err && err.message) || "failed" }));
  }, 1500);
}

function beginTelemetrySession() {
  if (settings.geidMapChosenAt && !geidSettingSyncedFor) pushGeidMapSetting().catch(() => {});
  publishVerboseDropped();
  emitTelemetryConfig();
  overlayTelemetry.onSession(true);
}

async function endTelemetrySession() {
  publishVerboseDropped();
  return overlayTelemetry.stopAndFlush();
}

async function refreshWksMember() {
  const token = String(settings.sessionToken || "");
  if (!token) {
    wksMemberCache = false;
    applyVerboseState();
    return false;
  }
  if (Date.now() - wksCheckAt < 30000 && wksMemberCache) {
    applyVerboseState();
    return true;
  }
  try {
    const res = await fetchWithRetry(`${String(settings.apiBase || "").replace(/\/+$/, "")}/api/v1/auth/me`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const peek = await res.text().catch(() => "");
      if (isTransientHttp(res.status, peek, res)) return wksMemberCache;
      wksMemberCache = false;
      applyVerboseState();
      return false;
    }
    const me = await res.json().catch(() => null);
    wksMemberCache = isWksMemberFromMe(me);
    wksCheckAt = Date.now();
    if (me && me.authenticated !== false && applySessionAccount(me, token)) {
 try { accountBinder.cancelRetry(); } catch { /* ignore */ }
    }
  } catch (err) {
    if (!isTransientHttp(0, String(err && err.message || ""), null)) {
      /* keep prior WKS cache across 502 blips */
    }
  }
  applyVerboseState();
  return wksMemberCache;
}

// The local RSI handle must never be rewritten by the OS-name scrub (players
// often use the same name for both). Returns the handle for verbose meta.
function syncRedactProtectedNames() {
  let handle = "";
  try {
    handle = (contactBook && contactBook.snapshot && contactBook.snapshot().localHandle) || "";
  } catch {
    handle = "";
  }
  setRedactProtectedNames([handle]);
  return handle;
}

const verboseSendQueue = createOutboundQueue({
  maxItems: 8,
  maxBatchItems: 1,
  maxBatchBytes: 64 * 1024,
  flushMs: 3000,
  maxRetries: 4,
  baseMs: 2000,
  maxMs: 60000,
  onDrop: (payload) => {
    const n = payload && Array.isArray(payload.lines) ? payload.lines.length : 1;
    overlayTelemetry.noteUpload("verbose", { dropped: n });
  },
  send: async (payloads) => {
    const payload = payloads && payloads[0];
    if (!payload) return { ok: true, status: 204 };
    if (!verboseWanted()) return { ok: true, status: 204 };
    const result = await sentryPostOnce("/api/v1/overlay/verbose-tail", payload);
    DataStatus.noteDebug(dataStatus, "gameLogDebugForward", result && result.ok
      ? { sent: Array.isArray(payload.lines) ? payload.lines.length : 1 }
      : { error: `HTTP ${(result && result.status) || "failed"}` });
    if (result && result.ok) {
      maybeRefreshParsepack(result.body);
      overlayTelemetry.noteUpload("verbose", {
        count: Array.isArray(payload.lines) ? payload.lines.length : 1,
        bytes: (() => { try { return JSON.stringify(payload).length; } catch { return 0; } })(),
      });
    } else if (result && result.status === 429) {
      overlayTelemetry.noteUpload("verbose", { count: 0, rateLimited: 1 });
    }
    return result;
  },
});

const verboseForwarder = createVerboseForwarder({
  maxLines: 80,
  maxWaitMs: 4000,
  maxQueued: 400,
  maxBatchBytes: 48 * 1024,
  isAllowed: () => Boolean(verboseWanted()),
  getMeta: () => ({
    overlay_version: OVERLAY_VERSION,
    shard: intelStreamShard(),
    handle: syncRedactProtectedNames(),
    parsepack_hashId: parsepackClient ? parsepackClient.currentHashId() : "",
  }),
  postBatch: (payload) => {
    if (!verboseWanted()) return;
    verboseSendQueue.enqueue(payload);
  },
});

function applyGameLogTail() {
  applyVerboseState();
}

function checkGameLogWatchdog() {
  let tail = {};
  try { tail = gameLogTailer && typeof gameLogTailer.getTailState === "function" ? gameLogTailer.getTailState() : {}; } catch { tail = {}; }
  const res = gameLogWatchdog.tick({
    sharingOn: IntelGate.intelSharingOn(settings),
    signedIn: Boolean(settings.sessionToken),
    tail,
  });
  if (!res.changed && !res.warning) return;
  if (res.changed) {
    if (res.warning) overlayLogs.push("warn", "gamelog", res.warning);
    else overlayLogs.push("info", "gamelog", "Game.log is being read again");
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("gamelog:status", { watchdog: true, warning: res.warning || "" });
  }
}
setInterval(() => { try { checkGameLogWatchdog(); } catch { /* never break the app */ } }, 30 * 1000);

function buildOverlayTail() {
  const logState = gameLogTailer && typeof gameLogTailer.getTailState === "function"
    ? gameLogTailer.getTailState()
    : {};
  const book = contactBook && typeof contactBook.snapshot === "function"
    ? contactBook.snapshot()
    : {};
  const hits = gameLogTailer && typeof gameLogTailer.getSessionHits === "function"
    ? gameLogTailer.getSessionHits()
    : {};
  const sessionHits = {};
  const entries = Object.entries(IntelGate.filterHitsForSharing(hits || {}, settings)).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 20);
  for (const [key, value] of entries) {
    sessionHits[String(key).slice(0, 80)] = Number(value) || 0;
  }
  return {
    path: logState.path || settings.gameLogPath || "",
    size: Number(logState.size) || 0,
    mtime: logState.mtime || "",
    offset: Number(logState.offset) || 0,
    logEnabled: Boolean(settings.gameLogEnabled),
    localHandle: book.localHandle || "",
    shardId: book.shardId || intelStreamShard() || "",
    players: Number(book.players) || 0,
    ships: Number(book.ships) || 0,
    parsepackHashId: parsepackClient ? parsepackClient.currentHashId() : "",
    sessionHits,
    lastEventTypes: Array.isArray(logState.lastEventTypes) ? logState.lastEventTypes.slice(-12) : [],
  };
}

function intelStreamShard() {
  const obs = contactBook && contactBook.observer ? contactBook.observer() : null;
  return String((obs && obs.shardId) || "");
}

// 0.1.115: shard-join evidence for the heartbeat: the Join PU / Update Shard Id
// line this Overlay saw for its current shard. SENTRY only treats the shard as
// verified (for geid lookups and self-only reads) when this matches.
function intelStreamShardEvidence(shardId) {
  const obs = contactBook && contactBook.observer ? contactBook.observer() : null;
  const ev = obs && obs.shardEvidence;
  if (!ev || !shardId || String(ev.shard) !== String(shardId)) return undefined;
  return { shard_id: String(ev.shard), via: String(ev.via), seen_at: ev.ts ? new Date(Number(ev.ts)).toISOString() : undefined };
}

function gateClosedResult(lane) {
  return { ok: false, status: 429, retryAfter: String(Math.ceil(sentryLanes.waitMs(lane) / 1000)), body: null, backoff: true };
}

async function sentryPostOnce(apiPath, body, opts) {
  // 0.1.110: debug uploads never go out inline; they are spooled to disk and
  // sent best-effort only when every other lane is idle and healthy.
  if (laneForPath(apiPath, "POST") === "debug" && !(opts && opts.fromSpool)) {
    getDebugSpool().add(apiPath, body);
    return { ok: true, status: 202, retryAfter: "", body: {}, queued: true };
  }
  const token = String(settings.sessionToken
    || (apiPath === TELEMETRY_PATH ? telemetryLogoutToken : "") || "");
  if (!token) return { ok: false, status: 401, retryAfter: "", body: null };
  const origin = String(settings.apiBase || "").replace(/\/+$/, "");
  if (!origin) return { ok: false, status: 0, retryAfter: "", body: null };
  const lane = laneForPath(apiPath, "POST");
  if (!sentryLanes.canSend(lane)) return gateClosedResult(lane);
  const slot = await apiHostLimiter.acquire();
  if (!slot) return gateClosedResult(lane);
  if (!sentryLanes.canSend(lane)) {
    apiHostLimiter.release();
    return gateClosedResult(lane);
  }
  let res;
  sentryLanes.begin(lane);
  try {
    res = await fetch(`${origin}${apiPath}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
      },
      cache: "no-store",
      body: JSON.stringify(body == null ? {} : body),
    });
  } catch {
    sentryLanes.note(lane, 0, "");
    apiHostLimiter.noteResult(0, "");
    return { ok: false, status: 0, retryAfter: "", body: null };
  } finally {
    sentryLanes.end(lane);
    apiHostLimiter.release();
  }
  let retryAfter = "";
  try {
    retryAfter = res && res.headers && typeof res.headers.get === "function"
      ? String(res.headers.get("retry-after") || "")
      : "";
  } catch {
    retryAfter = "";
  }
  sentryLanes.noteBudget(res.headers); sentryLanes.note(lane, Number(res.status) || 0, retryAfter);
  apiHostLimiter.noteResult(Number(res.status) || 0, res.headers);
  const json = await res.json().catch(() => ({}));
  return { ok: Boolean(res.ok), status: Number(res.status) || 0, retryAfter, body: json };
}

async function intelStreamFetch(path, opts) {
  const token = String(settings.sessionToken || "");
  if (!token) return null;
  const method = (opts && opts.method) || "GET";
  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
    "Cache-Control": "no-cache",
    Pragma: "no-cache",
  };
  if (opts && opts.body) headers["Content-Type"] = "application/json";
  // 0.1.109: one attempt per call; failures close the shared gate instead of
  // retrying in place (the next timer tick tries again once the gate opens).
  const lane = laneForPath(path, method);
  if (!sentryLanes.canSend(lane)) return null;
  const slot = await apiHostLimiter.acquire();
  if (!slot) return null;
  if (!sentryLanes.canSend(lane)) {
    apiHostLimiter.release();
    return null;
  }
  let res;
  sentryLanes.begin(lane);
  try {
    res = await fetch(`${String(settings.apiBase || "").replace(/\/+$/, "")}${path}`, {
      method,
      headers,
      cache: "no-store",
      body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    sentryLanes.note(lane, 0, "");
    apiHostLimiter.noteResult(0, "");
    return null;
  } finally {
    sentryLanes.end(lane);
    apiHostLimiter.release();
  }
  let retryAfter = "";
  try { retryAfter = String(res.headers.get("retry-after") || ""); } catch { retryAfter = ""; }
  sentryLanes.noteBudget(res.headers); sentryLanes.note(lane, Number(res.status) || 0, retryAfter);
  apiHostLimiter.noteResult(Number(res.status) || 0, res.headers);
  if (!res.ok) {
    // Callers that must back off on a refusal (geid lookup) ask for the status.
    if (opts && opts.statusOnError) return { status: Number(res.status) || 0, retry_after: Number(retryAfter) || 0 };
    return null;
  }
  return res.json().catch(() => ({}));
}

const UNKNOWNS_FLUSH_MS = 30000;
const unknownsBatcher = createUnknownsBatcher({
  maxEntries: 200,
  maxBatch: 50,
  // 0.1.110: merged rows go into the durable debug spool, never straight out.
  send: async (items) => {
    if (!unknownsWanted()) return true; // opted out meanwhile: never send
    for (const it of items) {
      getDebugSpool().add("/api/v1/overlay/parsepack/unknowns", { ...it, overlay_version: OVERLAY_VERSION });
    }
    return true;
  },
});

// F31-07: spooled telemetry is re-normalized and split for the API; a 422 is
// logged with its detail and dropped instead of retried.
const sendSpooledTelemetry = createTelemetrySpoolSender({
  post: (payload) => sentryPostOnce(TELEMETRY_PATH, payload, { fromSpool: true }),
  log: (level, msg) => { try { overlayLogs.push(level, "telemetry", msg); } catch { /* ignore */ } },
});
let debugSpool = null;
function getDebugSpool() {
  if (debugSpool) return debugSpool;
  let file = "";
  try { file = path.join(app.getPath("userData"), "debug-upload-queue.json"); } catch { file = ""; }
  debugSpool = createDebugSpool({
    file,
    maxBytes: 2 * 1024 * 1024,
    batch: 5,
    lanes: sentryLanes,
    send: async (item) => {
      if (item.unknowns) {
        if (!unknownsWanted()) return false; // keep until debug sharing is on again
        const hashId = (item.unknowns[0] && item.unknowns[0].parsepack_hashId) || "";
        const ack = await intelStreamFetch(item.path, {
          method: "POST",
          body: { unknowns: item.unknowns, parsepack_hashId: hashId, overlay_version: OVERLAY_VERSION },
        });
        DataStatus.noteDebug(dataStatus, "parsepackUnknownsForward", ack !== null ? { sent: item.unknowns.length } : { error: "not accepted" });
        return ack !== null;
      }
      if (item.path === TELEMETRY_PATH) return sendSpooledTelemetry(item.body);
      const res = await sentryPostOnce(item.path, item.body, { fromSpool: true });
      if (res && res.ok && item.path === "/api/v1/overlay/verbose-tail") maybeRefreshParsepack(res.body);
      return Boolean(res && res.ok);
    },
  });
  return debugSpool;
}
const DEBUG_SPOOL_DRAIN_MS = 15000;
setInterval(() => { unknownsBatcher.flush().catch(() => {}); }, UNKNOWNS_FLUSH_MS).unref?.();
setInterval(() => { getDebugSpool().drain().catch(() => {}); }, DEBUG_SPOOL_DRAIN_MS).unref?.();

function maybeRefreshParsepack(ack) {
  IntelUpload.maybeRefreshParsepack(ack, parsepackClient);
}

function emitManualIntel(type, payload) {
  DataStatus.noteInput(dataStatus, "association", 1);
  const ev = ManualIntel.buildManualIntelEvent(type, payload, { contactBook, ContactModel });
  noteNarrative([ev]);
  forwardIntelEvents([ev], "gamelog");
}

function pruneObservedFilterSelections() {
  const present = [];
  const seen = new Set();
  try {
    for (const row of narrativeBuffer.list() || []) {
      for (const lab of NarrativeMap.observedValues(row && row.observed)) {
        if (seen.has(lab)) continue;
        seen.add(lab);
        present.push(lab);
      }
    }
  } catch { /* buffer not ready */ }
  const next = SettingsDefaults.pruneEventLogColumnFilters(settings.eventLogColumnFilters, { observed: present });
  if (JSON.stringify(next.observed) === JSON.stringify(settings.eventLogColumnFilters.observed)) return;
  settings.eventLogColumnFilters = next;
 try { saveSettings(); } catch { /* ignore */ }
 try { broadcastSettings(); } catch { /* ignore */ }
}

function applySessionAccount(me, usedToken) {
  return accountBinder.apply(me, usedToken).applied;
}

async function bindSessionAccount() {
  return accountBinder.bind(settings.sessionToken);
}

function clearIntelSession(usedToken) {
  if (!IntelUpload.shouldClearSession(usedToken, settings.sessionToken)) return;
 try { accountBinder.cancelRetry(); } catch { /* ignore */ }
  settings.sessionToken = "";
  settings.sessionAccountId = "";
  intelUploader.dropAll();
 try { intelUploader.noteSession(""); } catch { /* ignore */ }
 try { apiCache.clearUser(); } catch { /* ignore */ }
 try { saveSettings(); } catch { /* ignore */ }
 try { broadcastSettings(); } catch { /* ignore */ }
  try { applyIntelStreamLoop(); } catch { /* ignore */ }
}

function intelUploadDeps() {
  return {
    getSettings: () => settings,
    limiter: apiHostLimiter,
    lanes: sentryLanes,
    fetchFn: (...args) => fetch(...args),
    overlayVersion: OVERLAY_VERSION,
    parsepackHashId: () => (parsepackClient ? parsepackClient.currentHashId() : undefined),
  };
}

/** Intel-stream batch POST: acquire a slot, re-check the sharing switch, then send. */
function intelUploadFetch(items, meta) {
  const extra = meta && typeof meta === "object" ? meta : {};
  return IntelUpload.intelUploadFetch(items, {
    ...intelUploadDeps(),
    usedToken: extra.usedToken,
    sendEpoch: extra.sendEpoch,
    getEpoch: () => intelUploader.epoch(),
    accountHeld: () => intelUploader.accountHeld(),
    sameAccountConfirmed: (tok) => intelUploader.sameAccountConfirmed(tok),
  });
}

// 0.1.98: all intel uploads go through IntelGate (sharing on + signed in).
const intelUploader = IntelGate.createIntelUploader({
  getSettings: () => settings,
  getShard: () => intelStreamShard(),
  normalizeBatch: (evs, opts) => IntelStream.normalizeBatch(evs, { ...opts, validHandle: (h, ev) => LogParse.isAcceptablePlayerName(h, ev) }),
  onBatch: (batch) => overlayTelemetry.noteUsage("intel", batch.length),
  onAuthLoss: (result) => clearIntelSession(result && result.usedToken),
  onDropBatch: (n, status) => {
    try { overlayLogs.push("info", "api", `[api] dropped intel batch status=${Number(status) || 0} events=${Number(n) || 0}`); } catch { /* ignore */ }
  },
  limiter: apiHostLimiter,
  getBackoffMs: () => Math.max(apiHostLimiter.waitMs(), sentryLanes.waitMs("upload")),
  flushMs: 250,
  maxBatchItems: IntelGate.MAX_BATCH_ITEMS,
  maxEventsPerItem: IntelGate.MAX_EVENTS_PER_ITEM,
  post: ({ items, sendEpoch, usedToken }) => intelUploadFetch(items, { sendEpoch, usedToken }).then((result) => {
    lastUploadError = result && result.ok ? ""
      : (IntelGate.intelSharingOn(settings) && !(result && result.skipped) ? "SENTRY did not accept the upload" : "");
    if (result && result.ok) maybeRefreshParsepack(result.body);
    return result;
  }).catch((err) => {
    lastUploadError = String((err && err.message) || "upload failed").slice(0, 120);
    return { ok: false, status: 0 };
  }),
});

const accountBinder = SessionAccount.createAccountBinder({
  getToken: () => settings.sessionToken,
  setAccountId: (id) => { settings.sessionAccountId = id; },
  noteSession: (token, account) => {
    if (account === undefined) intelUploader.noteSession(token);
    else intelUploader.noteSession(token, account);
  },
  save: () => { try { saveSettings(); } catch { /* ignore */ } },
  sharingOn: () => IntelGate.intelSharingOn(settings),
  fetchMe: async (token, extra) => {
    const used = String(token || "");
    const timeoutMs = Number(extra && extra.timeoutMs) > 0
      ? Number(extra.timeoutMs)
      : SessionAccount.bindFetchMs(0);
    const timeoutFn = (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function")
      ? AbortSignal.timeout.bind(AbortSignal)
      : null;
    const res = await fetch(`${String(settings.apiBase || "").replace(/\/+$/, "")}/api/v1/auth/me`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${used}` },
      signal: timeoutFn ? timeoutFn(timeoutMs) : undefined,
    });
    const me = await res.json().catch(() => null);
    if (res.ok && !SessionAccount.meBody(me)) {
      return {
        ok: false,
        me: null,
        status: 0,
        res,
        retryAfterMs: SessionAccount.retryAfterMsFromRes(res),
        usedToken: used,
      };
    }
    return {
      ok: Boolean(res && res.ok),
      me,
      status: res ? res.status : 0,
      res,
      retryAfterMs: SessionAccount.retryAfterMsFromRes(res),
      usedToken: used,
    };
  },
  limiter: apiHostLimiter,
  onPaused: () => {
 try { broadcastSettings(); } catch { /* ignore */ }
  },
});

function forwardIntelEvents(events, source) {
  if (!IntelGate.intelSharingOn(settings)) {
    intelUploader.dropAll();
    if (geidMap) geidMap.dropPending();
    return;
  }
  // 0.1.119 hard rule: outputs only carry first-hand data. Anything received
  // from another user is never forwarded (SENTRY rejects it too).
  // name mission members from the geid/name map when known.
  const own = IntelGate.resolveMissionMembers(
    IntelGate.firstHandOnly(events),
    (geid) => (contactBook && typeof contactBook.handleForGeid === "function" ? contactBook.handleForGeid(geid) : ""),
  );
  DataStatus.noteUpload(dataStatus, own.length);
  intelUploader.forward(own, source);
}

const geidSelf = createGeidSelf({
  // 0.1.121: sharing implies it; no separate switch any more.
  enabled: () => IntelGate.intelSharingOn(settings),
  signedIn: () => Boolean(settings.sessionToken),
  getShard: () => intelStreamShard(),
  fetchShared: (shard) => intelStreamFetch(`/api/v1/overlay/geid-map/shared?shard_id=${encodeURIComponent(shard)}`),
  onResolve: (geid, handle) => {
    if (contactBook && typeof contactBook.learnGeid === "function" && contactBook.learnGeid(geid, handle)) {
      broadcastContacts();
    }
  },
});
// Last shard this client told SENTRY it was on. Leaving it (menu, hop, quit)
// sends one explicit "left_shard" so the server stops routing that shard's intel.
let intelBeatShard = "";

let intelPollBusy = false;
async function pollIntelStream() {
  if (!IntelGate.intelSharingOn(settings)) return;
  // 0.1.109: never overlap polls, and skip ticks while the shared gate is closed.
  if (intelPollBusy || sentryLanes.waitMs("heartbeat") > 0) return;
  intelPollBusy = true;
  try {
    await pollIntelStreamOnce();
  } finally {
    intelPollBusy = false;
  }
}

// 0.1.119 new-sharer defaults (overlay-data-sources-ux.md 5a): a NEW sharer on
// your server starts on; org members inherit the org's last cascade. Checked
// at most every 30 s. Only ever changes inbound (Receive) switches.
let lastSharerCheckAt = 0;
async function applyNewSharerDefaults() {
  if (Date.now() - lastSharerCheckAt < 30000) return;
  lastSharerCheckAt = Date.now();
  const data = await intelStreamFetch("/api/v1/overlay/intel-stream/presence");
  if (!data || !Array.isArray(data.sources)) return;
  const plan = SharerRules.decideNewSharers(data.sources, settings);
  if (!plan.changed) return;
  for (const sub of plan.subscribe.slice(0, 20)) {
    await intelStreamFetch("/api/v1/overlay/intel-stream/subscribe", {
      method: "POST",
      body: { handle: sub.handle, subscribed: sub.on },
    });
  }
  const patch = { knownSharers: plan.known };
  if (Object.keys(plan.filters).length) patch.sharerFilters = { ...(settings.sharerFilters || {}), ...plan.filters };
  settings = { ...settings, ...patch };
  saveSettings();
  broadcastSettings();
}

async function pollIntelStreamOnce() {
  const shardId = intelStreamShard();
  applyNewSharerDefaults().catch(() => {});
  intelUploader.flushPending();
  const beat = {
    shard_id: shardId,
    forwarding: true,
    overlay_version: OVERLAY_VERSION,
    parsepack_hashId: parsepackClient ? parsepackClient.currentHashId() : undefined,
    shard_evidence: intelStreamShardEvidence(shardId),
    ...geidSelf.heartbeatFields(),
  };
  if (!shardId && intelBeatShard) beat.left_shard = true;
  const beatRes = await intelStreamFetch("/api/v1/overlay/intel-stream/heartbeat", {
    method: "POST",
    body: beat,
  });
  if (beatRes) {
    intelBeatShard = shardId;
    // 0.1.115 pending reminders: answers to geids we asked about on this server
    // that someone mapped later. Delivered once by SENTRY; no retry logic here.
    if (geidMap && Array.isArray(beatRes.geid_answers)) geidMap.deliver(beatRes.geid_answers);
    geidSelf.onHeartbeat(beatRes);
    geidSelf.pullShared().catch(() => {});
  }
  const data = await intelStreamFetch(
    `/api/v1/overlay/intel-stream/events?since_id=${intelStreamSinceId}&limit=80`,
  );
  // Re-check after the fetch: a poll already in flight when sharing turns off
  // must not advance the cursor or ingest Events / contacts.
  IntelGate.applySharedPollResult(data, {
    sharingOn: () => IntelGate.intelSharingOn(settings),
    sinceId: intelStreamSinceId,
    nextSinceId: IntelStream.nextSinceId,
    advanceCursor: (id) => { intelStreamSinceId = id; },
    noteRemote: () => gameLogWatchdog.noteRemoteIntel(),
    toContactEvents: IntelStream.toContactEvents,
    allowShared: (ev) => ContactOrigin.allowShared(ev.origins, settings, ev.senderHandle),
    noteShared: (ev, ok) => {
      DataStatus.noteShared(dataStatus, ev.senderHandle, ok, ev.origins);
      if (ok) DataStatus.noteHub(dataStatus, DataStatus.hubKind(ev), "shared", 1);
    },
    sendLookupOnly: sendSharedLookupOnly,
    noteNarrative,
    ingestContacts: (rows) => {
      if (contactBook && rows.length) {
        contactBook.ingest(rows);
        broadcastContacts();
        return { appliedAssoc: contactBook.lastAppliedAssoc() };
      }
      return { appliedAssoc: [] };
    },
  });
}

// 0.1.120: Data view collapsed groups, { "debug": true, "org:WKS": true }. Ids only.
function normalizeCollapsed(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw).slice(0, 200)) {
    const key = String(k || "").slice(0, 80);
    if (key && /^[A-Za-z0-9:_\-. ]+$/.test(key) && typeof v === "boolean") out[key] = v;
  }
  return out;
}

function normalizeValves(raw, keys) {
  const out = {};
  const src = raw && typeof raw === "object" ? raw : {};
  for (const k of keys) if (src[k] === false) out[k] = false;
  return out;
}

/** 0.1.119 local input valves: only what feeds YOUR lists (uploads unchanged).
 * 0.1.138 (ticket 1170): the Kill feed valve is retired; normalizeValves drops the key
 * on load/save and this guard ignores any stale stored value so kills are never hidden. */
function localValveOn(origin) {
  if (origin === "kill_feed") return true;
  const v = settings.localSourceValves || {};
  return v[origin] !== false;
}

function normalizeSharerFilters(raw) {
  const out = {};
  const src = raw && typeof raw === "object" ? raw : {};
  for (const [h, f] of Object.entries(src).slice(0, 500)) {
    const k = String(h || "").trim().toLowerCase();
    if (!k || !/^[a-z0-9_-]{1,64}$/.test(k) || !f || typeof f !== "object") continue;
    const clean = {};
    for (const key of ContactOrigin.FILTER_KEYS) if (typeof f[key] === "boolean") clean[key] = f[key];
    out[k] = clean;
  }
  return out;
}

function normalizeOrgCascades(raw) {
  const out = {};
  const src = raw && typeof raw === "object" ? raw : {};
  for (const [sid, c] of Object.entries(src).slice(0, 200)) {
    const k = String(sid || "").trim().toUpperCase();
    if (!k || !/^[A-Z0-9_-]{1,32}$/.test(k) || !c || typeof c !== "object") continue;
    const rec = { at: Number(c.at) || 0 };
    if (typeof c.valve === "boolean") rec.valve = c.valve;
    if (c.filter && typeof c.filter === "object") rec.filter = ContactOrigin.normalizeFilter(c.filter);
    out[k] = rec;
  }
  return out;
}

function normalizeKnownSharers(raw) {
  const out = {};
  const src = raw && typeof raw === "object" ? raw : {};
  for (const [h, t] of Object.entries(src).slice(0, 2000)) {
    const k = String(h || "").trim().toLowerCase();
    if (k && /^[a-z0-9_-]{1,64}$/.test(k)) out[k] = Number(t) || 1;
  }
  return out;
}

/** 0.1.138 (ticket 1172): normalizeSharerOrgs is retired. The 0.1.137 book
 * listed the sender's PUBLIC orgs and produced org headers for orgs the viewer
 * is not in. The book is cleared on load and on every settings patch; grouping
 * now reads the share grants (via_routes / via / share-history). */

/** 0.1.119 Data panel status (local only). */
function buildDataStatus() {
  const now = Date.now();
  let tail = {};
  try { tail = gameLogTailer.getTailState() || {}; } catch { tail = {}; }
  const inputs = dataStatus.inputs;
  const lastLineAt = (inputs.gamelog_lines && inputs.gamelog_lines.last) || 0;
  const shard = intelStreamShard();
  const gl = DataStatus.gameLogState({
    enabled: settings.gameLogEnabled,
    error: lastGameLogStatus.ok === false ? (lastGameLogStatus.error || "read error") : "",
    path: tail.path || settings.gameLogPath || "",
    warning: gameLogWatchdog.warning ? gameLogWatchdog.warning() : "",
    lastLineAt,
    now,
    shard,
    gameRunning: false,
  });
  const readerLast = Math.max(...["global_chat", "hud"].map((k) => (inputs[k] && inputs[k].last) || 0));
  const rd = DataStatus.readerState({ enabled: settings.scannerEnabled, lastAt: readerLast, now });
  const sharingOn = IntelGate.intelSharingOn(settings);
  const up = DataStatus.uploadsState({
    sharingOn: settings.intelStreamEnabled === true,
    signedIn: Boolean(settings.sessionToken),
    lastError: lastUploadError,
    today: dataStatus.uploads.today,
    gameLog: gl,
    destinations: 1,
  });
  return {
    now,
    me: { shard, signedIn: Boolean(settings.sessionToken) },
    gamelog: { ...gl, path: tail.path || settings.gameLogPath || "", lastLineAt, today: (inputs.gamelog_lines && inputs.gamelog_lines.today) || 0, history: tail.history || null, archive: settings.archiveLogsEnabled === true ? archiveReader.status() : null },
    cache: (() => { try { return apiCache.stats(); } catch { return null; } })(),
    reader: { ...rd, lastAt: readerLast },
    inputs,
    shared: dataStatus.shared,
    uploads: { ...up, last: dataStatus.uploads.last, today: dataStatus.uploads.today, queued: intelUploader.pendingCount(), sharingOn },
    sentry: { busyMs: sentryLanes.waitMs("heartbeat"), coreBusyMs: sentryLanes.waitMs("core") },
    debug: buildDebugStatus(),
    // 0.1.121 Identity tracker + Global Identity Mapping.
    hub: DataStatus.hubRates(dataStatus),
    lookups: { ...(dataStatus.lookups || { total: 0, last: 0 }) },
    identity: contactBook && contactBook.identityStats ? contactBook.identityStats(settings.contactsFalloffMs) : {},
    geidMap: { on: settings.geidMapEnabled === true, ...(dataStatus.geidMap || {}) },
  };
}

// 0.1.120: real per-type debug output counts (this session). Off = no counts.
let telemetrySentSeen = 0;
function buildDebugStatus() {
  const q = {};
  const safe = (fn) => { try { return Number(fn()) || 0; } catch { return 0; } };
  q.gameLogDebugForward = safe(() => verboseForwarder.stats().queued) + safe(() => verboseSendQueue.stats().queued);
  q.parsepackUnknownsForward = safe(() => getDebugSpool().items().filter((it) => it && it.unknowns).length);
  let tel = {};
  try { tel = overlayTelemetry.stats() || {}; } catch { tel = {}; }
  const sentNow = Number(tel.sent) || 0;
  if (sentNow > telemetrySentSeen) {
    const d = sentNow - telemetrySentSeen;
    telemetrySentSeen = sentNow;
    // One telemetry queue carries both health reports and extra telemetry.
    DataStatus.noteDebug(dataStatus, "telemetry", { sent: d });
  }
  const telRec = { ...((dataStatus.debug || {}).telemetry || {}), errors: Number(tel.dropped) || 0 };
  q.healthTelemetry = Number(tel.queued) || 0;
  q.telemetryExtra = q.healthTelemetry;
  // 0.1.140 (READER-1, ticket 1422): reader debug capture is removed; the
  // stale readerDebug row is dropped from any stored status book.
  if (dataStatus.debug) delete dataStatus.debug.readerDebug;
  const rec = (key) => (key === "healthTelemetry" || key === "telemetryExtra" ? telRec
    : (dataStatus.debug || {})[key]);
  const out = {};
  for (const key of ["gameLogDebugForward", "parsepackUnknownsForward", "healthTelemetry", "telemetryExtra", "forwardClientLogs"]) {
    const on = key === "gameLogDebugForward" ? verboseWanted()
      : key === "parsepackUnknownsForward" ? unknownsWanted()
        : settings[key] === true && Boolean(settings.sessionToken);
    out[key] = DataStatus.debugRowState(on, rec(key), key === "forwardClientLogs" ? 0 : q[key]);
    if (key === "healthTelemetry" || key === "telemetryExtra") out[key].sharedQueue = true;
  }
  return out;
}

function findGameLogCandidates() {
  const seen = new Set();
  const out = [];
  const roots = [];
  if (process.platform === "win32") {
    for (const d of "CDEFGHIJ") {
      for (const base of ["Program Files\\Roberts Space Industries\\StarCitizen", "Roberts Space Industries\\StarCitizen", "RSI\\StarCitizen", "Games\\Roberts Space Industries\\StarCitizen", "StarCitizen"]) {
        for (const ch of ["LIVE", "PTU", "EPTU", "TECH-PREVIEW", "HOTFIX"]) roots.push(`${d}:\\${base}\\${ch}\\Game.log`);
      }
    }
  }
  const list = [settings.gameLogPath].concat(gameLogTailer.DEFAULT_CANDIDATES || [], roots).filter(Boolean);
  for (const p of list) {
    const k = String(p).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    try {
      const st = fs.statSync(p);
      if (st.isFile()) out.push({ path: p, mtimeMs: st.mtimeMs, size: st.size });
    } catch { /* not there */ }
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out.slice(0, 8);
}

function normalizeSharedOrigins(raw) {
  const out = {};
  const src = raw && typeof raw === "object" ? raw : {};
  for (const o of ContactOrigin.ORIGINS) {
    if (o === "global_chat") continue; // includeGlobalChatContacts
    if (src[o] === false) out[o] = false;
  }
  return out;
}

function sendSharedLookupOnly(handles) {
  const unique = [...new Map(handles.map((h) => [String(h).toLowerCase(), String(h)])).values()].slice(0, 40);
  // The hidden reader host runs app.js (SentryApi + its 10 min profile cache) all session.
  const host = readerHostWindow;
  if (!unique.length || !host || host.isDestroyed()) return;
  try { host.webContents.send("contacts:lookup-only", unique); } catch { /* window closing */ }
}

// 0.1.112 shard geid map. 0.1.113: two-way and OFF by default (Options -> Data &
// Privacy). Off means no reports AND no lookups; the server enforces it too.
  // 0.1.115: no table download; unnamed geids are looked up in small batches.
let geidMap = null;
let geidTimer = null;
let geidBroadcastPending = false;
function startGeidMap() {
  if (geidMap) return;
  geidMap = createGeidMap({
    validHandle: (h) => LogParse.isPlausibleHandle(h),
    enabled: () => settings.geidMapEnabled === true,
    signedIn: () => Boolean(settings.sessionToken),
    getShard: () => intelStreamShard(),
    api: {
      report: (body) => intelStreamFetch("/api/v1/overlay/geid-map/report", { method: "POST", body }).then((res) => {
        if (res) DataStatus.noteGeidMap(dataStatus, "pushed", Array.isArray(body && body.pairs) ? body.pairs.length : 0);
        return res;
      }),
      // 0.1.115: small batches of unnamed geids on the overlay's current shard; no table download.
      lookup: (geids) => intelStreamFetch(
        `/api/v1/overlay/geid-map/lookup?${geids.map((g) => `geid=${encodeURIComponent(g)}`).join("&")}`,
        { statusOnError: true },
      ).then((res) => {
        if (res && Array.isArray(res.found)) DataStatus.noteGeidMap(dataStatus, "received", res.found.length);
        return res;
      }),
    },
    onResolve: (geid, handle) => {
      if (!contactBook || typeof contactBook.learnGeid !== "function") return;
      if (contactBook.learnGeid(geid, handle) && !geidBroadcastPending) {
        geidBroadcastPending = true;
        setTimeout(() => { geidBroadcastPending = false; broadcastContacts(); }, 250);
      }
    },
    log: (level, msg) => { try { overlayLogs.push(level, "geid", msg); } catch { /* ignore */ } },
  });
  geidTimer = setInterval(() => {
    // Core lane, never overlapping; skipped while the heartbeat lane is backing off.
    if (sentryLanes.waitMs("heartbeat") > 0) return;
    geidMap.step().catch(() => {});
  }, 5000);
}

function applyIntelStreamLoop() {
  if (intelStreamTimer) {
    clearInterval(intelStreamTimer);
    intelStreamTimer = null;
  }
  try { accountBinder.noteSharing(settings.intelStreamEnabled === true); } catch { /* ignore */ }
  if (!settings.intelStreamEnabled) {
    intelUploader.dropAll(); // sharing off: nothing queued may leave later
    if (narrativeBuffer.removeShared() > 0) scheduleNarrativeBroadcast();
    return;
  }
  pollIntelStream().catch(() => {});
  intelStreamTimer = setInterval(() => {
    pollIntelStream().catch(() => {});
  }, 5000);
}

function appIconPath() {
  return path.join(__dirname, "..", "renderer", "icon.png");
}

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

// 0.1.137 (ticket 1008): the per-resolution layout book. Keys are short
// strings made only of an optional display id and a client-area width x
// height (see GameWindow.layoutKeyFromRect); values are serialized layouts
// (fractional item positions). Unknown or malformed entries are dropped, so
// a corrupt book can never break the overlay: it falls back to hudLayout.
// Key and book validation live in game-window.js (GameWindow.
// normalizeHudLayoutKey / normalizeHudLayoutByKey) so the ipc handlers and
// the unit tests share one definition.

function normalizeHudLayoutKey(key) {
  return GameWindow.normalizeHudLayoutKey(key);
}

function normalizeHudLayoutByKey(book) {
  return GameWindow.normalizeHudLayoutByKey(book, HudLayout);
}

function currentHudLayoutKey(payload) {
  // The key the overlay paints over right now: the game-window client area
  // with the tracker display id when available, else the fallback monitor
  // (its user-chosen display id when set). "" while detached with no usable
  // rect. payload is the hud-state record (attached/bounds/clientArea/
  // displayId), never a monitor name or address.
  const src = payload && typeof payload === "object" ? payload : {};
  if (src.attached) {
    const key = GameWindow.layoutKeyFromRect(src.clientArea || src.bounds, src.displayId);
    if (key) return key;
  }
  const flags = GameWindow.gameWaitingFlags(src, GameWindow.hudAttachSupported());
  if (flags.fallback) {
    const bounds = src.bounds || lastGameHudBounds || fallbackHudBounds();
    const monitorId = Number.isInteger(settings.fallbackMonitorId) && settings.fallbackMonitorId > 0
      ? settings.fallbackMonitorId
      : null;
    return GameWindow.layoutKeyFromRect(bounds, monitorId);
  }
  return "";
}

function loadSettings() {
  let parsed = {};
  try {
    const raw = fs.readFileSync(settingsPath(), "utf8");
    parsed = JSON.parse(raw);
    settings = { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    settings = { ...DEFAULT_SETTINGS };
    parsed = {};
  }
  settings.opacity = clamp(Number(settings.opacity) || DEFAULT_SETTINGS.opacity, 0.25, 1);
  settings.width = clamp(Number(settings.width) || DEFAULT_SETTINGS.width, 320, 1200);
  settings.height = clamp(Number(settings.height) || DEFAULT_SETTINGS.height, 360, 1200);
  settings.scanIntervalMs = clamp(Number(settings.scanIntervalMs) || DEFAULT_SETTINGS.scanIntervalMs, 800, 8000);
  // Keep the saved reader choice; the hidden reader host resumes it once
  // sign-in confirms access (forcing it off here meant the reader never ran
  // after a restart even though the setting said on, ).
  settings.scannerEnabled = Boolean(settings.scannerEnabled);
  settings.nameReaderEngine = SettingsDefaults.normalizeNameReaderEngine(settings.nameReaderEngine);
  if (!["above", "below", "left", "right"].includes(settings.tagPlacement)) {
    settings.tagPlacement = "below";
  }
  settings.muteUpdateNotifications = Boolean(settings.muteUpdateNotifications);
  settings.updateChannel = getUpdateChannel({ updateChannel: parsed && parsed.updateChannel });
  settings.updateTarget = SettingsSecurity.normalizeUpdateTarget(parsed && parsed.updateTarget);
  if (Object.prototype.hasOwnProperty.call(parsed, "autoApplyUpdates") && parsed.autoApplyUpdates != null) {
    settings.autoApplyUpdates = Boolean(parsed.autoApplyUpdates);
  } else {
    settings.autoApplyUpdates = true;
  }
  if (!["compact", "standard", "wide"].includes(settings.density)) {
    settings.density = "standard";
  }
  settings.searchCitizensOnly = settings.searchCitizensOnly !== false;
  settings.collapseResultsOnSelect = Boolean(settings.collapseResultsOnSelect);
  settings.shrinkResultsToFit = Boolean(settings.shrinkResultsToFit);
  settings.showPendingResults = Boolean(settings.showPendingResults);
  settings.lastQuery = String(settings.lastQuery || "");
  settings.lastBriefType = ["citizen", "organization"].includes(settings.lastBriefType)
    ? settings.lastBriefType
    : "";
  settings.lastBriefId = String(settings.lastBriefId || "");
  settings.sessionToken = readSessionToken(parsed);
  settings.sessionAccountId = IntelGate.normalizeAccountId(parsed && parsed.sessionAccountId);
  try {
    SessionAccount.bindRestoredIdentity(
      intelUploader.noteSession,
      settings.sessionToken,
      settings.sessionAccountId,
    );
 } catch { /* ignore */ }
  settings.citizenBriefFields = BriefFields.normalize("citizen", settings.citizenBriefFields);
  settings.orgBriefFields = BriefFields.normalize("organization", settings.orgBriefFields);
  settings.contactsFalloffMs = ContactModel.clampFalloff(settings.contactsFalloffMs);
  settings.contactsAutoOpen = settings.contactsAutoOpen !== false;
  SettingsDefaults.applyLocationSplit(settings, parsed); //, before normalize
  settings.contactsColumns = ContactModel.normalize(settings.contactsColumns);
  settings.shipColumns = ContactModel.normalize(settings.shipColumns, "ship");
  settings.contactWorkspace = ContactViews.normalize(settings.contactWorkspace);
  settings.contactsFilters = ContactModel.normalizeFilters(settings.contactsFilters);
  settings.contactsWidth = clamp(Number(settings.contactsWidth) || DEFAULT_SETTINGS.contactsWidth, 520, 1600);
  settings.contactsHeight = clamp(Number(settings.contactsHeight) || DEFAULT_SETTINGS.contactsHeight, 360, 1200);
  settings.contactsTextScale = clamp(Number(settings.contactsTextScale) || DEFAULT_SETTINGS.contactsTextScale, 0.8, 1.6);
  const mainWinMigrated = WindowPolicy.migrateMainWindowSettings(parsed);
  // 0.1.137: one-time migration - testers who inherited the old default-on
  // value get a normal window until they opt in; after that, an explicit on
  // value is kept. New installs get off.
  settings.alwaysOnTop = mainWinMigrated.alwaysOnTop === true;
  settings.alwaysOnTopPinMigrated = mainWinMigrated.pinMigrated === true;
  WindowPolicy.stripRetiredMainWindowSettings(settings);
  const hudMigrated = GameWindow.migrateHudSettings(parsed);
  settings.hudEnabled = GameWindow.clampHudEnabled(hudMigrated.hudEnabled);
  settings.hudEditorHotkey = String(hudMigrated.hudEditorHotkey || DEFAULT_SETTINGS.hudEditorHotkey);
  settings.hudFeedTtlMs = GameWindow.clampFeedTtl(hudMigrated.hudFeedTtlMs);
  settings.hudLayout = Array.isArray(hudMigrated.hudLayout && hudMigrated.hudLayout.items)
    ? HudLayout.serializeLayout(HudLayout.normalizeLayout(hudMigrated.hudLayout))
    : HudLayout.serializeLayout(HudLayout.defaultLayout());
  // 0.1.138 spike (ticket 1039): hidden Wayland XWayland overlay setting.
  // Strict boolean; default false keeps the current behavior.
  settings.overlayWaylandXwayland = settings.overlayWaylandXwayland === true;
  // 0.1.137 (ticket 1008): per-resolution layout book. Testers who only have
  // the single fractional hudLayout get one keyed entry seeded from it, so
  // their arrangement survives the switch to per-resolution keys.
  settings.hudLayoutByKey = normalizeHudLayoutByKey(hudMigrated.hudLayoutByKey);
  if (!Object.keys(settings.hudLayoutByKey).length
    && Array.isArray(hudMigrated.hudLayout && hudMigrated.hudLayout.items)
    && hudMigrated.hudLayout.items.length) {
    const seed = GameWindow.layoutKeyFromRect(settings.hudLayout.host, null);
    if (seed) settings.hudLayoutByKey[seed] = HudLayout.serializeLayout(HudLayout.normalizeLayout(hudMigrated.hudLayout));
  }
  // 0.1.138 (OPT-138-06, OPT-138-07): the shared overlay-settings model. A
  // settings file without overlayConfig (or with garbage in it) migrates the
  // name-reader branch once from the old tag slots; stored schema-1/2
  // configs normalize in place. Legacy keys are never modified.
  settings.overlayConfig = OverlayConfig.normalizeForLoad(parsed.overlayConfig, parsed);
  settings.includeGlobalChatTags = Boolean(settings.includeGlobalChatTags);
  settings.includeGlobalChatContacts = Boolean(settings.includeGlobalChatContacts);
  settings.sharedOriginContacts = normalizeSharedOrigins(settings.sharedOriginContacts);
  settings.acceptUnknownSourceShared = settings.acceptUnknownSourceShared !== false;
  settings.sharerFilters = normalizeSharerFilters(settings.sharerFilters);
  settings.groupSharersByOrg = settings.groupSharersByOrg === true;
  settings.orgCascades = normalizeOrgCascades(settings.orgCascades);
  settings.knownSharers = normalizeKnownSharers(settings.knownSharers);
  // 0.1.138 (ticket 1172): the 0.1.137 sharerOrgs book listed the sender's PUBLIC
  // orgs, which produced org headers for orgs the viewer is not in. Retire it on
  // load: clear the book so old entries can never bring those headers back; the
  // settings file still loads normally. Grouping now reads the share grants
  // (via_routes / via / share-history).
  if (Object.keys((settings.sharerOrgs && typeof settings.sharerOrgs === "object") ? settings.sharerOrgs : {}).length) {
    settings.sharerOrgsBookCleared = true;
  }
  settings.sharerOrgs = {};
  settings.reduceAnimation = settings.reduceAnimation === true;
  settings.showOrgActivities = settings.showOrgActivities === true;
  settings.sharersOnlineOnly = settings.sharersOnlineOnly === true;
  settings.showAllShardInputs = settings.showAllShardInputs === true;
  settings.showOrgGroupAvatars = settings.showOrgGroupAvatars !== false;
  settings.eventLogColumns = SettingsDefaults.normalizeEventLogColumns(settings.eventLogColumns);
  settings.eventLogFilter = String(settings.eventLogFilter || "all").slice(0, 40);
  settings.eventLogColumnFilters = SettingsDefaults.normalizeEventLogColumnFilters(settings.eventLogColumnFilters);
  settings.eventLogTimeMode = SettingsDefaults.normalizeEventLogTimeMode(settings.eventLogTimeMode);
  settings.dataCollapsed = normalizeCollapsed(settings.dataCollapsed);
  // 0.1.138 (ticket 1170): the Kill feed valve is retired. normalizeValves drops the stored
  // kill_feed key here (old settings files still load), so kills are never hidden by it again.
  settings.localSourceValves = normalizeValves(settings.localSourceValves, ["hud", "nearby_ships"]);
  settings.listValves = normalizeValves(settings.listValves, ["players", "ships"]);
  settings.readerChatRegion = normalizeChatRegion(settings.readerChatRegion);
  settings.autoOpenTargeted = settings.autoOpenTargeted !== false;
  settings.readerSlots = normalizeSlots(settings.readerSlots);
  settings.openAtLogin = Boolean(settings.openAtLogin);
  settings.gameLogEnabled = Boolean(settings.gameLogEnabled);
  settings.gameLogPath = String(settings.gameLogPath || "");
  settings.apiMaxInflight = clampMaxInflight(settings.apiMaxInflight);
  delete settings.verboseLogForward;
  settings.gameLogDebugForward = settings.gameLogDebugForward === true;
  settings.geidMapEnabled = settings.geidMapEnabled === true;
  settings.archiveLogsEnabled = settings.archiveLogsEnabled === true;
  settings.archiveLogsWeeks = ArchiveReader.clampWeeks(settings.archiveLogsWeeks);
  settings.geidSelfMode = true; // 0.1.121: always on while sharing (was a switch)
  Object.assign(settings, Privacy.migrateSettings0119(parsed));
  settings.telemetryExtra = settings.telemetryExtra === true;
  settings.gameTelemetryInstallPath = TelemetryDiscovery.localPath(settings.gameTelemetryInstallPath);
  settings.gameTelemetryEnabled = TelemetrySettings.normalizeGameTelemetryEnabled(settings.gameTelemetryEnabled);
  // TEL-138-06 (): the warning book normalizes over its defaults
  // (missing keys get defaults; junk falls back per warning).
  settings.gameTelemetryWarnings = TelemetryWarnings.normalizeWarnings(settings.gameTelemetryWarnings);
  settings.telemetrySessionCheck = settings.telemetrySessionCheck === true;
  settings.forwardClientLogs = settings.forwardClientLogs === true;
  settings.showUnnamedShips = settings.showUnnamedShips === true;
  settings.hidePartyContacts = Boolean(settings.hidePartyContacts);
  settings.partyOnlyContacts = Boolean(settings.partyOnlyContacts);
  settings.hideStowedShips = Boolean(
    settings.hideStowedShips != null ? settings.hideStowedShips : settings.stowRemovesShips,
  );
  settings.stowRemovesShips = Boolean(settings.hideStowedShips);
  if (!settings.uiWindows || typeof settings.uiWindows !== "object") settings.uiWindows = {};
  settings.apiBase = SettingsSecurity.allowedApiBaseOrDefault(settings.apiBase);
  const rewrittenDisplay = ContactModel.rewriteRetiredContactsDisplayModes(settings);
  if (rewrittenDisplay) {
 try { saveSettings(); } catch { /* ignore */ }
  }
  settings.uiPreviewHud = true;
  settings.streamsShowOnlyActive = settings.streamsShowOnlyActive !== false;
  settings.colorByReputation = settings.colorByReputation === true;
  // 0.1.126: new defaults only for keys this user never stored, then quick bar keys.
  SettingsDefaults.applyNewDefaults(settings, parsed);
  // DEV-NEXT-DBG-1: development mode (development build or Development release
  // channel) turns local debug logging and the three SENTRY debug uploads on by
  // default; an explicitly stored user choice always wins, and the defaults
  // themselves are never persisted as user choices.
  devDebugStoredKeys = DevDebug.storedKeys(parsed);
  DevDebug.applyDefaults(settings, parsed, DevDebug.isDevelopmentMode({
    buildChannel: BUILD_CHANNEL,
    updateChannel: settings.updateChannel,
  }));
  SettingsDefaults.applyLocationColumnDefault(settings, parsed);
  settings.stowRemovesShips = Boolean(settings.hideStowedShips);
  SettingsDefaults.normalizeQuickBar(settings, parsed);
  settings.drawerSide = normalizeDrawerSide(settings.drawerSide);
  if (process.env.SENTRY_OVERLAY_UI_FIXTURE !== "1") delete settings.uiFixture;
}

function readSessionToken(parsed) {
  const enc = parsed && parsed.sessionTokenEnc;
  if (enc && safeStorage && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(String(enc), "base64"));
    } catch {
      return "";
    }
  }
  return String((parsed && parsed.sessionToken) || "");
}

function persistableSettings() {
  const out = { ...settings };
  WindowPolicy.stripRetiredMainWindowSettings(out);
  delete out.sessionToken;
  delete out.sessionTokenEnc;
  delete out.intelAccountCheckPaused;
  delete out.uiFixture;
  // DEV-NEXT-DBG-1: never write an effective default as if the user chose it.
  // Keys the user never explicitly stored stay out of settings.json, so a
  // switch back to the Stable channel returns them to the stable defaults.
  DevDebug.stripUnstored(out, devDebugStoredKeys);
  const token = String(settings.sessionToken || "");
  const accountId = IntelGate.normalizeAccountId(settings.sessionAccountId);
  if (!token) {
    delete out.sessionAccountId;
    return out;
  }
  if (accountId) out.sessionAccountId = accountId;
  else delete out.sessionAccountId;
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    try {
      out.sessionTokenEnc = safeStorage.encryptString(token).toString("base64");
      return out;
    } catch {
      /* fall through */
    }
  }
  out.sessionToken = token;
  return out;
}

// DEV-NEXT-DBG-1: extra local debug detail, only while localDebugLogging is
// effectively on. Local overlay log only: never uploaded, never shared, and
// Star Citizen telemetry is never written into it. logs.js keeps its existing
// secret/identity masking on every line.
function localDebug(source, message) {
  if (!DevDebug.shouldDebugLog(settings)) return;
  try { overlayLogs.push("debug", source, String(message).slice(0, 800)); } catch { /* ignore */ }
}

function saveSettings() {
  // OPT-138-23: a factory reset is running: never rewrite settings.json.
  if (factoryResetting) return;
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(persistableSettings(), null, 2));
  } catch (err) {
    console.error("settings save failed", err && err.message);
  }
}

// OPT-138-23 (ticket 1095): the factoryReset:run handler. Requires the exact
// confirm string, sets the factoryResetting flag (so saveSettings, the
// contact-book persist and the log flush stop writing), deletes the planned
// items, clears session storage, turns the login item off and restarts.
// AppImage-aware relaunch. Any failure is reported with what was and was
// not deleted; the app still does not rewrite settings.
function runFactoryReset(args) {
  const confirm = args && typeof args === "object" ? args.confirm : "";
  if (confirm !== FactoryReset.CONFIRM_STRING) {
    return { ok: false, error: "confirm must be exactly " + FactoryReset.CONFIRM_STRING };
  }
  const userDataDir = app.getPath("userData");
  const plan = FactoryReset.planFactoryReset(userDataDir);
  // Stop every rewrite path before deleting anything.
  factoryResetting = true;
  overlayLogs.setPersistAllowed(false);
  const result = FactoryReset.runFactoryReset(plan, {
    userDataDir,
    fs,
    path,
    homeDir: app.getPath("home"),
    beforeRestart: () => {
      // OPT-138-23: canPersist (factoryResetting) blocks apiCache.flush from
      // writing, so this no-op here is safe. The contact book flush is gated
      // by its own canPersist hook and is also a no-op during a reset.
      try { apiCache.flush(); } catch { /* ignore */ }
      try { if (contactBook) contactBook.flush(); } catch { /* ignore */ }
    },
    clearStorage: () => {
      try { session.defaultSession.clearStorageData(); } catch { /* ignore */ }
    },
    setLoginItemOff: () => {
      try { app.setLoginItemSettings({ openAtLogin: false }); } catch { /* ignore */ }
    },
    relaunch: () => {
      const opts = FactoryReset.relaunchOptions(process.env, process.argv);
      app.relaunch(opts);
    },
    exit: (code) => app.exit(code),
  });
  if (!result.ok) {
    console.error("factory reset failed", result.errors.join("; "));
  }
  return result;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

const SLOT_VALUES = new Set(["", "org", "tags", "reputation"]);

function normalizeSlots(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const pick = (key, fallback) => (SLOT_VALUES.has(src[key]) ? src[key] : fallback);
  return {
    top: pick("top", "org"),
    right: pick("right", "tags"),
    bottom: pick("bottom", "reputation"),
    left: pick("left", ""),
  };
}

function previewHudOn() {
  return true;
}

function overlayChromeOpts() {
  // Main window is always an opaque BrowserWindow on Windows and Linux.
  // Window-level opacity still applies via setOpacity; never use a
  // transparent color key (Windows would click-through the empty pixels).
  return WindowPolicy.mainWindowChromeOpts();
}

function classicWindowChromeOpts() {
  return { frame: false, transparent: false, backgroundColor: "#0d1b2a" };
}

function clickThroughTargets() {
  // WindowPolicy.clickThroughTargetKinds() is empty: classic windows are never
  // click-through. Glass name-reader + in-game HUD apply ignore-mouse themselves.
  return WindowPolicy.clickThroughTargetKinds();
}

function hudDrawerOpen() {
  return Boolean(hudDrawerView);
}

function classicWindows() {
  return [
    controlWindow,
    contactsWindow,
    searchWindow,
    settingsWindow,
    feedWindow,
    intelStreamWindow,
    dataFlowWindow,
    reportWindow,
  ].filter((win) => win && !win.isDestroyed());
}

function restoreClassicInput(win) {
  if (!win || win.isDestroyed()) return;
  try {
    if (typeof win.setFocusable === "function") win.setFocusable(true);
    win.setIgnoreMouseEvents(false);
 } catch { /* ignore */ }
}

function applyClassicWindowChrome(win) {
  if (!win || win.isDestroyed()) return;
  // 0.1.137: the main window and its sister windows follow the same pin
  // setting. When pin is on they stay on top; when off they are normal
  // top-level windows. The in-game overlay and name-reader HUD stay
  // topmost regardless (handled in applyAlwaysOnTop / applyWindowChrome).
  if (win === controlWindow) applyMainWindowZOrder(win);
  else applySisterZOrder(win);
  restoreClassicInput(win);
  try { win.setSkipTaskbar(false); } catch { /* ignore */ }
}

// t1410 (DEV-NEXT-ZORDER-1, GitHub ): a classic window keeps the
// requested z-order band, but setAlwaysOnTop is only issued when the
// window's current band differs from the requested one. Re-calling
// setAlwaysOnTop with the same value is not a no-op on Windows: taking a
// window out of the topmost band re-sorts it into the normal band, so the
// settings:set path (which re-applies z-order on every user action) used to
// demote the control panel behind all other windows on that monitor on
// every click. The explicit on->off / off->on toggle still re-applies
// exactly once, because the state really changes.
function zOrderStateMatches(win, want) {
  let current;
  try {
    current = win.isAlwaysOnTop();
  } catch { return false; }
  return current === want;
}

function applySisterZOrder(win) {
  if (!win || win.isDestroyed()) return;
  const want = WindowPolicy.classicAlwaysOnTop(settings);
  if (zOrderStateMatches(win, want)) return;
  try {
    if (want) win.setAlwaysOnTop(true, "screen-saver");
    else win.setAlwaysOnTop(false);
  } catch { /* ignore */ }
}

function applyMainWindowZOrder(win) {
  if (!win || win.isDestroyed()) return;
  const want = WindowPolicy.mainWindowAlwaysOnTop(settings);
  if (zOrderStateMatches(win, want)) return;
  try {
    if (want) win.setAlwaysOnTop(true, "screen-saver");
    else win.setAlwaysOnTop(false);
  } catch { /* ignore */ }
}

function bindMainWindowZOrder(win) {
  if (!win || win.isDestroyed()) return;
  // 0.1.137: z-order only follows the pin setting; no focus/blur re-apply
  // to fix the hover-steals-focus bug.
  applyMainWindowZOrder(win);
}

function applyClickThrough() {
  for (const win of classicWindows()) restoreClassicInput(win);
  applyGameHudInputMode();
}

function drawerChrome() {
  if (previewHudOn()) return { top: 56, bottom: 24, gap: 8 };
  return { top: 32, bottom: 8, gap: 8 };
}

function drawerListMin() {
  return { width: 260, height: 200 };
}

function drawerSideNow() {
  return normalizeDrawerSide(settings.drawerSide);
}

function destroyHudDrawerView(opts) {
  const silent = Boolean(opts && opts.silent);
  if (hudDrawerView) {
    teardownBrowserView(hudDrawerView, controlWindow);
    hudDrawerView = null;
  }
  if (controlWindow && !controlWindow.isDestroyed()) {
    sweepBrowserViews(controlWindow, null);
  }
  hudDrawerName = "";
  if (!silent && controlWindow && !controlWindow.isDestroyed()) {
    controlWindow.webContents.send("hud:drawer", { name: "", side: drawerSideNow() });
  }
  if (!silent) {
    applyClickThrough();
    notifyUiWindows();
    notifyFeedOpen();
  }
}

function beginDrawerCycle() {
  if (drawerCycle) return;
  if (!controlWindow || controlWindow.isDestroyed()) return;
  const b = controlWindow.getBounds();
  drawerRemembered = { x: b.x, y: b.y, width: b.width, height: b.height };
  drawerExpanded = null;
  drawerCycle = true;
}

function ensureDrawerFits(name) {
  if (!controlWindow || controlWindow.isDestroyed()) return;
  beginDrawerCycle();
  const cur = controlWindow.getBounds();
  const needed = drawerNeededSize(cur, drawerSideNow(), drawerMinSize(name), drawerChrome(), drawerListMin());
  if (!needed.grewW && !needed.grewH) return;
  const next = drawerOpenBounds(cur, needed, drawerSideNow());
  const clamped = clampRectToWorkArea(next, workAreaFor(next));
  drawerResizing = true;
  try { controlWindow.setBounds(clamped); } catch { /* ignore */ }
  drawerResizing = false;
  drawerExpanded = {
    grewW: needed.grewW,
    grewH: needed.grewH,
    toWidth: clamped.width,
    toHeight: clamped.height,
  };
}

function restoreDrawerSize() {
  if (!drawerCycle) return;
  const remembered = drawerRemembered;
  const expanded = drawerExpanded;
  drawerCycle = false;
  drawerRemembered = null;
  drawerExpanded = null;
  if (!controlWindow || controlWindow.isDestroyed()) return;
  const cur = controlWindow.getBounds();
  if (!remembered || !expanded) {
    settings.contactsWidth = cur.width;
    settings.contactsHeight = cur.height;
    rememberWin("main", controlWindow, true);
    saveSettings();
    return;
  }
  const plan = drawerRestorePlan(remembered, expanded, cur);
  if (!plan.restore) {
    settings.contactsWidth = cur.width;
    settings.contactsHeight = cur.height;
    rememberWin("main", controlWindow, true);
    saveSettings();
    return;
  }
  const clamped = clampRectToWorkArea(plan.bounds, workAreaFor(plan.bounds));
  drawerResizing = true;
  try { controlWindow.setBounds(clamped); } catch { /* ignore */ }
  drawerResizing = false;
  settings.contactsWidth = remembered.width;
  settings.contactsHeight = remembered.height;
  rememberWin("main", controlWindow, true);
  saveSettings();
}

function closeHudDrawer() {
  destroyHudDrawerView();
  restoreDrawerSize();
}

function layoutHudDrawer() {
  if (!hudDrawerView || !controlWindow || controlWindow.isDestroyed()) return;
  const b = controlWindow.getContentBounds();
  const bounds = drawerViewBounds(b, drawerSideNow(), drawerChrome(), drawerListMin());
  try {
    hudDrawerView.setBounds(bounds);
    hudDrawerView.setAutoResize({ width: true, height: true });
 } catch { /* ignore */ }
}

function ensureInteractForDrawer() {
  applyClickThrough();
}

function openHudDrawer(name, file, tab, opts) {
  if (!controlWindow || controlWindow.isDestroyed()) createControlWindow();
  if (!controlWindow || controlWindow.isDestroyed()) return false;
  ensureInteractForDrawer();
  const extraQuery = (opts && opts.query && typeof opts.query === "object") ? opts.query : {};
  const keep = Boolean(opts && (opts.keep || opts.brief || extraQuery.view || extraQuery.add || extraQuery.start));
  const briefId = opts && opts.brief ? String(opts.brief) : "";
  if (hudDrawerName === name && hudDrawerView) {
    if (keep) {
      if (file && (briefId || extraQuery.view || extraQuery.add || extraQuery.start)) {
        const loadOpts = { query: Object.assign({ embed: "1" }, extraQuery) };
        if (briefId) loadOpts.query.brief = briefId;
        hudDrawerView.webContents.loadFile(path.join(__dirname, "..", "renderer", file), loadOpts);
      }
      ensureDrawerFits(name);
      layoutHudDrawer();
      applyClickThrough();
      return true;
    }
    closeHudDrawer();
    return false;
  }
  if (hudDrawerView) destroyHudDrawerView({ silent: true });
  else beginDrawerCycle();
  ensureDrawerFits(name);
  hudDrawerView = new BrowserView({
    webPreferences: {
      preload: path.join(__dirname, file === "settings.html" ? "settings-preload.js" : "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  try { controlWindow.addBrowserView(hudDrawerView); } catch { /* ignore */ }
  sweepBrowserViews(controlWindow, hudDrawerView);
  hudDrawerName = name;
  layoutHudDrawer();
  if (file === "settings.html") {
    hardenRendererContents(hudDrawerView.webContents, { allowFileUrl: packagedSettingsHtmlUrl() });
  }
  const loadOpts = { query: Object.assign({ embed: "1" }, extraQuery) };
  if (briefId) loadOpts.query.brief = briefId;
  if (tab) loadOpts.hash = String(tab);
  hudDrawerView.webContents.loadFile(path.join(__dirname, "..", "renderer", file), loadOpts);
  if (controlWindow && !controlWindow.isDestroyed()) {
    controlWindow.webContents.send("hud:drawer", { name, side: drawerSideNow() });
  }
  notifyUiWindows();
  notifyFeedOpen();
  applyClickThrough();
  return true;
}

function reloadOverlayChrome(opts) {
  const reopenTab = opts && opts.reopenSettingsTab;
  const bounds = controlWindow && !controlWindow.isDestroyed() ? controlWindow.getBounds() : null;
  closeHudDrawer();
  const kill = (win) => {
    if (!win || win.isDestroyed()) return;
    try { win.removeAllListeners("closed"); } catch { /* ignore */ }
    try { win.destroy(); } catch { /* ignore */ }
  };
  kill(searchWindow); searchWindow = null;
  kill(settingsWindow); settingsWindow = null;
  kill(feedWindow); feedWindow = null;
  kill(intelStreamWindow); intelStreamWindow = null;
  kill(reportWindow); reportWindow = null;
  kill(contactsWindow); contactsWindow = null;
  kill(controlWindow); controlWindow = null;
  createControlWindow();
  if (bounds && controlWindow && !controlWindow.isDestroyed()) {
    withProgrammaticBounds(() => {
      try { controlWindow.setBounds(bounds); } catch { /* ignore */ }
    });
  }
  applyClickThrough();
  if (reopenTab) {
    openHudDrawer("settings", "settings.html", reopenTab);
  }
}

function registerClickThroughHotkey() {
  registerOverlayHotkeys();
}

// 0.1.138 (ticket 1071 supervisor correction): ONE session bus is reused for
// the probe and every portal call; it is created exactly once, in the shared
// helper below.
let portalBus = null;
async function portalSessionBus() {
  if (!portalBus) {
    const dbus = require("dbus-next");
    portalBus = dbus.sessionBus();
  }
  return portalBus;
}

// 0.1.138 (ticket 1071): probe whether the xdg-desktop-portal
// GlobalShortcuts interface is present on this session's bus. Returns a
// Promise resolving to true when the portal name owns the Desktop service
// and exposes the GlobalShortcuts interface. Failures (no dbus-next, no
// session bus, portal missing) resolve to false so the X11 grab stays the
// fallback. The result is cached so later calls do not re-probe.
let portalProbePromise = null;
function probePortalShortcutsAvailable() {
  if (portalProbePromise) return portalProbePromise;
  portalProbePromise = (async () => {
    try {
      const bus = await portalSessionBus();
      const obj = await bus.getProxyObject(LinuxHotkey.PORTAL_DESKTOP_NAME, LinuxHotkey.PORTAL_SHORTCUTS_PATH);
      const iface = obj.getInterface(LinuxHotkey.PORTAL_SHORTCUTS_IFACE);
      return Boolean(iface);
    } catch {
      return false;
    }
  })();
  return portalProbePromise;
}

// 0.1.138 (ticket 1071): register the interact-mode accelerator through the
// xdg-desktop-portal GlobalShortcuts interface so KDE Wayland delivers the
// desktop hotkey to the overlay. The Activated signal toggles the mode via
// the same overlayHotkeyHandler used by the X11 grab.

// 0.1.138 (ticket 1071 supervisor correction): the D-Bus sequence follows the
// xdg-desktop-portal GlobalShortcuts spec exactly:
// 1. CreateSession(a{sv}) -> o request_handle. The SESSION handle arrives
// later in the org.freedesktop.portal.Request Response signal
// (results.session_handle); it is NOT the return value.
// 2. BindShortcuts(o session_handle, a(sa{sv}) shortcuts, s parent_window,
// a{sv} options) -> o request; its Response code 0 means bound.
// 3. Activated(o session_handle, s shortcut_id, t timestamp, a{sv}) fires
// on the desktop object; only our session handle + shortcut id match.
// One session bus is reused (never created per call) so the old combo
// cannot keep toggling. On an accelerator change - and when hudEnabled turns
// off - the old session is closed (org.freedesktop.portal.Session.Close) and
// its Activated listener removed before a new session is created.
let portalShortcutsAccel = null; // the accelerator the portal currently owns (null = not bound)
let portalSession = null; // { handle, iface, listener, bindToken }
let portalTokenSeq = 0;

// Pure (testable): close one portal session and drop its Activated listener.
async function closePortalSession(session) {
  if (!session) return;
  if (session.iface && typeof session.iface.removeAllListeners === "function") {
    try { session.iface.removeAllListeners("Activated"); } catch { /* ignore */ }
  }
  if (session.handle) {
    try {
      const sIface = session.handle.getInterface(LinuxHotkey.PORTAL_SESSION_IFACE);
      await sIface.Close();
    } catch { /* the desktop cleans up when the app exits */ }
  }
}

// 0.1.138 (ticket 1071 supervisor correction): wait for the Response signal
// of a portal Request. The listener is subscribed BEFORE the method call is
// made (the portal can emit Response - and destroy the Request object -
// before an introspection round-trip would finish). When the expected request
// path can be computed from the bus unique name and the handle token, a
// low-level bus message handler receives the Signal directly (no proxy
// object, no introspection); with no known path the proxy-interface listener
// is used as a fallback (the old behaviour, best effort). Resolves to the
// parsed { code, results }; rejects on a non-zero code or a timeout. The
// listener is always removed.
function attachPortalResponseListener(bus, requestPath, timeoutMs) {
  const ms = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : 8000;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let lowLevelHandler = null;
    let iface = null;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (lowLevelHandler) {
        try { bus.removeListener("message", lowLevelHandler); } catch { /* ignore */ }
      }
      if (iface) {
        try { iface.removeAllListeners("Response"); } catch { /* ignore */ }
      }
      fn(arg);
    };
    const handleArgs = (...args) => {
      const parsed = LinuxHotkey.parsePortalResponse(args);
      if (!parsed) { finish(reject, new Error("portal Response has the wrong shape")); return; }
      if (parsed.code !== 0) { finish(reject, new Error(`portal request failed (code ${parsed.code})`)); return; }
      finish(resolve, parsed);
    };
    if (requestPath) {
      // Primary: a low-level bus handler filtered by path/interface/member.
      // A Signal message carries the unmarshalled body in msg.body.
      lowLevelHandler = (msg) => {
        try {
          if (!msg || msg.type !== 4) return; // 4 = SIGNAL
          if (msg.path !== requestPath) return;
          if (msg.interface !== LinuxHotkey.PORTAL_REQUEST_IFACE) return;
          if (msg.member !== "Response") return;
          handleArgs(...(Array.isArray(msg.body) ? msg.body : []));
        } catch { /* a bad message must never break the wait */ }
      };
      bus.on("message", lowLevelHandler);
    } else {
      // Fallback (no known request path): subscribe to the proxy interface's
      // Response event once the object is introspectable. Introspecting a
      // Request object the portal may already have destroyed is exactly the
      // race the computed path removes, so this path is best effort only.
      bus.getProxyObject(LinuxHotkey.PORTAL_DESKTOP_NAME, requestPath).then((obj) => {
        if (settled) return;
        iface = obj.getInterface(LinuxHotkey.PORTAL_REQUEST_IFACE);
        if (!iface) { finish(reject, new Error("portal Request object has no Request interface")); return; }
        iface.on("Response", handleArgs);
      }).catch((err) => finish(reject, err));
    }
    timer = setTimeout(() => {
      finish(reject, new Error("portal request timed out"));
    }, ms);
  });
}

async function registerPortalGlobalShortcuts(accel) {
  // Re-bind when the accelerator changes (settings:set with hotkeyChanged
  // calls registerOverlayHotkeys again); skip only when the desktop already
  // owns this exact accelerator. On a changed accelerator the OLD session is
  // closed first (a session can bind only once) so its combo stops toggling.
  if (portalShortcutsAccel === accel) return;
  if (portalSession) {
    const dying = portalSession;
    portalSession = null;
    await closePortalSession(dying);
  }
  const trigger = LinuxHotkey.accelToXdgTrigger(accel);
  if (!trigger) {
    overlayLogs.push("info", "hud", "[hotkey] portal registration skipped: unsupported accelerator");
    return;
  }
  try {
    const dbus = require("dbus-next");
    const VariantCtor = dbus.Variant;
    if (typeof VariantCtor !== "function") {
      throw new Error("dbus-next does not export Variant");
    }
    const bus = await portalSessionBus();
    const obj = await bus.getProxyObject(LinuxHotkey.PORTAL_DESKTOP_NAME, LinuxHotkey.PORTAL_SHORTCUTS_PATH);
    const iface = obj.getInterface(LinuxHotkey.PORTAL_SHORTCUTS_IFACE);
    portalTokenSeq += 1;
    const handleToken = LinuxHotkey.buildPortalHandleToken("bind", portalTokenSeq);
    const sessionHandleToken = LinuxHotkey.buildPortalHandleToken("session", portalTokenSeq);
    // Subscribe FIRST: the portal may answer with the Request Response
    // signal (and destroy the Request object) before any proxy object could
    // be introspected. The expected path comes from the bus unique name.
    const busUniqueName = String((bus && bus.name) || "");
    const createRequestPath = LinuxHotkey.buildPortalRequestPath(busUniqueName, handleToken);
    const createWait = attachPortalResponseListener(bus, createRequestPath, 8000);
    // 1. CreateSession: the session handle arrives via the Response signal.
    // a{sv} values MUST be dbus-next Variants or the marshaller throws.
    const createPlain = LinuxHotkey.buildPortalCreateSessionOptions({
      appId: "sentry-overlay",
      handleToken,
      sessionHandleToken,
    });
    if (!createPlain) return;
    const createOpts = LinuxHotkey.wrapVariantMap(createPlain, VariantCtor);
    if (!createOpts) throw new Error("portal CreateSession options could not be wrapped");
    const createRequest = await iface.CreateSession(createOpts);
    if (!createRequest || typeof createRequest !== "string") {
      throw new Error("portal CreateSession returned no request handle");
    }
    const created = await createWait;
    // The Response results are Variants too: unwrap .value (plain strings
    // are accepted as well for the mock).
    const sessionHandle = LinuxHotkey.unwrapPortalVariant(created.results && created.results.session_handle);
    if (!sessionHandle) throw new Error("portal Response carried no session_handle");
    const sessionObj = await bus.getProxyObject(LinuxHotkey.PORTAL_DESKTOP_NAME, sessionHandle);
    // 2. BindShortcuts on the session (one binding per session). Same
    // subscribe-first order and Variant wrapping as above.
    portalTokenSeq += 1;
    const bindHandleToken = LinuxHotkey.buildPortalHandleToken("bind", portalTokenSeq);
    const bindRequestPath = LinuxHotkey.buildPortalRequestPath(busUniqueName, bindHandleToken);
    const bindWait = attachPortalResponseListener(bus, bindRequestPath, 8000);
    const bindPlain = LinuxHotkey.buildPortalBindShortcutsArgs({
      sessionHandle,
      appId: "sentry-overlay",
      handleToken: bindHandleToken,
      shortcutId: "hud-editor",
      description: "SENTRY Overlay interact mode",
      preferredTrigger: trigger,
    });
    if (!bindPlain) throw new Error("portal BindShortcuts arguments are invalid");
    const bindArgs = [
      bindPlain[0],
      LinuxHotkey.wrapVariantShortcutPairs(bindPlain[1], VariantCtor),
      bindPlain[2],
      LinuxHotkey.wrapVariantMap(bindPlain[3], VariantCtor),
    ];
    if (!Array.isArray(bindArgs[1]) || !bindArgs[3]) {
      throw new Error("portal BindShortcuts arguments could not be wrapped");
    }
    const bindRequest = await iface.BindShortcuts(...bindArgs);
    if (!bindRequest || typeof bindRequest !== "string") {
      throw new Error("portal BindShortcuts returned no request handle");
    }
    await bindWait;

    portalShortcutsAccel = accel;
    overlayLogs.push("info", "hud", "[hotkey] portal GlobalShortcuts bound");

    // 3. Activated(o session_handle, s shortcut_id, t timestamp, a{sv}).
    // The listener lives on the desktop interface (installing it adds the
    // bus match rule); parsePortalActivated keeps only our session + id.
    const listener = (...args) => {
      const id = LinuxHotkey.parsePortalActivated(args, sessionHandle, "hud-editor");
      if (!id) return;
      overlayHotkeyHandler("portal");
    };
    iface.on("Activated", listener);
    portalSession = { handle: sessionObj, iface, listener, bindToken: bindHandleToken };
  } catch (err) {
    overlayLogs.push("info", "hud", `[hotkey] portal registration failed: ${err && err.message}`);
  }
}

// 0.1.138 (ticket 1071 supervisor correction): release the portal binding
// when the overlay goes off (settings hudEnabled=false) so the old combo
// cannot keep toggling until restart.
async function closePortalGlobalShortcuts() {
  if (!portalSession) {
    portalShortcutsAccel = null;
    return;
  }
  const dying = portalSession;
  portalSession = null;
  portalShortcutsAccel = null;
  await closePortalSession(dying);
}

// 0.1.138 (ticket 1071 correction): the X11 grab and the portal binding can
// both see one keypress when the game runs under XWayland (Star Citizen), so
// a single press could toggle config mode twice. Triggers within the 300 ms
// dedupe window of the last accepted one are ignored.
let lastHotkeyTriggerAt = null;
function overlayHotkeyHandler(source) {
  const action = WindowPolicy.overlayHotkeyAction(settings);
  if (action !== "game-hud-editor") return;
  const decision = LinuxHotkey.shouldAcceptHotkeyTrigger({
    now: Date.now(),
    prevAt: lastHotkeyTriggerAt,
  });
  if (!decision.accept) {
    try {
      overlayLogs.push("info", "hud", `interact hotkey ignored (${String(decision.reason)})`);
    } catch { /* logging must never break the hotkey */ }
    return;
  }
  lastHotkeyTriggerAt = Date.now();
  try {
    overlayLogs.push("info", "hud", `interact hotkey fired (${String(source || "hotkey")})`);
  } catch { /* logging must never break the hotkey */ }
  // 0.1.138 (ticket 1074): the hotkey flips config mode through the single
  // entry point; registration and accelerators are unchanged.
  setOverlayConfigMode(!getOverlayConfigMode());
  applyClickThrough();
}

function registerOverlayHotkeys() {
  try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
  try { osHotkey.unregister(); } catch { /* ignore */ }
  const editorAccel = String(settings.hudEditorHotkey || DEFAULT_SETTINGS.hudEditorHotkey);
  if (!settings.hudEnabled) {
    gameHudHotkeyOk = false;
    gameHudHotkeyHint = "";
    // 0.1.138 (ticket 1071 supervisor correction): release the portal session
    // when the overlay goes off, or the old combo keeps toggling until restart.
    try { closePortalGlobalShortcuts(); } catch { /* must never break registration */ }
    broadcastGameHudState();
    return;
  }
  // 0.1.138 (ticket 1071): on Linux, record which hotkey backend is usable.
  // globalShortcut is an X11 grab: on KDE Wayland it only sees keys while an
  // X11 window has focus, so the desktop portal (GlobalShortcuts) is preferred
  // when present. The probe is async; the X11 grab below stays registered as
  // the immediate fallback and the portal path upgrades it when the probe
  // resolves (both backends share overlayHotkeyHandler, so a double toggle
  // cannot happen: the portal binding is owned by the desktop, not the grab).
  let backend = "windows";
  if (process.platform === "linux") {
    if (LinuxHotkey.isWayland(process.env)) {
      backend = "probing-portal";
      gameHudHotkeyHint = LinuxHotkey.describeHotkeyHint("x11-shortcut").hint;
    } else {
      backend = "x11-shortcut";
      gameHudHotkeyHint = LinuxHotkey.describeHotkeyHint("x11-shortcut").hint;
    }
    probePortalShortcutsAvailable().then((hasPortal) => {
      backend = LinuxHotkey.pickHotkeyBackend(process.env, hasPortal);
      const described = LinuxHotkey.describeHotkeyHint(backend);
      gameHudHotkeyHint = described.hint || "";
      if (backend === "portal-global-shortcuts") {
        registerPortalGlobalShortcuts(editorAccel);
      }
      // Log the final backend decision after the probe resolves.
      try {
        overlayLogs.push("info", "hud", `[hotkey] backend=${backend}`);
        if (gameHudHotkeyHint) overlayLogs.push("info", "hud", `[hotkey] ${gameHudHotkeyHint}`);
      } catch { /* logging must never break registration */ }
      broadcastGameHudState();
    });
  } else {
    gameHudHotkeyHint = "";
  }
  try {
    const ok = globalShortcut.register(editorAccel, () => overlayHotkeyHandler("globalShortcut"));
    gameHudHotkeyOk = Boolean(ok);
    if (!ok) console.error("hud-editor hotkey already in use", editorAccel);
  } catch (err) {
    gameHudHotkeyOk = false;
    console.error("hud-editor hotkey failed", err && err.message);
  }
  if (editorAccel === GameWindow.HUD_EDITOR_HOTKEY || editorAccel === "CommandOrControl+Shift+S") {
    try {
      const result = osHotkey.register(() => overlayHotkeyHandler("osHotkey"));
      if (result && result.ok) {
        console.log("os-level hotkey", result.method);
        gameHudHotkeyOk = true;
      }
    } catch (err) {
      console.error("os-level RegisterHotKey/WH_KEYBOARD_LL failed", err && err.message);
    }
  }
  // 0.1.138 (ticket 1071): diagnostics for the playtest blocker. Log the
  // registration result and, on Linux, the session type so the log shows
  // whether the X11 grab can even receive keys.
  try {
    const bits = [`hotkey register=${gameHudHotkeyOk ? "ok" : "failed"}`, `backend=${backend}`];
    if (process.platform === "linux") {
      bits.push(`session=${String(process.env.XDG_SESSION_TYPE || "unknown")}`);
      bits.push(`ozone=${String(process.env.OZONE_PLATFORM || process.env.ELECTRON_OZONE_PLATFORM_HINT || "default")}`);
    }
    overlayLogs.push("info", "hud", `[hotkey] ${bits.join(" ")}`);
    if (gameHudHotkeyHint) overlayLogs.push("info", "hud", `[hotkey] ${gameHudHotkeyHint}`);
  } catch { /* logging must never break registration */ }
  broadcastGameHudState();
}

function wantAlwaysOnTop() {
  // Dedicated HUD layers stay topmost regardless of the pin setting.
  return true;
}

function applyHudLayerChrome(win) {
  if (!win || win.isDestroyed()) return;
  const kind = win === gameHudWindow ? "gameHud" : "";
  // 0.1.138 (OPT-138-04): hudLayerAlwaysOnTop is the single decider. It
  // returns true by default and only turns false when the future
  // config-mode switch overlayConfig.onTop === false is set.
  if (!WindowPolicy.hudLayerAlwaysOnTop(kind, settings)) {
 try { win.setAlwaysOnTop(false); } catch { /* ignore */ }
    return;
  }
  // 0.1.138 (ticket 1040): on Linux the z-order call comes from the policy
  // helper (linuxOverlayZOrderCall): the HUD layer always asks for the
  // screen-saver level, and the KWin-rule shape is reference data for a
  // future installer ticket (nothing here writes to the user's config).
  // The spike stacking log runs ONLY with the hidden spike setting
  // overlayWaylandXwayland on (strict true) on a Wayland session, so the
  // default path logs nothing. Windows and the default path are unchanged.
  if (process.platform === "linux" && kind === "gameHud") {
    const call = WindowPolicy.linuxOverlayZOrderCall(kind, settings, process.env);
    const plan = WindowPolicy.linuxOverlayAlwaysOnTopPlan(kind, settings, process.env);
    const spikeOn = WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env);
    if (plan.wayland && spikeOn) {
      // Spike diagnostics (ticket 1039): log the session and the stacking
      // calls this window gets, so a KDE tester can confirm the behavior
      // from the log. No rule is installed here.
      try {
        overlayLogs.push("info", "hud", `linux overlay spike: wayland=${plan.wayland}`
          + ` topmost=${plan.topLevel} level=${plan.level}`
          + ` kwinRule=${plan.kwinRule ? "described" : "none"}`);
      } catch { /* best effort */ }
    }
    if (call && !call.onTop) {
      try { win.setAlwaysOnTop(false); } catch { /* ignore */ }
      return;
    }
    if (call) {
      try { win.setAlwaysOnTop(true, call.level || "screen-saver"); } catch { win.setAlwaysOnTop(true); }
      try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* ignore */ }
      return;
    }
  }
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
}

function applyAlwaysOnTop(win) {
  if (!win || win.isDestroyed()) return;
  if (win === gameHudWindow) {
    applyHudLayerChrome(win);
    return;
  }
  if (win === controlWindow) {
    applyMainWindowZOrder(win);
    return;
  }
  applySisterZOrder(win);
}

function applyAlwaysOnTopAll() {
  for (const win of BrowserWindow.getAllWindows()) {
    applyAlwaysOnTop(win);
  }
}

function applyWindowChrome(win) {
  if (!win || win.isDestroyed()) return;
  if (win === gameHudWindow) {
    applyHudLayerChrome(win);
    return;
  }
  applyClassicWindowChrome(win);
}

const OVERLAY_CHROME_MIN = 96;
const SNAP_THRESHOLD_PX = 16;
const SNAP_UNSTICK_PX = 24;
let ignoreMagneticSnap = false;
let menuFitRemembered = null;
let menuFitWin = null;


function withProgrammaticBounds(fn) {
  ignoreMagneticSnap = true;
  const prev = drawerResizing;
  drawerResizing = true;
  try { return fn(); } finally {
    drawerResizing = prev;
    ignoreMagneticSnap = false;
  }
}

function enableMagneticSnap(win) {
  if (!win || win.isDestroyed()) return;
  let applying = false;
  let origin = null;
  let idleTimer = 0;
  const clearOriginSoon = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { origin = null; idleTimer = 0; }, 280);
  };
  win.on("will-move", (event, newBounds) => {
    if (drawerResizing || ignoreMagneticSnap || applying) return;
    if (!newBounds || typeof newBounds !== "object") return;
    if (!origin) {
      const cur = win.getBounds();
      origin = { x: cur.x, y: cur.y, width: cur.width, height: cur.height };
    }
    clearOriginSoon();
    const area = workAreaFor(newBounds);
    const next = snapDuringDrag(origin, newBounds, area, SNAP_THRESHOLD_PX, SNAP_UNSTICK_PX);
    if (next.x === newBounds.x && next.y === newBounds.y) return;
    try { event.preventDefault(); } catch { /* ignore */ }
    applying = true;
    try { win.setBounds({ x: next.x, y: next.y, width: newBounds.width, height: newBounds.height }); } catch { /* ignore */ }
    applying = false;
  });
}

function rememberWin(name, win, open) {
  if (!name) return;
  const prev = (settings.uiWindows && settings.uiWindows[name]) || {};
  let next = { ...prev, open: open !== false };
  if (win && !win.isDestroyed()) {
    const b = win.getBounds();
    next = { x: b.x, y: b.y, width: b.width, height: b.height, open: open !== false };
  } else if (open === false) {
    next = { ...prev, open: false };
  }
  settings.uiWindows = { ...(settings.uiWindows || {}), [name]: next };
  saveSettings();
}

function dataFlowPopoutOpen() {
  return Boolean(dataFlowWindow && !dataFlowWindow.isDestroyed());
}

function uiWindowsOpen() {
  return {
    search: hudDrawerName === "search",
    streams: hudDrawerName === "streams" || dataFlowPopoutOpen(),
    feed: hudDrawerName === "feed",
    settings: hudDrawerName === "settings",
    battle: hudDrawerName === "battle",
    events: hudDrawerName === "events",
    dataFlow: dataFlowPopoutOpen(),
    drawer: hudDrawerName || "",
  };
}

function notifyUiWindows() {
  const payload = uiWindowsOpen();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("ui:windows", payload);
  }
}

function boundsFor(name, fallback) {
  const saved = settings.uiWindows && settings.uiWindows[name];
  if (!saved || saved.width == null) return fallback;
  return {
    x: saved.x,
    y: saved.y,
    width: saved.width,
    height: saved.height,
  };
}

function createControlWindow() {
  const saved = boundsFor("main", { width: settings.contactsWidth || settings.width, height: settings.contactsHeight || settings.height });
  controlWindow = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    x: saved.x,
    y: saved.y,
    minWidth: OVERLAY_CHROME_MIN,
    minHeight: OVERLAY_CHROME_MIN,
    ...overlayChromeOpts(),
    resizable: true,
    ...WindowPolicy.classicBrowserWindowOpts(),
    alwaysOnTop: WindowPolicy.classicAlwaysOnTop(settings),
    show: false,
    icon: appIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  applyWindowChrome(controlWindow);
  bindMainWindowZOrder(controlWindow);
  enableMagneticSnap(controlWindow);
  // 0.1.140 (ticket 1395, SEC-S4): block in-window navigation, webview
  // attach and window.open before the first load.
  hardenRendererContents(controlWindow.webContents);
  controlWindow.setOpacity(settings.opacity);
  // DEV-NEXT-DBG-1: local debug detail for window lifecycle (local only).
  localDebug("window", `control window created (${saved.width}x${saved.height})`);
  controlWindow.loadFile(path.join(__dirname, "..", "renderer", "contacts.html"));
  controlWindow.once("ready-to-show", () => {
    localDebug("window", "control window ready to show");
    controlWindow.show();
    applyClickThrough();
    broadcastContacts();
  });
  controlWindow.on("resized", () => {
    if (!controlWindow) return;
    if (drawerResizing) {
      layoutHudDrawer();
      return;
    }
    const [width, height] = controlWindow.getSize();
    if (!hudDrawerView) {
      settings.width = width;
      settings.height = height;
      settings.contactsWidth = width;
      settings.contactsHeight = height;
      rememberWin("main", controlWindow, true);
    }
    layoutHudDrawer();
  });
  controlWindow.on("moved", () => {
    rememberWin("main", controlWindow, true);
    layoutHudDrawer();
  });
  controlWindow.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    hideToTray();
  });
  controlWindow.on("minimize", (event) => {
    event.preventDefault();
    hideToTray();
  });
  controlWindow.on("closed", () => {
    localDebug("window", "control window closed");
    controlWindow = null;
  });
}

// The name reader used to live only in the search drawer (index.html), so it
// ran only while that drawer was open and stopped when another drawer
// replaced it. On Linux classic mode the drawer is rarely open, so the reader
// never ran . A hidden, never-throttled window now hosts it for the
// whole session; the drawer only toggles the setting.
let readerHostWindow = null;
let readerHostState = { allowed: false, at: 0, readerStuck: false };
function applyReaderHostReport(state, st) {
  if (!st || typeof st !== "object") return state;
  const next = { ...state, ...st, at: Date.now() };
  if (st.readerStuck === false) {
    next.readerStuck = false;
    if (st.health == null || st.health === "") next.health = "";
  }
  return next;
}
function createReaderHost() {
  if (readerHostWindow && !readerHostWindow.isDestroyed()) return readerHostWindow;
  readerHostWindow = new BrowserWindow({
    show: false,
    width: 320,
    height: 200,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  overlayLogs.push("info", "reader", "[reader] host window created");
  // 0.1.140 (ticket 1395, SEC-S4): same renderer hardening as the other
  // windows, before the first load.
  hardenRendererContents(readerHostWindow.webContents);
  readerHostWindow.webContents.on("render-process-gone", (_e, details) => {
    overlayLogs.push("error", "reader", `[reader] host renderer gone: ${details && details.reason}`);
  });
  readerHostWindow.webContents.on("console-message", (_e, level, message) => {
    const text = String(message);
    if (/Estimating resolution|Detected \d+ diacritics|Warning: Invalid resolution/.test(text)) return;
    if (level >= 2 || /\[reader\]|\[capture\]/.test(text)) {
      overlayLogs.push(level >= 3 ? "error" : "warn", "reader", `[reader-host console] ${String(message).slice(0, 500)}`);
    }
  });
  const hostWin = readerHostWindow;
  hostWin.on("closed", () => {
    if (readerHostWindow === hostWin) readerHostWindow = null;
    // Closed by something other than us (e.g. the desktop): bring it back hidden.
    if (!quitting && !hostWin.sentryStopping) {
      overlayLogs.push("warn", "reader", "[reader] host window closed unexpectedly; recreating hidden");
      setTimeout(() => { if (!quitting && !readerHostWindow) createReaderHost(); }, 1000);
    }
  });
  // The host must never be seen: no show(), and hide it if anything maps it.
  readerHostWindow.show = () => {};
  readerHostWindow.showInactive = () => {};
  readerHostWindow.focus = () => {};
  readerHostWindow.on("show", () => {
    overlayLogs.push("warn", "reader", "[reader] host window was shown; hiding it");
    try { BrowserWindow.prototype.hide.call(readerHostWindow); } catch { /* ignore */ }
  });

  readerHostWindow.loadFile(path.join(__dirname, "..", "renderer", "reader.html"), { query: { readerHost: "1" } });
  return readerHostWindow;
}
function restartReaderHost(reason) {
  overlayLogs.push("info", "reader", `[reader] restarting host (${reason})`);
  destroyReaderHost();
  createReaderHost();
}
function destroyReaderHost() {
  if (readerHostWindow && !readerHostWindow.isDestroyed()) {
    readerHostWindow.sentryStopping = true;
    try { readerHostWindow.destroy(); } catch { /* ignore */ }
  }
  readerHostWindow = null;
}

function createSearchWindow() {
  openHudDrawer("search", "index.html");
  return controlWindow;
}

function applyLoginItem() {
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(settings.openAtLogin),
      path: process.execPath,
    });
  } catch (err) {
    console.error("login item failed", err && err.message);
  }
}

function hideToTray() {
  if (quitting) return;
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    if (win === gameHudWindow) continue;
    win.hide();
  }
}

function showFromTray() {
  if (!controlWindow || controlWindow.isDestroyed()) {
    createControlWindow();
  } else {
    controlWindow.show();
    controlWindow.focus();
  }
}

function quitOverlay() {
  quitting = true;
  if (tray) {
    try { tray.destroy(); } catch { /* ignore */ }
    tray = null;
  }
  app.quit();
}

function createTray() {
  if (!tray || (typeof tray.isDestroyed === "function" && tray.isDestroyed())) {
    tray = new Tray(appIconPath());
  }
  tray.setToolTip("SENTRY Overlay");
  const menu = Menu.buildFromTemplate([
    { label: "Show Contacts", click: () => showFromTray() },
    { label: "Hide", click: () => hideToTray() },
    { type: "separator" },
    { label: "Quit", click: () => quitOverlay() },
  ]);
  tray.setContextMenu(menu);
  try { tray.setIgnoreDoubleClickEvents(true); } catch { /* older electron */ }
  try { tray.removeAllListeners("click"); } catch { /* ignore */ }
  try { tray.removeAllListeners("right-click"); } catch { /* ignore */ }
  try { tray.removeAllListeners("double-click"); } catch { /* ignore */ }
  tray.on("click", () => showFromTray());
  tray.on("right-click", (_event, bounds) => {
    try {
      if (bounds) tray.popUpContextMenu(menu, bounds);
      else tray.popUpContextMenu(menu);
    } catch {
      try { tray.popUpContextMenu(); } catch { /* ignore */ }
    }
  });
  tray.on("double-click", () => showFromTray());
}

function linuxFallbackMonitorLabel(out) {
  // Ticket 1003 wording, shared with the Options note: name the monitor the
  // overlay falls back to when window tracking is unavailable.
  const fb = out && out.hudFallbackMonitor;
  if (fb && fb.width && fb.height) {
    return "the primary monitor (" + Math.round(fb.width) + "x" + Math.round(fb.height) + ")";
  }
  return "a chosen monitor";
}

function rendererSettings() {
  const out = SettingsSecurity.publicSettings(settings);
  // TEL-138-04 (): the Options status line reads the live reader state.
  try { Object.assign(out, gameTelemetryStatusPayload()); } catch { /* ignore */ }
  // TEL-138-05 (): the My Ship panel rides the settings payload (null
  // while telemetry is off).
  try { Object.assign(out, myShipPanelStatePayload()); } catch { /* ignore */ }
  // TEL-138-06 (): warning pop-ups ride the settings payload too
  // (null while telemetry is off; the live channel keeps them fresh).
  try { out.gameTelemetryWarningState = gameTelemetryWarningsPayload().gameTelemetryWarnings; } catch { /* ignore */ }
  out.hudAttachSupported = GameWindow.hudAttachSupported();
  out.hudOverlaySupported = GameWindow.hudOverlaySupported();
  out.hudAttachHint = GameWindow.hudAttachHint();
  // 0.1.137 (ticket 1003): report the Linux fallback state so Options can
  // say which monitor the overlay is painting over when tracking is
  // unavailable (native Wayland, no X11 display, or no X11 tools). Computed
  // before the session report so the report can name the fallback monitor.
  if (process.platform === "linux" && LinuxGameWindow) {
    try {
      LinuxGameWindow.setScreenApi(screen);
      out.hudDetectionUnavailable = Boolean(LinuxGameWindow.detectionUnavailable());
      const fb = LinuxGameWindow.getFallbackMonitorBounds();
      out.hudFallbackMonitor = fb ? { x: fb.x, y: fb.y, width: fb.width, height: fb.height } : null;
    } catch { /* best effort */ }
  }
  // 0.1.138 (ticket 1040): Linux session report for the Options hint: what
  // the overlay can and cannot do on this session (XWayland/X11 follow vs
  // Wayland session, attach vs monitor fallback). Empty on Windows. Also
  // carried in the HUD state payload. The report is computed AFTER the
  // fallback state so it can name the fallback monitor (ticket 1003 wording).
  out.hudSessionReport = WindowPolicy.linuxOverlaySessionReport(
    process.platform,
    settings,
    process.env,
    GameWindow.hudAttachSupported(),
    linuxFallbackMonitorLabel(out),
  );
  out.hudWaylandXwaylandOptIn = WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env);
  out.updateApplySupported = updateApplySupported();
  out.installType = detectInstallType();
  out.intelAccountCheckPaused = Boolean(accountBinder && accountBinder.paused());
  return out;
}

function isSentryApiUrl(url) {
  try {
    const base = new URL(String(settings.apiBase || ""));
    return new URL(String(url)).origin === base.origin;
  } catch {
    return false;
  }
}

// 0.1.123: a newer request with the same abortKey (e.g. picker typing) cancels the
// older one still in flight, so stale searches never queue up behind each other.
const apiAbortByKey = new Map();

// 0.1.124: live lookups first; history lookups (contacts last seen > 20 min ago)
// get their own small budget, and identical GETs in flight are shared.
const liveGetInflight = new Map();
let liveGetsInFlight = 0;
const historyLane = createHistoryLane({
  perMinute: 12,
  liveBusy: () => liveGetsInFlight > 0 || sentryLanes.waitMs("lookup") > 0,
});
// 0.1.125: one lookup cache for every window (public 1 h on disk per user,
// private intel 2 min in memory). See api-cache.js.
const apiCache = createApiCache({
  dir: () => path.join(app.getPath("userData"), "lookup-cache"),
  // factoryResetting is declared near the top of main.js (before
  // createApiCache below), so the arrow function reads it safely.
  canPersist: () => !factoryResetting,
});
function cachedApiResult(apiPath, res) {
  try { apiCache.put(apiPath, res); } catch { /* cache is best effort */ }
  return res;
}
async function overlayApiRequest(spec) {
  const method = String((spec && spec.method) || "GET").toUpperCase();
  const isGet = method === "GET";
  const key = isGet ? String((spec && spec.path) || "") : "";
  try { apiCache.setUser(settings.sessionToken); } catch { /* ignore */ }
  if (!isGet) {
    const res = await overlayApiRequestCore(spec);
    if (res && res.ok) { try { apiCache.noteWrite(method, String((spec && spec.path) || ""), spec && spec.body); } catch { /* ignore */ } }
    return res;
  }
  if (key && !(spec && spec.abortKey)) {
    const hit = apiCache.get(key, spec);
    if (hit) return hit;
  }
  const res = await overlayApiRequestCore(spec);
  return key && res && !res.aborted && !res.backoff ? cachedApiResult(key, res) : res;
}

// REP-139-33 (): the only code that talks to the community reputation
// routes. Requests go through the same authenticated/anonymous helper and
// the settings apiBase (no hard-coded host). While
// settings.overlayConfig.communityReputation.enabled is false the client is
// inert: no cache writes, no requests (its own isEnabled gate + this wiring).
const reputationClient = createReputationClient({
  request: (spec) => overlayApiRequest(spec),
  isEnabled: () => {
    try {
      const cfg = OverlayConfig.normalize(settings.overlayConfig);
      return cfg.communityReputation.enabled === true;
    } catch {
      return false; // a garbage branch never enables the feature
    }
  },
  log: (level, msg) => {
    try { overlayLogs.push(level, "api", `[reputation] ${msg}`); } catch { /* ignore */ }
  },
});

async function overlayApiRequestCore(spec) {
  const method = String((spec && spec.method) || "GET").toUpperCase();
  const isGet = method === "GET";
  const key = isGet ? String((spec && spec.path) || "") : "";
  if (isGet && spec && spec.lane === "history") {
    const direct = { ...spec };
    delete direct.lane;
    return historyLane.request(key, () => overlayApiRequestDirect(direct), liveGetInflight.get(key));
  }
  if (isGet && key && !(spec && spec.abortKey)) {
    const shared = liveGetInflight.get(key);
    if (shared) return shared;
    liveGetsInFlight += 1;
    const p = overlayApiRequestDirect(spec).finally(() => {
      liveGetsInFlight -= 1;
      if (liveGetInflight.get(key) === p) liveGetInflight.delete(key);
    });
    liveGetInflight.set(key, p);
    return p;
  }
  return overlayApiRequestDirect(spec);
}

async function overlayApiRequestDirect(spec) {
  const abortKey = spec && typeof spec.abortKey === "string" ? spec.abortKey.slice(0, 40) : "";
  let abortCtl = null;
  if (abortKey) {
    const prevCtl = apiAbortByKey.get(abortKey);
    if (prevCtl) { try { prevCtl.abort(); } catch { /* ignore */ } }
    abortCtl = new AbortController();
    apiAbortByKey.set(abortKey, abortCtl);
  }
  // 0.1.121 Data view: count SENTRY lookups (reads from the app, not overlay plumbing).
  if (spec && String(spec.method || "GET").toUpperCase() === "GET" && !/^\/api\/v1\/overlay\//.test(String(spec.path || ""))) {
    DataStatus.noteLookup(dataStatus);
  }
  const plan = SettingsSecurity.overlayRequestPlan(spec, {
    apiBase: settings.apiBase,
    token: settings.sessionToken,
  });
  if (plan.error) {
    return {
      ok: false,
      status: plan.status || 400,
      error: plan.error,
      data: {},
      bodyText: "",
      headers: {},
    };
  }
  const gated = isSentryApiUrl(plan.url);
  let lane = "lookup";
  try { lane = laneForPath(new URL(String(plan.url)).pathname, plan.method); } catch { lane = "lookup"; }
  if (gated && lane === "debug" && String(plan.method).toUpperCase() === "POST") {
    let body = {};
    try { body = plan.body ? JSON.parse(plan.body) : {}; } catch { body = {}; }
    getDebugSpool().add(new URL(String(plan.url)).pathname, body);
    return { ok: true, status: 202, data: { queued: true }, bodyText: "", headers: {} };
  }
  if (gated && !sentryLanes.canSend(lane) && String(plan.method).toUpperCase() === "GET") {
    const secs = String(Math.ceil(Math.max(sentryLanes.waitMs(lane), apiHostLimiter.waitMs()) / 1000));
    return { ok: false, status: 429, error: "backoff", data: {}, bodyText: "", headers: { "retry-after": secs }, backoff: true };
  }
  let hostSlot = false;
  if (gated) {
    hostSlot = await apiHostLimiter.acquire();
    if (!hostSlot) {
      const secs = String(Math.ceil(apiHostLimiter.waitMs() / 1000) || 1);
      return { ok: false, status: 429, error: "backoff", data: {}, bodyText: "", headers: { "retry-after": secs }, backoff: true };
    }
    if (!sentryLanes.canSend(lane)) {
      apiHostLimiter.release();
      hostSlot = false;
      const secs = String(Math.ceil(Math.max(sentryLanes.waitMs(lane), apiHostLimiter.waitMs()) / 1000) || 1);
      return { ok: false, status: 429, error: "backoff", data: {}, bodyText: "", headers: { "retry-after": secs }, backoff: true };
    }
  }
  try {
    let res;
    if (gated) sentryLanes.begin(lane);
    try {
      res = await fetch(plan.url, {
        method: plan.method,
        headers: plan.headers,
        body: plan.body,
        redirect: "manual",
        cache: "no-store",
        ...(abortCtl ? { signal: abortCtl.signal } : {}),
      });
    } catch (err) {
      if (abortCtl && abortCtl.signal.aborted) {
        // Superseded on purpose: not a SENTRY failure, so no backoff.
        return { ok: false, status: 499, error: "superseded", aborted: true, data: {}, bodyText: "", headers: {} };
      }
      if (gated) {
        sentryLanes.note(lane, 0, "");
        apiHostLimiter.noteResult(0, "");
      }
      throw err;
    } finally {
      if (gated) sentryLanes.end(lane);
      if (hostSlot) {
        apiHostLimiter.release();
        hostSlot = false;
      }
      if (abortKey && apiAbortByKey.get(abortKey) === abortCtl) apiAbortByKey.delete(abortKey);
    }
    if (gated) {
      let ra = "";
      try { ra = String(res.headers.get("retry-after") || ""); } catch { ra = ""; }
      sentryLanes.noteBudget(res.headers); sentryLanes.note(lane, Number(res.status) || 0, ra);
      apiHostLimiter.noteResult(Number(res.status) || 0, res.headers);
    }
    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        status: res.status,
        error: "redirect blocked",
        data: {},
        bodyText: "",
        headers: {},
      };
    }
    const bodyText = await res.text().catch(() => "");
    let data = {};
    try { data = bodyText ? JSON.parse(bodyText) : {}; } catch { data = {}; }
    return {
      ok: res.ok,
      status: res.status,
      data,
      bodyText,
      headers: SettingsSecurity.responseHeaders(res),
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err && err.message ? err.message : "request failed",
      data: {},
      bodyText: "",
      headers: {},
    };
  }
}

async function resolveOrgAvatar(spec) {
  const sid = String((spec && spec.sid) || "").trim();
  let url = String((spec && spec.url) || "").trim();
  if (sid && !isSafeOrgSid(sid)) return { sid, url: "", dataUrl: "" };
  if (!url && sid) {
    const pathSid = encodeURIComponent(sid);
    const res = await overlayApiRequest({ method: "GET", path: `/api/v1/orgs/${pathSid}` });
    const brief = res && res.data && typeof res.data === "object" ? res.data : {};
    const profile = brief.profile || {};
    url = String(profile.avatar_url || profile.logo || brief.avatar_url || brief.logo || "").trim();
    if (url && !/^https?:\/\//i.test(url)) url = `https://robertsspaceindustries.com${url}`;
  }
  if (!isAllowedAvatarUrl(url)) return { sid, url: "", dataUrl: "" };
  if (process.env.SENTRY_OVERLAY_UI_FIXTURE === "1" && settings && settings.uiFixture) {
    // Capture/review only: fixture cannot reach RSI; same allowlist, in-memory data URL.
    return { sid, url, dataUrl: FIXTURE_AVATAR_DATA_URL };
  }
  const dataUrl = await orgAvatarCache.get(url);
  return { sid, url, dataUrl: dataUrl || "" };
}

function broadcastSettings() {
  const payload = rendererSettings();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("settings:changed", payload);
  }
  // 0.1.126: the drawer (Search / Data / Battle) is a BrowserView, not a window.
  try {
    if (hudDrawerView && hudDrawerView.webContents && !hudDrawerView.webContents.isDestroyed()) {
      hudDrawerView.webContents.send("settings:changed", payload);
    }
 } catch { /* ignore */ }
}

function workAreaFor(bounds) {
  const display = screen.getDisplayMatching(bounds || { x: 0, y: 0, width: 1, height: 1 });
  return display.workArea;
}

function keepWindowOnScreen(win, preferred) {
  if (!win || win.isDestroyed()) return null;
  const current = preferred || win.getBounds();
  const area = workAreaFor(current);
  const next = clampRectToWorkArea(current, area);
  withProgrammaticBounds(() => {
    try { win.setBounds(next); } catch { /* ignore */ }
  });
  return next;
}

function packagedSettingsHtmlUrl() {
  return pathToFileURL(path.join(__dirname, "..", "renderer", "settings.html")).href;
}

function settingsUploadContext() {
  return { hudDrawerName, hudDrawerView, settingsWindow, settingsHtmlUrl: packagedSettingsHtmlUrl() };
}

function refuseGameLogUploadUnlessSettings(event) {
  if (SettingsSecurity.isSettingsUploadSender(event, settingsUploadContext())) return null;
  return { error: "Game.log upload is only available from Options." };
}

function createSettingsWindow(tab) {
  const already = hudDrawerName === "settings" && hudDrawerView;
  if (already) {
    ensureInteractForDrawer();
    if (tab && hudDrawerView && !hudDrawerView.webContents.isDestroyed()) {
      hudDrawerView.webContents.send("settings:tab", String(tab));
    }
    ensureDrawerFits("settings");
    layoutHudDrawer();
    return controlWindow;
  }
  openHudDrawer("settings", "settings.html", tab);
  return controlWindow;
}

function closeSettingsWindow() {
  if (hudDrawerName === "settings") closeHudDrawer();
}

function broadcastContacts() {
  if (!contactBook) return;
  const list = contactBook.list(settings.contactsFalloffMs);
  for (const win of [controlWindow, contactsWindow, gameHudWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send("contacts:updated", list);
  }
}

function createContactsWindow() {
  if (contactsWindow && !contactsWindow.isDestroyed()) {
    keepWindowOnScreen(contactsWindow);
    contactsWindow.show();
    contactsWindow.focus();
    broadcastContacts();
    return contactsWindow;
  }
  const parent = controlWindow && !controlWindow.isDestroyed()
    ? controlWindow.getBounds()
    : { x: 80, y: 80, width: 400, height: 640 };
  const area = workAreaFor(parent);
  const placed = placeBesideParent(
    parent,
    { width: settings.contactsWidth, height: settings.contactsHeight },
    area,
  );
  contactsWindow = new BrowserWindow({
    width: placed.width,
    height: placed.height,
    minWidth: OVERLAY_CHROME_MIN,
    minHeight: OVERLAY_CHROME_MIN,
    x: placed.x,
    y: placed.y,
    ...classicWindowChromeOpts(),
    resizable: true,
    ...WindowPolicy.classicBrowserWindowOpts(),
    alwaysOnTop: false,
    show: false,
    icon: appIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  applyWindowChrome(contactsWindow);
  enableMagneticSnap(contactsWindow);
  // 0.1.140 (ticket 1395, SEC-S4): block in-window navigation, webview
  // attach and window.open before the first load.
  hardenRendererContents(contactsWindow.webContents);
  contactsWindow.setOpacity(settings.opacity);
  contactsWindow.loadFile(path.join(__dirname, "..", "renderer", "contacts.html"), { query: { classic: "1" } });
  contactsWindow.once("ready-to-show", () => {
    if (!contactsWindow || contactsWindow.isDestroyed()) return;
    keepWindowOnScreen(contactsWindow);
    contactsWindow.show();
    broadcastContacts();
  });
  contactsWindow.on("resized", () => {
    if (!contactsWindow || contactsWindow.isDestroyed()) return;
    const [width, height] = contactsWindow.getSize();
    settings.contactsWidth = width;
    settings.contactsHeight = height;
    saveSettings();
  });
  contactsWindow.on("closed", () => {
    contactsWindow = null;
  });
  return contactsWindow;
}

function createReportWindow(opts) {
  const query = {};
  if (opts && opts.view) query.view = String(opts.view);
  if (opts && opts.edit) query.edit = String(opts.edit);
  const file = path.join(__dirname, "..", "renderer", "contact-window.html");
  if (reportWindow && !reportWindow.isDestroyed()) {
    reportWindow.loadFile(file, { query });
    reportWindow.show();
    reportWindow.focus();
    applyClickThrough();
    return reportWindow;
  }
  const parent = controlWindow && !controlWindow.isDestroyed()
    ? controlWindow.getBounds()
    : { x: 80, y: 80, width: 400, height: 640 };
  const area = workAreaFor(parent);
  const placed = placeBesideParent(parent, { width: 720, height: 780 }, area);
  reportWindow = new BrowserWindow({
    width: placed.width,
    height: placed.height,
    minWidth: 520,
    minHeight: 480,
    x: placed.x,
    y: placed.y,
    ...overlayChromeOpts(),
    resizable: true,
    ...WindowPolicy.classicBrowserWindowOpts(),
    alwaysOnTop: false,
    show: false,
    icon: appIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  applyWindowChrome(reportWindow);
  enableMagneticSnap(reportWindow);
  // 0.1.140 (ticket 1395, SEC-S4): harden before the first load; the
  // reuse path below only reloads a packaged page, and the listeners are
  // already attached by now.
  hardenRendererContents(reportWindow.webContents);
  reportWindow.setOpacity(settings.opacity);
  reportWindow.loadFile(file, { query });
  reportWindow.once("ready-to-show", () => {
    if (!reportWindow || reportWindow.isDestroyed()) return;
    keepWindowOnScreen(reportWindow);
    reportWindow.show();
    applyClickThrough();
  });
  reportWindow.on("closed", () => {
    reportWindow = null;
    applyClickThrough();
  });
  return reportWindow;
}

function feedWindowOpen() {
  return hudDrawerName === "feed";
}

function notifyFeedOpen() {
  const open = feedWindowOpen();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("feed:open-changed", { open });
  }
}

function closeFeedWindow() {
  if (hudDrawerName === "feed") closeHudDrawer();
}

function createFeedWindow() {
  openHudDrawer("feed", "feed-window.html");
  return controlWindow;
}

function createIntelStreamWindow() {
  if (dataFlowPopoutOpen()) {
    try { dataFlowWindow.show(); dataFlowWindow.focus(); } catch { /* ignore */ }
    return dataFlowWindow;
  }
  openHudDrawer("streams", "intel-streams.html");
  return controlWindow;
}

function createNoticesWindow() {
  const licenseInfo = require("./license-info");
  const { NOTICE_FILE, THIRD_PARTY_NOTICES_FILE } = licenseInfo;

  // Find the resources directory. In a packaged app the license files are in
  // resourcesPath; unpackaged runs read them from the app path (process.resourcesPath
  // would point at Electron's own folder and the NOTICE would never be found).
  let resourcesDir;
  if (app.isPackaged && process.resourcesPath) {
    resourcesDir = process.resourcesPath;
  } else {
    resourcesDir = app.getAppPath();
  }

  const noticePath = path.join(resourcesDir, NOTICE_FILE);
  const thirdPartyPath = path.join(resourcesDir, THIRD_PARTY_NOTICES_FILE);

  let noticeContent = "";
  let thirdPartyContent = "";
  let noticeError = null;
  let thirdPartyError = null;

  try {
    if (fs.existsSync(noticePath)) {
      noticeContent = fs.readFileSync(noticePath, "utf8");
    } else {
      noticeError = `NOTICE file not found at ${NOTICE_FILE}`;
    }
  } catch (err) {
    noticeError = err && err.message ? err.message : "Could not read NOTICE";
  }

  try {
    if (fs.existsSync(thirdPartyPath)) {
      thirdPartyContent = fs.readFileSync(thirdPartyPath, "utf8");
    } else {
      thirdPartyError = `Third-Party Notices file not found at ${THIRD_PARTY_NOTICES_FILE}`;
    }
  } catch (err) {
    thirdPartyError = err && err.message ? err.message : "Could not read third-party notices";
  }

  noticesWindow = new BrowserWindow({
    width: 500,
    height: 600,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  hardenRendererContents(noticesWindow.webContents);
  noticesWindow.loadFile(path.join(__dirname, "..", "renderer", "notices.html"));
  noticesWindow.once("ready-to-show", () => {
    try { noticesWindow.show(); } catch { /* ignore */ }
    // Inline-script window: inject content directly, no IPC listener needed.
    noticesWindow.webContents.executeJavaScript(
      "window.__NOTICES_DATA__ = " + JSON.stringify({
        notice: noticeContent,
        noticeError,
        thirdParty: thirdPartyContent,
        thirdPartyError,
      }) + "; void 0;"
    ).catch(() => { /* window closed */ });
  });
  noticesWindow.on("closed", () => { noticesWindow = null; });

  return noticesWindow;
}

function closeDataFlowWindow(opts) {
  const dock = !opts || opts.dock !== false;
  if (!dataFlowPopoutOpen()) {
    if (dock) createIntelStreamWindow();
    return false;
  }
  dataFlowSkipDock = !dock;
  try { dataFlowWindow.close(); } catch {
    try { dataFlowWindow.destroy(); } catch { /* ignore */ }
  }
  return true;
}

function openHttpsExternal(url) {
  const text = String(url || "");
  if (!/^https:\/\//i.test(text)) return false;
  try { shell.openExternal(text); return true; } catch { return false; }
}

function hardenRendererContents(wc, opts) {
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) return;
  const allowFileUrl = opts && opts.allowFileUrl ? String(opts.allowFileUrl) : "";
  wc.on("will-navigate", (event, url) => {
    const dest = url || (event && event.url) || "";
    if (allowFileUrl && SettingsSecurity.isSettingsHtmlUrl(dest, allowFileUrl)) return;
    if (event && typeof event.preventDefault === "function") event.preventDefault();
  });
  wc.on("will-attach-webview", (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
  });
  wc.setWindowOpenHandler(({ url }) => {
    openHttpsExternal(url);
    return { action: "deny" };
  });
}

function createDataFlowWindow() {
  if (dataFlowPopoutOpen()) {
    try { dataFlowWindow.show(); dataFlowWindow.focus(); } catch { /* ignore */ }
    return dataFlowWindow;
  }
  if (hudDrawerName === "streams") closeHudDrawer();
  const fallback = { width: 920, height: 560 };
  const parent = controlWindow && !controlWindow.isDestroyed()
    ? controlWindow.getBounds()
    : { x: 80, y: 80, width: settings.contactsWidth, height: settings.contactsHeight };
  const saved = boundsFor("dataFlow", null);
  const area = workAreaFor(saved && saved.width ? saved : parent);
  const placed = saved && saved.width
    ? clampRectToWorkArea(saved, area)
    : placeBesideParent(parent, fallback, workAreaFor(parent));
  dataFlowWindow = new BrowserWindow({
    width: placed.width,
    height: placed.height,
    minWidth: OVERLAY_CHROME_MIN,
    minHeight: OVERLAY_CHROME_MIN,
    x: placed.x,
    y: placed.y,
    ...classicWindowChromeOpts(),
    resizable: true,
    ...WindowPolicy.classicBrowserWindowOpts(),
    alwaysOnTop: false,
    show: false,
    icon: appIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  applyWindowChrome(dataFlowWindow);
  enableMagneticSnap(dataFlowWindow);
  hardenRendererContents(dataFlowWindow.webContents);
  dataFlowWindow.setOpacity(settings.opacity);
  dataFlowWindow.loadFile(path.join(__dirname, "..", "renderer", "intel-streams.html"), {
    query: { popout: "1", classic: "1" },
  });
  dataFlowWindow.once("ready-to-show", () => {
    if (!dataFlowWindow || dataFlowWindow.isDestroyed()) return;
    keepWindowOnScreen(dataFlowWindow);
    dataFlowWindow.show();
  });
  dataFlowWindow.on("moved", () => { rememberWin("dataFlow", dataFlowWindow, true); });
  dataFlowWindow.on("resized", () => { rememberWin("dataFlow", dataFlowWindow, true); });
  dataFlowWindow.on("closed", () => {
    const skip = dataFlowSkipDock;
    dataFlowSkipDock = false;
    dataFlowWindow = null;
    rememberWin("dataFlow", null, false);
    if (!quitting && !skip) createIntelStreamWindow();
    notifyUiWindows();
  });
  rememberWin("dataFlow", dataFlowWindow, true);
  notifyUiWindows();
  overlayLogs.push("info", "data", "opened data flow pop-out");
  return dataFlowWindow;
}

function createNarrativeWindow() {
  openHudDrawer("events", "narrative-log.html");
  return controlWindow;
}

function createBattleWindow(opts) {
  const query = { embed: "1" };
  const extra = opts && typeof opts === "object" ? opts : {};
  if (extra.view) query.view = String(extra.view);
  if (extra.start) query.start = "1";
  if (extra.add) {
    try { query.add = JSON.stringify(extra.add); } catch { /* ignore */ }
  }
  const keep = Boolean(extra.view || extra.start || extra.add);
  openHudDrawer("battle", "battle-track.html", null, { keep, query });
  return controlWindow;
}

function closeContactsWindow() {
  if (contactsWindow && !contactsWindow.isDestroyed()) contactsWindow.close();
  contactsWindow = null;
}

function gameHudStatePayload() {
  const last = gameHudTracker ? gameHudTracker.getLast() : { attached: false, bounds: lastGameHudBounds };
  // 0.1.137 (ticket 1004): waiting means the overlay is enabled but the game
  // window is missing or minimized. When no window attach is possible at all
  // (Linux monitor fallback), the overlay paints over the monitor instead and
  // is never waiting; the Options hint says so.
  const flags = GameWindow.gameWaitingFlags(last, GameWindow.hudAttachSupported());
  return {
    enabled: Boolean(settings.hudEnabled),
    // 0.1.138 (ticket 1073): the overlay's edit mode is "config mode".
    // configMode is the new name; editor and interact stay as aliases so
    // nothing breaks yet. All three are consistent by construction.
    configMode: Boolean(gameHudEditor) && Boolean(settings.hudEnabled),
    editor: Boolean(gameHudEditor),
    interact: Boolean(gameHudEditor) && Boolean(settings.hudEnabled),
    attached: Boolean(last && last.attached),
    bounds: (last && last.bounds) || lastGameHudBounds,
    clientArea: last && last.clientArea ? last.clientArea : null,
    // 0.1.137 (ticket 1008): optional monitor/display id from the tracker so
    // the layout key can distinguish the same resolution on two monitors.
    displayId: last && Number.isInteger(last.displayId) && last.displayId > 0 ? last.displayId : null,
    hwnd: last && last.hwnd ? last.hwnd : "",
    waiting: Boolean(settings.hudEnabled) && flags.waiting,
    fallback: Boolean(flags.fallback),
    // 0.1.138 (ticket 1071): hotkey diagnostics for the control panel.
    // hotkeyOk false + platform linux means the desktop combo cannot be
    // trusted (X11 grab under Wayland); the panel shows a hint pointing at
    // the Options Overlay Configuration tab.
    hotkeyOk: Boolean(gameHudHotkeyOk),
    hotkeyHint: String(gameHudHotkeyHint || ""),
    // 0.1.137 (ticket 1008): the per-resolution layout key the overlay is
    // painting over right now ("" while waiting or detached).
    layoutKey: currentHudLayoutKey(last),
  };
}

function broadcastGameHudState() {
  const payload = gameHudStatePayload();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("hud:state", payload);
  }
  // 0.1.138 (OPT-138-06): config mode turning on or off must also wake the
  // shared overlay-settings listeners in every window.
  broadcastOverlayConfig();
}

// 0.1.138 (OPT-138-06): one shared overlay-settings view. config is the
// model; hudEnabled / hudFeedTtlMs / configMode are mirrored read-only from
// existing settings and state so one call paints the whole panel.
// signedIn (0.1.139, REP-139-36) gates the community-reputation view
// selector: private and combined need a NAVCOM-ID session.
function overlayConfigView() {
  return {
    config: OverlayConfig.normalize(settings.overlayConfig),
    hudEnabled: Boolean(settings.hudEnabled),
    hudFeedTtlMs: settings.hudFeedTtlMs,
    configMode: Boolean(gameHudEditor) && Boolean(settings.hudEnabled),
    signedIn: Boolean(settings.sessionToken),
  };
}

function broadcastOverlayConfig() {
  const payload = overlayConfigView();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("overlayConfig:changed", payload);
  }
  // The drawer (Search / Data / Battle) is a BrowserView, not a window
  // (same pattern as the settings:changed broadcast).
  try {
    if (hudDrawerView && hudDrawerView.webContents && !hudDrawerView.webContents.isDestroyed()) {
      hudDrawerView.webContents.send("overlayConfig:changed", payload);
    }
  } catch { /* ignore */ }
}

// 0.1.138 (ticket 1070): the name reader on Wayland must not open the portal
// share dialog while the game is closed, and an ended capture stream with the
// game gone must idle instead of restarting the dialog. The game-running
// signal comes from the window tracker; when window tracking is impossible on
// this session it is unknown and every platform keeps its old behavior.
let gameTracker = null; // tracker that runs independently of the HUD setting
let gameRunningKnown = false;
let gameRunningValue = false;

function isGameRunning() {
  return gameRunningValue;
}

function notifyGameRunning(running) {
  const payload = { gameRunning: Boolean(running), known: gameRunningKnown };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("game:running", payload);
  }
}

function setGameRunningState(running) {
  const next = Boolean(running);
  if (next === gameRunningValue) return;
  gameRunningValue = next;
  notifyGameRunning(next);
  overlayLogs.push("info", "reader", next
    ? "[reader] game running signal: true"
    : "[reader] game running signal: false");
}

// Starts a window tracker even while the in-game HUD is disabled, so the
// reader (and anything else) knows when the game appears or closes.
function startGameRunningTracker() {
  if (gameTracker) return;
  if (!GameWindow.hudAttachSupported()) return; // unknown: never gate capture
  if (process.platform === "win32") {
    const finder = createWin32Finder({ intervalMs: 500 });
    finder.start();
    gameTracker = GameWindow.createWindowTracker({
      intervalMs: 500,
      findWindow: () => finder.findWindow(),
      onChange: (payload) => setGameRunningState(payload.attached),
    });
  } else if (process.platform === "linux" && LinuxGameWindow) {
    try {
      LinuxGameWindow.setScreenApi(screen);
    } catch { /* best effort */ }
    const finder = LinuxGameWindow.createLinuxWindowFinder({ intervalMs: 500 });
    finder.start();
    gameTracker = GameWindow.createWindowTracker({
      intervalMs: 500,
      findWindow: () => finder.findWindow(),
      onChange: (payload) => setGameRunningState(payload.attached),
    });
  } else {
    return;
  }
  gameRunningKnown = true;
  gameTracker.start();
  const last = gameTracker.getLast ? gameTracker.getLast() : null;
  setGameRunningState(Boolean(last && last.attached));
}

function stopGameRunningTracker() {
  if (!gameTracker) return;
  try { gameTracker.stop(); } catch { /* ignore */ }
  gameTracker = null;
  gameRunningKnown = false;
}

function applyGameHudIgnoreMouse(state) {
  if (!gameHudWindow || gameHudWindow.isDestroyed()) return;
  const policy = WindowPolicy.gameHudIgnoreMouse(state);
  // 0.1.138 (ticket 1040): on Linux the click-through calls also come from
  // the Linux input plan (play always click-through; on Linux the interact
  // window takes input on the whole window because Electron's forward option
  // works only on Windows and macOS). The plan matches the existing shared
  // policy except for the one documented Linux interact-over-empty-grid
  // case (there the plan takes input on the whole window while the shared
  // policy still forwards the empty grid); it exists so the wiring and the
  // unit tests share one definition. Other platforms and the fallback path
  // below are unchanged.
  if (process.platform === "linux") {
    try {
      const calls = WindowPolicy.linuxOverlayInputCalls(
        Boolean(state && state.editor),
        Boolean(state && state.overChrome),
      );
      if (calls.ignoreMouse) {
        if (calls.forward) gameHudWindow.setIgnoreMouseEvents(true, { forward: true });
        else gameHudWindow.setIgnoreMouseEvents(true);
        return;
      }
      gameHudWindow.setIgnoreMouseEvents(false);
      return;
    } catch { /* fall through to the shared policy */ }
  }
  try {
    if (policy.ignore && policy.forward) gameHudWindow.setIgnoreMouseEvents(true, { forward: true });
    else if (policy.ignore) gameHudWindow.setIgnoreMouseEvents(true);
    else gameHudWindow.setIgnoreMouseEvents(false);
  } catch {
    try { gameHudWindow.setIgnoreMouseEvents(Boolean(policy.ignore)); } catch { /* ignore */ }
  }
}

let gameHudFocusable = false; // created with focusable: false
function applyGameHudInputMode() {
  if (!gameHudWindow || gameHudWindow.isDestroyed()) return;
  const focusChange = WindowPolicy.gameHudFocusableChange(gameHudFocusable, gameHudEditor);
  if (focusChange !== null && typeof gameHudWindow.setFocusable === "function") {
    try { gameHudWindow.setFocusable(focusChange); gameHudFocusable = focusChange; } catch { /* ignore */ }
  }
  if (gameHudEditor) {
    applyGameHudIgnoreMouse({ editor: true, overChrome: false });
    if (!gameHudWindow.isVisible()) gameHudWindow.showInactive();
    // 0.1.138 (ticket 1071): entering interact mode must actually capture the
    // pointer. The layer is created focusable:false and unmanaged on some
    // compositors (KDE Wayland): ask for focus after making it focusable so
    // the cursor works, and log the window state as diagnostics.
    if (typeof gameHudWindow.focus === "function") {
      try { gameHudWindow.focus(); } catch { /* ignore */ }
    }
    try {
      overlayLogs.push("info", "hud",
        `[interact] on visible=${String(Boolean(gameHudWindow.isVisible()))}`
        + ` focusable=${String(Boolean(gameHudWindow.isFocusable && gameHudWindow.isFocusable()))}`
        + ` focused=${String(Boolean(gameHudWindow.isFocused && gameHudWindow.isFocused()))}`);
    } catch { /* diagnostics only */ }
  } else {
    // Play mode is always click-through so the game keeps the mouse.
    applyGameHudIgnoreMouse({ editor: false });
  }
}

// 0.1.138 (ticket 1072): game-presence helper (shared with ticket 1070).
// On Linux, isGameRunning() is a tool-independent /proc scan: a StarCitizen
// process (Wine/Proton) running means the game is up, gone means hide the
// overlay within one poll interval (~1 s, well under the 2 s requirement).
// Returns null on non-Linux (Windows keeps the HWND tracker as the signal).
function isGameRunning() {
  if (process.platform !== "linux") return null;
  try {
    return GameProcess.isGameRunning();
  } catch {
    return null;
  }
}

// Has the game provably disappeared? Only a completed /proc scan that found
// no StarCitizen process counts; before the first scan or when the scan is
// impossible (non-Linux) the answer is false so the overlay is never hidden
// on a missing signal.
function linuxGameAbsent() {
  if (process.platform !== "linux") return false;
  return linuxGamePresenceLast === false;
}

function startGamePresence(onFlip) {
  if (process.platform !== "linux") return null;
  stopGamePresence();
  gamePresence = GameProcess.createGamePresence({
    intervalMs: 1000,
    onChange: (running) => {
      linuxGamePresenceLast = running;
      overlayLogs.push("info", "hud", running
        ? "game process detected (StarCitizen)"
        : "game process gone (StarCitizen)");
      try {
        if (typeof onFlip === "function") onFlip(running);
        else if (gameHudWindow && !gameHudWindow.isDestroyed()) {
          syncGameHudHost(gameHudTracker ? gameHudTracker.getLast() : { attached: false });
        }
      } catch { /* best effort */ }
    },
  });
  gamePresence.start();
  return gamePresence;
}

function stopGamePresence() {
  if (gamePresence) {
    try { gamePresence.stop(); } catch {  }
    gamePresence = null;
  }
  linuxGamePresenceLast = null;
}

function fallbackHudBounds() {
  // 0.1.137 (ticket 1003): on Linux prefer the dedicated fallback path in
  // linux-game-window.js, which honours a user-chosen monitor and defaults
  // to the primary monitor. Never return null: the overlay must paint over a
  // real monitor when detection is unavailable.
  if (process.platform === "linux" && LinuxGameWindow) {
    try {
      LinuxGameWindow.setScreenApi(screen);
      const bounds = LinuxGameWindow.getLinuxHudFallbackBounds();
      if (bounds) return bounds;
    } catch { /* fall through to the Electron path below */ }
  }
  const display = screen.getPrimaryDisplay();
  const area = display.workArea || display.bounds;
  return {
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
  };
}

function physicalToHudBounds(found) {
  if (!found || !found.width) return null;
  // Prefer client area (if present) — it is the actual game canvas.
  const target = found.clientArea || found;
  let scale = 1;
  try {
    const display = screen.getDisplayNearestPoint({ x: target.x || 0, y: target.y || 0 });
    scale = (display && display.scaleFactor) || 1;
  } catch {
    scale = 1;
  }
  if (typeof screen.screenToDipPoint === "function") {
    const topLeft = screen.screenToDipPoint({ x: target.x, y: target.y });
    const bottomRight = screen.screenToDipPoint({
      x: target.x + target.width,
      y: target.y + target.height,
    });
    return GameWindow.roundRect({
      x: topLeft.x,
      y: topLeft.y,
      width: bottomRight.x - topLeft.x,
      height: bottomRight.y - topLeft.y,
    });
  }
  return GameWindow.scaleRectToDip(target, scale);
}

function syncGameHudHost(state) {
  if (!gameHudWindow || gameHudWindow.isDestroyed()) return;
  const attached = Boolean(state && state.attached && state.bounds);
  // 0.1.138 (ticket 1072): a geometry-unknown Linux window (xprop found the
  // game but xwininfo is missing) is still a present game: keep painting
  // over the fallback monitor instead of hiding the overlay permanently.
  const geometryUnknown = Boolean(state && state.geometryUnknown && !state.attached);
  // 0.1.138 (ticket 1072): Linux also hides while the game process is gone
  // (tool-independent /proc scan, createGamePresence), even when window
  // attach itself is unavailable.
  const gameGone = linuxGameAbsent();
  // 0.1.137 (ticket 1004): enabled but not attached means the game window is
  // missing or minimized (when attach is possible on this platform). Hide
  // the overlay while waiting instead of painting it over the last bounds or
  // the monitor; show again over the game (or the fallback monitor) when the
  // tracker reports the game back.
  const waiting = Boolean(settings.hudEnabled) && !attached && !geometryUnknown
    && (GameWindow.hudAttachSupported() || gameGone);
  if (attached) {
    const bounds = (state.hwnd === "mock")
      ? GameWindow.roundRect(state.bounds)
      : (physicalToHudBounds(state.bounds) || state.bounds);
    lastGameHudBounds = bounds;
    if (!GameWindow.rectsEqual(gameHudWindow.getBounds(), bounds)) {
      gameHudWindow.setBounds(bounds, false);
    }
    gameHudWindow.setAlwaysOnTop(true, "screen-saver");
    // 0.1.138 spike (ticket 1039): with the hidden spike setting on a Wayland
    // session, re-apply the always-on-top level explicitly after every sync
    // (game restore/refocus lands here through the tracker) and log the
    // stacking call so a KDE tester can confirm it from the log. The line
    // above already sets the same level, so the default behavior is
    // unchanged; this makes the spike's intent explicit and observable.
    if (process.platform === "linux"
      && WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env)) {
      try {
        gameHudWindow.setAlwaysOnTop(true, "screen-saver");
        overlayLogs.push("info", "hud", "linux overlay spike: re-applied screen-saver level after sync");
      } catch { /* ignore */ }
    }
    if (!gameHudWindow.isVisible()) gameHudWindow.showInactive();
  } else if (settings.hudEnabled && !waiting) {
    // Attach is not possible on this platform (monitor fallback, e.g. Linux
    // without X11 tools), or the game window is found but its geometry is
    // unknown (xprop without xwininfo): keep the grid over the last known
    // bounds or the primary display so the Overlay: Enabled button has a
    // visible, click-through layer. The chip does not say waiting.
    const bounds = lastGameHudBounds || fallbackHudBounds();
    if (!GameWindow.rectsEqual(gameHudWindow.getBounds(), bounds)) {
      gameHudWindow.setBounds(bounds, false);
    }
    try { gameHudWindow.setAlwaysOnTop(true, "screen-saver"); } catch { /* ignore */ }
    if (!gameHudWindow.isVisible()) {
      try { gameHudWindow.showInactive(); } catch { /* ignore */ }
    }
  } else if (gameHudWindow.isVisible()) {
    gameHudWindow.hide();
  }
  applyGameHudInputMode();
  broadcastGameHudState();
}

function toggleGameHudEditor() {
  // 0.1.138 (ticket 1074): the flag flip lives in setOverlayConfigMode only;
  // this wrapper just routes the raw toggle there.
  setOverlayConfigMode(!getOverlayConfigMode());
}

function getOverlayConfigMode() {
  // 0.1.138 (ticket 1074): read the single config-mode state. The overlay
  // being disabled always reports play (locked) mode.
  return Boolean(gameHudEditor) && Boolean(settings.hudEnabled);
}

function setOverlayConfigMode(want) {
  // 0.1.138 (ticket 1074): the ONE explicit main-process entry point for the
  // overlay's config mode. Callers do not matter (config-mode hotkey toggle,
  // Esc inside the overlay, the IPC channels, later the Options tab). The
  // mode flag is only ever assigned here (and in destroyGameHudHost, which
  // forces play when the host goes away). Rules:
  // - overlay disabled: no-op, returns the state payload;
  // - mode changes: flip the flag, create the host if needed, sync it;
  // - same value: still sync + broadcast the state, never re-create the
  // host window.
  // Leaving config mode restores click-through play mode.
  if (!settings.hudEnabled) return gameHudStatePayload();
  const next = Boolean(want);
  if (next !== gameHudEditor) {
    gameHudEditor = next;
    if (!gameHudWindow || gameHudWindow.isDestroyed()) createGameHudHost();
  }
  syncGameHudHost(gameHudTracker ? gameHudTracker.getLast() : { attached: false });
  return gameHudStatePayload();
}

function setGameHudInteract(want) {
  // 0.1.138 (ticket 1074): one-line alias of the config-mode API.
  // 0.1.138 (ticket 1071): diagnostics for config-mode (hud:interact) calls.
  try {
    overlayLogs.push("info", "hud",
      `[interact] set want=${String(Boolean(want))} current=${String(getOverlayConfigMode())} hudEnabled=${String(Boolean(settings.hudEnabled))}`);
  } catch { /* diagnostics only */ }
  return setOverlayConfigMode(want);
}

function stopGameHudTracker() {
  if (gameHudTracker) {
    try { gameHudTracker.stop(); } catch { /* ignore */ }
    gameHudTracker = null;
  }
  if (win32Finder) {
    try { win32Finder.stop(); } catch { /* ignore */ }
    win32Finder = null;
  }
  if (linuxFinder) {
    try { linuxFinder.stop(); } catch { /* ignore */ }
    linuxFinder = null;
  }
  // 0.1.138 (ticket 1072): stop the game-presence scan with the tracker so a
  // disabled overlay does not keep polling /proc.
  if (process.platform === "linux") stopGamePresence();
}

function startGameHudTracker() {
  stopGameHudTracker();
  // 0.1.138 (ticket 1072): probe the X11 tool set once at startup so
  // hudAttachSupported() reflects the tools that are actually installed
  // (the tool cache was never filled before, so tracking read as unavailable
  // on every Linux machine). Fire-and-forget: when the probe completes and
  // attach became available, (re)start the window tracker and re-sync.
  if (process.platform === "linux" && LinuxGameWindow) {
    try {
      LinuxGameWindow.getAvailableTools().then((tools) => {
        overlayLogs.push("info", "hud", `linux window tools probed: ${tools.length ? tools.join(",") : "none"}`);
        if (!GameWindow.hudAttachSupported()) return;
        if (!gameHudTracker && settings.hudEnabled
            && gameHudWindow && !gameHudWindow.isDestroyed()) {
          startGameHudTracker();
          syncGameHudHost({ attached: false });
        }
      }).catch(() => { /* probe failure keeps the fallback path */ });
    } catch { /* best effort */ }
  }
  // 0.1.137 (ticket 1003): keep the Linux fallback monitor selection in sync
  // with the stored setting (user-chosen monitor id, or null for primary).
  if (process.platform === "linux" && LinuxGameWindow) {
    try {
      LinuxGameWindow.setScreenApi(screen);
      LinuxGameWindow.setSettingsForFallback({
        fallbackMonitorId: settings.fallbackMonitorId != null ? Number(settings.fallbackMonitorId) : null,
      });
    } catch { /* best effort */ }
  }
  // 0.1.138 (ticket 1072): the tool-independent game-presence scan runs on
  // every Linux machine (no X11 tools needed) and hides/shows the overlay
  // when the game process appears or disappears.
  if (process.platform === "linux") {
    startGamePresence();
  }
  if (!GameWindow.hudAttachSupported()) return;
  if (process.platform === "win32") {
    win32Finder = createWin32Finder({ intervalMs: 250 });
    win32Finder.start();
    gameHudTracker = GameWindow.createWindowTracker({
      intervalMs: 250,
      findWindow: () => win32Finder.findWindow(),
      onChange: (payload) => syncGameHudHost(payload),
    });
  } else if (process.platform === "linux" && LinuxGameWindow) {
    linuxFinder = LinuxGameWindow.createLinuxWindowFinder({ intervalMs: 250 });
    linuxFinder.start();
    gameHudTracker = GameWindow.createWindowTracker({
      intervalMs: 250,
      findWindow: () => linuxFinder.findWindow(),
      onChange: (payload) => syncGameHudHost(payload),
    });
  }
  if (gameHudTracker) gameHudTracker.start();
}

function createGameHudHost() {
  if (gameHudWindow && !gameHudWindow.isDestroyed()) return gameHudWindow;
  const bounds = lastGameHudBounds || fallbackHudBounds();
  gameHudFocusable = false;
  gameHudWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    fullscreenable: false,
    thickFrame: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  // The KWin-rule title pin is Linux-only (the ticket says no Windows
  // change); the page load replaces the window title from the document
  // <title>, so it is re-pinned after the load and after any page-title
  // update.
  const hudKwinTitle = WindowPolicy.linuxOverlayKwinRule().matchWindowTitle;
  const pinHudTitle = () => {
    if (process.platform !== "linux") return;
    try {
      const win = gameHudWindow;
      if (!win || win.isDestroyed()) return;
      win.setTitle(hudKwinTitle);
    } catch { /* ignore */ }
  };
  try {
    gameHudWindow.on("page-title-updated", (event) => {
      if (process.platform === "linux") {
        event.preventDefault();
        pinHudTitle();
      }
    });
  } catch { /* ignore */ }
  applyHudLayerChrome(gameHudWindow);
  gameHudWindow.setBackgroundColor("#00000000");
  gameHudWindow.setIgnoreMouseEvents(true);
  // 0.1.140 (ticket 1395, SEC-S4): block in-window navigation, webview
  // attach and window.open before the first load.
  hardenRendererContents(gameHudWindow.webContents);
  gameHudWindow.loadFile(path.join(__dirname, "..", "renderer", "ingame-hud.html"));
  gameHudWindow.once("did-finish-load", () => {
    pinHudTitle();
    // Spike check (ticket 1039, correction): with the hidden spike setting
    // on, record the real window title after the page load so the KWin rule
    // match can be confirmed from the log. Linux only; with the setting off
    // (the default) this line is never written.
    if (process.platform === "linux"
      && WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env)) {
      try {
        overlayLogs.push("info", "hud",
          `linux overlay title after load: ${String(gameHudWindow.getTitle())}`);
      } catch { /* best effort */ }
    }
  });
  gameHudWindow.once("ready-to-show", () => {
    syncGameHudHost(gameHudTracker ? gameHudTracker.getLast() : { attached: false });
    broadcastContacts();
  });
  gameHudWindow.on("closed", () => {
    gameHudWindow = null;
  });
  return gameHudWindow;
}

function destroyGameHudHost() {
  // 0.1.138 (ticket 1074): the host going away is one of the three ways out
  // of config mode; it forces play (locked) mode. The only other direct
  // assignment of the flag besides setOverlayConfigMode.
  gameHudEditor = false;
  stopGameHudTracker();
  if (gameHudWindow && !gameHudWindow.isDestroyed()) {
    try { gameHudWindow.close(); } catch { /* ignore */ }
  }
  gameHudWindow = null;
}

function applyGameHudEnabled() {
  if (!GameWindow.hudOverlaySupported()) {
    settings.hudEnabled = false;
    destroyGameHudHost();
    broadcastGameHudState();
    registerOverlayHotkeys();
    overlayLogs.push("info", "hud", "in-game HUD skipped (unsupported platform)");
    return false;
  }
  if (!settings.hudEnabled) {
    destroyGameHudHost();
    broadcastGameHudState();
    registerOverlayHotkeys();
    overlayLogs.push("info", "hud", "in-game HUD disabled");
    return false;
  }
  // 0.1.138 spike (ticket 1039, correction): the spike diagnostics (session
  // detection, available X11 tools) run ONLY with the hidden spike setting
  // overlayWaylandXwayland on (strict true) on a Wayland session, so the
  // default behavior and log stay unchanged. getAvailableTools() is async,
  // so the tools count is logged from the resolved Promise. The ozone
  // platform itself is NOT switchable from JS (Electron picks it before the
  // entry point runs); forcing XWayland would need --ozone-platform=x11 on
  // the command line (launcher or .desktop file), a follow-up decision
  // (docs/LINUX.md).
  if (process.platform === "linux"
    && WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env)) {
    try {
      const wayland = WindowPolicy.linuxOverlayWaylandMode(process.env);
      overlayLogs.push("info", "hud", `linux overlay detection: wayland=${wayland}`
        + " spikeSetting=true");
      if (LinuxGameWindow && typeof LinuxGameWindow.getAvailableTools === "function") {
        Promise.resolve(LinuxGameWindow.getAvailableTools())
          .then((tools) => {
            overlayLogs.push("info", "hud", `linux overlay tools=${Array.isArray(tools) ? tools.join(",") : "unknown"}`);
          })
          .catch(() => { /* best effort */ });
      }
    } catch { /* best effort */ }
  }
  createGameHudHost();
  // 0.1.138 (ticket 1072): on Linux start the tracker (and the game-presence
  // scan) even when window attach is unavailable: the /proc scan drives
  // hide/show without any X11 tool, and the tool probe inside
  // startGameHudTracker upgrades to real window tracking when tools exist.
  if (GameWindow.hudAttachSupported() || process.platform === "linux") {
    startGameHudTracker();
  }
  syncGameHudHost(gameHudTracker ? gameHudTracker.getLast() : { attached: false });
  registerOverlayHotkeys();
  overlayLogs.push("info", "hud", GameWindow.hudAttachSupported()
    ? "in-game HUD enabled (external host, no injection)"
    : "in-game HUD enabled (display fallback, no window attach)");
  overlayTelemetry.noteUsage("hud");
  return true;
}

function registerIpc() {
  const redeemNavcomPickup = async (pickup, source) => {
    const token = String(pickup || "").trim();
    if (!token) return { ok: false, error: "missing pickup" };
    const apiBase = settings.apiBase.replace(/\/+$/, "");
    try {
      // 0.1.100: retry 429/5xx/network with backoff (pickup is valid ~3 min).
      let res = null;
      let delay = 1000;
      for (let attempt = 0; attempt < 7; attempt += 1) {
        try {
          res = await fetch(NavcomLogin.pickupUrl(apiBase), {
            method: "POST",
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify({ pickup: token }),
          });
        } catch {
          res = null;
        }
        const st = res ? res.status : 0;
        if (res && st !== 429 && !(st >= 500 && st <= 599)) break;
        if (attempt === 6) break;
        let wait = delay;
        try {
          const ra = res && res.headers && res.headers.get("retry-after");
          const n = Number.parseFloat(ra);
          if (Number.isFinite(n) && n > 0) wait = Math.min(15000, n * 1000);
 } catch { /* ignore */ }
        overlayLogs.push("info", "navcom", `sign-in redeem retry (${st || "network error"})`);
        await new Promise((r) => setTimeout(r, wait));
        delay = Math.min(15000, delay * 2);
      }
      if (!res) throw new Error("pickup failed (network)");
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) {
        overlayLogs.push("warn", "navcom", "NAVCOM-ID pickup failed");
        return { ok: false, error: "pickup failed" };
      }
      const nextToken = String(data.token || "");
      settings.sessionToken = nextToken;
      try { intelUploader.noteSession(nextToken); } catch { /* ignore */ }
      saveSettings();
      broadcastSettings();
      // 0.1.139 (REP-139-36): the shared panel gates private/combined
      // reputation views on signedIn; wake the overlay-config listeners.
      broadcastOverlayConfig();
      await bindSessionAccount();
      refreshWksMember().catch(() => {});
      beginTelemetrySession();
      overlayLogs.push("info", "navcom", source || "signed in with NAVCOM-ID");
      return { ok: true };
    } catch (err) {
      overlayLogs.push("warn", "navcom", err && err.message ? err.message : "pickup failed");
      return { ok: false, error: err && err.message };
    }
  };

  let activeNavcomLogin = null;
  externalLoginHandler = (url) => {
    const pickup = NavcomLogin.pickupFromAnyUrl(url);
    if (activeNavcomLogin && typeof activeNavcomLogin.handleUrl === "function") {
      activeNavcomLogin.handleUrl(url);
      return true;
    }
    if (!pickup) return false;
    redeemNavcomPickup(pickup, "signed in with NAVCOM-ID via Overlay protocol").catch(() => {});
    return true;
  };
  if (pendingExternalLoginUrl) {
    const queued = pendingExternalLoginUrl;
    pendingExternalLoginUrl = "";
    externalLoginHandler(queued);
  }

  ipcMain.handle("settings:get", () => rendererSettings());

  // TEL-138-05 (): the My Ship panel pulls the current exported state.
  ipcMain.handle("game-telemetry:state:get", () => myShipPanelStatePayload());
  // Folder access and one-use authentication belong to the packaged Settings view.
  ipcMain.handle("game-telemetry:pick", async (event) => {
    if (!SettingsSecurity.isSettingsUploadSender(event, settingsUploadContext())) return "";
    const parent = BrowserWindow.fromWebContents(event.sender) || controlWindow;
    const result = await dialog.showOpenDialog(parent || undefined, {
      title: "Star Citizen channel folder (LIVE, PTU, …)",
      properties: ["openDirectory"],
    });
    return result.canceled ? "" : TelemetryDiscovery.localPath(result.filePaths[0]);
  });
  ipcMain.handle("game-telemetry:scan", async (event) => {
    if (!SettingsSecurity.isSettingsUploadSender(event, settingsUploadContext())) return null;
    await gameTelemetrySession.refresh(settings, true);
    return gameTelemetryStatusPayload();
  });
  ipcMain.handle("game-telemetry:authenticate", (event, id, passphrase) => {
    if (!SettingsSecurity.isSettingsUploadSender(event, settingsUploadContext())) return false;
    return settings.gameTelemetryEnabled === true && gameTelemetrySession.authenticate(id, passphrase);
  });
  ipcMain.handle("game-telemetry:warnings:get", () => gameTelemetryWarningsPayload());

  ipcMain.handle("api:request", (_event, spec) => overlayApiRequest(spec));

  ipcMain.handle("settings:set", (_event, patch) => {
    if (!patch || typeof patch !== "object") return rendererSettings();
    // DEV-NEXT-DBG-1: a key the user explicitly patches is a user choice and
    // may be persisted; effective defaults stay out of settings.json.
    for (const key of DevDebug.DEV_DEBUG_KEYS) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) devDebugStoredKeys.add(key);
    }
    // 0.1.138 (OPT-138-06): refuse a raw overlayConfig object in a generic
    // settings patch; the shared model is only written through the
    // validated overlayConfig:patch route.
    if (!SettingsSecurity.patchAllowsOverlayConfig(patch)) {
      const { overlayConfig: _rejected, ...rest } = patch;
      patch = rest;
    }
    const next = { ...settings, ...patch };
    // 0.1.137 (ticket 1008): the per-resolution layout book is only written
    // through hudLayout:set, never through the generic settings patch, so a
    // settings save from another window cannot clobber keyed layouts.
    if (Object.prototype.hasOwnProperty.call(patch, "hudLayoutByKey")) delete next.hudLayoutByKey;
    // 0.1.138 (OPT-138-06): the shared overlay-settings model is only written
    // through overlayConfig:patch (validated), never through the generic
    // settings patch, so a raw object can never be copied into settings.
    if (Object.prototype.hasOwnProperty.call(patch, "overlayConfig")) delete next.overlayConfig;
    delete next.uiFixture;
    if (process.env.SENTRY_OVERLAY_UI_FIXTURE === "1" && settings.uiFixture === true) {
      next.uiFixture = true;
    }
    next.opacity = clamp(Number(next.opacity) || settings.opacity, 0.25, 1);
    next.width = clamp(Number(next.width) || settings.width, 320, 1200);
    next.height = clamp(Number(next.height) || settings.height, 360, 1200);
    next.scanIntervalMs = clamp(Number(next.scanIntervalMs) || settings.scanIntervalMs, 800, 8000);
    next.scannerEnabled = Boolean(next.scannerEnabled);
    next.apiBase = SettingsSecurity.coerceApiBase(next.apiBase, settings.apiBase);
    delete next.sessionTokenEnc;
    next.nameReaderEngine = SettingsDefaults.normalizeNameReaderEngine(next.nameReaderEngine);
    next.tagPlacement = ["above", "below", "left", "right"].includes(next.tagPlacement)
      ? next.tagPlacement
      : "below";
    next.muteUpdateNotifications = Boolean(next.muteUpdateNotifications);
    next.updateChannel = getUpdateChannel(next);
    // : updateTarget is only written by update:select-release; a
    // generic settings patch from any window can never pin or clear it.
    if (Object.prototype.hasOwnProperty.call(patch, "updateTarget")) delete next.updateTarget;
    next.updateTarget = SettingsSecurity.normalizeUpdateTarget(next.updateTarget);
    next.autoApplyUpdates = Boolean(next.autoApplyUpdates);
    next.density = ["compact", "standard", "wide"].includes(next.density)
      ? next.density
      : "standard";
    next.searchCitizensOnly = next.searchCitizensOnly !== false;
    next.collapseResultsOnSelect = Boolean(next.collapseResultsOnSelect);
    next.shrinkResultsToFit = Boolean(next.shrinkResultsToFit);
    next.showPendingResults = Boolean(next.showPendingResults);
    next.lastQuery = String(next.lastQuery || "");
    next.lastBriefType = ["citizen", "organization"].includes(next.lastBriefType)
      ? next.lastBriefType
      : "";
    next.lastBriefId = String(next.lastBriefId || "");
    // Session token is owned by navcom:login / navcom:logout. Renderer
    // persist() used to send the full settings object without the token and
    // wipe the saved login on the next checkbox or search.
    next.sessionToken = settings.sessionToken;
    next.sessionAccountId = settings.sessionAccountId;
    delete next.intelAccountCheckPaused;
    next.citizenBriefFields = BriefFields.normalize("citizen", next.citizenBriefFields);
    next.orgBriefFields = BriefFields.normalize("organization", next.orgBriefFields);
    next.contactsFalloffMs = ContactModel.clampFalloff(
      next.contactsFalloffMs != null ? next.contactsFalloffMs : settings.contactsFalloffMs,
    );
    next.contactsAutoOpen = next.contactsAutoOpen !== false;
    next.contactsColumns = ContactModel.normalize(
      next.contactsColumns != null ? next.contactsColumns : settings.contactsColumns,
    );
    next.shipColumns = ContactModel.normalize(
      next.shipColumns != null ? next.shipColumns : settings.shipColumns,
      "ship",
    );
    next.contactWorkspace = ContactViews.applyPatch(settings.contactWorkspace, patch.contactWorkspace);
    next.contactsFilters = ContactModel.normalizeFilters(
      next.contactsFilters != null ? next.contactsFilters : settings.contactsFilters,
    );
    next.contactsWidth = clamp(
      Number(next.contactsWidth) || settings.contactsWidth,
      520,
      1600,
    );
    next.contactsHeight = clamp(
      Number(next.contactsHeight) || settings.contactsHeight,
      360,
      1200,
    );
    next.contactsTextScale = clamp(
      Number(next.contactsTextScale != null ? next.contactsTextScale : settings.contactsTextScale),
      0.8,
      1.6,
    );
    next.alwaysOnTop = next.alwaysOnTop === true;
    if (Object.prototype.hasOwnProperty.call(patch, "alwaysOnTop")) next.alwaysOnTopPinMigrated = true;
    WindowPolicy.stripRetiredMainWindowSettings(next);
    next.hudEnabled = GameWindow.clampHudEnabled(next.hudEnabled);
    next.hudEditorHotkey = String(next.hudEditorHotkey || settings.hudEditorHotkey || DEFAULT_SETTINGS.hudEditorHotkey);
    // 0.1.137 (ticket 1003): Linux fallback monitor choice. null means the
    // primary monitor; a positive display id means the chosen monitor.
    next.fallbackMonitorId = Number.isInteger(next.fallbackMonitorId) && next.fallbackMonitorId > 0
      ? next.fallbackMonitorId
      : (Number.isInteger(settings.fallbackMonitorId) && settings.fallbackMonitorId > 0
        ? settings.fallbackMonitorId
        : null);
    next.hudFeedTtlMs = GameWindow.clampFeedTtl(
      next.hudFeedTtlMs != null ? next.hudFeedTtlMs : settings.hudFeedTtlMs,
    );
    next.hudLayout = HudLayout.serializeLayout(
      HudLayout.normalizeLayout(next.hudLayout != null ? next.hudLayout : settings.hudLayout),
    );
    // 0.1.138 spike (ticket 1039): hidden Wayland XWayland overlay setting.
    next.overlayWaylandXwayland = next.overlayWaylandXwayland === true;
    next.localDebugLogging = next.localDebugLogging === true;
    next.includeGlobalChatTags = Boolean(next.includeGlobalChatTags);
    next.includeGlobalChatContacts = Boolean(next.includeGlobalChatContacts);
    next.sharedOriginContacts = normalizeSharedOrigins(next.sharedOriginContacts);
    next.acceptUnknownSourceShared = next.acceptUnknownSourceShared !== false;
    next.sharerFilters = normalizeSharerFilters(next.sharerFilters);
    next.groupSharersByOrg = next.groupSharersByOrg === true;
    next.orgCascades = normalizeOrgCascades(next.orgCascades);
    next.knownSharers = normalizeKnownSharers(next.knownSharers);
    // 0.1.138 (ticket 1172): the retired sharerOrgs book is cleared on every
    // settings patch too, so no window can restore it.
    next.sharerOrgs = {};
    next.sharerOrgsBookCleared = true;
    next.reduceAnimation = next.reduceAnimation === true;
    next.showOrgActivities = next.showOrgActivities === true;
    next.sharersOnlineOnly = next.sharersOnlineOnly === true;
    next.showAllShardInputs = next.showAllShardInputs === true;
    next.showOrgGroupAvatars = next.showOrgGroupAvatars !== false;
    next.eventLogColumns = SettingsDefaults.normalizeEventLogColumns(next.eventLogColumns);
    next.eventLogFilter = String(next.eventLogFilter || "all").slice(0, 40);
    next.eventLogColumnFilters = SettingsDefaults.normalizeEventLogColumnFilters(next.eventLogColumnFilters);
    next.eventLogTimeMode = SettingsDefaults.normalizeEventLogTimeMode(next.eventLogTimeMode);
    next.dataCollapsed = normalizeCollapsed(next.dataCollapsed);
    next.localSourceValves = normalizeValves(next.localSourceValves, ["hud", "nearby_ships"]);
    next.listValves = normalizeValves(next.listValves, ["players", "ships"]);
    next.readerChatRegion = normalizeChatRegion(next.readerChatRegion);
    next.autoOpenTargeted = next.autoOpenTargeted !== false;
    next.readerSlots = normalizeSlots(next.readerSlots != null ? next.readerSlots : settings.readerSlots);
    next.openAtLogin = Boolean(next.openAtLogin);
    next.gameLogEnabled = Boolean(next.gameLogEnabled);
    next.gameLogPath = String(next.gameLogPath || "");
    next.showUnnamedShips = next.showUnnamedShips === true;
    delete next.verboseLogForward;
    // 0.1.140 (READER-1, ticket 1422): the reader debug capture setting is
    // removed. Any stored or patched value is dropped, never persisted.
    delete next.readerDebug;
    next.gameLogDebugForward = next.gameLogDebugForward === true;
    next.parsepackUnknownsForward = next.parsepackUnknownsForward === true;
    next.geidMapEnabled = next.geidMapEnabled === true;
    if (Object.prototype.hasOwnProperty.call(patch, "geidMapEnabled")) next.geidMapChosenAt = Date.now();
    next.archiveLogsEnabled = next.archiveLogsEnabled === true;
    next.archiveLogsWeeks = ArchiveReader.clampWeeks(next.archiveLogsWeeks);
    const archiveChanged = next.archiveLogsEnabled !== settings.archiveLogsEnabled || next.archiveLogsWeeks !== settings.archiveLogsWeeks;
    next.geidSelfMode = true;
    next.healthTelemetry = next.healthTelemetry === true;
    if (Object.prototype.hasOwnProperty.call(patch, "healthTelemetry")) next.healthTelemetryChosen = true;
    next.telemetryExtra = next.telemetryExtra === true;
    next.gameTelemetryEnabled = TelemetrySettings.normalizeGameTelemetryEnabled(next.gameTelemetryEnabled);
    next.gameTelemetryInstallPath = TelemetryDiscovery.localPath(next.gameTelemetryInstallPath);
    const telemetryPathChanged = next.gameTelemetryInstallPath !== settings.gameTelemetryInstallPath ||
      (!next.gameTelemetryInstallPath && next.gameLogPath !== settings.gameLogPath);
    // Runtime snapshots may never be written back through the generic settings API.
    delete next.gameTelemetryWarningState;
    delete next.gameTelemetryDiscovery;
    delete next.gameTelemetryStatus;
    delete next.gameTelemetryStatusLabel;
    delete next.gameTelemetryChallenge;
    delete next.gameTelemetryPassphrase;
    next.gameTelemetryWarnings = TelemetryWarnings.patchWarnings(settings.gameTelemetryWarnings, patch.gameTelemetryWarnings);
    const warningsBookChanged = JSON.stringify(next.gameTelemetryWarnings) !== JSON.stringify(settings.gameTelemetryWarnings);
    if (warningsBookChanged && gameTelemetryWarningMonitor) {
      try { gameTelemetryWarningMonitor.setBook(next.gameTelemetryWarnings); } catch { /* ignore */ }
    }
    next.telemetrySessionCheck = next.telemetrySessionCheck === true;
    next.forwardClientLogs = next.forwardClientLogs === true;
    next.hidePartyContacts = Boolean(next.hidePartyContacts);
    next.partyOnlyContacts = Boolean(next.partyOnlyContacts);
    next.hideStowedShips = Boolean(
      next.hideStowedShips != null ? next.hideStowedShips : next.stowRemovesShips,
    );
    next.stowRemovesShips = Boolean(next.hideStowedShips);
    next.uiWindows = next.uiWindows && typeof next.uiWindows === "object"
      ? next.uiWindows
      : (settings.uiWindows || {});
    const overlayMode = ContactModel.normalizeContactsDisplayModeOverlay(
      patch.contactsDisplayModeOverlay != null
        ? patch.contactsDisplayModeOverlay
        : settings.contactsDisplayModeOverlay,
    );
    const classicMode = ContactModel.normalizeContactsDisplayModeClassic(
      patch.contactsDisplayModeClassic != null
        ? patch.contactsDisplayModeClassic
        : settings.contactsDisplayModeClassic,
    );
    next.contactsDisplayModeOverlay = overlayMode;
    next.contactsDisplayModeClassic = classicMode;
    next.contactsDisplayMode = overlayMode;
    next.contactsLayout = overlayMode;
    next.intelStreamEnabled = Boolean(next.intelStreamEnabled);
    next.apiMaxInflight = clampMaxInflight(
      next.apiMaxInflight != null ? next.apiMaxInflight : settings.apiMaxInflight,
    );
    next.streamsShowOnlyActive = next.streamsShowOnlyActive !== false;
    next.uiPreviewHud = true;
    next.colorByReputation = next.colorByReputation === true;
    // DEV-NEXT-DBG-1 (supervisor review of hand-in 4839): a live updateChannel
    // switch must recompute the dev-debug keys the user never explicitly
    // stored: Stable -> Development release turns them on, Development release
    // -> Stable returns them to off, without a restart. Explicit stored user
    // choices in devDebugStoredKeys are left untouched, and
    // persistableSettings() still strips the unstored keys so the effective
    // defaults are never written into settings.json.
    const devMode = DevDebug.isDevelopmentMode({
      buildChannel: BUILD_CHANNEL,
      updateChannel: next.updateChannel,
    });
    for (const key of DevDebug.DEV_DEBUG_KEYS) {
      if (devDebugStoredKeys.has(key)) continue;
      next[key] = devMode;
    }
    SettingsDefaults.normalizeQuickBar(next, patch);
    next.drawerSide = normalizeDrawerSide(next.drawerSide != null ? next.drawerSide : settings.drawerSide);
    const streamChanged = next.intelStreamEnabled !== settings.intelStreamEnabled;
    // TEL-138-04 (): the game telemetry switch drives reader start/stop
    // through the pure action mapper only.
    const telemetryAction = TelemetrySettings.telemetrySwitchAction(next.gameTelemetryEnabled, settings.gameTelemetryEnabled);
    const hotkeyChanged = next.hudEditorHotkey !== settings.hudEditorHotkey;
    const hudEnabledChanged = next.hudEnabled !== settings.hudEnabled;
    const hudChanged = next.uiPreviewHud !== settings.uiPreviewHud;
    const drawerSideChanged = next.drawerSide !== settings.drawerSide;
    const loginChanged = next.openAtLogin !== settings.openAtLogin;
    const logChanged = next.gameLogEnabled !== settings.gameLogEnabled
      || next.gameLogPath !== settings.gameLogPath
      || next.gameLogDebugForward !== settings.gameLogDebugForward
      || next.parsepackUnknownsForward !== settings.parsepackUnknownsForward;
    const autoApplyWasOn = Boolean(settings.autoApplyUpdates);
    const privacyPrev = {
      gameLogDebugForward: settings.gameLogDebugForward,
      parsepackUnknownsForward: settings.parsepackUnknownsForward,
      telemetryExtra: settings.telemetryExtra,
      healthTelemetry: settings.healthTelemetry,
      forwardClientLogs: settings.forwardClientLogs,
      geidMapEnabled: settings.geidMapEnabled,
      geidSelfMode: settings.geidSelfMode,
    };
    settings = next;
    // DEV-NEXT-DBG-1: local debug detail for settings changes (names only).
    localDebug("settings", `settings changed: ${Object.keys(patch).slice(0, 12).join(", ") || "(no keys)"}`);
    applyPrivacyOptOuts(privacyPrev);
    if (archiveChanged) syncArchiveReader();
    saveSettings();
    // (DEV-NEXT-UPD-2): switching "When an update is ready" to
    // "Install automatically" must apply a downloaded, ready, non-downgrade
    // update right away, not only after the next download. autoApplyReady()
    // carries the same guards as the post-download auto-apply; it does
    // nothing for downgrades, missing downloads or unsupported install types.
    if (!autoApplyWasOn && settings.autoApplyUpdates) updater.autoApplyReady();
    if (contactBook && contactBook.setOptions) {
      contactBook.setOptions({
        hideStowedShips: settings.hideStowedShips,
        stowRemovesShips: settings.hideStowedShips,
      });
    }
    applyClickThrough();
    applyAlwaysOnTopAll();
    if (loginChanged) applyLoginItem();
    if (logChanged) applyGameLogTail();
    if (streamChanged) applyIntelStreamLoop();
    if (hotkeyChanged) registerOverlayHotkeys();
    if (telemetryAction) applyGameTelemetrySwitch(telemetryAction);
    else if (telemetryPathChanged) refreshGameTelemetryPath();
    if (hudEnabledChanged) applyGameHudEnabled();
    // 0.1.138 (OPT-138-06): the shared overlay-settings view mirrors
    // hudEnabled / hudFeedTtlMs, so any settings patch wakes the listeners.
    broadcastOverlayConfig();
    if (drawerSideChanged && hudDrawerView) {
      ensureDrawerFits(hudDrawerName);
      layoutHudDrawer();
      if (controlWindow && !controlWindow.isDestroyed()) {
        controlWindow.webContents.send("hud:drawer", { name: hudDrawerName, side: settings.drawerSide });
      }
    }
    if (controlWindow && !controlWindow.isDestroyed()) {
      controlWindow.setOpacity(settings.opacity);
      try { controlWindow.setBackgroundColor("#0d1b2a"); } catch { /* ignore */ }
    }
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.setOpacity(settings.opacity);
    }
    if (contactsWindow && !contactsWindow.isDestroyed()) {
      contactsWindow.setOpacity(settings.opacity);
    }
    if (feedWindow && !feedWindow.isDestroyed()) {
      feedWindow.setOpacity(settings.opacity);
    }
    broadcastSettings();
    broadcastContacts();
    if (hudChanged) reloadOverlayChrome({ reopenSettingsTab: "updates" });
    return rendererSettings();
  });

  ipcMain.handle("settings:open", (_event, tab) => {
    const name = String(tab || "").trim();
    createSettingsWindow(name);
    return true;
  });

  ipcMain.handle("settings:close", () => {
    closeSettingsWindow();
    return true;
  });

  ipcMain.handle("settings:fit", (_event, size) => {
    if (!settingsWindow || settingsWindow.isDestroyed()) return false;
    const width = clamp(Number(size && size.width) || 560, 460, 760);
    const height = clamp(Number(size && size.height) || 620, 380, 860);
    const current = settingsWindow.getBounds();
    settingsWindow.setContentSize(width, height);
    const fitted = settingsWindow.getBounds();
    return keepWindowOnScreen(settingsWindow, { ...fitted, x: current.x, y: current.y });
  });

  ipcMain.handle("window:start-move", (event) => {
    const from = BrowserWindow.fromWebContents(event.sender);
    const target = from;
    if (!target || target.isDestroyed()) return false;
    restoreClassicInput(target);
    const ok = winDrag.startMove(target);
    setTimeout(() => { try { applyClickThrough(); } catch { /* ignore */ } }, 80);
    return ok;
  });

  ipcMain.handle("window:end-move", () => {
    try { return Boolean(winDrag.endMove()); } catch { return false; }
  });

  ipcMain.handle("window:ignore-mouse", (event, opts) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    // Main window and other classic windows must never ignore mouse events.
    if (!win || win.isDestroyed() || win !== gameHudWindow || win === controlWindow) return false;
    if (!gameHudEditor) {
      applyGameHudIgnoreMouse({ editor: false });
      return true;
    }
    applyGameHudIgnoreMouse({
      editor: true,
      overChrome: Boolean(opts && opts.ignore === false),
    });
    return true;
  });

  ipcMain.handle("window:minimize", () => {
    hideToTray();
  });

  ipcMain.handle("window:close", () => {
    hideToTray();
  });

  ipcMain.handle("window:toggle-pin", () => {
    settings.alwaysOnTop = !settings.alwaysOnTop;
    settings.alwaysOnTopPinMigrated = true;
    try { saveSettings(); } catch { /* ignore */ }
    // Main window and sister windows follow the same pin setting.
    try { applyAlwaysOnTopAll(); } catch { /* ignore */ }
    try { broadcastSettings(); } catch { /* ignore */ }
    return settings.alwaysOnTop;
  });

  ipcMain.handle("window:set-opacity", (_event, opacity) => {
    settings.opacity = clamp(Number(opacity) || settings.opacity, 0.25, 1);
    if (controlWindow) controlWindow.setOpacity(settings.opacity);
    if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.setOpacity(settings.opacity);
    if (contactsWindow && !contactsWindow.isDestroyed()) contactsWindow.setOpacity(settings.opacity);
    if (feedWindow && !feedWindow.isDestroyed()) feedWindow.setOpacity(settings.opacity);
    if (dataFlowWindow && !dataFlowWindow.isDestroyed()) dataFlowWindow.setOpacity(settings.opacity);
    saveSettings();
    return settings.opacity;
  });

  ipcMain.handle("window:set-size", (event, size) => {
    const width = clamp(Number(size && size.width) || settings.width, 320, 1200);
    const height = clamp(Number(size && size.height) || settings.height, 360, 1200);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) {
      win.setSize(width, height);
      if (controlWindow && win === controlWindow) {
        settings.contactsWidth = width;
        settings.contactsHeight = height;
      } else if (searchWindow && win === searchWindow) {
        settings.width = width;
        settings.height = height;
      }
    }
    saveSettings();
    return { width, height };
  });

  ipcMain.handle("ui:windows", () => uiWindowsOpen());


  ipcMain.handle("hud:menu-fit", (event, spec) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return { padLeft: 0, padTop: 0, grewW: false, grewH: false };
    const cur = win.getBounds();
    let workArea = { x: 0, y: 0, width: 1920, height: 1080 };
    try {
      const display = screen.getDisplayMatching(cur);
      if (display && display.workArea) workArea = display.workArea;
 } catch { /* ignore */ }
    const plan = menuFitPlan(cur, spec && spec.menu, spec && spec.submenu, workArea);
    if (!plan.grewW && !plan.grewH) {
      return { padLeft: 0, padTop: 0, grewW: false, grewH: false, width: cur.width, height: cur.height };
    }
    if (!menuFitRemembered) {
      menuFitRemembered = { x: cur.x, y: cur.y, width: cur.width, height: cur.height };
      menuFitWin = win;
    }
    ignoreMagneticSnap = true;
    try { win.setBounds(clampRectToWorkArea(plan.bounds, workArea)); } catch { /* ignore */ }
    ignoreMagneticSnap = false;
    const next = win.getBounds();
    return {
      padLeft: Math.max(0, cur.x - next.x),
      padTop: Math.max(0, cur.y - next.y),
      grewW: next.width > cur.width + 1,
      grewH: next.height > cur.height + 1,
      width: next.width,
      height: next.height,
    };
  });

  ipcMain.handle("hud:menu-unfit", (event) => {
    const win = menuFitWin || BrowserWindow.fromWebContents(event.sender);
    const remembered = menuFitRemembered;
    menuFitRemembered = null;
    menuFitWin = null;
    if (!remembered || !win || win.isDestroyed()) return false;
    ignoreMagneticSnap = true;
    try { win.setBounds(remembered); } catch { /* ignore */ }
    ignoreMagneticSnap = false;
    return true;
  });

  ipcMain.handle("hud:drawer-close", () => {
    closeHudDrawer();
    return true;
  });

  ipcMain.handle("shell:open-external", (_event, url) => openHttpsExternal(url));

  ipcMain.handle("clipboard:write-text", (_event, text) => {
    clipboard.writeText(String(text || ""));
    return true;
  });

  ipcMain.handle("capture:list-sources", async (_event, opts) => {
    const sources = await listCaptureSources({ repick: Boolean(opts && opts.repick) });
    return sources.map((source) => ({
      id: source.id,
      name: source.name,
      displayId: source.display_id || "",
    }));
  });

  ipcMain.handle("capture:is-wayland", () => isWaylandSession());

  // 0.1.138 (ticket 1070): the reader asks whether the game is running before
  // it opens a Wayland capture (a portal session is a share-dialog prompt).
  // Unknown (no window tracking possible) reports running so nothing changes.
  ipcMain.handle("capture:game-running", () => {
    if (!gameRunningKnown) return { gameRunning: true, known: false };
    return { gameRunning: gameRunningValue, known: true };
  });

  const FOCUS_CACHE_MS = 500;
  let sourceFocusCache = { at: 0, value: true };
  ipcMain.handle("capture:source-focused", async () => {
    const t = Date.now();
    if (t - sourceFocusCache.at < FOCUS_CACHE_MS) return sourceFocusCache.value;
    let value = true;
    try {
      if (win32Finder && typeof win32Finder.findWindow === "function") {
        const win = await win32Finder.findWindow();
        if (win) {
          if (win.minimized || win.visible === false) value = false;
          else if (win.foreground === false) value = false;
        }
      }
    } catch { /* unknown: treat as focused so OCR still runs */ }
    sourceFocusCache = { at: t, value };
    return value;
  });

  ipcMain.handle("capture:chrome-rects", async (_event, sourceId) => {
    const id = String(sourceId || "");
    // Wayland: the portal hands us one window stream. Calling getSources here
    // (every OCR tick) would open a new portal session / prompt each time.
    if (isWaylandSession()) return [];
    const wins = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed() && win.isVisible());
    const titles = wins.map((win) => win.getTitle());
    let sources = [];
    try {
      sources = await desktopCapturer.getSources({
        types: ["window", "screen"],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      });
    } catch {
      sources = [];
    }
    const source = sources.find((row) => row.id === id);
    const name = (source && source.name) || settings.captureSourceName || "";
    if (isOverlaySelfCapture(name, titles)) {
      return [{ x: 0, y: 0, w: 1, h: 1 }];
    }
    const isScreen = id.startsWith("screen:") || Boolean(source && source.display_id);
    if (!isScreen) return [];
    const displays = screen.getAllDisplays();
    let display = null;
    if (source && source.display_id) {
      display = displays.find((row) => String(row.id) === String(source.display_id));
    }
    if (!display && id.startsWith("screen:")) {
      const part = id.split(":")[1];
      display = displays.find((row) => String(row.id) === String(part));
    }
    if (!display) display = screen.getPrimaryDisplay();
    return normalizeOverlayRects(wins.map((win) => win.getBounds()), display.bounds);
  });

  // 0.1.138 (OPT-138-15): name tags are drawn by the in-game overlay, not
  // by a separate full-screen window. The old dedicated tag window is
  // retired; this handler keeps only the contacts auto-open behavior.
  ipcMain.handle("hud:set-enabled", (_event, enabled, opts) => {
    if (enabled) {
      const openContacts = !(opts && opts.openContacts === false);
      if (settings.contactsAutoOpen && openContacts) createContactsWindow();
      return true;
    }
    return false;
  });

  ipcMain.handle("hud:state", () => gameHudStatePayload());

  // 0.1.137 (ticket 1008): per-resolution widget layout book. The in-game
  // HUD reads the layout for its current layoutKey and writes edits back
  // under that key only; a resolution it has never seen starts from the
  // default layout without touching any other key. The single fractional
  // settings.hudLayout remains the fallback for old installs.
  ipcMain.handle("hudLayout:get", () => {
    const book = normalizeHudLayoutByKey(settings.hudLayoutByKey);
    return { byKey: book, fallback: settings.hudLayout || null, key: currentHudLayoutKey(gameHudTracker ? gameHudTracker.getLast() : null) };
  });

  ipcMain.handle("hudLayout:set", (_event, spec) => {
    const src = spec && typeof spec === "object" ? spec : {};
    const key = normalizeHudLayoutKey(src.key);
    const layout = src.layout && typeof src.layout === "object" ? src.layout : null;
    if (!key || !layout || !Array.isArray(layout.items)) return false;
    const book = normalizeHudLayoutByKey({ ...(settings.hudLayoutByKey || {}), [key]: layout });
    settings.hudLayoutByKey = book;
    // review round 3, finding 1: a structural write (structural:true)
    // also updates the fallback hudLayout, so the fallback and every keyed
    // layout carry the same widget set and a newly seen monitor never reads
    // a stale fallback. Boxes stay per key; the fallback's boxes come from
    // the monitor the change happened on (layoutForCurrentKey re-boxes).
    if (src.structural) {
      settings.hudLayout = HudLayout.serializeLayout(HudLayout.normalizeLayout(layout));
      broadcastSettings();
    }
    saveSettings();
    // Let every open window see the new book (the overlay in the game window
    // and any control-panel window keeping settings in sync).
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("hudLayout:by-key", { byKey: book });
    }
    return true;
  });

  ipcMain.handle("hud:set-editor", (_event, enabled) => setOverlayConfigMode(Boolean(enabled)));

  // 0.1.138 (OPT-138-06): the shared overlay-settings model. get returns the
  // whole view; patch accepts { overlayConfig, hudEnabled?, hudFeedTtlMs? },
  // validates through the pure model and the existing validators, saves, and
  // returns the new view. overlayConfig changes are never copied into a raw
  // settings patch (settings-security refuses the raw key there).
  ipcMain.handle("overlayConfig:get", () => overlayConfigView());

  // 0.1.139 (REP-139-35 + REP-139-37, /, joined in ): community
  // reputation lookups for the renderer. ONE handler serves BOTH callers with
  // ONE registration (a second ipcMain.handle on the same channel throws at
  // startup): the reader name-tag pass sends { handles: ["Handle", ...] }
  // (REP-139-35) and the Contacts tiles / citizen brief send an array of
  // { type, id } targets (REP-139-37). One call per pass or per visible tile
  // page (the renderer batches targets); the client de-duplicates, caches and
  // is inert while the feature is off (its own isEnabled gate reads
  // settings.overlayConfig). Resolves to a plain object keyed by lowercase
  // target id so it crosses IPC unchanged; never throws (the client resolves
  // "unavailable" on every failure).
  ipcMain.handle("reputation:lookup", async (_event, payload) => {
    const src = payload && typeof payload === "object" ? payload : {};
    let rawTargets;
    if (Array.isArray(src.handles)) {
      // Reader shape: bare handle strings -> citizen targets.
      rawTargets = src.handles;
    } else if (Array.isArray(payload)) {
      // Contacts/brief shape: an array of { type, id } targets.
      rawTargets = payload;
    } else {
      rawTargets = [];
    }
    const targets = [];
    const seen = new Set();
    for (const raw of rawTargets.slice(0, reputationClient.BATCH_MAX)) {
      let target = raw;
      if (typeof raw === "string" || typeof raw === "number") {
        target = { type: "citizen", id: raw };
      }
      if (!target || typeof target !== "object") continue;
      const id = String(target.id == null ? "" : target.id).trim();
      if (!id) continue;
      const key = `${String(target.type || "citizen").toLowerCase()}\u0000${id.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push(target);
    }
    const out = {};
    if (!targets.length) return out;
    let entries = null;
    try {
      entries = await reputationClient.lookupPublic(targets);
    } catch {
      entries = null; // a lookup failure shows nothing new and keeps going
    }
    if (!entries) return out;
    for (const [key, entry] of entries) {
      // The client keys entries by "type\u0000id"; both callers read them by
      // the lower-cased target id they sent.
      const id = String((entry && entry.target && entry.target.id) || "").toLowerCase();
      if (id) out[id] = entry;
    }
    return out;
  });

  // 0.1.139 (REP-139-38, ): 'why this score?' breakdown for ONE target
  // (the player detail view only - never bulk). Gated on a NAVCOM-ID session:
  // a signed-out renderer asking for private/combined gets the public view
  // and never a signed route. The client is inert while the feature is off
  // and resolves null (or the not_found marker on 404) on every failure.
  ipcMain.handle("reputation:breakdown", async (_event, target, view) => {
    try {
      const signedIn = Boolean(settings.sessionToken);
      const requested = view === "private" || view === "combined" ? view : "public";
      return await reputationClient.lookupBreakdown(target, signedIn ? requested : "public");
    } catch {
      return null; // a failure shows nothing new and keeps going
    }
  });

  ipcMain.handle("overlayConfig:patch", (_event, patch) => {
    const src = patch && typeof patch === "object" ? patch : {};
    const next = { ...settings };
    if (Object.prototype.hasOwnProperty.call(src, "overlayConfig")) {
      const incoming = src.overlayConfig;
      if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
        return overlayConfigView();
      }
      next.overlayConfig = OverlayConfig.applyPatch(settings.overlayConfig, incoming);
    }
    if (Object.prototype.hasOwnProperty.call(src, "hudEnabled")) {
      next.hudEnabled = GameWindow.clampHudEnabled(src.hudEnabled);
    }
    if (Object.prototype.hasOwnProperty.call(src, "hudFeedTtlMs")) {
      next.hudFeedTtlMs = GameWindow.clampFeedTtl(src.hudFeedTtlMs);
    }
    const hudEnabledChanged = next.hudEnabled !== settings.hudEnabled;
    settings = next;
    saveSettings();
    if (hudEnabledChanged) applyGameHudEnabled();
    if (hudEnabledChanged || src.hudFeedTtlMs != null) broadcastSettings();
    broadcastOverlayConfig();
    return overlayConfigView();
  });

  // 0.1.137 (ticket 1005): control-panel interact toggle and Esc exit.
  // 0.1.138 (ticket 1073): the overlay's edit mode is "config mode".
  // 0.1.138 (ticket 1074): hud:interact and hud:set-editor stay as aliases;
  // hud:config-mode is the channel. All route through the single guarded
  // config-mode entry point, which returns the hud state payload.
  ipcMain.handle("hud:interact", (_event, enabled) => setOverlayConfigMode(Boolean(enabled)));
  ipcMain.handle("hud:config-mode", (_event, enabled) => setOverlayConfigMode(Boolean(enabled)));

  ipcMain.handle("hud:mock-game", (_event, rect) => {
    if (!settings.hudEnabled) return gameHudStatePayload();
    if (!gameHudTracker) startGameHudTracker();
    const mock = rect && typeof rect === "object"
      ? { hwnd: String(rect.hwnd || "mock"), x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: true }
      : null;
    gameHudTracker.setMock(mock);
    return gameHudStatePayload();
  });

  ipcMain.handle("search:open", () => {
    createSearchWindow();
    notifyUiWindows();
    return true;
  });

  ipcMain.handle("search:close", () => {
    if (hudDrawerName === "search") {
      closeHudDrawer();
      return true;
    }
    if (searchWindow && !searchWindow.isDestroyed()) searchWindow.close();
    searchWindow = null;
    rememberWin("search", null, false);
    notifyUiWindows();
    return true;
  });

  ipcMain.handle("contacts:open", () => {
    if (contactsWindow && !contactsWindow.isDestroyed()) {
      closeContactsWindow();
      return false;
    }
    createContactsWindow();
    return true;
  });

  ipcMain.handle("reports:open", (_event, opts) => {
    createReportWindow(opts || {});
    return true;
  });

  ipcMain.handle("battle:open", (_event, opts) => {
    const extra = opts && typeof opts === "object" ? opts : {};
    if (extra.view || extra.start || extra.add) {
      createBattleWindow(extra);
      return true;
    }
    if (hudDrawerName === "battle") {
      closeHudDrawer();
      return false;
    }
    createBattleWindow();
    return true;
  });
  ipcMain.handle("battle:close", () => {
    if (hudDrawerName === "battle") closeHudDrawer();
    return true;
  });

  ipcMain.handle("feed:open", () => {
    if (feedWindowOpen()) {
      closeFeedWindow();
      return false;
    }
    createFeedWindow();
    return true;
  });

  ipcMain.handle("feed:close", () => {
    closeFeedWindow();
    return false;
  });

  ipcMain.handle("feed:is-open", () => feedWindowOpen());

  ipcMain.handle("intel-stream:open", () => {
    createIntelStreamWindow();
    return true;
  });
  ipcMain.handle("intel-stream:close", () => {
    if (hudDrawerName === "streams") {
      closeHudDrawer();
      return true;
    }
    if (intelStreamWindow && !intelStreamWindow.isDestroyed()) intelStreamWindow.close();
    return true;
  });
  ipcMain.handle("data-flow:popout", () => {
    createDataFlowWindow();
    return true;
  });
  ipcMain.handle("data-flow:dock", () => {
    closeDataFlowWindow({ dock: true });
    return true;
  });
  ipcMain.handle("data-flow:is-popout", () => dataFlowPopoutOpen());
  ipcMain.handle("narrative:open", () => {
    createNarrativeWindow();
    return true;
  });
  ipcMain.handle("narrative:close", () => {
    if (hudDrawerName === "events") closeHudDrawer();
    return true;
  });
  ipcMain.handle("narrative:list", (_event, filter) => ({
    items: narrativeBuffer.list(filter),
    types: narrativeBuffer.types(),
  }));
  ipcMain.handle("org-avatar:get", async (_event, spec) => resolveOrgAvatar(spec));

  ipcMain.handle("about:open-notices", async () => {
    if (noticesWindow && !noticesWindow.isDestroyed()) {
      noticesWindow.focus();
      return true;
    }
    createNoticesWindow();
    return true;
  });

  ipcMain.handle("contacts:close", (event) => {
    const sender = event && event.sender;
    if (contactsWindow && !contactsWindow.isDestroyed() && sender === contactsWindow.webContents) {
      contactsWindow.close();
      return true;
    }
    hideToTray();
    return true;
  });

  ipcMain.handle("data:status", () => buildDataStatus());
  ipcMain.handle("data:find-gamelog", () => findGameLogCandidates());
  ipcMain.handle("data:retry-uploads", () => { lastUploadError = ""; intelUploader.flushPending(); return true; });
  ipcMain.handle("data:retry-sentry", () => { try { sentryLanes.reset && sentryLanes.reset(); } catch { /* ignore */ } return true; });
  ipcMain.handle("data:debug-info", () => {
    const st = buildDataStatus();
    return [
      `SENTRY Overlay ${OVERLAY_VERSION} (${osFamily(process.platform)})`,
      `Game.log: ${st.gamelog.state} - ${st.gamelog.reason}`,
      `Name reader: ${st.reader.state} - ${st.reader.reason}`,
      `Uploads: ${st.uploads.state} - ${st.uploads.reason} (queued ${st.uploads.queued})`,
      `SENTRY busy: ${Math.ceil(st.sentry.busyMs / 1000)} s`,
      `Signed in: ${st.me.signedIn ? "yes" : "no"} · server known: ${st.me.shard ? "yes" : "no"}`,
    ].join("\n");
  });
  ipcMain.handle("contacts:list", () => (contactBook ? contactBook.list(settings.contactsFalloffMs) : []));
  // 0.1.98 Area intel: local display only (never uploaded from here).
  ipcMain.handle("contacts:area", () => (contactBook && contactBook.areaIntel ? contactBook.areaIntel() : null));

  ipcMain.handle("contacts:seen", (_event, items) => {
    if (!contactBook) return [];
    // 0.1.118: items are handles or { handle, origin } (where the reader saw them).
    // : the reader may also carry the observed nameplate stance
    // (plateStance: hostile/ally/neutral). It is local-only: stamped on the
    // contact row for the roster, never forwarded with the intel events.
    const PLATE_STANCES = ["hostile", "ally", "neutral"];
    const seenItems = (Array.isArray(items) ? items : [])
      .map((it) => (it && typeof it === "object"
        ? {
          handle: String(it.handle || ""),
          origin: ContactOrigin.clean([it.origin])[0] || "hud",
          ...(PLATE_STANCES.includes(it.plateStance) ? { plateStance: it.plateStance } : {}),
        }
        : { handle: String(it || ""), origin: "hud" }))
      .filter((it) => it.handle);
    // : the stance bookkeeping runs on ALL valid items (even origins the
    // local valve keeps off the contact list): the lookup is local-only and
    // the reader reports the whole observed frame. Only non-empty stance
    // lists are recorded here: an empty list is the reader-stop clear and
    // arrives on the dedicated contacts:stances IPC, never on a pass.
    const stanceItems = seenItems.filter((it) => it.plateStance);
    if (stanceItems.length && typeof contactBook.recordStances === "function") {
      contactBook.recordStances(stanceItems);
    }
    contactBook.seen(seenItems.filter((it) => localValveOn(it.origin)));
    for (const it of seenItems) { DataStatus.noteInput(dataStatus, it.origin, 1); DataStatus.noteHub(dataStatus, "players", it.origin, 1); }
    const list = contactBook.list(settings.contactsFalloffMs);
    broadcastContacts();
    const shardId = intelStreamShard();
    forwardIntelEvents(
      seenItems.map((it) => ({
        type: "reader",
        handle: it.handle,
        shardId,
        ts: Date.now(),
        source: "reader",
        origins: [it.origin],
      })),
      "reader",
    );
    return list;
  });

  // : local-only plate-stance bookkeeping. The reader host records the
  // observed stance per confirmed handle ({handle, plateStance}) or clears
  // the lookup with an empty list when the reader stops. Nothing here is
  // forwarded with shared intel and nothing is persisted.
  ipcMain.handle("contacts:stances", (_event, items) => {
    if (!contactBook) return false;
    const stances = (Array.isArray(items) ? items : [])
      .map((it) => (it && typeof it === "object"
        ? { handle: String(it.handle || ""), plateStance: it.plateStance }
        : { handle: "", plateStance: null }))
      .filter((it) => it.handle);
    try { return Boolean(contactBook.recordStances(stances)); } catch { return false; }
  });

  ipcMain.handle("contacts:clear", () => {
    if (contactBook) contactBook.clear();
    partyDiff.reset();
    settings.eventLogColumnFilters = SettingsDefaults.clearObservedFilters(settings.eventLogColumnFilters);
 try { saveSettings(); } catch { /* ignore */ }
 try { broadcastSettings(); } catch { /* ignore */ }
    broadcastContacts();
    return [];
  });

  ipcMain.handle("contacts:clear-party", () => {
    if (contactBook && contactBook.clearParty) contactBook.clearParty();
    partyDiff.reset();
    settings.eventLogColumnFilters = SettingsDefaults.clearObservedFilters(settings.eventLogColumnFilters);
 try { saveSettings(); } catch { /* ignore */ }
 try { broadcastSettings(); } catch { /* ignore */ }
    broadcastContacts();
    return contactBook ? contactBook.list(settings.contactsFalloffMs) : [];
  });

  ipcMain.handle("contacts:ignore", (_event, row) => {
    if (contactBook) contactBook.ignoreKey(row || {});
    broadcastContacts();
    return contactBook ? contactBook.list(settings.contactsFalloffMs) : [];
  });

  ipcMain.handle("contacts:false-positive", (_event, row) => {
    const body = row && typeof row === "object" ? row : {};
    if (!contactBook) return { ok: false };
    const meta = {
      overlay_version: OVERLAY_VERSION,
      parsepack_hash: parsepackClient ? parsepackClient.currentHashId() : "",
      shard: contactBook.observer ? contactBook.observer().shardId : "",
      falloffMs: settings.contactsFalloffMs,
      now: Date.now(),
    };
    const payload = contactBook.evidenceFor(body, meta);
    contactBook.dismissKey(body);
    broadcastContacts();
    return payload;
  });

  // 0.1.126 quick bar: forward a one-shot action (refresh, pin, collapse all,
  // battle clear...) from the Contacts window to the open drawer. Names only.
  ipcMain.handle("quickbar:action", (_event, payload) => {
    const body = payload && typeof payload === "object" ? payload : {};
    const name = String(body.name || "").slice(0, 40);
    if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name)) return false;
    const msg = { name, value: typeof body.value === "string" ? body.value.slice(0, 200) : undefined };
    try {
      if (hudDrawerView && hudDrawerView.webContents && !hudDrawerView.webContents.isDestroyed()) {
        hudDrawerView.webContents.send("quickbar:action", msg);
        return true;
      }
 } catch { /* ignore */ }
    return false;
  });

  ipcMain.handle("contacts:pin", (_event, row) => {
    const pinned = contactBook ? contactBook.togglePin(row || {}) : false;
    broadcastContacts();
    return { pinned };
  });

  // Ephemeral projection from the control panel to the game window only.
  // Neither the stored contact book nor the network receives this snapshot.
  ipcMain.on("contacts:projection", (event, rows) => {
    if (!controlWindow || controlWindow.isDestroyed() || event.sender !== controlWindow.webContents) return;
    if (!gameHudWindow || gameHudWindow.isDestroyed() || !Array.isArray(rows)) return;
    gameHudWindow.webContents.send("contacts:projection", settings.sessionToken ? rows : []);
  });
  ipcMain.handle("contacts:associate", (_event, payload) => {
    const body = payload && typeof payload === "object" ? payload : {};
    const ok = contactBook && contactBook.associate
      ? contactBook.associate(body.handle, body.entityId, false, body)
      : false;
    if (ok) {
      if (body.color && contactBook.setPairColor) {
        contactBook.setPairColor(body.entityId || body.shipId, body.color);
      }
      const shipId = body.entityId || body.shipId || "";
      const rows = contactBook.list(0);
      const player = (rows || []).find((r) => String(r.handle || "").toLowerCase() === String(body.handle || "").toLowerCase());
      const ship = (rows || []).find((r) => String(r.entityId || "") === String(shipId));
      emitManualIntel("associate", {
        ...body,
        entityId: shipId,
        location: body.location || (player && player.location) || (ship && ship.location) || "",
        display_name: body.display_name || (player && player.display_name) || "",
        avatar_url: body.avatar_url || (player && player.avatar_url) || "",
        main_org: body.main_org || (player && player.main_org) || "",
      });
    }
    broadcastContacts();
    return { ok, list: contactBook ? contactBook.list(settings.contactsFalloffMs) : [] };
  });

  ipcMain.handle("contacts:assoc-color", (_event, payload) => {
    const body = payload && typeof payload === "object" ? payload : {};
    const entityId = body.entityId || body.shipId || "";
    const ok = Boolean(contactBook && contactBook.setPairColor && contactBook.setPairColor(entityId, body.color, false, body.handle));
    if (ok) {
      const handles = contactBook.associatedHandles ? contactBook.associatedHandles(entityId) : [];
      if (handles.length) {
        for (const handle of handles) {
          emitManualIntel("associate", { handle, entityId, color: body.color });
        }
      } else {
        emitManualIntel("associate", { handle: body.handle || "", entityId, color: body.color });
      }
    }
    broadcastContacts();
    return { ok, list: contactBook ? contactBook.list(settings.contactsFalloffMs) : [] };
  });

  ipcMain.handle("contacts:unmap", (_event, payload) => {
    const body = payload && typeof payload === "object" ? payload : {};
    let ok = false;
    if (contactBook) {
      if (body.all && body.handle && contactBook.unmapAllForHandle) {
        ok = contactBook.unmapAllForHandle(body.handle);
        if (ok) emitManualIntel("unmap", { handle: body.handle, action: "all", all: true });
      } else if (body.all && (body.entityId || body.shipId)) {
        ok = contactBook.unmapAllOnShip(body.entityId || body.shipId);
        if (ok) emitManualIntel("unmap", { entityId: body.entityId || body.shipId, action: "all", all: true });
      } else if (body.handle && (body.entityId || body.shipId) && contactBook.unmapHandleFromShip) {
        ok = contactBook.unmapHandleFromShip(body.handle, body.entityId || body.shipId);
        if (ok) emitManualIntel("unmap", { handle: body.handle, entityId: body.entityId || body.shipId });
      } else if (body.handle) {
        ok = contactBook.unmapHandle(body.handle);
        if (ok) emitManualIntel("unmap", { handle: body.handle, entityId: body.entityId || body.shipId });
      }
    }
    broadcastContacts();
    return { ok, list: contactBook ? contactBook.list(settings.contactsFalloffMs) : [] };
  });

  ipcMain.handle("contacts:toggle-party-ship", (_event, payload) => {
    const body = payload && typeof payload === "object" ? payload : {};
    const on = contactBook && contactBook.togglePartyShip
      ? contactBook.togglePartyShip(body.entityId || body.shipId)
      : false;
    emitManualIntel("party-ship", { entityId: body.entityId || body.shipId, action: on ? "on" : "off" });
    broadcastContacts();
    return { on, list: contactBook ? contactBook.list(settings.contactsFalloffMs) : [] };
  });

  ipcMain.handle("contacts:toggle-hostile", (_event, payload) => {
    const body = payload && typeof payload === "object" ? payload : {};
    const result = contactBook && contactBook.toggleHostile
      ? contactBook.toggleHostile({ handle: body.handle, entityId: body.entityId || body.shipId })
      : { on: false, handles: [], ships: [] };
    emitManualIntel("hostile", {
      handle: body.handle || "",
      entityId: body.entityId || body.shipId || "",
      action: result.on ? "on" : "off",
      associated_handles: result.handles || [],
      associated_ships: result.ships || [],
    });
    broadcastContacts();
    return { on: Boolean(result.on), list: contactBook ? contactBook.list(settings.contactsFalloffMs) : [] };
  });

  ipcMain.handle("contacts:debug-note", (_event, payload) => {
    const body = payload && typeof payload === "object" ? payload : {};
    const needles = [body.handle, body.entityId, body.shipClass, body.display_name]
      .map((n) => String(n || "").trim())
      .filter(Boolean);
    const snap = gameLogTailer.snapshot(settings.gameLogPath);
    const logLines = overlayLogs.matchingLogLines(snap && snap.ok ? snap.text : "", needles);
    // 0.1.140 (READER-1, ticket 1422): reader debug capture is removed; the
    // contact debug note keeps the Game.log lines only and carries no shots.
    return overlayLogs.queueContactDebug({
      kind: body.kind,
      handle: body.handle,
      entityId: body.entityId,
      feedback: body.feedback,
      log_lines: logLines,
      screenshots: [],
    });
  });

  ipcMain.handle("gamelog:pick", async () => {
    const parent = settingsWindow && !settingsWindow.isDestroyed()
      ? settingsWindow
      : controlWindow;
    const result = await dialog.showOpenDialog(parent || undefined, {
      title: "Star Citizen Game.log",
      properties: ["openFile"],
      filters: [{ name: "Game.log", extensions: ["log", "txt"] }],
    });
    if (result.canceled || !result.filePaths || !result.filePaths[0]) return "";
    settings.gameLogPath = result.filePaths[0];
    if (!settings.gameTelemetryInstallPath) refreshGameTelemetryPath();
    saveSettings();
    if (settings.gameLogEnabled) applyGameLogTail();
    broadcastSettings();
    return settings.gameLogPath;
  });

  ipcMain.handle("gamelog:begin-upload-preview", (event) => {
    const refused = refuseGameLogUploadUnlessSettings(event);
    if (refused) return refused;
    return overlayLogs.beginGameLogUploadPreview();
  });

  ipcMain.handle("gamelog:upload", async (event, payload) => {
    const refused = refuseGameLogUploadUnlessSettings(event);
    if (refused) return refused;
    if (!settings.sessionToken) {
      return { error: "Sign in with NAVCOM-ID to upload Game.log for analysis." };
    }
    let snap = gameLogTailer.snapshot(settings.gameLogPath);
    if (!snap || !snap.ok) {
      const picked = await dialog.showOpenDialog(
        (settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : controlWindow) || undefined,
        {
          title: "Star Citizen Game.log",
          properties: ["openFile"],
          filters: [{ name: "Game.log", extensions: ["log", "txt"] }],
        },
      );
      if (picked.canceled || !picked.filePaths || !picked.filePaths[0]) {
        return { error: (snap && snap.error) || "Game.log not found. Browse to LIVE\\Game.log first." };
      }
      settings.gameLogPath = picked.filePaths[0];
      if (!settings.gameTelemetryInstallPath) refreshGameTelemetryPath();
      saveSettings();
      broadcastSettings();
      snap = gameLogTailer.snapshot(settings.gameLogPath);
    }
    if (!snap || !snap.ok) {
      return { error: (snap && snap.error) || "Game.log not found. Browse to LIVE\\Game.log first." };
    }
    const origin = String(settings.apiBase || DEFAULT_SETTINGS.apiBase || "").replace(/\/+$/, "");
    const url = `${origin}/api/v1/overlay/gamelog`;
    let dropPatterns = null;
    try {
      const listRes = await fetch(`${origin}/api/v1/overlay/gamelog/drop-patterns`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          ...(settings.sessionToken ? { Authorization: `Bearer ${settings.sessionToken}` } : {}),
        },
      });
      if (listRes.ok) {
        const list = await listRes.json().catch(() => ({}));
        if (list && Array.isArray(list.patterns)) dropPatterns = list.patterns;
      }
    } catch {
      /* baked DEFAULT_DROP_CONTAINS */
    }
    syncRedactProtectedNames();
    const filtered = redactSecrets(dropKnownUseless(snap.text, dropPatterns));
    const resolved = overlayLogs.resolveGameLogUpload({
      token: payload && payload.token,
      removedIds: payload && payload.removedIds,
    });
    if (!resolved || resolved.error) {
      return { error: (resolved && resolved.error) || "Review screenshot crops again before sending.", repreview: true, reason: resolved && resolved.reason };
    }
    const contactDebug = (resolved.packages || []).map((row) => redactContactDebugPackage(row));
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(settings.sessionToken ? { Authorization: `Bearer ${settings.sessionToken}` } : {}),
        },
        body: JSON.stringify({
          overlay_version: require("../../package.json").version,
          filename: path.basename(snap.path || "Game.log"),
          text: filtered,
          distilled: distillLines(filtered),
          contact_debug: contactDebug,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = data.detail || data.error || res.statusText || "upload failed";
        overlayLogs.push("warn", "gamelog", `upload ${res.status}: ${detail}`);
        overlayTelemetry.record("upload.gamelog", {
          level: "warn",
          fields: { result: "error", http_status: Number(res.status) || 0, bytes: filtered.length, count: 1 },
        });
        return { error: `SENTRY ${res.status}: ${detail}` };
      }
      overlayLogs.consumeGameLogUploadSnapshot(resolved.snapshotIds);
      overlayLogs.push("info", "gamelog", `uploaded Game.log id ${data.id || "?"}`);
      overlayTelemetry.record("upload.gamelog", {
        fields: { result: "ok", http_status: Number(res.status) || 0, bytes: filtered.length, count: 1 },
      });
      return data;
    } catch (err) {
      overlayLogs.push("warn", "gamelog", err && err.message ? err.message : "upload failed");
      return { error: err && err.message ? err.message : "upload failed" };
    }
  });

  ipcMain.handle("contacts:open-brief", (_event, payload) => {
    const spec = payload && typeof payload === "object" ? payload : { handle: payload };
    const id = String(spec.handle || spec.id || "").trim();
    if (!id) return false;
    const type = spec.type === "organization" ? "organization" : "citizen";
    openHudDrawer("search", "index.html", null, {
      keep: true,
      brief: id,
      query: { briefType: type },
    });
    return Boolean(hudDrawerView);
  });

  // 0.1.138 (OPT-138-15): the reader's tag payload goes to the in-game
  // overlay window (the one attached to the game, always on top,
  // click-through), which draws the tags itself.
  // 0.1.140 (SEC-S3, t1396): only the reader host window may push tag
  // payloads. Any other renderer that has the preload bridge used to be
  // able to feed the in-game overlay; foreign senders now get false back
  // and nothing is forwarded. The sender must be the reader host's
  // webContents, and when Electron reports the sender frame it must be
  // that window's top frame (no iframe spoofing).
  function isHudUpdateSenderAllowed(event) {
    if (!event || !event.sender || !readerHostWindow || readerHostWindow.isDestroyed()) return false;
    if (event.sender !== readerHostWindow.webContents) return false;
    if (event.senderFrame && readerHostWindow.webContents.mainFrame
      && event.senderFrame !== readerHostWindow.webContents.mainFrame) return false;
    return true;
  }
  ipcMain.handle("hud:update", (event, payload) => {
    if (!isHudUpdateSenderAllowed(event)) return false;
    if (!gameHudWindow || gameHudWindow.isDestroyed()) return false;
    const tags = payload && Array.isArray(payload.tags) ? payload.tags : [];
    if (tags.length > 0 && !settings.sessionToken) return false;
    gameHudWindow.webContents.send("hud:tags", payload || { tags: [] });
    return true;
  });

  // (The reader reputation:lookup handler is registered once near the top of
  // this function, above: it accepts BOTH the { handles: [...] } reader shape
  // and the array-of-{ type, id } Contacts/brief shape. joined the two
  // registrations into the single handler there.)

  ipcMain.handle("navcom:status", () => ({
    available: true,
    signedIn: Boolean(settings.sessionToken),
    reason: settings.sessionToken
      ? "Signed in with NAVCOM-ID."
      : "Sign in with NAVCOM-ID to show private notes and reputation.",
  }));

  // 0.1.100: one sign-in method at a time. The browser path
  // (loopback + handoff poller + system browser) and the code path (device
  // poller) never run together; switching stops the other. A device code is
  // prefetched in the background when the window opens and refreshed before
  // it expires, so "Sign in with a code" shows one instantly.
  const DEVICE_PREFETCH_MAX_AGE_MS = 60 * 1000;
  const loginWithBrowserHandoff = (apiBase) => new Promise((resolve) => {
    let settled = false;
    let picking = false;
    let win = null;
    let mode = "browser";
    // Browser path state.
    let browserGen = 0;
    let serverClose = () => {};
    let poller = null;
    let loginUrl = "";
    // Code path state.
    let devicePoller = null;
    let deviceStarting = false;
    let prefetched = null; // { started, at }
    let prefetching = null;
    let refreshTimer = null;

    const send = (channel, payload) => {
      try {
        if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
 } catch { /* ignore */ }
    };
    const showDevice = (payload) => send("linux-login:device", payload);
    const showStatus = (error) => send("linux-login:status", { error: error || "" });

    const stopBrowserPath = () => {
      browserGen += 1;
      try { if (poller) poller.stop("cancel"); } catch { /* ignore */ }
      poller = null;
      try { serverClose(); } catch { /* ignore */ }
      serverClose = () => {};
      loginUrl = "";
    };
    const stopDevicePath = () => {
      try { if (devicePoller) devicePoller.stop(); } catch { /* ignore */ }
      devicePoller = null;
    };
    const clearRefresh = () => {
      if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
    };

    const prefetchCode = () => {
      if (settled) return Promise.resolve(null);
      if (prefetching) return prefetching;
      prefetching = (async () => {
        const started = await DeviceLogin.startDeviceLoginWithRetry(apiBase, fetch, {
          stopped: () => settled,
        });
        prefetching = null;
        if (settled) return null;
        if (!started || started.error) return started || { error: "unavailable" };
        prefetched = { started, at: Date.now() };
        clearRefresh();
        // Refresh before it goes stale (only while nobody is using it).
        const lifeMs = Math.min(DEVICE_PREFETCH_MAX_AGE_MS, Math.max(10000, (started.expiresIn - 30) * 1000));
        refreshTimer = setTimeout(() => {
          refreshTimer = null;
          if (settled || mode === "code") return;
          prefetched = null;
          prefetchCode().catch(() => {});
        }, lifeMs);
        return started;
      })().catch(() => { prefetching = null; return { error: "unavailable" }; });
      return prefetching;
    };

    const freshPrefetched = () => {
      if (!prefetched) return null;
      const age = Date.now() - prefetched.at;
      if (age > DEVICE_PREFETCH_MAX_AGE_MS || age > (prefetched.started.expiresIn - 30) * 1000) {
        prefetched = null;
        return null;
      }
      const s = prefetched.started;
      prefetched = null; // one use only
      return s;
    };

    const runDevice = async (started) => {
      showDevice({
        url: started.verificationDisplay,
        code: started.userCode,
        status: DeviceLogin.deviceStatusText("pending"),
      });
      const mine = DeviceLogin.createDevicePoller({
        apiBase,
        poll: started.poll,
        interval: started.interval,
        expiresIn: started.expiresIn,
        fetchImpl: fetch,
      });
      devicePoller = mine;
      const result = await mine.start();
      if (settled || devicePoller !== mine) return;
      if (result.state === "ok") {
        overlayLogs.push("info", "navcom", "device-code sign-in approved");
        showDevice({ url: started.verificationDisplay, code: started.userCode, status: DeviceLogin.deviceStatusText("ok") });
        completePickup(result.pickup);
        return;
      }
      if (result.state === "cancelled") return;
      overlayLogs.push("info", "navcom", `device-code sign-in ended: ${result.state}`);
      // Only a real decline / expiry is shown as final.
      showDevice({ status: DeviceLogin.deviceStatusText(result.state), again: true });
    };

    const startDevice = async () => {
      if (settled || deviceStarting) return;
      mode = "code";
      clearRefresh();
      stopBrowserPath(); // choosing code cancels the browser loopback flow
      stopDevicePath();
      showStatus("");
      deviceStarting = true;
      overlayLogs.push("info", "navcom", "device-code sign-in requested");
      let started = freshPrefetched();
      if (!started) {
        showDevice({ status: DeviceLogin.deviceStatusText("starting") });
        started = await prefetchCode();
        if (started && !started.error) started = freshPrefetched() || started;
      }
      deviceStarting = false;
      if (settled || mode !== "code") return;
      if (!started || started.error) {
        const why = (started && started.error) || "failed";
        if (why === "cancelled") return;
        overlayLogs.push("warn", "navcom", `device-code start failed: ${why}`);
        showDevice({ status: DeviceLogin.deviceStatusText(why), again: true });
        return;
      }
      await runDevice(started);
    };

    const openBrowser = () => {
      if (!loginUrl) return;
      overlayLogs.push("info", "navcom", "opening NAVCOM-ID sign-in in system browser (handoff)");
      try {
        shell.openExternal(loginUrl);
      } catch {
        overlayLogs.push("warn", "navcom", "system browser open failed");
      }
    };

    const startBrowserPath = () => {
      if (settled) return;
      mode = "browser";
      stopDevicePath(); // choosing browser stops the code poller
      stopBrowserPath();
      const gen = browserGen;
      const pair = LinuxAuthHandoff.createHandoffPair();
      LinuxAuthHandoff.startLoopbackServer({
        handoff: pair.handoff,
        onMatch: (code) => {
          if (gen !== browserGen) return;
          overlayLogs.push("info", "navcom", "loopback /done received");
          if (poller) {
            if (code) poller.setCode(code);
            poller.triggerImmediate();
          }
        },
      }).then((loopback) => {
        if (settled || gen !== browserGen) {
          loopback.close();
          return;
        }
        serverClose = loopback.close;
        loginUrl = LinuxAuthHandoff.overlayHandoffLoginUrl(apiBase, pair.handoff, pair.hc, loopback.port);
        const mine = LinuxAuthHandoff.createHandoffPoller({
          apiBase,
          handoff: pair.handoff,
          secret: pair.secret,
          fetchImpl: fetch,
        });
        poller = mine;
        mine.start().then((result) => {
          if (settled || gen !== browserGen) return;
          if (result.status === "ok") {
            completePickup(result.pickup);
            return;
          }
          if (result.status === "error") {
            showStatus("Browser sign-in failed. Open the browser again or sign in with a code.");
            return;
          }
          if (result.status === "timeout") {
            overlayLogs.push("info", "navcom", "browser sign-in timed out");
            finish({ ok: false, timeout: true });
          }
        }).catch(() => {
          if (!settled && gen === browserGen) showStatus("Browser sign-in failed. Open the browser again or sign in with a code.");
        });
        openBrowser(); // the browser opens only on the browser path
      }).catch(() => {
        if (gen === browserGen) showStatus("Couldn't start browser sign-in. Sign in with a code instead.");
      });
    };

    const ipcCancel = (event) => {
      if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
      overlayLogs.push("info", "navcom", "browser sign-in cancelled");
      finish({ ok: false, cancelled: true });
    };
    const ipcOpen = (event) => {
      if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
      showStatus("");
      startBrowserPath();
    };
    const ipcDevice = (event) => {
      if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
      startDevice().catch(() => {
        deviceStarting = false;
        showDevice({ status: DeviceLogin.deviceStatusText("failed"), again: true });
      });
    };
    const cleanup = () => {
      clearRefresh();
      stopBrowserPath();
      stopDevicePath();
      try { ipcMain.removeListener("linux-login:device", ipcDevice); } catch { /* ignore */ }
      try { ipcMain.removeListener("linux-login:cancel", ipcCancel); } catch { /* ignore */ }
      try { ipcMain.removeListener("linux-login:open-again", ipcOpen); } catch { /* ignore */ }
      if (win && !win.isDestroyed()) {
        try { win.close(); } catch { /* ignore */ }
      }
    };
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      if (activeNavcomLogin && activeNavcomLogin.win === win) activeNavcomLogin = null;
      cleanup();
      resolve(payload);
    };
    const completePickup = async (pickup) => {
      if (!pickup || picking || settled) return;
      picking = true;
      const outcome = await redeemNavcomPickup(pickup, "signed in with NAVCOM-ID");
      picking = false;
      if (settled) return;
      if (outcome && outcome.ok) {
        finish(outcome);
        return;
      }
      // Real failure: keep the window open with the error instead of closing.
      showStatus("Sign-in couldn't be completed. Try again or sign in with a code.");
    };

    win = new BrowserWindow(NavcomLogin.loginWindowOptions({
      width: 520,
      height: 520,
      preload: path.join(__dirname, "linux-login-preload.js"),
    }));
    win.once("ready-to-show", () => {
      if (!win.isDestroyed()) win.show();
    });
    setTimeout(() => {
      if (win && !win.isDestroyed() && !win.isVisible()) win.show();
    }, 2500);
    ipcMain.on("linux-login:cancel", ipcCancel);
    ipcMain.on("linux-login:open-again", ipcOpen);
    ipcMain.on("linux-login:device", ipcDevice);
    win.on("closed", () => {
      win = null;
      if (!settled) finish({ ok: Boolean(settings.sessionToken) });
    });
    activeNavcomLogin = {
      win,
      cancel: () => finish({ ok: false, cancelled: true, signedOut: true }),
      handleUrl: (url) => {
        const pickup = NavcomLogin.pickupFromAnyUrl(url);
        if (pickup) completePickup(pickup);
      },
    };
    try {
      win.loadURL(NavcomLogin.continueInBrowserDataUrl());
    } catch {
      try {
        win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(NavcomLogin.continueInBrowserHtml())}`);
 } catch { /* ignore */ }
    }
    prefetchCode().catch(() => {}); // background, while the browser path is the default
    startBrowserPath();
  });

  ipcMain.handle("navcom:login", async () => {
    const apiBase = settings.apiBase.replace(/\/+$/, "");
    if (NavcomLogin.prefersBrowserHandoff(process.platform)) {
      const result = await loginWithBrowserHandoff(apiBase);
      broadcastSettings();
      return { ...result, signedIn: Boolean(settings.sessionToken) };
    }
    const loginUrl = NavcomLogin.overlayLoginUrl(apiBase);
    const result = await new Promise((resolve) => {
      const partition = NavcomLogin.loginPartition();
      const loginSession = session.fromPartition(partition, { cache: false });
      const loginParent = controlWindow && !controlWindow.isDestroyed()
        ? controlWindow
        : undefined;
      const win = new BrowserWindow(NavcomLogin.loginWindowOptions({
        parent: loginParent,
        preload: path.join(__dirname, "navcom-login-preload.js"),
        partition,
      }));
      // Wayland: show only after the renderer paints. Parenting is omitted on
      // Linux inside loginWindowOptions (blank popup + crash if parented).
      win.once("ready-to-show", () => {
        if (!win.isDestroyed()) win.show();
      });
      // Wayland paint backup: if ready-to-show never fires, still reveal the popup.
      setTimeout(() => {
        if (!win.isDestroyed() && !win.isVisible()) win.show();
      }, 2500);
      let settled = false;
      let picking = false;
      let bouncing = false;
      let detachWatch = () => {};
      let detachDiscordFallback = () => {};
      let detachProtocol = () => {};
      let lastProtocolLogAt = 0;
      let notedDiscord = false;
      let lastDiscordAuthorizeUrl = "";
      let lastNavcomDiscordStartUrl = "";
      let detachRpc = () => {};
      const loginCleanup = { blankTimer: null };
      const finish = (payload) => {
        if (settled) return;
        settled = true;
        if (activeNavcomLogin && activeNavcomLogin.win === win) activeNavcomLogin = null;
        try { if (loginCleanup.blankTimer) clearInterval(loginCleanup.blankTimer); } catch { /* ignore */ }
        try { detachWatch(); } catch { /* ignore */ }
        try { detachDiscordFallback(); } catch { /* ignore */ }
        try { detachProtocol(); } catch { /* ignore */ }
        try { detachRpc(); } catch { /* ignore */ }
        if (!win.isDestroyed()) win.close();
        resolve(payload);
      };
      const logNavcom = (message) => {
        overlayLogs.push("info", "navcom", message);
      };
      const logProtocolOnce = (message) => {
        const now = Date.now();
        if (now - lastProtocolLogAt < 1500) return;
        lastProtocolLogAt = now;
        logNavcom(message);
      };
      const currentLoginUrl = () => {
        try { return win.isDestroyed() ? "" : win.webContents.getURL(); } catch { return ""; }
      };
      const rememberAuthorize = (url) => {
        lastDiscordAuthorizeUrl = NavcomLogin.rememberDiscordAuthorizeUrl(url, lastDiscordAuthorizeUrl);
        return lastDiscordAuthorizeUrl;
      };
      const tryInjectDiscordFallback = () => {
        if (win.isDestroyed()) return;
        let pageUrl = "";
        try { pageUrl = win.webContents.getURL(); } catch { return; }
        if (!NavcomLogin.shouldInjectDiscordBrowserFallback(pageUrl)) return;
        win.webContents.executeJavaScript(NavcomLogin.discordBrowserForceScript(), true)
          .then((result) => {
            if (result && result !== "ready") logNavcom("forced Discord in-browser OAuth without waiting for Continue in browser");
            if (win.isDestroyed()) return "";
            return win.webContents.executeJavaScript(NavcomLogin.discordBrowserFallbackScript(), true);
          })
          .then((result) => {
            if (result && result !== "forced" && result !== "ready") {
              logNavcom("used Discord continue-in-browser path");
            }
          })
          .catch(() => {});
      };
      const noteDiscordInWindow = (url) => {
        if (!NavcomLogin.isDiscordWebUrl(url)) return;
        if (!notedDiscord) {
          notedDiscord = true;
          logNavcom("Discord sign-in is in the Overlay window (web Discord)");
        }
        tryInjectDiscordFallback();
      };
      const completePickup = async (pickup) => {
        if (!pickup || picking || settled) return;
        picking = true;
        const outcome = await redeemNavcomPickup(pickup, "signed in with NAVCOM-ID");
        finish(outcome);
      };
      const handleLoginUrl = (url) => {
        if (settled || picking || !url) return;
        const pickup = NavcomLogin.pickupFromAnyUrl(url);
        if (pickup) {
          completePickup(pickup);
          return;
        }
        if (NavcomLogin.isOverlayDoneUrl(url)) {
          finish({ ok: false, error: "missing pickup" });
        }
      };
      const bounceToOverlayLogin = (url, event) => {
        const bounce = NavcomLogin.loginWindowTarget(url, loginUrl);
        if (!bounce || bounce === url || bouncing || settled || picking) return false;
        bouncing = true;
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        overlayLogs.push("info", "navcom", "login window left Overlay OAuth; restarting pickup flow");
        if (!win.isDestroyed()) win.loadURL(bounce);
        setTimeout(() => { bouncing = false; }, 400);
        return true;
      };
      const applyProtocolDecision = (decision, event, isMainFrame) => {
        if (!decision) return false;
        if (decision.action === "pickup") {
          if (event && typeof event.preventDefault === "function") event.preventDefault();
          completePickup(decision.pickup);
          return true;
        }
        if (decision.action === "rewrite") {
          if (event && typeof event.preventDefault === "function") event.preventDefault();
          logProtocolOnce("blocked Discord app protocol; continuing Discord sign-in in Overlay");
          if (isMainFrame !== false && !win.isDestroyed()) win.loadURL(decision.url);
          tryInjectDiscordFallback();
          return true;
        }
        if (decision.action === "deny-protocol") {
          if (event && typeof event.preventDefault === "function") event.preventDefault();
          logProtocolOnce("blocked Discord app protocol; keeping OAuth in Overlay");
          tryInjectDiscordFallback();
          return true;
        }
        return false;
      };
      const handleProtocolNav = (event, url, extra) => {
        if (settled || picking) return false;
        const target = NavcomLogin.navigationTarget(event, url, extra);
        const decision = NavcomLogin.loginNavigationDecision(
          target.url, loginUrl, currentLoginUrl(), lastDiscordAuthorizeUrl, { platform: process.platform }
        );
        rememberAuthorize(target.url);
        if (decision.action === "rewrite" || decision.action === "external") rememberAuthorize(decision.url);
        return applyProtocolDecision(decision, event, target.isMainFrame);
      };
      const watch = (url) => {
        if (settled || picking || !url) return;
        if (NavcomLogin.isNavcomDiscordStartUrl(url)) {
          lastNavcomDiscordStartUrl = url;
          logNavcom("NAVCOM Discord start — forcing same-window https Discord authorize");
        }
        rememberAuthorize(url);
        const canonical = NavcomLogin.canonicalDiscordAuthorizeUrl(url);
        if (canonical) {
          rememberAuthorize(canonical);
          // maintainer: blank as soon as Discord click — keep popup visible while Discord paints.
          try { if (!win.isDestroyed() && !win.isVisible()) win.show(); } catch { /* ignore */ }
        }
        handleLoginUrl(url);
        noteDiscordInWindow(url);
        bounceToOverlayLogin(url);
      };
      activeNavcomLogin = { win, handleUrl: handleLoginUrl };
      try {
        win.webContents.setUserAgent(NavcomLogin.overlayLoginUserAgent(win.webContents.getUserAgent()));
 } catch { /* ignore */ }
      detachRpc = NavcomLogin.installDiscordWebHandoffBlocks(loginSession, () => {
        logProtocolOnce("blocked Discord desktop RPC handoff; keeping OAuth in Overlay");
        tryInjectDiscordFallback();
      });
      detachProtocol = installLoginSessionProtocolHandlers(loginSession, (appUrl, httpsUrl) => {
        // Discord probes discord: from hidden iframes (CSP frame-src). Never
        // loadURL the main frame on those probes — that reloaded Discord mid-boot
        // and left a blank window titled "Discord" ( on 0.1.89).
        const mapped = httpsUrl
          || NavcomLogin.discordHttpsFromAppUrl(appUrl)
          || lastDiscordAuthorizeUrl
          || "";
        if (mapped) rememberAuthorize(mapped);
        let current = "";
        try { current = win.isDestroyed() ? "" : win.webContents.getURL(); } catch { current = ""; }
        const shouldLoad = NavcomLogin.shouldLoadDiscordHttpsFromProtocolNotify(current, mapped);
        logProtocolOnce(shouldLoad
          ? "blocked Discord app protocol; continuing Discord sign-in in Overlay"
          : "ignored Discord app-protocol iframe probe; keeping Discord https in Overlay");
        if (shouldLoad && mapped && !win.isDestroyed()) {
          try {
            if (!NavcomLogin.sameHttpUrl(current, mapped)) win.loadURL(mapped);
          } catch {
            try { win.loadURL(mapped); } catch { /* ignore */ }
          }
        }
        tryInjectDiscordFallback();
      });
      detachWatch = NavcomLogin.attachNavigationWatch(win.webContents, watch);
      detachDiscordFallback = NavcomLogin.attachDiscordBrowserFallback(win.webContents, {
        execute: (code) => win.isDestroyed()
          ? Promise.resolve("")
          : win.webContents.executeJavaScript(code, true),
        onClicked: (how) => {
          if (how === "forced") logNavcom("forced Discord in-browser OAuth without waiting for Continue in browser");
          else logNavcom(`used Discord continue-in-browser path (${how || "click"})`);
        },
      });
      win.webContents.on("will-navigate", (event, url) => {
        const href = url || (event && event.url) || "";
        if (NavcomLogin.isNavcomDiscordStartUrl(href)) {
          lastNavcomDiscordStartUrl = href;
          logNavcom("will-navigate NAVCOM Discord start (same window)");
        }
        const canonical = NavcomLogin.canonicalDiscordAuthorizeUrl(href);
        if (canonical && !NavcomLogin.sameHttpUrl(href, canonical)) {
          if (event && typeof event.preventDefault === "function") event.preventDefault();
          rememberAuthorize(canonical);
          logProtocolOnce("forcing canonical https Discord authorize in Overlay login window");
          if (!win.isDestroyed()) {
            try { win.show(); } catch { /* ignore */ }
            win.loadURL(canonical);
          }
          tryInjectDiscordFallback();
          return;
        }
        handleProtocolNav(event, url, true);
        if (!event || !event.defaultPrevented) {
          bounceToOverlayLogin(href, event);
        }
      });
      win.webContents.on("will-redirect", (event, url) => {
        const href = url || (event && event.url) || "";
        if (NavcomLogin.pickupFromAnyUrl(href)) return;
        const canonical = NavcomLogin.canonicalDiscordAuthorizeUrl(href);
        if (canonical && !NavcomLogin.sameHttpUrl(href, canonical)) {
          if (event && typeof event.preventDefault === "function") event.preventDefault();
          rememberAuthorize(canonical);
          logProtocolOnce("forcing canonical https Discord authorize (redirect)");
          if (!win.isDestroyed()) {
            try { win.show(); } catch { /* ignore */ }
            win.loadURL(canonical);
          }
          tryInjectDiscordFallback();
          return;
        }
        handleProtocolNav(event, url, true);
        if (!event || !event.defaultPrevented) bounceToOverlayLogin(href, event);
      });
      win.webContents.on("will-frame-navigate", (event, url, isMainFrame) => {
        handleProtocolNav(event, url, isMainFrame);
      });
      win.webContents.on("did-fail-load", (_event, _code, _desc, validatedURL, isMainFrame) => {
        if (!isMainFrame || settled || picking) return;
        const decision = NavcomLogin.loginNavigationDecision(
          validatedURL, loginUrl, currentLoginUrl(), lastDiscordAuthorizeUrl, { platform: process.platform }
        );
        if (decision.action === "rewrite" && !win.isDestroyed()) {
          if (NavcomLogin.sameHttpUrl(currentLoginUrl(), decision.url)) return;
          logProtocolOnce("blocked Discord app protocol; continuing Discord sign-in in Overlay");
          win.loadURL(decision.url);
        }
        tryInjectDiscordFallback();
      });
      win.webContents.setWindowOpenHandler(({ url }) => {
        const href = String(url || "");
        // Cloudflare / hCaptcha / reCAPTCHA need real popups; denying them leaves
        // Discord's SPA on a blank shell .
        if (/^https?:\/\/(?:challenges\.cloudflare\.com|[^/]*hcaptcha\.com|[^/]*google\.com\/recaptcha|[^/]*recaptcha\.net)\b/i.test(href)
          || href === "about:blank") {
          return {
            action: "allow",
            overrideBrowserWindowOptions: {
              parent: undefined,
              modal: false,
              webPreferences: {
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false,
                backgroundThrottling: false,
                partition,
              },
            },
          };
        }
        const decision = NavcomLogin.loginNavigationDecision(
          url, loginUrl, currentLoginUrl(), lastDiscordAuthorizeUrl, { platform: process.platform }
        );
        rememberAuthorize(url);
        if (decision.action === "pickup") {
          completePickup(decision.pickup);
          return { action: "deny" };
        }
        if (decision.action === "bounce") {
          bounceToOverlayLogin(url);
          return { action: "deny" };
        }
        if (decision.action === "rewrite") {
          logProtocolOnce("blocked Discord app protocol; continuing Discord sign-in in Overlay");
          if (!win.isDestroyed()) win.loadURL(decision.url);
          tryInjectDiscordFallback();
          return { action: "deny" };
        }
        if (decision.action === "deny-protocol") {
          logProtocolOnce("blocked Discord app protocol; keeping OAuth in Overlay");
          tryInjectDiscordFallback();
          return { action: "deny" };
        }
        if (NavcomLogin.shouldOpenInLoginWindow(url) && !win.isDestroyed()) win.loadURL(url);
        return { action: "deny" };
      });
      const openDiscordInSystemBrowser = (authorizeUrl) => {
        // Prefer NAVCOM /login/discord so oauth state cookies are set in the
        // system browser (required for Discord callback → Overlay hop).
        const href = String(
          lastNavcomDiscordStartUrl || authorizeUrl || lastDiscordAuthorizeUrl || ""
        ).trim();
        if (!href || !/^https?:\/\//i.test(href)) return false;
        logNavcom("Discord UI blank in Overlay; opening Discord sign-in in system browser (sentry-overlay:// return)");
        try {
          shell.openExternal(href);
          if (!win.isDestroyed()) {
            win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(
              "<!DOCTYPE html><html><head><meta charset=utf-8><title>SENTRY Overlay — Discord</title></head>"
              + "<body style=\"background:#0d1b2a;color:#9fb3c8;font:15px sans-serif;padding:28px;line-height:1.45\">"
              + "<h2 style=\"color:#e8eef5;margin:0 0 12px\">Finish Discord in your browser</h2>"
              + "<p>Overlay opened Discord authorize in your system browser. Complete Allow there; this window closes when Overlay receives the NAVCOM return.</p>"
              + "<p style=\"opacity:.8\">If nothing opened, copy the Overlay download page and retry, or paste the authorize URL from Options logs.</p>"
              + "</body></html>"
            )}`);
          }
          return true;
        } catch (err) {
          logNavcom(`system browser Discord open failed: ${err && err.message ? err.message : err}`);
          return false;
        }
      };
      let blankDiscordChecks = 0;
      let blankDiscordOpenedBrowser = false;
      loginCleanup.blankTimer = setInterval(() => {
        if (settled || picking || win.isDestroyed() || blankDiscordOpenedBrowser) {
 try { clearInterval(loginCleanup.blankTimer); } catch { /* ignore */ }
          return;
        }
        let pageUrl = "";
        try { pageUrl = win.webContents.getURL(); } catch { return; }
        if (!NavcomLogin.isDiscordWebUrl(pageUrl)) {
          blankDiscordChecks = 0;
          return;
        }
        win.webContents.executeJavaScript(`({
          kids: (document.getElementById("app-mount") || { children: [] }).children.length,
          text: (document.body && document.body.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80),
          href: location.href
        })`, true).then((info) => {
          if (settled || picking || win.isDestroyed() || blankDiscordOpenedBrowser) return;
          const kids = info && Number(info.kids) || 0;
          const text = info && String(info.text || "") || "";
          const hasUi = kids > 0 || /log\s*in|email|password|authorize|continue|discord/i.test(text);
          if (hasUi) {
            blankDiscordChecks = 0;
            return;
          }
          blankDiscordChecks += 1;
          logNavcom(`Discord page still blank in Overlay (check ${blankDiscordChecks})`);
          if (blankDiscordChecks === 2) {
            try { win.webContents.reload(); } catch { /* ignore */ }
            return;
          }
          if (blankDiscordChecks >= 4) {
            blankDiscordOpenedBrowser = true;
 try { clearInterval(loginCleanup.blankTimer); } catch { /* ignore */ }
            openDiscordInSystemBrowser(pageUrl || lastDiscordAuthorizeUrl);
          }
        }).catch(() => {});
      }, 2000);
      win.on("closed", () => {
        try { if (loginCleanup.blankTimer) clearInterval(loginCleanup.blankTimer); } catch { /* ignore */ }
        if (activeNavcomLogin && activeNavcomLogin.win === win) activeNavcomLogin = null;
        try { detachWatch(); } catch { /* ignore */ }
        try { detachDiscordFallback(); } catch { /* ignore */ }
        try { detachProtocol(); } catch { /* ignore */ }
        try { detachRpc(); } catch { /* ignore */ }
        if (!settled) resolve({ ok: Boolean(settings.sessionToken) });
      });
      overlayLogs.push("info", "navcom", "opening NAVCOM-ID sign-in");
      Promise.resolve()
        .then(() => loginSession.clearStorageData())
        .catch(() => {})
        .then(() => {
          if (!settled && !win.isDestroyed()) win.loadURL(loginUrl);
        });
    });
    broadcastSettings();
    return { ...result, signedIn: Boolean(settings.sessionToken) };
  });

  ipcMain.handle("navcom:logout", async () => {
    // 0.1.100: sign out instantly in the UI; close any open sign-in window
    // (cancels its listeners/pollers); telemetry flush + server logout run in
    // the background with a short timeout.
    const token = settings.sessionToken;
    if (activeNavcomLogin) {
      const active = activeNavcomLogin;
      activeNavcomLogin = null;
      try {
        if (typeof active.cancel === "function") active.cancel();
        else if (active.win && !active.win.isDestroyed()) active.win.close();
 } catch { /* ignore */ }
    }
    settings.sessionToken = "";
    settings.sessionAccountId = "";
 try { accountBinder.cancelRetry(); } catch { /* ignore */ }
    intelUploader.dropAll();
 try { intelUploader.noteSession(""); } catch { /* ignore */ }
 try { apiCache.clearUser(); } catch { /* ignore */ }
    wksMemberCache = false;
    applyVerboseState();
    saveSettings();
    broadcastSettings();
    // 0.1.139 (REP-139-36): signed out -> private/combined views become
    // unavailable; wake the overlay-config listeners.
    broadcastOverlayConfig();
    const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
    telemetryLogoutToken = token || "";
    (async () => {
      try { await withTimeout(endTelemetrySession(), 8000); } catch { /* ignore */ }
      telemetryLogoutToken = "";
      if (!token) return;
      try {
        const ctl = typeof AbortController === "function" ? new AbortController() : null;
        const t = ctl ? setTimeout(() => ctl.abort(), 8000) : null;
        await fetch(`${settings.apiBase.replace(/\/+$/, "")}/api/v1/auth/logout`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          signal: ctl ? ctl.signal : undefined,
        });
        if (t) clearTimeout(t);
 } catch { /* ignore */ }
    })().catch(() => {});
    return { signedIn: false };
  });

  ipcMain.handle("update:get", () => updater.state);
  ipcMain.handle("update:check", () => updater.check());
  // : release picker. update:list-releases hands back the ticket-21
  // choices for this install type (cached inside updater-lib); update:select-release
  // stores settings.updateTarget only after the gate accepts the tag, null clears.
  ipcMain.handle("update:list-releases", async (_event, extra) => {
    const opts = extra && typeof extra === "object" ? extra : {};
    const refresh = opts.refresh === true;
    const settingsForChannel = typeof updater.getSettings === "function" ? (updater.getSettings() || {}) : {};
    let currentVersion = "";
    try {
      currentVersion = String(updater.getVersion ? updater.getVersion() : "") || "";
    } catch { /* version is best effort */ }
    return listReleaseChoices({
      refresh,
      installType: updater.state && updater.state.installType,
      currentVersion: currentVersion,
    });
  });
  ipcMain.handle("update:select-release", async (_event, extra) => {
    const payload = extra && typeof extra === "object" ? extra : {};
    const tag = String(payload.tag || "").trim();
    if (!tag) {
      settings.updateTarget = null;
      saveSettings();
      return { ok: true, target: null };
    }
    const installType = updater.state && updater.state.installType;
    const list = listReleaseChoices({
      installType,
      currentVersion: String(updater.state && updater.state.current || ""),
    });
    const allowed = list.some((c) => c && c.tag === tag);
    if (!allowed) {
      // Not listed right now (stale list, rate limit or unlisted tag): refuse
      // the pin. The stored target stays untouched.
      return { ok: false, error: "not-listed" };
    }
    settings.updateTarget = SettingsSecurity.normalizeUpdateTarget({ tag });
    saveSettings();
    updater.check().catch(() => {});
    return { ok: true, target: settings.updateTarget };
  });
  ipcMain.handle("update:accept-downgrade", async () => {
    await updater.acceptDowngrade();
    return updater.state;
  });
  ipcMain.handle("update:apply", async () => {
    await updater.apply();
    return true;
  });

  ipcMain.handle("logs:append", (_event, entry) => {
    if (!entry || typeof entry !== "object") return overlayLogs.snapshot().length;
    overlayLogs.push(entry.level || "error", entry.source || "renderer", entry.message || "");
    return overlayLogs.snapshot().length;
  });
  // 0.1.138 (ticket 1038): dev-only same-session diagnostic. Off unless the
  // dev setting is explicitly on. The raw ship name and the entity id stay in
  // the main process; only { answer, reason } crosses to the diagnostics view.
  // Never logged, never uploaded, never linked to a GEID.
  ipcMain.handle("telemetry:session-check", async () => {
    if (settings.telemetrySessionCheck !== true) {
      return { answer: "unknown", reason: "dev setting is off" };
    }
    try {
      return await SessionCheck.checkSameSession({
        internalShipName: () => {
          // The state layer () owns the raw ship name. The telemetry
          // reader is not wired into this build yet, so there is no live
          // name to check; this keeps the diagnostic honest (unknown).
          return "";
        },
        readGameLog: () => {
          const snap = gameLogTailer.snapshot(settings.gameLogPath);
          return snap && snap.ok ? snap.text : null;
        },
      });
    } catch (_err) {
      return { answer: "unknown", reason: "check failed" };
    }
  });
  ipcMain.handle("logs:send", async (_event, extra) => {
    const payload = extra && typeof extra === "object" ? extra : {};
    try {
      return await overlayLogs.send(settings.apiBase, {
        note: payload.note || "",
        token: settings.sessionToken || "",
        candidates: payload.candidates,
        tail: buildOverlayTail(),
      });
    } catch (err) {
      const msg = String((err && err.message) || err);
      const friendly = /too many log reports/i.test(msg)
        ? "Too many log reports just now. Wait a few minutes and send again."
        : msg;
      overlayLogs.push("warn", "logs", friendly);
      return { stored: false, error: friendly };
    }
  });
  ipcMain.handle("reader:host-state", () => ({ ...readerHostState }));
  // OPT-138-23 (ticket 1095): factory default. plan returns exactly what the
  // wipe will delete; run requires the exact confirm string or rejects.
  ipcMain.handle("factoryReset:plan", () => FactoryReset.planFactoryReset(app.getPath("userData")));
  ipcMain.handle("factoryReset:run", (_event, args) => runFactoryReset(args));
  ipcMain.handle("reader:host-report", (_event, st) => {
    if (st && typeof st === "object") readerHostState = applyReaderHostReport(readerHostState, st);
    // DEV-NEXT-DBG-1: local debug detail for reader passes (local state only;
    // never Star Citizen telemetry, never uploaded).
    localDebug("reader", `reader pass: allowed=${Boolean(readerHostState.allowed)} stuck=${Boolean(readerHostState.readerStuck)} health=${String(readerHostState.health || "").slice(0, 80) || "-"}`);
    return true;
  });
  // GPL-19B: one narrow read-only handler for the IRIS reader wasm bytes.
  // It takes NO arguments (any renderer-supplied argument is ignored), and
  // it only ever reads the packaged iris.wasm next to this module.
  ipcMain.handle("iris:wasm", () => buildIrisWasmBytes());
}

// Fixed location: the wasm artifact is a build product that lives next to
// src/renderer/iris-reader (see src/renderer/iris-reader/iris.wasm, git-
// ignored). Packaged it ships beside the app resources; in dev it sits in
// the source tree. No path is ever taken from the renderer.
function buildIrisWasmPath() {
  return path.join(__dirname, "..", "renderer", "iris-reader", "iris.wasm");
}

function buildIrisWasmBytes() {
  const wasmPath = buildIrisWasmPath();
  if (!fs.existsSync(wasmPath)) {
    throw new Error("iris:wasm: iris.wasm not built; run npm run build:iris-wasm first");
  }
  // Return a plain ArrayBuffer so structured clone carries it to the renderer
  // without depending on Node Buffer semantics across the IPC boundary.
  const buf = fs.readFileSync(wasmPath);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function wireUpdater() {
  updater.getSettings = () => settings;
  updater.shouldAutoApply = () => Boolean(settings.autoApplyUpdates) && updateApplySupported();
  // DEV-NEXT-DBG-1: local debug detail for updater checks/downloads/apply
  // decisions (only while localDebugLogging is on; local log only).
  updater.onDebug = (message) => localDebug("updater", message);
  const originalBroadcast = updater.broadcast.bind(updater);
  let lastErrorSent = "";
  updater.broadcast = () => {
    originalBroadcast();
    const err = updater.state && updater.state.error;
    if (err && err !== lastErrorSent) {
      lastErrorSent = err;
      overlayLogs.push("error", "updater", err);
      overlayLogs.send(settings.apiBase, {
        note: "auto: updater error",
        token: settings.sessionToken || "",
        tail: buildOverlayTail(),
      }).catch((sendErr) => {
        overlayLogs.push("warn", "logs", sendErr && sendErr.message);
      });
    }
  };
}

async function restoreSession() {
  const token = settings.sessionToken;
  if (!token) return;
 try { intelUploader.noteSession(token); } catch { /* ignore */ }
  try {
    const result = await bindSessionAccount();
    if (result && result.ignored === "token-changed") {
      if (settings.sessionToken) beginTelemetrySession();
      return;
    }
    if (result && result.unauthorized) {
      if (!SessionAccount.tokensMatch(token, settings.sessionToken)) {
        if (settings.sessionToken) beginTelemetrySession();
        return;
      }
      overlayLogs.push("info", "navcom", "stored NAVCOM-ID session expired; signed out");
      try { apiCache.setUser(settings.sessionToken); apiCache.clearUser(); } catch { /* ignore */ }
 try { accountBinder.cancelRetry(); } catch { /* ignore */ }
      settings.sessionToken = "";
      settings.sessionAccountId = "";
      try { intelUploader.dropAll(); intelUploader.noteSession(""); } catch { /* ignore */ }
      saveSettings();
      wksMemberCache = false;
      applyVerboseState();
      // 0.1.139 (REP-139-36): session gone -> the view selector must fall
      // back to public; wake the overlay-config listeners.
      broadcastOverlayConfig();
      return;
    }
    await refreshWksMember();
  } catch (err) {
 try { intelUploader.noteSession(token); } catch { /* ignore */ }
    try { accountBinder.scheduleRetry(token); } catch { /* ignore */ }
    overlayLogs.push("warn", "navcom", `session restore check failed: ${err && err.message}`);
  }
  if (settings.sessionToken) beginTelemetrySession();
}

// Optional name-reader chat search area { x, y, w, h } (frame fractions).
// null = default left-side region (see src/renderer/chat-region.js).
function normalizeChatRegion(value) {
  if (!value || typeof value !== "object") return null;
  const n = (v) => Number(v);
  const x = n(value.x); const y = n(value.y); const w = n(value.w); const h = n(value.h);
  if (![x, y, w, h].every(Number.isFinite)) return null;
  if (x < 0 || y < 0 || w < 0.05 || h < 0.05 || x + w > 1.0001 || y + h > 1.0001) return null;
  return { x, y, w, h };
}

function isWaylandSession() {
  if (process.platform !== "linux") return false;
  return String(process.env.XDG_SESSION_TYPE || "").toLowerCase() === "wayland"
    || Boolean(process.env.WAYLAND_DISPLAY);
}

if (process.platform === "linux") {
  // Window capture on Wayland goes through xdg-desktop-portal + PipeWire.
  try { app.commandLine.appendSwitch("enable-features", "WebRTCPipeWireCapturer"); } catch { /* ignore */ }
  // Ticket 1039 spike finding: the ozone platform is picked by Electron
  // BEFORE the JS entry point runs (Electron 31; electron/electron PR
  // ), so an appendSwitch here can never switch the overlay to
  // XWayland. On a Wayland session Electron 31 already runs the app under
  // XWayland. Forcing XWayland explicitly (--ozone-platform=x11) belongs in
  // the launcher or the .desktop file, not here (docs/LINUX.md).
}

// Wayland: xdg-desktop-portal returns ONLY the window the user picked, often
// with an empty or generic name, and every getSources call is a new portal
// session (new prompt, previous pick lost). Ask once (window type only, with a
// non-zero thumbnail so the PipeWire stream is actually negotiated), cache the
// picked source for the session, and accept it whatever its name.
let waylandPortalSource = null;
let waylandPortalPending = null;
const WAYLAND_PICK_LABEL = "Window picked in share dialog";
const WAYLAND_PICK_ID = "window:portal:0";

async function listCaptureSources(opts) {
  if (!isWaylandSession()) {
    return desktopCapturer.getSources({
      types: ["window", "screen"],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
  }
  const repick = Boolean(opts && opts.repick);
  // The window is chosen in the single share dialog when the reader starts;
  // listing here would open an extra dialog. Re-pick restarts the reader.
  if (repick) restartReaderHost("re-pick window");
  return [{ id: WAYLAND_PICK_ID, name: WAYLAND_PICK_LABEL, display_id: "", thumbnail: null, appIcon: null }];
  // eslint-disable-next-line no-unreachable
  if (waylandPortalSource) return [waylandPortalSource];
  if (waylandPortalPending) return waylandPortalPending;
  waylandPortalPending = (async () => {
    let rows = [];
    console.log("[capture] asking Wayland portal for a window (share dialog is open; pick Star Citizen)");
    try {
      rows = await desktopCapturer.getSources({
        types: ["window"],
        thumbnailSize: { width: 16, height: 16 },
        fetchWindowIcons: false,
      });
    } catch (err) {
      console.warn(`[capture] Wayland portal getSources failed: ${err && err.message ? err.message : err}`);
      rows = [];
    }
    console.log(`[capture] Wayland portal returned ${rows.length} source(s)`
      + (rows[0] ? ` (id=${rows[0].id}, name=${JSON.stringify(rows[0].name || "")})` : ""));
    const raw = rows[0];
    if (!raw || !raw.id) return [];
    const name = String(raw.name || "").trim() || settings.captureSourceName || WAYLAND_PICK_LABEL;
    // Keep the real DesktopCapturerSource id; only the display name is filled in.
    waylandPortalSource = { id: raw.id, name, display_id: raw.display_id || "", thumbnail: raw.thumbnail, appIcon: null };
    return [waylandPortalSource];
  })().finally(() => { waylandPortalPending = null; });
  return waylandPortalPending;
}

function pickCaptureSource(sources) {
  const wantedId = String(settings.captureSourceId || "");
  const wantedName = String(settings.captureSourceName || "").toLowerCase();
  const isStar = (row) => /star\s*citizen/i.test(row.name || "");
  const nameHit = (row) => {
    const n = String(row.name || "").toLowerCase();
    return Boolean(wantedName) && (n === wantedName || n.includes(wantedName));
  };
  const starCitizen = sources.find(isStar) || null;
  // GitHub (Windows): the yellow capture outline followed Discord, the
  // first listed window. The saved id is now trusted only while that window's
  // name still matches the saved name — a reused window handle is a different
  // window. A saved source for another app does not keep capture on that app
  // while Star Citizen is listed (an old auto-saved source cannot be told
  // apart from an explicit choice); it is honored when Star Citizen is not
  // listed. Otherwise Star Citizen; otherwise no source.
  if (wantedId && wantedName) {
    const byId = sources.find((row) => row.id === wantedId);
    if (byId && nameHit(byId)) {
      if (isStar(byId)) return byId;
      return starCitizen || byId;
    }
    // Id listed but its name no longer matches the saved name: stale or
    // mismatched (reused handle) — keep matching by the saved name below.
  }
  if (wantedName) {
    const exact = sources.find((row) => String(row.name || "").toLowerCase() === wantedName);
    const byName = exact || sources.find(nameHit);
    if (byName) {
      if (isStar(byName)) return byName;
      return starCitizen || byName;
    }
  }
  if (starCitizen) return starCitizen;
  // Wayland: the only "window" in the list is the portal share-dialog
  // placeholder (WAYLAND_PICK_ID). It is a synthetic id, never a real
  // window, so honoring it is not a first-window fallback — it keeps the
  // single share dialog working when nothing else matches (
  // review correction).
  return sources.find((row) => row.id === WAYLAND_PICK_ID) || null;
}

function installDisplayMediaHandler() {
  const ses = require("electron").session.defaultSession;
  ses.setPermissionCheckHandler((_wc, permission) => (
    permission === "media" || permission === "display-capture" || permission === "mediaKeySystem"
  ));
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === "media" || permission === "display-capture" || permission === "mediaKeySystem");
  });
  if (typeof ses.setDisplayMediaRequestHandler === "function") {
    ses.setDisplayMediaRequestHandler(async (_request, callback) => {
      if (isWaylandSession()) {
        // Do not enumerate on Wayland: Chromium's PipeWire capturer opens
        // its own portal session for the stream, so a placeholder source
        // gives exactly one share dialog (electron/electron).
        console.log("[capture] Wayland: share dialog for the reader stream");
        callback({ video: { id: "screen:0:0", name: "Screen" } });
        return;
      }
      let sources = [];
      try {
        sources = await listCaptureSources();
      } catch {
        sources = [];
      }
      const pick = pickCaptureSource(sources);
      if (!pick) {
        callback({});
        return;
      }
      callback({ video: pick });
    }, { useSystemPicker: false });
  }
}

app.whenReady().then(async () => {
  if (!isPrimaryOverlay) return;
  overlayLogs.hookConsole();
  try { resourceSampler.start(); } catch { /* ignore */ }
  loadSettings();
  if (UiFixture.enabled()) UiFixture.applySettings(settings);
  installDisplayMediaHandler();
  NavcomLogin.registerOverlayProtocolClient(app, {
    defaultApp: Boolean(process.defaultApp),
    execPath: process.execPath,
    scriptPath: process.argv[1] ? path.resolve(process.argv[1]) : "",
  });
  try {
    NavcomLogin.installDiscordProtocolHandlers(session.defaultSession.protocol, () => {});
 } catch { /* ignore */ }
  try {
    const loginSession = session.fromPartition(NavcomLogin.loginPartition(), { cache: false });
    NavcomLogin.installDiscordProtocolHandlers(loginSession.protocol, () => {});
 } catch { /* ignore */ }
  applyLoginItem();
  // Coalesce contacts.json writes (one per 3 s at most) so a Game.log history replay does not rewrite the whole book per batch; flushed on quit.
  contactBook = createContactBook({ userData: app.getPath("userData"), persistDebounceMs: 3000, canPersist: () => !factoryResetting });
  startGeidMap();
  contactBook.setOptions({
    hideStowedShips: settings.hideStowedShips,
    stowRemovesShips: settings.hideStowedShips,
  });
  parsepackClient = createParsepackClient({
    userData: app.getPath("userData"),
    fetchJson: (apiPath) => intelStreamFetch(apiPath),
  });
  parsepackClient.refresh().catch(() => {});
  await restoreSession();
  wireUpdater();
  registerIpc();
  createTray();
  if (UiFixture.enabled()) {
    UiFixture.seed({
      contactBook,
      ingestNarrative: noteNarrative,
      settings,
    });
  }
  createControlWindow();
  createReaderHost();
  startGameRunningTracker();
  const ui = settings.uiWindows || {};
  if (ui.dataFlow && ui.dataFlow.open) {
    try { createDataFlowWindow(); } catch { /* optional */ }
  }
  if (!previewHudOn()) {
    if (ui.search && ui.search.open) createSearchWindow();
    if (ui.settings && ui.settings.open) createSettingsWindow();
    if (ui.streams && ui.streams.open && !(ui.dataFlow && ui.dataFlow.open)) createIntelStreamWindow();
    if (ui.feed && ui.feed.open) {
      try { createFeedWindow(); } catch { /* optional */ }
    }
  }
  registerClickThroughHotkey();
  if (settings.hudEnabled) applyGameHudEnabled();
  // TEL-138-04 (): resume the game telemetry reader when the stored switch is on.
  if (settings.gameTelemetryEnabled) applyGameTelemetrySwitch("start");
  applyGameLogTail();
  applyIntelStreamLoop();
  if (UiFixture.enabled()) {
    broadcastContacts();
    broadcastSettings();
    if (UiFixture.captureDir()) {
      setTimeout(() => {
        UiFixture.capture({
          app,
          settings,
          applyPatch: (patch) => {
            Object.assign(settings, patch);
            SettingsDefaults.normalizeQuickBar(settings, patch);
            settings.eventLogColumns = SettingsDefaults.normalizeEventLogColumns(settings.eventLogColumns);
            settings.eventLogColumnFilters = SettingsDefaults.normalizeEventLogColumnFilters(settings.eventLogColumnFilters);
            settings.eventLogTimeMode = SettingsDefaults.normalizeEventLogTimeMode(settings.eventLogTimeMode);
            broadcastSettings();
            broadcastContacts();
          },
          getControl: () => controlWindow,
          getDataFlow: () => dataFlowWindow,
          getDrawer: () => hudDrawerView,
          openData: () => createIntelStreamWindow(),
          openSearch: () => createSearchWindow(),
          openPopout: () => createDataFlowWindow(),
          closePopout: () => closeDataFlowWindow({ dock: false }),
          openEvents: () => createNarrativeWindow(),
          openBattle: () => createBattleWindow(),
          openSettings: () => createSettingsWindow(),
          closeDrawer: () => { try { closeHudDrawer(); } catch { /* ignore */ } },
          setQuitting: () => { quitting = true; },
        }).catch((err) => {
          console.error("[ui-fixture] capture failed", err && err.stack ? err.stack : err);
          quitting = true;
          app.quit();
        });
      }, 1400);
    }
  } else {
    updater.start();
    deliverExternalLoginUrl(NavcomLogin.urlFromArgv(process.argv));
  }
});

app.on("will-quit", () => {
  try { apiCache.flush(); } catch { /* ignore */ }
  try { if (contactBook) contactBook.flush(); } catch { /* ignore */ }
  try { overlayLogs.flushPersisted(); } catch { /* ignore */ }
  try { resourceSampler.stop(); } catch { /* ignore */ }
  try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
  try { osHotkey.unregister(); } catch { /* ignore */ }
  // TEL-138-04 (): close the game telemetry reader cleanly.
  gameTelemetrySession.stop();
  // 0.1.138 (ticket 1071): close the portal session so the desktop stops
  // delivering the combo to us (fire-and-forget; the desktop also cleans up
  // when the app exits).
  try { closePortalGlobalShortcuts(); } catch { /* ignore */ }
  stopGameHudTracker();
});

app.on("window-all-closed", () => {
  // 0.1.138 (OPT-138-15): the old full-screen name-tag window is retired;
  // nothing extra to close here.
});

app.on("render-process-gone", (_event, _wc, details) => {
  try { overlayLogs.flushPersisted(); } catch { /* ignore */ }
  const reason = details && details.reason ? String(details.reason) : "gone";
  maybeAutoForwardClientLogs("renderer-gone");
  overlayTelemetry.record("crash.renderer", {
    level: "error",
    fields: { component: "renderer", error_code: "render_process_gone", reason },
  });
});

app.on("before-quit", (event) => {
  try { overlayLogs.flushPersisted(); } catch { /* ignore */ }
  quitting = true;
  stopGameRunningTracker();
  destroyReaderHost();
  destroyGameHudHost();
  if (telemetryQuitStarted) return;
  telemetryQuitStarted = true;
  overlayTelemetry.markQuitFlushed();
  if (!settings.sessionToken) return;
  event.preventDefault();
  const forceQuit = setTimeout(() => {
    try { app.quit(); } catch { /* ignore */ }
  }, 2500);
  endTelemetrySession().catch(() => {}).finally(() => {
    clearTimeout(forceQuit);
    try { app.quit(); } catch { /* ignore */ }
  });
});

process.on("uncaughtExceptionMonitor", () => {
  try { overlayLogs.flushPersisted(); } catch { /* ignore */ }
  maybeAutoForwardClientLogs("uncaught-exception");
  overlayTelemetry.record("crash.uncaught", {
    level: "critical",
    fields: { component: "main", error_code: "uncaught_exception" },
  });
});

process.on("unhandledRejection", () => {
  overlayTelemetry.record("error.uncaught", {
    level: "error",
    fields: { component: "main", error_code: "unhandled_rejection" },
  });
});
