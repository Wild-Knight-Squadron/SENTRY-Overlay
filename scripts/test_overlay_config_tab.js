// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 ticket 1085 (OPT-138-13): the Options "Overlay Configuration" tab.
// - settings.html has the tab button (tab-overlayconfig / data-tab
// overlayconfig) after Windows & HUD, its panel, and loads the shared
// panel css + js.
// - TAB_ALIASES.overlay still maps to windows (never to the new tab) and
// showTab("overlayconfig") shows only that panel.
// - Mirror test: the Options-tab panel and the in-overlay panel mounted
// against one in-memory fake model both update after a change made
// through either (settings.js and ingame-hud.js both use the shared
// component and the shared model).
// - The config-mode button: disabled with the hint while the overlay is
// off, calls native.setConfigMode(true) when on, and the label follows
// onHudState.
// - Source test: the drawer broadcast includes overlayConfig:changed.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const settingsHtml = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
const settingsJs = fs.readFileSync(path.join(root, "src/renderer/settings.js"), "utf8");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const Panel = require("../src/renderer/overlay-config-panel");
const OverlayConfig = require("../src/main/overlay-config");

// ─── 1. settings.html: tab button, panel, shared panel assets ───

{
  assert.ok(settingsHtml.includes('id="tab-overlayconfig"'), "tab button id present");
  assert.ok(settingsHtml.includes('data-tab="overlayconfig"'), "tab button data-tab present");
  assert.ok(settingsHtml.includes(">Overlay Configuration</button>"),
    "tab button label present");
  // The tab sits right after Windows & HUD in the tab list.
  const tabOrder = [...settingsHtml.matchAll(/data-tab="([a-z]+)"/g)].map((m) => m[1]);
  const iWindows = tabOrder.indexOf("windows");
  const iOverlayConfig = tabOrder.indexOf("overlayconfig");
  assert.ok(iWindows !== -1 && iOverlayConfig === iWindows + 1,
    "overlayconfig tab is directly after windows");
  // The panel exists with matching ids and is hidden by default.
  assert.ok(settingsHtml.includes('id="panel-overlayconfig"'), "panel id present");
  assert.ok(settingsHtml.includes('data-panel="overlayconfig"'), "panel data-panel present");
  const panelOpen = settingsHtml.match(/<section id="panel-overlayconfig"[^>]*>/)[0];
  assert.ok(/\bhidden\b/.test(panelOpen), "panel starts hidden");
  // Shared panel assets are loaded by settings.html.
  assert.ok(settingsHtml.includes('href="overlay-config-panel.css'),
    "shared panel css loaded");
  assert.ok(settingsHtml.includes('src="overlay-config-panel.js'),
    "shared panel js loaded");
  // Tab chrome for the status line and the config-mode switch.
  assert.ok(settingsHtml.includes('id="ocp-status-line"'), "status line present");
  assert.ok(settingsHtml.includes('id="ocp-config-mode"'), "config-mode button present");
  assert.ok(settingsHtml.includes('id="ocp-config-mode-hint"'), "config-mode hint present");
  assert.ok(settingsHtml.includes('id="ocp-tab-panel-host"'), "panel mount host present");
  assert.ok(settingsHtml.includes("Turn on the in-game HUD first"),
    "disabled hint copy present");
  assert.ok(settingsHtml.includes("You can also use the config mode hotkey in the game."),
    "hotkey hint copy present");
  // The windows-tab copy no longer says the tab is coming later.
  assert.ok(!settingsHtml.includes("(coming in a later ticket)"),
    "the later-ticket placeholder is gone");
}

// ─── 2. TAB_ALIASES.overlay still maps to windows; showTab behavior ───

