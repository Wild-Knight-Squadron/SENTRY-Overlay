// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Frameless window move.
 * Windows: caption drag via user32 (ReleaseCapture + WM_SYSCOMMAND SC_MOVE|HTCAPTION).
 * -webkit-app-region: drag is unreliable with setIgnoreMouseEvents and dense chrome.
 * Linux/mac (and Windows if koffi is missing): cursor-follow drag using screen
 * coordinates. Renderer should call endMove on mouseup. CSS -webkit-app-region
 * remains as a fallback when JS drag is not bound.
 */

const WM_NCLBUTTONDOWN = 0x00A1;
const WM_SYSCOMMAND = 0x0112;
const SC_MOVE = 0xF010;
const HTCAPTION = 2;
const SC_MOVE_CAPTION = SC_MOVE + HTCAPTION;

let ReleaseCapture = null;
let SendMessageW = null;
let cursorDrag = null;

function isWin(platform) {
  const os = platform == null ? process.platform : platform;
  return os === "win32";
}

function load() {
  if (!isWin()) return false;
  if (SendMessageW) return true;
  let koffi;
  try { koffi = require("koffi"); } catch { return false; }
  try {
    const user32 = koffi.load("user32.dll");
    ReleaseCapture = user32.func("int __stdcall ReleaseCapture()");
    SendMessageW = user32.func("intptr __stdcall SendMessageW(uintptr hWnd, uint32 Msg, uintptr wParam, intptr lParam)");
  } catch {
    return false;
  }
  return true;
}

function hwndOf(win) {
  if (!win || typeof win.getNativeWindowHandle !== "function") return 0;
  const buf = win.getNativeWindowHandle();
  if (!buf || !buf.length) return 0;
  try {
    if (buf.length >= 8) return Number(buf.readBigUInt64LE(0));
    return buf.readUInt32LE(0);
  } catch {
    return 0;
  }
}

function cursorDragPosition(origin, startMouse, currentMouse) {
  if (!origin || !startMouse || !currentMouse) return null;
  const ox = Number(origin.x);
  const oy = Number(origin.y);
  const sx = Number(startMouse.x);
  const sy = Number(startMouse.y);
  const cx = Number(currentMouse.x);
  const cy = Number(currentMouse.y);
  if (![ox, oy, sx, sy, cx, cy].every(Number.isFinite)) return null;
  return {
    x: Math.round(ox + (cx - sx)),
    y: Math.round(oy + (cy - sy)),
  };
}

function resolveCursorFn(opts) {
  if (opts && typeof opts.getCursorScreenPoint === "function") return opts.getCursorScreenPoint;
  try {
    const { screen } = require("electron");
    if (screen && typeof screen.getCursorScreenPoint === "function") {
      return () => screen.getCursorScreenPoint();
    }
  } catch {
    /* tests / non-electron */
  }
  return null;
}

function endMove() {
  if (!cursorDrag) return false;
  const timer = cursorDrag.timer;
  const clearFn = cursorDrag.clearIntervalFn || clearInterval;
  cursorDrag = null;
  if (timer != null) {
    try { clearFn(timer); } catch { /* ignore */ }
  }
  return true;
}

function startCursorMove(win, opts) {
  const options = opts || {};
  endMove();
  if (!win || (typeof win.isDestroyed === "function" && win.isDestroyed())) return false;
  if (typeof win.getPosition !== "function" || typeof win.setPosition !== "function") return false;
  const getCursor = resolveCursorFn(options);
  if (!getCursor) return false;
  let startMouse;
  try { startMouse = getCursor(); } catch { return false; }
  if (!startMouse || !Number.isFinite(Number(startMouse.x)) || !Number.isFinite(Number(startMouse.y))) return false;
  let pos;
  try { pos = win.getPosition(); } catch { return false; }
  const originX = Array.isArray(pos) ? Number(pos[0]) : Number(pos && pos.x);
  const originY = Array.isArray(pos) ? Number(pos[1]) : Number(pos && pos.y);
  if (!Number.isFinite(originX) || !Number.isFinite(originY)) return false;
  const state = {
    win,
    originX,
    originY,
    mouseX: Number(startMouse.x),
    mouseY: Number(startMouse.y),
    getCursor,
    clearIntervalFn: options.clearIntervalFn || clearInterval,
  };
  const tick = () => {
    if (!cursorDrag || cursorDrag !== state) return;
    if (typeof state.win.isDestroyed === "function" && state.win.isDestroyed()) {
      endMove();
      return;
    }
    let mouse;
    try { mouse = state.getCursor(); } catch { endMove(); return; }
    const next = cursorDragPosition(
      { x: state.originX, y: state.originY },
      { x: state.mouseX, y: state.mouseY },
      mouse,
    );
    if (!next) return;
    try { state.win.setPosition(next.x, next.y); } catch { endMove(); }
  };
  const startTimer = options.setIntervalFn || setInterval;
  state.timer = startTimer(tick, Math.max(8, Number(options.intervalMs) || 16));
  cursorDrag = state;
  return true;
}

function startWinCaptionMove(win) {
  if (!isWin() || !load()) return false;
  const hwnd = hwndOf(win);
  if (!hwnd) return false;
  try {
    ReleaseCapture();
    SendMessageW(hwnd, WM_SYSCOMMAND, SC_MOVE_CAPTION, 0);
    return true;
  } catch {
    return false;
  }
}

function startMove(win, opts) {
  if (!win || (typeof win.isDestroyed === "function" && win.isDestroyed())) return false;
  if (startWinCaptionMove(win)) return true;
  return startCursorMove(win, opts);
}

module.exports = {
  startMove,
  endMove,
  startCursorMove,
  cursorDragPosition,
  hwndOf,
  isWin,
  WM_NCLBUTTONDOWN,
  WM_SYSCOMMAND,
  SC_MOVE,
  HTCAPTION,
  SC_MOVE_CAPTION,
};
