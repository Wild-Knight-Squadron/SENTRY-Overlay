#!/usr/bin/env node
"use strict";

/**
 * License-header tool for SENTRY Overlay source.
 * Adds SPDX, copyright and GPL notice headers to first-party files.
 *
 * Usage: node scripts/license-headers.js --check|--write [directory]
 *
 * Default directory: project root.
 */

const fs = require("fs");
const path = require("path");
const os = require("os");

// ── constants ──────────────────────────────────────────────────────────
const REQUIRED_HEADER = `SPDX-License-Identifier: GPL-3.0-only
Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
No warranty is provided.
See the LICENSE file for the full license text.`;

const PORT_PREFIX = "Ported and modified from IRIS 2.2.0";

// ── skip list ──────────────────────────────────────────────────────────
const SKIP_DIRS = ["node_modules", "dist"];
const SKIP_EXTS = new Set([
  ".json", ".lock", ".lockb",
  ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico", ".svg", ".webp",
  ".ttf", ".otf", ".woff", ".woff2", ".eot",
  ".pkl", ".pt", ".pth", ".bin", ".safetensors",
  ".onnx",
  ".md", ".txt", "LICENSE", "CONTRIBUTING", "README", "CHANGELOG", "REPO_MAP",
]);

const VENDOR_PATHS = [
  "src/renderer/vendor",
  "src/renderer/fonts",
];

function shouldSkipFile(filePath, dirName, baseDir) {
  const rel = path.relative(baseDir, filePath);
  for (const sd of SKIP_DIRS) {
    if (rel.startsWith(sd + path.sep) || rel.startsWith(sd + "/")) return true;
  }
  for (const vp of VENDOR_PATHS) {
    if (rel.startsWith(vp + path.sep) || rel.startsWith(vp + "/")) return true;
  }
  const base = path.basename(filePath);
  if (SKIP_EXTS.has(path.extname(base))) return true;
  if (base === "package.json" || base === "package-lock.json") return true;
  if (base.endsWith("-lock.json")) return true;
  if (base.endsWith(".lock")) return true;
  return false;
}

// ── comment syntax per extension ──────────────────────────────────────
const EXT_COMMENTS = {
  ".js":   { start: "//", multiLine: false },
  ".jsx":  { start: "//", multiLine: false },
  ".ts":   { start: "//", multiLine: false },
  ".tsx":  { start: "//", multiLine: false },
  ".py":   { start: "#", multiLine: false },
  ".sh":   { start: "#", multiLine: false },
  ".bash": { start: "#", multiLine: false },
  ".ps1":  { start: "#", multiLine: false },
  ".psm1": { start: "#", multiLine: false },
  ".cmd":  { start: "REM", multiLine: false },
  ".bat":  { start: "REM", multiLine: false },
  ".css":  { start: "/*", multiLine: true, end: "*/" },
  ".html": { start: "<!--", multiLine: true, end: "-->" },
  ".yml":  { start: "#", multiLine: false },
  ".yaml": { start: "#", multiLine: false },
};

function getCommentSyntax(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return EXT_COMMENTS[ext] || null;
}

// ── header construction ───────────────────────────────────────────────
function buildHeader(filePath, isPortFile) {
  const ext = path.extname(filePath).toLowerCase();
  const cs = getCommentSyntax(filePath);

  if (cs && cs.multiLine) {
    // multi-line comment style (CSS: /* */, HTML: <!-- -->)
    const lines = [cs.start];
    const text = REQUIRED_HEADER;
    for (const line of text.split("\n")) {
      lines.push(` ${line}`);
    }
    lines.push(` ${cs.end}`);
    return lines.join("\n");
  }

  // single-line comment style
  const lines = [];
  const text = REQUIRED_HEADER;
  for (const line of text.split("\n")) {
    if (cs.start === "REM") {
      lines.push(`${cs.start} ${line}`);
    } else {
      lines.push(`${cs.start} ${line}`);
    }
  }
  return lines.join("\n");
}

