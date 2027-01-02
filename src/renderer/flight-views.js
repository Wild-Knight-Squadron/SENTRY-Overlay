// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
(function (root) {
  "use strict";
  const V = root.ContactViews;
  const esc = V.escaped;
  function projection(state) {
    const cfg = V.normalize(state.settings.contactWorkspace);
    const now = Date.now();
    const model = root.ContactModel;
    const input = model
      .pruneFalloff(state.contacts || [], state.settings.contactsFalloffMs, now)
      .filter((c) => {
        const ship = c.kind === "ship";
        return (
          !c.ignored &&
          state.settings.listValves?.[ship ? "ships" : "players"] !== false &&
          (!ship || state.settings.showUnnamedShips || !model.isUnnamedShip(c))
        );
      })
      .map((c) => ({
        ...c,
        ...(state.settings.signedIn && c.kind !== "ship" ? state.details?.get(V.low(c.handle)) : null),
        sourceLabel: model.formatSources(c.sources, state.settings.contactsFalloffMs, now),
      }));
    const rows = V.roster(input, cfg, now);
    return { cfg, rows, byId: new Map(rows.map((r) => [r.id, r])) };
  }
  function rail(name, rows, fields, limit, main, links) {
    if (!rows.length || !limit) return "";
    const body = rows
      .slice(0, limit)
      .map((r) => {
        const role = main && (r.pilot ? "Pilot " + r.pilot : r.ship ? "Piloting " + r.ship : "");
        const fieldsText = fields
          .filter((f) => !(role && ["pilot", "ship", "controlAge"].includes(f)))
          .map((f) => V.fieldValue(r, f, false))
          .filter(Boolean);
        if (role) fieldsText.unshift(role + " · control " + V.age(r.controlAge));
        // t1402 (GitHub ): r.mapped is now display-safe (readable labels,
        // recency-ordered, capped); append a "+N" suffix for links pruned or
        // capped so the count stays honest without listing raw ids.
        const mapped =
          main && links && !fields.includes("mapped")
            ? r.mapped.join(" · ") + (r.mappedHidden ? " +" + r.mappedHidden : "")
            : "";
        return (
          '<div class="flight-row ' +
          (r.hostile ? "danger" : "") +
          '"><b><i>' +
          (r.hull ? "◇" : "◉") +
          "</i>" +
          esc(r.identity) +
          "</b><span>" +
          esc(fieldsText.join(" · ")) +
          "</span>" +
          (mapped ? "<small>↔ " + esc(mapped) + "</small>" : "") +
          "</div>"
        );
      })
      .join("");
    return (
      '<section class="flight-rail"><header>' +
      esc(name) +
      " <span>" +
      rows.length +
      "</span></header>" +
      body +
      "</section>"
    );
  }
  function primary({ cfg, rows }) {
    if (!cfg.main) return "";
    const groups = V.sections(rows, cfg.flight).filter(([, items]) => items.length);
    // Reserve space for each type even when one list greatly outnumbers the other.
    let remaining = cfg.limit;
    return groups
      .map(([title, list], i) => {
        const take =
          groups.length === 2 && !i
            ? Math.max(Math.ceil(cfg.limit / 2), cfg.limit - groups[1][1].length)
            : remaining;
        remaining -= Math.min(take, list.length);
        return rail(title, list, cfg.fields, take, true, cfg.links);
      })
      .join("");
  }
  // (multiple contact lists 1/4): a view bound to a placed contact
  // widget (widget viewId) is drawn inside that widget's own panel, so the
  // fixed left/right stacks skip it instead of duplicating the list. The
  // side and show flags of a bound view no longer matter while its widget
  // is on the layout.
  function boundViewIds(layout) {
    const ids = new Set();
    for (const item of (layout && layout.items) || []) {
      if (item && item.type === "contacts" && item.viewId) ids.add(item.viewId);
    }
    return ids;
  }
  function secondary({ cfg, rows }, side, boundIds) {
    const views = V.withRowLists(cfg.views, rows);
    const ids = boundIds || new Set();
    return cfg.views
      .filter((v) => v.show && v.side === side && !ids.has(v.id))
      .map((v) => rail(v.name, V.selectIn(v, rows, views), v.fields, v.limit, false, false))
      .join("");
  }
  const rect = (x, y, w, h) => ({ x, y, w, h });
  const overlaps = (a, b) =>
    a.x < b.x + b.w + 2 && a.x + a.w + 2 > b.x && a.y < b.y + b.h + 2 && a.y + a.h + 2 > b.y;
  const bounds = (el) => {
    const b = el.getBoundingClientRect();
    return rect(b.x, b.y, b.width, b.height);
  };
  function stacks(stage, model, contactItem, host, opacity, layout) {
    // review finding 3: the fixed side stacks hang off the ORIGINAL
    // main contacts widget only (the item with the legacy "contacts" id).
    // When it has been removed, the side lists stay hidden even if the
    // layout holds other contact widgets; the caller passes the anchor
    // through HudLayout.mainContactsItem() (or null).
    if (!contactItem) return;
    const HudLayoutMod = root.HudLayout;
    if (HudLayoutMod && typeof HudLayoutMod.mainContactsItem === "function") {
      contactItem = HudLayoutMod.mainContactsItem(layout);
      if (!contactItem) return;
    }
    // : views bound to a placed contact widget render in that widget,
    // never again as a fixed stack.
    const bound = boundViewIds(layout);
    for (const side of ["left", "right"]) {
      const html = secondary(model, side, bound);
      if (!html) continue;
      const stack = root.document.createElement("div");
      stack.className = "flight-stack";
      stack.innerHTML = html;
      stack.style[side] = "1.25%";
      stack.style.top = "5%";
      stack.style.opacity = opacity;
      stage.append(stack);
      const box = bounds(stack);
      let top = box.y;
      for (const other of stage.querySelectorAll(".flight-main,.flight-feed")) {
        const b = bounds(other);
        if (box.x < b.x + b.w && box.x + box.w > b.x) top = Math.max(top, b.y + b.h + 10);
      }
      stack.style.top = top + "px";
      stack.style.maxHeight = Math.max(0, host.height - top - 8) + "px";
    }
  }
  function place(n, w, h, cfg, host, occupied) {
    const g = cfg.gapPx,
      midX = n.x + (n.w - w) / 2,
      midY = n.y + (n.h - h) / 2;
    const left = n.x - w - g,
      right = n.x + n.w + g,
      top = n.y - h - g,
      bottom = n.y + n.h + g;
    const options = {
      right: [right, midY],
      left: [left, midY],
      top: [midX, top],
      bottom: [midX, bottom],
      topLeft: [left, top],
      topRight: [right, top],
      bottomLeft: [left, bottom],
      bottomRight: [right, bottom],
    };
    for (const key of new Set([
      cfg.anchor,
      "right",
      "left",
      "top",
      "bottom",
      "topRight",
      "topLeft",
      "bottomRight",
      "bottomLeft",
    ])) {
      if (!Object.hasOwn(options, key)) continue;
      let [x, y] = options[key];
      if (key === "top" || key === "bottom") x = Math.max(2, Math.min(x, host.width - w - 2));
      if (key === "left" || key === "right") y = Math.max(2, Math.min(y, host.height - h - 2));
      const b = rect(x, y, w, h);
      if (
        x < 1 ||
        y < 1 ||
        x + w > host.width - 1 ||
        y + h > host.height - 1 ||
        occupied.some((o) => o !== n && overlaps(o, b))
      )
        continue;
      return b;
    }
    return null;
  }
  function labels(stage, state, model, host) {
    const reader = state.overlayConfig?.nameReader;
    if (
      !state.attached ||
      !state.settings.hudEnabled ||
      !state.settings.signedIn ||
      !state.settings.scannerEnabled ||
      (state.detectedAt && Date.now() - state.detectedAt > 6000) ||
      !reader?.enabled
    )
      return;
    const filter = model.cfg.views.find((v) => v.id === model.cfg.labelFilter);
    const filterViews = V.withRowLists(model.cfg.views, model.rows);
    const occupied = Array.from(stage.querySelectorAll(".flight-main,.flight-rail,.flight-feed"), bounds);
    const names = [];
    for (const tag of state.tags?.tags || []) {
      if (!tag?.handle || ![tag.x, tag.y].every((n) => Number.isFinite(n) && n >= 0 && n < 1)) continue;
      const box = rect(
        tag.x * host.width,
        tag.y * host.height,
        tag.w > 0 ? tag.w * host.width : Math.max(40, tag.handle.length * 8),
        tag.h > 0 ? tag.h * host.height : 17,
      );
      occupied.push(box);
      names.push({ tag, box });
    }
    for (const { tag, box } of names) {
      const cfg = reader.types[tag.type || "nearby"];
      if (tag.tag === false || !cfg?.enabled) continue;
      const row = model.byId.get(V.key(false, tag.handle));
      if (filter && (!row || !V.includeIn(filter, row, filterViews))) continue;
      const values = [];
      for (const field of cfg.fields) {
        const source = (tag.info || []).filter((l) => l.field === field && l.text);
        if (source.length) values.push(...source);
        else if (row) {
          const key = { mainOrg: "org", intelTags: "tags", reputation: "rep" }[field] || field;
          if (Object.hasOwn(V.props, key)) {
            const text = V.fieldValue(row, key, false);
            if (text) values.push({ text });
          }
        }
      }
      if (!values.length) continue;
      const block = root.document.createElement("div");
      block.className = "flight-label " + cfg.layout + (tag.hostile ? " danger" : "");
      // The game has already drawn the name. Only draw the requested metadata.
      for (const value of values) {
        const span = root.document.createElement("span");
        span.textContent = value.text;
        if (["good", "bad"].includes(value.tone)) span.className = value.tone;
        block.append(span);
      }
      stage.append(block);
      const b = place(box, block.offsetWidth, block.offsetHeight, cfg, host, occupied);
      if (!b) {
        block.remove();
        continue;
      }
      block.style.left = b.x + "px";
      block.style.top = b.y + "px";
      occupied.push(b);
    }
  }
  root.FlightViews = { projection, primary, secondary, rail, stacks, labels, place, boundViewIds };
})(window);