// Slice showTab + TAB_ALIASES + ensureOverlayConfigTab out of settings.js
// and run them against a stub DOM (module-level code calls init(), which
// cannot run here, so the relevant declarations are sliced by hand).
{
  const aliasStart = settingsJs.indexOf("const TAB_ALIASES");
  const aliasEnd = settingsJs.indexOf("function showTab");
  assert.ok(aliasStart !== -1 && aliasEnd > aliasStart, "TAB_ALIASES found");
  const showStart = settingsJs.indexOf("function showTab");
  const showEnd = settingsJs.indexOf("\nfunction ", showStart + 10);
  const ensureStart = settingsJs.indexOf("function ensureOverlayConfigTab");
  const ensureEnd = settingsJs.indexOf("\nfunction ", ensureStart + 10);
  const src = [
    settingsJs.slice(aliasStart, aliasEnd),
    settingsJs.slice(showStart, showEnd === -1 ? undefined : showEnd),
    settingsJs.slice(ensureStart, ensureEnd === -1 ? undefined : ensureEnd),
  ].join("\n");

  const tabs = ["appearance", "windows", "overlayconfig"].map((name) => ({
    dataset: { tab: name },
    attrs: {},
    setAttribute(key, val) { this.attrs[key] = val; },
  }));
  const panels = [
    { dataset: { panel: "appearance" }, hidden: false },
    { dataset: { panel: "windows" }, hidden: true },
    { dataset: { panel: "overlayconfig" }, hidden: true },
  ];
  let fitCalls = 0;
  let ensureCalls = 0;
  const sandbox = {
    document: {
      querySelectorAll: (sel) => {
        if (sel.includes("role='tab'")) return tabs;
        if (sel.includes("settings-panel")) return panels;
        return [];
      },
    },
    fitWindow: () => { fitCalls += 1; },
    maybeListCaptureSourcesForReader: () => {},
    refreshMyData: () => {},
    ensureOverlayConfigTab: () => { ensureCalls += 1; },
  };
  vm.createContext(sandbox);
  const srcForShowTab = src.replace(/function ensureOverlayConfigTab[\s\S]*\n}(?=\n|$)/, "");
  const captured = vm.runInContext(
    `(function () {\n${srcForShowTab}\nreturn { TAB_ALIASES, showTab };\n})()`,
    sandbox, { filename: "settings-slice.js" });
  sandbox.TAB_ALIASES = captured.TAB_ALIASES;
  sandbox.showTab = captured.showTab;

  assert.strictEqual(sandbox.TAB_ALIASES.overlay, "windows",
    "the old overlay alias still maps to windows");
  assert.ok(!("overlayconfig" in sandbox.TAB_ALIASES),
    "the new tab has no alias entry");

  // showTab("overlayconfig") shows only that panel and refits.
  const before = fitCalls;
  sandbox.showTab("overlayconfig");
  assert.deepStrictEqual(panels.map((p) => p.hidden), [true, true, false],
    "only the overlayconfig panel is shown");
  assert.strictEqual(tabs[2].attrs["aria-selected"], "true",
    "the overlayconfig tab is selected");
  assert.strictEqual(tabs[0].attrs["aria-selected"], "false",
    "other tabs are not selected");
  assert.strictEqual(fitCalls, before + 1, "showTab refits the window");
  assert.strictEqual(ensureCalls, 1, "opening the tab ensures the shared panel");

  // showTab("overlay") (old name) still opens windows, not the new tab.
  sandbox.showTab("overlay");
  assert.deepStrictEqual(panels.map((p) => p.hidden), [true, false, true],
    "the old alias opens the windows panel");
  assert.strictEqual(fitCalls, before + 2, "the old alias also refits");

  // Nothing is unmounted when switching tabs: the shared-panel state is a
  // module-level flag, not touched by showTab.
  sandbox.showTab("appearance");
  sandbox.showTab("overlayconfig");
  assert.strictEqual(ensureCalls, 2, "ensure is called per open but never unmounts");
}

// ─── 3. ensureOverlayConfigTab mounts exactly once ───

