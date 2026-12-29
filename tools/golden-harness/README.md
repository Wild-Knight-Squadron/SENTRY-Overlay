# golden-harness

Generates the golden test vectors that the WASM port of the IRIS finder and reader is checked against.
Original code (GPL-3.0-only); it only calls IRIS Core (Niteb1rd/IRIS 2.2.0, commit 49491d3, GPL-3.0).

All inputs are seeded synthetic frames with fictional handles. No game data and no real player names.

## Run

```
git clone "${IRIS_REPOSITORY:?Set the upstream Niteb1rd/IRIS clone URL}" tools/golden-harness/.iris-ref
git -C tools/golden-harness/.iris-ref checkout 49491d3
cd tools/golden-harness
dotnet run -c Release -- --out <output dir> --iris-commit 49491d3
```

Needs the .NET 10 SDK and a CPU with AVX2 (IRIS's 8-bit path refuses to run without it). Use `-p:IrisCoreProject=<path to Iris.Core.csproj>` for another IRIS location.

## Output

`manifest.json` lists the toolchain, model hashes, seeds and every file with its sha256 (raw and gzipped).
Committed vectors live in `native/iris-wasm/testdata/golden/`.

## Exactness notes

- Exact: finder head float32 bits, reader base crops, `logits_int32`, step counts, decoded text, frames.
- Finder candidate `w`/`h`/`x`/`y` come from double `Math.Exp` and can differ in the last bit between platforms (seen between Linux and Windows); compare within 1e-12 relative.
- `log_softmax_f32_bits`, `log_p` and margins come from double `Exp`/`Log` cast to float32: compare bits, then allow 1 ulp.
- Verified: byte-identical raw output (all 77 files) between two Linux machines; on Windows only the finder candidate `w` last-bit differences above.
