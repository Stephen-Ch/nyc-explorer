using System.Globalization;
using System.IO;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using NYCExplorer;

namespace NYCExplorer.Controllers;

public class WalkGraphController : Controller
{
    private readonly IWebHostEnvironment _environment;
    private readonly ILogger<WalkGraphController> _logger;

    public WalkGraphController(IWebHostEnvironment environment, ILogger<WalkGraphController> logger)
    {
        _environment = environment;
        _logger = logger;
    }

    // Plan 61 step 4: when the request accepts gzip (q above 0) and content/walk-graph.v1.json.gz exists, that
    // precompressed file is sent with Content-Encoding: gzip; otherwise the plain file. Vary: Accept-Encoding on both.
    // Program.cs is frozen (plan 41 amendment A3), so compression lives here rather than in app-wide middleware.
    [HttpGet("/content/walk-graph.v1.json")]
    public async Task<IActionResult> GetWalkGraph()
    {
        const string action = "walk-graph.file";
        var filePath = ContentPathHelper.GetWalkGraphFilePath(_environment);

        if (!System.IO.File.Exists(filePath))
        {
            _logger.LogError("Walk graph data file missing {Action} {Path}", action, filePath);
            return NotFound(new { error = "content/walk-graph.v1.json not found" });
        }

        Response.Headers.Append("Vary", "Accept-Encoding");

        var gzipPath = filePath + ".gz";
        if (AcceptsGzip(Request.Headers.AcceptEncoding.ToString()) && System.IO.File.Exists(gzipPath))
        {
            try
            {
                var bytes = await System.IO.File.ReadAllBytesAsync(gzipPath);
                Response.Headers.ContentEncoding = "gzip";
                return File(bytes, "application/json");
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
            {
                _logger.LogError(ex, "Walk graph .gz read failed, sending plain file {Action} {Path}", action, gzipPath);
            }
        }

        try
        {
            var json = await System.IO.File.ReadAllTextAsync(filePath);
            return Content(json, "application/json");
        }
        catch (IOException ex)
        {
            _logger.LogError(ex, "Walk graph file read failed {Action} {Path}", action, filePath);
            return StatusCode(500);
        }
    }

    // True when gzip is allowed: "gzip" with q above 0, or no gzip entry and "*" with q above 0.
    internal static bool AcceptsGzip(string? acceptEncoding)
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
