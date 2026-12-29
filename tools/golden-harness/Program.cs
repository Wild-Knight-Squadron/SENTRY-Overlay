// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
//
// Golden-vector harness. Original code; it only calls IRIS Core (Niteb1rd/IRIS 2.2.0, commit 49491d3).
// It builds seeded synthetic frames (fictional handles only, no game data), runs IRIS's PlateFinder and
// 8-bit PixelReader exactly as IRIS does, and dumps their outputs so the WASM port can be checked against them.
using System.IO.Compression;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Runtime.Intrinsics.X86;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Iris.Core.Detection;
using OpenCvSharp;

namespace GoldenHarness;

internal static class Program
{

    private static int Main(string[] args)
    {
        string? outDir = null, commit = "unknown";
        for (var i = 0; i < args.Length; i++)
        {
            if (args[i] == "--out" && i + 1 < args.Length) outDir = args[++i];
            else if (args[i] == "--iris-commit" && i + 1 < args.Length) commit = args[++i];
        }

        if (outDir is null)
        {
            Console.Error.WriteLine("usage: golden-harness --out <dir> [--iris-commit <sha>]");
            return 2;
        }

        if (!Avx2.IsSupported)
        {
            Console.Error.WriteLine("This machine has no AVX2; IRIS's 8-bit path would not run. Use a CPU type that exposes AVX2.");
            return 3;
        }

        Directory.CreateDirectory(outDir);
        var sink = new Sink(outDir);
        var run = new Runner(sink);
        run.Run(commit);
        return run.Failures == 0 ? 0 : 1;
    }
}

internal sealed class Rng
{
    private ulong _s;
    public Rng(ulong seed) => _s = seed;

    // SplitMix64: tiny, portable, easy to re-implement.
    public ulong Next()
    {
        ulong z = _s += 0x9E3779B97F4A7C15UL;
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9UL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBUL;
        return z ^ (z >> 31);
    }

    public int Int(int n) => (int)(Next() % (ulong)n);
    public double Unit() => (Next() >> 11) * (1.0 / 9007199254740992.0);
}

internal sealed record FileRec(string Path, long Bytes, string Sha256, long? RawBytes, string? RawSha256);

internal sealed class Sink
{
    public string Root { get; }
    public List<FileRec> Files { get; } = new();
    public Sink(string root) => Root = root;

    public static string Hex(byte[] data) => Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();

    public void WriteRaw(string rel, byte[] bytes)
    {
        var p = System.IO.Path.Combine(Root, rel);
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(p)!);
        File.WriteAllBytes(p, bytes);
        Files.Add(new FileRec(rel, bytes.LongLength, Hex(bytes), null, null));
    }

    public void WriteGz(string rel, byte[] raw)
    {
        using var ms = new MemoryStream();
        using (var gz = new GZipStream(ms, CompressionLevel.SmallestSize, leaveOpen: true))
            gz.Write(raw, 0, raw.Length);
        var bytes = ms.ToArray();
        var p = System.IO.Path.Combine(Root, rel);
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(p)!);
        File.WriteAllBytes(p, bytes);
        Files.Add(new FileRec(rel, bytes.LongLength, Hex(bytes), raw.LongLength, Hex(raw)));
    }

    public void WriteJson(string rel, Action<Utf8JsonWriter> body, bool record = true, bool gzip = false)
    {
        if (gzip)
        {
            using var inner = new MemoryStream();
            using (var w = new Utf8JsonWriter(inner, new JsonWriterOptions { Indented = false }))
            {
                body(w);
            }

            WriteGz(rel, inner.ToArray());
            return;
        }

        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms, new JsonWriterOptions { Indented = true }))
        {
            body(w);
        }

        var bytes = ms.ToArray();
        var p = System.IO.Path.Combine(Root, rel);
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(p)!);
        File.WriteAllBytes(p, bytes);
        if (record) Files.Add(new FileRec(rel, bytes.LongLength, Hex(bytes), null, null));
    }
}

internal static class J
{
    public static void Num(this Utf8JsonWriter w, string name, double v)
    {
        if (double.IsNaN(v)) w.WriteString(name, "NaN");
        else if (double.IsPositiveInfinity(v)) w.WriteString(name, "Infinity");
        else if (double.IsNegativeInfinity(v)) w.WriteString(name, "-Infinity");
        else w.WriteNumber(name, v);
    }

    public static void Floats(this Utf8JsonWriter w, string name, float[] v)
    {
        w.WriteStartArray(name);
        foreach (var f in v) w.WriteNumberValue(BitConverter.SingleToUInt32Bits(f));
        w.WriteEndArray();
    }
}

