// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  createContactDebugQueue,
  omitContactDebugCrops,
  listContactDebugCrops,
  CONTACT_DEBUG_TTL_MS,
  REPREVIEW_ERROR,
} = require("../src/main/contact-debug-queue");
const Guard = require("../src/main/settings-security");
const { redactContactDebugPackage } = require("../src/main/verbose-tail");

const KEEP = "keep-png-bytes-not-a-secret";
const DROP = "drop-png-bytes-must-not-leave";
const LATER = "later-png-must-not-ride-old-preview";

function queueWithShots(q, handle, pngs) {
  return q.queue({
    handle,
    feedback: "please look",
    log_lines: ["line-one"],
    screenshots: pngs.map((png) => ({ handle, screenshot_png: png, ocr_text: handle })),
  });
}

{
  const queue = createContactDebugQueue({ token: () => "preview-token-1" });
  const row = queueWithShots(queue, "SynthPilotA", [KEEP, DROP]);
  const dropId = row.screenshots[1].id;
  const keepId = row.screenshots[0].id;
  assert.ok(keepId && dropId && keepId !== dropId, "crops get distinct stable ids");
  assert.strictEqual(queue.size(), 1, "queue holds the note");

  const preview = queue.beginPreview();
  assert.strictEqual(preview.token, "preview-token-1");
  assert.strictEqual(preview.crops.length, 2);

  const pending = queue.peek();
  assert.strictEqual(pending.length, 1, "preview does not drain");

  const resolved = queue.resolveUpload({ token: preview.token, removedIds: [dropId] });
  assert.ok(resolved.ok, resolved.error);
  const request = JSON.stringify({ contact_debug: resolved.packages.map((row) => redactContactDebugPackage(row)) });
  assert.ok(request.includes(KEEP), "kept crop reaches the request");
  assert.ok(!request.includes(DROP), "removed crop never reaches the request");
  assert.strictEqual(queue.size(), 1, "failed upload keeps the queue");

  queue.consumeSnapshot(resolved.snapshotIds);
  assert.strictEqual(queue.size(), 0, "successful upload drains snapshot packages");
  assert.deepStrictEqual(queue.peek(), [], "later uploads do not resend drained notes or crops");
}

{
  const queue = createContactDebugQueue({ token: () => "tok-later" });
  queueWithShots(queue, "SynthPilotA", [KEEP]);
  const preview = queue.beginPreview();
  queueWithShots(queue, "SynthPilotB", [LATER]);
  const resolved = queue.resolveUpload({ token: preview.token, removedIds: [] });
  assert.strictEqual(resolved.reason, "queue-changed");
  assert.ok(resolved.repreview);
  assert.ok(!resolved.packages, "changed queue does not send the old snapshot");
  const live = JSON.stringify(queue.peek());
  assert.ok(live.includes(LATER), "crop queued after preview stays in the live queue");
  assert.ok(live.includes(KEEP), "previewed notes stay queued after reject");
}

{
  const queue = createContactDebugQueue({ limit: 2 });
  const a = queueWithShots(queue, "SynthA", ["png-a"]);
  const b = queueWithShots(queue, "SynthB", ["png-b"]);
  const cropB = b.screenshots[0].id;
  const c = queueWithShots(queue, "SynthC", ["png-c"]);
  const cropC = c.screenshots[0].id;
  assert.strictEqual(queue.size(), 2, "cap evicts the oldest package");
  const liveRows = queue.peek();
  const live = JSON.stringify(liveRows);
  assert.ok(!live.includes(a.id), "oldest package is gone");
  assert.ok(live.includes(b.id) && live.includes(c.id), "newer packages keep their ids");
  const liveB = liveRows.find((row) => row.id === b.id);
  assert.strictEqual(liveB.screenshots[0].id, cropB, "eviction does not renumber remaining crop ids");
  const preview = queue.beginPreview();
  const resolved = queue.resolveUpload({ token: preview.token, removedIds: [cropC] });
  assert.ok(resolved.ok, resolved.error);
  const blob = JSON.stringify(resolved.packages);
  assert.ok(blob.includes("png-b"), "stable id omit does not drop the wrong shot after eviction");
  assert.ok(!blob.includes("png-c"), "omitted crop is the one whose id was removed");
  assert.ok(!blob.includes("png-a"), "evicted package is not in the snapshot");
}

{
  let now = 1_000;
  const queue = createContactDebugQueue({ now: () => now, ttlMs: CONTACT_DEBUG_TTL_MS, token: () => "ttl-token" });
  queueWithShots(queue, "SynthPilotA", [KEEP]);
  assert.strictEqual(queue.size(), 1);
  const preview = queue.beginPreview();
  now += CONTACT_DEBUG_TTL_MS + 1;
  const expired = queue.resolveUpload({ token: preview.token, removedIds: [] });
  assert.strictEqual(expired.reason, "expired-token");
  assert.strictEqual(queue.size(), 0, "lazy purge drops notes older than one hour");
  queueWithShots(queue, "SynthPilotB", [KEEP]);
  now += CONTACT_DEBUG_TTL_MS + 1;
  const again = queue.beginPreview();
  assert.strictEqual(again.crops.length, 0, "preview purges expired notes");
}

