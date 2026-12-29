// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 (OPT-138-10): the shared "Overlay Configuration" panel component.
// - renderHtml(view): every control present; type switches disabled when the
// master is off; the on-top switch disabled unless hudEnabled && configMode.
// - changeFromEvent: each path yields the expected nested patch; on-top
// outside config mode returns null; unknown paths return null.
// - Mirror test: two mounts on two fake roots sharing one in-memory api; a
// change in one shows in the other after onChange fires.
// - The late-view Loading state and the patch-rejection error + re-fetch.
// - The shared model (src/main/overlay-config.js) carries the widgets list
// the panel edits (schema 3).
// - DOM-level mount tests use a tiny stub DOM (no Electron needed).

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const Panel = require("../src/renderer/overlay-config-panel");
const OverlayConfig = require("../src/main/overlay-config");

const root = path.join(__dirname, "..");
const panelSrc = fs.readFileSync(
  path.join(root, "src/renderer/overlay-config-panel.js"), "utf8");

// ─── 1. renderHtml with a fixture view ───

const fixtureView = {
  config: OverlayConfig.normalize({
    onTop: true,
    widgets: ["contacts"],
    nameReader: { enabled: true, types: { party: { enabled: false } } },
  }),
  hudEnabled: true,
  hudFeedTtlMs: 300000,
  configMode: true,
};

{
  const html = Panel.renderHtml(fixtureView);
  // Overlay section controls.
  assert.ok(html.includes('data-oc="hudEnabled"'), "hudEnabled checkbox present");
  assert.ok(html.includes('data-oc="overlayConfig.onTop"'), "onTop switch present");
  assert.ok(html.includes('data-oc="hudFeedTtlMs"'), "feed ttl select present");
  assert.ok(html.includes("Intel feed toast lifetime"), "ttl label present");
  for (const opt of Panel.FEED_TTL_OPTIONS) {
    assert.ok(html.includes(`value="${opt.ms}"`), `ttl option ${opt.ms} present`);
  }
  assert.ok(html.includes("300000") && html.includes("selected"),
    "the current ttl is the selected option");
  // Widgets: contacts shown -> Remove, feed hidden -> Add.
  assert.ok(html.includes('data-ocp-widget="contacts"'), "contacts widget row present");
  assert.ok(html.includes('data-ocp-widget="feed"'), "feed widget row present");
  assert.ok(html.includes('data-oc="overlayConfig.widgets.remove" data-widget="contacts"'),
    "a shown widget offers Remove");
  assert.ok(html.includes('data-oc="overlayConfig.widgets.add" data-widget="feed"'),
    "a hidden widget offers Add");
  assert.ok(html.includes("Contact chips") && html.includes("Intel feed"),
    "widget labels present");
  // Name reader section: master + one switch per detection type.
  assert.ok(html.includes('data-oc="overlayConfig.nameReader.enabled"'),
    "name reader master switch present");
  for (const typeId of Panel.TYPE_IDS) {
    assert.ok(html.includes(`data-oc="overlayConfig.nameReader.types.${typeId}.enabled"`),
      `type switch ${typeId} present`);
    assert.ok(html.includes(Panel.TYPE_LABELS[typeId]),
      `type label ${Panel.TYPE_LABELS[typeId]} present`);
  }
  // on-top enabled: hudEnabled && configMode both true.
  const onTopTag = html.match(/<input[^>]*data-oc="overlayConfig\.onTop"[^>]*>/)[0];
  assert.ok(!onTopTag.includes("disabled"),
    "on-top is enabled while hudEnabled and configMode are true");
  assert.ok(html.includes("checked"), "checked state appears for true values");
}

{
  // Type switches greyed out when the master is off.
  const off = {
    ...fixtureView,
    config: OverlayConfig.normalize({
      nameReader: { enabled: false, types: { party: { enabled: true } } },
    }),
  };
  const html = Panel.renderHtml(off);
  const typeTags = html.match(/<input[^>]*data-oc="overlayConfig\.nameReader\.types\.[a-zA-Z]+\.enabled"[^>]*>/g);
  assert.ok(typeTags && typeTags.length === 4, "four type switch inputs");
  for (const tag of typeTags) {
    assert.ok(tag.includes("disabled"), "type switch disabled while master is off");
  }
}

