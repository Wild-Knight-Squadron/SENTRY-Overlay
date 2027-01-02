// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// SPLIT-07G ( plan, seam C4): the HUD lookup pipeline split out of
// app.js. Classic script, same global scope as app.js: shared state, caches
// and helpers ($, native, state, boundMap, boundSet, isUnknownHandle,
// rememberUnknown, contactsBus) stay in app.js and are referenced across the
// two files. Load hud-lookup-pipeline.js BEFORE app.js (declaration order
// only; function declarations hoist and calls happen after both scripts load).

function reportOcrNegative(tag, reason) {
  const key = String((tag && tag.handle) || "").toLowerCase();
  if (!key || state.ocrReported.has(key)) return;
  state.ocrReported.add(key);
  boundSet(state.ocrReported, 500);
  // 0.1.140 (READER-1, ticket 1422): the OCR tuning sample upload is removed
  // (SENTRY uses IRIS now). The 404 bookkeeping stays local; nothing is sent.
}

// Resolve an OCR'd chat name to one real citizen .
// Candidates go in tiers: what OCR showed, then look-alike repairs (1/l/I,
// 0/O...), then separator edits (an underscore only where OCR saw a gap).
// Within a tier a candidate is accepted only if it is the ONLY one that
// resolves; if several resolve (SynthAlfa vs SynthA1fa) the spelling
// OCR produced most often across frames wins once seen 2+ times, otherwise
// nothing is accepted yet.
function noteOcrVotes(tags) {
  if (!state.ocrVotes) state.ocrVotes = new Map();
  for (const tag of tags) {
    const key = String(tag.handle || "").toLowerCase();
    if (key) state.ocrVotes.set(key, (state.ocrVotes.get(key) || 0) + 1);
  }
  boundMap(state.ocrVotes, 2000);
}

async function resolveCandidate(name, opts) {
  const key = String(name || "").toLowerCase();
  if (!key || isUnknownHandle(key)) return null;
  const cached = state.briefCache.get(key);
  if (cached) return cached;
  try {
    const brief = await SentryApi.citizen(name, { hudLookup: true });
    if (SentryApi.isConfirmedCitizen(brief)) return brief;
    rememberUnknown(name, SentryApi.missTtlMs ? SentryApi.missTtlMs(404) : 10 * 60 * 1000);
    return null;
  } catch (err) {
    if (err && (err.status === 404 || err.status === 400)) {
      rememberUnknown(name, SentryApi.missTtlMs ? SentryApi.missTtlMs(404) : 10 * 60 * 1000);
      return null;
    }
    if (opts && opts.soft) return null; // a failed look-alike check never sinks a good read
    throw err;
  }
}

function canonicalHandle(brief, fallback) {
  // profile.handle is the RSI handle (lower-cased); display_name is the
  // moniker, which is NOT a handle. Keep the candidate's casing when equal.
  const h = String(((brief && brief.profile) || {}).handle || "").trim();
  if (!h || h.toLowerCase() === String(fallback || "").toLowerCase()) return fallback;
  return h;
}

// Names SENTRY has no record of yet . Re-requested without
// scrape=0 so the server queues an RSI fetch, with backoff 30s, 1m, 2m, then
// every 5m, for up to an hour. Added to contacts once finalized and not a stub.
const PENDING_BACKOFF_MS = [30e3, 60e3, 120e3, 300e3];
const PENDING_MAX_AGE_MS = 60 * 60 * 1000;
const PENDING_MAX = 40;
const PENDING_HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,59}$/;

function queuePendingName(name, contact) {
  const NP = window.NameParse || {};
  const key = String(name || "").toLowerCase();
  if (!state.pendingNames) state.pendingNames = new Map();
  if (!PENDING_HANDLE_RE.test(String(name || "")) || state.pendingNames.has(key)) return false;
  if (NP.isCommonWord && NP.isCommonWord(name)) return false;
  if (state.pendingDone && state.pendingDone.has(key)) return false;
  if (state.pendingNames.size >= PENDING_MAX) return false;
  state.pendingNames.set(key, { name: String(name), tries: 0, next: Date.now(), first: Date.now(), contact: contact !== false });
  readerLog("info", `pending: ${name} not in SENTRY yet; asking SENTRY to fetch it`);
  return true;
}

