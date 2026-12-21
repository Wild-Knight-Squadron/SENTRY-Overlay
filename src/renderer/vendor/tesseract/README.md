# Tesseract.js Bundled Assets

Locally bundled copies of tesseract.js packages to avoid CDN dependency at runtime.

## Files

| File | Package | Version | SHA-256 | License |
|------|---------|---------|---------|---------|
| `worker.min.js` | tesseract.js | 5.1.1 | `aca1229639fc9907d86f96e825955a2b7c5716d17f3bc3acd71f9c7ab66181fc` | Apache-2.0 |
| `tesseract.esm.min.js` | tesseract.js | 5.1.1 | `2537be686335e4b2637e933cdc85a52dd80267a592689c1bd63235c8591540ae` | Apache-2.0 |
| `tesseract-core-simd-lstm.wasm.js` | [HOSTNAME] | 5.1.1 | `ce20eda9533cbed1e6c2b4276fbae1e0adc61b6754b5513084be601787b457cf` | Apache-2.0 |
| `tesseract-core-lstm.wasm.js` | [HOSTNAME] | 5.1.1 | `8f04aa0cc81e7bde33f80e92fa01a7a665f0b4884d098acf5de9c7104a11dfaa` | Apache-2.0 |
| `tesseract-core-simd.wasm.js` | [HOSTNAME] | 5.1.1 | `63f232c4f7a97b04e52eb940202700b2c6239783a75d0ff0553274fac530cd5c` | Apache-2.0 |
| `tesseract-core.wasm.js` | [HOSTNAME] | 5.1.1 | `2b8c8c92b8788807061fb4bb16c5acdf000c149e100255f879f78d2c58ca9969` | Apache-2.0 |
| `tesseract-core-simd-lstm.wasm` | [HOSTNAME] | 5.1.1 | `66b601224a0c4a8977bc9d92dd39841189f9ca22cc4122fcd7208cdb0961eeef` | Apache-2.0 |
| `tesseract-core-lstm.wasm` | [HOSTNAME] | 5.1.1 | `5db58ea4d1bd4256be81e8ae3b4fa226c4625dfba1850b1b3308dbf3700e9929` | Apache-2.0 |
| `tesseract-core-simd.wasm` | [HOSTNAME] | 5.1.1 | `baa2f54ef5af43ada4605fd7ae999bde3c6ecc96bfe0d0410b0b4f4a5f9c8b91` | Apache-2.0 |
| `tesseract-core.wasm` | [HOSTNAME] | 5.1.1 | `b47a852b19181ae0999f9d970c368cd351135a320ea978b35bd38602d8bcc0bc` | Apache-2.0 |
| `eng.traineddata.gz` | @[HOSTNAME]/eng | 1.0.0 | `ed350f3752f81ee8f38769edc14d92d997dababe23b565c59879372cc46a2468` | Apache-2.0 |

Licenses: LICENSE.tesseract (tesseract.js) and LICENSE.tesseract-core ([HOSTNAME]), both Apache-2.0.
The four `tesseract-core*.wasm.js` wrappers and their matching `.wasm` binaries are all variants
of [HOSTNAME] 5.1.1; corePath points at this directory so the worker picks the variant
its environment supports. No file is fetched from any CDN at runtime.
