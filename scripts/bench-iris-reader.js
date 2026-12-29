#!/usr/bin/env node

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// SPDX-License-Identifier: GPL-3.0-only

// GPL-22 (ticket ): report-only speed benchmark for the IRIS WASM reader
// (the worker from ticket ) on synthetic frames at three real sizes:
// 1920x1080, 2560x1440 and 3440x1440.

// node scripts/bench-iris-reader.js

// Prerequisite (NOT done by this script): the wasm artifact must be built from
// the tree with a Rust wasm32-unknown-unknown toolchain:
// bash native/iris-wasm/build.sh
// which produces src/renderer/iris-reader/iris.wasm (git-ignored build
// product). The worker module src/renderer/iris-reader/iris-worker.js also
// lives in the tree, not on main. If either is missing the script prints
// a clear error and exits 1.

// What it reports per resolution, over 200 seeded synthetic frames after a
// warm-up: finder ms, reader ms and total ms per frame (mean, p50, p95),
// the crops the reader handled per frame (mean, min, max) and ms per crop,
// peak RSS, the host CPU model, the Node version, and whether WASM SIMD is
// active (checked with WebAssembly.validate on a SIMD module; the script
// fails loudly if SIMD is not active, per the ticket). It also compares the
// measured total against the scan budget (scan 4 Hz, reads 12 Hz at Normal
// -> 83.3 ms per frame) and ends with a plain-text summary.

// Split-timing method (per the ticket addendum): the module runs the
// finder and the reader inside ONE detect_and_read call and the reply
// carries no per-step times, so the split is ESTIMATED with a blank-frame
// baseline. The finder is timed directly: each size also runs the same call
// over blank frames (same size and background, no plates drawn), where the
// reader gets 0 crops; that timing is the finder cost. The total is the
// plated-frame timing. The reader estimate is total minus the finder mean,
// per frame. A true per-step split needs a timing export inside the wasm
// module, which is outside this ticket's allowed files; the output labels
// every split line "estimated (blank-frame baseline)" so no reader figure
// can be quoted as a measured reader time.

// The script is self-contained: no box-specific paths, no environment
// setup, one run command, plain-text output only. The script changes
// nothing in the repository and is not part of npm test.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance } = require('perf_hooks');

const ROOT = path.join(__dirname, '..');
const WASM_PATH = path.join(ROOT, 'src', 'renderer', 'iris-reader', 'iris.wasm');
const WORKER_PATH = path.join(ROOT, 'src', 'renderer', 'iris-reader', 'iris-worker.js');

// Resolutions to benchmark, per the ticket.
const SIZES = [
    { label: '1080p', width: 1920, height: 1080 },
    { label: '1440p', width: 2560, height: 1440 },
    { label: '3440x1440', width: 3440, height: 1440 },
];

// Scan budget: scan 4 Hz, reads 12 Hz at Normal. A 12 Hz read rate is one
// frame every 83.3 ms, so finder + reader must fit under that to keep up.
const READ_HZ = 12;
const READ_BUDGET_MS = 1000 / READ_HZ;

const FRAMES = 200; // measured frames per resolution, after warm-up
const WARMUP_FRAMES = 5;

// ---------------------------------------------------------------------------
// Seeded synthetic frames (fictional content only; no player data).
// ---------------------------------------------------------------------------

// Deterministic PRNG (same LCG as the test fixtures) so runs are
// reproducible across hosts.
function makeRng(seed) {
    let s = seed >>> 0;
    return function next() {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s;
    };
}

// Background only: the same dark gradient used by drawPlateFrame with the
// plates and glyphs removed. Same size, same background, no crops for the
// reader - this is the finder-baseline frame.
function drawBackgroundFrame(width, height) {
    const frame = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
        const rowBase = y * width * 3;
        const shade = 24 + ((y * 7) % 8);
        for (let x = 0; x < width; x++) {
            const i = rowBase + x * 3;
            frame[i] = shade;
            frame[i + 1] = shade;
            frame[i + 2] = shade + 6;
        }
    }
    return frame;
}

