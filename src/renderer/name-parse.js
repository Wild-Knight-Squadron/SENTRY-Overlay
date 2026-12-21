// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Turn OCR / HUD text into Star Citizen handles.
 * Player names never contain spaces. Chat lines look like "[GLOBAL] Handle: …".
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.NameParse = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const HANDLE_RE = /\b([A-Za-z][A-Za-z0-9_-]{2,31})\b/g;
  const SERIAL_RE = /\b([A-Za-z]{2}-\d{3,5}-[A-Za-z]{2})\b/g;
  const CHANNEL_RE = /\[(GLOBAL|PARTY|ORG|SQUAD|FRIEND|TEAM)\]/i;

  const IGNORE = new Set([
    "the", "and", "for", "you", "your", "from", "with", "this", "that", "have",
    "star", "citizen", "quantum", "comm", "link", "status", "online", "offline",
    "km", "pu", "ac", "uee", "rsi", "mobiglass", "starmap", "server", "region",
    "stanton", "crusader", "hurston", "arccorp", "microtech", "pyro", "nyx",
    "gateway", "jump", "point", "armistice", "area18", "lorville", "orison",
    "newbabbage", "grimhex", "levski", "port", "olisar", "everus", "harbor",
    "seraphim", "baijini", "checkmate", "spire", "ruins", "outpost", "station",
    "quantumtravel", "qt", "scm", "nav", "marker", "objective", "mission",
    "hostile", "friendly", "neutral", "target", "locked", "lock", "ship",
    "shield", "weapon", "power", "fuel", "health", "quantum", "drive",
    "global", "party", "local", "chat", "system", "notification",
    "hello", "there", "here", "what", "yeah", "yes", "not", "just", "like",
    "they", "them", "then", "than", "when", "were", "been", "will", "would",
    "could", "should", "about", "into", "over", "only", "some", "also",
    "back", "well", "ping", "pong", "please", "thanks", "thank", "good",
    "luck", "safe", "travels", "copy", "roger", "need", "want", "going",
    "elevator", "hangar", "landing", "cargo", "inventory", "terminal",
    "kiosk", "airlock", "habitation", "transit", "tram", "metro", "shuttle",
    "vehicle", "magazine", "grenade", "medpen", "helmet", "undersuit",
    "backpack", "commlink", "journal", "contract", "access", "denied",
    "warning", "caution", "press", "hold", "open", "close", "enter", "exit",
    "store", "shop", "pad", "deck", "atrium", "concourse", "ascent",
    "departure", "arrival", "boarding", "customs", "security",
    "opts", "patch", "puan", "sentry", "overlay", "notes", "lobby",
    "thank", "call", "compass", "waypoint", "anvil", "arrow",
    "play", "check", "out", "anyone", "awesome", "toon", "looking",
    "ooking", "nour", "isco", "arg", "reader", "scanner", "options",
    "intel", "reputation", "search", "briefing", "contacts", "settings",
    "window", "minimize", "spacecowbors", "corsars",
    "needs", "shipment", "boxes", "get", "cool", "cover", "recovering",
    "endless", "odyssey", "alli", "ndless", "conc", "henge", "satin",
    "jung", "egy", "reed", "nono", "casso", "armen", "delve", "fics",
    "ammo", "covering", "recover", "recaver", "carge", "card", "second",
    "sosy", "stati", "tags", "sms", "delive", "deliver", "delivery",
    "orbital", "guest", "repair", "scan", "motus", "toner", "tows",
    "bung", "hon", "ons", "gir", "wont", "omy", "fess", "orn",
    "patent", "sym", "full", "coun", "charge",
  ]);

  // Staff OCR tuner + reader-debug garbled → true handle.
  const CORRECTIONS = {
    "synthocr-garbled": "SynthOcr-Canonical",
  };

  function isSerial(token) {
    return /^[A-Za-z]{2}-\d{3,5}-[A-Za-z]{2}$/.test(token);
  }

  function correctToken(token) {
    const raw = String(token || "").trim();
    const mapped = CORRECTIONS[raw.toLowerCase()];
    return mapped || raw;
  }

  function isSentence(text) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    return words.length >= 3;
  }

  function looksLikeHandle(token, opts) {
    const raw = correctToken(token);
    if (!raw || /\s/.test(raw)) return false;
    if (IGNORE.has(raw.toLowerCase())) return false;
    if (/^\d+$/.test(raw)) return false;
    if (isSerial(raw)) return true;
    if (!/^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(raw)) return false;
    if (/^[A-Z]{2,3}$/.test(raw)) return false;
    // OCR world/HUD tokens: 4+ chars. Structured chat "Handle:" may be 3.
    const fromChat = Boolean(opts && opts.fromChat);
    if (!fromChat && raw.length < 4) return false;
    if (hasRunOnLetters(raw)) return false;
    if (!fromChat && looksLikeHudGarbage(raw)) return false;
    return true;
  }

  function hasRunOnLetters(token) {
    return /(.)\1{2,}/i.test(String(token || ""));
  }

  function looksLikeHudGarbage(token) {
    const raw = String(token || "");
    const letters = raw.replace(/[^A-Za-z]/g, "");
    if (letters.length >= 4 && !/[aeiou]/i.test(letters)) return true;
    // Mixed-case OCR mush that is not a typical handle (e.g. QBLOcc, Migll3).
    if (/[a-z]/.test(raw) && /[A-Z]/.test(raw) && raw.length <= 6 && !/\d/.test(raw)) return true;
    return false;
  }

  function isNameplateRegion(x, y) {
    return x >= 0.58 && y >= 0.58;
  }

  function isMissionHudRegion(x, y) {
    return y < 0.20 && x < 0.62;
  }

  function isCompassRegion(x, y) {
    return y < 0.14 && x > 0.32 && x < 0.68;
  }

  function uniquePush(list, seen, item) {
    const key = String(item.handle || "").toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    list.push(item);
  }

  function tokensFrom(text) {
    const out = [];
    const src = String(text || "");
    HANDLE_RE.lastIndex = 0;
    let match;
    while ((match = HANDLE_RE.exec(src))) out.push(match[1]);
    SERIAL_RE.lastIndex = 0;
    while ((match = SERIAL_RE.exec(src))) out.push(match[1]);
    return out;
  }

  function lineChannel(text) {
    const match = String(text || "").match(CHANNEL_RE);
    return match ? String(match[1]).toUpperCase() : "";
  }

  function chatHandle(text) {
    const match = String(text || "").match(/\[(GLOBAL|PARTY|ORG|SQUAD|FRIEND|TEAM)\]\s*([A-Za-z][A-Za-z0-9_-]{2,31})\s*:/i);
    return match ? { channel: String(match[1]).toUpperCase(), handle: match[2] } : null;
  }

  // OCR of the small coloured chat tag is noisy: "[GLOBAL]" comes back as
  // "IGLOBALI", "(GLOBAL]", "GLOBAL]", "[GLOB4Y", "[GLDBAL1"... and the
  // reader whitelist used to strip ':' entirely. Accept a fuzzy tag at line
  // start, then the handle; the trailing ':' is optional. Wrapped message
  // lines carry no tag and are ignored.
  const FUZZY_TAG_RE = /(?:^|[^A-Za-z0-9])[\[(\{|lI1tT]?\s*(G[LI1|][O0D]B[A4][LI1|]?|PART[YV]|ORG|SQUAD|FR[IL1]END|TEAM)[\])\}|lI1JY!]?\s+([A-Za-z0-9][A-Za-z0-9_-]{2,31})([)\]|!]?)\s*([:;])/i;

  // Tag unreadable (tiny coloured "[GLOBAL]" often OCRs as "ALJ", "AL1", "|]"
  // or vanishes): accept "<short tag debris> handle: message" at line start.
  // The handle still has to be a confirmed RSI citizen before it is used.
  const TAGLESS_RE = /^(?:([^\sA-Za-z0-9]{0,3}[A-Za-z0-9|\[\](){}!]{0,9}[^\sA-Za-z0-9]{0,3})\s+)?([A-Za-z][A-Za-z0-9_-]{2,31})\s*[:;](?:\s|$)/;
  // Tag debris: a short bracketed token ("(GLOBY.)", "(6L0B4L)", "IGLABALI")
  // or bits of GLOBAL/PARTY letters ("ALJ", "AL1", "|]").
  const TAG_DEBRIS_RE = { test: (p) => {
    const t = String(p || "");
    if (!t || t.length > 10) return false;
    if (/[\[\](){}|]/.test(t)) return true;
    if (/^(?:PART[YV]?|ORG|SQUAD|FR[IL1]END|TEAM)$/i.test(t)) return true;
    return /^[GLOBAYDIJ0-9|!.]{2,8}$/i.test(t) && /[GLBA]/i.test(t);
  } };
  // "Mr Atom:" - a thin underscore often drops out after binarising.
  const SPLIT_UNDERSCORE_RE = /^(?:([^\sA-Za-z0-9]{0,3}[A-Za-z0-9|\[\](){}!]{0,9}[^\sA-Za-z0-9]{0,3})\s+)?([A-Za-z][A-Za-z0-9-]{0,15}) ([A-Za-z0-9][A-Za-z0-9-]{0,15})\s*[:;](?:\s|$)/;
  function chatHandleTagless(text) {
    const src = String(text || "").trim();
    let m = src.match(TAGLESS_RE);
    if (m && m[1] && !TAG_DEBRIS_RE.test(m[1])) m = null;
    if (!m) {
      const u = src.match(SPLIT_UNDERSCORE_RE);
      if (!u) return null;
      if (u[1] && !TAG_DEBRIS_RE.test(u[1])) return null;
      // "A B:" - try what OCR showed first: B alone when A is short tag debris,
      // then A+B joined; an underscore (the gap) only as a last resort.
      const alts = [];
      alts.push(`${u[2]}${u[3]}`);
      if (u[2].length === 1 || TAG_DEBRIS_RE.test(u[2])) alts.push(u[3]);
      alts.push(`${u[2]}_${u[3]}`);
      const valid = alts.filter((a) => /^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(a));
      if (!valid.length) return null;
      return { channel: "GLOBAL", handle: valid[0], alts: valid.slice(1), splitGap: true, tagless: true };
    }
    const prefix = m[1] || "";
    if (prefix && !TAG_DEBRIS_RE.test(prefix)) return null;
    return { channel: "GLOBAL", handle: m[2], tagless: true };
  }

  // Tier 1: look-alike characters only (1/l/I, 0/O/o, 8/B, 5/S), one position at a time.
  const LOOKALIKE = { l: ["1", "I"], "1": ["l", "I"], I: ["l", "1"], O: ["0"], "0": ["O", "o"], o: ["0"], B: ["8", "0"], "8": ["B", "0"], S: ["5"], "5": ["S"] };
  function lookalikeVariants(handle, max) {
    const src = String(handle || "");
    const out = [];
    for (let i = 0; i < src.length; i += 1) {
      for (const b of LOOKALIKE[src[i]] || []) {
        const v = src.slice(0, i) + b + src.slice(i + 1);
        if (/^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(v) && !out.includes(v)) out.push(v);
      }
    }
    return out.slice(0, Number.isFinite(max) ? max : 8);
  }
  // Tier 2: separator edits (_ vs -, dropped/extra underscore).
  function separatorVariants(handle) {
    const src = String(handle || "");
    const out = [];
    const add = (v) => { if (v !== src && /^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(v) && !out.includes(v)) out.push(v); };
    if (src.includes("_")) { add(src.split("_").join("")); add(src.split("_").join("-")); }
    if (src.includes("-")) add(src.split("-").join("_"));
    return out;
  }
  /** Back-compat: all likely misreads, look-alikes first. */
  function handleVariants(handle, max) {
    return [...lookalikeVariants(handle), ...separatorVariants(handle)].slice(0, Number.isFinite(max) ? max : 6);
  }

  const Common = (() => {
    try {
      if (typeof module === "object" && module.exports) return require("./common-words");
    } catch { /* ignore */ }
    return (typeof globalThis !== "undefined" && globalThis.CommonWords) || new Set();
  })();
  function isCommonWord(word) {
    return Common.has(String(word || "").toLowerCase());
  }

  function chatHandleFuzzy(text) {
    const strict = chatHandle(text);
    if (strict) return strict;
    const src = String(text || "").trim();
    const match = src.match(FUZZY_TAG_RE);
    if (!match) return chatHandleTagless(src);
    // Tag must sit near the line start (a little OCR noise before it is fine).
    if (match.index > 10) return null;
    const tag = match[1].toUpperCase();
    let channel = "GLOBAL";
    if (/^PART/.test(tag)) channel = "PARTY";
    else if (tag === "ORG") channel = "ORG";
    else if (tag === "SQUAD") channel = "SQUAD";
    else if (/^FR/.test(tag)) channel = "FRIEND";
    else if (tag === "TEAM") channel = "TEAM";
    let handle = match[2];
    // "jonspencer):" / "jonspencer]:" — a trailing 1 read as ) ] | ! before the colon.
    if (match[3] && /[:;]/.test(match[4] || "")) handle += "1";
    // A handle starts with a letter; OCR sometimes reads a leading "l"/"I" as 1.
    if (!/^[A-Za-z]/.test(handle)) return null;
    return { channel, handle };
  }

 /**
 * Chat-panel pass: only "[CHANNEL] handle:" lines count. Boxes are mapped
 * from crop space to frame fractions with opts.map(bbox) when given.
 */
  function extractChatFromOcr(result, opts) {
    const includeGlobalTags = !opts || opts.includeGlobalTags !== false;
    const includeGlobalContacts = !opts || opts.includeGlobalContacts !== false;
    const map = opts && typeof opts.map === "function" ? opts.map : null;
    const lines = (result && result.data && result.data.lines) || [];
    const found = [];
    const seen = new Set();
    for (const line of lines) {
      const text = String((line && line.text) || "").replace(/\s+/g, " ").trim();
      const parsed = chatHandleFuzzy(text);
      if (!parsed) continue;
      const global = parsed.channel === "GLOBAL";
      // 0.1.118: the global-chat toggles only decide tags / Contacts. Every global
      // chat name is still emitted (tag:false, contact:false) so it is looked up in SENTRY
      // and cached, ready if the player later shows up from another source.
      
      const handle = correctToken(parsed.handle);
      if (!looksLikeHandle(handle, { fromChat: true })) continue;
      // No readable tag: an English word before ':' is a wrapped message line.
      if (parsed.tagless && isCommonWord(handle)) continue;
      // Line confidence on a busy cockpit background is often ~0 even when the
      // text is right; gate on the handle word's own confidence instead.
      const words = (line && line.words) || [];
      const word = words.find((w) => {
        const t = String(w.text || "").replace(/[:;]$/, "");
        return t === parsed.handle || t.slice(0, -1) === parsed.handle.slice(0, -1);
      });
      // Low bar: every chat name is confirmed against RSI before use.
      if (word && Number.isFinite(Number(word.confidence)) && Number(word.confidence) < 15) continue;
      const box = map ? map((word && word.bbox) || line.bbox) : { x: 0, y: 0, w: 0.01, h: 0.01 };
      uniquePush(found, seen, {
        handle,
        alts: (parsed.alts || []).filter((a) => !(parsed.tagless && isCommonWord(a))),
        tagless: Boolean(parsed.tagless),
        serial: false,
        channel: parsed.channel,
        source: global ? "chat-global" : "chat",
        targeted: false,
        hostile: false,
        tag: global ? includeGlobalTags : true,
        contact: global ? includeGlobalContacts : true,
        ...box,
      });
    }
    return found;
  }

  function extractFromText(text, opts) {
    const includeGlobalTags = !opts || opts.includeGlobalTags !== false;
    const includeGlobalContacts = !opts || opts.includeGlobalContacts !== false;
    const parsed = chatHandle(text);
    const channel = parsed ? parsed.channel : lineChannel(text);
    const found = [];
    const seen = new Set();
    const global = channel === "GLOBAL";
    if (!parsed && isSentence(text)) return found;
    const tokens = parsed ? [parsed.handle] : tokensFrom(text);
    for (const token of tokens) {
      const handle = correctToken(token);
      if (!looksLikeHandle(handle, { fromChat: Boolean(parsed) })) continue;
      uniquePush(found, seen, {
        handle,
        serial: isSerial(token),
        channel,
        source: global ? "chat-global" : (channel ? "chat" : "world"),
        tag: global ? includeGlobalTags : true,
        contact: global ? includeGlobalContacts : true,
      });
    }
    return found;
  }

  function nearPoint(x, y, region) {
    if (!region) return false;
    const rcx = Number(region.x) + Number(region.w || 0.08) / 2;
    const rcy = Number(region.y) + Number(region.h || 0.08) / 2;
    const rad = Math.max(0.1, Number(region.w || 0.12), Number(region.h || 0.12)) + 0.05;
    return Math.hypot(x - rcx, y - rcy) <= rad;
  }

  function extractFromOcr(result, canvasSize, opts) {
    const w = Math.max(1, (canvasSize && canvasSize.w) || 1);
    const h = Math.max(1, (canvasSize && canvasSize.h) || 1);
    const includeGlobalTags = !opts || opts.includeGlobalTags !== false;
    const includeGlobalContacts = !opts || opts.includeGlobalContacts !== false;
    const reticle = opts && opts.reticle;
    const lines = (result && result.data && result.data.lines) || [];
    const found = [];
    const seen = new Set();

    function boxOf(item) {
      const box = (item && item.bbox) || { x0: 0, y0: 0, x1: 0, y1: 0 };
      return {
        x: box.x0 / w,
        y: box.y0 / h,
        w: Math.max(0.01, (box.x1 - box.x0) / w),
        h: Math.max(0.01, (box.y1 - box.y0) / h),
      };
    }

    function ingest(item, meta, tokens) {
      const conf = Number(item && item.confidence);
      if (Number.isFinite(conf) && conf < 70) return;
      for (const token of tokens) {
        const handle = correctToken(token);
        if (!looksLikeHandle(handle, { fromChat: Boolean(meta.fromChat) })) continue;
        const global = meta.channel === "GLOBAL";
        uniquePush(found, seen, {
          handle,
          serial: isSerial(token),
          channel: meta.channel || "",
          source: meta.source,
          targeted: Boolean(meta.targeted),
          hostile: Boolean(meta.hostile),
          tag: global ? includeGlobalTags : true,
          contact: global ? includeGlobalContacts : true,
          ...boxOf(item),
        });
      }
    }

    for (const line of lines) {
      const text = (line && line.text) || "";
      const parsed = chatHandle(text);
      const channel = parsed ? parsed.channel : lineChannel(text);
      const box = boxOf(line);
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      const leftChat = box.x < 0.28 && box.w < 0.45;
      const nearReticle = reticle && nearPoint(cx, cy, reticle);
      const nameplate = isNameplateRegion(cx, cy);
      const centerFallback = !reticle && cx > 0.32 && cx < 0.68 && cy > 0.28 && cy < 0.7 && !leftChat;
      if (!parsed && (leftChat || isSentence(text) || CHANNEL_RE.test(text))) continue;
      if (!parsed && (isMissionHudRegion(cx, cy) || isCompassRegion(cx, cy))) continue;
      // HUD/world: reticle, confirmed nameplate (bottom-right), or center if no reticle.
      if (!parsed && !(nearReticle || nameplate || centerFallback)) continue;
      let source = "world";
      if (channel) source = channel === "GLOBAL" ? "chat-global" : "chat";
      else if (leftChat && CHANNEL_RE.test(text)) source = "chat";
      else if (nameplate) source = "nameplate";
      else if (nearReticle || centerFallback) source = "target";
      ingest(line, {
        channel,
        source,
        fromChat: Boolean(parsed),
        targeted: source === "target",
        hostile: Boolean(reticle && reticle.hostile && source === "target"),
      }, parsed ? [parsed.handle] : tokensFrom(text));
    }

    return found.slice(0, 16);
  }

  return {
    HANDLE_RE,
    SERIAL_RE,
    IGNORE,
    CORRECTIONS,
    isSerial,
    looksLikeHandle,
    correctToken,
    isSentence,
    hasRunOnLetters,
    looksLikeHudGarbage,
    isNameplateRegion,
    extractFromText,
    extractFromOcr,
    extractChatFromOcr,
    chatHandleFuzzy,
    handleVariants,
    lookalikeVariants,
    separatorVariants,
    isCommonWord,
    nearPoint,
  };
});
