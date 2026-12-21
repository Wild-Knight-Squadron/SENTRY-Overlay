// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * sc-telemetry-wire.js — pure-JavaScript protobuf decoder for the
 * `sc.game.telemetry.v1` StreamResponse frames used by the IRIS telemetry
 * reader. Port of the decode path of sc-telemetry v0.2.0's `wire.py`.
 * Upstream: sc-telemetry (MIT License), https://github.com/dannagle/sc-telemetry
 * Adapted for SENTRY by Wild Knight Squadron. Decode only; never performs
 * action RPCs.
 *
 * Privacy: `uec_balance` is decoded into an internal Symbol and is omitted
 * from toDict()/JSON output so it never leaves the main reader.
 */

const WT_VARINT = 0;
const WT_FIXED64 = 1;
const WT_LEN = 2;
const WT_FIXED32 = 5;

function decodeVarint(data, i) {
  let result = 0n;
  let shift = 0n;
  while (true) {
    if (i >= data.length) throw new Error("truncated varint");
    const b = data[i];
    i += 1;
    result |= BigInt(b & 0x7f) << shift;
    if (!(b & 0x80)) {
      if (shift > 63n) {
        const m = result & 0xffffffffffffffffn;
        if (m >= 0x8000000000000000n) return [BigInt.asIntN(64, m), i];
        return [m, i];
      }
      return [result, i];
    }
    shift += 7n;
    if (shift > 63n) throw new Error("varint too long");
  }
}

function toInt64(n) {
  return BigInt.asIntN(64, BigInt.asUintN(64, BigInt(n)));
}

function f32(raw) {
  return raw.readFloatLE(0);
}

function f64(raw) {
  return raw.readDoubleLE(0);
}

function utf8(raw) {
  return raw.toString("utf8");
}

