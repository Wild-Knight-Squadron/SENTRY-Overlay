#!/usr/bin/env python3

# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
# This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
# No warranty is provided.
# See the LICENSE file for the full license text.
"""Generate synthetic STREAM_RESPONSE protobuf fixtures.

Uses the installed sc-telemetry v0.2.0 (MIT): builds frames with its mock
scenario + encode_stream_response where available, decodes them with its wire
decoder, and writes base64 bytes + expected to_dict to
test/fixtures/telemetry/frames.json.

Scenario coverage (ticket #1033): on foot, seated pilot, ship with weapons and
countermeasures, events (spawn, downed, death, respawn, enter/leave seat), and
empty optional messages. uec_balance is set to a made-up value in fixtures
only; the decoder keeps it internal.

All data is synthetic: names Synth001-700, made-up ships. No player data.
Run by hand (not by the test suite):
  PYTHONPATH=<workspace>/scratch-t1033-pylib python3 scripts/gen_telemetry_fixtures.py
"""
import base64
import json
import os
import struct
import sys

import sc_telemetry.wire as W

OUT = os.path.join(os.path.dirname(__file__), "..", "test", "fixtures", "telemetry", "frames.json")

WT_VARINT, WT_FIXED64, WT_LEN, WT_FIXED32 = 0, 1, 2, 5


def w_varint(n):
    n = int(n)
    if n < 0:  # two's complement 64-bit, like protobuf python
        n += 1 << 64
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def w_tag(fn, wt):
    return w_varint((fn << 3) | wt)


def wt_for(kind):
    if kind in ("msg", "repeated_msg", "string", "bytes", "repeated_float"):
        return WT_LEN
    if kind == "float":
        return WT_FIXED32
    return WT_VARINT


def enc_scalar(kind, v):
    if kind == "bool":
        return w_varint(1 if v else 0)
    if kind in ("int32", "int64", "uint32", "enum"):
        return w_varint(v)
    if kind == "float":
        return struct.pack("<f", float(v))
    if kind == "string":
        b = str(v).encode("utf-8")
        return w_varint(len(b)) + b
    if kind == "bytes":
        return w_varint(len(v)) + v
    raise ValueError("scalar kind %r" % kind)


def enc_msg(spec, values):
    """values: {fn(int) -> python value}; missing fields skipped."""
    out = b""
    for fn_s, entry in spec.items():
        fn = int(fn_s)
        if fn not in values:
            continue
        kind = entry[1]
        v = values[fn]
        if kind == "repeated_msg":
            # Protobuf requires a tag (and length) before EACH element of a
            # repeated message, not one tag for the whole list.
            for item in v:
                out += w_tag(fn, WT_LEN) + w_varint(len(item)) + item
            continue
        out += w_tag(fn, wt_for(kind))
        out += enc_payload(kind, entry, v)
    return out


def enc_payload(kind, entry, v):
    if kind == "msg":
        nested = v  # already-encoded bytes from caller
        return w_varint(len(nested)) + nested
    if kind == "repeated_msg":
        out = b""
        for item in v:
            out += w_varint(len(item)) + item
        return out
    if kind == "repeated_float":
        packed = b"".join(struct.pack("<f", float(x)) for x in v)
        return w_varint(len(packed)) + packed
    return enc_scalar(kind, v)


def _nested_spec(extra):
    """Extract the nested spec dict from a msg/repeated_msg extra."""
    if isinstance(extra, (list, tuple)):
        return extra[0]
    return extra


