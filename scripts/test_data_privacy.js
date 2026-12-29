// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.113 Options -> Data & Privacy: text, layout, opt-in defaults, opt-out purge, telemetry tiers.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const DP = require("../src/renderer/data-privacy");
const P = require("../src/main/privacy");
const { createDebugSpool } = require("../src/main/api-backoff");
const { createOverlayTelemetry } = require("../src/main/overlay-telemetry");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
const main = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");

// Tab exists; core section above debug; geid card in core; no core types in debug.
assert.ok(html.includes('data-tab="privacy"') && html.includes('id="panel-privacy"'));
const coreAt = html.indexOf("Core sharing and uploads");
const debugAt = html.indexOf("Debug data (opt-in)");
assert.ok(coreAt > 0 && debugAt > coreAt && html.indexOf('id="dp-geid"') < debugAt);
// 0.1.119: health reports moved to the debug group (off by default).
const coreTypes = new Set(["false_positives", "geid_map"]);
for (const c of DP.DEBUG_CARDS) {
  assert.ok(!coreTypes.has(c.type), `core type ${c.type} must not be in debug`);
  assert.ok(c.setting && (c.type || c.local === true), "every debug card has a toggle and either a server type or the local-only marker");
  if (c.local === true) assert.ok(!c.type, `local-only card ${c.id} has no server type`);
}
assert.deepStrictEqual(DP.DEBUG_CARDS.map((c) => c.id), ["localdebug", "health", "gamelog", "unknowns", "telemetry", "clientlogs"]);
for (const id of ["lookups", "players", "intel", "contacts"]) assert.ok(DP.CORE.some((c) => c.id === id), id);
assert.ok(!DP.DEBUG_CARDS.some((c) => c.settingDefaultOn), "every debug card is off by default");
assert.ok(/never passed on/.test(DP.CORE.find((c) => c.id === "intel").text), "no re-sharing stated");
assert.ok(/Association/.test(DP.CORE.find((c) => c.id === "intel").text), "Association events stated");
// 0.1.114 self-only geid mode card (core section, on by default, own count + delete).
const selfCard = DP.CORE.find((c) => c.id === "geidself");
// 0.1.121: no separate switch; always on while sharing.
assert.ok(selfCard && !selfCard.setting && !selfCard.toggleLabel && selfCard.type === "geid_self");
assert.ok(/no separate switch/.test(selfCard.text));
for (const phrase of [
  "If you share intel with anyone, or anyone shares with you, your Overlay tells SENTRY your own game ID, handle and current server so intel and names reach the right people.",
  "This stops when you have no shares.",
  "Deleted 1 hour after the last update.",
  "service analytics and for monitoring activity on a server",
]) assert.ok(selfCard.text.includes(phrase), phrase);
assert.ok(!/security monitoring|hostile|gathering|harass/i.test(selfCard.text), "no hostile framing");
assert.ok(DP.CORE.find((c) => c.id === "intel").text.includes("When intel sharing is on, your Overlay reports which server you're on so shared intel only goes to people you share with on the same server."));
assert.strictEqual(DP.CORE.find((c) => c.id === "intel").setting, "intelStreamEnabled");
assert.strictEqual(DP.accountCheckHint({}), "");
assert.strictEqual(DP.accountCheckHint({ intelAccountCheckPaused: true }), "");
assert.strictEqual(
  DP.accountCheckHint({ intelStreamEnabled: false, intelAccountCheckPaused: true }),
  "",
  "no account-check hint while sharing is off",
);
assert.strictEqual(
  DP.accountCheckHint({ intelStreamEnabled: true, intelAccountCheckPaused: true }),
  "Intel sharing is paused while the account check retries.",
);

