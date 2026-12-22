// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Pure helpers for attaching the in-game HUD to Star Citizen.
 * Electron-free so node can unit-test geometry, matching, and hotkey migration.
 *
 * Classic Overlay windows, including the main window, are normal opaque
 * desktop windows (clickable, focusable). Click-through, ignore-mouse, and
 * a transparent always-on-top layer belong only to the in-game HUD (play =
 * always click-through; editor hotkey for interaction).
 *
 * clickThroughHotkey used to toggle main-window click-through (historical
 * default CommandOrControl+Shift+S). That accelerator now belongs only to
 * HUD editor mode. A customized clickThroughHotkey becomes hudEditorHotkey
 * when the user has not already set one. Retired clickThrough is dropped.
 *
 * Game-window following on Windows is HWND poll. On Linux (ticket 1003) the
 * same follow exists via X11 tools (wmctrl/xprop/xdotool) under XWayland and
 * Wine/Proton. If X11 tracking is unavailable the overlay falls back to a
 * chosen monitor (or the primary one) and says so in Options.
 */

const OLD_CLICK_THROUGH_HOTKEY = "CommandOrControl+Shift+S";
const HUD_EDITOR_HOTKEY = "CommandOrControl+Shift+S";
const DEFAULT_FEED_TTL_MS = 3 * 60 * 1000;
const FEED_TTL_OPTIONS = [
  { id: 8000, label: "8 seconds" },
  { id: 60 * 1000, label: "1 minute" },
  { id: 3 * 60 * 1000, label: "3 minutes" },
  { id: 5 * 60 * 1000, label: "5 minutes" },
  { id: 10 * 60 * 1000, label: "10 minutes" },
];

// The real Star Citizen game window class, as reported by GetClassName for
// the StarCitizen.exe main window. Title is only a secondary signal and may
// never match on its own: browsers, wikis and launchers also carry "Star
// Citizen" in their titles.
const GAME_WINDOW_CLASS = "SDL_app";

function isStarCitizenWindow(row) {
  if (!row || typeof row !== "object") return false;
  const proc = String(row.processName || row.exe || row.process || "").replace(/\\/g, "/").toLowerCase();
  const base = proc.split("/").pop();
  if (base === "starcitizen.exe" || base === "starcitizen") return true;
  // Known non-game processes never match, even with a game-looking title.
  if (/^(chrome|msedge|firefox|opera|brave|vivaldi|edge)\.exe$/.test(base)) return false;
  const cls = String(row.windowClass || "").trim().toLowerCase();
  if (cls && (cls === GAME_WINDOW_CLASS.toLowerCase() || cls.includes("starcitizen"))) return true;
  // Title alone is not a match. It is only a secondary signal together with
  // the game window class (checked above). Browsers, wikis and launchers are
  // rejected even when their title contains "Star Citizen".
  return false;
}

function clampFeedTtl(ms) {
  const n = Number(ms);
  const allowed = FEED_TTL_OPTIONS.map((item) => item.id);
  if (allowed.includes(n)) return n;
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_FEED_TTL_MS;
  const nearest = allowed.reduce((best, id) => (
    Math.abs(id - n) < Math.abs(best - n) ? id : best
  ), allowed[0]);
  return nearest;
}

function hudAttachSupported(platform) {
  const os = platform == null ? process.platform : platform;
  if (os === "win32") return true;
  if (os === "linux") {
    try {
      const { isLinuxTrackingAvailable } = require("./linux-game-window");
      return isLinuxTrackingAvailable();
    } catch {
      return false;
    }
  }
  return false;
}

function hudOverlaySupported(platform) {
  const os = platform == null ? process.platform : platform;
  return os === "win32" || os === "linux";
}

function hudAttachHint(platform) {
  if (hudAttachSupported(platform)) return "";
  if (hudOverlaySupported(platform)) {
    const os = platform == null ? process.platform : platform;
    if (os === "linux") {
      try {
        const { isLinuxTrackingAvailable } = require("./linux-game-window");
        if (isLinuxTrackingAvailable()) {
          return ""; // X11/XWayland tracking is available, will follow the game window.
        }
        return "Window tracking is not available on this system (no X11 display or X11 tools installed). The overlay will use your chosen monitor, or the primary monitor by default, and say so in Options. Install wmctrl, xprop, or xdotool for automatic window detection on X11/XWayland (including Wine/Proton).";
      } catch {
        return "";
      }
    }
    return "";
  }
  return "In-game HUD is not supported on this platform. Classic Overlay (contacts, search, settings, feed, NAVCOM-ID) still works.";
}