internal sealed record Plate(string Name, string Color, int X, int Baseline, int InkLeft, int InkRight, int CapTop, double Unit, string? Distance, int DistBaseline, int DistInkLeft, int DistInkRight, int DistCapTop);

internal sealed record FrameCase(string Id, int W, int H, int WindowHeight, ulong Seed, string Kind, Mat Image, List<Plate> Plates);

internal sealed class Runner
{
    private const string HarnessVersion = "1";
    private const BindingFlags Priv = BindingFlags.NonPublic | BindingFlags.Instance;
    private static readonly string[] Syll = { "Vex", "Korr", "Dusk", "Mire", "Zan", "Thal", "Brix", "Oro", "Quill", "Nyx", "Ferro", "Halo", "Pike", "Rune", "Tarn", "Ash" };
    private static readonly (string Name, Scalar Bgr)[] Colors =
    {
        ("white", new Scalar(235, 235, 235)),
        ("red", new Scalar(70, 70, 235)),
        ("green", new Scalar(90, 225, 90)),
    };

    private readonly Sink _sink;
    private readonly FinderFile _finderFile;
    private readonly QuantCalibration _finderCal;
    private readonly PixelReader _reader;
    private readonly PixelReader _readerScalar;
    private readonly List<(string Id, int W, int H, string Kind, ulong Seed, string RawSha, string GzPath, List<Plate> Plates)> _frames = new();
    private readonly List<string> _finderOut = new();
    private readonly List<string> _readerOut = new();
    public int Failures { get; private set; }
    private int _finderRuns, _finderRepeatEqual, _readerCases, _readerNull, _readerScalarEqual;

    public Runner(Sink sink)
    {
        _sink = sink;
        (_finderFile, _, _finderCal) = ShippedModels.LoadFinder();
        _reader = ShippedModels.LoadReader();
        var parts = typeof(ShippedModels).GetMethod("ReaderParts", BindingFlags.NonPublic | BindingFlags.Static)!.Invoke(null, null)!;
        var tuple = (ITuple)parts;
        _readerScalar = new PixelReader((PixelReaderFile)tuple[0]!, (QuantCalibration)tuple[1]!, vector: false);
    }

    private void Fail(string msg)
    {
        Failures++;
        Console.Error.WriteLine("FAIL: " + msg);
    }

    public void Run(string commit)
    {
        var cases = new List<FrameCase>
        {
            Synth("f1080_a", 1920, 1080, 0x1080A001UL, 4),
            Synth("f1080_b", 1920, 1080, 0x1080B002UL, 4),
            Synth("f1440_a", 2560, 1440, 0x1440A003UL, 4),
            Synth("f1440_b", 2560, 1440, 0x1440B004UL, 4),
            Synth("f3440_a", 3440, 1440, 0x3440A005UL, 4),
            Synth("f3440_b", 3440, 1440, 0x3440B006UL, 4),
            Flat("edge_blank_1080", 1920, 1080, 0),
            Flat("edge_flat_1440", 2560, 1440, 200),
            Noise("edge_noise_640x360", 640, 360, 0x0BADC0DEUL),
            Flat("edge_tiny_64x48", 64, 48, 90),
            Flat("edge_tiny_8x8", 8, 8, 90),
        };

        foreach (var c in cases)
        {
            var raw = RawBytes(c.Image);
            _sink.WriteGz($"frames/{c.Id}.bgr.gz", raw);
            _frames.Add((c.Id, c.W, c.H, c.Kind, c.Seed, Sink.Hex(raw), $"frames/{c.Id}.bgr.gz", c.Plates));
            RunFinder(c);
        }

        foreach (var c in cases.Where(c => c.Plates.Count > 0)) RunReaderForFrame(c);
        RunReaderEdges(cases);

        WriteManifest(commit);
        foreach (var c in cases) c.Image.Dispose();
        Console.WriteLine($"finder runs {_finderRuns} (repeat-equal {_finderRepeatEqual}); reader cases {_readerCases} (null {_readerNull}, scalar==vector {_readerScalarEqual}); failures {Failures}");
        Console.WriteLine($"files {_sink.Files.Count}, total {_sink.Files.Sum(f => f.Bytes):N0} bytes");
    }

    // ---- frames ----------------------------------------------------------------------------------------------

    private static byte[] RawBytes(Mat m)
    {
        if (!m.IsContinuous()) throw new InvalidOperationException("frame is not continuous");
        var raw = new byte[checked((int)(m.Total() * m.Channels()))];
        Marshal.Copy(m.Data, raw, 0, raw.Length);
        return raw;
    }

