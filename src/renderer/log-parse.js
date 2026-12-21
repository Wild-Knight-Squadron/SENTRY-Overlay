// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Parse Star Citizen Game.log lines into intel events.
 * Electron-free so node can unit-test it.
 * Parsepack: compile RegExp from JSON rules. Never eval / new Function.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LogParse = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const MAX_AGE_MS = 15 * 60 * 1000;
  const VEHICLE_TTL_MS = 90 * 60 * 1000;
  const INVENTORY_TTL_MS = 20 * 60 * 1000;
  const NIL_UUID_RE = /^00000000-0000-/i;
  const UINT32_SENTINEL = "4294967295";
  const SEED_HASH_ID = "seed-0.1.54";

  function parseTs(line) {
    const m = String(line || "").match(/^<([^>]+)>/);
    if (!m) return Date.now();
    const t = Date.parse(m[1]);
    return Number.isNaN(t) ? Date.now() : t;
  }

  function shipClass(raw) {
    return String(raw || "").replace(/_\d{12}$/, "");
  }

  function isFresh(ts, now) {
    const t = Number(ts);
    if (!Number.isFinite(t)) return false;
    return (Number(now) - t) <= MAX_AGE_MS;
  }

  function hashText(value) {
    let h = 5381;
    const s = String(value || "");
    for (let i = 0; i < s.length; i += 1) h = ((h << 5) + h) + s.charCodeAt(i);
    return (h >>> 0).toString(16);
  }

  function unknownFingerprint(line) {
    const body = String(line || "")
      .replace(/^<[^>]+>\s*/, "")
      .replace(/\b\d+\b/g, "#")
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "#uuid");
    const tag = (body.match(/<([^>]+)>/) || [])[1] || body.slice(0, 80);
    return `${hashText(body)}:${String(tag).slice(0, 64)}`;
  }

  function validId(value, hint) {
    const s = String(value == null ? "" : value).trim();
    if (!s) return false;
    if (s === UINT32_SENTINEL) return false;
    if (s === "200000000001") return false;
    if (/^0+$/.test(s)) return false;
    if (NIL_UUID_RE.test(s)) return false;
    if (/classCrc/i.test(String(hint || ""))) return false;
    return true;
  }

  const GENERIC_HANDLE_TAGS = new Set([
    "capacity", "dependentrequest", "item", "playerid", "shopid", "kioskid",
    "entityid", "user", "player", "time", "vehicletransportmanager_rear",
    "handle", "actor", "zone", "entity", "inventory", "unknown", "request",
    "notification", "token", "access", "granted", "status", "port", "type",
    "name", "class", "id", "location", "session", "node", "map", "host",
    "owner", "parent", "child", "count", "size", "index", "value", "state",
    "accountid", "geid", "npc",
  ]);

  // 0.1.98: field names,
  // ids, key=value tokens, GUIDs, numbers and engine entity names are never handles.
  // RSI handles: 3-60 chars, letters/digits/_/-, starting with a letter or digit.
  const HANDLE_DENY = new Set([
    "ownerid", "missionid", "objectiveid", "trackedentityid", "markerid", "parentid", "childid",
    "zoneid", "shardid", "sessionid", "requestid", "locationid", "containerid", "itemid",
    "vehicleid", "shipid", "playergeid", "clientid", "serverid", "channelid", "groupid",
    "partyid", "inviteid", "invitationid", "contractid", "instanceid", "nodeid", "portid",
    "guid", "uuid", "crc", "hash", "key", "flags", "true", "false", "null", "none", "nil",
    "undefined", "nan", "unknown", "default", "local", "client", "server", "notice", "error",
    "warning", "info", "debug", "team", "missions", "comms", "social", "network", "entity",
    "entitysystem", "transport", "party", "member", "members", "leader", "group", "invite",
    "invitation", "marker", "objective", "mission", "contract", "pending", "landing",
    "destination", "route", "target", "source", "sender", "receiver", "action", "next",
    "startfade", "remove", "added", "queue", "you", "your", "the", "and", "has", "joined",
    "left", "new", "system", "admin", "anonymous", "nobody", "someone", "everyone",
  ]);
  // camelCase / PascalCase field names that end like a key: ownerId, TrackedEntityId, missionGUID
  const FIELD_NAME_RE = /^(?:[a-z]+|[A-Z][a-z]+)(?:[A-Z][a-z0-9]*)*(?:Id|ID|Ids|IDs|Guid|GUID|Uuid|UUID|Geid|GEID|Crc|CRC|Hash|Key|Index|Idx)$/;
  // Engine entity instance names: PartyMemberMarker_862177180321, Foo_Bar_123456789
  const ENTITY_INSTANCE_RE = /_\d{6,}$/;
  // 0.1.129 (FP "m_svLinkedLocationManagerId"): C++ member variables the game
  // prints as name[id] ("m_" + camelCase, e.g. m_svLinkedLocationManagerId[<id>]).
  // A one-letter prefix is stripped before the field-name check so m_fooId is out too.
  const MEMBER_VAR_RE = /^m_[a-z]+[A-Za-z0-9]*[A-Z]/;
  const PREFIXED_FIELD_RE = /^[a-z]_(.+)$/;
  const ENGINE_PREFIX_RE = /^(?:PartyMemberMarker|MissionObjectiveMarker|UnattendedVehicleMarker|ObjectiveMarker|StreamingSOC|ObjectContainer|LoadingPlatform|ATC_|Shared_|PU_|Bed_|elev_|hangar|CGF|LandingArea|SCItem|Item_|Door_|Vehicle_|Ship_|Seat_|Modifier)/i;
  // wreck/salvage/pipe/debris/Null_ stay on owner-removed and
  // presence-handle (including shared). Bed_ is also in the general list
  // (0.1.98) so Player[Bed_…] and every contact/upload path reject it.
  const OWNER_REMOVED_PREFIX_RE = /^(?:Wreckage_|Salvage_|Debris_|Pipes_|Bed_|Null_)/i;
  // Prop instance: 3+ underscore parts ending in -NNN (Wreckage_Pipes_Medium_06-266).
  // 3+ digits so SynthAce_Spades-77 is not treated as a prop.
  const PROP_INSTANCE_RE = /^(?:[A-Za-z0-9]+_){2,}[A-Za-z0-9-]*-\d{3,}$/;

  function looksLikeHexBlob(raw) {
    const s = String(raw || "");
    return s.length >= 12 && /^[0-9a-f]+$/i.test(s) && /\d/.test(s);
  }

  function isPlausibleHandle(name) {
    const raw = String(name || "").trim();
    if (!raw || raw.length < 3 || raw.length > 60) return false;
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(raw)) return false;
    if (!/[A-Za-z]/.test(raw)) return false; // numeric-only
    if (looksLikeHexBlob(raw)) return false; // hex blobs (12+)
    if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(raw)) return false; // GUID fragments
    if (/^[A-Z]{3,5}_[A-Z0-9]/.test(raw)) return false; // ship/item classes (AEGS_Gladius), not ABCDE_lowercase handles
    const low = raw.toLowerCase();
    if (GENERIC_HANDLE_TAGS.has(low) || HANDLE_DENY.has(low)) return false;
    if (FIELD_NAME_RE.test(raw)) return false;
    if (MEMBER_VAR_RE.test(raw)) return false;
    const pre = PREFIXED_FIELD_RE.exec(raw);
    if (pre && FIELD_NAME_RE.test(pre[1])) return false;
    if (ENTITY_INSTANCE_RE.test(raw)) return false;
    if (ENGINE_PREFIX_RE.test(raw)) return false;
    if (/^vehicletransportmanager/i.test(raw)) return false;
    return true;
  }

  function isJunkEntityName(name) {
    const raw = String(name || "").trim();
    if (!raw) return true;
    if (/^UnattendedVehicleMarker/i.test(raw)) return true;
    if (/^StreamingSOC_/i.test(raw)) return true;
    if (/ObjectContainer/i.test(raw)) return true;
    if (/^elev_/i.test(raw)) return true;
    if (/hangar/i.test(raw)) return true;
    return false;
  }

  function isPropInstanceName(name) {
    return PROP_INSTANCE_RE.test(String(name || "").trim());
  }

  function isIngestiblePlayerName(name) {
    return isPlausibleHandle(name) && !isJunkEntityName(name);
  }

  // OnOwnerRemoved / entity-attachment names only. The -NNN shape is common
  // on wreck/bed props and almost never a citizen handle.
  function isOwnerRemovedPlayerName(name) {
    const raw = String(name || "").trim();
    if (!isIngestiblePlayerName(raw)) return false;
    if (OWNER_REMOVED_PREFIX_RE.test(raw)) return false;
    if (isPropInstanceName(raw)) return false;
    return true;
  }

  function isOwnerRemovedLine(text, ev) {
    const t = String(text || "");
    if (/<CEntity::OnOwnerRemoved/i.test(t)) return true;
    if (/ENTITY ATTACHMENT/i.test(t) && /\bname\s*=/i.test(t)) return true;
    const rule = String((ev && ev.ruleId) || "");
    const via = String((ev && ev.via) || "");
    return /owner-removed/i.test(rule) || /owner-removed/i.test(via);
  }

  function firstOwnerRemovedName(text) {
    const m = String(text || "").match(/\bid\s*=\s*\d+\s+name\s*=\s*(\S+)/i);
    return m ? m[1] : "";
  }

  function isPresenceHandleEvent(ev) {
    const via = String((ev && ev.via) || "");
    const rule = String((ev && ev.ruleId) || (ev && ev.rule_id) || "");
    if (/presence-handle/i.test(via) || /presence-handle/i.test(rule)) return true;
    if (/presence-player/i.test(rule)) return true;
    if (/^(player-tag|handle-tag|inventory)$/i.test(via)) return true;
    return false;
  }

  // Contacts book + upload filter. Strict owner-removed prefixes/prop-shape apply to
  // owner-removed and presence-handle only (local or shared). Other shared
  // kinds (party, chat, quantum peers, ship links, pilot) use the general
  // check so salvage_synthqueen / Debris_SynthDan still become contacts.
  function isAcceptablePlayerName(name, ev) {
    const raw = String(name || "").trim();
    if (!raw) return false;
    const line = ev && (ev.sourceLine || ev.line || ev.source_line) || "";
    if (isOwnerRemovedLine(line, ev) || isPresenceHandleEvent(ev)) {
      return isOwnerRemovedPlayerName(raw);
    }
    return isIngestiblePlayerName(raw);
  }

  function keepParsedPlayer(ev, text) {
    if (!ev || ev.type !== "player") return true;
    const handle = String(ev.handle || "").trim();
    if (!handle) return true;
    if (isOwnerRemovedLine(text, ev)) {
      const first = firstOwnerRemovedName(text);
      if (first && handle.toLowerCase() !== first.toLowerCase()) return false;
      return isOwnerRemovedPlayerName(handle);
    }
    const rule = String(ev.ruleId || "");
    if (/^parse:/i.test(rule) || /^intel:/i.test(rule)) return isAcceptablePlayerName(handle, ev);
    return true;
  }

  function isOccupantVia(ev) {
    const via = String((ev && ev.via) || "").toLowerCase();
    return via === "vehicle-control" || via === "pilot" || via === "ship-channel" || via === "channel-join";
  }

  function isPresenceShipMention(ev) {
    const via = String((ev && ev.via) || "").toLowerCase();
    const rule = String((ev && ev.ruleId) || "");
    if (via === "class-id" || via === "presence") return true;
    if (/^presence-ship/.test(rule)) return true;
    if (rule === "ship-bracket" || rule === "ship-hull") return true;
    return false;
  }

  // 0.1.104 (FP report ): ship components are not ships. RADR_Display inside
  // RSI_Mantis_Seat_Pilot came from "Failed to attach to itemport" and ship-hull
  // counted it as a hull.
  const SHIP_COMPONENT_RE = /MISSION_|DockingTube|_Seat|Seat_|_MFD|Display|Screen|Turret|Radar|Scanner|Shield|Cooler|PowerPlant|QuantumDrive|Thruster|Weapon|Missile|Rack|Ammo|Door|Panel|Console|Controller|Elevator|Ladder|Bed_|Locker|Cargo|Interior|_Int_|Paint|Livery/i;
  const SHIP_COMPONENT_PREFIX_RE = /^(?:RADR|SCItem|SEAT|DISP|TURR|MRCK|MISL|COOL|POWR|QDRV|SHLD|WEPN|GATS|BEHR|KLWE|AMRS|APAR|HRST|MXOX|PRAR|JOKR|NONE|LGHT|DOOR|CONT|CARG|UTIL|FLAR|CNTR|INTR|EXTR|MOBI|CTRL|BTTN|MFD)_/i;
  function isShipComponentClass(value) {
    const cls = String(value || "").trim();
    if (!cls) return false;
    if (SHIP_COMPONENT_PREFIX_RE.test(cls)) return true;
    return SHIP_COMPONENT_RE.test(cls);
  }
  // Itemport / attachment lines name items hanging off a ship, never the hull itself.
  function isItemportLine(text) {
    return /Failed to attach to itemport|ItemportId:|\bParent(?:Class)?:\s|<Failed attachment>|ENTITY ATTACHMENT/i.test(String(text || ""));
  }

  function namedHullClass(value) {
    const cls = String(value || "").trim();
    if (!cls) return "";
    if (isShipComponentClass(cls)) return "";
    if (!/^[A-Z]{3,5}_[A-Za-z]/.test(cls)) return "";
    return cls;
  }

  const QT_DEST_TTL_MS = 15 * 60 * 1000;
  const MAX_PARSE_LINE = 8 * 1024;
  const SHIP_BRACKET_RE = /\b([A-Z]{3,8}[A-Z0-9]{0,24}_[A-Za-z0-9]{1,40}(?:_[A-Za-z0-9]{1,40}){0,8})_(\d{12})\[(\d{1,20})\]/;
  const SHIP_BRACKET_G_RE = /\b([A-Z]{3,8}[A-Z0-9]{0,24}_[A-Za-z0-9]{1,40}(?:_[A-Za-z0-9]{1,40}){0,8})_(\d{12})\[(\d{1,20})\]/g;
  const GENERIC_QT_DEST_RE = /^(?:final\s*)?destination\b/i;
  const PLACE_DENY_RE = /^(team(?:[_\s].*)?|cl|notice|error|warning|item|navigation|quantum|travel|auth|cgp\d*|missions?|comms|network|entity|destination|route|target)$/i;
  const PLACE_CHARS_RE = /^[\p{L}][\p{L}\p{N} _.'/(),:-]{0,63}$/u;

  function capParseText(text) {
    const s = String(text == null ? "" : text);
    if (s.length <= MAX_PARSE_LINE) return s;
    return s.slice(0, MAX_PARSE_LINE);
  }

  // Places that can be shown or stored. Rejects "final destination" and raw
  // Game.log leftovers (tags, pipes, class names, long ids). Allows real
  // place punctuation and Unicode letters (Montréal, Seraphim Station (Crusader)).
  function isUsablePlace(value) {
    const s = String(value == null ? "" : value).trim();
    if (!s || s.length > 64) return false;
    if (GENERIC_QT_DEST_RE.test(s)) return false;
    if (PLACE_DENY_RE.test(s)) return false;
    if (/[\[\]|><{}]|::/.test(s)) return false;
    if (/\b\d{9,}\b/.test(s)) return false;
    if (/\bNOT\s+AUTH\b|\bCSCItem\b/i.test(s)) return false;
    if (!PLACE_CHARS_RE.test(s)) return false;
    return true;
  }

  function usablePlace(value) {
    const s = String(value == null ? "" : value).trim();
    return isUsablePlace(s) ? s : "";
  }

  function parseQtAuthority(text) {
    const t = String(text || "");
    if (/\bNOT\s+AUTH\b/i.test(t) || /HasAuthority:\s*0\b/i.test(t)) return false;
    if (/(?:^|[\s|])AUTH(?:\s|\||$)/i.test(t) || /HasAuthority:\s*1\b/i.test(t)) return true;
    return null;
  }

  function parseQtShip(text) {
    const t = String(text || "");
    const spaced = t.match(/\b([A-Z]{3,5})\s+([A-Za-z][A-Za-z0-9]*(?:\s+[A-Za-z][A-Za-z0-9]*){0,5})\s+(\d{9,15})\[(\d{9,15})\]/);
    if (spaced && spaced[3] === spaced[4]) {
      const className = `${spaced[1]}_${spaced[2].trim().replace(/\s+/g, "_")}`;
      if (!isShipComponentClass(className)) return { className, geid: spaced[3] };
    }
    const underscored = t.match(/\b([A-Z]{3,5}_[A-Za-z][A-Za-z0-9_]*)_(\d{9,15})\[(\d{9,15})\]/);
    if (underscored && underscored[2] === underscored[3] && !isShipComponentClass(underscored[1])) {
      return { className: underscored[1], geid: underscored[2] };
    }
    const bare = t.match(/\b([A-Z]{3,5}_[A-Za-z][A-Za-z0-9_]*)_(\d{9,15})\b/);
    if (bare && !isShipComponentClass(bare[1])) return { className: bare[1], geid: bare[2] };
    return { className: "", geid: "" };
  }

  function extractQtDest(text) {
    const t = capParseText(text);
    const tagged = t.match(/destination\[([^\]\s]{1,64})\]/i)
      || t.match(/\bdestination\s{0,8}[:=]\s{0,8}([\p{L}][\p{L}\p{N} _.'/(),:-]{0,63})/iu)
      || t.match(/\bdestination\s{1,8}([\p{L}][\p{L}\p{N} _.'/(),:-]{0,63})(?=$|[.;|\]])/iu);
    if (tagged) {
      const dest = usablePlace(tagged[1]);
      if (dest) return dest;
    }
    const at = t.match(/\b(?:arrived\s{0,8})?at[:\s]{1,8}([\p{L}][\p{L}\p{N} _.'/(),:-]{0,63})(?=$|[.;|\]])/iu);
    if (at) {
      const dest = usablePlace(at[1]);
      if (dest) return dest;
    }
    return "";
  }

  function clearQtRoute(ctx, all) {
    if (!ctx) return;
    ctx.lastQtDest = "";
    ctx.lastQtDestAt = 0;
    if (!all || !ctx.narrativeIds) return;
    for (const key of Array.from(ctx.narrativeIds.keys())) {
      if (String(key).startsWith("qt-dest:")) ctx.narrativeIds.delete(key);
    }
  }

  function rememberQtDest(ctx, dest, geid, ts, opts) {
    if (!ctx) return;
    const place = usablePlace(dest);
    if (!place) return;
    const local = !opts || opts.local !== false;
    if (local) {
      ctx.lastQtDest = place;
      ctx.lastQtDestAt = Number(ts) || Date.now();
    }
    if (validId(geid, "vehicle")) {
      rememberNarrativeId(ctx, "qt-dest", geid, { destination: place }, QT_DEST_TTL_MS, ts);
    }
  }

  function localRouteDest(ctx, ts) {
    if (!ctx) return "";
    const place = usablePlace(ctx.lastQtDest);
    if (!place) return "";
    const at = Number(ctx.lastQtDestAt) || 0;
    const now = Number(ts) || Date.now();
    if (!at || now - at > QT_DEST_TTL_MS) {
      ctx.lastQtDest = "";
      ctx.lastQtDestAt = 0;
      return "";
    }
    return place;
  }

  function recallQtDest(ctx, geid, ts, useLocalRoute) {
    if (!ctx) return "";
    if (validId(geid, "vehicle")) {
      const rec = recallNarrativeId(ctx, "qt-dest", geid, ts);
      const dest = usablePlace(rec && rec.facts && rec.facts.destination);
      if (dest) return dest;
    }
    if (useLocalRoute) return localRouteDest(ctx, ts);
    return "";
  }

  function createParseContext() {
    return {
      shardId: "",
      localHandle: "",
      localGEID: "",
      lastPlace: "",
      lastQtDest: "",
      lastQtDestAt: 0,
      ids: new Map(),
      narrativeIds: new Map(),
      hits: Object.create(null),
      packHashId: SEED_HASH_ID,
      forwardQueue: [],
    };
  }

  // Upload-affecting recall. 0.1.133 REPLACE: a later write of {session} or
  // {className} wipes earlier handle / owner GEID so presence-geid and
  // attachDelayedIdentify do not invent player rows or stamp ship owners.
  // Richer facts for Events live in narrativeIds; the upload builder never
  // reads that map.
  function rememberId(ctx, type, id, facts, ttlMs, now) {
    if (!ctx || !ctx.ids) return;
    if (!validId(id, type)) return;
    const expires = ttlMs == null ? null : Number(now) + Number(ttlMs);
    ctx.ids.set(`${type}:${id}`, {
      type,
      id: String(id),
      facts: facts && typeof facts === "object" ? { ...facts } : {},
      ts: Number(now) || Date.now(),
      expires,
    });
    rememberNarrativeId(ctx, type, id, facts, ttlMs, now);
  }

  function rememberNarrativeId(ctx, type, id, facts, ttlMs, now) {
    if (!ctx) return;
    if (!ctx.narrativeIds) ctx.narrativeIds = new Map();
    if (!validId(id, type)) return;
    const key = `${type}:${id}`;
    const prev = ctx.narrativeIds.get(key);
    const expires = ttlMs == null
      ? (prev && prev.expires != null ? prev.expires : null)
      : Number(now) + Number(ttlMs);
    ctx.narrativeIds.set(key, {
      type,
      id: String(id),
      facts: { ...(prev && prev.facts), ...(facts && typeof facts === "object" ? facts : {}) },
      ts: Number(now) || Date.now(),
      expires,
    });
  }

  function recallId(ctx, type, id, now) {
    if (!ctx || !ctx.ids) return null;
    const rec = ctx.ids.get(`${type}:${id}`);
    if (!rec) return null;
    if (rec.expires != null && Number(now) > rec.expires) {
      ctx.ids.delete(`${type}:${id}`);
      return null;
    }
    return rec;
  }

  function recallNarrativeId(ctx, type, id, now) {
    if (!ctx || !ctx.narrativeIds) return null;
    const rec = ctx.narrativeIds.get(`${type}:${id}`);
    if (!rec) return null;
    if (rec.expires != null && Number(now) > rec.expires) {
      ctx.narrativeIds.delete(`${type}:${id}`);
      return null;
    }
    return rec;
  }

  function clearIdsOfType(ctx, type) {
    if (!ctx || !ctx.ids) return;
    for (const key of Array.from(ctx.ids.keys())) {
      if (key.startsWith(`${type}:`)) ctx.ids.delete(key);
    }
  }

  function stampShard(events, ctx) {
    if (!ctx) return events;
    for (const ev of events) {
      if (!ev) continue;
      if (ev.type === "shard") {
        if (ev.clear || ev.via === "session-start") {
          ctx.shardId = "";
          clearQtRoute(ctx, true);
        } else if (ev.shardId) {
          if (ctx.shardId && String(ev.shardId) !== String(ctx.shardId)) clearQtRoute(ctx, true);
          ctx.shardId = ev.shardId;
        }
      } else if (ev.shardId && String(ev.shardId) !== String(ctx.shardId || "")) {
        ctx.shardId = ev.shardId;
      }
      if (ctx.shardId && !ev.shardId) ev.shardId = ctx.shardId;
    }
    return events;
  }

  /**
 * Conservative engine-noise substrings (kept in sync with the served
 * parsepack ignore list). Unknown lines are never dropped.
 */
  const DEFAULT_DROP_CONTAINS = [
    "CSCItemRadarComponent::DisableRadarByScript",
    "CSCItemRadarComponent::EnableRadarByScript",
    "CContextEstablisherStepStart",
    "CContextEstablisherStart",
    "ContextEstablisherTaskFinished",
    "ContextEstablisher Model Change State",
    "Context Establisher Blocked",
    "Context Establisher Unblocked",
    "Context Establisher Done",
    "Debug Hostility Events",
    "Entity Bury Request (ReplicationLayer)",
    "Action handler reset action state",
    "CXConsole::LoadConfigVar",
    "[CVARS]: [CHANGED]",
    "Failed to attach to itemport, destroying entity",
    "HarvestableSlotHost_OnObjectContainerAuthorityGained",
    "AuthOnStaticSlotsLoaded",
    "InitializeSlotMetadata_Success",
    "InitializeSlotMetadata_Failed",
    "Local Route Guard - Server Rerouted",
    "LoadingPlatformUtilities::LoadFromXmlNode",
    "SerializedOverwrite",
    "ProximitySensorMakingLocalHelper",
    "ReplicatedCreationBatchNoCallback",
    "SpawnClosetManagerFreeFormVariable",
    "CSCLoadingPlatformManager::",
    "Script activation counter cannot be less than 0",
    "[Team_EntitySystemTech][EntityGraph]",
    "[Particle System] Kidnapping Child Effect",
    "CEntityComponentSpawnClosetManager::HandleComponentEvent",
    "Serialized Variable Over Budget (Soft Limit)",
    "RegisterUniverseHierarchy_Begin",
    "RegisterUniverseHierarchy_Mid",
    "RegisterUniverseHierarchy_End",
    "Found audio input device:",
    "[VK] Available Vulkan Layer",
    "VulkanMetric - Device",
    "StatObjLoad",
    "Replicated Entity Count Reduction",
    "CSolarSystem::OnEntered::",
    "<ReuseChannel>",
    "<CreateChannel>",
    "GI Startup",
    "EOS_Logging",
    "SubscribeToFriendMessages",
    "SubscribeToPlayerSocial",
    "CDisciplineServiceExternal::Init",
    "CDiffusionCryClient::OnLoginCompleted",
    "Update group cache",
    "Socket Buffer Size",
    "grpc.primary_user_agent=",
    "grpc.http2.max_pings_without_data=",
    "grpc.max_receive_message_length=",
    "grpc.max_send_message_length=",
    "grpc.keepalive_permit_without_calls=",
    "CPU Particle Limit",
    "Gateway Schedule Unretrievable",
    "CreationRefusedEntity",
    "DuplicatedItemPorts",
    "XT_Fire",
    "BuildingBlocks",
    "Subsumption Error",
  ];

  function hudEvent(rawNotice, via, ts) {
    const raw = String(rawNotice || "").replace(/:\s*$/, "").trim();
    const low = raw.toLowerCase();
    if (!raw || /quantum travel calibration/i.test(raw) || /joined channel/i.test(low)) {
      return null;
    }
    let kind = "other";
    let action = "unknown";
    if (/^crime committed/.test(low)) {
      // 2026-10-18 unknown-line review: your own crime notice (e.g. Armistice Violation).
      kind = "crime";
      action = "committed";
    } else if (/armistice/.test(low)) {
      kind = "armistice";
      action = /leav|exit/.test(low) ? "leave" : "enter";
    } else if (/monitored space/.test(low)) {
      kind = "monitored";
      action = /leav|exit/.test(low) ? "leave" : "enter";
    } else if (/jurisdiction/.test(low)) {
      kind = "jurisdiction";
      action = /leav|exit/.test(low) ? "leave" : "enter";
    } else if (/restricted area/.test(low)) {
      kind = "restricted";
      action = /leav|exit/.test(low) ? "leave" : "enter";
    } else if (/^new party leader/.test(low)) {
      kind = "party";
      action = "leader-changed";
    } else if (/^new member joined/.test(low)) {
      kind = "party";
      action = "member-joined";
    } else if (/^invite expired/.test(low)) {
      kind = "party";
      action = "invite-expired";
    } else if (/^joined hangar queue/.test(low)) {
      kind = "hangar";
      action = "queued";
    }
    const ev = { type: "hud", kind, action, text: raw, via: via || "shud-added", ts, ruleId: "hud" };
    if (kind === "monitored") {
      ev.commArray = action === "enter";
    }
    return ev;
  }

  function parseLineNative(line, ctx) {
    const raw = String(line == null ? "" : line);
    if (raw.length > MAX_PARSE_LINE) return [];
    const text = capParseText(raw);
    const ts = parseTs(text);
    const events = [];

    if (/Log started|BackupNameAttachment/i.test(text)) {
      if (ctx) {
        ctx.shardId = "";
        clearQtRoute(ctx, true);
      }
      events.push({ type: "shard", shardId: "", via: "session-start", clear: true, ts, ruleId: "session-start" });
    }

    const login = text.match(/Handle\[([A-Za-z][A-Za-z0-9_-]{1,31})\]/);
    if (login && isPlausibleHandle(login[1])) events.push({ type: "local", handle: login[1], ts, ruleId: "legacy-login" });

    const tagged = text.match(/Player\[([A-Za-z][A-Za-z0-9_-]{1,31})\]/);
    if (tagged && isPlausibleHandle(tagged[1])) events.push({ type: "player", handle: tagged[1], via: "inventory", ts, ruleId: "player-tag" });

    const youJoin = text.match(/You have joined channel '([^']+?)\s*:\s*([A-Za-z0-9_-]+)'/i);
    const otherJoin = text.match(/(?:^|>)\s*([A-Za-z][A-Za-z0-9_-]{1,31})\s+has joined the channel '([^']+?)\s*:\s*([A-Za-z0-9_-]+)'/i);
    if (youJoin) {
      events.push({
        type: "player",
        handle: youJoin[2],
        owner: youJoin[2],
        you: true,
        via: "ship-channel",
        shipClass: youJoin[1].trim().replace(/\s+/g, "_"),
        ts,
        ruleId: "ship-channel",
      });
    } else if (otherJoin) {
      events.push({
        type: "player",
        handle: otherJoin[1],
        owner: otherJoin[3],
        via: "ship-channel",
        shipClass: otherJoin[2].trim().replace(/\s+/g, "_"),
        ts,
        ruleId: "ship-channel-crew",
      });
    }

    if (/connected\.:/.test(text) && !/Displays connected/.test(text)) {
      const name = text.match(/(?:^<[^>]{10,40}>\s*)?([A-Za-z0-9_-]{1,64})\s+connected\.:/);
      if (name && name[1]) events.push({ type: "player", handle: name[1], via: "comms", ts, ruleId: "comms-connect" });
    }

    const qt = text.match(/Quantum Travel Calibration (?:Started|Complete) By ([A-Za-z0-9_-]+)/i);
    // 0.1.98: count each QT calibration notice once (the queued copy), not its echoes.
    if (qt && /<SHUDEvent_OnNotification>|\] to queue\./.test(text)) {
      events.push({ type: "player", handle: qt[1], via: "qt", ts, ruleId: "qt-calibration" });
    }

    const shud = text.match(/<SHUDEvent_OnNotification>\s+Added notification "([^"]+)"/);
    if (shud) {
      const ev = hudEvent(shud[1], "shud-added", ts);
      if (ev) {
        events.push(ev);
        if (ev.kind === "jurisdiction") {
          events.push({
            type: "location",
            location: ev.text,
            action: ev.action,
            via: "hud-jurisdiction",
            ts,
            ruleId: "hud-jurisdiction",
          });
        }
      }
      const toast = String(shud[1] || "").trim();
      const handleOnly = toast.match(/^([A-Za-z][A-Za-z0-9_]{1,31}):?\s*$/);
      if (handleOnly && !/^(party|you have|entering|leaving|entered|quantum)/i.test(handleOnly[1])) {
        // 0.1.98: a name-only toast is not proof of party membership (no party:in).
        events.push({ type: "player", handle: handleOnly[1], via: "shud-name", ts, ruleId: "shud-name" });
      }
    }

    const updNote = text.match(/<UpdateNotificationItem>\s+Notification "([^"]+)"[^,]*,\s*Action:\s*(\w+)/);
    if (updNote) {
      const ev = hudEvent(updNote[1], "update-" + String(updNote[2] || "").toLowerCase(), ts);
      if (ev) {
        // 0.1.98: echo of the Added notice; the location was already emitted once.
        events.push(ev);
      }
    }

    // 0.1.98 party lifecycle: your own join/leave/switch/disband.
    const leaveGroup = text.match(/<Leave group> Client (\d+) leave group ([0-9a-f-]{36})/);
    if (leaveGroup) events.push({ type: "party-state", action: "leave", clientGEID: leaveGroup[1], groupId: leaveGroup[2], ts, ruleId: "party-leave-group" });
    const acceptInv = text.match(/<Accept invitation> Client (\d+) accept invitation ([0-9a-f-]{36})/);
    if (acceptInv) events.push({ type: "party-state", action: "accept", clientGEID: acceptInv[1], inviteId: acceptInv[2], ts, ruleId: "party-accept-invite" });
    const xferLead = text.match(/<Transfer group leadership> Client (\d+) transfer leadership to member urn:sc:global:player:geid:(\d+) in group ([0-9a-f-]{36})/);
    if (xferLead) events.push({ type: "party-state", action: "leader-transfer", clientGEID: xferLead[1], leaderGEID: xferLead[2], groupId: xferLead[3], ts, ruleId: "party-transfer-lead" });
    if (/<SHUDEvent_OnNotification> Added notification "You have left the party\./.test(text)) {
      events.push({ type: "party-state", action: "self-left", ts, ruleId: "party-self-left" });
    }
    if (/<SHUDEvent_OnNotification> Added notification "You have joined\s*$/.test(text)) {
      events.push({ type: "party-state", action: "self-joined", ts, ruleId: "party-self-joined" });
    }
    if (/^(?:<[^>]+>)?\s*The party has been disbanded\.: " \[\d+\] to queue\./.test(text)
        || /Added notification "The party has been disbanded\./.test(text)) {
      events.push({ type: "party-state", action: "disband", ts, ruleId: "party-disbanded" });
    }

    const party = text.match(/Streamed in party marker id (\d+)\.\s*TrackedEntityId:\s*(\d+)/);
    if (party) events.push({ type: "party", action: "in", markerId: party[1], entityId: party[2], ts, ruleId: "party-in" });
    const partyOut = text.match(/Streaming out party marker id (\d+)\.\s*TrackedEntityId:\s*(\d+)/);
    if (partyOut) events.push({ type: "party", action: "out", markerId: partyOut[1], entityId: partyOut[2], ts, ruleId: "party-out" });

    const actor = text.match(/Actor '([^']+)' \[(\d+)\]/);
    if (actor) events.push({ type: "actor", handle: actor[1], entityId: actor[2], ts, ruleId: "actor" });

    const ship = text.match(SHIP_BRACKET_RE);
    if (ship && !isItemportLine(text) && !isShipComponentClass(ship[1])) {
      events.push({ type: "ship", className: ship[1], entityId: ship[3], ts, ruleId: "ship-bracket" });
    }

    const hull = text.match(/\b([A-Z]{3,5}_[A-Za-z][A-Za-z0-9]+)_(\d{12})\b/);
    if (hull && !isItemportLine(text) && !isShipComponentClass(hull[1]) && !events.some((e) => e.type === "ship" && e.entityId === hull[2])) {
      events.push({
        type: "ship",
        className: hull[1],
        entityId: hull[2],
        ts,
        ruleId: "ship-hull",
      });
    }

    const stow = text.match(/stow current vehicle \[(\d+)\]/i);
    if (stow) events.push({ type: "stow", entityId: stow[1], ts, ruleId: "stow" });

    const driver = text.match(/Local client node \[(\d+)\] (releasing|taking) control token for '([^']+)' \[(\d+)\]/)
      || text.match(/CVehicleMovementBase::(ClearDriver|SetDriver):\s*Local client node \[(\d+)\].*'([^']+)' \[(\d+)\]/);
    if (driver) {
      const groups = driver;
      let geid;
      let rawClass;
      let shipId;
      let action = "leave";
      if (groups[2] === "releasing" || groups[2] === "taking") {
        geid = groups[1];
        rawClass = groups[3];
        shipId = groups[4];
        action = groups[2] === "taking" ? "enter" : "leave";
      } else {
        geid = groups[2];
        rawClass = groups[3];
        shipId = groups[4];
        action = /SetDriver/i.test(groups[1]) ? "enter" : "leave";
      }
      events.push({
        type: "pilot",
        actorId: geid,
        playerGEID: validId(geid) ? geid : "",
        shipClass: shipClass(rawClass),
        shipId,
        action,
        via: "pilot",
        ts,
        ruleId: action === "enter" ? "pilot-enter" : "pilot-leave",
      });
      events.push({
        type: "ship",
        entityId: shipId,
        className: shipClass(rawClass),
        playerGEID: validId(geid) ? geid : "",
        via: "vehicle-control",
        action,
        ts,
        ruleId: "vehicle-control",
      });
    }

    const dead = text.match(/Actor '([^']+)' \[(\d+)\] ejected from zone '([^']+)' \[(\d+)\]/);
    if (dead) {
      events.push({
        type: "death",
        handle: dead[1],
        entityId: dead[2],
        shipClass: shipClass(dead[3]),
        shipId: dead[4],
        ts,
        ruleId: "death",
      });
    }

    const zone = text.match(/Zone:\s*([A-Za-z0-9_-]+)/);
    const coll = text.match(/Fatal Collision occured for vehicle ([A-Za-z0-9_]+) \[Part:/);
    if (coll) {
      const idm = coll[1].match(/_(\d{12})$/);
      events.push({
        type: "collision",
        className: shipClass(coll[1]),
        entityId: idm ? idm[1] : "",
        zone: zone ? zone[1] : "",
        ts,
        ruleId: "collision",
      });
    }

    const env = text.match(/@env_session:\s+'([^']+)'/);
    if (env) events.push({ type: "env", envSession: env[1], ts, ruleId: "env" });

    // 0.1.113: "local_shard" seeding values are never a shard.
    const isRealShard = (v) => Boolean(v) && !/^local([_-]|$)/i.test(String(v).replace(/\.$/, ""));
    const joinPu = text.match(/<Join PU>.*\bshard\[([^\]]+)\]/i);
    if (joinPu && isRealShard(joinPu[1])) events.push({ type: "shard", shardId: joinPu[1], via: "join-pu", ts, ruleId: "join-pu" });
    const updShard = text.match(/<Update Shard Id>\s+New Shard Id:\s*(\S+)/i);
    if (updShard && isRealShard(updShard[1])) events.push({ type: "shard", shardId: updShard[1].replace(/\.$/, ""), via: "update", ts, ruleId: "update-shard" });
    const sessShard = text.match(/\[SessionIDManager\]\s+shard id:\s*(\S+)/i);
    if (sessShard && /pub_use/i.test(sessShard[1])) {
      events.push({
        type: "shard",
        shardId: sessShard[1].replace(/\.$/, ""),
        via: "session-id-manager",
        ts,
        ruleId: "session-shard",
      });
    }

    const tube = text.match(/<CSCItemDockingTube::OnSetTubeState>\s+(\S+?)_(\d{12})\s+\[(\d+)\]/);
    if (tube) {
      const part = tube[1];
      const hullName = part.match(/^([A-Z]{3,5}_[A-Za-z][A-Za-z0-9]+)/);
      const reserved = text.match(/reserved vehicle \[(\d+)\]/i);
      events.push({
        type: "dock",
        className: hullName ? hullName[1] : shipClass(part),
        partName: part,
        tubeId: tube[3],
        vehicleId: reserved ? reserved[1] : "",
        ts,
        ruleId: "dock",
      });
    }

    if (/<CEntity::OnOwnerRemoved/i.test(text)) {
      const ids = [];
      const re = /\bid = (\d+)/g;
      let m;
      while ((m = re.exec(text))) ids.push(m[1]);
      if (ids.length) events.push({ type: "entity-touch", entityIds: ids, ts, ruleId: "entity-touch" });
      // First name pair only: the child / attached entity. Parent and zone host
      // are usually places (Stanton, levski_v2_middeck, pyro6, …).
      const child = text.match(/\bid\s*=\s*(\d+)\s+name\s*=\s*(\S+)/i);
      const childName = child ? child[2] : "";
      const childId = child ? child[1] : "";
      if (isOwnerRemovedPlayerName(childName)) {
        events.push({
          type: "player",
          handle: childName,
          entityId: childId || ids[0] || "",
          via: "owner-removed",
          ts,
          ruleId: "owner-removed-child",
        });
      }
    }

    const disc = text.match(/<Channel Disconnected>.*nickname="([^"]+)".*playerGEID=(\d+)/i)
      || text.match(/<Channel Disconnected>.*playerGEID=(\d+).*nickname="([^"]+)"/i);
    if (disc && /Player requested disconnect/i.test(text)) {
      const handle = disc[1] && /[A-Za-z]/.test(disc[1]) ? disc[1] : disc[2];
      const geid = disc[1] && /^\d+$/.test(disc[1]) ? disc[1] : disc[2];
      const session = (text.match(/\bsession=([0-9a-f]+)/i) || [])[1] || "";
      let nodeId = (text.match(/\bnode_id=([0-9a-f-]+)/i) || [])[1] || "";
      if (!validId(nodeId, "uuid")) nodeId = "";
      events.push({
        type: "disconnect",
        handle,
        playerGEID: geid,
        session,
        nodeId,
        ts,
        ruleId: "disconnect",
      });
      if (ctx && ctx.localHandle && handle && handle.toLowerCase() === String(ctx.localHandle).toLowerCase()) {
        clearIdsOfType(ctx, "geid");
      }
    }

    const invReq = text.match(
      /<(?:InventoryManagementRequest|Inventory Mgmt Request Handle|Inventory Mgmt Request Process)>.*Type\[([^\]]+)\].*for '([^']+)'\s*\[(\d+)\]/,
    );
    if (invReq) {
      let via = "management-request";
      if (/Inventory Mgmt Request Handle/i.test(text)) via = "mgmt-handle";
      else if (/Inventory Mgmt Request Process/i.test(text)) via = "mgmt-process";
      const geid = validId(invReq[3]) ? invReq[3] : "";
      events.push({
        type: "inventory",
        via,
        requestType: invReq[1],
        handle: invReq[2],
        playerGEID: geid,
        ts,
        ruleId: "inventory-request",
      });
      if (ctx && geid) rememberId(ctx, "geid", geid, { handle: invReq[2] }, null, ts);
      if (ctx && geid) rememberId(ctx, "inventory", geid, { handle: invReq[2] }, INVENTORY_TTL_MS, ts);
    }

    const invTok = text.match(
      /<Inventory Token Flow>\s+(Requesting|Relinquishing) access token(?:\[granted:\s*(\d+)\])? for User\[(?:([^,\]]+),\s*)?(\d+)\] on (?:Inventory|Entity)\[([^,]+),\s*(\d+)\]/,
    );
    if (invTok) {
      const geid = validId(invTok[4]) ? invTok[4] : "";
      const entityId = validId(invTok[6]) ? invTok[6] : "";
      events.push({
        type: "inventory",
        via: "token-flow",
        action: String(invTok[1] || "").toLowerCase(),
        granted: invTok[2] || "",
        handle: invTok[3] || "",
        playerGEID: geid,
        containerClass: invTok[5],
        entityId,
        ts,
        ruleId: "inventory-token",
      });
      if (ctx && geid) rememberId(ctx, "geid", geid, { handle: invTok[3] || "" }, null, ts);
      if (ctx && entityId) {
        rememberId(ctx, "inventory", entityId, {
          handle: invTok[3] || "",
          playerGEID: geid,
          containerClass: invTok[5],
        }, INVENTORY_TTL_MS, ts);
      }
    }

    if (/<Channel Connection Complete>/i.test(text)) {
      const handle = (text.match(/nickname="([^"]+)"/) || [])[1] || "";
      const geid = (text.match(/playerGEID=(\d+)/) || [])[1] || "";
      const session = (text.match(/\bsession=([0-9a-f]+)/i) || [])[1] || "";
      let nodeId = (text.match(/\bnode_id=([0-9a-f-]+)/i) || [])[1] || "";
      if (!validId(nodeId, "uuid")) nodeId = "";
      const hostType = (text.match(/hostType="([^"]+)"/) || [])[1] || "";
      const mapName = (text.match(/map="([^"]+)"/) || [])[1] || "";
      const gamerules = (text.match(/gamerules="([^"]+)"/) || [])[1] || "";
      events.push({
        type: "session",
        via: "channel-complete",
        handle,
        playerGEID: validId(geid) ? geid : "",
        session,
        nodeId,
        hostType,
        map: mapName,
        gamerules,
        ts,
        ruleId: "channel-complete",
      });
      if (ctx && validId(geid)) rememberId(ctx, "geid", geid, { handle, session }, null, ts);
    }

    if (
      /<ContextEstablisher Send State Change>/i.test(text)
      || /<ContextEstablisher State Change Delivery Result>/i.test(text)
      || /<ContextEstablisher Remote Change State Success>/i.test(text)
    ) {
      const geid = (text.match(/playerGEID=(\d+)/) || [])[1] || "";
      const session = (text.match(/sessionId="([0-9a-f]+)"/i) || [])[1] || "";
      let nodeId = (text.match(/\bnode_id=([0-9a-f-]+)/i) || [])[1] || "";
      if (!validId(nodeId, "uuid")) nodeId = "";
      let via = "ctx-send";
      if (/Delivery Result/i.test(text)) via = "ctx-delivery";
      else if (/Remote Change State Success/i.test(text)) via = "ctx-remote";
      const ev = {
        type: "session",
        via,
        playerGEID: validId(geid) ? geid : "",
        session,
        nodeId,
        ts,
        ruleId: "context-establisher",
      };
      const view = (text.match(/ViewName="([^"]+)"/) || [])[1] || "";
      if (view) ev.viewName = view;
      const newState = (text.match(/newState=(\d+)/) || [])[1] || "";
      if (newState) ev.newState = newState;
      events.push(ev);
      if (ctx && validId(geid)) rememberId(ctx, "geid", geid, { session }, null, ts);
    }

    const loot = text.match(
      /<Update Access To External>\s+Player \[([^\]]+)\] \[(\d+)\] (gained|lost) lootable access to \[([^\]]+)\]/i,
    );
    if (loot) {
      events.push({
        type: "loot",
        via: "lootable-access",
        handle: loot[1],
        playerGEID: validId(loot[2]) ? loot[2] : "",
        action: loot[3].toLowerCase(),
        targetHandle: loot[4],
        ts,
        ruleId: "lootable-access",
      });
    }

    const wep = text.match(
      /<AttachmentReceived>\s+Player\[([^\]]+)\] Attachment\[([^,\]]+),\s*([^,\]]+),\s*(\d+)\] Status\[[^\]]*\] Port\[(weapon_attach_hand_[^\]]+|wep_sidearm|wep_primary)\]/i,
    );
    if (wep) {
      events.push({
        type: "equipment",
        via: "weapon-attach",
        handle: wep[1],
        itemName: wep[2],
        className: wep[3],
        entityId: validId(wep[4]) ? wep[4] : "",
        port: wep[5],
        ts,
        ruleId: "weapon-attach",
      });
    }

    if (/Party Invite Received/i.test(text)) {
      events.push({ type: "hud", kind: "party", action: "invite", text: "Party Invite Received", via: "shud-party", ts, ruleId: "hud-party" });
    } else if (/You have created(?:\s|$|")/i.test(text) && !/channel '/i.test(text)) {
      events.push({ type: "hud", kind: "party", action: "create", text: "You have created party", via: "shud-party", ts, ruleId: "hud-party" });
    } else if (/You have joined(?:\s|$|")/i.test(text) && !/channel '/i.test(text)) {
      events.push({ type: "hud", kind: "party", action: "join", text: "You have joined party", via: "shud-party", ts, ruleId: "hud-party" });
    } else if (/^\s*party:\s*"?\s*\[\d+\]/i.test(text)) {
      events.push({ type: "hud", kind: "party", action: "join", text: "party", via: "shud-party-cont", ts, ruleId: "hud-party" });
    }

    if (/<OnRequestFetchVehicles>/i.test(text)) {
      const geid = (text.match(/player \[(\d+)\]/) || [])[1] || "";
      const locationId = (text.match(/at location \[(\d+)\]/) || [])[1] || "";
      if (validId(geid)) {
        events.push({
          type: "vehicles",
          via: "fetch-vehicles",
          playerGEID: geid,
          locationId: validId(locationId) ? locationId : "",
          ts,
          ruleId: "fetch-vehicles",
        });
      }
    }

    if (/<AccountLoginCharacterStatus_Character>/i.test(text)) {
      const name = (text.match(/\bname\s+([A-Za-z][A-Za-z0-9_-]*)/) || [])[1] || "";
      const geid = (text.match(/\bgeid\s+(\d+)/i) || [])[1] || "";
      const accountId = (text.match(/\baccountId\s+(\d+)/) || [])[1] || "";
      if (name) {
        if (ctx) ctx.localHandle = name;
        events.push({
          type: "local",
          handle: name,
          playerGEID: validId(geid) ? geid : "",
          accountId: validId(accountId) ? accountId : "",
          via: "account-login-character",
          ts,
          ruleId: "account-login-character",
        });
        if (ctx && validId(geid)) rememberId(ctx, "geid", geid, { handle: name }, null, ts);
      }
    }

    if (/<Expect Incoming Connection>/i.test(text)) {
      const handle = (text.match(/nickname="([^"]+)"/) || [])[1] || "";
      const geid = (text.match(/playerGEID=(\d+)/) || [])[1] || "";
      const session = (text.match(/\bsession=([0-9a-f]+)/i) || [])[1] || "";
      let nodeId = (text.match(/\bnode_id=([0-9a-f-]+)/i) || [])[1] || "";
      if (!validId(nodeId, "uuid")) nodeId = "";
      events.push({
        type: "session",
        via: "expect-incoming",
        handle,
        playerGEID: validId(geid) ? geid : "",
        session,
        nodeId,
        ts,
        ruleId: "expect-incoming",
      });
      if (ctx && validId(geid)) rememberId(ctx, "geid", geid, { handle, session }, null, ts);
    }

    if (/<SetVehicleSpawningInformations>/i.test(text) || /SetVehicleSpawningInformations/i.test(text)) {
      const vehicleId = (text.match(/VehicleEntityId[\[\s:=]+(\d+)/i) || [])[1] || "";
      const ownerGeid = (text.match(/ownerGEID[\[\s:=]+(\d+)/i) || text.match(/playerGEID[\[\s:=]+(\d+)/i) || [])[1] || "";
      const handle = (text.match(/Handle\[([^\]]+)\]/) || text.match(/Player\[([^\]]+)\]/) || [])[1] || "";
      if (ctx && validId(vehicleId, "vehicle")) {
        const facts = {};
        if (validId(ownerGeid)) facts.playerGEID = ownerGeid;
        if (handle) facts.handle = handle;
        rememberId(ctx, "vehicle", vehicleId, facts, VEHICLE_TTL_MS, ts);
      }
    }

    if (/Get player instance info/i.test(text)) {
      const handle = (text.match(/Player\[([^\]]+)\]/) || text.match(/Handle\[([^\]]+)\]/) || text.match(/\bname[:\s]+([A-Za-z][A-Za-z0-9_-]*)/i) || [])[1] || "";
      const geid = (text.match(/playerGEID[\[\s:=]+(\d+)/i) || text.match(/\bGEID[\[\s:=]+(\d+)/i) || text.match(/\bgeid[:\s]+(\d+)/i) || [])[1] || "";
      if (handle || validId(geid)) {
        events.push({
          type: "session",
          via: "player-instance",
          handle,
          playerGEID: validId(geid) ? geid : "",
          ts,
          ruleId: "player-instance",
        });
        if (ctx && validId(geid)) rememberId(ctx, "geid", geid, { handle }, null, ts);
      }
    }

    if (/Player entered carriage/i.test(text)) {
      const handle = (text.match(/Player\[([^\]]+)\]/) || text.match(/Handle\[([^\]]+)\]/) || text.match(/Actor '([^']+)'/) || [])[1] || "";
      const carriage = (text.match(/carriage[\[\s:'"]+([^\]'"\s]+)/i) || [])[1] || "";
      if (handle) {
        events.push({
          type: "location",
          via: "carriage",
          handle,
          location: carriage,
          ts,
          ruleId: "player-carriage",
        });
      }
    }

    if (/\bCalculate Route\b/i.test(text)) {
      const dest = extractQtDest(text)
        || usablePlace((text.match(/destination\[([^\]\s]{1,64})\]/i) || text.match(/\bto[:\s]{1,8}([\p{L}][\p{L}\p{N} _.'/(),:-]{0,63})(?=$|[.;|\]])/iu) || [])[1] || "");
      if (ctx) rememberQtDest(ctx, dest, "", ts, { local: true });
      events.push({
        type: "location",
        via: "qt-route",
        location: dest,
        destination: dest,
        ts,
        ruleId: "calculate-route",
      });
    }

    if (/Quantum Drive Arrived|has arrived at final destination/i.test(text)) {
      const ship = parseQtShip(text);
      const authority = parseQtAuthority(text);
      const className = namedHullClass(ship.className) || ship.className || "";
      const geid = validId(ship.geid, "vehicle") ? ship.geid : "";
      let dest = extractQtDest(text);
      // NOT AUTH: only a dest remembered for this GEID. Local route is AUTH/self only.
      if (!dest && ctx) dest = recallQtDest(ctx, geid, ts, authority !== false);
      dest = usablePlace(dest);
      if (ctx && dest) {
        rememberQtDest(ctx, dest, geid, ts, { local: authority !== false });
      }
      if (ctx && geid && className) {
        rememberId(ctx, "vehicle", geid, { className }, VEHICLE_TTL_MS, ts);
      }
      const ev = {
        type: "location",
        via: "qt-arrived",
        location: dest,
        destination: dest,
        entityId: geid,
        shipId: geid,
        className,
        shipClass: className,
        ts,
        ruleId: "qd-arrived",
      };
      if (authority === true) {
        ev.authority = true;
        ev.you = true;
        if (ctx && ctx.localHandle) ev.handle = ctx.localHandle;
        if (ctx) clearQtRoute(ctx, false);
      } else if (authority === false) {
        ev.authority = false;
      }
      events.push(ev);
    }

    if (/<(?:GameView Bind Player|Bind Change Layout Player)>/i.test(text)) {
      const entityId = (text.match(/\bentityId=(\d+)/) || [])[1] || "";
      const className = (text.match(/\bclassName="([^"]+)"/) || [])[1] || "";
      const parentEntityId = (text.match(/\bparentEntityId=(\d+)/) || [])[1] || "";
      if (/player/i.test(className) && validId(parentEntityId, "vehicle")) {
        const facts = {};
        if (validId(entityId, "geid")) facts.playerGEID = entityId;
        const existing = ctx ? recallId(ctx, "vehicle", parentEntityId, ts) : null;
        const named = namedHullClass(existing && existing.facts && (existing.facts.className || existing.facts.shipClass));
        // Bare parentEntityId is not the hull you are in (upload 13 788976334891 ≠ Zeus).
        // Never copy localHandle / GEID fallback onto bind-parent — that is not occupant.
        if (named) facts.className = named;
        if (ctx) rememberId(ctx, "vehicle", parentEntityId, facts, VEHICLE_TTL_MS, ts);
        events.push({
          type: "ship",
          entityId: parentEntityId,
          className: named || "",
          playerGEID: facts.playerGEID || "",
          handle: "",
          via: /GameView Bind/i.test(text) ? "gameview-bind" : "bind-layout",
          ts,
          ruleId: "bind-parent",
        });
      }
    }

    return events;
  }

  function attachDelayedIdentify(events, ctx, ts) {
    if (!ctx || !events || !events.length) return events;
    const extra = [];
    for (const ev of events) {
      if (ev.type !== "ship") continue;
      const id = ev.entityId || ev.shipId;
      const rec = recallId(ctx, "vehicle", id, ts);
      if (!rec || !rec.facts) continue;
      ev.delayed = true;
      if (rec.facts.className && !ev.className) ev.className = rec.facts.className;
      // Owner GEID can ride on delayed hull identify; handle must not — that stamps occupant.
      if (rec.facts.playerGEID && !ev.playerGEID) ev.playerGEID = rec.facts.playerGEID;
      if (isPresenceShipMention(ev) || !isOccupantVia(ev)) continue;
      if (rec.facts.handle && !ev.handle) ev.handle = rec.facts.handle;
      if (rec.facts.handle) {
        extra.push({
          type: "player",
          handle: rec.facts.handle,
          playerGEID: rec.facts.playerGEID || "",
          via: "delayed-vehicle",
          shipClass: ev.className,
          shipId: id,
          ts,
          ruleId: "delayed-vehicle",
        });
      } else if (rec.facts.playerGEID) {
        extra.push({
          type: "session",
          via: "delayed-vehicle",
          playerGEID: rec.facts.playerGEID,
          shipClass: ev.className,
          shipId: id,
          ts,
          ruleId: "delayed-vehicle",
        });
      }
    }
    for (const ev of extra) events.push(ev);
    return events;
  }

  function recordHits(events, ctx) {
    if (!ctx || !ctx.hits) return;
    for (const ev of events || []) {
      const rid = ev.ruleId || ev.type;
      if (!rid) continue;
      ctx.hits[rid] = (ctx.hits[rid] || 0) + 1;
    }
  }

  const HANDLERS = Object.create(null);
  HANDLERS.native = function nativeHandler(line, ctx) {
    return parseLineNative(line, ctx);
  };

  /**
 * 2026-10-18: rules from the review of uploaded unknown Game.log lines.
 * Rule ids use the "intel:" prefix so their hit counts stay on the PC unless
 * intel sharing is on. Mission and ASOP events are local-only kinds
 * (intel-stream LOCAL_ONLY_KINDS / not in KINDS) and never leave the PC.
 * Nothing here emits a shard event, so archived lines cannot move the shard.
 */
  // Multi-line HUD notices: the game logs only the first line, without a closing quote.
  const OPEN_NOTICE_RE = /<(SHUDEvent_OnNotification|UpdateNotificationItem)>\s+(?:Added notification|Notification) "(Crime Committed: [^"\r\n]{1,80}?|Restricted Area|New Party Leader|New Member Joined|Invite Expired|Joined hangar queue\.)\s*$/;
  const RESTRICTED_CONT_RE = /^(?:<[^>]+>)?\s+"((?:Leaving|Entering) Restricted Area): " \[\d+\]\s*$/;
  const QT_PEER_RE = /<Trying to QT when not in Idle>.*?\bUser: ([A-Za-z0-9_-]{2,32}), Client: ([A-Za-z0-9_-]{2,32}),/;
  const COMMS_ATC_RE = /DoEstablishCommunicationCommon: .*?communication partner AImodule_ATC_([A-Za-z][A-Za-z0-9]{2,40}?)ATC\d*_\d+ \[\d+\]/;
  const ASOP_SPAWNED_RE = /<CEntityComponentShipListProvider::SetVehicleSpawnedInformations> .*?VehicleEntityId: \[(\d+)\], LandingATCId: \[(\d+)\], LandingArea: ([^\[\r\n]{1,60}?)\s*\[(\d+)\]/;
  const MISSION_SHARED_RE = /<MissionShared> Received share push message: ownerId\[(\d+)\] - missionId\[([0-9a-f-]{36})\]/;
  const MISSION_MEMBER_RE = /<(PlayerJoined|PlayerLeft)> Received \1 push message for: mission_id ([0-9a-f-]{36}) - player_id (\d+)/;
  const MISSION_ENDED_RE = /<MissionEnded> Received MissionEnded push message for: mission_id ([0-9a-f-]{36}) - mission_state MISSION_STATE_([A-Z_]+)/;
  const MISSION_MARKER_RE = /<CLocalMissionPhaseMarker::CreateMarker> Creating objective marker: missionId \[([0-9a-f-]{36})\], generator name \[([A-Za-z0-9_]{1,80})\], contract \[([A-Za-z0-9_]{2,120})\]/;

  // "LandingArea: <name>'s" ends the line; the rest of the area name
  // ("XL Hangar [id] [Team_GameServices][ASOP]") follows on the next line.
  const ASOP_HEAD_RE = /<CEntityComponentShipListProvider::SetVehicleSpawnedInformations> .*?VehicleEntityId: \[(\d+)\], LandingATCId: \[(\d+)\], LandingArea: ([^\[\r\n]{0,60}?)\s*$/;
  const ASOP_TAIL_RE = /^(?:<[^>]+>)?\s*([A-Za-z0-9][^<>\[\r\n]{0,60}?)\s*(?:\[(\d+)\]\s*)?\[Team_GameServices\]\[ASOP\]\s*$/;

  function parseLineIntelExtra(line, ctx) {
    const raw = String(line || "");
    if (raw.length > MAX_PARSE_LINE) return [];
    const text = capParseText(raw);
    const ts = parseTs(text);
    const events = [];
    const pend = ctx && ctx.asopPending;
    if (pend) {
      ctx.asopPending = null;
      const tail = text.match(ASOP_TAIL_RE);
      if (tail && (!ts || !pend.ts || Math.abs(ts - pend.ts) <= 2000)) {
        events.push({
          type: "asop",
          action: "spawned",
          vehicleId: pend.vehicleId,
          landingAtcId: pend.landingAtcId,
          landingArea: `${pend.head} ${tail[1]}`.trim(),
          landingAreaId: tail[2] || "",
          via: "asop",
          ts: pend.ts || ts,
          ruleId: "intel:asop-spawned",
        });
        return events;
      }
    }
    const head = !ASOP_SPAWNED_RE.test(text) && text.match(ASOP_HEAD_RE);
    if (head && ctx) ctx.asopPending = { vehicleId: head[1], landingAtcId: head[2], head: head[3].trim(), ts };
    // Known (not "unknown"): the area name completes on the next line.
    if (head) events.push({ type: "asop", action: "spawned-head", vehicleId: head[1], via: "asop", ts, ruleId: "intel:asop-spawned" });
    let m = text.match(OPEN_NOTICE_RE);
    if (m) {
      const via = m[1] === "SHUDEvent_OnNotification" ? "shud-added-open" : "update-open";
      const ev = hudEvent(m[2], via, ts);
      if (ev) {
        ev.ruleId = "intel:hud-notice-open";
        events.push(ev);
      }
    }
    m = text.match(RESTRICTED_CONT_RE);
    if (m) {
      const ev = hudEvent(m[1], "shud-cont", ts);
      if (ev) {
        ev.ruleId = "intel:hud-restricted";
        events.push(ev);
      }
    }
    m = text.match(QT_PEER_RE);
    // The QT requester ("User") is another player linked to your quantum jump
    // (party QT). "Client" is you. Same name validation as every player event.
    if (m && m[1].toLowerCase() !== m[2].toLowerCase() && isIngestiblePlayerName(m[1])) {
      events.push({ type: "player", handle: m[1], via: "qt-peer", ts, ruleId: "intel:qt-peer" });
    }
    m = text.match(COMMS_ATC_RE);
    if (m) {
      events.push({ type: "location", location: m[1], via: "comms-atc", ts, ruleId: "intel:comms-atc" });
    }
    m = text.match(ASOP_SPAWNED_RE);
    if (m) {
      events.push({
        type: "asop",
        action: "spawned",
        vehicleId: m[1],
        landingAtcId: m[2],
        landingArea: m[3].trim(),
        landingAreaId: m[4],
        via: "asop",
        ts,
        ruleId: "intel:asop-spawned",
      });
    }
    m = text.match(MISSION_SHARED_RE);
    // ownerId is a GEID (number), never a player name.
    if (m) events.push({ type: "mission", action: "shared", ownerGEID: m[1], missionId: m[2], via: "mission-push", ts, ruleId: "intel:mission-shared" });
    m = text.match(MISSION_MEMBER_RE);
    if (m) {
      // maintainer approved 2026-10-18: shared behind the intel sharing switch as its own
      // kind. The game id is named from the geid/name map before upload when known.
      // missionId stays on the PC (never normalized for upload).
      events.push({
        type: "mission-member",
        action: m[1] === "PlayerJoined" ? "join" : "leave",
        missionId: m[2],
        playerGEID: m[3],
        via: "mission-push",
        ts,
        ruleId: "intel:mission-member",
      });
    }
    m = text.match(MISSION_ENDED_RE);
    if (m) events.push({ type: "mission", action: "ended", missionId: m[1], state: m[2].toLowerCase(), via: "mission-push", ts, ruleId: "intel:mission-ended" });
    m = text.match(MISSION_MARKER_RE);
    if (m) events.push({ type: "mission", action: "marker", missionId: m[1], generator: m[2], contract: m[3], via: "mission-marker", ts, ruleId: "intel:mission-contract" });
    return events;
  }
  HANDLERS.intelExtra = function intelExtraHandler(line, ctx) {
    return parseLineIntelExtra(line, ctx);
  };

  function seedPack() {
    return {
      hashId: SEED_HASH_ID,
      chunks: [
        { id: "ignore-engine", kind: "ignore", patterns: DEFAULT_DROP_CONTAINS.slice() },
        { id: "parse-core", kind: "parse", rules: [{ id: "native-core", handler: "native" }, { id: "intel-extra", handler: "intelExtra" }] },
      ],
    };
  }

  function compileRule(rule) {
    if (!rule || typeof rule !== "object") return null;
    const id = String(rule.id || rule.ruleId || "");
    if (rule.handler) {
      const fn = HANDLERS[String(rule.handler)];
      if (typeof fn !== "function") return null;
      return { id: id || String(rule.handler), handler: fn };
    }
    const pattern = String(rule.pattern || rule.regex || "");
    if (!pattern) return null;
    let re;
    try {
      re = new RegExp(pattern, String(rule.flags || ""));
    } catch {
      return null;
    }
    return {
      id: id || pattern.slice(0, 40),
      re,
      type: rule.type || (rule.event && rule.event.type) || "",
      fields: rule.fields || (rule.event && rule.event.fields) || null,
      event: rule.event || null,
      events: rule.events || null,
      via: rule.via || "",
    };
  }

  function applyCompiledRule(compiled, text, ctx) {
    if (!compiled) return [];
    if (compiled.handler) return compiled.handler(text, ctx) || [];
    const m = compiled.re.exec(text);
    if (!m) return [];
    const specs = compiled.events
      || (compiled.event ? [compiled.event] : [{ type: compiled.type, via: compiled.via, fields: compiled.fields }]);
    const built = [];
    const ts = parseTs(text);
    for (const spec of specs) {
      if (!spec || !spec.type) continue;
      const ev = { type: String(spec.type), via: spec.via || compiled.via || "", ts, ruleId: compiled.id };
      const fields = spec.fields || compiled.fields;
      if (fields && typeof fields === "object") {
        for (const key of Object.keys(fields)) {
          const val = fields[key];
          if (typeof val === "number") ev[key] = m[val] || "";
          else if (typeof val === "string" && /^\$\d+$/.test(val)) ev[key] = m[Number(val.slice(1))] || "";
          else ev[key] = val;
        }
      }
      built.push(ev);
    }
    return built;
  }

  function compilePack(pack) {
    const src = pack && typeof pack === "object" ? pack : seedPack();
    const ignore = [];
    const rules = [];
    const chunks = Array.isArray(src.chunks) ? src.chunks : [];
    for (const ch of chunks) {
      if (!ch) continue;
      if (ch.kind === "ignore" || ch.kind === "drop") {
        const pats = [];
        for (const p of (ch.patterns || ch.drop || [])) if (p) pats.push(String(p));
        for (const rule of ch.rules || []) {
          const needle = rule && (rule.contains || rule.pattern || rule.needle);
          if (needle) pats.push(String(needle));
        }
        for (const p of pats) if (p && !ignore.includes(p)) ignore.push(p);
      } else if (ch.kind === "parse" || ch.kind === "rules" || Array.isArray(ch.rules)) {
        for (const rule of ch.rules || []) {
          const compiled = compileRule(rule);
          if (compiled) rules.push(compiled);
        }
      }
    }
    if (!ignore.length) {
      for (const p of DEFAULT_DROP_CONTAINS) ignore.push(p);
    }
    if (!rules.some((r) => r && r.handler === HANDLERS.native)) {
      rules.unshift({ id: "native-core", handler: HANDLERS.native });
    }
    // 2026-10-18: bundled intel rules always run, after served rules.
    if (!rules.some((r) => r && r.handler === HANDLERS.intelExtra)) {
      rules.push({ id: "intel-extra", handler: HANDLERS.intelExtra });
    }
    return {
      hashId: String(src.hashId || src.hash_id || SEED_HASH_ID),
      ignore,
      rules,
      chunkMeta: chunks.map((c) => ({ id: c.id, kind: c.kind, hash: c.hash || "" })),
    };
  }

  let activeCompiled = null;

  function setActivePack(pack) {
    activeCompiled = compilePack(pack || seedPack());
    return activeCompiled;
  }

  function getActivePack() {
    if (!activeCompiled) activeCompiled = compilePack(seedPack());
    return activeCompiled;
  }

  function dropNeedles(ctx) {
    const pack = (ctx && ctx.pack) || getActivePack();
    return (pack && pack.ignore && pack.ignore.length) ? pack.ignore : DEFAULT_DROP_CONTAINS;
  }

  function isDropContains(line, patterns) {
    return Boolean(matchIgnore(line, patterns));
  }

  function matchIgnore(line, patterns) {
    const needles = Array.isArray(patterns) && patterns.length ? patterns : DEFAULT_DROP_CONTAINS;
    const text = String(line || "");
    for (const needle of needles) {
      if (needle && text.indexOf(needle) !== -1) return String(needle);
    }
    return "";
  }

  function classifyLine(line, ctx, patterns) {
    const text = capParseText(line);
    const parsed = parseLine(text, ctx);
    if (parsed && parsed.length) {
      const ruleIds = [];
      const types = [];
      for (const ev of parsed) {
        const rid = String((ev && ev.ruleId) || "");
        if (rid && !ruleIds.includes(rid)) ruleIds.push(rid);
        const typ = String((ev && ev.type) || "");
        if (typ && !types.includes(typ)) types.push(typ);
      }
      return {
        status: "parsed",
        ruleId: ruleIds[0] || "",
        ruleIds,
        eventType: types[0] || "",
        eventTypes: types,
        events: parsed,
      };
    }
    const ignoreId = matchIgnore(text, patterns);
    if (ignoreId) {
      return {
        status: "ignored",
        ruleId: ignoreId,
        ruleIds: [ignoreId],
        eventType: "",
        eventTypes: [],
        events: [],
      };
    }
    return {
      status: "unknown",
      ruleId: "",
      ruleIds: [],
      eventType: "",
      eventTypes: [],
      events: [],
    };
  }


  function extractPresence(text, ctx, ts) {
    const events = [];
    const seenP = new Set();
    const seenS = new Set();
    const raw = capParseText(text);

    function addPlayer(handle, extra) {
      const name = String(handle || "").trim();
      if (!isPlausibleHandle(name)) return;
      const key = name.toLowerCase();
      if (seenP.has(key)) return;
      seenP.add(key);
      extra = extra || {};
      events.push({
        type: "player",
        handle: name,
        via: extra.via || "presence",
        playerGEID: extra.playerGEID || "",
        ts,
        ruleId: extra.ruleId || "presence-handle",
      });
    }

    function addShip(className, entityId, extra) {
      const id = String(entityId || "").trim();
      if (!id || !validId(id, "vehicle")) return;
      if (seenS.has(id)) return;
      const cls = String(className || "");
      if (isShipComponentClass(cls) || isItemportLine(raw)) return;
      seenS.add(id);
      extra = extra || {};
      events.push({
        type: "ship",
        className: shipClass(cls),
        entityId: id,
        via: extra.via || "presence",
        ts,
        ruleId: extra.ruleId || "presence-ship",
      });
    }

    let m;
    const playerTag = /Player\[([A-Za-z][A-Za-z0-9_-]{1,31})\]/g;
    while ((m = playerTag.exec(raw))) addPlayer(m[1], { via: "player-tag", ruleId: "presence-player-tag" });
    const handleTag = /Handle\[([A-Za-z][A-Za-z0-9_-]{1,31})\]/g;
    while ((m = handleTag.exec(raw))) addPlayer(m[1], { via: "handle-tag", ruleId: "presence-handle-tag" });
    const nick = /nickname="([A-Za-z][A-Za-z0-9_-]{1,31})"/g;
    while ((m = nick.exec(raw))) addPlayer(m[1], { via: "nickname", ruleId: "presence-nick" });
    const shipBr = new RegExp(SHIP_BRACKET_G_RE.source, "g");
    while ((m = shipBr.exec(raw))) addShip(m[1], m[3], { via: "class-id", ruleId: "presence-ship-bracket" });
    const shipBare = /\b([A-Z]{3,5}_[A-Za-z][A-Za-z0-9]+)_(\d{12})\b/g;
    while ((m = shipBare.exec(raw))) {
      if (!seenS.has(m[2])) addShip(m[1], m[2], { via: "class-id", ruleId: "presence-ship-hull" });
    }

    const geidName = /\b([A-Za-z][A-Za-z0-9_-]{1,31})\[(\d{9,15})\]/g;
    while ((m = geidName.exec(raw))) {
      if (!isPlausibleHandle(m[1])) continue;
      addPlayer(m[1], { via: "handle-geid", ruleId: "presence-handle-geid", playerGEID: validId(m[2]) ? m[2] : "" });
    }

    const geidRe = /playerGEID\s*[=:\[]\s*(\d{9,15})/gi;
    while ((m = geidRe.exec(raw))) {
      const geid = validId(m[1]) ? m[1] : "";
      if (!geid) continue;
      let handle = "";
      if (ctx) {
        const rec = recallId(ctx, "geid", geid, ts);
        if (rec && rec.facts && rec.facts.handle) handle = rec.facts.handle;
      }
      events.push({
        type: handle ? "player" : "session",
        handle,
        playerGEID: geid,
        via: "presence-geid",
        ts,
        ruleId: "presence-geid",
      });
    }

    return events;
  }

  function mergePresence(events, extra) {
    const list = Array.isArray(events) ? events : [];
    const handles = new Set();
    const ships = new Set();
    const geids = new Set();
    for (const ev of list) {
      if (ev && ev.handle) handles.add(String(ev.handle).toLowerCase());
      const sid = ev && (ev.entityId || ev.shipId);
      if (sid) ships.add(String(sid));
      if (ev && ev.playerGEID) geids.add(String(ev.playerGEID));
    }
    for (const ev of extra || []) {
      if (!ev) continue;
      if (ev.type === "player" && ev.handle && handles.has(String(ev.handle).toLowerCase())) continue;
      if (ev.type === "ship" && ev.entityId && ships.has(String(ev.entityId))) continue;
      if (ev.type === "session" && ev.playerGEID && (geids.has(String(ev.playerGEID)) || handles.size)) {
        if (!ev.handle) continue;
      }
      list.push(ev);
      if (ev.handle) handles.add(String(ev.handle).toLowerCase());
      if (ev.entityId) ships.add(String(ev.entityId));
      if (ev.playerGEID) geids.add(String(ev.playerGEID));
    }
    return list;
  }

  function parseLine(line, ctx) {
    const raw = String(line == null ? "" : line);
    if (raw.length > MAX_PARSE_LINE) return [];
    const pack = (ctx && ctx.pack) || getActivePack();
    const text = capParseText(raw);
    let events = [];
    if (pack && Array.isArray(pack.rules) && pack.rules.length) {
      for (const rule of pack.rules) {
        const got = applyCompiledRule(rule, text, ctx);
        if (got && got.length) events = events.concat(got);
      }
    } else {
      events = parseLineNative(text, ctx);
    }
    const ts = parseTs(text);
    events = mergePresence(events, extractPresence(text, ctx, ts));
    attachDelayedIdentify(events, ctx, ts);
    stampShard(events, ctx);
    recordHits(events, ctx);
    if (ctx && pack && pack.hashId) ctx.packHashId = pack.hashId;
    // 0.1.98: your own party marker is not a party member; it marks entering or
    // leaving a party.
    if (ctx) {
      for (const ev of events) {
        if (ev.type === "party-state" && ev.clientGEID && !ctx.localGEID) ctx.localGEID = ev.clientGEID;
      }
      if (ctx.localGEID) {
        events = events.map((ev) => (
          ev.type === "party" && (ev.ruleId === "party-in" || ev.ruleId === "party-out")
            && String(ev.entityId) === String(ctx.localGEID)
            ? { type: "party-state", action: ev.action === "out" ? "self-marker-out" : "self-marker-in", ts: ev.ts, ruleId: ev.ruleId === "party-in" ? "party-self-marker-in" : "party-self-marker-out", shardId: ev.shardId }
            : ev));
      }
    }
    if (ctx) {
      for (const ev of events) {
        if (ev.type === "local" && ev.handle) ctx.localHandle = ev.handle;
        if (ev.type === "local" && ev.playerGEID) ctx.localGEID = ev.playerGEID;
        if (ev.type === "party-state" && ev.clientGEID && !ctx.localGEID) ctx.localGEID = ev.clientGEID;
        if (ev.playerGEID && ev.handle && ctx.localHandle
            && String(ev.handle).toLowerCase() === String(ctx.localHandle).toLowerCase()) {
          ctx.localGEID = ctx.localGEID || ev.playerGEID;
        }
        if ((ev.type === "location" || ev.type === "player" || ev.type === "asop" || ev.type === "hud")
            && (ev.location || ev.landingArea || ev.destination)
            && !(String(ev.via || "") === "qt-arrived" && ev.authority === false)) {
          const nextPlace = ev.location || ev.landingArea || ev.destination;
          if (isUsablePlace(nextPlace)) ctx.lastPlace = nextPlace;
        }
        if (String(ev.via || "") === "qt-route" && ev.destination) {
          rememberQtDest(ctx, ev.destination, ev.entityId || ev.shipId || "", ev.ts);
        }
        if (ev.type === "ship" && ev.entityId && namedHullClass(ev.className || ev.shipClass)) {
          rememberId(ctx, "vehicle", ev.entityId, { className: namedHullClass(ev.className || ev.shipClass) }, VEHICLE_TTL_MS, ev.ts);
        }
        if (ev.type === "ship" && ev.entityId && ev.location) {
          rememberNarrativeId(ctx, "vehicle", ev.entityId, { location: ev.location }, VEHICLE_TTL_MS, ev.ts);
        }
        if (ev.playerGEID && ev.handle) rememberId(ctx, "geid", ev.playerGEID, { handle: ev.handle }, null, ev.ts);
        if (!ev.handle && ev.playerGEID) {
          const rec = recallId(ctx, "geid", ev.playerGEID, ev.ts);
          const shipOk = ev.type === "ship" && isOccupantVia(ev)
            && (!ctx.localGEID || String(ev.playerGEID) === String(ctx.localGEID));
          const types = ev.type === "session" || ev.type === "local" || ev.type === "inventory" || ev.type === "pilot" || ev.type === "player";
          if (rec && rec.facts && rec.facts.handle && (ev.type !== "ship" || shipOk)) {
            ev.handle = rec.facts.handle;
          } else if (ctx.localHandle && (types || shipOk)) {
            ev.handle = ctx.localHandle;
            rememberId(ctx, "geid", ev.playerGEID, { handle: ctx.localHandle }, null, ev.ts);
          }
        }
        if (!ev.handle && ev.actorId) {
          const rec = recallId(ctx, "geid", ev.actorId, ev.ts);
          if (rec && rec.facts && rec.facts.handle) ev.handle = rec.facts.handle;
          else if (ctx.localHandle && ev.type !== "ship") {
            ev.handle = ctx.localHandle;
            rememberId(ctx, "geid", ev.actorId, { handle: ctx.localHandle }, null, ev.ts);
          } else if (ctx.localHandle && ev.type === "ship" && isOccupantVia(ev)
              && (!ctx.localGEID || String(ev.actorId) === String(ctx.localGEID))) {
            ev.handle = ctx.localHandle;
            rememberId(ctx, "geid", ev.actorId, { handle: ctx.localHandle }, null, ev.ts);
          }
          if (!ev.playerGEID && validId(ev.actorId, "geid")) ev.playerGEID = ev.actorId;
        }
      }
      attachNarrativeHints(events, ctx);
    }
    events = events.filter((ev) => keepParsedPlayer(ev, text));
    return events;
  }

  // Display-only. Intel-stream normalizeOne ignores _narrative, so this never
  // changes what is uploaded. Used when Game.log named the hull/owner/place
  // on an earlier line (stow is often just "stow current vehicle [id]").
  function attachNarrativeHints(events, ctx) {
    if (!ctx || !events) return;
    for (const ev of events) {
      if (!ev || ev._narrative) continue;
      const id = ev.entityId || ev.shipId || ev.vehicleId;
      const rec = id ? recallNarrativeId(ctx, "vehicle", id, ev.ts) : null;
      const facts = (rec && rec.facts) || {};
      let handle = String(ev.handle || facts.handle || "").trim();
      if (handle && !isIngestiblePlayerName(handle)) handle = "";
      const className = namedHullClass(ev.className || ev.shipClass || facts.className);
      const via = String(ev.via || "");
      const qtArrive = via === "qt-arrived" || via === "qt-arrive";
      const location = ev.location || ev.zone || ev.landingArea || facts.location
        || (qtArrive ? "" : ctx.lastPlace)
        || "";
      if (!className && !handle && !location) continue;
      ev._narrative = { className, handle, location };
    }
  }

  function isStickyEvent(ev) {
    const t = ev && ev.type;
    return t === "local" || t === "shard" || t === "session";
  }

  function dropKnownUseless(text, patterns) {
    const needles = Array.isArray(patterns) && patterns.length ? patterns : dropNeedles(null);
    const kept = [];
    for (const line of String(text || "").split(/\r?\n/)) {
      if (!line) {
        kept.push(line);
        continue;
      }
      const events = parseLine(line, null);
      if (events && events.length) {
        kept.push(line);
        continue;
      }
      if (!isDropContains(line, needles)) kept.push(line);
    }
    return kept.join("\n");
  }

  function distillLines(text) {
    const raw = String(text || "");
    const kept = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line) continue;
      const events = parseLine(line);
      if (events && events.length) kept.push(line);
    }
    return kept.join("\n");
  }

  function hueFor(id) {
    let h = 0;
    const s = String(id || "");
    for (let i = 0; i < s.length; i += 1) h = (h * 33 + s.charCodeAt(i)) % 360;
    return h;
  }

  function colorFor(id) {
    if (!id) return "";
    return `hsl(${hueFor(id)} 48% 22%)`;
  }

  return {
    parseLine,
    parseLineNative,
    createParseContext,
    stampShard,
    parseTs,
    shipClass,
    hueFor,
    colorFor,
    isFresh,
    isStickyEvent,
    distillLines,
    dropKnownUseless,
    isDropContains,
    isShipComponentClass,
    isItemportLine,
    matchIgnore,
    classifyLine,
    unknownFingerprint,
    validId,
    isPlausibleHandle,
    isJunkEntityName,
    isPropInstanceName,
    isIngestiblePlayerName,
    isOwnerRemovedPlayerName,
    isAcceptablePlayerName,
    isOccupantVia,
    GENERIC_HANDLE_TAGS,
    rememberId,
    recallId,
    rememberNarrativeId,
    recallNarrativeId,
    compilePack,
    compileRule,
    setActivePack,
    getActivePack,
    seedPack,
    attachDelayedIdentify,
    DEFAULT_DROP_CONTAINS,
    VEHICLE_TTL_MS,
    INVENTORY_TTL_MS,
    SEED_HASH_ID,
    parseLineIntelExtra,
    MAX_AGE_MS,
    isUsablePlace,
    usablePlace,
    parseQtAuthority,
    parseQtShip,
    extractQtDest,
    rememberQtDest,
    recallQtDest,
    clearQtRoute,
    capParseText,
    QT_DEST_TTL_MS,
    MAX_PARSE_LINE,
  };
});
