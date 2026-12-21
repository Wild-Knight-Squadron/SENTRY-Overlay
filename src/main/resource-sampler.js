// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Opt-in process resource sample for existing overlay telemetry .
 * Emits perf.resource with mem_mb / cpu_pct / uptime_s only. No paths,
 * hostnames, IPs, or free text. The caller must gate on telemetryExtra
 * ("Other telemetry (usage and performance)" already covers performance
 * numbers). If that opt-in is off, start() still no-ops on each tick.
 */

function cpuPctFrom(delta, elapsedMs) {
  const usedUs = (Number(delta && delta.user) || 0) + (Number(delta && delta.system) || 0);
  const windowUs = Math.max(1, Number(elapsedMs) || 1) * 1000;
  const pct = (usedUs / windowUs) * 100;
  if (!Number.isFinite(pct) || pct < 0) return 0;
  return Math.min(400, Math.round(pct));
}

function createResourceSampler(opts) {
  const o = opts || {};
  const intervalMs = Number(o.intervalMs) > 0 ? Number(o.intervalMs) : 60000;
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const usage = typeof o.memoryUsage === "function" ? o.memoryUsage : () => process.memoryUsage();
  const cpuUsage = typeof o.cpuUsage === "function" ? o.cpuUsage : (prev) => process.cpuUsage(prev);
  const allowed = typeof o.allowed === "function" ? o.allowed : () => false;
  const record = typeof o.record === "function" ? o.record : () => {};
  const setT = o.setTimeout || setTimeout;
  const clearT = o.clearTimeout || clearTimeout;
  let timer = null;
  let lastCpu = cpuUsage();
  let lastAt = now();
  let lastSample = null;

  function sample() {
    if (!allowed()) return null;
    const t = now();
    const mem = usage() || {};
    const delta = cpuUsage(lastCpu);
    const elapsed = Math.max(1, t - lastAt);
    lastCpu = cpuUsage();
    lastAt = t;
    const rss = Number(mem.rss) || 0;
    const heap = Number(mem.heapUsed) || 0;
    lastSample = {
      mem_mb: Math.round(rss / (1024 * 1024)),
      heap_mb: Math.round(heap / (1024 * 1024)),
      cpu_pct: cpuPctFrom(delta, elapsed),
      uptime_s: Math.round((Number(o.uptimeS) >= 0 ? Number(o.uptimeS) : process.uptime())),
    };
    record("perf.resource", {
      fields: {
        component: "main",
        mem_mb: lastSample.mem_mb,
        cpu_pct: lastSample.cpu_pct,
        uptime_s: lastSample.uptime_s,
      },
    });
    return lastSample;
  }

  function start() {
    if (timer) return;
    timer = setT(() => {
      try { sample(); } catch { /* ignore */ }
    }, intervalMs);
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  function stop() {
    if (timer) {
      clearT(timer);
      timer = null;
    }
  }

  return { start, stop, sample, last: () => lastSample };
}

module.exports = { createResourceSampler, cpuPctFrom };