    private static Mat FromBytes(byte[] bytes, int w, int h)
    {
        var m = new Mat(h, w, MatType.CV_8UC3);
        Marshal.Copy(bytes, 0, m.Data, bytes.Length);
        return m;
    }

    private static FrameCase Flat(string id, int w, int h, byte v)
    {
        var bytes = new byte[w * h * 3];
        if (v != 0) Array.Fill(bytes, v);
        return new FrameCase(id, w, h, h, 0, "flat", FromBytes(bytes, w, h), new List<Plate>());
    }

    private static FrameCase Noise(string id, int w, int h, ulong seed)
    {
        var rng = new Rng(seed);
        var bytes = new byte[w * h * 3];
        for (var i = 0; i < bytes.Length; i += 8)
        {
            var v = rng.Next();
            for (var k = 0; k < 8 && i + k < bytes.Length; k++) bytes[i + k] = (byte)(v >> (8 * k));
        }

        return new FrameCase(id, w, h, h, seed, "noise", FromBytes(bytes, w, h), new List<Plate>());
    }

    private static string FictionalName(Rng rng)
    {
        var name = Syll[rng.Int(Syll.Length)] + Syll[rng.Int(Syll.Length)];
        switch (rng.Int(3))
        {
            case 0: name += "_" + (10 + rng.Int(90)); break;
            case 1: name += "-" + Syll[rng.Int(Syll.Length)]; break;
        }

        return name;
    }

    private static string FictionalDistance(Rng rng)
    {
        var km = rng.Int(2) == 0;
        var whole = km ? 1 + rng.Int(40) : 40 + rng.Int(900);
        var s = $"{whole}.{rng.Int(10)}{(km ? "km" : "m")}";
        if (rng.Int(2) == 0) s += $" [{(rng.Int(2) == 0 ? "-" : "")}{rng.Int(300)}m/s]";
        return s;
    }

    private FrameCase Synth(string id, int w, int h, ulong seed, int plateCount)
    {
        var rng = new Rng(seed);
        var bytes = new byte[w * h * 3];
        // Low-entropy HUD-like background: dark gradient, per-16px block tint, sparse speckle.
        var blocksX = (w + 15) / 16;
        var tint = new int[blocksX * ((h + 15) / 16)];
        for (var i = 0; i < tint.Length; i++) tint[i] = rng.Int(24);
        for (var y = 0; y < h; y++)
        {
            for (var x = 0; x < w; x++)
            {
                var t = tint[(y / 16) * blocksX + x / 16];
                var o = (y * w + x) * 3;
                bytes[o] = (byte)(18 + (x * 40 / w) + t / 2);
                bytes[o + 1] = (byte)(14 + (y * 30 / h) + t / 3);
                bytes[o + 2] = (byte)(10 + t);
            }
        }

        for (var i = 0; i < w * h / 64; i++)
        {
            var o = (rng.Int(h) * w + rng.Int(w)) * 3;
            var d = rng.Int(7) - 3;
            for (var k = 0; k < 3; k++) bytes[o + k] = (byte)Math.Clamp(bytes[o + k] + d, 0, 255);
        }

        var img = FromBytes(bytes, w, h);
        var unit = PixelReader.LineUnit(h);
        var scale = unit / 21.0;
        var thick = h >= 1440 ? 2 : 1;
        var font = HersheyFonts.HersheySimplex;
        var order = Enumerable.Range(0, 6).OrderBy(_ => rng.Next()).ToArray();
        var plates = new List<Plate>();
        for (var p = 0; p < plateCount; p++)
        {
            var cell = order[p];
            var cx = (int)(w * (0.12 + 0.30 * (cell % 3))) + rng.Int(Math.Max(1, w / 40));
            var cy = (int)(h * (0.15 + 0.40 * (cell / 3))) + rng.Int(Math.Max(1, h / 30));
            var name = FictionalName(rng);
            var (cname, bgr) = Colors[rng.Int(Colors.Length)];
            var size = Cv2.GetTextSize(name, font, scale, thick, out var baseline);
            var baseY = cy + size.Height;
            Cv2.Rectangle(img, new Point(cx - (int)unit, cy - (int)unit), new Point(cx + size.Width + (int)unit, baseY + (int)(unit * 3.5)), new Scalar(22, 20, 24), -1);
            Cv2.PutText(img, name, new Point(cx, baseY), font, scale, bgr, thick, LineTypes.AntiAlias);
            string? dist = null;
            int dBase = 0, dL = 0, dR = 0, dTop = 0;
            if (p < 2)
            {
                dist = FictionalDistance(rng);
                var dsz = Cv2.GetTextSize(dist, font, scale, thick, out _);
                dBase = baseY + (int)Math.Round(unit * 2.2) + dsz.Height;
                Cv2.PutText(img, dist, new Point(cx, dBase), font, scale, new Scalar(200, 200, 200), thick, LineTypes.AntiAlias);
                dL = cx;
                dR = cx + dsz.Width - 1;
                dTop = dBase - dsz.Height;
            }

            plates.Add(new Plate(name, cname, cx, baseY, cx, cx + size.Width - 1, baseY - size.Height, unit, dist, dBase, dL, dR, dTop));
        }

        return new FrameCase(id, w, h, h, seed, "synthetic-plates", img, plates);
    }

