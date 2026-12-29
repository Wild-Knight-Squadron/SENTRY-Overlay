// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
/* ---------------- ⚙ pop-outs (0.1.120, item 9) ---------------- */
// Each card's ⚙ opens a small panel anchored to that card with only the options
// for that source/output, bound to the same settings as the valves. A card with
// nothing beyond its valve has no ⚙.

// Split out of data-view.js per (SPLIT-07J, move-only; ported to
// combined draft under SENTRY-Overlay-Source). Classic script in the
// same global scope as data-view.js, loaded BEFORE it: only function
// declarations and literal-only constants live here. Any top-level statement
// that reads a data-view.js binding stays in data-view.js.

const FALLOFF_CHOICES = [[0, "Never"], [2 * 60000, "2 min"], [5 * 60000, "5 min"], [15 * 60000, "15 min"], [30 * 60000, "30 min"], [60 * 60000, "1 hour"], [4 * 3600000, "4 hours"]];

function hasOptions(id) {
  return ["gamelog", "reader", "global_chat", "party"].includes(id);
}

function sw(id, on, label, hint) {
  return `<label class="df-pop-sw"><input type="checkbox" data-pv="${esc(id)}" ${on === true ? "checked" : ""}${on === "mixed" ? ' data-mixed="1"' : ""}> ${esc(label)}</label>${hint ? `<div class="hint">${esc(hint)}</div>` : ""}`;
}

function filterBoxes(filter) {
  return `<div class="df-pop-filters">${CO.FILTER_KEYS.map((k) => `<label><input type="checkbox" data-fk="${k}" ${filter[k] ? "checked" : ""}> ${esc(k === "unknown" ? "Unknown source" : CO.TAGS[k])}<button type="button" class="ghost" data-only="${k}" title="Only this">▸</button></label>`).join("")}</div>
    <div class="df-pop-row"><button type="button" data-all="1">All</button><button type="button" data-none="1">None</button><button type="button" data-apply="1">Apply filter</button></div>`;
}

/** Pop-out model: which sections a card gets (pure; unit-tested). */
function popSections(id, settings, presence) {
  const s = settings || {};
  const p = presence || {};
  if (id === "gamelog") return ["valve", "path", "find"];
  if (id === "reader") return ["valve", "capture"];
  if (id === "global_chat") return ["valve", "note-lookups"];
  if (id === "party") return ["valve", "party-only"];
  if (id === "shared-default") return ["filters"];
  if (id.startsWith("sharer:")) {
    const src = (p.sources || []).find((x) => `sharer:${String(x.handle).toLowerCase()}` === id) || {};
    return ["valve", "filters", "reset-filter"].concat(src.same_shard ? [] : ["force"]);
  }
  if (id.startsWith("org:")) return ["valve", "filters", "members"];
  if (id === "out:players" || id === "out:ships") return ["valve", "falloff"].concat(id === "out:players" ? ["party-only"] : []);
  if (id.startsWith("dest:")) return ["valve", "remove"];
  if (id === "debug:all") return ["debug-types"];
  void s;
  return [];
}

