// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
/* Global intel feed for Overlay. Shared inline pane + Feed window. */
(function (root) {
  const PAGE = 20;
  const POLL_MS = 4000;
  const CHANNEL = "sentry-intel-feed";

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function overlayNative() {
    return root.sentryOverlay
      || (typeof sentryOverlay !== "undefined" ? sentryOverlay : null);
  }

  function eventKey(item) {
    if (!item) return "";
    if (item.id) return String(item.id);
    const kind = item.event_kind || "";
    const nid = (item.payload || {}).note_id || "";
    const pid = (item.payload || {}).public_id || "";
    const created = item.created_at || "";
    return `${kind}:${item.target_type || ""}:${item.target_id || ""}:${nid || pid}:${created}`;
  }

  function hullNames(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      let name = "";
      if (typeof item === "string") name = item.trim();
      else if (item && typeof item === "object") name = String(item.name || item.ship || "").trim();
      if (name) out.push(name);
    }
    return out;
  }

  function hangarDelta(payload) {
    const p = payload || {};
    const added = hullNames(p.added);
    const removed = hullNames(p.removed);
    const lines = [];
    added.forEach((n) => lines.push(`Added: ${n}`));
    removed.forEach((n) => lines.push(`Removed: ${n}`));
    if (!lines.length) {
      hullNames(p.ships).forEach((n) => lines.push(`Added: ${n}`));
    }
    return lines;
  }

  function isLiveSource(src) {
    if (!src || typeof src !== "object") return false;
    if (src.live === true || src.active === true) return true;
    if (src.live === false || src.frozen === true) return false;
    const st = String(src.status || src.state || "").toLowerCase();
    if (st === "closed" || st === "frozen" || st === "inactive") return false;
    return st === "live" || st === "open" || st === "active";
  }

  function feedItemIsLive(item) {
    if (!item || typeof item !== "object") return false;
    return isLiveSource(item) || isLiveSource(item.payload);
  }

  function feedOpenBattleId(item) {
    if (!item || typeof item !== "object") return "";
    const kind = String(item.event_kind || "");
    if (kind !== "contact_report" && kind !== "battle_track") return "";
    const p = item.payload || {};
    return String(p.public_id || p.track_id || p.battle_track_id || "").trim();
  }

  function eventCopy(item) {
    const p = item.payload || {};
    switch (item.event_kind) {
      case "note_add":
      case "note_edit":
        return String(p.body || "").trim();
      case "note_delete": return "deleted a note";
      case "tag_add": return `added tag ${p.tag || ""}`;
      case "tag_remove": return `removed tag ${p.tag || ""}`;
      case "reputation_set": return `set reputation to ${p.new_score ?? p.score ?? "—"}`;
      case "reputation_clear": return "cleared reputation";
      case "contact_report": {
        const pid = String(p.public_id || "").trim();
        const loc = String(p.location || "").trim();
        const live = feedItemIsLive(item) ? "LIVE " : "";
        const label = pid ? `${live}contact report ${pid}` : `${live}contact report`;
        return loc ? `${label} · ${loc}` : label;
      }
      case "battle_track": {
        const pid = String(p.public_id || "").trim();
        const loc = String(p.location || "").trim();
        const live = feedItemIsLive(item) ? "LIVE " : "";
        const label = pid ? `${live}battle track ${pid}` : `${live}battle track`;
        return loc ? `${label} · ${loc}` : label;
      }
      case "ship_inventory_set": {
        const lines = hangarDelta(p);
        return lines.length ? `Updated hangar:\n${lines.map((l) => `• ${l}`).join("\n")}` : "Updated hangar:";
      }
      default: return item.event_kind || "updated intel";
    }
  }

  function actorLabel(item) {
    const a = item.actor || {};
    return a.handle || a.label || a.org_sid || "someone";
  }

  /* Naive API datetimes are GMT (SENTRY-Web SentryTime): append Z if no timezone. */
  function parseApiDate(ts) {
    if (ts == null || ts === "") return null;
    if (ts instanceof Date) {
      return Number.isNaN(ts.getTime()) ? null : ts;
    }
    let s = String(ts).trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += "T00:00:00Z";
    if (/^\d{4}-\d{2}-\d{2} \d{2}:/.test(s)) s = s.replace(" ", "T");
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s += "Z";
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function when(ts) {
    const d = parseApiDate(ts);
    if (!d) return ts ? String(ts) : "";
    try {
      return d.toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return d.toLocaleString();
    }
  }

  function eventTimestamp(item) {
    if (item && item.event_kind === "contact_report") {
      return (item.payload || {}).occurred_at || item.created_at;
    }
    return item && item.created_at;
  }

  function actorAvatar(actor) {
    const a = actor || {};
    const label = a.handle || a.label || a.org_sid || "";
    const url = a.kind === "org" ? null : a.avatar_url;
    if (url) {
      return `<img class="intel-avatar" src="${escapeHtml(url)}" alt="" title="${escapeHtml(label)}">`;
    }
    const initial = String(label).trim().charAt(0).toUpperCase() || "?";
    return `<span class="intel-avatar" title="${escapeHtml(label)}" aria-hidden="true">${escapeHtml(initial)}</span>`;
  }

  function handleControl(handle, label) {
    const id = String(handle || "").trim();
    const text = label || id || "someone";
    if (!id) return escapeHtml(text);
    return `<button type="button" class="linkish" data-citizen-handle="${escapeHtml(id)}">${escapeHtml(text)}</button>`;
  }

  function orgChip(sid) {
    const id = String(sid || "").trim();
    if (!id) return "";
    return `<button type="button" class="chip chip-org-sid" data-org-sid="${escapeHtml(id)}">${escapeHtml(id)}</button>`;
  }

  function targetChip(item) {
    const id = String((item && item.target_id) || "").trim();
    if (!id) return "";
    if (item.target_type === "organization") {
      return ` on ${orgChip(id)}`;
    }
    return ` on <button type="button" class="chip chip-citizen" data-citizen-handle="${escapeHtml(id)}">${escapeHtml(id)}</button>`;
  }

  function renderItem(item) {
    const actor = (item && item.actor) || {};
    const handle = actor.handle || "";
    const label = actorLabel(item);
    const who = `<span class="intel-who">${actorAvatar(actor)}${handleControl(handle, handle || label)}</span>`;
    const asOrg = actor.kind === "org" && actor.org_sid
      ? ` as ${orgChip(actor.org_sid)}`
      : actor.kind === "group"
        ? ` via ${escapeHtml(actor.label || "group")}`
        : "";
    const onTarget = targetChip(item);
    const battleId = feedOpenBattleId(item);
    const kind = String((item && item.event_kind) || "");
    const classes = battleId ? "intel-feed-item is-openable" : "intel-feed-item";
    const battleAttr = battleId ? ` data-open-battle="${escapeHtml(battleId)}"` : "";
    return `<article class="${classes}" data-event-id="${escapeHtml(eventKey(item))}" data-event-kind="${escapeHtml(kind)}"${battleAttr}>
      <div class="intel-feed-copy">
        <p class="intel-feed-meta">${who}${asOrg}${onTarget} · ${escapeHtml(when(eventTimestamp(item)))}</p>
        <p class="intel-note-body">${eventBodyHtml(item)}</p>
      </div>
    </article>`;
  }

  function eventMentions(item) {
    const p = (item && item.payload) || {};
    return p.mentions || (item && item.mentions) || [];
  }

  function eventBodyHtml(item) {
    const kind = item && item.event_kind;
    const p = (item && item.payload) || {};
    const Mentions = root.SentryMentions || (typeof SentryMentions !== "undefined" ? SentryMentions : null);
    if ((kind === "note_add" || kind === "note_edit") && Mentions && Mentions.formatBody) {
      return Mentions.formatBody(p.body || "", eventMentions(item), { overlay: Boolean(overlayNative()) });
    }
    const copy = escapeHtml(eventCopy(item));
    const battleId = feedOpenBattleId(item);
    if (battleId) {
      return `<button type="button" class="linkish intel-feed-open" data-open-battle="${escapeHtml(battleId)}">${copy}</button>`;
    }
    return copy;
  }

  function openFeedBattle(id) {
    const ident = String(id || "").trim();
    if (!ident) return;
    const native = overlayNative();
    if (native && typeof native.openBattleTrack === "function") {
      native.openBattleTrack({ view: ident });
    }
  }

  function openFeedProfile(type, id) {
    const ident = String(id || "").trim();
    if (!ident) return;
    const Mentions = root.SentryMentions || (typeof SentryMentions !== "undefined" ? SentryMentions : null);
    if (Mentions && Mentions.openProfile) {
      Mentions.openProfile(type, ident);
      return;
    }
    const native = overlayNative();
    if (native && native.openContactBrief) native.openContactBrief(ident, type);
  }

  function loginCta() {
    return `<div class="intel-login-cta">
      <h2>Intel</h2>
      <p>Sign in with NAVCOM-ID to see intel shared with you and add notes, tags, and reputation.</p>
      <p><button type="button" class="button" data-intel-signin>Sign in with NAVCOM-ID</button></p>
    </div>`;
  }

  function emptyState(status, opts) {
    if (opts && opts.login) return loginCta();
    return `<p class="muted" data-feed-empty>${escapeHtml(status || "Nothing shared with you yet.")}</p>`;
  }

  function mergeFront(existing, incoming) {
    const known = new Set((existing || []).map(eventKey).filter(Boolean));
    const fresh = [];
    for (const item of incoming || []) {
      const key = eventKey(item);
      if (!key || known.has(key)) continue;
      known.add(key);
      fresh.push(item);
    }
    return { events: fresh.concat(existing || []), fresh };
  }

  function api() {
    return root.SentryApi || (typeof SentryApi !== "undefined" ? SentryApi : null);
  }

  function isSignedOut() {
    const sentry = api();
    if (!sentry || typeof sentry.globalFeed !== "function") return true;
    if (typeof sentry.isSignedIn === "function") return !sentry.isSignedIn();
    return true;
  }

  function onFeedClick(event) {
    const native = overlayNative();
    const signin = event.target.closest("[data-intel-signin]");
    if (signin) {
      event.preventDefault();
      event.stopPropagation();
      if (native && native.openSettings) native.openSettings("account");
      return;
    }
    const org = event.target.closest("[data-org-sid]");
    if (org) {
      event.preventDefault();
      event.stopPropagation();
      openFeedProfile("organization", org.getAttribute("data-org-sid"));
      return;
    }
    const citizen = event.target.closest("[data-citizen-handle]");
    if (citizen) {
      event.preventDefault();
      event.stopPropagation();
      openFeedProfile("citizen", citizen.getAttribute("data-citizen-handle"));
      return;
    }
    const battle = event.target.closest("[data-open-battle]");
    if (battle) {
      event.preventDefault();
      event.stopPropagation();
      openFeedBattle(battle.getAttribute("data-open-battle"));
    }
  }

  function mount(host, opts) {
    if (!host) return null;
    const session = {
      events: [],
      loading: false,
      timer: null,
      bus: typeof BroadcastChannel === "function" ? new BroadcastChannel(CHANNEL) : null,
      stopped: false,
    };

    function paint(status, paintOpts) {
      if (paintOpts && paintOpts.login) {
        host.innerHTML = `<div class="intel-feed-stream intel-feed-home">${emptyState(status, { login: true })}</div>`;
        return;
      }
      const items = session.events;
      const empty = !items.length
        ? emptyState(status)
        : "";
      host.innerHTML = `<div class="intel-feed-stream intel-feed-home">
        <h2>Intel</h2>
        <p class="muted intel-feed-intro">Newest intel shared with you, across citizens and orgs.</p>
        ${items.map(renderItem).join("")}
        ${empty}
      </div>`;
    }

    function applyIncoming(page, prepend) {
      const merged = mergeFront(prepend ? session.events : [], page);
      if (prepend) session.events = merged.events;
      else session.events = page.slice();
      paint();
      if (prepend && merged.fresh.length && session.bus) {
        session.bus.postMessage({ type: "events", events: merged.fresh });
      }
    }

    async function load(offset) {
      if (isSignedOut()) {
        paint("Sign in with NAVCOM-ID to see the intel feed.", { login: true });
        return;
      }
      const sentry = api();
      session.loading = true;
      try {
        const data = await sentry.globalFeed({ limit: PAGE, offset: offset || 0 });
        const page = data.events || [];
        if (offset) applyIncoming(page, true);
        else {
          session.events = page.slice();
          paint();
        }
      } catch (err) {
        paint(err && err.message ? err.message : "Could not load intel feed.");
      } finally {
        session.loading = false;
      }
    }

    async function refreshHead() {
      if (session.stopped || session.loading) return;
      if (isSignedOut()) return;
      const sentry = api();
      session.loading = true;
      try {
        const data = await sentry.globalFeed({ limit: PAGE, offset: 0 });
        applyIncoming(data.events || [], true);
      } catch {
        /* keep last paint */
      } finally {
        session.loading = false;
      }
    }

    if (session.bus) {
      session.bus.onmessage = (event) => {
        const msg = event.data || {};
        if (msg.type === "events" && Array.isArray(msg.events)) {
          const merged = mergeFront(session.events, msg.events);
          if (merged.fresh.length) {
            session.events = merged.events;
            paint();
          }
        }
      };
    }

    session.timer = setInterval(() => {
      if (document.hidden) return;
      refreshHead();
    }, POLL_MS);

    if (!host._intelFeedBound) {
      host._intelFeedBound = true;
      host.addEventListener("click", onFeedClick);
    }

    paint("Loading intel…");
    load(0);

    session.stop = () => {
      session.stopped = true;
      if (session.timer) clearInterval(session.timer);
      session.timer = null;
      if (session.bus) {
        try { session.bus.close(); } catch { /* ignore */ }
        session.bus = null;
      }
    };
    host._intelFeed = session;
    return session;
  }

  function unmount(host) {
    if (host && host._intelFeed && host._intelFeed.stop) host._intelFeed.stop();
    if (host) {
      host._intelFeed = null;
      host.innerHTML = "";
    }
  }

  root.SentryIntelFeed = {
    mount, unmount, eventKey, eventCopy, eventBodyHtml, renderItem, mergeFront, POLL_MS,
    hangarDelta, when, parseApiDate, emptyState, eventTimestamp,
    feedOpenBattleId, feedItemIsLive, openFeedBattle, onFeedClick,
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = root.SentryIntelFeed;
  }
})(typeof window !== "undefined" ? window : globalThis);
