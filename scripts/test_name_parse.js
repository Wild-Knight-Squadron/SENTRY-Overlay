// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const NameParse = require("../src/renderer/name-parse");

assert.strictEqual(NameParse.looksLikeHandle("Stanton"), false);
assert.strictEqual(NameParse.looksLikeHandle("Gateway"), false);
assert.strictEqual(NameParse.looksLikeHandle("Elevator"), false);
assert.strictEqual(NameParse.looksLikeHandle("Hangar"), false);
assert.strictEqual(NameParse.looksLikeHandle("UEE"), false);
assert.strictEqual(NameParse.looksLikeHandle("SynthLitho-7"), true);
assert.strictEqual(NameParse.looksLikeHandle("SYNTHTAYVOR"), true);
assert.strictEqual(NameParse.looksLikeHandle("SynthPunkxix"), true);
assert.strictEqual(NameParse.isSerial("AR-2029-BG"), true);
assert.strictEqual(NameParse.isSerial("XH-0058-BH"), true);

{
  const hits = NameParse.extractFromText("Stanton Gateway");
  assert.deepStrictEqual(hits.map((h) => h.handle), []);
}

{
  const hits = NameParse.extractFromText("[GLOBAL] SynthLoki: hello there");
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].handle, "SynthLoki");
  assert.strictEqual(hits[0].channel, "GLOBAL");
  assert.strictEqual(hits[0].source, "chat-global");
}

{
  const hits = NameParse.extractFromText("[GLOBAL] SYNTHNYTE: ping", { includeGlobalTags: false });
  assert.strictEqual(hits[0].tag, false);
  assert.strictEqual(hits[0].contact, true);
}

{
  const ocr = {
    data: {
      lines: [
        { text: "[GLOBAL] SynthEurig: o7", bbox: { x0: 10, y0: 40, x1: 220, y1: 70 } },
        { text: "SYNTHTAYVOR", bbox: { x0: 400, y0: 300, x1: 480, y1: 330 } },
        { text: "AR-2029-BG", bbox: { x0: 390, y0: 340, x1: 500, y1: 360 } },
      ],
      words: [],
    },
  };
  const tags = NameParse.extractFromOcr(ocr, { w: 1000, h: 700 }, {
    includeGlobalTags: false,
    includeGlobalContacts: false,
  });
  const byHandle = Object.fromEntries(tags.map((t) => [t.handle.toLowerCase(), t]));
  // 0.1.118: toggles off still emit the name for a SENTRY lookup, never a tag or contact.
  assert.strictEqual(byHandle.syntheurig.tag, false);
  assert.strictEqual(byHandle.syntheurig.contact, false);
  assert.strictEqual(byHandle.synthtayvor.source, "target");
  assert.strictEqual(byHandle["ar-2029-bg"].serial, true);
}

{
  const ocr = {
    data: {
      lines: [
        { text: "[GLOBAL] SynthEurig: o7", bbox: { x0: 10, y0: 40, x1: 220, y1: 70 } },
        { text: "SYNTHTAYVOR", bbox: { x0: 820, y0: 120, x1: 900, y1: 150 } },
      ],
      words: [],
    },
  };
  const tags = NameParse.extractFromOcr(ocr, { w: 1000, h: 700 }, {
    includeGlobalTags: false,
    includeGlobalContacts: false,
    reticle: { x: 0.80, y: 0.14, w: 0.08, h: 0.08, hostile: true },
  });
  const byHandle = Object.fromEntries(tags.map((t) => [t.handle.toLowerCase(), t]));
  assert.strictEqual(byHandle.synthtayvor.source, "target");
  assert.strictEqual(byHandle.synthtayvor.targeted, true);
  assert.strictEqual(byHandle.synthtayvor.hostile, true);
  assert.strictEqual(byHandle.syntheurig.tag, false); // 0.1.118: lookup only
  assert.strictEqual(byHandle.syntheurig.contact, false);
}

assert.strictEqual(NameParse.looksLikeHandle("Opts"), false);
assert.strictEqual(NameParse.looksLikeHandle("Patch"), false);
assert.strictEqual(NameParse.looksLikeHandle("play"), false);
assert.strictEqual(NameParse.looksLikeHandle("anyone"), false);
assert.strictEqual(NameParse.correctToken("synthocr-garbled"), "SynthOcr-Canonical");
assert.strictEqual(NameParse.looksLikeHandle("synthocr-garbled"), true);
assert.strictEqual(NameParse.looksLikeHandle("SynthOcr-Canonical"), true);
assert.strictEqual(NameParse.isSentence("is there any way to not get afk kicked"), true);
assert.strictEqual(NameParse.isSentence("SYNTHTAYVOR"), false);

{
  const hits = NameParse.extractFromText("is there any way to not get afk kicked");
  assert.deepStrictEqual(hits.map((h) => h.handle), []);
}