    // ---- finder ----------------------------------------------------------------------------------------------

    private void RunFinder(FrameCase c)
    {
        var path = $"finder/{c.Id}.json.gz";
        var fits = PlateFinder.Fits(_finderFile, c.W, c.H, c.WindowHeight);
        if (!fits)
        {
            _sink.WriteJson(path, w =>
            {
                w.WriteStartObject();
                w.WriteString("frame", c.Id);
                w.WriteBoolean("fits", false);
                w.WriteEndObject();
            }, gzip: true);
            _finderOut.Add(path);
            return;
        }

        using var finder = new PlateFinder(_finderFile, c.W, c.H, c.WindowHeight, _finderCal);
        var first = finder.Run(c.Image, _finderFile.Tau);
        var peaks = finder.LastPeaks;
        var again = finder.Run(c.Image, _finderFile.Tau);
        var repeatEqual = Same(first, again);
        _finderRuns++;
        if (repeatEqual) _finderRepeatEqual++; else Fail("finder is not deterministic on " + c.Id);
        var low = finder.Run(c.Image, 0.02);
        var lowPeaks = finder.LastPeaks;

        var quant = typeof(PlateFinder).GetField("_quant", Priv)!.GetValue(finder);
        string? headPath = null;
        int hc = 0, hh = 0, hw = 0;
        string? inputSha = null;
        var dumpHead = c.Id.EndsWith("_a", StringComparison.Ordinal) || c.Kind == "flat";
        if (quant is not null)
        {
            inputSha = Sink.Hex(((FinderQuant)quant).Input);
        }

        if (quant is not null && dumpHead)
        {
            var head = (PixelTensor)typeof(FinderQuant).GetField("_head", Priv)!.GetValue(quant)!;
            // The head tensor holds the last (tau 0.02) run, which is the same network output as the first for the same frame.
            hc = head.C; hh = head.H; hw = head.W;
            var dense = new float[hc * hh * hw];
            for (var ch = 0; ch < hc; ch++)
                for (var y = 0; y < hh; y++)
                    Array.Copy(head.D, head.Idx(ch, y, 0), dense, (ch * hh + y) * hw, hw);
            var raw = new byte[dense.Length * 4];
            Buffer.BlockCopy(dense, 0, raw, 0, raw.Length);
            headPath = $"finder/{c.Id}.head.f32.gz";
            _sink.WriteGz(headPath, raw);
        }

        _sink.WriteJson(path, w =>
        {
            w.WriteStartObject();
            w.WriteString("frame", c.Id);
            w.WriteBoolean("fits", true);
            w.WriteNumber("width", c.W);
            w.WriteNumber("height", c.H);
            w.WriteNumber("window_height", c.WindowHeight);
            w.WriteBoolean("quantised", finder.Quantised);
            w.WriteString("quant_note", finder.QuantNote);
            w.Num("default_tau", _finderFile.Tau);
            w.WriteBoolean("repeat_equal", repeatEqual);
            if (inputSha is not null) w.WriteString("quant_input_sha256", inputSha);
            if (headPath is not null)
            {
                w.WriteString("head_file", headPath);
                w.WriteString("head_layout", "float32 little-endian, [channel][row][column], dense");
                w.WriteNumber("head_channels", hc);
                w.WriteNumber("head_rows", hh);
                w.WriteNumber("head_columns", hw);
            }

            WriteRun(w, "run_default_tau", _finderFile.Tau, peaks, first);
            WriteRun(w, "run_low_tau", 0.02, lowPeaks, low);
            w.WriteEndObject();
        }, gzip: true);
        _finderOut.Add(path);
    }

    private static bool Same(List<FinderCandidate> a, List<FinderCandidate> b)
    {
        if (a.Count != b.Count) return false;
        for (var i = 0; i < a.Count; i++)
        {
            var x = a[i];
            var y = b[i];
            if (BitConverter.SingleToInt32Bits(x.Score) != BitConverter.SingleToInt32Bits(y.Score) || x.CellX != y.CellX || x.CellY != y.CellY
                || BitConverter.DoubleToInt64Bits(x.X) != BitConverter.DoubleToInt64Bits(y.X) || BitConverter.DoubleToInt64Bits(x.Y) != BitConverter.DoubleToInt64Bits(y.Y)
                || BitConverter.DoubleToInt64Bits(x.W) != BitConverter.DoubleToInt64Bits(y.W) || BitConverter.DoubleToInt64Bits(x.H) != BitConverter.DoubleToInt64Bits(y.H)
                || x.Rows != y.Rows || x.SpeedGroup != y.SpeedGroup)
                return false;
        }

        return true;
    }

