// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 ticket 1071 supervisor correction (FAIL on head 142d5d8):
// the portal D-Bus path must survive the REAL dbus-next 0.10.2 contract:
// - a{sv} values are Variants: every value passed into CreateSession /
// BindShortcuts options or shortcut details must be wrapped with
// new dbus.Variant("s", value) or the marshaller throws
// "expected a Variant for value".
// - The Response results are Variants too: results.session_handle must
// be unwrapped with .value (plain strings also accepted, for the mock).
// - Subscribe FIRST: the portal can emit the Request Response signal and
// destroy the Request object before a proxy object could be
// introspected. The expected request path is computed from the bus
// unique name (";1.42" style -> strip ":", "." -> "_") plus the
// handle_token, and a low-level bus message handler receives the
// Signal before the method call is made.
// - The spec sequence stays: CreateSession(a{sv}) -> Response
// (results.session_handle) -> BindShortcuts(o, a(sa{sv}), s, a{sv}) ->
// Response code 0; Activated(o session, s id, t ts, a{sv}) matched on
// our session + hud-editor id; Session.Close on accelerator change /
// hudEnabled off / exit.

// The mock below is rebuilt from those signatures and drives the REAL
// registration block sliced out of main.js in a vm. The Variant wrapping
// is additionally proven against the REAL dbus-next marshaller
// (marshallMessage with a Message carrying a serial).

// No real player data, no hostnames, no IPs, no secrets in this file.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const LinuxHotkey = require("../src/main/linux-hotkey");
const dbus = require("dbus-next");
const { marshallMessage } = require("dbus-next/lib/marshall-compat");
const { Message: DbusMessage } = require("dbus-next/lib/message-type");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");

// ─── portal contract constants ───

assert.strictEqual(LinuxHotkey.PORTAL_DESKTOP_NAME, "org.freedesktop.portal.Desktop",
  "portal desktop bus name is exported");
assert.strictEqual(LinuxHotkey.PORTAL_SESSION_IFACE, "org.freedesktop.portal.Session",
  "portal session interface name is exported");
assert.strictEqual(LinuxHotkey.PORTAL_REQUEST_IFACE, "org.freedesktop.portal.Request",
  "portal request interface name is exported");

// ─── Electron accelerator -> XDG trigger format (pure) ───

{
  assert.strictEqual(LinuxHotkey.accelToXdgTrigger("CommandOrControl+Shift+S"), "CTRL+SHIFT+s",
    "the default hotkey becomes CTRL+SHIFT+s");
  assert.strictEqual(LinuxHotkey.accelToXdgTrigger("CommandOrControl+Alt+Shift+K"), "CTRL+ALT+SHIFT+k",
    "modifiers are emitted in canonical order and the key is lowercased");
  assert.strictEqual(LinuxHotkey.accelToXdgTrigger("CTRL+SHIFT+S"), "CTRL+SHIFT+s",
    "an already-converted trigger round-trips");
  assert.strictEqual(LinuxHotkey.accelToXdgTrigger("Super+Shift+E"), "SHIFT+SUPER+e",
    "Super maps to SUPER and keeps canonical order");
  assert.strictEqual(LinuxHotkey.accelToXdgTrigger("CommandOrControl+Shift+F5"), "CTRL+SHIFT+F5",
    "F-keys pass through uppercase");
  assert.strictEqual(LinuxHotkey.accelToXdgTrigger("S"), null,
    "a key without a modifier is not a global trigger");
  assert.strictEqual(LinuxHotkey.accelToXdgTrigger("Shift"), null,
    "a modifier alone is not a trigger");
  assert.strictEqual(LinuxHotkey.accelToXdgTrigger(""), null,
    "an empty accelerator is refused");
  assert.strictEqual(LinuxHotkey.accelToXdgTrigger(null), null,
    "null is refused");
  assert.strictEqual(LinuxHotkey.accelToXdgTrigger("Bogus+Shift+S"), null,
    "an unknown modifier is never guessed");
}

// ─── portal call builders (pure) ───