function buildPortHeader(filePath, originPath) {
  const ext = path.extname(filePath).toLowerCase();
  const cs = getCommentSyntax(filePath);
  const today = new Date().toISOString().slice(0, 10);
  const notice = `Ported and modified from IRIS 2.2.0 (Niteb1rd, commit 49491d3, file ${originPath}) by Wild Knight Squadron, ${today}`;

  if (cs && cs.multiLine) {
    const lines = [cs.start];
    lines.push(` ${notice}`);
    lines.push(` ${cs.end}`);
    lines.push("");
    return lines.join("\n");
  }

  const lines = [];
  lines.push(`${cs.start} ${notice}`);
  lines.push("");
  return lines.join("\n");
}

// ── file analysis ─────────────────────────────────────────────────────
function hasPortNotice(content) {
  // Check first comment block for port notice (may be commented)
  const lines = content.split("\n");

  // For shebang files, skip line 1
  let startIdx = 0;
  if (lines[0] && lines[0].startsWith("#!")) {
    startIdx = 1;
  }

  for (let i = startIdx; i < Math.min(startIdx + 20, lines.length); i++) {
    const trimmed = lines[i] ? lines[i].trim() : "";
    // Strip common comment markers to find the actual text
    const clean = trimmed.replace(/^[\/\*\-#\>\s]+/, "").replace(/^\s+/, "");
    if (clean.startsWith(PORT_PREFIX)) {
      return true;
    }
  }
  return false;
}

function hasMalformedPortNotice(content) {
  // A port notice line exists but is malformed (missing commit hash / date)
  const lines = content.split("\n");
  let startIdx = 0;
  if (lines[0] && lines[0].startsWith("#!")) {
    startIdx = 1;
  }
  for (let i = startIdx; i < Math.min(startIdx + 20, lines.length); i++) {
    const trimmed = lines[i] ? lines[i].trim() : "";
    const clean = trimmed.replace(/^[\/\*\-#\>\s]+/, "").replace(/^\s+/, "");
    if (clean.startsWith(PORT_PREFIX) && !clean.includes("commit 49491d3")) {
      return true;
    }
  }
  return false;
}

function hasSpdx(content) {
  return content.includes("SPDX-License-Identifier: GPL-3.0-only");
}

function hasCopyright(content) {
  return content.includes("Copyright (C) 2025-2026 Wild Knight Squadron and contributors");
}

function hasGplNotice(content) {
  return content.includes("This program is free software: you can redistribute it and/or modify");
}

function analyzeFile(filePath, baseDir, originPath) {
  let content;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return { error: "unreadable" };
  }

  const isPort = hasPortNotice(content);
  const hasSpdx_ = hasSpdx(content);
  const hasCopy_ = hasCopyright(content);
  const hasNotice_ = hasGplNotice(content);

  if (isPort) {
    // Port files: check SPDX + copyright
    if (!hasSpdx_ || !hasCopy_) {
      return { status: "missing-port-header", hasSpdx: hasSpdx_, hasCopy: hasCopy_, hasNotice: hasNotice_ };
    }
    // Check for malformed port notice (line exists but missing commit 49491d3 / date)
    if (hasMalformedPortNotice(content)) {
      return { status: "malformed-port-notice" };
    }
    return { status: "ok" };
  }

  // Regular files: check all three
  if (!hasSpdx_ && !hasCopy_ && !hasNotice_) {
    return { status: "no-header", hasSpdx: false, hasCopy: false, hasNotice: false };
  }

  if (!hasSpdx_) return { status: "missing-spdx", hasSpdx: false, hasCopy: hasCopy_, hasNotice: hasNotice_ };
  if (!hasCopy_) return { status: "missing-copyright", hasSpdx: hasSpdx_, hasCopy: false, hasNotice: hasNotice_ };
  if (!hasNotice_) return { status: "missing-gpl", hasSpdx: hasSpdx_, hasCopy: hasCopy_, hasNotice: false };

  return { status: "ok" };
}

// ── write header ──────────────────────────────────────────────────────
function writeHeader(filePath, baseDir, originPath) {
  let content = fs.readFileSync(filePath, "utf8");
  let lines = content.split("\n");

  // Determine shebang
  let shebang = "";
  let commentStartIdx = 0;
  if (lines[0] && lines[0].startsWith("#!")) {
    shebang = lines[0];
    commentStartIdx = 1;
  }

  const isPort = hasPortNotice(content);

  if (isPort) {
    // For port files, check if SPDX+copyright already present
    if (hasSpdx(content) && hasCopyright(content)) {
      return false; // nothing to do
    }
    // Port notice stays in place; insert SPDX + copyright lines after it
    let insertIdx = -1;
    let cs = getCommentSyntax(filePath);
    for (let i = commentStartIdx; i < Math.min(commentStartIdx + 20, lines.length); i++) {
      const trimmed = lines[i] ? lines[i].trim() : "";
      const clean = trimmed.replace(/^[\/\*\-#\>\s]+/, "").replace(/^\s+/, "");
      if (clean.startsWith(PORT_PREFIX)) {
        insertIdx = i;
        break;
      }
    }
    if (insertIdx === -1) {
      // fallback: treat like a regular file
      insertIdx = commentStartIdx;
    }
    const spdxLine = cs ? `${cs.start} SPDX-License-Identifier: GPL-3.0-only` : "SPDX-License-Identifier: GPL-3.0-only";
    const copyLine = cs ? `${cs.start} Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.` : "Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.";
    lines.splice(insertIdx + 1, 0, spdxLine, copyLine);
    content = lines.join("\n");
    fs.writeFileSync(filePath, content, "utf8");
    return true;
  }

  let headerText = buildHeader(filePath, false);
  if (shebang) {
    headerText = shebang + "\n\n" + headerText;
    content = headerText + "\n" + lines.slice(commentStartIdx).join("\n");
  } else {
    content = headerText + "\n" + lines.join("\n");
  }

  fs.writeFileSync(filePath, content, "utf8");
  return true;
}

// ── collect files ─────────────────────────────────────────────────────
function collectFiles(dir, baseDir, results, skipped) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.includes(entry.name)) continue;
      let skipVendor = false;
      for (const vp of VENDOR_PATHS) {
        const relDir = path.relative(baseDir, full);
        if (relDir.startsWith(vp + path.sep) || relDir.startsWith(vp + "/")) {
          skipVendor = true;
          break;
        }
      }
      if (skipVendor) continue;
      collectFiles(full, baseDir, results, skipped);
    } else {
      if (shouldSkipFile(full, entry.name, baseDir)) continue;
      const result = analyzeFile(full, baseDir, null);
      result.file = full;
      results.push(result);
    }
  }
}

// Like collectFiles, but files with no comment syntax for their extension
// are collected separately as "skipped" (reported, never analyzed or written).
function collectFilesWithSkipped(dir, baseDir, results, skipped) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.includes(entry.name)) continue;
      let skipVendor = false;
      for (const vp of VENDOR_PATHS) {
        const relDir = path.relative(baseDir, full);
        if (relDir.startsWith(vp + path.sep) || relDir.startsWith(vp + "/")) {
          skipVendor = true;
          break;
        }
      }
      if (skipVendor) continue;
      collectFilesWithSkipped(full, baseDir, results, skipped);
    } else {
      if (shouldSkipFile(full, entry.name, baseDir)) continue;
      if (!getCommentSyntax(full)) {
        skipped.push(full);
        continue;
      }
      const result = analyzeFile(full, baseDir, null);
      result.file = full;
      results.push(result);
    }
  }
}

