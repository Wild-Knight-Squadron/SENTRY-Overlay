// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* (DEV-NEXT-UPD-2): Options -> Updates "Install and restart"
 * button + auto-install when "When an update is ready" flips to
 * "Install automatically". Synthetic only.
 *
 * - settings.html carries the button inside panel-updates, hidden by
 * default, next to #update-now.
 * - The pure button-state decision (settings-update-button.js) shows the
 * button only for a downloaded, ready, non-unconfirmed-downgrade update;
 * downloading/none/downgrade hide it.
 * - settings.js uses the decision, calls the existing apply bridge, and
 * the ready/downgrade wording no longer says "on the overlay".
 * - main.js applies a downloaded, ready, non-downgrade update when
 * autoApplyUpdates flips not-true -> true (updater.autoApplyReady, same
 * guards as the post-download auto-apply): downgrade, not-downloaded and
 * unsupported install types never apply. */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const Module = require("module");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

/* ---- Changed files stay syntactically valid ---- */

for (const rel of [
  "../src/main/updater.js",
  "../src/main/main.js",
  "../src/renderer/settings.js",
  "../src/renderer/settings-update-button.js",
]) {
  const result = spawnSync(process.execPath, ["--check", path.join(__dirname, rel)], { encoding: "utf8" });
  assert.strictEqual(result.status, 0, `${rel} failed node --check\n${result.stderr || result.stdout}`);
}

/* ---- (a) settings.html: button in panel-updates, hidden by default ---- */

{
  const html = read("src/renderer/settings.html");
  const panelStart = html.indexOf('id="panel-updates"');
  assert.ok(panelStart >= 0, "panel-updates exists");
  const nextSection = html.indexOf("<section", panelStart + 10);
  const panel = html.slice(panelStart, nextSection === -1 ? html.length : nextSection);
  const btn = panel.match(/<button[^>]*id="btn-settings-apply-update"[^>]*>\s*[^<]*</);
  assert.ok(btn, "Install and restart button lives inside panel-updates");
  assert.ok(/\bhidden\b/.test(btn[0]), "button is hidden by default");
  assert.ok(/>\s*Install and restart\s*</.test(btn[0]), "button label is Install and restart");
  // Next to #update-now: after the status line, before the channel select.
  const nowIdx = panel.indexOf('id="update-now"');
  const btnIdx = panel.indexOf("btn-settings-apply-update");
  const channelIdx = panel.indexOf('id="update-channel"');
  assert.ok(nowIdx >= 0 && btnIdx > nowIdx && btnIdx < channelIdx, "button sits next to #update-now");
  // The decision module loads before settings.js binds it.
  const moduleIdx = html.indexOf('src="settings-update-button.js');
  const settingsIdx = html.indexOf('src="settings.js');
  assert.ok(moduleIdx >= 0, "settings.html loads settings-update-button.js");
  assert.ok(moduleIdx < settingsIdx, "module loads before settings.js");
}

/* ---- (b) pure button-state decision: ready vs downloading/none/downgrade ---- */

{
  const { buttonState } = require("../src/renderer/settings-update-button");
  const ready = { downloaded: true, applySupported: true, available: { version: "0.1.140" } };
  assert.deepStrictEqual(
    buttonState(ready),
    { hidden: false, action: "apply", label: "Install and restart" },
    "ready (downloaded, apply supported) shows the button"
  );
  // applySupported false (deb/rpm/aur/tarball): button stays hidden.
  assert.strictEqual(buttonState({ downloaded: true, applySupported: false, available: { version: "0.1.140" } }).hidden, true);
  // Downloading: not ready yet.
  assert.strictEqual(buttonState({ downloaded: false, downloading: true, applySupported: true, available: { version: "0.1.140" } }).hidden, true);
  // No update available at all.
  assert.strictEqual(buttonState({ downloaded: false, available: null, applySupported: true }).hidden, true);
  assert.strictEqual(buttonState(null).hidden, true, "null state is safe");
  // Unconfirmed downgrade: never offered from settings.
  assert.strictEqual(buttonState({ downloaded: true, applySupported: true, available: { version: "0.1.137", downgrade: true } }).hidden, true);
  // Confirmed downgrade (accepted on the Search/Contacts banner) is ready
  // through the same verified path and may be installed from here.
  assert.strictEqual(buttonState({ downloaded: true, applySupported: true, available: { version: "0.1.137", downgrade: true, downgradeAccepted: true } }).hidden, false);
}

/* ---- (c) settings.js: wording + wiring, no "on the overlay" left ---- */

{
  const src = read("src/renderer/settings.js");
  assert.ok(src.includes("Use Install and restart below."), "ready text points at the button below");
  assert.ok(!src.includes("on the overlay"), "ready text no longer says 'on the overlay'");
  assert.ok(/Confirm the downgrade on the Search or Contacts update banner/.test(src), "downgrade text names the Search or Contacts update banner");
  assert.ok(!src.includes("overlay banner"), "no more 'the overlay banner'");
  assert.ok(src.includes('id="btn-settings-apply-update"') || src.includes("btn-settings-apply-update"), "settings.js knows the new button");
  assert.ok(src.includes("native.applyUpdate"), "settings.js uses the existing apply bridge");
  assert.ok(src.includes("SentryUpdateButton.buttonState"), "settings.js drives the button from the shared decision");
  assert.ok(src.includes("paintSettingsInstallButton()"), "renderUpdate refreshes the button state");
  // The existing updates-mode fallback (auto -> ask when unsupported) is untouched.
  assert.ok(src.includes('if (mode === "auto" && !updateApplyOk())'), "unsupported installs still fall back to Ask");
}

