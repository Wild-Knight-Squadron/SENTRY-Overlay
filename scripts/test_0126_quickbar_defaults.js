// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.126: out-of-the-box defaults + migration, reputation gradient,
// quick bar filters/sort, Intel sharing collapse in the Data view.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const SD = require(path.join(root, "src/main/settings-defaults.js"));
const CM = require(path.join(root, "src/renderer/contact-model.js"));
const QB = require(path.join(root, "src/renderer/quick-bar.js"));
const DV = require(path.join(root, "src/renderer/data-view.js"));
const BTW = require(path.join(root, "src/renderer/battle-track-window.js"));
const main = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");

/* ---------- migration: new defaults only for keys never stored ---------- */
{
  const fresh = {};
  const applied = SD.applyNewDefaults(fresh, {});
  for (const [k, v] of Object.entries(SD.NEW_DEFAULTS_0126)) assert.strictEqual(fresh[k], v, `fresh install gets ${k}`);
  assert.strictEqual(applied.length, Object.keys(SD.NEW_DEFAULTS_0126).length);
  assert.strictEqual(fresh.gameLogEnabled, true);
  assert.strictEqual(fresh.colorByReputation, true);

  // Explicit stored choices (false) always win.
  const stored = { gameLogEnabled: false, colorByReputation: false, showOrgActivities: false, includeGlobalChatTags: false, hideStowedShips: false, collapseResultsOnSelect: false, groupSharersByOrg: false };
  const s2 = { ...stored };
  assert.deepStrictEqual(SD.applyNewDefaults(s2, stored), []);
  for (const k of Object.keys(stored)) assert.strictEqual(s2[k], false, `stored ${k}=false kept`);

  // Partial file: only the missing keys change.
  const partial = { gameLogEnabled: false };
  const s3 = { gameLogEnabled: false };
  const got = SD.applyNewDefaults(s3, partial);
  assert.strictEqual(s3.gameLogEnabled, false);
  assert.strictEqual(s3.colorByReputation, true);
  assert.ok(!got.includes("gameLogEnabled") && got.includes("colorByReputation"));

  // Legacy stowRemovesShips counts as a stored choice for hideStowedShips.
  const legacy = { stowRemovesShips: false };
  const s4 = {};
  SD.applyNewDefaults(s4, legacy);
  assert.strictEqual(s4.hideStowedShips, false);
  // null counts as not stored.
  const s5 = {};
  SD.applyNewDefaults(s5, { colorByReputation: null });
  assert.strictEqual(s5.colorByReputation, true);

  // Privacy: none of the stay-off keys get a default, and DEFAULT_SETTINGS keeps them off.
  for (const k of SD.STAY_OFF) {
    assert.ok(!(k in SD.NEW_DEFAULTS_0126), `${k} has no new default`);
    assert.ok(new RegExp(`\\n  ${k}: false,`).test(main), `DEFAULT_SETTINGS.${k} stays false`);
  }
  assert.ok(/\n  gameLogEnabled: true,/.test(main) && /\n  colorByReputation: true,/.test(main));
  assert.ok(/SettingsDefaults\.applyNewDefaults\(settings, parsed\)/.test(main), "loadSettings applies the migration");
  assert.ok(/SettingsDefaults\.normalizeQuickBar\(next, patch\)/.test(main), "settings:set validates quick bar keys");
  assert.ok(/hudLayout: \{ items: \[\] \}/.test(main), "no starter HUD layout");
  assert.ok(!/Health reports stay on/.test(main), "stale comment fixed");
}

/* ---------- quick bar settings normalization ---------- */
{
  const s = SD.normalizeQuickBar({ hidePartyContacts: true, partyOnlyContacts: true }, { hidePartyContacts: true, partyOnlyContacts: true });
  assert.strictEqual(s.partyFilter, "only");
  assert.ok(!(s.hidePartyContacts && s.partyOnlyContacts), "never both on");
  const t = SD.normalizeQuickBar({ partyFilter: "only", hidePartyContacts: false, partyOnlyContacts: true }, { partyFilter: "hide" });
  assert.deepStrictEqual([t.partyFilter, t.hidePartyContacts, t.partyOnlyContacts], ["hide", true, false]);
  const u = SD.normalizeQuickBar({ partyFilter: "hide" }, { searchScope: "orgs" });
  assert.strictEqual(u.partyFilter, "hide");
  assert.strictEqual(u.searchScope, "orgs");
  assert.strictEqual(u.searchCitizensOnly, false);
  const v = SD.normalizeQuickBar({ contactsSort: "bogus", contactsShow: "lowrep" }, {});
  assert.strictEqual(v.contactsSort, "last_seen");
  assert.strictEqual(v.contactsShow, "all", "low rep filter is gone");
}