// ── mode: check ───────────────────────────────────────────────────────
function doCheck(dir) {
  const results = [];
  const skipped = [];
  collectFilesWithSkipped(dir, dir, results, skipped);

  let ok = 0, missing = 0, malformed = 0;
  const missingFiles = [];

  const malformedFiles = [];
  for (const r of results) {
    if (r.status === "ok") {
      ok++;
    } else if (r.status === "no-header" || r.status === "missing-port-header") {
      missing++;
      missingFiles.push(r.file);
    } else if (r.status === "malformed-port-notice") {
      malformed++;
      malformedFiles.push(r.file);
    } else {
      malformed++;
    }
  }

  console.log(`Files checked: ${results.length}`);
  console.log(`With proper header: ${ok}`);
  console.log(`Missing header: ${missing}`);
  console.log(`Malformed port notice: ${malformed}`);
  console.log(`Skipped (no comment syntax for extension): ${skipped.length}`);
  if (skipped.length > 0 && skipped.length <= 50) {
    for (const f of skipped) console.log(`  [skipped] ${path.relative(dir, f)}`);
  } else if (skipped.length > 50) {
    console.log(`  ... (${skipped.length} files total skipped)`);
  }
  if (missingFiles.length > 0 && missingFiles.length <= 50) {
    for (const f of missingFiles) console.log(`  [missing] ${path.relative(dir, f)}`);
  } else if (missingFiles.length > 50) {
    console.log(`  ... (${missingFiles.length} files total missing)`);
  }
  if (malformedFiles.length > 0 && malformedFiles.length <= 50) {
    for (const f of malformedFiles) console.log(`  [malformed] ${path.relative(dir, f)}`);
  } else if (malformedFiles.length > 50) {
    console.log(`  ... (${malformedFiles.length} files total malformed)`);
  }

  return missing + malformed > 0;
}