def fill_msg(spec, seed_name, depth=0, uec_seen=None):
    """Build a fully-populated synthetic message from a spec dict."""
    if uec_seen is None:
        uec_seen = []
    values = {}
    for fn_s, entry in spec.items():
        fn = int(fn_s)
        name, kind = entry[0], entry[1]
        extra = entry[2] if len(entry) > 2 else None
        if kind == "msg":
            nested_spec = _nested_spec(extra)
            values[fn] = fill_msg(nested_spec, seed_name, depth + 1, uec_seen)
        elif kind == "repeated_msg":
            nested_spec = _nested_spec(extra)
            values[fn] = [fill_msg(nested_spec, seed_name, depth + 1, uec_seen)]
        elif kind == "repeated_float":
            values[fn] = [1.25, -2.5, 0.0]
        elif kind == "enum":
            emap = extra or {}
            keys = sorted(emap.keys(), key=lambda k: int(k) if str(k).lstrip("-").isdigit() else 0)
            pick = keys[1] if len(keys) > 1 else (keys[0] if keys else 0)
            values[fn] = int(pick)
        elif kind == "string":
            if "name" in name.lower() or "handle" in name.lower() or "pilot" in name.lower():
                values[fn] = seed_name
            else:
                values[fn] = seed_name + "-" + name
        elif kind == "bool":
            values[fn] = True
        elif kind == "float":
            values[fn] = 1.5
        elif kind in ("int32", "uint32"):
            values[fn] = 42
        elif kind == "int64":
            if "uec" in name.lower() or "balance" in name.lower():
                uec_seen.append(name)
                values[fn] = 987654321  # synthetic, made up
            else:
                values[fn] = 123456789
        else:
            values[fn] = 0
    return enc_msg(spec, values)


def decode_ok(frame):
    fn = getattr(W, "decode_stream_response", None)
    if fn is None:
        fn = lambda b: W.decode_message(W.STREAM_RESPONSE, b)  # fallback guess
    obj = fn(frame)
    td = getattr(obj, "to_dict", None)
    if callable(td):
        return td()
    out = {}
    for k, v in vars(obj).items():
        if k.startswith("_"):
            continue
        out[k] = v
    return out


# ---------------------------------------------------------------------------
# Scenario helpers (ticket coverage). Each returns a raw frame built on
# top of W.STREAM_RESPONSE using the minimal writer; expected dicts come from
# the real sc_telemetry decoder so the golden files stay authoritative.
# ---------------------------------------------------------------------------

def _spec(name):
    """Look up a nested spec by dotted field name, e.g. 'vehicle.state'."""
    spec = W.STREAM_RESPONSE
    for part in name.split("."):
        found = None
        for entry in spec.values():
            if entry[0] == part:
                found = entry
                break
        if found is None:
            raise KeyError("no field %r in %r" % (part, name))
        extra = found[2] if len(found) > 2 else None
        spec = _nested_spec(extra)
    return spec


def _field(spec, fn):
    """Spec entry by field number; robust to int or str spec keys."""
    if fn in spec:
        return spec[fn]
    if str(fn) in spec:
        return spec[str(fn)]
    raise KeyError("no field %r in spec" % fn)


def scenario_on_foot(name="Synth001"):
    """Actor on foot: locomotion ON_FOOT, no vehicle."""
    a = _spec("actor")
    state = _spec("actor.state")
    state_vals = {1: 1}  # locomotion = ACTOR_LOCOMOTION_STATE_ON_FOOT
    state_bytes = enc_msg(state, state_vals)
    actor_vals = {2: state_bytes}
    actor_bytes = enc_msg(a, actor_vals)
    return enc_msg(W.STREAM_RESPONSE, {6: actor_bytes})


def scenario_seated_pilot(name="Synth002"):
    """Actor seated in a ship: locomotion SEATED + crew role PILOT + seat_name.

    Also carries uec_balance (ACTOR_STATE field 4) with a made-up value so the
    golden files prove the decoder keeps it internal (ticket #1033).
    """
    a = _spec("actor")
    state = _spec("actor.state")
    state_vals = {1: 3, 2: 1, 3: name + "-seat", 4: 987654321}  # SEATED, PILOT, seat_name, uec_balance (synthetic)
    state_bytes = enc_msg(state, state_vals)
    actor_vals = {2: state_bytes}
    actor_bytes = enc_msg(a, actor_vals)
    return enc_msg(W.STREAM_RESPONSE, {6: actor_bytes})


