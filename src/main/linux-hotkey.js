// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.138 (ticket 1071): pure policy for entering overlay interact (config)
 * mode on Linux, where Electron globalShortcut is an X11 grab that only sees
 * keys while an X11 window has focus (KDE Wayland forwards modifier keys to
 * XWayland clients only when eavesdropping is enabled).
 *
 * Priority:
 * 1. Wayland session with the xdg-desktop-portal GlobalShortcuts
 * implementation present -> register through the portal (the desktop
 * shows and owns the binding); Activated events toggle the mode.
 * 2. Otherwise (X11 session, or Wayland without the portal) -> keep the
 * Electron globalShortcut X11 grab as the best effort and report that
 * the desktop hotkey is unavailable so the control panel can show a
 * one-line hint pointing at the Options Overlay Configuration tab / CLI trigger.
 *
 * No global keyboard input is ever read by this module; the portal path only
 * reacts to Activated signals it owns.
 */

const PORTAL_SHORTCUTS_IFACE = "org.freedesktop.portal.GlobalShortcuts";
const PORTAL_SHORTCUTS_PATH = "/org/freedesktop/portal/desktop";
const PORTAL_DESKTOP_NAME = "org.freedesktop.portal.Desktop";
const PORTAL_SESSION_IFACE = "org.freedesktop.portal.Session";
const PORTAL_REQUEST_IFACE = "org.freedesktop.portal.Request";

function isWayland(env) {
  const e = env && typeof env === "object" ? env : {};
  return String(e.XDG_SESSION_TYPE || "") === "wayland";
}

function pickHotkeyBackend(env, hasPortal) {
  if (!isWayland(env)) return "x11-shortcut";
  if (hasPortal) return "portal-global-shortcuts";
  return "x11-shortcut";
}

function describeHotkeyHint(backend) {
  if (backend === "portal-global-shortcuts") {
    return { backend, hint: "" };
  }
  return {
    backend: "x11-shortcut",
    hint: "Desktop hotkey unavailable here: on Wayland the system may not deliver the combo. Use the Overlay Configuration tab in Options, or start the Overlay again with --toggle-config-mode.",
  };
}

// 0.1.138 (ticket 1071 supervisor correction): convert an Electron
// accelerator (CommandOrControl+Shift+S) to the xdg-desktop-portal
// GlobalShortcuts trigger format (CTRL+SHIFT+s). Modifiers map to the XDG
// tokens CTRL / ALT / SHIFT / SUPER and are emitted in that canonical order;
// a single-letter key is lowercased, F-keys and other keys pass through.
// Returns null when the accelerator has no recognised modifier or no key, so
// the caller never binds a malformed trigger.
const XDG_MOD_ORDER = ["CTRL", "ALT", "SHIFT", "SUPER"];
const XDG_MOD_MAP = {
  control: "CTRL",
  ctrl: "CTRL",
  commandorcontrol: "CTRL",
  alt: "ALT",
  option: "ALT",
  altgr: "ALT",
  shift: "SHIFT",
  super: "SUPER",
  cmd: "SUPER",
  meta: "SUPER",
  command: "SUPER",
};

function accelToXdgTrigger(accel) {
  const raw = String(accel || "").trim();
  if (!raw) return null;
  const parts = raw.split("+").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null; // a global trigger needs a modifier + key
  const mods = new Set();
  let key = "";
  for (let i = 0; i < parts.length; i += 1) {
    const token = parts[i];
    const isLast = i === parts.length - 1;
    if (isLast && !XDG_MOD_MAP[token.toLowerCase()]) {
      key = token;
      continue;
    }
    const mod = XDG_MOD_MAP[String(token).toLowerCase()];
    if (!mod) return null; // unknown modifier: never guess
    mods.add(mod);
  }
  if (!key) return null; // modifier-only accelerator
  if (!/^[A-Za-z0-9]$/.test(key) && !/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) {
    // Keep other key names as written (e.g. Space, Insert, Numpad0).
    key = String(key);
  } else if (/^[A-Za-z]$/.test(key)) {
    key = key.toLowerCase();
  }
  const ordered = XDG_MOD_ORDER.filter((m) => mods.has(m));
  if (!ordered.length) return null;
  return [...ordered, key].join("+");
}

