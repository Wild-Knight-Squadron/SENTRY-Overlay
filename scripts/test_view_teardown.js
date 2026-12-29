// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const { teardownBrowserView, sweepBrowserViews } = require("../src/main/view-teardown");

function mockView() {
  const calls = [];
  return {
    calls,
    webContents: {
      destroyed: false,
      isDestroyed() { return this.destroyed; },
      close() { calls.push("close"); },
      destroy() { this.destroyed = true; calls.push("destroy"); },
    },
  };
}

function mockHost(views) {
  return {
    gone: false,
    views: views.slice(),
    isDestroyed() { return this.gone; },
    removeBrowserView(view) {
      this.views = this.views.filter((v) => v !== view);
      if (view && view.calls) view.calls.push("remove");
    },
    getBrowserViews() { return this.views.slice(); },
  };
}

const a = mockView();
const b = mockView();
const host = mockHost([a, b]);
assert.ok(teardownBrowserView(a, host));
assert.deepStrictEqual(a.calls, ["remove", "close", "destroy"]);
assert.strictEqual(host.views.length, 1);

const swept = sweepBrowserViews(host, null);
assert.strictEqual(swept, 1);
assert.deepStrictEqual(b.calls, ["remove", "close", "destroy"]);
assert.strictEqual(host.views.length, 0);

assert.strictEqual(teardownBrowserView(null, host), false);
assert.strictEqual(sweepBrowserViews({ isDestroyed: () => true, getBrowserViews: () => [a] }, null), 0);

const main = require("fs").readFileSync(require("path").join(__dirname, "../src/main/main.js"), "utf8");
assert.ok(main.includes("teardownBrowserView") && main.includes("sweepBrowserViews"), "drawers use teardown helpers");
assert.ok(/function destroyHudDrawerView[\s\S]{0,400}teardownBrowserView\(hudDrawerView/.test(main), "close destroys the drawer view");

console.log("view teardown OK");
console.log("# done test_view_teardown.js");
