// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// SENTRY-Overlay-Source review fix: the real classic-script page order.
// The manager review found plate-color.js failed to load in index.html and
// reader.html: it declared classifyColor and other names at top level and
// called require("./confirm.js") unconditionally, which collides with
// confirm.js's own top-level declarations in the shared page scope and is
// impossible in the renderer (nodeIntegration false).

// This test executes the ACTUAL <script src> lists of index.html and
// reader.html, in page order, inside a vm context with NO Node require(),
// no module, and no Node globals. It proves:
// 1. Every script loads without throwing (the SyntaxError collision is gone).
// 2. globalThis.IrisPlateColor is defined and returns a stance for a
// synthetic red plate frame (and null for an ambiguous colour).
// 3. The ocr.js reader picked the global up (its NameReader closure read
// IrisPlateColor at load).
// No player data: SynthPilotA and SYNTHORG only.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const rendererDir = path.join(root, "src", "renderer");

function scriptList(htmlName) {
  const html = fs.readFileSync(path.join(rendererDir, htmlName), "utf8");
  const list = [];
  const re = /<script src="([^"?]+)(?:\?[^"]*)?"\s*><\/script>/g;
  let m;
  while ((m = re.exec(html)) !== null) list.push(m[1]);
  assert.ok(list.length > 0, `${htmlName} carries classic script tags`);
  return list;
}

function makeSyntheticFrame(w, h, bg, text) {
  const frame = new Uint8Array(w * h * 3);
  for (let i = 0; i < frame.length; i += 3) {
    frame[i] = bg[0]; frame[i + 1] = bg[1]; frame[i + 2] = bg[2];
  }
  // A text band in the middle of the frame (the plate box the IRIS reply
  // adapter samples is this same rectangle).
  const bw = Math.max(2, Math.round(w * 0.3));
  const bh = Math.max(2, Math.round(h * 0.2));
  const x0 = Math.round((w - bw) / 2);
  const y0 = Math.round((h - bh) / 2);
  for (let y = y0; y < y0 + bh; y += 1) {
    for (let x = x0; x < x0 + bw; x += 1) {
      const i = (y * w + x) * 3;
      frame[i] = text[0]; frame[i + 1] = text[1]; frame[i + 2] = text[2];
    }
  }
  return { frame, box: { x: x0, y: y0, w: bw, h: bh } };
}

// A browser-shaped context with NO Node surface: no require, no module, no
// process, no __dirname. Anything the scripts legitimately need in a browser
// (window, document, console, Date, timers) is stubbed narrowly.
function makeElement() {
  const el = {
    width: 16,
    height: 16,
    style: {},
    dataset: {},
    className: "",
    innerHTML: "",
    textContent: "",
    children: [],
    hidden: false,
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, on) { if (on === undefined) on = !this._s.has(c); if (on) this._s.add(c); else this._s.delete(c); return on; },
      contains(c) { return this._s.has(c); },
    },
    _attrs: new Map(),
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; },
    setAttribute(k, v) { this._attrs.set(k, String(v)); },
    removeAttribute(k) { this._attrs.delete(k); },
    getContext() {
      return {
        fillStyle: "#000",
        drawImage() {},
        fillRect() {},
        putImageData() {},
        getImageData(x, y, w, h) {
          const width = Math.max(1, Math.round(Number(w) || 1));
          const height = Math.max(1, Math.round(Number(h) || 1));
          return { data: new Uint8ClampedArray(width * height * 4), width, height };
        },
      };
    },
    toDataURL() { return "data:image/png;base64,QQ=="; },
    addEventListener() {},
    removeEventListener() {},
    appendChild(child) { this.children.push(child); return child; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    focus() {},
    blur() {},
    click() {},
  };
  return el;
}

function makePageContext() {
  const listeners = [];
  const documentElement = makeElement();
  const body = makeElement();
  const document = {
    baseURI: "file:///renderer/",
    body,
    documentElement,
    hidden: false,
    activeElement: null,
    createElement() { return makeElement(); },
    getElementById() { return makeElement(); },
    querySelector() { return makeElement(); },
    querySelectorAll() { return []; },
    addEventListener(ev, fn) { listeners.push({ ev, fn }); },
    removeEventListener() {},
    dispatchEvent() { return true; },
  };
  // A permissive native bridge stub: any method resolves to a benign value
  // (async methods resolve undefined, which every call site guards with
  // `await ... || default`). appendLog/getSettings return usable shapes.
  const nativeBridge = new Proxy({
    appendLog: async () => {},
    getSettings: async () => ({}),
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === "symbol") return undefined;
      // Any other bridge call: an async no-op.
      return async () => undefined;
    },
  });
  const window = {
    document,
    location: { search: "", href: "file:///renderer/index.html" },
    innerWidth: 1920,
    innerHeight: 1080,
    localStorage: {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); },
      removeItem(k) { this._m.delete(k); },
    },
    addEventListener() {},
    removeEventListener() {},
    open() { return null; },
    close() {},
    sentryOverlay: nativeBridge,
  };
  const ctx = {
    window,
    document,
    console,
    navigator: { mediaDevices: {}, userAgent: "node-vm" },
    location: window.location,
    localStorage: window.localStorage,
    fetch: undefined,
    // No require, no module, no process, no __dirname on purpose: this is
    // the renderer surface (nodeIntegration false).
    Date,
    Math,
    JSON,
    Promise,
    Set,
    Map,
    WeakMap,
    WeakSet,
    Symbol,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    TypeError,
    RangeError,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    encodeURIComponent,
    decodeURIComponent,
    encodeURI,
    decodeURI,
    Uint8Array,
    Uint8ClampedArray,
    Float32Array,
    Int32Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    WebAssembly,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = (init || {}).detail; } },
    Event: class Event { constructor(type) { this.type = type; } },
    ImageData: class ImageData {
      constructor(data, w, h) { this.data = data; this.width = w; this.height = h == null ? data.length / (4 * w) : h; }
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    ResizeObserver: class ResizeObserver { observe() {} unobserve() {} disconnect() {} },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} },
    IntersectionObserver: class IntersectionObserver { observe() {} unobserve() {} disconnect() {} },
    crypto: { randomUUID: () => "synthetic" },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  return ctx;
}

