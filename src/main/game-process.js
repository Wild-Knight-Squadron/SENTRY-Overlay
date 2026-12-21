// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Linux game-presence helper (ticket 1072 / BUG-138-05).
 *
 * A tool-independent signal for "is Star Citizen running": scan /proc for a
 * process whose command line names StarCitizen (the Wine/Proton process on
 * Linux, StarCitizen.exe on the command line). Works on native Wayland and
 * XWayland alike and needs no X11 tools, so the overlay can hide when the
 * game closes and show again when it relaunches even where window tracking
 * is unavailable.
 *
 * The same helper is shared with the capture restart logic (ticket 1070):
 * one isGameRunning() plus one change event, never two independent scans.
 */

const fs = require("fs");

const DEFAULT_PROC_DIR = "/proc";
const GAME_PROC_RE = /starcitizen/i;

function readCmdline(pid, procDir) {
  try {
    const raw = fs.readFileSync(procDir + "/" + pid + "/cmdline", "utf8");
    return raw.replace(/\u0000/g, " ").trim();
  } catch {
    return "";
  }
}

function isGamePid(pid, procDir) {
  const cmdline = readCmdline(pid, procDir);
  return GAME_PROC_RE.test(cmdline);
}

// Scan /proc for a StarCitizen process. Cheap: one readdir plus one small
// read per numeric directory. Returns true when at least one matches.
function isGameRunning(procDir) {
  const dir = procDir || DEFAULT_PROC_DIR;
  let entries = null;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return false;
  }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    if (isGamePid(name, dir)) return true;
  }
  return false;
}

// Poll the game process at a fixed interval and fire onChange when the
// running/not-running state flips. The first state is reported without
// waiting a full interval, so a game that is already gone hides the overlay
// immediately. Returns a controller with start/stop/isRunning/lastFlipAt.
function createGamePresence(opts = {}) {
  const options = opts || {};
  const intervalMs = Math.max(250, Number(options.intervalMs) || 1000);
  // procDir may be a fixed string (tests) or a getter (tests that swap the
  // fake /proc tree while polling).
  const procDirGet = typeof options.procDir === "function"
    ? options.procDir
    : () => options.procDir || null;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  let timer = null;
  let running = false;
  let started = false;
  let lastFlipAt = 0;

  function poll() {
    const next = isGameRunning(procDirGet());
    if (next === running) return running;
    running = next;
    lastFlipAt = now();
    if (typeof options.onChange === "function") {
      try { options.onChange(running); } catch { /* listener errors never break the poll */ }
    }
    return running;
  }

  function start() {
    if (started && timer) return;
    started = true;
    // Report the current state right away, then keep polling.
    poll();
    timer = setInterval(poll, intervalMs);
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  function stop() {
    started = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function isRunning() {
    return running;
  }

  function lastFlip() {
    return lastFlipAt;
  }

  return { start, stop, isRunning, poll, lastFlip };
}

module.exports = {
  isGameRunning,
  isGamePid,
  createGamePresence,
};
