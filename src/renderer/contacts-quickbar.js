// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
/* ---------------- 0.1.126 quick bar ---------------- */

function qbContactsTarget() {
  const mode = displayMode();
  if (mode === "ships") return "ships";
  if (mode === "players") return "players";
  return state.qb.target === "ships" ? "ships" : "players";
}

// v3 (Joe): the bar above the Contacts list only ever shows the Contacts
// controls. Drawers/panes (Search, Data, Battle) have their own bar.
function qbView() {
  return qbContactsTarget();
}

function qbModelState() {
  const view = qbView();
  const k = view === "ships" ? "ships" : "players";
  return {
    settings: state.settings,
    session: {
      text: state.qb.text,
      org: state.qb.org,
      paused: state.qb.paused,
      queued: state.qb.queued[k] || 0,
      both: ContactModel.bothPanesVisible(displayMode()),
      pinnedOnly: state.qb.pinnedOnly,
      battlePaused: state.qb.battlePaused,
      readerAllowed: state.readerAllowed,
    },
  };
}

function renderQuickBar() {
  const bar = $("quick-bar");
  if (!bar || !QB) return;
  const view = qbView();
  const buttons = QB.buttonsFor(view, qbModelState());
  bar.dataset.view = view;
  // v4 (Joe): buttons start at the left edge, then the search box grows, ⋯ stays far right.
  const textBtn = buttons.find((b) => b.type === "text");
  const pre = buttons.filter((b) => b.type !== "text" && b.id !== "more");
  const rest = buttons.filter((b) => b.id === "more");
  const preHtml = QB.html(pre);
  const restHtml = QB.html(rest);
  const preEl = $("qb-pre");
  const textEl = $("qb-text");
  const btnsEl = $("qb-btns");
  if (preEl.innerHTML !== preHtml) preEl.innerHTML = preHtml;
  if (state.qb.view !== view || Boolean(textEl.firstChild) !== Boolean(textBtn)) {
    textEl.innerHTML = textBtn ? QB.html([textBtn]) : "";
    state.qb.view = view;
  }
  textEl.hidden = !textBtn;
  if (btnsEl.innerHTML !== restHtml) btnsEl.innerHTML = restHtml;
}

function qbMenu(anchor, items) {
  const menu = $("qb-menu");
  if (!menu) return;
  state.qbMenu = QB.menuNext(state.qbMenu, { type: "anchor", id: anchor.getAttribute("data-qb") });
  if (!state.qbMenu.open) { menu.hidden = true; return; }
  menu.innerHTML = items.map((it) => `<button type="button" data-qb-item="${escapeHtml(it.id)}"${it.value != null ? ` data-qb-value="${escapeHtml(it.value)}"` : ""} class="${it.danger ? "danger" : ""}${it.on ? " is-on" : ""}">${escapeHtml(it.label)}</button>`).join("") || '<div class="muted">Nothing to pick</div>';
  menu.dataset.for = anchor.getAttribute("data-qb");
  const r = anchor.getBoundingClientRect();
  menu.hidden = false;
  menu.style.top = `${Math.round(r.bottom + 2)}px`;
  menu.style.left = `${Math.max(4, Math.min(window.innerWidth - menu.offsetWidth - 4, Math.round(r.left)))}px`;
}

function qbResetPause() {
  state.qb.frozen = { players: null, ships: null };
  state.qb.queued = { players: 0, ships: 0 };
}

