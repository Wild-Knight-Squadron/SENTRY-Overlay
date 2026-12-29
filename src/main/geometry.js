// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Pure geometry helpers for placing the options window on a work area.
 * Kept Electron-free so it can be unit-tested with node.
 */

function clampRectToWorkArea(rect, workArea) {
  const area = workArea || { x: 0, y: 0, width: 1920, height: 1080 };
  const width = Math.max(1, Math.min(Number(rect.width) || 1, area.width));
  const height = Math.max(1, Math.min(Number(rect.height) || 1, area.height));
  let x = Number(rect.x);
  let y = Number(rect.y);
  if (!Number.isFinite(x)) x = area.x;
  if (!Number.isFinite(y)) y = area.y;
  if (x < area.x) x = area.x;
  if (y < area.y) y = area.y;
  if (x + width > area.x + area.width) x = area.x + area.width - width;
  if (y + height > area.y + area.height) y = area.y + area.height - height;
  return { x, y, width, height };
}

function placeBesideParent(parent, size, workArea) {
  const width = Math.max(1, Number(size.width) || 560);
  const height = Math.max(1, Number(size.height) || 620);
  const parentBox = parent || { x: workArea.x + 40, y: workArea.y + 40, width: 400, height: 640 };
  const rightX = parentBox.x + parentBox.width + 12;
  const leftX = parentBox.x - width - 12;
  const preferRight = rightX + width <= workArea.x + workArea.width;
  const x = preferRight ? rightX : leftX;
  return clampRectToWorkArea(
    { x, y: parentBox.y, width, height },
    workArea,
  );
}

/** Overlay window rects as fractions of a capture (screen) frame. */
function normalizeOverlayRects(windows, captureRect) {
  const cap = captureRect || { x: 0, y: 0, width: 1, height: 1 };
  const cw = Math.max(1, Number(cap.width) || 1);
  const ch = Math.max(1, Number(cap.height) || 1);
  const cx = Number(cap.x) || 0;
  const cy = Number(cap.y) || 0;
  const out = [];
  for (const win of windows || []) {
    const x = Number(win.x);
    const y = Number(win.y);
    const w = Number(win.width);
    const h = Number(win.height);
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;
    const ix0 = Math.max(x, cx);
    const iy0 = Math.max(y, cy);
    const ix1 = Math.min(x + w, cx + cw);
    const iy1 = Math.min(y + h, cy + ch);
    if (ix1 - ix0 < 2 || iy1 - iy0 < 2) continue;
    out.push({
      x: (ix0 - cx) / cw,
      y: (iy0 - cy) / ch,
      w: (ix1 - ix0) / cw,
      h: (iy1 - iy0) / ch,
    });
  }
  return out;
}

function isOverlaySelfCapture(sourceName, titles) {
  const name = String(sourceName || "").toLowerCase();
  if (!name) return false;
  if (/sentry|overlay/.test(name) && !/star citizen/.test(name)) return true;
  for (const title of titles || []) {
    const t = String(title || "").trim().toLowerCase();
    if (t && name.includes(t)) return true;
  }
  return false;
}

function normalizeDrawerSide(raw) {
  const s = String(raw || "right").toLowerCase();
  if (s === "left" || s === "bottom") return s;
  return "right";
}

function drawerMinSize(name) {
  switch (String(name || "")) {
    case "settings": return { width: 480, height: 420 };
    case "streams": return { width: 560, height: 380 };
    case "feed": return { width: 400, height: 420 };
    case "battle": return { width: 420, height: 440 };
    case "events": return { width: 480, height: 400 };
    case "search":
    default: return { width: 360, height: 380 };
  }
}

