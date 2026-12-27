using System.IO;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using NYCExplorer;

namespace NYCExplorer.Controllers;

public class StoriesController : Controller
{
    private readonly IWebHostEnvironment _environment;
    private readonly ILogger<StoriesController> _logger;

    public StoriesController(IWebHostEnvironment environment, ILogger<StoriesController> logger)
    {
        _environment = environment;
        _logger = logger;
    }

    // "What happened next": holds only entries Stephen has approved.
    [HttpGet("/content/story-followups.v2.json")]
    public Task<IActionResult> GetFollowups() =>
        GzipJsonFile.SendAsync(this, _logger, "story-followups.file", ContentPathHelper.GetContentFilePath(_environment, "story-followups.v2.json"));

    // All years in one file (tools/points-all). Not in git until its texts are cleared to be public; missing = 404.
    [HttpGet("/content/points-all.v1.json")]
    public Task<IActionResult> GetAllPoints() =>
        GzipJsonFile.SendAsync(this, _logger, "points-all.file", ContentPathHelper.GetContentFilePath(_environment, "points-all.v1.json"));

    [HttpGet("/content/stories.v1.json")]
    public async Task<IActionResult> GetStories()
    {
        const string action = "stories.file";
        var filePath = ContentPathHelper.GetStoriesFilePath(_environment);

        if (!System.IO.File.Exists(filePath))
        {
            _logger.LogError("Stories data file missing {Action} {Path}", action, filePath);
            return NotFound(new { error = "content/stories.v1.json not found" });
        }

        try
        {
            var json = await System.IO.File.ReadAllTextAsync(filePath);
            return Content(json, "application/json");
        }
        catch (IOException ex)
        {
            _logger.LogError(ex, "Stories file read failed {Action} {Path}", action, filePath);
            return StatusCode(500);
        }
    }
}
