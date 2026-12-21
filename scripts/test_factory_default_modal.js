// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// OPT-138-24 (ticket 1096): the "Factory default" modal acceptance tests.
// The modal lists exactly the plan's items (only those that exist), the
// confirm button stays disabled until the exact case-sensitive text is
// typed, Cancel is the default focus, Esc closes without running anything,
// a missing item (exists:false) is not listed, and the error path shows the
// message without claiming success. String/DOM stub only: no Electron.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const FDM = require("../src/renderer/factory-default-modal");

function makeEl(id) {
  return {
    id,
    hidden: false,
    disabled: false,
    value: "",
    innerHTML: "",
    textContent: "",
    _listeners: {},
    _focused: false,
    addEventListener(type, fn) {
      (this._listeners[type] = this._listeners[type] || []).push(fn);
    },
    fire(type, event) {
      (this._listeners[type] || []).forEach((fn) => fn(event || {}));
    },
    focus() { this._focused = true; },
  };
}

function makeDoc(els) {
  return {
    _docListeners: {},
    activeElement: null,
    getElementById(id) { return els[id] || null; },
    addEventListener(type, fn) {
      (this._docListeners[type] = this._docListeners[type] || []).push(fn);
    },
    fireDoc(type, event) {
      (this._docListeners[type] || []).forEach((fn) => fn(event || {}));
    },
  };
}

// Load the pure module plus the factory-default block of settings.js into a
// vm sandbox with a stub DOM and native bridge. Returns the sandbox and the
// element map.
function loadSandbox(native, els) {
  const doc = makeDoc(els);
  const sandbox = { window: {}, document: doc, console, setTimeout, clearTimeout, Promise, native };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const moduleSrc = fs.readFileSync(path.join(root, "src/renderer/factory-default-modal.js"), "utf8");
  vm.runInContext(moduleSrc, sandbox);
  const settingsSrc = fs.readFileSync(path.join(root, "src/renderer/settings.js"), "utf8");
  const start = settingsSrc.indexOf("// OPT-138-24 (ticket 1096): the \"Factory default\" modal");
  const end = settingsSrc.indexOf("function onFieldClick(event) {");
  assert.ok(start >= 0 && end > start, "factory-default block found in settings.js");
  const block = settingsSrc.slice(start, end);
  vm.runInContext(
    block + "\nthis.fdEl = fdEl; this.fdIsOpen = fdIsOpen; this.openFactoryDefault = openFactoryDefault;" +
    " this.closeFactoryDefault = closeFactoryDefault; this.runFactoryDefaultConfirm = runFactoryDefaultConfirm;" +
    " this.bindFactoryDefault = bindFactoryDefault; this.fdSyncEraseButton = fdSyncEraseButton;",
    sandbox,
  );
  return { sandbox, doc };
}

function freshEls() {
  const els = {
    "factory-default-modal": makeEl("factory-default-modal"),
    "fd-modal-body": makeEl("fd-modal-body"),
    "fd-modal-status": makeEl("fd-modal-status"),
    "fd-confirm-input": makeEl("fd-confirm-input"),
    "fd-btn-erase": makeEl("fd-btn-erase"),
    "fd-btn-cancel": makeEl("fd-btn-cancel"),
    "btn-factory-default": makeEl("btn-factory-default"),
  };
  els["factory-default-modal"].hidden = true;
  return els;
}

const tick = () => Promise.resolve().then(() => Promise.resolve());

