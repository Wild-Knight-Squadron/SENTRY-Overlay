// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * telemetry-warnings.js — [TEL-138-06].
 *
 * Local survival and ship warnings from the exported telemetry state
 * (src/main/telemetry-state.js getState()). Pure module: no Electron, no
 * network. Every warning has an on/off switch and a threshold stored in
 * the `gameTelemetryWarnings` settings book; each warning fires once when
 * its condition appears and re-arms only after the value recovers past the
 * threshold plus a recovery margin (hysteresis). A minimum-duration rule
 * (default 1500 ms) keeps flicker sequences from producing repeated
 * warnings. Disabled warnings never fire and cannot leave stale toasts.
 *
 * Privacy: warnings are derived only from the exported state, which never
 * carries uec_balance or raw entity ids. Nothing here sends data anywhere.
 */

// ---------------------------------------------------------------------------
// Settings book
// ---------------------------------------------------------------------------

const SETTINGS_KEY = "***";

// The warnings, in the order the ticket lists them. `label` is the pop-up
// title; `defaultThreshold` is the value the warning compares against.
const WARNINGS = Object.freeze([
  { id: "lowOxygen", label: "Low oxygen", kind: "fraction", defaultEnabled: true, defaultThreshold: 0.25 },
  { id: "unbreathable", label: "Unbreathable air", kind: "boolean", defaultEnabled: false, defaultThreshold: null },
  { id: "radiation", label: "Radiation", kind: "boolean", defaultEnabled: false, defaultThreshold: null },
  { id: "lowHunger", label: "Low hunger (need food)", kind: "fraction", defaultEnabled: true, defaultThreshold: 0.25 },
  { id: "lowThirst", label: "Low thirst (need water)", kind: "fraction", defaultEnabled: true, defaultThreshold: 0.25 },
  { id: "lowHydrogenFuel", label: "Low hydrogen fuel", kind: "percent", defaultEnabled: true, defaultThreshold: 20 },
  { id: "hit", label: "Hit warning", kind: "light", defaultEnabled: true, defaultThreshold: null },
  { id: "missile", label: "Missile warning", kind: "light", defaultEnabled: true, defaultThreshold: null },
  { id: "downed", label: "Downed", kind: "event", defaultEnabled: true, defaultThreshold: null },
]);

const WARNING_IDS = Object.freeze(WARNINGS.map((w) => w.id));

function findWarning(id) {
  for (const w of WARNINGS) if (w.id === id) return w;
  return null;
}

// Clamp a threshold into the warning's unit domain. Unknown kinds or junk
// fall back to the default.
function clampThreshold(w, raw) {
  if (raw === null || raw === undefined || raw === "") return w.defaultThreshold;
  const v = Number(raw);
  if (!Number.isFinite(v)) return w.defaultThreshold;
  if (w.kind === "fraction") {
    if (v < 0) return 0;
    if (v > 1) return 1;
    return v;
  }
  if (w.kind === "percent") {
    if (v < 0) return 0;
    if (v > 100) return 100;
    return v;
  }
  // boolean/light/event warnings carry no threshold.
  return w.defaultThreshold;
}

function normalizeEntry(w, raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  let enabled;
  if (typeof src.enabled === "boolean") enabled = src.enabled;
  else if (src.enabled === "true") enabled = true;
  else if (src.enabled === "false") enabled = false;
  else enabled = w.defaultEnabled; // junk / absent: fall back to the default
  return { enabled, threshold: clampThreshold(w, src.threshold) };
}

// The default book. New installs and missing keys land here.
function defaultWarnings() {
  const book = {};
  for (const w of WARNINGS) {
    book[w.id] = { enabled: w.defaultEnabled, threshold: w.defaultThreshold };
  }
  return book;
}

// Merge a stored (possibly partial, possibly junk) book over the defaults.
// Unknown ids are dropped; known ids fall back to their defaults when the
// stored entry is junk.
function normalizeWarnings(raw) {
  const book = defaultWarnings();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return book;
  for (const w of WARNINGS) {
    if (!Object.prototype.hasOwnProperty.call(raw, w.id)) continue;
    book[w.id] = normalizeEntry(w, raw[w.id]);
  }
  return book;
}

