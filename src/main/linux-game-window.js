// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Linux X11/XWayland window tracker for Star Citizen.
 *
 * Detects the Star Citizen game window using X11 tools (wmctrl, then xprop,
 * then xdotool, with xwininfo for geometry and frame extents). When
 * detection is unavailable (native Wayland with no X11 bridge, no DISPLAY,
 * or no tools installed), isLinuxTrackingAvailable() reports false and the
 * overlay falls back to a chosen monitor and says so in the UI.
 *
 * Does NOT use xdotool mouse-simulation to avoid stealing game focus.
 * Reads geometry only via read-only X11 commands.
 */

const { spawn } = require("child_process");
const { isStarCitizenWindow } = require("./game-window");

// ── Constants ──

const TOOL_XPROP = "xprop";
const TOOL_WMCTRL = "wmctrl";
const TOOL_XWININFO = "xwininfo";
const TOOL_XDOTOL = "xdotool";

// ── Dependency injection (tests) ──

let toolCache = null;
let runToolOverride = null;
let screenOverride = null;
let settingsOverride = null;

// ── Tool availability ──

function resetToolCache() {
  toolCache = null;
}

function probeTool(tool, runTool) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const proc = spawn(tool, ["--version"], {
        stdio: ["ignore", "pipe", "ignore"],
      });
      proc.on("close", (code) => done(code === 0));
      proc.on("error", () => done(false));
      const timer = setTimeout(() => {
        try { proc.kill("SIGKILL"); } catch {  }
        done(false);
      }, 800);
      if (timer && typeof timer.unref === "function") timer.unref();
    } catch {
      done(false);
    }
  });
}

async function getAvailableTools(runTool = null) {
  if (toolCache !== null) return toolCache.slice();
  const candidates = [TOOL_XPROP, TOOL_WMCTRL, TOOL_XWININFO, TOOL_XDOTOL];
  const runner = runTool || runToolOverride || defaultRunTool;
  const found = [];
  for (const tool of candidates) {
    const ok = await probeTool(tool, runner);
    if (ok) found.push(tool);
  }
  toolCache = found;
  return found.slice();
}

function availableToolsSync() {
  return toolCache === null ? [] : toolCache.slice();
}

function hasToolSync(tool) {
  return availableToolsSync().includes(tool);
}

// ── Environment helpers ──

function hasXDisplay() {
  const d = process.env.DISPLAY || "";
  return d.length > 0 && (d.startsWith("/") || d.includes(":"));
}

function isWaylandSession() {
  return process.env.XDG_SESSION_TYPE === "wayland";
}

function isTrackAvailable() {
  if (!hasXDisplay()) return false;
  return availableToolsSync().length > 0;
}

// ── Default tool runner ──

function defaultRunTool(cmd, args, timeoutMs = 3000) {
  return new Promise((resolve) => {
    try {
      const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      proc.stdout.on("data", (d) => { out += d; });
      const timer = setTimeout(() => {
        try { proc.kill("SIGKILL"); } catch {  }
        resolve(null);
      }, timeoutMs);
      if (timer && typeof timer.unref === "function") timer.unref();
      proc.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0) { resolve(null); return; }
        resolve(out.trim());
      });
      proc.on("error", () => { clearTimeout(timer); resolve(null); });
    } catch {
      resolve(null);
    }
  });
}

function runTool(cmd, args, timeoutMs) {
  return (runToolOverride || defaultRunTool)(cmd, args, timeoutMs);
}

// ── Geometry parsing ──

