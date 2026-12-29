// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.119 Data view flow animation (overlay-data-sources-ux.md 13).
 * One canvas, <= 30 fps, particle pool capped (~150), batched pulses (never a
 * flood), no requestAnimationFrame loop while idle, paused while the window is
 * hidden, off for prefers-reduced-motion or Options > Reduce animation.
 * Shared lines end at the lists: they never connect to uploads/destinations.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SentryDataFlow = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const MAX_PARTICLES = 150;
  const FRAME_MS = 1000 / 30;
  const MAX_PER_BURST = 4;

  /** How many particles one counter delta becomes (bursts are batched). */
  function burstSize(delta) {
    const d = Math.max(0, Number(delta) || 0);
    if (!d) return 0;
    return Math.min(MAX_PER_BURST, 1 + Math.floor(Math.log2(d)));
  }

  function reducedMotion(settings, win) {
    if (settings && settings.reduceAnimation === true) return true;
    try { return Boolean(win && win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch { return false; }
  }

  function bez(a, b, t) {
    const u = 1 - t;
    const c1x = (a.x + b.x) / 2;
    return {
      x: u * u * u * a.x + 3 * u * u * t * c1x + 3 * u * t * t * c1x + t * t * t * b.x,
      y: u * u * u * a.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t * t * t * b.y,
    };
  }

  function createFlow(opts) {
    const o = opts || {};
    const canvas = o.canvas;
    const win = o.window || (typeof window !== "undefined" ? window : null);
    const doc = o.document || (typeof document !== "undefined" ? document : null);
    const ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
    const particles = [];
    let links = []; // {from: el, to: el, color, state, kind: "in"|"out", id}
    let core = null;
    let raf = 0;
    let last = 0;
    let reduced = false;

    // Best-fit scaling (df-fit.js) transforms the diagram: client rects are in
    // screen pixels, the canvas draws in layout pixels. k converts between them.
    function scaleOf(b) {
      const w = canvas && canvas.offsetWidth;
      return w && b && b.width ? b.width / w : 1;
    }

    function rel(el, side) {
      if (!el || !canvas) return { x: 0, y: 0 };
      const a = el.getBoundingClientRect();
      const b = canvas.getBoundingClientRect();
      const k = scaleOf(b);
      return { x: ((side === "right" ? a.right : a.left) - b.left) / k, y: (a.top - b.top + a.height / 2) / k };
    }

    function size() {
      if (!canvas) return;
      const b = canvas.getBoundingClientRect();
      const w = canvas.offsetWidth || b.width;
      const h = canvas.offsetHeight || b.height;
      canvas.width = Math.max(1, Math.round(w));
      canvas.height = Math.max(1, Math.round(h));
    }

    function line(a, b, color, width, dashed) {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      const mx = (a.x + b.x) / 2;
      ctx.bezierCurveTo(mx, a.y, mx, b.y, b.x, b.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dashed ? [4, 6] : []);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    function endpoints(link) {
      if (!core) return null;
      // 0.1.122: a link may end on a tile inside the core (direct GIM links).
      const c = (link.target || core).getBoundingClientRect();
      const b = canvas.getBoundingClientRect();
      const k = scaleOf(b);
      const cy = (c.top - b.top + c.height / 2) / k;
      if (link.kind === "in") {
        const a = rel(link.el, "right");
        a.x = Math.max(0, Math.min(a.x, 2));
        return [a, { x: (c.left - b.left) / k, y: cy }];
      }
      const z = rel(link.el, "left");
      z.x = Math.min(canvas.width, Math.max(z.x, canvas.width - 2));
      return [{ x: (c.right - b.left) / k, y: cy }, z];
    }

    function drawStatic() {
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const l of links) {
        const ends = endpoints(l);
        if (!ends) continue;
        const off = l.state === "off";
        const bad = l.state === "error";
        const col = bad ? "rgba(255,23,68,.5)" : off ? "rgba(90,100,120,.25)" : `${l.color}${l.filtered ? "40" : "70"}`;
        line(ends[0], ends[1], col, l.filtered ? 1 : 2, off || bad);
        if (l.filtered && !off) {
          const m = bez(ends[0], ends[1], 0.5);
          ctx.fillStyle = "#ffc400";
          ctx.font = "12px monospace";
          ctx.fillText("▽", m.x - 4, m.y - 4);
        }
      }
    }

    function frame(now) {
      raf = 0;
      if (doc && doc.hidden) return; // paused while hidden; resumed on visibilitychange
      if (now - last < FRAME_MS) { raf = win.requestAnimationFrame(frame); return; }
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      drawStatic();
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i];
        p.t += dt * 1.1;
        if (p.t >= 1 || (p.ghost && p.t > 0.6)) { particles.splice(i, 1); continue; }
        const ends = endpoints(p.link);
        if (!ends) { particles.splice(i, 1); continue; }
        const pos = bez(ends[0], ends[1], p.t);
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, p.ghost ? 1.5 : 2 + p.weight, 0, Math.PI * 2);
        ctx.fillStyle = p.ghost ? "rgba(255,255,255,.25)" : p.link.color;
        ctx.shadowColor = p.link.color;
        ctx.shadowBlur = p.ghost ? 0 : 8;
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      if (particles.length) raf = win.requestAnimationFrame(frame);
    }

    function kick() {
      if (raf || reduced || !win || !win.requestAnimationFrame) return;
      last = 0;
      raf = win.requestAnimationFrame(frame);
    }

    function pulse(id, delta, opts2) {
      if (reduced) return 0;
      const link = links.find((l) => l.id === id);
      if (!link || link.state === "off" || link.state === "error") return 0;
      const n = burstSize(delta);
      let made = 0;
      for (let i = 0; i < n && particles.length < MAX_PARTICLES; i += 1) {
        particles.push({ link, t: -i * 0.08, ghost: Boolean(opts2 && opts2.ghost), weight: Math.min(2, (Number(delta) || 1) / 20) });
        made += 1;
      }
      if (made) kick();
      return made;
    }

    function setLinks(next, coreEl, settings) {
      links = Array.isArray(next) ? next : [];
      core = coreEl || core;
      reduced = reducedMotion(settings, win);
      if (reduced) particles.length = 0;
      size();
      drawStatic();
    }

    if (doc) doc.addEventListener("visibilitychange", () => { if (!doc.hidden && particles.length) kick(); });
    if (win && win.addEventListener) win.addEventListener("resize", () => { size(); drawStatic(); });

    return { pulse, setLinks, redraw: drawStatic, resize: () => { size(); drawStatic(); }, count: () => particles.length, isReduced: () => reduced };
  }

  return { createFlow, burstSize, reducedMotion, MAX_PARTICLES, FRAME_MS };
});
