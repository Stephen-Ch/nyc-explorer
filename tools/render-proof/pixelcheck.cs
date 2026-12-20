// Plan 80 A1 render proof: the R3 picture rules, shared by render.ps1 and summary.ps1 (loaded with Add-Type).
// Alpha is ignored: scene-capture PNGs can come out with alpha 0 while the colour is fine.
using System;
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
        public bool Pass;
        public string Note = "";
        public override string ToString()
        {
            return string.Format("{0}x{1} black={2:P1} mean={3:F1} std={4:F1} tiles={5:F1} {6}{7}",
                Width, Height, BlackFraction, Mean, StdDev, TileSpread, Pass ? "PASS" : "FAIL",
                Note.Length > 0 ? " (" + Note + ")" : "");
        }
    }

    public static class PixelCheck
    {
        public const int NeedWidth = 1280;
        public const int NeedHeight = 720;
        public const double MaxBlack = 0.05;
        public const double MinStd = 10.0;
        public const double MinTileSpread = 3.0;

        static byte[] ReadBgra(Bitmap src, out int stride)
        {
            Rectangle r = new Rectangle(0, 0, src.Width, src.Height);
            BitmapData d = src.LockBits(r, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try
            {
                stride = d.Stride;
                byte[] buf = new byte[d.Stride * d.Height];
                Marshal.Copy(d.Scan0, buf, 0, buf.Length);
                return buf;
            }
            finally { src.UnlockBits(d); }
        }

        public static Stats Check(string path)
        {
            Stats s = new Stats();
            using (Bitmap src = new Bitmap(path))
            {
                s.Width = src.Width;
                s.Height = src.Height;
                int stride;
                byte[] px = ReadBgra(src, out stride);
                long n = (long)s.Width * s.Height;
                long black = 0;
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
                        if (r == 0 && g == 0 && b == 0) black++;
                        double lum = 0.299 * r + 0.587 * g + 0.114 * b;
                        sum += lum;
                        sumsq += lum * lum;
                        int tx = Math.Min(3, x * 4 / Math.Max(1, s.Width));
                        tile[ty * 4 + tx] += lum;
                        tileN[ty * 4 + tx]++;
                    }
                }
                s.BlackFraction = n > 0 ? (double)black / n : 1.0;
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
            using (Bitmap src = new Bitmap(srcPath))
            using (Bitmap dst = new Bitmap(src.Width, src.Height, PixelFormat.Format24bppRgb))
            {
                int sStride;
                byte[] px = ReadBgra(src, out sStride);
                Rectangle r = new Rectangle(0, 0, src.Width, src.Height);
                BitmapData d = dst.LockBits(r, ImageLockMode.WriteOnly, PixelFormat.Format24bppRgb);
                try
                {
                    byte[] o = new byte[d.Stride * d.Height];
                    for (int y = 0; y < src.Height; y++)
                        for (int x = 0; x < src.Width; x++)
                        {
                            int i = y * sStride + x * 4, j = y * d.Stride + x * 3;
                            o[j] = px[i]; o[j + 1] = px[i + 1]; o[j + 2] = px[i + 2];
                        }
                    Marshal.Copy(o, 0, d.Scan0, o.Length);
                }
                finally { dst.UnlockBits(d); }
                dst.Save(dstPath, ImageFormat.Png);
            }
        }
    }
}