// ── mode: write ───────────────────────────────────────────────────────
function doWrite(dir) {
  const results = [];
  const skipped = [];
  collectFilesWithSkipped(dir, dir, results, skipped);

  let changed = 0, unchanged = 0;

  for (const r of results) {
    if (r.status === "ok") {
      unchanged++;
      continue;
    }
    if (writeHeader(r.file, dir, null)) {
      changed++;
    } else {
      unchanged++;
    }
  }

  console.log(`Files checked: ${results.length}`);
  console.log(`Modified: ${changed}`);
  console.log(`Unchanged (already correct): ${unchanged}`);
  console.log(`Skipped (no comment syntax for extension): ${skipped.length}`);
  if (skipped.length > 0 && skipped.length <= 50) {
    for (const f of skipped) console.log(`  [skipped] ${path.relative(dir, f)}`);
  } else if (skipped.length > 50) {
    console.log(`  ... (${skipped.length} files total skipped)`);
  }
}

// ── main ──────────────────────────────────────────────────────────────
function main() {
  const args = process.argv.slice(2);
  let mode = null;
  let targetDir = null;

  for (const arg of args) {
    if (arg === "--check") {
      mode = "check";
    } else if (arg === "--write") {
      mode = "write";
    } else if (arg.startsWith("-")) {
      // Unknown flag: refuse instead of guessing.
      console.error(`Error: unknown flag ${arg}`);
      console.error("Usage: node license-headers.js [--check|--write] [directory]");
      process.exit(2);
    } else if (targetDir === null) {
      // First non-flag argument is the directory (relative or absolute).
      targetDir = arg;
    } else {
      console.error(`Error: unexpected argument ${arg}`);
      process.exit(2);
    }
  }

  if (mode === null) {
    console.error("Usage: node license-headers.js [--check|--write] [directory]");
    process.exit(1);
  }

  targetDir = targetDir || process.cwd();
  targetDir = path.resolve(targetDir);

  if (!fs.existsSync(targetDir)) {
    console.error(`Error: directory ${targetDir} does not exist`);
    process.exit(1);
  }

  if (mode === "check") {
    const hasIssues = doCheck(targetDir);
    process.exit(hasIssues ? 1 : 0);
  } else if (mode === "write") {
    doWrite(targetDir);
    process.exit(0);
  }
}

main();
