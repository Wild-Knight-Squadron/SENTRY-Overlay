// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const $ = (id) => (typeof document !== "undefined" ? document.getElementById(id) : null);
const native = (typeof window !== "undefined" && window.sentryOverlay) || null;
const Mentions = (typeof window !== "undefined" && window.SentryMentions) || {};

const state = {
  settings: { apiBase: "https://sentry.wildknightsquadron.com", signedIn: false, intelStreamEnabled: false, streamsShowOnlyActive: true },
  suggestTimer: null,
  ctxHandle: "",
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

function flag(on) {
  return on ? "yes" : "—";
}

function kindLabel(type) {
  if (type === "organization") return "org";
  if (type === "group") return "share group";
  return "citizen";
}

function kindMark(type) {
  if (Mentions.kindMark) return Mentions.kindMark(type);
  return "";
}

function avatarImg(url, label, type) {
  if (Mentions.avatarImg) return Mentions.avatarImg(url, label, type === "organization" ? "organization" : type);
  if (type === "group") return "";
  const src = url || (type === "organization"
    ? "https://cdn.robertsspaceindustries.com/static/images/organization/defaults/logo/club.jpg"
    : "https://cdn.robertsspaceindustries.com/static/images/account/avatar_default_big.jpg");
  return `<img class="intel-avatar" src="${escapeHtml(src)}" alt="">`;
}

function destCount(row, key, boolKey) {
  const type = row.entity_type || row.type || "citizen";
  if (type === "citizen") return flag(row[boolKey]);
  const n = Number(row[key] || 0);
  return String(n);
}

function destRowHtml(row) {
  const type = row.entity_type || row.type || "citizen";
  const handle = row.handle || row.id || "";
  const label = row.label || handle;
  const av = type === "group" ? "" : avatarImg(row.avatar_url, label, type);
  return `<tr data-dest="${escapeHtml(handle)}" data-type="${escapeHtml(type)}">
      <td class="stream-dest-cell">${kindMark(type)}${av}<span>${escapeHtml(label)}</span></td>
      <td>${escapeHtml(kindLabel(type))}</td>
      <td>${escapeHtml(destCount(row, "overlay_active_count", "overlay_active"))}</td>
      <td>${escapeHtml(destCount(row, "same_shard_count", "same_shard"))}</td>
      <td><button type="button" class="icon-btn danger dest-remove" data-remove="${escapeHtml(handle)}" data-type="${escapeHtml(type)}" title="Remove">×</button></td>
    </tr>`;
}

function shardCell(row) {
  if (row.force_enable && !row.same_shard) return "other shard";
  return flag(row.same_shard);
}

function sourceIsActive(row) {
  if (!row) return false;
  if (row.forwarding === false) return false;
  return Boolean(row.overlay_active);
}

function visibleSources(sources, onlyActive) {
  const list = Array.isArray(sources) ? sources : [];
  if (!onlyActive) return list;
  return list.filter(sourceIsActive);
}

function sourceRowHtml(row) {
  const handle = row.handle || "";
  const locked = Boolean(row.receive_locked);
  const checked = row.you_subscribed ? "checked" : "";
  const disabled = locked && !row.you_subscribed ? "disabled" : "";
  const force = row.force_enable ? ' <span class="stream-force-chip">force receive</span>' : "";
  const inactive = sourceIsActive(row) ? "" : " <span class=\"stream-inactive-chip\">Inactive</span>";
  const events = row.event_count != null ? row.event_count : 0;
  return `<tr data-source="${escapeHtml(handle)}" data-locked="${locked ? "1" : "0"}">
      <td>${escapeHtml(handle)}${force}${inactive}</td>
      <td>${flag(row.overlay_active)}</td>
      <td>${escapeHtml(shardCell(row))}</td>
      <td>${escapeHtml(String(events))}</td>
      <td><label class="toggle"><input type="checkbox" data-sub="${escapeHtml(handle)}" ${checked} ${disabled}> On</label></td>
    </tr>`;
}

function optionMarkup(item) {
  const type = item.type || "citizen";
  const av = type === "group" ? "" : avatarImg(item.avatar_url, item.label, type);
  return `<button type="button" class="intel-ac-option" data-id="${escapeHtml(item.id)}" data-type="${escapeHtml(type)}">${kindMark(type)}${av}<span class="intel-ac-label">${escapeHtml(item.label || item.id)}</span></button>`;
}

function hideCtx() {
  const menu = $("ctx-menu");
  if (menu) {
    menu.hidden = true;
    menu.innerHTML = "";
  }
  state.ctxHandle = "";
}

function showCtx(event, handle, locked) {
  const menu = $("ctx-menu");
  if (!menu || !handle) return;
  state.ctxHandle = handle;
  menu.innerHTML = locked
    ? `<button type="button" data-force="${escapeHtml(handle)}">Force enable</button>`
    : `<button type="button" data-force="${escapeHtml(handle)}">Force enable (keep across shards)</button>`;
  menu.hidden = false;
  menu.style.left = `${event.clientX}px`;
  menu.style.top = `${event.clientY}px`;
}

async function persist(patch) {
  if (native && native.setSettings) state.settings = await native.setSettings(patch);
  else Object.assign(state.settings, patch);
  return state.settings;
}

function paintPresence(data) {
  const me = (data && data.me) || {};
  $("stream-me").textContent = me.handle
    ? `${me.handle} · shard ${me.shard_id || "unknown"}`
    : "Sign in to share Game.log / reader events";
  const onlyActive = state.settings.streamsShowOnlyActive !== false;
  const sources = visibleSources((data && data.sources) || [], onlyActive);
  $("sources-body").innerHTML = sources.length
    ? sources.map(sourceRowHtml).join("")
    : `<tr><td colspan="5">No senders have allowed you yet. New destinations appear here as soon as they add you.</td></tr>`;
  const dest = (data && data.destinations) || [];
  $("dest-body").innerHTML = dest.length
    ? dest.map(destRowHtml).join("")
    : `<tr><td colspan="5">Search a citizen, org, or group to allow them to subscribe.</td></tr>`;
}

async function refresh() {
  if (window.SentryApi && SentryApi.applySettings) SentryApi.applySettings(state.settings);
  if (!state.settings.signedIn) {
    paintPresence({ me: {}, sources: [], destinations: [] });
    return;
  }
  paintPresence(await SentryApi.intelStreamPresence());
}

async function pickDestination(item) {
  if (!item || !item.id) return;
  await SentryApi.intelStreamAllow(item.id, true, { entity_type: item.type || "citizen" });
  $("allow-handle").value = "";
  $("allow-results").hidden = true;
  $("allow-results").innerHTML = "";
  await refresh();
}

async function suggestDest(q) {
  // Overlay merges eligible Share Groups client-side into the destination typeahead.
  let rows = [];
  if (SentryApi.intelSuggest) rows = await SentryApi.intelSuggest(q);
  else if (Mentions.suggest) rows = await Mentions.suggest(q);
  // This typeahead picks SHARE destinations, so filter to shareable groups
  // (shareOnly) - including through the Mentions.suggest() fallback, which
  // returns unfiltered server rows. The final filtered result is what the
  // share picker shows; emptyReason survives an all-filtered result.
  if (window.SentryDissemination && SentryDissemination.mergeShareSuggest && window.SentryApi) {
    const api = SentryDissemination.apiFromSentry ? SentryDissemination.apiFromSentry() : null;
    const reason = rows && rows.emptyReason;
    if (api) rows = await SentryDissemination.mergeShareSuggest(api, q, rows, { shareOnly: true });
    if (reason && Array.isArray(rows) && !rows.length) rows.emptyReason = reason;
  }
  return rows;
}

// 0.1.117: show the Game.log watchdog warning next to "you" in the Share window.
let gameLogWarning = "";
function paintGameLogWarning() {
  const el = $("stream-me");
  if (!el) return;
  let warn = document.getElementById("stream-gamelog-warning");
  if (!warn) {
    warn = document.createElement("span");
    warn.id = "stream-gamelog-warning";
    warn.className = "overlay-gamelog-warning";
    el.insertAdjacentElement("afterend", warn);
  }
  warn.textContent = gameLogWarning ? ` ⚠ ${gameLogWarning}` : "";
  warn.hidden = !gameLogWarning;
}
if (native && typeof native.onGameLogStatus === "function") {
  native.onGameLogStatus((p) => {
    if (!p || !p.watchdog) return;
    gameLogWarning = String(p.warning || "");
    paintGameLogWarning();
  });
}

async function boot() {
  if (native && native.getSettings) state.settings = await native.getSettings();
  $("stream-enabled").checked = Boolean(state.settings.intelStreamEnabled);
  if ($("stream-only-active")) $("stream-only-active").checked = state.settings.streamsShowOnlyActive !== false;
  await refresh();
}

if (typeof document !== "undefined" && $("btn-close")) {
  $("btn-close").addEventListener("click", () => {
    if (native && native.closeIntelStreams) native.closeIntelStreams();
    else window.close();
  });
  $("stream-enabled").addEventListener("change", async (event) => {
    await persist({ intelStreamEnabled: event.target.checked });
  });
  if ($("stream-only-active")) {
    $("stream-only-active").addEventListener("change", async (event) => {
      await persist({ streamsShowOnlyActive: event.target.checked });
      await refresh();
    });
  }
  if (window.SentryTypeahead && SentryTypeahead.bind) {
    SentryTypeahead.bind($("allow-handle"), $("allow-results"), pickDestination, suggestDest, {
      optionMarkup,
      debounceMs: 150,
    });
  }
  $("allow-form").addEventListener("submit", (event) => {
    event.preventDefault();
  });
  document.addEventListener("change", async (event) => {
    const sub = event.target && event.target.getAttribute && event.target.getAttribute("data-sub");
    if (!sub) return;
    if (event.target.disabled) {
      event.target.checked = false;
      return;
    }
    await SentryApi.intelStreamSubscribe(sub, event.target.checked);
    await refresh();
  });
  document.addEventListener("click", async (event) => {
    const forceBtn = event.target && event.target.closest && event.target.closest("[data-force]");
    if (forceBtn) {
      const handle = forceBtn.getAttribute("data-force");
      hideCtx();
      await SentryApi.intelStreamSubscribe(handle, true, { force_enable: true });
      await refresh();
      return;
    }
    if (!(event.target && event.target.closest && event.target.closest("#ctx-menu"))) hideCtx();
    const btn = event.target && event.target.closest && event.target.closest("[data-remove]");
    if (!btn) return;
    const handle = btn.getAttribute("data-remove");
    const type = btn.getAttribute("data-type") || "citizen";
    await SentryApi.intelStreamAllow(handle, false, { entity_type: type, remove: true });
    await refresh();
  });
  document.addEventListener("contextmenu", (event) => {
    const row = event.target && event.target.closest && event.target.closest("tr[data-source]");
    if (!row) {
      hideCtx();
      return;
    }
    event.preventDefault();
    showCtx(event, row.getAttribute("data-source"), row.getAttribute("data-locked") === "1");
  });
  boot();
  if (native && native.getSettings) {
    native.getSettings().then((settings) => {
      if (window.SentryPreviewHud) window.SentryPreviewHud.apply(settings);
    });
    if (native.onSettings) native.onSettings((next) => {
      if (next && typeof next === "object") state.settings = next;
      if (window.SentryApi && SentryApi.applySettings) SentryApi.applySettings(next);
      if (window.SentryPreviewHud) window.SentryPreviewHud.apply(next);
    });
  }
  setInterval(refresh, 2000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
}

if (typeof module !== "undefined") {
  module.exports = { destRowHtml, sourceRowHtml, kindLabel, optionMarkup, destCount, shardCell, sourceIsActive, visibleSources };
}
