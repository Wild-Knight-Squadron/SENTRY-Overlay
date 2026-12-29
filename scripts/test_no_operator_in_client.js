// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// GPL-08 rework (GPL-09 MF5): verify no denylisted operator identity is used
// in a handle comparison, constant assignment, includes/set membership or
// equality set anywhere in src/ or scripts/, in ANY file type (not just .js).
// The denylist comes from the DENYLIST_FILE env var (one name per line) when
// set. Without DENYLIST_FILE only the synthetic self-test placeholder is
// used, so no real owner identifier is written in this file.
// Self-test: the scan must FAIL on a known-bad sample and must NOT flag
// data-only fixture entries.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const DEFAULT_DENY = ["synthoperator"];

const denylist = (process.env.DENYLIST_FILE
  ? fs.readFileSync(process.env.DENYLIST_FILE, "utf8")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
  : DEFAULT_DENY);

const root = path.join(__dirname, "..");

// MF5 fix: the old regexes ended with a word boundary after the closing
// quote, so they never matched. The files listed here use the denylisted
// identity ONLY as invented fixture data (sample rows, screenshot fixtures,
// unit-test samples); they are not gates. Every other file must be free of
// the gating forms below.
const FIXTURE_ALLOW = new Set([
  // src/main/ui-fixture.js: invented sample rows for the offline UI fixture
  // (sample handles, not access gates).
  path.join("src", "main", "ui-fixture.js"),
  // scripts/test_* fixtures: invented sample handles in parse/narrative/API
  // unit-test data (they assert parsing behaviour, not access control).
  path.join("scripts", "test_contacts.js"),
  path.join("scripts", "test_shard_detect.js"),
  path.join("scripts", "test_api_smoke.py"),
  path.join("scripts", "test_event_observed.js"),
  path.join("scripts", "test_intel_feed.js"),
  path.join("scripts", "test_log_parse.js"),
  path.join("scripts", "test_mention.js"),
  path.join("scripts", "test_narrative_log.js"),
  path.join("scripts", "test_narrative_rawlog_guard.js"),
  path.join("scripts", "test_parsepack.js"),
  path.join("scripts", "test_redact_identity.js"),
]);

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectFiles(baseDir, acc) {
  acc = acc || [];
  const entries = fs.readdirSync(baseDir);
  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    const fp = path.join(baseDir, entry);
    const stat = fs.statSync(fp);
    if (stat.isDirectory()) collectFiles(fp, acc);
    else acc.push({ rel: path.relative(root, fp), full: fp });
  }
  return acc;
}

// Match a denylisted identity inside a string literal that is used in a
// comparison (==/===/!=/!==, either side), a constant assignment, or an
// includes()/set membership call. The literal must EQUAL the name
// (case-insensitive); a longer string containing it is not a match.
// No trailing word boundary (that was the MF5 bug).
function gatingFormsRegexFor(name) {
  const n = escapeRegExp(name);
  // The literal IS the name wrapped in quotes (case-insensitive), not a
  // generic quoted-string pattern: a replace-based approach left a generic
  // matcher that hit every quoted string in the tree.
  const lit = `(?:"${n}"|'${n}')`;
  const forms = [
    // comparisons, literal on either side (covers toLowerCase() === "name")
    `${lit}\\s*(?:==|===|!=|!==)`,
    `(?:==|===|!=|!==)\\s*${lit}`,
    // constant assignments: const/let/var NAME = "name"
    `\\b(?:const|let|var)\\s+[A-Za-z_$][\\w$]*\\s*=\\s*${lit}`,
    // plain assignments: x = "name" / x.y = "name"
    `[A-Za-z_$][\\w$]*(?:\\.[A-Za-z_$][\\w$]*)*\\s*=\\s*${lit}`,
    // includes / set membership: .includes("name"), .has("name")
    `\\.includes\\s*\\(\\s*${lit}\\s*\\)`,
    `\\.has\\s*\\(\\s*${lit}\\s*\\)`,
  ];
  return new RegExp(forms.join("|"), "i");
}

function literalEqualsName(snippet, name) {
  const m = snippet.match(/(?:"([^"]*)"|'([^']*)')/);
  if (!m) return false;
  const lit = m[1] != null ? m[1] : m[2];
  return String(lit).toLowerCase() === String(name).toLowerCase();
}

function scanContent(content, names) {
  const hits = [];
  for (const name of names) {
    // Fast pre-check: every gating form contains the quoted name literally,
    // so a file that does not contain the name at all (case-insensitive)
    // cannot match. Skips large bundled files without changing detection.
    if (!content.toLowerCase().includes(name.toLowerCase())) continue;
    const re = gatingFormsRegexFor(name);
    let m;
    while ((m = re.exec(content)) !== null) {
      if (literalEqualsName(m[0], name)) {
        hits.push(name);
        break;
      }
      if (m.index === re.lastIndex) re.lastIndex += 1;
    }
  }
  return hits;
}