function drawerNeededSize(current, side, mins, chrome, listMin) {
  const cur = current || { width: 0, height: 0 };
  const gap = Number(chrome && chrome.gap) || 8;
  const top = Number(chrome && chrome.top) || 56;
  const bottom = Number(chrome && chrome.bottom) || 8;
  const listW = Number(listMin && listMin.width) || 260;
  const listH = Number(listMin && listMin.height) || 200;
  const dw = Math.max(280, Number(mins && mins.width) || 360);
  const dh = Math.max(180, Number(mins && mins.height) || 360);
  let needW = Number(cur.width) || 0;
  let needH = Number(cur.height) || 0;
  if (side === "bottom") {
    needW = Math.max(needW, Math.max(listW, dw));
    needH = Math.max(needH, top + listH + dh + bottom + gap);
  } else {
    needW = Math.max(needW, listW + dw + gap);
    needH = Math.max(needH, top + Math.max(listH, dh) + bottom);
  }
  return {
    width: needW,
    height: needH,
    grewW: needW > (Number(cur.width) || 0) + 1,
    grewH: needH > (Number(cur.height) || 0) + 1,
  };
}

function drawerOpenBounds(current, needed, side) {
  const cur = current || { x: 0, y: 0, width: 0, height: 0 };
  const next = {
    x: Number(cur.x) || 0,
    y: Number(cur.y) || 0,
    width: Number(needed && needed.width) || Number(cur.width) || 0,
    height: Number(needed && needed.height) || Number(cur.height) || 0,
  };
  if (side === "left" && needed && needed.grewW) {
    next.x = (Number(cur.x) || 0) - (next.width - (Number(cur.width) || 0));
  }
  return next;
}

function drawerViewBounds(content, side, chrome, listMin) {
  const w = Math.max(1, Number(content && content.width) || 1);
  const h = Math.max(1, Number(content && content.height) || 1);
  const gap = Number(chrome && chrome.gap) || 8;
  const top = Number(chrome && chrome.top) || 56;
  const bottom = Number(chrome && chrome.bottom) || 8;
  const listW = Number(listMin && listMin.width) || 260;
  const listH = Number(listMin && listMin.height) || 200;
  const usableH = Math.max(80, h - top - bottom);
  if (side === "bottom") {
    const list = Math.max(listH, Math.floor(usableH * 0.48));
    return {
      x: gap,
      y: top + list,
      width: Math.max(80, w - gap * 2),
      height: Math.max(80, h - top - list - bottom - gap),
    };
  }
  const list = Math.max(listW, Math.floor(w * 0.42));
  const drawerW = Math.max(80, w - list - gap);
  if (side === "left") {
    return { x: gap, y: top, width: drawerW, height: Math.max(80, usableH - gap) };
  }
  return { x: list, y: top, width: drawerW, height: Math.max(80, usableH - gap) };
}

function drawerRestorePlan(remembered, expanded, current) {
  if (!remembered || !expanded) return { restore: false, bounds: current || remembered };
  const now = current || {};
  const next = {
    x: Number(now.x) || 0,
    y: Number(now.y) || 0,
    width: Number(now.width) || 0,
    height: Number(now.height) || 0,
  };
  let restore = false;
  if (expanded.grewW && next.width <= (Number(expanded.toWidth) || 0) + 4) {
    next.width = remembered.width;
    next.x = remembered.x;
    restore = true;
  }
  if (expanded.grewH && next.height <= (Number(expanded.toHeight) || 0) + 4) {
    next.height = remembered.height;
    next.y = remembered.y;
    restore = true;
  }
  return { restore, bounds: next };
}


function snapDuringDrag(origin, proposed, workArea, snapThreshold, unstickThreshold) {
  const snap = Number.isFinite(Number(snapThreshold)) ? Number(snapThreshold) : 16;
  const unstick = Number.isFinite(Number(unstickThreshold)) ? Number(unstickThreshold) : 24;
  const next = {
    x: Number(proposed && proposed.x),
    y: Number(proposed && proposed.y),
    width: Math.max(1, Number(proposed && proposed.width) || 1),
    height: Math.max(1, Number(proposed && proposed.height) || 1),
  };
  if (!Number.isFinite(next.x)) next.x = 0;
  if (!Number.isFinite(next.y)) next.y = 0;
  if (origin) {
    const dx = Math.abs(next.x - Number(origin.x));
    const dy = Math.abs(next.y - Number(origin.y));
    if (dx <= unstick && dy <= unstick) {
      return { ...next, unstuck: false };
    }
  }
  const snapped = snapRectToWorkArea(next, workArea, snap);
  return { ...snapped, unstuck: true };
}