def scenario_ship_weapons(name="Synth003"):
    """Ship frame with weapons and countermeasures populated.

    In STREAM_RESPONSE, weapons is TOP-LEVEL field 4 (vehicle is 3); the
    weapons sub-message is not nested under vehicle.
    """
    weapons = _spec("weapons")
    weapon_item = _nested_spec(_field(weapons, 4)[2])
    cm_item = _nested_spec(_field(weapons, 5)[2])
    w_vals = {
        3: name + "-preset",  # preset_name
        4: [enc_msg(weapon_item, {1: name + "-laser", 2: True, 3: True, 4: True})],
        5: [enc_msg(cm_item, {1: 1, 2: 8})],  # countermeasure decoy x8
    }
    weapons_bytes = enc_msg(weapons, w_vals)
    return enc_msg(W.STREAM_RESPONSE, {4: weapons_bytes})


def scenario_events(name="Synth004"):
    """Event stream: spawn, enter seat, leave seat, downed, death, respawn.

    In STREAM_RESPONSE, events is TOP-LEVEL field 5 (not under vehicle).
    """
    events = _spec("events")
    item = _nested_spec(_field(events, 1)[2])
    types = [1, 3, 4, 6, 2, 5]  # SPAWN, ENTER_SEAT, LEAVE_SEAT, DOWNED, DEAD, RESPAWN
    items = [enc_msg(item, {1: t}) for t in types]
    events_bytes = enc_msg(events, {1: items})
    return enc_msg(W.STREAM_RESPONSE, {5: events_bytes})


def scenario_empty_optional(name="Synth005"):
    """Empty optional messages present but empty (distinct from absent).

    vehicle.state.doors (state field 6) and vehicle.state.flight.state
    (flight field 1) are both present but empty.
    """
    v = _spec("vehicle")
    state_spec = _spec("vehicle.state")
    flight_spec = _spec("vehicle.state.flight")
    doors_bytes = enc_msg(_spec("vehicle.state.doors"), {})
    flight_state_bytes = enc_msg(_spec("vehicle.state.flight.state"), {})
    flight_bytes = enc_msg(flight_spec, {1: flight_state_bytes})
    state_vals = {6: doors_bytes, 8: flight_bytes}
    state_bytes = enc_msg(state_spec, state_vals)
    v_vals = {2: state_bytes}
    v_bytes = enc_msg(v, v_vals)
    return enc_msg(W.STREAM_RESPONSE, {3: v_bytes})


def main():
    cases = []
    scenarios = [
        ("ok", "on-foot", scenario_on_foot("Synth001")),
        ("ok", "seated-pilot", scenario_seated_pilot("Synth002")),
        ("ok", "ship-weapons", scenario_ship_weapons("Synth003")),
        ("ok", "events", scenario_events("Synth004")),
        ("ok", "empty-optional", scenario_empty_optional("Synth005")),
    ]
    for case_kind, label, frame in scenarios:
        try:
            expected = decode_ok(frame)
        except Exception as e:  # noqa: BLE001
            print("DECODE-FAIL case %s: %r" % (label, e), file=sys.stderr)
            raise
        cases.append({
            "case": case_kind,
            "scenario": label,
            "name": label,
            "frame_b64": base64.b64encode(frame).decode("ascii"),
            "expected": expected,
        })
    # truncated: valid frame cut short
    good = base64.b64decode(cases[0]["frame_b64"])
    cases.append({"case": "truncated", "name": "Synth001-trunc",
                  "frame_b64": base64.b64encode(good[:-5]).decode("ascii")})
    # garbage: random bytes, invalid wire format
    cases.append({"case": "garbage", "name": "Synth-garbage",
                  "frame_b64": base64.b64encode(bytes(range(200, 250)) * 2).decode("ascii")})

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump({"generated_by": "gen_telemetry_fixtures.py",
                   "source": "sc-telemetry 0.2.0 wire.py decode_stream_response",
                   "frames": cases}, f, indent=1, default=str)
    print("WROTE", os.path.normpath(OUT), os.path.getsize(OUT), "bytes,",
          len(cases), "cases")


if __name__ == "__main__":
    main()
