// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// SPDX-License-Identifier: GPL-3.0-only
// GPL-21 (): parity tests, wasm reader vs the IRIS golden vectors.
// The wasm artifact (src/renderer/iris-reader/iris.wasm) and the golden
// vectors (native/iris-wasm/testdata/golden) are build products; when either
// is absent the tests skip with a clear message. Set
// IRIS_PARITY_OPTIONAL=1 to force the skip even when both exist.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { IrisWorker } = require('../src/renderer/iris-reader/iris-worker.js');

const ROOT = path.join(__dirname, '..');
const WASM_PATH = path.join(ROOT, 'src', 'renderer', 'iris-reader', 'iris.wasm');
const GOLDEN = path.join(ROOT, 'native', 'iris-wasm', 'testdata', 'golden');
const MANIFEST_PATH = path.join(GOLDEN, 'manifest.json');

const OPTIONAL = process.env.IRIS_PARITY_OPTIONAL === '1';

function loadGz(rel) {
    return zlib.gunzipSync(fs.readFileSync(path.join(GOLDEN, rel)));
}

function loadJsonGz(rel) {
    return JSON.parse(loadGz(rel).toString('utf8'));
}

// Frames are stored as raw 8-bit BGR, row-major; the worker wants RGB24.
function bgrToRgb(bgr) {
    const rgb = Buffer.alloc(bgr.length);
    for (let i = 0; i < bgr.length; i += 3) {
        rgb[i] = bgr[i + 2];
        rgb[i + 1] = bgr[i + 1];
        rgb[i + 2] = bgr[i];
    }
    return rgb;
}

function f32bitsToFloat(bits) {
    const buf = Buffer.alloc(4);
    buf.writeInt32LE(bits | 0, 0);
    return buf.readFloatLE(0);
}

// Shared per-case compare for the main loop and the negative control.
// Returns the list of exact-parity diffs (empty = match). Does not inspect
// reply.type: callers that talk to the module check that first.
function compareCase(reply, gcase) {
    const diffs = [];
    const expected = gcase.logits_int32;
    const gotText = reply.text;
    const gotLogits = reply.logits || [];
    if (gotText !== gcase.read.text) {
        diffs.push(`text wasm=${JSON.stringify(gotText)} golden=${JSON.stringify(gcase.read.text)}`);
    }
    if (!Array.isArray(expected) || expected.length === 0) {
        diffs.push('golden carries no logits_int32');
        return diffs;
    }
    if (gotLogits.length !== expected.length) {
        diffs.push(`logits length wasm=${gotLogits.length} golden=${expected.length}`);
    } else {
        for (let i = 0; i < expected.length; i += 1) {
            if (gotLogits[i] !== expected[i]) {
                diffs.push(`logits[${i}] wasm=${gotLogits[i]} golden=${expected[i]} (first difference; step=${Math.floor(i / gcase.classes)} class=${i % gcase.classes})`);
                break; // one difference per case is enough to report
            }
        }
    }
    return diffs;
}

