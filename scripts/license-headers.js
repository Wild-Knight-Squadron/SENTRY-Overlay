#!/usr/bin/env node
"use strict";

// license-headers.js - add SPDX, copyright line, and GPL-3.0-only notice
// to first-party source files.  Operates on a target directory tree and
// updates files in place (--write) or only reports (--check).
//
// Supported comment syntax:
//   js, ts  ->  // single-line
//   py, sh  ->  # single-line
//   html    ->  <!-- single-line -->
//   css     ->  /* single-line */
//   yaml, yml ->  # single-line
//
// Shebangs are preserved.  Vendor dirs (node_modules/, packaging/) are
// skipped.  Port-notice lines ("Ported from ...") are preserved and the
// header is inserted after them.

var fs = require("fs");
var path = require("path");
var spawn = require("child_process").spawnSync;

var GPL_NOTICE = [
  "SPDX-License-Identifier: GPL-3.0-only",
  "Copyright (C) 2025–2026 SENTRY contributors",
  "Licensed under the GNU General Public License v3.0 only.",
].join("\n");

// comment config: prefix, open, close tokens
var CMT = {
  js:    { p: "// ", o: "", c: "" },
  ts:    { p: "// ", o: "", c: "" },
  py:    { p: "# ", o: '"""', c: '"""' },
  sh:    { p: "# ", o: "", c: "" },
  css:   { p: "", o: "/* ", c: " */" },
  html:  { p: "", o: "<!-- ", c: " -->" },
  yaml:  { p: "# ", o: "", c: "" },
  yml:   { p: "# ", o: "", c: "" },
};

var SKIP_DIRS = ["node_modules", "packaging", "icons", "patches", ".git"];

function cmtFor(ext) { return CMT[ext] || null; }

function readShebang(buf) {
  var first = buf.toString().split("\n")[0];
  return first.startsWith("#!") ? first : null;
}

