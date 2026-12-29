// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Isolated fake Overlay session for UI screenshots and local review.
 * Enabled only when SENTRY_OVERLAY_UI_FIXTURE=1. Never used in normal runs.
 * Handles and orgs are invented sample data.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const LOCAL_HANDLE = "SynthPilotA";

function enabled() {
  return process.env.SENTRY_OVERLAY_UI_FIXTURE === "1";
}

function captureDir() {
  return String(process.env.SENTRY_OVERLAY_CAPTURE_DIR || "").trim();
}

function prepareApp(app) {
  if (!enabled() || !app) return;
  const dir = process.env.SENTRY_OVERLAY_FIXTURE_DIR
    || path.join(os.tmpdir(), "sentry-overlay-ui-fixture");
  fs.mkdirSync(dir, { recursive: true });
  try { app.setPath("userData", dir); } catch { /* already ready */ }
  try { app.disableHardwareAcceleration(); } catch { /* ignore */ }
  try { app.commandLine.appendSwitch("disable-gpu"); } catch { /* ignore */ }
}

function allEventColumnsOn() {
  return [
    { id: "source", enabled: true },
    { id: "type", enabled: true },
    { id: "time", enabled: true },
    { id: "observed", enabled: true },
  ];
}

function applySettings(settings) {
  if (!settings || typeof settings !== "object") return settings;
  settings.gameLogEnabled = false;
  // Keep the switch on so fixture-seeded shared Events (e.g. SynthKite's ship
  // link) are not wiped by applyIntelStreamLoop(). There is no session
  // token, so IntelGate.intelSharingOn is still false and nothing is polled.
  settings.intelStreamEnabled = true;
  settings.hudEnabled = false;
  settings.scannerEnabled = false;
  settings.opacity = 0.96;
  settings.density = "standard";
  settings.contactsWidth = 920;
  settings.contactsHeight = 580;
  settings.width = 920;
  settings.height = 580;
  settings.contactsDisplayModeOverlay = "players";
  settings.contactsDisplayModeClassic = "players";
  settings.contactsGroupBy = { players: "none", ships: "none" };
  settings.showOrgGroupAvatars = true;
  settings.eventLogColumns = allEventColumnsOn();
  settings.eventLogFilter = "all";
  settings.eventLogColumnFilters = { source: [], type: [], observed: [] };
  settings.eventLogTimeMode = "relative";
  settings.sharerOrgs = {}; // 0.1.138 (ticket 1172): retired book; grouping reads the share grants
  settings.reduceAnimation = true;
  settings.uiFixture = true;
  return settings;
}

function contactEvents(now) {
  const at = Number(now) || Date.now();
  return [
    { type: "local", handle: LOCAL_HANDLE, ts: at - (21 * 60 * 1000) },
    { type: "player", handle: LOCAL_HANDLE, location: "Area18", main_org: "SYNTHNITE", via: "channel-join", ts: at - (20 * 60 * 1000) },
    { type: "party", action: "in", handle: "SynthPilotB", ts: at - (16 * 60 * 1000) },
    { type: "party", action: "in", handle: "SynthNox", ts: at - (14 * 60 * 1000) },
    { type: "party", action: "in", handle: "SynthVela", ts: at - (13 * 60 * 1000) },
    { type: "player", handle: "SynthPilotB", location: "Area18", main_org: "SYNTHNITE", via: "channel-join", ts: at - (15 * 60 * 1000) },
    { type: "player", handle: "SynthNox", location: "Lorville", main_org: "SYNTHNITE", via: "channel-join", ts: at - (12 * 60 * 1000) },
    { type: "player", handle: "SynthVela", location: "PortOlisar", main_org: "SYNTHOOT", via: "channel-join", ts: at - (8 * 60 * 1000) },
    { type: "player", handle: "SynthPilotB", via: "hangar-exit", ts: at - (9 * 60 * 1000) },
    { type: "location", via: "qt-route", handle: LOCAL_HANDLE, location: "Hurston", ts: at - (6 * 60 * 1000) },
    {
      type: "player", handle: "SynthNox", location: "Area18", source: "intel-stream",
      senderHandle: "SynthRookShare", senderOrg: "SYNTHNITE", ts: at - (3 * 60 * 1000),
    },
    { type: "ship", entityId: "900000000001", className: "DRAK_Cutlass_Black", location: "PortOlisar", ts: at - (5 * 60 * 1000) },
    { type: "stow", handle: LOCAL_HANDLE, entityId: "900000000001", shipClass: "DRAK_Cutlass_Black", location: "PortOlisar", ts: at - (4 * 60 * 1000) },
    { type: "ship-nearby", className: "ANVL_Arrow", handle: "SynthHootPilot", entityId: "900000004821", location: "Crusader_OM-3", ts: at - (3.5 * 60 * 1000) },
    {
      type: "associate", handle: "SynthPilotB", entityId: "900000000001",
      className: "DRAK_Cutlass_Black", shipClass: "DRAK_Cutlass_Black",
      source: "intel-stream", senderHandle: "SynthKite", senderOrg: "SYNTHOOT",
      ts: at - (2 * 60 * 1000),
    },
  ];
}

