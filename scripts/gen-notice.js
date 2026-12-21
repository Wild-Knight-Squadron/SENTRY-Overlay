#!/usr/bin/env node

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * gen-notice.js — scan the tree for IRIS port headers and generate NOTICE.
 *
 * Usage:
 * node scripts/gen-notice.js (write NOTICE)
 * node scripts/gen-notice.js --check (exit 1 if NOTICE is out of date)
 *
 * Port-header pattern (accepted in line comments, block comments and HTML comments):
 * the pattern is assembled from fragments below so this generator's own source
 * is never picked up as a ported-file header
 *
 * A comment line that starts with the port-notice phrase but does not match
 * the full pattern is malformed: the generator lists the file and exits 1
 * instead of writing a NOTICE.
 *
 * Test files (scripts/test_*.js) are skipped so sample header strings in
 * tests are not picked up as ported files.
 *
 * Always writes NOTICE (never modifies it in --check mode).
 */

const fs = require("fs");
const path = require("path");

const ROOT = __dirname + "/..";

// The port-notice phrase that must start a header line (after the comment marker).
// Assembled from fragments so this generator's own source does not contain a
// literal phrase that the scanner would treat as a ported-file header.
// The full pattern is: <phrase> <version> (<author>, commit <hash>, file <origin>) by Wild Knight Squadron, <date>
const PORT_PHRASE = "Ported and modified" + " from" + " IRIS";
// The full, well-formed header pattern.
const CORE_RE = new RegExp(
  "^" + PORT_PHRASE + " ([\\d.]+) \\(([^,]+), commit ([a-fA-F0-9]+), file ([^)]+)\\) by Wild Knight Squadron, (\\d{4}-\\d{2}-\\d{2})"
);

// ── helpers ────────────────────────────────────────────────────────────

// Returns the comment text of a line for //, /* */ and <!-- --> comments, or
// null if the line is not one of those comment styles. (# starts a comment in
// other languages too, but NOT in the JS/JSON of this tree, so a # line is
// plain text there and must not be read as a header.)
function stripCommentMarker(line) {
  const t = line.trim();
  if (t.startsWith("//")) return t.slice(2).trim();
  if (t.startsWith("/*")) {
    let inner = t.slice(2);
    if (inner.endsWith("*/")) inner = inner.slice(0, -2);
    return inner.trim();
  }
  if (t.startsWith("<!--")) {
    let inner = t.slice(4);
    if (inner.endsWith("-->")) inner = inner.slice(0, -3);
    return inner.trim();
  }
  return null;
}

function isTestFile(rel) {
  return /^scripts\/test_[^/]*\.js$/.test(rel);
}

function walk(dir, files, base) {
  base = base || "";
  try {
    const entries = fs.readdirSync(path.join(dir, base), { withFileTypes: true });
    for (const e of entries) {
      const rel = base ? base + "/" + e.name : e.name;
      if (e.isDirectory()) {
        // skip node_modules and .git
        if (e.name === "node_modules" || e.name === ".git") continue;
        walk(dir, files, rel);
      } else {
        files.push(rel);
      }
    }
  } catch (_) {}
}

function scanPortHeaders(baseDir) {
  const root = baseDir || ROOT;
  const ported = [];
  const malformed = [];
  const files = [];
  walk(root, files);
  for (const rel of files) {
    if (rel.includes("node_modules/") || rel.includes(".git/") || rel.endsWith(".wasm") || rel.endsWith(".bin")) continue;
    if (isTestFile(rel)) continue; // sample header strings in tests are not ported files
    const fp = path.join(root, rel);
    let content;
    try { content = fs.readFileSync(fp, "utf8"); } catch (_) { continue; }
    const lines = content.split("\n");
    for (const line of lines) {
      const comment = stripCommentMarker(line);
      if (comment === null) continue;
      if (!comment.startsWith(PORT_PHRASE)) continue;
      const m = comment.match(CORE_RE);
      if (m) {
        ported.push({
          origin: m[4],
          originFile: rel,
          author: m[2],
          commit: m[3],
          date: m[5],
          version: m[1],
        });
      } else if (!malformed.includes(rel)) {
        malformed.push(rel);
      }
    }
  }
  // Deduplicate by originFile
  const seen = new Set();
  return {
    ported: ported.filter(p => { if (seen.has(p.originFile)) return false; seen.add(p.originFile); return true; }),
    malformed,
  };
}

