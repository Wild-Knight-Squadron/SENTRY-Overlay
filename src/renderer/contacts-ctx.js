// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// SPLIT-07K1 (): the citizen-suggest part of the context-menu /
// associate block, moved verbatim out of contacts.js. This file loads
// BEFORE contacts.js as a classic script in the same global scope, so it
// holds only function declarations (no top-level statements that read
// contacts.js bindings such as $, state or ContactModel).

function keepAssocMenuOpen(input) {
  const parent = input && input.closest(".ctx-parent");
  if (parent) parent.classList.add("is-open");
}

function avatarUrlForHandle(handle, fallbackUrl) {
  if (fallbackUrl) return fallbackUrl;
  const key = String(handle || "").trim().toLowerCase();
  if (!key) return "";
  const cached = state.cache.get(key);
  if (cached && cached.brief) {
    return cached.brief.avatar_url || (cached.brief.profile && cached.brief.profile.avatar_url) || "";
  }
  const row = visibleRows(Date.now(), "players").find((p) => String(p.handle || "").toLowerCase() === key);
  return (row && row.avatar_url) || "";
}

function citizenAvatarHtml(handle, url) {
  const letter = String(handle || "?").trim().charAt(0).toUpperCase() || "?";
  const resolved = (window.SentryApi && SentryApi.avatar)
    ? (SentryApi.avatar(url || "", "") || "")
    : String(url || "");
  return avatarMark(resolved, letter, "player");
}

function assocPlayerButton(item, mappedSet) {
  const id = item.handle || item.id || "";
  const label = item.display_name && item.display_name !== id ? item.display_name : id;
  const avUrl = item.avatar_url || avatarUrlForHandle(id);
  const org = item.main_org || item.organization_sid || "";
  const av = citizenAvatarHtml(id, avUrl);
  const mark = mappedSet && mappedSet.has(String(id).toLowerCase()) ? " ✓" : "";
  return `<button type="button" class="ctx-sub ctx-sub-av" data-act="assoc-player" data-handle="${escapeHtml(id)}" data-avatar="${escapeHtml(avUrl || "")}" data-org="${escapeHtml(org)}" data-display="${escapeHtml(item.display_name || "")}">${av}<span>${escapeHtml(label)}${label !== id ? ` <span class="muted">${escapeHtml(id)}</span>` : ""}${mark}</span></button>`;
}

function localCitizenSuggestItems() {
  const rows = visibleRows(Date.now(), "players").filter((p) => String(p.handle || "").trim());
  rows.sort((a, b) => {
    const an = String(a.handle || "");
    const bn = String(b.handle || "");
    const aNamed = /[A-Za-z]/.test(an) ? 0 : 1;
    const bNamed = /[A-Za-z]/.test(bn) ? 0 : 1;
    if (aNamed !== bNamed) return aNamed - bNamed;
    return 0;
  });
  return rows.map((p) => ({
    handle: p.handle,
    display_name: p.display_name || p.handle,
    avatar_url: p.avatar_url || avatarUrlForHandle(p.handle),
    main_org: p.main_org || "",
  }));
}

function activePlayerSuggestHtml(mappedHandles) {
  const mappedSet = new Set((mappedHandles || []).map((h) => String(h || "").toLowerCase()));
  const local = localCitizenSuggestItems();
  if (!local.length) return `<p class="hint ctx-empty">No active players</p>`;
  return local.map((item) => assocPlayerButton(item, mappedSet)).join("");
}

function renderCitizenSuggest(host, items) {
  if (!host) return;
  if (!items || !items.length) {
    host.innerHTML = `<p class="hint ctx-empty">No citizens</p>`;
    return;
  }
  host.innerHTML = items.map(assocPlayerButton).join("");
}

async function runCitizenSuggest(input) {
  const q = String(input && input.value || "").trim();
  const host = input && input.parentElement && input.parentElement.querySelector("[data-assoc-suggest]");
  if (!host) return;
  keepAssocMenuOpen(input);
  window.clearTimeout(state.suggestTimer);
  if (q.length < 2) {
    const row = state.ctxRow;
    const mapped = row && Array.isArray(row.associatedHandles) ? row.associatedHandles : [];
    host.innerHTML = activePlayerSuggestHtml(mapped);
    return;
  }
  const token = ++state.suggestSeq;
  state.suggestTimer = window.setTimeout(async () => {
    try {
      const data = await SentryApi.search(q, { type: "citizen", skipCache: true, per_page: 20 });
      if (token !== state.suggestSeq) return;
      const ranked = ContactModel.rankCitizenSearch((data && data.results) || [], q, 10).map((item) => ({
        ...item,
        avatar_url: item.avatar_url || avatarUrlForHandle(item.handle || item.id),
      }));
      renderCitizenSuggest(host, ranked);
    } catch {
      if (token !== state.suggestSeq) return;
      host.innerHTML = `<p class="hint ctx-empty">No citizens</p>`;
    }
  }, 250);
}