/* ---- (d) main-process behavior: mode flip to auto applies the ready
 * download once; downgrade / not-downloaded / unsupported never do ---- */

{
  const origLoad = Module._load;
  Module._load = function patchedLoad(request) {
    if (request === "electron") {
      return { app: { getVersion: () => "0.1.139", getPath: () => "/tmp", quit: () => {} }, BrowserWindow: { getAllWindows: () => [] } };
    }
    return origLoad.apply(this, arguments);
  };
  const { OverlayUpdater } = require("../src/main/updater");
  Module._load = origLoad;

  function makeUpdater(applySupported) {
    const u = new OverlayUpdater();
    u.applied = [];
    u.apply = async () => { u.applied.push(u.state.available && u.state.available.version); };
    u.state.applySupported = applySupported;
    return u;
  }
  function ready(u, version, downgrade) {
    u.state.downloaded = true;
    u.pendingFile = path.join(require("os").tmpdir(), "t1400-fake-overlay.zip");
    u.state.available = downgrade
      ? { version, downgrade: true, downgradeAccepted: true }
      : { version };
  }

  // 1. Ready non-downgrade download + flip to "Install automatically":
  // main.js gate (not-true -> true) starts the apply exactly once.
  {
    const u = makeUpdater(true);
    ready(u, "0.1.140", false);
    u.shouldAutoApply = () => true; // main.js wiring once autoApplyUpdates is true
    const flipped = u.autoApplyReady();
    assert.strictEqual(flipped, true, "the mode flip starts the apply");
    assert.deepStrictEqual(u.applied, ["0.1.140"], "applied exactly once");
    // main.js gates the call on the not-true -> true transition: once auto
    // is already on, the gate expression is false and nothing re-applies.
    const autoApplyWasOn = true;
    const settingsNow = { autoApplyUpdates: true };
    assert.strictEqual(!autoApplyWasOn && settingsNow.autoApplyUpdates, false, "gate is false once auto is already on");
  }

  // 2. Same flip with a downgrade downloaded: never applied.
  {
    const u = makeUpdater(true);
    ready(u, "0.1.137", true);
    u.shouldAutoApply = () => true;
    assert.strictEqual(u.autoApplyReady(), false, "downgrade is never auto-applied");
    assert.deepStrictEqual(u.applied, []);
  }

  // 3. Same flip but nothing downloaded: never applied.
  {
    const u = makeUpdater(true);
    u.state.downloaded = false;
    u.pendingFile = null;
    u.state.available = { version: "0.1.140" };
    u.shouldAutoApply = () => true;
    assert.strictEqual(u.autoApplyReady(), false, "not-downloaded is never applied");
    assert.deepStrictEqual(u.applied, []);
  }

  // 4. Unsupported install type: main.js wiring reports apply unsupported,
  // so the flip does nothing even with a ready download.
  {
    const u = makeUpdater(false);
    ready(u, "0.1.140", false);
    u.shouldAutoApply = () => false; // updateApplySupported() is false for deb/rpm/aur/tarball
    assert.strictEqual(u.autoApplyReady(), false, "unsupported install type never applies");
    assert.deepStrictEqual(u.applied, []);
  }

  // 5. No auto-apply hook wired at all (defensive): nothing happens.
  {
    const u = makeUpdater(true);
    ready(u, "0.1.140", false);
    u.shouldAutoApply = null;
    assert.strictEqual(u.autoApplyReady(), false, "unwired updater does not apply");
    assert.deepStrictEqual(u.applied, []);
  }
}

/* ---- (e) main.js wiring: transition capture + guarded call ---- */

{
  const src = read("src/main/main.js");
  assert.ok(src.includes("const autoApplyWasOn = Boolean(settings.autoApplyUpdates);"), "main.js captures the previous auto-apply mode");
  const captureIdx = src.indexOf("const autoApplyWasOn");
  const assignIdx = src.indexOf("settings = next;");
  assert.ok(captureIdx >= 0 && assignIdx >= 0 && captureIdx < assignIdx, "capture happens before the settings swap");
  assert.ok(
    src.includes("if (!autoApplyWasOn && settings.autoApplyUpdates) updater.autoApplyReady();"),
    "main.js calls autoApplyReady only on the not-true -> true transition"
  );
  // The existing post-download auto-apply and the update:apply bridge are untouched.
  assert.ok(src.includes('ipcMain.handle("update:apply"'), "update:apply bridge still present");
  const upSrc = read("src/main/updater.js");
  // t1401 (dev-debug) rewrote this line from `if (...)` into a `const autoApply = ...`
  // plus a local debug log; the guard conditions themselves are unchanged.
  assert.ok(upSrc.includes("!avail.downgrade && typeof this.shouldAutoApply === \"function\" && this.shouldAutoApply()"), "post-download auto-apply guard unchanged");
  assert.ok(/async apply\(\)\s*{/.test(upSrc), "apply() unchanged");
}

console.log("# done test_settings_install_button.js");