// Draw a dark frame with a few bright "plate" rectangles and fictional
// text-like glyph blocks inside them, so the finder has something to find.
function drawPlateFrame(width, height, seed) {
    const rng = makeRng(seed);
    const frame = drawBackgroundFrame(width, height);

    // Three plates: fixed-ish positions with a seeded jitter.
    const plates = [
        { cx: Math.floor(width * 0.30), cy: Math.floor(height * 0.62) },
        { cx: Math.floor(width * 0.55), cy: Math.floor(height * 0.58) },
        { cx: Math.floor(width * 0.78), cy: Math.floor(height * 0.66) },
    ];
    const plateW = Math.max(64, Math.floor(width * 0.14));
    const plateH = Math.max(28, Math.floor(height * 0.10));

    for (const plate of plates) {
        const jx = (rng() % 40) - 20;
        const jy = (rng() % 16) - 8;
        const x0 = Math.max(0, Math.min(width - plateW, plate.cx - plateW / 2 + jx));
        const y0 = Math.max(0, Math.min(height - plateH, plate.cy - plateH / 2 + jy));
        const x1 = Math.min(width - 1, x0 + plateW);
        const y1 = Math.min(height - 1, y0 + plateH);

        // Bright plate body.
        for (let y = y0; y <= y1; y++) {
            const rowBase = y * width * 3;
            for (let x = x0; x <= x1; x++) {
                const i = rowBase + x * 3;
                frame[i] = 220;
                frame[i + 1] = 220;
                frame[i + 2] = 220;
            }
        }
        // Fictional glyph blocks (dark bars) to mimic plate text.
        const glyphRows = 2;
        for (let g = 0; g < glyphRows; g++) {
            const gy = y0 + 4 + g * Math.floor((plateH - 8) / glyphRows);
            const gh = Math.max(3, Math.floor((plateH - 12) / (glyphRows + 1)));
            for (let x = x0 + 4; x < x1 - 4; x += 6) {
                if (rng() % 3 === 0) continue; // some gaps, like letters
                for (let y = gy; y < Math.min(y1 - 2, gy + gh); y++) {
                    const rowBase = y * width * 3;
                    for (let dx = 0; dx < 4 && x + dx < x1 - 2; dx++) {
                        const i = rowBase + (x + dx) * 3;
                        frame[i] = 20;
                        frame[i + 1] = 20;
                        frame[i + 2] = 20;
                    }
                }
            }
        }
    }
    return frame;
}

// ---------------------------------------------------------------------------
// WASM SIMD probe. Compile a minimal module that uses a v128 operation; if
// WebAssembly accepts it, SIMD is available to the runtime.
// ---------------------------------------------------------------------------

function simdAvailable() {
    // Minimal wasm module:
    // (module
    // (func (export "f") (result v128)
    // v128.const i32x4 0 0 0 0))
    // Encoded by hand:
    // magic + version
    // type section: () -> v128 0x60 0x00 0x01 0x7b
    // func section: one func, type 0
    // export section: "f" = func 0
    // code section: body = v128.const (0xfd 0x0c + 16 bytes) + end
    const bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, // \0asm v1
        0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b, // type: ()->v128 (5 bytes)
        0x03, 0x02, 0x01, 0x00, // func: 1 x type0
        0x07, 0x05, 0x01, 0x01, 0x66, 0x00, 0x00, // export "f"
        0x0a, 0x16, 0x01, 0x14, 0x00, // code: 1 body, 20 bytes, 0 locals
        0xfd, 0x0c, // v128.const
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // 16 bytes
        0x0b, // end
    ]);
    try {
        // WebAssembly.validate returns false for modules using features the
        // runtime lacks; a v128 const requires SIMD.
        return WebAssembly.validate(bytes);
    } catch (err) {
        return false;
    }
}

// ---------------------------------------------------------------------------
// Percentile helpers.
// ---------------------------------------------------------------------------

function percentile(sorted, p) {
    if (sorted.length === 0) return NaN;
    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
    return sorted[idx];
}

function summarize(timesMs) {
    const sorted = timesMs.slice().sort((a, b) => a - b);
    const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    return {
        mean,
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        min: sorted[0],
        max: sorted[sorted.length - 1],
    };
}

// Count the reader outputs (the read items in reply.items, NOT the finder
// candidates) as crops handled by the reader on this frame.
function countReadItems(reply) {
    const items = Array.isArray(reply.items) ? reply.items : [];
    let reads = 0;
    for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        if (typeof item.text === 'string' && typeof item.confidence === 'number') {
            reads += 1;
        }
    }
    return reads;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

