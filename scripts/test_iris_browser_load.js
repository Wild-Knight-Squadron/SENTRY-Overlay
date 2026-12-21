// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// GPL-19B (): the reader window (nodeIntegration false,
// contextIsolation true, plain <script> tags) must be able to load the IRIS
// reader. Proves:
// 1. iris-worker.js and iris-reader.js load as classic scripts (no
// require/module) and IrisWorker + IrisReader run from wasm bytes
// delivered by the preload bridge, with a stub WebAssembly module that
// round-trips a frame through detect_and_read.
// 2. The Node require paths of both files still work (existing tests use
// them) and still allow the disk fallback when no bytes are passed.
// 3. The main-side iris:wasm handler takes no argument and only ever reads
// the fixed iris.wasm path next to the module.
// 4. preload.js exposes exactly one narrow read-only bridge for the bytes.
// 5. reader.html loads both scripts as classic script tags.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const REPO = path.join(__dirname, "..");
const RENDERER = path.join(REPO, "src", "renderer");
const WORKER_PATH = path.join(RENDERER, "iris-reader", "iris-worker.js");
const READER_PATH = path.join(RENDERER, "iris-reader", "iris-reader.js");
const PRELOAD_PATH = path.join(REPO, "src", "main", "preload.js");
const MAIN_PATH = path.join(REPO, "src", "main", "main.js");
const READER_HTML = path.join(RENDERER, "reader.html");

// ---------------------------------------------------------------------------
// 1. Classic-script path: stub window + stub bridge, stub WebAssembly module.
// ---------------------------------------------------------------------------

// Minimal stub wasm module that records what it was given and answers the
// worker protocol like native/iris-wasm/src/wasm.rs (JSON request in/out).
function makeStubWebAssembly() {
    const calls = { compile: [], instantiate: [] };
    let lastModule = null;

    function makeExports() {
        const heap = new Uint8Array(1 << 23); // 8 MiB: fits a 1920x1080 RGB24 frame (6.2 MB)
        let heapTop = 1024;
        let storedFrame = null;
        const memory = { buffer: heap.buffer };
        const exports = {
            __lastReplyLen: 0,
            memory,
            iris_alloc(len) {
                if (heapTop + len > heap.length) {
                    throw new Error("stub heap exhausted");
                }
                const ptr = heapTop;
                heapTop += len;
                return ptr;
            },
            iris_dealloc(_ptr, _len) {},
            iris_free(_ptr, _len) {},
            iris_frame_set(ptr, len) {
                storedFrame = heap.slice(ptr, ptr + len);
            },
            iris_handle(reqPtr, reqLen) {
                const req = JSON.parse(Buffer.from(heap.slice(reqPtr, reqPtr + reqLen)).toString("utf8"));
                let reply;
                if (req.type === "detect_and_read") {
                    reply = {
                        type: "result",
                        frame_bytes: storedFrame ? storedFrame.length : 0,
                        width: req.width,
                        height: req.height,
                        window_height: req.window_height,
                        items: [{ label: "stub-plate" }],
                    };
                } else {
                    reply = { type: "error", message: "unknown request type: " + req.type };
                }
                const text = Buffer.from(JSON.stringify(reply), "utf8");
                const ptr = exports.iris_alloc(text.length);
                heap.set(text, ptr);
                exports.__lastReplyLen = text.length;
                return ptr;
            },
            iris_reply_len() {
                return exports.__lastReplyLen || 0;
            },
        };
        return exports;
    }

    const WebAssembly = {
        async compile(bytes) {
            calls.compile.push(bytes);
            lastModule = { bytes };
            return lastModule;
        },
        async instantiate(_module, _imports) {
            calls.instantiate.push(_module);
            return { exports: makeExports() };
        },
    };
    return { WebAssembly, calls };
}