async function qbClick(id, el, back) {
  const s = state.settings;
  const view = qbView();
  const step = back ? -1 : 1;
  const act = (name) => (native && native.quickbarAction ? native.quickbarAction(name) : null);
  switch (id) {
    case "target": state.qb.target = qbContactsTarget() === "ships" ? "players" : "ships"; state.qb.view = ""; break;
    case "sort": {
      const ships = view === "ships";
      const list = QB.sortsFor(view).map((x) => x.id);
      const key = ships ? "shipsSort" : "contactsSort";
      state.headerSorted = false;
      qbResetPause();
      await persist({ [key]: QB.nextIn(list, QB.sortSpec(view, s[key]).id, step) });
      break;
    }
    case "party": await persist(QB.partyPatch(QB.nextIn(QB.PARTY, QB.partyFilterOf(s), step))); break;
    case "show": await persist({ contactsShow: QB.nextIn(QB.SHOW, s.contactsShow || "all", step) }); break;
    case "org": {
      const rows = visibleRowsUnfiltered("players");
      const items = [{ id: "org-pick", value: "", label: "All orgs", on: !state.qb.org }].concat(QB.orgsIn(rows).slice(0, 30).map((o) => ({ id: "org-pick", value: o.sid, label: `${o.sid} (${o.n})`, on: state.qb.org === o.sid })));
      qbMenu(el, items);
      return;
    }
    case "stowed": await persist({ hideStowedShips: s.hideStowedShips !== true, stowRemovesShips: s.hideStowedShips !== true }); break;
    case "unnamed": await persist({ showUnnamedShips: s.showUnnamedShips !== true }); break;
    case "groupBy": {
      const tgt = qbContactsTarget();
      const cur = QB.groupByOf(s, tgt);
      if (back) {
        qbMenu(el, QB.GROUP_BY.map((g) => ({ id: "groupBy-pick", value: g, label: `Group by: ${QB.GROUP_BY_LABEL[g]}`, on: g === cur })));
        return;
      }
      await persist(QB.groupByPatch(s, tgt, QB.nextIn(QB.GROUP_BY, cur, 1)));
      break;
    }
    case "pause": state.qb.paused = !state.qb.paused; qbResetPause(); break;
    case "scope": await persist(QB.scopePatch(QB.nextIn(QB.SEARCH_SCOPES, QB.searchScopeOf(s), step))); break;
    case "recent": await persist({ searchShowRecent: s.searchShowRecent !== true }); break;
    case "fromContacts": await persist({ searchFromContacts: s.searchFromContacts !== true }); break;
    case "refresh": await act("refresh"); break;
    case "pin": await act("pin"); break;
    case "dataView": await persist({ dataViewMode: QB.nextIn(QB.DATA_VIEWS, s.dataViewMode || "all", step) }); break;
    case "onlineOnly": await persist({ sharersOnlineOnly: s.sharersOnlineOnly !== true }); break;
    case "groupOrg": await persist({ groupSharersByOrg: s.groupSharersByOrg !== true }); break;
    case "collapseAll": {
      const any = Object.values(s.dataCollapsed || {}).some((x) => x === true);
      await persist({ dataCollapsed: any ? {} : { all: true } });
      await act("refit");
      break;
    }
    case "status": openChromePanel("streams", true); break;
    case "range": await persist({ battleRange: QB.nextIn(QB.BATTLE_RANGES, s.battleRange || "fight", step) }); break;
    case "mineOnly": await persist({ battleMineOnly: s.battleMineOnly !== true }); break;
    case "battlePause": state.qb.battlePaused = !state.qb.battlePaused; await act(state.qb.battlePaused ? "battlePause" : "battleResume"); break;
    case "battleClear":
      if (window.confirm("Clear the battle timeline on this PC? SENTRY data is not touched.")) await act("battleClear");
      break;
    case "more": qbMenu(el, QB.moreItems(view, qbModelState())); return;
    default: return;
  }
  renderQuickBar();
  renderTable();
}

async function qbMenuPick(id, value) {
  const menu = $("qb-menu");
  state.qbMenu = QB.menuNext(state.qbMenu, { type: "pick" });
  if (menu) menu.hidden = true;
  if (id === "org-pick") { state.qb.org = value || ""; qbResetPause(); }
  else if (id === "groupBy-pick") await persist(QB.groupByPatch(state.settings, qbContactsTarget(), value));
  else if (id === "density") await persist({ density: QB.nextIn(QB.DENSITY, state.settings.density || "standard") });
  else if (id === "pinnedOnly") state.qb.pinnedOnly = !state.qb.pinnedOnly;
  else if (id === "columns") { if (native && native.openSettings) native.openSettings("table"); }
  else if (id === "clearParty") {
    if (native && native.clearParty) await native.clearParty();
    await loadContacts();
  }
  else if (id === "clearSession") {
    if (!window.confirm("Clear this session's contacts and feeds on this PC? SENTRY data is not touched.")) return;
    if (native && native.clearContacts) await native.clearContacts();
    else state.raw = [];
    state.cache = createLruMap();
    qbResetPause();
    await loadContacts();
  }
  applyDensity();
  renderQuickBar();
  renderTable();
}

function visibleRowsUnfiltered(kind) {
  const saved = { text: state.qb.text, org: state.qb.org };
  state.qb.text = ""; state.qb.org = "";
  try { return visibleRows(Date.now(), kind); } finally { state.qb.text = saved.text; state.qb.org = saved.org; }
}

function bindQuickBar() {
  const bar = $("quick-bar");
  if (!bar || !QB) return;
  bindGroupHeads();
  bar.addEventListener("click", (event) => {
    const el = event.target.closest("button[data-qb]");
    if (!el) return;
    event.stopPropagation();
    qbClick(el.getAttribute("data-qb"), el, false).catch(() => {});
  });
  bar.addEventListener("contextmenu", (event) => {
    const el = event.target.closest("button[data-qb]");
    if (!el || !/qb-t-cycle/.test(el.className)) return;
    event.preventDefault();
    qbClick(el.getAttribute("data-qb"), el, true).catch(() => {});
  });
  bar.addEventListener("input", (event) => {
    const el = event.target.closest("input[data-qb]");
    if (!el) return;
    state.qb.text = el.value;
    qbResetPause();
    renderTable();
  });
  const menu = $("qb-menu");
  if (menu) {
    menu.addEventListener("click", (event) => {
      const it = event.target.closest("[data-qb-item]");
      if (!it) return;
      event.stopPropagation();
      qbMenuPick(it.getAttribute("data-qb-item"), it.getAttribute("data-qb-value") || "").catch(() => {});
    });
    document.addEventListener("click", (event) => {
      const t = event.target;
      state.qbMenu = QB.menuNext(state.qbMenu, { type: "outside", inMenu: Boolean(t.closest && t.closest("#qb-menu")), onAnchor: Boolean(t.closest && t.closest("#quick-bar button[data-qb]")) });
      if (!state.qbMenu.open) menu.hidden = true;
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      state.qbMenu = QB.menuNext(state.qbMenu, { type: "esc" });
      menu.hidden = true;
    });
  }
}