// geid copy.
const geid = DP.GEID_TEXT.join(" ");
assert.ok(/two-way street/.test(geid) && /contributes to the global geid-to-handle mapping table and pulls from it/.test(geid));
assert.ok(/no option to only pull without contributing/i.test(geid) && /^Off by default/.test(geid));
assert.ok(!/does not expose|doesn't expose/i.test(geid), "no privacy-safe claim");
assert.ok(/shard/.test(geid) && /main purpose is enrichment/.test(geid) && /service analytics and for monitoring activity on a server/.test(geid));
assert.ok(!/security monitoring|hostile|gathering|harass|abuse prevention tool/i.test(geid.replace("so we can stop abuse", "")), "no security/hostile framing");
assert.ok(/never shown who reported/.test(geid) && /deleted 1 hour after it was last updated/.test(geid) && !/7 days/.test(geid) && /stop abuse/.test(geid));
assert.ok(html.includes("push and receive (off by default)"));

// Defaults: geid OFF (0.1.112 installs too), health OFF since 0.1.119, debug opt-ins off.
assert.ok(/geidMapEnabled: false,/.test(main) && /settings\.geidMapEnabled = settings\.geidMapEnabled === true;/.test(main));
assert.ok(/healthTelemetry: false,/.test(main) && /parsepackUnknownsForward: false,/.test(main));
// 0.1.119 migration: stored health "true" (the old default) becomes off unless explicitly chosen.
assert.deepStrictEqual(P.migrateSettings0119({ healthTelemetry: true }).healthTelemetry, false);
assert.deepStrictEqual(P.migrateSettings0119({ healthTelemetry: true, healthTelemetryChosen: true }).healthTelemetry, true);
assert.deepStrictEqual(P.migrateSettings0119({ healthTelemetry: true, settingsMigrated0119: true }).healthTelemetry, true);
assert.deepStrictEqual(P.migrateSettings0119({ gameLogDebugForward: true }).parsepackUnknownsForward, true, "unknowns copied 1:1");
assert.deepStrictEqual(P.migrateSettings0119({}).parsepackUnknownsForward, false);
assert.ok(/telemetryExtra: false,/.test(main) && /forwardClientLogs: false,/.test(main) && /gameLogDebugForward: false,/.test(main));
// 0.1.140 (READER-1, ticket 1422): readerDebug left the defaults with the
// reader debug capture removal.
assert.ok(!/readerDebug: false,/.test(main), "readerDebug is no longer a default setting");

// Telemetry tiers.
assert.strictEqual(P.telemetryKindAllowed("crash.renderer", {}), false, "health off by default (0.1.119)");
assert.strictEqual(P.telemetryKindAllowed("crash.renderer", { healthTelemetry: true }), true);
assert.strictEqual(P.telemetryKindAllowed("crash.renderer", { healthTelemetry: false }), false);
assert.strictEqual(P.telemetryKindAllowed("app.usage", {}), false);
assert.strictEqual(P.telemetryKindAllowed("app.usage", { telemetryExtra: true }), true);
const sent = [];
const tel = createOverlayTelemetry({ isSignedIn: () => true, allowKind: (k) => P.telemetryKindAllowed(k, { healthTelemetry: true }), postEvents: async (p) => { sent.push(p); return { ok: true }; }, flushMs: 0 });
assert.strictEqual(tel.record("app.usage", { fields: { count: 1 } }), false, "extras not queued without opt-in");
assert.notStrictEqual(tel.record("crash.renderer", { fields: { component: "renderer" } }), false);

// Opt-out purges the local queue of that type only.
const spool = createDebugSpool({ file: "", send: async () => true, lanes: { canSend: () => false } });
spool.add("/api/v1/overlay/verbose-tail", { lines: ["a"] });
spool.add("/api/v1/overlay/telemetry", { events: [{ kind: "crash.x" }, { kind: "app.usage" }] });
const dropped = spool.prune(P.spoolPruner({ gameLogDebugForward: false, telemetryExtra: false, healthTelemetry: true }));
assert.strictEqual(dropped, 1);
const left = spool.items();
assert.strictEqual(left.length, 1);
assert.deepStrictEqual(left[0].body.events.map((e) => e.kind), ["crash.x"]);
// 0.1.140 (READER-1, ticket 1422): readerDebug is gone, so only the gamelog
// opt-out is reported; debug_screenshots no longer exists.
assert.deepStrictEqual(P.optOutsTurnedOff({ gameLogDebugForward: true }, {}), ["debug_gamelog"]);
assert.deepStrictEqual(P.optOutsTurnedOff({ healthTelemetry: true, parsepackUnknownsForward: true }, {}), ["debug_unknowns", "telemetry_health"]);
// Unknowns purge follows their own switch, Game.log lines follow theirs.
{
  const sp = createDebugSpool({ file: "", send: async () => true, lanes: { canSend: () => false } });
  sp.add("/api/v1/overlay/verbose-tail", { lines: ["a"] });
  sp.add("/api/v1/overlay/parsepack/unknowns", { rows: [] });
  sp.prune(P.spoolPruner({ gameLogDebugForward: true, parsepackUnknownsForward: false }));
  assert.deepStrictEqual(sp.items().map((i) => i.path), ["/api/v1/overlay/verbose-tail"]);
}

// Auto-forward of client logs: opt-in, throttled.
let t = 0;
let on = false;
const af = P.createAutoForward({ enabled: () => on, now: () => t });
assert.strictEqual(af.shouldSend(), false);
on = true;
assert.strictEqual(af.shouldSend(), true);
t += 60000;
assert.strictEqual(af.shouldSend(), false);
t += P.AUTO_FORWARD_MIN_MS;
assert.strictEqual(af.shouldSend(), true);

// Messages.
assert.ok(/1 report held/.test(DP.countText({ type: "client_logs", units: ["reports", "lines"], counts: { reports: 2, lines: 4, held: 1 } })));
assert.ok(!/why|reason|because/i.test(DP.countText({ type: "client_logs", units: ["reports"], counts: { held: 3 } })));
assert.ok(/Erasure requested/.test(DP.resultMessage({ status: "requested" })));
assert.ok(/confirm|can't be undone/i.test(DP.confirmMessage({ type: "debug_gamelog", label: "x", units: ["lines"], counts: { lines: 5 } })));
// Nothing secret in shipped text.
const blob = JSON.stringify(DP) + html;
assert.ok(!/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(blob));
console.log("data & privacy: core/debug layout, geid text, opt-in defaults, opt-out purge, telemetry tiers");

// 0.1.116: "Refresh counts" must not say "Too many privacy requests"
// when the Overlay itself is pausing after SENTRY errors, and my-data has its own lane.
{
  const { laneForPath, createBackoffLanes } = require("../src/main/api-backoff");
  assert.strictEqual(laneForPath("/api/v1/overlay/my-data", "GET"), "privacy");
  assert.strictEqual(laneForPath("/api/v1/overlay/my-data/geid_map", "DELETE"), "privacy");
  assert.strictEqual(laneForPath("/api/v1/overlay/my-data/geid-self", "PUT"), "privacy");
  assert.strictEqual(laneForPath("/api/v1/citizens/x", "GET"), "lookup");
  let t = 1000;
  const lanes = createBackoffLanes({ now: () => t, random: () => 0.5 });
  lanes.note("lookup", 503, "");
  lanes.note("upload", 503, "");
  assert.strictEqual(lanes.canSend("lookup"), false);
  assert.strictEqual(lanes.canSend("privacy"), true, "lookup backoff must not block Refresh counts");
  const backoff = DP.errorMessage({ status: 429, backoff: true, retryAfter: 40, message: "SENTRY 429" });
  assert.ok(!/privacy requests/i.test(backoff) && /busy/i.test(backoff) && /40 seconds/.test(backoff), backoff);
  assert.strictEqual(DP.errorMessage({ status: 429, message: "Too many count refreshes. Wait a minute and try again." }),
    "Too many count refreshes. Wait a minute and try again.");
  assert.strictEqual(DP.errorMessage({ status: 429, message: "Too many privacy requests. Wait a few minutes and try again." }),
    "Too many privacy requests. Wait a few minutes and try again.");
  assert.ok(/busy/i.test(DP.errorMessage({ status: 503, message: "SENTRY 503" })));
  assert.ok(!/privacy requests/i.test(DP.errorMessage({ status: 429, message: "SENTRY 429", retryAfter: 300 })));
  const api = fs.readFileSync(path.join(root, "src/renderer/api.js"), "utf8");
  assert.ok(/if \(res\.backoff\) err\.backoff = true/.test(api));
  const st = fs.readFileSync(path.join(root, "src/renderer/settings-dataprivacy.js"), "utf8");
  assert.ok(/dpRefreshInFlight/.test(st), "refresh is single-flight");
}
console.log("data privacy refresh/backoff ok");
console.log("# done test_data_privacy.js");