{
  // on-top disabled unless hudEnabled && configMode (OPT-138-04 policy).
  const play = { ...fixtureView, configMode: false };
  const htmlPlay = Panel.renderHtml(play);
  const tagPlay = htmlPlay.match(/<input[^>]*data-oc="overlayConfig\.onTop"[^>]*>/)[0];
  assert.ok(tagPlay.includes("disabled"), "on-top disabled outside config mode");
  assert.ok(htmlPlay.includes("Turn on config mode to change this"),
    "the disabled on-top shows its hint");
  const noHud = { ...fixtureView, hudEnabled: false, configMode: true };
  const tagNoHud = Panel.renderHtml(noHud)
    .match(/<input[^>]*data-oc="overlayConfig\.onTop"[^>]*>/)[0];
  assert.ok(tagNoHud.includes("disabled"), "on-top disabled while the HUD is off");
  const both = { ...fixtureView, hudEnabled: true, configMode: true };
  const tagBoth = Panel.renderHtml(both)
    .match(/<input[^>]*data-oc="overlayConfig\.onTop"[^>]*>/)[0];
  assert.ok(!tagBoth.includes("disabled"), "on-top enabled with both flags true");
  assert.strictEqual(Panel.onTopEditable(both), true);
  assert.strictEqual(Panel.onTopEditable(play), false);
  assert.strictEqual(Panel.onTopEditable(noHud), false);
}

{
  // Late view: Loading state.
  const html = Panel.renderHtml(undefined);
  assert.ok(html.includes("Loading"), "a missing view renders Loading");
  assert.ok(!html.includes('data-oc="hudEnabled"'), "no controls in Loading state");
  assert.ok(Panel.renderHtml(null).includes("Loading"));
}

// ─── 2. changeFromEvent ───

{
  assert.deepStrictEqual(
    Panel.changeFromEvent(fixtureView, "hudEnabled", false),
    { hudEnabled: false });
  assert.deepStrictEqual(
    Panel.changeFromEvent(fixtureView, "hudFeedTtlMs", "60000"),
    { hudFeedTtlMs: 60000 });
  assert.strictEqual(Panel.changeFromEvent(fixtureView, "hudFeedTtlMs", "123456"), null,
    "a ttl outside the choices yields no patch");
  // on-top inside config mode: allowed, nested under overlayConfig.
  assert.deepStrictEqual(
    Panel.changeFromEvent(fixtureView, "overlayConfig.onTop", false),
    { overlayConfig: { onTop: false } });
  // on-top outside config mode: refused.
  const play = { ...fixtureView, configMode: false };
  assert.strictEqual(Panel.changeFromEvent(play, "overlayConfig.onTop", false), null,
    "on-top outside config mode returns null");
  // widgets add/remove.
  assert.deepStrictEqual(
    Panel.changeFromEvent(fixtureView, "overlayConfig.widgets.add", true, "feed"),
    { overlayConfig: { widgets: ["contacts", "feed"] } });
  assert.strictEqual(
    Panel.changeFromEvent(fixtureView, "overlayConfig.widgets.add", true, "contacts"), null,
    "adding a shown widget is a no-op");
  assert.deepStrictEqual(
    Panel.changeFromEvent(fixtureView, "overlayConfig.widgets.remove", true, "contacts"),
    { overlayConfig: { widgets: [] } });
  assert.strictEqual(
    Panel.changeFromEvent(fixtureView, "overlayConfig.widgets.remove", true, "feed"), null,
    "removing a hidden widget is a no-op");
  assert.strictEqual(
    Panel.changeFromEvent(fixtureView, "overlayConfig.widgets.add", true, "bogus"), null,
    "an unknown widget type yields no patch");
  // name reader master + per-type.
  assert.deepStrictEqual(
    Panel.changeFromEvent(fixtureView, "overlayConfig.nameReader.enabled", false),
    { overlayConfig: { nameReader: { enabled: false } } });
  assert.deepStrictEqual(
    Panel.changeFromEvent(fixtureView, "overlayConfig.nameReader.types.party.enabled", true),
    { overlayConfig: { nameReader: { types: { party: { enabled: true } } } } });
  // Per-type while the master is off: refused (the switch is disabled).
  const masterOff = {
    ...fixtureView,
    config: OverlayConfig.normalize({ nameReader: { enabled: false } }),
  };
  assert.strictEqual(
    Panel.changeFromEvent(masterOff, "overlayConfig.nameReader.types.party.enabled", true),
    null, "a type change with the master off returns null");
  // Unknown paths and junk values.
  assert.strictEqual(Panel.changeFromEvent(fixtureView, "overlayConfig.bogus", true), null);
  assert.strictEqual(Panel.changeFromEvent(fixtureView, "", true), null);
  assert.strictEqual(Panel.changeFromEvent(fixtureView, "overlayConfig.nameReader.types.bogus.enabled", true), null);
  assert.strictEqual(Panel.changeFromEvent(fixtureView, "hudEnabled", "yes"), null,
    "a non-boolean value yields no patch");
  assert.strictEqual(Panel.changeFromEvent(undefined, "hudEnabled", true), null,
    "a missing view yields no patch");
}