// SPLIT-07K2 (): the context-menu / associate-modal part of the block,
// moved verbatim out of contacts.js. Same load-order rule: only function
// declarations and literal-only constants here (battleTrackCache below is a
// literal-only constant; no top-level statement reads a contacts.js binding).

function sentryWebCitizenUrl(handle, apiBase) {
  const id = String(handle || "").trim();
  if (!id) return "";
  const base = String(apiBase || (state.settings && state.settings.apiBase) || "https://sentry.wildknightsquadron.com").replace(/\/+$/, "");
  return `${base}/citizens/${encodeURIComponent(id)}`;
}

function hideCtx() {
  const menu = $("ctx-menu");
  if (menu) {
    menu.hidden = true;
    menu.querySelectorAll(".ctx-parent.is-open").forEach((el) => el.classList.remove("is-open"));
  }
  document.body.classList.remove("ctx-menu-fit");
  document.body.style.removeProperty("--ctx-fit-w");
  document.body.style.removeProperty("--ctx-fit-h");
  if (native && native.unfitCtxMenu) native.unfitCtxMenu();
}

function colorPickerHtml(raw, isShip) {
  const associated = isShip
    ? (Array.isArray(raw.associatedHandles) && raw.associatedHandles.length)
    : Boolean(raw.associatedShipId || (raw.associatedShipIds && raw.associatedShipIds.length));
  if (!associated) return "";
  const swatches = (ContactModel.ASSOC_SWATCHES || []).map((c) =>
    `<button type="button" class="ctx-swatch" data-act="assoc-color" data-color="${escapeHtml(c)}" style="background:${escapeHtml(c)}" title="${escapeHtml(c)}"></button>`
  ).join("");
  return ctxParent("Association color", `<div class="ctx-swatches">${swatches}</div>`);
}

function associateMenu(raw, isShip) {
  const now = Date.now();
  if (isShip) {
    const mapped = Array.isArray(raw.associatedHandles) ? raw.associatedHandles : [];
    const search = `<div class="ctx-search-wrap">
      <input type="text" class="ctx-search" data-assoc-search placeholder="Search citizen…" autocomplete="off" spellcheck="false">
      <div class="ctx-suggest" data-assoc-suggest>${activePlayerSuggestHtml(mapped)}</div>
    </div>`;
    const assocInner = search;
    const unmapItems = mapped.map((h) =>
      `<button type="button" class="ctx-sub" data-act="unmap-handle" data-handle="${escapeHtml(h)}">${escapeHtml(h)}</button>`
    ).join("");
    const unmapAll = mapped.length
      ? `<button type="button" data-act="unmap-all">Unmap all</button>`
      : "";
    const unmapInner = mapped.length ? `${unmapItems}${unmapAll}` : "";
    const party = `<button type="button" data-act="party-ship">${raw.partyShip ? "Clear party ship" : "Party ship"}</button>`;
    const hostile = `<button type="button" data-act="hostile">${raw.hostile ? "Clear hostile" : "Hostile"}</button>`;
    return `
      ${ctxParent("Associate with Player", assocInner)}
      ${ctxParent("Unmap", unmapInner)}
      ${colorPickerHtml(raw, true)}
      ${party}
      ${hostile}
    `;
  }
  const ships = visibleRows(now, "ships").slice().sort((a, b) => {
    const an = ContactModel.isUnnamedShip && ContactModel.isUnnamedShip(a) ? 1 : 0;
    const bn = ContactModel.isUnnamedShip && ContactModel.isUnnamedShip(b) ? 1 : 0;
    return an - bn;
  }).slice(0, 12);
  const mappedIds = Array.isArray(raw.associatedShipIds) && raw.associatedShipIds.length
    ? raw.associatedShipIds.map((id) => String(id))
    : (raw.associatedShipId ? [String(raw.associatedShipId)] : []);
  const mappedSet = new Set(mappedIds);
  const add = ships.map((s) => {
    const id = s.entityId || s.shipId || "";
    const mark = mappedSet.has(String(id)) ? " ✓" : "";
    return `<button type="button" class="ctx-sub" data-act="assoc-ship" data-entity="${escapeHtml(id)}">${escapeHtml(shipMenuLabel(s))}${mark}</button>`;
  }).join("");
  const shipById = new Map(ships.map((s) => [String(s.entityId || s.shipId || ""), s]));
  const unmapItems = mappedIds.map((id) => {
    const s = shipById.get(String(id));
    const label = s ? shipMenuLabel(s) : id;
    return `<button type="button" class="ctx-sub" data-act="unmap-handle" data-handle="${escapeHtml(raw.handle || "")}" data-entity="${escapeHtml(id)}">Unmap ship: ${escapeHtml(label)}</button>`;
  }).join("");
  const unmapAll = mappedIds.length
    ? `<button type="button" data-act="unmap-all">Unmap all</button>`
    : "";
  const unmapInner = mappedIds.length ? `${unmapItems}${unmapAll}` : "";
  const hostile = `<button type="button" data-act="hostile">${raw.hostile ? "Clear hostile" : "Hostile"}</button>`;
  return `
    ${ctxParent("Associate with ship", add)}
    ${ctxParent("Unmap", unmapInner)}
    ${colorPickerHtml(raw, false)}
    ${hostile}
  `;
}

