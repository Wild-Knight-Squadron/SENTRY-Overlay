// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const path = require("path");
const fs = require("fs");
const os = require("os");
const ContactModel = require("../src/renderer/contact-model");
const { createContactBook } = require("../src/main/contacts");

{
  const contactsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.html"), "utf8");
  const settingsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
  const contactsJs = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.js"), "utf8");
  const contactsCtxJs = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts-ctx.js"), "utf8");
  const ingameHudHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/ingame-hud.html"), "utf8");
  assert.ok(contactsHtml.includes("id=\"contacts-view\""), "classic Contacts chrome has the view select");
  assert.ok(contactsHtml.includes("id=\"hud-contacts-view\""), "glass Contacts chrome has the view select");
  assert.ok(contactsHtml.includes("id=\"btn-close\""), "classic Contacts chrome has Close ×");
  assert.ok(!/id="btn-interact"/.test(contactsHtml), "classic titlebar must not include Interact");
  assert.ok(contactsHtml.includes("id=\"hud-overlay-chip\""), "Overlay HUD has Overlay toggle");
  assert.ok(contactsHtml.includes(">Combined<"), "classic View includes Combined");
  assert.ok(contactsHtml.includes("Split players + ships vertically"), "classic View includes split-v");
  assert.ok(contactsHtml.includes("Split players + ships horizontally"), "classic View includes split-h");
  assert.ok(contactsJs.includes("persistContactsDisplayMode"), "Contacts window persists display mode");
  assert.ok(contactsJs.includes("paintContactsViewControl"), "Contacts window paints the view control");
  assert.ok(contactsJs.includes("contactsDisplayModeClassic"), "classic View persists classic setting only");
  assert.ok(contactsJs.includes("contactsDisplayModeOverlay"), "Overlay View persists overlay setting only");
  assert.ok(contactsJs.includes("isClassicContacts"), "Contacts distinguishes classic vs Overlay surfaces");
  assert.ok(settingsHtml.includes("id=\"contacts-layout-overlay\""), "Options → Contacts has Overlay view");
  assert.ok(settingsHtml.includes("id=\"contacts-layout-classic\""), "Options → Contacts has classic view");
  const overlayIdx = settingsHtml.indexOf("id=\"contacts-layout-overlay\"");
  const classicIdx = settingsHtml.indexOf("id=\"contacts-layout-classic\"");
  const logIdx = settingsHtml.indexOf("id=\"game-log-enabled\"");
  assert.ok(overlayIdx > 0 && overlayIdx < logIdx, "Overlay contacts view sits above Game.log on Options → Contacts");
  assert.ok(classicIdx > overlayIdx && classicIdx < logIdx, "Classic contacts view sits above Game.log on Options → Contacts");
  assert.ok(settingsHtml.includes("data-panel=\"appearance\""), "0.1.119: Contacts view options live in Appearance");
  assert.ok(settingsHtml.includes(">Combined<"), "Contacts view includes Combined");
  assert.ok(settingsHtml.includes("Just players"), "Contacts view includes just players");
  assert.ok(settingsHtml.includes("Just ships"), "Contacts view includes just ships");
  assert.ok(!settingsHtml.includes("A window for each"), "A window for each is gone from Options");
  const classicSelect = settingsHtml.slice(classicIdx, settingsHtml.indexOf("</select>", classicIdx));
  assert.ok(!classicSelect.includes('value="windows"'), "classic View is in-window, not a separate window");
  // 0.1.138 (ticket 1084): the widget labels moved from the old catalog
  // palette into the shared Overlay Configuration panel component.
  const panelJs = fs.readFileSync(path.join(__dirname, "../src/renderer/overlay-config-panel.js"), "utf8");
  assert.ok(panelJs.includes("Contact chips"), "the config panel keeps Contact chips");
  assert.ok(contactsJs.includes("contactsDisplayModeClassicOf"), "Contacts applies persisted classic display mode");
  assert.ok(contactsJs.includes("contactsDisplayModeOverlayOf"), "Contacts applies persisted Overlay display mode");
  assert.ok(contactsJs.includes("bothPanesVisible"), "combined/split modes show both panes");
  assert.ok(!contactsJs.includes("openShipsWindow"), "render loop must not reopen the ships window");
  assert.ok(contactsJs.includes("contextmenu"), "contacts rows get a right-click menu");
  const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.ok(mainJs.includes("createSearchWindow()"), "open-brief creates Search if it is closed");
  assert.ok(mainJs.includes("rewriteRetiredContactsDisplayModes"), "main migrates retired contacts view");
  assert.ok(mainJs.includes("contactsDisplayModeOverlayOf") || mainJs.includes("rewriteRetiredContactsDisplayModes"), "main normalizes Overlay display mode");
  assert.ok(mainJs.includes("contactsDisplayModeClassic"), "classic display mode is persisted independently");
  assert.ok(mainJs.includes("classicWindowChromeOpts"), "classic contacts windows use opaque desktop chrome");
  assert.ok(mainJs.includes("classic: \"1\""), "classic contacts BrowserWindow loads with classic=1");
  assert.ok(!mainJs.includes("createShipsWindow"), "A window for each ships window is gone");
  assert.ok(!mainJs.includes("contacts:open-ships"), "open-ships IPC is gone");
  assert.ok(mainJs.includes("rewriteRetiredContactsDisplayModes"), "saved windows view migrates on load");
  assert.ok(contactsJs.includes("dblclick"), "player rows open SENTRY Search on double-click");
  assert.ok(contactsCtxJs.includes("Open in SENTRY Search"), "context menu can open SENTRY Search");
  assert.ok(contactsHtml.includes("id=\"btn-search\""), "Contacts titlebar has Search");
  assert.ok(contactsHtml.includes("id=\"btn-streams\""), "Contacts titlebar has Streams");
  assert.ok(!contactsHtml.includes("id=\"btn-feed\""), "0.1.119: Intel tab removed");
  assert.ok(/nav-label">Data</.test(contactsHtml), "0.1.119: Data tab replaces Share");
  assert.ok(contactsHtml.includes("id=\"btn-settings\""), "Contacts titlebar has Options");
  assert.ok(contactsJs.includes("onUiWindows"), "Contacts highlights open Search/Streams/Feed/Options");
  assert.ok(mainJs.includes("notifyUiWindows"), "main broadcasts which sub-windows are open");
  assert.ok(mainJs.includes("BrowserWindow.fromWebContents(event.sender)"), "set-size resizes the sender window only");
  assert.ok(!/controlWindow\.setSize\(settings\.width/.test(mainJs), "settings save must not resize Contacts to Search size");
  assert.ok(!contactsHtml.includes("id=\"btn-menu\""), "hamburger is not the only way to open windows");
  assert.ok(!contactsHtml.includes("id=\"ui-drawer\""), "drawer menu removed from Contacts");
  assert.ok(contactsHtml.includes("id=\"ctx-menu\""), "contacts window hosts the context menu");
  assert.ok(contactsCtxJs.includes("false-positive"), "player rows get a False positive action");
  assert.ok(contactsJs.includes("Sign in with NAVCOM-ID to use the name reader"), "reader toggle tells signed-out users to sign in");
  assert.ok(settingsHtml.includes("id=\"reader-coming-soon\""), "Options reader tab has the signed-out hint");
}

{
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("tab"), "combined");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("split-h"), "split-h");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("split-v"), "split-v");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("windows"), "combined");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("players"), "players");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("ships"), "ships");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("combined"), "combined");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("nope"), "combined");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeOverlay("tab"), "combined");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeOverlay("split-h"), "combined");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeOverlay("split-v"), "split-v");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeOverlay("windows"), "combined");
  assert.strictEqual(ContactModel.normalizeContactsDisplayMode("windows"), "combined");
  assert.strictEqual(ContactModel.contactsDisplayModeOverlayOf({ contactsLayout: "windows" }), "combined");
  assert.strictEqual(ContactModel.contactsDisplayModeOverlayOf({
    contactsDisplayModeOverlay: "ships",
    contactsDisplayModeClassic: "split-v",
    contactsDisplayMode: "combined",
    contactsLayout: "windows",
  }), "ships");
  assert.strictEqual(ContactModel.contactsDisplayModeClassicOf({
    contactsDisplayModeOverlay: "ships",
    contactsDisplayModeClassic: "split-v",
    contactsDisplayMode: "combined",
    contactsLayout: "windows",
  }), "split-v");
  assert.ok(ContactModel.bothPanesVisible("combined"));
  assert.ok(ContactModel.bothPanesVisible("split-v"));
  assert.ok(ContactModel.bothPanesVisible("split-h"));
  assert.ok(!ContactModel.bothPanesVisible("players"));
  assert.ok(!ContactModel.bothPanesVisible("ships"));
  assert.ok(!ContactModel.isRetiredContactsDisplayMode("combined"));
  assert.ok(ContactModel.isRetiredContactsDisplayMode("windows"));
  const retired = {
    contactsDisplayModeOverlay: "windows",
    contactsDisplayModeClassic: "windows",
    contactsDisplayMode: "windows",
    contactsLayout: "windows",
  };
  assert.strictEqual(ContactModel.rewriteRetiredContactsDisplayModes(retired), true);
  assert.strictEqual(retired.contactsDisplayModeOverlay, "combined");
  assert.strictEqual(retired.contactsDisplayModeClassic, "combined");
  assert.strictEqual(retired.contactsDisplayMode, "combined");
  assert.strictEqual(retired.contactsLayout, "combined");
  const keep = { contactsDisplayModeOverlay: "split-v", contactsDisplayModeClassic: "players", contactsDisplayMode: "split-v", contactsLayout: "split-v" };
  assert.strictEqual(ContactModel.rewriteRetiredContactsDisplayModes(keep), false);
  assert.strictEqual(keep.contactsDisplayModeOverlay, "split-v");
}