// iterFields yields {field, wt, raw} triples; raw is BigInt (varint) or Buffer.
function* iterFields(data, start = 0, end = data.length) {
  let i = start;
  while (i < end) {
    let tag;
    [tag, i] = decodeVarint(data, i);
    const field = Number(tag >> 3n);
    const wt = Number(tag & 7n);
    if (wt === WT_VARINT) {
      let val;
      [val, i] = decodeVarint(data, i);
      yield { field, wt, raw: val };
    } else if (wt === WT_FIXED64) {
      if (i + 8 > end) throw new Error("truncated fixed64");
      yield { field, wt, raw: data.subarray(i, i + 8) };
      i += 8;
    } else if (wt === WT_LEN) {
      let ln;
      [ln, i] = decodeVarint(data, i);
      const n = Number(ln);
      if (i + n > end) throw new Error("truncated length-delimited field");
      yield { field, wt, raw: data.subarray(i, i + n) };
      i += n;
    } else if (wt === WT_FIXED32) {
      if (i + 4 > end) throw new Error("truncated fixed32");
      yield { field, wt, raw: data.subarray(i, i + 4) };
      i += 4;
    } else {
      throw new Error(`unsupported wire type ${wt} at field ${field}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Enum maps (full upstream names, matching sc-telemetry to_dict output)
// ---------------------------------------------------------------------------

const VEHICLE_TYPE = {
  0: "VEHICLE_TYPE_UNSPECIFIED", 1: "VEHICLE_TYPE_SPACESHIP", 2: "VEHICLE_TYPE_GROUND",
  3: "VEHICLE_TYPE_GRAVLEV", 4: "VEHICLE_TYPE_BOAT"
};

const DOOR_OPEN_STATE = {
  0: "DOOR_OPEN_STATE_UNSPECIFIED", 1: "DOOR_OPEN_STATE_OPENED", 2: "DOOR_OPEN_STATE_CLOSED"
};

const DOOR_LOCK_STATE = {
  0: "DOOR_LOCK_STATE_UNSPECIFIED", 1: "DOOR_LOCK_STATE_UNLOCKED", 2: "DOOR_LOCK_STATE_LOCKED"
};

const ANNUNCIATOR_STATE = {
  0: "ANNUNCIATOR_STATE_UNSPECIFIED", 1: "ANNUNCIATOR_STATE_NOMINAL",
  2: "ANNUNCIATOR_STATE_OFF", 3: "ANNUNCIATOR_STATE_MINOR_FLASHING",
  4: "ANNUNCIATOR_STATE_MINOR_ON", 5: "ANNUNCIATOR_STATE_MAJOR_FLASHING",
  6: "ANNUNCIATOR_STATE_MAJOR_ON"
};

const VEHICLE_COMPONENT_DEPLOYMENT_STATE = {
  0: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED",
  1: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED",
  2: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING",
  3: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED",
  4: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING"
};

const VEHICLE_MASTER_MODE = {
  0: "VEHICLE_MASTER_MODE_UNSPECIFIED", 1: "VEHICLE_MASTER_MODE_NAVIGATION",
  2: "VEHICLE_MASTER_MODE_SCM", 3: "VEHICLE_MASTER_MODE_STEALTH"
};

const COUNTERMEASURE_TYPE = {
  0: "COUNTERMEASURE_TYPE_UNSPECIFIED", 1: "COUNTERMEASURE_TYPE_DECOY",
  2: "COUNTERMEASURE_TYPE_NOISE"
};

const GAME_EVENT_TYPE = {
  0: "GAME_EVENT_TYPE_UNSPECIFIED", 1: "GAME_EVENT_TYPE_ACTOR_SPAWN",
  2: "GAME_EVENT_TYPE_ACTOR_DEAD", 3: "GAME_EVENT_TYPE_ACTOR_ENTER_SEAT",
  4: "GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT", 5: "GAME_EVENT_TYPE_ACTOR_RESPAWN",
  6: "GAME_EVENT_TYPE_ACTOR_DOWNED"
};

const ACTOR_LOCOMOTION_STATE = {
  0: "ACTOR_LOCOMOTION_STATE_UNSPECIFIED", 1: "ACTOR_LOCOMOTION_STATE_ON_FOOT",
  2: "ACTOR_LOCOMOTION_STATE_EVA", 3: "ACTOR_LOCOMOTION_STATE_SEATED"
};

const ACTOR_CREW_ROLE = {
  0: "ACTOR_CREW_ROLE_UNSPECIFIED", 1: "ACTOR_CREW_ROLE_PILOT", 2: "ACTOR_CREW_ROLE_GUNNER",
  3: "ACTOR_CREW_ROLE_CREW"
};

// ---------------------------------------------------------------------------
// Message specs. Entry: [name, kind, extra, optional?]
// kind: bool | int32 | int64 | uint32 | float | string | enum |
// msg | repeated_msg | repeated_float
// ---------------------------------------------------------------------------

// uec_balance (ACTOR_STATE field 4, int64) is deliberately decoded into an
// internal symbol only; it never appears in toDict()/JSON output.
const UEC = Symbol("uec_balance_internal");

const STREAM_RESPONSE = {"3":["vehicle","msg",{"2":["state","msg",{"1":["name","string",null],"2":["class_name","string",null],"3":["manufacturer","string",null],"4":["type","enum","VEHICLE_TYPE"],"5":["lights_enabled","bool",null],"6":["doors","msg",{"1":["open_state","enum","DOOR_OPEN_STATE"],"2":["lock_state","enum","DOOR_LOCK_STATE"]}],"7":["annunciators","msg",{"1":["pwr","enum","ANNUNCIATOR_STATE"],"2":["wpn","enum","ANNUNCIATOR_STATE"],"3":["thr","enum","ANNUNCIATOR_STATE"],"4":["shld","enum","ANNUNCIATOR_STATE"],"5":["cool","enum","ANNUNCIATOR_STATE"],"6":["qdrv","enum","ANNUNCIATOR_STATE"],"7":["radr","enum","ANNUNCIATOR_STATE"],"8":["prox","enum","ANNUNCIATOR_STATE"],"9":["hit","enum","ANNUNCIATOR_STATE"],"10":["misl","enum","ANNUNCIATOR_STATE"]}],"8":["flight","msg",{"1":["state","msg",{"1":["is_landed","bool",null],"2":["gear","enum","VEHICLE_COMPONENT_DEPLOYMENT_STATE",true],"3":["vtol","enum","VEHICLE_COMPONENT_DEPLOYMENT_STATE",true],"4":["transformation","enum","VEHICLE_COMPONENT_DEPLOYMENT_STATE",true]}],"2":["settings","msg",{"1":["ifcs_coupled","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"2":["ifcs_esp","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"3":["ifcs_gravity_compensation","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"4":["ifcs_g_safe","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"5":["ifcs_cruise_mode","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"6":["ifcs_spacebreak_enables_boost","bool",null],"7":["ifcs_speed_limiter","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"8":["ifcs_proximity_assist","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"9":["ifcs_proximity_assist_landing","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"10":["ifcs_stability","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"11":["ifcs_core","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"12":["advanced_hud_enabled_scm","bool",null],"13":["advanced_hud_enabled_nav","bool",null],"14":["advanced_hud_labels","bool",null],"15":["course_prediction","bool",null],"16":["ifcs_wind_compensation","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"17":["ifcs_g_safe_disabled_by_boost","bool",null],"18":["ifcs_command_behaviour","msg",{"1":["enabled","bool",null],"2":["active","bool",null]}],"19":["flight_light_amplification","bool",null]}],"3":["instruments","msg",{"1":["speed","float",null],"2":["hydrogen_fuel","float",null],"3":["quantum_fuel","float",null],"4":["g_meter","msg",{"1":["current","float",null],"2":["max","float",null]}],"5":["boost","msg",{"1":["engaged","bool",null],"2":["output","float",null],"3":["reserves","float",null],"4":["critical","bool",null]}],"6":["altitude","float",null],"7":["radar_altitude","float",null],"8":["vertical_speed_indicator","float",null],"9":["atmospheric_density","float",null],"10":["heading","float",null]}]}],"9":["power","msg",{"1":["powerplants","bool",null],"2":["engines","bool",null],"3":["weapons","bool",null],"4":["coolers","bool",null],"5":["life_support","bool",null],"6":["gravity_generators","bool",null],"7":["sensors","bool",null],"8":["shield_generators","bool",null],"9":["shield_emitters","bool",null]}],"10":["shields","msg",{"1":["level","float",null],"2":["faces","repeated_float",null]}],"11":["health","float",null],"12":["master_mode","msg",{"1":["mode","enum","VEHICLE_MASTER_MODE"],"2":["spooled","bool",null]}]}]}],"4":["weapons","msg",{"1":["settings","msg",{"1":["fallback_convergence_distance","bool",null],"2":["magnified_ui","bool",null],"3":["precision_lines","bool",null],"4":["staggered_fire","bool",null],"5":["use_lag_pips","bool",null],"6":["use_single_pips","bool",null],"7":["use_fading_pips","bool",null],"8":["gimbals_locked","bool",null]}],"2":["preset_index","uint32",null],"3":["preset_name","string",null],"4":["weapons","repeated_msg",{"1":["name","string",null],"2":["is_powered","bool",null],"3":["ready_to_fire","bool",null],"4":["contained_in_preset","bool",null]}],"5":["countermeasures","repeated_msg",{"1":["type","enum","COUNTERMEASURE_TYPE"],"2":["amount","uint32",null]}]}],"5":["events","msg",{"1":["events","repeated_msg",{"1":["type","enum","GAME_EVENT_TYPE"]}]}],"6":["actor","msg",{"1":["vitals","msg",{"1":["health","msg",{"1":["current","float",null],"2":["max","float",null]}],"2":["oxygen","msg",{"1":["current","float",null],"2":["max","float",null]}],"3":["hunger","msg",{"1":["current","float",null],"2":["max","float",null]}],"4":["thirst","msg",{"1":["current","float",null],"2":["max","float",null]}],"5":["body_temperature","msg",{"1":["current","float",null],"2":["max","float",null]}],"7":["heart_rate","float",null],"8":["gravity","float",null],"9":["pressure","float",null],"10":["intoxication_level","int32",null]}],"2":["state","msg",{"1":["locomotion","enum","ACTOR_LOCOMOTION_STATE"],"2":["crew_role","enum","ACTOR_CREW_ROLE"],"3":["seat_name","string",null],"4":[UEC,"int64",null]}],"3":["environment","msg",{"1":["external_temperature","float",null],"2":["ambient_radiation_rate","float",null],"3":["breathable_atmosphere","bool",null]}]}],"7":["force_feedback","msg",{"2":["angular","msg",{"1":["x","msg",{"1":["resistance","float",null],"2":["damping","float",null]}],"2":["y","msg",{"1":["resistance","float",null],"2":["damping","float",null]}],"3":["z","msg",{"1":["resistance","float",null],"2":["damping","float",null]}]}],"3":["linear","msg",{"1":["x","msg",{"1":["resistance","float",null],"2":["damping","float",null]}],"2":["y","msg",{"1":["resistance","float",null],"2":["damping","float",null]}],"3":["z","msg",{"1":["resistance","float",null],"2":["damping","float",null]}]}],"4":["gunfire","float",null],"5":["stick_shaker","float",null]}],"8":["turret","msg",{"1":["light_amplification","bool",null]}]};

// ---------------------------------------------------------------------------
// Decode
// ---------------------------------------------------------------------------

const ENUM_CONSTS = {
  ACTOR_CREW_ROLE, ACTOR_LOCOMOTION_STATE, ANNUNCIATOR_STATE, COUNTERMEASURE_TYPE, DOOR_LOCK_STATE, DOOR_OPEN_STATE, GAME_EVENT_TYPE, VEHICLE_COMPONENT_DEPLOYMENT_STATE, VEHICLE_MASTER_MODE, VEHICLE_TYPE,
};

function decodeEnum(number, mapping) {
  const name = mapping[Number(number)];
  return name !== undefined ? name : `UNKNOWN_${Number(number)}`;
}

function decodeScalar(kind, wt, raw, extra) {
  switch (kind) {
    case "bool":
      return wt === WT_VARINT ? raw !== 0n : true;
    case "int32": {
      let n = wt === WT_VARINT ? Number(BigInt.asUintN(32, raw)) : 0;
      if (n >= 0x80000000) n -= 0x100000000;
      return n;
    }
    case "int64":
      return wt === WT_VARINT ? toInt64(raw) : 0n;
    case "uint32":
      return wt === WT_VARINT ? Number(BigInt.asUintN(32, raw)) : 0;
    case "float":
      if (wt === WT_FIXED32) return f32(raw);
      if (wt === WT_FIXED64) return f64(raw);
      return 0.0;
    case "string":
      return wt === WT_LEN ? utf8(raw) : "";
    case "enum": {
      if (typeof extra === "string") {
        const map = ENUM_CONSTS[extra];
        if (map === undefined) throw new Error(`unknown enum const ${extra}`);
        return decodeEnum(wt === WT_VARINT ? raw : 0n, map);
      }
      return decodeEnum(wt === WT_VARINT ? raw : 0n, extra);
    }
    default:
      throw new Error(`unknown scalar kind ${kind}`);
  }
}

function fieldInfo(entry) {
  // entry: [name, kind, extra, optional?]
  const optional = entry.length > 3 ? !!entry[3] : ["msg", "repeated_msg", "repeated_float"].includes(entry[1]);
  return { name: entry[0], kind: entry[1], extra: entry[2], optional };
}

function proto3Default(kind, extra) {
  switch (kind) {
    case "bool": return false;
    case "int32": case "int64": case "uint32": return 0;
    case "float": return 0.0;
    case "string": return "";
    case "enum": {
      // Absent proto3 enum takes the zero value, rendered as its name
      // (e.g. ACTOR_CREW_ROLE_UNSPECIFIED), matching sc-telemetry to_dict.
      // extra is the enum-const name string in this port; fall back to the
      // map object form.
      const map = typeof extra === "string" ? ENUM_CONSTS[extra] : extra;
      if (map && map[0] !== undefined) return map[0];
      return "UNSPECIFIED";
    }
    default: return undefined;
  }
}

function unknownValue(wt, raw) {
  if (wt === WT_VARINT) return raw;
  if (wt === WT_FIXED32) {
    try { return f32(raw); } catch (_e) { return raw; }
  }
  if (wt === WT_FIXED64) {
    try { return f64(raw); } catch (_e) { return raw; }
  }
  if (wt === WT_LEN) {
    try { return utf8(raw); } catch (_e) { return raw; }
  }
  return raw;
}

function makeMessage() {
  return { unknown_fields: {} };
}

function decodeMessage(data, spec) {
  const obj = makeMessage();
  const unknown = {};
  for (const { field, wt, raw } of iterFields(data)) {
    const info = spec[field];
    if (info === undefined) {
      unknown[field] = unknownValue(wt, raw);
      continue;
    }
    const { name, kind, extra, optional } = fieldInfo(info);
    if (kind === "msg") {
      obj[name] = decodeMessage(raw, extra);
    } else if (kind === "repeated_msg") {
      (obj[name] = obj[name] || []).push(decodeMessage(raw, extra));
    } else if (kind === "repeated_float") {
      const values = (obj[name] = obj[name] || []);
      if (wt === WT_LEN) {
        for (let j = 0; j + 4 <= raw.length; j += 4) values.push(raw.readFloatLE(j));
      } else if (wt === WT_FIXED32) {
        values.push(f32(raw));
      } else if (wt === WT_FIXED64) {
        values.push(f64(raw));
      }
    } else if (name === UEC) {
      obj[UEC] = decodeScalar(kind, wt, raw, extra);
    } else {
      obj[name] = decodeScalar(kind, wt, raw, extra);
    }
    void optional;
  }
  for (const fnStr of Object.keys(spec)) {
    const entry = spec[fnStr];
    const { name, kind, extra, optional } = fieldInfo(entry);
    if (name === UEC) continue; // never materialize uec_balance publicly
    const present = Object.prototype.hasOwnProperty.call(obj, name);
    if (present || optional) continue;
    const def = proto3Default(kind, extra);
    if (def !== undefined) obj[name] = def;
  }
  obj.unknown_fields = unknown;
  return obj;
}

function decodeStreamResponse(bytes) {
  return decodeMessage(bytes, STREAM_RESPONSE);
}

// ---------------------------------------------------------------------------
// to_dict: public JSON-safe view. uec_balance is intentionally excluded.
// ---------------------------------------------------------------------------

function toDict(value) {
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") {
    if (typeof value === "bigint") return Number(value);
    return value;
  }
  if (Buffer.isBuffer(value)) return value;
  if (Array.isArray(value)) return value.map(toDict);
  const out = {};
  for (const key of Object.keys(value)) {
    if (key === "unknown_fields") {
      // Ticket : unknown tags are kept under `unknown_fields` and only
      // included when non-empty (absent tags stay out of the public dict).
      if (Object.keys(value.unknown_fields).length > 0) {
        out.unknown_fields = toDict(value.unknown_fields);
      }
      continue;
    }
    out[key] = toDict(value[key]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Stream response decoder with bad-frame tolerance (createDecoder)
// ---------------------------------------------------------------------------

function createDecoder(options = {}) {
  const onBadFrame = options.onBadFrame || null;
  let frameCount = 0;
  let badFrameCount = 0;
  return {
    get frameCount() { return frameCount; },
    get badFrameCount() { return badFrameCount; },
    decode(bytes) {
      frameCount += 1;
      try {
        return decodeStreamResponse(bytes);
      } catch (_err) {
        badFrameCount += 1;
        if (onBadFrame) onBadFrame(_err);
        return null;
      }
    },
    reset() {
      frameCount = 0;
      badFrameCount = 0;
    },
  };
}

module.exports = {
  iterFields,
  decodeVarint,
  decodeStreamResponse,
  createDecoder,
  toDict,
  UEC,
  STREAM_RESPONSE,
};