{
  const opts = LinuxHotkey.buildPortalCreateSessionOptions({
    appId: "sentry-overlay",
    handleToken: "sentry_overlay_bind_1",
    sessionHandleToken: "sentry_overlay_session_1",
  });
  assert.ok(opts && typeof opts === "object", "CreateSession options are built");
  assert.strictEqual(opts.handle_token, "sentry_overlay_bind_1",
    "handle_token identifies the request");
  assert.strictEqual(opts.session_handle_token, "sentry_overlay_session_1",
    "session_handle_token identifies the session handle");
  assert.strictEqual(opts.app_id, "sentry-overlay",
    "app_id is passed");
  assert.strictEqual(LinuxHotkey.buildPortalCreateSessionOptions(null), null,
    "null options yield null");
  assert.strictEqual(LinuxHotkey.buildPortalCreateSessionOptions({}), null,
    "options without any token yield null");
}

{
  const args = LinuxHotkey.buildPortalBindShortcutsArgs({
    sessionHandle: "/org/freedesktop/portal/desktop/session/1_42/x",
    appId: "sentry-overlay",
    handleToken: "sentry_overlay_bind_2",
    shortcutId: "hud-editor",
    description: "SENTRY Overlay interact mode",
    preferredTrigger: "CTRL+SHIFT+s",
  });
  assert.ok(Array.isArray(args) && args.length === 4,
    "BindShortcuts takes (session, shortcuts, parent_window, options)");
  assert.strictEqual(args[0], "/org/freedesktop/portal/desktop/session/1_42/x",
    "the session handle is the first argument");
  assert.ok(Array.isArray(args[1]) && args[1].length === 1,
    "shortcuts is an array of [id, details] pairs");
  assert.strictEqual(args[1][0][0], "hud-editor",
    "the shortcut id is hud-editor");
  assert.strictEqual(args[1][0][1].description, "SENTRY Overlay interact mode",
    "the shortcut carries its description");
  assert.strictEqual(args[1][0][1].preferred_trigger, "CTRL+SHIFT+s",
    "the shortcut carries the converted XDG trigger");
  assert.strictEqual(args[2], "", "parent_window is empty (no window association)");
  assert.strictEqual(args[3].app_id, "sentry-overlay",
    "the bind options carry app_id");
  assert.strictEqual(LinuxHotkey.buildPortalBindShortcutsArgs(null), null,
    "null options yield null");
  assert.strictEqual(
    LinuxHotkey.buildPortalBindShortcutsArgs({ sessionHandle: "", shortcutId: "x", description: "d", preferredTrigger: "CTRL+SHIFT+s" }),
    null,
    "an empty session handle yields null");
}

{
  // The token builder is deterministic per (kind, seq).
  assert.strictEqual(LinuxHotkey.buildPortalHandleToken("bind", 1), "sentry_overlay_bind_1");
  assert.strictEqual(LinuxHotkey.buildPortalHandleToken("session", 12), "sentry_overlay_session_12");
}

// ─── portal Request Response parsing (pure) ───

{
  const ok = LinuxHotkey.parsePortalResponse([0, { session_handle: "/org/freedesktop/portal/desktop/session/1_42/x" }]);
  assert.ok(ok && ok.code === 0, "code 0 is success");
  assert.strictEqual(ok.results.session_handle, "/org/freedesktop/portal/desktop/session/1_42/x",
    "results carry the session handle");
  assert.strictEqual(LinuxHotkey.parsePortalResponse(["0", {}]), null,
    "a non-integer code is refused");
  assert.strictEqual(LinuxHotkey.parsePortalResponse([]), null,
    "an empty body is refused");
  assert.strictEqual(LinuxHotkey.parsePortalResponse(null), null,
    "null is refused");
}

// ─── Activated signal parsing (pure, spec shape) ───

{
  const OURS = "/org/freedesktop/portal/desktop/session/1_42/x";
  // The signal is Activated(o session_handle, s shortcut_id, t timestamp, a{sv}).
  assert.strictEqual(
    LinuxHotkey.parsePortalActivated([OURS, "hud-editor", 12345, {}], OURS, "hud-editor"),
    "hud-editor",
    "our session + our shortcut id matches");
  assert.strictEqual(
    LinuxHotkey.parsePortalActivated(["/org/freedesktop/portal/desktop/session/1_42/x", "hud-editor"], "sentry-overlay", "hud-editor"),
    null,
    "the old invented expectation (an id array / app-prefixed id) is not accepted");
  assert.strictEqual(
    LinuxHotkey.parsePortalActivated(["/org/freedesktop/portal/desktop/session/9_9/other", "hud-editor", 1, {}], OURS, "hud-editor"),
    null,
    "a foreign session is ignored");
  assert.strictEqual(
    LinuxHotkey.parsePortalActivated([OURS, "other-shortcut", 1, {}], OURS, "hud-editor"),
    null,
    "a foreign shortcut id is ignored");
  assert.strictEqual(LinuxHotkey.parsePortalActivated([], OURS, "hud-editor"), null,
    "an empty body is ignored");
  assert.strictEqual(LinuxHotkey.parsePortalActivated(null, OURS, "hud-editor"), null,
    "null is ignored");
}

