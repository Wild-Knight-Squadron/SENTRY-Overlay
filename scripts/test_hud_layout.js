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
  const messy = HudLayout.normalizeLayout({
    items: [
      { type: "contacts", x: -1, y: 0.5, w: 2, h: 0.01, id: "a" },
      { type: "contacts", x: 0.1, y: 0.1, w: 0.2, h: 0.2, id: "dup" },
      { type: "nope", x: 0, y: 0, w: 0.2, h: 0.2 },
      { type: "feed", x: 0.9, y: 0.9, w: 0.2, h: 0.2, id: "feed" },
    ],
  }, { width: 800, height: 600 });
  assert.strictEqual(messy.items.length, 2);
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
  layout = HudLayout.addItem(layout, "contacts");
  layout = HudLayout.addItem(layout, "contacts");
  assert.strictEqual(layout.items.filter((item) => item.type === "contacts").length, 1);
  layout = HudLayout.addItem(layout, "feed");
  layout = HudLayout.removeItem(layout, "contacts");
  assert.strictEqual(layout.items.length, 1);
  assert.strictEqual(layout.items[0].type, "feed");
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
