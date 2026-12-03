#!/usr/bin/env node
"use strict";

// doc-scrub.js - scrub sensitive content from docs for public export.
//
// Scans a target directory tree for:
//   - IPv4 addresses (e.g. 127.0.0.1)
//   - Hostnames (e.g. sentry.wildknightsquadron.com, navcom.ai)
//   - Splunk / HESK / internal URLs
//   - Ticket numbers (e.g. #866, #973, HESK #955)
//   - Account / person names (NAVCOM, operator)
//   - Local filesystem paths (e.g. /etc/yum.repos.d/, /usr/local/)
//
// Modes:
//   --check   dry-run: report matches, exit 0 if clean, 1 if findings.
//   --write   replace in place with [REDACTED] placeholders.
//
// Skipped directories: node_modules/, .git/, packaging/
//

var fs = require("fs");
var path = require("path");

var SKIP_DIRS = ["node_modules", ".git", "packaging"];
var SCRUB_PATTERNS = [
  { re: /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g,     repl: "[REDACTED:IP]" },
  { re: /\bsentry\.wildknightsquadron\.com\b/g,          repl: "[REDACTED:HOST]" },
  { re: /\bnavcom\.ai\b/g,                               repl: "[REDACTED:HOST]" },
  { re: /\bsentry-api\b/g,                               repl: "[REDACTED:SERVICE]" },
  { re: /\bSENTRY-API\b/g,                               repl: "[REDACTED:SERVICE]" },
  { re: /\bsplunk\./g,                                   repl: "[REDACTED:SPLUNK]." },
  { re: /\bhesk\./g,                                     repl: "[REDACTED:HESK]." },
  { re: /HESK\s*#\d+/g,                                  repl: "[REDACTED:TICKET]" },
  { re: /#\d{3,5}/g,                                     repl: "[REDACTED:TICKET]" },
  { re: /\bnavcom\b/gi,                                  repl: "[REDACTED:PROJECT]" },
  { re: /operator/gi,                                    repl: "[REDACTED:ROLE]" },
  { re: /\/etc\//g,                                       repl: "[REDACTED:PATH]/" },
  { re: /\/usr\//g,                                       repl: "[REDACTED:PATH]/" },
  { re: /\/var\//g,                                       repl: "[REDACTED:PATH]/" },
  { re: /\/opt\//g,                                       repl: "[REDACTED:PATH]/" },
  { re: /wildknightsquadron\.com/g,                       repl: "[REDACTED:DOMAIN]" },
  { re: /Wild-Knight-Squadron/g,                         repl: "[REDACTED:ORG]" },
];

var EXTENSIONS = [".md", ".txt", ".rst", ".py", ".js", ".ts", ".sh", ".yaml", ".yml", ".json", ".cfg", ".conf", ".spec.tpl"];

function shouldSkip(entry) { return SKIP_DIRS.indexOf(entry) !== -1; }

function collectFiles(dir) {
  var files = [];
  var entries = fs.readdirSync(dir, { withFileTypes: true });
  for (var i = 0; i < entries.length; i++) {
    var e = entries[i];
    var fp = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (shouldSkip(e.name)) continue;
      files = files.concat(collectFiles(fp));
    } else if (e.isFile() && EXTENSIONS.indexOf(path.extname(e.name)) !== -1) {
      files.push(fp);
    }
  }
  return files;
}

function scrub(line, mode, findings) {
  var changed = line;
  for (var i = 0; i < SCRUB_PATTERNS.length; i++) {
    var p = SCRUB_PATTERNS[i];
    var m = p.re.exec(changed);
    if (m) {
      if (findings) findings.push(m[0]);
      if (mode === "write") changed = changed.replace(p.re, p.repl);
      p.re.lastIndex = 0;
    }
  }
  return changed;
}

var args = process.argv.slice(2);
if (args.length < 2) {
  console.error("Usage: doc-scrub.js <dir> --check|--write");
  process.exit(2);
}
var targetDir = args[0];
var mode = args[1] === "--write" ? "write" : "check";

if (!fs.existsSync(targetDir)) {
  console.error("Directory not found: " + targetDir);
  process.exit(2);
}

var files = collectFiles(targetDir);
var totalFindings = 0;
var filesWithFindings = 0;
var allFindings = [];

for (var i = 0; i < files.length; i++) {
  var fp = files[i];
  var content = fs.readFileSync(fp, "utf8");
  var lines = content.split("\n");
  var fileFindings = [];
  for (var j = 0; j < lines.length; j++) {
    var result = scrub(lines[j], mode, fileFindings);
    lines[j] = result;
  }
  if (fileFindings.length > 0) {
    filesWithFindings++;
    totalFindings += fileFindings.length;
    allFindings = allFindings.concat(fileFindings.map(function(f) { return fp + ":" + f; }));
  }
  if (mode === "write") {
    fs.writeFileSync(fp, lines.join("\n"), "utf8");
  }
}

if (mode === "check") {
  console.log("Files scanned: " + files.length);
  console.log("Files with findings: " + filesWithFindings);
  console.log("Total findings: " + totalFindings);
  if (allFindings.length > 0) {
    for (var i = 0; i < Math.min(allFindings.length, 20); i++) {
      console.log("  " + allFindings[i]);
    }
    if (allFindings.length > 20) console.log("  ... and " + (allFindings.length - 20) + " more");
  }
  process.exit(totalFindings > 0 ? 1 : 0);
} else {
  console.log("Scrubbed " + filesWithFindings + " files (" + totalFindings + " findings).");
  process.exit(0);
}