// ─── request path builder (pure, spec) ───

{
  assert.strictEqual(
    LinuxHotkey.buildPortalRequestPath(":1.42", "sentry_overlay_bind_3"),
    "/org/freedesktop/portal/desktop/request/1_42/sentry_overlay_bind_3",
    "the FAIL-named case: the unique name loses its colon and dots become underscores");
  assert.strictEqual(
    LinuxHotkey.buildPortalRequestPath(":1.1", "tok0"),
    "/org/freedesktop/portal/desktop/request/1_1/tok0",
    "a short unique name works");
  assert.strictEqual(LinuxHotkey.buildPortalRequestPath(":1.42", ""), null,
    "an empty token yields null");
  assert.strictEqual(LinuxHotkey.buildPortalRequestPath("", "tok"), null,
    "an empty sender yields null");
  assert.strictEqual(LinuxHotkey.buildPortalRequestPath(null, "tok"), null,
    "a null sender yields null");
  assert.strictEqual(LinuxHotkey.buildPortalRequestPath(":1.42", "!!"), null,
    "a token with no usable characters yields null");
}

// ─── Variant unwrap (pure) ───

{
  assert.strictEqual(LinuxHotkey.unwrapPortalVariant("/org/freedesktop/portal/desktop/session/1_42/x"),
    "/org/freedesktop/portal/desktop/session/1_42/x",
    "a plain string passes through");
  assert.strictEqual(
    LinuxHotkey.unwrapPortalVariant({ signature: "o", value: "/org/freedesktop/portal/desktop/session/1_42/x" }),
    "/org/freedesktop/portal/desktop/session/1_42/x",
    "a dbus-next style Variant object is unwrapped with .value");
  assert.strictEqual(LinuxHotkey.unwrapPortalVariant({ signature: "o" }), "",
    "a Variant-shaped object without a string value yields empty");
  assert.strictEqual(LinuxHotkey.unwrapPortalVariant(null), "",
    "null yields empty");
  assert.strictEqual(LinuxHotkey.unwrapPortalVariant(undefined), "",
    "undefined yields empty");
  assert.strictEqual(LinuxHotkey.unwrapPortalVariant(42), "",
    "a number yields empty");
  assert.strictEqual(LinuxHotkey.unwrapPortalVariant({}), "",
    "an empty object yields empty");
}

// ─── Variant wrapping (pure builders + real dbus-next marshaller) ───

{
  const wrapped = LinuxHotkey.wrapVariantMap({ handle_token: "t1", app_id: "sentry-overlay" }, dbus.Variant);
  assert.ok(wrapped && typeof wrapped === "object", "a plain map is wrapped");
  assert.ok(wrapped.handle_token instanceof dbus.Variant, "every value is a dbus-next Variant");
  assert.strictEqual(wrapped.handle_token.signature, "s", "the Variant carries the string signature");
  assert.strictEqual(wrapped.handle_token.value, "t1", "the Variant carries the value");
  assert.ok(wrapped.app_id instanceof dbus.Variant, "every key is wrapped, not just the tokens");
  assert.strictEqual(LinuxHotkey.wrapVariantMap(null, dbus.Variant), null,
    "null input yields null");
  assert.strictEqual(LinuxHotkey.wrapVariantMap({ a: "b" }, null), null,
    "a missing Variant constructor yields null");
}

