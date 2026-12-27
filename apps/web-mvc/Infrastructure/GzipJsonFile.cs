using System.Globalization;
using System.IO;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;

namespace NYCExplorer;

/// <summary>
/// Sends a JSON file from content/. When the request accepts gzip and "&lt;file&gt;.gz" exists, the precompressed copy goes out
/// with Content-Encoding: gzip; otherwise the plain file. Vary: Accept-Encoding on both. Program.cs is frozen
/// (plan 41 amendment A3), so compression lives here rather than in app-wide middleware.
/// </summary>
internal static class GzipJsonFile
{
    public static async Task<IActionResult> SendAsync(ControllerBase controller, ILogger logger, string action, string filePath)
    {
        var name = Path.GetFileName(filePath);
        if (!File.Exists(filePath))
        {
            logger.LogError("Data file missing {Action} {Path}", action, filePath);
            return controller.NotFound(new { error = $"content/{name} not found" });
        }

        controller.Response.Headers.Append("Vary", "Accept-Encoding");

        var gzipPath = filePath + ".gz";
        if (AcceptsGzip(controller.Request.Headers.AcceptEncoding.ToString()) && File.Exists(gzipPath))
        {
            try
            {
                var bytes = await File.ReadAllBytesAsync(gzipPath);
                controller.Response.Headers.ContentEncoding = "gzip";
                return controller.File(bytes, "application/json");
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
            {
                logger.LogError(ex, "Data file .gz read failed, sending plain file {Action} {Path}", action, gzipPath);
            }
        }

        try
        {
            var json = await File.ReadAllTextAsync(filePath);
            return controller.Content(json, "application/json");
        }
        catch (IOException ex)
        {
            logger.LogError(ex, "Data file read failed {Action} {Path}", action, filePath);
            return controller.StatusCode(500);
        }
    }

    // True when gzip is allowed: "gzip" with q above 0, or no gzip entry and "*" with q above 0.
    public static bool AcceptsGzip(string? acceptEncoding)
    {
        if (string.IsNullOrWhiteSpace(acceptEncoding))
        {
            return false;
        }

        double? gzip = null;
        double? star = null;
        foreach (var part in acceptEncoding.Split(','))
        {
            var pieces = part.Split(';');
            var name = pieces[0].Trim().ToLowerInvariant();
            var q = 1.0;
            for (var i = 1; i < pieces.Length; i++)
            {
                var p = pieces[i].Replace(" ", string.Empty).Replace("\t", string.Empty);
                if (p.StartsWith("q=", StringComparison.OrdinalIgnoreCase)
                    && !double.TryParse(p.Substring(2), NumberStyles.Float, CultureInfo.InvariantCulture, out q))
                {
                    q = 0;
                }
            }

            if (name == "gzip")
            {
                gzip = q;
            }
            else if (name == "*")
            {
                star = q;
            }
        }

        return gzip.HasValue ? gzip.Value > 0 : star.HasValue && star.Value > 0;
    }
}
