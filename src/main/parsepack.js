// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Overlay never calls a model endpoint. Unknown lines go to SENTRY-API parsepack/unknowns only.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const LogParse = require("../renderer/log-parse");

function chunkHash(body) {
  return crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

function createParsepackClient({ userData, fetchJson }) {
  const dir = path.join(userData, "parsepack");
  let state = { hashId: LogParse.SEED_HASH_ID, chunks: {} };

  function persist() {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify(state, null, 2));
    } catch (err) {
      console.error("parsepack save failed", err && err.message);
    }
  }

  function packFromState() {
    const chunks = Object.keys(state.chunks || {}).map((id) => state.chunks[id]);
    if (!chunks.length) return LogParse.seedPack();
    return { hashId: state.hashId || LogParse.SEED_HASH_ID, chunks };
  }

  function apply() {
    return LogParse.setActivePack(packFromState());
  }

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8"));
      if (raw && typeof raw === "object") state = raw;
    } catch {
      state = { hashId: LogParse.SEED_HASH_ID, chunks: {} };
    }
    apply();
  }

  async function refresh(opts) {
    if (typeof fetchJson !== "function") return { ok: false, reason: "no-fetch" };
    const force = Boolean(opts && (opts.force || opts.refresh));
    const bust = `_=${Date.now()}`;
    const manifest = await fetchJson(`/api/v1/overlay/parsepack/manifest?${bust}`);
    if (!manifest || !manifest.hashId || !Array.isArray(manifest.chunks)) {
      return { ok: false, reason: "no-manifest" };
    }
    const next = { hashId: String(manifest.hashId), chunks: { ...(state.chunks || {}) } };
    const remoteIds = new Set();
    for (const meta of manifest.chunks) {
      if (!meta || !meta.id) continue;
      remoteIds.add(meta.id);
      const have = next.chunks[meta.id];
      const haveHash = have && (have.hash || chunkHash(have));
      if (!force && have && meta.hash && haveHash === meta.hash) continue;
      const body = await fetchJson(`/api/v1/overlay/parsepack/chunks/${encodeURIComponent(meta.id)}?${bust}`);
      if (!body || typeof body !== "object") continue;
      next.chunks[meta.id] = {
        ...body,
        id: meta.id,
        kind: body.kind || meta.kind,
        hash: meta.hash || chunkHash(body),
      };
    }
    for (const id of Object.keys(next.chunks)) {
      if (!remoteIds.has(id)) delete next.chunks[id];
    }
    state = next;
    persist();
    apply();
    return { ok: true, hashId: state.hashId };
  }

  function currentHashId() {
    const pack = LogParse.getActivePack();
    return (pack && pack.hashId) || state.hashId || LogParse.SEED_HASH_ID;
  }

  function ignorePatterns() {
    const pack = LogParse.getActivePack();
    return (pack && pack.ignore) || LogParse.DEFAULT_DROP_CONTAINS;
  }

  const sessionHits = Object.create(null);

  function noteHits(hits) {
    for (const [key, value] of Object.entries(hits || {})) {
      const n = Number(value);
      if (!key || !Number.isFinite(n) || n <= 0) continue;
      sessionHits[key] = (sessionHits[key] || 0) + n;
    }
  }

  function clearSessionHits() {
    for (const key of Object.keys(sessionHits)) sessionHits[key] = 0;
  }

  function debugSnapshot(hitMap) {
    const pack = LogParse.getActivePack() || compileFallback();
    const hits = hitMap && typeof hitMap === "object" ? hitMap : sessionHits;
    const chunks = (pack.chunkMeta || []).map((c) => ({
      id: c.id || "",
      kind: c.kind || "",
      hash: String(c.hash || "").slice(0, 8),
    }));
    const rules = [];
    const seen = new Set();
    for (const rule of pack.rules || []) {
      const id = String((rule && rule.id) || "");
      if (!id || seen.has(`parse:${id}`)) continue;
      seen.add(`parse:${id}`);
      rules.push({ id, kind: "parse", hits: Number(hits[id] || 0) });
    }
    for (const pattern of pack.ignore || []) {
      const id = String(pattern || "");
      if (!id || seen.has(`ignore:${id}`)) continue;
      seen.add(`ignore:${id}`);
      rules.push({ id, kind: "ignore", hits: Number(hits[id] || 0) });
    }
    if (Object.prototype.hasOwnProperty.call(hits || {}, "unknown")) {
      rules.push({ id: "unknown", kind: "unknown", hits: Number(hits.unknown || 0) });
      seen.add("parse:unknown");
      seen.add("ignore:unknown");
    }
    for (const [id, n] of Object.entries(hits || {})) {
      if (!id) continue;
      if (seen.has(`parse:${id}`) || seen.has(`ignore:${id}`)) continue;
      const kind = (pack.ignore || []).includes(id) ? "ignore" : "parse";
      seen.add(`${kind}:${id}`);
      rules.push({ id, kind, hits: Number(n || 0) });
    }
    rules.sort((a, b) => (b.hits - a.hits) || String(a.id).localeCompare(String(b.id)));
    return {
      hashId: pack.hashId || state.hashId || LogParse.SEED_HASH_ID,
      chunks,
      rules,
    };
  }

  function compileFallback() {
    try {
      return LogParse.compilePack(packFromState());
    } catch {
      return { hashId: LogParse.SEED_HASH_ID, rules: [], ignore: [], chunkMeta: [] };
    }
  }

  load();
  return { refresh, currentHashId, ignorePatterns, apply, packFromState, chunkHash, noteHits, clearSessionHits, debugSnapshot, sessionHits };
}

module.exports = { createParsepackClient, chunkHash };