{
  const pairs = LinuxHotkey.wrapVariantShortcutPairs(
    [["hud-editor", { description: "SENTRY Overlay interact mode", preferred_trigger: "CTRL+SHIFT+s" }]],
    dbus.Variant);
  assert.ok(Array.isArray(pairs) && pairs.length === 1, "the pair list is wrapped");
  assert.strictEqual(pairs[0][0], "hud-editor", "the shortcut id stays a plain string");
  assert.ok(pairs[0][1].description instanceof dbus.Variant, "the description is a Variant");
  assert.ok(pairs[0][1].preferred_trigger instanceof dbus.Variant, "preferred_trigger is a Variant");
  assert.strictEqual(LinuxHotkey.wrapVariantShortcutPairs(null, dbus.Variant), null,
    "null input yields null");
  assert.strictEqual(LinuxHotkey.wrapVariantShortcutPairs([["x"]], dbus.Variant), null,
    "a malformed pair yields null");
}

// The REAL dbus-next marshaller must accept the wrapped bodies with the
// spec signatures (this is the check the mock alone could not prove).
{
  const createOpts = LinuxHotkey.wrapVariantMap({
    handle_token: "sentry_overlay_bind_1",
    session_handle_token: "sentry_overlay_session_1",
    app_id: "sentry-overlay",
  }, dbus.Variant);
  const createMsg = new DbusMessage({
    type: 1, // METHOD_CALL
    path: LinuxHotkey.PORTAL_SHORTCUTS_PATH,
    interface: LinuxHotkey.PORTAL_SHORTCUTS_IFACE,
    member: "CreateSession",
    signature: "a{sv}",
    body: [createOpts],
  });
  createMsg.serial = 42;
  marshallMessage(createMsg); // must not throw
  assert.ok(createMsg.body.length === 1, "the CreateSession body marshalled");

  const bindArgs = LinuxHotkey.buildPortalBindShortcutsArgs({
    sessionHandle: "/org/freedesktop/portal/desktop/session/1_42/x",
    appId: "sentry-overlay",
    handleToken: "sentry_overlay_bind_2",
    shortcutId: "hud-editor",
    description: "SENTRY Overlay interact mode",
    preferredTrigger: "CTRL+SHIFT+s",
  });
  const wrappedBind = [
    bindArgs[0],
    LinuxHotkey.wrapVariantShortcutPairs(bindArgs[1], dbus.Variant),
    bindArgs[2],
    LinuxHotkey.wrapVariantMap(bindArgs[3], dbus.Variant),
  ];
  const bindMsg = new DbusMessage({
    type: 1,
    path: LinuxHotkey.PORTAL_SHORTCUTS_PATH,
    interface: LinuxHotkey.PORTAL_SHORTCUTS_IFACE,
    member: "BindShortcuts",
    signature: "oa(sa{sv})sa{sv}",
    body: wrappedBind,
  });
  bindMsg.serial = 43;
  marshallMessage(bindMsg); // must not throw
  assert.ok(bindMsg.body.length === 4, "the BindShortcuts body marshalled");

  // Proof the wrapping is REQUIRED: the plain (unwrapped) form must throw
  // the marshaller error the supervisor quoted.
  assert.throws(() => {
    const bad = new DbusMessage({
      type: 1,
      path: LinuxHotkey.PORTAL_SHORTCUTS_PATH,
      interface: LinuxHotkey.PORTAL_SHORTCUTS_IFACE,
      member: "CreateSession",
      signature: "a{sv}",
      body: [{ handle_token: "sentry_overlay_bind_1" }], // plain strings
    });
    bad.serial = 44;
    marshallMessage(bad);
  }, /Variant/, "plain values are refused by the real marshaller");
}

// ─── the invented SelectShortcuts call is gone from the tree ───

{
  assert.ok(!mainJs.includes("SelectShortcuts"),
    "main.js no longer calls the non-existent SelectShortcuts method");
  // The session bus is created exactly once, inside the shared helper;
  // registration and probe must reuse it.
  const busCreates = mainJs.split("sessionBus()").length - 1;
  assert.strictEqual(busCreates, 1,
    "the session bus is created once (in the shared helper), not per call");
  assert.ok(mainJs.includes("portalBus = dbus.sessionBus();"),
    "the single creation is the shared helper assignment");
}

// ─── behavior: the REAL registration block, driven against a spec mock ───