function clampHudEnabled(enabled, platform) {
  return Boolean(enabled) && hudOverlaySupported(platform);
}

function migrateHudSettings(parsed, platform) {
  const src = parsed && typeof parsed === "object" ? parsed : {};
  const storedClick = Object.prototype.hasOwnProperty.call(src, "clickThroughHotkey")
    ? String(src.clickThroughHotkey || "")
    : null;
  const storedEditor = Object.prototype.hasOwnProperty.call(src, "hudEditorHotkey")
    ? String(src.hudEditorHotkey || "")
    : null;

  let hudEditorHotkey;
  if (storedEditor) {
    hudEditorHotkey = storedEditor;
  } else if (storedClick && storedClick !== OLD_CLICK_THROUGH_HOTKEY) {
    hudEditorHotkey = storedClick;
  } else {
    hudEditorHotkey = HUD_EDITOR_HOTKEY;
  }

  return {
    hudEnabled: clampHudEnabled(src.hudEnabled, platform),
    hudEditorHotkey,
    hudFeedTtlMs: clampFeedTtl(src.hudFeedTtlMs),
    hudLayout: src.hudLayout && typeof src.hudLayout === "object" ? src.hudLayout : null,
    // 0.1.137 (ticket 1008): per-resolution layout book. The single fractional
    // hudLayout above stays the fallback; keyed layouts are merged in by the
    // caller (main.js) on load.
    hudLayoutByKey: src.hudLayoutByKey && typeof src.hudLayoutByKey === "object"
      ? src.hudLayoutByKey
      : null,
  };
}

// 0.1.137 (ticket 1008): per-resolution layout keys. The layout is keyed by
// the game-window client area (the actual canvas: physical-pixel rect on
// win32, DIP rect elsewhere) together with an optional monitor/display id
// when the tracker already has one. Position stays the in-key representation:
// fractions of the host rect. A key is a short, collision-free string made
// only of display id, width and height; no position and no host names.
function layoutKeyFromRect(rect, displayId) {
  if (!rect) return "";
  const width = Math.round(Number(rect.width) || 0);
  const height = Math.round(Number(rect.height) || 0);
  if (width < 1 || height < 1) return "";
  const id = Number(displayId);
  const prefix = Number.isInteger(id) && id > 0 ? `d${id}:` : "";
  return `${prefix}${width}x${height}`;
}

// The layout key for a tracker/hud-state payload. Prefers the client area
// (the real game canvas); falls back to the full window rect. Returns ""
// when the game is detached or has no usable rect.
function layoutKeyFromPayload(payload) {
  if (!payload || !payload.attached) return "";
  const rect = payload.clientArea || payload.bounds;
  return layoutKeyFromRect(rect, payload.displayId);
}

// Validation for layout keys, exported so main.js and the unit tests share
// exactly one definition (the original key regex missed the display-id
// colon and silently dropped every "dN:WxH" key). A key is an optional
// display id plus the client-area width x height, e.g. "d2:2560x1440" or
// "1920x1080". Anything else is rejected.
// The display-id part allows up to 16 digits: Electron display ids are
// routinely 10+ digits on real installs (e.g. the Windows monitor id used
// by the fallback monitor), and layoutKeyFromRect must never emit a key
// this normalizer rejects. The length cap is sized so it never rejects a
// key the regex accepts (worst case d + 16 digits + colon + 6x6 digits + x
// = 32).
const HUD_LAYOUT_KEY_MAX = 32;
const HUD_LAYOUT_KEY_RE = /^(d[1-9]\d{0,15}:)?[1-9]\d{0,5}x[1-9]\d{0,5}$/;

function normalizeHudLayoutKey(key) {
  const raw = String(key == null ? "" : key).trim();
  if (!raw || raw.length > HUD_LAYOUT_KEY_MAX) return "";
  if (!HUD_LAYOUT_KEY_RE.test(raw)) return "";
  return raw;
}

