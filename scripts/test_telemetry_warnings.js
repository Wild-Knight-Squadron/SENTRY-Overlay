// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// TEL-138-06 (): acceptance tests for the local survival/ship warnings.

// - Each warning fires and clears on its own fixture sequence (low oxygen,
// low hunger, low thirst, low hydrogen fuel, hit light, missile light,
// downed event).
// - Flicker sequences (condition appears and disappears before the
// debounce) produce exactly one warning, never two.
// - A warning that fired re-arms only after the value recovers past the
// threshold plus the recovery margin; hovering at the threshold does not
// re-fire it.
// - Disabled warnings never fire and never leave stale toasts.
// - Absent data never fires and never clears an already-fired warning.
// - The renderer toast module builds and renders the toasts and the
// Options UI list is wired (settings.html + settings.js).
// - Privacy: the monitor works only from the exported state; no uec_balance
// or raw entity ids appear in any output.
// - Full suite green.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const tw = require("../src/main/telemetry-warnings.js");
const wt = require("../src/renderer/warning-toasts.js");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function book(overrides) {
  const b = tw.defaultWarnings();
  if (overrides) {
    for (const id of Object.keys(overrides)) {
      if (b[id]) Object.assign(b[id], overrides[id]);
    }
  }
  return b;
}

function state(over) {
  const s = { player: { oxygen: null, hunger: null, thirst: null, health: null }, ship: { hydrogenFuel: null, warnings: {} } };
  if (over) {
    if (over.player) Object.assign(s.player, over.player);
    if (over.ship) Object.assign(s.ship, over.ship);
  }
  return s;
}

function clock() {
  let t = 0;
  return { now: () => t, step: (ms) => { t += ms; } };
}

function fireIds(result) {
  return result.toasts.map((t) => t.id);
}

// ---------------------------------------------------------------------------
// 1. Warning book normalization
// ---------------------------------------------------------------------------
{
  const d = tw.defaultWarnings();
  assert.strictEqual(Object.keys(d).length, tw.WARNINGS.length, "default book has every warning");
  assert.strictEqual(d.lowOxygen.enabled, true);
  assert.strictEqual(d.lowOxygen.threshold, 0.25);
  assert.strictEqual(d.unbreathable.enabled, false);
  assert.strictEqual(d.radiation.enabled, false);
  assert.strictEqual(d.lowHydrogenFuel.threshold, 20);
  assert.strictEqual(d.hit.enabled, true);
  assert.strictEqual(d.missile.enabled, true);
  assert.strictEqual(d.downed.enabled, true);

  // Junk over a default: unknown ids dropped, junk entries fall back.
  const n = tw.normalizeWarnings({ lowOxygen: { enabled: "nope", threshold: "junk" }, bogus: { enabled: true } });
  assert.strictEqual(n.lowOxygen.enabled, true, "junk enabled falls back to default");
  assert.strictEqual(n.lowOxygen.threshold, 0.25, "junk threshold falls back to default");
  assert.ok(!("bogus" in n), "unknown ids dropped");

  // Threshold clamping.
  const c = tw.normalizeWarnings({ lowOxygen: { threshold: 5 }, lowHydrogenFuel: { threshold: 250 } });
  assert.strictEqual(c.lowOxygen.threshold, 1, "fraction clamps to 1");
  assert.strictEqual(c.lowHydrogenFuel.threshold, 100, "percent clamps to 100");
}

// ---------------------------------------------------------------------------
// 2. Each warning fires and clears on its own sequence
// ---------------------------------------------------------------------------
{
  // Low oxygen: drops below 0.25, stays past the debounce, fires once.
  const c = clock();
  const m = tw.createWarningMonitor({ book: book(), now: c.now });
  let r = m.observe(state({ player: { oxygen: 0.9 } }), []);
  assert.deepStrictEqual(fireIds(r), [], "no fire while healthy");
  c.step(100);
  r = m.observe(state({ player: { oxygen: 0.2 } }), []);
  assert.deepStrictEqual(fireIds(r), [], "pending until debounce elapses");
  c.step(1600);
  r = m.observe(state({ player: { oxygen: 0.2 } }), []);
  assert.deepStrictEqual(fireIds(r), ["lowOxygen"], "fires after debounce");
  // Still on (fired) while low.
  c.step(1000);
  r = m.observe(state({ player: { oxygen: 0.2 } }), []);
  assert.deepStrictEqual(fireIds(r), [], "does not re-fire while still low");
  assert.ok(r.active.find((a) => a.id === "lowOxygen").on, "stays on while low");
  // Recovers past threshold + margin -> re-arms, no new toast.
  c.step(1000);
  r = m.observe(state({ player: { oxygen: 0.9 } }), []);
  assert.deepStrictEqual(fireIds(r), [], "recovery does not fire");
  assert.ok(!r.active.find((a) => a.id === "lowOxygen").on, "clears on recovery");
  // Drops again -> fires again (re-armed).
  c.step(100);
  m.observe(state({ player: { oxygen: 0.2 } }), []);
  c.step(1600);
  r = m.observe(state({ player: { oxygen: 0.2 } }), []);
  assert.deepStrictEqual(fireIds(r), ["lowOxygen"], "re-fires after recovery");
}