{
  const ensureStart = settingsJs.indexOf("function ensureOverlayConfigTab");
  const ensureEnd = settingsJs.indexOf("\nfunction ", ensureStart + 10);
  const src = settingsJs.slice(ensureStart, ensureEnd === -1 ? undefined : ensureEnd);

  let mountCalls = 0;
  const host = { id: "ocp-tab-panel-host" };
  const sandbox = {
    $: (id) => (id === "ocp-tab-panel-host" ? host : null),
    ocpTab: { hudEnabled: true, configMode: true, mounted: false, widgetsLive: false },
    window: {
      OverlayConfigPanel: {
        mount: () => { mountCalls += 1; return { destroy() {} }; },
      },
    },
    native: {
      getOverlayConfig: () => Promise.resolve(null),
      hudState: () => Promise.resolve({ enabled: true, configMode: false }),
    },
    ocpPaintStatusLine: () => {},
    ocpPaintConfigModeButton: () => {},
    ocpPaintWidgetButtons: () => {},
    ocpHudFromState: () => {},
    Promise,
  };
  vm.createContext(sandbox);
  const captured = vm.runInContext(
    `(function () {\n${src}\nreturn { ensureOverlayConfigTab };\n})()`,
    sandbox, { filename: "ensure-slice.js" });
  sandbox.ensureOverlayConfigTab = captured.ensureOverlayConfigTab;
  sandbox.ensureOverlayConfigTab();
  assert.strictEqual(mountCalls, 1, "first open mounts the panel");
  sandbox.ensureOverlayConfigTab();
  assert.strictEqual(mountCalls, 1, "repeat opens never mount again");
  assert.strictEqual(sandbox.ocpTab.mounted, true, "the mounted flag sticks");
}

// ─── 4. Mirror test: Options tab + in-overlay window on one fake model ───

// Both hosts (settings.js tab and ingame-hud.js window) mount the same
// component against the same shared model. Mount two copies against one
// in-memory model; a patch through either must appear in the other after
// the model broadcasts.