const battleTrackCache = { at: 0, active: [] };

async function loadActiveBattleTracks() {
  if (!state.signedIn || !window.SentryApi || !SentryApi.listBattleTracks) return [];
  if (Date.now() - battleTrackCache.at < 4000) return battleTrackCache.active;
  try {
    const data = await SentryApi.listBattleTracks();
    const rows = (data && (data.tracks || data.battle_tracks || data.items)) || (Array.isArray(data) ? data : []);
    const part = (window.SentryBattleTrack && SentryBattleTrack.partitionTracks)
      ? SentryBattleTrack.partitionTracks(rows, Date.now())
      : { active: rows.filter((r) => r && r.live) };
    battleTrackCache.active = part.active || [];
    battleTrackCache.at = Date.now();
  } catch {
    battleTrackCache.active = [];
    battleTrackCache.at = Date.now();
  }
  return battleTrackCache.active;
}

function battleMenuHtml(raw) {
  const tracks = battleTrackCache.active || [];
  const trackBtns = (act) => tracks.map((t) => {
    const id = t.public_id || "";
    const label = (t.location ? `${t.location} · ${id}` : id) || "Battle";
    return `<button type="button" class="ctx-sub" data-act="${act}" data-id="${escapeHtml(id)}">${escapeHtml(label)}</button>`;
  }).join("");
  const start = (side) => `<button type="button" data-act="battle-start" data-side="${side}">Start Battle Track…</button>`;
  return ctxParent("Add as friendly", `${trackBtns("battle-add-friendly")}${start("friendly")}`)
    + ctxParent("Add as enemy", `${trackBtns("battle-add-enemy")}${start("enemy")}`);
}

function contactBattleAdd(row, side) {
  const s = side === "friendly" ? "friendly" : (side === "enemy" ? "enemy" : "");
  if (!s) return null;
  if (window.SentryBattleTrack && SentryBattleTrack.addPayloadFromContact) {
    return SentryBattleTrack.addPayloadFromContact(row, s);
  }
  if ((row.kind || "player") === "ship") {
    return { kind: "ship", side: s, name: row.shipClass || row.display_name || row.entityId || "Ship" };
  }
  return { kind: "player", side: s, handle: row.handle || "" };
}