{
  const battleJs = fs.readFileSync(path.join(__dirname, "../src/renderer/battle-track-window.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "../src/renderer/styles.css"), "utf8");
  assert.ok(battleJs.includes("bt-enemy-btn"), "Add as enemy uses the enemy button class");
  assert.ok(battleJs.includes("contact-force-hostile"), "Add as enemy reuses the hostile pane class");
  assert.ok(css.includes("--force-hostile-bg: rgba(150, 32, 32, 0.42)"), "hostile pane red is a CSS variable");
  assert.ok(css.includes(".contact-force-hostile { background: var(--force-hostile-bg); }"), "hostile pane uses the shared red");
  assert.ok(css.includes(".bt-enemy-btn"), "enemy button has styles");
  assert.ok(css.includes("background: var(--force-hostile-bg)"), "enemy button fill matches the hostile pane");
}

{
  const apiJs = fs.readFileSync(path.join(__dirname, "../src/renderer/api.js"), "utf8");
  const appJs = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
  // SPLIT-07G (): the HUD lookup pipeline lives in its own file now.
  const pipeJs = fs.readFileSync(path.join(__dirname, "../src/renderer/hud-lookup-pipeline.js"), "utf8");
  assert.ok(apiJs.includes("readerAvailable"), "preview gate lives in SentryApi");
  assert.ok(apiJs.includes("scrape=0"), "HUD citizen lookups must not scrape");
  // 0.1.140 (READER-1, ticket 1422): the OCR tuning sample upload is removed.
  // The word may still appear in a removal comment, so match the call site.
  assert.ok(!/reportOcrSample\s*\(/.test(apiJs), "OCR tuning sample upload is gone");
  assert.ok(appJs.includes("Sign in with NAVCOM-ID to use the name reader"), "signed-out users are told to sign in");
  assert.ok(pipeJs.includes("hudLookup: true"), "applyHud uses scrape=0 lookups");
  assert.ok(appJs.includes("hudPass"), "OCR lookups are single-flight");
  assert.ok(apiJs.includes("function missTtlMs"), "HUD miss TTL helper is exported");
  assert.ok(apiJs.includes("MISS_TTL_404_MS = 10 * 60 * 1000"), "404/stub miss TTL is 10 minutes");
  assert.ok(apiJs.includes("MISS_TTL_5XX_MS = 60 * 1000"), "5xx miss TTL is 60 seconds");
  assert.ok(apiJs.includes("MISS_TTL_5XX_BUSY_MS = 120 * 1000"), "busy 5xx miss TTL is 120 seconds");
  assert.ok(apiJs.includes("x-sentry-busy"), "Overlay honors X-Sentry-Busy");
  assert.ok(pipeJs.includes("SentryApi.missTtlMs"), "applyHud uses missTtlMs");
  assert.ok(pipeJs.includes("SentryApi.isBusy"), "HUD skips lookups while API is busy");
}

{
  const cols = ContactModel.defaults();
  assert.ok(cols.find((c) => c.id === "handle").enabled);
  assert.ok(cols.find((c) => c.id === "reputation").enabled);
  const dropped = ContactModel.normalize([{ id: "gone" }, { id: "reputation", enabled: false }]);
  assert.ok(!dropped.some((c) => c.id === "gone"));
  assert.strictEqual(dropped.find((c) => c.id === "reputation").enabled, false);
  assert.strictEqual(dropped.find((c) => c.id === "handle").enabled, true);
}

{
  const now = 1_000_000;
  const rows = [
    { handle: "a", lastSeenAt: now - 60 * 1000 },
    { handle: "b", lastSeenAt: now - 20 * 60 * 1000 },
  ];
  const kept = ContactModel.pruneFalloff(rows, 15 * 60 * 1000, now);
  assert.deepStrictEqual(kept.map((r) => r.handle), ["a"]);
  assert.strictEqual(ContactModel.pruneFalloff(rows, 0, now).length, 2);
}

{
  const now = Date.parse("2026-08-18T12:00:00Z");
  const row = {
    handle: "synthpilota",
    display_name: "SynthPilotA",
    main_org: "WILDKNIGHT",
    reputation: 72,
    enlisted: "December 7, 2012",
    enlisted_ms: Date.parse("December 7, 2012"),
    last_seen: now - 90 * 1000,
    lastSeenAt: now - 90 * 1000,
    tags: ["friendly", "scout"],
    notes: "flew with us last week",
    times_seen: 4,
  };

  assert.strictEqual(ContactModel.matchFilter(row, { field: "reputation", op: "gte", value: 70 }, now), true);
  assert.strictEqual(ContactModel.matchFilter(row, { field: "reputation", op: "lt", value: 70 }, now), false);
  assert.strictEqual(ContactModel.matchFilter(row, { field: "reputation", op: "eq", value: 72 }, now), true);
  assert.strictEqual(ContactModel.matchFilter(row, { field: "main_org", op: "equals", value: "wildknight" }, now), true);
  assert.strictEqual(ContactModel.matchFilter(row, { field: "tags", op: "contains", value: "scout" }, now), true);
  assert.strictEqual(ContactModel.matchFilter(row, { field: "notes", op: "contains", value: "last week" }, now), true);
  assert.strictEqual(ContactModel.matchFilter(row, {
    field: "enlisted",
    op: "before",
    value: "2013-01-01",
  }, now), true);
  assert.strictEqual(ContactModel.matchFilter(row, {
    field: "enlisted",
    op: "after",
    value: "2013-01-01",
  }, now), false);
  assert.strictEqual(ContactModel.matchFilter(row, {
    field: "enlisted",
    op: "between",
    value: "2012-01-01",
    value2: "2012-12-31",
  }, now), true);
  assert.strictEqual(ContactModel.matchFilter(row, {
    field: "last_seen",
    op: "within_ms",
    value: 5,
  }, now), true);
  assert.strictEqual(ContactModel.matchFilter(row, {
    field: "last_seen",
    op: "older_than_ms",
    value: 5,
  }, now), false);
}

{
  const now = Date.now();
  const rows = [
    { handle: "SynthKeep", reputation: 80, enlisted_ms: Date.parse("2015-01-01"), last_seen: now },
    { handle: "SynthDropRep", reputation: 20, enlisted_ms: Date.parse("2015-01-01"), last_seen: now },
    { handle: "SynthDropDate", reputation: 90, enlisted_ms: Date.parse("2020-01-01"), last_seen: now },
  ];
  const out = ContactModel.applyFilters(rows, [
    { field: "reputation", op: "gte", value: 50 },
    { field: "enlisted", op: "before", value: "2018-01-01" },
  ], now);
  assert.deepStrictEqual(out.map((r) => r.handle), ["SynthKeep"]);
  const incomplete = ContactModel.applyFilters(rows, [
    { field: "reputation", op: "gte", value: "" },
    { field: "enlisted", op: "between", value: "2010-01-01", value2: "" },
  ], now);
  assert.strictEqual(incomplete.length, 3);
}

{
  const sorted = ContactModel.sortRows([
    { handle: "b", last_seen: 20 },
    { handle: "a", last_seen: 50 },
    { handle: "c", last_seen: 10 },
  ], "last_seen", "desc");
  assert.deepStrictEqual(sorted.map((r) => r.handle), ["a", "b", "c"]);
}

{
  const rows = [
    { handle: "b", last_seen: 20 },
    { handle: "a", last_seen: 50 },
    { handle: "c", last_seen: 10 },
  ];
  const ignored = new Set([ContactModel.rowKey({ handle: "a" })]);
  const kept = ContactModel.applyIgnore(rows, ignored);
  assert.deepStrictEqual(kept.map((r) => r.handle), ["b", "c"]);
  const pinned = ContactModel.sortPinned(rows, new Set([ContactModel.rowKey({ handle: "c" })]), "last_seen", "desc");
  assert.deepStrictEqual(pinned.map((r) => r.handle), ["c", "a", "b"]);
}

{
  const first = ContactModel.seenRecord(null, "SynthPilotA", 100);
  const second = ContactModel.seenRecord(first, "synthpilota", 200);
  assert.strictEqual(first.timesSeen, 1);
  assert.strictEqual(second.timesSeen, 2);
  assert.strictEqual(second.firstSeenAt, 100);
  assert.strictEqual(second.lastSeenAt, 200);
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-contacts-"));
  const book = createContactBook({ userData: dir });
  book.seen(["SynthPilotA", "SynthIlla"], 1_000);
  book.seen(["synthpilota"], 20_000);
  const all = book.list(0, 20_000);
  assert.strictEqual(all.length, 2);
  const synthpilota = all.find((r) => r.handle.toLowerCase() === "synthpilota");
  assert.strictEqual(synthpilota.timesSeen, 2);
  const fresh = book.list(15 * 60 * 1000, 20_000);
  assert.strictEqual(fresh.length, 2);
  const pruned = book.list(5 * 1000, 20_000);
  assert.deepStrictEqual(pruned.map((r) => r.handle.toLowerCase()), ["synthpilota"]);
  book.clear();
  assert.strictEqual(book.list(0).length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-contacts-ctx-"));
  const book = createContactBook({ userData: dir });
  book.seen(["SynthPilotA", "SynthIlla"], 1_000);
  book.ignoreKey({ handle: "SynthPilotA" });
  assert.deepStrictEqual(book.list(0, 1_000).map((r) => r.handle.toLowerCase()), ["synthilla"]);
  const pinnedOn = book.togglePin({ handle: "SynthIlla" });
  assert.strictEqual(pinnedOn, true);
  assert.strictEqual(book.list(0, 1_000)[0].pinned, true);
  book.togglePin({ handle: "SynthIlla" });
  assert.strictEqual(book.list(0, 1_000)[0].pinned, false);
  const reloaded = createContactBook({ userData: dir });
  assert.ok(reloaded.list(0, 1_000).some((r) => r.handle.toLowerCase() === "synthpilota"), "ignore is session-only; disk still has the player");
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-hud-"));
  const book = createContactBook({ userData: dir });
  book.ingest([
    { type: "hud", kind: "armistice", action: "enter", text: "Entering Armistice Zone - Combat Prohibited", ts: 10 },
    { type: "hud", kind: "jurisdiction", action: "enter", text: "Entered microTech Jurisdiction", ts: 11 },
    { type: "hud", kind: "monitored", action: "enter", text: "Entered Monitored Space", ts: 12 },
  ]);
  let obs = book.observer();
  assert.strictEqual(obs.armistice, true);
  assert.strictEqual(obs.jurisdiction, "Entered microTech Jurisdiction");
  assert.strictEqual(obs.monitored, null);
  book.ingest([{ type: "hud", kind: "monitored", action: "leave", text: "Left Monitored Space", ts: 13 }]);
  obs = book.observer();
  assert.strictEqual(obs.monitoredSeenLeave, true);
  assert.strictEqual(obs.monitored, false);
  book.ingest([{ type: "hud", kind: "armistice", action: "leave", text: "Leaving Armistice Zone", ts: 14 }]);
  assert.strictEqual(book.observer().armistice, false);
  book.clear();
  assert.strictEqual(book.observer().armistice, null);
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-known-"));
  const book = createContactBook({ userData: dir });
  book.ingest([{ type: "ship", entityId: "900000000204", className: "DRAK_Ironclad", ts: 1 }]);
  book.ingest([{ type: "entity-touch", entityIds: ["900000000213", "900000000204"], ts: 2 }]);
  const ships = book.list(0).filter((r) => r.kind === "ship");
  assert.strictEqual(ships.length, 1);
  assert.strictEqual(ships[0].entityId, "900000000204");
  assert.strictEqual(ships[0].lastEvent, "entity-touch");
  assert.strictEqual(ships[0].classLabel, "Drake Ironclad");
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: 3 }]);
  book.ingest([{ type: "player", handle: "SynthComms", via: "comms", ts: 4 }]);
  const people = book.list(0).filter((r) => r.kind !== "ship");
  assert.strictEqual(people.length, 1, "comms-connect does not create a contact");
  assert.strictEqual(people[0].handle, "SynthPilotA");
  book.ingest([{ type: "disconnect", handle: "SynthPilotA", playerGEID: "200000000001", session: "abc", ts: 5 }]);
  const afterDisc = book.list(0).filter((r) => r.kind !== "ship");
  assert.strictEqual(afterDisc.length, 1, "disconnect records session; it does not wipe contacts");
  assert.strictEqual(afterDisc[0].handle, "SynthPilotA");
  assert.strictEqual(book.observer().session, "abc");
  book.ingest([{ type: "shard", shardId: "pub_use1b_12326004_070", ts: 6 }]);
  assert.strictEqual(book.observer().shardId, "pub_use1b_12326004_070");
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-stow-"));
  const book = createContactBook({ userData: dir });
  book.ingest([{ type: "ship", entityId: "900000000204", className: "DRAK_Ironclad", ts: 1 }]);
  book.ingest([{ type: "stow", entityId: "900000000204", ts: 2 }]);
  let ships = book.list(0).filter((r) => r.kind === "ship");
  assert.strictEqual(ships.length, 1, "stow keeps the ship when the option is off");
  assert.strictEqual(ships[0].lastEvent, "stow");
  book.setOptions({ hideStowedShips: true });
  ships = book.list(0).filter((r) => r.kind === "ship");
  assert.strictEqual(ships.length, 0, "hide stowed ships hides without a new event");
  book.setOptions({ hideStowedShips: false });
  ships = book.list(0).filter((r) => r.kind === "ship");
  assert.strictEqual(ships.length, 1, "turning hide off shows stowed ships again");
  const settingsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
  assert.ok(settingsHtml.includes("Hide stowed ships"), "Options labels Hide stowed ships");
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  const appJs = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
  const openIdx = mainJs.indexOf('ipcMain.handle("contacts:open"');
  assert.ok(openIdx >= 0);
  const openSlice = mainJs.slice(openIdx, openIdx + 420);
  assert.ok(openSlice.includes("closeContactsWindow()"), "contacts:open must close an already-open contacts window");
  assert.ok(mainJs.includes("rewriteRetiredContactsDisplayModes"), "main migrates retired windows view");
  assert.ok(!mainJs.includes("createShipsWindow"), "windows mode ships window is gone");
  assert.ok(!mainJs.includes("contacts:open-ships"), "open-ships IPC is gone");
  const btnIdx = appJs.indexOf('$("btn-contacts")');
  assert.ok(btnIdx >= 0);
  const btnSlice = appJs.slice(btnIdx, btnIdx + 520);
  assert.ok(btnSlice.includes("state.contactsWin.close()"), "browser fallback contacts button must toggle close");
  assert.ok(!btnSlice.includes("state.contactsWin.focus()"), "open contacts window must not only focus");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-party-wep-"));
  const book = createContactBook({ userData: dir });
  book.ingest([
    { type: "player", handle: "SynthPilotA", via: "shud-name", ts: 1 },
    { type: "party", action: "in", handle: "SynthPilotA", ts: 1 },
    { type: "player", handle: "SynthMate", via: "channel-join", ts: 1 },
    {
      type: "equipment",
      handle: "SynthMate",
      className: "klwe_pistol_energy_01",
      port: "weapon_attach_hand_right",
      ts: 2,
    },
    {
      type: "loot",
      handle: "SynthMate",
      targetHandle: "SynthPilotA",
      action: "lost",
      ts: 3,
    },
  ]);
  const rows = book.list(0);
  const synthpilota = rows.find((r) => String(r.handle).toLowerCase() === "synthpilota");
  const mate = rows.find((r) => String(r.handle).toLowerCase() === "synthmate");
  assert.ok(synthpilota && synthpilota.party, "HUD invite handle is party");
  assert.strictEqual(ContactModel.statusLabel(synthpilota), "Corpse nearby");
  assert.ok(mate && mate.fpsWeapon === "klwe_pistol_energy_01", "FPS hand attach is last weapon");
  assert.ok(ContactModel.defaults().some((c) => c.id === "fps_weapon"));
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-ship-src-"));
  const book = createContactBook({ userData: dir });
  book.ingest([{ type: "ship", entityId: "900000000204", className: "DRAK_Ironclad", ts: 1_000 }]);
  let ship = book.list(0).find((r) => r.kind === "ship");
  assert.ok(ship && ship.sources && ship.sources.gamelog === 1_000, "local ship events tag gamelog as a source");
  assert.strictEqual(ContactModel.formatSources(ship.sources, 0, 1_000), "gamelog");
  book.ingest([{
    type: "ship",
    entityId: "900000000204",
    className: "DRAK_Ironclad",
    senderHandle: "SynthPilotF",
    ts: 2_000,
  }]);
  ship = book.list(0).find((r) => r.kind === "ship");
  assert.ok(ship.sources.gamelog === 1_000, "gamelog source is kept");
  assert.ok(ship.sources.synthpilotf === 2_000, "forwarded ship events add the sender as a source");
  assert.strictEqual(
    ContactModel.formatSources(ship.sources, 15 * 60 * 1000, 2_000),
    "gamelog, synthpilotf",
  );
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  const contactsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.html"), "utf8");
  const contactsJs = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.js"), "utf8");
  const previewHud = fs.readFileSync(path.join(__dirname, "../src/renderer/preview-hud.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "../src/renderer/styles.css"), "utf8");
  const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  const classicViewStart = contactsHtml.indexOf("id=\"contacts-view\"");
  const classicView = contactsHtml.slice(classicViewStart, contactsHtml.indexOf("</select>", classicViewStart));
  const overlayViewStart = contactsHtml.indexOf("id=\"hud-contacts-view\"");
  const overlayView = contactsHtml.slice(overlayViewStart, contactsHtml.indexOf("</select>", overlayViewStart));
  assert.ok(classicView.includes("combined") && classicView.includes("split-v") && classicView.includes("split-h") && classicView.includes("players") && classicView.includes("ships"));
  assert.ok(!classicView.includes("windows"), "classic View is not a-window-for-each");
  assert.ok(overlayView.includes("combined") && overlayView.includes("players") && overlayView.includes("ships"));
  assert.ok(!overlayView.includes("windows"), "Overlay no longer has a-window-for-each");
  assert.ok(contactsJs.includes("await persist({ contactsDisplayModeClassic })"), "classic View writes classic setting only");
  assert.ok(contactsJs.includes("await persist({ contactsDisplayModeOverlay })"), "Overlay View writes overlay setting only");
  assert.ok(!previewHud.includes("const preview = true"), "SentryPreviewHud must not force hud-preview on every window");
  assert.ok(previewHud.includes("isClassicSurface"), "classic contacts skip glass HUD chrome");
  assert.ok(css.includes(":not(.contacts-classic)"), "hud-preview titlebar hide excludes classic windows");
  assert.ok(contactsHtml.includes("id=\"btn-close\""), "classic Close × is present");
  assert.ok(mainJs.includes("clickThroughTargetKinds"), "classic windows are never click-through targets");
  assert.ok(mainJs.includes("classicWindowChromeOpts"), "classic contacts do not use glass overlayChromeOpts");
}

console.log("contacts tests passed");
console.log("# done test_contacts.js");

