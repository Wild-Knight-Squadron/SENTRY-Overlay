// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const HudLayout = require("../src/renderer/hud-layout");

{
  const layout = HudLayout.withDefaults(null, { width: 1920, height: 1080 });
  assert.strictEqual(layout.items.length, 2);
  assert.ok(layout.items.some((item) => item.type === "contacts"));
  assert.ok(layout.items.some((item) => item.type === "feed"));
  assert.strictEqual(layout.host.width, 1920);
}

{
  const empty = HudLayout.withDefaults({ items: [] }, { width: 800, height: 600 });
  assert.strictEqual(empty.items.length, 0);
}

{
  // (multiple contact lists 1/4): contacts may repeat with unique ids;
  // unknown types and the second feed are still dropped.
  const messy = HudLayout.normalizeLayout({
    items: [
      { type: "contacts", x: -1, y: 0.5, w: 2, h: 0.01, id: "a" },
      { type: "contacts", x: 0.1, y: 0.1, w: 0.2, h: 0.2, id: "dup" },
      { type: "nope", x: 0, y: 0, w: 0.2, h: 0.2 },
      { type: "feed", x: 0.9, y: 0.9, w: 0.2, h: 0.2, id: "feed" },
      { type: "feed", x: 0.5, y: 0.5, w: 0.2, h: 0.2, id: "feed2" },
    ],
  }, { width: 800, height: 600 });
  assert.strictEqual(messy.items.length, 3);
  assert.strictEqual(messy.items.filter((item) => item.type === "contacts").length, 2,
    "two contact widgets survive");
  assert.strictEqual(messy.items.filter((item) => item.type === "feed").length, 1,
    "the intel feed stays limited to one widget");
  assert.deepStrictEqual(
    messy.items.filter((item) => item.type === "contacts").map((item) => item.id),
    ["a", "dup"], "unique ids are kept");
  const contacts = messy.items.find((item) => item.type === "contacts");
  assert.ok(contacts.w <= 1);
  assert.ok(contacts.x >= 0);
  assert.ok(contacts.h >= HudLayout.MIN_FRAC);
  const feed = messy.items.find((item) => item.type === "feed");
  assert.ok(feed.x + feed.w <= 1 + 1e-9);
  assert.ok(feed.y + feed.h <= 1 + 1e-9);
}

{
  const serialized = HudLayout.serializeLayout(HudLayout.defaultLayout({ width: 2560, height: 1440 }));
  assert.strictEqual(serialized.host.aspect, 2560 / 1440);
  const restored = HudLayout.normalizeLayout(serialized, { width: 1280, height: 720 });
  assert.strictEqual(restored.items[0].type, "contacts");
  const px1080 = HudLayout.itemToPixels(serialized.items[0], { width: 1920, height: 1080 });
  const px720 = HudLayout.itemToPixels(serialized.items[0], { width: 1280, height: 720 });
  assert.ok(Math.abs(px1080.x / 1920 - px720.x / 1280) < 0.02);
}

{
  let layout = HudLayout.normalizeLayout({ items: [] });
  // : the feed stays single-instance; contacts may repeat, but only as
  // view-bound widgets (review finding 6: a second UNBOUND contacts widget
  // would duplicate the main list and is refused).
  layout = HudLayout.addItem(layout, "contacts", undefined, { viewId: "party" });
  layout = HudLayout.addItem(layout, "contacts", undefined, { viewId: "watch" });
  assert.strictEqual(layout.items.filter((item) => item.type === "contacts").length, 2,
    "two view-bound contact widgets are allowed");
  layout = HudLayout.addItem(layout, "contacts");
  assert.strictEqual(layout.items.filter((item) => item.type === "contacts").length, 2,
    "a second unbound contacts widget is refused");
  layout = HudLayout.addItem(layout, "feed");
  layout = HudLayout.addItem(layout, "feed");
  assert.strictEqual(layout.items.filter((item) => item.type === "feed").length, 1,
    "the feed never duplicates");
  assert.strictEqual(layout.items.length, 3);
  layout = HudLayout.removeItem(layout, "contacts");
  assert.strictEqual(layout.items.length, 2, "remove drops one widget, not the whole type");
  assert.deepStrictEqual(layout.items.map((row) => row.type), ["contacts", "feed"],
    "the remaining contacts widget keeps its place");
  // With no contacts widget on the layout, an unbound add is allowed again
  // (the main list itself).
  layout = HudLayout.removeItem(layout, "party");
  layout = HudLayout.removeItem(layout, "watch");
  layout = HudLayout.addItem(layout, "contacts");
  assert.strictEqual(layout.items.filter((item) => item.type === "contacts").length, 1,
    "the main list can always be added when none is placed");
}

