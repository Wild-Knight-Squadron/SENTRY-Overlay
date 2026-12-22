// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const fs = require("fs");
const path = require("path");
const ContactModel = require("../renderer/contact-model");
const ContactOrigin = require("../renderer/contact-origin");
const LogParse = require("../renderer/log-parse");
const { colorFor, isPlausibleHandle, isOwnerRemovedPlayerName, isAcceptablePlayerName, isOccupantVia } = LogParse;
const ScNames = require("../renderer/sc-names");
const LocationNames = require("../renderer/location-names");
const { redactSecrets } = require("./verbose-tail");
const { createAreaIntel } = require("./area-intel");
const { trimMap, trimMapByAge } = require("./bounded-map");

const ASSOC_SHIP_ID_RE = /^\d{1,20}$/;
const SHARED_LINKS_PER_SENDER = 200;
const SHARED_LINK_TTL_MS = 24 * 60 * 60 * 1000;
const SHARED_ASSOC_INGEST_CAP = 200;
const PLAYERS_MAX = 4000;
const SHIPS_MAX = 2500;
const HIT_LEDGER_MAX = 800;
const ASOP_MAX = 400;
const STREAM_COUNTS_MAX = 400;
const ACTOR_MAX = 4000;
const OWNER_LOCAL = "local";
const SHARED_OWNER_PREFIX = "shared:";
const RESERVED_LOCAL_HANDLE = "local";

function isValidAssocShipId(id) {
  return ASSOC_SHIP_ID_RE.test(String(id || "").trim());
}

function isReservedHandle(handle) {
  return String(handle || "").trim().toLowerCase() === RESERVED_LOCAL_HANDLE;
}

function isSharedAssocEv(ev) {
  if (!ev || typeof ev !== "object") return false;
  const src = String(ev.source || "").toLowerCase();
  return src === "intel-stream" || Boolean(ev.senderHandle);
}

function isIntelStreamOrigin(ev) {
  return Boolean(ev && String(ev.source || "").toLowerCase() === "intel-stream");
}

function classSourceIsLocal(source) {
  return String(source || "") === "local";
}

function isSharedOwner(owner) {
  return String(owner || "").toLowerCase().startsWith(SHARED_OWNER_PREFIX);
}

function sharedOwnerKey(senderHandle) {
  const raw = String(senderHandle || "").trim();
  if (!isPlausibleHandle(raw)) return "";
  return `${SHARED_OWNER_PREFIX}${raw.toLowerCase()}`;
}

function migrateAssocOwner(rawOwner) {
  if (rawOwner == null || !String(rawOwner).trim()) return OWNER_LOCAL;
  const lower = String(rawOwner).trim().toLowerCase();
  if (lower === OWNER_LOCAL) return OWNER_LOCAL;
  if (lower.startsWith(SHARED_OWNER_PREFIX)) {
    const sender = lower.slice(SHARED_OWNER_PREFIX.length);
    return sender ? `${SHARED_OWNER_PREFIX}${sender}` : OWNER_LOCAL;
  }
  return `${SHARED_OWNER_PREFIX}${lower}`;
}

function senderFromOwner(owner, rawOwner, rawSender) {
  if (rawSender && String(rawSender).trim()) return String(rawSender).trim();
  const raw = String(rawOwner || "").trim();
  const lower = raw.toLowerCase();
  if (raw && !lower.startsWith(SHARED_OWNER_PREFIX) && lower !== OWNER_LOCAL) return raw;
  const key = String(owner || "");
  if (key.toLowerCase().startsWith(SHARED_OWNER_PREFIX)) return key.slice(SHARED_OWNER_PREFIX.length);
  return "";
}

function sanitizeAssocExtra(extra) {
  if (!extra || typeof extra !== "object") return {};
  const out = { ...extra };
  delete out.fromDisk;
  delete out.owner;
  return out;
}

function originIsSharedAssoc(ev, extra, disk) {
  if (disk && disk.fromDisk) return isSharedOwner(disk.owner);
  return isSharedAssocEv(extra) || isSharedAssocEv(ev);
}

function assocOwnerFrom(ev, extra, disk) {
  if (disk && disk.fromDisk && disk.owner != null) return String(disk.owner);
  const src = extra && typeof extra === "object" ? extra : ev;
  if (isSharedAssocEv(src) || isSharedAssocEv(ev)) {
    return sharedOwnerKey((src && src.senderHandle) || (ev && ev.senderHandle));
  }
  return OWNER_LOCAL;
}

// own location per row with time, friendly names,
// never wiped by an empty value, and marked stale on quantum travel.
// locationSrc says where the in-game place came from:
// "log" (this PC's Game.log) or "shared" (another player's shared sighting).
function locationSource(extra, ev) {
  if (extra && extra.senderHandle) return "shared";
  if (ev && ev.source === "intel-stream" && ev.senderHandle) return "shared";
  return "log";
}

function stampLocation(prev, next, extra, at, stale, ev) {
  if (!extra) return;
  if (Object.prototype.hasOwnProperty.call(extra, "location")) {
    const raw = String(extra.location == null ? "" : extra.location).trim();
    const usable = Boolean(raw) && LocationNames.isUsablePlace(raw);
    if (!usable || stale) {
      next.location = prev.location || (stale && usable ? LocationNames.friendly(raw) : "");
    } else {
      next.location = LocationNames.friendly(raw);
      next.locationRaw = raw;
      next.locationAt = Number(at) || Date.now();
      next.locationStale = false;
      next.locationNote = "";
      next.locationSrc = locationSource(extra, ev);
    }
  }
  if (Object.prototype.hasOwnProperty.call(extra, "quantumTo")) {
    delete next.quantumTo;
    if (!stale) {
      const dest = LocationNames.isUsablePlace(extra.quantumTo || "")
        ? LocationNames.friendly(extra.quantumTo || "")
        : "";
      next.locationStale = true;
      next.locationNote = dest ? `In quantum to ${dest}` : "In quantum";
      next.locationAt = next.locationAt || Number(at) || Date.now();
      if (!next.locationSrc) next.locationSrc = locationSource(extra, ev);
    }
  }
}

// "Aboard Drake Cutlass Black" when a zone is a ship entity, else the place.
function zonePlace(zone) {
  const z = String(zone || "").trim();
  if (!z) return "";
  const ship = z.match(/^([A-Z]{3,5}_[A-Za-z0-9_]+?)_(\d{6,})$/);
  if (ship) return `Aboard ${ScNames.friendly(ship[1])}`;
  return z;
}