function mirror() {

  // A tiny bubbling stub DOM (same approach as test_overlay_config_panel).
  function makeDoc() {
    function parse(markup) {
      // Minimal parser: enough for the component's own markup (tags with
      // attributes, boolean attributes, nesting, text).
      const root = { tagName: "#root", children: [], attrs: {}, dataset: {}, hidden: false,
        _listeners: {}, innerHTML: "", value: "", checked: false, type: "" };
      root.ownerDocument = null;
      const stack = [root];
      const tagRe = /<(\/)?([a-zA-Z0-9]+)((?:\s+[^>]*)?)\/?>|([^<]+)/g;
      let m;
      while ((m = tagRe.exec(markup)) !== null) {
        const [, closing, tag, attrs, text] = m;
        if (text !== undefined) {
          const t = text.trim();
          if (t) stack[stack.length - 1].children.push({ text: t });
          continue;
        }
        if (closing) { stack.pop(); continue; }
        const el = { tagName: tag.toLowerCase(), children: [], attrs: {}, dataset: {},
          hidden: false, _listeners: {}, innerHTML: "", value: "", checked: false,
          type: "", textContent: "", selected: false, disabled: false, title: "" };
        el.ownerDocument = doc;
        const attrRe = /([a-zA-Z0-9-]+)(?:="([^"]*)")?/g;
        let a;
        while ((a = attrRe.exec(attrs || "")) !== null) {
          const name = a[1];
          const val = a[2] === undefined ? "" : a[2];
          el.attrs[name] = val;
          if (name.startsWith("data-")) el.dataset[name.slice(5)] = val;
          if (name === "hidden") el.hidden = true;
          if (name === "value") el.value = val;
          if (name === "type") el.type = val;
          if (name === "checked") el.checked = true;
          if (name === "selected") el.selected = true;
          if (name === "disabled") el.disabled = true;
        }
        el.getAttribute = (key) => (key in el.attrs ? el.attrs[key] : null);
        el.setAttribute = (key, v) => { el.attrs[key] = v; };
        el.removeAttribute = (key) => { delete el.attrs[key]; if (key === "disabled") el.disabled = false; };
        el.removeAttribute = (key) => { delete el.attrs[key]; if (key === "disabled") el.disabled = false; };
        stack[stack.length - 1].children.push(el);
        if (!/\/$/.test(attrs || "") && !["input", "br", "img"].includes(tag.toLowerCase())) {
          stack.push(el);
        }
      }
      return root;
    }
    const doc = {
      createElement: (tag) => ({
        tagName: tag.toLowerCase(), children: [], attrs: {}, dataset: {}, hidden: false,
        _listeners: {}, innerHTML: "", value: "", checked: false, type: "", textContent: "",
        ownerDocument: doc,
        setAttribute(name, val) { this.attrs[name] = val; },
        getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
      }),
    };
    return doc;
  }

  function attachAll(rootEl, parent) {
    attach(rootEl);
    if (parent && !rootEl.parentNode) rootEl.parentNode = parent;
    if (!rootEl.getAttribute) {
      rootEl.getAttribute = (name) => (name in rootEl.attrs ? rootEl.attrs[name] : null);
      rootEl.setAttribute = (name, val) => { rootEl.attrs[name] = val; };
    }
    for (const child of rootEl.children || []) {
      if (child.tagName) attachAll(child, rootEl);
    }
  }

  function attach(el) {
    el.addEventListener = (type, fn) => {
      (el._listeners[type] = el._listeners[type] || []).push(fn);
    };
    el.removeEventListener = (type, fn) => {
      el._listeners[type] = (el._listeners[type] || []).filter((f) => f !== fn);
    };
    el.contains = (node) => {
      let cur = node;
      while (cur) { if (cur === el) return true; cur = cur.parentNode; }
      return false;
    };
    el.querySelectorAll = (sel) => {
      const out = [];
      const walk = (node) => {
        for (const child of node.children || []) {
          if (!child.tagName) continue;
          if (matches(child, sel)) out.push(child);
          walk(child);
        }
      };
      walk(el);
      return out;
    };
    el.querySelector = (sel) => el.querySelectorAll(sel)[0] || null;
    el.dispatch = (type, target) => {
      let node = target || el;
      while (node) {
        for (const fn of node._listeners[type] || []) fn({ target });
        node = node.parentNode;
      }
    };
    // A select's value follows its option marked selected (minimal DOM).
    Object.defineProperty(el, "value", {
      get() {
        if (el.tagName !== "select") return el._value || "";
        const opts = el.querySelectorAll("option");
        const sel = opts.find((o) => o.selected) || opts[0];
        return sel ? (sel.attrs.value || "") : "";
      },
      set(val) {
        if (el.tagName !== "select") { el._value = String(val); return; }
        const opts = el.querySelectorAll("option");
        for (const o of opts) o.selected = (o.attrs.value || "") === String(val);
      },
    });
    return el;
  }

  function matches(el, sel) {
    // Supports [attr="value"], [attr^="value"], and class selectors.
    const attr = /^\[([a-zA-Z0-9-]+)([\^=]?=)?"?([^"\]]*)"?\]$/.exec(sel);
    if (attr) {
      const [, name, op, val] = attr;
      const have = name in el.attrs ? el.attrs[name] : undefined;
      if (have === undefined) return false;
      if (op === "^=") return String(have).startsWith(val);
      if (op === "=") return String(have) === val;
      return true;
    }
    if (sel.startsWith(".")) return String(el.attrs.class || "").split(/\s+/).includes(sel.slice(1));
    return el.tagName === sel.toLowerCase();
  }

  function makeRoot(doc) {
    const el = {
      tagName: "div", children: [], attrs: {}, dataset: {}, hidden: false,
      _listeners: {}, innerHTML: "", checked: false, type: "", textContent: "",
      ownerDocument: doc,
    };
    Object.defineProperty(el, "innerHTML", {
      get() { return this._html || ""; },
      set(val) {
        this._html = String(val);
        this.children = [];
        if (this._html) {
          const parsed = parseInto(doc, this._html);
          for (const child of parsed.children) {
            child.parentNode = this;
            attachAll(child, this);
            this.children.push(child);
          }
        }
      },
    });
    return attach(el);
  }

  function parseInto(doc, markup) {
    // Reuse the parser from makeDoc by constructing a temp root.
    const tmp = { tagName: "#root", children: [], attrs: {}, dataset: {}, hidden: false,
      _listeners: {}, innerHTML: "", value: "", checked: false, type: "" };
    tmp.ownerDocument = null;
    const stack = [tmp];
    const tagRe = /<(\/)?([a-zA-Z0-9]+)((?:\s+[^>]*)?)\/?>|([^<]+)/g;
    let m;
    while ((m = tagRe.exec(markup)) !== null) {
      const [, closing, tag, attrs, text] = m;
      if (text !== undefined) {
        const t = text.trim();
        if (t) stack[stack.length - 1].children.push({ text: t });
        continue;
      }
      if (closing) { stack.pop(); continue; }
      const el = { tagName: tag.toLowerCase(), children: [], attrs: {}, dataset: {},
        hidden: false, _listeners: {}, innerHTML: "", value: "", checked: false,
        type: "", textContent: "", selected: false, disabled: false, title: "",
        ownerDocument: doc };
      const attrRe = /([a-zA-Z0-9-]+)(?:="([^"]*)")?/g;
      let a;
      while ((a = attrRe.exec(attrs || "")) !== null) {
        const name = a[1];
        const val = a[2] === undefined ? "" : a[2];
        el.attrs[name] = val;
        if (name.startsWith("data-")) el.dataset[name.slice(5)] = val;
        if (name === "hidden") el.hidden = true;
        if (name === "value") el.value = val;
        if (name === "type") el.type = val;
        if (name === "checked") el.checked = true;
        if (name === "selected") el.selected = true;
        if (name === "disabled") el.disabled = true;
      }
      el.getAttribute = (key) => (key in el.attrs ? el.attrs[key] : null);
      el.setAttribute = (key, v) => { el.attrs[key] = v; };
      el.removeAttribute = (key) => { delete el.attrs[key]; if (key === "disabled") el.disabled = false; };
      stack[stack.length - 1].children.push(el);
      if (!["input", "br", "img"].includes(tag.toLowerCase())) stack.push(el);
    }
    return tmp;
  }

  // One in-memory fake model shared by both mounts.
  const model = {
    view: {
      config: OverlayConfig.normalize({ widgets: ["contacts"], nameReader: { enabled: true } }),
      hudEnabled: true,
      hudFeedTtlMs: 180000,
      configMode: false,
    },
    listeners: new Set(),
    broadcast() {
      for (const fn of this.listeners) fn(this.view);
    },
    patch(patch) {
      // Only the paths the fake model cares about; mirrors applyPatch.
      if (patch.hudEnabled !== undefined) this.view.hudEnabled = Boolean(patch.hudEnabled);
      if (patch.hudFeedTtlMs !== undefined) this.view.hudFeedTtlMs = Number(patch.hudFeedTtlMs);
      if (patch.overlayConfig) {
        this.view.config = OverlayConfig.applyPatch(this.view.config, patch.overlayConfig);
      }
      this.broadcast();
      return Promise.resolve(this.view);
    },
    api() {
      return {
        get: () => Promise.resolve(this.view),
        patch: (patch) => this.patch(patch),
        onChange: (handler) => {
          this.listeners.add(handler);
          return () => this.listeners.delete(handler);
        },
      };
    },
  };

  const doc = makeDoc();
  const tabRoot = makeRoot(doc);   // Options-tab mount (settings.js host)
  const overlayRoot = makeRoot(doc); // in-overlay window mount (ingame-hud host)
  const tabMount = Panel.mount(tabRoot, model.api());
  const overlayMount = Panel.mount(overlayRoot, model.api());

  // mount() fetches the view asynchronously (get resolves in a microtask).
  // Wait one tick so both mounts have rendered before dispatching changes.
  const settled = new Promise((resolve) => setTimeout(resolve, 5));
  return settled.then(() => {
    // Both hosts show the model.
    assert.ok(tabRoot.querySelector('[data-oc="hudEnabled"]'),
      "the Options-tab mount rendered the shared panel");
    assert.ok(overlayRoot.querySelector('[data-oc="hudEnabled"]'),
      "the in-overlay mount rendered the shared panel");

    // A change through the Options tab shows in the in-overlay panel.
    const ttlSelect = tabRoot.querySelector('[data-oc="hudFeedTtlMs"]');
    assert.ok(ttlSelect, "ttl select present in the tab mount");
    ttlSelect.value = "300000";
    ttlSelect.type = "select-one";
    tabRoot.dispatch("change", ttlSelect);

    // The patch path is async (await bridge.patch then render); wait a tick.
    return new Promise((resolve) => setTimeout(resolve, 5));
  }).then(() => {
    assert.strictEqual(model.view.hudFeedTtlMs, 300000,
      "the model took the tab's change");
    const overlaySelect = overlayRoot.querySelector('[data-oc="hudFeedTtlMs"]');
    assert.ok(overlaySelect, "ttl select present in the overlay mount");
    assert.strictEqual(overlaySelect.value, "300000",
      "the in-overlay panel shows the tab's change right away");

    // And a change through the in-overlay panel shows in the tab panel.
    const overlayNameToggle = overlayRoot.querySelector(
      '[data-oc="overlayConfig.nameReader.enabled"]');
    assert.ok(overlayNameToggle, "name reader master present in the overlay mount");
    overlayNameToggle.checked = false;
    overlayNameToggle.type = "checkbox";
    overlayRoot.dispatch("change", overlayNameToggle);

    return new Promise((resolve) => setTimeout(resolve, 5));
  }).then(() => {
    assert.strictEqual(model.view.config.nameReader.enabled, false,
      "the model took the overlay's change");
    const tabNameToggle = tabRoot.querySelector(
      '[data-oc="overlayConfig.nameReader.enabled"]');
    assert.ok(tabNameToggle, "name reader master present in the tab mount");
    assert.strictEqual(tabNameToggle.checked, false,
      "the Options tab shows the overlay's change right away");
    // Type switches are disabled while the master is off (both mounts).
    const tabType = tabRoot.querySelector(
      '[data-oc="overlayConfig.nameReader.types.party.enabled"]');
    assert.ok(tabType && tabType.disabled === true,
      "type switch disabled in the tab mount while the master is off");
    const overlayType = overlayRoot.querySelector(
      '[data-oc="overlayConfig.nameReader.types.party.enabled"]');
    assert.ok(overlayType && overlayType.disabled === true,
      "type switch disabled in the overlay mount while the master is off");

    tabMount.destroy();
    overlayMount.destroy();
  });
}