function snapRectToWorkArea(rect, workArea, threshold) {
  const snap = Number.isFinite(Number(threshold)) ? Number(threshold) : 16;
  const area = workArea || { x: 0, y: 0, width: 1920, height: 1080 };
  const width = Math.max(1, Number(rect && rect.width) || 1);
  const height = Math.max(1, Number(rect && rect.height) || 1);
  let x = Number(rect && rect.x);
  let y = Number(rect && rect.y);
  if (!Number.isFinite(x)) x = area.x;
  if (!Number.isFinite(y)) y = area.y;
  const left = Number(area.x) || 0;
  const top = Number(area.y) || 0;
  const right = left + (Number(area.width) || 0);
  const bottom = top + (Number(area.height) || 0);
  if (Math.abs(x - left) <= snap) x = left;
  else if (Math.abs((x + width) - right) <= snap) x = right - width;
  if (Math.abs(y - top) <= snap) y = top;
  else if (Math.abs((y + height) - bottom) <= snap) y = bottom - height;
  return { x, y, width, height };
}


function menuFitPlan(current, menuBox, submenu, workArea) {
  const cur = {
    x: Number(current && current.x) || 0,
    y: Number(current && current.y) || 0,
    width: Math.max(1, Number(current && current.width) || 1),
    height: Math.max(1, Number(current && current.height) || 1),
  };
  const box = {
    left: Number(menuBox && menuBox.left) || 0,
    top: Number(menuBox && menuBox.top) || 0,
    width: Math.max(1, Number(menuBox && menuBox.width) || 180),
    height: Math.max(1, Number(menuBox && menuBox.height) || 40),
  };
  const subW = Math.max(160, Number(submenu && submenu.width) || 280);
  const subH = Math.max(80, Number(submenu && submenu.height) || 320);
  const pad = 8;
  const area = workArea || { x: 0, y: 0, width: 1920, height: 1080 };
  const areaLeft = Number(area.x) || 0;
  const areaTop = Number(area.y) || 0;
  const areaRight = areaLeft + (Number(area.width) || 0);
  const areaBottom = areaTop + (Number(area.height) || 0);

  const needRight = box.left + box.width + subW + pad;
  const needBottom = Math.max(box.top + box.height, box.top + subH) + pad;
  let extraRight = Math.max(0, needRight - cur.width);
  let extraBottom = Math.max(0, needBottom - cur.height);

  const roomRight = Math.max(0, areaRight - (cur.x + cur.width));
  const roomLeft = Math.max(0, cur.x - areaLeft);
  let extraLeft = 0;
  if (extraRight > roomRight) {
    extraLeft = Math.min(roomLeft, extraRight - roomRight);
    extraRight = roomRight;
  }
  const spaceRightAfter = cur.width + extraRight - (box.left + box.width);
  if (subW + pad > spaceRightAfter) {
    extraLeft = Math.max(extraLeft, Math.min(roomLeft, Math.max(0, subW + pad - box.left)));
  }

  const roomBottom = Math.max(0, areaBottom - (cur.y + cur.height));
  const roomTop = Math.max(0, cur.y - areaTop);
  let extraTop = 0;
  if (extraBottom > roomBottom) {
    extraTop = Math.min(roomTop, extraBottom - roomBottom);
    extraBottom = roomBottom;
  }

  const next = {
    x: cur.x - extraLeft,
    y: cur.y - extraTop,
    width: cur.width + extraLeft + extraRight,
    height: cur.height + extraTop + extraBottom,
  };
  const clamped = clampRectToWorkArea(next, area);
  return {
    bounds: clamped,
    padLeft: Math.max(0, cur.x - clamped.x),
    padTop: Math.max(0, cur.y - clamped.y),
    grewW: clamped.width > cur.width + 1,
    grewH: clamped.height > cur.height + 1,
    remembered: { x: cur.x, y: cur.y, width: cur.width, height: cur.height },
  };
}

module.exports = {
  clampRectToWorkArea,
  placeBesideParent,
  normalizeOverlayRects,
  isOverlaySelfCapture,
  normalizeDrawerSide,
  drawerMinSize,
  drawerNeededSize,
  drawerOpenBounds,
  drawerViewBounds,
  drawerRestorePlan,
  snapRectToWorkArea,
  snapDuringDrag,
  menuFitPlan,
};