function scan() {
  const dirs = ["src", "scripts"];
  const found = [];
  for (const dir of dirs) {
    const full = path.join(root, dir);
    if (!fs.existsSync(full)) continue;
    const files = collectFiles(full);
    for (const f of files) {
      // Skip this file itself: it holds the denylist default and the
      // known-bad self-test samples, not a gate.
      if (f.rel === path.join("scripts", "test_no_operator_in_client.js")) continue;
      let content;
      try { content = fs.readFileSync(f.full, "utf8"); } catch { continue; }
      const allowed = FIXTURE_ALLOW.has(f.rel);
      for (const hit of scanContent(content, denylist)) {
        // Fixture-allowed files may hold the name as data only; a gating
        // form there is tolerated because the file is fixture data, not a
        // gate (listed above with the reason).
        // Report the file and the entry number only; never print the value.
        if (!allowed) found.push(`${f.rel}: denylisted identity used in comparison/assignment (denylist entry #${denylist.indexOf(hit) + 1})`);
      }
    }
  }
  return found;
}

// --- Self-test (MF5): the scan must fail on a known-bad sample. ---
// The synthetic-tree helper below builds a throwaway tree OUTSIDE the repo
// (fs.mkdtempSync) so the scan can be driven against controlled contents
// without touching the real tree; the tree is removed before the test ends.
function scanTreeFiles(files) {
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "no-op-scan-"));
  try {
    for (const [rel, content] of files) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
    const found = [];
    for (const rel of files.map((f) => f[0])) {
      const hits = scanContent(fs.readFileSync(path.join(dir, rel), "utf8"), DEFAULT_DENY);
      if (hits.length > 0) found.push(`${rel}: ${hits.join(", ")}`);
    }
    return found;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function selfTest() {
  const bad = [
    'if (handle === "synthoperator") { open(); }',
    'if (handle == "synthoperator") return true;',
    'if (handle !== "synthoperator") return false;',
    "const DEBUG_OPERATOR = \"synthoperator\";",
    "let operator = 'synthoperator';",
    "state.operator = \"synthoperator\";",
    "const allowed = known.includes(\"synthoperator\");",
    "const set = new Set(); set.has(\"synthoperator\");",
    "if (me.handle.toLowerCase() === \"synthoperator\") {}",
  ];
  for (const sample of bad) {
    const hits = scanContent(sample, DEFAULT_DENY);
    assert.ok(hits.length > 0, `self-test: scanner must flag sample: ${sample}`);
  }
  // Data-only occurrences are NOT flagged (fixtures, copy, comments).
  const okSamples = [
    "// operator handle used to be synthoperator in old builds",
    'const SAMPLE = [{ handle: "synthoperator", timesSeen: 4 }];',
    'note("shared by synthoperator, seen in global chat");',
    'const longer = "synthoperatorfixture";',
  ];
  for (const sample of okSamples) {
    const hits = scanContent(sample, DEFAULT_DENY);
    assert.strictEqual(hits.length, 0, `self-test: data-only sample must not be flagged: ${sample}`);
  }
  // MF5 correction: a gating form in ANY production file that is not
  // fixture-allowed must fail the scan - including src/renderer files that
  // used to sit in the allowlist (contacts, ingame-hud, data-view). Prove
  // it two ways: the allowlist no longer names them, and a scan of a
  // synthetic tree with the gate in each of them (plus a fresh renderer
  // file) reports hits.
  const rendererGate = 'if (me.handle === "synthoperator") { paintDebugButtons(); }';
  for (const rel of [
    path.join("src", "renderer", "contacts.js"),
    path.join("src", "renderer", "ingame-hud.js"),
    path.join("src", "renderer", "data-view.js"),
    path.join("src", "renderer", "some-other-renderer.js"),
  ]) {
    assert.ok(!FIXTURE_ALLOW.has(rel), `self-test: ${rel} must not be fixture-allowlisted`);
  }
  const treeHits = scanTreeFiles([
    [path.join("src", "renderer", "contacts.js"), rendererGate],
    [path.join("src", "renderer", "ingame-hud.js"), 'const operatorHandle = "synthoperator";'],
    [path.join("src", "renderer", "data-view.js"), 'const set = new Set(); set.has("synthoperator");'],
    [path.join("src", "renderer", "some-other-renderer.js"), 'state.operator = "synthoperator";'],
  ]);
  assert.strictEqual(treeHits.length, 4, `self-test: scan of synthetic tree must flag all four renderer gates, got: ${treeHits.join(" | ")}`);
  // The same tree without any gate reports nothing.
  const cleanHits = scanTreeFiles([
    [path.join("src", "renderer", "contacts.js"), rendererGate.replace("synthoperator", "someone")],
  ]);
  assert.strictEqual(cleanHits.length, 0, "self-test: clean synthetic tree must not be flagged");
}

selfTest();

const found = scan();
if (found.length > 0) {
  console.error("FAIL: denylisted operator identity used in client code:");
  for (const f of found) console.error(`  - ${f}`);
  assert.fail(`${found.length} denylisted identity references found in src/ and scripts/`);
}
console.log(`no operator name comparison found in client code (${denylist.length} denylist entries, ${process.env.DENYLIST_FILE ? "from DENYLIST_FILE" : "synthetic placeholder only"}) ok`);
console.log("# done test_no_operator_in_client.js");
