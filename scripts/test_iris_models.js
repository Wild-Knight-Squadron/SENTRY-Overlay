#!/usr/bin/env node

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
/**
 * Verify IRIS model files against expected hashes in MODELS.md.
 * Each row in MODELS.md (after the header) has:
 * File | Size | SHA-256 | Origin | Commit | License | Status
 * Extracts file name and hash, compares with actual files.
 *
 * Usage: node scripts/test_iris_models.js
 * Returns 0 on pass, 1 on fail.
 */

const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const modelsDir = path.join(__dirname, '..', 'native', 'iris-wasm', 'models');

// Read MODELS.md
const mdPath = path.join(modelsDir, 'MODELS.md');
const md = fs.readFileSync(mdPath, 'utf8');

// Parse expected hashes from the markdown table
// Table rows start with "| file | size | hash ..."
const expected = [];
const lines = md.split('\n');
for (const line of lines) {
  if (!line.startsWith('| ') || line.includes('File') || line.includes('---')) continue;
  const cols = line.split('|').map(c => c.trim()).filter(c => c.length > 0);
  if (cols.length < 3) continue;
  const filename = cols[0];
  // SHA-256 is usually 64 hex chars (may have backticks or extra)
  const hash = cols[2].replace(/`/g, '').trim();
  if (/^[a-f0-9]{64}$/i.test(hash)) {
    expected.push({ filename, hash });
  }
}

if (expected.length === 0) {
  console.error('ERROR: No model entries found in MODELS.md');
  process.exit(1);
}

let failures = 0;
let passes = 0;

for (const entry of expected) {
  const filePath = path.join(modelsDir, entry.filename);
  if (!fs.existsSync(filePath)) {
    console.error(`FAIL: ${entry.filename} - file missing`);
    failures++;
    continue;
  }
  const data = fs.readFileSync(filePath);
  const actualHash = crypto.createHash('sha256').update(data).digest('hex');
  if (actualHash === entry.hash) {
    console.log(`PASS: ${entry.filename}`);
    passes++;
  } else {
    console.error(`FAIL: ${entry.filename} - hash mismatch (expected ${entry.hash}, got ${actualHash})`);
    failures++;
  }
}

console.log(`\nResults: ${passes} passed, ${failures} failed, ${passes + failures} total`);
console.log(`# done test_iris_models.js`);
process.exit(failures > 0 ? 1 : 0);