function openCtx(event, rowEl) {
  const key = rowEl.getAttribute("data-key");
  const raw = rawForKey(key);
  if (!raw) return;
  state.ctxRow = raw;
  const menu = $("ctx-menu");
  if (!menu) return;
  const pinned = state.pinned.has(key);
  const isShip = (raw.kind || "player") === "ship";
  const noteBtn = state.signedIn && !isShip
    ? `<button type="button" data-act="note">Make Note</button>`
    : "";
  const searchBtn = !isShip
    ? `<button type="button" data-act="search">Open in SENTRY Search</button>`
    : "";
  const webHandle = String(raw.handle || "").trim();
  const webBtns = !isShip && webHandle
    ? `<button type="button" data-act="web">Open in SENTRY-Web</button>
    <button type="button" data-act="copy-web">Copy Link for SENTRY-Web Profile</button>`
    : "";
  const unnamedBtn = isShip
    ? `<button type="button" data-act="unnamed">${state.settings.showUnnamedShips ? "Hide unnamed ships" : "Show unnamed ships"}</button>`
    : "";
  const assocBtns = associateMenu(raw, isShip);
  const battleBtns = battleMenuHtml(raw);
  menu.innerHTML = `
    ${searchBtn}
    ${webBtns}
    ${unnamedBtn}
    ${assocBtns}
    ${battleBtns}
    <button type="button" data-act="ignore">Ignore</button>
    <button type="button" data-act="false-positive">False positive</button>
    <button type="button" data-act="pin">${pinned ? "Unpin" : "Pin"}</button>
    ${noteBtn}
    <button type="button" data-act="debug">Add debug notes</button>
  `;
  menu.hidden = false;
  void placeCtxMenu(menu, event.clientX, event.clientY);
}

async function placeCtxMenu(menu, clientX, clientY) {
  if (!menu) return;
  const pad = 8;
  menu.classList.remove("ctx-flip");
  menu.style.maxHeight = "";
  menu.style.maxWidth = "";
  menu.style.overflow = "visible";
  menu.style.overflowX = "visible";
  menu.style.overflowY = "visible";
  let x = Number(clientX) || 0;
  let y = Number(clientY) || 0;
  if (x < pad) x = pad;
  if (y < pad) y = pad;
  menu.style.left = `${Math.round(x)}px`;
  menu.style.top = `${Math.round(y)}px`;
  const rect = menu.getBoundingClientRect();
  const app = document.querySelector(".app");
  const appBox = app ? app.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight };
  if (native && native.fitCtxMenu) {
    document.body.style.setProperty("--ctx-fit-w", `${Math.round(appBox.width)}px`);
    document.body.style.setProperty("--ctx-fit-h", `${Math.round(appBox.height)}px`);
    document.body.classList.add("ctx-menu-fit");
    const fit = await native.fitCtxMenu({
      menu: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      submenu: { width: 280, height: 320 },
    });
    const dx = Number(fit && fit.padLeft) || 0;
    const dy = Number(fit && fit.padTop) || 0;
    if (dx || dy) {
      menu.style.left = `${Math.round(rect.left + dx)}px`;
      menu.style.top = `${Math.round(rect.top + dy)}px`;
    }
  }
  layoutCtxFlyouts(menu);
}