// persistDebounceMs: 0 (default, tests) writes contacts.json on every change.
// The app passes a few seconds so a burst of changes (Game.log history replay)
// becomes one write per interval instead of one full rewrite per batch.
function createContactBook({ userData, persistDebounceMs = 0, canPersist = null }) {
  const filePath = path.join(userData, "contacts.json");
  // OPT-138-23: canPersist() lets the app stop book writes during a factory
  // reset (returns false once the wipe is planned to run).
  const persistAllowed = typeof canPersist === "function" ? canPersist : () => true;
  const players = new Map();
  const ships = new Map();
  const actorToHandle = new Map();
  // Session only. Store both directions independently of the saved link
  // graph. Never refresh control evidence on an ordinary hull sighting.
  const control = new Map();
  function recordControl(handle, ship, action, at) {
    if (!handle || !ship || !["enter", "leave"].includes(action) || !Number.isFinite(at)) return;
    const shipId = String(ship);
    const player = "p:" + handle.toLowerCase();
    const hull = "s:" + shipId;
    const latest = (id) => (control.get(id) || [])[0];
    const append = (id, event) => {
      const old = control.get(id) || [];
      control.delete(id);
      control.set(id, [event, ...old.slice(0, 7)]);
      if (control.size > 2048) control.delete(control.keys().next().value);
    };
    if (latest(player)?.at > at || latest(hull)?.at > at) return;
    const prior = latest(player);
    const other = latest(hull);
    const samePlayer = other && other.handle.toLowerCase() === handle.toLowerCase();
    if (prior?.at === at && prior.shipId === shipId && prior.action === action) return;
    const event = { handle, shipId, action, at };
    if (action === "leave") {
      // A delayed release of the old seat cannot clear a newer pair.
      if (!prior || prior.shipId === shipId) append(player, event);
      if (!other || samePlayer) append(hull, event);
      return;
    }
    if (prior?.action === "enter" && prior.shipId !== shipId) {
      append("s:" + prior.shipId, { ...prior, action: "leave", at, inferred: true });
    }
    if (other?.action === "enter" && !samePlayer) {
      append("p:" + other.handle.toLowerCase(), { ...other, action: "leave", at, inferred: true });
    }
    append(player, event);
    append(hull, event);
  }
  const partyEntities = new Set();
  // 0.1.98 party lifecycle: current party only. Reset on leave, switch, disband.
  const partyRoster = new Set(); // GEIDs of the other members' party markers
  const asopLocations = new Map(); // vehicle id -> hangar / landing area it was retrieved to
  const SELF_LOCATION_VIAS = new Set(["comms-atc", "qt-route-plan"]); // places that are where you are
  const QT_START_VIAS = new Set(["qt-route", "qt-route-plan"]); // quantum travel start
  // 0.1.112: geids seen in Game.log without a name. Silent: never listed or shown;
  // a player appears only once the shard geid map (or Game.log) gives the RSI handle.
  const geidSeen = new Map(); // geid -> last seen ts
  const GEID_SEEN_MAX = 20000;
  let partyActive = false;
  let partyEpochAt = 0;
  let partyLeaderHandle = "";
  const PARTY_SETTLE_MS = 30000;
  // Party state (partyActive / partyRoster) lives in memory only, but row.party is
  // saved in contacts.json. A flag read back from disk, or kept by "others" in
  // syncSelfParty, is only trusted while its row was seen this recently.
  const PARTY_FRESH_MS = 30 * 60 * 1000;
  const ignored = new Set();
  const dismissed = new Set();
  const pinned = new Set();
  const hitLedger = new Map();
  const handleToShips = new Map();
  const shipPlayers = new Map();
  const assocMeta = new Map(); // `${handleKey}\0${entityId}` -> { handle, entityId, owner, at }
  let lastAppliedAssoc = [];
  const partyShips = new Set();
  const hostileShips = new Set();
  const hostileHandles = new Set();
  const pairColors = new Map();
  let envSession = "";
  let localHandle = "";
  let observer = emptyObserver();
  const area = createAreaIntel(); // 0.1.98: local-only, never persisted
  let hideStowedShips = false;
  const streamCounts = new Map();

  // 0.1.113: Game.log names the shard only after login, so rows seen earlier in
  // the same session (your own login line, early actors) get it retroactively.
  // "local_shard" seeding values are never a shard.
  let shardSessionAt = 0;
  function realShard(v) {
    const s = String(v || "").trim().replace(/\.$/, "");
    if (!s || /^local(_shard)?$/i.test(s) || /^local[_-]/i.test(s)) return "";
    return s;
  }
  function adoptShard(shard) {
    if (!shard) return;
    for (const map of [players, ships]) {
      for (const row of map.values()) {
        if (!row || row.shardId) continue;
        // rows known only from archived logs keep their own (old) shard.
        if (row.archiveOnly) continue;
        if ((Number(row.lastSeenAt) || 0) < shardSessionAt) continue;
        row.shardId = shard;
      }
    }
  }

  // history (Game.log before launch) and archive (logbackups) events are
  // past context. They never change the current shard, location, party or session;
  // only the live Game.log does. They still create/refresh rows with their own
  // timestamps and with the shard that was current in THAT log at that time.
  function isHistorical(ev) {
    return Boolean(ev && (ev.history === true || ev.archive === true));
  }
  const histShard = { history: "", archive: "" };
  // Latest shard proven in the current Game.log before launch (same session).
  // Applied once by seedShardFromLiveHistory() if live lines never named one.
  let liveHistoryShard = null;
  function historyLane(ev) {
    return ev && ev.archive === true ? "archive" : "history";
  }
  function noteHistoricalShard(ev, ts) {
    const lane = historyLane(ev);
    const sessionEnd = (ev.type === "shard" && (ev.clear || ev.via === "session-start"))
      || (ev.type === "disconnect" && ev.handle && localHandle
        && String(ev.handle).toLowerCase() === String(localHandle).toLowerCase());
    if (sessionEnd) {
      histShard[lane] = "";
      if (lane === "history") liveHistoryShard = null;
      return;
    }
    if (ev.type !== "shard") return;
    const sh = realShard(ev.shardId || ev.shard_id);
    if (!sh) return;
    histShard[lane] = sh;
    if (lane === "history" && (!liveHistoryShard || (Number(ts) || 0) >= liveHistoryShard.ts)) {
      liveHistoryShard = { shard: sh, via: ev.via || "history", ts: Number(ts) || 0 };
    }
  }
  function withHistoryShard(extra, ev) {
    if (!isHistorical(ev)) return extra;
    const sh = realShard(ev.shardId || ev.shard_id) || histShard[historyLane(ev)];
    const out = { ...(extra || {}) };
    delete out.party;
    if (sh && !out.shardId) out.shardId = sh;
    return out;
  }
  function seedShardFromLiveHistory() {
    if (observer.shardId || !liveHistoryShard || !liveHistoryShard.shard) return false;
    adoptShard(liveHistoryShard.shard);
    observer.shardId = liveHistoryShard.shard;
    observer.shardEvidence = { shard: liveHistoryShard.shard, via: liveHistoryShard.via, ts: liveHistoryShard.ts, fromHistory: true };
    observer.ts = liveHistoryShard.ts;
    persist();
    return true;
  }

  function emptyObserver() {
    return {
      armistice: null,
      monitored: null,
      monitoredSeenLeave: false,
      jurisdiction: "",
      shardId: "",
      // 0.1.115: the Game.log line that proved the shard (Join PU / Update Shard Id).
      shardEvidence: null,
      session: "",
      ts: 0,
    };
  }

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const list = Array.isArray(raw && raw.contacts) ? raw.contacts : [];
      players.clear();
      ships.clear();
      actorToHandle.clear();
      partyEntities.clear();
      for (const row of list) {
        if (row && row.kind === "ship" && row.entityId) {
          ships.set(String(row.entityId), row);
        } else if (row && row.handle) {
          if (!isPlausibleHandle(row.handle)) continue;
          players.set(String(row.handle).toLowerCase(), row);
          if (row.entityId) actorToHandle.set(String(row.entityId), row.handle);
          if (row.party && row.entityId) partyEntities.add(String(row.entityId));
        }
      }
      expireStaleParty(Date.now());
      envSession = String(raw.envSession || "");
      localHandle = isReservedHandle(raw.localHandle) ? "" : String(raw.localHandle || "");
      observer = { ...emptyObserver(), ...(raw.observer || {}) };
      dismissed.clear();
      ignored.clear();
      for (const key of Array.isArray(raw.dismissed) ? raw.dismissed : []) {
        const k = String(key || "").trim();
        if (!k) continue;
        dismissed.add(k);
        ignored.add(k);
      }
      handleToShips.clear();
      shipPlayers.clear();
      assocMeta.clear();
      partyShips.clear();
      hostileShips.clear();
      hostileHandles.clear();
      pairColors.clear();
      const now = Date.now();
      for (const row of Array.isArray(raw.associations) ? raw.associations : []) {
        if (!row || !isValidAssocShipId(row.entityId)) continue;
        // Unstamped = local. A bare sender stamp becomes shared:<sender>.
        const owner = migrateAssocOwner(row.owner);
        const at = Number(row.at) || 0;
        if (isSharedOwner(owner) && at && now - at > SHARED_LINK_TTL_MS) continue;
        const extra = { channelLink: row.channelLink === true };
        if (isSharedOwner(owner)) {
          extra.senderHandle = senderFromOwner(owner, row.owner, row.sender);
          extra.source = "intel-stream";
        }
        rememberAssoc(row.handle, row.entityId, true, extra, { fromDisk: true, owner, at });
        if (row.color) setPairColor(row.entityId, row.color, true);
      }
      stripSharedAttributionForLocalLinks();
      for (const row of Array.isArray(raw.associationColors) ? raw.associationColors : []) {
        if (row && row.entityId && row.color) setPairColor(row.entityId, row.color, true);
      }
      for (const id of Array.isArray(raw.partyShips) ? raw.partyShips : []) {
        const shipId = String(id || "").trim();
        if (shipId) partyShips.add(shipId);
      }
      for (const id of Array.isArray(raw.hostileShips) ? raw.hostileShips : []) {
        const shipId = String(id || "").trim();
        if (shipId) hostileShips.add(shipId);
      }
      for (const name of Array.isArray(raw.hostilePlayers) ? raw.hostilePlayers : []) {
        const key = occupantKey(name);
        if (key) hostileHandles.add(key);
      }
      sanitizeLoadedOccupants();
    } catch {
      players.clear();
      ships.clear();
      observer = emptyObserver();
    }
  }

  let persistTimer = null;
  let persistDirty = false;

  function writeContactsNow() {
    persistDirty = false;
    if (!persistAllowed()) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      // Compact JSON (the old 2-space pretty print was ~40% larger) and an
      // atomic tmp + rename so a crash mid-write cannot truncate the book.
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({
        envSession,
        localHandle,
        observer,
        dismissed: Array.from(dismissed),
        associations: Array.from(shipPlayers.entries()).flatMap(([entityId, names]) => (
          Array.from(names.entries()).map(([key, handle]) => {
            const meta = assocMeta.get(`${key}\0${entityId}`) || {};
            return {
              handle: handle || key,
              entityId,
              color: pairColors.get(entityId) || "",
              owner: meta.owner || OWNER_LOCAL,
              ...(meta.channelLink ? { channelLink: true } : {}),
              sender: meta.sender || "",
              at: Number(meta.at) || 0,
            };
          })
        )),
        associationColors: Array.from(pairColors.entries()).map(([entityId, color]) => ({ entityId, color })),
        partyShips: Array.from(partyShips),
        hostileShips: Array.from(hostileShips),
        hostilePlayers: Array.from(hostileHandles),
        contacts: Array.from(players.values()).concat(Array.from(ships.values())),
      }));
      fs.renameSync(tmp, filePath);
    } catch (err) {
      console.error("contacts save failed", err && err.message);
    }
  }

  /** Write any pending change now (call on quit). */
  function flush() {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    if (persistDirty) writeContactsNow();
  }

  function persist() {
    if (players.size > PLAYERS_MAX || ships.size > SHIPS_MAX) pruneBook(Date.now());
    if (!(persistDebounceMs > 0)) { writeContactsNow(); return; }
    persistDirty = true;
    if (persistTimer) return; // a write is already scheduled; it will include this change
    persistTimer = setTimeout(() => { persistTimer = null; if (persistDirty) writeContactsNow(); }, persistDebounceMs);
    if (typeof persistTimer.unref === "function") persistTimer.unref();
  }

  function dropPlayer(handle) {
    const key = String(handle || "").trim().toLowerCase();
    if (!key || !players.has(key)) return false;
    const row = players.get(key);
    players.delete(key);
    if (row && row.entityId) actorToHandle.delete(String(row.entityId));
    return true;
  }

  function dropShip(entityId) {
    const id = String(entityId || "").trim();
    if (!id || !ships.has(id)) return false;
    ships.delete(id);
    return true;
  }

  function setOptions(opts) {
    if (!opts || typeof opts !== "object") return;
    if ("stowRemovesShips" in opts || "hideStowedShips" in opts) {
      hideStowedShips = Boolean(
        opts.hideStowedShips != null ? opts.hideStowedShips : opts.stowRemovesShips,
      );
    }
  }

  function touchKnownShip(entityId, at, extra) {
    const id = String(entityId || "").trim();
    if (!id || !ships.has(id)) return false;
    bumpShip(id, at, extra || {});
    return true;
  }

  const CREATE_VIAS = new Set([
    "local", "legacy-login", "account-login-character", "tail-keep",
    "handle-tag", "presence-handle-tag", "presence-handle",
    "shud-name", "party", "party leave", "geid-map",
    "gameview-bind", "bind-layout", "delayed-vehicle",
    "owner-removed",
    "associate-map", "associate", "mapped", "mapped-follow", "channel-join", "ship-channel",
    "transit", // 0.1.98: train co-riders seen in the same carriage
    "qt-peer", // 2026-10-18: another player whose quantum jump is linked to yours
  ]);

  function mayCreatePlayer(ev, extra) {
    if (extra && extra.lastEvent === "reader") return true;
    // 0.1.117: shared intel was already vetted on the sender's Overlay (that is why it
    // is on their list); create the row from the handle it carries (SynthHoot case).
    if (ev && ev.senderHandle && ev.source === "intel-stream" && ev.handle && isAcceptablePlayerName(ev.handle, ev)) return true;
    if (extra && (extra.lastEvent === "mapped" || extra.lastEvent === "mapped-follow" || extra.mappedOnly)) return true;
    if (!ev) return false;
    if (ev.type === "local") return true;
    if (ev.type === "party") return true;
    const via = String(ev.via || extra && extra.lastEvent || "");
    if (CREATE_VIAS.has(via)) return true;
    if (ev.ruleId === "legacy-login" || ev.ruleId === "account-login-character") return true;
    if (ev.ruleId === "owner-removed-child" || via === "owner-removed") return true;
    const src = String(ev.sourceLine || ev.line || "");
    if (/OnOwnerRemoved/i.test(src) && isOwnerRemovedPlayerName(ev.handle)) return true;
    return false;
  }

  function noteHit(key, ev) {
    if (!key || !ev) return;
    const line = redactSecrets(String(ev.sourceLine || ev.line || "")).slice(0, 4000);
    const rec = {
      line,
      ruleId: String(ev.ruleId || "").slice(0, 80),
      eventType: String(ev.type || "").slice(0, 32),
    };
    if (!rec.line && !rec.ruleId) return;
    const list = hitLedger.get(key) || [];
    if (list.some((row) => row.line === rec.line && row.ruleId === rec.ruleId)) return;
    list.push(rec);
    if (list.length > 40) list.splice(0, list.length - 40);
    hitLedger.delete(key);
    hitLedger.set(key, list);
    trimMap(hitLedger, HIT_LEDGER_MAX);
  }

  // 0.1.118 provenance: sender -> where they saw it (tooltip "shared by X, seen in Y").
  function withSharedBy(prev, next, ev) {
    if (!ev || !ev.senderHandle || ev.source !== "intel-stream") return next;
    const sender = String(ev.senderHandle).toLowerCase();
    const was = (prev && prev.sharedBy) || {};
    const merged = ContactOrigin.clean([...(was[sender] || []), ...(ev.origins || [])]);
    next.sharedBy = { ...was, [sender]: merged };
    return next;
  }

  // 0.1.119 provenance: tag -> {first, last}. Own data "Game.log", shared
  // "SynthPilotA:Game.log" provenance tags. Capped per contact.
  const PROV_MAX = 12;
  function provTags(ev, extra) {
    if (extra && extra.provTag) return [String(extra.provTag)];
    if (!ev) return [];
    if (ev.source === "intel-stream" && ev.senderHandle) {
      const list = ContactOrigin.clean(ev.origins);
      return list.length ? list.map((o) => ContactOrigin.tag(o, ev.senderHandle)) : [ContactOrigin.tag("", ev.senderHandle)];
    }
    return [ContactOrigin.tag(ContactOrigin.originOf(ev))];
  }
  function withProvenance(prev, next, ev, extra, at) {
    delete next.provTag;
    const tags = provTags(ev, extra);
    if (!tags.length) return next;
    const p = { ...((prev && prev.provenance) || {}) };
    for (const t of tags) {
      const r = p[t];
      p[t] = r ? { first: r.first, last: Math.max(r.last, at) } : { first: at, last: at };
    }
    const keys = Object.keys(p);
    if (keys.length > PROV_MAX) {
      keys.sort((a, b) => p[a].last - p[b].last);
      for (const k of keys.slice(0, keys.length - PROV_MAX)) delete p[k];
    }
    next.provenance = p;
    return next;
  }

  function missingOnly(extra, prev) {
    const out = {};
    if (!extra || typeof extra !== "object") return out;
    for (const [k, v] of Object.entries(extra)) {
      if (k === "sources") continue;
      const cur = prev ? prev[k] : undefined;
      if (cur == null || cur === "" || cur === false) out[k] = v;
    }
    return out;
  }

  function bumpPlayer(handle, at, extra, ev) {
    extra = withHistoryShard(extra, ev);
    const name = String(handle || "").trim();
    if (!name || !isAcceptablePlayerName(name, ev)) return null;
    const key = name.toLowerCase();
    const known = players.has(key);
    const isLocal = localHandle && key === String(localHandle).toLowerCase();
    if (!known && !isLocal && !mayCreatePlayer(ev, extra)) return null;
    const prev = players.get(key) || {
      kind: "player",
      handle: name,
      firstSeenAt: at,
      lastSeenAt: at,
      timesSeen: 0,
      sources: {},
      party: false,
    };
    // 0.1.124: a stale event (older than what we already have, e.g. Game.log
    // history or late shared intel) never moves lastSeenAt back and never
    // overwrites newer fields; it only fills what is still missing.
    const prevAt = Number(prev.lastSeenAt) || 0;
    const stale = known && Number(at) < prevAt;
    const next = {
      ...prev,
      handle: stale ? (prev.handle || name) : name,
      lastSeenAt: Math.max(prevAt, Number(at) || 0),
      timesSeen: (Number(prev.timesSeen) || 0) + 1,
      ...(stale ? missingOnly(extra, prev) : extra),
    };
    stampLocation(prev, next, extra, at, stale, ev);
    if (prev.mappedOnly && ev && ev.via !== "associate-map" && mayCreatePlayer(ev, extra) && extra && extra.lastEvent !== "mapped" && extra.lastEvent !== "mapped-follow") {
      next.mappedOnly = false;
    }
    if (extra && extra.sources) {
      const merged = { ...(prev.sources || {}) };
      for (const [k, v] of Object.entries(extra.sources)) merged[k] = Math.max(Number(merged[k]) || 0, Number(v) || 0);
      next.sources = merged;
    }
    if (extra && extra.senderHandle) {
      const src = String(extra.senderHandle).toLowerCase();
      next.sources = { ...(next.sources || {}), [src]: Math.max(Number((next.sources || {})[src]) || 0, Number(at) || 0) };
    }
    if (extra && extra.takeLocalOwnership) {
      delete next.senderHandle;
      const sources = { ...(next.sources || {}) };
      sources.mapped = Math.max(Number(sources.mapped) || 0, Number(at) || 0);
      sources.gamelog = Math.max(Number(sources.gamelog) || 0, Number(at) || 0);
      next.sources = sources;
    }
    delete next.takeLocalOwnership;
    // 0.1.125: rows known only from archived Game.logs are never looked up
    // with SENTRY until you open one (renderer checks archiveOnly).
    if (ev && ev.archive === true) next.archiveOnly = !known || prev.archiveOnly === true;
    else if (next.archiveOnly) next.archiveOnly = false;
    if (next.shipId) next.color = colorFor(next.shipId);
    if (next.shipClass) next.shipClassLabel = ScNames.friendly(next.shipClass);
    withSharedBy(prev, next, ev);
    withProvenance(prev, next, ev, extra, at);
    players.set(key, next);
    if (ev) noteHit(ContactModel.rowKey(next), ev);
    return next;
  }


  function occupantKey(handle) {
    return String(handle || "").trim().toLowerCase();
  }

  function occupantSourceOk(via) {
    if (typeof isOccupantVia === "function") return isOccupantVia({ via });
    const v = String(via || "").toLowerCase();
    return v === "vehicle-control" || v === "pilot";
  }

  function hullNorm(value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function stripHandleFromOccupants(ship, handle) {
    const key = occupantKey(handle);
    if (!ship || !key) return false;
    const occ = Array.isArray(ship.occupants) ? ship.occupants : [];
    const next = occ.filter((n) => occupantKey(n) !== key);
    if (next.length === occ.length) return false;
    ship.occupants = next;
    if (ship.occupantSources && typeof ship.occupantSources === "object") {
      const src = { ...ship.occupantSources };
      delete src[key];
      ship.occupantSources = src;
    }
    return true;
  }

  // the ship you are aboard right now (latest with you as occupant).
  function currentShipId() {
    const me = occupantKey(localHandle);
    if (!me) return "";
    let best = null;
    for (const row of ships.values()) {
      if (!(row.occupants || []).some((n) => occupantKey(n) === me)) continue;
      if (!best || (Number(row.lastSeenAt) || 0) > (Number(best.lastSeenAt) || 0)) best = row;
    }
    return best ? String(best.entityId) : "";
  }

  // your own row and your current ship share where you are.
  function selfAndShip(ts, extra) {
    if (localHandle && players.has(String(localHandle).toLowerCase())) {
      bumpPlayer(localHandle, ts, { ...extra, sources: { gamelog: ts } }, { type: "location", via: extra.lastEvent || "location" });
    }
    const sid = currentShipId();
    if (sid) bumpShip(sid, ts, { ...extra, sources: { gamelog: ts } }, { type: "location", via: extra.lastEvent || "location" });
  }

  function clearLocalFromOtherShips(keepId, handle) {
    const key = occupantKey(handle);
    const local = occupantKey(localHandle);
    if (!key || key !== local) return;
    for (const [id, ship] of ships.entries()) {
      if (id === keepId) continue;
      stripHandleFromOccupants(ship, handle);
    }
  }

  function sanitizeLoadedOccupants() {
    const local = occupantKey(localHandle);
    if (!local) return;
    let current = null;
    let currentAt = -1;
    for (const ship of ships.values()) {
      const src = (ship.occupantSources && ship.occupantSources[local]) || "";
      if (!occupantSourceOk(src)) {
        stripHandleFromOccupants(ship, localHandle);
        continue;
      }
      const at = Number(ship.lastSeenAt) || 0;
      if (!current || at >= currentAt) {
        current = ship;
        currentAt = at;
      }
    }
    for (const ship of ships.values()) {
      if (ship !== current) stripHandleFromOccupants(ship, localHandle);
    }
  }

  function resolveChannelHull(shipClass) {
    const want = hullNorm(shipClass);
    if (!want) return "";
    const matches = [];
    for (const ship of ships.values()) {
      if (ContactModel.isUnnamedShip && ContactModel.isUnnamedShip(ship)) continue;
      const cls = hullNorm(ship.className || ship.shipClass || "");
      const label = hullNorm(ship.classLabel || (ship.className ? ScNames.friendly(ship.className) : ""));
      if (!cls && !label) continue;
      if (cls === want || label === want || (cls && want.includes(cls)) || (cls && cls.includes(want))
          || (label && want.includes(label)) || (label && label.includes(want))) {
        matches.push(ship);
      }
    }
    if (matches.length === 1) return matches[0].entityId;
    const local = occupantKey(localHandle);
    const current = matches.find((s) => occupantSourceOk(s.occupantSources && s.occupantSources[local]));
    return current ? current.entityId : "";
  }

  function pickMappedField(extra, prev, key) {
    const next = extra && extra[key];
    if (next != null && String(next).trim()) return next;
    return (prev && prev[key]) || "";
  }

  function ensureMappedPlayer(handle, entityId, at, extra) {
    const name = String(handle || "").trim();
    const id = String(entityId || "").trim();
    if (!name || !id || !isAcceptablePlayerName(name, extra)) return null;
    const key = name.toLowerCase();
    const known = players.has(key);
    if (known && extra && extra.skipIfKnown) return players.get(key);
    const ship = ships.get(id);
    const prev = players.get(key);
    const mappedOnly = known ? Boolean(prev && prev.mappedOnly) : true;
    const loc = (extra && extra.location) || (ship && ship.location) || (prev && prev.location) || "";
    const shard = (extra && extra.shardId) || (ship && ship.shardId) || observer.shardId || (prev && prev.shardId) || "";
    const patch = {
      lastEvent: (extra && extra.lastEvent) || "mapped",
      location: loc,
      shardId: shard,
      mappedOnly,
      sources: { mapped: at },
    };
    const display = pickMappedField(extra, prev, "display_name");
    const avatar = pickMappedField(extra, prev, "avatar_url");
    const org = pickMappedField(extra, prev, "main_org");
    const orgAv = pickMappedField(extra, prev, "org_avatar_url");
    if (display) patch.display_name = display;
    if (avatar) patch.avatar_url = avatar;
    if (org) patch.main_org = org;
    if (orgAv) patch.org_avatar_url = orgAv;
    const mappedEv = { type: "player", via: "associate-map", handle: name };
    if (extra && extra.takeLocalOwnership) {
      delete patch.senderHandle;
      patch.takeLocalOwnership = true;
      patch.sources = { ...(patch.sources || {}), mapped: at, gamelog: at };
    } else if (extra && extra.senderHandle) {
      mappedEv.senderHandle = extra.senderHandle;
      mappedEv.source = extra.source || "intel-stream";
      mappedEv.origins = extra.origins;
      patch.senderHandle = extra.senderHandle;
    }
    return bumpPlayer(name, at, patch, mappedEv);
  }

  function followMappedPlayers(entityId, at, extra) {
    const id = String(entityId || "").trim();
    const names = associatedHandles(id);
    if (!names.length) return;
    const ship = ships.get(id);
    const loc = (extra && extra.location) || (ship && ship.location) || "";
    const shard = (extra && extra.shardId) || (ship && ship.shardId) || observer.shardId || "";
    for (const name of names) {
      ensureMappedPlayer(name, id, at, {
        lastEvent: "mapped-follow",
        location: loc,
        shardId: shard,
      });
    }
  }

  function dropMappedOnly(handle) {
    const key = occupantKey(handle);
    const row = players.get(key);
    if (row && row.mappedOnly) dropPlayer(row.handle);
  }

  function bumpShip(entityId, at, extra, ev) {
    extra = withHistoryShard(extra, ev);
    const id = String(entityId || "").trim();
    if (!id) return null;
    // a ship first seen after its hangar retrieval gets that location.
    if (asopLocations.has(id) && !(extra && extra.location) && !(ships.get(id) && ships.get(id).location)) {
      extra = { ...(extra || {}), location: asopLocations.get(id) };
    }
    if (extra && typeof extra === "object") {
      extra = { ...extra };
      if (!extra.className) delete extra.className;
      if (!extra.shipClass) delete extra.shipClass;
    }
    const prev = ships.get(id) || {
      kind: "ship",
      entityId: id,
      firstSeenAt: at,
      lastSeenAt: at,
      timesSeen: 0,
      occupants: [],
      sources: {},
    };
    const occupants = new Set(prev.occupants || []);
    const occupantSources = { ...(prev.occupantSources || {}) };
    if (extra && extra.removeOccupant) {
      const drop = occupantKey(extra.removeOccupant);
      for (const name of Array.from(occupants)) {
        if (occupantKey(name) === drop) occupants.delete(name);
      }
      delete occupantSources[drop];
    }
    const occupantVia = extra && extra.occupantVia;
    if (extra && extra.occupant && occupantSourceOk(occupantVia)) {
      occupants.add(extra.occupant);
      occupantSources[occupantKey(extra.occupant)] = occupantVia;
    }
    const local = occupantKey(localHandle);
    if (local) {
      const keepLocal = extra && extra.occupant && occupantKey(extra.occupant) === local && occupantSourceOk(occupantVia);
      if (!keepLocal && !occupantSourceOk(occupantSources[local])) {
        for (const name of Array.from(occupants)) {
          if (occupantKey(name) === local) occupants.delete(name);
        }
        delete occupantSources[local];
      }
    }
    const prevShipAt = Number(prev.lastSeenAt) || 0;
    const staleShip = ships.has(id) && Number(at) < prevShipAt;
    const next = {
      ...prev,
      lastSeenAt: Math.max(prevShipAt, Number(at) || 0),
      timesSeen: (Number(prev.timesSeen) || 0) + 1,
      color: colorFor(id),
      occupants: Array.from(occupants),
      occupantSources,
      ...(staleShip ? missingOnly(extra, prev) : extra),
    };
    stampLocation(prev, next, extra, at, staleShip, ev);
    if (next.className) next.classLabel = ScNames.friendly(next.className);
    // Class provenance is per-field: a first-hand hull with no class, then a
    // later shared class, is not share-only — but that class still must not
    // be re-shared. A later first-hand class upgrades the stamp to local
    // only when that class actually lands in the book (not a stale write
    // that missingOnly dropped). intel-stream origin is shared even with
    // an empty sender. Missing classSource is not first-hand.
    if (extra && extra.className) {
      const sharedClass = isIntelStreamOrigin(ev);
      const extraClass = String(extra.className || "");
      const landedClass = String(next.className || "");
      if (sharedClass && classSourceIsLocal(prev.classSource) && prev.className) {
        next.className = prev.className;
        next.classLabel = prev.classLabel || ScNames.friendly(prev.className);
        next.classSource = "local";
      } else if (sharedClass) {
        next.classSource = "shared";
      } else if (landedClass && landedClass === extraClass) {
        next.classSource = "local";
      } else if (prev.classSource) {
        next.classSource = prev.classSource;
      }
    } else if (prev.classSource) {
      next.classSource = prev.classSource;
    }
    if (extra && extra.occupant) delete next.occupant;
    if (extra && extra.removeOccupant) delete next.removeOccupant;
    if (extra && extra.occupantVia) delete next.occupantVia;
    if (extra && extra.sources) {
      next.sources = { ...(prev.sources || {}), ...extra.sources };
    }
    if (extra && extra.senderHandle) {
      const src = String(extra.senderHandle).toLowerCase();
      next.sources = { ...(next.sources || prev.sources || {}), [src]: at };
    }
    if (extra && extra.stowed != null) next.stowed = Boolean(extra.stowed);
    else if (next.lastEvent && next.lastEvent !== "stow") next.stowed = false;
    withSharedBy(prev, next, ev);
    withProvenance(prev, next, ev, extra, at);
    ships.set(id, next);
    if (ev) noteHit(ContactModel.rowKey(next), ev);
    followMappedPlayers(id, at, extra || {});
    return next;
  }


  function pairColor(entityId) {
    const id = String(entityId || "").trim();
    if (id && pairColors.has(id)) return pairColors.get(id);
    return colorFor(`pair:${id}`);
  }

  function setPairColor(entityId, color, skipPersist, handle) {
    const id = String(entityId || "").trim();
    if (!ContactModel.isUsableAssocColor(color)) return false;
    if (handle || id) {
      const painted = paintAssocGroup({ entityId: id, handle }, color, true);
      if (painted) {
        if (!skipPersist) persist();
        return true;
      }
    }
    if (!id) return false;
    pairColors.set(id, String(color).trim());
    if (!skipPersist) persist();
    return true;
  }

  function associatedHandles(entityId) {
    const set = shipPlayers.get(String(entityId || "").trim());
    if (!set) return [];
    return Array.from(set.values());
  }

  function associatedShips(handle) {
    const set = handleToShips.get(occupantKey(handle));
    if (!set) return [];
    return Array.from(set);
  }

  function collectAssocTree(opts) {
    const seedHandle = occupantKey((opts && opts.handle) || "");
    const seedShip = String((opts && (opts.entityId || opts.shipId)) || "").trim();
    const outShips = new Set();
    const outHandles = new Set();
    const qShips = [];
    const qHandles = [];
    if (seedShip) qShips.push(seedShip);
    if (seedHandle) qHandles.push(seedHandle);
    if (!seedShip && seedHandle) {
      for (const id of associatedShips(seedHandle)) qShips.push(id);
    }
    while (qShips.length || qHandles.length) {
      while (qShips.length) {
        const id = qShips.pop();
        if (!id || outShips.has(id)) continue;
        outShips.add(id);
        for (const name of associatedHandles(id)) qHandles.push(occupantKey(name));
      }
      while (qHandles.length) {
        const key = qHandles.pop();
        if (!key || outHandles.has(key)) continue;
        outHandles.add(key);
        for (const id of associatedShips(key)) qShips.push(id);
      }
    }
    return { ships: Array.from(outShips), handles: Array.from(outHandles) };
  }

  function groupColorFor(opts) {
    const tree = collectAssocTree(opts || {});
    for (const id of tree.ships) {
      if (pairColors.has(id)) return pairColors.get(id);
    }
    if (tree.ships.length) return pairColor(tree.ships[0]);
    return "";
  }

  function isGroupPaintColor(color) {
    const c = String(color || "").trim();
    if (!c) return false;
    if (ContactModel.isUsableAssocColor(c)) return true;
    return /^(hsl|rgb)a?\(/i.test(c);
  }

  function paintAssocGroup(opts, color, skipPersist) {
    if (!isGroupPaintColor(color)) return false;
    const tree = collectAssocTree(opts || {});
    const ids = tree.ships.length ? tree.ships : [];
    const fallback = String((opts && (opts.entityId || opts.shipId)) || "").trim();
    if (!ids.length && fallback) ids.push(fallback);
    if (!ids.length) return false;
    for (const sid of ids) pairColors.set(sid, String(color).trim());
    if (!skipPersist) persist();
    return true;
  }

  function unionFindComponents() {
    const parent = new Map();
    const shipKey = (id) => `s:${id}`;
    const handleKey = (h) => `h:${occupantKey(h)}`;
    function find(k) {
      if (!parent.has(k)) parent.set(k, k);
      const p = parent.get(k);
      if (p !== k) {
        const r = find(p);
        parent.set(k, r);
        return r;
      }
      return k;
    }
    function union(a, b) {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    }
    for (const [id, names] of shipPlayers) {
      const sk = shipKey(id);
      find(sk);
      for (const name of names.values()) union(sk, handleKey(name));
    }
    for (const [key, ids] of handleToShips) {
      const hk = handleKey(key);
      find(hk);
      for (const id of ids) union(hk, shipKey(id));
    }
    const groups = [];
    const byRoot = new Map();
    for (const k of parent.keys()) {
      const root = find(k);
      if (!byRoot.has(root)) {
        const g = { ships: [], handles: [] };
        byRoot.set(root, g);
        groups.push(g);
      }
      const g = byRoot.get(root);
      if (k.startsWith("s:")) g.ships.push(k.slice(2));
      else g.handles.push(k.slice(2));
    }
    return groups;
  }

  function recomputeAssocColors(skipPersist) {
    const groups = unionFindComponents();
    const live = new Set();
    for (const g of groups) {
      let color = "";
      for (const sid of g.ships) {
        if (pairColors.has(sid) && ContactModel.isUsableAssocColor(pairColors.get(sid))) {
          color = pairColors.get(sid);
          break;
        }
      }
      if (!color && g.ships.length) color = pairColor(g.ships[0]);
      for (const sid of g.ships) {
        live.add(sid);
        if (color) pairColors.set(sid, color);
      }
    }
    for (const id of Array.from(pairColors.keys())) {
      if (!live.has(id)) pairColors.delete(id);
    }
    if (!skipPersist) persist();
  }

  function assocKeyOf(handle, entityId) {
    return `${occupantKey(handle)}\0${String(entityId || "").trim()}`;
  }

  function dropAssocLink(handle, entityId, skipPersist) {
    const key = occupantKey(handle);
    const id = String(entityId || "").trim();
    if (!key || !id) return false;
    const shipsFor = handleToShips.get(key);
    const had = Boolean(shipsFor && shipsFor.has(id));
    if (shipsFor) {
      shipsFor.delete(id);
      if (!shipsFor.size) handleToShips.delete(key);
    }
    const group = shipPlayers.get(id);
    if (group) {
      group.delete(key);
      if (!group.size) shipPlayers.delete(id);
    }
    assocMeta.delete(assocKeyOf(handle, id));
    if (!had) return false;
    if (!handleToShips.has(key)) dropMappedOnly(key);
    recomputeAssocColors(true);
    if (!skipPersist) persist();
    return true;
  }

  function pruneExpiredSharedLinks(now) {
    const n = Number(now) || Date.now();
    let any = false;
    for (const [, meta] of Array.from(assocMeta)) {
      if (!meta || meta.owner === OWNER_LOCAL) continue;
      if (!meta.at || n - Number(meta.at) > SHARED_LINK_TTL_MS) {
        dropAssocLink(meta.handle, meta.entityId, true);
        any = true;
      }
    }
    return any;
  }

  function playerHasLocalLink(handle) {
    const key = occupantKey(handle);
    if (!key) return false;
    for (const [, meta] of assocMeta) {
      if (meta && occupantKey(meta.handle) === key && meta.owner === OWNER_LOCAL) return true;
    }
    return false;
  }

  function stripSharedAttributionForLocalLinks() {
    for (const [key, row] of players) {
      if (!row || !playerHasLocalLink(row.handle || key)) continue;
      delete row.senderHandle;
    }
  }

  function evictSenderToCap(owner, keep) {
    if (!owner || owner === OWNER_LOCAL || !isSharedOwner(owner)) return;
    const rows = [];
    for (const [k, meta] of assocMeta) {
      if (meta && meta.owner === owner) rows.push([k, meta]);
    }
    rows.sort((a, b) => (Number(a[1].at) || 0) - (Number(b[1].at) || 0));
    while (rows.length > keep) {
      const [, meta] = rows.shift();
      dropAssocLink(meta.handle, meta.entityId, true);
    }
  }

  function rememberAssoc(handle, entityId, skipPersist, extra, disk) {
    extra = sanitizeAssocExtra(extra);
    const name = String(handle || "").trim();
    const id = String(entityId || "").trim();
    if (!name || !id || !isAcceptablePlayerName(name, extra)) return false;
    if (!isValidAssocShipId(id)) return false;
    const key = name.toLowerCase();
    const fromDisk = Boolean(disk && disk.fromDisk);
    const now = fromDisk ? Number(disk.at) || 0 : Date.now();
    const shared = originIsSharedAssoc(extra, extra, disk);
    const owner = shared
      ? (fromDisk && disk.owner ? disk.owner : sharedOwnerKey((extra && extra.senderHandle) || ""))
      : OWNER_LOCAL;
    if (shared) {
      if (!owner || !isSharedOwner(owner)) return false;
      if (now && Date.now() - now > SHARED_LINK_TTL_MS) return false;
      if (localHandle && key === String(localHandle).toLowerCase()) return false;
      const existing = assocMeta.get(assocKeyOf(name, id));
      if (existing && existing.owner === OWNER_LOCAL) return false;
      if (existing && existing.owner && existing.owner !== owner) return false;
      pruneExpiredSharedLinks(now);
      const refreshing = Boolean(existing && existing.owner === owner);
      evictSenderToCap(owner, SHARED_LINKS_PER_SENDER - (refreshing ? 0 : 1));
    }
    const playerTree = collectAssocTree({ handle: name });
    const shipTree = collectAssocTree({ entityId: id });
    const playerColor = playerTree.ships.length ? groupColorFor({ handle: name }) : "";
    const shipColor = shipTree.ships.length ? groupColorFor({ entityId: id }) : (pairColors.has(id) ? pairColors.get(id) : "");
    const playerSize = playerTree.ships.length + playerTree.handles.length;
    const shipSize = shipTree.ships.length + shipTree.handles.length;
    if (!handleToShips.has(key)) handleToShips.set(key, new Set());
    handleToShips.get(key).add(id);
    if (!shipPlayers.has(id)) shipPlayers.set(id, new Map());
    shipPlayers.get(id).set(key, name);
    const priorLink = assocMeta.get(assocKeyOf(name, id));
    const channelLink = !shared && (extra.channelLink || extra.lastEvent === "channel-join")
      && (!priorLink || priorLink.channelLink || priorLink.owner !== OWNER_LOCAL);
    assocMeta.set(assocKeyOf(name, id), {
      ...(channelLink ? { channelLink: true } : {}),
      handle: name,
      entityId: id,
      owner,
      at: now,
      sender: shared ? String((extra && extra.senderHandle) || owner) : "",
    });
    let useColor = "";
    if (extra && ContactModel.isUsableAssocColor(extra.color)) useColor = String(extra.color).trim();
    else if (extra && extra.initiator === "ship" && shipColor) useColor = shipColor;
    else if (extra && extra.initiator === "player" && playerColor) useColor = playerColor;
    else if (playerColor && shipColor) useColor = playerSize >= shipSize ? playerColor : shipColor;
    else useColor = playerColor || shipColor || pairColor(id);
    if (useColor) {
      paintAssocGroup({ handle: name, entityId: id }, useColor, true);
    }
    const ship = ships.get(id);
    const keepLocal = !shared || playerHasLocalLink(name);
    ensureMappedPlayer(name, id, (ship && ship.lastSeenAt) || now, {
      skipIfKnown: Boolean(skipPersist && players.has(key) && fromDisk && disk.owner === OWNER_LOCAL),
      lastEvent: "mapped",
      location: (extra && extra.location) || (ship && ship.location) || "",
      shardId: (extra && extra.shardId) || (ship && ship.shardId) || observer.shardId || "",
      display_name: extra && extra.display_name,
      avatar_url: extra && extra.avatar_url,
      main_org: extra && extra.main_org,
      org_avatar_url: extra && extra.org_avatar_url,
      senderHandle: shared && !keepLocal ? ((extra && extra.senderHandle) || senderFromOwner(owner)) : undefined,
      source: shared && !keepLocal ? ((extra && extra.source) || "intel-stream") : undefined,
      origins: extra && extra.origins,
      takeLocalOwnership: keepLocal,
    });
    if (keepLocal) {
      const row = players.get(key);
      if (row) delete row.senderHandle;
    }
    if (!skipPersist) persist();
    return true;
  }

  function unmapHandleFromShip(handle, entityId) {
    return dropAssocLink(handle, entityId, false);
  }

  function unmapIfOwnedBy(handle, entityId, owner) {
    const meta = assocMeta.get(assocKeyOf(handle, entityId));
    if (!meta || meta.owner !== owner) return false;
    return dropAssocLink(handle, entityId, false);
  }

  function unmapOwnedLinksForHandle(handle, owner) {
    const key = occupantKey(handle);
    if (!key || !owner) return false;
    let any = false;
    for (const [, meta] of Array.from(assocMeta)) {
      if (occupantKey(meta.handle) === key && meta.owner === owner) {
        if (dropAssocLink(meta.handle, meta.entityId, true)) any = true;
      }
    }
    if (any) persist();
    return any;
  }

  function unmapOwnedLinksOnShip(entityId, owner) {
    const id = String(entityId || "").trim();
    if (!id || !owner) return false;
    let any = false;
    for (const [, meta] of Array.from(assocMeta)) {
      if (String(meta.entityId) === id && meta.owner === owner) {
        if (dropAssocLink(meta.handle, meta.entityId, true)) any = true;
      }
    }
    if (any) persist();
    return any;
  }

  function unmapAllForHandle(handle) {
    const key = occupantKey(handle);
    const shipsFor = handleToShips.get(key);
    if (!key || !shipsFor || !shipsFor.size) return false;
    for (const id of Array.from(shipsFor)) {
      dropAssocLink(handle, id, true);
    }
    recomputeAssocColors(true);
    persist();
    return true;
  }

  function unmapHandle(handle) {
    return unmapAllForHandle(handle);
  }

  function unmapAllOnShip(entityId) {
    const id = String(entityId || "").trim();
    const group = shipPlayers.get(id);
    if (!group || !group.size) return false;
    const names = Array.from(group.values());
    for (const name of names) dropAssocLink(name, id, true);
    recomputeAssocColors(true);
    persist();
    return true;
  }

  function togglePartyShip(entityId) {
    const id = String(entityId || "").trim();
    if (!id) return false;
    if (partyShips.has(id)) partyShips.delete(id);
    else partyShips.add(id);
    persist();
    return partyShips.has(id);
  }

  function collectHostileTree(opts) {
    const handle = String((opts && opts.handle) || "").trim();
    const entityId = String((opts && opts.entityId) || (opts && opts.shipId) || "").trim();
    const ships = new Set();
    const handles = new Set();
    const extraHandles = Array.isArray(opts && opts.associatedHandles) ? opts.associatedHandles : [];
    const extraShips = Array.isArray(opts && opts.associatedShips) ? opts.associatedShips : [];
    const tree = collectAssocTree({ handle, entityId });
    for (const sid of tree.ships) ships.add(sid);
    for (const name of tree.handles) handles.add(name);
    if (entityId) ships.add(entityId);
    if (handle) handles.add(handle);
    for (const name of extraHandles) {
      const n = String(name || "").trim();
      if (n) handles.add(n);
    }
    for (const sid of extraShips) {
      const s = String(sid || "").trim();
      if (s) ships.add(s);
    }
    return { ships: Array.from(ships), handles: Array.from(handles) };
  }

  function nodeIsHostile(opts) {
    const handle = String((opts && opts.handle) || "").trim();
    const entityId = String((opts && opts.entityId) || (opts && opts.shipId) || "").trim();
    if (entityId && hostileShips.has(entityId)) return true;
    const key = occupantKey(handle);
    if (key && hostileHandles.has(key)) return true;
    return false;
  }

  function applyHostileTree(opts, on) {
    const tree = collectHostileTree(opts || {});
    for (const id of tree.ships) {
      if (on) hostileShips.add(id);
      else hostileShips.delete(id);
    }
    for (const name of tree.handles) {
      const key = occupantKey(name);
      if (!key) continue;
      if (on) hostileHandles.add(key);
      else hostileHandles.delete(key);
    }
    persist();
    return { on: Boolean(on), ships: tree.ships, handles: tree.handles };
  }

  function toggleHostile(opts) {
    const onNow = nodeIsHostile(opts || {});
    return applyHostileTree(opts || {}, !onNow);
  }

  function decorateRow(row) {
    const next = { ...(row || {}) };
    const linkSource = (handle, id) => {
      const meta = assocMeta.get(assocKeyOf(handle, id));
      return { handle, entityId: id, source: meta?.channelLink ? "Channel" : isSharedOwner(meta?.owner) ? "Shared" : "Manual" };
    };
    if (next.kind === "ship") {
      const id = String(next.entityId || next.shipId || "");
      next.controlHistory = control.get("s:" + id) || [];
      next.partyShip = partyShips.has(id);
      if (next.partyShip) next.party = true;
      next.hostile = hostileShips.has(id);
      const mapped = associatedHandles(id);
      if (mapped.length) {
        next.associatedHandles = mapped;
        next.linkSources = mapped.map((h) => linkSource(h, id));
        next.color = groupColorFor({ entityId: id }) || pairColor(id);
      }
    } else {
      const key = String(next.handle || "").toLowerCase();
      const ids = associatedShips(key);
      next.controlHistory = control.get("p:" + key) || [];
      next.linkSources = ids.map((id) => linkSource(next.handle, id));
      if (ids.length) {
        next.associatedShipIds = ids;
        next.associatedShipId = ids[0];
        next.color = groupColorFor({ handle: next.handle, entityId: ids[0] }) || pairColor(ids[0]);
        let maxAt = Number(next.lastSeenAt) || 0;
        for (const sid of ids) {
          const ship = ships.get(sid);
          if (!ship) continue;
          const seen = Number(ship.lastSeenAt) || 0;
          if (seen >= maxAt) {
            maxAt = seen;
            // a player's own, newer location wins over the linked ship's.
            const shipLocAt = Number(ship.locationAt) || 0;
            if (ship.location && (!next.location || shipLocAt > (Number(next.locationAt) || 0))) {
              next.location = ship.location;
              next.locationAt = ship.locationAt;
              next.locationSrc = ship.locationSrc || "log";
              next.locationStale = ship.locationStale;
              next.locationNote = ship.locationNote;
            }
            if (ship.shardId) next.shardId = ship.shardId;
          }
        }
        if (maxAt) next.lastSeenAt = maxAt;
      }
      next.hostile = hostileHandles.has(key);
      if (playerHasLocalLink(next.handle || key)) delete next.senderHandle;
    }
    return next;
  }

  function isLocalName(handle) {
    if (isReservedHandle(handle) || isReservedHandle(localHandle)) return false;
    return Boolean(localHandle && handle && String(handle).toLowerCase() === String(localHandle).toLowerCase());
  }

  function noteGeidSighting(ev, ts) {
    const ids = [ev.playerGEID];
    if (ev.type === "party" && (ev.ruleId === "party-in" || ev.ruleId === "party-out")) ids.push(ev.entityId);
    if (ev.type === "pilot") ids.push(ev.actorId);
    for (const raw of ids) {
      const id = String(raw || "");
      if (!/^[1-9][0-9]{5,19}$/.test(id)) continue;
      if (geidSeen.size >= GEID_SEEN_MAX && !geidSeen.has(id)) geidSeen.delete(geidSeen.keys().next().value);
      geidSeen.set(id, Math.max(Number(geidSeen.get(id)) || 0, ts));
    }
  }

  // 0.1.112: a geid got its RSI handle (shard geid map or Game.log). Party members
  // and other players seen only by geid appear now; the geid itself is never shown.
  // name for a game id from Game.log or the geid/name map ("" if unknown).
  function handleForGeid(geid) {
    const g = String(geid || "");
    if (!/^[1-9][0-9]{5,19}$/.test(g)) return "";
    const name = actorToHandle.get(g) || "";
    return name && isPlausibleHandle(name) ? name : "";
  }

  function learnGeid(geid, handle, opts) {
    const g = String(geid || "");
    const name = String(handle || "").trim();
    if (!/^[1-9][0-9]{5,19}$/.test(g) || !name || !isPlausibleHandle(name)) return false;
    actorToHandle.set(g, name);
    if (isLocalName(name)) return false;
    const inParty = partyEntities.has(g) || partyRoster.has(g);
    const seenAt = Number(geidSeen.get(g)) || 0;
    if (!inParty && !seenAt) return false; // nothing on screen to name yet
    const at = (opts && Number(opts.now)) || Date.now();
    const extra = {
      entityId: g,
      lastEvent: inParty ? "party" : "geid-map",
      sources: { geidmap: at },
    };
    if (inParty) extra.party = true;
    const row = bumpPlayer(name, inParty ? at : seenAt, extra, { type: inParty ? "party" : "geid-map", via: "geid-map", ruleId: "geid-map" });
    if (row) syncSelfParty();
    return Boolean(row);
  }

  // your own row shows as in party whenever you are in one (you
  // joined or accepted, your own party marker streamed in, another member is
  // in the party or quantum linked with you) and not when solo. Party lines
  // naming you were skipped before, so your row never got the flag.
  function syncSelfParty() {
    if (!localHandle) return false;
    const row = players.get(String(localHandle).toLowerCase());
    if (!row) return false;
    const cutoff = Date.now() - PARTY_FRESH_MS;
    const others = Array.from(players.values()).some((r) => r !== row && r.party && Number(r.lastSeenAt) >= cutoff);
    const want = Boolean(partyActive || partyRoster.size > 0 || others);
    if (Boolean(row.party) === want) return false;
    row.party = want;
    return true;
  }

  // A saved party flag with no live party event behind it expires: the leave or
  // disband line is often never logged (game closed or crashed, Overlay closed).
  function expireStaleParty(now) {
    const cutoff = Number(now) - PARTY_FRESH_MS;
    let n = 0;
    for (const row of players.values()) {
      if (row.party && !(Number(row.lastSeenAt) >= cutoff)) { row.party = false; n += 1; }
    }
    for (const row of ships.values()) {
      if (row.party && !row.partyShip && !(Number(row.lastSeenAt) >= cutoff)) { row.party = false; n += 1; }
    }
    partyEntities.clear();
    for (const row of players.values()) {
      if (row.party && row.entityId) partyEntities.add(String(row.entityId));
    }
    return n;
  }

  // Manual "Clear party": forget the current party without touching other contacts.
  function clearParty() {
    resetParty();
    partyActive = false;
    partyEpochAt = 0;
    syncSelfParty();
    persist();
    return true;
  }

  function resetParty() {
    for (const row of players.values()) {
      if (row.party) row.party = false;
    }
    for (const row of ships.values()) {
      if (row.party && !row.partyShip) row.party = false;
    }
    partyEntities.clear();
    partyRoster.clear();
    partyLeaderHandle = "";
  }

  function partySummary() {
    const named = Array.from(players.values()).filter((r) => r.party && !isLocalName(r.handle));
    return {
      active: partyActive,
      members: Math.max(partyRoster.size, named.length),
      markers: partyRoster.size,
      named: named.length,
      leader: partyLeaderHandle,
      since: partyEpochAt,
    };
  }

  function list(falloffMs, now) {
    const clock = now == null ? Date.now() : now;
    const rows = Array.from(players.values()).concat(Array.from(ships.values()));
    const pruned = ContactModel.pruneFalloff(rows, falloffMs, clock)
      .filter((row) => !(hideStowedShips && row.kind === "ship" && row.stowed));
    return pruned.map((row) => {
      const decorated = decorateRow(row);
      return {
        ...decorated,
        ignored: ignored.has(ContactModel.rowKey(row)),
        pinned: pinned.has(ContactModel.rowKey(row)),
      };
    }).filter((row) => !row.ignored);
  }

  // 0.1.121 Identity tracker: players seen only by game ID, no handle yet.
  function identityStats(falloffMs, now) {
    const clock = now == null ? Date.now() : now;
    const win = Number(falloffMs) > 0 ? Number(falloffMs) : 60 * 60 * 1000;
    let noHandle = 0;
    for (const [g, at] of geidSeen) if (clock - (Number(at) || 0) <= win && !actorToHandle.has(g)) noHandle += 1;
    return { noHandle };
  }

  function ignoreKey(row) {
    const key = ContactModel.rowKey(row);
    if (!key) return false;
    ignored.add(key);
    return true;
  }

  function dismissKey(row) {
    const key = ContactModel.rowKey(row);
    if (!key) return false;
    ignored.add(key);
    dismissed.add(key);
    persist();
    return true;
  }

  function evidenceFor(row, meta) {
    const key = ContactModel.rowKey(row);
    const kind = (row && row.kind) === "ship" ? "ship" : "player";
    const book = kind === "ship"
      ? ships.get(String((row && (row.entityId || row.shipId)) || ""))
      : players.get(String((row && row.handle) || "").toLowerCase());
    const src = book || row || {};
    const shownRows = list((meta && meta.falloffMs) || 15 * 60 * 1000, (meta && meta.now) || Date.now());
    const shown = shownRows.some((r) => ContactModel.rowKey(r) === key);
    const local = Boolean(localHandle && src.handle && String(src.handle).toLowerCase() === String(localHandle).toLowerCase());
    return {
      kind,
      entity_id: String(src.entityId || src.playerGEID || src.shipId || "").slice(0, 80),
      claimed_handle: String(src.handle || "").slice(0, 64),
      overlay_version: String((meta && meta.overlay_version) || "").slice(0, 32),
      parsepack_hash: String((meta && meta.parsepack_hash) || "").slice(0, 64),
      evidence: {
        entityType: kind,
        handle: String(src.handle || "").slice(0, 64),
        entityId: String(src.entityId || src.playerGEID || "").slice(0, 80),
        shipClass: String(src.shipClass || src.className || src.shipClassLabel || src.classLabel || "").slice(0, 80),
        lastSeenAt: Number(src.lastSeenAt) || 0,
        firstSeenAt: Number(src.firstSeenAt) || 0,
        shown,
        hidden: !shown,
        party: Boolean(src.party),
        local,
        overlay_version: String((meta && meta.overlay_version) || "").slice(0, 32),
        parsepack_hashId: String((meta && meta.parsepack_hash) || "").slice(0, 64),
        shard: String((meta && meta.shard) || observer.shardId || "").slice(0, 80),
        localHandle: String(localHandle || "").slice(0, 64),
        hits: (hitLedger.get(key) || []).slice(),
        snapshot: {
          handle: String(src.handle || "").slice(0, 64),
          entityId: String(src.entityId || src.playerGEID || "").slice(0, 80),
          shipClass: String(src.shipClass || src.className || "").slice(0, 80),
          lastEvent: String(src.lastEvent || "").slice(0, 80),
          lastSeenAt: Number(src.lastSeenAt) || 0,
          firstSeenAt: Number(src.firstSeenAt) || 0,
          timesSeen: Number(src.timesSeen) || 0,
          party: Boolean(src.party),
          occupants: Array.isArray(src.occupants) ? src.occupants.slice(0, 12) : [],
        },
      },
    };
  }

  function togglePin(row) {
    const key = ContactModel.rowKey(row);
    if (!key) return false;
    if (pinned.has(key)) pinned.delete(key);
    else pinned.add(key);
    return pinned.has(key);
  }

  function isPinned(row) {
    return pinned.has(ContactModel.rowKey(row));
  }

  function seen(handles, now, source) {
    const at = now == null ? Date.now() : now;
    const src = source || "reader";
    let changed = false;
    for (const raw of handles || []) {
      // 0.1.119: items may be { handle, origin } (where the reader saw them).
      const item = raw && typeof raw === "object" ? raw : { handle: raw };
      const handle = String(item.handle || "").trim();
      if (!handle) continue;
      const origin = ContactOrigin.clean([item.origin])[0] || "hud";
      bumpPlayer(handle, at, { lastEvent: "reader", sources: { [src]: at }, provTag: ContactOrigin.tag(origin) });
      changed = true;
    }
    if (changed) persist();
    return changed;
  }

  function ingest(events, now) {
    const at = now == null ? Date.now() : now;
    let changed = false;
    let sharedAssocIngested = 0;
    lastAppliedAssoc = [];
    pruneExpiredSharedLinks(at);
    for (const ev of events || []) {
      const bumpP = (handle, ts, extra) => bumpPlayer(handle, ts, extra, ev);
      const bumpS = (id, ts, extra) => bumpShip(id, ts, extra, ev);
      const ts = Number(ev && ev.ts) || at;
      if (!ev || !ev.type) continue;
      noteGeidSighting(ev, ts);
      const historical = isHistorical(ev);
      if (historical) noteHistoricalShard(ev, ts);
      else if (area.note(ev, ts)) changed = true;
      if (ev.type === "associate") {
        const shared = isSharedAssocEv(ev);
        if (shared) {
          sharedAssocIngested += 1;
          if (sharedAssocIngested > SHARED_ASSOC_INGEST_CAP) continue;
        }
        const ok = rememberAssoc(ev.handle, ev.entityId || ev.shipId, true, ev);
        if (!ok) continue;
        if (ev.color) setPairColor(ev.entityId || ev.shipId, ev.color, true);
        const keepLocal = !shared || playerHasLocalLink(ev.handle);
        ensureMappedPlayer(ev.handle, ev.entityId || ev.shipId, ts, {
          lastEvent: "mapped",
          location: ev.location,
          shardId: ev.shardId,
          display_name: ev.display_name,
          avatar_url: ev.avatar_url,
          main_org: ev.main_org,
          org_avatar_url: ev.org_avatar_url,
          senderHandle: shared && !keepLocal ? ev.senderHandle : undefined,
          source: shared && !keepLocal ? (ev.source || "intel-stream") : undefined,
          origins: ev.origins,
          takeLocalOwnership: keepLocal,
        });
        lastAppliedAssoc.push(ev);
        changed = true;
        continue;
      }
      if (ev.type === "unmap") {
        const shared = isSharedAssocEv(ev);
        if (shared && (ev.action === "all" || ev.all)) continue;
        if (shared) {
          const owner = assocOwnerFrom(ev);
          if (!owner || !isSharedOwner(owner)) continue;
          let did = false;
          if (ev.handle && (ev.entityId || ev.shipId)) did = unmapIfOwnedBy(ev.handle, ev.entityId || ev.shipId, owner);
          else if (ev.handle) did = unmapOwnedLinksForHandle(ev.handle, owner);
          else if (ev.entityId || ev.shipId) did = unmapOwnedLinksOnShip(ev.entityId || ev.shipId, owner);
          if (did) {
            lastAppliedAssoc.push(ev);
            changed = true;
          }
          continue;
        }
        let did = false;
        if ((ev.action === "all" || ev.all) && ev.handle) did = unmapAllForHandle(ev.handle);
        else if (ev.action === "all" || ev.all) did = unmapAllOnShip(ev.entityId || ev.shipId);
        else if (ev.handle && (ev.entityId || ev.shipId)) did = unmapHandleFromShip(ev.handle, ev.entityId || ev.shipId);
        else did = unmapHandle(ev.handle);
        if (did) {
          lastAppliedAssoc.push(ev);
          changed = true;
        }
        continue;
      }
      if (ev.type === "party-ship" && historical) continue;
      if (ev.type === "party-ship") {
        const id = String(ev.entityId || ev.shipId || "").trim();
        const on = ev.action !== "off" && ev.action !== "out" && ev.action !== "clear";
        if (id) {
          if (on) partyShips.add(id);
          else partyShips.delete(id);
          if (ev.color) setPairColor(id, ev.color, true);
        }
        changed = true;
        continue;
      }
      if (ev.type === "hostile") {
        const on = ev.action !== "off" && ev.action !== "out" && ev.action !== "clear";
        applyHostileTree({
          handle: ev.handle,
          entityId: ev.entityId || ev.shipId,
          associatedHandles: ev.associatedHandles,
          associatedShips: ev.associatedShips,
        }, on);
        changed = true;
        continue;
      }
      // 0.1.117: shared events never change OUR shard / session (the receiver may have
      // no Game.log at all); they keep their own shardId on the rows they create.
      const remoteEv = Boolean(ev.senderHandle && ev.source === "intel-stream");
      // only live Game.log lines move OUR shard (not shared, not history/archive).
      const stateEv = !remoteEv && !historical;
      const incomingShard = stateEv ? realShard(ev.shardId || ev.shard_id) : "";
      if (stateEv && ((ev.type === "shard" && (ev.clear || ev.via === "session-start"
          || (incomingShard && observer.shardId && incomingShard !== observer.shardId)))
          || (ev.type === "disconnect" && isLocalName(ev.handle)))) control.clear();
      if (stateEv && ev.type === "shard" && incomingShard && (ev.via === "join-pu" || ev.via === "update")) {
        observer.shardEvidence = { shard: incomingShard, via: ev.via, ts: Number(ts) || 0 };
      }
      if (stateEv && ev.type === "shard" && (ev.clear || ev.via === "session-start")) {
        observer.shardId = "";
        observer.shardEvidence = null;
        observer.ts = ts;
        shardSessionAt = Number(ts) || 0;
        // New Game.log ("Log started"): a party from the previous game session is over.
        resetParty();
        partyActive = false;
        partyEpochAt = 0;
        changed = true;
      } else if (incomingShard && incomingShard !== String(observer.shardId || "")) {
        if (!observer.shardId) adoptShard(incomingShard);
        observer.shardId = incomingShard;
        observer.ts = ts;
        changed = true;
      }
      if (stateEv && !ev.senderHandle && ev.type === "pilot" && (!ev.via || ev.via === "pilot")) {
        // The native parser marks "Local client node" lines explicitly.
        // Unidentified control events from other sources must stay unassigned.
        const localDriver = ev.ruleId === "pilot-enter" || ev.ruleId === "pilot-leave";
        const identified = ev.handle || actorToHandle.get(String(ev.playerGEID || ev.actorId || ""))
          || (localDriver ? localHandle : "");
        recordControl(identified, ev.shipId, ev.action, Number(ts));
      }
      if (ev.playerGEID && ev.handle) actorToHandle.set(String(ev.playerGEID), ev.handle);
      if (!ev.handle && ev.playerGEID) {
        const shipish = ev.type === "ship" || ev.type === "pilot";
        const occupantEvent = !shipish || occupantSourceOk(ev.via);
        if (occupantEvent) {
          ev.handle = actorToHandle.get(String(ev.playerGEID)) || "";
          if (!ev.handle && !ev.senderHandle) ev.handle = localHandle || "";
        }
      }
      if (ev.senderHandle) {
        const key = String(ev.senderHandle).toLowerCase();
        streamCounts.set(key, (streamCounts.get(key) || 0) + 1);
      }
      if (ev.type === "env" && ev.envSession) {
        if (historical) continue;
        envSession = ev.envSession;
        changed = true;
        continue;
      }
      if (ev.type === "local") {
        // Archived logs may be from another account: never change who "you" are.
        // "local" is reserved as an owner-kind name and is never the local player.
        if (ev.archive !== true) {
          const incoming = String(ev.handle || "").trim();
          if (incoming && !isReservedHandle(incoming)) localHandle = incoming;
        }
        sanitizeLoadedOccupants();
        if (ev.playerGEID && ev.handle) actorToHandle.set(String(ev.playerGEID), ev.handle);
        bumpP(ev.handle, ts, { lastEvent: ev.via || "local", playerGEID: ev.playerGEID || "", sources: { gamelog: ts } });
        changed = true;
      }
      if (ev.type === "player") {
        const extra = {
          lastEvent: ev.via || ev.type,
          sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
          senderHandle: ev.senderHandle,
        };
        if (ev.shipClass) extra.shipClass = ev.shipClass;
        if (ev.shipId) extra.shipId = ev.shipId;
        if (ev.main_org) extra.main_org = ev.main_org;
        if (ev.org_avatar_url) extra.org_avatar_url = ev.org_avatar_url;
        if (ev.via === "shud-name" && !historical) extra.party = true;
        // quantum linking only works between party members.
        if (ev.via === "qt-peer" && !historical) {
          extra.party = true;
          extra.lastEvent = "party";
          extra.quantumTo = ""; // they are jumping with you
        }
        bumpP(ev.handle, ts, extra);
        if ((ev.via === "ship-channel" || ev.via === "channel-join") && (ev.handle || ev.you)) {
          const boarder = ev.you ? (localHandle || ev.handle) : ev.handle;
          const hullId = ev.shipId || ev.entityId || resolveChannelHull(ev.shipClass || ev.className);
          if (boarder && hullId) {
            bumpS(hullId, ts, {
              occupant: boarder,
              occupantVia: "channel-join",
              className: ev.shipClass || ev.className,
              lastEvent: "channel-join",
              sources: extra.sources,
            });
            rememberAssoc(boarder, hullId, false, {
              lastEvent: "channel-join",
              shipClass: ev.shipClass || ev.className || "",
            });
            if (!historical) clearLocalFromOtherShips(hullId, boarder);
          }
        }
        changed = true;
      }
      if (ev.type === "actor") {
        actorToHandle.set(String(ev.entityId), ev.handle);
        bumpP(ev.handle, ts, {
          entityId: ev.entityId,
          lastEvent: "actor",
          sources: { gamelog: ts },
        });
        changed = true;
      }
      if (ev.type === "party-state" && historical) continue;
      if (ev.type === "party-state") {
        const a = String(ev.action || "");
        const recent = partyEpochAt && ts - partyEpochAt >= 0 && ts - partyEpochAt < PARTY_SETTLE_MS;
        if (a === "accept" || a === "self-joined") {
          // Joining a party (or switching): the old roster is gone.
          if (!recent) resetParty();
          partyEpochAt = ts;
          partyActive = true;
        } else if (a === "self-marker-in") {
          if (!recent) {
            resetParty();
            partyEpochAt = ts;
          }
          partyActive = true;
        } else if (a === "leave" || a === "self-left") {
          resetParty();
          partyActive = false;
          partyEpochAt = 0;
        } else if (a === "self-marker-out" || a === "disband") {
          // Right after a join these refer to the party you just left.
          if (!recent) {
            resetParty();
            partyActive = false;
          }
        }
        changed = true;
      }
      if (ev.type === "party" && historical) {
        // Past party lines: row refresh only, never the current party roster.
        const eid = ev.entityId != null && ev.entityId !== "" ? String(ev.entityId) : "";
        const handle = ev.handle || (eid ? actorToHandle.get(eid) : "");
        if (handle && !isLocalName(handle)) bumpP(handle, ts, { lastEvent: "party (history)", sources: { gamelog: ts } });
        changed = true;
        continue;
      }
      if (ev.type === "party") {
        const inParty = ev.action !== "out";
        const eid = ev.entityId != null && ev.entityId !== "" ? String(ev.entityId) : "";
        const isMarker = ev.ruleId === "party-in" || ev.ruleId === "party-out";
        if (eid) {
          if (inParty) partyEntities.add(eid);
          else partyEntities.delete(eid);
          if (isMarker) {
            if (inParty) partyRoster.add(eid);
            else partyRoster.delete(eid);
          }
        }
        if (inParty) partyActive = true;
        const handle = ev.handle || (eid ? actorToHandle.get(eid) : "");
        if (handle && ev.action === "leader" && !isLocalName(handle)) partyLeaderHandle = handle;
        if (handle && isLocalName(handle)) {
          changed = true;
          continue;
        }
        if (handle) bumpP(handle, ts, { party: inParty, entityId: ev.entityId, lastEvent: inParty ? "party" : "party leave" });
        for (const ship of ships.values()) {
          const occ = ship.occupants || [];
          if (handle && occ.some((n) => String(n).toLowerCase() === String(handle).toLowerCase())) {
            bumpS(ship.entityId, ts, { party: inParty, lastEvent: ship.lastEvent || "party" });
          }
        }
        changed = true;
      }
      if (ev.type === "loot") {
        const observerName = ev.handle;
        const target = ev.targetHandle;
        if (observerName) {
          bumpP(observerName, ts, {
            lastEvent: ev.action === "lost" ? "loot-close" : "loot",
            sources: { gamelog: ts },
          });
        }
        if (target) {
          bumpP(target, ts, {
            lastEvent: "corpse",
            corpseNearby: true,
            sources: { gamelog: ts },
          });
        }
        changed = true;
      }
      if (ev.type === "equipment") {
        const fps = /weapon_attach_hand_/i.test(String(ev.port || ""));
        const extra = {
          lastEvent: fps ? "fps-weapon" : "weapon",
          sources: { gamelog: ts },
        };
        if (ev.className) extra.fpsWeapon = ev.className;
        if (ev.itemName && !extra.fpsWeapon) extra.fpsWeapon = ev.itemName;
        if (fps) extra.fpsWeaponPort = ev.port;
        bumpP(ev.handle, ts, extra);
        changed = true;
      }
      if (ev.type === "ship") {
        const geid = ev.playerGEID || ev.actorId || "";
        const via = String(ev.via || "");
        const occupantVia = occupantSourceOk(via);
        let handle = occupantVia ? (ev.handle || (geid ? actorToHandle.get(String(geid)) : "") || "") : "";
        if (!handle && geid && localHandle && occupantVia && !ev.senderHandle) handle = localHandle;
        if (geid && handle && occupantVia) actorToHandle.set(String(geid), handle);
        const extra = {
          className: ev.className || ev.shipClass,
          lastEvent: ev.action === "leave" ? "pilot leave" : (ev.via || "seen"),
          stowed: false,
          senderHandle: ev.senderHandle,
          sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
        };
        if (ev.location) extra.location = ev.location;
        if (ev.shardId) extra.shardId = ev.shardId;
        if (ev.action === "leave" && (handle || ev.handle)) extra.removeOccupant = handle || ev.handle;
        else if (occupantVia && handle) {
          extra.occupant = handle;
          extra.occupantVia = via || "vehicle-control";
        }
        const hullId = ev.entityId || ev.shipId;
        bumpS(hullId, ts, extra);
        if (!historical && occupantVia && handle && ev.action !== "leave") clearLocalFromOtherShips(hullId, handle);
        if (handle && occupantVia) {
          bumpP(handle, ts, {
            playerGEID: geid || "",
            shipId: ev.entityId || ev.shipId || "",
            shipClass: ev.className || ev.shipClass || "",
            lastEvent: ev.via || "ship",
            senderHandle: ev.senderHandle,
            sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
          });
        }
        changed = true;
      }
      if (ev.type === "stow") {
        bumpS(ev.entityId || ev.shipId, ts, {
          lastEvent: "stow",
          stowed: true,
          senderHandle: ev.senderHandle,
          sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
        });
        changed = true;
      }
      if (ev.type === "pilot") {
        const geid = ev.playerGEID || ev.actorId || "";
        const via = String(ev.via || "pilot");
        const occupantVia = occupantSourceOk(via);
        let handle = ev.handle || (geid ? actorToHandle.get(String(ev.actorId || geid)) : "") || "";
        if (!handle && occupantVia && geid && localHandle && !ev.senderHandle) handle = localHandle;
        if (geid && handle && occupantVia) actorToHandle.set(String(geid), handle);
        const pilotExtra = {
          className: ev.shipClass,
          lastEvent: ev.action === "leave" ? "pilot leave" : "pilot",
          sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
        };
        if (ev.action === "leave" && handle) pilotExtra.removeOccupant = handle;
        else if (occupantVia && handle) {
          pilotExtra.occupant = handle;
          pilotExtra.occupantVia = via || "pilot";
        }
        bumpS(ev.shipId, ts, pilotExtra);
        if (!historical && occupantVia && handle && ev.action !== "leave") clearLocalFromOtherShips(ev.shipId, handle);
        if (handle) {
          const inParty = partyEntities.has(String(ev.actorId));
          bumpP(handle, ts, {
            entityId: ev.actorId,
            playerGEID: geid || "",
            shipId: ev.shipId,
            shipClass: ev.shipClass,
            lastEvent: "pilot",
            party: inParty,
            sources: { gamelog: ts },
          });
          if (inParty) bumpS(ev.shipId, ts, { party: true });
        }
        changed = true;
      }
      if (ev.type === "death") {
        actorToHandle.set(String(ev.entityId), ev.handle);
        bumpP(ev.handle, ts, {
          entityId: ev.entityId,
          shipId: ev.shipId,
          shipClass: ev.shipClass,
          lastEvent: "death",
          party: partyEntities.has(String(ev.entityId)),
          sources: { gamelog: ts },
        });
        bumpS(ev.shipId, ts, {
          className: ev.shipClass,
          lastEvent: "death",
          sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
        });
        changed = true;
      }
      if (ev.type === "collision") {
        bumpS(ev.entityId, ts, {
          className: ev.className,
          lastEvent: "collision",
          location: ev.zone,
          sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
        });
        changed = true;
      }
      if (ev.type === "hud" && historical) continue;
      if (ev.type === "hud") {
        observer.ts = ts;
        if (ev.kind === "armistice") {
          observer.armistice = ev.action !== "leave";
        } else if (ev.kind === "jurisdiction") {
          observer.jurisdiction = ev.text || "";
        } else if (ev.kind === "monitored") {
          if (ev.action === "leave") observer.monitoredSeenLeave = true;
          // Binary in-comms flag only after a leave line exists.
          if (observer.monitoredSeenLeave) observer.monitored = ev.action !== "leave";
        }
        changed = true;
      }
      if (stateEv && ev.type === "shard" && realShard(ev.shardId)) {
        if (!observer.shardId) adoptShard(realShard(ev.shardId));
        observer.shardId = realShard(ev.shardId);
        observer.ts = ts;
        changed = true;
      }
      if (ev.type === "dock") {
        if (ev.vehicleId) touchKnownShip(ev.vehicleId, ts, { className: ev.className, lastEvent: "dock" });
        changed = true;
      }
      if (ev.type === "entity-touch") {
        for (const id of ev.entityIds || []) {
          const extra = {
            lastEvent: "entity-touch",
            sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
          };
          if (!touchKnownShip(id, ts, extra) && ev.className) {
            bumpS(id, ts, { className: ev.className, lastEvent: "entity-touch", sources: extra.sources });
          }
        }
        changed = true;
      }
      if (ev.type === "inventory") {
        if (ev.playerGEID && ev.handle) actorToHandle.set(String(ev.playerGEID), ev.handle);
        if (ev.handle) {
          bumpP(ev.handle, ts, {
            lastEvent: ev.via || "inventory",
            playerGEID: ev.playerGEID || "",
            sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
            senderHandle: ev.senderHandle,
          });
        }
        changed = true;
      }
      if (ev.type === "session") {
        if (!historical) {
          if (ev.session) observer.session = ev.session;
          observer.ts = ts;
        }
        if (ev.playerGEID && ev.handle) actorToHandle.set(String(ev.playerGEID), ev.handle);
        const sessionHandle = ev.handle || actorToHandle.get(String(ev.playerGEID || "")) || "";
        if (ev.playerGEID && sessionHandle) actorToHandle.set(String(ev.playerGEID), sessionHandle);
        if (sessionHandle) {
          bumpP(sessionHandle, ts, {
            lastEvent: ev.via || "session",
            playerGEID: ev.playerGEID || "",
            nodeId: ev.nodeId || "",
            sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
            senderHandle: ev.senderHandle,
          });
        }
        changed = true;
      }
      if (ev.type === "vehicles") {
        const handle = ev.handle || actorToHandle.get(String(ev.playerGEID || ""));
        if (handle) {
          bumpP(handle, ts, {
            lastEvent: "vehicles",
            playerGEID: ev.playerGEID || "",
            location: ev.locationId || ev.location || "",
            sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
            senderHandle: ev.senderHandle,
          });
        }
        changed = true;
      }
      if (ev.type === "location") {
        if (!historical) {
          observer.ts = ts;
          const via = String(ev.via || "");
          // NOT AUTH quantum arrival is another ship's jump. Never treat it as
          // your place, including before the first local location event.
          const foreignQt = via === "qt-arrived" && ev.authority === false;
          if (!foreignQt && (ev.location || ev.text)) {
            observer.jurisdiction = ev.location || ev.text || observer.jurisdiction;
          }
          // a place with no player named (ATC comms, QT route start) is
          // where you are: show it on your own row if you are listed.
          const here = ev.location || ev.text || "";
          if (!ev.handle && !ev.senderHandle && SELF_LOCATION_VIAS.has(via) && here) {
            selfAndShip(ts, { lastEvent: via || "location", location: here, sources: { gamelog: ts } });
          }
          // Quantum travel start: your place (and your ship's) is no longer current.
          if (!ev.handle && !ev.senderHandle && QT_START_VIAS.has(via)) {
            const dest = via === "qt-route" ? here : (ev.destination || "");
            selfAndShip(ts, { lastEvent: "quantum", quantumTo: dest });
          }
          if (!ev.handle && !ev.senderHandle && via === "qt-arrived") {
            const place = LocationNames.isUsablePlace(here) ? here : "";
            // NOT AUTH = this client is not the authority for that ship, so
            // it is not your piloted jump. Do not move your own row.
            if (ev.authority === false) {
              if (ev.entityId && place) {
                bumpShip(ev.entityId, ts, {
                  lastEvent: "quantum arrived",
                  location: place,
                  className: ev.className || ev.shipClass || "",
                  sources: { gamelog: ts },
                }, ev);
              }
            } else {
              selfAndShip(ts, { lastEvent: "quantum arrived", location: place });
            }
          }
        }
        // a location line naming a player only by game id.
        if (!ev.handle && ev.playerGEID && !ev.senderHandle) {
          const named = actorToHandle.get(String(ev.playerGEID));
          if (named && (ev.location || ev.text)) {
            bumpP(named, ts, { lastEvent: ev.via || "location", location: ev.location || ev.text, sources: { gamelog: ts } });
          }
        }
        if (ev.handle) {
          bumpP(ev.handle, ts, {
            lastEvent: ev.via || "location",
            location: ev.location || ev.text || "",
            sources: ev.senderHandle ? { [String(ev.senderHandle).toLowerCase()]: ts } : { gamelog: ts },
            senderHandle: ev.senderHandle,
          });
        }
        changed = true;
      }
      // kill / ship destruction zones place the people and ship involved.
      if ((ev.type === "kill" || ev.type === "vehicle-destruction") && ev.zone) {
        const place = zonePlace(ev.zone);
        const who = ev.type === "kill" ? [ev.victim, ev.killer] : [ev.driver, ev.causer];
        for (const h of who) {
          if (h && players.has(String(h).toLowerCase())) {
            bumpP(h, ts, { lastEvent: ev.type, location: place, sources: { gamelog: ts } });
          }
        }
        if (ev.type === "vehicle-destruction" && ev.vehicleId && ships.has(String(ev.vehicleId))) {
          bumpS(ev.vehicleId, ts, { lastEvent: "vehicle-destruction", location: ev.zone && /^[A-Z]{3,5}_/.test(ev.zone) && /_\d{6,}$/.test(ev.zone) ? "" : place, sources: { gamelog: ts } });
        }
        changed = true;
      }
      // ship retrieved at a hangar / landing area (ASOP).
      if (ev.type === "asop" && ev.vehicleId && ev.landingArea && !historical) {
        const area = String(ev.landingArea).replace(/^[A-Za-z0-9_-]+'s\s*/, "").trim() || "Hangar";
        asopLocations.set(String(ev.vehicleId), area);
        if (ships.has(String(ev.vehicleId))) {
          bumpS(ev.vehicleId, ts, { lastEvent: "asop", location: area, sources: { gamelog: ts } });
        }
        changed = true;
      }
      if (ev.type === "disconnect" && historical) continue;
      if (ev.type === "disconnect") {
        if (ev.session) observer.session = ev.session;
        observer.ts = ts;
        const handle = ev.handle || "";
        const isLocal = localHandle && handle
          && handle.toLowerCase() === String(localHandle).toLowerCase();
        if (isLocal && !(ev.senderHandle && ev.source === "intel-stream")) {
          observer.shardId = "";
          observer.session = ev.session || observer.session;
        }
        changed = true;
      }
    }
    if (syncSelfParty()) changed = true;
    if (players.size > PLAYERS_MAX || ships.size > SHIPS_MAX) {
      if (pruneBook(Date.now())) changed = true;
    } else {
      pruneAuxMaps();
    }
    if (changed) persist();
    return changed;
  }

  function clear() {
    control.clear();
    area.clear();
    partyRoster.clear();
    partyActive = false;
    partyEpochAt = 0;
    partyLeaderHandle = "";
    players.clear();
    ships.clear();
    actorToHandle.clear();
    partyEntities.clear();
    ignored.clear();
    dismissed.clear();
    hitLedger.clear();
    pinned.clear();
    observer = emptyObserver();
    localHandle = "";
    persist();
  }


  const CONTACT_TYPES = new Set([
    "party-state",
    "player", "local", "actor", "party", "ship", "stow", "pilot", "death",
    "collision", "loot", "equipment", "inventory", "session", "vehicles", "location",
    "associate", "unmap", "party-ship", "hostile", "asop", "kill", "vehicle-destruction",
  ]);

  function shownList(falloffMs, now, filters) {
    const clock = now == null ? Date.now() : now;
    let rows = list(falloffMs, clock);
    const partyOnly = Boolean(filters && filters.partyOnly);
    const hideParty = Boolean(filters && filters.hideParty);
    if (partyOnly) rows = rows.filter((row) => row.party);
    if (hideParty) rows = rows.filter((row) => !row.party);
    return rows;
  }

  function formatSnapshot(rows) {
    const players = [];
    const ships = [];
    for (const row of rows || []) {
      if (row.kind === "ship") {
        ships.push({
          kind: "ship",
          entityId: row.entityId || "",
          shipClass: row.className || row.classLabel || "",
          lastSeenAt: row.lastSeenAt || 0,
          shown: true,
          hidden: false,
          occupants: row.occupants || [],
        });
      } else {
        players.push({
          kind: "player",
          handle: row.handle || "",
          entityId: row.entityId || row.playerGEID || "",
          shipClass: row.shipClass || row.shipClassLabel || "",
          shipId: row.shipId || "",
          lastSeenAt: row.lastSeenAt || 0,
          shown: true,
          hidden: false,
          party: Boolean(row.party),
        });
      }
    }
    return { players, ships };
  }

  function skipReason(ev, ctx) {
    if (!ev || !ev.type) return "not-ingested";
    if (ev.via === "tail-keep" || ev.ruleId === "local-keep") {
      const handle = String(ev.handle || "").toLowerCase();
      if (handle && ctx.shown.some((r) => String(r.handle || "").toLowerCase() === handle)) return "";
      return "local-keep-only";
    }
    if (!CONTACT_TYPES.has(ev.type)) return "not-ingested";
    if (ev.type === "ship" || ev.type === "stow" || ev.type === "pilot" || ev.type === "collision") {
      const id = String(ev.entityId || ev.shipId || "").trim();
      if (!id) return "not-ingested";
      const row = ctx.ships.get(id);
      if (!row) return "not-ingested";
      if (ctx.ignored.has(ContactModel.rowKey(row))) return "ignored";
      if (ctx.shownKeys.has(ContactModel.rowKey(row))) return "";
      if (ctx.partyOnly && !row.party) return "party-only-filter";
      if (ctx.hideParty && row.party) return "party-only-filter";
      if (row.stowed && ctx.hideStowed) return "stowed-hide";
      const last = Number(row.lastSeenAt) || 0;
      if (Number(ctx.now) - last > Number(ctx.falloffMs || 0) && Number(ctx.falloffMs || 0) > 0) return "fall-off-hide";
      return "not-ingested";
    }
    const handle = String(ev.handle || "").trim();
    if (!handle) return "missing-handle";
    const row = ctx.players.get(handle.toLowerCase());
    if (!row) return "not-ingested";
    if (ctx.ignored.has(ContactModel.rowKey(row))) return "ignored";
    if (ctx.shownKeys.has(ContactModel.rowKey(row))) return "";
    if (ctx.partyOnly && !row.party) return "party-only-filter";
    if (ctx.hideParty && row.party) return "party-only-filter";
    const last = Number(row.lastSeenAt) || 0;
    if (Number(ctx.now) - last > Number(ctx.falloffMs || 0) && Number(ctx.falloffMs || 0) > 0) return "fall-off-hide";
    return "not-ingested";
  }

  function telemetrySnapshot(falloffMs, now, filters) {
    const clock = now == null ? Date.now() : now;
    const shown = shownList(falloffMs, clock, filters);
    const shownKeys = new Set(shown.map((row) => ContactModel.rowKey(row)));
    const snap = formatSnapshot(shown);
    for (const row of players.values()) {
      const key = ContactModel.rowKey(row);
      if (shownKeys.has(key)) continue;
      snap.players.push({
        kind: "player",
        handle: row.handle || "",
        entityId: row.entityId || row.playerGEID || "",
        shipClass: row.shipClass || "",
        shipId: row.shipId || "",
        lastSeenAt: row.lastSeenAt || 0,
        shown: false,
        hidden: true,
        party: Boolean(row.party),
      });
    }
    for (const row of ships.values()) {
      const key = ContactModel.rowKey(row);
      if (shownKeys.has(key)) continue;
      snap.ships.push({
        kind: "ship",
        entityId: row.entityId || "",
        shipClass: row.className || row.classLabel || "",
        lastSeenAt: row.lastSeenAt || 0,
        shown: false,
        hidden: true,
        occupants: row.occupants || [],
      });
    }
    return snap;
  }

  function ingestAndExplain(events, opts) {
    const now = (opts && opts.now) != null ? opts.now : Date.now();
    const falloffMs = (opts && opts.falloffMs) != null ? opts.falloffMs : 15 * 60 * 1000;
    const filters = {
      partyOnly: Boolean(opts && opts.partyOnly),
      hideParty: Boolean(opts && opts.hideParty),
      hideStowed: Boolean(opts && (opts.hideStowed || hideStowedShips)),
    };
    const before = shownList(falloffMs, now, filters);
    const beforeKeys = before.map((row) => ContactModel.rowKey(row)).join("|");
    const changed = ingest(events, now);
    const shown = shownList(falloffMs, now, filters);
    const afterKeys = shown.map((row) => ContactModel.rowKey(row)).join("|");
    const shownKeys = new Set(shown.map((row) => ContactModel.rowKey(row)));
    const ctx = {
      shown,
      shownKeys,
      falloffMs,
      now,
      partyOnly: filters.partyOnly,
      hideParty: filters.hideParty,
      hideStowed: filters.hideStowed,
      players,
      ships,
      ignored,
    };
    const skips = [];
    for (const ev of events || []) {
      const reason = skipReason(ev, ctx);
      if (!reason) continue;
      skips.push({
        reason,
        eventType: ev.type || "",
        ruleId: ev.ruleId || "",
        handle: ev.handle || "",
        entityId: ev.entityId || ev.shipId || "",
      });
    }
    const snapshotChanged = beforeKeys !== afterKeys;
    return {
      changed: Boolean(changed),
      snapshot: snapshotChanged ? telemetrySnapshot(falloffMs, now, filters) : null,
      skips,
    };
  }

  function playerHasUserEdits(key, row) {
    const handle = String((row && row.handle) || key || "").toLowerCase();
    const rowK = ContactModel.rowKey(row) || `player:${handle}`;
    if (ignored.has(rowK) || dismissed.has(rowK) || ignored.has(handle) || dismissed.has(handle)) return true;
    const linked = handleToShips.get(handle);
    if (linked && linked.size) return true;
    if (row && (row.notes || row.note || row.tags || row.reputation != null || row.mappedOnly)) return true;
    return false;
  }

  function playerProtected(key, row) {
    if (!row) return false;
    const handle = String(row.handle || key || "").toLowerCase();
    if (localHandle && handle === String(localHandle).toLowerCase()) return true;
    const rowK = ContactModel.rowKey(row);
    if (pinned.has(handle) || pinned.has(key) || (rowK && pinned.has(rowK))) return true;
    if (row.party) return true;
    if (hostileHandles.has(handle)) return true;
    if (playerHasUserEdits(handle, row)) return true;
    return false;
  }

  function shipProtected(id, row) {
    const sid = String(id);
    if (partyShips.has(sid) || hostileShips.has(sid)) return true;
    if (row && row.party) return true;
    if (pairColors.has(sid)) return true;
    const occupants = shipPlayers.get(sid);
    if (occupants && occupants.size) return true;
    const rowK = ContactModel.rowKey(row) || `ship:${sid}`;
    if (ignored.has(rowK) || dismissed.has(rowK)) return true;
    if (row && (row.notes || row.note)) return true;
    return false;
  }

  function pruneAuxMaps() {
    trimMap(hitLedger, HIT_LEDGER_MAX);
    trimMap(asopLocations, ASOP_MAX);
    trimMap(streamCounts, STREAM_COUNTS_MAX);
    if (actorToHandle.size > ACTOR_MAX) {
      for (const [geid, handle] of actorToHandle) {
        if (!players.has(String(handle || "").toLowerCase())) actorToHandle.delete(geid);
      }
      trimMap(actorToHandle, ACTOR_MAX);
    }
  }

  function lastSeenAge(row) {
    const at = Number(row && row.lastSeenAt);
    return Number.isFinite(at) && at > 0 ? at : Number.POSITIVE_INFINITY;
  }

  function pruneBook(now) {
    const t = Number(now) || Date.now();
    // No TTL delete: missing lastSeenAt is not expired. Evict only just
    // enough unprotected rows to get back under the cap.
    const droppedPlayers = trimMapByAge(players, {
      now: t,
      max: PLAYERS_MAX,
      ageOf: lastSeenAge,
      keep: playerProtected,
    });
    const droppedShips = trimMapByAge(ships, {
      now: t,
      max: SHIPS_MAX,
      ageOf: lastSeenAge,
      keep: shipProtected,
    });
    pruneAuxMaps();
    return droppedPlayers + droppedShips;
  }

  function prune(falloffMs, now) {
    // Fall-off is display-only. list() hides stale rows; the book keeps them
    // unless a flood is over the cap, in which case only unused rows go.
    const n = pruneBook(now);
    if (n) persist();
    return n > 0;
  }

  load();

  /**
 * 0.1.119 no re-sharing: true when everything we know about this contact came
 * from other users' shares (no own source). Used to strip shared-derived
 * fields from associations before they leave.
 */
  function isShareOnly(ref) {
    const r = ref || {};
    const recs = [];
    if (r.handle) { const p = players.get(String(r.handle).trim().toLowerCase()); if (p) recs.push(p); }
    if (r.entityId) { const sh = ships.get(String(r.entityId).trim()); if (sh) recs.push(sh); }
    if (!recs.length) return false;
    return recs.every((rec) => {
      const tags = Object.keys(rec.provenance || {}).filter((t) => t !== "Association" && t !== "Lookup");
      if (tags.length) return tags.every((t) => t.includes(":"));
      const shared = Object.keys(rec.sharedBy || {});
      if (!shared.length) return false;
      return Object.keys(rec.sources || {}).every((k) => shared.includes(k));
    });
  }

  function classIsShareSourced(entityId) {
    const row = ships.get(String(entityId || "").trim());
    if (!row || !(row.className || row.classLabel)) return false;
    // Fail closed: missing classSource (pre-0.1.134 books) is not first-hand.
    return !classSourceIsLocal(row.classSource);
  }

  return {
    areaIntel: () => ({ ...area.snapshot(), party: partySummary() }),
    partySummary,
    clearParty,
    learnGeid,
    handleForGeid,
    identityStats,
    geidSeenCount: () => geidSeen.size,
    flush, list, seen, ingest, ingestAndExplain, seedShardFromLiveHistory, isShareOnly, classIsShareSourced, telemetrySnapshot, shownList, clear, prune, load, ignoreKey, dismissKey, evidenceFor, togglePin, isPinned, setOptions,
    associate: rememberAssoc,
    unmapHandle,
    unmapHandleFromShip,
    unmapAllForHandle,
    unmapAllOnShip,
    togglePartyShip,
    toggleHostile,
    associatedHandles,
    associatedShips,
    associationMeta: () => Array.from(assocMeta.values()).map((m) => ({ ...m })),
    lastAppliedAssoc: () => lastAppliedAssoc.slice(),
    pairColor,
    groupColorFor,
    setPairColor,
    streamEventCounts: () => Object.fromEntries(streamCounts),
    ignoredKeys: () => Array.from(ignored),
    dismissedKeys: () => Array.from(dismissed),
    pinnedKeys: () => Array.from(pinned),
    observer: () => observer,
    shipById: (entityId) => {
      const id = String(entityId || "").trim();
      const row = id ? ships.get(id) : null;
      if (!row) return null;
      return {
        className: row.className || "",
        classLabel: row.classLabel || "",
        classSource: row.classSource || "",
        occupants: Array.isArray(row.occupants) ? row.occupants.slice(0, 12) : [],
        associated: associatedHandles(id),
        location: row.location || "",
      };
    },
    playerByHandle: (handle) => {
      const row = players.get(String(handle || "").trim().toLowerCase());
      if (!row) return null;
      return {
        handle: row.handle || "",
        shipClass: row.shipClass || "",
        shipId: row.shipId || "",
        location: row.location || "",
        party: Boolean(row.party),
      };
    },
    narrativeFacts: () => {
      const outShips = {};
      for (const [id, row] of ships) {
        outShips[id] = {
          className: row.className || "",
          classLabel: row.classLabel || "",
          occupants: Array.isArray(row.occupants) ? row.occupants.slice(0, 12) : [],
          associated: associatedHandles(id),
          location: row.location || "",
        };
      }
      const outPlayers = {};
      for (const [key, row] of players) {
        outPlayers[key] = {
          handle: row.handle || "",
          shipClass: row.shipClass || "",
          shipId: row.shipId || "",
          location: row.location || "",
        };
      }
      const me = localHandle ? players.get(String(localHandle).toLowerCase()) : null;
      return {
        ships: outShips,
        players: outPlayers,
        lastPlace: (me && me.location) || observer.jurisdiction || "",
        shardId: observer.shardId || "",
        localHandle: localHandle || "",
      };
    },
    snapshot: () => ({
      localHandle,
      shardId: observer.shardId || "",
      players: players.size,
      ships: ships.size,
    }),
  };
}

module.exports = {
  createContactBook,
  ASSOC_SHIP_ID_RE,
  SHARED_LINKS_PER_SENDER,
  SHARED_LINK_TTL_MS,
  SHARED_ASSOC_INGEST_CAP,
  PLAYERS_MAX,
  SHIPS_MAX,
  OWNER_LOCAL,
  SHARED_OWNER_PREFIX,
  isValidAssocShipId,
  isSharedAssocEv,
  isSharedOwner,
  isReservedHandle,
  sharedOwnerKey,
  migrateAssocOwner,
  sanitizeAssocExtra,
};