function seed(opts) {
  const o = opts || {};
  const now = Number(o.now) || Date.now();
  const events = contactEvents(now);
  if (o.settings) applySettings(o.settings);
  if (o.contactBook && typeof o.contactBook.ingest === "function") {
    o.contactBook.ingest(events, now);
  }
  if (typeof o.ingestNarrative === "function") {
    o.ingestNarrative(events);
  } else if (o.narrativeBuffer && typeof o.mapEvents === "function") {
    o.narrativeBuffer.push(o.mapEvents(events, {
      localHandle: LOCAL_HANDLE,
    }));
  }
  return events;
}

const MENTION_PAGES = [
  "index.html",
  "contact-window.html",
  "feed-window.html",
  "battle-track.html",
  "ingame-hud.html",
  "reader.html",
];
const FIXTURE_AVATAR_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFUlEQVR4nGNgePqfNDSqYVTD8NUAAE9s5BAAzGe1AAAAAElFTkSuQmCC";

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function scrollEventsTop(view) {
  const wc = view && (view.webContents || view);
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) return;
  try {
    await wc.executeJavaScript(`
      (function () {
        const el = document.getElementById("events-scroll");
        if (el) el.scrollTop = 0;
        return true;
      })()
    `);
  } catch { /* ignore */ }
  await wait(200);
}

async function scrollEventsToSharedLink(view) {
  const wc = view && (view.webContents || view);
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) return false;
  try {
    return await wc.executeJavaScript(`
      (function () {
        const rows = Array.from(document.querySelectorAll("#events-body tr"));
        const hit = rows.find((row) => /linked \\S+ to /i.test(row.textContent || ""));
        const scroll = document.getElementById("events-scroll");
        if (hit && hit.scrollIntoView) hit.scrollIntoView({ block: "center" });
        else if (scroll) scroll.scrollTop = scroll.scrollHeight;
        return {
          hit: Boolean(hit),
          n: rows.length,
          texts: rows.map((row) => String(row.textContent || "").replace(/\\s+/g, " ").trim()).slice(0, 20),
        };
      })()
    `);
  } catch {
    return { hit: false, n: 0, texts: [] };
  }
}

function whenLoaded(target, extraMs) {
  return new Promise((resolve) => {
    const wc = target && (target.webContents || target);
    if (!wc || wc.isDestroyed && wc.isDestroyed()) return resolve();
    const finish = () => setTimeout(resolve, extraMs || 350);
    try {
      if (typeof wc.isLoading === "function" && !wc.isLoading()) return finish();
      wc.once("did-finish-load", finish);
    } catch {
      return finish();
    }
    setTimeout(resolve, 4000);
  });
}

function visibleDataAvatarInfo() {
  return `
    (function () {
      const out = document.querySelector('[data-df-tab="outputs"]');
      if (out && out.click) out.click();
      const imgs = Array.from(document.querySelectorAll("img.df-avatar")).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          src: el.getAttribute("src") || "",
          w: Math.round(r.width),
          h: Math.round(r.height),
          visible: Boolean(el.offsetParent) && r.width >= 8 && r.height >= 8 && el.naturalWidth >= 8,
        };
      });
      const vis = imgs.find((i) => i.visible && i.src.startsWith("data:image/"));
      if (vis && vis.src) {
        const el = document.querySelector("img.df-avatar");
        if (el && el.scrollIntoView) el.scrollIntoView({ block: "center" });
      }
      const remote = Array.from(document.querySelectorAll("img")).some((el) => /^https?:/i.test(el.getAttribute("src") || ""));
      return { imgs, remote, visible: Boolean(vis), nite: /SYNTHNITE/.test(document.body.innerText || "") };
    })()
  `;
}