async function main() {
  // ─── the module shape ───

  assert.strictEqual(typeof FDM.buildModalContent, "function", "buildModalContent exported");
  assert.strictEqual(typeof FDM.confirmReady, "function", "confirmReady exported");
  assert.strictEqual(typeof FDM.runResultView, "function", "runResultView exported");
  assert.strictEqual(FDM.CONFIRM_STRING, "FACTORY DEFAULT", "confirm string is FACTORY DEFAULT");

  // ─── buildModalContent lists exactly the plan's existing items ───

  {
    const plan = {
      delete: [
        { rel: "settings.json", label: "Your Overlay settings", bytes: 2048, exists: true },
        { rel: "contacts.json", label: "Contacts you have seen", bytes: 512, exists: true },
        { rel: "gamelog-progress.json", label: "Game.log reading progress", bytes: 0, exists: false },
      ],
      keep: ["Star Citizen files and Game.log", "The installed Overlay program"],
    };
    const content = FDM.buildModalContent(plan);
    assert.strictEqual(content.heading, "Erase everything and restart?", "heading matches the ticket");
    assert.strictEqual(content.deleteNote, "This will delete:", "delete note matches the ticket");
    assert.strictEqual(content.keepNote, "This will NOT change:", "keep note matches the ticket");
    assert.ok(content.afterNote.includes("restarts"), "after note mentions the restart");
    assert.ok(content.afterNote.includes("signed out"), "after note mentions signing out");
    assert.ok(content.afterNote.includes("first-run defaults"), "after note mentions first-run defaults");

    assert.strictEqual(content.deleteCount, 2, "only existing items counted");
    assert.ok(content.deleteItemsHtml.includes("Your Overlay settings"), "existing item listed");
    assert.ok(content.deleteItemsHtml.includes("Contacts you have seen"), "existing item listed");
    assert.ok(!content.deleteItemsHtml.includes("Game.log reading progress"), "missing item not listed");
    assert.ok(content.deleteItemsHtml.includes("2 KB"), "size formatted");
    assert.ok(content.deleteItemsHtml.includes("512 B"), "size formatted");

    assert.strictEqual(content.keepCount, 2, "keep items counted");
    assert.ok(content.keepItemsHtml.includes("Star Citizen files and Game.log"), "keep item listed");
    assert.ok(content.keepItemsHtml.includes("The installed Overlay program"), "keep item listed");
  }

  // ─── a missing item (exists:false) is not listed ───

  {
    const plan = {
      delete: [{ rel: "settings.json", label: "Settings", bytes: 100, exists: false }],
      keep: [],
    };
    const content = FDM.buildModalContent(plan);
    assert.strictEqual(content.deleteCount, 0, "no existing items");
    assert.strictEqual(content.hasDeleteItems, false, "hasDeleteItems false");
    assert.strictEqual(content.deleteItemsHtml, "", "no delete HTML for a missing item");
  }

  // ─── the confirm gate is case sensitive and exact ───

  assert.strictEqual(FDM.confirmReady("FACTORY DEFAULT"), true, "exact string ready");
  assert.strictEqual(FDM.confirmReady("factory default"), false, "lowercase not ready");
  assert.strictEqual(FDM.confirmReady("Factory Default"), false, "mixed case not ready");
  assert.strictEqual(FDM.confirmReady(" FACTORY DEFAULT "), false, "padded not ready");
  assert.strictEqual(FDM.confirmReady("FACTORY  DEFAULT"), false, "double space not ready");
  assert.strictEqual(FDM.confirmReady(""), false, "empty not ready");
  assert.strictEqual(FDM.confirmReady(null), false, "null not ready");
  assert.strictEqual(FDM.confirmReady(undefined), false, "undefined not ready");

  // ─── runResultView: ok shows Restarting; error shows the message ───

  {
    const okView = FDM.runResultView({ ok: true, deleted: ["settings.json"] });
    assert.strictEqual(okView.ok, true, "ok view is ok");
    assert.strictEqual(okView.message, "Restarting...", "ok shows Restarting...");
    assert.deepStrictEqual(okView.deleted, ["settings.json"], "deleted carried");

    const errView = FDM.runResultView({ ok: false, error: "disk full", deleted: ["contacts.json"] });
    assert.strictEqual(errView.ok, false, "error view is not ok");
    assert.ok(errView.message.includes("disk full"), "error message shown");
    assert.ok(errView.message.includes("contacts.json"), "deleted items shown on error");
    assert.ok(!errView.message.includes("Restarting"), "error does not claim success");

    const errNoDelete = FDM.runResultView({ ok: false, error: "refused" });
    assert.strictEqual(errNoDelete.ok, false, "error without deletes is not ok");
    assert.ok(errNoDelete.message.includes("refused"), "error message shown");
    assert.deepStrictEqual(errNoDelete.deleted, [], "no deleted items");

    const junk = FDM.runResultView(null);
    assert.strictEqual(junk.ok, false, "junk result is not ok");
    assert.ok(junk.message.length > 0, "junk result still has a message");
  }

  // ─── formatBytes ───

  assert.strictEqual(FDM.formatBytes(0), "0 B", "zero bytes");
  assert.strictEqual(FDM.formatBytes(512), "512 B", "bytes under 1 KB");
  assert.strictEqual(FDM.formatBytes(2048), "2 KB", "2 KB");
  assert.strictEqual(FDM.formatBytes(1536), "1.5 KB", "1.5 KB");
  assert.strictEqual(FDM.formatBytes(1048576), "1 MB", "1 MB");
  assert.strictEqual(FDM.formatBytes(-5), "0 B", "negative treated as zero");
  assert.strictEqual(FDM.formatBytes(null), "0 B", "null treated as zero");

  // ─── the modal markup in settings.html ───

  {
    const html = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
    assert.ok(html.includes("id=\"factory-default-modal\""), "modal element present");
    assert.ok(html.includes("role=\"dialog\""), "modal has role dialog");
    assert.ok(html.includes("aria-modal=\"true\""), "modal is aria-modal");
    assert.ok(html.includes("id=\"btn-factory-default\""), "open button present");
    assert.ok(html.includes(">Factory default...<"), "open button label");
    assert.ok(html.includes("id=\"fd-confirm-input\""), "confirm input present");
    assert.ok(html.includes("id=\"fd-btn-erase\""), "erase button present");
    assert.ok(html.includes(">Erase and restart<"), "erase button label");
    assert.ok(html.includes("id=\"fd-btn-cancel\""), "cancel button present");
    assert.ok(html.includes(">Cancel<"), "cancel button label");
    assert.ok(html.includes("Erases all Overlay settings and local data on this computer and restarts the Overlay as if freshly installed."), "one-sentence warning present");
    const eraseStart = html.indexOf("id=\"fd-btn-erase\"");
    const eraseTag = html.slice(eraseStart, html.indexOf(">", eraseStart));
    assert.ok(eraseTag.includes("disabled"), "erase button starts disabled");
  }

  // ─── settings.js wires the modal ───

  {
    const js = fs.readFileSync(path.join(root, "src/renderer/settings.js"), "utf8");
    assert.ok(js.includes("function bindFactoryDefault"), "bindFactoryDefault defined");
    assert.ok(js.includes("factoryResetPlan"), "settings.js calls factoryResetPlan");
    assert.ok(js.includes("factoryResetRun"), "settings.js calls factoryResetRun");
    assert.ok(js.includes("FactoryDefaultModal"), "settings.js uses the FactoryDefaultModal module");
    assert.ok(js.includes("btn-factory-default"), "settings.js binds the open button");
    assert.ok(js.includes("fd-confirm-input"), "settings.js reads the confirm input");
    assert.ok(js.includes("fd-btn-erase"), "settings.js binds the erase button");
    assert.ok(js.includes("fd-btn-cancel"), "settings.js binds the cancel button");
    assert.ok(/cancel\.focus\(\)/.test(js), "Cancel receives focus on open");
    assert.ok(/event\.key === "Escape"/.test(js), "Esc handler present");
    assert.ok(/closeFactoryDefault\(\)/.test(js), "Esc calls closeFactoryDefault");
    assert.ok(js.includes("confirmReady"), "settings.js uses confirmReady");
    assert.ok(js.includes("runResultView"), "settings.js maps the run result");
  }

  // ─── behaviour: open -> plan -> type -> confirm -> run (DOM stub) ───

  {
    const els = freshEls();
    const planCalls = { count: 0 };
    const runCalls = { count: 0, confirm: "" };
    const plan = {
      delete: [
        { rel: "settings.json", label: "Your Overlay settings", bytes: 2048, exists: true },
        { rel: "parsepack", label: "Downloaded game-rule cache", bytes: 0, exists: false },
      ],
      keep: ["Star Citizen files and Game.log"],
    };
    const native = {
      factoryResetPlan: async () => { planCalls.count += 1; return plan; },
      factoryResetRun: async (confirm) => {
        runCalls.count += 1;
        runCalls.confirm = confirm;
        return { ok: true, deleted: ["settings.json"] };
      },
    };
    const { sandbox, doc } = loadSandbox(native, els);
    sandbox.bindFactoryDefault();

    els["btn-factory-default"].fire("click");
    await tick();
    assert.strictEqual(planCalls.count, 1, "factoryResetPlan called once on open");
    assert.strictEqual(els["factory-default-modal"].hidden, false, "modal opened");
    assert.strictEqual(els["fd-btn-cancel"]._focused, true, "Cancel is the default focus");

    const body = els["fd-modal-body"].innerHTML;
    assert.ok(body.includes("Your Overlay settings"), "existing item listed");
    assert.ok(!body.includes("Downloaded game-rule cache"), "missing item not listed");
    assert.ok(body.includes("Star Citizen files and Game.log"), "keep item listed");
    assert.strictEqual(els["fd-btn-erase"].disabled, true, "erase disabled before typing");

    els["fd-confirm-input"].value = "factory default";
    els["fd-confirm-input"].fire("input");
    assert.strictEqual(els["fd-btn-erase"].disabled, true, "erase still disabled on wrong case");

    els["fd-confirm-input"].value = "FACTORY DEFAULT";
    els["fd-confirm-input"].fire("input");
    assert.strictEqual(els["fd-btn-erase"].disabled, false, "erase enabled on exact text");

    // Esc closes without running.
    doc.fireDoc("keydown", { key: "Escape", preventDefault() {} });
    assert.strictEqual(els["factory-default-modal"].hidden, true, "Esc closed the modal");
    assert.strictEqual(runCalls.count, 0, "Esc did not run the reset");

    // Reopen, type, confirm: run is called with the exact string.
    els["btn-factory-default"].fire("click");
    await tick();
    els["fd-confirm-input"].value = "FACTORY DEFAULT";
    els["fd-confirm-input"].fire("input");
    els["fd-btn-erase"].fire("click");
    await tick();
    assert.strictEqual(runCalls.count, 1, "factoryResetRun called once on confirm");
    assert.strictEqual(runCalls.confirm, "FACTORY DEFAULT", "run got the exact confirm string");
    assert.ok(els["fd-modal-status"].textContent.includes("Restarting"), "status shows Restarting...");
  }

  // ─── behaviour: the error path shows the message, not success ───

  {
    const els = freshEls();
    const native = {
      factoryResetPlan: async () => ({
        delete: [{ rel: "settings.json", label: "Settings", bytes: 10, exists: true }],
        keep: [],
      }),
      factoryResetRun: async () => ({ ok: false, error: "the disk is full", deleted: [] }),
    };
    const { sandbox } = loadSandbox(native, els);
    sandbox.bindFactoryDefault();

    els["btn-factory-default"].fire("click");
    await tick();
    els["fd-confirm-input"].value = "FACTORY DEFAULT";
    els["fd-confirm-input"].fire("input");
    els["fd-btn-erase"].fire("click");
    await tick();

    const status = els["fd-modal-status"].textContent;
    assert.ok(status.includes("the disk is full"), "error message shown");
    assert.ok(!status.includes("Restarting"), "error does not claim success");
    assert.strictEqual(els["fd-btn-cancel"].disabled, false, "Cancel re-enabled after an error");
  }

  console.log("# done test_factory_default_modal.js");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