// Mock D-Bus built from the spec signatures. Every method call is recorded.
// The mock bus:
// - has a unique name (":1.42") so the subscribe-first request paths can
// be computed;
// - exposes a low-level "message" event (like dbus-next's MessageBus) so
// the subscribe-first listener receives Response Signals;
// - emits Response SYNCHRONOUSLY inside the method call (before it
// returns), proving the listener was subscribed before the call;
// - answers with Variant-wrapped results (like the real portal over
// dbus-next, which unwraps a{sv} values into { signature, value }).
function makeMockPortal(toggles) {
  const calls = [];
  const sessionBuses = [];
  const objects = new Map(); // path -> { ifaceName -> iface }
  const closedSessions = [];
  const messageHandlers = new Set();

  function emitMessage(msg) {
    for (const fn of [...messageHandlers]) fn(msg);
  }

  function makeIface(busName, pathName, ifaceName) {
    const listeners = {};
    const iface = {
      busName,
      path: pathName,
      iface: ifaceName,
      on(name, fn) {
        (listeners[name] = listeners[name] || []).push(fn);
      },
      removeAllListeners(name) {
        if (name) { delete listeners[name]; return; }
        for (const k of Object.keys(listeners)) delete listeners[k];
      },
      emit(name, ...args) {
        for (const fn of listeners[name] || []) fn(...args);
      },
      listenerCount(name) {
        return (listeners[name] || []).length;
      },
    };
    // GlobalShortcuts methods.
    if (ifaceName === "org.freedesktop.portal.GlobalShortcuts") {
      iface.CreateSession = (opts) => {
        calls.push({ member: "CreateSession", args: [opts] });
        assert.ok(opts && typeof opts.handle_token === "object" && opts.handle_token instanceof dbus.Variant,
          "CreateSession passes handle_token as a Variant");
        assert.ok(opts && typeof opts.session_handle_token === "object" && opts.session_handle_token instanceof dbus.Variant,
          "CreateSession passes session_handle_token as a Variant");
        // The request path is the handle_token the CALLER computed and
        // wrapped; the portal answers on exactly that path.
        const reqPath = `/org/freedesktop/portal/desktop/request/1_42/${opts.handle_token.value}`;
        // The portal answers SYNCHRONOUSLY (before the call returns) with a
        // Variant-wrapped Response signal on the expected request path.
        emitMessage({
          type: 4, // SIGNAL
          path: reqPath,
          interface: "org.freedesktop.portal.Request",
          member: "Response",
          body: [0, { session_handle: new dbus.Variant("o", "/org/freedesktop/portal/desktop/session/1_42/x") }],
        });
        return Promise.resolve(reqPath);
      };
      iface.BindShortcuts = (...args) => {
        calls.push({ member: "BindShortcuts", args });
        assert.strictEqual(args.length, 4, "BindShortcuts takes four arguments");
        const [sessionHandle, shortcuts, parentWindow, opts] = args;
        assert.ok(typeof sessionHandle === "string" && sessionHandle.startsWith("/org/freedesktop/portal/desktop/session/"),
          "BindShortcuts first argument is the session handle");
        assert.ok(Array.isArray(shortcuts) && shortcuts.length === 1, "shortcuts is a list");
        assert.ok(Array.isArray(shortcuts[0]) && shortcuts[0].length === 2, "each shortcut is an [id, details] pair");
        assert.strictEqual(shortcuts[0][0], "hud-editor", "the bound shortcut id is hud-editor");
        assert.ok(shortcuts[0][1] && shortcuts[0][1].preferred_trigger instanceof dbus.Variant,
          "the shortcut carries preferred_trigger as a Variant");
        assert.ok(typeof parentWindow === "string", "parent_window is a string");
        assert.ok(opts && typeof opts === "object" && opts.handle_token instanceof dbus.Variant,
          "the bind options carry handle_token as a Variant");
        const reqPath = `/org/freedesktop/portal/desktop/request/1_42/${opts.handle_token.value}`;
        emitMessage({
          type: 4,
          path: reqPath,
          interface: "org.freedesktop.portal.Request",
          member: "Response",
          body: [0, {}],
        });
        return Promise.resolve(reqPath);
      };
    }
    // Session methods.
    if (ifaceName === "org.freedesktop.portal.Session") {
      iface.Close = () => {
        calls.push({ member: "Session.Close", args: [] });
        closedSessions.push(pathName);
        return Promise.resolve();
      };
    }
    return iface;
  }

  const bus = {
    name: ":1.42", // the unique name the request paths are built from
    created: 0,
    on(event, fn) {
      if (event === "message") messageHandlers.add(fn);
    },
    removeListener(event, fn) {
      if (event === "message") messageHandlers.delete(fn);
    },
    getProxyObject(name, objPath) {
      sessionBuses.push(name);
      let obj = objects.get(objPath);
      if (!obj) {
        const ifaces = {};
        obj = {
          getInterface(ifaceName) {
            if (ifaceName === "org.freedesktop.portal.GlobalShortcuts"
              || ifaceName === "org.freedesktop.portal.Session"
              || ifaceName === "org.freedesktop.portal.Request") {
              if (!ifaces[ifaceName]) ifaces[ifaceName] = makeIface(name, objPath, ifaceName);
              return ifaces[ifaceName];
            }
            return null;
          },
        };
        objects.set(objPath, obj);
      }
      return Promise.resolve(obj);
    },
  };
  return {
    calls,
    sessionBuses,
    closedSessions,
    bus,
    objects,
    createdBuses: () => bus.created,
    emitMessage,
    ifaceFor(name, objPath, ifaceName) {
      let obj = objects.get(objPath);
      if (!obj) {
        // Create the object on demand so tests can reach an interface
        // before the production code has introspected it.
        const ifaces = {};
        obj = {
          getInterface(name2) {
            if (ifaceName !== undefined && (name2 === "org.freedesktop.portal.GlobalShortcuts"
              || name2 === "org.freedesktop.portal.Session"
              || name2 === "org.freedesktop.portal.Request")) {
              if (!ifaces[name2]) ifaces[name2] = makeIface(name, objPath, name2);
              return ifaces[name2];
            }
            return null;
          },
        };
        objects.set(objPath, obj);
      }
      return obj.getInterface(ifaceName);
    },
    makeIface,
    toggles,
  };
}

