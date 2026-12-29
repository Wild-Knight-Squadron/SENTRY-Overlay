// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.113 Options -> Data & Privacy.
 * Plain-language text, the debug opt-in cards, and count/confirm/result
 * messages. No DOM and no network here (settings.js renders, SentryApi calls).
 */
(function (root) {
  const GEID_TITLE = "Global Identity Mapping (name players from their game IDs)";
  const GEID_TEXT = [
    "Off by default, and separate from your own game ID, which is always shared with the people you share with while Intel sharing is on (above). Star Citizen's Game.log often names party members and nearby players only by a numeric game ID (geid), not by their RSI handle. A geid can change when a player moves to another server, so every pair is stored with the server (shard) it was seen on. If you turn this on, your Overlay adds the geid, RSI handle and shard ID it reads in your Game.log to the shared SENTRY geid map, and uses the map for the server you are on to put names on the IDs it sees.",
    "It is a two-way street: if you turn it on, your client contributes to the global geid-to-handle mapping table and pulls from it. There is no option to only pull without contributing. Your Overlay never downloads the map: it asks for one ID at a time on your current server, only for IDs it saw in your own Game.log and can't already name. SENTRY answers only for the server your Overlay showed it joined. If nobody has named an ID yet, SENTRY keeps your request for up to 1 hour so a later answer can reach you, then deletes it, and also deletes it when you leave that server. While it is off, your Overlay neither sends pairs nor asks for names, and SENTRY refuses both for your account.",
    "Each pair shows which server (shard) that player was on, and that includes you. The main purpose is enrichment in the Overlay, because many Game.log lines refer to a player only by geid. Pairs may also be used for service analytics and for monitoring activity on a server.",
    "Nothing else is attached: no location, ship, chat, intel, or anything you type, and other users are never shown who reported a pair. Pairs are tied to your SENTRY account so we can stop abuse, and each pair is deleted 1 hour after it was last updated.",
  ];

  // 0.1.114 self-only geid mode. On by default, separate from the full map.
  const GEID_SELF_TEXT = "If you share intel with anyone, or anyone shares with you, your Overlay tells SENTRY your own game ID, handle and current server so intel and names reach the right people. It only ever sends your own, read from your own login line and the server your Overlay showed it joined, never other players'. SENTRY shows it only to people you share intel with who are on the same server, and does not add it to the full geid map below. This stops when you have no shares. Deleted 1 hour after the last update. It may also be used for service analytics and for monitoring activity on a server. Since 0.1.121 this is part of sharing and has no separate switch: turn off Intel sharing and it stops; what is left is deleted 1 hour after the last update, or right away with Delete below.";

  const OVERVIEW = [
    {
      id: "lookups",
      title: "Lookups",
      text: "When you search a name, open a profile, or the name reader reads a name, the Overlay sends that RSI handle to SENTRY and gets back the public RSI profile plus your own private notes, tags and reputation. While you are signed in, the request is tied to your SENTRY account. Like every request, it is recorded in our access and security logs (kept up to 1 year).",
    },
    {
      id: "players",
      title: "Players list",
      text: "The Players (Contacts) list is built on your PC from your Game.log. Building it sends nothing. Names on it are looked up like any other lookup above, and the geid map below can add names to players the game only lists by ID.",
    },
    {
      id: "intel",
      setting: "intelStreamEnabled",
      toggleLabel: "Share intel (off by default)",
      title: "Intel sharing and Game.log intel",
      text: "Only if you turn on \"Share intel\" while signed in, the Overlay sends the players, ships, places and kills it picks out of your Game.log and the name reader to SENTRY, and through SENTRY to the people, orgs and Share Groups you choose. Each event carries your account, handle, Overlay version and shard, and where it was seen (for example global chat, party, HUD scan, nearby ships or the kill feed). People who receive it see that, and their own settings decide which sources are added to their Contacts. When intel sharing is on, your Overlay reports which server you're on so shared intel only goes to people you share with on the same server. Shared intel is kept about 1 hour. Turn it off and none of it leaves your PC. What you receive is what others chose to share with you. Only what your own Overlay saw is ever sent: your Game.log, your name reader, and your own clicks. Intel you received from someone else is never passed on, and SENTRY refuses uploads that carry it. Ship-to-player links you make by hand go out tagged \"Association\", and receivers can filter them.",
    },
    {
      id: "geidself",
      type: "geid_self",
      title: "Your own game ID while you share intel",
      text: GEID_SELF_TEXT,
    },
    {
      id: "contacts",
      type: "false_positives",
      title: "Contacts, notes and reports",
      text: "Notes, tags, reputation and contact reports you write are stored with your account. Tags and reputation are private to you. Notes and reports are visible only to you and to the people, orgs and Share Groups you pick. Delete them one by one where you made them, or delete your account under Account. Wrong-contact reports you send (when you mark a contact as wrong) are counted below and can be deleted here.",
    },
  ];

  // Debug section, lowest priority traffic. key = Options setting, type = SENTRY-API my-data type.
  // 0.1.119: every debug output is off by default (health reports too) and is the
  // same setting as its row in Data > Outputs > Debug.
  const DEBUG_CARDS = [
    {
      id: "localdebug",
      setting: "localDebugLogging",
      local: true,
      title: "Local debug logging",
      what: "Local only, never uploaded or shared: writes extra debug detail (reader passes, update checks and install decisions, settings changes and window events) to the local overlay log on this PC. Off by default on stable releases, on by default on development releases and the Development release channel. Star Citizen telemetry is never written into it. Turn it off and the extra detail stops."
    },
    {
      id: "health",
      setting: "healthTelemetry",
      type: "telemetry",
      title: "Health reports",
      what: "Off by default. While signed in, sends short app event labels and counts: start and stop, update results, errors and crashes. Never Game.log text, anything you type, or file names; Windows and Linux user names and computer names are removed first. They are tied to your account, Overlay version and OS family, and the server also sees your IP address. Kept up to 90 days.",
    },
    // 0.1.140 (READER-1, ticket 1422): the Debug screenshots card is removed
    // with the reader debug capture; SENTRY uses IRIS now.
    {
      id: "gamelog",
      setting: "gameLogDebugForward",
      type: "debug_gamelog",
      title: "Debug Game.log",
      what: "Streams the Game.log lines of your current game session, how the parser read them, and the Contacts list it built. Session IDs, tokens, OS user names, home paths and the computer name are masked first. The one-time \"Upload Game.log for analysis\" button (Data > Game.log) is counted here as well.",
    },
    {
      id: "unknowns",
      setting: "parsepackUnknownsForward",
      type: "parser_samples",
      title: "Parser unknowns",
      what: "Sends samples of Game.log lines no parser rule recognized, so new game patches can be supported. Masked the same way as Debug Game.log.",
    },
    {
      id: "telemetry",
      setting: "telemetryExtra",
      type: "telemetry_extra",
      title: "Other telemetry (usage and performance)",
      what: "Adds counts of which features you use, which options are on, upload and rate-limit statistics, and performance numbers to the health reports. Labels and numbers only, never text.",
    },
    {
      id: "clientlogs",
      setting: "forwardClientLogs",
      type: "client_logs",
      title: "Forward Overlay client logs",
      what: "After a crash or error, the Overlay sends its own recent log lines (at most once every 30 minutes) so we can see what went wrong. Session tokens are stripped. Logs you send with \"Send diagnostic logs\" (Updates tab) are counted here too.",
    },
  ];

  const CORE = OVERVIEW; // top section: regular sharing and uploads

  const ATTRIBUTION = {
    account: "your SENTRY account",
    rsi_handle: "your RSI handle",
    overlay_version: "Overlay version",
    shard: "server (shard) id",
    capture_window_name: "the captured window's name",
    ip_address: "your IP address",
    platform: "your OS",
    os_family: "OS family",
  };

  const UNIT_LABEL = {
    lines: ["log line", "log lines"],
    files: ["file", "files"],
    screenshots: ["screenshot", "screenshots"],
    reports: ["report", "reports"],
    samples: ["sample", "samples"],
    rows: ["row", "rows"],
    events: ["event", "events"],
    pairs: ["pair", "pairs"],
  };

  // Opting out purges the local queue (see src/main/privacy.js).
  const OPT_OUT_NOTE = "Turning an option off stops new items right away and clears anything of that type still waiting on this PC to be sent. It does not delete what already reached SENTRY; use Delete for that.";

  function n(value) {
    const x = Number(value);
    return Number.isFinite(x) && x > 0 ? Math.floor(x) : 0;
  }

  function plural(count, unit) {
    const pair = UNIT_LABEL[unit] || [unit, unit];
    return `${count.toLocaleString("en-US")} ${count === 1 ? pair[0] : pair[1]}`;
  }

  function attributionText(list) {
    const parts = (Array.isArray(list) ? list : []).map((k) => ATTRIBUTION[k] || "").filter(Boolean);
    return parts.length ? `Tied to ${parts.join(", ")}.` : "";
  }

  function byType(summary) {
    const out = {};
    for (const row of (summary && Array.isArray(summary.types) ? summary.types : [])) {
      if (row && row.type) out[row.type] = row;
    }
    return out;
  }

  function countText(row) {
    if (!row) return "Count unavailable.";
    const c = row.counts || {};
    if (/^telemetry/.test(row.type) && (c.events === null || c.events === undefined)) {
      return "Count unavailable right now.";
    }
    const units = Array.isArray(row.units) ? row.units : [];
    const parts = units.map((u) => plural(n(c[u]), u));
    let text = `On our servers now: ${parts.join(", ") || "nothing"}.`;
    if (n(c.held)) text += ` ${plural(n(c.held), units[0] || "rows")} held.`;
    if (n(c.unverified_kept)) text += " Some older uploads could not be confirmed as yours and were kept; contact SENTRY support to remove them.";
    if (c.erasure_requested_at) text += " Erasure requested; it is completed by the SENTRY team.";
    return text;
  }

  function isEmpty(row) {
    if (!row) return true;
    const c = row.counts || {};
    return !(row.units || []).some((u) => n(c[u]) > 0);
  }

  function confirmMessage(row) {
    if (row && /^telemetry/.test(row.type)) {
      return "Ask SENTRY to erase this telemetry tied to your account? These live in our security log system, so the SENTRY team completes the erasure. This can't be undone.";
    }
    const c = row && row.counts ? row.counts : {};
    const units = row && Array.isArray(row.units) ? row.units : [];
    const what = units.map((u) => plural(n(c[u]), u)).join(" / ") || "this data";
    return `This permanently deletes ${what} (${(row && row.label) || "this data"}) you uploaded to SENTRY servers. Items under a legal hold are kept. This can't be undone.`;
  }

  function resultMessage(result) {
    const r = result || {};
    if (r.status === "requested") return "Erasure requested. The SENTRY team completes it in our security log system.";
    let text = `Deleted ${n(r.deleted).toLocaleString("en-US")} item${n(r.deleted) === 1 ? "" : "s"}`;
    if (n(r.lines_deleted)) text += ` (${plural(n(r.lines_deleted), "lines")})`;
    text += " from SENTRY servers.";
    if (n(r.held)) text += ` ${n(r.held).toLocaleString("en-US")} held.`;
    return text;
  }

  function accountCheckHint(settings) {
    if (settings && settings.intelStreamEnabled === true && settings.intelAccountCheckPaused) {
      return "Intel sharing is paused while the account check retries.";
    }
    return "";
  }

  function errorMessage(err) {
    const status = Number(err && err.status) || 0;
    const raw = String((err && (err.message || err.detail)) || err || "");
    if (status === 0 || /failed to fetch|network|offline|ENOTFOUND|ECONNRESET|ETIMEDOUT|fetch failed/i.test(raw)) {
      return "SENTRY is unreachable right now. Check your connection and try again.";
    }
    const wait = Number(err && err.retryAfter) > 0 ? Number(err.retryAfter) : 0;
    const waitText = wait ? (wait < 90 ? `about ${Math.ceil(wait)} seconds` : `about ${Math.ceil(wait / 60)} minutes`) : "a moment";
    // Our own Overlay pausing after SENTRY errors (no request was sent): not a privacy limit.
    if (err && err.backoff) return `SENTRY is busy right now, so your Overlay is pausing requests. Try again in ${waitText}.`;
    if (status === 429) {
      if (/^Too many /.test(raw)) return raw.replace(/\.?$/, ".");
      return `Too many requests. Try again in ${waitText}.`;
    }
    if (status === 503 || status === 502 || status === 504) return `SENTRY is busy right now. Try again in ${waitText}.`;
    if (status === 401) return "Sign in with NAVCOM-ID to see and delete what you have on SENTRY.";
    if (status === 403) return "Sign in with NAVCOM-ID. API tokens cannot use Data & Privacy.";
    if (status === 404) return "This needs a newer SENTRY server. Try again later.";
    return "Could not reach Data & Privacy on SENTRY. Try again.";
  }

  const api = {
    GEID_TITLE, GEID_TEXT, GEID_SELF_TEXT, OVERVIEW, CORE, DEBUG_CARDS, OPT_OUT_NOTE, ATTRIBUTION,
    attributionText, byType, countText, isEmpty, confirmMessage, resultMessage, errorMessage,
    accountCheckHint, plural,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.SentryDataPrivacy = api;
})(typeof window !== "undefined" ? window : null);