async function revealDataAvatars(view) {
  const wc = view && (view.webContents || view);
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) return;
  try {
    await wc.executeJavaScript(`
      (function () {
        const out = document.querySelector('[data-df-tab="outputs"]');
        if (out && out.click) out.click();
        return new Promise((resolve) => {
          const start = Date.now();
          const tick = () => {
            const imgs = Array.from(document.querySelectorAll("img.df-avatar"));
            const vis = imgs.find((el) => {
              const r = el.getBoundingClientRect();
              return Boolean(el.offsetParent) && r.width >= 8 && el.naturalWidth >= 8
                && String(el.getAttribute("src") || "").startsWith("data:image/");
            });
            if (vis && vis.scrollIntoView) vis.scrollIntoView({ block: "center" });
            if (vis || Date.now() - start > 2500) return resolve(Boolean(vis));
            setTimeout(tick, 80);
          };
          tick();
        });
      })()
    `);
  } catch { /* ignore */ }
}

async function assertDataAvatars(view) {
  const wc = view && (view.webContents || view);
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) throw new Error("data drawer missing");
  const info = await wc.executeJavaScript(visibleDataAvatarInfo());
  if (!info || info.remote) throw new Error(`data avatars used remote src: ${JSON.stringify(info)}`);
  if (!info.visible) {
    throw new Error(`data avatars not visible as data: images: ${JSON.stringify(info)}`);
  }
}

async function assertPageCsp(view, label) {
  const wc = view && (view.webContents || view);
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) {
    throw new Error(`${label} missing for CSP check`);
  }
  const info = await wc.executeJavaScript(`
    (function () {
      const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
      return {
        csp: meta ? String(meta.getAttribute("content") || "") : "",
        hasApp: Boolean(document.querySelector(".app")),
        overlay: Boolean(window.sentryOverlay),
      };
    })()
  `);
  if (!info || !/default-src 'self'/.test(info.csp) || !info.hasApp) {
    throw new Error(`${label} CSP/render failed: ${JSON.stringify(info)}`);
  }
  return info;
}

async function eventsColumnBoxes(view) {
  const wc = view && (view.webContents || view);
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) {
    throw new Error("events drawer missing");
  }
  return wc.executeJavaScript(`
    (function () {
      const row = document.querySelector("#events-body tr");
      if (!row) return { error: "no rows" };
      const box = (sel) => {
        const el = row.querySelector(sel);
        if (!el) return { missing: true, w: 0, text: "" };
        if (el.hidden) return { hidden: true, w: 0, text: "" };
        const r = el.getBoundingClientRect();
        return { hidden: false, w: Math.round(r.width), text: String(el.textContent || "").trim() };
      };
      const table = document.querySelector(".contacts-table");
      return {
        source: box(".col-source"),
        type: box(".col-type"),
        observed: box(".col-observed"),
        text: box(".col-text"),
        time: box(".col-time"),
        tableW: table ? Math.round(table.getBoundingClientRect().width) : 0,
      };
    })()
  `);
}

function assertVisibleCol(info, name, minW) {
  const col = info && info[name];
  if (!col || col.missing || col.hidden || col.w < minW || !col.text) {
    throw new Error(`events ${name} column collapsed: ${JSON.stringify(info)}`);
  }
}

async function captureTarget(target) {
  if (!target) return null;
  const wc = target.webContents || target;
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) return null;
  await whenLoaded(wc, 450);
  await wait(350);
  return wc.capturePage();
}

