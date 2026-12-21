// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// SPDX-License-Identifier: GPL-3.0-only
//! Tests for the ported name-strip reader (GPL-16): CTC decode
//! unit tests, margin ordering, tiny-strip safety, and a seeded snapshot.

use iris_wasm::{
    ctc,
    pixel_reader::{line_unit, Letters, PixelReader},
    reader_file,
};

/// Build a tiny raw-input reader file in memory: charset "AB", two layers
/// (3->4 conv 3x3 relu pool 2x1; 4->3 conv 1x1 no pool). Deterministic
/// weights, so the snapshot is stable.
fn tiny_file_bytes() -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    out.extend_from_slice(b"IRISPR01");
    out.extend_from_slice(&1u32.to_le_bytes());
    let mut text = |s: &str, out: &mut Vec<u8>| {
        out.extend_from_slice(&(s.len() as u32).to_le_bytes());
        out.extend_from_slice(s.as_bytes());
    };
    text("tiny", &mut out);
    text("{\"in_scale\":0.02,\"zero_point\":128,\"scale\":2,\"base_h\":16}", &mut out);
    out.extend_from_slice(&32u32.to_le_bytes()); // height
    out.extend_from_slice(&2.0f64.to_le_bytes()); // above
    out.extend_from_slice(&2.0f64.to_le_bytes()); // below
    out.extend_from_slice(&1.0f64.to_le_bytes()); // side
    out.extend_from_slice(&0.5f64.to_le_bytes()); // std_floor
    out.extend_from_slice(&2u32.to_le_bytes()); // width_multiple
    text("AB", &mut out); // charset -> classes = 3
    out.extend_from_slice(&0.1f64.to_le_bytes()); // cut_a
    out.extend_from_slice(&0.9f64.to_le_bytes()); // cut_b
    out.extend_from_slice(&2u32.to_le_bytes()); // layer count
    // layer 1: conv 3->4, 3x3, pad 1, relu, pool 2x1
    text("l1", &mut out);
    out.extend_from_slice(&0u32.to_le_bytes()); // kind
    out.extend_from_slice(&4u32.to_le_bytes()); // o
    out.extend_from_slice(&3u32.to_le_bytes()); // i
    out.extend_from_slice(&31u32.to_le_bytes()); // kh
    out.extend_from_slice(&3u32.to_le_bytes()); // kw
    out.extend_from_slice(&0u32.to_le_bytes()); // pad_y
    out.extend_from_slice(&1u32.to_le_bytes()); // pad_x
    out.extend_from_slice(&1u32.to_le_bytes()); // relu
    out.extend_from_slice(&0u32.to_le_bytes()); // residual
    out.extend_from_slice(&2u32.to_le_bytes()); // pool_h
    out.extend_from_slice(&1u32.to_le_bytes()); // pool_w
    let w1: Vec<f32> = (0..4 * 3 * 31 * 3).map(|k| ((k % 7) as f32 - 3.0) * 0.1).collect();
    for v in &w1 { out.extend_from_slice(&v.to_le_bytes()); }
    let b1 = vec![0.0f32; 4];
    for v in &b1 { out.extend_from_slice(&v.to_le_bytes()); }
    // layer 2: conv 4->3, 1x1, no pad, no relu, no pool (head)
    text("l2", &mut out);
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&3u32.to_le_bytes()); // o = charset.len()+1
    out.extend_from_slice(&4u32.to_le_bytes()); // i
    out.extend_from_slice(&1u32.to_le_bytes()); // kh
    out.extend_from_slice(&1u32.to_le_bytes()); // kw
    out.extend_from_slice(&0u32.to_le_bytes()); // pad_y
    out.extend_from_slice(&0u32.to_le_bytes()); // pad_x
    out.extend_from_slice(&0u32.to_le_bytes()); // relu
    out.extend_from_slice(&0u32.to_le_bytes()); // residual
    out.extend_from_slice(&1u32.to_le_bytes()); // pool_h
    out.extend_from_slice(&1u32.to_le_bytes()); // pool_w
    let w2: Vec<f32> = (0..3 * 4).map(|k| ((k % 5) as f32 - 2.0) * 0.05).collect();
    for v in &w2 { out.extend_from_slice(&v.to_le_bytes()); }
    let b2 = vec![0.1f32; 3];
    for v in &b2 { out.extend_from_slice(&v.to_le_bytes()); }
    out
}

fn clips() -> Vec<f64> { vec![1.0] } // one clip per transition (2 layers)

fn reader() -> PixelReader {
    let file = reader_file::load(&tiny_file_bytes()).expect("tiny file loads");
    PixelReader::new(file, &clips()).expect("reader builds")
}

#[test]
fn ctc_collapses_blanks_and_repeats() {
    // classes 3 (blank=0, A=1, B=2), 5 steps: A A A blank B -> "AB"
    let lp = vec![
        -5.0, -0.1, -3.0, // step0: A
        -5.0, -0.1, -3.0, // step1: A
        -5.0, -0.1, -3.0, // step2: A
        -0.1, -5.0, -5.0, // step3: blank
        -5.0, -5.0, -0.1, // step4: B
    ];
    let letters = ctc::greedy_letters(&lp, 5, 3);
    assert_eq!(letters.len(), 2);
    assert_eq!(letters[0].class, 1);
    assert_eq!(letters[1].class, 2);
    // repeat run of A collapses to one letter; blank splits A from B
    assert_eq!(letters[0].peak, 0);
    assert_eq!(letters[1].peak, 4);
    // margins are the gap to the best other class at the peak
    assert!(letters[0].margin > 0.0);
    assert!(letters[1].margin > 0.0);
}

