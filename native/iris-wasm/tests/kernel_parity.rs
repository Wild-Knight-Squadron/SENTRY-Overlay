// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// SPDX-License-Identifier: GPL-3.0-only
//! Parity tests: the wasm simd128 convolution path must equal the scalar
//! reference bit-for-bit, including the extreme cases that exercise the
//! saturation bound proven in `src/kernel_simd.rs`:
//!   ActMax = 127, WeightMax = 127, FirstWeightMax = 64
//!   - 127 * (127 + 127) = 32258 < 32767 (int16::MAX)
//!   - 255 * (64 + 64)   = 32640 < 32767
//! so the AVX2 maddubs pair sums never saturate and the exact int32
//! dot_i16x8_s products match the scalar accumulation exactly.

#[path = "../src/quant8.rs"]
mod quant8;
#[path = "../src/kernel_scalar.rs"]
mod kernel_scalar;
#[path = "../src/kernel_simd.rs"]
mod kernel_simd;

use quant8::{quantise, Buf, Layer, ACT_MAX, FIRST_WEIGHT_MAX, WEIGHT_MAX};

struct Rng(u64);
impl Rng {
    fn next_u32(&mut self) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 16) as u32
    }
    fn byte(&mut self, max: u32) -> u8 {
        (self.next_u32() % (max + 1)) as u8
    }
    fn f32_signed(&mut self) -> f32 {
        (self.next_u32() as f32 / u32::MAX as f32) * 2.0 - 1.0
    }
}

fn make_input(rng: &mut Rng, w: i32, h: i32, c: i32, max_byte: u32, extreme: Option<u8>) -> Buf {
    let wb = w + 2;
    let hb = h + 2;
    let mut a = vec![0u8; (wb * hb * c) as usize];
    for y in 0..h {
        for x in 0..w {
            for i in 0..c {
                let v = match extreme {
                    Some(v) => v,
                    None => rng.byte(max_byte),
                };
                a[(((y + 1) * wb + (x + 1)) * c + i) as usize] = v;
            }
        }
    }
    Buf {
        h,
        w,
        c,
        py: 1,
        px: 1,
        hb,
        wb,
        zp: 0,
        scale: 0.02,
        a,
    }
}

fn make_layer(rng: &mut Rng, i: i32, o: i32, input: &Buf, weight_max: i32, input_max: i32, extreme_w: Option<f32>) -> Layer {
    let kh = 3;
    let kw = 3;
    let sy = 1;
    let sx = 1;
    let per = (i * kh * kw) as usize;
    let mut w = vec![0f32; o as usize * per];
    for v in w.iter_mut() {
        *v = match extreme_w {
            Some(v) => v,
            None => rng.f32_signed(),
        };
    }
    let b: Vec<f32> = (0..o).map(|_| rng.f32_signed() * 0.1).collect();
    let wo = input.w - kh + 1;
    let ho = input.h - kh + 1;
    let mut q = Layer {
        o,
        op: (o + 3) / 4 * 4,
        i,
        ip: (i + 3) / 4 * 4,
        kh,
        kw,
        sy,
        sx,
        py: input.py,
        px: input.px,
        dy: sy,
        dx: sx,
        ho,
        wo,
        wo_r: (wo + 3) / 4 * 4,
        relu: rng.next_u32() % 2 == 0,
        residual: rng.next_u32() % 2 == 0,
        wq: vec![],
        w8: vec![],
        m: vec![],
        cb: vec![],
        acc: vec![0i32; (wo * ((o + 3) / 4 * 4)) as usize],
    };
    quantise(&w, &b, &mut q, input, weight_max, input_max).expect("quantise must not saturate");
    q
}

fn run_row(q: &Layer, b: &Buf, y: i32, simd: bool) -> Vec<i32> {
    let mut q2 = q.clone();
    q2.acc = vec![0i32; q.acc.len()];
    if simd {
        kernel_simd::row_vector(&mut q2, b, y);
    } else {
        kernel_scalar::row_scalar(&mut q2, b, y);
    }
    q2.acc
}

fn run_epilogue(q: &Layer, inb: &Buf, extreme_out: Option<u8>) -> Vec<u8> {
    let mut outb = make_input(&mut Rng(12345), inb.w - q.kh + 1, inb.h - q.kh + 1, q.o, ACT_MAX as u32, extreme_out);
    outb.scale = 0.01;
    kernel_scalar::epilogue_scalar(q, inb, &mut outb, 0);
    outb.a
}