// ─── 3. the shared model carries widgets (schema 3, now 4) ───

{
  assert.strictEqual(OverlayConfig.SCHEMA_VERSION, 4);
  assert.deepStrictEqual(OverlayConfig.DEFAULTS.widgets, ["contacts", "feed"]);
  assert.deepStrictEqual(OverlayConfig.normalize().widgets, ["contacts", "feed"]);
  assert.deepStrictEqual(OverlayConfig.normalize({ widgets: ["feed"] }).widgets, ["feed"]);
  assert.deepStrictEqual(OverlayConfig.normalize({ widgets: [] }).widgets, [],
    "an explicit empty widget list stays empty");
  assert.deepStrictEqual(OverlayConfig.normalize({ widgets: ["feed", "feed", "bogus"] }).widgets,
    ["feed"], "unknown and duplicate widget entries are dropped");
  const patched = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, { widgets: ["feed"] });
  assert.deepStrictEqual(patched.widgets, ["feed"]);
  assert.deepStrictEqual(OverlayConfig.DEFAULTS.nameReader.types.party,
    OverlayConfig.normalize({}).nameReader.types.party, "the nameReader branch is untouched");
}

// ─── 4. mirror test: two mounts, one in-memory api ───

// Minimal DOM stub good enough for the component's delegation and sync.
function makeStubDocument() {
  function makeNode(tag) {
    const node = {
      tagName: String(tag || "div").toUpperCase(),
      type: undefined,
      children: [],
      parentNode: null,
      attributes: Object.create(null),
      dataset: Object.create(null),
      listeners: Object.create(null),
      _className: "",
      _checked: false,
      _value: "",
      _text: "",
      hidden: false,
      disabled: false,
      get className() { return this._className; },
      set className(v) { this._className = String(v); },
      get checked() { return this._checked; },
      set checked(v) { this._checked = Boolean(v); },
      get value() { return this._value; },
      set value(v) { this._value = String(v); },
      get textContent() { return this._text; },
      set textContent(v) { this._text = String(v); this.children = []; },
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attributes, name)
          ? this.attributes[name] : null;
      },
      setAttribute(name, value) { this.attributes[name] = String(value); },
      removeAttribute(name) { delete this.attributes[name]; },
      addEventListener(type, fn) {
        (this.listeners[type] = this.listeners[type] || []).push(fn);
      },
      removeEventListener(type, fn) {
        const list = this.listeners[type];
        if (!list) return;
        const i = list.indexOf(fn);
        if (i !== -1) list.splice(i, 1);
      },
      dispatch(type, event) {
        // Real DOM events bubble: fire on this node, then every ancestor.
        let node = this;
        while (node) {
          for (const fn of (node.listeners[type] || []).slice()) fn(event);
          node = node.parentNode;
        }
      },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      replaceChild(next, prev) {
        const i = this.children.indexOf(prev);
        if (i === -1) return prev;
        this.children[i] = next;
        next.parentNode = this;
        return prev;
      },
      replaceWith(next) {
        if (!this.parentNode) return;
        this.parentNode.replaceChild(next, this);
      },
      contains(other) {
        if (other === this) return true;
        return this.children.some((child) => child.contains(other));
      },
      closest(selector) {
        // Supported by the component: "button[data-oc]" and
        // "button[data-ocp-type-toggle]".
        const m = /^button\[(data-oc|data-ocp-type-toggle)\]$/.exec(selector);
        if (!m) return null;
        const key = m[1];
        let node = this;
        while (node) {
          if (node.tagName === "BUTTON" && node.getAttribute(key) !== null) return node;
          node = node.parentNode;
        }
        return null;
      },
      matches(selector) {
        if (selector === "button[data-oc]") {
          return this.tagName === "BUTTON" && this.getAttribute("data-oc") !== null;
        }
        return false;
      },
      // querySelector supporting the exact selectors the component uses:
      // [data-oc="path"], [data-ocp-widget="id"], [data-ocp-widget-state="id"],
      // [data-ocp-hint="path"], [data-ocp-panel], [data-ocp-error], .ocp-widget-actions.
      querySelector(selector) {
        const found = this._queryAll(selector);
        return found.length ? found[0] : null;
      },
      _queryAll(selector) {
        const out = [];
        const walk = (node) => {
          for (const child of node.children) {
            if (matchesSelector(child, selector)) out.push(child);
            walk(child);
          }
        };
        walk(this);
        return out;
      },
      _innerHTML: "",
      get innerHTML() { return this._innerHTML; },
      set innerHTML(html) {
        // Parse the markup the component renders back into stub nodes.
        this.children = [];
        this._innerHTML = String(html);
        parseMarkup(this, html);
      },
    };
    return node;
  }

  function matchesSelector(node, selector) {
    let m;
    if ((m = /^\[data-oc="([^"]+)"\]$/.exec(selector))) {
      return node.getAttribute("data-oc") === m[1];
    }
    if ((m = /^\[data-ocp-widget="([^"]+)"\]$/.exec(selector))) {
      return node.getAttribute("data-ocp-widget") === m[1];
    }
    if ((m = /^\[data-ocp-widget-state="([^"]+)"\]$/.exec(selector))) {
      return node.getAttribute("data-ocp-widget-state") === m[1];
    }
    if ((m = /^\[data-ocp-hint="([^"]+)"\]$/.exec(selector))) {
      return node.getAttribute("data-ocp-hint") === m[1];
    }
    if (selector === "[data-ocp-panel]" || selector === "[data-ocp-error]"
      || selector === "[data-ocp-loading]") {
      const key = selector.slice(1, -1);
      return node.getAttribute(key) !== null;
    }
    if ((m = /^\[data-ocp-[a-z-]+\]$/.exec(selector))) {
      const key = selector.slice(1, -1);
      return node.getAttribute(key) !== null;
    }
    if (selector === ".ocp-widget-actions") {
      return node._className.split(/\s+/).includes("ocp-widget-actions");
    }
    if (selector.startsWith(".") && !selector.includes(":") && !selector.includes(" ")) {
      return node._className.split(/\s+/).includes(selector.slice(1));
    }
    if (/^[a-zA-Z][a-zA-Z0-9]*$/.test(selector)) {
      return node.tagName === selector.toUpperCase();
    }
    return false;
  }

  // Tiny markup parser: attributes, nesting, text content, void inputs.
  function parseMarkup(parent, html) {
    const stack = [parent];
    const re = /<\/?([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^=>"\s]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
    let match;
    while ((match = re.exec(html)) !== null) {
      const [full, tag, attrs, selfClose, text] = match;
      if (text !== undefined) {
        const t = text.trim();
        if (t) {
          const top = stack[stack.length - 1];
          top._text = top._text ? top._text + t : t;
        }
        continue;
      }
      if (full.startsWith("</")) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const node = makeNode(tag);
      if (attrs) {
        const attrRe = /([^\s=>]+)(?:="([^"]*)")?/g;
        let a;
        while ((a = attrRe.exec(attrs)) !== null) {
          const name = a[1];
          const value = a[2] !== undefined ? a[2] : "";
          node.setAttribute(name, value);
          if (name === "type") node.type = value;
          if (name === "class") node._className = value;
          if (name === "hidden") node.hidden = true;
          if (name === "disabled") node.disabled = true;
          if (name === "checked") node._checked = true;
          if (name === "value" && tag === "option") node._value = value;
        }
      }
      stack[stack.length - 1].appendChild(node);
      const voidTags = new Set(["input", "br", "img", "hr"]);
      if (!selfClose && !voidTags.has(tag)) stack.push(node);
    }
  }

  return { createElement: (tag) => makeNode(tag) };
}