{
  // Low hunger and low thirst.
  const c = clock();
  const m = tw.createWarningMonitor({ book: book(), now: c.now });
  m.observe(state({ player: { hunger: 0.1, thirst: 0.9 } }), []);
  c.step(1600);
  let r = m.observe(state({ player: { hunger: 0.1, thirst: 0.9 } }), []);
  assert.ok(fireIds(r).includes("lowHunger"), "hunger fires");
  assert.ok(!fireIds(r).includes("lowThirst"), "thirst does not fire while high");
  c.step(100);
  r = m.observe(state({ player: { hunger: 0.9, thirst: 0.1 } }), []);
  c.step(1600);
  r = m.observe(state({ player: { hunger: 0.9, thirst: 0.1 } }), []);
  assert.ok(fireIds(r).includes("lowThirst"), "thirst fires after hunger recovers");
}

{
  // Low hydrogen fuel (percent).
  const c = clock();
  const m = tw.createWarningMonitor({ book: book(), now: c.now });
  m.observe(state({ ship: { hydrogenFuel: 80 } }), []);
  c.step(100);
  m.observe(state({ ship: { hydrogenFuel: 15 } }), []); // condition appears
  c.step(1600);
  let r = m.observe(state({ ship: { hydrogenFuel: 15 } }), []);
  assert.deepStrictEqual(fireIds(r), ["lowHydrogenFuel"], "fuel fires below 20");
  // Hysteresis: 22 is below the old threshold but above threshold+5=25? No:
  // 15+? recovery needs >= 25. 22 is still below 25, so it stays on.
  c.step(1000);
  r = m.observe(state({ ship: { hydrogenFuel: 22 } }), []);
  assert.ok(r.active.find((a) => a.id === "lowHydrogenFuel").on, "22 still on (needs >=25)");
  c.step(1000);
  r = m.observe(state({ ship: { hydrogenFuel: 30 } }), []);
  assert.ok(!r.active.find((a) => a.id === "lowHydrogenFuel").on, "30 recovers (>=25)");
}

{
  // Hit and missile warning lights.
  const c = clock();
  const m = tw.createWarningMonitor({ book: book(), now: c.now });
  m.observe(state({ ship: { warnings: { hit: false, misl: false } } }), []);
  c.step(100);
  m.observe(state({ ship: { warnings: { hit: true, misl: true } } }), []); // condition appears
  c.step(1600);
  let r = m.observe(state({ ship: { warnings: { hit: true, misl: true } } }), []);
  assert.ok(fireIds(r).includes("hit"), "hit fires");
  assert.ok(fireIds(r).includes("missile"), "missile fires");
  c.step(1000);
  r = m.observe(state({ ship: { warnings: { hit: false, misl: false } } }), []);
  assert.ok(!r.active.find((a) => a.id === "hit").on, "hit clears");
  assert.ok(!r.active.find((a) => a.id === "missile").on, "missile clears");
}

{
  // Downed is edge-triggered from the discrete event list.
  const c = clock();
  const m = tw.createWarningMonitor({ book: book(), now: c.now });
  m.observe(state({ player: { health: 0.5 } }), []);
  c.step(100);
  let r = m.observe(state({ player: { health: 0 } }), [{ type: "became-downed", derived: true }]);
  assert.deepStrictEqual(fireIds(r), ["downed"], "downed fires on the event");
  c.step(1000);
  r = m.observe(state({ player: { health: 0 } }), []);
  assert.deepStrictEqual(fireIds(r), [], "no re-fire while downed");
  c.step(1000);
  r = m.observe(state({ player: { health: 0.8 } }), []);
  assert.ok(!r.active.find((a) => a.id === "downed").on, "clears when health recovers");
  // Re-arms: a new downed event fires again.
  c.step(100);
  r = m.observe(state({ player: { health: 0 } }), [{ type: "downed" }]);
  assert.deepStrictEqual(fireIds(r), ["downed"], "re-fires after recovery");
}