// Normalize a whole per-resolution layout book: keep only valid keys and
// layouts (serialized fractional items); drop everything else so a corrupt
// book can never break the overlay.
function normalizeHudLayoutByKey(book, hudLayout) {
  const layoutMod = hudLayout && typeof hudLayout.normalizeLayout === "function"
    ? hudLayout
    : null;
  const out = {};
  const src = book && typeof book === "object" ? book : {};
  for (const rawKey of Object.keys(src)) {
    const key = normalizeHudLayoutKey(rawKey);
    if (!key) continue;
    const layout = src[rawKey];
    if (!layout || typeof layout !== "object" || !Array.isArray(layout.items)) continue;
    out[key] = layoutMod
      ? layoutMod.serializeLayout(layoutMod.normalizeLayout(layout))
      : layout;
  }
  return out;
}

function roundRect(rect) {
  if (!rect) return null;
  const x = Math.round(Number(rect.x));
  const y = Math.round(Number(rect.y));
  const width = Math.round(Number(rect.width));
  const height = Math.round(Number(rect.height));
  if (![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1) return null;
  return { x, y, width, height };
}

function rectsEqual(a, b, epsilon) {
  const eps = epsilon == null ? 1 : Number(epsilon);
  const left = roundRect(a);
  const right = roundRect(b);
  if (!left && !right) return true;
  if (!left || !right) return false;
  return Math.abs(left.x - right.x) <= eps
    && Math.abs(left.y - right.y) <= eps
    && Math.abs(left.width - right.width) <= eps
    && Math.abs(left.height - right.height) <= eps;
}

function scaleRectToDip(physical, scaleFactor) {
  const s = Number(scaleFactor);
  const scale = Number.isFinite(s) && s > 0 ? s : 1;
  const rect = roundRect(physical);
  if (!rect) return null;
  return roundRect({
    x: rect.x / scale,
    y: rect.y / scale,
    width: rect.width / scale,
    height: rect.height / scale,
  });
}

function normalizeFound(found) {
  if (!found) return { attached: false, bounds: null, hwnd: "", minimized: false };
  // 0.1.138 (ticket 1072): when geometry is unavailable (Linux xprop without
  // xwininfo, geometryKnown === false) a found, non-minimized window stays
  // attached over the fallback monitor bounds. It is never read as
  // minimized just because the geometry could not be read. normalizeFound
  // never returns a truthy attached with null bounds: main.js checks
  // attached && bounds before moving the overlay window.
  const geometryUnknown = found.geometryKnown === false;
  if (found.minimized) {
    return {
      attached: false,
      bounds: null,
      hwnd: String(found.hwnd || ""),
      minimized: true,
    };
  }
  if (found.visible === false && !geometryUnknown) {
    return {
      attached: false,
      bounds: null,
      hwnd: String(found.hwnd || ""),
      minimized: false,
    };
  }
  const bounds = roundRect(found);
  if (!bounds) {
    return {
      attached: false,
      bounds: null,
      hwnd: String(found.hwnd || ""),
      minimized: false,
      // A geometry-unknown Linux window (xprop without xwininfo) is still
      // a present game: the overlay paints it over the fallback monitor
      // instead of hiding it (ticket 1072).
      geometryUnknown: geometryUnknown ? true : undefined,
    };
  }
  const result = {
    attached: true,
    bounds,
    hwnd: String(found.hwnd || ""),
    minimized: false,
  };
  // Carry client-area through (present only on win32, in physical pixels).
  if (found.clientArea && typeof found.clientArea === "object") {
    const ca = roundRect(found.clientArea);
    if (ca) result.clientArea = ca;
  }
  // 0.1.137 (ticket 1008): carry an optional monitor/display id through so
  // the layout key can include it. Present only when the finder knows the
  // display id of the game window (Linux X11); the id is a small positive
  // integer, never a monitor name or address.
  const displayId = Number(found.displayId);
  if (Number.isInteger(displayId) && displayId > 0) result.displayId = displayId;
  return result;
}

function hudSyncPayload(found, previousBounds) {
  const next = normalizeFound(found);
  return {
    ...next,
    changed: next.attached
      ? !rectsEqual(previousBounds, next.bounds)
      : Boolean(previousBounds),
  };
}

function boundsKey(state) {
  // 0.1.138 (ticket 1072): a geometry-unknown Linux window (xprop without
  // xwininfo) is a distinct state from plain detached: keep it stable so the
  // overlay does not flip between fallback painting and hiding.
  if (state && state.geometryUnknown && !state.attached) return "geometry-unknown";
  if (!state || !state.attached || !state.bounds) return "detached";
  const b = state.bounds;
  return `${state.hwnd || ""}:${b.x},${b.y},${b.width},${b.height}`;
}

function createWindowTracker(opts) {
  const options = opts || {};
  const intervalMs = Math.max(80, Number(options.intervalMs) || 250);
  let timer = null;
  let last = normalizeFound(null);
  let mock = null;
  let stopped = true;

  async function tick() {
    let found = mock;
    if (!found && typeof options.findWindow === "function") {
      try {
        found = await options.findWindow();
      } catch {
        found = null;
      }
    }
    const payload = hudSyncPayload(found, last.attached ? last.bounds : null);
    const key = boundsKey(payload);
    if (key === boundsKey(last)) return last;
    last = {
      attached: payload.attached,
      bounds: payload.bounds,
      hwnd: payload.hwnd,
      minimized: payload.minimized,
      clientArea: payload.clientArea,
      displayId: payload.displayId,
      geometryUnknown: payload.geometryUnknown,
    };
    if (typeof options.onChange === "function") options.onChange({ ...last, changed: true });
    return last;
  }

  return {
    start() {
      if (!stopped && timer) return;
      stopped = false;
      tick();
      timer = setInterval(() => { tick(); }, intervalMs);
    },
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
    },
    setMock(rect) {
      mock = rect ? { ...rect, hwnd: String(rect.hwnd || "mock") } : null;
      return tick();
    },
    getLast() {
      return last;
    },
    tick,
  };
}