function layoutCtxFlyouts(menu) {
  if (!menu) return;
  const pad = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  menu.querySelectorAll(".ctx-parent").forEach((parent) => {
    const sub = parent.querySelector(":scope > .ctx-submenu");
    if (!sub) return;
    parent.classList.remove("ctx-sub-left", "ctx-sub-up");
    const open = parent.classList.contains("is-open");
    parent.classList.add("is-open");
    sub.style.maxHeight = "";
    sub.style.top = "";
    const pr = parent.getBoundingClientRect();
    const sr = sub.getBoundingClientRect();
    const need = Math.max(sr.width || 200, 160);
    const spaceRight = vw - pad - pr.right;
    const spaceLeft = pr.left - pad;
    if (need > spaceRight && spaceLeft >= spaceRight) {
      parent.classList.add("ctx-sub-left");
    }
    let box = sub.getBoundingClientRect();
    if (box.left < pad) {
      const shift = pad - box.left;
      const menuBox = menu.getBoundingClientRect();
      menu.style.left = `${Math.min(vw - pad - menuBox.width, menuBox.left + shift)}px`;
    }
    box = sub.getBoundingClientRect();
    if (box.right > vw - pad) {
      const shift = box.right - (vw - pad);
      const menuBox = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(pad, menuBox.left - shift)}px`;
    }
    box = sub.getBoundingClientRect();
    if (box.bottom > vh - pad) parent.classList.add("ctx-sub-up");
    box = sub.getBoundingClientRect();
    if (box.top < pad) parent.classList.remove("ctx-sub-up");
    const maxH = Math.max(80, vh - pad * 2);
    if (sub.scrollHeight > maxH) {
      sub.style.maxHeight = `${maxH}px`;
      const pr2 = parent.getBoundingClientRect();
      sub.style.top = `${Math.max(pad, pad - pr2.top)}px`;
    }
    if (!open) parent.classList.remove("is-open");
  });
}

function closeModal() {
  const modal = $("ctx-modal");
  if (modal) modal.hidden = true;
  state.modalMode = "";
  const text = $("ctx-modal-text");
  if (text) text.value = "";
}

function openModal(mode) {
  const modal = $("ctx-modal");
  const title = $("ctx-modal-title");
  const hint = $("ctx-modal-hint");
  const text = $("ctx-modal-text");
  if (!modal || !state.ctxRow) return;
  state.modalMode = mode;
  if (mode === "note") {
    title.textContent = "Make Note";
    hint.textContent = `SENTRY intel note for ${state.ctxRow.handle || "this contact"}.`;
    const shareWrap = $("ctx-share-wrap");
    if (shareWrap) {
      shareWrap.hidden = false;
      if (window.SentryDissemination && SentryDissemination.bindShareField && shareWrap.getAttribute("data-share-bound") !== "1") {
        const api = SentryDissemination.apiFromSentry ? SentryDissemination.apiFromSentry() : null;
        if (api) {
          shareWrap.setAttribute("data-share-bound", "1");
          SentryDissemination.bindShareField(shareWrap, { api, group: "share" });
        }
      }
    }
  } else if (mode === "assoc-handle") {
    title.textContent = "Associate with Player";
    hint.textContent = "Type an RSI handle to map onto this ship.";
    const shareWrap = $("ctx-share-wrap");
    if (shareWrap) shareWrap.hidden = true;
  } else {
    title.textContent = "Add debug notes";
    hint.textContent = "Feedback is packed with matching Game.log lines, then uploaded with Game.log.";
    const shareWrap = $("ctx-share-wrap");
    if (shareWrap) shareWrap.hidden = true;
  }
  if (text) text.value = "";
  modal.hidden = false;
  if (text) text.focus();
}

async function runCtx(act, btn) {
  const row = state.ctxRow;
  hideCtx();
  if (!row) return;
  if (act === "ignore") {
    const key = ContactModel.rowKey(row);
    state.ignored.add(key);
    if (native && native.ignoreContact) await native.ignoreContact(row);
    renderTable();
    return;
  }
  if (act === "false-positive") {
    const key = ContactModel.rowKey(row);
    state.ignored.add(key);
    let payload = null;
    if (native && native.falsePositiveContact) {
      payload = await native.falsePositiveContact(row);
    } else if (native && native.ignoreContact) {
      await native.ignoreContact(row);
    }
    if (contactsBus) contactsBus.postMessage({ type: "false-positive", handle: row.handle, entityId: row.entityId });
    if (state.signedIn && window.SentryApi && SentryApi.reportFalsePositive) {
      SentryApi.reportFalsePositive(payload || {
        kind: row.kind || "player",
        entity_id: row.entityId || row.shipId || "",
        claimed_handle: row.handle || "",
        evidence: {
          entityType: row.kind || "player",
          handle: row.handle || "",
          entityId: row.entityId || "",
          shipClass: row.shipClass || "",
          lastSeenAt: row.lastSeenAt || row.last_seen || 0,
          firstSeenAt: row.firstSeenAt || row.first_seen || 0,
          shown: true,
          hidden: false,
          party: Boolean(row.party),
          local: false,
        },
      }).catch(() => {});
    }
    renderTable();
    return;
  }
  if (act === "pin") {
    const key = ContactModel.rowKey(row);
    if (state.pinned.has(key)) state.pinned.delete(key);
    else state.pinned.add(key);
    if (native && native.pinContact) {
      const result = await native.pinContact(row);
      if (result && result.pinned) state.pinned.add(key);
      else if (result) state.pinned.delete(key);
    }
    renderTable();
    return;
  }
  if (act === "search") {
    openPlayerSearch(row.handle);
    return;
  }
  if (act === "web") {
    const url = sentryWebCitizenUrl(row.handle, state.settings.apiBase);
    if (!url) return;
    if (native && native.openExternal) native.openExternal(url);
    else if (typeof window !== "undefined") window.open(url, "_blank", "noopener");
    return;
  }
  if (act === "copy-web") {
    const url = sentryWebCitizenUrl(row.handle, state.settings.apiBase);
    if (!url) return;
    if (native && native.clipboardWriteText) native.clipboardWriteText(url);
    else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url);
    return;
  }
  if (act === "unnamed") {
    await persist({ showUnnamedShips: !Boolean(state.settings.showUnnamedShips) });
    renderTable();
    return;
  }
  if (act === "assoc-player") {
    const handle = (btn && btn.getAttribute("data-handle")) || "";
    const extra = { ...citizenAssocExtra(btn), initiator: "ship" };
    seedMappedCitizen(handle, extra);
    if (native && native.associateContact) await native.associateContact(handle, row.entityId || row.shipId, extra);
    renderTable();
    return;
  }
  if (act === "assoc-ship") {
    const entityId = (btn && btn.getAttribute("data-entity")) || "";
    if (native && native.associateContact) await native.associateContact(row.handle, entityId, { initiator: "player" });
    renderTable();
    return;
  }
  if (act === "assoc-type") {
    openModal("assoc-handle");
    return;
  }
  if (act === "assoc-color") {
    const color = (btn && btn.getAttribute("data-color")) || "";
    const entityId = (row.kind || "player") === "ship"
      ? (row.entityId || row.shipId || "")
      : (row.associatedShipId || "");
    if (native && native.setAssocColor) await native.setAssocColor({ entityId, color, handle: row.handle || "" });
    renderTable();
    return;
  }
  if (act === "unmap-handle") {
    const handle = (btn && btn.getAttribute("data-handle")) || row.handle;
    const entityId = (btn && btn.getAttribute("data-entity")) || ((row.kind || "player") === "ship" ? (row.entityId || row.shipId || "") : "");
    if (native && native.unmapContact) await native.unmapContact({ handle, entityId });
    renderTable();
    return;
  }
  if (act === "unmap-all") {
    if ((row.kind || "player") === "ship") {
      if (native && native.unmapContact) await native.unmapContact({ all: true, entityId: row.entityId || row.shipId });
    } else if (native && native.unmapContact) {
      await native.unmapContact({ all: true, handle: row.handle });
    }
    renderTable();
    return;
  }
  if (act === "party-ship") {
    if (native && native.togglePartyShip) await native.togglePartyShip({ entityId: row.entityId || row.shipId });
    renderTable();
    return;
  }
  if (act === "hostile") {
    if (native && native.toggleHostile) {
      await native.toggleHostile({
        handle: row.handle || "",
        entityId: row.entityId || row.shipId || row.associatedShipId || "",
      });
    }
    renderTable();
    return;
  }
  if (act === "note") openModal("note");
  if (act === "debug") openModal("debug");
  if (act === "battle-add-friendly" || act === "battle-add-enemy") {
    const side = act === "battle-add-friendly" ? "friendly" : "enemy";
    const id = (btn && btn.getAttribute("data-id")) || "";
    const payload = contactBattleAdd(row, side);
    if (id && payload && native && native.openBattleTrack) native.openBattleTrack({ view: id, add: payload });
    return;
  }
  if (act === "battle-start") {
    const side = (btn && btn.getAttribute("data-side")) === "friendly" ? "friendly" : "enemy";
    const payload = contactBattleAdd(row, side);
    if (payload && native && native.openBattleTrack) native.openBattleTrack({ start: true, add: payload });
  }
}

function citizenAssocExtra(btn) {
  if (!btn || !btn.getAttribute) return {};
  return {
    avatar_url: btn.getAttribute("data-avatar") || "",
    display_name: btn.getAttribute("data-display") || "",
    main_org: btn.getAttribute("data-org") || "",
  };
}

function seedMappedCitizen(handle, extra) {
  const key = String(handle || "").trim().toLowerCase();
  if (!key) return;
  extra = extra || {};
  const prev = state.cache.get(key);
  const avatar = extra.avatar_url || (prev && prev.brief && prev.brief.avatar_url) || "";
  const display = extra.display_name || (prev && prev.brief && prev.brief.profile && prev.brief.profile.display_name) || handle;
  const org = extra.main_org || "";
  const brief = {
    ...((prev && prev.brief) || {}),
    handle,
    avatar_url: (window.SentryApi && SentryApi.avatar ? (SentryApi.avatar(avatar, "") || avatar) : avatar),
    profile: {
      ...(((prev && prev.brief && prev.brief.profile) || {})),
      display_name: display,
      avatar_url: avatar,
    },
    memberships: org
      ? [{ organization_sid: org, rank: "Main" }]
      : (((prev && prev.brief && prev.brief.memberships) || [])),
  };
  state.cache.set(key, { at: Date.now(), brief, intel: prev && prev.intel });
  boundMap(state.cache, CACHE_MAX);
}
