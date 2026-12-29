// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// SPDX-License-Identifier: GPL-3.0-only
// GPL-19: tests for the wasm worker/wrapper. The wasm artifact is a build
// product (npm run build:iris-wasm) and is git-ignored; when it is absent the
// runtime tests skip with a clear message.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const WASM_PATH = path.join(__dirname, '..', 'src', 'renderer', 'iris-reader', 'iris.wasm');
const GITIGNORE = path.join(__dirname, '..', '.gitignore');

function checkGitIgnored() {
    const text = fs.readFileSync(GITIGNORE, 'utf8');
    assert.ok(
        /(^|\n)src\/renderer\/iris-reader\/iris\.wasm(\n|$)/.test(text) ||
            /(^|\n)iris\.wasm(\n|$)/.test(text),
        '.gitignore must ignore iris.wasm; got:\n' + text
    );
    console.log('test: .gitignore ignores iris.wasm: ok');
}

function seededFrame(width, height) {
    // A deterministic pseudo-random RGB24 frame as raw bytes (no encoding).
    let seed = 0x9e3779b9 >>> 0;
    const bytes = Buffer.alloc(width * height * 3);
    for (let i = 0; i < bytes.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        bytes[i] = seed & 0xff;
    }
    return bytes;
}

async function main() {
    checkGitIgnored();
    if (!fs.existsSync(WASM_PATH)) {
        console.log(
            'SKIP: runtime wasm tests skipped; iris.wasm not built. Run: npm run build:iris-wasm'
        );
        console.log('iris wasm static checks passed (runtime skipped: wasm not built)');
        console.log('# done test_iris_wasm.js');
        return;
    }
    const { IrisWorker } = require(path.join(__dirname, '..', 'src', 'renderer', 'iris-reader', 'iris-worker'));
    const wasmBytes = fs.readFileSync(WASM_PATH);

    // 1. init + seeded frame round trip + dispose. Geometry must fit the
    // finder work size: finder geometry factor = work_scale(0.5)*1440 /
    // window_height; a 64x48 frame with window 48 is rejected as too small
    // (tests/finder.rs documents this as correct IRIS behavior), so use
    // 1920x1080/1080 where the finder accepts the geometry.
    const worker = new IrisWorker();
    await worker.init(wasmBytes);
    const width = 1920;
    const height = 1080;
    const frame = seededFrame(width, height);
    const reply = worker.detectAndRead(frame, width, height, height);
    assert.ok(reply, 'no reply from detect_and_read');
    assert.strictEqual(reply.type, 'result', 'round trip must produce a result: ' + JSON.stringify(reply).slice(0, 300));
    assert.ok(Array.isArray(reply.items), 'result items must be an array');
    worker.dispose();
    assert.strictEqual(worker.started, false, 'dispose must clear started');
    console.log('test: init + seeded frame round trip + dispose: ok');

    // 2. full 1920x1080 seeded frame sent twice on ONE worker: both calls
    // must produce a result with identical items. This is the regression
    // test for wasm-memory corruption from writing at a fixed address.
    const worker1080 = new IrisWorker();
    await worker1080.init(wasmBytes);
    const bigFrame = seededFrame(1920, 1080);
    const replyA = worker1080.detectAndRead(bigFrame, 1920, 1080, 1080);
    assert.strictEqual(replyA.type, 'result', '1920x1080 first call must produce a result: ' + JSON.stringify(replyA).slice(0, 300));
    const replyB = worker1080.detectAndRead(bigFrame, 1920, 1080, 1080);
    assert.strictEqual(replyB.type, 'result', '1920x1080 second call must produce a result: ' + JSON.stringify(replyB).slice(0, 300));
    assert.deepStrictEqual(
        replyB.items,
        replyA.items,
        'same frame twice on one worker must give identical items'
    );
    worker1080.dispose();
    console.log('test: full 1920x1080 frame twice on one worker: ok');

    // 3. unknown request type is ignored and reported, not fatal
    const worker2 = new IrisWorker();
    await worker2.init(wasmBytes);
    const reply2 = worker2.sendUnknown('nope');
    assert.strictEqual(reply2.type, 'error', 'unknown type must reply error');
    assert.ok(
        reply2.message.includes('unknown request type'),
        'message must say unknown: ' + reply2.message
    );
    worker2.dispose();
    console.log('test: unknown request type reported: ok');
    console.log('all iris wasm tests passed (3 runtime, gitignore check)');
    console.log('# done test_iris_wasm.js');
}

main().catch((err) => {
    console.error('iris wasm tests FAILED:', err);
    process.exitCode = 1;
});