function pendingReady(brief) {
  return SentryApi.isConfirmedCitizen(brief) && (!SentryApi.isFinalized || SentryApi.isFinalized(brief));
}

async function pollPendingNames(now = Date.now()) {
  if (!state.pendingNames || !state.pendingNames.size) return [];
  if (!state.pendingDone) state.pendingDone = new Set();
  const added = [];
  let budget = 2; // at most two requests per reader pass
  for (const [key, p] of [...state.pendingNames]) {
    if (budget <= 0) break;
    if (now - p.first > PENDING_MAX_AGE_MS) {
      state.pendingNames.delete(key);
      state.pendingDone.add(key);
      readerLog("info", `pending: gave up on ${p.name} after 1h`);
      continue;
    }
    if (p.next > now) continue;
    budget -= 1;
    let brief = null;
    let status = 0;
    try {
      brief = await SentryApi.citizen(p.name, { skipCache: true });
    } catch (err) {
      status = (err && err.status) || 0;
    }
    if (brief && pendingReady(brief)) {
      const canon = canonicalHandle(brief, p.name);
      state.pendingNames.delete(key);
      state.pendingDone.add(key);
      state.unknownHandles.delete(key);
      if (!state.ocrResolved) state.ocrResolved = new Map();
      state.ocrResolved.set(key, canon);
      state.briefCache.set(canon.toLowerCase(), brief);
      boundMap(state.ocrResolved, 500);
      boundMap(state.briefCache, 400);
      // 0.1.118: lookup-only names (toggle off) are cached, not added to Contacts.
      if (p.contact !== false) added.push(canon);
      readerLog("info", `pending: ${p.name} is now in SENTRY; ${p.contact !== false ? "added" : "cached (lookup only)"}`);
      continue;
    }
    if (status === 404 || status === 400) {
      // RSI itself has no such citizen: an OCR misread. Stop asking.
      state.pendingNames.delete(key);
      state.pendingDone.add(key);
      readerLog("info", `pending: ${p.name} does not exist on RSI; dropped`);
      continue;
    }
    p.tries += 1;
    p.next = now + PENDING_BACKOFF_MS[Math.min(p.tries - 1, PENDING_BACKOFF_MS.length - 1)];
  }
  if (added.length && native && native.recordContacts) await native.recordContacts(added);
  return added;
}

// Text before a name sometimes gets glued on ("onsSynthArgos",
// "isLoesLlSynthDevil"). If the read ends with a name already confirmed, or
// one read on its own in 2+ frames, that stable form is tried right after the
// exact read.
function stableSuffix(read) {
  const low = String(read || "").toLowerCase();
  let best = "";
  const consider = (key) => {
    if (key.length >= 5 && key.length < low.length && low.endsWith(key) && key.length > best.length) best = key;
  };
  if (state.ocrResolved) for (const key of state.ocrResolved.keys()) consider(key);
  if (state.ocrVotes) for (const [key, n] of state.ocrVotes) if (n >= 2) consider(key);
  return best ? String(read).slice(-best.length) : "";
}