/* ---------- reputation gradient ---------- */
{
  assert.strictEqual(CM.reputationColor(0), "rgb(229,57,53)", "red at 0");
  assert.strictEqual(CM.reputationColor(50), "rgb(30,136,229)", "blue at 50");
  assert.strictEqual(CM.reputationColor(100), "rgb(67,160,71)", "green at 100");
  assert.strictEqual(CM.reputationColor(-20), CM.reputationColor(0));
  assert.strictEqual(CM.reputationColor(140), CM.reputationColor(100));
  assert.strictEqual(CM.reputationColor(25), "rgb(130,97,141)", "midway red->blue");
  assert.strictEqual(CM.reputationColor(75), "rgb(49,148,150)", "midway blue->green");
  assert.strictEqual(CM.reputationColor(""), "");
  assert.strictEqual(CM.reputationColor(null), "");
  assert.strictEqual(CM.reputationColor("x"), "");
  // Smooth: no jump bigger than a few units per point anywhere (no cutoff).
  let prev = CM.reputationRgb(0);
  for (let i = 1; i <= 100; i += 1) {
    const cur = CM.reputationRgb(i);
    const d = Math.max(...cur.map((c, j) => Math.abs(c - prev[j])));
    assert.ok(d <= 5, `step at ${i} is ${d}`);
    prev = cur;
  }
  assert.strictEqual(CM.reputationColor(39), CM.reputationColor(39.0));
  assert.notStrictEqual(CM.reputationColor(39), CM.reputationColor(41), "no cutoff at 40");
}

/* ---------- column defaults ---------- */
{
  const ship = CM.defaults("ship");
  assert.strictEqual(ship.find((c) => c.id === "times_seen").enabled, false, "ships drop times seen");
  assert.strictEqual(ship.find((c) => c.id === "last_seen").enabled, true);
  const stored = CM.normalize([{ id: "display_name", enabled: true }, { id: "times_seen", enabled: true }], "ship");
  assert.strictEqual(stored.find((c) => c.id === "times_seen").enabled, true, "stored ship columns kept");
}