// ─── 5. config-mode button behavior (pure helpers + wiring) ───

{
  // Pure helpers: slice from settings.js.
  const start = settingsJs.indexOf("function ocpStatusText");
  const end = settingsJs.indexOf("function ensureOverlayConfigTab");
  const helpers = settingsJs.slice(start, end === -1 ? undefined : end)
    .replace(/function ocpPaintStatusLine[\s\S]*?\n}\n/, "")
    .replace(/function ocpPaintWidgetButtons[\s\S]*?\n}\n/, "");
  const off = settingsJs.indexOf('const OCP_STATUS_OFF');
  const constEnd = settingsJs.indexOf("const ocpTab = {");
  const consts = settingsJs.slice(off, constEnd === -1 ? undefined : constEnd);
  const sandbox = {};
  vm.createContext(sandbox);
  const capturedHelpers = vm.runInContext(
    `(function () {\n${consts}\n${helpers}\nreturn { ocpStatusText, ocpConfigModeButton, ocpWidgetButtonsLive };\n})()`,
    sandbox, { filename: "ocp-helpers.js" });
  sandbox.ocpStatusText = capturedHelpers.ocpStatusText;
  sandbox.ocpConfigModeButton = capturedHelpers.ocpConfigModeButton;
  sandbox.ocpWidgetButtonsLive = capturedHelpers.ocpWidgetButtonsLive;

  assert.strictEqual(sandbox.ocpStatusText({ enabled: false, configMode: false }),
    "Overlay is off", "off status");
  assert.strictEqual(sandbox.ocpStatusText({ enabled: true, configMode: false }),
    "Overlay on: play mode", "play status");
  assert.strictEqual(sandbox.ocpStatusText({ enabled: true, configMode: true }),
    "Overlay on: config mode", "config status");
  assert.strictEqual(sandbox.ocpStatusText(null), "Overlay is off",
    "a missing state is off");

  function checkButton(actual, expected, msg) {
    assert.strictEqual(actual.label, expected.label, `${msg}: label`);
    assert.strictEqual(actual.disabled, expected.disabled, `${msg}: disabled`);
    assert.strictEqual(actual.hint, expected.hint, `${msg}: hint`);
  }

  checkButton(
    sandbox.ocpConfigModeButton({ enabled: false, configMode: false }),
    { label: "Turn config mode on", disabled: true, hint: "Turn on the in-game HUD first" },
    "the button is disabled with the hint while the overlay is off");
  checkButton(
    sandbox.ocpConfigModeButton({ enabled: true, configMode: false }),
    { label: "Turn config mode on", disabled: false, hint: "" },
    "on + play: the button turns config mode on");
  checkButton(
    sandbox.ocpConfigModeButton({ enabled: true, configMode: true }),
    { label: "Turn config mode off", disabled: false, hint: "" },
    "on + config: the button turns config mode off");

  assert.strictEqual(sandbox.ocpWidgetButtonsLive(true, true), true,
    "widget buttons live in config mode");
  assert.strictEqual(sandbox.ocpWidgetButtonsLive(true, false), false,
    "widget buttons not live in play mode");
  assert.strictEqual(sandbox.ocpWidgetButtonsLive(false, true), false,
    "widget buttons not live while the overlay is off");
}

