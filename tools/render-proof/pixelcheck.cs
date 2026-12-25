// Plan 80 A1 render proof: the R3 picture rules, shared by render.ps1 and summary.ps1 (loaded with Add-Type).
// Alpha is ignored: scene-capture PNGs can come out with alpha 0 while the colour is fine.
// PNGs are read and written with the small Png class below, because GDI+ drops the colour of alpha-0 pixels.
using System;
using System.IO;
using System.IO.Compression;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace RenderProof
{
    public class Stats
    {
        public int Width;
        public int Height;
        public double BlackFraction;
        public double Mean;
        public double StdDev;
        public double TileSpread;
        public double Magenta;      // share of pixels within 8 of (255,0,255)
        public double BlackTop;     // pure-black share in the top quarter of rows
        public double BlackRest;    // pure-black share in the other rows
        public string RgbHash = ""; // SHA-256 of the RGB bytes only (first 16 hex), for "same picture" checks
        public bool Pass;
        public string Note = "";
        public override string ToString()
        {
            return string.Format("{0}x{1} black={2:P1} (top {8:P1}, rest {9:P1}) magenta={10:P1} mean={3:F1} std={4:F1} tiles={5:F1} {6}{7}",
                Width, Height, BlackFraction, Mean, StdDev, TileSpread, Pass ? "PASS" : "FAIL",
                Note.Length > 0 ? " (" + Note + ")" : "", BlackTop, BlackRest, Magenta);
        }
    }


    // Minimal PNG reader/writer: 8-bit RGB or RGBA, not interlaced. Anything else returns null (GDI+ fallback).
    public static class Png
    {
        static readonly byte[] Sig = { 137, 80, 78, 71, 13, 10, 26, 10 };
        static uint[] crcTable;

        static uint Crc(byte[] type, byte[] data)
        {
            if (crcTable == null)
            {
                uint[] t = new uint[256];
                for (uint n = 0; n < 256; n++)
                {
                    uint c = n;
                    for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
                    t[n] = c;
                }
                crcTable = t;
            }
            uint crc = 0xFFFFFFFFu;
            foreach (byte b in type) crc = crcTable[(crc ^ b) & 0xFF] ^ (crc >> 8);
            foreach (byte b in data) crc = crcTable[(crc ^ b) & 0xFF] ^ (crc >> 8);
            return crc ^ 0xFFFFFFFFu;
        }

        static int BE(byte[] b, int o) { return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]; }

        static int Paeth(int a, int b, int c)
        {
            int p = a + b - c, pa = Math.Abs(p - a), pb = Math.Abs(p - b), pc = Math.Abs(p - c);
            if (pa <= pb && pa <= pc) return a;
            return pb <= pc ? b : c;
        }

        // Returns BGRA bytes (stride = width*4), or null if the file is not a PNG this reader handles.
        public static byte[] ReadBgra(string path, out int width, out int height)
        {
            width = 0; height = 0;
            byte[] f = File.ReadAllBytes(path);
            if (f.Length < 8) return null;
            for (int i = 0; i < 8; i++) if (f[i] != Sig[i]) return null;
            int pos = 8, bpp = 0;
            MemoryStream idat = new MemoryStream();
            while (pos + 8 <= f.Length)
            {
                int len = BE(f, pos);
                string type = System.Text.Encoding.ASCII.GetString(f, pos + 4, 4);
                int data = pos + 8;
                if (len < 0 || data + len > f.Length) return null;
                if (type == "IHDR")
                {
                    width = BE(f, data); height = BE(f, data + 4);
                    int depth = f[data + 8], ctype = f[data + 9], inter = f[data + 12];
                    if (depth != 8 || inter != 0 || (ctype != 2 && ctype != 6)) return null;
                    bpp = ctype == 6 ? 4 : 3;
                }
                else if (type == "IDAT") idat.Write(f, data, len);
                else if (type == "IEND") break;
                pos = data + len + 4;
            }
            if (bpp == 0 || width <= 0 || height <= 0) return null;
            byte[] z = idat.ToArray();
            if (z.Length < 2) return null;
            int rowLen = width * bpp;
            byte[] raw = new byte[(long)(rowLen + 1) * height];
            using (DeflateStream ds = new DeflateStream(new MemoryStream(z, 2, z.Length - 2), CompressionMode.Decompress))
            {
                int got = 0;
                while (got < raw.Length)
                {
                    int r = ds.Read(raw, got, raw.Length - got);
                    if (r <= 0) return null;
                    got += r;
                }
            }
            byte[] cur = new byte[rowLen], prev = new byte[rowLen];
            byte[] o = new byte[(long)width * 4 * height];
            for (int y = 0; y < height; y++)
            {
                int ri = y * (rowLen + 1);
                int ft = raw[ri];
                for (int x = 0; x < rowLen; x++)
                {
                    int v = raw[ri + 1 + x];
                    int a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
                    switch (ft)
                    {
                        case 0: break;
                        case 1: v += a; break;
                        case 2: v += b; break;
                        case 3: v += (a + b) >> 1; break;
                        case 4: v += Paeth(a, b, c); break;
                        default: return null;
                    }
                    cur[x] = (byte)v;
                }
                for (int x = 0; x < width; x++)
                {
                    int s = x * bpp, d = (y * width + x) * 4;
                    o[d] = cur[s + 2]; o[d + 1] = cur[s + 1]; o[d + 2] = cur[s];
                    o[d + 3] = bpp == 4 ? cur[s + 3] : (byte)255;
                }
                byte[] t = prev; prev = cur; cur = t;
            }
            return o;
        }

        static void Chunk(Stream s, string type, byte[] data)
        {
            byte[] t = System.Text.Encoding.ASCII.GetBytes(type);
            byte[] l = { (byte)(data.Length >> 24), (byte)(data.Length >> 16), (byte)(data.Length >> 8), (byte)data.Length };
            uint c = Crc(t, data);
            byte[] cb = { (byte)(c >> 24), (byte)(c >> 16), (byte)(c >> 8), (byte)c };
            s.Write(l, 0, 4); s.Write(t, 0, 4); s.Write(data, 0, data.Length); s.Write(cb, 0, 4);
        }

        // Test helper: sets every alpha byte (used to make an alpha-0 picture with good colour).
        public static void SetAlpha(byte[] bgra, byte a)
        {
            for (int i = 3; i < bgra.Length; i += 4) bgra[i] = a;
        }

        // Writes BGRA bytes (stride = width*4) as an 8-bit PNG; withAlpha false drops alpha (RGB).
        public static void WriteBgra(string path, byte[] bgra, int width, int height, bool withAlpha)
        {
            int bpp = withAlpha ? 4 : 3, rowLen = width * bpp;
            byte[] raw = new byte[(long)(rowLen + 1) * height];
            for (int y = 0; y < height; y++)
            {
                int ri = y * (rowLen + 1);
                raw[ri] = 0;
                for (int x = 0; x < width; x++)
                {
                    int s = (y * width + x) * 4, d = ri + 1 + x * bpp;
                    raw[d] = bgra[s + 2]; raw[d + 1] = bgra[s + 1]; raw[d + 2] = bgra[s];
                    if (withAlpha) raw[d + 3] = bgra[s + 3];
                }
            }
            uint s1 = 1, s2 = 0;
            foreach (byte b in raw) { s1 = (s1 + b) % 65521; s2 = (s2 + s1) % 65521; }
            uint adler = (s2 << 16) | s1;
            MemoryStream z = new MemoryStream();
            z.WriteByte(0x78); z.WriteByte(0x9C);
            using (DeflateStream ds = new DeflateStream(z, CompressionMode.Compress, true)) ds.Write(raw, 0, raw.Length);
            z.WriteByte((byte)(adler >> 24)); z.WriteByte((byte)(adler >> 16)); z.WriteByte((byte)(adler >> 8)); z.WriteByte((byte)adler);
            byte[] ihdr = { (byte)(width >> 24), (byte)(width >> 16), (byte)(width >> 8), (byte)width,
                (byte)(height >> 24), (byte)(height >> 16), (byte)(height >> 8), (byte)height,
                8, (byte)(withAlpha ? 6 : 2), 0, 0, 0 };
            using (FileStream fs = File.Create(path))
            {
                fs.Write(Sig, 0, 8);
                Chunk(fs, "IHDR", ihdr);
                Chunk(fs, "IDAT", z.ToArray());
                Chunk(fs, "IEND", new byte[0]);
            }
        }
    }

    public static class PixelCheck
    {
        public const int NeedWidth = 1280;
        public const int NeedHeight = 720;
        public const double MaxBlack = 0.05;
        public const double MinStd = 10.0;
        public const double MinTileSpread = 3.0;

        static byte[] GdiBgra(string path, out int width, out int height)
        {
            using (Bitmap src = new Bitmap(path))
            {
                width = src.Width; height = src.Height;
                Rectangle r = new Rectangle(0, 0, src.Width, src.Height);
                BitmapData d = src.LockBits(r, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                try
                {
                    byte[] o = new byte[width * 4 * height];
                    for (int y = 0; y < height; y++)
                        Marshal.Copy(new IntPtr(d.Scan0.ToInt64() + (long)y * d.Stride), o, y * width * 4, width * 4);
                    return o;
                }
                finally { src.UnlockBits(d); }
            }
        }

        // BGRA bytes, stride = width*4. The own PNG reader keeps the colour of alpha-0 pixels.
        public static byte[] Load(string path, out int width, out int height)
        {
            byte[] px = Png.ReadBgra(path, out width, out height);
            return px ?? GdiBgra(path, out width, out height);
        }

        public static Stats Check(string path)
        {
            Stats s = new Stats();
            {
                int stride, w, h;
                byte[] px = Load(path, out w, out h);
                s.Width = w;
                s.Height = h;
                stride = w * 4;
                long n = (long)s.Width * s.Height;
                long black = 0, blackTop = 0, magenta = 0, nTop = 0;
                int topRows = s.Height / 4;
                byte[] rgb = new byte[n * 3];
                long q = 0;
                double sum = 0, sumsq = 0;
                double[] tile = new double[16];
                long[] tileN = new long[16];
                for (int y = 0; y < s.Height; y++)
                {
                    int row = y * stride;
                    int ty = Math.Min(3, y * 4 / Math.Max(1, s.Height));
                    for (int x = 0; x < s.Width; x++)
                    {
                        int i = row + x * 4;
                        byte b = px[i], g = px[i + 1], r = px[i + 2];
                        bool isBlack = r == 0 && g == 0 && b == 0;
                        if (isBlack) black++;
                        if (y < topRows) { nTop++; if (isBlack) blackTop++; }
                        if (r >= 247 && g <= 8 && b >= 247) magenta++;
                        rgb[q++] = r; rgb[q++] = g; rgb[q++] = b;
                        double lum = 0.299 * r + 0.587 * g + 0.114 * b;
                        sum += lum;
                        sumsq += lum * lum;
                        int tx = Math.Min(3, x * 4 / Math.Max(1, s.Width));
                        tile[ty * 4 + tx] += lum;
                        tileN[ty * 4 + tx]++;
                    }
                }
                s.BlackFraction = n > 0 ? (double)black / n : 1.0;
                s.BlackTop = nTop > 0 ? (double)blackTop / nTop : 0;
                s.BlackRest = n - nTop > 0 ? (double)(black - blackTop) / (n - nTop) : 0;
                s.Magenta = n > 0 ? (double)magenta / n : 0;
                using (System.Security.Cryptography.SHA256 sha = System.Security.Cryptography.SHA256.Create())
                    s.RgbHash = BitConverter.ToString(sha.ComputeHash(rgb)).Replace("-", "").Substring(0, 16).ToLowerInvariant();
                s.Mean = n > 0 ? sum / n : 0;
                s.StdDev = n > 0 ? Math.Sqrt(Math.Max(0, sumsq / n - s.Mean * s.Mean)) : 0;
                double lo = double.MaxValue, hi = double.MinValue;
                for (int k = 0; k < 16; k++)
                {
                    if (tileN[k] == 0) continue;
                    double m = tile[k] / tileN[k];
                    lo = Math.Min(lo, m);
                    hi = Math.Max(hi, m);
                }
                s.TileSpread = hi >= lo ? hi - lo : 0;
            }
            string why = "";
            if (s.Width != NeedWidth || s.Height != NeedHeight) why += "size ";
            if (s.BlackFraction > MaxBlack) why += "black ";
            if (s.StdDev < MinStd) why += "flat ";
            if (s.TileSpread < MinTileSpread) why += "tiles ";
            s.Note = why.Trim();
            s.Pass = why.Length == 0;
            return s;
        }

        // Writes an opaque copy (alpha dropped) for people and Claude to look at.
        public static void SaveOpaque(string srcPath, string dstPath)
        {
            int w, h;
            byte[] px = Load(srcPath, out w, out h);
            Png.WriteBgra(dstPath, px, w, h, false);
        }
    }
}
