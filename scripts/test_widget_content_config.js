// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Ticket 1405 (DEV-NEXT-WGT-2, GitHub part 2): per-widget content config
// for the Contact chips in Options. The "Contact chips content" section in
// Options -> In-flight lists must expose, without opening the Contacts
// window: the player/ship display mode (contactWorkspace.flight), the main
// rail fields chooser/reorder (contactWorkspace.fields, same choice set and
// order rules as the Contacts window "Main rail fields" editor), and the
// links toggle + maximum rows (contactWorkspace.links / .limit). Existing
// stored values and formats are unchanged.

// Synthetic config only; no player data.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, "src/renderer", file), "utf8");
const V = require("../src/renderer/contact-views");

// ─── 1. settings.html: the Contact chips content section ────────────────────
{
  const html = read("settings.html");
  const panelStart = html.indexOf('id="panel-flight"');
  assert.ok(panelStart > 0, "panel-flight exists");
  const panel = html.slice(panelStart, html.indexOf("</section>", panelStart));

  const sectionStart = panel.indexOf("<h3>Contact chips content</h3>");
  assert.ok(sectionStart !== -1, 'the "Contact chips content" section heading exists');
  const nextH3 = panel.indexOf("<h3>", sectionStart + 10);
  const section = nextH3 === -1 ? panel.slice(sectionStart) : panel.slice(sectionStart, nextH3);

  assert.ok(/<select id="rail-flight" data-rail="flight">/.test(section),
    "mode select (Combined/Separate/Players/Ships) is in the section");
  assert.ok(panel.includes('id="rail-fields"'), "field chooser/reorder host is in the panel");
  assert.ok(/id="rail-fields"/.test(section), "field chooser/reorder host is in the section");
  assert.ok(/<input id="rail-links" type="checkbox" data-rail="links">/.test(section),
    "links toggle is in the section");
  assert.ok(/<select id="rail-limit" data-rail="limit">/.test(section),
    "maximum rows select is in the section");
  assert.ok(/<input id="rail-main" type="checkbox" data-rail="main">/.test(section),
    "main rail toggle is in the section");
  assert.ok(panel.includes("Name or hull always appears first"),
    "the name-or-hull-first rule is stated");

  // Ids stay unique (same invariant as test_options_navigation.js).
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, "settings.html ids remain unique");

  // The shared module order is preserved.
  assert.ok(html.indexOf('src="contact-views.js') < html.indexOf('src="options.js'));

  // options.js carries the wiring; the CSS file styles the chips.
  const optionsJs = read("options.js");
  assert.ok(optionsJs.includes('const fieldsHost = $("rail-fields")'), "options.js binds the field host");
  assert.ok(optionsJs.includes("persist({ contactWorkspace: { fields: next } })"),
    "field changes persist contactWorkspace.fields");
  assert.ok(read("options.css").includes(".rail-fields"), "options.css styles the field editor");
}

// ─── 2. Stub DOM + sandbox for options.js ────────────────────────────────────
function makeEl(id) {
  const el = {
    id,
    type: id.startsWith("rail") && !["rail-fields", "rail-main", "rail-links"].includes(id) ? "select" : "input",
    hidden: false,
    disabled: false,
    checked: false,
    value: "",
    innerHTML: "",
    textContent: "",
    offsetWidth: 0,
    scrollTop: 0,
    dataset: {},
    children: [],
    className: "",
    classList: { toggle() {}, contains() { return false; } },
    _listeners: {},
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    fire(type, event) { (this._listeners[type] || []).forEach((fn) => fn(event || {})); },
    focus() {},
    select() {},
    scrollIntoView() {},
    closest() { return null; },
    getAttribute() { return null; },
    setAttribute() {},
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = [...nodes]; },
    cloneNode() { return this; },
  };
  return el;
}

