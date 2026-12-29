// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const crypto = require("crypto");

const CONTACT_DEBUG_TTL_MS = 60 * 60 * 1000;
const REPREVIEW_ERROR = "Review screenshot crops again before sending.";

function cloneShot(shot) {
  return shot && typeof shot === "object" ? { ...shot } : shot;
}

function cloneRow(row) {
  if (!row || typeof row !== "object") return row;
  return {
    ...row,
    log_lines: Array.isArray(row.log_lines) ? row.log_lines.slice() : [],
    screenshots: Array.isArray(row.screenshots) ? row.screenshots.map(cloneShot) : [],
  };
}

function randomToken() {
  return crypto.randomBytes(16).toString("hex");
}

function listContactDebugCrops(packages) {
  const crops = [];
  (packages || []).forEach((pkg) => {
    const shots = Array.isArray(pkg && pkg.screenshots) ? pkg.screenshots : [];
    shots.forEach((shot) => {
      const png = shot && shot.screenshot_png != null ? String(shot.screenshot_png) : "";
      if (!png) return;
      crops.push({
        id: String(shot.id || ""),
        handle: String((shot && shot.handle) || (pkg && pkg.handle) || ""),
        ocr_text: String((shot && shot.ocr_text) || ""),
        capture_source: String((shot && shot.capture_source) || ""),
        screenshot_png: png,
      });
    });
  });
  return crops;
}

function omitContactDebugCrops(packages, removedIds) {
  const skip = new Set((removedIds || []).map((k) => String(k)));
  return (packages || []).map((pkg) => {
    const row = cloneRow(pkg);
    const shots = Array.isArray(row.screenshots) ? row.screenshots : [];
    row.screenshots = shots.filter((shot) => shot && shot.id && !skip.has(String(shot.id)));
    return row;
  });
}

function refuse(reason) {
  return { error: REPREVIEW_ERROR, repreview: true, reason };
}

function createContactDebugQueue(opts) {
  const options = typeof opts === "number" ? { limit: opts } : (opts || {});
  const cap = Number(options.limit) > 0 ? Number(options.limit) : 40;
  const ttlMs = Number(options.ttlMs) > 0 ? Number(options.ttlMs) : CONTACT_DEBUG_TTL_MS;
  const nowFn = typeof options.now === "function" ? options.now : () => Date.now();
  const tokenFn = typeof options.token === "function" ? options.token : randomToken;
  let packages = [];
  let seq = 0;
  let generation = 0;
  let session = null;

  function nextId(kind) {
    seq += 1;
    return `${kind}-${seq}`;
  }

  function bump() {
    generation += 1;
  }

  function purge() {
    const t = nowFn();
    const keep = packages.filter((row) => t - Number(row.queuedAt || 0) <= ttlMs);
    if (keep.length !== packages.length) {
      packages = keep;
      bump();
    }
  }

  function queue(pkg) {
    if (!pkg || typeof pkg !== "object") return null;
    purge();
    const queuedAt = nowFn();
    const row = {
      id: nextId("pkg"),
      queuedAt,
      ts: String(pkg.ts || new Date(queuedAt).toISOString()),
      kind: String(pkg.kind || "player").slice(0, 16),
      handle: String(pkg.handle || "").slice(0, 64),
      entityId: String(pkg.entityId || "").slice(0, 64),
      feedback: String(pkg.feedback || "").slice(0, 4000),
      log_lines: Array.isArray(pkg.log_lines) ? pkg.log_lines.slice(-400) : [],
      screenshots: (Array.isArray(pkg.screenshots) ? pkg.screenshots.slice(0, 12) : []).map((shot) => {
        const cloned = cloneShot(shot) || {};
        cloned.id = nextId("crop");
        return cloned;
      }),
    };
    packages.push(row);
    bump();
    if (packages.length > cap) {
      packages.splice(0, packages.length - cap);
      bump();
    }
    return cloneRow(row);
  }

  function peek() {
    purge();
    return packages.map(cloneRow);
  }

  function take() {
    purge();
    const rows = packages.map(cloneRow);
    if (packages.length) bump();
    packages = [];
    return rows;
  }

  function size() {
    purge();
    return packages.length;
  }

  function beginPreview() {
    purge();
    session = {
      token: String(tokenFn() || ""),
      snapshot: packages.map(cloneRow),
      generation,
      createdAt: nowFn(),
      used: false,
    };
    return {
      token: session.token,
      crops: listContactDebugCrops(session.snapshot),
    };
  }

  function resolveUpload(payload) {
    const token = payload && payload.token != null ? String(payload.token) : "";
    const removedIds = payload && Array.isArray(payload.removedIds) ? payload.removedIds : [];
    if (!token) return refuse("missing-token");
    if (!session || session.token !== token) return refuse("stale-token");
    if (session.used) return refuse("reused-token");
    if (nowFn() - Number(session.createdAt || 0) > ttlMs) return refuse("expired-token");
    purge();
    if (session.generation !== generation) return refuse("queue-changed");
    session.used = true;
    return {
      ok: true,
      packages: omitContactDebugCrops(session.snapshot, removedIds),
      snapshotIds: session.snapshot.map((row) => row.id),
    };
  }

  function consumeSnapshot(ids) {
    const drop = new Set((ids || []).map((id) => String(id)));
    const before = packages.length;
    packages = packages.filter((row) => !drop.has(String(row.id)));
    if (packages.length !== before) bump();
    session = null;
  }

  return {
    queue,
    peek,
    take,
    size,
    beginPreview,
    resolveUpload,
    consumeSnapshot,
    generation: () => generation,
  };
}

module.exports = {
  CONTACT_DEBUG_TTL_MS,
  REPREVIEW_ERROR,
  createContactDebugQueue,
  listContactDebugCrops,
  omitContactDebugCrops,
};