// Slice the real portal registration block out of main.js and run it in a vm
// with the mock. The block spans the portal state declarations through
// closePortalGlobalShortcuts.
function slicePortalBlock(source) {
  const start = source.indexOf("let portalBus = null;");
  assert.ok(start !== -1, "portal bus helper found");
  const end = source.indexOf("\n// 0.1.138 (ticket 1071 correction): the X11 grab and the portal binding can", start);
  assert.ok(end !== -1, "portal block end anchor found");
  return source.slice(start, end);
}

function makePortalSandbox(mock, toggles) {
  return {
    LinuxHotkey,
    dbus,
    require: (name) => {
      assert.strictEqual(name, "dbus-next", "the portal code only requires dbus-next");
      return {
        Variant: dbus.Variant,
        sessionBus: () => {
          mock.bus.created += 1;
          return mock.bus;
        },
      };
    },
    overlayLogs: { push: () => {} },
    overlayHotkeyHandler: (source) => { toggles.push(source); },
    Promise,
    setTimeout,
    clearTimeout,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
  };
}

async function runPortalScenario(accel, toggles) {
  const mock = makeMockPortal(toggles);
  const sandbox = makePortalSandbox(mock, toggles);
  const logs = [];
  sandbox.overlayLogs = { push: (...args) => logs.push(args) };
  vm.createContext(sandbox);
  const block = slicePortalBlock(mainJs);
  vm.runInContext(`${block}\nthis.__register = registerPortalGlobalShortcuts;\nthis.__close = closePortalGlobalShortcuts;`, sandbox);
  await sandbox.__register(accel);
  return { sandbox, mock, logs };
}

