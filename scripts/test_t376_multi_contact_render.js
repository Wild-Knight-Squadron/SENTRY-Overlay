// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// (multiple in-game contact lists 1/4), review finding 9: renderer
// test. Each contact widget shows only its own view's filtered contacts;
// an unresolved or missing binding never fails open to the main list; an
// empty list is hidden in play mode and shows a placeholder in config mode;
// converting a legacy side view into a widget does not duplicate it.

// DOM-stub / vm-slice style, same as scripts/test_overlay_config_window.js.
// Real ContactViews + FlightViews modules (no filter-system stubs): the
// bound-widget path must run through the same ContactViews.selectIn path
// as the fixed stacks.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Hud = require("../src/renderer/hud-layout");
const ContactViews = require("../src/renderer/contact-views");

const root = path.join(__dirname, "..");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const flightViewsJs = fs.readFileSync(path.join(root, "src/renderer/flight-views.js"), "utf8");

const HOST = { width: 1920, height: 1080 };
const NOW = Date.now();

// ─── load FlightViews (IIFE on a sandbox root) with the real ContactViews ───

const flightSandbox = { ContactViews, Date, Math, Set, Map, Array, Object, String, Number, Boolean };
flightSandbox.window = flightSandbox;
vm.createContext(flightSandbox);
vm.runInContext(flightViewsJs, flightSandbox, { filename: "flight-views-test" });
const FlightViews = flightSandbox.FlightViews;
assert.ok(FlightViews && typeof FlightViews.rail === "function", "FlightViews loaded");

// ─── slice itemInner (+ its helpers) out of ingame-hud.js ───