function makeSandbox() {
  const ids = [
    "options-menu", "options-search", "options-results", "options-find", "options-index",
    "rail-selected", "rail-desktop", "rail-flight", "rail-timeout", "rail-limit",
    "rail-main", "rail-links", "rail-fields", "show-unnamed", "flight-choices",
  ];
  const els = Object.fromEntries(ids.map((id) => [id, makeEl(id)]));
  els["rail-selected"].type = "select";
  els["rail-desktop"].type = "select";
  els["rail-timeout"].type = "select";
  els["rail-main"].type = "checkbox";
  els["rail-links"].type = "checkbox";
  const railInputs = ["rail-main", "rail-selected", "rail-desktop", "rail-flight", "rail-timeout", "rail-limit", "rail-links"]
    .map((id) => els[id]);
  railInputs.forEach((el) => { el.dataset.rail = el.id.slice("rail-".length); });
  const settingsTabs = makeEl("settings-tabs");
  const document = {
    _listeners: {},
    activeElement: null,
    getElementById(id) { return els[id] || null; },
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    querySelector(sel) {
      if (sel === ".settings-tabs") return settingsTabs;
      if (sel === ".settings-body") return makeEl("settings-body");
      return null;
    },
    querySelectorAll(sel) {
      if (sel === "[data-rail]") return railInputs;
      if (sel === ".settings-tabs [role=tab]") return [];
      if (sel === "[data-jump]") return [];
      if (sel === "[data-preset]") return [];
      if (sel === "#telemetry-warnings-list .toggle") return [];
      return [];
    },
    createElement(tag) {
      const el = makeEl(tag);
      el.append = (n1, n2) => {
        el.children.push(n1, n2);
        if (n2 && n2.type === "checkbox") el.control = n2;
        if (n1 && n1.type === "checkbox") el.control = n1;
      };
      return el;
    },
  };
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    Promise,
  };
  sandbox.window = sandbox;
  sandbox.document = document;
  vm.createContext(sandbox);
  // Declared inside the context so it is constructible there.
  vm.runInContext("function Option(name, id) { this.text = name; this.value = id; }", sandbox);
  vm.runInContext(read("contact-views.js"), sandbox);
  vm.runInContext(read("options.js"), sandbox);
  return { sandbox, els };
}