function hasPortNotice(buf) {
  var lines = buf.toString().split("\n");
  for (var i = 0; i < lines.length; i++) {
    var s = lines[i]
      .replace(/^(\s*(\/\/|#|<!--\s|--))?/, "")
      .replace(/(-->|\s)?$/, "")
      .replace(/^(\s*(\/\*\*|\*\/|\*))?\s*/, "")
      .replace(/(\s*(\/\*)?(\*\/)?)?\s*$/, "");
    if (/^Ported from/i.test(s)) return true;
  }
  return false;
}

function findPortNoticeLine(buf) {
  var lines = buf.toString().split("\n");
  for (var i = 0; i < lines.length; i++) {
    var s = lines[i]
      .replace(/^(\s*(\/\/|#|<!--\s|--))?/, "")
      .replace(/(-->|\s)?$/, "")
      .replace(/^(\s*(\/\*\*|\*\/|\*))?\s*/, "")
      .replace(/(\s*(\/\*)?(\*\/)?)?\s*$/, "");
    if (/^Ported from/i.test(s)) return i;
  }
  return -1;
}

function buildHeader(ext, c) {
  if (ext === "html") {
    return c.o + GPL_NOTICE + c.c;
  }
  if (ext === "css") {
    return c.o + GPL_NOTICE + c.c;
  }
  // js, ts, py, sh, yaml, yml: use prefix
  return GPL_NOTICE.split("\n").map(function(l) { return c.p + l; }).join("\n");
}

function processFile(filePath, mode) {
  var rel = path.relative(process.cwd(), filePath);
  var base = path.basename(filePath);
  var ext = path.extname(base).slice(1).toLowerCase();
  var c = cmtFor(ext);
  if (!c) return { status: "skip", reason: "no comment syntax" };

  try {
    var buf = fs.readFileSync(filePath);
  } catch (e) {
    return { status: "skip", reason: "read error" };
  }

  var shebang = readShebang(buf);
  var hasPn = hasPortNotice(buf);
  var header = buildHeader(ext, c);

  var text = buf.toString();
  var firstContent = shebang ? text.replace(/^\#\!.*\n/, "") : text;
  firstContent = firstContent.trimStart();

  // Check if header already present
  var already;
  var headerLines = header.trim().split("\n");
  var firstThree = firstContent.split("\n").slice(0, 3).join("\n").trim();
  if (ext === "html" || ext === "css") {
    already = firstContent.indexOf(header.trim()) === 0;
  } else {
    already = firstThree === header.trim();
  }

  if (already && !hasPn) return { status: "ok", file: rel };

  if (mode === "check") {
    var issues = [];
    if (!already) issues.push("missing header");
    if (hasPn) {
      var pnIdx = findPortNoticeLine(buf);
      if (pnIdx >= 0) {
        var above = text.split("\n").slice(0, pnIdx);
        var hasSpdx = above.some(function(l) { return l.indexOf("SPDX-License-Identifier") !== -1; });
        var hasCp = above.some(function(l) { return l.indexOf("Copyright (C)") !== -1; });
        if (!hasSpdx) issues.push("missing SPDX before port notice");
        if (!hasCp) issues.push("missing copyright before port notice");
      }
    }
    return issues.length
      ? { status: "malformed", file: rel, issues: issues }
      : { status: "ok", file: rel };
  }

  // mode === "write"
  var pnIdx = findPortNoticeLine(buf);
  var lines = text.split("\n");

  if (pnIdx >= 0) {
    // Insert header after port notice line
    var insertAt = pnIdx + 1;
    if (shebang) insertAt++;
    var headerArr = header.trim().split("\n");
    for (var i = 0; i < headerArr.length; i++) {
      lines.splice(insertAt + i, 0, headerArr[i]);
    }
    var newContent = lines.join("\n");
    fs.writeFileSync(filePath, newContent);
  } else {
    var prefix = shebang ? shebang + "\n" : "";
    var newContent = prefix + header.trim() + "\n\n" + firstContent;
    fs.writeFileSync(filePath, newContent);
  }

  return { status: "written", file: rel };
}

function collectFiles(root, depth) {
  if (depth > 40) return [];
  var out = [];
  var names = fs.readdirSync(root);
  for (var ni = 0; ni < names.length; ni++) {
    var name = names[ni];
    if (SKIP_DIRS.indexOf(name) !== -1) continue;
    var full = path.join(root, name);
    if (fs.statSync(full).isDirectory()) {
      out = out.concat(collectFiles(full, depth + 1));
    } else {
      var ext = path.extname(name).slice(1).toLowerCase();
      if (CMT[ext]) out.push(full);
    }
  }
  return out;
}

function main() {
  var args = process.argv.slice(2);
  if (!args.length || args.indexOf("--help") !== -1) {
    console.log("Usage: node scripts/license-headers.js [--check|--write] [directory]");
    console.log("  --check   report files missing or malformed headers (exit 1 if issues)");
    console.log("  --write   add/fix headers in place");
    console.log("  directory default: current directory");
    return 0;
  }

  var mode = "write";
  var targetDir = ".";

  for (var ai = 0; ai < args.length; ai++) {
    var a = args[ai];
    if (a === "--check") mode = "check";
    else if (a === "--write") mode = "write";
    else if (a.indexOf("--") !== 0) targetDir = a;
  }

  var files = collectFiles(path.resolve(targetDir), 0);
  var failures = 0;
  var written = 0;

  for (var fi = 0; fi < files.length; fi++) {
    var result = processFile(files[fi], mode);
    if (result.status === "ok") continue;

    if (mode === "check") {
      if (result.status === "malformed") {
        failures++;
        console.log("malformed: " + result.file + " - " + result.issues.join(", "));
      }
    } else {
      if (result.status === "written") written++;
    }
  }

  if (mode === "check") {
    if (failures) {
      console.log("\n" + failures + " file(s) with malformed or missing headers");
      return 1;
    }
    console.log("All headers OK");
    return 0;
  }

  console.log("Wrote headers to " + written + " file(s)");
  return 0;
}

process.exit(main());
