#!/usr/bin/env node

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// test_license_metadata.js — validates GPL-3.0-only relicensing of SENTRY Overlay

// Owner-identifier checks load their denylist values only from the uncommitted
// file named by DENYLIST_FILE (kept outside every repo). No denylist value is
// written in this file, and values are never printed: failures name the file
// and the entry number only.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const pkgRaw = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
const eb = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
const lic = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');

let failed = 0;
function assert(cond, msg) {
  if (!cond) { console.error('FAIL:', msg); failed++; } else { console.log('PASS:', msg); }
}

// SPDX license string in package.json
assert(pkg.license === 'GPL-3.0-only', `package.json license is GPL-3.0-only (got "${pkg.license}")`);

// Author field
assert(pkg.author === 'Wild Knight Squadron', `package.json author is "Wild Knight Squadron" (got "${pkg.author}")`);

// Copyright in electron-builder.yml
assert(eb.includes('Copyright (C) 2025-2026 Wild Knight Squadron and contributors'),
  'electron-builder.yml has correct copyright line');
assert(eb.includes('GPL-3.0'), 'electron-builder.yml GPL reference present');

// RPM license field
assert(/^\s*- --license=GPL-3\.0-only\s*$/m.test(eb) && !/^\s*license:/m.test(eb), 'electron-builder.yml rpm passes --license=GPL-3.0-only to fpm (no unsupported rpm.license key)');

// LICENSE file starts with FSF GPL v3 header
assert(lic.trimStart().startsWith('GNU GENERAL PUBLIC LICENSE'),
  'LICENSE starts with "GNU GENERAL PUBLIC LICENSE"');
assert(lic.includes('Version 3'), 'LICENSE contains "Version 3"');

// Owner-identifier denylist: only from DENYLIST_FILE. REQUIRE_DENYLIST=1
// (carried over from the superseded PR ) turns a missing/empty denylist
// file into a hard failure instead of a SKIP, so a release check can never
// silently pass without the private denylist present.
const denyPath = process.env.DENYLIST_FILE;
const requireDenylist = process.env.REQUIRE_DENYLIST === '1';
if (denyPath && fs.existsSync(denyPath)) {
  const tokens = fs.readFileSync(denyPath, 'utf8').split(/\s+/).filter(Boolean);
  if (requireDenylist && tokens.length === 0) {
    failed++;
    console.error('FAIL: REQUIRE_DENYLIST=1 but DENYLIST_FILE has no active tokens');
  }
  const targets = { 'package.json': pkgRaw, 'electron-builder.yml': eb };
  tokens.forEach((token, i) => {
    for (const [name, text] of Object.entries(targets)) {
      assert(!text.toLowerCase().includes(token.toLowerCase()),
        `${name} contains no denylist entry #${i + 1}`);
    }
  });
  console.log(`Checked ${tokens.length} denylist entries from DENYLIST_FILE against package.json and electron-builder.yml`);
} else if (requireDenylist) {
  failed++;
  console.error('FAIL: REQUIRE_DENYLIST=1 but DENYLIST_FILE is not set or the file does not exist');
} else {
  console.log('SKIP: DENYLIST_FILE not set or not found; owner-identifier checks not run');
}

console.log(failed === 0 ? '\nAll license metadata checks passed.' : `\n${failed} check(s) failed.`);
console.log('# done test_license_metadata.js');
process.exit(failed > 0 ? 1 : 0);