// ─── 3. Behavior: mode control + field editor persist the stored values ─────
{
  const { sandbox, els } = makeSandbox();
  const persistCalls = [];
  const persist = (patch) => { persistCalls.push(patch); };
  // Patches are built inside the vm realm; normalize to host prototypes
  // before comparing.
  const norm = (p) => JSON.parse(JSON.stringify(p));
  sandbox.SentryOptions.bind(() => {}, persist);

  const settings = { contactWorkspace: V.defaults(), showUnnamedShips: false };
  sandbox.SentryOptions.paint(settings);
  persistCalls.length = 0;

  // a. Mode control: changing it persists contactWorkspace.flight.
  for (const mode of ["combined", "split", "players", "ships"]) {
    els["rail-flight"].value = mode;
    els["rail-flight"].onchange();
    assert.deepEqual(norm(persistCalls.pop()), { contactWorkspace: { flight: mode } },
      "mode " + mode + " persists contactWorkspace.flight");
  }
  // The mode options come from the same label set as the rest of the app.
  els["rail-flight"].value = "split";
  els["rail-flight"].onchange();
  assert.equal(sandbox.ContactViews.modes[els["rail-flight"].value], "Separate");

  // c. Links toggle + maximum rows persist the same stored values.
  els["rail-links"].checked = false;
  els["rail-links"].onchange();
  assert.deepEqual(norm(persistCalls.pop()), { contactWorkspace: { links: false } });
  els["rail-limit"].value = "9";
  els["rail-limit"].onchange();
  assert.deepEqual(norm(persistCalls.pop()), { contactWorkspace: { limit: 9 } });

  // b. Field editor: paint renders the current list with reorder controls
  // and the remaining choices, mirroring the Contacts window editor.
  const def = V.defaults();
  const html = els["rail-fields"].innerHTML;
  const labels = { org: "Main org", status: "Last event", time: "Last seen (s)" };
  for (const f of def.fields) {
    assert.ok(html.includes(labels[f]), "current field chip present for " + f);
  }
  assert.ok(html.includes('data-cmd="earlier:status"'), "earlier control on the second field");
  assert.ok(html.includes('data-cmd="later:org"'), "later control on the first field");
  assert.ok(html.includes('data-cmd="drop:time"'), "remove control on a field");
  assert.ok(html.includes('data-cmd="include:rep"'), "add control for an available field");
  assert.ok(!html.includes('data-cmd="include:org"'), "chosen fields are not offered again");
  // Same choice set as the Contacts window "Main rail fields" editor.
  const contactsChoices = Object.keys(sandbox.ContactViews.props).filter((k) => k !== "identity");
  for (const k of contactsChoices) {
    if (def.fields.includes(k)) assert.ok(html.includes('data-cmd="drop:' + k + '"'), "editor offers " + k);
    else assert.ok(html.includes('data-cmd="include:' + k + '"'), "editor offers to add " + k);
  }
  assert.ok(!html.includes('"identity"'), "identity (name or hull) is never a selectable field");

  const click = (cmd) => els["rail-fields"].fire("click", { target: { dataset: { cmd } } });
  const applyAndPaint = (patch) => {
    persistCalls.length = 0;
    sandbox.SentryOptions.paint({ contactWorkspace: V.applyPatch(settings.contactWorkspace, patch), showUnnamedShips: false });
  };

  // Reorder and choose: each command persists the same list/order the
  // Contacts window editor would produce for the same command.
  click("earlier:status");
  assert.deepEqual(norm(persistCalls.pop()), { contactWorkspace: { fields: ["status", "org", "time"] } },
    "earlier:status swaps with the first field");
  applyAndPaint({ fields: ["status", "org", "time"] });

  click("later:org");
  assert.deepEqual(norm(persistCalls.pop()), { contactWorkspace: { fields: ["status", "time", "org"] } },
    "later:org swaps with the next field");
  applyAndPaint({ fields: ["status", "time", "org"] });

  click("drop:time");
  assert.deepEqual(norm(persistCalls.pop()), { contactWorkspace: { fields: ["status", "org"] } },
    "drop removes the field");
  applyAndPaint({ fields: ["status", "org"] });

  click("include:rep");
  assert.deepEqual(norm(persistCalls.pop()), { contactWorkspace: { fields: ["status", "org", "rep"] } },
    "include adds the field at the end");
  applyAndPaint({ fields: ["status", "org", "rep"] });

  // Rejected no-ops never persist (same rules as the Contacts editor).
  const rejects = [
    "earlier:status", // first field
    "later:rep", // last field
    "drop:kind", // not in the list
    "include:status", // already in the list
    "earlier:identity", // identity is never selectable
    "bogus:org",
  ];
  for (const cmd of rejects) {
    click(cmd);
    assert.equal(persistCalls.length, 0, "no persist for " + cmd);
  }
}

// ─── 4. Existing settings are unchanged after the upgrade ───────────────────
{
  // The stored shape and defaults are untouched: same defaults as before.
  assert.deepEqual(V.defaults().fields, ["org", "status", "time"]);
  assert.equal(V.defaults().flight, "combined");
  assert.equal(V.defaults().links, true);
  assert.equal(V.defaults().limit, 6);

  // A patch through the same path settings.js uses keeps the other
  // preferences (views, selected, limit, ...) intact.
  // t1408 (cross-view filter) added an additive `crossView` default to each
  // normalized view, so compare views with that default stripped and check
  // the added default explicitly.
  const stripCrossView = (views) => views.map((v) => {
    const rest = { ...v };
    delete rest.crossView;
    return rest;
  });
  const saved = V.defaults();
  saved.views[0].name = "SynthWing";
  const before = structuredClone(saved);
  const after = V.applyPatch(saved, { fields: ["status", "org", "time"] });
  assert.deepEqual(after.fields, ["status", "org", "time"]);
  assert.deepEqual(stripCrossView(after.views), stripCrossView(before.views), "views untouched by a fields patch");
  for (const v of after.views) {
    assert.deepEqual(v.crossView, { mode: "off", target: "" }, "added crossView is the off default");
  }
  assert.equal(after.limit, before.limit, "limit untouched");
  assert.equal(after.links, before.links, "links untouched");
  assert.deepEqual(V.normalize(after), after, "still a valid stored shape");

  // The HUD projection reads the same normalized config, so the in-flight
  // chips follow both edits (flight-views.js uses ContactViews.normalize).
  const hud = V.normalize(after);
  assert.deepEqual(hud.fields, ["status", "org", "time"]);
  assert.equal(hud.flight, "combined");
}

console.log("# done test_widget_content_config.js");