{
  const queue = createContactDebugQueue({ token: () => "same-token" });
  queueWithShots(queue, "SynthPilotA", [KEEP]);
  const preview = queue.beginPreview();
  assert.strictEqual(queue.resolveUpload({}).reason, "missing-token");
  assert.strictEqual(queue.resolveUpload({ token: "nope", removedIds: [] }).reason, "stale-token");
  const first = queue.resolveUpload({ token: preview.token, removedIds: [] });
  assert.ok(first.ok, first.error);
  const second = queue.resolveUpload({ token: preview.token, removedIds: [] });
  assert.strictEqual(second.reason, "reused-token");
  assert.ok(second.repreview);
  assert.strictEqual(second.error, REPREVIEW_ERROR);
}

{
  const wc = { getURL: () => "file:///x/settings.html", isDestroyed: () => false };
  const other = { getURL: () => "file:///x/hud.html", isDestroyed: () => false };
  const ctx = { hudDrawerName: "settings", hudDrawerView: { webContents: wc }, settingsHtmlUrl: "file:///x/settings.html" };
  assert.ok(Guard.isSettingsUploadSender({ sender: wc }, ctx));
  assert.ok(!Guard.isSettingsUploadSender({ sender: other }, ctx), "HUD sender is refused");
  assert.ok(!Guard.isSettingsUploadSender({ sender: wc }, { hudDrawerName: "search", hudDrawerView: { webContents: wc }, settingsHtmlUrl: "file:///x/settings.html" }));
}

{
  const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  const shared = fs.readFileSync(path.join(__dirname, "../src/main/preload-shared.js"), "utf8");
  const sharedPreload = fs.readFileSync(path.join(__dirname, "../src/main/preload.js"), "utf8");
  const settingsPreload = fs.readFileSync(path.join(__dirname, "../src/main/settings-preload.js"), "utf8");
  const upload = main.slice(main.indexOf('ipcMain.handle("gamelog:upload"'), main.indexOf("ipcMain.handle(\"contacts:open-brief\""));
  assert.ok(/ipcMain\.handle\("gamelog:upload", async \(event, payload\)/.test(upload), "upload handler sees the sender");
  assert.ok(upload.includes("refuseGameLogUploadUnlessSettings(event)"), "upload refuses non-Options senders");
  assert.ok(main.includes("refuseGameLogUploadUnlessSettings(event)"), "preview IPC refuses non-Options senders");
  assert.ok(main.includes('ipcMain.handle("gamelog:begin-upload-preview"'), "preview IPC creates a snapshot token");
  assert.ok(main.includes("settings-preload.js"), "Options drawer uses the settings preload");
  assert.ok(!shared.includes("gamelog:upload"), "shared API does not expose upload");
  assert.ok(!shared.includes("begin-upload-preview"), "shared API does not expose preview");
  assert.ok(!sharedPreload.includes("gamelog:upload"), "shared preload does not expose upload");
  assert.ok(settingsPreload.includes("gamelog:begin-upload-preview"), "settings preload exposes preview");
  assert.ok(settingsPreload.includes("gamelog:upload"), "settings preload exposes upload");
  const resolveAt = upload.indexOf("resolveGameLogUpload");
  const bodyAt = upload.indexOf("contact_debug: contactDebug");
  const consumeAt = upload.indexOf("consumeGameLogUploadSnapshot");
  assert.ok(resolveAt >= 0 && bodyAt > resolveAt, "POST body comes from the preview snapshot");
  assert.ok(!upload.includes("peekContactDebugPackages"), "upload does not read the live queue");
  assert.ok(consumeAt > bodyAt, "snapshot ids drain only after a successful POST");
  const failBlock = upload.slice(upload.indexOf("if (!res.ok)"), upload.indexOf("overlayLogs.consumeGameLogUploadSnapshot"));
  assert.ok(failBlock.includes("return { error:"), "failed upload returns before drain");
  assert.ok(!failBlock.includes("consumeGameLogUploadSnapshot"), "failed upload does not drain");
}

{
  const js = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
  const start = js.slice(js.indexOf("async function startGameLogUpload"), js.indexOf("async function confirmGameLogUpload"));
  assert.ok(start.includes("beginGameLogUploadPreview"), "Options starts a main-owned preview");
  assert.ok(/catch \(err\) \{[\s\S]*Could not load screenshot crops/.test(start), "failed crop list shows an error");
  assert.ok(!/catch \(err\) \{[^}]*sendGameLogUpload/.test(start), "failed crop list does not upload");
  assert.ok(start.includes("preview.token"), "upload requires a preview token");
  assert.ok(js.includes("removedIds"), "confirm sends removed crop ids");
  assert.ok(js.includes("data-remove-crop"), "Options has a remove control per crop");
  assert.ok(html.includes('id="gamelog-crop-preview"'), "Options shows a crop preview");
}

{
  const crops = listContactDebugCrops([{ id: "pkg-1", screenshots: [{ id: "crop-9", screenshot_png: KEEP }] }]);
  assert.strictEqual(crops[0].id, "crop-9");
  const omitted = omitContactDebugCrops(
    [{ id: "pkg-1", screenshots: [{ id: "crop-9", screenshot_png: KEEP }, { id: "crop-10", screenshot_png: DROP }] }],
    ["crop-10"],
  );
  assert.strictEqual(omitted[0].screenshots.length, 1);
  assert.strictEqual(omitted[0].screenshots[0].id, "crop-9");
}

console.log("contact debug snapshot token, stable ids, and TTL ok");
console.log("# done test_contact_debug_upload.js");