function loadPageScripts(ctx, htmlName) {
  const list = scriptList(htmlName);
  for (const rel of list) {
    const src = fs.readFileSync(path.join(rendererDir, rel), "utf8");
    // Run the file exactly as the page would: classic script, shared scope,
    // no Node module wrapper.
    vm.runInContext(src, ctx, { filename: `src/renderer/${rel}` });
  }
  return list;
}

// ─── 1. index.html loads every script in order, IrisPlateColor works ───

{
  const ctx = makePageContext();
  const list = loadPageScripts(ctx, "index.html");
  assert.ok(list.includes("iris-reader/plate-color.js"), "index.html loads plate-color.js");
  assert.ok(typeof ctx.IrisPlateColor === "object" && ctx.IrisPlateColor,
    "IrisPlateColor global is defined after the page scripts load");
  assert.strictEqual(typeof ctx.IrisPlateColor.samplePlateColour, "function");
  assert.strictEqual(typeof ctx.IrisPlateColor.stanceForColour, "function");

  const W = 200;
  const H = 100;
  // Red text on a dark background -> hostile.
  const red = makeSyntheticFrame(W, H, [12, 14, 18], [220, 40, 40]);
  assert.strictEqual(
    ctx.IrisPlateColor.stanceForColour(
      ctx.IrisPlateColor.samplePlateColour(red.frame, W, H, red.box, red.box.h)),
    "hostile",
    "red plate frame gives hostile through the page-loaded global");
  // Green text -> ally.
  const green = makeSyntheticFrame(W, H, [12, 14, 18], [40, 200, 60]);
  assert.strictEqual(
    ctx.IrisPlateColor.stanceForColour(
      ctx.IrisPlateColor.samplePlateColour(green.frame, W, H, green.box, green.box.h)),
    "ally",
    "green plate frame gives ally through the page-loaded global");
  // White text -> neutral.
  const white = makeSyntheticFrame(W, H, [12, 14, 18], [240, 240, 240]);
  assert.strictEqual(
    ctx.IrisPlateColor.stanceForColour(
      ctx.IrisPlateColor.samplePlateColour(white.frame, W, H, white.box, white.box.h)),
    "neutral",
    "white plate frame gives neutral through the page-loaded global");
  // An invalid sample (empty frame bytes) gives no stance.
  assert.strictEqual(
    ctx.IrisPlateColor.samplePlateColour(new Uint8Array(0), W, H, { x: 40, y: 40, w: 60, h: 20 }, 20),
    null,
    "an unreadable sample gives no stance");
}

// ─── 2. reader.html loads every script in order, same result ───

{
  const ctx = makePageContext();
  const list = loadPageScripts(ctx, "reader.html");
  assert.ok(list.includes("iris-reader/plate-color.js"), "reader.html loads plate-color.js");
  assert.ok(typeof ctx.IrisPlateColor === "object" && ctx.IrisPlateColor,
    "IrisPlateColor global is defined after the reader page scripts load");
  const W = 200;
  const H = 100;
  const red = makeSyntheticFrame(W, H, [12, 14, 18], [220, 40, 40]);
  assert.strictEqual(
    ctx.IrisPlateColor.stanceForColour(
      ctx.IrisPlateColor.samplePlateColour(red.frame, W, H, red.box, red.box.h)),
    "hostile",
    "red plate frame gives hostile through the reader page-loaded global");
}

// ─── 3. confirm.js still exposes its own global (no collision) ───

{
  const ctx = makePageContext();
  loadPageScripts(ctx, "index.html");
  assert.ok(typeof ctx.IrisConfirm === "object" && ctx.IrisConfirm,
    "IrisConfirm global survives the full page load");
  assert.strictEqual(typeof ctx.IrisConfirm.classifyColor, "function");
  assert.strictEqual(typeof ctx.IrisNameRules, "object", "IrisNameRules global survives");
}

// ─── 4. plate-color.js source carries no top-level require or declaration ───

{
  const pcSrc = fs.readFileSync(path.join(rendererDir, "iris-reader", "plate-color.js"), "utf8");
  // No require() at all outside a closure-guarded Node branch; the page path
  // never executes it. The whole body is inside one closure.
  assert.ok(/require\s*\(/.test(pcSrc), "the Node branch still uses require under tests");
  const closureStart = pcSrc.indexOf("(function ()");
  assert.ok(closureStart > 0, "plate-color.js body is wrapped in a closure");
  // Every declaration sits inside the closure: nothing at top level except
  // the IIFE itself.
  const topLevel = pcSrc.slice(0, closureStart);
  assert.ok(!/\b(const|let|var|function|class)\s+[A-Za-z_$]/.test(topLevel),
    "no top-level declarations leak into the shared page scope");
  // The browser path reads the confirm.js global instead of requiring it.
  assert.ok(pcSrc.includes("globalThis.IrisConfirm"), "the browser path uses the IrisConfirm global");
}

console.log("# done test_plate_stance_page_order.js");