// Pure token builder for the portal handle_token / session_handle_token
// options: deterministic per (kind, seq) so tests can assert exact tokens.
function buildPortalHandleToken(kind, seq) {
  const k = String(kind || "").replace(/[^A-Za-z0-9_]/g, "") || "tok";
  const n = Number.isInteger(seq) && seq >= 0 ? seq : 0;
  return `sentry_overlay_${k}_${n}`;
}

// CreateSession(a{sv} options) options: handle_token identifies the request,
// session_handle_token identifies the session handle in the Response results.
// Pure data: main.js performs the D-Bus call via dbus-next.
function buildPortalCreateSessionOptions(options) {
  const o = options && typeof options === "object" ? options : null;
  if (!o) return null;
  const out = {};
  const appId = String(o.appId || "").trim();
  const handleToken = String(o.handleToken || "").trim();
  const sessionHandleToken = String(o.sessionHandleToken || "").trim();
  if (!handleToken && !sessionHandleToken) return null;
  if (appId) out.app_id = appId;
  if (handleToken) out.handle_token = handleToken;
  if (sessionHandleToken) out.session_handle_token = sessionHandleToken;
  return out;
}

// BindShortcuts(o session_handle, a(sa{sv}) shortcuts, s parent_window,
// a{sv} options) arguments as an array, ready to spread into the call.
// shortcuts is [[shortcut_id, { description, preferred_trigger }]].
// Returns null for invalid input so the caller never has to guard.
function buildPortalBindShortcutsArgs(options) {
  const o = options && typeof options === "object" ? options : null;
  if (!o) return null;
  const sessionHandle = String(o.sessionHandle || "").trim();
  const shortcutId = String(o.shortcutId || "").trim();
  const description = String(o.description || "").trim();
  const preferredTrigger = String(o.preferredTrigger || "").trim();
  if (!sessionHandle || !shortcutId || !description || !preferredTrigger) return null;
  const shortcuts = [[shortcutId, { description, preferred_trigger: preferredTrigger }]];
  const opts = {};
  const appId = String(o.appId || "").trim();
  const handleToken = String(o.handleToken || "").trim();
  if (appId) opts.app_id = appId;
  if (handleToken) opts.handle_token = handleToken;
  return [sessionHandle, shortcuts, "", opts];
}

// org.freedesktop.portal.Request Response(u code, a{sv} results): normalise
// the emitted signal arguments to { code, results }, or null when the shape
// is wrong. code 0 means the call succeeded.
function parsePortalResponse(args) {
  const list = Array.isArray(args) ? args : [];
  if (typeof list[0] !== "number") return null;
  const code = Number(list[0]);
  if (!Number.isInteger(code)) return null;
  const results = list[1] && typeof list[1] === "object" ? list[1] : {};
  return { code, results };
}

// The Activated signal is Activated(o session_handle, s shortcut_id, t
// timestamp, a{sv} options). Returns the shortcut id when BOTH the session
// handle and the shortcut id match ours, else null (foreign session or
// foreign id is ignored). body is the signal arguments as an array.
function parsePortalActivated(body, expectedSession, shortcutId) {
  if (!Array.isArray(body) || body.length < 2) return null;
  const session = String(body[0] || "");
  const id = String(body[1] || "");
  if (!expectedSession || session !== String(expectedSession)) return null;
  if (shortcutId && id !== String(shortcutId)) return null;
  return id || null;
}

// 0.1.138 (ticket 1071 supervisor correction): the X11 globalShortcut grab
// and the portal Activated binding can BOTH see one keypress when the game
// runs under XWayland (Star Citizen), toggling config mode twice (net no
// change). overlayHotkeyHandler therefore ignores any trigger that arrives
// within this window of the previous accepted trigger. The portal binding is
// owned by the desktop; the X11 grab stays registered as the immediate
// fallback while the probe resolves, so the dedupe window is the safety net
// in every state.
const HOTKEY_TRIGGER_DEDUPE_MS = 300;

// Pure decision: given the epoch ms of this trigger and of the previous
// ACCEPTED trigger (null = none yet), decide whether to accept it.
// Returns { accept, reason }. Never throws on junk input.
function shouldAcceptHotkeyTrigger(options) {
  const o = options && typeof options === "object" ? options : {};
  const now = Number(o.now);
  const prev = o.prevAt === null || o.prevAt === undefined ? null : Number(o.prevAt);
  if (!Number.isFinite(now) || now < 0) return { accept: false, reason: "bad-time" };
  if (prev !== null && Number.isFinite(prev) && now - prev < HOTKEY_TRIGGER_DEDUPE_MS) {
    return { accept: false, reason: "dedupe-window" };
  }
  return { accept: true, reason: "accepted" };
}