async function shot(win, dest, view) {
  const drawer = view && view.webContents && !view.webContents.isDestroyed() ? view : null;
  if (drawer) {
    const overlay = await captureTarget(drawer);
    if (overlay && !overlay.isEmpty() && overlay.getSize().width > 40) {
      fs.writeFileSync(dest, overlay.toPNG());
      return;
    }
  }
  if (!win || win.isDestroyed()) throw new Error(`missing window for ${dest}`);
  const base = await captureTarget(win);
  if (!base) throw new Error(`capture failed for ${dest}`);
  fs.writeFileSync(dest, base.toPNG());
}

async function assertMentionPageLoaded(htmlName) {
  const { BrowserWindow } = require("electron");
  const win = new BrowserWindow({
    width: 720,
    height: 480,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  try {
    await win.loadFile(path.join(__dirname, "..", "renderer", htmlName));
    await wait(250);
    const info = await win.webContents.executeJavaScript(`
      (function () {
        const scripts = Array.from(document.scripts).map((s) => s.getAttribute("src") || "");
        const proxy = scripts.some((s) => s.indexOf("avatar-proxy.js") >= 0);
        const mention = scripts.some((s) => s.indexOf("mention.js") >= 0);
        const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
        const cspText = csp ? String(csp.getAttribute("content") || "") : "";
        const httpsImg = window.SentryMentions && SentryMentions.avatarImg
          ? SentryMentions.avatarImg("https://cdn.robertsspaceindustries.com/static/images/account/avatar_default_big.jpg", "Pax")
          : "";
        const dataImg = window.SentryMentions && SentryMentions.avatarImg
          ? SentryMentions.avatarImg(${JSON.stringify(FIXTURE_AVATAR_DATA_URL)}, "Pax")
          : "";
        return {
          proxy,
          mention,
          hasProxy: Boolean(window.AvatarProxy),
          hasMentions: Boolean(window.SentryMentions),
          https: /https?:/i.test(httpsImg),
          dataOk: /data:image\\/png/.test(dataImg),
          cspHttps: /img-src[^;]*https/.test(cspText),
        };
      })()
    `);
    if (!info || !info.proxy || !info.mention || !info.hasProxy || !info.hasMentions || info.https || !info.dataOk || info.cspHttps) {
      throw new Error(`mention page ${htmlName} failed: ${JSON.stringify(info)}`);
    }
  } finally {
    try { win.destroy(); } catch { /* ignore */ }
  }
}

async function revealMentionPicker(view) {
  const wc = view && (view.webContents || view);
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) throw new Error("search drawer missing");
  return wc.executeJavaScript(`
    (async function () {
      const brief = document.getElementById("brief");
      if (!brief) return { ok: false, reason: "no brief" };
      brief.hidden = false;
      ["search-form", "search-recent", "results", "status"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.hidden = true;
      });
      const DATA = ${JSON.stringify(FIXTURE_AVATAR_DATA_URL)};
      brief.innerHTML = '<form class="intel-edit intel-note-add"><label class="intel-note-compose">Add note<textarea name="note" rows="3">@Pax</textarea><div class="intel-mention-results" data-mention-results hidden></div></label></form>';
      if (brief.scrollIntoView) brief.scrollIntoView({ block: "start" });
      if (window.AvatarProxy && AvatarProxy.remember) {
        AvatarProxy.remember("https://cdn.robertsspaceindustries.com/static/images/account/avatar_default_big.jpg", DATA);
      }
      const items = [
        { type: "citizen", id: "SynthPilotB", label: "SynthPilotB", avatar_url: DATA },
        { type: "organization", id: "SYNTHNITE", label: "SYNTHNITE", avatar_url: DATA },
      ];
      if (window.SentryMentions) {
        SentryMentions.suggest = async function () { return items; };
        SentryMentions.bind(brief);
      }
      const area = brief.querySelector("textarea");
      const box = brief.querySelector("[data-mention-results]");
      if (box && window.SentryMentions) {
        box.innerHTML = items.map((item) =>
          '<button type="button" class="intel-ac-option">'
          + SentryMentions.kindMark(item.type)
          + SentryMentions.avatarImg(item.avatar_url, item.label)
          + '<span class="intel-ac-label">' + String(item.label || "") + '</span>'
          + '<span class="muted">' + String(item.id || "") + '</span></button>'
        ).join("");
        box.hidden = false;
      }
      if (area) {
        try { area.focus(); } catch { /* ignore */ }
      }
      const img = brief.querySelector("img.intel-avatar");
      const remote = Array.from(brief.querySelectorAll("img")).some((el) => /^https?:/i.test(el.getAttribute("src") || ""));
      return {
        shown: Boolean(box && !box.hidden),
        hasImg: Boolean(img && String(img.getAttribute("src") || "").startsWith("data:image/")),
        remote,
        bound: Boolean(area && area.getAttribute("data-mention-bound")),
      };
    })()
  `);
}

async function revealViewDropdown(win) {
  const wc = win && (win.webContents || win);
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) return null;
  return wc.executeJavaScript(`
    (function () {
      const el = document.getElementById("hud-contacts-view")
        || document.getElementById("contacts-view");
      if (!el) return null;
      el.size = Math.max(2, el.options.length);
      try { el.focus(); } catch { /* ignore */ }
      const r = el.getBoundingClientRect();
      return {
        id: el.id,
        size: el.size,
        top: Math.round(r.top),
        height: Math.round(r.height),
        options: Array.from(el.options).map((o) => ({
          value: o.value,
          label: String(o.textContent || "").trim(),
        })),
      };
    })()
  `);
}