(async () => {
  // 1. Happy path: CreateSession -> synchronous Variant Response ->
  // BindShortcuts -> Response -> Activated toggles the mode exactly once.
  {
    const toggles = [];
    const { sandbox, mock } = await runPortalScenario("CommandOrControl+Shift+S", toggles);
    const members = mock.calls.map((c) => c.member);
    assert.deepStrictEqual(members, ["CreateSession", "BindShortcuts"],
      "the spec sequence is CreateSession then BindShortcuts (no SelectShortcuts)");
    // One session bus for the whole registration (reused, not per call):
    // the mock's sessionBus() is called once by the shared helper; every
    // getProxyObject goes through that one bus.
    assert.ok(mock.createdBuses() === 1,
      "the session bus is created exactly once for the whole registration");
    // The request paths were computed from the bus unique name BEFORE the
    // calls (subscribe-first): the synchronous Response signals landed on
    // the computed paths, which is only possible if the listener was up.
    // (If subscribe came after, the mock's synchronous emit would have been
    // missed and the registration would time out.)
    // Activated with our session + id toggles exactly once.
    const desktopIface = mock.ifaceFor("org.freedesktop.portal.Desktop", LinuxHotkey.PORTAL_SHORTCUTS_PATH, LinuxHotkey.PORTAL_SHORTCUTS_IFACE);
    assert.ok(desktopIface, "the desktop interface is reachable");
    const OURS = "/org/freedesktop/portal/desktop/session/1_42/x";
    desktopIface.emit("Activated", OURS, "hud-editor", 1, {});
    assert.strictEqual(toggles.length, 1, "our Activated signal toggles the mode once");
    assert.strictEqual(toggles[0], "portal", "the toggle source is portal");
    // Foreign session or id is ignored.
    desktopIface.emit("Activated", "/org/freedesktop/portal/desktop/session/9_9/other", "hud-editor", 2, {});
    desktopIface.emit("Activated", OURS, "other-shortcut", 3, {});
    assert.strictEqual(toggles.length, 1, "a foreign session or shortcut id is ignored");
    // An unchanged accelerator does not re-register.
    await sandbox.__register("CommandOrControl+Shift+S");
    assert.strictEqual(mock.calls.filter((c) => c.member === "CreateSession").length, 1,
      "an unchanged accelerator is not re-registered");
    // Closing releases the session and removes the listener.
    await sandbox.__close();
    assert.ok(mock.closedSessions.length >= 1, "closing calls Session.Close on the old session");
    assert.strictEqual(desktopIface.listenerCount("Activated"), 0,
      "closing removes the Activated listener");
  }

  // 2. Accelerator change: the OLD session is closed before the new one is
  // created (a session can bind only once).
  {
    const toggles = [];
    const { sandbox, mock } = await runPortalScenario("CommandOrControl+Shift+S", toggles);
    assert.strictEqual(mock.calls.filter((c) => c.member === "CreateSession").length, 1);
    await sandbox.__register("CommandOrControl+Shift+K");
    const members = mock.calls.map((c) => c.member);
    assert.deepStrictEqual(members, ["CreateSession", "BindShortcuts", "Session.Close", "CreateSession", "BindShortcuts"],
      "an accelerator change closes the old session then creates a new one");
    assert.ok(mock.closedSessions.length === 1, "exactly one session was closed");
  }

  // 3. A failed CreateSession (non-zero Response) falls back without
  // throwing: the error is logged and nothing is marked bound.
  {
    const toggles = [];
    const mock = makeMockPortal(toggles);
    // Replace the GlobalShortcuts iface so CreateSession answers with a
    // failing Response (code 1) instead of the success one.
    const failingCreate = (opts) => {
      mock.calls.push({ member: "CreateSession", args: [opts] });
      const reqPath = `/org/freedesktop/portal/desktop/request/1_42/${opts.handle_token.value}`;
      mock.emitMessage({
        type: 4,
        path: reqPath,
        interface: "org.freedesktop.portal.Request",
        member: "Response",
        body: [1, {}],
      });
      return Promise.resolve(reqPath);
    };
    const desktopIface = mock.ifaceFor("org.freedesktop.portal.Desktop", LinuxHotkey.PORTAL_SHORTCUTS_PATH, LinuxHotkey.PORTAL_SHORTCUTS_IFACE);
    desktopIface.CreateSession = failingCreate;
    const sandbox = makePortalSandbox(mock, toggles);
    const logs = [];
    sandbox.overlayLogs = { push: (...args) => logs.push(args) };
    vm.createContext(sandbox);
    vm.runInContext(`${slicePortalBlock(mainJs)}\nthis.__register = registerPortalGlobalShortcuts;`, sandbox);
    await sandbox.__register("CommandOrControl+Shift+S");
    assert.ok(logs.some((row) => String(row[2]).includes("portal registration failed")),
      "a failed portal request is logged");
    assert.strictEqual(toggles.length, 0, "nothing toggles when registration failed");
  }

  // 4. A Variant-wrapped session_handle in the Response results is
  // unwrapped: the registration succeeds and the session handle used
  // for BindShortcuts is the plain path.
  {
    const toggles = [];
    const { mock } = await runPortalScenario("CommandOrControl+Shift+S", toggles);
    const bindCall = mock.calls.find((c) => c.member === "BindShortcuts");
    assert.ok(bindCall, "BindShortcuts ran");
    assert.strictEqual(bindCall.args[0], "/org/freedesktop/portal/desktop/session/1_42/x",
      "the Variant-wrapped session_handle was unwrapped to the plain path");
  }
})().then(() => {
  console.log("ok - linux portal GlobalShortcuts spec contract + dbus-next Variant/subscribe-first (t1071)");
  console.log("# done test_linux_portal_shortcuts.js");
}).catch((err) => {
  console.error(err);
  process.exit(1);
});