// The button wiring: bindOverlayConfigTab drives native.setConfigMode from
// the hud state, and onHudState repaints the label.
{
  const start = settingsJs.indexOf("function bindOverlayConfigTab");
  const end = settingsJs.indexOf("\nfunction ", start + 10);
  const src = settingsJs.slice(start, end === -1 ? undefined : end);
  let hudHandler = null;
  let settingsHandler = null;
  const calls = [];
  const btn = { disabled: false, textContent: "Turn config mode on",
    _listeners: {}, addEventListener(type, fn) {
      (this._listeners[type] = this._listeners[type] || []).push(fn);
    } };
  const ocpTab = { hudEnabled: true, configMode: false, mounted: false, widgetsLive: false };
  const sandbox = {
    $: (id) => (id === "ocp-config-mode" ? btn : null),
    ocpTab,
    ocpHudFromState: (st) => {
      calls.push(["hud", st]);
      if (!st || typeof st !== "object") return;
      ocpTab.hudEnabled = Boolean(st.enabled);
      ocpTab.configMode = Boolean(st.configMode);
    },
    ocpPaintStatusLine: () => {},
    ocpPaintConfigModeButton: () => {},
    ocpPaintWidgetButtons: () => {},
    native: {
      setConfigMode: (want) => { calls.push(["set", want]); return Promise.resolve({ enabled: true, configMode: want }); },
      onHudState: (fn) => { hudHandler = fn; },
      onSettings: (fn) => { settingsHandler = fn; },
    },
    Promise,
  };
  vm.createContext(sandbox);
  const capturedBind = vm.runInContext(
    `(function () {\n${src}\nreturn { bindOverlayConfigTab };\n})()`,
    sandbox, { filename: "bind-slice.js" });
  capturedBind.bindOverlayConfigTab();
  assert.ok(typeof hudHandler === "function", "onHudState is subscribed");
  assert.ok(typeof settingsHandler === "function", "onSettings is subscribed");

  // Click while off-but-enabled -> setConfigMode(true).
  btn._listeners.click[0]();
  assert.deepStrictEqual(calls.find((c) => c[0] === "set"), ["set", true],
    "the click calls setConfigMode(true) when config mode is off");

  // onHudState with config mode on flips the tab state; the next click
  // turns it back off.
  hudHandler({ enabled: true, configMode: true });
  assert.strictEqual(sandbox.ocpTab.configMode, true, "the tab mirrors the hud state");
  btn._listeners.click[0]();
  assert.deepStrictEqual(calls[calls.length - 1], ["set", false],
    "the click calls setConfigMode(false) when config mode is on");

  // A disabled button never calls the channel.
  btn.disabled = true;
  btn._listeners.click[0]();
  assert.strictEqual(calls.filter((c) => c[0] === "set").length, 2,
    "a disabled button never calls setConfigMode");

  // settings changes repaint the mirrored state.
  settingsHandler({ hudEnabled: false });
  assert.strictEqual(sandbox.ocpTab.hudEnabled, false,
    "the tab mirrors hudEnabled from settings changes");
}