async function hideViewDropdown(win) {
  const wc = win && (win.webContents || win);
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) return null;
  return wc.executeJavaScript(`
    (function () {
      const el = document.getElementById("hud-contacts-view")
        || document.getElementById("contacts-view");
      if (!el) return null;
      el.size = 1;
      return true;
    })()
  `);
}

async function measureSplitLayout(win) {
  const wc = win && (win.webContents || win);
  if (!wc || (wc.isDestroyed && wc.isDestroyed())) return null;
  return wc.executeJavaScript(`
    (function () {
      const app = document.querySelector(".contacts-app") || document.querySelector(".app");
      const panes = document.getElementById("contacts-panes");
      const cap = document.getElementById("hud-caption");
      const body = document.body.getBoundingClientRect();
      const appR = app ? app.getBoundingClientRect() : null;
      const panesR = panes ? panes.getBoundingClientRect() : null;
      const capR = cap ? cap.getBoundingClientRect() : null;
      return {
        bodyH: Math.round(body.height),
        appH: appR ? Math.round(appR.height) : 0,
        panesH: panesR ? Math.round(panesR.height) : 0,
        panesTop: panesR ? Math.round(panesR.top) : 0,
        panesBottom: panesR ? Math.round(panesR.bottom) : 0,
        capTop: capR ? Math.round(capR.top) : 0,
        capBottom: capR ? Math.round(capR.bottom) : 0,
        layout: panes ? panes.getAttribute("data-layout") : "",
        drawer: document.body.classList.contains("hud-drawer-open"),
        side: document.body.getAttribute("data-drawer-side") || "",
        captionHidden: Boolean(cap && cap.hidden),
      };
    })()
  `);
}