    private static void WriteRun(Utf8JsonWriter w, string name, double tau, int peaks, List<FinderCandidate> list)
    {
        w.WriteStartObject(name);
        w.Num("tau", tau);
        w.WriteNumber("peaks_before_merge", peaks);
        w.WriteStartArray("candidates");
        foreach (var c in list)
        {
            w.WriteStartObject();
            w.WriteNumber("score", (double)c.Score);
            w.WriteNumber("score_bits", BitConverter.SingleToUInt32Bits(c.Score));
            w.WriteNumber("cell_y", c.CellY);
            w.WriteNumber("cell_x", c.CellX);
            w.Num("x", c.X); w.Num("y", c.Y); w.Num("w", c.W); w.Num("h", c.H);
            w.WriteBoolean("speed_group", c.SpeedGroup);
            w.WriteNumber("rows", c.Rows);
            w.Num("name_top", c.NameTop);
            w.Num("dist_right", c.DistRight);
            w.WriteStartArray("row_edges");
            if (c.RowEdges is not null)
            {
                foreach (var e in c.RowEdges)
                {
                    w.WriteStartObject();
                    w.Num("left", e.Left); w.Num("right", e.Right); w.Num("cap", e.Cap);
                    w.WriteBoolean("left_found", e.LeftFound); w.WriteBoolean("right_found", e.RightFound);
                    w.WriteEndObject();
                }
            }

            w.WriteEndArray();
            w.WriteEndObject();
        }

        w.WriteEndArray();
        w.WriteEndObject();
    }

    // ---- reader ----------------------------------------------------------------------------------------------

    private sealed record ReadCase(string Id, string Image, string Note, double InkLeft, double InkRight, double CapTop, double Unit, double? Side, bool Distance);

    private void RunReaderForFrame(FrameCase c)
    {
        var cases = new List<ReadCase>();
        for (var i = 0; i < c.Plates.Count; i++)
        {
            var p = c.Plates[i];
            cases.Add(new ReadCase($"{c.Id}.plate{i}", c.Id, $"name '{p.Color}' plate", p.InkLeft, p.InkRight, p.CapTop, p.Unit, null, false));
            if (p.Distance is not null)
                cases.Add(new ReadCase($"{c.Id}.plate{i}.dist", c.Id, "distance line", p.DistInkLeft, p.DistInkRight, p.DistCapTop, p.Unit, null, true));
        }

        DumpReader($"reader/{c.Id}.json.gz", c.Id, cases, new Dictionary<string, Mat> { [c.Id] = c.Image });
    }

    private void RunReaderEdges(List<FrameCase> frames)
    {
        var a = frames.First(f => f.Id == "f1080_a");
        var big = frames.First(f => f.Id == "f3440_a");
        var noise = frames.First(f => f.Id == "edge_noise_640x360");
        var p0 = a.Plates[0];
        using var bgra = new Mat();
        Cv2.CvtColor(a.Image, bgra, ColorConversionCodes.BGR2BGRA);
        var u = p0.Unit;
        var cases = new List<ReadCase>
        {
            new("edge.off_left", a.Id, "crop runs off the left edge (replicate border)", -30, 60, 5 + u, u, null, false),
            new("edge.off_bottom_right", a.Id, "crop runs off the bottom and right edges", a.W - 40, a.W + 20, a.H - 3, u, null, false),
            new("edge.zero_unit", a.Id, "line unit 0 gives no read", p0.InkLeft, p0.InkRight, p0.CapTop, 0, null, false),
            new("edge.outside", a.Id, "region entirely outside the frame", a.W + 500, a.W + 600, 50, u, null, false),
            new("edge.too_wide", big.Id, "region wider than the reader allows", -100, 5000, 400, u, null, false),
            new("edge.narrow", a.Id, "two-pixel-wide region (minimum base width)", p0.InkLeft, p0.InkLeft + 1, p0.CapTop, u, null, false),
            new("edge.side_override", a.Id, "explicit side margin", p0.InkLeft, p0.InkRight, p0.CapTop, u, 0.5, false),
            new("edge.noise_crop", noise.Id, "pure noise crop", 100, 360, 120, 8, null, false),
            new("edge.noise_crop_distance", noise.Id, "pure noise crop, distance mode", 40, 300, 200, 8, null, true),
            new("edge.bgra_same_as_bgr", "f1080_a:bgra", "BGRA input must equal the BGR result", p0.InkLeft, p0.InkRight, p0.CapTop, u, null, false),
        };
        DumpReader("reader/edge_cases.json.gz", "edge_cases", cases, new Dictionary<string, Mat>
        {
            [a.Id] = a.Image, [big.Id] = big.Image, [noise.Id] = noise.Image, ["f1080_a:bgra"] = bgra,
        });
    }

