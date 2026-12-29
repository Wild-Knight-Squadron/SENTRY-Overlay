// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
(function (root) {
  "use strict";
  const V = root.ContactViews;
  const { escaped, low, age, noun, rule, group, baseView, testOps, modes } = V;
  const panel = root.OverlayConfigPanel;
  const props = { ...Object.fromEntries(panel.FIELD_IDS.map((f) => [f, [panel.FIELD_LABELS[f]]])), ...V.props };
  const clone = structuredClone;
  const sources = { target: "Target", party: "Party", nearby: "Nearby", globalChat: "Global chat" };
  const ico = (name) =>
    '<span aria-hidden="true">' +
    ({ add: "+", cross: "×", tick: "✓", person: "◉", ship: "◇", up: "↑", down: "↓", del: "×", copy: "⧉" }[name] ||
      "") +
    "</span>";
  function btn(action, body, on = null, cls = "", extra = "") {
    return (
      '<button type="button" class="' +
      cls +
      '" data-command="' +
      escaped(action) +
      '" ' +
      (on == null ? "" : 'aria-pressed="' + on + '"') +
      " " +
      extra +
      ">" +
      body +
      "</button>"
    );
  }
  function mount(host, api) {
    const $ = (s) => host.querySelector(s);
    let view = "desk",
      activeType = "target",
      rows = [],
      selected = "",
      query = "",
      mapQuery = "",
      shipPage = 0,
      playerPage = 0,
      changed = false,
      toastTimer,
      busy = false,
      undo = [],
      status = {},
      overlay = null;
    let config = V.normalize(api.initial),
      library = config.views,
      rosterView = config.selected,
      baseOn = config.main,
      editView = clone(library[0]);
    const rowsFor = (v) => V.selectIn(v, rows, V.withRowLists(library, rows));
    const get = (id) => rows.find((r) => r.id === id);
    const isShip = (id) => id.startsWith("s:");
    const findView = (id) => library.find((v) => v.id === id);
    // A cross-view target that no longer exists (or points at this view)
    // leaves the rule inactive; the editor shows why.
    const crossInactive = (v) => {
      const cv = v.crossView;
      return cv && cv.mode !== "off" && cv.target && cv.target !== "*" && !findView(cv.target);
    };
    let lastMatrix = "";
    let writes = Promise.resolve();
    function writeViews() {
      Object.assign(config, { views: library, selected: rosterView, main: baseOn });
      const snapshot = clone(config);
      writes = writes
        .then(() => api.save(snapshot))
        .then(() => {
          if (view === "views" && !changed && $("#dirty")) $("#dirty").textContent = "Saved locally";
        })
        .catch(() => {
          if ($("#dirty")) $("#dirty").textContent = "Save failed";
          info("Could not save contact preferences. Try again.");
        });
    }
    function patchLabels(next) {
      api
        .labels({ overlayConfig: { nameReader: next } })
        .then(receive)
        .catch(() => info("Could not update name labels."));
    }
    function receive(next) {
      if (!next?.config) return;
      const old = overlay?.nameReader;
      overlay = next.config;
      if (view === "labels" && JSON.stringify(old) !== JSON.stringify(overlay.nameReader)) render();
    }
    api.subscribe(receive);
    const fieldChoices = Object.keys(V.props).filter((k) => k !== "identity");
    const paintFields = (row, fields, keep = true) =>
      fields
        .map((k) => {
          const v = V.fieldValue(row, k, keep);
          return v
            ? '<span class="value v-' +
                k +
                '" title="' +
                escaped(props[k][0] + " · " + v) +
                '">' +
                escaped(v) +
                "</span>"
            : "";
        })
        .join("");
    function choice(values, sel) {
      return Object.entries(values)
        .map(
          ([id, label]) =>
            '<option value="' +
            escaped(id) +
            '" ' +
            (String(sel) === String(id) ? "selected" : "") +
            ">" +
            escaped(label) +
            "</option>",
        )
        .join("");
    }
    const fromFields = (fs) => Object.fromEntries(fs.map((k) => [k, props[k][0]]));
    function pick(values, sel, key, label) {
      return '<select data-pick="' + key + '" aria-label="' + label + '">' + choice(values, sel) + "</select>";
    }
    function flag(k, on, label) {
      return (
        '<label class="chk"><input type="checkbox" data-switch="' +
        k +
        '" ' +
        (on ? "checked" : "") +
        ">" +
        label +
        "</label>"
      );
    }
    const micro = (action, icoName, label, extra = "") =>
      btn(action, ico(icoName), null, "micro", 'aria-label="' + label + '" title="' + label + '" ' + extra);
    function blocks(g, path = "") {
      const p = path || "root";
      const set = g.items
        .map((r, i) => {
          const k = path ? path + "." + i : String(i);
          if (r.items) return blocks(r, k);
          const kind = props[r.f][1],
            noVal = ["known", "unknown"].includes(r.op),
            multi = ["one", "every"].includes(r.op);
          const input = noVal
            ? ""
            : kind === "bool"
              ? pick({ Yes: "Yes", No: "No" }, r.value, "val:" + k, props[r.f][0])
              : kind === "pick"
                ? pick({ Player: "Player", Ship: "Ship" }, r.value, "val:" + k, "Contact type")
                : '<input data-rule="' +
                  k +
                  '" aria-label="' +
                  props[r.f][0] +
                  ' value" placeholder="' +
                  (multi ? "Comma-separated values" : "Value") +
                  '" type="' +
                  (kind === "num" ? "number" : "text") +
                  '" value="' +
                  escaped(r.value) +
                  '" maxlength="120">';
          return (
            '<div class="condition ' +
            (noVal ? "simple" : "") +
            '">' +
            pick(fromFields(Object.keys(V.props)), r.f, "field:" + k, "Field") +
            pick(testOps(r.f), r.op, "op:" + k, "Comparison") +
            input +
            micro("cut:" + k, "cross", "Remove condition") +
            "</div>"
          );
        })
        .join("");
      return (
        '<section class="rulegroup"><div class="spread"><div class="flex"><span class="muted">Match</span>' +
        pick({ all: "All", any: "Any" }, g.join, "logic:" + p, "Match group") +
        '<small class="muted">of these rules</small></div>' +
        (path ? micro("cut:" + p, "cross", "Remove group") : "") +
        "</div>" +
        set +
        (!g.items.length ? '<p class="nudge">No restrictions. All contacts in this scope match.</p>' : "") +
        '<div class="flex ruleplus">' +
        btn("rule:" + p, ico("add") + "Rule", null, "smalladd") +
        btn("group:" + p, ico("add") + "Group", null, "smalladd") +
        "</div></section>"
      );
    }
    function nodeAt(p) {
      return !p || p === "root"
        ? editView.filters
        : p.split(".").reduce((g, i) => g.items[Number(i)], editView.filters);
    }
    function fieldEditor(fields, allowed) {
      return (
        '<div class="columnpick">' +
        fields
          .map(
            (f, i) =>
              '<div class="chipfield"><span>' +
              props[f][0] +
              "</span>" +
              micro("earlier:" + f, "up", "Move " + props[f][0] + " earlier", i ? "" : "disabled") +
              micro(
                "later:" + f,
                "down",
                "Move " + props[f][0] + " later",
                i < fields.length - 1 ? "" : "disabled",
              ) +
              micro("drop:" + f, "cross", "Remove " + props[f][0]) +
              "</div>",
          )
          .join("") +
        '</div><div class="available">' +
        allowed
          .filter((k) => !fields.includes(k))
          .map((f) => btn("include:" + f, ico("add") + props[f][0], null, "candidate"))
          .join("") +
        "</div>"
      );
    }
    function viewrail(v, preview = false) {
      const rows = rowsFor(v);
      if (!rows.length && !preview) return "";
      return (
        '<div class="vrail"><div class="spread"><strong>' +
        escaped(v.name || "Untitled view") +
        "</strong><span>" +
        rows.length +
        "</span></div>" +
        rows
          .slice(0, v.limit)
          .map(
            (row) =>
              '<div class="vitem"><b>' +
              ico(isShip(row.id) ? "ship" : "person") +
              "<span>" +
              escaped(row.identity) +
              '</span></b><div class="vvalues">' +
              paintFields(row, v.fields) +
              "</div></div>",
          )
          .join("") +
        (rows.length > v.limit ? "<small>+" + (rows.length - v.limit) + " more</small>" : "") +
        (!rows.length
          ? '<p class="nudge">No matches. The HUD hides this view until a contact qualifies.</p>'
          : "") +
        "</div>"
      );
    }
    function vpreview() {
      const rows = rowsFor(editView),
        active = library.filter((v) => v.show && v.id !== editView.id).length + (editView.show ? 1 : 0);
      return (
        '<div class="eyebrow">HUD preview &nbsp; / &nbsp; ' +
        new Date().toLocaleTimeString() +
        '</div><div class="vtest">' +
        viewrail(editView, true) +
        '</div><div class="countline"><b>' +
        noun(rows.length, "match").replace("matchs", "matches") +
        "</b><span>" +
        active +
        ' views on HUD</span></div><p class="tiny">Missing values appear as a dash. An unknown reputation never counts as zero. Use “is unknown” to include it.</p>'
      );
    }
    function crossViewEditor(v) {
      const cv = v.crossView || { mode: "off", target: "" };
      const targets = Object.fromEntries([
        ["*", "All other views"],
        ...library.filter((o) => o.id !== v.id).map((o) => [o.id, o.name]),
      ]);
      return (
        '<div class="spread formhead"><h3>Players in other views</h3></div>' +
        '<div class="splitpair"><label>Mode' +
        pick({ off: "Off", in: "Is in", notIn: "Is not in" }, cv.mode, "xmode", "Cross-view mode") +
        '</label><label>Target' +
        pick(targets, cv.target, "xtarget", "Cross-view target") +
        "</label></div>" +
        (crossInactive(v)
          ? '<p class="nudge">Referenced view no longer exists.</p>'
          : '<p class="tiny">Keeps only contacts the chosen view lists, or drops them. Combined with the rules above.</p>')
      );
    }
    function tabViews() {
      const v = editView;
      return (
        '<div class="maptitle spread"><div><h1>Contact views</h1><p>Choose who appears, what to show and which lists stay in flight.</p></div><div class="flex">' +
        btn("storeView", ico("tick") + "Save view", null, "action primary") +
        '</div></div><div class="vworkspace"><aside class="vnav"><div class="spread"><h3>Saved views</h3>' +
        micro("newView", "add", "New view") +
        "</div>" +
        library
          .map((o) =>
            btn(
              "pickView:" + o.id,
              '<span class="onspot ' +
                (o.show ? "on" : "") +
                '"></span><b>' +
                escaped(o.name) +
                "</b><small>" +
                rowsFor(o).length +
                "</small>",
              o.id === v.id,
              "viewname",
            ),
          )
          .join("") +
        btn("newView", ico("add") + "New view", null, "action newview") +
        '<div class="vkey"><div class="flex"><span class="onspot on"></span>Displayed in flight</div>' +
        flag("baseOn", baseOn, "Show main contact rail") +
        '</div></aside><section class="vform"><div class="spread topfields"><label>View name<input id="viewname" maxlength="38" value="' +
        escaped(v.name) +
        '"></label><label>Include' +
        pick({ players: "Players", ships: "Ships", both: "Players and ships" }, v.scope, "scope", "Include") +
        '</label></div><div class="spread formhead"><h3>Filters</h3><span class="muted">All = AND &nbsp; · &nbsp; Any = OR</span></div>' +
        blocks(v.filters) +
        crossViewEditor(v) +
        '<div class="spread formhead"><h3>Displayed fields</h3><small class="muted">Name or hull always appears first</small></div>' +
        fieldEditor(
          v.fields,
          Object.keys(V.props).filter((f) => f !== "identity"),
        ) +
        '</section><aside class="vright"><div id="vpreview">' +
        vpreview() +
        '</div><div class="vopts">' +
        flag("vis", v.show, "Show this view in flight") +
        '<div class="splitpair"><label>Screen side' +
        pick({ left: "Left", right: "Right" }, v.side, "side", "Screen side") +
        "</label><label>Rows" +
        pick({ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 8: 8 }, v.limit, "limit", "Visible rows") +
        '</label></div><div class="splitpair"><label>Sort by' +
        pick(fromFields(Object.keys(V.props)), v.sort, "sort", "Sort field") +
        "</label><label>Order" +
        pick({ asc: "Ascending", desc: "Descending" }, v.dir, "dir", "Sort order") +
        '</label></div></div><div class="vactions"><div class="savehint" id="dirty" role="status">' +
        (changed ? "Unsaved changes" : "Saved locally") +
        '</div><div class="flex">' +
        btn("copyView", ico("copy") + "Duplicate", null, "action") +
        btn("discard", "Revert", null, "action") +
        micro(
          "deleteView",
          "del",
          "Delete view",
          library.some((x) => x.id === v.id) && library.length > 1 ? "" : "disabled",
        ) +
        '</div></div></aside></div><div class="vnotes">Use commas for multiple values with “has any of”, “has all of” or “is one of”. Filter fields can stay hidden from the display.</div>'
      );
    }
    function markView() {
      changed = true;
      if ($("#dirty")) $("#dirty").textContent = "Unsaved changes";
      if ($("#vpreview")) $("#vpreview").innerHTML = vpreview();
    }
    function warnView(s) {
      const n = $("#dirty");
      n.textContent = s;
      n.classList.add("error");
      n.scrollIntoView({ block: "nearest" });
    }
    function canLeave() {
      return !changed || confirm("Discard unsaved changes to this view?");
    }
    function validFields(g, root = false) {
      return (
        (root || g.items.length > 0) &&
        g.items.every((r) =>
          r.items
            ? validFields(r)
            : ["known", "unknown"].includes(r.op) ||
              (r.value.trim() && (!["one", "every"].includes(r.op) || r.value.split(",").some((t) => t.trim()))),
        )
      );
    }
    function keepView() {
      const v = editView;
      if (!v.name.trim()) return warnView("Enter a view name.");
      if (library.some((t) => t.id !== v.id && low(t.name) === low(v.name)))
        return warnView("Choose a different name.");
      if (!V.validGroup(v.filters))
        return warnView("Check the rule values. Use up to 64 rules and five nested groups.");
      if (library.length >= 32 && !findView(v.id)) return warnView("Remove a view before saving another.");
      if (!validFields(v.filters, true))
        return warnView("Add a value to each rule and fill or remove empty groups.");
      v.name = v.name.trim();
      const i = library.findIndex((o) => o.id === v.id);
      if (i === -1) library.push(clone(v));
      else library[i] = clone(v);
      changed = false;
      render();
      $("#dirty").textContent = "Saving…";
      writeViews();
    }
    function info(title) {
      clearTimeout(toastTimer);
      const box = $("#toast");
      box.textContent = title;
      box.hidden = false;
      toastTimer = setTimeout(() => (box.hidden = true), 2500);
    }
    function changeField(cmd, k) {
      const list =
        view === "hud"
          ? config.fields
          : view === "labels"
            ? [...overlay.nameReader.types[activeType].fields]
            : editView.fields;
      const i = list.indexOf(k);
      if (cmd === "include" && i < 0) list.push(k);
      if (cmd === "drop" && i >= 0) list.splice(i, 1);
      const dest = i + (cmd === "later" ? 1 : -1);
      if ((cmd === "earlier" || cmd === "later") && i >= 0 && dest >= 0 && dest < list.length) {
        list.splice(i, 1);
        list.splice(dest, 0, k);
      }

      if (view === "labels") patchType({ fields: list });
      else if (view === "hud") writeViews();
      else markView();
    }
    function viewAction(cmd, arg) {
      switch (cmd) {
        case "view":
          if (view === "views" && view !== arg && changed) {
            if (!canLeave()) return true;
            editView = clone(library.find((v) => v.id === editView.id) || library[0]);
            changed = false;
          }
          return false;

        case "storeView":
          keepView();
          return true;
        case "pickView":
          if (!canLeave()) return true;
          editView = clone(library.find((v) => v.id === arg));
          changed = false;
          writeViews();
          break;
        case "newView":
        case "copyView": {
          if (cmd === "newView" && !canLeave()) return true;
          const id = "view" + Date.now();
          editView =
            cmd === "copyView"
              ? {
                  ...clone(editView),
                  name: editView.name.slice(0, 31) + " copy",
                  show: false,
                  id,
                  // A duplicate never points at its source (that is now itself).
                  crossView:
                    clone(editView.crossView) && editView.crossView.target !== editView.id
                      ? clone(editView.crossView)
                      : { mode: "off", target: "" },
                }
              : baseView(id, "New view", group(), ["org", "rep", "time"]);
          changed = true;
          render();
          $("#viewname").focus();
          $("#viewname").select();
          return true;
        }
        case "discard":
          editView = clone(library.find((v) => v.id === editView.id) || library[0]);
          changed = false;
          break;
        case "deleteView":
          if (library.length < 2 || !confirm("Delete the saved view “" + editView.name + "”?")) return true;
          library = library.filter((v) => v.id !== editView.id);
          if (rosterView === editView.id) rosterView = "";
          if (config.labelFilter === editView.id) config.labelFilter = "";
          editView = clone(library[0]);
          changed = false;
          writeViews();
          break;
        case "group":
        case "rule":
          if (cmd === "group" && arg !== "root" && arg.split(".").length >= 5) {
            warnView("Use up to five nested groups.");
            return true;
          }
          nodeAt(arg).items.push(cmd === "rule" ? rule() : group("any", rule("org")));
          markView();
          break;
        case "cut": {
          const a = arg.split("."),
            i = Number(a.pop());
          nodeAt(a.join(".")).items.splice(i, 1);
          markView();
          break;
        }
        case "include":
        case "drop":
        case "earlier":
        case "later":
          changeField(cmd, arg);
          break;
        case "context":
          activeType = arg;
          break;

        default:
          return false;
      }
      render();
      return true;
    }
    const menu = {
      desk: "Roster",
      hud: "In flight",
      views: "Views",
      map: "Manual links",
      labels: "Name labels",
      table: "Table",
    };
    const choices = () => Object.fromEntries(library.map((v) => [v.id, v.name]));
    function nav() {
      return Object.entries(menu)
        .map(([id, label]) => btn("view:" + id, label, view === id))
        .join("");
    }
    function railBody() {
      const filter = findView(rosterView),
        fields = filter ? filter.fields : config.fields;
      const visible = (filter ? rowsFor(filter) : rows).filter(
        (r) =>
          !query ||
          low(
            [
              r.identity,
              r.hull,
              r.org,
              r.pilot,
              r.ship,
              ...r.mapped,
              ...fields.map((f) => V.fieldValue(r, f)),
            ].join(" "),
          ).includes(low(query)),
      );
      const sections = filter ? [[filter.name, visible]] : V.sections(visible, config.desktop);
      const set = sections.flatMap((s) => s[1]);
      if (!set.some((r) => r.id === selected)) selected = set[0]?.id || "";
      return (
        '<div class="cv-list">' +
        sections
          .map(
            ([title, contacts]) =>
              '<h3 class="caption">' +
              escaped(title) +
              " <span>" +
              contacts.length +
              "</span></h3>" +
              contacts
                .map((r) => {
                  const role = !filter && (r.pilot ? "Pilot · " + r.pilot : r.ship ? "Piloting · " + r.ship : "");
                  return btn(
                    "select:" + r.id,
                    '<div class="spread"><b>' +
                      ico(r.hull ? "ship" : "person") +
                      escaped(r.identity) +
                      "</b>" +
                      (r.nLinks ? '<small class="linked">' + noun(r.nLinks, "link") + "</small>" : "") +
                      "</div>" +
                      (role ? '<div class="role">' + escaped(role) + " · " + age(r.controlAge) + "</div>" : "") +
                      '<div class="cv-values">' +
                      paintFields(
                        r,
                        fields.filter((f) => !(role && ["ship", "pilot", "controlAge"].includes(f))),
                        false,
                      ) +
                      "</div>",
                    selected === r.id,
                    "cv-row " + (r.hostile ? "enemy" : ""),
                  );
                })
                .join(""),
          )
          .join("") +
        (!set.length
          ? '<p class="nudge">No matching contacts. Check the current view, search and data sources.</p>'
          : "") +
        "</div>" +
        record(get(selected))
      );
    }
    function record(r) {
      if (!r) return "";
      const history = r.history
        .map((e, i) => {
          const ship = get(V.key(true, e.shipId))?.identity || "#" + e.shipId;
          const text = e.inferred ? "Control ended" : e.action === "enter" ? "Took control" : "Released control";
          return (
            "<li><time>" +
            escaped(new Date(e.at).toLocaleTimeString()) +
            "</time> " +
            escaped(e.handle) +
            " · " +
            text +
            " · " +
            escaped(ship) +
            (i === 0 && e.action === "enter" && !r.control ? " · expired" : "") +
            "</li>"
          );
        })
        .join("");
      return (
        '<aside class="cv-detail"><div class="eyebrow">' +
        r.kind +
        "</div><h2>" +
        escaped(r.identity) +
        '</h2><div class="cv-values">' +
        paintFields(
          r,
          ["hull", "org", "rank", "rep", "tags", "party", "location", "time", "source", "status"],
          false,
        ) +
        '</div><div class="flex">' +
        (!r.hull ? btn("brief:" + r.id, "Open brief", null, "action") : "") +
        (r.pilot && get(r.control) ? btn("brief:" + r.control, "Pilot brief", null, "action") : "") +
        btn("actions:" + r.id, "Actions", null, "action") +
        "</div><h3>Control history</h3>" +
        (history ? "<ol>" + history + "</ol>" : '<p class="nudge">No pilot event this session.</p>') +
        '<h3>Linked contacts</h3><p class="linked">' +
        // t1402 (GitHub ): the detail panel may list more than the row
        // cap but uses the same readable, recency-ordered labels (stale
        // links stay pruned; no bare raw ids ever).
        escaped(r.mappedDetail.join(" · ") || "None") +
        '</p><p class="tiny">' +
        escaped(r.origin.join(" · ")) +
        "</p>" +
        btn("map:" + r.id, r.hull ? "Link players" : "Link ships", null, "primary action") +
        "</aside>"
      );
    }
    function desk() {
      return (
        '<div class="cv-tools"><input type="search" id="cv-search" aria-label="Search contacts" placeholder="Find player, ship or org" value="' +
        escaped(query) +
        '">' +
        pick({ "": "All contacts", ...choices() }, rosterView, "roster", "Saved view") +
        (!rosterView ? pick(modes, config.desktop, "desktop", "Desktop grouping") : "") +
        '</div><div id="cv-roster">' +
        railBody() +
        "</div>"
      );
    }
    function flight() {
      return (
        '<div class="maptitle"><h1>In flight</h1><p>Each saved view can appear alongside the main rail. Empty lists stay hidden.</p></div><div class="cv-pair"><section><div class="flex">' +
        flag("baseOn", baseOn, "Show main rail") +
        flag("links", config.links, "Show link names") +
        '</div><div class="cv-tools"><label>Grouping' +
        pick(modes, config.flight, "flight", "HUD grouping") +
        "</label><label>Rows" +
        pick(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, i + 1])), config.limit, "limit", "Main rail rows") +
        "</label><label>Pilot expires" +
        pick(
          {
            30: "30 seconds",
            60: "1 minute",
            120: "2 minutes",
            300: "5 minutes",
            600: "10 minutes",
            1800: "30 minutes",
            3600: "1 hour",
          },
          config.timeout,
          "timeout",
          "Pilot expires",
        ) +
        "</label></div><h3>Main rail fields</h3>" +
        fieldEditor(config.fields, fieldChoices) +
        "<h3>Saved views in flight</h3>" +
        library
          .map(
            (v) =>
              '<div class="spread option">' +
              flag("show:" + v.id, v.show, escaped(v.name)) +
              "<small>" +
              v.side +
              " · " +
              v.limit +
              " rows</small></div>",
          )
          .join("") +
        '<p class="tiny">Use Views for filters, order and placement. The Contacts widget controls all rails.</p></section><aside><div class="eyebrow">Live preview</div><div id="cv-flight">' +
        flightPreview() +
        "</div></aside></div>"
      );
    }
    function flightPreview() {
      const main = baseOn
        ? V.sections(rows, config.flight)
            .map(
              ([title, list]) =>
                "<h3>" +
                title +
                "</h3>" +
                list
                  .slice(0, config.limit)
                  .map(
                    (r) =>
                      '<div class="vitem"><b>' +
                      escaped(r.identity) +
                      '</b><div class="role">' +
                      escaped(r.pilot ? "Pilot · " + r.pilot : r.ship ? "Piloting · " + r.ship : "") +
                      '</div><div class="cv-values">' +
                      paintFields(r, config.fields, false) +
                      "</div>" +
                      (config.links ? '<small class="linked">' + escaped(r.mapped.join(" · ") + (r.mappedHidden ? " +" + r.mappedHidden : "")) + "</small>" : "") +
                      "</div>",
                  )
                  .join(""),
            )
            .join("")
        : "";
      return (
        main +
        library
          .filter((v) => v.show)
          .map((v) => viewrail(v, true))
          .join("")
      );
    }
    function patchType(patch) {
      patchLabels({ types: { [activeType]: patch } });
    }
    function labelsPage() {
      if (!overlay) return "<p>Waiting for overlay settings…</p>";
      const nr = overlay.nameReader,
        t = nr.types[activeType];
      return (
        '<div class="maptitle"><h1>Name labels</h1><p>Show details beside detected names. Labels disappear when the reader loses the name.</p></div><div class="flex">' +
        flag("labels", nr.enabled, "Show labels") +
        (status.allowed
          ? flag("scanner", status.scanner, "Run name reader")
          : '<span class="muted">Reader access required. Check Account and Reader &amp; inputs.</span>') +
        '</div><div class="cv-tools">' +
        Object.entries(sources)
          .map(([k, label]) => btn("context:" + k, label, k === activeType))
          .join("") +
        '</div><div class="cv-pair"><section>' +
        flag("type", t.enabled, "Show " + sources[activeType].toLowerCase() + " labels") +
        "<h3>Fields in display order</h3>" +
        fieldEditor(t.fields, panel.FIELD_IDS) +
        '<div class="cv-tools"><label>Position' +
        pick(
          {
            right: "Right",
            left: "Left",
            top: "Above",
            bottom: "Below",
            topLeft: "Top left",
            topRight: "Top right",
            bottomLeft: "Bottom left",
            bottomRight: "Bottom right",
          },
          t.anchor,
          "anchor",
          "Attach to",
        ) +
        "</label><label>Layout" +
        pick({ inline: "Inline", stacked: "Stacked" }, t.layout, "layout", "Label layout") +
        "</label><label>Gap" +
        pick(Object.fromEntries(Array.from({ length: 25 }, (_, n) => [n, n + " px"])), t.gapPx, "gapPx", "Gap") +
        "</label></div></section><aside><h3>Only label players in</h3>" +
        pick(
          {
            "": "All detected players",
            ...Object.fromEntries(library.filter((v) => v.scope !== "ships").map((v) => [v.id, v.name])),
          },
          config.labelFilter,
          "labelFilter",
          "Name filter",
        ) +
        '<p class="tiny">Applies to every detection type. A filtered label needs a matching player record. Empty values are skipped.</p><h3>Preview</h3><div class="cv-sample ' +
        t.anchor +
        '" style="gap:' +
        t.gapPx +
        'px"><b>Player</b><div class="' +
        t.layout +
        '">' +
        t.fields.map((f) => "<span>" + escaped(panel.FIELD_LABELS[f]) + "</span>").join("") +
        "</div></div></aside></div>"
      );
    }
    function mapPage() {
      const focus = get(selected);
      return (
        '<div class="maptitle spread"><div><h1>Manual links</h1><p>Each check links one player to one hull. Links do not assign a pilot.</p></div>' +
        btn("undo", "Undo last edit", null, "action", undo.length ? "" : "disabled") +
        '</div><div class="cv-tools"><input type="search" id="cv-mapsearch" placeholder="Find a contact" aria-label="Find a contact" value="' +
        escaped(mapQuery) +
        '">' +
        btn("clearFocus", focus ? "Show full matrix" : "All pairs", !focus) +
        '</div><div id="cv-grid">' +
        matrix() +
        "</div>"
      );
    }
    function matrix() {
      const focus = get(selected),
        match = (r) => low([r.identity, r.hull, r.org].join(" ")).includes(low(mapQuery));
      const findShip = !focus && mapQuery && rows.some((r) => r.hull && match(r));
      const allShips = rows.filter(
        (r) => r.hull && (focus?.hull ? r === focus : (!focus && !findShip) || match(r)),
      );
      const allPlayers = rows.filter(
        (r) => !r.hull && (focus && !focus.hull ? r === focus : findShip || match(r)),
      );
      // Bound DOM size on busy servers while keeping every pairing reachable.
      const width = 12,
        height = 40;
      shipPage = Math.max(0, Math.min(shipPage, Math.ceil(allShips.length / width) - 1));
      playerPage = Math.max(0, Math.min(playerPage, Math.ceil(allPlayers.length / height) - 1));
      const ships = allShips.slice(shipPage * width, (shipPage + 1) * width);
      const players = allPlayers.slice(playerPage * height, (playerPage + 1) * height);
      const pager = (name, page, size, total) =>
        total <= size
          ? ""
          : '<div class="flex">' +
            btn("page:" + name + ":-1", "Previous", null, "action", page ? "" : "disabled") +
            name +
            " " +
            (page + 1) +
            " / " +
            Math.ceil(total / size) +
            btn("page:" + name + ":1", "Next", null, "action", (page + 1) * size >= total ? "disabled" : "") +
            "</div>";
      const cell = (p, s) => {
        const on = s.peers.includes(p.id) || p.peers.includes(s.id);
        const title = p.identity + " · " + s.identity;
        return (
          "<td>" +
          btn(
            "pair:" + s.id + "|" + p.id,
            on ? "✓" : "+",
            on,
            "pair",
            'aria-label="' + escaped(title) + '" title="' + escaped(title) + '"',
          ) +
          "</td>"
        );
      };
      const typed = focus?.hull
        ? '<form id="cv-add" class="cv-tools"><input required maxlength="48" name="handle" placeholder="Missing player handle" aria-label="Missing player handle"><button type="submit" class="action primary">Link to ' +
          escaped(focus.identity) +
          "</button></form>"
        : "";
      const head =
        "<table><thead><tr><th>Player / Ship</th>" +
        ships
          .map(
            (s) =>
              "<th>" +
              btn("map:" + s.id, escaped(s.identity), null, "", 'title="' + escaped(s.hull) + '"') +
              "</th>",
          )
          .join("") +
        "</tr></thead>";
      return (
        typed +
        pager("Players", playerPage, height, allPlayers.length) +
        pager("Ships", shipPage, width, allShips.length) +
        (ships.length
          ? head +
            "<tbody>" +
            players
              .map(
                (p) =>
                  "<tr><th>" +
                  btn("map:" + p.id, escaped(p.identity)) +
                  "</th>" +
                  ships.map((s) => cell(p, s)).join("") +
                  "</tr>",
              )
              .join("") +
            "</tbody></table>"
          : '<p class="nudge">No matching ships. A detected hull ID is required.</p>') +
        '<p class="tiny">Choose a name to focus a row or column. Choose a ship to enter a missing player. Changes use your existing sharing settings.</p>'
      );
    }
    async function pair(handle, entityId, add, reversing = false) {
      if (busy || !handle || !entityId) return;
      busy = true;
      try {
        const result = await api.link(handle, entityId, add, get(selected)?.hull ? "ship" : "player");
        if (!result?.ok) throw Error();
        if (reversing) undo.pop();
        else {
          undo.push([handle, entityId, !add]);
          if (undo.length > 20) undo.shift();
        }
        api.use(result.list);
        render();
        info((add ? "Linked " : "Unlinked ") + handle + " · #" + entityId);
      } catch {
        info("Link change failed. Check the handle and ship ID.");
      } finally {
        busy = false;
      }
    }
    function render() {
      const saved = host.scrollTop;
      const grid = $("#cv-grid");
      const position = grid && [grid.scrollLeft, grid.scrollTop];
      document.body.classList.toggle("cv-active", view !== "table");
      host.classList.toggle("cv-table", view === "table");
      host.innerHTML =
        '<nav class="cv-nav">' +
        nav() +
        '</nav><div id="cv-content">' +
        { desk, hud: flight, views: tabViews, map: mapPage, labels: labelsPage, table: () => "" }[view]() +
        '</div><output id="toast" hidden role="status"></output>';
      host.scrollTop = saved;
      if (position && $("#cv-grid")) $("#cv-grid").scrollTo(...position);
    }
    function refresh(list, settings) {
      const before = status;
      status = settings;
      rows = V.roster(list, config);
      if (
        !$("#cv-content") ||
        (view === "labels" && (before.allowed !== status.allowed || before.scanner !== status.scanner))
      )
        return render();
      const update = (id, draw) => {
        const el = $(id);
        if (!el || (el.contains(document.activeElement) && document.activeElement.matches("input,select"))) return;
        const scroll = el.scrollTop,
          left = el.scrollLeft,
          active = el.contains(document.activeElement) ? document.activeElement.dataset.command : "";
        const html = draw();
        if (el._previous === html) return;
        el._previous = html;
        el.innerHTML = html;
        el.scrollTop = scroll;
        el.scrollLeft = left;
        if (active)
          el.querySelector('[data-command="' + CSS.escape(active) + '"]')?.focus({ preventScroll: true });
      };
      if (view === "desk") {
        const scroll = $(".cv-list")?.scrollTop;
        update("#cv-roster", railBody);
        if (scroll && $(".cv-list")) $(".cv-list").scrollTop = scroll;
      }
      if (view === "views") {
        update("#vpreview", vpreview);
        for (const button of host.querySelectorAll(".viewname")) {
          const v = findView(button.dataset.command.split(":")[1]);
          if (v) button.querySelector("small").textContent = rowsFor(v).length;
        }
      }
      if (view === "hud") update("#cv-flight", flightPreview);
      if (view === "map" && !busy) {
        const signature = JSON.stringify(rows.map((r) => [r.id, r.identity, r.org, r.peers]));
        if (signature !== lastMatrix && !$("#cv-add")?.contains(document.activeElement)) {
          update("#cv-grid", matrix);
          lastMatrix = signature;
        }
      }
    }
    host.addEventListener("contextmenu", (e) => {
      const row = e.target.closest(".cv-row");
      if (!row) return;
      e.preventDefault();
      api.actions(row.dataset.command.slice(7), e);
    });
    host.addEventListener("submit", (e) => {
      if (e.target.id !== "cv-add") return;
      e.preventDefault();
      const name = e.target.elements.handle.value.trim(),
        ship = get(selected);
      if (ship?.peers.includes(V.key(false, name))) return info("Already linked");
      if (ship) pair(name, ship.hull, true);
    });
    host.addEventListener("click", (e) => {
      const button = e.target.closest("[data-command]");
      if (!button || busy) return;
      const [cmd, ...rest] = button.dataset.command.split(":"),
        arg = rest.join(":");
      if (viewAction(cmd, arg)) return;
      switch (cmd) {
        case "view":
          view = arg;
          if (view === "map") selected = "";
          mapQuery = "";
          host.scrollTop = 0;
          break;
        case "select":
          selected = arg;
          break;
        case "actions":
          api.actions(arg, e);
          return;
        case "brief":
          api.brief(get(arg).identity);
          return;
        case "map":
          shipPage = playerPage = 0;
          selected = arg;
          view = "map";
          mapQuery = "";
          break;
        case "clearFocus":
          selected = "";
          mapQuery = "";
          break;
        case "page": {
          const [axis, delta] = arg.split(":");
          if (axis === "Ships") shipPage += Number(delta);
          else playerPage += Number(delta);
          $("#cv-grid").scrollTo(0, 0);
          break;
        }
        case "pair": {
          const [sid, pid] = arg.split("|"),
            s = get(sid),
            p = get(pid);
          if (s && p) pair(p.identity, s.hull, !s.peers.includes(pid));
          return;
        }
        case "undo":
          if (undo.length) pair(...undo.at(-1), true);
          return;
        default:
          return;
      }
      render();
    });
    host.addEventListener("input", (e) => {
      const n = e.target;
      if (n.id === "viewname") {
        editView.name = n.value;
        markView();
      }
      if (n.dataset.rule) {
        nodeAt(n.dataset.rule).value = n.value;
        markView();
      }
      if (n.id === "cv-search") {
        query = n.value;
        $("#cv-roster").innerHTML = railBody();
      }
      if (n.id === "cv-mapsearch") {
        shipPage = playerPage = 0;
        mapQuery = n.value;
        $("#cv-grid").innerHTML = matrix();
      }
    });
    host.addEventListener("change", (e) => {
      const el = e.target,
        key = el.dataset.switch,
        chosen = el.dataset.pick,
        val = el.value;
      if (key) {
        if (key === "vis") {
          editView.show = el.checked;
          markView();
          return;
        }
        if (key === "labels") return patchLabels({ enabled: el.checked });
        if (key === "type") return patchType({ enabled: el.checked });
        if (key === "scanner")
          return api.reader(el.checked).catch(() => {
            render();
            info("Could not change reader state.");
          });
        if (key === "baseOn") baseOn = el.checked;
        if (key === "links") config.links = el.checked;
        if (key.startsWith("show:")) {
          const saved = findView(key.slice(5));
          saved.show = el.checked;
          if (editView.id === saved.id) editView.show = saved.show;
        }
        writeViews();
        if (view !== "views") render();
        return;
      }
      if (!chosen) return;
      const [a, p] = chosen.split(":");
      if (a === "roster") {
        rosterView = val;
        query = "";
        writeViews();
      } else if (a === "desktop" || a === "labelFilter" || view === "hud") {
        config[a] = ["limit", "timeout"].includes(a) ? Number(val) : val;
        writeViews();
      } else if (view === "labels") return patchType({ [a]: a === "gapPx" ? Number(val) : val });
      else if (a === "xmode") {
        editView.crossView = { mode: val, target: val === "off" ? "" : editView.crossView?.target || "*" };
        markView();
      } else if (a === "xtarget") {
        editView.crossView = { mode: editView.crossView?.mode || "in", target: val };
        markView();
      } else {
        if (p) {
          const r = nodeAt(p);
          if (a === "logic") r.join = val;
          if (a === "field") Object.assign(r, rule(val));
          if (a === "op") r.op = val;
          if (a === "val") r.value = val;
        } else editView[a] = a === "limit" ? Number(val) : val;
        markView();
      }
      render();
      $('[data-pick="' + chosen + '"]')?.focus({ preventScroll: true });
    });
    function sync(preferences) {
      const next = V.normalize(preferences);
      if (JSON.stringify(next) === JSON.stringify(config)) return;
      const visibilityChanged = findView(editView.id)?.show !== next.views.find((v) => v.id === editView.id)?.show;
      config = next;
      library = next.views;
      rosterView = next.selected;
      baseOn = next.main;
      // Preserve a filter being edited when another surface toggles visibility.
      const current = findView(editView.id);
      if (!changed) editView = clone(current || library[0]);
      else if (current && visibilityChanged) editView.show = current.show;
      if (view === "desk" || view === "hud" || (view === "views" && !changed)) render();
    }
    return { refresh, sync };
  }
  root.ContactWorkspace = { mount };
})(window);