async function captureSplitVDrawer(ctx) {
  const dir = captureDir();
  if (!dir) return [];
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  const control = () => ctx.getControl();
  const apply = (patch) => ctx.applyPatch(patch);
  const closeDrawer = () => { try { ctx.closeDrawer(); } catch { /* ignore */ } };
  const put = async (win, name, view) => {
    const dest = path.join(dir, name);
    await shot(win, dest, view || null);
    files.push(dest);
  };
  if (control() && !control().isDestroyed()) {
    try { control().setBounds({ x: 20, y: 20, width: 1024, height: 690 }); } catch { /* ignore */ }
  }
  await whenLoaded(control(), 500);
  await wait(400);
  apply({
    contactsDisplayModeOverlay: "split-v",
    contactsDisplayModeClassic: "split-v",
    drawerSide: "right",
    contactsGroupBy: { players: "none", ships: "none" },
    showOrgGroupAvatars: true,
    clickThrough: false,
  });
  closeDrawer();
  await wait(500);
  await put(control(), "split_v_contacts.png");
  const measures = {};
  measures.viewOptions = await revealViewDropdown(control());
  await put(control(), "split_v_view_dropdown.png");
  await hideViewDropdown(control());
  const openers = [
    ["battle", typeof ctx.openBattle === "function" ? ctx.openBattle : null, "split_v_battle.png"],
    ["events", typeof ctx.openEvents === "function" ? ctx.openEvents : null, "split_v_events.png"],
    ["data", typeof ctx.openData === "function" ? ctx.openData : null, "split_v_data.png"],
  ];
  for (const [name, open, file] of openers) {
    if (typeof open !== "function") continue;
    open();
    await whenLoaded(ctx.getDrawer(), 500);
    await wait(600);
    measures[name] = await measureSplitLayout(control());
    await put(control(), file);
    closeDrawer();
    await wait(200);
  }
  apply({ clickThrough: true });
  await wait(300);
  if (typeof ctx.openBattle === "function") ctx.openBattle();
  await whenLoaded(ctx.getDrawer(), 400);
  await wait(500);
  measures.battleClickThrough = await measureSplitLayout(control());
  await put(control(), "split_v_battle_clickthrough.png");
  closeDrawer();
  apply({
    contactsDisplayModeOverlay: "combined",
    clickThrough: false,
  });
  await wait(300);
  if (typeof ctx.openBattle === "function") ctx.openBattle();
  await whenLoaded(ctx.getDrawer(), 400);
  await wait(500);
  measures.combinedBattle = await measureSplitLayout(control());
  await put(control(), "combined_battle.png");
  fs.writeFileSync(path.join(dir, "split_v_layout.json"), `${JSON.stringify({ measures, at: Date.now() }, null, 2)}\n`);
  if (typeof ctx.setQuitting === "function") ctx.setQuitting();
  if (ctx.app) ctx.app.quit();
  return files;
}

