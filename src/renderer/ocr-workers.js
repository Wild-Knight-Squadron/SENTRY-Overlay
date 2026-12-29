// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * OCR worker lifecycle (SPLIT-07H, ): worker creation, the
 * health/backoff logic, the worker terminate helpers and the deadline-timer
 * helpers, moved out of ocr.js (SPLIT-07 plan seam C10; GitHub adds the
 * vendored spawn). Canvas/
 * image ops, capture-source resolution, capture health, the iris engine and
 * the scan loop stay in ocr.js. Classic script exposing one global factory;
 * NameReader calls OcrWorkers.create(state, deps) once with the state object
 * it shares.
 */
(function (root) {
  const CREATE_DEADLINE_MS = 90000;
  const TERMINATE_WAIT_MS = 2000;
  const RECOGNIZE_DEADLINE_MS = 90000;
  const CREATE_ABANDON_MS = CREATE_DEADLINE_MS * 2;
  const TERMINATE_ABANDON_MS = TERMINATE_WAIT_MS * 2;
  const REAL_CEILING = 2;
  const CREATE_BACKOFF_MIN_MS = 10000;
  const CREATE_BACKOFF_MAX_MS = 60000;
  const CREATE_RETRY_MAX_PER_HOUR = 60;
  const CREATE_RETRY_WINDOW_MS = 60 * 60 * 1000;
  const HEALTH_LOG_EVERY_MS = 60000;
  const STUCK_HUD = "reader stuck, reload the overlay";

  function create(state, deps) {
    const s = state;
    const d = deps || {};
    const Budget = (typeof OcrBudget !== "undefined" && OcrBudget) ? OcrBudget : null;
    const TEST_HARNESS = typeof deps !== "undefined" && deps && deps.testHarness === true;

    function rlog(level, message) {
      try {
        const native = window.sentryOverlay;
        if (native && typeof native.appendLog === "function") {
          native.appendLog({ level, source: "reader", message: String(message).slice(0, 600) }).catch(() => {});
        }
      } catch { /* ignore */ }
    }
    const log = typeof d.rlog === "function" ? d.rlog : rlog;

    function currentWorker(kind) {
      return kind === "chat" ? s.chatWorker : s.worker;
    }

    function kindOccupancy(kind) {
      const live = currentWorker(kind) ? 1 : 0;
      let active = 0;
      let abandoned = 0;
      for (const row of s.pendingCreates[kind].values()) {
        if (row && row.abandoned) abandoned += 1;
        else active += 1;
      }
      for (const row of s.lateTerminates[kind]) {
        if (row && row.abandoned) abandoned += 1;
        else active += 1;
      }
      return { live, active, abandoned, real: live + active + abandoned };
    }

    function maybeAbandon(kind) {
      if (!kind) return kindOccupancy(kind);
      const now = Date.now();
      for (const row of s.pendingCreates[kind].values()) {
        if (row && !row.abandoned && now - row.at >= CREATE_ABANDON_MS) row.abandoned = true;
      }
      for (const row of s.lateTerminates[kind]) {
        if (row && !row.abandoned && now - row.at >= TERMINATE_ABANDON_MS) row.abandoned = true;
      }
      return syncKindHealth(kind);
    }

    function kindAlive(kind) {
      return maybeAbandon(kind).real;
    }

    function createRefused(kind) {
      const occ = maybeAbandon(kind);
      if (s.kindDegraded[kind]) return true;
      if (occ.active > 0) return true;
      if (occ.real >= REAL_CEILING) {
        s.kindDegraded[kind] = true;
        noteStuckHealth();
        return true;
      }
      return false;
    }

    function withDeadline(promise, ms, label) {
      const entry = { timer: null, cancel: null };
      return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          if (entry.timer != null) clearTimeout(entry.timer);
          s.deadlineTimers.delete(entry);
          fn(value);
        };
        entry.cancel = () => {
          const err = new Error(`${label} cancelled`);
          err.name = "ScanAbandonedError";
          finish(reject, err);
        };
        entry.timer = setTimeout(() => {
          const err = new Error(`${label} timed out after ${Math.round(ms / 1000)}s`);
          err.name = "TimeoutError";
          finish(reject, err);
        }, ms);
        s.deadlineTimers.add(entry);
        promise.then((v) => { finish(resolve, v); }, (e) => { finish(reject, e); });
      });
    }

    function clearDeadlines() {
      const pending = [...s.deadlineTimers];
      s.deadlineTimers.clear();
      for (const entry of pending) {
        if (entry.timer != null) clearTimeout(entry.timer);
        if (typeof entry.cancel === "function") entry.cancel();
      }
    }

    function pruneCreateAttempts(kind, now) {
      s.createAttemptAt[kind] = s.createAttemptAt[kind].filter((t) => now - t < CREATE_RETRY_WINDOW_MS);
    }

    function createRetryWait(kind) {
      const now = Date.now();
      pruneCreateAttempts(kind, now);
      const recent = s.createAttemptAt[kind];
      let wait = Math.max(0, (s.kindBackoffUntil[kind] || 0) - now);
      if (recent.length >= CREATE_RETRY_MAX_PER_HOUR) {
        wait = Math.max(wait, recent[0] + CREATE_RETRY_WINDOW_MS - now);
      }
      return wait;
    }

    function bumpCreateBackoff(kind) {
      const next = s.createBackoffMs[kind]
        ? Math.min(CREATE_BACKOFF_MAX_MS, s.createBackoffMs[kind] * 2)
        : CREATE_BACKOFF_MIN_MS;
      s.createBackoffMs[kind] = next;
      s.kindBackoffUntil[kind] = Date.now() + next;
      return next;
    }

    function noteCreateOk(kind) {
      s.createBackoffMs[kind] = 0;
      s.kindBackoffUntil[kind] = 0;
    }

    function noteCreateAttempt(kind) {
      const now = Date.now();
      pruneCreateAttempts(kind, now);
      s.createAttemptAt[kind].push(now);
    }

    function noteReaderHealth(path, message) {
      const now = Date.now();
      if (now - (s.lastHealthAt[path] || 0) < HEALTH_LOG_EVERY_MS) return;
      s.lastHealthAt[path] = now;
      log("warn", `[reader] ${message}`);
    }

    function reportHostHealth(st) {
      try {
        const native = window.sentryOverlay;
        if (native && typeof native.reportReaderHostState === "function") {
          native.reportReaderHostState(st).catch(() => {});
        }
      } catch { /* ignore */ }
    }

    function noteStuckHealth() {
      s.readerStuck = true;
      noteReaderHealth("stuck", STUCK_HUD);
      reportHostHealth({ readerStuck: true, health: STUCK_HUD });
      if (typeof s.readerOpts.onHealth === "function") {
        try { s.readerOpts.onHealth(STUCK_HUD); } catch { /* ignore */ }
      }
    }

    function clearStuckHealth() {
      s.readerStuck = false;
      s.kindDegraded = { world: false, chat: false };
      reportHostHealth({ readerStuck: false, health: "" });
      if (typeof s.readerOpts.onHealth === "function") {
        try { s.readerOpts.onHealth(""); } catch { /* ignore */ }
      }
    }

    function syncKindHealth(kind) {
      if (!kind) return kindOccupancy(kind);
      const occ = kindOccupancy(kind);
      if (occ.real < REAL_CEILING) s.kindDegraded[kind] = false;
      else if (!occ.live && occ.real >= REAL_CEILING) s.kindDegraded[kind] = true;
      if (s.kindDegraded.world || s.kindDegraded.chat) noteStuckHealth();
      else if (s.readerStuck) {
        s.readerStuck = false;
        reportHostHealth({ readerStuck: false, health: "" });
        if (typeof s.readerOpts.onHealth === "function") {
          try { s.readerOpts.onHealth(""); } catch { /* ignore */ }
        }
      }
      return occ;
    }

    function rememberLateTerminate(kind, pending) {
      if (!kind || !pending) return;
      const row = { promise: pending, at: Date.now(), abandoned: false };
      s.lateTerminates[kind].add(row);
      if (s.stuckTerminate[kind] < 3) s.stuckTerminate[kind] += 1;
      const settle = () => {
        if (!s.lateTerminates[kind].has(row)) return;
        s.lateTerminates[kind].delete(row);
        if (s.stuckTerminate[kind] > 0) s.stuckTerminate[kind] -= 1;
        syncKindHealth(kind);
      };
      pending.then(settle, settle);
    }

    function waitTerminate(raw, kind, label) {
      if (!raw) return Promise.resolve(true);
      const t = Promise.resolve().then(() => raw.terminate());
      t.catch(() => {});
      return withDeadline(t, TERMINATE_WAIT_MS, label).then(() => true, () => {
        rememberLateTerminate(kind, t);
        return false;
      });
    }

    async function discardSpawned(spawned, kind) {
      if (!spawned) return true;
      return waitTerminate(spawned, kind, `${kind || "ocr"} discard`);
    }

    async function terminateWorker(which) {
      const w = which === "chat" ? s.chatWorker : s.worker;
      if (!w) return;
      const ok = await waitTerminate(w, which, `${which} OCR terminate`);
      if (which === "chat") {
        if (s.chatWorker === w) s.chatWorker = null;
      } else if (s.worker === w) s.worker = null;
      return ok;
    }

    // Recycle only the worker this caller owns. The chat pass must not kill
    // the world worker (). Never recycle while recognize() is in flight.
    async function recycleWorkersIfNeeded(kind) {
      if (!Budget || s.recycleLock || s.recognizeInFlight) return;
      if (kind === "chat") {
        if (!s.chatWorker || !Budget.shouldRecycleWorker(s.chatRecycle, Date.now())) return;
        s.recycleLock = (async () => {
          await terminateWorker("chat");
          s.chatRecycle = Budget.freshWorkerState(Date.now());
        })();
      } else if (kind === "world") {
        if (!s.worker || !Budget.shouldRecycleWorker(s.worldRecycle, Date.now())) return;
        s.recycleLock = (async () => {
          await terminateWorker("world");
          s.worldRecycle = Budget.freshWorkerState(Date.now());
        })();
      } else {
        return;
      }
      try { await s.recycleLock; } finally { s.recycleLock = null; }
    }

    // Vendored tesseract loader/unwrap pair (), mirrored from the
    // createTessWorkerFromVendor path in ocr.js. The vendored file is an ES
    // module whose only export is `default`, so a plain namespace import()
    // yields `{ default: <tesseract.js api> }`; unwrapTessVendorModule accepts
    // that namespace shape and a flat namespace alike. Every createWorker path
    // (workerPath/corePath/langPath) is a local file:// URL from the vendor
    // directory and blob URL loading and network caching stay off, so no
    // remote import is reachable. TEST_HARNESS seams let unit tests swap the
    // import for a stub namespace without hiding the real export shape.
    function resolveVendorDirUrl() {
      // Trailing slash: tesseract.js getCore imports <corePath>/tesseract-core-*.wasm.js
      // (directory form) and loadLanguage fetches <langPath>/eng.traineddata.gz.
      // NameReader hands in its own resolver (the vendored loader lives in
      // ocr-workers.js now); the local default keeps this module standalone.
      if (typeof d.resolveVendorDirUrl === "function") return d.resolveVendorDirUrl();
      return new URL("vendor/tesseract/", document.baseURI).href;
    }

    async function loadTessVendorModule() {
      if (TEST_HARNESS && typeof s.readerOpts.loadTessVendorModule === "function") {
        return s.readerOpts.loadTessVendorModule();
      }
      return import("./vendor/tesseract/tesseract.esm.min.js");
    }

    function unwrapTessVendorModule(TessModule) {
      // Accept a namespace-with-default import (the shipped vendor file) and a
      // flat namespace object (a future vendored build that re-exports flat).
      const Tesseract = TessModule && typeof TessModule.createWorker === "function"
        ? TessModule
        : (TessModule && TessModule.default);
      if (!Tesseract || typeof Tesseract.createWorker !== "function") {
        throw new Error("tesseract vendor module did not export createWorker");
      }
      return Tesseract;
    }

    async function createTessWorkerFromVendor(kind) {
      const TessModule = await loadTessVendorModule();
      const Tesseract = unwrapTessVendorModule(TessModule);
      const dirUrl = resolveVendorDirUrl();
      return Tesseract.createWorker("eng", 1, {
        // All three are file:// URLs ending in the vendor directory (or file).
        // tesseract.js 5.1.x: workerPath must be a URL the Worker can load;
        // corePath as a directory makes getCore import the vendored
        // tesseract-core-simd-lstm.wasm.js variant next to the .wasm files;
        // langPath as a directory makes loadLanguage fetch eng.traineddata.gz.
        // No CDN fallback is reachable: every path is set and local.
        workerPath: dirUrl + "worker.min.js",
        corePath: dirUrl,
        langPath: dirUrl,
        // Load the vendored worker.min.js directly instead of a blob that
        // importScripts a file:// URL, and never use a network cache.
        workerBlobURL: false,
        cacheMethod: "none",
        logger: () => {},
      });
    }

    async function spawnTessWorker(kind) {
      if (TEST_HARNESS && typeof s.readerOpts.createWorker === "function") {
        return s.readerOpts.createWorker(kind);
      }
      // SPLIT-07H ( part 1, GitHub ): the spawn is vendored tesseract
      // () - the dynamic import targets the LOCAL vendor file only.
      // There is NO CDN URL here and no remote tesseract import anywhere in
      // this file; the loader/unwrap pair mirrors the one in ocr.js so the
      // module stands alone until a later part wires NameReader to it.
      // A dep hook still wins when one is handed in (NameReader passes its
      // own spawn in later parts); the vendored path is the default.
      if (typeof d.spawnTessWorker === "function") {
        return d.spawnTessWorker(kind);
      }
      return createTessWorkerFromVendor(kind);
    }

    async function createKindWorker(kind) {
      if (currentWorker(kind)) return currentWorker(kind);
      if (createRefused(kind)) {
        const err = new Error(`${kind} OCR worker create refused (at cap)`);
        err.name = "CreateCapError";
        throw err;
      }
      const retryIn = createRetryWait(kind);
      if (retryIn > 0) {
        const err = new Error(`${kind} OCR worker create backing off`);
        err.name = "CreateBackoffError";
        throw err;
      }
      const myRun = s.runId;
      const pendingId = ++s.createSeq;
      s.pendingCreates[kind].set(pendingId, { gen: myRun, at: Date.now(), abandoned: false });
      noteCreateAttempt(kind);
      const spawnP = Promise.resolve().then(() => spawnTessWorker(kind));
      spawnP.catch(() => {});
      const dropPending = () => {
        s.pendingCreates[kind].delete(pendingId);
        syncKindHealth(kind);
      };
      const discardLate = (late) => {
        if (!late || currentWorker(kind) === late) {
          dropPending();
          return Promise.resolve();
        }
        return Promise.resolve(discardSpawned(late, kind)).then(dropPending, dropPending);
      };
      let spawned = null;
      try {
        spawned = await withDeadline(spawnP, CREATE_DEADLINE_MS, `${kind} OCR worker create`);
        if (spawned && typeof spawned.setParameters === "function") {
          const params = kind === "chat"
            ? {
              tessedit_pageseg_mode: "6",
              // ':' and ')' must be allowed: "[GLOBAL] handle:" needs the colon, and a
              // trailing "1" is often read as ")" (fixed up in NameParse).
              tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-[]():;.,?!' ",
            }
            : {
              tessedit_pageseg_mode: "11",
              tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-[] ",
            };
          await withDeadline(spawned.setParameters(params), CREATE_DEADLINE_MS, `${kind} OCR worker params`);
        }
      } catch (err) {
        spawnP.then(discardLate, dropPending);
        bumpCreateBackoff(kind);
        noteReaderHealth("fail", `${kind} OCR worker create failed; retry in ${Math.round((s.createBackoffMs[kind] || CREATE_BACKOFF_MIN_MS) / 1000)}s`);
        throw err;
      }
      if (TEST_HARNESS && typeof s.readerOpts.afterCreateHold === "function") {
        await withDeadline(Promise.resolve().then(() => s.readerOpts.afterCreateHold(kind)), CREATE_DEADLINE_MS, `${kind} OCR post-setup`).catch(() => {});
      }
      if (myRun !== s.runId || !s.running) {
        await discardLate(spawned);
        return currentWorker(kind);
      }
      if (currentWorker(kind) && currentWorker(kind) !== spawned) {
        await discardLate(spawned);
        return currentWorker(kind);
      }
      if (kind === "chat") s.chatWorker = spawned;
      else s.worker = spawned;
      dropPending();
      if (Budget) {
        if (kind === "chat") s.chatRecycle = Budget.freshWorkerState(Date.now());
        else s.worldRecycle = Budget.freshWorkerState(Date.now());
      }
      noteCreateOk(kind);
      return spawned;
    }

    async function ensureWorker() {
      await recycleWorkersIfNeeded("world");
      if (s.worker) return s.worker;
      return createKindWorker("world");
    }

    async function ensureChatWorker() {
      await recycleWorkersIfNeeded("chat");
      if (s.chatWorker) return s.chatWorker;
      return createKindWorker("chat");
    }

    async function recognizeWithLimit(kind, w, source, label) {
      if (!w) {
        const err = new Error(`${label} missing worker`);
        throw err;
      }
      const recP = Promise.resolve().then(() => w.recognize(source));
      recP.catch(() => {});
      s.recognizeInFlight += 1;
      let hold = false;
      try {
        return await withDeadline(recP, RECOGNIZE_DEADLINE_MS, label);
      } catch (err) {
        if (err && (err.name === "TimeoutError" || err.name === "ScanAbandonedError")) {
          hold = true;
          recP.then(() => { s.recognizeInFlight -= 1; }, () => { s.recognizeInFlight -= 1; });
          if (err.name === "TimeoutError") {
            if (kind === "chat") {
              if (s.chatWorker === w) s.chatWorker = null;
            } else if (s.worker === w) {
              s.worker = null;
            }
            void waitTerminate(w, kind, `${label} timeout`);
          }
        }
        throw err;
      } finally {
        if (!hold) s.recognizeInFlight -= 1;
      }
    }

    return {
      createKindWorker,
      recycleWorkersIfNeeded,
      terminateWorker,
      ensureWorker,
      ensureChatWorker,
      recognizeWithLimit,
      clearDeadlines,
      noteReaderHealth,
      noteCreateAttempt,
      noteCreateOk,
      bumpCreateBackoff,
      createRetryWait,
      clearStuckHealth,
      // The base capture-health code (F31-04) and the F31-01 watchdog live in
      // ocr.js and reuse these helpers; they were part of the moved lifecycle.
      waitTerminate,
      reportHostHealth,
      noteStuckHealth,
      kindAlive,
      maybeAbandon,
      kindOccupancy,
      // (GitHub ) vendored loader/unwrap seams: NameReader's
      // _test hooks delegate to these so the unit tests exercise the real
      // unwrap against the actual vendor module.
      createTessWorkerFromVendor,
      unwrapTessVendorModule,
      deadlineTimers: s.deadlineTimers,
      CREATE_DEADLINE_MS,
      TERMINATE_WAIT_MS,
      RECOGNIZE_DEADLINE_MS,
      CREATE_ABANDON_MS,
      TERMINATE_ABANDON_MS,
      REAL_CEILING,
      STUCK_HUD,
      CREATE_BACKOFF_MIN_MS,
      CREATE_BACKOFF_MAX_MS,
      CREATE_RETRY_MAX_PER_HOUR,
      CREATE_RETRY_WINDOW_MS,
    };
  }

  const api = { create };
  root.OcrWorkers = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);