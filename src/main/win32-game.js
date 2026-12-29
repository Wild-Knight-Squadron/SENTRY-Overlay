// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Windows HWND tracker for StarCitizen.exe (method : external process).
 * No injection, no Present hook. Polls GetWindowRect via a long-lived PowerShell
 * helper so CI on Linux never needs the game (inject findWindow in tests).
 */

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const { isStarCitizenWindow, roundRect } = require("./game-window");

const SCRIPT = path.join(__dirname, "star-citizen-window.ps1");

function parseTrackerLine(line) {
  const text = String(line || "").trim();
  if (!text) return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || data.ok === false) return null;
  const bounds = roundRect(data);
  if (!bounds) return null;
  const row = {
    hwnd: String(data.hwnd || ""),
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    visible: data.visible !== false,
    minimized: Boolean(data.minimized),
    foreground: data.foreground !== false,
    processName: String(data.processName || ""),
    title: String(data.title || ""),
    windowClass: String(data.windowClass || ""),
  };
  if (data.clientArea && typeof data.clientArea === "object") {
    const ca = roundRect(data.clientArea);
    if (ca) row.clientArea = ca;
  }
  if (!isStarCitizenWindow(row)) return null;
  return row;
}

function createWin32Finder(opts) {
  const options = opts || {};
  const platform = options.platform || process.platform;
  if (platform !== "win32") {
    return {
      start() {},
      stop() {},
      findWindow: async () => null,
    };
  }

  let child = null;
  let latest = null;
  let buffer = "";

  function handleChunk(chunk) {
    buffer += String(chunk || "");
    const parts = buffer.split(/\r?\n/);
    buffer = parts.pop() || "";
    for (const line of parts) {
      const parsed = parseTrackerLine(line);
      latest = parsed;
    }
  }

  function start() {
    if (child) return;
    const exe = options.powershellPath || "powershell.exe";
    const script = options.scriptPath || SCRIPT;
    if (!options.allowMissingScript) {
      try { fs.accessSync(script); } catch { return; }
    }
    const spawnFn = options.spawn || spawn;
    child = spawnFn(exe, [
      "-NoProfile",
      "-STA",
      "-ExecutionPolicy", "Bypass",
      "-File", script,
      String(Math.max(80, Number(options.intervalMs) || 250)),
    ], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (child && child.stdout) child.stdout.setEncoding("utf8");
    if (child && child.stdout) child.stdout.on("data", handleChunk);
    if (child && child.stderr) child.stderr.resume();
    if (child) {
      child.on("exit", () => { child = null; });
      child.on("error", () => { child = null; });
    }
  }

  function stop() {
    if (!child) return;
    try { child.kill(); } catch { /* ignore */ }
    child = null;
    buffer = "";
  }

  async function findWindow() {
    return latest;
  }

  return { start, stop, findWindow, parseLine: parseTrackerLine, _handleChunk: handleChunk };
}

module.exports = {
  parseTrackerLine,
  createWin32Finder,
};