function loadClassicScripts(opts) {
    opts = opts || {};
    const workerSrc = fs.readFileSync(WORKER_PATH, "utf8");
    const readerSrc = fs.readFileSync(READER_PATH, "utf8");

    // Browser-path guard: no require/module/__dirname use outside the
    // CommonJS export branches; fs/path only through the injected require.
    assert.ok(!/__dirname/.test(workerSrc), "iris-worker.js: no __dirname use");
    const workerRequireHits = workerSrc.match(/require\(/g) || [];
    assert.strictEqual(workerRequireHits.length, 0, "iris-worker.js: worker never requires");
    assert.ok(!/\bfs\b/.test(workerSrc.replace(/GPL-19B[\s\S]*?bridge\./, "")),
        "iris-worker.js: no fs mention in the worker body");

    assert.ok(/typeof require === 'function'/.test(readerSrc), "iris-reader.js: require is feature-detected");
    const readerRequireHits = readerSrc.match(/require\(/g) || [];
    assert.ok(readerRequireHits.length <= 6, "iris-reader.js: require only in the Node-only loader");
    // Every literal fs/path require must sit behind the injected nodeRequire.
    const directFs = /require\(\s*['"]fs['"]\s*\)/.test(readerSrc.replace(/nodeRequire\(\s*['"]fs['"]\s*\)/g, ""));
    assert.ok(!directFs, "iris-reader.js: fs only through the injected loader");
    const directPath = /require\(\s*['"]path['"]\s*\)/.test(readerSrc.replace(/nodeRequire\(\s*['"]path['"]\s*\)/g, ""));
    assert.ok(!directPath, "iris-reader.js: path only through the injected loader");
    // __dirname only appears inside the Node-only init (guarded by nodeRequire).
    const dirnameHits = readerSrc.match(/__dirname/g) || [];
    assert.ok(dirnameHits.length <= 2, "iris-reader.js: __dirname only in the Node-only loader");

    // A window-like global: no module, no require, no process - exactly the
    // reader host (nodeIntegration false, contextIsolation true).
    const sandbox = {
        console,
        TextEncoder,
        TextDecoder,
        Uint8Array,
        Error,
        JSON,
        Promise,
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    const stub = makeStubWebAssembly();
    sandbox.WebAssembly = stub.WebAssembly;

    // The narrow bridge: returns the wasm bytes, takes no argument. opts.bytes
    // lets a caller hand the sandbox an ArrayBuffer (the exact shape the main
    // iris:wasm handler returns over IPC) instead of the Uint8Array stub.
    let bridgeCalls = 0;
    const wasmBytes = opts.bytes || new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]); // \0asm stub
    sandbox.sentryOverlay = {
        getIrisWasm: async () => {
            bridgeCalls++;
            return wasmBytes;
        },
    };

    vm.createContext(sandbox);
    vm.runInContext(workerSrc, sandbox, { filename: "iris-worker.js" });
    vm.runInContext(readerSrc, sandbox, { filename: "iris-reader.js" });

    assert.strictEqual(typeof sandbox.IrisWorker, "function", "worker exposes IrisWorker on the window");
    assert.strictEqual(typeof sandbox.IrisReader, "function", "reader exposes IrisReader on the window");

    return { sandbox, stub, wasmBytes, bridgeCalls: () => bridgeCalls, srcs: { workerSrc, readerSrc } };
}

async function testClassicScriptLoad() {
    const { sandbox, stub, wasmBytes, bridgeCalls } = loadClassicScripts();

    // Browser path with no bytes passed must refuse (no fs fallback).
    const readerNoBytes = new sandbox.IrisReader();
    await assert.rejects(
        () => readerNoBytes.start(),
        (err) => /bridge/.test(err.message),
        "browser start() without bytes fails with a bridge hint"
    );

    // Reader starts from bridge bytes and round-trips a frame.
    const reader = new sandbox.IrisReader();
    const bridgeBytes = await sandbox.sentryOverlay.getIrisWasm();
    assert.strictEqual(bridgeCalls(), 1, "bridge called exactly once");
    await reader.start(new Uint8Array(bridgeBytes));
    assert.strictEqual(reader.running, true, "reader started");

    const frame = new Uint8Array(1920 * 1080 * 3).fill(7);
    const reply = reader.readFrame(frame, 1920, 1080, 1080);
    assert.strictEqual(reply.type, "result", "stub module round-trips a result");
    assert.strictEqual(reply.frame_bytes, frame.length, "the frame bytes reached the module");
    assert.strictEqual(reply.width, 1920, "width reaches the module");
    assert.strictEqual(reply.window_height, 1080, "window height reaches the module");
    assert.deepStrictEqual(reply.items, [{ label: "stub-plate" }], "items come back through the reply");
    assert.strictEqual(stub.calls.compile.length, 1, "WebAssembly.compile got the bridge bytes");
    assert.deepStrictEqual(Array.from(stub.calls.compile[0]), Array.from(wasmBytes), "compile input is the bridge bytes");
    assert.strictEqual(stub.calls.instantiate.length, 1, "instantiate ran once");

    reader.stop();
    assert.strictEqual(reader.running, false, "stop disposes");
    console.log("test: classic-script IrisWorker+IrisReader load from bridge bytes + readFrame round trip: ok");
}

// ---------------------------------------------------------------------------
// 2. Node require paths still work.
// ---------------------------------------------------------------------------
async function testNodeRequirePaths() {
    delete require.cache[require.resolve(WORKER_PATH)];
    delete require.cache[require.resolve(READER_PATH)];
    const workerMod = require(WORKER_PATH);
    const readerMod = require(READER_PATH);
    assert.strictEqual(typeof workerMod.IrisWorker, "function", "worker module exports IrisWorker");
    assert.strictEqual(typeof readerMod.IrisReader, "function", "reader module exports IrisReader");

    // No bytes: the Node disk fallback still applies (missing artifact gives
    // the build-product error, same as before GPL-19B).
    const reader = new readerMod.IrisReader();
    const wasmArtifact = path.join(RENDERER, "iris-reader", "iris.wasm");
    if (!fs.existsSync(wasmArtifact)) {
        await assert.rejects(
            () => reader.start(),
            (err) => /not built/.test(err.message),
            "Node path without bytes still reads the fixed artifact path"
        );
    }
    console.log("test: Node require paths unchanged (worker + reader + disk fallback): ok");
}

// ---------------------------------------------------------------------------
// 3. The main-side handler: slice the real iris:wasm handler out of main.js
// and drive it in a vm with stubbed fs/path.
// ---------------------------------------------------------------------------
function sliceMainHandler() {
    const src = fs.readFileSync(MAIN_PATH, "utf8");
    const handleAt = src.indexOf('ipcMain.handle("iris:wasm"');
    assert.ok(handleAt > 0, "main.js registers the iris:wasm handler");
    const pathFnAt = src.indexOf("function buildIrisWasmPath()");
    const bytesFnAt = src.indexOf("function buildIrisWasmBytes()");
    assert.ok(pathFnAt > handleAt, "path helper defined after the handler block starts");
    assert.ok(bytesFnAt > pathFnAt, "bytes helper defined after the path helper");
    const endAt = src.indexOf("\n}", bytesFnAt);
    assert.ok(endAt > bytesFnAt, "bytes helper has a closing brace");
    // The handler line sits inside the wiring function, whose closing brace
    // comes BEFORE the helpers. Cut the slice at that brace so the vm only
    // sees the registration line plus the two helpers.
    const wiringEndAt = src.indexOf("\n}", handleAt);
    assert.ok(wiringEndAt > handleAt && wiringEndAt < pathFnAt, "wiring function closes before the helpers");
    const slice = src.slice(handleAt, wiringEndAt) + "\n" + src.slice(pathFnAt, endAt + 2);
    assert.ok(slice.includes("buildIrisWasmBytes()"), "slice carries the handler");
    assert.ok(slice.includes("buildIrisWasmPath()"), "slice carries the path helper");
    assert.ok(!/^\}/m.test(src.slice(wiringEndAt + 2, pathFnAt).replace(/^[^\n]*\n/, "")),
        "nothing between the wiring close and the path helper is needed");
    return slice;
}

async function testMainHandlerIgnoresArguments() {
    const slice = sliceMainHandler();
    const fixedWasmPath = path.join(REPO, "src", "renderer", "iris-reader", "iris.wasm");
    const fileBytes = Buffer.from("fake-wasm-bytes");

    let readPath = null;
    let handler = null;
    const sb = {
        __dirname: path.join(REPO, "src", "main"),
        ipcMain: { handle(_channel, fn) { handler = fn; } },
        path: { join: path.join },
        fs: {
            existsSync(p) { readPath = p; return p === fixedWasmPath; },
            readFileSync(p) {
                readPath = p;
                if (p !== fixedWasmPath) throw new Error("unexpected path read: " + p);
                return fileBytes;
            },
        },
    };
    vm.createContext(sb);
    vm.runInContext(slice, sb);

    assert.ok(handler, "iris:wasm handler registered");

    // Call with junk arguments: they must be ignored, and only the fixed
    // path is ever read.
    const junkPaths = ["/etc/passwd", "some/relative/path", "../../elsewhere", 42, null, { p: fixedWasmPath }];
    for (const junk of junkPaths) {
        const out = handler(undefined, junk);
        assert.ok(out instanceof ArrayBuffer, "handler returns an ArrayBuffer (structured-clone safe)");
        assert.strictEqual(Buffer.from(out).toString(), fileBytes.toString(), "handler returns the fixed file bytes");
        assert.strictEqual(readPath, fixedWasmPath, "only the fixed iris.wasm path is read");
    }

    // Missing artifact: a clear error, never a silent empty result.
    let missingHandler = null;
    const missingSb = {
        __dirname: path.join(REPO, "src", "main"),
        ipcMain: { handle(_ch, fn) { missingHandler = fn; } },
        path: { join: path.join },
        fs: { existsSync: () => false, readFileSync() { throw new Error("must not read when missing"); } },
    };
    vm.createContext(missingSb);
    vm.runInContext(slice, missingSb);
    await assert.rejects(
        async () => missingHandler(undefined, { path: fixedWasmPath }),
        (err) => /not built/.test(err.message),
        "missing artifact gives the build hint"
    );
    console.log("test: main iris:wasm handler ignores arguments and reads only the fixed path: ok");
}

// ---------------------------------------------------------------------------
// 4. preload bridge: one narrow read-only entry, no argument passthrough.
// ---------------------------------------------------------------------------
function testPreloadBridge() {
    // 0.1.138 (): preload.js inlines the shared bridge for sandboxed
    // pop-outs, so the bridge now lives in both files. Check each file on its
    // own: each must expose exactly one narrow iris channel.
    for (const file of [PRELOAD_PATH, path.join(REPO, "src", "main", "preload-shared.js")]) {
        checkPreloadBridgeSource(fs.readFileSync(file, "utf8"));
    }
    console.log("test: preload bridge is one narrow read-only invoke of iris:wasm: ok");
}

function checkPreloadBridgeSource(src) {
    const bridgeAt = src.indexOf("getIrisWasm");
    assert.ok(bridgeAt > 0, "preload exposes getIrisWasm");
    // The bridge must invoke the channel with NO arguments.
    const line = src.slice(bridgeAt, src.indexOf("\n", bridgeAt));
    assert.ok(/getIrisWasm:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("iris:wasm"\)/.test(line),
        "getIrisWasm takes no argument: " + line.trim());
    // Exactly one iris channel in preload: one narrow bridge, nothing else.
    const irisChannels = src.match(/ipcRenderer\.invoke\("iris:[^"]*"\)/g) || [];
    assert.deepStrictEqual(irisChannels, ['ipcRenderer.invoke("iris:wasm")'], "exactly one iris channel in preload");
}

// ---------------------------------------------------------------------------
// 5. reader.html loads both scripts as classic tags (before app.js).
// ---------------------------------------------------------------------------
function testReaderHtmlScriptTags() {
    const html = fs.readFileSync(READER_HTML, "utf8");
    const workerAt = html.indexOf('src="iris-reader/iris-worker.js');
    const readerAt = html.indexOf('src="iris-reader/iris-reader.js');
    const appAt = html.indexOf('src="app.js');
    assert.ok(workerAt > 0, "reader.html loads iris-worker.js");
    assert.ok(readerAt > workerAt, "reader.html loads iris-reader.js after the worker");
    assert.ok(appAt > readerAt, "app.js still loads last");
    // Classic script tags: no type=module, no import() in the html.
    assert.ok(!/type="module"/.test(html), "reader.html stays classic scripts");
    assert.ok(!/\bimport\s*\(/.test(html), "no dynamic import in reader.html");
    console.log("test: reader.html loads the iris reader as classic script tags: ok");
}

// ---------------------------------------------------------------------------
// 6. The real ocr.js bridge path ( FAIL rework): spawnIrisWorker in
// src/renderer/ocr.js must accept the exact value the main iris:wasm
// handler returns over IPC - a plain ArrayBuffer, which has no .length
// property - and must refuse it cleanly if it ever starts checking .length
// instead of byteLength. Drives the real bridge path (no TEST_HARNESS
// stub): classic-script IrisReader + a stub bridge that returns an
// ArrayBuffer built the same way buildIrisWasmBytes() builds it.
// ---------------------------------------------------------------------------
function sliceSpawnIrisWorker(ocrSrc) {
    const at = ocrSrc.indexOf("async function spawnIrisWorker()");
    assert.ok(at > 0, "ocr.js has spawnIrisWorker");
    // Slice from the function header through its closing brace: the function
    // body sits at 4-space indent, its close at 2 spaces ("\n }").
    const endAt = ocrSrc.indexOf("\n  }", at);
    assert.ok(endAt > at, "spawnIrisWorker has a closing brace");
    return ocrSrc.slice(at, endAt + 4);
}

async function testOcrSpawnIrisWorkerBridgePath() {
    const ocrSrc = fs.readFileSync(path.join(REPO, "src", "renderer", "ocr.js"), "utf8");
    const slice = sliceSpawnIrisWorker(ocrSrc);
    // The guard must check the byte length, not .length (ArrayBuffer has none).
    const guardAt = slice.indexOf("getIrisWasm returned no wasm bytes");
    assert.ok(guardAt > 0, "spawnIrisWorker guards empty wasm bytes");
    const guardLine = slice.slice(slice.lastIndexOf("if (", guardAt), slice.indexOf("\n", guardAt));
    assert.ok(/byteLength/.test(guardLine), "the empty-bytes guard checks byteLength, not .length: " + guardLine.trim());
    assert.ok(!/wasmBytes\.length/.test(guardLine), "the guard does not use .length: " + guardLine.trim());

    // The real classic-script sandbox, but the bridge returns an ArrayBuffer:
    // exactly what ipcRenderer.invoke("iris:wasm") delivers after structured
    // clone of buildIrisWasmBytes()'s plain ArrayBuffer.
    const fakeWasm = Buffer.from("fake-iris-wasm-bytes-0123456789");
    const arrayBuffer = fakeWasm.buffer.slice(fakeWasm.byteOffset, fakeWasm.byteOffset + fakeWasm.byteLength);
    assert.strictEqual(typeof arrayBuffer.byteLength, "number", "fixture is an ArrayBuffer with byteLength");
    assert.strictEqual(arrayBuffer.length, undefined, "ArrayBuffer has no .length property");
    const { sandbox, stub } = loadClassicScripts({ bytes: arrayBuffer });

    // Minimal host stubs ocr.js needs around spawnIrisWorker.
    sandbox.readerOpts = {};
    sandbox.irisWorker = null;
    sandbox.TEST_HARNESS = false; // real path: the TEST_HARNESS stub seam stays off
    sandbox.window.sentryOverlay.getIrisWasm = async () => arrayBuffer;
    vm.runInContext(slice, sandbox, { filename: "ocr-spawnIrisWorker-slice.js" });

    // Drive the real bridge path: no TEST_HARNESS, no createIrisWorker stub.
    const iw = await vm.runInContext("spawnIrisWorker()", sandbox);
    assert.ok(iw && iw.running === true, "spawnIrisWorker started the real IrisReader from the bridge bytes");
    assert.deepStrictEqual(
        Array.from(stub.calls.compile[0]),
        Array.from(new Uint8Array(fakeWasm)),
        "the reader compiled exactly the bridge ArrayBuffer bytes"
    );
    // And the sandbox still refuses a genuinely empty payload.
    sandbox.irisWorker = null;
    sandbox.window.sentryOverlay.getIrisWasm = async () => new ArrayBuffer(0);
    await assert.rejects(
        () => vm.runInContext("spawnIrisWorker()", sandbox),
        (err) => /no wasm bytes/.test(err.message),
        "an empty ArrayBuffer is refused with the clear error"
    );
    // Source-level guard: the real file must keep the byteLength check.
    assert.ok(/wasmBytes\.byteLength/.test(slice), "the shipped spawnIrisWorker slice checks byteLength");
    console.log("test: ocr.js spawnIrisWorker accepts the real ArrayBuffer bridge path (byteLength, not .length): ok");
}

(async () => {
    await testClassicScriptLoad();
    await testNodeRequirePaths();
    await testMainHandlerIgnoresArguments();
    testPreloadBridge();
    testReaderHtmlScriptTags();
    await testOcrSpawnIrisWorkerBridgePath();
    console.log("all iris browser-load tests passed");
    console.log("# done test_iris_browser_load.js");
})().catch((err) => {
    console.error("iris browser-load tests FAILED:", err);
    process.exitCode = 1;
});