// ---------------------------------------------------------------------------
// 3. Flicker: condition appears and disappears before the debounce
// ---------------------------------------------------------------------------
{
  const c = clock();
  const m = tw.createWarningMonitor({ book: book(), now: c.now });
  m.observe(state({ player: { oxygen: 0.9 } }), []);
  c.step(500);
  m.observe(state({ player: { oxygen: 0.1 } }), []); // condition appears
  c.step(500);
  let r = m.observe(state({ player: { oxygen: 0.9 } }), []); // gone before debounce
  assert.deepStrictEqual(fireIds(r), [], "flicker never fires");
  // And it re-arms cleanly: a later sustained drop fires exactly once.
  c.step(100);
  m.observe(state({ player: { oxygen: 0.1 } }), []);
  c.step(1600);
  r = m.observe(state({ player: { oxygen: 0.1 } }), []);
  assert.deepStrictEqual(fireIds(r), ["lowOxygen"], "sustained drop fires once");
  c.step(5000);
  r = m.observe(state({ player: { oxygen: 0.1 } }), []);
  assert.deepStrictEqual(fireIds(r), [], "and only once");
}

// ---------------------------------------------------------------------------
// 4. Disabled warnings never fire and never leave stale toasts
// ---------------------------------------------------------------------------
{
  const c = clock();
  const m = tw.createWarningMonitor({
    book: book({ lowOxygen: { enabled: false }, hit: { enabled: false }, downed: { enabled: false } }),
    now: c.now,
  });
  m.observe(state({ player: { oxygen: 0.05, health: 0 }, ship: { warnings: { hit: true } } }), [{ type: "downed" }]);
  c.step(5000);
  const r = m.observe(state({ player: { oxygen: 0.05, health: 0 }, ship: { warnings: { hit: true } } }), [{ type: "downed" }]);
  assert.deepStrictEqual(fireIds(r), [], "disabled warnings never fire");
  for (const a of r.active) {
    if (a.id === "lowOxygen" || a.id === "hit" || a.id === "downed") {
      assert.ok(!a.on, "disabled warning is never active");
    }
  }
  // Turning one back on does not retro-fire the current condition; it must
  // clear and re-appear first (re-arm on recovery).
  m.setBook(book({ lowOxygen: { enabled: true } }));
  c.step(100);
  const r2 = m.observe(state({ player: { oxygen: 0.05 } }), []);
  assert.deepStrictEqual(fireIds(r2), [], "enabling mid-condition does not fire");
  c.step(1600);
  const r3 = m.observe(state({ player: { oxygen: 0.05 } }), []);
  assert.deepStrictEqual(fireIds(r3), [], "still no fire while the condition never cleared");
}

// ---------------------------------------------------------------------------
// 5. Absent data never fires and never clears a fired warning
// ---------------------------------------------------------------------------
{
  const c = clock();
  const m = tw.createWarningMonitor({ book: book(), now: c.now });
  // No oxygen field at all: never fires.
  m.observe(state({ player: { oxygen: null } }), []);
  c.step(5000);
  let r = m.observe(state({ player: { oxygen: null } }), []);
  assert.deepStrictEqual(fireIds(r), [], "absent data never fires");
  // Fire on real data, then the field goes absent: the fired warning stays
  // on (does not clear) until data returns and recovers.
  m.observe(state({ player: { oxygen: 0.9 } }), []);
  c.step(100);
  m.observe(state({ player: { oxygen: 0.1 } }), []);
  c.step(1600);
  r = m.observe(state({ player: { oxygen: 0.1 } }), []);
  assert.deepStrictEqual(fireIds(r), ["lowOxygen"], "fires on real data");
  c.step(1000);
  r = m.observe(state({ player: { oxygen: null } }), []);
  assert.ok(r.active.find((a) => a.id === "lowOxygen").on, "absent data does not clear a fired warning");
}

// ---------------------------------------------------------------------------
// 6. activeToasts expiry
// ---------------------------------------------------------------------------
{
  const c = clock();
  const m = tw.createWarningMonitor({ book: book(), now: c.now, ttlMs: 5000 });
  m.observe(state({ player: { oxygen: 0.1 } }), []);
  c.step(1600);
  m.observe(state({ player: { oxygen: 0.1 } }), []); // fires at t=1600
  let toasts = m.activeToasts(c.now());
  assert.strictEqual(toasts.length, 1, "toast visible right after firing");
  c.step(4000);
  toasts = m.activeToasts(c.now());
  assert.strictEqual(toasts.length, 1, "toast still visible at 4s (ttl 5s)");
  c.step(2000);
  toasts = m.activeToasts(c.now());
  assert.strictEqual(toasts.length, 0, "toast expired after ttl");
}