async function lookupWithVariants(tag) {
  const NP = window.NameParse || {};
  const read = String(tag.handle || "");
  if (!state.ocrResolved) state.ocrResolved = new Map();
  const known = state.ocrResolved.get(read.toLowerCase());
  if (known && state.briefCache.get(known.toLowerCase())) {
    tag.ocrHandle = read;
    tag.handle = known;
    return state.briefCache.get(known.toLowerCase());
  }
  const stable = stableSuffix(read);
  const alts = [...(stable ? [stable] : []), ...(Array.isArray(tag.alts) ? tag.alts : [])];
  const gapAlts = alts.filter((a) => a.includes("_") && !read.includes("_"));
  const plainAlts = alts.filter((a) => !gapAlts.includes(a));
  const look = (h) => (NP.lookalikeVariants ? NP.lookalikeVariants(h, 6) : []);
  const sep = (h) => (NP.separatorVariants ? NP.separatorVariants(h) : []);
  const tiers = [
    [read, ...plainAlts],
    [...look(read), ...plainAlts.flatMap((a) => look(a))],
    [...gapAlts, ...sep(read)],
  ];
  const tried = new Set();
  for (let t = 0; t < tiers.length; t += 1) {
    const cands = tiers[t].filter((c) => c && !tried.has(c.toLowerCase()));
    cands.forEach((c) => tried.add(c.toLowerCase()));
    const hits = [];
    for (const c of cands) {
      const brief = await resolveCandidate(c);
      if (brief) {
        const canon = canonicalHandle(brief, c);
        if (!hits.some((h) => h.canon.toLowerCase() === canon.toLowerCase())) hits.push({ cand: c, canon, brief });
      }
    }
    // An exact read that resolves is still checked against its 1/l/I/0/O
    // look-alikes before it is trusted.
    if (t === 0 && hits.length === 1) {
      for (const c of look(read)) {
        if (tried.has(c.toLowerCase())) continue;
        tried.add(c.toLowerCase());
        const brief = await resolveCandidate(c, { soft: true });
        if (brief) {
          const canon = canonicalHandle(brief, c);
          if (!hits.some((h) => h.canon.toLowerCase() === canon.toLowerCase())) hits.push({ cand: c, canon, brief });
        }
      }
    }
    if (!hits.length) continue;
    let pick = null;
    if (hits.length === 1) {
      pick = hits[0];
    } else {
      const votes = (h) => (state.ocrVotes && state.ocrVotes.get(h.cand.toLowerCase())) || 0;
      const ranked = [...hits].sort((a, b) => votes(b) - votes(a));
      if (votes(ranked[0]) >= 2 && votes(ranked[0]) > votes(ranked[1])) pick = ranked[0];
      readerLog("info", `ambiguous ${read}: ${hits.map((h) => `${h.canon}(${votes(h)})`).join(" / ")} -> ${pick ? pick.canon : "wait"}`);
      if (!pick) {
        const e = new Error("ambiguous");
        e.status = 409;
        throw e;
      }
    }
    if (pick.canon !== read) readerLog("info", `matched ${read} as ${pick.canon}`);
    state.ocrResolved.set(read.toLowerCase(), pick.canon);
    state.briefCache.set(pick.canon.toLowerCase(), pick.brief);
    boundMap(state.ocrResolved, 500);
    boundMap(state.briefCache, 400);
    tag.ocrHandle = read;
    tag.handle = pick.canon;
    return pick.brief;
  }
  // Nothing matched in SENTRY yet. A name read the same way in 2+ frames is
  // queued so SENTRY fetches it from RSI and the reader re-checks it later.
  const votes = (state.ocrVotes && state.ocrVotes.get(read.toLowerCase())) || 0;
  if (votes >= 2 && !stable) queuePendingName(read, tag.contact !== false);
  const e = new Error("not found");
  e.status = 404;
  throw e;
}

// 0.1.110: names skipped while lookups are backing off are queued here and
// retried on the next passes instead of being dropped silently.
const DEFERRED_LOOKUP_MAX = 40;
const DEFERRED_LOOKUP_MAX_AGE_MS = 15 * 60 * 1000;
const DEFERRED_LOOKUPS_PER_PASS = 10;

function deferLookup(tag, now = Date.now()) {
  const key = String((tag && tag.handle) || "").toLowerCase();
  if (!key) return false;
  if (!state.deferredLookups) state.deferredLookups = new Map();
  const cur = state.deferredLookups.get(key);
  if (cur) { cur.tag = { ...tag }; return false; }
  if (state.deferredLookups.size >= DEFERRED_LOOKUP_MAX) {
    const oldest = state.deferredLookups.keys().next().value;
    state.deferredLookups.delete(oldest);
  }
  state.deferredLookups.set(key, { tag: { ...tag }, at: now });
  return true;
}