// Merge only the fields touched by this edit. A second window or a quick
// click can submit an edit before it sees the previous settings broadcast.
function patchWarnings(current, patch) {
  const book = normalizeWarnings(current);
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return book;
  for (const w of WARNINGS) {
    const edit = patch[w.id];
    if (!edit || typeof edit !== "object") continue;
    const entry = book[w.id];
    if (typeof edit.enabled === "boolean") entry.enabled = edit.enabled;
    if (Object.prototype.hasOwnProperty.call(edit, "threshold")) entry.threshold = clampThreshold(w, edit.threshold);
  }
  return book;
}

// ---------------------------------------------------------------------------
// Condition evaluation (pure; one exported-state snapshot)
// ---------------------------------------------------------------------------

function isNum(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function readOxygen(state) {
  const p = state && typeof state === "object" ? state : {};
  const pl = p.player && typeof p.player === "object" ? p.player : {};
  return isNum(pl.oxygen) ? pl.oxygen : null;
}

// The numeric value a fraction/percent warning watches (null = absent).
function currentValueOf(w, state) {
  const p = state && typeof state === "object" ? state : {};
  const pl = p.player && typeof p.player === "object" ? p.player : {};
  const sh = p.ship && typeof p.ship === "object" ? p.ship : {};
  if (w.id === "lowOxygen") return readOxygen(state);
  if (w.id === "lowHunger") return isNum(pl.hunger) ? pl.hunger : null;
  if (w.id === "lowThirst") return isNum(pl.thirst) ? pl.thirst : null;
  if (w.id === "lowHydrogenFuel") return isNum(sh.hydrogenFuel) ? sh.hydrogenFuel : null;
  return null;
}

// ---------------------------------------------------------------------------
// The monitor
// ---------------------------------------------------------------------------

const DEFAULT_MIN_ACTIVE_MS = 1500;
const DEFAULT_TTL_MS = 15000;
const RECOVERY_MARGIN_FRACTION = 0.05; // fraction warnings re-arm above threshold + 0.05
const RECOVERY_MARGIN_PERCENT = 5; // percent warnings re-arm above threshold + 5

/**
 * createWarningMonitor({ book, now, minActiveMs, ttlMs })
 *
 * book: normalized warning book (normalizeWarnings output).
 * now: optional clock (tests).
 * minActiveMs: a condition must hold this long before it fires (debounce).
 * ttlMs: how long a toast stays visible after it fires.
 *
 * observe(state, events) evaluates the exported state plus discrete events
 * and returns { active, toasts }:
 * active: one entry per warning: { id, label, on, threshold }
 * toasts: newly fired warnings since the last call (may be empty).
 *
 * Hysteresis: a fraction/percent warning clears only when the value
 * recovers past threshold + margin, so a value hovering at the threshold
 * cannot flicker the warning. Light warnings clear when the (already
 * debounced) light goes off. Downed is edge-triggered: it fires once per
 * downed event and re-arms when the player is no longer downed.
 */
function createWarningMonitor(options = {}) {
  let book = options.book && typeof options.book === "object"
    ? normalizeWarnings(options.book)
    : defaultWarnings();
  const nowFn = typeof options.now === "function" ? options.now : () => Date.now();
  const minActiveMs = isNum(options.minActiveMs) && options.minActiveMs >= 0
    ? options.minActiveMs
    : DEFAULT_MIN_ACTIVE_MS;
  const ttlMs = isNum(options.ttlMs) && options.ttlMs > 0 ? options.ttlMs : DEFAULT_TTL_MS;

  // Per-warning runtime: armed means "a toast may fire next time the
  // condition appears". A condition that is already true when the warning
  // becomes enabled does not fire until it clears and re-arms (the ticket:
  // re-arms only after the value recovers).
  const runtime = {};
  for (const w of WARNINGS) {
    runtime[w.id] = {
      condSince: null, // when the condition first held (pending fire)
      fired: false, // a toast fired; waits for recovery before re-arming
      armed: true, // the next fire is allowed once the condition appears
      lastToastAt: null,
      wasEnabled: !!(book[w.id] && book[w.id].enabled), // enabled on the previous call
    };
  }

  function entry(id) {
    const w = findWarning(id);
    const e = book[id];
    return { id, label: w ? w.label : id, enabled: !!(e && e.enabled), threshold: e ? e.threshold : null };
  }

  function recoveryMargin(w) {
    if (w.kind === "fraction") return RECOVERY_MARGIN_FRACTION;
    if (w.kind === "percent") return RECOVERY_MARGIN_PERCENT;
    return 0;
  }

  // Evaluate one warning's condition on this snapshot. Returns
  // "on" | "off" | "unknown" (absent data never fires).
  function conditionOf(w, state, events, e) {
    if (!e.enabled) return "off";
    const p = state && typeof state === "object" ? state : {};
    const pl = p.player && typeof p.player === "object" ? p.player : {};
    const sh = p.ship && typeof p.ship === "object" ? p.ship : {};
    if (w.id === "lowOxygen") {
      const ox = readOxygen(state);
      if (ox === null) return "unknown";
      return ox <= e.threshold ? "on" : "off";
    }
    if (w.id === "lowHunger") {
      const v = isNum(pl.hunger) ? pl.hunger : null;
      if (v === null) return "unknown";
      return v <= e.threshold ? "on" : "off";
    }
    if (w.id === "lowThirst") {
      const v = isNum(pl.thirst) ? pl.thirst : null;
      if (v === null) return "unknown";
      return v <= e.threshold ? "on" : "off";
    }
    if (w.id === "lowHydrogenFuel") {
      const v = isNum(sh.hydrogenFuel) ? sh.hydrogenFuel : null;
      if (v === null) return "unknown";
      return v <= e.threshold ? "on" : "off";
    }
    if (w.id === "unbreathable" || w.id === "radiation") {
      // The exported state carries no atmosphere/radiation sensor; these
      // warnings stay quiet until a future state field feeds them.
      return "unknown";
    }
    if (w.id === "hit" || w.id === "missile") {
      const warn = sh.warnings && typeof sh.warnings === "object" ? sh.warnings : {};
      const key = w.id === "hit" ? "hit" : "misl";
      return warn[key] === true ? "on" : "off";
    }
    if (w.id === "downed") {
      // Edge-triggered from the discrete event list; the clear rule is
      // "no longer downed" (health back above 0 or a respawn).
      const sawDowned = Array.isArray(events) && events.some((ev) => (
        ev && (ev.type === "downed" || ev.type === "death" || ev.type === "became-downed")
      ));
      if (sawDowned) return "on";
      const health = isNum(pl.health) ? pl.health : null;
      if (health !== null) return health <= 0 ? "on" : "off";
      return "unknown";
    }
    return "unknown";
  }

  function observe(state, events) {
    const now = nowFn();
    const toasts = [];
    const active = [];
    for (const w of WARNINGS) {
      const e = entry(w.id);
      const rt = runtime[w.id];
      const cond = conditionOf(w, state, events, e);

      // Disabled warnings never fire and immediately drop any pending
      // condition and toast.
      if (!e.enabled) {
        rt.condSince = null;
        rt.fired = false;
        rt.armed = true;
        rt.lastToastAt = null;
        rt.wasEnabled = false;
        active.push({ id: w.id, label: w.label, on: false, threshold: e.threshold });
        continue;
      }

      // Enabled transition: a warning switched on while its condition is
      // already held starts disarmed, so it does not pop the instant it is
      // enabled. It must see the condition clear (recovery) before it can
      // fire again. A warning that was already enabled keeps its runtime.
      if (!rt.wasEnabled) {
        rt.wasEnabled = true;
        rt.condSince = null;
        rt.fired = false;
        rt.lastToastAt = null;
        if (cond === "on") rt.armed = false; // already in the bad state: disarm
      }

      if (cond === "on") {
        if (rt.fired) {
          // Already warned; still show "on" until it recovers.
          active.push({ id: w.id, label: w.label, on: true, threshold: e.threshold });
          continue;
        }
        if (!rt.armed) {
          // Waiting for recovery before the next fire (cannot happen while
          // the condition is continuously true; kept for clarity).
          active.push({ id: w.id, label: w.label, on: false, threshold: e.threshold });
          continue;
        }
        if (rt.condSince === null) rt.condSince = now;
        // Event-kind warnings (downed) are discrete and fire immediately;
        // sustained conditions wait out the debounce.
        const immediate = w.kind === "event";
        if (immediate || now - rt.condSince >= minActiveMs) {
          rt.fired = true;
          rt.armed = false;
          rt.lastToastAt = now;
          rt.condSince = null;
          toasts.push({ id: w.id, label: w.label, at: now, threshold: e.threshold });
          active.push({ id: w.id, label: w.label, on: true, threshold: e.threshold });
        } else {
          active.push({ id: w.id, label: w.label, on: false, threshold: e.threshold });
        }
        continue;
      }

      if (cond === "off") {
        rt.condSince = null;
        if (rt.fired) {
          // Recovery check with hysteresis margin: the value must recover
          // past threshold + margin before the warning can fire again.
          let recovered = true;
          if (w.kind === "fraction" || w.kind === "percent") {
            const v = currentValueOf(w, state);
            if (v === null) {
              recovered = false; // absent data: do not re-arm yet
            } else {
              recovered = v >= e.threshold + recoveryMargin(w);
            }
          }
          if (recovered) {
            rt.fired = false;
            rt.armed = true;
          }
        } else {
          rt.armed = true; // condition disappeared before firing: re-arm
        }
        // Still show "on" while a fired warning has not recovered past the
        // hysteresis margin; only a recovered (or never-fired) warning shows
        // "off" here.
        active.push({ id: w.id, label: w.label, on: rt.fired, threshold: e.threshold });
        continue;
      }

      // unknown: hold the pending condition (do not fire on absent data),
      // never clear a fired warning.
      active.push({ id: w.id, label: w.label, on: rt.fired, threshold: e.threshold });
    }
    return { active, toasts };
  }

  function setBook(next) {
    book = normalizeWarnings(next);
    for (const w of WARNINGS) {
      if (!book[w.id].enabled) {
        Object.assign(runtime[w.id], { condSince: null, fired: false, armed: false, lastToastAt: null, wasEnabled: false });
      }
    }
  }

  function getBook() {
    return normalizeWarnings(book);
  }

  // Toasts for renderers: { id, label, at, ttlMs }. A toast expires ttlMs
  // after it fired.
  function activeToasts(now) {
    const t = isNum(now) ? now : nowFn();
    const out = [];
    for (const w of WARNINGS) {
      const rt = runtime[w.id];
      const e = entry(w.id);
      if (!e.enabled || rt.lastToastAt === null) continue;
      const age = t - rt.lastToastAt;
      if (age >= 0 && age < ttlMs) {
        out.push({ id: w.id, label: w.label, at: rt.lastToastAt, ttlMs });
      }
    }
    return out;
  }

  return { observe, setBook, getBook, activeToasts };
}

module.exports = {
  SETTINGS_KEY,
  WARNINGS,
  WARNING_IDS,
  defaultWarnings,
  normalizeWarnings,
  patchWarnings,
  createWarningMonitor,
  DEFAULT_MIN_ACTIVE_MS,
  DEFAULT_TTL_MS,
};

// Browser-side copy for the Options UI (settings.html loads this file with
// a plain script tag). Same data as the module.exports above; the Options
// panel only renders the list, labels and default thresholds.
if (typeof window !== "undefined") {
  window.SentryTelemetryWarnings = {
    WARNINGS: WARNINGS.map((w) => ({ id: w.id, label: w.label, kind: w.kind, defaultEnabled: w.defaultEnabled, defaultThreshold: w.defaultThreshold })),
    WARNING_IDS: WARNING_IDS.slice(),
    defaultWarnings,
  };
}
