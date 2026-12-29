// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
(function (root) {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const tabs = () => [...document.querySelectorAll(".settings-tabs [role=tab]")];
  const icons = {
    appearance: "M2 4h20v13H2z M8 21h8 M12 17v4 M7 4v13",
    contacts: "M4 20v-2a6 5 0 0112 0v2 M6 7a4 4 0 108 0 4 4 0 10-8 0 M17 4q6 3 0 6 M18 13q4 1 4 6",
    table: "M3 4h18v16H3z M3 9h18 M3 14h18 M10 9v11",
    brief: "M3 10a7 7 0 1014 0 7 7 0 10-14 0 M15 15l6 6",
    windows: "M3 9V4h5 M16 4h5v5 M3 15v5h5 M16 20h5v-5 M7 12h10 M12 8v8",
    overlayconfig: "M3 3h7v9H3z M14 3h7v5h-7z M3 16h7v5H3z M14 12h7v9h-7z",
    flight: "M12 2L2 21l10-5 10 5z M12 16v-5",
    inputs: "M3 8V4h4 M17 4h4v4 M3 16v4h4 M17 20h4v-4 M8 9h8 M12 9v7",
    telemetry: "M2 12h5l3-8 4 16 3-8h5",
    account: "M8 7a4 4 0 108 0 4 4 0 10-8 0 M4 21a8 7 0 0116 0",
    privacy: "M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M9 11l2 2 4-4",
    updates: "M4 11a8 8 0 0114-4l2 3 M20 4v6h-6 M20 13a8 8 0 01-14 4l-2-3 M4 20v-6h6",
    about: "M3 12a9 9 0 1018 0 9 9 0 10-18 0 M12 11v6 M12 7v.2",
  };

  function setMenu(open) {
    $("options-menu").setAttribute("aria-expanded", String(open));
    $("options-index").classList.toggle("expanded", open);
    if (!open) {
      $("options-search").value = "";
      $("options-results").hidden = true;
      document.querySelector(".settings-tabs").hidden = false;
    }
  }

  function select(name) {
    const tab = $("tab-" + name);
    setMenu(false);
    for (const item of tabs()) item.tabIndex = item === tab ? 0 : -1;
    $("options-menu").replaceChildren(...Array.from(tab.childNodes, (node) => node.cloneNode(true)));
    document.querySelector(".settings-body").scrollTop = 0;
    if (!$("options-index").offsetWidth) $("options-menu").focus({ preventScroll: true });
    else tab.scrollIntoView({ block: "nearest" });
  }

  // Index labels and known aliases only. Paths, account data and form values stay out of results.
  function indexLabels() {
    const aliases = {
      overlayconfig: "widget position name labels tags fields grid",
      inputs: "ocr iris tesseract scanner",
      telemetry: "oxygen water hunger thirst health fuel warning thresholds passphrase proton",
      contacts: "pilot timeout falloff manual links views",
      flight: "hud ships players fields views",
      table: "columns classic",
      appearance: "startup window density",
      about: "support logs license factory reset",
    };
    const entries = [];
    for (const tab of tabs()) {
      const key = tab.dataset.tab;
      const panel = $("panel-" + key);
      const section = tab.textContent.trim();
      entries.push({ key, title: section, words: section + " " + (aliases[key] || ""), target: panel });
      for (const label of panel.querySelectorAll("label > span:first-of-type, summary, h3, [data-preset]")) {
        const title = label.textContent.trim();
        if (!title) continue;
        const target = label.closest("label")?.control || label;
        entries.push({ key, section, title, words: section + " " + title, target });
      }
    }
    return entries;
  }

  function bindNavigation(show) {
    const menu = $("options-menu");
    const search = $("options-search");
    const results = $("options-results");
    const list = document.querySelector(".settings-tabs");
    const entries = indexLabels();
    function find() {
      setMenu(true);
      search.focus();
      search.select();
    }
    menu.onclick = () => {
      const open = menu.getAttribute("aria-expanded") !== "true";
      setMenu(open);
      if (open) list.querySelector('[aria-selected="true"]').focus();
    };
    $("options-find").onclick = find;
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        find();
      } else if (e.key === "Escape" && ($("options-index").classList.contains("expanded") || search.value)) {
        e.preventDefault();
        setMenu(false);
        (menu.offsetWidth ? menu : list.querySelector('[aria-selected="true"]')).focus();
      }
    });
    for (const button of document.querySelectorAll("[data-jump]")) {
      button.onclick = () => {
        show(button.dataset.jump);
        $("panel-" + button.dataset.jump).focus();
      };
    }
    const items = tabs();
    for (const tab of items) {
      const path = icons[tab.dataset.tab];
      tab.insertAdjacentHTML("afterbegin", '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + path + '"/></svg>');
    }
    list.addEventListener("keydown", (e) => {
      const i = items.indexOf(e.target);
      const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
      if (i < 0 || next == null) return;
      e.preventDefault();
      items[(next + items.length) % items.length].focus();
    });
    search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      results.hidden = !q;
      list.hidden = !!q;
      results.replaceChildren();
      if (!q) return;
      const terms = q.split(/\s+/);
      const warnings = [...document.querySelectorAll("#telemetry-warnings-list .toggle")].map((label) => ({
        title: label.textContent.trim(), key: "telemetry", section: "Game telemetry",
        words: "warning " + label.textContent, target: label.control,
      }));
      for (const entry of [...entries, ...warnings]) {
        if (!terms.every((word) => entry.words.toLowerCase().includes(word))) continue;
        if (entry.target.closest("[hidden]:not(.settings-panel)")) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = entry.title;
        if (entry.section) {
          const small = document.createElement("small");
          small.textContent = entry.section;
          button.append(small);
        }
        button.onclick = () => {
          show(entry.key);
          const target = entry.target;
          const detail = target.closest("details");
          if (detail) detail.open = true;
          if (!target.matches("button, input, select, summary, [tabindex]")) target.tabIndex = -1;
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: "nearest" });
        };
        results.append(button);
      }
      if (!results.childElementCount) results.textContent = "No matches. Try a shorter word.";
      results.scrollTop = 0;
    };
    search.onkeydown = (e) => {
      if (e.key === "Enter") results.firstElementChild?.click();
      if (e.key === "ArrowDown") results.firstElementChild?.focus();
    };
  }

  function bind(show, persist) {
    bindNavigation(show);
    for (const input of document.querySelectorAll("[data-rail]")) {
      input.onchange = () => {
        const key = input.dataset.rail;
        const value = input.type === "checkbox" ? input.checked
          : ["timeout", "limit"].includes(key) ? Number(input.value) : input.value;
        persist({ contactWorkspace: { [key]: value } });
      };
    }
    const fieldsHost = $("rail-fields");
    if (fieldsHost) {
      fieldsHost.addEventListener("click", (event) => {
        const cmd = event?.target?.dataset?.cmd;
        if (!cmd) return;
        const next = railFieldsApply(railFields, cmd);
        if (next) persist({ contactWorkspace: { fields: next } });
      });
    }
    $("show-unnamed").onchange = (e) => persist({ showUnnamedShips: e.target.checked });
    $("flight-choices").onchange = ({ target }) => {
      persist({ contactWorkspace: { visibility: { id: target.dataset.view, show: target.checked } } });
    };
  }

  // ── Contact chips content: rail field editor (ticket 1405 / GitHub part 2) ──
  // The in-flight main rail fields (contactWorkspace.fields) use the same
  // choice set and order rules as the Contacts window "Main rail fields"
  // editor: name or hull always appears first (implicit, never in the
  // list), fields move by adjacent swaps, can be dropped, and are added
  // from the remaining choices.
  let railFields = [];
  function railFieldChoices() {
    return Object.keys(root.ContactViews.props).filter((k) => k !== "identity");
  }
  function railFieldLabel(f) {
    return (root.ContactViews.props[f] || [f, "text"])[0];
  }
  // Next fields list after a command, or null when the command is a no-op
  // or invalid (same earlier/later/drop/include semantics as the Contacts
  // window editor; identity is never selectable).
  function railFieldsApply(fields, command) {
    if (!Array.isArray(fields)) return null;
    const m = /^(earlier|later|drop|include):([a-zA-Z0-9]+)$/.exec(String(command || ""));
    if (!m) return null;
    const op = m[1];
    const f = m[2];
    if (f === "identity" || !Object.hasOwn(root.ContactViews.props, f)) return null;
    if (op === "drop") return fields.includes(f) ? fields.filter((x) => x !== f) : null;
    if (op === "include") return fields.includes(f) ? null : fields.concat([f]);
    const i = fields.indexOf(f);
    if (i === -1) return null;
    const j = op === "earlier" ? i - 1 : i + 1;
    if (j < 0 || j >= fields.length) return null;
    const next = fields.slice();
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  }
  function railFieldsHtml(fields, choices) {
    const esc = root.ContactViews.escaped;
    const chip = (f, i) =>
      '<span class="rail-field">' +
      "<span>" + esc(railFieldLabel(f)) + "</span>" +
      '<button type="button" class="rail-field-btn" data-cmd="earlier:' + esc(f) + '"' + (i ? "" : " disabled") + ' title="Move ' + esc(railFieldLabel(f)) + ' earlier">\u2191</button>' +
      '<button type="button" class="rail-field-btn" data-cmd="later:' + esc(f) + '"' + (i < fields.length - 1 ? "" : " disabled") + ' title="Move ' + esc(railFieldLabel(f)) + ' later">\u2193</button>' +
      '<button type="button" class="rail-field-btn" data-cmd="drop:' + esc(f) + '" title="Remove ' + esc(railFieldLabel(f)) + '">Remove</button>' +
      "</span>";
    const available = (choices || railFieldChoices()).filter((k) => !fields.includes(k));
    return (
      '<div class="rail-field-row">' +
      fields.map(chip).join("") +
      "</div>" +
      '<div class="rail-field-row rail-field-candidates">' +
      (available.length
        ? available
            .map((f) =>
              '<button type="button" class="rail-field-add" data-cmd="include:' + esc(f) + '" title="Add ' + esc(railFieldLabel(f)) + '">+ ' +
                esc(railFieldLabel(f)) +
                "</button>",
            )
            .join("")
        : '<span class="rail-field-none">All fields are shown.</span>') +
      "</div>"
    );
  }

  function choices(key, pairs, current) {
    const select = $("rail-" + key);
    const version = JSON.stringify(pairs);
    if (select.dataset.version !== version) {
      select.replaceChildren(...pairs.map(([id, name]) => new Option(name, id)));
      select.dataset.version = version;
    }
    select.value = String(current);
  }

  function paint(settings) {
    const config = root.ContactViews.normalize(settings.contactWorkspace);
    const views = config.views.map((v) => [v.id, v.name]);
    choices("selected", [["", "All contacts"], ...views], config.selected);
    for (const key of ["desktop", "flight"]) choices(key, Object.entries(root.ContactViews.modes), config[key]);
    $("rail-desktop").disabled = !!config.selected;
    const seconds = [...new Set([30, 60, 120, 300, 600, 1800, 3600, config.timeout])].sort((a, b) => a - b);
    choices("timeout", seconds.map((s) => [s, s % 60 ? s + " sec" : s / 60 + " min"]), config.timeout);
    choices("limit", Array.from({ length: 12 }, (_, i) => [i + 1, i + 1]), config.limit);
    for (const key of ["main", "links"]) $("rail-" + key).checked = config[key];
    for (const key of ["flight", "limit", "links"]) $("rail-" + key).disabled = !config.main;
    const fieldsHost = $("rail-fields");
    if (fieldsHost) {
      railFields = config.fields;
      fieldsHost.innerHTML = railFieldsHtml(config.fields);
    }
    $("show-unnamed").checked = settings.showUnnamedShips === true;
    const host = $("flight-choices");
    const version = JSON.stringify(views);
    if (host.dataset.version !== version) {
      host.replaceChildren(...views.map(([id, name]) => {
        const label = document.createElement("label");
        label.className = "toggle";
        const check = document.createElement("input");
        check.type = "checkbox";
        check.dataset.view = id;
        const span = document.createElement("span");
        span.textContent = name;
        label.append(check, span);
        return label;
      }));
      host.dataset.version = version;
    }
    config.views.forEach((view, i) => { host.children[i].control.checked = view.show; });
    for (const item of document.querySelectorAll("[data-preset]")) {
      item.setAttribute("aria-pressed", String((settings.density || "standard") === item.dataset.preset));
    }
  }

  let saving = 0;
  let failed = false;
  let clearStatus;
  function saveStatus(stage) {
    const status = $("options-status");
    clearTimeout(clearStatus);
    if (stage === "start") {
      if (!saving) failed = false;
      saving++;
    } else {
      saving--;
      if (stage === "failed") failed = true;
    }
    status.classList.toggle("error", failed);
    status.textContent = failed ? "Save failed" : saving ? "Applying…" : "Applied";
    if (!failed && !saving) clearStatus = setTimeout(() => { status.textContent = ""; }, 2200);
  }

  root.SentryOptions = { bind, select, paint, saveStatus };
})(window);