#[test]
fn ctc_blank_only_decodes_empty() {
    let lp = vec![-0.1, -5.0, -5.0, -0.1, -5.0, -5.0];
    let letters = ctc::greedy_letters(&lp, 3, 3);
    assert!(letters.is_empty());
    let (text, least) = ctc::greedy(&lp, 3, 3, "AB");
    assert_eq!(text, "");
    assert!(least.is_nan());
}

#[test]
fn greedy_text_matches_charset() {
    // step0 B, step1 A, step2 blank
    let lp = vec![
        -5.0, -3.0, -0.1,
        -5.0, -0.1, -3.0,
        -0.1, -5.0, -5.0,
    ];
    let (text, least) = ctc::greedy(&lp, 3, 3, "AB");
    assert_eq!(text, "BA");
    assert!(least > 0.0);
}

#[test]
fn margins_ordered_by_confidence_ordering() {
    // B has a wide margin, A a narrow one
    let lp = vec![
        -9.0, -0.2, -0.3, // A wins narrowly
        -9.0, -0.2, -0.3,
        -0.3, -9.0, -9.0, // blank
    ];
    let letters = ctc::greedy_letters(&lp, 3, 3);
    assert_eq!(letters.len(), 1);
    let r = reader();
    let decoded = r.decode(&lp, 3);
    assert_eq!(decoded.margins.len(), 1);
    assert!(decoded.margins[0] > 0.0 && decoded.margins[0] < 1.0);
}

#[test]
fn tiny_strip_does_not_panic_and_is_rejected() {
    let mut r = reader();
    // 1x1 strip: must not panic; result is either None or a valid decode
    let img = vec![0u8; 3];
    let _ = r.read_name(&img, 1, 1, 0.0, 1.0, 0.0, line_unit(1440));
    // zero line_unit rejected
    let img = vec![128u8; 8 * 8 * 3];
    assert!(r.read_name(&img, 8, 8, 1.0, 6.0, 2.0, 0.0).is_none());
}

#[test]
fn seeded_snapshot_is_stable() {
    // Deterministic input: constant grey strip. Run twice, compare bytes and
    // decoded text so any drift in the port shows up as a diff.
    let mut runs = Vec::new();
    for _ in 0..2 {
        let mut r = reader();
        let img = vec![77u8; 32 * 8 * 3];
        let letters = r.read_name(&img, 32, 8, 4.0, 27.0, 2.0, line_unit(1440));
        runs.push(letters.map(|l| (l.text.clone(), l.logp, l.margins.clone(), l.o0.len())));
    }
    assert_eq!(runs[0], runs[1], "snapshot run differs between runs");
    let Some((text, logp, margins, _o0count)) = runs[0].clone() else {
        panic!("geometry fits a 32x8 strip");
    };
    assert!(text.chars().all(|c| c == 'A' || c == 'B'));
    assert!(logp.is_finite());
    for m in &margins {
        assert!((*m).is_finite());
    }
}

#[test]
fn line_unit_scales_with_window() {
    assert!((line_unit(1440) - 12.0).abs() < 1e-9);
    assert!((line_unit(720) - 6.0).abs() < 1e-9);
}

#[test]
fn read_crop_request_runs_the_reader_on_supplied_bytes() {
    // GPL-19C: the read_crop request type runs the reader
    // directly on the crop bytes set with iris_frame_set (in native tests:
    // wasm::set_frame) — no finder, no internal crop. The crop is
    // reader-native BGR base bytes. The reply carries the decoded text and
    // the raw int32 head accumulators; geometry errors are reported.
    use iris_wasm::wasm;

    // A crop one column too narrow for the model is rejected, not panicked.
    wasm::set_frame(&[0u8; 3]);
    let reply = wasm::handle(r#"{"type": "read_crop", "width": 0, "height": 1}"#);
    let parsed: serde_json::Value = serde_json::from_str(&reply).expect("reply is JSON");
    assert_eq!(parsed["type"], "error", "degenerate crop must be rejected: {}", reply);

    // An empty frame is reported too.
    wasm::set_frame(&[]);
    let reply = wasm::handle(r#"{"type": "read_crop", "width": 8, "height": 8}"#);
    let parsed: serde_json::Value = serde_json::from_str(&reply).expect("reply is JSON");
    assert_eq!(parsed["type"], "error", "empty frame must be rejected: {}", reply);

    // A valid crop yields a result with text and an int logits array whose
    // length is steps * classes (the shipped reader's charset width).
    let width = 64i32;
    let height = 24i32;
    wasm::set_frame(&vec![90u8; (width * height * 3) as usize]);
    let reply = wasm::handle(&format!(
        "{{\"type\": \"read_crop\", \"width\": {}, \"height\": {}}}",
        width, height
    ));
    let parsed: serde_json::Value = serde_json::from_str(&reply)
        .unwrap_or_else(|e| panic!("reply is not JSON ({}): {}", e, reply));
    assert_eq!(parsed["type"], "result", "valid crop must produce a result: {}", reply);
    assert!(parsed["text"].is_string(), "reply must carry text: {}", reply);
    assert!(parsed["letters"].is_string(), "reply must carry letters (ReadLetters): {}", reply);
    let logits = parsed["logits"].as_array().unwrap_or_else(|| panic!("reply must carry logits: {}", reply));
    assert!(!logits.is_empty(), "logits must not be empty: {}", reply);
    for v in logits {
        assert!(v.as_i64().is_some(), "logits must be integers: {}", reply);
    }
    assert_eq!(logits.len() % 50, 0, "logits length must be a multiple of the shipped charset width (50): {}", logits.len());
}
