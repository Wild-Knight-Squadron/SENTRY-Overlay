// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// SPDX-License-Identifier: GPL-3.0-only
// Ported and modified from IRIS 2.2.0 (Niteb1rd, commit 49491d3, file Core/Detection/PixelReader.cs) by Wild Knight Squadron, 2026-12-07
//! Integration tests for the ported IRIS image operations (GPL-14).
use iris_wasm::imgops::*;

#[test]
fn gray_conversion_constant_regions() {
    let mut src = vec![0u8; 4 * 3];
    src[3..6].copy_from_slice(&[255, 255, 255]);
    let mut dst = vec![0u8; 4];
    bgr2gray(&src, &mut dst, 2, 2);
    assert_eq!(dst[0], 0);
    assert_eq!(dst[1], 255);
}

#[test]
fn bgra2bgr_drops_alpha_exactly() {
    let src: Vec<u8> = (0..8u8).collect();
    let mut dst = vec![0u8; 6];
    bgra2bgr(&src, &mut dst, 2, 1);
    assert_eq!(dst, [0, 1, 2, 4, 5, 6]);
}

#[test]
fn replicate_border_matches_opencv_semantics() {
    // 2x1 gray [10, 20], pad right 1 -> [10, 20, 20].
    let src = [10u8, 20];
    let mut dst = [0u8; 3];
    replicate_border(&src, &mut dst, 2, 1, 1, 0, 0, 0, 1);
    assert_eq!(dst, [10, 20, 20]);
    // Pad top 1 on 1x2 [5, 6] -> [5, 5, 6].
    let src2 = [5u8, 6];
    let mut dst2 = [0u8; 3];
    replicate_border(&src2, &mut dst2, 1, 2, 1, 1, 0, 0, 0);
    assert_eq!(dst2, [5, 5, 6]);
}

#[test]
fn area_integer_ratio_2x2_to_1x1_exact() {
    let src = [10u8, 20, 30, 40];
    let mut dst = [0u8; 1];
    resize_area(&src, &mut dst, 2, 2, 1, 1, 1);
    assert_eq!(dst[0], 25); // (10+20+30+40)/4 exact
}

#[test]
fn area_4x4_to_2x2_bgr_channels() {
    // Quadrant-constant 4x4 BGR -> 2x2: each output = its quadrant value.
    let mut src = vec![0u8; 4 * 4 * 3];
    for y in 0..4 {
        for x in 0..4 {
            let v = if y < 2 { if x < 2 { 100 } else { 150 } } else { if x < 2 { 200 } else { 250 } };
            let i = (y * 4 + x) * 3;
            src[i] = v;
            src[i + 1] = v;
            src[i + 2] = v;
        }
    }
    let mut dst = vec![0u8; 2 * 2 * 3];
    resize_area(&src, &mut dst, 4, 4, 2, 2, 3);
    assert_eq!(dst[0..3], [100, 100, 100]);
    assert_eq!(dst[3..6], [150, 150, 150]);
    assert_eq!(dst[6..9], [200, 200, 200]);
    assert_eq!(dst[9..12], [250, 250, 250]);
}

#[test]
fn linear_upscale_edges_exact() {
    let src = [0u8, 255];
    let mut dst = vec![0u8; 5];
    resize_linear(&src, &mut dst, 1, 2, 1, 5, 1);
    assert_eq!(dst[0], 0);
    assert_eq!(dst[4], 255);
    // Monotonic between.
    for w in dst.windows(2) {
        assert!(w[0] <= w[1], "not monotonic: {:?}", dst);
    }
}

#[test]
fn one_pixel_inputs_do_not_panic() {
    let mut a = [0u8; 1];
    resize_area(&[123u8], &mut a, 1, 1, 1, 1, 1);
    assert_eq!(a[0], 123);
    let mut b = [0u8; 1];
    resize_linear(&[77u8], &mut b, 1, 1, 1, 1, 1);
    assert_eq!(b[0], 77);
    let mut c = [0u8; 4];
    replicate_border(&[9u8], &mut c, 1, 1, 1, 1, 0, 1, 0);
    assert!(c.iter().all(|&v| v == 9));
}

#[test]
fn background_level_uses_b_and_g_max() {
    // PlateBackground takes max(B, G) ignoring R: R=255 must not matter.
    let src = [10u8, 10, 255, 10, 10, 255, 10, 10, 255, 10, 10, 255];
    assert_eq!(background_level(&src, 2, 2), 10);
}