// ─── 6. Source tests ───

// The drawer broadcast includes overlayConfig:changed.
{
  const start = mainJs.indexOf("function broadcastOverlayConfig");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  assert.ok(start !== -1 && end > start, "broadcastOverlayConfig found");
  const block = mainJs.slice(start, end);
  assert.ok(block.includes('hudDrawerView.webContents.send("overlayConfig:changed", payload)'),
    "the drawer BrowserView receives overlayConfig:changed");
  // The hud state broadcast also wakes the shared listeners.
  assert.ok(mainJs.includes("broadcastOverlayConfig();"),
    "broadcastGameHudState wakes the shared overlay-settings listeners");
}

// settings.js mounts the shared component through the real preload API and
// drives config mode through native.setConfigMode; ingame-hud.js mounts the
// same component (the mirror pair).
{
  assert.ok(settingsJs.includes("window.OverlayConfigPanel"),
    "settings.js uses the shared panel component");
  assert.ok(settingsJs.includes("native.getOverlayConfig"),
    "settings.js reads the shared model");
  assert.ok(settingsJs.includes("native.patchOverlayConfig"),
    "settings.js patches the shared model");
  assert.ok(settingsJs.includes("native.setConfigMode"),
    "settings.js drives config mode through the config-mode channel");
  assert.ok(settingsJs.includes("native.onHudState"),
    "settings.js follows the hud state for the status line and label");
  assert.ok(ingameHudJs.includes("window.OverlayConfigPanel"),
    "the in-overlay window uses the same shared panel component");
  // The old alias mapping stays intact in the shipped file.
  assert.ok(settingsJs.includes('overlay: "windows"'),
    "TAB_ALIASES.overlay maps to windows");
}

console.log("overlay config tab source tests passed");

mirror()
  .then(() => {
    console.log("overlay config tab tests passed");
    console.log("# done test_overlay_config_tab.js");
  })
  .catch((err) => {
    console.error((err && err.stack) || err);
    process.exit(1);
  });
