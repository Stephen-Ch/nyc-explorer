using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using NYCExplorer;

namespace NYCExplorer.Controllers;

// The files the route maker reads: the street map, and the lists that turn a typed corner or address into a point.
public class WalkGraphController : Controller
{
    private readonly IWebHostEnvironment _environment;
    private readonly ILogger<WalkGraphController> _logger;

    public WalkGraphController(IWebHostEnvironment environment, ILogger<WalkGraphController> logger)
    {
        _environment = environment;
        _logger = logger;
    }

    [HttpGet("/content/walk-graph.v1.json")]
    public Task<IActionResult> GetWalkGraph() =>
        GzipJsonFile.SendAsync(this, _logger, "walk-graph.file", ContentPathHelper.GetWalkGraphFilePath(_environment));

    [HttpGet("/content/corners.v1.json")]
    public Task<IActionResult> GetCorners() => Send("corners.file", "corners.v1.json");

    [HttpGet("/content/addresses.v1.json")]
    public Task<IActionResult> GetAddresses() => Send("addresses.file", "addresses.v1.json");

    [HttpGet("/content/manhattan-outline.json")]
    public Task<IActionResult> GetOutline() => Send("outline.file", "manhattan-outline.json");

    private Task<IActionResult> Send(string action, string fileName) =>
        GzipJsonFile.SendAsync(this, _logger, action, ContentPathHelper.GetContentFilePath(_environment, fileName));
}