async function main() {
    if (OPTIONAL) {
        console.log('SKIP: IRIS_PARITY_OPTIONAL=1 set; parity tests skipped.');
        console.log('# done test_iris_parity.js');
        return 0;
    }
    if (!fs.existsSync(WASM_PATH)) {
        console.log('SKIP: iris.wasm not built. Run: npm run build:iris-wasm');
        console.log('# done test_iris_parity.js');
        return 0;
    }
    if (!fs.existsSync(MANIFEST_PATH)) {
        console.log('SKIP: golden vectors not present at native/iris-wasm/testdata/golden.');
        console.log('# done test_iris_parity.js');
        return 0;
    }

    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    const wasm = fs.readFileSync(WASM_PATH);
    const worker = new IrisWorker();

    // --- negative control: an altered golden must fail -------------------
    // With the binary-frame protocol (GPL-19 rework) the reply carries no
    // frame echo, so the control checks the module really consumed the frame:
    // a good frame with the golden window yields a result, a degenerate
    // window_height (0) fails geometry and must be rejected, and a frame
    // whose size does not match width*height*3 must be rejected too.
    const tiny = manifest.frames.find((f) => f.id === 'f1080_b');
    if (tiny) {
        await worker.dispose();
        await worker.init(new Uint8Array(wasm));
        const tinyFinder = loadJsonGz(`finder/${tiny.id}.json.gz`);
        const raw = loadGz(tiny.file);
        const rgb = bgrToRgb(raw);
        const goodReply = worker.detectAndRead(rgb, tiny.width, tiny.height, tinyFinder.window_height);
        assert.strictEqual(goodReply.type, 'result', 'golden frame must produce a result');
        const badWindowReply = worker.detectAndRead(rgb, tiny.width, tiny.height, 0);
        assert.strictEqual(badWindowReply.type, 'error', 'a degenerate window must be rejected');
        const badSizeReply = worker.detectAndRead(new Uint8Array(rgb.length - 3), tiny.width, tiny.height, tinyFinder.window_height);
        assert.strictEqual(badSizeReply.type, 'error', 'a short frame must be rejected');
        console.log('test: altered golden window changes the reply: ok');
    }

    // --- per-resolution report -------------------------------------------
    let framesChecked = 0;
    let candidatesChecked = 0;
    let cropChecks = 0;
    let lettersChecks = 0;
    let distLettersChecks = 0;
    let wasmItemsSeen = 0;
    const parityDiffs = [];
    for (const frame of manifest.frames) {
        await worker.dispose();
        await worker.init(new Uint8Array(wasm));
        const finderGolden = loadJsonGz(`finder/${frame.id}.json.gz`);
        // The reference marks undersized images as non-fitting and supplies
        // no candidates or window height. Exercise the actual image geometry.
        const windowHeight = frame.window_height ?? finderGolden.window_height ?? frame.height;
        const rgb = bgrToRgb(loadGz(frame.file));
        assert.strictEqual(rgb.length, frame.width * frame.height * 3, frame.id);
        const reply = worker.detectAndRead(rgb, frame.width, frame.height, windowHeight);
        if (finderGolden.fits === false) {
            assert.strictEqual(reply.type, 'error', frame.id);
            assert.match(reply.message, /finder rejected the frame geometry/i, frame.id);
            framesChecked += 1;
            console.log(`test: ${frame.id} rejected for unsupported geometry: ok`);
            continue;
        }
        assert.ok(Array.isArray(finderGolden.run_default_tau?.candidates), frame.id);
        assert.strictEqual(reply.type, 'result', frame.id + ' must produce a finder result');

        // Finder: EXACT parity with the golden default-tau run. After
        // the wasm finder call path uses file.tau (0.41) and
        // RGB24->BGR before finder.run, matching IRIS FinderBirths.cs
        // Run(image, File.Tau). Per correction 3844 the counts
        // must match exactly and scores must match exactly (float via its
        // serialized value); no count/score/box tolerances. Diffs are
        // collected and reported with the port area, never silently skipped.
        const goldenCands = finderGolden.run_default_tau.candidates;
        const wasmCands = (reply.items || []).filter((it) => it && typeof it.score === 'number' && typeof it.rows === 'number');
        if (wasmCands.length !== goldenCands.length) {
            parityDiffs.push(`finder/${frame.id} @${frame.width}x${frame.height}: candidate count wasm=${wasmCands.length} golden=${goldenCands.length} (port area: #945 finder port)`);
        }
        // Score parity on the closest golden candidate (by box centre); the
        // float score must equal the golden value exactly.
        for (const wc of wasmCands) {
            let best = Infinity;
            let gScore = null;
            for (const gc of goldenCands) {
                const d = Math.max(Math.abs((wc.x || 0) - gc.x), Math.abs((wc.y || 0) - gc.y));
                if (d < best) {
                    best = d;
                    gScore = gc.score;
                }
            }
            if (gScore !== null && wc.score !== gScore) {
                parityDiffs.push(`finder/${frame.id} @${frame.width}x${frame.height}: score wasm=${wc.score} golden=${gScore} box=(${wc.x},${wc.y}) (port area: #949 wasm build/quant path)`);
            }
        }
        candidatesChecked += wasmCands.length;
        if (wasmCands.length > 0) {
            wasmItemsSeen += 1;
        }

        // Reader ( / GPL-19C): exact parity per golden crop. Each
        // case's base crop (reader/<frame>.NN.base.bgr.gz) is the exact BGR
        // bytes IRIS fed its reader; pass those decoded bytes to readCrop
        // unchanged (no BGR->RGB). The bytes ARE the crop; no internal
        // center-band crop. Reply text and logits must equal the golden
        // read text and logits_int32 exactly (integer equality, no tolerance).
        const readerGoldenPath = path.join(GOLDEN, `reader/${frame.id}.json.gz`);
        if (!fs.existsSync(readerGoldenPath)) {
            framesChecked += 1;
            console.log(`note: frame ${frame.id} has no reader golden; finder checks only: ok`);
            continue;
        }
        const readerGolden = loadJsonGz(`reader/${frame.id}.json.gz`);
        for (const gcase of readerGolden.cases) {
            if (gcase.base_is_null || gcase.forward_is_null || !gcase.read || gcase.read.is_null) {
                continue; // null bases/forwards carry no comparable vectors
            }
            const cropBgr = loadGz(gcase.base_file);
            if (!Array.isArray(gcase.logits_int32) || gcase.logits_int32.length === 0) {
                parityDiffs.push(`reader/${frame.id} case ${gcase.id}: golden carries no logits_int32`);
                continue;
            }
            const distance = !!(gcase.params && gcase.params.distance);
            const cropReply = worker.readCrop(new Uint8Array(cropBgr), gcase.base_width, gcase.base_height, distance);
            if (cropReply.type !== 'result') {
                parityDiffs.push(`reader/${frame.id} case ${gcase.id}: read_crop errored: ${cropReply.message}`);
                continue;
            }
            const caseDiffs = compareCase(cropReply, gcase);
            for (const d of caseDiffs) {
                parityDiffs.push(`reader/${frame.id} case ${gcase.id}: ${d}`);
            }
            // Live IRIS distance uses PixelReadPath.DistanceAt → ReadLetters
            // (peak-based greedy), recorded as letters.text. Overlay must
            // consume reply.letters for distance, not DistanceFormat text.
            // compareCase stays text vs read.text so the logits control is
            // unchanged.
            if (gcase.letters && gcase.letters.is_null !== true && typeof gcase.letters.text === 'string') {
                if (cropReply.letters !== gcase.letters.text) {
                    parityDiffs.push(
                        `reader/${frame.id} case ${gcase.id}: letters.text wasm=${JSON.stringify(cropReply.letters)} golden=${JSON.stringify(gcase.letters.text)}`
                    );
                }
                lettersChecks += 1;
                if (distance) {
                    distLettersChecks += 1;
                }
            }
            cropChecks += 1;
        }
        framesChecked += 1;
        console.log(`test: frame ${frame.id} (${frame.width}x${frame.height}): ${wasmCands.length} candidates, reader crops checked: ok`);
    }

    assert.ok(framesChecked > 0, 'no frames were checked; goldens look wrong');
    assert.strictEqual(framesChecked, manifest.frames.length, 'every reference frame must be checked');
    // Fail loudly: a green run with zero real compares is a broken test.
    // The reader-crop compare is the primary target.
    assert.ok(cropChecks >= 1, 'no golden reader crop was compared; the read_crop parity path never ran');

    // --- negative control: compareCase must see a real mismatch ----------
    // The same function used by the main loop: matching golden text+logits
    // yields no diffs; bumping one logits value by +1 yields exactly one.
    {
        const controlFrame = manifest.frames.find((f) => fs.existsSync(path.join(GOLDEN, `reader/${f.id}.json.gz`)));
        let g = null;
        if (controlFrame) {
            const rg = loadJsonGz(`reader/${controlFrame.id}.json.gz`);
            for (const gcase of rg.cases) {
                if (gcase.base_is_null || gcase.forward_is_null || !gcase.read || gcase.read.is_null) continue;
                if (!Array.isArray(gcase.logits_int32) || gcase.logits_int32.length === 0) continue;
                g = gcase;
                break;
            }
        }
        assert.ok(g, 'no golden case available for the altered-logits control');
        const matchDiffs = compareCase({ text: g.read.text, logits: g.logits_int32 }, g);
        assert.strictEqual(matchDiffs.length, 0, `matching golden must produce no diffs, got ${matchDiffs.length}: ${matchDiffs.join('; ')}`);
        console.log('test: compareCase matching golden text+logits: 0 diffs: ok');
        const altered = g.logits_int32.slice();
        altered[0] = altered[0] + 1;
        const alteredDiffs = compareCase({ text: g.read.text, logits: altered }, g);
        assert.strictEqual(alteredDiffs.length, 1, `one logits value +1 must produce exactly one diff, got ${alteredDiffs.length}: ${alteredDiffs.join('; ')}`);
        console.log('test: compareCase with one logits value +1: 1 diff: ok');
    }
    if (parityDiffs.length > 0) {
        console.error(`PARITY DIFFS (${parityDiffs.length}):`);
        for (const d of parityDiffs) {
            console.error(`  ${d}`);
        }
        assert.fail(`${parityDiffs.length} parity difference(s) between the wasm module and the golden vectors; see list above`);
    }
    assert.ok(distLettersChecks >= 1, 'no .dist letters.text compare ran; the ReadLetters path never ran');
    console.log(`parity summary: frames=${framesChecked} candidates=${candidatesChecked} reader-crop-exact-matches=${cropChecks} letters-text-matches=${lettersChecks} dist-letters-text-matches=${distLettersChecks}`);
    worker.dispose();
    console.log('# done test_iris_parity.js');
    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((e) => {
        console.error('PARITY FAIL:', e.message);
        process.exit(1);
    });