{
  const hits = NameParse.extractFromText("[GLOBAL] SynthLoki: hello there", {
    includeGlobalTags: false,
    includeGlobalContacts: false,
  });
  // 0.1.118: still emitted for a SENTRY lookup, but never a tag or contact.
  assert.deepStrictEqual(hits.map((h) => [h.handle, h.tag, h.contact]), [["SynthLoki", false, false]]);
}

{
  const ocr = {
    data: {
      lines: [
        { text: "play check out anyone awesome", bbox: { x0: 20, y0: 80, x1: 280, y1: 110 } },
        { text: "SYNTHCONQUERER", bbox: { x0: 500, y0: 400, x1: 720, y1: 430 } },
      ],
      words: [],
    },
  };
  const tags = NameParse.extractFromOcr(ocr, { w: 1000, h: 700 }, {
    includeGlobalTags: false,
    includeGlobalContacts: false,
  });
  assert.deepStrictEqual(tags.map((t) => t.handle), ["SYNTHCONQUERER"]);
}

{
  const ocr = {
    data: {
      lines: [
        { text: "NEEDS SHIPMENT Get tow S12", bbox: { x0: 40, y0: 40, x1: 400, y1: 80 } },
        { text: "Boxes Cool cover", bbox: { x0: 600, y0: 80, x1: 900, y1: 110 } },
      ],
      words: [
        { text: "tow", bbox: { x0: 500, y0: 200, x1: 540, y1: 220 } },
        { text: "mat", bbox: { x0: 550, y0: 200, x1: 590, y1: 220 } },
      ],
    },
  };
  const tags = NameParse.extractFromOcr(ocr, { w: 1000, h: 700 }, {
    includeGlobalTags: false,
    includeGlobalContacts: false,
  });
  assert.deepStrictEqual(tags.map((t) => t.handle), [], "HUD/chat fragments and word-fallback must not become handles");
}

{
  const ocr = {
    data: {
      lines: [
        { text: "SYNTHTAYVOR", bbox: { x0: 400, y0: 300, x1: 480, y1: 330 } },
        { text: "Get", bbox: { x0: 410, y0: 340, x1: 450, y1: 360 } },
      ],
    },
  };
  const tags = NameParse.extractFromOcr(ocr, { w: 1000, h: 700 }, {
    includeGlobalTags: false,
    includeGlobalContacts: false,
  });
  assert.deepStrictEqual(tags.map((t) => t.handle), ["SYNTHTAYVOR"]);
}

assert.strictEqual(NameParse.looksLikeHandle("tow"), false);
assert.strictEqual(NameParse.looksLikeHandle("Get"), false);
assert.strictEqual(NameParse.looksLikeHandle("S12"), false);
assert.strictEqual(NameParse.looksLikeHandle("NEEDS"), false);
assert.strictEqual(NameParse.looksLikeHandle("SHIPMENT"), false);
assert.strictEqual(NameParse.looksLikeHandle("SynthLoki", { fromChat: true }), true);

assert.strictEqual(NameParse.looksLikeHandle("COVERING"), false);
assert.strictEqual(NameParse.looksLikeHandle("ORBITAL"), false);
assert.strictEqual(NameParse.looksLikeHandle("ammo"), false);
assert.strictEqual(NameParse.looksLikeHandle("mmmmy"), false);
assert.strictEqual(NameParse.looksLikeHandle("QBLOcc"), false);
assert.strictEqual(NameParse.looksLikeHandle("SYNTHPILOTA"), true);
assert.strictEqual(NameParse.looksLikeHandle("SYNTHTREM7"), true);
assert.strictEqual(NameParse.looksLikeHandle("SYNTHNOMAD"), true);

{
  const ocr = {
    data: {
      lines: [
        { text: "COVERING", bbox: { x0: 40, y0: 20, x1: 180, y1: 50 } },
        { text: "Tags", bbox: { x0: 480, y0: 10, x1: 540, y1: 40 } },
        { text: "ORBITAL", bbox: { x0: 200, y0: 400, x1: 320, y1: 430 } },
        { text: "SYNTHPILOTA", bbox: { x0: 820, y0: 620, x1: 900, y1: 650 } },
        { text: "SYNTHTREM7", bbox: { x0: 830, y0: 660, x1: 930, y1: 690 } },
      ],
    },
  };
  const tags = NameParse.extractFromOcr(ocr, { w: 1000, h: 700 }, {
    includeGlobalTags: false,
    includeGlobalContacts: false,
  });
  assert.deepStrictEqual(tags.map((t) => t.handle), ["SYNTHPILOTA", "SYNTHTREM7"]);
  assert.strictEqual(tags[0].source, "nameplate");
}

console.log("name-parse tests ok");
console.log("# done test_name_parse.js");
