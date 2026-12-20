// Plan 80 A1 R0 test: stands in for UnrealEditor-Cmd.exe. Records its RAW command line, then behaves as
// FAKE_MODE says: good | black_offscreen | black | hang | linger | noadapter | nullrhi | wrongnonce.
// linger = finishes the pictures and RENDER DONE, starts a child process, then never exits (like an editor stuck at quit).
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;

public static class FakeEditor
{
    static string Now() { return DateTimeOffset.Now.ToString("o"); }

    static string Sha(string p)
    {
        using (var s = SHA256.Create())
        using (var f = File.OpenRead(p))
            return BitConverter.ToString(s.ComputeHash(f)).Replace("-", "").ToLowerInvariant();
    }

    static void Picture(string path, bool black)
    {
        using (var b = new Bitmap(1280, 720, PixelFormat.Format32bppArgb))
        {
            using (var g = Graphics.FromImage(b))
            {
                g.Clear(black ? Color.Black : Color.FromArgb(255, 120, 150, 190));
                if (!black)
                {
                    var rnd = new Random(7);
                    for (int i = 0; i < 300; i++)
                    {
                        int v = rnd.Next(60, 230);
                        using (var br = new SolidBrush(Color.FromArgb(255, v, v, v)))
                            g.FillRectangle(br, rnd.Next(0, 1240), rnd.Next(0, 690), rnd.Next(10, 60), rnd.Next(10, 40));
                    }
                }
            }
            b.Save(path, ImageFormat.Png);
        }
    }

    public static int Main(string[] argv)
    {
        string cl = Environment.CommandLine;
        string mode = Environment.GetEnvironmentVariable("FAKE_MODE") ?? "good";
        var m = Regex.Match(cl, "-ExecutePythonScript=\"([^\"]*)\"");
        var lg = Regex.Match(cl, "-ABSLOG=\"([^\"]*)\"");
        if (!m.Success) { Console.Error.WriteLine("no -ExecutePythonScript=\"...\" in: " + cl); return 5; }
        var inner = m.Groups[1].Value;
        var d = Regex.Match(inner, "--dir (\\S+)");
        var n = Regex.Match(inner, "--nonce (\\S+)");
        if (!d.Success || !n.Success) { Console.Error.WriteLine("dir or nonce missing: " + inner); return 6; }
        string dir = d.Groups[1].Value.Replace('/', '\\');
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "fake-cmdline.txt"), cl);
        if (lg.Success)
        {
            string eng = "LogInit: Command Line: " + cl + "\r\n";
            if (mode == "nullrhi") eng += "LogRHI: Using NullRHI\r\n";
            else if (mode == "noadapter") eng += "LogD3D12RHI: Found D3D12 adapter 0: Microsoft Basic Render Driver\r\nLogD3D12RHI: Chosen D3D12 Adapter Id = 0\r\n";
            else eng += "LogD3D12RHI: Found D3D12 adapter 0: NVIDIA A10G (VendorId: 10de, DeviceId: 2237)\r\nLogD3D12RHI: Chosen D3D12 Adapter Id = 0\r\n";
            File.WriteAllText(lg.Groups[1].Value.Replace('/', '\\'), eng);
        }
        if (mode == "hang") { Thread.Sleep(Timeout.Infinite); }
        bool black = mode == "black" || (mode == "black_offscreen" && cl.Contains("-RenderOffscreen"));
        string py = Path.Combine(dir, "py.log");
        using (var w = new StreamWriter(py, true))
        {
            w.WriteLine(Now() + " ARGV fake");
            w.WriteLine(Now() + " KEEPALIVE OK");
            w.WriteLine(Now() + " BLOCKS 610");
            w.WriteLine(Now() + " SETTINGS OK");
            foreach (var tag in new[] { "m2", "0", "p2" })
            {
                string f = "out_" + tag + ".png";
                string p = Path.Combine(dir, f);
                Picture(p, black);
                w.WriteLine(Now() + " FILE " + f + " " + Sha(p) + " bias=0 bytes=" + new FileInfo(p).Length);
            }
            string nonce = mode == "wrongnonce" ? "0000" : n.Groups[1].Value;
            w.WriteLine(Now() + " RENDER DONE " + nonce);
            w.WriteLine(Now() + " PY END");
        }
        if (mode == "linger")
        {
            var psi = new System.Diagnostics.ProcessStartInfo("ping.exe", "-n 600 127.0.0.1");
            psi.UseShellExecute = false; psi.CreateNoWindow = true;
            System.Diagnostics.Process.Start(psi);
            Thread.Sleep(Timeout.Infinite);
        }
        return 0;
    }
}