// ---------------------------------------------------------------------------
// 7. Renderer toast module (pure; no DOM needed for buildToasts)
// ---------------------------------------------------------------------------
{
  const snapshot = {
    active: [
      { id: "lowOxygen", label: "Low oxygen", on: true, threshold: 0.25 },
      { id: "hit", label: "Hit warning", on: true, threshold: null },
      { id: "lowThirst", label: "Low thirst (need water)", on: false, threshold: 0.25 },
    ],
    toasts: [
      { id: "lowOxygen", label: "Low oxygen", at: 1000, threshold: 0.25 },
      { id: "hit", label: "Hit warning", at: 1200, threshold: null },
    ],
  };
  const toasts = wt.buildToasts(snapshot, 2000);
  assert.strictEqual(toasts.length, 2, "two toasts built");
  assert.strictEqual(toasts[0].id, "lowOxygen");
  assert.strictEqual(toasts[1].id, "hit");
  assert.ok(toasts[0].opacity > 0 && toasts[0].opacity <= 1, "opacity in range");
  // Expired toast drops out.
  const old = wt.buildToasts(snapshot, 1000 + 15000 + 1);
  assert.strictEqual(old.length, 1, "expired toast drops out");
}

// ---------------------------------------------------------------------------
// 8. Options UI wiring (static checks)
// ---------------------------------------------------------------------------
{
  const rendererDir = path.join(__dirname, "..", "src", "renderer");
  const settingsHtml = fs.readFileSync(path.join(rendererDir, "settings.html"), "utf8");
  assert.ok(settingsHtml.includes("telemetry-warnings-list"), "settings.html has the warnings list");
  assert.ok(settingsHtml.includes("Survival and ship warnings"), "settings.html has the warnings heading");
  assert.ok(settingsHtml.includes("warning-toasts.js"), "settings.html loads the toast module");

  const settingsJs = fs.readFileSync(path.join(rendererDir, "settings.js"), "utf8");
  assert.ok(settingsJs.includes("paintTelemetryWarnings"), "settings.js paints the warnings");
  assert.ok(settingsJs.includes("bindTelemetryWarnings"), "settings.js binds the warnings");
  assert.ok(settingsJs.includes("gameTelemetryWarnings"), "settings.js persists gameTelemetryWarnings");
  assert.ok(settingsJs.includes("SentryWarningToasts"), "settings.js reads the toast module");

  const wtJs = fs.readFileSync(path.join(rendererDir, "warning-toasts.js"), "utf8");
  assert.ok(wtJs.includes("SentryWarningToasts"), "warning-toasts.js exposes the global");
  assert.ok(wtJs.includes("lowOxygen") && wtJs.includes("downed"), "warning-toasts.js lists the warnings");

  // index.html and ingame-hud.html both carry the toast container and script.
  const indexHtml = fs.readFileSync(path.join(rendererDir, "index.html"), "utf8");
  assert.ok(indexHtml.includes("warning-toasts"), "index.html has the toast container");
  assert.ok(indexHtml.includes("warning-toasts.js"), "index.html loads the toast module");
  const hudHtml = fs.readFileSync(path.join(rendererDir, "ingame-hud.html"), "utf8");
  assert.ok(hudHtml.includes("hud-warnings"), "ingame-hud.html has the toast container");
  assert.ok(hudHtml.includes("warning-toasts.js"), "ingame-hud.html loads the toast module");
}

// ---------------------------------------------------------------------------
// 9. Privacy: the monitor never emits balance or entity ids
// ---------------------------------------------------------------------------
{
  const c = clock();
  const m = tw.createWarningMonitor({ book: book(), now: c.now });
  const leaky = state({ player: { oxygen: 0.1, health: 0 }, ship: { hydrogenFuel: 5, warnings: { hit: true, misl: true } } });
  leaky.uec_balance = 123456789;
  leaky.player.entityId = "1234567890123456789";
  c.step(1600);
  const r = m.observe(leaky, [{ type: "downed" }]);
  const json = JSON.stringify(r);
  assert.ok(!json.includes("123456789"), "no balance in monitor output");
  assert.ok(!json.includes("1234567890123456789"), "no entity id in monitor output");
}

console.log("ok  telemetry warnings acceptance");
console.log("# done test_telemetry_warnings.js");