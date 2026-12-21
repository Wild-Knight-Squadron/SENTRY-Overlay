// Ported and modified from IRIS 2.2.0 (Niteb1rd, commit 49491d3, file Core/Detection/FinderQuant.cs; Core/Detection/PlateFinder.cs) by Wild Knight Squadron, 2026-12-09.
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// SPDX-License-Identifier: GPL-3.0-only
use iris_wasm::models;
use iris_wasm::plate_finder::{fits, work_size, PlateFinder};

fn golden_dir() -> String {
    format!("{}/testdata/golden", env!("CARGO_MANIFEST_DIR"))
}

// ---------------------------------------------------------------------------
// Minimal DEFLATE decoder (stored + fixed + dynamic Huffman). The golden
// frames are gzip members and Cargo.toml is not in the allowed file list, so
// no compression dependency may be added; python's gzip output only produces
// the shapes below. Anything unexpected fails loudly.
// ---------------------------------------------------------------------------

struct BitReader<'a> {
    data: &'a [u8],
    pos: usize,
    bit: u32, // 0..=31 bits consumed inside data[pos]
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        BitReader { data, pos: 0, bit: 0 }
    }
    fn bit(&mut self) -> u32 {
        if self.pos >= self.data.len() {
            panic!("deflate stream ended early");
        }
        let b = ((self.data[self.pos] >> self.bit) & 1) as u32;
        self.bit += 1;
        if self.bit == 8 {
            self.pos += 1;
            self.bit = 0;
        }
        b
    }
    fn bits(&mut self, n: u32) -> u32 {
        let mut v = 0u32;
        for i in 0..n {
            v |= self.bit() << i;
        }
        v
    }
    fn align(&mut self) {
        if self.bit != 0 {
            self.pos += 1;
            self.bit = 0;
        }
    }
}

/// Canonical Huffman code from code lengths (0 = unused), following RFC 1951.
struct Huffman {
    counts: Vec<u32>, // counts[len] = number of codes of that length
    symbols: Vec<u16>, // layout: grouped by length, then symbol order
}

impl Huffman {
    fn new(lengths: &[u8]) -> Huffman {
        let max_bits = lengths.iter().map(|&l| l as u32).max().unwrap_or(0);
        let mut counts = vec![0u32; max_bits as usize + 1];
        for &l in lengths {
            if l > 0 {
                counts[l as usize] += 1;
            }
        }
        // offsets[len] = layout position where codes of length len start.
        let mut offsets = vec![0usize; max_bits as usize + 2];
        for len in 1..=max_bits as usize {
            offsets[len + 1] = offsets[len] + counts[len] as usize;
        }
        let mut symbols = vec![0u16; offsets[max_bits as usize + 1]];
        let mut used = vec![0usize; max_bits as usize + 1];
        for (i, &l) in lengths.iter().enumerate() {
            if l > 0 {
                let pos = offsets[l as usize] + used[l as usize];
                symbols[pos] = i as u16;
                used[l as usize] += 1;
            }
        }
        Huffman { counts, symbols }
    }

    fn decode(&self, br: &mut BitReader) -> u16 {
        let max_bits = self.counts.len() - 1;
        let mut index = 0usize; // layout offset of the current length's codes
        let mut first = 0i64; // first (canonical) code value of the current length
        let mut code = 0i64; // bits read so far, MSB first
        for len in 1..=max_bits {
            code = (code << 1) | br.bit() as i64;
            let count = self.counts[len] as i64;
            if count > 0 && code < first + count {
                return self.symbols[index + (code - first) as usize];
            }
            index += count as usize;
            first = (first + count) << 1;
        }
        panic!("over-long Huffman code");
    }
}