function mergeDeferredLookups(tags, now = Date.now()) {
  const out = [...(tags || [])];
  const q = state.deferredLookups;
  if (!q || !q.size) return out;
  if (SentryApi.isBusy && SentryApi.isBusy()) return out;
  const seen = new Set(out.map((t) => String(t.handle || "").toLowerCase()));
  let added = 0;
  for (const [key, d] of [...q]) {
    if (now - d.at > DEFERRED_LOOKUP_MAX_AGE_MS) { q.delete(key); continue; }
    if (seen.has(key)) continue;
    if (added >= DEFERRED_LOOKUPS_PER_PASS) break;
    out.push({ ...d.tag, contact: d.tag.contact, deferred: true });
    seen.add(key);
    added += 1;
  }
  if (added) readerLog("info", `retrying ${added} queued lookup(s) after backoff`);
  return out;
}

async function applyHudPass(tags) {
  try {
    await applyHudPassInner(tags);
  } catch (err) {
    readerLog("error", `pass failed: ${err && (err.stack || err.message) || err}`.slice(0, 400));
  }
}

// 0.1.118: shared players the receiver's source toggles kept OFF the contact
// lists are still looked up with SENTRY (and cached) so profiles are ready.
// One lookup per tick on the lookup lane; backoff (429) simply pauses the queue.
const SHARED_LOOKUP_MAX = 200;
const SHARED_LOOKUP_TICK_MS = 1500;
const sharedLookupQueue = new Map();
let sharedLookupTimer = null;
function queueSharedLookups(handles) {
  for (const h of Array.isArray(handles) ? handles : []) {
    const name = String(h || "").trim();
    const key = name.toLowerCase();
    if (!name || state.briefCache.has(key) || sharedLookupQueue.has(key)) continue;
    if (sharedLookupQueue.size >= SHARED_LOOKUP_MAX) break;
    sharedLookupQueue.set(key, name);
  }
  if (sharedLookupQueue.size && !sharedLookupTimer) sharedLookupTimer = setTimeout(drainSharedLookup, SHARED_LOOKUP_TICK_MS);
}
async function drainSharedLookup() {
  sharedLookupTimer = null;
  const next = sharedLookupQueue.entries().next();
  if (next.done) return;
  const [key, name] = next.value;
  let retryLater = false;
  try {
    if (!state.briefCache.has(key)) {
      const brief = await SentryApi.citizen(name, { hudLookup: true });
      if (brief) {
        state.briefCache.set(key, brief);
        boundMap(state.briefCache, 400);
      }
    }
  } catch (err) {
    retryLater = Boolean(err && (err.status === 429 || /429|backoff|too many/i.test(String(err.message || ""))));
  }
  if (!retryLater) sharedLookupQueue.delete(key);
  if (sharedLookupQueue.size) sharedLookupTimer = setTimeout(drainSharedLookup, retryLater ? 30000 : SHARED_LOOKUP_TICK_MS);
}

// 0.1.118: reader contact origin. 0.1.121: global chat or HUD / scan only; names
// from other chat-region tags (party, org, friends) count as name reader (hud).
function readerOrigin(tag) {
  const ch = String((tag && tag.channel) || "").toUpperCase();
  if (ch === "GLOBAL" || (tag && tag.global === true)) return "global_chat";
  return "hud";
}

