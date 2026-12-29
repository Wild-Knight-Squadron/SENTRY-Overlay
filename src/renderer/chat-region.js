// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Chat-panel pass for the name reader.
 * Works on ImageData-like objects ({ data: RGBA Uint8(Clamped)Array, width, height })
 * so the same code runs in the renderer (canvas) and in node tests.
 *
 * Star Citizen chat is small text on a busy background; the [CHANNEL] tag is
 * coloured (orange/blue/green/red/yellow) and handles are white. We crop the
 * chat region at full capture resolution, upscale it, and binarise on the
 * brightest channel so every tag colour and the white handle survive equally.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ChatRegion = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // SC lays the HUD out in a 16:9 area: on ultrawide (21:9, 32:9) that area is
  // centred with the extra width outside it; on 16:10 it spans the full width.
  // Chat sits at the left edge of that HUD area, mid-height. All geometry here
  // is relative to the HUD area, never fixed pixels.
  // Default search area in HUD-area fractions (x may go slightly negative to
  // allow for chat anchored a bit outside the 16:9 area on ultrawide).
  const DEFAULT_HUD_REGION = { x: -0.06, y: 0.12, w: 0.52, h: 0.76 };
  // Back-compat: frame-fraction region (used when the user overrides it).
  const DEFAULT_REGION = { x: 0, y: 0.1, w: 0.45, h: 0.8 };
  // Target height (px) of a chat text line after upscaling.
  const TARGET_LINE_PX = 30;
  // Chat line height as a fraction of HUD-area height at default HUD scale.
  const LINE_FRAC = 0.0112;
  // CPU budget: max pixels handed to OCR per chat pass (crop first, then enlarge).
  // Small HUDs (720p/768p) keep the old 4.5 MP ceiling so anti-aliased text
  // can still be enlarged. Ultrawide / 1440p+ cap the source crop
  // and the after-scale image so a 5120x1440 chat pass is not 4.5 MP.
  const MAX_OCR_PIXELS = 4.5e6;
  const MAX_OCR_PIXELS_WIDE = 1.8e6;
  const MAX_CROP_PIXELS_WIDE = 9e5;
  const MAX_SCALE = 4;
  const SMALL_HUD_H = 800;

  function clampRegion(r) {
    const src = r && typeof r === "object" ? r : DEFAULT_REGION;
    const x = Math.min(0.95, Math.max(0, Number(src.x) || 0));
    const y = Math.min(0.95, Math.max(0, Number(src.y) || 0));
    const w = Math.min(1 - x, Math.max(0.05, Number(src.w) || DEFAULT_REGION.w));
    const h = Math.min(1 - y, Math.max(0.05, Number(src.h) || DEFAULT_REGION.h));
    return { x, y, w, h };
  }

  /** The 16:9 HUD area inside a frame of any size/aspect, in pixels. */
  function hudArea(fw, fh) {
    const w = Math.min(fw, fh * 16 / 9);
    const h = Math.min(fh, fw * 9 / 16);
    return { x: (fw - w) / 2, y: (fh - h) / 2, w, h };
  }

  // Upscale so a chat line reaches TARGET_LINE_PX, based on HUD-area height.
  function scaleFor(frameH, frameW) {
    const hudH = Number.isFinite(frameW) ? hudArea(frameW, frameH).h : frameH;
    const linePx = Math.max(3, hudH * LINE_FRAC);
    return Math.min(MAX_SCALE, Math.max(1, TARGET_LINE_PX / linePx));
  }

  /** Default chat search region as frame fractions for this frame size. */
  function defaultRegion(fw, fh) {
    const hud = hudArea(fw, fh);
    const r = DEFAULT_HUD_REGION;
    const x0 = Math.max(0, hud.x + r.x * hud.w);
    const x1 = Math.min(fw, hud.x + (r.x + r.w) * hud.w);
    const y0 = Math.max(0, hud.y + r.y * hud.h);
    const y1 = Math.min(fh, hud.y + (r.y + r.h) * hud.h);
    return clampRegion({ x: x0 / fw, y: y0 / fh, w: (x1 - x0) / fw, h: (y1 - y0) / fh });
  }

  function pixelRect(region, fw, fh) {
    const r = clampRegion(region);
    return {
      x: Math.round(r.x * fw),
      y: Math.round(r.y * fh),
      w: Math.max(1, Math.round(r.w * fw)),
      h: Math.max(1, Math.round(r.h * fh)),
    };
  }

  function ocrPixelBudget(fw, fh) {
    return hudArea(fw, fh).h <= SMALL_HUD_H ? MAX_OCR_PIXELS : MAX_OCR_PIXELS_WIDE;
  }

  function trimRectToPixels(rect, maxPx) {
    const cap = Math.max(32, Math.floor(Number(maxPx) || 0));
    if (rect.w * rect.h <= cap) return rect;
    const h = Math.max(32, Math.floor(cap / Math.max(1, rect.w)));
    if (h < rect.h) {
      rect.y += Math.floor((rect.h - h) / 2);
      rect.h = h;
    }
    return rect;
  }

 /**
 * Full plan for one chat pass: crop rect (px) and scale, within the CPU budget.
 * region: frame-fraction override/tracked region, or null for the default.
 */
  function planCrop(fw, fh, region) {
    const rect = pixelRect(region || defaultRegion(fw, fh), fw, fh);
    const wide = hudArea(fw, fh).h > SMALL_HUD_H;
    if (wide) trimRectToPixels(rect, MAX_CROP_PIXELS_WIDE);
    let scale = scaleFor(fh, fw);
    const budget = ocrPixelBudget(fw, fh);
    const px = rect.w * rect.h * scale * scale;
    if (px > budget) {
      // Wide frames: keep the line-height scale and shrink the crop first so
      // a 32:9 capture is downscaled instead of feeding Tesseract 4.5 MP.
      if (wide) trimRectToPixels(rect, budget / (scale * scale));
      if (rect.w * rect.h * scale * scale > budget) {
        scale = Math.max(1, Math.sqrt(budget / (rect.w * rect.h)));
      }
    }
    // If even 1x is over budget (huge override), trim the crop height around its centre.
    if (rect.w * rect.h * scale * scale > budget) {
      trimRectToPixels(rect, budget / (scale * scale));
    }
    // Passes cycle one per frame; chat lines stay up far longer than a cycle.
    // Brightest channel suits dark backgrounds; darkest channel removes
    // yellow/orange and hazard-stripe backgrounds; local contrast handles
    // light text on bright, uneven backgrounds. Small text (720p/768p) is
    // anti-aliased darker: lower cuts there.
    const hudH = hudArea(fw, fh).h;
    const linePx = Math.max(3, hudH * LINE_FRAC);
    const small = scale >= 3;
    const thresholds = [
      { mode: "max", cut: small ? 140 : 165 },
      { mode: "min", cut: small ? 100 : 120 },
      { mode: "local", cut: 30, radius: Math.round(linePx * 3.75), floor: 60 },
      { mode: "max", cut: small ? 165 : 140 },
      { mode: "local", cut: 45, radius: Math.round(linePx * 2.5), floor: 90 },
    ];
    return { rect, scale, thresholds };
  }

 /**
 * Crop + upscale + binarise. Returns dark text on white ImageData-like.
 * threshold: brightest-channel cut (0-255).
 */
 /**
 * Crop + upscale + binarise. Returns dark text on white ImageData-like.
 * threshold: a number (brightest-channel cut, 0-255) or a pass spec
 * { mode: "max"|"min"|"local", cut }.
 * - max: brightest channel >= cut (dark backgrounds, coloured tags).
 * - min: darkest channel >= cut. Chat text is white/pale cyan, so all
 * three channels are high; yellow/orange backgrounds and
 * yellow-black hazard stripes have a low blue channel and drop out.
 * - local: darkest channel stands out from its neighbourhood by >= cut
 * (light text on bright, uneven backgrounds).
 */
  function preprocess(img, rect, scale, threshold) {
    const spec = (threshold && typeof threshold === "object") ? threshold : { mode: "max", cut: threshold };
    const mode = spec.mode || "max";
    const cut = Number.isFinite(spec.cut) ? spec.cut : (mode === "local" ? 40 : 165);
    const ow = Math.max(1, Math.round(rect.w * scale));
    const oh = Math.max(1, Math.round(rect.h * scale));
    const out = new Uint8ClampedArray(ow * oh * 4);
    const src = img.data;
    const sw = img.width;
    const sh = img.height;
    // Per-source-pixel score for the crop rectangle.
    const rx = Math.max(0, Math.floor(rect.x)); const ry = Math.max(0, Math.floor(rect.y));
    const rw = Math.max(1, Math.min(sw - rx, Math.ceil(rect.w) + 1));
    const rh = Math.max(1, Math.min(sh - ry, Math.ceil(rect.h) + 1));
    const score = new Float32Array(rw * rh);
    for (let y = 0; y < rh; y += 1) {
      for (let x = 0; x < rw; x += 1) {
        const i = ((y + ry) * sw + (x + rx)) * 4;
        const r = src[i]; const g = src[i + 1]; const b = src[i + 2];
        score[y * rw + x] = mode === "max"
          ? (r > g ? (r > b ? r : b) : (g > b ? g : b))
          : (r < g ? (r < b ? r : b) : (g < b ? g : b));
      }
    }
    let level = cut;
    if (mode === "local") {
      // Subtract a box-blurred background (radius ~ 2 chat lines).
      const rad = Math.max(6, Math.round(Number(spec.radius) || 20));
      const ii = new Float64Array((rw + 1) * (rh + 1));
      for (let y = 0; y < rh; y += 1) {
        let row = 0;
        for (let x = 0; x < rw; x += 1) {
          row += score[y * rw + x];
          ii[(y + 1) * (rw + 1) + x + 1] = ii[y * (rw + 1) + x + 1] + row;
        }
      }
      const floor = Number.isFinite(spec.floor) ? spec.floor : 120;
      const diff = new Float32Array(rw * rh);
      for (let y = 0; y < rh; y += 1) {
        const y0 = Math.max(0, y - rad); const y1 = Math.min(rh, y + rad + 1);
        for (let x = 0; x < rw; x += 1) {
          const x0 = Math.max(0, x - rad); const x1 = Math.min(rw, x + rad + 1);
          const sum = ii[y1 * (rw + 1) + x1] - ii[y0 * (rw + 1) + x1] - ii[y1 * (rw + 1) + x0] + ii[y0 * (rw + 1) + x0];
          const mean = sum / ((y1 - y0) * (x1 - x0));
          const v = score[y * rw + x];
          diff[y * rw + x] = v >= floor ? v - mean : -255;
        }
      }
      score.set(diff);
    }
    const at = (x, y) => score[Math.min(rh - 1, Math.max(0, y - ry)) * rw + Math.min(rw - 1, Math.max(0, x - rx))];
    // Bilinear sampling of the score, then threshold. Nearest sampling made
    // small (720p/768p) text blocky enough to defeat OCR.
    for (let oy = 0; oy < oh; oy += 1) {
      const fy = rect.y + (oy + 0.5) / scale - 0.5;
      const y0 = Math.min(sh - 1, Math.max(0, Math.floor(fy)));
      const y1 = Math.min(sh - 1, y0 + 1);
      const ty = Math.min(1, Math.max(0, fy - y0));
      for (let ox = 0; ox < ow; ox += 1) {
        const fx = rect.x + (ox + 0.5) / scale - 0.5;
        const x0 = Math.min(sw - 1, Math.max(0, Math.floor(fx)));
        const x1 = Math.min(sw - 1, x0 + 1);
        const tx = Math.min(1, Math.max(0, fx - x0));
        const top = at(x0, y0) * (1 - tx) + at(x1, y0) * tx;
        const bot = at(x0, y1) * (1 - tx) + at(x1, y1) * tx;
        const val = top * (1 - ty) + bot * ty;
        const v = val >= level ? 0 : 255;
        const o = (oy * ow + ox) * 4;
        out[o] = v;
        out[o + 1] = v;
        out[o + 2] = v;
        out[o + 3] = 255;
      }
    }
    return { data: out, width: ow, height: oh };
  }

  /** Bounding box (frame fractions) of parsed chat lines, padded, for the next tick. */
  function trackedRegion(hits, fallback, fw, fh) {
    const rows = (hits || []).filter((h) => h && Number.isFinite(h.x));
    if (!rows.length) return clampRegion(fallback);
    let x0 = 1; let y0 = 1; let x1 = 0; let y1 = 0;
    for (const h of rows) {
      x0 = Math.min(x0, h.x); y0 = Math.min(y0, h.y);
      x1 = Math.max(x1, h.x + h.w); y1 = Math.max(y1, h.y + h.h);
    }
    // Chat grows upward and messages wrap to the right: pad generously.
    // Padding is in HUD-area units so ultrawide/16:10 get the same margin.
    const hud = fw && fh ? hudArea(fw, fh) : null;
    const kx = hud ? hud.w / fw : 1;
    const ky = hud ? hud.h / fh : 1;
    return clampRegion({
      x: x0 - 0.03 * kx,
      y: y0 - 0.15 * ky,
      w: (x1 - x0) + 0.3 * kx,
      h: (y1 - y0) + 0.27 * ky,
    });
  }

  return {
    DEFAULT_REGION, DEFAULT_HUD_REGION, TARGET_LINE_PX, MAX_OCR_PIXELS,
    MAX_OCR_PIXELS_WIDE, MAX_CROP_PIXELS_WIDE, SMALL_HUD_H, ocrPixelBudget,
    clampRegion, hudArea, scaleFor, defaultRegion, pixelRect, planCrop, preprocess, trackedRegion,
  };
});