function makeRoot(doc) {
  const rootEl = doc.createElement("div");
  rootEl.ownerDocument = doc;
  return { doc, rootEl };
}

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

(async () => {
  // One shared in-memory model: the "main process" side of the api.
  let model = {
    config: OverlayConfig.normalize({ widgets: ["contacts"] }),
    hudEnabled: true,
    hudFeedTtlMs: 180000,
    configMode: true,
  };
  const subscribers = new Set();
  function broadcast() {
    const view = { ...model };
    for (const fn of Array.from(subscribers)) fn(view);
  }
  const api = {
    get: () => model,
    patch: (patch) => {
      const src = patch && typeof patch === "object" ? patch : {};
      const next = { ...model };
      if (Object.prototype.hasOwnProperty.call(src, "overlayConfig")) {
        next.config = OverlayConfig.applyPatch(model.config, src.overlayConfig);
      }
      if (Object.prototype.hasOwnProperty.call(src, "hudEnabled")) {
        next.hudEnabled = Boolean(src.hudEnabled);
      }
      if (Object.prototype.hasOwnProperty.call(src, "hudFeedTtlMs")) {
        next.hudFeedTtlMs = Number(src.hudFeedTtlMs);
      }
      model = next;
      broadcast();
      return model;
    },
    onChange: (fn) => {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  };

  const a = makeRoot(makeStubDocument());
  const b = makeRoot(makeStubDocument());
  const mountA = Panel.mount(a.rootEl, api);
  const mountB = Panel.mount(b.rootEl, api);
  await tick();

  // Both mounted and painted from the shared model.
  assert.ok(a.rootEl.querySelector("[data-ocp-panel]"), "root A rendered the panel");
  assert.ok(b.rootEl.querySelector("[data-ocp-panel]"), "root B rendered the panel");
  assert.ok(a.rootEl.querySelector('[data-oc="overlayConfig.onTop"]'), "root A has the on-top switch");
  assert.ok(b.rootEl.querySelector('[data-oc="overlayConfig.onTop"]'), "root B has the on-top switch");

  // A change in A shows in B after onChange fires.
  const onTopA = a.rootEl.querySelector('[data-oc="overlayConfig.onTop"]');
  onTopA.checked = false;
  onTopA.dispatch("input", { target: onTopA });
  await tick();
  assert.strictEqual(model.config.onTop, false, "the patch reached the shared model");
  const onTopB = b.rootEl.querySelector('[data-oc="overlayConfig.onTop"]');
  assert.strictEqual(onTopB.checked, false, "root B mirrors the on-top change");

  // And the other way round.
  const masterB = b.rootEl.querySelector('[data-oc="overlayConfig.nameReader.enabled"]');
  masterB.checked = false;
  masterB.dispatch("input", { target: masterB });
  await tick();
  assert.strictEqual(model.config.nameReader.enabled, false);
  const masterA = a.rootEl.querySelector('[data-oc="overlayConfig.nameReader.enabled"]');
  assert.strictEqual(masterA.checked, false, "root A mirrors the master change");
  // Type switches grey out in A once the master is off.
  const typeA = a.rootEl.querySelector('[data-oc="overlayConfig.nameReader.types.party.enabled"]');
  assert.strictEqual(typeA.disabled, true, "type switch disabled in A after master off");

  // Widget add in B mirrors in A (button path).
  const addBtn = b.rootEl.querySelector('[data-oc="overlayConfig.widgets.add"]');
  assert.ok(addBtn, "root B has an Add button");
  const widgetType = addBtn.getAttribute("data-widget");
  addBtn.dispatch("click", { target: addBtn });
  await tick();
  assert.ok(model.config.widgets.includes(widgetType),
    "the widget add reached the shared model");
  const stateA = a.rootEl.querySelector(`[data-ocp-widget-state="${widgetType}"]`);
  assert.strictEqual(stateA.textContent, "shown", "root A mirrors the widget add");

  mountA.destroy();
  mountB.destroy();

  // ─── 5. late view: Loading, then paint ───

  {
    const { rootEl } = makeRoot(makeStubDocument());
    let resolveGet;
    const lateApi = {
      get: () => new Promise((resolve) => { resolveGet = resolve; }),
      patch: () => { throw new Error("unused"); },
      onChange: () => () => {},
    };
    const handle = Panel.mount(rootEl, lateApi);
    await tick(); // let the deferred get() run so resolveGet is set
    assert.ok(rootEl.querySelector("[data-ocp-loading]"), "Loading shows while get is pending");
    resolveGet({ ...model });
    await tick();
    await tick();
    assert.ok(rootEl.querySelector("[data-ocp-panel]"), "the panel paints when the view arrives");
    handle.destroy();
  }

  // ─── 6. patch rejection: one-line error + re-fetch ───

  {
    const { rootEl } = makeRoot(makeStubDocument());
    let failNext = true;
    const rejectApi = {
      get: () => ({ ...model }),
      patch: () => {
        if (failNext) { failNext = false; return Promise.reject(new Error("save failed")); }
        return Promise.resolve({ ...model });
      },
      onChange: () => () => {},
    };
    const handle = Panel.mount(rootEl, rejectApi);
    await tick();
    await tick();
    const onTop = rootEl.querySelector('[data-oc="overlayConfig.onTop"]');
    onTop.checked = false;
    onTop.dispatch("input", { target: onTop });
    await tick();
    await tick();
    const errorBox = rootEl.querySelector("[data-ocp-error]");
    assert.ok(errorBox, "an error box exists");
    assert.ok(!errorBox.hidden, "the error box is visible after a rejected patch");
    assert.ok(/save failed|Could not/.test(errorBox.textContent),
      "the error shows one line about the failure");
    handle.destroy();
  }

  // ─── 7. OPT-138-11: per-type info fields, order and placement ───

{
  // renderHtml: each type block shows its fields in the saved order, the
  // anchor picker marks the saved anchor, the preview contains the sample
  // name.
  const infoView = {
    config: OverlayConfig.normalize({
      nameReader: {
        enabled: true,
        types: {
          party: {
            fields: ["reputation", "mainOrg", "intelTags"],
            anchor: "bottomRight",
            layout: "inline",
            gapPx: 12,
          },
        },
      },
    }),
    hudEnabled: true,
    hudFeedTtlMs: 180000,
    configMode: true,
  };
  const infoState = { blocks: { party: { open: true } } };
  const html = Panel.renderHtml(infoView, infoState);
  for (const typeId of Panel.TYPE_IDS) {
    assert.ok(html.includes(`data-ocp-type-block="${typeId}"`),
      `type block ${typeId} present`);
    assert.ok(html.includes(`data-ocp-add-info="${typeId}"`),
      `Add info switch ${typeId} present`);
    assert.ok(html.includes(`data-ocp-type-toggle="${typeId}"`),
      `block toggle ${typeId} present`);
    assert.ok(html.includes(`data-ocp-preview="${typeId}"`),
      `preview ${typeId} present`);
    assert.ok(html.includes(Panel.SAMPLE_NAME),
      `the preview carries the sample name ${Panel.SAMPLE_NAME}`);
    // Every field of the checklist is present for every type.
    for (const field of Panel.FIELD_IDS) {
      assert.ok(html.includes(`data-field="${field}"`),
        `field ${field} listed for ${typeId}`);
    }
  }
  // Saved order: party fields in the saved order, each checked, in order.
  const partyBlock = html.match(/<div class="ocp-type-block" data-ocp-type-block="party"[\s\S]*?<div class="ocp-preview[\s\S]*?<\/div><\/div><\/div>/)[0];
  const partyOrder = ["reputation", "mainOrg", "intelTags"];
  let lastIndex = -1;
  for (const field of partyOrder) {
    const idx = partyBlock.indexOf(`data-ocp-field="${field}"`);
    assert.ok(idx > lastIndex, `party field ${field} comes after the previous one`);
    lastIndex = idx;
  }
  // Unchecked fields (auxOrgs, orgActivities) are listed but not checked.
  const partyTag = partyBlock.match(/<input[^>]*data-oc="overlayConfig\.nameReader\.types\.party\.fields"[^>]*data-field="auxOrgs"[^>]*>/)[0];
  assert.ok(!partyTag.includes("checked"), "an unchecked field stays unchecked");
  const repTag = partyBlock.match(/<input[^>]*data-oc="overlayConfig\.nameReader\.types\.party\.fields"[^>]*data-field="reputation"[^>]*>/)[0];
  assert.ok(repTag.includes("checked"), "a saved field is checked");
  // Anchor picker marks the saved anchor.
  const bottomRight = partyBlock.match(/<button[^>]*data-anchor="bottomRight"[^>]*>/)[0];
  assert.ok(bottomRight.includes("ocp-anchor-selected") && bottomRight.includes('aria-pressed="true"'),
    "the saved anchor is marked in the picker");
  const topRight = partyBlock.match(/<button[^>]*data-anchor="topRight"[^>]*>/)[0];
  assert.ok(!topRight.includes("ocp-anchor-selected"),
    "other anchors are not marked");
  // The centre cell exists and is not a button.
  assert.ok(html.includes('class="ocp-anchor-center"'), "the centre cell is a plain span");
  // Layout + gap reflect the saved values.
  assert.ok(html.includes('id="ocp-layout-party"') && html.includes('value="inline" selected'),
    "the inline layout is selected for party");
  assert.ok(html.includes('data-ocp-gap-value="party">12 px<'),
    "the saved gap shows on the slider row");
  // Preview: inline layout attribute + gap style.
  const preview = partyBlock.match(/<div class="ocp-preview[^"]*" data-ocp-preview="party">[\s\S]*?<\/span><\/span><\/div>/)[0];
  assert.ok(preview.includes("data-inline"), "the preview carries the inline layout");
  assert.ok(preview.includes("gap:12px"), "the preview carries the saved gap");
}

{
  // changeFromEvent: toggle a field, move up/down, anchor, layout, gap.
  const view = {
    config: OverlayConfig.normalize({
      nameReader: {
        types: { party: { fields: ["mainOrg", "intelTags", "reputation"] } },
      },
    }),
  };
  const state = { blocks: {} };
  const P = "overlayConfig.nameReader.types.party";
  // Toggle a field off (not the last one).
  assert.deepStrictEqual(
    Panel.changeFromEvent(view, `${P}.fields`, false, { field: "intelTags" }, state),
    { overlayConfig: { nameReader: { types: { party: { fields: ["mainOrg", "reputation"] } } } } });
  // Toggle a field on: appended in draw order.
  assert.deepStrictEqual(
    Panel.changeFromEvent(view, `${P}.fields`, true, { field: "auxOrgs" }, state),
    { overlayConfig: { nameReader: { types: { party: { fields: ["mainOrg", "intelTags", "reputation", "auxOrgs"] } } } } });
  // Move up and down swap neighbours.
  assert.deepStrictEqual(
    Panel.changeFromEvent(view, `${P}.fields.move`, true, { field: "intelTags", dir: "up" }, state),
    { overlayConfig: { nameReader: { types: { party: { fields: ["intelTags", "mainOrg", "reputation"] } } } } });
  assert.deepStrictEqual(
    Panel.changeFromEvent(view, `${P}.fields.move`, true, { field: "intelTags", dir: "down" }, state),
    { overlayConfig: { nameReader: { types: { party: { fields: ["mainOrg", "reputation", "intelTags"] } } } } });
  // First up and last down are no-ops.
  assert.strictEqual(
    Panel.changeFromEvent(view, `${P}.fields.move`, true, { field: "mainOrg", dir: "up" }, state),
    null, "first field up is a no-op");
  assert.strictEqual(
    Panel.changeFromEvent(view, `${P}.fields.move`, true, { field: "reputation", dir: "down" }, state),
    null, "last field down is a no-op");
  // Anchor.
  assert.deepStrictEqual(
    Panel.changeFromEvent(view, `${P}.anchor`, true, { anchor: "bottomLeft" }, state),
    { overlayConfig: { nameReader: { types: { party: { anchor: "bottomLeft" } } } } });
  // The centre anchor (empty) yields null.
  assert.strictEqual(
    Panel.changeFromEvent(view, `${P}.anchor`, true, { anchor: "" }, state),
    null, "the centre anchor yields no patch");
  assert.strictEqual(
    Panel.changeFromEvent(view, `${P}.anchor`, true, { anchor: "middle" }, state),
    null, "an unknown anchor yields no patch");
  // Layout.
  assert.deepStrictEqual(
    Panel.changeFromEvent(view, `${P}.layout`, "inline", null, state),
    { overlayConfig: { nameReader: { types: { party: { layout: "inline" } } } } });
  assert.strictEqual(
    Panel.changeFromEvent(view, `${P}.layout`, "diagonal", null, state),
    null, "an unknown layout yields no patch");
  // Gap: clamped to 0..24.
  assert.deepStrictEqual(
    Panel.changeFromEvent(view, `${P}.gapPx`, "17", null, state),
    { overlayConfig: { nameReader: { types: { party: { gapPx: 17 } } } } });
  assert.deepStrictEqual(
    Panel.changeFromEvent(view, `${P}.gapPx`, "99", null, state),
    { overlayConfig: { nameReader: { types: { party: { gapPx: 24 } } } } });
  // Unknown type or junk field yields no patch.
  assert.strictEqual(
    Panel.changeFromEvent(view, "overlayConfig.nameReader.types.bogus.fields.move", true, { field: "mainOrg", dir: "up" }, state),
    null);
  assert.strictEqual(
    Panel.changeFromEvent(view, `${P}.fields.move`, true, { field: "bogus", dir: "up" }, state),
    null);
  // The toggle path is component state, never a patch.
  assert.strictEqual(
    Panel.changeFromEvent(view, `${P}.toggle`, true, null, state),
    null, "the block toggle is not a model patch");
}

{
  // changeFromState: block toggle, Add info remember/restore, and the
  // remove-last-field remember path.
  const view = {
    config: OverlayConfig.normalize({
      nameReader: { types: { party: { fields: ["mainOrg", "reputation"] } } },
    }),
  };
  // Toggle: pure state change, no patch.
  const toggled = Panel.changeFromState({ blocks: {} }, "party", "toggle");
  assert.strictEqual(toggled.patch, null, "the toggle carries no patch");
  assert.strictEqual(toggled.state.blocks.party.open, true);
  // Add info off: empty fields, the order remembered in the state.
  const off = Panel.changeFromState({ blocks: {} }, "party", "addInfo", {
    on: false, current: ["mainOrg", "reputation"],
  });
  assert.deepStrictEqual(off.patch,
    { overlayConfig: { nameReader: { types: { party: { fields: [] } } } } });
  assert.deepStrictEqual(off.state.blocks.party.lastFields, ["mainOrg", "reputation"]);
  // Add info on with a remembered order: restored, memory cleared.
  const stateWithMemory = { blocks: { party: { lastFields: ["reputation", "mainOrg"] } } };
  const on = Panel.changeFromState(stateWithMemory, "party", "addInfo", { on: true });
  assert.deepStrictEqual(on.patch,
    { overlayConfig: { nameReader: { types: { party: { fields: ["reputation", "mainOrg"] } } } } });
  assert.strictEqual(on.state.blocks.party.lastFields, null);
  // Add info on without memory: the type default order is restored (a
  // migrated empty slot book must still turn info back on).
  const onDefault = Panel.changeFromState({ blocks: {} }, "party", "addInfo", { on: true });
  assert.deepStrictEqual(onDefault.patch,
    { overlayConfig: { nameReader: { types: { party: { fields: ["mainOrg", "intelTags"] } } } } },
    "without memory the party default order is restored");
  // Remove last field: empty + remember.
  const removed = Panel.changeFromState({ blocks: {} }, "party", "removeLastField", {
    current: ["mainOrg"],
  });
  assert.deepStrictEqual(removed.patch,
    { overlayConfig: { nameReader: { types: { party: { fields: [] } } } } });
  assert.deepStrictEqual(removed.state.blocks.party.lastFields, ["mainOrg"]);
  // checkFromEvent refuses the last-field removal (state path instead).
  const oneField = { config: OverlayConfig.normalize({
    nameReader: { types: { party: { fields: ["mainOrg"] } } },
  }) };
  assert.strictEqual(
    Panel.changeFromEvent(oneField, "overlayConfig.nameReader.types.party.fields", false, { field: "mainOrg" }, { blocks: {} }),
    null, "unchecking the last field is a state transition, not a patch");
  // An unknown type yields null.
  assert.strictEqual(Panel.changeFromState({}, "bogus", "toggle"), null);
}

// ─── 8. syntax and module shape ───

  {
    const { spawnSync } = require("child_process");
    const check = spawnSync(process.execPath, ["--check",
      path.join(root, "src/renderer/overlay-config-panel.js")], { encoding: "utf8" });
    assert.strictEqual(check.status, 0, `node --check: ${check.stderr}`);
    assert.strictEqual(typeof Panel.renderHtml, "function");
    assert.strictEqual(typeof Panel.changeFromEvent, "function");
    assert.strictEqual(typeof Panel.mount, "function");
    assert.ok(panelSrc.includes("module.exports = factory()"), "UMD node export path");
    assert.ok(panelSrc.includes("root.OverlayConfigPanel = factory()"), "UMD browser global");
  }

  console.log("# done test_overlay_config_panel.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