fn parity_case(name: &str, i: i32, o: i32, weight_max: i32, input_max: u32, extreme_in: Option<u8>, extreme_w: Option<f32>, seed: u64) {
    let mut rng = Rng(seed);
    let (w, h, c) = (7, 6, i);
    let input = make_input(&mut rng, w, h, c, input_max, extreme_in);
    let q = make_layer(&mut rng, i, o, &input, weight_max, input_max as i32, extreme_w);
    for y in 0..q.ho {
        let scalar = run_row(&q, &input, y, false);
        let simd = run_row(&q, &input, y, true);
        assert_eq!(scalar, simd, "{name}: simd/scalar accumulator mismatch at y={y}");
    }
    // epilogue consumes identical accumulators on both paths: run one row
    // through each path and require the same requantised output bytes.
    let mut out_a = make_input(&mut Rng(999), q.wo, q.ho, q.o, 0, None);
    let mut out_b = out_a.clone();
    out_a.scale = 0.01;
    out_b.scale = 0.01;
    let mut qa = q.clone();
    qa.acc = run_row(&q, &input, 0, false);
    let mut qb = q.clone();
    qb.acc = run_row(&q, &input, 0, true);
    kernel_scalar::epilogue_scalar(&qa, &input, &mut out_a, 0);
    kernel_scalar::epilogue_scalar(&qb, &input, &mut out_b, 0);
    assert_eq!(out_a.a, out_b.a, "{name}: epilogue bytes mismatch");
}

#[test]
fn random_layers_parity() {
    parity_case("rand i=4 o=4", 4, 4, WEIGHT_MAX, 127, None, None, 1);
    parity_case("rand i=8 o=5", 8, 5, WEIGHT_MAX, 127, None, None, 2);
    parity_case("rand i=12 o=7", 12, 7, WEIGHT_MAX, 127, None, None, 3);
    parity_case("rand first-layer i=4 o=4 w64", 4, 4, FIRST_WEIGHT_MAX, 255, None, None, 4);
    parity_case("rand first-layer i=8 o=6 w64", 8, 6, FIRST_WEIGHT_MAX, 255, None, None, 5);
}

#[test]
fn extreme_127_weights_parity() {
    // All activations 127, all weights +127: pair sum 127*254 = 32258 < 32767.
    parity_case("extreme +127", 8, 4, WEIGHT_MAX, 127, Some(127), Some(1.0), 11);
    parity_case("extreme -127", 8, 4, WEIGHT_MAX, 127, Some(127), Some(-1.0), 12);
}

#[test]
fn extreme_first_layer_parity() {
    // First layer: raw input byte 255 with weights 64: pair sum 255*128 = 32640 < 32767.
    parity_case("extreme first 255/+64", 4, 4, FIRST_WEIGHT_MAX, 255, Some(255), Some(1.0), 21);
    parity_case("extreme first 255/-64", 4, 4, FIRST_WEIGHT_MAX, 255, Some(255), Some(-1.0), 22);
}

#[test]
fn saturation_guard_rejects() {
    // inputMax=255 with WeightMax=127: 255*254 > int16::MAX, Quantise must reject.
    let mut rng = Rng(77);
    let input = make_input(&mut rng, 7, 6, 4, 255, None);
    let mut q = Layer {
        o: 4, op: 4, i: 4, ip: 4, kh: 3, kw: 3, sy: 1, sx: 1, py: 1, px: 1, dy: 1, dx: 1,
        ho: 4, wo: 5, wo_r: 8, relu: false, residual: false,
        wq: vec![], w8: vec![], m: vec![], cb: vec![], acc: vec![0i32; 40],
    };
    let w = vec![1.0f32; 4 * 4 * 9]; // O * (I * Kh * Kw)
    let b = vec![0f32; 4];
    assert!(quantise(&w, &b, &mut q, &input, WEIGHT_MAX, 255).is_err(), "expected saturation rejection");
}

#[test]
fn max_bytes_helper() {
    let a = [1u8, 200, 3, 255, 9];
    let b = [5u8, 100, 250, 1, 9];
    let mut dst = [0u8; 5];
    kernel_scalar::max_bytes(&a, 0, &b, 0, &mut dst, 0, 5);
    assert_eq!(dst, [5, 200, 250, 255, 9]);
}