// ─── main.js wiring greps (kept from the earlier correction rounds) ───

{
  assert.ok(!mainJs.includes("LinuxHotkey.pickHotkeyBackend(process.env, false)"),
    "registerOverlayHotkeys no longer hardcodes hasPortal=false");
  assert.ok(mainJs.includes("probePortal"),
    "main.js computes whether the portal GlobalShortcuts interface is present");
  assert.ok(mainJs.includes("overlayHotkeyHandler(\"portal\")") || mainJs.includes("overlayHotkeyHandler('portal')"),
    "portal Activated events go through overlayHotkeyHandler");
  // The accelerator change path closes the old session: the registration
  // block must close before it creates.
  const start = mainJs.indexOf("async function registerPortalGlobalShortcuts");
  assert.ok(start !== -1, "registerPortalGlobalShortcuts exists");
  const end = mainJs.indexOf("\nasync function closePortalGlobalShortcuts", start);
  assert.ok(end !== -1, "closePortalGlobalShortcuts follows it");
  const block = mainJs.slice(start, end);
  assert.ok(block.includes("closePortalSession(dying)"),
    "an accelerator change closes the old session");
  assert.ok(block.includes("session_handle"),
    "the session handle is read from the Response results");
  // Subscribe-first wiring: the request path is computed before the call
  // and the listener is attached before CreateSession is invoked.
  assert.ok(block.includes("buildPortalRequestPath"),
    "the expected request path is computed from the bus unique name");
  assert.ok(block.includes("attachPortalResponseListener"),
    "the Response listener is attached by the shared helper");
  const createIdx = block.indexOf("iface.CreateSession(");
  const attachIdx = block.indexOf("attachPortalResponseListener(bus, createRequestPath");
  assert.ok(createIdx !== -1 && attachIdx !== -1 && attachIdx < createIdx,
    "the Response listener is subscribed BEFORE CreateSession is called");
  const bindAttach = block.indexOf("attachPortalResponseListener(bus, bindRequestPath");
  const bindIdx = block.indexOf("iface.BindShortcuts(");
  assert.ok(bindAttach !== -1 && bindIdx !== -1 && bindAttach < bindIdx,
    "the Response listener is subscribed BEFORE BindShortcuts is called");
  // Variant wrapping is present in the registration block.
  assert.ok(block.includes("wrapVariantMap"),
    "CreateSession and BindShortcuts options are Variant-wrapped");
  assert.ok(block.includes("wrapVariantShortcutPairs"),
    "the shortcut details are Variant-wrapped");
  assert.ok(block.includes("unwrapPortalVariant"),
    "the Response session_handle is unwrapped from its Variant");
}

{
  // hudEnabled off and app exit both release the portal session.
  const regStart = mainJs.indexOf("function registerOverlayHotkeys");
  const regEnd = mainJs.indexOf("\nfunction wantAlwaysOnTop", regStart);
  const regBlock = mainJs.slice(regStart, regEnd);
  assert.ok(regBlock.includes("closePortalGlobalShortcuts()"),
    "turning the overlay off closes the portal session");
  const quitStart = mainJs.indexOf("app.on(\"will-quit\"");
  const quitEnd = mainJs.indexOf("});", quitStart);
  const quitBlock = mainJs.slice(quitStart, quitEnd);
  assert.ok(quitBlock.includes("closePortalGlobalShortcuts()"),
    "app exit closes the portal session");
}