// 0.1.137 (ticket 1004): waiting flags. The overlay hides while the game is
// missing or minimized, and the control-panel chip says "Waiting for Star
// Citizen" while enabled. Fallback (no window attach possible on this
// session, e.g. Linux without X11 tracking) is never waiting: the overlay
// paints over the chosen monitor and says so instead.
function gameWaitingFlags(state, attachOk) {
  const attached = Boolean(state && state.attached);
  // 0.1.138 (ticket 1072): a geometry-unknown Linux window (xprop found the
  // game, geometry unreadable) is a present game: never waiting, paints over
  // the fallback monitor.
  const geometryUnknown = Boolean(state && state.geometryUnknown);
  const fallback = attachOk === false || geometryUnknown;
  if (attached) return { waiting: false, fallback };
  if (fallback) return { waiting: false, fallback: true };
  return { waiting: true, fallback: false };
}

// 0.1.138 (ticket 1070): is the game process/window actually running? The
// name reader on Wayland must not open the portal share dialog while the game
// is closed. "Running" is the tracker seeing an attached game window; when
// the tracker has never seen one (no window tracking on this session), the
// signal is unknown and treated as running so no platform is gated out.
function gameRunningSignal(state, attachOk) {
  if (attachOk === false) return { known: false, running: true };
  return { known: true, running: Boolean(state && state.attached) };
}

module.exports = {
  OLD_CLICK_THROUGH_HOTKEY,
  HUD_EDITOR_HOTKEY,
  DEFAULT_FEED_TTL_MS,
  FEED_TTL_OPTIONS,
  GAME_WINDOW_CLASS,
  isStarCitizenWindow,
  clampFeedTtl,
  hudAttachSupported,
  hudOverlaySupported,
  hudAttachHint,
  clampHudEnabled,
  migrateHudSettings,
  roundRect,
  rectsEqual,
  scaleRectToDip,
  normalizeFound,
  hudSyncPayload,
  createWindowTracker,
  gameWaitingFlags,
  gameRunningSignal,
  layoutKeyFromRect,
  layoutKeyFromPayload,
  HUD_LAYOUT_KEY_MAX,
  normalizeHudLayoutKey,
  normalizeHudLayoutByKey,
};