async function main() {
    console.log('GPL-22 IRIS WASM reader speed benchmark (report-only)');
    console.log('platform: ' + os.platform() + ' ' + os.arch());
    console.log('node: ' + process.version);

    // CPU model.
    let cpuModel = 'unknown';
    try {
        const cpus = os.cpus();
        if (cpus.length > 0) {
            cpuModel = cpus[0].model;
        }
    } catch (err) {
        // leave unknown
    }
    console.log('cpu: ' + cpuModel + ' (' + os.cpus().length + ' threads)');

    // WASM SIMD availability.
    const simd = simdAvailable();
    console.log('wasm simd: ' + (simd ? 'active' : 'NOT active'));
    if (!simd) {
        console.error('ERROR: WASM SIMD is not active on this host; the ticket');
        console.error('requires a loud failure in that case. Build and run on a');
        console.error('host whose runtime supports wasm SIMD.');
        process.exit(1);
    }

    // Prerequisites: the built artifact and the worker module.
    if (!fs.existsSync(WASM_PATH)) {
        console.error('ERROR: ' + path.relative(ROOT, WASM_PATH) + ' not found.');
        console.error('Build the IRIS wasm artifact first from the #949 tree:');
        console.error('  bash native/iris-wasm/build.sh');
        console.error('(The artifact is a git-ignored build product.)');
        process.exit(1);
    }
    if (!fs.existsSync(WORKER_PATH)) {
        console.error('ERROR: ' + path.relative(ROOT, WORKER_PATH) + ' not found.');
        console.error('The worker module comes from the #949 tree (loop/hesk-949-wasm-worker).');
        process.exit(1);
    }

    const { IrisWorker } = require(WORKER_PATH);
    const wasmBytes = fs.readFileSync(WASM_PATH);
    console.log('wasm artifact: ' + wasmBytes.length + ' bytes');

    const baselineRss = process.memoryUsage().rss;
    let peakRss = baselineRss;
    function trackMemory() {
        const rss = process.memoryUsage().rss;
        if (rss > peakRss) peakRss = rss;
    }

    // Per-size results, kept for the plain-text summary at the end.
    const results = [];
    let allFit = true;

    for (const size of SIZES) {
        const { label, width, height } = size;
        console.log('');
        console.log('=== ' + label + ' (' + width + 'x' + height + ') ===');

        // Pre-build all frames up front so frame drawing is not timed.
        // Blank frames (finder baseline) use the same size and background
        // as the plated frames, with no plates drawn.
        const frames = [];
        const blankFrames = [];
        for (let f = 0; f < FRAMES + WARMUP_FRAMES; f++) {
            frames.push(drawPlateFrame(width, height, (0x9e3779b9 + f * 2654435761) >>> 0));
            blankFrames.push(drawBackgroundFrame(width, height));
        }

        const worker = new IrisWorker();
        await worker.init(wasmBytes);

        // Warm-up (not timed), on both frame kinds.
        for (let f = 0; f < WARMUP_FRAMES; f++) {
            worker.detectAndRead(blankFrames[f], width, height, height);
        }
        for (let f = 0; f < WARMUP_FRAMES; f++) {
            worker.detectAndRead(frames[f], width, height, height);
        }

        // Finder baseline: same call over blank frames (0 crops for the
        // reader), same warm-up and the same number of frames. This timing
        // is the finder cost.
        const finderMs = [];
        for (let f = 0; f < FRAMES; f++) {
            const frame = blankFrames[WARMUP_FRAMES + f];
            const t0 = performance.now();
            const reply = worker.detectAndRead(frame, width, height, height);
            const t1 = performance.now();
            if (!reply || reply.type !== 'result') {
                console.error('ERROR: unexpected blank-frame reply at ' + label + ': ' +
                    JSON.stringify(reply).slice(0, 200));
                process.exit(1);
            }
            finderMs.push(t1 - t0);
            trackMemory();
        }

        // Plated frames: the timed loop. Total is the whole call; crops per
        // frame are the read items in reply.items (the finder candidates
        // are NOT crops).
        const totals = [];
        const cropCounts = [];
        let readItems = 0;
        for (let f = 0; f < FRAMES; f++) {
            const frame = frames[WARMUP_FRAMES + f];
            const t0 = performance.now();
            const reply = worker.detectAndRead(frame, width, height, height);
            const t1 = performance.now();
            if (!reply || reply.type !== 'result') {
                console.error('ERROR: unexpected reply at ' + label + ': ' +
                    JSON.stringify(reply).slice(0, 200));
                process.exit(1);
            }
            const reads = countReadItems(reply);
            totals.push(t1 - t0);
            cropCounts.push(reads);
            readItems += reads;
            trackMemory();
        }

        worker.dispose();

        const st = summarize(totals);
        const sf = summarize(finderMs);
        // reader = total minus the finder mean, per frame (the finder mean is
        // a constant, so this is a shift of the total distribution).
        const readerMs = totals.map((t) => t - sf.mean);
        const sr = summarize(readerMs);
        const minCrops = Math.min.apply(null, cropCounts);
        const maxCrops = Math.max.apply(null, cropCounts);
        const meanCrops = cropCounts.reduce((a, b) => a + b, 0) / cropCounts.length;
        const msPerCrop = meanCrops > 0 ? sr.mean / meanCrops : NaN;
        const fits = st.p95 <= READ_BUDGET_MS;
        allFit = allFit && fits;
        results.push({ label, width, height, total: st, finder: sf, reader: sr, meanCrops, minCrops, maxCrops,
            msPerCrop, fits });

        console.log('frames: ' + FRAMES + ' (warm-up ' + WARMUP_FRAMES + ' plated and ' +
            WARMUP_FRAMES + ' blank)');
        console.log('finder, blank-frame baseline (same size and background, 0 crops):');
        console.log('  mean ' + sf.mean.toFixed(2) + ' ms, p50 ' + sf.p50.toFixed(2) +
            ' ms, p95 ' + sf.p95.toFixed(2) + ' ms');
        console.log('total, plated frames (finder+reader in one call):');
        console.log('  mean ' + st.mean.toFixed(2) + ' ms, p50 ' + st.p50.toFixed(2) +
            ' ms, p95 ' + st.p95.toFixed(2) + ' ms, min ' + st.min.toFixed(2) +
            ' ms, max ' + st.max.toFixed(2) + ' ms');
        console.log('reader (estimated: blank-frame baseline; total minus finder mean):');
        console.log('  mean ' + sr.mean.toFixed(2) + ' ms, p50 ' + sr.p50.toFixed(2) +
            ' ms, p95 ' + sr.p95.toFixed(2) + ' ms');
        console.log('crops handled by the reader per frame (read items in reply.items):');
        console.log('  mean ' + meanCrops.toFixed(2) + ', min ' + minCrops + ', max ' +
            maxCrops + ', total reads across all frames: ' + readItems);
        console.log('reader ms per crop: ' +
            (meanCrops > 0 ? msPerCrop.toFixed(2) + ' ms' : 'n/a (no crops on this host)'));
        console.log('budget: ' + READ_BUDGET_MS.toFixed(1) + ' ms (' + READ_HZ + ' Hz reads)');
        console.log('fits ' + READ_HZ + ' Hz target: ' + (fits ? 'YES' : 'NO'));
    }

    console.log('');
    console.log('peak rss: ' + (peakRss / 1024 / 1024).toFixed(0) + ' MB');
    console.log('(baseline rss before frames: ' + (baselineRss / 1024 / 1024).toFixed(0) + ' MB)');

    // Plain-text summary (per the GPL-22 addendum): one line per size with
    // finder, reader and total p95 and the 12 Hz verdict, then the peak RSS.
    console.log('');
    console.log('=== SUMMARY (plain text; ms per frame, ' + FRAMES + ' frames after warm-up) ===');
    for (const r of results) {
        console.log(r.label + ' (' + r.width + 'x' + r.height + '):' +
            ' finder p95 = ' + r.finder.p95.toFixed(2) + ' ms' +
            ' | reader p95 (estimated, blank-frame baseline) = ' +
            r.reader.p95.toFixed(2) + ' ms' +
            ' | total p95 = ' + r.total.p95.toFixed(2) + ' ms' +
            ' | crops/frame mean = ' + r.meanCrops.toFixed(2) +
            ' | fits ' + READ_HZ + ' Hz: ' + (r.fits ? 'YES' : 'NO'));
    }
    console.log('budget: ' + READ_BUDGET_MS.toFixed(1) + ' ms per frame at ' +
        READ_HZ + ' Hz; every size must fit for the pipeline to keep up.');
    console.log('all sizes fit the ' + READ_HZ + ' Hz target: ' + (allFit ? 'YES' : 'NO'));
    console.log('peak rss: ' + (peakRss / 1024 / 1024).toFixed(0) + ' MB');
    console.log('split caveat: finder = blank-frame baseline timing; reader =');
    console.log('total minus the finder mean, labeled estimated');
    console.log('(blank-frame baseline); the #949 module exposes one');
    console.log('detect_and_read call and no per-step times.');
    console.log('done');
}

main().catch((err) => {
    console.error('bench FAILED:', err);
    process.exit(1);
});