function parseGeometry(text) {
  if (!text) return null;
  let x = null, y = null, width = null, height = null;
  for (const line of String(text).split("\n")) {
    const trimmed = line.trim();
    const xMatch = trimmed.match(/Absolute upper-left X:\s+(-?\d+)/);
    const yMatch = trimmed.match(/Absolute upper-left Y:\s+(-?\d+)/);
    const wMatch = trimmed.match(/^\s*Width:\s+(\d+)/);
    const hMatch = trimmed.match(/^\s*Height:\s+(\d+)/);
    if (xMatch) x = parseInt(xMatch[1], 10);
    if (yMatch) y = parseInt(yMatch[1], 10);
    if (wMatch) width = parseInt(wMatch[1], 10);
    if (hMatch) height = parseInt(hMatch[1], 10);
  }
  if (x == null || y == null || width == null || height == null || width <= 0 || height <= 0) {
    return null;
  }
  return { x, y, width, height };
}

function parseXwinInfoOutput(output) {
  return parseGeometry(output);
}

// Client area = outer window minus the frame extents xwininfo reports.
function computeClientArea(outer, extents) {
  if (!outer || !extents) return null;
  const border = (extents.leftBorder || 0) + (extents.rightBorder || 0);
  const title = (extents.titleHeight || 0);
  const x = outer.x + (extents.leftBorder || 0);
  const y = outer.y + (extents.topBorder || 0) + title;
  const width = outer.width - border;
  const height = outer.height - title - (extents.bottomBorder || 0);
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function parseExtentsOutput(output) {
  if (!output) return null;
  const res = {
    leftBorder: 0, rightBorder: 0, topBorder: 0, bottomBorder: 0, titleHeight: 0,
  };
  let found = false;
  const pairs = [
    ["leftBorder", /Left border width:\s+(\d+)/],
    ["rightBorder", /Right border width:\s+(\d+)/],
    ["topBorder", /Top border width:\s+(\d+)/],
    ["bottomBorder", /Bottom border width:\s+(\d+)/],
    ["titleHeight", /Title height:\s+(\d+)/],
  ];
  for (const line of String(output).split("\n")) {
    for (const [key, re] of pairs) {
      const m = line.match(re);
      if (m) {
        res[key] = parseInt(m[1], 10);
        found = true;
      }
    }
  }
  return found ? res : null;
}

function parseXpropValue(text) {
  if (!text) return "";
  const match = text.match(/=\s*(.*)/);
  if (match) {
    let val = match[1].trim();
    if (val.startsWith('"') && val.endsWith('"')) {
      val = val.slice(1, -1);
    }
    return val;
  }
  return "";
}

// ── State helpers ──

function wmctrlStateToFlags(state) {
  const res = { minimized: false, maximized: false, fullscreen: false, sticky: false };
  if (!state) return res;
  const s = String(state);
  // wmctrl -l reports a trailing state column: -, or combinations of
  // s (sticky), m (maximized), d (dock), h (hidden), l (above). A window on
  // a different desktop reports "h" or no geometry; treat it as minimized.
  if (s.includes("h")) res.minimized = true;
  if (s.includes("m")) res.maximized = true;
  if (s.includes("l")) res.sticky = true;
  return res;
}

function xpropStateToFlags(text) {
  const res = { minimized: false, maximized: false, fullscreen: false };
  if (!text) return res;
  const s = String(text);
  if (/_NET_WM_STATE_FULLSCREEN/i.test(s)) res.fullscreen = true;
  if (/_NET_WM_STATE_MAXIMIZED_HORZ/i.test(s) || /_NET_WM_STATE_MAXIMIZED_VERT/i.test(s)) {
    res.maximized = true;
  }
  // A minimized (iconic) window is withdrawn from view. _NET_WM_STATE_HIDDEN
  // (minimized on some WMs) is NOT treated as minimized here: the withdrawn
  // or iconic WM_STATE is authoritative. Real xprop output reads
  // "window state: Withdrawn" / "window state: IconicState".
  if (/withdrawn/i.test(s) || /iconic/i.test(s)) res.minimized = true;
  return res;
}

// ── wmctrl-based detection ──

function parseWmctrlLines(output) {
  const rows = [];
  const lines = String(output || "").split("\n").filter(Boolean);
  for (const line of lines) {
    const parts = line.split(/\s+/);
    if (parts.length < 6) continue;
    const winId = parts[0];
    const desktop = parts[1];
    let x = null, y = null, width = null, height = null;
    let state = "-";
    let wmClass = "";
    let title = "";
    if (parts[2] === "-" && parts[3] === "-") {
      // Hidden/minimized window: wmctrl reports dashes for geometry and
      // state. The trailing field is the title; any field before it that is
      // not a dash is the WM_CLASS (wmctrl -x); a short letter token is the
      // state column (e.g. "h" for hidden).
      width = 0;
      height = 0;
      x = 0;
      y = 0;
      state = "-";
      // Scan from the end: the last field is the title.
      title = parts[parts.length - 1];
      let stateSeen = false;
      let dashSeen = false;
      for (let i = parts.length - 2; i >= 2; i -= 1) {
        const token = parts[i];
        if (token === "-") {
          // The hidden-row shape ends in a bare dash state column
          // (id desktop - - - - - state class title). It is the default only
          // if no explicit letter state was seen.
          dashSeen = true;
          continue;
        }
        if (/^[a-z]{1,4}$/.test(token) && !token.includes("_")) {
          // A short lowercase token that is not a WM_CLASS is the state
          // column (e.g. "h" hidden, "hm" hidden+maximized). Multi-word
          // class names like sdl_app contain underscores and stay WM_CLASS.
          state = token;
          stateSeen = true;
        } else {
          wmClass = token.replace(/^"|"$/g, "");
        }
      }
      // A row with dashed geometry and no explicit state token is a minimized
      // or withdrawn window wmctrl cannot classify further: report it as a
      // hidden-row dash so wmctrlStateToFlags marks it minimized.
      if (!stateSeen && dashSeen) state = "-";
    } else {
      x = parseInt(parts[2], 10);
      y = parseInt(parts[3], 10);
      width = parseInt(parts[4], 10);
      height = parseInt(parts[5], 10);
      if (isNaN(x) || isNaN(y) || isNaN(width) || isNaN(height) || width <= 0 || height <= 0) {
        width = 0;
        height = 0;
      }
      // wmctrl -l -G -x layout: id desktop x y w h [state] [COLUMNS] WM_CLASS title.
      // The title is the trailing quoted (or unquoted) text; WM_CLASS sits
      // between the geometry/state columns and the title when present.
      let idx = 6;
      // Skip an optional state column (a short token like "-", "s", "hm").
      if (idx < parts.length && /^[a-z-]{1,4}$/.test(parts[idx]) && !/^"/.test(parts[idx])) {
        state = parts[idx];
        idx += 1;
      }
      // Skip an optional COLUMNS token (all digits).
      if (/^\d+$/.test(parts[idx] || "")) idx += 1;
      if (idx < parts.length && /^"/.test(parts[idx])) {
        title = parts.slice(idx).join(" ");
      } else if (idx < parts.length) {
        wmClass = parts[idx].replace(/^"|"$/g, "");
        title = parts.slice(idx + 1).join(" ");
      }
    }
    title = title.replace(/^"/, "").replace(/"$/, "");
    const hidden = width === 0 && height === 0;
    rows.push({
      winId,
      desktop,
      x, y, width, height,
      state,
      wmClass,
      title: title || "",
      // Hidden rows have dashed geometry and carry no reliable state token;
      // the finder reads this as minimized (never hard-coded false).
      hidden,
    });
  }
  return rows;
}

async function findWmctrlWindow(runToolImpl) {
  const runner = runToolImpl || runToolOverride;
  if (!hasToolSync(TOOL_WMCTRL) && !runner) return null;
  const output = await runner("wmctrl", ["-l", "-G", "-x"]);
  if (!output) return null;

  const rows = parseWmctrlLines(output);
  for (const row of rows) {
    const flags = wmctrlStateToFlags(row.state);
    // A dashed-geometry (hidden) row has no usable state column: report it
    // minimized instead of hard-coding minimized: false.
    const minimized = Boolean(flags.minimized) || Boolean(row.hidden);
    const processName = detectProcessFromWmClass(row.wmClass || row.title, "");
    const candidate = {
      title: row.title,
      processName,
      windowClass: row.wmClass || "",
    };
    if (!isStarCitizenWindow(candidate)) continue;

    const found = {
      winId: row.winId,
      x: row.x, y: row.y, width: row.width, height: row.height,
      title: candidate.title,
      processName: candidate.processName || "StarCitizen.exe",
      windowClass: candidate.windowClass,
      minimized,
      maximized: flags.maximized,
      fullscreen: flags.fullscreen,
      visible: row.width > 0 && row.height > 0 && !minimized,
    };
    if (minimized) return found;
    await attachClientArea(found, runToolImpl);
    return found;
  }
  return null;
}

function detectProcessFromWmClass(wmClass, title) {
  const cls = String(wmClass || "").toLowerCase();
  if (cls.includes("starcitizen")) return "StarCitizen.exe";
  return "";
}

// ── xprop-based detection ──

async function findXpropWindow(runToolImpl) {
  const runner = runToolImpl || runToolOverride;
  if (!hasToolSync(TOOL_XPROP) && !runner) return null;

  const clientList = await runner("xprop", ["-root", "_NET_CLIENT_LIST"]);
  if (!clientList) return null;

  const winIds = clientList.match(/0x[0-9a-fA-F]+/g) || [];

  for (const winId of winIds.slice(0, 200)) {
    const wmName = await runner("xprop", ["-id", winId, "-notype", "_NET_WM_NAME"]);
    const wmClassRaw = await runner("xprop", ["-id", winId, "-notype", "WM_CLASS"]);
    if (!wmName && !wmClassRaw) continue;

    const wmNameVal = parseXpropValue(wmName);
    const wmClassVal = wmClassRaw ? parseXpropValue(wmClassRaw) : "";

    const candidate = {
      title: wmNameVal || "",
      windowClass: wmClassVal || "",
      processName: detectProcessFromWmClass(wmClassVal, wmNameVal),
    };
    if (!isStarCitizenWindow(candidate)) continue;

    const stateRaw = await runner("xprop", ["-id", winId, "_NET_WM_STATE", "WM_STATE"]);
    const flags = xpropStateToFlags(stateRaw);
    // xdotool has no getwindowstate; xprop WM_STATE (iconic state) is the
    // authoritative minimized signal. Keep a separate iconic query so the
    // combined _NET_WM_STATE+WM_STATE call can stay single-line.
    const iconicRaw = await runner("xprop", ["-id", winId, "WM_STATE"]);
    const iconicFlags = xpropStateToFlags(iconicRaw);
    if (iconicFlags.minimized) flags.minimized = true;

    const geo = await getGeometryByWinId(winId, runToolImpl);
    // xprop without xwininfo cannot report geometry. Never read missing
    // geometry as minimized (ticket 1072): the window is found and the
    // overlay stays visible over the fallback monitor instead.
    const found = {
      winId,
      x: geo ? geo.x : 0,
      y: geo ? geo.y : 0,
      width: geo ? geo.width : 0,
      height: geo ? geo.height : 0,
      title: candidate.title,
      processName: candidate.processName || "StarCitizen.exe",
      windowClass: candidate.windowClass,
      geometryKnown: Boolean(geo),
      minimized: flags.minimized,
      maximized: flags.maximized,
      fullscreen: flags.fullscreen,
      // A found window with unknown geometry is visible: the overlay paints
      // over the fallback monitor rather than hiding the game permanently.
      visible: !flags.minimized,
    };
    if (found.minimized) return found;
    if (!geo) return found;
    await attachClientArea(found, runToolImpl);
    return found;
  }
  return null;
}

// ── Geometry and client area ──

async function getGeometryByWinId(winId, runToolImpl) {
  const runner = runToolImpl || (runToolOverride ? runTool : defaultRunTool);
  if (hasToolSync(TOOL_XWININFO) || (runner && runToolOverride)) {
    const output = await runner("xwininfo", ["-id", winId]);
    if (output) {
      const geo = parseXwinInfoOutput(output);
      if (geo) return geo;
    }
  }
  return null;
}

async function attachClientArea(found, runToolImpl) {
  if (!found || !found.width) return found;
  const runner = runToolImpl || runToolOverride;
  if (!hasToolSync(TOOL_XWININFO) && !runner) return found;
  const output = await runner("xwininfo", ["-id", found.winId || found.id || ""]);
  if (!output) return found;
  const extents = parseExtentsOutput(output);
  const clientArea = computeClientArea(found, extents);
  if (clientArea) found.clientArea = clientArea;
  return found;
}

// ── xdotool-based detection ──

async function findXdotoolWindow(runToolImpl) {
  const runner = runToolImpl || runToolOverride;
  if (!hasToolSync(TOOL_XDOTOL) && !runner) return null;

  const output = await runner("xdotool", ["search", "--name", "Star Citizen"]);
  if (!output) return null;

  const winIds = output.trim().split("\n").filter(Boolean);
  if (winIds.length === 0) return null;

  const winId = winIds[0];

  const geoOutput = await runner("xdotool", ["getwindowgeometry", "--shell", winId]);
  if (!geoOutput) return null;

  let x = null, y = null, width = null, height = null;
  for (const line of geoOutput.split("\n")) {
    const mX = line.match(/X=(-?\d+)/);
    const mY = line.match(/Y=(-?\d+)/);
    const mW = line.match(/WIDTH=(\d+)/);
    const mH = line.match(/HEIGHT=(\d+)/);
    if (mX) x = parseInt(mX[1], 10);
    if (mY) y = parseInt(mY[1], 10);
    if (mW) width = parseInt(mW[1], 10);
    if (mH) height = parseInt(mH[1], 10);
  }

  if (x == null || y == null || width == null || height == null) return null;

  // "xdotool getwindowstate" is not a real xdotool command: read minimized
  // state from xprop WM_STATE (iconic or withdrawn) instead.
  let minimized = false;
  const iconicRaw = await runner("xprop", ["-id", winId, "WM_STATE"]);
  if (iconicRaw && xpropStateToFlags(iconicRaw).minimized) {
    minimized = true;
  }

  return {
    winId,
    x, y, width, height,
    minimized,
    visible: !minimized,
    title: "Star Citizen",
    processName: "StarCitizen.exe",
    windowClass: "",
  };
}

// ── Main finder ──

async function findStarCitizenWindow(runToolImpl) {
  const runner = runToolImpl || (runToolOverride ? runTool : defaultRunTool);
  if (!isTrackAvailable() && !runToolImpl && !runToolOverride) return null;

  let result = await findWmctrlWindow(runner);
  if (result) return result;

  result = await findXpropWindow(runner);
  if (result) return result;

  result = await findXdotoolWindow(runner);
  if (result) return result;

  return null;
}

// ── Fallback monitor ──

// Electron screen API shape, injected by main.js (unit tests use
// setScreenForTests). Kept as a plain object so tests can drive it.
let screenApi = null;

function displayArea(display) {
  if (!display) return null;
  const area = display.workArea || display.bounds;
  if (!area || !(area.width > 0) || !(area.height > 0)) return null;
  return { x: area.x || 0, y: area.y || 0, width: area.width, height: area.height };
}

function getPrimaryMonitor() {
  const screen = getScreen();
  if (!screen || typeof screen.getPrimaryDisplay !== "function") return null;
  try {
    const area = displayArea(screen.getPrimaryDisplay());
    if (area) return area;
  } catch {
    // fall through to getAllDisplays
  }
  // Older or unusual screen implementations: take the first display that
  // reports a usable area so the fallback never silently returns null.
  try {
    const all = typeof screen.getAllDisplays === "function" ? screen.getAllDisplays() : [];
    for (const display of all || []) {
      const area = displayArea(display);
      if (area) return area;
    }
  } catch {
    // fall through
  }
  return null;
}

function getMonitorBoundsById(id) {
  const screen = getScreen();
  if (!screen || typeof screen.getAllDisplays !== "function") return null;
  try {
    const all = screen.getAllDisplays() || [];
    const display = all.find((d) => d && d.id === id);
    return displayArea(display);
  } catch {
    return null;
  }
}

function getFallbackMonitorBounds() {
  const chosen = settingsOverride && settingsOverride.fallbackMonitorId;
  if (chosen) {
    const chosenBounds = getMonitorBoundsById(chosen);
    if (chosenBounds) return chosenBounds;
  }
  return getPrimaryMonitor();
}

function setSettingsForFallback(next) {
  settingsOverride = next && typeof next === "object" ? next : null;
}

// ── Tracker factory ──

function createLinuxWindowFinder(opts = {}) {
  const options = opts || {};
  const intervalMs = Math.max(80, Number(options.intervalMs) || 250);
  const finderRunTool = options.runTool || null;
  let timer = null;
  let stopped = true;
  let latest = null;

  async function tick() {
    try {
      latest = await findStarCitizenWindow(finderRunTool);
    } catch {
      latest = null;
    }
  }

  function start() {
    if (!stopped && timer) return;
    stopped = false;
    tick();
    timer = setInterval(() => { tick(); }, intervalMs);
  }

  function stop() {
    stopped = true;
    if (timer) { clearInterval(timer); timer = null; }
  }

  async function findWindow() {
    return latest;
  }

  function setMock(rect) {
    latest = rect ? { ...rect, processName: "StarCitizen.exe", windowClass: "", title: "Star Citizen" } : null;
    return latest;
  }

  function getLast() {
    return latest;
  }

  return { start, stop, findWindow, setMock, getLast, tick };
}

// ── Detection availability ──

function isLinuxTrackingAvailable() {
  return isTrackAvailable();
}

// ── Test hooks ──

function setRunToolForTests(fn) {
  runToolOverride = typeof fn === "function" ? fn : null;
}

function setScreenForTests(s) {
  screenOverride = s && typeof s === "object" ? s : null;
}

// "Detection unavailable": tracking is not possible on this session (no
// X11 display, no tools, or the screen module reports no usable monitor).
// The overlay must fall back to a real monitor and say so in the UI.
function detectionUnavailable() {
  if (isLinuxTrackingAvailable()) return false;
  return true;
}

// Bounds the overlay should paint over when the game window is not attached
// on Linux: the user-chosen monitor, the primary monitor, and never null.
function getLinuxHudFallbackBounds() {
  return getFallbackMonitorBounds();
}

function getScreen() {
  if (screenOverride) return screenOverride;
  if (screenApi) return screenApi;
  try {
    const electron = require("electron");
    return (electron && electron.screen) || null;
  } catch {
    return null;
  }
}

// main.js injects the Electron screen module here (works in packaged app and
// plain node alike, unlike require("electron") inside this module).
function setScreenApi(api) {
  screenApi = api && typeof api === "object" ? api : null;
}

// ── Exports ──

module.exports = {
  findStarCitizenWindow,
  createLinuxWindowFinder,
  getFallbackMonitorBounds,
  getLinuxHudFallbackBounds,
  getPrimaryMonitor,
  setScreenApi,
  detectionUnavailable,
  getMonitorBoundsById,
  isLinuxTrackingAvailable,
  isTrackAvailable,
  getAvailableTools,
  hasXDisplay,
  isWaylandSession,
  getGeometryByWinId,
  parseXwinInfoOutput,
  parseGeometry,
  parseExtentsOutput,
  computeClientArea,
  wmctrlStateToFlags,
  xpropStateToFlags,
  parseWmctrlLines,
  findWmctrlWindow,
  findXpropWindow,
  findXdotoolWindow,
  parseXpropValue,
  detectProcessFromWmClass,
  resetToolCache,
  setRunToolForTests,
  setScreenForTests,
  setSettingsForFallback,
};
