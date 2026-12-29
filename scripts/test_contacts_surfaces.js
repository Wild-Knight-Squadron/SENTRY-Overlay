// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const ContactModel = require("../src/renderer/contact-model");

const contactsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.html"), "utf8");
const contactsJs = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.js"), "utf8");
const settingsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
const settingsJs = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.js"), "utf8");
const previewHud = fs.readFileSync(path.join(__dirname, "../src/renderer/preview-hud.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../src/renderer/styles.css"), "utf8");
const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
const windowPolicy = fs.readFileSync(path.join(__dirname, "../src/main/window-policy.js"), "utf8");

{
  const classicViewStart = contactsHtml.indexOf('id="contacts-view"');
  assert.ok(classicViewStart > 0, "classic View select exists");
  const classicView = contactsHtml.slice(classicViewStart, contactsHtml.indexOf("</select>", classicViewStart));
  const overlayViewStart = contactsHtml.indexOf('id="hud-contacts-view"');
  assert.ok(overlayViewStart > 0, "Overlay View select exists");
  const overlayView = contactsHtml.slice(overlayViewStart, contactsHtml.indexOf("</select>", overlayViewStart));
  assert.ok(classicView.includes('value="combined"'));
  assert.ok(classicView.includes('value="split-v"'));
  assert.ok(classicView.includes('value="split-h"'));
  assert.ok(classicView.includes('value="players"'));
  assert.ok(classicView.includes('value="ships"'));
  assert.ok(!classicView.includes("windows"), "classic View is in-window, not a-window-for-each");
  assert.ok(overlayView.includes('value="combined"'));
  assert.ok(overlayView.includes('value="players"'));
  assert.ok(overlayView.includes('value="ships"'));
  assert.ok(!overlayView.includes("windows"), "Overlay no longer has a-window-for-each");
  assert.ok(overlayView.includes(">Combined<"), "Overlay View label is Combined");
}

{
  assert.ok(contactsHtml.includes('id="btn-close"'), "classic Close × is present and in the titlebar");
  assert.ok(!/id="btn-interact"/.test(contactsHtml), "classic titlebar has no Interact chip");
  assert.ok(contactsHtml.includes('id="hud-overlay-chip"'), "Overlay HUD has Overlay toggle");
  assert.ok(contactsJs.includes("$(\"btn-close\").addEventListener"), "Close × is wired");
  assert.ok(contactsJs.includes("legacy.hidden = true") || contactsJs.includes("el.hidden = true"), "classic chrome hides leftover Interact and the Overlay toggle");
}

{
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("split-v"), "split-v");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("split-h"), "split-h");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("tab"), "combined");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeClassic("windows"), "combined");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeOverlay("split-h"), "combined");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeOverlay("windows"), "combined");
  const mixed = {
    contactsDisplayModeOverlay: "ships",
    contactsDisplayModeClassic: "split-h",
    contactsDisplayMode: "combined",
    contactsLayout: "windows",
  };
  assert.strictEqual(ContactModel.contactsDisplayModeOverlayOf(mixed), "ships");
  assert.strictEqual(ContactModel.contactsDisplayModeClassicOf(mixed), "split-h");
  assert.strictEqual(ContactModel.areaIntelShownInLayout("split-v", "overlay"), false, "Overlay split-v hides Area intel");
  assert.strictEqual(ContactModel.areaIntelShownInLayout("combined", "overlay"), true);
  assert.strictEqual(ContactModel.areaIntelShownInLayout("players", "overlay"), true);
  assert.strictEqual(ContactModel.areaIntelShownInLayout("ships", "overlay"), true);
  assert.strictEqual(ContactModel.areaIntelShownInLayout("split-v", "classic"), true, "classic split-v keeps Area intel");
  assert.strictEqual(ContactModel.areaIntelShownInLayout("split-h", "classic"), true);
  assert.ok(ContactModel.bothPanesVisible("split-v"), "saved split-v still shows both panes");
  assert.strictEqual(ContactModel.normalizeContactsDisplayModeOverlay("split-v"), "split-v", "saved Overlay split-v still loads");
}

{
  assert.ok(contactsJs.includes("await persist({ contactsDisplayModeClassic })"), "classic View writes classic setting only");
  assert.ok(contactsJs.includes("await persist({ contactsDisplayModeOverlay })"), "Overlay View writes overlay setting only");
  assert.ok(settingsJs.includes("contactsDisplayModeOverlay"), "Options Overlay control uses Overlay setting");
  assert.ok(settingsJs.includes("contactsDisplayModeClassic"), "Options classic control uses classic setting");
  assert.ok(settingsHtml.includes('id="contacts-layout-overlay"'));
  assert.ok(settingsHtml.includes('id="contacts-layout-classic"'));
  assert.ok(mainJs.includes("rewriteRetiredContactsDisplayModes"), "saved windows view migrates on load");
  assert.ok(mainJs.includes("patch.contactsDisplayModeClassic"), "classic patch does not clobber Overlay");
  assert.ok(mainJs.includes("patch.contactsDisplayModeOverlay"), "overlay patch does not clobber classic");
}

{
  assert.ok(previewHud.includes("function isClassicSurface"), "preview HUD detects classic surfaces");
  assert.ok(!previewHud.includes("const preview = true"), "do not force hud-preview onto classic BrowserWindows");
  assert.ok(css.includes("body.hud-preview:not(.hud-embed):not(.contacts-classic) .titlebar"), "hud-preview must not hide classic titlebar");
  assert.ok(css.includes("body.contacts-classic .titlebar"), "classic titlebar stays visible");
  assert.ok(mainJs.includes("classicWindowChromeOpts"), "classic contacts use desktop chrome, not glass overlayChromeOpts");
  assert.ok(mainJs.includes('classic: "1"'), "classic contacts load with classic=1");
  assert.ok(windowPolicy.includes("clickThroughTargetKinds"), "policy owns click-through targets");
  assert.ok(mainJs.includes("WindowPolicy.clickThroughTargetKinds"), "classic windows are never click-through");
}

{
  assert.ok(contactsHtml.includes('id="area-intel"'), "Area intel markup stays for other layouts");
  assert.ok(contactsJs.includes("areaIntelShownInLayout"), "Overlay split-v consults the layout helper");
  assert.ok(contactsJs.includes("hideAreaIntelIfNeeded"), "applyLayout hides Area intel in Overlay split-v");
  assert.ok(contactsJs.includes("if (!areaIntelAllowed())"), "render skips painting Area intel when hidden");
  assert.ok(fs.readFileSync(path.join(__dirname, "../src/main/area-intel.js"), "utf8").includes("createAreaIntel"), "collection stays");
  assert.ok(fs.readFileSync(path.join(__dirname, "../src/main/contacts.js"), "utf8").includes("areaIntel:"), "contact-book snapshot stays");
  assert.ok(!/areaIntelOpen|areaIntelEnabled|areaIntelLayout/.test(contactsJs + mainJs), "no saved Area intel setting to migrate");
}

console.log("contacts surface tests passed");
console.log("# done test_contacts_surfaces.js");
