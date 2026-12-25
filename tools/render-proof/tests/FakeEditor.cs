// Plan 80 A1 R0 test: stands in for UnrealEditor-Cmd.exe. Records its RAW command line, then behaves as
// FAKE_MODE says: good | black_offscreen | black | hang | linger | noadapter | nullrhi | wrongnonce |
// magentamain (capture_scene main stays magenta, every_frame works) | allmagenta | partialmagenta | noclear | badclear.
// Writes the fix 1 layout: <dir>/<cap|every>/clear_<role>.png, <role>.png, with CLEARFILE/FILE lines in py.log.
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

    // kind: good | black | magenta | partial (30% magenta) | grey | topblack (good with a 15% black top band)
    static void Picture(string path, string kind, double factor)
    {
        using (var b = new Bitmap(1280, 720, PixelFormat.Format32bppArgb))
        {
            using (var g = Graphics.FromImage(b))
            {
                if (kind == "black") g.Clear(Color.Black);
                else if (kind == "magenta") g.Clear(Color.FromArgb(255, 255, 0, 255));
                else if (kind == "grey") g.Clear(Color.FromArgb(255, 128, 128, 128));
                else
                {
                    g.Clear(Color.FromArgb(255, (int)(120 * factor), (int)(150 * factor), (int)(190 * factor)));
                    var rnd = new Random(7);
                    for (int i = 0; i < 300; i++)
                    {
                        int v = (int)(rnd.Next(60, 230) * factor);
                        using (var br = new SolidBrush(Color.FromArgb(255, v, v, v)))
                            g.FillRectangle(br, rnd.Next(0, 1240), rnd.Next(0, 690), rnd.Next(10, 60), rnd.Next(10, 40));
                    }
                    if (kind == "partial")
                        using (var br = new SolidBrush(Color.FromArgb(255, 255, 0, 255))) g.FillRectangle(br, 0, 0, 1280, 216);
                    if (kind == "topblack")
                        using (var br = new SolidBrush(Color.Black)) g.FillRectangle(br, 0, 0, 1280, 108);
                }
            }
            b.Save(path, ImageFormat.Png);
        }
    }

    static void WriteSet(StreamWriter w, string dir, string method, string mode, bool black, bool mainMagenta)
    {
        string sub = method == "capture" ? "cap" : "every";
        Directory.CreateDirectory(Path.Combine(dir, sub));
        foreach (var role in new[] { "main", "diag_exp", "diag_plane", "diag_nofill" })
        {
            w.WriteLine(Now() + " BASELINE OK " + role + " plane=4.0 fill=3.0");
            string cf = sub + "/clear_" + role + ".png";
            string cp = Path.Combine(dir, sub, "clear_" + role + ".png");
            if (!(mode == "noclear" && role == "main"))
            {
                Picture(cp, (mode == "badclear" && role == "main") ? "grey" : "magenta", 1.0);
                w.WriteLine(Now() + " CLEARFILE " + cf + " " + Sha(cp) + " role=" + role + " method=" + method);
            }
            string kind = "good"; double f = 1.0;
            if (role == "main")
            {
                if (black) kind = "black";
                else if (mainMagenta) kind = "magenta";
                else if (mode == "partialmagenta") kind = "partial";
            }
            else if (role == "diag_exp") f = 0.5;
            else if (role == "diag_plane") kind = "topblack";
            if (role == "main") w.WriteLine(Now() + " MAGENTA main " + (kind == "magenta" ? "1.0000" : "0.0000") + " method=" + method);
            string ff = sub + "/" + role + ".png";
            string fp = Path.Combine(dir, sub, role + ".png");
            Picture(fp, kind, f);
            w.WriteLine(Now() + " FILE " + ff + " " + Sha(fp) + " role=" + role + " method=" + method + " bytes=" + new FileInfo(fp).Length);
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
        var mt = Regex.Match(inner, "--method (\\S+)");
        string method = mt.Success ? mt.Groups[1].Value : "auto";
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
            if (method == "every")
            {
                WriteSet(w, dir, "every", mode, black, mode == "allmagenta");
                w.WriteLine(Now() + " METHOD USED every");
            }
            else
            {
                bool capMag = mode == "magentamain" || mode == "allmagenta";
                WriteSet(w, dir, "capture", mode, black, capMag);
                if (capMag && method == "auto")
                {
                    w.WriteLine(Now() + " METHOD SWITCH");
                    WriteSet(w, dir, "every", mode, black, mode == "allmagenta");
                    w.WriteLine(Now() + " METHOD USED every");
                }
                else w.WriteLine(Now() + " METHOD USED capture");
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
