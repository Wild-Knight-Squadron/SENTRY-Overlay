// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Strip Game.log / reader events into the Overlay → API intel-stream schema.
 * Electron-free so node can unit-test it.
 *
 * Overlay KINDS include inventory/session/loot/equipment/vehicles (plus location).
 * Live SENTRY-API schema (2026-08-28) still allows:
 * actor, collision, death, disconnect, dock, entity-touch, env, hud, local,
 * location, party, pilot, player, reader, shard, ship, stow
 * API must add: inventory, session, loot, equipment, vehicles.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./contact-origin"));
  else root.IntelStream = factory(root.ContactOrigin);
})(typeof globalThis !== "undefined" ? globalThis : this, function (ContactOrigin) {
  const SCHEMA = "sentry.overlay.intel-event.v1";
  const KINDS = {
    player: true,
    local: true,
    actor: true,
    party: true,
    ship: true,
    stow: true,
    pilot: true,
    death: true,
    collision: true,
    hud: true,
    shard: true,
    dock: true,
    "entity-touch": true,
    disconnect: true,
    env: true,
    location: true,
    reader: true,
    inventory: true,
    session: true,
    loot: true,
    equipment: true,
    vehicles: true,
    associate: true,
    unmap: true,
    "party-ship": true,
    hostile: true,
    // 0.1.98 / parsepack 2026.10.10-1. Missions ("mission") and
    // friend activity ("social") are deliberately absent: they stay on the PC.
    "ship-nearby": true,
    kill: true,
    "vehicle-destruction": true,
    // maintainer approved 2026-10-18: who joined/left your shared mission (game id or name).
    "mission-member": true,
  };

  const API_ALLOWED_KINDS = {
    actor: true,
    collision: true,
    death: true,
    disconnect: true,
    dock: true,
    "entity-touch": true,
    env: true,
    hud: true,
    local: true,
    location: true,
    party: true,
    pilot: true,
    player: true,
    reader: true,
    shard: true,
    ship: true,
    stow: true,
    associate: true,
    unmap: true,
    "party-ship": true,
    hostile: true,
    "ship-nearby": true,
    kill: true,
    "vehicle-destruction": true,
    "mission-member": true,
  };

  // Local-only kinds: never normalized for upload, whatever the settings.
  const LOCAL_ONLY_KINDS = { mission: true, social: true };

  // 0.1.98 extra keys (SENTRY-API allowlists the same names).
  const NEW_EXTRA = [
    ["nameTag", "name_tag", 10],
    ["nameKind", "name_kind", 24],
    ["destination", "destination", 120],
    ["atcEntityId", "atc_entity_id", 20],
    ["victim", "victim", 64],
    ["victimGEID", "victim_geid", 20],
    ["killer", "killer", 64],
    ["killerGEID", "killer_geid", 20],
    ["weapon", "weapon", 80],
    ["weaponClass", "weapon_class", 80],
    ["damageType", "damage_type", 48],
    ["vehicle", "vehicle", 80],
    ["vehicleId", "vehicle_id", 20],
    ["driver", "driver", 64],
    ["driverGEID", "driver_geid", 20],
    ["causer", "causer", 64],
    ["causerGEID", "causer_geid", 20],
    ["cause", "cause", 48],
    ["fromLevel", "from_level", 2],
    ["toLevel", "to_level", 2],
  ];

  function clip(value, n) {
    return String(value == null ? "" : value).trim().slice(0, n);
  }

  function observedAt(ev) {
    const ts = Number(ev && ev.ts);
    if (Number.isFinite(ts) && ts > 0) return new Date(ts).toISOString();
    if (ev && ev.observed_at) return String(ev.observed_at);
    return new Date().toISOString();
  }

  function extraFrom(raw) {
    const extra = {};
    const action = clip(raw.action, 32);
    const target = clip(raw.targetHandle || raw.target_handle, 64);
    const requestType = clip(raw.requestType || raw.request_type, 48);
    const locationId = clip(raw.locationId || raw.location_id, 80);
    const port = clip(raw.port, 64);
    const itemName = clip(raw.itemName || raw.item_name, 80);
    const container = clip(raw.containerClass || raw.container_class, 80);
    const delayed = raw.delayed ? true : false;
    if (action) extra.action = action;
    if (target) extra.target_handle = target;
    if (requestType) extra.request_type = requestType;
    if (locationId) extra.location_id = locationId;
    if (port) extra.port = port;
    if (itemName) extra.item_name = itemName;
    if (container) extra.container_class = container;
    if (delayed) extra.delayed = true;
    if (raw.all) extra.all = true;
    const color = clip(raw.color || raw.pair_color || (raw.extra && raw.extra.color), 16);
    if (color) extra.color = color;
    const display = clip(raw.display_name || raw.displayName, 64);
    const avatar = clip(raw.avatar_url || raw.avatarUrl, 240);
    const org = clip(raw.main_org || raw.organization_sid, 32);
    if (display) extra.display_name = display;
    if (avatar) extra.avatar_url = avatar;
    if (org) extra.main_org = org;
    for (const [camel, snake, n] of NEW_EXTRA) {
      const v = clip(raw[camel] != null ? raw[camel] : raw[snake], n);
      if (v) extra[snake] = v;
    }
    if (Array.isArray(raw.entityIds) && raw.entityIds.length) {
      extra.entity_ids = raw.entityIds.map((id) => clip(id, 80)).filter(Boolean).slice(0, 8);
    }
    return Object.keys(extra).length ? extra : undefined;
  }

  function normalizeOne(ev, opts) {
    const raw = ev || {};
    const kind = clip(raw.event_kind || raw.type || raw.kind, 32).toLowerCase();
    if (!KINDS[kind] || LOCAL_ONLY_KINDS[kind]) return null;
    const shard = clip(raw.shard_id || raw.shardId || (opts && opts.shardId), 96);
    if (!shard) return null;
    const source = clip(raw.source || (opts && opts.source) || "gamelog", 16).toLowerCase();
    if (source !== "gamelog" && source !== "reader") return null;
    // 0.1.119 no re-sharing: never upload anything received from another user.
    if (/^intel-stream/i.test(String(raw.via || "")) || raw.senderHandle || raw.shared === true) return null;
    // Party membership diffs are Events-only; Game.log party rows still upload.
    if (String(raw.via || "").toLowerCase() === "party-diff") return null;
    // 0.1.98: never upload a field name / id / engine token as a player handle.
    const okHandle = (h) => (opts && typeof opts.validHandle === "function" && h ? opts.validHandle(h, raw) : true);
    const associated = (Array.isArray(raw.associated_handles) ? raw.associated_handles : []).filter(okHandle);
    const ships = Array.isArray(raw.associated_ships) ? raw.associated_ships : [];
    const eventId = clip(raw.event_id || raw.eventId, 40);
    const row = {
      schema: SCHEMA,
      source,
      event_kind: kind,
      observed_at: observedAt(raw),
      shard_id: shard,
      handle: okHandle(clip(raw.handle, 64)) ? clip(raw.handle, 64) : "",
      player_geid: clip(raw.player_geid || raw.playerGEID, 80),
      ship_class: clip(raw.ship_class || raw.shipClass || raw.className, 80),
      ship_id: clip(raw.ship_id || raw.shipId || (kind === "ship" || kind === "stow" || kind === "pilot" || kind === "death" || kind === "collision" || kind === "associate" || kind === "unmap" || kind === "party-ship" || kind === "hostile" ? raw.entityId : ""), 80),
      location: clip(raw.location || raw.zone || raw.text, 240),
      zone: clip(raw.zone, 240),
      via: clip(raw.via, 32),
      node_id: clip(raw.node_id || raw.nodeId, 80),
      status: clip(raw.status, 48),
      associated_handles: associated.map((h) => clip(h, 64)).filter(Boolean).slice(0, 8),
      associated_ships: ships.map((s) => clip(s, 80)).filter(Boolean).slice(0, 8),
      ocr_text: clip(raw.ocr_text || raw.ocrText, 240),
    };
    if (eventId) row.event_id = eventId;
    // 0.1.118: where the sender saw it (allowlisted categories, max 4).
    if (ContactOrigin) {
      const origins = Array.isArray(raw.origins) && raw.origins.length
        ? ContactOrigin.clean(raw.origins)
        : [ContactOrigin.originOf({ ...raw, source })];
      if (origins.length) row.origins = origins;
    }
    const extra = extraFrom(raw);
    if (kind === "inventory" && raw.entityId && !row.ship_id) {
      if (!extra) {
        /* keep container id in extra */
      }
    }
    if (extra) {
      if (kind === "inventory" && raw.entityId) extra.entity_id = clip(raw.entityId, 80);
      row.extra = extra;
    } else if (kind === "inventory" && raw.entityId) {
      row.extra = { entity_id: clip(raw.entityId, 80) };
    }
    return row;
  }

  function normalizeBatch(events, opts) {
    const out = [];
    for (const ev of events || []) {
      const row = normalizeOne(ev, opts);
      if (row) out.push(row);
    }
    return out;
  }

  function toContactEvents(streamEvents) {
    const out = [];
    for (const wrap of streamEvents || []) {
      const ev = wrap.event || wrap;
      if (!ev || !ev.event_kind) continue;
      const sender = wrap.sender_handle || ev.sender_handle || "";
      const extra = ev.extra && typeof ev.extra === "object" ? ev.extra : {};
      const shipId = ev.ship_id || extra.entity_id || "";
      out.push({
        type: ev.event_kind,
        handle: ev.handle,
        // 0.1.118: [] = untagged (older sender).
        origins: ContactOrigin ? ContactOrigin.clean(ev.origins) : [],
        ts: Date.parse(ev.observed_at) || Date.now(),
        shardId: ev.shard_id,
        shipClass: ev.ship_class,
        className: ev.ship_class,
        shipId,
        entityId: shipId || ev.entity_id || extra.entity_id || "",
        via: ev.via || "intel-stream",
        playerGEID: ev.player_geid,
        nodeId: ev.node_id,
        zone: ev.zone || ev.location,
        location: ev.location || extra.location_id || "",
        action: extra.action || "",
        all: Boolean(extra.all),
        color: extra.color || "",
        targetHandle: extra.target_handle || "",
        requestType: extra.request_type || "",
        locationId: extra.location_id || "",
        port: extra.port || "",
        itemName: extra.item_name || "",
        fpsWeapon: extra.port && /weapon_attach_hand_/i.test(extra.port) ? (ev.ship_class || extra.item_name) : "",
        associatedHandles: Array.isArray(ev.associated_handles) ? ev.associated_handles : [],
        associatedShips: Array.isArray(ev.associated_ships) ? ev.associated_ships : [],
        display_name: extra.display_name || "",
        avatar_url: extra.avatar_url || "",
        main_org: extra.main_org || "",
        displayName: extra.display_name || "",
        nameTag: extra.name_tag || "",
        destination: extra.destination || "",
        atcEntityId: extra.atc_entity_id || "",
        victim: extra.victim || "",
        killer: extra.killer || "",
        weapon: extra.weapon || "",
        damageType: extra.damage_type || "",
        vehicle: extra.vehicle || "",
        driver: extra.driver || "",
        causer: extra.causer || "",
        cause: extra.cause || "",
        source: "intel-stream",
        senderHandle: sender,
        senderOrg: wrap.sender_org || extra.sender_org || extra.org_sid || "",
        shareGroup: wrap.share_group || extra.share_group || extra.group_name || "",
      });
      // 0.1.117: the sender's own-player ("local") and HUD
      // contact lines describe players on THEIR screen. On the receiver they must
      // add those players, never become the receiver's own character or HUD state.
      const last = out[out.length - 1];
      if (sender && last) {
        if (last.type === "local") { last.type = "player"; last.via = "intel-stream-local"; }
        else if (last.type === "hud" && last.handle) { last.type = "player"; last.via = "intel-stream-hud"; }
        else if (last.type === "ship-nearby") { last.type = "ship"; last.via = last.via || "atc"; }
      }
    }
    return out;
  }

  // Cursor for the next /events request. The server can answer events: [] with
  // a higher since_id (every row in the page was for another shard), so the
  // cursor must advance even when no events came back. Returns null when the
  // response is not usable (no data, or events is not an array): keep the old one.
  function nextSinceId(data, current) {
    if (!data || !Array.isArray(data.events)) return null;
    return Number(data.since_id) || current;
  }

  return {
    SCHEMA,
    KINDS,
    nextSinceId,
    API_ALLOWED_KINDS,
    LOCAL_ONLY_KINDS,
    normalizeOne,
    normalizeBatch,
    toContactEvents,
  };
});