    private void DumpReader(string path, string group, List<ReadCase> cases, Dictionary<string, Mat> images)
    {
        var quantField = typeof(PixelReader).GetField("_quant", Priv)!;
        var layersField = typeof(ReaderQuant).GetField("_layers", Priv)!;
        var results = new List<Action<Utf8JsonWriter>>();
        var index = 0;
        foreach (var rc in cases)
        {
            var image = images[rc.Image];
            var n = index++;
            _readerCases++;
            // Base crop: what the network is fed.
            var width = _reader.Base(image, rc.InkLeft, rc.InkRight, rc.CapTop, rc.Unit, rc.Side ?? _reader.Source.Side);
            string? basePath = null, baseSha = null;
            int steps = 0, classes = _reader.Classes;
            int[]? ints = null;
            float[]? lp = null;
            string? readText = null; double readLogP = 0, readMargin = double.NaN; bool constrained = false; bool hasRead = false;
            string? lettersText = null; double lettersLogP = 0; double[]? margins = null; (int, double)[]? o0 = null;
            if (width is { } bw)
            {
                var baseRaw = new byte[_reader.Source.BaseHeight * bw * 3];
                Array.Copy(_reader.BaseBytes, baseRaw, baseRaw.Length);
                basePath = $"reader/{group}.{n:D2}.base.bgr.gz";
                _sink.WriteGz(basePath, baseRaw);
                baseSha = Sink.Hex(baseRaw);
                lp = _reader.Forward(bw, out steps);
                if (lp is not null)
                {
                    var q = quantField.GetValue(_reader)!;
                    var layers = (Array)layersField.GetValue(q)!;
                    var last = layers.GetValue(layers.Length - 1)!;
                    var acc = (int[])last.GetType().GetField("Acc")!.GetValue(last)!;
                    var op = (int)last.GetType().GetField("Op")!.GetValue(last)!;
                    ints = new int[steps * classes];
                    for (var t = 0; t < steps; t++)
                        for (var k = 0; k < classes; k++)
                            ints[t * classes + k] = acc[t * op + k];
                }
            }

            var read = _reader.Read(image, rc.InkLeft, rc.InkRight, rc.CapTop, rc.Unit, rc.Side, rc.Distance);
            if (read is { } rr)
            {
                hasRead = true; readText = rr.Text; readLogP = rr.LogP; readMargin = rr.MinMargin; constrained = rr.Constrained;
            }

            var letters = _reader.ReadLetters(image, rc.InkLeft, rc.InkRight, rc.CapTop, rc.Unit);
            if (letters is not null)
            {
                lettersText = letters.Text; lettersLogP = letters.LogP; margins = letters.Margins.ToArray();
                o0 = letters.O0.Select(g => (g.Index, g.ProbabilityO)).ToArray();
            }

            // The scalar kernels are IRIS's own cross-check: they must produce the same integers.
            bool? scalarEqual = null;
            if (width is { } bw2 && ints is not null)
            {
                _readerScalar.Base(image, rc.InkLeft, rc.InkRight, rc.CapTop, rc.Unit, rc.Side ?? _readerScalar.Source.Side);
                var lps = _readerScalar.Forward(bw2, out var stepsS);
                var qs = quantField.GetValue(_readerScalar)!;
                var layersS = (Array)layersField.GetValue(qs)!;
                var lastS = layersS.GetValue(layersS.Length - 1)!;
                var accS = (int[])lastS.GetType().GetField("Acc")!.GetValue(lastS)!;
                var opS = (int)lastS.GetType().GetField("Op")!.GetValue(lastS)!;
                var eq = lps is not null && stepsS == steps;
                for (var t = 0; eq && t < steps; t++)
                    for (var k = 0; k < classes; k++)
                        if (accS[t * opS + k] != ints[t * classes + k]) { eq = false; break; }
                scalarEqual = eq;
                if (eq) _readerScalarEqual++; else Fail("scalar and vector reader kernels differ on " + rc.Id);
            }

            if (width is null) _readerNull++;
            var caseCopy = rc; var widthCopy = width; var basePathCopy = basePath; var baseShaCopy = baseSha; var stepsCopy = steps; var intsCopy = ints; var lpCopy = lp;
            var readTextCopy = readText; var readLogPCopy = readLogP; var readMarginCopy = readMargin; var constrainedCopy = constrained; var hasReadCopy = hasRead;
            var lettersTextCopy = lettersText; var lettersLogPCopy = lettersLogP; var marginsCopy = margins; var o0Copy = o0; var scalarCopy = scalarEqual;
            results.Add(w =>
            {
                w.WriteStartObject();
                w.WriteString("id", caseCopy.Id);
                w.WriteString("image", caseCopy.Image);
                w.WriteString("note", caseCopy.Note);
                w.WriteStartObject("params");
                w.Num("ink_left", caseCopy.InkLeft); w.Num("ink_right", caseCopy.InkRight); w.Num("cap_top", caseCopy.CapTop); w.Num("line_unit", caseCopy.Unit);
                if (caseCopy.Side is { } s) w.Num("side", s); else w.WriteNull("side");
                w.WriteBoolean("distance", caseCopy.Distance);
                w.WriteEndObject();
                if (widthCopy is null)
                {
                    w.WriteBoolean("base_is_null", true);
                }
                else
                {
                    w.WriteBoolean("base_is_null", false);
                    w.WriteNumber("base_width", widthCopy.Value);
                    w.WriteNumber("base_height", _reader.Source.BaseHeight);
                    w.WriteString("base_file", basePathCopy);
                    w.WriteString("base_sha256", baseShaCopy);
                    w.WriteBoolean("forward_is_null", intsCopy is null);
                    if (intsCopy is not null)
                    {
                        w.WriteNumber("steps", stepsCopy);
                        w.WriteNumber("classes", _reader.Classes);
                        w.WriteString("charset", _reader.Source.Charset);
                        w.WriteStartArray("logits_int32");
                        foreach (var v in intsCopy) w.WriteNumberValue(v);
                        w.WriteEndArray();
                        w.Floats("log_softmax_f32_bits", lpCopy!);
                        if (scalarCopy is { } sc) w.WriteBoolean("scalar_equals_vector", sc);
                    }
                }

                w.WriteStartObject("read");
                w.WriteBoolean("is_null", !hasReadCopy);
                if (hasReadCopy)
                {
                    if (readTextCopy is null) w.WriteNull("text"); else w.WriteString("text", readTextCopy);
                    w.Num("log_p", readLogPCopy); w.Num("min_margin", readMarginCopy); w.WriteBoolean("constrained", constrainedCopy);
                }

                w.WriteEndObject();
                w.WriteStartObject("letters");
                w.WriteBoolean("is_null", lettersTextCopy is null);
                if (lettersTextCopy is not null)
                {
                    w.WriteString("text", lettersTextCopy);
                    w.Num("log_p", lettersLogPCopy);
                    w.WriteStartArray("margins");
                    foreach (var m in marginsCopy!) { if (double.IsFinite(m)) w.WriteNumberValue(m); else w.WriteStringValue(m.ToString()); }
                    w.WriteEndArray();
                    w.WriteStartArray("o0");
                    foreach (var (i0, p0) in o0Copy!) { w.WriteStartObject(); w.WriteNumber("index", i0); w.Num("p_o", p0); w.WriteEndObject(); }
                    w.WriteEndArray();
                }

                w.WriteEndObject();
                w.WriteEndObject();
            });
        }

        _sink.WriteJson(path, w =>
        {
            w.WriteStartObject();
            w.WriteString("group", group);
            w.WriteString("arithmetic", _reader.Arithmetic);
            w.WriteStartArray("cases");
            foreach (var r in results) r(w);
            w.WriteEndArray();
            w.WriteEndObject();
        }, gzip: true);
        _readerOut.Add(path);
    }

