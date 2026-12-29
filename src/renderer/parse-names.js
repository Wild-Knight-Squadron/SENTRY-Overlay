// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Name-acceptance predicates split out of log-parse.js (SPLIT-07C, plan C5).
 * Move-only: bodies and signatures are unchanged from log-parse.js.
 * Electron-free so node can unit-test it; loads the same UMD way.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ParseNames = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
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

  return {
    GENERIC_HANDLE_TAGS,
    isPlausibleHandle,
    isJunkEntityName,
    isPropInstanceName,
    isIngestiblePlayerName,
    isOwnerRemovedPlayerName,
    isAcceptablePlayerName,
    keepParsedPlayer,
    isOccupantVia,
  };
});