{
  // : a type match removes exactly one widget, never every widget of
  // that type (contacts may repeat now).
  let layout = HudLayout.normalizeLayout({
    items: [
      { id: "contacts", type: "contacts", x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      { id: "watch", type: "contacts", viewId: "watch", x: 0.4, y: 0.1, w: 0.2, h: 0.2 },
      { id: "feed", type: "feed", x: 0.7, y: 0.1, w: 0.2, h: 0.2 },
    ],
  });
  layout = HudLayout.removeItem(layout, "contacts");
  assert.strictEqual(layout.items.length, 2, "a type match drops one widget only");
  assert.deepStrictEqual(layout.items.map((row) => row.id), ["watch", "feed"]);
  // An id match still wins and keeps its binding intact.
  layout = HudLayout.removeItem(layout, "watch");
  assert.deepStrictEqual(layout.items.map((row) => row.id), ["feed"]);
}

// ─── (multiple contact lists 1/4): viewId binding + migration ───

{
  // A bound contact widget round-trips through serialize (viewId survives).
  const host = { width: 1920, height: 1080 };
  let layout = HudLayout.normalizeLayout({
    items: [
      { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32 },
      { id: "watch", type: "contacts", viewId: "watch", x: 0.3, y: 0.1, w: 0.16, h: 0.2 },
    ],
  }, host);
  assert.strictEqual(layout.items.length, 2);
  assert.strictEqual(layout.items[1].viewId, "watch", "the binding survives normalize");
  const serialized = HudLayout.serializeLayout(layout);
  assert.strictEqual(serialized.items[1].viewId, "watch", "the binding survives serialize");
  const restored = HudLayout.normalizeLayout(serialized, host);
  assert.strictEqual(restored.items[1].viewId, "watch", "the binding round-trips");
  // An unbound (legacy) contacts item serializes without a viewId key.
  assert.ok(!Object.hasOwn(serialized.items[0], "viewId"));
}

{
  // A bound widget survives moveItem (drag/resize edits the box only).
  const host = { width: 1000, height: 1000 };
  let layout = HudLayout.normalizeLayout({
    items: [{ id: "watch", type: "contacts", viewId: "watch", x: 0.2, y: 0.2, w: 0.2, h: 0.2 }],
  }, host);
  layout = HudLayout.moveItem(layout, "watch", { x: 40, y: 48, width: 200, height: 160 }, host);
  assert.strictEqual(layout.items[0].viewId, "watch", "the binding survives a drag");
}

{
  // addItem binds a new contact widget to a view id; an invalid or already
  // bound view id never fails open to an unbound main list (review finding
  // 6): an invalid id marks the widget unresolved, a duplicate is refused.
  const host = { width: 1000, height: 1000 };
  let layout = HudLayout.addItem({ items: [] }, "contacts", host, { id: "watch", viewId: "watch" });
  assert.strictEqual(layout.items[0].id, "watch");
  assert.strictEqual(layout.items[0].viewId, "watch");
  layout = HudLayout.addItem(layout, "contacts", host, { viewId: "watch" });
  assert.strictEqual(layout.items.length, 1,
    "a duplicate viewId is refused, not silently unbound");
  layout = HudLayout.addItem(layout, "contacts", host, { viewId: "BAD ID!" });
  assert.strictEqual(layout.items.length, 2,
    "an invalid viewId keeps the widget");
  assert.strictEqual(layout.items[1].viewId, "");
  assert.strictEqual(layout.items[1].viewState, HudLayout.VIEW_STATE_UNRESOLVED,
    "an invalid viewId marks the widget unresolved");
  // Feed never carries a viewId, even when asked.
  layout = HudLayout.addItem(layout, "feed", host, { viewId: "watch" });
  assert.ok(!layout.items[2].viewId, "feed items never bind to a view");
}

{
  // Migration: an old saved layout (single contacts item, no viewId
  // anywhere) normalizes unchanged, and the legacy "contacts" id survives.
  const legacy = {
    host: { width: 1920, height: 1080 },
    items: [
      { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32, settings: { opacity: 0.6, sizePct: 100 } },
      { id: "feed", type: "feed", x: 0.78, y: 0.07, w: 0.2, h: 0.38, settings: { opacity: 0.6, sizePct: 100 } },
    ],
  };
  const migrated = HudLayout.normalizeLayout(legacy, { width: 1920, height: 1080 });
  assert.strictEqual(migrated.items.length, 2);
  assert.strictEqual(migrated.items[0].id, "contacts", "the legacy id is kept");
  assert.strictEqual(migrated.items[0].viewId, "", "an old item stays unbound");
  assert.deepStrictEqual(
    migrated.items.map((item) => item.id),
    ["contacts", "feed"], "item order is preserved");
}

{
  // The cap matches the saved-view limit (32): a saved layout never
  // silently discards a widget the user placed (review finding 8), while
  // a corrupt or hand-edited layout stays bounded.
  assert.strictEqual(HudLayout.MAX_CONTACT_ITEMS, 32,
    "the contact cap matches the saved-view limit");
  const many = { items: [] };
  for (let i = 0; i < 40; i++) many.items.push({ id: `c${i}`, type: "contacts" });
  const capped = HudLayout.normalizeLayout(many);
  assert.strictEqual(capped.items.length, HudLayout.MAX_CONTACT_ITEMS,
    "the contact cap is enforced on normalize");
  const saved = { items: [] };
  for (let i = 0; i < HudLayout.MAX_CONTACT_ITEMS; i++) {
    saved.items.push({ id: `v${i}`, type: "contacts", viewId: `view${i}` });
  }
  const kept = HudLayout.normalizeLayout(saved);
  assert.strictEqual(kept.items.length, HudLayout.MAX_CONTACT_ITEMS,
    "a full saved layout of view-bound widgets is kept whole");
}

{
  const host = { width: 1000, height: 1000 };
  let layout = HudLayout.addItem({ items: [] }, "contacts", host);
  layout = HudLayout.moveItem(layout, "contacts", { x: 17, y: 19, width: 200, height: 160 }, host);
  const px = HudLayout.itemToPixels(layout.items[0], host);
  assert.strictEqual(px.x % HudLayout.GRID_PX, 0);
  assert.strictEqual(px.y % HudLayout.GRID_PX, 0);
}

assert.strictEqual(HudLayout.toastOpacity(0, 1000), 1);
assert.strictEqual(HudLayout.toastOpacity(1000, 1000), 0);
assert.ok(HudLayout.toastOpacity(850, 1000) < 1);
assert.ok(HudLayout.toastOpacity(850, 1000) > 0);

{
  const now = 10_000;
  const seenAt = HudLayout.rememberSeen({}, [{ id: "a" }, { id: "b" }], { now: now - 850 });
  const ttlMs = 1000;
  const visible = HudLayout.visibleFeedToasts(
    [{ id: "a" }, { id: "b" }, { id: "c" }],
    { now, ttlMs, seenAt, keyOf: (item) => item.id },
  );
  assert.strictEqual(visible.length, 3);
  const a = visible.find((row) => row.key === "a");
  assert.ok(a.opacity < 1);
  assert.ok(a.opacity > 0);
  const c = visible.find((row) => row.key === "c");
  assert.strictEqual(c.opacity, 1);
  const late = HudLayout.visibleFeedToasts(
    [{ id: "a" }],
    { now: now + 2000, ttlMs, seenAt, keyOf: (item) => item.id },
  );
  assert.strictEqual(late.length, 0);
}

// ─── review finding 9: required regression tests ───

{
  // Three contact widgets survive save, reload, move, resize and opacity
  // changes independently: each keeps its own box, binding and settings.
  const host = { width: 1920, height: 1080 };
  let layout = HudLayout.normalizeLayout({
    items: [
      { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32,
        settings: { opacity: 0.8, sizePct: 100 } },
      { id: "party", type: "contacts", viewId: "party", x: 0.3, y: 0.1, w: 0.16, h: 0.2,
        settings: { opacity: 0.6, sizePct: 90 } },
      { id: "watch", type: "contacts", viewId: "watch", x: 0.55, y: 0.4, w: 0.2, h: 0.25,
        settings: { opacity: 1, sizePct: 110 } },
    ],
  }, host);
  assert.strictEqual(layout.items.length, 3);
  // Save + reload.
  const restored = HudLayout.normalizeLayout(HudLayout.serializeLayout(layout), host);
  assert.strictEqual(restored.items.length, 3, "all three widgets survive the round trip");
  assert.deepStrictEqual(
    restored.items.map((row) => row.viewId || ""),
    ["", "party", "watch"], "bindings survive the round trip");
  // Move one widget.
  const moved = HudLayout.moveItem(restored, "party", { x: 300, y: 200, width: 220, height: 180 }, host);
  // Resize another.
  const resized = HudLayout.moveItem(moved, "watch", { x: 1000, y: 400, width: 260, height: 300 }, host);
  // Opacity change on the third (via setWidgetSettings).
  const final = HudLayout.setWidgetSettings(resized, "contacts", { opacity: 0.4 });
  const byId = new Map(final.items.map((row) => [row.id, row]));
  assert.notStrictEqual(byId.get("party").x, restored.items.find((r) => r.id === "party").x,
    "the moved widget moved");
  assert.strictEqual(byId.get("party").viewId, "party", "the moved widget keeps its binding");
  assert.strictEqual(byId.get("watch").w * 1920 >= 250 && byId.get("watch").w * 1920 <= 270,
    true, "the resized widget keeps its own new box");
  assert.strictEqual(byId.get("watch").viewId, "watch", "the resized widget keeps its binding");
  assert.strictEqual(byId.get("contacts").settings.opacity, 0.4,
    "the opacity edit lands on the main widget only");
  assert.notStrictEqual(byId.get("party").settings.opacity, 0.4,
    "the other widgets keep their own opacity");
  assert.notStrictEqual(byId.get("watch").settings.opacity, 0.4,
    "the third widget keeps its own opacity");
  // And the whole thing survives another save/reload.
  const again = HudLayout.normalizeLayout(HudLayout.serializeLayout(final), host);
  const againById = new Map(again.items.map((row) => [row.id, row]));
  assert.strictEqual(againById.get("contacts").settings.opacity, 0.4,
    "the opacity edit persists");
  assert.deepStrictEqual(
    again.items.map((row) => row.viewId || ""),
    ["", "party", "watch"], "bindings persist after the edits");
}

{
  // review finding 4: the main contacts widget carries an optional
  // custom name through normalize, serialize, move and settings.
  const host = { width: 1920, height: 1080 };
  let layout = HudLayout.normalizeLayout({
    items: [{ id: "contacts", type: "contacts", x: 0.01, y: 0.07, w: 0.18, h: 0.32, name: "Synth Fleet" }],
  }, host);
  assert.strictEqual(layout.items[0].name, "Synth Fleet");
  const serialized = HudLayout.serializeLayout(layout);
  assert.strictEqual(serialized.items[0].name, "Synth Fleet", "the name survives serialize");
  layout = HudLayout.moveItem(layout, "contacts", { x: 30, y: 40, width: 220, height: 200 }, host);
  assert.strictEqual(layout.items[0].name, "Synth Fleet", "the name survives a drag");
  layout = HudLayout.setWidgetSettings(layout, "contacts", { name: "Renamed" });
  assert.strictEqual(layout.items[0].name, "Renamed", "settings can rename the main widget");
  layout = HudLayout.setWidgetSettings(layout, "contacts", { name: "" });
  assert.ok(!layout.items[0].name, "an empty name clears it");
  // A bound widget never carries the custom name (its view names it).
  const bound = HudLayout.normalizeLayout({
    items: [{ id: "party", type: "contacts", viewId: "party", x: 0.3, y: 0.1, w: 0.16, h: 0.2, name: "Ignored" }],
  }, host);
  assert.ok(!bound.items[0].name, "a bound widget drops a stray name");
}

{
  // review finding 2: convertViewToWidget converts one legacy side
  // view into an independent bound widget; a second conversion of the same
  // view is refused.
  const host = { width: 1920, height: 1080 };
  const layout = HudLayout.normalizeLayout({
    items: [
      { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32 },
      { id: "feed", type: "feed", x: 0.78, y: 0.07, w: 0.2, h: 0.38 },
    ],
  }, host);
  const converted = HudLayout.convertViewToWidget(layout, "party", host);
  assert.ok(converted, "a valid view id converts");
  assert.strictEqual(converted.layout.items.length, 3);
  const widget = converted.layout.items.find((row) => row.id === converted.id);
  assert.strictEqual(widget.type, "contacts");
  assert.strictEqual(widget.viewId, "party");
  assert.strictEqual(widget.viewState, HudLayout.VIEW_STATE_BOUND);
  // The converted widget survives save/reload bound.
  const restored = HudLayout.normalizeLayout(HudLayout.serializeLayout(converted.layout), host);
  const again = restored.items.find((row) => row.id === converted.id);
  assert.strictEqual(again.viewId, "party", "the conversion persists");
  // A second conversion of the same view is refused.
  assert.strictEqual(HudLayout.convertViewToWidget(converted.layout, "party", host), null,
    "the same view converts once");
  // An invalid view id is refused.
  assert.strictEqual(HudLayout.convertViewToWidget(layout, "BAD ID!", host), null,
    "an invalid view id does not convert");
  // Converting two different views yields two widgets, each bound once.
  const two = HudLayout.convertViewToWidget(converted.layout, "watch", host);
  assert.ok(two && two.layout.items.length === 4);
  assert.deepStrictEqual(
    two.layout.items.filter((row) => row.viewId).map((row) => row.viewId).sort(),
    ["party", "watch"]);
}

{
  // review finding 3: mainContactsItem anchors on the legacy "contacts"
  // id wherever it sits in the item list, and returns null when it is gone.
  const later = { items: [
    { id: "watch", type: "contacts", viewId: "watch", x: 0.3, y: 0.1, w: 0.2, h: 0.2 },
    { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32 },
  ] };
  assert.strictEqual(HudLayout.mainContactsItem(later).id, "contacts",
    "the legacy id anchors the side stacks even when it sits later");
  const removed = { items: [
    { id: "watch", type: "contacts", viewId: "watch", x: 0.3, y: 0.1, w: 0.2, h: 0.2 },
  ] };
  assert.strictEqual(HudLayout.mainContactsItem(removed), null,
    "a removed main widget anchors nothing (side lists stay hidden)");
  // A different unbound widget is NOT the original main widget.
  const other = { items: [
    { id: "contacts-1", type: "contacts", x: 0.3, y: 0.1, w: 0.2, h: 0.2 },
  ] };
  assert.strictEqual(HudLayout.mainContactsItem(other), null,
    "an unbound widget with a new id is not the original main widget");
}

{
  // review finding 1: syncWidgetSet keeps the widget set equal on every
  // monitor while each monitor keeps its own boxes.
  const hostA = { width: 1920, height: 1080 };
  const hostB = { width: 2560, height: 1440 };
  const ref = HudLayout.normalizeLayout({
    items: [
      { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32 },
      { id: "watch", type: "contacts", viewId: "watch", x: 0.4, y: 0.2, w: 0.2, h: 0.25,
        settings: { opacity: 0.7, sizePct: 100 } },
    ],
  }, hostA);
  const target = HudLayout.normalizeLayout({
    items: [
      { id: "contacts", type: "contacts", x: 0.5, y: 0.5, w: 0.3, h: 0.4 },
    ],
  }, hostB);
  const synced = HudLayout.syncWidgetSet(target, ref, hostB);
  assert.strictEqual(synced.items.length, 2, "the missing widget is added on the other monitor");
  const byId = new Map(synced.items.map((row) => [row.id, row]));
  assert.strictEqual(byId.get("contacts").x, 0.5, "the surviving widget keeps its own box");
  assert.strictEqual(byId.get("watch").viewId, "watch", "the added widget carries the binding");
  // Removing on one monitor removes everywhere: sync the other way.
  const refWithout = HudLayout.removeItem(ref, "watch");
  const syncedBack = HudLayout.syncWidgetSet(target, refWithout, hostB);
  assert.ok(!syncedBack.items.some((row) => row.id === "watch"),
    "a removed widget is removed from the other monitor too");
  // A binding change on one monitor propagates to the other.
  const renamed = HudLayout.setWidgetSettings(ref, "watch", { viewId: "party" });
  const syncedRename = HudLayout.syncWidgetSet(synced, renamed, hostB);
  assert.strictEqual(syncedRename.items.find((row) => row.id === "watch").viewId, "party",
    "a view rebinding propagates to every monitor");
}

{
  // migration fixture (0.1.141): the main list, the feed and two
  // enabled saved views with two monitor layouts load unchanged, placement
  // untouched, and loading twice is stable. The removed-main-widget case
  // keeps the side lists anchored to nothing (renderer hides them).
  const hostA = { width: 1920, height: 1080 };
  const hostB = { width: 3440, height: 1440 };
  const fixture = {
    hudLayout: {
      host: hostA,
      items: [
        { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32,
          settings: { opacity: 0.6, sizePct: 100 } },
        { id: "feed", type: "feed", x: 0.78, y: 0.07, w: 0.2, h: 0.38,
          settings: { opacity: 0.6, sizePct: 100 } },
      ],
    },
    hudLayoutByKey: {
      "1920x1080": {
        host: hostA,
        items: [
          { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32,
            settings: { opacity: 0.6, sizePct: 100 } },
          { id: "feed", type: "feed", x: 0.78, y: 0.07, w: 0.2, h: 0.38,
            settings: { opacity: 0.6, sizePct: 100 } },
        ],
      },
      "3440x1440": {
        host: hostB,
        items: [
          { id: "contacts", type: "contacts", x: 0.008, y: 0.05, w: 0.14, h: 0.28,
            settings: { opacity: 0.6, sizePct: 100 } },
          { id: "feed", type: "feed", x: 0.82, y: 0.05, w: 0.16, h: 0.34,
            settings: { opacity: 0.6, sizePct: 100 } },
        ],
      },
    },
  };
  const load = (saved, host) => HudLayout.normalizeLayout(saved, host);
  for (const [key, saved] of Object.entries(fixture.hudLayoutByKey)) {
    const host = key === "1920x1080" ? hostA : hostB;
    const first = load(saved, host);
    const second = load(HudLayout.serializeLayout(first), host);
    assert.deepStrictEqual(
      second.items.map((row) => [row.id, row.x, row.y, row.w, row.h]),
      first.items.map((row) => [row.id, row.x, row.y, row.w, row.h]),
      `the ${key} layout loads twice with identical placement`);
    assert.strictEqual(first.items[0].id, "contacts", "the main list keeps its legacy id");
    assert.strictEqual(first.items[0].viewId, "", "the main list stays unbound");
    assert.strictEqual(HudLayout.mainContactsItem(first).id, "contacts",
      "the main widget anchors the legacy side stacks");
  }
  // Removed main widget: the side stacks anchor to nothing.
  const removedMain = HudLayout.removeItem(fixture.hudLayout, "contacts");
  assert.strictEqual(HudLayout.mainContactsItem(removedMain), null,
    "a removed main widget keeps the side lists hidden");
}

{
  // review round 3 (minor): re-adding a single-instance type restores
  // its legacy preset id. Remove the feed, add it again: the widget must be
  // the "feed" item again, never a suffixed variant.
  const host = { width: 1920, height: 1080 };
  let layout = HudLayout.addItem(HudLayout.defaultLayout(host), "feed", host);
  assert.strictEqual(layout.items.find((row) => row.type === "feed").id, "feed",
    "adding the feed to the default layout keeps the preset id");
  layout = HudLayout.removeItem(layout, "feed");
  layout = HudLayout.addItem(layout, "feed", host);
  assert.strictEqual(layout.items.find((row) => row.type === "feed").id, "feed",
    "remove then re-add restores the legacy feed id");
  // A contacts add never reuses the legacy "contacts" id (that id is the
  // main widget's anchor): it keeps its unique generated id.
  let fresh = HudLayout.removeItem(HudLayout.defaultLayout(host), "contacts");
  fresh = HudLayout.addItem(fresh, "contacts", host, { viewId: "party" });
  assert.ok(!fresh.items.some((row) => row.id === "contacts"),
    "a contacts add never reuses the legacy main id");
}

{
  // review round 3, finding 1: pickWidgetLayout chooses the widget set
  // for a layout. The newest non-empty candidate wins (keyed layouts are
  // the live stores; a stale fallback never wins again), an intentionally
  // empty layout stays empty, and a candidate from another host size is
  // re-boxed while every binding, custom name and setting is kept.
  const hostA = { width: 1920, height: 1080 };
  const hostB = { width: 3840, height: 2160 };
  const fallback = HudLayout.serializeLayout({
    host: hostA,
    items: [
      { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32 },
      { id: "feed", type: "feed", x: 0.78, y: 0.07, w: 0.2, h: 0.38 },
    ],
  });
  const keyB = HudLayout.serializeLayout({
    host: hostB,
    items: [
      { id: "contacts", type: "contacts", name: "Squad", x: 0.02, y: 0.05, w: 0.16, h: 0.3 },
      { id: "feed", type: "feed", x: 0.8, y: 0.05, w: 0.18, h: 0.34 },
      { id: "view-party", type: "contacts", viewId: "party", x: 0.4, y: 0.4, w: 0.16, h: 0.2 },
    ],
  });
  // The newest candidate (keyB) wins over the stale fallback.
  const picked = HudLayout.pickWidgetLayout([fallback, keyB], hostA);
  assert.deepStrictEqual(picked.items.map((row) => row.id).sort(),
    ["contacts", "feed", "view-party"],
    "the newest non-empty candidate supplies the widget set");
  assert.strictEqual(picked.items.find((row) => row.id === "contacts").name, "Squad",
    "the custom name is kept on the new monitor");
  assert.strictEqual(picked.items.find((row) => row.id === "view-party").viewId, "party",
    "the binding is kept on the new monitor");
  // Same host size: the candidate's own boxes are kept verbatim.
  const sameHost = HudLayout.pickWidgetLayout([fallback, keyB], hostB);
  assert.deepStrictEqual(sameHost.items.map((row) => [row.id, row.x, row.y]),
    keyB.items.map((row) => [row.id, row.x, row.y]),
    "a same-host candidate keeps its own fractional boxes");
  // Different host size: boxes are re-computed for the target host, the
  // set, bindings and names are not.
  const reboxed = HudLayout.pickWidgetLayout([fallback, keyB], hostA);
  assert.deepStrictEqual(reboxed.items.map((row) => row.id).sort(),
    ["contacts", "feed", "view-party"],
    "the widget set survives the re-box for another host size");
  assert.strictEqual(reboxed.items.find((row) => row.id === "view-party").viewId, "party",
    "the binding survives the re-box");
  assert.strictEqual(reboxed.items.find((row) => row.id === "contacts").name, "Squad",
    "the custom name survives the re-box");
  // An all-empty candidate set stays empty; an empty newest candidate never
  // wins over a known set (the live stores keep the widgets).
  const emptied = HudLayout.serializeLayout({ host: hostA, items: [] });
  assert.deepStrictEqual(HudLayout.pickWidgetLayout([fallback, emptied], hostA).items.map((row) => row.id).sort(),
    ["contacts", "feed"],
    "an empty newest candidate never wins over a known set");
  assert.deepStrictEqual(HudLayout.pickWidgetLayout([emptied], hostA).items, [],
    "an all-empty candidate set stays empty (the removed-everything case)");
  // Junk candidates are skipped; with nothing known at all the caller's
  // last-resort default layout applies (pickWidgetLayout returns null).
  assert.strictEqual(HudLayout.pickWidgetLayout([null, { items: "nope" }], hostA), null,
    "nothing known anywhere leaves the choice to the caller's defaults");
}

assert.strictEqual(HudLayout.compactContact({ kind: "ship", handle: "x" }), null);
assert.deepStrictEqual(
  HudLayout.compactContact({ handle: "SynthPilotA", main_org: "WILDKNIGHT", party: true, lastSeenAt: 9 }),
  {
    handle: "SynthPilotA",
    org: "WILDKNIGHT",
    reputation: undefined,
    party: true,
    lastEvent: "",
    lastSeenAt: 9,
  },
);

console.log("hud-layout tests passed");
console.log("# done test_hud_layout.js");