    // ---- manifest --------------------------------------------------------------------------------------------

    private static string CpuModel()
    {
        try
        {
            if (File.Exists("/proc/cpuinfo"))
                return File.ReadLines("/proc/cpuinfo").First(l => l.StartsWith("model name")).Split(':', 2)[1].Trim();
        }
        catch { }

        return Environment.GetEnvironmentVariable("PROCESSOR_IDENTIFIER") ?? "unknown";
    }

    private void WriteManifest(string commit)
    {
        var finderBytes = ShippedModels.FinderBytes();
        var asm = typeof(ShippedModels).Assembly;
        byte[] Res(string n)
        {
            using var s = asm.GetManifestResourceStream(n)!;
            using var ms = new MemoryStream();
            s.CopyTo(ms);
            return ms.ToArray();
        }

        _sink.WriteJson("manifest.json", w =>
        {
            w.WriteStartObject();
            w.WriteNumber("manifest_version", 1);
            w.WriteString("harness_version", HarnessVersion);
            w.WriteString("purpose", "Golden vectors for the IRIS WASM port: PlateFinder and 8-bit PixelReader outputs on seeded synthetic frames (fictional handles only).");
            w.WriteStartObject("iris");
            w.WriteString("repo", "Niteb1rd/IRIS");
            w.WriteString("version", "2.2.0");
            w.WriteString("commit", commit);
            w.WriteEndObject();
            w.WriteStartObject("models_sha256");
            w.WriteString("finder-R9f.bin", Sink.Hex(finderBytes));
            w.WriteString("finder-R9f-calib.json", Sink.Hex(Res("Iris.Core.Detection.finder-R9f-calib.json")));
            w.WriteString("reader-B2-x1.bin", Sink.Hex(Res("Iris.Core.Detection.reader-B2-x1.bin")));
            w.WriteString("reader-B2-x1-calib.json", Sink.Hex(Res("Iris.Core.Detection.reader-B2-x1-calib.json")));
            w.WriteEndObject();
            w.WriteStartObject("environment");
            w.WriteString("framework", RuntimeInformation.FrameworkDescription);
            w.WriteString("dotnet_runtime_version", Environment.Version.ToString());
            w.WriteString("os", RuntimeInformation.OSDescription);
            w.WriteString("architecture", RuntimeInformation.OSArchitecture.ToString());
            w.WriteString("cpu_model", CpuModel());
            w.WriteBoolean("avx2", Avx2.IsSupported);
            w.WriteString("opencvsharp", typeof(Mat).Assembly.GetName().Version?.ToString());
            w.WriteEndObject();
            w.WriteStartObject("pipeline");
            w.WriteString("finder", "new PlateFinder(file, width, height, windowHeight = frame height, calibration).Run(frame, file.Tau) and Run(frame, 0.02); window = whole frame");
            w.WriteString("reader", "PixelReader built from the shipped model with calibration (8-bit, AVX2); Base() + Forward() + Read() + ReadLetters(); a scalar-kernel reader is run as a cross-check");
            w.WriteString("exactness", "Exact: finder head float32 bits, candidate fields, base crop bytes, logits_int32, text, steps. log_softmax is double Exp/Log cast to float32 (libm dependent): compare bits first, then allow 1 ulp; margins and log_p are doubles derived from those floats.");
            w.WriteString("frame_format", "frames/<id>.bgr.gz: gzip of raw 8-bit BGR, row-major, width*height*3 bytes (width and height in this manifest); sha256 is of the uncompressed bytes");
            w.WriteEndObject();
            w.WriteStartArray("frames");
            foreach (var f in _frames)
            {
                w.WriteStartObject();
                w.WriteString("id", f.Id); w.WriteNumber("width", f.W); w.WriteNumber("height", f.H); w.WriteString("kind", f.Kind);
                w.WriteNumber("seed", f.Seed); w.WriteString("file", f.GzPath); w.WriteString("raw_sha256", f.RawSha);
                w.WriteStartArray("plates");
                foreach (var p in f.Plates)
                {
                    w.WriteStartObject();
                    w.WriteString("name", p.Name); w.WriteString("color", p.Color);
                    w.WriteNumber("ink_left", p.InkLeft); w.WriteNumber("ink_right", p.InkRight); w.WriteNumber("cap_top", p.CapTop);
                    if (p.Distance is not null) w.WriteString("distance_text", p.Distance);
                    w.WriteEndObject();
                }

                w.WriteEndArray();
                w.WriteEndObject();
            }

            w.WriteEndArray();
            w.WriteStartObject("summary");
            w.WriteNumber("finder_runs", _finderRuns); w.WriteNumber("finder_repeat_equal", _finderRepeatEqual);
            w.WriteNumber("reader_cases", _readerCases); w.WriteNumber("reader_null_bases", _readerNull); w.WriteNumber("reader_scalar_equals_vector", _readerScalarEqual);
            w.WriteEndObject();
            w.WriteStartArray("files");
            foreach (var f in _sink.Files.OrderBy(f => f.Path, StringComparer.Ordinal))
            {
                w.WriteStartObject();
                w.WriteString("path", f.Path); w.WriteNumber("bytes", f.Bytes); w.WriteString("sha256", f.Sha256);
                if (f.RawBytes is { } rb) { w.WriteNumber("raw_bytes", rb); w.WriteString("raw_sha256", f.RawSha256); }
                w.WriteEndObject();
            }

            w.WriteEndArray();
            w.WriteEndObject();
        }, record: false);
    }
}
