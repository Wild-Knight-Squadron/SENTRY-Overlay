#!/usr/bin/env node
"use strict";

// test_doc_scrub.js - verify the doc-scrub.js patterns and modes.
//
// Creates temp files with known sensitive content, runs scrub in check and
// write modes, verifies findings match expectations, then cleans up.
//
// Run:  node scripts/test_doc_scrub.js
//

var fs = require("fs");
var path = require("path");
var { execSync } = require("child_process");
var os = require("os");

var TOOL = path.join(__dirname, "doc-scrub.js");
var TMPDIR = path.join(os.tmpdir(), "doc-scrub-test-" + Date.now());

var PASS = 0;
var FAIL = 0;

function test(name, fn) {
  try {
    fn();
    PASS++;
    console.log("  ✔ " + name);
  } catch (e) {
    FAIL++;
    console.log("  ✘ " + name + ": " + e.message);
  }
}

function ensureDir(d) { try { fs.mkdirSync(d, { recursive: true, mode: 0o755 }); } catch (e) { throw new Error("mkdir " + d + ": " + e.message); } }
function writeFile(p, c) { ensureDir(path.dirname(p)); fs.writeFileSync(p, c); }
function readFileSync(p) { return fs.readFileSync(p, "utf8"); }
function rmSync(p) { try { fs.unlinkSync(p); } catch (_) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) { } } }

// Setup
ensureDir(TMPDIR);

// Create test files
var testDir = path.join(TMPDIR, "test-content");
ensureDir(testDir);

// File with known sensitive content
var testCases = {
  "README.md": [
    "https://sentry.wildknightsquadron.com/overlay.html",
    "Listens on 127.0.0.1:9090",
    "Contact: admin@navcom.ai",
    "See HESK #955 for details",
    "See also #871 and #969",
    "Install to /etc/sentry/ and /usr/local/bin/",
    "Built by Wild-Knight-Squadron",
    "The operator needs to configure sentry-api endpoint",
    "Splunk query at splunk.internal.example.com",
  ].join("\n"),
  "config.yaml": [
    "host: 192.168.1.100",
    "backup_path: /var/lib/sentry",
    "# Ticket #774 references",
  ].join("\n"),
  "scripts/deploy.sh": [
    "#!/bin/bash",
    "curl sentry.wildknightsquadron.com/api",
  ].join("\n"),
  "skip-me.py": [
    "def main():",
    "  pass",
  ].join("\n"),
};

for (var name in testCases) {
  writeFile(path.join(testDir, name), testCases[name]);
}

// Also create a subdirectory file
var subDir = path.join(testDir, "docs");
ensureDir(subDir);
writeFile(path.join(subDir, "guide.md"), "Visit navcom.ai and check #959.\n");

// Also create a file outside expected extensions (should be skipped)
writeFile(path.join(testDir, "image.png"), "binary content");
writeFile(path.join(testDir, "node_modules/hidden.md"), "sentry.wildknightsquadron.com\n127.0.0.1\n#955\n");

console.log("=== CHECK mode: should find findings ===\n");

// Check mode: expect exit code 1 (findings found)
try {
  var checkOut = execSync("node " + TOOL + " " + testDir + " --check", {
    encoding: "utf8",
    timeout: 30000,
  });
  // Check that we see findings in output
  var hasFindings = checkOut.indexOf("[REDACTED") !== -1 || checkOut.indexOf("findings: 0") === -1;
  test("check mode: output shows findings", function () {
    if (checkOut.indexOf("Total findings: 0") !== -1) {
      throw new Error("Expected findings but got 0");
    }
  });
  test("check mode: counts files scanned", function () {
    if (checkOut.indexOf("Files scanned:") === -1) {
      throw new Error("Expected 'Files scanned' in output");
    }
  });
} catch (e) {
  // Exit code 1 is expected (findings found)
  if (e.message.indexOf("exit status 1") !== -1 || e.status === 1 || e.code === 1) {
    console.log("  ✔ check mode: correct exit 1 (findings found)");
    PASS++;
  } else {
    console.log("  ✘ check mode: unexpected error: " + e.message);
    FAIL++;
  }
}

console.log("\n=== WRITE mode: should redact ===\n");