// 0.1.138 (ticket 1071 supervisor correction): compute the portal Request
// object path for a handle_token BEFORE the method call, so the Response
// listener can be subscribed first (the portal may emit Response - and
// destroy the Request object - before a proxy object could be introspected).
// sender is the bus unique name (":1.42") without the leading ":" and with
// "." replaced by "_": buildPortalRequestPath(":1.42", "tok3") ->
// "/org/freedesktop/portal/desktop/request/1_42/tok3". Returns null when
// either part is unusable, so the caller falls back to introspection.
function buildPortalRequestPath(busUniqueName, handleToken) {
  const rawSender = String(busUniqueName || "").trim();
  const rawToken = String(handleToken || "").trim();
  if (!rawSender || !rawToken) return null;
  const sender = rawSender.replace(/^:/, "").replace(/\./g, "_");
  const token = rawToken.replace(/[^A-Za-z0-9_]/g, "");
  if (!sender || !token) return null;
  return `/org/freedesktop/portal/desktop/request/${sender}/${token}`;
}

// 0.1.138 (ticket 1071 supervisor correction): dbus-next unwraps D-Bus
// Variants into { signature, value } objects on received dictionaries, so
// results.session_handle can be a Variant, a plain string, or junk. Return
// the underlying string or "". Never throws.
function unwrapPortalVariant(value) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof value.value === "string") {
    return value.value;
  }
  return "";
}

// 0.1.138 (ticket 1071 supervisor correction): dbus-next refuses plain
// values for type 'v' (a{sv} dictionaries): every value must be a
// new dbus.Variant(signature, value). These two pure builders return the
// wrapped dictionaries ready to pass into dbus-next method calls. The
// Variant class is injected so the module stays dbus-free for tests that
// only check the wrapping shape.
function wrapVariantMap(plain, VariantCtor) {
  if (typeof VariantCtor !== "function") return null;
  const src = plain && typeof plain === "object" ? plain : null;
  if (!src) return null;
  const out = {};
  for (const key of Object.keys(src)) {
    out[key] = new VariantCtor("s", String(src[key]));
  }
  return out;
}

// Wrap the shortcut details of [[shortcut_id, { description,
// preferred_trigger }]] pairs: each details dictionary becomes
// { description: Variant("s", ...), preferred_trigger: Variant("s", ...) }.
// Returns the wrapped array, or null when the input is not a pair list.
function wrapVariantShortcutPairs(pairs, VariantCtor) {
  if (typeof VariantCtor !== "function") return null;
  if (!Array.isArray(pairs)) return null;
  const out = [];
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const id = String(pair[0] || "");
    const details = pair[1] && typeof pair[1] === "object" ? pair[1] : null;
    if (!id || !details) return null;
    const wrapped = {};
    for (const key of Object.keys(details)) {
      wrapped[key] = new VariantCtor("s", String(details[key]));
    }
    out.push([id, wrapped]);
  }
  return out;
}

function toggleArgFromArgv(argv) {
  const list = Array.isArray(argv) ? argv : [];
  let seen = false;
  for (const raw of list) {
    const value = String(raw || "").trim();
    if (value === "--toggle-config-mode") seen = true;
  }
  return seen;
}

module.exports = {
  PORTAL_SHORTCUTS_IFACE,
  PORTAL_SHORTCUTS_PATH,
  PORTAL_DESKTOP_NAME,
  PORTAL_SESSION_IFACE,
  PORTAL_REQUEST_IFACE,
  isWayland,
  pickHotkeyBackend,
  describeHotkeyHint,
  accelToXdgTrigger,
  buildPortalHandleToken,
  buildPortalCreateSessionOptions,
  buildPortalBindShortcutsArgs,
  parsePortalResponse,
  parsePortalActivated,
  buildPortalRequestPath,
  unwrapPortalVariant,
  wrapVariantMap,
  wrapVariantShortcutPairs,
  toggleArgFromArgv,
  HOTKEY_TRIGGER_DEDUPE_MS,
  shouldAcceptHotkeyTrigger,
};