/* ---------- quick bar filters and sort ---------- */
{
  const now = 1_000_000_000;
  const rows = [
    { handle: "SynthNova", main_org: "SYNTHACME", reputation: 18, last_seen: now - 60_000, times_seen: 3, party: false, tags: ["pirate"] },
    { handle: "SynthQuiet", main_org: "WKS", reputation: 82, last_seen: now - 120_000, times_seen: 9, party: true },
    { handle: "SynthStar", main_org: "", reputation: null, last_seen: now - 10 * 60_000, times_seen: 1, party: false, notes: "met at Area18" },
    { handle: "SynthMid", main_org: "SYNTHACME", reputation: 51, last_seen: now - 30_000, times_seen: 2, party: false },
  ];
  const names = (list) => list.map((r) => r.handle);
  assert.deepStrictEqual(names(QB.applyFilters(rows, { show: "flagged", now })), ["SynthNova", "SynthStar"]);
  assert.deepStrictEqual(names(QB.applyFilters(rows, { show: "recent", now })), ["SynthNova", "SynthQuiet", "SynthMid"]);
  assert.deepStrictEqual(names(QB.applyFilters(rows, { org: "SYNTHACME", now })), ["SynthNova", "SynthMid"]);
  assert.deepStrictEqual(names(QB.applyFilters(rows, { text: "qui", now })), ["SynthQuiet"]);
  assert.deepStrictEqual(names(QB.applyFilters(rows, { text: "wks", now })), ["SynthQuiet"], "text matches org");
  assert.deepStrictEqual(names(QB.applyFilters(rows, { party: "hide", now })), ["SynthNova", "SynthStar", "SynthMid"]);
  assert.deepStrictEqual(names(QB.applyFilters(rows, { party: "only", now })), ["SynthQuiet"]);
  assert.ok(!QB.SHOW.includes("lowrep") && QB.SHOW.join() === "all,flagged,recent", "Show = All, Flagged, Recent");

  const key = (r) => `player:${r.handle.toLowerCase()}`;
  assert.deepStrictEqual(names(QB.sortRows(rows, "players", "rep_asc", null, key)), ["SynthNova", "SynthMid", "SynthQuiet", "SynthStar"], "worst first, no score last");
  assert.deepStrictEqual(names(QB.sortRows(rows, "players", "rep_desc", null, key)), ["SynthQuiet", "SynthMid", "SynthNova", "SynthStar"], "best first, no score last");
  assert.deepStrictEqual(names(QB.sortRows(rows, "players", "last_seen", null, key)), ["SynthMid", "SynthNova", "SynthQuiet", "SynthStar"]);
  assert.deepStrictEqual(names(QB.sortRows(rows, "players", "name", null, key)), ["SynthMid", "SynthNova", "SynthQuiet", "SynthStar"]);
  assert.deepStrictEqual(names(QB.sortRows(rows, "players", "times_seen", null, key)), ["SynthQuiet", "SynthNova", "SynthMid", "SynthStar"]);
  assert.deepStrictEqual(names(QB.sortRows(rows, "players", "rep_asc", new Set(["player:synthstar"]), key)), ["SynthStar", "SynthNova", "SynthMid", "SynthQuiet"], "pinned stay on top");
  const ships = [{ display_name: "B", occupants: ["a"], last_seen: 2 }, { display_name: "A", occupants: ["a", "b", "c"], last_seen: 1 }];
  assert.deepStrictEqual(QB.sortRows(ships, "ships", "occupants").map((r) => r.display_name), ["A", "B"]);
  assert.deepStrictEqual(QB.sortRows(ships, "ships", "name").map((r) => r.display_name), ["A", "B"]);

  // Cycles.
  assert.strictEqual(QB.nextIn(QB.PARTY, "all"), "hide");
  assert.strictEqual(QB.nextIn(QB.PARTY, "only"), "all");
  assert.strictEqual(QB.nextIn(QB.PARTY, "all", -1), "only");
  assert.deepStrictEqual(QB.partyPatch("only"), { partyFilter: "only", hidePartyContacts: false, partyOnlyContacts: true });
  assert.strictEqual(QB.partyFilterOf({ hidePartyContacts: true }), "hide");
  assert.deepStrictEqual(QB.scopePatch("orgs"), { searchScope: "orgs", searchCitizensOnly: false });
  assert.strictEqual(QB.searchScopeOf({ searchCitizensOnly: false }), "all");

  // Pause feed: frozen order, new rows queued.
  const held = QB.applyPause([{ key: "c" }, { key: "a" }, { key: "b" }], ["a", "b"]);
  assert.deepStrictEqual(held.rows.map((r) => r.key), ["a", "b"]);
  assert.strictEqual(held.queued, 1);
  assert.deepStrictEqual(QB.orgsIn(rows).map((o) => o.sid), ["SYNTHACME", "WKS"]);
}

/* ---------- quick bar button models ---------- */
{
  const st = { settings: {}, session: { both: true } };
  const ids = (v) => QB.buttonsFor(v, st).map((b) => b.id);
  assert.deepStrictEqual(ids("players"), ["target", "sort", "party", "show", "org", "groupBy", "pause", "text", "more"]);
  assert.deepStrictEqual(ids("ships"), ["target", "sort", "party", "stowed", "unnamed", "groupBy", "pause", "text", "more"]);
  assert.deepStrictEqual(ids("search"), ["scope", "recent", "fromContacts", "refresh", "pin", "more"]);
  assert.deepStrictEqual(ids("streams"), ["dataView", "onlineOnly", "groupOrg", "collapseAll", "status", "more"]);
  assert.deepStrictEqual(ids("battle"), ["range", "mineOnly", "battlePause", "battleClear", "more"]);
  for (const v of ["players", "ships", "search", "streams", "battle"]) {
    for (const b of QB.buttonsFor(v, st)) {
      assert.ok(b.type !== "toggle" || !/sharing|gim|geid|archive|debug/i.test(`${b.id} ${b.label}`), `${v}:${b.id} is not a privacy switch`);
      assert.ok(b.type !== "toggle" && b.type !== "cycle" || !QB.NEVER_ON_BAR.includes(b.id));
    }
  }
  const pill = QB.buttonsFor("streams", { settings: { gameLogEnabled: true, intelStreamEnabled: false }, session: {} }).find((b) => b.id === "status");
  assert.strictEqual(pill.type, "pill", "sharing status is read-only");
  assert.ok(/Log ● .*Sharing ○/.test(pill.label));
  assert.strictEqual(QB.buttonsFor("players", { settings: {}, session: { both: false } })[0].id, "sort", "no target switch when only one list shows");
  assert.ok(/data-qb="sort"/.test(QB.html(QB.buttonsFor("players", st))));
}

