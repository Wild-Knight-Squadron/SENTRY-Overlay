// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const winDrag = require("../src/main/win-drag");

assert.strictEqual(winDrag.isWin("linux"), false);
assert.strictEqual(winDrag.isWin("win32"), true);

assert.deepStrictEqual(
  winDrag.cursorDragPosition({ x: 100, y: 40 }, { x: 10, y: 10 }, { x: 25, y: 18 }),
  { x: 115, y: 48 },
);
assert.strictEqual(winDrag.cursorDragPosition(null, { x: 0, y: 0 }, { x: 1, y: 1 }), null);

{
  const positions = [];
  const win = {
    isDestroyed: () => false,
    getPosition: () => [200, 80],
    setPosition: (x, y) => positions.push({ x, y }),
  };
  let mouse = { x: 10, y: 20 };
  let tick = null;
  const ok = winDrag.startMove(win, {
    getCursorScreenPoint: () => mouse,
    setIntervalFn: (fn) => {
      tick = fn;
      return 1;
    },
    clearIntervalFn: () => {},
    intervalMs: 16,
  });
  assert.strictEqual(ok, true, "linux/cursor drag starts without user32");
  mouse = { x: 40, y: 50 };
  tick();
  assert.deepStrictEqual(positions[0], { x: 230, y: 110 });
  assert.strictEqual(winDrag.endMove(), true);
}

{
  assert.strictEqual(winDrag.startMove(null), false);
  assert.strictEqual(winDrag.endMove(), false);
}

console.log("win-drag tests passed");
console.log("# done test_win_drag.js");
