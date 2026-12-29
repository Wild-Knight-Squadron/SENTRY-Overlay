// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  capUnknownSample,
  alignUploadWindow,
  readLastBytesAligned,
} = require("../src/main/gamelog");
const { redactSecrets } = require("../src/main/verbose-tail");

const JWT = ["eyJhbGciOiJub25lIn0", "eyJzdWIiOiJzeW50aCJ9", "synthsigfixtureonly"].join(".");

{
  const prefix = `${"x".repeat(489)} `;
  const line = `${prefix}${JWT} trailing`;
  assert.ok(line.length > 500, "fixture must straddle the 500-char sample cap");
  const truncatedFirst = redactSecrets(line.slice(0, 500));
  const redactFirst = capUnknownSample(line, 500);
  assert.ok(truncatedFirst.includes("eyJ"), "truncate-then-redact leaks a JWT prefix");
  assert.ok(!redactFirst.includes("eyJ"), redactFirst);
  assert.ok(!redactFirst.includes("synthsigfixtureonly"), redactFirst);
  assert.strictEqual(redactFirst.length, 500);
  assert.ok(redactFirst.startsWith(prefix), "redact-then-truncate keeps the non-secret prefix");
}

{
  const first = "KEEP_BEFORE\n";
  const secretLine = `Bearer ${JWT}\n`;
  const last = "SAFE_AFTER\n";
  const text = first + secretLine + last;
  const startInside = Buffer.byteLength(first) + "Bear".length;
  const maxBytes = Buffer.byteLength(text) - startInside;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamelog-window-"));
  const filePath = path.join(dir, "Game.log");
  try {
    fs.writeFileSync(filePath, text);
    const rawWindow = Buffer.from(text, "utf8").subarray(startInside);
    assert.ok(rawWindow.toString("utf8").includes("eyJ"), "unaligned window contains the JWT");
    const alignedBuf = alignUploadWindow(rawWindow, startInside);
    const alignedText = alignedBuf.toString("utf8");
    assert.ok(!alignedText.includes("eyJ"), alignedText);
    assert.ok(!alignedText.includes("KEEP_BEFORE"), alignedText);
    assert.ok(alignedText.includes("SAFE_AFTER"), alignedText);

    const fromFile = readLastBytesAligned(filePath, maxBytes);
    assert.strictEqual(fromFile.startAt, startInside);
    assert.ok(!fromFile.text.includes("eyJ"), fromFile.text);
    assert.ok(fromFile.text.includes("SAFE_AFTER"), fromFile.text);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

{
  const secret = Buffer.from(`Bearer ${JWT}`);
  assert.ok(!secret.includes(0x0a), "fixture has no newline");
  const aligned = alignUploadWindow(secret, 4);
  assert.strictEqual(aligned.length, 0, "partial first line with no newline is dropped");
  assert.ok(!aligned.toString("utf8").includes("eyJ"));
  const whole = alignUploadWindow(secret, 0);
  assert.ok(whole.toString("utf8").includes("Bearer "), "a whole-file window keeps the line");
}

console.log("unknowns redact-then-truncate and upload window line-align ok");
console.log("# done test_gamelog_redact_window.js");