// Write mode
try {
  execSync("node " + TOOL + " " + testDir + " --write", {
    encoding: "utf8",
    timeout: 30000,
  });
  test("write mode: exits 0", function () {});
} catch (e) {
  if (e.code === 0) {
    test("write mode: exits 0", function () {});
  } else {
    test("write mode: exits 0", function () { throw new Error(e.message); });
  }
}

// Verify redaction in README.md
var redacted = readFileSync(path.join(testDir, "README.md"));

test("README: IP redacted", function () {
  if (redacted.indexOf("127.0.0.1") !== -1) throw new Error("IP still present");
  if (redacted.indexOf("[REDACTED:IP]") === -1) throw new Error("[REDACTED:IP] placeholder missing");
});

test("README: hostname redacted", function () {
  if (redacted.indexOf("sentry.wildknightsquadron.com") !== -1) throw new Error("Hostname still present");
});

test("README: navcom.ai redacted", function () {
  if (redacted.indexOf("navcom.ai") !== -1) throw new Error("navcom.ai still present");
});

test("README: HESK ticket redacted", function () {
  if (redacted.indexOf("HESK #955") !== -1) throw new Error("HESK # still present");
});

test("README: generic ticket redacted", function () {
  if (redacted.indexOf("#871") !== -1 || redacted.indexOf("#969") !== -1) throw new Error("Ticket # still present");
});

test("README: paths redacted", function () {
  if (redacted.indexOf("/etc/sentry/") !== -1 || redacted.indexOf("/usr/local/bin/") !== -1) throw new Error("Path still present");
});

test("README: org redacted", function () {
  if (redacted.indexOf("Wild-Knight-Squadron") !== -1) throw new Error("Org name still present");
});

test("README: project name redacted", function () {
  if (/navcom/i.test(redacted)) throw new Error("navcom reference still present");
});

test("README: operator redacted", function () {
  if (/operator/gi.test(redacted)) throw new Error("operator still present");
});

test("README: splunk redacted", function () {
  if (redacted.indexOf("splunk.internal") !== -1) throw new Error("splunk reference still present");
});

// Check deploy.sh
var deploySh = readFileSync(path.join(testDir, "scripts/deploy.sh"));
test("deploy.sh: sentry-api redacted", function () {
  if (/sentry\.wildknightsquadron\.com/.test(deploySh)) throw new Error("Host still present");
});
test("deploy.sh: shebang preserved", function () {
  if (!deploySh.startsWith("#!/bin/bash")) throw new Error("Shebang lost");
});

// Check subdirectory file
var guide = readFileSync(path.join(subDir, "guide.md"));
test("docs/guide.md: navcom redacted", function () {
  if (/navcom/i.test(guide)) throw new Error("navcom still present");
});

// Check node_modules was skipped
var skipMe = readFileSync(path.join(testDir, "node_modules/hidden.md"));
test("node_modules skipped", function () {
  if (skipMe.indexOf("sentry.wildknightsquadron.com") === -1) throw new Error("File was scrubbed (should be skipped)");
});

// Check Python file was skipped (wrong extension)
var skipPy = readFileSync(path.join(testDir, "skip-me.py"));
test("skip-me.py: content preserved", function () {
  if (!skipPy.includes("def main():")) throw new Error("Python file was scrubbed");
});

// Check PNG file was skipped
test("image.png skipped (no extension match)", function () {
  if (testCases["image.png"] !== undefined) {
    // We don't track binary content, so just check it exists
    if (!fs.existsSync(path.join(testDir, "image.png"))) {
      throw new Error("PNG file was deleted");
    }
  }
});

// Check mode: after write, should be clean
ensureDir(TMPDIR);
var checkOut2 = execSync("node " + TOOL + " " + testDir + " --check", {
  encoding: "utf8",
  timeout: 30000,
});
test("re-check after write: 0 findings", function () {
  if (checkOut2.indexOf("Total findings: 0") === -1) {
    throw new Error("Still found findings after scrub: " + checkOut2);
  }
});

// Cleanup
rmSync(TMPDIR);

console.log("\n" + PASS + "/" + (PASS + FAIL) + " tests passed");
if (FAIL > 0) process.exit(1);