/* ---------- Data view: Intel sharing collapse ---------- */
{
  const presence = { destinations: [{ handle: "a" }, { handle: "b", entity_type: "organization" }, { id: "g1", entity_type: "group" }] };
  const open = DV.sharingModel({ dataCollapsed: {} }, presence);
  assert.strictEqual(open.collapse, "sharing");
  assert.strictEqual(open.collapsed, false);
  assert.strictEqual(open.badge, null, "no badge when expanded");
  const shut = DV.sharingModel({ dataCollapsed: { sharing: true } }, presence);
  assert.strictEqual(shut.collapsed, true);
  assert.strictEqual(shut.badge, "3", "count badge when collapsed");
  DV.state.settings = { dataCollapsed: { sharing: true } };
  const html = DV.rowHtml(shut);
  assert.ok(/data-collapse="sharing"/.test(html) && /aria-expanded="false"/.test(html));
  assert.ok(/class="df-badge"[^>]*>3</.test(html));
  assert.ok(/df-collapsed/.test(html));
  // valve still works independently (collapse never toggles sharing).
  assert.ok(/data-valve="sharing"/.test(html));
  assert.strictEqual(shut.on, false);
  const paused = DV.sharingModel({ intelStreamEnabled: true, intelAccountCheckPaused: true }, presence);
  assert.ok(/paused while the account check retries/.test(paused.meta));
  const pausedOff = DV.sharingModel({ intelStreamEnabled: false, intelAccountCheckPaused: true }, presence);
  assert.ok(!/paused while the account check retries/.test(pausedOff.meta), "no pause note while sharing is off");

  // collapseNext toggles one group and survives "collapse all".
  assert.deepStrictEqual(DV.collapseNext({}, "sharing"), { sharing: true });
  assert.deepStrictEqual(DV.collapseNext({ sharing: true }, "sharing"), {});
  assert.deepStrictEqual(DV.collapseNext({ all: true }, "sharing"), { all: true, sharing: false });
  assert.deepStrictEqual(DV.collapseNext({ all: true, sharing: false }, "sharing"), { all: true });
  assert.strictEqual(DV.isCollapsedIn({ all: true }, "debug"), true);
  assert.strictEqual(DV.isCollapsedIn({ all: true, debug: false }, "debug"), false);
  assert.ok(/key && \/\^\[A-Za-z0-9:_\\-\. \]\+\$\/\.test\(key\) && typeof v === "boolean"/.test(main), "main keeps boolean collapse keys (all, false)");

  // View modes.
  assert.deepStrictEqual(DV.dataViewParts("outputs"), { local: false, shared: false, lookups: false, flow: false, out: true });
  assert.strictEqual(DV.dataViewParts("bogus").flow, true);

  // Refit after toggling: render() and toggleCollapse() call refit -> df-fit refresh.
  const dv = fs.readFileSync(path.join(root, "src/renderer/data-view.js"), "utf8");
  assert.ok(/async function toggleCollapse\(key\) \{[\s\S]*?refit\(\);[\s\S]*?\}/.test(dv), "toggleCollapse refits");
  assert.ok(/function refit\(\) \{\s*if \(state\.fit && state\.fit\.refresh\) state\.fit\.refresh\(\);/.test(dv));
  assert.ok(/if \(isCollapsed\("sharing"\)\) return "";/.test(dv), "destinations hidden when collapsed");
  let refreshed = 0;
  DV.state.fit = { refresh: () => { refreshed += 1; } };
  DV.refit();
  assert.strictEqual(refreshed, 1);
  DV.state.fit = null;
}

/* ---------- Battle quick bar ---------- */
{
  const now = Date.parse("2026-10-16T12:00:00Z");
  const ev = (min, who) => ({ created_at: new Date(now - min * 60000).toISOString(), author_handle: who });
  const list = [ev(30, "synthpilota"), ev(10, "other"), ev(2, "synthpilota")];
  assert.strictEqual(BTW.filterTimeline(list, { range: "fight", now }).length, 3);
  assert.strictEqual(BTW.filterTimeline(list, { range: "15m", now }).length, 2);
  assert.strictEqual(BTW.filterTimeline(list, { mineOnly: true, me: "SynthPilotA", now }).length, 2);
  assert.strictEqual(BTW.filterTimeline(list, { clearedAt: now - 5 * 60000, now }).length, 1);
}


/* ---------- v3: contacts bar never follows the drawer; panes own their bars ---------- */
{
  const quickbarSrc = fs.readFileSync(path.join(root, "src/renderer/contacts-quickbar.js"), "utf8");
  const qv = quickbarSrc.slice(quickbarSrc.indexOf("function qbView()"), quickbarSrc.indexOf("function qbModelState()"));
  assert.ok(!/drawer/.test(qv), "qbView must not look at the open drawer");
  assert.ok(/return qbContactsTarget\(\);/.test(qv));
  for (const [file, js, view] of [["intel-streams.html", "data-view.js", "streams"], ["index.html", "app.js", "search"], ["battle-track.html", "battle-track-window.js", "battle"]]) {
    const html = fs.readFileSync(path.join(root, "src/renderer", file), "utf8");
    assert.ok(/id="pane-qb"/.test(html) && /id="pane-qb-menu"/.test(html) && /quick-bar\.js/.test(html), `${file} has its own bar`);
    const src = fs.readFileSync(path.join(root, "src/renderer", js), "utf8");
    assert.ok(src.includes(`view: "${view}"`), `${js} mounts the ${view} bar`);
  }
  // Data bar sits outside the df-fit container (never scaled; diagram fits the rest).
  const dv = fs.readFileSync(path.join(root, "src/renderer/intel-streams.html"), "utf8");
  assert.ok(dv.indexOf('id="pane-qb"') < dv.indexOf('id="df-grid"'));
  const dataIds = QB.buttonsFor("streams", { settings: {}, session: {} }).map((b) => b.id);
  assert.deepStrictEqual(dataIds, ["dataView", "onlineOnly", "groupOrg", "collapseAll", "status", "more"]);
  // paneClick
  assert.deepStrictEqual(QB.paneClick("streams", "onlineOnly", {}, 1), { patch: { sharersOnlineOnly: true } });
  assert.deepStrictEqual(QB.paneClick("streams", "collapseAll", {}, 1), { patch: { dataCollapsed: { all: true } }, action: "refit" });
  assert.deepStrictEqual(QB.paneClick("streams", "collapseAll", { dataCollapsed: { all: true } }, 1).patch, { dataCollapsed: {} });
  assert.strictEqual(QB.paneClick("search", "scope", { searchScope: "citizens" }, 1).patch.searchScope, "orgs");
  assert.deepStrictEqual(QB.paneClick("battle", "battleClear", {}, 1), { action: "battleClear", confirm: true });
  assert.ok(!QB.moreItems("streams", {}).some((i) => i.id === "clearSession"));
}

/* ---------- v3: ⋯ menu toggles and closes ---------- */
{
  let m = { open: false, forId: "" };
  m = QB.menuNext(m, { type: "anchor", id: "more" }); assert.ok(m.open);
  m = QB.menuNext(m, { type: "anchor", id: "more" }); assert.ok(!m.open, "second ⋯ click closes");
  m = QB.menuNext(m, { type: "anchor", id: "more" });
  m = QB.menuNext(m, { type: "outside", onAnchor: true }); assert.ok(m.open, "anchor click is not an outside click");
  m = QB.menuNext(m, { type: "outside", inMenu: true }); assert.ok(m.open);
  m = QB.menuNext(m, { type: "outside" }); assert.ok(!m.open);
  m = QB.menuNext(QB.menuNext(m, { type: "anchor", id: "more" }), { type: "esc" }); assert.ok(!m.open);
  m = QB.menuNext(QB.menuNext(m, { type: "anchor", id: "more" }), { type: "pick" }); assert.ok(!m.open);
  m = QB.menuNext(QB.menuNext(m, { type: "anchor", id: "org" }), { type: "anchor", id: "more" });
  assert.deepStrictEqual(m, { open: true, forId: "more" }, "another anchor re-targets");

  // Tiny fake DOM to drive mountPane through real event bubbling.
  function El(tag, attrs) {
    const e = { tag, attrs: Object.assign({}, attrs || {}), children: [], parent: null, listeners: {}, dataset: {}, style: {}, hidden: false, _html: "" };
    e.getAttribute = (k) => (k in e.attrs ? e.attrs[k] : null);
    e.addEventListener = (t, f, cap) => { (e.listeners[t] = e.listeners[t] || []).push(f); };
    e.matches = (sel) => sel.split(",").some((one) => {
      one = one.trim();
      const m1 = one.match(/^(\w+)?(?:\.([\w-]+))?(?:\[([\w-]+)\])?$/);
      if (!m1) return false;
      if (m1[1] && m1[1] !== e.tag) return false;
      if (m1[2] && !String(e.attrs.class || "").split(/\s+/).includes(m1[2])) return false;
      if (m1[3] && !(m1[3] in e.attrs)) return false;
      return true;
    });
    e.closest = (sel) => { for (let n = e; n; n = n.parent) if (n.matches && n.matches(sel)) return n; return null; };
    e.getBoundingClientRect = () => ({ bottom: 20, left: 10 });
    e.querySelector = (sel) => {
      const id = (sel.match(/data-qb="([^"]+)"/) || [])[1];
      return e.children.find((c) => c.attrs["data-qb"] === id) || null;
    };
    Object.defineProperty(e, "innerHTML", {
      get: () => e._html,
      set: (h) => {
        e._html = h; e.children = [];
        const re = /<button[^>]*?(?:data-qb="([^"]+)"|data-qb-item="([^"]+)")[^>]*>/g; let mm;
        while ((mm = re.exec(h))) {
          const c = El("button", mm[1] ? { "data-qb": mm[1], class: (h.slice(mm.index).match(/class="([^"]*)"/) || [])[1] } : { "data-qb-item": mm[2] });
          c.parent = e; e.children.push(c);
        }
      },
    });
    return e;
  }
  const doc = El("document"); doc.defaultView = { innerWidth: 400 };
  const bar = El("div", { class: "quick-bar" }); bar.parent = doc;
  const menu = El("div", { class: "qb-menu" }); menu.parent = doc; menu.hidden = true;
  const outside = El("span"); outside.parent = doc;
  function click(target, type) {
    const ev = { target, key: "", stopped: false, stopPropagation() { this.stopped = true; }, preventDefault() {} };
    for (let n = target; n && !ev.stopped; n = n.parent) for (const f of n.listeners[type || "click"] || []) f(ev);
  }
  const settings = { density: "standard" };
  const pane = QB.mountPane({ bar, menu, view: "streams", doc, getSettings: () => settings, setSettings: async (p) => Object.assign(settings, p), onAction: () => {} });
  const more = () => bar.children.find((c) => c.attrs["data-qb"] === "more");
  const tick = () => new Promise((r) => setImmediate(r));
  (async () => {
    click(more()); await tick(); assert.strictEqual(menu.hidden, false, "⋯ opens");
    click(more()); await tick(); assert.strictEqual(menu.hidden, true, "⋯ again closes (not stuck)");
    click(more()); await tick(); click(outside); await tick(); assert.strictEqual(menu.hidden, true, "outside click closes");
    click(more()); await tick(); for (const f of doc.listeners.keydown) f({ key: "Escape" }); assert.strictEqual(menu.hidden, true, "Esc closes");
    click(more()); await tick(); click(menu.children.find((c) => c.attrs["data-qb-item"] === "density")); await tick();
    assert.strictEqual(menu.hidden, true, "picking closes"); assert.strictEqual(settings.density, "wide");
    assert.ok(pane.state().open === false);
  })().catch((e) => { console.error(e); process.exit(1); });
  const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");
  assert.ok(/\.qb-menu\[hidden\]\s*\{\s*display:\s*none/.test(css), "[hidden] beats .qb-menu display:flex");
  const cs = fs.readFileSync(path.join(root, "src/renderer/contacts-quickbar.js"), "utf8");
  assert.ok(/QB\.menuNext\(state\.qbMenu, \{ type: "anchor"/.test(cs) && /type: "esc"/.test(cs) && /type: "pick"/.test(cs));
}

/* ---------- v3: Group by ---------- */
{
  assert.strictEqual(QB.repBand(0), "hostile");
  assert.strictEqual(QB.repBand(32), "hostile");
  assert.strictEqual(QB.repBand(32.9), "hostile");
  assert.strictEqual(QB.repBand(33), "neutral");
  assert.strictEqual(QB.repBand(66), "neutral");
  assert.strictEqual(QB.repBand(66.1), "friendly");
  assert.strictEqual(QB.repBand(67), "friendly");
  assert.strictEqual(QB.repBand(100), "friendly");
  assert.strictEqual(QB.repBand(null), "unknown");
  assert.strictEqual(QB.repBand(""), "unknown");
  assert.strictEqual(QB.repBand("x"), "unknown");
  assert.strictEqual(QB.nextIn(QB.GROUP_BY, "none"), "org");
  assert.strictEqual(QB.nextIn(QB.GROUP_BY, "org"), "rep");
  assert.strictEqual(QB.nextIn(QB.GROUP_BY, "rep"), "party");
  assert.strictEqual(QB.nextIn(QB.GROUP_BY, "party"), "none");
  // per view memory
  let s = { contactsGroupBy: { players: "org", ships: "none" } };
  assert.strictEqual(QB.groupByOf(s, "players"), "org");
  assert.strictEqual(QB.groupByOf(s, "ships"), "none");
  s = Object.assign(s, QB.groupByPatch(s, "ships", "rep"));
  assert.deepStrictEqual(s.contactsGroupBy, { players: "org", ships: "rep" });
  assert.strictEqual(QB.groupByOf({}, "players"), "none");
  assert.deepStrictEqual(SD.normalizeQuickBar({ contactsGroupBy: { players: "bogus", ships: "party" } }, {}).contactsGroupBy, { players: "none", ships: "party" });
  assert.ok(QB.buttonsFor("ships", { settings: s, session: {} }).find((b) => b.id === "groupBy").label.includes("Rep"));
  // players: org groups, No org own group, sort order kept within groups
  const P = (h, org, rep, party) => ({ kind: "player", handle: h, main_org: org, reputation: rep, party });
  const rows = [P("a", "WKS", 10), P("b", "", 33), P("c", "WKS", 66, true), P("d", "ABC", 67), P("e", "", null)];
  const byOrg = QB.groupRows(rows, "org");
  assert.deepStrictEqual(byOrg.map((g) => [g.label, g.rows.map((r) => r.handle)]), [["WKS", ["a", "c"]], ["ABC", ["d"]], ["No org", ["b", "e"]]]);
  const byRep = QB.groupRows(rows, "rep", { repOf: (r) => r.reputation });
  assert.deepStrictEqual(byRep.map((g) => [g.label, g.rows.map((r) => r.handle)]), [["Hostile", ["a"]], ["Neutral", ["b", "c"]], ["Friendly", ["d"]], ["Unknown", ["e"]]]);
  const byParty = QB.groupRows(rows, "party");
  assert.deepStrictEqual(byParty.map((g) => [g.label, g.rows.length]), [["Party", 1], ["Non-party", 4]]);
  assert.strictEqual(QB.groupRows(rows, "none")[0].rows.length, 5);
  // ships: owner/occupant org, rep via repOf, Unknown when nothing known
  const S1 = { kind: "ship", associatedOrgs: ["wks"], associatedHandles: ["a"], party: true };
  const S2 = { kind: "ship", associatedHandles: ["z"] };
  const S3 = { kind: "ship" };
  assert.deepStrictEqual(QB.groupRows([S1, S2, S3], "org").map((g) => g.label), ["WKS", "No org", "Unknown"]);
  assert.deepStrictEqual(QB.groupRows([S1, S2, S3], "rep", { repOf: (r) => (r === S1 ? 80 : null) }).map((g) => g.label), ["Friendly", "Unknown"]);
  assert.deepStrictEqual(QB.groupRows([S1, S2, S3], "party").map((g) => g.label), ["Party", "Non-party", "Unknown"]);
  assert.strictEqual(QB.groupCollapseKey("ships", "org", "org:WKS"), "ships|org|org:WKS");
  const cs = fs.readFileSync(path.join(root, "src/renderer/contacts.js"), "utf8");
  assert.ok(/qb-group-head/.test(cs) && /qbGroupsCollapsed/.test(cs), "group-head collapse state stays in contacts.js");
  const qbs = fs.readFileSync(path.join(root, "src/renderer/contacts-quickbar.js"), "utf8");
  assert.ok(/groupBy-pick/.test(qbs), "groupBy-pick menu id lives in the quick-bar file");
  assert.ok(/groupOrgAvatarHtml/.test(cs) && /qb-group-av/.test(cs), "org group headers can show avatars");
}

/* ---------- v4: left-aligned contacts bar ---------- */
{
  const cs = fs.readFileSync(path.join(root, "src/renderer/contacts-quickbar.js"), "utf8");
  assert.ok(cs.includes('const pre = buttons.filter((b) => b.type !== "text" && b.id !== "more");'));
  assert.ok(cs.includes('const rest = buttons.filter((b) => b.id === "more");'));
  const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");
  assert.ok(/#quick-bar \{ justify-content: flex-start; \}/.test(css));
  assert.ok(/#quick-bar #qb-btns \{ order: 3; margin-left: auto; \}/.test(css));
  for (const v of ["players", "ships"]) {
    const ids = QB.buttonsFor(v, { settings: {}, session: { both: true } }).map((b) => b.id);
    assert.strictEqual(ids[0], "target");
    assert.deepStrictEqual(ids.slice(-2), ["text", "more"], `${v}: search box after the buttons, ⋯ last`);
  }
}

/* ---------- Tabbed data flow fallback ---------- */
{
  const F = require(path.join(root, "src/renderer/df-fit.js"));
  const min = F.minScale(12, 9.5); // 0.792
  assert.ok(Math.abs(min - 0.7917) < 0.001);
  assert.strictEqual(F.nextLayout("full", { best: 0.9, min }), "full");
  assert.strictEqual(F.nextLayout("full", { best: min, min }), "full", "exactly at the floor still fits");
  assert.strictEqual(F.nextLayout("full", { best: 0.78, min }), "tabs");
  // hysteresis: needs min * 1.03 (~0.815) to go back
  assert.strictEqual(F.nextLayout("tabs", { best: 0.80, min }), "tabs");
  assert.strictEqual(F.nextLayout("tabs", { best: 0.81, min }), "tabs");
  assert.strictEqual(F.nextLayout("tabs", { best: 0.82, min }), "full");
  assert.strictEqual(F.nextLayout("tabs", { best: NaN, min }), "tabs");
  assert.strictEqual(F.nextLayout("full", {}), "full");
  // no flicker: oscillating around the floor stays in tabs
  let mode = "full";
  for (const b of [0.78, 0.80, 0.79, 0.81, 0.80, 0.812]) mode = F.nextLayout(mode, { best: b, min });
  assert.strictEqual(mode, "tabs");
  // remembered tab, falling back when the Data view hides that column
  assert.deepStrictEqual(DV.dfTabFor("outputs", DV.dataViewParts("all")).tab, "outputs");
  assert.deepStrictEqual(DV.dfTabFor("tracker", DV.dataViewParts("all")).tab, "tracker");
  assert.deepStrictEqual(DV.dfTabFor("outputs", DV.dataViewParts("inputs")).tab, "inputs");
  assert.deepStrictEqual(DV.dfTabFor("bogus", DV.dataViewParts("outputs")).tab, "outputs");
  assert.deepStrictEqual(DV.DF_TABS, ["inputs", "tracker", "outputs"]);
  const html = fs.readFileSync(path.join(root, "src/renderer/intel-streams.html"), "utf8");
  // order: pane quick bar, tabs, then the scaled grid; footer (status legend) stays
  assert.ok(html.indexOf('id="pane-qb"') < html.indexOf('id="df-tabs"') && html.indexOf('id="df-tabs"') < html.indexOf('id="df-grid"'));
  assert.ok(/df-foot/.test(html) && /id="df-sharing"/.test(html));
  const dv = fs.readFileSync(path.join(root, "src/renderer/data-view.js"), "utf8");
  assert.ok(/isTabbed: \(\) => state.layout === "tabs"/.test(dv) && /localStorage/.test(dv));
}

console.log("0.1.126 quick bar + defaults + collapse tests passed");
console.log("# done test_0126_quickbar_defaults.js");
