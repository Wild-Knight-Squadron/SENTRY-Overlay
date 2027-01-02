// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
/* Shared Share Group picker (SENTRY-Web + Overlay). Private-first.
 *
 * API notes:
 * - Preferred: GET /api/v1/intel/lists/picker → { groups, lists, default_list_id, manage_url }
 * groups = eligible Share Groups (members-only groups the user is in, private groups they created).
 * API visibility "public" means members only: the server never shows a group to non-members.
 * Sharing pickers also hide groups marked can_share === false or ignored :
 * mergeShareSuggest(api, q, results, { shareOnly: true }) drops group suggestions the user cannot
 * share into; mentions keep the default unfiltered merge.
 * - Fallback while picker is unreleased: GET /intel/groups (owned) + /intel/groups/memberships
 * + /intel/lists (legacy dissemination lists) + /intel/defaults.
 * - Typeahead still uses GET /api/v1/intel/suggest; Overlay merges eligible Share Groups client-side.
 * - Share delivery keeps existing { to_type, to_id } chips (citizen | organization | group).
 */
(function (root) {
  const MANAGE_URL = "https://sentry.wildknightsquadron.com/intel.html#lists";
  const SUGGEST_PLACEHOLDER = "citizens, orgs, Share Groups";

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function destItem(d) {
    const type = d.to_type || d.type || "citizen";
    const id = d.to_id || d.id;
    return {
      type,
      id,
      to_type: type,
      to_id: id,
      label: d.label || d.name || id,
      avatar_url: d.avatar_url,
    };
  }

  function applyDestinations(fn, rows) {
    if (typeof fn !== "function") return;
    fn((rows || []).map(destItem));
  }

  function groupVisibility(g) {
    return String((g && g.visibility) || "private").toLowerCase();
  }

  function eligibleGroups(owned, memberships) {
    const out = [];
    const seen = new Set();
    (owned || []).forEach((g) => {
      if (!g || g.id == null) return;
      const vis = groupVisibility(g);
      // Private groups the user created, plus members-only ("public") groups they created.
      if (vis !== "private" && vis !== "public") return;
      const id = String(g.id);
      if (seen.has(id)) return;
      seen.add(id);
      out.push(Object.assign({}, g, { id, eligibility: "created" }));
    });
    (memberships || []).forEach((g) => {
      if (!g || g.id == null) return;
      if (groupVisibility(g) !== "public") return;
      const id = String(g.id);
      if (seen.has(id)) return;
      seen.add(id);
      out.push(Object.assign({}, g, { id, eligibility: "member" }));
    });
    return out;
  }

  // Sharing-side guard: a group the server marks unshareable or that the user
  // ignored must never appear in a sharing picker (dropdown, autocomplete or
  // default prefill). Unknown permission is NOT covered here: picker rows
  // carry no can_share flag because the picker endpoint already filters to
  // shareable groups. The sharing gate uses groupCanShare() instead.
  function groupShareable(g) {
    if (!g) return false;
    if (g.can_share === false) return false;
    const ignored = g.ignored || g.ignored_by_me || g.is_ignored;
    if (ignored) return false;
    return true;
  }

  function groupIgnored(g) {
    return Boolean(g && (g.ignored || g.ignored_by_me || g.is_ignored));
  }

  // Sharing gate, per picker source:
  // - picker source: the picker endpoint already filtered to shareable
  // groups, so a row with no can_share flag is shareable unless explicitly
  // marked unshareable or ignored.
  // - fallback source: memberships carry unknown permissions, so only a row
  // explicitly marked can_share === true and not ignored passes; groups
  // missing from the permission list stay unknown and are omitted.
  function groupCanShare(g, source) {
    if (!g) return false;
    if (groupIgnored(g)) return false;
    if (g.can_share === false) return false;
    return source === "fallback" ? g.can_share === true : g.can_share !== false;
  }

  function shareGroupsFromPicker(data, opts) {
    const shareOnly = Boolean(opts && opts.shareOnly);
    const groups = (data && data.groups) || [];
    const lists = (data && data.lists) || [];
    const out = [];
    const seen = new Set();
    groups.forEach((g) => {
      // Default (Settings, mentions) keeps every group. Sharing callers opt in
      // to shareOnly: groups the picker data marks unshareable, that the user
      // ignored, or (fallback source) with unknown permission stay in the
      // shared picker data but never leave a sharing picker.
      if (shareOnly && !groupCanShare(g, data && data.source)) return;
      const id = String(g.id);
      seen.add("group:" + id);
      out.push({
        kind: "group",
        id,
        name: g.name,
        visibility: g.visibility || "private",
        is_default: Boolean(g.is_default),
        is_owner: Boolean(g.is_owner || g.owned || g.eligibility === "created"),
        eligibility: g.eligibility,
        destinations: [{ to_type: "group", to_id: id, type: "group", id, label: g.name }],
      });
    });
    lists.forEach((l) => {
      const key = "list:" + l.id;
      if (seen.has(key)) return;
      out.push({
        kind: "list",
        id: String(l.id),
        name: l.name,
        is_default: Boolean(l.is_default),
        destinations: l.destinations || [],
      });
    });
    return out;
  }

  // Delete/default only for groups the signed-in user created (or legacy lists they own).
  // Group memberships are share targets, not something Overlay should offer to delete.
  function canManageGroup(g) {
    if (!g) return false;
    if (g.kind === "list") return true;
    if (g.is_owner === true || g.owned === true) return true;
    if (g.eligibility === "created") return true;
    return groupVisibility(g) === "private";
  }

  function statusOf(err) {
    return Number((err && err.status) || 0);
  }

  // Reconcile fallback groups (owned + public memberships) against
  // GET /api/v1/intel/share-groups WITHOUT mutating them: each row gets a
  // server-side can_share flag stamped from the permission list when the
  // endpoint is available (an explicit list is authoritative: a group missing
  // from it gets can_share false, unknown permission). The shared rows the
  // permission list does not mark shareable are never mutated, so Settings
  // keeps showing every group including ignored ones. The fallback rows keep
  // whatever permission they already carried (the memberships endpoint may
  // flag some); the sharing gate decides from that stamp alone.
  async function stampShareable(api, groups) {
    let resp;
    try {
      resp = await api("/api/v1/intel/share-groups");
    } catch (_) {
      return groups;
    }
    const rows = Array.isArray(resp) ? resp : ((resp && resp.groups) || []);
    const byId = new Map();
    rows.forEach((g) => {
      if (!g || g.id == null) return;
      byId.set(String(g.id), g);
    });
    return groups.map((g) => {
      const match = byId.get(String(g && g.id));
      if (match) {
        // The permission list is authoritative for groups it carries.
        return Object.assign({}, g, { can_share: match.can_share !== false });
      }
      // Not on the permission list: unknown permission unless the row itself
      // explicitly marks the group shareable and not ignored.
      if (g.can_share === true && !groupIgnored(g)) return g;
      return Object.assign({}, g, { can_share: false });
    });
  }

  let pickerCache = null;

  function clearPickerCache() {
    pickerCache = null;
  }

  async function loadPicker(api) {
    if (pickerCache && (Date.now() - pickerCache.ts) < 30000) return pickerCache.data;
    if (typeof api !== "function") {
      const data = { groups: [], lists: [], manage_url: MANAGE_URL, source: "none" };
      pickerCache = { ts: Date.now(), data };
      return data;
    }
    try {
      const data = await api("/api/v1/intel/lists/picker");
      if (data && (Array.isArray(data.groups) || Array.isArray(data.lists))) {
        const normalized = {
          groups: data.groups || [],
          lists: data.lists || [],
          default_list_id: data.default_list_id,
          manage_url: data.manage_url || MANAGE_URL,
          defaults: data.defaults || [],
          source: "picker",
        };
        pickerCache = { ts: Date.now(), data: normalized };
        return normalized;
      }
    } catch (err) {
      const code = statusOf(err);
      if (code && code !== 404 && code !== 400 && code !== 501) throw err;
    }
    const safe = async (path) => {
      try {
        return await api(path);
      } catch (err) {
        const code = statusOf(err);
        if (code === 404 || code === 400 || code === 501) return {};
        throw err;
      }
    };
    const groupsResp = await safe("/api/v1/intel/groups");
    const memResp = await safe("/api/v1/intel/groups/memberships");
    const listsResp = await safe("/api/v1/intel/lists");
    const defaultsResp = await safe("/api/v1/intel/defaults");
    let groups = eligibleGroups(groupsResp.groups || [], memResp.groups || []);
    groups = await stampShareable(api, groups);
    const lists = listsResp.lists || [];
    const defList = lists.find((l) => l.is_default);
    const data = {
      groups,
      lists,
      default_list_id: defList && defList.id,
      manage_url: MANAGE_URL,
      defaults: defaultsResp.defaults || [],
      source: "fallback",
    };
    pickerCache = { ts: Date.now(), data };
    return data;
  }

  async function loadPickerFallback(api) {
    return loadPicker(api);
  }

  // Shareable group ids as strings (explicitly marked, not ignored), for
  // share-picking callers and local suggestion filters.
  async function shareableGroupIds(api) {
    try {
      const data = await loadPicker(api);
      return shareGroupsFromPicker(data, { shareOnly: true })
        .filter((g) => g.kind === "group")
        .map((g) => String(g.id));
    } catch (_) {
      return [];
    }
  }

  // shareOnly (sharing pickers): keep a group suggestion only when it is
  // explicitly shareable per the picker permission data. Citizens and
  // organizations are never filtered; ids compare as strings, never against
  // legacy list ids. On picker load failure only groups explicitly marked
  // can_share === true survive; unknown or unshareable group rows are dropped
  // and existing shares are never cleared here (chips are added separately).
  async function mergeShareSuggest(api, q, results, opts) {
    const shareOnly = Boolean(opts && opts.shareOnly);
    const out = (results || []).slice();
    const seen = new Set(out.map((r) => `${r.type}:${r.id}`));
    try {
      const data = await loadPicker(api);
      const needle = String(q || "").toLowerCase();
      let items;
      let allowed = null;
      if (shareOnly) {
        items = shareGroupsFromPicker(data, { shareOnly: true });
        // Legacy list ids share the numeric id space with group ids, so the
        // allow set is built from group rows only.
        allowed = new Set(items.filter((g) => g.kind === "group").map((g) => String(g.id)));
        items = items.filter((g) => allowed.has(String(g.id)));
        const keep = [];
        out.forEach((r) => {
          // Server suggest rows carry every membership and may be marked
          // unshareable or ignored themselves; drop those even when the group
          // is otherwise eligible.
          if (r && r.type === "group" && (!allowed.has(String(r.id)) || !groupShareable(r))) return;
          keep.push(r);
        });
        out.length = 0;
        keep.forEach((r) => out.push(r));
      } else {
        items = shareGroupsFromPicker(data);
      }
      items.forEach((g) => {
        const name = String(g.name || "");
        if (needle && !name.toLowerCase().includes(needle) && String(g.id) !== String(q)) return;
        // Typeaheads share citizen/org/group rows. Legacy lists apply via the Share Group dropdown.
        if (g.kind === "list") return;
        const item = { id: String(g.id), type: "group", label: name };
        const key = "group:" + item.id;
        if (seen.has(key)) return;
        seen.add(key);
        out.push(item);
      });
    } catch (_) {
      if (shareOnly) {
        // Load failure must not clear shares or block the typeahead: keep
        // citizens and organizations and any group explicitly marked
        // shareable (can_share === true) and not ignored; drop unknown or
        // unshareable group rows. Permission is unknown here, so the gate
        // fails closed.
        for (let i = out.length - 1; i >= 0; i -= 1) {
          const r = out[i];
          if (r && r.type === "group" && !groupCanShare(r, "fallback")) out.splice(i, 1);
        }
      }
      /* suggest still works without picker */
    }
    return out;
  }

  function manageHref(url) {
    return escapeHtml(url || MANAGE_URL);
  }

  async function mount(host, opts) {
    if (!host) return null;
    opts = opts || {};
    const api = opts.api;
    const apply = opts.applyDestinations;
    const skipPrefill = Boolean(opts.skipPrefill);
    host.classList.add("dissem-picker");
    if (typeof api !== "function") {
      host.innerHTML = `<p class="muted dissem-picker-empty"><a href="${manageHref(MANAGE_URL)}" data-external>Create a Share Group</a></p>`;
      return null;
    }
    host.innerHTML = '<p class="muted dissem-picker-status">Loading Share Groups…</p>';
    let data;
    try {
      data = await loadPicker(api);
    } catch (err) {
      host.innerHTML = `<p class="muted">Could not load Share Groups. <a href="${manageHref(MANAGE_URL)}" data-external>Manage Share Groups</a></p>`;
      return null;
    }
    const items = shareGroupsFromPicker(data, { shareOnly: true });
    const manage = (data && data.manage_url) || MANAGE_URL;
    if (!items.length) {
      host.innerHTML = `<p class="dissem-picker-empty"><a class="dissem-picker-manage" href="${manageHref(manage)}" data-external>Create a Share Group</a></p>`;
      return data;
    }
    const optsHtml = items.map((g) =>
      `<option value="${escapeHtml(g.kind)}:${escapeHtml(g.id)}">${escapeHtml(g.name)}${g.is_default ? " (default)" : ""}</option>`
    ).join("");
    host.innerHTML = `
      <div class="dissem-picker-row">
        <select class="dissem-picker-select" aria-label="Apply Share Group">
          <option value="">Choose a Share Group…</option>
          ${optsHtml}
        </select>
        <a class="dissem-picker-manage" href="${manageHref(manage)}" data-external>Manage Share Groups</a>
      </div>`;
    const sel = host.querySelector("select");
    const run = (value) => {
      if (!value) return;
      const item = items.find((g) => `${g.kind}:${g.id}` === value);
      if (!item) return;
      applyDestinations(apply, item.destinations || []);
    };
    sel.addEventListener("change", () => run(sel.value));
    if (!skipPrefill) {
      const def = items.find((g) => g.is_default)
        || items.find((g) => g.kind === "list" && String(g.id) === String(data.default_list_id));
      if (def) {
        sel.value = `${def.kind}:${def.id}`;
        applyDestinations(apply, def.destinations || []);
      }
    }
    return data;
  }

  function fieldMarkup(opts) {
    opts = opts || {};
    const group = opts.group || "share";
    const hint = opts.hint || "(empty = private)";
    const extraClass = opts.className ? ` ${opts.className}` : "";
    return `<label class="share-with-field${extraClass}">
      <span class="share-with-label">Share with <span class="muted">${escapeHtml(hint)}</span></span>
      <div data-dissem-picker="${escapeHtml(group)}"></div>
      <div class="intel-ac-chips" data-chips="${escapeHtml(group)}"></div>
      <input class="intel-ac-input" data-ac="${escapeHtml(group)}" placeholder="${escapeHtml(SUGGEST_PLACEHOLDER)}" autocomplete="off">
      <div class="intel-ac-results" data-ac-results="${escapeHtml(group)}" hidden></div>
    </label>`;
  }

  function collectChips(root, group) {
    const key = group || "share";
    const scope = root || (typeof document !== "undefined" ? document : null);
    if (!scope || !scope.querySelectorAll) return [];
    return Array.from(scope.querySelectorAll(`[data-chips="${key}"] [data-type]`)).map((el) => ({
      to_type: el.getAttribute("data-type"),
      to_id: el.getAttribute("data-id"),
    }));
  }

  function normalizeGroupMember(m) {
    if (!m) return null;
    let type = String(m.member_type || m.to_type || m.type || "citizen").toLowerCase();
    if (type === "org" || type === "organisation") type = "organization";
    if (type !== "citizen" && type !== "organization") return null;
    const id = m.member_id || m.to_id || m.id;
    if (id == null || String(id).trim() === "") return null;
    const mid = String(id);
    return {
      member_type: type,
      member_id: mid,
      type,
      id: mid,
      to_type: type,
      to_id: mid,
      label: String(m.label || m.name || mid),
    };
  }

  function groupMembers(g) {
    const raw = (g && (g.members || g.group_members)) || [];
    const out = [];
    const seen = new Set();
    (Array.isArray(raw) ? raw : []).forEach((m) => {
      const n = normalizeGroupMember(m);
      if (!n) return;
      const key = `${n.member_type}:${n.member_id.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(n);
    });
    return out;
  }

  function membersPutBody(members) {
    return {
      members: (members || []).map((m) => {
        const n = normalizeGroupMember(m);
        return n ? { member_type: n.member_type, member_id: n.member_id } : null;
      }).filter(Boolean),
    };
  }

  function membersEndpoint(id) {
    return `/api/v1/intel/groups/${encodeURIComponent(String(id))}/members`;
  }

  function hasLoadedMembers(g) {
    return Boolean(g && (Array.isArray(g.members) || Array.isArray(g.group_members)));
  }

  async function hydrateGroupMembers(api, groups) {
    const list = Array.isArray(groups) ? groups.slice() : [];
    const need = list.filter((g) => g && g.id != null && !hasLoadedMembers(g));
    if (!need.length || typeof api !== "function") return list;
    try {
      const resp = await api("/api/v1/intel/groups");
      const byId = new Map((resp && resp.groups ? resp.groups : []).map((g) => [String(g.id), g]));
      return list.map((g) => {
        if (!g || g.id == null || hasLoadedMembers(g)) return g;
        const owned = byId.get(String(g.id));
        if (!owned) return g;
        return Object.assign({}, g, { members: groupMembers(owned) });
      });
    } catch (_) {
      return list;
    }
  }

  function chipMarkup(item, opts) {
    opts = opts || {};
    const n = normalizeGroupMember(item) || destItem(item);
    const type = n.type || n.to_type || "citizen";
    const id = n.id || n.to_id;
    if (!id) return null;
    const label = String(n.label || id);
    const removable = opts.removable !== false;
    const org = type === "organization";
    const extra = org ? " chip-org intel-ac-chip-org" : (type === "citizen" ? " intel-ac-chip-citizen" : "");
    const className = `chip intel-ac-chip${extra}`;
    return {
      type,
      id: String(id),
      key: `${type}:${id}`,
      label,
      removable,
      className,
      title: removable ? "Click to remove" : label,
      ariaLabel: removable ? `Remove ${label}` : label,
      innerHtml: removable
        ? `${escapeHtml(label)} <span class="chip-remove" aria-hidden="true">×</span>`
        : escapeHtml(label),
    };
  }

  function memberChipHtml(item, opts) {
    const chip = chipMarkup(item, opts);
    if (!chip) return "";
    const attrs = `class="${chip.className}" data-key="${escapeHtml(chip.key)}" data-type="${escapeHtml(chip.type)}" data-id="${escapeHtml(chip.id)}" title="${escapeHtml(chip.title)}"`;
    if (chip.removable) {
      return `<button type="button" ${attrs} aria-label="${escapeHtml(chip.ariaLabel)}">${chip.innerHtml}</button>`;
    }
    return `<span ${attrs}>${chip.innerHtml}</span>`;
  }

  function readCardMembers(card) {
    if (!card || typeof card.getAttribute !== "function") return [];
    try {
      const raw = card.getAttribute("data-members") || "[]";
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(normalizeGroupMember).filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  function ownedGroupCardHtml(g) {
    if (!g || g.id == null) return "";
    const id = String(g.id);
    const mem = groupMembers(g);
    const chipKey = `sg-edit-${id}`;
    const viewChips = mem.length
      ? mem.map((m) => memberChipHtml(m, { removable: false })).join("")
      : `<p class="hint sg-members-empty">No members yet.</p>`;
    const membersJson = escapeHtml(JSON.stringify(mem.map((m) => ({
      member_type: m.member_type,
      member_id: m.member_id,
      type: m.type,
      id: m.id,
      label: m.label,
    }))));
    return `<article class="intel-note intel-list-card" data-group-card="${escapeHtml(id)}" data-members="${membersJson}">
      <p><strong>${escapeHtml(g.name)}</strong>
        <span class="chip">${escapeHtml(g.visibility || "private")}</span>
        ${g.is_default ? '<span class="chip intel-list-default">default</span>' : ""}
        <button type="button" class="ghost" data-edit-group="${escapeHtml(id)}">Edit members</button>
        <button type="button" class="ghost" data-del-group="${escapeHtml(id)}">Delete</button></p>
      <div class="intel-ac-chips sg-members-view" data-group-members-view>${viewChips}</div>
      <div class="sg-member-editor" data-edit-members hidden>
        <label class="field">Members
          <div class="intel-ac-chips" data-chips="${escapeHtml(chipKey)}"></div>
          <input class="intel-ac-input" data-ac="${escapeHtml(chipKey)}" placeholder="citizens or orgs" autocomplete="off">
          <div class="intel-ac-results" data-ac-results="${escapeHtml(chipKey)}" hidden></div>
        </label>
        <p class="hint">Click a chip to remove it. Organization chips include ×.</p>
        <div class="sg-member-editor-actions">
          <button type="button" data-save-members="${escapeHtml(id)}">Save</button>
          <button type="button" class="ghost" data-cancel-members="${escapeHtml(id)}">Cancel</button>
        </div>
      </div>
    </article>`;
  }

  function paintChip(box, item, opts) {
    if (!box || !item) return;
    const chip = chipMarkup(item, opts);
    if (!chip) return;
    try {
      if (box.querySelector(`[data-key="${CSS.escape(chip.key)}"]`)) return;
    } catch {
      if (box.querySelector(`[data-type="${chip.type}"][data-id="${String(chip.id).replace(/"/g, "")}"]`)) return;
    }
    const doc = box.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc || typeof doc.createElement !== "function") return;
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = chip.className;
    btn.setAttribute("data-key", chip.key);
    btn.setAttribute("data-type", chip.type);
    btn.setAttribute("data-id", chip.id);
    btn.setAttribute("title", chip.title);
    btn.setAttribute("aria-label", chip.ariaLabel);
    btn.innerHTML = chip.innerHtml;
    if (chip.removable) btn.addEventListener("click", () => btn.remove());
    box.appendChild(btn);
  }

  function bindMemberPicker(root, opts) {
    if (!root) return;
    opts = opts || {};
    const group = opts.group || "sg-members";
    const getApi = typeof opts.getApi === "function" ? opts.getApi : () => (opts.api || apiFromSentry());
    const input = root.querySelector(`[data-ac="${group}"]`) || root.querySelector("[data-ac]");
    const results = root.querySelector(`[data-ac-results="${group}"]`) || root.querySelector("[data-ac-results]");
    const box = root.querySelector(`[data-chips="${group}"]`) || root.querySelector("[data-chips]");
    if (box && (opts.reset || opts.initial)) {
      if (opts.reset) box.innerHTML = "";
      (opts.initial || []).forEach((s) => paintChip(box, destItem(normalizeGroupMember(s) || s)));
    }
    if (root.getAttribute("data-member-picker-bound") === group) return;
    root.setAttribute("data-member-picker-bound", group);
    if (!(input && results && box)) return;
    let timer = null;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = input.value.trim();
        const api = getApi();
        if (!q || !api) {
          results.hidden = true;
          return;
        }
        try {
          const data = await api(`/api/v1/intel/suggest?q=${encodeURIComponent(q)}`);
          const items = (data.results || []).filter((r) => r.type === "citizen" || r.type === "organization");
          results.innerHTML = items.map((item, idx) =>
            `<button type="button" class="intel-ac-option" data-idx="${idx}">${escapeHtml(item.label || item.id)}</button>`
          ).join("") || `<p class="muted">No matches.</p>`;
          results.hidden = false;
          results.querySelectorAll("[data-idx]").forEach((btn) => {
            btn.addEventListener("mousedown", (ev) => {
              ev.preventDefault();
              const item = items[Number(btn.getAttribute("data-idx"))];
              paintChip(box, item);
              input.value = "";
              results.hidden = true;
            });
          });
        } catch {
          results.hidden = true;
        }
      }, 150);
    });
    input.addEventListener("blur", () => setTimeout(() => { results.hidden = true; }, 180));
  }

  function bindShareField(root, opts) {
    if (!root) return;
    opts = opts || {};
    const group = opts.group || "share";
    const api = opts.api || apiFromSentry();
    const input = root.querySelector(`[data-ac="${group}"]`);
    const results = root.querySelector(`[data-ac-results="${group}"]`);
    const box = root.querySelector(`[data-chips="${group}"]`);
    const add = (item) => {
      paintChip(box, destItem(item));
      if (input) input.value = "";
      if (results) {
        results.hidden = true;
        results.innerHTML = "";
      }
    };
    (opts.initial || []).forEach((s) => paintChip(box, destItem(s)));
    if (input && results) {
      let timer = null;
      input.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const q = input.value.trim();
          if (!q) {
            results.hidden = true;
            results.innerHTML = "";
            return;
          }
          try {
            const data = await api(`/api/v1/intel/suggest?q=${encodeURIComponent(q)}`);
            let items = data.results || [];
            items = await mergeShareSuggest(api, q, items, { shareOnly: true });
            results.innerHTML = items.map((item, idx) =>
              `<button type="button" class="intel-ac-option" data-idx="${idx}">${escapeHtml(item.label || item.id)}</button>`
            ).join("") || `<p class="muted">No matches.</p>`;
            results.hidden = false;
            results.querySelectorAll("[data-idx]").forEach((btn) => {
              btn.addEventListener("mousedown", (ev) => {
                ev.preventDefault();
                add(items[Number(btn.getAttribute("data-idx"))]);
              });
            });
          } catch {
            results.hidden = true;
          }
        }, 150);
      });
      input.addEventListener("blur", () => setTimeout(() => { results.hidden = true; }, 180));
    }
    const host = root.querySelector(`[data-dissem-picker="${group}"]`) || root.querySelector("[data-dissem-picker]");
    if (host) {
      mount(host, {
        api,
        skipPrefill: Boolean(opts.skipPrefill || (opts.initial && opts.initial.length)),
        applyDestinations: (rows) => {
          if (box) box.innerHTML = "";
          (rows || []).forEach((s) => paintChip(box, s));
        },
      });
    }
  }

  function apiFromSentry() {
    const sentryApi = (typeof SentryApi !== "undefined" && SentryApi)
      || (root && root.SentryApi)
      || null;
    return async function api(path, opts) {
      if (sentryApi && typeof sentryApi.request === "function") {
        return sentryApi.request(path, opts || {});
      }
      if (!sentryApi || typeof sentryApi.baseUrl !== "function") {
        const err = new Error("Sign in required");
        err.status = 401;
        throw err;
      }
      throw new Error("Sign in required");
    };
  }

  const api = {
    MANAGE_URL,
    SUGGEST_PLACEHOLDER,
    destItem,
    eligibleGroups,
    canManageGroup,
    shareGroupsFromPicker,
    groupShareable,
    groupCanShare,
    mergeShareSuggest,
    loadPicker,
    loadPickerFallback,
    shareableGroupIds,
    clearPickerCache,
    mount,
    fieldMarkup,
    collectChips,
    normalizeGroupMember,
    groupMembers,
    membersPutBody,
    membersEndpoint,
    hydrateGroupMembers,
    chipMarkup,
    memberChipHtml,
    readCardMembers,
    ownedGroupCardHtml,
    paintChip,
    bindMemberPicker,
    bindShareField,
    apiFromSentry,
  };

  root.SentryDissemination = api;
  root.SentryShareGroups = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
