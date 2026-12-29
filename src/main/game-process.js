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

// ── Self-exclusion ──

// The process running this scan is the SENTRY overlay itself. Its own
// process tree (self, ancestors, descendants) must never count as the game:
// an install path or launch argument that names Star Citizen would make the
// scan self-match and report the game as running all the time (ticket 1423 /
// issue 29). The real tree is read from the real /proc, never from a
// fake procDir.
let selfPidsOverride = null;
let selfPidsCache = null;

function readProcField(file, field) {
  try {
    const raw = fs.readFileSync(file, "utf8");
    const m = raw.match(new RegExp("^" + field + ":(\\s*\\d+)\\s*$", "m"));
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

function ownProcessTree() {
  if (selfPidsOverride) return selfPidsOverride;
  if (selfPidsCache) return selfPidsCache;
  const set = new Set();
  try {
    if (process.pid) set.add(String(process.pid));
    // Ancestors: follow the PPid chain up to init (or a cycle).
    let ppid = readProcField("/proc/self/status", "PPid");
    let guard = 0;
    while (ppid && ppid !== "0" && !set.has(ppid) && guard < 64) {
      set.add(ppid);
      const next = readProcField("/proc/" + ppid + "/status", "PPid");
      if (!next || next === "0" || next === ppid) break;
      ppid = next;
      guard += 1;
    }
    // Descendants: follow the /proc/<pid>/task/<pid>/children fan-out.
    const queue = Array.from(set);
    let scanned = 0;
    while (queue.length && scanned < 4096) {
      const pid = queue.shift();
      scanned += 1;
      let children = "";
      try {
        children = fs.readFileSync(
          "/proc/" + pid + "/task/" + pid + "/children", "utf8").trim();
      } catch {
        continue;
      }
      for (const child of children.split(/\s+/)) {
        if (child && !set.has(child)) {
          set.add(child);
          queue.push(child);
        }
      }
    }
  } catch {
    // Keep whatever was collected; a partial tree is still safer than none.
  }
  selfPidsCache = set;
  return set;
}

function isSelfPid(pid) {
  return ownProcessTree().has(String(pid));
}

// Test hook: pin the own-process set explicitly (or clear it).
function setSelfPidsForTests(set) {
  selfPidsOverride = set && typeof set.has === "function" ? set : null;
  selfPidsCache = null;
}

function readCmdline(pid, procDir) {
  try {
    const raw = fs.readFileSync(procDir + "/" + pid + "/cmdline", "utf8");
    return raw.replace(/\u0000/g, " ").trim();
  } catch {
    return "";
  }
}

function isGamePid(pid, procDir) {
  // The scanner's own tree is never the game, whatever its cmdlines say.
  if (isSelfPid(pid)) return false;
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
  let reported = false;
  let lastFlipAt = 0;

  function poll() {
    const next = isGameRunning(procDirGet());
    // The first state is always reported, even when it equals the initial
    // false: main.js hides the overlay only on an explicit "not running"
    // report, so a game that has never run since the scan started must be
    // reported as gone at once (ticket 1423 / issue 29).
    if (!reported || next !== running) {
      reported = true;
      running = next;
      lastFlipAt = now();
      if (typeof options.onChange === "function") {
        try { options.onChange(running); } catch { /* listener errors never break the poll */ }
      }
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
  ownProcessTree,
  isSelfPid,
  setSelfPidsForTests,
};