function sliceFn(name) {
  const start = ingameHudJs.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} exists`);
  const end = ingameHudJs.indexOf("\nfunction ", start + 10);
  return ingameHudJs.slice(start, end === -1 ? undefined : end);
}

const itemInnerSrc = sliceFn("itemInner");
const escapeHtmlSrc = sliceFn("escapeHtml");
const contactChipSrc = sliceFn("contactChip");
const relativeTimeSrc = sliceFn("relativeTime");

function makeHudState(overrides) {
  const state = {
    editor: false,
    attached: true,
    contacts: [],
    feed: [],
    seenAt: {},
    settings: { hudFeedTtlMs: 180000 },
    ...overrides,
  };
  const sandbox = {
    console,
    state,
    Hud,
    ContactViews,
    Feed: null,
    window: { FlightViews },
    escapeHtml: undefined,
    contactChip: undefined,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    `${escapeHtmlSrc}\n${relativeTimeSrc}\n${contactChipSrc}\n${itemInnerSrc}\nthis.itemInner = itemInner;`,
    sandbox, { filename: "itemInner-test" });
  return { state, itemInner: sandbox.itemInner };
}

// ─── fixture: two enabled saved views + synthetic contacts ───

const WORKSPACE = {
  views: [
    {
      id: "party",
      name: "Party",
      filters: { join: "all", items: [{ f: "party", op: "eq", value: "Yes" }] },
      fields: ["org", "ship", "time"],
      show: true,
      scope: "players",
      side: "right",
      limit: 4,
      sort: "time",
      dir: "asc",
    },
    {
      id: "watch",
      name: "Watchlist",
      filters: { join: "all", items: [{ f: "tags", op: "has", value: "Watch" }] },
      fields: ["org", "tags", "time"],
      show: true,
      scope: "players",
      side: "left",
      limit: 4,
      sort: "time",
      dir: "asc",
    },
  ],
};

// Synthetic handles only (no player data). A is party + watchlisted,
// B is watchlisted only, C matches nothing.
const CONTACTS = [
  { kind: "player", handle: "SynthPilotA", main_org: "WILDKNIGHT", party: true, tags: ["Watch"], lastEvent: "local", lastSeenAt: NOW - 5000 },
  { kind: "player", handle: "SynthPilotB", main_org: "WKS", party: false, tags: ["Watch"], lastEvent: "reader", lastSeenAt: NOW - 30000 },
  { kind: "player", handle: "SynthPilotC", main_org: "", party: false, tags: [], lastEvent: "local", lastSeenAt: NOW - 90000 },
];

function makeModel() {
  const cfg = ContactViews.normalize(WORKSPACE);
  const rows = ContactViews.roster(CONTACTS, cfg, NOW);
  return { cfg, rows };
}

// ─── 1. each widget shows only its own filtered contacts ───

{
  const model = makeModel();
  const partyWidget = { id: "party", type: "contacts", viewId: "party", viewState: Hud.VIEW_STATE_BOUND };
  const watchWidget = { id: "watch", type: "contacts", viewId: "watch", viewState: Hud.VIEW_STATE_BOUND };

  const { itemInner } = makeHudState({ contacts: CONTACTS, editor: false });
  const partyBody = itemInner(partyWidget, model);
  const watchBody = itemInner(watchWidget, model);

  assert.ok(partyBody.includes("SynthPilotA"), "the party widget shows the party member");
  assert.ok(!partyBody.includes("SynthPilotB"), "the party widget hides the non-party contact");
  assert.ok(!partyBody.includes("SynthPilotC"), "the party widget hides the unmatched contact");
  assert.ok(partyBody.includes("Party"), "the party widget shows its own view name");

  assert.ok(watchBody.includes("SynthPilotA"), "the watch widget shows the watchlisted contact");
  assert.ok(watchBody.includes("SynthPilotB"), "the watch widget shows the second watchlisted contact");
  assert.ok(!watchBody.includes("SynthPilotC"), "the watch widget hides the unmatched contact");
  assert.ok(!watchBody.includes("Party"), "the watch widget never shows the other view's name");
  assert.ok(!partyBody.includes("Watchlist"), "the party widget never shows the other view's name");
}

// ─── 2. unresolved / missing bindings never fail open ───

{
  const model = makeModel();
  const unresolved = { id: "bad", type: "contacts", viewId: "", viewState: Hud.VIEW_STATE_UNRESOLVED };
  const missing = { id: "ghost", type: "contacts", viewId: "nosuchview", viewState: Hud.VIEW_STATE_BOUND };

  {
    const { itemInner } = makeHudState({ contacts: CONTACTS, editor: true });
    const badBody = itemInner(unresolved, model);
    assert.ok(badBody.includes("could not be resolved"), "config mode warns on an unresolved binding");
    assert.ok(!badBody.includes("SynthPilot"), "an unresolved binding never shows contacts");
    const ghostBody = itemInner(missing, model);
    assert.ok(ghostBody.includes("View not found"), "config mode warns on a missing view");
    assert.ok(!ghostBody.includes("SynthPilot"), "a missing view never shows every contact");
  }
  {
    const { itemInner } = makeHudState({ contacts: CONTACTS, editor: false });
    assert.strictEqual(itemInner(unresolved, model), "", "play mode hides an unresolved binding");
    assert.strictEqual(itemInner(missing, model), "", "play mode hides a missing view");
  }
}

// ─── 3. empty lists: placeholder in config mode, hidden in play mode ───

{
  const model = makeModel();
  // A view whose filter matches nothing (hostile = Yes; no synthetic contact is hostile).
  const quiet = {
    id: "quiet",
    name: "Quiet",
    filters: { join: "all", items: [{ f: "hostile", op: "eq", value: "Yes" }] },
    fields: ["org", "time"],
    show: true,
    scope: "players",
    side: "right",
    limit: 4,
    sort: "time",
    dir: "asc",
  };
  const emptyModel = {
    cfg: ContactViews.normalize({ views: [...WORKSPACE.views, quiet] }),
    rows: model.rows,
  };
  const emptyWidget = { id: "quiet", type: "contacts", viewId: "quiet", viewState: Hud.VIEW_STATE_BOUND };
  {
    const { itemInner } = makeHudState({ contacts: CONTACTS, editor: true });
    const body = itemInner(emptyWidget, emptyModel);
    assert.ok(body.includes("No matching contacts"), "config mode shows the empty placeholder");
    assert.ok(body.includes("Quiet"), "the placeholder carries the view name");
  }
  {
    const { itemInner } = makeHudState({ contacts: CONTACTS, editor: false });
    assert.strictEqual(itemInner(emptyWidget, emptyModel), "", "play mode hides an empty list");
  }
  // A zero row limit also yields nothing (rail() returns "" for limit 0).
  const zeroModel = {
    cfg: ContactViews.normalize({
      views: [{ ...quiet, limit: 0 }],
    }),
    rows: model.rows,
  };
  const zeroWidget = { id: "quiet", type: "contacts", viewId: "quiet", viewState: Hud.VIEW_STATE_BOUND };
  {
    const { itemInner } = makeHudState({ contacts: CONTACTS, editor: false });
    assert.strictEqual(itemInner(zeroWidget, zeroModel), "", "play mode hides a zero-limit list");
  }
}

// ─── 4. the main widget keeps the primary rail and its custom name ───

{
  const model = makeModel();
  const main = { id: "contacts", type: "contacts", viewId: "", viewState: Hud.VIEW_STATE_UNBOUND };
  {
    const { itemInner } = makeHudState({ contacts: CONTACTS, editor: false });
    const body = itemInner(main, model);
    assert.ok(body.includes("SynthPilotA"), "the main widget shows the primary rail");
    assert.ok(!body.includes("Watchlist"), "the main widget is not a saved view");
  }
  {
    const named = { ...main, name: "Synth Fleet" };
    const { itemInner } = makeHudState({ contacts: CONTACTS, editor: false });
    const body = itemInner(named, model);
    assert.ok(body.includes("Synth Fleet"), "the custom name titles the main widget");
    assert.ok(body.includes("SynthPilotA"), "the custom name keeps the rail");
  }
}

// ─── 5. converting a legacy side view does not duplicate it ───

{
  const model = makeModel();
  let layout = Hud.normalizeLayout({
    items: [
      { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32 },
      { id: "feed", type: "feed", x: 0.78, y: 0.07, w: 0.2, h: 0.38 },
    ],
  }, HOST);
  // Before conversion the enabled side view renders as a fixed stack.
  const before = FlightViews.secondary(model, "left", FlightViews.boundViewIds(layout));
  assert.ok(before.includes("Watchlist"), "the enabled view renders as a side stack before conversion");

  const converted = Hud.convertViewToWidget(layout, "watch", HOST);
  assert.ok(converted, "the conversion succeeds");
  layout = converted.layout;
  // The bound view no longer appears in the fixed stacks...
  const bound = FlightViews.boundViewIds(layout);
  assert.ok(bound.has("watch"), "the converted view is marked bound");
  const after = FlightViews.secondary(model, "left", bound);
  assert.ok(!after.includes("Watchlist"), "the converted view is dropped from the side stacks");
  // ...and renders exactly once, inside its own widget.
  const { itemInner } = makeHudState({ contacts: CONTACTS, editor: false });
  const widget = layout.items.find((row) => row.id === converted.id);
  const widgetBody = itemInner(widget, model);
  assert.ok(widgetBody.includes("Watchlist"), "the converted widget renders the view");
  const occurrences = (widgetBody.match(/SynthPilotB/g) || []).length;
  assert.strictEqual(occurrences, 1, "the converted view's contact appears exactly once in the widget");
  // Converting the same view again is refused (no second widget).
  assert.strictEqual(Hud.convertViewToWidget(layout, "watch", HOST), null,
    "a converted view cannot be converted again");
  assert.strictEqual(layout.items.filter((row) => row.viewId === "watch").length, 1,
    "exactly one widget binds the view");
}

// ─── 6. review rounds 4-5: the original Contacts widget's headers. The
// unnamed widget renders the primary rail ALONE (private main draws
// no header above it); the default "Contacts" header belongs only to
// the fallback renderings (chip list / "no matching rows"), where a
// custom name titles the widget in ADDITION to the default header. ───

{
  const model = makeModel();
  const main = { id: "contacts", type: "contacts" };
  {
    // Unnamed widget on the primary rail: rail alone, NO panel-head header
    // (the rail keeps its own flight-rail title header, as on main).
    const { itemInner } = makeHudState({ contacts: CONTACTS, editor: true });
    const body = itemInner(main, model);
    assert.ok(!body.includes('class="ingame-panel-head"'),
      "the unnamed primary rail renders alone with no panel header");
    assert.ok(body.includes("SynthPilotA"), "the rail path still shows the rail");
  }
  {
    // Custom-named widget on the primary rail: the custom-name header only.
    const { itemInner } = makeHudState({ contacts: CONTACTS, editor: true });
    const body = itemInner({ ...main, name: "Squad" }, model);
    assert.ok(body.includes('<header class="ingame-panel-head">Squad</header>'),
      "a custom name titles the widget above the rail");
    assert.ok(!body.includes('>Contacts<'),
      "the default header never appears on the rail path");
    assert.ok(body.includes("SynthPilotA"), "the rail still renders under the custom name");
  }
  {
    // Chip fallback, unnamed (no contacts at all): the default header stays.
    const { itemInner } = makeHudState({ contacts: [], editor: true });
    const body = itemInner(main, model);
    assert.ok(body.includes('<header class="ingame-panel-head">Contacts</header>'),
      "the unnamed chip fallback keeps the default header");
  }
  {
    // Chip fallback, unnamed (contacts but no model): same default header.
    const { itemInner } = makeHudState({ contacts: CONTACTS, editor: true });
    const body = itemInner(main, null);
    assert.ok(body.includes('<header class="ingame-panel-head">Contacts</header>'),
      "the chip fallback keeps the default header too");
  }
  {
    // Chip fallback, custom name: the custom-name header PLUS the default
    // header (the fallback rendering always showed the default header).
    const { itemInner } = makeHudState({ contacts: [], editor: true });
    const body = itemInner({ ...main, name: "Squad" }, model);
    assert.ok(body.includes('<header class="ingame-panel-head">Squad</header>'),
      "a custom name titles the chip fallback");
    assert.ok(body.includes('<header class="ingame-panel-head">Contacts</header>'),
      "the chip fallback keeps its default header under the custom name");
  }
}

// ─── 7. review round 4: config mode shows the missing-view warning and the
// empty placeholder even when there are no contacts (finding 2). ───

{
  const model = makeModel();
  const emptyModel = { cfg: model.cfg, rows: [] };
  const missing = { id: "ghost", type: "contacts", viewId: "nosuchview", viewState: Hud.VIEW_STATE_BOUND };
  const unresolved = { id: "bad", type: "contacts", viewId: "", viewState: Hud.VIEW_STATE_UNRESOLVED };
  {
    // No contacts at all: both editor messages still render.
    const { itemInner } = makeHudState({ contacts: [], editor: true });
    const ghostBody = itemInner(missing, emptyModel);
    assert.ok(ghostBody.includes("View not found"),
      "config mode warns on a missing view even with no contacts");
    assert.ok(!ghostBody.includes("SynthPilot"), "a missing view never shows contacts");
    const badBody = itemInner(unresolved, emptyModel);
    assert.ok(badBody.includes("could not be resolved"),
      "config mode warns on an unresolved binding even with no contacts");
  }
  {
    // No model (the projection has not built rows yet): same messages.
    const { itemInner } = makeHudState({ contacts: [], editor: true });
    assert.ok(itemInner(missing, null).includes("View not found"),
      "config mode warns on a missing view with no model");
  }
  {
    // Empty view, empty rows: the placeholder renders.
    const quiet = {
      id: "quiet",
      name: "Quiet",
      filters: { join: "all", items: [{ f: "hostile", op: "eq", value: "Yes" }] },
      fields: ["org", "time"],
      show: true,
      scope: "players",
      side: "right",
      limit: 4,
      sort: "time",
      dir: "asc",
    };
    const quietModel = {
      cfg: ContactViews.normalize({ views: [...WORKSPACE.views, quiet] }),
      rows: [],
    };
    const quietWidget = { id: "quiet", type: "contacts", viewId: "quiet", viewState: Hud.VIEW_STATE_BOUND };
    const { itemInner } = makeHudState({ contacts: [], editor: true });
    const body = itemInner(quietWidget, quietModel);
    assert.ok(body.includes("No matching contacts"),
      "config mode shows the empty placeholder with no contacts");
    assert.ok(body.includes("Quiet"), "the placeholder carries the view name");
  }
  {
    // Play mode still hides everything (empty lists stay hidden).
    const { itemInner } = makeHudState({ contacts: [], editor: false });
    assert.strictEqual(itemInner(missing, emptyModel), "",
      "play mode hides a missing view with no contacts");
    assert.strictEqual(itemInner(unresolved, emptyModel), "",
      "play mode hides an unresolved binding with no contacts");
  }
}

console.log("t376 multi-contact render tests passed");
console.log("# done test_t376_multi_contact_render.js");
