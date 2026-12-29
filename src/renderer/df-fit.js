// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Data view best-fit scaling.
 * The diagram is laid out at its natural size (at least NATURAL_WIDTH wide)
 * and scaled down with a CSS transform to fit the window. It never scales
 * above 1, and never so far that the SMALLEST text (labels, chips) drops below MIN_FONT_PX:
 * below that the scale stays at the minimum and the container scrolls.
 * Recomputed by ResizeObserver (container and content) and window resize.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SentryDfFit = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const NATURAL_WIDTH = 720;
  const MIN_FONT_PX = 9.5;

  /** Smallest scale that keeps baseFontPx at or above minFontPx (never above 1). */
  function minScale(baseFontPx, minFontPx) {
    const base = Number(baseFontPx) > 0 ? Number(baseFontPx) : 13;
    const min = Number(minFontPx) > 0 ? Number(minFontPx) : MIN_FONT_PX;
    return Math.min(1, min / base);
  }

 /**
 * Best-fit scale for content of natural size (w x h) in a box (cw x ch),
 * clamped to [minScale, 1]. scrolls is true when the clamped content
 * still does not fit.
 */
  function fitScale(o) {
    const w = Math.max(1, Number(o.width) || 1);
    const h = Math.max(1, Number(o.height) || 1);
    const cw = Math.max(0, Number(o.containerWidth) || 0);
    const ch = Math.max(0, Number(o.containerHeight) || 0);
    const lo = minScale(o.baseFontPx, o.minFontPx);
    const best = Math.min(1, cw / w, ch / h);
    const scale = Math.max(lo, best);
    return { scale, min: lo, clamped: best < lo, scrolls: w * scale > cw + 0.5 || h * scale > ch + 0.5 };
  }

 /**
 * Tabbed fallback: when the full diagram can't fit at the
 * minimum readable scale, switch to tabs (one column each, vertical scroll).
 * Switch back only once the full diagram fits with HYSTERESIS headroom, so
 * the layout doesn't flicker at the boundary.
 * m = { best, min }: best = unclamped fit scale of the full diagram.
 */
  const HYSTERESIS = 1.03;
  function nextLayout(mode, m) {
    const best = Number(m && m.best);
    const min = Number(m && m.min) || minScale();
    if (!Number.isFinite(best)) return mode === "tabs" ? "tabs" : "full";
    if (mode === "tabs") return best >= min * HYSTERESIS ? "full" : "tabs";
    return best < min ? "tabs" : "full";
  }

  /** Wire scaling: container scrolls, sizer takes the scaled size, stage is transformed. */
  function attach(opts) {
    const o = opts || {};
    const { container, sizer, stage } = o;
    const win = o.window || (typeof window !== "undefined" ? window : null);
    if (!container || !sizer || !stage || !win) return null;
    const naturalWidth = o.naturalWidth || NATURAL_WIDTH;
    let current = 1;
    let pending = 0;

    // Smallest font actually rendered in the diagram (elements with their own text).
    function baseFont() {
      let min = Infinity;
      try {
        const els = stage.querySelectorAll ? stage.querySelectorAll("*") : [];
        for (const el of els) {
          if (el.offsetParent === null && el !== stage) continue; // hidden
          let own = false;
          for (const n of el.childNodes || []) if (n.nodeType === 3 && n.textContent.trim()) { own = true; break; }
          if (!own) continue;
          const f = parseFloat(win.getComputedStyle(el).fontSize);
          if (f > 0 && f < min) min = f;
        }
        if (min === Infinity) min = parseFloat(win.getComputedStyle(stage).fontSize) || 13;
      } catch { min = 13; }
      return min;
    }

    function apply() {
      pending = 0;
      const cs = win.getComputedStyle(container);
      // Tabs mode: measure the FULL diagram at the current size in the same
      // frame (layout flips off and back on before any paint), then unscale.
      const tabbed = Boolean(o.isTabbed && o.isTabbed());
      if (tabbed && o.setTabbed) o.setTabbed(false);
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const cw = container.clientWidth - padX;
      const ch = container.clientHeight - padY;
      // Lay out at scale 1 at the container width, never narrower than naturalWidth.
      stage.style.width = `${Math.max(naturalWidth, Math.floor(cw))}px`;
      const w = stage.offsetWidth;
      const h = stage.offsetHeight;
      const r = fitScale({ width: w, height: h, containerWidth: cw, containerHeight: ch, baseFontPx: baseFont(), minFontPx: o.minFontPx });
      r.best = Math.min(1, cw / Math.max(1, w), ch / Math.max(1, h));
      container.dataset.best = r.best.toFixed(3);
      if (tabbed) {
        if (o.setTabbed) o.setTabbed(true);
        stage.style.transform = "";
        stage.style.width = "";
        sizer.style.width = "";
        sizer.style.height = "";
        container.classList.remove("df-fit-scroll");
        current = 1;
        r.tabs = true;
        if (o.onScale) o.onScale(r);
        return;
      }
      current = r.scale;
      stage.style.transform = r.scale === 1 ? "" : `scale(${r.scale})`;
      sizer.style.width = `${Math.ceil(w * r.scale)}px`;
      sizer.style.height = `${Math.ceil(h * r.scale)}px`;
      container.classList.toggle("df-fit-scroll", r.scrolls);
      container.dataset.scale = r.scale.toFixed(3);
      if (o.onScale) o.onScale(r);
    }

    function schedule() {
      if (pending) return;
      pending = win.requestAnimationFrame ? win.requestAnimationFrame(apply) : (apply(), 0);
    }

    let ro = null;
    if (typeof win.ResizeObserver === "function") {
      ro = new win.ResizeObserver(schedule);
      ro.observe(container);
      ro.observe(stage);
    }
    win.addEventListener("resize", schedule);
    apply();
    return { refresh: apply, scale: () => current, disconnect: () => { if (ro) ro.disconnect(); win.removeEventListener("resize", schedule); } };
  }

  return { fitScale, minScale, attach, nextLayout, HYSTERESIS, NATURAL_WIDTH, MIN_FONT_PX };
});