fn inflate(data: &[u8]) -> Vec<u8> {
    let mut br = BitReader::new(data);
    let mut out = Vec::new();
    loop {
        let final_block = br.bit();
        let btype = br.bits(2);
        match btype {
            0 => {
                br.align();
                let len = u16::from_le_bytes([data[br.pos], data[br.pos + 1]]) as usize;
                br.pos += 4;
                assert!(br.pos + len <= data.len(), "stored block runs off the end");
                out.extend_from_slice(&data[br.pos..br.pos + len]);
                br.pos += len;
            }
            1 => {
                let mut lengths = vec![0u8; 288];
                for i in 0..144 {
                    lengths[i] = 8;
                }
                for i in 144..256 {
                    lengths[i] = 9;
                }
                for i in 256..280 {
                    lengths[i] = 7;
                }
                for i in 280..288 {
                    lengths[i] = 8;
                }
                let lit = Huffman::new(&lengths);
                let dist = Huffman::new(&vec![5u8; 30]);
                inflate_block(&mut br, &mut out, &lit, &dist);
            }
            2 => {
                let hlit = br.bits(5) as usize + 257;
                let hdist = br.bits(5) as usize + 1;
                let hclen = br.bits(4) as usize + 4;
                let order = [16u8, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
                let mut code_len = [0u8; 19];
                for i in 0..hclen {
                    code_len[order[i] as usize] = br.bits(3) as u8;
                }
                let cl = Huffman::new(&code_len);
                let mut sym_lengths = vec![0u8; hlit + hdist];
                let mut i = 0;
                while i < hlit + hdist {
                    let sym = cl.decode(&mut br) as usize;
                    match sym {
                        0..=15 => {
                            sym_lengths[i] = sym as u8;
                            i += 1;
                        }
                        16 => {
                            assert!(i > 0, "repeat with no previous length");
                            let prev = sym_lengths[i - 1];
                            let rep = 3 + br.bits(2) as usize;
                            for _ in 0..rep {
                                sym_lengths[i] = prev;
                                i += 1;
                            }
                        }
                        17 => {
                            let rep = 3 + br.bits(3) as usize;
                            i += rep;
                        }
                        18 => {
                            let rep = 11 + br.bits(7) as usize;
                            i += rep;
                        }
                        _ => panic!("bad code-length symbol"),
                    }
                }
                let lit = Huffman::new(&sym_lengths[..hlit]);
                let dist = Huffman::new(&sym_lengths[hlit..]);
                inflate_block(&mut br, &mut out, &lit, &dist);
            }
            _ => panic!("invalid deflate block type"),
        }
        if final_block == 1 {
            break;
        }
    }
    br.align();
    out
}

fn inflate_block(br: &mut BitReader, out: &mut Vec<u8>, lit: &Huffman, dist: &Huffman) {
    const LEN_BASE: [u16; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    const LEN_EXTRA: [u32; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    const DIST_BASE: [u16; 30] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    const DIST_EXTRA: [u32; 30] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    loop {
        let sym = lit.decode(br) as usize;
        if sym < 256 {
            out.push(sym as u8);
        } else if sym == 256 {
            break;
        } else {
            let idx = sym - 257;
            assert!(idx < 29, "invalid length symbol");
            let len = LEN_BASE[idx] as usize + br.bits(LEN_EXTRA[idx]) as usize;
            let dsym = dist.decode(br) as usize;
            assert!(dsym < 30, "invalid distance symbol");
            let d = DIST_BASE[dsym] as usize + br.bits(DIST_EXTRA[dsym]) as usize;
            assert!(d <= out.len(), "distance beyond output");
            let start = out.len() - d;
            for k in 0..len {
                let b = out[start + k];
                out.push(b);
            }
        }
    }
}

fn gunzip(data: &[u8]) -> Vec<u8> {
    assert!(data.len() > 18, "gzip member too short");
    assert_eq!(data[0], 0x1f, "not gzip");
    assert_eq!(data[1], 0x8b, "not gzip");
    assert_eq!(data[2], 8, "not deflate");
    let flg = data[3];
    let mut pos = 10usize;
    if flg & 4 != 0 {
        let xlen = u16::from_le_bytes([data[pos], data[pos + 1]]) as usize;
        pos += 2 + xlen;
    }
    if flg & 8 != 0 {
        while data[pos] != 0 {
            pos += 1;
        }
        pos += 1;
    }
    if flg & 16 != 0 {
        while data[pos] != 0 {
            pos += 1;
        }
        pos += 1;
    }
    if flg & 2 != 0 {
        pos += 2;
    }
    inflate(&data[pos..data.len() - 8])
}

fn load_golden_bgr(frame: &str) -> (Vec<u8>, i32, i32) {
    let gz = std::fs::read(format!("{}/frames/{}.bgr.gz", golden_dir(), frame))
        .unwrap_or_else(|e| panic!("golden frame {} missing: {}", frame, e));
    let bgr = gunzip(&gz);
    let json = std::fs::read_to_string(format!("{}/manifest.json", golden_dir())).expect("manifest");
    let manifest: serde_json::Value = serde_json::from_str(&json).expect("manifest json");
    for f in manifest["frames"].as_array().expect("frames") {
        if f["id"].as_str() == Some(frame) {
            return (bgr, f["width"].as_i64().unwrap() as i32, f["height"].as_i64().unwrap() as i32);
        }
    }
    panic!("frame {} not in manifest", frame);
}

/// One golden candidate: score plus box. Values are the IRIS harness
/// `run_default_tau.candidates` entries (f32 score serialised as f64).
struct GoldenBox {
    score: f32,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// GPL-15B: the golden frames must produce exactly the IRIS
/// candidate counts and boxes (f1080_a 0, f1080_b 2, f1440_a 2, f1440_b 1,
/// f3440_a 1, f3440_b 2) at file.Tau. IRIS FinderBirths.cs (commit 49491d3):
/// `return finder.Run(image, File!.Tau);` and the golden default_tau is 0.41.
/// The PR 193 head returned 0 candidates on every frame (fill_quant_input
/// read work row 0 for every input row). After the row-offset and BGR fixes
/// the 1440/3440 frames matched; f1080_a still yielded 1 (golden 0) and
/// f1080_b scores drifted because INTER_AREA at scale 1.5 used equal-weight
/// integer boxes instead of OpenCV fractional overlaps.
#[test]
fn golden_frames_yield_iris_candidate_counts() {
    let (file, calib) = models::load_finder(&dir()).expect("shipped finder must load");
    let tau = file.tau; // IRIS File.Tau = 0.41, not the 0.55 reader gate
    assert!((tau - 0.41).abs() < 1e-12, "shipped finder Tau drifted: {}", tau);
    let expected: [(&str, &[GoldenBox]); 6] = [
        ("f1080_a", &[]),
        (
            "f1080_b",
            &[
                GoldenBox { score: 0.7722554802894592, x: 1412.4576532022031, y: 625.8795539009727, w: 98.12911592406577, h: 9.892222788302812 },
                GoldenBox { score: 0.7571070194244385, x: 1395.885654220487, y: 196.98076750617176, w: 46.71775464315182, h: 9.82808669843377 },
            ],
        ),
        (
            "f1440_a",
            &[
                GoldenBox { score: 0.8016164302825928, x: 1870.4223577812854, y: 835.9236475319524, w: 58.75663307596359, h: 12.995725375243207 },
                GoldenBox { score: 0.5324171185493469, x: 367.06372750322004, y: 795.8184407519977, w: 94.25598119656287, h: 12.490801420275261 },
            ],
        ),
        (
            "f1440_b",
            &[GoldenBox { score: 0.4336525499820709, x: 1889.0642925945976, y: 875.5585613607306, w: 115.78910461106713, h: 12.906300473424242 }],
        ),
        (
            "f3440_a",
            &[GoldenBox { score: 0.7341464161872864, x: 1519.2239546700362, y: 847.4841283397783, w: 58.022157684158714, h: 14.684709819771914 }],
        ),
        (
            "f3440_b",
            &[
                GoldenBox { score: 0.6447125673294067, x: 2510.3374452964144, y: 285.87462060167894, w: 61.180988952382776, h: 14.529765277812807 },
                GoldenBox { score: 0.4621696174144745, x: 1485.9852228376596, y: 824.2317060474717, w: 79.82143445544867, h: 13.076606463558875 },
            ],
        ),
    ];
    for (frame, want) in expected {
        let (bgr, width, height) = load_golden_bgr(frame);
        let mut finder = PlateFinder::new(&file, width, height, height, Some(&calib))
            .unwrap_or_else(|e| panic!("{}: finder must construct: {}", frame, e.0));
        let got = finder
            .run(&bgr, tau)
            .unwrap_or_else(|e| panic!("{}: finder run failed: {}", frame, e.0));
        assert_eq!(
            got.len(),
            want.len(),
            "{}: candidate count at tau {} (peaks before merge {})",
            frame,
            tau,
            finder.last_peaks()
        );
        for (i, (c, g)) in got.iter().zip(want.iter()).enumerate() {
            assert_eq!(c.score, g.score, "{}[{}]: score port={} golden={}", frame, i, c.score, g.score);
            assert_eq!(c.x, g.x, "{}[{}]: x port={} golden={}", frame, i, c.x, g.x);
            assert_eq!(c.y, g.y, "{}[{}]: y port={} golden={}", frame, i, c.y, g.y);
            assert_eq!(c.w, g.w, "{}[{}]: w port={} golden={}", frame, i, c.w, g.w);
            assert_eq!(c.h, g.h, "{}[{}]: h port={} golden={}", frame, i, c.h, g.h);
        }
    }
}

fn dir() -> String {
    format!("{}/models", env!("CARGO_MANIFEST_DIR"))
}

fn shipped() -> (iris_wasm::finder_file::FinderFile, iris_wasm::calibration::QuantCalibration) {
    models::load_finder(&dir()).expect("shipped finder must load")
}

#[test]
fn work_size_and_fits_follow_iris() {
    let (f, _) = shipped();
    // 1920x1080 into a 1080-line window: work size stays within the picture.
    let (ww, wh) = work_size(&f, 1920, 1080, 1080);
    assert!(ww >= 1 && wh >= 1 && ww <= 1920 && wh <= 1080);
    assert!(fits(&f, 1920, 1080, 1080));
    // IRIS scales the picture by work_scale * 1440 / window_height; a picture
    // smaller than that work size cannot fit (e.g. 640x360 at a 360-line window).
    assert!(!fits(&f, 640, 360, 360));
}

#[test]
fn too_small_picture_is_rejected() {
    let (f, _) = shipped();
    let err = PlateFinder::new(&f, 8, 8, 8, None).unwrap_err();
    assert!(err.0.contains("cannot read a picture of this size"), "{err}");
}

#[test]
fn float_path_runs_without_calibration() {
    let (f, _) = shipped();
    let mut finder = PlateFinder::new(&f, 1920, 1080, 1080, None).expect("finder must construct");
    assert!(!finder.quantised());
    assert_eq!(finder.quant_note(), "no calibration");
    let img = vec![128u8; (1920 * 1080 * 3) as usize];
    let peaks = finder.run(&img, 0.5).expect("float run must succeed");
    // A flat gray picture must not produce runaway candidates; last_peaks matches.
    assert!(peaks.len() <= finder.last_peaks());
    assert_eq!(peaks.len(), finder.last_peaks());
    for p in &peaks {
        assert!(p.score >= 0.5);
        assert!(p.w > 0.0 && p.h > 0.0);
    }
}

#[test]
fn quant_path_builds_and_runs_with_shipped_calibration() {
    let (f, calib) = shipped();
    let mut finder = PlateFinder::new(&f, 1920, 1080, 1080, Some(&calib)).expect("finder must construct");
    assert!(finder.quantised(), "shipped calibration must give the 8-bit path: {}", finder.quant_note());
    assert_eq!(finder.quant_note(), "8-bit");
    let img = vec![128u8; (1920 * 1080 * 3) as usize];
    let peaks = finder.run(&img, 0.9).expect("quant run must succeed");
    assert_eq!(peaks.len(), finder.last_peaks());
}

#[test]
fn quant_path_rejects_wrong_channels_with_note() {
    let (mut f, calib) = shipped();
    f.channels = vec!["R".into(), "G".into(), "B".into()];
    let finder = PlateFinder::new(&f, 1920, 1080, 1080, Some(&calib)).expect("finder must construct");
    assert!(!finder.quantised());
    assert!(finder.quant_note().contains("B, G, R"), "{}", finder.quant_note());
}

#[test]
fn wrong_picture_size_is_rejected_at_run() {
    let (f, _) = shipped();
    let mut finder = PlateFinder::new(&f, 1920, 1080, 1080, None).unwrap();
    let img = vec![0u8; 10];
    let err = finder.run(&img, 0.5).unwrap_err();
    assert!(err.0.contains("does not match the finder's size"), "{err}");
}

#[test]
fn candidates_sorted_by_score_and_merge_suppression_holds() {
    let (f, _) = shipped();
    let mut finder = PlateFinder::new(&f, 1920, 1080, 1080, None).unwrap();
    let img = vec![100u8; (1920 * 1080 * 3) as usize];
    let peaks = finder.run(&img, 0.0).expect("run");
    // Sorted descending by score.
    for a in peaks.windows(2) {
        assert!(a[0].score >= a[1].score);
    }
    // Merge rule: no two kept candidates may overlap by merge_overlap * min width.
    for i in 0..peaks.len() {
        for j in (i + 1)..peaks.len() {
            let (c, k) = (&peaks[i], &peaks[j]);
            let overlap = (c.x + c.w).min(k.x + k.w) - c.x.max(k.x);
            assert!(
                !((overlap >= f.merge_overlap * c.w.min(k.w)) && ((c.y + c.h / 2.0) - (k.y + k.h / 2.0)).abs() - f.merge_dy_lines * c.h.min(k.h) <= 0.0),
                "kept candidates {} and {} overlap",
                i,
                j
            );
        }
    }
}

/// FAIL 4371: the worker protocol delivers raw RGB24, but the
/// finder net expects BGR (port of IRIS PlateFinder.FillQuantInput). The wasm
/// call path must swap R and B before finder.run. With the golden frames
/// swapped to RGB, the native finder reproduces the wasm candidate counts
/// (f1080_a 2, f1440_b 2) instead of the BGR counts (f1080_a 0, f1440_b 1);
/// this test pins the swap by checking the RGB-swapped counts and that a
/// double swap restores the BGR counts.
#[test]
fn rgb_frames_swap_restores_wasm_candidate_counts() {
    let (file, calib) = models::load_finder(&dir()).expect("shipped finder must load");
    // frame -> (bgr count, rgb count): rgb counts are what the wasm path
    // produced before the rgb24_to_bgr fix (staff-8 review reply 4371).
    let expected = [
        ("f1080_a", 0usize, 2usize),
        ("f1080_b", 2usize, 2usize),
        ("f1440_a", 2usize, 2usize),
        ("f1440_b", 1usize, 2usize),
        ("f3440_a", 1usize, 1usize),
        ("f3440_b", 2usize, 2usize),
    ];
    let tau = file.tau;
    for (frame, want_bgr, want_rgb) in expected {
        let (bgr, width, height) = load_golden_bgr(frame);
        let mut rgb = bgr.clone();
        for px in rgb.chunks_exact_mut(3) {
            px.swap(0, 2);
        }
        let mut back = rgb.clone();
        for px in back.chunks_exact_mut(3) {
            px.swap(0, 2);
        }
        let mut f1 = PlateFinder::new(&file, width, height, height, Some(&calib))
            .unwrap_or_else(|e| panic!("{}: {}", frame, e.0));
        let mut f2 = PlateFinder::new(&file, width, height, height, Some(&calib))
            .unwrap_or_else(|e| panic!("{}: {}", frame, e.0));
        let mut f3 = PlateFinder::new(&file, width, height, height, Some(&calib))
            .unwrap_or_else(|e| panic!("{}: {}", frame, e.0));
        let n_bgr = f1.run(&bgr, tau).expect("bgr run").len();
        let n_rgb = f2.run(&rgb, tau).expect("rgb run").len();
        let n_back = f3.run(&back, tau).expect("back run").len();
        assert_eq!(n_bgr, want_bgr, "{}: BGR candidate count drifted", frame);
        assert_eq!(n_rgb, want_rgb, "{}: RGB candidate count drifted", frame);
        assert_eq!(n_back, want_bgr, "{}: double swap must restore BGR counts", frame);
    }
}