async function capture(ctx) {
  const dir = captureDir();
  if (!dir) return [];
  fs.mkdirSync(dir, { recursive: true });
  if (process.env.SENTRY_OVERLAY_CAPTURE_SPLITV === "1") {
    return captureSplitVDrawer(ctx);
  }
  const files = [];
  const put = async (win, name, view) => {
    const dest = path.join(dir, name);
    await shot(win, dest, view || null);
    files.push(dest);
  };
  const control = () => ctx.getControl();
  const apply = (patch) => ctx.applyPatch(patch);
  const closeDrawer = () => { try { ctx.closeDrawer(); } catch { /* ignore */ } };

  if (control() && !control().isDestroyed()) {
    try { control().setBounds({ x: 40, y: 40, width: 920, height: 580 }); } catch { /* ignore */ }
  }
  await whenLoaded(control(), 500);
  await wait(400);

  apply({
    contactsGroupBy: { players: "none", ships: "none" },
    showOrgGroupAvatars: true,
  });
  closeDrawer();
  await wait(500);
  await put(control(), "contacts_players.png", null);

  apply({
    contactsGroupBy: { players: "org", ships: "none" },
    showOrgGroupAvatars: false,
  });
  await wait(500);
  await put(control(), "contacts_grouped_avatars_off.png");

  apply({
    contactsGroupBy: { players: "org", ships: "none" },
    showOrgGroupAvatars: true,
  });
  await wait(500);
  await put(control(), "contacts_grouped_avatars_on.png");

  ctx.openData();
  await whenLoaded(ctx.getDrawer(), 500);
  await wait(700);
  await revealDataAvatars(ctx.getDrawer());
  await wait(400);
  await assertDataAvatars(ctx.getDrawer());
  await put(control(), "data_view_popout_button.png", ctx.getDrawer());
  await put(control(), "data_drawer_avatars.png", ctx.getDrawer());

  ctx.openPopout();
  await wait(700);
  const pop = ctx.getDataFlow();
  if (pop && !pop.isDestroyed()) {
    try { pop.setBounds({ x: 40, y: 30, width: 1100, height: 680 }); } catch { /* ignore */ }
    await put(pop, "data_flow_popout_window.png");
    await assertPageCsp(pop, "data-flow pop-out");
  }
  try { ctx.closePopout(); } catch { /* ignore */ }
  closeDrawer();
  await wait(200);

  apply({
    eventLogColumns: allEventColumnsOn(),
    eventLogTimeMode: "relative",
    eventLogFilter: "all",
    eventLogColumnFilters: { source: [], type: [], observed: [] },
  });
  ctx.openEvents();
  await whenLoaded(ctx.getDrawer(), 500);
  await wait(500);
  await scrollEventsTop(ctx.getDrawer());
  await put(control(), "events_relative.png", ctx.getDrawer());
  const sawLink = await scrollEventsToSharedLink(ctx.getDrawer());
  if (!sawLink || !sawLink.hit) {
    throw new Error(`events fixture missing shared link row: ${JSON.stringify(sawLink)}`);
  }
  await wait(250);
  await put(control(), "events_cleaned_shared_link.png", ctx.getDrawer());
  await assertPageCsp(ctx.getDrawer(), "events");
  const allCols = await eventsColumnBoxes(ctx.getDrawer());
  assertVisibleCol(allCols, "source", 40);
  assertVisibleCol(allCols, "type", 40);
  assertVisibleCol(allCols, "observed", 40);
  assertVisibleCol(allCols, "text", 80);
  assertVisibleCol(allCols, "time", 40);

  apply({
    eventLogColumns: allEventColumnsOn(),
    eventLogTimeMode: "exact",
  });
  await wait(400);
  await scrollEventsTop(ctx.getDrawer());
  await put(control(), "events_exact.png", ctx.getDrawer());

  apply({
    eventLogColumns: [
      { id: "source", enabled: false },
      { id: "type", enabled: false },
      { id: "time", enabled: true },
      { id: "observed", enabled: false },
    ],
    eventLogTimeMode: "relative",
  });
  await wait(400);
  await scrollEventsTop(ctx.getDrawer());
  await put(control(), "events_narrative_only.png", ctx.getDrawer());
  const narrOnly = await eventsColumnBoxes(ctx.getDrawer());
  if (!narrOnly.source.hidden || !narrOnly.type.hidden || !narrOnly.observed.hidden) {
    throw new Error(`events narrative-only still shows source/type/observed: ${JSON.stringify(narrOnly)}`);
  }
  assertVisibleCol(narrOnly, "text", 160);
  assertVisibleCol(narrOnly, "time", 40);
  if (narrOnly.text.w <= allCols.text.w) {
    throw new Error(`events narrative did not expand when columns toggled off: ${JSON.stringify({ allCols, narrOnly })}`);
  }
  closeDrawer();
  await wait(200);

  if (typeof ctx.openSearch === "function") ctx.openSearch();
  await whenLoaded(ctx.getDrawer(), 500);
  await wait(400);
  const mentionInfo = await revealMentionPicker(ctx.getDrawer());
  if (!mentionInfo || !mentionInfo.shown || !mentionInfo.hasImg || mentionInfo.remote) {
    throw new Error(`index mention picker failed: ${JSON.stringify(mentionInfo)}`);
  }
  await put(control(), "mention_picker_index.png", ctx.getDrawer());
  closeDrawer();
  await wait(200);

  for (const name of MENTION_PAGES) {
    await assertMentionPageLoaded(name);
  }

  ctx.openSettings();
  await whenLoaded(ctx.getDrawer(), 500);
  await wait(400);
  try {
    const view = ctx.getDrawer();
    if (view && view.webContents && !view.webContents.isDestroyed()) {
      await view.webContents.executeJavaScript(`
        (function () {
          const el = document.getElementById("event-log-time-mode")
            || document.getElementById("show-org-group-avatars");
          if (el && el.scrollIntoView) el.scrollIntoView({ block: "center" });
          return true;
        })()
      `);
    }
  } catch { /* ignore */ }
  await wait(300);
  await put(control(), "settings_new_toggles.png", ctx.getDrawer());

  fs.writeFileSync(path.join(dir, "manifest.json"), `${JSON.stringify({ files, at: Date.now() }, null, 2)}\n`);
  if (typeof ctx.setQuitting === "function") ctx.setQuitting();
  if (ctx.app) ctx.app.quit();
  return files;
}

module.exports = {
  enabled,
  captureDir,
  prepareApp,
  applySettings,
  contactEvents,
  seed,
  capture,
  allEventColumnsOn,
  LOCAL_HANDLE,
  MENTION_PAGES,
};