function popHtml(id) {
  const s = state.settings;
  const secs = popSections(id, s, state.presence);
  const row = document.querySelector(`[data-row-id="${CSS.escape(id)}"]`);
  const valveEl = row && row.querySelector("[data-valve]");
  const valveOn = valveEl ? (valveEl.getAttribute("aria-checked") === "mixed" ? "mixed" : valveEl.getAttribute("aria-checked") === "true") : false;
  const title = row ? (row.querySelector(".df-name") || {}).textContent || id : id;
  const out = [`<strong>${esc(title)}</strong>`];
  for (const sec of secs) {
    if (sec === "valve" && valveEl) {
      const label = id === "gamelog" ? "Read Game.log" : id === "reader" ? "Name reader on (all screen sources)" : id === "global_chat" ? "Show Global chat players in my list"
        : id === "party" ? "Show party members" : id.startsWith("sharer:") || id.startsWith("org:") ? "Receive" : id === "geid:map" ? "Global Identity Mapping on"
          : id.startsWith("dest:") ? "Send to this destination" : "On";
      out.push(sw(id, valveOn, label, id.startsWith("org:") ? "Sets every current member once; a later change on one member wins." : ""));
    }
    if (sec === "path") out.push(`<div class="hint">Using: <code>${esc((state.status && state.status.gamelog && state.status.gamelog.path) || s.gameLogPath || "auto-detect")}</code></div>`);
    if (sec === "find") out.push('<div class="df-pop-row"><button type="button" data-fix="find-gamelog" data-row="gamelog">Find my Game.log</button><button type="button" data-fix="browse" data-row="gamelog">Browse…</button></div>');
    if (sec === "capture") out.push('<div class="df-pop-row"><button type="button" data-open-options="inputs">Open Reader &amp; inputs…</button></div>');
    if (sec === "note-lookups") out.push('<div class="hint">Global chat players are always looked up, so profiles stay current. This only hides them from your list.</div>');
    if (sec === "party-only") out.push(sw("pref:partyOnlyContacts", s.partyOnlyContacts === true, "Show only party members in the Players list"));
    if (sec === "filters") {
      const f = id === "shared-default" ? CO.defaultSharedFilter(s)
        : id.startsWith("sharer:") ? CO.filterFor(id.slice(7), s)
          : CO.normalizeFilter(((s.orgCascades || {})[id.slice(4)] || {}).filter || CO.defaultSharedFilter(s));
      out.push(`<div class="hint">${id === "shared-default" ? "Kinds of shared intel you accept from sharers without their own filter." : id.startsWith("org:") ? "Filter for every current member (new members inherit it)." : "Kinds of intel you accept from this sharer."} On this PC only; the sender still sends everything.</div>${filterBoxes(f)}`);
    }
    if (sec === "reset-filter" && (s.sharerFilters || {})[id.slice(7)]) out.push('<div class="df-pop-row"><button type="button" data-pop-act="reset-filter">Use the default filter</button></div>');
    if (sec === "force") {
      const src = (state.presence.sources || []).find((x) => `sharer:${String(x.handle).toLowerCase()}` === id) || {};
      out.push(sw("force:" + id.slice(7), src.force_enable === true, "Force receive (they are on a different server)", "Their intel is about another server; it is held unless you force it."));
    }
    if (sec === "members") {
      const m = membersOf(id.slice(4));
      out.push(`<div class="hint">Members here: ${esc(m.map((x) => x.handle).join(", ") || "none")}</div>`);
    }
    if (sec === "falloff") {
      const cur = Number(s.contactsFalloffMs) || 0;
      out.push(`<label class="df-pop-sw">Remove contacts not seen for <select data-pref-select="contactsFalloffMs">${FALLOFF_CHOICES.map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${l}</option>`).join("")}${FALLOFF_CHOICES.some(([v]) => v === cur) ? "" : `<option value="${cur}" selected>${Math.round(cur / 60000)} min</option>`}</select></label><div class="hint">Applies to both lists.</div>`);
    }
    if (sec === "dests") {
      const dests = Array.isArray(state.presence.destinations) ? state.presence.destinations : [];
      out.push(dests.length
        ? `<div class="df-pop-list">${dests.map((d) => { const t = d.entity_type || "citizen"; const k = d.handle || d.id; return `<div>${kindMark(t)}${avatarImg(d.avatar_url)}${esc(d.label || k)} ${sw(`dest:${t}:${k}`, d.allowed !== false, "send")}<button type="button" class="ghost" data-pop-remove="${esc(`${t}:${k}`)}" title="Remove">✕</button></div>`; }).join("")}</div>`
        : '<div class="hint">No destinations yet. Use "+ Add destination" below.</div>');
    }
    if (sec === "remove") out.push('<div class="df-pop-row"><button type="button" data-pop-remove="self" class="danger">Remove destination</button></div>');
    if (sec === "debug-types") out.push(DEBUG_ROWS.map((r) => sw(`debug:${r.key}`, s[r.key] === true, r.label, r.what)).join(""));
  }
  out.push('<div class="df-pop-row"><button type="button" data-close="1">Close</button></div>');
  return out.join("");
}

function closePop() {
  const pop = $("df-pop");
  if (pop) { pop.hidden = true; pop.dataset.for = ""; }
}

function openPop(id, btn) {
  const pop = $("df-pop");
  pop.innerHTML = popHtml(id);
  pop.dataset.for = id;
  pop.hidden = false;
  pop.querySelectorAll("[data-mixed]").forEach((b) => { b.indeterminate = true; });
  positionPop(btn);
}

async function onPopChange(event) {
  const t = event.target;
  const pop = $("df-pop");
  const id = pop.dataset.for || "";
  if (t.dataset.pv) {
    const key = t.dataset.pv;
    const fake = { getAttribute: () => (t.checked ? "false" : "true") };
    if (key.startsWith("pref:")) await persist({ [key.slice(5)]: t.checked });
    else if (key.startsWith("force:")) { await SentryApi.intelStreamSubscribe(key.slice(6), true, { force_enable: t.checked }); await refreshPresence(); }
    else if (key === "debug:all" || key.startsWith("debug:") || key === id || key.startsWith("dest:")) {
      const res = await onValve(key, fake);
      if (res === null) t.checked = !t.checked; // declined the confirm
    }
    render();
    if (!pop.hidden) { pop.innerHTML = popHtml(id); }
    return;
  }
  if (t.dataset.prefSelect) { await persist({ [t.dataset.prefSelect]: Number(t.value) || 0 }); render(); }
}

async function onPopClick(event) {
  const t = event.target;
  const pop = $("df-pop");
  const id = pop.dataset.for || "";
  const fixBtn = t.closest && t.closest("[data-fix]");
  if (fixBtn) { closePop(); await onFix(fixBtn.getAttribute("data-fix"), fixBtn.getAttribute("data-row") || ""); return; }
  const optBtn = t.closest && t.closest("[data-open-options]");
  if (optBtn) { closePop(); if (native && native.openSettings) native.openSettings(optBtn.getAttribute("data-open-options")); return; }
  const boxes = [...pop.querySelectorAll("[data-fk]")];
  if (t.dataset.only) { event.preventDefault(); boxes.forEach((b) => { b.checked = b.dataset.fk === t.dataset.only; }); return; }
  if (t.dataset.all) { boxes.forEach((b) => { b.checked = true; }); return; }
  if (t.dataset.none) { boxes.forEach((b) => { b.checked = false; }); return; }
  if (t.dataset.close) { closePop(); return; }
  if (t.dataset.apply) {
    const f = {};
    boxes.forEach((b) => { f[b.dataset.fk] = b.checked; });
    await applyFilter(id, f);
    render();
    pop.innerHTML = popHtml(id);
    return;
  }
  if (t.dataset.popAct === "reset-filter") {
    const per = { ...(state.settings.sharerFilters || {}) };
    delete per[id.slice(7)];
    await persist({ sharerFilters: per });
    render();
    pop.innerHTML = popHtml(id);
    return;
  }
  if (t.dataset.popRemove) {
    const spec = t.dataset.popRemove === "self" ? id.slice(5) : t.dataset.popRemove;
    const [type, ...rest] = spec.split(":");
    try { await SentryApi.intelStreamAllow(rest.join(":"), false, { entity_type: type, remove: true }); } catch { /* shown by refresh */ }
    await refreshPresence();
    if (t.dataset.popRemove === "self") closePop(); else pop.innerHTML = popHtml(id);
  }
}

async function applyFilter(id, f) {
  const s = state.settings;
  if (id === "shared-default") {
    const map = {};
    for (const k of CO.ORIGINS) if (k !== "global_chat" && f[k] === false) map[k] = false;
    return persist({ includeGlobalChatContacts: f.global_chat === true, sharedOriginContacts: map, acceptUnknownSourceShared: f.unknown !== false });
  }
  if (id.startsWith("sharer:")) {
    const h = id.slice(7);
    return persist({ sharerFilters: { ...(s.sharerFilters || {}), [h]: f }, ...markKnown(h) });
  }
  if (id.startsWith("org:")) {
    const plan = SR.cascade(id.slice(4), { filter: f }, membersOf(id.slice(4)), s);
    return persist(plan.patch);
  }
  return null;
}

function positionPop(btn) {
  const pop = $("df-pop");
  const card = (btn.closest && btn.closest(".df-row")) || btn;
  const r = card.getBoundingClientRect();
  const w = 320;
  pop.style.left = `${Math.max(4, Math.min(window.innerWidth - w - 8, r.right - w))}px`;
  const below = r.bottom + 4;
  const h = pop.offsetHeight || 220;
  pop.style.top = `${below + h > window.innerHeight - 4 ? Math.max(4, r.top - h - 4) : below}px`;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { hasOptions, sw, filterBoxes, popSections, popHtml, closePop, openPop, onPopChange, onPopClick, applyFilter, positionPop, FALLOFF_CHOICES };
}
