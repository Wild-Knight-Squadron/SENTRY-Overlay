#!/usr/bin/env node

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// test_license_metadata.js — validates GPL-3.0-only relicensing of SENTRY Overlay
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const eb = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
const lic = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');

const DENYLIST = (process.env.DENYLIST_FILE && fs.existsSync(process.env.DENYLIST_FILE))
  ? fs.readFileSync(process.env.DENYLIST_FILE, 'utf8').split(/\s+/).filter(Boolean)
  : ['joecasanova', 'casanova'];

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

// No deny-list names in package.json or electron-builder.yml
for (const token of DENYLIST) {
  assert(!pkg.name.toLowerCase().includes(token.toLowerCase()) &&
         (pkg.author || '').toLowerCase().includes(token.toLowerCase()) === false &&
         (pkg.license || '').toLowerCase().includes(token.toLowerCase()) === false,
    `package.json does not contain deny-list token "${token}"`);
}
assert(!eb.toLowerCase().includes('joecasanova'), 'electron-builder.yml contains no "joecasanova"');
assert(/casanova/i.test(eb) === false, 'electron-builder.yml contains no "casanova"');

// Denylist file tokens — report count only, never print
if (DENYLIST.length > 2) {
  console.log(`DENYLIST_FILE has ${DENYLIST.length} tokens (joecasanova, casanova excluded)`);
}

console.log(failed === 0 ? '\nAll license metadata checks passed.' : `\n${failed} check(s) failed.`);
console.log('# done test_license_metadata.js');
process.exit(failed > 0 ? 1 : 0);