async function applyHudPassInner(tags) {
  const passGen = hudAuthGen;
  if (!isHudPassActive(passGen)) return;
  const enriched = [];
  const contactHandles = [];
  // 0.1.140 (READER-1, ticket 1422): the reader debug capture (debugHits /
  // sendReaderDebug) is removed; SENTRY uses IRIS now.
  noteOcrVotes(tags);
  try { await pollPendingNames(); } catch (err) { readerLog("warn", `pending poll failed: ${err && err.message}`); }
  const work = mergeDeferredLookups(tags.slice(0, 10));
  let deferredNow = 0;
  for (const tag of work) {
    const key = String(tag.handle || "").toLowerCase();
    if (state.ocrIgnore.has(key)) continue;
    let brief = null;
    let sentry = "";
    if (SentryApi.isBusy && SentryApi.isBusy() && !(state.ocrResolved && state.ocrResolved.has(key))) {
      sentry = "backoff";
      if (deferLookup(tag)) deferredNow += 1;
      continue;
    }
    try {
      // Always resolves to the citizen's real handle (never the OCR spelling).
      brief = await lookupWithVariants(tag);
      sentry = "200";
      if (state.deferredLookups) state.deferredLookups.delete(key);
    } catch (err) {
      if (err && err.busy) {
        // 0.1.110: SENTRY asked us to wait; queue the name and retry it later.
        sentry = "backoff";
        if (deferLookup(tag)) deferredNow += 1;
        continue;
      }
      if (state.deferredLookups) state.deferredLookups.delete(key);
      sentry = err && err.status === 404 ? "404" : (err && err.status === 409 ? "ambiguous" : "error");
      if (err && err.status === 404) reportOcrNegative(tag, "overlay-api-negative");
      continue;
    }
    if (!SentryApi.isConfirmedCitizen(brief)) continue;
    if (state.ocrIgnore.has(String(tag.handle).toLowerCase())) continue;
    // 0.1.118: tag each contact with where it was seen (shared intel origin).
    if (tag.contact !== false) contactHandles.push({ handle: tag.handle, origin: readerOrigin(tag) });
    if (tag.deferred) continue; // no longer on screen: Players list only, no HUD tag
    // 0.1.118: looked up (and cached) only; no HUD tag and no extra intel call.
    if (tag.tag === false) continue;
    const main = SentryApi.mainMembership(brief.memberships || []);
    let intel = null;
    try { intel = await SentryApi.intel("citizen", tag.handle); } catch { intel = null; }
    const summary = intel && intel.summary;
    enriched.push({
      ...tag,
      // 0.1.138 (OPT-138-15): the looked-up records stay on the tag so the
      // info builder can order the fields the user picked. The payload sent
      // to the overlay only carries the built lines, never the records.
      brief,
      intel,
      display: (brief.profile && brief.profile.display_name) || tag.handle,
      org: main ? main.organization_sid : "",
      reputation: summary ? (summary.own_reputation ?? summary.incoming_reputation) : null,
      tags: IntelTags.combinedTagLabels(intel),
      notes: summary ? summary.note_count : 0,
      placement: state.settings.tagPlacement,
    });
  }
  // Issue : the observed plate stance stays on the enriched tag
  // (tag.plateStance, set by the reader's confirmed-colour lookup in
  // ocr.js) so the info builder can render it and the contact rows can
  // expose it locally. The lookup records stay local; nothing here is
  // uploaded.
  const uniqueContacts = [...new Map(contactHandles.map((h) => [String(h.handle || h).toLowerCase(), h])).values()];
  const stanceByKey = new Map();
  for (const t of Array.isArray(tags) ? tags : []) {
    if (!t || typeof t !== "object") continue;
    const k = String(t.handle || "").trim().toLowerCase();
    if (k && (t.plateStance === "hostile" || t.plateStance === "ally" || t.plateStance === "neutral")) {
      stanceByKey.set(k, t.plateStance);
    }
  }
  if (native.recordContacts && uniqueContacts.length) {
    await native.recordContacts(uniqueContacts.map((c) => {
      const k = String((c && c.handle) || "").trim().toLowerCase();
      const stance = stanceByKey.get(k);
      return stance ? { ...c, plateStance: stance } : c;
    }));
  }
  // 0.1.138 (OPT-138-08): tag every enriched tag with its name-reader type
  // (target/party/globalChat/nearby) from the shared classifier; party
  // handles come from the recorded contact rows (row.party flag).
  if (NameTagType) {
    let partyHandles = new Set();
    let contactRows = [];
    try {
      if (native.listContacts) contactRows = await native.listContacts();
    } catch (err) {
      readerLog("warn", `contact rows unavailable: ${err && err.message}`);
    }
    partyHandles = partyHandlesFromContacts(contactRows);
    for (const tag of enriched) tag.type = NameTagType.classifyTag(tag, { partyHandles });
    // 0.1.138 (OPT-138-16): hostile targets keep the red outline; the
    // hostile flag comes from the same contact rows (row.hostile).
    const hostileHandles = hostileHandlesFromContacts(contactRows);
    for (const tag of enriched) {
      if (hostileHandles.has(String(tag.handle || "").trim().toLowerCase())) tag.hostile = true;
    }
  }
  // 0.1.138 (OPT-138-18): only fields some enabled type actually uses are
  // fetched. Fields nobody selected never trigger a lookup.
  const needed = fieldsNeededForPass(enriched);
  // 0.1.138 (OPT-138-18): org records for orgActivities are fetched in the
  // background (session cache by org SID, backoff-aware). When they are not
  // ready yet the first updateHud goes out without the activity lines and a
  // second one repaints the tags when the records arrive.
  const orgReady = await prepareOrgRecords(enriched, needed);
  // 0.1.139 (REP-139-35): community reputation entries are fetched once per
  // pass (one batch call, never per tile) and NEVER block the tags. The
  // lookup is started WITHOUT awaiting: the first updateHud below goes out
  // immediately with the existing info lines (the 0.1.138 picture), and a
  // later repaint adds the reputation when the entries arrive. A slow or
  // 404 API therefore never delays or breaks a tag. Off (default) or fields
  // unselected: no targets, no requests, nothing changes.
  const repNeeded = reputationFieldsNeeded(enriched);
  if (repNeeded) {
    // Fire-and-forget. fetchReputationForPass never throws and mutates the
    // same tag objects in place; when an entry lands on a tag before the
    // redraw timer fires, the redraw still repaints it (idempotent).
    fetchReputationForPass(enriched).catch(() => { /* never block or break */ });
  }
  // 0.1.138 (OPT-138-15): build each tag's info lines with the per-type
  // fields, then send only the lines (never the raw brief/intel records).
  const outTags = enriched.map((tag) => {
    const lines = infoLinesForTag(tag);
    const { brief, intel, orgRecords, reputation, ...rest } = tag;
    void brief; void intel; void orgRecords; void reputation;
    // Issue : the raw sampled colour stays a reader-side detail; only
    // the stance (hostile/ally/neutral) travels on the HUD payload.
    delete rest.plateColour;
    return { ...rest, info: lines };
  });
  if (!isHudPassActive(passGen)) return;
  // 0.1.140 (DEV-NEXT-TAG-1): retention. Names the reader flags as gone
  // this pass (deferred = no longer on screen, tag === false = looked up
  // only) are retired immediately; the rest keep their last-seen stamp,
  // so a name this pass missed (backoff, OCR drop) keeps its last tag
  // for a short hold window instead of vanishing right away.
  const nowMs = Date.now();
  if (tagRet) {
    const retired = (Array.isArray(tags) ? tags : []).filter(
      (t) => t && (t.deferred === true || t.tag === false)
    );
    if (retired.length) TagRetention.retire(tagRet, retired);
    TagRetention.applyPass(tagRet, outTags, nowMs);
  }
  // Full current set: this pass's tags first, then tags retained from a
  // recent pass this one missed.
  const retained = tagRet
    ? TagRetention.retainedTags(tagRet, nowMs, TAG_HOLD_MS, outTags)
    : [];
  const fullTags = retained.length ? outTags.concat(retained) : outTags;
  try {
    await native.updateHud({
      tags: fullTags,
    });
    lastHudPayload = fullTags;
  } catch (err) {
    readerLog("warn", `HUD update failed: ${err && err.message}`);
  }
  if (!isHudPassActive(passGen)) return;
  if (!orgReady) scheduleOrgRecordsRedraw(enriched);
  if (repNeeded) scheduleReputationRedraw(enriched);
  if (deferredNow) {
    readerLog("info", `lookups waiting for SENTRY backoff: ${deferredNow} queued (${state.deferredLookups.size} total), will retry`);
  }
  if (tags.length) {
    readerLog("info", `pass: read=${tags.slice(0, 10).map((t) => t.handle).join(",")} confirmed=${contactHandles.join(",") || "-"} hud=${enriched.length}`.slice(0, 500));
  }
  if (contactsBus && contactHandles.length) contactsBus.postMessage({ type: "seen", handles: contactHandles });
  const targeted = enriched.find((tag) => tag.targeted);
  if (targeted && state.settings.autoOpenTargeted !== false) {
    const cached = state.briefCache.get(targeted.handle.toLowerCase());
    if (cached) renderCitizen(cached);
    else loadBrief("citizen", targeted.handle, { skipCache: true });
  } else if (enriched[0]) {
    const cached = state.briefCache.get(enriched[0].handle.toLowerCase());
    if (cached) renderCitizen(cached);
  }
}