function readModelsMd(baseDir) {
  const mdPath = path.join(baseDir || ROOT, "native/iris-wasm/models/MODELS.md");
  const lines = [];
  try {
    lines.push(...fs.readFileSync(mdPath, "utf8").split("\n"));
  } catch (_) { return []; }
  const models = [];
  for (const line of lines) {
    // Pipe-delimited rows after the header separator line
    if (line.includes("|---") || line.trim() === "" || line.startsWith("#") || line.startsWith("| File") || line.startsWith("|------")) continue;
    const cols = line.split("|").map(c => c.trim()).filter(Boolean);
    if (cols.length >= 7) {
      models.push({
        file: cols[0],
        size: cols[1],
        sha: cols[2],
        originPath: cols[3],
        commit: cols[4],
        license: cols[5],
      });
    }
  }
  return models;
}

function generateNotice(ported, models) {
  const lines = [];
  lines.push("SENTRY Overlay Notices");
  lines.push("");
  lines.push("Product and Copyright");
  lines.push("SENTRY Overlay — Open-source companion overlay for Star Citizen.");
  lines.push("Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.");
  lines.push("");
  lines.push("License");
  lines.push("This project is licensed under the GNU General Public License v3.0 only (GPL-3.0).");
  lines.push("The full license text is in the LICENSE file.");
  lines.push("Source and releases live at https://github.com/Wild-Knight-Squadron/SENTRY-Overlay.");
  lines.push("");
  lines.push("IRIS Attribution");
  lines.push("IRIS 2.2.0 — Niteb1rd — https://github.com/Niteb1rd/IRIS — commit 49491d3 — GPL-3.0");
  lines.push("IRIS is an independent project; its author is not affiliated with or endorsing SENTRY/NAVCOM.");
  lines.push("");

  // Ported files table
  lines.push("Ported Files");
  lines.push("Origin file | Our file | Date");
  lines.push("------------|----------|----");
  if (ported.length > 0) {
    for (const p of ported) {
      lines.push(`${p.origin} | ${p.originFile} | ${p.date}`);
    }
  } else {
    lines.push("None");
  }
  lines.push("");

  // Model files
  lines.push("Model Files (unmodified copies)");
  lines.push("Origin Path | File | Size (bytes) | SHA-256");
  lines.push("------------|------|-------------|--------");
  if (models.length > 0) {
    for (const m of models) {
      lines.push(`${m.originPath} | ${m.file} | ${m.size} | ${m.sha}`);
    }
  } else {
    lines.push("None");
  }
  lines.push("");
  // sc-telemetry decode port (MIT). The decode path in
  // src/main/sc-telemetry-wire.js is ported from sc-telemetry's wire codec.
  lines.push("Ported Telemetry Decoder");
  lines.push("sc-telemetry 0.2.0 wire codec (decode path) - MIT License - ported in src/main/sc-telemetry-wire.js.");
  lines.push("Copyright (c) 2026 Wild Knight Squadron (sc-telemetry). Schema extraction / install discovery in sc-telemetry adapted from voidput/sc-telemetry, Copyright (c) 2026 voidput.");
  lines.push("The MIT copyright notice and permission notice are reproduced in full in licenses/sc-telemetry-MIT.txt.");
  lines.push("");
  lines.push("CIG Disclaimer");
  lines.push("SENTRY Overlay is an unofficial fan project and is not affiliated with Cloud Imperium Games or Roberts Space Industries. Star Citizen and Roberts Space Industries are trademarks of their owners.");
  lines.push("");
  lines.push("Third-party notices: see THIRD-PARTY-NOTICES.md.");
  return lines.join("\n") + "\n";
}

// ── main ───────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const checkMode = args.includes("--check");

const scan = scanPortHeaders();
const ported = scan.ported;

// Malformed port-notice headers fail loudly in both modes.
if (scan.malformed.length > 0) {
  console.error("Malformed IRIS port-notice header (line starts with the phrase but does not match the pattern):");
  for (const f of scan.malformed) {
    console.error("  " + f);
  }
  process.exit(1);
}

const models = readModelsMd();
const expected = generateNotice(ported, models);
const noticePath = path.join(ROOT, "NOTICE");

if (checkMode) {
  let existing = "";
  if (fs.existsSync(noticePath)) {
    existing = fs.readFileSync(noticePath, "utf8");
  }
  if (existing !== expected) {
    console.error("NOTICE is out of date — run: node scripts/gen-notice.js");
    process.exit(1);
  }
  console.log("NOTICE is up to date");
  process.exit(0);
}

// Write mode
fs.writeFileSync(noticePath, expected, "utf8");
console.log(`NOTICE written (${ported.length} ported files, ${models.length} models)`);
